import './_isolateConfig.js';
/**
 * pwrotateRoutes3123k.test.js — v3.141: 승인 · 단계 시작 · 회차 조회가 라우트의 응답과 감사까지 이어지는지(핸들러를 실제로 부른다). 가짜 통로만 쓴다(`_pwBox.js` — 서버에 접속하지 않는다).
 * 게이트(관리자 · 소유자 · 본인 OTP)는 부르지 않는다 — 그 시험은 `pwrotateNext3118d` 에 있다. 요청자의 자격(`ownerReady`)은 실제 계정 · 소유자 목록으로 본다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true';
const B = await pwBox('pwroutes3123k');
const { O, R, X, E, St, db, C, lin, put, reset, mk, row, precheck, plan, wave } = B;
const OWNERS = path.join(B.tmp, 'settings-owners.txt');
const owners = (...n) => fs.writeFileSync(OWNERS, `${n.join('\n')}\n`);
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: [
  ...['alice', 'bob'].map((username) => ({ username, role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' })),
  { username: 'nootp', role: 'admin', totpEnabled: false }, { username: 'op1', role: 'operator', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' },
  { username: 'scoped', role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP', scope: { vcenters: ['vc1'] } },
  { username: 'wscoped', role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP', scope: { writeVcenters: ['vc1'] } }, { username: 'plain', role: 'admin', totpEnabled: true, totpSecret: 'JBSWY3DPEHPK3PXP' },
] }));
owners('alice', 'bob', 'nootp', 'op1', 'scoped', 'wscoped', 'ghost');
const RT = await import('../src/routes/admin/pwrotate.js');
const Au = await import('../src/auth/auth.js');
after(() => { X._setChannelsForTest(null); try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const chains = new Map();
{ const reg = (m) => (p, ...h) => chains.set(`${m} ${p}`, h); RT.registerPwRotate({ get: reg('get'), post: reg('post'), put: reg('put'), delete: reg('delete') }); }
/** 핸들러만 부른다 — { code, body }. */
async function call(key, { id = '', body = {}, query = {}, user = 'alice' } = {}) {
  const [m, p] = key.split(' ');
  const res = { code: 200, headers: {}, body: null, status(c) { this.code = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; } };
  await chains.get(key).at(-1)({ method: m.toUpperCase(), route: { path: p }, body, params: { id }, query, user: { username: user }, ip: '127.0.0.1' }, res); return res;
}
const OPS = '/pwrotate/ops/:id';
const audits = () => fs.readdirSync(B.tmp).filter((n) => /^audit/.test(n)).map((n) => fs.readFileSync(path.join(B.tmp, n), 'utf8')).join('\n').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } });
const auditsOf = (id) => audits().filter((a) => a.target === id).map((a) => [a.user, a.action, a.detail]);
const until = async (fn) => { for (let i = 0; i < 400; i += 1) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 5); }); } throw new Error('기다린 일이 일어나지 않았습니다(시험)'); };
const idle = (id) => until(() => !R.isRunning(id));
const fleet = (tag, n, o = {}) => { const rows = Array.from({ length: n }, (_, i) => lin(`r-${tag}-${i + 1}`, { corp: `c-${tag}`, corpName: `법인 ${tag}`, vcenterId: `c-${tag}`, ...o })); rows.forEach((t) => put(t, { acc: { root: C[0] } })); return rows; };
const ready = async (tag, n, extra = {}, o = {}) => { const rows = fleet(tag, n, o); const x = await mk(tag, rows, { accounts: { linuxLogin: ['root'] }, pilotCount: 1, ...extra }); await precheck(x.id); await plan(x.id); return { id: x.id, rows }; };

test('단계 시작 → 승인 요청 → 승인 — 응답과 감사에 단계 · 대수 · 까닭 · 요청한 사람이 남고, 표지가 없거나 다르면 승인되지 않는다', async () => {
  await reset({ twoPerson: true, waves: [100] }); const { id } = await ready('flow', 4); let r = await call(`get ${OPS}/wave-preview`, { id }); assert.deepEqual([r.body.wave, r.body.count, r.body.needApproval, r.body.approvalWhy], [0, 1, false, '']);
  r = await call(`post ${OPS}/wave`, { id, body: { seen: { wave: r.body.wave, count: r.body.count } } }); assert.deepEqual([r.code, r.body.needApproval, r.body.count], [200, false, 1]); await idle(id);
  // 화면에 남은 지난 미리보기로 누른 시작은 다음 단계가 되지 않는다
  r = await call(`post ${OPS}/wave`, { id, body: { seen: { wave: 0, count: 1 } }, user: 'bob' }); assert.deepEqual([r.code, r.body.code], [409, 'preview-changed']);
  r = await call(`get ${OPS}/wave-preview`, { id }); assert.deepEqual([r.body.wave, r.body.count, r.body.needApproval, r.body.approvalWhy], [1, 3, true, '남은 서버를 모두 바꾸는 시작입니다.']);
  r = await call(`post ${OPS}/wave`, { id, body: { seen: { wave: 1, count: 3 }, ackAttention: true } }); assert.deepEqual([r.code, r.body.needApproval, r.body.wave, r.body.count], [200, true, 1, 3]);
  const op = (await call(`get ${OPS}`, { id })).body.op; assert.deepEqual([op.approval.requestedBy, op.approval.count, op.approval.byCorp, op.approval.whyText, op.approval.expired], ['alice', 3, [{ corp: 'c-flow', name: '법인 flow', n: 3 }], '남은 서버를 모두 바꾸는 시작입니다.', false]);
  assert.equal((await call('get /pwrotate/status')).body.ops.find((o) => o.id === id).approvalPending, true);
  for (const digest of [undefined, '', 7, ['x']]) assert.equal((await call(`post ${OPS}/approve`, { id, body: { digest }, user: 'bob' })).code, 400, String(digest));
  r = await call(`post ${OPS}/approve`, { id, body: { digest: 'x' }, user: 'bob' }); assert.deepEqual([r.code, r.body.code], [409, 'approval-changed']); r = await call(`post ${OPS}/approve`, { id, body: { digest: op.approval.digest } }); assert.deepEqual([r.code, r.body.code], [403, 'same-person']);
  r = await call(`post ${OPS}/approve`, { id, body: { digest: op.approval.digest }, user: 'bob' }); assert.deepEqual([r.code, r.body.wave, r.body.count], [200, 1, 3]); await idle(id);
  assert.deepEqual(auditsOf(id), [['alice', '비밀번호 변경 단계 시작', '단계 0 · 1대'], ['alice', '비밀번호 변경 단계 승인 요청', '단계 1 · 3대 · 전체 단계 · 확인 필요 서버를 살펴봤다고 표시함'], ['bob', '비밀번호 변경 단계 승인 · 시작', '단계 1 · 3대 · 요청 alice']]);
  assert.equal((await O.opView(id)).summary.by.changed, 4);
});

test('승인 없이 바꾼 서버가 정한 비율을 넘는 시작 — 미리보기 · 시작 응답 · 감사가 같은 까닭을 말한다 · 요청을 거두면 감사에 한 번, 없는 요청은 409 이고 감사에 남지 않는다', async () => {
  await reset({ twoPerson: true, waves: [5, 25, 100] }); const { id, rows } = await ready('share', 8, { pilotCount: 2 }); for (const t of rows.slice(2, 6)) db.run('UPDATE op_targets SET sent_at = ? WHERE op_id = ? AND key = ?', Date.now(), id, t.key);
  let r = await call(`get ${OPS}/wave-preview`, { id }); const why = r.body.approvalWhy; assert.equal(r.body.needApproval, true); assert.match(why, /^승인 없이 바꾼 서버가 정한 비율을 넘습니다 — 법인 share: 이미 4대에 이번 2대를/);
  r = await call(`post ${OPS}/wave`, { id }); assert.equal(r.body.needApproval, true); assert.equal((await call(`get ${OPS}`, { id })).body.op.approval.whyText, why);
  r = await call(`post ${OPS}/approval-cancel`, { id, user: 'bob' }); assert.equal(r.code, 200); r = await call(`post ${OPS}/approval-cancel`, { id, user: 'bob' }); assert.deepEqual([r.code, r.body.code], [409, 'no-pending']);
  assert.deepEqual(auditsOf(id), [['alice', '비밀번호 변경 단계 승인 요청', '단계 0 · 2대 · 승인 없이 바꾼 서버가 정한 비율을 넘음'], ['bob', '비밀번호 변경 승인 요청 취소', '요청 alice']]);
});

test('요청한 사람이 승인하는 순간에도 설정 소유자여야 한다 — 목록에서 빠졌거나 OTP 를 푼 사람의 요청은 거절하고 지운다', async () => {
  await reset({ twoPerson: true, waves: [100] }); const { id } = await ready('lost', 3); await wave(id); const ask = async () => { await call(`post ${OPS}/wave`, { id }); return (await O.opView(id)).approval.digest; };
  let digest = await ask(); owners('bob'); let r = await call(`post ${OPS}/approve`, { id, body: { digest }, user: 'bob' }); assert.deepEqual([r.code, r.body.code], [409, 'requester-lost']); assert.equal((await O.opView(id)).approval, null); owners('alice', 'bob');
  digest = await ask(); const alice = Au.getUser('alice'); alice.totpEnabled = false; try { r = await call(`post ${OPS}/approve`, { id, body: { digest }, user: 'bob' }); assert.equal(r.body.code, 'requester-lost'); } finally { alice.totpEnabled = true; }
  digest = await ask(); r = await call(`post ${OPS}/approve`, { id, body: { digest }, user: 'bob' }); assert.equal(r.code, 200); await idle(id);
});

test('승인할 수 있는 사람 — 소유자 목록 · 관리자 · OTP 등록 · 조회와 쓰기 모두 전체 범위인 계정만 센다', () => {
  owners('alice', 'bob', 'nootp', 'op1', 'scoped', 'wscoped', 'ghost');
  assert.deepEqual(['alice', 'bob', 'nootp', 'op1', 'scoped', 'wscoped', 'ghost', 'plain', '', undefined].filter((n) => RT.ownerReady(n)), ['alice', 'bob']);
  assert.equal(RT.otherApprovers('alice'), 1); assert.equal(RT.otherApprovers('carol'), 2); owners('alice', 'nootp'); assert.equal(RT.otherApprovers('alice'), 0); owners('alice', 'bob');
});

test('회차 조회 · 검증의 응답 — 지금 다시 확인할 수 있는 서버 수와 시도 창을 기다리는 수, 이 기능의 일감을 가져가는 엣지의 마지막 연락', async () => {
  await reset(); const { id, rows } = await ready('view', 3, { pilotCount: 3 }); rows.forEach((t) => { B.servers.get(t.ip).change = 'lost'; B.servers.get(t.ip).down = false; });
  // 바꾼 뒤 새 값으로 들어가지지 않는다(닿지 않음) → 결과 모름
  for (const t of rows) B.servers.get(t.ip).change = () => { B.servers.get(t.ip).down = true; return 'lost'; };
  await wave(id); let op = (await call(`get ${OPS}`, { id })).body.op; assert.equal(op.running, false); assert.deepEqual([op.summary.by.sent, op.verify], [3, { ready: 3, waiting: 0, moving: 0, again: 0 }]);
  const r = await call(`post ${OPS}/verify`, { id }); assert.deepEqual([r.code, r.body.started, r.body.waiting], [200, 3, 0]); await idle(id); op = (await call(`get ${OPS}`, { id })).body.op; assert.equal(op.verify.ready + op.verify.waiting, 3);
  assert.equal(op.verify.waiting >= 0, true); E.takeEdgeJobs('edge-view', { startAck: true, tls: true, enc: false }); const st = (await call('get /pwrotate/status')).body; const e = st.edges.find((x) => x.agent === 'edge-view'); assert.deepEqual([e.tls, e.enc, e.lastClaimAt > 0], [true, false, true]);
  assert.equal(row(id, rows[0]).state, 'sent'); assert.equal(St.settingsLoadError(), null);
});
