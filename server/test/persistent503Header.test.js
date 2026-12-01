// 랙 실장도 13회차 W13-2 · W13-3(구조 재설계): '다시 시도해도 같은 503' 을 응답 머리(X-Portal-Retry: no)로 — 웹은 본문을 엿보지 않고 머리로 재시도를 정한다.
//   ① 서버 판정(util/persistent503.js)과 웹 판정(web/src/components/serviceDownText.js persistent503Body)이 같은 입력에 같은 답(두 벌 — 규칙을 바꾸면 함께)
//   ② 미들웨어: 실제 Express 응답에서 지속 503 JSON(res.json · res.send(객체) · 라우터 오류 처리)에만 머리 · 그 밖은 손대지 않는다
//   ③ index.js 배선: 모든 라우터보다 먼저(queryNormalizer 바로 뒤)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import express from 'express';
import { persistent503Body, persistent503Header, PERSISTENT_503_HEADER } from '../src/util/persistent503.js';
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

async function serve(build) {
  const app = express();
  app.use(persistent503Header());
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

test('③ index.js 배선: 모든 라우터보다 먼저(queryNormalizer 바로 뒤)', () => {
  const src = fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  const i = src.indexOf('app.use(persistent503Header());');
  assert.ok(i > 0, '붙어 있다');
  const q = src.indexOf('app.use(queryNormalizer());');
  assert.ok(q > 0 && q < i, 'queryNormalizer 뒤');
  const firstRoute = src.search(/app\.(use|get|post|put|delete)\(\s*['"`]\//);
  assert.ok(firstRoute > i, `첫 경로 붙이기(${src.slice(firstRoute, firstRoute + 40)})보다 앞`);
});
