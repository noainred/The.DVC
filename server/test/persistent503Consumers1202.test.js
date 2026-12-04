/**
 * persistent503Consumers1202.test.js — 랙 16회차 P16-1(재현 · 그 전부터): 상태 객체(생산자)가 실은 지속 503 표지(code)를 소비처가 새 본문을 만들며 버려,
 *   실제 응답에 `X-Portal-Retry: no` 가 붙지 않았다 — 보류 걸기 PUT · 서비스 지도 전역 연산 · 수집 서버 법인 매칭(code → 깃발) · Veeam VM 목록 저장값(깃발).
 *   15회차는 생산자 객체에만 code 를 실어 '실었다' 고 기록했고 시험(`_scan503`)도 생산자만 봐 통과했다(T16-1 헛통과).
 *   이 시험은 **실제 라우터**를 index.js 순서(queryNormalizer → compression → persistent503Header → express.json → 라우터)로 띄워 손상 · 읽기 오류 파일에서
 *   응답 머리와 code 를 본다. 소비처 전수는 `_scan503.js` ③(`status(X.status …)` 소비처가 `...codeOf503(X)` 를 싣는가)이 지킨다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'p503cons-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true', SNAPHIST_DB_PATH: path.join(DIR, 'snap-history.db') });
delete process.env.CENTRAL_URL;
// 손상 · 읽기 오류 설정 — 모듈이 처음 읽기 전에 만든다
fs.mkdirSync(path.join(DIR, 'vm-snapshot-holds.json'));                       // 읽기 오류(EISDIR) — 보류 목록
fs.writeFileSync(path.join(DIR, 'service-map.json'), '{ "corps": ');            // 손상 — 서비스 지도
fs.writeFileSync(path.join(DIR, 'collectors.json'), '[ { "id": ');              // 손상 — 수집 서버 등록부
fs.writeFileSync(path.join(DIR, 'vm-list-prefs.json'), '{ "users": ');          // 손상 — Veeam VM 목록 저장값
fs.mkdirSync(path.join(DIR, 'storage-devices.json'));                          // 읽기 오류(EISDIR) — 스토리지 등록부(보존본 없음 · P16-2)
fs.mkdirSync(path.join(DIR, 'bareos-groups.json'));                            // 읽기 오류(EISDIR) — Bareos 백업 그룹 원장(P16-2 같은 기준)
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { compression } = await import('../src/util/compress.js');
const { persistent503Header, PERSISTENT_503_HEADER, codeOf503 } = await import('../src/util/persistent503.js');
const { unreadableNote } = await import('../src/util/registryCore.js');
const { store } = await import('../src/store.js');
store.snapshot = {
  ...store.snapshot, initial: false, generatedAt: new Date().toISOString(), source: 'mock',
  vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }], hosts: [], datastores: [], alarms: [], networks: [],
  vms: [{ id: 'vc-1:a', vcenterId: 'vc-1', name: 'erp-app-02', snapshotCount: 1, snapshotSizeGB: 1 }],
};
const { api } = await import('../src/routes/api.js');
const { registerCollectorsDc } = await import('../src/routes/admin/collectorsDc.js');
const adminRouter = express.Router();
registerCollectorsDc(adminRouter);

const USER = { username: 'fadm', role: 'admin' };
const app = express();
app.use(queryNormalizer());
app.use(compression());
app.use(persistent503Header());
app.use(express.json());
app.use((req, _res, next) => { req.user = USER; next(); });
app.use('/api/admin', adminRouter);
app.use('/api', api);
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(Number(err?.status) || 500).json({ ok: false, error: 'internal error' }));
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const PORT = srv.address().port;
test.after(() => { srv.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

function send(method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { 'accept-encoding': 'gzip', ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      const parts = []; res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        let buf = Buffer.concat(parts); if (res.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf);
        let j = null; try { j = JSON.parse(buf.toString('utf8')); } catch { /* */ }
        resolve({ status: res.statusCode, retry: res.headers[PERSISTENT_503_HEADER.toLowerCase()] || null, body: j });
      });
    });
    req.setTimeout(20_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}

test('codeOf503 — 503 상태 객체의 글자 code 만 옮긴다(4xx · 빈 값 · 글자 아님은 그대로)', () => {
  assert.deepEqual(codeOf503({ status: 503, code: 'holdsUnreadable' }), { code: 'holdsUnreadable' });
  assert.deepEqual(codeOf503({ status: '503', code: 'x' }), { code: 'x' });
  for (const r of [null, undefined, 'x', {}, { status: 409, code: 'revConflict' }, { status: 400, code: 'not-text' }, { status: 503 }, { status: 503, code: '' }, { status: 503, code: 7 }]) {
    assert.deepEqual(codeOf503(r), {}, JSON.stringify(r));
  }
});

test('P16-1: 보류 걸기 PUT · 풀기 · 서비스 지도 전역 · 법인 연산 · 수집 서버 법인 매칭 · VM 목록 저장값 — 지속 503 에 code 와 머리', async () => {
  const cases = [
    ['보류 걸기(읽기 오류 — 사전 검사 없는 경로)', 'PUT', '/api/tools/snapshots/holds', { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 7, reason: '시험' }, 'holdsUnreadable'],
    ['보류 여러 건 풀기(사전 검사)', 'POST', '/api/tools/snapshots/holds/release', { keys: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', at: null }] }, 'holdsUnreadable'],   // v3.77.0: 키마다 판(at) 필수 — 없으면 모양 400 이 503 보다 먼저
    ['서비스 지도 전역 연산(mutateMap 소비처)', 'POST', '/api/tools/svc-inventory/op', { op: 'global.add', name: '시험전역' }, 'registryUnreadable'],
    ['수집 서버 법인 매칭(code → 깃발이었다)', 'PUT', '/api/admin/collectors/c1/datacenter', { datacenterId: '' }, 'registryUnreadable'],
    ['Veeam VM 목록 저장값(깃발이었다)', 'PUT', '/api/veeam/vm-list/prefs', { slot: 1, value: { cols: ['name'] } }, 'prefsUnreadable'],
  ];
  for (const [name, method, url, body, code] of cases) {
    const r = await send(method, url, body);
    assert.equal(r.status, 503, `${name}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body?.code, code, `${name}: 판정 표지 code — ${JSON.stringify(r.body)}`);
    assert.equal(r.retry, 'no', `${name}: 지속 503 머리`);
    assert.ok(typeof r.body?.reason === 'string' && r.body.reason.length > 5, `${name}: 사유는 그대로`);
  }
  // 깃발은 남긴다(웹 · 시험이 기대던 꼴을 바꾸지 않는다)
  const flag = await send('PUT', '/api/admin/collectors/c1/datacenter', { datacenterId: '' });
  assert.equal(flag.body?.registryUnreadable, true);
});

test('P16-2: 못 읽음 조치는 오류 종류로 — 읽기 오류는 권한 · 소유자 · 디스크(보존본 없음) · 손상은 보존본', async () => {
  const rd = unreadableNote({ readError: true, reason: '읽기 오류(EISDIR)' }, { file: 'storage-devices.json' });
  assert.match(rd, /권한 · 소유자 · 디스크/); assert.doesNotMatch(rd, /corrupt|보존본/);
  const cr = unreadableNote({ reason: 'Unexpected end of JSON input' }, { file: 'storage-devices.json' });
  assert.match(cr, /storage-devices\.json\.corrupt\.\*/);
  assert.equal(unreadableNote(null, { short: true }), '손상본 보존');
  assert.match(unreadableNote({ readError: true }, { short: true }), /^읽기 오류 — 원본 그대로/);
  // 실제 라우트(스토리지 등록부가 폴더 — EISDIR): 지속 503 · 표지 · 사유가 읽기 오류 조치
  const r = await send('GET', '/api/tools/storage-usage');
  assert.equal(r.status, 503); assert.equal(r.retry, 'no'); assert.equal(r.body?.code, 'registryUnreadable');
  assert.match(r.body.error, /읽기 오류입니다\(원본은 그대로 있습니다\)\. 파일 권한 · 소유자 · 디스크/, r.body.error);
  assert.doesNotMatch(r.body.error, /corrupt/, '읽기 오류에 있지도 않은 보존본을 찾게 하지 않는다');
  assert.equal(r.body?.storageRegistryError?.code, 'read-error', '분류는 그대로');
  // bareos 그룹 저장(읽기 오류) — '(손상본 보존)' 이 아니라 읽기 오류 조치
  const g = await send('POST', '/api/tools/bareos-backup/groups', { vcenterId: 'vc-1', name: '시험 그룹' });
  assert.equal(g.status, 503, JSON.stringify(g.body)); assert.equal(g.retry, 'no'); assert.equal(g.body?.code, 'registryUnreadable');
  assert.match(g.body.reason, /읽기 오류 — 원본 그대로 · 파일 권한 · 소유자 · 디스크 확인/, g.body.reason);
  assert.doesNotMatch(g.body.reason, /손상본 보존/);
});
