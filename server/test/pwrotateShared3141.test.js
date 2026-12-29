import './_isolateConfig.js';
/**
 * pwrotateShared3141.test.js — v3.141(5차 반증): 회차를 닫을 때의 공용 값(게스트 공용 · iDRAC 스캔 대역 · 공통 계정)과 그 결과를 말하는 자리.
 *   ① 확정한 뒤 사람이 VM 전용 항목에 넣은 값은 지우지 않는다(5C-5)
 *   ② 엣지가 스캔하는 iDRAC 대역은 그 엣지에만 등록된 장비까지 본다(5C-6)
 *   ③ 공통 계정(OS)을 갱신하지 못했으면 까닭과 할 일을 말하고 회차에 남긴다 · 확인할 서버가 꺼져 있거나 비밀번호 로그인을 받지 않으면 다른 서버로 이어서 확인한다 · 갱신한 뒤에는 서버마다의 메모를 사실에 맞춘다(H-1 · 6E-1)
 *     회차의 메모는 갱신하지 못한 **그 계정**이 새 값이 됐을 때 거둔다(6E-3) · 닫는 도중 포탈이 꺼져도 흔적이 남는다 · 어느 계정인지 모르는 메모는 다시 판정이 가린 답을 **그냥 닫은 회차와 같은 기준**으로 적는다(7E-3 — 일부러 건너뛴 계정은 남기지 않는다)
 *     비밀번호를 한 번 더 물은 서버의 답은 2단계의 틀린 답이다 — 다른 서버로 이어 가지 않는다(R1) · 계정이나 원장의 값을 열지 못하면 ‘할 일 없음’ 이 아니다(R4)
 *   ④ 닫기가 답하는 ‘포탈에 저장돼 있지 않은 서버’ 는 공용 값을 갱신한 뒤의 수다(5B-2)
 * 왜: 값을 보지 않고 지우던 판은 사람이 서버에서 직접 바꾸고 맞춰 둔 값을 지웠고, 그 VM 은 틀린 공용 값으로 붙었다. 닫는 순간 확인할 서버 한 대가 꺼져 있으면 공통 계정이 옛 값으로 남아 그 계정의 수집이 모두 멈췄는데,
 *   답은 ‘실패 1’ 뿐이었고 새로 연 화면에는 아무 흔적이 없었다. 비밀번호를 한 번도 보내지 않은 서버(키만 받음)를 ‘새 비밀번호를 거부함’ 이라 하고 거기서 멈춘 판, 두 계정 가운데 하나만 고쳐도 메모를 거둔 판도 있었다(6차 반증).
 * 등록부 · 게스트 설정 · 공통 계정 · 대상 목록 · 회차 · 라우트의 처리기 · 저장 전 로그인(루프백의 SSH 서버)은 실제 코드이고, 회차가 붙는 서버와 엣지만 가짜다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openRawDb } from './_rawDb.js';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true'; process.env.SSH_HOSTKEY_POLICY = 'observe';
const B = await pwBox('pwshared3141', { source: 'live' }); process.env.SSRF_ALLOW_LOOPBACK = 'true';   // 저장 전 로그인은 루프백의 SSH 서버로 실제로 한다
const { L, O, R, X, db, C, HOUR, reset, st, age, precheck, op: opRow } = B;
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: [{ username: 'alice', role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' }] })); fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), 'alice\n');
const CS = await import('../src/pwrotate/credsync.js'); const G = await import('../src/gpu/settings.js'); const AG = await import('../src/central/agentGpuGuestConfig.js'); const Reg = await import('../src/bmstor/registry.js'); const I = await import('../src/idrac/registry.js');
const SR = await import('../src/idrac/scanRanges.js'); const RI = await import('../src/collector/remoteInventory.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const STA = await import('../src/sshaccess/state.js'); const IF = await import('../src/pwrotate/inflight.js'); const { failedLogin } = await import('../src/keyvault/ops.js');
const RT = await import('../src/routes/admin/pwrotate.js'); const ssh2 = (await import('ssh2')).default; const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;
/**
 * 저장 전 로그인을 받는 SSH 서버 하나(루프백) — 비밀번호는 같은 주소의 가짜 서버(B.servers)의 지금 값이다. seen = 비밀번호를 받은 수.
 * how: '' · 'down'(연결을 곧바로 끊는다 = 닿지 못함) · 'drop'(비밀번호를 받고 답 없이 끊는다) · 'reject'(늘 거부) · 'mute'(로그인은 받고 명령을 거절한다) · 'keyonly'(비밀번호 로그인을 받지 않는다) · 'more'(맞는 비밀번호를 받고 키도 요구한다)
 *   'twice'(맞는 비밀번호를 받고, 두 번째 단계(일회용 번호)를 ‘Password: ’ 로 묻는다 — 비밀번호로 답하면 거부) · 'again'(묻고 답하기로 비밀번호만 거듭 묻는다 — 두 번째 단계가 없다)
 */
async function sshd(host) {
  const box = { host, how: '', seen: 0 }; const socks = new Set();
  const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => {
    c.on('error', () => {}); c.on('ready', () => c.on('session', (open) => open().on('exec', (go, no) => { if (box.how === 'mute') return no(); const s = go(); s.write('ok\n'); s.exit(0); s.end(); })));
    const again = (x) => x.prompt([{ prompt: 'Password: ', echo: false }], () => { box.seen += 1; return box.how === 'again' ? again(x) : x.reject(['keyboard-interactive']); });
    c.on('authentication', (x) => { if (box.how === 'keyonly') return x.reject(['publickey']); if (x.method === 'keyboard-interactive' && /^(twice|again)$/.test(box.how)) return again(x); if (box.how === 'again') return x.reject(['keyboard-interactive']);
      if (x.method !== 'password') return x.reject(['password']); box.seen += 1; if (box.how === 'drop') return socks.forEach((k) => k.destroy()); const ok = box.how !== 'reject' && x.password === B.servers.get(host)?.acc.monitor; return !ok ? x.reject(['password']) : /^(more|twice)$/.test(box.how) ? x.reject([box.how === 'more' ? 'publickey' : 'keyboard-interactive'], true) : x.accept(); });
  });
  const door = net.createServer((s) => { s.unref(); s.on('error', () => {}); if (box.how === 'down') return s.destroy(); socks.add(s); s.on('close', () => socks.delete(s)); return srv.injectSocket(s); });
  await new Promise((r) => { door.listen(0, host, r); }); door.unref(); box.port = door.address().port; return box;
}
const D = await Promise.all([1, 2, 3, 4].map((n) => sshd(`127.0.8.${n}`)));
const { store } = await import('../src/store.js'); const snap0 = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = snap0; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
const OLD = C[0]; const NEW = 'Single#Value-2026x'; const HUMAN = 'Human#Typed-01'; const EDGE = 'edge-r';
const ROOT = { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] };
/** 빈 설치 하나 — vCenter 한 곳(중앙이 직접). */
async function fresh(o = {}) {
  for (const t of TABLES) db.run(`DELETE FROM ${t}`);
  for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
  for (const d of I.loadRegistry()) I.removeServer(d.id);
  try { fs.rmSync(path.join(B.tmp, 'gpu-guest.json'), { force: true }); } catch { /* 없음 */ } { const had = AG.getAssignedGpuGuest(EDGE)?.vcenters?.vc1?.vms; if (had) AG.setAssignedGpuGuest(EDGE, { vcenters: { vc1: { vms: Object.fromEntries(Object.keys(had).map((k) => [k, null])) } } }); }
  await reset({ credSync: true, ...o }); R._setExecNowForTest();
  fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.1.0.1', collectMode: 'direct' }] }));
}
const ip = (n) => `10.8.0.${n}`; const vmKey = (n) => `vm:vc1:vm-${n}`; const vmId = (n) => `vc1:vm-${n}`; const srv = (n) => B.servers.get(ip(n)).acc;
/** vCenter vc1 의 Linux VM 들 — 스냅샷과 가짜 서버. */
function vms(ns) {
  store.snapshot = { ...snap0, source: 'live', initial: false, generatedAt: new Date().toISOString(), hosts: [], vcenters: [{ id: 'vc1', status: 'connected', instanceUuid: 'U-1' }],
    vms: ns.map((n) => ({ id: vmId(n), vcenterId: 'vc1', name: `srv${n}`, ipAddress: ip(n), powerState: 'POWERED_ON', guestOS: 'Rocky Linux 9 (64-bit)', toolsStatus: 'RUNNING', template: false, instanceUuid: `I-${n}` })) };
  for (const n of ns) B.servers.set(ip(n), { acc: { root: OLD }, log: [] });
}
/** 게스트 설정 — 중앙의 것과 엣지로 보내는 사본에 같은 공용 계정을 둔다(닫을 때 둘 다 본다). */
const guests = (more = {}) => { const s = () => ({ enabled: true, vcenters: { vc1: { enabled: true, username: 'root', password: OLD, vms: more } } }); G.saveGpuGuestSettings(s()); AG.setAssignedGpuGuest(EDGE, s()); };
const items = () => [G.loadGpuGuestSettings(), AG.getAssignedGpuGuest(EDGE)].map((s) => s.vcenters.vc1);
/** 사람이 설정 화면에서 고친다 — 중앙과 사본 양쪽. */
const typed = (by) => { for (const save of [(p) => G.saveGpuGuestSettings(p), (p) => AG.setAssignedGpuGuest(EDGE, p)]) save({ vcenters: { vc1: { vms: by } } }); };
/** 단일 비밀번호 회차 하나를 바꾸는 데까지. */
async function single(name, keys, { kind = 'os', value = NEW, ...o } = {}) {
  const { id } = await O.createOp({ campaign: name, kind, method: 'single', singleScope: 'all', candidates: C, pilotCount: 50, accounts: kind === 'os' ? ROOT : {}, scope: { keys }, ...o }, { by: 'alice' });
  await precheck(id); await R.makePlan(id, { single: { values: { '*': value } } }, { by: 'alice' }); const w = await R.startWave(id, { by: 'alice', ackAttention: true }); await w.done;
  for (const k of keys) assert.deepEqual(st(id, k), ['changed', ''], `전제 — ${k} 를 바꿨다`); return id;
}
const close = (id) => CS.syncSharedForOp(id, { by: 'alice' });

/* ═══ ① 사람이 넣은 VM 전용 값 ═══ */

test('① 단일 비밀번호 회차를 닫을 때 — 확정한 뒤 사람이 VM 전용 항목에 넣은 값은 남기고 수로 말한다 · 이 포탈이 아는 값(새 값 · 바꾸기 전의 값 · 공용 값)이 든 항목은 지워 공용 값을 가리지 않는다(중앙의 설정과 엣지로 보내는 사본이 같다)', async () => {
  await fresh(); const ns = [1, 2, 3, 4, 5, 6]; vms(ns); guests(); const id = await single('전용 값', ns.map(vmKey));
  for (const c of items()) assert.deepEqual([c.password, ...ns.map((n) => c.vms[vmId(n)]?.password)], [OLD, NEW, NEW, NEW, NEW, NEW, NEW], '전제 — 확정할 때 VM 마다 전용 항목이 생겼다');
  srv(1).root = HUMAN;   // 사람이 vm-1 을 서버에서 직접 바꾸고 전용 항목에 그 값을 넣었다
  typed({ [vmId(1)]: { username: 'root', password: HUMAN }, [vmId(3)]: { username: 'root', password: OLD }, [vmId(5)]: { username: 'root', passwordless: true }, [vmId(6)]: { username: 'svc', password: 'Svc#Pass-6' } });   // 3 = 앞 백업으로 되돌아간 것 · 5 = 비밀번호 없는 계정 · 6 = 다른 계정
  const r = await close(id); assert.deepEqual([r.guestShared, r.guestKept, r.errors], [{ updated: 2, stale: 0, failed: 0 }, 2, []]);
  for (const c of items()) { assert.equal(c.password, NEW); assert.deepEqual(Object.fromEntries(Object.entries(c.vms).map(([k, v]) => [k, v.passwordless ? '(없음)' : v.password])), { [vmId(1)]: HUMAN, [vmId(5)]: '(없음)', [vmId(6)]: 'Svc#Pass-6' }); }
  assert.equal(G.resolveVmCreds(G.loadGpuGuestSettings(), 'vc1', vmId(1), false).password, srv(1).root, '그 VM 은 지금 서버에서 통하는 값으로 붙는다');
  const note = CS.sharedSyncNote(r); assert.match(note, /VM 전용 항목 2개는 포탈이 모르는 값이라 그대로 둠/); for (const v of [HUMAN, NEW, OLD, 'root', 'srv1', 'vm-1']) assert.equal(JSON.stringify({ r, note }).includes(v), false, '요약에는 수만 있다');
  // 남긴 것이 없으면 칸도 문장도 없다
  typed({ [vmId(1)]: { username: 'root', password: NEW } }); const again = await close(id); assert.deepEqual([again.guestShared.updated, 'guestKept' in again, /VM 전용 항목/.test(CS.sharedSyncNote(again))], [2, false, false]); assert.equal(items()[0].vms[vmId(1)], undefined);
  // 다음 분기 — 두 회차 앞의 값(그 앞의 백업)도 원장이 아는 값이다
  await R.closeOp(id); srv(1).root = NEW; srv(6).svc = 'x'; age(HOUR); const NEXT = 'Single#Value-2026z'; typed({ [vmId(5)]: null }); const two = await single('다음 분기', [1, 2, 3, 4, 5].map(vmKey), { value: NEXT }); typed({ [vmId(2)]: { username: 'root', password: OLD } });
  const r2 = await close(two); assert.deepEqual([r2.guestShared, 'guestKept' in r2], [{ updated: 2, stale: 0, failed: 0 }, false]); for (const c of items()) assert.deepEqual([c.password, Object.keys(c.vms)], [NEXT, [vmId(6)]]);
});

test('① 포탈에 저장하지 못한 채 남은 옛 값 — 이전 값을 모르던 서버의 것도 확정할 때 본 값이면 지운다(남기면 새 공용 값을 가린다) · 비어 있거나 못 여는 항목은 확정할 때 이미 그랬고 아직 적지 못한 것만 지운다', async () => {
  await fresh(); const ns = [1, 2, 3, 4]; vms(ns); const STALE = 'Stale#Portal-9'; guests(); const id = await single('못 적은 값', ns.map(vmKey));
  const mark = (n, text) => db.run('UPDATE ledger SET seen = ? WHERE key = ?', L.seenMark(id, text), vmKey(n)); const fp = await L.fingerprint(STALE);
  mark(1, `${await L.fingerprint(OLD)},${fp}`);   // 1 = 적지 못한 서버 — 저장이 실패해 지금 값을 다시 보고 보탠 것(addSeen)은 지나온 값에는 없다
  { const x = { ...db.get('SELECT * FROM ledger WHERE key = ?', vmKey(1)), account: 'admin', seen: L.seenMark(id, '?') }; db.run(`INSERT INTO ledger (${Object.keys(x)}) VALUES (${Object.keys(x).map(() => '?')})`, ...Object.values(x)); }   // 같은 서버의 다른 계정 줄 — 그 줄의 표지로 답하지 않는다
  mark(2, '?'); mark(3, '=?');                     // 2 = 확정할 때 못 읽었고 아직 못 적음 · 3 = 그때는 못 읽었지만 그 뒤에 적은 것을 확인했다(지금 빈 것은 그 뒤의 일이다)
  typed({ [vmId(1)]: { username: 'root', password: STALE }, [vmId(2)]: null, [vmId(3)]: null, [vmId(4)]: null }); typed({ [vmId(2)]: { username: 'root', password: '' }, [vmId(3)]: { username: 'root', password: '' }, [vmId(4)]: { username: 'root', password: STALE } });   // 4 의 원장에는 그 값이 없다
  // 3 의 항목은 다른 키로 봉인된 값이다(지금 키로는 빈 값으로 읽힌다) — 지우면 원래 키를 되돌려도 살아나지 않는다
  const file = path.join(B.tmp, 'gpu-guest.json'); const raw = () => JSON.parse(fs.readFileSync(file, 'utf8')); const lost = raw().vcenters.vc1.vms[vmId(1)].password.replace(/^(.{20})(.)/, (_, head, c) => head + (c === 'A' ? 'B' : 'A')); assert.match(lost, /^enc\$1\$/, '전제 — 봉인해 둔다');   // 끝 글자는 쓰이지 않는 비트가 있어 바꿔도 열릴 때가 있다
  { const j = raw(); j.vcenters.vc1.vms[vmId(3)].password = lost; fs.writeFileSync(file, JSON.stringify(j)); }
  assert.deepEqual(items().map((c) => [2, 3].map((n) => c.vms[vmId(n)].password)), [['', ''], ['', '']], '전제 — 비어 있거나 열리지 않는다');
  const r = await close(id); assert.deepEqual([r.guestShared, r.guestKept], [{ updated: 2, stale: 0, failed: 0 }, 4]); for (const c of items()) assert.deepEqual([c.password, Object.keys(c.vms).sort()], [NEW, [vmId(3), vmId(4)]]);
  assert.equal(raw().vcenters.vc1.vms[vmId(3)].password, lost, '못 연 값의 암호문이 그대로 있다');
});

test('① 저장 계정 갱신을 끈 회차가 섞인 작전 — 그 회차의 서버는 사람이 맞추는 자리다: 사람이 넣은 값은 남기고, 바꾸기 전의 값이 남은 항목은 지운다', async () => {
  await fresh(); const ns = [1, 2, 3]; vms(ns); guests(); const BEFORE = 'Before#Value-2026q'; await R.closeOp(await single('앞 분기', [vmKey(1), vmKey(2)], { value: BEFORE })); age(HOUR);   // 앞 분기는 켜고 돌았다
  const st0 = await import('../src/pwrotate/settings.js'); await st0.saveSettings({ ...st0.loadSettings(), credSync: false }); const off = await single('섞인 작전', [vmKey(1), vmKey(2)]); await R.closeOp(off); assert.equal(items()[0].vms[vmId(2)].password, BEFORE, '전제 — 끈 회차는 저장 계정을 건드리지 않는다');
  await st0.saveSettings({ ...st0.loadSettings(), credSync: true });
  { const { id } = await O.createOp({ campaign: '바꾸지 않은 작전', kind: 'os', method: 'single', singleScope: 'all', candidates: C, pilotCount: 50, accounts: ROOT, scope: { keys: [vmKey(1)] } }, { by: 'alice' }); await precheck(id); await R.makePlan(id, { single: { values: { '*': 'Never#Sent-2026' } } }, { by: 'alice' }); await R.closeOp(id); }   // 켠 회차가 계획만 세우고 닫혔다 — 확정한 회차가 아니다
  srv(1).root = HUMAN; typed({ [vmId(1)]: { username: 'root', password: HUMAN } });
  const on = await single('섞인 작전', [vmKey(3)]); assert.deepEqual(db.all('SELECT key FROM ledger WHERE seen IS NULL ORDER BY key').map((r) => r.key), [vmKey(1), vmKey(2)], '전제 — 끈 회차가 확정한 서버에는 그때 본 값의 표지가 없다');
  const r = await close(on); assert.deepEqual([r.guestShared, r.guestKept], [{ updated: 2, stale: 0, failed: 0 }, 2]); for (const c of items()) assert.deepEqual([c.password, Object.entries(c.vms).map(([k, v]) => [k, v.password])], [NEW, [[vmId(1), HUMAN]]]);
});

test('① 원장에 묻는 사이 사람이 항목을 고치면 그 값도 남긴다(지우기 직전에 다시 읽은 값이 앞서 본 값과 같을 때만 지운다) · 쓰지 못했으면 남긴 수를 말하지 않는다', async () => {
  await fresh(); const ns = [1, 2, 3, 4]; vms(ns); guests(); const id = await single('도는 사이', ns.map(vmKey)); const WAS = 'Shared#Else-2';
  // 1 = 앞서 읽을 때는 옛 값, 지우기 직전에는 사람이 넣은 값 · 2 = 새 값 · 3 = 그 사이 다른 계정이 됐다 · 4 = 공용 값과 같은 항목(원장은 모르는 값이지만 남겨도 뜻이 없다)
  const conf = (late) => ({ vcenters: { vc1: { enabled: true, username: 'root', password: WAS, vms: { [vmId(1)]: { username: 'root', password: late ? HUMAN : OLD }, [vmId(2)]: { username: 'root', password: NEW }, [vmId(3)]: { username: late ? 'svc' : 'root', password: NEW }, [vmId(4)]: { username: 'root', password: WAS } } } } }); const saved = []; let n = 0;
  const gpu = { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => { n += 1; return conf(n > 1); }, saveGpuGuestSettings: (p) => { saved.push(p); } }; const agentGpu = { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [] };
  let r = await CS.syncSharedForOp(id, { _deps: { gpu, agentGpu } }); assert.deepEqual([saved, r.guestKept], [[{ vcenters: { vc1: { password: NEW, vms: { [vmId(2)]: null, [vmId(4)]: null } } } }], 1]);
  n = 0; r = await CS.syncSharedForOp(id, { _deps: { gpu: { ...gpu, saveGpuGuestSettings: () => { throw new Error('ENOSPC'); } }, agentGpu } }); assert.deepEqual([r.guestShared, 'guestKept' in r], [{ updated: 0, stale: 1, failed: 1 }, false]);
  // 이 값은 다시 판정이 적지 않는다 — 까닭 없이 ‘실패 1’ 만 말하지도, 다시 판정을 시키지도, 그 일을 회차에 남기지도 않는다
  const HAND = /게스트 · iDRAC 의 공용 값을 포탈에 저장하지 못함 — 새 비밀번호를 그 설정에 직접 넣으세요/; assert.match(CS.sharedSyncNote(r), HAND); assert.doesNotMatch(CS.sharedSyncNote(r), /다시 판정을 누르세요/); assert.equal((await opRow(id)).note || '', '');
  const none3 = { updated: 0, stale: 0, failed: 0 }; const base = { ran: true, accounts: none3, scanRanges: none3, guestShared: none3, guestScans: none3, idracAccounts: none3, errors: [] }; for (const k of ['accounts', 'scanRanges', 'guestShared', 'guestScans', 'idracAccounts']) assert.equal(HAND.test(CS.sharedSyncNote({ ...base, [k]: { updated: 0, stale: 1, failed: 1 } })), k !== 'accounts', k);
});

/* ═══ ② 엣지가 스캔하는 iDRAC 대역 ═══ */

const bmc = (n) => `10.9.0.${n}`; const idKey = (n) => `idrac:${bmc(n)}`;
/** 엣지 하나가 스캔하는 대역 · 중앙 등록부에 있는 그 대역의 장비(둘을 회차가 바꿨다). 대역의 비밀번호는 옛 값이다. */
async function rangeOp({ agent = EDGE, mine = [5, 6], tags = {} } = {}) {
  await fresh(); for (const e of SR.listScanRanges()) SR.removeScanRanges(e.id); RI.clearCollectorServers(EDGE);
  fs.writeFileSync(path.join(B.tmp, 'collectors.json'), JSON.stringify({ collectors: [{ id: EDGE, name: '법인 엣지', url: 'https://10.1.0.9:4000', token: 't', enabled: true }] }));
  const r = SR.saveScanRanges({ datacenterId: 'dc1', service: 'svc', ranges: '10.9.0.0/27', username: 'root', password: OLD, agent }); assert.equal(r.ok, true); const rid = SR.listScanRanges()[0].id;
  I.importServers(mine.map((n) => ({ id: bmc(n), name: `a${n}`, host: bmc(n), username: 'root', password: OLD, vcenterId: 'vc1', datacenterId: 'dc1', scanRangeId: rid, serviceTag: tags[n] || '' })), 'merge');
  for (const n of mine) { const sv = { acc: { root: OLD }, log: [] }; B.servers.set(bmc(n), sv); B.servers.set(`https://${bmc(n)}`, sv); }
  const id = await single('대역', mine.map(idKey), { kind: 'idrac' });
  const pw = () => SR.getScanRangeRaw(rid).password; const back = () => SR.saveScanRanges({ id: rid, datacenterId: 'dc1', password: OLD });
  return { id, rid, pw, back, edge: (list) => RI.setCollectorServers(EDGE, 'dc1', list.map((x) => ({ id: x.host || bmc(x.n), name: 'b', host: bmc(x.n), vendor: 'dell', scanRangeId: rid, ...x, n: undefined }))) };
}
const KEPT = { updated: 0, stale: 1, failed: 0 }; const DONE = { updated: 1, stale: 0, failed: 0 };

test('② 엣지가 스캔하는 대역 — 그 엣지에만 등록된 장비가 있으면 중앙이 아는 장비가 모두 새 값이어도 대역의 비밀번호를 바꾸지 않고 까닭을 말한다(그 장비들에 틀린 값을 보내지 않게)', async () => {
  const x = await rangeOp({ tags: { 5: 'ABC1235', 6: '' } });
  x.edge([{ n: 5 }, { n: 6 }, { n: 7 }]); let r = await close(x.id); assert.deepEqual([r.scanRanges, r.errors, x.pw()], [KEPT, ['edge-range-others'], OLD]); assert.match(CS.sharedSyncNote(r), /iDRAC 스캔 대역 계정 — 갱신 0 · 건너뜀 1 · 엣지가 스캔하는 iDRAC 대역에 이 포탈이 바꾸지 않은 장비\(그 엣지에만 등록\)가 있어 대역의 비밀번호를 그대로 둠$/);
  // 스캔이 표지 없이 등록한 옛 줄(번호 = 주소)도 그 대역의 장비다 · 주소는 같지만 다른 장비로 바뀐 것(서비스 태그가 다르다)도 이 포탈이 바꾼 장비가 아니다
  x.edge([{ n: 5 }, { n: 9, scanRangeId: '' }]); r = await close(x.id); assert.deepEqual([r.errors, x.pw()], [['edge-range-others'], OLD]);
  x.edge([{ n: 5, serviceTag: 'XYZ9876' }]); r = await close(x.id); assert.deepEqual([r.errors, x.pw()], [['edge-range-others'], OLD]);
  // 같은 장비(주소 · 태그) · 주소가 바뀐 같은 장비 · iLO · 다른 대역의 장비 · OME · 사람이 이름을 정해 등록한 것뿐이면 막지 않는다
  x.edge([{ n: 5, serviceTag: 'ABC1235' }, { n: 6, serviceTag: 'NEW0006' }, { n: 20, serviceTag: 'abc1235' }, { n: 7, vendor: 'hpe' }, { n: 8, scanRangeId: 'other' }, { n: 9, type: 'ome', scanRangeId: undefined }, { n: 40, scanRangeId: '' }, { n: 10, id: 'by-hand', scanRangeId: '' }]);
  r = await close(x.id); assert.deepEqual([r.scanRanges, r.errors, x.pw()], [DONE, [], NEW]);
  // 대역의 값이 이미 새 값이면 막을 것이 없다
  x.edge([{ n: 7 }]); r = await close(x.id); assert.deepEqual([r.scanRanges, r.errors, x.pw()], [DONE, [], NEW]);
});

test('② 그 엣지의 장비 목록을 알 수 없으면 바꾸지 않는다 — 받은 적이 없다 · 수집 서버로 등록되지 않았다 · 일부만 받았다 · 오래됐다 · 어느 대역의 장비인지 싣지 않는 옛 엣지 · 중앙이 스캔하는 대역에는 묻지 않는다', async () => {
  const x = await rangeOp(); const no = async (why) => { const r = await close(x.id); assert.deepEqual([r.scanRanges, r.errors, x.pw()], [KEPT, ['edge-range-unknown'], OLD], why); return r; };
  assert.match(CS.sharedSyncNote(await no('받은 목록이 없다')), /그 엣지에만 등록된 장비가 있는지 알 수 없어 대역의 비밀번호를 그대로 둠 — 그런 장비가 없으면 직접 고치세요$/);
  x.edge([{ n: 5 }, { n: 6 }, { n: 7, id: '' }]); await no('일부만 받았다'); x.edge([{ n: 5 }, { n: 6, scanRangeId: undefined }]); await no('옛 엣지');
  x.edge([{ n: 5 }, { n: 6 }]); const now = Date.now; try { Date.now = () => now() + 21 * 60_000; await no('오래됐다'); } finally { Date.now = now; }
  const file = path.join(B.tmp, 'collectors.json'); const list = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, JSON.stringify({ collectors: [] })); await no('수집 서버가 없다'); fs.writeFileSync(file, list);
  let r = await close(x.id); assert.deepEqual([r.scanRanges, r.errors, x.pw()], [DONE, [], NEW], '목록을 알고 다른 장비가 없으면 예전처럼 바꾼다');
  for (const agent of ['', '__local__']) { const c = await rangeOp({ agent }); r = await close(c.id); assert.deepEqual([r.scanRanges, r.errors, c.pw()], [DONE, [], NEW], `중앙이 스캔한다(${agent || '비움'})`); }
});

test('② 게스트 공용 · iDRAC 대역의 공용 값도 같은 판정을 쓴다(6E 반증 R4) — 원장의 새 값을 열지 못하면(암호화 키가 바뀜) ‘할 일 없음’ 이 아니라 건너뜀으로 센다 · 다시 판정에서는 재검증이 거부된 서버의 것도 그렇다 · 열리면 예전처럼 갱신한다', async () => {
  const shut = (like) => { const rows = db.all('SELECT key, account, cur FROM ledger WHERE key LIKE ?', like); assert.ok(rows.length, '전제'); const set = (f) => { for (const r of rows) db.run('UPDATE ledger SET cur = ? WHERE key = ? AND account = ?', f(r.cur), r.key, r.account); }; set((v) => v.slice(0, -6) + (v.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA')); return () => set((v) => v); };
  await fresh(); vms([1, 2]); guests(); const id = await single('게스트를 못 연다', [1, 2].map(vmKey)); let back = shut('vm:%'); let r = await close(id);
  assert.deepEqual([r.guestShared, r.errors, items().map((c) => c.password)], [{ updated: 0, stale: 2, failed: 0 }, [], [OLD, OLD]]); assert.match(CS.sharedSyncNote(r), /갱신 0 · 건너뜀 2/); back(); r = await close(id); assert.deepEqual([r.guestShared, items().map((c) => c.password)], [{ updated: 2, stale: 0, failed: 0 }, [NEW, NEW]]);
  const x = await rangeOp({ agent: '' }); back = shut('idrac:%'); r = await close(x.id); assert.deepEqual([r.scanRanges, r.errors, x.pw()], [KEPT, [], OLD]); back(); await R.closeOp(x.id);
  const mark = () => { for (const n of [5, 6]) db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) SELECT key, account, ?, NULL, '' FROM ledger WHERE key = ?", Date.now(), idKey(n)); }; mark(); assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger_stale').n, 2, '전제');
  let j = await rejudge('대역'); assert.deepEqual([j.updated, j.skipped, j.failed, j.reasons], [0, 1, 0, {}]); db.run('DELETE FROM ledger_stale'); j = await rejudge('대역'); assert.deepEqual([j.updated, j.skipped, j.reasons], [0, 1, { 'unchecked-store': 1 }], '확인하지 않고 쓰는 자리라 다시 판정은 적지 않는다(예전과 같다)');
});

/* ═══ ③ 공통 계정(OS) ═══ */

const chains = new Map(); { const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** 라우트의 처리기만 부른다(본인 확인은 다른 시험이 본다). */
async function call(key, { params = {}, body = {}, want = 200 } = {}) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, set() { return this; }, json(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)({ method: 'POST', route: { path: key.split(' ')[1] }, body, params, query: {}, user: { username: 'alice', role: 'admin' }, ip: '127.0.0.1', headers: {}, get() { return ''; } }, res); assert.equal(res.code, want, JSON.stringify(res.body)); return res.body;
}
const closeOp = (id) => call('post /pwrotate/ops/:id/close', { params: { id } }); const rejudge = (campaign, want) => call('post /pwrotate/campaigns/rejudge', { body: { campaign }, want });
const audit = () => JSON.parse(fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).flatMap((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8').split('\n')).filter(Boolean).at(-1)).detail;
let accN = 0; const PWS = { password: OLD }; const MON = { accounts: { root: false, linuxLogin: ['monitor'], loginSelf: true, extra: [] }, splitShared: false };   // 나누지 않는 회차 — 공통 계정의 비밀번호가 하나로 남는다
function account(o = {}) { accN += 1; const r = KS.saveAccount({ name: `공통${accN}`, kind: 'os', corp: 'vc1', os: 'linux', username: 'monitor', ...PWS, features: ['bm-usage', 'bm-storage'], ...o }, { by: 'alice' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; }
/** 공통 계정으로 붙는 물리 서버 하나 — 회차가 붙는 가짜 서버와 저장 전 로그인을 받는 서버가 같은 비밀번호를 쓴다. */
function member(acc, host, port = 22, o = {}) {
  const r = Reg.saveBmServer({ name: `m-${host}`, host, port, os: 'linux', username: 'root', password: '', mounts: ['/'], vcenterId: 'vc1', enabled: true, ...o }); assert.equal(r.ok, true, JSON.stringify(r)); const s = rawBm(r.server.id);
  if (acc) assert.equal(Reg.setBmServerCredRef(s.id, acc, { expectAddr: addrKey(s.host, s.port, s.username) }).ok, true); B.servers.set(host, { acc: { monitor: OLD }, log: [], probe: { uid: 0, escalation: 'root' } }); return `bm:${s.id}`;
}
const rawBm = (id) => Reg.listBmServersRaw().find((s) => s.id === id); const real = (acc, ds = D) => ds.map((d) => member(acc, d.host, d.port)); const pwOf = (acc) => KS.accountById(acc).password; const seen = () => D.map((d) => d.seen);
async function bmFresh() { await fresh(); vms([]); for (const d of D) Object.assign(d, { how: '', seen: 0 }); }
const memo = (id, key) => db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', id, key).detail; const noteOf = async (id) => (await opRow(id)).note || ''; const KEEPS = '저장 계정 갱신 안 함(bmstor — 공통 계정으로 접속하는 서버 — 공통 계정의 저장 값은 바꾸지 않았습니다)'; const SAVED = '저장 계정 갱신(bmstor)';
const TODO = '까닭을 고친 뒤 공통 계정 다시 판정을 누르세요'; const BY_HAND = '까닭을 고친 뒤 그 공통 계정에 새 비밀번호를 직접 넣으세요'; const FAR = '확인할 서버에 접속하지 못함'; const none = (text, words) => { for (const w of words) assert.equal(text.includes(w), false, `새어 나감 — ${text}`); };

test('③ 닫는 순간 확인할 첫 서버가 꺼져 있다 — 이 값으로 검증된 다른 서버로 이어서 확인해 공통 계정을 갱신한다 · 갱신한 뒤에는 서버마다의 메모가 ‘바꾸지 않았습니다’ 로 남지 않는다 · 회차에는 아무것도 남기지 않는다', async () => {
  await bmFresh(); const acc = account(); const keys = real(acc, D.slice(0, 3)); const id = await single('꺼진 첫 서버', keys, MON); for (const k of keys) assert.equal(memo(id, k), KEEPS, '전제');
  D[0].how = 'down'; const r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, r.sharedSync.note], [{ updated: 1, stale: 0, failed: 0 }, [], '공통 계정 — 갱신 1 · 건너뜀 0']); assert.equal(pwOf(acc), NEW); assert.deepEqual(seen(), [0, 1, 0, 0], '다음 서버 한 대에만 물었다');
  for (const k of keys) assert.equal(memo(id, k), SAVED); assert.equal(await noteOf(id), '');
  // 고칠 메모가 있을 때만 회차의 갱신 시각을 올린다(보고 있던 화면이 서버별 목록을 다시 읽는 신호다) · 다른 작전의 회차에 적힌 것은 그 회차의 사실이라 그대로 둔다
  const mark = () => db.run('UPDATE ops SET updated_at = 1 WHERE id = ?', id); const at = async () => (await opRow(id)).updated_at > 1; mark(); await CS.syncSharedForOp(id); assert.equal(await at(), false);
  const other = await single('다른 작전', [member('', '10.8.1.8', 22, { username: 'monitor', password: OLD })], MON); const row = { ...db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', id, keys[0]), op_id: other, detail: KEEPS }; const cols = Object.keys(row); db.run(`INSERT INTO op_targets (${cols}) VALUES (${cols.map(() => '?')})`, ...Object.values(row));
  db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', KEEPS, id, keys[0]); await CS.syncSharedForOp(id); assert.deepEqual([memo(id, keys[0]), memo(other, keys[0]), await at()], [SAVED, KEEPS, true]);
});

test('③ 확인할 서버에 모두 닿지 못했다 — 닫기의 답 · 감사가 까닭과 할 일을 말하고, 회차 메모에 남아 새로 연 화면에도 보인다 · 다시 판정이 성공하면 그 작전의 회차 전부에서 거둔다 · 다시 판정의 답 · 감사는 수를 한 번만 말한다', async () => {
  await bmFresh(); const acc = account(); const keys = real(acc, D.slice(0, 3)); const one = await single('모두 꺼짐', keys.slice(0, 2), MON); const two = await single('모두 꺼짐', keys.slice(2), MON); const quiet = await single('모두 꺼짐', [member('', '10.8.1.6', 22, { username: 'monitor', password: OLD })], MON); await closeOp(quiet); for (const d of D) d.how = 'down'; db.run("UPDATE ops SET note = '앞선 메모' WHERE id = ?", two);
  const SAY = `공통 계정 — 갱신 0 · 건너뜀 0 · 실패 1 · 공통 계정을 갱신하지 못한 까닭: ${FAR} — ${TODO}`; const LEFT = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${FAR}) — ${TODO}`;
  for (const [id, note] of [[one, LEFT], [two, `앞선 메모 · ${LEFT}`]]) {
    const r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, r.sharedSync.note], [{ updated: 0, stale: 1, failed: 1 }, SAY]); assert.match(audit(), new RegExp(`${FAR} — ${TODO}$`));
    const v = await O.opView(id); assert.equal(v.note, note); assert.equal((await O.listOps()).find((o) => o.id === id).note, note); none(JSON.stringify([r, audit(), v.note]), [NEW, OLD, 'monitor', '공통1', '127.0.8', 'm-']);
  }
  assert.equal(pwOf(acc), OLD); for (const k of keys.slice(0, 2)) assert.equal(memo(one, k), KEEPS, '갱신하지 않았으면 메모도 그대로 참이다');
  let r = await rejudge('모두 꺼짐'); assert.deepEqual([r.updated, r.skipped, r.failed, r.note, r.reasons], [0, 0, 1, SAY, { 'account-unreached': 1 }]); assert.equal(await noteOf(one), LEFT, '아직 고쳐지지 않았다'); assert.deepEqual([await noteOf(quiet), db.get('SELECT shared_left FROM ops WHERE id = ?', quiet).shared_left], ['', null], '못한 것이 없는 회차에는 적지 않는다');
  // 뒤에 다른 메모가 이어져도 우리 조각만 거둔다 · 다른 작전의 회차는 그대로 둔다
  const other = await single('다른 작전', [member('', '10.8.1.7', 22, { username: 'monitor', password: OLD })], MON); db.run('UPDATE ops SET note = ? WHERE id = ?', LEFT, other); db.run("UPDATE ops SET note = note || ' · 뒤 메모' WHERE id = ?", one);
  for (const d of D) d.how = ''; r = await rejudge('모두 꺼짐'); assert.deepEqual([r.updated, r.skipped, r.failed, r.note], [1, 0, 0, '공통 계정 — 갱신 1 · 건너뜀 0']); assert.equal(audit(), '공통 계정 — 갱신 1 · 건너뜀 0'); assert.equal(pwOf(acc), NEW);
  assert.deepEqual([await noteOf(one), await noteOf(two), await noteOf(other)], ['뒤 메모', '앞선 메모', LEFT]); for (const [id, k] of [[one, keys[0]], [one, keys[1]], [two, keys[2]]]) assert.equal(memo(id, k), SAVED);
  // 그 사이 아직 바꾸지 않은 서버가 그 계정을 쓰게 됐으면 다시 판정은 건너뛴다 — 고쳐진 것이 없으니 메모도 남는다(몇 번을 눌러도 건너뛰므로 할 일은 직접 넣는 것이다). 그 계정이 없어지면 남길 일도 없다
  await bmFresh(); const acc2 = account(); const k2 = real(acc2, D.slice(0, 1)); const op = await single('건너뜀', k2, MON); D[0].how = 'down'; await closeOp(op); assert.equal(await noteOf(op), LEFT); D[0].how = ''; const late = member(acc2, '10.8.1.9');
  r = await rejudge('건너뜀'); assert.deepEqual([r.updated, r.skipped, r.failed, pwOf(acc2), await noteOf(op)], [0, 1, 0, OLD, LEFT.replace(TODO, BY_HAND)]); for (const k of [late, ...k2]) Reg.removeBmServer(k.slice(3)); r = await rejudge('건너뜀'); assert.deepEqual([r.updated, r.skipped, r.failed, await noteOf(op)], [0, 0, 0, '']);
  // 볼 것이 없는 작전 — 문장이 없으면 수만 말한다
  await bmFresh(); const lone = await single('볼 것 없음', [member('', '10.8.1.1', 22, { username: 'monitor', password: OLD })], MON); await closeOp(lone); r = await rejudge('볼 것 없음'); assert.deepEqual([r.updated, r.skipped, r.failed, r.note], [0, 0, 0, undefined]); assert.equal(audit(), '갱신 0 · 건너뜀 0 · 실패 0');
  // 거절도 글로만 남긴다(코드를 앞에 적지 않는다)
  await rejudge('없는 작전', 404); assert.equal(audit(), '그 이름의 작전(회차)이 없습니다'); db.run("UPDATE ops SET status = 'idle' WHERE id = ?", lone); await rejudge('볼 것 없음', 409); assert.match(audit(), /^이 작전에 닫히지 않은 회차가 있습니다 — /);
});

test('③ 서버가 새 비밀번호를 거부했거나 보낸 뒤 답이 없으면 다른 서버에 더 보내지 않는다(계정 잠금) — 비밀번호를 받은 서버는 한 대뿐이고 까닭을 말한다(실제 로그인으로)', async () => {
  for (const [how, code, why] of [['reject', 'account-rejected', '확인한 서버가 새 비밀번호를 거부함'], ['drop', 'account-no-answer', '새 비밀번호를 보낸 뒤 서버의 답을 받지 못함']]) {
    await bmFresh(); const acc = account(); const id = await single(`답 ${how}`, real(acc), MON); for (const d of D.slice(1)) d.how = how; D[0].how = 'down'; const r = await closeOp(id);
    assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, seen()], [{ updated: 0, stale: 1, failed: 1 }, [code], [0, 1, 0, 0]], how); assert.ok(r.sharedSync.note.endsWith(`공통 계정을 갱신하지 못한 까닭: ${why} — ${TODO}`), r.sharedSync.note); assert.equal(await noteOf(id), `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${why}) — ${TODO}`); assert.equal(pwOf(acc), OLD);
  }
  assert.deepEqual([{ kind: 'connect', loggedIn: true }, { kind: 'connect', passwordSent: true }, { kind: 'connect' }].map((r) => failedLogin('s', r)), [{ server: 's', ok: false, kind: 'connect', loggedIn: true }, { server: 's', ok: false, kind: 'connect', passwordSent: true }, { server: 's', ok: false, kind: 'connect' }], '키볼트의 구분 전체 계정도 같은 표지로 답한다');
});

test('③ 이어서 확인하는 것은 많아야 세 대 · 같은 계정을 쓰고 계정과 OS 가 같은 서버만 · 비밀번호를 보내지 않았거나 서버가 받아들인 것이 확실할 때만 — 거부 · 답 없음 · 행방을 모르는 답 · 던짐 · 저장의 거절에는 한 번으로 끝낸다', async () => {
  await bmFresh(); const acc = account({ os: '' }); const keys = [1, 2, 3, 4, 5].map((n) => member(acc, `10.8.2.${n}`, 22, n === 1 ? { os: '' } : {})); const id = await single('세 대', keys, MON); const far = { ok: false, code: 'verify-failed', verified: { server: 'x', ok: false, kind: 'connect', pwState: 'unsent' } };
  const ask = async (...answers) => { const tried = []; const r = await CS.syncSharedForOp(id, { by: 'alice', _deps: { saveAccountChecked: async ({ input, verifyServerId, by }) => { assert.deepEqual([input, by], [{ id: acc, password: NEW }, 'alice']); tried.push(`bm:${verifyServerId}`); const a = answers[Math.min(tried.length, answers.length) - 1]; if (a === 'throw') throw new Error('EIO'); return typeof a === 'function' ? a() : a; } } }); assert.equal(new Set(tried).size, tried.length, '같은 서버에 두 번 묻지 않는다'); for (const k of tried) assert.ok(keys.includes(k)); return [tried.length, r.accounts, r.errors]; };
  const bad = (code) => [{ updated: 0, stale: 1, failed: 1 }, [code]]; const v = (o) => ({ ...far, verified: { ...far.verified, ...o } });
  assert.deepEqual(await ask(far), [3, ...bad('account-unreached')]); const no = v({ kind: 'auth-rejected', pwState: 'rejected' }); assert.deepEqual(await ask(far, far, { ok: true }), [3, { updated: 1, stale: 0, failed: 0 }, []]);
  // 멈추는 답 — 그 까닭만 말한다(앞 서버에 닿지 못한 것은 까닭이 아니다). 행방이 실리지 않은 답은 보낸 것으로 본다
  assert.deepEqual(await ask(far, no, { ok: true }), [2, ...bad('account-rejected')]); const old = (o) => ({ ...far, verified: { server: 'x', ok: false, ...o } });
  for (const [a, code] of [[no, 'account-rejected'], [v({ passwordSent: true, pwState: 'sent' }), 'account-no-answer'], [v({ kind: 'auth-rejected', pwState: 'sent', moreAuth: true }), 'account-more-auth'], [v({ kind: 'auth-rejected', pwState: 'sent', asksAgain: true }), 'account-asks-again'], [old({ kind: 'auth-rejected' }), 'account-rejected'], [old({ kind: 'connect' }), 'account-unchecked'], [old({ kind: 'connect', loggedIn: true }), 'account-unchecked'], [{ ok: false, code: 'verify-failed' }, 'account-unchecked'],
    [{ ok: false, code: 'need-verify' }, 'account-not-saved'], [{ ...far, code: 'busy' }, 'account-not-saved'], [{ ok: false }, 'account-not-saved'], [null, 'account-not-saved'], ['throw', 'account-not-saved'],
    // 로그인은 통했는데 포탈이 저장을 거절했다 — 고칠 자리가 갈리는 까닭은 따로 말한다(SSH 키 저장소 · 키볼트의 코드)
    [{ ok: false, code: 'passwords-need-encryption' }, 'account-plain'], ...['write-failed', 'keyvault-write-failed'].map((c) => [{ ok: false, code: c }, 'account-write-failed']), ...['registry-unreadable', 'state-unreadable', 'dc-unreadable', 'keyvault-unreadable', 'kv-unreadable'].map((c) => [{ ok: false, code: c }, 'account-unread'])]) assert.deepEqual(await ask(a, { ok: true }), [1, ...bad(code)], JSON.stringify(a));
  // 이어서 보는 답 — 끝까지 보고도 못 하면 본 서버마다의 까닭을 말한다(같은 까닭은 한 번)
  for (const [a, code] of [[v({ kind: 'no-password-login' }), 'account-no-password'], [v({ kind: 'auth-rejected', pwState: 'accepted', moreAuth: true }), 'account-more-auth'], [v({ moreAuth: true }), 'account-more-auth'], [v({ asksAgain: true }), 'account-asks-again'], [v({ loggedIn: true, pwState: 'accepted' }), 'account-unchecked'], [v({ kind: 'hostkey' }), 'account-untrusted'], [v({ kind: 'tls' }), 'account-untrusted'], [v({ kind: 'corp-stopped' }), 'account-unchecked'], [v({ kind: 'pw-unasked' }), 'account-unchecked'],
    [v({ kind: 'auth-rejected' }), 'account-unchecked']]) {   // 묻지 않고 거부한 서버(잠긴 계정 · 접속 제한) — 보내지 않은 비밀번호를 ‘거부함’ 이라고 하지 않는다
    assert.deepEqual(await ask(a, { ok: true }), [2, { updated: 1, stale: 0, failed: 0 }, []], JSON.stringify(a)); assert.deepEqual(await ask(a), [3, ...bad(code)], JSON.stringify(a)); assert.deepEqual(await ask(a, far), [3, { updated: 0, stale: 1, failed: 1 }, [code, 'account-unreached']], JSON.stringify(a));
  }
  // 이어서 보는 시간의 상한 — 1분을 넘겼으면 다음 서버로 가지 않는다(닫기 요청이 기다린다)
  const now = Date.now; let jump = 0; try { Date.now = () => now() + jump; assert.equal((await ask(() => { jump += 61_000; return far; }))[0], 1); assert.equal((await ask(() => { jump += 25_000; return far; }))[0], 3); } finally { Date.now = now; }
  // 확인하는 사이 사람이 그 계정을 고쳤으면 더 묻지 않고 건너뛴다 · 그 사이 새 값이 이미 들어갔으면 갱신된 것이다
  const put = (password) => assert.equal(KS.saveAccount({ ...KS.accountById(acc), password }, { by: 'own' }).ok, true); assert.deepEqual(await ask(() => { put(HUMAN); return far; }), [1, { updated: 0, stale: 1, failed: 0 }, []]); put(OLD); assert.deepEqual(await ask(far, far, () => { put(NEW); return far; }), [3, { updated: 1, stale: 0, failed: 0 }, []]);
  // 다시 판정이 확인하는 사이 그 작전의 회차가 돌기 시작했으면 더 묻지 않고, 회차의 메모도 거두지 않는다
  await R.closeOp(id); put(OLD); await ask(far); const left = await noteOf(id); assert.match(left, /^회차를 닫을 때 공통 계정 1개를/); let n = 0;
  try { const r = await CS.rejudgeShared('세 대', { _deps: { saveAccountChecked: async () => { n += 1; IF.noteRunStart(id, 'verify'); return far; } } }); assert.deepEqual([n, r.updated, r.skipped, r.failed, r.reasons, await noteOf(id)], [1, 0, 1, 0, { running: 1 }, left]); } finally { IF.noteRunEnd(id); }
  // 다시 판정이 도는 사이에 닫힌 같은 작전의 회차가 남긴 메모는 거두지 않는다 — 그 회차의 일은 이번에 보지 않았다
  const row = { ...db.get('SELECT * FROM ops WHERE id = ?', id), id: 'late' }; await CS.rejudgeShared('세 대', { _deps: { saveAccountChecked: async () => { db.run(`INSERT INTO ops (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`, ...Object.values(row)); return { ok: true }; } } }); assert.deepEqual([await noteOf(id), await noteOf('late')], ['', left]);
  // 계정과 OS 가 다른 서버에는 묻지 않는다
  await bmFresh(); const lin = account(); const own = member(lin, '10.8.3.1'); member(lin, '10.8.3.2'); const op2 = await single('OS', [own, `bm:${Reg.listBmServersRaw().find((s) => s.host === '10.8.3.2').id}`], MON); const tried = []; const listed = Reg.listBmServersRaw; const os = new Map([['10.8.3.1', 'windows'], ['10.8.3.2', '']]);   // OS 를 적지 않은 서버에는 묻는다
  await CS.syncSharedForOp(op2, { _deps: { bmstor: { ...Reg, listBmServersRaw: () => listed().map((s) => ({ ...s, os: os.get(s.host) ?? s.os })) }, saveAccountChecked: async (p) => { tried.push(rawBm(p.verifyServerId)?.host); return far; } } }); assert.deepEqual(tried, ['10.8.3.2']);
});

test('③ 공통 계정이 둘이고 하나만 갱신됐다 — 갱신된 계정을 쓰는 서버의 메모만 고치고, 회차에는 못한 수만 남긴다 · 계층 지정으로 물려받는 서버의 메모도 고친다 · 나머지도 다시 판정이 갱신하면 거둔다', async () => {
  await bmFresh(); const a = account(); const b = account({ corp: 'vc1' }); const ka = [D[0], D[1]].map((d) => member(a, d.host, d.port)); const kb = [D[2]].map((d) => member(b, d.host, d.port)); const heir = member('', D[3].host, D[3].port); { const s = rawBm(heir.slice(3)); assert.equal(STA.setAssign('vc1', 'linux', { account: a, auth: '' }, { by: 'alice' }).ok, true); assert.equal(Reg.setBmServersInherit([{ id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: Reg.inheritKeyOf(s) }], { by: 'alice' }).done.length, 1); }
  try {
    const id = await single('둘 중 하나', [...ka, ...kb, heir], MON); const INHERIT = '저장 계정 갱신 안 함(bmstor — 계층 지정 계정을 물려받는 서버 — 물려받는 계정의 저장 값은 바꾸지 않았습니다)'; assert.deepEqual([...ka, ...kb, heir].map((k) => memo(id, k)), [KEEPS, KEEPS, KEEPS, INHERIT], '전제'); db.run('UPDATE op_targets SET detail = ? WHERE op_id = ? AND key = ?', `앞말 · ${KEEPS} · 뒷말`, id, ka[1]);
    D[2].how = 'down'; const r = await closeOp(id); assert.deepEqual(r.sharedSync.accounts, { updated: 1, stale: 1, failed: 1 }); assert.deepEqual([pwOf(a), pwOf(b)], [NEW, OLD]); assert.deepEqual([...ka, ...kb, heir].map((k) => memo(id, k)), [SAVED, `앞말 · ${SAVED} · 뒷말`, KEEPS, SAVED]); assert.match(await noteOf(id), /^회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다\(/);
    D[2].how = ''; const j = await rejudge('둘 중 하나'); assert.deepEqual([j.updated, j.failed, j.note], [1, 0, '공통 계정 — 갱신 1 · 이미 같음 1 · 건너뜀 0'], '이미 새 값이던 계정은 갱신한 수에 넣지 않는다'); assert.equal(pwOf(b), NEW); assert.equal(memo(id, kb[0]), SAVED); assert.equal(await noteOf(id), '');
  } finally { STA.setAssign('vc1', 'linux', null, { by: 'alice' }); }   // 지정을 비운다 — 남으면 뒤 시험의 물려받는 서버가 이 계정으로 붙는다
});

test('③ 비밀번호 로그인을 받지 않는 서버(키만 받음)에는 비밀번호가 나가지 않았다 — ‘거부함’ 이라 하지 않고 다음 서버로 이어서 확인한다 · 맞는 비밀번호를 받고 다른 인증을 더 요구한 서버 · 로그인은 됐고 확인 명령만 거절한 서버도 같다 · 거부한 서버에서는 멈춘다(실제 로그인으로)', async () => {
  const run = async (name, hows, more = () => {}) => { await bmFresh(); const acc = account(); const keys = real(acc); const id = await single(name, keys, MON); hows.forEach((how, i) => { D[i].how = how; }); await more(keys); const r = await closeOp(id); return { acc, id, keys, say: [r.sharedSync.accounts, r.sharedSync.errors, seen(), pwOf(acc) === NEW], note: r.sharedSync.note }; };
  const DONE1 = { updated: 1, stale: 0, failed: 0 }; const FAIL1 = { updated: 0, stale: 1, failed: 1 };
  for (const [how, took] of [['keyonly', 0], ['more', 1], ['mute', 1]]) { const x = await run(`이어서 ${how}`, [how]); assert.deepEqual(x.say, [DONE1, [], [took, 1, 0, 0], true], how); assert.equal(await noteOf(x.id), ''); }
  // 볼 서버가 모두 그렇다 — 까닭은 사실대로이고, 넷째 서버에는 묻지 않는다. 서버마다 까닭이 다르면 모두 말한다
  for (const [hows, took, codes, why] of [[['keyonly', 'keyonly', 'keyonly'], [0, 0, 0, 0], ['account-no-password'], '확인할 서버가 비밀번호 로그인을 받지 않음'], [['more', 'more', 'more'], [1, 1, 1, 0], ['account-more-auth'], '확인한 서버가 2단계 인증을 요구함'], [['mute', 'down', 'keyonly'], [1, 0, 0, 0], ['account-unchecked', 'account-unreached', 'account-no-password'], `${FAR}, 확인할 서버가 비밀번호 로그인을 받지 않음, 서버에서 새 비밀번호를 확인하지 못함`],
    [['keyonly', 'reject'], [0, 1, 0, 0], ['account-rejected'], '확인한 서버가 새 비밀번호를 거부함'], [['more', 'drop'], [1, 1, 0, 0], ['account-no-answer'], '새 비밀번호를 보낸 뒤 서버의 답을 받지 못함']]) {
    const x = await run(`모두 ${hows}`, hows); assert.deepEqual(x.say, [FAIL1, codes, took, false], String(hows)); assert.equal(await noteOf(x.id), `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${why}) — ${TODO}`); assert.ok(x.note.endsWith(`까닭: ${why} — ${TODO}`));
    for (const d of D) d.how = ''; const j = await rejudge(`모두 ${hows}`); assert.deepEqual([j.updated, pwOf(x.acc), await noteOf(x.id)], [1, NEW, ''], '고친 뒤에는 다시 판정이 갱신하고 거둔다');
  }
  // 키를 고정한 서버는 공통 비밀번호를 평소에 쓰지 않는다 — 다른 서버로 먼저 확인한다(화면의 저장과 같은 차례). 그 서버뿐이면 그 서버로 본다
  const k = KS.addKey({ name: '전용키', privateKey: (await import('./_sshKeyFixtures.js')).ed25519Key().pem }, { by: 'alice' }); assert.equal(k.ok, true, JSON.stringify(k));
  const pin = (n) => (keys) => { for (const key of keys.slice(0, n)) { const s = rawBm(key.slice(3)); const r = Reg.setBmServerKeyRef(s.id, k.key.id, { expectAddr: addrKey(s.host, s.port, s.username) }); assert.equal(r.ok, true, JSON.stringify(r)); } };
  assert.deepEqual((await run('키 고정', ['reject'], pin(1))).say, [DONE1, [], [0, 1, 0, 0], true]); assert.deepEqual((await run('키 고정 모두', ['reject'], pin(4))).say, [FAIL1, ['account-rejected'], [1, 0, 0, 0], false]);
});

test('③ 구분 전체 계정(키볼트)도 같은 규칙이다 — 비밀번호 로그인을 받지 않는 서버에서 멈추지 않고, 거부한 서버에서는 멈춘다(실제 로그인으로)', async () => {
  const A = await import('../src/keyvault/accounts.js'); const DC = await import('../src/datacenter/store.js'); assert.equal(DC.addDatacenter({ id: 'dca', name: 'DCA' }).ok, true); assert.equal(DC.setVcenterDatacenter('vc1', 'dca').ok, true);
  try {
    for (const [how, want] of [['keyonly', [{ updated: 1, stale: 0, failed: 0 }, [], [0, 1, 0, 0], NEW]], ['more', [{ updated: 1, stale: 0, failed: 0 }, [], [1, 1, 0, 0], NEW]], ['reject', [{ updated: 0, stale: 1, failed: 1 }, ['account-rejected'], [1, 0, 0, 0], OLD]]]) {
      await bmFresh(); for (const a of A.listAccts()) A.dropAcct(a.id, { by: 'own' });
      const a = A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'monitor', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: OLD }, { by: 'own', pwChanged: true }); assert.equal(a.ok, true, JSON.stringify(a));
      const keys = real(''); for (const key of keys) { const s = rawBm(key.slice(3)); assert.equal(Reg.setBmServersInherit([{ id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: Reg.inheritKeyOf(s), dc: 'dca' }], { by: 'own' }).done.length, 1); }
      const id = await single(`구분 전체 ${how}`, keys, MON); D[0].how = how; const r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, seen(), A.acctById(a.account.id).password], want, how); none(JSON.stringify([r, await noteOf(id)]), [a.account.id, 'monitor', NEW, OLD]);
    }
  } finally { for (const a of A.listAccts()) A.dropAcct(a.id, { by: 'own' }); }
});

test('③ 회차의 메모는 갱신하지 못한 그 계정이 새 값이 됐을 때만 거둔다(6E-3) — 다른 계정이 이미 새 값이라는 것으로는 거두지 않는다 · 이미 새 값인 계정은 ‘이미 같음’ 이다 · 못 한 계정이 지워졌거나 이 작전에서 바꾼 서버가 쓰지 않게 됐으면 거둔다 · 답 · 화면에는 계정 번호가 없다', async () => {
  const leftOf = (id) => db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left; const SAME = '공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 1'; const N1 = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${FAR}) — ${TODO}`;
  /** 공통 계정 둘 — a 는 확인할 서버 둘이 모두 꺼져 갱신하지 못했고 b 는 갱신했다. */
  const two = async (name) => {
    await bmFresh(); const a = account(); const b = account(); const ka = [D[0], D[1]].map((d) => member(a, d.host, d.port)); const kb = [member(b, D[2].host, D[2].port)]; const id = await single(name, [...ka, ...kb], MON); D[0].how = D[1].how = 'down';
    const r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, await noteOf(id), leftOf(id), pwOf(a), pwOf(b)], [{ updated: 1, stale: 1, failed: 1 }, N1, JSON.stringify([a]), OLD, NEW]); none(JSON.stringify([r, await O.opView(id), (await O.listOps()).find((o) => o.id === id)]), [a, b, 'shared_left', 'sharedLeft']); return { a, b, ka, kb, id, name };
  };
  const again = async (x, want, note) => { const j = await rejudge(x.name); assert.deepEqual([j.updated, j.skipped, j.failed, j.note], want, x.name); none(JSON.stringify(j), [x.a, x.b]); assert.equal(await noteOf(x.id), note, x.name); return j; };
  // 그 사이 아직 바꾸지 않은 서버가 a 를 쓰게 됐다 · 재검증에서 a 의 서버 하나가 새 비밀번호를 거부했다 → 다시 판정은 a 를 건너뛴다. a 는 옛 값이다
  let x = await two('새 서버가 붙음'); D[0].how = D[1].how = ''; const late = member(x.a, '10.8.1.9'); await again(x, [0, 1, 0, SAME], N1.replace(TODO, BY_HAND)); assert.equal(pwOf(x.a), OLD); Reg.removeBmServer(late.slice(3)); await again(x, [1, 0, 0, '공통 계정 — 갱신 1 · 이미 같음 1 · 건너뜀 0'], ''); assert.deepEqual([pwOf(x.a), leftOf(x.id)], [NEW, null]);
  await again(x, [0, 0, 0, '공통 계정 — 갱신 0 · 이미 같음 2 · 건너뜀 0'], '');
  x = await two('재검증이 거부됨'); D[0].how = D[1].how = ''; age(25 * HOUR); B.servers.get(D[0].host).acc.monitor = OLD; await B.verify(x.id, { by: 'alice', re: true }); assert.equal(st(x.id, x.ka[0])[0], 'check', '전제'); await again(x, [0, 1, 0, SAME], N1); assert.equal(pwOf(x.a), OLD);
  // 사람이 그 계정에 새 비밀번호를 직접 넣었다(확인할 서버는 여전히 꺼져 있다) · 계정을 지웠다 · 이 작전에서 바꾼 서버가 모두 다른 계정으로 옮겨 갔다 → 할 일이 없다
  x = await two('직접 넣음'); assert.equal(KS.saveAccount({ ...KS.accountById(x.a), password: NEW }, { by: 'own' }).ok, true); await again(x, [0, 0, 0, '공통 계정 — 갱신 0 · 이미 같음 2 · 건너뜀 0'], '');
  x = await two('계정을 지움'); db.run('UPDATE ops SET updated_at = 1 WHERE id = ?', x.id); for (const k of x.ka) Reg.removeBmServer(k.slice(3)); assert.equal((await import('../src/bmusage/onboard/refs.js')).deleteAccountIfUnused(x.a).ok, true); await again(x, [0, 0, 0, '공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 0'], ''); assert.ok((await opRow(x.id)).updated_at > 1, '거둔 것도 보고 있던 화면이 다시 읽게');
  // 못 한 계정이 둘이면 하나만 고쳐서는 거두지 않는다 — 남은 것은 나머지 하나이고, 그것까지 고치면 거둔다
  await bmFresh(); const a = account(); const b = account(); const keys = [member(a, D[0].host, D[0].port), member(b, D[1].host, D[1].port)]; const id = await single('못 한 계정 둘', keys, MON); D[0].how = D[1].how = 'down'; await closeOp(id); const N2 = N1.replace('1개', '2개'); assert.deepEqual([await noteOf(id), JSON.parse(leftOf(id)).sort()], [N2, [a, b].sort()]);
  const y = { a, b, id, name: '못 한 계정 둘' }; const SAY = `공통 계정을 갱신하지 못한 까닭: ${FAR} — ${TODO}`; D[0].how = ''; await again(y, [1, 0, 1, `공통 계정 — 갱신 1 · 건너뜀 0 · 실패 1 · ${SAY}`], N2); assert.equal(leftOf(id), JSON.stringify([b])); await again(y, [0, 0, 1, `공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 0 · 실패 1 · ${SAY}`], N2); D[1].how = ''; await again(y, [1, 0, 0, '공통 계정 — 갱신 1 · 이미 같음 1 · 건너뜀 0'], '');
  // 어느 계정인지 적지 않은 메모(이 칸이 없던 판 · 읽지 못하는 동안 닫음)는 이번에 가린 것으로 바꾼다 — 실패한 계정이 있으면 그 계정의 몫으로 남고, 없으면 거둔다
  x = await two('번호가 없는 메모'); for (const none0 of [null, '{', '["?"]']) { db.run('UPDATE ops SET shared_left = ? WHERE id = ?', none0, x.id); await again(x, [0, 0, 1, `공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 0 · 실패 1 · ${SAY}`], N1); assert.equal(leftOf(x.id), JSON.stringify([x.a]), String(none0)); }
  db.run('UPDATE ops SET shared_left = NULL WHERE id = ?', x.id); D[0].how = '';
  const busy = await CS.rejudgeShared(x.name, { _deps: { recordFinder: async (...a) => { IF.noteRunStart(x.id, 'verify'); return (await import('../src/pwrotate/targets.js')).recordFinder(...a); } } }); IF.noteRunEnd(x.id); assert.deepEqual([busy.errors, busy.accounts.failed, pwOf(x.a), await noteOf(x.id), leftOf(x.id)], [['running'], 0, OLD, N1, '["?"]'], '판정하는 사이 회차가 돌기 시작해 쓰지 않았다 — 가린 것이 없다');
  await again(x, [1, 0, 0, '공통 계정 — 갱신 1 · 이미 같음 1 · 건너뜀 0'], '');
});

test('③ 맞는 비밀번호를 받은 뒤 두 번째 단계를 ‘Password: ’ 로 묻는 서버(6E 반증 R1) — 같은 비밀번호로 한 번 더 답한 것은 틀린 2단계 답이라, 받아들인 것으로 세어 다른 서버로 이어 가지 않는다(계정 잠금 — 실제 로그인으로) · 비밀번호만 거듭 묻는 서버는 2단계 인증을 요구한 것이 아니다(R3)', async () => {
  for (const [how, code, why] of [['twice', 'account-more-auth', '확인한 서버가 2단계 인증을 요구함'], ['again', 'account-asks-again', '확인한 서버가 비밀번호를 여러 번 물어 맞는지 확인하지 못함']]) {
    await bmFresh(); const acc = account(); const id = await single(`한 번 더 ${how}`, real(acc), MON); for (const d of D) d.how = how; const r = await closeOp(id); const left = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${why}) — ${TODO}`;
    assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, seen(), pwOf(acc), await noteOf(id)], [{ updated: 0, stale: 1, failed: 1 }, [code], [2, 0, 0, 0], OLD, left], `${how} — 답은 첫 서버에서만 나갔다`);
    // 사람이 한 번 누를 때마다 한 대다 · 앞 서버가 꺼져 있으면 다음 서버 한 대
    D[0].how = 'down'; const j = await rejudge(`한 번 더 ${how}`); assert.deepEqual([j.updated, j.skipped, j.failed, j.reasons, seen(), await noteOf(id)], [0, 0, 1, { [code]: 1 }, [2, 2, 0, 0], left], how); for (const d of D) d.how = ''; const k = await rejudge(`한 번 더 ${how}`); assert.deepEqual([k.updated, pwOf(acc), await noteOf(id)], [1, NEW, '']);
  }
});

test('③ 어느 계정인지 모르는 메모(닫는 도중 꺼짐 · 번호 칸이 없던 판 · 읽지 못하는 동안 닫음) — 작전 밖의 서버도 그 계정을 써서 다시 판정이 건너뛰면 거둔다(7E-3 — 그냥 닫은 회차에는 건너뜀을 적지 않는데, 이 메모만 몇 번을 눌러도 남았다) · 건너뛴 것은 답이 말한다 · 그 서버를 떼면 갱신한다 · 볼 것이 없으면 거둔다', async () => {
  const leftOf = (id) => db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left; const put = (note, left) => (id) => { db.run('UPDATE ops SET note = ?, shared_left = ? WHERE id = ?', note, left, id); };
  const DOING = '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 이 글이 계속 보이면 공통 계정 다시 판정을 누르세요'; const N1 = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${FAR}) — ${TODO}`; const UNREAD = `회차를 닫을 때 공통 계정을 확인하지 못했습니다(서버 등록부나 계정 저장소를 읽지 못함) — ${TODO}`;
  for (const [what, note, act] of [['닫는 도중 꺼짐', DOING, put(DOING, '["?"]')], ['번호 칸이 없던 판', N1, put(N1, null)], ['읽지 못하는 동안 닫음', UNREAD, async (id) => { await CS.syncSharedForOp(id, { _deps: { bmstor: { ...Reg, registryLoadError: () => ({ code: 'EIO' }) } } }); }]]) {
    await bmFresh(); const name = `모르는 메모 ${what}`; const acc = account(); const other = account(); const keys = [...real(acc, D.slice(0, 2)), member(other, D[2].host, D[2].port)]; const id = await single(name, keys, MON); await R.closeOp(id); await act(id); assert.equal(await noteOf(id), note, '전제'); const late = member(acc, '10.8.1.9');
    // 다른 계정(other)은 갱신됐고 이 계정은 일부러 건너뛰었다 — 가린 것이라 메모는 거두고, 건너뛴 수는 답이 말한다. 한 번 더 눌러도 같다
    for (const [want, say] of [[[1, 1, 0], '공통 계정 — 갱신 1 · 건너뜀 1'], [[0, 1, 0], '공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 1']]) { const j = await rejudge(name); assert.deepEqual([[j.updated, j.skipped, j.failed], j.note, pwOf(acc), pwOf(other), await noteOf(id), leftOf(id)], [want, say, OLD, NEW, '', null], what); none(JSON.stringify(j), [acc, other]); }
    Reg.removeBmServer(late.slice(3)); const j = await rejudge(name); assert.deepEqual([j.updated, j.skipped, j.failed, pwOf(acc), await noteOf(id), leftOf(id)], [1, 0, 0, NEW, '', null], what);
    await act(id); assert.equal(await noteOf(id), note); for (const k of keys) Reg.removeBmServer(k.slice(3)); await rejudge(name); assert.deepEqual([await noteOf(id), leftOf(id)], ['', null], `${what} — 그 계정을 쓰는 서버가 없다`);
  }
});

test('③ 그냥 닫은 회차와 닫는 순간 꺼졌다가 다시 판정한 회차는 끝이 같다(7E-3) — 공통 계정이 없음 · 전부 바꿈 · 일부만 바꿈 · 그 뒤 나머지 서버를 등록에서 뺌 · 다른 계정으로 옮김 · 사람이 새 값을 넣음 · 회차마다 값이 다름: 메모도, 공통 계정의 값도', async () => {
  const leftOf = (id) => db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left; const self = (d) => member('', d.host, d.port, { username: 'monitor', password: OLD }); const VALUES = { '회차마다 값이 다름': 'Single#Other-2026y' };
  const cases = [['공통 계정이 없음', () => [[self(D[0])]], null, undefined], ['전부 바꿈', (a) => [real(a, D.slice(0, 2))], null, NEW], ['일부만 바꿈', (a) => [real(a, D.slice(0, 2)).slice(0, 1)], null, OLD],
    ['나머지를 등록에서 뺌', (a) => [real(a, D.slice(0, 2)).slice(0, 1)], (a, rest) => assert.equal(Reg.removeBmServer(rest.slice(3)).ok, true), NEW], ['나머지를 다른 계정으로 옮김', (a) => [real(a, D.slice(0, 2)).slice(0, 1)], (a, rest) => { const s = rawBm(rest.slice(3)); assert.equal(Reg.setBmServerCredRef(s.id, account(), { expectAddr: addrKey(s.host, s.port, s.username) }).ok, true); }, NEW],
    ['사람이 새 값을 넣음', (a) => [real(a, D.slice(0, 2))], (a) => assert.equal(KS.saveAccount({ ...KS.accountById(a), password: NEW }, { by: 'own' }).ok, true), NEW], ['회차마다 값이 다름', (a) => real(a, D.slice(0, 2)).map((k) => [k]), null, OLD]];
  for (const [what, mk, act, want] of cases) {
    const ends = []; const DOING = '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 이 글이 계속 보이면 공통 계정 다시 판정을 누르세요';
    for (const cut of [false, true]) {
      await bmFresh(); const name = `끝 ${what} ${cut}`; const acc = what === '공통 계정이 없음' ? '' : account(); const ids = []; for (const [i, keys] of mk(acc).entries()) ids.push(await single(name, keys, { ...MON, ...(i ? { value: VALUES[what] } : {}) }));
      for (const id of ids) { if (cut) await R.closeOp(id, { willSync: true }); else await closeOp(id); assert.deepEqual([await noteOf(id), leftOf(id)], cut ? [DOING, '["?"]'] : ['', null], `전제 — ${what}`); }
      if (act) act(acc, Reg.listBmServersRaw().map((s) => `bm:${s.id}`).find((k) => !db.get('SELECT 1 AS x FROM op_targets WHERE key = ?', k))); const twice = []; for (let i = 0; i < 2; i += 1) { const j = await rejudge(name); twice.push([j.failed, await Promise.all(ids.map(noteOf)), ids.map(leftOf)]); } ends.push([twice, acc ? pwOf(acc) : undefined]);
    }
    assert.deepEqual(ends[1], ends[0], what); assert.deepEqual(ends[0], [[0, 1].map(() => [0, ...[[''], [null]].map((x) => (what === '회차마다 값이 다름' ? [...x, ...x] : x))]), want], what);
  }
});

test('③ 어느 계정인지 모르는 메모 — 이 작전이 바꾼 서버가 지금은 믿을 수 없어(재검증이 거부됨 · 다른 회차가 바꾸는 중) 가리지 못했으면 거두지 않는다(6E 반증 R4 와 같다) · 회복된 뒤의 다시 판정이 갱신하고 거둔다 · 작전 밖의 서버도 쓰면 회복돼도 갱신하지 않으므로 거둔다', async () => {
  const leftOf = (id) => db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left; const DOING = '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 이 글이 계속 보이면 공통 계정 다시 판정을 누르세요';
  for (const n of [1, 2]) for (const out of [false, true]) for (const [how, on, off] of [
    ['거부', (k) => db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?, 'monitor', ?, NULL, 'auth-rejected')", k, Date.now()), () => db.run('DELETE FROM ledger_stale')],
    ['바꾸는 중', (k) => db.run("UPDATE ledger SET plan = cur WHERE key = ? AND account = 'monitor'", k), () => db.run('UPDATE ledger SET plan = NULL')]]) {
    await bmFresh(); const name = `모르는 채 의심 ${n} ${out} ${how}`; const acc = account(); const keys = real(acc, D.slice(0, 2)); if (out) member(acc, '10.8.1.9'); const id = await single(name, keys, MON); await R.closeOp(id, { willSync: true }); assert.equal(await noteOf(id), DOING, '전제');
    for (const k of keys.slice(0, n)) on(k); const j = await rejudge(name); assert.deepEqual([j.updated, j.skipped, j.failed, pwOf(acc), await noteOf(id), leftOf(id)], [0, 1, 0, OLD, ...(out ? ['', null] : [DOING, JSON.stringify([acc])])], name); assert.deepEqual(seen(), [0, 0, 0, 0], '묻지 않는다');
    off(); const q = await rejudge(name); assert.deepEqual([q.updated, q.skipped, q.failed, pwOf(acc), await noteOf(id), leftOf(id)], [...(out ? [0, 1, 0, OLD] : [1, 0, 0, NEW]), '', null], `${name} — 회복된 뒤`);
  }
});

test('③ 다시 판정이 쓰지 않는 계정만 남은 메모(8차 재현 — 사람이 새 값을 넣은 뒤에도, 화면에 단추가 없어도 ‘다시 판정을 누르세요’ 가 남았다) — 할 일을 직접 넣는 것으로 바꾸고, 이 작전이 바꾼 서버가 모두 저장된 값이면 거둔다 · 다시 판정이 고칠 계정이 함께 남았으면 글은 그대로다 · 서버마다 다른 값의 회차를 닫으면 앞서 닫은 회차의 메모도 바꾼다', async () => {
  const leftOf = (id) => db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left; const typed = (acc, password = NEW) => assert.equal(KS.saveAccount({ ...KS.accountById(acc), password }, { by: 'own' }).ok, true);
  const N1 = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${FAR}) — ${TODO}`; const H1 = N1.replace(TODO, BY_HAND); const DOING = '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 이 글이 계속 보이면 공통 계정 다시 판정을 누르세요'; const [SKIP, HELD] = ['공통 계정 — 갱신 0 · 건너뜀 1', '공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 0'];
  const again = async (name, id, acc, want) => { const j = await rejudge(name); assert.deepEqual([j.updated, j.skipped, j.failed, j.note, pwOf(acc), await noteOf(id), leftOf(id)], want, name); none(JSON.stringify(j), [acc, NEW, OLD]); assert.deepEqual(seen(), [0, 0, 0, 0], '묻지 않는다'); };
  /** 확인할 서버가 꺼진 채 닫은 회차 — 번호가 적힌 메모가 남는다. */
  const shut = async (name) => { await bmFresh(); const acc = account(); const id = await single(name, real(acc, D.slice(0, 2)), MON); for (const d of D) d.how = 'down'; await closeOp(id); assert.deepEqual([await noteOf(id), leftOf(id)], [N1, JSON.stringify([acc])], '전제'); for (const d of D) { d.how = ''; d.seen = 0; } return { acc, id }; };
  // 작전 밖의 서버가 붙었다 — 몇 번을 눌러도 건너뛴다. 아무 값이나 넣은 것은 새 값이 아니다
  let { acc, id } = await shut('밖의 서버'); member(acc, '10.8.1.9'); const kept = [H1, JSON.stringify([acc])]; for (let i = 0; i < 2; i += 1) await again('밖의 서버', id, acc, [0, 1, 0, SKIP, OLD, ...kept]);
  typed(acc, HUMAN); await again('밖의 서버', id, acc, [0, 1, 0, SKIP, HUMAN, ...kept]); typed(acc); await again('밖의 서버', id, acc, [0, 0, 0, HELD, NEW, '', null]);
  // 도중에 꺼진 회차 — 의심스러운 서버가 있는 동안에는 번호로 남아 누르라고 하고(회복되면 갱신한다), 회복된 뒤 작전 밖의 서버가 붙어 있으면 바꾼다. 의심스러운 채로 사람이 넣었어도 거둔다
  for (const early of [false, true]) {
    await bmFresh(); acc = account(); const keys = real(acc, D.slice(0, 2)); const name = `꺼짐 ${early}`; id = await single(name, keys, MON); await R.closeOp(id, { willSync: true }); db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?, 'monitor', ?, NULL, 'auth-rejected')", keys[0], Date.now()); await again(name, id, acc, [0, 1, 0, SKIP, OLD, DOING, JSON.stringify([acc])]);
    if (!early) { db.run('DELETE FROM ledger_stale'); member(acc, '10.8.1.9'); await again(name, id, acc, [0, 1, 0, SKIP, OLD, '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 그 공통 계정에 새 비밀번호를 직접 넣으세요', JSON.stringify([acc])]); } typed(acc); await again(name, id, acc, [0, 0, 0, HELD, NEW, '', null]); db.run('DELETE FROM ledger_stale');
  }
  // 못 한 계정 둘 — 하나는 확인할 서버가 아직 꺼져 있고(누르면 된다) 하나는 작전 밖의 서버가 붙었다: 고칠 수 있는 것이 남은 동안은 누르라고 한다
  await bmFresh(); const two = [account(), account()]; id = await single('둘 가운데 하나', two.map((a, i) => member(a, D[i].host, D[i].port)), MON); D[0].how = D[1].how = 'down'; await closeOp(id); const N2 = N1.replace('1개', '2개'); assert.equal(await noteOf(id), N2); member(two[1], '10.8.1.9'); await rejudge('둘 가운데 하나'); assert.deepEqual([await noteOf(id), JSON.parse(leftOf(id)).sort()], [N2, [...two].sort()]);
  D[0].how = ''; await rejudge('둘 가운데 하나'); assert.deepEqual([pwOf(two[0]), pwOf(two[1]), await noteOf(id), leftOf(id)], [NEW, OLD, N2.replace(TODO, BY_HAND), JSON.stringify([two[1]])]);
  // 한 작전의 두 회차가 그 계정의 서버를 서로 다른 값으로 바꿨다 — 다시 판정이 쓰지 않고, 어느 한쪽을 넣어도 다른 서버는 거부되므로 남는다
  ({ acc, id } = await shut('갈린 값')); const S2 = 'Second#Single-2026z'; const two2 = await single('갈린 값', [member(acc, D[2].host, D[2].port)], { ...MON, value: S2 }); await closeOp(two2); for (const out of [false, true]) { if (out) member(acc, '10.8.1.9'); for (const v of [OLD, NEW, S2]) { typed(acc, v); await again('갈린 값', id, acc, [0, 1, 0, SKIP, v, H1, JSON.stringify([acc])]); } }
  // 서버마다 다른 값의 회차가 섞이면 화면의 단추가 없어진다 — 그 회차를 닫을 때 앞서 닫은 회차의 메모를 바꾼다(번호를 모르면 확인부터). 시작하기 전에 취소한 회차 · 다른 작전 · 갱신을 끈 회차는 단추를 없애지 않는다
  const st0 = await import('../src/pwrotate/settings.js'); const each = async (campaign, { go = true, credSync = true } = {}) => {
    await st0.saveSettings({ ...st0.loadSettings(), credSync }); const x = (await O.createOp({ campaign, kind: 'os', method: 'random', candidates: C, pilotCount: 50, ...MON, scope: { keys: [member('', D[2].host, D[2].port, { username: 'monitor', password: OLD })] } }, { by: 'alice' })).id; await st0.saveSettings({ ...st0.loadSettings(), credSync: true });
    if (go) { await precheck(x); await R.makePlan(x, {}, { by: 'alice' }); await (await R.startWave(x, { by: 'alice', ackAttention: true })).done; await closeOp(x); } else await call('post /pwrotate/ops/:id/close', { params: { id: x }, body: { cancel: true } });
  };
  for (const [what, more, can] of [['취소함', (n) => each(n, { go: false }), true], ['다른 작전', () => each('딴 작전'), true], ['갱신을 끔', (n) => each(n, { credSync: false }), true], ['섞임', (n) => each(n), false]]) for (const cut of [false, true]) {
    const name = `단추 ${what} ${cut}`; ({ acc, id } = await shut(name)); if (cut) db.run("UPDATE ops SET note = ?, shared_left = '[\"?\"]' WHERE id = ?", DOING, id); const was = await noteOf(id); assert.equal((await O.opView(id)).sharedRejudge, true, '전제'); await more(name);
    assert.deepEqual([(await O.opView(id)).sharedRejudge, await noteOf(id)], [can, can ? was : cut ? '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 공통 계정에 새 비밀번호가 들어 있는지 직접 확인하세요' : H1], name); if (!can) { typed(acc); await rejudge(name); assert.deepEqual([await noteOf(id), leftOf(id)], ['', null], name); }
  }
  // 메모를 적지 못해도(디스크가 찼다) 공통 계정은 갱신한다
  await bmFresh(); acc = account(); id = await single('메모를 못 적음', real(acc, D.slice(0, 1)), MON); db.run("CREATE TRIGGER m3141 BEFORE UPDATE OF note ON ops WHEN NEW.note LIKE '%끝나지 않았습니다%' BEGIN SELECT RAISE(ABORT, 'disk full'); END");
  try { const r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, pwOf(acc)], [{ updated: 1, stale: 0, failed: 0 }, [], NEW]); } finally { db.run('DROP TRIGGER m3141'); }
});

test('③ 저장된 값을 열지 못하는 것(암호화 키가 바뀜)은 ‘할 일 없음’ 이 아니다(6E 반증 R4 — 다시 판정이 0 · 0 · 0 이라 답하고 메모를 거뒀다) — 공통 계정의 비밀번호 · 원장의 새 값 · 구분 전체 계정 · 실패로 세고 까닭을 말한다 · 열지 못한 계정을 새 값으로 덮지 않는다 · 다시 넣거나 열리면 갱신하고 거둔다', async (t) => {
  const F = path.join(B.tmp, 'ssh-keys.json'); const text = () => fs.readFileSync(F, 'utf8'); const put = (t) => { fs.writeFileSync(F, t); KS._resetKeyStoreForTest(); }; const broken = (x) => x.slice(0, -6) + (x.endsWith('AAAAAA') ? 'BBBBBB' : 'AAAAAA'); const stored = (acc) => JSON.parse(text()).accounts.find((a) => a.id === acc).password;
  const LOST = '암호화 키가 바뀌었거나 포탈 밖에서 바뀌어 공통 계정에 저장된 비밀번호를 열지 못함'; const SHUT = '암호화 키가 바뀌었거나 값이 손상돼 원장에 있는 새 비밀번호를 열지 못함'; const NOTE = (why) => `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${why}) — ${TODO}`; const FAIL1 = { updated: 0, stale: 1, failed: 1 };
  let before = ''; const heal = () => { if (before) put(before); before = ''; }; t.after(heal);   // 원래 키를 되돌렸다(도중에 실패해도 되돌린다 — 못 여는 값이 남으면 뒤 시험의 계정을 만들 수 없다)
  const seal = (acc) => { before = text(); const j = JSON.parse(before); const a = j.accounts.find((x) => x.id === acc); a.password = broken(a.password); put(JSON.stringify(j)); assert.deepEqual([KS.accountPasswordLost(acc), pwOf(acc)], [true, ''], '전제 — 열리지 않는 값은 ‘비밀번호 없음’ 과 같은 꼴로 온다'); return a.password; };
  const cur = (keys) => { const was = keys.map((k) => [k, db.get("SELECT cur FROM ledger WHERE key = ? AND account = 'monitor'", k).cur]); const set = (f) => { for (const [k, v] of was) db.run("UPDATE ledger SET cur = ? WHERE key = ? AND account = 'monitor'", f(v), k); }; set(broken); return () => set((v) => v); };
  /** 닫기와 다시 판정이 같은 까닭을 말하고 메모가 남는다 · 서버에는 아무것도 보내지 않는다. */
  const both = async (id, name, codes, why) => {
    const r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, seen(), await noteOf(id)], [FAIL1, codes, [0, 0, 0, 0], NOTE(why)], name); assert.ok(r.sharedSync.note.endsWith(`까닭: ${why} — ${TODO}`));
    const j = await rejudge(name); assert.deepEqual([j.updated, j.skipped, j.failed, j.reasons, seen(), await noteOf(id)], [0, 0, 1, Object.fromEntries(codes.map((c) => [c, 1])), [0, 0, 0, 0], NOTE(why)], name);
  };
  // 공통 계정의 비밀번호를 열지 못한다 — 무엇이 들어 있었는지 모르므로 덮지 않는다(원래 키를 되돌리면 살아난다)
  await bmFresh(); let acc = account(); let id = await single('계정을 못 연다', real(acc, D.slice(0, 2)), MON); const sealed = seal(acc); await both(id, '계정을 못 연다', ['account-lost'], LOST); assert.equal(stored(acc), sealed, '암호문이 그대로 있다');
  heal(); let j = await rejudge('계정을 못 연다'); assert.deepEqual([j.updated, pwOf(acc), await noteOf(id)], [1, NEW, '']);
  // 키를 정말 잃었다고 확정한 설치(SECRETS_KEY_LOST=true)에서 사람이 새 비밀번호를 다시 넣어도 거둔다
  await bmFresh(); acc = account(); id = await single('다시 넣음', real(acc, D.slice(0, 2)), MON); seal(acc); await both(id, '다시 넣음', ['account-lost'], LOST); process.env.SECRETS_KEY_LOST = 'true'; try { const w = KS.saveAccount({ id: acc, password: NEW }, { by: 'own' }); assert.equal(w.ok, true, JSON.stringify(w)); } finally { delete process.env.SECRETS_KEY_LOST; } before = ''; j = await rejudge('다시 넣음'); assert.deepEqual([j.updated, j.note, await noteOf(id)], [0, '공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 0', '']);
  // 원장의 새 값을 열지 못한다(하나라도) · 둘 다 — 까닭을 모두 말한다
  await bmFresh(); acc = account(); let keys = real(acc, D.slice(0, 2)); id = await single('원장을 못 연다', keys, MON); let back = cur(keys); await both(id, '원장을 못 연다', ['account-ledger-lost'], SHUT); back(); back = cur(keys.slice(1)); await rejudge('원장을 못 연다'); assert.equal(await noteOf(id), NOTE(SHUT), '한 대의 값만 못 열어도 같은 값인지 모른다'); back(); j = await rejudge('원장을 못 연다'); assert.deepEqual([j.updated, pwOf(acc), await noteOf(id)], [1, NEW, '']);
  await bmFresh(); acc = account(); keys = real(acc, D.slice(0, 2)); id = await single('둘 다 못 연다', keys, MON); back = cur(keys); seal(acc); await both(id, '둘 다 못 연다', ['account-ledger-lost', 'account-lost'], `${LOST}, ${SHUT}`); back(); heal();
  // 이 작전이 바꾼 서버가 쓰지 않는 계정이면 열지 못해도 말하지 않는다 · 아직 바꾸지 않은 서버도 쓰면 건너뜀이다(열려도 갱신하지 않는다)
  await bmFresh(); acc = account(); const idle = account(); member(idle, '10.8.1.9'); id = await single('무관한 계정', real(acc, D.slice(0, 1)), MON); seal(idle); { const q = await CS.syncSharedForOp(id, { _deps: { saveAccountChecked: async ({ input }) => ({ ok: input.id === acc }) } }); assert.deepEqual([q.accounts, q.errors, await noteOf(id)], [{ updated: 1, stale: 0, failed: 0 }, [], '']); } heal();   // 저장은 가짜 — 못 여는 값이 하나라도 있으면 저장소가 쓰기를 모두 거절한다
  await bmFresh(); acc = account(); id = await single('남은 서버와 못 연 계정', real(acc, D.slice(0, 1)), MON); member(acc, '10.8.1.9'); seal(acc); let r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, await noteOf(id)], [{ updated: 0, stale: 1, failed: 0 }, [], '']); heal();
  // 열어도 갱신하지 않을 계정이면 원장의 값을 못 여는 것도 말하지 않는다 — 아직 바꾸지 않은 서버도 쓴다 · 서버마다 다른 값이다 · 연 값끼리 이미 갈린다
  const SKIP = [{ updated: 0, stale: 1, failed: 0 }, [], [0, 0, 0, 0]]; const skip = async (x, why) => { const q = await close(x); assert.deepEqual([q.accounts, q.errors, seen()], SKIP, why); };
  await bmFresh(); acc = account(); keys = real(acc, D.slice(0, 3)); id = await single('못 여는 원장과 남은 서버', keys, MON); back = cur(keys); const extra = member(acc, '10.8.1.9');
  { const { get } = db; let opened = 0; db.get = (q, ...a) => { if (/^SELECT cur, .+ FROM ledger WHERE key = \? AND account = \?$/s.test(q)) opened += 1; return get.call(db, q, ...a); };
    try { await skip(id, '남은 서버'); assert.equal(opened, 0, '갱신하지 않을 것이 이미 정해졌으면 원장의 값을 하나도 열어 보지 않는다(쓰는 대상이 수천일 수 있다)'); Reg.removeBmServer(extra.slice(3)); r = await close(id); assert.equal(opened, 3, '전제 — 그 서버가 없으면 쓰는 서버마다 한 번 연다'); } finally { db.get = get; } }
  assert.deepEqual([r.accounts, r.errors], [FAIL1, ['account-ledger-lost']], '전제 — 그 서버가 없으면 못 연 것이다'); back();
  const sealedNow = db.get("SELECT cur FROM ledger WHERE key = ? AND account = 'monitor'", keys[0]).cur; const setCur = (key, v) => db.run("UPDATE ledger SET cur = ? WHERE key = ? AND account = 'monitor'", v, key);
  setCur(keys[0], broken(sealedNow)); setCur(keys[1], (await import('../src/pwrotate/vault.js')).sealAlways('Another#Value-9')); await skip(id, '연 값끼리 갈린다'); for (const x of keys) setCur(x, sealedNow);
  back = cur(keys); { const was = db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg; db.run('UPDATE ops SET cfg = ? WHERE id = ?', JSON.stringify({ ...JSON.parse(was), method: 'random' }), id); await skip(id, '서버마다 다른 값'); db.run('UPDATE ops SET cfg = ? WHERE id = ?', was, id); } back();
  // 훑은 뒤 값을 읽기 전에 그 줄이 비워졌다(그 사이 정리됨) — 못 연 것도, 바꾸지 않은 것도 아니다 · 다른 줄을 열지 못해도 같다(열어도 갱신하지 않는다)
  for (const [why, what] of [['비워진 줄', () => null], ['한 줄은 비워지고 다른 줄은 열지 못한다', (i) => (i ? broken(sealedNow) : null)]]) {
    const q = await CS.syncSharedForOp(id, { by: 'alice', _deps: { recordFinder: async (...a) => { keys.forEach((x, i) => setCur(x, what(i))); return (await import('../src/pwrotate/targets.js')).recordFinder(...a); } } }); assert.deepEqual([q.accounts, q.errors, seen()], SKIP, why); for (const x of keys) setCur(x, sealedNow);
  }
  r = await close(id); assert.deepEqual([r.accounts.updated, pwOf(acc)], [1, NEW]);
  // 비밀번호가 없는(키만 있는) 계정은 대상이 아니다 — 못 연 것과 가른다
  await bmFresh(); const k = KS.addKey({ name: '계정키', privateKey: (await import('./_sshKeyFixtures.js')).ed25519Key().pem }, { by: 'alice' }); assert.equal(k.ok, true, JSON.stringify(k)); acc = account({ password: '', keyRef: k.key.id }); id = await single('키 계정', real(acc, D.slice(0, 1)), MON); r = await closeOp(id); assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, await noteOf(id)], [{ updated: 0, stale: 0, failed: 0 }, [], '']);
});

test('③ 구분 전체 계정(키볼트)을 열지 못한다(6E 반증 R4 — 암호화 키가 바뀜 · 포탈 밖에서 다른 줄의 값으로 바뀜) — 계정 이름도 모르지만 이 작전에서 바꾼 서버가 쓰면 실패로 세고 까닭을 말한다 · 다시 넣으면 거둔다', async () => {
  const A = await import('../src/keyvault/accounts.js'); const KDB = await import('../src/keyvault/db.js'); const DC = await import('../src/datacenter/store.js'); DC.addDatacenter({ id: 'dcb', name: 'DCB' }); assert.equal(DC.setVcenterDatacenter('vc1', 'dcb').ok, true); const clean = () => { for (const a of A.listAccts()) A.dropAcct(a.id, { by: 'own' }); };
  for (const how of ['lost', 'tampered']) try {
    await bmFresh(); clean(); const input = { corp: 'dcb', kind: 'bm-linux', auth: 'password', username: 'monitor', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: OLD }; const a = A.putAcct(input, { by: 'own', pwChanged: true }); assert.equal(a.ok, true, JSON.stringify(a));
    const keys = real('', D.slice(0, 2)); for (const key of keys) { const s = rawBm(key.slice(3)); assert.equal(Reg.setBmServersInherit([{ id: s.id, expectAddr: addrKey(s.host, s.port, s.username), expectKey: Reg.inheritKeyOf(s), dc: 'dcb' }], { by: 'own' }).done.length, 1); } const id = await single(`구분 전체를 못 연다 ${how}`, keys, MON); const other = A.putAcct({ ...input, kind: 'bm-windows', username: 'Administrator', password: 'Other#Pass-1' }, { by: 'own', pwChanged: true }); assert.equal(other.ok, true, JSON.stringify(other));
    KDB._resetVaultDbForTest(); const d = openRawDb(KDB.FILE()); const sealedOf = (x) => d.prepare('SELECT sealed FROM kv_acct WHERE id = ?').get(x).sealed; d.prepare('UPDATE kv_acct SET sealed = ? WHERE id = ?').run(how === 'lost' ? `${sealedOf(a.account.id).slice(0, -6)}AAAAAA` : sealedOf(other.account.id), a.account.id); d.close(); A._resetKvAccountsForTest(); assert.deepEqual([KS.accountById(a.account.id).bad, KS.accountById(a.account.id).username], [how, ''], '전제 — 이름도 읽지 못한다');
    // 같은 작전의 앞 회차가 그 서버들의 다른 계정도 바꿨다(원장에서 먼저 나온다) — 이 회차가 바꾼 계정이 그 공통 계정일 수 있으므로 ‘할 일 없음’ 이 아니다
    const cols = db.all('PRAGMA table_info(ledger)').map((c) => c.name).filter((c) => c !== 'account').join(', '); for (const k of keys) db.run(`INSERT INTO ledger (account, ${cols}) SELECT 'aa-other', ${cols} FROM ledger WHERE key = ? AND account = 'monitor'`, k); db.run("UPDATE ledger SET rowid = rowid + 100000 WHERE account = 'monitor'");
    const r = await closeOp(id); const NOTE = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(암호화 키가 바뀌었거나 포탈 밖에서 바뀌어 공통 계정에 저장된 비밀번호를 열지 못함) — ${TODO}`; assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, seen(), await noteOf(id)], [{ updated: 0, stale: 1, failed: 1 }, ['account-lost'], [0, 0, 0, 0], NOTE]); none(JSON.stringify(r), [a.account.id, 'monitor', NEW, OLD]);
    let j = await rejudge(`구분 전체를 못 연다 ${how}`); assert.deepEqual([j.updated, j.skipped, j.failed, await noteOf(id)], [0, 0, 1, NOTE], how);
    const again = A.putAcct({ ...input, password: NEW }, { by: 'own', pwChanged: true }); assert.equal(again.ok, true, JSON.stringify(again)); j = await rejudge(`구분 전체를 못 연다 ${how}`); assert.deepEqual([j.updated, j.failed, j.note, await noteOf(id)], [0, 0, '공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 0', ''], how);
  } finally { clean(); }
});

test('③ 그 계정을 쓰는 서버가 모두 지금은 믿을 수 없다(재검증이 모두 거부됨 · 다른 회차가 바꾸는 중) — 다시 판정은 ‘할 일 없음’ 이 아니라 건너뜀이라 하고 메모를 남긴다(6E 반증 R4 — 도메인 컨트롤러가 잠깐 멈춘 동안 누르면 메모가 사라졌다) · 그 서버가 쓰지 않게 되면 거둔다', async () => {
  const N1 = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${FAR}) — ${TODO}`; const leftOf = (id) => db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left; const plan = (keys, v) => { for (const k of keys) db.run("UPDATE ledger SET plan = ? WHERE key = ? AND account = 'monitor'", v, k); };
  const cols = db.all('PRAGMA table_info(ledger)').map((c) => c.name).filter((c) => c !== 'account').join(', '); const more = (keys) => { for (const k of keys) db.run(`INSERT INTO ledger (account, ${cols}) SELECT 'zz-other', ${cols} FROM ledger WHERE key = ? AND account = 'monitor'`, k); }; const less = () => db.run("DELETE FROM ledger WHERE account = 'zz-other'");
  for (const n of [1, 2]) {
    await bmFresh(); const name = `모두 의심 ${n}`; const acc = account(); const keys = real(acc, D.slice(0, n)); const id = await single(name, keys, MON); for (const d of D) d.how = 'down'; await closeOp(id); assert.equal(await noteOf(id), N1); for (const d of D) d.how = '';
    age(25 * HOUR); for (const d of D.slice(0, n)) B.servers.get(d.host).acc.monitor = 'Refused#For-now1'; await B.verify(id, { by: 'alice', re: true }); assert.deepEqual(keys.map((k) => st(id, k)[0]), keys.map(() => 'check'), '전제 — 모두 거부됐다');
    let j = await rejudge(name); assert.deepEqual([j.updated, j.skipped, j.failed, j.note, pwOf(acc), await noteOf(id), leftOf(id)], [0, 1, 0, '공통 계정 — 갱신 0 · 건너뜀 1', OLD, N1, JSON.stringify([acc])], name); assert.deepEqual(seen(), [0, 0, 0, 0], '묻지 않는다');
    age(25 * HOUR); for (const d of D.slice(0, n)) B.servers.get(d.host).acc.monitor = NEW; await B.verify(id); assert.deepEqual(keys.map((k) => st(id, k)[0]), keys.map(() => 'changed'), '전제 — 서버가 회복됐고 사람이 다시 확인했다');
    // 다른 회차가 그 서버를 바꾸는 중이다(예정 값이 걸려 있다) — 한 서버의 계정이 여럿이어도 저마다 본다
    plan(keys, db.get('SELECT cur FROM ledger WHERE key = ?', keys[0]).cur); more(keys); j = await rejudge(name); less(); assert.deepEqual([j.updated, j.skipped, j.failed, await noteOf(id), leftOf(id)], [0, 1, 0, N1, JSON.stringify([acc])], `${name} — 바꾸는 중`); plan(keys, null);
    j = await rejudge(name); assert.deepEqual([j.updated, j.skipped, j.failed, pwOf(acc), await noteOf(id), leftOf(id)], [1, 0, 0, NEW, '', null], `${name} — 회복된 뒤`);
  }
  // 의심스러운 서버가 그 계정을 쓰지 않게 됐다 — 할 일이 없으니 거둔다
  const refuse = async (id) => { D[0].how = ''; age(25 * HOUR); B.servers.get(D[0].host).acc.monitor = 'Refused#For-now1'; await B.verify(id, { by: 'alice', re: true }); };
  await bmFresh(); let keys = real(account(), D.slice(0, 1)); let id = await single('떠난 서버', keys, MON); D[0].how = 'down'; await closeOp(id); await refuse(id); for (const k of keys) Reg.removeBmServer(k.slice(3)); let j = await rejudge('떠난 서버'); assert.deepEqual([j.updated, j.skipped, j.failed, await noteOf(id)], [0, 0, 0, '']);
  await bmFresh(); keys = real(account(), D.slice(0, 1)); id = await single('앞 서버의 기록', keys, MON); D[0].how = 'down'; await closeOp(id); D[0].how = ''; db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?, 'monitor', ?, NULL, 'other-server')", keys[0], Date.now()); j = await rejudge('앞 서버의 기록'); assert.deepEqual([j.updated, j.skipped, j.failed, await noteOf(id), seen()], [0, 0, 0, '', [0, 0, 0, 0]], '그 번호의 등록이 다른 서버를 가리키게 됐다 — 이 작전이 바꾼 것은 앞 서버다');
  // 닫을 때는 예전과 같다 — 닫는 회차가 지금 확신하는 서버가 하나도 없으면 보지 않는다(그 서버는 ‘확인 필요’ 로 따로 보인다)
  await bmFresh(); const acc = account(); keys = real(acc, D.slice(0, 1)); id = await single('모두 의심한 채 닫음', keys, MON); await refuse(id); assert.equal(st(id, keys[0])[0], 'check', '전제'); const c = await closeOp(id); assert.deepEqual([c.sharedSync.accounts, c.attentionLeft, pwOf(acc), await noteOf(id)], [{ updated: 0, stale: 0, failed: 0 }, 1, OLD, '']);
});

test('③ 건너뛴 공통 계정은 ‘갱신하지 못했다’ 가 아니다 — 확인하는 사이 사람이 그 계정을 고쳤다 · 이 작전이 바꾸지 않은 서버도 그 계정을 쓴다 → 건너뜀으로 세고 회차에는 아무것도 남기지 않는다', async () => {
  await bmFresh(); let acc = account(); let id = await single('사람이 고침', real(acc, D.slice(0, 2)), MON); await R.closeOp(id); let n = 0; const typedNow = async () => { n += 1; assert.equal(KS.saveAccount({ ...KS.accountById(acc), password: HUMAN }, { by: 'alice' }).ok, true); return { ok: false, code: 'verify-failed', verified: { ok: false, kind: 'connect', pwState: 'unsent' } }; };
  const r = await CS.syncSharedForOp(id, { _deps: { saveAccountChecked: typedNow } }); assert.deepEqual([n, r.accounts, r.errors, pwOf(acc), await noteOf(id)], [1, { updated: 0, stale: 1, failed: 0 }, [], HUMAN, '']);
  await bmFresh(); acc = account(); const keys = real(acc, D.slice(0, 1)); member(acc, '10.8.1.9'); id = await single('남은 서버', keys, MON); const q = await closeOp(id); assert.deepEqual([q.sharedSync.accounts, q.sharedSync.note, pwOf(acc), await noteOf(id)], [{ updated: 0, stale: 1, failed: 0 }, '공통 계정 — 갱신 0 · 건너뜀 1', OLD, '']);
  // 서버마다 다른 값으로 바꾼 회차 — 바꾼 뒤에 그 서버를 공통 계정에 붙여 쓰는 서버가 모두 확인된 서버여도, 넣을 값이 하나가 아니라 세기만 한다
  await bmFresh(); acc = account(); const one = member('', D[0].host, D[0].port, { username: 'monitor', password: OLD }); id = (await O.createOp({ campaign: '서버마다', kind: 'os', method: 'random', candidates: C, pilotCount: 50, ...MON, scope: { keys: [one] } }, { by: 'alice' })).id; await precheck(id); await R.makePlan(id, {}, { by: 'alice' }); await (await R.startWave(id, { by: 'alice', ackAttention: true })).done;
  assert.equal(st(id, one)[0], 'changed', '전제'); const s = rawBm(one.slice(3)); assert.equal(Reg.setBmServerCredRef(s.id, acc, { expectAddr: addrKey(s.host, s.port, s.username) }).ok, true);
  const e = await closeOp(id); assert.deepEqual([e.sharedSync.accounts, e.sharedSync.note, pwOf(acc), await noteOf(id), db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left], [{ updated: 0, stale: 1, failed: 0 }, '공통 계정 — 갱신 0 · 건너뜀 1', OLD, '', null]);
});

test('③ 이미 새 비밀번호를 넣어 둔 공통 계정 — 닫을 때 갱신했다고 하지 않는다 · 그 비밀번호가 거부돼 멈춰 있던 계정은 통하는 것을 확인했으므로 풀린다', async () => {
  await bmFresh(); const acc = account(); const keys = real(acc, D.slice(0, 2)); const id = await single('먼저 넣음', keys, MON); assert.equal(KS.saveAccount({ ...KS.accountById(acc), password: NEW }, { by: 'own' }).ok, true); const v = String(KS.accountSecretVersion(KS.accountById(acc)));
  STA.setAccountStop(acc, { version: v, server: 'x', feature: 'bm-usage', accountName: 'x' }); assert.ok(STA.accountStopFor(acc, v), '전제 — 바꾸는 사이 옛 비밀번호인 서버가 거부해 멈췄다'); const r = await closeOp(id);
  assert.deepEqual([r.sharedSync.accounts, r.sharedSync.note, pwOf(acc), await noteOf(id)], [{ updated: 0, stale: 0, failed: 0, same: 1 }, '공통 계정 — 갱신 0 · 이미 같음 1 · 건너뜀 0', NEW, '']); assert.equal(STA.accountStopFor(acc, String(KS.accountSecretVersion(KS.accountById(acc)))), null); for (const k of keys) assert.equal(memo(id, k), SAVED);
});

test('③ 로그인은 통했는데 포탈이 저장하지 못했다 — 저장 방식이 평문 · 저장소에 쓰지 못함은 고칠 자리가 다르므로 따로 말한다 · 고친 뒤의 다시 판정이 갱신하고 거둔다 · 모든 까닭을 이어도 메모를 거둘 수 있다', async () => {
  const SV = await import('../src/security/secretVault.js'); const { syncBuiltinESMExports } = await import('node:module'); const { renameSync } = fs; const swap = (f) => { fs.renameSync = f; syncBuiltinESMExports(); };
  for (const [name, on, off, code, why, took] of [
    ['저장 방식', () => SV.saveSecretsPolicy({ mode: 'plain', level: 1 }), () => SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }), 'account-plain', '자격증명 저장 방식이 암호화가 아님', 0],   // 저장할 수 없으면 로그인도 해 보지 않는다
    ['쓰지 못함', () => swap((a, b) => { if (path.basename(String(b)) === 'ssh-keys.json') throw Object.assign(new Error('EROFS'), { code: 'EROFS' }); return renameSync(a, b); }), () => swap(renameSync), 'account-write-failed', '포탈의 계정 저장소에 쓰지 못함', 1]]) {
    await bmFresh(); const acc = account(); const id = await single(`저장 실패 ${name}`, real(acc, D.slice(0, 2)), MON); on(); let r; try { r = await closeOp(id); } finally { off(); }
    assert.deepEqual([r.sharedSync.accounts, r.sharedSync.errors, seen(), pwOf(acc)], [{ updated: 0, stale: 1, failed: 1 }, [code], [took, 0, 0, 0], OLD], name); assert.equal(await noteOf(id), `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${why}) — ${TODO}`);
    const j = await rejudge(`저장 실패 ${name}`); assert.deepEqual([j.updated, pwOf(acc), await noteOf(id)], [1, NEW, '']);
  }
  // 까닭이 모두 섞여도(계정마다 다른 까닭) 메모는 우리 조각으로 남고, 고친 뒤에 거둬진다
  await bmFresh(); const verify = (o) => ({ ok: false, code: 'verify-failed', verified: { ok: false, kind: 'connect', pwState: 'unsent', ...o } }); const answers = [verify({}), verify({ kind: 'no-password-login' }), verify({ moreAuth: true }), verify({ asksAgain: true }), verify({ kind: 'auth-rejected', pwState: 'rejected' }), verify({ pwState: 'sent' }), verify({ kind: 'hostkey' }), verify({ loggedIn: true, pwState: 'accepted' }), { ok: false, code: 'passwords-need-encryption' }, { ok: false, code: 'write-failed' }, { ok: false, code: 'registry-unreadable' }, { ok: false, code: 'need-verify' }];
  const accs = answers.map(() => account()); const keys = accs.map((a, i) => member(a, `10.8.4.${i + 1}`)); const id = await single('까닭 모두', keys, MON); await R.closeOp(id); const r = await CS.syncSharedForOp(id, { _deps: { saveAccountChecked: async ({ input }) => answers[accs.indexOf(input.id)] } });
  assert.deepEqual([r.accounts.failed, new Set(r.errors).size], [answers.length, answers.length]); assert.match(await noteOf(id), new RegExp(`^회차를 닫을 때 공통 계정 ${answers.length}개를 갱신하지 못했습니다\\(`)); await CS.rejudgeShared('까닭 모두', { _deps: { saveAccountChecked: async () => ({ ok: true }) } }); assert.equal(await noteOf(id), '');
});

test('③ 닫는 도중 포탈이 꺼져도 흔적이 남는다 — 갱신을 시작하기 전에 회차에 적어 두고, 끝나면 거둔다(갱신 시각은 올리지 않는다) · 남은 메모는 다시 판정이 고치고 거둔다 · 다시 판정을 쓸 수 없는 작전 · 다른 종류 · 갱신을 끈 회차에는 적지 않는다', async () => {
  const DOING = '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 이 글이 계속 보이면 공통 계정 다시 판정을 누르세요'; const row = (id) => ({ ...db.get('SELECT note, shared_left, updated_at FROM ops WHERE id = ?', id) }); const at = { note: '앞선 메모', shared_left: null, updated_at: 7 }; const mark = (id) => db.run('UPDATE ops SET note = ?, shared_left = ?, updated_at = ? WHERE id = ?', at.note, null, at.updated_at, id);
  await bmFresh(); const acc = account(); const id = await single('꺼짐', real(acc, D.slice(0, 2)), MON); await closeOp(id); assert.equal(KS.saveAccount({ ...KS.accountById(acc), password: OLD }, { by: 'own' }).ok, true); mark(id); let mid = null;   // 서버마다의 메모는 앞에서 이미 고쳤다 — 그것이 갱신 시각을 올리지 않게
  await CS.syncSharedForOp(id, { _deps: { saveAccountChecked: async () => { mid = row(id); return { ok: true }; } } }); assert.deepEqual([mid, row(id)], [{ ...at, note: `앞선 메모 · ${DOING}`, shared_left: '["?"]' }, at]);
  // 거기서 꺼졌다 — 새로 연 화면에 그 글이 보이고, 다시 판정이 갱신하고 거둔다. 그 사이 한 계정이 실패하면 그 계정의 몫으로 남는다
  db.run('UPDATE ops SET note = ?, shared_left = ? WHERE id = ?', mid.note, mid.shared_left, id); assert.equal((await O.opView(id)).note, mid.note); D[0].how = 'reject'; await rejudge('꺼짐'); assert.deepEqual([row(id).note, row(id).shared_left], [mid.note, JSON.stringify([acc])]); D[0].how = ''; const j = await rejudge('꺼짐'); assert.deepEqual([j.updated, pwOf(acc), row(id).note, row(id).shared_left], [1, NEW, '앞선 메모', null]);
  // 도중에 내부 오류로 끝났으면 남는다
  mark(id); const e = await CS.syncSharedForOp(id, { _deps: { saveAccountChecked: async () => ({ ok: true }), keyStore: { ...KS, accountFamily: () => { throw Object.assign(new Error('x'), { code: 'EIO' }); } } } }); assert.deepEqual([e.errors, row(id).note], [['EIO'], `앞선 메모 · ${DOING}`]);
  /** 시작할 때 무엇이 적혀 있는가 — 원장을 처음 볼 때 읽는다. */
  const first = async (op) => { let got = null; await CS.syncSharedForOp(op, { _deps: { recordFinder: async () => { got = row(op); throw new Error('여기까지'); } } }); return got; };
  mark(id); assert.equal((await first(id)).note, `앞선 메모 · ${DOING}`, '전제 — 보는 자리가 맞다');
  const mixed = 'UPDATE ops SET cfg = ? WHERE id = ?'; const cfg = db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg; const other = { ...db.get('SELECT * FROM ops WHERE id = ?', id), id: 'other', wave: 0, cfg: JSON.stringify({ ...JSON.parse(cfg), method: 'random' }) }; db.run(`INSERT INTO ops (${Object.keys(other)}) VALUES (${Object.keys(other).map(() => '?')})`, ...Object.values(other)); mark(id); assert.deepEqual(await first(id), at, '서버마다 다른 값을 쓴 회차가 섞인 작전');
  db.run("DELETE FROM ops WHERE id = 'other'"); db.run(mixed, other.cfg, id); mark(id); assert.deepEqual(await first(id), at, '서버마다 다른 값인 회차'); db.run(mixed, cfg, id);
  const x = await rangeOp(); const put = (o) => db.run(`INSERT INTO ops (${Object.keys(o)}) VALUES (${Object.keys(o).map(() => '?')})`, ...Object.values(o)); mark(x.id); assert.deepEqual(await first(x.id), at, 'iDRAC'); put({ ...other, id: 'os1', campaign: '대역', cfg }); assert.deepEqual(await first(x.id), at, 'iDRAC — 같은 작전에 OS 회차가 있어도'); assert.equal((await opRow('os1')).campaign, (await opRow(x.id)).campaign, '전제');
});

test('③ 닫힌 뒤 갱신을 시작하기 전(예정 값을 거두고 저장하지 못한 서버를 세는 동안)에 꺼져도 흔적이 남는다 — 닫힘과 한 번에 적는다 · 거둘 쪽이 없는 닫기에는 적지 않는다: 이어서 갱신하지 않는 호출 · 이 회차만 갱신을 껐다(같은 작전의 다른 회차는 켰다) · 취소 · 데모', async () => {
  const DOING = '회차를 닫을 때 공통 계정 갱신이 끝나지 않았습니다 — 이 글이 계속 보이면 공통 계정 다시 판정을 누르세요'; const got = (id) => ({ ...db.get("SELECT COALESCE(note, '') AS note, shared_left FROM ops WHERE id = ?", id) });
  /** 닫고 [닫힌 직후(확인할 서버를 셀 때)의 메모, 끝난 뒤의 메모]. */
  const shut = async (id, by = closeOp) => { const { get } = db; let first = null; db.get = (sql, ...a) => { if (!first && /COUNT\(\*\) AS n FROM op_targets WHERE op_id = \? AND state IN \('sent'/.test(sql) && ['done', 'cancelled'].includes(get.call(db, 'SELECT status FROM ops WHERE id = ?', id).status)) first = got(id); return get.call(db, sql, ...a); }; try { await by(id); } finally { db.get = get; } return [first, got(id)]; };
  const none = { note: '', shared_left: null }; const doing = { note: DOING, shared_left: '["?"]' }; await bmFresh();
  let acc = account(); assert.deepEqual(await shut(await single('닫는 순간', real(acc, D.slice(0, 1)), MON)), [doing, none]); assert.equal(pwOf(acc), NEW, '전제 — 이어서 갱신했다');
  assert.deepEqual(await shut(await single('이어서 갱신하지 않는 호출', real(account(), D.slice(1, 2)), MON), (id) => R.closeOp(id)), [none, none]);
  acc = account(); let id = await single('닫는 순간', real(acc, D.slice(2, 3)), MON); db.run("UPDATE ops SET cfg = json_set(cfg, '$.settings.credSync', json('false')) WHERE id = ?", id); assert.deepEqual(await shut(id), [none, none]); assert.equal(pwOf(acc), OLD, '전제 — 갱신을 껐다');
  id = (await O.createOp({ campaign: '닫는 순간', kind: 'os', method: 'single', candidates: C, pilotCount: 50, ...MON, scope: { keys: real(account(), D.slice(3, 4)) } }, { by: 'alice' })).id;
  assert.deepEqual(await shut(id, () => call('post /pwrotate/ops/:id/close', { params: { id }, body: { cancel: true } })), [none, none]); assert.equal((await opRow(id)).status, 'cancelled', '전제');
  await bmFresh(); id = await single('데모', real(account(), D.slice(3, 4)), MON); const { config } = await import('../src/config.js'); const { noteTestChannels } = await import('../src/pwrotate/demoMode.js'); const was = config.dataSource; const op = await opRow(id);
  try { config.dataSource = 'mock'; noteTestChannels(false); CS.markClosing(db, op); } finally { config.dataSource = was; noteTestChannels(true); } assert.deepEqual(got(id), none, '데모는 저장 계정을 고치지 않는다'); CS.markClosing(db, op); assert.deepEqual(got(id), doing, '전제 — 데모가 아니면 적는다');
  // 메모를 적지 못해도 회차는 닫힌다
  const { all } = db; let hit = 0; db.all = (sql, ...a) => { if (/FROM ops WHERE campaign = /.test(sql)) { hit += 1; throw Object.assign(new Error('x'), { code: 'SQLITE_IOERR' }); } return all.call(db, sql, ...a); }; try { await R.closeOp(id, { willSync: true }); } finally { db.all = all; } assert.deepEqual([hit, (await opRow(id)).status], [1, 'done']);
});

test('③ 번호 칸이 없던 판이 만든 DB — 열면 칸이 생기고, 그 판의 회차(메모만 있다)는 어느 계정인지 모르는 것으로 본다 · 다시 열어도 적힌 번호는 그대로다', () => {
  const dir = fs.mkdtempSync(path.join(B.tmp, 'old-')); for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(dir, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const open = (sql) => { const r = spawnSync(process.execPath, ['--no-warnings', '--experimental-sqlite', '--input-type=module', '-e', `const { pwDb } = await import(${JSON.stringify(new URL('../src/pwrotate/db.js', import.meta.url).href)}); const db = await pwDb(); ${sql ? `db.run(${JSON.stringify(sql)}); ` : ''}console.log(JSON.stringify(db.all('SELECT id, note, shared_left FROM ops ORDER BY id'))); process.exit(0);`], { env: { ...process.env, CONFIG_DIR: dir, DATA_SOURCE: 'live' }, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').at(-1)); };
  open(); const c = openRawDb(path.join(dir, 'pwrotate.db')); c.exec('ALTER TABLE ops DROP COLUMN shared_left'); c.exec("INSERT INTO ops (id, campaign, kind, scope, status, phase, wave, cfg, note, created_at, updated_at) VALUES ('a', 'x', 'os', 'fleet', 'done', 'wave', 0, '{}', '앞 판의 메모', 1, 1)"); c.close();
  assert.deepEqual(open(), [{ id: 'a', note: '앞 판의 메모', shared_left: null }]); open("UPDATE ops SET shared_left = '[1]'"); assert.equal(open()[0].shared_left, '[1]');
});

test('③ 등록부 · 계정 저장소를 읽지 못하는 동안 닫았다 — 확인하지 못했다고 말하고 회차에 남긴다 · 읽지 못하는 동안의 다시 판정은 거두지 않는다 · 돌아온 뒤의 다시 판정이 갱신하고 거둔다 · 서버마다 값이 다른 회차에는 남기지 않는다', async () => {
  const REFS = await import('../src/bmusage/onboard/refs.js'); const LEFT = `회차를 닫을 때 공통 계정을 확인하지 못했습니다(서버 등록부나 계정 저장소를 읽지 못함) — ${TODO}`; const bad = { code: 'EIO' };
  const broken = { 등록부: { bmstor: { ...Reg, registryLoadError: () => bad } }, 저장소: { keyStore: { ...KS, keyStoreLoadError: () => bad } }, 기록: { recordFinder: async () => { throw new Error('EIO'); } }, 키볼트: { refs: { ...REFS, accountSides: (s) => REFS.accountSides(s).map((x) => ({ ...x, unread: true, ef: { ...x.ef, unreadable: true } })) } } };
  for (const [what, _deps] of Object.entries(broken)) {
    await bmFresh(); const acc = account(); const id = await single(`못 읽음 ${what}`, real(acc, D.slice(0, 2)), MON); await R.closeOp(id); db.run('UPDATE ops SET updated_at = 1 WHERE id = ?', id); const r = await CS.syncSharedForOp(id, { by: 'alice', _deps }); assert.ok((await opRow(id)).updated_at > 1, '갱신 시각을 올려야 보고 있던 화면이 다시 읽는다');
    assert.deepEqual([r.accounts, r.errors], [{ updated: 0, stale: 0, failed: 0 }, ['registry-unreadable']], what); assert.equal(CS.sharedSyncNote(r), `서버 등록부나 계정 저장소를 읽지 못해 공통 계정을 확인하지 못함 — ${TODO}`); assert.equal(await noteOf(id), LEFT);
    await CS.rejudgeShared(`못 읽음 ${what}`, { by: 'alice', _deps }); assert.equal(await noteOf(id), LEFT, `${what} — 아직 확인하지 못했다`); const j = await rejudge(`못 읽음 ${what}`); assert.deepEqual([j.updated, j.failed, pwOf(acc), await noteOf(id)], [1, 0, NEW, '']);
  }
  // 읽지 못한 서버가 있는데(그 서버가 쓸 수 있는 것은 구분 전체 계정뿐) 다른 공통 계정은 갱신하지 못했다 — 둘 다 말하고(같은 글은 한 번) 둘 다 풀려야 거둔다
  { await bmFresh(); const a = account(); const b = account(); const keys = [member(a, D[0].host, D[0].port), member(b, D[1].host, D[1].port)]; member('', '10.8.1.9', 22, { username: 'monitor', password: OLD }); const id = await single('둘 다', keys, MON); await R.closeOp(id);
    const refs = { ...REFS, accountSides: (s) => REFS.accountSides(s).map((x) => (s.host === '10.8.1.9' ? { ...x, unread: true } : x)) }; const save = async ({ input }) => (input.id === a ? { ok: false, code: 'verify-failed', verified: { ok: false, kind: 'connect', pwState: 'unsent' } } : { ok: false, code: 'registry-unreadable' }); const r = await CS.syncSharedForOp(id, { _deps: { refs, saveAccountChecked: save } });
    assert.deepEqual([r.accounts, [...r.errors].sort()], [{ updated: 0, stale: 2, failed: 2 }, ['account-unreached', 'account-unread', 'registry-unreadable']]); const both = `회차를 닫을 때 공통 계정 2개를 갱신하지 못했습니다(${FAR}, 서버 등록부나 계정 저장소를 읽지 못함) — ${TODO}`; assert.equal(await noteOf(id), both); await CS.rejudgeShared('둘 다', { _deps: { refs } }); assert.deepEqual([pwOf(a), pwOf(b), await noteOf(id)], [NEW, NEW, both], '읽지 못한 것은 그대로다'); await rejudge('둘 다'); assert.equal(await noteOf(id), ''); }
  // 다시 판정이 고칠 수 없는 종류(iDRAC)에는 다시 판정을 시키지 않는다
  { const x = await rangeOp(); const r = await CS.syncSharedForOp(x.id, { _deps: broken.기록 }); assert.deepEqual([r.errors, CS.sharedSyncNote(r), await noteOf(x.id)], [['registry-unreadable'], '등록부 · 인벤토리를 읽지 못해 일부를 확인하지 못함', '']); }
  // 서버마다 값이 다른 회차는 공통 계정을 바꿀 일이 없다 — 다시 판정을 눌러도 할 것이 없으니 남기지 않는다
  await bmFresh(); const key = real(account(), D.slice(0, 1)); const { id } = await O.createOp({ campaign: '서버마다 다른 값', kind: 'os', method: 'random', candidates: C, pilotCount: 50, scope: { keys: key }, ...MON, splitShared: true }, { by: 'alice' }); await precheck(id); await R.makePlan(id, {}, { by: 'alice' }); await (await R.startWave(id, { by: 'alice', ackAttention: true })).done; assert.equal(st(id, key[0])[0], 'changed');
  await R.closeOp(id); const r = await CS.syncSharedForOp(id, { _deps: broken.등록부 }); assert.deepEqual([r.errors, CS.sharedSyncNote(r), await noteOf(id)], [['registry-unreadable'], '등록부 · 인벤토리를 읽지 못해 일부를 확인하지 못함', '']);
});

test('③ 할 일은 시키는 대로 하면 실제로 고쳐지는 것이다 — 서버마다 다른 값을 쓴 회차가 섞인 작전은 다시 판정이 공통 계정을 쓰지 않으므로 그 단추를 누르라고 하지 않고 직접 넣으라고 한다 · 갱신을 끈 회차 · 다른 종류의 회차 · 설정을 못 읽는 회차가 섞인 것은 그대로다', async () => {
  const HAND = BY_HAND; const LOOK = '까닭을 고친 뒤 공통 계정에 새 비밀번호가 들어 있는지 직접 확인하세요'; const st0 = await import('../src/pwrotate/settings.js');
  /** 같은 작전의 다른 회차(서버마다 다른 값) — wave 0 = 변경을 시작한 뒤 취소했다(v3.122 까지는 그럴 수 있었다) · -1 = 시작하기 전에 취소했다(아무 서버도 바꾸지 않았다). */
  const each = async (campaign, credSync = true, wave = 0) => { await st0.saveSettings({ ...st0.loadSettings(), credSync }); const { id } = await O.createOp({ campaign, kind: 'os', method: 'random', candidates: C, pilotCount: 50, ...MON, scope: { keys: [member('', '10.8.1.2', 22, { username: 'monitor', password: OLD })] } }, { by: 'alice' }); await R.closeOp(id, { cancel: true }); db.run('UPDATE ops SET wave = ? WHERE id = ?', wave, id); await st0.saveSettings({ ...st0.loadSettings(), credSync: true }); return id; };
  const put = (id, col, v) => db.run(`UPDATE ops SET ${col} = ? WHERE id = ?`, v, id);
  for (const [what, more, can] of [['하나뿐', () => {}, true], ['다른 값', (n) => each(n), false], ['시작하기 전에 취소함', (n) => each(n, true, -1), true], ['갱신을 끔', (n) => each(n, false), true], ['다른 종류', async (n) => put(await each(n), 'kind', 'idrac'), true], ['못 읽는 설정', async (n) => put(await each(n), 'cfg', '{'), true], ['다른 작전', () => each('딴 작전'), true]]) {
    await bmFresh(); const name = `섞인 작전 ${what}`; await more(name); const acc = account(); const keys = real(acc, D.slice(0, 1)); const id = await single(name, keys, MON); D[0].how = 'down';
    const r = await closeOp(id); const todo = can ? TODO : HAND; const left = `회차를 닫을 때 공통 계정 1개를 갱신하지 못했습니다(${FAR}) — ${todo}`; assert.deepEqual([r.sharedSync.accounts, r.sharedSync.note], [{ updated: 0, stale: 1, failed: 1 }, `공통 계정 — 갱신 0 · 건너뜀 0 · 실패 1 · 공통 계정을 갱신하지 못한 까닭: ${FAR} — ${todo}`], what); assert.ok(audit().endsWith(todo)); assert.equal(await noteOf(id), left);
    D[0].how = ''; const j = await rejudge(name); assert.deepEqual([j.updated, pwOf(acc), await noteOf(id)], can ? [1, NEW, ''] : [0, OLD, left], `${what} — 다시 판정이 실제로 하는 일`);
    if (can) continue;
    // 못 읽는 동안 닫았으면 무엇을 넣어야 하는지도 모른다 · 그 계정을 쓰는 서버가 없어지면 이 메모도 거둔다
    put(id, 'note', ''); const u = await CS.syncSharedForOp(id, { _deps: { bmstor: { ...Reg, registryLoadError: () => ({ code: 'EIO' }) } } }); assert.equal(CS.sharedSyncNote(u), `서버 등록부나 계정 저장소를 읽지 못해 공통 계정을 확인하지 못함 — ${LOOK}`); assert.equal(await noteOf(id), `회차를 닫을 때 공통 계정을 확인하지 못했습니다(서버 등록부나 계정 저장소를 읽지 못함) — ${LOOK}`);
    await rejudge(name); assert.match(await noteOf(id), new RegExp(`${LOOK}$`), '값을 견주기만 하는 다시 판정은 모르는 몫을 가리지 못한다'); assert.equal(db.get('SELECT shared_left FROM ops WHERE id = ?', id).shared_left, JSON.stringify([acc]), '새 값인지 가리지 못한 계정 모두의 몫이 된다');
    db.run("UPDATE ops SET note = note || ' · ' || ? || ' · 뒤 메모' WHERE id = ?", left, id); for (const k of keys) Reg.removeBmServer(k.slice(3)); await rejudge(name); assert.equal(await noteOf(id), '뒤 메모');
  }
});

/* ═══ ④ 닫기가 답하는 수 ═══ */

test('④ 닫을 때 공용 값을 갱신해 고쳐진 서버는 ‘포탈에 저장돼 있지 않은 서버’ 로 답하지 않는다(답 · 감사 · 다시 연 화면이 같은 수) · 갱신하지 못한 회차의 수는 그대로다', async () => {
  // 전용 항목이 백업의 옛 값으로 돌아간 VM 하나 — 닫을 때 공용 값이 갱신되면 그 항목은 지워지고 그 VM 은 새 공용 값으로 붙는다. 회차에 없는 VM 이 공용 계정을 쓰면 갱신하지 않는다
  for (const [name, others, want] of [['갱신한다', [], undefined], ['갱신할 수 없다', [9], 1]]) {
    await fresh(); const ns = [1, 2, 3]; vms([...ns, ...others]); guests(); const id = await single(name, ns.map(vmKey)); typed({ [vmId(1)]: { username: 'root', password: OLD } }); assert.equal((await O.opView(id)).unsaved.toSave, 1, '전제 — 닫기 전에는 한 대');
    const { all } = db; let scans = 0; db.all = (q, ...a) => { if (q.startsWith('SELECT key FROM op_targets WHERE op_id = ? AND key > ?')) scans += 1; return all.call(db, q, ...a); }; let r; try { r = await closeOp(id); } finally { db.all = all; }
    assert.equal(scans, want ? 2 : 4, '갱신한 것이 있을 때만 한 번 더 센다(한 번에 두 조회 — 대상 한 조각과 끝)'); assert.deepEqual([r.sharedSync.guestShared.updated > 0, r.unsavedLeft, r.handLeft, r.attentionLeft], [!want, want, undefined, 0], name); assert.equal(/저장돼 있지 않은 서버 1대/.test(audit()), !!want, audit()); assert.equal((await O.opView(id)).unsaved?.toSave || 0, want || 0);
  }
  // 갱신한 뒤에 다시 세지 못했으면 앞서 센 수를 그대로 답한다(0대라고 하지 않는다) — 다시 셀 때 처음 적는 표지에서 저장이 실패하게 한다
  await fresh(); vms([1, 2]); guests(); const id = await single('다시 못 셈', [1, 2].map(vmKey)); typed({ [vmId(1)]: { username: 'root', password: OLD } }); db.run('UPDATE ledger SET seen = ? WHERE key = ?', L.seenMark(id, await L.fingerprint(OLD)), vmKey(1));
  const warn = console.warn; const said = []; console.warn = (m) => said.push(m); db.run("CREATE TRIGGER t3141 BEFORE UPDATE OF seen ON ledger BEGIN SELECT RAISE(ABORT, 'no'); END"); let r; try { r = await closeOp(id); } finally { console.warn = warn; db.run('DROP TRIGGER t3141'); }
  assert.deepEqual([r.sharedSync.guestShared, r.unsavedLeft, r.attentionLeft, said.length], [{ updated: 2, stale: 0, failed: 0 }, 1, 0, 1]); assert.match(said[0], /저장 계정을 확인하지 못했습니다/);
});

test('⑤ 그 vCenter 를 맡지 않는 엣지에 남은 게스트 설정 — 닫을 때 새 공용 비밀번호를 적지 않고 말한다', async () => {
  const VCS = path.join(B.tmp, 'vcenters.json'); const set = (more) => fs.writeFileSync(VCS, JSON.stringify({ vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.1.0.1', collectMode: 'direct' }, ...more] })); const site = (id, agent) => ({ id, name: id, host: 'https://10.1.0.9', collectMode: 'site', managedBy: 'corp', remoteAgent: agent, corpAgent: agent });
  const run = async (name, more) => { await fresh(); set(more); vms([1, 2]); guests(); const id = await single(name, [vmKey(1), vmKey(2)]); await R.closeOp(id); const r = await close(id); return [items().map((x) => x.password === NEW), r.guestShared, r.errors, /그 vCenter 를 맡지 않는 엣지에 남은 게스트 설정에는 새 공용 비밀번호를 적지 않음/.test(CS.sharedSyncNote(r))]; };
  assert.deepEqual(await run('담당-1', []), [[true, true], { updated: 2, stale: 0, failed: 0 }, [], false], '게스트만 수집하는 엣지일 수 있다');
  assert.deepEqual(await run('담당-2', [site('vc9', EDGE)]), [[true, false], { updated: 1, stale: 1, failed: 0 }, ['edge-moved'], true], '다른 회사의 법인만 맡는 엣지');
});
