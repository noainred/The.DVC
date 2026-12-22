/**
 * 수집 작업자의 장비 인증서 판정 — **판정과 기록은 포탈 하나**(server/src/security/tlsTrust.js '수집 작업자' · collectWorker/notes.js).
 *
 * 왜(2026-12-16 — 쓰기 금지 장치를 넣다가 찾은 결함): 작업자는 포탈과 같은 연결 함수로 vCenter 에 붙는다. 처음 구현은 작업자가 장비 신뢰 저장소
 *   (peer-trust.json — 승인 · 회수 지문)를 **자기 메모리에 따로** 읽어 판정했다. 그러면 ① 포탈에서 회수한 지문을 작업자가 계속 받아들이고(다시 뜰 때까지)
 *   ② 작업자가 본 '처음 보는 장비' · '바뀐 지문' 이 승인 화면 · 감사 로그에 나타나지 않고 ③ 작업자가 낡은 사본으로 파일을 덮어쓴다(포탈의 승인이 사라진다).
 *   지금은 작업자가 핸드셰이크 재료만 보내 포탈이 판정 · 기록하고 답한다. 답이 없으면 끊는다.
 *
 * 고정하는 것(실제 수집 함수 · 실제 작업자 프로세스 · HTTPS 가짜 vCenter — 자체서명 인증서):
 *  - 승인되지 않은 인증서: 작업자가 끊는다 — **요청 · 자격증명이 나가지 않는다** · 포탈의 승인 화면에 대기 지문으로 나타난다 · 거부 집계가 포탈에 쌓인다 ·
 *    오류는 통로를 건너도 '장비 신원 거부' 로 읽힌다(인증 실패가 아니다 — 주기 수집을 멈추지 않는다).
 *  - 포탈에서 승인하면 **작업자를 다시 띄우지 않고** 다음 수집이 된다 · 회수하면 다음 연결이 곧바로 끊긴다.
 *  - 인증서가 바뀌면 끊고, 감사 로그에 한 줄(포탈이 남긴다) · 관찰 모드의 첫 관찰도 포탈의 저장소에 기록된다.
 *  - 포탈이 답하지 못하면(거절 · 시한) 연결을 끊는다(닫힌 쪽) — 요청이 나가지 않는다.
 *  - 판정 없이 지나가는 연결(예외 모드)의 횟수도 포탈의 같은 칸에 쌓인다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cwtls-'));
process.env.CONFIG_DIR = DIR;
process.env.DATA_SOURCE = 'live';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
process.env.AUTH_ENABLED = 'false';
delete process.env.TLS_PEER_POLICY;
delete process.env.VC_TLS_REJECT_UNAUTHORIZED;

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'rvI-tls');
const certOf = (n) => ({ key: fs.readFileSync(path.join(FX, `${n}.key`)), cert: fs.readFileSync(path.join(FX, `${n}.crt`)) });
const A = certOf('self-a'); const B = certOf('self-b');

const { startFakeVcenter, vcOf } = await import('./_fakeVcenter.js');
const PT = await import('../src/security/peerTrust.js');
const T = await import('../src/security/tlsTrust.js');
const { isVcAuthError, collectFromVCenter } = await import('../src/vcenter/restClient.js');
const { describeError } = await import('../src/util/errors.js');
const { createSupervisor } = await import('../src/collectWorker/supervisor.js');
const { CALM_PING, CALM_BOOT } = await import('./_collectWorkerPing.js');
const disp = await import('../src/collectWorker/vcenterDispatch.js');
const fpOf = (c) => PT.normalizeFingerprint('tls', new crypto.X509Certificate(c.cert).fingerprint256);

const keepAlive = setInterval(() => {}, 1_000);
const quiet = { warn() {}, error() {}, log() {} };
const fakes = []; const sups = [];
const fake = async (o) => { const f = await startFakeVcenter(o); fakes.push(f); return f; };
after(async () => {
  clearInterval(keepAlive);
  for (const s of sups) { try { await s.shutdown(); } catch { /* */ } }
  disp._setVcenterDispatchDepsForTest(null);
  for (const f of fakes) await f.close();
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
});
// 기다림의 상한은 실패를 가르는 데만 쓴다(정상이면 곧 풀린다) — 작업자 기동이 들어간 기다림이 많고, 바쁜 러너에서는 기동만 5초를 넘는다(2026-12-19 굶김 실측).
const until = async (fn, ms = 60_000) => { const t0 = Date.now(); for (;;) { const v = fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('시간 안에 조건이 되지 않았습니다'); await new Promise((r) => setTimeout(r, 25)); } };
const peer = (port) => PT.listPeers({ kind: 'tls' }).find((e) => e.host === '127.0.0.1' && e.port === port) || null;
const vcCounts = () => T.tlsTrustStatus().subsystems.find((s) => s.subsystem === 'vcenter')?.counts || {};

// 실제 감독 + 실제 등록부(notes.js). 작업자 하나에 전부 맡긴다.
// 작업자의 인증서 물음에 포탈이 답할 시한(기본 10초)도 넉넉히 — 굶김에서 포탈(이 시험 프로세스)의 답이 늦으면 '판정 못 받음' 으로 거짓 실패한다(반증 3차).
//   물음 시한 자체를 보는 곳(s1 · s2 · sSlow)은 따로 정한다. 60초는 상한(tlsTrust VERDICT_TIMEOUT_MS).
const CALM_ASK_ENV = { ...process.env, COLLECT_WORKER_ASK_TIMEOUT_MS: '60000' };
const sup = createSupervisor({ log: quiet, backoffMinMs: 40, ...CALM_PING, ...CALM_BOOT, env: CALM_ASK_ENV });   // 감시는 넉넉히(_collectWorkerPing.js)
sups.push(sup);
disp._setVcenterDispatchDepsForTest({ sup, settings: () => ({ vcenter: { enabled: true, count: 1, pins: {} } }), cores: () => 16, gpuForced: () => false, ...CALM_BOOT });   // 준비 대기도 넉넉히(CALM_BOOT)
const collect = async (vcs, vc) => { await disp.syncVcenterWorkers(vcs); return disp.collectVcenter(vc, {}); };

test('승인되지 않은 인증서 — 작업자가 끊고(요청 · 자격증명 미전송) 포탈의 승인 화면 · 거부 집계에 나타난다 → 승인하면 작업자를 다시 띄우지 않고 수집된다 → 회수하면 곧바로 끊긴다', async () => {
  assert.equal(PT.getPeerPolicy('tls').mode, 'enforce', '새 설치의 기본은 승인 지문만 허용');
  const f = await fake({ tag: 'tls', tls: A });
  const vc = vcOf(f, 'vc-tls');
  const before = vcCounts().rejected || 0;
  const e1 = await collect([vc], vc).catch((e) => e);
  assert.ok(e1 instanceof Error, '수집은 실패한다');
  assert.ok(T.isTlsPeerError(e1), `통로를 건너도 장비 신원 거부로 읽힌다(코드가 cause 사슬에 산다): ${e1.message}`);
  assert.equal(isVcAuthError(e1), false, '인증 실패가 아니다 — 주기 수집을 멈추지 않는다');
  const d1 = describeError(e1);
  assert.ok(d1.message.includes('장비 인증서를 신뢰할 수 없어 연결을 끊었습니다') && d1.message.includes(fpOf(A)), `문구에 지문 · 조치가 있다: ${d1.message}`);
  assert.ok(d1.message.includes('승인된 지문이 없습니다'));
  assert.deepEqual({ soap: f.st.soap, rest: f.st.rest, logins: f.st.logins }, { soap: 0, rest: 0, logins: 0 }, '요청이 하나도 나가지 않았다(자격증명 미전송)');
  // 포탈의 저장소 · 집계에 기록됐다(작업자가 본 것이 승인 화면에 나타난다)
  const p1 = peer(f.port);
  assert.ok(p1, '포탈의 장비 신뢰 목록에 항목이 생겼다');
  assert.deepEqual({ state: p1.state, fp: p1.pending?.fp, reason: p1.pending?.reason }, { state: 'pending', fp: fpOf(A), reason: 'unknown' });
  assert.ok((vcCounts().rejected || 0) > before, '거부 집계가 포탈에 쌓인다');
  const rj = T.tlsTrustStatus().recentRejects.find((r) => r.port === f.port);
  assert.deepEqual({ sub: rj?.subsystem, reason: rj?.reason, fp: rj?.fingerprint }, { sub: 'vcenter', reason: 'unknown', fp: fpOf(A) });
  const w = sup.status().find((x) => x.state === 'ready');
  assert.ok(w && w.asks >= 1, '작업자가 포탈에 물었다');
  const pid = w.pid;

  // 승인 → 다음 수집이 된다(같은 작업자 — 다시 띄우지 않았다)
  assert.equal(PT.approvePeer('tls', '127.0.0.1', f.port, fpOf(A), { by: 'tester' }).ok, true);
  const pinBefore = vcCounts().pin || 0;
  const d = await collect([vc], vc);
  assert.equal(d.vcenter.status, 'connected');
  assert.deepEqual(d.vms.map((v) => v.name), ['vm-tls-1', 'vm-tls-2']);
  assert.equal(sup.get(w.name).pid, pid, '작업자는 그대로다');
  assert.ok((vcCounts().pin || 0) > pinBefore, '승인 지문 통과가 포탈에 세어진다');
  assert.equal(peer(f.port).state, 'approved');
  assert.ok(f.st.logins >= 1);

  // 회수 → 새 연결은 곧바로 끊긴다(작업자가 승인 목록을 따로 들고 있지 않다)
  assert.equal(PT.rejectPeer('tls', '127.0.0.1', f.port, fpOf(A), { by: 'tester' }).ok, true);
  f.drop();   // 열려 있던 연결을 끊는다 — keep-alive 연결은 포탈 안 수집에서도 판정을 다시 받지 않는다(새 핸드셰이크부터 적용)
  const soapBefore = f.st.soap;
  const e2 = await collect([vc], vc).catch((e) => e);
  assert.ok(T.isTlsPeerError(e2), `회수한 지문은 끊긴다: ${e2?.message}`);
  assert.ok(describeError(e2).message.includes('관리자가 거부한 지문입니다'), describeError(e2).message);
  assert.equal(f.st.soap, soapBefore, '회수 뒤에는 요청이 나가지 않는다');
  assert.equal(sup.get(w.name).pid, pid);
});

test('인증서가 바뀌면 끊고 감사 로그에 남는다(포탈이 남긴다) · 관찰 모드의 첫 관찰도 포탈의 저장소에 기록된다', async () => {
  const f = await fake({ tag: 'chg', tls: A });
  const vc = vcOf(f, 'vc-chg');
  PT.approvePeer('tls', '127.0.0.1', f.port, fpOf(A), { by: 'tester' });
  assert.equal((await collect([vc], vc)).vcenter.status, 'connected');
  f.swap(B); f.drop();   // 같은 주소 · 다른 인증서(교체 · 가로채기)
  const soapBefore = f.st.soap;
  const e = await collect([vc], vc).catch((x) => x);
  assert.ok(T.isTlsPeerError(e), e?.message);
  assert.ok(describeError(e).message.includes('이전에 기록된 인증서와 지문이 다릅니다'), describeError(e).message);
  assert.equal(f.st.soap, soapBefore, '바뀐 인증서에는 요청이 나가지 않는다');
  const p = peer(f.port);
  assert.deepEqual({ state: p.state, fp: p.pending?.fp, reason: p.pending?.reason, trusted: p.trustedList.map((t) => t.fp) }, { state: 'pending', fp: fpOf(B), reason: 'changed', trusted: [fpOf(A)] });
  const audit = fs.readFileSync(path.join(DIR, 'audit.ndjson'), 'utf8').split('\n').filter((l) => l.includes('장비 키 변경 감지') && l.includes(`127.0.0.1:${f.port}`));
  assert.equal(audit.length, 1, '감사 로그에 한 줄(대기 지문마다 1회)');
  await collect([vc], vc).catch(() => {});
  assert.equal(fs.readFileSync(path.join(DIR, 'audit.ndjson'), 'utf8').split('\n').filter((l) => l.includes(`127.0.0.1:${f.port}`)).length, 1, '같은 지문으로 다시 와도 감사 줄이 늘지 않는다');

  // 관찰 모드 — 처음 보는 장비는 통과하고 포탈의 저장소에 '관찰' 로 남는다
  assert.equal(PT.setPeerPolicy('tls', 'observe', { by: 'tester' }).ok, true);
  try {
    const g = await fake({ tag: 'obs', tls: B });
    const vg = vcOf(g, 'vc-obs');
    const obsBefore = vcCounts().observed || 0;
    assert.equal((await collect([vc, vg], vg)).vcenter.status, 'connected');
    assert.deepEqual({ state: peer(g.port)?.state, fp: peer(g.port)?.trustedList?.[0]?.fp }, { state: 'observed', fp: fpOf(B) });
    assert.ok((vcCounts().observed || 0) > obsBefore);
    PT.flushPeerTrust();
    const saved = JSON.parse(fs.readFileSync(path.join(DIR, 'peer-trust.json'), 'utf8'));
    assert.ok(saved.entries.some((x) => x.port === g.port && x.trusted?.state === 'observed'), '파일에는 포탈이 쓴다');
    assert.deepEqual(fs.readdirSync(DIR).filter((n) => n.includes('.tmp-') || n.includes('.atmp-')), [], '남은 임시 파일이 없다');
  } finally { PT.setPeerPolicy('tls', 'enforce', { by: 'tester' }); }
});

test('포탈 안 수집과 같은 판정 — 같은 vCenter 를 포탈이 직접 수집해도 같은 저장소로 같은 결과', async () => {
  const f = await fake({ tag: 'same', tls: A });
  const vc = vcOf(f, 'vc-same');
  const viaWorker = await collect([vc], vc).catch((e) => e);
  const direct = await collectFromVCenter(vc, {}).catch((e) => e);
  assert.ok(T.isTlsPeerError(viaWorker) && T.isTlsPeerError(direct));
  assert.equal(describeError(viaWorker).message, describeError(direct).message, '문구가 같다(같은 함수가 만든다)');
  PT.approvePeer('tls', '127.0.0.1', f.port, fpOf(A), { by: 'tester' });
  const a = await collect([vc], vc); const b = await collectFromVCenter(vc, {});
  assert.deepEqual(a.vms.map((v) => v.name), b.vms.map((v) => v.name));
});

test('포탈이 답하지 못하면 끊는다(닫힌 쪽) — 거절 · 시한 모두 요청이 나가지 않는다 · 예외 모드의 횟수는 포탈에 쌓인다', async () => {
  const f = await fake({ tag: 'ask', tls: A });
  const url = `${f.host}/any`;
  // ① 포탈의 처리부가 던진다(등록부 오류 · 모양 불일치)
  // 잰 시간이 '곧바로' 와 '물음 시한까지' 를 가르게 — 작업자 기동은 재지 않고(먼저 일 하나), 물음 시한은 상한(60초 — tlsTrust VERDICT_TIMEOUT_MS)으로 둔다(2026-12-19 굶김 재현: 기동 포함 18초 > 5초).
  const s1 = createSupervisor({ testTasks: true, log: quiet, ...CALM_PING, ...CALM_BOOT, env: { ...process.env, COLLECT_WORKER_ASK_TIMEOUT_MS: '60000' }, onAsk: async () => { throw new Error('판정 모듈 오류'); } }); sups.push(s1);
  s1.ensure('a');
  assert.equal(await s1.run('a', 'test.echo', 1), 1);
  const t1 = Date.now();
  const r1 = await s1.run('a', 'test.tlsFetch', { url });
  assert.deepEqual({ ok: r1.ok, code: r1.code, reason: r1.reason }, { ok: false, code: 'ERR_TLS_PEER_UNTRUSTED', reason: 'verdict-unavailable' });
  assert.equal(r1.workerFault, null, '포탈이 거절로 **답한** 것은 판정이다 — 작업자 장애 표지를 달지 않는다');
  assert.ok(Date.now() - t1 < 30_000 && r1.message.includes('판정 모듈 오류'), `처리 오류는 곧바로 거절로 답한다(시한까지 붙잡지 않는다): ${Date.now() - t1}ms · ${r1.message}`);
  assert.ok(r1.message.includes('인증서 판정을 받지 못해 연결을 끊었습니다') && r1.message.includes('자격증명은 보내지 않았습니다'), r1.message);
  // ② 포탈이 답하지 않는다(시한) — workerAsk 의 시한
  let asked = 0;
  const s2 = createSupervisor({ testTasks: true, log: quiet, ...CALM_PING, ...CALM_BOOT, onAsk: () => { asked += 1; return new Promise(() => {}); } }); sups.push(s2);
  s2.ensure('b');
  const t0 = Date.now();
  const r2 = await s2.run('b', 'test.ask', { kind: 'tls-judge', payload: {}, timeoutMs: 300 });
  assert.deepEqual({ ok: r2.ok, code: r2.code, why: r2.askFail }, { ok: false, code: 'WORKER_ASK_FAILED', why: 'unanswered' });
  assert.ok(Date.now() - t0 >= 250 && asked === 1, '시한까지 기다린 뒤 거절');
  assert.equal((await s1.run('a', 'test.ask', { kind: 'tls-judge', payload: {} })).askFail, 'refused', '거절로 답한 것과 답이 없는 것을 가른다');
  // ②-2 실제 연결에서: 포탈이 시한 안에 답하지 못하면 그 연결은 닫히고, 오류에 '작업자 장애' 표지가 달린다(재점검 반증 C-5 — 포탈이 10초 멈추면 멀쩡한 vCenter 가 '연결 실패' 로 적혔다).
  //   배분이 그 표지를 읽어 'vCenter 연결 실패' 대신 작업자 장애(유예 · 오래됨)로 다룬다(collectWorkerRecheck). 시한은 환경 변수로 줄인다(기본 10초).
  const sSlow = createSupervisor({ testTasks: true, log: quiet, ...CALM_PING, ...CALM_BOOT, env: { ...process.env, COLLECT_WORKER_ASK_TIMEOUT_MS: '1000' }, onAsk: () => new Promise(() => {}) }); sups.push(sSlow);
  sSlow.ensure('slow');
  const rSlow = await sSlow.run('slow', 'test.tlsFetch', { url, timeoutMs: 60_000 });   // 요청 시한은 물음 시한(1초)보다 훨씬 길게 — 굶김에서 핸드셰이크가 늦어도 요청 시한이 먼저 끊지 않게
  assert.deepEqual({ ok: rSlow.ok, code: rSlow.code, reason: rSlow.reason, fault: rSlow.workerFault }, { ok: false, code: 'ERR_TLS_PEER_UNTRUSTED', reason: 'verdict-unavailable', fault: 'verdict-unavailable' });
  assert.ok(rSlow.message.includes('1초 동안 답 없음'), rSlow.message);
  // ③ 포탈이 모양이 틀린 답을 준다(통과로 읽지 않는다)
  const s3 = createSupervisor({ testTasks: true, log: quiet, ...CALM_PING, ...CALM_BOOT, env: CALM_ASK_ENV, onAsk: async () => ({ ok: true }) }); sups.push(s3);
  s3.ensure('c');
  const r3 = await s3.run('c', 'test.tlsFetch', { url });
  assert.equal(r3.ok, false, 'via 가 없는 답은 통과가 아니다');
  assert.equal(f.st.rest + f.st.soap, 0, '세 경우 모두 요청이 나가지 않았다');
  // ④ 실제 등록부 — 그 작업자가 **맡은 접속처 · 하위 시스템** 의 물음만 판정한다(점검 S-M3). 승인된 지문이면 통과 · 예외 모드는 묻지 않고 지나가되 횟수가 포탈에 쌓인다
  const notes = await import('../src/collectWorker/notes.js');
  notes._setWorkerNotesDepsForTest({ scope: (name) => (name === 'd' ? [{ host: '127.0.0.1', port: f.port }] : []) });
  const s4 = createSupervisor({ testTasks: true, log: quiet, ...CALM_PING, ...CALM_BOOT, env: CALM_ASK_ENV }); sups.push(s4);
  s4.ensure('d');
  const sub = 'vcenter';
  const r4 = await s4.run('d', 'test.tlsFetch', { url, subsystem: sub });
  assert.deepEqual({ ok: r4.ok, reason: r4.reason }, { ok: false, reason: 'unknown' });
  PT.approvePeer('tls', '127.0.0.1', f.port, fpOf(A), { by: 'tester' });
  assert.deepEqual(await s4.run('d', 'test.tlsFetch', { url, subsystem: sub }), { ok: true, status: 200 });
  // 범위 밖의 물음은 판정하지 않는다(거절 = 작업자는 끊는다) — 포탈의 장비 신뢰 목록 · 하위 시스템 등록부에 아무것도 생기지 않는다
  const g = await fake({ tag: 'other', tls: B });
  const peersBefore = PT.listPeers({ kind: 'tls' }).length; const subsBefore = T.tlsTrustStatus().subsystems.length;
  const rOther = await s4.run('d', 'test.tlsFetch', { url: `${g.host}/any`, subsystem: sub });
  assert.deepEqual({ ok: rOther.ok, reason: rOther.reason }, { ok: false, reason: 'verdict-unavailable' }, '맡지 않은 접속처(다른 포트)');
  const rSub = await s4.run('d', 'test.tlsFetch', { url, subsystem: 'storage' });
  assert.deepEqual({ ok: rSub.ok, reason: rSub.reason }, { ok: false, reason: 'verdict-unavailable' }, '이 작업자가 쓰지 않는 하위 시스템(승인된 접속처여도)');
  assert.equal(g.st.rest + g.st.soap, 0, '범위 밖 접속처에는 요청이 나가지 않았다');
  assert.equal(peer(g.port), null, '범위 밖 접속처는 장비 신뢰 목록에 생기지 않는다(선점 · 밀어내기 방지)');
  assert.equal(PT.listPeers({ kind: 'tls' }).length, peersBefore);
  const facts = { resumed: false, fingerprint: fpOf(A), chainError: 'DEPTH_ZERO_SELF_SIGNED_CERT' };
  const ask = (payload, worker = 'd') => { try { return notes.answerWorkerAsk('tls-judge', payload, { worker }); } catch (e) { return { threw: e.code }; } };
  for (const [why, payload, worker] of [
    ['다른 작업자의 접속처', { subsystem: sub, mode: 'verify', host: '127.0.0.1', port: f.port, facts }, 'other'],
    ['작업자 이름 없음', { subsystem: sub, mode: 'verify', host: '127.0.0.1', port: f.port, facts }, undefined],
    ['줄바꿈이 든 주소', { subsystem: sub, mode: 'verify', host: '127.0.0.1\n[감사] 위조', port: f.port, facts }, 'd'],
    ['모르는 하위 시스템 이름(등록부를 불리지 못한다)', { subsystem: 'zz-new-sub', mode: 'verify', host: '127.0.0.1', port: f.port, facts }, 'd'],
    ['포트가 수가 아님', { subsystem: sub, mode: 'verify', host: '127.0.0.1', port: `${f.port}`, facts }, 'd'],
    ['본문이 배열', [1], 'd'],
  ]) assert.deepEqual(ask(payload, worker === undefined ? '' : worker), { threw: 'BAD_WORKER_ASK' }, why);
  assert.equal(T.tlsTrustStatus().subsystems.length, subsBefore, '하위 시스템 등록부가 늘지 않았다');
  assert.ok(notes.workerNoteKinds().scopeRejected >= 7, '범위 밖 물음을 센다');
  // 대소문자 · 앞뒤 공백이 다른 주소는 같은 접속처다(정규화해 판정에 넘긴다)
  // 포탈은 작업자가 보낸 지문을 다시 정규화한다(표기가 달라도 같은 지문 — 답에는 정규형이 실린다)
  const loose = fpOf(A).toLowerCase();
  assert.notEqual(loose, fpOf(A));
  const ans = notes.answerWorkerAsk('tls-judge', { subsystem: sub, mode: 'verify', host: ' 127.0.0.1 ', port: f.port, facts: { resumed: false, fingerprint: loose, meta: { subject: 'x'.repeat(500), evil: 'y' }, chainError: 'DEPTH_ZERO_SELF_SIGNED_CERT' } }, { worker: 'd' });
  assert.deepEqual({ ok: ans.ok, via: ans.via, fp: ans.fingerprint, subj: ans.meta.subject.length, keys: Object.keys(ans.meta) }, { ok: true, via: 'pin', fp: fpOf(A), subj: 200, keys: ['subject'] });
  // 예외 모드의 횟수: 작업자가 쓰는 하위 시스템의 것만 쌓인다(모르는 이름으로 등록부를 불리지 못한다)
  const cnt = (name) => T.tlsTrustStatus().subsystems.find((x) => x.subsystem === name)?.counts?.insecure || 0;
  const c0 = cnt(sub);
  const asks0 = s4.get('d').asks;
  assert.deepEqual(await s4.run('d', 'test.tlsFetch', { url, subsystem: sub, mode: 'insecure' }), { ok: true, status: 200 });
  await until(() => cnt(sub) === c0 + 1);
  assert.equal(s4.get('d').asks, asks0, '예외 모드는 묻지 않는다(판정이 없다)');
  assert.deepEqual(await s4.run('d', 'test.tlsFetch', { url, subsystem: 'cwtest', mode: 'insecure' }), { ok: true, status: 200 });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(T.tlsTrustStatus().subsystems.some((x) => x.subsystem === 'cwtest'), false, '모르는 하위 시스템의 횟수 알림은 버린다');
  // 지문 바꿔치기 상한(재점검 보안 축): 맡은 접속처여도 **서로 다른 새 지문** 은 창마다 몇 개까지만 판정한다 — 넘으면 판정 · 기록 없이 거절한다
  //   (지문만 바꿔 가며 물어 감사 로그를 밀어내고 승인 화면의 대기 지문을 바꾸고 포탈을 동기 저장으로 멈추던 길).
  let judged = 0; let tt = 1_000_000;
  notes._setWorkerNotesDepsForTest({ scope: () => [{ host: '10.9.9.9', port: 443 }], judge: () => { judged += 1; return { ok: false, reason: 'unknown' }; }, now: () => tt });
  const fpN = (n) => n.toString(16).padStart(64, '0').replace(/(..)(?=.)/g, '$1:').toUpperCase();
  const askFp = (n, extra = {}) => { try { notes.answerWorkerAsk('tls-judge', { subsystem: sub, mode: 'verify', host: '10.9.9.9', port: 443, facts: { resumed: false, fingerprint: fpN(n), ...extra } }, { worker: 'd' }); return 'judged'; } catch (e) { return e.code; } };
  const TRY = notes.FP_MAX_DISTINCT + 7;
  const res = Array.from({ length: TRY }, (_, i) => askFp(i + 1));
  assert.deepEqual(res, [...Array(notes.FP_MAX_DISTINCT).fill('judged'), ...Array(TRY - notes.FP_MAX_DISTINCT).fill('BAD_WORKER_ASK')]);
  assert.equal(judged, notes.FP_MAX_DISTINCT, '넘는 지문은 판정 함수에 닿지 않는다(기록 · 저장 없음)');
  assert.equal(askFp(1), 'judged', '이미 본 지문은 계속 판정한다(연결마다 묻는다)');
  assert.equal(askFp(1).toString(), 'judged');
  assert.equal(notes.answerWorkerAsk('tls-judge', { subsystem: sub, mode: 'verify', host: '10.9.9.9', port: 443, facts: { resumed: true, cached: null } }, { worker: 'd' }).ok, false, '재개된 세션의 물음은 지문 수에 넣지 않는다');
  assert.ok(notes.workerNoteKinds().fpRejected >= TRY - notes.FP_MAX_DISTINCT);
  // 재개 꼴(resumed)로 지문을 바꿔 물어도 같은 집합에 센다(재확인 보안 N2 — 재개 꼴은 세지 않아 새 지문 230개가 219건 판정됐다: 판정은 cached.fingerprint 로 한다)
  const j0 = judged;
  const askResumed = (n) => { try { notes.answerWorkerAsk('tls-judge', { subsystem: sub, mode: 'verify', host: '10.9.9.9', port: 443, facts: { resumed: true, cached: { via: 'pin', fingerprint: fpN(n) } } }, { worker: 'd' }); return 'judged'; } catch (e) { return e.code; } };
  assert.deepEqual([askResumed(500), askResumed(501), askResumed(1)], ['BAD_WORKER_ASK', 'BAD_WORKER_ASK', 'judged'], '이미 본 지문의 재개는 판정한다 · 새 지문의 재개는 상한에 걸린다');
  assert.equal(judged, j0 + 1);
  tt += notes.FP_WINDOW_MS + 1;
  assert.equal(askFp(99), 'judged', '창이 지나면 다시(인증서 교체)');
  // 판정 수 자체의 상한(접속처마다 · 창마다)
  judged = 0; tt += notes.FP_WINDOW_MS + 1;
  let over = 0; for (let i = 0; i < notes.JUDGE_MAX + 20; i++) if (askFp(7) !== 'judged') over += 1;
  assert.equal(over, 20); assert.equal(judged, notes.JUDGE_MAX);
  // 지문 상한은 저장소가 접속처마다 허용하는 신뢰 지문 수(TRUSTED_MAX)보다 작지 않다 — 작으면 **승인된** 지문도 거절돼 작업자 방식에서만 간헐 실패한다(재확인 보안 N6). 너무 넉넉하지도 않다.
  assert.ok(notes.FP_MAX_DISTINCT >= PT.TRUSTED_MAX && notes.FP_MAX_DISTINCT <= PT.TRUSTED_MAX * 2 && notes.JUDGE_MAX >= 60);
  // chainError 는 오류 코드 꼴만(자유 글 · 줄바꿈으로 포탈 콘솔 · 감사 줄에 가짜 줄을 만들지 못한다)
  notes._setWorkerNotesDepsForTest(null);   // 가짜 판정을 걷어 낸다(덮어쓰기는 지금 값 위에 얹힌다)
  notes._setWorkerNotesDepsForTest({ scope: () => [{ host: '127.0.0.1', port: f.port }] });
  const evil = notes.answerWorkerAsk('tls-judge', { subsystem: sub, mode: 'verify', host: '127.0.0.1', port: f.port, facts: { resumed: false, fingerprint: fpOf(B), chainError: 'X\n[auth] 로그인 성공: admin' } }, { worker: 'd' });
  assert.equal(evil.ok, false);
  assert.ok(!JSON.stringify(evil).includes('로그인 성공'), '자유 글 chainError 는 버린다');
  assert.equal(evil.info.chainError, 'UNKNOWN');
  notes._setWorkerNotesDepsForTest(null);
});

test('C5 — 포탈의 판정을 기다리는 동안 장비가 소켓을 닫으면, 통과 답이 온 뒤 요청은 곧바로 실패한다(닫힌 소켓을 넘겨 건별 시한까지 붙잡히지 않는다)', async () => {
  // 재점검 반증 M36: 이 동작은 소스 정규식으로만 고정돼 있었다 — 실제 작업자 · 실제 TLS 서버로 본다(되돌린 판은 요청의 시한까지 매달렸다).
  const tls = await import('node:tls');
  const srv = tls.createServer({ key: A.key, cert: A.cert }, (s) => { setTimeout(() => s.destroy(), 150); s.on('error', () => {}); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const sC = createSupervisor({ testTasks: true, log: quiet, ...CALM_PING, ...CALM_BOOT, env: CALM_ASK_ENV, onNote: async () => {},
      onAsk: async (kind, payload) => { await new Promise((r) => setTimeout(r, 600)); return { ok: true, via: 'pin', fingerprint: payload?.facts?.fingerprint || fpOf(A), meta: null }; } }); sups.push(sC);
    sC.ensure('c5');
    // 작업자 기동은 재지 않고(먼저 일 하나) 요청 시한은 크게 — '곧바로 실패' 와 '시한까지 붙잡힘' 을 가른다(2026-12-19 굶김 재현: 기동 포함 19초 > 4초).
    assert.equal(await sC.run('c5', 'test.echo', 1), 1);
    const TIMEOUT = 90_000;   // 시험 시한(--test-timeout 120초)보다 짧게 — 되돌린 판이 시험 시한 초과가 아니라 아래 단언으로 실패하게(반증 3차)
    const t0 = Date.now();
    const r = await sC.run('c5', 'test.tlsFetch', { url: `https://127.0.0.1:${srv.address().port}/x`, subsystem: 'vcenter', timeoutMs: TIMEOUT });
    const ms = Date.now() - t0;
    assert.equal(r.ok, false);
    assert.ok(ms < TIMEOUT / 2, `요청의 시한(${TIMEOUT}ms)까지 붙잡히지 않는다: ${ms}ms · ${r.message}`);
    assert.notEqual(r.code, 'ERR_TLS_PEER_UNTRUSTED', `판정은 통과였다 — 실패는 닫힌 소켓 탓이다: ${r.code} · ${r.message}`);
  } finally { await new Promise((r) => srv.close(r)); }
});
