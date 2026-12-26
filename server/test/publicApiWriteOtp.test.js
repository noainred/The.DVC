/** publicApiWriteOtp.test.js — 연동 키의 쓰기를 켜거나 늘리는 저장은 설정 소유자 + 본인 OTP, 줄이기 · 끄기 · 폐기는 묻지 않는다(시안 원칙 2). */
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'true';
process.env.AUTH_SECRET = 'x'.repeat(40);
const { config } = await import('../src/config.js');
const { generateSecret, generateToken } = await import('../src/auth/totp.js');
const secret = generateSecret();
fs.writeFileSync(path.join(config.configDir, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: secret }, { username: 'adm', role: 'admin' }] }));
fs.writeFileSync(path.join(config.configDir, 'security-session.json'), JSON.stringify({ settingsOwners: ['own'] }));
const express = (await import('express')).default;
const { store } = await import('../src/store.js');
const { adminRouter } = await import('../src/routes/admin.js');

let srv; let base; let who = 'own'; let role = 'admin'; let vc;
before(async () => {
  await store.refresh({ force: true }); vc = store.get().vcenters.map((v) => v.id);
  const app = express(); app.use(express.json());
  app.use('/api/admin', (q, _r, n) => { q.user = { username: who, role }; n(); }, adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api/admin/api-keys`;
});
after(() => srv?.close());
const send = async (m, p, b) => { const r = await fetch(base + p, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b ?? {}) }); return { status: r.status, body: await r.json() }; };
const DAY = 86_400_000;

test('켜기 · 늘리기는 OTP, 줄이기 · 끄기 · 폐기는 묻지 않고, 틀린 입력은 OTP 를 태우지 않는다', async () => {
  const w = { name: 'w', vcenters: [], expiresAt: Date.now() + 30 * DAY, writeActions: ['issues'], writeVcenters: [vc[0]], sourceIps: '10.0.0.0/24' };
  // 조회 전용 발급은 예전 그대로 — 묻지 않는다
  assert.equal((await send('POST', '', { name: 'ro', groups: ['faults'] })).status, 200);
  const no = await send('POST', '', w);
  assert.equal(no.status, 403); assert.equal(no.body.needOtp, true);
  const code = generateToken(secret);
  const bad = await send('POST', '', { ...w, sourceIps: '', otp: code });
  assert.equal(bad.status, 400);
  const ok = await send('POST', '', { ...w, otp: code });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(JSON.stringify(ok.body.key).includes(code), false);
  const id = ok.body.key.id;
  const grow = await send('PATCH', `/${id}`, { writeActions: ['issues', 'backup-run'] });
  assert.equal(grow.status, 403); assert.equal(grow.body.needOtp, true);
  assert.equal((await send('PATCH', `/${id}`, { writeActions: ['issues', 'backup-run'], otp: code })).status, 403, '쓴 OTP 가 다시 통했습니다');
  assert.equal((await send('PATCH', `/${id}`, { name: '새 이름', sourceIps: '10.0.0.5' })).status, 200);
  const off = await send('PATCH', `/${id}`, { writeActions: [] });
  assert.equal(off.status, 200); assert.deepEqual(off.body.key.sourceIps, []);
  assert.equal((await send('PATCH', `/${id}`, { ...w })).status, 403, '껐다 켜는 것도 켜기다');
  assert.equal((await send('POST', `/${id}/revoke`)).status, 200);
});

test('설정 소유자가 아닌 관리자는 OTP 이전에 막힌다', async () => {
  who = 'adm';
  try { const r = await send('POST', '', { name: 'x', groups: ['faults'] }); assert.equal(r.status, 403); assert.equal(r.body.requiredOwner, true); } finally { who = 'own'; }
});

test('승인함은 admin 만 — 운영자는 목록 · 승인 · 거절 모두 403, 설정 소유자가 아닌 admin 은 볼 수 있다', async () => {
  role = 'operator';
  try {
    assert.equal((await (await fetch(`${base}/requests`)).status), 403);
    for (const w of ['approve', 'reject']) assert.equal((await send('POST', `/requests/x/${w}`)).status, 403);
    who = 'adm'; role = 'admin';
    assert.equal((await fetch(`${base}/requests`)).status, 200);
    assert.equal((await send('POST', '/requests/x/approve')).status, 404);
  } finally { who = 'own'; role = 'admin'; }
});
