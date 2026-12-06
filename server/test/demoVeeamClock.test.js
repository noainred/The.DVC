/**
 * test/demoVeeamClock.test.js — 데모 Veeam 목(mock/demo/veeam.js)의 시각 규칙(2026-12-07 CI 실패 — secResidual1127DemoLogs ③ M-3).
 *
 * 그전 판은 마지막 백업 완료를 `Math.min(now - 60_000, 시작 + 소요)` 로 만들어 백업 창(UTC 16:00~18:35 = KST 01:00~03:35)에서
 * 요청마다 값이 바뀌었다 — 관리자 · 데모 응답을 몇 ms 차이로 받아 대조하는 시험이 그 시간대 CI 에서만 실패했다(lastBackup 13ms 차이).
 * 시작이 미래 · 끝이 시작보다 앞서는 값도 나왔다. 여기서는 하루를 분 단위로 훑어 다음을 고정한다:
 *  ① 값은 예정 시각의 경계에서만 바뀐다 — 분 가운데(+30초)와 13ms 뒤의 결과가 같다(10분 칸 · 하루 경계는 그 사이에 없다).
 *  ② 마지막 완료(lb)는 지금 이전 · 하루 안 · 시작 + 소요 = 끝(lastRun · lrs · lrt 와 맞는다) · 다음 실행(nr)은 지금 뒤 · 하루 안.
 *  ③ VM 하나의 lb · nr 은 하루 동안 정확히 두 값(어제 · 오늘 실행)이다.
 *  ④ 상세 창(demoVeeamDetail)도 같은 값 — lastBackup · lastTask · 복원 지점 최신 · 다음 실행 · 백업 파일.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';
import { demoVeeamMatch, demoVeeamDetail } from '../src/mock/demo/veeam.js';

const MIN = 60_000;
const DAY = 86_400_000;
// 기준 시각: 실제 시각을 UTC 하루 경계로 떨어뜨려 고정(docs/rules/common.md) — 이틀 전 하루(00:00~24:00 UTC)를 훑는다.
const D = Math.floor(Date.now() / DAY) * DAY - 2 * DAY;
const VC = 'vc-clock';
const VMS = Array.from({ length: 240 }, (_, i) => ({
  id: `${VC}:vm-${i}`, vcenterId: VC, name: `vm-${i}`, folder: i % 3 ? 'Prod/App' : '', powerState: i % 5 ? 'POWERED_ON' : 'POWERED_OFF',
}));
const PTS = Array.from({ length: 24 * 60 }, (_, k) => D + k * MIN + 30_000);   // 분 가운데 — 10분 칸 · 하루 경계가 (t, t+13ms] 에 들지 않는다
const WINDOW = (t) => { const h = (t - D) / 3_600_000; return h >= 16 && h < 18 + 35 / 60; };   // UTC 16:00~18:35(예전 판이 흔들리던 구간)

test('① 같은 화면을 몇 ms 차이로 두 번 불러도 값이 같다(하루 전체 · 분 가운데 + 13ms)', () => {
  const bad = [];
  for (const t of PTS) {
    const a = demoVeeamMatch(VC, VMS, t); const b = demoVeeamMatch(VC, VMS, t + 13);
    if (JSON.stringify(a) !== JSON.stringify(b)) bad.push(new Date(t).toISOString().slice(11, 19));
  }
  assert.deepEqual(bad, [], `값이 지금 시각에 따라 바뀐 분: ${bad.slice(0, 8).join(' ')}${bad.length > 8 ? ` … 외 ${bad.length - 8}` : ''}`);
});

test('② 마지막 완료는 지금 이전 · 하루 안 · 시작 + 소요 = 끝 · 다음 실행은 지금 뒤 · 하루 안', () => {
  let n = 0; let inWin = 0; let yesterdayInWin = 0;
  for (const t of PTS) {
    const { byVm } = demoVeeamMatch(VC, VMS, t);
    for (const [id, m] of Object.entries(byVm)) {
      n += 1;
      const at = `${id} @${new Date(t).toISOString()}`;
      assert.ok(Number.isFinite(m.lb) && m.lb <= t, `${at} lb ${m.lb} 가 지금 뒤`);
      assert.ok(t - m.lb < DAY, `${at} 마지막 완료가 하루를 넘었다(${t - m.lb}ms)`);
      const dur = m.lb - m.lastRun;
      assert.ok(dur >= 5 * MIN && dur < 95 * MIN && dur % MIN === 0, `${at} 끝 - 시작 = ${dur}ms(소요 5~94분이어야)`);
      if ('lrs' in m) { assert.equal(m.lrs, m.lastRun, at); assert.equal(m.lrt, m.lb, at); }
      assert.ok(m.nr > t && m.nr - t <= DAY, `${at} 다음 실행 ${m.nr} 이 지금 뒤 하루 안이 아니다`);
      assert.ok(m.nr > m.lastRun + DAY - 1, `${at} 다음 실행이 마지막 완료 실행보다 하루 이상 뒤`);
      if (WINDOW(t)) { inWin += 1; if (t - m.lb > 12 * 3_600_000) yesterdayInWin += 1; }
    }
  }
  assert.ok(n > 1000 && inWin > 100, `훑은 항목 ${n} · 창 안 ${inWin}`);
  // 창 안에서 '아직 안 끝난 오늘 실행' 의 VM 은 어제 실행이 마지막 완료다(예전 판은 지금 - 60초로 만들었다)
  assert.ok(yesterdayInWin > 0, '창 안에서 어제 실행이 마지막 완료인 VM 이 있어야 이 시험이 그 구간을 본다');
});

test('③ VM 하나의 마지막 완료 · 다음 실행은 하루 동안 정확히 두 값(어제 · 오늘 실행)', () => {
  const lb = new Map(); const nr = new Map();
  for (const t of PTS) {
    for (const [id, m] of Object.entries(demoVeeamMatch(VC, VMS, t).byVm)) {
      if (!lb.has(id)) { lb.set(id, new Set()); nr.set(id, new Set()); }
      lb.get(id).add(m.lb); nr.get(id).add(m.nr);
    }
  }
  assert.ok(lb.size > 100, `대상 VM ${lb.size}`);
  const off = [...lb].filter(([, s]) => s.size !== 2).map(([id, s]) => `${id}:${s.size}`);
  assert.deepEqual(off, [], `마지막 완료 값의 개수가 2 가 아닌 VM: ${off.slice(0, 6).join(' ')}`);
  const offN = [...nr].filter(([, s]) => s.size !== 2).map(([id, s]) => `${id}:${s.size}`);
  assert.deepEqual(offN, [], `다음 실행 값의 개수가 2 가 아닌 VM: ${offN.slice(0, 6).join(' ')}`);
});

test('④ 상세 창도 배지와 같은 값 · 몇 ms 차이로 두 번 불러도 같다(수집 시각 ts 만 다르다)', () => {
  let n = 0;
  for (const t of PTS.filter((_, k) => k % 7 === 0)) {
    const { byVm } = demoVeeamMatch(VC, VMS, t);
    for (const vm of VMS) {
      const m = byVm[vm.id]; const d = demoVeeamDetail(VC, vm, t);
      if (!m) { assert.equal(d, null, vm.id); continue; }
      n += 1;
      const at = `${vm.id} @${new Date(t).toISOString()}`;
      assert.equal(d.lastBackup, m.lb, at); assert.equal(d.lastTask.end, m.lb, at); assert.equal(d.lastTask.start, m.lastRun, at);
      assert.equal(d.lastTask.durationSec * 1000, m.lb - m.lastRun, at);
      assert.equal(d.restorePoints.latest, m.lastRun, at); assert.ok(d.restorePoints.latest <= t, at);
      assert.equal(d.backups[0].lastFile, m.lb, at); assert.equal(d.jobs[0].lastRun, m.lastRun, at); assert.equal(d.jobs[0].nextRun, m.nr, at);
      const strip = (x) => JSON.stringify({ ...x, servers: x.servers.map(({ ts, ...s }) => s) });
      assert.equal(strip(demoVeeamDetail(VC, vm, t + 13)), strip(d), at);
    }
  }
  assert.ok(n > 1000, `대조 ${n}`);
});

test('⑤ 소스 고정 — 마지막 백업을 지금 시각으로 자르지 않는다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/mock/demo/veeam.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(src, /Math\.min\(\s*now\s*-/);
});
