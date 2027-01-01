import './_isolateConfig.js';
/**
 * pwrotateUnit3141.test.js — v3.141: **같은 iDRAC 주소에 들어온 다른 장비**를 앞 장비로 보지 않는다. 근거는 그 장비가 **스스로 말한** 서비스 태그다(`idrac/registry.js provenTag` — 등록 줄의 태그와 수집기가 그 주소에서 읽은 태그가 같을 때만). 줄에 저장된 비밀번호가 그 기록의 지금 값(이 포탈이 바꾼 값)이면 태그가 달라도 같은 장비다(`pwrotate/targets.js learnUnits`).
 *   ① 새 장비는 새 기록이다  ② 모르면 같은 장비다  ③ 되돌리면 이어진다  ④ 기록이 태그를 배운다  ⑤ 도는 회차  ⑥ 저장 자리  ⑦ 등록 파일 · 엣지 배포 · 표지 · 스캔은 태그를 보지 않는다  ⑧ 판정(순수)
 * 왜: 5차 재현 — 노후 서버를 바꾸며 iDRAC 주소를 물려받으면 새 장비가 앞 장비의 ‘검증됨 · 난수 적용됨’ 을 이어받아 같은 작전에서 아무 말 없이 건너뛰었다.
 *   처음 고침은 **등록 줄에 적힌** 태그로 갈랐다. 그 글자는 사람과 등록 파일이 적은 것이라 자산 번호를 적은 줄 · 오타를 바로잡은 줄이 ‘다른 장비’ 가 됐다: 돌고 있는 회차가 그 서버를 빼고, 바꾼 비밀번호를 등록부에 적지 않고, 엣지는 바꾼 비밀번호를 공통 값으로 덮었다(8차 재현 다섯 — 배포판에는 없던 결함).
 * 등록부 · 대상 목록 · 회차 · 등록 파일은 실제 코드이고 장비만 가짜다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwunit3141', { source: 'live' }); const { O, R, X, V, db, C, HOUR, reset, row, st, pre, val, age, precheck, plan, wave, verify } = B;
const I = await import('../src/idrac/registry.js'); const INV = await import('../src/idrac/invCache.js'); const LK = await import('../src/pwrotate/idracLink.js'); const TG = await import('../src/pwrotate/targets.js'); const P = await import('../src/pwrotate/policyView.js'); const CS = await import('../src/pwrotate/credsync.js'); const U = await import('../src/pwrotate/unsaved.js');
const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { store } = await import('../src/store.js'); const DEPLOY = await import('../src/bmusage/onboard/edgeDeploy.js'); const SR = await import('../src/idrac/scanRanges.js'); const empty = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = empty; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name); const COMMON = C[0]; const T1 = 'AAAA111'; const T2 = 'BBBB222'; const HOST = 'https://10.7.1.1'; const ASSET = 'SRV000123'; const TYPO = 'AAAA1I1';
const vcs = (map) => fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: Object.entries(map).map(([id, agent]) => ({ id, name: id, host: 'https://10.1.0.1', ...(agent ? { collectMode: 'site', managedBy: 'corp', remoteAgent: agent, corpAgent: agent } : { collectMode: 'direct' }) })) }));
let got = []; let midway = null;   // 장비가 받은 비밀번호 전부 — [주소, 값] · midway = 장비의 비밀번호가 바뀐 바로 뒤(저장 앞)에 한 번 할 일
async function fresh(map = { vc1: '' }) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`); if (I.loadRegistry().length) I.removeServersBatch(I.loadRegistry().map((d) => d.id)); for (const e of SR.listScanRanges()) SR.removeScanRanges(e.id);
  fs.rmSync(path.join(B.tmp, DEPLOY.EDGE_FILE_NAME), { force: true }); DEPLOY._resetEdgeDeployForTest(); await reset({ credSync: true }); R._setExecNowForTest(); vcs(map); store.snapshot = { ...empty, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vms: [], vcenters: Object.keys(map).map((id) => ({ id, status: 'connected', instanceUuid: `U-${id}` })) };
  got = []; midway = null; const base = B.chan('idrac'); const wrap = (f) => async (t, a, pw) => { got.push([t.host, pw]); const r = await base[f](t, a, pw); const s = r?.session; if (s?.change && !s.watched) { const go = s.change; s.watched = true; s.change = async (p) => { const o = await go(p); const f2 = midway; midway = null; if (f2) await f2(); return o; }; } return r; };
  X._setChannelsForTest(() => ({ idrac: { ...base, open: wrap('open'), validate: wrap('validate') } }));
}
/** 시각이 한 칸(1ms) 넘어가게 한다 — 읽기 시작한 때와 줄의 주소를 고친 때의 앞뒤가 늘 갈리게. */
const beat = () => { const t = Date.now(); while (Date.now() <= t) { /* 1ms */ } };
/** 수집기가 그 줄의 장비에서 읽은 서비스 태그 — at = 읽기 시작한 때. */
const tell = (id, tag, at = 0) => { beat(); INV.setInventory(id, { collectedAt: at || Date.now(), system: { serviceTag: tag } }); beat(); };
/** 등록 한 줄과 그 장비 — said = 그 장비가 말하는 태그(안 주면 줄에 적은 것 · null = 읽지 못했다). */
const add = (id, { said, ...o } = {}, acc = { root: COMMON }) => { const tag = o.serviceTag ?? T1; const r = I.importServers([{ id, name: id, host: HOST, username: 'root', password: COMMON, vcenterId: 'vc1', serviceTag: tag, ...o }], 'merge'); assert.deepEqual([r.ok, r.skipped], [true, []]); if (said !== null) tell(id, said ?? tag); return plug(o.host || HOST, acc); };
const plug = (host, acc = { root: COMMON }, o = {}) => { const sv = { acc, log: [], ...o }; B.servers.set(host, sv); return sv; };
const reg = (id) => I.loadRegistry().find((d) => d.id === id); const edit = (id, o) => { const r = I.updateServer(id, { username: 'root', ...o }); assert.equal(r.ok, true, r.reason); };
/** 그 주소에 다른 장비가 들어왔다 — 사람이 그 장비의 태그와 비밀번호를 적었고, 수집기가 그 장비를 읽었다. */
const swap = (id, tag, host = HOST) => { const sv = plug(host); edit(id, { serviceTag: tag, password: COMMON }); tell(id, tag); return sv; };
const line = async (id) => (await V.targetsWithStatus('idrac')).rows.find((r) => r.key === `idrac:${id}` || r.key.startsWith(`idrac:${id}~`)); const keyOf = async (id) => (await line(id)).key;
const open = async (keys, campaign = '분기 1') => (await O.createOp({ campaign, kind: 'idrac', method: 'random', candidates: C, pilotCount: 50, accounts: {}, scope: { keys } }, { by: 'alice' })).id;
/** 그 줄들을 바꾸고 닫은 회차. */
async function change(ids, campaign) { const keys = await Promise.all(ids.map(keyOf)); const id = await open(keys, campaign); await precheck(id); await plan(id); await wave(id, { ackAttention: true }); for (const k of keys) assert.deepEqual(st(id, k), ['changed', ''], `${k} 준비`); await R.closeOp(id); return id; }
/** 줄 — [누가 정한 값인가, 태그]. */
const mark = (id) => { const d = reg(id); return [d.pwBy, d.serviceTag]; }; const quiet = (fn) => { const { log, warn } = console; console.log = () => {}; console.warn = () => {}; try { return fn(); } finally { console.log = log; console.warn = warn; } };
const policy = async (id) => (await P.policyRows('idrac')).rows.find((r) => r.name === id); const unitIn = (key) => db.get('SELECT vm_uuid AS u FROM recs WHERE key = ?', key)?.u; const SHARED = 'Common#Idrac-1';
/** 대역 스캔이 그 주소의 장비를 찾았다(tag = 장비가 말한 태그). */
const scanOf = (tag, { ip = '10.7.1.1', pw = SHARED, by = {} } = {}) => quiet(() => I.registerScanned([{ ip, serviceTag: tag, hostName: '', vendor: 'dell' }], 'root', pw, 'merge', 'vc1', '', by));

/* ═══ ① 새 장비는 새 기록이다 ═══ */

test('① 같은 주소에 서비스 태그가 다른 장비가 들어왔다 — 앞 장비의 ‘검증됨’ 을 잇지 않고, 앞 장비의 비밀번호는 한 번도 가지 않으며, 같은 작전에서도 새 장비를 바꾼다', async () => {
  await fresh(); const old = add('d1'); await change(['d1']); const was = old.acc.root; assert.deepEqual([await val('idrac:d1', 'root') === was, reg('d1').password === was, reg('d1').pwBy, unitIn('idrac:d1')], [true, true, 'rotate', T1.toLowerCase()], '전제');
  const now = swap('d1', T2); got = [];
  const r = await line('d1'); assert.deepEqual([r.key, r.ledger, r.moved], ['idrac:d1~2', null, true]);
  const p = await policy('d1'); assert.deepEqual([p.status, p.accounts.map((a) => a.why)], ['unknown', ['address']]); assert.match(p.note, /서비스 태그/);
  const id = await open([r.key]); await precheck(id); assert.deepEqual([pre(id, r.key), got], [['pending', ''], [[HOST, COMMON]]], '점검은 공통 후보만 넣는다'); await plan(id); await wave(id, { ackAttention: true }); assert.deepEqual(st(id, r.key), ['changed', '']);
  assert.ok(now.acc.root !== COMMON && now.acc.root !== was); assert.equal(got.some(([, pw]) => pw === was), false, '앞 장비의 비밀번호가 새 장비로 갔다');
  assert.deepEqual([await val('idrac:d1', 'root') === was, await val('idrac:d1~2', 'root') === now.acc.root, reg('d1').password === now.acc.root, reg('d1').pwBy, unitIn('idrac:d1~2')], [true, true, true, 'rotate', T2.toLowerCase()], '두 장비의 값이 저마다 남는다');
  assert.equal((await policy('d1')).status, 'ok'); await R.closeOp(id);
});

/* ═══ ② 모르면 같은 장비 ③ 되돌리기 ═══ */

test('② 두 때 모두 장비가 스스로 말한 태그를 알고 서로 다를 때만 다른 장비다 — 줄의 글자만 바뀐 것 · 장비가 다른 태그를 말하는데 줄은 그대로인 것 · 읽지 못한 장비 · 보드의 일련번호는 ‘모름’ 이고, 모르면 예전처럼 같은 장비다', async () => {
  const BOARD = 'CN7016360Q01'; const HPE = 'CZJ1234567';
  for (const [what, was, wasSaid, now, nowSaid] of [
    ['태그 없이 등록한 줄을 채웠다', '', T1, T1, T1], ['태그를 모르던 장비가 바뀌었다', '', null, T2, T2], ['태그를 지웠다', T1, T1, '', T1], ['자리표시 문구', T1, T1, 'To Be Filled By O.E.M.', T1], ['대소문자', T1, T1, T1.toLowerCase(), T1],
    ['HPE 의 주문 번호를 일련번호로 바로잡았다(correctHpeServiceTag)', '867959-B21', HPE, HPE, HPE], ['오타를 바로잡았다', TYPO, T1, T1, T1], ['자산 번호를 바로잡았다', ASSET, T1, T1, T1], ['맞는 태그를 틀리게 고쳤다', T1, T1, T2, T1],
    ['장비는 다른 태그를 말하는데 줄은 그대로다', T1, T1, T1, T2], ['수집기가 읽은 것이 없다(엣지에 맡긴 장비)', T1, null, T2, null], ['앞 장비를 읽지 못했다', T1, null, T2, T2], ['새 장비를 읽지 못했다(앞 장비의 것이 남아 있다)', T1, T1, T2, T1], ['보드의 일련번호를 답하는 장비', BOARD, BOARD, T2, T2], ['보드를 갈았다', BOARD, BOARD, 'CN7016360Q02', 'CN7016360Q02'],
  ]) {
    await fresh(); const sv = add('d1', { serviceTag: was, said: wasSaid }); await change(['d1']); edit('d1', { serviceTag: now }); if (nowSaid) tell('d1', nowSaid); const r = await line('d1');
    assert.deepEqual([r.key, r.ledger?.phase, r.moved, reg('d1').pwBy, reg('d1').password === sv.acc.root], ['idrac:d1', 'verified', undefined, 'rotate', true], what); assert.equal((await policy('d1')).status, 'ok', what);
    const id = await open([r.key]); await assert.rejects(precheck(id), /점검할 서버가 없습니다/, what); assert.equal(st(id, r.key)[0], 'skipped', what); await R.closeOp(id);
  }
});

test('② 줄의 접속 주소를 고치면 그 뒤에 읽은 태그만 믿는다 — 고치기 전에 읽은 것(늦게 끝난 읽기 포함)은 앞 주소의 장비가 한 말이다 · 그 사이 회차로 바꿔도 그 기록은 앞 장비의 것이 되지 않는다', async () => {
  await fresh(); add('d1'); assert.equal(I.provenTag(reg('d1')), T1.toLowerCase()); const before = Date.now() - 1; const TO = 'https://10.7.1.2'; const sv = plug(TO); edit('d1', { host: TO, enabled: true }); assert.equal(reg('d1').serviceTag, T1, '전제 — 태그는 두고 주소만 고쳤다'); assert.equal(I.provenTag(reg('d1')), '');
  tell('d1', T1, before); assert.equal(I.provenTag(reg('d1')), '', '고치기 전에 시작한 읽기'); edit('d1', { password: COMMON }); await change(['d1']); assert.equal(unitIn(await keyOf('d1')), '');
  edit('d1', { serviceTag: T2 }); tell('d1', T2); const r = await line('d1'); assert.deepEqual([r.ledger?.phase, r.moved, reg('d1').password === sv.acc.root], ['verified', undefined, true], '태그를 바로잡아도 같은 장비다'); assert.equal(I.provenTag(reg('d1')), T2.toLowerCase());
  edit('d1', { enabled: false }); assert.equal(I.provenTag(reg('d1')), T2.toLowerCase(), '주소를 고치지 않은 저장은 읽은 태그를 무르지 않는다');
  const clock = Date.now; const same = clock() + 5; Date.now = () => same; try { edit('d1', { host: 'https://10.7.1.3' }); } finally { Date.now = clock; } const read = (at) => { INV.setInventory('d1', { collectedAt: at, system: { serviceTag: T2 } }); return I.provenTag(reg('d1')); };
  assert.deepEqual([read(same), read(same + 1)], ['', T2.toLowerCase()], '같은 순간에 시작한 읽기는 고치기 전의 것으로 본다');
});

test('③ 앞 장비가 돌아오면(태그를 되돌리면) 앞 기록으로 이어지고, 태그를 모르게 되면 가장 최근에 쓴 기록이다', async () => {
  await fresh(); const a = add('d1'); await change(['d1'], '분기 1'); const b = swap('d1', T2); await change(['d1'], '분기 1'); assert.equal(await keyOf('d1'), 'idrac:d1~2');
  edit('d1', { serviceTag: '' }); assert.equal(await keyOf('d1'), 'idrac:d1~2', '비우면 최근 것');
  B.servers.set(HOST, a); edit('d1', { serviceTag: T1, password: COMMON }); tell('d1', T1); got = []; const r = await line('d1'); assert.deepEqual([r.key, r.ledger.phase], ['idrac:d1', 'verified']);
  const id = await open([r.key], '분기 2'); await precheck(id); assert.deepEqual([pre(id, r.key), got], [['pending', ''], [[HOST, a.acc.root]]], '앞 장비의 지금 비밀번호가 첫 후보다'); assert.equal(got.some(([, pw]) => pw === b.acc.root), false); await R.closeOp(id);
});

/* ═══ ④ 태그 배우기 ═══ */

test('④ 태그 없이 적힌 기록에 장비가 말한 태그를 적는다 — 적은 뒤에 들어온 다른 장비를 알아본다 · 지금 가리키지 않는 기록은 그대로 · 읽지 못하면 적지 않는다', async () => {
  await fresh(); add('d1', { serviceTag: '', said: T1 }); add('d2', { host: 'https://10.7.1.2', serviceTag: '' }); add('d3', { host: 'https://10.7.1.3', serviceTag: 'Default string' }); add('d4', { host: 'https://10.7.1.4', serviceTag: ASSET, said: T1 }); const all = ['d1', 'd2', 'd3', 'd4']; await change(all); assert.deepEqual(all.map((d) => unitIn(`idrac:${d}`)), ['', '', '', '']);
  assert.equal(await TG.learnUnits(), 0, '줄과 장비가 같은 말을 하는 것이 없다'); edit('d1', { serviceTag: T1 }); edit('d2', { host: 'https://10.7.1.20', serviceTag: 'CCCC333', password: COMMON }); tell('d2', 'CCCC333');
  const file = path.join(B.tmp, 'idrac.json'); const text = fs.readFileSync(file); const err = console.error; console.error = () => {}; const warn = console.warn; console.warn = () => {};
  try { fs.writeFileSync(file, '{ 깨짐'); I._resetIdracRegistryForTest?.(); assert.equal(await TG.learnUnits(), 0, '못 읽는 동안'); } finally { fs.writeFileSync(file, text); I._resetIdracRegistryForTest?.(); console.error = err; console.warn = warn; }
  assert.deepEqual([await TG.learnUnits(), all.map((d) => unitIn(`idrac:${d}`)), await TG.learnUnits()], [1, [T1.toLowerCase(), '', '', ''], 0], '주소를 옮긴 줄의 앞 기록은 그 줄의 태그를 배우지 않는다 · 자산 번호는 배우지 않는다');
  swap('d1', T2); assert.equal(await TG.learnUnits(), 0, '저장된 비밀번호가 그 기록의 지금 값이 아니면 적힌 태그를 고치지 않는다'); assert.deepEqual([unitIn('idrac:d1'), await keyOf('d1')], [T1.toLowerCase(), 'idrac:d1~2']);
});

test('④ 주기 작업이 부른다 — 화면을 열거나 회차를 새로 만들지 않아도 10분 안에 바꾼 장비의 태그를 알게 된다(하루 한 번 하는 일이 이미 끝난 날에도)', async () => {
  const { pwRotateTickOnce } = await import('../src/pwrotate/tick.js'); await fresh(); await pwRotateTickOnce(); const daily = db.get("SELECT v FROM meta WHERE k = 'seenAt'")?.v; assert.ok(Number(daily) > 0, '전제 — 하루 한 번 하는 일이 끝났다');
  add('d1', { serviceTag: '', said: T1 }); await change(['d1']); edit('d1', { serviceTag: T1 }); assert.equal(unitIn('idrac:d1'), '', '전제'); await pwRotateTickOnce(); assert.deepEqual([unitIn('idrac:d1'), db.get("SELECT v FROM meta WHERE k = 'seenAt'")?.v], [T1.toLowerCase(), daily]);
});

test('④ 태그를 적지 못해도(원장 파일에 쓸 수 없다) 목록은 보인다 — 다음에 읽을 때 적는다', async () => {
  await fresh(); add('d1', { serviceTag: '', said: T1 }); await change(['d1']); edit('d1', { serviceTag: T1 }); db.run("CREATE TRIGGER no_units BEFORE UPDATE OF vm_uuid ON recs BEGIN SELECT RAISE(ABORT, 'readonly'); END");
  try { await assert.rejects(TG.learnUnits(), /readonly/, '전제'); assert.deepEqual([(await line('d1')).key, unitIn('idrac:d1')], ['idrac:d1', '']); } finally { db.run('DROP TRIGGER no_units'); }
  assert.deepEqual([(await line('d1')).key, unitIn('idrac:d1')], ['idrac:d1', T1.toLowerCase()]);
});

test('④ 장비를 바꿔 끼우고 태그를 고치지 않은 채 회차가 그 장비를 바꿨다 — 태그를 고친 뒤에도 그 기록이다: 다음 회차의 첫 후보는 바꾼 비밀번호이고(새 기록으로 가르던 판은 맞는 후보가 없다고 했다), 화면이 보인 번호로 회차를 만들 수 있다', async () => {
  await fresh(); add('d1'); await change(['d1'], '분기 1'); const b = plug(HOST); edit('d1', { password: COMMON }); tell('d1', T2); assert.equal(I.provenTag(reg('d1')), '', '줄은 앞 장비의 태그다');
  await change(['d1'], '분기 2'); const now = b.acc.root; assert.deepEqual([now !== COMMON, await val('idrac:d1', 'root') === now, reg('d1').password === now, unitIn('idrac:d1')], [true, true, true, T1.toLowerCase()], '전제 — 새 장비를 바꾼 값이 앞 장비의 기록에 적혔다');
  edit('d1', { serviceTag: T2 }); assert.equal(I.provenTag(reg('d1')), T2.toLowerCase()); const r = await line('d1'); assert.deepEqual([r.key, r.ledger?.phase, r.moved, unitIn('idrac:d1')], ['idrac:d1', 'verified', undefined, T2.toLowerCase()]); assert.equal((await policy('d1')).status, 'ok');
  got = []; const id = await open([r.key], '분기 3'); await precheck(id); assert.deepEqual([pre(id, r.key), got], [['pending', ''], [[HOST, now]]]); await R.closeOp(id);
  swap('d1', 'CCCC333'); assert.equal(await keyOf('d1'), 'idrac:d1~2', '그다음 장비는 알아본다');
  await fresh(); const u = add('d1'); await change(['d1']); edit('d1', { username: 'ROOT', password: u.acc.root, serviceTag: T2 }); tell('d1', T2); assert.deepEqual([await TG.learnUnits(), await keyOf('d1')], [1, 'idrac:d1'], '계정 이름의 대소문자는 가리지 않는다');
});

test('④ 주소를 옮긴 뒤에 생긴 기록도 태그를 배운다 — 옮긴 자리에 다른 장비가 들어오면 알아본다 · 앞 주소의 기록에 같은 태그가 있는 것과 상관없다', async () => {
  const TO = 'https://10.7.1.2'; const move = (host, acc, tag, said) => { plug(host, { root: acc }); edit('d1', { host, password: acc, serviceTag: tag }); tell('d1', said); };
  await fresh(); add('d1'); await change(['d1'], '분기 1'); move(TO, COMMON, ASSET, T1); await change(['d1'], '분기 2'); assert.deepEqual([unitIn('idrac:d1'), unitIn('idrac:d1~2')], [T1.toLowerCase(), ''], '전제 — 옮긴 자리의 기록은 태그를 모른다');
  edit('d1', { serviceTag: T1 }); assert.deepEqual([await TG.learnUnits(), unitIn('idrac:d1~2'), await keyOf('d1')], [1, T1.toLowerCase(), 'idrac:d1~2']); swap('d1', T2, TO); assert.equal(await keyOf('d1'), 'idrac:d1~3', '옮긴 자리에 들어온 다른 장비');
  await fresh(); add('d1'); await change(['d1'], '분기 1'); move(TO, COMMON, T2, T2); await change(['d1'], '분기 2'); const c = plug(TO); edit('d1', { password: COMMON }); tell('d1', T1); await change(['d1'], '분기 3'); assert.deepEqual([unitIn('idrac:d1'), unitIn('idrac:d1~2')], [T1, T2].map((x) => x.toLowerCase()), '전제 — 앞 주소에 있던 장비가 옮긴 자리로 와서 바뀌었고, 줄은 아직 그 자리의 앞 장비 태그다');
  edit('d1', { serviceTag: T1 }); assert.deepEqual([await TG.learnUnits(), await keyOf('d1'), unitIn('idrac:d1~2'), await val('idrac:d1~2', 'root') === c.acc.root], [1, 'idrac:d1~2', T1.toLowerCase(), true], '앞 주소의 기록에 같은 태그가 있어도 이 주소의 기록을 본다');
});

test('④ 같은 장비라고 하는 것은 이 포탈이 바꾼 지금 값이 그 줄의 그 계정에 저장돼 있을 때뿐이다 — 계정이 다르다 · 바꾸기 전의 값이다 · 다른 주소의 기록이다 · 새 장비의 기록이 이미 있다', async () => {
  await fresh(); const a = add('d1'); await change(['d1']); const was = a.acc.root; plug(HOST, { root: COMMON, admin: was }); edit('d1', { username: 'admin', password: was, serviceTag: T2 }); tell('d1', T2);
  assert.deepEqual([await TG.learnUnits(), unitIn('idrac:d1'), await keyOf('d1')], [0, T1.toLowerCase(), 'idrac:d1~2'], '계정이 다르다');
  await fresh(); add('d1').change = 'lost-same'; const id = await open([await keyOf('d1')]); await precheck(id); await plan(id); await wave(id, { ackAttention: true }); await R.resolveUnchanged(id, 'idrac:d1'); await R.closeOp(id); assert.deepEqual([await val('idrac:d1', 'root') === COMMON, db.get("SELECT changed_at AS c FROM ledger WHERE key = 'idrac:d1'").c], [true, null], '전제 — 바뀌지 않았다고 정리해 바꾸기 전의 값이 적혀 있다'); swap('d1', T2);
  assert.deepEqual([await TG.learnUnits(), unitIn('idrac:d1'), await keyOf('d1')], [0, T1.toLowerCase(), 'idrac:d1~2'], '여러 대가 함께 쓰던 값이다');
  await fresh(); const e = add('d1'); await change(['d1']); const TO = 'https://10.7.1.2'; plug(TO, { root: e.acc.root }); edit('d1', { host: TO, password: e.acc.root, serviceTag: T2 }); tell('d1', T2); assert.equal(I.provenTag(reg('d1')), T2.toLowerCase(), '전제');
  assert.deepEqual([await TG.learnUnits(), unitIn('idrac:d1'), await keyOf('d1')], [0, T1.toLowerCase(), 'idrac:d1~2'], '줄을 다른 주소로 고치고 같은 비밀번호를 넣었다 — 앞 주소의 기록이다');
  await fresh(); const c = add('d1'); await change(['d1'], '분기 1'); swap('d1', T2); await change(['d1'], '분기 1'); edit('d1', { password: c.acc.root }); tell('d1', T2); assert.deepEqual([unitIn('idrac:d1'), unitIn('idrac:d1~2')], [T1, T2].map((x) => x.toLowerCase()), '전제');
  assert.deepEqual([await TG.learnUnits(), unitIn('idrac:d1'), await keyOf('d1')], [0, T1.toLowerCase(), 'idrac:d1~2'], '새 장비의 기록이 이미 있다');
  await fresh(); const one = async () => { const k = await keyOf('d1'); const id2 = (await O.createOp({ campaign: '분기 1', kind: 'idrac', method: 'single', singleScope: 'all', candidates: C, pilotCount: 50, accounts: {}, scope: { keys: [k] } }, { by: 'alice' })).id; await precheck(id2); const p = await plan(id2, { single: { values: { '*': 'Same#Value-2026b' } } }); assert.equal(p.ok, true, JSON.stringify(p)); await wave(id2, { ackAttention: true }); assert.deepEqual(st(id2, k), ['changed', '']); await R.closeOp(id2); };
  add('d1'); await one(); swap('d1', T2); await one(); assert.deepEqual([await val('idrac:d1', 'root'), await val('idrac:d1~2', 'root'), reg('d1').password], Array(3).fill('Same#Value-2026b'), '전제 — 두 장비가 같은 단일 비밀번호를 받았다'); assert.deepEqual([await TG.learnUnits(), unitIn('idrac:d1'), await keyOf('d1')], [0, T1.toLowerCase(), 'idrac:d1~2'], '값이 같아도 그 장비의 기록이 있으면 앞 장비의 기록을 쓰지 않는다');
});

/* ═══ ⑤ 도는 회차 ═══ */

test('⑤ 회차를 만든 뒤 다른 장비로 바뀌었다 — 점검 · 변경 · 재검증 · 보낸 값의 검증 어느 것도 새 장비로 보내지 않는다 · 모르던 태그가 채워진 것은 그대로 간다', async () => {
  await fresh(); add('d1'); add('d2', { host: 'https://10.7.1.2', serviceTag: '' }); add('d3', { host: 'https://10.7.1.3', serviceTag: 'CCCC333' }); const ks = ['d1', 'd2', 'd3'].map((d) => `idrac:${d}`); const id = await open(ks); const now = (d, tag) => { edit(d, { serviceTag: tag }); tell(d, tag); };
  now('d1', T2); now('d2', 'DDDD444'); await precheck(id); assert.deepEqual(ks.map((k) => pre(id, k)), [['unreachable', 'other-server'], ['pending', ''], ['pending', '']]); assert.equal(got.some(([h]) => h === HOST), false);
  await plan(id); const d3 = B.servers.get('https://10.7.1.3'); d3.change = () => { d3.down = true; return 'lost'; }; now('d2', 'EEEE555'); got = []; await wave(id, { ackAttention: true });
  assert.equal(st(id, ks[2])[0], 'sent', '보냈는데 답을 모른다'); assert.equal(got.some(([h]) => h === 'https://10.7.1.2'), true, '회차가 모르던 태그 — 채워지고 또 바뀌어도 회차는 가릴 재료가 없다');
  const next = plug('https://10.7.1.3'); now('d3', 'FFFF666'); got = []; age(HOUR); await verify(id).catch((e) => assert.match(e.message, /./)); assert.equal(got.some(([h]) => h === 'https://10.7.1.3'), false, '새 장비에 앞 장비로 보낸 값을 물었다'); assert.equal(st(id, ks[2])[0], 'sent'); assert.equal(next.acc.root, COMMON);
  B.servers.set('https://10.7.1.3', d3); d3.down = false; now('d3', 'CCCC333'); age(HOUR); await verify(id); assert.deepEqual(st(id, ks[2]), ['changed', ''], '앞 장비가 돌아오면 이어 간다');
  got = []; now('d3', 'FFFF666'); age(HOUR); await verify(id, { re: true }).catch((e) => assert.match(e.message, /./)); assert.equal(got.some(([h]) => h === 'https://10.7.1.3'), false, '재검증');
});

test('⑤ 회차를 만들 때 그 장비의 태그를 몰랐다(장비를 바꿔 끼우고 줄은 앞 태그 그대로) — 앞 기록의 태그를 회차에 싣지 않는다: 도중에 태그를 바로잡아도 어느 단계든 그 서버를 빼지 않고, 그 사이 다른 회차를 만들었어도 다음 회차는 바꾼 비밀번호로 시작한다', async () => {
  for (const when of ['점검 전', '실행 전', '저장 전', '재검증 전']) for (const also of [false, true]) {
    const why = `${when}${also ? ' · 다른 회차도 만들었다' : ''}`; await fresh(); add('d1'); await change(['d1'], '분기 1'); const b = plug(HOST); edit('d1', { password: COMMON }); tell('d1', T2); const key = 'idrac:d1';
    assert.deepEqual([I.provenTag(reg('d1')), unitIn(key), await keyOf('d1')], ['', T1.toLowerCase(), key], `${why} 전제`); const op = await open([key], '분기 2'); assert.equal(U.lightRow(row(op, key)).unit ?? '', '', why);
    const fix = async () => { edit('d1', { serviceTag: T2 }); assert.equal(I.provenTag(reg('d1')), T2.toLowerCase(), why); if (also) { beat(); const o = await open([await keyOf('d1')], '분기 9'); await R.closeOp(o); } };
    if (when === '점검 전') await fix(); await precheck(op); assert.deepEqual(pre(op, key), ['pending', ''], why); await plan(op); if (when === '실행 전') await fix(); if (when === '저장 전') midway = fix; await wave(op, { ackAttention: true }); assert.deepEqual([st(op, key), b.acc.root !== COMMON, reg('d1').password], [['changed', ''], true, b.acc.root], why);
    if (when === '재검증 전') { await fix(); age(HOUR); got = []; await verify(op, { re: true }); assert.deepEqual([st(op, key), got], [['changed', ''], [[HOST, b.acc.root]]], why); } await R.closeOp(op);
    const r = await line('d1'); assert.deepEqual([r.key, r.ledger?.phase, unitIn(key), (await policy('d1')).status], [key, 'verified', T2.toLowerCase(), 'ok'], why); assert.equal(await TG.learnUnits(), 0, `${why} — 한 번 적으면 다시 적을 것이 없다`); got = []; const next = await open([r.key], '분기 3'); await precheck(next); assert.deepEqual([pre(next, r.key), got], [['pending', ''], [[HOST, b.acc.root]]], why); await R.closeOp(next);
  }
});

test('⑤ ‘다른 서버’ 로 멈춘 회차에서 나가는 길을 글이 그대로 말한다 — 이 회차를 닫은 뒤 새 회차다(이 회차를 연 채로는 새 회차에 들지 못한다) · 태그를 되돌리라고 하지 않는다(태그만 바로잡은 줄은 여기로 오지 않는다)', async () => {
  const { reasonText } = await import('../src/pwrotate/classify.js'); const text = reasonText('other-server'); const key = 'idrac:d1'; assert.match(text, /iDRAC 이 알려 준 서비스 태그가 바뀌었거나\(다른 장비\)/); assert.match(text, /이 회차를 닫은 뒤 새 회차를 만드세요$/); assert.doesNotMatch(text, /되돌려|바로잡/);
  for (const stage of ['점검 전', '보내기 전', '보낸 뒤']) {
    await fresh(); const d1 = add('d1'); const id = await open([key]);
    const go = async () => { if (stage === '점검 전') { await precheck(id); return pre(id, key); } if (stage === '보내기 전') await wave(id, { ackAttention: true }); else await verify(id); return st(id, key); };
    if (stage !== '점검 전') { await precheck(id); await plan(id); } if (stage === '보낸 뒤') { d1.change = () => { d1.down = true; return 'lost'; }; await wave(id, { ackAttention: true }); assert.equal(st(id, key)[0], 'sent', stage); }
    const now = swap('d1', T2); age(HOUR); got = [];
    if (stage === '보내기 전') await assert.rejects(go(), (e) => e.code === 'no-exec' && e.message.includes(text), stage); else assert.deepEqual(await go(), [stage === '점검 전' ? 'unreachable' : 'sent', 'other-server'], stage);
    assert.deepEqual([got, now.acc.root], [[], COMMON], `${stage} — 그동안 아무것도 보내지 않는다`);
    const early = await open([await keyOf('d1')], '분기 2'); assert.deepEqual(st(early, 'idrac:d1~2'), ['excluded', 'in-other-op'], `${stage} — 이 회차를 연 채로는 새 회차에 들지 못한다`); await R.closeOp(early);
    await R.closeOp(id); const next = await open(['idrac:d1~2'], '분기 2'); await precheck(next); await plan(next); await wave(next, { ackAttention: true }); assert.deepEqual([st(next, 'idrac:d1~2'), now.acc.root !== COMMON, reg('d1').password], [['changed', ''], true, now.acc.root], `${stage} — 닫은 뒤의 새 회차`);
  }
});

test('⑤ 회차가 도는 동안 태그만 바로잡혔다(주기 스캔 · 사람 · 등록 파일 — 자산 번호와 오타) — 어느 단계든 그 서버를 빼지 않고 끝까지 가며, 바꾼 비밀번호를 등록부에 적는다: 비밀번호가 바뀐 바로 뒤 · 저장하기 전에 고쳐져도 같다', async () => {
  account(); const FIX = { 스캔: async () => { assert.equal(scanOf(T1, { pw: COMMON }).ok, true); }, 사람: async (id) => edit(id, { serviceTag: T1 }), '등록 파일': async (id) => { const x = await csv([file(id, { tag: T1, cred: '' })]); assert.deepEqual([x.rows[0].needConfirm, x.r.applied.idrac], [undefined, 1]); } };
  for (const [how, fix] of Object.entries(FIX)) for (const typed of [ASSET, TYPO]) for (const when of ['점검 전', '계획 전', '실행 전', '저장 전', '재검증 전']) {
    const why = `${how} · ${typed} · ${when}`; const id = how === '스캔' ? '10.7.1.1' : 'd1'; const key = `idrac:${id}`; await fresh(); const sv = add(id, { serviceTag: typed, said: T1 }); const op = await open([key]); const at = async (w) => { if (w === when) { await fix(id); assert.equal(reg(id).serviceTag, T1, `${why} 전제`); } };
    await at('점검 전'); await precheck(op); assert.deepEqual(pre(op, key), ['pending', ''], why); await at('계획 전'); await plan(op); await at('실행 전'); if (when === '저장 전') midway = () => at('저장 전'); await wave(op, { ackAttention: true });
    assert.deepEqual([st(op, key), sv.acc.root !== COMMON, reg(id).password === sv.acc.root, reg(id).pwBy, reg(id).serviceTag], [['changed', ''], true, true, 'rotate', ['재검증 전'].includes(when) ? typed : T1], why);
    assert.equal(await val(key, 'root') === sv.acc.root, true, `${why} · 원장`); await at('재검증 전'); age(HOUR); got = []; await verify(op, { re: true }); assert.deepEqual([st(op, key), got.length > 0], [['changed', ''], true], `${why} · 재검증`); const n = U.unsavedSummary(await U.unsavedOf(await O.opRow(op))); assert.equal(n.left, 0, `${why} · ${n.text}`); await R.closeOp(op); assert.equal((await policy(id)).status, 'ok', `${why} · 정책`);
  }
});

test('⑤ 단일 비밀번호 회차를 닫기 전에 한 대의 태그가 바로잡혔다 — 그 대역의 공용 비밀번호도 새 값이 된다(그 한 대를 ‘바뀌지 않은 서버’ 로 세면 대역 스캔이 옛 비밀번호를 계속 보낸다)', async () => {
  const NEW = 'Single#Range-2026x';
  for (const [what, tag, want] of [['고치지 않았다', '', NEW], ['한 대를 바로잡았다', T1, NEW]]) {
    await fresh(); const ips = [5, 6, 7].map((n) => `10.7.9.${n}`); for (const ip of ips) { const sv = plug(ip); B.servers.set(`https://${ip}`, sv); }
    const s = SR.saveScanRanges({ datacenterId: 'dc1', service: 'svc', ranges: '10.7.9.5-10.7.9.7', username: 'root', password: COMMON, agent: '' }); assert.equal(s.ok, true, s.reason); const rid = SR.listScanRanges()[0].id;
    const p = I.importServers(ips.map((ip, i) => ({ id: ip, name: `b${i}`, host: ip, username: 'root', password: COMMON, serviceTag: `SRV00010${i}`, vcenterId: 'vc1', datacenterId: 'dc1', scanRangeId: rid })), 'merge'); assert.equal(p.ok, true, p.reason); ips.forEach((ip, i) => tell(ip, i ? `CCCC33${i}` : T1));
    const id = (await O.createOp({ campaign: '단일', kind: 'idrac', method: 'single', singleScope: 'all', candidates: C, pilotCount: 50, accounts: {}, scope: {} }, { by: 'alice' })).id; await precheck(id); const x = await plan(id, { single: { values: { '*': NEW } } }); assert.equal(x.ok, true, JSON.stringify(x)); await wave(id, { ackAttention: true }); assert.deepEqual(ips.map((ip) => st(id, `idrac:${ip}`)[0]), ['changed', 'changed', 'changed'], what);
    if (tag) edit(ips[0], { serviceTag: tag }); const r = await CS.syncSharedForOp(id, { by: 'alice' }); assert.deepEqual([r.scanRanges, SR.getScanRangeRaw(rid).password === want], [{ updated: 1, stale: 0, failed: 0 }, true], what); await R.closeOp(id);
  }
});

/* ═══ ⑥ 저장 자리 ═══ */

test('⑥ 앞 장비의 새 값을 새 장비의 등록 줄에 적지 않는다 — 제 줄이든 같은 주소의 다른 줄이든 · 태그를 모르는 줄과 같은 태그의 줄 · 줄의 글자만 다른 줄에는 적는다', async () => {
  await fresh(); add('d1'); const id = await open(['idrac:d1']); const t = U.lightRow(row(id, 'idrac:d1')); assert.equal(t.unit, T1.toLowerCase(), '전제'); const NEW = 'New#Value-2026a';
  const put = async (list) => { for (const [d, tag, said = tag] of list) { edit(d, { password: COMMON, serviceTag: tag }); tell(d, said); } const [r] = await CS.syncStoredMany([{ row: t, account: 'root', value: NEW }]); return [r.updated, r.skipped.map((x) => x.code), list.map(([d]) => reg(d).password === NEW)]; };
  assert.deepEqual(await put([['d1', T2]]), [[], ['unit-changed'], [false]]); assert.deepEqual((await CS.storeView()(t, 'root')).map((p) => p.state), ['moved']); assert.equal(await CS.storeRefusal([t], { accountsOf: () => ['root'] }), null);
  for (const [tag, said] of [['', T1], [T1.toLowerCase(), T1], [T2, T1], [ASSET, T1], [T1, T2], [T2, '']]) assert.deepEqual(await put([['d1', tag, said]]), [['idrac'], [], [true]], `줄 ${tag || '빈칸'} · 장비 ${said || '모름'}`);
  assert.ok(I.importServers([{ id: 'n1', name: 'n1', host: HOST, username: 'root', password: COMMON, vcenterId: 'vc1', serviceTag: T2 }], 'merge').ok);
  assert.deepEqual(await put([['d1', T2], ['n1', T2]]), [[], ['same-bmc-unsure', 'unit-changed'], [false, false]], '제 줄이 새 장비의 것이 됐다 — 새 장비의 다른 줄도 같은 장비로 보지 않는다'); assert.deepEqual((await CS.storeView()(t, 'root')).map((p) => [p.state, p.loose === true]), [['moved', false], ['value', true]], '보기도 같다 — 다른 줄은 이 서버의 줄이라고 하지 않는다');
  assert.deepEqual(await put([['d1', T2], ['n1', T1]]), [['idrac'], ['unit-changed'], [false, true]], '앞 장비의 태그를 가진 다른 줄은 앞 장비의 것이다');
  assert.deepEqual(await put([['d1', T1], ['n1', T2]]), [['idrac'], ['same-bmc-unsure'], [true, false]]);
});

test('⑥ 같은 장비인지 몰라 두었던 줄이 뒤에 같은 장비로 밝혀졌다(태그를 바로잡았다) — ‘다른 서버면 그대로 두세요’ 가 ‘저장하지 못함’ 으로 바뀌고 재검증이 적는다. 적은 뒤에 사람이 되돌린 줄은 (둔 줄과 값이 같아도) 그렇게 말한다', async () => {
  await fresh(); const sv = add('d1'); for (const [line, tag] of [['n1', T2], ['d1b', T1]]) assert.ok(I.importServers([{ id: line, name: line, host: HOST, username: 'root', password: COMMON, vcenterId: 'vc1', serviceTag: tag }], 'merge').ok); const id = await open(['idrac:d1']); await precheck(id); await plan(id); await wave(id, { ackAttention: true });
  const look = async () => { U.forgetView(id); const u = (await O.opView(id)).unsaved; return [['d1', 'd1b', 'n1'].map((x) => +(reg(x).password === sv.acc.root)).join(''), ['again', 'edge', 'back', 'hand', 'unread', 'hold'].filter((k) => u[k]).map((k) => `${k} ${u[k]}`).join(' ')]; };
  assert.deepEqual(await look(), ['110', 'hold 1'], '전제'); edit('d1b', { serviceTag: T1, password: COMMON }); assert.deepEqual(await look(), ['100', 'back 1 hold 1'], '적은 줄을 되돌렸다'); edit('d1b', { serviceTag: T1, password: sv.acc.root });
  edit('n1', { serviceTag: T1, password: COMMON }); assert.deepEqual(await look(), ['110', 'again 1'], '둔 줄이 같은 장비로 밝혀졌다'); age(HOUR); await verify(id, { re: true }); assert.deepEqual(await look(), ['111', '']);
  edit('n1', { serviceTag: T1, password: COMMON }); assert.deepEqual(await look(), ['110', 'back 1'], '적은 뒤에 되돌린 것은 그렇게 말한다');
});

/* ═══ ⑦ 등록 파일 · 엣지 배포 · 표지 · 스캔 ═══ */

const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note,class,purposes,role';
/** 등록 파일 한 벌을 분석하고 적용한다. */
async function csv(lines, { corps = [{ id: 'vc1', name: 'KR-SEL' }], ...more } = {}) {
  const D = await RUN.defaultOnboardDeps(); const { ctx } = RUN.buildOnboardCtx({ D, corps, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...more }); const a = await RUN.analyzeUpload(Buffer.from([HDR, ...lines].join('\r\n')), { ctx }); assert.equal(a.ok, true, JSON.stringify(a).slice(0, 300));
  const r = quiet(() => RUN.applyOnboard(a.rows, { D, by: 'x', confirmed: new Set() })); return { rows: a.rows, r, codes: a.rows.map((x) => x.warnings.map((w) => w.code).filter((c) => /rotated|unit/.test(c))), texts: Object.fromEntries(a.rows.flatMap((x) => x.warnings.map((w) => [w.code, w.text]))) };
}
const file = (id, { tag = T1, cred = 'dc-idrac', via = 'central', host = HOST, on = '' } = {}) => `${id},KR-SEL,${host},${cred},${tag},,,,,${via},,${on},,,,`;
const account = () => { const r = KS.saveAccount({ name: 'dc-idrac', kind: 'idrac', corp: '', username: 'root', password: SHARED }, { by: 'own' }); assert.ok(r.ok || /이름/.test(r.reason), r.reason); };

test('⑦ 바꾼 장비의 줄에 다른 서비스 태그를 적은 행 — 바로잡은 것인지 장비를 바꾼 것인지 파일은 모른다: 바꾼 비밀번호를 지키고, 새 장비면 어디에 넣는지 말한다(확인은 묻지 않는다) · 그 자리(키볼트의 ‘전용 계정 넣기’)에 넣으면 그 뒤의 파일은 막지 않는다', async () => {
  for (const typed of [T1, ASSET, TYPO]) {
    await fresh(); account(); const old = add('d1', { serviceTag: typed, said: T1 }); await change(['d1']); const was = old.acc.root;
    for (const tag of [T2, '', T1, typed, T2.toLowerCase()]) { const on = reg('d1').enabled ? 'no' : 'yes'; const { codes, rows, r, texts } = await csv([file('d1', { tag, on })]); assert.deepEqual([codes, rows[0].needConfirm, r.applied.unconfirmed, r.applied.idracKept, reg('d1').password === was, reg('d1').pwBy], [[['idrac-rotated-kept']], undefined, undefined, 1, true, 'rotate'], `${typed} → ${tag || '빈칸'}`); assert.match(texts['idrac-rotated-kept'], /그대로 둡니다/); if (tag) assert.equal(reg('d1').serviceTag, tag, '태그는 파일대로 고친다'); }
    const x = await csv([file('d1', { tag: T2, cred: '' })]); assert.deepEqual([x.codes, x.rows[0].needConfirm, reg('d1').password === was, mark('d1')], [[[]], undefined, true, ['rotate', T2]], '계정 칸을 비운 행');
    plug(HOST, { root: SHARED }); edit('d1', { password: SHARED }); tell('d1', T2); assert.deepEqual([(await line('d1')).ledger, reg('d1').pwBy], [typed === T1 ? null : (await line('d1')).ledger, undefined], '키볼트의 ‘전용 계정 넣기’ 와 같은 저장'); assert.deepEqual((await csv([file('d1', { tag: T2, on: 'no' })])).codes, [[]]);
  }
});

test('⑦ 엣지로 옮기는 행 · 엣지에만 있는 장비의 행도 태그를 보지 않는다 — 옮기는 행은 바꾼 값이 이 포탈에만 있다고 말하고, 엣지의 행은 주소가 바뀔 때만 말한다', async () => {
  const edge = { corps: [{ id: 'vcE', name: 'KR-SEL' }], edgeOf: () => ({ agent: 'edge-1', online: true }), edgeIdracRotated: () => true };
  for (const tag of [T1, T2, '']) { await fresh({ vcE: 'edge-1' }); account(); add('d1', { vcenterId: 'vcE' }); I.updateServer('d1', { username: 'root', password: 'Rand#Edge-1' }, { pwBy: 'rotate' }); const x = await csv([file('d1', { tag, via: 'edge' })], edge); assert.deepEqual([x.codes, x.rows[0].needConfirm], [[['idrac-rotated-edge']], undefined], `태그 ${tag || '빈칸'} · ${JSON.stringify(x.rows[0].reason || '')}`); }
  for (const [what, had, o, want] of [['다른 태그', T1, { tag: T2 }, []], ['같은 태그', T1, { tag: T1.toLowerCase(), on: 'no' }, []], ['태그를 비웠다', T1, { tag: '' }, []], ['태그를 몰랐다', '', { tag: T2 }, []], ['주소를 옮겼다', T1, { tag: T1, host: 'https://10.7.1.2' }, ['idrac-edge-rotated-moved']], ['둘 다', T1, { tag: T2, host: 'https://10.7.1.2' }, ['idrac-edge-rotated-moved']]]) {
    await fresh({ vcE: 'edge-1' }); account(); assert.equal(DEPLOY.applyEdgeChanges({ upserts: [{ agent: 'edge-1', row: { name: 'e1', corp: 'vcE', idracHost: HOST, idracCred: 'dc-idrac', serviceTag: had, enabled: true } }] }, { by: 'own' }).ok, true);
    const x = await csv([file('e1', { via: 'edge', ...o })], edge); assert.deepEqual(x.codes, [want], `${what} · ${JSON.stringify(x.rows[0].reason || '')}`);
  }
});

test('⑦ 엣지가 중앙의 배포를 적용할 때 — 목록의 태그가 장비가 말한 것과 달라도(자산 번호 · 오타 · 다른 태그 · 빈칸) 바꾼 비밀번호를 공통 값으로 덮지 않는다', async () => {
  const EA = await import('../src/bmusage/onboard/edgeApply.js'); let n = 0; const go = (o = {}) => { n += 1; const L0 = console.log; console.log = () => {}; return EA.applyEdgeDeployment([{ name: 's1', corp: 'vc1', serviceTag: T1, idracHost: HOST, idracCred: 'dc-idrac', osHost: '', enabled: null, cls: '', apps: [], role: '', mounts: [], note: '', bindOk: true, ...o }], { sig: `unit-${n}`, corps: [{ id: 'vc1', name: 'KR-SEL' }], myCorps: ['vc1'], currentTargets: async () => ({ targets: [], skipped: [] }) }).finally(() => { console.log = L0; }); };
  const RND = 'Rand#Edge-2'; const id = '10.7.1.1';
  for (const tag of [T1, ASSET, TYPO, T2, '']) {
    await fresh(); account(); add(id, { password: SHARED }); I.updateServer(id, { password: RND }, { pwBy: 'rotate' }); let on = true;
    for (const again of [1, 2]) { on = !on; const r = await go({ serviceTag: tag, enabled: on }); assert.deepEqual([r.ok, r.applied, r.idracKept, reg(id).password, reg(id).pwBy, reg(id).enabled], [true, 1, 1, RND, 'rotate', on], `목록의 태그 ${tag || '빈칸'} · ${again}번째 · ${JSON.stringify(r)}`); }
  }
});

test('⑦ 자산 번호를 적은 등록을 회차로 바꾼 뒤 파일로 태그를 정리했다 — 확인을 묻지 않고, 다음 회차가 지금 비밀번호 하나로 점검을 마친다(앞 비밀번호를 찾느라 거부를 쌓지 않는다)', async () => {
  await fresh(); account(); const svs = [1, 2, 3].map((n) => add(`d${n}`, { host: `https://10.7.3.${n}`, serviceTag: `SRV00020${n}`, said: `CCCC33${n}` })); const ids = ['d1', 'd2', 'd3']; await change(ids); const x = await csv(ids.map((d, i) => file(d, { host: `https://10.7.3.${i + 1}`, tag: `CCCC33${i + 1}`, cred: '' })));
  assert.deepEqual([x.rows.map((r) => r.needConfirm), x.r.applied.idrac, x.codes.flat()], [[undefined, undefined, undefined], 3, []]); assert.deepEqual(ids.map((d, i) => [reg(d).password === svs[i].acc.root, ...mark(d)]), [1, 2, 3].map((n) => [true, 'rotate', `CCCC33${n}`])); assert.equal(await TG.learnUnits(), 3, '이제 태그를 배운다');
  got = []; const id = await open(await Promise.all(ids.map(keyOf)), '분기 2'); await precheck(id); assert.deepEqual([ids.map((d) => pre(id, `idrac:${d}`)), got.length], [[['pending', ''], ['pending', ''], ['pending', '']], 3]); await R.closeOp(id);
});

test('⑦ ‘일괄 변경으로 바꾼 값’ 표지는 태그를 보지 않는다 — 태그가 바뀌어도 남고 앞 태그를 따로 적지 않는다 · 값 · 주소 · 계정이 바뀌면 떨어진다 · 원장으로 채울 때도 값만 본다', async () => {
  const E = { host: HOST, username: 'root', pwBy: 'rotate', serviceTag: T1 }; for (const [want, keep] of [[{}, true], [{ serviceTag: T2 }, true], [{ host: HOST, username: 'root', serviceTag: T2 }, true], [{ username: 'admin' }, false], [{ host: 'https://10.7.1.2' }, false]]) assert.equal(I.keepsRotatedPassword(E, want), keep, JSON.stringify(want));
  for (const [what, body, by] of [['태그', { serviceTag: T2 }, 'rotate'], ['태그를 비웠다', { serviceTag: '' }, 'rotate'], ['다른 칸', { enabled: false }, 'rotate'], ['같은 값을 다시 넣었다', { password: 'Rand#Unit-1' }, 'rotate'], ['본문이 말한 표지', { pwBy: '', pwTag: T2 }, 'rotate'], ['다른 값', { password: SHARED }, undefined], ['주소', { host: 'https://10.7.1.2' }, undefined], ['계정', { username: 'admin' }, undefined]]) {
    await fresh(); add('d1'); I.updateServer('d1', { password: 'Rand#Unit-1' }, { pwBy: 'rotate' }); const r = I.updateServer('d1', { username: 'root', ...body }); assert.equal(r.ok, true, `${what} · ${r.reason}`); assert.deepEqual([reg('d1').pwBy, 'pwTag' in reg('d1')], [by, false], what);
  }
  await fresh(); const sv = add('d1'); await change(['d1']); const was = sv.acc.root; const bare = (tag, said) => { I.removeServersBatch(['d1']); add('d1', { serviceTag: tag, password: was, said }); };
  for (const [tag, said] of [[T2, T2], [T2, T1], [T1, T1], ['', T1], [T2, null]]) { bare(tag, said); assert.deepEqual([await LK.fillRotateMarks(), reg('d1').pwBy], [1, 'rotate'], `줄 ${tag || '빈칸'} · 장비 ${said || '모름'}`); }
  edit('d1', { host: 'https://10.7.1.2', password: was }); assert.equal(reg('d1').pwBy, undefined, '전제 — 주소를 고치면 떨어진다'); assert.deepEqual([await LK.fillRotateMarks(), reg('d1').pwBy], [1, 'rotate'], '장비를 옮기며 바꾼 비밀번호를 다시 넣은 줄');
});

test('⑦ 대역 스캔은 태그가 달라져도 바꾼 비밀번호를 지킨다 · 주기 스캔은 일괄 변경이 바꾼 장비에 대역 비밀번호를 보내지 않는다(저장된 값이 거부된 것이 확인돼도 — 새 장비의 값은 키볼트에서 넣는다)', async () => {
  const RND = 'Rand#Admin-1'; const cur = (id) => { const d = reg(id); return [d.username, d.password, d.pwBy, d.serviceTag]; };
  for (const next of [T1, '', T2]) { await fresh(); assert.ok(scanOf(T1, { ip: '10.7.1.9' }).ok); assert.equal(I.updateServer('10.7.1.9', { username: 'admin', password: RND }, { pwBy: 'rotate' }).ok, true); assert.ok(scanOf(next, { ip: '10.7.1.9' }).ok); assert.deepEqual(cur('10.7.1.9'), ['admin', RND, 'rotate', next], `스캔이 만든 줄 · 태그 ${next || '모름'}`); }
  const { makeScanAuthPolicy } = await import('../src/idrac/scanAuth.js'); const { noteIdracAuthStop } = await import('../src/idrac/poller.js'); const skip = () => makeScanAuthPolicy({ rangeId: 'unit-r1', username: 'root', password: SHARED, periodic: true }).skip('10.7.1.1');
  for (const tag of [T1, T2]) { await fresh(); add('d1'); I.updateServer('d1', { password: 'Rand#Stop-1' }, { pwBy: 'rotate' }); edit('d1', { serviceTag: tag }); assert.equal(skip(), 'own-password', '거부된 적이 없다'); quiet(() => noteIdracAuthStop(reg('d1'), '시험')); assert.equal(skip(), 'own-password', `저장된 값이 거부됐다 · 태그 ${tag}`); }
});

/* ═══ ⑧ 판정(순수) ═══ */

test('⑧ 태그 판정 — 둘 다 알고 다를 때만 다른 장비다 · 두 기록이 같은 서버라는 판정에도 듣는다 · 장비가 말한 태그는 줄과 장비가 같은 말을 하고 글자 수가 Dell(7) · HPE(10)의 것일 때만', async () => {
  const { otherUnit, unitTag } = await import('../src/bmusage/commonTag.js'); const { seatOfReg } = await import('../src/pwrotate/seats.js'); const { isPeer, sameServer } = await import('../src/pwrotate/records.js');
  assert.deepEqual(['ABC1234', ' abc1234 ', '867959-B21', '0123456789', 'Default string', 'ABCDEFG', 'AB12', null, undefined, `A1${'x'.repeat(31)}`].map(unitTag), ['abc1234', 'abc1234', '', '', '', '', '', '', '', '']);
  for (const [a, b, off] of [[T1, T2, true], [T1, T1.toLowerCase(), false], [T1, '', false], ['', T2, false], [T1, 'N/A', false], [T1, '867959-B21', false]]) assert.deepEqual([otherUnit(a, b), otherUnit(b, a)], [off, off], `${a} · ${b}`);
  const at = (tag, o = {}) => ({ ...seatOfReg('idrac:x', { host: HOST, tag }), corp: 'vc1', place: 'local', name: 'srv1', ...o }); for (const [a, b, same] of [[T1, T2, false], [T1, '', true], [T1, T1, true]]) assert.deepEqual([sameServer(at(a), at(b)), isPeer(at(a), at(b))], [same, same], `${a} · ${b}`);
  assert.deepEqual(seatOfReg('bm:x', { host: '10.1.1.1', port: 22, family: 'linux', tag: T1 }).vmUuid, undefined, '물리 서버의 등록 줄에는 태그가 없다');
  for (const [mine, said, want] of [[T1, T1, 'aaaa111'], [` ${T1} `, 'aaaa111', 'aaaa111'], ['CZJ1234567', 'CZJ1234567', 'czj1234567'], [T1, T2, ''], [T1, '', ''], ['', T1, ''], [T1, null, ''], [ASSET, ASSET, ''], ['CN7016360Q01', 'CN7016360Q01', ''], ['867959-B21', '867959-B21', ''], ['Default string', 'Default string', '']]) { INV.removeInventory('p1'); if (said !== null) tell('p1', said); assert.equal(I.provenTag({ id: 'p1', serviceTag: mine }), want, `줄 ${mine} · 장비 ${said}`); }
  INV.removeInventory('p1'); assert.deepEqual([I.provenTag(null), I.provenTag({}), I.provenTag({ id: 'p1' })], ['', '', '']); INV.setInventory('p1', { system: null }); assert.equal(I.provenTag({ id: 'p1', serviceTag: T1 }), ''); INV.removeInventory('p1');
});
