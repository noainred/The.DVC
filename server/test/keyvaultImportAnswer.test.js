// 키볼트 단계 3 — 비밀번호를 **보낸 뒤 맞는지 답을 듣지 못한** 로그인(util/sendGuard.js secretLog).
//   고치기 전(재현): iDRAC · CVP · SAN 이 비밀번호를 받고 답하지 않으면 ‘접속하지 못함’ 으로 읽어, 한 번 누를 때 같은 값이 세 대로 나갔다.
//   K1~K3 은 막는 시험이다: SSH 서버가 keyboard-interactive 로 또 물을 때 끊는 판을 세 번 만들었고, 세 번 다 두 단계로 묻는 서버가 맞는 비밀번호로도 막혔다(반증).
//   재는 것은 글자가 아니라 가짜 장비가 받은 비밀번호의 수다.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import ssh2 from 'ssh2';
import { APPLY, CVP, GW, TG, H, REG, V, all, can, apply, csv, hold, holds, mkSan, own, quiet, raw, reset, run, uses, mk, vm, world } from './_keyvaultImportKit.js';

const { loginOnce } = await import('../src/sshaccess/loginOnce.js');
const { config } = await import('../src/config.js'); const { testServer } = await import('../src/idrac/registry.js'); const { testServerConnection } = await import('../src/cvp/poller.js'); const { testDeviceConnection } = await import('../src/sanswitch/poller.js'); const PT = await import('../src/security/peerTrust.js'); PT.setPeerPolicy('tls', 'observe');
const listen = (s, host = '0.0.0.0') => new Promise((r) => { s.listen(0, host, () => r(s.address().port)); });
const pem = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey; const crt = (n) => fs.readFileSync(new URL(`./fixtures/rvI-tls/${n}`, import.meta.url));
const U = 'svc@corp.example'; const file = (xs, pw, o = {}) => csv(...xs.map((x) => own(x, o.user || U, pw, o))); const release = () => APPLY.releaseHold(hold().id, { by: 'own' });

/**
 * 비밀번호를 실은 요청(본문의 비밀번호 · Authorization)에 act 대로 답하는 장비. got = 받은 곳(주소) · act(주소) = 'cut'(받고 끊음) · 'hang'(받고 답하지 않음) · 상태 코드 · 'ok'
 *   offer = 비밀번호 없는 물음에 알려 주는 방식(iDRAC) · token = 통한 뒤의 읽기에 주는 상태 코드
 */
async function device(t, { tls = false } = {}) {
  const h = { got: [], act: () => 'cut', offer: 'Basic realm="x"', read: 200 }; const on = async (q, r) => {
    let b = ''; for await (const d of q) b += d; const ip = String(q.socket.localAddress).replace('::ffff:', ''); const say = (c, x = {}, o = '{}') => { r.writeHead(c, { 'content-type': 'application/json', ...(h.last ? { connection: 'close' } : {}), ...x }); r.end(o); };
    if (q.url === '/moved' && h.moved) return say(h.moved); const secret = /password/i.test(b) || !!q.headers.authorization && !/^tok/.test(q.headers.authorization); if (!secret) return q.headers['x-auth-token'] || q.headers.cookie || q.headers.authorization ? h.read !== 'hang' ? say(h.read) : q.method === 'GET' && !/logout/i.test(q.url) ? undefined : say(200) : say(401, h.offer ? { 'www-authenticate': h.offer } : {});
    h.got.push(`${ip}${q.method === 'POST' && !/rest\/login/.test(q.url) ? ' POST' : ''}`); const a = h.act(ip, q); if (a === 'cut') return q.socket.destroy(); if (a === 'hang') return undefined; if (a === 'bare') return say(200); if (a === 'moved') return say(302, { location: '/moved' }); if (a === 'dead') { r.writeHead(302, { location: `https://${ip}:${h.dead}/moved` }); return r.end(); } if (a !== 'ok') return say(a, a === 302 ? { location: 'http://127.0.0.1:1/login' } : {});
    return say(q.method === 'POST' ? 201 : 200, { 'x-auth-token': 'tok', authorization: 'tok', 'set-cookie': 'access_token=tok' }, '{"value":[]}');
  };
  const s = tls ? https.createServer({ key: crt('self-a.key'), cert: crt('self-a.crt') }, on) : http.createServer(on); h.port = await listen(s); t.after(() => { s.closeAllConnections(); s.close(); }); return h;
}
let ip = 10; const next = () => { ip += 1; return `127.0.20.${ip}`; };   // 방식 · 토큰을 주소로 기억하므로 물을 때마다 새 주소
/** 장비 종류마다 한 번 로그인해 본다 — [이름, 장비, 부르기]. */
const KINDS = (h, s) => [
  ['iDRAC Basic', h, () => { h.offer = 'Basic realm="x"'; return testServer({ host: `http://${next()}:${h.port}`, username: 'u', password: 'Sec#1', once: true }); }],
  ['iDRAC Digest', h, () => { h.offer = 'Digest realm="x", nonce="n1", qop="auth", algorithm=MD5'; return testServer({ host: `http://${next()}:${h.port}`, username: 'u', password: 'Sec#1', once: true }); }],
  ['iDRAC 세션', h, () => { h.offer = ''; return testServer({ host: `http://${next()}:${h.port}`, username: 'u', password: 'Sec#1', once: true }); }],
  ['OME', h, () => testServer({ type: 'ome', host: `http://${next()}:${h.port}`, username: 'u', password: 'Sec#1', once: true })],
  ['CVP', h, () => testServerConnection({ host: `http://${next()}:${h.port}`, authMode: 'password', username: 'u', password: 'Sec#1' }, { timeoutMs: 400 })],
  ['SAN REST', s, () => testDeviceConnection({ id: 'x', type: 'brocade', collectMethod: 'rest', host: next(), httpsPort: s.port, username: 'u', password: 'Sec#1' }, { timeoutMs: 400 })],
];
const shortly = (t, ms) => { const was = config.idrac.timeoutMs; config.idrac.timeoutMs = ms; t.after(() => { config.idrac.timeoutMs = was; }); };

/* ── 보낸 뒤 답을 들었는가 ────────────────────────────────────── */

test('S1 HTTP 장비 — 비밀번호를 받고 끊었거나 · 답하지 않거나 · 바쁘다고 했으면 ‘보낸 뒤 답 모름’ 이다', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true });
  for (const [what, d, go] of KINDS(h, s)) for (const act of ['cut', 'hang', 500, 503, 429]) {
    d.got.length = 0; d.act = () => act; const r = await go(); assert.deepEqual([r.ok, r.passwordSent, r.withheld, d.got.length], [false, true, undefined, 1], `${what} · ${act} — ${JSON.stringify(r).slice(0, 300)}`);
  }
}));

test('S2 답을 들은 것은 아니다 — 거부 · 로그인한 뒤의 읽기 실패 · 붙지도 못함 · 그 주소가 없음(404)', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true });
  for (const [what, d, go] of KINDS(h, s)) {
    for (const [act, read] of [[401, 200], ['ok', 200], ['ok', 503], ['ok', 'hang']]) { d.got.length = 0; d.act = () => act; d.read = read; const r = await go(); assert.ok(d.got.length >= 1, what); assert.equal(r.passwordSent, undefined, `${what} · ${act} · 읽기 ${read} — ${JSON.stringify(r).slice(0, 300)}`); }
    const was = d.port; d.port = 1; d.got.length = 0; const r = await go(); d.port = was; assert.deepEqual([r.ok, r.passwordSent, d.got.length], [false, undefined, 0], `${what} · 포트가 닫힘 — ${JSON.stringify(r).slice(0, 300)}`);
  }
  for (const [what, d, go] of KINDS(h, s).filter(([k]) => k === 'CVP' || k === 'SAN REST')) { d.act = () => 404; const r = await go(); assert.deepEqual([r.ok, r.passwordSent], [false, undefined], `${what} · 404 — ${JSON.stringify(r).slice(0, 300)}`); }
}));

test('S3 다른 곳으로 옮기라는 답 · 토큰 없는 2xx 는 맞는지를 말하지 않는다. CVP 토큰은 잠기는 계정이 아니라 적지 않는다', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true });
  for (const [what, d, go] of KINDS(h, s).filter(([k]) => ['iDRAC 세션', 'CVP', 'SAN REST'].includes(k))) for (const act of [302, 'bare']) { d.act = () => act; const r = await go(); assert.deepEqual([r.ok, r.passwordSent], [false, true], `${what} · ${act} — ${JSON.stringify(r).slice(0, 300)}`); }
  for (const act of ['cut', 'hang']) { h.act = () => act; h.got.length = 0; const r = await testServerConnection({ host: `http://${next()}:${h.port}`, authMode: 'token', token: 'Tok-1' }, { timeoutMs: 400 }); assert.ok(h.got.length >= 1); assert.deepEqual([r.ok, r.passwordSent], [false, undefined], `토큰 · ${act} — ${JSON.stringify(r)}`); }
  const [, , basic] = KINDS(h, s)[0]; h.act = () => 408; const late = await basic(); assert.deepEqual([late.ok, late.passwordSent], [false, true], `iDRAC Basic · 408 — ${JSON.stringify(late).slice(0, 300)}`);
}));

test('S4 세션 주소가 없어(404 · 405 · 501) Basic 으로 다시 보낸 장비 — 그 답까지 본다(iDRAC · OME)', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true });
  for (const [what, , go] of KINDS(h, s).filter(([k]) => ['iDRAC 세션', 'OME'].includes(k))) for (const none of [404, 405, 501]) for (const [second, want] of [['cut', true], ['hang', true], [503, true], [401, undefined], ['ok', undefined]]) {
    h.got.length = 0; h.act = (_, q) => (q.method === 'POST' ? none : second); const r = await go(); assert.ok(h.got.length >= 2, what); assert.equal(r.passwordSent, want, `${what} · ${none} 뒤 ${second} — ${JSON.stringify(r).slice(0, 300)}`);
  }
}));

test('S4b SAN(SSH) — 거부 · 로그인한 뒤의 명령 실패 · 붙지도 못함은 ‘보낸 뒤 답 모름’ 이 아니고, 답 없이 끊거나 멈춘 것은 그렇다', (t) => quiet(async () => {
  const go = (port) => testDeviceConnection({ id: 'x', type: 'brocade', collectMethod: 'ssh', host: '127.0.8.70', sshPort: port, username: 'admin', password: 'Sec#1', singlePasswordAttempt: true }, { timeoutMs: 3000 });
  let mode = ''; const got = []; const s = new ssh2.Server({ hostKeys: [pem()] }, (c) => { c.on('error', () => {}); c.on('authentication', (x) => { if (x.method !== 'password') return x.reject(['password']); got.push(x.password); return mode === 'no' ? x.reject(['password']) : mode === 'cut' ? c._sock.destroy() : mode === 'hang' ? undefined : x.accept(); }); c.on('ready', () => c.on('session', (ok) => ok().on('exec', () => c._sock.destroy()))); });
  const port = await listen(s); t.after(() => s.close());
  for (const [m, want] of [['no', undefined], ['in', undefined], ['cut', true], ['hang', true]]) { mode = m; got.length = 0; const r = await go(port); assert.deepEqual([r.ok, r.passwordSent, got], [false, want, ['Sec#1']], `${m} — ${JSON.stringify(r).slice(0, 300)}`); }
  const r = await go(1); assert.deepEqual([r.ok, r.passwordSent], [false, undefined], JSON.stringify(r).slice(0, 300));
}));

test('S4c 맞는지를 말하지 않는 응답(400 · 408 · 409 · 423 · 옮겨진 세션 만들기 뒤의 401)은 거부가 아니고, 다시 보내지도 않는다', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true }); const login = (what) => ['iDRAC 세션', 'OME'].includes(what);
  for (const [what, d, go] of KINDS(h, s)) for (const act of [408, 409, 423, ...(login(what) ? ['moved'] : [400]), ...(what === 'iDRAC 세션' ? ['bare'] : [])]) {
    d.got.length = 0; d.act = () => act; const r = await go(); assert.deepEqual([r.ok, r.passwordSent, d.got.length, r.code === 'auth' || /인증 실패/.test(r.reason)], [false, true, 1, false], `${what} · ${act} — ${JSON.stringify(r).slice(0, 300)}`);
  }
  for (const [what, d, go] of KINDS(h, s).filter(([k]) => login(k))) { d.got.length = 0; d.act = () => 400; const r = await go(); assert.deepEqual([r.ok, r.passwordSent, d.got.length, /인증 실패/.test(r.reason)], [false, undefined, 1, true], `${what} · 세션 만들기의 400 은 거부다 — ${JSON.stringify(r).slice(0, 300)}`); }
}));

test('S4d 예전에 들어가던 장비는 그대로 들어간다 — 토큰 없는 세션(OME) · 옮겨 준 곳에 그 주소가 없는 세션은 Basic 으로 이어 가고, 그 답을 본다', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true }); const of = (k) => KINDS(h, s).find(([x]) => x === k);
  for (const [what, first, moved] of [['OME', 'bare', 0], ['OME', 'moved', 200], ['OME', 'moved', 404], ['iDRAC 세션', 'moved', 404]]) for (const [second, ok, want, refused] of [['ok', true, undefined, false], [401, false, undefined, true], ['cut', false, true, false]]) {
    const [, , go] = of(what); h.moved = moved; h.got.length = 0; h.act = (_, q) => (q.method === 'POST' ? first : second); const r = await go(); if (ok) assert.ok(!/인증 실패/.test(r.reason || ''), what); assert.deepEqual([ok ? r.passwordSent : [r.ok, r.passwordSent], h.got[0].endsWith(' POST'), h.got.length >= 2, /인증 실패/.test(r.reason || '')], [ok ? undefined : [false, want], true, true, refused], `${what} · ${first} ${moved} 뒤 ${second} — ${JSON.stringify(r).slice(0, 300)}`);
    if (ok && what === 'OME') assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  }
}));

/* ── 한 번 누를 때 한 대에만 ──────────────────────────────────── */

test('S4e 세션 주소가 없다(404)고 한 뒤 Basic 을 보내기 전에 연결이 서지 않았다 — 비밀번호를 본 장비가 없다(iDRAC · OME)', (t) => quiet(async () => {
  shortly(t, 400); for (const k of ['iDRAC 세션', 'OME']) { const h = await device(t); h.last = true; h.act = (_, q) => { q.socket.server.close(); return 404; }; const [, , go] = KINDS(h, h).find(([x]) => x === k); const r = await go(); assert.deepEqual([h.got.length, r.ok, r.passwordSent, r.withheld], [1, false, undefined, undefined], `${k} ${JSON.stringify(r).slice(0, 300)}`); }
}));

test('S5 같은 계정을 여러 장비에 넣는 대기 — 첫 장비가 비밀번호를 받고 답하지 않으면 다른 장비에는 보내지 않고, 다시 누르면 다른 한 대에 보낸다', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true }); const ips = ['127.0.21.1', '127.0.21.2', '127.0.21.3']; const where = (d) => d.got.map((x) => x.split(' ')[0]);
  const put = {
    iDRAC: [h, 'idrac', (id, x) => REG.addServer({ id, name: id, host: `http://${x}:${h.port}`, username: 'root', password: 'Was#0', datacenterId: 'dca' })],
    OME: [h, 'idrac', (id, x) => REG.addServer({ id, name: id, type: 'ome', host: `http://${x}:${h.port}`, username: 'root', password: 'Was#0', datacenterId: 'dca' }), 408],
    CVP: [h, 'network', (id, x) => CVP.saveServer({ name: id, host: `http://${x}:${h.port}`, authMode: 'password', username: 'cvpadmin', password: 'Was#0', agent: '', enabled: true, datacenterId: 'dca' })],
    'SAN REST': [s, 'network', (id, x) => mkSan(id, x, { collectMethod: 'rest', httpsPort: s.port })],
  };
  for (const [what, [d, kind, add, act = 'cut']] of Object.entries(put)) {
    reset(); d.act = () => act; d.got.length = 0; const names = ['d0', 'd1', 'd2']; for (const [i, x] of ips.entries()) add(names[i], x); V.invalidate(); const b = await apply(file(names, 'New#1', { kind, user: kind === 'idrac' ? U : 'opadmin' })); assert.equal(b.held, 3, `${what} — ${b.reason || JSON.stringify(b)}`);
    const r = await release(); assert.deepEqual([d.got.length, r.ok, r.passwordSent, hold().rejected], [1, false, true, false], `${what} — ${JSON.stringify([d.got, r])}`); assert.match(r.reason, /맞는지 답을 받지 못했습니다 — 거부였을 수 있어 다른 대상에는 보내지 않았습니다/);
    await release(); assert.equal(new Set(where(d)).size, 2, `${what} — 다시 누르면 다른 한 대 ${d.got}`); assert.equal(d.got.length, 2, what);
  }
}));

test('S5b iDRAC 이 로그인 요청을 믿지 않는 인증서의 주소로 옮겼다 — ‘인증서 거부’ 라고 하되 비밀번호는 이미 나갔다', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const s = await device(t, { tls: true }); reset(); h.offer = ''; h.dead = s.port; h.act = () => 'dead'; for (const n of ['e1', 'e2']) REG.addServer({ id: n, name: n, host: `http://127.0.22.${n[1]}:${h.port}`, username: 'root', password: 'Was#0', datacenterId: 'dca' }); V.invalidate(); await apply(file(['e1', 'e2'], 'New#1', { kind: 'idrac' }));
  PT.setPeerPolicy('tls', 'enforce'); let r = null; try { r = await release(); } finally { PT.setPeerPolicy('tls', 'observe'); } assert.deepEqual([h.got.length, r.ok, r.kind, r.passwordSent, hold().rejected], [1, false, 'tls', true, false], JSON.stringify(r));
}));

test('S6 SAN(SSH) · VM 도 — 비밀번호를 받고 끊으면 한 대에서 멈춘다', () => quiet(async () => {
  reset(); H.ok = () => false; H.cut = true; for (const i of [1, 2, 3]) mkSan(`n${i}`, `127.0.8.9${i}`); await apply(file(['n1', 'n2', 'n3'], 'New#1', { kind: 'network' })); let r = await release(); assert.deepEqual([H.seen.length, r.passwordSent, hold().rejected], [1, true, false], JSON.stringify([H.seen, r]));
  reset(); world([['vcA'], ['vcK']], [1, 2, 3].map((i) => vm('vcA', i))); await apply(file(['vcA-g1', 'vcA-g2', 'vcA-g3'], 'New#1', { kind: 'vm-linux' })); assert.equal(hold()?.n, 3); let act = null; const real = http.ServerResponse.prototype.writeHead; const own0 = GW.allow; GW.allow = () => { act = GW.reply; return true; };
  // 가짜 vCenter 가 게스트 계정을 받은 바로 그 응답만 바꾼다 — 끊음(null) · 오류 이름 없는 상태 코드
  http.ServerResponse.prototype.writeHead = function w(...a) { if (act === null) return real.apply(this, a); const x = act; act = null; if (x === 'cut') { this.socket.destroy(); return this; } return real.call(this, x, { 'content-type': 'text/html' }); };
  try { for (const [reply, want] of [['cut', true], [503, true], [502, true], [500, undefined], [404, undefined], [501, undefined]]) {
    GW.reply = reply; GW.guest = []; const x = (await V.importRows()).rows.find((y) => y.name === 'vcA-g1'); r = await TG.probeTarget({ ref: x.ref, expectAddr: x.expectAddr, input: { username: `u${reply}`, password: 'New#1' } }); assert.deepEqual([GW.guest.length, r.ok, r.verified?.passwordSent], [1, false, want], `${reply} — ${JSON.stringify(r)}`);
  }
    const f0 = globalThis.fetch; const x = (await V.importRows()).rows.find((y) => y.name === 'vcA-g1'); GW.guest = [];   // 보내기로 한 바로 그 요청의 연결이 서지 않았다 — 나가지 않았다
    try { r = await TG.probeTarget({ ref: x.ref, expectAddr: x.expectAddr, input: { username: 'unone', password: 'New#1' }, maySend: () => { globalThis.fetch = async () => { globalThis.fetch = f0; throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }); }; return true; } }); } finally { globalThis.fetch = f0; }
    assert.deepEqual([GW.guest.length, r.ok, r.verified?.kind, r.verified?.passwordSent], [0, false, 'error', undefined], JSON.stringify(r)); GW.reply = 'cut'; GW.guest = []; r = await release(); } finally { http.ServerResponse.prototype.writeHead = real; GW.allow = own0; delete GW.reply; }
  assert.deepEqual([GW.guest.length, r.ok, r.passwordSent, hold().rejected], [1, false, true, false], JSON.stringify([GW.guest, r]));
}));

test('S7 한 번 통한 비밀번호라도 그 뒤 잇따라 셋이 거부하거나 답하지 않으면 멈춘다 — 그 사이 비밀번호가 바뀌었을 수 있다(상한 없이 나가던 것 — 반증)', (t) => quiet(async () => {
  shortly(t, 400); const h = await device(t); const names = Array.from({ length: 16 }, (_, i) => `r${i}`); let net = 23;
  for (const act of [401, 'cut']) for (const [user, most] of [['opadmin', 8], [U, 4]]) {   // 도메인 계정은 한 대씩이라 넘치지 않는다 · 로컬 계정은 넷이 함께 도는 만큼 넘칠 수 있다
    reset(); h.got.length = 0; net += 1; for (const [i, id] of names.entries()) REG.addServer({ id, name: id, host: `http://127.0.${net}.${i + 1}:${h.port}`, username: 'root', password: 'Was#0', datacenterId: 'dca' }); V.invalidate(); await apply(csv(...names.map((x) => own(x, user, 'New#1', { kind: 'idrac' }))));
    let one = ''; h.act = (x) => { one ||= x; return x === one ? 'ok' : act; }; const j = await run(); const hit = new Set(h.got.map((x) => x.split(' ')[0])).size; const at = `${user} · ${act} — ${hit} ${JSON.stringify(j.results).slice(0, 900)}`;
    assert.ok(hit >= 4 && hit <= most, at); assert.deepEqual([act === 401 ? j.rejected : j.failed, j.skipped], [hit - 1, 16 - hit], at); assert.equal((await can())?.targets ?? 0, 0, `다시 눌러도 보내지 않는다 ${at}`);
  }
}));

/* ── 되묻는 SSH 서버 ──────────────────────────────────────────── */

/** keyboard-interactive 만 받는 서버. asks = 차례로 물을 것 — 물음의 글들(배열) · 안내 글이 따로면 {say, of}. 다 답하면 end(답들) 이 참일 때 받아들인다. */
const kiServer = async (t, asks, end = () => false) => {
  const h = { got: [], asks, end }; const s = new ssh2.Server({ hostKeys: [pem()] }, (c) => { c.on('error', () => {}); c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const x = go(); x.write('ok\n'); x.exit(0); x.end(); })));
    c.on('authentication', (x) => { if (x.method !== 'keyboard-interactive') return x.reject(['keyboard-interactive']); const all = []; const ask = (i) => { if (i >= h.asks.length) return h.end(all) ? x.accept() : x.reject(['keyboard-interactive']); const q = h.asks[i]; return x.prompt((q.of || q).map((prompt) => ({ prompt, echo: false })), '', q.say || '', (a) => { all.push(...a); h.got.push(...a); ask(i + 1); }); }; return ask(0); }); });
  h.port = await listen(s); t.after(() => s.close()); return h;
};
const lin = (port) => ({ id: 'x1', host: '127.0.0.1', port, os: 'linux', vcenterId: 'vcA' }); const cand = { username: 'u', password: 'P#1' };
/** 두 번 답해야 들어가는 서버 — 글로는 ‘틀렸으니 다시’ 와 ‘다음 단계’ 를 가를 수 없다. */
const TWO = [[['Password: '], ['Password: ']], [['Password: '], ['LDAP Password: ']], [['Press enter to accept: '], ['Password: ']], [[''], ['']], [['Password: '], ['Local authentication failed, trying LDAP.\r\nPassword: ']], [['Password: '], { say: '3 incorrect passwords will lock your account.', of: ['Password: '] }], [['Password: '], ['Password (3 attempts left): ']], [['Password: '], ['Sorry, try again. Password: ']]];

test('K1 또 묻는 SSH 서버에는 어느 접속이든 물을 때마다 답한다 — 가져오기의 접속 시험(maySend)도', async (t) => {
  for (const asks of TWO) { const s = await kiServer(t, asks, (xs) => xs.length === asks.length); for (const maySend of [() => true, undefined]) { s.got.length = 0; const r = await loginOnce(lin(s.port), { candidate: cand, maySend }); assert.deepEqual([r.ok, s.got.length], [true, asks.length], JSON.stringify([asks, r])); } }
});

test('K2 두 단계 서버와 보통 서버가 섞인 대기 — 맞는 비밀번호면 모두 저장되고, 그 뒤의 접속 시험도 통한다', (t) => quiet(async () => {
  for (const asks of [TWO[1], TWO[4]]) {
    reset(); H.ok = (_, u, p) => p === 'New#1'; const s = await kiServer(t, asks, (xs) => xs.length === 2 && xs[1] === 'New#1'); const names = ['t1', 't2', 't3', 'z1', 'z2']; for (const n of names) mk(n, n[0] === 't' ? { port: s.port } : {}); await apply(file(names, 'New#1')); const j = await run(); assert.deepEqual([j.ok, j.failed, j.rejected, j.skipped, holds().length], [5, 0, 0, 0, 0], JSON.stringify(j.results).slice(0, 900));
    for (const n of ['t1', 't2', 't3']) { const r = await TG.testRef({ ref: `bm:${raw(n).id}`, by: 'own' }); assert.equal(r.ok, true, `${n} ${JSON.stringify(r)}`); }
  }
}));

test('K3 공통 계정을 쓰는 두 단계 서버 — 가져오기 · 접속 시험이 통하고 공통 계정이 멈추지 않는다', (t) => quiet(async () => {
  reset(); H.ok = (_, u, p) => p === 'New#1'; const s = await kiServer(t, TWO[1], (xs) => xs.length === 2 && xs[1] === 'New#1'); for (const n of ['t1', 't2', 't3', 't4']) mk(n, { port: s.port, username: '', password: '' }); await apply(csv(all('svc', 'New#1', '폴란드'))); const r = await release(); assert.deepEqual([r.ok, r.verified, holds().length], [true, true, 0], JSON.stringify(r));
  for (const asks of [TWO[1], TWO[4]]) { s.asks = asks; for (const n of ['t1', 't2', 't3', 't4']) { s.got.length = 0; const x = await TG.testRef({ ref: `bm:${raw(n).id}`, by: 'own' }); assert.deepEqual([x.ok, !!x.accountStopped, s.got.length], [true, false, 2], `${n} ${JSON.stringify(x)}`); } }
}));
