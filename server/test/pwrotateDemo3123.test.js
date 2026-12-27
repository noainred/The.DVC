import './_isolateConfig.js';
/**
 * pwrotateDemo3123.test.js — v3.141: 비밀번호 일괄 변경의 데모(mock) 분리 — **데모는 데모 자리에만 쓴다**(`pwrotate/demoMode.js` · 반증 D-13).
 *   데모에서 돌린 회차가 ① 등록부의 실제 저장 비밀번호를 가짜 값으로 덮고 ② 실제 모드의 원장에 '검증됨' 으로 남고 ③ 데모로 도는 엣지의 가짜 성공이 실제 중앙에 남고
 *   ④ 데모로 도는 중앙이 실제 엣지에 변경 묶음을 내주고 ⑤ auto 가 목으로 채운 vCenter 의 가짜 VM 이 대상 목록에 올랐다 — 다섯 가지를 **실제 길**(등록부 · 실행기 · 중앙 라우터 · 엣지 워커 · 관리 라우트)로 본다.
 * 가짜 통로만 쓴다(데모 통로는 접속하지 않는다). 중앙과 엣지가 한 프로세스에 있으므로 엣지의 모드는 `inMode` 로 정한다(실제로는 엣지 프로세스의 데이터 소스다).
 */
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwdemo3123-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE;   // 데이터 소스를 정하지 않은 새 설치 = 데모
process.env.CENTRAL_TOKEN = 'shared-token-pwdemo-3123-abcdefghijklmnop'; delete process.env.PWROTATE_HTTP_ALLOW;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const { config } = await import('../src/config.js');
const { setDataSource, getDataSource } = await import('../src/runtime-settings.js');
const M = await import('../src/pwrotate/demoMode.js');
const Db = await import('../src/pwrotate/db.js');
const L = await import('../src/pwrotate/ledger.js');
const O = await import('../src/pwrotate/ops.js');
const R = await import('../src/pwrotate/runner.js');
const X = await import('../src/pwrotate/exec.js');
const E = await import('../src/pwrotate/edgeOps.js');
const C = await import('../src/pwrotate/credsync.js');
const St = await import('../src/pwrotate/settings.js');
const T = await import('../src/pwrotate/targets.js');
const Tick = await import('../src/pwrotate/tick.js');
const W = await import('../src/agent/pwrotateWorker.js');
const Reg = await import('../src/bmstor/registry.js');
const RT = await import('../src/routes/admin/pwrotate.js');
const { store } = await import('../src/store.js');
const { issueAgentToken } = await import('../src/central/agentTokens.js');
const express = (await import('express')).default;
const { centralRouter } = await import('../src/routes/central.js');

/* 실제 중앙 라우터 — `old` 는 옛 중앙 흉내(엣지가 알린 데모 표지 · 시작 확인 표지를 모른다) */
let old = { demo: false, ack: false }; let asked = []; let onAsk = null;
const app = express(); app.use(express.json({ limit: '4mb' }));
app.use((req, _res, next) => { asked.push(req.path.split('/').pop()); onAsk?.(asked.at(-1)); if (old.demo) delete req.query.demo; if (old.ack) delete req.query.startAck; next(); });
app.use('/api/central', centralRouter);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const central = `http://127.0.0.1:${srv.address().port}`; const token = issueAgentToken('edge-a').token;
let logs = [];
for (const k of ['log', 'warn']) { const orig = console[k].bind(console); console[k] = (...a) => { const line = a.map(String).join(' '); if (line.startsWith('[pwrotate-edge]')) logs.push(line); else orig(...a); }; }
await store.refresh();   // 데모 인벤토리
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 10, concurrency: 8, credSync: true });
R._setExecNowForTest(async () => () => null);
after(async () => { X._setChannelsForTest(null); Db._closePwDbForTest?.(); try { srv.closeAllConnections?.(); } catch { /* 이미 닫힘 */ } await new Promise((r) => srv.close(() => r())); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });
beforeEach(() => { assert.equal(setDataSource('mock').ok, true); E._resetForTest(); W._resetPwRotateWorkerForTest(); W._setSleepForTest(async () => {}); X._setChannelsForTest(null); old = { demo: false, ack: false }; asked = []; onAsk = null; logs = []; });

const inDemo = (fn) => M.inMode(true, fn); const inLive = (fn) => M.inMode(false, fn);
const dbOf = (demo) => M.inMode(demo, () => Db.pwDb());
const CAND = 'Any#Cand-1';
const row = (k, o = {}) => ({ key: `bm:${k}`, corp: 'vcA', corpName: 'A', exec: 'local', kind: 'bm-linux', family: 'linux', channel: 'ssh', name: k, hostName: k, ip: `10.64.0.${k.replace(/\D/g, '') || 1}`, port: 22, ad: 'no', adDc: false, laps: false, esxHost: '', moref: '', vcenterId: 'vcA', twin: null, ...o });
/** 데모 통로에서 순조롭게 바뀌는 성질의 번호(닿음 · root 로 들어감 · 정책 거절 아님 · 도메인 컨트롤러 아님) */
const { demoHash } = await import('../src/mock/demo/flags.js');
const smooth = (key) => { const h = demoHash(`pwrotate|${key}`) % 100; return h > 11 && h % 5 > 0; };
const easy = (tag, n, o = {}) => { const out = []; for (let i = 1; out.length < n && i < 500; i += 1) if (smooth(`bm:${tag}-${i}`)) out.push(row(`${tag}-${i}`, o)); return out; };
const make = async (name, rows, o = {}) => (await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [CAND], pilotCount: 5, scope: {}, accounts: { root: true, linuxLogin: ['root'] }, ...o }, { by: 'alice', _targets: rows ? { rows } : undefined })).id;
const runAll = async (id) => { { const r = await R.startPrecheck(id); await r.done; } await R.makePlan(id, {}, { by: 'alice' }); for (let i = 0; i < 4; i += 1) { const r = await R.startWave(id, { by: 'alice' }).catch((e) => ({ no: e })); if (r.no) return r.no.message; await r.done; } return ''; };
const states = (db, id) => Object.fromEntries(db.all('SELECT state, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY state', id).map((x) => [x.state, x.n]));
const count = (db, t) => db.get(`SELECT COUNT(*) AS n FROM ${t}`).n;
const TABLES = ['ops', 'op_targets', 'ledger', 'ledger_hist', 'attempts', 'attempt_holds', 'survey', 'extra_targets', 'ad_links', 'marks'];
const empty = (db) => TABLES.filter((t) => count(db, t) > 0);

/** 같은 프로세스가 잠시 그 모드의 엣지가 된다 — 실제 워커 진입 함수. */
async function edge(demo) {
  const keep = { ...config.agent }; Object.assign(config.agent, { centralUrl: central, centralToken: token, name: 'edge-a' });
  try { return await M.inMode(demo, () => W.runPwRotateWorkerOnce()); } finally { Object.assign(config.agent, keep); }
}
/** 진짜처럼 답하는 가짜 통로 — root 하나 · 바꾼 값을 기억한다(`log.n` = 로그인 수). */
const realCh = (log = { n: 0 }, now = {}) => () => ({ ssh: { kind: 'ssh',
  async open(_t, account, pw) { log.n += 1; log.on?.(); if (account !== 'root' || pw !== (now.root ?? CAND)) return { login: 'reject' }; return { login: 'ok', session: { persistent: true, family: 'linux', async probe(a) { return { uid: 0, escalation: 'root', accounts: Object.fromEntries(a.map((k) => [k, 'local'])), uses: {} }; }, async change(p) { now[p.account] = p.newValue; return { ok: true }; }, rekey() {}, async close() {} } }; },
  async validate(_t, a, pw) { return (now[a] ?? CAND) === pw ? 'ok' : 'reject'; } }, async close() {} });
/** 회차가 도는 동안 엣지가 인출을 되풀이한다. */
async function serve(run, demo) { let done = false; run.then(() => { done = true; }, () => { done = true; }); for (let i = 0; i < 400 && !done; i += 1) { await edge(demo); await new Promise((r) => setTimeout(r, 2)); } assert.ok(done, '회차가 끝났다'); return run; }

test('판정은 하나 — 문맥에 묶인 것이 먼저고 없으면 지금의 데이터 소스다 · 묶은 판정은 비동기 일 끝까지 따라간다', async () => {
  assert.equal(M.demoNow(), true, '데이터 소스를 정하지 않으면 데모다');
  const tickOf = () => new Promise((r) => setTimeout(() => r(M.demoNow()), 1));
  const got = await inLive(async () => { const a = M.demoNow(); await tickOf(); return [a, await tickOf(), await inDemo(tickOf), M.demoNow()]; });
  assert.deepEqual([got, M.demoNow()], [[false, false, true, false], true]);
  assert.equal(M.inMode(undefined, () => M.demoNow()), false, '참이 아니면 실제');
  const bound = inLive(() => M.bindMode((x) => [x, M.demoNow()])); assert.deepEqual([bound(7), await inDemo(async () => bound(8))], [[7, false], [8, false]], '만들 때의 판정');
  setDataSource('live'); assert.equal(M.demoNow(), false); setDataSource('auto'); assert.equal(M.demoNow(), false, 'auto 는 실제다'); setDataSource('mock');
  let made = 0; const each = M.byMode(() => { made += 1; return { n: made }; }); const [a, b] = [inDemo(each), inLive(each)];
  assert.notEqual(a, b); assert.equal(inDemo(each), a); assert.equal(each(), a); assert.deepEqual([made, each.all()], [2, [a, b]]);
});

test('저장소는 둘이고 서로를 읽지 않는다 — 데모의 회차 · 원장 · 지문 열쇠는 pwrotate-demo.db 에만 있다', async () => {
  const demo = await dbOf(true); assert.ok(fs.existsSync(path.join(tmp, 'pwrotate-demo.db'))); assert.equal(fs.existsSync(path.join(tmp, 'pwrotate.db')), false, '데모만 쓴 설치에는 실제 원장 파일이 생기지 않는다');
  const id = await make('데모 회차', easy('sep', 3)); assert.equal(await runAll(id).then((x) => x.slice(0, 0)), ''); assert.deepEqual(states(demo, id), { changed: 3 });
  const live = await dbOf(false); assert.notEqual(live, demo); assert.deepEqual(empty(live), []); assert.deepEqual(await inLive(() => O.listOps()), []);
  assert.equal(await inLive(() => L.listLedger({}).then((r) => (r.rows || r).length)), 0); assert.equal(await inDemo(() => L.listLedger({}).then((r) => (r.rows || r).length)), 3);
  assert.equal(await dbOf(true), demo, '다시 열지 않는다'); assert.notEqual(await inDemo(() => L.fingerprint('같은 값')), await inLive(() => L.fingerprint('같은 값')), '지문 열쇠도 저장소마다 다르다');
  assert.equal(await inDemo(() => L.fingerprint('같은 값')), await inDemo(() => L.fingerprint('같은 값')));
  await assert.rejects(() => inLive(() => O.opRow(id)), (e) => e.status === 404); assert.equal((await inDemo(() => O.opRow(id))).id, id);
});

test('데모에서 돌린 회차는 등록부에 저장된 서버 비밀번호를 바꾸지 않는다 — 회차를 닫을 때도 · 작전 단위 다시 판정도 / 실제 모드에서는 바꾼다', async () => {
  const saved = new Map(); for (let i = 1; [...saved.keys()].filter(smooth).length < 3; i += 1) {   // 등록 번호가 무작위라 성질도 무작위다 — 순조로운 서버가 셋이 될 때까지 넣는다
    const r = Reg.saveBmServer({ name: `real-${i}`, host: `10.65.0.${i}`, os: 'linux', port: 22, username: 'root', password: `Real#Pass-${i}`, mounts: ['/'] }); assert.equal(r.ok, true, r.reason); saved.set(`bm:${r.server.id}`, `Real#Pass-${i}`); }
  const now = () => new Map(Reg.listBmServersRaw().map((x) => [`bm:${x.id}`, x.password])); assert.deepEqual(now(), saved);
  const { rows } = await T.loadTargets('os'); const mine = rows.filter((r) => saved.has(r.key)); assert.equal(mine.length, saved.size);
  const demo = await dbOf(true); const id = await make('등록부 회차', null, { scope: { keys: mine.map((r) => r.key) } }); await runAll(id); assert.ok(states(demo, id).changed >= 3, JSON.stringify(states(demo, id)));
  assert.deepEqual(now(), saved, '저장된 비밀번호는 그대로다'); await R.closeOp(id, { by: 'alice' }); assert.deepEqual(now(), saved);
  const item = { row: { key: mine[0].key, host: mine[0].ip, kind: 'bm-linux', corp: 'vcA' }, account: 'root', value: 'Fake#New-1' };
  assert.deepEqual(await C.syncStoredMany([item, item]), [{ updated: [], failed: [], skipped: [] }, { updated: [], failed: [], skipped: [] }]); assert.deepEqual(now(), saved);
  { const r = await C.syncSharedForOp(id); assert.deepEqual([r.ran, r.why, r.errors], [false, 'demo', []]); }
  { const r = await C.rejudgeShared('등록부 회차', { by: 'alice' }); assert.deepEqual([r.ok, r.code, r.note], [false, 'demo', '데모 모드에서는 포탈에 저장된 계정을 갱신하지 않습니다']); }
  // 대조 — 실제 모드에서 같은 함수는 갱신한다(이 시험이 비어 있지 않다는 확인)
  assert.deepEqual((await inLive(() => C.syncStoredMany([item])))[0].updated.length, 1); assert.equal(now().get(mine[0].key), 'Fake#New-1');
  assert.equal((await inLive(() => C.rejudgeShared('등록부 회차'))).code, 'not-found', '데모의 작전은 실제 원장에 없다');
});

test('데모로 도는 중앙은 법인 엣지에 일을 맡기지 않는다 — 엣지가 맡은 서버도 이 노드의 가짜 통로로 끝난다', async () => {
  const demo = await dbOf(true); const rows = easy('viaedge', 4, { exec: 'edge:edge-a' }); const id = await make('엣지 법인', rows); let given = 0;
  const { takeEdgeJobs } = E; let stop = false; const spy = (async () => { while (!stop) { given += takeEdgeJobs('edge-a', { startAck: true, tls: true, enc: true, demo: false }).length; await new Promise((r) => setTimeout(r, 1)); } })();
  await runAll(id); stop = true; await spy; assert.deepEqual([states(demo, id), given], [{ changed: 4 }, 0], '엣지로 나간 묶음이 없다');
  const r = await E.enqueueEdgeJob('edge-a', 'change', { targets: rows }, { targets: {} }); assert.deepEqual(r, { ok: false, notSent: true, reason: '데모 모드에서는 법인 엣지에 일을 맡기지 않습니다' });
  assert.equal(takeEdgeJobs('edge-a', { startAck: true, tls: true, enc: true, demo: false }).length, 0);
});

test('데모로 도는 엣지에는 묶음을 내주지 않고 까닭을 남긴다(실제 워커 · 실제 중앙) — 실제로 바뀌면 그때 돈다', async () => {
  setDataSource('live'); const live = await dbOf(false); const [t] = easy('demoedge', 1, { exec: 'edge:edge-a' }); const id = await make('실제 회차', [t]);
  const pre = await R.startPrecheck(id); await serve(pre.done, true);
  const got = () => live.get('SELECT state, pre_state FROM op_targets WHERE op_id = ?', id); assert.deepEqual({ ...got() }, { state: 'pending', pre_state: null });
  assert.match((await O.opRow(id)).note, /법인 엣지 ‘edge-a’ 가 데모 모드\(DATA_SOURCE=mock\)로 돌고 있어 일을 맡기지 않았습니다 — .*DATA_SOURCE=live.*서버에는 아무것도 보내지 않았습니다/);
  assert.deepEqual([count(live, 'attempts'), count(live, 'attempt_holds'), count(live, 'survey')], [0, 0, 0]);
  { const e = E.edgeInfoView().find((x) => x.agent === 'edge-a'); assert.deepEqual([e.demo, e.tls], [true, true]); } { const s = W.pwrotateWorkerStatus(); assert.deepEqual([s.ok, s.ops, s.demo], [true, 0, true]); }
  // 그 엣지가 실제 데이터 소스로 다시 떴다
  X._setChannelsForTest(realCh());
  const again = await R.startPrecheck(id); await serve(again.done, false); assert.equal(got().pre_state, 'pending', '점검을 지났다'); assert.equal(E.edgeInfoView().find((x) => x.agent === 'edge-a').demo, false); assert.equal(W.pwrotateWorkerStatus().demo, undefined);
});

test('데모 표지를 모르는 옛 중앙이 묶음을 줘도 데모 엣지는 실행하지 않는다 — ‘시작하지 않았다’ 고 알리고, 원장 · 시도에 아무것도 남지 않는다', async () => {
  setDataSource('live'); const live = await dbOf(false); const [t] = easy('oldcentral', 1, { exec: 'edge:edge-a' }); const id = await make('옛 중앙', [t]); old = { demo: true, ack: false }; const before = count(live, 'attempts');
  const pre = await R.startPrecheck(id); await serve(pre.done, true); const got = () => ({ ...live.get('SELECT state, pre_state FROM op_targets WHERE op_id = ?', id) }); assert.deepEqual(got(), { state: 'pending', pre_state: null });
  assert.equal(asked.includes('pwrotate-start'), false, '시작을 청하지 않는다'); assert.equal(asked.filter((x) => x === 'pwrotate-result').length, 1); assert.deepEqual([count(live, 'attempts'), count(live, 'attempt_holds')], [before, 0]);
  const said = 'precheck 1건을 실행하지 않았습니다 — 이 엣지가 데모 모드(DATA_SOURCE=mock)입니다'; assert.deepEqual(logs, [`[pwrotate-edge] ${said}`]); assert.equal(W.pwrotateWorkerStatus().lastError.error, said);
  assert.match((await O.opRow(id)).note, /실행하지 않았다고 알렸습니다 — 서버에는 아무것도 보내지 않았습니다/);
  // 변경 묶음 — 시작 확인도 모르는 중앙(인출이 곧 시작)이면 중앙은 ‘결과 모름’ 으로 둔다. 어느 쪽이든 ‘검증됨’ 은 없다
  X._setChannelsForTest(realCh()); old = { demo: false, ack: false }; const ok = await R.startPrecheck(id); await serve(ok.done, false); assert.equal(got().pre_state, 'pending'); X._setChannelsForTest(null);
  await R.makePlan(id, {}, { by: 'alice' }); old = { demo: true, ack: true }; const w = await R.startWave(id, { by: 'alice' }); await serve(w.done, true);
  assert.deepEqual([states(live, id), live.all("SELECT phase FROM ledger WHERE key = ?", t.key).map((x) => x.phase)], [{ sent: 1 }, ['sent']]); assert.equal(live.get("SELECT COUNT(*) AS n FROM ledger WHERE phase = 'verified'").n, 0);
});

test('엣지도 인출할 때의 모드로 그 묶음을 끝낸다 — 도는 중에 데모로 바뀌어도 가짜 성공을 만들지 않는다', async () => {
  setDataSource('live'); const live = await dbOf(false); const [e] = easy('edgeflip', 1); const id = await make('엣지 도중 전환', [{ ...e, exec: 'edge:edge-a', ip: '127.0.0.1' }]);   // 접속이 막히는 주소 — 실제 통로면 접속하지 않고 '닿지 못함', 가짜 통로면 '통과' 다
  const pre = await inLive(() => R.startPrecheck(id)); const keep = { ...config.agent }; Object.assign(config.agent, { centralUrl: central, centralToken: token, name: 'edge-a' }); onAsk = (what) => { if (what === 'pwrotate-start') setDataSource('mock'); };
  try { await W.runPwRotateWorkerOnce(); } finally { Object.assign(config.agent, keep); } await pre.done; assert.equal(asked.includes('pwrotate-result'), true); assert.equal(getDataSource(), 'mock');
  assert.equal(live.get('SELECT pre_state AS s FROM op_targets WHERE op_id = ?', id).s, 'unreachable');
});

/* ── 관리 라우트 — 요청의 모드가 끝까지 간다 ── */
const chains = new Map(); { const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
const call = (key, { id = '', body = {}, query = {} } = {}) => new Promise((resolve, reject) => {
  const [m, p] = key.split(' '); const res = { code: 200, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { resolve({ code: this.code, body: b }); return this; } };
  Promise.resolve(chains.get(key).at(-1)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: 'alice' }, ip: '127.0.0.1' }, res, () => {})).catch(reject);
});
const settled = async (id, demo) => { for (let i = 0; i < 400; i += 1) { if ((await M.inMode(demo, () => O.opRow(id))).status !== 'running') return; await new Promise((r) => setTimeout(r, 10)); } assert.fail('끝나지 않았다'); };

test('도는 중에 데이터 소스를 바꿔도 회차는 시작한 자리에서 끝난다 — 데모로 시작한 것은 데모에, 실제로 시작한 것은 실제에(엣지 요청 안에서 불리는 판정까지)', async () => {
  const [demo, live] = [await dbOf(true), await dbOf(false)]; const liveOps = count(live, 'ops'); const id = await make('도중 전환', easy('flip', 12));
  { const r = await call('post /pwrotate/ops/:id/precheck', { id }); assert.equal(r.code, 200, JSON.stringify(r.body)); } setDataSource('live'); await settled(id, true);
  assert.equal(demo.get("SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND pre_state = 'pending'", id).n, 12); assert.equal(count(live, 'ops'), liveOps); assert.equal(live.get("SELECT COUNT(*) AS n FROM attempts WHERE key LIKE 'bm:flip-%'").n, 0);
  // 반대 — 실제 회차의 묶음이 엣지에서 도는 사이 데모로 바꾼다. 중앙의 판정(보내기 직전 확인 · 보류 적기)은 엣지의 요청 안에서 불린다
  const [t] = easy('flipback', 1, { exec: 'edge:edge-a' }); const id2 = await make('반대로', [t]); const demoHolds = count(demo, 'attempt_holds');
  X._setChannelsForTest(() => ({ ssh: { kind: 'ssh', async open() { return { login: 'unreachable' }; }, async validate() { return 'unknown'; } }, async close() {} }));
  { const r = await call('post /pwrotate/ops/:id/precheck', { id: id2 }); assert.equal(r.code, 200, JSON.stringify(r.body)); } for (let i = 0; i < 50 && !E.queueView?.().length && i < 5; i += 1) await new Promise((r) => setTimeout(r, 5));
  setDataSource('mock'); for (let i = 0; i < 200 && (await inLive(() => O.opRow(id2))).status === 'running'; i += 1) { await edge(false); await new Promise((r) => setTimeout(r, 5)); }
  await settled(id2, false); assert.equal(live.get('SELECT pre_state AS s FROM op_targets WHERE op_id = ?', id2).s, 'unreachable', '엣지의 답이 실제 원장에 들어갔다'); assert.equal(count(demo, 'attempt_holds'), demoHolds); assert.equal(demo.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ?', id2).n, 0);
});

test('상태 응답이 어느 자리인지 말하고 그 자리의 회차만 싣는다', async () => {
  const a = (await call('get /pwrotate/status')).body; setDataSource('live'); const b = (await call('get /pwrotate/status')).body;
  assert.deepEqual([a.demo, b.demo], [true, false]); assert.ok(a.ops.some((o) => o.campaign === '도중 전환')); assert.ok(b.ops.some((o) => o.campaign === '실제 회차'));
  assert.deepEqual(a.ops.filter((o) => b.ops.some((x) => x.id === o.id)), []);
});

test('재검증 시각 확인은 지금 모드의 저장소만 본다 — 데모인 동안 실제 회차의 예약은 그대로 기다리고, 없는 저장소를 만들지 않는다', async () => {
  setDataSource('live'); const live = await dbOf(false); const [t] = easy('tick', 1); const log = { n: 0 }; X._setChannelsForTest(realCh(log));
  const id = await make('재검증 예약', [t]); await runAll(id); assert.deepEqual(states(live, id), { changed: 1 }); await R.closeOp(id, { by: 'alice' });
  { const o = await O.opRow(id); live.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify({ ...o.cfg, reverifyAt: Date.now() - 60_000 }), id); live.run('UPDATE op_targets SET done_at = done_at - 3600000 WHERE op_id = ?', id); }
  const at = async () => { const { cfg } = await inLive(() => O.opRow(id)); return [cfg.reverifyAt > 0, cfg.reverifiedAt > 0]; }; assert.deepEqual(await at(), [true, false]); log.n = 0;
  setDataSource('mock'); await Tick.pwRotateTickOnce(); assert.deepEqual([log.n, await at()], [0, [true, false]], '데모에서는 실제 회차에 손대지 않는다');
  setDataSource('live'); log.on = () => setDataSource('mock'); await Tick.pwRotateTickOnce(); for (let i = 0; i < 200 && !(await at())[1]; i += 1) await new Promise((r) => setTimeout(r, 5)); assert.ok(log.n >= 1, '실제로 돌아오면 돈다 — 도는 중에 데모로 바뀌어도 실제 저장소에서 끝난다'); assert.deepEqual(await at(), [true, true]);
  setDataSource('mock'); Db._closePwDbForTest(); for (const f of fs.readdirSync(tmp)) if (f.startsWith('pwrotate-demo.db')) try { fs.rmSync(path.join(tmp, f), { force: true }); } catch { /* 없으면 그만 */ }
  await Tick.pwRotateTickOnce(); assert.equal(fs.existsSync(path.join(tmp, 'pwrotate-demo.db')), false);
});

test('재시작 뒤의 정리는 저장소마다 한 번씩 — 데모로 뜬 포탈을 실제로 바꾸면 그때 실제 회차를 정리한다(멈춘 까닭 · 닫다가 남은 예정 값)', async () => {
  const live = await dbOf(false); const [a, b] = easy('boot', 2); setDataSource('live'); X._setChannelsForTest(realCh());
  const id = await make('도는 중에 꺼짐', [a]); const shut = await make('닫다가 꺼짐', [b]); const at = Date.now();
  for (const x of [id, shut]) { const r = await R.startPrecheck(x); await r.done; await R.makePlan(x, {}, { by: 'alice' }); } live.run("UPDATE ops SET status = 'done' WHERE id = ?", shut); const planned = () => live.get("SELECT COUNT(*) AS n FROM ledger WHERE key = ? AND phase = 'planned'", b.key).n; assert.equal(planned(), 1);
  live.run("UPDATE ops SET status = 'running', phase = 'wave' WHERE id = ?", id); live.run("UPDATE op_targets SET state = 'running' WHERE op_id = ?", id); live.run("UPDATE ledger SET phase = 'sent', updated_at = ? WHERE key = ?", at, a.key);   // 새 값을 보낸 순간에 꺼졌다
  R._resetRunnerForTest(); setDataSource('mock'); await R.recover(); assert.equal(live.get('SELECT status FROM ops WHERE id = ?', id).status, 'running', '데모의 정리는 실제 회차를 건드리지 않는다');
  setDataSource('live'); await R.recover(); const o = live.get('SELECT status, note FROM ops WHERE id = ?', id); assert.equal(o.status, 'paused'); assert.match(o.note, /^포탈이 다시 시작되어 멈췄습니다/); assert.equal(live.get('SELECT state FROM op_targets WHERE op_id = ?', id).state, 'sent');
  await Tick.pwRotateTickOnce(); assert.equal(planned(), 0, '닫다가 남은 예정 값을 틱이 거둔다'); R._setExecNowForTest(async () => () => null);
});

test('auto 가 목 데이터로 채운 vCenter 의 가짜 서버는 대상에 오르지 않고 그 법인은 ‘연결 안 됨’ 이다 — 실제로 수집한 vCenter 는 그대로', async () => {
  const LIN = 'Rocky Linux 9 (64-bit)'; const vm = (vc, i) => ({ id: `${vc}:vm-${i}`, vcenterId: vc, name: `${vc}-${i}`, guestOS: LIN, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, ipAddress: `10.67.${vc === 'vcR' ? 1 : 2}.${i}` }); const host = (vc) => ({ id: `${vc}:host-1`, vcenterId: vc, name: `esx-${vc}`, mgmtIp: `10.67.9.${vc === 'vcR' ? 1 : 2}`, connectionState: 'CONNECTED' });
  const snap = { initial: false, generatedAt: new Date().toISOString(), vcenters: [{ id: 'vcR', name: '실제', status: 'connected' }, { id: 'vcM', name: '못 읽음', status: 'connected', mock: true, vmCount: 2 }], vms: [vm('vcR', 1), vm('vcM', 1), vm('vcM', 2)], hosts: [host('vcR'), host('vcM')] };
  const same = { ...snap, vcenters: snap.vcenters.map((v) => ({ ...v, mock: false })) }; assert.equal(T.realSnap(same), same, '가짜가 없으면 받은 그대로'); const cut = T.realSnap(snap);
  assert.deepEqual([cut.vms.map((v) => v.id), cut.hosts.map((h) => h.id), cut.vcenters[1], cut.vcenters[0]], [['vcR:vm-1'], ['vcR:host-1'], { id: 'vcM', name: '못 읽음', status: 'unreachable' }, snap.vcenters[0]]); assert.equal(snap.vms.length, 3, '받은 것을 고치지 않는다'); assert.deepEqual(T.realSnap({ vcenters: [{ id: 'z', mock: true }] }), { vcenters: [{ id: 'z', name: undefined, status: 'unreachable' }], vms: [], hosts: [] });
  fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: ['vcR', 'vcM'].map((id) => ({ id, name: id, host: `https://10.67.0.${id === 'vcR' ? 1 : 2}`, collectMode: 'direct' })) })); const keep = store.snapshot; store.snapshot = snap;
  try {
    for (const src of ['auto', 'live']) { setDataSource(src); const r = await T.loadTargets('os'); assert.deepEqual(r.rows.filter((x) => x.key.startsWith('vm:')).map((x) => x.key), ['vm:vcR:vm-1'], src); assert.deepEqual(r.gaps.corps.map((g) => [g.id, g.why]), [['vcM', 'unreachable']], src); assert.deepEqual((await T.loadTargets('esxi')).rows.map((x) => x.key), ['esxi:vcR:host-1'], src); }
  } finally { store.snapshot = keep; }
  // 묶인 판정이 데이터 소스보다 먼저다 — 실제 회차가 도는 사이 데모로 바뀌어도 그 회차가 읽는 대상 목록은 실제 등록이다
  setDataSource('mock'); assert.ok((await T.loadTargets('esxi')).rows.length > 2, '데모 인벤토리'); assert.deepEqual((await inLive(() => T.loadTargets('esxi'))).vcenters.map((v) => v.id), ['vcR', 'vcM']);
});

test('실제로 바꾼 포탈의 등록부에 남은 데모 등록(번호 ‘mock-’)은 대상이 아니다 — 서버 · iDRAC · ‘다른 접근 경로’ / 앞 판이 그것으로 만든 회차에는 아무것도 보내지 않는다', async () => {
  const Idr = await import('../src/idrac/registry.js'); const bmOf = (id, name, host) => ({ id, name, host, os: 'linux', port: 22, username: 'root', password: 'x', mounts: ['/'] });
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  assert.equal(Reg.seedBmServersIfEmpty([bmOf('mock-bm-1', 'demo-1', '10.68.0.1'), bmOf('mock-bm-2', 'demo-2', '10.68.0.2')]).seeded, 2);   // 데모 씨앗이 넣는 그 함수
  { const { id: _i, ...one } = bmOf('', 'real-one', '10.68.1.1'); const r = Reg.saveBmServer(one); assert.equal(r.ok, true, r.reason); } const real = Reg.listBmServers().find((b) => b.name === 'real-one').id;
  { const r = Idr.importServers([['mock-idrac-1', 'real-one', '10.68.0.9'], ['idr-real', 'other-box', '10.68.1.2']].map(([id, name, host]) => ({ id, name, host, username: 'root', password: 'x' })), 'merge'); assert.equal(r.added, 2, JSON.stringify(r)); }
  const listed = async (kind) => (await T.loadTargets(kind)).rows.filter((r) => !/^(vm|x):/.test(r.key)); const keys = async (kind) => (await listed(kind)).map((r) => r.key).sort();
  setDataSource('live'); assert.deepEqual([await keys('os'), await keys('idrac')], [[`bm:${real}`], ['idrac:idr-real']]);
  assert.equal((await listed('os'))[0].alt, 'none', '이름이 같은 데모 iDRAC 을 ‘다른 접근 경로’ 로 세지 않는다');
  const now = await T.execNow('os'); const ref = (host) => ({ reg: '', host, agent: '', vcenterId: '' });
  assert.deepEqual([now({ key: 'bm:mock-bm-1', ref: ref('10.68.0.1') }), now({ key: 'bm:mock-bm-1~2', ref: { ...ref('10.68.0.1'), reg: 'bm:mock-bm-1' } }), now({ key: 'x:mock-x', ref: ref('10.68.0.3') }), now({ key: `bm:${real}`, ref: ref('10.68.1.1') })],
    [...Array(3).fill({ exec: 'none', reason: 'demo-server' }), { exec: 'local', reason: '' }]);
  assert.equal((await T.execNow('idrac'))({ key: 'idrac:mock-idrac-1', ref: ref('10.68.0.9') }).reason, 'demo-server');
  // 앞 판이 실제 모드에서 만들어 둔 회차 — 점검을 눌러도 로그인하지 않고 까닭을 적는다
  const log = { n: 0 }; X._setChannelsForTest(realCh(log)); R._setExecNowForTest(T.execNow);
  try {
    const id = await make('앞 판의 데모 회차', [row('mock-bm-1', { ip: '10.68.0.1', corp: '', vcenterId: '' })]); const r = await R.startPrecheck(id); await r.done; const t = (await dbOf(false)).get('SELECT pre_state, pre_reason FROM op_targets WHERE op_id = ?', id);
    assert.deepEqual([log.n, r.started, r.stuck, t.pre_state, t.pre_reason], [0, 0, 1, 'unreachable', 'demo-server']);
  } finally { R._setExecNowForTest(async () => () => null); }
  setDataSource('mock'); assert.ok((await keys('os')).includes('bm:mock-bm-1') && (await keys('idrac')).includes('idrac:mock-idrac-1'), '데모에서는 그대로 보인다');
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); for (const d of Idr.loadRegistry()) Idr.removeServer(d.id);
});

test('막 실제로 바꾼 포탈 — 첫 수집이 끝나기 전의 인벤토리는 통째로 데모라 목록에 쓰지 않고 ‘아직 수집 전’ 이라고 한다', async () => {
  const vm = { id: 'vcR:vm-1', vcenterId: 'vcR', name: 'app-1', guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, ipAddress: '10.67.1.1' }; const host = { id: 'vcR:host-1', vcenterId: 'vcR', name: 'esx-1', mgmtIp: '10.67.1.9', connectionState: 'CONNECTED' };
  const snap = (source) => ({ source, initial: false, generatedAt: new Date().toISOString(), vcenters: [{ id: 'vcR', name: '실제', status: 'connected' }], vms: [vm], hosts: [host] });
  fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcR', name: 'vcR', host: 'https://10.67.0.1', collectMode: 'direct' }] })); const keep = store.snapshot; setDataSource('live');
  const look = async (source) => { store.snapshot = snap(source); const [o, e] = [await T.loadTargets('os'), await T.loadTargets('esxi')]; return [o.rows.filter((r) => r.key.startsWith('vm:')).length, e.rows.length, o.gaps.corps.map((g) => [g.id, g.why]), e.gaps.corps.map((g) => [g.id, g.why])]; };
  try { assert.deepEqual([await look('mock'), await look('live')], [[0, 0, [['vcR', 'initial']], [['vcR', 'initial']]], [1, 1, [], []]]); } finally { store.snapshot = keep; }
});

test('이 폴더의 코드는 데이터 소스를 직접 묻지 않는다 — 묶인 판정(demoNow)만 본다', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'pwrotate'); const hits = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'demoMode.js' && /isMockMode|getDataSource|config\.dataSource/.test(stripComments(fs.readFileSync(path.join(dir, f), 'utf8'))));
  assert.deepEqual(hits, []); assert.equal(getDataSource(), 'mock');
});
