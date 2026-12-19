// 시험 전용 — 선형 시간(ReDoS) 비율 시험 틀 한 벌(docs/rules/common.md '크기는 작게 · 일은 반복' · '세 번 중 두 번').
//   예전 꼴(한 번씩 · 벽시계 · 작은 쪽 1ms 안팎)은 바쁜 CI 에서 큰 쪽만 선점 · GC 를 맞아 넘었다(vcinfo2898 ⑤ — main CI 50441210439 · 31.2배).
//   쓰는 곳: vcinfo2898 · vcd2898snapNic. 다른 파일의 같은 틀(rackR13fix1201 · bareosPolicy2839 · cvpBugRound5347)은 그 파일 안에 두었다.

/**
 * fn 을 reps 번 돌린 **이 프로세스의 CPU 시간**(선점 · 다른 시험의 부하는 들지 않는다)을 작은 입력 · 큰 입력 번갈아 5회 재 각각 최솟값을 내고(데우기 한 번),
 * 그 비율을 세 번까지 재 **두 번 이상** limit 이상이면 over(앞 두 번이 같으면 거기서 끝 — 평시는 두 번).
 * reps 는 작은 쪽이 약 3~4ms 가 되게 고른다(1ms 아래면 그 한 번의 GC · JIT 에 흔들린다). 입력 자르기(상한)가 큰 쪽에 걸리지 않는지는 부르는 쪽이 본다.
 * @returns {{over:boolean, text:string, tries:Array<{r:number,a:number,b:number}>}}
 */
export function cpuRatio(fn, small, big, reps, limit = 24) {
  const cpu = (x) => { const c0 = process.cpuUsage(); for (let i = 0; i < reps; i += 1) fn(x); const d = process.cpuUsage(c0); return (d.user + d.system) / 1000; };
  const once = () => {
    cpu(small); cpu(big);   // 데우기
    let a = Infinity; let b = Infinity;
    for (let i = 0; i < 5; i += 1) { a = Math.min(a, cpu(small)); b = Math.min(b, cpu(big)); }
    return { r: b / Math.max(a, 0.2), a, b };
  };
  const tries = [];
  for (let k = 0; k < 3; k += 1) {
    tries.push(once());
    const n = tries.filter((m) => m.r >= limit).length;
    if (n >= 2 || tries.length - n >= 2) break;   // 셋 중 둘이 정해지면 끝
  }
  return { over: tries.filter((m) => m.r >= limit).length >= 2, tries, text: tries.map((m) => `${m.r.toFixed(1)}배(CPU ${m.a.toFixed(2)} → ${m.b.toFixed(2)}ms)`).join(' · ') };
}
