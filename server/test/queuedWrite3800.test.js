import './_isolateConfig.js';
/**
 * v3.80 3차 — 주기 상태 파일의 대기열 원자 쓰기(util/queuedWrite.js) 회귀 고정(2026-12-04 주 스레드 fsync 전수 측정: 상태 파일 동기 쓰기 205~699ms 멈춤).
 *   ① 주 스레드는 기다리지 않는다 · 잦은 저장은 마지막 본문만(중간은 건너뛴다) · 내용은 마지막 본문
 *   ② 동기 쓰기(writeFileNowSync)가 대기 · 진행 중 쓰기를 무른다 — 옛 본문이 새 본문을 덮지 않는다 · 임시 파일을 남기지 않는다
 *   ③ flushQueuedSync — 대기 본문을 지금 동기로 · 종료 flush 뒤 저장은 동기
 *   ④ 실패는 던지지 않는다(경고 · 실패 본문은 종료 flush 가 다시) · 본문 형식 오류는 부르는 자리에서 던진다
 *   ⑤ 다른 pid 가 남긴 '.atmp-' 임시 파일을 첫 쓰기 때 치운다 · queuedData 는 아직 디스크에 없는 본문을 준다
 *   ⑥ rename 직전 경합 — 동기 쓰기가 임시 파일을 지운 뒤 스레드 풀 rename 이 ENOENT 로 실패해도 실패로 세지 않고 옛 본문을 '실패 본문' 으로
 *      들지 않는다(들면 종료 flush 가 새 본문을 옛 본문으로 덮는다 — 변이 no-superseded-guard 가 살아남아 추가)
 *   ⑦ onResult — 디스크에 닿은 본문은 null · 실패는 오류 · 건너뛴 본문 · 무른 본문은 알리지 않는다 · 종료 flush 뒤 저장도 알린다(던지지 않는다)
 *   ⑧ writeFileDurable — 풀릴 때 디스크에 그 본문(또는 뒤 본문)이 있다 · 실패는 거절(뒤 본문이 있으면 그 결과) · 동기 쓰기 · flush 가 풀어 준다 · 종료 뒤는 동기
 *   ⑨ 반증 F1(재현) — 진행 중 쓰기를 동기 쓰기가 무른 직후 종료 flush 가 돌아도 옛 본문이 새 본문을 덮지 않는다(진행 중 본문도 무른다)
 *   ⑩ 종료 flush 는 진행 중(아직 rename 전) 본문도 동기로 쓴다(반증 변이 'flush 가 s.cur 를 보지 않음' 이 살아남아 추가)
 *   ⑪ 조각 배열 본문(반증 F3) — 대기열 · 종료 flush · 동기 쓰기 모두 이어 붙인 내용
 *   ⑫ keepOnFail:false 는 실패 본문을 들지 않는다(반증 F5) · 기본은 든다 / 동기 쓰기가 실패하면 무르기 전 대기 본문을 되살린다 · 실패한 동기 본문은 들지 않는다(반증 F6 · 2차 G1 — 옵트인만)
 *   ⑬ 스레드 풀 쓰기는 프로세스 전체에서 한 번에 하나(여러 파일이 동시에 와도)
 *   ⑭ 2차 G2 — 실패 본문 뒤에 새 본문이 (대기열 · 동기로) 닿으면 종료 flush 는 아무것도 쓰지 않는다(옛 실패 본문이 새 본문을 덮지 않는다)
 *   ⑮ 2차 G3 — 큰 파일이 자리를 쥔 동안 같은 작은 파일에 본문이 여럿 오면 마지막 것만 한 번 쓴다(옛 본문을 쓰고 줄 끝에 다시 서지 않는다)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const Q = await import('../src/util/queuedWrite.js');
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'qwrite-'));
test.after(() => { Q._resetQueuedWriteForTest(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const leftovers = (name) => fs.readdirSync(DIR).filter((f) => f.startsWith(`.${name}.`));

test('① 주 스레드는 기다리지 않는다 · 잦은 저장은 마지막 본문만 · 내용은 마지막 본문', async () => {
  const f = path.join(DIR, 'a.json');
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) Q.writeFileQueued(f, JSON.stringify({ i }), { tag: 'test' });
  const syncMs = performance.now() - t0;
  assert.ok(!fs.existsSync(f) || JSON.parse(fs.readFileSync(f, 'utf8')).i < 199, '부른 동기 구간 안에서는 디스크에 다 닿지 않았다(스레드 풀)');
  assert.ok(syncMs < 200, `200번 불러도 주 스레드는 거의 쓰지 않는다(${syncMs.toFixed(1)}ms)`);
  assert.equal(await Q.queuedIdle(), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { i: 199 }, '마지막 본문');
  const st = Q.queuedWriteStatus().find((x) => x.file === 'a.json');
  assert.ok(st.writes >= 1 && st.writes <= 3, `중간 본문은 건너뛴다(쓴 횟수 ${st.writes})`);
  assert.deepEqual(leftovers('a.json'), [], '임시 파일 없음');
  assert.equal((fs.statSync(f).mode & 0o777), 0o600, '기본 0600');
});

test('② 동기 쓰기가 대기 · 진행 중 쓰기를 무른다 — 옛 본문이 뒤에 덮지 않는다', async () => {
  const f = path.join(DIR, 'b.json');
  for (let round = 0; round < 5; round++) {
    const big = 'x'.repeat(8 * 1024 * 1024);   // 스레드 풀에서 도는 동안(진행 중) 동기 쓰기가 끼어든다
    Q.writeFileQueued(f, `{"old":"${big}"}`, { tag: 'test' });
    Q.writeFileQueued(f, `{"old2":"${big}"}`, { tag: 'test' });   // 대기 본문
    await new Promise((r) => setImmediate(r));
    Q.writeFileNowSync(f, `{"new":${round}}`);
    assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { new: round }, '동기 쓰기 직후');
    assert.equal(await Q.queuedIdle(), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { new: round }, `진행 중이던 옛 본문이 뒤에 덮지 않았다(회차 ${round})`);
    assert.equal(Q.queuedData(f), undefined, '대기 본문 없음');
  }
  assert.deepEqual(leftovers('b.json'), [], '임시 파일 없음');
  assert.equal(Q.queuedWriteStatus().find((x) => x.file === 'b.json').errors, 0, '무른 쓰기는 실패로 세지 않는다');
});

test('③ flushQueuedSync — 대기 본문을 지금 동기로 · 종료 flush 뒤 저장은 동기', async () => {
  const f = path.join(DIR, 'c.json');
  Q.writeFileQueued(f, '{"v":1}', { tag: 'test' });
  Q.writeFileQueued(f, '{"v":2}', { tag: 'test' });
  assert.equal(Q.queuedData(f), '{"v":2}', '아직 디스크에 없는 마지막 본문');
  assert.equal(Q.flushQueuedSync(f), 1);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"v":2}', '같은 동기 구간에서 디스크에');
  assert.equal(await Q.queuedIdle(), true);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"v":2}', '진행 중이던 v1 이 뒤에 덮지 않았다');
  assert.equal(Q.flushQueuedSync(f), 0, '쓸 것 없음');
  Q._markExitingForTest();
  try {
    Q.writeFileQueued(f, '{"v":3}', { tag: 'test' });
    assert.equal(fs.readFileSync(f, 'utf8'), '{"v":3}', '종료 flush 뒤 저장은 동기(스레드 풀 쓰기는 프로세스가 끝나 마치지 못한다)');
  } finally { Q._resetQueuedWriteForTest(); }
});

test('④ 실패는 던지지 않는다 · 실패 본문은 종료 flush 가 다시 · 본문 형식 오류는 바로 던진다', async () => {
  const blocker = path.join(DIR, 'notdir');
  fs.writeFileSync(blocker, 'x');
  const f = path.join(blocker, 'd.json');   // 폴더 자리에 파일 — ENOTDIR · EEXIST
  const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
  try {
    await Q.writeFileQueued(f, '{"v":1}', { tag: 'qtest' });
    assert.equal(await Q.queuedIdle(), true);
    const st = Q.queuedWriteStatus().find((x) => x.file === 'd.json');
    assert.equal(st.errors, 1); assert.equal(st.failed, true, '실패 본문을 든다');
    assert.equal(Q.queuedData(f), '{"v":1}');
    assert.equal(seen.filter((m) => /\[qtest\] d\.json 저장 실패/.test(m)).length, 1, '경고 한 번');
    await Q.writeFileQueued(f, '{"v":2}', { tag: 'qtest' });
    assert.equal(seen.filter((m) => /d\.json 저장 실패/.test(m)).length, 1, '10분 안의 다음 실패는 조용히');
    assert.equal(Q.flushQueuedSync(f), 0, '동기 재시도도 실패(던지지 않는다)');
    assert.ok(seen.some((m) => /d\.json 종료 저장 실패/.test(m)));
  } finally { console.warn = warn; }
  for (const bad of [undefined, null, { a: 1 }, [1], ['x', { a: 1 }]]) {   // 조각 배열은 받지만(⑪) 조각이 문자열 · Buffer 가 아니면 던진다
    assert.throws(() => Q.writeFileQueued(path.join(DIR, 'e.json'), bad), (e) => e.code === 'ERR_INVALID_ARG_TYPE', String(bad));
  }
  assert.equal(fs.existsSync(path.join(DIR, 'e.json')), false, '원본을 0바이트로 대신하지 않는다');
});

test('⑤ 다른 pid 의 남은 임시 파일을 첫 쓰기 때 치운다', async () => {
  const f = path.join(DIR, 'g.json');
  const stale = path.join(DIR, `.g.json.atmp-999999-${Date.now()}-t0-1`);
  const mine = path.join(DIR, `.g.json.atmp-${process.pid}-${Date.now()}-t0-1`);
  fs.writeFileSync(stale, 'old'); fs.writeFileSync(mine, 'cur');
  await Q.writeFileQueued(f, '{"ok":true}', { tag: 'test' });
  assert.equal(fs.existsSync(stale), false, '다른 pid 의 것은 치운다');
  assert.equal(fs.existsSync(mine), true, '이 프로세스의 것(진행 중일 수 있다)은 건드리지 않는다');
  fs.rmSync(mine);
});

test('⑥ rename 직전 경합 — 무른 쓰기의 ENOENT 는 실패가 아니고 종료 flush 가 옛 본문으로 덮지 않는다', async () => {
  const f = path.join(DIR, 'h.json');
  const realRename = fs.promises.rename;
  let raced = 0;
  const warn = console.warn; const seen = []; console.warn = (m) => seen.push(String(m));
  // atomicWrite.js 는 같은 node:fs 객체의 promises.rename 을 부른다 — rename 이 스레드 풀에 닿기 직전에 동기 쓰기가 끼어드는 순서를 결정적으로 만든다
  fs.promises.rename = async (from, to) => {
    if (to === f && !raced) { raced++; Q.writeFileNowSync(f, '{"new":true}'); }
    return realRename.call(fs.promises, from, to);
  };
  try {
    Q.writeFileQueued(f, '{"old":true}', { tag: 'qtest6' });
    assert.equal(await Q.queuedIdle(), true);
  } finally { fs.promises.rename = realRename; console.warn = warn; }
  assert.equal(raced, 1, '경합을 실제로 만들었다');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { new: true }, '동기 쓰기 본문');
  const st = Q.queuedWriteStatus().find((x) => x.file === 'h.json');
  assert.equal(st.errors, 0, '무른 쓰기의 ENOENT 는 실패로 세지 않는다');
  assert.equal(st.failed, false, '옛 본문을 실패 본문으로 들지 않는다');
  assert.equal(Q.queuedData(f), undefined);
  assert.equal(seen.filter((m) => /h\.json 저장 실패/.test(m)).length, 0, '경고 없음');
  assert.equal(Q.flushQueuedSync(), 0, '종료 flush 가 쓸 것 없음');
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { new: true }, '종료 flush 뒤에도 새 본문');
  assert.deepEqual(leftovers('h.json'), [], '임시 파일 없음');
});

test('⑦ onResult — 닿음 null · 실패 오류 · 건너뛴 · 무른 본문은 조용히 · 종료 뒤도 알림', async () => {
  const f = path.join(DIR, 'k.json');
  const got = [];
  const cb = (tag) => (err) => got.push([tag, err ? err.code || 'ERR' : null]);
  // 한꺼번에 온 본문 — a 가 입출력 자리를 얻기 전에 b · c 가 왔으므로 마지막 c 만 쓴다(2차 G3 — 자리를 얻은 뒤 더 새 본문으로 바꾼다)
  Q.writeFileQueued(f, '{"a":1}', { tag: 'q7', onResult: cb('a') });
  Q.writeFileQueued(f, '{"b":1}', { tag: 'q7', onResult: cb('b') });
  Q.writeFileQueued(f, '{"c":1}', { tag: 'q7', onResult: cb('c') });
  assert.equal(await Q.queuedIdle(), true);
  assert.deepEqual(got, [['c', null]], '자리를 얻기 전에 밀린 a · b 는 쓰지도 알리지도 않는다');
  assert.equal(fs.readFileSync(f, 'utf8'), '{"c":1}');
  got.length = 0;
  // 쓰는 중인 본문은 끝까지 간다 — a2 가 쓰는 동안(임시 파일 있음) 온 b2 는 c2 에 밀린다
  const undo7 = slowRename(40);
  try {
    Q.writeFileQueued(f, '{"a2":1}', { tag: 'q7', onResult: cb('a2') });
    assert.ok(await waitFor(() => leftovers('k.json').length > 0), '전제: a2 가 쓰는 중');
    Q.writeFileQueued(f, '{"b2":1}', { tag: 'q7', onResult: cb('b2') });
    Q.writeFileQueued(f, '{"c2":1}', { tag: 'q7', onResult: cb('c2') });
    assert.equal(await Q.queuedIdle(), true);
  } finally { undo7(); }
  assert.deepEqual(got, [['a2', null], ['c2', null]], '건너뛴 b2 는 알리지 않는다');
  got.length = 0;
  Q.writeFileQueued(f, '{"d":1}', { tag: 'q7', onResult: cb('d') });
  Q.writeFileNowSync(f, '{"e":1}');   // 대기 d 를 무른다
  assert.equal(await Q.queuedIdle(), true);
  assert.deepEqual(got, [], '무른 본문은 알리지 않는다');
  const blocker = path.join(DIR, 'notdir7'); fs.writeFileSync(blocker, 'x');
  const warn = console.warn; console.warn = () => {};
  try {
    await Q.writeFileQueued(path.join(blocker, 'x.json'), '{}', { tag: 'q7', onResult: cb('fail') });
    Q._markExitingForTest();
    try {
      assert.doesNotThrow(() => Q.writeFileQueued(path.join(blocker, 'y.json'), '{}', { tag: 'q7', onResult: cb('exit-fail') }), '종료 뒤 실패도 던지지 않는다');
      Q.writeFileQueued(f, '{"z":1}', { tag: 'q7', onResult: cb('exit-ok') });
    } finally { Q._resetQueuedWriteForTest(); }
  } finally { console.warn = warn; }
  assert.deepEqual(got.map((x) => x[0]), ['fail', 'exit-fail', 'exit-ok']);
  assert.ok(got[0][1] && got[1][1], '실패는 오류로'); assert.equal(got[2][1], null);
  assert.equal(fs.readFileSync(f, 'utf8'), '{"z":1}');
});

test('⑧ writeFileDurable — 풀리면 디스크에 있다 · 실패는 거절 · 뒤 본문 · 동기 쓰기가 푼다', async () => {
  const f = path.join(DIR, 'm.json');
  // 풀리는 순간 디스크에 그 본문
  await Q.writeFileDurable(f, '{"a":1}', { tag: 'q8' });
  assert.equal(fs.readFileSync(f, 'utf8'), '{"a":1}');
  // 대기 중 본문을 뒤 본문이 밀어내도 — 뒤 본문이 닿으면 풀린다(통째 본문)
  Q.writeFileQueued(f, '{"b":0}', { tag: 'q8' });          // 쓰는 중
  const pB = Q.writeFileDurable(f, '{"b":1}', { tag: 'q8' });   // 대기
  Q.writeFileQueued(f, '{"b":2}', { tag: 'q8' });          // 대기를 밀어낸다
  let doneAt = null; pB.then(() => { doneAt = fs.readFileSync(f, 'utf8'); });
  await pB; await new Promise((r) => setImmediate(r));
  assert.equal(doneAt, '{"b":2}', '밀려난 본문의 약속은 뒤 본문이 닿을 때 풀린다');
  // 동기 쓰기가 대기분을 무르면 — 그 동기 쓰기가 풀어 준다
  const pC = Q.writeFileDurable(f, '{"c":1}', { tag: 'q8' });
  Q.writeFileNowSync(f, '{"c":2}');
  await pC; assert.equal(fs.readFileSync(f, 'utf8'), '{"c":2}');
  // flushQueuedSync 가 푼다
  const pD = Q.writeFileDurable(f, '{"d":1}', { tag: 'q8' });
  assert.equal(Q.flushQueuedSync(f), 1);
  await pD; assert.equal(fs.readFileSync(f, 'utf8'), '{"d":1}');
  assert.equal(await Q.queuedIdle(), true);
  // 실패는 거절
  const blocker = path.join(DIR, 'notdir8'); fs.writeFileSync(blocker, 'x');
  const bad = path.join(blocker, 'x.json');
  const warn = console.warn; console.warn = () => {};
  try {
    await assert.rejects(Q.writeFileDurable(bad, '{}', { tag: 'q8' }), (e) => e.code === 'ENOTDIR' || e.code === 'EEXIST');
    // 동기 쓰기 실패도 거절로 전한다
    const pE = Q.writeFileDurable(bad, '{"e":1}', { tag: 'q8' });
    assert.throws(() => Q.writeFileNowSync(bad, '{"e":2}'));
    await assert.rejects(pE);
    assert.equal(await Q.queuedIdle(), true);
  } finally { console.warn = warn; }
  // 실패한 본문 뒤에 다음 본문이 대기 중이면 그 결과로 푼다 — 첫 쓰기를 실패시키고 뒤 본문은 성공시킨다
  const g = path.join(DIR, 'n.json');
  const realOpen = fs.promises.open; let failOnce = true;
  fs.promises.open = async (p2, ...rest) => { if (failOnce && String(p2).includes('.n.json.atmp-')) { failOnce = false; await new Promise((r) => setTimeout(r, 20)); throw Object.assign(new Error('EIO 흉내'), { code: 'EIO' }); } return realOpen.call(fs.promises, p2, ...rest); };
  console.warn = () => {};
  try {
    const pF = Q.writeFileDurable(g, '{"f":1}', { tag: 'q8' });   // 첫 쓰기 — 실패
    await new Promise((r) => setImmediate(r));
    Q.writeFileQueued(g, '{"f":2}', { tag: 'q8' });                 // 실패 시점에 대기 중 → 그것이 다시 쓴다
    await pF;
    assert.equal(fs.readFileSync(g, 'utf8'), '{"f":2}');
  } finally { fs.promises.open = realOpen; console.warn = warn; }
  assert.equal(failOnce, false, '실패를 실제로 만들었다');
  // 종료 뒤는 동기
  Q._markExitingForTest();
  try { const p = Q.writeFileDurable(f, '{"z":9}'); assert.equal(fs.readFileSync(f, 'utf8'), '{"z":9}'); await p; }
  finally { Q._resetQueuedWriteForTest(); }
});

// 비동기 rename 을 늦춰 '진행 중' 을 만든다(rename 전 — 임시 파일은 있다)
function slowRename(ms) {
  const real = fs.promises.rename;
  fs.promises.rename = async (...a) => { await new Promise((r) => setTimeout(r, ms)); return real.apply(fs.promises, a); };
  return () => { fs.promises.rename = real; };
}
const waitFor = async (pred, maxMs = 3000) => { const t0 = Date.now(); while (!pred()) { if (Date.now() - t0 > maxMs) return false; await new Promise((r) => setTimeout(r, 2)); } return true; };

test('⑨ 반증 F1 — 진행 중 쓰기를 무른 직후 종료 flush 가 돌아도 새 본문이 남는다', async () => {
  Q._resetQueuedWriteForTest();
  const f = path.join(DIR, 'f1.json');
  const undo = slowRename(60);
  try {
    Q.writeFileQueued(f, '{"old":1}', { tag: 'q9' });
    assert.ok(await waitFor(() => leftovers('f1.json').length > 0), '전제: 진행 중(임시 파일 있음)');
    Q.writeFileNowSync(f, '{"new":1}');
    assert.equal(Q.queuedData(f), undefined, '무른 진행 중 본문은 대기 본문이 아니다');
    assert.equal(Q.flushQueuedSync(f), 0, '쓸 것이 없다(옛 진행 중 본문을 고르지 않는다)');
    assert.equal(fs.readFileSync(f, 'utf8'), '{"new":1}');
    assert.equal(await Q.queuedIdle(), true);
    assert.equal(fs.readFileSync(f, 'utf8'), '{"new":1}', '늦게 끝난 스레드 풀 쓰기도 덮지 않는다');
  } finally { undo(); }
});

test('⑩ 종료 flush 는 진행 중(rename 전) 본문도 동기로 쓴다', async () => {
  Q._resetQueuedWriteForTest();
  const f = path.join(DIR, 'f10.json');
  const undo = slowRename(60);
  try {
    Q.writeFileQueued(f, '{"inflight":1}', { tag: 'q10' });
    assert.ok(await waitFor(() => leftovers('f10.json').length > 0), '전제: 진행 중');
    assert.equal(fs.existsSync(f), false, '전제: 아직 rename 전');
    assert.equal(Q.queuedData(f), '{"inflight":1}');
    assert.equal(Q.flushQueuedSync(f), 1);
    assert.equal(fs.readFileSync(f, 'utf8'), '{"inflight":1}', '프로세스가 곧 끝나도 진행 중 본문이 디스크에 있다');
    assert.equal(await Q.queuedIdle(), true);
    assert.deepEqual(leftovers('f10.json'), [], '임시 파일 없음');
  } finally { undo(); }
});

test('⑪ 조각 배열 본문 — 대기열 · 종료 flush · 동기 쓰기 모두 이어 붙인 내용', async () => {
  Q._resetQueuedWriteForTest();
  const f = path.join(DIR, 'parts.json');
  Q.writeFileQueued(f, [Buffer.from('{"a":'), '1', Buffer.from(',"한":"글"}')], { tag: 'q11' });
  assert.equal(await Q.queuedIdle(), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { a: 1, 한: '글' });
  const undo = slowRename(60);
  try {
    Q.writeFileQueued(f, ['{"b":', Buffer.from('2}')], { tag: 'q11' });
    assert.ok(await waitFor(() => leftovers('parts.json').length > 0));
    assert.equal(Q.flushQueuedSync(f), 1);
    assert.equal(fs.readFileSync(f, 'utf8'), '{"b":2}', '동기 flush 는 조각을 이어 붙여 쓴다');
  } finally { undo(); }
  Q.writeFileNowSync(f, [new Uint8Array([0x7b, 0x7d])]);
  assert.equal(fs.readFileSync(f, 'utf8'), '{}', '동기 쓰기도 조각 배열(TypedArray 조각 포함)');
  assert.equal(await Q.queuedIdle(), true);
});

test('⑫ keepOnFail · 동기 쓰기 실패 본문 보존(반증 F5 · F6)', async () => {
  Q._resetQueuedWriteForTest();
  const warn = console.warn; console.warn = () => {};
  const realOpen = fs.promises.open; let failNext = 0;
  fs.promises.open = async (p2, ...rest) => { if (failNext > 0 && String(p2).includes('.atmp-')) { failNext--; throw Object.assign(new Error('EIO 흉내'), { code: 'EIO' }); } return realOpen.call(fs.promises, p2, ...rest); };
  try {
    const keep = path.join(DIR, 'keep.json'); const drop = path.join(DIR, 'drop.json');
    failNext = 1; await assert.rejects(Q.writeFileDurable(keep, '{"k":1}', { tag: 'q12' }));
    assert.equal(Q.queuedData(keep), '{"k":1}', '기본 — 실패 본문을 든다');
    failNext = 1; await assert.rejects(Q.writeFileDurable(drop, '{"d":1}', { tag: 'q12', keepOnFail: false }));
    assert.equal(Q.queuedData(drop), undefined, 'keepOnFail:false — 들지 않는다(지난 결과 유지)');
    assert.equal(Q.flushQueuedSync(drop), 0);
    assert.equal(fs.existsSync(drop), false, '종료 flush 가 버린 본문을 쓰지 않는다');
    assert.equal(Q.flushQueuedSync(keep), 1);
    assert.equal(fs.readFileSync(keep, 'utf8'), '{"k":1}');
  } finally { fs.promises.open = realOpen; console.warn = warn; }
  // 동기 쓰기 실패(반증 F6 · 2차 G1) — 실패한 이 본문은 들지 않는다(부르는 쪽이 실패를 화면에 돌려주고 메모리를 되돌렸을 수 있다 — 종료 flush 가 쓰면 '실패라고 알린 저장' 이
  //   재시작 뒤 반영된다). 대신 무르기 전 대기 본문을 되살린다(대기분이 사라지지 않게). keepOnFail:true 는 이 본문을 든다(옵트인).
  const failNowSyncOnce = (name) => {
    const realOpenSync = fs.openSync; let armed = true;
    fs.openSync = function (p2, ...rest) { if (armed && String(p2).includes(`.${name}.tmp-`)) { armed = false; throw Object.assign(new Error('EIO 흉내'), { code: 'EIO' }); } return realOpenSync.call(fs, p2, ...rest); };
    return () => { fs.openSync = realOpenSync; return !armed; };
  };
  const g = path.join(DIR, 'nowfail.json');
  Q.writeFileQueued(g, '{"q":1}', { tag: 'q12' });
  let undo = failNowSyncOnce('nowfail.json');
  try { assert.throws(() => Q.writeFileNowSync(g, '{"user":2}'), /EIO/); } finally { assert.equal(undo(), true, '전제: 동기 쓰기를 실제로 실패시켰다'); }
  assert.equal(Q.queuedData(g), '{"q":1}', '무르기 전 대기 본문을 되살린다(실패한 동기 본문이 아니다)');
  assert.equal(Q.flushQueuedSync(g), 1);
  assert.equal(fs.readFileSync(g, 'utf8'), '{"q":1}', '실패라고 알린 본문은 디스크에 가지 않는다');
  assert.equal(await Q.queuedIdle(), true);
  assert.equal(fs.readFileSync(g, 'utf8'), '{"q":1}');
  // 무를 것이 없으면 아무것도 들지 않는다(로드 오류 중이라 대기열에 넣지 않던 쓰는 쪽 — vmclone 손상 상태)
  const h = path.join(DIR, 'nowfail2.json');
  undo = failNowSyncOnce('nowfail2.json');
  try { assert.throws(() => Q.writeFileNowSync(h, '{"user":3}'), /EIO/); } finally { assert.equal(undo(), true); }
  assert.equal(Q.queuedData(h), undefined);
  assert.equal(Q.flushQueuedSync(h), 0);
  assert.equal(fs.existsSync(h), false, '종료 flush 가 실패한 사용자 본문을 쓰지 않는다');
  // keep:false 대기 본문은 되살리지 않는다 · keepOnFail:true(옵트인)는 실패한 동기 본문을 든다
  Q.writeFileQueued(h, '{"idle":1}', { tag: 'q12', keepOnFail: false });
  undo = failNowSyncOnce('nowfail2.json');
  try { assert.throws(() => Q.writeFileNowSync(h, '{"user":4}'), /EIO/); } finally { assert.equal(undo(), true); }
  assert.equal(Q.queuedData(h), undefined, 'keep:false 본문은 되살리지 않는다');
  undo = failNowSyncOnce('nowfail2.json');
  try { assert.throws(() => Q.writeFileNowSync(h, '{"opt":5}', { keepOnFail: true }), /EIO/); } finally { assert.equal(undo(), true); }
  assert.equal(Q.queuedData(h), '{"opt":5}', '옵트인 — 실패한 동기 본문을 든다');
  assert.equal(Q.flushQueuedSync(h), 1);
  assert.equal(fs.readFileSync(h, 'utf8'), '{"opt":5}');
  assert.equal(await Q.queuedIdle(), true);
});

test('⑬ 스레드 풀 쓰기는 프로세스 전체에서 한 번에 하나', async () => {
  Q._resetQueuedWriteForTest();
  const realOpen = fs.promises.open; let open = 0; let maxOpen = 0;
  fs.promises.open = async (p2, ...rest) => {
    if (!String(p2).includes('.atmp-')) return realOpen.call(fs.promises, p2, ...rest);
    open++; maxOpen = Math.max(maxOpen, open);
    const fh = await realOpen.call(fs.promises, p2, ...rest);
    await new Promise((r) => setTimeout(r, 15));
    const close0 = fh.close.bind(fh); fh.close = async () => { open--; return close0(); };
    return fh;
  };
  try {
    for (let i = 0; i < 6; i++) Q.writeFileQueued(path.join(DIR, `io${i}.json`), `{"i":${i}}`, { tag: 'q13' });
    assert.equal(Q._ioStateForTest().slots, 1);
    assert.equal(await Q.queuedIdle(), true);
  } finally { fs.promises.open = realOpen; }
  assert.equal(maxOpen, 1, `동시에 연 임시 파일 수(${maxOpen})`);
  for (let i = 0; i < 6; i++) assert.equal(fs.readFileSync(path.join(DIR, `io${i}.json`), 'utf8'), `{"i":${i}}`);
  assert.deepEqual(Q._ioStateForTest(), { busy: 0, waiting: 0, slots: 1 }, '자리를 모두 돌려준다');
});

test('⑭ 2차 G2 — 실패 본문 뒤에 새 본문이 닿으면 종료 flush 는 쓰지 않는다(옛 실패 본문이 새 본문을 덮지 않는다)', async () => {
  Q._resetQueuedWriteForTest();
  const warn = console.warn; console.warn = () => {};
  const realOpen = fs.promises.open; let failNext = 0;
  fs.promises.open = async (p2, ...rest) => { if (failNext > 0 && String(p2).includes('.atmp-')) { failNext--; throw Object.assign(new Error('EIO 흉내'), { code: 'EIO' }); } return realOpen.call(fs.promises, p2, ...rest); };
  try {
    const f = path.join(DIR, 'g2.json');
    // (a) 실패 → 대기열 성공
    failNext = 1; Q.writeFileQueued(f, '{"v":"old-failed"}', { tag: 'q14' });
    assert.equal(await Q.queuedIdle(), true);
    assert.equal(Q.queuedData(f), '{"v":"old-failed"}', '전제: 실패 본문을 들고 있다');
    Q.writeFileQueued(f, '{"v":"new"}', { tag: 'q14' });
    assert.equal(await Q.queuedIdle(), true);
    assert.equal(Q.flushQueuedSync(f), 0, '쓸 것이 없다');
    assert.equal(fs.readFileSync(f, 'utf8'), '{"v":"new"}');
    // (b) 실패 → 동기 쓰기 성공
    failNext = 1; Q.writeFileQueued(f, '{"v":"old-failed2"}', { tag: 'q14' });
    assert.equal(await Q.queuedIdle(), true);
    assert.equal(Q.queuedData(f), '{"v":"old-failed2"}', '전제');
    Q.writeFileNowSync(f, '{"v":"now"}');
    assert.equal(Q.flushQueuedSync(f), 0, '쓸 것이 없다');
    assert.equal(fs.readFileSync(f, 'utf8'), '{"v":"now"}');
  } finally { fs.promises.open = realOpen; console.warn = warn; }
});

test('⑮ 2차 G3 — 큰 파일이 자리를 쥔 동안 같은 파일에 온 본문은 마지막 것만 한 번 쓴다', async () => {
  Q._resetQueuedWriteForTest();
  const realOpen = fs.promises.open; const opened = [];
  fs.promises.open = async (p2, ...rest) => {
    const fh = await realOpen.call(fs.promises, p2, ...rest);
    if (String(p2).includes('.atmp-')) { opened.push(path.basename(String(p2)).split('.atmp-')[0]); if (String(p2).includes('.big.json.')) await new Promise((r) => setTimeout(r, 60)); }
    return fh;
  };
  const got = [];
  try {
    const big = path.join(DIR, 'big.json'); const small = path.join(DIR, 'small.json');
    Q.writeFileQueued(big, '{"big":1}', { tag: 'q15' });
    assert.ok(await waitFor(() => opened.includes('.big.json')), '전제: 큰 파일이 자리를 쥐었다');
    Q.writeFileQueued(small, '{"s":1}', { tag: 'q15', onResult: (e) => got.push(['s1', e ? 'ERR' : null]) });
    await new Promise((r) => setTimeout(r, 5));   // small 의 펌프가 자리 대기에 들어간다(s1 을 집은 채)
    const p = Q.writeFileDurable(small, '{"s":2}', { tag: 'q15' });
    Q.writeFileQueued(small, '{"s":3}', { tag: 'q15', onResult: (e) => got.push(['s3', e ? 'ERR' : null]) });
    await p;
    assert.equal(fs.readFileSync(small, 'utf8'), '{"s":3}', '내구 대기는 더 새 본문이 닿으면 풀린다');
    assert.equal(await Q.queuedIdle(), true);
  } finally { fs.promises.open = realOpen; }
  assert.equal(opened.filter((x) => x === '.small.json').length, 1, `작은 파일은 한 번만 썼다(${JSON.stringify(opened)})`);
  assert.deepEqual(got, [['s3', null]], '자리를 기다리다 밀린 s1 은 쓰지도 알리지도 않는다');
  // 자리를 기다리는 동안 동기 쓰기가 무르고(세대가 바뀜) 그 뒤 새 본문이 오면 — 무른 펌프 회차가 새 본문을 집어 버리지 않는다(집으면 쓰지 못해 잃는다)
  Q._resetQueuedWriteForTest();
  const realOpen2 = fs.promises.open; let bigOpen = false;
  fs.promises.open = async (p2, ...rest) => { const fh = await realOpen2.call(fs.promises, p2, ...rest); if (String(p2).includes('.big2.json.atmp-')) { bigOpen = true; await new Promise((r) => setTimeout(r, 60)); } return fh; };
  try {
    const big2 = path.join(DIR, 'big2.json'); const small2 = path.join(DIR, 'small2.json');
    Q.writeFileQueued(big2, '{"big":2}', { tag: 'q15' });
    assert.ok(await waitFor(() => bigOpen), '전제: 큰 파일이 자리를 쥐었다');
    Q.writeFileQueued(small2, '{"t":1}', { tag: 'q15' });
    await new Promise((r) => setTimeout(r, 5));   // t1 을 집은 채 자리 대기
    Q.writeFileNowSync(small2, '{"t":2}');         // 무른다
    Q.writeFileQueued(small2, '{"t":3}', { tag: 'q15' });   // 무른 뒤 온 새 본문
    assert.equal(await Q.queuedIdle(), true);
    assert.equal(fs.readFileSync(small2, 'utf8'), '{"t":3}', '무른 뒤 온 본문이 디스크에 닿는다');
  } finally { fs.promises.open = realOpen2; }
});
