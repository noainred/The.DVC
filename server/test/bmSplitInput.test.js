// ‘이 서버만의 비밀번호’ 를 바꾸는 입력 — 편집 창이 그렇게 밝힌 저장만 줄에 쓴다(CSV · 옛 화면 · 일괄 적용은 서버 칸에만) · 주소가 바뀌어 지운 것 · 서버를 지울 때 함께 지우는 것을 말한다 ·
//   못 푸는 줄에 다른 계정의 비밀번호가 붙지 않는다 · 빈 OTP 는 실패로 세지 않는다 · 묶는 저장의 웹 판정은 서버 판정과 같다(2026-12-23 점검 store-2 · 3 · 4 · 6 · use-2 · policyv-2).
//   실제 api 라우터 · 실제 등록부 · 실제 키볼트. 등록부 규칙 자체는 bmstorSplits.test.js.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'bmsplitin-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'own,ownb,ownc,ownd,owne,ad'; process.env.SSH_HOSTKEY_POLICY = 'observe'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const SECRETS = { own: generateSecret(), ownb: generateSecret(), ownc: generateSecret(), ownd: generateSecret(), owne: generateSecret() };
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [...Object.keys(SECRETS).map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: SECRETS[username] })), { username: 'ad', role: 'admin' }, { username: 'adm', role: 'admin' }] }));
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const BR = await import('../src/bmusage/onboard/bindRule.js');
const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }] };

const SHARED = 'Shared#Common-1'; const OWN = 'Own#Line-1'; const u = (p) => JSON.stringify(new URL(p, import.meta.url).href);
let seq = 0; const acct = (over = {}) => { seq += 1; const r = KS.saveAccount({ name: `acc-${seq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, ...over }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account; };
const raw = (id) => BM.bmServerRawOf(id); const addrOf = (s) => BR.addrKey(s.host, s.port, s.username);
let n = 0; const add = (over = {}) => { n += 1; const r = BM.saveBmServer({ name: `s${n}`, host: `10.8.0.${n}`, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); return r.server.id; };
const put = (id, acc, password = OWN) => { const r = BM.putBmServerSplits([{ sid: id, acct: acc.id, login: 'monitor', password, expectAddr: addrOf(raw(id)) }]); assert.equal(r.ok, true, JSON.stringify(r)); return r; };
/** 공통 계정으로 붙고 이 서버만의 비밀번호가 있는 서버. */
const split = (acc, over, password = OWN) => { const id = add(over); assert.equal(BM.setBmServerCredRef(id, acc.id, { expectAddr: addrOf(raw(id)) }).ok, true); put(id, acc, password); return id; };
const auth = (id) => REFS.resolveOsAuth(raw(id), { feature: 'bm-usage', peek: true });
const save = (id, over, opt) => { const s = raw(id); return BM.saveBmServer({ id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, ...over }, opt); };
const audit = () => { try { return fs.readFileSync(path.join(DIR, 'audit.ndjson'), 'utf8'); } catch { return ''; } };

let _call = null; let _srv = null; let _onReq = null; after(() => _srv?.close());
async function api() {
  if (_call) return _call;
  const express = (await import('express')).default; const { api: router } = await import('../src/routes/api.js'); const app = express(); app.use(express.json({ limit: '4mb' }));
  app.use((req, _r, next) => { const n1 = req.headers['x-u']; req.user = n1 ? { username: n1, role: 'admin', scope: null } : null; _onReq?.(req); next(); }); app.use('/api', router);
  _srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  _call = async (who, method, p, body) => { const r = await fetch(`http://127.0.0.1:${_srv.address().port}/api${p}`, { method, headers: { 'x-u': who, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const txt = await r.text(); let j = {}; try { j = JSON.parse(txt); } catch { /* CSV */ } return { s: r.status, j, txt }; };
  return _call;
}
const _codes = {};
async function otp(who = 'own') {
  if (!_codes[who]) { const left = 30_000 - (Date.now() % 30_000); if (left < 12_000) await new Promise((r) => setTimeout(r, left + 50)); const c = Math.floor(Date.now() / 30_000); _codes[who] = [c - 1, c, c + 1].map((counter) => generateToken(SECRETS[who], { counter })); }
  assert.ok(_codes[who].length, `${who} 의 OTP 코드를 다 썼다`); return _codes[who].shift();
}
/** 편집 창이 보내는 본문(비밀번호 · 인증 칸은 부르는 쪽이 더한다). */
const formOf = (id, over = {}) => { const s = BM.listBmServers().find((x) => x.id === id); return { id, name: s.name, host: s.host, port: s.port, username: s.username, mounts: s.mounts, credRef: s.credRef || '', keyRef: s.keyRef || '', osAuth: s.osAuth || '', ...over }; };

test('store-2 등록부 — 밝힌 저장(toSplit)만 줄을 바꾼다 · 표지 없는 비밀번호는 서버 칸에만 남고 그 사실을 말한다(splitKept) · 본문에 적은 표지는 뜻이 없다', () => {
  const acc = acct(); const a = split(acc); const was = raw(a).split;
  for (const [name, over] of [['표지 없음', {}], ['본문의 표지', { passwordFor: 'split', toSplit: true }]]) {
    const r = save(a, { password: `File#${name}`, ...over }); assert.equal(r.ok, true); assert.equal(r.splitKept, true, name); assert.deepEqual(raw(a).split, was, `${name}: 줄은 그대로다`); assert.equal(raw(a).password, `File#${name}`, '서버 칸에만'); assert.equal(auth(a).password, OWN, `${name}: 접속은 이 서버만의 비밀번호로`);
    for (const k of ['passwordFor', 'toSplit', 'splitKept']) assert.equal(raw(a)[k], undefined, `${k} 는 서버에 남지 않는다`);
  }
  const t = save(a, { password: 'Typed#1' }, { toSplit: true }); assert.equal(t.ok, true); assert.equal(t.splitKept, undefined); assert.equal(t.splitSaved, true); assert.equal(auth(a).password, 'Typed#1'); assert.equal(raw(a).split.by, 'user'); assert.equal(raw(a).password, 'File#본문의 표지', '서버 칸은 그대로다');
  assert.ok(!JSON.stringify(t).includes('Typed#1'));
  // 비밀번호를 넣지 않은 저장 · 잠든 줄(다른 계정을 쓰는 서버) · 줄이 없는 서버 — 말할 것이 없다
  assert.equal(save(a, { name: '이름만' }).splitKept, undefined); const acc2 = acct({ username: 'svc2', password: 'Shared#Two' });
  assert.equal(BM.setBmServerCredRef(a, acc2.id, { expectAddr: addrOf(raw(a)) }).ok, true); assert.equal(save(a, { password: 'Idle#1' }).splitKept, undefined); assert.equal(raw(a).split.password, 'Typed#1');
  // 잠든 줄에는 표지가 있어도 쓰지 않는다(그 계정으로 붙지 않는다)
  assert.equal(save(a, { password: 'Idle#2' }, { toSplit: true }).ok, true); assert.equal(raw(a).split.password, 'Typed#1'); assert.equal(raw(a).password, 'Idle#2');
  const b = add(); assert.equal(save(b, { password: 'Plain#1' }, { toSplit: true }).splitKept, undefined); assert.equal(raw(b).password, 'Plain#1'); assert.equal(auth(b).password, 'Plain#1');
  // 일괄 적용(온보딩 CSV) — 언제나 표지 없음
  const c = split(acc); const r = BM.applyBmServerBatch([{ id: c, name: 'c', host: raw(c).host, username: 'root', mounts: ['/'], password: 'Batch#1', passwordFor: 'split' }]); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(raw(c).split.password, OWN); assert.equal(auth(c).password, OWN);
});

test('store-4 등록부 — 주소 · 포트가 바뀌어 이 서버만의 비밀번호를 지우면 droppedSecrets 에 split 이 있다 · 지운 것이 없으면 없다', () => {
  const acc = acct(); const own = (id, over, opt) => save(id, { bindApproved: true, credRef: acc.id, ...over }, opt);
  for (const over of [{ host: '10.8.9.1' }, { port: 2222 }]) { const a = split(acc); const r = own(a, over); assert.ok((r.droppedSecrets || []).includes('split'), JSON.stringify(over)); assert.equal(raw(a).split.password, ''); assert.ok(!(own(a, { host: '10.8.9.2', port: 22 }).droppedSecrets || []).includes('split'), '이미 비운 줄은 다시 말하지 않는다'); }
  const b = split(acc); assert.ok((save(b, { host: '10.8.9.3' }).droppedSecrets || []).includes('split'), '공통 계정 지정이 함께 풀려도(승인 없는 저장)');
  const c = split(acc); assert.equal(own(c, { host: '10.8.9.4', password: 'New#1' }, { toSplit: true }).droppedSecrets, undefined, '새 주소의 비밀번호를 함께 넣었다'); assert.equal(auth(c).password, 'New#1');
  const d = split(acc); const r = own(d, { host: '10.8.9.5', password: 'New#2' }); assert.ok(r.droppedSecrets.includes('split'), '표지 없는 비밀번호는 줄의 값이 아니다'); assert.equal(auth(d).code, 'split-missing', '공통 비밀번호로 넘어가지 않는다');
  const e = split(acc); assert.equal(own(e, { name: '이름만', username: 'root' }).droppedSecrets, undefined); assert.equal(raw(e).split.password, OWN);
});

test('store-2 라우트 — 편집 창의 저장(passwordFor split)은 줄에 · 표지 없는 저장은 줄을 두고 그 사실을 글로 돌려준다 · 응답 · 감사에 값이 없다', async () => {
  const call = await api(); const acc = acct(); const a = split(acc);
  const old = await call('own', 'POST', '/tools/bm-storage/servers', { ...formOf(a), password: 'OldUi#1', otp: await otp() });
  assert.equal(old.s, 200, old.txt); assert.equal(old.j.splitKept, true); assert.match(old.j.note, /이 서버만의 비밀번호/); assert.equal(raw(a).split.password, OWN);
  const now = await call('own', 'POST', '/tools/bm-storage/servers', { ...formOf(a), password: 'Edit#1', passwordFor: 'split', otp: await otp() });
  assert.equal(now.s, 200, now.txt); assert.equal(now.j.splitKept, undefined); assert.equal(raw(a).split.password, 'Edit#1'); assert.equal(auth(a).password, 'Edit#1');
  // 권한은 표지와 상관없이 지금 게이트 그대로 — 소유자가 아니면 403 · 표지로 게이트를 넘지 못한다
  const no = await call('adm', 'POST', '/tools/bm-storage/servers', { ...formOf(a), password: 'Adm#1', passwordFor: 'split' }); assert.equal(no.s, 403); assert.equal(raw(a).split.password, 'Edit#1');
  assert.equal((await call('own', 'POST', '/tools/bm-storage/servers', { ...formOf(a), passwordFor: { a: 1 } })).s, 400, '글이 아닌 표지는 거절한다');
  // 주소가 바뀌어 지운 것 — 응답과 감사
  const mv = await call('adm', 'POST', '/tools/bm-storage/servers', { id: a, name: raw(a).name, host: '10.8.8.1', port: 22, username: 'root', mounts: ['/'] }); assert.equal(mv.s, 200, mv.txt); assert.ok(mv.j.droppedSecrets.includes('split'));
  const log = audit(); assert.match(log, /이 서버만의 비밀번호 바꿈\(값 미기재\)/); assert.match(log, /이 서버만의 비밀번호 지움/);
  for (const x of [old.txt, now.txt, mv.txt, log]) for (const v of ['OldUi#1', 'Edit#1', OWN, SHARED]) assert.ok(!x.includes(v), v);
});

test('use-2 라우트 — 서버를 지우면 이 서버만의 비밀번호도 지웠다고 말한다 · 없으면 말하지 않는다 · 없는 서버는 404', async () => {
  const call = await api(); const acc = acct(); const a = split(acc); const b = add();
  const r = await call('adm', 'DELETE', `/tools/bm-storage/servers/${a}`); assert.equal(r.s, 200); assert.equal(r.j.splitRemoved, true); assert.match(r.j.note, /이 서버만의 비밀번호도/); assert.match(audit(), /이 서버만의 비밀번호도 지움/); assert.ok(!r.txt.includes(OWN));
  const r2 = await call('adm', 'DELETE', `/tools/bm-storage/servers/${b}`); assert.equal(r2.s, 200); assert.equal(r2.j.splitRemoved, undefined); assert.equal(r2.j.note, undefined);
  assert.equal((await call('adm', 'DELETE', '/tools/bm-storage/servers/nope')).s, 404);
});

test('store-2 CSV 가져오기 — 이름이 줄의 로그인과 같아도 줄을 덮지 않는다 · 미리보기와 결과가 대수로 말한다 · 비밀번호 칸이 빈 행 · 줄이 쓰이지 않는 서버는 세지 않는다', async () => {
  const call = await api(); const acc = acct(); const a = split(acc, { username: 'monitor' }); const b = split(acc, { username: 'monitor' }); const plain = add({ username: 'monitor' });
  const idle = split(acc, { username: 'monitor' }); assert.equal(BM.setBmServerCredRef(idle, acct({ username: 'svc3' }).id, { expectAddr: addrOf(raw(idle)) }).ok, true);
  const csv = (ids, pw) => ['name,host,port,username,mounts,password', ...ids.map((id) => [raw(id).name, raw(id).host, 22, 'monitor', '/', id === b ? '' : pw].join(','))].join('\n');
  const text = csv([a, b, plain, idle], 'File#1');
  const dry = await call('own', 'POST', '/tools/bm-storage/import', { csv: text, dryRun: true }); assert.equal(dry.s, 200, dry.txt); assert.equal(dry.j.splitKept, 1); assert.equal(dry.j.notes.length, 1); assert.match(dry.j.notes[0], /이 서버만의 비밀번호로 접속하는 서버 1대/); assert.match(dry.j.notes[0], /서버 편집 창/);
  const r = await call('own', 'POST', '/tools/bm-storage/import', { csv: text, overwrite: true, otp: await otp() }); assert.equal(r.s, 200, r.txt); assert.equal(r.j.overwritten, 4, r.txt); assert.equal(r.j.splitKept, 1); assert.match(r.j.notes[0], /1대/);
  assert.equal(raw(a).split.password, OWN); assert.equal(auth(a).password, OWN); assert.equal(raw(a).password, 'File#1'); assert.equal(raw(b).split.password, OWN); assert.equal(auth(plain).password, 'File#1');
  assert.match(audit(), /이 서버만의 비밀번호는 그대로 둔 서버 1/); for (const x of [dry.txt, r.txt, audit()]) assert.ok(!x.includes('File#1') && !x.includes(OWN));
  // 물려받는 서버 — 넣은 비밀번호가 서버 자신의 것이 되어 접속에 쓰인다. ‘접속에는 쓰지 않습니다’ 에 세지 않는다(줄은 그대로)
  const ST = await import('../src/sshaccess/state.js'); assert.equal(ST.setAssign('vcA', 'all', { account: acc.id, auth: '' }, { by: 'own' }).ok, true); const inh = add({ username: 'monitor', os: 'linux' }); assert.equal(BM.setBmServerInherit(inh, { on: true, expectAddr: addrOf(raw(inh)), by: 'own' }).ok, true); put(inh, acc);
  assert.equal(auth(inh).password, OWN, '전제 — 물려받아 이 서버만의 비밀번호로 붙는다'); const inhDry = await call('own', 'POST', '/tools/bm-storage/import', { csv: csv([inh], 'File#3'), dryRun: true }); assert.equal(inhDry.j.splitKept, undefined, inhDry.txt);
  const inhRun = await call('ownc', 'POST', '/tools/bm-storage/import', { csv: csv([inh], 'File#3'), overwrite: true, otp: await otp('ownc') }); assert.equal(inhRun.j.overwritten, 1, inhRun.txt); assert.equal(inhRun.j.splitKept, undefined); assert.equal(auth(inh).password, 'File#3'); assert.equal(raw(inh).split.password, OWN);
  const none = await call('own', 'POST', '/tools/bm-storage/import', { csv: csv([plain], 'File#2'), dryRun: true }); assert.equal(none.j.splitKept, undefined); assert.equal(none.j.notes, undefined);
});

test('policyv-2 라우트 — 빈 OTP 는 실패로 세지 않는다(다섯 번 넘게 눌러도 잠기지 않는다) · 칸을 열라고 답한다 · 틀린 OTP 는 예전처럼 센다', async () => {
  const call = await api(); const acc = acct(); const a = split(acc); const body = formOf(a, { host: '10.8.7.1' });
  for (let i = 0; i < 7; i += 1) for (const blank of [undefined, '', '   ']) { const r = await call('ownb', 'POST', '/tools/bm-storage/servers', { ...body, ...(blank === undefined ? {} : { otp: blank }) }); assert.equal(r.s, 403); assert.equal(r.j.needOtp, true); assert.match(r.j.reason, /OTP 6자리/); assert.doesNotMatch(r.j.reason, /잠/); }
  assert.equal(raw(a).host, BM.listBmServers().find((s) => s.id === a).host); assert.notEqual(raw(a).host, '10.8.7.1');
  const ok = await call('ownb', 'POST', '/tools/bm-storage/servers', { ...body, otp: await otp('ownb') }); assert.equal(ok.s, 200, ok.txt); assert.equal(raw(a).host, '10.8.7.1'); assert.equal(raw(a).credRef, acc.id);
  const bad = await call('ownb', 'POST', '/tools/bm-storage/servers', { ...body, host: '10.8.7.2', otp: '000000' }); assert.equal(bad.s, 403); assert.equal(bad.j.needOtp, true); assert.equal(raw(a).host, '10.8.7.1');
  // OTP 를 등록하지 않은 소유자(AD)는 예전처럼 통과한다
  const ad = await call('ad', 'POST', '/tools/bm-storage/servers', { ...body, host: '10.8.7.3' }); assert.equal(ad.s, 200, ad.txt); assert.equal(raw(a).host, '10.8.7.3');
});

test('policyv-2 화면 판정 — 묶는 저장인가(웹 bindsOnSave)가 서버(bindRule.bindOfWrite)와 같은 입력에서 같은 답이다', async () => {
  const W = await import('../../web/src/views/tools/bmOnboardText.js'); const A1 = 'a_0123456789ab'; const A2 = 'a_ba9876543210'; const K1 = 'k_0123456789ab';
  const saved = [null, {}, { credRef: A1 }, { credRef: A1, osAuth: 'password' }, { keyRef: K1 }, { keyRef: K1, credRef: A1 }].map((x) => x && { id: 'x', host: 'H1.example', port: 22, username: 'root', ...x }); let binds = 0; let total = 0;
  for (const s of saved) for (const host of ['h1.example', ' H1.example ', '10.0.0.1']) for (const port of [22, '22', '', 2222]) for (const username of ['root', '', 'ROOT', 'svc']) for (const ref of [{}, { credRef: '', keyRef: '', osAuth: '' }, { credRef: A1, keyRef: '', osAuth: s?.osAuth || '' }, { credRef: A1 }, { credRef: A2, keyRef: '', osAuth: '' }, { keyRef: K1, credRef: '', osAuth: '' }, { keyRef: K1 }, { osAuth: 'password' }, { keyRef: '' }]) {
    const body = { ...(s ? { id: 'x' } : {}), host, port, username, ...ref }; const want = BR.bindOfWrite(s, body).binds; total += 1; if (want) binds += 1;
    assert.equal(W.bindsOnSave(s, body), want, JSON.stringify({ s, body }));
  }
  assert.ok(binds > 100 && total - binds > 100, `양쪽 답이 모두 있다(${binds}/${total})`);
});

test('store-2 내보내기(평문 포탈) — 비밀번호 포함 파일은 이 서버만의 비밀번호가 빠졌다고 대수로 말한다(값 없음) · 다시 가져와도 줄이 그대로다', async () => {
  const call = await api(); const acc = acct(); const a = split(acc); const lines = BM.listBmServers().filter((s) => s.split).length;
  VAULT.saveSecretsPolicy({ mode: 'plain' });
  try {
    const page = await call('own', 'GET', '/tools/bm-storage'); assert.equal(page.s, 200);
    const r = await call('own', 'GET', '/tools/bm-storage/export.csv?secrets=1'); assert.equal(r.s, 200, r.txt.slice(0, 200)); assert.ok(!r.txt.includes(OWN) && !r.txt.includes(SHARED)); const last = r.txt.trimEnd().split('\r\n').at(-1);
    assert.match(last, /^"?# /); assert.match(last, new RegExp(`이 서버만의 비밀번호로 접속하는 서버 \\d+대`)); assert.match(audit(), /이 서버만의 비밀번호 \d+대는 뺌/); assert.ok(lines >= 1);
    const plain = await call('own', 'GET', '/tools/bm-storage/export.csv'); assert.doesNotMatch(plain.txt, /이 서버만의 비밀번호/, '비밀번호를 싣지 않는 파일에는 빠진 것이 없다');
    const { parseBmServersCsv } = await import('../src/bmstor/csv.js'); assert.equal(parseBmServersCsv(r.txt).rows.length, BM.listBmServers().length, '안내 줄은 서버로 읽히지 않는다');
    const back = await call('own', 'POST', '/tools/bm-storage/import', { csv: r.txt, overwrite: true }); assert.equal(back.s, 200, back.txt); assert.equal(raw(a).split.password, OWN); assert.equal(auth(a).password, OWN);
  } finally { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
});

test('store-6 — 못 푸는 잠든 줄(X)을 다른 계정(Y)으로 나눴다가 되돌려도 X 의 줄에 Y 의 비밀번호가 붙지 않는다(다시 시작한 뒤에도) · 못 푼 값은 이름만 저장해도 지켜진다', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'bmsplit6-')); const at = (f) => path.join(dir, f); const key = (c) => fs.writeFileSync(at('secrets-key'), c.repeat(43), { mode: 0o600 });
  for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(at(f), JSON.stringify({ mode: 'encrypted', level: 1 })); key('A');
  const run = (code, lost = '') => JSON.parse(execFileSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `const print = console.log; for (const k of ['log', 'warn', 'error']) console[k] = () => {}; const out = {}; const X = 'a_0123456789ab'; const Y = 'a_ba9876543210';
    const SV = await import(${u('../src/security/secretVault.js')}); const R = await import(${u('../src/bmstor/registry.js')}); const { addrKey } = await import(${u('../src/bmusage/onboard/bindRule.js')}); const fs = (await import('node:fs')).default; const REG = ${JSON.stringify(at('bm-storage.json'))};
    const st = () => { const s = R.bmServerRawOf('s'); return s.split ? { acct: s.split.acct, password: s.split.password, issue: s.split.issue || '' } : null; };
    ${code}; print('@@' + JSON.stringify(out));`], { env: { ...process.env, CONFIG_DIR: dir, SECRETS_KEY_LOST: lost }, encoding: 'utf8' }).split('@@')[1]);
  try {
    run("fs.writeFileSync(REG, JSON.stringify(SV.sealSecretsDeep({ servers: [{ id: 's', name: 's', host: '10.7.0.1', port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, credRef: Y }], splits: [{ id: 's~split', sid: 's', acct: X, username: 'monitor', host: '10.7.0.1', port: 22, password: 'Line#X', at: 1, by: 'rotate' }], settings: {} }))); R.listBmServersRaw(); R.saveBmSettings({ intervalMinutes: 7 }); out.st = st();");
    for (const f of fs.readdirSync(dir)) if (f.startsWith('keyvault')) fs.rmSync(at(f), { force: true, recursive: true }); fs.rmSync(at('secrets-key'));   // 키를 잃고 안내된 절차(SECRETS_KEY_LOST)로 다시 시작
    const r = run("out.before = st(); const p = R.putBmServerSplits([{ sid: 's', acct: Y, login: 'monitor', password: 'Shared#Y', expectAddr: addrKey('10.7.0.1', 22, 'root') }]); out.put = p.ok || p.code; out.mid = st(); out.undo = p.undo(['s'], { sharedOf: () => 'Shared#Y' }); out.after = st(); const s = R.bmServerRawOf('s'); out.name = R.saveBmServer({ id: 's', name: '이름만', host: s.host, port: s.port, username: s.username, mounts: s.mounts }).ok; out.later = st();", 'true');
    assert.deepEqual(r.before, { acct: 'a_0123456789ab', password: '', issue: 'vault-value-lost' }, '전제 — X 의 줄을 못 푼다'); assert.equal(r.put, true); assert.equal(r.mid.password, 'Shared#Y'); assert.deepEqual(r.undo.done, ['s']);
    for (const k of ['after', 'later']) assert.deepEqual(r[k], { acct: 'a_0123456789ab', password: '', issue: 'vault-value-lost' }, `${k}: X 의 이름으로 Y 의 비밀번호가 나가면 안 된다`);
    assert.deepEqual(run('out.st = st();').st, { acct: 'a_0123456789ab', password: '', issue: 'vault-value-lost' }, '다시 시작한 뒤에도'); key('A'); assert.equal(run('out.st = st();').st.password, 'Line#X', '원래 키가 돌아오면 제 값이다');
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 임시 폴더 — 정리 실패는 시험 결과가 아니다 */ } }
});

/* ── 2026-12-24 재점검 stq-3 · 4 · 5 · 6 — 같은 라우트의 다른 입구 ── */
const csvOf = (ids, pw, user = 'monitor') => ['name,host,port,username,mounts,password', ...ids.map((id) => [raw(id).name, raw(id).host, 22, user, '/', pw].join(','))].join('\n');
const inherit = (id) => assert.equal(BM.setBmServerInherit(id, { on: true, expectAddr: addrOf(raw(id)), by: 'own' }).ok, true);

test('stq-3 CSV 가져오기 — 물려받는 서버에 비밀번호가 든 행은 물려받지 않게 된다고 대수로 말한다(미리보기 · 결과 · 감사) · 자기 비밀번호가 있는 서버 · 빈 칸 · 승인이 없는 서버 · 덮어쓰지 않은 행은 세지 않는다 · 동작은 그대로다', async () => {
  const call = await api(); const acc = acct(); const ST = await import('../src/sshaccess/state.js'); assert.equal(ST.setAssign('vcA', 'all', { account: acc.id, auth: '' }, { by: 'own' }).ok, true);
  const mk = (over = {}) => add({ username: 'monitor', os: 'linux', ...over }); const a = mk(); inherit(a); put(a, acc); const b = mk(); inherit(b); const own = mk({ password: 'Mine#1' }); const pend = mk();
  assert.deepEqual([a, b, own, pend].map((id) => auth(id).password || ''), [OWN, SHARED, 'Mine#1', ''], '전제'); const text = csvOf([a, b, own, pend], 'File#7'); const before = audit().length;
  const dry = await call('own', 'POST', '/tools/bm-storage/import', { csv: text, dryRun: true }); assert.equal(dry.s, 200, dry.txt); assert.equal(dry.j.inheritLost, 2, dry.txt); assert.equal(dry.j.splitKept, undefined); assert.equal(dry.j.notes.length, 1); assert.match(dry.j.notes[0], /물려받는 서버 2대/); assert.match(dry.j.notes[0], /그 가운데 1대가 쓰던 이 서버만의 비밀번호/);
  const blank = await call('own', 'POST', '/tools/bm-storage/import', { csv: csvOf([a, b], ''), dryRun: true }); assert.equal(blank.j.inheritLost, undefined, '비밀번호 칸이 비면 물려받기는 그대로다'); assert.equal(blank.j.notes, undefined);
  const keep = await call('own', 'POST', '/tools/bm-storage/import', { csv: csvOf([b], ''), overwrite: true }); assert.deepEqual([keep.j.overwritten, keep.j.inheritLost, keep.j.notes], [1, undefined, undefined], keep.txt); assert.equal(auth(b).password, SHARED, '전제 — 여전히 물려받는다');
  const skip = await call('own', 'POST', '/tools/bm-storage/import', { csv: text }); assert.equal(skip.j.skipped.length, 4, skip.txt); assert.equal(skip.j.inheritLost, undefined, '덮어쓰지 않은 행은 바뀌지 않는다'); assert.equal(auth(a).password, OWN);
  const r = await call('ownd', 'POST', '/tools/bm-storage/import', { csv: text, overwrite: true, otp: await otp('ownd') }); assert.equal(r.j.overwritten, 4, r.txt); assert.equal(r.j.inheritLost, 2); assert.match(r.j.notes[0], /물려받던 서버 2대/); assert.match(r.j.notes[0], /그 가운데 1대/);
  assert.deepEqual([a, b, own].map((id) => auth(id).password), ['File#7', 'File#7', 'File#7'], '동작은 그대로'); assert.equal(raw(a).split.password, OWN, '줄은 남는다'); assert.match(audit().slice(before), /물려받지 않게 된 서버 2/); for (const x of [dry.txt, r.txt, audit()]) assert.ok(!x.includes('File#7') && !x.includes(OWN) && !x.includes(SHARED));
  const again = await call('own', 'POST', '/tools/bm-storage/import', { csv: text, dryRun: true }); assert.equal(again.j.inheritLost, undefined, '이미 자기 비밀번호로 접속한다'); assert.equal(BM.setBmServerInherit(a, { on: true, clearOwn: true, expectAddr: addrOf(raw(a)), by: 'own' }).ok, true); assert.equal(auth(a).password, OWN, '안내한 대로 되돌리면 다시 물려받고 이 서버만의 비밀번호로 붙는다'); ST.setAssign('vcA', 'all', null, { by: 'own' });
});

test('stq-4 편집 창 — 로그인 이름이 같은 다른 공통 계정을 고르면 그 비밀번호로 붙지 못할 수 있다고 고르기 목록과 저장 응답이 말한다(막지 않는다) · 이름이 다르면 · 키로 붙으면 · 지금 계정이면 · 줄이 없으면 말하지 않는다', async () => {
  const call = await api(); const X = acct(); const Z = acct(); const other = acct({ username: 'svc4' }); const key = KS.addKey({ name: 'k-stq4', publicKey: '', privateKey: (await import('node:crypto')).generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } }).privateKey }, { by: 'own' }); assert.equal(key.ok, true, JSON.stringify(key)); const K = acct({ keyRef: key.key.id });
  const a = split(X); const plain = add();
  const flags = async (id) => { const r = await call('own', 'GET', `/tools/bm-storage/auth-choices?id=${id}&name=${raw(id).name}&host=${raw(id).host}`); assert.equal(r.s, 200, r.txt); for (const v of [OWN, SHARED, 'monitor/']) assert.ok(!r.txt.includes(v)); return new Map(r.j.accounts.map((x) => [x.id, x.splitOther])); };
  const f = await flags(a); assert.deepEqual([X, Z, other, K].map((x) => f.get(x.id)), [undefined, true, undefined, undefined]); assert.deepEqual([...(await flags(plain)).values()].filter(Boolean), []);
  // 비밀번호로 고정한 서버면 기본 키가 있는 계정도 비밀번호로 붙는다
  const pin = split(X); const s0 = raw(pin); assert.equal(BM.saveBmServer({ ...formOf(pin), osAuth: 'password', bindApproved: true }).ok, true); assert.equal(raw(pin).osAuth, 'password', JSON.stringify(s0.osAuth)); assert.equal((await flags(pin)).get(K.id), true);
  const go = async (id, credRef) => { const r = await call('owne', 'POST', '/tools/bm-storage/servers', { ...formOf(id), credRef, keyRef: '', otp: await otp('owne') }); assert.equal(r.s, 200, r.txt); assert.equal(raw(id).credRef, credRef, '막지 않는다'); return r.j; };
  const r = await go(a, Z.id); assert.equal(r.splitOther, true); assert.match(r.note, /고른 공통 계정의 비밀번호로는 붙지 못할 수 있습니다/); assert.equal(auth(a).password, SHARED, '그 비밀번호는 잠들고 공통 비밀번호가 나간다'); assert.equal(raw(a).split.password, OWN);
  assert.equal((await flags(a)).get(Z.id), undefined, '지금 쓰는 계정은 고르는 것이 아니다'); const same = await call('own', 'POST', '/tools/bm-storage/servers', formOf(a, { name: '이름만' })); assert.equal(same.s, 200, same.txt); assert.deepEqual([same.j.splitOther, same.j.note], [undefined, undefined], '묶음이 바뀌지 않는 저장');
  const b = split(X); const r2 = await go(b, other.id); assert.deepEqual([r2.splitOther, r2.note], [undefined, undefined]);
});

test('stq-5 CSV 가져오기 — 빈 OTP 는 실패로 세지 않는다(일곱 번 눌러도 잠기지 않는다) · needOtp 로 답하고 아무것도 저장하지 않는다', async () => {
  const call = await api(); const a = add({ username: 'monitor' }); const text = csvOf([a], 'File#5');
  for (let i = 0; i < 7; i += 1) for (const blank of [undefined, '', '  ']) { const r = await call('ownd', 'POST', '/tools/bm-storage/import', { csv: text, overwrite: true, ...(blank === undefined ? {} : { otp: blank }) }); assert.equal(r.s, 403, r.txt); assert.equal(r.j.needOtp, true); assert.match(r.j.reason, /OTP 6자리/); assert.doesNotMatch(r.j.reason, /잠/); }
  assert.equal(raw(a).password, ''); const ok = await call('ownd', 'POST', '/tools/bm-storage/import', { csv: text, overwrite: true, otp: await otp('ownd') }); assert.equal(ok.s, 200, ok.txt); assert.equal(raw(a).password, 'File#5');
  // OTP 를 등록하지 않은 소유자(AD)는 코드 없이 통과한다 — 미리보기가 그렇게 알려 화면이 단추를 막지 않는다
  const dry = await call('own', 'POST', '/tools/bm-storage/import', { csv: text, dryRun: true }); assert.deepEqual([dry.j.ownerOtpRows, dry.j.ownOtp], [{ add: 0, overwrite: 1 }, undefined]); const adDry = await call('ad', 'POST', '/tools/bm-storage/import', { csv: text, dryRun: true }); assert.deepEqual([adDry.j.ownerOtpRows, adDry.j.ownOtp], [{ add: 0, overwrite: 1 }, false]); const ad = await call('ad', 'POST', '/tools/bm-storage/import', { csv: text, overwrite: true }); assert.equal(ad.s, 200, ad.txt);
});

test('stq-6 일괄 변경이 바꾸는 중인 서버 — 공통 계정 · 키를 새로 묶거나 바꾸는 저장만 409 busy(OTP 를 쓰지 않는다) · 다른 저장과 회차 자신의 저장은 막지 않는다 · 끝나면 된다', async () => {
  const call = await api(); const { holdServers, splitBusy } = await import('../src/pwrotate/splitShared.js'); const acc = acct(); const a = add(); const c = split(acc); const other = add(); const hold = (id) => holdServers([{ key: `bm:${id}`, host: raw(id).host, port: 22, channel: 'ssh' }]);
  const free = await hold(a); const free2 = await hold(c); assert.ok(splitBusy(a) && splitBusy(c) && !splitBusy(other), '전제');
  try {
    for (const body of [formOf(a, { credRef: acc.id }), formOf(a, { credRef: acc.id, otp: '000000' }), formOf(c, { host: '10.8.9.9' })]) { const r = await call('ownc', 'POST', '/tools/bm-storage/servers', body); assert.equal(r.s, 409, r.txt); assert.equal(r.j.code, 'busy'); assert.match(r.j.reason, /바꾸는 중입니다/); }
    assert.equal(raw(a).credRef || '', ''); assert.notEqual(raw(c).host, '10.8.9.9');
    const name = await call('ownc', 'POST', '/tools/bm-storage/servers', formOf(c, { name: '이름만' })); assert.equal(name.s, 200, name.txt); assert.equal(raw(c).name, '이름만'); assert.equal(BM.saveBmServer({ ...formOf(a), password: 'Rot#1' }).ok, true, '회차 자신의 저장(등록부 함수)은 막지 않는다');
    // OTP 를 확인하는 사이에 회차가 시작됐다 — 저장하지 않는다(OTP 칸을 처음 읽을 때 시작시킨다)
    let started = null; const code = await otp('ownc'); _onReq = (req) => { Object.defineProperty(req.body, 'otp', { enumerable: true, get() { started ??= hold(other); return code; } }); };
    try { const late = await call('ownc', 'POST', '/tools/bm-storage/servers', formOf(other, { credRef: acc.id })); assert.ok(started, '전제'); assert.deepEqual([late.s, late.j.code], [409, 'busy'], late.txt); assert.equal(raw(other).credRef || '', ''); } finally { _onReq = null; (await started)?.(); }
  } finally { free(); free2(); }
  const done = await call('ownc', 'POST', '/tools/bm-storage/servers', formOf(a, { credRef: acc.id, otp: await otp('ownc') })); assert.equal(done.s, 200, done.txt); assert.equal(raw(a).credRef, acc.id);
});
