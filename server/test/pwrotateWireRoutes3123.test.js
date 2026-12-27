import './_isolateConfig.js';
/**
 * pwrotateWireRoutes3123.test.js — v3.123: 버린 예정 값 고르기 · 사본에 실은 버린 값의 수 · 무효가 된 설정 승인 요청이 라우트의 응답과 감사까지 이어지는지(핸들러를 실제로 부른다).
 * 게이트(관리자 · 소유자 · 본인 OTP)는 부르지 않는다 — 그 시험은 `pwrotateNext3118d` 에 있다. 서버에 접속하지 않는다.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwwire3123-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';
delete process.env.DATA_SOURCE;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify({ users: ['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })) }));
fs.writeFileSync(path.join(tmp, 'settings-owners.txt'), 'alice\nbob\n');

const L = await import('../src/pwrotate/ledger.js');
const S = await import('../src/pwrotate/settings.js');
const RT = await import('../src/routes/admin/pwrotate.js');

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
const reqOf = (key, { body = {}, query = {}, user = 'alice' } = {}) => { const [m, p] = key.split(' '); return { method: m.toUpperCase(), route: { path: p }, body, params: {}, query, user: { username: user }, ip: '127.0.0.1' }; };
/** 핸들러만 부른다 — { code, body, headers }. */
async function call(key, o) {
  const res = { code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)(reqOf(key, o), res); return res;
}
const audits = () => fs.readdirSync(tmp).filter((n) => /^audit/.test(n)).map((n) => fs.readFileSync(path.join(tmp, n), 'utf8')).join('\n');

const [K, A] = ['x:wire', 'root'];
const VALUES = { sent: 'Sent#Value-0001', never: 'Never#Value-002' };
const item = (value, key = K) => ({ key, account: A, value, name: 'wire', ip: '10.98.0.1', corp: 'vc1', kind: 'bm-linux' });
await L.planValues('op-1', '1분기', [item(VALUES.sent)], { by: 'alice' }); await L.markSent('op-1', K, A); await L.dropPlan('op-1', K, A, 'manual-unchanged');
await L.planValues('op-2', '2분기', [item(VALUES.never)], { by: 'alice' }); await L.dropPlan('op-2', K, A, 'closed');
await L.planValues('op-3', '3분기', [item('Other#Value-003', 'x:other')], { by: 'alice' }); await L.dropPlan('op-3', 'x:other', A, 'closed');
const clean = (x) => { const s = typeof x === 'string' ? x : JSON.stringify(x); return !Object.values(VALUES).some((v) => s.includes(v)); };

test('버린 예정 값이 여럿이면 — 이력이 목록을(값 없이) 주고, 고르지 않으면 서버로 보냈던 값이, 번호를 고르면 그 값이 열린다', async () => {
  const h = await call('get /pwrotate/ledger/history', { query: { key: K, account: A } });
  assert.deepEqual(h.body.dropped.map((d) => [d.opId, d.event, d.sent, d.laterVerified]), [['op-2', 'closed', false, false], ['op-1', 'manual-unchanged', true, false]], '최신이 앞');
  assert.ok(Array.isArray(h.body.rows) && h.body.rows.length > 0); assert.equal(clean(h.body), true, '이력 · 목록에는 값이 없다');
  const [never, sent] = h.body.dropped;
  const reveal = (body) => call('post /pwrotate/ledger/reveal', { body: { key: K, account: A, which: 'dropped', ...body } });
  let r = await reveal({});
  assert.deepEqual([r.code, r.body.value, r.body.histId, r.body.event, r.body.opId, r.body.sent, r.body.laterVerified, r.body.others, r.body.othersSent], [200, VALUES.sent, sent.id, 'manual-unchanged', 'op-1', true, false, 1, 0]);
  assert.equal(r.body.ts, sent.ts); assert.equal(r.headers['Cache-Control'], 'no-store'); assert.ok(r.body.hideAfterSec > 0);
  r = await reveal({ histId: never.id });
  assert.deepEqual([r.code, r.body.value, r.body.histId, r.body.sent, r.body.others, r.body.othersSent], [200, VALUES.never, never.id, false, 1, 1]);
  // 다른 서버의 번호 · 없는 번호로는 열리지 않는다
  const foreign = (await L.listDropped('x:other', A))[0].id;
  for (const histId of [foreign, 9_999_999]) { r = await reveal({ histId }); assert.equal(r.code, 409); assert.match(r.body.reason, /번호의 버린 · 밀려난 값이 없습니다/); assert.equal('value' in r.body, false); }
  const log = audits();
  assert.match(log, new RegExp(`버린 · 밀려난 값\\(이력 ${sent.id}\\)`)); assert.match(log, new RegExp(`버린 · 밀려난 값\\(이력 ${never.id}\\)`)); assert.equal(clean(log), true, '감사에는 어느 것을 열었는지만 남는다');
});

test('열람 요청의 번호 — 꼴이 틀렸거나 버린 값이 아닌 칸에 실으면 OTP 를 쓰기 전에 거절한다', () => {
  const pre = (body) => RT.PRE_OTP['post /pwrotate/ledger/reveal'](reqOf('post /pwrotate/ledger/reveal', { body: { key: K, account: A, ...body } }));
  for (const body of [{ which: 'dropped', histId: '7' }, { which: 'dropped', histId: 0 }, { which: 'dropped', histId: 1.5 }, { which: 'dropped', histId: [7] }, { which: 'cur', histId: 7 }, { histId: 7 }]) assert.throws(() => pre(body), (e) => e.status === 400, JSON.stringify(body));
  assert.equal(pre({ which: 'dropped', histId: 7 }).histId, 7); assert.equal(pre({ which: 'dropped' }).histId, undefined); assert.equal(pre({ which: 'dropped', histId: null }).histId, undefined);
});

test('포탈 밖 사본 — 함께 실은 버린 값의 수를 응답과 감사에 싣고, 복원 시험도 그 수를 알려 준다', async () => {
  const passphrase = 'Wire-Test#Phrase-01';
  const r = await call('post /pwrotate/ledger/offsite', { body: { passphrase } });
  assert.deepEqual([r.code, r.body.count, r.body.dropped, r.body.unreadable], [200, 2, 1, 0], '보낸 적 없는 값은 싣지 않는다');
  assert.equal(clean(r.body), true, '봉인돼 있다'); assert.match(audits(), /2줄 · 버린 값 1개 · 못 연 값 0개/);
  const t = await call('post /pwrotate/ledger/offsite-test', { body: { text: r.body.text, passphrase } });
  assert.deepEqual([t.code, t.body.ok, t.body.count, t.body.withDropped], [200, true, 2, 1]); assert.equal(clean(t.body), true);
});

test('설정 저장이 다른 소유자의 승인 요청을 무효로 만들었으면 응답과 감사가 누구의 요청이었는지 말한다 — 바뀐 것이 없는 저장은 요청을 그대로 둔다', async () => {
  const save = (settings, user) => call('put /pwrotate/settings', { body: { settings }, user });
  const p = await save({ twoPerson: false }, 'alice'); assert.equal(p.body.needApproval, true, JSON.stringify(p.body));
  let r = await save({ batchSize: S.loadSettings().batchSize }, 'bob');
  assert.deepEqual([r.body.applied, 'droppedPending' in r.body, S.pendingSettings()?.requestedBy], [true, false, 'alice']);
  r = await save({ batchSize: S.loadSettings().batchSize - 1 }, 'bob');
  assert.equal(r.body.droppedPending?.requestedBy, 'alice'); assert.equal(typeof r.body.droppedPending.requestedAt, 'number'); assert.equal(S.pendingSettings(), null);
  assert.match(audits(), /대기 중이던 alice 의 승인 요청 무효/);
});

test('합칠 수 없는 앞 요청을 새 요청이 대신하면(설정 파일이 손상된 뒤) 응답과 감사가 그 사실을 말한다 — 합쳤을 때는 말하지 않는다', async () => {
  const save = (settings) => call('put /pwrotate/settings', { body: { settings }, user: 'alice' }); S._resetSettingsPendingForTest(); const FILE = path.join(tmp, 'pwrotate-settings.json'); const keep = fs.readFileSync(FILE);
  let r = await save({ twoPerson: false }); assert.deepEqual([r.body.needApproval, 'droppedPending' in r.body], [true, false]);
  r = await save({ reverifyHours: 0 }); assert.deepEqual([r.body.merged, 'droppedPending' in r.body], [['twoPerson'], false]); assert.doesNotMatch(audits(), /앞 요청을 이 요청으로 바꿈/);
  fs.writeFileSync(FILE, '{"two'); r = await save({ revert: false }); assert.deepEqual([r.body.needApproval, r.body.applied, r.body.droppedPending?.requestedBy, 'merged' in r.body], [true, false, 'alice', false]); assert.match(audits(), /앞 요청을 이 요청으로 바꿈/);
  S._resetSettingsPendingForTest(); fs.writeFileSync(FILE, keep); S.loadSettings();
});
