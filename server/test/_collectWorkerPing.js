/**
 * 수집 작업자 시험의 감시(생존 확인) — 실제 작업자를 띄우는 시험은 감시를 **실제 시간 간격으로 돌리지 않는다**(2026-12-19).
 *
 * 왜: 감독은 pingMs 마다 묻고 pingMisses 번 연속 제때 답이 없으면 작업자를 SIGKILL 한다
 *   (다음 물음 뒤에 온 답은 번호가 달라 버린다 — supervisor.js armPing).
 *   시험이 150 · 200ms × 3 으로 짧게 잡으면, CI 러너가 바쁠 때 멀쩡한 작업자의 답이 늦어 감시가 그 작업자를 죽였다.
 *   - 실례: 릴리스 실행 50441245908(v3.101.0) 의 '작업자가 죽으면' 이 SIGABRT 대신 SIGKILL 을 봤다.
 *   - 재현: CPU 를 굶긴 상태(바쁜 프로세스 8 · 시험 nice 19 — **같은 세션에서**: 세션이 다르면 nice 가 듣지 않는다)에서
 *     감독 시험 파일이 6회 중 6회 실패했다. 실패마다 감시의 '3번 연속 응답하지 않아 끝내고 다시 띄웁니다' 경고가 찍혔다.
 *   - collectWorkerVcenter 의 재점검 동시성 4(200ms × 3 — 모듈 싣기 중 SIGKILL)와 같은 원인이다.
 *   - 1차 수정은 감시 시험 두 개만 500ms 로 남겼는데, 반증이 '멀쩡한 작업자는 감시가 죽이지 않는다' 를 보는 시험이 사라졌고
 *     (pong 이 무응답 수를 되돌리지 않는 변이가 통과) 표지 줄은 값과 무관하게 면제된다고 짚었다 — 그래서 감시 시험도 손으로 돌린다.
 *
 * 감시는 두 가지만 쓴다(collectWorkerPing1219 가 고정한다 — 시험 코드에 pingMs 를 직접 적지 않는다 · 기동 · 준비 대기는 아래 CALM_BOOT):
 *   - CALM_PING: 감시를 보지 않는 시험. 시험 시간 안에 감시가 한 번도 돌지 않는다. 운영 기본값(10초 × 3)은 그대로다.
 *   - manualPing(): 감시를 보는 시험. 감시 주기를 시험이 tick() 으로 하나씩 돌린다 — 실제 간격이 없으니 러너가 바빠도
 *     '답할 틈이 없어서' 죽는 일이 없고, 시험이 주기마다 답이 왔는지(멀쩡함) · 오지 않는지(걸림)를 기다려서 정한다.
 */
export const CALM_PING = Object.freeze({ pingMs: 60_000, pingMisses: 3 });

/**
 * 작업자 기동 · 준비를 기다리는 시간 — 실제 작업자를 띄우는 시험은 '작업자가 몇 초 안에 뜬다' 고 가정하지 않는다(2026-12-19).
 *   - 왜: 9개 시험 파일을 함께 굶긴 상태에서 작업자 기동이 5초를 넘어, 배분(vcenterDispatch — 운영 5초 READY_WAIT_MS)에 맡긴 수집이
 *     '수집 작업자 vc-1: 5초 안에 준비되지 않았습니다' 로 3건 실패했다(Tls '승인되지 않은 인증서' · Vcenter '인증 실패' · '끄기'). 시험은 작업자를 띄운 직후에 맡긴다.
 *   - readyTimeoutMs: 감독이 'ready' 를 기다리는 상한(운영 15초 — 넘으면 끝내고 다시 띄워 restarts 가 는다).
 *   - readyWaitMs: 일을 맡길 때 준비를 기다리는 상한 — 감독 run() 의 기본(운영 10초)이자 배분의 값(운영 5초). 같은 이름이라 두 곳에 같이 펼친다.
 *   운영 값은 그대로다. 준비 시한 · 대기의 동작 자체는 가짜 fork · 가짜 시계로 본다(collectWorkerRecheck N29 · 종료 중 not-ready).
 *   실제 감독(가짜 fork 를 주지 않는 createSupervisor)과 그 감독을 배분에 주입하는 곳은 이 값을 펼친다(collectWorkerPing1219 가 고정).
 */
export const CALM_BOOT = Object.freeze({ readyTimeoutMs: 120_000, readyWaitMs: 60_000 });

/**
 * 오래 걸리는 시험의 시한 — 작업자를 여러 번 띄우거나 소스를 훑는 시험은 시험당 기본 시한(CI `--test-timeout=120000`)에 기대지 않는다(2026-12-19).
 *   - 왜: 9개 파일을 함께 굶긴 상태(부하 8 · nice 19)에서 Tls '포탈이 답하지 못하면' 89초 · Vcenter '작업자가 수집한 결과' 70초 · Readonly 소스 스윕 168초가 걸렸다
 *     (평상시 몇 초 — 작업자 기동이 18~19초로 늘고 그 시험은 기동을 여러 번 한다 · 반증 4차).
 *   - 시한은 매달림을 가르는 데만 쓴다 — 단언의 뜻은 그대로다. `test(이름, SLOW_TEST, fn)` 으로 넘긴다.
 */
export const SLOW_TEST = Object.freeze({ timeout: 300_000 });

/**
 * 손으로 돌리는 감시. `mkSup({ ...mp.deps })` 로 넘긴다(pingMisses 는 시험이 덮어써도 된다).
 * 감독의 감시는 `deps.setInterval(fn, deps.pingMs)` 하나다 — 그 간격으로 거는 것만 붙잡고, 다른 간격은 진짜 타이머로 넘긴다.
 */
export function manualPing() {
  const live = new Set();
  const hold = (fn) => { const h = { fn, unref() { return h; }, ref() { return h; } }; live.add(h); return h; };
  return {
    deps: {
      ...CALM_PING,
      setInterval: (fn, ms, ...a) => (ms === CALM_PING.pingMs ? hold(fn) : setInterval(fn, ms, ...a)),
      clearInterval: (h) => { if (live.has(h)) live.delete(h); else clearInterval(h); },
    },
    /** 걸려 있는 감시 주기를 한 번씩 돌린다. 돌린 수를 돌려준다(0 = 걸린 감시가 없다 — 작업자가 끝났거나 아직 준비 전). */
    tick() { const hs = [...live]; for (const h of hs) h.fn(); return hs.length; },
    get armed() { return live.size; },
  };
}
