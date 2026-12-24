// 키볼트 단계 3 — 접속 시험이 대상에 **연결하는 사이** 그 대상을 새로 가져왔으면 옛 비밀번호를 보내지 않는다(util/sendGuard.js · keyvault/importApply.js).
//   고치기 전(재현): 대기를 다시 본 것 → 새 값 저장 → 옛 비밀번호 전송. 확인과 전송 사이에 연결 · 키 교환이 있어 왕복이 긴 곳일수록 넓다. 장비가 옛 값으로 거부를 한 번 더 센다.
//   ‘연결하는 사이’ 는 시간이 아니라 시험이 여닫는다: gate(SSH — 연결만 받아 두고 open() 때 잇는다) · door(iDRAC · vCenter — 비밀을 싣지 않은 요청에 답하기 앞). 재는 것은 가짜 장비가 받은 로그인이다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import ssh2 from 'ssh2';
import { Agent } from 'undici';
import { A, APPLY, BM, GW, H, JOB, OPS, PORT, REG, SR, TG, V, all, apply, approve, csv, fakeIdrac, group, hold, holds, mk, mkSan, own, quiet, raw, reset, rowOf, run, uses, vm, world } from './_keyvaultImportKit.js';

const { withSsh, isSshAuthError } = await import('../src/proxy/sshExec.js'); const { guardSend, isWithheld, sendGate } = await import('../src/util/sendGuard.js'); const { loginOnce } = await import('../src/sshaccess/loginOnce.js');
const U = 'svc@corp.example'; const hosts = (pw) => H.seen.filter((x) => x.endsWith(`/${pw}`)).map((x) => x.split(' ')[0]); const guests = (pw) => GW.guest.filter((x) => x.endsWith(`/${pw}`)).map((x) => x.split(' ')[0]);
const file = (xs, pw, o = {}) => csv(...xs.map((x) => own(x, U, pw, o))); const VU = { kind: 'vm-linux' }; const release = () => APPLY.releaseHold(hold().id, { by: 'own' });
const listen = (s, host = '127.0.0.1') => new Promise((r) => { s.listen(0, host, () => r(s.address().port)); });
/** 연결만 받아 두고 open() 할 때 가짜 SSH 로 잇는다. knocked — 첫 연결이 닿은 때. */
const gate = async (t) => {
  let hit; let open; const knocked = new Promise((r) => { hit = r; }); const opened = new Promise((r) => { open = r; }); const socks = new Set(); const keep = (c) => { socks.add(c); c.on('error', () => {}); c.on('close', () => socks.delete(c)); };
  const s = net.createServer(async (c) => { keep(c); hit(); await opened; if (c.destroyed) return; const b = net.connect({ host: c.localAddress, port: PORT }); keep(b); c.pipe(b).pipe(c); }); const port = await listen(s, '0.0.0.0');
  t.after(() => { open(); for (const c of socks) c.destroy(); s.close(); }); return { port, knocked, open };
};
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey;
const take = async (buf, n = 1) => { const b = await apply(buf); assert.equal(b.held, n, b.reason || JSON.stringify(b)); };

/* ── 같은 계정을 여러 대상에 넣는 대기 ────────────────────────── */

test('G1 베어메탈 — 연결하는 사이 그 서버를 새로 가져왔으면 옛 비밀번호를 보내지 않고, 남은 서버로 확인한다', async (t) => {
  const g = await gate(t); reset(); mk('w1', { port: g.port }); mk('w2'); await take(file(['w1', 'w2'], 'Old#1'), 2);
  const p = release(); await g.knocked; await take(file(['w1'], 'New#2')); g.open(); const r = await p;
  assert.deepEqual(hosts('Old#1'), [raw('w2').host], '옛 값은 아직 옛 대기의 것인 서버에만 나간다'); assert.deepEqual([r.ok, r.verified, r.rows, uses('w1'), uses('w2')], [true, true, 1, 'none', `${U}/Old#1`], JSON.stringify(r)); assert.deepEqual(holds().map((h) => h.n), [1], '새로 가져온 대기는 그대로 기다린다');
});

test('G1b 보내지 않고 끊은 것은 시도로 세지 않는다 — 앞의 세 대가 모두 그 사이 바뀌어도 넷째 서버로 확인한다', async (t) => {
  reset(); const gs = []; for (let i = 0; i < 3; i += 1) { gs.push(await gate(t)); mk(`w${i}`, { port: gs[i].port }); } mk('w3'); await take(file(['w0', 'w1', 'w2', 'w3'], 'Old#1'), 4); const p = release();
  for (const [i, g] of gs.entries()) { await Promise.race([g.knocked, p]); await take(file([`w${i}`], 'New#2')); g.open(); } const r = await p; assert.deepEqual([hosts('Old#1'), r.ok, r.rows], [[raw('w3').host], true, 1], JSON.stringify(r));
});

test('G2 연결하는 사이 모두 새로 가져왔으면(대기가 없어졌으면) 아무 데도 보내지 않는다 — 지운 것도 같다', async (t) => {
  for (const [what, change] of [['새로 가져옴', () => take(file(['w1', 'w2'], 'New#2'), 2)], ['지움', async () => { assert.equal(A.dropHolds([hold().id], { by: 'own' }).ok, true); }]]) {
    const g = await gate(t); reset(); mk('w1', { port: g.port }); mk('w2'); await take(file(['w1', 'w2'], 'Old#1'), 2); const p = release(); await g.knocked; await change(); g.open(); const r = await p;
    assert.deepEqual([H.seen, r.ok, r.kind], [[], false, 'hold-gone'], `${what} — ${JSON.stringify(r)}`);
  }
});

test('G2b 연결하는 사이 화면에서 그 서버의 계정을 바꿨으면 — 대기는 남아 있어도 그 서버에는 보내지 않는다(계정 이름이 같고 비밀번호만 바뀐 것도)', async (t) => {
  for (const [n, name, sent, want] of [[2, 'else', 1, [true, undefined]], [1, 'else', 0, [false, 'moved']], [2, U, 1, [true, undefined]]]) {
    const g = await gate(t); reset(); mk('w1', { port: g.port, username: U, password: 'Was#0' }); if (n > 1) mk('w2'); await take(file(['w1', 'w2'].slice(0, n), 'Old#1'), n); const p = release(); await g.knocked;
    const { ref, expectAddr } = await rowOf('w1'); const b = await TG.saveTargetAccount({ ref, expectAddr, input: { auth: 'password', username: name, password: 'Else#2' }, verify: false, by: 'own' }); assert.equal(b.ok, true, b.reason); g.open(); const r = await p;
    assert.deepEqual([hosts('Old#1'), r.ok, r.ok ? undefined : r.kind || r.code], [sent ? [raw('w2').host] : [], ...want], `${n} ${name} — ${JSON.stringify(r)}`); assert.equal(uses('w1'), `${name}/Else#2`);
  }
});

test('G3 SAN 스위치(SSH) — 같은 규칙', async (t) => {
  const g = await gate(t); reset(); mkSan('n1', '127.0.8.81', { sshPort: g.port }); mkSan('n2', '127.0.8.82'); const N = { kind: 'network' }; await take(file(['n1', 'n2'], 'Old#1', N), 2);
  const p = release(); await g.knocked; await take(file(['n1'], 'New#2', N)); g.open(); const r = await p; assert.deepEqual([hosts('Old#1'), r.ok, r.rows], [['127.0.8.82'], true, 1], JSON.stringify(r));
});

test('G4 VM — vCenter 에 붙는 사이 바뀌었으면 게스트에 보내지 않는다', async () => {
  reset(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2)]); await take(file(['vcA-g1', 'vcA-g2'], 'Old#1', VU), 2);
  GW.door = () => take(file(['vcA-g1'], 'New#2', VU)); const r = await release(); assert.deepEqual([guests('Old#1'), r.ok, r.rows], [['vm-2'], true, 1], JSON.stringify(r));
});

test('G5 iDRAC — 방식을 묻는 사이 바뀌었으면 비밀번호를 싣지 않는다', async () => {
  reset(); const [a, b] = [await fakeIdrac(() => 'Old#1'), await fakeIdrac(() => 'Old#1')]; for (const [id, x] of [['i0', a], ['i1', b]]) REG.addServer({ id, name: id, host: x.host, username: 'root', password: 'Was#0', datacenterId: 'dca' }); V.invalidate(); const I = { kind: 'idrac' }; await take(file(['i0', 'i1'], 'Old#1', I), 2);
  a.door = () => take(file(['i0'], 'New#2', I)); const r = await release(); assert.equal(a.door, null, '전제 — 방식을 묻는 요청이 왔다'); assert.deepEqual([a.pws.filter((x) => x === 'Old#1').length, b.pws[0], r.ok, r.rows], [0, 'Old#1', true, 1], JSON.stringify(r));
});

/* ── 구분 전체 · 묶음의 대기 ──────────────────────────────────── */

test('G6 구분 전체 · 묶음 — 연결하는 사이 같은 자리를 새로 가져왔으면 옛 계정을 보내지 않는다(베어메탈 · VM · iDRAC)', async (t) => {
  for (const [what, line] of [['구분 전체', (pw) => all('gmon', pw, '폴란드')], ['묶음', (pw) => group('vCenter A', 'gmon', pw, { kind: 'bm-linux' })]]) {
    const g = await gate(t); reset(); mk('k1', { port: g.port }); approve('k1'); await take(csv(line('Old#1'))); const p = release(); await g.knocked; await take(csv(line('New#2'))); g.open(); const r = await p; assert.deepEqual([H.seen, r.ok, r.kind], [[], false, 'hold-gone'], `${what} — ${JSON.stringify(r)}`);
  }
  reset(); world([['vcA'], ['vcK']], [vm('vcA', 1)]); const VG = (pw) => csv(group('vCenter A', 'monitor', pw)); await take(VG('Old#1')); GW.door = () => take(VG('New#2')); let r = await release(); assert.deepEqual([GW.guest, r.ok, r.kind], [[], false, 'hold-gone'], JSON.stringify(r));
  reset(); const x = await fakeIdrac(() => 'Old#1'); const rid = SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#0', enabled: false }).id; t.after(() => SR.removeScanRanges(rid));
  REG.addServer({ id: 'i0', name: 'i0', host: x.host, username: 'root', password: 'Rng#0', scanRangeId: rid, datacenterId: 'dca' }); V.invalidate(); const gid = (await TG.groupChoices({ corp: 'dca', kind: 'idrac' })).groups[0]?.groupId; assert.ok(gid, '전제 — 대역 묶음'); const IG = (pw) => csv(group(gid, 'root', pw, { kind: 'idrac' }));
  await take(IG('Old#1')); x.door = () => take(IG('New#2')); r = await release(); assert.equal(x.door, null, '전제 — 방식을 묻는 요청이 왔다'); assert.deepEqual([x.pws, r.ok, r.kind], [[], false, 'hold-gone'], JSON.stringify(r));
});

/** 저장된 자리를 화면에서 바꾼다 — 구분 전체(폴란드 × Linux 서버). */
const kindInput = (pw, o = {}) => ({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'gmon', password: pw, ...o });
const kindSave = async (pw, on) => { const a = A.acctFor('dca', 'bm-linux'); const r = await OPS.saveKindAccount({ input: kindInput(pw, a ? { id: a.id, updatedAt: a.updatedAt } : {}), verifyServerId: raw(on).id, by: 'own' }); assert.equal(r.ok, true, r.reason); };
/** 대역 하나와 그 안의 장비 하나. */
const range = async (t, x) => {
  const rid = SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: 'Rng#0', enabled: false }).id; t.after(() => SR.removeScanRanges(rid));
  REG.addServer({ id: 'i0', name: 'i0', host: x.host, username: 'root', password: 'Rng#0', scanRangeId: rid, datacenterId: 'dca' }); V.invalidate(); return { rid, gid: (await TG.groupChoices({ corp: 'dca', kind: 'idrac' })).groups[0].groupId };
};

test('G7 구분 전체 · 묶음 — 연결하는 사이 화면에서 그 자리의 계정을 바꿨으면 옛 값을 보내지 않고, 대기는 거부로 굳지 않는다', async (t) => {
  const g = await gate(t); reset(); mk('k1', { port: g.port }); mk('k2'); approve('k1'); approve('k2'); await kindSave('Was#0', 'k2'); await take(csv(all('gmon', 'Old#1', '폴란드'))); H.seen.length = 0; const p = release(); await g.knocked; await kindSave('Screen#9', 'k2'); g.open(); let r = await p;
  assert.deepEqual([hosts('Old#1'), r.ok, r.kind, holds().map((h) => h.rejected)], [[], false, 'moved', [false]], JSON.stringify(r)); assert.match(r.reason, /구분 전체 계정이 바뀌었습니다/); assert.equal(uses('k1'), 'gmon/Screen#9');
  reset(); let good = 'Rng#0'; const x = await fakeIdrac(() => good); const { rid, gid } = await range(t, x); await take(csv(group(gid, 'root', 'Old#1', { kind: 'idrac' })));
  x.door = () => { good = 'Screen#9'; SR.saveScanRanges({ id: rid, datacenterId: 'dca', service: 'svc', ranges: ['10.71.0.0/24'], username: 'root', password: good, enabled: false }); }; r = await release();
  assert.equal(x.door, null, '전제 — 방식을 묻는 요청이 왔다'); assert.deepEqual([x.pws, r.ok, r.kind, holds().map((h) => h.rejected)], [[], false, 'moved', [false]], JSON.stringify(r)); assert.match(r.reason, /묶음의 계정이 바뀌었습니다/);
});

test('G8 구분 전체 · 묶음 — 붙어 보던 대상에 전용 계정을 새로 가져왔으면(바로 저장됐든 기다리든) 그 대상에는 보내지 않고 다른 대상으로 확인한다. 아직 두드리지 않은 후보도 같다', async (t) => {
  // 묶음은 vCenter K 에 — 저장된 묶음 계정은 reset 이 지우지 않아 뒤의 시험(vCenter A)에 걸리지 않게
  const P = ['vcA', '폴란드', 'dca']; const K = ['vcK', '한국', 'dcb']; const both = ([, , dc]) => { approve('k1', dc); approve('k2', dc); };
  for (const [what, line, [vc, corp, dc], ready] of [['구분 전체', all('gmon', 'Old#1', '폴란드'), P, both], ['승인을 기다리는 서버', all('gmon', 'Old#1', '폴란드'), P, () => {}], ['묶음', group('vCenter K', 'gmon', 'Old#1', { kind: 'bm-linux', corp: '한국' }), K, both]]) for (const wait of [true, false]) {
    const g = await gate(t); reset(); mk('k1', { port: g.port, vcenterId: vc }); mk('k2', { vcenterId: vc }); mk('z', { vcenterId: vc === 'vcA' ? 'vcK' : 'vcA' }); ready([vc, corp, dc]); await take(csv(line)); const id = hold().id; const p = APPLY.releaseHold(id, { by: 'own' }); await g.knocked;
    const b = await apply(wait ? csv(own('k1', U, 'New#2', { corp }), own('z', U, 'New#2', { corp: corp === '한국' ? '폴란드' : '한국' })) : csv(own('k1', 'root', 'New#2', { corp }))); assert.deepEqual([b.held, b.saved], wait ? [2, 0] : [0, 1], `전제 — ${JSON.stringify(b)}`); g.open(); const r = await p;
    assert.deepEqual([[...new Set(hosts('Old#1'))], r.ok, r.verified, holds().map((h) => h.scope)], [[raw('k2').host], true, true, wait ? ['many'] : []], `${what} ${wait} — ${JSON.stringify(r)}`);
  }
  const g = await gate(t); reset(); mk('k1', { port: g.port }); mk('k2'); approve('k1'); approve('k2'); await take(csv(all('gmon', 'Old#1', '폴란드'))); const id = hold().id; const p = APPLY.releaseHold(id, { by: 'own' }); await g.knocked; await take(file(['k1', 'k2'], 'New#2'), 2); g.open(); const r = await p;
  assert.deepEqual([H.seen, r.ok, r.kind, holds().find((h) => h.id === id)?.rejected], [[], false, 'slipped', false], JSON.stringify(r)); assert.match(r.reason, /다시 시험하세요/);
});

/** 첫 연결(저장 앞의 확인)은 그대로 잇고, 둘째 연결(승인 앞의 확인)부터 붙잡는다. */
const second = async (t) => { const g = await gate(t); let n = 0; const s = net.createServer((c) => { n += 1; const b = net.connect({ host: c.localAddress, port: n === 1 ? PORT : g.port }); for (const x of [c, b]) x.on('error', () => {}); c.pipe(b).pipe(c); }); const port = await listen(s, '0.0.0.0'); t.after(() => s.close()); return { ...g, port }; };
test('G9 승인 단계의 로그인도 — 연결하는 사이 대기를 지웠거나, 계정을 새로 가져왔거나 고쳤거나, 그 서버에 전용 계정을 가져왔으면 보내지 않고 승인하지 않는다', async (t) => {
  for (const [what, change, kind, now = 'none'] of [
    ['지움', () => { assert.equal(A.dropHolds([hold().id], { by: 'own' }).ok, true); }, 'hold-gone'], ['새로 가져옴', () => take(csv(all('gmon', 'New#2', '폴란드'))), 'hold-gone'],
    ['계정을 고침', () => { const a = A.acctFor('dca', 'bm-linux'); assert.equal(A.putAcct({ ...a, password: 'Else#3' }, { by: 'own', pwChanged: true }).ok, true); }, 'slipped'], ['전용 계정', () => take(file(['k1', 'k9'], 'New#2'), 2), 'slipped'], ['전용 계정(바로 저장)', async () => { assert.equal((await apply(csv(own('k1', 'root', 'New#2')))).saved, 1); }, 'slipped', 'root/New#2']]) {
    const g = await second(t); reset(); mk('k1', { port: g.port }); mk('k9', { username: 'root', password: 'Own#0' }); await take(csv(all('gmon', 'Old#1', '폴란드'))); const id = hold().id; const p = APPLY.releaseHold(id, { by: 'own' }); await Promise.race([g.knocked, p]); assert.equal(A.openHold(id).item?.phase, 'approve', `${what} — 전제: 저장은 됐고 승인만 남았다`);
    await change(); g.open(); const r = await p; assert.deepEqual([hosts('Old#1').length, r.ok, r.saved, r.kind, uses('k1')], [1, false, true, kind, now], `${what} — ${JSON.stringify(r)}`); const left = holds().find((h) => h.id === id); assert.equal(left?.rejected || false, false, what);
  }
});

test('G9b 승인 앞의 로그인이 통한 뒤에라도, 승인할 서버에 그 사이 전용 계정을 가져왔으면 한 대도 승인하지 않는다 — 다시 누르면 그 서버를 빼고 승인한다', async () => {
  reset(); mk('k1'); mk('k2'); mk('k9', { username: 'root', password: 'Own#0' }); await take(csv(all('gmon', 'Old#1', '폴란드'))); const id = hold().id; let other = ''; H.hook = () => { H.hook = async (ip) => { other = ['k1', 'k2'].find((x) => raw(x).host !== ip); await take(file([other, 'k9'], 'New#2'), 2); }; };
  let r = await APPLY.releaseHold(id, { by: 'own' }); assert.ok(other, '전제 — 승인 앞의 로그인이 있었다'); assert.deepEqual([r.ok, r.saved, r.code, r.kind, uses('k1'), uses('k2')], [false, true, 'slipped', 'slipped', 'none', 'none'], JSON.stringify(r)); r = await APPLY.releaseHold(id, { by: 'own' }); const first = other === 'k1' ? 'k2' : 'k1'; assert.deepEqual([r.ok, r.approved, uses(first), uses(other)], [true, 1, 'gmon/Old#1', 'none'], JSON.stringify(r));
});

/* ── 보내지 않을 까닭이 아닌 것 · 보낸 뒤에 멈춘 것 ───────────── */

test('G10 연결하는 사이 만료일 · 메모만 고쳤으면 그대로 보내 확인하고 저장한다', async (t) => {
  const g = await gate(t); reset(); mk('w1', { port: g.port, username: U, password: 'Was#0' }); await take(file(['w1'], 'Old#1')); const p = release(); await g.knocked; const { ref, expectAddr } = await rowOf('w1');
  const m = await TG.saveTargetAccount({ ref, expectAddr, input: { auth: 'password', username: U, note: '담당자 메모' }, verify: false, by: 'own' }); assert.equal(m.ok, true, m.reason); g.open(); const r = await p; assert.deepEqual([hosts('Old#1'), H.links.length, r.ok, r.verified, uses('w1')], [[raw('w1').host], 1, true, true, `${U}/Old#1`], JSON.stringify(r));
});

test('G10b 연결하는 사이 바뀐 것이 이 대기와 무관한 칸(파일이 정하지 않은 허용 기능)이면 — 한 번 더 붙어 확인하고 고친 기능 그대로 저장한다. 또 바뀌면 보내지 않고 그렇게 말한다', async (t) => {
  for (const twice of [false, true]) {
    let hit; let port = 0; let n = 0; const open = []; let knocked = new Promise((r) => { hit = r; }); const s = net.createServer((c) => { n += 1; c.on('error', () => {}); open.push(() => { const b = net.connect({ host: c.localAddress, port: PORT }); b.on('error', () => {}); c.pipe(b).pipe(c); }); hit(); }); port = await listen(s, '0.0.0.0'); t.after(() => s.close());   // 붙을 때마다 붙잡는다
    reset(); mk('w1', { port, username: U, password: 'Was#0', });
    const feat = async (xs) => { const { ref, expectAddr } = await rowOf('w1'); const b = await TG.saveTargetAccount({ ref, expectAddr, input: { auth: 'password', username: U, features: xs }, verify: false, by: 'own' }); assert.equal(b.ok, true, b.reason); }; await feat(['bm-usage', 'bm-storage']); await take(file(['w1'], 'Old#1')); const p = release(); await knocked; knocked = new Promise((r) => { hit = r; }); await feat(['bm-usage']); open[0](); await Promise.race([knocked, p]); if (twice) await feat(['bm-storage']); open[1]?.(); const r = await p;
    assert.deepEqual([n, hosts('Old#1').length, r.ok, r.ok ? 'saved' : r.kind, raw('w1').ownFeatures], twice ? [2, 0, false, 'slipped', ['bm-storage']] : [2, 1, true, 'saved', ['bm-usage']], JSON.stringify(r));
  }
});

/** 세션 주소가 없는 판(404)의 OME — 세션 요청에 답하기 앞에서 door 를 부른다. got = 비밀번호를 실은 요청. */
const oldOme = async (t) => {
  const h = { got: [], door: null }; const s = http.createServer(async (q, r) => { let b = ''; for await (const d of q) b += d; const basic = String(q.headers.authorization || '').replace(/^Basic /, ''); if (q.method === 'POST') { h.got.push(`POST ${JSON.parse(b).Password}`); const f = h.door; h.door = null; if (f) await f(); r.writeHead(404); return r.end('{}'); } if (basic) h.got.push(`GET ${Buffer.from(basic, 'base64').toString().split(':')[1]}`); r.writeHead(401); return r.end('{}'); });
  h.host = `http://127.0.0.1:${await listen(s)}`; t.after(() => { s.closeAllConnections(); s.close(); }); return h;
};
test('G11 OME — 세션 만들기가 404 라 Basic 으로 다시 보내려던 때 바뀌었으면 다시 보내지 않는다. 이미 한 번 보냈으니 다른 장비에도 보내지 않는다', async (t) => {
  reset(); const a = await oldOme(t); const b = await oldOme(t); for (const [id, x] of [['o0', a], ['o1', b]]) REG.addServer({ id, name: id, type: 'ome', host: x.host, username: 'root', password: 'Was#0', datacenterId: 'dca' }); V.invalidate(); const I = { kind: 'idrac' }; await take(file(['o0', 'o1'], 'Old#1', I), 2);
  let hit = ''; const [da, db] = ['o0', 'o1'].map((id) => async () => { hit = id; await take(file([id], 'New#2', I)); }); a.door = da; b.door = db; const r = await release(); assert.deepEqual([[...a.got, ...b.got], r.ok, r.passwordSent, holds().map((h) => h.rejected)], [['POST Old#1'], false, true, [false, false]], `${hit} ${JSON.stringify(r)}`); assert.match(r.reason, /거부였을 수 있어/);
});

test('G12 k-i 로 두 번 묻는 서버 — 첫 답을 보낸 뒤 바뀌었으면 둘째 답은 보내지 않고, 다른 서버에도 보내지 않는다', async (t) => {
  reset(); const got = []; let f = null; const s = new ssh2.Server({ hostKeys: [pem()] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => { if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']); return x.prompt([{ prompt: 'Password:', echo: false }], async (a) => { got.push(a[0]); const g = f; f = null; if (g) await g(c._sock.localAddress); x.prompt([{ prompt: 'Password:', echo: false }], (b) => { got.push(b[0]); x.reject(['keyboard-interactive']); }); }); }); }); const port = await listen(s, '0.0.0.0'); t.after(() => s.close());
  mk('w1', { port }); mk('w2', { port }); await take(file(['w1', 'w2'], 'Old#1'), 2); f = (ip) => take(file([ip.endsWith(raw('w1').host) ? 'w1' : 'w2'], 'New#2')); const r = await release(); assert.deepEqual([got, r.ok, r.passwordSent, holds().map((h) => h.rejected)], [['Old#1'], false, true, [false, false]], JSON.stringify(r));
});

/* ── 바로 저장한 대상의 접속 시험 ─────────────────────────────── */

test('G13 저장된 값의 접속 시험 — 연결하는 사이 그 대상을 새로 가져왔으면 옛 값을 보내지 않고, 새 값을 ‘거부됨’ 으로 만들지 않는다(베어메탈 · SAN · iDRAC · VM)', async (t) => {
  const L = (name, pw, kind) => csv(own(name, 'root', pw, { kind })); const now = async (buf) => { const b = await apply(buf); assert.equal(b.saved, 1, b.reason || JSON.stringify(b)); }; const no1 = (_a, _b, p) => p !== 'Old#1'; const row = (j) => j.results.map((y) => [y.result, y.kind]);
  let g = await gate(t); reset(); H.ok = no1; mk('w1', { port: g.port }); await now(L('w1', 'Old#1', 'bm-linux')); let s = await JOB.startTest({ by: 'own' }); await g.knocked; await now(L('w1', 'New#2', 'bm-linux')); g.open(); assert.deepEqual([row(await s.finished), H.seen], [[['skipped', 'slipped']], []]); assert.equal(uses('w1'), 'root/New#2');
  s = await run(); assert.deepEqual([s.ok, H.seen], [1, [`${raw('w1').host} root/New#2`]], JSON.stringify(s)); assert.equal((await rowOf('w1')).state, 'ok', '새 값으로 다시 시험하면 확인된다');
  g = await gate(t); reset(); H.ok = no1; mkSan('n1', '127.0.8.91', { sshPort: g.port }); await now(L('n1', 'Old#1', 'network')); s = await JOB.startTest({ by: 'own' }); await g.knocked; await now(L('n1', 'New#2', 'network')); g.open(); assert.deepEqual([row(await s.finished), H.seen], [[['skipped', 'slipped']], []]);
  reset(); const x = await fakeIdrac(() => 'New#2'); REG.addServer({ id: 'i0', name: 'i0', host: x.host, username: 'root', password: 'Was#0', datacenterId: 'dca' }); V.invalidate(); await now(L('i0', 'Old#1', 'idrac')); x.door = () => now(L('i0', 'New#2', 'idrac')); s = await run(); assert.equal(x.door, null, '전제 — 방식을 묻는 요청이 왔다'); assert.deepEqual([row(s), x.pws], [[['skipped', 'slipped']], []]);
  reset(); world([['vcA'], ['vcK']], [vm('vcA', 1)]); await now(L('vcA-g1', 'Old#1', 'vm-linux')); GW.door = () => now(L('vcA-g1', 'New#2', 'vm-linux')); s = await run(); assert.deepEqual([row(s), GW.guest], [[['skipped', 'slipped']], []]);
});

test('G14 저장된 값의 접속 시험 — 새 값이 바로 저장되지 않고 대기로 들어와도 옛 값을 보내지 않는다: 연결하는 사이 · 줄에서 차례를 기다리는 사이 · 대기를 저장한 뒤 이어 시험하는 사이', async (t) => {
  const no1 = (_a, _b, p) => p !== 'Old#1'; const old = (xs, kind = 'bm-linux') => csv(...xs.map((x) => own(x, 'root', 'Old#1', { kind }))); const slip = (j) => { const xs = j.results.filter((y) => y.kind === 'slipped'); for (const y of xs) { assert.equal(y.result, 'skipped'); assert.match(y.reason, /새 계정을 가져와 앞의 비밀번호는 보내지 않았습니다/); } return xs.map((y) => y.name).sort(); };
  // 연결하는 사이
  let g = await gate(t); reset(); H.ok = no1; mk('w1', { port: g.port }); mk('w2'); assert.equal((await apply(old(['w1']))).saved, 1); let s = await JOB.startTest({ by: 'own' }); await g.knocked; await take(file(['w1', 'w2'], 'New#2'), 2); g.open(); let j = await s.finished;
  assert.deepEqual([slip(j), j.done, j.total, H.seen], [['w1'], 1, 1, []], JSON.stringify(j)); j = await run(); assert.deepEqual([j.ok, hosts('Old#1'), uses('w1'), uses('w2')], [2, [], `${U}/New#2`, `${U}/New#2`], `다시 누르면 새 값으로 — ${JSON.stringify(j)}`);
  // 줄에서 기다리는 사이 — w1 이 붙잡혀 있는 동안 같은 계정의 뒤 행은 나가지 않는다
  g = await gate(t); reset(); H.ok = no1; mk('w1', { port: g.port }); mk('w2'); mk('w3'); assert.equal((await apply(old(['w1', 'w2']))).saved, 2); s = await JOB.startTest({ by: 'own' }); await g.knocked; await take(file(['w2', 'w3'], 'New#2'), 2); g.open(); j = await s.finished;
  assert.deepEqual([slip(j), j.done, j.total, hosts('Old#1'), H.links.filter((x) => String(x).includes(raw('w2').host))], [['w2'], 2, 2, [raw('w1').host], []], `붙지도 않는다 — ${JSON.stringify(j)}`); assert.deepEqual(holds().map((h) => [h.n, h.rejected]), [[2, false]], '새 대기는 그대로');
  // 대기를 저장한 뒤 이어 시험하는 사이
  g = await gate(t); reset(); mk('w1'); mk('w2', { port: g.port }); mk('w3'); await take(file(['w1', 'w2'], 'Old#1'), 2); s = await JOB.startTest({ by: 'own' }); await g.knocked; await take(file(['w2', 'w3'], 'New#2'), 2); g.open(); j = await s.finished;
  assert.deepEqual([slip(j), j.done, j.total, j.ok, hosts('Old#1')], [['w2'], 2, 2, 1, [raw('w1').host]], JSON.stringify(j));
  // iDRAC — 방식을 묻는 사이
  reset(); const I = { kind: 'idrac' }; const x = await fakeIdrac(() => 'New#2'); const y = await fakeIdrac(() => 'New#2'); for (const [id, z] of [['i0', x], ['i1', y]]) REG.addServer({ id, name: id, host: z.host, username: 'root', password: 'Was#0', datacenterId: 'dca' }); V.invalidate(); assert.equal((await apply(old(['i0'], 'idrac'))).saved, 1); x.door = () => take(file(['i0', 'i1'], 'New#2', I), 2); j = await run(); assert.deepEqual([slip(j), x.door, x.pws], [['i0'], null, []], JSON.stringify(j));
});

test('G14b 시작할 때 이미 있던 대기는 다르다 — 거부돼 굳은 새 값의 대상은 저장된 값을 그대로 시험한다(막으면 언제까지나 시험할 수 없다)', async () => {
  reset(); H.ok = (_a, _b, p) => p === 'Old#1'; mk('w1'); mk('w2'); assert.equal((await apply(csv(own('w1', 'root', 'Old#1')))).saved, 1); await take(file(['w1', 'w2'], 'New#2'), 2); await run(); assert.deepEqual(holds().map((h) => h.rejected), [true], '전제 — 새 값은 거부돼 굳었다'); H.seen.length = 0;
  const j = await run(); assert.deepEqual([j.ok, H.seen], [1, [`${raw('w1').host} root/Old#1`]], JSON.stringify(j));
});

test('G14c 시작할 때 목록을 읽는 사이에 들어온 대기도 새 값이다 — 그 대상에 옛 값을 보내지 않는다', async () => {
  reset(); H.ok = (_a, _b, p) => p !== 'Old#1'; mk('w1'); assert.equal((await apply(csv(own('w1', 'root', 'Old#1')))).saved, 1); const refs = [`bm:${raw('w1').id}`]; const place = 'm:0011223344556677';
  const p = JOB.startTest({ by: 'own' });   // 대기 목록은 여기서 이미 읽었고, 대상 목록을 읽는 중이다 — 아래는 동기라 그 사이에 들어간다
  const put = A.putImport({ holds: [{ place, info: { scope: 'many', corp: 'dca', corpName: '폴란드', kind: 'bm-linux', kindName: '베어메탈', base: '', family: '', groupId: '', group: '', who: U, auth: 'password', line: 2, first: 'w1', refs, names: ['w1'] }, item: { place, scope: 'many', phase: 'save', password: 'New#2', rows: [] } }], refs, record: { file: 'x.csv', total: 1, kinds: [], counts: {} } }, { by: 'own' }); assert.equal(put.ok, true, put.reason);
  const s = await p; assert.equal(s.total, 1, '전제 — 목록은 새 대기를 보지 못했다'); const j = await s.finished; assert.deepEqual([j.results.map((y) => [y.name, y.result, y.kind]), H.seen], [[['w1', 'skipped', 'slipped']], []], JSON.stringify(j));
});

test('G14d 같은 계정이 거푸 거부돼 보내지 않고 두는 대기도 새 값이다 — 거부된 것이 아니므로 그 대상에 저장된 옛 값을 보내지 않는다', async () => {
  reset(); H.ok = () => false; for (const x of ['a', 'b', 'c', 'd', 'e', 'f', 'w1', 'w2']) mk(x); assert.equal((await apply(csv(own('w1', 'root', 'Old#1')))).saved, 1);
  await take(csv(...[['a', 'Bad#0'], ['b', 'Bad#0'], ['c', 'Bad#1'], ['d', 'Bad#1'], ['e', 'Bad#2'], ['f', 'Bad#2'], ['w1', 'New#2'], ['w2', 'New#2']].map(([x, p]) => own(x, U, p))), 8); await run(); const left = holds().filter((h) => !h.rejected); assert.deepEqual(left.map((h) => [h.first, h.n]), [['w1', 2]], '전제 — w1 의 새 값은 거부되지 않은 채 기다린다'); H.seen.length = 0;
  const { testable: n } = await JOB.testable(); assert.deepEqual([n.targets, n.blocked], [0, 2], JSON.stringify(n)); const s = await JOB.startTest({ by: 'own' }); if (s.ok) await s.finished; assert.deepEqual([s.ok, s.code, H.seen], [false, 'nothing', []]); assert.match(s.reason, /같은 계정이 거부돼 보내지 않는 것 2건/);
});

test('G14e 다른 대기에서 이미 거부된 비밀번호를 든 대기는 새 값이 아니다 — 그 대상은 저장된 값을 시험한다(대기를 지울 때까지 미확인으로 남지 않는다)', async () => {
  const later = async () => { const t = Date.now(); while (Date.now() === t) await new Promise((r) => { setTimeout(r, 1); }); };   // 뒤에 가져온 대기가 먼저 나간다 — 같은 밀리초면 차례가 정해지지 않는다
  reset(); H.ok = (_a, u, p) => u === 'root' || p === 'Good#3'; for (const x of ['a', 'b', 'c', 'd', 'w1', 'w2']) mk(x); assert.equal((await apply(csv(own('w1', 'root', 'Old#1')))).saved, 1); await take(file(['w1', 'w2'], 'Bad#1'), 2); await later(); await take(file(['a', 'b'], 'Bad#1'), 2);
  await run(); assert.deepEqual([hosts('Bad#1'), holds().filter((h) => !h.rejected).map((h) => h.first)], [[raw('a').host], ['w1']], '전제 — a 에서 거부됐고 w1 · w2 의 대기는 남았다'); await take(file(['c', 'd'], 'Good#3'), 2); H.seen.length = 0;
  const { testable: n } = await JOB.testable(); assert.deepEqual([n.holds, n.targets, n.blocked], [2, 1, 2], JSON.stringify(n)); const j = await run(); assert.deepEqual([j.ok, hosts('Old#1'), hosts('Bad#1')], [3, [raw('w1').host], []], JSON.stringify(j));
});

test('G15 구분 전체 — 두드리는 사이 뒤의 후보가 바뀌었으면: 주소가 바뀐 서버에는 보내지 않고, 전용 계정이 저장된 서버는 건너뛰어 그 다음으로 확인한다', async (t) => {
  let g = await gate(t); reset(); mk('k1', { port: g.port }); mk('k2'); await take(csv(all('gmon', 'Old#1', '폴란드'))); let p = release(); await g.knocked; assert.equal((await apply(csv(own('k1', 'root', 'New#2')))).saved, 1); const b = BM.saveBmServer({ ...raw('k2'), host: '127.0.9.99' }); assert.equal(b.ok, true, b.reason); V.invalidate(); g.open(); let r = await p;
  assert.deepEqual([H.seen, r.ok, r.saved], [[], false, false], `승인을 기다리는 서버의 새 주소로 나가지 않는다 — ${JSON.stringify(r)}`);
  g = await gate(t); reset(); mk('k1', { port: g.port }); mk('k2'); mk('k3'); for (const x of ['k1', 'k2', 'k3']) approve(x); await take(csv(all('gmon', 'Old#1', '폴란드'))); p = release(); await g.knocked; for (const x of ['k1', 'k2']) assert.equal((await apply(csv(own(x, 'root', 'New#2')))).saved, 1); g.open(); r = await p;
  assert.deepEqual([hosts('Old#1'), r.ok, r.verified], [[raw('k3').host], true, true], JSON.stringify(r));
});

test('G15b 묶음(VM · iDRAC) — 붙어 보던 대상에 전용 계정을 가져왔으면 그 대상에는 보내지 않는다', async (t) => {
  for (const wait of [false, true]) {
    reset(); world([['vcA'], ['vcK']], [vm('vcA', 1), vm('vcA', 2), vm('vcK', 3)]); await take(csv(group('vCenter A', 'monitor', 'Old#1'))); let at = '';
    GW.door = async () => { const c = await apply(wait ? csv(own('vcA-g1', U, 'New#2', VU), own('vcK-g3', U, 'New#2', { ...VU, corp: '한국' })) : csv(own('vcA-g1', 'root', 'New#2', VU))); at = `${c.saved}/${c.held}`; }; const r = await release(); assert.equal(at, wait ? '0/2' : '1/0', '전제'); assert.deepEqual([[...new Set(guests('Old#1'))], r.ok, r.verified], [['vm-2'], true, true], JSON.stringify([r, GW.guest]));
  }
  reset(); const a = await fakeIdrac(() => 'Old#1'); const b = await fakeIdrac(() => 'Old#1'); const rid = SR.saveScanRanges({ datacenterId: 'dca', service: 'svc', ranges: ['10.72.0.0/24'], username: 'root', password: 'Rng#0', enabled: false }).id; t.after(() => SR.removeScanRanges(rid));
  for (const [id, x] of [['i0', a], ['i1', b]]) REG.addServer({ id, name: id, host: x.host, username: 'root', password: 'Rng#0', scanRangeId: rid, datacenterId: 'dca' }); V.invalidate(); const gid = (await TG.groupChoices({ corp: 'dca', kind: 'idrac' })).groups[0].groupId; await take(csv(group(gid, 'root', 'Old#1', { kind: 'idrac' })));
  let hit = ''; for (const [id, x] of [['i0', a], ['i1', b]]) x.door = async () => { if (hit) return; hit = id; assert.equal((await apply(csv(own(id, 'root', 'New#2', { kind: 'idrac' })))).saved, 1); }; const r = await release(); const [mine, other] = hit === 'i0' ? [a, b] : [b, a]; assert.ok(hit); assert.deepEqual([mine.pws.includes('Old#1'), [...new Set(other.pws)], r.ok], [false, ['Old#1'], true], JSON.stringify(r));
});

/* ── 전송 층 — 비밀이 나가는 자리마다 ─────────────────────────── */

test('T1 SSH — 비밀번호 · keyboard-interactive · 키: 아니라면 보내지 않고, 인증 실패로 읽히지 않는다', async (t) => {
  const got = []; let offer = [];
  const srv = new ssh2.Server({ hostKeys: [pem()] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => { if (x.method === 'none') return x.reject(offer); if (x.method === 'keyboard-interactive') return x.prompt([{ prompt: 'Password:', echo: false }], (a) => { got.push(`k-i ${a[0]}`); x.accept(); }); got.push(x.method); return x.accept(); }); }); const port = await listen(srv); t.after(() => srv.close());
  const go = (o, maySend) => withSsh({ host: '127.0.0.1', port, username: 'u', readyTimeout: 5000, ...o, maySend }, async () => ({ in: true })); const PW = { password: 'P#1', singlePasswordAttempt: true };
  for (const [method, o, want] of [['password', PW, 'password'], ['keyboard-interactive', PW, 'k-i P#1'], ['publickey', { privateKey: pem() }, 'publickey']]) {
    offer = [method]; got.length = 0; let asked = 0; let sent = 0; const e = await go({ ...o, onPasswordSent: () => { sent += 1; } }, () => { asked += 1; return false; }).then(() => null, (x) => x);
    assert.deepEqual([got, asked, sent, isWithheld(e), isSshAuthError(e)], [[], 1, 0, true, false], `${method} — ${e?.message}`); assert.equal((await go(o, () => true)).in, true, method); assert.equal(got[0], want);
  }
  offer = ['password']; got.length = 0; const boom = await go(PW, () => { throw new Error('판정 실패'); }).then(() => null, (x) => x); assert.deepEqual([isWithheld(boom), got], [true, []], '판정하다 던지면 보내지 않는다');
});

test('T2 WinRM — AUTHENTICATE(비밀번호로 만든 답)를 보내지 않는다', () => quiet(async () => {
  const { fakeWinrm } = await import('./_fakeWinrm.js'); const PT = await import('../src/security/peerTrust.js'); PT.setPeerPolicy('tls', 'observe'); const W = await fakeWinrm(); let ok = false; const s = { id: 'bm-w', host: '127.0.0.1', os: 'windows', vcenterId: 'vcA' };
  const go = () => loginOnce(s, { candidate: { username: 'CORP\\svc', password: 'Right-1' }, via: 'winrm', port: W.port, maySend: () => ok }); try { const r = await go(); assert.deepEqual([r.ok, r.kind, r.withheld, r.notSent, r.passwordSent, W.st.auths.length], [false, 'withheld', true, true, undefined, 0], JSON.stringify(r)); ok = true; const y = await go(); assert.deepEqual([y.ok, W.st.auths.length], [true, 1], JSON.stringify(y)); } finally { await W.close(); }
}));

test('T3 HTTP — 연결이 선 뒤 요청을 쓰기 직전에 묻는다. 아니라면 한 글자도 쓰지 않는다', async (t) => {
  const got = []; const srv = http.createServer((q, r) => { got.push(q.headers.authorization); r.end('{}'); }); const port = await listen(srv); t.after(() => { srv.closeAllConnections(); srv.close(); });
  let link; const linked = new Promise((r) => { link = r; }); let go; const wait = new Promise((r) => { go = r; }); const agent = new Agent({ connect: (o, cb) => { const s = net.connect(port, '127.0.0.1', async () => { link(); await wait; cb(null, s); }); s.on('error', cb); } }); t.after(() => agent.destroy());
  let may = true; let asked = 0; const f = () => fetch(`http://127.0.0.1:${port}/`, { headers: { authorization: 'Basic x' }, dispatcher: guardSend(agent, sendGate(() => { asked += 1; return may; })) }); const p = f().then(() => null, (e) => e);
  await linked; assert.equal(asked, 0, '연결하는 동안에는 아직 묻지 않았다'); may = false; go(); const e = await p; assert.deepEqual([isWithheld(e), asked, got], [true, 1, []], String(e)); may = true; assert.equal((await f()).status, 200); assert.deepEqual(got, ['Basic x']); assert.equal(guardSend(agent, null), agent);
});

test('T4 CVP(비밀번호 · 토큰) · OME · SAN REST — 비밀을 실은 첫 요청 앞에서 묻고, 보내지 않은 것은 거부가 아니다', () => quiet(async () => {
  const PT = await import('../src/security/peerTrust.js'); PT.setPeerPolicy('tls', 'observe'); const { testCvp } = await import('../src/cvp/client.js'); const { testServer } = await import('../src/idrac/registry.js'); const { testDeviceConnection } = await import('../src/sanswitch/poller.js'); const crt = (n) => fs.readFileSync(new URL(`./fixtures/rvI-tls/${n}`, import.meta.url));
  const got = []; const on = (q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { got.push(`${q.method} ${q.url} ${q.headers.authorization || ''} ${b}`); r.writeHead(q.headers.cookie || q.headers.authorization ? 200 : 401, { 'content-type': 'application/json' }); r.end('{}'); }); }; const h = http.createServer(on); const s = https.createServer({ key: crt('self-a.key'), cert: crt('self-a.crt') }, on); const hp = await listen(h); const sp = await listen(s);
  const cvp = { host: `http://127.0.0.1:${hp}`, username: 'u' }; try {
    for (const [what, go] of [
      ['CVP 비밀번호', (maySend) => testCvp({ ...cvp, authMode: 'password', password: 'Sec#1' }, { maySend })], ['CVP 토큰', (maySend) => testCvp({ ...cvp, authMode: 'token', token: 'Sec-1' }, { maySend })],
      ['OME', (maySend) => testServer({ type: 'ome', host: `http://127.0.0.1:${hp}`, username: 'u', password: 'Sec#1', once: true }, { maySend })], ['SAN REST', (maySend) => testDeviceConnection({ id: 'x', type: 'brocade', collectMethod: 'rest', host: '127.0.0.1', httpsPort: sp, username: 'u', password: 'Sec#1' }, { maySend })]]) {
      got.length = 0; let asked = 0; const r = await go(() => { asked += 1; return false; }); assert.deepEqual([r.ok, r.withheld, got, asked], [false, true, [], 1], `${what} — ${JSON.stringify(r)}`); assert.ok(!r.authFailed, what);
      asked = 0; const y = await go(() => { asked += 1; return true; }); assert.ok(got.length >= 1 && asked >= 1 && !y.withheld, `${what} — 보내도 될 때는 보낸다 ${JSON.stringify(y)}`); if (what === 'CVP 토큰') assert.deepEqual([got.length > 1, asked], [true, 1], '한 번 나간 뒤의 읽기는 다시 묻지 않는다 — 중간에 끊으면 통했는지를 모른다');
    }
  } finally { h.closeAllConnections(); s.closeAllConnections(); h.close(); s.close(); }
}));

test('T5 k-i — 답하지 않기로 했으면 서버가 연결을 닫지 않아도 그 자리에서 끝난다. 한 번 답한 뒤에 멈춘 것은 ‘보내지 않음’ 이 아니다', async (t) => {
  const got = []; let may = true; const s = new ssh2.Server({ hostKeys: [pem()] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => { if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']); const ask = () => x.prompt([{ prompt: 'Password:', echo: false }], (a) => { got.push(a[0]); may = false; ask(); }); return ask(); }); }); const back = await listen(s); const socks = [];
  const px = net.createServer({ allowHalfOpen: true }, (c) => { const b = net.connect({ port: back, host: '127.0.0.1', allowHalfOpen: true }); for (const x of [c, b]) { socks.push(x); x.on('error', () => {}); } c.on('data', (d) => b.write(d)); b.on('data', (d) => c.write(d)); }); const port = await listen(px); t.after(() => { for (const x of socks) x.destroy(); px.close(); s.close(); });   // 상대의 FIN 에 답하지 않는다
  const go = () => withSsh({ host: '127.0.0.1', port, username: 'u', password: 'P#1', singlePasswordAttempt: true, readyTimeout: 60_000, maySend: () => may }, async () => ({})).then(() => null, (e) => e); may = false; let e = await go(); assert.deepEqual([isWithheld(e), got], [true, []], '60초 시한을 기다리지 않는다'); may = true; e = await go(); assert.deepEqual([isWithheld(e), isSshAuthError(e), got], [false, false, ['P#1']], e?.message);
  may = true; got.length = 0; const r = await loginOnce({ id: 'x1', host: '127.0.0.1', port, os: 'linux', vcenterId: 'vcA' }, { candidate: { username: 'u', password: 'P#1' }, maySend: () => may }); assert.deepEqual([r.ok, r.kind, r.passwordSent, r.withheld, r.notSent, got], [false, 'connect', true, undefined, undefined, ['P#1']], JSON.stringify(r));
});

test('T6 구형 알고리즘으로 다시 붙을 때도 묻는다', async (t) => {
  const got = []; const s = new ssh2.Server({ hostKeys: [pem()], algorithms: { kex: ['diffie-hellman-group1-sha1'] } }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['password']); got.push(x.password); return x.accept(); }); }); const port = await listen(s); t.after(() => s.close());
  const go = (maySend) => withSsh({ host: '127.0.0.1', port, username: 'u', password: 'P#1', singlePasswordAttempt: true, readyTimeout: 8000, maySend }, async () => ({ in: true })); const e = await go(() => false).then(() => null, (x) => x); assert.deepEqual([isWithheld(e), got], [true, []], e?.message); assert.equal((await go(() => true)).in, true); assert.deepEqual(got, ['P#1'], '전제 — 이 서버는 구형 알고리즘으로만 붙는다');
});

test('T7 iDRAC — Basic · Digest · 세션 어느 방식이든 비밀번호를 실은 요청 앞에서 묻는다. 세션 주소를 옮겨 주는 장비에 한 번 보낸 뒤 멈춘 것은 ‘보낸 뒤 답 모름’ 이다', async (t) => {
  const { testServer } = await import('../src/idrac/registry.js'); let mode = ''; let may = true; const got = [];
  const s = http.createServer(async (q, r) => { let b = ''; for await (const d of q) b += d; const auth = String(q.headers.authorization || ''); if (auth || /Password/.test(b)) got.push(auth.split(' ')[0] || `POST ${q.url.split('/').slice(4).join('/')}`); const say = (c, h = {}) => { r.writeHead(c, { 'content-type': 'application/json', ...h }); r.end('{}'); };
    if (q.method === 'POST') { if (mode !== 'moved') return say(201, { 'x-auth-token': 'tok', location: '/redfish/v1/SessionService/Sessions/1' }); if (!q.url.endsWith('/')) { may = false; return say(308, { location: `${q.url}/` }); } return say(201, { 'x-auth-token': 'tok' }); }
    return auth || q.headers['x-auth-token'] ? say(200) : say(401, mode === 'basic' ? { 'www-authenticate': 'Basic realm="x"' } : mode === 'digest' ? { 'www-authenticate': 'Digest realm="x", nonce="n1", qop="auth", algorithm=MD5' } : {}); });
  t.after(() => { s.closeAllConnections(); s.close(); }); const port = await listen(s, '0.0.0.0'); let n = 0;   // 방식마다 다른 주소로 — 그 주소에서 통한 방식을 기억한다
  for (const [m, want] of [['basic', 'Basic'], ['digest', 'Digest'], ['session', 'POST Sessions']]) {
    mode = m; n += 1; const host = `http://127.0.9.${n}:${port}`; const go = () => testServer({ host, username: `u-${m}`, password: 'P#1', once: true }, { maySend: () => may });
    may = false; got.length = 0; let r = await go(); assert.deepEqual([r.ok, r.withheld, got], [false, true, []], `${m} — ${JSON.stringify(r)}`); may = true; r = await go(); assert.deepEqual([got[0], r.withheld], [want, undefined], `${m} — 보내도 될 때는 보낸다`);
  }
  mode = 'moved'; got.length = 0; may = true; const r = await testServer({ host: `http://127.0.9.9:${port}`, username: 'u-moved', password: 'P#1', once: true }, { maySend: () => may }); assert.deepEqual([r.ok, r.withheld, r.passwordSent, got], [false, undefined, true, ['POST Sessions']], JSON.stringify(r));
});

test('T8 iDRAC — 세션 주소가 404 라 Basic 으로 다시 보내려던 때 멈췄으면 ‘보낸 뒤 멈춤’ 이다. 통한 뒤의 읽기는 묻지 않는다(OME)', async (t) => {
  const { testServer } = await import('../src/idrac/registry.js'); const got = []; let ok = false; const s = http.createServer(async (q, r) => { let b = ''; for await (const d of q) b += d; got.push(`${q.method}${q.headers.authorization || b ? ' 비밀' : ''}`); r.writeHead(q.method === 'POST' ? 404 : ok ? 200 : 401); r.end(ok && !q.url.includes('skip=1') ? '{"value":[{"Id":1}],"@odata.nextLink":"/api/DeviceService/Devices?$skip=1"}' : '{"value":[]}'); }); t.after(() => { s.closeAllConnections(); s.close(); }); const port = await listen(s, '0.0.0.0');
  let n = 0; const r = await testServer({ id: 'x', host: `http://127.0.10.1:${port}`, username: 'u', password: 'P#1', once: true }, { maySend: () => { n += 1; return n < 2; } }); assert.deepEqual([r.ok, !!r.withheld, r.passwordSent, got.filter((x) => x.endsWith('비밀')).length], [false, false, true, 1], JSON.stringify([r, got]));
  ok = true; got.length = 0; n = 0; const o = await testServer({ id: 'o', host: `http://127.0.10.2:${port}`, username: 'u', password: 'P#1', type: 'ome', once: true }, { maySend: () => { n += 1; return n < 3; } }); assert.deepEqual([got.length > 2, n, o.ok, !!o.withheld, !!o.passwordSent], [true, 2, true, false, false], `세션 만들기 · Basic 첫 요청에서만 묻는다 — ${JSON.stringify([o, got])}`);
});
