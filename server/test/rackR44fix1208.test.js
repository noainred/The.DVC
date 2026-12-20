// 랙 실장도 44회차 — 기록 관리(GET mask-seen)의 '지금 값' 과 기록 읽기 시점 맞추기.
//   R44S-1(S 재현 · 메인 재현 — 6회차 기록 관리 도입부터 · 43회차 재설계로 넓어짐 — 낮음): '지금 값'(`cur`)은 기록 읽기 **앞**의 흡수 것인데
//     기록(`maskSeenRows`)은 읽기가 **끝난 때** 것이라, 읽는 사이 다른 요청(조회 계정 요청 · 60초 주기)이 새로 등록된 서버의 주소 · 태그를 흡수하면
//     그 지금 값이 그 응답 한 번 '지금 쓰이지 않는 기록(지울 후보)' 으로 나왔다(지우기 차례는 지금 값을 건너뛰어 '0건을 지웠습니다 · 4건은 건너뛰었습니다').
//     고침: 기록을 **먼저** 다 읽고 그 **뒤** 흡수 하나의 지금 값(한 시점)으로 고른다(`staleTop(rows, cur, …)` — `cur` = 읽기 뒤 흡수의 재료 · 읽기 앞 흡수는 없앴다).
//   R44S-1b(44회차 커밋 뒤 메인 재현 — 44회차 첫 고침의 빈틈): 첫 고침은 기록 세대가 바뀌었을 때만 다시 흡수해 앞 · 뒤 지금 값을 합쳤다 — 옛 기록 값을 가진 서버가
//     읽는 사이 등록되면 세대가 그대로라 다시 흡수하지 않아 그 지금 값이 후보로 남았다(세대는 기록의 변화 · 등록부의 변화가 아니다).
//     흡수를 두 번 하는 안은 41회차 R41L-1(재료는 한 번만 모은다)을 깼다 — 읽기 뒤 흡수 하나로.
//   함께: 개수(`counts`)는 기록을 다 읽은 그 자리에서 — 뒤의 양보(다시 흡수 · 지울 후보 조각) 사이 흡수가 `counts` 만 늘려 `total` 과 어긋나지 않게.
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr44-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const JR = await import(`${S}/util/jsonFileRead.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
after(() => { M._setTurnLimitsForTest(); R._closeForTest(); });

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
setDataSource('live');
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const srv = (i, host, tag) => ({ id: `s${i}`, name: `srv-${i}`, host, username: 'root', password: 'x', serviceTag: tag, vcenterId: 'vc-a' });
const base = Array.from({ length: 30 }, (_, i) => srv(i, `https://s-cur-${String(i).padStart(3, '0')}.mgmt.example`, `CUR${String(i).padStart(4, '0')}`));
// 새로 등록할 서버 — 주소 하나는 첫 조각 끝 커서('https://h-old-04999')가 이미 지난 자리('https://h-new…' < 'https://h-old…'), 하나는 앞 자리 · 태그는 둘 다 앞('t' > 'h')
const NEW = [srv(901, 'https://h-new-a.mgmt.example', 'NEW44A00'), srv(902, 'https://z-new-b.mgmt.example', 'NEW44B00')];
const NEW_KEYS = ['https://h-new-a.mgmt.example', 'https://z-new-b.mgmt.example', 'NEW44A00', 'NEW44B00'];
const OLD = 6000;

async function withFastClock(fn) {
  const orig = performance.now.bind(performance);
  let skew = 0;
  performance.now = () => { skew += 20; return orig() + skew; };
  try { return await fn(); } finally { performance.now = orig; }
}

// 준비는 `before` 로(맨 위 `await` 뒤에 둔 정리 훅이 먼저 도는 node:test 성질 — 43회차 정정)
before(async () => {
  registry.importServers(base);
  // 옛 기록(지금 등록부에 없는 주소) 6,000행 — 두 조각
  await R.maskAbsorb(Array.from({ length: OLD }, (_, i) => `https://h-old-${String(i).padStart(5, '0')}`), [], { now: 1_000_000 });
  R._flushMaskForTest();
  await M.absorbFleet(null, { forceInv: true });   // 지금 값(등록부 30대)도 기록에
  R._flushMaskForTest();
});

test('R44S-1 읽는 사이 새로 등록 · 흡수된 서버의 주소 · 태그(지난 자리 · 앞 자리)는 그 응답의 지울 후보가 아니다', async () => {
  const before0 = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(before0.statusCode, 200);
  assert.equal(before0.body.staleTotal, OLD);
  let acted = null;
  const watch = () => setImmediate(async () => {
    const c = R._seenCursorsForTest()[0];
    if (!c || c.lk === '') { if (!acted) watch(); return; }
    acted = { lk: c.lk, lv: c.lv };
    registry.importServers([...base, ...NEW]);
    // 다른 요청의 흡수가 이 양보 안에 끝난 꼴(기록에 바로 든다 — 실제 길 `absorbFleet` 은 몇 바퀴 뒤에 끝나 읽기가 먼저 끝날 수 있어 결정적이지 않다 ·
    //   S 의 재현은 실제 조회 계정 요청으로 3/3)
    await R.maskAbsorb(NEW.map((x) => x.host), NEW.map((x) => x.serviceTag));
  });
  watch();
  const r = await withFastClock(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
  assert.equal(r.statusCode, 200);
  assert.ok(acted && acted.lk === 'h' && acted.lv === `https://h-old-0${4999}`, `첫 조각 끝 커서에서 끼웠다: ${JSON.stringify(acted)}`);
  const keys = r.body.stale.map((x) => x.key);
  for (const k of NEW_KEYS) assert.ok(!keys.includes(k), `지금 값 ${k} 이 지울 후보에 없다`);
  assert.equal(r.body.staleTotal, OLD, '지울 후보 수 = 옛 기록뿐');
  // 목록 · 합계는 읽기가 끝난 때의 기록(새 값 넷 포함 — 43회차 재설계)이고 개수도 같은 때의 것
  assert.equal(r.body.total, OLD + 60 + 4);
  assert.equal(r.body.counts.hosts + r.body.counts.tags, r.body.total, 'counts = total(같은 때)');
  // 지운 뒤 · 다음 응답도 같다
  const r2 = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(r2.body.staleTotal, OLD);
  // 다음 시험을 위해 새 서버를 등록부에서 뺀다(가져오기는 합치기라 빠지지 않는다) — 새 값은 이제 지울 후보
  registry.removeServersBatch(registry.listRegistry().filter((x) => NEW.some((n) => n.host === x.host)).map((x) => x.id));
  assert.equal(registry.listRegistry().length, base.length);
});

test('읽은 뒤 등록부에서 다시 빠진 서버의 값은 지울 후보다(읽기가 끝난 뒤의 지금 값이 아니므로)', async () => {
  // 위에서 들어온 새 값 넷은 등록부에서 빠졌다 — 지금은 지울 후보(목록은 가장 오래된 1,000건이라 처음 본 시각이 늦은 새 값은 수로 본다)
  const r = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.staleTotal, OLD + 4);
  assert.equal(r.body.stale.length, r.body.limit);
});


test('개수는 기록을 다 읽은 자리에서 — 지울 후보를 고르는 양보 사이의 흡수가 counts 만 늘리지 않는다', async () => {
  let phase = 0; let injected = false;
  const watch = () => setImmediate(async () => {
    const reading = R._seenCursorsForTest().length > 0;
    if (phase === 0 && reading) phase = 1;
    if (phase === 1 && !reading && !injected) {
      injected = true;
      await R.maskAbsorb(['https://h-late-c.mgmt.example'], ['LATE44C0']);   // 읽기가 끝난 뒤(지울 후보 조각 양보 사이)에 든 값
      return;
    }
    if (!injected) watch();
  });
  watch();
  const r = await withFastClock(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
  assert.equal(r.statusCode, 200);
  assert.ok(injected, '읽기 뒤 양보 사이에 끼웠다');
  assert.equal(r.body.counts.hosts + r.body.counts.tags, r.body.total, `counts(${r.body.counts.hosts}+${r.body.counts.tags}) = total(${r.body.total})`);
  assert.ok(!r.body.stale.some((x) => x.key === 'https://h-late-c.mgmt.example'), '읽은 뒤 든 값은 그 응답 목록에 없다');
});

test('staleTop — 지금 값 집합 하나 · 종류가 다르면 같은 글자라도 지금 값이 아니다', async () => {
  const rows = [{ kind: 'h', key: 'a', firstSeen: 1 }, { kind: 'h', key: 'b', firstSeen: 2 }, { kind: 't', key: 'a', firstSeen: 3 }, { kind: 't', key: 'c', firstSeen: 4 }];
  const pause = async () => {};
  const one = await RT._staleTopForTest(rows, { h: new Set(['a']), t: new Set(['c']) }, 10, pause);
  assert.deepEqual(one.list.map((r) => r.kind + r.key), ['hb', 'ta']);
  assert.equal(one.total, 2);
  const kindOnly = await RT._staleTopForTest(rows, { h: new Set(['c']), t: new Set(['b']) }, 10, pause);
  assert.equal(kindOnly.total, 4, '종류가 다르면 같은 글자라도 지금 값이 아니다');
});

test('배선 — 기록 관리: 기록 읽기 → 흡수 하나(차례 안에서 기록 · 개수 확정 — 45회차) → 공백 503 → 그 재료로 고른다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const seen = src.slice(src.indexOf("'/tools/rack/mask-seen'"), src.indexOf("'/tools/rack/versions'"));
  // 45회차 구조 재설계(R45L-1 · R45L-2): 기록 · 개수는 흡수 **차례 안**(`atEnd`)에서 한 순간으로 — 44회차의 '읽기 바로 뒤 개수' 는 그 순간이 흡수와 달랐다(`rackR45fix1208`)
  const order = [
    'const reader = await R.maskSeenRead();',
    'await absorbFleet(null, { forceInv: true, out: got, atEnd: () => { snap = R.maskSeenSnap(reader); } });',
    'materialGapOf(got.gaps)',
    'const { rows, counts } = snap;',
    'const cur = materialSetsOf(got.material) || await currentMaterialSetsAsync(got.mat, createYielder(15));',
    'await staleTop(rows, cur, MASK_FORGET_MAX, createYielder(15));',
    'finally { R.maskSeenClose(reader); }',
  ];
  let at = -1;
  for (const k of order) { const i = seen.indexOf(k); assert.ok(i > at, `순서: ${k}`); assert.equal(seen.indexOf(k, i + 1), -1, `한 번만: ${k}`); at = i; }
  assert.ok(!/maskSeenRows\(|maskSeenCounts\(/.test(seen), '차례 밖에서 읽고 세지 않는다(R45L-1 · R45L-2)');
  assert.ok(!/maskState\(\)/.test(seen), '세대로 다시 흡수를 가르지 않는다(R44S-1b)');
  assert.equal(seen.split('absorbFleet(').length - 1, 1, '흡수는 읽기 뒤 하나(읽기 앞 흡수 · 두 번째 흡수 없음 — 한 시점 · 재료 한 번)');
  assert.equal(seen.split('materialGapOf(').length - 1, 1, '공백 판정도 그 흡수의 것 하나');
  assert.ok(!/counts: await R\.maskSeenCounts\(\)/.test(seen), '응답 끝에서 다시 세지 않는다');
});

test('읽는 사이 기록이 바뀌어 다시 흡수할 때 재료를 다 읽지 못했으면 503(일부만 읽은 지금 값으로 후보를 고르지 않는다)', async () => {
  const keep = fs.readFileSync(path.join(tmp, 'idrac.json'));
  let clock = Date.now();
  JR._setJsonFileLoadClockForTest(() => clock);
  let acted = false;
  const watch = () => setImmediate(async () => {
    const c = R._seenCursorsForTest()[0];
    if (!c || c.lk === '') { if (!acted) watch(); return; }
    acted = true;
    await R.maskAbsorb(['https://h-gap-c.mgmt.example'], []);   // 읽는 사이 기록도 바뀐 꼴(다시 흡수는 세대와 무관하게 늘 한다 — R44S-1b)
    fs.rmSync(path.join(tmp, 'idrac.json'), { force: true }); fs.mkdirSync(path.join(tmp, 'idrac.json'));
    clock += JR.READ_RETRY_MS + 1000;
  });
  watch();
  try {
    const r = await withFastClock(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
    assert.ok(acted, '이 시험이 노리는 순서 — 읽는 사이');
    assert.equal(r.statusCode, 503);
    assert.match(r.body.reason, /iDRAC 등록부/);
    assert.equal(r.body.stale, undefined, '후보를 싣지 않는다');
  } finally {
    fs.rmSync(path.join(tmp, 'idrac.json'), { recursive: true, force: true }); fs.writeFileSync(path.join(tmp, 'idrac.json'), keep);
    clock += JR.READ_RETRY_MS + 1000;
    try { registry.registryLoadError(); } finally { JR._setJsonFileLoadClockForTest(); }
  }
  assert.ok(!registry.registryLoadError(), '되돌림');
  const ok = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(ok.statusCode, 200);
});

test('R44S-1b 읽는 사이 옛 기록 값(이미 기록에 있는 주소 · 태그)을 가진 서버가 등록되고 흡수가 없어 세대가 그대로여도 그 값은 지울 후보가 아니다', async () => {
  const OLDH = 'https://h-old-00010';
  const OLDT = 'OLDT45B0';
  await R.maskAbsorb([], [OLDT], { now: 999_999 });   // 옛 태그 기록 하나(지금 등록부에 없음 · 가장 오래된 1,000건 목록에 들게)
  const r0 = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(r0.statusCode, 200);
  const st0 = r0.body.staleTotal;
  assert.ok(r0.body.stale.some((x) => x.key === OLDH) && r0.body.stale.some((x) => x.key === OLDT), '읽기 전에는 둘 다 지울 후보');
  let acted = null;
  const watch = () => setImmediate(async () => {
    const c = R._seenCursorsForTest()[0];
    if (!c || c.lk === '') { if (!acted) watch(); return; }
    acted = { lk: c.lk, gen: (await R.maskState()).gen };
    registry.importServers([...base, srv(950, OLDH, OLDT)]);   // 흡수는 하지 않는다 — 값이 이미 기록에 있어 다음 흡수도 세대를 올리지 않는다
  });
  watch();
  const r = await withFastClock(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
  assert.equal(r.statusCode, 200);
  assert.ok(acted && acted.lk === 'h', `읽는 사이(첫 조각 뒤)에 끼웠다: ${JSON.stringify(acted)}`);
  assert.equal((await R.maskState()).gen, acted.gen, '세대는 그대로(이 시험이 노리는 꼴)');
  const keys = r.body.stale.map((x) => x.key);
  assert.ok(!keys.includes(OLDH), '지금 등록부의 주소가 지울 후보로 나오지 않는다');
  assert.ok(!keys.includes(OLDT), '지금 등록부의 태그가 지울 후보로 나오지 않는다');
  assert.equal(r.body.staleTotal, st0 - 2);
  assert.equal(r.body.counts.hosts + r.body.counts.tags, r.body.total, 'counts = total');
  // 읽는 사이 등록부에서 빠진 서버의 값은 그 응답(한 시점 — 읽기 뒤 흡수)에서 바로 후보다(앞 흡수의 지금 값과 합치지 않는다)
  let acted2 = false;
  const watch2 = () => setImmediate(() => {
    const c = R._seenCursorsForTest()[0];
    if (!c || c.lk === '') { if (!acted2) watch2(); return; }
    acted2 = true;
    registry.removeServersBatch(registry.listRegistry().filter((x) => x.host === OLDH).map((x) => x.id));
  });
  watch2();
  const r2 = await withFastClock(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
  assert.equal(r2.statusCode, 200);
  assert.ok(acted2);
  assert.equal(registry.listRegistry().length, base.length, '되돌림');
  assert.equal(r2.body.staleTotal, st0, '읽는 사이 빠진 서버의 값은 그 응답에서 후보');
  assert.ok(r2.body.stale.some((x) => x.key === OLDH) && r2.body.stale.some((x) => x.key === OLDT));
});

test('R44S-1c 기록 사본은 읽혀 있는데 기록 표를 못 읽으면 관리 목록은 503(maskUnavailable — 서버 오류 500 이 아니다)', async () => {
  await R.maskState();   // 사본은 읽혀 있다(흡수 · 개수는 파일을 읽지 않는다)
  R._flushMaskForTest();   // 대기 값이 표를 바꾸는 동안 쓰이지 않게
  const db = await R.openRackDb();
  db.exec('ALTER TABLE rack_mask_seen RENAME TO rack_mask_seen_x');
  const ow = console.warn; const warns = []; console.warn = (...a) => { warns.push(a.map(String).join(' ')); };
  let r;
  try { r = await call('GET /tools/rack/mask-seen', { user: ADMIN }); } finally { console.warn = ow; db.exec('ALTER TABLE rack_mask_seen_x RENAME TO rack_mask_seen'); }
  assert.equal(r.statusCode, 503, JSON.stringify(r.body));
  assert.equal(r.body.code, 'maskUnavailable');
  assert.equal(r.body.stale, undefined);
  assert.ok(warns.some((w) => /가림 재료 기록 목록을 읽지 못했습니다/.test(w)), warns.join(' / '));
  const ok = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(ok.statusCode, 200, '표를 되돌리면 다시 읽힌다(읽기 실패는 사본 · 다시 읽기 간격을 건드리지 않는다)');
});
