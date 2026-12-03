/**
 * v3.77.0 재반증 r3770q — 보류 세대(holds.js) · 판정 설정 캐시(settings.js) · 판정 결과 응답 캐시 열쇠.
 *   R2 · R2b(경합 주입 재현): 설정 캐시가 Map 을 붙인 뒤 세대를 따로 물어 그 사이 바뀐 파일로 Map 은 옛 판 · 세대는 새 판이 되어 굳었다 → Map · 세대 · 못 읽음 표지를 같은 읽기에서.
 *   R3(조건 흉내 재현): mtime · 크기 · inode 서명은 같은 크기 제자리 고침 + mtime 되돌림을 놓쳤다 → ctime 을 서명에 · 막 바뀐 파일(시각 눈금 안)은 서명을 믿지 않는다.
 *   E1: 못 읽음 동안 리더 간격 안에서는 stat 도 하지 않는다. 관찰(이 판 이전부터): VM 구성 점검 · VM 신호 응답 캐시 열쇠가 설정 rev 만 봐 보류를 바꾼 뒤 TTL 동안 옛 판정.
 *   반증 에이전트 재현 시험을 옮기고 결함 단언을 기대값으로 뒤집었다(R1 · R4 ~ R8 은 옳은 동작 그대로).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'snapholdsgen3770q-'));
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


// ── 도구 — holds.js · jsonFileRead.js · atomicWrite.js 는 node:fs 기본 객체를 쓰므로 속성을 바꿔 끼워 센다 ──
const real = { statSync: fs.statSync, readFileSync: fs.readFileSync, renameSync: fs.renameSync };
const cnt = { stat: 0, read: 0 };
let afterRename = null;   // 보류 파일로 rename 한 직후 한 번(쓰기 API 가 stat 을 찍기 전 — 바깥 편집 경합)
let afterRead = null;     // 보류 파일을 읽은 직후 한 번(판정 설정 캐시가 Map 을 붙인 뒤 세대를 묻기 전 — 바깥 편집 경합)
let afterReadSkip = 0;    // afterRead 를 몇 번째 읽기 뒤에 걸지(0 = 다음 읽기)
let fakeStat = null;      // 보류 파일 stat 을 고정값으로(시각 눈금 안의 같은 크기 재쓰기 흉내 — R3b)
fs.statSync = function (p, ...r) { if (String(p) === FILE) { cnt.stat += 1; if (fakeStat) return fakeStat(); } return real.statSync.call(this, p, ...r); };
fs.readFileSync = function (p, ...r) {
  const t = real.readFileSync.call(this, p, ...r);
  if (String(p) === FILE) { cnt.read += 1; if (afterRead) { if (afterReadSkip > 0) afterReadSkip -= 1; else { const h = afterRead; afterRead = null; h(); } } }
  return t;
};
fs.renameSync = function (a, b, ...r) {
  const out = real.renameSync.call(this, a, b, ...r);
  if (String(b) === FILE && afterRename) { const h = afterRename; afterRename = null; h(); }
  return out;
};
test.after(() => { Object.assign(fs, real); });
const zero = () => { cnt.stat = 0; cnt.read = 0; };
const holdA = () => assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
const mapIds = () => [...loadVmHygieneSettings().holds.keys()].map((k) => k.split('\n').pop()).sort();
const fileIds = () => JSON.parse(real.readFileSync(FILE, 'utf8')).holds.map((h) => h.vmId).sort();


test('R1 반증(경합 주입): 쓰기 API 가 rename 한 뒤 stat 을 찍기 전에 밖에서 고쳐도 — _stat 은 바깥 판을 찍지만 _onChange 가 판정 설정 캐시를 버려 다음 판정 읽기가 loadHolds 로 내용을 읽고 세대를 올린다(스스로 풀림)', async () => {
  clear(); _setHoldsRacyMsForTest(0);   // 서명만으로 보는 최악(막 바뀐 파일 창 없음)
  holdA();
  const text = real.readFileSync(FILE, 'utf8');
  await send('fadm', 'GET', '/api/tools/snapshots');
  try {
    afterRename = () => { fs.writeFileSync(`${FILE}.ext`, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01')); real.renameSync(`${FILE}.ext`, FILE); };
    assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 20, reason: '연장' }, 'kim', NOW - DAY).ok, true);
    assert.equal(afterRename, null, '주입이 실제로 일어났다');
    assert.deepEqual(fileIds(), ['vc-1:b'], '디스크는 바깥 판(b)');
    const g = holdsGeneration();                                              // stat 은 바깥 판과 같다 — 여기서는 못 본다
    store.snapshot = snapOf();
    assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:b'], '판정 설정 캐시를 다시 만들며 내용을 읽는다');
    assert.ok(holdsGeneration() > g);
    assert.deepEqual(mapIds(), ['vc-1:b']);
    assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:b']);
  } finally { _setHoldsRacyMsForTest(); afterRename = null; clear(); }
});


for (const racy of [0, null]) {
  const tag = racy === 0 ? '서명만' : '막 바뀐 파일 창 기본';
  test(`R2(${tag}): 판정 설정 캐시를 만들 때 Map 을 붙인 직후 밖에서 고쳐도 — 다음 판정 읽기부터 새 판(Map · 스냅샷 목록 · 보류 목록이 같다)`, async () => {
    clear(); _setHoldsRacyMsForTest(racy ?? undefined);
    holdA();
    const text = real.readFileSync(FILE, 'utf8');
    try {
      _resetVmHygieneSettings();
      afterRead = () => { fs.writeFileSync(`${FILE}.ext`, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01')); real.renameSync(`${FILE}.ext`, FILE); };
      const s = loadVmHygieneSettings();
      assert.equal(afterRead, null, '주입이 실제로 일어났다');
      assert.deepEqual([...s.holds.keys()].map((k) => k.split('\n').pop()), ['vc-1:a'], '그 호출은 읽은 판(a)');
      assert.deepEqual(mapIds(), ['vc-1:b'], '다음 판정 읽기는 새 판(b) — 예전에는 세대가 이미 b 의 것이라 a 로 굳었다');
      assert.deepEqual((await send('fadm', 'GET', URL_SET)).body.holds.map((x) => x.vmId), ['vc-1:b']);
      store.snapshot = snapOf();
      assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:b']);
    } finally { afterRead = null; _setHoldsRacyMsForTest(); clear(); }
  });

  test(`R2b(${tag}): 다시 붙이는 사이 또 바뀌어도 — 다음 판정 읽기가 마지막 판을 붙인다`, async () => {
    clear(); _setHoldsRacyMsForTest(racy ?? undefined);
    holdA();
    const text = real.readFileSync(FILE, 'utf8');
    try {
      assert.deepEqual(mapIds(), ['vc-1:a']);
      fs.writeFileSync(`${FILE}.ext`, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01')); real.renameSync(`${FILE}.ext`, FILE);   // X = b
      afterReadSkip = 1;                                                        // 첫 읽기 = 세대 확인, 둘째 = 붙이는 읽기 — 그 직후 Y
      afterRead = () => { fs.writeFileSync(`${FILE}.ext`, text); real.renameSync(`${FILE}.ext`, FILE); };   // Y = a(되돌림)
      assert.deepEqual(mapIds(), ['vc-1:b'], '그 호출은 읽은 판(X)');
      assert.equal(afterRead, null, '주입이 실제로 일어났다');
      assert.deepEqual(mapIds(), ['vc-1:a'], '다음 판정 읽기는 Y(a) — 예전에는 세대가 이미 Y 의 것이라 X 로 굳었다');
      assert.deepEqual((await send('fadm', 'GET', URL_SET)).body.holds.map((x) => x.vmId), ['vc-1:a']);
      store.snapshot = snapOf();
      assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:a'], '스냅샷 목록 = 보류 목록');
    } finally { afterRead = null; afterReadSkip = 0; _setHoldsRacyMsForTest(); clear(); }
  });
}

test('R3: 같은 inode 에 같은 크기로 고치고 mtime 을 되돌려도 ctime 이 바뀌어 세대 확인이 본다(서명만으로 — 막 바뀐 파일 창 없이)', async () => {
  clear(); _setHoldsRacyMsForTest(0);
  holdA();
  const text = real.readFileSync(FILE, 'utf8');
  const T = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
  fs.utimesSync(FILE, T, T);
  holdsGeneration();
  await send('fadm', 'GET', '/api/tools/snapshots');
  try {
    const b2 = JSON.stringify(JSON.parse(swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-app-02')), null, 2);
    assert.equal(Buffer.byteLength(b2), Buffer.byteLength(text), '크기 같음');
    const ino0 = real.statSync(FILE).ino;
    const g = holdsGeneration();
    fs.writeFileSync(FILE, b2); fs.utimesSync(FILE, T, T);                   // 제자리 · mtime 되돌림
    assert.equal(real.statSync(FILE).ino, ino0);
    assert.equal(holdsGeneration(), g + 1, 'ctime 으로 본다');
    store.snapshot = snapOf();
    assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:b']);
    assert.deepEqual(mapIds(), ['vc-1:b']);
  } finally { _setHoldsRacyMsForTest(); clear(); }
});

test('R3b: 시각 눈금 안의 같은 크기 재쓰기(stat 서명이 아주 같음)도 — 막 바뀐 파일은 서명을 믿지 않고 다시 읽는다 · 창이 지나면 서명을 믿는다(읽기 0)', async () => {
  clear();
  holdA();
  const text = real.readFileSync(FILE, 'utf8');
  const st0 = real.statSync(FILE);
  const T0 = Date.now() - 100;                                                // 100ms 전에 바뀐 파일(기본 창 2초 안)
  fakeStat = () => ({ mtimeMs: T0, ctimeMs: T0, size: st0.size, ino: st0.ino });
  try {
    const g0 = holdsGeneration();
    fs.writeFileSync(FILE, JSON.stringify(JSON.parse(swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-app-02')), null, 2));   // 같은 크기 · stat 은 그대로(흉내)
    assert.equal(holdsGeneration(), g0 + 1, '막 바뀐 파일이라 다시 읽어 본다');
    assert.deepEqual(mapIds(), ['vc-1:b']);
    zero(); for (let i = 0; i < 5; i++) holdsGeneration();
    assert.equal(cnt.read, 5, '창 안에서는 물을 때마다 다시 읽는다(내용이 같으면 세대 그대로)');
    assert.equal(holdsGeneration(), g0 + 1);
    const T1 = Date.now() - 60_000;                                           // 창이 지난 파일
    fakeStat = () => ({ mtimeMs: T1, ctimeMs: T1, size: st0.size, ino: st0.ino });
    holdsGeneration();                                                        // 서명이 바뀌어 한 번 읽고 찍는다
    zero(); for (let i = 0; i < 20; i++) holdsGeneration();
    assert.deepEqual(cnt, { stat: 20, read: 0 }, '창 밖 — stat 만');
    const T2 = Date.now() + 60_000;                                           // 미래 시각(시계 어긋남 — NFS 서버 시각 등)은 막 바뀐 것으로 보지 않는다(서명을 믿는다)
    fakeStat = () => ({ mtimeMs: T2, ctimeMs: T2, size: st0.size, ino: st0.ino });
    holdsGeneration();
    zero(); for (let i = 0; i < 20; i++) holdsGeneration();
    assert.deepEqual(cnt, { stat: 20, read: 0 }, '미래 시각 — 물을 때마다 읽지 않는다');
  } finally { fakeStat = null; clear(); }
});

test('R5 성능(잰 값 고정): 읽히는 동안 스냅샷 목록 요청 · 판정 설정 읽기는 stat 만 · 못 읽음 동안 리더 간격 안에서는 stat 도 읽기도 0(r3770q E1)', async () => {
  clear(); _setHoldsRacyMsForTest(0);
  holdA();
  await send('fadm', 'GET', '/api/tools/snapshots');
  const out = {};
  zero(); await send('fadm', 'GET', '/api/tools/snapshots'); out.hit = { ...cnt };
  zero(); store.snapshot = snapOf(); await send('fadm', 'GET', '/api/tools/snapshots'); out.miss = { ...cnt };
  zero(); loadVmHygieneSettings(); out.settings = { ...cnt };
  zero(); for (let i = 0; i < 1000; i++) holdsGeneration(); out.gen1000 = { ...cnt };
  let t = Date.now(); _setJsonFileLoadClockForTest(() => t);
  const warn = console.warn; console.warn = () => {};
  try {
    fs.rmSync(FILE); fs.mkdirSync(FILE); loadHolds();
    _resetVmHygieneSettings(); loadVmHygieneSettings();
    zero(); store.snapshot = snapOf(); await send('fadm', 'GET', '/api/tools/snapshots'); out.unreadMiss = { ...cnt };
    zero(); await send('fadm', 'GET', '/api/tools/snapshots'); out.unreadHit = { ...cnt };
    zero(); loadVmHygieneSettings(); out.unreadSettings = { ...cnt };
    zero(); for (let i = 0; i < 100; i++) holdsGeneration(); out.unreadGen100 = { ...cnt };
    t += READ_RETRY_MS + 1;
    zero(); holdsGeneration(); out.unreadDue = { ...cnt };                     // 간격이 지나면 stat 1 + 읽기 시도 1(디렉터리라 읽기 오류 — 세지 않음)
  } finally { console.warn = warn; _setJsonFileLoadClockForTest(); _setHoldsRacyMsForTest(); }
  assert.deepEqual(out.hit, { stat: 1, read: 0 });
  assert.deepEqual(out.miss, { stat: 2, read: 0 });
  assert.deepEqual(out.settings, { stat: 1, read: 0 });
  assert.deepEqual(out.gen1000, { stat: 1000, read: 0 });
  for (const k of ['unreadMiss', 'unreadHit', 'unreadSettings', 'unreadGen100']) assert.deepEqual(out[k], { stat: 0, read: 0 }, k);
  assert.deepEqual(out.unreadDue, { stat: 1, read: 0 });
  clear();
});

test('판정 개정: VM 구성 점검 · VM 신호(‘오래된 스냅샷’) 응답 캐시가 보류를 바꾸면 곧바로 새 판정(쓰기 API · 밖에서 고침 둘 다 — 예전 열쇠는 설정 rev 만)', async () => {
  clear();
  const hyg = async () => (await send('fadm', 'GET', '/api/tools/vm-hygiene')).body?.coverage?.held;
  const sig = async () => ((await send('fadm', 'GET', '/api/vms?signal=snapOld')).body?.items || []).map((v) => v.id).sort();
  try {
    assert.equal(await hyg(), 0);
    assert.deepEqual(await sig(), ['vc-1:a', 'vc-1:b']);
    holdA();                                                                  // 쓰기 API
    assert.equal(await hyg(), 1, 'VM 구성 점검 — 보류 1');
    assert.deepEqual(await sig(), ['vc-1:b'], 'VM 신호 — 보류한 a 는 빠진다');
    const text = real.readFileSync(FILE, 'utf8');
    fs.writeFileSync(`${FILE}.ext`, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01')); real.renameSync(`${FILE}.ext`, FILE);   // 밖에서 고침
    assert.equal(await hyg(), 1);
    assert.deepEqual(await sig(), ['vc-1:a'], '밖에서 고친 판(b 보류)');
    assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:b', days: 0 }, 'kim', NOW - DAY).ok, true);   // 풀기
    assert.equal(await hyg(), 0);
    assert.deepEqual(await sig(), ['vc-1:a', 'vc-1:b']);
  } finally { clear(); }
});

test('R8 반증: loadHolds 가 읽은 직후(stat 을 찍기 전에) 파일이 바뀌어도 — 서명을 읽기 **전에** 찍으므로 다음 세대 확인이 다시 읽어 한 번 올린다', async () => {
  clear(); _setHoldsRacyMsForTest(0);   // 서명만으로 보는 최악(막 바뀐 파일 창 없음)
  holdA();
  const text = real.readFileSync(FILE, 'utf8');
  try {
    fs.utimesSync(FILE, new Date(), new Date(Date.now() + 3000));            // stat 만 바꿔 다음 세대 확인이 loadHolds 를 부르게
    afterRead = () => { fs.writeFileSync(`${FILE}.ext`, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01')); real.renameSync(`${FILE}.ext`, FILE); };
    const g0 = holdsGeneration();                                             // 같은 내용(a)을 읽고 — 그 직후 b 로 바뀜
    assert.equal(afterRead, null);
    assert.equal(holdsGeneration(), g0 + 1, '읽기 전 서명이라 바뀐 것을 본다');
    assert.deepEqual(mapIds(), ['vc-1:b']);
  } finally { _setHoldsRacyMsForTest(); afterRead = null; clear(); }
});

test('R4 반증: missing ↔ stat-error(심볼릭 고리 ELOOP) 왕복 · 같은 내용으로 풀림은 세대를 올리지 않고, 다른 내용이면 한 번 올린다', async () => {
  clear();
  let t = Date.now();
  _setJsonFileLoadClockForTest(() => t);
  const warn = console.warn; console.warn = () => {};
  try {
    loadHolds(); const g0 = holdsGeneration();                                // 없음
    fs.symlinkSync(FILE, FILE);                                               // 고리 — stat · read 모두 ELOOP
    assert.equal(holdsGeneration(), g0); assert.equal(loadHolds().unreadable, true);
    fs.rmSync(FILE);                                                          // 다시 없음
    assert.equal(holdsGeneration(), g0);                                     // 간격 안 — 못 읽음 그대로
    t += READ_RETRY_MS + 1;
    assert.equal(holdsGeneration(), g0, '없음 → 고리 → 없음: 세대 그대로');
    assert.equal(loadHolds().unreadable, false);
    holdA(); const g1 = holdsGeneration(); assert.equal(g1, g0 + 1);
    const text = real.readFileSync(FILE, 'utf8');
    fs.rmSync(FILE); fs.symlinkSync(FILE, FILE); assert.equal(holdsGeneration(), g1);
    fs.rmSync(FILE); fs.writeFileSync(FILE, text); t += READ_RETRY_MS + 1;
    assert.equal(holdsGeneration(), g1, '같은 내용으로 풀림 — 그대로');
    fs.rmSync(FILE); fs.symlinkSync(FILE, FILE); assert.equal(holdsGeneration(), g1);
    fs.rmSync(FILE); fs.writeFileSync(FILE, swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-db-01')); t += READ_RETRY_MS + 1;
    assert.equal(holdsGeneration(), g1 + 1, '다른 내용 — 한 번');
    assert.equal(holdsGeneration(), g1 + 1);
    assert.deepEqual(mapIds(), ['vc-1:b']);
  } finally { console.warn = warn; _setJsonFileLoadClockForTest(); clear(); }
});

test('R6 반증: 내용이 같으면 세대가 오르지 않는다 — touch(mtime 만) · 같은 내용 바꿔 끼우기(새 inode) · 들여쓰기만 다른 같은 목록은 오른다(원문 비교 — 무해한 한 번 다시 계산)', async () => {
  clear(); _setHoldsRacyMsForTest(0);   // 읽기 횟수를 서명만으로 잰다
  holdA();
  const text = real.readFileSync(FILE, 'utf8');
  const g0 = holdsGeneration();
  fs.utimesSync(FILE, new Date(), new Date(Date.now() + 5000));
  zero(); assert.equal(holdsGeneration(), g0); assert.equal(cnt.read, 1, 'stat 이 바뀌면 한 번 읽는다');
  zero(); assert.equal(holdsGeneration(), g0); assert.equal(cnt.read, 0);
  fs.writeFileSync(`${FILE}.x`, text); real.renameSync(`${FILE}.x`, FILE);
  assert.equal(holdsGeneration(), g0, '같은 내용 새 inode — 그대로');
  fs.writeFileSync(`${FILE}.x`, JSON.stringify(JSON.parse(text))); real.renameSync(`${FILE}.x`, FILE);
  assert.equal(holdsGeneration(), g0 + 1, '같은 목록 · 다른 글 — 한 번 오른다(관찰)');
  _setHoldsRacyMsForTest(); clear();
});

test('R7 반증: 손상 파일은 한 번만 세대를 올린다 — 보존본으로 옮겨진 뒤(stat missing) 다시 읽어도 같은 빈 판 · 경고 한 줄', async () => {
  clear();
  holdA();
  const g0 = holdsGeneration();
  const warn = console.warn; const warns = []; console.warn = (...a) => { warns.push(a.join(' ')); };
  try {
    fs.writeFileSync(FILE, '{');
    assert.equal(holdsGeneration(), g0 + 1);
    for (let i = 0; i < 5; i++) assert.equal(holdsGeneration(), g0 + 1);
    assert.deepEqual(mapIds(), []);
    assert.equal(warns.filter((w) => w.includes('snapshot-holds')).length, 1);
  } finally { console.warn = warn; for (const f of fs.readdirSync(DIR)) if (f.startsWith(`${HOLDS_FILE_NAME}.corrupt`)) fs.rmSync(path.join(DIR, f), { force: true }); clear(); }
});
