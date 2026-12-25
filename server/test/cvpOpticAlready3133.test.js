/**
 * test/cvpOpticAlready3133.test.js — v3.136 시안 대조 결함 B18(CVP › 광신호 › 추세 · docs/design/cvp-network-features ⑮).
 *
 * 재현: 이미 주의 임계 이하인 광모듈은 주의 예측(trend.forecast)이 'already' 로 끝나 기울기를 계산하지 않는다 — 행의 perMonth 가 null 이라 변화 칸이 '—',
 *   장애 임계 도달 예상(faultEta)은 응답에 있었지만 화면 글(cvpNetText.opticTrendText)이 'already' 에서 바로 끝나 보이지 않았다. 가장 위험한 행의 정보가 빠졌다.
 * 고정: 그 행은 같은 점으로 낸 장애 예측(ff)의 기울기 · 상태(faultState)를 싣고, 'already' 행끼리는 장애에 먼저 닿는 것이 앞이다.
 *   장애 예측이 기록 부족이면 기울기도 null(지어내지 않는다). 'already' 가 아닌 행은 예전 그대로(faultState 없음 · 주의 예측 기울기).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const OT = await import('../src/cvp/opticstrend.js');
const DAY = 86_400_000;
const NOW = Math.floor(Date.now() / DAY) * DAY + 12 * 3_600_000;   // 실제 시각에서 날 경계로 떨어뜨려 고정(docs/rules/common.md)
const key = (intf) => `\u0000c1\u0000S1\u0000${intf}`;
const names = new Map([['\u0000c1\u0000S1', { hostname: 'sw1' }]]);
/** n 일 동안 start 에서 하루 step dB 씩 — [ts, 최저 Rx, 최고 Rx] */
const line = (n, start, step) => Array.from({ length: n }, (_, i) => [NOW - (n - 1 - i) * DAY, start + i * step, -2]);
const run = (series) => OT.opticTrends({ series: new Map(series.map(([i, p]) => [key(i), p])), names, warnDbm: -10, faultDbm: -14, now: NOW });

test('B18: 이미 주의 이하 · 내려가는 중 — 장애 예측의 기울기 · 상태 · 날짜를 싣는다', () => {
  const t = run([['Et1', line(20, -10.2, -0.1)]]);   // 마지막 -12.1 dBm · 하루 -0.1 dB → 장애(-14)까지 약 19일
  const r = t.rows[0];
  assert.equal(r.state, 'already');
  assert.equal(r.faultState, 'eta');
  assert.ok(Number.isFinite(r.faultEta) && r.faultEta > NOW, 'faultEta 는 앞날');
  assert.ok(r.perMonth != null && Math.abs(r.perMonth - -3) < 0.05, `perMonth ≈ -3 dB/월 (실제 ${r.perMonth})`);
  assert.equal(r.warnEta, null);
});

test('B18: 이미 주의 이하 · 평평 — faultState flat · 기울기 0 근처(— 가 아니다)', () => {
  const r = run([['Et1', line(20, -11, 0)]]).rows[0];
  assert.equal(r.state, 'already');
  assert.equal(r.faultState, 'flat');
  assert.ok(r.perMonth != null && Math.abs(r.perMonth) < 1e-9);
});

test('반증 M2: 장비가 주의 임계만 준 광모듈(faultDbm null) — faultState nolimit(더 내려가지 않음이 아니다) · 기울기는 잰 값', () => {
  const limits = new Map([[key('Et1'), { basis: 'device', warnDbm: -10, faultDbm: null }]]);
  const t = OT.opticTrends({ series: new Map([[key('Et1'), line(20, -10.2, -0.1)]]), names, warnDbm: -10, faultDbm: -14, now: NOW, limits });
  const r = t.rows[0];
  assert.equal(r.state, 'already');
  assert.equal(r.faultState, 'nolimit', `faultState (실제 ${r.faultState})`);
  assert.equal(r.faultEta, null);
  assert.ok(r.perMonth != null && Math.abs(r.perMonth - -3) < 0.05, `perMonth ≈ -3 dB/월 — 실제로 잰 기울기 (실제 ${r.perMonth})`);
  // 포탈 임계(장애 -14)를 쓰는 행은 그대로 eta
  const p = run([['Et1', line(20, -10.2, -0.1)]]).rows[0];
  assert.equal(p.faultState, 'eta');
});

test('B18: 이미 주의 이하 · 기록 부족 — 기울기를 지어내지 않는다', () => {
  const r = run([['Et1', line(5, -11, -0.2)]]).rows[0];
  assert.equal(r.state, 'already');
  assert.equal(r.faultState, 'short');
  assert.equal(r.perMonth, null);
  assert.equal(r.faultEta, null);
});

test('B18: already 행끼리는 장애에 먼저 닿는 것이 앞(지금 값이 더 높아도)', () => {
  const t = run([
    ['Slow', line(20, -12.5, -0.01)],   // 지금 -12.69 · 아주 천천히 — 장애까지 오래
    ['Fast', line(20, -10.1, -0.1)],    // 지금 -12.0 · 빠르게 — 장애까지 약 20일
  ]);
  assert.deepEqual(t.rows.map((x) => x.intf), ['Fast', 'Slow']);
  assert.ok(t.rows.every((x) => x.state === 'already'));
});

test('B18: already 가 아닌 행은 예전 그대로 — faultState 없음 · 주의 예측 기울기', () => {
  const t = run([['Eta', line(30, -6, -0.1)], ['Fault', line(20, -14.2, -0.05)]]);
  const by = Object.fromEntries(t.rows.map((x) => [x.intf, x]));
  assert.equal(by.Eta.state, 'eta');
  assert.equal('faultState' in by.Eta, false);
  assert.ok(Math.abs(by.Eta.perMonth - -3) < 0.05);
  assert.equal(by.Fault.state, 'alreadyFault');
  assert.equal('faultState' in by.Fault, false);
  assert.equal(by.Fault.perMonth, null, '이미 장애 이하는 예전처럼 기울기 없음(이 수정의 범위 밖 — 시안도 장애 이하 행은 예상 없음)');
});

test('B18: 비동기 판본(요청 경로)도 같은 결과', async () => {
  const series = new Map([[key('Et1'), line(20, -10.2, -0.1)]]);
  const a = OT.opticTrends({ series, names, warnDbm: -10, faultDbm: -14, now: NOW });
  const b = await OT.opticTrendsAsync({ series, names, warnDbm: -10, faultDbm: -14, now: NOW });
  assert.deepEqual(b, a);
});
