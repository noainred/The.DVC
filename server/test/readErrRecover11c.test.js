import './_isolateConfig.js';
/**
 * readErrRecover11c.test.js — 보안 잔여 11-27 화면 반증 11c회차: '읽기 오류에서 회복해도 옛 판' 부류 중 전수 표(revRecoverySweep11b)의 정규식이 못 본 것.
 *
 * 읽기 오류는 fs.readFileSync 를 그 파일에 대해 EACCES 로 던지게 바꿔 흉내 낸다 — **파일 mtime · size 가 그대로인 회복**(권한 · 소유자 복구, 일시 EIO · EMFILE)이다.
 *   앞 회차 시험은 파일 자리에 폴더를 두는 방식(EISDIR)이라 회복 때 stat 이 바뀌어, stat 토큰을 쓰는 캐시의 결함(S11c-1)이 보이지 않았다.
 *
 *  S11c-1 스캔 데이터센터 판정 memo(ipam/scanDatacenterSource) — 스캔 설정을 못 읽은 동안 만든 판정이 회복 뒤에도 남았다(토큰 = 파일 stat) → 토큰에 읽기 오류 비트 · 입력 오류로 싣는다.
 *  S11c-2 서비스 맵 · 물리서버 폴더 저장소 — 첫 적재의 읽기 오류가 손상처럼 굳었다(다시 읽는 조건 = mtime 변경뿐) · 화면이 권한 초기화가 읽히는 원본을 .corrupt 로 치웠다
 *         → 읽기 오류는 30초마다 다시 읽고 · 회복하면 세대 꼬리(r<n>)가 바뀌고 · 초기화는 409(라우트) · 거절(저장소). 물리서버 폴더 초기화는 옮기지 못한 파일을 손상 상태로 둔다.
 *  N11c-1 서비스 감시 storeRevision — 적재하지 않아 폴러가 회복을 보지 못했다 → 적재를 먼저 한다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
process.env.SVCMON_WORKERS = '0';

const { config } = await import('../src/config.js');
const CF = (n) => path.join(config.configDir, n);
const JFR = await import('../src/util/jsonFileRead.js');
let clock = Date.now();
JFR._setJsonFileLoadClockForTest(() => clock);
const origRead = fs.readFileSync;
const origRename = fs.renameSync;
const failSet = new Set();
const renameFail = new Set();
fs.readFileSync = function (f, ...a) {
  if (typeof f === 'string' && failSet.has(path.resolve(f))) throw Object.assign(new Error(`EACCES: permission denied, open '${f}'`), { code: 'EACCES' });
  return origRead.call(this, f, ...a);
};
fs.renameSync = function (a, b) {
  if (typeof a === 'string' && renameFail.has(path.resolve(a))) throw Object.assign(new Error(`EBUSY: resource busy or locked, rename '${a}'`), { code: 'EBUSY' });
  return origRename.call(this, a, b);
};
after(() => { fs.readFileSync = origRead; fs.renameSync = origRename; JFR._setJsonFileLoadClockForTest(null); });
const fail = (n) => failSet.add(path.resolve(CF(n)));
const heal = (n) => failSet.delete(path.resolve(CF(n)));
const statTok = (n) => { const st = fs.statSync(CF(n)); return `${st.mtimeMs}:${st.size}`; };
const corruptCopies = (n) => fs.readdirSync(config.configDir).filter((f) => f.startsWith(`${n}.corrupt.`));
const quiet = async (fn) => { const e = console.error; const w = console.warn; console.error = () => {}; console.warn = () => {}; try { return await fn(); } finally { console.error = e; console.warn = w; } };
// 가져오기는 모두 첫 test() 앞에서 끝낸다 — 시험 사이에 최상위 await 가 있으면 루트 after() 가 그 틈에 먼저 돌아
//   fs 흉내를 되돌린다(첫 판이 그래서 첫 시험만 통과했다).
const SM = await import('../src/servicemap/store.js');
const BF = await import('../src/bmfolders/store.js');
const { store } = await import('../src/store.js');
const { registerBmFolders } = await import('../src/routes/api/bmFolders.js');
const { registerSvcInventory } = await import('../src/routes/api/svcInventory.js');
const SDS = await import('../src/ipam/scanDatacenterSource.js');
const ST = await import('../src/svcmon/store.js');
const SUR = await import('../src/util/storeUnreadReason.js');
const CC = await import('../src/portalcheck/commonCatalog.js');

// ───────── S11c-2 서비스 맵 ─────────
test('S11c-2 서비스 맵 — 읽기 오류(파일 온전)는 손상으로 굳지 않는다: 쓰기 · 초기화 거절 · 원본 그대로 → 30초 뒤 다시 읽고 세대 꼬리가 바뀐다(파일 rev 0 이어도)', async () => {
  await quiet(async () => {
    SM._resetForTest();
    const body = JSON.stringify({ rev: 0, corps: {}, globals: [], settings: { tagCategory: 'p11c' } });
    fs.writeFileSync(CF('service-map.json'), body);
    fail('service-map.json');
    const e1 = SM.storeLoadError();
    assert.ok(e1?.map && e1.readError === true, `읽기 오류 표지: ${JSON.stringify(e1)}`);
    const rev1 = SM.storeRev();
    assert.equal(rev1, '0.0', '오류 동안은 빈 저장소의 세대');
    assert.equal(SM.mutateMap(() => ({ result: {} })).status, 503, '쓰기는 막는다(빈 트리로 덮지 않게)');
    const tok = statTok('service-map.json');
    const rr = SM.resetCorrupt();
    assert.equal(rr.readError, true, '초기화 거절 — 읽히는 원본을 치우지 않는다');
    assert.deepEqual(corruptCopies('service-map.json'), [], '보존본으로 옮기지 않았다');
    heal('service-map.json');
    clock += 1_000;
    assert.ok(SM.storeLoadError()?.readError, '다시 읽기 간격(30초) 안에서는 그대로(읽기를 몰아치지 않는다)');
    clock += JFR.READ_RETRY_MS + 1;
    assert.equal(statTok('service-map.json'), tok, '시험 전제: 파일 mtime · size 가 그대로인 회복');
    assert.equal(SM.storeLoadError(), null, '30초 뒤 다시 읽어 회복(예전: mtime 이 바뀔 때까지 오류)');
    assert.notEqual(SM.storeRev(), rev1, `회복하면 세대가 바뀐다 — 캐시 열쇠가 오류 판을 쥐지 않게(${rev1} → ${SM.storeRev()})`);
    assert.equal(SM.getMap().settings.tagCategory, 'p11c', '원본 내용을 읽었다');
    assert.equal(origRead(CF('service-map.json'), 'utf8'), body, '원본은 그대로');
  });
});

// ───────── S11c-2 물리서버 폴더(라우트까지) ─────────
const routes = new Map();
const api = { get: (p, ...h) => routes.set(`GET ${p}`, h.at(-1)), post: (p, ...h) => routes.set(`POST ${p}`, h.at(-1)), put: () => {}, delete: () => {}, patch: () => {} };
registerBmFolders(api);
registerSvcInventory(api);
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
async function call(key, { user = ADMIN, query = {}, body = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; } };
  const h = routes.get(key);
  assert.ok(h, `시험 전제: 라우트 ${key}`);
  await h({ user, query, body, ip: '127.0.0.1', headers: {}, originalUrl: `${key.replace(/^\w+ /, '/api')}?${new URLSearchParams(query)}` }, res);
  return res;
}
let gen = 0;
const withSnap = async (fn) => {
  const prev = store.snapshot;
  try { store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now() + 1000 + (gen += 7), vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'ok' }], hosts: [], vms: [] }; return await fn(); }
  finally { store.snapshot = prev; }
};

test('S11c-2 물리서버 폴더 — 읽기 오류면 503 이지만 초기화를 권하지 않고(canReset false) · 초기화 요청은 409 · 원본 그대로 → 30초 뒤 회복 · 세대 꼬리', async () => {
  await quiet(async () => {
    BF._resetForTest();
    const body = JSON.stringify({ rev: 0, corps: { 'vc-a': { folders: ['DB'] } }, rules: [], settings: { autoRules: false } });
    fs.writeFileSync(CF('bm-folders.json'), body);
    fail('bm-folders.json');
    await withSnap(async () => {
      const g = await call('GET /tools/bm-folders');
      assert.equal(g.statusCode, 503); assert.equal(g.body.error, 'registryUnreadable');
      assert.equal(g.body.canReset, false, '읽기 오류에는 초기화 단추를 열지 않는다(예전: 전체 범위 관리자에게 권함)');
      assert.match(g.body.reason, /원본은 그대로/);
      assert.equal(g.body.readError, true, '화면이 손상 · 초기화 안내 대신 읽기 오류 안내를 고르는 표지(storeUnreadNote)');
      const rev1 = BF.storeRev();
      const r = await call('POST /tools/bm-folders/op', { body: { op: 'store.reset' } });
      assert.equal(r.statusCode, 409); assert.equal(r.body.error, 'readError');
      assert.equal(BF.resetCorrupt().readError, true, '저장소도 거절한다(라우트를 거치지 않는 호출)');
      assert.deepEqual(corruptCopies('bm-folders.json'), [], '보존본으로 옮기지 않았다');
      heal('bm-folders.json'); clock += JFR.READ_RETRY_MS + 1;
      const g2 = await call('GET /tools/bm-folders');
      assert.equal(g2.statusCode, 200, `회복 — 재시작 · touch 없이(${JSON.stringify(g2.body).slice(0, 200)})`);
      assert.notEqual(BF.storeRev(), rev1, '회복하면 세대가 바뀐다');
      assert.deepEqual(BF.peekMain().corps['vc-a'].folders, ['DB'], '원본 내용');
      assert.equal(origRead(CF('bm-folders.json'), 'utf8'), body, '원본은 그대로');
    });
  });
});

test('S11c-2 대조 — 손상(형식 오류)은 예전대로 초기화를 권하고 보존본으로 옮긴다 · 옮기지 못하면 손상 상태 그대로(다음 저장이 원본을 덮지 않는다)', async () => {
  await quiet(async () => {
    BF._resetForTest();
    for (const f of corruptCopies('bm-folders.json')) fs.rmSync(CF(f));
    fs.writeFileSync(CF('bm-folders.json'), '{ broken');
    await withSnap(async () => {
      const g = await call('GET /tools/bm-folders');
      assert.equal(g.statusCode, 503); assert.equal(g.body.canReset, true, '손상은 초기화를 권한다'); assert.equal(g.body.readError, undefined, '손상에는 읽기 오류 표지가 없다');
      renameFail.add(path.resolve(CF('bm-folders.json')));
      const d = BF.resetCorrupt();   // 라우트를 거치지 않는 호출 — ok 로 성패를 보는 호출자(변이 M08: ok 를 flush 결과만으로 내면 '성공')
      assert.equal(d.ok, false, '옮기지 못한 파일이 있으면 ok 가 아니다'); assert.deepEqual(d.notMoved, ['bm-folders.json']);
      assert.ok(BF.storeLoadError()?.main, '저장소 호출도 손상 상태를 그대로 둔다');
      const r = await call('POST /tools/bm-folders/op', { body: { op: 'store.reset' } });
      renameFail.clear();
      assert.equal(r.statusCode, 500); assert.equal(r.body.error, 'preserveFailed');
      assert.ok(BF.storeLoadError()?.main, '옮기지 못한 파일은 손상 상태 그대로(예전: 오류를 지워 다음 저장이 원본을 빈 저장소로 덮었다)');
      BF.flushStore();
      assert.equal(origRead(CF('bm-folders.json'), 'utf8'), '{ broken', '원본을 덮지 않았다');
      const r2 = await call('POST /tools/bm-folders/op', { body: { op: 'store.reset' } });
      assert.equal(r2.statusCode, 200); assert.equal(corruptCopies('bm-folders.json').length, 1, '옮길 수 있으면 보존본으로');
    });
  });
});

test('S11c-2 서비스 인벤토리 라우트 — 읽기 오류면 canReset false · 초기화 409 · 손상이면 예전대로 canReset true', async () => {
  await quiet(async () => {
    SM._resetForTest();
    fs.writeFileSync(CF('service-map.json'), JSON.stringify({ rev: 3, corps: {}, globals: [], settings: { tagCategory: '' } }));
    fail('service-map.json');
    await withSnap(async () => {
      const g = await call('GET /tools/svc-inventory');
      assert.equal(g.statusCode, 503); assert.equal(g.body.canReset, false); assert.match(g.body.reason, /원본은 그대로/); assert.equal(g.body.readError, true);
      const r = await call('POST /tools/svc-inventory/op', { body: { op: 'store.reset' } });
      assert.equal(r.statusCode, 409); assert.equal(r.body.error, 'readError');
      heal('service-map.json');
      SM._resetForTest();
      for (const f of corruptCopies('service-map.json')) fs.rmSync(CF(f));
      fs.writeFileSync(CF('service-map.json'), '{ broken');
      const g2 = await call('GET /tools/svc-inventory');
      assert.equal(g2.statusCode, 503); assert.equal(g2.body.canReset, true, '대조: 손상은 초기화를 권한다'); assert.equal(g2.body.readError, undefined);
    });
    SM._resetForTest();
    fs.rmSync(CF('service-map.json'), { force: true });
    for (const f of corruptCopies('service-map.json')) fs.rmSync(CF(f));
  });
});

// ───────── 화면 반증 11d ─────────
const BACK = 9 * 3600_000;
test('S11d-1 시계 역행 — 서비스 맵 · 물리서버 폴더의 읽기 오류는 벽시계가 뒤로 가도 그 차만큼 굳지 않는다(곧바로 다시 읽는다 · 공용 inRetryWindow)', async () => {
  await quiet(async () => {
    SM._resetForTest(); BF._resetForTest();
    fs.writeFileSync(CF('service-map.json'), JSON.stringify({ rev: 0, corps: {}, globals: [], settings: { tagCategory: 'p11d' } }));
    fs.writeFileSync(CF('bm-folders.json'), JSON.stringify({ rev: 0, corps: { 'vc-a': { folders: ['DB'] } }, rules: [], settings: { autoRules: false } }));
    fail('service-map.json'); fail('bm-folders.json');
    assert.ok(SM.storeLoadError()?.readError, '시험 전제: 서비스 맵 읽기 오류');
    assert.ok(BF.storeLoadError()?.readError, '시험 전제: 물리서버 폴더 읽기 오류');
    heal('service-map.json'); heal('bm-folders.json');
    clock += 1_000;
    assert.ok(SM.storeLoadError()?.readError, '간격 안 — 그대로(전제)');
    clock -= BACK;   // NTP 보정 · RTC 첫 동기화 — 벽시계 9시간 뒤로
    try {
      assert.equal(SM.storeLoadError(), null, '시계가 뒤로 가면 곧바로 다시 읽는다(예전 11c: now - at 가 음수라 9시간 동안 오류 · 쓰기 거절)');
      assert.equal(BF.storeLoadError(), null, '물리서버 폴더도 같다');
      assert.equal(SM.getMap().settings.tagCategory, 'p11d');
    } finally { clock += BACK + JFR.READ_RETRY_MS + 1; }
    SM._resetForTest(); BF._resetForTest();
  });
});

test('S11d-4 섞임 — 한 파일은 읽기 오류 · 다른 파일은 손상이면 표지가 둘을 가르고(mixed · 파일 이름) · 사유가 \'손상이 아니다\' 라고만 말하지 않으며 · 초기화는 읽기 오류가 풀릴 때까지 거절 → 풀리면 손상만 남아 초기화를 권한다', async () => {
  await quiet(async () => {
    // 서비스 인벤토리: 맵 = 읽기 오류(온전) · 고정 = 손상
    SM._resetForTest();
    for (const n of ['service-map.json', 'service-map-pins.json']) for (const f of corruptCopies(n)) fs.rmSync(CF(f));
    fs.writeFileSync(CF('service-map.json'), JSON.stringify({ rev: 0, corps: {}, globals: [], settings: { tagCategory: '' } }));
    fs.writeFileSync(CF('service-map-pins.json'), '{ broken');
    fail('service-map.json');
    const le = SM.storeLoadError();
    assert.equal(le.readError, true); assert.equal(le.mixed, true, `섞임 표지: ${JSON.stringify(le)}`);
    assert.deepEqual(le.readFiles, ['service-map.json']); assert.deepEqual(le.corruptFiles, ['service-map-pins.json']);
    await withSnap(async () => {
      const g = await call('GET /tools/svc-inventory');
      assert.equal(g.statusCode, 503); assert.equal(g.body.mixed, true); assert.equal(g.body.canReset, false, '읽기 오류가 남은 동안은 초기화를 권하지 않는다');
      assert.match(g.body.reason, /service-map\.json/); assert.match(g.body.reason, /service-map-pins\.json/);
      assert.match(g.body.reason, /손상입니다/, '손상 파일을 손상이라고 말한다');
      assert.doesNotMatch(g.body.reason, /손상이 아니라/, '예전: 섞여도 \'손상이 아니라 원본은 그대로\' 하나였다');
      const r = await call('POST /tools/svc-inventory/op', { body: { op: 'store.reset' } });
      assert.equal(r.statusCode, 409); assert.equal(r.body.mixed, true); assert.match(r.body.reason, /손상 파일/);
      heal('service-map.json'); clock += JFR.READ_RETRY_MS + 1;
      const g2 = await call('GET /tools/svc-inventory');
      assert.equal(g2.statusCode, 503); assert.equal(g2.body.mixed, undefined); assert.equal(g2.body.readError, undefined);
      assert.equal(g2.body.canReset, true, '읽기 오류가 풀리면 손상만 남아 초기화를 권한다');
    });
    SM._resetForTest();
    for (const n of ['service-map.json', 'service-map-pins.json']) { fs.rmSync(CF(n), { force: true }); for (const f of corruptCopies(n)) fs.rmSync(CF(f)); }

    // 물리서버 폴더: 본 파일 = 읽기 오류(온전) · 등록 = 손상
    BF._resetForTest();
    for (const n of ['bm-folders.json', 'bm-folders-assign.json']) for (const f of corruptCopies(n)) fs.rmSync(CF(f));
    fs.writeFileSync(CF('bm-folders.json'), JSON.stringify({ rev: 0, corps: { 'vc-a': { folders: ['DB'] } }, rules: [], settings: { autoRules: false } }));
    fs.writeFileSync(CF('bm-folders-assign.json'), '{ broken');
    fail('bm-folders.json');
    const lb = BF.storeLoadError();
    assert.equal(lb.mixed, true); assert.deepEqual(lb.readFiles, ['bm-folders.json']); assert.deepEqual(lb.corruptFiles, ['bm-folders-assign.json']);
    await withSnap(async () => {
      const g = await call('GET /tools/bm-folders');
      assert.equal(g.statusCode, 503); assert.equal(g.body.mixed, true); assert.equal(g.body.readError, true); assert.equal(g.body.canReset, false);
      assert.match(g.body.reason, /bm-folders-assign\.json/); assert.doesNotMatch(g.body.reason, /손상이 아니라/);
      const w = await call('POST /tools/bm-folders/op', { body: { op: 'settings', autoRules: false } });
      assert.equal(w.statusCode, 503); assert.equal(w.body.mixed, true, '쓰기 거절도 같은 판정(11d S11d-6)');
      const r = await call('POST /tools/bm-folders/op', { body: { op: 'store.reset' } });
      assert.equal(r.statusCode, 409); assert.equal(r.body.mixed, true);
      assert.equal(origRead(CF('bm-folders.json'), 'utf8').includes('"DB"'), true, '읽기 오류 원본은 그대로');
    });
    heal('bm-folders.json');
    BF._resetForTest();
    for (const n of ['bm-folders.json', 'bm-folders-assign.json']) { fs.rmSync(CF(n), { force: true }); for (const f of corruptCopies(n)) fs.rmSync(CF(f)); }
  });
});

test('S11d-6 읽기 오류만 — 쓰기 거절 · 찾기 503 도 \'초기화\' 를 권하지 않는다(예전 unreadable() 은 늘 \'백업에서 복원하거나 … 초기화\')', async () => {
  await quiet(async () => {
    BF._resetForTest();
    fs.writeFileSync(CF('bm-folders.json'), JSON.stringify({ rev: 0, corps: { 'vc-a': { folders: ['DB'] } }, rules: [], settings: { autoRules: false } }));
    fail('bm-folders.json');
    await withSnap(async () => {
      for (const [k, o] of [['POST /tools/bm-folders/op', { body: { op: 'settings', autoRules: false } }], ['GET /tools/bm-folders/search', { query: { q: 'x' } }]]) {
        const r = await call(k, o);
        assert.equal(r.statusCode, 503, k); assert.equal(r.body.readError, true, k);
        assert.doesNotMatch(r.body.reason, /초기화/, `${k}: 읽기 오류에 초기화를 권하지 않는다 — ${r.body.reason}`);
        assert.match(r.body.reason, /원본은 그대로/, k);
      }
    });
    heal('bm-folders.json');
    BF._resetForTest();
  });
});

test('S11d-4 사유 판정(util/storeUnreadReason.js) — 손상만이면 null(화면별 손상 문구) · 간격은 상수에서', () => {
  assert.equal(SUR.storeUnreadReason(null, 'x'), null);
  assert.equal(SUR.storeUnreadReason({ map: 'parse' }, 'x'), null, '손상만');
  assert.equal(SUR.storeResetRefusal({ map: 'parse' }), null);
  const sec = `${Math.round(JFR.READ_RETRY_MS / 1000)}초`;
  assert.ok(SUR.storeUnreadReason({ readError: true, readFiles: ['a.json'] }, '저장소').includes(sec));
  const m = SUR.storeUnreadReason({ readError: true, mixed: true, readFiles: ['a.json'], corruptFiles: ['b.json'] }, '저장소');
  assert.match(m, /a\.json은\(는\) 읽지 못했고/); assert.match(m, /b\.json은\(는\) 손상입니다/);
  assert.match(SUR.storeResetRefusal({ readError: true, mixed: true, readFiles: ['a.json'], corruptFiles: ['b.json'] }), /손상 파일\(b\.json\)만 초기화/);
});

// ───────── S11c-1 스캔 데이터센터 판정 memo ─────────
test('S11c-1 스캔 데이터센터 판정 — 스캔 설정을 못 읽은 동안 만든 판정이 회복 뒤 TTL 이 지나면 바뀐다(파일 stat 그대로) · 못 읽음은 입력 오류로 싣는다', async () => {
  await quiet(async () => {
    fs.writeFileSync(CF('datacenters.json'), JSON.stringify({ datacenters: [{ id: 'dc1', name: 'DC1' }], assign: {} }));
    fs.writeFileSync(CF('ipam-scan.json'), JSON.stringify({ agents: { 'edge-a': { datacenterId: 'dc1', ranges: [] } } }));
    fail('ipam-scan.json');
    SDS.invalidateScanDatacenters();
    const pick = (m) => m.map.get('edge-a')?.datacenterId ?? null;
    const t0 = Date.now();
    const tok = statTok('ipam-scan.json');
    const m1 = SDS.currentScanDatacenters([], { now: t0 });
    assert.equal(pick(m1), null, '시험 전제: 못 읽은 동안은 판정 없음');
    assert.ok(m1.inputs.errors.scanSettings, `못 읽음을 입력 오류로 싣는다(중앙 IP 관리 inputErrors): ${JSON.stringify(m1.inputs.errors)}`);
    heal('ipam-scan.json'); clock += JFR.READ_RETRY_MS + 1;
    assert.equal(statTok('ipam-scan.json'), tok, '시험 전제: 파일 mtime · size 가 그대로인 회복');
    const m2 = SDS.currentScanDatacenters([], { now: t0 + 11_000 });
    assert.equal(pick(m2), 'dc1', 'TTL(10초)이 지나면 다시 만든다 — 예전: 토큰이 같아 1시간 뒤에도 없음');
    assert.equal(m2.inputs.errors.scanSettings, undefined, '회복하면 입력 오류가 없다');
    assert.equal(SDS.scanDatacenterOf('edge-a', [])?.datacenterId, 'dc1');
  });
});

test('S11d-2 스캔 데이터센터 판정 — DataCenter · 수집 서버 · vCenter 등록부를 못 읽은 채 만든 판은 입력 오류로 싣고 토큰이 같아도 연장하지 않는다(파일 stat 그대로인 회복)', async () => {
  await quiet(async () => {
    fs.writeFileSync(CF('datacenters.json'), JSON.stringify({ datacenters: [{ id: 'dc1', name: 'DC1' }], assign: {} }));
    fs.writeFileSync(CF('ipam-scan.json'), JSON.stringify({ agents: { 'edge-a': { datacenterId: 'dc1', ranges: [] } } }));
    fs.writeFileSync(CF('collectors.json'), JSON.stringify({ collectors: [] }));
    fs.writeFileSync(CF('vcenters.json'), JSON.stringify([]));
    const pick = (m) => m.map.get('edge-a')?.datacenterId ?? null;
    let t = Date.now() + 100_000;
    SDS.invalidateScanDatacenters();
    assert.equal(pick(SDS.currentScanDatacenters([], { now: t })), 'dc1', '시험 전제: 정상이면 dc1');
    // ① DataCenter 목록 — 못 읽으면 판정이 없고(빈 목록) 입력 오류로 싣는다 → 회복 뒤 TTL 이 지나면 다시 만든다
    clock += JFR.READ_RETRY_MS + 1;
    // 파일을 새로 쓰고(권한이 틀린 채 복원 · 교체 — 저장소 캐시가 stat 으로 다시 읽게) 그 파일을 못 읽는다
    fs.writeFileSync(CF('datacenters.json'), JSON.stringify({ datacenters: [{ id: 'dc1', name: 'DC1-b' }], assign: {} }));
    fail('datacenters.json'); SDS.invalidateScanDatacenters();
    const tok = statTok('datacenters.json');
    const m1 = SDS.currentScanDatacenters([], { now: t += 1 });
    assert.equal(pick(m1), null, '시험 전제: 못 읽은 동안은 판정 없음');
    assert.ok(m1.inputs.errors.datacenters, `못 읽음을 입력 오류로 싣는다: ${JSON.stringify(m1.inputs.errors)}`);
    heal('datacenters.json'); clock += JFR.READ_RETRY_MS + 1;
    assert.equal(statTok('datacenters.json'), tok, '시험 전제: 파일 mtime · size 그대로');
    const m2 = SDS.currentScanDatacenters([], { now: t += 11_000 });
    assert.equal(pick(m2), 'dc1', 'TTL 이 지나면 다시 만든다 — 예전: 토큰이 같아 입력이 바뀔 때까지 판정 없음');
    assert.equal(m2.inputs.errors.datacenters, undefined);
    // ② 수집 서버 · vCenter 등록부 — 못 읽음이 입력 오류로 실리고, 오류 판은 연장되지 않는다
    for (const [file, key] of [['collectors.json', 'collectors'], ['vcenters.json', 'vcenters']]) {
      clock += JFR.READ_RETRY_MS + 1;
      fail(file); SDS.invalidateScanDatacenters();
      const a = SDS.currentScanDatacenters([], { now: t += 1 });
      assert.ok(a.inputs.errors[key], `${file}: 못 읽음을 입력 오류로(${JSON.stringify(a.inputs.errors)})`);
      assert.doesNotMatch(String(a.inputs.errors[key]), /\{|line|column/i, `${file}: 파일 조각 · 위치를 싣지 않는다`);
      heal(file); clock += JFR.READ_RETRY_MS + 1;
      const b = SDS.currentScanDatacenters([], { now: t += 11_000 });
      assert.notEqual(b, a, `${file}: 오류 판은 토큰이 같아도 연장하지 않는다(다시 만든다)`);
      assert.equal(b.inputs.errors[key], undefined, `${file}: 회복하면 입력 오류가 없다`);
    }
    // ③ 대조 — 오류 없는 판은 토큰이 같으면 그대로 연장한다(v2.639 비용 규칙 유지)
    const c1 = SDS.currentScanDatacenters([], { now: t += 11_000 });
    const c2 = SDS.currentScanDatacenters([], { now: t += 11_000 });
    assert.equal(c2, c1, '입력 그대로 · 오류 없음 — 다시 만들지 않는다');
    for (const n of ['collectors.json', 'vcenters.json']) fs.rmSync(CF(n), { force: true });
    SDS.invalidateScanDatacenters();
  });
});

test('반증 11e S2 스캔 데이터센터 판정 — 오류 판은 시계가 뒤로 가도 다시 만든다(예전: memo 시한이 한쪽 비교라 역행한 만큼 같은 오류 판)', async () => {
  await quiet(async () => {
    fs.writeFileSync(CF('datacenters.json'), JSON.stringify({ datacenters: [{ id: 'dc1', name: 'DC1' }], assign: {} }));
    fs.writeFileSync(CF('ipam-scan.json'), JSON.stringify({ agents: { 'edge-a': { datacenterId: 'dc1', ranges: [] } } }));
    const pick = (m) => m.map.get('edge-a')?.datacenterId ?? null;
    const t = Date.now() + 500_000;
    clock += JFR.READ_RETRY_MS + 1;
    fs.writeFileSync(CF('datacenters.json'), JSON.stringify({ datacenters: [{ id: 'dc1', name: 'DC1-c' }], assign: {} }));
    fail('datacenters.json'); SDS.invalidateScanDatacenters();
    const a = SDS.currentScanDatacenters([], { now: t });
    assert.ok(a.inputs.errors.datacenters, '시험 전제: 오류 판');
    heal('datacenters.json'); clock += JFR.READ_RETRY_MS + 1;
    const b = SDS.currentScanDatacenters([], { now: t - 9 * 3_600_000 });
    assert.notEqual(b, a, '시계가 9시간 뒤로 — 오류 판을 그대로 돌려주지 않는다');
    assert.equal(pick(b), 'dc1', '회복이 보인다');
    const c = SDS.currentScanDatacenters([], { now: t - 9 * 3_600_000 + 1000 });
    assert.equal(c, b, '대조: 오류 없는 판은 시한 안에서 그대로(다시 만들지 않는다)');
    SDS.invalidateScanDatacenters();
  });
});

// S11d-5(엣지 push 세대 읽기)는 반증 11e S3 에서 소스 글자 위치 시험을 걷어 내고 실제 진입 함수(틱 · pushOsScanNow)를 부르는 시험으로 옮겼다 — readErrRecover11e.test.js.

test('R1 공통 기능 목록 — 못 읽음(권한 · I/O)을 stat 열쇠로 캐시하지 않는다: 파일 그대로 권한만 고친 회복이 다음 호출에 보인다', () => {
  const MOD = { file: 'server/src/util/x.js', scope: 'server-util', summary: '설명', exports: ['a'], users: 3, areas: 2, areaCounts: [['server:storage', 2]], tests: 1, testFiles: ['server/test/x.test.js'], twin: null };
  const f = CF('common-11d.json');
  fs.writeFileSync(f, JSON.stringify({ modules: [MOD] }));
  CC._resetCommonCatalogForTest();
  fail('common-11d.json');
  try { assert.equal(CC.getCommonCatalog(f).status, 'unreadable', '시험 전제: 못 읽음'); } finally { heal('common-11d.json'); }
  assert.equal(CC.getCommonCatalog(f).status, 'ok', '회복이 보인다(예전: 크기 · 수정 시각이 같아 캐시한 못 읽음을 재시작 전까지 돌려줬다)');
  const v = CC.getCommonCatalog(f);
  assert.equal(CC.getCommonCatalog(f), v, '정상 판은 예전대로 캐시한다(다시 파싱하지 않는다)');
  CC._resetCommonCatalogForTest(); fs.rmSync(f, { force: true });
});

// ───────── N11c-1 서비스 감시 ─────────
test('N11c-1 서비스 감시 — storeRevision 이 적재를 먼저 한다: 기동 때 읽기 오류였어도 다른 적재 없이 회복 세대가 보인다(폴러 색인 재구성의 기준)', async () => {
  await quiet(async () => {
    fs.writeFileSync(CF('svcmon.json'), JSON.stringify({ targets: [{ id: 't-11c', name: 'p11c', host: '127.0.0.1', enabled: true, tests: [] }], folders: [] }));
    fail('svcmon.json');
    ST._resetCache();
    const r0 = ST.storeRevision();
    assert.ok(ST.svcmonStoreReadError(), '시험 전제: 읽기 오류');
    heal('svcmon.json'); clock += JFR.READ_RETRY_MS + 1;
    const r1 = ST.storeRevision();   // 이것 말고는 아무것도 적재하지 않는다(폴러 rebuildIndex 와 같은 호출)
    assert.notEqual(r1, r0, `회복 세대가 보인다(${r0} → ${r1}) — 예전: 다른 경로가 적재할 때까지 그대로(최대 약 5분)`);
    assert.equal(ST.listTargets().length, 1);
  });
});
