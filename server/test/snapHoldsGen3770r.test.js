/**
 * snapHoldsGen3770r.test.js — 재반증 r3770r(1cd717b1 대상) 고침 고정. 하니스는 반증 에이전트의 재현 시험(zzAudit3770r) 그대로이고 결함 단언을 옳은 동작으로 뒤집었다.
 *   S1(재현): VM 신호 문맥이 판정 설정(Map)을 받은 뒤 열쇠의 보류 세대를 따로 물어 — 그 사이 바뀐 파일로 새 세대 칸에 옛 Map 판정이 TTL 동안 남았다.
 *     고침: 설정 객체가 Map 과 같은 읽기의 세대(holdsGen)를 싣고 판정 개정이 그것을 쓴다 · 보류가 바뀌면 새 객체(이미 돌려준 객체는 바꾸지 않는다).
 *   C1(조건 흉내): 파일 시각이 서버 시계보다 앞서면 막 바뀐 파일 창이 꺼져 같은 서명의 재쓰기를 못 봤다 — 고침: 서명이 같아도 RECHECK 마다 한 번 내용을 읽는다.
 *   공개 API 스냅샷 행 · 내부 스냅샷 목록 열쇠도 판정 개정(설정 rev + 보류 세대)을 쓴다(예전: 공개 API 는 둘 다 · 내부는 설정 rev 가 20초 늦었다).
 *   재반증 r3770s: G1 판정 개정은 열쇠의 **세대 조각**(genKey · 공개 API 는 첫 조각)에 — 끝 조각이면 보류를 쓸 때마다 옛 판 응답이 세대가 바뀔 때까지 남았다 ·
 *   F1 다시 읽기 간격은 더하기로 견준다(빼기는 소수 자리 시각에서 간격 아래로 떨어졌다 — 이 파일의 단조 시계 시험이 간헐 실패).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'snapholdsgen3770r-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true', SNAPHIST_DB_PATH: path.join(DIR, 'snap-history.db') });
delete process.env.CENTRAL_URL;

const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000;
fs.writeFileSync(path.join(DIR, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc-1', name: 'Seoul', host: '127.0.0.1' }] }));

const express = (await import('express')).default;
const { queryNormalizer } = await import('../src/util/queryNormalize.js');
const { store } = await import('../src/store.js');
const { setHold, loadHolds, HOLDS_FILE_NAME, _resetHoldsForTest, holdsGeneration, _setHoldsRacyMsForTest, _setHoldsClockForTest, HOLDS_RECHECK_MS } = await import('../src/vmhygiene/holds.js');
const { _resetVmHygieneSettings, loadVmHygieneSettings, saveVmHygieneSettings, vmHygieneJudgeRev } = await import('../src/vmhygiene/settings.js');
const { READ_RETRY_MS, _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileRead.js');
const { _snapCacheStats, snapCacheClear } = await import('../src/util/snapCache.js');
const { stripComments } = await import('./_stripComments.js');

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
const v1 = (await import('../src/routes/publicApi.js')).default;
const { issueApiKey } = await import('../src/publicapi/keys.js');
const { GROUP_KEYS } = await import('../src/publicapi/allowlist.js');
const app = express();
app.use(queryNormalizer());
app.use('/api/v1', v1);
app.use(express.json());
app.use((req, _res, next) => { if (req.headers['x-u']) req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(Number(err?.status) || 500).json({ ok: false, error: 'internal error' }));
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
const PORT = srv.address().port;
test.after(() => { srv.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ } });

function send(user, method, url, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { ...(user ? { 'x-u': user } : {}), ...extraHeaders, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => { t += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, body: j, etag: res.headers.etag ?? null, text: t }); });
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


// ── 도구 — holds.js · jsonFileRead.js 는 node:fs 기본 객체를 쓰므로 속성을 바꿔 끼워 센다(stat · 읽기 수 · stat 직후 바깥 편집 주입 · stat 고정값) ──
const real = { statSync: fs.statSync, readFileSync: fs.readFileSync, renameSync: fs.renameSync };   // renameSync 는 바꾸지 않는다(extWrite 가 원본을 쓴다)
const cnt = { stat: 0, read: 0 };
let fakeStat = null;      // 보류 파일 stat 을 고정값으로(시각 눈금 안의 같은 크기 재쓰기 흉내 — R3b)
let afterStat = null;      // 보류 파일 stat 직후 한 번 — 판정 설정을 받은 뒤 열쇠를 만들기 전 바깥 편집 경합(반증 S1 주입)
fs.statSync = function (p, ...r) {
  if (String(p) !== FILE) return real.statSync.call(this, p, ...r);
  cnt.stat += 1;
  const out = fakeStat ? fakeStat() : real.statSync.call(this, p, ...r);
  if (afterStat) { const h = afterStat; afterStat = null; h(); }
  return out;
};
fs.readFileSync = function (p, ...r) {
  const t = real.readFileSync.call(this, p, ...r);
  if (String(p) === FILE) cnt.read += 1;
  return t;
};
test.after(() => { Object.assign(fs, real); });
const zero = () => { cnt.stat = 0; cnt.read = 0; };
const holdA = () => assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
const mapIds = () => [...loadVmHygieneSettings().holds.keys()].map((k) => k.split('\n').pop()).sort();
const fileIds = () => JSON.parse(real.readFileSync(FILE, 'utf8')).holds.map((h) => h.vmId).sort();



const snapOldOf = (body) => body?.totals?.signals?.snapOld;
const extWrite = (text) => { fs.writeFileSync(`${FILE}.ext`, text); real.renameSync(`${FILE}.ext`, FILE); };
const EMPTY = JSON.stringify({ holds: [] }, null, 2);
const settle = (ms) => new Promise((r) => { setTimeout(r, ms); });

for (const racy of [0, null]) {
  const tag = racy === 0 ? '서명만' : '막 바뀐 파일 창 기본(2초 지난 파일)';
  test(`S1 고침(${tag}): VM 신호 열쇠의 보류 세대는 판정 Map 과 같은 읽기 — 판정 설정을 받은 직후 밖에서 파일이 바뀌어도 새 세대 칸에 옛 판정이 들어가지 않는다`, async () => {
    clear(); _setHoldsRacyMsForTest(racy ?? undefined);
    try {
      holdA();
      if (racy == null) await settle(2_100);                                  // 막 바뀐 파일 창을 지나 서명을 믿는 상태로
      holdsGeneration(); loadVmHygieneSettings();
      const u = '/api/vms/by-vcenter';
      const b0 = await send('fadm', 'GET', u);
      assert.equal(b0.status, 200);
      assert.equal(snapOldOf(b0.body), 1, '처음: a 보류 — 오래된 스냅샷은 b 하나');
      // 판정 설정을 받을 때의 세대 확인(stat) 직후, 열쇠 세대를 묻기 전에 밖에서 보류를 모두 지운다(반증 S1 주입 그대로)
      afterStat = () => extWrite(EMPTY);
      const b1 = await send('fadm', 'GET', u);
      assert.equal(afterStat, null, '주입이 실제로 일어났다');
      assert.deepEqual(fileIds(), []);
      assert.equal(snapOldOf(b1.body), 1, '주입이 일어난 요청 자체는 그 앞 판(같은 판의 Map · 열쇠 — 처리 중에 바뀐 것)');
      const b2 = await send('fadm', 'GET', u);                                // 같은 스냅샷 세대 — 고치기 전에는 여기서 옛 판정이 캐시로 나갔다
      assert.equal(snapOldOf(b2.body), 2, '다음 요청은 새 판(보류 없음 — a · b 둘 다 오래된 스냅샷)');
      assert.deepEqual(mapIds(), []);
      assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), [], '스냅샷 화면과 같은 판');
      assert.equal(snapOldOf((await send('fadm', 'GET', u)).body), 2);
    } finally { afterStat = null; _setHoldsRacyMsForTest(); clear(); }
  });
}

test('S1 구조: 보류가 바뀌면 판정 설정은 새 객체 — 이미 돌려준 객체의 (Map, 세대)는 그대로 · 판정 개정은 그 객체의 세대', () => {
  clear(); _setHoldsRacyMsForTest(0);
  try {
    holdA();
    const s1 = loadVmHygieneSettings();
    const m1 = s1.holds; const g1 = s1.holdsGen;
    assert.equal(g1, holdsGeneration());
    assert.equal(Object.keys(s1).includes('holdsGen'), false, 'holdsGen 은 열거되지 않는다(저장 · 응답 · rev 에 섞이지 않는다)');
    assert.equal(loadVmHygieneSettings(), s1, '보류가 그대로면 같은 객체');
    const r1 = vmHygieneJudgeRev(s1);
    assert.equal(r1, `${s1.rev}.h${g1}`);
    extWrite(EMPTY);
    const s2 = loadVmHygieneSettings();
    assert.notEqual(s2, s1, '보류가 바뀌면 새 객체');
    assert.deepEqual({ ...s2 }, { ...s1 }, '설정 값은 같다');
    assert.equal(s1.holds, m1, '옛 객체의 Map 은 그대로(처리 중인 계산이 도중에 다른 판을 보지 않는다)');
    assert.equal(s1.holdsGen, g1);
    assert.equal(s1.holds.size, 1); assert.equal(s2.holds.size, 0);
    assert.ok(s2.holdsGen > g1);
    assert.equal(vmHygieneJudgeRev(s1), r1, '옛 객체의 판정 개정은 옛 판 — Map 과 짝');
    assert.equal(vmHygieneJudgeRev(s2), `${s2.rev}.h${s2.holdsGen}`);
    assert.equal(vmHygieneJudgeRev(), vmHygieneJudgeRev(s2), '인자 없으면 지금 설정');
    // 세대가 없는 객체(손으로 만든 객체)는 지금 세대
    assert.equal(vmHygieneJudgeRev({ rev: 'x' }), `x.h${holdsGeneration()}`);
    assert.equal(vmHygieneJudgeRev(null), `-.h${holdsGeneration()}`);
  } finally { _setHoldsRacyMsForTest(); clear(); }
});

test('S2 반증 유지: VM 구성 점검(vmHygiene.js)은 열쇠를 먼저 만들고 계산 안에서 판정 설정을 다시 받는다 — 같은 주입에도 옛 판이 새 열쇠 칸에 남지 않는다', async () => {
  clear(); _setHoldsRacyMsForTest(0);
  try {
    holdA(); holdsGeneration(); loadVmHygieneSettings();
    const u = '/api/tools/vm-hygiene';
    const heldCount = (b) => b?.held ?? b?.coverage?.held ?? JSON.stringify(b).match(/"held":(\d+)/)?.[1];
    const b0 = await send('fadm', 'GET', u);
    assert.equal(b0.status, 200);
    const h0 = String(heldCount(b0.body));
    afterStat = () => extWrite(EMPTY);
    const b1 = await send('fadm', 'GET', u);
    assert.equal(afterStat, null);
    const b2 = await send('fadm', 'GET', u);
    assert.notEqual(h0, String(heldCount(b2.body)), '다음 요청은 새 판(옛 판이 새 열쇠 칸에 남지 않음)');
    // r3770r 고침 뒤: 주입이 일어난 요청은 그 앞 판의 (Map, 세대) 짝으로 열쇠를 만들어 앞 판 칸을 받는다(반증 당시에는 세대를 따로 물어 새 판이었다 — 둘 다 옳은 판)
    assert.equal(String(heldCount(b1.body)), h0);
  } finally { afterStat = null; _setHoldsRacyMsForTest(); clear(); }
});

test('C1 고침: 파일 시각이 서버 시계보다 앞서 막 바뀐 파일 창이 꺼진 채 같은 서명으로 재쓰기 — 서명은 못 봐도 다시 읽기 간격(단조 시계)이 지나면 맞는다', async () => {
  clear();
  let mono = 1_000_000;
  _setHoldsClockForTest(() => mono);
  try {
    holdA();
    const text = real.readFileSync(FILE, 'utf8');
    const st0 = real.statSync(FILE);
    const ahead = Date.now() + 5_000;                                         // 파일 시각(ctime · mtime)이 5초 앞섬
    fakeStat = () => ({ ...st0, mtimeMs: ahead, ctimeMs: ahead, size: st0.size, ino: st0.ino });
    loadHolds(); holdsGeneration(); loadVmHygieneSettings();                  // 서명을 믿는다(age < 0)
    const b = JSON.stringify(JSON.parse(swapVm(text, 'vc-1:a', 'vc-1:b', 'erp-app-02')), null, 2);
    assert.equal(Buffer.byteLength(b), Buffer.byteLength(text));
    fs.writeFileSync(FILE, b);                                                // 같은 눈금 안 같은 크기 재쓰기(서명은 fakeStat 로 같게)
    const g = holdsGeneration();
    assert.deepEqual(mapIds(), ['vc-1:a'], '간격 안 — 서명이 같아 아직 옛 판(이 조건의 상한이 간격이다)');
    mono += HOLDS_RECHECK_MS - 1;
    assert.equal(holdsGeneration(), g, '간격 1ms 전 — 아직 다시 읽지 않는다');
    mono += 1;
    assert.ok(holdsGeneration() > g, '간격이 지나면 내용을 읽어 세대가 오른다');
    assert.deepEqual(mapIds(), ['vc-1:b'], '판정 Map 도 새 판');
    store.snapshot = snapOf();
    assert.deepEqual(heldIn((await send('fadm', 'GET', '/api/tools/snapshots')).body), ['vc-1:b'], '스냅샷 화면도 새 판');
    const h = await send('fadm', 'GET', URL_SET);
    assert.deepEqual(h.body.holds.map((x) => x.vmId), ['vc-1:b'], '보류 목록과 같은 판');
  } finally { fakeStat = null; _setHoldsClockForTest(); clear(); }
});

test('C1 비용: 다시 읽기는 간격마다 한 번 — 간격 안에서는 stat 하나 · 읽기 0, 간격이 지나면 읽기 1 뒤 다시 stat 만 · 내용이 같으면 세대 그대로', () => {
  clear(); _setHoldsRacyMsForTest(0);
  let mono = 5_000_000;
  _setHoldsClockForTest(() => mono);
  try {
    holdA();
    loadHolds();
    const g = holdsGeneration();
    zero(); holdsGeneration(); assert.deepEqual({ ...cnt }, { stat: 1, read: 0 });
    mono += HOLDS_RECHECK_MS - 1;
    zero(); for (let i = 0; i < 100; i++) holdsGeneration();
    assert.deepEqual({ ...cnt }, { stat: 100, read: 0 }, '간격 안 100번 — 읽지 않는다');
    mono += 1;
    zero(); holdsGeneration(); assert.deepEqual({ ...cnt }, { stat: 1, read: 1 }, '간격이 지나면 한 번 읽는다(읽기 전 서명 stat 하나)');
    assert.equal(holdsGeneration(), g, '내용이 같으면 세대 그대로');
    zero(); for (let i = 0; i < 100; i++) holdsGeneration();
    assert.deepEqual({ ...cnt }, { stat: 100, read: 0 }, '읽은 뒤 다시 간격 안');
    // 판정 설정 캐시 맞음도 같다(세대 그대로 — Map 을 다시 붙이지 않는다)
    const s = loadVmHygieneSettings();
    mono += HOLDS_RECHECK_MS;
    zero(); assert.equal(loadVmHygieneSettings(), s, '같은 내용 — 같은 객체'); assert.deepEqual({ ...cnt }, { stat: 1, read: 1 });
    // 못 읽는 동안은 간격과 무관하게 리더 간격(디스크를 보지 않는다 — r3770q E1)
  } finally { _setHoldsClockForTest(); _setHoldsRacyMsForTest(); clear(); }
});

test('C1 단조 시계: 기본 시계는 performance.now — 벽시계(Date.now)를 한 시간 앞으로 돌려도 다시 읽지 않고, performance.now 가 간격을 지나면 다시 읽는다(소수 자리 시각에서도 정확히 간격에)', () => {
  clear(); _setHoldsRacyMsForTest(0); _setHoldsClockForTest();
  const realPerf = performance.now; const realDate = Date.now;
  // 재반증 r3770s F1: 이 시각은 (p + 30000) - p === 29999.999999999985 — 빼기로 견주면 간격을 지나도 다시 읽지 않았다(실제 performance.now 값이면 10~20% 간헐 실패)
  let p = 110800.70299081535; let d = realDate();
  assert.ok((p + HOLDS_RECHECK_MS) - p < HOLDS_RECHECK_MS, '시험 전제: 빼기로는 간격 아래로 떨어지는 시각');
  performance.now = () => p; Date.now = () => d;
  try {
    holdA();
    loadHolds();
    zero(); holdsGeneration(); assert.deepEqual({ ...cnt }, { stat: 1, read: 0 });
    d += 3_600_000;
    zero(); holdsGeneration(); assert.deepEqual({ ...cnt }, { stat: 1, read: 0 }, '벽시계만 가면 다시 읽지 않는다(간격은 단조 시계)');
    p += HOLDS_RECHECK_MS;
    zero(); holdsGeneration(); assert.deepEqual({ ...cnt }, { stat: 1, read: 1 }, 'performance.now 가 간격을 지나면 한 번 읽는다');
    zero(); holdsGeneration(); assert.deepEqual({ ...cnt }, { stat: 1, read: 0 });
  } finally { performance.now = realPerf; Date.now = realDate; _setHoldsRacyMsForTest(); clear(); }
});

/** 판정 개정을 열쇠에 넣은 응답 캐시(이름 → 경로) — 재반증 r3770s G1 의 목록 그대로. */
const JUDGED = {
  'tools-snapshots': '/api/tools/snapshots',
  'vm-hygiene': '/api/tools/vm-hygiene',
  'inv:vms-sig': '/api/vms?signals=1',
  'inv:vms-byvc': '/api/vms/by-vcenter',
  'inv:vms-insight': '/api/vms/insight',
  'platform:summary': '/api/platform/summary',
  'publicapi-snapshots': '/api/v1/compliance/snapshots',
};
let _apiKey = null;
const getJ = (u) => (u.startsWith('/api/v1/')
  ? send(null, 'GET', u, undefined, { 'x-api-key': (_apiKey ??= issueApiKey({ name: 'r3770s', groups: [...GROUP_KEYS] }).plaintext) })
  : send('fadm', 'GET', u));

test('G1 고침(재반증 r3770s): 판정 개정은 응답 캐시 열쇠의 세대 조각 — 같은 스냅샷 세대에서 보류를 10번 써도 이름마다 지금 판 한 칸만 남는다(예전 11칸)', async () => {
  clear(); _setHoldsRacyMsForTest(0); snapCacheClear();
  try {
    store.snapshot = snapOf();                                                 // 이 시험 동안 스냅샷 세대는 하나
    const hitAll = async () => { for (const u of Object.values(JUDGED)) { const r = await getJ(u); assert.equal(r.status, 200, `${u} ${JSON.stringify(r.body)?.slice(0, 200)}`); } };
    await hitAll();
    for (let i = 0; i < 10; i++) {
      assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', vmName: 'erp-app-02', days: i % 2 ? 0 : 30, reason: '이관' }, 'kim', NOW - DAY).ok, true);
      await hitAll();                                                         // 화면이 쓰기 뒤 다시 받는 것처럼
    }
    for (const n of Object.keys(JUDGED)) assert.deepEqual(_snapCacheStats(n), { entries: 1, generations: 1 }, `${n}: 옛 판 응답이 남았다`);
    // 기준 설정 저장도 같다(판정 개정의 설정 rev 조각)
    saveVmHygieneSettings({ snapAgeDays: 30 }, 'kim'); await hitAll();
    for (const n of Object.keys(JUDGED)) assert.deepEqual(_snapCacheStats(n), { entries: 1, generations: 1 }, `${n}: 설정 저장 뒤 옛 판 응답이 남았다`);
    // 보류가 그대로면 캐시는 맞는다(세대 조각이 같다 — 다시 계산하지 않는다)
    const before = await getJ(JUDGED['tools-snapshots']);
    assert.deepEqual(_snapCacheStats('tools-snapshots'), { entries: 1, generations: 1 });
    assert.deepEqual((await getJ(JUDGED['tools-snapshots'])).body, before.body);
  } finally { _setHoldsRacyMsForTest(); try { saveVmHygieneSettings({ snapAgeDays: 7 }, 'kim'); } catch { /* */ } clear(); }
});

test('VM 목록(/api/vms) 캐시 이름을 나눔(재반증 r3770t E1): 신호 요청은 inv:vms-sig(판정 개정 조각) · 신호 없는 요청은 inv:vms(조각 없음) — 번갈아 받아도 서로 지우지 않고, 보류를 써도 신호 없는 칸은 그대로(보류 파일 stat · 읽기 0)', async () => {
  clear(); _setHoldsRacyMsForTest(0); snapCacheClear();
  try {
    store.snapshot = snapOf();
    let plain0 = null;
    for (let i = 0; i < 3; i++) {
      const a = await send('fadm', 'GET', '/api/vms');
      assert.equal(a.status, 200); assert.ok(a.etag); plain0 ??= a.etag; assert.equal(a.etag, plain0, '신호 없는 칸은 번갈아 받아도 같은 열쇠');
      assert.equal((await send('fadm', 'GET', '/api/vms?signals=1')).status, 200);
    }
    assert.deepEqual(_snapCacheStats('inv:vms'), { entries: 1, generations: 1 }, '신호 없는 칸 하나');
    assert.deepEqual(_snapCacheStats('inv:vms-sig'), { entries: 1, generations: 1 }, '신호 칸 하나 — 두 꼴이 서로를 축출하지 않는다');
    const sig0 = (await send('fadm', 'GET', '/api/vms?signals=1')).etag;
    holdA();
    zero();
    const plain1 = await send('fadm', 'GET', '/api/vms');
    assert.deepEqual({ ...cnt }, { stat: 0, read: 0 }, '신호 없는 요청은 보류 파일을 보지 않는다(예전에는 요청마다 stat · 막 바뀐 창 안 읽기)');
    assert.equal(plain1.etag, plain0, '보류를 써도 신호 없는 칸은 같은 열쇠 — 다시 계산하지 않는다(판정과 무관)');
    const sig1 = await send('fadm', 'GET', '/api/vms?signals=1');
    assert.notEqual(sig1.etag, sig0, '신호 칸은 새 판정 개정');
    assert.deepEqual(_snapCacheStats('inv:vms'), { entries: 1, generations: 1 });
    assert.deepEqual(_snapCacheStats('inv:vms-sig'), { entries: 1, generations: 1 }, '옛 판 신호 칸은 세대 축출');
  } finally { _setHoldsRacyMsForTest(); clear(); snapCacheClear(); }
});

test('스냅샷 작성자 목록(/api/tools/snapshots/creators — 재반증 r3770t R1): 설정 개정은 세대 조각 — 같은 스냅샷 세대에서 설정을 5번 저장해도 지금 판 한 칸(예전 6칸) · 보류 쓰기는 열쇠와 무관', async () => {
  clear(); _setHoldsRacyMsForTest(0); snapCacheClear();
  const U = '/api/tools/snapshots/creators';
  try {
    store.snapshot = snapOf();
    const r0 = await send('fadm', 'GET', U);
    assert.equal(r0.status, 200, JSON.stringify(r0.body)?.slice(0, 200));
    for (let i = 0; i < 5; i++) { saveVmHygieneSettings({ snapAgeDays: 10 + i }, 'kim'); assert.equal((await send('fadm', 'GET', U)).status, 200); }
    assert.deepEqual(_snapCacheStats('tools-snapshots-creators'), { entries: 1, generations: 1 }, '설정 저장마다 옛 칸이 남았다');
    const e0 = (await send('fadm', 'GET', U)).etag;
    for (let i = 0; i < 3; i++) { holdA(); assert.equal((await send('fadm', 'GET', U)).etag, e0, '보류를 써도 같은 열쇠(보류 세대를 넣지 않는다)'); }
    saveVmHygieneSettings({ creatorExclude: ['svc-backup'] }, 'kim');
    const r1 = await send('fadm', 'GET', U);
    assert.notEqual(r1.etag, e0, '제외 목록을 바꾸면 곧바로 새 칸');
    assert.equal(r1.body.excludeCount, 1);
    assert.deepEqual(_snapCacheStats('tools-snapshots-creators'), { entries: 1, generations: 1 });
  } finally { _setHoldsRacyMsForTest(); try { saveVmHygieneSettings({ snapAgeDays: 7, creatorExclude: [] }, 'kim'); } catch { /* */ } clear(); snapCacheClear(); }
});

test('VM 분석(/api/vms/insight) · 플랫폼 요약(/api/platform/summary — 재반증 r3770t R2): 보류를 걸면 곧바로 새 판정 · 풀면 처음 판정(열쇠에서 판정 개정을 통째로 빼도 예전 시험은 잡지 못했다)', async () => {
  clear(); _setHoldsRacyMsForTest(0); snapCacheClear();
  const U = ['/api/vms/insight', '/api/platform/summary'];
  const bodies = async () => Promise.all(U.map(async (u) => { const r = await send('fadm', 'GET', u); assert.equal(r.status, 200, u); const { generatedAt: _g, ...b } = r.body; return JSON.stringify(b); }));
  try {
    store.snapshot = snapOf();
    const before = await bodies();                                           // erp-app-02 는 스냅샷 10일(기준 7일) — ‘오래된 스냅샷’
    holdA();                                                                 // 같은 스냅샷 세대 · TTL 30초 안
    const held = await bodies();
    assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', days: 0 }, 'kim').ok, true);
    const released = await bodies();
    for (let i = 0; i < U.length; i++) {
      assert.notEqual(held[i], before[i], `${U[i]}: 보류를 건 뒤 곧바로 새 판정`);
      assert.equal(released[i], before[i], `${U[i]}: 풀면 처음 판정`);
    }
  } finally { _setHoldsRacyMsForTest(); clear(); snapCacheClear(); }
});

/**
 * extraKey: 뒤의 식 한 개(최상위 쉼표 · 닫는 중괄호까지) — 템플릿 안 ${ … } · 안쪽 템플릿 · 괄호를 짝 맞춰 건넌다.
 *   재반증 r3770u K2: 정규식 /extraKey:\s*`[^`]*`/ 는 안쪽 백틱에서 멈춰 extraKey 안 삼항 템플릿(835a7ebd inventory.js 꼴)의 sig.rev 를 못 봤다.
 */
function exprsAfter(src, label) {
  const out = [];
  for (let at = src.indexOf(label); at >= 0; at = src.indexOf(label, at + 1)) {
    const st = []; let i = at + label.length;
    for (; i < src.length; i++) {
      const c = src[i]; const top = st[st.length - 1];
      if (top === '`') {
        if (c === '\\') { i += 1; continue; }
        if (c === '`') st.pop(); else if (c === '$' && src[i + 1] === '{') { st.push('${'); i += 1; }
        continue;
      }
      if (top === "'" || top === '"') { if (c === '\\') i += 1; else if (c === top) st.pop(); continue; }
      if (c === '`' || c === "'" || c === '"' || c === '(' || c === '[' || c === '{') { st.push(c); continue; }
      if (c === ')' || c === ']') { st.pop(); continue; }
      if (c === '}') { if (!st.length) break; st.pop(); continue; }
      if (c === ',' && !st.length) break;
    }
    out.push(src.slice(at + label.length, i).trim());
  }
  return out;
}

test('소스 계약(재반증 r3770s G1 · r3770t R1 · r3770u K2): 판정 개정 · 설정 개정 · 보류 세대는 응답 캐시 열쇠의 끝 조각(extraKey)에 두지 않는다 — 세대 조각(genKey · 공개 API 첫 조각)에만', () => {
  const JUDGE = /vmHygieneJudgeRev|vmHygieneSettingsRev|loadVmHygieneSettings|holdsGeneration|sig\.rev|jrev/;
  // 자기 점검: 안쪽 템플릿 · 삼항 · 괄호를 건너 식 끝까지 읽는다(835a7ebd inventory.js 의 extraKey 꼴 — 예전 정규식은 여기서 sig.rev 를 놓쳤다)
  const probe = "memoJson(a, b, 'x', f, { extraKey: `${scopeKey(req.user, store.get())}|${useSig ? `h${sig.rev}` : ''}|mac${isAdminReq(req) ? 'a' : 'h'}`, ttlMs: 30_000 }); g({ extraKey: scopeKey(u, s) });";
  const pk = exprsAfter(probe, 'extraKey:');
  assert.equal(pk.length, 2);
  assert.match(pk[0], /sig\.rev/, '안쪽 템플릿의 sig.rev 를 본다');
  assert.match(pk[0], /\|mac\$\{isAdminReq\(req\) \? 'a' : 'h'\}`$/, '식 끝(바깥 백틱)까지');
  assert.equal(pk[1], 'scopeKey(u, s)', '템플릿이 아닌 식도');
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '../src');
  const read = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  for (const f of ['routes/api/inventory.js', 'routes/api/vcTools.js', 'routes/api/vmHygiene.js']) {
    const keys = exprsAfter(read(f), 'extraKey:');
    assert.ok(keys.length > 0, f);
    for (const k of keys) assert.doesNotMatch(k, JUDGE, `${f}: ${k}`);
  }
  const pub = read('routes/publicApiRows.js');
  assert.match(pub, /const key = `\$\{snap\?\.generatedAt \?\? ''\}\.j\$\{vmHygieneJudgeRev\(\)\}\|/, '공개 API 는 첫 조각');
});

/** 응답이 판정(보류 · 설정)을 썼는가 — 그 흔적(신호 개수 · 신호 선택 · 항목별 신호). */
const usesJudge = (b) => !!b && (b.signalCounts !== undefined || b.signal !== undefined || (b.items || []).some((v) => v && v.signals !== undefined));
const vmsStats = () => ({ plain: _snapCacheStats('inv:vms'), sig: _snapCacheStats('inv:vms-sig') });

test('VM 목록 이름 가름(재반증 r3770u U1): 신호 없는 꼴은 모두 inv:vms(보류 파일 stat · 읽기 0 · 판정을 바꿔도 본문 = 새로 계산한 본문) · 신호 꼴은 모두 inv:vms-sig · 형식 오류는 캐시 앞 400', async () => {
  clear(); _setHoldsRacyMsForTest(0); snapCacheClear();
  const PLAIN = [
    '/api/vms', '/api/vms?signal=', '/api/vms?signals=0', '/api/vms?signals=false', '/api/vms?signals=', '/api/vms?signals=TRUE', '/api/vms?signals=yes',
    '/api/vms?signals=1&signals=0', '/api/vms?dist=1', '/api/vms?paged=1&limit=1', '/api/vms?sortBy=cpuUsagePct&order=desc&limit=200', '/api/vms?vcenterId=vc-1&q=erp',
    '/api/vms?power=on', '/api/vms?signal=&dist=1&paged=1&limit=1',
  ];
  const SIG = [
    '/api/vms?signals=1', '/api/vms?signals=true', '/api/vms?signal=snapOld', '/api/vms?signal=&signals=1', '/api/vms?signals=0&signals=1',
    '/api/vms?paged=1&limit=1&signal=snapOld', '/api/vms?signal=snapOld&signals=0', '/api/vms?signal=overload&dist=1',
  ];
  const BAD = ['/api/vms?signal=bogus', '/api/vms?signal=snapOld&signal=overload', '/api/vms?signal[x]=1', '/api/vms?signal=SNAPOLD'];
  try {
    store.snapshot = snapOf();
    const plain = new Map();
    for (const u of [...PLAIN, ...SIG]) {
      const s0 = vmsStats(); zero();
      const r = await send('fadm', 'GET', u);
      const io = { ...cnt }; const s1 = vmsStats();
      assert.equal(r.status, 200, `${u} ${r.text.slice(0, 200)}`);
      const toPlain = s1.plain.entries - s0.plain.entries; const toSig = s1.sig.entries - s0.sig.entries;
      assert.equal(toPlain + toSig, 1, `${u}: 한 이름에 한 칸`);
      assert.equal(toSig === 1, usesJudge(r.body), `${u}: 이름(${toSig ? 'sig' : 'plain'}) ↔ 계산이 판정을 썼는가`);
      assert.equal(toPlain === 1, PLAIN.includes(u), `${u}: 신호 없는 꼴 목록과 이름이 맞는다`);
      if (toPlain) { assert.deepEqual(io, { stat: 0, read: 0 }, `${u}: 신호 없는 꼴은 보류 파일을 보지 않는다`); plain.set(u, r); }
      else assert.ok(io.stat + io.read >= 1, `${u}: 대조 — 신호 꼴은 보류 세대를 본다(계수기가 살아 있다)`);
    }
    for (const u of BAD) {
      const s0 = vmsStats();
      const r = await send('fadm', 'GET', u);
      assert.equal(r.status, 400, `${u} ${r.text.slice(0, 120)}`);
      assert.deepEqual(vmsStats(), s0, `${u}: 캐시 앞 400`);
    }
    const sigBefore = (await send('fadm', 'GET', '/api/vms?signals=1')).body;
    holdA(); saveVmHygieneSettings({ snapAgeDays: 30, creatorExclude: ['svc-x'] }, 'kim');
    const sigAfter = (await send('fadm', 'GET', '/api/vms?signals=1')).body;
    assert.notDeepEqual(sigAfter.signalCounts, sigBefore.signalCounts, '대조 — 판정은 실제로 바뀌었다');
    const sBefore = vmsStats();
    for (const u of PLAIN) {
      zero();
      const r = await send('fadm', 'GET', u);
      assert.deepEqual({ ...cnt }, { stat: 0, read: 0 }, u);
      assert.equal(r.etag, plain.get(u).etag, `${u}: 같은 열쇠`);
      assert.equal(r.text, plain.get(u).text, `${u}: 같은 본문`);
    }
    assert.deepEqual(vmsStats().plain, sBefore.plain, '신호 없는 칸은 그대로(다시 계산 없음)');
    snapCacheClear('inv:vms');
    for (const u of PLAIN) assert.equal((await send('fadm', 'GET', u)).text, plain.get(u).text, `${u}: 판정을 바꾼 뒤 새로 계산한 본문 = 캐시 본문(판정과 무관)`);
  } finally { _setHoldsRacyMsForTest(); try { saveVmHygieneSettings({ snapAgeDays: 7, creatorExclude: [] }, 'kim'); } catch { /* */ } clear(); snapCacheClear(); }
});

test('공개 API 스냅샷 행(/api/v1/compliance/snapshots): 보류를 걸고 풀거나 기준 설정을 바꾸면 곧바로 새 판정 — 예전에는 20초 메모가 옛 판정을 냈다', async () => {
  clear(); _setHoldsRacyMsForTest(0);
  const key = issueApiKey({ name: 'r3770r', groups: [...GROUP_KEYS] }).plaintext;
  const rows = async () => {
    const r = await send(null, 'GET', '/api/v1/compliance/snapshots', undefined, { 'x-api-key': key });
    assert.equal(r.status, 200, JSON.stringify(r.body)?.slice(0, 300));
    return r.body;
  };
  const skipOf = (b, id) => (b.data || b.items || b.rows || []).find((x) => x.vmId === id)?.skip ?? null;
  const overOf = (b, id) => (b.data || b.items || b.rows || []).find((x) => x.vmId === id)?.overAge ?? null;
  try {
    const b0 = await rows();
    assert.equal(skipOf(b0, 'vc-1:a'), null); assert.equal(overOf(b0, 'vc-1:a'), true, '10일 > 기준 7일');
    holdA();
    const b1 = await rows();                                                  // 같은 스냅샷 세대 — 메모 열쇠에 판정 개정이 없으면 b0 이 나간다
    assert.equal(skipOf(b1, 'vc-1:a'), 'hold', '보류를 걸면 곧바로 판정에서 빠진다');
    assert.equal(setHold({ vcenterId: 'vc-1', vmId: 'vc-1:a', days: 0 }, 'kim').ok, true);
    assert.equal(skipOf(await rows(), 'vc-1:a'), null, '풀면 곧바로 돌아온다');
    extWrite(JSON.stringify({ holds: [{ vcenterId: 'vc-1', vmId: 'vc-1:b', vmName: 'erp-db-01', until: Date.now() + DAY, reason: '밖에서', by: 'kim', at: Date.now() }] }));
    assert.equal(skipOf(await rows(), 'vc-1:b'), 'hold', '밖에서 고친 파일도 곧바로');
    saveVmHygieneSettings({ snapAgeDays: 30 }, 'kim');
    const b4 = await rows();
    assert.equal(overOf(b4, 'vc-1:a'), false, '기준 설정(30일)도 곧바로 — 예전에는 20초 뒤');
    assert.equal(b4.meta?.thresholds?.snapAgeDays ?? b4.thresholds?.snapAgeDays, 30);
  } finally { _setHoldsRacyMsForTest(); try { saveVmHygieneSettings({ snapAgeDays: 7 }, 'kim'); } catch { /* */ } clear(); }
});

test('내부 스냅샷 목록(/api/tools/snapshots)도 판정 개정 열쇠 — 기준 설정을 바꾸면 곧바로(예전 열쇠는 보류 세대만이라 20초 뒤)', async () => {
  clear();
  const ageOver = (b, id) => (b?.items || []).find((x) => x.id === id)?.sig?.age ?? null;
  try {
    const b0 = await send('fadm', 'GET', '/api/tools/snapshots');
    assert.equal(ageOver(b0.body, 'vc-1:a'), true);
    saveVmHygieneSettings({ snapAgeDays: 30 }, 'kim');
    const b1 = await send('fadm', 'GET', '/api/tools/snapshots');
    assert.equal(ageOver(b1.body, 'vc-1:a'), false, '같은 스냅샷 세대에서도 새 기준');
  } finally { try { saveVmHygieneSettings({ snapAgeDays: 7 }, 'kim'); } catch { /* */ } clear(); }
});
