// 랙 실장도 45회차 — 기록 관리(GET mask-seen)의 한 시점을 흡수 **차례 안에서** 확정한다(구조 재설계 — 44회차 → 44회차 보완 → 45회차로 같은 자리의 수정이 새 결함을 이어 만들어 부분 수정을 멈춤).
//   R45L-1(L 재현 12/12 — 44회차 커밋 뒤 보완 `75666ee2` 가 만든 것 · 낮음): 기록을 다 읽고 등록을 푼 뒤 흡수 차례에 줄 서면, 줄에 먼저 선 다른 관리자의 기록 지우기가 지운 값이
//     읽어 둔 행에 남아 그 응답의 지울 후보로 나왔다(골라 지우면 '0건을 지웠습니다').
//   R45L-2(L 재현 4/4 — 같은 고침이 만든 것 · 낮음): 사본이 아직 없을 때 개수(`maskSeenCounts`)가 사본 적재를 기다리는 사이 먼저 깨어난 흡수가 넣은 값까지 세 `total` 과 어긋났다.
//   고침: 읽기 손잡이(`maskSeenRead` — 등록한 채로) · 확정(`maskSeenSnap` — 동기)을 나누고, 확정은 흡수의 차례 끝 갈고리(`absorbFleet` 의 `atEnd`)에서 —
//     기록 행 · 개수 · 지금 값(그 흡수가 읽은 등록부)이 한 순간이다(그 차례 안에는 기록 지우기 · 다른 흡수가 끼지 못한다).
//   메인(이 재설계의 첫 시안에서 — 재현 시험이 잡음): 다 읽은 커서가 **마지막 꽉 찬 조각의 끝**에 멈춰 있어, 등록을 남겨도 마지막(덜 찬) 조각 자리의 쓰기 · 지우기를 받지 못했다
//     (그 전에는 다 읽자마자 양보 없이 끝나 문제가 없던 전제) — 다 읽으면 커서를 끝으로(`rd.done`).
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr45-'));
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
async function call(key, { user, body = {}, onJson = null }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; if (onJson) this.at = onJson(o); return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params: {}, query: {}, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
setDataSource('live');
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const srv = (id, host, tag) => ({ id, name: `n-${id}`, host, username: 'root', password: 'x', serviceTag: tag, vcenterId: 'vc-a' });
const OLD = Array.from({ length: 200 }, (_, i) => `https://gone-${String(i).padStart(4, '0')}.old.example`);
const tick = () => new Promise((r) => setImmediate(r));
// 차례를 막아 둔 동안 루프를 붙잡는다(차례 · 기다리기 시한 타이머는 unref — 그것만 남으면 node:test 가 '끝나지 않은 Promise' 로 끊는다)
async function keepAlive(fn) { const t = setInterval(() => {}, 1000); try { return await fn(); } finally { clearInterval(t); } }
const cursors = () => R._seenCursorsForTest();

async function withFastClock(fn) {
  const orig = performance.now.bind(performance);
  let skew = 0;
  performance.now = () => { skew += 20; return orig() + skew; };   // 조각마다 양보(createYielder(15))
  try { return await fn(); } finally { performance.now = orig; }
}
async function quiet(fn) {
  const ow = console.warn; const said = []; console.warn = (...a) => { said.push(a.join(' ')); };
  try { return { value: await fn(), said }; } finally { console.warn = ow; }
}

// 준비는 `before` 로(맨 위 `await` 뒤에 둔 정리 훅이 먼저 도는 node:test 성질 — 43회차 정정)
before(async () => {
  registry.importServers(Array.from({ length: 300 }, (_, i) => srv(`s${i}`, `https://idrac-${i}.mgmt.example`, `ST${String(i).padStart(6, '0')}`)));
  await quiet(async () => {
    await R.maskAbsorb(OLD, []); R._flushMaskForTest();
    await M.absorbFleet(null, { forceInv: true }); R._flushMaskForTest();
  });
});

test('R45L-1 줄 선 기록 지우기 뒤의 기록 관리 — 응답을 만든 순간 이미 지운 값은 지울 후보가 아니다(L 재현 그대로)', async () => {
  const st = await R.maskState();
  await quiet(() => withFastClock(async () => {
    const pT = M.absorbFleet(null, { forceInv: true });                 // 60초 주기 흡수(또는 조회 계정 요청의 흡수)가 차례를 잡음
    await tick();
    const items = OLD.slice(0, 50).map((key) => ({ kind: 'h', key }));
    const pF = call('POST /tools/rack/op', { user: ADMIN, body: { op: 'mask.forget', items } });   // 다른 관리자의 지우기 — 줄에 섬
    await tick();
    const pG = call('GET /tools/rack/mask-seen', { user: ADMIN, onJson: (o) => (o.stale || []).filter((x) => x.kind === 'h' && !st.hosts.has(x.key)).map((x) => x.key) });
    const [, f, g] = await Promise.all([pT, pF, pG]);
    assert.equal(f.statusCode, 200); assert.equal(f.body.removed, 50);
    assert.equal(g.statusCode, 200);
    assert.deepEqual(g.at, [], '응답을 만든 때 이미 지운 값이 지울 후보로 나왔다');
    assert.equal(g.body.staleTotal, 150);
    assert.equal(g.body.total, g.body.counts.hosts + g.body.counts.tags, '같은 순간의 기록 수');
  }));
  assert.equal(cursors().length, 0, '등록을 풀었다');
});

test('R45L-2 사본을 처음 읽는 흡수와 겹친 기록 관리 — total = counts(L 재현 그대로 · 4번)', async () => {
  const bad = [];
  await quiet(async () => {
    await R.maskAbsorb(Array.from({ length: 30000 }, (_, i) => `https://old-${String(i).padStart(6, '0')}.gone.example`), []); R._flushMaskForTest();
    await M.absorbFleet(null, { forceInv: true }); R._flushMaskForTest();
    await withFastClock(async () => {
      for (let k = 0; k < 4; k += 1) {
        R._dropMaskMemoryForTest();   // 다시 띄운 것처럼(파일만 남음 — 사본 없음)
        registry.importServers(Array.from({ length: 5 }, (_, i) => srv(`n${k}-${i}`, `https://new-${k}-${i}.edge.example`, `NT${k}x${i}`)));
        const pG = call('GET /tools/rack/mask-seen', { user: ADMIN });   // 관리자가 기록 관리를 연다
        for (let i = 0; i < 2; i += 1) await tick();
        const pA = M.absorbFleet(null, { forceInv: true });              // 첫 주기 흡수(또는 조회 계정 요청) — 사본을 처음 읽는다
        const [g] = await Promise.all([pG, pA]);
        assert.equal(g.statusCode, 200);
        const c = g.body.counts.hosts + g.body.counts.tags;
        if (c !== g.body.total) bad.push({ k, total: g.body.total, counts: c });
        // 새 서버의 값(주소 · 태그 10)은 그 응답의 기록에 들고(그 흡수가 넣었다) · 지금 값이라 후보가 아니다
        const keys = new Set((g.body.stale || []).map((x) => x.key));
        for (let i = 0; i < 5; i += 1) { assert.ok(!keys.has(`https://new-${k}-${i}.edge.example`)); assert.ok(!keys.has(`NT${k}x${i}`)); }
        R._flushMaskForTest();
      }
    });
  });
  assert.deepEqual(bad, [], '같은 응답의 total 과 counts 가 다른 시점이다');
  assert.equal(cursors().length, 0);
});

test('다 읽은 커서는 끝 — 확정 전 마지막(덜 찬) 조각 자리의 쓰기 · 지우기도 그 확정에 든다', async () => {
  const before0 = await R.maskSeenRows();
  assert.ok(before0.length > 5000, `조각이 둘 이상(${before0.length})`);
  const lastTag = before0.filter((r) => r.kind === 't').map((r) => r.key).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).at(-1);
  assert.ok(lastTag, '마지막 조각 자리의 태그');
  const rd = await R.maskSeenRead();
  try {
    assert.deepEqual(cursors().map((c) => c.done), [true], '다 읽었고 등록이 남아 있다');
    await quiet(async () => {
      await R.maskAbsorb([], ['ZZZ45LAST']); R._flushMaskForTest();   // 파일 끝(마지막 조각보다 뒤) 자리에 든 값
      await R.maskAbsorb([], ['ZZZ45PEND']);                          // 아직 파일에 쓰지 못한 값
      await R.maskForget([{ kind: 't', key: lastTag }]);               // 마지막 조각 자리에서 지운 값(이미 읽어 둔 행)
    });
    const snap = R.maskSeenSnap(rd);
    assert.equal(cursors().length, 0, '확정은 등록을 푼다');
    const keys = snap.rows.map((r) => `${r.kind}|${r.key}`);
    assert.ok(keys.includes('t|ZZZ45LAST'), '다 읽은 뒤 든 값');
    assert.ok(snap.rows.some((r) => r.key === 'ZZZ45PEND' && r.pending), '대기 값');
    assert.ok(!keys.includes(`t|${lastTag}`), '다 읽은 뒤 지운 값');
    assert.equal(new Set(keys).size, keys.length, '같은 값은 한 번');
    assert.equal(snap.rows.length, snap.counts.hosts + snap.counts.tags, '행과 개수가 같은 순간');
    assert.equal(R.maskSeenSnap(rd), null, '두 번째 확정은 없다(닫힌 손잡이)');
  } finally { R.maskSeenClose(rd); }
  await quiet(async () => { await R.maskForget([{ kind: 't', key: 'ZZZ45LAST' }, { kind: 't', key: 'ZZZ45PEND' }]); R._flushMaskForTest(); });
});

test('등록은 모든 끝 경로에서 푼다 — 기록 표 읽기 실패 503 · 재료 공백 503 · 차례 기다리기 시한 503(늦게 도는 그 흡수의 확정은 아무것도 하지 않는다)', async () => {
  // ⓪ 기록 표를 못 읽음(44회차 R44S-1c 꼴 — 사본은 읽혀 있다) — 읽기가 실패하면 그 자리에서 등록을 푼다
  await R.maskState(); R._flushMaskForTest();
  const db = await R.openRackDb();
  db.exec('ALTER TABLE rack_mask_seen RENAME TO rack_mask_seen_x');
  let r0;
  try { r0 = await quiet(() => call('GET /tools/rack/mask-seen', { user: ADMIN })); } finally { db.exec('ALTER TABLE rack_mask_seen_x RENAME TO rack_mask_seen'); }
  assert.equal(r0.value.statusCode, 503);
  assert.equal(r0.value.body.code, 'maskUnavailable');
  assert.equal(cursors().length, 0, '읽기 실패 503 뒤 등록이 남지 않는다');
  // ① 재료 공백(iDRAC 등록부를 못 읽음) — 기록은 읽었고 흡수가 공백을 알린다
  const keep = fs.readFileSync(path.join(tmp, 'idrac.json'));
  let clock = Date.now();
  JR._setJsonFileLoadClockForTest(() => clock);
  try {
    fs.rmSync(path.join(tmp, 'idrac.json'), { force: true }); fs.mkdirSync(path.join(tmp, 'idrac.json'));
    clock += JR.READ_RETRY_MS + 1000;
    const r = await quiet(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
    assert.equal(r.value.statusCode, 503);
    assert.match(r.value.body.reason, /iDRAC 등록부/);
    assert.equal(cursors().length, 0, '공백 503 뒤 등록이 남지 않는다');
  } finally {
    fs.rmSync(path.join(tmp, 'idrac.json'), { recursive: true, force: true }); fs.writeFileSync(path.join(tmp, 'idrac.json'), keep);
    clock += JR.READ_RETRY_MS + 1000;
    try { registry.registryLoadError(); } finally { JR._setJsonFileLoadClockForTest(); }
  }
  assert.ok(!registry.registryLoadError(), '되돌림');
  // ② 차례를 다른 흡수가 쥐고 있어 기다리기 시한을 넘김 — 503 · 등록 해제 · 그 흡수가 나중에 돌아도 닫힌 손잡이라 확정하지 않는다
  await keepAlive(async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const hold = M.absorbFleet([], { pause: () => gate });
  await tick();
  assert.equal(M._turnStateForTest().running, true, '차례를 쥐었다');
  M._setTurnLimitsForTest({ waitMs: 150 });
  try {
    const r = await quiet(() => call('GET /tools/rack/mask-seen', { user: ADMIN }));
    assert.equal(r.value.statusCode, 503);
    assert.equal(r.value.body.code, 'maskUnavailable');
    assert.equal(cursors().length, 0, '시한 503 뒤 등록이 남지 않는다');
    assert.deepEqual(M._turnStateForTest().kinds, ['absorb'], '그 흡수는 줄에 남아 있다(기다리기만 그만뒀다)');
  } finally { M._setTurnLimitsForTest(); release(); }
  const late = await quiet(async () => { await hold; await M.absorbFleet(null, {}); });   // 줄을 비운다 — 남은 흡수가 돌고 갈고리를 부른다
  assert.ok(!late.said.some((s) => /갈고리/.test(s)), '닫힌 손잡이의 확정은 던지지 않는다');
  assert.equal(cursors().length, 0);
  const ok = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.total, ok.body.counts.hosts + ok.body.counts.tags);
  });
});

test('차례 끝 갈고리 — 차례를 쥔 채(뒤에 줄 선 지우기는 아직) · 함께 탄 요청에게도 · 던져도 흡수는 그대로', () => keepAlive(async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const hold = M.absorbFleet([], { pause: () => gate });
  await tick();
  const seen = [];
  const pA = M.absorbFleet(null, { forceInv: true, atEnd: () => { seen.push({ who: 'a', ...M._turnStateForTest() }); } });
  const pB = M.absorbFleet(null, { atEnd: () => { seen.push({ who: 'b', ...M._turnStateForTest() }); throw new Error('시험 갈고리 실패'); } });   // 아직 시작 전 — 함께 탄다
  const pC = M.absorbFleet(null, { atEnd: () => { seen.push({ who: 'c', ...M._turnStateForTest() }); } });
  const pF = M.forgetMaterial([{ kind: 'h', key: OLD[199] }]);   // 그 흡수 뒤에 줄 선 지우기
  assert.deepEqual(M._turnStateForTest().kinds, ['absorb', 'forget'], '흡수 셋은 한 차례를 함께 탄다');
  release();
  const r = await quiet(async () => { await hold; return Promise.allSettled([pA, pB, pC, pF]); });
  assert.deepEqual(r.value.map((x) => x.status), ['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled'], '갈고리가 던져도 함께 탄 흡수 · 뒤의 지우기는 그대로');
  assert.deepEqual(seen.map((x) => x.who), ['a', 'b', 'c'], '들어온 순서대로 한 번씩');
  for (const x of seen) { assert.equal(x.running, true, `${x.who}: 차례 안`); assert.deepEqual(x.kinds, ['forget'], `${x.who}: 뒤에 줄 선 지우기는 아직`); }
  assert.ok(r.said.some((s) => /흡수 차례 끝 갈고리가 실패했습니다/.test(s) && /시험 갈고리 실패/.test(s)), '실패는 경고로 남는다');
}));

test('배선 — 갈고리는 기록 대조 바로 뒤(양보 없이) · 새 차례와 함께 타는 차례 모두 · 라우트는 차례 밖에서 읽거나 세지 않는다', () => {
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.match(mat, /const gen = await R\.maskAbsorb\(m\.hosts, m\.tags, \{ out: res, complete, alive \}\);\s*for \(const f of job\.ends\) \{ try \{ f\(\); \} catch \(e\) \{/, '대조 바로 뒤 · 동기 · 실패를 삼킨다');
  assert.match(mat, /index: new Set\(\), ends: \[\] \}\)/, '새 차례는 갈고리 목록을 갖는다');
  assert.match(mat, /if \(index\) job\.index\.add\(index\);[^\n]*\n\s*if \(typeof atEnd === 'function'\) job\.ends\.push\(atEnd\);/, '함께 타는 쪽도 같은 자리에서 단다');
  const db = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  const snap = db.slice(db.indexOf('export function maskSeenSnap'), db.indexOf('export async function maskSeenRows'));
  assert.ok(!/await /.test(snap), '확정은 동기');
  assert.match(snap, /counts: _mat \? maskCountsOf\(_mat\) : null/, '개수는 같은 순간의 사본에서');
  assert.match(db, /export async function maskSeenCounts\(\) \{\s*return maskCountsOf\(await maskLoad\(\)\);/, '개수 모양은 한 함수');
  const rt = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const seen = rt.slice(rt.indexOf("'/tools/rack/mask-seen'"), rt.indexOf("'/tools/rack/versions'"));
  assert.match(seen, /const reader = await R\.maskSeenRead\(\);\s*try \{/, '읽은 바로 뒤부터 등록 해제를 보장');
  assert.match(seen, /if \(!snap\?\.counts\) throw new R\.MaskUnavailable\(/, '확정이 없으면 다른 순간의 값으로 고르지 않는다');
});
