import './_isolateConfig.js';
/**
 * pwrotateMut6M23141.test.js — v3.141 6차 변이 검증에서 살아남은 갈래를 잡는 시험(담당 엣지 규칙 — `targets.sameEdgeOf` · `execNow` · `seatOfLine` · `guestDuty`, 저장하지 못한 서버의 담당, 옛 판본 엣지의 묶음).
 *   ① 적힌 엣지 이름을 믿어도 되는가 — 지금 맡은 것이 보이지 않는 이름 · 확인되지 않은 담당 · 한 함수에 여러 줄을 물을 때  ② 등록 줄을 다시 적은 서버  ③ 기록이 여럿인 번호
 *   ④ 엣지로 보내는 게스트 설정(이름의 대소문자 · 이미 새 값 · 등록부를 못 읽음 · 담당을 아직 모름 · 옛 비밀번호의 확인 후보)  ⑤ 저장하지 못한 서버의 지금 담당  ⑥ 공통 계정을 나누는 회차의 묶음
 * 엣지마다 다른 망을 본다(같은 주소 · 다른 서버). 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwmut6m2', { source: 'live' });
const { E, O, R, V, X, db, C, HOUR, reset, val, plan, age } = B;
const T = await import('../src/pwrotate/targets.js');
const U = await import('../src/pwrotate/unsaved.js');
const CS = await import('../src/pwrotate/credsync.js');
const Reg = await import('../src/bmstor/registry.js');
const Idr = await import('../src/idrac/registry.js');
const INV = await import('../src/central/inventory.js');
const G = await import('../src/gpu/settings.js');
const AG = await import('../src/central/agentGpuGuestConfig.js');
const DC = await import('../src/datacenter/store.js');
const Tok = await import('../src/central/agentTokens.js');
const ACCT = await import('../src/ossec/acctGate.js');
const { store } = await import('../src/store.js');
const emptySnap = store.snapshot; const clockNow = Date.now; let skew = 0;
after(() => { Date.now = clockNow; X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const VCS = path.join(B.tmp, 'vcenters.json');
/** 법인(vCenter)과 그 담당 — { 법인: 엣지 이름 | 'local' }. 확인된 담당이다. */
const corps = (map) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, who], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, ...(who === 'local' ? { collectMode: 'direct' } : { collectMode: 'site', managedBy: 'corp', remoteAgent: who, corpAgent: who }) })) }));
const noInv = () => { for (const { vcenterId } of INV.listInventory()) INV.dropInventory(vcenterId); };
/** 담당을 **등록값**과 **올린 자료**로 정하는 법인 — { 법인: [등록값, 자료를 올린 엣지('' = 저장본에 없음)] }. 둘이 다르면 어긋난 법인이고, 둘 다 없으면 담당을 모른다. */
const declared = (map) => {
  fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, [who]], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, collectMode: 'site', ...(who ? { remoteAgent: who } : {}) })) })); noInv();
  for (const [id, [, by]] of Object.entries(map)) if (by) INV.setInventory(id, { vcenter: { id, status: 'connected' }, vms: [], hosts: [], datastores: [] }, by, clockNow(), { verified: true });
};
/** 등록값 없이 자료를 올린 엣지로만 담당을 아는 법인 — { 법인: 올린 엣지('' = 저장본에 없음) }. */
const pushed = (map) => declared(Object.fromEntries(Object.entries(map).map(([id, by]) => [id, ['', by]])));
/** 법인 묶음 — { 묶음: [vCenter …] }. */
const groups = (map) => { DC.resetDatacenters(); for (const [id, vcs] of Object.entries(map)) { assert.equal(DC.addDatacenter({ id, name: id }).ok, true); for (const vc of vcs) assert.equal(DC.setVcenterDatacenter(vc, id).ok, true); } };

const net = new Map();   // 실행하는 곳('중앙' · 엣지 이름) → 그 망(주소 → 가짜 서버)
const ipOf = (i) => `10.0.0.${i + 1}`;
const site = (n = 4) => new Map(Array.from({ length: n }, (_, i) => [ipOf(i), { acc: { root: C[0] }, log: [] }]));
const bm = (i, o = {}) => { const host = o.host || ipOf(i); const name = o.name || `srv-${i}`; const r = Reg.saveBmServer({ name, host, os: 'linux', port: 22, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vcA', agent: 'e1', ...o }); if (!r.ok) throw new Error(r.reason); return Reg.listBmServers().find((b) => b.host === host && b.name === name && b.agent === (o.agent ?? 'e1')); };
const lineOf = (id) => Reg.listBmServers().find((b) => b.id === id);
const edit = (id, o) => { const r = Reg.saveBmServer({ ...lineOf(id), addrOnly: true, ...o }); if (!r.ok) throw new Error(r.reason); };
const drop = (id) => { const r = Reg.removeBmServer(id); if (r?.ok === false) throw new Error(r.reason); };

/** 처음으로 — 법인 A = e1 · B = e2(다른 회사) · C = e3. 세 망은 같은 주소의 다른 서버들이다. */
async function fresh(settings = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  for (const d of Idr.loadRegistry()) Idr.removeServer(d.id);
  for (const t of Tok.listAgentTokens()) Tok.revokeAgentToken(t.agent);
  await reset({ batchSize: 1, perAccountTries: 2, ...settings }); R._setExecNowForTest(); skew = 0; Date.now = () => clockNow() + skew;
  DC.resetDatacenters(); noInv(); corps({ vcA: 'e1', vcB: 'e2', vcC: 'e3' }); net.clear(); for (const w of ['중앙', 'e1', 'e2', 'e3']) net.set(w, site());
  store.snapshot = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date(clockNow()).toISOString(), hosts: [], vms: [], vcenters: ['vcA', 'vcB', 'vcC'].map((id) => ({ id, status: 'connected', instanceUuid: `U-${id}` })) };
}
const ACC = { pilotCount: 50, accounts: { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] } };
const make = async (name, o = {}) => (await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: C, scope: {}, ...ACC, ...o }, { by: 'alice' })).id;
const wear = (where) => { B.servers.clear(); for (const [ip, sv] of net.get(where) || []) B.servers.set(ip, sv); };

/** 실행이 끝날 때까지 엣지들이 자기 망에서 돈다 — 돌려준 것 = 어느 엣지가 몇 대를 돌았는가. during(몇 번째) = 그 묶음을 돌고 회신하기 전에 할 일 · claim = 인출에 싣는 표지 */
async function drive(p, { during = () => {}, said = () => ({}), claim = {}, turns = 20_000 } = {}) {
  wear('중앙'); const r = await p; let over = false; r.done.then(() => { over = true; }, () => { over = true; }); const went = [];
  for (let i = 0; i < turns && !over; i += 1) {
    const j = E._peekForTest().find((x) => x.status === 'queued'); if (!j) { await new Promise((ok) => { setTimeout(ok, 1); }); continue; }
    const [job] = E.takeEdgeJobs(j.agent, { startAck: true, tls: true, enc: true, demo: false, split: true, ...claim }); if (!job || !E.startEdgeJob(job.id, j.agent).go) continue;
    const targets = job.args.targets.map((t) => ({ ...t, ...(job.secretArgs?.targets?.[t.key] || {}) })); wear(j.agent);
    const results = await X.runBatch({ mode: job.kind, targets }, { concurrency: 4 }); wear('중앙'); during(went.length); went.push(`${j.agent}:${targets.length}`);
    E.completeEdgeJob(job.id, j.agent, { ok: true, results, ...said(j.agent, job) });
  }
  if (!over) throw new Error('실행이 끝나지 않습니다(시험)');
  await r.done; return went;
}
const tally = (id, col = 'state') => Object.fromEntries(db.all(`SELECT COALESCE(${col}, '-') AS k, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY 1`, id).map((r) => [r.k, r.n]));
const start = (id) => R.startWave(id, { by: 'alice', ackAttention: true });
/** 점검을 지나 새 값까지 만든 회차. */
const ready = async (name, o, d, secrets) => { const id = await make(name, o); await drive(R.startPrecheck(id), d); await plan(id, secrets); return id; };
/** 회차의 대상들을 지금 물으면 어디인가 — 회차에 적힌 줄 그대로, **한 함수에** 차례로 묻는다. */
const askRows = async (id, order = null, mode = '') => { const op = await O.opRow(id); const rows = db.all('SELECT * FROM op_targets WHERE op_id = ? ORDER BY seq', id); const at = await T.execNow(op.kind, op.cfg.edges, op.created_at); const out = []; for (const i of order || rows.keys()) { const x = at(rows[i], mode); out[i] = x && (x.reason || x.exec); } return out; };
const ask = async (id, mode = '') => (await askRows(id, null, mode))[0];
/** 회차를 만들고(before 의 담당 · row 의 줄) 줄의 엣지를 to 로 고친 뒤(그대로 둘 때는 null) now 의 담당에서 묻는다. */
const at = async (now, { line = {}, to = null, before = () => {}, row = {}, mode = '' } = {}) => { await fresh(); before(); const b = bm(0, row); const id = await make('줄을 고침'); if (to != null) edit(b.id, { agent: to, ...line }); skew += 1_000; now(b); return ask(id, mode); };

/* ═══ ① 적힌 엣지 이름을 믿어도 되는가 ═══ */

test('① 고른 엣지가 맡던 법인이 지금은 보이지 않아도(등록을 지움 · 중앙이 저장본을 잃음) 회차를 만들 때 다른 회사의 엣지였으면 보내지 않는다', async () => {
  assert.equal(await at(() => corps({ vcA: 'e1', vcC: 'e3' }), { to: 'e2' }), 'exec-moved', '그 회사의 법인을 등록에서 지웠다');
  assert.equal(await at(noInv, { to: 'e2', before: () => pushed({ vcA: 'e1', vcB: 'e2' }) }), 'exec-moved', '중앙이 저장본을 잃었다');
});

test('① 줄을 고친 서버의 새 엣지가 이 회사의 것인가 — 고유 번호를 모르는 법인은 번호로 알고, 모르는 것끼리는 같다고 보지 않으며, 담당이 아닌 엣지를 적었던 줄은 이 서버의 법인으로 본다', async () => {
  const two = { before: () => corps({ vcA: 'e1', vcD: 'e1', vcB: 'e2', vcC: 'e3' }), row: { vcenterId: '' }, to: 'e9' };   // 앞 엣지가 두 법인을 맡아 이 서버의 법인을 모른다 · vcD 의 고유 번호는 모른다(스냅샷에 없다)
  assert.equal(await at(() => corps({ vcA: 'e1', vcD: 'e9', vcB: 'e2', vcC: 'e3' }), two), 'edge:e9', '앞 엣지가 맡던 법인 하나를 새 엣지에 넘겼다');
  assert.equal(await at(() => { corps({ vcA: 'e1', vcD: 'e1', vcB: 'e2', vcN: 'e9' }); }, two), 'exec-moved', '고유 번호를 모르는 두 법인은 같은 법인이 아니다');
  // 담당이 아닌 엣지(아무 법인도 맡지 않는 이름)를 적었던 줄 — 앞 엣지로는 알 수 없고 이 서버의 법인으로 안다
  const side = { row: { agent: 'e7' }, to: 'e3' }; const kr = () => groups({ kr: ['vcA', 'vcC'], pl: ['vcB'] });
  assert.deepEqual([await at(() => {}, { ...side, before: kr }), await at(() => {}, { ...side, to: 'e2', before: kr })], ['edge:e3', 'exec-moved']);
  // 새 엣지의 토큰을 회차 뒤에 발급했다 — 아무 법인도 맡은 적 없는 이름이라 넘어간 것이 아니다(엣지를 새로 설치하고 줄을 고치는 보통의 차례)
  assert.equal(await at(() => Tok.issueAgentToken('e9'), { to: 'e9' }), 'edge:e9');
});

test('① 이 법인의 담당으로 적혔지만 확인되지 않은 엣지가 다른 회사의 법인도 맡으면 보내지 않는다 — 확인된 담당일 때만 다른 법인을 함께 맡아도 된다', async () => {
  const before = () => declared({ vcA: ['e1', 'e1'], vcB: ['e2', 'e2'] });
  assert.equal(await at(() => declared({ vcA: ['e9', 'e1'], vcB: ['e9', 'e9'] }), { to: 'e9', before }), 'exec-moved', '이 법인의 자료는 아직 앞 엣지가 올린다');
  assert.equal(await at(() => declared({ vcA: ['e9', 'e9'], vcB: ['e9', 'e9'] }), { to: 'e9', before }), 'edge:e9', '확인된 담당이다');
  assert.equal(await at(() => declared({ vcA: ['e9', 'e1'], vcB: ['e2', 'e2'] }), { to: 'e9', before }), 'edge:e9', '다른 법인을 맡지 않으면 막을 까닭이 없다');
  // 줄을 고치지 않은 곁 엣지 — 이 서버의 법인을 맡게 됐는데 아직 확인되지 않았을 뿐, 다른 법인으로 넘어간 것이 아니다
  assert.equal(await at(() => declared({ vcA: ['e5', 'e1'], vcB: ['e2', 'e2'] }), { before, row: { agent: 'e5' } }), 'edge:e5');
});

test('① 담당을 모르게 된 법인이 있어도 막지 않는 것 — 이 서버의 법인 · 이 엣지가 그때 맡던 법인 · 엣지를 적지 않은 줄 · 등록값과 자료가 어긋난 다른 법인', async () => {
  const before = () => pushed({ vcA: 'e1', vcD: 'e1', vcB: 'e2' });
  assert.equal(await at(() => pushed({ vcA: '', vcD: '', vcB: 'e2' }), { before }), 'edge:e1', '그때 이 엣지가 맡던 두 법인을 모르게 됐다');
  assert.equal(await at(() => pushed({ vcA: '', vcD: 'e1', vcB: 'e2' }), { before, row: { agent: 'e7' } }), 'edge:e7', '담당이 아닌 엣지를 적은 줄 — 모르게 된 것이 이 서버의 법인뿐이다');
  assert.equal(await at(noInv, { before, row: { agent: '' } }), 'local', '중앙이 붙는 서버는 엣지의 담당과 상관없다');
  assert.equal(await at(noInv, { before }), 'edge:e1', '모두 모르게 됐다 — 토큰이 그대로면 그 기계다'); assert.equal(await at(() => { noInv(); Tok.issueAgentToken('e1'); }, { before }), 'exec-unverified', '토큰까지 새것이면 다시 올릴 때까지 모른다');
  assert.equal(await at(() => declared({ vcA: ['e9', 'e9'], vcB: ['e2', 'e3'] }), { before: () => declared({ vcA: ['e1', 'e1'], vcB: ['e2', 'e2'] }) }), 'edge:e1', '어긋난 법인은 두 이름을 다 알고 있다 — 이 이름이 아니다');
});

test('① 한 회차의 여러 서버를 한 번에 물어도 서버마다 답이 다르다 — 앞 서버의 답을 뒤 서버에 쓰지 않는다(묻는 차례와 상관없이)', async () => {
  const both = async (id, want) => { assert.deepEqual([await askRows(id, [0, 1]), await askRows(id, [1, 0])], [want, want]); };
  // 처음부터 그 엣지를 적은 줄과, 잘못 고쳐 그 엣지가 된 줄
  await fresh(); bm(0, { agent: 'e2' }); let b = bm(1); let id = await make('처음부터 · 고쳐서'); edit(b.id, { agent: 'e2' }); await both(id, ['edge:e2', 'exec-moved']);
  // 회차가 법인을 모르던 두 서버 — 지금 줄에 적힌 법인이 다르다
  await fresh(); const map = { vcA: 'e1', vcD: 'e1', vcC: 'e3' }; corps({ ...map, vcB: 'e2' }); const list = [bm(0, { vcenterId: '' }), bm(1, { vcenterId: '' })]; id = await make('줄에 적힌 법인'); edit(list[0].id, { agent: 'e9', vcenterId: 'vcB' }); edit(list[1].id, { agent: 'e9' }); corps({ ...map, vcB: 'e9' }); await both(id, ['edge:e9', 'exec-moved']);
  // 회차가 아는 법인이 다른 두 서버 — 그 뒤에 두 줄의 법인 칸을 비웠다
  await fresh(); corps({ vcA: 'e1', vcC: 'e1', vcB: 'e2' }); b = [bm(0), bm(1, { vcenterId: 'vcC' })]; id = await make('회차가 아는 법인'); for (const x of b) edit(x.id, { vcenterId: '' }); corps({ vcA: 'e9', vcC: 'e1', vcB: 'e1' }); await both(id, ['edge:e1', 'edge:e1']);
  skew += 1_000; Tok.issueAgentToken('e1'); await both(id, ['exec-moved', 'exec-unverified']); INV.setInventory('vcC', { vcenter: { id: 'vcC', status: 'connected' }, vms: [], hosts: [], datastores: [] }, 'e1', clockNow(), { verified: true }); await both(id, ['exec-moved', 'edge:e1']);   // 토큰을 새로 받았다 — 넘긴 법인의 서버는 모르고, 새 토큰으로 자료를 올린 법인의 서버는 그 엣지다
});

test('① 바꾼 뒤 그 엣지가 다른 회사로 옮겨 가고 줄의 법인까지 그 회사로 고쳤다 — 회차가 아는 법인이 먼저다: 재검증이 앞 서버의 새 비밀번호를 그 회사의 같은 주소로 보내지 않는다', async () => {
  await fresh(); const b = bm(0); const id = await ready('엣지가 옮겨 감'); edit(b.id, { agent: 'e9' }); corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); net.set('e9', net.get('e1'));
  assert.deepEqual([await drive(start(id)), tally(id), db.get('SELECT exec FROM op_targets WHERE op_id = ?', id).exec], [['e9:1'], { changed: 1 }, 'edge:e9'], '전제 — 새 담당에서 바꿨다');
  corps({ vcA: 'e1', vcB: 'e9', vcC: 'e3' }); net.set('e9', net.get('e2')); edit(b.id, { vcenterId: 'vcB' }); assert.equal(await ask(id, 're'), 'exec-moved');
  assert.deepEqual([await drive(R.startVerify(id, { re: true })), net.get('e2').get(ipOf(0)).log, tally(id)], [[], [], { changed: 1 }]);
});

/* ═══ ② 등록 줄을 다시 적은 서버 ═══ */

test('② 지웠다 다시 등록한 서버 — 포트를 바꿔 쓰는 서버는 그 포트까지 같은 줄 · 한 주소에 줄이 둘이면 적은 차례와 상관없이 실행하던 곳의 줄 · Windows 는 추가 대상으로 옮겨도 같은 서버', async () => {
  const after3 = async (row, act) => { await fresh(); const b = bm(0, row); const id = await make('다시 등록'); drop(b.id); await act(); return [await ask(id), await ask(id, 're'), await ask(id, 'settle')]; };
  assert.deepEqual(await after3({ port: 2222 }, () => bm(0, { port: 2222 })), ['edge:e1', 'edge:e1', 'edge:e1']);
  assert.deepEqual(await after3({ port: 2222 }, () => bm(0)), ['reg-gone', 'reg-gone', 'edge:e1'], '22 번으로는 이 회차의 서버에 닿는다고 말할 수 없다');
  for (const order of [['e1', ''], ['', 'e1']]) assert.deepEqual(await after3({}, () => { for (const agent of order) bm(0, { agent }); }), ['edge:e1', 'edge:e1', 'edge:e1'], order.join('→'));
  const extra = (kind) => () => V.addExtra([{ corp: 'vcA', kind, name: 'win-0', host: ipOf(0), agent: 'e1' }]);
  assert.deepEqual(await after3({ os: 'windows', name: 'win-0' }, extra('bm-windows')), ['edge:e1', 'edge:e1', 'edge:e1']); assert.deepEqual(await after3({ os: 'windows', name: 'win-0' }, extra('bm-linux')), ['reg-gone', 'reg-gone', 'edge:e1'], '통로가 다르다');
});

test('② 등록을 지운 서버 — 재검증에서 거부돼 ‘확인 필요’ 가 된 것은 사람이 ‘검증’ 을 눌러도 옛 주소로 보내지 않는다(보낸 값의 결과를 확정하는 검증이 아니다) · 이름이 다른 줄로 다시 등록한 서버의 재검증은 끝까지 간다', async () => {
  await fresh(); let b = bm(0); let id = await ready('거부된 뒤 지움'); await drive(start(id)); const sv = net.get('e1').get(ipOf(0)); sv.acc.root = C[3]; age(HOUR); await drive(R.startVerify(id, { re: true })); assert.deepEqual(tally(id), { check: 1 }, '전제 — 서버에서 비밀번호를 바꿨다');
  age(HOUR); drop(b.id); sv.log.length = 0; assert.deepEqual([await drive(R.startVerify(id)), sv.log, tally(id)], [[], [], { check: 1 }]);
  await fresh(); b = bm(0); id = await ready('다시 등록'); await drive(start(id)); assert.deepEqual(tally(id), { changed: 1 }, '전제'); drop(b.id); bm(0, { name: 'new-0' }); age(HOUR); assert.deepEqual([await drive(R.startVerify(id, { re: true })), tally(id)], [['e1:1'], { changed: 1 }]); assert.match(await memo(id, `bm:${b.id}`), /재검증 통과/);
});

/* ═══ ③ 기록이 여럿인 번호 ═══ */

test('③ 법인을 적지 않은 줄의 엣지를 옮기며 기록이 갈렸던 번호 — 뒤늦게 한 회사로 묶으면 가장 최근의 기록을 잇고, 짐작한 자리 그대로의 기록이 있으면 오래됐어도 그것이다 · 주소가 다른 기록은 보지 않는다', async () => {
  const map = { vcA: 'e1', vcB: 'e2', vcC: 'e3', vcD: 'e4' }; const kr = () => groups({ kr: ['vcA', 'vcC', 'vcD'], pl: ['vcB'] });
  /** 줄을 차례로 고치며 회차를 하나씩 만든다 — 회차마다 받은 기록 번호의 뒤 글자(번호 그대로면 ''). */
  const walk = async (steps) => { await fresh(); corps(map); for (const w of ['e4']) net.set(w, site()); const b = bm(0, { vcenterId: '', ...steps[0] }); const out = []; for (const o of steps) { if (typeof o === 'function') { o(); continue; } edit(b.id, o); skew += 60_000; const id = await make(`회차 ${out.length}`); out.push(db.get('SELECT key FROM op_targets WHERE op_id = ?', id).key.slice(`bm:${b.id}`.length)); await R.closeOp(id, { cancel: true }); } return out; };
  assert.deepEqual(await walk([{ agent: 'e1' }, { agent: 'e4' }, kr, { agent: 'e3' }]), ['', '~2', '~2'], '가장 최근에 쓴 기록');
  assert.deepEqual(await walk([{ agent: 'e3' }, { agent: 'e1' }, kr, { agent: 'e3' }]), ['', '~2', ''], '앞 엣지로 되돌렸다 — 그 자리의 기록이 그대로 있다');
  assert.deepEqual(await walk([kr, { agent: 'e4', host: ipOf(1) }, { agent: 'e1', vcenterId: 'vcA', host: ipOf(2) }, { agent: 'e3', vcenterId: '', host: ipOf(1) }]), ['', '~2', ''], '주소를 되돌리며 엣지도 갈았다 — 그 사이의 기록은 다른 주소의 것이다');
});

test('③ 지운 법인 묶음의 번호만 남은 vCenter 들은 한 회사가 아니다 — 앞 서버의 기록(원장의 비밀번호)을 잇지 않고, 고친 엣지도 이 회사의 것으로 보지 않는다', async () => {
  const left = (known) => { DC.resetDatacenters(); fs.writeFileSync(path.join(B.tmp, 'datacenters.json'), JSON.stringify({ datacenters: known ? [{ id: 'kr', name: 'kr' }] : [], assign: { vcA: 'kr', vcC: 'kr' }, deleted: [], order: [] })); };
  const keep = async (known) => { await fresh(); left(known); const b = bm(0, { vcenterId: '' }); assert.equal((await R.closeOp(await make('앞 회차'), { cancel: true })).ok, true); const old = await make('열린 회차'); edit(b.id, { agent: 'e3' }); const said = await ask(old); assert.equal((await R.closeOp(old, { cancel: true })).ok, true); const id = await make('뒤 회차'); return [db.get('SELECT key FROM op_targets WHERE op_id = ?', id).key.slice(`bm:${b.id}`.length), said]; };
  assert.deepEqual([await keep(true), await keep(false)], [['', 'edge:e3'], ['~2', 'other-server']]);
});

/* ═══ ④ 엣지로 보내는 게스트 설정 ═══ */

const VM = 'vm:vcA:vm-1'; const COPIES = path.join(B.tmp, 'central-agent-gpu-guest.json');
/** 켜진 Linux VM 들 — [vCenter, 번호, 주소, 고유 번호(주지 않으면 번호로 정한다)]. */
const vms = (...list) => { store.snapshot = { ...store.snapshot, vms: list.map(([vc, n, ip, uuid = `I-${vc}-${n}`]) => ({ guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, id: `${vc}:vm-${n}`, vcenterId: vc, name: `app-${n}`, ipAddress: ip, instanceUuid: uuid })) }; };
/** 엣지로 보내는 게스트 설정 사본 — { 엣지 이름: [vCenter …] }. 공용 계정은 바꾸기 전의 비밀번호다. */
const copies = (map) => { fs.writeFileSync(COPIES, '{}'); AG._reloadGpuGuestConfigForTest(); for (const [agent, ids] of Object.entries(map)) AG.setAssignedGpuGuest(agent, { enabled: true, vcenters: Object.fromEntries(ids.map((v) => [v, { enabled: true, username: 'root', password: C[0], vms: {} }])) }); };
const guestOf = (agent) => { CS.flushGuestCopies(); const c = AG.getAssignedGpuGuest(agent).vcenters.vcA; return c.vms['vcA:vm-1']?.password || c.password; };
const memo = async (id, key) => { U.forgetView(id); return (await O.listOpTargets(id)).find((x) => x.key === key).detail || ''; };
/** 법인 A 의 VM 하나를 바꾼 회차(닫지 않는다). map = 담당 · by = 사본 · claims = { 엣지: 비밀을 봉인해서 저장하는가 } · before = 점검 뒤 바꾸기 전에 할 일. */
const vmOp = async (map, by, { claims = {}, before = () => {}, secrets, ...o } = {}) => {
  await fresh({ credSync: true }); corps(map); copies(by); vms(['vcA', 1, ipOf(0)]); for (const [agent, enc] of Object.entries(claims)) assert.deepEqual(E.takeEdgeJobs(agent, { startAck: true, tls: true, enc, demo: false }), []);
  const id = await ready('게스트', { scope: { keys: [VM] }, ...o }, {}, secrets); before(); await drive(start(id)); assert.deepEqual(tally(id), { changed: 1 }, '전제'); return id;
};

test('④ 엣지 이름의 대소문자가 달라도 같은 엣지다 — 맡은 엣지의 설정에는 새 비밀번호를 적고, 다른 회사의 법인만 맡은 엣지의 설정에는 적지 않는다', async () => {
  let id = await vmOp({ vcA: 'e1', vcB: 'e2' }, { E1: ['vcA'] }); assert.equal(guestOf('E1'), await val(VM, 'root')); assert.doesNotMatch(await memo(id, VM), /맡지 않는 엣지/);
  id = await vmOp({ vcA: 'local', vcB: 'e2' }, { E2: ['vcA'], E9: ['vcA'] }); const now = await val(VM, 'root'); assert.deepEqual([guestOf('E2') === now, guestOf('E9') === now], [false, true], '중앙이 직접 수집하는 vCenter — 아무 법인도 맡지 않은 엣지는 게스트만 수집할 수 있다'); assert.match(await memo(id, VM), /맡지 않는 엣지에 남은 게스트 계정 설정/);
});

test('④ 맡지 않는 엣지에 남은 설정 — 저장 방식이 평문이어도 할 일은 ‘그 설정을 비우기’ 다 · 이미 새 비밀번호가 들어 있으면 말할 것이 없다', async () => {
  let id = await vmOp({ vcA: 'e1', vcB: 'e2' }, { e2: ['vcA'] }, { claims: { e2: false } }); let text = await memo(id, VM); assert.match(text, /맡지 않는 엣지에 남은 게스트 계정 설정/); assert.doesNotMatch(text, /평문/); assert.notEqual(guestOf('e2'), await val(VM, 'root'));
  // 비밀번호 하나로 바꾸는 회차 — 새 비밀번호를 그 설정에 사람이 미리 넣어 두었다
  const now = 'Typed#Value-2026'; id = await vmOp({ vcA: 'e1', vcB: 'e2' }, { e2: ['vcA'] }, { method: 'single', singleScope: 'all', secrets: { single: { values: { '*': now } } }, before: () => AG.setAssignedGpuGuest('e2', { vcenters: { vcA: { username: 'root', password: now } } }) });
  text = await memo(id, VM); assert.deepEqual([await val(VM, 'root') === now, guestOf('e2') === now], [true, true], '전제'); assert.doesNotMatch(text, /맡지 않는 엣지/);
});

test('④ 닫을 때의 vCenter 공용 계정 — 맡지 않는 엣지의 설정에 이미 새 비밀번호가 있으면 못 맞춘 것이 아니다 · 등록된 vCenter 를 읽지 못하는 동안에는 누가 맡는지 몰라 엣지로 보내는 설정에 적지 않는다', async () => {
  const NOW = 'Typed#Value-2026'; const o = { method: 'single', singleScope: 'all', secrets: { single: { values: { '*': NOW } } } }; const shared = (agent) => AG.getAssignedGpuGuest(agent).vcenters.vcA.password === NOW; const moved = /그 vCenter 를 맡지 않는 엣지에 남은 게스트 설정에는/;
  const shut = async (id) => { assert.equal((await R.closeOp(id)).ok, true); const r = await CS.syncSharedForOp(id, { by: 'alice' }); return [r.guestShared.stale, r.errors, moved.test(CS.sharedSyncNote(r)), shared('e2')]; };
  let id = await vmOp({ vcA: 'local', vcB: 'e2' }, { e2: ['vcA'] }, { ...o, before: () => AG.setAssignedGpuGuest('e2', { vcenters: { vcA: { username: 'root', password: NOW } } }) }); assert.deepEqual(await shut(id), [0, [], false, true], '사람이 이미 고쳤다');
  id = await vmOp({ vcA: 'local', vcB: 'e2' }, { e2: ['vcA'] }, o); assert.deepEqual(await shut(id), [1, ['edge-moved'], true, false], '고치지 않았다');
  id = await vmOp({ vcA: 'local', vcB: 'e2' }, { e2: ['vcA'] }, o); assert.equal((await R.closeOp(id)).ok, true); const kept = fs.readFileSync(VCS); const mute = [console.warn, console.error]; console.warn = () => {}; console.error = () => {}; let r;
  try { fs.writeFileSync(VCS, '{ 깨짐'); r = await CS.syncSharedForOp(id, { by: 'alice' }); } finally { fs.writeFileSync(VCS, kept); [console.warn, console.error] = mute; } assert.deepEqual([r.guestShared.updated, r.errors.length > 0, shared('e2')], [0, true, false], '등록된 vCenter 를 읽지 못했다');
  // 원장과 견주기 시작한 뒤에 깨졌다 — 담당을 묻는 자리에서 처음 만난다(맡은 엣지의 설정이라도 적지 않는다)
  id = await vmOp({ vcA: 'e2', vcB: 'e1' }, { e2: ['vcA'] }, o); AG.setAssignedGpuGuest('e2', { vcenters: { vcA: { username: 'root', password: C[0], vms: { 'vcA:vm-1': null } } } }); assert.equal((await R.closeOp(id)).ok, true); const now = fs.readFileSync(VCS); console.warn = () => {}; console.error = () => {};
  try { r = await CS.syncSharedForOp(id, { by: 'alice', _deps: { gpu: { ...G, gpuGuestSettingsLoadError: () => { fs.writeFileSync(VCS, '{ 깨짐'); return G.gpuGuestSettingsLoadError(); } } } }); } finally { fs.writeFileSync(VCS, now); [console.warn, console.error] = mute; } assert.deepEqual([r.guestShared.updated, r.errors, shared('e2')], [0, ['internal'], false]); r = await CS.syncSharedForOp(id, { by: 'alice' }); assert.deepEqual([r.guestShared.updated, r.errors, shared('e2')], [1, [], true], '되돌린 뒤에는 적는다');
});

test('④ 그 vCenter 를 맡은 엣지를 **아직 모르는 동안**은 ‘맡지 않는 설정’ 이라고 하지 않는다 — 다른 엣지가 맡고 있거나 중앙이 직접 수집할 때만 그렇다 · 적힌 엣지와 아무 법인도 맡지 않은 엣지 · 같은 회사의 엣지는 예전대로다', async () => {
  const both = { vcA: 'e1', vcB: 'e2' }; const none = { vcA: ['', ''], vcB: ['e2', 'e2'] }; const split = { vcA: ['e1', 'e3'], vcB: ['e2', 'e2'] }; const claimed = () => { declared(none); INV.setInventory('vcA', { vcenter: { id: 'vcA', status: 'connected' }, vms: [], hosts: [], datastores: [] }, 'e1', clockNow(), { verified: false }); };
  for (const [what, map, agent, want] of [
    ['그 엣지가 맡고 있다(대소문자 무시)', () => corps(both), 'E1', true], ['다른 엣지가 맡고 있다', () => corps(both), 'e2', false], ['다른 엣지가 맡고 있으면 아무 법인도 맡지 않은 이름도', () => corps(both), 'e9', false],
    ['중앙이 직접 수집 — 다른 회사의 엣지', () => corps({ ...both, vcA: 'local' }), 'e2', false], ['중앙이 직접 수집 — 게스트만 수집하는 엣지일 수 있다', () => corps({ ...both, vcA: 'local' }), 'e9', true],
    ['담당을 모른다 — 다른 회사의 엣지', () => declared(none), 'e2', null], ['담당을 모른다 — 아무 법인도 맡지 않은 이름', () => declared(none), 'e9', true], ['담당을 모른다 — 같은 회사의 엣지', () => { declared(none); groups({ k: ['vcA', 'vcB'] }); }, 'e2', true],
    ['어긋남 — 등록값의 엣지', () => declared(split), 'e1', true], ['어긋남 — 자료를 올린 엣지', () => declared(split), 'e3', null], ['어긋남 — 다른 회사의 엣지', () => declared(split), 'e2', null],
    ['확인되지 않음 — 올린 이름', claimed, 'e1', true], ['확인되지 않음 — 다른 회사의 엣지', claimed, 'e2', null], ['등록되지 않은 vCenter', () => corps({ vcB: 'e2' }), 'e2', null],
  ]) { await fresh(); map(); assert.equal((await T.guestDuty())('vcA', agent), want, what); }
});

test('④ 담당을 모르게 된 뒤 닫은 회차 — 엣지로 보내는 공용 비밀번호를 고치지 않고 ‘아직 확인하지 못했다’ 고 한다(지금 쓰는 설정을 비우라고 하지 않는다) · VM 전용 값은 ‘저장하지 못함’ 이고, 담당이 정해지면 적는다', async () => {
  const NOW = 'Typed#Value-2026'; const map = { vcA: 'e1', vcB: 'e1' }; const lost = () => declared({ vcA: ['', ''], vcB: ['e1', 'e1'] }); const id = await vmOp(map, { e1: ['vcA'] }, { method: 'single', singleScope: 'all', secrets: { single: { values: { '*': NOW } } } }); assert.equal((await R.closeOp(id)).ok, true); const wide = () => AG.getAssignedGpuGuest('e1').vcenters.vcA.password;
  lost(); let r = await CS.syncSharedForOp(id, { by: 'alice' }); assert.deepEqual([r.guestShared, r.errors, wide()], [{ updated: 0, stale: 1, failed: 0 }, ['edge-unsure'], C[0]]); const said = CS.sharedSyncNote(r); assert.match(said, /맡은 엣지를 아직 확인하지 못해 .*새 비밀번호를 직접 넣으세요/); assert.doesNotMatch(said, /비우세요|맡지 않는 엣지|[`*]/);
  const row = U.lightRow(db.get('SELECT * FROM op_targets WHERE op_id = ?', id)); const own = (password) => AG.setAssignedGpuGuest('e1', { vcenters: { vcA: { vms: { 'vcA:vm-1': { username: 'root', password } } } } }); own(C[0]); const store1 = async () => { const [x] = await CS.syncStoredMany([{ row, account: 'root', value: NOW, was: C[0] }]); return [x.updated.includes('gpu-guest-edge'), x.failed.map((f) => f.code), x.skipped.map((k) => k.code).filter((c) => c.startsWith('edge-')), guestOf('e1') === NOW]; };
  assert.deepEqual(await store1(), [false, ['edge-unsure'], [], false]); const seen = async () => (await CS.storeView()(row, 'root')).filter((p) => p.where === 'gpu-guest-edge').map((p) => [p.value === C[0], !!p.dim]); assert.deepEqual(await seen(), [[true, true]], '모르는 동안에도 그 자리를 본다');
  corps({ vcA: 'local', vcB: 'e1' }); assert.deepEqual([await seen(), await store1()], [[], [false, [], ['edge-moved'], false]], '중앙이 직접 수집하게 됐다 — 이제 쓰지 않는 설정이다'); corps(map); assert.deepEqual([await seen(), await store1()], [[[true, false]], [true, [], [], true]]); r = await CS.syncSharedForOp(id, { by: 'alice' }); assert.deepEqual([r.guestShared.updated, r.errors, wide()], [1, [], NOW]);
});

test('④ 비밀번호가 바뀐 VM 은 옛 비밀번호의 계정 확인을 보낼 후보에서 빠진다 — 그 비밀번호가 맡지 않는 엣지에 남은 설정에만 있어 고치지 않는 때에도(바뀐 VM 의 거부로 그 계정 전체가 멈추지 않게)', async () => {
  const old = { username: 'root', password: 'Copy#Only-2025', source: 'vc' }; ACCT._resetAcctMemoryForTest(); const left = () => (ACCT._ledgerOfForTest(old)?.good?.get('vcA') || []).map((x) => x.vmId).sort();
  const run = ACCT.createAcctRun({ concurrency: 1, guard: { markAuthStopped: () => ({}), clearAuthStop: () => true, peekAuthStop: () => null, authStopFor: () => null, unreadable: () => null }, stopDev: (vc, cr) => ({ id: `acct|${vc}|${cr.username}`, username: cr.username, password: cr.password }), validate: async () => true });
  for (const vm of ['vcA:vm-1', 'vcA:vm-2']) { run.periodic('vcA', old); const g = run.gateOf(old); const free = await run.acquire(g, 'vcA'); const gen = run.begin(g, 'vcA', old); run.succeed(g, 'vcA', gen, old, { vcId: 'vcA', moref: vm, creds: old, vmId: vm }); await run.end(g, 'vcA'); free(); } run.close(); assert.deepEqual(left(), ['vcA:vm-1', 'vcA:vm-2'], '전제');
  const id = await vmOp({ vcA: 'e1', vcB: 'e2' }, { e2: ['vcA'] }, { before: () => AG.setAssignedGpuGuest('e2', { vcenters: { vcA: { username: 'root', password: old.password } } }) }); assert.match(await memo(id, VM), /맡지 않는 엣지에 남은 게스트 계정 설정/); assert.deepEqual([left(), guestOf('e2')], [['vcA:vm-2'], old.password]);
});

/* ═══ ⑤ 저장하지 못한 서버의 지금 담당 ═══ */

/** 엣지가 회신에 싣는 저장 결과 — bad = 바꾼 비밀번호를 자기 등록부에 적지 못한 엣지들. */
const edgeSays = (...bad) => (agent, job) => { if (job.kind === 'precheck') return {}; const n = job.args.targets.length; const no = bad.includes(agent); return { credsync: { updated: no ? 0 : n, skipped: 0, failed: no ? n : 0, reasons: {}, unsaved: no ? job.args.targets.map((t) => ({ key: t.key, account: 'root', code: 'write-failed' })) : [] } }; };
/** 화면이 ‘저장하지 못함’ 이라고 말하는 엣지들. */
const blamed = async (id) => { U.forgetView(id); return (await O.listOpTargets(id)).flatMap((x) => [...String(x.detail || '').matchAll(/저장 계정 갱신 실패\(법인 엣지 (\S+)/g)].map((m) => m[1])); };
const HAND = { vcA: 'e9', vcB: 'e2', vcC: 'e3' };
/** 법인 A 의 서버 하나를 바꿨는데 엣지 e1 이 자기 등록부에 적지 못했고, 그 서버를 엣지 e9 로 옮겼다. */
const handed = async (name) => { await fresh({ credSync: true }); const b = bm(0); const id = await ready(name); await drive(start(id), { said: edgeSays('e1') }); assert.deepEqual([tally(id), await blamed(id)], [{ changed: 1 }, ['e1']], '전제'); edit(b.id, { agent: 'e9' }); corps(HAND); net.set('e9', net.get('e1')); return { id, b }; };
const again = async (id, ...bad) => { age(HOUR); const went = await drive(R.startVerify(id, { re: true }), { said: edgeSays(...bad) }); return went.map((x) => x.split(':')[0]); };

test('⑤ 담당을 옮긴 뒤에도 새 엣지가 답하기 전까지는 앞 엣지가 적지 못한 것을 말한다 · 새 엣지가 답하면 그 엣지의 것만 말한다', async () => {
  const { id } = await handed('옮김'); assert.deepEqual(await blamed(id), ['e1'], '새 엣지의 등록부에 무엇이 있는지 아직 모른다 — 재검증을 누를 까닭이 남아 있어야 한다');
  assert.deepEqual([await again(id, 'e9'), await blamed(id)], [['e9'], ['e9']]); assert.deepEqual([await again(id), await blamed(id)], [['e9'], []]);
});

test('⑤ 법인 엣지가 저장하지 못했다는 회차 메모는 그 엣지가 서버마다 답하며 모두 저장했을 때 거둔다 — 다른 엣지의 것 · 어느 서버인지 꼽지 못하는 옛 판본의 것은 남는다', async () => {
  const BAD = (agent) => `법인 엣지 ‘${agent}’ 가 바꾼 비밀번호를 자기 등록부에 저장하지 못해 재검증이 필요합니다`; const memos = async (id) => String((await O.opRow(id)).note || '').split(' · ').filter((x) => /저장하지 못해/.test(x)).sort();
  const two = async (said) => { await fresh({ credSync: true }); bm(0); bm(1, { vcenterId: 'vcB', agent: 'e2' }); const id = await ready('두 엣지'); await drive(start(id), { said }); assert.deepEqual(tally(id), { changed: 2 }, '전제'); return id; };
  const id = await two(edgeSays('e1', 'e2')); assert.deepEqual(await memos(id), [BAD('e1'), BAD('e2')], '전제'); await again(id, 'e2'); assert.deepEqual([await blamed(id), await memos(id)], [['e2'], [BAD('e2')]]); await again(id); assert.deepEqual([await blamed(id), await memos(id)], [[], []]);
  // 서버를 꼽지 못하는 옛 판본 — 수로만 답한다: 실패가 남았으면 남기고, ‘실패 0’ 이어도 어느 서버를 본 것인지 모른다
  const old = (...bad) => (agent, job) => { const x = edgeSays(...bad)(agent, job); if (x.credsync) delete x.credsync.unsaved; return x; }; const was = await two(old('e1')); assert.deepEqual(await memos(was), [BAD('e1')], '전제'); for (const said of [old('e1'), old()]) { age(HOUR); await drive(R.startVerify(was, { re: true }), { said }); assert.deepEqual(await memos(was), [BAD('e1')]); }
  // 이름이 같은 앞뒤 판의 두 기계가 번갈아 가져갔다 — 꼽지 못한 실패가 하나라도 있으면 다 저장했다고 할 수 없다
  await fresh({ credSync: true }); bm(0); bm(1); const mix = await ready('섞임'); let n = 0; await drive(start(mix), { said: (agent, job) => { const x = edgeSays(...(n === 1 ? ['e1'] : []))(agent, job); if (job.kind === 'change') n += 1; return x; } }); assert.deepEqual([(await blamed(mix)).length, (await memos(mix)).length], [1, 1], '전제 — 한 대만 저장하지 못했다'); assert.deepEqual(tally(mix), { changed: 2 }, '전제');
  const key = db.get("SELECT key FROM op_targets WHERE op_id = ? AND edge_unsaved <> ''", mix)?.key; assert.ok(key, '전제'); const said = (bad) => (agent, job) => (job.args.targets.some((t) => t.key === key) ? edgeSays() : bad ? old('e1') : edgeSays())(agent, job); const kept = await memos(mix); age(HOUR); await drive(R.startVerify(mix, { re: true }), { said: said(true) }); assert.deepEqual([await blamed(mix), await memos(mix)], [[], kept]); age(HOUR); await drive(R.startVerify(mix, { re: true }), { said: said(false) }); assert.deepEqual(await memos(mix), []);
});

test('⑤ 다시 저장할 것이 남은 곳(순수) — 이 포탈의 것과 법인 엣지의 것을 가르고, 이름의 앞이 같은 엣지를 섞지 않는다', () => {
  const P = U.edgePlace; const at = (...lists) => { const f = U.todoAt(new Map(lists.map((w, i) => [`k${i}`, { todo: new Set(w) }]))); return ['', 'e', 'e1', 'e10', 'e2'].map((a) => (a ? f(a) : f())); };
  assert.deepEqual(at(), [false, false, false, false, false]); assert.deepEqual(at([P('e10')], []), [false, false, false, true, false]); assert.deepEqual(at([`${P('e2')} — 게스트 계정`], [P('e1')]), [false, false, true, false, true]); assert.deepEqual(at(['서버 등록부'], [P('e10')]), [true, false, false, true, false]);
});

test('⑤ 지금의 담당을 정할 수 없으면(등록을 지움 · 등록된 vCenter 를 읽지 못함) 마지막으로 실행한 엣지로 말한다 — 화면이 실패하거나 아무 말이 없어지지 않는다', async () => {
  const { id, b } = await handed('정할 수 없음'); assert.deepEqual([await again(id, 'e9'), await blamed(id)], [['e9'], ['e9']]);
  const kept = fs.readFileSync(VCS); const mute = [console.warn, console.error]; console.warn = () => {}; console.error = () => {}; let u; try { fs.writeFileSync(VCS, '{ 깨짐'); u = [...(await U.unsavedOf(await O.opRow(id))).values()].map((e) => [...e.kinds]); } finally { fs.writeFileSync(VCS, kept); [console.warn, console.error] = mute; } assert.deepEqual(u, [['edge']]);
  drop(b.id); assert.deepEqual(await blamed(id), ['e9']);
});

test('⑤ 이름이 다른 줄로 다시 등록한 서버도 재검증이 가는 그곳의 일이다(엣지를 적지 않은 줄이면 써 온 엣지다) · 앞 엣지로 되돌리면 다시 그 엣지의 것을 말하되, 그 이름의 토큰을 새로 발급했으면(다른 기계일 수 있다) 붙이지 않는다', async () => {
  let { id, b } = await handed('다시 등록'); assert.deepEqual([await again(id, 'e9'), await blamed(id)], [['e9'], ['e9']]); drop(b.id); bm(0, { name: 'new-0', agent: '' }); assert.deepEqual([await ask(id, 're'), await ask(id), await blamed(id)], ['edge:e9', 'reg-gone', ['e9']]); assert.deepEqual([await again(id), await blamed(id)], [['e9'], []]);
  ({ id, b } = await handed('되돌림')); assert.deepEqual([await again(id), await blamed(id)], [['e9'], []]); edit(b.id, { agent: 'e1' }); assert.deepEqual(await blamed(id), ['e1'], '토큰이 그대로면 그 엣지다'); skew += 60_000; Tok.issueAgentToken('e1'); assert.deepEqual([await ask(id, 're'), await blamed(id)], ['exec-moved', []]);
});

test('⑤ 맡겼던 곳이 저장 결과를 답하지 않은 채 되돌린 서버 — 앞 엣지의 등록부에 옛 비밀번호가 남은 것을 다시 말한다(새 엣지가 그 서버에 닿지 못함 · 저장 실패를 알리지 않는 옛 판본). 엣지 칸을 비운 것은 되돌린 것도 옮긴 것도 아니다', async () => {
  const mute = (agent, job) => { const x = edgeSays()(agent, job); if (x.credsync) delete x.credsync.unsaved; return x; };
  for (const [name, to, where, said] of [['닿지 못함', 'e9', () => new Map(), edgeSays()], ['옛 판본', 'e9', () => net.get('e1'), mute]]) {
    await fresh({ credSync: true }); const b = bm(0); const id = await ready(`되돌림 ${name}`); await drive(start(id), { said: edgeSays('e1') }); assert.deepEqual([tally(id), await blamed(id)], [{ changed: 1 }, ['e1']], '전제'); edit(b.id, { agent: '' }); assert.deepEqual([await ask(id, 're'), await blamed(id)], ['edge:e1', ['e1']]);
    edit(b.id, { agent: to }); corps(HAND); net.set(to, where()); age(HOUR); assert.deepEqual(await drive(R.startVerify(id, { re: true }), { said }), ['e9:1'], name); assert.deepEqual(await blamed(id), [], '지금 맡은 곳의 일만 말한다');
    edit(b.id, { agent: 'e1' }); corps({ vcA: 'e1', vcB: 'e2', vcC: 'e3' }); assert.deepEqual([await blamed(id), await R.closeLeft(id)], [['e1'], { unsavedLeft: 1 }], name); assert.deepEqual([await again(id), await blamed(id)], [['e1'], []], name);
  }
});

/* ═══ ⑥ 공통 계정을 나누는 회차의 묶음 ═══ */

/** 같은 번호가 다른 VM 에 붙은 뒤의 회차 — renewed 번호의 기록만 새로 갈린다(기록 번호 ‘…~2’). list = VM 번호들(주소는 차례대로). */
const rebuilt = async (list, renewed, o = {}) => {
  await fresh({ credSync: true, batchSize: 10 }); const all = (tag) => list.map((n, i) => ['vcA', n, ipOf(i), ...(renewed.includes(n) ? [`I-${tag}-${n}`] : [])]);
  vms(...all('앞')); const first = await make('앞 회차'); assert.equal((await R.closeOp(first, { cancel: true })).ok, true); vms(...all('뒤')); const id = await make('나눔', { splitShared: true, ...o }); return id;
};
const keysOf = (id) => db.all('SELECT key FROM op_targets WHERE op_id = ? ORDER BY seq', id).map((r) => r.key);

test('⑥ 번호가 갈린 VM 은 변경에서만 따로 묶는다 — 점검과 검증은 한 묶음 그대로다 · 갈린 VM 만 남은 묶음도 끝까지 간다', async () => {
  const o = { claim: { split: true }, turns: 1_000 }; const change = async (id) => { try { return await drive(start(id), o); } finally { R.stopOp(id); } };   // 끝나지 않으면 멈춰서 실패로 끝낸다
  let id = await rebuilt([1, 2], [1]); assert.deepEqual(keysOf(id).sort(), ['vm:vcA:vm-1~2', 'vm:vcA:vm-2'], '전제'); assert.deepEqual(await drive(R.startPrecheck(id)), ['e1:2']); await plan(id);
  assert.deepEqual([await change(id), tally(id)], [['e1:1', 'e1:1'], { changed: 2 }]); age(HOUR); assert.deepEqual([await drive(R.startVerify(id, { re: true }), o), tally(id)], [['e1:2'], { changed: 2 }]);
  id = await rebuilt([1, 2], [1, 2]); assert.equal(keysOf(id).every((k) => k.endsWith('~2')), true, '전제'); await drive(R.startPrecheck(id)); await plan(id); assert.deepEqual([await change(id), tally(id)], [['e1:2'], { changed: 2 }]);
});

test('⑥ 물리 서버는 번호가 갈려도 따로 묶지 않는다 — 엣지는 물리 서버를 주소로 찾으므로 옛 판본도 자기 등록부에 저장한다', async () => {
  await fresh({ credSync: true, batchSize: 10 }); const list = [bm(0), bm(1)]; assert.equal((await R.closeOp(await make('앞 회차'), { cancel: true })).ok, true); edit(list[0].id, { host: ipOf(2) }); const id = await ready('나눔', { splitShared: true });
  assert.deepEqual(keysOf(id).sort(), [`bm:${list[0].id}~2`, `bm:${list[1].id}`].sort(), '전제'); assert.deepEqual([await drive(start(id), { claim: { split: true, demo: null } }), tally(id)], [['e1:2'], { changed: 2 }]);
});

test('⑥ 나누는 회차라도 검증은 나누기를 모르는 판의 엣지에 나간다 — 그 엣지를 올릴 때까지 결과를 확인할 길이 없어지지 않게', async () => {
  await fresh({ credSync: true }); bm(0); const id = await ready('나눔', { splitShared: true }); assert.deepEqual([await drive(start(id), { claim: { split: true } }), tally(id)], [['e1:1'], { changed: 1 }]); age(HOUR);
  assert.deepEqual([await drive(R.startVerify(id, { re: true }), { claim: { split: false, demo: null } }), tally(id)], [['e1:1'], { changed: 1 }]); assert.match(await memo(id, keysOf(id)[0]), /재검증 통과/);
});
