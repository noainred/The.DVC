/**
 * test/demoVeeamClock.test.js — 데모 Veeam 목(mock/demo/veeam.js)의 시각 규칙(2026-12-07 CI 실패 — secResidual1127DemoLogs ③ M-3).
 *
 * 그전 판은 마지막 백업 완료를 `Math.min(now - 60_000, 시작 + 소요)` 로 만들어 백업 창(UTC 16:00~18:35 = KST 01:00~03:35)에서
 * 요청마다 값이 바뀌었다 — 관리자 · 데모 응답을 몇 ms 차이로 받아 대조하는 시험이 그 시간대 CI 에서만 실패했다(lastBackup 13ms 차이).
 * 시작이 미래 · 끝이 시작보다 앞서는 값도 나왔다.
 *
 * **값이 바뀌어도 되는 곳은 셋뿐이다 — 10분 칸(백업 중 · 진행률과 그에 딸린 마지막 task 결과) · VM 의 예정 시작(다음 실행) · VM 의 백업 끝(마지막 완료).**
 * ① 이 그것을 직접 집행한다(반증 1 · 2회차 — 표본을 '분 + 30초' 에 맞춘 첫 판, 일부 칸만 보고 '≤ 2' 를 허용한 둘째 판이 차례로 지금 의존 변이를 놓쳤다):
 *    a) 같은 10분 칸 안 정렬하지 않은 두 시각 사이에 그 VM 의 경계가 없으면 배지 값 전부(Symbol 칸 — 마지막 task 메시지 — 포함)가 같다 · 경계가 있어도 백업 중 · 진행률은 같다.
 *    b) 이웃 칸의 두 시각 사이에 VM 경계가 없으면 백업 중에 딸린 칸(백업 중 · 진행률 · 마지막 task)만 다를 수 있고, 둘 다 '백업 중 아님'(또는 대기)이면 전부 같다.
 *    c) 고정 칸(경계 · 칸과 무관한 값 — 작업 · 복원 지점 수 · 크기 · 결과 · 소요)은 자정을 포함한 이틀 내내 같다(배지 · 상세 둘 다).
 *    d) 상세 창도 a) 조건이면 수집 시각(ts)만 빼고 같다.
 * ② 마지막 완료는 지금 이전 · 하루 안 · 시작 + 소요 = 끝 · 다음 실행은 지금 뒤 · 하루 안 · 시작은 매일 UTC 16:00~17:00(KST 01:00~02:00).
 * ③ VM 하나의 마지막 완료 · 다음 실행은 하루 동안 정확히 두 값.
 * ④ 상세 창의 시각 칸은 배지와 같은 값(lastBackup · lastTask · 복원 지점 최신 · 가장 오래된 · 최근 목록 · 다음 실행 · 백업 파일 · 실행 상태).
 * ⑤ 경계는 정확히 그 ms — 예정 시작 · 끝 1ms 전/그때.
 */
import './_isolateConfig.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';
import { demoVeeamMatch, demoVeeamDetail } from '../src/mock/demo/veeam.js';
import { TASK_MSG } from '../src/veeam/parse.js';

const MIN = 60_000;
const SLOT = 10 * MIN;
const HOUR = 3_600_000;
const DAY = 86_400_000;
// 기준 시각: 실제 시각을 UTC 하루 경계로 떨어뜨려 고정(docs/rules/common.md) — 사흘 전 자정부터 이틀(자정 하나를 품는다)을 훑는다.
const D = Math.floor(Date.now() / DAY) * DAY - 3 * DAY;
const VC = 'vc-clock';
const VMS = Array.from({ length: 240 }, (_, i) => ({
  id: `${VC}:vm-${i}`, vcenterId: VC, name: `vm-${i}`, folder: i % 3 ? 'Prod/App' : '', powerState: i % 5 ? 'POWERED_ON' : 'POWERED_OFF',
}));
const PTS = Array.from({ length: 24 * 60 }, (_, k) => D + k * MIN + 30_000);
const WINDOW = (t) => { const h = (((t - D) % DAY) + DAY) % DAY / HOUR; return h >= 16 && h < 18 + 35 / 60; };   // UTC 16:00~18:35(예전 판이 흔들리던 구간)
const at = (id, t) => `${id} @${new Date(t).toISOString()}`;
const check = (ok, msg) => { if (!ok) assert.fail(typeof msg === 'function' ? msg() : msg); };   // 메시지는 실패할 때만 만든다(반증 2회차 — 시험 시간의 대부분이 메시지였다)

// 결정적 무작위(시드 고정) — 표본 시각을 칸 · 분 · 초에 맞추지 않는다
let seed = 0x5eed1207;
const rnd = () => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0; return seed / 4_294_967_296; };
// 배지 항목 전체(Symbol 칸 포함 — JSON.stringify 는 Symbol 키를 버린다)
const ser = (o) => (o == null ? String(o) : `${JSON.stringify(o)}|${Object.getOwnPropertySymbols(o).map((s) => `${String(s)}=${JSON.stringify(o[s])}`).join(',')}`);
const RUN_DEP = ['run', 'pg', 'by', 'lr', 'lrt', 'lrs'];   // + TASK_MSG — 백업 중이면 마지막 task 결과를 싣지 않는다
const withoutRunDep = (m) => { const o = { ...m }; for (const k of RUN_DEP) delete o[k]; delete o[TASK_MSG]; return ser(o); };
const DYN = ['run', 'pg', 'by', 'lb', 'lastRun', 'nr', 'lr', 'lrt', 'lrs'];
const staticBadge = (m) => { const o = { ...m, dur: m.lb - m.lastRun }; for (const k of DYN) delete o[k]; return JSON.stringify(o); };
const staticDetail = (d) => JSON.stringify({
  lastBackupSrc: d.lastBackupSrc,
  lastTask: { ...d.lastTask, start: undefined, end: undefined }, count: d.restorePoints.count, vmSize: d.vmSize,
  backups: d.backups.map(({ lastFile, ...b }) => b), jobs: d.jobs.map(({ status, running, lastRun, nextRun, ...j }) => j), servers: d.servers.map(({ ts, ...s }) => s),
});
const detailNoTs = (d) => JSON.stringify({ ...d, servers: d.servers.map(({ ts, ...s }) => s) });
// 그 VM 의 경계가 (t1, t2] 에 있는가 — t1 의 값에서: 다음 예정 시작(nr) · 지금 도는 실행의 끝(nr - 하루 + 소요). ⑤ 가 이 경계가 정확히 그 ms 임을 따로 고정한다.
const boundaryIn = (x, t1, t2) => { const dur = x.lb - x.lastRun; const s = x.nr; const e = x.nr - DAY + dur; return (s > t1 && s <= t2) || (e > t1 && e <= t2); };

test('① 값이 바뀌어도 되는 곳은 셋뿐 — 10분 칸 · VM 의 예정 시작 · VM 의 끝(배지 · 상세 · 이틀 · 자정 포함)', () => {
  const bad = []; const fixedB = new Map(); const fixedD = new Map();
  let within = 0; let across = 0; let withBoundary = 0; let runDiff = 0; let detailCmp = 0;
  const note = (id, x, d) => {
    const sb = staticBadge(x); if (!fixedB.has(id)) fixedB.set(id, sb); else if (fixedB.get(id) !== sb) bad.push(`c) 배지 고정 칸 ${id}`);
    if (d) { const sd = staticDetail(d); if (!fixedD.has(id)) fixedD.set(id, sd); else if (fixedD.get(id) !== sd) bad.push(`c) 상세 고정 칸 ${id}`); }
  };
  for (let s = 0; s < 2 * 144; s += 1) {
    const base = D + s * SLOT;
    const pairs = [];
    for (let j = 0; j < 3; j += 1) { const a = base + Math.floor(rnd() * SLOT); const b = base + Math.floor(rnd() * SLOT); pairs.push([Math.min(a, b), Math.max(a, b), 'in']); }
    pairs.push([base + Math.floor(rnd() * SLOT), base + SLOT + Math.floor(rnd() * SLOT), 'x']);   // 이웃 칸
    pairs.forEach(([t1, t2, kind], j) => {
      const A = demoVeeamMatch(VC, VMS, t1).byVm; const B = demoVeeamMatch(VC, VMS, t2).byVm;
      for (const vm of VMS) {
        const x = A[vm.id]; const y = B[vm.id];
        if (!x !== !y) { bad.push(`대상 여부가 바뀜 ${at(vm.id, t1)}→${t2 - t1}ms`); continue; }
        if (!x) continue;
        const withDetail = j === 0;
        const dx = withDetail ? demoVeeamDetail(VC, vm, t1) : null; const dy = withDetail ? demoVeeamDetail(VC, vm, t2) : null;
        note(vm.id, x, dx); note(vm.id, y, dy);
        const bnd = boundaryIn(x, t1, t2); if (bnd) withBoundary += 1;
        if (kind === 'in') {
          within += 1;
          if (`${x.run}|${x.pg}|${x.by}` !== `${y.run}|${y.pg}|${y.by}`) bad.push(`a) 칸 안에서 백업 중 · 진행률이 바뀜 ${at(vm.id, t1)}→${t2 - t1}ms`);
          if (!bnd && ser(x) !== ser(y)) bad.push(`a) 경계 없이 값이 바뀜 ${at(vm.id, t1)}→${t2 - t1}ms`);
          if (withDetail && !bnd) { detailCmp += 1; if (detailNoTs(dx) !== detailNoTs(dy)) bad.push(`d) 상세가 바뀜 ${at(vm.id, t1)}→${t2 - t1}ms`); }
        } else {
          across += 1;
          if (bnd) continue;
          // 진행률(pg)은 칸마다 새로 뽑으므로 두 칸 모두 '백업 중'(run 1)이면 달라도 된다 — 그 밖에 백업 중이 같으면 전부 같다
          if (x.run === y.run && x.run !== 1) { if (ser(x) !== ser(y)) bad.push(`b) 이웃 칸 · 백업 중 아님이 같음 · 경계 없이 값이 바뀜 ${at(vm.id, t1)}→${t2 - t1}ms`); }
          else { runDiff += 1; if (withoutRunDep(x) !== withoutRunDep(y)) bad.push(`b) 이웃 칸 · 백업 중에 딸리지 않은 값이 바뀜 ${at(vm.id, t1)}→${t2 - t1}ms`); }
        }
      }
    });
  }
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length}건`);
  // 표본이 실제로 각 경우를 지났는지(시험이 빈 집합을 통과로 오인하지 않게)
  assert.ok(within > 50_000 && across > 20_000 && withBoundary > 20 && runDiff > 100 && detailCmp > 20_000 && fixedB.size > 100 && fixedD.size > 100,
    JSON.stringify({ within, across, withBoundary, runDiff, detailCmp, vms: fixedB.size }));
});

test('② 마지막 완료는 지금 이전 · 하루 안 · 시작 + 소요 = 끝 · 다음 실행은 지금 뒤 · 하루 안 · 시작은 매일 UTC 16:00~17:00', () => {
  let n = 0; let inWin = 0; let yesterdayInWin = 0;
  for (const t of PTS) {
    const { byVm } = demoVeeamMatch(VC, VMS, t);
    for (const [id, m] of Object.entries(byVm)) {
      n += 1;
      check(Number.isFinite(m.lb) && m.lb <= t, () => `${at(id, t)} lb ${m.lb} 가 지금 뒤`);
      check(t - m.lb < DAY, () => `${at(id, t)} 마지막 완료가 하루를 넘었다(${t - m.lb}ms)`);
      const dur = m.lb - m.lastRun;
      check(dur >= 5 * MIN && dur < 95 * MIN && dur % MIN === 0, () => `${at(id, t)} 끝 - 시작 = ${dur}ms(소요 5~94분이어야)`);
      const startOfDay = (((m.lastRun - D) % DAY) + DAY) % DAY;
      check(startOfDay >= 16 * HOUR && startOfDay < 17 * HOUR, () => `${at(id, t)} 시작 시각 ${new Date(m.lastRun).toISOString()} 이 UTC 16:00~17:00 밖`);
      if ('lrs' in m) check(m.lrs === m.lastRun && m.lrt === m.lb && m.lr === m.lastResult, () => `${at(id, t)} 마지막 task(lrs · lrt · lr)가 마지막 완료와 다르다`);
      check(m.nr > t && m.nr - t <= DAY, () => `${at(id, t)} 다음 실행 ${m.nr} 이 지금 뒤 하루 안이 아니다`);
      check(m.nr - m.lastRun === DAY || m.nr - m.lastRun === 2 * DAY, () => `${at(id, t)} 다음 실행은 마지막 완료 실행의 하루(도는 중이면 이틀) 뒤`);
      if (WINDOW(t)) { inWin += 1; if (t - m.lb > 12 * HOUR) yesterdayInWin += 1; }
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

test('④ 상세 창의 시각 칸은 배지와 같은 값', () => {
  let n = 0;
  for (const t of PTS.filter((_, k) => k % 7 === 0).map((t, k) => t + (k * 7_919) % 29_000)) {
    const { byVm } = demoVeeamMatch(VC, VMS, t);
    for (const vm of VMS) {
      const m = byVm[vm.id]; const d = demoVeeamDetail(VC, vm, t);
      if (!m) { assert.equal(d, null, vm.id); continue; }
      n += 1;
      const w = at(vm.id, t);
      assert.equal(d.lastBackup, m.lb, w); assert.equal(d.lastTask.end, m.lb, w); assert.equal(d.lastTask.start, m.lastRun, w);
      assert.equal(d.lastTask.durationSec * 1000, m.lb - m.lastRun, w); assert.equal(d.lastTask.result, m.lastResult, w); assert.equal(d.lastTask.job, m.jobs[0], w);
      assert.equal(d.restorePoints.count, m.rp, w); assert.equal(d.restorePoints.latest, m.lastRun, w);
      assert.equal(d.restorePoints.oldest, m.lastRun - (m.rp - 1) * DAY, w);
      assert.deepEqual(d.restorePoints.recent, Array.from({ length: Math.min(10, m.rp) }, (_, i) => m.lastRun - i * DAY), w);
      assert.equal(d.backups[0].lastFile, m.lb, w); assert.equal(d.backups[0].files, m.rp, w);
      assert.equal(d.jobs[0].lastRun, m.lastRun, w); assert.equal(d.jobs[0].nextRun, m.nr, w); assert.equal(d.jobs[0].name, m.jobs[0], w);
      assert.equal(d.running ? 1 : d.pending ? 2 : 0, m.run, w); assert.equal(d.running ? d.running.progress : null, m.pg, w);
      assert.equal(d.servers[0].ts, t, w);
    }
  }
  assert.ok(n > 1000, `대조 ${n}`);
});

test('⑤ 경계는 정확히 그 ms — 예정 시작 1ms 전에는 다음 실행이 오늘 · 그때부터 내일 · 끝 1ms 전에는 어제 실행이 마지막 완료 · 그때부터 오늘', () => {
  const t0 = D + 20 * HOUR;   // 그날 실행이 모두 끝난 뒤(시작 < 17:00 · 소요 < 95분 → 끝 < 18:35)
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
