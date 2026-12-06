/**
 * test/demoVeeamClock.test.js — 데모 Veeam 목(mock/demo/veeam.js)의 시각 규칙(2026-12-07 CI 실패 — secResidual1127DemoLogs ③ M-3).
 *
 * 그전 판은 마지막 백업 완료를 `Math.min(now - 60_000, 시작 + 소요)` 로 만들어 백업 창(UTC 16:00~18:35 = KST 01:00~03:35)에서
 * 요청마다 값이 바뀌었다 — 관리자 · 데모 응답을 몇 ms 차이로 받아 대조하는 시험이 그 시간대 CI 에서만 실패했다(lastBackup 13ms 차이).
 * 시작이 미래 · 끝이 시작보다 앞서는 값도 나왔다. 값이 바뀌어도 되는 곳은 셋뿐이다 — 10분 칸(백업 중 · 진행률) · VM 의 예정 시작(다음 실행) ·
 * VM 의 백업 끝(마지막 완료). 여기서 고정한다:
 *  ① 분 경계를 넘지 않는 표본 쌍(분 안의 위치 · 간격을 정렬하지 않는다 — 13ms · 1초 · 5초 · 6초)에서 VM 하나의 값이 바뀐 쌍은 하루 두 번(예정 시작 · 끝)을 넘지 않는다.
 *     반증(2026-12-07): 첫 판은 표본을 모두 '분 + 30.000초' 와 13ms 뒤로만 잡아 초 단위로 지금 시각에 의존하는 변이를 원리상 놓쳤다.
 *  ② 마지막 완료는 지금 이전 · 하루 안 · 시작 + 소요 = 끝(lastRun · lrs · lrt 와 맞는다) · 다음 실행은 지금 뒤 · 하루 안 · 시작은 매일 UTC 16:00~17:00(KST 01:00~02:00).
 *  ③ VM 하나의 마지막 완료 · 다음 실행은 하루 동안 정확히 두 값 · 백업 중 · 진행률은 10분 칸 안에서 같다(분마다 정렬하지 않은 표본).
 *  ④ 상세 창(demoVeeamDetail)도 배지와 같은 값 — lastBackup · lastTask · 복원 지점(최신 · 가장 오래된 · 최근 목록) · 다음 실행 · 백업 파일.
 *  ⑤ 경계는 정확히 그 ms 에 있다 — 예정 시작 1ms 전/그때 · 끝 1ms 전/그때.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';
import { demoVeeamMatch, demoVeeamDetail } from '../src/mock/demo/veeam.js';

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
// 기준 시각: 실제 시각을 UTC 하루 경계로 떨어뜨려 고정(docs/rules/common.md) — 이틀 전 하루(00:00~24:00 UTC)를 훑는다.
const D = Math.floor(Date.now() / DAY) * DAY - 2 * DAY;
const VC = 'vc-clock';
const VMS = Array.from({ length: 240 }, (_, i) => ({
  id: `${VC}:vm-${i}`, vcenterId: VC, name: `vm-${i}`, folder: i % 3 ? 'Prod/App' : '', powerState: i % 5 ? 'POWERED_ON' : 'POWERED_OFF',
}));
const PTS = Array.from({ length: 24 * 60 }, (_, k) => D + k * MIN + 30_000);
// 정렬하지 않은 표본 쌍: 분 안의 위치는 500~53,499ms 를 서로소 보폭으로 · 간격은 네 가지. t + 간격이 다음 분을 넘지 않는다(10분 칸 · 하루 경계를 사이에 두지 않는다).
const GAPS = [13, 1_009, 4_999, 6_007];
const PAIRS = Array.from({ length: 24 * 60 }, (_, k) => { const t = D + k * MIN + 500 + ((k * 7_919) % 53_000); return [t, t + GAPS[k % GAPS.length]]; });
const WINDOW = (t) => { const h = (t - D) / HOUR; return h >= 16 && h < 18 + 35 / 60; };   // UTC 16:00~18:35(예전 판이 흔들리던 구간)
const at = (id, t) => `${id} @${new Date(t).toISOString()}`;

test('① 분 경계를 넘지 않는 표본 쌍에서 VM 하나의 값이 바뀐 쌍은 하루 두 번(예정 시작 · 끝)을 넘지 않는다', () => {
  for (const [a, b] of PAIRS) assert.ok(Math.floor(a / MIN) === Math.floor(b / MIN), '표본 쌍이 분 경계를 넘었다(시험 설계 오류)');
  const changed = new Map();
  for (const [a, b] of PAIRS) {
    const A = demoVeeamMatch(VC, VMS, a).byVm; const B = demoVeeamMatch(VC, VMS, b).byVm;
    assert.deepEqual(Object.keys(A).sort(), Object.keys(B).sort(), `대상 VM 이 바뀌었다 ${new Date(a).toISOString()}`);
    for (const id of Object.keys(A)) if (JSON.stringify(A[id]) !== JSON.stringify(B[id])) changed.set(id, (changed.get(id) || 0) + 1);
  }
  const over = [...changed].filter(([, n]) => n > 2).map(([id, n]) => `${id}:${n}`);
  assert.deepEqual(over, [], `지금 시각에 따라 값이 바뀐 VM(쌍 수): ${over.slice(0, 8).join(' ')}${over.length > 8 ? ` … 외 ${over.length - 8}` : ''}`);
});

test('② 마지막 완료는 지금 이전 · 하루 안 · 시작 + 소요 = 끝 · 다음 실행은 지금 뒤 · 하루 안 · 시작은 매일 UTC 16:00~17:00', () => {
  let n = 0; let inWin = 0; let yesterdayInWin = 0;
  for (const t of [...PTS, ...PAIRS.flat()]) {
    const { byVm } = demoVeeamMatch(VC, VMS, t);
    for (const [id, m] of Object.entries(byVm)) {
      n += 1;
      assert.ok(Number.isFinite(m.lb) && m.lb <= t, `${at(id, t)} lb ${m.lb} 가 지금 뒤`);
      assert.ok(t - m.lb < DAY, `${at(id, t)} 마지막 완료가 하루를 넘었다(${t - m.lb}ms)`);
      const dur = m.lb - m.lastRun;
      assert.ok(dur >= 5 * MIN && dur < 95 * MIN && dur % MIN === 0, `${at(id, t)} 끝 - 시작 = ${dur}ms(소요 5~94분이어야)`);
      const startOfDay = (((m.lastRun - D) % DAY) + DAY) % DAY;
      assert.ok(startOfDay >= 16 * HOUR && startOfDay < 17 * HOUR, `${at(id, t)} 시작 시각 ${new Date(m.lastRun).toISOString()} 이 UTC 16:00~17:00 밖`);
      if ('lrs' in m) { assert.equal(m.lrs, m.lastRun, at(id, t)); assert.equal(m.lrt, m.lb, at(id, t)); }
      assert.ok(m.nr > t && m.nr - t <= DAY, `${at(id, t)} 다음 실행 ${m.nr} 이 지금 뒤 하루 안이 아니다`);
      assert.equal(m.nr - m.lastRun === DAY || m.nr - m.lastRun === 2 * DAY, true, `${at(id, t)} 다음 실행은 마지막 완료 실행의 하루(도는 중이면 이틀) 뒤`);
      if (WINDOW(t)) { inWin += 1; if (t - m.lb > 12 * HOUR) yesterdayInWin += 1; }
    }
  }
  assert.ok(n > 1000 && inWin > 100, `훑은 항목 ${n} · 창 안 ${inWin}`);
  // 창 안에서 '아직 안 끝난 오늘 실행' 의 VM 은 어제 실행이 마지막 완료다(예전 판은 지금 - 60초로 만들었다)
  assert.ok(yesterdayInWin > 0, '창 안에서 어제 실행이 마지막 완료인 VM 이 있어야 이 시험이 그 구간을 본다');
});

test('③ VM 하나의 마지막 완료 · 다음 실행은 하루 동안 정확히 두 값 · 백업 중 · 진행률은 10분 칸 안에서 같다', () => {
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
  // 10분 칸 144개 × 분마다 정렬하지 않은 표본 10개 — 칸 안에서 run · pg 가 하나라도 바뀌면 결함(칸보다 잘게 지금 시각에 의존)
  const bad = []; let running = 0;
  for (let s = 0; s < 144; s += 1) {
    const ref = new Map();
    for (let j = 0; j < 10; j += 1) {
      const t = D + s * 10 * MIN + j * MIN + 1 + ((s * 131 + j * 7_919) % 59_998);
      for (const [id, m] of Object.entries(demoVeeamMatch(VC, VMS, t).byVm)) {
        const v = `${m.run}|${m.pg}|${m.by}`;
        if (j === 0) { ref.set(id, v); if (m.run === 1) running += 1; } else if (ref.get(id) !== v) bad.push(`${at(id, t)} ${ref.get(id)}→${v}`);
      }
    }
  }
  assert.ok(running > 50, `백업 중 표본 ${running}`);
  assert.deepEqual(bad.slice(0, 6), [], `10분 칸 안에서 백업 중 · 진행률이 바뀌었다(${bad.length}건)`);
});

test('④ 상세 창도 배지와 같은 값 · 분 안의 정렬하지 않은 두 시각에서 같다(수집 시각 ts 만 다르다)', () => {
  let n = 0;
  for (const [a, b] of PAIRS.filter((_, k) => k % 7 === 0)) {
    const { byVm } = demoVeeamMatch(VC, VMS, a);
    const B = demoVeeamMatch(VC, VMS, b).byVm;
    for (const vm of VMS) {
      const m = byVm[vm.id]; const d = demoVeeamDetail(VC, vm, a);
      if (!m) { assert.equal(d, null, vm.id); continue; }
      n += 1;
      const w = at(vm.id, a);
      assert.equal(d.lastBackup, m.lb, w); assert.equal(d.lastTask.end, m.lb, w); assert.equal(d.lastTask.start, m.lastRun, w);
      assert.equal(d.lastTask.durationSec * 1000, m.lb - m.lastRun, w);
      assert.equal(d.restorePoints.count, m.rp, w); assert.equal(d.restorePoints.latest, m.lastRun, w);
      assert.equal(d.restorePoints.oldest, m.lastRun - (m.rp - 1) * DAY, w);
      assert.deepEqual(d.restorePoints.recent, Array.from({ length: Math.min(10, m.rp) }, (_, i) => m.lastRun - i * DAY), w);
      assert.equal(d.backups[0].lastFile, m.lb, w); assert.equal(d.backups[0].files, m.rp, w);
      assert.equal(d.jobs[0].lastRun, m.lastRun, w); assert.equal(d.jobs[0].nextRun, m.nr, w);
      assert.equal(d.running ? 1 : d.pending ? 2 : 0, m.run, w);
      const strip = (x) => JSON.stringify({ ...x, servers: x.servers.map(({ ts, ...s }) => s) });
      if (JSON.stringify(B[vm.id]) === JSON.stringify(m)) assert.equal(strip(demoVeeamDetail(VC, vm, b)), strip(d), `${w} → ${b - a}ms 뒤`);
    }
  }
  assert.ok(n > 1000, `대조 ${n}`);
});

test('⑤ 경계는 정확히 그 ms — 예정 시작 1ms 전에는 다음 실행이 오늘 · 그때부터 내일 · 끝 1ms 전에는 어제 실행이 마지막 완료 · 그때부터 오늘', () => {
  const t0 = D + 20 * HOUR;   // 그날 실행이 모두 끝난 뒤(시작 ≤ 17:00 · 소요 < 95분 → 끝 < 18:35)
  const ref = demoVeeamMatch(VC, VMS, t0).byVm;
  const ids = Object.keys(ref);
  assert.ok(ids.length > 100);
  const get = (id, t) => demoVeeamMatch(VC, VMS.filter((v) => v.id === id), t).byVm[id];
  for (const id of ids) {
    const s = ref[id].nr - DAY; const e = ref[id].lb;
    assert.equal(ref[id].lastRun, s, `${id} 20시의 마지막 완료 실행은 그날 실행`);
    const b = get(id, s - 1); assert.equal(b.nr, s, `${id} 시작 1ms 전 — 다음 실행은 곧 시작할 그날 실행`); assert.equal(b.lb, e - DAY, id);
    const c = get(id, s); assert.equal(c.nr, s + DAY, `${id} 시작 그때 — 다음 실행은 내일`); assert.equal(c.lb, e - DAY, `${id} 시작 그때 — 아직 어제 실행이 마지막 완료`);
    const f = get(id, e - 1); assert.equal(f.lb, e - DAY, `${id} 끝 1ms 전 — 아직 어제 실행`); assert.equal(f.lastRun, s - DAY, id);
    const g = get(id, e); assert.equal(g.lb, e, `${id} 끝 그때 — 그날 실행이 마지막 완료`); assert.equal(g.lastRun, s, id);
  }
});

test('⑥ 소스 고정 — 마지막 백업을 지금 시각으로 자르지 않는다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/mock/demo/veeam.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(src, /Math\.min\(\s*now\s*-/);
});
