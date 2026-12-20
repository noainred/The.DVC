// 랙 실장도 42회차 — 기록 관리 목록이 읽는 사이 파일로 옮겨진 대기 값을 잃지 않는다(S 추정 R42S-추1 · 6회차부터 · 함수 수준 재현 · 메인 보강 수정).
//   `rack/db.js maskSeenRows` 는 기록 파일을 조각(5,000행)으로 읽고 사이마다 양보한다. 그 양보에 대기 값 쓰기(흡수 뒤 setImmediate · 실패 뒤 다시 쓰기)가 돌면
//   이미 지나간 키의 값은 파일 쪽(커서 뒤만 읽음)에서도 대기 쪽(비었음)에서도 읽히지 않아 목록 · 합계에서 빠졌다 — '지울 후보' 가 한 번 안 보였다.
//   메인이 실제 라우트(다른 연결의 잠금 → 30초 뒤 다시 쓰기)로 645번 열어 본 재현은 0번 — 그 때가 읽기 양보에 맞아야 한다. 이 시험은 흡수 직후 읽기(쓰기와 양보가 같은 setImmediate 줄)로 그 순서를 만든다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr42-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;

const R = await import(`${S}/rack/db.js`);
after(() => R._closeForTest());

// 양보가 늘 일어나게(15ms 조각) — 시험 동안만 시계를 앞당긴다
async function withFastClock(fn) {
  const orig = performance.now.bind(performance);
  let skew = 0;
  performance.now = () => { skew += 20; return orig() + skew; };
  try { return await fn(); } finally { performance.now = orig; }
}
const keysOf = (rows, kind = 'h') => rows.filter((r) => r.kind === kind).map((r) => r.key);

test('① 흡수 직후 읽기 — 대기 값이 첫 양보에 파일로 옮겨져도 목록에 한 번씩 든다(지나간 키 포함)', async () => {
  // 파일에 6,000행(두 조각) — 키는 'h-zzz-…'
  const base = Array.from({ length: 6000 }, (_, i) => `h-zzz-${String(i).padStart(5, '0')}`);
  await R.maskAbsorb(base, []);
  R._flushMaskForTest();
  // 새 값(키가 첫 조각 범위 — 'h-aaa' < 'h-zzz')을 흡수하면 쓰기가 setImmediate 로 잡힌다 · 이어 읽으면 첫 양보에서 그 쓰기가 먼저 돈다
  await R.maskAbsorb(['h-aaa-1', 'h-aaa-2', 'h-zzz-99999x'], []);
  const before = R.maskSeenCounts ? (await R.maskSeenCounts()).pending : null;
  assert.equal(before, 3, '읽기 전에는 대기 3');
  const rows = await withFastClock(() => R.maskSeenRows());
  const after1 = (await R.maskSeenCounts()).pending;
  assert.equal(after1, 0, '읽는 사이 대기 값이 파일로 옮겨졌다(이 시험이 노리는 순서)');
  const hs = keysOf(rows);
  for (const k of ['h-aaa-1', 'h-aaa-2', 'h-zzz-99999x']) assert.equal(hs.filter((x) => x === k).length, 1, `${k} 는 목록에 한 번`);
  assert.equal(hs.length, 6003, '합계 = 파일 6,000 + 새 값 3(빠짐 · 겹침 없음)');
  assert.equal(new Set(hs).size, hs.length, '겹침 없음');
  // 다시 읽어도 같다(이제는 모두 파일에서)
  const again = keysOf(await R.maskSeenRows());
  assert.equal(again.length, 6003);
});

test('② 읽는 사이 기록 지우기가 지운 대기 값은 되살리지 않는다 · 아직 대기인 값은 한 번만', async () => {
  await R.maskAbsorb(['h-aab-gone', 'h-aab-keep'], []);
  // 첫 양보에서: 대기 쓰기(먼저 잡힘) → 기록 지우기(그 뒤에 잡음)
  setImmediate(() => { R.maskForget([{ kind: 'h', key: 'h-aab-gone' }]).catch(() => {}); });
  const rows = await withFastClock(() => R.maskSeenRows());
  const hs = keysOf(rows);
  assert.equal(hs.filter((x) => x === 'h-aab-gone').length, 0, '지운 값은 목록에 없다');
  assert.equal(hs.filter((x) => x === 'h-aab-keep').length, 1, '남은 값은 한 번');
  // 쓰기를 막아 대기에 남은 값 — 끝의 대기 몫으로 한 번만(떠 둔 대기 몫과 겹치지 않는다)
  await R.maskAbsorb(['h-aac-pend'], []);
  const rows2 = await R.maskSeenRows();
  const p = rows2.filter((r) => r.key === 'h-aac-pend');
  assert.equal(p.length, 1, '대기 값은 한 번(읽는 사이 쓰기가 돌았든 아니든)');
  R._flushMaskForTest();
});

test('③ 대기에서 파일로 옮겨져 이미 읽힌 값이 읽는 사이 지워졌다 다시 들어와도 한 번만', async () => {
  // 세 조각이 되게 파일을 채운다(앞 시험의 6천여 행 + 5천 행 — 키는 뒤쪽 'h-zzz-2…')
  await R.maskAbsorb(Array.from({ length: 5000 }, (_, i) => `h-zzz-2${String(i).padStart(4, '0')}`), []);
  R._flushMaskForTest();
  const X = 'h-zzz-05500y';   // 둘째 조각 범위
  await R.maskAbsorb([X], []);
  // 첫 양보: 대기 쓰기(X 가 파일로) → 둘째 조각에서 X 를 읽는다 → 둘째 양보: X 를 지웠다 다시 흡수(다시 대기)
  setImmediate(() => setImmediate(() => { R.maskForget([{ kind: 'h', key: X }]).then(() => R.maskAbsorb([X], [])).catch(() => {}); }));
  const rows = await withFastClock(() => R.maskSeenRows());
  const xs = rows.filter((r) => r.key === X);
  assert.equal((await R.maskSeenCounts()).pending, 1, '이 시험이 노리는 순서 — 끝에 X 가 다시 대기');
  assert.equal(xs.length, 1, 'X 는 목록에 한 번');
  R._flushMaskForTest();
});

test('④ 파일에서 이미 읽힌 값이 읽는 사이 지워졌다 다시 들어와도 한 번만(떠 둔 대기 값이 아니었어도)', async () => {
  const Y = 'h-zzz-00010';   // 첫 조각에서 읽히는 파일 값
  setImmediate(() => setImmediate(() => { R.maskForget([{ kind: 'h', key: Y }]).then(() => R.maskAbsorb([Y], [])).catch(() => {}); }));
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.equal((await R.maskSeenCounts()).pending, 1, '이 시험이 노리는 순서 — 끝에 Y 가 다시 대기');
  assert.equal(rows.filter((r) => r.key === Y).length, 1, 'Y 는 목록에 한 번');
  R._flushMaskForTest();
  assert.equal((await R.maskSeenRows()).filter((r) => r.key === Y).length, 1);
});

// 43회차 R43S-1(S — 42회차 수정의 시험 공백): 위 시험은 주소 종류만 본다 — 합치기가 태그 행을 주소 몫(`fromFile.h`)으로 뭉개도 전부 통과했다
//   (변이 생존 — 17개 파일 183 시험). 그러면 대기 태그가 첫 양보에 파일로 옮겨질 때 목록에 두 번 나오고(합계 부풂), 태그와 같은 글자의 주소 대기 값은 빠진다.
test('⑤ 태그 종류 — 대기 태그가 첫 양보에 파일로 옮겨져도 한 번씩 · 태그와 같은 글자의 주소 대기 값도 한 번(종류를 섞지 않는다)', async () => {
  const total0 = (await R.maskSeenRows()).length;
  const h0 = keysOf(await R.maskSeenRows(), 'h').length;
  await R.maskAbsorb(['same-word-r43'], ['tag-new-r43', 'same-word-r43']);
  assert.equal((await R.maskSeenCounts()).pending, 3, '읽기 전에는 대기 3(주소 1 · 태그 2)');
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.equal((await R.maskSeenCounts()).pending, 0, '읽는 사이 대기 값이 파일로 옮겨졌다(이 시험이 노리는 순서)');
  const ts = keysOf(rows, 't');
  assert.deepEqual([...ts].sort(), ['same-word-r43', 'tag-new-r43'], '태그는 한 번씩');
  const hs = keysOf(rows, 'h');
  assert.equal(hs.filter((x) => x === 'same-word-r43').length, 1, '태그와 같은 글자의 주소도 한 번');
  assert.equal(hs.length, h0 + 1);
  assert.equal(rows.length, total0 + 3, '합계 = 앞 기록 + 새 값 3');
  // 다시 읽어도 같다(이제는 모두 파일에서)
  const again = await R.maskSeenRows();
  assert.equal(again.length, total0 + 3);
  assert.deepEqual(keysOf(again, 't').sort(), ['same-word-r43', 'tag-new-r43']);
});

test('⑥ 태그 종류 — 읽는 사이 지운 대기 태그는 같은 글자의 주소가 기록에 있어도 되살리지 않는다', async () => {
  await R.maskAbsorb(['dup-r43'], []);
  R._flushMaskForTest();
  await R.maskAbsorb([], ['dup-r43']);
  setImmediate(() => { R.maskForget([{ kind: 't', key: 'dup-r43' }]).catch(() => {}); });
  const rows = await withFastClock(() => R.maskSeenRows());
  assert.equal((await R.maskState()).tags.has('dup-r43'), false, '이 시험이 노리는 순서 — 읽는 사이 태그를 지웠다');
  assert.equal(keysOf(rows, 't').filter((x) => x === 'dup-r43').length, 0, '지운 태그는 목록에 없다');
  assert.equal(keysOf(rows, 'h').filter((x) => x === 'dup-r43').length, 1, '같은 글자의 주소는 그대로 한 번');
});

test('⑦ 태그 종류 — 끝까지 대기인 태그는 같은 글자의 주소가 파일에 있어도 한 번(쓰기가 막힌 동안)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const other = new DatabaseSync(process.env.RACK_DB);
  other.exec('BEGIN IMMEDIATE');   // 다른 연결이 쓰기 잠금 — 대기 값 쓰기(잠금을 기다리지 않음)가 실패해 끝까지 대기로 남는다
  const ow = console.warn; console.warn = () => {};
  let rows;
  try {
    const X = 'h-zzz-00030';   // 파일에 있는 주소와 같은 글자
    await R.maskAbsorb([], [X]);
    rows = await withFastClock(() => R.maskSeenRows());
    assert.equal((await R.maskSeenCounts()).pending, 1, '이 시험이 노리는 순서 — 끝까지 대기');
    assert.equal(keysOf(rows, 't').filter((x) => x === X).length, 1, '대기 태그는 한 번');
    assert.equal(keysOf(rows, 'h').filter((x) => x === X).length, 1, '같은 글자의 주소도 한 번');
    assert.equal(rows.find((r) => r.kind === 't' && r.key === X)?.pending, true);
  } finally { other.exec('ROLLBACK'); other.close(); console.warn = ow; }
  R._flushMaskForTest();
  assert.equal((await R.maskSeenCounts()).pending, 0);
});
