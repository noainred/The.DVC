import './_isolateConfig.js';
/**
 * pwrotateRunner3124.test.js — v3.141: **도는 회차의 실행 위치**와 말없이 사라지던 두 가지.
 *   ① 회차가 도는 사이(또는 만든 뒤) 그 이름의 엣지가 다른 법인을 맡게 되면, 남은 서버는 그 엣지로 가지 않는다 — 두 법인이 같은 사설 주소를 쓰면 남의 서버의 비밀번호가 바뀐다.
 *   ② 옛 판본 엣지라서 중앙이 저장 계정 갱신을 시키지 않은 묶음은 회차 메모에 남는다.
 *   ③ 합칠 수 없어 새 요청이 대신한 설정 변경 요청은 응답이 말한다.
 * 엣지마다 다른 망을 본다(같은 주소 · 다른 서버). 서버는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwrun3124', { source: 'live' });
const { E, L, O, R, St, V, X, db, C, lin, reset, val, plan } = B;
const T = await import('../src/pwrotate/targets.js');
const Reg = await import('../src/bmstor/registry.js');
const INV = await import('../src/central/inventory.js');
const Tok = await import('../src/central/agentTokens.js');
const Z = await import('../src/pwrotate/sanitize.js');
const { REASONS } = await import('../src/pwrotate/classify.js');
const { store } = await import('../src/store.js');
const emptySnap = store.snapshot; const clockNow = Date.now; let skew = 0;
after(() => { Date.now = clockNow; X._setChannelsForTest(null); store.snapshot = emptySnap; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const VCS = path.join(B.tmp, 'vcenters.json');
/** 법인(vCenter)과 그 담당 — { 법인: 엣지 이름 | 'local' | 'unknown'(누구의 것인지 확인되지 않음) }. */
const corps = (map) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, who], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, ...(who === 'local' ? { collectMode: 'direct' } : who === 'unknown' ? { collectMode: 'site' } : { collectMode: 'site', managedBy: 'corp', remoteAgent: who, corpAgent: who }) })) }));
/** 담당을 **등록값**으로 정한 법인 — { 법인: [등록값(remoteAgent), 자료를 올린 엣지, 그 엣지가 개별 토큰으로 확인됐는가] }. 둘이 다르면 어긋난 법인이다. */
const declared = (map) => {
  fs.writeFileSync(VCS, JSON.stringify({ vcenters: Object.entries(map).map(([id, [reg]], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, collectMode: 'site', ...(reg ? { remoteAgent: reg } : {}) })) })); noInv();
  for (const [id, [, who, sure = true]] of Object.entries(map)) if (who) INV.setInventory(id, { vcenter: { id, status: 'connected' }, vms: [], hosts: [], datastores: [] }, who, clockNow(), { verified: sure });
};
const noInv = () => { for (const { vcenterId } of INV.listInventory()) INV.dropInventory(vcenterId); };
/** 스냅샷의 vCenter 고유 번호 — { 법인: 고유 번호 }. */
const seen = (map) => { store.snapshot = { ...store.snapshot, vcenters: Object.entries(map).map(([id, uuid]) => ({ id, status: 'connected', instanceUuid: uuid })) }; };
const net = new Map();   // 엣지 이름 → 그 엣지의 망(주소 → 가짜 서버)
const N = 6; const ipOf = (i) => `10.0.0.${i + 1}`;
const site = (n = N) => new Map(Array.from({ length: n }, (_, i) => [ipOf(i), { acc: { root: C[0] }, log: [] }]));
/** 서버 등록부의 한 줄. */
const bm = (i, o = {}) => { const r = Reg.saveBmServer({ name: `srv-${i}`, host: ipOf(i), os: 'linux', port: 22, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vcA', agent: 'edge-1', ...o }); if (!r.ok) throw new Error(r.reason); return Reg.listBmServers().find((b) => b.host === (o.host || ipOf(i)) && b.name === (o.name || `srv-${i}`)); };
const rename = (to) => { for (const b of Reg.listBmServers()) { const r = Reg.saveBmServer({ ...b, addrOnly: true, agent: to }); if (!r.ok) throw new Error(r.reason); } };

/** 처음으로 — 법인 A = edge-1 · 법인 B = edge-2, 두 망은 같은 주소의 다른 서버들이다. */
async function fresh(settings = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); for (const t of Tok.listAgentTokens()) Tok.revokeAgentToken(t.agent);
  await reset({ batchSize: 2, perAccountTries: 2, ...settings }); R._setExecNowForTest(); skew = 0; Date.now = () => clockNow() + skew;
  noInv(); corps({ vcA: 'edge-1', vcB: 'edge-2' }); net.clear(); net.set('edge-1', site()); net.set('edge-2', site());
  store.snapshot = { ...emptySnap, source: 'live', initial: false, generatedAt: new Date(clockNow()).toISOString(), hosts: [], vms: [], vcenters: ['vcA', 'vcB'].map((id) => ({ id, status: 'connected', instanceUuid: `U-${id}` })) };
}
/** 담당을 옮긴다 — 법인 A 는 edge-9 가, 법인 B 는 edge-1 이 맡는다(이름을 이어받았다). 엣지가 보는 망도 따라 바뀐다. */
const swap = () => { corps({ vcA: 'edge-9', vcB: 'edge-1' }); net.set('edge-9', net.get('edge-1')); net.set('edge-1', net.get('edge-2')); net.delete('edge-2'); };
const ACC = { pilotCount: 50, accounts: { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] } };
const make = async (name, o = {}) => (await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: C, scope: {}, ...ACC, ...o }, { by: 'alice' })).id;

/** 그 엣지가 자기 망에서 묶음 하나를 돈다. claim = 인출에 싣는 표지 · during = 도는 사이에 할 일. */
async function turn(agent, { claim = {}, during = null, between = null, reply = null } = {}) {
  const [job] = E.takeEdgeJobs(agent, { startAck: true, tls: true, enc: true, demo: false, ...claim }); if (!job) return null;
  between?.(); if (!E.startEdgeJob(job.id, agent).go) return { job, refused: true };
  const targets = job.args.targets.map((t) => ({ ...t, ...(job.secretArgs?.targets?.[t.key] || {}) })); B.servers.clear(); for (const [ip, sv] of net.get(agent) || []) B.servers.set(ip, sv);
  const results = await X.runBatch({ mode: job.kind, targets }, { concurrency: 4 }); during?.();
  E.completeEdgeJob(job.id, agent, { ok: true, results, ...(reply?.(job) || {}) }); return { job, targets };
}
/** 실행이 끝날 때까지 엣지들을 돌린다 — 돌려준 것 = 어느 엣지가 몇 대를 돌았는가. */
async function drive(p, on = () => ({})) {
  const r = await p; let over = false; r.done.then(() => { over = true; }, () => { over = true; }); const went = [];
  for (let i = 0; i < 20_000 && !over; i += 1) {
    const j = E._peekForTest().find((x) => x.status === 'queued'); if (!j) { await new Promise((ok) => { setTimeout(ok, 1); }); continue; }
    const got = await turn(j.agent, on(went.length)); if (got && !got.refused) went.push(`${j.agent}:${got.targets.length}`);
  }
  await r.done; return went;
}
const touched = (agent) => [...net.get(agent).values()].filter((s) => s.log.length || s.acc.root !== C[0]).length;
const changed = (agent) => [...net.get(agent).values()].filter((s) => s.acc.root !== C[0]).length;
const wipe = () => { for (const m of net.values()) for (const s of m.values()) s.log.length = 0; };
const tally = (id, col = 'state') => Object.fromEntries(db.all(`SELECT COALESCE(${col}, '-') AS k, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY 1`, id).map((r) => [r.k, r.n]));
const note = async (id) => (await O.opRow(id)).note || '';
/** 점검을 지나 새 값까지 만든 회차. */
const ready = async (name, o) => { const id = await make(name, o); await drive(R.startPrecheck(id)); await plan(id); wipe(); return id; };
const start = (id) => R.startWave(id, { by: 'alice', ackAttention: true });

/* ═══ 1. 도는 사이 담당이 바뀐다 ═══ */

/* 바뀌는 때 둘: 다음 묶음이 이미 줄에 서 있을 때(1초 안 — 인출의 확인이 막는다) · 묶음을 만들기 전(그 사이 1초가 넘게 흘렀다 — 만들 때 막는다) */
for (const [when, ms] of [['이미 줄 선 묶음', 0], ['아직 만들지 않은 묶음', 2_000]]) {
  test(`변경 단계가 도는 사이 그 엣지가 다른 법인을 맡게 되면 남은 서버는 가지 않는다 — ${when} · 이어서 시작하면 지금 담당에서 끝난다`, async () => {
    await fresh(); for (let i = 0; i < N; i += 1) bm(i); const id = await ready('담당 바뀜');
    let went = await drive(start(id), (n) => (n === 0 ? { during: () => { swap(); rename('edge-9'); skew += ms; } } : {}));
    assert.deepEqual([went, touched('edge-1'), changed('edge-9')], [['edge-1:2'], 0, 2], '첫 묶음만 돌았다 — 이름을 이어받은 엣지의 망에는 로그인 한 번 가지 않는다');
    let op = await O.opRow(id); assert.equal(op.status, 'paused'); assert.deepEqual(tally(id), { changed: 2, pending: N - 2 }); assert.match(op.note, new RegExp(`보내지 못한 서버 ${N - 2}대`));
    assert.match(op.note, ms ? /도는 사이에 실행할 곳이 바뀐 서버 4대에는 보내지 않았습니다 — 이어서 시작하면 지금 담당으로 다시 정합니다/ : /도는 사이에 실행할 곳이 바뀌었습니다\(다시 시작하면 지금 담당으로 정합니다\) — 서버에는 아무것도 보내지 않았습니다/);
    assert.equal(db.get("SELECT COUNT(*) AS n FROM ledger WHERE phase = 'sent'").n, 0, '보내지 않은 서버에 보냄 표시가 남지 않는다');
    went = await drive(start(id)); op = await O.opRow(id);
    assert.deepEqual([went, touched('edge-1'), changed('edge-9'), tally(id), op.status], [['edge-9:2', 'edge-9:2'], 0, N, { changed: N }, 'idle']); assert.match(op.note, /담당이 바뀐 서버 4대는 지금 담당\(엣지 edge-9\)에서 실행합니다/); assert.doesNotMatch(op.note, /도는 사이에/);
    for (const t of db.all('SELECT key, ip FROM op_targets WHERE op_id = ?', id)) assert.equal(await val(t.key, 'root'), net.get('edge-9').get(t.ip).acc.root, '원장의 값은 그 법인 서버의 것이다');
  });

  test(`점검 · 재검증이 도는 사이에도 같다 — ${when}`, async () => {
    await fresh(); for (let i = 0; i < N; i += 1) bm(i); let id = await make('점검 중 바뀜');
    const mid = (n) => (n === 0 ? { during: () => { swap(); rename('edge-9'); skew += ms; } } : {});
    let went = await drive(R.startPrecheck(id), mid); assert.deepEqual([went, touched('edge-1'), tally(id, 'pre_state')], [['edge-1:2'], 0, { pending: 2, '-': N - 2 }], '점검하지 않은 서버는 점검 전 그대로다 — 후보 비밀번호가 다른 법인으로 가지 않는다');
    assert.match(await note(id), ms ? /4대에는 보내지 않았습니다 — 다시 점검하면/ : /도는 사이에 실행할 곳이 바뀌었습니다/); assert.equal((await O.opRow(id)).status, 'idle');
    went = await drive(R.startPrecheck(id)); assert.deepEqual([went, touched('edge-1'), tally(id, 'pre_state')], [['edge-9:2', 'edge-9:2'], 0, { pending: N }], '통과한 서버의 점검 결과는 대기(변경할 수 있음)다');
    // 재검증 — 새로 정한 비밀번호도 남의 망으로 나가지 않는다
    await fresh(); for (let i = 0; i < N; i += 1) bm(i); id = await ready('재검증 중 바뀜'); await drive(start(id)); assert.deepEqual(tally(id), { changed: N }); wipe(); const memo = () => db.all('SELECT detail FROM op_targets WHERE op_id = ? ORDER BY seq', id).map((r) => (/재검증하지 못함\(실행할 곳이 바뀜\)/.test(r.detail) ? '바뀜' : /재검증하지 못함/.test(r.detail) ? '못함' : /재검증 통과/.test(r.detail) ? '통과' : r.detail));
    went = await drive(R.startVerify(id, { re: true }), mid); assert.deepEqual([went, touched('edge-1'), tally(id)], [['edge-1:2'], 0, { changed: N }]);
    if (ms) { assert.equal(memo().filter((m) => m === '바뀜').length, N - 2); assert.match(await note(id), /4대에는 보내지 않았습니다 — 다시 검증하면/); } else assert.equal(memo().filter((m) => m === '통과').length, 2);
    went = await drive(R.startVerify(id, { re: true })); assert.deepEqual([went.map((x) => x.split(':')[0]), touched('edge-1')], [['edge-9', 'edge-9', 'edge-9'], 0]); assert.deepEqual(memo(), Array(N).fill('통과'));
  });
}

test('vCenter 를 거쳐 가는 VM 도 같다 — 담당이 바뀐 뒤 줄에 남은 묶음은 가지 않고, 등록에서 사라진 법인의 VM 은 보낼 곳이 없다', async () => {
  const vm = (i) => ({ guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, id: `vcA:vm-${i + 1}`, vcenterId: 'vcA', name: `app-${i}`, ipAddress: ipOf(i), instanceUuid: `I-${i}` });
  const prep = async (name) => { await fresh(); store.snapshot = { ...store.snapshot, vms: Array.from({ length: N }, (_, i) => vm(i)) }; return ready(name); };
  let id = await prep('VM 담당 바뀜'); assert.deepEqual(db.all('SELECT DISTINCT channel, exec FROM op_targets WHERE op_id = ?', id).map((r) => [r.channel, r.exec]), [['guest', 'edge:edge-1']]);
  let went = await drive(start(id), (n) => (n === 0 ? { during: () => { swap(); skew += 2_000; } } : {})); assert.deepEqual([went, touched('edge-1'), tally(id)], [['edge-1:2'], 0, { changed: 2, pending: N - 2 }]);
  went = await drive(start(id)); assert.deepEqual([went, touched('edge-1'), tally(id)], [['edge-9:2', 'edge-9:2'], 0, { changed: N }]);
  id = await prep('법인이 사라짐'); went = await drive(start(id), (n) => (n === 0 ? { during: () => { corps({ vcB: 'edge-2' }); skew += 2_000; } } : {})); assert.deepEqual([went, tally(id)], [['edge-1:2'], { changed: 2, pending: N - 2 }]); assert.match(await note(id), /실행할 곳이 바뀐 서버 4대/);
});

test('줄에 서 있는 동안 · 가져간 뒤 시작 승인 전에 담당이 바뀌면 비밀번호를 내주지 않는다 — 단계 · 점검 · 검증 모두', async () => {
  for (const step of ['precheck', 'change', 'verify']) for (const at of ['queued', 'taken']) {
    await fresh(); for (let i = 0; i < 2; i += 1) bm(i); const id = step === 'precheck' ? await make('줄 서 있음') : await ready('줄 서 있음'); if (step === 'verify') { await drive(start(id)); wipe(); }
    const r = await (step === 'precheck' ? R.startPrecheck(id) : step === 'change' ? start(id) : R.startVerify(id, { re: true }));
    for (let i = 0; i < 2_000 && !E._peekForTest().length; i += 1) await new Promise((ok) => { setTimeout(ok, 1); });
    const move = () => { swap(); rename('edge-9'); };   // 1초 안이라 묶음을 만들 때의 기억은 아직 새것이다 — 인출 · 승인은 늘 새로 본다
    if (at === 'queued') { move(); assert.equal(await turn('edge-1'), null, `${step}: 인출이 비어 있다`); } else { const got = await turn('edge-1', { between: move }); assert.equal(got.refused, true, `${step}: 시작을 승인하지 않는다`); }
    await r.done; assert.equal(touched('edge-1'), 0, step); if (step !== 'verify') assert.equal(changed('edge-9'), 0); assert.match(await note(id), /도는 사이에 실행할 곳이 바뀌었습니다/, `${step} · ${at}`); assert.deepEqual(tally(id), step === 'verify' ? { changed: 2 } : { pending: 2 });
  }
});

test('등록부를 읽지 못하게 되면 옛 위치로 계속 보내지 않고 멈춘다 — 고친 뒤 이어서 하면 끝난다', async () => {
  const broken = () => fs.writeFileSync(VCS, '{ 깨진 등록부');
  for (const ms of [2_000, 0]) {
    await fresh(); for (let i = 0; i < N; i += 1) bm(i); const id = await ready('등록부 못 읽음');
    let went = await drive(start(id), (n) => (n === 0 ? { during: () => { broken(); skew += ms; } } : {})); const op = await O.opRow(id);
    assert.deepEqual([went, op.status, tally(id)], [['edge-1:2'], 'paused', { changed: 2, pending: N - 2 }]); assert.match(op.note, ms ? /담당 엣지를 다시 확인하지 못해 멈췄습니다\(등록부를 읽지 못함\) — 보내지 않은 서버는 그대로 남습니다/ : /담당 엣지를 다시 확인하지 못했습니다\(등록부를 읽지 못함\) — 서버에는 아무것도 보내지 않았습니다/);
    corps({ vcA: 'edge-1', vcB: 'edge-2' }); went = await drive(start(id)); assert.deepEqual([went, tally(id), touched('edge-2')], [['edge-1:2', 'edge-1:2'], { changed: N }, 0]);
  }
});

test('담당이 그대로면 아무것도 달라지지 않는다 — 이름 · 다른 법인만 바뀌어도 끝까지 간다', async () => {
  for (const act of [() => {}, () => { for (const b of Reg.listBmServers()) Reg.saveBmServer({ ...b, addrOnly: true, name: `새-${b.name}` }); }, () => corps({ vcA: 'EDGE-1', vcB: 'edge-7', vcC: 'edge-8' })]) {
    await fresh(); for (let i = 0; i < N; i += 1) bm(i); const id = await ready('그대로'); const went = await drive(start(id), (n) => (n === 0 ? { during: () => { act(); skew += 2_000; } } : {}));
    assert.deepEqual([went.length, tally(id), touched('edge-2')], [3, { changed: N }, 0], String(act)); assert.doesNotMatch(await note(id), /도는 사이에|담당 엣지를/);
  }
});

/* ═══ 2. 적힌 엣지의 뜻이 바뀌었다 ═══ */

test('회차를 만들 때 엣지마다 맡은 것으로 보이던 법인을 적는다 — 등록값과 자료의 주인이 어긋나면 둘 다 · 확인되지 않은 것도 · 화면 응답에는 싣지 않는다', async () => {
  const edgesOf = async (id) => (await O.opRow(id)).cfg.edges.map((e) => e.join('/')).sort();
  await fresh(); bm(0); assert.deepEqual(await edgesOf(await make('법인 관리')), ['edge-1/vcA/u-vca', 'edge-2/vcB/u-vcb']);
  await fresh(); bm(0); declared({ vcA: ['Edge-1', 'edge-1'], vcB: ['edge-2', 'edge-3'], vcC: ['', 'edge-4', false], vcD: ['', ''], vcE: ['edge-1', ''], vcF: ['edge-1', 'edge-6'], vcG: ['edge-1', 'edge-8', false] });
  INV.setInventory('vcF', { vcenter: { id: 'vcF', status: 'connected' }, vms: [], hosts: [], datastores: [] }, 'edge-7', clockNow(), { verified: false });   // 공유 토큰이 이름만 바꿔 올렸다 — 주인은 확인된 엣지다
  const id = await make('등록값');
  assert.deepEqual(await edgesOf(id), ['/vcD/', 'edge-1/vcA/u-vca', 'edge-1/vcE/', 'edge-1/vcF/', 'edge-1/vcG/', 'edge-2/vcB/u-vcb', 'edge-3/vcB/u-vcb', 'edge-4/vcC/', 'edge-6/vcF/', 'edge-7//', 'edge-8/vcG/'], '누가 맡는지 모르던 법인은 이름을 빈칸으로 적는다 · 맡은 법인이 없던 이름(edge-7)도 그때 알던 것은 적는다');
  for (const view of [await O.opView(id), await O.listOps(), await V.targetsWithStatus('os')]) assert.equal(JSON.stringify(view).includes('"edges"'), false);
  await fresh(); bm(0); corps({ vcA: 'local' }); noInv(); assert.deepEqual((await O.opRow(await make('엣지 없음'))).cfg.edges, [['edge-1', '', '']], '맡은 엣지가 하나도 없는 것과 모르는 것은 다르다 — 적지 않으면 뒤에 생긴 엣지까지 그때의 것이 된다(줄에 적힌 이름만 남는다)'); await fresh(); bm(0); for (const kind of ['idrac', 'esxi']) assert.deepEqual((await T.loadTargets(kind)).edges.map((e) => e.join('/')).sort(), ['edge-1/vcA/u-vca', 'edge-2/vcB/u-vcb'], `${kind} — 등록 줄에 엣지를 적지 않아도 보낸 값의 결과는 값을 보낸 엣지에서 확정한다`);
});

/* 등록 줄 하나(법인 A · 엣지 edge-1)를 다시 맞춘 결과 — 차례는 실제와 같다: 줄 → 회차가 엣지 목록을 적음 → 새 엣지가 토큰을 받음 → 담당이 바뀜. row = 회차 뒤에 그 줄에 한 일 · before = 회차를 만들 때의 담당 · born = 회차 뒤에 토큰을 받은 새 엣지들 · mode = 무엇을 하러 가는가('' 점검 · 변경 · 're' 재검증 · 'settle' 보낸 값의 결과를 확정하는 검증) */
const askAll = async (now, { row = '그대로', agent = 'edge-1', before = () => {}, listed = true, mode = '', born = [] } = {}) => {
  await fresh(); before(); for (const t of Tok.listAgentTokens()) Tok.revokeAgentToken(t.agent); const b = bm(0, { agent, ...(row === '법인 없음' ? { vcenterId: '' } : {}) }); const edges = listed ? await T.edgesNow() : undefined; const since = Date.now() - 1; for (const n of born) Tok.issueAgentToken(n);
  const reg = `bm:${b.id}`; const t = { key: reg, corp: 'vcA', exec: `edge:${agent}`, ref: { reg, host: ipOf(0), port: 22, agent, vcenterId: 'vcA', family: 'linux' } };
  if (row === '지움') Reg.removeBmServer(b.id); if (row === '다른 서버') Reg.saveBmServer({ ...b, addrOnly: true, host: '10.0.0.99' }); if (row === '고침') rename('edge-9'); if (row === '중앙으로') rename('');
  const out = {}; for (const [name, act] of Object.entries(now)) { noInv(); act(); const x = (await T.execNow('os', edges, since))(t, mode); out[name] = x.reason || x.exec; } return out;
};
const E1 = 'edge:edge-1'; const E9 = 'edge:edge-9'; const MOVED = 'exec-moved';

test('적힌 엣지 이름이 회차 뒤에 다른 법인으로 넘어갔으면 — 등록 줄이 그대로면 보내지 않고, 줄을 고쳤으면 그 줄대로 간다 · 지웠거나 주소를 고쳤으면 보낸 값의 결과만 그 법인의 지금 담당(확인된 것만)에서 확정한다', async () => {
  const NOW = {
    '이름이 넘어감': [() => corps({ vcA: 'edge-9', vcB: 'edge-1' }), MOVED, E9],
    '이름이 넘어감(대문자)': [() => corps({ vcA: 'edge-9', vcB: 'EDGE-1' }), MOVED, E9],
    '넘어감 · 이 법인은 중앙이 맡음': [() => corps({ vcA: 'local', vcB: 'edge-1' }), MOVED, MOVED],
    '넘어감 · 이 법인은 확인 못 함': [() => corps({ vcA: 'unknown', vcB: 'edge-1' }), MOVED, MOVED],
    '넘어감 · 이 법인의 등록이 사라짐': [() => corps({ vcB: 'edge-1' }), MOVED, MOVED],
    '등록값만 맞바꿈(자료의 주인은 아직 옛 엣지)': [() => declared({ vcA: ['edge-9', 'edge-1'], vcB: ['edge-1', 'edge-2'] }), MOVED, MOVED],
    '자료의 주인만 맞바꿈(등록값은 그대로)': [() => declared({ vcA: ['edge-1', 'edge-9'], vcB: ['edge-2', 'edge-1'] }), MOVED, MOVED],
    '등록값 · 주인 모두 맞바꿈': [() => declared({ vcA: ['edge-9', 'edge-9'], vcB: ['edge-1', 'edge-1'] }), MOVED, E9],
    '확인되지 않은 자료로만 넘어감': [() => declared({ vcA: ['', 'edge-9', false], vcB: ['', 'edge-1', false] }), MOVED, MOVED],
    '법인을 하나 더 맡음': [() => corps({ vcA: 'Edge-1', vcB: 'edge-1' }), E1, E1],
    '이름은 아무도 쓰지 않음': [() => corps({ vcA: 'edge-9', vcB: 'edge-2' }), E1, E9],
    '이 법인을 중앙이 맡음': [() => corps({ vcA: 'local', vcB: 'edge-2' }), E1, E1],
    '이 법인만 확인 못 함': [() => corps({ vcA: 'unknown', vcB: 'edge-2' }), E1, E1],
    '이 법인의 등록이 사라짐': [() => corps({ vcB: 'edge-2' }), E1, E1],
    '이 법인만 어긋남': [() => declared({ vcA: ['edge-9', 'edge-1'], vcB: ['edge-2', 'edge-2'] }), E1, E1],
    '그대로': [() => corps({ vcA: 'edge-1', vcB: 'edge-2' }), E1, E1],
  };
  const acts = Object.fromEntries(Object.entries(NOW).map(([k, v]) => [k, v[0]])); const want = (i) => Object.fromEntries(Object.entries(NOW).map(([k, v]) => [k, v[i]]));
  assert.deepEqual(await askAll(acts), want(1)); assert.deepEqual(await askAll(acts, { row: '법인 없음' }), want(1), '법인 칸이 빈 줄은 그때 그 엣지가 맡던 법인의 것이다'); assert.deepEqual(await askAll(acts, { agent: 'Edge-1' }), JSON.parse(JSON.stringify(want(1)).replaceAll(E1, 'edge:Edge-1')), '이름은 대소문자를 가리지 않는다');
  const born = ['edge-9']; const still = Object.fromEntries(Object.entries(NOW).map(([k, v]) => [k, v[2] === E9 ? v[1] : v[2]]));   // edge-9 가 회차를 만들 때도 있던 엣지면 이어받은 것으로 보지 않는다
  assert.deepEqual(await askAll(acts, { mode: 'settle', born }), want(1), '등록 줄이 그대로면 무엇을 하러 가든 같다');
  for (const [row, why] of [['지움', 'reg-gone'], ['다른 서버', 'other-server']]) { assert.deepEqual(await askAll(acts, { row, mode: 'settle', born }), want(2), row); assert.deepEqual(await askAll(acts, { row, mode: 'settle' }), still, `${row} — 이미 있던 엣지`); assert.deepEqual([...new Set(Object.values(await askAll(acts, { row, born })))], [why], '점검 · 변경 · 재검증은 지금 등록에 없는 주소로 가지 않는다'); }
  assert.deepEqual([...new Set(Object.values(await askAll(acts, { row: '고침' })))], [E9], '사람이 고친 줄은 그 줄을 따른다'); assert.deepEqual([await askAll(acts, { row: '중앙으로' }), await askAll(acts, { row: '중앙으로', born })], [still, want(2)], '엣지 칸을 비웠다 — 써 온 곳에서 계속하고, 그곳을 쓸 수 없으면 이어받은 새 엣지다');
  for (const [row, mode] of [['그대로', ''], ['지움', 'settle']]) assert.deepEqual([...new Set(Object.values(await askAll(acts, { row, mode, listed: false })))], [E1], `${row} — 목록이 없는 회차는 견줄 것이 없다(적힌 대로)`);
});

test('넘어가지 않은 것은 막지 않는다 — 법인을 나눠 맡긴 앞 엣지 · 처음부터 다른 법인의 엣지를 적은 줄 · 다시 등록한 vCenter', async () => {
  // 한 회사의 두 엣지가 법인을 나눠 맡는다 — 앞 엣지로만 닿는 서버를 계속 그 엣지로 보낸다(재현: ‘결과 모름’ 서버를 확인할 길이 없었다)
  const two = { '이 법인을 둘째 엣지에 넘김': () => corps({ vcA: 'edge-3', vcB: 'edge-2', vcC: 'edge-1' }), '넘기고 다른 법인을 받음': () => corps({ vcA: 'edge-3', vcB: 'edge-1', vcC: 'edge-1' }) };
  const both = () => corps({ vcA: 'edge-1', vcB: 'edge-2', vcC: 'edge-1' });
  for (const [row, born] of [['그대로', ['edge-3']], ['지움', []], ['지움', ['edge-3']]]) assert.deepEqual(Object.values(await askAll(two, { row, before: both, born, mode: row === '지움' ? 'settle' : '' })), [E1, E1], `${row} — 토큰이 그대로면 무엇을 넘기고 무엇을 받았든 같은 엣지다(8차 재현: 새 vCenter 를 하나 맡기만 해도 막혔다)`);
  // 처음부터 이 법인의 담당이 아닌 엣지를 적은 줄 — 그 엣지가 그때 맡던 법인을 지금도 맡는지로 본다
  const side = { '그대로': [() => corps({ vcA: 'edge-1', vcB: 'edge-2', vcC: 'edge-5' }), 'edge:edge-5'], '하나 더 맡음': [() => corps({ vcA: 'edge-1', vcB: 'edge-5', vcC: 'edge-5' }), 'edge:edge-5'], '이름이 넘어감': [() => corps({ vcA: 'edge-1', vcB: 'edge-5', vcC: 'edge-7' }), MOVED], '맡던 법인이 어긋남 · 새 법인을 맡음': [() => declared({ vcA: ['edge-1', 'edge-1'], vcB: ['edge-5', 'edge-5'], vcC: ['edge-5', 'edge-7'] }), MOVED], '이 법인을 맡게 됨': [() => corps({ vcA: 'edge-5', vcB: 'edge-2', vcC: 'edge-7' }), 'edge:edge-5'], '아무도 쓰지 않음': [() => corps({ vcA: 'edge-1', vcB: 'edge-2', vcC: 'edge-7' }), 'edge:edge-5'] };
  assert.deepEqual(await askAll(Object.fromEntries(Object.entries(side).map(([k, v]) => [k, v[0]])), { agent: 'edge-5', before: side['그대로'][0] }), Object.fromEntries(Object.entries(side).map(([k, v]) => [k, v[1]])));
  assert.deepEqual(await askAll(Object.fromEntries(Object.entries(side).map(([k, v]) => [k, v[0]])), { agent: 'edge-5', before: side['그대로'][0], row: '지움', mode: 'settle' }), Object.fromEntries(Object.entries(side).map(([k, v]) => [k, v[1]])), '줄을 지웠어도 — 이 법인을 맡은 적 없는 엣지가 보이지 않게 된 것은 담당이 바뀐 것이 아니다. 그 이름이 넘어갔으면 이 법인의 다른 엣지가 대신하지 않는다(그 엣지는 이 서버를 다뤄 본 적이 없다)');
  // 같은 엣지를 적은 두 줄 — 한 법인을 넘기고 다른 법인을 받았어도 토큰이 그대로면 두 줄 다 그 엣지다
  await fresh(); both(); const list = await T.edgesNow(); const rows = ['vcA', 'vcC'].map((corp, i) => { const b = bm(i, { vcenterId: corp }); return { key: `bm:${b.id}`, corp, ref: { reg: `bm:${b.id}`, host: ipOf(i), port: 22, agent: 'edge-1', vcenterId: corp, family: 'linux' } }; });
  two['넘기고 다른 법인을 받음'](); const at = await T.execNow('os', list); assert.deepEqual(rows.map((t) => { const x = at(t); return x.reason || x.exec; }), [E1, E1]);
  // 어느 법인도 맡지 않던 곁 엣지가 처음으로 법인을 맡게 됐다 — 그 이름의 엣지가 같은 기계인지 알 수 없다
  assert.deepEqual(await askAll({ 곁: () => corps({ vcA: 'edge-1', vcB: 'edge-5' }) }, { agent: 'edge-5' }), { 곁: MOVED });
  // vCenter 를 지우고 다시 등록했거나(번호만 새것) 새 vCenter 를 세웠다 — 아무도 맡지 않던 법인을 맡은 것은 이름이 넘어간 근거가 아니다. 고유 번호를 몰라도 같다
  const again = (uuid) => () => { corps({ vcA2: 'edge-1', vcB: 'edge-2' }); seen({ vcA2: uuid, vcB: 'U-vcB' }); };
  assert.deepEqual(await askAll({ '같은 vCenter': again('U-vcA'), '다른 vCenter': again('U-new'), '모름': again('') }), { '같은 vCenter': E1, '다른 vCenter': E1, '모름': E1 });
  assert.deepEqual(await askAll({ '그때도 몰랐음': again('') }, { before: () => seen({ vcA: '', vcB: 'U-vcB' }) }), { '그때도 몰랐음': E1 });
});

test('앞 판이 만든 회차에는 올린 뒤 처음 도는 정리가 그때의 엣지 목록을 적는다 — 그 뒤에 넘어간 이름은 막는다 · 새 판의 회차는 건드리지 않는다', async () => {
  await fresh(); for (let i = 0; i < 3; i += 1) bm(i); const id = await ready('앞 판의 회차'); const cfgOf = (x) => JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', x).cfg); const now = cfgOf(id).edges; assert.deepEqual(now, [['edge-1', 'vcA', 'u-vca'], ['edge-2', 'vcB', 'u-vcb']]);
  const like = (name, kind, status, cfg) => { db.run("INSERT INTO ops (id, campaign, kind, scope, title, status, phase, wave, cfg, created_by, created_at, updated_at) VALUES (?, 'c', ?, 'fleet', 't', ?, 'created', -1, ?, 'alice', 1, 1)", name, kind, status, cfg); };
  const old = () => { db.run("UPDATE ops SET cfg = json_remove(cfg, '$.edges')"); assert.equal('edges' in cfgOf(id), false); };
  old(); like('닫음', 'os', 'done', '{"a":1}'); like('취소', 'os', 'cancelled', '{}'); like('장비', 'idrac', 'idle', '{}'); like('빈 목록', 'os', 'idle', '{"edges":[]}'); db.run("INSERT INTO ops (id, campaign, kind, scope, title, status, phase, wave, cfg, created_by, created_at, updated_at) VALUES ('깨짐', 'c', 'os', 'fleet', 't', 'done', 'created', -1, '{', 'alice', 1, 1)");
  const boot = () => { R._resetRunnerForTest(); R._setExecNowForTest(); };
  // 등록부를 못 읽는 동안에는 적지 못한다 — 고친 뒤의 다음 호출이 적는다
  boot(); fs.writeFileSync(VCS, '{ 깨진 등록부'); await R.recover(); assert.equal('edges' in cfgOf(id), false); corps({ vcA: 'edge-1', vcB: 'edge-2' }); await R.recover();
  assert.deepEqual([cfgOf(id).edges, cfgOf('닫음'), cfgOf('취소'), cfgOf('장비'), cfgOf('빈 목록'), db.get("SELECT cfg FROM ops WHERE id = '깨짐'").cfg], [now, { a: 1, edges: now }, {}, { edges: now }, { edges: [] }, '{']);
  db.run("DELETE FROM ops WHERE id != ?", id); swap(); await assert.rejects(start(id), (e) => e.code === 'no-exec' && e.message.includes(REASONS[MOVED])); assert.deepEqual([tally(id), touched('edge-1')], [{ pending: 3 }, 0]);
  boot(); await R.recover(); assert.deepEqual(cfgOf(id).edges, now, '이미 적힌 목록은 다시 켜도 그대로다');
  // 정리를 거치지 않고 곧바로 시작해도 먼저 적는다(시작 · 점검 · 검증 · 틱이 모두 정리를 먼저 부른다)
  corps({ vcA: 'edge-1', vcB: 'edge-2' }); net.set('edge-1', site(3)); old(); boot(); const went = await drive(start(id)); assert.deepEqual([went, cfgOf(id).edges, tally(id)], [['edge-1:2', 'edge-1:1'], now, { changed: 3 }]);
});

test('담당을 등록값으로 정한 법인도 같다 — 도는 사이 이름이 넘어가면 남은 서버는 가지 않고, 주기 재검증도 새 비밀번호를 보내지 않는다', async () => {
  const before = () => declared({ vcA: ['edge-1', 'edge-1'], vcB: ['edge-2', 'edge-2'] }); const nets = () => { net.set('edge-9', net.get('edge-1')); net.set('edge-1', net.get('edge-2')); net.delete('edge-2'); };
  // 관리자가 등록값을 맞바꿨다 — 새 엣지가 올린 자료는 403 이라 주인은 옛 엣지로 남는다(수신이 그렇게 한다)
  const half = () => { declared({ vcA: ['edge-9', 'edge-1'], vcB: ['edge-1', 'edge-2'] }); nets(); };
  for (const ms of [0, 2_000]) {
    await fresh(); before(); for (let i = 0; i < N; i += 1) bm(i); const id = await ready('등록값'); let went = await drive(start(id), (n) => (n === 0 ? { during: () => { half(); skew += ms; } } : {}));
    assert.deepEqual([went, touched('edge-1'), changed('edge-9'), tally(id)], [['edge-1:2'], 0, 2, { changed: 2, pending: N - 2 }], `${ms}`); await assert.rejects(start(id), (e) => e.code === 'no-exec' && e.message.includes(REASONS[MOVED]));
    rename('edge-9'); went = await drive(start(id)); assert.deepEqual([went, touched('edge-1'), tally(id)], [['edge-9:2', 'edge-9:2'], 0, { changed: N }], '줄을 고치면 이어서 끝난다');
  }
  await fresh({ reverifyHours: 1 }); before(); for (let i = 0; i < 2; i += 1) bm(i); const id = await ready('주기 재검증'); await drive(start(id)); assert.deepEqual(tally(id), { changed: 2 }); wipe(); half(); skew += 2 * 3_600_000;
  await R.tick(); for (let i = 0; i < 200 && R.isRunning(id); i += 1) await new Promise((ok) => { setTimeout(ok, 5); }); assert.deepEqual([E._peekForTest().length, touched('edge-1'), tally(id)], [0, 0, { changed: 2 }]); assert.match(await note(id), /담당 엣지가 바뀜/);
});

test('옛 이름이 남은 줄 — 단계는 시작하지 않고(까닭과 할 일), 점검은 그 까닭으로 남기며, 줄을 고치면 이어서 끝난다', async () => {
  await fresh(); for (let i = 0; i < 3; i += 1) bm(i); const id = await ready('줄을 안 고침'); swap();
  await assert.rejects(start(id), (e) => e.status === 409 && e.code === 'no-exec' && e.message.includes(REASONS['exec-moved'])); assert.deepEqual([tally(id), touched('edge-1')], [{ pending: 3 }, 0]);
  rename('edge-9'); const went = await drive(start(id)); assert.deepEqual([went, tally(id), touched('edge-1')], [['edge-9:2', 'edge-9:1'], { changed: 3 }, 0]);
  await fresh(); for (let i = 0; i < 3; i += 1) bm(i); const p = await make('점검 전에 옮김'); swap(); assert.deepEqual(await drive(R.startPrecheck(p)), []);
  assert.deepEqual([tally(p, 'pre_state'), tally(p, 'pre_reason'), touched('edge-1')], [{ unreachable: 3 }, { 'exec-moved': 3 }, 0]); assert.match(await note(p), /담당 엣지가 바뀜/);
  assert.ok(!/[`*]/.test(REASONS['exec-moved']), '사유 문구는 강조 · 백틱 없이');
});

/* ═══ 3. 담당을 다시 보는 함수 ═══ */

test('담당을 다시 보는 함수는 기다리지 않는다 — 부를 때의 등록부로 답하고, 앞서 받은 함수는 그대로이며, 못 읽으면 던진다', async () => {
  await fresh(); const b = bm(0); const t = { key: `bm:${b.id}`, corp: 'vcA', ref: { reg: `bm:${b.id}`, host: ipOf(0), port: 22, agent: 'edge-1', vcenterId: 'vcA' } }; const v = { key: 'vm:vcA:vm-1', corp: 'vcA', ref: {} };
  for (const kind of ['os', '']) {
    corps({ vcA: 'edge-1', vcB: 'edge-2' }); rename('edge-1'); const first = await T.execNow(kind); const at = (f) => [f(t).exec, f(v).exec]; assert.deepEqual(at(first), ['edge:edge-1', 'edge:edge-1']);
    corps({ vcA: 'edge-5', vcB: 'edge-2' }); rename('edge-6'); const second = first.again(); assert.equal(typeof second, 'function'); assert.equal('then' in second, false); assert.deepEqual([at(second), at(first)], [['edge:edge-6', 'edge:edge-5'], ['edge:edge-1', 'edge:edge-1']]);
    corps({ vcA: 'local', vcB: 'edge-2' }); assert.deepEqual(at(second.again()), ['edge:edge-6', 'local'], '이어서 몇 번이든');
    fs.writeFileSync(VCS, '{'); assert.throws(() => second.again(), (e) => e.status === 503 && /vCenter 등록부를 읽지 못했습니다/.test(e.message)); corps({ vcA: 'edge-1', vcB: 'edge-2' }); assert.deepEqual(at(second.again()), ['edge:edge-6', 'edge:edge-1']);
  }
});

/* ═══ 4. 옛 판본 엣지의 저장 계정 ═══ */

test('번호가 갈린 VM 이 든 묶음을 옛 판본 엣지에 맡기면 저장 계정을 갱신하지 않은 서버 수가 회차 메모에 남는다 — 올린 뒤의 재검증이 그 줄을 거둔다', async () => {
  await fresh({ credSync: true, batchSize: 10 }); R._setExecNowForTest(async () => () => null); const ex = 'edge:edge-1'; const all = net.get('edge-1');
  const rows = [lin('a', { key: 'vm:vcA:a~2', reg: 'vm:vcA:a', exec: ex, corp: 'vcA' }), lin('b', { key: 'vm:vcA:b', reg: 'vm:vcA:b', exec: ex, corp: 'vcA' }), lin('c', { key: 'vm:vcA:c', reg: 'vm:vcA:c', exec: ex, corp: 'vcA' })];
  for (const r of rows) all.set(r.ip, { acc: { root: C[0] }, log: [], ...(r.name === 'c' ? { change: 'policy' } : {}) });
  const OLD = { claim: { demo: null } }; const jobs = []; const seen = (o) => ({ ...o, reply: (job) => { jobs.push([job.kind, job.args.credSync]); return job.args.credSync === true && job.kind !== 'precheck' ? { credsync: { updated: 1, skipped: 1, failed: 0, reasons: { 'no-entry': 1 }, old: 77 } } : {}; } });
  const id = (await B.mk('옛 엣지', rows, ACC)).id; await drive(R.startPrecheck(id), () => seen(OLD)); assert.equal(await note(id), '', '점검은 저장하지 않는다 — 말할 것이 없다'); await plan(id);
  await drive(start(id), () => seen(OLD)); assert.deepEqual([jobs.at(-1), tally(id)], [['change', false], { changed: 2, failed: 1 }]);
  const line = '법인 엣지 ‘edge-1’ 저장 계정 — 엣지가 옛 판본이라 서버 2대의 저장 비밀번호는 갱신하지 않음(엣지를 업그레이드한 뒤 재검증하면 저장된 값을 확인해, 바꾸기 전의 값이면 갱신합니다)'; assert.ok((await note(id)).split(' · ').includes(line), await note(id));
  assert.deepEqual(E.edgeCredSyncView().map(({ agent, kind, updated, old }) => [agent, kind, updated, old]), [['edge-1', 'change', 0, 2]]);
  await drive(R.startVerify(id, { re: true }), () => seen({})); assert.deepEqual(jobs.at(-1), ['verify', true]); const after2 = await note(id); assert.doesNotMatch(after2, /옛 판본/); assert.match(after2, /저장 계정 — 갱신 1, 건너뜀 1/);
  // 갈린 번호가 없으면 옛 엣지에도 예전처럼 시킨다
  const plain = [lin('d', { key: 'vm:vcA:d', reg: 'vm:vcA:d', exec: ex, corp: 'vcA' })]; all.set(plain[0].ip, { acc: { root: C[0] }, log: [] }); const p = (await B.mk('갈리지 않음', plain, ACC)).id; await drive(R.startPrecheck(p), () => seen(OLD)); await plan(p); await drive(start(p), () => seen(OLD));
  assert.deepEqual(jobs.at(-1), ['change', true]); assert.doesNotMatch(await note(p), /옛 판본/);
});

test('공통 계정을 나누는 회차 — 번호가 갈린 VM 이 든 묶음은 기록 번호를 모르는 판의 엣지에 보내지 않는다(저장 갱신을 끄면 나누기까지 빠진 채 바뀐다): 그 VM 만 대기로 남아 나머지는 끝까지 가고, 엣지를 올리면 이어서 끝난다', async () => {
  await fresh({ credSync: true, batchSize: 3 }); R._setExecNowForTest(async () => () => null); const ex = 'edge:edge-1'; const all = net.get('edge-1'); const jobs = [];
  const rowsOf = (tag) => ['a', 'b', 'c', 'd', 'e'].map((x, i) => { const n = tag + x; const r = lin(n, { key: `vm:vcA:${n}${i % 2 ? '' : '~2'}`, reg: `vm:vcA:${n}`, exec: ex, corp: 'vcA' }); all.set(r.ip, { acc: { root: C[0] }, log: [] }); return r; });
  const seen = (claim) => ({ claim, reply: (job) => { jobs.push([job.kind, job.args.credSync, job.args.targets.map((t) => t.key.slice(7)).join(' ')]); return job.args.credSync === true && job.kind !== 'precheck' ? { credsync: { updated: 1, skipped: 0, failed: 0, split: 0, reasons: {} } } : {}; } });
  const OLD = { demo: null, split: true }; const NEW = { demo: false, split: true }; const make = async (tag, o) => { const id = (await B.mk(`나눔-${tag}`, rowsOf(tag), { ...ACC, ...o })).id; await drive(R.startPrecheck(id), () => seen(OLD)); await plan(id); jobs.length = 0; return id; };
  // 엣지는 몇 초마다 묻는다(줄 선 묶음이 없어도) — 중앙은 그 표지로 엣지의 판을 안다
  const poll = (claim) => E.takeEdgeJobs('edge-1', { startAck: true, tls: true, enc: true, ...claim }); const why = (x) => Object.fromEntries(db.all('SELECT key, state, reason, wave FROM op_targets WHERE op_id = ?', x).filter((r) => r.reason).map((r) => [r.key.slice(7), [r.state, r.reason, r.wave].join()])); const LEFT = (tag) => Object.fromEntries(['a', 'c', 'e'].map((x) => [`${tag}${x}~2`, 'pending,edge-old,-1']));
  const id = await make('p', { splitShared: true }); const pv = await R.previewWave(id); assert.deepEqual([pv.rows.length, pv.stuck.size, [...new Set(pv.stuck.values())]], [5, 3, ['edge-old']], '시작하기 전에 안다'); await drive(start(id), () => seen(OLD));
  assert.deepEqual([jobs, tally(id), why(id)], [[['change', true, 'pb pd']], { changed: 2, pending: 3 }, LEFT('p')]); assert.equal((await O.opRow(id)).status, 'idle'); assert.match(await note(id), /판이 낮은 법인 엣지가 맡아 이 서버만의 비밀번호를 둘 수 없는 서버 3대에는 보내지 않았습니다 — 대기로 남으며, 까닭이 풀리면 다음 시작에 들어갑니다/);
  await assert.rejects(start(id), (e) => e.code === 'no-exec' && /법인 엣지의 판이 낮음.*최신판으로 올린 뒤 다시 시작하세요$/.test(e.message)); poll(NEW); jobs.length = 0; await drive(start(id), () => seen(NEW)); assert.deepEqual([jobs, tally(id), why(id)], [[['change', true, 'pa~2 pc~2 pe~2']], { changed: 5 }, {}]);
  // 중앙이 막 켜져 그 엣지의 판을 아직 모른다 — 가져가는 순간에 거절되고, 그 서버만 빠져 나머지는 이어 간다. 첫 묶음이 모두 그런 서버여도 같다
  for (const size of [3, 2]) { const tag = `s${size}`; const x = await make(tag, { splitShared: true }); db.run("UPDATE op_targets SET seq = seq + CASE WHEN key LIKE '%~2' THEN 0 ELSE 100 END WHERE op_id = ?", x); const live = await O.opRow(x); live.cfg.settings.batchSize = size; await O.setOp(x, { cfg: live.cfg }); E._resetForTest(); assert.equal((await R.previewWave(x)).stuck.size, 0, '전제 — 모르면 막지 않는다'); let asked = 0; await drive(start(x), () => { asked += 1; return seen(OLD); }); assert.equal(asked, size === 3 ? 2 : 3, '한 번 거절된 뒤에는 그런 서버를 다시 줄 세우지 않는다(거절 한 번 + 나머지)');
    assert.deepEqual([tally(x), why(x), (await O.opRow(x)).status, jobs.some((j) => /~2/.test(j[2]) && j[0] === 'change' && j[2].startsWith(tag))], [{ changed: 2, pending: 3 }, LEFT(tag), 'idle', false], `묶음 ${size}`); assert.match(await note(x), /법인 엣지 ‘edge-1’ 의 판이 낮아/); }
  // 나누기를 모르는 판이면 번호와 상관없이 모두 보내지 않는다(시작하기 전에 거절) · 나누지 않는 회차는 막지 않는다
  { const x = await make('n', { splitShared: true }); poll({ demo: null, split: false }); assert.equal((await R.previewWave(x)).stuck.size, 5); await assert.rejects(start(x), (e) => e.code === 'no-exec'); assert.deepEqual([tally(x), why(x)], [{ pending: 5 }, {}]); const y = await make('m', {}); poll({ demo: null, split: false }); assert.equal((await R.previewWave(y)).stuck.size, 0); poll(NEW); }
  // 새 엣지는 모두 받는다 · 나누지 않는 회차는 예전 그대로다(따로 묶지 않고, 저장 갱신만 시키지 않는다)
  const two = await make('q', { splitShared: true }); poll(NEW); jobs.length = 0; await drive(start(two), () => seen(NEW)); assert.deepEqual([jobs.map((j) => j[2].split(' ').sort().join(' ')).sort(), tally(two)], [['qa~2 qc~2 qe~2', 'qb', 'qd'], { changed: 5 }], '새 엣지는 따로 묶인 것도 받는다');
  const three = await make('r', {}); await drive(start(three), () => seen(OLD)); assert.deepEqual([jobs, tally(three)], [[['change', false, 'ra~2 rb rc~2'], ['change', false, 'rd re~2']], { changed: 5 }], '나누지 않는 회차');
});

test('저장 계정 요약의 한 줄 — 옛 판본이라 시키지 않은 수는 중앙만 적고, 엣지가 여럿이면 더한다', () => {
  assert.equal('old' in Z.sanitizeEdgeCredSync({ updated: 1, old: 5 }), false, '엣지가 보낸 칸이 아니다');
  const zero = { updated: 0, skipped: 0, failed: 0, reasons: {} }; const said = (n) => `엣지가 옛 판본이라 서버 ${n}대의 저장 비밀번호는 갱신하지 않음(엣지를 업그레이드한 뒤 재검증하면 저장된 값을 확인해, 바꾸기 전의 값이면 갱신합니다)`;
  assert.equal(Z.credSyncNote(zero, 'a'), ''); assert.equal(Z.credSyncNote(null, 'a'), ''); assert.equal(Z.credSyncNote({ ...zero, old: 3 }, 'a'), `법인 엣지 ‘a’ 저장 계정 — ${said(3)}`);
  assert.equal(Z.credSyncNote({ ...zero, updated: 2, old: 3 }, 'a'), `법인 엣지 ‘a’ 저장 계정 — 갱신 2, 건너뜀 0, ${said(3)}`); assert.equal(Z.credSyncNote({ ...zero, failed: 1, reasons: { 'write-failed': 1 } }, 'a'), '법인 엣지 ‘a’ 저장 계정 — 갱신 0, 건너뜀 0, 실패 1(등록부에 쓰지 못함 1)');
  let sum = Z.addCredSync(null, { ...zero, old: 2 }); sum = Z.addCredSync(sum, { ...zero, updated: 4 }); sum = Z.addCredSync(sum, { ...zero, old: 5 }); assert.deepEqual([sum.updated, sum.old], [4, 7]); assert.equal('old' in Z.addCredSync(null, zero), false);
  assert.equal(Z.credSyncAll([{ ...zero, old: 2 }, zero, { ...zero, updated: 1 }]), `법인 엣지 2곳 저장 계정 — 갱신 1, 건너뜀 0, ${said(2)}`); assert.ok(!said(1).includes(' · '), '조각 안에 가운뎃점을 쓰지 않는다 — 회차 메모가 그 글자로 나눈다');
});

/* ═══ 5. 설정 변경 요청 ═══ */

test('합칠 수 없는 앞 요청을 새 요청이 대신하면 그 사실을 돌려준다 — 설정 파일이 손상됐거나 손으로 고쳐진 뒤', async () => {
  const FILE = path.join(B.tmp, 'pwrotate-settings.json'); const T0 = clockNow(); const ask = (input, at = T0, by = 'alice') => St.proposeSettings(input, { by, approvers: 1, at });
  const begin = async () => { await fresh(); St.saveSettings({ ...St.DEFAULTS, tryWindowMin: 90, batchSize: 7 }); St._resetSettingsPendingForTest(); const a = ask({ tryWindowMin: 30 }); assert.deepEqual([a.applied, 'droppedPending' in a, 'merged' in a], [false, false, false]); return a; };
  await begin(); let r = ask({ reverifyHours: 0 }, T0 + 1); assert.deepEqual([r.merged, 'droppedPending' in r], [['tryWindowMin'], false], '기준이 같으면 합친다(대신한 것이 아니다)');
  for (const spoil of [() => fs.writeFileSync(FILE, '{"two'), () => fs.writeFileSync(FILE, JSON.stringify({ ...St.loadSettings(), batchSize: 5 }))]) {
    await begin(); spoil(); r = ask({ reverifyHours: 0 }, T0 + 1); assert.deepEqual([r.applied, r.droppedPending, 'merged' in r], [false, { requestedBy: 'alice', requestedAt: T0 }, false], String(spoil));
    assert.deepEqual([St.pendingSettings(T0 + 1).requestedAt, St.pendingSettings(T0 + 1).weak.map((w) => w.code).includes('try-window-shorter')], [T0 + 1, false]);
    const again = ask({ reverifyHours: 0, twoPerson: false }, T0 + 2); assert.equal('droppedPending' in again, false, '다음 요청은 다시 합쳐진다');
    assert.throws(() => ask({ twoPerson: false }, T0 + 3, 'bob'), (e) => e.code === 'approval-pending', '다른 사람의 요청은 대신하지 않는다');
  }
  await begin(); fs.writeFileSync(FILE, '{"two'); r = ask({ reverifyHours: 0 }, T0 + St.SETTINGS_APPROVAL_TTL_MS); assert.equal('droppedPending' in r, false, '시한이 지난 요청은 이미 없는 것이다');
  St._resetSettingsPendingForTest(); await fresh();
});
