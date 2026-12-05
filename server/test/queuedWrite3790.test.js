import './_isolateConfig.js';
/**
 * v3.79 3차 — 주기 상태 파일의 대기열 원자 쓰기(util/queuedWrite.js) 회귀 고정(2026-12-04 주 스레드 fsync 전수 측정: 상태 파일 동기 쓰기 205~699ms 멈춤).
 *   ① 주 스레드는 기다리지 않는다 · 잦은 저장은 마지막 본문만(중간은 건너뛴다) · 내용은 마지막 본문
 *   ② 동기 쓰기(writeFileNowSync)가 대기 · 진행 중 쓰기를 무른다 — 옛 본문이 새 본문을 덮지 않는다 · 임시 파일을 남기지 않는다
 *   ③ flushQueuedSync — 대기 본문을 지금 동기로 · 종료 flush 뒤 저장은 동기
 *   ④ 실패는 던지지 않는다(경고 · 실패 본문은 종료 flush 가 다시) · 본문 형식 오류는 부르는 자리에서 던진다
 *   ⑤ 다른 pid 가 남긴 '.atmp-' 임시 파일을 첫 쓰기 때 치운다 · queuedData 는 아직 디스크에 없는 본문을 준다
 *   ⑥ rename 직전 경합 — 동기 쓰기가 임시 파일을 지운 뒤 스레드 풀 rename 이 ENOENT 로 실패해도 실패로 세지 않고 옛 본문을 '실패 본문' 으로
 *      들지 않는다(들면 종료 flush 가 새 본문을 옛 본문으로 덮는다 — 변이 no-superseded-guard 가 살아남아 추가)
 *   ⑦ onResult — 디스크에 닿은 본문은 null · 실패는 오류 · 건너뛴 본문 · 무른 본문은 알리지 않는다 · 종료 flush 뒤 저장도 알린다(던지지 않는다)
 *   ⑧ writeFileDurable — 풀릴 때 디스크에 그 본문(또는 뒤 본문)이 있다 · 실패는 거절(뒤 본문이 있으면 그 결과) · 동기 쓰기 · flush 가 풀어 준다 · 종료 뒤는 동기
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const Q = await import('../src/util/queuedWrite.js');
const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'qwrite-'));
test.after(() => { Q._resetQueuedWriteForTest(); fs.rmSync(DIR, { recursive: true, force: true }); });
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
  for (const bad of [undefined, null, { a: 1 }, ['x']]) {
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
  Q.writeFileQueued(f, '{"a":1}', { tag: 'q7', onResult: cb('a') });
  Q.writeFileQueued(f, '{"b":1}', { tag: 'q7', onResult: cb('b') });   // a 가 쓰는 동안 대기
  Q.writeFileQueued(f, '{"c":1}', { tag: 'q7', onResult: cb('c') });   // b 를 밀어낸다
  assert.equal(await Q.queuedIdle(), true);
  assert.deepEqual(got, [['a', null], ['c', null]], '건너뛴 b 는 알리지 않는다');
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
