import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import { stampServerTime } from '../src/util/serverTime.js';
import { compression } from '../src/util/compress.js';
import { stripComments } from './_stripComments.js';

test('X-Server-Time — 머리줄을 내보내는 순간의 중앙 시계 · 304 · 빈 응답 · writeHead 직접 호출에도 · 다른 머리줄은 그대로', async () => {
  const app = express(), big = { a: 'x'.repeat(5000) };
  app.use((req, res, next) => { stampServerTime(res); next(); }, compression());
  app.get('/slow', (req, res) => setTimeout(() => res.json(big), 300));
  app.get('/empty', (req, res) => res.status(204).end());
  app.get('/raw', (req, res) => { res.setHeader('X-Before', '1'); res.writeHead(202, { 'Content-Type': 'text/plain', 'X-Mine': 'y' }).end('ok'); });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = (p, headers) => fetch(`http://127.0.0.1:${srv.address().port}${p}`, { headers });
  try {
    const t0 = Date.now(), slow = await get('/slow'), t1 = Date.now(), at = Number(slow.headers.get('x-server-time'));
    assert.ok(at >= t0 + 290 && at <= t1, `받은 때가 아니라 보낸 때 — ${at - t0}ms`); // 요청이 온 때 찍으면 0 근처다
    assert.deepEqual(await slow.json(), big);
    const same = await get('/slow', { 'if-none-match': slow.headers.get('etag') });
    assert.equal(same.status, 304); assert.ok(Number(same.headers.get('x-server-time')) > at, '304 에도 새 시각');
    const empty = await get('/empty'); assert.equal(empty.status, 204); assert.ok(Number(empty.headers.get('x-server-time')) >= at);
    const raw = await get('/raw'); assert.equal(raw.status, 202); assert.equal(raw.headers.get('x-mine'), 'y'); assert.equal(raw.headers.get('x-before'), '1'); assert.equal(raw.headers.get('content-type'), 'text/plain'); assert.ok(Number(raw.headers.get('x-server-time')) >= at); assert.equal(await raw.text(), 'ok');
  } finally { srv.closeAllConnections(); srv.close(); }
});

test('index.js 가 모든 /api 응답에 찍는다 — 요청 ID 를 붙이는 자리에서', () => {
  assert.match(stripComments(fs.readFileSync(new URL('../src/index.js', import.meta.url), 'utf8')), /if \(rid\) \{ req\.reqId = rid; stampServerTime\(res\);/);
});
