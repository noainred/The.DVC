// 랙 실장도 44회차 R44M-2(메인 재현 · 낮음 · 33회차 `serialSeenStale` 도입부터): 기록 관리의 원장 시리얼 지울 후보는 키마다 처음 읽을 때 '지금 원장에 있는가' 를 보고
//   2,000행 쪽마다 양보했다 — ① 읽는 사이 장비에 들어간 시리얼(지금 값)이 그 응답의 후보로 남았고(지우기는 건너뛴다 — 화면만 틀림) ② 다른 관리자가 지운 기록이
//   유령으로 남았다(주소 · 태그 쪽은 42 · 43회차에 고친 꼴 — 같은 꼴이 시리얼 몫에 남아 있었다).
//   고침: 원장 쓰기 번호(장비 쓰기 · 되돌리기 · 데모 정리 · 시리얼 기록 지우기 · 다시 채우기가 모두 올린다)가 읽는 동안 그대로인 읽기만 쓴다 · 바뀌었으면 처음부터 다시 ·
//   세 번 모두 바뀌면 그 몫만 못 읽음(`MaskUnavailable`).
import './_isolateConfig.js';
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr44m-'));
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;
const R = await import('../src/rack/db.js');
after(() => { R._closeForTest(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

/** 양보(createYielder 15ms)가 쪽마다 일어나게 시계를 빨리 돌린다. */
async function withFastClock(fn) {
  const orig = performance.now.bind(performance);
  let skew = 0;
  performance.now = () => { skew += 20; return orig() + skew; };
  try { return await fn(); } finally { performance.now = orig; }
}
const OLD = 5000;   // 2,000행 쪽 셋 — 첫 쪽을 읽은 뒤 양보한다
const k = (i) => `old${String(i).padStart(5, '0')}`;
let room; let rack;
const rev = async () => (await R.getRoom(room)).room.rev;
const P = (uStart, label, extra = {}) => ({ face: 'full', uStart, uSize: 1, kind: 'other', label, serial: '', extraSerials: [], ...extra });
const has = (r, key) => r.stale.some((x) => x.key === key);

before(async () => {
  const s = (await R.addSite({ corpId: 'c1', name: 'S1', user: 'a' })).id;
  room = (await R.addRoom({ siteId: s, name: 'A', user: 'a' })).id;
  rack = (await R.addRack({ roomId: room, rev: 0, user: 'a', input: { name: 'A1', heightU: 42 } })).id;
  const db = await R.openRackDb();
  const ins = db.prepare('INSERT OR IGNORE INTO rack_serial_seen (corp_id, key) VALUES (?, ?)');
  db.exec('BEGIN');
  for (let i = 0; i < OLD; i += 1) ins.run('c1', k(i));
  db.exec('COMMIT');
});

test('① 읽는 사이 장비에 들어간 시리얼(지금 값)은 그 응답의 후보가 아니다', async () => {
  const r0 = await R.serialSeenStale({ limit: 100000 });
  assert.ok(has(r0, k(10)) && r0.staleTotal === OLD);
  const rv = await rev();
  let wrote = false;
  setImmediate(() => { Promise.resolve(R.addPlace({ roomId: room, rev: rv, user: 'a', rackId: rack, input: P(1, 'n', { serial: k(10).toUpperCase() }) })).then(() => { wrote = true; }); });
  const r = await withFastClock(() => R.serialSeenStale({ limit: 100000 }));
  assert.ok(wrote, '이 시험이 노리는 순서 — 첫 쪽을 읽은 뒤 썼다');
  assert.equal(has(r, k(10)), false);
  assert.equal(r.staleTotal, OLD - 1);
  assert.equal(r.total, OLD);
});

test('② 읽는 사이 지운 시리얼 기록은 그 응답에 나오지 않는다(유령 없음)', async () => {
  let gone = false;
  setImmediate(() => { R.serialSeenForget([k(20)]).then((x) => { gone = x.removed === 1; }); });
  const r = await withFastClock(() => R.serialSeenStale({ limit: 100000 }));
  assert.ok(gone, '이 시험이 노리는 순서 — 첫 쪽을 읽은 뒤 지웠다');
  assert.equal(has(r, k(20)), false);
  assert.equal(r.staleTotal, OLD - 2);
  assert.equal(r.total, OLD - 1);
});

test('③ 읽는 동안 원장이 계속 바뀌면 세 번까지 다시 읽고 · 그래도 바뀌면 그 몫만 못 읽음(MaskUnavailable)', async () => {
  const id = (await R.getRoom(room)).places[0].id;
  let stop = false; let n = 0;
  const tick = () => {
    if (stop) return;
    // 이름만 바꾸는 쓰기(원장 쓰기 번호를 올린다) — 읽기의 양보마다
    rev().then((rv) => R.updatePlace({ roomId: room, rev: rv, user: 'a', id, input: { label: `n${n += 1}` } })).catch(() => {}).finally(() => setImmediate(tick));
  };
  setImmediate(tick);
  try {
    await assert.rejects(withFastClock(() => R.serialSeenStale({ limit: 10 })), (e) => e instanceof R.MaskUnavailable && /계속 바뀌어/.test(e.message));
  } finally { stop = true; }
  assert.ok(n >= 3, `읽는 동안 쓰기가 있었다(${n})`);
  // 쓰기가 멎으면 다시 읽힌다
  await new Promise((r) => setTimeout(r, 20));
  const r = await withFastClock(() => R.serialSeenStale({ limit: 10 }));
  assert.equal(r.staleTotal, OLD - 2);
});

test('④ 한 번 바뀌면 다시 읽어 맞춘다(두 번째 읽기의 결과)', async () => {
  const id = (await R.getRoom(room)).places[0].id;
  let wrote = 0;
  setImmediate(() => { rev().then((rv) => R.updatePlace({ roomId: room, rev: rv, user: 'a', id, input: { label: 'once' } })).then(() => { wrote += 1; }); });
  const r = await withFastClock(() => R.serialSeenStale({ limit: 3 }));
  assert.equal(wrote, 1);
  assert.deepEqual(r.stale.map((x) => x.key), [k(0), k(1), k(2)]);
  assert.equal(r.staleTotal, OLD - 2);
});

test('⑤ 배선 — 쪽 읽기와 같은 함수에서 · 마지막 쪽 뒤 양보 없이 원장 번호를 본다', () => {
  const src = fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8');
  const once = src.slice(src.indexOf('async function serialSeenOnce('), src.indexOf('let _serialForgetFault'));
  assert.ok(once.length > 0);
  assert.ok(once.indexOf('const mark = ledgerMark();') < once.indexOf('page.all('), '첫 쪽 앞에 표식');
  assert.match(once, /await pause\(\);\n {2}\}\n {2}if \(ledgerChanged\(mark\)\) return null;/, '마지막 쪽 뒤 · 양보 없이');
  assert.equal((once.match(/await /g) || []).length, 1, '쪽 사이 양보 하나뿐');
  const outer = src.slice(src.indexOf('export async function serialSeenStale('), src.indexOf('async function serialSeenOnce('));
  assert.match(outer, /for \(let i = 0; i < SERIAL_SEEN_TRIES; i \+= 1\)/);
  assert.match(outer, /throw new MaskUnavailable\(/);
  // 다시 읽기는 세 번까지(③ 은 끝없이 바뀌는 꼴이라 횟수를 가르지 못한다 — 조회 계정 한 시점 읽기 `STABLE_TRIES` 와 같은 수)
  assert.match(src, /const SERIAL_SEEN_TRIES = 3;/);
});
