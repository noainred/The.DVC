import './_isolateConfig.js';
/**
 * pwrotateHalt3141.test.js — v3.141 7차 반증(7F F1~F5): 회차가 멈춘 까닭 · 엣지 묶음의 이야기 · 보내지 않은 서버의 사유 · 다른 법인 안내 · 앞 판이 적은 승인 요청.
 *   ① 저장 실패와 다른 까닭(차단기 · 사람의 멈춤)이 한 실행에서 함께 서면 둘 다 말하고, 저장을 끝낸 뒤에는 **남은 까닭의 멈춤**을 풀지 않는다(풀던 판은 메모까지 비어, 확인 상자가 ‘회차 메모를 살펴봤고’ 라고 하는데 볼 것이 없었다).
 *   ② 엣지 묶음 하나의 이야기를 회차 전체의 말로 적지 않는다(‘서버에는 아무것도 보내지 않았습니다’ 인데 이미 바꾼 서버가 있었다).
 *   ③ 대기 줄의 사유는 지난 시작의 것이다 — 다시 점검해 통과하면 거둔다.  ④ 갈 수 있는 법인을 막힌 법인과 함께 골라도 따로 고르면 된다고 말한다.  ⑤ 앞 판이 적은 요청이 어긋난 것은 ‘요청 뒤 달라진 것’ 이 아닐 수 있다.
 * 등록부 · 회차는 실제 코드이고 서버와 엣지만 가짜다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwhalt3141', { source: 'live' });
const { E, O, R, X, db, C, HOUR, reset, lin, put, mk, st, age, precheck, plan, verify } = B;
const Reg = await import('../src/bmstor/registry.js'); const Idr = await import('../src/idrac/registry.js'); const { store } = await import('../src/store.js'); const emptySnap = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const ROOT = { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] }; const FILE = path.join(B.tmp, 'bm-storage.json'); const STORE = '포탈에 저장할 수 없어 멈췄습니다: 바꾼 비밀번호를 저장하지 못한 서버가 생겼습니다.'; const HUMAN = '사람이 멈췄습니다 — 보낸 묶음은 끝까지 받습니다'; let net = 0;
/** 법인 vcA 는 엣지 e1 이, vcC 는 중앙이 맡는다. 등록부의 서버만 바꾼다. */
const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
async function fresh(settings = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  for (const d of Idr.loadRegistry()) Idr.removeServer(d.id);
  await reset({ credSync: true, batchSize: 1, concurrency: 1, ...settings }); R._setExecNowForTest();
  fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [['vcA', 'e1'], ['vcC', '']].map(([id, who], i) => ({ id, name: `법인 ${id}`, host: `https://10.1.0.${i + 1}`, ...(who ? { collectMode: 'site', managedBy: 'corp', remoteAgent: who, corpAgent: who } : { collectMode: 'direct' }) })) }));
  store.snapshot = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vms: [], vcenters: ['vcA', 'vcC'].map((id) => ({ id, status: 'connected', instanceUuid: `U-${id}` })) };
}
const reg = (corp, o = {}) => {
  net += 1; const host = `10.61.${Math.floor(net / 200)}.${(net % 200) + 1}`; const sv = { acc: { root: C[0] }, log: [], ...o }; B.servers.set(host, sv);
  const r = Reg.saveBmServer({ name: `srv-${net}`, host, os: 'linux', port: 22, username: 'root', mounts: ['/'], vcenterId: corp, enabled: true, ...(corp === 'vcA' ? { agent: 'e1', addrOnly: true } : { password: C[0] }) }); assert.ok(r.ok, r.reason); return { key: `bm:${r.server.id}`, sv };
};
const device = (corp) => { net += 1; const host = `https://10.62.0.${(net % 250) + 1}`; const sv = { acc: { root: C[0] }, log: [] }; B.servers.set(host, sv); const r = Idr.addServer({ id: `d${net}`, name: `idrac-${net}`, host, username: 'root', password: C[0], vcenterId: corp }); assert.ok(r.ok !== false, r.reason); return { key: `idrac:d${net}`, sv }; };
const open = async (list) => { const id = (await O.createOp({ campaign: `멈춤 ${net}`, kind: 'os', method: 'random', candidates: C, pilotCount: 50, accounts: ROOT, scope: { keys: list.map((s) => s.key) } }, { by: 'alice' })).id; return id; };
const now = async (id) => { const o = await O.opRow(id); return [o.status, o.note]; }; const states = (id, list) => list.map((s) => st(id, s.key).filter(Boolean).join('/'));
const nap = () => new Promise((r) => { setTimeout(r, 2); }); const until = async (ok, what) => { for (let i = 0; i < 5000; i += 1) { if (await ok()) return; await nap(); } assert.fail(`기다리던 일이 일어나지 않음 — ${what}`); };
/** 등록부 파일만 쓸 수 없는 동안 돌린다(디스크가 가득 참). */
const full = async (fn) => { const mv = fs.renameSync; const say = [console.warn, console.error]; console.warn = () => {}; console.error = () => {}; fs.renameSync = (a, b) => { if (b === FILE) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(a, b); }; try { return await fn(); } finally { fs.renameSync = mv; [console.warn, console.error] = say; } };
/** 엣지가 가져갈 것이 있으면 돌리며 끝까지 간다. */
const drive = async (p, agent = 'e1') => { const r = await p; let over = false; const end = () => { over = true; }; r.done.then(end, end); while (!over) { if (E._peekForTest().some((j) => j.agent === agent && j.status === 'queued')) await B.edgeTurn(agent); else await nap(); } return r; };
const start = (id, o = {}) => R.startWave(id, { by: 'alice', ackAttention: true, ...o });
const no = async (p, code, re) => { await assert.rejects(p, (e) => { assert.deepEqual([e.status, e.code], [409, code], e.message); assert.match(e.message, re); return true; }); };

/* ═══ ① 멈춘 까닭이 둘 ═══ */

test('① 저장 실패와 차단기가 한 묶음에서 함께 서면 둘 다 말한다 — 재검증이 저장을 끝내면 저장 글만 거두고, 차단기의 멈춤과 까닭은 남는다(보내지 않은 서버가 있든 없든)', async () => {
  for (const left of [0, 2]) {
    await fresh({ batchSize: 5 }); const list = [reg('vcC')]; for (let i = 0; i < 4 + left; i += 1) list.push(reg('vcC', { change: 'policy' }));
    const id = await open(list); await precheck(id); await plan(id); await full(async () => { await (await start(id)).done; });
    assert.deepEqual(states(id, list), ['changed', ...Array(4).fill('failed/policy-reject'), ...Array(left).fill('pending')], '전제');
    const trip = '차단기: 연속 4대 실패 — 멈췄습니다'; const wait = left ? ` 아직 바꾸지 않은 서버 ${left}대는 대기로 남습니다.` : '';
    assert.deepEqual(await now(id), ['paused', `${STORE}${wait} · ${trip}`]);
    age(HOUR); await verify(id, { re: true }); assert.deepEqual(await now(id), ['paused', trip], `남은 서버 ${left}`); assert.equal((await O.opRow(id)).cfg.trip?.why, 'consecutive');
    if (left) await assert.rejects(() => R.startWave(id, { by: 'alice' }), (e) => e.needAck === true && /차단기가 이 회차를 멈췄습니다/.test(e.message));
  }
});

test('① 사람이 멈춘 실행에서 저장 실패가 드러나도 둘 다 말하고, 저장을 끝낸 뒤에는 사람의 멈춤만 남는다 · 저장 실패뿐이면 메모가 비고, 이어 할 서버가 없으면 멈춤도 풀린다', async () => {
  for (const [human, left] of [[true, 2], [true, 0], [false, 2], [false, 0]]) {
    await fresh(); let id = ''; const list = [reg('vcC', { change: () => { if (human) R.stopOp(id); return 'ok'; } })]; for (let i = 0; i < left; i += 1) list.push(reg('vcC'));
    id = await open(list); await precheck(id); await plan(id); await full(async () => { await (await start(id)).done; }); const what = JSON.stringify({ human, left });
    assert.deepEqual(states(id, list), ['changed', ...Array(left).fill('pending')], `전제 ${what}`); const wait = left ? ` 아직 바꾸지 않은 서버 ${left}대는 대기로 남습니다.` : '';
    assert.deepEqual(await now(id), ['paused', [`${STORE}${wait}`, human && HUMAN].filter(Boolean).join(' · ')], what);
    age(HOUR); await verify(id, { re: true }); assert.deepEqual(await now(id), human ? ['paused', HUMAN] : [left ? 'paused' : 'idle', ''], what);
  }
});

test('① 앞 판이 만든 회차 — 메모에는 저장 까닭만 적혀 있어도(그 판은 둘 가운데 하나만 적었다) 차단기가 섰던 회차의 멈춤은 재검증이 풀지 않는다', async () => {
  await fresh({ batchSize: 5 }); const list = [reg('vcC')]; for (let i = 0; i < 4; i += 1) list.push(reg('vcC', { change: 'policy' })); const id = await open(list); await precheck(id); await plan(id); await full(async () => { await (await start(id)).done; });
  assert.equal((await O.opRow(id)).cfg.trip?.why, 'consecutive', '전제'); db.run('UPDATE ops SET note = ? WHERE id = ?', STORE, id); R._resetRunnerForTest(); R._setExecNowForTest(); age(HOUR); await verify(id, { re: true }); assert.deepEqual(await now(id), ['paused', '']);
});

test('① 다음 서버를 시작하기 전에 ‘저장할 곳에 쓸 수 없음’ 을 안 뒤, 함께 돌던 법인 엣지의 장비까지 저장하지 못했다 — 먼저 안 까닭(무엇을 고쳐야 하는지)을 덮지 않는다', async () => {
  await fresh(); const list = ['vcA', 'vcC', 'vcC'].map(device); const id = (await O.createOp({ campaign: '함께 돌던 장비', kind: 'idrac', method: 'random', candidates: C, pilotCount: 50, accounts: { device: 'root' }, scope: { keys: list.map((d) => d.key) } }, { by: 'alice' })).id; await drive(R.startPrecheck(id)); await plan(id);
  // 중앙의 첫 장비를 저장한 뒤부터 iDRAC 등록부에 쓸 수 없다 — 중앙의 둘째 장비는 시작 전에 막히고, 그제야 엣지가 바꾼 결과를 회신한다
  let going = false; list[1].sv.change = async () => { await until(() => going, '엣지가 묶음을 시작함'); return 'ok'; };
  const DEV = path.join(B.tmp, 'idrac.json'); const mv = fs.renameSync; const op = fs.openSync; const say = [console.warn, console.error]; console.warn = () => {}; console.error = () => {}; let shut = false; let known = false; const boom = () => { throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); };
  fs.renameSync = (a, b) => { if (b !== DEV) return mv(a, b); if (shut) return boom(); const r = mv(a, b); shut = true; return r; }; fs.openSync = (p, f, ...x) => { if (shut && p === DEV && f === 'r+') { known = true; return boom(); } return op(p, f, ...x); };
  try { const r = await start(id); await B.edgeTurn('e1', async (_job, targets) => { going = true; await until(() => known, '시작 전 확인이 막힘'); return { ok: true, results: await X.runBatch({ mode: 'change', targets }, { concurrency: 1 }) }; }); await r.done; } finally { fs.renameSync = mv; fs.openSync = op; [console.warn, console.error] = say; }
  assert.deepEqual(states(id, list), ['changed', 'changed', 'pending'], '전제'); assert.notEqual(list[0].sv.acc.root, C[0], '전제'); const [status, text] = await now(id); assert.equal(status, 'paused');
  assert.match(text, /^포탈에 저장할 수 없어 멈췄습니다: iDRAC 등록부 파일\(idrac\.json\)을 쓸 수 없습니다\(EROFS\).* 아직 바꾸지 않은 서버 1대는 대기로 남습니다\.$/); assert.doesNotMatch(text, /저장하지 못한 서버가 생겼습니다/);
});

/* ═══ ② 엣지 묶음 하나의 이야기 ═══ */

test('② 멈추면서 거둔 엣지 묶음의 글은 회차 메모에 적지 않는다 — 저장 실패로 멈춘 까닭을 거둔 뒤에 ‘서버에는 아무것도 보내지 않았습니다’ 만 남았다(1대는 이미 바뀌었다)', async () => {
  await fresh({ concurrency: 2 }); const mine = [reg('vcC'), reg('vcC')]; const far = [reg('vcA'), reg('vcA')]; const id = await open([...mine, ...far]); await drive(R.startPrecheck(id)); await plan(id);
  await full(async () => { const r = await start(id); await until(async () => /저장할 수 없어/.test((await O.opRow(id)).note || '') || !!st(id, mine[0].key)[0].match(/changed/) , '중앙의 저장 실패'); await until(() => E._peekForTest().some((j) => j.status === 'queued'), '줄 선 엣지 묶음'); await nap(); await nap(); assert.deepEqual(E.takeEdgeJobs('e1', { startAck: true, tls: true, enc: true, demo: false, split: true }), [], '멈춘 회차의 묶음은 내주지 않는다'); await r.done; });
  assert.deepEqual(states(id, [...mine, ...far]), ['changed', 'pending', 'pending', 'pending'], '전제'); assert.deepEqual(await now(id), ['paused', `${STORE} 아직 바꾸지 않은 서버 3대는 대기로 남습니다.`]);
  age(HOUR); await drive(verifyOf(id)); assert.deepEqual(await now(id), ['paused', ''], '저장을 끝낸 뒤 — 남은 서버는 이어서 시작한다');
  // 사람이 멈춘 때도 같다 — 멈춘 까닭 하나만 말한다
  await fresh({ concurrency: 2 }); const near = reg('vcC'); const edge = reg('vcA'); const id2 = await open([near, edge]); await drive(R.startPrecheck(id2)); await plan(id2); const r = await start(id2); await until(() => st(id2, near.key)[0] === 'changed' && E._peekForTest().some((j) => j.status === 'queued'), '중앙은 바뀌고 엣지는 줄 섬'); R.stopOp(id2); await r.done;
  assert.deepEqual([states(id2, [near, edge]), await now(id2)], [['changed', 'pending'], ['paused', HUMAN]]);
});
const verifyOf = (id) => R.startVerify(id, { re: true });

test('② 그 밖의 까닭은 어느 엣지의 묶음인지 밝힌다 — 이름이 이미 든 글에는 겹쳐 적지 않는다', async () => {
  const run = async (turn, mode = 'change', settings = {}) => {
    await fresh({ concurrency: 2, ...settings }); const near = reg('vcC'); const edge = reg('vcA'); const id = await open([near, edge]); if (mode === 'change') { await drive(R.startPrecheck(id)); await plan(id); }
    const r = await (mode === 'change' ? start(id) : R.startPrecheck(id)); await until(() => E._peekForTest().some((j) => j.status === 'queued') && (mode !== 'change' || st(id, near.key)[0] === 'changed'), '줄 선 엣지 묶음'); await turn(); await r.done; return [(await O.opRow(id)).note, st(id, near.key)[0], st(id, edge.key)[0]];
  };
  const ask = (o = {}) => E.takeEdgeJobs('e1', { startAck: true, tls: true, enc: true, demo: false, split: true, ...o });
  // 허용 시간이 지났다 — 중앙의 서버는 바뀌었다
  const later = await run(async () => { await B.St.saveSettings({ ...B.St.loadSettings(), window: { ...B.St.DEFAULTS.window, enabled: true, start: '00:00', end: '00:01', tz: shutTz() } }); assert.deepEqual(ask(), []); });
  assert.deepEqual(later.slice(1), ['changed', 'pending']); assert.match(later[0], /(^| · )법인 엣지 ‘e1’: 변경 허용 시간이 지났습니다 — 서버에는 아무것도 보내지 않았습니다\./);
  // 이름이 이미 든 글
  const demo = await run(async () => { assert.deepEqual(ask({ demo: true }), []); }); assert.match(demo[0], /(^| · )법인 엣지 ‘e1’ 가 데모 모드/); assert.doesNotMatch(demo[0], /‘e1’: /);
  // 엣지가 시한이 지나 시작하지 않음 · 실행 오류
  const late = await run(() => B.edgeTurn('e1', () => ({ ok: false, notStarted: true })), 'precheck'); assert.match(late[0], /(^| · )법인 엣지 ‘e1’ 가 .*실행하지 않았다고 알렸습니다/); assert.doesNotMatch(late[0], /‘e1’: /);
  const bad = await run(() => B.edgeTurn('e1', () => ({ ok: false, code: 'internal' }))); assert.match(bad[0], /(^| · )법인 엣지 ‘e1’: 엣지가 실행 오류로 회신했습니다 — 바뀌었는지는 검증으로 확인하세요/); assert.equal(bad[2], 'sent');
  const after = await run(() => B.edgeTurn('e1', () => ({ ok: false, notStarted: true }))); assert.match(after[0], /(^| · )법인 엣지 ‘e1’: 엣지가 시작 승인 뒤 시작하지 않았다고 알렸습니다 — 그 서버는 검증으로 확인하세요/); assert.equal(after[2], 'sent');
});
/** 엣지마다 서버 한 대인 회차를 만들어(점검 · 새 값까지) 시작한다. turn 이 엣지들의 답을 준다 → 회차 메모. near = 중앙이 바꾸는 서버 수. */
const NAMES = (n) => Array.from({ length: n }, (_, i) => `e${i + 1}`);
async function spread(agents, turn, { near = 0 } = {}) {
  await fresh({ batchSize: 5 }); R._setExecNowForTest(async () => () => null); const rows = [...agents, ...Array(near).fill('')].map((a, i) => ({ ...vm('A', i), at: a ? `edge:${a}` : 'local' })); const id = (await mk('엣지 여럿', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 50 })).id;
  await precheck(id); await plan(id); for (const t of rows) db.run('UPDATE op_targets SET exec = ? WHERE op_id = ? AND key = ?', t.at, id, t.key);
  const r = await start(id); await until(() => E._peekForTest().filter((j) => j.status === 'queued').length === agents.length, '줄 선 엣지 묶음'); const say = console.warn; console.warn = () => {}; try { await turn(id); await r.done; } finally { console.warn = say; }
  return { id, rows, note: (await O.opRow(id)).note };
}
const take = (agent, o = {}) => E.takeEdgeJobs(agent, { startAck: true, tls: true, enc: true, demo: false, split: true, ...o });
const SENT_NOTHING = '서버에는 아무것도 보내지 않았습니다'; const ASK_VERIFY = '엣지가 실행 오류로 회신했습니다 — 바뀌었는지는 검증으로 확인하세요';

test('② 엣지 여럿이 같은 까닭으로 돌아오면 한 줄로 합친다 — 결과를 모르는 엣지의 말이 맨 앞이다(같은 말이 세 칸을 채워 ‘그 밖 N건’ 에 묻혔다)', async () => {
  const shut = async () => B.St.saveSettings({ ...B.St.loadSettings(), window: { ...B.St.DEFAULTS.window, enabled: true, start: '00:00', end: '00:01', tz: shutTz() } }); const WIN = `변경 허용 시간이 지났습니다 — ${SENT_NOTHING}.`;
  const error = (a) => B.edgeTurn(a, () => ({ ok: false, code: 'internal' }));
  // 이름은 셋까지 — 나머지는 수로. 결과를 모르는 엣지(마지막 답)가 먼저 나온다
  const five = await spread(NAMES(5), (op) => B.edgeTurn('e5', async () => { await shut(); for (const a of NAMES(4)) assert.deepEqual(take(a), []); await until(async () => /변경 허용 시간/.test((await O.opRow(op)).note || ''), '네 엣지의 글'); await nap(); await nap(); return { ok: false, code: 'internal' }; }));
  assert.ok(five.note.startsWith(`법인 엣지 ‘e5’: ${ASK_VERIFY} / 법인 엣지 ‘e1’, ‘e2’, ‘e3’ 외 1곳: ${WIN} · `), five.note); assert.doesNotMatch(five.note, /그 밖/);
  // 조사 — 이름 바로 뒤의 ‘가’ 는 ‘외 N곳이’, ‘의’ 는 ‘외 N곳의’ 가 된다. 셋까지는 이름 뒤 그대로다
  const demo = async (n) => (await spread(NAMES(n), () => { for (const a of NAMES(n)) assert.deepEqual(take(a, { demo: true }), []); })).note;
  assert.match(await demo(4), /^법인 엣지 ‘e1’, ‘e2’, ‘e3’ 외 1곳이 데모 모드\(/); assert.match(await demo(3), /^법인 엣지 ‘e1’, ‘e2’, ‘e3’ 가 데모 모드\(/); assert.match(await demo(1), /^법인 엣지 ‘e1’ 가 데모 모드\(/);
  const plain = (await spread(NAMES(4), () => { for (const a of NAMES(4)) assert.deepEqual(take(a, { tls: false }), []); })).note; assert.match(plain, /^법인 엣지 ‘e1’, ‘e2’, ‘e3’ 외 1곳의 중앙 주소\(CENTRAL_URL\)가 평문 http/);
  // 까닭이 셋을 넘으면 — 결과를 모르는 것 둘이 먼저(나온 차례대로), 그 밖은 나온 차례대로 셋까지 싣고 나머지는 수로 말한다. 괄호 안의 가운뎃점이 든 글도 온전하다
  const mixed = (await spread(NAMES(6), async () => { assert.deepEqual(take('e1', { demo: true }), []); assert.deepEqual(take('e2', { tls: false }), []); assert.deepEqual(take('e3', { demo: true }), []); await error('e4'); await B.edgeTurn('e5', null, { lose: true }); await shut(); assert.deepEqual(take('e6'), []); })).note;
  assert.match(mixed, /^법인 엣지 ‘e4’: 엣지가 실행 오류로 회신했습니다 — 바뀌었는지는 검증으로 확인하세요 \/ 법인 엣지 ‘e5’ 가 요청을 가져갔지만 \d+초 안에 결과를 보내지 않았습니다 — 바뀌었는지 알 수 없습니다\(다시 보내지 않습니다 · 검증으로 확인하세요\) \/ 법인 엣지 ‘e1’, ‘e3’ 가 데모 모드\([^/]+ \/ 그 밖 2건 · /);
});

test('② 물려받은 메모에 이미 있는 말은 다시 적지 않는다 — 조각마다 견준다(담당이 바뀐 서버의 같은 문장이 두 번 적혔다) · 새 말은 하나도 빠지지 않는다', async () => {
  const count = (note, x) => note.split(x).length - 1; const MOVED = '담당이 바뀐 서버 1대는 지금 담당(엣지 e1)에서 실행합니다'; const seat = (id, key, at) => db.run('UPDATE op_targets SET exec = ? WHERE op_id = ? AND key = ?', at, id, key);
  // 변경과 재검증이 같은 문장을 말한다 — 재검증에만 있는 말(엣지가 회신하지 않음)은 뒤에 붙는다
  await fresh({ batchSize: 5 }); const rows = [vm('A', 0), vm('A', 1)]; const id = (await mk('담당이 바뀜', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 50 })).id; R._setExecNowForTest(async () => () => null); await precheck(id); await plan(id);
  R._setExecNowForTest(async () => (t) => ({ exec: t.key === rows[0].key ? 'edge:e1' : 'local', reason: '' })); { const r = await start(id); await B.edgeTurn('e1'); await r.done; } assert.deepEqual(await now(id), ['idle', MOVED], '전제');
  let mid = ''; const again = async (turn, o) => { age(HOUR); seat(id, rows[0].key, 'local'); const r = await R.startVerify(id, { re: true }); await until(() => E._peekForTest().some((j) => j.status === 'queued'), '줄 선 엣지 묶음'); mid = (await O.opRow(id)).note; const say = console.warn; console.warn = () => {}; try { await B.edgeTurn('e1', turn, o); await r.done; } finally { console.warn = say; } return (await O.opRow(id)).note; };
  let note = await again(null, { lose: true }); assert.match(note, new RegExp(`^${MOVED.replace(/[()]/g, '\\$&')} · 법인 엣지 ‘e1’ 가 요청을 가져갔지만 \\d+초 안에 결과를 보내지 않았습니다$`)); note = await again(null); assert.equal(note, MOVED, '앞 재검증의 문제는 물려받지 않는다');
  // 담당을 맞춘 글에 문장이 둘이면 새 문장만 붙는다 · 포탈을 다시 켠 뒤에도 같다
  R._setExecNowForTest(async () => (t) => (t.key === rows[0].key ? { exec: 'edge:e1', reason: '' } : { exec: 'none', reason: 'reg-gone' })); note = await again(null); assert.equal(count(note, MOVED), 1, note); assert.ok(note.startsWith(`${MOVED} · 실행할 곳을 정할 수 없는 서버 1대에는 보내지 않았습니다(`), note); assert.equal(mid, note, '도는 동안에도 같다');
  R._resetRunnerForTest(); R._setExecNowForTest(async () => (t) => (t.key === rows[0].key ? { exec: 'edge:e1', reason: '' } : { exec: 'none', reason: 'reg-gone' })); assert.equal(await again(null), note, '회차 줄의 글만 남았을 때');
  // 엣지의 글은 통째로만 견준다 — 괄호 안에도 가운뎃점이 있다: 앞 메모에 같은 뒷부분이 있다고 그것만 빼면 글이 중간에서 끊긴다
  const untaken = async () => { R._setExecNowForTest(async () => (t) => ({ exec: t.key === rows[0].key ? 'edge:e1' : 'local', reason: '' })); age(HOUR); seat(id, rows[0].key, 'local'); take('e1'); await nap(); E.noteTokenRejected('e1'); const real = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => real(f, ms >= 100_000 ? 5 : ms, ...a); const say = console.warn; console.warn = () => {}; const alive = setInterval(() => {}, 5); try { await (await R.startVerify(id, { re: true })).done; } finally { clearInterval(alive); globalThis.setTimeout = real; console.warn = say; } return (await O.opRow(id)).note; };
  const FULL = /법인 엣지 ‘e1’ 가 \d+초 안에 요청을 가져가지 않았습니다\(마지막 인출 \d+초 전 · 그 이름으로 온 요청이 .+ 서버에는 아무것도 보내지 않았습니다\.$/; note = await untaken(); assert.match(note, FULL, '전제');
  const old = note.replace(/마지막 인출 \d+초 전/, '마지막 인출 7분 전'); db.run('UPDATE ops SET note = ? WHERE id = ?', old, id); R._resetRunnerForTest(); note = await untaken(); assert.ok(note.startsWith(`${old} · `), note); assert.match(note.slice(old.length + 3), FULL); assert.equal(count(note, MOVED), 1);
  // 앞부분만 같은 말은 같은 말이 아니다 — 변경 때의 ‘… 바뀌었는지 알 수 없습니다’ 가 있어도 재검증이 회신을 받지 못한 것은 따로 말한다
  const lost = await spread(['e1'], () => B.edgeTurn('e1', null, { lose: true }), { near: 1 }); assert.match(lost.note, /^법인 엣지 ‘e1’ 가 요청을 가져갔지만 \d+초 안에 결과를 보내지 않았습니다 — 바뀌었는지 알 수 없습니다\(다시 보내지 않습니다 · 검증으로 확인하세요\)$/);
  age(HOUR); { const r = await R.startVerify(lost.id); const say = console.warn; console.warn = () => {}; try { await B.edgeTurn('e1', null, { lose: true }); await r.done; } finally { console.warn = say; } } const both = (await O.opRow(lost.id)).note; assert.ok(both.startsWith(`${lost.note} · 법인 엣지 ‘e1’ 가 요청을 가져갔지만 `) && both.endsWith('초 안에 결과를 보내지 않았습니다'), both);
  { const own = both.slice(lost.note.length + 3); const same = lost.note.replace(/\d+초 안에/, /\d+초 안에/.exec(own)[0]); assert.ok(same.startsWith(own), '전제 — 시한까지 같다'); db.run('UPDATE ops SET note = ? WHERE id = ?', same, lost.id); R._resetRunnerForTest(); R._setExecNowForTest(async () => () => null); age(HOUR); const r = await R.startVerify(lost.id); const say = console.warn; console.warn = () => {}; try { await B.edgeTurn('e1', null, { lose: true }); await r.done; } finally { console.warn = say; } assert.equal((await O.opRow(lost.id)).note, `${same} · ${own}`); }
  // 문제 칸은 ‘ / ’ 로 잇는다 — 그 안의 까닭 하나도 같은 말이다 · 멈춘 까닭도 한 번만 적는다(변경도 재검증도 사람이 멈췄다)
  const open = async (at) => { await fresh({ batchSize: 5 }); const two = [vm('A', 0), vm('A', 1)]; const op = (await mk('두 번', two, { accounts: { linuxLogin: ['root'] }, pilotCount: 50 })).id; R._setExecNowForTest(async () => () => null); await precheck(op); await plan(op); const [near, far] = two.map((t) => t.key); seat(op, far, at); return { op, near, far, note: async () => (await O.opRow(op)).note }; };
  const to = (key) => R._setExecNowForTest(async () => (t) => ({ exec: t.key === key ? 'edge:e1' : 'local', reason: '' })); const quiet = async (f) => { const say = console.warn; console.warn = () => {}; try { await f(); } finally { console.warn = say; } };
  const p = await open('local'); to(p.far); { const r = await start(p.op); await quiet(async () => { await B.edgeTurn('e1', () => ({ ok: false, code: 'internal' })); await r.done; }); } const slot = `법인 엣지 ‘e1’: ${ASK_VERIFY} / ${MOVED}`; assert.equal(await p.note(), slot, '전제');
  age(HOUR); seat(p.op, p.far, 'local'); { const r = await R.startVerify(p.op); await B.edgeTurn('e1'); await r.done; } assert.equal(await p.note(), slot);
  const h = await open('edge:e1'); { const r = await start(h.op); await until(() => st(h.op, h.near)[0] === 'changed' && E._peekForTest().some((j) => j.status === 'queued'), '중앙은 바뀌고 엣지는 줄 섬'); R.stopOp(h.op); await r.done; } assert.equal(await h.note(), HUMAN, '전제');
  age(HOUR); to(h.near); { const r = await R.startVerify(h.op, { re: true }); await until(() => E._peekForTest().some((j) => j.status === 'queued'), '줄 선 재검증'); R.stopOp(h.op); await r.done; } assert.equal(await h.note(), `${HUMAN} · ${MOVED}`);
});
/** 지금이 00:01 ~ 24:00 인(= 00:00~00:01 창이 닫힌) 시간대. */
const shutTz = () => ['UTC', 'Asia/Seoul'].find((tz) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':').map(Number); return h * 60 + m > 5 && h * 60 + m < 1430; });

/* ═══ ③ 대기 줄의 사유 ═══ */

const vm = (corp, i) => { const t = lin(`${corp}-${i}`, { corp, corpName: `법인 ${corp}`, vcenterId: corp }); const sv = put(t, { acc: { root: C[0] }, log: [] }); return { ...t, sv }; };
test('③ 막혀서 보내지 않은 서버의 사유는 다시 점검해 통과하면 사라진다 — 점검에서 걸리면 그 까닭을 말하고, 뒤에 통과하면 지난 시작의 사유로 되돌아가지 않는다', async () => {
  await fresh({ batchSize: 5 }); R._setExecNowForTest(async () => () => null); const rows = ['A', 'B'].flatMap((c) => [0, 1].map((i) => vm(c, i))); const id = (await mk('사유', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 50 })).id; await precheck(id); await plan(id);
  const list = async () => (await O.listOpTargets(id)).map((x) => [x.state, x.reason]); const HELD = ['pending', 'exec-unverified']; const DONE = ['changed', ''];
  R._setExecNowForTest(async () => (t) => (t.corp === 'A' ? { reason: 'exec-unverified' } : null)); await (await start(id)).done; assert.deepEqual(await list(), [HELD, HELD, DONE, DONE], '전제'); R._setExecNowForTest(async () => () => null);
  rows[1].sv.down = true; age(HOUR); await precheck(id, { all: true, keys: rows.slice(0, 2).map((t) => t.key) }); assert.deepEqual((await list()).slice(0, 2), [['pending', ''], ['unreachable', 'network']], '통과한 서버의 사유는 거두고, 걸린 서버는 이번 까닭을 말한다');
  rows[1].sv.down = false; age(HOUR); await precheck(id, { keys: [rows[1].key] }); assert.deepEqual(await list(), [['pending', ''], ['pending', ''], DONE, DONE]);
  await (await start(id)).done; assert.deepEqual(await list(), [DONE, DONE, DONE, DONE]);
});

/* ═══ ④ 막힌 법인과 갈 수 있는 법인을 함께 골랐다 ═══ */

test('④ 멈춘 단계의 법인이 모두 막혔으면 어느 법인을 골랐든, 지금 보낼 수 있는 다른 법인의 수를 말한다 — 함께 고르면 거절만 되풀이되고 따로 고르면 된다는 말이 없었다', async () => {
  await fresh({ waves: [50, 100] }); let id = ''; let hold = ''; const rows = ['A', 'B', 'D'].flatMap((c) => [0, 1, 2, 3].map((i) => vm(c, i))); for (const t of rows) t.sv.change = () => { if (hold === t.corp) R.stopOp(id); return 'ok'; };
  R._setExecNowForTest(async () => () => null); id = (await mk('함께 고름', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 1 })).id; await precheck(id); await plan(id);
  const go = async (corps, stop = '') => { hold = stop; await (await start(id, { corps })).done; hold = ''; }; const bad = new Set(); const others = async (corps) => { const pv = await R.previewWave(id, { corps }); return [pv.resume, pv.rows.map((t) => t.corp).join(''), pv.others]; };
  await go(['B']); await go(['A'], 'A'); assert.deepEqual(rows.map((t) => st(id, t)[0] === 'changed' && t.corp).filter(Boolean), ['A', 'B'], '전제 — A 의 단계가 첫 대에서 멈췄다'); R._setExecNowForTest(async () => (t) => (bad.has(t.corp) ? { reason: 'exec-unverified' } : null)); assert.deepEqual(await others(['A', 'B']), [true, 'A', 0], '막히지 않았으면 말할 것이 없다');
  bad.add('A'); for (const corps of [['A', 'B'], ['A'], null, ['A', 'B', 'D']]) { assert.deepEqual(await others(corps), [true, 'A', 2], JSON.stringify(corps)); await no(() => start(id, { corps }), 'no-exec', /지금 보낼 수 있는 서버가 있는 다른 법인 2곳은 법인을 골라 먼저 이어 갈 수 있습니다/); }
  bad.add('D'); assert.deepEqual(await others(['A', 'B']), [true, 'A', 1]); bad.add('B'); assert.deepEqual(await others(['A', 'B']), [true, 'A', 0]); await assert.rejects(() => start(id, { corps: ['A', 'B'] }), (e) => e.code === 'no-exec' && !/다른 법인/.test(e.message)); bad.delete('B'); bad.delete('D');
  await go(['B']); assert.equal(rows.filter((t) => t.corp === 'B' && st(id, t)[0] === 'changed').length, 2, '안내대로 B 만 고르면 나아간다'); assert.equal(rows.filter((t) => t.corp === 'A' && st(id, t)[0] === 'changed').length, 1);
});
test('④ 고르지 않은 법인에 멈춰 있는 서버도 갈 수 있으면 센다', async () => {
  await fresh({ waves: [100] }); let id = ''; let on = true; const rows = ['A', 'B'].flatMap((c) => [0, 1, 2].map((i) => vm(c, i))); for (const t of rows) t.sv.change = () => { if (on) R.stopOp(id); return 'ok'; };
  R._setExecNowForTest(async () => () => null); id = (await mk('둘 다 멈춤', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 50 })).id; await precheck(id); await plan(id); await (await start(id)).done; on = false; const left = db.all("SELECT DISTINCT corp FROM op_targets WHERE op_id = ? AND wave >= 0 AND state = 'pending' ORDER BY corp", id).map((r) => r.corp); assert.deepEqual(left, ['A', 'B'], '전제 — 두 법인 모두 단계에 남았다');
  R._setExecNowForTest(async () => (t) => (t.corp === 'A' ? { reason: 'exec-unverified' } : null)); assert.equal((await R.previewWave(id, { corps: ['A'] })).others, 1); assert.equal((await R.previewWave(id, {})).stuck.size > 0 && (await R.previewWave(id, {})).others, 0, '고르지 않으면 갈 수 있는 서버가 이미 이번에 들어 있다');
});

/* ═══ ⑤ 앞 판이 적은 승인 요청 ═══ */

test('⑤ 앞 판이 적은 요청(살펴본 것이 적혀 있지 않다)이 지금 고른 대상과 다르면 ‘포탈을 올리기 전에 낸 요청’ 이라고 한다 — 대상은 그대로인데 ‘요청 뒤 대상이 달라졌습니다’ 라고 했다 · 이 판의 요청이면 예전 말 그대로다', async () => {
  const AGED = '포탈을 올리기 전에 낸 요청이라, 지금 판이 고른 대상과 다릅니다'; const MOVED = '요청 뒤 대상이 달라졌습니다';
  for (const [old, want] of [[true, AGED], [false, MOVED]]) {
    await fresh({ twoPerson: true, batchSize: 5 }); R._setExecNowForTest(async () => () => null); const rows = [0, 1, 2].map((i) => vm('A', i)); const id = (await mk('앞 판의 요청', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 50 })).id; await precheck(id); await plan(id);
    const ask = await start(id); assert.equal(ask.needApproval, true); const ap = { ...(await O.opRow(id)).approvals, digest: 'd'.repeat(64) }; if (old) for (const k of ['resume', 'keys', 'byCorp', 'attention', 'unknown', 'trip', 'acked', 'why', 'share']) delete ap[k];
    db.run('UPDATE ops SET approvals = ? WHERE id = ?', JSON.stringify(ap), id); assert.equal(await R.approvalGapOf((await R.previewShown(id, {})).pv), want);
    await no(() => R.approveWave(id, { by: 'bob', digest: ap.digest }), 'approval-changed', new RegExp(`^${want} — 다시 요청하세요$`)); const op = await O.opRow(id); assert.equal(op.approvals, null); assert.ok(op.note.includes(want), op.note);
  }
  // 앞 판이 **고른 법인**에 낸 요청 — 전체를 보는 미리보기와는 달라도, 요청한 범위로 다시 보면 그대로다: 승인된다
  await fresh({ twoPerson: true, batchSize: 5 }); R._setExecNowForTest(async () => () => null); const rows = ['A', 'B'].flatMap((c) => [0, 1, 2].map((i) => vm(c, i))); const id = (await mk('고른 법인의 요청', rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 1 })).id; await precheck(id); await plan(id); await (await start(id)).done; const did = () => rows.map((t) => (st(id, t)[0] === 'changed' ? t.corp : '-')).join(''); assert.equal(did(), 'A-----', '전제 — 시험 단계 1대');
  assert.equal((await start(id, { corps: ['B'] })).needApproval, true); const ap = { ...(await O.opRow(id)).approvals }; for (const k of ['resume', 'keys', 'byCorp', 'attention', 'unknown', 'trip', 'acked', 'why', 'share']) delete ap[k]; db.run('UPDATE ops SET approvals = ? WHERE id = ?', JSON.stringify(ap), id);
  const pv = await R.previewWave(id, {}); assert.equal(pv.rows.length, 5, '전제 — 화면은 두 법인을 함께 본다'); assert.equal(await R.approvalGapOf(pv), ''); await (await R.approveWave(id, { by: 'bob', digest: ap.digest })).done; assert.equal(did(), 'A--BBB');
});
