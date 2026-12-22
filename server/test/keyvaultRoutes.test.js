// 키볼트 단계 1 — 라우트: 서버 비밀번호를 넣는 저장 · 가져오기는 설정 소유자 + 본인 OTP(D4) · 비밀번호 포함 내보내기 닫음(재컨펌 ③) · 상태 화면은 소유자만(재컨펌 ④) ·
//   평문 저장 방식 포탈은 예전 그대로(D10) · 저장소를 못 읽으면 503 · 응답 · 감사에 값 없음 · 폴러는 그 서버에 접속하지 않음 · 일괄 비밀번호 변경의 반영(E2).
//   실제 api 라우터 · 실제 등록부 · 실제 secretVault. 설계 docs/design/key-vault/README.md §4.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'kvroute-'));
process.env.CONFIG_DIR = DIR;
process.env.AUTH_ENABLED = 'true';
process.env.DATA_SOURCE = 'live';
process.env.SETTINGS_OWNERS = 'own,own2,sown';
process.env.SSH_HOSTKEY_POLICY = 'observe';
process.env.SSRF_ALLOW_LOOPBACK = 'true';
delete process.env.CENTRAL_URL;
test.after(() => { try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

const { generateSecret, generateToken } = await import('../src/auth/totp.js');
const SECRETS = { own: generateSecret(), own2: generateSecret() };
fs.writeFileSync(path.join(DIR, 'users.json'), JSON.stringify({ users: [
  { username: 'own', role: 'admin', totpEnabled: true, totpSecret: SECRETS.own }, { username: 'own2', role: 'admin', totpEnabled: true, totpSecret: SECRETS.own2 },
  { username: 'sown', role: 'admin', scope: { vcenters: ['vcA'] } },
  { username: 'adm', role: 'admin' }, { username: 'op', role: 'operator' },
] }));
const VAULT = await import('../src/security/secretVault.js');
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import('../src/bmstor/registry.js');
const KDB = await import('../src/keyvault/db.js');
const { store } = await import('../src/store.js');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }] };

async function api(t) {
  const express = (await import('express')).default;
  const { api: router } = await import('../src/routes/api.js');
  const USERS = { own: { username: 'own', role: 'admin', scope: null }, own2: { username: 'own2', role: 'admin', scope: null }, adm: { username: 'adm', role: 'admin', scope: null },
    op: { username: 'op', role: 'operator', scope: null }, sown: { username: 'sown', role: 'admin', scope: { vcenters: ['vcA'] } } };
  const app = express(); app.use(express.json({ limit: '4mb' }));
  app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
  app.use('/api', router);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => srv.close());
  return async (u, method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/api${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const txt = await r.text(); let j = {}; try { j = JSON.parse(txt); } catch { /* */ }
    return { s: r.status, j, txt, h: r.headers };
  };
}
/** OTP 코드(1회용 — 사용자마다 앞 counter 부터 세 개). 네 번째가 필요하면 다른 소유자(own2)로 부른다 — 시험이 다음 창을 기다리지 않게. */
const _codes = {};
async function otp(user = 'own') {
  if (!_codes[user]) {
    const left = 30_000 - (Date.now() % 30_000); if (left < 12_000) await new Promise((r) => setTimeout(r, left + 50));
    const n = Math.floor(Date.now() / 30_000); _codes[user] = [n - 1, n, n + 1].map((counter) => generateToken(SECRETS[user], { counter }));
  }
  assert.ok(_codes[user].length, `${user} 의 OTP 코드를 다 썼다`);
  return _codes[user].shift();
}
/** 저장소를 못 읽는 상태로(파일을 깨진 것으로 바꾼다 · 등록부의 키볼트 상태는 저장 방식을 껐다 켜서 비운다 — 재시작 흉내). 되돌리는 함수를 준다. */
function breakVault() {
  const again = () => { VAULT.saveSecretsPolicy({ mode: 'plain' }); BM.listBmServersRaw(); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); };
  KDB._resetVaultDbForTest(); const F = KDB.FILE(); const good = fs.readFileSync(F);
  for (const f of [`${F}-wal`, `${F}-shm`]) fs.rmSync(f, { force: true });
  fs.writeFileSync(F, Buffer.from('이것은 데이터베이스가 아니다'.repeat(200))); again();
  return () => { KDB._resetVaultDbForTest(); fs.writeFileSync(F, good); again(); };
}
const pw = (id) => BM.listBmServersRaw().find((s) => s.id === id)?.password;
const audit = () => { try { return fs.readFileSync(path.join(DIR, 'audit.ndjson'), 'utf8'); } catch { return ''; } };
const base = { name: 'bm-a', host: '10.77.0.1', port: 22, username: 'root', mounts: ['/'] };
let ID = '';

test('① 서버 비밀번호 저장 — 소유자가 아니면 403 · OTP 없으면 거절 · 소유자 + OTP 만 · 응답 · 감사에 값이 없다', async (t) => {
  const call = await api(t);
  const noPw = await call('adm', 'POST', '/tools/bm-storage/servers', base);
  assert.equal(noPw.s, 200, '비밀번호 없는 저장은 전 법인 관리자도 예전처럼'); ID = noPw.j.server.id;
  const adm = await call('adm', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#1' });
  assert.equal(adm.s, 403); assert.match(adm.j.reason, /설정 소유자/); assert.equal(pw(ID), '', '거절이면 저장하지 않는다');
  const sown = await call('sown', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#1' });
  assert.equal(sown.s, 403, '범위가 정해진 소유자는 등급이 아니다');
  const no = await call('own', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#1' });
  assert.ok(no.s >= 400 && no.s < 500, `OTP 없이 ${no.s}`); assert.equal(pw(ID), '');
  const bad = await call('own', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#1', otp: '000000' });
  assert.ok(bad.s >= 400 && bad.s < 500); assert.equal(pw(ID), '');
  const ok = await call('own', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#1', otp: await otp() });
  assert.equal(ok.s, 200, ok.txt.slice(0, 200)); assert.equal(pw(ID), 'Gate#1'); assert.equal(ok.txt.includes('Gate#1'), false);
  // 비우거나 가림 표시로 보낸 비밀번호는 ‘넣는 저장’ 이 아니다 — 예전처럼 유지하고 게이트도 없다
  for (const p of ['', '********', null]) { const r = await call('adm', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, name: 'bm-a2', password: p }); assert.equal(r.s, 200, `password=${JSON.stringify(p)} → ${r.s}`); assert.equal(pw(ID), 'Gate#1'); }
  const wrongType = await call('own', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: { a: 1 } });
  assert.equal(wrongType.s, 400, '비밀번호는 글자만');
  const list = await call('adm', 'GET', '/tools/bm-storage'); assert.equal(list.j.keyvault, true); assert.equal(list.txt.includes('Gate#1'), false);
  assert.match(audit(), /비밀번호 바꿈\(값 미기재\)/); assert.equal(audit().includes('Gate#1'), false);
});

test('② 판정 거부가 OTP 를 쓰지 않는다 — 소유자가 아닌 요청에 실린 올바른 코드는 남는다', async (t) => {
  const call = await api(t);
  const code = await otp();
  assert.equal((await call('adm', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#2', otp: code })).s, 403);
  assert.equal((await call('own', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#2', otp: code })).s, 200, '같은 코드가 아직 쓸 수 있다');
  assert.equal(pw(ID), 'Gate#2');
});

test('③ CSV — 비밀번호 포함 내보내기는 409 · 미리보기는 OTP 를 묻지 않고 알려 주기만 · 적용은 소유자 + OTP', async (t) => {
  const call = await api(t);
  for (const u of ['adm', 'own']) {
    const r = await call(u, 'GET', '/tools/bm-storage/export.csv?secrets=1');
    assert.equal(r.txt.includes('Gate#2'), false); assert.ok(r.s === 409 || r.s === 403, `${u} ${r.s}`);
  }
  assert.equal((await call('own', 'GET', '/tools/bm-storage/export.csv?secrets=1')).j.code, 'keyvault-no-export');
  const plain = await call('adm', 'GET', '/tools/bm-storage/export.csv'); assert.equal(plain.s, 200); assert.equal(plain.txt.includes('Gate#2'), false);
  const csv = 'name,host,port,username,password,mounts\nbm-b,10.77.0.2,22,root,Csv#B1,/\nbm-c,10.77.0.3,22,root,,/\n';
  const dry = await call('adm', 'POST', '/tools/bm-storage/import', { csv, dryRun: true });
  assert.equal(dry.s, 200, dry.txt.slice(0, 200)); assert.equal(dry.j.needsOwnerOtp, true); assert.equal(dry.j.passwordRows, 1); assert.equal(dry.txt.includes('Csv#B1'), false);
  assert.equal((await call('adm', 'POST', '/tools/bm-storage/import', { csv })).s, 403);
  const no = await call('own', 'POST', '/tools/bm-storage/import', { csv }); assert.ok(no.s >= 400 && no.s < 500);
  assert.equal(BM.listBmServersRaw().length, 1, '거절이면 한 줄도 들어가지 않는다');
  const noPw = await call('adm', 'POST', '/tools/bm-storage/import', { csv: 'name,host,port,username,password,mounts\nbm-c,10.77.0.3,22,root,,/\n' });
  assert.equal(noPw.s, 200, '비밀번호 칸이 빈 파일은 예전처럼'); assert.equal(noPw.j.added, 1);
  const ok = await call('own', 'POST', '/tools/bm-storage/import', { csv, overwrite: true, otp: await otp() });
  assert.equal(ok.s, 200, ok.txt.slice(0, 200)); assert.equal(ok.j.added, 1); assert.equal(ok.txt.includes('Csv#B1'), false);
  assert.equal(BM.listBmServersRaw().find((s) => s.host === '10.77.0.2').password, 'Csv#B1');
  // 저장될 비밀번호 행이 없으면(덮어쓰기를 허용하지 않은 기존 행 · 오류 행) OTP 를 묻지도 쓰지도 않는다 — 비밀번호도 들어가지 않는다
  const none = await call('adm', 'POST', '/tools/bm-storage/import', { csv: 'name,host,port,username,password,mounts\nbm-b,10.77.0.2,22,root,Csv#B9,/\nbad,10.77.0.9,99999,root,Csv#X,/\n' });
  assert.equal(none.s, 200, none.txt.slice(0, 200)); assert.deepEqual([none.j.added, none.j.overwritten, none.j.skipped.length, none.j.failed.length], [0, 0, 1, 1]); assert.equal(BM.listBmServersRaw().find((s) => s.host === '10.77.0.2').password, 'Csv#B1');
  assert.equal((await call('adm', 'POST', '/tools/bm-storage/import', { csv: 'name,host,port,username,password,mounts\nbm-b,10.77.0.2,22,root,Csv#B9,/\n', overwrite: true })).s, 403, '덮어쓰면 같은 게이트');
});

test('④ 상태 화면 — 설정 소유자 등급만 · 캐시 금지 · 값 없음 · 수가 맞다', async (t) => {
  const call = await api(t);
  for (const u of ['adm', 'op', 'sown']) assert.equal((await call(u, 'GET', '/settings/key-vault')).s, 403, u);
  const r = await call('own', 'GET', '/settings/key-vault');
  assert.equal(r.s, 200); assert.equal(r.h.get('cache-control'), 'no-store');
  for (const v of ['Gate#2', 'Csv#B1', 'kv1$']) assert.equal(r.txt.includes(v), false, v);
  assert.equal(r.j.policy, 'encrypted'); assert.equal(r.j.bm.mode, 'on'); assert.equal(r.j.bm.held, 2);
  const k = Object.fromEntries(r.j.kinds.map((x) => [x.key, x])); assert.equal(r.j.kinds.length, 6);
  assert.deepEqual([k['bm-linux'].counts.targets, k['bm-linux'].counts.own, k['bm-linux'].counts.none], [3, 2, 1]);
  assert.equal(k['vm-linux'].counts, null, '아직 옮기지 않은 구분은 세지 않는다(0 이 아니다)'); assert.equal(k['vm-linux'].store, 'legacy');
  assert.match(fs.readFileSync(new URL('../src/auth/demoGuest.js', import.meta.url), 'utf8'), /'\/api\/settings\/key-vault'/, '데모 계정은 읽지 못한다');
});

test('⑤ 일괄 비밀번호 변경의 반영(E2) — 검증된 새 값이 키볼트에도 들어간다', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const CS = await import('../src/pwrotate/credsync.js');
  const s = BM.listBmServersRaw().find((x) => x.id === ID);
  const up = await CS.syncStored({ key: `bm:${s.id}`, kind: 'bm-linux', host: s.host, port: 22 }, 'root', 'Rot#1');
  assert.deepEqual([up.updated, up.failed], [['bmstor'], []], JSON.stringify(up));
  assert.equal(pw(ID), 'Rot#1', JSON.stringify(up));
  const d = new DatabaseSync(KDB.FILE(), { readOnly: true }); const row = d.prepare('SELECT sealed, changed_at FROM own_cred WHERE target = ?').get(`bm:${ID}`); d.close();
  assert.equal(VAULT.openSecret(row.sealed), 'Rot#1'); assert.ok(row.changed_at > 0);
});

test('⑥ 저장소를 읽지 못하면 — 비밀번호 저장 503 · 비밀이 안 바뀌는 저장 · 삭제는 됨 · 접속 자격을 내지 않음 · 일괄 변경 반영은 실패로 남음', async (t) => {
  const call = await api(t);
  const restore = breakVault();
  const raw = BM.listBmServersRaw().find((s) => s.id === ID);
  assert.equal(raw.password, '', '옛 칸으로 넘어가지 않는다'); assert.equal(raw.vaultIssue, 'vault-unreadable');
  const st = await call('own', 'GET', '/settings/key-vault'); assert.equal(st.j.bm.mode, 'unreadable'); assert.match(st.j.rebuildGuide, /keyvault\.db/); assert.equal(st.txt.includes('Rot#1'), false);
  const lin = st.j.kinds.find((x) => x.key === 'bm-linux').counts; const { targets, osUnknown: _os, ...parts } = lin; assert.equal(Object.values(parts).reduce((x, y) => x + y, 0), targets, `칸은 겹치지 않는다(합 = 대상): ${JSON.stringify(lin)}`); assert.equal(lin.own, 0); assert.equal(lin.unread, 2);
  const code = await otp('own2');
  const save = await call('own2', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#3', otp: code });
  assert.equal(save.s, 503, save.txt.slice(0, 200)); assert.equal(save.j.code, 'keyvault-unreadable'); assert.equal(save.txt.includes('Gate#3'), false);
  const imp = await call('own2', 'POST', '/tools/bm-storage/import', { csv: 'name,host,port,username,password,mounts\nz,10.77.0.8,22,root,Z#1,/\n', otp: code }); assert.equal(imp.s, 503); assert.equal(imp.j.code, 'keyvault-unreadable');
  assert.equal((await call('adm', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, name: 'renamed' })).s, 200, '이름만 바꾸는 저장은 막지 않는다');
  const other = BM.listBmServersRaw().find((s) => s.host === '10.77.0.3'); assert.equal((await call('adm', 'DELETE', `/tools/bm-storage/servers/${other.id}`)).s, 200);
  const CS = await import('../src/pwrotate/credsync.js');
  const up = await CS.syncStored({ key: `bm:${ID}`, kind: 'bm-linux', host: raw.host, port: 22 }, 'root', 'Rot#2');
  assert.deepEqual(up.updated, []); assert.equal(up.failed.length, 1, '갱신하지 못한 것을 말한다'); assert.equal(JSON.stringify(up).includes('Rot#2'), false);
  // 자격 해석 — 접속 전에 멈춘다
  const { resolveOsAuth } = await import('../src/bmusage/onboard/refs.js');
  const a = resolveOsAuth(raw); assert.equal(a.ok, false); assert.equal(a.code || a.error, 'vault-unreadable', JSON.stringify(a));
  // 파일을 되돌리고 다시 켜면 값이 돌아온다(등록부 사본도 같은 값)
  restore();
  assert.equal(pw(ID), 'Rot#1');
  const bad = await call('own2', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, host: '', password: 'Gate#4', otp: code }); assert.equal(bad.s, 400);
  assert.equal((await call('own2', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Gate#4', otp: code })).s, 200, '거절된 저장 셋은 OTP 를 쓰지 않았다 — 같은 코드가 통한다');
  assert.equal(pw(ID), 'Gate#4');
});

test('⑦ 평문 저장 방식 포탈 — 예전 그대로(D10): 관리자가 비밀번호 저장 · 비밀번호 포함 내보내기(소유자) · keyvault:false', async (t) => {
  const call = await api(t);
  VAULT.saveSecretsPolicy({ mode: 'plain' });
  try {
    const r = await call('adm', 'POST', '/tools/bm-storage/servers', { ...base, id: ID, password: 'Plain#9' });
    assert.equal(r.s, 200, r.txt.slice(0, 200)); assert.equal(pw(ID), 'Plain#9');
    assert.equal((await call('adm', 'GET', '/tools/bm-storage')).j.keyvault, false);
    const ex = await call('own', 'GET', '/tools/bm-storage/export.csv?secrets=1'); assert.equal(ex.s, 200); assert.equal(ex.txt.includes('Plain#9'), true);
    const dry = await call('adm', 'POST', '/tools/bm-storage/import', { csv: 'name,host,port,username,password,mounts\nz,10.77.0.9,22,root,Z#1,/\n', dryRun: true }); assert.equal(dry.j.needsOwnerOtp, undefined);
    const st = await call('own', 'GET', '/settings/key-vault'); assert.equal(st.j.policy, 'plain'); assert.equal(st.j.bm.mode, 'off'); assert.equal(st.txt.includes('Plain#9'), false);
  } finally { VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
  assert.equal(pw(ID), 'Plain#9', '암호화로 바꾸면 등록부 값을 다시 받는다');
});

test('⑧ 폴러 — 저장소를 못 읽는 동안 접속 0회 · 엣지 잡에 싣지 않음 · 사유를 남기고 · 인증 정지 기록을 풀지 않는다', async (t) => {
  const net = await import('node:net');
  let conns = 0; const srv = net.createServer((c) => { conns += 1; c.on('error', () => {}); c.destroy(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const P = await import('../src/bmstor/poller.js'); const J = await import('../src/bmstor/jobs.js');
  const mk = (over) => BM.saveBmServer({ name: over.name, host: '127.0.0.1', port: srv.address().port, username: 'root', mounts: ['/'], password: 'Poll#1', enabled: true, ...over }).server.id;
  for (const s of BM.listBmServersRaw()) BM.removeBmServer(s.id);
  const local = mk({ name: 'p-local' }); const edge = mk({ name: 'p-edge', host: '10.77.1.1', port: 22, agent: 'edgeA' }); const stopped = mk({ name: 'p-stop', username: 'svc' });
  // 인증이 거부돼 정지된 서버 — 정지는 ‘비밀번호가 바뀌면’ 풀린다
  P.bmstorNoteManualAuth(BM.listBmServersRaw().find((s) => s.id === stopped), { rejected: true });
  for (let i = 0; i < 5 && !P.bmstorAuthStopFor(BM.listBmServersRaw().find((s) => s.id === stopped)); i += 1) P.bmstorNoteManualAuth(BM.listBmServersRaw().find((s) => s.id === stopped), { rejected: true });
  assert.ok(P.bmstorAuthStopFor(BM.listBmServersRaw().find((s) => s.id === stopped)), '전제: 정지됨');
  const restore = breakVault();
  try {
    await P.bmCollectNow('manual');
    assert.equal(conns, 0, '빈 비밀번호로 접속하지 않는다'); assert.deepEqual((J.takeBmstorJobs('edgeA') || []).flatMap((j) => j.servers || []), [], '빈 비밀번호 잡을 엣지에 보내지 않는다');
    for (const id of [local, edge]) { const l = P.getBmLatest().get(id); assert.equal(l.ok, false); assert.match(l.error, /키볼트/, `${id}: ${l.error}`); }
    // 못 읽는 동안 늦게 온 엣지 회신 — 정지 기록에 빈 비밀번호를 남기지 않는다
    P.applyBmstorResults('edgeA', [{ id: edge, ok: false, error: 'All configured authentication methods failed', authFailed: true, mounts: [] }]);
  } finally { restore(); }
  assert.equal(pw(local), 'Poll#1');
  assert.ok(P.bmstorAuthStopFor(BM.listBmServersRaw().find((s) => s.id === stopped)), '저장소가 돌아와도 정지는 그대로(자격이 바뀌지 않았다)');
  assert.equal(P.bmstorAuthStopFor(BM.listBmServersRaw().find((s) => s.id === edge)) || null, null);
  await P.bmCollectNow('manual'); assert.ok(conns >= 1, '돌아오면 다시 접속한다'); const jobs = (J.takeBmstorJobs('edgeA') || []).flatMap((j) => j.servers || []);
  assert.deepEqual(jobs.map((x) => [x.id, x.password]), [[edge, 'Poll#1']], '엣지 잡의 모양 · 값은 예전 그대로(D7)');
});
