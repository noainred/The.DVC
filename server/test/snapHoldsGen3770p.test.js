/**
 * snapHoldsGen3770p.test.js — 재반증 r3770p(v3.77.0 스냅샷 보류 · 29403ef0)가 재현한 것의 회귀 시험 + 반증 실패(옳은 동작) 고정.
 *   보류 세대(holds.js holdsGeneration)는 **적용한 목록이 바뀔 때마다** 오른다 — 쓰기 API 만이 아니라 파일이 밖에서 바뀐 것도(못 읽음에서 다른 내용으로 풀림 P1 ·
 *   읽히는 동안 손으로 고침 P1b · 못 읽음에서 손상 · 없음으로 P3). 판정 설정 캐시(settings.js)의 보류 Map 도 그 세대에 묶인다.
 *   비용: 읽히는 동안에는 stat 만(내용을 읽지 않음 — P2b) · 못 읽음 동안에는 공용 리더 간격(30초)대로(P2). 판정 설정 파일 읽기 오류와 섞이지 않는다(P4).
 * 실제 api 라우터를 rebut3770.test.js 와 같은 순서로 띄운다(반증 에이전트 재현 시험을 옮기고 결함 단언을 고친 뒤 기대값으로 뒤집었다).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'snapholdsgen3770p-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true', SNAPHIST_DB_PATH: path.join(DIR, 'snap-history.db') });
delete process.env.CENTRAL_URL;

const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { store } = await import('../src/store.js');
const { setHold, loadHolds, HOLDS_FILE_NAME, _resetHoldsForTest, holdsGeneration, _setHoldsRacyMsForTest } = await import('../src/vmhygiene/holds.js');
const { _resetVmHygieneSettings, loadVmHygieneSettings } = await import('../src/vmhygiene/settings.js');
const { READ_RETRY_MS, _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileRead.js');

let gen = 0;
const snapOf = () => ({
  generatedAt: new Date(NOW + (gen++)).toISOString(), source: 'mock',
  vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }],
  hosts: [], datastores: [], alarms: [], networks: [],
  vms: [{ id: 'vc-1:a', vcenterId: 'vc-1', name: 'erp-app-02', snapshotCount: 2, snapshotSizeGB: 10, snapshotOldestTs: NOW - 10 * DAY },
    { id: 'vc-1:b', vcenterId: 'vc-1', name: 'erp-db-01', snapshotCount: 1, snapshotSizeGB: 5, snapshotOldestTs: NOW - 12 * DAY }],
});
store.snapshot = snapOf();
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
test.after(() => { srv.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });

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
function clear() { fs.rmSync(FILE, { recursive: true, force: true }); _resetHoldsForTest(); _resetVmHygieneSettings(); store.snapshot = snapOf(); }
const URL_SET = '/api/tools/snapshots/holds';
const heldIn = (body) => (body?.items || []).filter((x) => x.hold).map((x) => x.id).sort();
/** 파일 내용에서 보류 VM 을 바꾼다(밖에서 백업본 · 다른 판으로 되살린 파일). */
const swapVm = (text, from, to, name) => JSON.stringify({ ...JSON.parse(text), holds: JSON.parse(text).holds.map((h) => (h.vmId === from ? { ...h, vmId: to, vmName: name } : h)) });

test('P1: 읽히던 때 만든 판정 설정 캐시도 못 읽음 → 다른 내용으로 풀림을 안다 — 스냅샷 목록 · 판정 Map · 보류 목록이 같은 새 파일', async () => {
  clear();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
  const text = fs.readFileSync(FILE, 'utf8');
  const a0 = await send('fadm', 'GET', '/api/tools/snapshots');            // 읽히는 동안 판정 설정 캐시가 만들어진다(보류 Map = {a})
  assert.deepEqual(heldIn(a0.body), ['vc-1:a']);
  let t = Date.now();
  _setJsonFileLoadClockForTest(() => t);
  try {
    fs.rmSync(FILE); fs.mkdirSync(FILE);                                      // 돌던 중 읽기 오류(재시작 아님 — _last = [a])
    assert.equal((await send('fadm', 'GET', URL_SET)).body?.unreadable, true);
    const g0 = holdsGeneration();                                             // 세대를 묻는 것도 파일을 본다 — 되살리기 전에 잰다
    fs.rmSync(FILE, { recursive: true }); fs.writeFileSync(FILE, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01'));   // 관리자가 다른 판(백업본)으로 되살렸다 — 보류는 b
    t += READ_RETRY_MS + 1;
    const d = await send('fadm', 'GET', '/api/tools/snapshots');   // 스냅샷 목록이 먼저 처리돼도(같은 ‘다시 받기’) 새 판
    assert.ok(holdsGeneration() > g0, '세대가 오른다');
    const h = await send('fadm', 'GET', URL_SET);
    assert.equal(h.body?.unreadable, false);
    assert.deepEqual(h.body.holds.map((x) => x.vmId), ['vc-1:b'], '보류 목록은 새 파일(b)');
    assert.deepEqual(heldIn(d.body), ['vc-1:b'], '스냅샷 목록도 새 파일(b) — 전에는 읽히던 때 만든 판정 설정 캐시의 옛 Map(a)');
    // 판정(카드 · VM 구성 점검 · 알림)도 같은 캐시 — 새 Map(b)
    const m = loadVmHygieneSettings().holds;
    assert.deepEqual([...m.keys()].map((k) => k.split('\n').pop()), ['vc-1:b'], '판정 Map 은 b 만');
  } finally { _setJsonFileLoadClockForTest(); clear(); }
});

test('P1b: 읽히는 동안 밖에서 파일 내용이 바뀌어도(쓰기 API 를 거치지 않음 — 손으로 고침) 스냅샷 목록 · 판정 Map · 보류 목록이 같은 새 내용', async () => {
  clear();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
  const text = fs.readFileSync(FILE, 'utf8');
  assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:a']);
  try {
    // 크기가 같은 고침도(stat 의 mtime · ino 로) — swapVm 은 vmId 길이가 같아 크기가 같을 수 있다
    const g0 = holdsGeneration();
    fs.writeFileSync(`${FILE}.new`, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01')); fs.renameSync(`${FILE}.new`, FILE);   // 편집기 저장처럼 새 파일로 바꿔 끼움
    const d = await send('fadm', 'GET', '/api/tools/snapshots');   // 응답 캐시 20초 안 · 스냅샷 세대 그대로여도
    const h = await send('fadm', 'GET', URL_SET);
    assert.ok(holdsGeneration() > g0);
    assert.deepEqual(h.body.holds.map((x) => x.vmId), ['vc-1:b']);
    assert.deepEqual(heldIn(d.body), ['vc-1:b'], '전에는 옛 Map(a) — 응답 캐시 · 판정 설정 캐시가 그대로');
    assert.deepEqual([...loadVmHygieneSettings().holds.keys()].map((k) => k.split('\n').pop()), ['vc-1:b']);
  } finally { clear(); }
});

test('P2b: 읽히는 동안에는 세대 확인이 파일 내용을 읽지 않는다(stat 만 — 스냅샷 목록 요청 20번 · 판정 설정 읽기 20번 — 0번)', async () => {
  clear();
  _setHoldsRacyMsForTest(0);   // 막 바뀐 파일 창(r3770q R3 — 그 안에서는 일부러 다시 읽는다 · snapHoldsGen3770q) 밖에서 잰다
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
  await send('fadm', 'GET', '/api/tools/snapshots');                          // 판정 설정 캐시 · 응답 캐시를 만든다
  const orig = fs.readFileSync; let reads = 0;
  fs.readFileSync = function (p, ...rest) { if (String(p) === FILE) reads += 1; return orig.call(this, p, ...rest); };
  try {
    for (let i = 0; i < 20; i++) assert.equal((await send('fadm', 'GET', '/api/tools/snapshots')).status, 200);
    for (let i = 0; i < 20; i++) loadVmHygieneSettings();
    assert.equal(reads, 0);
  } finally { fs.readFileSync = orig; _setHoldsRacyMsForTest(); clear(); }
});

test('P2: 못 읽음 동안 스냅샷 목록 요청마다 디스크를 보지 않는다(30초 간격 안 0번 · 지나면 1번) · 콘솔은 첫 실패 한 줄', async () => {
  clear();
  fs.mkdirSync(FILE);
  let t = Date.now();
  _setJsonFileLoadClockForTest(() => t);
  const orig = fs.readFileSync; let reads = 0;
  const warn = console.warn; const warns = [];
  fs.readFileSync = function (p, ...rest) { if (String(p) === FILE) reads += 1; return orig.call(this, p, ...rest); };
  console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    assert.equal(loadHolds().unreadable, true); const r0 = reads;
    for (let i = 0; i < 20; i++) { store.snapshot = snapOf(); assert.equal((await send('fadm', 'GET', '/api/tools/snapshots')).status, 200); }
    assert.equal(reads - r0, 0, '간격 안에는 디스크를 보지 않는다');
    t += READ_RETRY_MS + 1;
    for (let i = 0; i < 5; i++) { store.snapshot = snapOf(); await send('fadm', 'GET', '/api/tools/snapshots'); }
    assert.equal(reads - r0, 1, '간격이 지나면 한 번(그 실패가 다시 30초 간격을 연다)');
    assert.equal(warns.filter((w) => w.includes('snapshot-holds')).length, 1, '콘솔은 첫 실패 한 줄');
  } finally { fs.readFileSync = orig; console.warn = warn; _setJsonFileLoadClockForTest(); clear(); }
});

test('P3: 읽기 오류에서 ‘손상’ · ‘없음’ 으로 넘어가도 세대가 오른다 — 못 읽음 때 응답 캐시(20초)를 버리고 보류 목록과 같은 판(보류 없음)', async () => {
  clear();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
  let t = Date.now();
  _setJsonFileLoadClockForTest(() => t);
  const warn = console.warn; console.warn = () => {};
  try {
    fs.rmSync(FILE); fs.mkdirSync(FILE);                                      // 돌던 중 읽기 오류(_last = [a])
    _resetVmHygieneSettings();                                               // 판정 설정 캐시를 못 읽음 동안 만든다(cacheHoldsUnread=true — 153회차 길)
    const d0 = await send('fadm', 'GET', '/api/tools/snapshots');
    assert.deepEqual(heldIn(d0.body), ['vc-1:a']);
    const g0 = holdsGeneration();
    fs.rmSync(FILE, { recursive: true }); fs.writeFileSync(FILE, '{');       // 되살린 파일이 손상(또는 지움)
    t += READ_RETRY_MS + 1;
    const h = await send('fadm', 'GET', URL_SET);                            // 손상 → 보존 · 빈 목록 · unreadable=false
    assert.equal(h.body?.unreadable, false);
    assert.equal(h.body.holds.length, 0);
    assert.ok(holdsGeneration() > g0, '세대가 오른다(전에는 그대로)');
    const d1 = await send('fadm', 'GET', '/api/tools/snapshots');            // 화면의 풀림 tick — 새 열쇠
    assert.deepEqual(heldIn(d1.body), [], '스냅샷 목록도 보류 없음(전에는 못 읽음 때 캐시의 a 보류)');
    // 지운 경우도 같다(없음 — 빈 목록)
    assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
    assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:a']);
    fs.rmSync(FILE); fs.mkdirSync(FILE); assert.equal(loadHolds().unreadable, true);
    fs.rmSync(FILE, { recursive: true }); t += READ_RETRY_MS + 1;
    assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), [], '지움 — 보류 없음');
  } finally { console.warn = warn; _setJsonFileLoadClockForTest(); clear(); }
});

test('P4: 판정 설정 파일(vm-hygiene.json)의 읽기 오류는 보류 세대와 섞이지 않는다', async () => {
  clear();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
  const SET = path.join(DIR, 'vm-hygiene.json');
  fs.rmSync(SET, { recursive: true, force: true }); fs.mkdirSync(SET);
  const warn = console.warn; console.warn = () => {};
  try {
    _resetVmHygieneSettings();
    const g0 = holdsGeneration();
    const d = await send('fadm', 'GET', '/api/tools/snapshots');
    assert.equal(d.status, 200);
    assert.deepEqual(heldIn(d.body), ['vc-1:a'], '설정을 못 읽어도 보류 Map 은 보류 파일에서');
    assert.equal(holdsGeneration(), g0);
  } finally { console.warn = warn; fs.rmSync(SET, { recursive: true, force: true }); clear(); }
});

test('쓰기 뒤 세대는 한 번만 오른다 — 쓴 내용을 다시 읽어도(보류 목록 GET) 또 올리지 않는다', async () => {
  clear();
  loadHolds();
  const g0 = holdsGeneration();
  assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
  assert.equal(holdsGeneration(), g0 + 1);
  await send('fadm', 'GET', URL_SET); loadHolds();
  assert.equal(holdsGeneration(), g0 + 1, '같은 내용 — 그대로');
  clear();
});
