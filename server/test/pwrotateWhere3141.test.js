import './_isolateConfig.js';
/**
 * pwrotateWhere3141.test.js — v3.141 5차 반증: 회차를 만든 **뒤에** 등록 줄 · 담당이 바뀐 물리 서버를 어디로 보내는가(`targets.execNow` · `sameEdgeOf`)와, 그때 어느 기록을 이어 쓰는가(`seatOfLine`).
 *   ① 사람이 줄의 엣지를 고쳤다  ② 비게 된 엣지 이름을 새 기계가 쓴다 · 중앙이 저장본을 잃었다  ③ 등록을 지웠거나 주소를 고쳤다 · 다시 등록했다  ④ 법인을 적지 않은 줄 — 기록 번호 · 저장 자리
 * 엣지마다 다른 망을 본다(같은 주소 · 다른 서버). 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwwhere3141', { source: 'live' });
const { E, O, R, V, X, db, C, HOUR, reset, val, plan, age, st } = B;
const T = await import('../src/pwrotate/targets.js');
const Rec = await import('../src/pwrotate/records.js');
const Reg = await import('../src/bmstor/registry.js');
const Idr = await import('../src/idrac/registry.js');
const INV = await import('../src/central/inventory.js');
const DC = await import('../src/datacenter/store.js');
const Tok = await import('../src/central/agentTokens.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
const { store } = await import('../src/store.js');
const emptySnap = store.snapshot; const clockNow = Date.now; let skew = 0;
after(() => { Date.now = clockNow; X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const VCS = path.join(B.tmp, 'vcenters.json');
/** 법인(vCenter)과 그 담당 — { 법인: 엣지 이름 | 'local' }. 확인된 담당이다. */
const corps = (map) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, who], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, ...(who === 'local' ? { collectMode: 'direct' } : { collectMode: 'site', managedBy: 'corp', remoteAgent: who, corpAgent: who }) })) }));
/** 등록값 없이 **자료를 올린 엣지**로 담당을 아는 법인 — { 법인: 올린 엣지 | ''(저장본에 없음) }. */
const pushed = (map) => {
  fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.keys(map).map((id, i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, collectMode: 'site' })) })); noInv();
  for (const [id, who] of Object.entries(map)) if (who) INV.setInventory(id, { vcenter: { id, status: 'connected' }, vms: [], hosts: [], datastores: [] }, who, clockNow(), { verified: true });
};
/** 그 엣지가 (지금 토큰으로) 그 법인의 자료를 다시 올렸다 — 등록값은 그대로 둔다. */
const pushes = (id, who) => INV.setInventory(id, { vcenter: { id, status: 'connected' }, vms: [], hosts: [], datastores: [] }, who, clockNow(), { verified: true });
const noInv = () => { for (const { vcenterId } of INV.listInventory()) INV.dropInventory(vcenterId); };
/** 법인 묶음 — { 묶음: [vCenter …] }. */
const groups = (map) => { DC.resetDatacenters(); for (const [id, vcs] of Object.entries(map)) { assert.equal(DC.addDatacenter({ id, name: id }).ok, true); for (const vc of vcs) assert.equal(DC.setVcenterDatacenter(vc, id).ok, true); } };

const net = new Map();   // 실행하는 곳('중앙' · 엣지 이름) → 그 망(주소 → 가짜 서버)
const ipOf = (i) => `10.0.0.${i + 1}`;
const site = (n = 3) => new Map(Array.from({ length: n }, (_, i) => [ipOf(i), { acc: { root: C[0] }, log: [] }]));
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

/** 실행이 끝날 때까지 엣지들이 자기 망에서 돈다(중앙이 직접 붙는 것은 중앙의 망에서) — 돌려준 것 = 어느 엣지가 몇 대를 돌았는가. during(몇 번째) = 그 묶음을 돌고 회신하기 전에 할 일 */
async function drive(p, during = () => {}, said = () => ({})) {
  wear('중앙'); const r = await p; let over = false; r.done.then(() => { over = true; }, () => { over = true; }); const went = [];
  for (let i = 0; i < 20_000 && !over; i += 1) {
    const j = E._peekForTest().find((x) => x.status === 'queued'); if (!j) { await new Promise((ok) => { setTimeout(ok, 1); }); continue; }
    const [job] = E.takeEdgeJobs(j.agent, { startAck: true, tls: true, enc: true, demo: false }); if (!job || !E.startEdgeJob(job.id, j.agent).go) continue;
    const targets = job.args.targets.map((t) => ({ ...t, ...(job.secretArgs?.targets?.[t.key] || {}) })); wear(j.agent);
    const results = await X.runBatch({ mode: job.kind, targets }, { concurrency: 4 }); wear('중앙'); during(went.length); went.push(`${j.agent}:${targets.length}`);
    E.completeEdgeJob(job.id, j.agent, { ok: true, results, ...said(j.agent, job) });
  }
  await r.done; return went;
}
const touched = (w) => [...net.get(w).values()].filter((s) => s.log.length || s.acc.root !== C[0]).length;
const changed = (w) => [...net.get(w)].filter(([, s]) => s.acc.root !== C[0]).map(([ip]) => ip);
const wipe = () => { for (const m of net.values()) for (const s of m.values()) s.log.length = 0; };
const tally = (id, col = 'state') => Object.fromEntries(db.all(`SELECT COALESCE(${col}, '-') AS k, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY 1`, id).map((r) => [r.k, r.n]));
const note = async (id) => (await O.opRow(id)).note || '';
const memo = (id, key) => db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', id, key).detail || '';
const start = (id) => R.startWave(id, { by: 'alice', ackAttention: true });
/** 점검을 지나 새 값까지 만든 회차. */
const ready = async (name, o) => { const id = await make(name, o); const went = await drive(R.startPrecheck(id)); assert.ok(went.length || changed('중앙').length === 0); await plan(id); wipe(); return id; };
/** 회차의 대상 하나를 지금 물으면 어디인가 — 회차에 적힌 줄 그대로 묻는다. */
const ask = async (id, mode = '', i = 0) => { const op = await O.opRow(id); const t = db.all('SELECT * FROM op_targets WHERE op_id = ? ORDER BY seq', id)[i]; const x = (await T.execNow(op.kind, op.cfg.edges, op.created_at))(t, mode); return x && (x.reason || x.exec); };
/** 엣지를 갈아 끼웠다 — 회차를 만든 뒤에 토큰을 받은 새 엣지다(이미 있던 다른 엣지와 다르다). */
const bornEdge = (name) => { skew += 1_000; Tok.issueAgentToken(name); };
const stuck = (code) => (e) => e.status === 409 && e.code === 'no-exec' && e.message.includes(REASONS[code].split(' — ')[0]);

/* ═══ 1. 사람이 줄의 엣지를 고쳤다 ═══ */

test('줄의 엣지를 다른 법인의 엣지로 잘못 고르면 보내지 않는다 — 그 법인의 같은 주소 서버에는 로그인 한 번 가지 않고, 줄을 바로잡으면 이어서 끝난다', async () => {
  await fresh(); const b = bm(0); const id = await ready('잘못 고름'); edit(b.id, { agent: 'e2' });
  await assert.rejects(start(id), stuck('exec-moved')); assert.deepEqual([touched('e2'), touched('e1'), tally(id)], [0, 0, { pending: 1 }]);
  edit(b.id, { agent: 'e1' }); assert.deepEqual([await drive(start(id)), changed('e1'), touched('e2'), tally(id)], [['e1:1'], [ipOf(0)], 0, { changed: 1 }]);
  // 다 바꾼 뒤에 고친 줄 — 재검증이 새 비밀번호를 그 법인으로 보내지 않는다
  wipe(); edit(b.id, { agent: 'e2' }); assert.deepEqual(await drive(R.startVerify(id, { re: true })), []); assert.deepEqual([touched('e2'), tally(id)], [0, { changed: 1 }]); assert.match(memo(id, `bm:${b.id}`), /재검증하지 못함\(실행할 엣지를 정할 수 없음\)/);
});

test('사람이 고친 엣지는 그 줄을 따른다 — 새 엣지 · 이 법인의 새 담당 · 앞 엣지가 맡던 법인을 이어받은 엣지. 한 회사의 둘째 엣지는 법인 묶음으로 안다', async () => {
  const at = async (now, { line = {}, to = 'e9', before = () => {}, row = {} } = {}) => { await fresh(); before(); const b = bm(0, row); const id = await make('줄을 고침'); edit(b.id, { agent: to, ...line }); now(); return ask(id); };
  assert.equal(await at(() => {}), 'edge:e9', '아직 아무 법인도 맡지 않은 새 이름');
  assert.equal(await at(() => corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' })), 'edge:e9', '이 법인의 새 담당');
  assert.equal(await at(() => corps({ vcA: 'e9', vcB: 'e9', vcC: 'e3' })), 'edge:e9', '이 법인을 맡으면 다른 법인을 함께 맡아도 된다');
  assert.equal(await at(() => {}, { to: '' }), 'edge:e1', '엣지 칸을 비웠다 — 등록이 말한 것이 없다: 이 회차가 써 온 엣지에서 계속한다(본사 망의 같은 주소는 다른 서버일 수 있다)');
  // 한 회사의 둘째 엣지
  assert.equal(await at(() => {}, { to: 'e3' }), 'exec-moved', '묶음을 모르면 같은 회사인지 모른다'); assert.equal(await at(() => {}, { to: 'e3', before: () => groups({ kr: ['vcA', 'vcC'], pl: ['vcB'] }) }), 'edge:e3');
  assert.equal(await at(() => {}, { to: 'e2', before: () => groups({ kr: ['vcA', 'vcC'], pl: ['vcB'] }) }), 'exec-moved', '다른 묶음'); assert.equal(await at(() => DC.removeDatacenter('kr'), { to: 'e3', before: () => groups({ kr: ['vcA', 'vcC'] }) }), 'exec-moved', '지운 묶음은 모르는 것이다');
  // 법인을 적지 않은 줄 — 앞 엣지가 맡던 법인으로 안다
  const two = { before: () => corps({ vcA: 'e1', vcD: 'e1', vcB: 'e2', vcC: 'e3' }), row: { vcenterId: '' } };
  assert.equal(await at(() => corps({ vcA: 'e9', vcD: 'e9', vcB: 'e2', vcC: 'e3' }), two), 'edge:e9', '엣지를 갈았다'); assert.equal(await at(() => corps({ vcA: 'e1', vcD: 'e1', vcB: 'e9', vcC: 'e3' }), two), 'exec-moved');
  assert.equal(await at(() => corps({ vcA: 'e1', vcD: 'e1', vcB: 'e9', vcC: 'e3' }), { ...two, line: { vcenterId: 'vcB' } }), 'edge:e9', '법인도 함께 적었다 — 회차가 법인을 모르던 서버는 그 줄이 말하는 법인이다');
  assert.equal(await at(() => {}, { ...two, to: 'e3', before: () => { two.before(); groups({ kr: ['vcD', 'vcC'] }); } }), 'edge:e3', '앞 엣지가 맡던 법인과 한 묶음');
  // 같은 vCenter 를 지우고 다시 등록하며 엣지도 갈았다 — 고유 번호로 안다
  const again = (uuid) => () => { corps({ vcA2: 'e9', vcB: 'e2', vcC: 'e3' }); store.snapshot = { ...store.snapshot, vcenters: [{ id: 'vcA2', status: 'connected', instanceUuid: uuid }] }; };
  assert.deepEqual([await at(again('U-vcA'), two), await at(again('U-new'), two)], ['edge:e9', 'exec-moved']);
});

test('이름이 같은 회사의 다른 법인으로 넘어간 것은 줄을 고치기 전에는 보내지 않는다 — 묶음은 사람이 고친 줄에서만 본다', async () => {
  await fresh(); groups({ kr: ['vcA', 'vcC'] }); bm(0); const id = await ready('이름이 넘어감'); corps({ vcA: 'e9', vcB: 'e2', vcC: 'e1' }); net.set('e1', net.get('e3'));
  await assert.rejects(start(id), stuck('exec-moved')); assert.equal(touched('e1'), 0);
});

/* ═══ 2. 비게 된 이름 · 저장본을 잃은 중앙 ═══ */

test('맡던 법인을 모두 내놓은 이름의 토큰이 회차 뒤에 새로 발급됐으면 다른 기계일 수 있다 — 보내지 않고, 보낸 값의 결과만 그 법인의 지금 담당에서 확정한다', async () => {
  const world = async (when) => {
    await fresh(); if (when === '전') { Tok.issueAgentToken('e1'); skew += 1_000; } bm(0); const id = await ready('빈 이름'); skew += 1_000; if (when === '뒤') Tok.issueAgentToken('E1');
    corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); return id;
  };
  let id = await world('뒤'); assert.deepEqual([await ask(id), await ask(id, 're'), await ask(id, 'settle')], ['exec-moved', 'exec-moved', 'exec-moved'], '등록 줄이 그대로면 줄을 고칠 일이다'); await assert.rejects(start(id), stuck('exec-moved')); assert.equal(touched('e1'), 0);
  drop(Reg.listBmServers()[0].id); assert.deepEqual([await ask(id), await ask(id, 'settle')], ['reg-gone', 'exec-moved'], 'e9 는 회차를 만들 때도 있던 엣지다 — 같은 법인의 다른 센터일 수 있다'); bornEdge('e9'); assert.deepEqual([await ask(id), await ask(id, 'settle')], ['reg-gone', 'edge:e9'], '줄이 없으면 이 법인을 이어받은 새 엣지에서 확정한다');
  id = await world('전'); assert.equal(await ask(id), 'edge:e1', '토큰은 회차보다 먼저 있던 것이다 — 그 엣지로만 닿는 서버를 막지 않는다'); id = await world('없음'); assert.equal(await ask(id), 'edge:e1');
  // 토큰을 새로 받았고 **이 서버의 법인**은 넘겼다 — 다른 법인을 아직 맡고 있어도, 그 법인의 새 기계가 이름을 물려받은 것일 수 있다. 토큰이 그대로거나 이 법인을 아직 맡으면 같은 기계다. 막힌 줄은 새 담당으로 고치면 이어진다
  const keep = { vcB: 'e2', vcC: 'e3' }; const two = async (now, again = true) => { await fresh(); corps({ vcA: 'e1', vcD: 'e1', ...keep }); bm(0); id = await make('토큰 교체'); skew += 1_000; if (again) Tok.issueAgentToken('e1'); corps({ ...now, ...keep }); return ask(id); };
  assert.deepEqual([await two({ vcA: 'e9', vcD: 'e1' }, false), await two({ vcA: 'e9', vcD: 'e9' }, false), await two({ vcA: 'e9', vcD: 'e1' })], ['edge:e1', 'edge:e1', 'exec-moved']); edit(Reg.listBmServers()[0].id, { agent: 'e9' }); assert.equal(await ask(id), 'edge:e9');
  assert.equal(await two({ vcA: 'e1', vcD: 'e9' }), 'exec-unverified', '이 법인을 맡은 것으로 적혀 있지만 새 토큰으로 올린 적이 없다'); pushes('vcA', 'e1'); assert.equal(await ask(id), 'edge:e1');
});

test('중앙이 저장본을 잃고 다시 떠 담당을 모르게 됐어도 토큰이 그대로면 그 기계다 — 써 온 엣지에서 계속한다. 토큰이 회차 뒤에 새로 발급됐으면 다시 올릴 때까지 기다리고, 이름이 넘어간 것이 드러나면 보내지 않는다', async () => {
  await fresh(); pushed({ vcA: 'e1', vcB: 'e2' }); bm(0); const id = await ready('저장본을 잃음');
  noInv(); assert.deepEqual([await ask(id), await ask(id, 're'), await ask(id, 'settle')], ['edge:e1', 'edge:e1', 'edge:e1']); bornEdge('e1'); await assert.rejects(start(id), stuck('exec-unverified')); assert.equal(await ask(id, 'settle'), 'exec-unverified'); assert.deepEqual([touched('e1'), touched('e2')], [0, 0]);
  // 그 사이에 이름이 넘어간 것이 드러난다
  pushed({ vcA: 'e9', vcB: 'e1' }); assert.equal(await ask(id), 'exec-moved'); pushed({ vcA: '', vcB: 'e2' }); assert.equal(await ask(id), 'exec-unverified', '모르는 것이 이 서버의 법인뿐이다 — 다른 법인으로 넘어간 것이 아니다');
  pushed({ vcA: 'e1', vcB: 'e2' }); assert.deepEqual([await drive(start(id)), tally(id)], [['e1:1'], { changed: 1 }]); for (const code of ['exec-moved', 'exec-unverified']) assert.doesNotMatch(REASONS[code], /[`*]/);
  // 회차를 만들 때도 담당을 모르던 법인은 새로 모르게 된 것이 아니다
  await fresh(); pushed({ vcA: 'e1', vcB: '' }); bm(0); const two = await make('그때도 몰랐다'); assert.equal(await ask(two), 'edge:e1'); pushed({ vcA: '', vcB: '' }); assert.equal(await ask(two), 'edge:e1');
});

/* ═══ 3. 등록을 지웠거나 주소를 고쳤다 ═══ */

test('회차를 만든 뒤 등록을 지웠거나 주소를 고친 서버에는 점검 · 변경 · 재검증 어느 것도 보내지 않는다 — 옛 주소는 이제 남의 서버일 수 있다. 되돌리면 이어서 끝난다', async () => {
  for (const [how, code, memoText] of [['지움', 'reg-gone', /재검증하지 못함\(등록이 지워짐\)/], ['주소를 고침', 'other-server', /재검증하지 못함\(이 번호의 등록이 다른 서버로 바뀜\)/]]) {
    const act = (id) => (how === '지움' ? drop(id) : edit(id, { host: '10.0.0.77' }));
    await fresh(); let b = bm(0); bm(1); const key = `bm:${b.id}`; let id = await make(how); act(b.id);
    assert.deepEqual([await drive(R.startPrecheck(id)), B.pre(id, key), net.get('e1').get(ipOf(0)).log], [['e1:1'], ['unreachable', code], []], `${how} — 점검`); assert.ok((await note(id)).includes(REASONS[code].split(' — ')[0]));
    await fresh(); b = bm(0); bm(1); id = await ready(`${how} 변경`); act(b.id);
    assert.deepEqual([await drive(start(id)), changed('e1'), net.get('e1').get(ipOf(0)).log, st(id, `bm:${b.id}`)], [['e1:1'], [ipOf(1)], [], ['pending', code]], `${how} — 변경`);
    if (how !== '지움') { edit(b.id, { host: ipOf(0) }); skew += 2_000; assert.deepEqual([await drive(start(id)), tally(id)], [['e1:1'], { changed: 2 }], '되돌리면 다음 시작에 들어간다'); }
    await fresh(); b = bm(0); bm(1); id = await ready(`${how} 재검증`); await drive(start(id)); assert.deepEqual(tally(id), { changed: 2 }); wipe(); act(b.id);
    assert.deepEqual([await drive(R.startVerify(id, { re: true })), net.get('e1').get(ipOf(0)).log, tally(id)], [['e1:1'], [], { changed: 2 }], `${how} — 재검증`); assert.match(memo(id, `bm:${b.id}`), memoText);
    // 닫은 회차의 재검증도 같다
    await R.closeOp(id, {}, { by: 'alice' }); age(HOUR); wipe(); await drive(R.startVerify(id, { re: true })); assert.deepEqual(net.get('e1').get(ipOf(0)).log, [], `${how} — 닫은 뒤`);
    if (how !== '지움') { edit(b.id, { host: ipOf(0) }); age(HOUR); await drive(R.startVerify(id, { re: true })); assert.notDeepEqual(net.get('e1').get(ipOf(0)).log, []); assert.match(memo(id, `bm:${b.id}`), /재검증 통과/); }
  }
});

test('도는 사이에 지우거나 고친 서버도 같다 — 남은 묶음은 그 주소로 가지 않는다', async () => {
  for (const act of [drop, (id) => edit(id, { host: '10.0.0.77' })]) {
    await fresh(); const list = [0, 1, 2].map((i) => bm(i)); const id = await ready('도는 사이'); const went = await drive(start(id), (n) => { if (n === 0) { act(list[2].id); skew += 2_000; } });
    assert.deepEqual([went, changed('e1'), tally(id)], [['e1:1', 'e1:1'], [ipOf(0), ipOf(1)], { changed: 2, pending: 1 }]); assert.deepEqual(net.get('e1').get(ipOf(2)).log, []);
  }
});

test('이미 보낸 값의 결과를 확정하는 검증만 보낸 그 주소로 간다 — 바뀐 서버의 비밀번호를 아는 곳이 이 회차뿐이다', async () => {
  for (const act of [drop, (id) => edit(id, { host: '10.0.0.77' })]) {
    await fresh(); const b = bm(0); const sv = net.get('e1').get(ipOf(0)); const id = await ready('결과 모름'); sv.change = () => { sv.down = true; return 'lost'; }; await drive(start(id)); assert.deepEqual(tally(id), { sent: 1 }); sv.down = false; act(b.id);
    assert.deepEqual([await drive(R.startVerify(id, {})), tally(id)], [['e1:1'], { changed: 1 }]); assert.equal(await val(`bm:${b.id}`, 'root'), sv.acc.root);
  }
});

test('지웠다 다시 등록한 서버 — 같은 주소 · 포트 · 이름의 줄이면 그 줄대로 끝까지 간다. 이름이 다르면 점검 · 변경은 보내지 않고 재검증만 간다', async () => {
  const after3 = async (act) => { await fresh(); const b = bm(0); const id = await make('다시 등록'); act(b); return [await ask(id), await ask(id, 're'), await ask(id, 'settle')]; };
  const re = (o) => (b) => { drop(b.id); bm(0, o); }; const to = (o) => (b) => { edit(b.id, { host: '10.0.0.77' }); bm(0, o); };
  assert.deepEqual(await after3(re({})), ['edge:e1', 'edge:e1', 'edge:e1']); assert.deepEqual(await after3(re({ name: 'SRV-0.corp.example' })), ['edge:e1', 'edge:e1', 'edge:e1'], '이름은 첫 점 앞을 대소문자 없이 견준다');
  assert.deepEqual(await after3(re({ agent: '' })), ['edge:e1', 'edge:e1', 'edge:e1'], '새 줄에 엣지를 적지 않았다 — 써 온 엣지에서 계속한다');
  assert.deepEqual(await after3(re({ name: '새 이름' })), ['reg-gone', 'edge:e1', 'edge:e1'], '이름이 다르면 그 주소를 물려받은 새 서버일 수 있다'); assert.deepEqual(await after3(re({ port: 2222 })), ['reg-gone', 'reg-gone', 'edge:e1'], '포트가 다르면 그 줄로는 이 회차의 서버에 닿는다고 말할 수 없다');
  assert.deepEqual(await after3(re({ os: 'windows' })), ['reg-gone', 'reg-gone', 'edge:e1']); assert.deepEqual(await after3(re({ vcenterId: 'vcB', agent: 'e2' })), ['reg-gone', 'reg-gone', 'edge:e1'], '다른 법인의 같은 주소'); assert.deepEqual(await after3(re({ agent: 'e9' })), ['reg-gone', 'reg-gone', 'edge:e1'], '한 법인의 다른 엣지 — 다른 센터의 같은 주소일 수 있다(사람이 고친 줄이 아니라 새 줄이다)');
  assert.deepEqual(await after3((b) => { bornEdge('e9'); re({ agent: 'e9' })(b); }), ['edge:e9', 'edge:e9', 'edge:e9'], '회차 뒤에 토큰을 받은 새 엣지로 옮겨 다시 등록했다 — 이름 · 주소 · 법인이 같으면 그 서버다'); assert.deepEqual(await after3((b) => { bornEdge('e9'); re({ agent: 'e9', name: '새 이름' })(b); }), ['reg-gone', 'reg-gone', 'edge:e1']); assert.deepEqual(await after3((b) => { bornEdge('e9'); re({ agent: 'e9', vcenterId: 'vcB' })(b); }), ['reg-gone', 'reg-gone', 'edge:e1']);
  assert.deepEqual(await after3((b) => { bornEdge('e2'); re({ agent: 'e2' })(b); }), ['reg-gone', 'reg-gone', 'edge:e1'], '토큰만 다시 받은, 그때도 있던 엣지는 새 엣지가 아니다');
  // 제 줄이 다른 주소로 바뀌었다 — 그 서버가 어디로 갔는지 안다: 옛 주소의 이름이 다른 줄은 재검증에서도 남의 서버다
  assert.deepEqual(await after3(to({})), ['edge:e1', 'edge:e1', 'edge:e1']); assert.deepEqual(await after3(to({ name: '새 이름' })), ['other-server', 'other-server', 'edge:e1']);
  // 엣지 이름이 다른 법인으로 넘어갔으면 새 줄도 같은 확인을 거친다
  assert.deepEqual(await after3((b) => { re({})(b); corps({ vcA: 'e9', vcB: 'e1', vcC: 'e3' }); }), ['exec-moved', 'exec-moved', 'exec-moved']); assert.deepEqual(await after3((b) => { re({})(b); corps({ vcA: 'e9', vcB: 'e1', vcC: 'e3' }); bornEdge('e9'); }), ['exec-moved', 'exec-moved', 'edge:e9']);
  // 같은 주소에 줄이 둘이면(엣지가 붙는 것 · 중앙이 붙는 것) 회차가 실행하던 곳의 줄이다
  assert.deepEqual(await after3((b) => { drop(b.id); bm(0, { agent: '' }); bm(0, {}); }), ['edge:e1', 'edge:e1', 'edge:e1']);
  // 끝까지 — 새 줄로 바꾸고, 새 줄에서 만든 다음 회차가 바꾼 값을 이어받는다
  await fresh(); const b = bm(0); const id = await ready('끝까지'); re({})(b); assert.deepEqual([await drive(start(id)), changed('e1'), tally(id)], [['e1:1'], [ipOf(0)], { changed: 1 }]); await R.closeOp(id, {}, { by: 'alice' }); age(HOUR);
  const next = await make('다음'); await drive(R.startPrecheck(next)); assert.deepEqual(tally(next, 'pre_state'), { pending: 1 });
});

test('추가 대상을 서버 등록부로 옮긴 서버 · Windows(포트는 설정값이라 보지 않는다) · iDRAC(포트까지)도 같다', async () => {
  await fresh(); await V.addExtra([{ corp: 'vcA', kind: 'bm-linux', name: 'srv-0', host: ipOf(0), port: 22, agent: 'e1' }]); let id = await ready('옮김'); const xid = db.get('SELECT id FROM extra_targets').id;
  await V.removeExtra(xid); assert.equal(await ask(id), 'reg-gone'); bm(0); assert.deepEqual([await ask(id), await drive(start(id)), changed('e1')], ['edge:e1', ['e1:1'], [ipOf(0)]]);
  await fresh(); const w = bm(0, { os: 'windows', name: 'win-0' }); id = await make('윈도'); drop(w.id); bm(0, { os: 'windows', name: 'win-0', port: 2222 }); assert.equal(await ask(id), 'edge:e1');
  await fresh(); Idr.addServer({ id: 'd1', name: 'idrac-1', host: 'https://10.0.9.1', username: 'root', password: 'x', vcenterId: 'vcA' }); id = await make('장비', { kind: 'idrac', accounts: { device: 'root' } }); assert.equal(await ask(id), 'edge:e1'); Idr.removeServer('d1'); assert.equal(await ask(id), 'reg-gone');
  Idr.addServer({ id: 'd2', name: 'idrac-1', host: '10.0.9.1:8443', username: 'root', password: 'x', vcenterId: 'vcA' }); assert.equal(await ask(id), 'reg-gone'); Idr.addServer({ id: 'd3', name: 'idrac-1', host: '10.0.9.1:443', username: 'root', password: 'x', vcenterId: 'vcA' }); assert.equal(await ask(id), 'edge:e1');
});

/* 엣지를 갈아 끼우고 그 엣지로 지웠다 다시 등록한 서버(추가 대상은 고치는 길이 없어 이렇게만 옮긴다) — 도는 회차는 새 엣지로 따라가 바꾼다. 그 비밀번호를 다음 회차(새 번호의 기록)가 이어받는가.
   앞 번호의 기록이 '앞 엣지에서 본 서버' 로 남던 판은 두 기록을 다른 센터의 서버로 읽어, 다음 회차가 옛 후보만 넣다 시도 횟수로 멈췄다(무작위 모형이 찾음). */
const REDO = {
  x: { kind: 'os', key: () => `x:${db.get('SELECT id FROM extra_targets').id}`, add: (agent) => V.addExtra([{ corp: 'vcA', kind: 'bm-linux', name: 'srv-0', host: ipOf(0), port: 22, agent }]), cut: () => V.removeExtra(db.get('SELECT id FROM extra_targets').id) },
  bm: { kind: 'os', key: () => `bm:${Reg.listBmServers()[0].id}`, add: (agent) => bm(0, { agent }), cut: () => drop(Reg.listBmServers()[0].id) },
  idrac: { kind: 'idrac', key: () => `idrac:${Idr.loadRegistry()[0].id}`, add: (agent) => { const r = Idr.addServer({ id: `d-${agent}`, name: 'idrac-1', host: 'https://10.0.9.1', username: 'root', password: 'x', vcenterId: 'vcA' }); assert.ok(r.ok !== false, r.reason); }, cut: () => Idr.removeServer(Idr.loadRegistry()[0].id) },
};
/** 서버 한 대를 등록한다 — swap() = 법인 A 의 엣지를 e9 로 갈고(그 망은 그대로) 그 줄을 지웠다 다시 등록한다 · next() = 닫고 만든 다음 회차의 [점검, 그 서버에 처음 넣은 값] */
async function redone(kind) {
  const k = REDO[kind]; await fresh(); const sv = { acc: { root: C[0] }, log: [] }; const host = kind === 'idrac' ? 'https://10.0.9.1' : ipOf(0); net.get('e1').set(host, sv); await k.add('e1'); const key = k.key(); const extra = k.kind === 'idrac' ? { kind: 'idrac', accounts: { device: 'root' } } : {};
  const swap = async () => { bornEdge('e9'); corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); net.set('e9', net.get('e1')); net.delete('e1'); await k.cut(); await k.add('e9'); assert.notEqual(k.key(), key); wipe(); };
  const next = async (id) => { await R.closeOp(id, {}, { by: 'alice' }); age(HOUR); wipe(); const n = await make('다음', extra); await drive(R.startPrecheck(n)); return [B.pre(n, k.key()), sv.log[0]]; };
  return { sv, key, swap, next, round: (name) => ready(name, extra), place: () => Rec.recordOf(db, key).place };
}
const HEIRS = [['pending', ''], /:root\/\?$/];   // 점검을 지났고, 처음 넣은 값이 후보 다섯이 아니라 포탈이 바꾼 값이다
const heirs = async (w, id, what) => { const [pre, first] = await w.next(id); assert.deepEqual(pre, HEIRS[0], what); assert.match(first, HEIRS[1], what); };

test('엣지를 갈아 끼우고 그 엣지로 다시 등록한 서버 — 도는 회차가 따라가 바꾼 비밀번호를 다음 회차가 이어받는다', async () => {
  for (const kind of ['x', 'bm', 'idrac']) {
    // 바꾸는 길에서 옮겼다
    let w = await redone(kind); let id = await w.round('옮겨 바꿈'); assert.equal(w.place(), 'edge:e1'); await w.swap(); assert.deepEqual([await drive(start(id)), tally(id), w.place()], [['e9:1'], { changed: 1 }, 'edge:e9'], kind); await heirs(w, id, `${kind} — 변경`);
    // 앞 엣지에서 바꾸다 답을 잃고, 옮긴 뒤에 결과를 확정했다
    w = await redone(kind); id = await w.round('옮겨 확정'); w.sv.change = () => { w.sv.down = true; return 'lost'; }; await drive(start(id)); assert.deepEqual([tally(id), w.place()], [{ sent: 1 }, 'edge:e1']); w.sv.down = false; delete w.sv.change; await w.swap();
    assert.deepEqual([await drive(R.startVerify(id, {})), tally(id), w.place()], [['e9:1'], { changed: 1 }, 'edge:e9'], kind); await heirs(w, id, `${kind} — 결과 확정`);
    // 앞 엣지에서 바꾸고 옮긴 뒤에 재검증만 했다
    w = await redone(kind); id = await w.round('옮겨 재검증'); await drive(start(id)); assert.deepEqual([tally(id), w.place()], [{ changed: 1 }, 'edge:e1']); await w.swap(); age(HOUR); assert.deepEqual([await drive(R.startVerify(id, { re: true })), w.place()], [['e9:1'], 'edge:e9'], kind); await heirs(w, id, `${kind} — 재검증`);
  }
});

test('엣지를 갈아 끼우고 다시 등록한 서버 — 점검만 한 회차도 로그인된 곳을 적는다. 로그인이 거부된 곳 · 정해지지 않은 곳은 적지 않는다', async () => {
  // 앞 회차가 바꿔 둔 서버를 다음 회차가 옮긴 뒤 점검만 하고 닫았다 — 그다음 회차가 앞 회차의 값을 이어받는다
  let w = await redone('x'); let id = await w.round('1분기'); await drive(start(id)); await R.closeOp(id, {}, { by: 'alice' }); age(HOUR); const open = await make('2분기'); assert.equal(w.place(), 'edge:e1'); await w.swap();
  assert.deepEqual([await drive(R.startPrecheck(open)), B.pre(open, w.key), w.place()], [['e9:1'], ['pending', ''], 'edge:e9']); await heirs(w, open, '점검');
  // 그 주소에서 아무 값도 통하지 않았다 — 그곳의 서버라고 할 근거가 없다
  w = await redone('x'); id = await make('거부'); await w.swap(); w.sv.acc.root = '사람이 바꾼 값'; await drive(R.startPrecheck(id)); assert.deepEqual([B.pre(id, w.key), w.place()], [['mismatch', 'budget'], 'edge:e1']);
  // 앞 회차는 등록이 다른 곳을 말해도 써 온 곳에서 이어 간다 — 등록이 말하지 않는 곳은 적지 않는다: 그 사이 만든 회차가 적은 곳을 앞 회차가 되돌리지 않는다
  const two = { vcA: 'e1', vcB: 'e2', vcC: 'e3', vcD: 'e1' }; w = await redone('idrac'); corps(two); id = await w.round('앞 회차'); await drive(start(id)); await R.closeOp(id, {}, { by: 'alice' }); age(HOUR); skew += HOUR; corps({ ...two, vcA: 'e3' }); const later = await make('뒤 회차', { kind: 'idrac', accounts: { device: 'root' } });
  assert.deepEqual([db.get('SELECT exec FROM op_targets WHERE op_id = ?', later).exec, w.place()], ['edge:e3', 'edge:e3']); assert.deepEqual([await drive(R.startVerify(id, { re: true })), w.place()], [['e1:1'], 'edge:e3']); assert.match(memo(id, w.key), /재검증 통과/);
  // 로그인됐다고 말하는 결과 — 점검 · 변경은 시도 줄로, 재검증은 계정의 답이나 거쳐 들어간 계정의 답으로 말한다
  for (const [res, want] of [[{ attempts: [{ result: 'reject' }, { result: 'ok' }] }, true], [{ attempts: [], accounts: [{ login: 'reject' }, { login: 'ok' }] }, true], [{ accounts: [{ login: 'unknown' }], via: { login: 'ok' } }, true], [{ attempts: [{ result: 'reject' }], accounts: [{ login: 'reject' }], via: { login: 'timeout' } }, false], [{}, false]]) assert.equal(R.loggedIn(res), want, JSON.stringify(res));
  // 규칙 하나 — 곳을 모르면(정하지 못했거나 말하지 않았으면) 아는 것을 지우지 않는다 · 엣지 이름은 소문자로 견준다 · 그 기록에만 적는다
  w = await redone('x'); await make('규칙');
  Rec.putRecord(db, 'bm:다른 서버', 'bm:다른 서버', { seat: { host: ipOf(1) }, corp: 'vcA', exec: 'edge:e1', name: 'x', port: 22 }, 1);
  for (const [exec, want] of [['none', 'edge:e1'], ['', 'edge:e1'], [undefined, 'edge:e1'], ['unverified', 'edge:e1'], ['edge:E9', 'edge:e9'], ['local', 'local']]) { Rec.putPlace(db, w.key, exec); assert.deepEqual([w.place(), Rec.recordOf(db, 'bm:다른 서버').place], [want, 'edge:e1'], String(exec)); }
});

/** 값을 보냈는데 답을 받지 못한 서버 한 대. */
const sentOnce = async () => { await fresh(); const b = bm(0); const sv = net.get('e1').get(ipOf(0)); const id = await ready('결과 모름'); sv.change = () => { sv.down = true; return 'lost'; }; await drive(start(id)); assert.deepEqual(tally(id), { sent: 1 }); sv.down = false; wipe(); return { b, sv, id, key: `bm:${b.id}` }; };

test('결과를 모르는 서버의 줄을 이 법인의 담당인지 모르는 엣지로 고쳤다 — 값을 보낸 엣지에서 결과를 확정하고 어디서 확인하는지 말한다. 막기만 하면 이 회차에도 새 회차에도 들지 못한다', async () => {
  const settle = async (w) => [await drive(R.startVerify(w.id, {})), st(w.id, w.key)]; const three = async (id) => [await ask(id), await ask(id, 're'), await ask(id, 'settle')];
  let w = await sentOnce(); edit(w.b.id, { agent: 'e3' }); assert.deepEqual(await three(w.id), ['exec-moved', 'exec-moved', 'edge:e1'], '확정하는 검증만이다'); assert.deepEqual([await settle(w), touched('e3'), await val(w.key, 'root')], [[['e1:1'], ['changed', '']], 0, w.sv.acc.root]);
  assert.match(await note(w.id), /서버 1대는 등록대로 실행할 곳\(엣지 e3\)이 그 서버의 법인을 맡는지 확인되지 않아 값을 보낸 곳\(엣지 e1\)에서 확인합니다 — 그곳을 쓸 수 없으면 등록에 적힌 엣지를 그 법인의 담당으로 정한 뒤\(법인을 적지 않은 등록이면 법인을 적은 뒤\) 다시 검증하고, 안 되면 서버에서 직접 확인하세요/); assert.doesNotMatch(await note(w.id), /담당이 바뀐|보내지 않았습니다/);
  // 보낸 엣지의 이름도 다른 법인으로 넘어갔다 — 이 법인의 확인된 담당에서. 그 이름의 엣지(이제 남의 망)로는 가지 않는다
  w = await sentOnce(); edit(w.b.id, { agent: 'e3' }); corps({ vcA: 'e9', vcB: 'e1', vcC: 'e3' }); assert.equal(await ask(w.id, 'settle'), 'exec-moved', '이 법인을 넘겨받은 e9 는 그때도 있던 엣지다 — 다른 센터일 수 있다'); bornEdge('e9'); net.set('e9', net.get('e1')); net.set('e1', net.get('e2')); assert.deepEqual([await ask(w.id, 'settle'), await settle(w), touched('e1'), touched('e3')], ['edge:e9', [['e9:1'], ['changed', '']], 0, 0]);
  assert.match(await note(w.id), /담당이 바뀐 서버 1대는 지금 담당\(엣지 e9\)에서 실행합니다/); assert.doesNotMatch(await note(w.id), /값을 보낸 곳/);
  // 갈 곳이 정말 없으면 보내지 않는다 — 그 까닭이 서버의 사유 칸에 있고, 고치면 확정된다
  w = await sentOnce(); const was = st(w.id, w.key); edit(w.b.id, { agent: 'e3' }); corps({ vcB: 'e1', vcC: 'e3' }); assert.deepEqual([await settle(w), w.sv.log, touched('e3')], [[[], ['sent', 'exec-moved']], [], 0]); assert.match(await note(w.id), /실행할 곳을 정할 수 없는 서버 1대에는 보내지 않았습니다/); assert.notEqual(was[1], 'exec-moved');
  corps({ vcA: 'e1', vcB: 'e2', vcC: 'e3' }); w.sv.down = true; assert.deepEqual(await settle(w), [['e1:1'], was], '갈 곳은 풀렸는데 아직 닿지 않는다 — 풀린 까닭을 거두고 앞의 사유로 돌아온다'); w.sv.down = false; assert.deepEqual(await settle(w), [['e1:1'], ['changed', '']]);
  // 줄이 값을 보낸 곳 그대로면 새 길을 만들지 않는다(줄을 고칠 일이다) · 엣지 칸을 비워도 중앙으로 가지 않는다 — 이어받은 새 엣지가 있으면 그곳이다
  w = await sentOnce(); corps({ vcA: 'e9', vcB: 'e1', vcC: 'e3' }); assert.deepEqual(await three(w.id), ['exec-moved', 'exec-moved', 'exec-moved']); edit(w.b.id, { agent: '' }); assert.deepEqual(await three(w.id), ['exec-moved', 'exec-moved', 'exec-moved']); bornEdge('e9'); assert.deepEqual(await three(w.id), ['edge:e9', 'edge:e9', 'edge:e9']);
  // 앞 판이 만든 회차의 줄에는 그때의 엣지 이름이 따로 없다 — 실행한 곳이 그 이름이다: 똑같이 막고 똑같이 확정한다(예전에는 다른 회사의 엣지로 고친 줄을 그대로 따라갔다)
  w = await sentOnce(); db.run("UPDATE op_targets SET ref = json_remove(ref, '$.agent') WHERE op_id = ?", w.id); edit(w.b.id, { agent: 'e3' }); assert.deepEqual(await three(w.id), ['exec-moved', 'exec-moved', 'edge:e1']); assert.deepEqual([await settle(w), touched('e3'), await val(w.key, 'root')], [[['e1:1'], ['changed', '']], 0, w.sv.acc.root]);
});

test('결과를 모르는 VM 의 vCenter 를 지우고 다른 번호로 다시 등록했다 — 값을 보낸 엣지에서 결과를 확정한다. 그 번호를 다른 vCenter 가 쓰면 어디로도 보내지 않는다', async () => {
  const vm = (vc) => ({ id: `${vc}:vm-1`, vcenterId: vc, name: 'app-1', hostName: 'app-1', ipAddress: ipOf(0), ipAddresses: [ipOf(0)], instanceUuid: 'iu-1', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: 'Rocky Linux 9 (64-bit)' });
  const see = (list, vms) => { store.snapshot = { ...store.snapshot, vcenters: list.map(([id, uuid]) => ({ id, status: 'connected', instanceUuid: uuid })), vms }; };
  const world = async (map) => { await fresh(); if (map) corps(map); see([['vcA', 'U-vcA'], ['vcB', 'U-vcB']], [vm('vcA')]); const sv = net.get('e1').get(ipOf(0)); const id = await ready('VM 결과 모름'); sv.change = () => { sv.down = true; return 'lost'; }; await drive(start(id)); assert.deepEqual(tally(id), { sent: 1 }); sv.down = false; wipe(); return { id, sv }; };
  let w = await world(); corps({ vcA2: 'e1', vcB: 'e2', vcC: 'e3' }); see([['vcA2', 'U-vcA'], ['vcB', 'U-vcB']], [vm('vcA2')]); assert.deepEqual([await ask(w.id), await ask(w.id, 're'), await ask(w.id, 'settle')], ['edge:e1', 'edge:e1', 'edge:e1'], '고유 번호가 같은 vCenter 의 지금 번호로 간다');
  assert.deepEqual([await drive(R.startVerify(w.id, {})), tally(w.id), await val('vm:vcA:vm-1', 'root')], [['e1:1'], { changed: 1 }, w.sv.acc.root]);
  // vCenter 는 그대로고 담당만 옮겼다(앞 엣지는 이제 다른 법인을 맡는다) — VM 은 vCenter 를 거쳐 가므로 지금 담당이 확정한다
  w = await world(); corps({ vcA: 'e9', vcB: 'e1', vcC: 'e3' }); net.set('e9', net.get('e1')); net.set('e1', net.get('e2')); assert.deepEqual([await ask(w.id), await ask(w.id, 're'), await ask(w.id, 'settle')], ['edge:e9', 'edge:e9', 'edge:e9']); assert.deepEqual([await drive(R.startVerify(w.id, {})), tally(w.id), touched('e1')], [['e9:1'], { changed: 1 }, 0]);
  // 앞 엣지는 그때 함께 맡던 다른 법인을 그대로 맡고 이 vCenter 만 옮겼다 — 이름은 같은 엣지지만 이 vCenter 는 이제 그 엣지를 거치지 않는다
  w = await world({ vcA: 'e1', vcB: 'e2', vcC: 'e3', vcD: 'e1' }); corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3', vcD: 'e1' }); net.set('e9', net.get('e1')); net.set('e1', net.get('e2')); assert.deepEqual([await ask(w.id), await ask(w.id, 're'), await ask(w.id, 'settle')], ['edge:e9', 'edge:e9', 'edge:e9']); assert.deepEqual([await drive(R.startVerify(w.id, {})), tally(w.id), touched('e1')], [['e9:1'], { changed: 1 }, 0]);
  w = await world(); corps({ vcA2: 'e9', vcB: 'e1', vcC: 'e3' }); assert.equal(await ask(w.id, 'settle'), 'exec-moved', '그 이름이 다른 법인으로 넘어갔다'); see([['vcA2', 'U-vcA'], ['vcB', 'U-vcB']], [vm('vcA2')]); assert.equal(await ask(w.id, 'settle'), 'edge:e9', '목록을 받으면 그 vCenter 의 지금 번호와 담당을 안다'); assert.equal(await ask(w.id), 'edge:e9'); corps({ vcA: 'e1', vcB: 'e2', vcC: 'e3' }); see([['vcA', 'U-새-vCenter']], []); assert.equal(await ask(w.id, 'settle'), 'other-server'); assert.deepEqual([await drive(R.startVerify(w.id, {})), touched('e1'), st(w.id, 'vm:vcA:vm-1')], [[], 1, ['sent', 'other-server']]);
  db.run("UPDATE op_targets SET exec = 'local' WHERE op_id = ?", w.id); corps({ vcB: 'e2' }); see([], []); assert.equal(await ask(w.id, 'settle'), 'exec-none', '중앙이 직접 맡던 vCenter 의 등록이 사라졌다 — 접속할 계정도 함께 사라졌다');
});

test('iDRAC 의 법인(vCenter) 등록이 사라졌다 — 엣지가 바꾸던 장비를 중앙이 본사 망의 같은 주소에서 대신하지 않는다. 보낸 값의 결과만 그 엣지에서 확정하고, 줄의 법인을 고치면 그 줄대로 간다', async () => {
  const three = async (id) => [await ask(id), await ask(id, 're'), await ask(id, 'settle')]; const dev = (vcenterId, id = 'd1') => { const r = Idr.addServer({ id, name: 'idrac-1', host: 'https://10.0.9.1', username: 'root', password: 'x', vcenterId }); assert.ok(r.ok !== false, r.reason); }; const box1 = () => make('장비', { kind: 'idrac', accounts: { device: 'root' } });
  await fresh(); dev('vcA'); let id = await box1(); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']); corps({ vcA2: 'e1', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1'], '새로 맡은 번호가 같은 vCenter 인지 아직 몰라도(첫 수집 전) 토큰이 그대로면 그 엣지다');
  store.snapshot = { ...store.snapshot, vcenters: [{ id: 'vcA2', status: 'connected', instanceUuid: 'U-vcA' }] }; assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1'], '같은 vCenter 다 — 써 온 엣지에서 계속한다'); corps({ vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1'], '등록을 지우기만 했다');
  corps({ vcA2: 'e9', vcB: 'e1', vcC: 'e3' }); assert.deepEqual(await three(id), ['exec-moved', 'exec-moved', 'exec-moved'], '그 엣지의 이름도 넘어갔다'); bornEdge('e9'); assert.deepEqual(await three(id), ['edge:e9', 'edge:e9', 'edge:e9'], '새 엣지가 그 vCenter(지금 번호)를 이어받았다'); corps({ vcA2: 'e1', vcB: 'e2', vcC: 'e3' });
  assert.equal(Idr.updateServer('d1', { vcenterId: 'vcA2' }).ok, true); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']); assert.equal(Idr.updateServer('d1', { vcenterId: '' }).ok, true); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1'], '법인 칸을 비웠다 — 등록이 말한 것이 없다. 중앙으로 가면 본사 망의 같은 주소 장비다(7차 재현)');
  Idr.removeServer('d1'); assert.deepEqual(await three(id), ['reg-gone', 'reg-gone', 'edge:e1']); { const old = db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg; db.run("UPDATE ops SET cfg = json_remove(cfg, '$.edges') WHERE id = ?", id); R._resetRunnerForTest(); R._setExecNowForTest(); await R.recover(); assert.equal(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg === old, false); assert.deepEqual((await O.opRow(id)).cfg.edges.map((e) => e.join('/')).sort(), ['e1/vcA2/u-vca', 'e2/vcB/', 'e3/vcC/', 'e9//'], '앞 판이 만든 iDRAC 회차에도 적는다 — 맡은 법인이 없는 이름까지'); }
  await fresh(); dev('vc-없는-법인'); id = await box1(); assert.deepEqual(await three(id), ['local', 'local', 'local'], '처음부터 중앙이 맡던 장비');
});

test('엣지를 적지 않은 줄과 적은 줄 — 새 회차에는 그 이름이 적혀 있고, 앞 판이 만든 회차에는 없어 줄의 종류로 안다: 어느 쪽이든 같은 답이다', async () => {
  const older = (id) => db.run("UPDATE op_targets SET ref = json_remove(ref, '$.agent', '$.reg', '$.vcUuid', '$.vcAddr', '$.vmUuid') WHERE op_id = ?", id); const three = async (id) => [await ask(id), await ask(id, 're'), await ask(id, 'settle')];
  /** 새 회차의 줄과 앞 판의 줄로 한 번씩 묻는다 */ const both = async (id, want, what) => { assert.deepEqual(await three(id), want, `${what} — 새 회차`); const refs = db.all('SELECT key, ref FROM op_targets WHERE op_id = ?', id); older(id); assert.deepEqual(await three(id), want, `${what} — 앞 판의 회차`); for (const r of refs) db.run('UPDATE op_targets SET ref = ? WHERE op_id = ? AND key = ?', r.ref, id, r.key); };
  const TWO = { vcA: 'e1', vcB: 'e2', vcC: 'e3', vcD: 'e1' }; const MOVED = { ...TWO, vcA: 'e9' };   // e1 이 이 법인만 넘기고 vcD 는 그대로 맡는다
  // 중앙이 붙던 서버 등록부의 줄
  await fresh(); const own = bm(0, { agent: '' }); let id = await make('중앙이 붙던 줄'); await both(id, ['local', 'local', 'local'], '그대로'); edit(own.id, { agent: 'e2' }); await both(id, ['exec-moved', 'exec-moved', 'local'], '다른 회사의 엣지로 잘못 고쳤다'); edit(own.id, { agent: 'e1' }); await both(id, ['edge:e1', 'edge:e1', 'edge:e1'], '이 법인의 담당으로 고쳤다');
  // iDRAC — 등록을 지웠고 그 법인은 다른 엣지가 맡는다
  await fresh(); corps(TWO); assert.ok(Idr.addServer({ id: 'd1', name: 'idrac-1', host: 'https://10.0.9.1', username: 'root', password: 'x', vcenterId: 'vcA' }).ok !== false); id = await make('장비', { kind: 'idrac', accounts: { device: 'root' } }); Idr.removeServer('d1'); corps(MOVED); await both(id, ['reg-gone', 'reg-gone', 'edge:e1'], '법인을 거쳐 가던 장비 — 값을 보낸 엣지가 살아 있다');
  // 엣지를 적지 않은 추가 대상 — 담당이 어긋난 동안에는 실행한 엣지로도 보내지 않는다
  const extra = async (o) => { await fresh(); corps(TWO); await V.addExtra([{ corp: 'vcA', kind: 'bm-linux', name: 'srv-0', host: ipOf(0), port: 22, ...o }]); const x = await make('추가 대상'); assert.equal(await ask(x), 'edge:e1', '전제'); return x; }; const gone = async () => { await V.removeExtra(db.get('SELECT id FROM extra_targets').id); };
  id = await extra({}); fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(TWO).map(([x, who], i) => ({ id: x, name: x, host: `https://10.1.0.${i + 1}`, collectMode: 'site', remoteAgent: who, ...(x === 'vcA' ? {} : { managedBy: 'corp', corpAgent: who }) })) })); INV.setInventory('vcA', { vcenter: { id: 'vcA', status: 'connected' }, vms: [], hosts: [], datastores: [] }, 'e7', clockNow(), { verified: true }); await both(id, ['exec-conflict', 'exec-conflict', 'edge:e1'], '담당이 어긋났다 — 값을 보낸 엣지의 이름은 그대로라 결과만 거기서 확정한다'); noInv(); corps(MOVED); await both(id, ['edge:e1', 'edge:e1', 'edge:e1'], '그때도 있던 엣지가 이 법인을 맡게 됐다 — 써 온 엣지에서 계속한다'); bornEdge('e9'); await both(id, ['edge:e9', 'edge:e9', 'edge:e1'], '새 엣지가 이 법인을 이어받았다 — 보낸 값의 결과는 보낸 엣지가 살아 있으면 거기서 확정한다');
  await gone(); await both(id, ['reg-gone', 'reg-gone', 'edge:e1'], '지웠다 — 값을 보낸 엣지가 살아 있다');
  // 엣지를 적은 추가 대상 — 법인의 담당이 아니라 그 엣지다. 그 이름이 다른 회사로 넘어갔으면 이 법인의 지금 담당, 그것도 없으면 가지 않는다
  id = await extra({ agent: 'e1' }); corps(MOVED); await both(id, ['edge:e1', 'edge:e1', 'edge:e1'], '줄이 있다'); await gone(); await both(id, ['reg-gone', 'reg-gone', 'edge:e1'], '지웠다'); corps({ vcA: 'e9', vcB: 'e1', vcC: 'e3' }); await both(id, ['reg-gone', 'reg-gone', 'exec-moved'], '그 이름이 다른 회사로 넘어갔다'); bornEdge('e9'); await both(id, ['reg-gone', 'reg-gone', 'edge:e9'], '이 법인을 이어받은 새 엣지가 있다'); corps({ vcB: 'e1', vcC: 'e3' }); await both(id, ['reg-gone', 'reg-gone', 'exec-moved'], '이 법인의 담당도 없다');
  // 회차에 적힌 이름은 사람이 줄을 고친 뒤 그 엣지에서 점검까지 했어도 처음 것이다 — 한 회사인지 다시 모르게 되면 보내지 않는다
  await fresh(); groups({ kr: ['vcA', 'vcC'] }); const b = bm(0); net.set('e3', net.get('e1')); id = await make('둘째 엣지'); edit(b.id, { agent: 'e3' }); await drive(R.startPrecheck(id)); assert.deepEqual([db.get('SELECT exec FROM op_targets WHERE op_id = ?', id).exec, await ask(id)], ['edge:e3', 'edge:e3'], '전제'); DC.removeDatacenter('kr'); assert.equal(await ask(id), 'exec-moved');
});

test('한 법인의 두 센터가 같은 사설 주소를 쓴다 — VM 과 다른 엣지의 물리 서버는 저마다의 비밀번호로 재검증을 지나고 다음 회차에서도 들어간다', async () => {
  await fresh(); net.set('e4', site()); store.snapshot = { ...store.snapshot, vms: [{ id: 'vcA:vm-1', vcenterId: 'vcA', name: 'ga', hostName: 'ga', ipAddress: ipOf(0), ipAddresses: [ipOf(0)], instanceUuid: 'iu-1', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: 'Rocky Linux 9 (64-bit)' }] };
  const na = bm(0, { name: 'na', agent: 'e4' }); const keys = ['vm:vcA:vm-1', `bm:${na.id}`]; const real = () => [net.get('e1').get(ipOf(0)).acc.root, net.get('e4').get(ipOf(0)).acc.root]; const known = () => Promise.all(keys.map((k) => val(k, 'root')));
  const id = await ready('1분기'); assert.deepEqual([(await drive(start(id))).sort(), tally(id)], [['e1:1', 'e4:1'], { changed: 2 }]); assert.notEqual(...real()); assert.deepEqual(await known(), real());
  age(HOUR); wipe(); assert.deepEqual((await drive(R.startVerify(id, { re: true }))).sort(), ['e1:1', 'e4:1']); for (const k of keys) assert.match(memo(id, k), /재검증 통과/, k); await R.closeOp(id, {}, { by: 'alice' }); age(HOUR); wipe();
  const next = await ready('2분기'); assert.deepEqual(tally(next, 'pre_state'), { pending: 2 }); await drive(start(next)); assert.deepEqual([tally(next), await known()], [{ changed: 2 }, real()]);
});

/* ═══ 4. 법인을 적지 않은 줄 ═══ */

test('법인을 적지 않은 줄의 엣지를 한 회사의 둘째 엣지로 고쳐도 같은 서버다 — 원장의 지금 비밀번호를 이어받고, 앞의 열린 회차도 이어 간다', async () => {
  const world = async (g) => { await fresh(); if (g) groups(g); const b = bm(0, { vcenterId: '' }); const id = await ready('첫 회차'); await drive(start(id)); assert.deepEqual(tally(id), { changed: 1 }); await R.closeOp(id, {}, { by: 'alice' }); age(HOUR); net.set('e3', net.get('e1')); edit(b.id, { agent: 'e3' }); return { id, key: `bm:${b.id}`, b }; };
  // 도는 중인 회차 — 새 엣지로 이어서 끝난다
  await fresh(); groups({ kr: ['vcA', 'vcC'] }); const own = bm(0, { vcenterId: '' }); const open = await ready('열린 회차'); net.set('e3', net.get('e1')); edit(own.id, { agent: 'e3' }); assert.deepEqual([await drive(start(open)), tally(open), changed('e3')], [['e3:1'], { changed: 1 }, [ipOf(0)]]);
  let w = await world({ kr: ['vcA', 'vcC'] }); wipe();
  const next = await make('둘째 회차'); assert.deepEqual(db.all('SELECT key, corp, exec FROM op_targets WHERE op_id = ?', next).map((r) => ({ ...r })), [{ key: w.key, corp: 'vcC', exec: 'edge:e3' }]); await drive(R.startPrecheck(next)); assert.deepEqual([B.pre(next, w.key), net.get('e3').get(ipOf(0)).log], [['pending', ''], ['ssh:root/?']], '바꾼 값 하나로 들어간다');
  const rec = () => { const r = Rec.recordOf(db, w.key); return [r.corp, r.place]; }; assert.deepEqual(rec(), ['vcA', 'edge:e3'], '기록의 법인은 짐작한 것으로 덮지 않는다'); assert.equal(db.get('SELECT COUNT(*) AS n FROM recs').n, 1);
  age(HOUR); wipe(); assert.deepEqual(await drive(R.startVerify(w.id, { re: true })), ['e3:1']); assert.match(memo(w.id, w.key), /재검증 통과/, '앞 회차의 줄은 앞 법인 · 앞 엣지를 적고 있다');
  // 법인을 채워도 · 앞 엣지로 되돌려도 · 셋째 엣지로 옮겨도 한 기록이다
  const find = async () => (await T.recordFinder(db, 'os'))(w.key, lineOf(w.b.id)); edit(w.b.id, { vcenterId: 'vcA' }); assert.equal(await find(), w.key); edit(w.b.id, { vcenterId: '', agent: 'e1' }); assert.equal(await find(), w.key);
  corps({ vcA: 'e1', vcB: 'e2', vcC: 'e3', vcD: 'e4' }); DC.setVcenterDatacenter('vcD', 'kr'); edit(w.b.id, { agent: 'e4' }); assert.equal(await find(), w.key); edit(w.b.id, { agent: 'e2' }); assert.equal(await find(), `${w.key}~2`, '다른 회사의 엣지');
  // 묶음이 다르거나 모르면 — 다른 회사의 같은 주소일 수 있다: 앞 서버의 비밀번호를 그리로 보내지 않는다
  for (const g of [null, { kr: ['vcA'], pl: ['vcC'] }]) { w = await world(g); wipe(); const n = await make('둘째 회차'); assert.equal(db.get('SELECT key FROM op_targets WHERE op_id = ?', n).key, `${w.key}~2`); await drive(R.startPrecheck(n)); assert.equal(net.get('e3').get(ipOf(0)).log.includes('ssh:root/?'), false); assert.equal(await ask(w.id, 're'), 'other-server'); }
  // 법인을 **적은** 줄은 짐작하지 않는다 — 법인과 엣지를 함께 고친 것은 한 묶음이어도 다른 서버다
  await fresh(); groups({ kr: ['vcA', 'vcC'] }); const typed = bm(0); await make('적은 줄'); edit(typed.id, { vcenterId: 'vcC', agent: 'e3' }); assert.equal((await T.recordFinder(db, 'os'))(`bm:${typed.id}`, lineOf(typed.id)), `bm:${typed.id}~2`);
});

test('같은 번호의 기록이 여럿이면 그 가운데 맞는 것 · 짐작한 법인으로도 이미 맞는 것이 먼저다', async () => {
  await fresh(); groups({ kr: ['vcA', 'vcC'] }); const b = bm(0, { vcenterId: '' }); const reg = `bm:${b.id}`; const host = ipOf(0); const seat = T.seatOfReg(reg, { host, port: 22, family: 'linux' });
  const put = (key, corp, place, at) => Rec.putRecord(db, key, reg, { seat, corp, exec: place, name: 'srv-0', port: 22 }, at); const find = async () => (await T.recordFinder(db, 'os'))(reg, lineOf(b.id)); edit(b.id, { agent: 'e3' });
  put(reg, 'vcA', 'edge:e1', 1); assert.equal(await find(), reg); put(`${reg}~2`, 'vcC', 'edge:e3', 2); assert.equal(await find(), `${reg}~2`, '짐작한 법인 · 엣지 그대로의 기록이 있다'); db.run('DELETE FROM recs WHERE key = ?', `${reg}~2`);
  put(`${reg}~2`, 'vcA', 'edge:e7', 9); assert.equal(await find(), `${reg}~2`, '둘 다 한 묶음이면 가장 최근에 쓴 것'); put(`${reg}~3`, 'vcB', 'edge:e2', 20); assert.equal(await find(), `${reg}~2`, '다른 묶음의 기록은 보지 않는다');
  const other = { ...seat, host: '10.0.0.200', spot: 'p\n10.0.0.200\n22' }; db.run('DELETE FROM recs'); Rec.putRecord(db, reg, reg, { seat: other, corp: 'vcA', exec: 'edge:e1', name: 'srv-0', port: 22 }, 1); assert.equal(await find(), `${reg}~2`, '주소가 다르면 한 묶음이어도 다른 서버다');
});

test('저장 계정의 자리도 같은 규칙이다 — 한 회사의 둘째 엣지로 옮긴 줄은 아직 그 서버의 것이고, 다른 회사 · 모르는 묶음이면 아니다', async () => {
  const stays = async (g, line, was = { corp: 'vcA', place: 'edge:e1' }) => { await fresh(); if (g) groups(g); return (await T.placeFinder()).stays('bm:', { host: ipOf(0), vcenterId: '', agent: 'e1', ...line }, was); };
  const kr = { kr: ['vcA', 'vcC'], pl: ['vcB'] }; assert.deepEqual([await stays(kr, {}), await stays(kr, { agent: 'e3' }), await stays(null, { agent: 'e3' }), await stays(kr, { agent: 'e2' }), await stays(kr, { agent: 'e3', vcenterId: 'vcC' }), await stays(kr, { agent: 'e3', vcenterId: 'vcA' })], [true, true, false, false, false, true]);
  assert.equal(await stays(kr, { agent: 'e3' }, { corp: '', place: 'edge:e1' }), true, '회차가 법인을 모르던 서버'); await fresh(); assert.deepEqual((await T.placeFinder()).at('bm:', { host: ipOf(0), agent: 'e3', vcenterId: '' }), { corp: 'vcC', place: 'edge:e3' });
});

test('앞 담당이 ‘저장하지 못함’ 이라고 한 서버를 다른 엣지가 확인한 뒤 담당이 돌아왔다 — 재검증을 누르기 전에도 그 엣지에 옛 비밀번호가 남은 것을 말하고(회차의 줄에는 마지막으로 실행한 엣지가 적혀 있다), 재검증하면 사라진다', async () => {
  const U = await import('../src/pwrotate/unsaved.js'); await fresh({ credSync: true }); const b = bm(0); const id = await ready('돌아옴'); const key = `bm:${b.id}`; const seen = async () => { U.forgetView(id); return (await O.opView(id)).unsaved; };
  const saves = (bad) => (agent, job) => (job.args.credSync === true && job.kind !== 'precheck' ? { credsync: { updated: agent === bad ? 0 : 1, skipped: 0, failed: agent === bad ? 1 : 0, reasons: agent === bad ? { 'write-failed': 1 } : {}, unsaved: agent === bad ? [{ key, account: 'root', code: 'write-failed' }] : [] } } : {});
  assert.deepEqual(await drive(start(id), undefined, saves('e1')), ['e1:1']); assert.equal((await seen()).edge, 1, '전제'); net.get('e2').get(ipOf(0)).acc.root = await val(key, 'root');
  corps({ vcA: 'e2', vcC: 'e3' }); edit(b.id, { agent: 'e2' }); age(HOUR); assert.deepEqual(await drive(R.startVerify(id, { re: true }), undefined, saves('')), ['e2:1']); assert.equal((await seen()).left, 0);
  corps({ vcA: 'e1', vcC: 'e3' }); edit(b.id, { agent: 'e1' }); assert.equal(db.get('SELECT exec FROM op_targets WHERE op_id = ?', id).exec, 'edge:e2', '전제 — 아직 실행하지 않았다'); const u = await seen(); assert.deepEqual([u.edge, u.left], [1, 1]); assert.match((await U.unsavedOf(await O.opRow(id))).get(key).notes.join(), /저장 계정 갱신 실패\(법인 엣지 e1 — 등록부에 쓰지 못함\)/);
  age(HOUR); assert.deepEqual(await drive(R.startVerify(id, { re: true }), undefined, saves('')), ['e1:1']); assert.equal((await seen()).left, 0);
});

/* ═══ 5. 써 온 곳이 기본이다 — 등록이 분명히 다른 곳을 말했을 때만 옮긴다(7차 반증) ═══ */

const three = async (id, i = 0) => [await ask(id, '', i), await ask(id, 're', i), await ask(id, 'settle', i)];
const idracOf = (vcenterId, id = 'd1') => { const r = Idr.addServer({ id, name: 'idrac-1', host: 'https://10.0.9.1', username: 'root', password: 'x', vcenterId }); assert.ok(r.ok !== false, r.reason); };
const device = () => make('장비', { kind: 'idrac', accounts: { device: 'root' } });
const extraOf = async (o = {}) => { await V.addExtra([{ corp: 'vcA', kind: 'bm-linux', name: 'srv-0', host: ipOf(0), port: 22, ...o }]); };
/** 앞 판(v3.140)이 만든 회차 — 그 판의 줄에는 엣지 칸이 없고 엣지 목록도 없다. 포탈을 다시 켜면 채운다. */
const asOld = async (id) => { db.run("UPDATE op_targets SET ref = json_remove(ref, '$.agent', '$.reg', '$.vcUuid', '$.vcAddr', '$.vmUuid') WHERE op_id = ?", id); db.run("UPDATE ops SET cfg = json_remove(cfg, '$.edges') WHERE id = ?", id); R._resetRunnerForTest(); R._setExecNowForTest(); await R.recover(); };

test('둘째 센터의 엣지를 갈아 끼웠는데 담당을 잠시 모르는 동안 — 결과를 확정하는 검증이 같은 법인의 다른 센터로 가지 않는다: 줄을 고쳤으면 그 새 엣지에서, 고치지 않았으면 써 온 엣지에서 기다린다', async () => {
  // 법인 A 의 두 센터: e1(담당) · e4(곁 엣지). 같은 사설 주소의 서버가 두 센터에 있다
  const world = async () => { await fresh(); net.set('e4', site()); const b = bm(0, { agent: 'e4' }); const sv = net.get('e4').get(ipOf(0)); const id = await ready('둘째 센터'); sv.change = () => { sv.down = true; return 'lost'; }; await drive(start(id)); assert.deepEqual([tally(id), db.get('SELECT exec FROM op_targets WHERE op_id = ?', id).exec], [{ sent: 1 }, 'edge:e4'], '전제'); sv.down = false; wipe(); bornEdge('e8'); net.set('e8', net.get('e4')); net.delete('e4'); return { id, b, sv }; };
  const dark = () => fs.writeFileSync(VCS, JSON.stringify({ vcenters: ['vcA', 'vcB', 'vcC'].map((id, i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, collectMode: 'site', ...(id === 'vcB' ? {} : { managedBy: 'corp', remoteAgent: id === 'vcA' ? 'e1' : 'e3', corpAgent: id === 'vcA' ? 'e1' : 'e3' }) })) }));
  let w = await world(); dark(); assert.deepEqual(await three(w.id), ['edge:e4', 'edge:e4', 'edge:e4'], '줄이 그대로면 써 온 엣지다'); corps({ vcA: 'e1', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(w.id), ['edge:e4', 'edge:e4', 'edge:e4']);
  w = await world(); edit(w.b.id, { agent: 'e8' }); dark(); assert.deepEqual(await three(w.id), ['edge:e8', 'edge:e8', 'edge:e8']);
  assert.deepEqual([await drive(R.startVerify(w.id, {})), touched('e1'), tally(w.id), await val(`bm:${w.b.id}`, 'root')], [['e8:1'], 0, { changed: 1 }, w.sv.acc.root], '다른 센터의 같은 주소 서버에 새 비밀번호를 넣어 보지 않는다');
  // 추가 대상은 고칠 수 없어 지웠다 새 엣지로 다시 넣는다 — 같은 서버다. 그때도 있던 엣지로 넣은 것은 다른 센터의 서버일 수 있다
  for (const [to, want] of [['e8', ['edge:e8', 'edge:e8', 'edge:e8']], ['e1', ['reg-gone', 'reg-gone', 'edge:e4']]]) { await fresh(); await extraOf({ agent: 'e4' }); const id = await make('추가 대상'); await V.removeExtra(db.get('SELECT id FROM extra_targets').id); bornEdge('e8'); await extraOf({ agent: to }); assert.deepEqual(await three(id), want, to); }
  // 새 엣지로 다시 등록하며 법인을 적지 않은 줄은 같은 서버라고 하지 않는다 — 적으면 이어진다
  await fresh(); net.set('e4', site()); const b = bm(0, { agent: 'e4' }); const id = await make('다시 등록'); drop(b.id); bornEdge('e8'); const n = bm(0, { agent: 'e8', vcenterId: '' }); assert.deepEqual(await three(id), ['reg-gone', 'reg-gone', 'edge:e4']); drop(n.id); bm(0, { agent: 'e8' }); assert.deepEqual(await three(id), ['edge:e8', 'edge:e8', 'edge:e8']);
});

test('줄을 지웠고 이 법인의 담당이 그때도 있던 다른 엣지로 옮겨 갔다 — 그 엣지의 망에서 ‘검증됨’ 으로 적지 않는다', async () => {
  const w = await sentOnce(); drop(w.b.id); net.set('e4', site()); for (const s of net.get('e4').values()) s.acc.root = await val(w.key, 'root', 'plan') || w.sv.acc.root;   // 모두 같은 새 비밀번호를 쓰는 다른 센터
  corps({ vcA: 'e4', vcB: 'e2', vcC: 'e3' }); assert.equal(await ask(w.id, 'settle'), 'edge:e1'); assert.deepEqual([await drive(R.startVerify(w.id, {})), net.get('e4').get(ipOf(0)).log, tally(w.id)], [['e1:1'], [], { changed: 1 }]);
});

test('법인 칸이나 엣지 칸을 비운 것은 다른 곳을 말한 것이 아니다 — 변경 · 재검증 · 결과 확정 모두 써 온 엣지에서 하고, 어디서 하는지 회차에 말한다', async () => {
  // 서버 등록부
  await fresh(); const b = bm(0); const id = await ready('칸을 비움'); edit(b.id, { agent: '' }); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']); assert.deepEqual([await drive(start(id)), changed('중앙'), changed('e1')], [['e1:1'], [], [ipOf(0)]]);
  assert.match(await note(id), /등록대로면 중앙에서 할 서버 1대는 이 회차가 써 온 곳\(엣지 e1\)에서 이어서 합니다 — 그곳을 쓸 수 없으면 이 회차를 닫은 뒤 새 회차를 만드세요\(새 회차는 등록대로 합니다\)/); assert.doesNotMatch(await note(id), /담당이 바뀐/);
  wipe(); assert.deepEqual([await drive(R.startVerify(id, { re: true })), touched('중앙'), tally(id)], [['e1:1'], 0, { changed: 1 }]);
  let w = await sentOnce(); edit(w.b.id, { agent: '' }); assert.deepEqual([await drive(R.startVerify(w.id, {})), touched('중앙'), tally(w.id)], [['e1:1'], 0, { changed: 1 }]); assert.match(await note(w.id), /써 온 곳\(엣지 e1\)에서 이어서 합니다 — 그곳을 쓸 수 없으면 서버에서 직접 확인하세요/);
  // iDRAC — 비우거나, 지금 없는 법인이다
  await fresh(); idracOf('vcA'); const dev = await device(); for (const v of ['', 'vc-없는-법인']) { assert.equal(Idr.updateServer('d1', { vcenterId: v }).ok, true); assert.deepEqual(await three(dev), ['edge:e1', 'edge:e1', 'edge:e1'], v); }
  // 다른 법인을 새로 적었다 — 법인도 곳도 달라졌으니 다른 망의 같은 주소다: 보내지 않는다. 이미 보낸 값의 결과는 보낸 곳에서 확정한다
  await fresh(); idracOf('vcA'); const moved = await device(); assert.equal(Idr.updateServer('d1', { vcenterId: 'vcC' }).ok, true); assert.deepEqual(await three(moved), ['other-server', 'other-server', 'edge:e1']);
  // 처음에 법인을 몰라 중앙이 하던 장비에 법인을 적었다
  await fresh(); idracOf(''); const own = await device(); assert.deepEqual(await three(own), ['local', 'local', 'local'], '전제'); assert.equal(Idr.updateServer('d1', { vcenterId: 'vcA' }).ok, true); assert.deepEqual(await three(own), ['edge:e1', 'edge:e1', 'local']);
  // 서버 등록부의 줄도 같다 — 엣지를 비우며 지금 없는 법인을 적었다
  await fresh(); const g = bm(0); const gone = await make('없는 법인'); edit(g.id, { agent: '', vcenterId: 'vc-없는-법인' }); assert.deepEqual(await three(gone), ['edge:e1', 'edge:e1', 'edge:e1']);
  // 엣지를 비우며 법인을 **새로** 적었어도(처음에는 어느 법인인지 몰랐다) 서버 등록부의 줄은 법인이 곳을 정하지 않는다 — 써 온 엣지다
  await fresh(); corps({ vcA: 'e1', vcB: 'e1', vcC: 'e3' }); const q = bm(0, { vcenterId: '' }); const blank = await make('법인을 모르던 줄'); assert.equal(db.get('SELECT corp FROM op_targets WHERE op_id = ?', blank).corp, '', '전제'); edit(q.id, { agent: '', vcenterId: 'vcA' }); assert.deepEqual(await three(blank), ['edge:e1', 'edge:e1', 'edge:e1']);
  // 아무것도 바뀌지 않은 회차 — 말할 것이 없다(중앙이 직접 붙는 줄 · 엣지의 줄)
  await fresh(); bm(0, { agent: '' }); bm(1); const same = await ready('그대로인 회차'); await drive(start(same)); assert.deepEqual([tally(same), await note(same)], [{ changed: 2 }, '']);
});

test('이 법인을 다른 곳이 맡게 됐다 — 회차 뒤에 토큰을 받은 새 엣지만 이어받는다. 그때도 있던 엣지 · 중앙이면 써 온 곳에서 계속한다', async () => {
  const S1 = ['edge:e1', 'edge:e1', 'edge:e1'];
  await fresh(); idracOf('vcA'); let id = await device(); corps({ vcA: 'e3', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), S1, '그때도 있던 엣지'); corps({ vcA: 'local', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), S1, '중앙');
  corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), S1, '회차 전에 토큰을 받은 엣지'); bornEdge('e9'); assert.deepEqual(await three(id), ['edge:e9', 'edge:e9', 'edge:e9'], '새 엣지 — 앞 엣지는 어디에서도 보이지 않는다');
  corps({ vcA: 'e9', vcB: 'e1', vcC: 'e3' }); assert.deepEqual(await three(id), ['edge:e9', 'edge:e9', 'edge:e9'], '앞 엣지의 이름은 남의 것이 됐다');
  // 그때 다른 법인을 맡던 엣지가 토큰만 다시 받았다 — 새 엣지가 아니다
  await fresh(); idracOf('vcA'); id = await device(); bornEdge('e3'); corps({ vcA: 'e3', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), S1);
  // 갈아 끼운 엣지를 회차가 도는 사이 또 갈았다 — 법인이 곳을 정하는 줄은 또 잇고, 엣지를 적던 줄은 그 줄을 고칠 일이다
  const twice = async (kind) => { await fresh(); if (kind === 'idrac') idracOf('vcA'); else bm(0); const op = await (kind === 'idrac' ? device() : make('두 번')); bornEdge('e8'); db.run("UPDATE op_targets SET exec = 'edge:e8' WHERE op_id = ?", op); if (kind !== 'idrac') edit(Reg.listBmServers()[0].id, { agent: '' }); bornEdge('e9'); corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); return op; };
  const all = (e) => [`edge:${e}`, `edge:${e}`, `edge:${e}`]; const gone = (e) => ['reg-gone', 'reg-gone', `edge:${e}`]; id = await twice('idrac'); assert.deepEqual(await three(id), all('e9'), '값을 보낸 엣지는 이제 없다 — 결과 확정도 이어받은 엣지에서');
  assert.equal(Idr.updateServer('d1', { vcenterId: '' }).ok, true); assert.deepEqual(await three(id), all('e9'), '법인 칸을 비웠다'); Idr.removeServer('d1'); assert.deepEqual(await three(id), gone('e9'), '줄을 지웠다'); assert.deepEqual(await three(await twice('bm')), all('e8'));
  // 추가 대상 — 엣지를 적지 않았으면 법인이 곳을 정한다. 엣지를 적은 줄 · 중앙이 하던 등록부의 줄에 사람이 적은 엣지는 이 법인의 담당이 아니라 곁 엣지였을 수 있다: 사라졌어도 담당이 이어받았다고 하지 않는다
  const on = (op, e) => db.run('UPDATE op_targets SET exec = ? WHERE op_id = ?', `edge:${e}`, op); const again = () => { bornEdge('e9'); corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); }; const wipeExtra = async () => { for (const x of db.all('SELECT id FROM extra_targets')) await V.removeExtra(x.id); };
  await fresh(); await extraOf(); id = await make('엣지를 적지 않은 추가 대상'); bornEdge('e8'); on(id, 'e8'); again(); assert.deepEqual(await three(id), all('e9')); await wipeExtra(); assert.deepEqual(await three(id), gone('e9'));
  await fresh(); await extraOf({ agent: 'e4' }); id = await make('곁 엣지의 추가 대상'); await wipeExtra(); bornEdge('e8'); await extraOf({ agent: 'e8' }); assert.deepEqual(await three(id), all('e8'), '전제 — 새 곁 엣지로 다시 등록했다'); on(id, 'e8'); again(); await wipeExtra(); assert.deepEqual(await three(id), gone('e8'));
  await fresh(); const mid = bm(0, { agent: '' }); id = await make('중앙이 하던 줄'); bornEdge('e8'); edit(mid.id, { agent: 'e8' }); assert.deepEqual(await three(id), ['edge:e8', 'edge:e8', 'edge:e8'], '전제 — 사람이 엣지를 적었다'); on(id, 'e8'); again(); drop(mid.id); assert.deepEqual(await three(id), gone('e8'));
  // 그 사이 앞 엣지의 이름까지 다른 법인의 것이 됐다 — 엣지를 적던 줄은 더 새로운 엣지로 저절로 옮기지 않는다(줄을 지웠어도)
  const gave = async (kind) => { await twice(kind); corps({ vcA: 'e9', vcB: 'e8', vcC: 'e3' }); return db.get('SELECT id FROM ops').id; }; assert.deepEqual(await three(await gave('idrac')), ['edge:e9', 'edge:e9', 'edge:e9']); const op = await gave('bm'); assert.deepEqual(await three(op), ['exec-moved', 'exec-moved', 'exec-moved']); drop(Reg.listBmServers()[0].id); assert.deepEqual(await three(op), ['reg-gone', 'reg-gone', 'exec-moved']);
  // 갈아 끼운 뒤 vCenter 까지 다른 번호로 다시 등록했다 — 같은 엣지가 그대로 맡는다(고유 번호로 안다). 이름이 회차의 목록에 없다고 막던 판은 iDRAC 줄의 법인을 새 번호로 고칠 때까지 멈췄다
  await fresh(); idracOf('vcA'); id = await device(); bornEdge('e8'); db.run("UPDATE op_targets SET exec = 'edge:e8' WHERE op_id = ?", id); corps({ vcA2: 'e8', vcB: 'e2', vcC: 'e3' }); store.snapshot = { ...store.snapshot, vcenters: [['vcA2', 'U-vcA'], ['vcB', 'U-vcB'], ['vcC', 'U-vcC']].map(([v, uuid]) => ({ id: v, status: 'connected', instanceUuid: uuid })) };
  assert.deepEqual(await three(id), ['edge:e8', 'edge:e8', 'edge:e8']); assert.equal(Idr.updateServer('d1', { vcenterId: 'vcA2' }).ok, true); assert.deepEqual(await three(id), ['edge:e8', 'edge:e8', 'edge:e8'], '줄을 고친 뒤에도');
  // 중앙이 직접 하던 추가 대상(앞 판이 만든 회차) — 그때도 이 법인을 맡던 엣지가 있었다: 그 엣지의 같은 주소는 다른 서버일 수 있다
  await fresh(); await extraOf(); id = await make('앞 판의 추가 대상'); db.run("UPDATE op_targets SET exec = 'local' WHERE op_id = ?", id); await asOld(id); assert.deepEqual(await three(id), ['local', 'local', 'local']);
  await drive(R.startPrecheck(id)); assert.deepEqual([changed('e1'), touched('e1'), touched('중앙')], [[], 0, 1], '중앙에서 점검했다'); assert.match(await note(id), /등록대로면 엣지 e1에서 할 서버 1대는 이 회차가 써 온 곳\(중앙\)에서 이어서 합니다/);
});

test('앞 판이 만든 회차 — 올린 뒤 처음 뜰 때 그때의 엣지 이름을 적어 두어, 새 엣지로 한 번 옮긴 뒤에도 같은 답이다', async () => {
  await fresh(); const list = [bm(0), bm(1, { vcenterId: '' })]; bm(2, { agent: '' }); const id = await ready('앞 판의 회차'); await asOld(id);
  assert.deepEqual(db.all("SELECT json_extract(ref, '$.wrote') AS w, json_type(ref, '$.agent') AS a FROM op_targets WHERE op_id = ? ORDER BY seq", id).map((r) => [r.w, r.a]), [['e1', null], ['e1', null], ['', null]]);
  bornEdge('e7'); net.set('e7', net.get('e1')); net.delete('e1'); corps({ vcA: 'e7', vcB: 'e2', vcC: 'e3' }); for (const b of list) edit(b.id, { agent: 'e7' });
  assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1), await ask(id, '', 2)], ['edge:e7', 'edge:e7', 'local']); db.run("UPDATE op_targets SET exec = 'edge:e7' WHERE op_id = ? AND exec = 'edge:e1'", id);
  assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1)], ['edge:e7', 'edge:e7'], '실행 위치를 고쳐 적은 뒤에도 — 법인을 적지 않은 줄까지'); assert.deepEqual([await drive(start(id)), tally(id)], [['e7:1', 'e7:1'], { changed: 3 }]);
  // 두 법인을 맡던 엣지의 줄(법인을 적지 않아 어느 쪽인지 모른다)도 같다 — 앞 엣지가 맡던 법인으로 새 엣지를 안다
  await fresh(); corps({ vcA: 'e1', vcB: 'e1', vcC: 'e3' }); const two = bm(0, { vcenterId: '' }); const id2 = await make('두 법인을 맡던 엣지'); await asOld(id2); assert.deepEqual({ ...db.get("SELECT corp, exec, json_extract(ref, '$.wrote') AS w FROM op_targets WHERE op_id = ?", id2) }, { corp: '', exec: 'edge:e1', w: 'e1' }, '전제');
  bornEdge('e7'); corps({ vcA: 'e7', vcB: 'e7', vcC: 'e3' }); edit(two.id, { agent: 'e7' }); assert.deepEqual(await three(id2), ['edge:e7', 'edge:e7', 'edge:e7']); db.run("UPDATE op_targets SET exec = 'edge:e7' WHERE op_id = ?", id2); assert.deepEqual(await three(id2), ['edge:e7', 'edge:e7', 'edge:e7'], '실행 위치를 고쳐 적은 뒤에도');
  // 두 번째 기동은 다시 적지 않는다
  R._resetRunnerForTest(); R._setExecNowForTest(); await R.recover(); assert.deepEqual(db.all("SELECT DISTINCT json_extract(ref, '$.wrote') AS w FROM op_targets WHERE op_id = ? ORDER BY w", id2).map((r) => r.w), ['e1']);
});

test('담당을 하나도 모르던 순간에 만들어졌거나 올린 회차 — 뒤에 분명해진 담당을 ‘이름이 넘어왔다’ 로 읽지 않는다. 그때 맡은 것을 알던 이름은 그대로 본다', async () => {
  await fresh(); pushed({ vcA: '', vcB: '' }); bm(0, { vcenterId: '' }); let id = await make('모르던 때'); assert.deepEqual((await O.opRow(id)).cfg.edges.map((e) => e.join('/')).sort(), ['/vcA/u-vca', '/vcB/u-vcb', 'e1//']); pushed({ vcA: 'e1', vcB: 'e2' }); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']);
  await fresh(); pushed({ vcA: 'e1', vcB: '' }); bm(0, { vcenterId: '' }); id = await make('하나만 알던 때'); pushed({ vcA: '', vcB: 'e1' }); assert.deepEqual(await three(id), ['exec-moved', 'exec-moved', 'exec-moved'], '그때 A 를 맡던 이름이 이제 B 만 맡는다'); pushed({ vcA: 'e1', vcB: 'e1' }); assert.equal(await ask(id), 'edge:e1');
  // 만들 때 실행할 곳을 정하지 못한 줄 — 써 온 곳이 없으니 등록대로다
  await fresh(); pushed({ vcA: '', vcB: '' }); idracOf('vcA'); id = await device(); assert.equal(db.get('SELECT exec FROM op_targets WHERE op_id = ?', id).exec, 'none', '전제'); assert.deepEqual(await three(id), ['exec-none', 'exec-none', 'exec-none']); pushed({ vcA: 'e1', vcB: 'e2' }); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']);
  // 견줄 목록이 아직 없는 회차(올린 뒤 처음 뜨기 전의 앞 판 회차) — 아무것도 단정하지 않고 적힌 곳 그대로다
  await fresh(); idracOf('vcA'); id = await device(); db.run("UPDATE ops SET cfg = json_remove(cfg, '$.edges') WHERE id = ?", id); bornEdge('e9'); corps({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']);
});

test('회차를 만들 때 담당을 모르던 법인의 엣지 이름을 다른 기계가 이어받았다 — 그 망의 같은 주소 서버로 보내지 않는다. 담당을 아직 모르면 기다리고, 같은 엣지가 다시 확인되면 이어서 끝난다', async () => {
  const same = (x) => [x, x, x]; const nameless = () => { for (const v of store.snapshot.vcenters) v.instanceUuid = ''; }; const world = async (o, map = { vcA: '', vcB: 'e2' }, bare = false) => { await fresh(); if (bare) nameless(); pushed(map); const b = bm(0, o); const id = await ready('모르던 때'); return { id, b }; };   // 중앙이 저장본을 잃은 사이에 만든 회차 — e1 이 법인 A 를 맡는 것을 모른다
  let w = await world(); assert.deepEqual(await three(w.id), same('edge:e1'), '담당을 모르는 것만으로는 막지 않는다'); bornEdge('e9'); bornEdge('e1'); assert.deepEqual(await three(w.id), same('exec-unverified'), '그 이름의 토큰이 새로 발급됐다 — 같은 기계인지 아직 모른다');
  pushed({ vcA: 'e9', vcB: 'e2' }); assert.deepEqual(await three(w.id), same('exec-moved'), '법인 A 는 새 엣지 e9 가 맡고, e1 은 다른 센터의 기계다'); await assert.rejects(start(w.id), stuck('exec-moved')); assert.equal(touched('e1'), 0);
  pushed({ vcA: 'e9', vcB: 'e1' }); assert.deepEqual(await three(w.id), same('exec-moved')); pushed({ vcA: 'e1', vcB: 'e2' }); assert.deepEqual([await three(w.id), await drive(start(w.id)), tally(w.id)], [same('edge:e1'), ['e1:1'], { changed: 1 }], '같은 기계의 토큰만 새로 발급한 것이었다');
  // 줄을 새 엣지로 고치면 그 줄대로다 — 그 엣지의 토큰이 새것인 것은 당연하다
  w = await world(); bornEdge('e9'); edit(w.b.id, { agent: 'e9' }); assert.deepEqual((await three(w.id)).slice(0, 2), ['edge:e9', 'edge:e9']); pushed({ vcA: 'e9', vcB: 'e2' }); assert.deepEqual((await three(w.id)).slice(0, 2), ['edge:e9', 'edge:e9']);
  // 법인을 적지 않은 줄 — 그때 담당을 모르던 법인 어느 것의 엣지였을 수 있다. 뒤에 법인을 적으면 그 법인으로 본다
  w = await world({ vcenterId: '' }); assert.equal(await ask(w.id), 'edge:e1'); bornEdge('e1'); assert.deepEqual(await three(w.id), same('exec-unverified')); pushed({ vcA: 'e1', vcB: 'e2' }); assert.deepEqual(await three(w.id), same('edge:e1')); pushed({ vcA: 'e9', vcB: 'e2' }); assert.deepEqual(await three(w.id), same('exec-moved'));
  edit(w.b.id, { vcenterId: 'vcA' }); assert.equal(await ask(w.id), 'exec-moved'); pushed({ vcA: 'e1', vcB: 'e2' }); assert.equal(await ask(w.id), 'edge:e1'); edit(w.b.id, { vcenterId: 'vcC' }); pushed({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); assert.equal(await ask(w.id), 'edge:e1', '그때 있지도 않던 법인을 적은 줄에는 견줄 것이 없다'); edit(w.b.id, { vcenterId: 'vcA' });
  nameless(); pushed({ vcA: 'e1', vcB: 'e2' }); assert.equal(await ask(w.id), 'edge:e1', 'vCenter 의 고유 번호를 몰라도 법인의 번호로 안다');
  // 두 법인을 모두 모르던 때 — 다른 법인을 맡는 것이 확인됐다고 이 법인의 엣지인 것은 아니다. 등록값과 자료를 올린 엣지가 어긋난 것도 확인된 것이 아니다
  for (const bare of [true, false]) { w = await world({}, { vcA: '', vcB: '' }, bare); bornEdge('e1'); pushed({ vcA: 'e9', vcB: 'e1' }); assert.deepEqual(await three(w.id), same('exec-moved'), `고유 번호를 ${bare ? '모름' : '앎'}`); } pushed({ vcA: 'e1', vcB: '' }); assert.deepEqual(await three(w.id), same('edge:e1'));
  fs.writeFileSync(VCS, JSON.stringify({ vcenters: [{ id: 'vcA', name: 'vcA', host: 'https://10.1.0.1', collectMode: 'site', remoteAgent: 'e1' }] })); INV.setInventory('vcA', { vcenter: { id: 'vcA', status: 'connected' }, vms: [], hosts: [], datastores: [] }, 'e9', clockNow(), { verified: true }); assert.deepEqual(await three(w.id), same('exec-moved'));
  // 그때 담당을 알던 법인의 곁 엣지 — 토큰을 새로 발급해도 그 엣지다. 그때 맡은 법인을 알던 이름도(다른 법인의 담당을 몰랐어도) 그대로 본다
  await fresh(); net.set('e4', site()); bm(0, { agent: 'e4' }); const id = await ready('곁 엣지'); bornEdge('e4'); assert.deepEqual(await three(id), same('edge:e4'));
  const own = (who) => { fs.writeFileSync(VCS, JSON.stringify({ vcenters: ['vcA', 'vcB', 'vcC'].map((x, i) => ({ id: x, name: x, host: `https://10.1.0.${i + 1}`, collectMode: 'site', ...(x === 'vcB' ? {} : { remoteAgent: 'e1' }) })) })); for (const x of ['vcA', 'vcC']) INV.setInventory(x, { vcenter: { id: x, status: 'connected' }, vms: [], hosts: [], datastores: [] }, who, clockNow(), { verified: true }); };
  await fresh(); noInv(); own('e1'); bm(0, { vcenterId: '' }); w = { id: await make('둘은 알던 때') }; assert.equal(db.get('SELECT corp FROM op_targets WHERE op_id = ?', w.id).corp, '', '전제 — 두 법인을 맡는 엣지라 법인을 짐작하지 못한다'); noInv(); own('e9'); assert.deepEqual(await three(w.id), same('edge:e1'), '토큰이 그대로다'); bornEdge('e1'); assert.deepEqual(await three(w.id), same('exec-moved'), '맡던 두 법인의 자료를 모두 다른 엣지가 올리는데 토큰까지 새것이다');
});

test('엣지 이름의 토큰을 새로 발급했다 — 그 토큰으로 법인의 자료를 한 번 올릴 때까지는 어느 기계인지 몰라 아무것도 보내지 않는다. 같은 기계면 다시 올린 뒤 이어서 끝나고, 다른 센터의 기계가 이어받았으면 그곳으로 가지 않는다', async () => {
  const SITE = { vcA: 'e1', vcB: 'e2' }; const HELD = 'exec-unverified'; const seat = (id, i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, collectMode: 'site' });
  // 담당을 아는 세 가지 길 — 올린 엣지로만 · 등록값(remoteAgent) · 법인 관리(corpAgent)
  const ways = { 올린엣지: () => pushed(SITE), 등록값: () => { pushed(SITE); fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.keys(SITE).map((id, i) => ({ ...seat(id, i), remoteAgent: SITE[id] })) })); }, 법인관리: () => { pushed(SITE); corps(SITE); } };
  const vm = (i) => ({ id: `vcA:vm-${i}`, vcenterId: 'vcA', name: `app-${i}`, hostName: `app-${i}`, ipAddress: ipOf(i), ipAddresses: [ipOf(i)], instanceUuid: `iu-${i}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: 'Rocky Linux 9 (64-bit)' });
  const asks = async (id, n) => { const out = []; for (let i = 0; i < n; i += 1) for (const mode of ['', 're', 'settle']) out.push(await ask(id, mode, i)); return [...new Set(out)]; };
  for (const [way, set] of Object.entries(ways)) {
    await fresh(); set(); store.snapshot = { ...store.snapshot, vms: [vm(2)] }; bm(0); bm(1, { vcenterId: '' }); await V.addExtra([{ corp: 'vcA', kind: 'bm-linux', name: 'ext-a', host: '10.0.0.9', port: 22, agent: '' }, { corp: 'vcA', kind: 'bm-linux', name: 'ext-b', host: '10.0.0.8', port: 22, agent: 'e1' }], { _vcenters: [{ id: 'vcA' }, { id: 'vcB' }] });
    net.get('e1').set('10.0.0.9', { acc: { root: C[0] }, log: [] }); net.get('e1').set('10.0.0.8', { acc: { root: C[0] }, log: [] }); const id = await ready(`토큰(${way})`); const n = db.get('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ?', id).n; assert.equal(n, 5, '전제 — 엣지를 적은 줄 둘 · 적지 않은 추가 대상 · 적은 추가 대상 · VM');
    assert.deepEqual(await asks(id, n), ['edge:e1'], `${way} — 전제`); bornEdge('e1'); assert.deepEqual(await asks(id, n), [HELD], `${way} — 새 토큰으로 아직 올리지 않았다`); await assert.rejects(start(id), stuck(HELD)); assert.deepEqual([touched('e1'), tally(id)], [0, { pending: 5 }]);
    pushes('vcB', 'e2'); assert.deepEqual(await asks(id, n), [HELD], '다른 엣지가 올린 것은 근거가 아니다'); pushes('vcA', 'e1'); assert.deepEqual(await asks(id, n), ['edge:e1']); await drive(start(id)); assert.deepEqual([tally(id), changed('e1').length], [{ changed: 5 }, 5], `${way} — 같은 기계였다`);
  }
  // iDRAC(법인이 곳을 정한다)도 같다. 관리자가 담당을 다시 지정하면 그것으로 확인된 것이다
  await fresh(); pushed(SITE); idracOf('vcA'); let id = await device(); bornEdge('e1'); assert.deepEqual(await three(id), [HELD, HELD, HELD]); skew += 1_000; assert.equal(INV.setInventoryOwner('vcA', 'e1').ok, true); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']);
  // 다른 센터의 기계가 이름을 이어받아 **자기 법인의 자료만** 올린다 — 이 법인은 아직 앞 이름의 것으로 보인다(중앙은 새 이름의 자료를 담당을 다시 정할 때까지 받지 않는다)
  await fresh(); pushed({ ...SITE, vcC: 'e3' }); store.snapshot = { ...store.snapshot, vms: [vm(2)] }; bm(0); bm(1, { vcenterId: '' }); id = await ready('다른 기계'); bornEdge('e1'); pushes('vcC', 'e1');
  const each = async () => [await three(id, 0), await three(id, 1), await three(id, 2)].map((l) => [...new Set(l)].join()); assert.deepEqual((await each()).sort(), ['exec-moved', 'exec-moved', HELD].sort(), '줄에 적힌 이름은 다른 법인의 것이 됐고, VM 은 그 vCenter 의 담당이 확인되지 않는다'); await assert.rejects(start(id)); assert.equal(touched('e1'), 0);
  // 두 법인을 맡던 엣지가 하나만 다시 올렸다 — 올린 법인의 서버부터 간다. 법인을 적지 않은 줄은 하나라도 올렸으면 그 엣지다
  await fresh(); pushed({ vcA: 'e1', vcB: 'e1' }); bm(0); bm(1, { vcenterId: 'vcB' }); bm(2, { vcenterId: '' }); id = await make('두 법인'); bornEdge('e1'); assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1), await ask(id, '', 2)], [HELD, HELD, HELD]); pushes('vcB', 'e1'); assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1), await ask(id, '', 2)], [HELD, 'edge:e1', 'edge:e1']);
  // vCenter 를 다른 번호로 다시 등록했어도 **지금 번호**의 자료로 본다(VM · 법인을 적지 않은 줄). 이름의 대소문자는 가리지 않는다
  const again = (list) => { pushed(Object.fromEntries(list.map(([v]) => [v, 'e1']))); store.snapshot = { ...store.snapshot, vcenters: list.map(([v, uuid]) => ({ id: v, status: 'connected', instanceUuid: uuid })) }; };
  await fresh(); pushed({ vcA: 'e1', vcB: 'e1' }); store.snapshot = { ...store.snapshot, vms: [vm(2)] }; bm(0, { vcenterId: '' }); id = await make('번호가 바뀐 vCenter'); again([['vcA2', 'U-vcA'], ['vcB2', 'U-vcB']]); assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1)], ['edge:e1', 'edge:e1']);
  bornEdge('e1'); assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1)], [HELD, HELD]); pushes('vcB2', 'e1'); assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1)].sort(), ['edge:e1', HELD].sort(), '물리 서버는 하나라도 올렸으면 그 엣지다 · VM 은 그 vCenter 의 자료여야 한다'); pushes('vcA2', 'E1'); assert.deepEqual([await ask(id, '', 0), await ask(id, '', 1)].map((x) => x.toLowerCase()), ['edge:e1', 'edge:e1']);
  await fresh(); pushed({ vcA: 'E1', vcB: 'e2' }); bm(0); id = await make('대소문자'); bornEdge('e1'); assert.equal(await ask(id), HELD);
  // 법인을 몰라 중앙이 하던 장비에 법인을 적었다 — 새로 적은 그 법인의 담당이 확인돼야 간다
  await fresh(); pushed(SITE); idracOf(''); id = await device(); assert.equal(await ask(id), 'local', '전제'); assert.equal(Idr.updateServer('d1', { vcenterId: 'vcA' }).ok, true); assert.equal(await ask(id), 'edge:e1'); bornEdge('e1'); assert.equal(await ask(id), HELD); pushes('vcA', 'e1'); assert.equal(await ask(id), 'edge:e1');
  // 갈아 끼운 엣지의 이름을 또 다른 기계가 이어받았다 — 써 온 엣지를 **이어받은 곳**도 지금 토큰으로 올린 뒤에야 확인된 담당이다: 등록을 지운 서버의 결과 확정 · 엣지를 적지 않은 줄 · 그 엣지로 고쳐 적은 줄. vCenter 번호가 바뀌었으면 지금 번호의 자료로 본다
  const heir = (vc = 'vcA') => { bornEdge('n2'); pushed({ [vc]: 'n2', vcB: 'e2' }); store.snapshot = { ...store.snapshot, vcenters: [{ id: vc, status: 'connected', instanceUuid: 'U-vcA' }, { id: 'vcB', status: 'connected', instanceUuid: 'U-vcB' }] }; };
  await fresh(); pushed(SITE); const lost = bm(0); id = await make('또 이어받음'); drop(lost.id); assert.equal(await ask(id, 'settle'), 'edge:e1', '전제'); heir(); assert.equal(await ask(id, 'settle'), 'edge:n2', '전제 — 갈아 끼운 엣지'); bornEdge('n2'); assert.equal(await ask(id, 'settle'), HELD); pushes('vcA', 'n2'); assert.equal(await ask(id, 'settle'), 'edge:n2');
  await fresh(); pushed(SITE); idracOf('vcA'); id = await device(); heir('vcA2'); assert.deepEqual(await three(id), ['edge:n2', 'edge:n2', 'edge:n2'], '전제 — 번호까지 바뀌었다'); bornEdge('n2'); assert.deepEqual(await three(id), [HELD, HELD, HELD]); pushes('vcB', 'n2'); assert.deepEqual(await three(id), [HELD, HELD, HELD]); pushes('vcA2', 'n2'); assert.deepEqual(await three(id), ['edge:n2', 'edge:n2', 'edge:n2']);
  await fresh(); pushed({ vcA: 'e1', vcD: 'e1', vcB: 'e2' }); const moved = bm(0, { vcenterId: '' }); id = await make('고쳐 적은 줄'); bornEdge('n2'); pushed({ vcA: 'n2', vcD: 'n2', vcB: 'e2' }); edit(moved.id, { agent: 'n2' }); assert.equal(await ask(id), 'edge:n2', '전제'); bornEdge('n2'); assert.equal(await ask(id), HELD, '이름이 다른 법인으로 넘어갔다고 하지 않는다 — 아직 모른다'); pushes('vcD', 'n2'); assert.equal(await ask(id), 'edge:n2', '하나라도 올렸으면 그 엣지다');
  // 회차를 만들 때 담당을 몰라 실행할 곳을 정하지 못한 장비 — 뒤에 알게 된 담당도 같다
  await fresh(); pushed({ vcA: '', vcB: 'e2' }); idracOf('vcA'); id = await device(); assert.ok(REASONS[await ask(id)], '전제 — 아직 모른다'); pushes('vcA', 'e1'); assert.equal(await ask(id), 'edge:e1', '전제'); bornEdge('e1'); assert.equal(await ask(id), HELD); pushes('vcA', 'e1'); assert.equal(await ask(id), 'edge:e1');
  // 토큰을 새로 받은 뒤에 만든 회차 — 줄에 적힌 엣지는 그 회차가 만들어질 때의 그 기계다: 자료를 다시 올리지 않는 엣지(수집을 끈 엣지)여도 간다. 기다리게 하면 새 회차를 만들어도 영영 막힌다(8차 재현).
  //  법인이 곳을 정하는 장비는 그 법인의 담당이 확인돼야 한다 — 등록값이 그 이름이면 그것으로, 올린 자료로만 알면 새 토큰으로 한 번 올린 뒤에
  await fresh(); pushed(SITE); bornEdge('e1'); skew += 1_000; bm(0); id = await make('뒤에 만든 회차'); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']);
  for (const [way, want] of [['올린엣지', HELD], ['등록값', 'edge:e1'], ['법인관리', 'edge:e1']]) { await fresh(); ways[way](); bornEdge('e1'); skew += 1_000; idracOf('vcA'); id = await device(); assert.deepEqual(await three(id), [want, want, 'edge:e1'], `${way} — 보낸 값의 결과는 늘 그 값을 보낸 엣지에서 확정한다`); pushes('vcA', 'e1'); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1'], way); }
  // 중앙에 자료가 없는 담당(등록값만 있다)도 같다 — 이름을 물려받은 다른 기계일 수 있다(8차 재현). 한 번 올리면 풀린다. 앞날로 적힌 발급 시각(시계가 뒤로 감)으로는 막지 않는다
  await fresh(); bm(0); id = await make('등록값만'); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']); bornEdge('e1'); assert.deepEqual(await three(id), [HELD, HELD, HELD]); pushes('vcA', 'e1'); assert.deepEqual(await three(id), ['edge:e1', 'edge:e1', 'edge:e1']); await fresh(); pushed(SITE); bm(0); id = await make('시계'); bornEdge('e1'); assert.equal(await ask(id), HELD); skew -= 5_000; assert.equal(await ask(id), 'edge:e1');
});

test('회차를 만들 때 담당을 모르던 vCenter 를 다른 번호로 다시 등록했다 — 고유 번호가 같으면 ‘이름이 넘어왔다’ 가 아니다(토큰을 새로 발급했어도). 다른 vCenter 면 토큰이 그대로일 때만 그 엣지다', async () => {
  const go = async (uuid) => {
    await fresh(); pushed({ vcA: '', vcB: 'e2' }); bm(0); const id = await make('번호를 바꿈'); pushed({ vcZ: 'e1', vcB: 'e2' });
    store.snapshot = { ...store.snapshot, vcenters: [{ id: 'vcZ', status: 'connected', instanceUuid: uuid }, { id: 'vcB', status: 'connected', instanceUuid: 'U-vcB' }] }; const a = await ask(id); bornEdge('e1'); const b = await ask(id); pushes('vcZ', 'e1'); return [a, b, await ask(id)];
  };
  assert.deepEqual([await go('U-vcA'), await go('U-other')], [['edge:e1', 'exec-unverified', 'edge:e1'], ['edge:e1', 'exec-moved', 'exec-moved']]);
});

test('vCenter 를 지우고 다른 번호로 다시 등록했다 — 엣지에는 **지금 번호**를 실어 보낸다(엣지는 그 번호로 자기 등록부에서 vCenter 를 찾는다). 도는 사이에 바뀌면 멈추고, 이어서 하면 끝난다', async () => {
  const vm = (vc, i) => ({ id: `${vc}:vm-${i}`, vcenterId: vc, name: `app-${i}`, hostName: `app-${i}`, ipAddress: ipOf(i), ipAddresses: [ipOf(i)], instanceUuid: `iu-${i}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: 'Rocky Linux 9 (64-bit)' });
  const see = (id, extra = []) => { store.snapshot = { ...store.snapshot, vcenters: [[id, 'U-vcA'], ['vcB', 'U-vcB'], ...extra].map(([v, uuid]) => ({ id: v, status: 'connected', instanceUuid: uuid })), vms: [0, 1].map((i) => vm(id, i)) }; };
  const refs = (id) => db.all("SELECT key, json_extract(ref, '$.vcenterId') AS vc, json_extract(ref, '$.reg') AS reg FROM op_targets WHERE op_id = ? ORDER BY seq", id).map((r) => [r.key, r.vc, r.reg]);
  await fresh(); see('vcA'); const id = await ready('번호가 바뀜'); const got = []; const said = (agent, job) => { got.push(...job.args.targets.map((t) => [agent, t.vcenterId, t.reg])); return {}; };
  let went = await drive(start(id), (n) => { if (n === 0) { corps({ vcA2: 'e1', vcB: 'e2', vcC: 'e3' }); see('vcA2'); skew += 2_000; } }, said);
  assert.deepEqual([went, got, tally(id)], [['e1:1'], [['e1', 'vcA', 'vm:vcA:vm-0']], { changed: 1, pending: 1 }], '같은 엣지라도 옛 번호로는 보내지 않는다'); assert.match(await note(id), /도는 사이에 실행할 곳이 바뀐 서버 1대에는 보내지 않았습니다/);
  got.length = 0; went = await drive(start(id), undefined, said); assert.deepEqual([went, got, tally(id)], [['e1:1'], [['e1', 'vcA2', 'vm:vcA2:vm-1']], { changed: 2 }]); assert.deepEqual(refs(id), [['vm:vcA:vm-0', 'vcA', 'vm:vcA:vm-0'], ['vm:vcA:vm-1', 'vcA2', 'vm:vcA2:vm-1']], '보낸 줄만 지금 번호로 고쳐 적는다 — 기록 번호는 그대로다');
  got.length = 0; await drive(R.startVerify(id, { re: true }), undefined, said); assert.deepEqual([got.map((x) => x[1]), tally(id)], [['vcA2', 'vcA2'], { changed: 2 }]);
  // 같은 vCenter 가 두 번 등록돼 있으면 회차가 써 온 엣지가 맡은 등록이다
  corps({ vcA3: 'e3', vcA2: 'e1', vcB: 'e2' }); see('vcA2', [['vcA3', 'U-vcA']]); db.run("UPDATE op_targets SET ref = json_set(ref, '$.vcenterId', 'vcA') WHERE op_id = ?", id); assert.equal(await ask(id), 'edge:e1'); corps({ vcA3: 'e3', vcB: 'e2' }); assert.equal(await ask(id), 'edge:e3', '남은 등록이 하나면 그것이다');
});

test('번호를 고쳐 적은 뒤 그 번호를 다른 vCenter 로 바꿨다 — 이 줄이 지금 쓰는 번호부터 본다: 처음 번호로 돌아가거나 멈추고, 그 번호가 가리키게 된 남의 VM 으로 가지 않는다', async () => {
  const see = (list) => { store.snapshot = { ...store.snapshot, vcenters: list.map(([id, uuid]) => ({ id, status: 'connected', instanceUuid: uuid })), vms: list.filter(([, u]) => u !== 'U-vcB').map(([vc]) => ({ id: `${vc}:vm-0`, vcenterId: vc, name: 'app-0', hostName: 'app-0', ipAddress: ipOf(0), ipAddresses: [ipOf(0)], instanceUuid: 'iu-0', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: 'Rocky Linux 9 (64-bit)' })) }; };
  await fresh(); see([['vcA', 'U-vcA'], ['vcB', 'U-vcB']]); const id = await make('번호가 두 번 바뀜'); const T1 = async (mode = '') => { const t = db.get('SELECT key, corp, exec, name, ref FROM op_targets WHERE op_id = ?', id); const a = (await T.execNow('os', (await O.opRow(id)).cfg.edges, (await O.opRow(id)).created_at))(t, mode); return [a.reason || a.exec, a.vc || '']; };
  corps({ vcA2: 'e1', vcB: 'e2', vcC: 'e3' }); see([['vcA2', 'U-vcA'], ['vcB', 'U-vcB']]); assert.deepEqual(await T1(), ['edge:e1', 'vcA2'], '새 번호로');
  db.run("UPDATE op_targets SET ref = json_set(ref, '$.vcenterId', 'vcA2', '$.reg', 'vm:vcA2:vm-0') WHERE op_id = ?", id); assert.deepEqual(await T1(), ['edge:e1', ''], '고쳐 적은 뒤에는 다시 고칠 것이 없다');
  // 같은 vCenter 가 두 번호로 등록돼 있다 — 지금 쓰는 번호를 그대로 쓴다(처음 번호로 되돌아가면 다른 엣지다)
  corps({ vcA: 'e3', vcA2: 'e1', vcB: 'e2' }); see([['vcA', 'U-vcA'], ['vcA2', 'U-vcA'], ['vcB', 'U-vcB']]); assert.deepEqual([await T1(), await T1('settle')], [['edge:e1', ''], ['edge:e1', '']]);
  // 처음 번호로 다시 등록했고, 고쳐 적은 번호는 다른 vCenter 의 것이 됐다
  corps({ vcA: 'e1', vcA2: 'e2', vcC: 'e3' }); see([['vcA', 'U-vcA'], ['vcA2', 'U-vcB']]); assert.deepEqual([await T1(), await T1('settle')], [['edge:e1', 'vcA'], ['edge:e1', 'vcA']], '번호를 돌려놓는다');
  // 고쳐 적은 번호만 남아 다른 vCenter 를 가리킨다 — 보낸 값의 결과도 그 VM 에서 찾지 않는다
  corps({ vcA2: 'e2', vcC: 'e3' }); see([['vcA2', 'U-vcB']]); assert.deepEqual([await T1(), await T1('re'), await T1('settle')], [['other-server', ''], ['other-server', ''], ['other-server', '']]);
});
