// 랙 실장도 — 2026-12-23 76회차 W 축: 규칙은 있는데 시험이 없던 자리(일부러 되돌려도 아무 시험도 실패하지 않았다). 회차 실행 · 맡은 곳 · 저장 계정 갱신 · 보관 항목 감사.
//   셈(같은 장비 묶기 · 전력 · 통합 인벤토리)과 올린 행의 서버 찾기는 rackR76Wcount1223.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

process.env.CENTRAL_TOKEN = 'shared-central-token-1234567890abcdef';
const G = await pwRig('rackr76w', { edge: 'Edge-A' }); const { S, R, DB, ED, IDR, fleet, sent, hook, mk, wait, run, close, addI, addB, osOf, idracOf, acct, up } = G;
const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const { issueAgentToken } = await import(`${S}/central/agentTokens.js`); const { centralRouter } = await import(`${S}/routes/central.js`); const { listAudit } = await import(`${S}/audit.js`);
const express = (await import('express')).default; const app = express(); app.use(express.json()); app.use('/api/central', centralRouter); const srv = http.createServer(app); const port = await new Promise((r) => { srv.listen(0, '127.0.0.1', () => r(srv.address().port)); }); const token = issueAgentToken('Edge-A').token;
const db = await DB.pwDb(); let off = false; let refuse = null; let busy = false;   // off = 꺼진 엣지(요청을 가져가지 않는다) · refuse = 실행하지 않고 이 답을 보낸다
const pump = setInterval(async () => {
  if (off) { for (const { id } of db.all('SELECT id FROM ops')) Q.cancelQueuedEdgeJobs(id, '법인 엣지(‘Edge-A’)가 요청을 가져가지 않았습니다'); return; } if (busy) return; busy = true;
  try { for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true })) if (Q.startEdgeJob(j.id, 'Edge-A').go) Q.completeEdgeJob(j.id, 'Edge-A', refuse || await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null })); } finally { busy = false; }
}, 5);
after(() => { clearInterval(pump); srv.close(); G.done(); });
const row = async (op, k) => db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op, k); const cfg = (id) => JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); const to = (h) => sent.filter(([x]) => x === h).length;
const VC = path.join(G.tmp, 'vcenters.json'); const VC0 = fs.readFileSync(VC, 'utf8'); const back = () => fs.writeFileSync(VC, VC0); const warn = console.warn; const err = console.error;
const quiet = async (fn) => { console.warn = () => {}; console.error = () => {}; try { return await fn(); } finally { console.warn = warn; console.error = err; } };
const due = (id) => db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", Date.now() - 1000, id);
const tick = (id) => quiet(async () => { R._resetRunnerForTest(); await R.tick(); for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); assert.equal(R.isRunning(id), false); });

test('V35 점검이 남긴 글이 있는 회차도 바꾼 뒤의 자동 재검증 예약이 남는다(그 글을 거두며 회차 자료를 옛것으로 되돌리지 않는다)', { timeout: 60_000 }, async () => {
  const e = addI('PE', '10.95.4.1', { vcenterId: 'vcE' }); const c = addI('PF', '10.95.4.2'); const op = (await mk('v35', [e, c])).id;
  off = true; try { await quiet(() => wait(R.startPrecheck(op))); } finally { off = false; } assert.ok(cfg(op).readNote, '점검이 글을 남기지 않으면 이 시험은 뜻이 없다');
  await R.makePlan(op, {}); await wait(R.startWave(op, { ackAttention: true })); assert.equal((await row(op, c)).state, 'changed'); assert.ok(cfg(op).reverifyAt > Date.now(), '바꾼 서버가 있는데 재검증 예약이 없다'); assert.equal(cfg(op).readNote || '', ''); await close(op);
});

test('E10 · E11 vCenter 등록부가 깨져도 법인이 없는 iDRAC 과 물리 서버는 계속 된다 · E17 등록 파일이 아예 없는 새 설치도 된다', { timeout: 60_000 }, async () => {
  const [a, b, c] = [addI('PA', '10.95.1.1', { vcenterId: '' }), addB('pb', '10.95.1.2'), addI('PC', '10.95.1.3')]; const ops = []; for (const [n, k] of [['e10', a], ['e11', b], ['e17', c]]) ops.push((await mk(n, [k])).id);
  try { fs.writeFileSync(VC, '{깨짐'); await quiet(async () => { for (const o of ops.slice(0, 2)) await wait(R.startPrecheck(o)); }); assert.deepEqual([to('10.95.1.1') > 0, to('10.95.1.2') > 0], [true, true]); fs.rmSync(VC); await quiet(() => wait(R.startPrecheck(ops[2]))); assert.ok(to('10.95.1.3') > 0); } finally { back(); }
  for (const o of ops) await R.closeOp(o, { cancel: true });
});

test('G24 맡은 곳을 몰라 단계에서 뺀 서버 — 시험 대상 표지와 시작 시각이 남지 않는다', { timeout: 60_000 }, async () => {
  const a = addI('PD', '10.95.3.1', { vcenterId: 'vcD' }); const op = (await mk('g24', [a])).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {}); const j = JSON.parse(VC0); fs.writeFileSync(VC, JSON.stringify({ vcenters: j.vcenters.map((v) => (v.id === 'vcD' ? { ...v, collectMode: 'site', remoteAgent: '' } : v)) }));
  try { await quiet(() => wait(R.startWave(op, { ackAttention: true }))); } finally { back(); } const t = await row(op, a); assert.deepEqual([t.state, t.wave, t.pilot, t.started_at ?? null], ['pending', -1, 0, null]); assert.match(t.detail, /맡은 곳/); await R.closeOp(op, { cancel: true });
});

test('Y2 · Y3 단계에서 뺀 서버를 다시 대기로 — 등록에서 빠졌다 돌아온 서버도 받고, 둘 다 사전 점검부터 다시 한다', { timeout: 60_000 }, async () => {
  const [a, b] = [addI('PG', '10.95.5.1'), addI('PH', '10.95.5.2')]; const op = (await mk('y2', [a, b])).id; await wait(R.startPrecheck(op)); await R.makePlan(op, {});
  IDR.updateServer('PG', { host: 'https://10.95.5.9', password: 'OLD-1' }); IDR.removeServer('PH'); await quiet(() => wait(R.startWave(op, { ackAttention: true }))); assert.deepEqual([(await row(op, a)).reason, (await row(op, b)).reason], ['endpoint-moved', 'target-gone']);
  IDR.updateServer('PG', { host: 'https://10.95.5.1', password: 'OLD-1' }); addI('PH', '10.95.5.2'); assert.equal((await R.retryTargets(op, [a, b])).reset, 2); assert.deepEqual([(await row(op, a)).pre_state, (await row(op, b)).pre_state], [null, null]); await assert.rejects(R.startWave(op, { ackAttention: true }), /이 단계에 넣을 서버가 없습니다/);
  await wait(R.startPrecheck(op)); await wait(R.startWave(op, { ackAttention: true })); assert.deepEqual([(await row(op, a)).state, (await row(op, b)).state], ['changed', 'changed']); await close(op);
});

test('V37 엣지가 실행 오류로 회신한 재검증은 그 까닭을 적는다 · 계정이 잠겨 판정하지 못한 것은 ‘서버에 닿지 못했다’ 가 아니다', { timeout: 60_000 }, async () => {
  const e = addI('PI', '10.95.6.1', { vcenterId: 'vcE' }); const op = await run('v37', [e]); await close(op); due(op); refuse = { ok: false, error: 'x' }; try { await tick(op); } finally { refuse = null; } assert.match((await row(op, e)).detail, /^재검증 못 함 — 엣지가 실행 오류로 회신했습니다/); await tick(op);
  const o = addB('pj', '10.95.7.1', { username: 'admin' }); fleet.set('10.95.7.1', { root: 'OLD-1', admin: 'OLD-1' }); const two = await run('v40', [o], { accounts: { linuxLogin: ['admin'], root: true } }); await close(two); due(two); assert.equal((await row(two, o)).state, 'changed');
  hook.login = (h, a) => (h !== '10.95.7.1' ? null : a === 'admin' ? 'lockout' : 'unreachable'); try { await tick(two); } finally { hook.login = null; } assert.match((await row(two, o)).detail, /^재검증 못 함 — 서버가 로그인을 막고 있습니다/);
});

test('R76W-2 상태별 대수가 그대로인 실행(모두 통과한 점검 · 닫힌 회차의 재검증 · 목록에 없어 뺀 재검증)도 회차의 고친 시각이 바뀐다 — 화면이 이 시각으로 서버별 목록을 다시 읽는다', { timeout: 60_000 }, async () => {
  const a = addI('PU', '10.95.8.1'); const op = (await mk('w2', [a])).id; const { opView } = await import(`${S}/pwrotate/ops.js`); const seen = async () => { const d = await opView(op); return [d.updatedAt, JSON.stringify(d.summary.by)]; }; const gap = () => new Promise((r) => { setTimeout(r, 3); });
  /** 실행 앞뒤 — 대수는 같고 시각만 뒤여야 한다. */
  const step = async (what, fn) => { const b = await seen(); await gap(); await quiet(fn); const x = await seen(); assert.equal(x[1], b[1], `${what}: 대수가 바뀌면 이 시험은 뜻이 없다`); assert.ok(x[0] > b[0], `${what}: 고친 시각이 그대로다`); };
  await step('사전 점검', () => wait(R.startPrecheck(op))); await R.makePlan(op, {}); await wait(R.startWave(op, { ackAttention: true })); await step('열린 회차의 재검증', () => wait(R.startVerify(op, { re: true }))); await close(op); await step('닫힌 회차의 재검증', () => wait(R.startVerify(op, { re: true })));
  hook.login = () => 'unreachable'; try { await step('닫힌 회차 — 닿지 못한 재검증', () => wait(R.startVerify(op, { re: true }))); } finally { hook.login = null; }
  IDR.removeServer('PU'); await step('뺀 서버뿐인 재검증', async () => { await R.startVerify(op, { re: true }).then((r) => r.done, () => null); }); assert.match((await row(op, a)).detail, /^재검증 안 함 — /);
});

test('C40 같은 법인 · 같은 주소라도 엣지에 맡긴 물리 서버의 저장 비밀번호는 건드리지 않는다 · C43 도는 사이 vCenter 등록부를 못 읽어도 같은 법인의 둘째 등록까지 저장한다', { timeout: 60_000 }, async () => {
  const h = '10.96.1.1'; const a = addB('c40a', h); const b = addB('c40b', h, { agent: 'Edge-A' }); const op = await run('c40', [a]); assert.deepEqual([osOf(a).password === fleet.get(h).root, osOf(b).password], [true, 'OLD-1']); await close(op);
  const ip = '10.96.3.1'; const [x, y] = [addI('C43A', ip), addI('C43B', ip)]; try { const o2 = await quiet(() => run('c43', [x], { during: () => fs.writeFileSync(VC, '{깨짐') })); assert.notEqual(fleet.get(ip).root, 'OLD-1'); assert.deepEqual([idracOf(x).password, idracOf(y).password], [fleet.get(ip).root, fleet.get(ip).root]); back(); await close(o2); } finally { back(); }
});

test('Z21 엣지가 중앙 항목을 다 받아 가 보관본을 지운 것도 감사 기록에 남는다(지울 서버가 하나여도)', { timeout: 60_000 }, async () => {
  acct('ci', 'idrac', 'root', 'P1-common'); acct('co', 'os', 'mon', 'O1-common'); for (const [vc, via] of [['vcC', 'central'], ['vcE', 'edge']]) await up(`mv1,${vc},https://10.97.1.1,ci,TAGA1A,10.97.1.2,,co,${via}`);
  const q = new URLSearchParams({ agent: 'edge-a', applied: ED.sigOf(ED.edgeRowsFor('edge-a')), ok: '1', rm: '0', rej: '0' }); const r = await fetch(`http://127.0.0.1:${port}/api/central/bm-onboard?${q}`, { headers: { 'x-central-token': token, 'x-agent-name': 'Edge-A' } }); assert.equal(r.status, 200); await r.text();
  const l = listAudit({ limit: 100, q: 'held-settle' }); const got = (l.items || l.entries || l.rows || l).filter((x) => x.action === 'bm-usage.onboard.held-settle'); assert.equal(got.length, 1); assert.match(String(got[0].detail), /^옮긴 중앙 항목 1대 지움/); assert.equal(got[0].user, 'edge:Edge-A'); assert.equal(G.HOLD.heldEntries('idrac').length, 0);
});
