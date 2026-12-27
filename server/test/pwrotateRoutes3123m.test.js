import './_isolateConfig.js';
/**
 * pwrotateRoutes3123m.test.js — v3.141: 회차 만들기 · 추가 대상 · 대상 지정 · 멈춤 · 값을 싣는 세 라우트의 OTP 거부가 응답과 **감사 기록**까지 맞는지(핸들러를 실제로 부른다). 가짜 통로만 쓴다(`_pwBox.js`).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwroutes3123m');
const { R, X, db, C, lin, put, reset, mk } = B;
fs.writeFileSync(path.join(B.tmp, 'settings-owners.txt'), 'alice\nbob\n');
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) }));
const RT = await import('../src/routes/admin/pwrotate.js');
const T = await import('../src/pwrotate/targets.js');
const A = await import('../src/pwrotate/ad.js');
const { setDataSource, getDataSource } = await import('../src/runtime-settings.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** `step` 번째 처리기를 부른다(-1 = 핸들러 · -2 = 본인 OTP 게이트) — { code, body, passed }. */
async function call(key, { id = '', body = {}, query = {}, user = 'alice', step = -1 } = {}) {
  const [m, p] = key.split(' '); let passed = false;
  await new Promise((resolve, reject) => {
    const res = { code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; resolve(); return this; } }; call.last = res;
    Promise.resolve(chains.get(key).at(step)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: user }, ip: '127.0.0.1' }, res, () => { passed = true; resolve(); })).catch(reject);
  });
  return { ...call.last, passed };
}
const audits = () => fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).map((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8')).join('\n').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
/** `fn` 이 남긴 감사 줄만. */
const audited = async (fn) => { const n = audits().length; const r = await fn(); return [r, audits().slice(n).map((a) => [a.user, a.action, a.target, a.detail])]; };
const OPS = '/pwrotate/ops/:id';

test('회차 만들기 — 바꿀 수 있는 수를 답과 감사에 함께 적고, 같은 요청을 다시 보낸 것은 감사에 두 번 남지 않는다', async () => {
  await reset(); await call('post /pwrotate/extra-targets', { body: { servers: [1, 2, 3].map((i) => ({ kind: 'bm-linux', host: `10.99.1.${i}`, name: `mk-${i}` })) } }); const keys = (await T.loadTargets('os')).rows.filter((r) => /^mk-/.test(r.name)).map((r) => r.key); assert.equal(keys.length, 3);
  await call('post /pwrotate/marks', { body: { key: keys[0], laps: true } }); const body = { campaign: '라우트 만들기', kind: 'os', method: 'random', candidates: C.slice(0, 2), scope: { keys: [...keys, 'bm:gone'] }, requestId: 'route-mark-00000001' };
  const [r, log] = await audited(() => call('post /pwrotate/ops', { body })); assert.equal(r.code, 200, JSON.stringify(r.body)); assert.deepEqual({ ...r.body, id: '' }, { ok: true, id: '', targets: 3, usable: 2, excluded: { laps: 1 }, skipped: 0, missingKeys: 1, folderUnknown: 0, candidates: 2, splits: false });
  assert.deepEqual(log, [['alice', '비밀번호 일괄 변경 회차 만들기', r.body.id, '대상 3대(바꿀 수 있는 2대) · 후보 2개 · 방식 random · 작전 라우트 만들기']]);
  const [again, log2] = await audited(() => call('post /pwrotate/ops', { body })); assert.deepEqual(again.body, { ...r.body, reused: true }); assert.deepEqual(log2, []);
  // 형식이 틀린 표지 · 범위는 OTP 를 쓰기 전에 거절한다(게이트가 부르는 형식 검사)
  for (const o of [{ requestId: 'x' }, { scope: { vc: ['a'] } }, { campaign: '가'.repeat(81) }, { pilotCount: 0 }]) { const x = await call('post /pwrotate/ops', { body: { ...body, ...o, otp: '000000' }, step: -2 }); assert.deepEqual([x.code, x.passed, x.body.otpFailed], [400, false, undefined], JSON.stringify(o)); }
});

test('추가 대상 — 어느 서버를 넣고 지웠는지 이름과 주소가 감사에 남는다 · 다 적지 못하면 몇 대가 더인지 적는다', async () => {
  let [r, log] = await audited(() => call('post /pwrotate/extra-targets', { body: { servers: [{ kind: 'bm-linux', host: '10.99.2.1', name: 'web-01' }, { kind: 'bm-linux', host: '10.99.2.2', port: 2222 }, { kind: 'bm-windows', host: '10.99.2.3', name: 'win-01' }] } }));
  assert.deepEqual([r.body, log], [{ ok: true, added: 3 }, [['alice', '비밀번호 변경 대상(물리 서버) 추가', 'pwrotate', '3대 · web-01 10.99.2.1:22, 10.99.2.2:2222, win-01 10.99.2.3']]]);
  const row = db.get("SELECT id FROM extra_targets WHERE host = '10.99.2.2'"); [r, log] = await audited(() => call('delete /pwrotate/extra-targets/:id', { id: row.id })); assert.deepEqual([r.body, log], [{ ok: true, removed: 1, ledger: 0 }, [['alice', '비밀번호 변경 대상(물리 서버) 삭제', row.id, '10.99.2.2:2222']]]);
  [r, log] = await audited(() => call('delete /pwrotate/extra-targets/:id', { id: row.id })); assert.deepEqual([r.code, log], [404, []]);
  [r, log] = await audited(() => call('post /pwrotate/extra-targets', { body: { servers: Array.from({ length: 40 }, (_, i) => ({ kind: 'bm-linux', host: `10.99.3.${i + 1}`, name: `batch-server-${i + 1}` })) } })); assert.equal(r.body.added, 40); const m = /^40대 · (.*) 외 (\d+)대$/.exec(log[0][3]); assert.ok(m, log[0][3]); assert.equal(m[1].split(', ').length + Number(m[2]), 40); assert.ok(log[0][3].length <= 300);
});

test('대상 지정 — 무엇을 어떻게 바꿨는지 감사가 말한다(종류 · LAPS · 풀기 · 바꾼 것 없음)', async () => {
  const key = (await T.loadTargets('os')).rows.find((r) => r.name === 'web-01').key; const mark = async (body) => { const [r, log] = await audited(() => call('post /pwrotate/marks', { body: { key, ...body } })); assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(log.length, 1); assert.deepEqual(log[0].slice(0, 3), ['alice', '비밀번호 변경 대상 지정', key]); return log[0][3]; };
  assert.equal(await mark({ laps: true }), 'LAPS 관리로 지정'); assert.equal(await mark({ laps: false }), 'LAPS 아님으로 지정'); assert.equal(await mark({ kind: 'windows', laps: null }), '종류 windows · LAPS 지정 풂'); assert.equal(await mark({ kind: '' }), '종류 지정 풂'); assert.equal(await mark({ kind: '' }), '지정이 없던 서버 — 바꾼 것 없음'); assert.equal(await mark({ kind: 'linux' }), '종류 linux'); await mark({ kind: '' });
  const [bad, log] = await audited(() => call('post /pwrotate/marks', { body: { key: 'bm:nowhere', kind: 'linux' } })); assert.deepEqual([bad.code, log], [404, []]);
});

test('멈춤 — 실제로 멈춘 것만 감사에 남는다 · 없는 회차는 404 · 돌고 있지 않은 회차는 stopped:false', async () => {
  await reset(); let [r, log] = await audited(() => call(`post ${OPS}/stop`, { id: 'op-nope' })); assert.deepEqual([r.code, log], [404, []]);
  const t = lin('rt-stop', { corp: 'rt-stop', vcenterId: 'rt-stop' }); put(t, { acc: { root: C[0] } }); const o = await mk('rt-stop', [t], { accounts: { linuxLogin: ['root'] } }); [r, log] = await audited(() => call(`post ${OPS}/stop`, { id: o.id })); assert.deepEqual([r.code, r.body, log], [200, { ok: true, stopped: false }, []]);
  const go = await R.startPrecheck(o.id); [r, log] = await audited(() => call(`post ${OPS}/stop`, { id: o.id, user: 'bob' })); assert.deepEqual([r.body, log], [{ ok: true, stopped: true }, [['bob', '비밀번호 변경 멈춤', o.id, '새 묶음을 보내지 않음']]]); await go.done;
});

test('모르는 대상 종류는 400 — 말없이 서버 OS 목록으로 답하지 않는다 · 비우면 서버 OS', async () => {
  for (const kind of ['vm', 'OS', ['os'], 'esx']) assert.equal((await call('get /pwrotate/targets', { query: { kind } })).code, 400, String(kind)); for (const [q, k] of [[{}, 'os'], [{ kind: '' }, 'os'], [{ kind: 'idrac' }, 'idrac']]) { const r = await call('get /pwrotate/targets', { query: q }); assert.deepEqual([r.code, r.body.kind], [200, k]); }
});

test('값을 싣는 세 라우트에서 OTP 가 틀리면 어느 동작이 거부됐는지 감사에 남는다 — 계정당 1분에 한 줄로 합치고, 넣은 값 · 서버 · 계정은 적지 않는다 · 그 밖의 라우트는 남기지 않는다', async () => {
  const secret = 'Passphrase-Not-In-Audit-1'; const tries = { 'post /pwrotate/ledger/reveal': { key: 'vm:vc1:x', account: 'root', which: 'cur' }, 'post /pwrotate/ledger/rederive': { key: 'vm:vc1:x', account: 'root', seed: secret }, 'post /pwrotate/ledger/offsite': { passphrase: secret } };
  const label = { 'post /pwrotate/ledger/reveal': '서버 비밀번호 열람', 'post /pwrotate/ledger/rederive': '서버 비밀번호 재계산(씨앗 파생)', 'post /pwrotate/ledger/offsite': '비밀번호 원장 포탈 밖 사본 만들기' };
  let [r, log] = await audited(() => call('post /pwrotate/ledger/reveal', { body: { ...tries['post /pwrotate/ledger/reveal'], otp: '000000' }, step: -2 })); assert.deepEqual([r.code, r.passed, r.body.otpFailed], [403, false, true]); assert.equal(log.length, 1); assert.deepEqual(log[0].slice(0, 3), ['alice', '서버 비밀번호 열람 거부 — OTP 인증 실패', 'pwrotate']); assert.equal(/vm:vc1:x|000000/.test(log[0][3]), false, log[0][3]);
  // 같은 사람은 1분 안에 더 적지 않는다 · 다른 사람은 따로
  for (const k of Object.keys(tries)) { [, log] = await audited(() => call(k, { body: { ...tries[k], otp: '000001' }, step: -2 })); assert.deepEqual(log, [], k); }
  [r, log] = await audited(() => call('post /pwrotate/ledger/offsite', { body: { ...tries['post /pwrotate/ledger/offsite'], otp: '000000' }, step: -2, user: 'bob' })); assert.equal(r.code, 403); assert.deepEqual(log.map((x) => x.slice(0, 3)), [['bob', `${label['post /pwrotate/ledger/offsite']} 거부 — OTP 인증 실패`, 'pwrotate']]); assert.equal(JSON.stringify(log).includes(secret), false);
  assert.deepEqual(Object.fromEntries(Object.entries(RT.VALUE_ROUTE_LABEL)), label);
  [r, log] = await audited(() => call(`post ${OPS}/precheck`, { id: 'op-x', body: { otp: '000000' }, step: -2, user: 'bob' })); assert.deepEqual([r.code, log], [403, []]);
});

test('데모에서는 AD 서버에 접속하지 않는다 — 저장까지만 되고, 읽기는 까닭을 말한다', async () => {
  await A.saveLink('vc-demo', { url: 'ldaps://dc01.example.test', baseDn: 'DC=example,DC=test', bindDn: 'svc@example.test', password: 'Ad-Read-Only-1' }); const was = getDataSource(); let dialed = 0; const fetch1 = async () => { dialed += 1; return { ok: true, complete: true, computers: [{ name: 'PC1', dc: true }] }; };
  setDataSource('mock');
  try {
    assert.deepEqual(await A.syncCorp('vc-demo').then(() => null, (e) => [e.status, e.code, e.expose]), [409, 'demo', true]); const r = await call('post /pwrotate/ad/:id/sync', { id: 'vc-demo' }); assert.deepEqual([r.code, r.body.code, /데모에서는 AD 서버에 접속하지 않습니다/.test(r.body.reason)], [409, 'demo', true]);
    assert.equal(db.get("SELECT last_at FROM ad_links WHERE corp = 'vc-demo'").last_at ?? null, null, '실패로 적지도 않는다');
  } finally { setDataSource(was); }
  assert.equal(getDataSource(), was); const ok = await A.syncCorp('vc-demo', { _fetch: fetch1, _exec: 'local' }); assert.deepEqual([ok.ok, dialed], [true, 1]);
});
