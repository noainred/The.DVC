import './_isolateConfig.js';
/**
 * pwrotateKept3141.test.js — v3.141(6차 반증): **적지 않고 둔 저장 자리를 기억한다** — 바꾸는 순간 같은 서버인지 아직 몰라(VM 목록을 기다린다 · 지금 주소를 알려 오지 않는다 · 회차 뒤에 복제본이 켜졌다) 새 비밀번호를 적지 않은 등록 줄.
 *   ① 분명해진 뒤에는 ‘저장하지 못함’ 이라고 말하고 재검증이 적는다(법인을 적지 않은 줄 · 공통 계정의 줄 · 닫은 회차까지)  ② 다른 서버의 줄로 밝혀지면 덮지 않고, 그 값을 이 서버가 지나온 값으로 적지 않는다  ③ 표지(`ledger.seen`)의 꼴
 *   ④ 회차를 만든 뒤에 켜진 복제본  ⑤ 주소를 알려 오지 않는 VM  ⑥ ‘다른 서버’ 의 근거는 이번 점검이 확인한 값뿐이다 · 목록에 보이는 다른 법인의 VM  ⑦ 주기 재검증은 첫 수집을 기다린다
 * 왜: 6차 재현 — 풀린 뒤에도 옛 비밀번호가 남고 아무 말이 없거나(줄의 법인이 빈 칸), 적은 적 없는 자리를 ‘돌아갔다’ 고 했다. 복제본의 새 비밀번호가 운영 서버의 저장 값을 덮었다(배포판에도).
 * 등록부 · 대상 목록 · 회차는 실제 코드이고 서버만 가짜다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openRawDb } from './_rawDb.js';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwkept3141', { source: 'live' }); const { O, R, X, L, db, C, HOUR, reset, st, val, age, precheck, plan, wave, verify } = B;
const T = await import('../src/pwrotate/targets.js'); const U = await import('../src/pwrotate/unsaved.js'); const OR = await import('../src/pwrotate/oldRefs.js'); const Reg = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js');
const { hadKey } = await import('../src/pwrotate/credsync.js'); const DC = await import('../src/datacenter/store.js'); const G = await import('../src/gpu/settings.js'); const { store } = await import('../src/store.js'); const empty = store.snapshot; const uptime = process.uptime;
after(() => { X._setChannelsForTest(null); process.uptime = uptime; store.snapshot = empty; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name); const OLD = C[0]; const OTHERS = 'Other-Server-1!'; const LINUX = 'Rocky Linux 9 (64-bit)'; const WINDOWS = 'Microsoft Windows Server 2019 (64-bit)';
const me = 'vm:vc1:vm-1'; const [A, Z] = ['10.9.7.1', '10.9.7.2'];
/** 법인 { 번호: 담당 엣지('' = 중앙이 직접) }. */
const vcs = (map) => fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: Object.entries(map).map(([id, agent], i) => ({ id, name: id, host: `https://10.1.0.${i + 1}`, ...(agent ? { collectMode: 'site', managedBy: 'corp', remoteAgent: agent, corpAgent: agent } : { collectMode: 'direct' }) })) }));
/** 수집 목록 — VM [vCenter, 번호, 이름, 주소들(대표가 앞), 덮을 칸] · states = vCenter 의 수집 상태(적지 않으면 정상 · 끝의 ‘!’ = 목록이 오래됐다) · uuids = vCenter 의 고유 번호(주지 않으면 저마다 다르다). */
const snap = (vms, states = {}, uuids = {}) => { const ids = [...new Set([...vms.map((v) => v[0]), ...Object.keys(states)])]; store.snapshot = { ...empty, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vcenters: ids.map((id) => { const s = states[id] || 'connected'; return { id, status: s.replace('!', ''), ...(s.endsWith('!') ? { stale: true } : {}), ...(s === 'pending' ? {} : { instanceUuid: uuids[id] || `U-${id}` }) }; }), vms: vms.map(([vc, moref, name, ips, o = {}]) => ({ powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: LINUX, id: `${vc}:${moref}`, vcenterId: vc, name, ipAddress: ips[0] || '', ...(ips.length ? { ipAddresses: ips } : {}), instanceUuid: `I-${moref}`, ...o })) }; };
/** 이 회차의 VM — 지금 주소들. */
const mine = (...ips) => ['vc1', 'vm-1', 'srv1', ips]; const clone = (ips = [A], o = {}, vc = 'vc2') => [vc, 'vm-9', 'dr-srv', ips, o];
const groups = (map) => { DC.resetDatacenters(); for (const [id, list] of Object.entries(map)) { assert.equal(DC.addDatacenter({ id, name: id }).ok, true); for (const vc of list) assert.equal(DC.setVcenterDatacenter(vc, id).ok, true); } };
/** 처음으로 — VM 하나가 주소 A 에 있고, 그 서버는 A 와 Z 두 주소로 답한다. */
async function world(map = { vc1: '', vc2: '' }, acc = { acc: { root: OLD } }) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`); for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id); G.saveGpuGuestSettings({ enabled: true, vcenters: { vc1: { username: '', password: '', vms: { 'vc1:vm-1': null } } } }); OR._resetOldRefsForTest();
  await reset({ credSync: true }); R._setExecNowForTest(); DC.resetDatacenters(); vcs(map); snap([mine(A)]); const sv = { log: [], ...acc }; for (const ip of [A, Z]) B.servers.set(ip, sv); return sv;
}
let nth = 0;
/** 서버 등록부에 한 줄 — shared = 공통 계정으로 붙는 줄(그 비밀번호). */
const bm = (name, host, { shared = '', ...o } = {}) => {
  const r = Reg.saveBmServer({ name, host, os: 'linux', port: 22, username: 'root', password: shared ? '' : OLD, mounts: ['/'], vcenterId: 'vc1', enabled: true, ...o }); assert.ok(r.ok, r.reason);
  if (shared) { nth += 1; const a = KS.saveAccount({ name: `공통-${nth}`, kind: 'os', corp: '', username: 'root', password: shared }, { by: 'a' }); assert.ok(a.ok, a.reason); assert.equal(Reg.setBmServerCredRef(r.server.id, a.account.id).ok, true); }
  return `bm:${r.server.id}`;
};
const raw = (key) => Reg.listBmServersRaw().find((s) => `bm:${s.id}` === key);
/** 그 줄로 접속할 때 나가는 비밀번호 — 이 서버만의 값(나눈 줄)이 먼저다. */
const used = (key) => { const sv = raw(key); return sv.split?.password || sv.password || KS.accountById(sv.credRef)?.password; };
/** 적지 않고 둔 자리의 지문(`?<지문>`) — 그 줄의 그 값이다(빈 자리는 빈 값). */
const leftOf = async (key, password) => `?${await L.fingerprint(hadKey(key.slice(3), password))}`;
const ROOT = { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] };
/** 등록부 파일만 못 쓰는 상태(ENOSPC 흉내). */
const regFull = () => { const mv = fs.renameSync; fs.renameSync = (x, y) => { if (String(y).endsWith('bm-storage.json')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; return () => { fs.renameSync = mv; }; };
const open = async (o = {}) => { const id = (await O.createOp({ campaign: '둔 자리', kind: 'os', method: 'random', candidates: C, pilotCount: 50, accounts: ROOT, scope: { keys: [me] }, ...o }, { by: 'alice' })).id; await precheck(id); assert.deepEqual(B.pre(id, me), ['pending', ''], '점검'); await plan(id); return id; };
/** 회차 하나를 바꾼다(닫지 않는다) — late = 새 값을 만든 뒤 시작하기 직전에 달라진 목록. */
const change = async (o, late) => { const id = await open(o); late?.(); await wave(id, { ackAttention: true }); assert.deepEqual(st(id, me), ['changed', '']); return id; };
/** 화면이 세는 것 — 0 이 아닌 갈래만(‘again 1 hold 1’). */
const see = async (id) => { U.forgetView(id); const u = (await O.opView(id)).unsaved; return ['again', 'edge', 'back', 'hand', 'unread', 'hold'].filter((k) => u[k]).map((k) => `${k} ${u[k]}`).join(' '); };
const notes = async (id) => ((await U.unsavedOf(await O.opRow(id))).get(me)?.notes || []).join('\n'); const again = async (id) => { age(HOUR); await verify(id, { re: true }); };
const count = async (id) => { const u = await R.waveShared(await O.opRow(id), db.all('SELECT * FROM op_targets WHERE op_id = ?', id)); return [u.n, u.unsureN, u.waitN]; };
const HELD = /주소는 같지만 같은 서버인지 알 수 없어/;
/** 저장 계정 갱신 — 다음에 만드는 회차부터. */
const storing = (credSync) => B.St.saveSettings({ ...B.St.DEFAULTS, twoPerson: false, waves: [100], reverifyHours: 0, credSync });

/* ═══ ① 분명해진 뒤 ═══ */

/** 사람이 그 줄을 바꾸기 전으로 되돌린다 — 자기 비밀번호면 옛 값을 넣고, 나눈 줄이면 ‘공통 비밀번호로 되돌리기’. */
const revert = (key) => { const sv = raw(key); const r = sv.split ? Reg.dropBmServerSplit(sv.id, { expect: { acct: sv.credRef, at: sv.split.at } }) : Reg.saveBmServer({ ...sv, password: OLD }); assert.ok(r.ok, r.reason); };

/** 모르던 까닭 → [그 VM 의 줄이 있는 주소, 바꾸는 동안의 목록]. */
const BLIND = [
  ['다시 켠 직후 — 목록이 아직 없다', A, () => snap([], { vc1: 'pending', vc2: 'pending' })], ['주소를 옮겼는데 같은 곳에서 도는 vCenter 의 목록이 아직 없다', Z, () => snap([mine(Z)], { vc2: 'pending' })],
  ['주소를 옮긴 뒤 vCenter 가 끊겼다(마지막으로 받은 목록)', Z, () => snap([mine(Z)], { vc1: 'unreachable!' })], ['켜져 있는데 주소를 알려 오지 않는다', A, () => snap([mine()])],
];
test('① 같은 서버인지 아직 몰라 새 비밀번호를 적지 않은 줄 — 분명해지면 ‘저장하지 못함’ 이라고 말하고(‘돌아갔다’ 가 아니다: 적은 적이 없다) 재검증이 적는다. 모르던 까닭 · 줄의 법인 · 공통 계정 · 닫은 회차와 상관없이', async () => {
  for (const [why, at, late] of BLIND) for (const [corp, shared, closed] of [['vc1', '', false], ['', '', false], ['', OLD, false], ['vc1', OLD, true], ['', '', true]]) {
    const what = `${why} · 법인 ‘${corp}’ · ${shared ? '공통 계정' : '자기 비밀번호'}${closed ? ' · 닫음' : ''}`; const sv = await world(); const key = bm('srv1', at, { vcenterId: corp, shared }); const id = await change({ splitShared: !!shared }, late);
    assert.deepEqual([used(key), await see(id)], [OLD, 'hold 1'], what); if (closed) assert.equal((await R.closeOp(id, {})).ok, true);
    snap([mine(at), clone(['10.9.7.9'])]); assert.equal(await see(id), 'again 1', what); assert.match(await notes(id), /^저장 계정 갱신 실패\(bmstor\)$/, what); assert.deepEqual((await O.opView(id)).unsaved.lines.length, 1, what);
    await again(id); assert.notEqual(sv.acc.root, OLD); assert.deepEqual([used(key), await see(id)], [sv.acc.root, ''], what);
    revert(key); assert.equal(await see(id), corp ? 'back 1' : 'hold 1', `${what} — 적은 뒤에 옛 값으로 돌아간 것은 돌아갔다고 한다(법인을 모르는 줄은 다른 서버일 수 있다)`);
  }
});

test('① 이 서버의 줄인 것이 분명해졌는데 아직 적지 못했다 — 재검증 없이 닫거나, 재검증이 서버에 닿지 못해도 ‘저장하지 못함’ 이다(적은 적이 없으므로 ‘바꾸기 전의 값으로 돌아감’ 이 아니다) · 다음 재검증이 적고, 그 뒤에 되돌린 것만 돌아감이다', async () => {
  const off = clone([A], { powerState: 'POWERED_OFF' }, 'vc1');
  for (const [why, late, now] of [['목록을 몰랐다', () => snap([], { vc1: 'pending' }), [mine(A)]], ['다른 VM 이 보였다', () => snap([mine(A), clone([A], {}, 'vc1')]), [mine(A), off]]]) for (const more of [false, true]) for (const how of ['닫음', '닿지 못함', '둘 다']) {
    const what = `${why} · ${more ? '다른 서버의 줄도 있음' : '한 줄'} · ${how}`; const sv = await world(); const key = bm('srv1', A); if (more) bm('pl-db', A, { vcenterId: '', password: OTHERS }); const rest = more ? ' hold 1' : ''; const id = await change({}, late); snap(now); assert.equal(await see(id), `again 1${rest}`, `${what} — 전제`);
    if (how !== '닫음') { sv.down = true; await again(id); sv.down = false; } if (how !== '닿지 못함') assert.equal((await R.closeOp(id, {})).ok, true);
    assert.deepEqual([used(key), await see(id)], [OLD, `again 1${rest}`], what); await again(id); assert.deepEqual([used(key), await see(id)], [sv.acc.root, rest.trim()], what); revert(key); assert.equal(await see(id), `back 1${rest}`, what);
  }
  // 두 회차를 잇달아 모르는 채 바꿔 앞앞 비밀번호가 남은 줄 — 로그인이 거부됐다는 표지가 있는 동안 닫아도, 그 표지가 걷힌 뒤의 말은 같다
  const blind = () => snap([], { vc1: 'pending' }); const sv = await world(); const key = bm('srv1', A); await R.closeOp(await change({}, blind), {}); snap([mine(A)]); age(HOUR); const id = await change({ campaign: '다음' }, blind); snap([mine(A)]); assert.deepEqual([used(key), await see(id)], [OLD, 'again 1'], '전제');
  db.run("INSERT INTO ledger_stale (key, account, ts) VALUES (?, 'root', 1)", me); assert.equal((await R.closeOp(id, {})).ok, true); db.run('DELETE FROM ledger_stale'); assert.equal(await see(id), 'again 1', '거부 표지가 있는 동안 닫음'); await again(id); assert.deepEqual([used(key), await see(id)], [sv.acc.root, '']);
  // 표지 칸이 없던 판이 확정한 서버(모름) — 법인이 빈 칸인 줄에 바꾸기 전의 값이 남아 있다. 닫은 뒤에 그 줄의 법인을 적어 이 서버의 줄인 것이 분명해져도 ‘돌아감’ 이라고 하지 않는다
  const s2 = await world(); const k2 = bm('srv1', A, { vcenterId: '' }); const i2 = await change({}, blind); snap([mine(A)]); db.run('UPDATE ledger SET seen = NULL'); assert.equal((await R.closeOp(i2, {})).ok, true); assert.equal(await see(i2), 'hold 1', '표지를 모름');
  assert.ok(Reg.saveBmServer({ ...raw(k2), vcenterId: 'vc1', password: '' }).ok); assert.equal(await see(i2), 'again 1', '표지를 모름 — 법인을 적은 뒤'); await again(i2); assert.deepEqual([used(k2), await see(i2)], [s2.acc.root, '']);
});

test('① 적지 못한 채인 서버를 재검증하기 전에 다음 회차가 또 바꾼다 — 앞 회차가 바꾸기 전의 비밀번호가 남은 줄을 이어받아 둘째 새 비밀번호를 적는다(7차 재현 — 앞앞 비밀번호가 남고 ‘같은 서버인지 모른다’ 고만 했다). 앞 회차의 재검증이 적었을 줄만이다', async () => {
  const blind = () => snap([], { vc1: 'pending', vc2: 'pending' }); const next = async (what, key, sv, o = {}, at = A) => { snap([mine(at)]); age(HOUR); const id = await change({ campaign: '다음', ...o }); assert.deepEqual([used(key), await see(id)], [sv.acc.root, ''], what); await again(id); assert.deepEqual([used(key), await see(id)], [sv.acc.root, ''], what); };
  for (const [corp, shared, port] of [['vc1', '', 22], ['', '', 22], ['', OLD, 22], ['vc1', '', 2222], ['', '', 2222]]) for (const closed of [true, false]) {
    const what = `법인 ‘${corp}’ · ${shared ? '공통 계정' : '자기 비밀번호'} · 포트 ${port} · ${closed ? '목록이 온 뒤 닫음' : '목록이 오기 전에 닫음'}`; const sv = await world(); const key = bm('srv1', A, { vcenterId: corp, shared, port }); const first = await change({ splitShared: !!shared }, blind); assert.deepEqual([used(key), await see(first)], [OLD, 'hold 1'], what);
    if (closed) snap([mine(A)]); assert.equal((await R.closeOp(first, {})).ok, true); await next(what, key, sv, { splitShared: !!shared });
  }
  // 모르던 까닭이 달라도 같다 — 주소를 옮긴 VM 이면 옮긴 주소의 줄이다 · 회차를 만들 때부터 다른 vCenter 의 목록이 없었다(배포판은 목록에 보이는 VM 만 보고 바로 적었다)
  for (const [why, at, late, make] of [...BLIND.slice(1), ['회차를 만들 때부터 다른 vCenter 의 목록이 없다', A, null, () => snap([mine(A)], { vc2: 'pending' })]]) for (const shared of ['', OLD]) for (const closed of [true, false]) {
    const what = `${why} · ${shared ? '공통 계정' : '자기 비밀번호'} · ${closed ? '목록이 온 뒤 닫음' : '목록이 오기 전에 닫음'}`; const sv = await world(); make?.(); const key = bm('srv1', at, { vcenterId: '', shared }); const first = await change({ splitShared: !!shared }, late); assert.deepEqual([used(key), await see(first)], [OLD, 'hold 1'], what);
    if (closed) snap([mine(at)]); assert.equal((await R.closeOp(first, {})).ok, true); await next(what, key, sv, { splitShared: !!shared }, at);
  }
  // 그 줄이 공통 계정의 것이고, 다음 회차가 바꾸는 도중에 이 서버만의 비밀번호가 지워졌다 — 바꾸기 전의 값을 쓰는 줄이라 새 값으로 다시 둔다(앞 회차가 못 적은 값도 바꾸기 전의 값이다)
  for (const corp of ['vc1', '']) { const sv = await world(); const key = bm('srv1', A, { vcenterId: corp, shared: OLD }); const id = await change({ splitShared: true }, blind); await R.closeOp(id, {}); sv.change = () => { revert(key); return 'ok'; }; await next(`도중에 되돌림 · 법인 ‘${corp}’`, key, sv, { splitShared: true }); }
  // 앞 회차가 등록부에 쓰지 못한 줄 · 두 회차를 잇달아 모르는 채 바꾼 줄
  for (const corp of ['vc1', '']) {
    let sv = await world(); let key = bm('srv1', A, { vcenterId: corp }); const undo = regFull(); let first; try { first = await change({}); } finally { undo(); } assert.deepEqual([used(key), await see(first)], [OLD, 'again 1']); await R.closeOp(first, {}); await next(`쓰지 못함 · 법인 ‘${corp}’`, key, sv);
    sv = await world(); key = bm('srv1', A, { vcenterId: corp }); for (const [campaign, came] of [['첫째', corp !== ''], ['둘째', corp === '']]) { const id = await change({ campaign }, blind); if (came) snap([mine(A)]); await R.closeOp(id, {}); snap([mine(A)]); age(HOUR); } assert.equal(used(key), OLD, '전제'); await next(`두 번 모름 · 법인 ‘${corp}’`, key, sv);
  }
  // 이어받은 줄을 이번 회차가 쓰지 못했다(목록은 있다) — 원장의 이전 값은 한 세대뿐이지만 이 계정이 쓰던 비밀번호인 것을 잊지 않는다: 닫은 뒤의 재검증도 마저 적는다
  for (const corp of ['vc1', '']) for (const closed of [false, true]) {
    const what = `이어받은 줄을 쓰지 못함 · 법인 ‘${corp}’${closed ? ' · 닫음' : ''}`; const sv = await world(); const key = bm('srv1', A, { vcenterId: corp }); await R.closeOp(await change({ campaign: '첫째' }, blind), {}); snap([mine(A)]); age(HOUR); const undo = regFull(); let id; try { id = await change({ campaign: '둘째' }); } finally { undo(); }
    assert.deepEqual([used(key), await see(id)], [OLD, 'again 1'], what); if (closed) await R.closeOp(id, {}); await again(id); assert.deepEqual([used(key), await see(id)], [sv.acc.root, ''], what);
  }
  // 포트로 갈라진 줄에 더 앞의(또는 이 서버가 쓴 적 없는) 비밀번호가 있었다 — 그때 이 서버의 값이 아니었으므로 다른 서버의 것이다
  for (const pw of [OTHERS, C[1]]) {
    const sv = await world(undefined, { acc: { root: C[1] } }); if (pw === C[1]) { const zero = await change({}); await R.closeOp(zero, {}); age(HOUR); } const key = bm('nat-srv', A, { port: 2222, password: pw }); const id = await change({ campaign: '첫째' }, blind); await R.closeOp(id, {}); snap([mine(A)]); age(HOUR);
    await change({ campaign: '다음' }); assert.notEqual(sv.acc.root, pw); assert.equal(used(key), pw);
  }
  // 앞 회차가 끝낸 자리(회차를 만들 때부터 다른 VM 과 겹친 것을 알았다)는 이어받지 않는다 — 그 줄은 그 VM 의 것일 수 있다(그 VM 의 비밀번호는 바뀌지 않았다)
  await world(); snap([mine(A), clone()]); const key = bm('dr-srv', A, { vcenterId: '' }); const id = await change({}); assert.deepEqual([used(key), await see(id)], [OLD, 'hold 1']); await R.closeOp(id, {}); snap([mine(A)]); age(HOUR); const after2 = await change({ campaign: '다음' }); assert.deepEqual([used(key), await see(after2)], [OLD, 'hold 1']);
  // 앞 회차의 줄이 없으면(원장만 옮겨 온 설치) 이어받지 않고 말한다 — 확정은 그대로 된다
  await world(); const lone = bm('srv1', A, { vcenterId: '' }); const first = await change({}, blind); await R.closeOp(first, {}); db.run('DELETE FROM op_targets WHERE op_id = ?', first); snap([mine(A)]); age(HOUR); const after3 = await change({ campaign: '다음' }); assert.deepEqual([used(lone), await see(after3)], [OLD, 'hold 1']);
  // 확인이 끝난 표지(‘=’)에는 이어받을 것이 없다 — 가장 흔한 둘째 회차가 서버마다 앞 회차를 다시 읽지 않는다
  for (const [late, reads] of [[blind, true], [undefined, false]]) {
    await world(); bm('srv1', A); const prev = await change({}, late); await R.closeOp(prev, {}); snap([mine(A)]); age(HOUR); const then = await open({ campaign: '다음' }); const get = db.get; let n = 0; db.get = function (sql, ...a) { if (/FROM op_targets/.test(sql) && a[0] === prev) n += 1; return get.call(this, sql, ...a); };
    try { await wave(then, { ackAttention: true }); } finally { db.get = get; } assert.deepEqual([st(then, me), n > 0], [['changed', ''], reads]);
  }
});

test('① 법인을 모르는 줄에 바로 앞이 아닌 더 옛날의 비밀번호가 들어 있다 — 앞 회차가 적지 못한 채 남긴 것이면 적고, 사람이 되돌린 줄이거나 회차를 만들 때부터 다른 VM 과 겹친 줄이면 덮지 않고 말한다. 닫기 · 재검증 · 다음 회차의 차례와 상관없이(목록이 있을 때와 같은 답)', async () => {
  const blind = () => snap([], { vc1: 'pending', vc2: 'pending' }); const alone = () => snap([mine(A)]); const both = () => snap([mine(A), clone()]);
  // [이름, [회차마다: 만들 때의 목록, 바꾸는 동안의 목록, 그 뒤 줄을 되돌리는가], 새 값이 들어가는가]
  const WAYS = [
    ['두 회차를 잇달아 모르는 채 바꿨다', [[alone, blind], [alone, blind]], true], ['두 회차 모두 만든 뒤에 다른 VM 이 켜졌다', [[alone, both], [alone, both]], true],
    ['앞 회차가 적은 줄을 사람이 되돌렸다', [[alone, alone, true], [alone, blind]], false], ['모르는 채 바꾼 뒤에 되돌렸다', [[alone, alone], [alone, blind, true]], false],
    ['앞 회차를 만들 때부터 겹쳤다', [[both, blind], [alone, blind]], false], ['바꾸는 동안 겹쳤다', [[both, both], [alone, both]], false],
  ];
  for (const [why, ops, writes] of WAYS) for (const shared of ['', OLD]) for (const order of ['닫고 재검증', '재검증', '목록이 오기 전에 닫고 다음 회차', '닫고 다음 회차']) {
    const what = `${why} · ${shared ? '공통 계정' : '자기 비밀번호'} · ${order}`; const sv = await world(); alone(); const key = bm('dr-srv', A, { vcenterId: '', shared }); let id;
    for (const [i, [make, late, back]] of ops.entries()) { if (i) { if (order !== '목록이 오기 전에 닫고 다음 회차') alone(); await R.closeOp(id, {}); age(HOUR); } make(); id = await change({ campaign: `회차 ${i}`, splitShared: true }, late); if (back) revert(key); }
    assert.equal(used(key), OLD, `${what} — 전제`); const old = [OLD, 'hold 1'];
    if (order !== '목록이 오기 전에 닫고 다음 회차') alone(); if (order !== '재검증') assert.equal((await R.closeOp(id, {})).ok, true); alone(); assert.deepEqual([used(key), await see(id)], writes ? [OLD, 'again 1'] : old, what);
    if (order.endsWith('재검증')) await again(id); else { age(HOUR); id = await change({ campaign: '다음', splitShared: true }); } assert.deepEqual([used(key), await see(id)], writes ? [sv.acc.root, ''] : old, what);
  }
  // 등록부에 쓰지 못한 회차도 같다 — 처음에 적지 않을 줄(사람이 되돌린 것)은 다시 저장할 때도 적지 않는다(배포판은 쓰는 데 실패했을 때만 그 줄까지 덮었다)
  for (const fail of [false, true]) {
    const sv = await world(); const own = bm('srv1', A); const key = bm('dr-srv', A, { vcenterId: '' }); await R.closeOp(await change({ campaign: '첫째' }), {}); assert.equal(used(key), sv.acc.root, '전제'); revert(key); age(HOUR);
    const undo = fail ? regFull() : () => {}; let id; try { id = await change({ campaign: '둘째' }); } finally { undo(); } assert.equal(await see(id), fail ? 'again 1 hold 1' : 'hold 1'); await again(id); assert.deepEqual([used(own), used(key), await see(id)], [sv.acc.root, OLD, 'hold 1'], fail ? '등록부에 쓰지 못함' : '쓰는 데 성공');
  }
});

/* ═══ ② 다른 서버의 줄이었다 ═══ */

test('② 모르는 동안 그 주소의 줄에 있던 비밀번호는 이 서버가 지나온 값이 아니다 — 다른 서버의 줄로 밝혀지면 덮지도 말하지도 않고, 뒤 회차에서도 우리 값으로 읽지 않는다', async () => {
  for (const pw of [OTHERS, OLD]) {
    await world(); const heir = bm('phys-7', A, { vcenterId: '', password: pw }); const id = await change({}, () => snap([], { vc1: 'pending' })); const fp = await L.fingerprint(OTHERS); const row = () => db.get('SELECT seen, past FROM ledger WHERE key = ? AND account = ?', me, 'root');
    assert.deepEqual([raw(heir).password, await see(id)], [pw, 'hold 1'], pw); assert.ok(L.seenFps(L.seenFor(row().seen, id)).includes(await leftOf(heir, pw)), '둔 자리의 값을 적어 둔다'); assert.equal(L.seenFor(row().seen, id)[0], '~', '적을 자리는 모두 확인했고 둔 자리는 아직 정해지지 않았다 — 그 값이 무엇이든');
    snap([mine(Z)]); assert.equal(await see(id), '', '그 주소는 이제 이 VM 의 것이 아니다'); await again(id); assert.deepEqual([raw(heir).password, await see(id)], [pw, '']); assert.deepEqual(L.seenFps(L.seenFor(row().seen, id)).filter((x) => x[0] === '?'), [], '이 VM 의 자리가 아니게 된 줄의 값은 잊는다');
    // 다음 회차 — 그 VM 이 그 주소로 돌아왔어도 줄의 값은 여전히 다른 서버의 것이다
    await R.closeOp(id, {}); snap([mine(A)]); age(HOUR); const next = await change({ campaign: '다음' }); assert.equal(String(row().past || '').includes(fp), false, '남의 비밀번호를 지나온 값으로 적지 않는다'); if (pw === OTHERS) assert.deepEqual([raw(heir).password, await see(next)], [OTHERS, '']);
  }
});

test('② 분명해진 뒤 법인을 모르는 줄에 이 서버가 쓴 적 없는 비밀번호가 있으면, 덮지 않고 같은 서버인지 모른다고 말한다', async () => {
  await world(); const key = bm('srv-x', A, { vcenterId: '', password: OTHERS }); const id = await change({}, () => snap([], { vc1: 'pending' })); snap([mine(A)]);
  for (let i = 0; i < 2; i += 1) { assert.equal(await see(id), 'hold 1'); assert.match(await notes(id), HELD); await again(id); assert.equal(raw(key).password, OTHERS); }
});

/* ═══ ③ 표지 ═══ */

test('③ 확정할 때 적는 표지의 꼴(순수) — 적을 자리의 값 · 못 읽음 · 적지 않고 둔 자리의 값. 다른 서버의 것이 분명한 자리는 적지 않는다 · 다른 VM 이 보이는 동안 그 자리에 있던 값은 표지가 아니라 따로 적는다(회차와 상관없는 사실이다 — othersAt)', async () => {
  const [fp, other] = [await L.fingerprint(OLD), await L.fingerprint(OTHERS)]; const at = (o) => async () => [{ where: 'bmstor', account: 'root', state: 'value', value: OLD, ...o }]; const none = { state: 'unreadable', value: undefined, empty: true }; const keep = { loose: true, hold: true, sid: '7' }; const [lo, lx, le] = await Promise.all([OLD, OTHERS, ''].map((v) => leftOf('bm:7', v))); const had = (v) => new Map([[hadKey('7', OTHERS), v]]);
  for (const [what, row, o, want, others = []] of [
    ['확실한 자리', {}, {}, fp], ['확실한 자리에 든 다른 값', {}, { value: OTHERS }, other], ['못 읽은 자리', {}, none, '?'], ['다른 서버의 줄이 되었다', { late: true }, { state: 'moved' }, ''],
    ['같은 서버인지 모르지만 바꾸기 전의 값이 든 자리(적는다)', {}, { loose: true }, fp], ['그 자리에 든 다른 값', {}, { loose: true, value: OTHERS }, ''], ['그 자리가 비었다', {}, { loose: true, ...none }, ''],
    ['일부러 두는 자리의 바꾸기 전의 값', {}, keep, lo], ['일부러 두는 자리의 다른 값 — 다른 서버다', {}, { ...keep, value: OTHERS }, ''], ['일부러 두는 빈 자리', {}, { ...keep, ...none }, ''],
    ['답이 바뀔 수 있는 동안은 다른 값도', { late: true }, { ...keep, value: OTHERS }, lx], ['빈 자리도', { late: true }, { ...keep, ...none }, le], ['그 자리가 공통 비밀번호로 붙는다', { late: true }, { ...keep, ...none, shared: true, common: OTHERS }, lx],
    ['바꾸기 전의 값을 확인하지 못했다(sudo)', { unproved: true }, { ...keep, value: OTHERS }, lx], ['그때 빈 자리', { unproved: true }, { ...keep, ...none }, ''], ['같은 값이 든 다른 줄은 다른 지문이다 — 그 줄의 그 값이다', { late: true }, { ...keep, sid: '8', value: OTHERS }, await leftOf('bm:8', OTHERS)],
    ['다른 VM 이 보이는 동안 두었다 — 이 서버가 쓴 적 없는 값', { late: true }, { ...keep, value: OTHERS, other: true }, lx, [other]], ['바꾸기 전의 값이어도 보였다는 사실은 적는다(지나온 값인지는 판정이 본다)', { late: true }, { ...keep, other: true }, lo, [fp]], ['빈 자리', { late: true }, { ...keep, ...none, other: true }, le],
    ['그 자리가 다른 공통 비밀번호로 붙는다', { late: true }, { ...keep, ...none, shared: true, common: OTHERS, other: true }, lx, [other]], ['겹침 때문에 둔 자리가 아니다', { late: true, other: 'vc' }, { ...keep, value: OTHERS }, lx], ['회차를 만들기 전부터 다른 VM 이 보이던 자리의 다른 값 — 말은 없지만(판정) 보였다는 사실은 적는다', {}, { ...keep, value: OTHERS, other: true }, '', [other]], ['그때 빈 자리', {}, { ...keep, ...none, other: true }, ''],
    ['앞 회차가 적지 못한 채 남긴 값도 바꾸기 전의 값이다(이 계정이 쓰던 값인 것도 적는다)', { had: had('again') }, { loose: true, sid: '7', value: OTHERS }, `${other},${lx.replace('?', '?=')}`], ['그 값이 든 자리를 이번에도 둔다', { had: had('again') }, { ...keep, sid: '7', value: OTHERS }, `${lx},${lx.replace('?', '?=')}`], ['이 서버의 줄이면 따로 적지 않는다', { had: had('again') }, { sid: '7', value: OTHERS }, other], ['다른 VM 이 보이는 동안이면 셋 다', { late: true, had: had('again') }, { ...keep, sid: '7', value: OTHERS, other: true }, `${lx},${lx.replace('?', '?=')}`, [other]], ['같은 값이 든 다른 자리는 아니다', { had: had('again') }, { loose: true, sid: '8', value: OTHERS }, ''],
    ['다른 VM 의 것일 수 있는 값이 든 자리 — 이번에는 확실해 보인다', { had: had('theirs') }, { sid: '7', value: OTHERS }, lx], ['그 값이 이번에 통한 값이다(같은 서버였다)', { had: new Map([[hadKey('7', OLD), 'theirs']]) }, { sid: '7', value: OLD }, fp], ['다른 까닭으로 두는 자리가 되었고 그 VM 은 지금 보이지 않는다', { had: had('theirs') }, { ...keep, sid: '7', value: OTHERS }, ''], ['여전히 모르는 자리 — 말은 예전처럼 없다(판정)', { had: had('theirs') }, { loose: true, sid: '7', value: OTHERS }, ''], ['그 VM 이 켜진 채 만든 회차', { had: had('theirs') }, { ...keep, sid: '7', value: OTHERS, other: true }, '', [other]], ['목록을 모르는 채 바꾼 회차', { late: true, had: had('theirs') }, { ...keep, sid: '7', value: OTHERS }, lx], ['그 밖의 판정은 근거가 아니다', { had: had('hold') }, { loose: true, sid: '7', value: OTHERS }, ''],
  ]) { assert.equal(await U.seenBefore(row, 'root', at(o), OLD), want, what); assert.deepEqual(await U.othersAt(row, 'root', at(o)), others, what); }
  for (const [seen, stored, closed, fps] of [[null, false, false, []], ['', true, true, []], ['a', false, false, ['a']], ['?', false, false, ['?']], ['?a', false, false, ['?a']], ['~a,?b', true, false, ['a', '?b']], ['=a,?b', true, true, ['a', '?b']], ['=?b,?!b', true, true, ['?b', '?!b']], ['=~?b,a', true, true, ['?b', 'a']], ['=~a,?b', true, true, ['a', '?b']]]) assert.deepEqual([L.seenStored(seen), L.seenClosed(seen), L.seenFps(seen)], [stored, closed, fps], String(seen));
});

test('③ 적을 자리에는 적었고 둔 자리만 남았다 — 적은 자리를 그 뒤에 사람이 고쳐도 ‘바꾼 값과 다르다’ 고 하지 않고 덮지도 않으며, 둔 자리는 잊지 않는다', async () => {
  const sv = await world(); const own = (password) => G.saveGpuGuestSettings({ enabled: true, vcenters: { vc1: { vms: { 'vc1:vm-1': { username: 'root', password } } } } }); const guest = () => G.loadGpuGuestSettings().vcenters.vc1.vms['vc1:vm-1'].password; own(OLD);
  const key = bm('srv1', Z); const id = await change({}, () => snap([mine(Z)], { vc2: 'pending' })); assert.deepEqual([guest(), used(key), await see(id)], [sv.acc.root, OLD, 'hold 1'], '전제'); const mark = () => L.seenFor(db.get('SELECT seen FROM ledger WHERE key = ?', me).seen, id)[0]; assert.equal(mark(), '~');
  own(OTHERS); assert.equal(await see(id), 'hold 1'); snap([mine(Z)]); assert.equal(await see(id), 'again 1'); await again(id); assert.deepEqual([guest(), used(key), await see(id), mark()], [OTHERS, sv.acc.root, '', '=']);
  // 남은 줄이 회차를 만들 때부터 겹친 것을 안 줄뿐이면 이 회차의 답은 더 바뀌지 않는다 — 끝난 일로 굳힌다(기다리는 표지로 두면 실행 · 닫기마다 다시 견준다)
  const s2 = await world(); own(OLD); snap([mine(A), clone()]); const k2 = bm('srv1', A, { vcenterId: '' }); const i2 = await change({}); assert.deepEqual([guest(), used(k2), await see(i2), L.seenFor(db.get('SELECT seen FROM ledger WHERE key = ?', me).seen, i2)[0]], [s2.acc.root, OLD, 'hold 1', '=']);
});

test('③ 배포판으로 내려 재검증한 뒤 다시 올린 회차 — 그 판은 ‘~’ 를 몰라 그 앞에 ‘=’ 를 붙인다(=~?지문). 첫 지문이 읽히지 않으면 둔 줄에 대한 말이 사라진다', async () => {
  const sv = await world(); const other = bm('dr-srv', A, { vcenterId: '', password: OTHERS }); const own = bm('srv1', A); const id = await change({}, () => snap([mine(A), clone()])); const both = () => [used(own), used(other)];
  const mark = L.seenFor(db.get('SELECT seen FROM ledger WHERE key = ?', me).seen, id); assert.deepEqual([both(), mark.startsWith('~?'), await see(id)], [[sv.acc.root, OTHERS], true, 'hold 1'], '전제'); db.run('UPDATE ledger SET seen = ? WHERE key = ?', `${id}|=${mark}`, me);
  assert.equal(await see(id), 'hold 1'); snap([mine(A)]); assert.equal(await see(id), 'hold 1'); await again(id); assert.deepEqual([both(), await see(id)], [[sv.acc.root, OTHERS], 'hold 1']);
});

test('③ 저장 자리 하나의 판정(순수에 가깝게) — 적지 않고 둔 값이 그대로 있을 때 무엇이라고 하는가', async () => {
  const [fo, fx] = [await L.fingerprint(OLD), await L.fingerprint(OTHERS)]; const r = { key: me, account: 'root', cur: 'New#Value-1', prev: OLD, stale: false, combo: null }; const at = { where: 'bmstor', account: 'root', state: 'value', sid: '7' }; const none = { state: 'unreadable', value: undefined }; const [lo, lx, le] = await Promise.all([OLD, OTHERS, ''].map((v) => leftOf('bm:7', v)));
  const PAST = 'Two#Rotations-Ago-1'; const LOOKED = 'Only#Looked-At-1'; const TOLD = 'Edge#Told-Us-1'; const ek = await L.edgeKey(); const [fp, fl, ft] = [await L.fingerprint(PAST), await L.fingerprint(LOOKED), await L.fingerprint(TOLD)]; const [lp, lt] = [await leftOf('bm:7', PAST), await leftOf('bm:7', TOLD)];   // 두 번 앞의 비밀번호 — 원장은 지문만 안다(로그인으로 확인한 값은 둘 · 저장 자리에서 보기만 한 값은 앞의 것 · 엣지가 알려 온 값은 뒤의 것만)
  db.run('DELETE FROM ledger'); db.run("INSERT INTO ledger (key, account, phase, updated_at, past) VALUES (?, 'root', 'verified', 0, ?)", me, [fp, L.edgeMark(ek, PAST), fl, L.edgeMark(ek, TOLD)].join(','));
  for (const [what, p, more, want] of [
    ['더 앞의 비밀번호로 돌아간 줄 — 아직 적지 못한 서버다', { ...at, value: PAST }, { seen: fo }, 'again'], ['SSH 포트가 다른 줄에 더 앞의 비밀번호가 있다 — 바꾸기 전의 값이 아니면 우리가 적으려던 자리가 아니다', { ...at, value: PAST, loose: true, port: true }, { seen: fo }, ''], ['그 줄에 바꾸기 전의 값이 있다', { ...at, value: OLD, loose: true, port: true }, { seen: fo }, 'again'],
    ['이제 이 서버의 줄이다', { ...at, value: OLD }, { seen: `${lo}` }, 'again'], ['이 서버가 쓴 적 없는 값이어도 — 그때 그 줄에 있던 값이다', { ...at, value: OTHERS }, { seen: `~${fo},${lx}` }, 'again'], ['원장의 값을 못 연다 — 재검증도 저장할 수 없다', { ...at, value: OLD }, { seen: `${lo}`, cur: null }, 'differs'],
    ['다른 VM 이 보이는 동안 둔, 이 서버가 쓴 적 없는 값 — 겹침이 풀려도 덮지 않고 말한다', { ...at, value: OTHERS }, { seen: `~${fo},${lx}`, others: fx }, 'hold'], ['끝난 회차도', { ...at, value: OTHERS }, { seen: `=${lx}`, others: `${fo},${fx}` }, 'hold'], ['겹쳐 있는 동안도', { ...at, value: OTHERS, loose: true, hold: true }, { seen: `~${lx}`, others: fx }, 'hold'], ['원장의 값을 못 열어도', { ...at, value: OTHERS }, { seen: `${lx}`, others: fx, cur: null }, 'hold'],
    ['보인 적 있는 값이어도 바꾸기 전의 값이면 이 서버의 것이다', { ...at, value: OLD }, { seen: `~${lo}`, others: fo }, 'again'], ['VM 번호로 찾은 게스트 계정은 다른 VM 의 것일 수 없다', { where: 'gpu-guest', account: 'root', state: 'value', value: OTHERS }, { seen: fx, others: fx }, 'again'],
    ['그 사실만 아는 회차 — 만들 때부터 겹침을 알던 줄은 예전처럼 말이 없다', { ...at, value: OTHERS, loose: true, hold: true }, { seen: '', others: fx }, ''], ['겹침이 풀린 것으로 보여도 — 덮지도 않는다', { ...at, value: OTHERS }, { seen: fo, others: fx }, ''], ['적으려던 자리에 있던 값으로 적혀 있어도(사본이 오래됐다)', { ...at, value: OTHERS }, { seen: fx, others: fx }, ''],
    ['그 뒤에 사람이 새로 넣은 값이다', { ...at, value: 'Typed#Now-1' }, { seen: `=${lx}`, others: fx }, ''], ['이 서버가 지나온 값이다(더 앞의 비밀번호)', { ...at, value: PAST }, { seen: `~${lp}`, others: fp }, 'again'], ['저장 자리에서 보기만 한 값은 지나온 값이어도 근거가 아니다(한 번 덮은 그 VM 의 비밀번호도 그렇게 적힌다)', { ...at, value: LOOKED }, { seen: '=', others: fl }, 'hold'], ['다른 VM 이 보인 적이 없으면 그 값도 예전처럼 다시 적는다', { ...at, value: LOOKED }, { seen: '=' }, 'back'], ['엣지가 알려 온 값도 근거가 아니다', { ...at, value: TOLD }, { seen: `~${lt}`, others: ft }, 'hold'], ['공통 비밀번호로 붙는 자리 — 바꾸기 전에도 통하지 않던 비밀번호다', { ...at, ...none, shared: true, common: OTHERS }, { seen: `~${lx}`, others: fx }, ''],
    ['게스트 설정 파일을 못 읽는다 — 빈 자리였다는 기억이 있어도 지금은 모른다', { ...at, where: 'gpu-guest', ...none, maybe: true }, { seen: le }, 'unread'],
    ['SSH 포트가 다른 줄 — 바꾸기 전의 값인지 확인하지 못한 채 둔 값', { ...at, value: OTHERS, loose: true, port: true }, { seen: `${lx}` }, 'hold'], ['그 줄에 뒤에 들어온 값', { ...at, value: OTHERS, loose: true, port: true }, { seen: `${lo}` }, ''],
    ['적을 자리에는 적었다(‘~’) — 같은 서버인지 모르는 줄이 바꾸기 전의 값으로 돌아갔고, 둔 값이 아니다: 적은 것을 주인이 되돌린 것이다', { ...at, value: OLD, loose: true }, { seen: `~${fo},${lx}` }, 'hold'], ['그 값을 두었으면(또는 아직 적지 못했으면) 남은 일이다', { ...at, value: OLD, loose: true }, { seen: `~${fx},${lo}` }, 'again'], ['끝난 회차면 말만 한다', { ...at, value: OLD, loose: true }, { seen: `=${fx},${lo}` }, 'hold'], ['같은 값이 든 **다른** 줄을 두었다 — 이 줄은 적은 것을 되돌린 것이다', { ...at, value: OLD, loose: true }, { seen: `~${fx},${await leftOf('bm:8', OLD)}` }, 'hold'], ['이 서버의 줄도', { ...at, value: OLD }, { seen: `~${fx},${await leftOf('bm:8', OLD)}` }, 'back'],
    ['적은 것을 확인한 뒤 사람이 넣은 값', { ...at, value: OTHERS }, { seen: `=${fo}` }, ''], ['적은 뒤 바꾸기 전의 값으로 돌아갔다', { ...at, value: OLD }, { seen: `=${fo}` }, 'back'], ['새 값이다', { ...at, value: 'New#Value-1' }, { seen: `${lo}` }, ''],
  ]) assert.equal(await U._judgeForTest(p, { ...r, ...more }), want, what);
});

test('③ 확실한 줄을 사람이 되돌려 재검증이 다시 적을 때도, 아직 모르는 줄은 잊지 않는다 — 복제본을 끄면 재검증이 마저 적는다', async () => {
  const sv = await world(); const sure = bm('srv1', A); const other = bm('srv-b', A, { vcenterId: '' }); const id = await change({}, () => snap([mine(A), clone()])); assert.deepEqual([used(sure), used(other), await see(id)], [sv.acc.root, OLD, 'hold 1'], '전제');
  revert(sure); assert.equal(await see(id), 'back 1 hold 1', '적은 것을 확인한 줄이다 — 같은 값이 든 둔 줄과 가른다(배포판의 답)'); await again(id); assert.deepEqual([used(sure), used(other), await see(id)], [sv.acc.root, OLD, 'hold 1']);
  snap([mine(A)]); assert.equal(await see(id), 'again 1'); await again(id); assert.deepEqual([used(sure), used(other), await see(id)], [sv.acc.root, sv.acc.root, '']);
  // 두 줄에 같은 값(이 서버가 쓴 적 없는 비밀번호)이 있었다 — 이 서버의 줄에 적으면서 다른 줄의 표지까지 지우면, 남은 줄에 대한 말이 사라진다
  for (const shared of ['', OTHERS]) { const s2 = await world(); const o = { splitShared: !!shared }; const mineKey = bm('srv1', A, { password: OTHERS, shared }); const rest = bm('srv-b', A, { vcenterId: '', password: OTHERS, shared }); const i2 = await change(o, () => snap([], { vc1: 'pending' })); snap([mine(A)]); assert.equal(await see(i2), 'again 1 hold 1', '전제');
    for (let i = 0; i < 2; i += 1) { await again(i2); assert.deepEqual([used(mineKey), used(rest), await see(i2)], [s2.acc.root, OTHERS, 'hold 1'], shared ? '공통 계정' : '자기 비밀번호'); } await R.closeOp(i2, {}); assert.equal(await see(i2), 'hold 1', '닫은 뒤'); }
});

/* ═══ ④ 회차를 만든 뒤에 켜진 복제본 ═══ */

test('④ 회차를 만든 뒤에 켜진 복제본 — 그 주소의 줄이 어느 VM 의 것인지 모르므로 적지 않고 말한다(운영 서버의 맞는 비밀번호를 복제본의 새 비밀번호로 덮지 않는다) · 복제본을 끄면 재검증이 적는다', async () => {
  for (const vc of ['vc2', 'vc1']) for (const shared of ['', OLD]) {
    const what = `${vc} · ${shared ? '공통 계정' : '자기 비밀번호'}`; const sv = await world(); const key = bm('dr-srv', A, { vcenterId: '', shared }); const id = await change({ splitShared: !!shared }, () => snap([mine(A), clone([A], {}, vc)]));
    for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(key), await see(id)], [OLD, 'hold 1'], what); assert.match(await notes(id), HELD, what); await again(id); }
    snap([mine(A), clone([A], { powerState: 'POWERED_OFF' }, vc)]); assert.equal(await see(id), 'again 1', what); await again(id); assert.deepEqual([used(key), await see(id)], [sv.acc.root, ''], what);
  }
});

const twin = (ips = [A], o = {}) => clone(ips, o, 'vc1');   // 같은 vCenter 의 복제본 — 줄의 법인으로는 가릴 수 없다
test('④ 바꾸는 동안 그 주소에 다른 VM 이 보였고, 그 주소의 한 줄에 이 서버가 쓴 적 없는 비밀번호가 들어 있다 — 그 VM 이 꺼지거나 제 주소로 옮겨 겹침이 풀려도 덮지 않고 계속 말한다(7차 재현 — 화면이 ‘다른 서버면 그대로 두세요’ 라고 한 줄의 하나뿐인 비밀번호를 재검증이 말없이 덮었다) · 이 서버의 줄에는 적는다', async () => {
  const VIA0 = { root: true, linuxLogin: ['admin'], loginSelf: false, extra: [] }; const viaRoot = () => ({ acc: { admin: C[1], root: OLD }, noDirect: ['root'], sudo: 'ok' }); const own0 = { password: OTHERS };
  for (const [what, later] of [['꺼짐', [twin([A], { powerState: 'POWERED_OFF' })]], ['제 주소로 옮김', [twin(['10.9.7.9'])]], ['지움', []]]) for (const [o, closed, blind, accounts, line] of [['열린 회차', false, false, ROOT, own0], ['닫은 회차', true, false, ROOT, own0], ['바꿀 때는 목록을 몰랐고 재검증 때 보였다', false, true, ROOT, own0], ['sudo 로 바꾼 root', false, false, VIA0, own0], ['공통 계정으로 붙던 줄', false, false, ROOT, { shared: OTHERS }]]) {
    const name = `${what} · ${o}`; const sv = accounts === ROOT ? await world() : await world(undefined, viaRoot()); const own = bm('srv1', A); const other = bm('dr-srv', A, line); const both = () => [used(own), used(other)];
    const id = await change({ accounts, splitShared: !!line.shared }, () => snap(...(blind ? [[], { vc1: 'pending' }] : [[mine(A), twin()]]))); if (blind) { snap([mine(A), twin()]); await again(id); }
    assert.deepEqual([both(), await see(id)], [[OLD, OTHERS], 'hold 1'], `${name} — 전제`); if (closed) assert.equal((await R.closeOp(id, {})).ok, true); snap([mine(A), ...later]);
    for (let i = 0; i < 2; i += 1) { await again(id); if (accounts === ROOT) assert.deepEqual([both(), await see(id)], [[sv.acc.root, OTHERS], 'hold 1'], name); else assert.deepEqual([used(other), await see(id)], [OTHERS, 'hold 1'], name); assert.match(await notes(id), HELD, name); }
    // 켜졌다 꺼지기를 되풀이해도 같다 · 바꾼 비밀번호가 한때 거부됐어도 잊지 않는다 · 사람이 새 비밀번호를 직접 넣으면(같은 서버였다) 풀린다
    snap([mine(A), twin()]); await again(id); snap([mine(A), ...later]); await again(id); assert.deepEqual([used(other), await see(id)], [OTHERS, 'hold 1'], name); if (accounts === ROOT) { const now = sv.acc.root; sv.acc.root = 'Typed#Elsewhere-1'; await again(id); assert.equal(await see(id), '', `${name} — 전제(거부된 값은 저장 자리를 따지지 않는다)`); sv.acc.root = now; db.run('DELETE FROM ledger_stale'); assert.deepEqual([used(other), await see(id)], [OTHERS, 'hold 1'], name); }
    for (const k of line.shared ? [] : [own, other]) assert.equal(Reg.saveBmServer({ ...raw(k), password: sv.acc.root }).ok, true); if (!line.shared) assert.equal(await see(id), '', name);
  }
  // 이 서버의 줄(법인이 적혀 있다)과 법인이 빈 칸인 줄에 같은 값이 들어 있었다(이 서버가 쓴 적 없는 값) — 이 서버의 줄에는 곧바로 적으므로 그 값이 ‘적은 자리에 있던 값’ 으로 남는다. 그렇다고 다른 줄까지 우리 것이 되지는 않는다
  for (const [what, later] of [['꺼짐', [clone([A], { powerState: 'POWERED_OFF' })]], ['지움', []]]) for (const shared of ['', OTHERS]) for (const closed of [false, true]) {
    const name = `${what} · ${shared ? '공통 계정' : '자기 비밀번호'}${closed ? ' · 닫음' : ''}`; const sv = await world(); const own = bm('srv1', A, { password: OTHERS, shared }); const other = bm('dr-srv', A, { vcenterId: '', password: OTHERS, shared });
    const id = await change({ splitShared: !!shared }, () => snap([mine(A), clone()])); assert.deepEqual([used(own), used(other), await see(id)], [sv.acc.root, OTHERS, 'hold 1'], `${name} — 전제`); if (closed) await R.closeOp(id, {}); snap([mine(A), ...later]);
    for (let i = 0; i < 2; i += 1) { await again(id); assert.deepEqual([used(own), used(other), await see(id)], [sv.acc.root, OTHERS, 'hold 1'], name); }
  }
});

test('④ 겹침이 풀린 뒤에 그 줄을 이 서버의 것으로 보는가 — 다른 vCenter 의 VM 과 겹쳤던 줄에 이 서버의 vCenter 를 적으면 이 서버의 줄이다(재검증이 적는다) · 같은 vCenter 의 VM 이면 무엇을 적어도 모른다 · 사람이 적은 법인 묶음만으로도 모른다(덮지 않고 말한다)', async () => {
  const two = { dca: ['vc1'], dcb: ['vc2'] }; const blank = { vcenterId: '' }; const group = { vcenterId: '', datacenterId: 'dca' };
  for (const [what, dc, other, line, edit, ours] of [
    ['다른 vCenter 의 VM · 빈 줄에 이 서버의 vCenter 를 적음', null, clone(), blank, { vcenterId: 'vc1' }, true], ['다른 법인의 VM · 빈 줄에 이 서버의 vCenter 를 적음', two, clone(), blank, { vcenterId: 'vc1' }, true], ['다른 vCenter 의 VM · 빈 줄 그대로', null, clone(), blank, null, false],
    ['같은 vCenter 의 VM · 빈 줄에 그 vCenter 를 적음', null, twin(), blank, { vcenterId: 'vc1' }, false], ['같은 vCenter 의 VM · 빈 줄 그대로', null, twin(), blank, null, false],
    ['다른 법인의 VM · 이 서버의 법인 묶음만 적힌 줄', two, clone(), group, null, false], ['법인을 모르는 vCenter 의 VM · 이 서버의 법인 묶음만 적힌 줄', { dca: ['vc1'] }, clone(), group, null, false],
  ]) {
    const sv = await world(); if (dc) groups(dc); const key = bm('dr-srv', A, { ...line, password: OTHERS }); const id = await change({}, () => snap([mine(A), other])); assert.deepEqual([used(key), await see(id)], [OTHERS, 'hold 1'], `${what} — 전제`);
    if (edit) { assert.equal(Reg.saveBmServer({ ...raw(key), ...edit }).ok, true); assert.equal(await see(id), ours ? 'again 1' : 'hold 1', what); } snap([mine(A)]); for (let i = 0; i < 2; i += 1) { await again(id); assert.deepEqual([used(key), await see(id)], ours ? [sv.acc.root, ''] : [OTHERS, 'hold 1'], what); }
  }
});

test('④ 그 VM 이 꺼진 채로 다음 회차가 이 서버를 또 바꾼다 — 앞 회차가 ‘다른 서버면 그대로 두세요’ 라고 한 줄은 다음 회차도 덮지 않고 말한다(앞 표지가 밀려나면 그 줄이 이 서버의 것으로 보였다). 사람이 이 서버의 비밀번호를 넣었으면 이어 간다', async () => {
  const next = async (campaign, o = {}) => { snap([mine(A)]); age(HOUR); return change({ campaign, ...o }); };
  for (const [what, line, want] of [['자기 비밀번호', {}, 'hold 1'], ['법인 빈 칸 — 같은 서버인지 모르는 줄은 예전처럼 말없이 둔다', { vcenterId: '' }, ''], ['공통 계정으로 붙던 줄', { shared: OTHERS }, 'hold 1']]) {
    const sv = await world(); const o = { splitShared: !!line.shared }; const own = bm('srv1', A); const key = bm('dr-srv', A, { password: OTHERS, ...line }); let id = await change(o, () => snap([mine(A), twin()])); await R.closeOp(id, {}); assert.deepEqual([used(own), used(key)], [OLD, OTHERS]);
    for (const campaign of ['둘째', '셋째']) { id = await next(campaign, o); for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(own), used(key), await see(id)], [sv.acc.root, OTHERS, want], `${what} · ${campaign}`); await again(id); } await R.closeOp(id, {}); }
    if (line.shared) continue; assert.equal(Reg.saveBmServer({ ...raw(key), password: sv.acc.root }).ok, true); id = await next('넷째', o); assert.deepEqual([used(own), used(key), await see(id)], [sv.acc.root, sv.acc.root, ''], what);
  }
  // 앞 회차는 목록을 모르는 채 두었고 이번 회차가 바꾸는 동안 다른 VM 이 보였다 — 이 서버가 쓴 적 없는 값은 ‘앞 회차가 적지 못한 채 남긴 값’ 이 아니다
  const sv = await world(); const own = bm('srv1', A); const key = bm('dr-srv', A, { password: OTHERS }); await R.closeOp(await change({}, () => snap([], { vc1: 'pending' })), {}); snap([mine(A)]); age(HOUR); const id = await change({ campaign: '다음' }, () => snap([mine(A), twin()])); snap([mine(A)]);
  for (let i = 0; i < 2; i += 1) { await again(id); assert.deepEqual([used(own), used(key), await see(id)], [sv.acc.root, OTHERS, 'hold 1'], '앞 회차가 모르는 채 둔 줄'); }
  // 둘째 회차가 목록을 모르는 채 바꾸거나 그 VM 이 켜진 채 만들어져도 첫 회차가 한 말을 잊지 않는다 — 잊으면 그 VM 이 꺼진 뒤의 재검증(앞의 것) · 셋째 회차(뒤의 것)가 그 줄을 덮는다
  for (const [what, make, late] of [['목록을 모르는 채 바꿈', () => snap([mine(A)]), () => snap([], { vc1: 'pending' })], ['그 VM 이 켜진 채 만듦', () => snap([mine(A), twin()]), undefined]]) {
    const sv3 = await world(); const own3 = bm('srv1', A); const key3 = bm('dr-srv', A, { password: OTHERS }); await R.closeOp(await change({}, () => snap([mine(A), twin()])), {}); make(); age(HOUR); let last = await change({ campaign: '둘째' }, late);
    snap([mine(A)]); for (let i = 0; i < 2; i += 1) { await again(last); assert.deepEqual([used(key3), await see(last)], [OTHERS, 'hold 1'], `${what} · 둘째`); } await R.closeOp(last, {}); last = await next('셋째'); await again(last); assert.deepEqual([used(own3), used(key3), await see(last)], [sv3.acc.root, OTHERS, 'hold 1'], `${what} · 셋째`);
  }
  // 회차를 만들기 전부터 그 VM 이 켜져 있었다 — 그 회차는 다른 VM 의 줄을 말없이 두지만(이 서버의 줄만 말한다), 그 VM 이 꺼진 뒤의 다음 회차도 덮지 않고 그때부터 말한다. 이 서버의 줄은 다음 회차가 예전처럼 적는다
  for (const [what, line, want] of [['자기 비밀번호', {}, 'hold 1'], ['법인 빈 칸', { vcenterId: '' }, ''], ['공통 계정으로 붙던 줄', { shared: OTHERS }, 'hold 1']]) for (const lone of [false, true]) for (const off of [false, true]) {   // off — 만들 때만 보이고 바꾸기 전에 꺼졌다
    const sv5 = await world(); const o = { splitShared: !!line.shared }; snap([mine(A), twin()]); const own5 = lone ? null : bm('srv1', A); const key5 = bm('dr-srv', A, { password: OTHERS, ...line }); const pre = await change(o, () => snap(off ? [mine(A)] : [mine(A), twin()])); const tag = `${what} · ${lone ? '그 줄뿐' : '두 줄'}${off ? ' · 바꾸기 전에 꺼짐' : ''}`; assert.deepEqual([used(key5), await see(pre)], [OTHERS, lone ? '' : 'hold 1'], `${tag} — 전제`);
    snap([mine(A)]); await again(pre); assert.deepEqual([used(key5), await see(pre)], [OTHERS, lone ? '' : 'hold 1'], `${tag} · 재검증`); await R.closeOp(pre, {});
    for (const campaign of ['둘째', '셋째']) { const id5 = await next(campaign, o); await again(id5); assert.deepEqual([own5 && used(own5), used(key5), await see(id5)], [lone ? null : sv5.acc.root, OTHERS, want], `${tag} · ${campaign}`); await R.closeOp(id5, {}); }
  }
  // 회차를 만들 때는 다른 vCenter 의 목록을 몰랐고(겹침 칸이 없다), 바꾸는 순간 이 VM 의 vCenter 가 끊겨 그 칸을 채우지 못했지만 그 VM 은 목록에 보였다 — 합친 답이 ‘모름’ 이어도 보였다는 사실은 남는다
  for (const shared of ['', OTHERS]) {
    const sv6 = await world(); snap([mine(A)], { vc2: 'pending' }); const own6 = bm('srv1', A); const key6 = bm('dr-srv', A, { password: OTHERS, shared }); const seen6 = await change({ splitShared: !!shared }, () => snap([mine(A), clone()], { vc1: 'unreachable!' })); assert.deepEqual([used(own6), used(key6), await see(seen6)], [OLD, OTHERS, 'hold 1'], '전제'); snap([mine(A)]);
    for (let i = 0; i < 2; i += 1) { await again(seen6); assert.deepEqual([used(own6), used(key6), await see(seen6)], [sv6.acc.root, OTHERS, 'hold 1'], `만들 때는 모름 · 바꿀 때 보임 · ${shared ? '공통 계정' : '자기 비밀번호'}`); }
  }
  // 두 회차가 다 목록을 모르는 채 바꾼 뒤 사람이 그 줄의 법인을 비웠다 — 쓴 적 없는 값은 이어받은 값이 아니라서(같은 서버인지 모르는 줄이 되면) 덮지 않고 말한다
  const sv4 = await world(); const own4 = bm('srv1', A); const key4 = bm('dr-srv', A, { password: OTHERS }); const blind = () => snap([], { vc1: 'pending' }); await R.closeOp(await change({}, blind), {}); age(HOUR); snap([mine(A)]); const third = await change({ campaign: '둘째' }, blind); assert.equal(Reg.saveBmServer({ ...raw(key4), vcenterId: '' }).ok, true); snap([mine(A)]);
  for (let i = 0; i < 2; i += 1) { await again(third); assert.deepEqual([used(own4), used(key4), await see(third)], [sv4.acc.root, OTHERS, 'hold 1'], '법인을 비운 줄'); }
  // 다른 VM 이 보이는 동안 사람이 이 서버의 줄에 넣은(이 계정이 쓴 적 없는) 값 — 그 VM 의 줄에 있던 값과 가를 수 없다. 덮지 않고 말한다(고치던 판은 앞 회차가 끝난 뒤에 켜진 VM 의 하나뿐인 비밀번호도 덮었다 — 8차 재현)
  const sv2 = await world(); const own2 = bm('srv1', A); const first = await change({}, () => snap([mine(A), twin()])); assert.equal(Reg.saveBmServer({ ...raw(own2), password: OTHERS }).ok, true); await R.closeOp(first, {}); const after = await next('다음'); for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(own2), await see(after)], [OTHERS, 'hold 1'], '사람이 넣은 값'); await again(after); } assert.equal(Reg.saveBmServer({ ...raw(own2), password: sv2.acc.root }).ok, true); assert.equal(await see(after), '', '이 서버의 줄이면 바꾼 값을 넣는다');
});

/** 사람이 그 줄을 제 비밀번호로 되돌린다 — 공통 계정으로 붙던 줄이면 ‘공통 비밀번호로 되돌리기’. */
const giveBack = (key, password) => { const x = raw(key); const r = x.split ? Reg.dropBmServerSplit(x.id, { expect: { acct: x.credRef, at: x.split.at } }) : Reg.saveBmServer({ ...x, password }); assert.ok(r.ok, r.reason); };
const othersOf = () => String(db.get('SELECT others FROM ledger WHERE key = ?', me)?.others || '').split(',').filter(Boolean);
test('④ 다른 VM 이 보이는 동안 본 값은 회차와 상관없이 남는다 — 앞 회차가 이미 확인된 뒤에 켜진 VM 의 줄(그 회차의 재검증 · 닫기만 보았다)도, 그 VM 이 꺼진 뒤의 다음 회차가 덮지 않고 말한다(8차 재현 — 배포판도 하나뿐인 비밀번호를 말없이 덮었다). 이 서버의 줄에는 적는다', async () => {
  for (const [what, line, want] of [['자기 비밀번호', {}, 'hold 1'], ['공통 계정으로 붙던 줄', { shared: OTHERS }, 'hold 1'], ['법인 빈 칸 — 같은 서버인지 모르는 줄은 예전처럼 말없이 둔다', { vcenterId: '' }, '']]) for (const during of [['재검증'], ['닫기'], ['재검증', '닫기']]) {
    const tag = `${what} · ${during.join(' + ')}`; const o = { splitShared: !!line.shared }; const sv = await world(); const own = bm('srv1', A); let id = await change(o); assert.deepEqual([used(own), await see(id), othersOf()], [sv.acc.root, '', []], `${tag} — 전제`);
    snap([mine(A), twin()]); const key = bm('srv2', A, { password: OTHERS, ...line }); for (const d of during) if (d === '닫기') await R.closeOp(id, {}); else await again(id); assert.deepEqual([used(key), othersOf()], [OTHERS, [await L.fingerprint(OTHERS)]], `${tag} — 그 VM 이 보이는 동안`); snap([mine(A)]); if (!during.includes('닫기')) await R.closeOp(id, {});
    for (const campaign of ['둘째', '셋째']) { age(HOUR); id = await change({ ...o, campaign }); for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(own), used(key), await see(id)], [sv.acc.root, OTHERS, want], `${tag} · ${campaign}`); await again(id); } await R.closeOp(id, {}); }
  }
});

test('④ 한 번 덮인 다른 VM 의 줄을 그 주인이 되돌렸다 — 그 VM 이 보이는 동안 다시 본 뒤에는 재검증도 다음 회차도 덮지 않는다: 덮으면서 저장 자리에서 보기만 한 값은 ‘이 서버가 쓰던 비밀번호’ 의 근거가 아니다(8차 재현 — 배포판은 그 VM 이 켜져 있어도 다시 덮는다)', async () => {
  for (const shared of ['', OTHERS]) for (const how of ['켠 뒤 재검증', '켠 채 둘째 회차를 만듦', '둘째 회차를 만든 뒤 켬']) {
    const tag = `${how} · ${shared ? '공통 계정' : '자기 비밀번호'}`; const o = { splitShared: !!shared }; const sv = await world(); const own = bm('srv1', A); const key = bm('srv2', A, { password: OTHERS, shared });
    let id = await change(o); assert.deepEqual([used(own), used(key)], [sv.acc.root, sv.acc.root], `${tag} — 전제(다른 VM 이 보인 적이 없으면 이 서버의 줄로 본다)`); if (how !== '켠 뒤 재검증') await R.closeOp(id, {}); giveBack(key, OTHERS); assert.equal(used(key), OTHERS); age(HOUR);
    if (how === '켠 뒤 재검증') { snap([mine(A), twin()]); await again(id); } else { if (how === '켠 채 둘째 회차를 만듦') snap([mine(A), twin()]); id = await change({ ...o, campaign: '둘째' }, () => snap([mine(A), twin()])); } assert.equal(used(key), OTHERS, `${tag} — 그 VM 이 켜져 있는 동안`);
    snap([mine(A)]); for (let i = 0; i < 2; i += 1) { await again(id); assert.equal(used(key), OTHERS, `${tag} · 꺼진 뒤의 재검증`); if (!shared) assert.match(await see(id), /hold 1/, tag); } await R.closeOp(id, {}); age(HOUR);
    id = await change({ ...o, campaign: '셋째' }); for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(own), used(key), await see(id)], [sv.acc.root, OTHERS, 'hold 1'], `${tag} · 셋째`); await again(id); }   // 공통 계정으로 붙던 줄도 회차가 이 서버만의 비밀번호 줄로 나눈 뒤에 본다
  }
});

test('④ 그 VM 이 바꾸는 순간에만 보였다 — 본 값은 확정하는 문장과 함께 적힌다(끝에서 다시 볼 때는 이미 꺼져 있다 · 확정한 직후 포탈이 꺼져도 남는다) · 저장 계정 갱신을 끈 회차에서만 보였어도 같다', async () => {
  const sv = await world(); const o = { vcenters: { vc1: { vms: { 'vc1:vm-1': { username: 'root', password: OLD } } } } }; G.saveGpuGuestSettings({ enabled: true, ...o }); const key = bm('srv2', A, { password: OTHERS }); const mv = fs.renameSync; let n = 0;
  fs.renameSync = (x, y) => { n += 1; snap([mine(A)]); return mv(x, y); }; let id; try { id = await change({}, () => snap([mine(A), twin()])); } finally { fs.renameSync = mv; } assert.ok(n > 0, '전제 — 저장 계정을 적는 순간 그 VM 이 꺼졌다'); assert.deepEqual([used(key), othersOf()], [OTHERS, [await L.fingerprint(OTHERS)]]);
  for (let i = 0; i < 2; i += 1) { await again(id); assert.deepEqual([used(key), await see(id)], [OTHERS, 'hold 1']); } await R.closeOp(id, {}); age(HOUR); id = await change({ campaign: '다음' }); assert.deepEqual([used(key), await see(id)], [OTHERS, 'hold 1']); assert.equal(G.loadGpuGuestSettings().vcenters.vc1.vms['vc1:vm-1'].password, sv.acc.root);
  // 갱신을 끈 회차 — 적지도 세지도 않지만 본 값은 남긴다. 다음에 갱신을 켜고 돌린 회차가 그 VM 의 줄은 두고 말하고, 이 서버의 줄은 고친다
  const s2 = await world(); const own = bm('srv1', A); const its = bm('srv2', A, { password: OTHERS }); await storing(false); id = await change({ campaign: '갱신을 끔' }, () => snap([mine(A), twin()])); await R.closeOp(id, {}); assert.deepEqual([used(own), used(its), await see(id)], [OLD, OTHERS, '']);
  await storing(true); snap([mine(A)]); age(HOUR); id = await change({ campaign: '갱신을 켬' }); for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(own), used(its), await see(id)], [s2.acc.root, OTHERS, 'hold 1']); await again(id); }
});

test('④ 다른 VM 이 보이는 동안 본 값의 목록 — 새것부터 · 상한이 있다 · 새로 본 것이 없으면 쓰지 않는다 · 저장을 갱신하지 않는 회차가 사이에 끼어도 남는다 · 앞 비밀번호도 적히지만 이 서버의 줄은 다음 회차가 적는다', async () => {
  const sv = await world(); const own = bm('srv1', A); const key = bm('srv2', A, { password: OTHERS }); let id = await change({}, () => snap([mine(A), twin()])); const [fo, fx] = [await L.fingerprint(OLD), await L.fingerprint(OTHERS)]; assert.deepEqual(othersOf(), [fo, fx]);
  const run = db.run; let writes = 0; db.run = function (sql, ...a) { if (/SET others/.test(sql)) writes += 1; return run.call(this, sql, ...a); }; try { await again(id); await again(id); assert.equal(writes, 0, '같은 것만 보였다'); const put = (password) => assert.equal(Reg.saveBmServer({ ...raw(key), password }).ok, true); put(sv.acc.root); await again(id); assert.equal(writes, 0, '원장의 지금 값은 이미 맞는 값이다'); put('Typed#There-1'); await see(id); assert.equal(writes, 0, '화면을 여는 것은 적지 않는다'); await again(id); assert.equal(writes, 1); L.addOthers(db, me, 'root', [fx, fo]); L.addOthers(db, me, 'root', []); assert.equal(writes, 1, '확정할 때도 새로 본 것이 없으면 쓰지 않는다'); } finally { db.run = run; }
  assert.deepEqual(othersOf(), [fo, await L.fingerprint('Typed#There-1'), fx], '지금 보이는 것이 앞이다'); assert.equal(Reg.saveBmServer({ ...raw(key), password: OTHERS }).ok, true); await R.closeOp(id, {}); snap([mine(A)]); age(HOUR);
  await storing(false); id = await change({ campaign: '저장하지 않는 회차' }); await R.closeOp(id, {}); await storing(true); age(HOUR); id = await change({ campaign: '다음' }); assert.deepEqual([used(own), used(key), await see(id)], [sv.acc.root, OTHERS, 'hold 1']);
  L.addOthers(db, me, 'root', Array.from({ length: 60 }, (_, i) => `fp-${i}`)); const many = othersOf(); assert.deepEqual([many.length, many[0], many.at(-1)], [48, 'fp-0', 'fp-47']); L.addOthers(db, me, 'root', ['fp-50']); assert.deepEqual([othersOf().length, othersOf()[0]], [48, 'fp-50']); L.addOthers(db, 'vm:vc1:none', 'root', ['fp-1']); assert.equal(db.get("SELECT count(*) AS n FROM ledger WHERE key = 'vm:vc1:none'").n, 0);
});

test('④ 그 목록에 든 값만 둔다 — 그 VM 이 꺼진 뒤 이 서버의 줄에 넣은 틀린 비밀번호는 다음 회차가 예전처럼 고친다 · 거기서 본 값이 그 뒤 이 서버의 비밀번호가 됐으면(같은 값으로 바꾼 회차) 이 서버의 줄이다', async () => {
  const sv = await world(); const own = bm('srv1', A); const key = bm('srv2', A, { password: OTHERS }); let id = await change({}, () => snap([mine(A), twin()])); await R.closeOp(id, {}); snap([mine(A)]); const next = async (campaign) => { age(HOUR); id = await change({ campaign }); const got = [used(own), used(key), await see(id)]; await R.closeOp(id, {}); return got; };
  giveBack(own, 'Typed#Wrong-1'); assert.deepEqual(await next('다음'), [sv.acc.root, OTHERS, 'hold 1'], '본 적 없는 값'); L.addOthers(db, me, 'root', [await L.fingerprint(sv.acc.root)]); assert.deepEqual([...(await U.carried(U.lightRow(db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', id, me)), 'root')).values()], ['theirs'], '다른 VM 의 줄 하나뿐이다 — 원장의 지금 값은 이 서버의 것이다'); sv.acc.root = OLD; assert.deepEqual(await next('그다음'), [sv.acc.root, OTHERS, 'hold 1'], '원장의 지금 값(서버에서는 그 사이 앞 비밀번호로 돌아가 있었다)');
});

test('④ 그 목록의 칸이 없던 판이 만든 DB — 열면 칸이 생기고, 그 판의 줄은 본 것이 없는 것으로 본다 · 다시 열어도 적힌 목록은 그대로다', () => {
  const dir = fs.mkdtempSync(path.join(B.tmp, 'old-')); for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const open = (sql) => { const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-sqlite', '--input-type=module', '-e', `const { pwDb } = await import(${JSON.stringify(new URL('../src/pwrotate/db.js', import.meta.url).href)}); const db = await pwDb(); ${sql ? `db.run(${JSON.stringify(sql)}); ` : ''}console.log(JSON.stringify(db.all('SELECT key, seen, others FROM ledger ORDER BY key'))); process.exit(0);`], { env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'live' }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1)); };
  open("INSERT INTO ledger (key, account, phase, updated_at, seen) VALUES ('vm:vc1:vm-1', 'root', 'verified', 1, 'op1|=')"); const c = openRawDb(path.join(dir, 'pwrotate.db')); c.exec('ALTER TABLE ledger DROP COLUMN others'); c.close();
  assert.deepEqual(open(), [{ key: 'vm:vc1:vm-1', seen: 'op1|=', others: null }]); open("UPDATE ledger SET others = 'fp-1'"); assert.equal(open()[0].others, 'fp-1');
});

test('③ 적을 자리를 모두 확인한 뒤(‘~’) 주인이 되돌려 놓은, SSH 포트가 다른 줄 — 재검증이 다시 덮지 않고 말한다. 회차 뒤에 보인 다른 VM · 법인 빈 줄이 있는지 · 그 줄에 든 값(같은 옛 비밀번호여도)과 상관없다(8차 재현 — ‘~’ 가 붙은 서버에서만 다시 덮었다) · 아직 적지 못한 줄은 그 뒤에도 적는다', async () => {
  for (const late of [false, true]) for (const blank of ['', OTHERS, OLD]) {
    const tag = `${late ? '다른 VM 이 보임' : '보이지 않음'} · 법인 빈 줄 ${{ [OTHERS]: '다른 값', [OLD]: '같은 옛 값' }[blank] || '없음'}`; const sv = await world(); const own = bm('srv1', A); const port = bm('nat-db', A, { port: 2222 }); if (blank) bm('etc-7', A, { vcenterId: '', password: blank }); const id = await change({}, late ? () => snap([mine(A), clone()]) : undefined);
    assert.deepEqual([used(own), used(port), await see(id)], [sv.acc.root, sv.acc.root, late && blank ? 'hold 1' : ''], `${tag} — 전제`); giveBack(port, OLD); for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(own), used(port), await see(id)], [sv.acc.root, OLD, 'hold 1'], tag); await again(id); }
  }
  // 그 줄에 쓰지 못한 채 ‘~’ 가 붙었다(남은 자리가 모두 모르는 줄이다) — 아직 적지 못한 자리인 것을 잊으면 재검증이 적지 않는다
  for (const closed of [false, true]) { const sv = await world(); const port = bm('nat-db', A, { port: 2222 }); const rest = bm('etc-7', A, { vcenterId: '', password: OTHERS }); const undo = regFull(); let id; try { id = await change({}, () => snap([mine(A), clone()])); } finally { undo(); } if (closed) await R.closeOp(id, {}); assert.equal(L.seenFor(db.get('SELECT seen FROM ledger WHERE key = ?', me).seen, id)[0], '~', '전제');
    assert.deepEqual([used(port), await see(id)], [OLD, 'again 1 hold 1']); await again(id); assert.deepEqual([used(port), used(rest), await see(id)], [sv.acc.root, OTHERS, 'hold 1']); giveBack(port, OLD); await again(id); assert.deepEqual([used(port), await see(id)], [OLD, 'hold 1'], '적은 뒤에 되돌린 것'); }
});

test('④ 공통 계정을 쓰는 줄을 화면의 말대로 ‘공통 비밀번호로 되돌렸다’ — 그 VM 이 꺼진 뒤의 재검증도, 바꾸는 도중에 되돌린 다음 회차도 그 서버에 이 서버의 비밀번호를 묶지 않는다 · 이 서버의 줄에는 적는다', async () => {
  const drop = (key) => { const x = raw(key); assert.equal(Reg.dropBmServerSplit(x.id, { expect: { acct: x.credRef, at: x.split.at } }).ok, true); }; const both = (keys) => keys.map((k) => [used(k), !!raw(k).split]); const O2 = { splitShared: true };
  const sv = await world(); const keys = [bm('srv1', A, { shared: OLD }), bm('dr-srv', A, { shared: OTHERS })]; let id = await change(O2, () => snap([mine(A), twin()])); assert.deepEqual([both(keys), await see(id)], [[[OLD, true], [OTHERS, true]], 'hold 1'], '전제 — 줄만 두고 값은 그대로다');
  keys.forEach(drop); snap([mine(A)]); assert.equal(await see(id), 'again 1'); for (let i = 0; i < 2; i += 1) { await again(id); assert.deepEqual([both(keys), await see(id)], [[[sv.acc.root, true], [OTHERS, false]], ''], '재검증'); } await R.closeOp(id, {}); age(HOUR);
  sv.change = () => { drop(keys[1]); return 'ok'; }; id = await change({ ...O2, campaign: '다음' }); assert.deepEqual([both(keys), await see(id)], [[[sv.acc.root, true], [OTHERS, false]], ''], '다음 회차가 바꾸는 도중에 되돌림');
  // 법인이 빈 칸인 줄은 그 VM 이 꺼져도 같은 서버인지 모른다 — 덮지 않고 계속 말한다(같은 서버면 공통 계정 전체의 수집이 멈춘다). 그 공통 비밀번호가 이 서버의 더 옛날 값이어도 같다
  for (const [what, first, pw] of [['이 서버의 더 옛날 값', true, OLD], ['쓴 적 없는 값', false, OTHERS]]) {
    const s2 = await world(); const key = bm('dr-srv', A, { vcenterId: '', shared: pw }); if (first) { await R.closeOp(await change({ ...O2, campaign: '첫째' }), {}); assert.equal(used(key), s2.acc.root, '전제'); drop(key); age(HOUR); }
    id = await change(O2, () => snap([mine(A), twin()])); drop(key); assert.equal(await see(id), '', `${what} — 그 VM 이 보이는 동안`); snap([mine(A)]); for (let i = 0; i < 2; i += 1) { assert.deepEqual([both([key]), await see(id)], [[[pw, false]], 'hold 1'], what); await again(id); }
  }
});

test('④ 확정한 직후 포탈이 꺼졌고, 다시 켠 뒤의 첫 재검증 때 다른 VM 이 보였다 — 그 한 번으로 표지가 정해진다: 그 뒤 사람이 이 서버의 줄에 넣은 비밀번호를 ‘바꾼 값과 다르다’ 고 하지 않는다 · 다른 VM 의 줄은 계속 말한다', async () => {
  await world(); const own = bm('srv1', A); const other = bm('dr-srv', A, { password: OTHERS }); const id = await change({}, () => snap([], { vc1: 'pending' })); assert.ok(db.run("UPDATE ledger SET seen = replace(seen, '|~', '|') WHERE seen LIKE '%|~%'").changes, '전제 — 확정한 직후 포탈이 꺼져 그 글자를 적지 못했다'); snap([mine(A), twin()]); await again(id);
  assert.equal(Reg.saveBmServer({ ...raw(own), password: 'Typed#By-Hand-1' }).ok, true); snap([mine(A)]); for (let i = 0; i < 2; i += 1) { assert.deepEqual([used(own), used(other), await see(id)], ['Typed#By-Hand-1', OTHERS, 'hold 1']); await again(id); }
});

test('④ 그 주소에 다른 VM 이 보인 적이 없으면 예전 그대로다 — 목록을 모를 때 바꿨어도, 이 서버의 것이 분명한 줄에 든 틀린 비밀번호는 재검증이 새 비밀번호로 고친다', async () => {
  for (const [what, make, late] of [['만들 때는 알았다', () => {}, () => snap([], { vc1: 'pending' })], ['만들 때부터 다른 vCenter 의 목록이 없었다', () => snap([mine(A)], { vc2: 'pending' })]]) {
    const sv = await world(); make(); const key = bm('srv1', A, { password: OTHERS }); const id = await change({}, late); assert.deepEqual([used(key), await see(id)], [OTHERS, 'hold 1'], what); snap([mine(A)]); OR._resetOldRefsForTest(); assert.equal(await see(id), 'again 1', what); await again(id); assert.deepEqual([used(key), await see(id)], [sv.acc.root, ''], what);
  }
});

test('④ 겹친 것이 아니면 예전처럼 곧바로 적는다 — 회차를 만들 때와 같은 규칙이다(같은 곳에서 도는 · 같은 운영체제의 · 대표 주소)', async () => {
  const two = { vc1: '', vc2: '' }; for (const [what, map, list, o = {}, uuids = {}, dc = null] of [
    ['다른 곳(법인 엣지)에서 도는 vCenter 의 같은 사설 주소', { vc1: '', vcE: 'edge-1' }, [clone([A], {}, 'vcE')]], ['운영체제가 다르다', two, [clone([A], { guestOS: WINDOWS })]], ['둘째 주소만 같다(하트비트망 · 쿠버네티스의 서비스 주소)', two, [clone(['10.9.7.8', A])]],
    ['꺼져 있다', two, [clone([A], { powerState: 'POWERED_OFF' })]], ['템플릿', two, [clone([A], { template: true })]], ['두 번 등록한 vCenter 로 보이는 이 VM 자신', two, [['vc2', 'vm-1', 'srv1', [A]]], {}, { vc2: 'U-vc1' }],
    ['줄에 이 VM 의 법인이 적혀 있다', two, [clone()], { vcenterId: 'vc1' }], ['겹친 상대가 다른 법인이고, 줄에 이 VM 의 법인 묶음이 적혀 있다', two, [clone()], { vcenterId: '', datacenterId: 'dca' }, {}, { dca: ['vc1'], dcb: ['vc2'] }],
  ]) { const sv = await world(map); if (dc) groups(dc); const key = bm('srv1', A, { vcenterId: '', ...o }); const id = await change({}, () => snap([mine(A), ...list], {}, uuids)); assert.deepEqual([used(key), await see(id)], [sv.acc.root, ''], what); }
});

test('④ 지금 주소와 겹침(순수에 가깝게) — 회차를 만들 때의 답과 지금의 답 가운데 많이 막는 쪽이다 · 지금 목록이 아직 없다는 것만으로 그때의 ‘겹치지 않음’ 을 낮추지 않는다 · 기다림의 끝은 다음 수집을 기다리지 않는다', async () => {
  const { sameIpNow } = await import('../src/pwrotate/storeEntry.js'); const N = (sameIp, still) => ({ sameIp, ...(still ? { still } : {}) });
  for (const [ref, now, want] of [
    [{ sameIp: '' }, null, ['', false]], [{}, null, ['?', true]], [{ sameIp: 'any' }, null, ['any', false]], [{ sameIp: '' }, N('any', true), ['any', true]], [{ sameIp: 'dc' }, N('any', true), ['any', true]], [{ sameIp: 'any' }, N('dc', true), ['any', false]], [{ sameIp: 'vc' }, N('any', true), ['vc', false]],
    [{}, N('any', true), ['?', true]], [{}, N('vc', true), ['vc', true]], [{ sameIp: 'vc' }, N('', false), ['', false]], [{ sameIp: '' }, N('?', false), ['?', true]], [{ sameIp: '' }, N('dc', false), ['dc', true]],
  ]) { const r = sameIpNow(me, ref, now); assert.deepEqual([r.sameIp, r.late], want, JSON.stringify([ref, now])); }
  assert.deepEqual(sameIpNow('bm:1', {}, null), { sameIp: undefined, late: false }, '물리 서버');
  // 실제로 보인 겹침(lightRow 의 other) — 만들 때든 지금이든 보인 글자다. 모름은 보인 것이 아니고, 주소를 옮긴 VM 은 지금의 답뿐이다
  for (const [ref, now, want] of [
    [{ sameIp: '' }, null, ''], [{}, null, ''], [{ sameIp: 'any' }, null, 'any'], [{ sameIp: '' }, N('any', true), 'any'], [{}, N('any', true), 'any'], [{ sameIp: 'any' }, N('vc', true), 'vc'], [{ sameIp: 'vc' }, N('any', true), 'vc'],
    [{ sameIp: 'vc' }, N('', false), ''], [{ sameIp: 'vc' }, N('dc', false), 'dc'], [{ sameIp: 'any' }, N('?', false), ''], [{}, N('?', false), ''],
  ]) assert.equal(U.lightRow({ key: me, ref: JSON.stringify({ host: A, ...ref }) }, () => now).other || '', want, JSON.stringify([ref, now]));
  await world(); const now = async () => (await T.movedVms())(me, A, 'linux'); snap([mine(A)], { vc2: 'pending' }); assert.equal(await now(), null); snap([mine(A), clone()]); assert.deepEqual(await now(), { host: A, ips: [A], sameIp: 'any', still: true });
  snap([mine(A), clone([A], { guestOS: 'other3xLinux64Guest' })]); assert.equal((await now()).sameIp, 'any', '운영체제의 판은 달라도 같은 갈래다'); snap([['vc1', 'vm-1', 'srv1', [A], { guestOS: '' }], clone()]); assert.equal((await now()).sameIp, 'any', '이 VM 이 지금 운영체제를 알려 오지 않으면 회차에 적힌 것으로 본다');
  for (const [map, want] of [[{ dca: ['vc1'], dcb: ['vc2'] }, 'dc'], [{ dca: ['vc1'] }, 'any'], [{ dcb: ['vc2'] }, 'any'], [{ dca: ['vc1', 'vc2'] }, 'any']]) { groups(map); snap([mine(A), clone()]); assert.equal((await now()).sameIp, want, `법인 묶음 ${JSON.stringify(map)} — 둘 다 알고 다를 때만 다른 법인이다`); } DC.resetDatacenters(); snap([mine(Z), clone([Z])], { vc3: 'pending' }); vcs({ vc1: '', vc2: '', vc3: '' }); assert.equal((await now()).sameIp, 'any', '이미 겹친 것을 알면 기다릴 것이 없다');
  snap([mine(Z)], { vc3: 'pending' }); assert.equal((await now()).sameIp, '?'); process.uptime = () => 3_600; try { assert.equal((await now()).sameIp, ''); } finally { process.uptime = uptime; }
});

/* ═══ ⑤ 주소를 알려 오지 않는 VM ═══ */

test('⑤ 켜져 있는데 주소를 알려 오지 않는 VM — 목록을 다시 받으면 풀린다고 하지 않고 할 일을 말한다 · 시작 전 안내도 잠시 기다리면 된다고 하지 않는다 · 주소가 보이면 재검증이 적는다', async () => {
  const sv = await world(); const key = bm('srv1', A, { shared: OLD }); const id = await open({ splitShared: true }); assert.deepEqual(await count(id), [1, 0, 0]); snap([], { vc1: 'pending' }); assert.deepEqual(await count(id), [1, 1, 1], '목록을 기다리는 것은 잠시 뒤에 시작하면 풀린다'); snap([mine()]); assert.deepEqual(await count(id), [1, 1, 0]);
  await wave(id, { ackAttention: true }); const u = (await O.opView(id)).unsaved; assert.deepEqual([st(id, me), used(key), u.hold, u.lines.length], [['changed', ''], OLD, 1, 1]);
  for (const text of [u.text, await notes(id)]) { assert.match(text, /지금 IP 주소를 알려 오지 않아 .*VMware Tools.*‘재검증’/); assert.doesNotMatch(text, /다시 받은 뒤|[`*]/); }
  snap([mine(A)]); assert.equal(await see(id), 'again 1'); await again(id); assert.deepEqual([used(key), await see(id)], [sv.acc.root, '']);
});

test('⑤ 한 회차에 주소를 알려 오지 않는 VM 과 주소를 옮긴 VM 이 함께 있다 — ‘잠시 뒤에 시작하면 풀린다’ 고 세는 것은 뒤의 것뿐이다', async () => {
  const [W1, W2] = ['10.9.7.3', '10.9.7.4']; const vm2 = (ip) => ['vc1', 'vm-2', 'srv2', [ip]]; await world(); for (const ip of [W1, W2]) B.servers.set(ip, { log: [], acc: { root: OLD } }); snap([mine(A), vm2(W1)]); bm('srv1', A, { shared: OLD }); bm('srv2', W2, { shared: OLD });
  const id = await open({ splitShared: true, scope: { keys: [me, 'vm:vc1:vm-2'] } }); assert.deepEqual(await count(id), [1, 0, 0], '둘째 줄은 아직 이 VM 의 주소가 아니다'); snap([mine(), vm2(W2)], { vc2: 'pending' }); assert.deepEqual(await count(id), [2, 2, 1]);
});

/* ═══ ⑥ 다른 서버라는 근거 ═══ */

const VIA = { root: true, linuxLogin: ['admin'], loginSelf: false, extra: [] };
test('⑥ sudo 로 바꿀 root — 이번 점검이 확인하지 않은 원장의 값은 ‘다른 서버’ 의 근거가 아니다: 사람이 그 사이 바꾼 비밀번호로 붙는 줄(법인 묶음이 다르게 적힘)을 말없이 옛 값에 남기지 않는다 — 나누지 않으면 시작하지 않고, 나누면 그 줄을 두고 말한다', async () => {
  for (const splitShared of [false, true]) {
    const sv = await world(undefined, { acc: { admin: C[1], root: OLD }, noDirect: ['root'], sudo: 'ok' }); groups({ dca: ['vc1'], dcb: ['vc2'] }); const first = await change({ accounts: VIA }); await R.closeOp(first, {}); assert.equal(await val(me, 'root'), sv.acc.root, '전제 — 원장이 root 의 값을 적고 있다');
    sv.acc.root = C[2]; const key = bm('srv1', A, { vcenterId: '', datacenterId: 'dcb', shared: C[2] }); age(HOUR); const id = await open({ accounts: VIA, splitShared, campaign: '다음' }); assert.deepEqual(await count(id), [1, 1, 0]);
    if (!splitShared) { await assert.rejects(R.startWave(id, { by: 'alice', ackAttention: true }), (e) => e.status === 409 && e.code === 'PW_SHARED'); assert.equal(sv.acc.root, C[2]); continue; }
    await wave(id, { ackAttention: true }); assert.deepEqual([st(id, me), used(key), await see(id)], [['changed', ''], C[2], 'hold 1']); assert.notEqual(sv.acc.root, C[2]); assert.match(await notes(id), /‘공통 비밀번호로 되돌리기’/); assert.match(String(db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', id, me).detail), /저장 계정 갱신 안 함\(bmstor — /, '바꾼 순간의 기록에도 남는다');
    await again(id); assert.deepEqual([used(key), await see(id)], [C[2], 'hold 1']); assert.match((await O.listOpTargets(id)).find((r) => r.key === me).detail, /새 비밀번호를 적지 않은 등록 항목이 있음\(.*‘공통 비밀번호로 되돌리기’.* · 재검증 통과 /, '그 줄이 남은 동안은 재검증이 통해도 화면이 계속 말한다');
  }
});

test('⑥ 결과를 모르던 서버를 검증이 확정했다 — 점검이 그 값으로 로그인했으므로 확인한 값이다: 법인 묶음도 값도 다른 줄은 다른 서버라 말하지 않는다 · 값이 같으면 말한다', async () => {
  for (const [pw, want] of [[OTHERS, ''], [OLD, 'hold 1']]) {
    const sv = await world(); groups({ dca: ['vc1'], dcb: ['vc2'] }); const key = bm('pl-srv', A, { vcenterId: '', datacenterId: 'dcb', password: pw }); const id = await open({ splitShared: true }); sv.change = () => { sv.down = true; return 'lost'; }; await wave(id, { ackAttention: true }); assert.equal(st(id, me)[0], 'sent'); sv.down = false; delete sv.change;
    age(HOUR); await verify(id); assert.deepEqual([st(id, me), used(key), await see(id)], [['changed', ''], pw, want], pw);
  }
});

test('⑥ 다른 법인의 줄이라는 답은 VM 에만 있다 — 이 포탈이 직접 붙는 물리 서버는 같은 주소 · 같은 포트면 같은 서버다(법인 글자와 상관없다)', async () => {
  const { bmFinder } = await import('../src/pwrotate/storeEntry.js'); const site = { dcOf: (v) => ({ vc1: 'dca', vc2: 'dcb' })[v] || '', dcKnown: () => true, vcKnown: () => true }; const x = { id: 'b', host: A, port: 2222, os: 'linux', datacenterId: 'dcb' }; const far = (row) => bmFinder([x], 'key', site)({ exec: 'local', host: A, port: 22, family: 'linux', corp: 'vc1', ...row }).far(x);
  assert.deepEqual([far({ key: me, channel: 'guest', vcenterId: 'vc1' }), far({ key: 'bm:a', channel: 'ssh', vcenterId: 'vc1' }), far({ key: me, channel: 'guest', vcenterId: 'vc2' })], [true, false, false]);
});

test('⑥ 목록에 보이는(또는 아직 목록이 없는) 다른 법인의 VM 과 주소가 겹친 줄 — 법인 묶음이 다르고 비밀번호도 점검이 확인한 값과 다르면 다른 서버다: 시작을 막지 않고 그 서버에 이 서버만의 비밀번호를 두지 않는다. 값이 같으면 같은 서버일 수 있다', async () => {
  for (const seen of [true, false]) for (const splitShared of [false, true]) {
    await world(undefined, { acc: { root: C[1] } }); groups({ dca: ['vc1'], dcb: ['vc2'] }); if (seen) snap([mine(A), clone()]); else snap([mine(A)], { vc2: 'pending' }); const far = { vcenterId: '', datacenterId: 'dcb' }; const key = bm('pl-srv', A, { ...far, shared: OLD }); const id = await open({ splitShared }); assert.deepEqual(await count(id), [0, 0, 0]);
    const same = bm('pl-two', A, { ...far, shared: C[1] }); assert.equal((await count(id))[0], 1, '값이 같다'); Reg.removeBmServer(same.slice(3)); await wave(id, { ackAttention: true }); assert.deepEqual([st(id, me), raw(key).split ?? null, used(key), await see(id)], [['changed', ''], null, OLD, ''], `목록에 보임 ${seen} · 나누기 ${splitShared}`);
  }
});

/* ═══ ⑦ 주기 재검증 ═══ */

test('⑦ 첫 수집을 기다리는 회차인가 — 이 VM 의 vCenter 를 회차 뒤에 다른 곳이 맡게 됐어도 본다 · 다른 vCenter 만 기다리는 중이면 이 회차는 기다리지 않는다', async () => {
  const waits = async (id) => [...await OR.refWaits(id)]; await world(); const id = await open(); assert.deepEqual(await waits(id), []); snap([], { vc1: 'pending' }); assert.deepEqual(await waits(id), ['local']);
  vcs({ vc1: 'edge-1' }); snap([], { vc1: 'pending' }); assert.deepEqual(await waits(id), ['local'], '담당이 엣지로 바뀌었다 — 기다리는 곳에 이 회차가 돌던 곳은 이제 없지만, 모르는 것은 이 VM 이다'); vcs({ vc1: '', vcE: 'edge-1' }); snap([mine(A)], { vcE: 'pending' }); assert.deepEqual(await waits(id), []);
});

test('⑦ 포탈을 다시 켠 뒤의 주기 재검증 — 이 회차의 VM 이 지금 어느 주소인지 아직 모르면 첫 수집을 기다린다(모르는 채로 돌면 둔 자리는 그대로인데 ‘재검증함’ 이 된다). 기다림에는 끝이 있고, 다 아는 회차는 미루지 않는다', async () => {
  const idle = async (id) => { for (let i = 0; i < 400; i += 1) { const o = await O.opRow(id); if (o.status !== 'running') return o; await new Promise((f) => { setTimeout(f, 10); }); } throw new Error('끝나지 않음'); };
  const tick = async (id) => { const o = await O.opRow(id); db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify({ ...o.cfg, reverifyAt: Date.now() - 1_000, reverifiedAt: null }), id); db.run('UPDATE op_targets SET re_at = re_at - 60000 WHERE op_id = ?', id); await R.tick(); return !!(await idle(id)).cfg.reverifiedAt; };
  const waiting = () => snap([mine(Z)], { vc2: 'pending' }); let sv = await world(); let key = bm('srv1', Z); let id = await change({}, waiting); age(HOUR); assert.deepEqual([await tick(id), used(key)], [false, OLD]); snap([mine(Z)]); assert.deepEqual([await tick(id), used(key), await see(id)], [true, sv.acc.root, '']);
  // 끝까지 오지 않는다 — 기다림이 끝나면 지금 아는 것으로 한다
  sv = await world(); key = bm('srv1', Z); id = await change({}, waiting); age(HOUR); process.uptime = () => 3_600; try { assert.deepEqual([await tick(id), used(key)], [true, sv.acc.root]); } finally { process.uptime = uptime; }
  // 주소를 옮기지 않은 VM · 닿지 않는 vCenter · 주소를 알려 오지 않는 VM 은 기다린다고 달라지지 않는다
  for (const [what, list, states] of [['그대로다', [mine(A)], { vc2: 'pending' }], ['닿지 않는 vCenter', [mine(Z)], { vc1: 'unreachable!', vc2: 'unreachable' }], ['주소를 알려 오지 않는다', [mine()], { vc2: 'pending' }]]) { await world(); id = await change({}); snap(list, states); age(HOUR); assert.equal(await tick(id), true, what); }
});
