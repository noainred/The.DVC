import './_isolateConfig.js';
/**
 * pwrotateRunner3124.test.js — v3.124: **도는 회차의 실행 위치**와 말없이 사라지던 두 가지.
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
const net = new Map();   // 엣지 이름 → 그 엣지의 망(주소 → 가짜 서버)
const N = 6; const ipOf = (i) => `10.0.0.${i + 1}`;
const site = (n = N) => new Map(Array.from({ length: n }, (_, i) => [ipOf(i), { acc: { root: C[0] }, log: [] }]));
/** 서버 등록부의 한 줄. */
const bm = (i, o = {}) => { const r = Reg.saveBmServer({ name: `srv-${i}`, host: ipOf(i), os: 'linux', port: 22, username: 'root', addrOnly: true, mounts: ['/'], vcenterId: 'vcA', agent: 'edge-1', ...o }); if (!r.ok) throw new Error(r.reason); return Reg.listBmServers().find((b) => b.host === (o.host || ipOf(i)) && b.name === (o.name || `srv-${i}`)); };
const rename = (to) => { for (const b of Reg.listBmServers()) { const r = Reg.saveBmServer({ ...b, addrOnly: true, agent: to }); if (!r.ok) throw new Error(r.reason); } };

/** 처음으로 — 법인 A = edge-1 · 법인 B = edge-2, 두 망은 같은 주소의 다른 서버들이다. */
async function fresh(settings = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  await reset({ batchSize: 2, perAccountTries: 2, ...settings }); R._setExecNowForTest(); skew = 0; Date.now = () => clockNow() + skew;
  corps({ vcA: 'edge-1', vcB: 'edge-2' }); net.clear(); net.set('edge-1', site()); net.set('edge-2', site());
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

test('담당이 그대로면 아무것도 달라지지 않는다 — 등록 줄을 지우거나 이름 · 다른 법인만 바뀌어도 끝까지 간다', async () => {
  for (const act of [() => {}, () => { for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); }, () => { for (const b of Reg.listBmServers()) Reg.saveBmServer({ ...b, addrOnly: true, name: `새-${b.name}` }); }, () => corps({ vcA: 'EDGE-1', vcB: 'edge-7', vcC: 'edge-8' })]) {
    await fresh(); for (let i = 0; i < N; i += 1) bm(i); const id = await ready('그대로'); const went = await drive(start(id), (n) => (n === 0 ? { during: () => { act(); skew += 2_000; } } : {}));
    assert.deepEqual([went.length, tally(id), touched('edge-2')], [3, { changed: N }, 0], String(act)); assert.doesNotMatch(await note(id), /도는 사이에|담당 엣지를/);
  }
});

/* ═══ 2. 적힌 엣지의 뜻이 바뀌었다 ═══ */

test('회차를 만들 때 그 법인의 담당이던 엣지만 표지를 단다 — 공개 응답에는 싣지 않는다', async () => {
  await fresh(); bm(0); bm(1, { agent: 'edge-2' }); bm(2, { agent: 'EDGE-1' }); bm(3, { vcenterId: '' }); bm(4, { agent: 'edge-lone' }); bm(5, { agent: '' });
  const id = await make('표지'); const refs = Object.fromEntries(db.all('SELECT name, ref FROM op_targets WHERE op_id = ?', id).map((t) => [t.name, JSON.parse(t.ref).duty]));
  assert.deepEqual(refs, { 'srv-0': 1, 'srv-1': undefined, 'srv-2': 1, 'srv-3': 1, 'srv-4': undefined, 'srv-5': undefined }, '법인을 적지 않은 줄은 그 엣지가 맡은 법인의 것이다(srv-3) · 다른 법인의 엣지 · 아무 법인도 맡지 않는 엣지 · 중앙은 표지가 없다');
  assert.equal((await V.targetsWithStatus('os')).rows.some((r) => 'duty' in r), false);
});

test('적힌 엣지가 이제 다른 법인을 맡으면 — 등록 줄이 옛 이름 그대로면 보내지 않고, 줄을 고쳤거나 지웠으면 지금 담당으로 간다', async () => {
  const NOW = { 'edge-9가 맡음 · 옛 이름은 다른 법인': { vcA: 'edge-9', vcB: 'edge-1' }, '옛 이름은 아무도': { vcA: 'edge-9', vcB: 'edge-2' }, '중앙이 맡음': { vcA: 'local', vcB: 'edge-1' }, '확인 못 함': { vcA: 'unknown', vcB: 'edge-1' }, '법인이 사라짐': { vcB: 'edge-1' }, 그대로: { vcA: 'edge-1', vcB: 'edge-2' }, '한 엣지가 둘 다': { vcA: 'Edge-1', vcB: 'edge-1' } };
  const ask = async (row, duty, agent = 'edge-1') => {
    await fresh(); const b = bm(0, { agent, ...(row === '법인 없음' ? { vcenterId: '' } : {}) }); const reg = `bm:${b.id}`; const t = { key: reg, corp: 'vcA', exec: `edge:${agent}`, ref: { reg, host: ipOf(0), port: 22, agent, vcenterId: 'vcA', family: 'linux', ...(duty ? { duty: 1 } : {}) } };
    if (row === '지움') Reg.removeBmServer(b.id); if (row === '다른 서버') Reg.saveBmServer({ ...b, addrOnly: true, host: '10.0.0.99' }); if (row === '고침') rename('edge-9'); if (row === '중앙으로') rename('');
    const out = {}; for (const [name, map] of Object.entries(NOW)) { corps(map); const x = (await T.execNow('os'))(t); out[name] = x.reason || x.exec; } return out;
  };
  const [moved, lone, local, unk, gone, same, both] = Object.keys(NOW);
  assert.deepEqual(await ask('그대로', true), { [moved]: 'exec-moved', [lone]: 'edge:edge-1', [local]: 'exec-moved', [unk]: 'edge:edge-1', [gone]: 'edge:edge-1', [same]: 'edge:edge-1', [both]: 'edge:edge-1' }, '확인하지 못한 것은 옮겨 간 것이 아니다 — 적힌 대로');
  assert.deepEqual(await ask('법인 없음', true), { [moved]: 'exec-moved', [lone]: 'edge:edge-1', [local]: 'exec-moved', [unk]: 'edge:edge-1', [gone]: 'edge:edge-1', [same]: 'edge:edge-1', [both]: 'edge:edge-1' });
  const now = { [moved]: 'edge:edge-9', [lone]: 'edge:edge-9', [local]: 'local', [unk]: 'edge:edge-1', [gone]: 'edge:edge-1', [same]: 'edge:edge-1', [both]: 'edge:edge-1' };   // 적힌 이름의 뜻이 바뀌었으면 그 법인의 지금 담당
  assert.deepEqual(await ask('지움', true), now); assert.deepEqual(await ask('다른 서버', true), now, '그 줄은 이제 다른 서버의 것이다');
  for (const row of ['그대로', '지움']) assert.deepEqual([...new Set(Object.values(await ask(row, false)))], ['edge:edge-1'], `${row} — 표지가 없는 앞 판의 회차 · 처음부터 다른 엣지를 적은 줄은 적힌 대로`);
  NOW[moved] = { vcA: 'edge-9', vcB: 'EDGE-1' }; for (const name of ['edge-1', 'Edge-1']) assert.deepEqual([(await ask('그대로', true, name))[moved], (await ask('지움', true, name))[moved], (await ask('그대로', true, name))[same]], ['exec-moved', 'edge:edge-9', `edge:${name}`], `엣지 이름은 대소문자를 가리지 않는다 — ${name}`);
  assert.deepEqual([...new Set(Object.values(await ask('고침', true)))], ['edge:edge-9']); assert.deepEqual([...new Set(Object.values(await ask('중앙으로', true)))], ['local'], '사람이 고친 줄은 그 줄을 따른다');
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
