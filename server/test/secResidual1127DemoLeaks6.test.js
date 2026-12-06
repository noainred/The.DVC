/**
 * secResidual1127DemoLeaks6.test.js — 보안 잔여 11-27 G7 반증 6회차 must 2건(기준 커밋부터 있던 것 — 6회차가 재현).
 *
 *  A  GET /api/tools/san-flow · /api/tools/san-flow/job/:id 는 관리자 전용(adminOnly — operator 403)인데, mock 모드 데모 계정(요청 문맥 role admin + demoGuest)이
 *     사람이 등록한 SAN 스위치 플로우 작업의 추적 문구를 원문으로 받았다 — 'SSH 접속 시도 → (주소 가림):22 계정=<SSH 계정> 인증=비밀번호 …'
 *     (proxy/sshExec.js connect 의 추적 문구 · sanFlow.js 는 demoAccountView 로 포탈 계정 칸만 비웠다). 주기 수집(카운터 읽기) 작업도 같은 목록 · 같은 단건 경로다.
 *     adminOnly 라우트에는 operator 판본이 없으므로 데모 판본은 '데모(mock-san-) 장비의 것만'(G7 선례 — 백업 실행 · Bareos): 장비 · 플로우 · 작업 · 만들기 폼(hosts · candidates)의 패브릭 모두.
 *     뺀 수는 demoOnly + demoMasked, 단건(:id)은 '없음' 과 같은 404.
 *  B  GET /api/admin/datacenters(adminOnly)가 사람이 등록한 법인의 note 원문(메일 · 주소)을 데모에게 줬다 — 데모 판본은 note 를 비우고 뺀 수를 밝힌다.
 *     반증 nit E: 데모의 이 GET 이 전체 범위 백필(수집 서버 라벨 → 법인 자동 생성 = 파일 쓰기)을 일으켰다 — 데모 요청은 쓰지 않는다.
 *     정정(반증 전제): 'operator 는 다른 어떤 라우트로도 note 를 받지 않는다' 가 아니었다 — GET /tools/storage · storage-growth · storage-usage ·
 *     sanswitch · pdu 가 법인 목록을 통째로(note 포함) 실었다(operator 200 — 데모도 같은 판본이라 B 를 막아도 이 길로 받았다). 화면은 그 목록에서
 *     id · name 만 쓴다(웹 StorageMonTool · StorageGrowthTool · StorageUsageTool · SanSwitchTool · SanHostAttrib · PduTool) — 모두에게 id · name 만.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, '../src');
const J = (p) => JSON.stringify(path.join(SRC, p));

// 카나리 — 사람이 등록한 것(데모 판본에 실리면 안 된다)
const SSH_Q = 'sanuserQ';          // 사람 스위치 ① SSH 계정(사람이 누른 권한 점검 작업의 추적 문구)
const SSH_P = 'sanuserP';          // 사람 스위치 ② SSH 계정(주기 수집 — 카운터 읽기 작업의 추적 문구)
const FLOW_HOST = 'esx-realq-flowhost';   // 사람 스위치 ① 플로우 기록의 호스트 이름
const CHECK_OTHER = 'realqownflow';       // 사람 스위치 ② 권한 점검 기록(장비에 있는 사람 플로우 이름)
const NOTE = 'qmail9@corpq.example';      // 사람 법인 note(메일)
const NOTE_IP = '10.66.81.81';            // 사람 법인 note(주소)

function harnessScript() {
  return `
    const express = (await import('express')).default;
    const auth = await import(${J('auth/auth.js')});
    const { store } = await import(${J('store.js')});
    await store.refresh();
    const out = { seeds: {} };
    const tryi = async (k, f) => { try { const r = await f(); out.seeds[k] = r && r.ok === false ? 'FAIL ' + JSON.stringify(r).slice(0, 200) : 'ok'; return r; } catch (e) { out.seeds[k] = 'ERR ' + e.message; return null; } };
    // ── B 시드: 사람 법인(note) · 백필 대상 수집 서버(라벨 법인이 아직 없다)
    const DS = await import(${J('datacenter/store.js')});
    await tryi('dc', async () => DS.addDatacenter({ id: 'dc-realq2', name: 'dcn-realq', region: 'APAC', note: '담당 ${NOTE} VPN ${NOTE_IP}' }));
    // 반증 7회차 S-3: 지역은 인벤토리 vCenter 지역 값과 같은 것만 데모에게 — '유럽' 은 목 사이트 지역(generator SITES), 'APAC' 은 아니다
    await tryi('dc3', async () => DS.addDatacenter({ id: 'dc-realq3', name: 'dcn-realq3', region: '유럽', note: '' }));
    await tryi('collector', async () => (await import(${J('collector/registry.js')})).addCollector({ id: 'col-realq', name: 'col-realq', url: 'https://10.66.11.30:8443', token: 'tokQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ', datacenter: 'dcbf-realq' }, { managed: true }));
    // ── A 시드: 데모 SAN 스위치(mock-san-) → 사람 스위치 둘 → 플로우 기록 · 작업
    await tryi('sanDemo', async () => (await import(${J('sanswitch/poller.js')})).ensureSanSwitchDemo());
    const SR = await import(${J('sanswitch/registry.js')});
    const demoDev = SR.listDevices().find((d) => String(d.id).startsWith('mock-san-')) || null;
    out.demoDevId = demoDev ? demoDev.id : null;
    const d1 = await tryi('sanQ', async () => SR.saveDevice({ type: 'brocade', name: 'san-realq', host: '10.66.11.22', username: '${SSH_Q}', password: 'pw-SA-qq' }));
    const d2 = await tryi('sanP', async () => SR.saveDevice({ type: 'brocade', name: 'san-realp', host: '10.66.11.23', username: '${SSH_P}', password: 'pw-SA-pp' }));
    out.humanDevIds = [d1 && d1.id, d2 && d2.id];
    // 사람 스위치 ① 에 수집 스냅샷(데모 스위치 것을 복사 — 같은 호스트 HBA 가 로그인한 것으로 보인다): 만들기 폼(hosts · candidates)의 사람 패브릭
    const SS = await import(${J('sanswitch/store.js')});
    const dsnap = demoDev ? SS.getSnapshot(demoDev.id) : null;
    if (dsnap && d1) SS.putSnapshot({ ...JSON.parse(JSON.stringify(dsnap)), deviceId: d1.id, name: 'san-realq' });
    out.humanSnap = !!dsnap;
    const fs = await import('node:fs');
    const now = Date.now();
    const W1 = '10:00:00:00:c9:00:00:01'; const W2 = '50:00:00:00:00:00:00:02';
    fs.writeFileSync(process.env.CONFIG_DIR + '/san-flows.json', JSON.stringify({
      flows: [
        { deviceId: d1.id, name: 'dvc_realq000_01', state: 'active', srcdev: W1, dstdev: W2, ingrport: '1/1', hostName: '${FLOW_HOST}', createdAt: now, createdBy: 'fadm' },
        ...(demoDev ? [{ deviceId: demoDev.id, name: 'dvc_mockq000_01', state: 'active', srcdev: W1, dstdev: W2, ingrport: '1/2', hostName: 'esx-mockq-flowhost', createdAt: now, createdBy: 'demo-seed' }] : []),
      ],
      checks: { [d2.id]: { at: now, ok: true, kind: null, text: null, total: 1, portal: 0, others: ['${CHECK_OTHER}'], orphans: [], by: 'fadm' } },
    }));
    const FJ = await import(${J('sanswitch/flowJobs.js')});
    FJ._resetFlowsForTest();
    // 사람 작업은 루프백 닫힌 포트로 돌린다(접속 거절 — 추적 문구 'SSH 접속 시도 → … 계정=…' 는 접속 전에 남는다 · 기다림 없음)
    const fast = (d) => ({ ...SR.getDeviceWithSecret(d.id), host: '127.0.0.1', sshPort: 1 });
    const jobs = {};
    jobs.human = FJ.startFlowJob({ device: fast(d1), action: 'check', user: 'flowbyuserq' });
    jobs.periodic = FJ.startFlowJob({ device: fast(d2), action: 'show', flows: [{ name: 'dvc_realp000_01' }], user: '주기 수집', periodic: true });
    jobs.demo = demoDev ? FJ.startFlowJob({ device: SR.getDeviceWithSecret(demoDev.id), action: 'check', user: 'demo-seed' }) : { issue: 'no demo device' };
    out.jobs = jobs;
    const until = Date.now() + 20000;
    while (Date.now() < until && ['human', 'periodic', 'demo'].some((k) => jobs[k].id && (FJ.getFlowJob(jobs[k].id) || {}).status !== 'done')) await new Promise((r) => setTimeout(r, 100));
    out.jobStatus = Object.fromEntries(Object.entries(jobs).map(([k, j]) => [k, j.id ? (FJ.getFlowJob(j.id) || {}).status : j.issue]));
    // ── 계정 · 서버(실제 authMiddleware · requireEnrolled · 라우터 스택)
    const mk = (u) => auth.createUser(u, { trusted: true });
    mk({ username: 'fadm', role: 'admin', password: 'Passw0rd!long1' });
    mk({ username: 'oper', role: 'operator', password: 'Passw0rd!long1' });
    const tok = (name) => { const u = auth.getUser(name); const sid = 'sid-' + name; const exp = Math.floor(Date.now() / 1000) + 3600;
      const t = auth.signToken({ sub: name, role: u.role, name: u.name || name, src: 'local', tv: u.tokenVersion || 0, sid }, { exp });
      auth.noteIssuedSession({ sub: name, sid, exp }); return t; };
    const TOK = { demo: tok(auth.DEMO_USERNAME), fadm: tok('fadm'), oper: tok('oper') };
    const R = ${JSON.stringify(path.join(SRC, 'routes') + '/')};
    const app = express(); app.use(express.json({ limit: '2mb' }));
    for (const [pre, f, n] of [['/api/admin', 'admin.js', 'adminRouter'], ['/api', 'api.js', 'api']]) { const m = await import(R + f); app.use(pre, auth.authMiddleware, auth.requireEnrolled, m[n]); }
    app.use((err, req, res, _n) => res.status(500).json({ err: String(err?.message || err) }));
    const srv = app.listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
    const base = 'http://127.0.0.1:' + srv.address().port;
    const call = async (who, p, tries = 0) => {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 30000);
      try { const r = await fetch(base + p, { headers: { authorization: 'Bearer ' + TOK[who] }, signal: ac.signal }); const txt = await r.text();
        if (r.status === 429 && tries < 6) { await new Promise((ok) => setTimeout(ok, 2000)); return call(who, p, tries + 1); }
        return { st: r.status, txt }; }
      catch (e) { return { st: -1, txt: String(e.message) }; } finally { clearTimeout(t); }
    };
    // B 의 nit E: 데모 GET 이 먼저 — 그 뒤 백필 법인(dcbf-realq)이 생겼는지 본다. 관리자 GET 이 만드는 것(양성 대조)은 그다음.
    out.r = {};
    out.r.dcDemo = await call('demo', '/api/admin/datacenters');
    out.backfillAfterDemo = DS.listDatacenters().some((d) => String(d.id) === 'dcbf-realq');
    out.r.dcOper = await call('oper', '/api/admin/datacenters');
    out.r.dcAdmin = await call('fadm', '/api/admin/datacenters');
    out.backfillAfterAdmin = DS.listDatacenters().some((d) => String(d.id) === 'dcbf-realq');
    // B 정정: 법인 목록을 싣는 도구 GET 다섯(operator 200)
    out.tools = {};
    for (const p of ['/api/tools/storage', '/api/tools/storage-growth', '/api/tools/storage-usage', '/api/tools/sanswitch', '/api/tools/pdu']) {
      out.tools[p] = { oper: await call('oper', p), demo: await call('demo', p), fadm: await call('fadm', p) };
    }
    // A
    for (const who of ['demo', 'oper', 'fadm']) out.r['flow_' + who] = await call(who, '/api/tools/san-flow');
    for (const k of ['human', 'periodic', 'demo']) {
      if (!jobs[k].id) continue;
      for (const who of ['demo', 'oper', 'fadm']) out.r['job_' + k + '_' + who] = await call(who, '/api/tools/san-flow/job/' + jobs[k].id);
    }
    out.r.job_missing_demo = await call('demo', '/api/tools/san-flow/job/ffffffffffffffff');
    // 만들기 폼 ① hosts(스위치별) · ② candidates(호스트별 — 모든 스위치 패브릭)
    out.r.hosts_missing_demo = await call('demo', '/api/tools/san-flow/hosts?deviceId=sw-nonexistent');
    for (const who of ['demo', 'fadm']) out.r['hosts_human_' + who] = await call(who, '/api/tools/san-flow/hosts?deviceId=' + encodeURIComponent(d1.id));
    out.r.hosts_demo_fadm = demoDev ? await call('fadm', '/api/tools/san-flow/hosts?deviceId=' + encodeURIComponent(demoDev.id)) : null;
    let hostId = null; try { hostId = (JSON.parse(out.r.hosts_demo_fadm.txt).hosts || [])[0].id; } catch { /* 아래 시험이 밝힌다 */ }
    out.candHostId = hostId;
    if (hostId) for (const who of ['demo', 'fadm']) out.r['cand_' + who] = await call(who, '/api/tools/san-flow/candidates?hostId=' + encodeURIComponent(hostId));
    // ── 반증 7회차
    out.r.dcOrderDemo = await call('demo', '/api/admin/datacenter-order');
    out.r.dcOrderAdmin = await call('fadm', '/api/admin/datacenter-order');
    const post = async (who, p, b) => {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 30000);
      try { const r = await fetch(base + p, { method: 'POST', headers: { authorization: 'Bearer ' + TOK[who], 'content-type': 'application/json' }, body: JSON.stringify(b), signal: ac.signal }); return { st: r.status, txt: await r.text() }; }
      catch (e) { return { st: -1, txt: String(e.message) }; } finally { clearTimeout(t); }
    };
    // S-1: 미리보기(감사 생략 POST) — 데모가 사람 스위치 ②(권한 점검 통과 기록이 있다)로 부르면 없는 스위치와 같은 404 · 관리자는 판정을 지나 만들기 판정까지 간다
    const pv = (dev) => ({ deviceId: dev, hostId: hostId || 'h-none', hba: W1, targets: [W2] });
    out.r.prev_human_demo = await post('demo', '/api/tools/san-flow/preview', pv(d2.id));
    out.r.prev_missing_demo = await post('demo', '/api/tools/san-flow/preview', pv('sw-nonexistent'));
    out.r.prev_human_fadm = await post('fadm', '/api/tools/san-flow/preview', pv(d2.id));
    // S-2: 주기 회차 — 활성 플로우가 있는 두 스위치(사람 ① · 데모)를 꺼짐으로 건너뛴 회차 하나(작업을 시작하지 않는다)
    FJ.scheduleFlowShows((id) => ({ id, enabled: false }));
    for (const who of ['demo', 'fadm']) out.r['cyc_' + who] = await call(who, '/api/tools/san-flow');
    // T-1: 사람 작업 11건을 더 — 데모 판본은 '거른 뒤 10건' 이라 더 오래된 데모 작업이 남아야 한다(먼저 자르면 사람 작업 10건에 밀려 빈다)
    out.manyStarted = 0;
    for (let i = 0; i < 11; i++) {
      const j = FJ.startFlowJob({ device: fast(d1), action: 'check', user: 'flowbyuserq' });
      if (j.id) out.manyStarted += 1;
      const u2 = Date.now() + 10000;
      while (j.id && Date.now() < u2 && (FJ.getFlowJob(j.id) || {}).status !== 'done') await new Promise((r) => setTimeout(r, 50));
    }
    out.r.many_demo = await call('demo', '/api/tools/san-flow');
    // T-2(재반증 7회차 should — 범위 데모 갈래): 데모 계정에 vCenter 범위를 걸고(관리자 화면이 updateUser 로 거는 것과 같다) 사람 법인 둘을 범위 안 vCenter 에 묶는다 —
    //   dc-realq2(메모 · 'APAC' — 어느 사이트 지역도 아님) · dc-realq3('유럽' — 범위 **밖** 사이트의 지역). 범위 갈래도 데모 판본(메모 비움)이고, 지역 근거는 범위 안 사이트만이다.
    const snap0 = store.get();
    out.scopeVcs = (snap0?.vcenters || []).filter((v) => ['vc-us-east', 'vc-ap-northeast'].includes(v.id)).map((v) => [v.id, v.location?.region || '']);
    out.allSiteRegions = [...new Set((snap0?.rollups?.sites || []).map((s) => s?.location?.region || s?.region).filter(Boolean))];
    out.assignScoped = DS.setVcenterDatacenterMany([['vc-us-east', 'dc-realq2'], ['vc-ap-northeast', 'dc-realq3']]);
    out.scopeSet = auth.updateUser(auth.DEMO_USERNAME, { scope: { vcenters: ['vc-us-east', 'vc-ap-northeast'] } }, { trusted: true });
    TOK.demo = tok(auth.DEMO_USERNAME);   // 범위를 바꾸면 토큰 판(tv)이 바뀔 수 있다 — 다시 발급
    out.r.dcScopedDemo = await call('demo', '/api/admin/datacenters');
    out.r.dcOrderScopedDemo = await call('demo', '/api/admin/datacenter-order');
    srv.close();
    fs.writeFileSync(process.env.CONFIG_DIR + '/harness-out.json', JSON.stringify(out));
    console.log('@@done');
    process.exit(0);`;
}

let H = null;
function harness() {
  if (H) return H;
  const dir = tmpDir('sec1127leaks6-');
  const r = spawnSync(process.execPath, ['--input-type=module', '--experimental-sqlite', '-e', harnessScript()], {
    env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'mock', AUTH_ENABLED: 'true', AUTH_SECRET: 'x'.repeat(40), OTP_ROLE_ENFORCE: 'false', SETTINGS_OWNERS: 'fadm' },
    encoding: 'utf8', cwd: path.resolve(SRC, '..'), timeout: 300_000, maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(r.status, 0, (r.stderr || '').slice(-3000));
  assert.ok(r.stdout.includes('@@done'), r.stdout.slice(-600) + (r.stderr || '').slice(-600));
  H = JSON.parse(fs.readFileSync(path.join(dir, 'harness-out.json'), 'utf8'));
  return H;
}
const body = (x) => { try { return JSON.parse(x.txt); } catch { return null; } };

test('시드 — 사람 · 데모 SAN 스위치 · 작업 3건(사람 점검 · 주기 카운터 읽기 · 데모 점검)이 끝났고, 사람 법인 · 수집 서버가 있다', () => {
  const h = harness();
  for (const k of ['dc', 'dc3', 'collector', 'sanDemo', 'sanQ', 'sanP']) assert.equal(h.seeds[k], 'ok', `시드 ${k}: ${h.seeds[k]}`);
  assert.ok(h.demoDevId, '데모 SAN 스위치(mock-san-)가 있어야 데모 판본의 양성 대조가 된다');
  assert.deepEqual(h.jobStatus, { human: 'done', periodic: 'done', demo: 'done' }, JSON.stringify(h.jobStatus));
  assert.equal(h.humanSnap, true, '데모 스위치 스냅샷이 있어야 사람 스위치 패브릭(만들기 폼)을 시드한다');
});

test('A-1 GET /api/tools/san-flow — 데모 판본은 데모 스위치의 장비 · 플로우 · 작업만(사람 SSH 계정 · 플로우 호스트 · 점검 기록 없음) · 뺀 수를 밝힌다', () => {
  const h = harness();
  const adm = h.r.flow_fadm; const dem = h.r.flow_demo;
  assert.equal(adm.st, 200, adm.txt.slice(0, 300));
  // 양성 대조: 관리자 판본에는 카나리가 다 있다(시드가 실제로 그 값을 만들었다)
  for (const c of [SSH_Q, SSH_P, FLOW_HOST, CHECK_OTHER]) assert.ok(adm.txt.includes(c), `관리자 판본에 ${c} 이(가) 있어야 한다(시드 확인)`);
  assert.equal(h.r.flow_oper.st, 403, 'operator 는 이 도구를 못 연다(adminOnly — 데모 판본의 기준이 operator 판본이 아닌 이유)');
  assert.equal(dem.st, 200, dem.txt.slice(0, 300));
  for (const c of [SSH_Q, SSH_P, FLOW_HOST, CHECK_OTHER]) assert.ok(!dem.txt.includes(c), `데모 판본에 사람 스위치의 ${c} 이(가) 실렸다`);
  const b = body(dem);
  assert.ok(b.devices.length > 0 && b.devices.every((d) => String(d.id).startsWith('mock-san-')), `데모 판본 장비는 mock-san- 만: ${b.devices.map((d) => d.id).join(',')}`);
  assert.ok(b.flows.length > 0 && b.flows.every((f) => String(f.deviceId).startsWith('mock-san-')), `데모 판본 플로우는 mock-san- 장비 것만: ${b.flows.map((f) => f.deviceId).join(',')}`);
  assert.ok(b.jobs.length > 0 && b.jobs.every((j) => String(j.deviceId).startsWith('mock-san-')), `데모 판본 작업은 mock-san- 장비 것만: ${b.jobs.map((j) => j.deviceId).join(',')}`);
  assert.equal(b.demoOnly, true);
  assert.deepEqual(b.demoMasked, { devices: 2, flows: 1, flowJobs: 2 }, '뺀 수(사람 스위치 2 · 플로우 1 · 작업 2 — 사람 점검 + 주기 카운터 읽기)');
  // 관리자 판본은 표지가 없다(뺀 것 없음)
  const ab = body(adm);
  assert.equal(ab.demoOnly, undefined); assert.equal(ab.demoMasked, undefined);
  assert.ok(ab.jobs.some((j) => j.periodic === true), '관리자 판본에 주기 작업이 보인다(같은 목록 경로)');
});

test('A-2 GET /api/tools/san-flow/job/:id — 데모 계정이 사람 작업(사람 점검 · 주기 카운터 읽기)을 id 로 열면 없는 작업과 같은 404, 데모 작업은 200', () => {
  const h = harness();
  const miss = h.r.job_missing_demo;
  assert.equal(miss.st, 404);
  for (const k of ['human', 'periodic']) {
    const adm = h.r[`job_${k}_fadm`]; const dem = h.r[`job_${k}_demo`];
    assert.equal(adm.st, 200, `${k} 관리자 ${adm.txt.slice(0, 200)}`);
    assert.ok(adm.txt.includes(k === 'human' ? SSH_Q : SSH_P), `${k} 관리자 판본에 SSH 계정이 추적 문구에 있다(시드 확인)`);
    assert.equal(h.r[`job_${k}_oper`].st, 403, `${k} operator 403`);
    assert.equal(dem.st, 404, `${k} 데모: ${dem.txt.slice(0, 300)}`);
    assert.equal(dem.txt, miss.txt, `${k} 데모 404 본문이 '없는 작업' 과 같아야 한다(있음을 알리지 않는다)`);
  }
  const dj = h.r.job_demo_demo;
  assert.equal(dj.st, 200, dj.txt.slice(0, 300));
  assert.ok(String(body(dj).job.deviceId).startsWith('mock-san-'));
});

test('A-3 만들기 폼 GET /api/tools/san-flow/hosts · candidates — 데모 계정에 사람 스위치는 없는 스위치와 같고(404), 후보는 데모 스위치 패브릭만', () => {
  const h = harness();
  const miss = h.r.hosts_missing_demo;
  assert.equal(miss.st, 404);
  const adm = h.r.hosts_human_fadm; const dem = h.r.hosts_human_demo;
  assert.equal(adm.st, 200, adm.txt.slice(0, 200));
  assert.ok((body(adm).hosts || []).length > 0, '관리자 판본: 사람 스위치에 로그인한 호스트가 있다(시드 확인)');
  assert.equal(dem.st, 404, `데모가 사람 스위치의 호스트 목록을 받았다: ${dem.txt.slice(0, 200)}`);
  assert.equal(dem.txt, miss.txt, '없는 스위치와 같은 404 본문');
  assert.ok(h.candHostId, '후보 시험용 호스트(데모 스위치에 로그인한 것)');
  const ca = body(h.r.cand_fadm); const cd = body(h.r.cand_demo);
  assert.equal(h.r.cand_fadm.st, 200); assert.equal(h.r.cand_demo.st, 200);
  assert.ok(ca.hbas.some((x) => x.deviceId === h.humanDevIds[0]), `관리자 판본 후보에 사람 스위치 포트가 있다(시드 확인): ${JSON.stringify(ca.hbas.map((x) => x.deviceId))}`);
  assert.ok(cd.hbas.length > 0 && cd.hbas.every((x) => String(x.deviceId).startsWith('mock-san-')), `데모 판본 후보는 데모 스위치만: ${JSON.stringify(cd.hbas.map((x) => x.deviceId))}`);
});

test('B-1 GET /api/admin/datacenters — 데모 판본은 사람 법인 note 를 비우고(이름은 그대로 · 지역은 vCenter 사이트 지역과 같은 것만) 뺀 수를 밝힌다 · 관리자는 원문', () => {
  const h = harness();
  const adm = h.r.dcAdmin; const dem = h.r.dcDemo;
  assert.equal(adm.st, 200); assert.ok(adm.txt.includes(NOTE) && adm.txt.includes(NOTE_IP), '관리자 판본에 note 원문(시드 확인)');
  assert.equal(h.r.dcOper.st, 403, 'operator 는 이 라우트를 못 연다');
  assert.equal(dem.st, 200, dem.txt.slice(0, 300));
  assert.ok(!dem.txt.includes(NOTE) && !dem.txt.includes(NOTE_IP), `데모 판본에 법인 note 가 실렸다: ${dem.txt.slice(0, 400)}`);
  const b = body(dem);
  const q = b.datacenters.find((d) => d.id === 'dc-realq2');
  assert.ok(q && q.name === 'dcn-realq', '이름은 그대로(operator 도 도구 화면의 법인 선택 목록에서 이름을 받는다)');
  assert.equal(q.note, '', 'note 칸은 남기고 비운다(화면의 칸 모양 유지)');
  // 반증 7회차 S-3: 지역은 인벤토리 vCenter 지역 값과 같은 것만 — 'APAC'(목 사이트에 없음)은 비우고, '유럽'(목 사이트 지역)은 남긴다
  assert.equal(q.region, '', `사람이 적은 지역 글자(APAC)는 비운다: ${JSON.stringify(q)}`);
  const q3 = b.datacenters.find((d) => d.id === 'dc-realq3');
  assert.equal(q3?.region, '유럽', `vCenter 지역과 같은 지역은 남긴다: ${JSON.stringify(q3)}`);
  assert.equal(body(adm).datacenters.find((d) => d.id === 'dc-realq2')?.region, 'APAC', '관리자 판본은 원문');
  for (const d of b.datacenters) assert.deepEqual(Object.keys(d).sort(), ['id', 'name', 'note', 'region'], `데모 판본은 허용 목록 칸만: ${JSON.stringify(d)}`);
  assert.equal(b.demoOnly, true);
  assert.ok(Number.isInteger(b.demoMasked?.notes) && b.demoMasked.notes >= 1, `뺀 note 수: ${JSON.stringify(b.demoMasked)}`);
  assert.ok(Number.isInteger(b.demoMasked?.regions) && b.demoMasked.regions >= 1, `뺀 지역 수: ${JSON.stringify(b.demoMasked)}`);
  assert.equal(body(adm).demoMasked, undefined, '관리자 판본은 표지 없음');
});

test('B-2 반증 nit E — 데모 계정의 GET /api/admin/datacenters 는 백필(법인 자동 생성 = 등록부 쓰기)을 하지 않는다 · 관리자 GET 은 한다', () => {
  const h = harness();
  assert.equal(h.backfillAfterDemo, false, '데모 GET 뒤에 수집 서버 라벨 법인(dcbf-realq)이 생겼다 — 데모 요청이 전역 등록부를 썼다');
  assert.equal(h.backfillAfterAdmin, true, '관리자 GET 은 예전처럼 백필한다(양성 대조)');
});

test('B-3 정정 — 법인 목록을 싣는 도구 GET 다섯(operator · 데모 200)은 note 를 싣지 않는다(id · name 만) · 이름은 그대로', () => {
  const h = harness();
  for (const [p, r] of Object.entries(h.tools)) {
    for (const who of ['oper', 'demo', 'fadm']) {
      const x = r[who];
      assert.equal(x.st, 200, `${p} ${who}: ${x.txt.slice(0, 200)}`);
      assert.ok(!x.txt.includes(NOTE) && !x.txt.includes(NOTE_IP), `${p} ${who} 응답에 법인 note 가 실렸다`);
      const dcs = body(x).datacenters;
      assert.ok(Array.isArray(dcs) && dcs.some((d) => d && d.id === 'dc-realq2' && d.name === 'dcn-realq'), `${p} ${who}: 법인 선택 목록(id · name)은 그대로`);
      assert.ok(dcs.every((d) => d && Object.keys(d).every((k) => k === 'id' || k === 'name')), `${p} ${who}: 법인 항목은 id · name 만 — ${JSON.stringify(dcs[0])}`);
    }
  }
});

test('반증 7회차 S-3 GET /api/admin/datacenter-order — 데모 판본의 지역도 같은 판정(인벤토리 vCenter 지역 값만) · 관리자는 원문', () => {
  const h = harness();
  const dem = body(h.r.dcOrderDemo); const adm = body(h.r.dcOrderAdmin);
  assert.equal(h.r.dcOrderDemo.st, 200, h.r.dcOrderDemo.txt.slice(0, 300));
  assert.equal(dem.datacenters.find((d) => d.id === 'dc-realq2')?.region, '', JSON.stringify(dem.datacenters.slice(0, 3)));
  assert.equal(dem.datacenters.find((d) => d.id === 'dc-realq3')?.region, '유럽');
  assert.ok(dem.demoOnly === true && dem.demoMasked?.regions >= 1, JSON.stringify(dem.demoMasked));
  assert.equal(adm.datacenters.find((d) => d.id === 'dc-realq2')?.region, 'APAC');
  assert.equal(adm.demoMasked, undefined);
});

test('반증 7회차 S-3 datacenterDemoView(순수) — 허용 목록 · 메모 비움 · 아는 지역만 · 뺀 수', async () => {
  const { datacenterDemoView } = await import('../src/datacenter/store.js');
  const v = datacenterDemoView([{ id: 'a', name: 'A', region: 'KR', note: 'n', contact: 'x@y' }, { id: 'b', name: 'B', region: '유럽', note: '' }, { id: 'c', name: 'C' }], new Set(['유럽']));
  assert.deepEqual(v.datacenters, [{ id: 'a', name: 'A', region: '', note: '' }, { id: 'b', name: 'B', region: '유럽', note: '' }, { id: 'c', name: 'C', region: '', note: '' }]);
  assert.deepEqual(v.demoMasked, { notes: 1, regions: 1 }); assert.equal(v.demoOnly, true);
  assert.deepEqual(datacenterDemoView([{ id: 'b', name: 'B', region: '유럽', note: '' }], new Set(['유럽'])), { datacenters: [{ id: 'b', name: 'B', region: '유럽', note: '' }] }, '뺀 것이 없으면 표지 없음');
  assert.equal(datacenterDemoView([{ id: 'a', name: 'A', region: 'KR' }], null).datacenters[0].region, '', '지역 집합이 없으면 비운다(안전한 쪽)');
});

test('반증 7회차 S-1 POST /api/tools/san-flow/preview — 데모가 사람 스위치로 부르면 없는 스위치와 같은 404 · 관리자는 판정을 지난다', () => {
  const h = harness();
  const dem = h.r.prev_human_demo; const miss = h.r.prev_missing_demo; const adm = h.r.prev_human_fadm;
  assert.equal(miss.st, 404, miss.txt.slice(0, 200));
  assert.equal(dem.st, 404, `데모 · 사람 스위치: ${dem.txt.slice(0, 300)}`);
  assert.equal(dem.txt, miss.txt, '데모 404 본문이 없는 스위치와 같아야 한다');
  assert.notEqual(adm.st, 404, `관리자는 사람 스위치를 찾는다(점검 · 스냅샷 판정까지 간다): ${adm.st} ${adm.txt.slice(0, 200)}`);
  for (const c of ['known', 'cmds', 'setcontext']) assert.ok(!dem.txt.includes(c), `데모 응답에 ${c}`);
});

test('반증 7회차 S-2 GET /api/tools/san-flow showCycle — 데모 판본은 데모 스위치의 회차만 센다 · 관리자는 전부', () => {
  const h = harness();
  const dem = body(h.r.cyc_demo); const adm = body(h.r.cyc_fadm);
  assert.deepEqual({ devices: adm.showCycle.devices, started: adm.showCycle.started, skipped: adm.showCycle.skipped }, { devices: 2, started: 0, skipped: { 꺼짐: 2 } }, JSON.stringify(adm.showCycle));
  assert.deepEqual({ devices: dem.showCycle.devices, started: dem.showCycle.started, skipped: dem.showCycle.skipped }, { devices: 1, started: 0, skipped: { 꺼짐: 1 } }, JSON.stringify(dem.showCycle));
  assert.equal(dem.showCycle.at, adm.showCycle.at, '같은 회차');
});

test('반증 7회차 T-1 GET /api/tools/san-flow — 사람 작업이 10건을 넘어도 데모 판본은 거른 뒤 자르므로 데모 작업이 남는다', () => {
  const h = harness();
  assert.equal(h.manyStarted, 11, '사람 작업 11건을 더 시작했다(시드 확인)');
  const b = body(h.r.many_demo);
  assert.equal(h.r.many_demo.st, 200);
  assert.ok(b.jobs.length >= 1 && b.jobs.every((j) => String(j.deviceId).startsWith('mock-san-')), `데모 작업이 남아야 한다: ${JSON.stringify(b.jobs.map((j) => j.deviceId))}`);
  assert.equal(b.demoMasked.flowJobs, 13, `뺀 작업 수(사람 2 + 11): ${JSON.stringify(b.demoMasked)}`);
});

test('T-2(재반증 7회차 should) — 범위 데모 계정: 법인 목록 · 순서 라우트의 범위 갈래도 데모 판본(메모 비움 · 허용 칸) · 지역 근거는 범위 안 사이트 지역만', () => {
  const h = harness();
  // 전제(시드가 닿았다): 범위 vCenter 둘의 지역 · 범위 밖에만 있는 '유럽' 이 사이트 지역에 있다 · 할당 · 범위 설정 성공
  const scopeRegions = new Set(h.scopeVcs.map(([, r]) => r));
  assert.equal(h.scopeVcs.length, 2, `범위 vCenter 둘이 목 인벤토리에 있다: ${JSON.stringify(h.scopeVcs)}`);
  assert.ok(h.allSiteRegions.includes('유럽') && !scopeRegions.has('유럽'), `'유럽' 은 범위 밖 사이트 지역: ${JSON.stringify([h.allSiteRegions, h.scopeVcs])}`);
  assert.ok(!scopeRegions.has('APAC'));
  assert.equal(h.assignScoped?.ok, true, JSON.stringify(h.assignScoped));
  assert.equal(h.scopeSet?.ok, true, JSON.stringify(h.scopeSet));
  // ① /datacenters 범위 갈래(mX — 데모 판본을 빼먹으면 메모 원문이 다시 나간다)
  const r = h.r.dcScopedDemo;
  assert.equal(r.st, 200, r.txt.slice(0, 300));
  assert.ok(!r.txt.includes(NOTE) && !r.txt.includes(NOTE_IP), `범위 데모 판본에 법인 메모가 실렸다: ${r.txt.slice(0, 400)}`);
  const b = JSON.parse(r.txt);
  assert.equal(b.scoped, true);
  const byId = Object.fromEntries(b.datacenters.map((d) => [d.id, d]));
  assert.ok(byId['dc-realq2'] && byId['dc-realq3'], `범위 안 사람 법인 둘: ${JSON.stringify(b.datacenters.map((d) => d.id))}`);
  for (const d of b.datacenters) assert.deepEqual(Object.keys(d).sort(), ['id', 'name', 'note', 'region'], `허용 칸만: ${JSON.stringify(d)}`);
  assert.equal(byId['dc-realq2'].region, '', "'APAC' 는 어느 사이트 지역도 아니다");
  assert.equal(byId['dc-realq3'].region, '', "'유럽' 은 범위 밖 사이트의 지역 — 범위 계정의 근거가 아니다(mR)");
  assert.equal(b.demoOnly, true);
  assert.equal(b.demoMasked?.notes, 1);
  assert.equal(b.demoMasked?.regions, 2);
  // ② /datacenter-order 범위 갈래(mS — 원문 지역을 내보내면 'APAC' · '유럽' 이 보인다)
  const o = h.r.dcOrderScopedDemo;
  assert.equal(o.st, 200, o.txt.slice(0, 300));
  const ob = JSON.parse(o.txt);
  assert.equal(ob.scoped, true);
  assert.ok(!o.txt.includes('APAC') && !o.txt.includes('"유럽"'), `범위 데모 순서 판본에 지역 원문: ${o.txt.slice(0, 400)}`);
  for (const d of ob.datacenters) assert.deepEqual(Object.keys(d).sort(), ['id', 'name', 'region']);
  assert.equal(ob.demoMasked?.regions, 2);
});

test('nit N-D — 손으로 고친 등록부의 비문자열 region 도 비우고 뺀 수에 센다(datacenterDemoView)', async () => {
  const { datacenterDemoView } = await import('../src/datacenter/store.js');
  const v = datacenterDemoView([{ id: 'a', name: 'A', region: 42 }, { id: 'b', name: 'B', region: { x: 1 } }, { id: 'c', name: 'C', region: '' }, { id: 'd', name: 'D' }], new Set(['42']));
  assert.deepEqual(v.datacenters.map((d) => d.region), ['', '', '', '']);
  assert.equal(v.demoMasked?.regions, 2, '숫자 · 객체 지역 둘(빈 값 · 없음은 세지 않는다)');
});
