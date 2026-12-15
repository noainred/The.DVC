/**
 * 과부하 보호 R2(설계 docs/design/cpu-stability — 사용자 신고 'node 한 프로세스 CPU 가 상시 높다', 2026-12-16) 회귀.
 *  - 판정(nextState): 5초 평균 · 히스테리시스
 *  - 미루기(deferDecision): 과부하일 때만 · **시한 min(주기 × 2, 10분)** 을 넘으면 실행 · 시작 전에는 절대 미루지 않는다
 *  - startAdaptiveTimer: load:'defer' 만 미룬다(기본은 예전 그대로)
 *  - opt-in 폴러 목록 고정 — 운영 판단(수집 · 엣지 · 알람 · 장비 상태 · 백업 · 메일) 폴러가 동의하지 않았는지
 *  - 멈춤 자동 재시작은 기본 꺼짐
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const g = await import('../src/util/loadGovernor.js');
const { startAdaptiveTimer } = await import('../src/util/adaptiveTimer.js');
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

test('nextState — 진입은 기준 이상, 이탈은 기준 − 10 미만(흔들림 방지), 바쁨은 기준 − 20', () => {
  const cfg = { overloadPct: 90 };
  assert.equal(g.nextState('ok', 95, cfg), 'overload');
  assert.equal(g.nextState('overload', 85, cfg), 'overload');   // 히스테리시스
  assert.equal(g.nextState('overload', 79, cfg), 'busy');
  assert.equal(g.nextState('ok', 75, cfg), 'busy');
  assert.equal(g.nextState('busy', 30, cfg), 'ok');
  assert.equal(g.nextState('busy', NaN, cfg), 'busy');           // 못 읽은 표본은 상태를 바꾸지 않는다
});

test('시작 전에는 절대 미루지 않는다(테스트 · 도구 스크립트에 영향 없음)', () => {
  g._resetLoadGovernorForTest({ start: false });
  for (let i = 0; i < 5; i++) g.feedLoadSample(100);
  assert.equal(g.loadState(), 'ok');
  assert.equal(g.deferDecision('x', 60_000).defer, false);
});

test('deferDecision — 과부하일 때만 미루고, 연속 시한 min(주기 × 2, 10분)을 넘으면 실행한다', () => {
  g._resetLoadGovernorForTest();
  const T = 1_000_000;
  assert.equal(g.deferDecision('p', 60_000, T).defer, false);     // 정상
  for (let i = 0; i < 5; i++) g.feedLoadSample(99, T);
  assert.equal(g.loadState(), 'overload');
  const a = g.deferDecision('p', 60_000, T);
  assert.deepEqual(a, { defer: true, retryMs: 30_000 });
  assert.equal(g.deferDecision('p', 60_000, T + 119_000).defer, true);
  const f = g.deferDecision('p', 60_000, T + 120_000);              // 1분 주기 → 시한 2분
  assert.deepEqual(f, { defer: false, forced: true });
  assert.equal(g.deferDecision('p', 60_000, T + 121_000).defer, true);   // 다시 미루기 시작(새 시한)
  // 긴 주기는 10분 상한
  assert.equal(g.deferDecision('long', 3_600_000, T).defer, true);
  assert.equal(g.deferDecision('long', 3_600_000, T + 600_000).forced, true);
  // 짧은 주기의 재시도는 하한 5초
  assert.equal(g.deferDecision('short', 1_000, T).retryMs, 5_000);
  // 주기를 못 읽으면 시한 10분 · 재시도 30초
  assert.equal(g.deferDecision('nan', null, T).retryMs, 30_000);
  // 과부하가 풀리면 미루는 중을 푼다
  for (let i = 0; i < 5; i++) g.feedLoadSample(10, T);
  assert.equal(g.deferDecision('p', 60_000, T + 130_000).defer, false);
  const st = g.loadGovernorStatus();
  const p = st.pollers.find((x) => x.name === 'p');
  assert.equal(p.deferringSince, null);
  assert.equal(p.forced, 1);
  assert.ok(p.deferred >= 3);
  assert.equal(st.overloadEpisodes, 1);
});

test('startAdaptiveTimer — load:defer 만 과부하에 미루고, 기본은 그대로 실행한다', async () => {
  g._resetLoadGovernorForTest();
  for (let i = 0; i < 5; i++) g.feedLoadSample(99);
  let a = 0; let b = 0;
  const ta = startAdaptiveTimer(() => 60_000, () => { a += 1; }, { firstDelayMs: 0, name: 'defer-me', load: 'defer' });
  const tb = startAdaptiveTimer(() => 60_000, () => { b += 1; }, { firstDelayMs: 0, name: 'plain' });
  await new Promise((r) => setTimeout(r, 1_300));
  ta.stop(); tb.stop();
  assert.equal(a, 0, 'opt-in 폴러는 과부하에 이번 틱을 미룬다');
  assert.equal(b, 1, '동의하지 않은 폴러는 예전처럼 실행한다');
  assert.equal(g.loadGovernorStatus().pollers.find((x) => x.name === 'defer-me').deferred, 1);
  g._resetLoadGovernorForTest({ start: false });
});

test('opt-in 폴러 목록 고정 — 이력 · 추이 적재류만(운영 판단 폴러는 동의하지 않는다)', () => {
  const allowed = new Set(['sanswitch/perfPoller.js', 'vmdns/poller.js', 'vmseries/poller.js', 'curuser/poller.js', 'horizon/sessionPoller.js', 'xferspeed/poller.js']);
  const found = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js') && /load:\s*'defer'/.test(stripComments(fs.readFileSync(p, 'utf8')))) found.push(path.relative(SRC, p));
    }
  };
  walk(SRC);
  const users = found.filter((f) => f !== 'util/adaptiveTimer.js');
  assert.deepEqual(users.sort(), [...allowed].sort(), `새 opt-in 은 이 목록과 설계 문서(cpu-stability R2)에 사유를 함께 적을 것: ${users}`);
});

test('멈춤 자동 재시작은 기본 꺼짐(STALL_RESTART_MIN 이 있을 때만) · 빈 값을 하한으로 승격하지 않는다', () => {
  const src = fs.readFileSync(path.join(SRC, 'perf/stallWatch.js'), 'utf8');
  assert.match(src, /Number\(process\.env\.STALL_RESTART_MIN\) > 0 \? Math\.min\(120, Math\.max\(2, Number\(process\.env\.STALL_RESTART_MIN\)\)\) \* 60_000 : 0/);
  assert.match(src, /restartMs > 0 && !restartIssued/);
});

test('기동 순서 — 과부하 판정과 CPU 창 계측이 index.js 에서 시작된다', () => {
  const idx = stripComments(fs.readFileSync(path.join(SRC, 'index.js'), 'utf8'));
  assert.match(idx, /startLoadGovernor\(\);/);
  const lag = stripComments(fs.readFileSync(path.join(SRC, 'util/loopLag.js'), 'utf8'));
  assert.match(lag, /createCpuSampler\(\)/);
  assert.match(lag, /onCpuWindow\(w\)/);
});
