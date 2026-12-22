// 랙 실장도 43회차 — 기록 관리 목록 읽기 구조 재설계(R43L-1 · R43S-1) · 지울 후보 고르기(R43L-2).
//   R43L-1(L 재현 · 42회차 수정이 만든 성능 회귀 — 낮음): 42판 `maskSeenRows` 는 읽기 시작 때 대기 값을 통째로 베끼고 끝에서 두 바퀴 돌아(양보 없음) 대기 38만에서
//     동기 덩어리가 2~4배였다(41판 44~80ms → 42판 203~293ms) · 파일 키 전부를 Set 에 모아 평상시 총 시간 1.5배 · 힙 +20MB.
//   재설계: 읽는 쪽이 커서를 등록하고 · 쓰기 조각은 **실제로 들어간 행** 가운데 커서가 지난 자리의 값만 · 기록 지우기는 커서가 지난 자리의 키만 그 읽기에 알린다(`rack/db.js`).
//     이 시험은 그 판정(위치 = SQLite 가 읽는 순서)과 끼어들기 갈래를 하나씩 고정한다 — 42판이 놓치던 '읽는 사이 흡수돼 지나간 자리에 쓰인 값' · '읽는 사이 지운 값' 포함.
//   R43L-2(L 재현 · 6회차부터 — 낮음): 기록 관리가 지울 후보 전부를 한 덩어리로 거르고 정렬했다(흡수 15묶음 꼴 30만 150~202ms). 이제 조각마다 양보하며 n 건만 고른다.
import './_isolateConfig.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { stripComments } from './_stripComments.js';
import { openRawDb } from './_rawDb.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr43l-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const R = await import(`${S}/rack/db.js`);
const RT = await import(`${S}/routes/api/rack.js`);
after(() => R._closeForTest());

async function withFastClock(fn) {
  const orig = performance.now.bind(performance);
  let skew = 0;
  performance.now = () => { skew += 20; return orig() + skew; };
  try { return await fn(); } finally { performance.now = orig; }
}
const count = (rows, kind, key) => rows.filter((r) => r.kind === kind && r.key === key).length;
const pending = async () => (await R.maskSeenCounts()).pending;

test('위치 판정 = SQLite 가 이 표를 읽는 순서(BINARY · UTF-8 바이트 — JS 글자 비교와 다른 글자 포함)', () => {
  const vals = ['', 'a', 'A', 'a-b', 'a.b', 'ab', 'b', 'Z', 'z', 'zz', 'é', 'e\u0301', '\u00ff', '\u0100', '\uD7FF', '\uE000', '\uFFFD', '\uFFFF',
    '😀', '😀a', '\uD83D\uDE01', 'h-zzz-00001', 'h-zzz-00010', '10.0.0.1', '10.0.0.10', '하나', '둘'];
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE t (kind TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY (kind, key)) WITHOUT ROWID');
  const ins = db.prepare('INSERT INTO t VALUES (?, ?)');
  for (const k of ['h', 't']) for (const v of vals) ins.run(k, v);
  const order = db.prepare('SELECT kind, key FROM t ORDER BY kind, key').all().map((r) => [r.kind, r.key]);
  assert.equal(order.length, vals.length * 2);
  // JS 글자 비교와 실제로 다른 쌍이 들어 있어야 이 시험이 뜻이 있다
  assert.ok('😀' < '\uE000' && order.findIndex(([k, v]) => k === 'h' && v === '😀') > order.findIndex(([k, v]) => k === 'h' && v === '\uE000'), 'UTF-16 과 UTF-8 순서가 다른 쌍');
  for (let ci = 0; ci < order.length; ci += 1) {
    const [lk, lv] = order[ci];
    for (let vi = 0; vi < order.length; vi += 1) {
      const [k, v] = order[vi];
      assert.equal(R._seenPassedForTest(lk, lv, k, v), vi <= ci, `커서 (${lk},${JSON.stringify(lv)}) · 값 (${k},${JSON.stringify(v)})`);
    }
  }
  // 처음 커서('' · '')는 아무 자리도 지나지 않았다
  for (const [k, v] of order) assert.equal(R._seenPassedForTest('', '', k, v), false);
  db.close();
});

// 파일에 6,000행(두 조각) — 첫 조각의 끝 커서는 'h-m-04999' · 'h-a…' 는 첫 양보 때 이미 지난 자리 · 'h-z…' 는 아직 앞.
//   준비는 `before` 로(맨 위 `await` 는 node:test 가 위의 `after` 훅 — 원장 닫기 — 를 먼저 돌리게 한다: 닫힌 핸들로 대기 값을 쓰지 못한다)
before(async () => {
  await R.maskAbsorb(Array.from({ length: 6000 }, (_, i) => `h-m-${String(i).padStart(5, '0')}`), []);
  R._flushMaskForTest();
  assert.equal((await R.maskSeenCounts()).pending, 0);
});

test('⑧ 읽는 사이 새로 흡수돼 지나간 자리에 쓰인 값도 목록에 든다(42판은 놓쳤다 — 읽기 시작 때 대기에 없었다)', async () => {
  const base = (await R.maskSeenRows()).length;
  setImmediate(async () => { await R.maskAbsorb(['h-a-new43', 'h-z-new43'], []); R._flushMaskForTest(); });
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.equal(await pending(), 0, '이 시험이 노리는 순서 — 읽는 사이 파일로 옮겨졌다');
  assert.equal(count(rows, 'h', 'h-a-new43'), 1, '지난 자리(늦게 든 값)');
  assert.equal(count(rows, 'h', 'h-z-new43'), 1, '앞 자리(파일에서 읽힘)');
  assert.equal(rows.length, base + 2);
});

test('⑨ 읽는 사이 지운 값은 이미 읽은 자리여도 그 응답에서 빠진다 · 아직 앞 자리면 읽히지 않는다', async () => {
  await R.maskAbsorb(['h-a-gone43', 'h-z-gone43'], []); R._flushMaskForTest();
  const base = (await R.maskSeenRows()).length;
  setImmediate(() => { R.maskForget([{ kind: 'h', key: 'h-a-gone43' }, { kind: 'h', key: 'h-z-gone43' }]).catch(() => {}); });
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.equal((await R.maskState()).hosts.has('h-a-gone43'), false, '이 시험이 노리는 순서 — 읽는 사이 지웠다');
  assert.equal(count(rows, 'h', 'h-a-gone43'), 0);
  assert.equal(count(rows, 'h', 'h-z-gone43'), 0);
  assert.equal(rows.length, base - 2);
});

test('⑩ 이미 읽은 값을 지웠다 다시 넣어 지난 자리에 쓰면 한 번(새 처음 본 시각) · 쓰지 못하고 대기면 대기로 한 번', async () => {
  await R.maskAbsorb(['h-a-again43', 'h-a-again43p'], []); R._flushMaskForTest();
  const t0 = (await R.maskSeenRows()).find((r) => r.key === 'h-a-again43').firstSeen;
  setImmediate(async () => {
    await R.maskForget([{ kind: 'h', key: 'h-a-again43' }, { kind: 'h', key: 'h-a-again43p' }]);
    await R.maskAbsorb(['h-a-again43'], [], { now: t0 + 777 }); R._flushMaskForTest();
    await R.maskAbsorb(['h-a-again43p'], [], { now: t0 + 888 });   // 쓰기 전(대기) — 다음 양보에서 쓰일 수도 있다
  });
  const rows = await withFastClock(() => R.maskSeenRows());
  const a = rows.filter((r) => r.key === 'h-a-again43');
  assert.equal(a.length, 1, '한 번');
  assert.equal(a[0].firstSeen, t0 + 777, '다시 든 값(옛 행은 지웠다)');
  const p = rows.filter((r) => r.key === 'h-a-again43p');
  assert.equal(p.length, 1, '한 번');
  assert.equal(p[0].firstSeen, t0 + 888);
  R._flushMaskForTest();
});

test('⑪ 아직 앞 자리에서 지웠다 다시 넣어 쓰면 파일에서 한 번 읽힌다(앞 자리 지우기는 빼는 목록에 넣지 않는다)', async () => {
  await R.maskAbsorb(['h-z-ahead43'], []); R._flushMaskForTest();
  setImmediate(async () => {
    await R.maskForget([{ kind: 'h', key: 'h-z-ahead43' }]);
    await R.maskAbsorb(['h-z-ahead43'], []); R._flushMaskForTest();
  });
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.equal(await pending(), 0);
  assert.equal(count(rows, 'h', 'h-z-ahead43'), 1);
});

test('⑫ 이미 있던 행은 늦게 든 값이 아니다(INSERT OR IGNORE 가 무시한 행 — 실제로 들어간 행만 알린다)', async () => {
  // 사본에 있는 값을 대기에 둔 채 다른 연결이 같은 행을 파일에 먼저 넣는다(그 뒤 쓰기는 무시된다) — 그 행은 커서가 지나며 파일에서 읽힌다
  const other = openRawDb(process.env.RACK_DB);
  other.exec('BEGIN IMMEDIATE');
  const ow = console.warn; console.warn = () => {};
  try {
    await R.maskAbsorb(['h-a-dup43'], []);
    await new Promise((r) => setImmediate(r));   // 쓰기 시도가 잠금에 막혀 대기로 남는다
    assert.equal(await pending(), 1);
    other.prepare("INSERT INTO rack_mask_seen (kind, key, first_seen) VALUES ('h', 'h-a-dup43', 5)").run();
    other.exec('COMMIT');
  } finally { console.warn = ow; other.close(); }
  setImmediate(() => R._flushMaskForTest());   // 첫 양보에서 쓰기 — 이미 있는 행이라 무시
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.equal(await pending(), 0, '이 시험이 노리는 순서 — 읽는 사이 쓰기가 돌았다');
  assert.equal(count(rows, 'h', 'h-a-dup43'), 1, '파일 행 한 번(늦게 든 값으로 다시 더하지 않는다)');
});

test('⑬ 태그 종류 — 커서가 태그 자리를 지난 뒤 지운 태그는 빠지고(같은 글자의 주소는 그대로) · 지난 자리에 쓰인 새 태그는 태그로 한 번', async () => {
  await R.maskAbsorb(['t-k-00010', 't-k-00011'], Array.from({ length: 5200 }, (_, i) => `t-k-${String(i).padStart(5, '0')}`).concat(['t-k-same43'])); R._flushMaskForTest();
  await R.maskAbsorb(['t-k-same43'], []); R._flushMaskForTest();   // 태그와 같은 글자의 주소
  // 커서가 태그 자리('t', 't-k-…')에 들어선 양보에서 — 태그 하나와 같은 글자의 주소가 있는 태그를 지우고 · 지난 자리에 새 태그를 쓴다
  let acted = null;
  const watch = () => setImmediate(async () => {
    const c = R._seenCursorsForTest()[0];
    if (!c) { if (acted === null) watch(); return; }
    if (c.lk !== 't') return watch();
    acted = c;
    await R.maskForget([{ kind: 't', key: 't-k-00011' }, { kind: 't', key: 't-k-same43' }]);
    await R.maskAbsorb([], ['t-a-new43']); R._flushMaskForTest();
  });
  watch();
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.ok(acted && acted.lk === 't', `이 시험이 노리는 순서 — 커서가 태그 자리에서 ${JSON.stringify(acted)}`);
  assert.ok(R._seenPassedForTest(acted.lk, acted.lv, 't', 't-k-00011') && R._seenPassedForTest(acted.lk, acted.lv, 't', 't-a-new43'), '지운 태그 · 새 태그 모두 지난 자리');
  assert.equal(count(rows, 't', 't-k-00011'), 0, '지운 태그는 빠진다');
  assert.equal(count(rows, 't', 't-k-00010'), 1, '옆 태그는 그대로');
  assert.equal(count(rows, 'h', 't-k-00010'), 1, '같은 글자의 주소도 그대로');
  assert.equal(count(rows, 'h', 't-k-00011'), 1, '지운 태그와 같은 글자의 주소는 그대로(종류를 섞어 빼지 않는다)');
  assert.equal(count(rows, 't', 't-k-same43'), 0, '앞 자리에서 지운 태그는 읽히지 않는다');
  assert.equal(count(rows, 'h', 't-k-same43'), 1, '그와 같은 글자의 주소는 그대로');
  assert.equal(count(rows, 't', 't-a-new43'), 1, '새 태그는 태그로 한 번');
  assert.equal(count(rows, 'h', 't-a-new43'), 0);
  assert.equal(R._seenCursorsForTest().length, 0, '다 읽은 읽기는 등록에서 빠진다');
});

test('R43L-1 배선 — 읽기 시작 때 대기 값을 베끼지 않고 파일 키 전부를 모으지 않는다 · 쓰기 · 지우기가 읽는 쪽에 알린다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  // 45회차 구조 재설계: 읽기(`maskSeenRead` — 등록한 채로 돌려줌) · 확정(`maskSeenSnap`) · 닫기(`maskSeenClose`)로 나눴다 — 등록 해제는 닫기 하나가 하고, 읽기 실패 · 확정이 그것을 부른다
  const body = src.slice(src.indexOf('export async function maskSeenRead'), src.indexOf('export async function maskForget'));
  assert.doesNotMatch(body, /new Map\(_matPend/);
  assert.doesNotMatch(body, /fromFile/);
  assert.match(body, /_seenReaders\.add\(rd\)/);
  assert.match(body, /export function maskSeenClose\(rd\) \{\s*if \(!rd\) return;\s*_seenReaders\.delete\(rd\);/);
  assert.match(body, /\} catch \(e\) \{\s*maskSeenClose\(rd\);/, '읽기 실패는 등록을 푼다');
  // 46회차 R46L-1: 닫기가 손잡이 칸을 비우므로 확정은 닫기 바로 앞에서 꺼낸다(양보 없음 — 같은 동기 덩어리)
  assert.match(body, /if \(!rd\?\.open\) return null;\s*const \{ out, forgot: fg, late \} = rd;\s*maskSeenClose\(rd\);/, '확정은 등록을 먼저 푼다(같은 동기 덩어리)');
  assert.match(body, /rd\.done = true;\s*return rd;/, '다 읽은 커서는 끝으로');
  assert.match(src, /function seenPassed\(rd, k, v\) \{\s*if \(rd\.done\) return true;/);
  const chunk = src.slice(src.indexOf('function writeMaskChunk'), src.indexOf('function flushMask'));
  assert.match(chunk, /if \(added && r\.changes\) added\.push/);
  const forget = src.slice(src.indexOf('export async function maskForget'), src.indexOf('const SERIAL_SEEN_CORPS_SQL'));
  assert.match(forget, /if \(seenPassed\(rd, kind, key\)\) \{ rd\.forgot\[kind\]\.add\(key\); rd\.late\[kind\]\.delete\(key\); \}/);
});

// ── R43L-2 지울 후보 고르기 ──
const KEY = new Intl.Collator();
function reference(rows, cur, n) {
  const stale = rows.filter((r) => !cur[r.kind]?.has(r.key));
  stale.sort((a, b) => (a.firstSeen || 0) - (b.firstSeen || 0) || KEY.compare(a.key, b.key));
  return { total: stale.length, list: stale.slice(0, n) };
}
test('R43L-2 staleTop = 전부 거르고 안정 정렬한 앞 n 건(처음 본 시각 겹침 · 같은 값 다른 종류 · 콜레이터와 글자 순이 다른 값)', async () => {
  let seed = 43; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  const words = ['a', 'A', 'b', 'B', 'a-b', 'a.b', 'ab', 'Ab', 'é', 'e', 'z', '10', '9', '하', 'x_y', 'x-y'];
  for (let round = 0; round < 60; round += 1) {
    const N = 1 + rnd(round < 40 ? 400 : 6000);
    const G = 1 + rnd(5);
    const rows = Array.from({ length: N }, () => ({ kind: rnd(2) ? 'h' : 't', key: words[rnd(words.length)] + words[rnd(words.length)] + rnd(50), firstSeen: rnd(4) === 0 ? null : 1000 * rnd(G) }));
    const cur = { h: new Set(), t: new Set() };
    for (const r of rows) if (rnd(3) === 0) cur[r.kind].add(r.key);
    const n = [1, 3, 10, 50, 1000][rnd(5)];
    let pauses = 0;
    const got = await RT._staleTopForTest(rows, cur, n, async () => { pauses += 1; });
    const want = reference(rows, cur, n);
    assert.equal(got.total, want.total, `round ${round}`);
    assert.equal(got.list.length, want.list.length);
    for (let i = 0; i < want.list.length; i += 1) assert.equal(got.list[i], want.list[i], `round ${round} #${i}`);
    assert.equal(pauses, Math.floor(N / 1024), '1,024행마다 양보');
  }
  assert.deepEqual(await RT._staleTopForTest([], { h: new Set(), t: new Set() }, 5, async () => {}), { total: 0, list: [] });
});

test('R43L-2 배선 — 기록 관리 라우트가 staleTop 으로 고르고 전부를 정렬하지 않는다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const route = src.slice(src.indexOf("api.get('/tools/rack/mask-seen'"), src.indexOf("api.get('/tools/rack/versions'"));
  assert.match(route, /const \{ total: staleTotal, list: stale \} = await staleTop\(rows, cur, MASK_FORGET_MAX, createYielder\(15\)\);/);   // 44회차 R44S-1b — 읽기 뒤 흡수 한 시점의 지금 값(cur)
  assert.doesNotMatch(route, /\.sort\(/);
  assert.doesNotMatch(route, /rows\.filter\(/);
  assert.match(route, /staleTotal, stale, limit: MASK_FORGET_MAX/);
});
