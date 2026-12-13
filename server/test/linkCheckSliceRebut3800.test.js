/**
 * v3.80 — 통신 점검 적재(insertResults)를 조각 트랜잭션으로 바꾼 뒤 반증 3차가 재현한 두 결함의 회귀 시험.
 *   ① 확정 1: 조각 하나가 DB 오류로 실패하면 앞 조각은 이미 들어가 있는데, 중앙 응답은 stored:0 · '쓸 수 없습니다' 였고
 *      엣지 워커 · 화면은 '이번 측정이 저장되지 않았다 · 이력이 남지 않는다' 고 말했다. 실제 저장 수(stored)와 partial 을 싣는다.
 *   ② 의심 2: 조각 사이 양보 때 다른 적재(엣지 보고 · 중앙 주기)가 끼면, 같은 링크의 옛 시각 실패가 새 시각 성공 뒤에 사건(fail-start)만
 *      남기고 'recovered' 가 빠졌다(최신값은 새 시각 성공 — 사건 목록이 '아직 장애 중' 으로 끝난다). **링크가 겹치는 적재끼리만** 호출 순서대로 돈다.
 *   ③ 반증 4차: 모듈 전체를 한 줄로 세운 첫 수정은 링크가 겹치지 않는 엣지 보고까지 진행 중인 큰 중앙 적재 전체를 기다리게 했다(인위 부하 최대 약 2.9초) ·
 *      엣지 콘솔 '일부(N/M건)' 의 분모가 건너뛴 결과까지 셌다 · 시험이 전부 '결과마다 한 조각' 이라 '들어간 결과 수' 와 '조각 수' 를 가르지 못했다.
 * 실패 주입은 **다른 연결의 트리거**(RAISE)로 한다 — 디스크 가득 · I/O 오류를 실제 SQLite 오류로 모사하고 운영 코드에는 시험용 분기를 두지 않는다.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openRawDb } from './_rawDb.js';

const CFG = process.env.CONFIG_DIR;
fs.mkdirSync(CFG, { recursive: true });
fs.writeFileSync(path.join(CFG, 'collectors.json'), JSON.stringify({ collectors: [{ id: 'GM1', name: 'GM1', url: 'https://10.1.1.1:4000', token: 'x' }] }));

const LC = await import('../src/linkcheck/db.js');
const E = await import('../src/central/linkCheckEdge.js');

const quiet = () => { const o = { log: console.log, warn: console.warn }; console.log = () => {}; console.warn = () => {}; return () => { console.log = o.log; console.warn = o.warn; }; };
const dbFile = () => path.join(CFG, 'link-check.db');
/** 다른 연결에서 표본 INSERT 트리거를 건다 — 그 link_id 의 표본을 넣는 조각이 실패한다. */
function injectFail(linkId) {
  const side = openRawDb(dbFile());   // 모듈(링크 점검 · WAL 워커)이 연 파일에 따로 쓴다 — 워커의 쓰기 잠금을 기다린다(test/_rawDb.js)
  side.exec(`CREATE TRIGGER inj_fail BEFORE INSERT ON link_sample WHEN NEW.link_id = '${String(linkId).replace(/'/g, "''")}' BEGIN SELECT RAISE(ABORT, 'database or disk is full(모사)'); END;`);
  side.close();
}
/** 빈 DB 로 다시 시작(시험끼리 행이 섞이지 않게). */
async function freshDb() {
  LC._resetForTest();
  for (const f of [dbFile(), `${dbFile()}-wal`, `${dbFile()}-shm`]) fs.rmSync(f, { force: true });
  LC._setInsertSliceMsForTest(0);   // 결과마다 한 조각(경계를 결정적으로 — 조각 사이 양보마다 다른 적재가 낄 틈이 있다)
  assert.ok(await LC.available());
}
function clearFail() {
  const side = openRawDb(dbFile());
  side.exec('DROP TRIGGER IF EXISTS inj_fail');
  side.close();
}
const mk = (id, ts, ok) => ({ link: { id }, ts, verdict: { ok, phase: ok ? '' : 'tcp', failKind: ok ? '' : 'refused', totalMs: ok ? 5 : null }, steps: {}, summary: ok ? '정상' : '거부' });

test('① insertResults — 조각이 중간에 실패하면 ok:false 이고 COMMIT 된 결과 수(committed)와 partial 을 싣는다(0건 저장이라 말하지 않는다)', async () => {
  const unq = quiet();
  try {
    await freshDb();
    const base = Date.now() - 60_000;
    injectFail('p-3');
    const r = await LC.insertResults(['p-1', 'p-2', 'p-3', 'p-4'].map((id, i) => mk(id, base + i, true)));
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.committed, 2, `앞 두 조각은 들어가 있다: ${JSON.stringify(r)}`);
    assert.equal(r.total, 4);
    assert.equal(r.partial, true);
    assert.equal(r.inserted, 2);
    assert.match(r.error, /disk is full/);
    const ids = (await LC.latestAll()).map((x) => x.link_id).sort();
    assert.deepEqual(ids, ['p-1', 'p-2'], 'DB 실제 상태와 committed 가 맞는다');
    // 첫 조각부터 실패 — partial 이 아니다(committed 0)
    clearFail(); injectFail('q-1');
    const z = await LC.insertResults([mk('q-1', base, true), mk('q-2', base, true)]);
    assert.equal(z.ok, false); assert.equal(z.committed, 0); assert.equal(z.partial, false);
  } finally { try { clearFail(); } catch { /* */ } LC._setInsertSliceMsForTest(15); LC._resetForTest(); unq(); }
});

test('① 반증 4차 — committed 는 \'COMMIT 된 결과 수\' 다: 한 조각에 결과 여럿(조각 수가 아니다) · 건너뛴(id 없음) · 중복 결과도 센다(들어간 표본 수가 아니다)', async () => {
  const unq = quiet();
  try {
    await freshDb();
    LC._setInsertSliceMsForTest(1e9, { maxItems: 2 });   // 시간은 넉넉히 · 조각당 2건 → [r0 r1] [r2 r3] [r4 …]
    const base = Date.now() - 60_000;
    await LC.insertResults([mk('d-0', base, true)]);   // 이미 있는 표본 — 같은 (link, ts) 는 중복으로 센다
    injectFail('k-4');
    const r = await LC.insertResults([mk('d-0', base, true), { link: { id: '' }, ts: base, verdict: { ok: true } }, mk('k-2', base, true), mk('k-3', base, true), mk('k-4', base, true), mk('k-5', base, true)]);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.committed, 4, `앞 두 조각(결과 4건 — 중복 1 · id 없음 1 · 새 표본 2)이 COMMIT 됐다(조각 수 2 · 들어간 표본 2 와 다르다): ${JSON.stringify(r)}`);
    assert.equal(r.inserted, 2);
    assert.equal(r.total, 6);
    assert.deepEqual((await LC.latestAll()).map((x) => x.link_id).sort(), ['d-0', 'k-2', 'k-3']);
  } finally { try { clearFail(); } catch { /* */ } LC._setInsertSliceMsForTest(15); LC._resetForTest(); unq(); }
});

test('① putEdgeLinkReport — 부분 저장이면 503 표지(dbUnavailable)는 그대로 · stored = 실제 저장 수 · partial · 사유가 \'일부(N/M건)만 저장\' · 보고 상태 dbSaved', async () => {
  const unq = quiet();
  try {
    await freshDb();
    E._resetEdgeLinkReportsForTest();
    const ids = [...(E.assignedEdgeLinkIds('GM1') || [])];
    assert.ok(ids.length >= 2, `엣지 GM1 에 배정된 링크가 둘 이상이어야 한다: ${ids.join(',')}`);
    const results = ids.map((id) => { const [kind, , to] = id.split('|'); return { link: { id, kind, from: 'GM1', to, host: 'h', port: 443 }, verdict: { ok: false, phase: 'tcp', failKind: 'refused', totalMs: null }, steps: { tcp: { ok: false, ms: 3 } }, summary: '거부' }; });
    const failAt = results.length - 1;   // 마지막 결과에서 실패 — 앞 결과들은 들어간다
    injectFail(results[failAt].link.id);
    const out = await E.putEdgeLinkReport('GM1', { at: Date.now(), results });
    assert.equal(out.ok, false, JSON.stringify(out));
    assert.equal(out.dbUnavailable, true, '라우트가 503 을 내는 표지는 그대로다(이번 보고가 온전히 저장되지 않았다)');
    assert.equal(out.stored, failAt, `수정 전: stored 0 — 실제로는 ${failAt}건이 들어가 있었다`);
    assert.equal(out.partial, true);
    assert.equal(out.total, results.length);
    assert.match(out.reason, new RegExp(`일부\\(${failAt}/${results.length}건\\)만 저장`));
    const rep = E.edgeLinkReport('GM1');
    assert.equal(rep.dbOk, false);
    assert.equal(rep.dbSaved, failAt);
    assert.equal((await LC.latestAll()).length, failAt, 'DB 실제 최신값 행 수와 stored 가 맞는다');
    // 아무것도 못 넣었으면 예전 그대로(stored 0 · '쓸 수 없습니다' · partial 없음)
    await freshDb();
    injectFail(results[0].link.id);
    E._resetEdgeLinkReportsForTest();
    const none = await E.putEdgeLinkReport('GM1', { at: Date.now(), results });
    assert.equal(none.stored, 0); assert.equal(none.partial, undefined); assert.match(none.reason, /DB 를 쓸 수 없습니다/);
    assert.equal(E.edgeLinkReport('GM1').dbSaved, undefined);
  } finally { try { clearFail(); } catch { /* */ } LC._setInsertSliceMsForTest(15); LC._resetForTest(); E._resetEdgeLinkReportsForTest(); unq(); }
});

test('① 엣지 워커 — 중앙의 503 부분 저장 응답을 받으면 stored = 중앙이 준 수 · partial 을 상태에 남긴다(부풀린 값 · 글자는 0)', async () => {
  const st = { body: null, posts: 0 };
  const srv = http.createServer((req, res) => {
    const bufs = [];
    req.on('data', (c) => bufs.push(c));
    req.on('end', () => {
      let raw = Buffer.concat(bufs);
      if (req.headers['content-encoding'] === 'gzip') { try { raw = zlib.gunzipSync(raw); } catch { /* */ } }
      st.posts += 1;
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '1' });
      res.end(JSON.stringify(st.body));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const prevLoop = process.env.SSRF_ALLOW_LOOPBACK; process.env.SSRF_ALLOW_LOOPBACK = 'true';
  const W = await import('../src/agent/linkCheckWorker.js');
  const unq = quiet();
  const warns = []; const prevWarn = console.warn; console.warn = (...a) => warns.push(a.join(' '));
  try {
    const push = W._pushReportForTest;
    assert.equal(typeof push, 'function', '엣지 워커의 보고 함수를 시험이 직접 부를 수 있어야 한다');
    const base = `http://127.0.0.1:${port}`;
    const results = [1, 2, 3, 4].map((i) => ({ link: { id: `edge->central|GM1|central-${i}` }, verdict: { ok: true } }));
    st.body = { ok: false, dbUnavailable: true, stored: 3, partial: true, total: 4, reason: '일부(3/4건)만 저장' };
    const a = await push(base, 'GM1', { results });
    assert.equal(a.ok, false); assert.equal(a.httpStatus, 503); assert.equal(a.dbUnavailable, true);
    assert.equal(a.stored, 3, `수정 전: 중앙이 3건 저장했다고 해도 stored 0 으로 적었다: ${JSON.stringify(a)}`);
    assert.equal(a.partial, true);
    assert.equal(a.total, 4);
    assert.ok(warns.some((w) => w.includes('일부(3/4건)')), warns.join('\n'));
    // 반증 4차: 분모는 중앙이 준 total(적재 대상 수 — 건너뜀 · 거절분 제외)이다. 보낸 수(results.length)가 아니다.
    warns.length = 0;
    st.body = { ok: false, dbUnavailable: true, stored: 1, partial: true, total: 2 };
    const c = await push(base, 'GM1', { results });
    assert.equal(c.stored, 1); assert.equal(c.total, 2);
    assert.ok(warns.some((w) => w.includes('일부(1/2건)')), `수정 전: 일부(1/4건) — 건너뛴 결과까지 분모에 넣었다: ${warns.join(' | ')}`);
    // total 이 없거나 맞지 않으면(저장 수보다 작음 · 보낸 수보다 큼 · 글자) 분모를 빼고 'N건' 으로만 말한다
    for (const badTotal of [undefined, 0, 9, 'x', 1.5]) {
      warns.length = 0;
      st.body = { ok: false, dbUnavailable: true, stored: 1, partial: true, total: badTotal };
      const d = await push(base, 'GM1', { results });
      assert.equal(d.stored, 1); assert.equal(d.total, undefined, `total=${JSON.stringify(badTotal)}`);
      assert.ok(warns.some((w) => w.includes('일부(1건)')), `total=${JSON.stringify(badTotal)}: ${warns.join(' | ')}`);
    }
    // 보낸 수보다 큰 값 · 글자 · 음수는 저장됐다고 부풀리지 않는다
    for (const bad of [99, 'x', -2, null]) {
      st.body = { ok: false, dbUnavailable: true, stored: bad };
      const b = await push(base, 'GM1', { results });
      assert.equal(b.stored, 0, `stored=${JSON.stringify(bad)}`); assert.equal(b.partial, undefined);
    }
    assert.equal(st.posts, 11, '재전송하지 않는다(retries 0)');
  } finally {
    console.warn = prevWarn; unq(); srv.close();
    if (prevLoop == null) delete process.env.SSRF_ALLOW_LOOPBACK; else process.env.SSRF_ALLOW_LOOPBACK = prevLoop;
  }
});

test('② 같은 링크가 실린 적재끼리는 호출 순서대로 돈다 — 겹쳐도 옛 시각 실패 뒤 새 시각 성공의 \'recovered\' 가 남는다', async () => {
  const unq = quiet();
  try {
    await freshDb();
    const t1 = Date.now() - 60_000; const t2 = t1 + 30_000;
    await LC.insertResults([mk('L', t1 - 300_000, true)]);
    const A = LC.insertResults([mk('f1', t1, true), mk('f2', t1, true), mk('L', t1, false)]);
    const B = LC.insertResults([mk('L', t2, true)]);
    const [ra, rb] = await Promise.all([A, B]);
    assert.equal(ra.ok, true); assert.equal(rb.ok, true);
    const ev = ((await LC.eventsOf({ linkId: 'L', hours: 24 })).rows || []).sort((a, b) => a.ts - b.ts).map((e) => `${e.event}@${e.ts === t1 ? 't1' : e.ts === t2 ? 't2' : 't0'}`);
    assert.deepEqual(ev, ['first@t0', 'fail-start@t1', 'recovered@t2'], `수정 전: [first@t0, fail-start@t1] — recovered 가 빠져 사건 목록이 '장애 중' 으로 끝났다: ${ev.join(',')}`);
    const lat = (await LC.latestAll()).find((x) => x.link_id === 'L');
    assert.equal(lat.ok, 1); assert.equal(lat.ts, t2);
    // 앞 적재의 실패가 같은 링크의 뒤 적재를 막지 않는다(차례는 실패에도 풀린다) — 반증 5차: 예전 시험은 C · D 의 링크가 겹치지 않아 차례를 보지 않았다.
    //   실패는 C 의 표본(같은 링크 · C 의 시각)에만 건다 — D 는 같은 링크 'bad' 를 실어 C 뒤에 서고, 자기 표본은 들어간다.
    { const side = openRawDb(dbFile()); side.exec(`CREATE TRIGGER inj_fail BEFORE INSERT ON link_sample WHEN NEW.link_id = 'bad' AND NEW.ts = ${t2 + 1} BEGIN SELECT RAISE(ABORT, 'database or disk is full(모사)'); END;`); side.close(); }
    const ordCD = [];
    const C = LC.insertResults([mk('bad', t2 + 1, true)]).then((r) => { ordCD.push('C'); return r; });
    const D = LC.insertResults([mk('bad', t2 + 2, true), mk('after', t2 + 2, true)]).then((r) => { ordCD.push('D'); return r; });
    const [rc, rd] = await Promise.all([C, D]);
    assert.equal(rc.ok, false); assert.equal(rd.ok, true, JSON.stringify(rd));
    assert.deepEqual(ordCD, ['C', 'D'], '같은 링크라 D 는 C 뒤');
    assert.equal(((await LC.latestAll()).find((x) => x.link_id === 'bad') || {}).ts, t2 + 2, 'D 의 bad 표본은 들어갔다');
    // 던진(거부된) 적재도 사슬을 끊지 않는다 — 다음 적재는 돈다
    clearFail();
    await assert.rejects(LC.insertResults(null));
    const after2 = await LC.insertResults([mk('after2', t2 + 3, true)]);
    assert.equal(after2.ok, true, JSON.stringify(after2));
    // 링크를 실은 적재가 거부(던짐)로 끝나도 그 링크의 차례를 풀어 준다 — 뒤의 같은 링크 적재가 영원히 기다리지 않게.
    //   (등록 뒤 본문이 길이를 읽을 때 던지는 배열 — 본문 안의 거부 경로를 결정적으로 만든다)
    let arm = false;
    const boom = new Proxy([mk('R', t2 + 4, true)], { get(tg, k, rcv) { if (arm && k === 'length') throw new Error('boom(모사)'); return Reflect.get(tg, k, rcv); } });
    const pBoom = LC.insertResults(boom); arm = true;
    await assert.rejects(pBoom, /boom/);
    const hang = new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('같은 링크의 뒤 적재가 2초 넘게 차례를 기다린다(거부된 적재가 차례를 풀지 않았다)')), 2_000); t.unref?.(); });
    const afterBoom = await Promise.race([LC.insertResults([mk('R', t2 + 5, true)]), hang]);
    assert.equal(afterBoom.ok, true, JSON.stringify(afterBoom));
    // 셋이 같은 링크를 실으면 셋째는 앞의 둘을 다 기다린다(호출 순서 = 차례)
    const t3 = t2 + 10_000;
    const order = [];
    const X = LC.insertResults([mk('pad1', t3, true), mk('pad2', t3, true), mk('M', t3, false)]).then(() => order.push('X'));
    const Y = LC.insertResults([mk('pad3', t3, true), mk('M', t3 + 1, true)]).then(() => order.push('Y'));
    const Z = LC.insertResults([mk('M', t3 + 2, false)]).then(() => order.push('Z'));
    await Promise.all([X, Y, Z]);
    assert.deepEqual(order, ['X', 'Y', 'Z']);
    const evM = ((await LC.eventsOf({ linkId: 'M', hours: 24 })).rows || []).sort((a, b) => a.ts - b.ts).map((e) => e.event);
    assert.deepEqual(evM, ['fail-start', 'recovered', 'fail-start'], '첫 점검이 실패면 fail-start(이전 상태 없음 — v2.552 규약)');
  } finally { try { clearFail(); } catch { /* */ } LC._setInsertSliceMsForTest(15); LC._resetForTest(); unq(); }
});

test('③ 반증 4차 — 링크가 겹치지 않는 적재는 진행 중인 큰 적재를 기다리지 않는다(엣지 보고가 중앙 주기 적재 전체만큼 늦지 않게)', async () => {
  const unq = quiet();
  try {
    await freshDb();   // 결과마다 한 조각 — 큰 적재 A 는 조각 사이에 39번 양보한다
    const ts = Date.now() - 60_000;
    const order = [];
    const A = LC.insertResults(Array.from({ length: 40 }, (_, i) => mk(`central->vcenter|central|vc-${i}`, ts, true))).then((r) => { order.push('A'); return r; });
    const B = LC.insertResults([mk('edge->central|GM1|central', ts, true)]).then((r) => { order.push('B'); return r; });
    const [ra, rb] = await Promise.all([A, B]);
    assert.equal(ra.ok, true); assert.equal(rb.ok, true);
    assert.deepEqual(order, ['B', 'A'], '수정 전(모듈 전체 직렬): B 가 A 전체(40조각)를 기다려 [A, B] 였다');
    // 한 건이라도 겹치면 기다린다
    const order2 = [];
    const C = LC.insertResults(Array.from({ length: 20 }, (_, i) => mk(`central->vcenter|central|vc-${i}`, ts + 1, true))).then(() => order2.push('C'));
    const D = LC.insertResults([mk('central->vcenter|central|vc-19', ts + 2, true)]).then(() => order2.push('D'));
    await Promise.all([C, D]);
    assert.deepEqual(order2, ['C', 'D']);
  } finally { LC._setInsertSliceMsForTest(15); LC._resetForTest(); unq(); }
});

test('④ 반증 5차 — 부분 겹침(겹친 링크가 앞 · 중간 · 끝 자리) · 차례를 기다리는 중의 거부 · 끝나면 진행 목록이 빈다 · 운영 기본 조각 설정', async () => {
  const unq = quiet();
  try {
    // ⓐ X{…L1…}(긴 적재) · Y{L2}(짧음) · Z{L1,L2}: Z 는 X 와 Y 를 **다** 기다려야 한다.
    //    '겹친 것 중 마지막 하나만 기다림'(T1) · '마지막 결과의 id 만 등록'(T9) 변이는 Z 가 X 보다 먼저 끝나 L1 의 recovered 가 빠진다.
    for (const pos of ['front', 'middle', 'end']) {
      await freshDb();
      const t0 = Date.now() - 600_000; const t1 = t0 + 300_000;
      await LC.insertResults([mk('L1', t0, true), mk('L2', t0, true)]);
      const pads = Array.from({ length: 5 }, (_, i) => mk(`p${i}`, t1, true));
      const bad = mk('L1', t1, false);
      const xs = pos === 'front' ? [bad, ...pads] : pos === 'middle' ? [...pads.slice(0, 2), bad, ...pads.slice(2)] : [...pads, bad];
      const zs = pos === 'front' ? [mk('L1', t1 + 1000, true), mk('L2', t1 + 1000, true)] : [mk('L2', t1 + 1000, true), mk('L1', t1 + 1000, true)];
      const order = [];
      const X = LC.insertResults(xs).then(() => order.push('X'));
      const Y = LC.insertResults([mk('L2', t1, true)]).then(() => order.push('Y'));
      const Z = LC.insertResults(zs).then(() => order.push('Z'));
      await Promise.all([X, Y, Z]);
      assert.equal(order.at(-1), 'Z', `${pos}: Z 는 X · Y 를 다 기다린다 — ${order.join(',')}`);
      const ev = ((await LC.eventsOf({ linkId: 'L1', hours: 24 })).rows || []).sort((a, b) => a.ts - b.ts).map((e) => `${e.event}@${e.ts === t1 ? 't1' : e.ts === t1 + 1000 ? 't1+1s' : 't0'}`);
      assert.deepEqual(ev, ['first@t0', 'fail-start@t1', 'recovered@t1+1s'], `${pos}: ${ev.join(',')}`);
      assert.equal(LC._inflightSizeForTest(), 0, `${pos}: 끝난 적재는 진행 목록에서 빠진다(T2 누수)`);
    }
    // ⓑ 차례를 기다리는 **중에** 거부된 적재(A)의 거부가 같은 링크의 뒤 적재(B)로 번지지 않는다(T12) — ② 의 거부 사례는 앞 적재가 끝난 뒤라 이 경로를 보지 않았다.
    await freshDb();
    const t1 = Date.now() - 60_000;
    const P = LC.insertResults([mk('a', t1, true), mk('b', t1, true), mk('R', t1, true)]);
    let arm = false;
    const boom = new Proxy([mk('R', t1 + 1, true)], { get(tg, k, rcv) { if (arm && k === 'length') throw new Error('boom(모사)'); return Reflect.get(tg, k, rcv); } });
    const A = LC.insertResults(boom); arm = true;
    const B = LC.insertResults([mk('R', t1 + 2, true)]);
    assert.equal(LC._inflightSizeForTest(), 3);
    const [rp, ra, rb] = await Promise.allSettled([P, A, B]);
    assert.equal(rp.status, 'fulfilled');
    assert.equal(ra.status, 'rejected'); assert.match(String(ra.reason?.message), /boom/);
    assert.equal(rb.status, 'fulfilled', `B 는 거부되지 않는다: ${rb.reason?.message || ''}`); assert.equal(rb.value.ok, true);
    assert.equal(((await LC.latestAll()).find((x) => x.link_id === 'R') || {}).ts, t1 + 2);
    assert.equal(LC._inflightSizeForTest(), 0, '거부로 끝난 적재도 진행 목록에서 빠진다');
    // ⓒ 운영 기본값: 조각은 시간 기준(15ms)만 · 조각당 개수 상한 없음(T4a — 상한 1 이면 결과마다 COMMIT · 양보한다). 시험 설정기를 거치지 않은 새 모듈 사본으로 본다.
    const fresh = await import(`../src/linkcheck/db.js?defaults=${Date.now()}`);
    assert.deepEqual(fresh._insertSliceConfigForTest(), { sliceMs: 15, maxItems: Infinity });
  } finally { LC._setInsertSliceMsForTest(15); LC._resetForTest(); unq(); }
});

test('① 중앙 폴러 — 한 주기 적재가 중간에 실패하면 _last 에 dbOk:false 와 들어간 결과 수(dbSaved/dbTotal)를 남긴다(실제 pollOnce · 닫힌 포트 대상)', () => {
  // 자식 프로세스 — 폴러의 env(실제 모드 · 루프백 허용)와 모듈 상태를 이 파일의 다른 시험과 섞지 않는다.
  const cfg = fs.mkdtempSync(path.join(CFG, 'poll-'));
  const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
  const u = (p) => JSON.stringify(pathToFileURL(path.join(src, p)).href);
  const script = `
    import fs from 'node:fs'; import path from 'node:path'; import { DatabaseSync } from 'node:sqlite';
    const C = process.env.CONFIG_DIR;
    fs.writeFileSync(path.join(C, 'linkcheck-settings.json'), JSON.stringify({ enabled: true, settingsCheck: false }));
    fs.writeFileSync(path.join(C, 'vcenters.json'), JSON.stringify({ vcenters: ['a', 'b', 'c', 'd'].map((x) => ({ id: 'vc-' + x, name: 'VC-' + x, host: 'https://127.0.0.1:1', enabled: true })) }));
    // 토큰 없는 수집 서버 — 중앙→엣지 링크는 건너뜀(skipped)이다. 적재 대상이 아니므로 dbTotal 에 들지 않는다(반증 4차 P1)
    fs.writeFileSync(path.join(C, 'collectors.json'), JSON.stringify({ collectors: [{ id: 'E1', name: 'E1', url: 'https://127.0.0.1:2' }] }));
    console.warn = () => {};
    const D = await import(${u('linkcheck/db.js')}); const P = await import(${u('linkcheck/poller.js')});
    D._setInsertSliceMsForTest(0);
    await D.available();
    const side = new DatabaseSync(path.join(C, 'link-check.db'));
    side.exec('PRAGMA busy_timeout = 5000');   // 모듈(WAL 워커)이 연 파일 — 워커의 쓰기 잠금을 기다린다(test/_rawDb.js 와 같은 규칙)
    side.exec("CREATE TRIGGER inj_fail BEFORE INSERT ON link_sample WHEN NEW.link_id = 'central->vcenter|central|vc-d' BEGIN SELECT RAISE(ABORT, 'database or disk is full(모사)'); END;");
    side.close();
    const r = await P.pollOnce({ trigger: 'manual' });
    const last = P.linkCheckPollerStatus().last || {};
    const rows = (await D.latestAll()).length;
    console.log('RES ' + JSON.stringify({ ok: r.ok, checked: last.checked, skipped: last.skipped, dbOk: last.dbOk, dbSaved: last.dbSaved ?? null, dbTotal: last.dbTotal ?? null, dbError: last.dbError, rows }));
    process.exit(0);
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { timeout: 60_000, encoding: 'utf8',
    env: { ...process.env, CONFIG_DIR: cfg, DB_DIR: cfg, DATA_SOURCE: 'live', LINKCHECK_ENABLED: 'true', CENTRAL_URL: '', SSRF_ALLOW_LOOPBACK: 'true' } });
  const line = String(r.stdout || '').split('\n').find((l) => l.startsWith('RES '));
  assert.ok(line, `자식이 결과를 내야 한다: ${String(r.stderr || '').slice(-600)}`);
  const o = JSON.parse(line.slice(4));
  assert.equal(o.checked, 4, JSON.stringify(o));
  assert.equal(o.skipped, 1, '건너뛴 링크가 한 주기에 섞여 있어야 분모 시험이 된다');
  assert.equal(o.dbOk, false);
  assert.match(o.dbError, /disk is full/);
  assert.equal(o.dbSaved, 3, `수정 전: dbSaved 없음 — 화면이 '이력이 남지 않습니다' 라 했지만 3건은 들어가 있었다: ${JSON.stringify(o)}`);
  assert.equal(o.dbTotal, 4, '분모는 적재에 넘긴 측정분이다 — 건너뛴 링크는 저장 대상이 아니다');
  assert.equal(o.rows, 3, 'DB 실제 상태와 dbSaved 가 맞는다');
});
