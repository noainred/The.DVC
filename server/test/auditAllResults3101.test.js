import './_isolateConfig.js';
// v3.102 작업 기록 전수(사용자 '엣지에서 사용자가 추가/수정/삭제 등의 모든 작업을 기록하는 기능 추가해줘') —
//   auditMiddleware 가 변경 요청의 성공뿐 아니라 실패 · 거부 · 오류도 남기는지, 429 도 거부로 남기는지(v3.111 A5 — 예전 판은 남기지 않았다), 같은 실패는 창 안에서 합치는지,
//   조회 API 가 결과로 거를 수 있는지를 **실제 express 앱에 요청을 보내** 감사 파일로 확인한다(글자 검사 아님).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

let srv; let base; let audit; let FILE;

before(async () => {
  audit = await import('../src/audit.js');
  const { config } = await import('../src/config.js');
  FILE = path.join(config.configDir, 'audit.ndjson');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: String(req.headers['x-u'] || 'u1') }; next(); });
  app.use('/api', audit.auditMiddleware);
  for (const code of [200, 201, 204, 302, 400, 401, 403, 404, 409, 429, 500, 503]) {
    app.post(`/api/t/${code}`, (_req, res) => res.status(code).json({ ok: code < 400 }));
  }
  app.put('/api/t/detail', (_req, res) => { res.locals.auditDetail = '이름 변경 a→b'; res.status(403).json({ ok: false }); });
  app.post('/api/t/own-fail', async (_req, res) => { await new Promise((r) => setTimeout(r, 5)); audit.logAudit({ user: 'u1', action: '직접 남긴 실패', detail: '사유' }); res.status(422).json({ ok: false }); });
  app.post('/api/p/:id', (_req, res) => res.status(404).json({ ok: false }));
  app.get('/api/t/read', (_req, res) => res.status(403).json({ ok: false }));
  app.post('/api/tool-usage', (_req, res) => res.status(400).json({ ok: false }));   // AUDIT_SKIP — 실패도 남기지 않는다
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { try { srv?.close(); } catch { /* */ } });
beforeEach(() => { try { fs.rmSync(FILE, { force: true }); } catch { /* */ } audit._resetAuditFailWindow(); });

const call = (method, p, u = 'u1') => fetch(base + p, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' }).then((r) => r.status);
const lines = () => { try { return fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
// finish 이벤트는 응답을 보낸 뒤라, 응답을 받은 직후에는 줄이 아직 없을 수 있다 — 잠깐 기다린다.
const settle = () => new Promise((r) => setTimeout(r, 30));

test('결과 판정 — 상태 코드 하나로 ok · denied · fail · error, 429 는 거부(v3.111 A5) · 이상값은 남기지 않음', () => {
  const f = audit.auditResultOf;
  assert.equal(f(200), 'ok'); assert.equal(f(204), 'ok'); assert.equal(f(302), 'ok');
  assert.equal(f(401), 'denied'); assert.equal(f(403), 'denied');
  assert.equal(f(400), 'fail'); assert.equal(f(404), 'fail'); assert.equal(f(409), 'fail');
  assert.equal(f(500), 'error'); assert.equal(f(503), 'error');
  assert.equal(f(429), 'denied', 'v3.111 A5: 요청 제한도 거부로 남긴다(설계 \'실패 · 거부도\' — 넘치는 요청은 합치기 창이 막는다)');
  for (const bad of [undefined, null, '', 'x', 99, 1.5, NaN]) assert.equal(f(bad), null, String(bad));
});

test('변경 요청은 성공 · 실패 · 거부 · 오류 · 요청 제한(429) 모두 한 줄씩, GET 은 남기지 않는다', async () => {
  for (const code of [200, 201, 204, 302, 400, 401, 403, 404, 409, 429, 500, 503]) await call('POST', `/t/${code}`);
  await call('GET', '/t/read');
  await settle();
  const ls = lines();
  const byTarget = Object.fromEntries(ls.map((e) => [e.target, e]));
  assert.equal(ls.length, 12, `줄 수: ${ls.map((e) => e.target).join(', ')}`);
  for (const code of [200, 201, 204, 302]) {
    const e = byTarget[`/api/t/${code}`];
    assert.ok(e, `성공 ${code} 줄이 없다`);
    assert.equal('result' in e, false, '성공 줄은 예전 모양 그대로(result 없음)');
    assert.equal(e.action, 'POST /t/' + code);
  }
  const expect = { 400: 'fail', 401: 'denied', 403: 'denied', 404: 'fail', 409: 'fail', 500: 'error', 503: 'error' };
  const word = { fail: '실패', denied: '거부', error: '오류' };
  for (const [code, r] of Object.entries(expect)) {
    const e = byTarget[`/api/t/${code}`];
    assert.ok(e, `${code} 줄이 없다`);
    assert.equal(e.result, r); assert.equal(e.status, code);
    assert.equal(e.action, `POST /t/${code} (${word[r]})`);
    assert.equal(e.user, 'u1');
  }
  assert.equal(byTarget['/api/t/429']?.result, 'denied', 'v3.111 A5: 429 도 거부로');
  assert.equal(byTarget['/api/t/429']?.status, '429');
  assert.equal(byTarget['/api/t/429']?.action, 'POST /t/429 (거부 — 요청 제한)');
  assert.equal(byTarget['/api/t/read'], undefined, 'GET 은 변경이 아니다');
});

test('같은 사용자 · 라우트 · 상태의 실패는 창 안에서 한 줄 — 창이 끝나면 합친 건수를 한 줄로 · 다른 사용자 · 상태는 따로', async () => {
  for (let i = 0; i < 5; i += 1) await call('POST', '/t/403');
  await call('POST', '/t/403', 'u2');
  await call('POST', '/t/400');
  await settle();
  let ls = lines();
  assert.equal(ls.filter((e) => e.target === '/api/t/403' && e.user === 'u1').length, 1, '같은 거부 5건이 한 줄로 합쳐져야 한다');
  assert.equal(ls.filter((e) => e.target === '/api/t/403' && e.user === 'u2').length, 1);
  assert.equal(ls.filter((e) => e.target === '/api/t/400').length, 1);
  // 창이 끝나면 합친 4건을 버리지 않고 한 줄로(반증 F2)
  audit.flushAuditFailWindow(Date.now() + audit.AUDIT_FAIL_WINDOW_MS + 1);
  ls = lines();
  const sum = ls.filter((e) => /합친 기록/.test(e.action));
  assert.equal(sum.length, 1, JSON.stringify(sum));
  assert.equal(sum[0].user, 'u1'); assert.equal(sum[0].result, 'denied'); assert.equal(sum[0].status, '403');
  assert.match(sum[0].detail, /4건/);
  // 한 번 더 정리해도 같은 건수를 두 번 쓰지 않는다
  audit.flushAuditFailWindow(Date.now() + 2 * audit.AUDIT_FAIL_WINDOW_MS + 2);
  assert.equal(lines().filter((e) => /합친 기록/.test(e.action)).length, 1);
});

test('경로를 바꿔 가며 보내도(없는 경로 · 같은 라우트의 다른 값) 줄이 늘지 않는다 — 열쇠는 라우트 모양(반증 F1)', async () => {
  for (let i = 0; i < 20; i += 1) await call('POST', `/nope/${i}-${'x'.repeat(i * 50)}`);
  for (let i = 0; i < 20; i += 1) await call('POST', `/p/${i}`);
  await settle();
  const ls = lines();
  assert.equal(ls.filter((e) => e.target.startsWith('/api/nope/')).length, 1, '없는 경로는 사용자 · 메서드 · 상태마다 한 칸');
  assert.equal(ls.filter((e) => e.target.startsWith('/api/p/')).length, 1, '같은 라우트(:id)는 한 칸');
});

test('사용자 한 명의 실패 줄은 창마다 상한 — 넘친 건은 세었다가 상한 초과 한 줄로', async () => {
  const g = audit.auditFailGate;
  const t0 = Date.now();
  let written = 0;
  for (let i = 0; i < audit.AUDIT_FAIL_PER_USER + 7; i += 1) if (g(`k${i}`, { user: 'cap', action: 'a', target: 't', result: 'fail', status: '400' }, t0).write) written += 1;
  assert.equal(written, audit.AUDIT_FAIL_PER_USER);
  audit.flushAuditFailWindow(t0 + audit.AUDIT_FAIL_WINDOW_MS + 1);
  const over = lines().filter((e) => e.user === 'cap' && /상한 초과/.test(e.action));
  assert.equal(over.length, 1); assert.match(over[0].detail, /7건/);
});

test('긴 경로도 한 줄은 상한 안 — action · target 둘 다 자른다(반증 F1)', async () => {
  await call('POST', `/nope/${'y'.repeat(15000)}`);
  await settle();
  const [e] = lines();
  assert.ok(e.action.length <= audit.AUDIT_FIELD_MAX + audit.AUDIT_TRUNC_MARK.length, String(e.action.length));
  assert.ok(e.target.length <= audit.AUDIT_FIELD_MAX + audit.AUDIT_TRUNC_MARK.length);
});

test('라우트가 남긴 상세는 실패 줄에도 실린다', async () => {
  await call('PUT', '/t/detail');
  await settle();
  const [e] = lines();
  assert.equal(e.result, 'denied');
  assert.equal(e.detail, '이름 변경 a→b');
});

// v3.111(A7 — 설계 '성공뿐 아니라 실패 · 거부도'): 예전 판은 이 시험이 반대(실패도 남기지 않음)를 고정했다 — 뒤집는다. 건너뛰는 것은 성공 줄뿐이다.
test('AUDIT_SKIP 경로도 실패 · 거부는 남긴다(성공 줄만 건너뜀)', async () => {
  await call('POST', '/tool-usage');
  await settle();
  const ls = lines();
  assert.equal(ls.length, 1, JSON.stringify(ls));
  assert.equal(ls[0].result, 'fail'); assert.equal(ls[0].status, '400'); assert.equal(ls[0].target, '/api/tool-usage');
});

test('조회 — result 로 거르고, 모르는 결과 값 · 손으로 넣은 이상한 값은 싣지 않는다', async () => {
  await call('POST', '/t/200'); await call('POST', '/t/403'); await call('POST', '/t/400'); await call('POST', '/t/500');
  await settle();
  fs.appendFileSync(FILE, JSON.stringify({ at: new Date().toISOString(), user: 'x', action: 'a', result: '<script>', status: 12345 }) + '\n');
  const all = audit.listAudit({ limit: 50 });
  assert.equal(all.total, 5);
  assert.equal(all.failWindowSec, audit.AUDIT_FAIL_WINDOW_MS / 1000, '화면 문구는 이 값을 쓴다(숫자를 화면에 박지 않는다)');
  assert.ok(audit.listAudit({ result: 'denied' }).users.includes('x'), '사용자 목록은 결과로 거르기 전 목록');
  const odd = all.items.find((e) => e.user === 'x');
  assert.equal('result' in odd, false, '모르는 결과 값은 싣지 않는다(성공으로 읽힌다)');
  assert.equal(audit.listAudit({ result: 'problem' }).total, 3);
  assert.deepEqual(audit.listAudit({ result: 'denied' }).items.map((e) => e.status), ['403']);
  assert.equal(audit.listAudit({ result: 'fail' }).total, 1);
  assert.equal(audit.listAudit({ result: 'error' }).total, 1);
  assert.equal(audit.listAudit({ result: 'ok' }).total, 5, "'ok' 는 거르는 값이 아니다(빈 값과 같다)");
  assert.equal(audit.listAudit({ result: 'nope' }).total, 5);
});

test('logAudit 에 결과를 직접 넘겨도 아는 값만 — 성공 · 모르는 값은 칸을 만들지 않는다', () => {
  audit.logAudit({ user: 'm', action: 'a', result: 'ok', status: '200' });
  audit.logAudit({ user: 'm', action: 'b', result: 'weird', status: '200' });
  audit.logAudit({ user: 'm', action: 'c', result: 'fail', status: '4000' });
  const ls = lines();
  assert.equal('result' in ls[0], false);
  assert.equal('result' in ls[1], false);
  assert.equal(ls[2].result, 'fail');
  assert.equal(ls[2].status, '400', '상태는 세 글자까지');
});

test('라우트가 실패를 직접 남겼으면(비동기 뒤라도) 미들웨어는 실패 줄을 더하지 않는다 — 한 요청 한 줄', async () => {
  await call('POST', '/t/own-fail');
  await call('POST', '/t/400');   // 직접 남기지 않은 실패는 그대로 자동 줄
  await settle();
  const ls = lines();
  assert.deepEqual(ls.map((e) => e.action), ['직접 남긴 실패', 'POST /t/400 (실패)']);
});
