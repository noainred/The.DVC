// 정책 준수 현황 — **같은 서버의 다른 줄 · 못 읽은 등록부 · 바뀐 포트 · 이름의 대소문자 · 못 쓰는 DB** 에서 거짓 적용(난수가 아닌데 적용됨)도 거짓 미적용도 말하지 않는가(pwrotate/policyView.js).
//  실제 대상 목록(loadTargets) · 실제 서버 등록부 파일 · 실제 원장을 쓴다(장비 접속 없음). 재현된 결함마다 한 시험이고, 반증자가 적은 함정을 같은 시험에 둔다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwpair-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vcA', name: 'KR-SEL', host: '127.0.0.9', username: 'u', password: 'x' }, { id: 'vcB', name: 'PL-WAW', host: '127.0.0.8', username: 'u', password: 'x' }] }));
const P = await import('../src/pwrotate/policyView.js'); const L = await import('../src/pwrotate/ledger.js'); const { pwDb } = await import('../src/pwrotate/db.js');
const BM = await import('../src/bmstor/registry.js'); const REG = await import('../src/idrac/registry.js'); const { store } = await import('../src/store.js');
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const db = await pwDb(); const DAY = 86_400_000; const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
const vcenters = [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }, { id: 'vcB', name: 'PL-WAW', status: 'connected' }];
const vm = (id, o = {}) => ({ id: `vcA:${id}`, vcenterId: 'vcA', name: id, guestOS: 'Red Hat Enterprise Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: '10.0.0.7', guestHostName: id, ...o });
const OFF = { powerState: 'POWERED_OFF', toolsStatus: 'NOT_RUNNING', ipAddress: null };
const snap = (vms) => { store.snapshot = { ...store.get(), vcenters, vms, hosts: [] }; };
const wipe = () => { for (const t of ['ledger', 'ledger_hist', 'ledger_stale', 'ops', 'op_targets', 'seen_targets', 'seen_base', 'survey']) db.run(`DELETE FROM ${t}`); for (const b of BM.listBmServers()) BM.removeBmServer(b.id); snap([]); };
const add = (o) => { const r = BM.saveBmServer({ mounts: ['/'], port: 22, username: 'root', password: 'Common#1', os: 'linux', vcenterId: 'vcA', ...o }); assert.equal(r.ok, true, JSON.stringify(r.reason)); return `bm:${r.server.id}`; };
/** 실제 길(회차 → 예정 → 보냄 → 확정)로 바꾼 기록 — 회차의 대상 줄(op_targets)도 실행기와 같은 칸으로 남긴다. */
let seq = 0;
async function change(key, account, daysAgo, { method = 'random', target = true, ip = '10.0.0.7', port = 22, channel = 'ssh', addr = true, corp = '', twin, exec = 'local' } = {}) {
  const id = `op-${seq += 1}`; db.run("INSERT INTO ops (id, campaign, kind, scope, title, status, phase, cfg, created_at, updated_at) VALUES (?,?,'os','{}','','done','wave',?,?,?)", id, id, JSON.stringify({ method, settings: {} }), NOW, NOW);
  if (target) db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, ip, ref, state) VALUES (?,?,1,'vcA',?,'bm-linux',?,?,?,'changed')", id, key, exec, channel, ip, JSON.stringify({ host: ip, port, ...(twin === undefined ? {} : { twin: twin && { key: twin, name: twin } }) }));
  await L.planValues(id, 'c', [{ key, account, value: `V#${id}`, ip, corp }]); await L.markSent(id, key, account);
  const r = await L.commitVerified(id, 'c', key, account, { oldValue: 'Old#1', at: Math.round(NOW - daysAgo * DAY), method }); assert.equal(r.ok, true); if (!addr) db.run('UPDATE ledger SET addr = NULL WHERE key = ?', key); return id;
}
const view = async (kind = 'os', o = {}) => P.policyRows(kind, { at: NOW, ...o });
const of = (v, key) => v.rows.find((r) => r.key === key); const sts = (v, ...keys) => keys.map((k) => of(v, k).status);
/** 보내고 결과를 모르는 기록(확인 필요) — 회차의 방식(method 없음 = 회차가 지워져 모른다)과 대상 줄을 함께 남긴다. */
async function sent(key, account, daysAgo, { method = 'compose', ip = '10.0.0.7', port = 22, channel = 'ssh', corp = 'vcA', exec = 'local' } = {}) {
  const id = `op-${seq += 1}`; if (method) db.run("INSERT INTO ops (id, campaign, kind, scope, title, status, phase, cfg, created_at, updated_at) VALUES (?,?,'os','{}','','done','wave',?,?,?)", id, id, JSON.stringify({ method, settings: {} }), NOW, NOW);
  db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, ip, ref, state) VALUES (?,?,1,'vcA',?,'bm-linux',?,?,?,'check')", id, key, exec, channel, ip, JSON.stringify({ host: ip, port, twin: null }));
  await L.planValues(id, 'c', [{ key, account, value: `V#${id}`, ip, corp }]); await L.markSent(id, key, account); assert.ok(await L.markCheck(id, key, account, {})); db.run('UPDATE ledger SET updated_at = ? WHERE key = ? AND account = ?', NOW - daysAgo * DAY, key, account);
}
/** 하루 한 번 적기를 from 일 전부터 to 일 전까지 실제 함수로 돌린다(지금의 스냅숏 · 등록부 그대로). */
const daily = async (from, to) => { for (let d = from; d >= to; d -= 1) assert.equal(await P.noteTargetsDaily({ at: NOW - d * DAY, upMs: 9e9 }), true); };
const guest = { channel: 'guest', port: 0 }; const seenOf = (key) => ({ ...db.get('SELECT addr, addr_at, addr_ok FROM seen_targets WHERE key = ?', key) });
const quiet = async (fn) => { const w = console.warn; const out = []; console.warn = (x) => out.push(String(x)); try { return [await fn(), out]; } finally { console.warn = w; } };

test('같은 서버의 두 줄 — VM 쪽 통로가 없어져도(Tools 멈춤 · 꺼져서 주소가 비어도) 난수로 바꾼 서버를 ‘변경 기록 없음’ 이라 하지 않는다', async () => {
  wipe(); const b = add({ name: 'db01-phys', host: '10.0.0.7' }); const k = 'vm:vcA:vm-7'; await change(k, 'root', 2, { channel: 'guest', port: 0 });
  for (const [name, o] of [['둘 다 켜짐', {}], ['Tools 멈춤', { toolsStatus: 'NOT_RUNNING' }], ['꺼짐 — vCenter 가 주소를 주지 않는다', OFF]]) {
    snap([vm('vm-7', o)]); const v = await view(); assert.deepEqual([sts(v, k, b), v.total.ok, of(v, b).twin?.key], [['ok', 'ok'], 2, k], name);
  }
});

test('같은 서버의 두 줄 — 반대 방향: 등록 줄로 단일 비밀번호로 다시 바꾼 서버의 VM 통로가 없어져도 옛 기록으로 ‘난수 적용됨’ 이 되지 않는다', async () => {
  wipe(); const b = add({ name: 'db01-phys', host: '10.0.0.7' }); const k = 'vm:vcA:vm-7'; await change(k, 'root', 2, { channel: 'guest', port: 0 }); await change(b, 'root', 1, { method: 'single' });
  for (const o of [{}, { toolsStatus: 'NOT_RUNNING' }, OFF]) { snap([vm('vm-7', o)]); assert.deepEqual(sts(await view(), k, b), ['other', 'other'], JSON.stringify(o)); }
});

test('같은 서버의 두 줄 — 잇지 않는 것: 셋 이상 · 법인이 다름 · 종류가 다름 · 실행 위치가 다름 · 템플릿 · 등록부끼리(포트만 다름). 지금 짝은 꺼진 다른 VM 의 옛 주소 때문에 깨지지 않는다', async () => {
  wipe(); const b = add({ name: 'p', host: '10.0.0.7' }); const k = 'vm:vcA:vm-7'; await change(k, 'root', 2, { channel: 'guest', port: 0 }); const down = { toolsStatus: 'NOT_RUNNING' };
  const st = async (...vms) => { snap(vms); return sts(await view(), b)[0]; };
  assert.equal(await st(vm('vm-7', down)), 'ok'); assert.equal(await st(vm('vm-7', down), vm('vm-8', down)), 'none', '같은 주소의 VM 이 둘 — 어느 것이 그 서버인지 모른다');
  assert.equal(await st(vm('vm-7', { ...down, guestOS: 'Microsoft Windows Server 2022 (64-bit)' })), 'none', '종류가 다르면 다른 서버다'); assert.equal(await st(vm('vm-7', { ...OFF, template: true })), 'none', '템플릿은 서버가 아니다');
  await change('vm:vcA:vm-9', 'root', 1, { channel: 'guest', port: 0, method: 'single' }); snap([vm('vm-7'), vm('vm-9', OFF)]); let v = await view(); assert.deepEqual(sts(v, k, b, 'vm:vcA:vm-9'), ['ok', 'ok', 'other'], '꺼진 VM 의 옛 주소는 지금 짝에 끼지 못한다');
  snap([vm('vm-7', OFF), vm('vm-9', OFF)]); v = await view(); assert.deepEqual(sts(v, k, b, 'vm:vcA:vm-9'), ['ok', 'none', 'other'], '옛 주소가 같은 꺼진 VM 이 둘이면 잇지 않는다');
  wipe(); const c = add({ name: 'q', host: '10.0.0.7', vcenterId: 'vcB' }); await change(k, 'root', 2, { channel: 'guest', port: 0 }); snap([vm('vm-7', down)]); assert.equal(sts(await view(), c)[0], 'none', '법인이 양쪽에 다 있고 다르다');
  wipe(); const p1 = add({ name: 'nat1', host: '10.0.0.7', port: 2201 }); const p2 = add({ name: 'nat2', host: '10.0.0.7', port: 2202 }); await change(p1, 'root', 1, { port: 2201 }); assert.deepEqual(sts(await view(), p1, p2), ['ok', 'none'], '포트로 갈리는 등록 둘은 다른 서버다');
  // 실행 위치 — 다른 엣지가 보는 같은 사설 주소는 다른 서버다(목록을 직접 준다)
  const row = (key, over) => ({ key, kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: key, ip: '10.0.0.7', port: 22, corp: '', corpName: '-', exec: 'local', twin: null, ...over });
  await change('vm:e7', 'root', 1, { channel: 'guest', port: 0 }); const pair = (exec) => [row('vm:e7', { kind: 'vm-linux', channel: 'none', noChannel: 'tools-off', exec }), row('bm:e7')];
  assert.deepEqual([sts(await view('os', { _loaded: { rows: pair('local'), vcenters: [] } }), 'bm:e7'), sts(await view('os', { _loaded: { rows: pair('edge:a'), vcenters: [] } }), 'bm:e7'), sts(await view('os', { _loaded: { rows: pair('none').map((r) => ({ ...r, exec: 'none' })), vcenters: [] } }), 'bm:e7')], [['ok'], ['none'], ['none']]);
});

test('꺼진 VM 의 옛 주소 — 그 주소를 나중에 받은 새 물리 서버를 ‘난수 적용됨’ 이라 하지 않는다 · 확실하지 않으면 두 줄 모두 나쁜 쪽을 말한다', async () => {
  wipe(); const k = 'vm:vcA:vm-7'; const old = add({ name: 'old', host: '10.0.9.9' }); await change(k, 'root', 20, { channel: 'guest', port: 0 }); snap([vm('vm-7', OFF)]); await view('os', { at: NOW - 10 * DAY });
  const b = add({ name: 'new-phys', host: '10.0.0.7' }); let v = await view(); assert.deepEqual([sts(v, k, b), !!of(v, b).firstSeen], [['ok', 'none'], true], 'VM 을 바꾼 뒤에 나타난 등록 줄이다 — 그 VM 이라는 근거가 없다');
  await change(b, 'root', 1, { method: 'single' }); v = await view(); assert.deepEqual(sts(v, k, b), ['other', 'other'], '같은 서버일 수도 있다 — VM 줄도 옛 기록만 보고 적용됨이라 하지 않는다');
  // 등록 줄의 주소를 그 주소로 고친 경우도 같다(언제 고쳤는지 모른다)
  wipe(); const m = add({ name: 'moved', host: '10.0.8.8' }); await change(m, 'root', 30, { ip: '10.0.8.8' }); await change(k, 'root', 20, { channel: 'guest', port: 0 }); snap([vm('vm-7', OFF)]); await view('os', { at: NOW - 25 * DAY });
  assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((x) => `bm:${x.id}` === m), host: '10.0.0.7', password: 'New#1' }).ok, true); v = await view(); assert.deepEqual(sts(v, k, m), ['ok', 'unknown']); void old;
  // 지금 짝에서도 주소가 바뀐 기록은 답이 아니다 — 두 줄이 같은 답(상대 줄의 기록)이다
  wipe(); const g = add({ name: 'g', host: '10.0.0.7' }); await change(g, 'root', 1, { ip: '10.0.9.9' }); await change(k, 'root', 20, { channel: 'guest', port: 0, method: 'single' }); snap([vm('vm-7')]); assert.deepEqual(sts(await view(), k, g), ['other', 'other']);
  // 바꾸기 전부터 있던 등록 줄은 같은 서버로 본다
  wipe(); const e = add({ name: 'early', host: '10.0.0.7' }); snap([vm('vm-7')]); await view('os', { at: NOW - 30 * DAY }); const e2 = add({ name: 'early2', host: '10.0.0.8' }); snap([vm('vm-7'), vm('vm-8', { ipAddress: '10.0.0.8' })]); await view('os', { at: NOW - 25 * DAY });
  for (const [key, ip] of [[k, '10.0.0.7'], ['vm:vcA:vm-8', '10.0.0.8']]) await change(key, 'root', 20, { channel: 'guest', port: 0, ip }); snap([vm('vm-7', OFF), vm('vm-8', OFF)]); assert.deepEqual(sts(await view(), e, e2), ['ok', 'ok'], '뒤늦게 등록됐어도 VM 을 바꾸기 전이면 잇는다');
});

test('새 물리 서버가 그 법인의 첫 등록이어도 — 꺼진 VM 의 주소를 물려받은 서버를 ‘난수 적용됨’ 이라 하지 않는다 · 이미 있던 등록의 주소를 그 주소로 고친 것도 같다 · 이 화면을 처음 연 때 이미 있던 등록은 같은 서버로 본다', async () => {
  wipe(); const k = 'vm:vcA:vm-7'; snap([vm('vm-7')]); await view('os', { at: NOW - 60 * DAY }); await change(k, 'root', 40, { channel: 'guest', port: 0 }); snap([vm('vm-7', OFF)]); await view('os', { at: NOW - 20 * DAY });
  const b = add({ name: 'new-phys', host: '10.0.0.7' }); let v = await view('os', { at: NOW - 10 * DAY }); assert.deepEqual([sts(v, k, b), of(v, b).firstSeen], [['ok', 'none'], null], '그 법인의 첫 물리 서버라 ‘새로 보임’ 은 아니지만, VM 을 바꾼 뒤에 나타난 줄이다'); assert.deepEqual(sts(await view(), k, b), ['ok', 'none']);
  // 바꾼 기록이 없는 등록의 주소를 고쳤다 — 전에는 자기 기록에 ‘주소가 바뀜’ 이 있을 때만 알았다
  wipe(); const c = add({ name: 'staged', host: '10.0.8.8' }); snap([vm('vm-7')]); await view('os', { at: NOW - 60 * DAY }); await change(k, 'root', 40, { channel: 'guest', port: 0 }); await view('os', { at: NOW - 39 * DAY }); snap([vm('vm-7', OFF)]);
  assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((x) => `bm:${x.id}` === c), host: '10.0.0.7', password: 'Factory#1' }).ok, true); for (const at of [NOW - 5 * DAY, NOW]) { assert.deepEqual(sts(await view('os', { at }), k, c), ['ok', 'none'], '고친 때를 적어 두므로 다음 조회에서도 같다'); await P.noteTargets('os', [{ key: c, corp: 'vcA', ip: '10.0.0.7' }], { at: at + 3600_000, touch: true }); }
  assert.deepEqual(sts(await view('os', { at: NOW + DAY }), k, c), ['ok', 'none'], '하루 한 번 적기는 고친 때를 지우지 않는다');
  // 처음 연 화면 — 언제부터 있던 등록인지 모른다. 의심하지 않는다(업그레이드한 날 모든 짝이 풀리지 않게)
  wipe(); const d = add({ name: 'old-phys', host: '10.0.0.7' }); await change(k, 'root', 40, { channel: 'guest', port: 0 }); snap([vm('vm-7', OFF)]); assert.deepEqual(sts(await view(), k, d), ['ok', 'ok']);
});

test('등록 줄로만 바꾼 서버의 VM 을 꺼도 같은 답이다(원장이 비어 있는 VM 은 마지막으로 본 주소로 찾는다) · 하루 한 번 적기가 주소의 마지막 때를 옮긴다', async () => {
  wipe(); const k = 'vm:vcA:vm-7'; const b = add({ name: 'p', host: '10.0.0.7' }); snap([vm('vm-7')]); await view('os', { at: NOW - 30 * DAY }); await change(b, 'root', 20); assert.deepEqual(sts(await view('os', { at: NOW - 19 * DAY }), k, b), ['ok', 'ok']);
  snap([vm('vm-7', OFF)]); const v = await view(); assert.deepEqual([sts(v, k, b), of(v, k).twin?.key], [['ok', 'ok'], b], '전에는 VM 줄이 ‘바꿀 통로 없음’ 이 됐다');
  // 켜져 있던 마지막 날(하루 한 번 적기)보다 뒤에 등록된 줄은 확실하지 않다 — 그 전이면 같은 서버다
  const go2 = async (regAt, touchAt) => { wipe(); snap([vm('vm-7')]); await view('os', { at: NOW - 60 * DAY }); const add1 = async () => { const r = add({ name: 'late', host: '10.0.0.7' }); await view('os', { at: regAt }); return r; }; const touch = () => P.noteTargets('os', [{ key: k, corp: 'vcA', ip: '10.0.0.7' }], { at: touchAt, touch: true }); let r; if (touchAt < regAt) { await touch(); snap([vm('vm-7', OFF)]); r = await add1(); } else { r = await add1(); await touch(); snap([vm('vm-7', OFF)]); } await change(r, 'root', 1); return sts(await view(), k, r); };
  // 마지막 적기는 바꾸기 하루 안이다 — 하루 한 번 적으므로 그때 켜져 있던 VM 은 그렇게 적힌다. 전에는 ‘마지막으로 보고 나흘 뒤에 바꿨다’ 를 넣고 이어지기를 기대해, 꺼진 뒤에 바꾼 기록을 물려받는 결함을 고정하고 있었다(POLICY-1)
  assert.deepEqual(await go2(NOW - 10 * DAY, NOW - 2 * DAY), ['ok', 'ok']); assert.deepEqual(await go2(NOW - 10 * DAY, NOW - 5 * DAY), ['blocked', 'ok'], '바꿀 때 이미 나흘째 꺼져 있던 VM 이다'); assert.deepEqual(await go2(NOW - 5 * DAY, NOW - 10 * DAY), ['blocked', 'ok']);
  assert.deepEqual(db.all('SELECT addr, addr_at, addr_ok FROM seen_targets WHERE key = ?', k).map((r) => ({ ...r })), [{ addr: '10.0.0.7', addr_at: null, addr_ok: NOW - 10 * DAY }], '꺼진 뒤의 조회는 주소를 지우지 않는다');
});

/* ── 두 방향을 따로 의심한다(3차 고침) ─────────────────────────────────── */

test('꺼진 VM — 꺼진 뒤에 같은 주소의 등록 줄로 바꾼 기록은 그 VM 의 것이 아니다 · 켜져 있을 때(같은 날 끈 것 포함) 바꾼 것은 그대로 · Tools 만 멈춘 VM 도 그대로', async () => {
  const k = 'vm:vcA:vm-7'; const start = async (o, off = 31) => { wipe(); snap([vm('vm-7')]); const b = add({ name: 'app01', host: '10.0.0.7' }); await daily(60, off); snap([vm('vm-7', o)]); return b; };
  let b = await start(OFF); await daily(30, 6); await change(b, 'root', 5); await daily(5, 0); assert.deepEqual(sts(await view(), k, b), ['blocked', 'ok'], '29일째 꺼져 있는 VM 이다 — 바꾼 적이 없는데 ‘난수 적용됨’ 이 됐다(재현)');
  for (const powerState of ['SUSPENDED', 'POWERED_ON']) { b = await start({ ...OFF, powerState }); await daily(30, 6); await change(b, 'root', 5); assert.deepEqual(sts(await view(), k, b), [powerState === 'SUSPENDED' ? 'blocked' : 'ok', 'ok'], powerState); }
  // 보낸 결과를 모르는 채 꺼졌다 — 뒤에 다른 서버로 확인된 변경이 그 답이 되지 않는다
  b = await start(OFF); await L.planValues('op-u1', 'c', [{ key: k, account: 'root', value: 'V#u1', ip: '10.0.0.7' }]); await L.markSent('op-u1', k, 'root'); db.run('UPDATE ledger SET updated_at = ? WHERE key = ?', NOW - 40 * DAY, k); await daily(30, 6); await change(b, 'root', 5); assert.deepEqual(sts(await view(), k, b), ['unknown', 'ok']);
  // 정상 짝 — 바꾸고 며칠 뒤 껐다 · 마지막 적기 다음에 바꾸고 그날 껐다
  b = await start({}, 11); await change(b, 'root', 10.5); await daily(10, 6); snap([vm('vm-7', OFF)]); await daily(5, 0); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok']);
  b = await start({}, 11); await change(b, 'root', 10); snap([vm('vm-7', OFF)]); await daily(10, 0); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok'], '적기는 하루 한 번이다 — 하루 안의 변경은 켜져 있을 때의 것일 수 있다');
  for (const [h, st] of [[24.5, 'ok'], [26, 'blocked']]) { b = await start({}, 11); snap([vm('vm-7', OFF)]); await change(b, 'root', 11 - h / 24); assert.deepEqual(sts(await view(), k, b), [st, 'ok'], `마지막으로 보고 ${h}시간 뒤 — 적기가 조금 밀리는 것까지만 봐준다`); }
  // 그날 교체했다 — 하루 안의 변경이어도, VM 을 마지막으로 본 뒤에 나타난 등록 줄의 것이다
  wipe(); snap([vm('vm-7')]); add({ name: 'other', host: '10.0.0.50' }); await daily(60, 11); snap([vm('vm-7', OFF)]); b = add({ name: 'new-phys', host: '10.0.0.7' }); await view('os', { at: NOW - 10.5 * DAY }); await change(b, 'root', 10.25); await daily(10, 0); assert.deepEqual(sts(await view(), k, b), ['blocked', 'ok']);
  // 둘 다 바꾼 뒤 그 VM 이 꺼져 있던 때의 기록이 하나라도 있으면 확실하지 않다
  b = await start({}, 11); await change(b, 'root', 10.5); snap([vm('vm-7', OFF)]); await change(b, 'svc', 3); assert.deepEqual(sts(await view(), k, b), ['blocked', 'ok']);
});

test('‘마지막으로 본 때’ — 조회도 하루 넘게 낡았으면 올린다(하루 한 번 적기가 멎은 포탈의 정상 짝이 풀리지 않게) · 하루 안이면 쓰지 않는다 · 끊긴 vCenter 의 마지막 목록으로는 올리지 않는다', async () => {
  const k = 'vm:vcA:vm-7'; wipe(); snap([vm('vm-7')]); const b = add({ name: 'app01', host: '10.0.0.7' }); await daily(20, 10); assert.equal(seenOf(k).addr_ok, NOW - 10 * DAY);
  await view('os', { at: NOW - 9.5 * DAY }); assert.equal(seenOf(k).addr_ok, NOW - 10 * DAY); await view('os', { at: NOW - 2 * DAY }); assert.deepEqual(seenOf(k), { addr: '10.0.0.7', addr_at: null, addr_ok: NOW - 2 * DAY });
  await change(b, 'root', 1.5); snap([vm('vm-7', OFF)]); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok']);
  const cut = (vms, st) => { snap(vms); store.snapshot = { ...store.get(), vcenters: [{ ...vcenters[0], ...st }, vcenters[1]] }; };
  for (const st of [{ stale: true }, { status: 'unreachable' }, { status: 'maintenance' }, { status: 'disabled' }, null]) {
    wipe(); snap([vm('vm-7')]); const r = add({ name: 'app01', host: '10.0.0.7' }); await daily(20, 7); if (st) cut([vm('vm-7')], st); else store.snapshot = { ...store.get(), vcenters: [vcenters[1]] }; await daily(6, 4); await view('os', { at: NOW - 2.5 * DAY }); assert.deepEqual([seenOf(k).addr_ok, seenOf(r).addr_ok], [NOW - 7 * DAY, NOW - 2.5 * DAY], JSON.stringify(st));
    await change(r, 'root', 3); snap([vm('vm-7', OFF)]); assert.deepEqual(sts(await view(), k, r), ['blocked', 'ok'], '끊긴 사이 VM 을 끄고 새 서버로 바꿨다 — 마지막 목록이 VM 을 ‘어제도 켜져 있었다’ 로 만들었다');
  }
  // 끊긴 목록에서 처음 본 주소 · 바뀐 주소는 적되(찾을 재료다) ‘본 때’ 로 치지 않는다
  wipe(); snap([vm('vm-7', OFF)]); await view('os', { at: NOW - 20 * DAY }); cut([vm('vm-7')], { stale: true }); await view('os', { at: NOW - 9 * DAY }); assert.deepEqual(seenOf(k), { addr: '10.0.0.7', addr_at: null, addr_ok: null });
  cut([vm('vm-7', { ipAddress: '10.0.0.8' })], { stale: true }); await view('os', { at: NOW - 8 * DAY }); assert.deepEqual(seenOf(k), { addr: '10.0.0.8', addr_at: NOW - 8 * DAY, addr_ok: null });
});

test('교체 전에 미리 등록한 새 서버 — VM 을 바꾼 뒤에 나타난 등록 줄은, 그 VM 을 그 뒤에도 켜진 채로 봤어도 꺼진 VM 의 기록으로 ‘난수 적용됨’ 이 되지 않는다', async () => {
  const k = 'vm:vcA:vm-7'; const v2 = vm('vm-2', { ipAddress: '10.0.0.2' }); const base = async (to) => { wipe(); snap([vm('vm-7'), v2]); add({ name: 'other', host: '10.0.0.50' }); await daily(60, 41); await change(k, 'root', 40, guest); await daily(40, to); };
  await base(8); let n = add({ name: 'new-phys', host: '10.0.0.7' }); await daily(7, 5); assert.deepEqual(sts(await view('os', { at: NOW - 5 * DAY }), k, n), ['ok', 'ok'], 'VM 이 켜져 있는 동안 그 주소는 그 VM 이다'); snap([vm('vm-7', OFF), v2]); await daily(4, 0); assert.deepEqual(sts(await view(), k, n), ['ok', 'none'], '며칠 전에 등록해 두었다');
  await base(7); n = add({ name: 'new-phys', host: '10.0.0.7' }); await daily(6, 6); snap([vm('vm-7', OFF), v2, vm('vm-new', { toolsStatus: 'NOT_INSTALLED', ipAddress: null })]); await daily(5, 0); assert.deepEqual(sts(await view(), k, n), ['ok', 'none'], '교체 전날 등록 · 새 서버는 Tools 없는 VM 이다');
  // VM 의 다른 계정을 등록 뒤에 바꿨어도 — 먼저 바꾼 계정의 기록은 여전히 등록보다 앞의 것이다
  await base(8); n = add({ name: 'new-phys', host: '10.0.0.7' }); await daily(7, 6); await change(k, 'svc', 5, guest); snap([vm('vm-7', OFF), v2]); await daily(4, 0); assert.deepEqual(sts(await view(), k, n), ['ok', 'none']);
  // 견줌 — VM 을 바꾸기 전부터 있던 등록이면 같은 서버다 · 보낸 뒤 결과를 모르는 것도 ‘바꾼 때’ 다
  await base(20); n = add({ name: 'same', host: '10.0.0.7' }); await daily(19, 11); await change(k, 'root', 10, guest); await daily(10, 5); snap([vm('vm-7', OFF), v2]); assert.deepEqual(sts(await view(), k, n), ['ok', 'ok']);
  const at = NOW - 9 * DAY; await L.planValues('op-p1', 'c', [{ key: k, account: 'root', value: 'V#p1', ip: '10.0.0.7' }]); await L.markSent('op-p1', k, 'root'); db.run('UPDATE ledger SET updated_at = ? WHERE key = ?', at, k); assert.deepEqual(sts(await view(), k, n), ['unknown', 'unknown']);
});

test('‘나중 기록’ — 법인이 양쪽에 적혀 있고 다르면 다른 서버의 것이다(사설 대역이 겹친다) · 한쪽이라도 모르거나 같으면 지금처럼 확인을 부탁한다 · 주소가 잠깐 바뀌었다 돌아온 것으로는 풀지 않는다', async () => {
  const k = 'vm:vcA:vm-7'; const start = async (corp, o = {}) => { wipe(); snap([vm('vm-7')]); const x = add({ name: 'x', host: '10.0.0.7', ...o }); await view('os', { at: NOW - 60 * DAY }); await change(k, 'root', 40, { ...guest, corp: 'vcA' }); await change(x, 'root', 30, { method: 'compose', corp }); return x; };
  let x = await start('vcB', { vcenterId: 'vcB' }); assert.deepEqual(sts(await view(), k, x), ['ok', 'other']); BM.removeBmServer(x.slice(3)); assert.deepEqual(sts(await view(), k), ['ok'], '폴란드 서버의 등록을 지우는 순간 서울의 VM 이 ‘결과 확인 필요’ 가 됐다(재현)');
  x = await start('vcB', { vcenterId: 'vcB' }); assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((r) => `bm:${r.id}` === x), host: '10.0.0.200', password: 'New#1' }).ok, true); assert.deepEqual(sts(await view(), k, x), ['ok', 'unknown'], '지우지 않고 주소만 고친 것도 같다');
  for (const corp of ['', 'vcA']) { x = await start(corp); BM.removeBmServer(x.slice(3)); assert.deepEqual([sts(await view(), k), of(await view(), k).accounts[0].why], [['unknown'], 'later-line'], corp || '법인을 모른다'); }
  snap([vm('vm-7', { ipAddress: '172.17.0.1' })]); await view('os', { at: NOW - 15 * DAY }); snap([vm('vm-7')]); await view('os', { at: NOW - 13 * DAY }); assert.deepEqual(sts(await view(), k), ['unknown'], '진짜는 규칙 조합이다 — 주소가 바뀐 때로 풀면 거짓 적용이 된다');
  // 반대쪽 — 등록 줄의 난수 기록 뒤에, 없어진 다른 법인 VM 의 기록이 있다
  for (const [corp, st] of [['vcB', 'ok'], ['vcA', 'unknown'], ['', 'unknown']]) { wipe(); const r = add({ name: 'r', host: '10.0.0.7' }); await change(r, 'root', 40, { corp: 'vcA' }); await change('vm:vcB:vm-1', 'root', 30, { ...guest, method: 'single', corp }); assert.deepEqual(sts(await view(), r), [st], corp || '법인을 모른다'); }
  wipe(); const r = add({ name: 'r', host: '10.0.0.7', vcenterId: '' }); await change(r, 'root', 40); await change('vm:vcB:vm-1', 'root', 30, { ...guest, method: 'single', corp: 'vcB' }); assert.deepEqual(sts(await view(), r), ['unknown'], '이 줄의 법인을 모른다');
});

test('‘나중 기록’ — 보내고 결과를 모르는 채 그 등록을 지워도 앞의 난수 기록만으로 적용됨이 되지 않는다 · 보낸 값도 난수면 그대로 · 다른 서버의 것(포트 · 실행 위치 · 법인 · 계정)이거나 그 뒤에 다시 바꿨으면 그대로', async () => {
  const k = 'vm:vcA:vm-7'; const start = async (o = {}, { account = 'root', ago = 30, mine = 40 } = {}) => { wipe(); snap([vm('vm-7')]); const x = add({ name: 'x', host: '10.0.0.7' }); await view('os', { at: NOW - 60 * DAY }); await change(k, 'root', mine, { ...guest, corp: 'vcA' }); await sent(x, account, ago, o); return x; };
  let x = await start(); assert.deepEqual(sts(await view(), k, x), ['unknown', 'unknown']); BM.removeBmServer(x.slice(3)); let v = await view(); assert.deepEqual([sts(v, k), of(v, k).accounts[0].why], [['unknown'], 'later-line'], '등록을 지우는 순간 ‘적용됨’ 이 됐다(재현)'); assert.match(of(v, k).note, /보내고 결과를 확인하지 못한 기록/);
  for (const [name, st, o, how] of [['회차가 없어 방식을 모른다', 'unknown', { method: '' }], ['난수를 보냈다', 'ok', { method: 'random' }], ['다른 포트의 서버', 'ok', { port: 2222 }], ['다른 엣지의 서버', 'ok', { exec: 'edge:pl' }], ['다른 법인의 서버', 'ok', { corp: 'vcB' }], ['다른 주소', 'ok', { ip: '10.0.0.9' }], ['다른 계정', 'ok', {}, { account: 'svc' }], ['그 뒤에 다시 바꿨다', 'ok', {}, { ago: 41 }]]) { x = await start(o, how); BM.removeBmServer(x.slice(3)); v = await view(); assert.deepEqual(sts(v, k), [st], name); }
  // 한 줄에 둘 다 있다 — 난수로 바꾼 뒤 규칙 조합을 보냈다 · 규칙 조합으로 바꾼 뒤 난수를 보냈다. 난수가 아닌 쪽의 때로 본다
  for (const [first, then, at1, at2, st] of [['random', 'compose', 35, 30, 'unknown'], ['compose', 'random', 35, 30, 'unknown'], ['compose', 'random', 45, 30, 'ok']]) { wipe(); snap([vm('vm-7')]); x = add({ name: 'x', host: '10.0.0.7' }); await change(k, 'root', 40, guest); await change(x, 'root', at1, { method: first }); await sent(x, 'root', at2, { method: then }); BM.removeBmServer(x.slice(3)); assert.deepEqual(sts(await view(), k), [st], `${first} → ${then} ${at1}`); }
  // 지우지 않고 주소만 고쳤다 · 반대쪽(없어진 VM 으로 보낸 것)도 같다
  x = await start(); assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((r) => `bm:${r.id}` === x), host: '10.0.0.200', password: 'New#1' }).ok, true); assert.deepEqual(sts(await view(), k), ['unknown']);
  // 바꾼 뒤 주소를 고치고 새 회차의 예정만 세웠다 — 원장의 주소 칸은 새 주소지만 바꾼 곳은 옛 주소다
  wipe(); snap([vm('vm-7')]); x = add({ name: 'x', host: '10.0.0.7' }); await change(k, 'root', 40, guest); await change(x, 'root', 30, { method: 'compose' }); assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((r) => `bm:${r.id}` === x), host: '10.0.0.200', password: 'New#1' }).ok, true); await L.planValues('op-pl', 'c', [{ key: x, account: 'root', value: 'V#pl', ip: '10.0.0.200' }]); assert.deepEqual(sts(await view(), k), ['unknown']);
  wipe(); const r = add({ name: 'r', host: '10.0.0.7' }); await change(r, 'root', 40, { corp: 'vcA' }); await sent('vm:vcA:gone', 'root', 30, { channel: 'guest', port: 0 }); assert.deepEqual(sts(await view(), r), ['unknown']);
});

test('낡은 법인 칸(지금 목록에 없는 vCenter 번호)은 ‘다른 법인’ 이 아니다 — 같은 서버를 난수가 아닌 비밀번호로 다시 바꾼 기록을 등록이 있을 때도 지운 뒤에도 본다 · 그 줄의 난수 기록으로 적용됨이 되지는 않는다', async () => {
  const k = 'vm:vcA:vm-7'; const start = async (method, vcenterId = 'vcOld') => { wipe(); snap([vm('vm-7')]); const x = add({ name: 'x', host: '10.0.0.7', vcenterId }); await view('os', { at: NOW - 60 * DAY }); return [x, async (ago, o = {}) => change(x, 'root', ago, { method, corp: vcenterId, ...o })]; };
  let [x, put] = await start('compose'); await change(k, 'root', 40, { ...guest, corp: 'vcA' }); await put(30); assert.deepEqual(sts(await view(), k, x), ['other', 'other'], '등록이 있는 동안에도 VM 줄이 옛 난수 기록으로 적용됨이었다');
  BM.removeBmServer(x.slice(3)); assert.deepEqual([sts(await view(), k), of(await view(), k).accounts[0].why], [['unknown'], 'later-line'], '진짜 비밀번호는 규칙 조합이다(재현)');
  // 반대쪽 — 지금 줄의 법인이 낡았다
  [x, put] = await start('random'); await put(40); await change('vm:vcA:gone', 'root', 30, { ...guest, method: 'compose', corp: 'vcA' }); snap([]); assert.deepEqual(sts(await view(), x), ['unknown']);
  // 확실하지 않은 짝이다 — 나쁜 쪽만 받는다(문 닫은 법인의 서버가 남긴 등록일 수 있다)
  [x, put] = await start('random'); await put(30); assert.deepEqual(sts(await view(), k, x), ['none', 'ok']); [x] = await start('random'); await change(k, 'root', 30, { ...guest, corp: 'vcA' }); assert.deepEqual(sts(await view(), k, x), ['ok', 'none']); snap([vm('vm-7', OFF)]); assert.deepEqual(sts(await view(), k, x), ['ok', 'none']);
  const line = (key, corp) => ({ key, corp, family: 'linux', exec: 'local', ip: '10.0.0.7', twin: null, dupOf: '' }); const pairs = (...rows) => [...P.policyPairs(rows, new Map(), { known: (c) => c !== 'vcOld' })].map(([key, q]) => [key, q.unsure]);
  assert.deepEqual([pairs(line('bm:1', 'vcOld'), line('vm:1', 'vcA')), pairs(line('bm:1', 'vcB'), line('vm:1', 'vcA')), pairs(line('bm:1', ''), line('vm:1', 'vcA'))], [[['vm:1', true], ['bm:1', true]], [], [['vm:1', false], ['bm:1', false]]], '줄의 차례와 상관없다');
  // 목록에 있는 다른 법인은 지금처럼 다른 서버다
  [x, put] = await start('compose', 'vcB'); await change(k, 'root', 40, { ...guest, corp: 'vcA' }); await put(30); assert.deepEqual(sts(await view(), k, x), ['ok', 'other']);
});

/* ── 회차가 적어 둔 짝 · 켜진 채 Tools 만 멈춘 VM(3차 마무리) ───────────── */

test('등록 줄로 바꾼 회차가 이 VM 을 짝으로 적어 두었으면 그 기록은 이 VM 의 것이다 — 배포 · 주소 옮김 · 대표 IP 튐 때문에 ‘변경 기록 없음’ 이 되지 않는다 · 짝이 없었거나 다른 VM 이었거나 모르면 지금처럼 받지 않는다', async () => {
  const k = 'vm:vcA:vm-9'; const v1 = vm('vm-1', { ipAddress: '10.0.0.1' }); const start = async (...vms) => { wipe(); snap([v1, ...vms]); add({ name: 'other', host: '10.0.0.50' }); await daily(60, 11); };
  const cases = [[k, 'ok'], [null, 'none'], ['vm:vcA:vm-old', 'none'], [undefined, 'none']];
  for (const [twin, st] of cases) { await start(); snap([v1, vm('vm-9')]); const b = add({ name: 'new01', host: '10.0.0.7' }); await change(b, 'root', 10.5, { twin }); await daily(10, 0); const v = await view(); assert.deepEqual([sts(v, k, b), !!of(v, k).firstSeen], [[st, 'ok'], true], `배포한 날 바꿈 — 처음 적은 때는 그 뒤다(짝 ${twin})`); }
  for (const [twin, st] of cases) { await start(vm('vm-9', { ipAddress: '10.0.0.9' })); const b = add({ name: 'r9', host: '10.0.0.7' }); snap([v1, vm('vm-9')]); await change(b, 'root', 10.5, { twin }); await daily(10, 0); assert.deepEqual(sts(await view(), k, b), [st, 'ok'], `주소를 옮긴 날 바꿈(짝 ${twin})`); }
  for (const [twin, st] of cases) { await start(vm('vm-9')); const b = add({ name: 'r9', host: '10.0.0.7' }); await change(b, 'root', 10.5, { twin }); snap([v1, vm('vm-9', { ipAddress: '172.17.0.1' })]); await daily(10, 10); snap([v1, vm('vm-9')]); await daily(9, 0); assert.deepEqual(sts(await view(), k, b), [st, 'ok'], `대표 IP 가 하루 튀었다(짝 ${twin})`);
    snap([v1, vm('vm-9', OFF)]); assert.deepEqual(sts(await view(), k, b), [st === 'none' ? 'blocked' : st, 'ok'], '끈 뒤에도 같은 답이다'); }
  // 기록이 둘이면 하나라도 이 VM 의 것이 아니면 확실하지 않다 · 이력이 정리돼 회차를 모르면 짐작하지 않는다
  await start(); snap([v1, vm('vm-9')]); const b = add({ name: 'new01', host: '10.0.0.7' }); await change(b, 'root', 10.5, { twin: k }); await change(b, 'svc', 10.4, { twin: k }); await daily(10, 0); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok']);
  await change(b, 'svc', 10.4, { twin: null }); assert.deepEqual(sts(await view(), k, b), ['none', 'ok']); await change(b, 'svc', 10.4, { twin: k }); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok'], '가장 최근 회차의 짝을 본다'); db.run('DELETE FROM ledger_hist'); assert.deepEqual(sts(await view(), k, b), ['none', 'ok']);
  // 두 번 등록된 줄로 바꾼 기록도 그 줄의 회차로 본다
  await start(); snap([v1, vm('vm-9')]); const d1 = add({ name: 'dup-1', host: '10.0.0.7' }); const d2 = add({ name: 'dup-2', host: '10.0.0.7' }); await change(d2, 'root', 10.5, { twin: k }); await daily(10, 0); assert.deepEqual(sts(await view(), k, d1, d2), ['ok', 'ok', 'ok']);
});

test('VM 을 끈 날 같은 등록 줄로 바꾼 새 서버 — 그 회차가 ‘짝이 없다’ 고 적어 두었으면 하루 안이어도 꺼진 VM 의 기록이 아니다 · 짝으로 적혀 있거나 그 칸이 없는 옛 회차는 하루를 봐준다 · 마지막으로 보기 전의 기록에는 적용하지 않는다', async () => {
  const k = 'vm:vcA:vm-7'; const start = async (twin, ago, touch = null) => { wipe(); snap([vm('vm-7')]); const b = add({ name: 'app01', host: '10.0.0.7' }); await daily(60, 11); if (touch != null) await view('os', { at: NOW - touch * DAY }); snap([vm('vm-7', OFF)]); await change(b, 'root', ago, { twin }); await daily(10, 0); return sts(await view(), k, b); };
  assert.deepEqual(await start(null, 10.5), ['blocked', 'ok'], '저녁에 끄고 그날 밤 새 서버를 바꿨다 — 바꾼 적 없는 꺼진 VM 이 ‘난수 적용됨’ 이 됐다(재현)'); assert.deepEqual(await start('vm:vcA:vm-new', 10.5), ['blocked', 'ok'], '새 서버가 VM 이다');
  assert.deepEqual(await start(k, 10.5), ['ok', 'ok'], '켜져 있을 때 만든 회차다'); assert.deepEqual(await start(undefined, 10.5), ['ok', 'ok'], '짝을 적지 않던 옛 회차 — 모른다'); assert.deepEqual(await start(k, 9.5), ['blocked', 'ok'], '하루가 넘으면 회차를 만든 뒤에 끈 것이다');
  const b = await (async () => { await start(null, 10.5); snap([vm('vm-7', { ...OFF, powerState: '' })]); return BM.listBmServers()[0].id; })(); assert.deepEqual(sts(await view(), k, `bm:${b}`), ['ok', 'ok'], '전원 상태를 모르면 의심하지 않는다');
  assert.deepEqual(await start(null, 11.5), ['ok', 'ok'], '바꾼 뒤에도 그 주소에 켜져 있는 것을 봤다(회차를 만들 때 Tools 가 멈춰 있었을 수 있다)'); assert.deepEqual(await start(null, 11), ['ok', 'ok']);
});

test('난수로 바꾼 뒤에 등록한 서버 — VM 이 켜진 채 Tools 만 멈춰도(재부팅) 등록 줄은 그대로 ‘난수 적용됨’ 이다 · 끄거나 · Tools 는 도는데 주소가 없으면(랜선을 뺌) 새 서버일 수 있다 · 마지막으로 본 뒤에 나타난 등록은 그대로 의심한다', async () => {
  const k = 'vm:vcA:vm-7'; const TOOLS = { toolsStatus: 'NOT_RUNNING', ipAddress: null }; const start = async (regAt = 20) => { wipe(); snap([vm('vm-7')]); add({ name: 'other', host: '10.0.0.50' }); await daily(60, 41); await change(k, 'root', 40, guest); await daily(40, regAt + 1); const b = add({ name: 'app-reg', host: '10.0.0.7' }); await daily(regAt, 5); return b; };
  let b = await start(); for (const [name, o, st] of [['켜져 있음', {}, 'ok'], ['Tools 만 멈춤', TOOLS, 'ok'], ['다시 돎', {}, 'ok'], ['꺼짐', OFF, 'none'], ['일시 중지', { ...TOOLS, powerState: 'SUSPENDED' }, 'none'], ['전원 상태를 모름', { ...TOOLS, powerState: '' }, 'none'], ['랜선을 뺌', { ipAddress: null }, 'none']]) { snap([vm('vm-7', o)]); assert.deepEqual(sts(await view('os', { at: NOW - 4.9 * DAY }), k, b), ['ok', st], name); }
  snap([vm('vm-7', TOOLS)]); BM.removeBmServer(b.slice(3)); await daily(4, 3); b = add({ name: 'late', host: '10.0.0.7' }); await daily(2, 0); assert.deepEqual(sts(await view(), k, b), ['ok', 'none'], 'VM 을 마지막으로 본 뒤에 나타난 등록이다');
  // 등록한 날(적기 전) VM 통로로 바꾼 서버도 같다
  wipe(); snap([vm('vm-7')]); add({ name: 'other', host: '10.0.0.50' }); await daily(60, 41); b = add({ name: 'app-reg', host: '10.0.0.7' }); await change(k, 'root', 40.5, guest); await daily(40, 5); snap([vm('vm-7', TOOLS)]); assert.deepEqual(sts(await view('os', { at: NOW - 4.9 * DAY }), k, b), ['ok', 'ok']);
  // 반대쪽 — 바꾼 적 없는 VM 의 랜선을 빼 두고 그 주소의 새 서버를 등록 줄로 바꿨다(Tools 만 멈춘 VM 은 그대로 같은 서버다)
  for (const [o, st] of [[{ ipAddress: null }, 'none'], [TOOLS, 'ok']]) { wipe(); snap([vm('vm-7')]); b = add({ name: 'app01', host: '10.0.0.7' }); await daily(60, 11); snap([vm('vm-7', o)]); await daily(10, 6); await change(b, 'root', 5); const v = await view(); assert.deepEqual([st, of(v, b).status], [of(v, k).status, 'ok']); }
});

test('철거한 서버의 등록이 남아 있고 그 주소를 새로 받은 VM — 바꾼 적이 없으니 ‘변경 기록 없음’ 이고 다시 고를 수 있다 · 등록 줄은 그대로 · 원래 거기 있던 VM · 그 뒤에 바꾼 기록 · 새로 붙인 vCenter 는 그대로', async () => {
  const { policyCanPick } = await import('../../web/src/views/tools/pwrotate/pwText.js'); const k = 'vm:vcA:vm-9'; const v1 = (ip = '10.0.0.1') => vm('vm-1', { ipAddress: ip }); const DOWN = { toolsStatus: 'NOT_RUNNING' };
  const start = async (vms = [v1()]) => { wipe(); snap(vms); const b = add({ name: 'old-phys', host: '10.0.0.7' }); await daily(60, 41); await change(b, 'root', 40); await daily(40, 21); return b; };
  let b = await start(); snap([v1(), vm('vm-9')]); await daily(20, 0); let v = await view(); assert.deepEqual([sts(v, k, b), of(v, k).twin, policyCanPick(of(v, k)), !!of(v, k).firstSeen, v.total.fresh], [['none', 'ok'], null, true, true, 1], '전에는 한 번도 바꾸지 않은 VM 이 ‘난수 적용됨’ 이 되고 고를 수도 없었다(재현)');
  snap([v1(), vm('vm-9', DOWN)]); assert.deepEqual(sts(await view(), k, b), ['blocked', 'ok'], '회차용 짝이 없는 지금 주소의 짝도 같다'); snap([v1(), vm('vm-9', OFF)]); assert.deepEqual(sts(await view(), k, b), ['blocked', 'ok'], '그 뒤에 꺼도 같다');
  snap([v1(), vm('vm-9')]); await change(b, 'root', 10); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok'], 'VM 이 그 주소에 온 뒤에 등록 줄로 바꿨다 — 바뀐 것은 이 VM 이다');
  b = await start(); snap([v1(), vm('vm-9')]); await daily(20, 11); await change(k, 'root', 10, { ...guest, method: 'single' }); assert.deepEqual(sts(await view(), k, b), ['other', 'other'], '등록 줄은 의심하지 않는다 — 지금 그 주소는 그 VM 이다');
  for (const o of [{}, DOWN]) { b = await start(); await change(b, 'root', 30, { method: 'single' }); snap([v1(), vm('vm-9')]); await daily(20, 11); await change(k, 'root', 10, guest); snap([v1(), vm('vm-9', o)]); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok'], `반대로 난수로 바꾼 것도 등록 줄이 받는다 ${JSON.stringify(o)}`); }
  b = await start(); snap([v1('10.0.0.7')]); assert.deepEqual(sts(await view('os', { at: NOW - 20 * DAY }), 'vm:vcA:vm-1', b), ['none', 'ok'], '적기 전의 첫 조회에서도 같다'); await daily(19, 0); assert.deepEqual(sts(await view(), 'vm:vcA:vm-1', b), ['none', 'ok'], '주소를 받은 기존 VM');
  // 원래 그 주소에 있던 VM(같은 서버) · 나중에 붙인 vCenter 의 첫 목록(언제부터 있었는지 모른다)
  b = await start([v1(), vm('vm-9')]); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok']); b = await start([]); snap([v1(), vm('vm-9')]); await daily(20, 0); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok']);
  // 서버의 주소를 옮기며 등록도 함께 고쳤다 — 옛 주소의 기록은 견주지 않는다
  wipe(); snap([vm('vm-9', { ipAddress: '10.0.0.8' })]); const m = add({ name: 'm', host: '10.0.0.8' }); await daily(60, 41); await change(m, 'root', 40, { ip: '10.0.0.8' }); await daily(40, 21); snap([vm('vm-9')]); assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((x) => `bm:${x.id}` === m), host: '10.0.0.7', password: 'New#1' }).ok, true); await daily(20, 6); await change(m, 'svc', 5); assert.deepEqual(sts(await view(), k), ['ok']);
  // 두 번 등록된 서버 — 기록이 둘째 줄에 있어도 같다
  wipe(); snap([v1()]); const d1 = add({ name: 'd1', host: '10.0.0.7' }); const d2 = add({ name: 'd2', host: '10.0.0.7' }); await daily(60, 41); await change(d2, 'root', 40); await daily(40, 21); snap([v1(), vm('vm-9')]); await daily(20, 0); assert.deepEqual(sts(await view(), k, d1, d2), ['none', 'ok', 'ok']);
});

test('같은 서버를 다른 줄로 나중에 단일 비밀번호로 바꾼 뒤 그 등록을 지우거나 서버의 IP 를 옮기면 — 앞의 난수 기록만 보고 ‘적용됨’ 이라 하지 않는다 · 나중 기록이 난수면 그대로 · 다시 바꾸면 풀린다', async () => {
  const k = 'vm:vcA:vm-7'; const start = async (method = 'single', o = {}) => { wipe(); snap([vm('vm-7')]); const b = add({ name: 'reg-7', host: '10.0.0.7', ...(o.port ? { port: o.port } : {}) }); await view('os', { at: NOW - 60 * DAY }); await change(k, 'root', 40, { channel: 'guest', port: 0 }); await change(b, 'root', 20, { method, ...o }); return b; };
  let b = await start(); assert.deepEqual(sts(await view(), k, b), ['other', 'other']); BM.removeBmServer(b.slice(3)); let v = await view(); assert.deepEqual([sts(v, k), of(v, k).accounts[0].why], [['unknown'], 'later-line']); assert.match(of(v, k).note, /다시 바꾸면 이 표시가 사라집니다/); assert.match(P.policyCsv(v), /결과 확인 필요/);
  await change(k, 'root', 1, { channel: 'guest', port: 0 }); assert.deepEqual(sts(await view(), k), ['ok'], '다시 바꾸면 풀린다');
  b = await start('random'); BM.removeBmServer(b.slice(3)); assert.deepEqual(sts(await view(), k), ['ok'], '나중 기록도 난수면 어느 쪽이든 난수다');
  // 서버의 IP 를 옮기고 등록도 고쳤다 — 등록의 나중 기록은 옛 주소의 것이라 버려진다
  b = await start(); snap([vm('vm-7', { ipAddress: '10.0.0.77' })]); assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((x) => `bm:${x.id}` === b), host: '10.0.0.77', password: 'New#1' }).ok, true); assert.deepEqual(sts(await view(), k, b), ['unknown', 'unknown']);
  await change(b, 'root', 1, { ip: '10.0.0.77' }); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok'], '새 주소의 등록 줄로 난수로 바꾸면 풀린다');
  // 다른 서버의 것일 수 있는 기록은 보지 않는다 — 22 가 아닌 포트 · 다른 실행 위치 · 다른 계정
  b = await start('single', { port: 2201 }); BM.removeBmServer(b.slice(3)); assert.deepEqual(sts(await view(), k), ['ok']);
  b = await start(); BM.removeBmServer(b.slice(3)); db.run("UPDATE op_targets SET exec = 'edge:a' WHERE key = ?", b); assert.deepEqual(sts(await view(), k), ['ok']); db.run("UPDATE op_targets SET exec = 'local' WHERE key = ?", b); assert.deepEqual(sts(await view(), k), ['unknown'], '전제 — 실행 위치만 달랐다');
  for (const t of ['ledger', 'ledger_hist']) db.run(`UPDATE ${t} SET account = 'admin' WHERE key = ?`, b); assert.deepEqual(sts(await view(), k), ['ok'], '다른 계정의 기록이다');
  // 그 뒤에 같은 서버의 지금 등록 줄로 난수로 바꿨으면 그것이 답이다 — ‘나중 기록’ 표시는 결과를 모르는 것이 아니다
  b = await start(); BM.removeBmServer(b.slice(3)); const b2 = add({ name: 'reg-7b', host: '10.0.0.7' }); assert.deepEqual(sts(await view(), k), ['unknown']); await change(b2, 'root', 1); assert.deepEqual(sts(await view(), k, b2), ['ok', 'ok']);
});

test('결과를 모르게 된 뒤 같은 서버의 다른 줄로 바꿔 확인까지 끝났으면 그 답이다 · 나중에 보낸 것이 결과를 모르면 모름이다 · 응답에 보낸 때를 싣지 않는다', async () => {
  wipe(); const k = 'vm:vcA:vm-7'; snap([vm('vm-7')]); const b = add({ name: 'p', host: '10.0.0.7' }); await L.planValues('op-u', 'c', [{ key: k, account: 'root', value: 'V#u', ip: '10.0.0.7' }]); await L.markSent('op-u', k, 'root'); const sent = (ago) => db.run('UPDATE ledger SET updated_at = ? WHERE key = ?', NOW - ago * DAY, k);
  sent(10); assert.deepEqual(sts(await view(), k, b), ['unknown', 'unknown']); await change(b, 'root', 5); let v = await view(); assert.deepEqual(sts(v, k, b), ['ok', 'ok'], '전에는 두 줄 모두 계속 ‘결과 확인 필요’ 였다'); assert.equal(JSON.stringify(v).includes('sentAt'), false);
  sent(2); v = await view(); assert.deepEqual(sts(v, k, b), ['unknown', 'unknown'], '확인된 변경보다 나중에 보냈다'); assert.equal(JSON.stringify(v).includes('sentAt'), false);
});

test('SSH 포트가 22 가 아닌 Linux 등록 줄은 같은 주소의 VM 뒤에 있는 다른 서버일 수 있다 — VM 의 난수 기록으로 적용됨이라 하지 않고, 두 줄 모두 나쁜 쪽만 받는다 · Windows 는 포트로 가르지 않는다', async () => {
  wipe(); const k = 'vm:vcA:vm-7'; snap([vm('vm-7')]); const b = add({ name: 'behind', host: '10.0.0.7', port: 2201 }); await change(k, 'root', 5, { channel: 'guest', port: 0 }); for (const o of [{}, { toolsStatus: 'NOT_RUNNING' }, OFF]) { snap([vm('vm-7', o)]); assert.deepEqual(sts(await view(), k, b), ['ok', 'none'], JSON.stringify(o)); }
  snap([vm('vm-7')]); await change(b, 'root', 1, { port: 2201, method: 'single' }); assert.deepEqual(sts(await view(), k, b), ['other', 'other']); await change(b, 'root', 0, { port: 2201 }); assert.deepEqual(sts(await view(), k, b), ['ok', 'ok']);
  // 22번 줄을 바꾼 뒤 포트만 뒤의 서버로 고쳤다 — VM 의 기록을 받아 오지 않는다
  wipe(); snap([vm('vm-7')]); const g = add({ name: 'g', host: '10.0.0.7' }); await change(k, 'root', 5, { channel: 'guest', port: 0 }); await change(g, 'root', 4); assert.deepEqual(sts(await view(), k, g), ['ok', 'ok']); assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((x) => `bm:${x.id}` === g), port: 2201, password: 'New#1' }).ok, true); assert.deepEqual(sts(await view(), k, g), ['ok', 'unknown']);
  wipe(); snap([vm('vm-w', { guestOS: 'Microsoft Windows Server 2022 (64-bit)', ipAddress: '10.0.0.41' })]); const w = add({ name: 'win', host: '10.0.0.41', port: 2222, username: 'Administrator', os: 'windows' }); await change('vm:vcA:vm-w', 'Administrator', 1, { channel: 'guest', port: 0, ip: '10.0.0.41' }); assert.deepEqual(sts(await view(), 'vm:vcA:vm-w', w), ['ok', 'ok']);
});

test('보낸 뒤 결과를 모르는 채 꺼진 VM — 같은 서버의 등록 줄도 ‘결과 확인 필요’ 다(옛 난수로 적용됨이라 하지 않는다) · 줄이 많아도 짝 찾기는 한 번에 끝난다', async () => {
  wipe(); const b = add({ name: 'p', host: '10.0.0.7' }); const k = 'vm:vcA:vm-7'; await change(b, 'root', 5); snap([vm('vm-7')]); await view('os', { at: NOW - 10 * DAY });
  await L.planValues('op-x', 'c', [{ key: k, account: 'root', value: 'V#x', ip: '10.0.0.7' }]); await L.markSent('op-x', k, 'root');
  for (const o of [{}, { toolsStatus: 'NOT_RUNNING' }, OFF]) { snap([vm('vm-7', o)]); assert.deepEqual(sts(await view(), k, b), ['unknown', 'unknown'], JSON.stringify(o)); }
  const n = 20_000; const rows = []; const led = new Map(); const base = { family: 'linux', exec: 'local', corp: 'vcA', channel: 'none', noChannel: 'tools-off', twin: null, dupOf: '' }; const ipOf = (i) => `10.${20 + (i >> 16)}.${(i >> 8) & 255}.${i & 255}`;
  for (let i = 0; i < n; i += 1) { const off = i % 2; rows.push({ ...base, key: `vm:vcA:${i}`, ip: off ? '' : ipOf(i) }, { ...base, key: `bm:${i}`, ip: ipOf(i) }); if (off) led.set(`vm:vcA:${i}`, [{ account: 'root', changedAt: 5, addr: ipOf(i) }]); }
  const cpu = process.cpuUsage(); const m = P.policyPairs(rows, led); const ms = process.cpuUsage(cpu).user / 1000; assert.equal(m.size, n * 2); assert.equal(m.get('bm:1').row.key, 'vm:vcA:1'); assert.ok(ms < 3000, `CPU ${ms}ms`);
});

test('같은 주소로 두 번 등록된 서버(물리 · iDRAC) — 두 줄이 늘 같은 답이다: 어느 줄로 바꿨든 · 둘 다 기록이 없든', async () => {
  wipe(); const a = add({ name: 'dup-a', host: '10.0.0.30' }); const b = add({ name: 'dup-b', host: '10.0.0.30' }); let v = await view(); assert.deepEqual([of(v, b).channel, sts(v, a, b)], ['none', ['none', 'none']], '기록이 없으면 둘 다 ‘변경 기록 없음’ — 그 서버는 바꿀 통로가 있다');
  await change(a, 'root', 3, { ip: '10.0.0.30' }); v = await view(); assert.deepEqual([sts(v, a, b), of(v, b).twin?.key, of(v, a).twin, v.total.ok], [['ok', 'ok'], a, null, 2]);
  await change(b, 'root', 1, { ip: '10.0.0.30', method: 'single' }); assert.deepEqual(sts(await view(), a, b), ['other', 'other'], '등록 순서가 바뀌기 전에 둘째 줄로 바꾼 기록도 그 서버의 기록이다');
  // VM 이기도 한 서버가 두 번 등록됨 — 셋이 같은 답
  snap([vm('vm-3', { ipAddress: '10.0.0.30' })]); await change('vm:vcA:vm-3', 'root', 0, { channel: 'guest', port: 0, ip: '10.0.0.30' }); assert.deepEqual(sts(await view(), a, b, 'vm:vcA:vm-3'), ['ok', 'ok', 'ok']);
  wipe(); assert.equal(REG.importServers([{ id: 'S1', name: 's1', host: '10.9.0.1', username: 'root', password: 'x', vcenterId: 'vcA' }, { id: 'S2', name: 's2', host: 'https://10.9.0.1:443', username: 'root', password: 'x', vcenterId: 'vcA' }, { id: 'S3', name: 's3', host: '10.9.0.1:8443', username: 'root', password: 'x', vcenterId: 'vcA' }], 'replace').ok, true);
  const execMap = new Map([['vcA', { where: 'local' }]]); const { composeTargets } = await import('../src/pwrotate/targets.js'); const rows = composeTargets({ kind: 'idrac', idrac: REG.loadRegistry().map(({ password: _p, ...r }) => r), vcenters, execMap });
  assert.deepEqual(rows.map((r) => r.dupOf || ''), ['', 'idrac:S1', '']); await change('idrac:S1', 'root', 1, { channel: 'idrac', ip: '10.9.0.1' }); v = await view('idrac', { _loaded: { rows, vcenters } }); assert.deepEqual(sts(v, 'idrac:S1', 'idrac:S2', 'idrac:S3'), ['ok', 'ok', 'none'], '포트가 다르면 다른 장비다');
});

test('물리 서버의 SSH 포트만 다른 서버로 고치면 ‘확인 필요’ 다 — 무엇을 할지 말한다 · Windows(WinRM)는 견주지 않는다 · 그때 포트를 모르면 주소만 견준다', async () => {
  wipe(); const a = add({ name: 'nat-a', host: '10.0.0.20', port: 2201 }); await change(a, 'root', 3, { ip: '10.0.0.20', port: 2201 }); assert.equal(sts(await view(), a)[0], 'ok'); const id = a.slice(3);
  const edit = (o) => assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((x) => x.id === id), password: 'Other#2', ...o }).ok, true);
  edit({ port: 2202 }); let v = await view(); assert.deepEqual([sts(v, a)[0], of(v, a).accounts[0].why], ['unknown', 'address']); assert.match(of(v, a).note, /주소나 포트가 바뀌었습니다/); assert.match(of(v, a).note, /다시 바꾸/); assert.doesNotMatch(of(v, a).note, /재검증/, '재검증은 그때의 주소로 가고 원장의 주소를 고치지 않는다 — 풀린다고 말하면 거짓이다');
  edit({ port: 2201 }); assert.equal(sts(await view(), a)[0], 'ok'); edit({ port: 2202 }); await change(a, 'root', 0, { ip: '10.0.0.20', port: 2202 }); assert.equal(sts(await view(), a)[0], 'ok', '다시 바꾸면 풀린다');
  // 그때의 포트를 모르는 줄(회차 기록이 없음 · 포트 칸이 없는 회차) — 주소만 견준다
  const n = add({ name: 'old', host: '10.0.0.21', port: 2222 }); await change(n, 'root', 1, { ip: '10.0.0.21', target: false }); assert.equal(sts(await view(), n)[0], 'ok'); await change(n, 'root', 1, { ip: '10.0.0.21', port: 0 }); assert.equal(sts(await view(), n)[0], 'ok');
  assert.equal(BM.saveBmServer({ ...BM.listBmServers().find((x) => `bm:${x.id}` === n), host: '10.0.0.22', password: 'Other#2' }).ok, true); assert.equal(sts(await view(), n)[0], 'unknown');
  const w = add({ name: 'win', host: '10.0.0.40', port: 22, username: 'Administrator', os: 'windows' }); await change(w, 'Administrator', 1, { ip: '10.0.0.40', channel: 'winrm', port: 5985 }); assert.equal(sts(await view(), w)[0], 'ok', 'WinRM 포트는 설정값이다(5986 ↔ 5985)');
  assert.deepEqual([['bm-linux', 'fd00::1|22', 'fd00::1', 22], ['bm-linux', '[fd00::1]|22', 'FD00::1', 2222], ['bm-linux', `h${'x'.repeat(57)}|22`, `h${'x'.repeat(80)}`, 22], ['bm-linux', `h${'x'.repeat(57)}|22`, `h${'x'.repeat(80)}`, 23], ['bm-linux', '10.0.0.1|0', '10.0.0.1', 23], ['bm-linux', '10.0.0.1|22', '10.0.0.1', 0], ['bm-windows', '10.0.0.1|22', '10.0.0.1', 5986], ['bm-windows', '10.0.0.1|22', '10.0.0.2', 5986], ['vm-linux', '10.0.0.1|22', '10.0.0.1', 23]].map((x) => P.movedFrom(...x)), [false, true, false, true, false, false, false, true, false]);
});

test('그때의 포트를 찾은 줄 · 찾지 못한 줄 모두 한 번만 찾는다(다음 조회는 이력을 읽지 않는다)', async () => {
  wipe(); const a = add({ name: 'a', host: '10.0.0.20', port: 2201 }); await change(a, 'root', 3, { ip: '10.0.0.20', port: 2201 }); const n = add({ name: 'n', host: '10.0.0.21' }); await change(n, 'root', 3, { ip: '10.0.0.21', target: false }); await view();
  assert.deepEqual(db.all('SELECT addr FROM ledger ORDER BY addr').map((r) => r.addr.split('|').slice(1).join('|')), ['10.0.0.20|2201', '10.0.0.21|0']); db.run('DELETE FROM ledger_hist'); assert.deepEqual(sts(await view(), a, n), ['ok', 'ok']);
});

test('Windows 계정 — 대소문자만 다르게 두 번 바꾼 기록은 한 계정이다(나중 것이 답) · 결과를 모르는 쪽이 먼저다 · Linux 는 글자 그대로 · 두 줄 사이에서도 같다', async () => {
  wipe(); const win = { channel: 'winrm', port: 5986, ip: '10.0.0.40' }; const w = add({ name: 'win-1', host: '10.0.0.40', username: 'Administrator', os: 'windows' }); await change(w, 'Administrator', 200, win); await change(w, 'administrator', 1, win);
  let v = await view(); assert.deepEqual([sts(v, w)[0], of(v, w).accounts.map((a) => a.account), of(v, w).changedAt], ['ok', ['administrator'], NOW - DAY]);
  await change(w, 'ADMINISTRATOR', 0.5, { ...win, method: 'single' }); assert.equal(sts(await view(), w)[0], 'other', '나중에 바꾼 쪽이 답이다 — 좋은 쪽이 아니다');
  await L.planValues('op-1', 'c', [{ key: w, account: 'Administrator', value: 'N#1' }]); await L.markSent('op-1', w, 'Administrator'); assert.equal(sts(await view(), w)[0], 'unknown', '보냈는데 결과를 모르는 줄이 먼저다');
  // 주소가 바뀐 옛 기록은 같은 계정의 새 기록을 가리지 않는다
  wipe(); const w2 = add({ name: 'win-2', host: '10.0.0.41', username: 'Administrator', os: 'windows' }); await change(w2, 'Administrator', 9, { ...win, ip: '10.0.0.99' }); await change(w2, 'administrator', 1, { ...win, ip: '10.0.0.41' }); assert.equal(sts(await view(), w2)[0], 'ok');
  const l = add({ name: 'lin', host: '10.0.0.42' }); await change(l, 'Root', 200, { ip: '10.0.0.42' }); await change(l, 'root', 1, { ip: '10.0.0.42' }); v = await view(); assert.deepEqual([sts(v, l)[0], of(v, l).accounts.length], ['old', 2], 'Linux 는 대소문자가 다르면 다른 계정이다');
  // VM 줄과 등록 줄이 다른 표기
  snap([vm('vm-w', { guestOS: 'Microsoft Windows Server 2022 (64-bit)', ipAddress: '10.0.0.41' })]); await change('vm:vcA:vm-w', 'ADMINISTRATOR', 0, { channel: 'guest', port: 0, ip: '10.0.0.41', method: 'single' }); assert.deepEqual(sts(await view(), w2, 'vm:vcA:vm-w'), ['other', 'other']);
  wipe(); const l2 = add({ name: 'lin2', host: '10.0.0.7' }); snap([vm('vm-7')]); await change(l2, 'root', 1); await change('vm:vcA:vm-7', 'Root', 0.5, { channel: 'guest', port: 0, method: 'single' }); v = await view(); assert.deepEqual([sts(v, l2, 'vm:vcA:vm-7'), of(v, l2).accounts.map((a) => a.account).sort()], [['other', 'other'], ['Root', 'root']], '두 줄 사이에서도 Linux 는 다른 계정이다');
});

test('서버 등록부를 읽지 못하면 물리 서버를 세지 못했다고 말한다 — 안내(gaps) · CSV · VM 은 그대로 센다 · iDRAC 화면에는 붙이지 않는다', async () => {
  wipe(); snap([vm('vm-7')]); await change('vm:vcA:vm-7', 'root', 1, { channel: 'guest', port: 0 }); add({ name: 'phys-1', host: '10.0.1.1' }); let v = await view(); assert.deepEqual([v.total.total, v.gaps.map((g) => g.code)], [2, ['none']]);
  const { spawnSync } = await import('node:child_process'); const { pathToFileURL } = await import('node:url'); const at = (p) => JSON.stringify(pathToFileURL(path.join(import.meta.dirname, '../src', p)).href);
  const f = path.join(tmp, 'bm-storage.json'); const keep = fs.readFileSync(f); fs.writeFileSync(f, keep.subarray(0, Math.floor(keep.length / 2)));
  // 손상된 파일은 기동 때 읽힌다 — 새 프로세스에서 실제 정책 조회 · CSV 를 부른다
  const run = (body) => { const r = spawnSync(process.execPath, ['--experimental-sqlite', '--input-type=module', '-e', `console.warn = () => {}; console.error = () => {}; console.log = () => {}; const { store } = await import(${at('store.js')}); store.snapshot = { ...store.get(), vcenters: ${JSON.stringify(vcenters)}, vms: ${JSON.stringify([vm('vm-7')])}, hosts: [] }; const P = await import(${at('pwrotate/policyView.js')}); const out = {}; ${body} process.stdout.write('@@' + JSON.stringify(out)); process.exit(0);`], { env: { ...process.env, CONFIG_DIR: tmp, NODE_NO_WARNINGS: '1' }, encoding: 'utf8', timeout: 60_000 }); const i = String(r.stdout).lastIndexOf('@@'); assert.ok(i >= 0, r.stderr); return JSON.parse(r.stdout.slice(i + 2)); };
  for (const again of [false, true]) {   // 두 번째 기동 — 원본은 보존본으로 옮겨졌고 파일이 없다(그래도 못 읽은 상태다)
    const o = run("const v = await P.policyRows('os'); out.total = v.total.total; out.gap = v.gaps.find((g) => g.code === 'registry') || null; out.empty = v.empty; out.csv = P.policyCsv(v); out.idrac = (await P.policyRows('idrac')).gaps;");
    assert.equal(o.total, 1, `VM 은 그대로 센다(${again})`); assert.equal(o.gap?.text, '서버 등록부를 읽지 못해 물리 서버를 세지 않았습니다'); assert.equal(o.gap.corp, ''); assert.deepEqual(o.empty, ['PL-WAW'], '법인 이름 목록에 섞지 않는다'); assert.match(o.csv, /\r\n,\(물리 서버 전체\),,물리 서버,세지 않음,,,,,,,서버 등록부를 읽지 못해/); assert.deepEqual(o.idrac, []);
  }
});

test('DB 에 쓸 수 없어도 화면을 만든다 — 못 적은 서버가 있으면 ‘새로 보인 서버’ 는 0 이 아니라 모름이다 · 구한 방식 · 주소는 그대로 쓴다 · 콘솔에 남긴다', async () => {
  wipe(); const a = add({ name: 'a', host: '10.0.0.20', port: 2201 }); add({ name: 'pl', host: '10.0.0.50', vcenterId: 'vcB' }); await view('os', { at: NOW - 9 * DAY }); const n = add({ name: 'n', host: '10.0.0.21' }); await view('os', { at: NOW - 8 * DAY }); await change(a, 'root', 1, { ip: '10.0.0.20', port: 2201, addr: false }); db.run('UPDATE ledger SET how = NULL'); snap([vm('vm-b', { ipAddress: '10.0.0.77' })]);
  const c = add({ name: 'c', host: '10.0.0.22' }); db.run('PRAGMA query_only = 1'); let v; let logs;
  try { [v, logs] = await quiet(() => view()); } finally { db.run('PRAGMA query_only = 0'); }
  assert.deepEqual([v.total.total, sts(v, a, n, c), of(v, n).firstSeen, of(v, c).firstSeen], [5, ['ok', 'none', 'none'], NOW - 8 * DAY, null], '이미 적힌 것은 그대로 말한다'); assert.equal(v.total.fresh, null); assert.deepEqual(v.corps.map((x) => [x.corp, x.fresh]), [['vcA', null], ['vcB', 0]], '다 적혀 있는 법인은 안다'); assert.ok(logs.some((x) => /적지 못했습니다/.test(x))); assert.equal(logs.join().includes('V#'), false);
  assert.equal(typeof P.policyCsv(v), 'string'); [v, logs] = await quiet(() => view()); assert.deepEqual([v.total.fresh, of(v, c).firstSeen, logs.length], [2, NOW, 0], '다시 쓸 수 있으면 센다(VM 은 그 출처의 첫 줄이라 새 서버가 아니다)');
  // 처음 본 때를 적지 못한 등록 줄은 꺼진 VM 의 옛 주소로 찾은 짝에서 확실하지 않은 쪽이다 — 언제 나타났는지 모른다
  await change('vm:vcA:vm-b', 'root', 3, { channel: 'guest', port: 0, ip: '10.0.0.77' }); snap([vm('vm-b', OFF)]); const z = add({ name: 'z', host: '10.0.0.77' }); db.run('PRAGMA query_only = 1'); try { [v] = await quiet(() => view()); } finally { db.run('PRAGMA query_only = 0'); } assert.deepEqual(sts(v, 'vm:vcA:vm-b', z), ['ok', 'none']); BM.removeBmServer(z.slice(3));
  // VM 도 같다 — 언제 그 주소에 왔는지 모르는 새 VM 이 철거한 서버의 기록을 받지 않는다
  const y = add({ name: 'y', host: '10.0.0.78' }); await change(y, 'root', 3, { ip: '10.0.0.78' }); await view(); snap([vm('vm-b', OFF), vm('vm-y', { ipAddress: '10.0.0.78' })]); db.run('PRAGMA query_only = 1'); try { [v] = await quiet(() => view()); } finally { db.run('PRAGMA query_only = 0'); } assert.deepEqual(sts(v, 'vm:vcA:vm-y', y), ['none', 'ok']); BM.removeBmServer(y.slice(3)); snap([vm('vm-b', OFF)]);
  // 못 적을 것이 없으면 모름이 아니다
  db.run('PRAGMA query_only = 1'); try { [v] = await quiet(() => view()); } finally { db.run('PRAGMA query_only = 0'); } assert.equal(v.total.fresh, 2); await assert.rejects(async () => { db.run('PRAGMA query_only = 1'); try { await P.noteTargets('os', [{ key: 'bm:zz', corp: 'vcA' }], { at: NOW }); } finally { db.run('PRAGMA query_only = 0'); } }, '하루 한 번 적기는 실패를 숨기지 않는다');
});
