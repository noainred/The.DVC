// 시험 전용 — 선형 시간(ReDoS) 비율 시험 틀 한 벌(docs/rules/common.md '크기는 작게 · 일은 반복' · '세 번 중 두 번').
//   예전 꼴(한 번씩 · 벽시계 · 작은 쪽 1ms 안팎)은 바쁜 CI 에서 큰 쪽만 선점 · GC 를 맞아 넘었다(vcinfo2898 ⑤ — main CI 50441210439 · 31.2배).
//   쓰는 곳: vcinfo2898 · vcd2898snapNic · hostMatchAddr3126 · cvpDecisions347. 다른 파일의 같은 틀(rackR13fix1201 · bareosPolicy2839 · cvpBugRound5347)은 그 파일 안에 두었다.

/**
 * fn 을 reps 번 돌린 **이 프로세스의 CPU 시간**(선점 · 다른 시험의 부하는 들지 않는다)을 작은 입력 · 큰 입력 번갈아 5회 재 각각 최솟값을 내고(데우기 한 번),
 * 그 비율을 세 번까지 재 **두 번 이상** limit 이상이면 over(앞 두 번이 같으면 거기서 끝 — 평시는 두 번).
 * reps 는 작은 쪽이 약 3~4ms 가 되게 고른다(1ms 아래면 그 한 번의 GC · JIT 에 흔들린다). 입력 자르기(상한)가 큰 쪽에 걸리지 않는지는 부르는 쪽이 본다.
 * 조기 판정(2026-12-19 반증): 제곱 회귀면 작은 쪽까지 제곱으로 커져, 큰 쪽을 열두 번 재느라 동기로 수 분을 돈다(스냅샷 변이 55초 실측 · taskRefsOf
 * 변이 약 342초 추정 — --test-timeout 은 동기 코드를 끊지 못한다). 그래서 첫 데우기의 큰 쪽 한 번이 EARLY_MS(CPU — 평시 약 30ms)를 넘고 비율도
 * 이미 limit 이상이면 나머지를 재지 않고 over. CPU 시간이라 선점 · 느린 기계는 비율을 바꾸지 않고, GC 한 번 · JIT 로는 큰 쪽에 1초가 더해지지 않는다 —
 * 데우기의 작은 쪽은 첫 컴파일로 커질 뿐이라 비율을 낮추는 쪽이다(거짓 over 쪽이 아님). 큰 쪽이 1초 아래인 회귀는 평소 판정을 탄다(최악 약 20초 추정 · 반증 실측 9.4초).
 * 조기 판정도 큰 쪽 한 번은 끝까지 돈다 — 반증 재측정 제곱 변이 8종 1.5~30.3초(작업 참조 변이 30.3초 · 동기라 시험 시한이 끊지 못한다 · 세제곱 이상이면 더 길다).
 * @returns {{over:boolean, text:string, tries:Array<{r:number,a:number,b:number,early?:boolean}>}}
 */
export const EARLY_MS = 1000;
export function cpuRatio(fn, small, big, reps, limit = 24) {
  const cpu = (x) => { const c0 = process.cpuUsage(); for (let i = 0; i < reps; i += 1) fn(x); const d = process.cpuUsage(c0); return (d.user + d.system) / 1000; };
  const fmt = (m) => `${m.r.toFixed(1)}배(CPU ${m.a.toFixed(2)} → ${m.b.toFixed(2)}ms)`;
  const once = (first) => {
    const a0 = cpu(small); const b0 = cpu(big);   // 데우기
    const r0 = b0 / Math.max(a0, 0.2);
    if (first && b0 >= EARLY_MS && r0 >= limit) return { r: r0, a: a0, b: b0, early: true };
    let a = Infinity; let b = Infinity;
    for (let i = 0; i < 5; i += 1) { a = Math.min(a, cpu(small)); b = Math.min(b, cpu(big)); }
    return { r: b / Math.max(a, 0.2), a, b };
  };
  const tries = [];
  for (let k = 0; k < 3; k += 1) {
    const m = once(k === 0);
    tries.push(m);
    if (m.early) return { over: true, tries, text: `첫 데우기에서 이미 ${fmt(m)} — 큰 쪽 한 번이 ${EARLY_MS}ms 넘고 한도 ${limit} 이상이라 나머지 측정 생략` };
    const n = tries.filter((t) => t.r >= limit).length;
    if (n >= 2 || tries.length - n >= 2) break;   // 셋 중 둘이 정해지면 끝
  }
  return { over: tries.filter((t) => t.r >= limit).length >= 2, tries, text: tries.map(fmt).join(' · ') };
}
