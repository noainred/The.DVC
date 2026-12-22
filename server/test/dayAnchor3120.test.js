import './_isolateConfig.js';
/**
 * test/dayAnchor3120.test.js — 시험용 시계 도구(_dayAnchor.js)의 불변조건.
 * 하루 경계(포탈 날 = util/dayKey) 앞뒤 어느 시각에서 시작해도: 늘 과거(미래로 옮기지 않는다) · 옮긴 시각에서 1시간 앞까지가 같은 날 · 다음 경계까지 여유.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayIndex, dayStartMs } from '../src/util/dayKey.js';
import { holdClockAwayFromDayEdge, recentAwayFromDayStart } from './_dayAnchor.js';

const MIN = 60_000; const real = Date.now;
const EDGE = dayStartMs(dayIndex(real()));   // 오늘(포탈 날)의 시작 — 아래는 이 경계에서 떨어진 고정 거리로만 본다
const AT = [-10 * MIN - 1, -10 * MIN, -9 * MIN, -1, 0, 1, 5_000, 30_000, 150_000, 58 * MIN, 69 * MIN, 70 * MIN - 1, 70 * MIN, 12 * 60 * MIN];

test('holdClockAwayFromDayEdge — 경계 근처면 과거로 옮기고, 옮긴 시각의 앞 1시간은 같은 날이다', () => {
  for (const d of AT) {
    const now = EDGE + d; let at; let off;
    try { Date.now = () => now; off = holdClockAwayFromDayEdge(); at = Date.now(); } finally { Date.now = real; }
    assert.equal(at, now - off, `경계 ${d}ms — 돌려준 값만큼 옮긴다`);
    assert.ok(off >= 0, `경계 ${d}ms — 미래로 옮기지 않는다`);
    assert.equal(dayIndex(at), dayIndex(at - 60 * MIN), `경계 ${d}ms — 최근 1시간 표본이 모두 그 날 행이다`);
    assert.ok(dayStartMs(dayIndex(at) + 1) - at >= 10 * MIN, `경계 ${d}ms — 심은 뒤 조회하기 전에 날이 바뀌지 않게 10분 여유`);
    if (d >= 70 * MIN || d < -10 * MIN) assert.equal(off, 0, `경계 ${d}ms — 멀면 손대지 않는다`);
  }
});

test('holdClockAwayFromDayEdge — 옮긴 시계도 계속 간다 · recentAwayFromDayStart 는 과거이고 앞 10분이 같은 날', () => {
  try {
    let t = EDGE + 1_000; Date.now = () => t; holdClockAwayFromDayEdge(); const a = Date.now(); t += 700; assert.equal(Date.now() - a, 700);
  } finally { Date.now = real; }
  for (const d of AT) { const r = recentAwayFromDayStart(EDGE + d); assert.ok(r <= EDGE + d); assert.equal(dayIndex(r), dayIndex(r - 10 * MIN)); }
});
