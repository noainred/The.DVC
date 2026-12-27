// 키볼트 단계 2 — 라우트(routes/api/keyVault.js): 관리자 → 설정 소유자 → 판정 → 본인 OTP → 저장 → 감사. 거절된 요청은 1회용 코드도 로그인도 쓰지 않는다 · 응답 · 감사 · 내보내기에 비밀이 없다.
//   실제 api 라우터 · 실제 users.json OTP · 가짜 SSH 서버(받은 로그인을 센다). 설계 docs/design/key-vault/README.md §11.5.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import ssh2 from 'ssh2';
import express from 'express';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvscr-')); const OWNERS = ['o1', 'o2', 'o3', 'o4', 'o5', 'o6', 'o7', 'o8'];
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = [...OWNERS, 'sown'].join(','); process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });
const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const SECRET = Object.fromEntries(OWNERS.map((o) => [o, generateSecret()]));
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [...OWNERS.map((o) => ({ username: o, role: 'admin', totpEnabled: true, totpSecret: SECRET[o] })), { username: 'sown', role: 'admin', scope: { vcenters: ['vcA'] } }, { username: 'adm', role: 'admin' }, { username: 'op', role: 'operator' }] }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const A = await import('../src/keyvault/accounts.js'); const BM = await import('../src/bmstor/registry.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const DC = await import('../src/datacenter/store.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'vCenter A' }, { id: 'vcB', name: 'vCenter B' }] };
for (const [id, name] of [['dca', '한국'], ['dcb', '폴란드']]) assert.equal(DC.addDatacenter({ id, name }).ok, true); for (const [v, d] of [['vcA', 'dca'], ['vcB', 'dcb']]) assert.equal(DC.setVcenterDatacenter(v, d).ok, true);

/** 가짜 SSH 서버 하나가 127.0.0.0/8 전부를 받는다 — 서버마다 다른 루프백 주소. seen = ['주소 계정/비밀번호|key'], ok(주소, 계정, 비밀번호|'key') 가 참이면 들인다. */
const H = { seen: [], ok: () => true };
const hostKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey; const conns = new Set();
const srv = new ssh2.Server({ hostKeys: [hostKey] }, (c) => { const at = String(c._sock?.localAddress || '').replace('::ffff:', ''); conns.add(c); c.on('error', () => {}); c.on('close', () => conns.delete(c));
  c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['password', 'publickey']); const cred = x.method === 'password' ? x.password : 'key'; if (x.method === 'password' || x.signature) H.seen.push(`${at} ${x.username}/${cred}`); return H.ok(at, x.username, cred) ? x.accept() : x.reject(['password', 'publickey']); });
  c.on('ready', () => c.on('session', (ok) => ok().on('exec', (go) => { const s = go(); s.write('ok\n'); s.exit(0); s.end(); }))); });
await new Promise((r) => srv.listen(0, '0.0.0.0', r)); const PORT = srv.address().port; test.after(() => { for (const c of conns) c.end(); srv.close(); });

const app = express(); app.use(express.json({ limit: '4mb' })); app.use((q, _r, next) => { const u = q.headers['x-u']; q.user = u ? { username: u, role: u === 'op' ? 'operator' : 'admin', scope: u === 'sown' ? { vcenters: ['vcA'] } : null } : null; next(); });
app.use('/api', (await import('../src/routes/api.js')).api); const web = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); test.after(() => web.close());
const call = async (u, method, p, body) => { const r = await fetch(`http://127.0.0.1:${web.address().port}/api/settings/key-vault${p}`, { method, headers: { ...(u ? { 'x-u': u } : {}), 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const txt = await r.text(); let j = {}; try { j = JSON.parse(txt); } catch { /* */ } noSecret(txt); return { s: r.status, j, txt, h: r.headers }; };
/** 1회용 코드 — 소유자마다 앞 counter 부터 셋. 코드를 쓴 소유자 이름과 함께 준다. */
const left = 30_000 - (Date.now() % 30_000); if (left < 15_000) await new Promise((r) => setTimeout(r, left + 50)); const base = Math.floor(Date.now() / 30_000);
const codes = [-1, 0, 1].flatMap((d) => OWNERS.map((o) => [o, generateToken(SECRET[o], { counter: base + d })])); const code = () => { assert.ok(codes.length, '1회용 코드를 다 썼다'); return codes.shift(); };
/** 성공해야 하는 쓰기 — 같은 요청을 코드 없이 먼저 보내 OTP 에서 막히는지도 본다(판정은 통과했고 · 아무것도 바뀌지 않았고 · 로그인도 없다). */
const write = async (method, p, body) => { const [o, c] = code(); const del = method === 'DELETE'; const n = H.seen.length; const no = await call(o, method, p, del ? undefined : body); assert.deepEqual([no.s, no.j.needOtp, H.seen.length], [403, true, n], `${method} ${p} — 코드 없이: ${no.txt}`); return call(o, method, del ? `${p}${p.includes('?') ? '&' : '?'}otp=${c}` : p, del ? undefined : { ...body, otp: c }); };
const SEC = ['Mon#1', 'Mon#2', 'Own#1', 'PRIVATE KEY', 'kv1$', 'enc$']; const noSecret = (x) => { for (const v of SEC) assert.ok(!String(x).includes(v), `비밀이 실렸다: ${v}`); };
const auditText = () => fs.readFileSync(path.join(DIR, 'audit.ndjson'), 'utf8'); const lastAudit = () => JSON.parse(auditText().trim().split('\n').at(-1));

let n = 1; const raw = (id) => BM.listBmServersRaw().find((s) => s.id === id); const addrOf = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); };
const mk = (o = {}) => { n += 1; const r = BM.saveBmServer({ name: `r${n}`, host: `127.0.2.${n}`, port: PORT, username: 'root', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', ...o }); assert.equal(r.ok, true, r.reason); return r.server.id; };
const approve = (id) => assert.equal(BM.setBmServersInherit([{ id, expectAddr: addrOf(id), expectKey: BM.inheritKeyOf(raw(id)), dc: 'dca' }], { by: 'x' }).done.length, 1); const at = (id) => { const a = REFS.resolveOsAuth(raw(id), { feature: 'bm-usage' }); return a.ok ? `${a.username}/${a.password || 'key'}` : a.code; };
const ACCT = { corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'mon', password: 'Mon#1' };
const ROUTES = [['GET', ''], ['GET', '/scope?corp=dca'], ['GET', '/target?ref=bm:x'], ['GET', '/effect?corp=dca&kind=bm-linux'], ['GET', '/usage'], ['GET', '/history'], ['GET', '/export'], ['POST', '/test'], ['POST', '/keys/read'], ['POST', '/accounts'], ['DELETE', '/accounts/kv_000000000001'], ['PUT', '/target'], ['DELETE', '/target?ref=bm:x'], ['GET', '/groups?corp=dca&kind=bm-linux'], ['POST', '/groups/account'], ['DELETE', '/groups/account?corp=dca&kind=bm-linux&groupId=vcA'], ['GET', '/orphans'], ['POST', '/orphans/delete'], ['POST', '/members'], ['POST', '/kinds'], ['PUT', '/kinds/db'], ['DELETE', '/kinds/db'], ['POST', '/kinds-order']];

test('① 모든 길이 설정 소유자 등급 — 관리자 · 운영자 · 범위가 있는 소유자 · 로그인 전은 막힌다 · 목록이 실제 라우트와 같다', async () => {
  const src = fs.readFileSync(new URL('../src/routes/api/keyVault.js', import.meta.url), 'utf8'); assert.equal((src.match(/^ {2}api\.(get|post|put|delete)\(/gm) || []).length, ROUTES.length, '새 라우트는 이 목록에도 넣는다');
  for (const [m, p] of ROUTES) for (const u of ['adm', 'op', 'sown', '']) { const r = await call(u, m, p, m === 'GET' || m === 'DELETE' ? undefined : {}); assert.ok(r.s === 403 || r.s === 401, `${u || '로그인 전'} ${m} ${p} → ${r.s}`); }
  for (const [m, p] of ROUTES.filter(([x]) => x === 'GET').filter(([, x]) => !x.startsWith('/target'))) { const r = await call('o1', m, p); assert.equal(r.s, 200, `${p}: ${r.txt.slice(0, 200)}`); assert.equal(r.h.get('cache-control'), 'no-store', p); }
});

test('② 구분 전체 계정 — 판정 거절은 코드를 쓰지 않는다 · 저장 · 고치기 · 지우기와 감사(값 없이 ‘바뀜’)', async () => {
  const a = mk(); const b = mk(); const [o, c] = code(); for (const [bad, k] of [[{ ...ACCT, corp: 'zz' }, 'bad-corp'], [{ ...ACCT, kind: 'idrac' }, 'not-yet'], [{ ...ACCT, username: '' }, 'bad-username'], [{ ...ACCT, password: '' }, 'need-secret'], [{ ...ACCT, expires: '2020-01-01' }, 'expired'], [{ ...ACCT, username: { a: 1 } }, 'not-text']]) { const r = await call(o, 'POST', '/accounts', { ...bad, otp: c }); assert.equal(r.j.code, k, r.txt); }
  let r = await call(o, 'POST', '/accounts', { ...ACCT, otp: c }); assert.equal(r.s, 200, `${r.txt} — 거절 여섯 번이 같은 코드를 쓰지 않았다`); const id = r.j.account.id; assert.equal(r.j.effect.pending, 2); let l = lastAudit(); assert.deepEqual([l.action, l.target, l.user], ['key-vault.account.add', 'dca/bm-linux', o]); assert.match(l.after, /바뀜/); noSecret(auditText());
  approve(a); approve(b); r = await call('o1', 'GET', '/effect?corp=dca&kind=bm-linux'); assert.deepEqual([r.j.existing, r.j.effect.uses, r.j.candidates.length], [id, 2, 2]);
  const next = { ...ACCT, id, password: 'Mon#2' }; r = await call('o1', 'POST', '/accounts', next); assert.deepEqual([r.s, r.j.code, r.j.candidates.length], [409, 'need-verify', 2], '확인할 서버는 코드를 묻기 전에 고르게 한다');
  H.ok = () => false; r = await write('POST', '/accounts', { ...next, verifyServerId: a }); assert.deepEqual([r.s, r.j.code, at(a)], [409, 'verify-failed', 'mon/Mon#1']); l = lastAudit(); assert.deepEqual([JSON.parse(l.detail).ok, l.after || ''], [false, ''], '저장하지 않은 값을 ‘바뀜’ 으로 적지 않는다');
  H.ok = () => true; r = await write('POST', '/accounts', { ...next, verifyServerId: a }); assert.deepEqual([r.s, at(a), at(b)], [200, 'mon/Mon#2', 'mon/Mon#2'], r.txt);
  r = await call('o1', 'DELETE', `/accounts/${id}`); assert.deepEqual([r.s, r.j.code, r.j.effect.losing], [409, 'confirm-losing', 2]); r = await write('DELETE', `/accounts/${id}?confirmLosing=1`); assert.equal(r.s, 200, r.txt); assert.equal(A.listAccts().length, 0); assert.equal(lastAudit().action, 'key-vault.account.delete'); noSecret(auditText());
});

test('③ 대상 전용 계정 — 화면의 주소와 다르면 거절 · 저장 전 로그인 · 끌 수 있다 · 지우기', async () => {
  const a = mk(); const P = '/target'; const own = { ref: `bm:${a}`, auth: 'password', username: 'svc', password: 'Own#1', expectAddr: addrOf(a) }; assert.equal((await call('o1', 'PUT', P, { ...own, expectAddr: 'x' })).j.code, 'moved'); assert.equal((await call('o1', 'PUT', P, { ...own, expectAddr: undefined })).j.code, 'moved', '주소를 보내지 않은 저장은 받지 않는다');
  const n0 = H.seen.length; let r = await write('PUT', P, own); assert.deepEqual([r.s, r.j.verified?.ok, at(a), H.seen.length - n0], [200, true, 'svc/Own#1', 1], r.txt); noSecret(auditText()); r = await call('o1', 'GET', `/target?ref=bm:${a}`); assert.deepEqual([r.j.target.steps[0].use, r.j.target.lines[0].state], ['used', 'ok'], r.txt);
  // 화면이 본 회차(rev)는 저장 · 지우기 두 길 모두 대조한다 — 코드를 묻기 전에
  const rev = r.j.target.rev; assert.match(rev, /^[\w-]{16}$/); const D = `${P}?ref=bm:${a}&expectAddr=${encodeURIComponent(addrOf(a))}`; for (const x of [await call('o1', 'PUT', P, { ...own, expectAddr: addrOf(a), rev: 'old' }), await call('o1', 'DELETE', `${D}&rev=old`)]) assert.deepEqual([x.s, x.j.code], [409, 'moved'], x.txt); r = await call('o1', 'DELETE', `${D}&rev=${rev}`); assert.ok(r.s >= 400 && r.j.code !== 'moved' && /OTP/.test(r.txt), `맞는 회차면 다음 문(OTP)까지 간다 — ${r.s} ${r.txt}`); assert.equal((await call('o1', 'PUT', P, { ...own, expectAddr: addrOf(a), rev: { a: 1 } })).j.code, 'not-text');
  r = await write('DELETE', `${P}?ref=bm:${a}&expectAddr=${encodeURIComponent(addrOf(a))}`); assert.equal(r.s, 200, r.txt); assert.notEqual(at(a), 'svc/Own#1'); r = await write('PUT', P, { ...own, expectAddr: addrOf(a), verify: false }); assert.deepEqual([r.s, r.j.verified, H.seen.length - n0], [200, undefined, 1]);
});

test('④ 구분 관리와 대상 옮기기 — 만들기 · 고치기 · 순서 · 숨기기 · 지우기(남은 대상이 있으면 거절)', async () => {
  let r = await write('POST', '/kinds', { key: 'db', name: 'DB 서버', base: 'bm-linux', auths: ['password'], features: ['bm-usage'] }); assert.equal(r.s, 200, r.txt); assert.equal((await call('o1', 'POST', '/kinds', { key: 'db', name: 'x', base: 'bm-linux' })).j.code, 'dup-key'); assert.equal((await call('o1', 'PUT', '/kinds/db', { base: 'vm-linux' })).j.code, 'base-fixed');
  r = await write('PUT', '/kinds/db', { name: 'DB', auths: ['password', 'ssh-key'] }); assert.deepEqual([r.s, r.j.kind.name, r.j.kind.auths.length], [200, 'DB', 2]); assert.match(lastAudit().before, /DB 서버/);
  const a = mk(); const item = () => ({ id: a, expectAddr: addrOf(a), expectKey: BM.inheritKeyOf(raw(a)) }); assert.equal((await call('o1', 'POST', '/members', { items: [{ id: a }], kind: 'db' })).j.code, 'moved'); r = await write('POST', '/members', { items: [item()], kind: 'db' }); assert.deepEqual([r.s, raw(a).kind], [200, 'db'], r.txt);
  r = await call('o1', 'DELETE', '/kinds/db'); assert.deepEqual([r.s, r.j.code, r.j.servers], [409, 'in-use', 1]); await write('POST', '/members', { items: [item()], kind: 'bm-linux' }); assert.equal(raw(a).kind, undefined);
  const keys = A.listKinds().map((k) => k.key); assert.equal((await call('o1', 'POST', '/kinds-order', { order: keys.slice(1) })).j.code, 'moved'); assert.equal((await call('o1', 'POST', '/kinds-order', {})).j.code, 'no-change'); r = await write('POST', '/kinds-order', { order: [...keys].reverse(), prefs: [{ key: 'idrac', hidden: true }] }); assert.equal(r.s, 200, r.txt); assert.deepEqual([A.listKinds().map((k) => k.key), A.kindByKey('idrac').hidden], [[...keys].reverse(), true]);
  assert.equal((await write('DELETE', '/kinds/db')).s, 200); assert.equal(A.listKinds().length, 6);
});

test('⑤ 사용 기록 · 변경 이력 · 접속 시험 · 내보내기 — 값이 없고, 못 읽은 목록이 있으면 내보내지 않는다', async () => {
  const a = mk({ name: '=cmd|x', username: 'svc', password: 'Own#1' }); let r = await call('o1', 'POST', '/test', { ref: `bm:${a}` }); assert.deepEqual([r.s, r.j.connected], [200, true], r.txt); for (const ref of ['vm:없음', 'idrac:x', 'zz:1', 'bm:x', '']) assert.deepEqual([(await call('o1', 'POST', '/test', { ref })).s, ref], [404, ref]);
  r = await call('o1', 'GET', '/usage?corp=dca&kind=bm-linux'); assert.ok(r.j.rows.some((x) => x.ref === `bm:${a}` && x.who === '대상 전용' && x.lastOk), r.txt.slice(0, 400)); assert.equal((await call('o1', 'GET', '/usage?corp=dcb')).j.total, 0); assert.equal((await call('o1', 'GET', `/usage?acct=own:${a}`)).j.total, 1);
  r = await call('o1', 'GET', '/history'); assert.ok(r.j.items.length && r.j.audit.length);
  r = await call('o1', 'GET', '/export'); assert.match(r.h.get('content-disposition'), /key-vault\.csv/); const [head, ...rows] = r.txt.replace(/^\uFEFF/, '').trim().split('\r\n'); assert.equal(head, 'corp,kind,scope,target,group,auth,username,domain,password,key,token,expires,features,note'); const mine = rows.find((x) => x.includes('=cmd')); assert.match(mine, /^한국,bm-linux,target,'=cmd\|x,vCenter A,password,svc,,,,,,,$/, '수식으로 읽히지 않게 · 비밀번호 칸은 비운다');
  const F = path.join(DIR, 'bm-storage.json'); const good = fs.readFileSync(F); fs.writeFileSync(F, '{깨짐'); BM._resetForTest?.(); if (BM._resetForTest) { try { assert.equal((await call('o1', 'GET', '/export')).s, 503); const v = (await call('o1', 'GET', '')).j; assert.equal(v.kinds.find((k) => k.key === 'bm-linux').targets, null, '못 읽음은 0 이 아니다'); assert.equal(v.errors.bm.code, 'registry-unreadable'); } finally { for (const f of fs.readdirSync(DIR)) if (f.startsWith('bm-storage.json.corrupt')) fs.rmSync(path.join(DIR, f)); fs.writeFileSync(F, good); BM._resetForTest(); } }
});

test('⑥ 묶음 계정(vCenter × OS) — 거절은 코드를 쓰지 않는다 · 있는데 새로 넣으면 ‘이미 있음’ · 화면이 본 계정과 다르면 거절 · 지우기는 되묻는다', async () => {
  const a = mk(); approve(a); const G = { corp: 'dca', kind: 'bm-linux', groupId: 'vcA', auth: 'password', username: 'grp', password: 'Mon#1' };
  let r = await call('o1', 'GET', '/groups?corp=dca&kind=bm-linux'); assert.deepEqual(r.j.groups.map((x) => [x.groupId, x.has, x.who]), [['vcA', false, '']], '다른 법인의 vCenter 는 없다');
  for (const [bad, k] of [[{ groupId: 'vcB' }, 'bad-group'], [{ corp: 'zz' }, 'bad-corp'], [{ kind: 'network' }, 'no-group'], [{ password: '' }, 'need-secret'], [{ acct: 'a_111111111111' }, 'moved'], [{ groupId: { a: 1 } }, 'not-text'], [{}, 'need-verify']]) { r = await call('o1', 'POST', '/groups/account', { ...G, ...bad }); assert.equal(r.j.code, k, r.txt); }
  r = await write('POST', '/groups/account', { ...G, acct: '', verifyServerId: a }); assert.deepEqual([r.s, r.j.created, at(a), H.seen.at(-1).split(' ')[1]], [200, true, 'grp/Mon#1', 'grp/Mon#1'], r.txt); const id = r.j.account.id; let l = lastAudit(); assert.deepEqual([l.action, l.target], ['key-vault.group.account', 'dca/bm-linux · vcA']); assert.match(l.after, /바뀜/);
  r = await call('o1', 'POST', '/groups/account', { ...G, acct: '' }); assert.deepEqual([r.s, r.j.code, r.j.existing], [409, 'exists', id]);
  r = await call('o1', 'GET', '/groups?corp=dca&kind=bm-linux'); assert.deepEqual([r.j.groups[0].has, r.j.groups[0].who, r.j.groups[0].acct], [true, 'grp', id]);
  const rev = r.j.groups[0].rev; const D = `/groups/account?corp=dca&kind=bm-linux&groupId=vcA&acct=${id}`; for (const x of [await call('o1', 'POST', '/groups/account', { ...G, acct: id, rev: 'old', verifyServerId: a }), await call('o1', 'DELETE', `${D}&rev=old`)]) assert.deepEqual([x.s, x.j.code], [409, 'moved'], x.txt); assert.equal((await call('o1', 'DELETE', `${D}&rev=${rev}`)).j.code, 'confirm-losing');
  r = await call('o1', 'DELETE', `/groups/account?corp=dca&kind=bm-linux&groupId=vcA&acct=${id}`); assert.deepEqual([r.s, r.j.code, r.j.effect.losing], [409, 'confirm-losing', 3], `② 에서 승인한 두 대도 이 묶음이다 — ${r.txt}`);
  r = await write('DELETE', `/groups/account?corp=dca&kind=bm-linux&groupId=vcA&acct=${id}&confirmLosing=1`); assert.deepEqual([r.s, r.j.accountRemoved, at(a)], [200, true, 'no-account'], r.txt); l = lastAudit(); assert.deepEqual([l.action, l.before.includes('grp')], ['key-vault.group.account-delete', true]); noSecret(auditText());
});

test('⑦ 등록부에 없는 서버의 비밀번호 — 목록(값 없음) · 고른 것만 지운다 · 등록부에 있는 것은 지우지 않는다', async () => {
  const { openVaultDb } = await import('../src/keyvault/db.js'); const { sealAlways } = await import('../src/pwrotate/vault.js'); const a = mk({ password: 'Own#1' }); const o = openVaultDb();
  for (const id of ['gone1', 'gone2']) o.db.run("INSERT INTO own_cred (target, sealed, src, moved_at, changed_at, updated_at, addr) VALUES (?, ?, 'set', NULL, 5, 5, '10.9.9.9:22|root')", `bm:${id}`, sealAlways('Mon#2'));
  let r = await call('o1', 'GET', '/orphans'); assert.deepEqual(r.j.items, ['gone1', 'gone2'].map((id) => ({ id, addr: '10.9.9.9:22|root', at: 5, lost: false })));
  for (const ids of [[], [a], ['없음'], 'gone1']) assert.equal((await call('o1', 'POST', '/orphans/delete', { ids })).j.code, 'not-found');
  r = await write('POST', '/orphans/delete', { ids: ['gone1', a] }); assert.deepEqual([r.s, r.j.removed, r.j.kept, r.j.left.n], [200, 1, 1, 1], r.txt); assert.equal(lastAudit().action, 'key-vault.orphans.delete'); assert.equal(at(a), 'root/Own#1');
  assert.deepEqual((await call('o1', 'GET', '/orphans')).j.items.map((x) => x.id), ['gone2']); assert.ok((await call('o1', 'GET', '/history')).j.items.some((x) => x.event === 'purged' && x.target === 'bm:gone1'));
});

test('⑧ 새 키의 형식만 읽는다 — 코드를 묻지 않는다 · 키 내용이 응답 · 감사에 없다 · 저장하지 않는다 · 암호가 없는 키에 암호를 적어도 ‘키 암호 있음’ 이라 하지 않는다', async () => {
  // ssh2 의 생성기는 공개키 첫 바이트가 0 이면 그 바이트를 지워 자기도 못 읽는 키를 낸다(1/256 — rebut113 과 같은 사정) — 읽히는 키가 나올 때까지 만든다
  const gen = (o) => { for (;;) { const k = ssh2.utils.generateKeyPairSync('ed25519', o); if (!(ssh2.utils.parseKey(k.private, o.passphrase) instanceof Error)) return k; } }; const bare = gen({}); const enc = gen({ passphrase: 'Pass#77', cipher: 'aes256-ctr', rounds: 16 }); const KS = await import('../src/bmusage/onboard/keyStore.js');
  const n0 = KS.listKeysRaw().length; const a0 = auditText().length; const body = (k) => k.private.split('\n')[2];
  // 거절 문구에는 형식 안내(‘PRIVATE KEY’ 줄)가 있어 call() 의 글자 검사를 쓰지 않고 키 본문 · 암호로 직접 본다
  const read = async (b) => { const q = await fetch(`http://127.0.0.1:${web.address().port}/api/settings/key-vault/keys/read`, { method: 'POST', headers: { 'x-u': 'o1', 'content-type': 'application/json' }, body: JSON.stringify(b) }); const txt = await q.text(); for (const v of [body(bare), body(enc), 'Pass#77', 'wrong']) assert.ok(!txt.includes(v), txt.slice(0, 200)); return { s: q.status, h: q.headers, txt, j: JSON.parse(txt) }; };
  let r = await read({ privateKey: bare.private, passphrase: 'Pass#77' }); assert.equal(r.s, 200, r.txt); assert.deepEqual([r.j.key.algo, r.j.key.bits, r.j.key.encrypted], ['ed25519', 256, false]); assert.match(r.j.key.fingerprint, /^SHA256:/); assert.equal(r.h.get('cache-control'), 'no-store');
  r = await read({ privateKey: enc.private }); assert.deepEqual([r.s, r.j.ok, r.j.code], [400, false, 'need-passphrase']); r = await read({ privateKey: enc.private, passphrase: 'wrong' }); assert.deepEqual([r.s, r.j.code], [400, 'bad-passphrase']);
  r = await read({ privateKey: enc.private, passphrase: 'Pass#77' }); assert.deepEqual([r.s, r.j.key.encrypted], [200, true]);
  for (const [b, k] of [[{}, 'empty'], [{ privateKey: bare.public }, 'public-only'], [{ privateKey: 'PuTTY-User-Key-File-3: ssh-ed25519' }, 'unsupported-format']]) { r = await read(b); assert.deepEqual([r.s, r.j.code], [400, k]); } assert.equal((await read({ privateKey: ['x'] })).s, 400);
  assert.equal(KS.listKeysRaw().length, n0); assert.ok(!auditText().slice(a0).includes('PRIVATE'));
});

test('⑨ 서버 접속 화면에서 바꾼 것(정지 풀기 · 다시 확인)이 키볼트의 대상 줄에 바로 보인다 — 5초 동안 옛 상태로 남았다', async () => {
  const id = mk({ password: 'Own#1', username: 'svc' }); const line = async () => (await call('o1', 'GET', '/scope?corp=dca&kind=bm-linux')).j.rows.find((r) => r.ref === `bm:${id}`).who; assert.equal(await line(), 'svc');
  assert.equal(BM.setBmServerOwn(id, { username: 'svc2', password: 'Own#1' }).ok, true); assert.equal(await line(), 'svc', '읽은 줄을 함께 쓴다(다른 화면의 저장은 5초 안에 보인다)');
  assert.equal((await call('o1', 'POST', '/../ssh-access/scan', {})).s, 202); assert.equal(await line(), 'svc2');
});
