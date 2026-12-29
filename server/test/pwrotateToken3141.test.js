import './_isolateConfig.js';
/**
 * pwrotateToken3141.test.js — v3.141 8차 반증(8B-1~9 · 8G-2·3): 엣지 **이름**이 회차를 만들 때의 그 기계인가를 그 이름의 개별 토큰으로 가린다(`targets.sameEdgeOf` · `edgeWho`).
 *   맡은 법인이 어떻게 움직였는지로 짐작하던 앞 규칙은 막지 말 것을 막거나(새 vCenter 를 하나 맡기만 해도 막혔다) 보내지 말 것을 보냈다(이름을 물려받은 다른 회사의 엣지 · 둘째 센터의 곁 엣지).
 * 엣지마다 다른 망을 본다(같은 주소 · 다른 서버). 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwtoken3141', { source: 'live' });
const { E, O, R, V, X, db, C, HOUR, reset, val, plan, age } = B;
const T = await import('../src/pwrotate/targets.js');
const CS = await import('../src/pwrotate/credsync.js');
const Reg = await import('../src/bmstor/registry.js');
const Idr = await import('../src/idrac/registry.js');
const INV = await import('../src/central/inventory.js');
const AG = await import('../src/central/agentGpuGuestConfig.js');
const DC = await import('../src/datacenter/store.js');
const Tok = await import('../src/central/agentTokens.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
const { store } = await import('../src/store.js');
const emptySnap = store.snapshot; const clockNow = Date.now; let skew = 0;
after(() => { Date.now = clockNow; X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const VCS = path.join(B.tmp, 'vcenters.json');
/** 담당을 적는 두 길 — 법인 관리(corpAgent · 자료와 상관없이 그 엣지다) · 등록값(remoteAgent · 올린 엣지가 다르면 어긋난 법인이다). { 법인: 엣지 이름('' = 적지 않음 · 'local' = 중앙이 직접) } */
const WAYS = { 법인관리: (who) => ({ collectMode: 'site', managedBy: 'corp', corpAgent: who }), 등록값: (who) => ({ collectMode: 'site', ...(who ? { remoteAgent: who } : {}) }) };
let way = WAYS.법인관리;
const corps = (map) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, who], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, ...(who === 'local' ? { collectMode: 'direct' } : way(who)) })) }));
/** 그 엣지가 그 법인의 자료를 올렸다(개별 토큰 · own = false 면 공유 토큰) — 주인은 먼저 올린 엣지다. */
const pushes = (id, who, own = true) => INV.setInventory(id, { vcenter: { id, status: 'connected' }, vms: [], hosts: [], datastores: [] }, who, clockNow() + skew, { verified: own });
const noInv = () => { for (const { vcenterId } of INV.listInventory()) INV.dropInventory(vcenterId); };
/** 등록부 · 올린 자료를 함께 — { 법인: 담당 }. 자료는 모두 그 담당이 지금 토큰으로 올린 것이다. */
const served = (map) => { corps(map); noInv(); for (const [id, who] of Object.entries(map)) if (who && who !== 'local') pushes(id, who); };
/** 스냅샷의 vCenter 고유 번호 — { 법인: 고유 번호 }. */
const seen = (map) => { store.snapshot = { ...store.snapshot, vcenters: Object.entries(map).map(([id, uuid]) => ({ id, status: 'connected', instanceUuid: uuid })) }; };
const groups = (map) => { DC.resetDatacenters(); for (const [id, vcs] of Object.entries(map)) { assert.equal(DC.addDatacenter({ id, name: id }).ok, true); for (const vc of vcs) assert.equal(DC.setVcenterDatacenter(vc, id).ok, true); } };

const net = new Map();   // 실행하는 곳('중앙' · 엣지 이름) → 그 망(주소 → 가짜 서버)
const ipOf = (i) => `10.0.0.${i + 1}`;
const site = (n = 5) => new Map(Array.from({ length: n }, (_, i) => [ipOf(i), { acc: { root: C[0] }, log: [] }]));
const bm = (i, o = {}) => { const host = ipOf(i); const name = `srv-${i}`; const r = Reg.saveBmServer({ name, host, os: 'linux', port: 22, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vcA', agent: 'e1', ...o }); if (!r.ok) throw new Error(r.reason); return Reg.listBmServers().find((b) => b.host === host && b.name === name); };
const edit = (id, o) => { const r = Reg.saveBmServer({ ...Reg.listBmServers().find((b) => b.id === id), addrOnly: true, ...o }); if (!r.ok) throw new Error(r.reason); };
const extra = async (i, o = {}) => { const name = `ext-${i}`; const r = await V.addExtra([{ corp: 'vcA', kind: 'bm-linux', name, host: ipOf(i), port: 22, ...o }]); const x = db.get('SELECT id FROM extra_targets WHERE name = ?', name); assert.ok(x, JSON.stringify(r)); return x.id; };
const vm = (i, vc = 'vcA') => ({ id: `${vc}:vm-${i}`, vcenterId: vc, name: `app-${i}`, hostName: `app-${i}`, ipAddress: ipOf(i), ipAddresses: [ipOf(i)], instanceUuid: `iu-${i}`, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: 'Rocky Linux 9 (64-bit)' });
const idracOf = (vcenterId) => { const r = Idr.addServer({ id: 'd1', name: 'idrac-1', host: 'https://10.0.9.1', username: 'root', password: 'x', vcenterId }); assert.ok(r.ok !== false, r.reason); };

/** 처음으로 — 법인 A = e1 · B = e2(다른 회사) · C = e3. 망은 모두 같은 주소의 다른 서버들이다. 등록값과 올린 자료가 같다. */
async function fresh(settings = {}, how = '법인관리') {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  for (const d of Idr.loadRegistry()) Idr.removeServer(d.id);
  for (const t of Tok.listAgentTokens()) Tok.revokeAgentToken(t.agent);
  await reset({ batchSize: 1, perAccountTries: 2, ...settings }); R._setExecNowForTest(); skew = 0; Date.now = () => clockNow() + skew; way = WAYS[how];
  DC.resetDatacenters(); served({ vcA: 'e1', vcB: 'e2', vcC: 'e3' }); net.clear(); for (const w of ['중앙', 'e1', 'e2', 'e3', 'e4']) net.set(w, site());
  store.snapshot = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date(clockNow()).toISOString(), hosts: [], vms: [], vcenters: ['vcA', 'vcB', 'vcC'].map((id) => ({ id, status: 'connected', instanceUuid: `U-${id}` })) };
}
const ACC = { pilotCount: 50, accounts: { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] } };
const make = async (name, o = {}) => (await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: C, scope: {}, ...ACC, ...o }, { by: 'alice' })).id;
const wear = (where) => { B.servers.clear(); for (const [ip, sv] of net.get(where) || []) B.servers.set(ip, sv); };
/** 실행이 끝날 때까지 엣지들이 자기 망에서 돈다 — 돌려준 것 = 어느 엣지가 몇 대를 돌았는가. */
async function drive(p) {
  wear('중앙'); const r = await p; let over = false; r.done.then(() => { over = true; }, () => { over = true; }); const went = [];
  for (let i = 0; i < 20_000 && !over; i += 1) {
    const j = E._peekForTest().find((x) => x.status === 'queued'); if (!j) { await new Promise((ok) => { setTimeout(ok, 1); }); continue; }
    const [job] = E.takeEdgeJobs(j.agent, { startAck: true, tls: true, enc: true, demo: false }); if (!job || !E.startEdgeJob(job.id, j.agent).go) continue;
    const targets = job.args.targets.map((t) => ({ ...t, ...(job.secretArgs?.targets?.[t.key] || {}) })); wear(j.agent);
    const results = await X.runBatch({ mode: job.kind, targets }, { concurrency: 4 }); wear('중앙'); went.push(`${j.agent}:${targets.length}`);
    E.completeEdgeJob(job.id, j.agent, { ok: true, results });
  }
  if (!over) throw new Error('실행이 끝나지 않습니다(시험)');
  await r.done; return went;
}
const touched = (w) => [...net.get(w).values()].filter((s) => s.log.length || s.acc.root !== C[0]).length;
const wipe = () => { for (const m of net.values()) for (const s of m.values()) s.log.length = 0; };
const tally = (id) => Object.fromEntries(db.all('SELECT state AS k, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY 1', id).map((r) => [r.k, r.n]));
const note = async (id) => (await O.opRow(id)).note || '';
const start = (id) => R.startWave(id, { by: 'alice', ackAttention: true });
const ready = async (name, o) => { const id = await make(name, o); await drive(R.startPrecheck(id)); await plan(id); wipe(); return id; };
/** 엣지가 토큰을 새로 받았다 — 같은 기계일 수도, 그 이름을 물려받은 다른 기계일 수도 있다. */
const token = (name) => { skew += 1_000; Tok.issueAgentToken(name); skew += 1_000; };
const MODES = ['', 're', 'settle'];   // 점검 · 변경 / 재검증 / 보낸 값의 결과 확정
const rowsOf = (id) => db.all('SELECT * FROM op_targets WHERE op_id = ?', id).sort((a, b) => (JSON.parse(a.ref).host < JSON.parse(b.ref).host ? -1 : 1));   // 주소 차례 — `four` 의 차례와 같다
const whoOf = async (id) => { const op = await O.opRow(id); return T.execNow(op.kind, op.cfg.edges, op.created_at); };
/** 회차의 대상 하나(차례 i)를 지금 물으면 어디인가 — 세 단계 모두. */
const three = async (id, i = 0) => { const at = await whoOf(id); const t = rowsOf(id)[i]; return MODES.map((m) => { const x = at(t, m); return x && (x.reason || x.exec); }); };
const all = (x) => [x, x, x];
/** 한 회차에 네 가지 OS 대상 — 서버 등록부의 줄 · 엣지를 적은 추가 대상 · 적지 않은 추가 대상 · VM. */
const four = async () => { bm(0); await extra(1, { agent: 'e1' }); await extra(2); store.snapshot = { ...store.snapshot, vms: [vm(3)] }; };
const KINDS = ['등록부의 줄', '추가 대상(엣지 적음)', '추가 대상(적지 않음)', 'VM'];
/** 값을 보냈는데 답을 받지 못한 서버 한 대(엣지 e1). */
const lost = async (put, o) => { await put(); const sv = net.get('e1').get(ipOf(0)); const id = await ready('결과 모름', typeof o === 'function' ? o() : o); sv.change = () => { sv.down = true; return 'lost'; }; await drive(start(id)); assert.deepEqual(tally(id), { sent: 1 }, '전제'); sv.down = false; delete sv.change; wipe(); return { id, sv, key: rowsOf(id)[0].key }; };

/* ═══ 1. 그때도 있던 이름은 갈아 끼운 새 엣지가 아니다 ═══ */

test('8B-1 — 같은 법인의 둘째 센터 엣지가 토큰만 새로 받고 담당을 넘겨받았다: 엣지를 적지 않는 대상 · 지운 줄의 결과 확정이 그 센터의 같은 주소로 가지 않는다', async () => {
  // 그 이름을 그때 어떻게 알고 있었는가 — 개별 토큰 · 서버 등록부의 줄 · 추가 대상의 줄 · 수집 설정의 배정. 어느 길로 알았어도 그때 있던 엣지다
  const known = { 토큰: () => Tok.issueAgentToken('e4'), 등록부의줄: () => { bm(4, { agent: 'e4' }); }, 추가대상의줄: () => extra(4, { agent: 'e4' }), 공유토큰의자료: () => pushes('vcB', 'e4', false) };
  const over = () => { token('e4'); served({ vcA: 'e4', vcB: 'e2', vcC: 'e3' }); };
  for (const [how, tell] of Object.entries(known)) {
    await fresh(); await tell(); idracOf('vcA'); let id = await make('장비', { kind: 'idrac', accounts: { device: 'root' } }); over(); assert.deepEqual(await three(id), all('edge:e1'), `iDRAC · ${how}`);
    await fresh(); await tell(); const x = await extra(0); id = await ready('엣지를 적지 않은 대상', { scope: { keys: [`x:${x}`] } }); over(); assert.deepEqual([await drive(start(id)), touched('e4'), tally(id)], [['e1:1'], 0, { changed: 1 }], `추가 대상 · ${how}`);
    await fresh(); await tell(); let b; const w = await lost(() => { b = bm(0); }, () => ({ scope: { keys: [`bm:${b.id}`] } })); Reg.removeBmServer(b.id); over();
    assert.deepEqual([await three(w.id), await drive(R.startVerify(w.id, {})), touched('e4'), tally(w.id)], [['reg-gone', 'reg-gone', 'edge:e1'], ['e1:1'], 0, { changed: 1 }], `지운 줄의 확정 · ${how}`);
  }
  // 견줌 — 그때 없던 이름이 이 법인을 이어받았으면 갈아 끼운 엣지다
  await fresh(); idracOf('vcA'); const id = await make('갈아 끼움', { kind: 'idrac', accounts: { device: 'root' } }); token('e9'); served({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), all('edge:e9'));
});

/* ═══ 2. 이름을 물려받은 다른 기계 ═══ */

test('8B-2 — 다른 회사의 새 기계가 엣지 이름을 물려받았다: 중앙에 자료가 없거나 · 공유 토큰으로 올린 자료뿐이거나 · 주인이 다른 이름이어도 보내지 않는다. 같은 기계였으면 한 번 올린 뒤 이어서 끝난다', async () => {
  const how = { 자료없음: noInv, 공유토큰의자료: () => { INV.dropInventory('vcA'); pushes('vcA', 'e1', false); }, 공유토큰으로계속: () => { INV.dropInventory('vcA'); pushes('vcA', 'e1', false); }, 주인이다른이름: () => { Tok.issueAgentToken('n1'); assert.equal(INV.setInventoryOwner('vcA', 'n1').ok, true); pushes('vcA', 'n1'); } };
  for (const kindOf of Object.keys(WAYS)) for (const [what, act] of Object.entries(how)) {
    await fresh({}, kindOf); await four(); const id = await ready(`${kindOf} · ${what}`); skew += 1_000; act(); token('e1'); net.set('e1', net.get('e2')); if (what === '공유토큰으로계속') pushes('vcA', 'e1', false);   // 이제 e1 은 회사 K2 의 기계다(앞 기계는 그 이름으로 공유 토큰을 쓴다)
    for (const [i, name] of KINDS.entries()) { const got = await three(id, i); assert.ok(got.every((x) => ['exec-moved', 'exec-unverified', 'exec-conflict'].includes(x)), `${kindOf} · ${what} · ${name}: ${got}`); }
    await assert.rejects(start(id)); assert.deepEqual([touched('e1'), tally(id)], [0, { pending: 4 }], `${kindOf} · ${what}`);
  }
  // 새 기계가 자기 회사의 자료만 올려도 같다
  await fresh(); await four(); const id = await ready('자기 회사의 자료만'); idracOf('vcA'); const dev = await make('장비', { kind: 'idrac', accounts: { device: 'root' } }); corps({ vcA: 'e1', vcB: 'e2', vcC: 'e3', vcN: 'e1' }); noInv(); token('e1'); pushes('vcN', 'e1');
  for (const i of [0, 1, 2]) assert.deepEqual(await three(id, i), all('exec-moved'), KINDS[i]); assert.deepEqual([await three(dev), await three(id, 3)], [all('exec-moved'), all('exec-unverified')], 'iDRAC · VM');
  // 같은 기계의 토큰만 새로 발급한 것이었다
  for (const kindOf of Object.keys(WAYS)) { await fresh({}, kindOf); await four(); const same = await ready(`같은 기계 · ${kindOf}`); noInv(); token('e1'); assert.deepEqual(await three(same), all('exec-unverified'), kindOf); pushes('vcA', 'e1'); for (const i of [0, 1, 2, 3]) assert.deepEqual(await three(same, i), all('edge:e1'), `${kindOf} · ${KINDS[i]}`); await drive(start(same)); assert.deepEqual(tally(same), { changed: 4 }, kindOf); }
});

test('8B-3 — 회신을 잃은 뒤 엣지 이름을 바꾸는 도중(자료의 주인은 새 이름 · 등록값은 옛 이름)에 옛 이름을 다른 회사의 기계가 받았다: 결과를 확정하는 검증도 그곳으로 가지 않는다', async () => {
  for (const [what, put, o] of [['엣지를 적지 않은 추가 대상', () => extra(0), {}], ['엣지를 적은 추가 대상', () => extra(0, { agent: 'e1' }), {}], ['등록부의 줄', () => bm(0), {}]]) for (const taken of [true, false]) {
    await fresh({}, '등록값'); const w = await lost(put, o); Tok.issueAgentToken('n1'); assert.equal(INV.setInventoryOwner('vcA', 'n1').ok, true); pushes('vcA', 'n1'); if (taken) { token('e1'); net.set('e1', net.get('e2')); }
    const settle = (await three(w.id))[2]; assert.equal(taken ? settle in REASONS : settle === 'edge:e1', true, `${what} · ${taken ? '이름을 물려받음' : '토큰이 그대로 — 값을 보낸 그 엣지다'}: ${settle}`);
    const went = await drive(R.startVerify(w.id, {}).catch((e) => { assert.ok(taken, e.message); return { done: Promise.resolve() }; })); assert.deepEqual([went, touched('e2')], [taken ? [] : ['e1:1'], 0], what); assert.deepEqual(tally(w.id), taken ? { sent: 1 } : { changed: 1 }, what);
  }
});

test('토큰을 새로 받은 이름 — 그때 맡던 법인(모르면 전부)을 새 토큰으로 맡은 것이 확인되면 그 기계다. 넘어갔으면 보내지 않고, 모르면 기다린다', async () => {
  const REST = { vcB: 'e2', vcC: 'e3' };
  for (const how of Object.keys(WAYS)) {
    // 맡은 법인이 없던 곁 엣지 — 지금도 없으면 견줄 것이 없다 · 이 법인을 맡은 것으로 적혔으면 올릴 때까지 기다린다 · 다른 회사를 맡았으면 아니다
    await fresh({}, how); Tok.issueAgentToken('e4'); bm(0, { agent: 'e4' }); let id = await make('곁 엣지'); token('e4'); assert.deepEqual(await three(id), all('edge:e4'), how); noInv(); corps({ vcA: 'e4', ...REST }); assert.deepEqual(await three(id), all('exec-unverified'), how); pushes('vcA', 'e4'); assert.deepEqual(await three(id), all('edge:e4'), how); served({ vcA: 'e1', vcB: 'e4', vcC: 'e3' }); assert.deepEqual(await three(id), all('exec-moved'), how);
    // 법인을 적지 않은 줄 — 맡던 법인 가운데 넘긴 것이 있으면 그쪽 서버일 수 있다. 줄에 법인을 적으면 풀린다
    await fresh({}, how); served({ vcA: 'e1', vcD: 'e1', ...REST }); const b = bm(0, { vcenterId: '' }); id = await make('법인을 적지 않은 줄'); token('e1'); served({ vcA: 'e1', vcD: 'e1', ...REST }); assert.deepEqual(await three(id), all('edge:e1'), how); served({ vcA: 'e1', vcD: 'e9', ...REST }); assert.deepEqual(await three(id), all('exec-moved'), how); edit(b.id, { vcenterId: 'vcA' }); assert.deepEqual(await three(id), all('edge:e1'), how);
    // 회차를 만들 때 누가 어느 법인을 맡는지 몰랐고(중앙이 자료를 잃었다) 줄에 법인도 없다 — 하나를 맡은 것이 확인돼도 이름을 물려받은 기계일 수 있다. 모르던 법인을 모두 맡았거나 줄에 법인을 적으면 가려진다
    await fresh({}, how); corps({ vcA: '', vcB: '', vcC: '' }); noInv(); const u = bm(0, { vcenterId: '' }); id = await make('담당을 모르던 때'); assert.deepEqual(await three(id), all('edge:e1'), how); token('e1'); corps({ vcA: 'e1', vcB: '', vcC: '' }); pushes('vcA', 'e1'); assert.deepEqual(await three(id), all('exec-unverified'), how);
    served({ vcA: 'e1', ...REST }); assert.deepEqual(await three(id), all('exec-moved'), how); served({ vcA: 'e1', vcB: 'e1', vcC: 'e1' }); assert.deepEqual(await three(id), all('edge:e1'), how); served({ vcA: 'e1', ...REST }); edit(u.id, { vcenterId: 'vcA' }); assert.deepEqual(await three(id), all('edge:e1'), how);
    token('e3'); served({ vcA: 'e3', vcB: 'e2', vcC: 'e1' }); assert.deepEqual(await three(id), all('exec-moved'), `${how} · 두 이름을 맞바꿈`); edit(u.id, { vcenterId: '' }); assert.deepEqual(await three(id), all('exec-moved'), `${how} · 두 이름을 맞바꿈 · 법인을 적지 않은 줄`);
    // 중앙이 그 법인을 직접 수집하게 됐다 — 엣지의 자료를 기다릴 일이 아니다
    await fresh({}, how); bm(0); id = await make('중앙이 가져감'); served({ vcA: 'local', ...REST }); assert.deepEqual(await three(id), all('edge:e1'), how); token('e1'); assert.deepEqual(await three(id), all('exec-moved'), how);
  }
  // 등록값과 올린 자료가 어긋난 법인 — 새 토큰으로 올린 적이 있으면 그 기계다 · 다른 엣지가 올리면 아니다 · 공유 토큰으로 온 이름은 누구의 것인지 모른다
  await fresh({}, '등록값'); bm(0); let id = await make('올린 뒤 등록값이 바뀜'); token('e1'); pushes('vcA', 'e1'); corps({ vcA: 'e9', ...REST }); assert.deepEqual(await three(id), all('edge:e1'));
  for (const [who, own, want] of [['n1', true, 'exec-moved'], ['zz', false, 'exec-unverified']]) { await fresh({}, '등록값'); bm(0); id = await make('다른 이름이 올림'); INV.dropInventory('vcA'); if (own) Tok.issueAgentToken(who); pushes('vcA', who, own); token('e1'); assert.deepEqual(await three(id), all(want), who); }
  // VM — 회차 뒤에 생긴 새 엣지도 토큰을 또 새로 받으면 다시 올릴 때까지 기다린다
  await fresh(); store.snapshot = { ...store.snapshot, vms: [vm(0)] }; id = await make('VM'); token('n1'); served({ vcA: 'n1', ...REST }); assert.deepEqual(await three(id), all('edge:n1')); token('n1'); assert.deepEqual(await three(id), all('exec-unverified')); pushes('vcA', 'n1'); assert.deepEqual(await three(id), all('edge:n1'));
});

test('사람이 고친 줄의 엣지 — 새 이름은 그 줄대로, 그때도 있던 이름은 같은 기계인지 보고, 담당으로 적혔을 뿐인 엣지가 다른 회사도 맡으면 보내지 않는다', async () => {
  const REST = { vcB: 'e2', vcC: 'e3' }; const kr = { kr: ['vcA', 'vcC'], pl: ['vcB'] };
  // 같은 회사의 둘째 엣지로 고쳤다 — 그 이름의 토큰이 회차 뒤의 것이고 중앙에 자료가 없으면 어느 기계인지 모른다
  await fresh(); groups(kr); let b = bm(0); let id = await make('둘째 엣지'); noInv(); edit(b.id, { agent: 'e3' }); assert.deepEqual(await three(id), all('edge:e3')); token('e3'); assert.deepEqual((await three(id)).slice(0, 2), ['exec-unverified', 'exec-unverified']); pushes('vcC', 'e3'); assert.deepEqual(await three(id), all('edge:e3'));
  // vCenter 를 다시 등록해 묶음에 새 번호만 있어도 같은 회사다
  await fresh(); groups(kr); b = bm(0); id = await make('둘째 엣지 · 다시 등록'); served({ vcA2: 'e1', ...REST }); seen({ vcA2: 'U-vcA', vcB: 'U-vcB', vcC: 'U-vcC' }); groups({ kr: ['vcA2', 'vcC'], pl: ['vcB'] }); edit(b.id, { agent: 'e3' }); assert.deepEqual(await three(id), all('edge:e3'));
  // 등록값은 새 엣지인데 옛 엣지의 자료가 아직 주인이다(어긋남)
  await fresh({}, '등록값'); b = bm(0); id = await make('인계 전'); token('n1'); corps({ vcA: 'n1', ...REST }); edit(b.id, { agent: 'n1' }); assert.deepEqual(await three(id), all('edge:n1'));
  // 등록값에 다른 회사의 엣지를 잘못 적고 줄도 그 엣지로 고쳤다 — 그 엣지는 그때도 다른 회사를 맡고 있었다
  await fresh({}, '등록값'); b = bm(0); id = await make('둘 다 잘못'); corps({ vcA: 'e2', ...REST }); edit(b.id, { agent: 'e2' }); assert.deepEqual(await three(id), ['exec-moved', 'exec-moved', 'edge:e1']);
  // 줄에 적힌 곁 엣지가 이 서버의 법인을 넘겨받았다 — 토큰이 그대로면 새 자료를 기다리지 않는다
  await fresh(); bm(0, { agent: 'e3' }); id = await make('넘겨받음'); corps({ vcA: 'e3', vcB: 'e2', vcC: 'e9' }); assert.deepEqual(await three(id), all('edge:e3'));
  corps({ vcA2: 'e3', vcB: 'e2', vcC: 'e9' }); seen({ vcA2: 'U-vcA', vcB: 'U-vcB', vcC: 'U-vcC' }); assert.deepEqual(await three(id), all('edge:e3'), '그 법인의 vCenter 를 다시 등록한 뒤에도');
});

test('이어받은 새 엣지에서 값을 보냈는데 답을 못 받았다 — 옛 엣지가 다시 켜져 담당이 어긋나거나 줄을 지워도, 결과는 값을 보낸 그 엣지에서 확정한다', async () => {
  const REST = { vcB: 'e2', vcC: 'e3' }; const cut = async (id, sv) => { sv.change = () => { sv.down = true; return 'lost'; }; assert.deepEqual([await drive(start(id)), tally(id)], [['n1:1'], { sent: 1 }], '전제'); sv.down = false; delete sv.change; };
  const born = () => { token('n1'); net.set('n1', net.get('e1')); served({ vcA: 'n1', ...REST }); }; const back = () => { INV.dropInventory('vcA'); pushes('vcA', 'e1'); };
  await fresh({}, '등록값'); await extra(0); let id = await ready('법인이 곳을 정하는 대상'); const sv = net.get('e1').get(ipOf(0)); born(); await cut(id, sv); back(); assert.deepEqual([await three(id), await drive(R.startVerify(id, {})), tally(id)], [['exec-conflict', 'exec-conflict', 'edge:n1'], ['n1:1'], { changed: 1 }]);
  await fresh({}, '등록값'); idracOf('vcA'); id = await make('장비', { kind: 'idrac', accounts: { device: 'root' } }); born(); back(); const { agent, ...was } = JSON.parse(rowsOf(id)[0].ref); assert.equal(agent, '', '전제 — iDRAC 줄에는 엣지를 적지 않는다'); for (const ref of [rowsOf(id)[0].ref, JSON.stringify(was)]) assert.equal((await whoOf(id))({ ...rowsOf(id)[0], ref, exec: 'edge:n1' }, 'settle').exec, 'edge:n1', 'iDRAC(앞 판의 회차에는 그 칸이 없다)');
  await fresh(); const b = bm(0, { vcenterId: '' }); id = await ready('법인을 적지 않은 줄'); const s2 = net.get('e1').get(ipOf(0)); born(); edit(b.id, { agent: 'n1' }); await cut(id, s2); Reg.removeBmServer(b.id); assert.deepEqual([await three(id), await drive(R.startVerify(id, {})), tally(id)], [['reg-gone', 'reg-gone', 'edge:n1'], ['n1:1'], { changed: 1 }]);
});

/* ═══ 3. 게스트 계정 설정 ═══ */

test('8B-4 — 회차를 닫을 때 새 공용 비밀번호를 이름을 물려받은 엣지의 게스트 설정에 적지 않는다. 같은 기계로 확인되면 다시 판정이 적는다', async () => {
  const world = async () => {
    await fresh({ credSync: true, batchSize: 4 }); store.snapshot = { ...store.snapshot, vms: [vm(0), vm(1)] }; for (const a of ['e1', 'e2']) AG.setAssignedGpuGuest(a, { enabled: true, vcenters: { vcA: { enabled: true, username: 'root', password: C[0], vms: {} } } });
    const id = await make('게스트', { method: 'single', singleScope: 'all' }); await drive(R.startPrecheck(id)); const NEW = `Zq7!vbnm${'PLKJ'}-${id.length}x`; assert.equal((await R.makePlan(id, { single: { values: { '*': NEW } } }, { by: 'alice' })).ok, true); assert.deepEqual([await drive(start(id)), tally(id)], [['e1:2'], { changed: 2 }]); CS.flushGuestCopies(); return { id, NEW };
  };
  const shared = (a) => AG.getAssignedGpuGuest(a).vcenters.vcA.password;
  const close = async (id) => { assert.equal((await R.closeOp(id, { willSync: true })).ok, true); return CS.syncSharedForOp(id, { by: 'alice' }); };   // 라우트와 같은 차례
  let w = await world(); assert.deepEqual((await close(w.id)).guestShared, { updated: 1, stale: 1, failed: 0 }); assert.deepEqual([shared('e1') === w.NEW, shared('e2')], [true, C[0]], '아무것도 바뀌지 않았다 — 담당 엣지의 설정에만 적는다');
  w = await world(); token('e1'); const r = await close(w.id); assert.deepEqual([r.guestShared, r.errors.includes('edge-unsure')], [{ updated: 0, stale: 2, failed: 0 }, true]); assert.equal(shared('e1'), C[0], '이름을 물려받은 기계가 새 비밀번호를 내려받지 않는다');
  pushes('vcA', 'e1'); await CS.syncSharedForOp(w.id, { by: 'alice' }); assert.equal(shared('e1') === w.NEW, true, '같은 기계였다 — 새 토큰으로 자료를 올렸다');
  w = await world(); noInv(); token('e1'); const lone = await close(w.id); assert.deepEqual([lone.guestShared, lone.errors.includes('edge-unsure'), shared('e1')], [{ updated: 0, stale: 2, failed: 0 }, true, C[0]], '중앙에 자료가 없어도 토큰이 회차 뒤의 것이면 안다');
  // 회차 없이 묻는 자리(다시 판정)는 앞 토큰으로 올린 자료뿐인가만 본다
  await fresh(); assert.equal((await T.guestDuty())('vcA', 'e1'), true); token('e1'); assert.equal((await T.guestDuty())('vcA', 'e1'), null); pushes('vcA', 'e1'); assert.equal((await T.guestDuty())('vcA', 'e1'), true);
  // 중앙이 바꾸는 VM 의 비밀번호를 게스트 수집만 맡은 엣지의 설정에도 적는다 — 확정할 때도 그 이름이 그 기계인지 본다
  for (const [edge, again] of [['g1', false], ['g2', true]]) {
    await fresh({ credSync: true }); served({ vcA: 'local', vcB: 'e2', vcC: 'e3' }); Tok.issueAgentToken(edge); skew += 1_000; store.snapshot = { ...store.snapshot, vms: [vm(0)] }; AG.setAssignedGpuGuest(edge, { enabled: true, vcenters: { vcA: { enabled: true, username: 'root', password: C[0], vms: {} } } });
    const one = await ready('게스트만 맡은 엣지'); if (again) token(edge); await drive(start(one)); CS.flushGuestCopies(); assert.deepEqual([tally(one), Object.keys(AG.getAssignedGpuGuest(edge).vcenters.vcA.vms || {}).length], [{ changed: 1 }, again ? 0 : 1], again ? '그 이름의 토큰이 새것이다' : '그대로');
  }
  // 판정 그대로 — [회차 뒤에 바뀐 것, vcA 의 비밀번호를 그 이름의 설정에 적어도 되는가]
  for (const [what, act, name, want] of [['그대로', () => {}, 'e1', true], ['토큰을 새로 받고 아직 올리지 않음', () => token('e1'), 'e1', null], ['새 토큰으로 올림', () => { token('e1'); pushes('vcA', 'e1'); }, 'e1', true], ['자료를 잃고 토큰도 새것', () => { noInv(); token('e1'); }, 'e1', null], ['자료만 잃음', noInv, 'e1', true],
    ['담당이 다른 엣지로', () => served({ vcA: 'e9', vcB: 'e2', vcC: 'e3' }), 'e1', false], ['중앙이 직접 · 게스트만 맡은 이름', () => served({ vcA: 'local', vcB: 'e2', vcC: 'e3' }), 'e1', true], ['중앙이 직접 · 그 이름의 토큰이 새것', () => { served({ vcA: 'local', vcB: 'e2', vcC: 'e3' }); token('e1'); }, 'e1', null], ['중앙이 직접 · 그 이름은 다른 회사를 맡음', () => served({ vcA: 'local', vcB: 'e1', vcC: 'e3' }), 'e1', false], ['처음 보는 이름', () => token('n9'), 'n9', false], ['갈아 끼운 새 엣지 · 아직 올리지 않음', () => { token('n9'); corps({ vcA: 'n9', vcB: 'e2', vcC: 'e3' }); noInv(); }, 'n9', true]]) {
    await fresh(); bm(0); const op = await O.opRow(await make(what)); act(); assert.equal((await T.guestDuty({ edges: op.cfg.edges, since: op.created_at }))('vcA', name), want, what);
  }
});

/* ═══ 4. 막지 않는 것 ═══ */

test('8B-5 — 토큰을 새로 받은 엣지가 자료를 다시 올리지 않아도(수집을 끔) 새 회차는 끝까지 간다', async () => {
  for (const kindOf of Object.keys(WAYS)) { await fresh({}, kindOf); await four(); token('e1'); const id = await ready(kindOf); assert.deepEqual([await drive(start(id)), tally(id)], [['e1:1', 'e1:1', 'e1:1', 'e1:1'], { changed: 4 }], kindOf); }
});

test('8B-6 — 아무도 맡지 않던 새 vCenter 를 맡은 것은 이름이 넘어간 근거가 아니다. 곁 엣지가 다른 엣지의 법인을 넘겨받았으면 한 묶음일 때만이고, 법인을 적지 않은 줄은 적으면 풀린다', async () => {
  const side = async (now, { line = {}, group = null } = {}) => { await fresh(); if (group) groups(group); const b = bm(0, { agent: 'e4', ...line }); const id = await ready('곁 엣지'); served(now); return { b, id }; };
  const N = { vcA: 'e1', vcB: 'e2', vcC: 'e3', vcN: 'e4' };
  for (const line of [{}, { vcenterId: '' }]) for (const group of [null, { kr: ['vcA'], pl: ['vcB'] }]) { const w = await side(N, { line, group }); assert.deepEqual([await three(w.id), await drive(start(w.id)), tally(w.id)], [all('edge:e4'), ['e4:1'], { changed: 1 }], JSON.stringify([line, group])); }
  await fresh(); bm(0); let id = await make('맡던 등록을 지우고 새것을 맡음'); served({ vcN: 'e1', vcB: 'e2', vcC: 'e3' }); assert.deepEqual(await three(id), all('edge:e1'));
  // 다른 엣지가 맡던 법인을 넘겨받은 곁 엣지 — 같은 회사인지는 법인 묶음으로만 안다
  const C1 = { vcA: 'e1', vcB: 'e2', vcC: 'e4' }; const kr = { kr: ['vcA', 'vcC'], pl: ['vcB'] }; let w = await side(C1); assert.deepEqual(await three(w.id), all('exec-moved')); w = await side(C1, { group: kr }); assert.deepEqual(await three(w.id), all('edge:e4'));
  w = await side(C1, { group: kr, line: { vcenterId: '' } }); assert.deepEqual(await three(w.id), all('exec-moved'), '어느 법인의 서버인지 모른다'); edit(w.b.id, { vcenterId: 'vcA' }); assert.deepEqual([await three(w.id), await drive(start(w.id)), tally(w.id)], [all('edge:e4'), ['e4:1'], { changed: 1 }], '줄에 법인을 적었다');
  // 어느 쪽에도 없던 두 법인을 함께 맡은 엣지가 하나를 넘기고 다른 회사의 것을 받은 것도 토큰이 그대로면 같은 기계다
  await fresh(); served({ vcA: 'e1', vcD: 'e1', vcB: 'e2', vcC: 'e3' }); bm(0); id = await make('하나를 넘김'); served({ vcA: 'e9', vcD: 'e1', vcB: 'e1', vcC: 'e3' }); assert.deepEqual(await three(id), all('edge:e1'));
});

test('8B-7 — 두 엣지의 이름을 토큰과 함께 맞바꿨다: 등록값에서도 · 자료를 올린 이름에서만 보여도 보내지 않는다. 줄을 고치면 이어지고, 결과를 모르는 서버는 사람이 정리한 뒤 새 회차에서 끝난다', async () => {
  const swap = () => { served({ vcA: 'e2', vcB: 'e1', vcC: 'e3' }); const a = net.get('e1'); net.set('e1', net.get('e2')); net.set('e2', a); };
  await fresh(); await four(); const id = await ready('맞바꿈'); swap(); for (const i of [0, 1, 2]) assert.deepEqual(await three(id, i), all('exec-moved'), KINDS[i]); assert.deepEqual(await three(id, 3), all('edge:e2'), 'VM 은 법인이 곳을 정한다'); await drive(start(id)); assert.deepEqual([touched('e1'), tally(id)], [0, { changed: 1, pending: 3 }]);
  edit(Reg.listBmServers()[0].id, { agent: 'e2' }); assert.deepEqual([await drive(start(id)), touched('e1'), tally(id)], [['e2:1'], 0, { changed: 2, pending: 2 }], '줄을 고쳤다');
  await fresh({}, '등록값'); bm(0); let op = await make('자료를 올린 이름에서만 보임'); for (const [id2, who] of [['vcA', 'e2'], ['vcB', 'e1']]) { INV.setInventoryOwner(id2, who); pushes(id2, who); } assert.deepEqual(await three(op), all('exec-moved'));
  await fresh({}, '등록값'); bm(0); op = await make('등록값에서만 보임'); corps({ vcA: 'e2', vcB: 'e1', vcC: 'e3' }); assert.deepEqual(await three(op), all('exec-moved'));
  // 안내가 옛 이름으로 되돌리라고 하지 않는다 — 그대로 하면 남의 회사 장비로 새 비밀번호가 간다(8차 재현). 결과를 모르는 서버의 출구를 말한다
  assert.match(REASONS['exec-moved'], /회차를 닫고 새로 만드세요\(변경 결과를 모르는 서버는 변경 예정 값을 열람해 서버에서 직접 확인한 뒤 정리하세요\)/); assert.doesNotMatch(REASONS['exec-moved'], /되돌리|[`*]/);
  await fresh(); const w = await lost(() => extra(0)); swap(); assert.deepEqual(await three(w.id), all('exec-moved')); const planned = await val(w.key, 'root', 'plan'); assert.equal(planned, w.sv.acc.root, '전제 — 실제로는 바뀌었다'); assert.equal((await R.resolveUnchanged(w.id, w.key)).ok, true); await R.closeOp(w.id); age(30 * HOUR);
  const next = await make('새 회차', { candidates: [planned] }); await drive(R.startPrecheck(next)); await plan(next); assert.deepEqual([await drive(start(next)), touched('e1'), tally(next), await val(w.key, 'root') === w.sv.acc.root], [['e2:1'], 0, { changed: 1 }, true], '새 회차는 등록대로 — 앞 회사의 그 서버다');
});

/* ═══ 5. 번호가 바뀐 vCenter ═══ */

test('8B-8 · 9 — 엣지를 갈거나 vCenter 를 다른 번호로 다시 등록하고 줄도 다시 넣었다: 고유 번호가 같으면 그 서버다. 확정을 여러 번 눌러도 같은 답이고 끝난다', async () => {
  const re = (agent) => { served({ vcA2: agent, vcB: 'e2', vcC: 'e3' }); seen({ vcA2: 'U-vcA', vcB: 'U-vcB', vcC: 'U-vcC' }); };
  const lines = {   // 줄을 새 번호(와 새 엣지)로 고치는 길 — [처음, 회차 뒤]
    '등록부의 줄을 고침': [() => bm(0), (agent) => edit(Reg.listBmServers()[0].id, { vcenterId: 'vcA2', agent })], '등록부의 줄을 다시 넣음': [() => bm(0), (agent) => { Reg.removeBmServer(Reg.listBmServers()[0].id); bm(0, { vcenterId: 'vcA2', agent }); }],
    '추가 대상을 다시 넣음': [() => extra(0, { agent: 'e1' }), async (agent) => { await V.removeExtra(db.get('SELECT id FROM extra_targets').id); await extra(0, { corp: 'vcA2', agent }); }], '엣지를 적지 않은 추가 대상을 다시 넣음': [() => extra(0), async () => { await V.removeExtra(db.get('SELECT id FROM extra_targets').id); await extra(0, { corp: 'vcA2' }); }],
  };
  for (const [what, [put, redo]] of Object.entries(lines)) for (const to of ['n1', 'e1']) {
    const move = async () => { if (to === 'n1') { token('n1'); net.set('n1', net.get('e1')); net.delete('e1'); } re(to); await redo(to); }; const name = `${what} · ${to === 'n1' ? '엣지도 갈았다' : '번호만'}`;
    // 열린 회차의 변경
    await fresh(); await put(); let id = await ready(name); await move(); assert.deepEqual([await three(id), await drive(start(id)), tally(id)], [all(`edge:${to}`), [`${to}:1`], { changed: 1 }], name);
    // 결과를 모르는 서버의 확정 — 그 엣지가 잠시 답하지 못해 여러 번 누른다
    await fresh(); const w = await lost(put); await move(); w.sv.down = true; for (const n of [1, 2, 3]) { assert.deepEqual([await drive(R.startVerify(w.id, {})), tally(w.id)], [[`${to}:1`], { sent: 1 }], `${name} · ${n}번째`); age(HOUR); } w.sv.down = false; assert.deepEqual([await drive(R.startVerify(w.id, {})), tally(w.id), await val(w.key, 'root') === w.sv.acc.root], [[`${to}:1`], { changed: 1 }, true], name);
    // 끝난 서버의 재검증
    age(HOUR); wipe(); await drive(R.startVerify(w.id, { re: true })); assert.ok(w.sv.log.length > 0, `${name} — 재검증`); assert.deepEqual(tally(w.id), { changed: 1 });
  }
  // 줄은 옛 번호 그대로다 — 등록이 말한 곳이 달라진 것이 아니다(‘등록대로면 …’ 이라고 하지 않는다). 회차를 만들 때 담당을 몰랐던 대상도 지금 담당으로 간다
  await fresh(); await extra(0); idracOf('vcA'); const open = [await make('옛 번호 그대로'), await make('장비', { kind: 'idrac', accounts: { device: 'root' } })]; re('e1');
  for (const x of open) { const at = await whoOf(x); const t = rowsOf(x)[0]; assert.deepEqual(MODES.map((m) => at(t, m)), all({ exec: 'edge:e1', reason: '' })); assert.deepEqual(MODES.slice(0, 2).map((m) => at({ ...t, exec: 'conflict' }, m)), [{ exec: 'edge:e1', reason: '' }, { exec: 'edge:e1', reason: '' }]); }
  // 줄을 옛 번호로 다시 넣은 뒤에 vCenter 를 다시 등록했다
  await fresh(); bm(0); const old = await make('줄 먼저'); Reg.removeBmServer(Reg.listBmServers()[0].id); bm(0); re('e1'); assert.deepEqual(await three(old), all('edge:e1'));
  // 고유 번호가 다르면(같은 주소에 새로 세운 vCenter) 같은 서버라고 하지 않는다
  await fresh(); await extra(0, { agent: 'e1' }); const id = await make('다른 vCenter'); served({ vcA2: 'e1', vcB: 'e2', vcC: 'e3' }); seen({ vcA2: 'U-새것', vcB: 'U-vcB' }); await V.removeExtra(db.get('SELECT id FROM extra_targets').id); await extra(0, { corp: 'vcA2', agent: 'e1' }); assert.deepEqual((await three(id)).slice(0, 2), ['reg-gone', 'reg-gone']);
});

/* ═══ 6. 회차 메모 — 적힌 대로 하면 나아간다 ═══ */

test('8G-2 — 써 온 엣지에서 이어서 한다는 메모의 출구: 회차를 닫은 뒤 새 회차를 만들면 등록대로 간다(닫지 않으면 새 회차에 들지 못한다)', async () => {
  await fresh(); const b = bm(0); const id = await ready('엣지를 비움'); net.get('e1').get(ipOf(0)).down = true; edit(b.id, { agent: '' }); await drive(start(id)); assert.match(await note(id), /등록대로면 중앙에서 할 서버 1대는 이 회차가 써 온 곳\(엣지 e1\)에서 이어서 합니다 — 그곳을 쓸 수 없으면 이 회차를 닫은 뒤 새 회차를 만드세요\(새 회차는 등록대로 합니다\)/);
  const early = await make('닫기 전'); assert.deepEqual(rowsOf(early).map((t) => [t.state, t.reason]), [['excluded', 'in-other-op']]); await R.closeOp(early, { cancel: true });
  await R.closeOp(id); age(30 * HOUR); const next = await ready('닫은 뒤'); assert.equal(rowsOf(next)[0].exec, 'local'); await drive(start(next)); assert.deepEqual([tally(next), touched('중앙')], [{ changed: 1 }, 1]);
});

test('8G-3 — 값을 보낸 서버의 줄이 다른 서버를 가리키게 됐다: 보낸 곳에서 그때의 주소로 확인한다고 말하고, 되돌리면 등록대로 끝난다', async () => {
  const APART = /등록이 다른 서버를 가리키게 된 서버 1대는 값을 보낸 곳\(엣지 e1\)에서 그때의 주소로 확인합니다 — 같은 서버면 등록의 주소 · 법인 · 엣지를 되돌린 뒤 다시 검증하세요/;
  await fresh(); let b; let w = await lost(() => { b = bm(0); }); edit(b.id, { host: '10.0.0.99' }); w.sv.down = true; assert.deepEqual([await three(w.id), await drive(R.startVerify(w.id, {}))], [['other-server', 'other-server', 'edge:e1'], ['e1:1']]); assert.match(await note(w.id), APART); assert.doesNotMatch(await note(w.id), /법인을 맡는지 확인되지 않아/);
  edit(b.id, { host: ipOf(0) }); w.sv.down = false; age(HOUR); assert.deepEqual([await drive(R.startVerify(w.id, {})), tally(w.id)], [['e1:1'], { changed: 1 }]); assert.doesNotMatch(await note(w.id), APART);
  // 줄을 지웠으면 되돌릴 것이 없다 — 그 말을 하지 않는다
  await fresh(); w = await lost(() => { b = bm(0); }); Reg.removeBmServer(b.id); await drive(R.startVerify(w.id, {})); assert.doesNotMatch(await note(w.id), /되돌린 뒤/); assert.deepEqual(tally(w.id), { changed: 1 });
});

/* ═══ 7. 불변식 ═══ */

test('고른 곳을 회차에 적은 뒤 다시 물어도 같은 답이다 — 아니면 스스로 막거나 다음부터 영영 막힌다(8B-8 의 뿌리). 대상 넷과 iDRAC × 담당 · 줄 · 토큰의 사건을 하나씩 · 둘씩', async () => {
  const KEEP = { vcB: 'e2', vcC: 'e3' }; const renum = (who) => { served({ vcA2: who, ...KEEP }); seen({ vcA2: 'U-vcA', vcB: 'U-vcB', vcC: 'U-vcC' }); store.snapshot = { ...store.snapshot, vms: store.snapshot.vms.map(() => vm(3, 'vcA2')) }; };
  const line = (o) => { const b = Reg.listBmServers().find((x) => x.host === ipOf(0)); if (b) edit(b.id, o); };
  const EV = { 갈아끼움: () => { token('n1'); served({ vcA: 'n1', ...KEEP }); }, 줄도고침: () => line({ agent: 'n1' }), 번호: () => renum('e1'), 갈고번호: () => { token('n1'); renum('n1'); }, 줄의법인도: () => { line({ vcenterId: 'vcA2' }); if (Idr.loadRegistry().length) Idr.updateServer('d1', { vcenterId: 'vcA2' }); }, 토큰: () => token('e1'), 토큰올림: () => { token('e1'); pushes('vcA', 'e1'); }, 곁엣지로: () => { token('e4'); served({ vcA: 'e4', ...KEEP }); },
    맞바꿈: () => served({ vcA: 'e2', vcB: 'e1', vcC: 'e3' }), 중앙으로: () => served({ vcA: 'local', ...KEEP }), 자료잃음: noInv, 줄의엣지비움: () => line({ agent: '' }), 줄의법인비움: () => line({ vcenterId: '' }), 줄을지움: () => { for (const b of Reg.listBmServers()) if (b.host === ipOf(0)) Reg.removeBmServer(b.id); }, 주소고침: () => line({ host: '10.0.0.88' }), 등록삭제: () => served(KEEP) };
  const bad = []; let asked = 0; let chosen = 0;
  const look = async (id, label) => {
    const at = await whoOf(id);
    for (const t of rowsOf(id)) for (const m1 of MODES) {
      const a = at(t, m1); asked += 1; if (!a || a.reason) continue; const ref = JSON.parse(t.ref); if (a.exec === t.exec && (!a.vc || a.vc === ref.vcenterId)) continue; chosen += 1;
      const wrote = { ...t, exec: a.exec, ...(a.vc ? { ref: JSON.stringify({ ...ref, vcenterId: a.vc, ...(t.key.startsWith('vm:') ? { reg: `vm:${a.vc}:${ref.moref}` } : {}) }) } : {}) };
      const b = at(wrote, m1); if (!b || b.reason || b.exec !== a.exec) bad.push(`${label} · ${t.key.split(':')[0]} · ${m1 || '점검'}: ${t.exec} → ${a.exec} → ${b?.reason || b?.exec}`);
    }
  };
  const names = Object.keys(EV);
  for (const [i, one] of names.entries()) for (const two of ['', ...names.slice(i % 3)]) {   // 둘째 사건은 차례를 바꿔 가며 거의 모두
    if (one === two) continue; await fresh(); Tok.issueAgentToken('e4'); await four(); const id = await make(`${one} ${two}`); idracOf('vcA'); const dev = await make('장비', { kind: 'idrac', accounts: { device: 'root' } }); skew += 1_000; EV[one](); if (two) EV[two]();
    await look(id, `${one}+${two}`); await look(dev, `${one}+${two}`);
  }
  assert.deepEqual(bad, []); assert.ok(asked > 2_000 && chosen > 100, `전제 — 물은 것 ${asked} · 옮긴 것 ${chosen}`);
});
