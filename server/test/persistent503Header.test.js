// 랙 실장도 13회차 W13-2 · W13-3(구조 재설계): '다시 시도해도 같은 503' 을 응답 머리(X-Portal-Retry: no)로 — 웹은 본문을 엿보지 않고 머리로 재시도를 정한다.
//   ① 서버 판정(util/persistent503.js)과 웹 판정(web/src/components/serviceDownText.js persistent503Body)이 같은 입력에 같은 답(두 벌 — 규칙을 바꾸면 함께)
//   ② 미들웨어: 실제 Express 응답에서 지속 503 JSON(res.json · res.send(객체) · 라우터 오류 처리)에만 머리 · 그 밖은 손대지 않는다
//   ③ index.js 배선: 압축(compression) 바로 뒤 · 모든 라우터 앞(14회차 W14-1 — 13회차 판은 압축 앞이라 실제 서버에서 머리가 한 번도 붙지 않았다)
//   ④ index.js 순서 그대로 쌓은 앱(실제 압축 포함)에서 지속 503 에 머리 — 작은 · 큰 본문 · gzip · res.send(객체) · 304 경로 밖
//   ⑤ res.json 을 바꾸는 곳 전수 — 새로 생기면 이 미들웨어보다 앞에 두었는지 사람이 확인하게 멈춘다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import { persistent503Body, persistent503Header, PERSISTENT_503_HEADER } from '../src/util/persistent503.js';
import { compression } from '../src/util/compress.js';
import { stripComments } from './_stripComments.js';
import { persistent503Body as webRule } from '../../web/src/components/serviceDownText.js';

const BODIES = [
  null, undefined, 0, 'registryUnreadable', [], {},
  { code: 'maskUnavailable' }, { reason: 'maskUnavailable' }, { error: 'maskUnavailable' }, { code: 'maskunavailable' }, { code: 'maskUnavailableX' },
  { reason: 'registryUnreadable' }, { code: 'settingsUnreadable' }, { error: 'registry-unreadable' }, { reason: 'usage-unknown' }, { reason: 'Unreadable' },
  { reason: 'unreadable' }, { reason: 'x-unreadable ' }, { code: 'ledgerBusy' }, { code: 'rackDbUnavailable' }, { reason: 42 }, { reason: ['registryUnreadable'] },
  { ok: false, reason: '가림 재료 기록을 읽지 못해', code: 'maskUnavailable' }, { ok: false, reason: '랙 원장이 바뀌는 중', code: 'ledgerBusy' },
  { detail: 'registryUnreadable' }, { reason: 'usage-unknown-x' },
];

test('① 서버 · 웹 판정이 같은 입력에 같은 답(두 벌 대조)', () => {
  for (const b of BODIES) assert.equal(persistent503Body(b), webRule(b), JSON.stringify(b));
  let seed = 13; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  const parts = ['Unreadable', '-unreadable', 'usage-unknown', 'maskUnavailable', 'ledgerBusy', 'registry', 'x', '', ' ', 'UNREADABLE'];
  for (let i = 0; i < 2000; i += 1) {
    const v = () => (rnd(4) === 0 ? rnd(9) : parts[rnd(parts.length)] + parts[rnd(parts.length)]);
    const b = { reason: v(), code: v(), error: v() };
    assert.equal(persistent503Body(b), webRule(b), JSON.stringify(b));
  }
});

async function serve(build, { bare = false } = {}) {
  const app = express();
  if (!bare) app.use(persistent503Header());
  build(app);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;
  return { base, close: () => new Promise((r) => srv.close(r)) };
}

test('② 실제 Express 응답 — 지속 503 JSON 에만 머리', async () => {
  const s = await serve((app) => {
    app.get('/json', (req, res) => res.status(503).json({ ok: false, code: 'maskUnavailable', reason: '포화' }));
    app.get('/send', (req, res) => res.status(503).send({ ok: false, reason: 'registryUnreadable' }));
    app.get('/busy', (req, res) => res.status(503).json({ ok: false, code: 'ledgerBusy', reason: '바뀌는 중' }));
    app.get('/ok', (req, res) => res.json({ ok: true, code: 'maskUnavailable' }));
    app.get('/500', (req, res) => res.status(500).json({ ok: false, reason: 'registryUnreadable' }));
    app.get('/text', (req, res) => res.status(503).send('registryUnreadable'));
    app.get('/err', (req, res, next) => next(Object.assign(new Error('x'), { status: 503 })));
    // eslint-disable-next-line no-unused-vars
    app.use((err, req, res, next) => res.status(err.status || 500).json({ ok: false, reason: 'settingsUnreadable' }));
  });
  try {
    const h = async (p) => { const r = await fetch(s.base + p); await r.text(); return { status: r.status, v: r.headers.get(PERSISTENT_503_HEADER) }; };
    assert.deepEqual(await h('/json'), { status: 503, v: 'no' });
    const r0 = await fetch(s.base + '/json'); await r0.text();
    assert.match(String(r0.headers.get('access-control-expose-headers')), /X-Portal-Retry/i, '다른 출처의 웹도 머리를 읽을 수 있게');
    assert.deepEqual(await h('/send'), { status: 503, v: 'no' }, 'res.send(객체)도 res.json 을 거친다');
    assert.deepEqual(await h('/err'), { status: 503, v: 'no' }, '오류 처리기의 응답도');
    assert.deepEqual(await h('/busy'), { status: 503, v: null }, '일시 503(ledgerBusy)에는 없다');
    assert.deepEqual(await h('/ok'), { status: 200, v: null });
    assert.deepEqual(await h('/500'), { status: 500, v: null });
    assert.deepEqual(await h('/text'), { status: 503, v: null }, '글 본문은 판정하지 않는다');
  } finally { await s.close(); }
});

test('③ index.js 배선: 압축 바로 뒤 · 모든 라우터 앞', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'));
  const i = src.indexOf('app.use(persistent503Header());');
  assert.ok(i > 0, '붙어 있다');
  assert.equal(src.indexOf('app.use(persistent503Header());', i + 1), -1, '한 번만');
  const c = src.indexOf('app.use(compression());');
  assert.ok(c > 0 && c < i, '압축 뒤(압축이 res.json 을 통째로 바꿔 앞에 붙은 래퍼를 건너뛴다 — 14회차 W14-1)');
  const between = src.slice(c + 'app.use(compression());'.length, i);
  assert.doesNotMatch(between, /app\.(use|get|post|put|delete|all)\(/, '압축과 머리 사이에 다른 미들웨어 · 라우터가 없다');
  const firstRoute = src.search(/app\.(use|get|post|put|delete|all)\(\s*['"`]\//);
  assert.ok(firstRoute > i, `첫 경로 붙이기(${src.slice(firstRoute, firstRoute + 40)})보다 앞`);
});

test('④ index.js 순서 그대로 쌓은 앱(실제 압축) — 지속 503 에 머리', async () => {
  const src = stripComments(fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'));
  const order = [['h', src.indexOf('app.use(persistent503Header());')], ['c', src.indexOf('app.use(compression());')]]
    .sort((a, b) => a[1] - b[1]).map((x) => x[0]);
  const s = await serve((app) => {
    // serve() 가 맨 앞에 머리를 하나 붙이므로, 여기서는 그것을 빼고 index.js 순서로 다시 쌓은 하위 앱을 쓴다
    const sub = express();
    for (const k of order) sub.use(k === 'h' ? persistent503Header() : compression());
    sub.get('/p', (req, res) => res.status(503).json({ ok: false, code: 'maskUnavailable', reason: 'x'.repeat(Number(req.query.n || 1)) }));
    sub.get('/s', (req, res) => res.status(503).send({ ok: false, reason: 'registryUnreadable', pad: 'y'.repeat(Number(req.query.n || 1)) }));
    sub.get('/b', (req, res) => res.status(503).json({ ok: false, code: 'ledgerBusy', pad: 'z'.repeat(5000) }));
    app.use('/x', sub);
  }, { bare: true });
  try {
    for (const p of ['/x/p', '/x/s']) for (const n of [1, 5000]) for (const enc of ['identity', 'gzip']) {
      const r = await fetch(`${s.base}${p}?n=${n}`, { headers: { 'accept-encoding': enc } }); await r.arrayBuffer();
      assert.equal(r.status, 503);
      assert.equal(r.headers.get(PERSISTENT_503_HEADER), 'no', `${p} n=${n} ${enc} 순서=${order.join('→')}`);
      assert.match(String(r.headers.get('access-control-expose-headers')), /X-Portal-Retry/i);
    }
    const b = await fetch(`${s.base}/x/b`, { headers: { 'accept-encoding': 'gzip' } }); await b.arrayBuffer();
    assert.equal(b.headers.get(PERSISTENT_503_HEADER), null, '일시 503 에는 없다(압축 경로도)');
  } finally { await s.close(); }
});

test('⑤ res.json 을 바꾸는 곳 전수 — 압축 · 머리 둘뿐(새로 생기면 머리보다 앞인지 확인하고 이 목록에 넣는다)', () => {
  const root = new URL('../src/', import.meta.url);
  const found = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const u = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
      if (e.isDirectory()) { walk(u); continue; }
      if (!e.name.endsWith('.js')) continue;
      const t = stripComments(fs.readFileSync(u, 'utf8'));
      if (/\bres\.json\s*=[^=]/.test(t) || /defineProperty\(\s*res\s*,\s*['"]json['"]/.test(t)) found.push(u.pathname.slice(root.pathname.length));
    }
  };
  walk(root);
  // v3.65 CVP 키 가림(routes/api/cvpKeyMask.js — 다른 세션)은 라우터 안에서 감싼다(머리 미들웨어보다 바깥 — 가린 본문으로 안쪽 json 을 부른다) · 아래 ⑥ 이 머리가 남는지 실제로 본다.
  assert.deepEqual(found.sort(), ['routes/api/cvpKeyMask.js', 'util/compress.js', 'util/persistent503.js']);
});

test('⑥ CVP 키 가림(비관리자 · res.json 을 비동기로 감쌈)을 지나도 지속 503 머리와 code 가 남는다(압축 포함)', async () => {
  const { cvpKeyMaskMiddleware } = await import('../src/routes/api/cvpKeyMask.js');
  const app = express();
  app.use(compression()); app.use(persistent503Header()); app.use(express.json());
  app.use((req, _res, next) => { req.user = { username: 'op', role: 'operator' }; next(); });
  const r = express.Router();
  r.use('/tools/cvp', cvpKeyMaskMiddleware);
  r.get('/tools/cvp/x', (_req, res) => res.status(503).json({ ok: false, code: 'registryUnreadable', reason: 'CVP 등록부를 읽지 못했습니다 — aa:bb:cc:dd:ee:ff' }));
  r.get('/tools/cvp/y', (_req, res) => res.status(503).json({ ok: false, reason: '잠시 뒤' }));
  app.use('/api', r);
  const srv = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  try {
    const base = `http://127.0.0.1:${srv.address().port}/api/tools/cvp`;
    for (const enc of ['gzip', 'identity']) {
      const a = await fetch(`${base}/x`, { headers: { 'accept-encoding': enc } });
      const body = await a.json();
      assert.equal(a.status, 503); assert.equal(a.headers.get(PERSISTENT_503_HEADER), 'no', enc); assert.equal(body.code, 'registryUnreadable');
      assert.doesNotMatch(body.reason, /aa:bb:cc:dd:ee:ff/i, '가림은 그대로 돈다');
      const b = await fetch(`${base}/y`, { headers: { 'accept-encoding': enc } }); await b.arrayBuffer();
      assert.equal(b.headers.get(PERSISTENT_503_HEADER), null, '일시 503 에는 없다');
    }
  } finally { await new Promise((ok) => srv.close(ok)); }
});
