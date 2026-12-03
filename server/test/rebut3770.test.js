/**
 * rebut3770.test.js — 반증 r3770(v3.77.0 스냅샷 보류 결정 1 · 2 · 3 — 7f3f5d60)이 확정한 것.
 *   ① 못 읽은 보류 파일은 ‘보류 없음’ 이 아니다 — PUT 의 판 비교(expect)가 못 읽은 동안의 목록(기동 직후면 빈 목록)과 견줘 409 ‘다른 관리자가 바꿨습니다’ 를
 *      돌려줬다(지속 503 표지 holdsUnreadable 도 잃었다). 판을 보기 전에 읽기 오류면 503(여러 건 풀기와 같은 판정).
 *   ② 본 보류가 지금 목록에 없으면(기한이 지났거나 풀림) 409 사유가 ‘다른 관리자가 이 보류를 바꿨습니다’ 라고 단정했다 — 기한만 지나도 그 글이었다.
 *   ③ 여러 건 풀기의 건마다 감사 줄이 끝날 시각을 날짜로 바꾸다 던지면(Date 범위 밖) 파일을 고쳐 쓴 뒤 500 — 풀렸는데 감사 줄이 없었다.
 *   ④ 재반증 r3770o O1b: 못 읽던 보류 파일을 바로잡은 뒤 첫 스냅샷 목록 요청이 옛 세대 열쇠로 못 읽음 때 응답 캐시(보류가 빠진 판)를 받았다.
 * 실제 api 라우터를 index.js 순서(queryNormalizer → express.json → 사용자 → 라우터)로 띄운다(로그인 켠 채).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'rebut3770-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true', SNAPHIST_DB_PATH: path.join(DIR, 'snap-history.db') });
delete process.env.CENTRAL_URL;

const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;   // 정시 경계(docs/rules/common.md)
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { store } = await import('../src/store.js');
const { setHold, loadHolds, HOLDS_FILE_NAME, _resetHoldsForTest } = await import('../src/vmhygiene/holds.js');
const { READ_RETRY_MS, _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileRead.js');

store.snapshot = {
  generatedAt: new Date(NOW).toISOString(), source: 'mock',
  vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }],
  hosts: [], datastores: [], alarms: [], networks: [],
  vms: [{ id: 'vc-1:a', vcenterId: 'vc-1', name: 'erp-app-02', snapshotCount: 2, snapshotSizeGB: 10, snapshotOldestTs: NOW - 10 * DAY }],
};
const USERS = { fadm: { username: 'fadm', role: 'admin' } };
const { api } = await import('../src/routes/api.js');
const app = express();
app.use(queryNormalizer());
app.use(express.json());
app.use((req, _res, next) => { if (req.headers['x-u']) req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(Number(err?.status) || 500).json({ ok: false, error: 'internal error' }));
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const PORT = srv.address().port;
test.after(() => { srv.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

function send(user, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { 'x-u': user, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => { t += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, body: j }); });
    });
    req.setTimeout(20_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
const FILE = path.join(DIR, HOLDS_FILE_NAME);
function clear() { fs.rmSync(FILE, { recursive: true, force: true }); _resetHoldsForTest(); }
const URL_SET = '/api/tools/snapshots/holds';

test('① 못 읽은 보류 파일 — 판 비교보다 503(holdsUnreadable)이 먼저 · ‘다른 관리자가 바꿨다’ 고 하지 않는다', async () => {
  // 화면은 재시작 전에 받은 목록으로 ‘보류 있음(판 X)’ 을 봤다 → 재시작 뒤 파일을 못 읽는다(읽기 오류 — 디렉터리) → 기동 직후 목록은 비었다
  clear();
  fs.mkdirSync(FILE);
  assert.equal(loadHolds().unreadable, true, '읽기 오류(EISDIR)');
  for (const body of [
    { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 30, reason: '연장', expect: { held: true, at: NOW - 3 * DAY } },   // 연장
    { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 0, expect: { held: true, at: NOW - 3 * DAY } },                    // 풀기
  ]) {
    const r = await send('fadm', 'PUT', URL_SET, body);
    assert.equal(r.status, 503, `못 읽은 동안은 판을 견주지 않는다: ${JSON.stringify(r.body)}`);
    assert.equal(r.body?.code, 'holdsUnreadable', '지속 503 표지');
    assert.doesNotMatch(String(r.body?.reason), /다른 관리자/);
  }
  // 모양 400 은 그대로(읽기 오류와 무관한 본문 오류)
  assert.equal((await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 7, reason: 'z', expect: { held: 'yes', at: null } })).status, 400);
  // 마지막으로 읽은 목록이 있는 채로 못 읽게 된 경우도 같다(그 목록과 견준 409 가 아니라 503)
  clear();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: 'r' }, 'kim', NOW - 3 * DAY).ok, true);
  fs.rmSync(FILE); fs.mkdirSync(FILE);
  const r = await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 30, reason: '연장', expect: { held: true, at: NOW - 9 * DAY } });
  assert.equal(r.status, 503); assert.equal(r.body?.code, 'holdsUnreadable');
  clear();
});

test('② 본 보류가 지금 목록에 없으면(기한 지남 · 풀림) 409 사유가 ‘다른 관리자가 바꿨다’ 고 단정하지 않는다', async () => {
  clear();
  // 기한이 지난 보류(판 X) — 화면은 기한 전에 받은 목록으로 ‘보류 있음’ 을 봤다
  const at = NOW - 40 * DAY;
  fs.writeFileSync(FILE, JSON.stringify({ holds: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', until: NOW - 1, reason: '지난 보류', by: 'kim', at }] }));
  _resetHoldsForTest();
  const r = await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 30, reason: '연장', expect: { held: true, at } });
  assert.equal(r.status, 409, '풀린 보류를 연장이 되살리지 않는다(결정 1 그대로)');
  assert.equal(r.body?.code, 'hold-changed');
  assert.doesNotMatch(r.body.reason, /다른 관리자가 이 보류를 바꿨습니다/, '기한만 지났는데 다른 관리자를 원인으로 단정했다');
  assert.match(r.body.reason, /기한/);
  assert.equal(loadHolds().holds.length, 0, '아무것도 바꾸지 않았다');
  // 판이 다른 경우(그 사이 연장 · 다시 건 보류)는 예전 사유 그대로
  clear();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: 'r' }, 'kim', NOW - 2 * DAY).ok, true);
  const d = await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 30, reason: '연장', expect: { held: true, at: NOW - 3 * DAY } });
  assert.equal(d.status, 409); assert.match(d.body.reason, /다른 관리자가 이 보류를 바꿨습니다/);
  // 없음을 봤는데 그 사이 걸린 경우
  const n = await send('fadm', 'PUT', URL_SET, { vcenterId: 'vc-1', vmId: 'vc-1:a', days: 30, reason: '새로', expect: { held: false, at: null } });
  assert.equal(n.status, 409); assert.equal(n.body.code, 'hold-changed');
  clear();
});

test('③ 여러 건 풀기 감사 줄 — 날짜로 못 바꾸는 끝날 시각(손으로 고친 · 손상 파일)이어도 풀고 감사 줄을 남긴다', async () => {
  // normHold 는 until 의 위 끝을 보지 않는다(> 0 이면 받는다) — Date 범위(±8.64e15)를 넘으면 toISOString 이 RangeError 를 던진다.
  //   예전에는 파일을 이미 고쳐 쓴(releaseHolds) **뒤** 감사 줄을 만들다 던져 500 이었다 — 보류는 풀렸는데 감사 기록이 없고 화면은 실패라 했다.
  clear();
  const at = NOW - DAY;
  fs.writeFileSync(FILE, JSON.stringify({ holds: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', until: 9e15, reason: '손상', by: 'kim', at }] }));
  _resetHoldsForTest();
  const auditFile = path.join(DIR, 'audit.ndjson');
  const before = fs.existsSync(auditFile) ? fs.readFileSync(auditFile, 'utf8') : '';
  const r = await send('fadm', 'POST', '/api/tools/snapshots/holds/release', { keys: [{ vcenterId: 'vc-1', vmId: 'vc-1:a', at }] });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.released, 1);
  assert.equal(loadHolds().holds.length, 0);
  const added = fs.readFileSync(auditFile, 'utf8').slice(before.length).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const mine = added.filter((e) => e.action === 'snapshot.hold' && e.target === 'vc-1/erp-app-02');
  assert.equal(mine.length, 1, '감사 줄을 남긴다');
  assert.match(mine[0].detail, /끝날 예정 —/);
  clear();
});

test('④ r3770o O1b: 못 읽던 보류 파일이 다시 읽히면 스냅샷 목록 응답 캐시(20초)도 곧바로 새 판 — 열쇠의 세대를 만들기 전에 파일을 다시 본다', async () => {
  clear();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
  const text = fs.readFileSync(FILE, 'utf8');
  fs.rmSync(FILE); fs.mkdirSync(FILE); _resetHoldsForTest();   // 못 읽는 채 다시 켜진 서버(holds.js _last = [])
  let t = Date.now();
  _setJsonFileLoadClockForTest(() => t);
  try {
    const a = await send('fadm', 'GET', '/api/tools/snapshots');
    assert.equal(a.status, 200);
    assert.equal(a.body.items.find((x) => x.id === 'vc-1:a')?.hold ?? null, null, '못 읽는 동안은 보류가 빠진 판(직전 목록이 비었다)');
    assert.equal((await send('fadm', 'GET', URL_SET)).body?.unreadable, true);
    fs.rmSync(FILE, { recursive: true }); fs.writeFileSync(FILE, text);   // 파일을 바로잡았다
    t += READ_RETRY_MS + 1;                                               // 공용 리더의 다시 읽기 간격이 지났다(응답 캐시 20초는 아직)
    // 같은 ‘다시 받기’ 에서 스냅샷 목록이 보류 목록보다 먼저 처리돼도 새 판이어야 한다(전에는 옛 세대 열쇠로 캐시를 받았다)
    const b = await send('fadm', 'GET', '/api/tools/snapshots');
    assert.equal(b.status, 200);
    const hold = b.body.items.find((x) => x.id === 'vc-1:a')?.hold;
    assert.ok(hold, `파일을 바로잡은 뒤 첫 스냅샷 목록에 보류가 실린다: ${JSON.stringify(hold)}`);
    assert.equal(hold.at, NOW - DAY, '판(at)도 파일의 것');
    const h = await send('fadm', 'GET', URL_SET);
    assert.equal(h.body?.unreadable, false);
    assert.equal(h.body?.holds?.length, 1, '보류 목록과 같은 판');
  } finally { _setJsonFileLoadClockForTest(); clear(); }
});
