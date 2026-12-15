/**
 * perf/cpuUsage.js — 프로세스 · 스레드별 CPU 사용률(30초 창, 설계 `docs/design/cpu-stability` R1).
 *
 * 왜: 사용자 신고 "node 프로세스 한 개의 CPU 사용률이 많이 높다"(2026-12-16). 성능 측정 화면은 이벤트 루프 지연 · ELU 만 보여
 *   'CPU 가 높다' 가 어디서 나오는지(메인 JS · libuv 작업 스레드 · V8 GC 보조 · 워커) 말하지 못했다.
 *
 * 방식:
 *  - 프로세스 합: `process.cpuUsage(prev)` 델타(사용자 · 시스템, µs) ÷ 벽시계 경과 → **한 코어 = 100%** 기준.
 *  - 스레드별(리눅스만): `/proc/self/task/<tid>/stat` 의 utime · stime(14 · 15번째 필드, 클록 틱) 델타.
 *    분류는 셋 — 메인(tid = pid) · libuv(`libuv-worker` — 압축 · 파일 · DNS · 암호) · 그 밖(V8 플랫폼 · GC 보조 · worker_threads).
 *    Node 22 는 워커 스레드에 이름을 붙이지 않아 'GC 보조' 와 '워커' 를 이름으로 가를 수 없다 — **합쳐서 보이고 단정하지 않는다.**
 *  - 클록 틱은 리눅스에서 사실상 100(USER_HZ)이다. 직접 읽을 방법이 없어(getconf 는 자식 프로세스) 100 으로 두고
 *    `CPU_CLK_TCK` env 로 바꿀 수 있게 했다. 프로세스 합은 cpuUsage(µs)라 이 값과 무관하다.
 *  - 못 읽으면 null — '0%' 로 만들지 않는다(못 읽은 값은 0 이 아니다).
 *
 * 비용: 30초마다 /proc 작은 파일 (스레드 수 × 2)개 동기 읽기(스레드 15개면 30개 · 수십 µs). 실패는 조용히 null.
 */
import fs from 'node:fs';

const CLK_TCK = Math.min(10_000, Math.max(1, Number(process.env.CPU_CLK_TCK) || 100));
const round1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : null);

/**
 * `/proc/<pid>/task/<tid>/stat` 한 줄 → { utime, stime } (클록 틱). comm 은 괄호 안에 공백 · 괄호를 가질 수 있어
 * **마지막 ')' 뒤**부터 필드를 센다(그 뒤 첫 필드가 3번째 state 다). 형식이 아니면 null.
 */
export function parseTaskStat(line) {
  const s = String(line || '');
  const close = s.lastIndexOf(')');
  if (close < 0) return null;
  const rest = s.slice(close + 2).split(' ');   // rest[0] = state(3번째 필드)
  const utime = Number(rest[11]);               // 14번째 필드
  const stime = Number(rest[12]);               // 15번째 필드
  if (!Number.isFinite(utime) || !Number.isFinite(stime)) return null;
  return { utime, stime };
}

/** 스레드 이름 → 분류. 메인 판정은 tid 로 한다(이름은 메인 · V8 보조 모두 'node'). */
export function classifyThread(tid, comm, pid) {
  if (Number(tid) === Number(pid)) return 'main';
  if (/^libuv-worker/.test(String(comm || ''))) return 'libuv';
  return 'other';
}

/** 지금 스레드별 누적 틱. 리눅스가 아니거나 못 읽으면 null. */
export function readThreadTicks({ procDir = '/proc/self/task', pid = process.pid } = {}) {
  if (process.platform !== 'linux') return null;
  let tids;
  try { tids = fs.readdirSync(procDir); } catch { return null; }
  const out = new Map();
  for (const tid of tids) {
    try {
      const st = parseTaskStat(fs.readFileSync(`${procDir}/${tid}/stat`, 'utf8'));
      if (!st) continue;
      let comm = '';
      try { comm = fs.readFileSync(`${procDir}/${tid}/comm`, 'utf8').trim(); } catch { /* 이름 없이도 분류는 tid 로 된다 */ }
      out.set(tid, { cls: classifyThread(tid, comm, pid), ticks: st.utime + st.stime });
    } catch { /* 그 사이 끝난 스레드 — 건너뛴다 */ }
  }
  return out.size ? out : null;
}

/**
 * 두 시점의 스레드 틱 → 분류별 사용률(한 코어 = 100%). 앞 시점에 없던 스레드(새로 생긴 워커)는 0 에서 시작한 것으로 본다 —
 * 창 안에서 생겨 쓴 몫을 놓치지 않는다. 사라진 스레드의 몫은 알 수 없다(그 창의 합이 약간 작게 나온다 — 단정하지 않는다).
 */
export function threadPct(prev, cur, elapsedMs, clkTck = CLK_TCK) {
  if (!cur || !(elapsedMs > 0)) return null;
  const by = { main: 0, libuv: 0, other: 0 };
  let n = 0;
  for (const [tid, c] of cur) {
    const p = prev?.get(tid);
    const d = c.ticks - (p ? p.ticks : 0);
    if (!(d >= 0)) continue;
    by[c.cls] = (by[c.cls] || 0) + d;
    n += 1;
  }
  const toPct = (ticks) => round1((ticks / clkTck) * 1000 / elapsedMs * 100);
  return { mainPct: toPct(by.main), libuvPct: toPct(by.libuv), otherPct: toPct(by.other), threads: n };
}

/**
 * 창 표본기 — `sample()` 을 부를 때마다 직전 호출 이후의 사용률을 돌려준다. 첫 호출은 기준점만 잡고 null.
 * 시계 · cpuUsage · 스레드 읽기를 주입할 수 있다(테스트).
 */
export function createCpuSampler({ now = () => Date.now(), cpuUsage = (p) => process.cpuUsage(p), readThreads = () => readThreadTicks() } = {}) {
  let t0 = null; let u0 = null; let th0 = null;
  return {
    sample() {
      let t1; let u1; let th1;
      try { t1 = now(); u1 = cpuUsage(); } catch { return null; }
      try { th1 = readThreads(); } catch { th1 = null; }
      const first = t0 == null;
      const elapsedMs = first ? 0 : t1 - t0;
      let out = null;
      if (!first && elapsedMs > 0) {
        const du = (u1.user - u0.user) / 1000;     // µs → ms
        const ds = (u1.system - u0.system) / 1000;
        const th = th0 && th1 ? threadPct(th0, th1, elapsedMs) : null;
        out = {
          cpuPct: round1(((du + ds) / elapsedMs) * 100),
          cpuUserPct: round1((du / elapsedMs) * 100),
          cpuSysPct: round1((ds / elapsedMs) * 100),
          mainPct: th ? th.mainPct : null,
          libuvPct: th ? th.libuvPct : null,
          otherPct: th ? th.otherPct : null,
          threads: th ? th.threads : null,
        };
      }
      t0 = t1; u0 = u1; th0 = th1;
      return out;
    },
  };
}
