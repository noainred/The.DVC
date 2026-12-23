/**
 * focusmon/runner.js — 한 노드(중앙 또는 엣지) 안의 수집기 묶음(v2.976). **원하는 대상 목록**과 맞춘다 — 중앙과 엣지가 같은 파일을 쓴다.
 *
 *  · reconcile(desired): 없던 대상은 시작 · 빠진 대상은 끝 · 주소/포트/계정이 바뀐 대상은 끊고 새로 · 주기만 바뀐 대상은 명령만 바꾼다.
 *  · 노드당 동시 세션 상한 `MAX_STREAMS` 는 **기본 없음**(v3.118.0 — 예전 40). 운영자가 FOCUSMON_MAX_STREAMS 를 넣은 노드만 걸리고, 넘는 대상은
 *    시작하지 않고 상태 `limit` 으로 말한다(조용히 빼지 않는다).
 *  · 한 번의 조정에서 새로 여는 세션은 `START_BURST`(40 — 예전 상한과 같은 수)까지 — 수백 대를 한꺼번에 켤 때 SSH 핸드셰이크가 이벤트 루프를 막지 않게.
 *    나머지는 'connecting' 으로 두고 다음 조정(중앙 1초 · 엣지 동기화마다)에서 연다. 동시 수를 줄이는 상한이 아니다.
 *  · 데모(mock) 대상은 SSH 없이 mock.js 표본을 같은 주기로 낸다 — 화면 · 묶음 · DB 경로가 실데이터와 같은 길을 탄다.
 *  · ‘다시 연결’ 은 대상마다 60초에 한 번 — 연타가 로그인 시도를 늘리지 않게.
 *  · sink: { sample(id, ts, sample, hello, ep), procs(id, ts, p, ep), status(id, st, ep), load?(id, load, ep) } — 중앙은 store 로, 엣지는 보낼 묶음으로 간다.
 *    ep(v3.57.0) = 중앙이 준 기계 열쇠 — 그 수집기가 연 기계의 값에 붙는다(엣지 중앙이 예전 서버 값을 거른다). 접속처가 같고 열쇠만 바뀌면 다시 열지 않고 바꿔 붙인다.
 *  · v2.983: 원하는 대상의 procEvery(프로세스 표본 주기 — 설정)가 바뀌면 명령만 바꾼다(주기와 같은 길). 수집 부하 창은 sink.load 로.
 */
import { createCollector, testTarget, focusAuthGuard, authIdOf, authDevOf } from './collector.js';
import { normInterval, normProcEvery } from './script.js';
import { demoSample, demoProcs, demoHello, demoLoad, isDemoTarget, demoKmsg } from './mock.js';
import { TOPO_EVERY_S } from './script.js';
import { inRetryWindow } from '../util/jsonFileRead.js';

/** 비었거나 0 이하 · 숫자가 아니면 상한 없음. */
export const maxStreamsOf = (raw) => { const v = Math.floor(Number(raw)); return v >= 1 ? v : Infinity; };
export const MAX_STREAMS = maxStreamsOf(process.env.FOCUSMON_MAX_STREAMS || 0);
export const START_BURST = 40;
export const RETRY_MIN_MS = 60_000;
/**
 * ‘다시 연결’ 을 문(RETRY_MIN_MS) 안에 또 요청했을 때의 답(v3.122.1) — 러너 · 엣지 대상의 중앙 라우트 문이 같은 글을 쓴다.
 * waitMs = 문이 열릴 때까지 남은 시간(엣지 워커는 이 값으로 **미뤘다가** 한다 — 예전에는 반환값을 버려 두 번째 요청이 소리 없이 사라졌다).
 */
export function retryTooSoon(waitMs) {
  const w = Math.max(0, Math.min(RETRY_MIN_MS, Math.round(Number(waitMs) || 0)));
  return { ok: false, code: 'too-soon', waitMs: w, reason: `같은 대상은 ${RETRY_MIN_MS / 1000}초에 한 번만 다시 연결합니다(약 ${Math.max(1, Math.ceil(w / 1000))}초 뒤에 다시 누르세요).` };
}

const sameEndpoint = (a, b) => a.host === b.host && Number(a.port) === Number(b.port) && a.username === b.username;

function createDemoCollector(t, { interval, procEvery, sink }) {
  let lastKm = 0;
  let iv = normInterval(interval); let pe = normProcEvery(procEvery); let timer = null; let ptimer = null; let ltimer = null; let st = { state: 'connecting', since: Date.now(), lastSampleAt: null, error: '', hello: demoHello(t.id), osVerified: true, interval: iv };
  const tick = () => {
    const ts = Date.now();
    const s = demoSample(t.id, ts, iv);
    if (s && ts - (lastKm || 0) >= 60_000) { const k = demoKmsg(t.id, ts); if (k) s.km = k; lastKm = ts; } // v3.16.0 ⑯ C2 데모 커널 메시지(60초마다)
    if (s) { sink.sample(t.id, ts, s, st.hello, t.ep); st = { ...st, state: 'ok', lastSampleAt: ts }; sink.status(t.id, { ...st }, t.ep); }
  };
  const ptick = () => { const ts = Date.now(); const p = demoProcs(t.id, ts); if (p) sink.procs(t.id, ts, p, t.ep); };
  // v2.983 데모 수집 부하 — 실수집과 같은 30초 창(값은 mock.js 모형 · 화면이 데모라고 밝힌다)
  const ltick = () => { const l = demoLoad(t.id, iv, pe, Date.now()); if (l) sink.load?.(t.id, l, t.ep); };
  const arm = () => {
    clearInterval(timer); clearInterval(ptimer); clearInterval(ltimer);
    timer = setInterval(tick, iv * 1000); timer.unref?.();
    ptimer = setInterval(ptick, Math.max(pe, iv) * 1000); ptimer.unref?.();
    ltimer = setInterval(ltick, Math.max(TOPO_EVERY_S, iv) * 1000); ltimer.unref?.();
  };
  return {
    id: t.id, target: () => ({ ...t }), status: () => ({ ...st }),
    start() { arm(); setTimeout(tick, 200).unref?.(); setTimeout(ptick, 400).unref?.(); setTimeout(ltick, 600).unref?.(); },
    setInterval(n) { const v = normInterval(n); if (v === iv) return false; iv = v; st.interval = v; arm(); return true; },
    setProcEvery(n) { const v = normProcEvery(n); if (v === pe) return false; pe = v; arm(); return true; },
    procEvery: () => pe,
    retry() {}, stop() { clearInterval(timer); clearInterval(ptimer); clearInterval(ltimer); st = { ...st, state: 'stopped' }; },
  };
}

/**
 * @param {object} o
 * @param {object} o.keys   sshKeyStore 인스턴스
 * @param {object} o.sink
 * @param {Function} [o.connect] 테스트 주입
 */
export function createRunner({ keys, sink, connect } = {}) {
  const live = new Map(); // id → { col, t, interval }
  const limited = new Map(); // id → status(시작하지 못함 — 노드 상한 'limit' · 다음 조정을 기다림 'connecting')
  const lastRetry = new Map();

  const make = (t, interval, procEvery) => (t.demo || isDemoTarget(t.id)
    ? createDemoCollector(t, { interval, procEvery, sink })
    : createCollector(t, {
      interval, procEvery, keys, connect,
      onSample: (s, { ts, hello }) => sink.sample(t.id, ts, s, hello, t.ep),
      onProcs: (p, { ts }) => sink.procs(t.id, ts, p, t.ep),
      onStatus: (st) => sink.status(t.id, st, t.ep),
      onLoad: (l) => sink.load?.(t.id, l, t.ep),
    }));

  function reconcile(desired = []) {
    const want = new Map();
    for (const d of desired) if (d && d.id && !want.has(d.id)) want.set(d.id, d);
    for (const [id, x] of live) {
      if (!want.has(id)) { x.col.stop(); live.delete(id); continue; }
      const d = want.get(id);
      if (!sameEndpoint(x.t, d)) { x.col.stop(); live.delete(id); continue; }
      if ((d.ep || undefined) !== x.t.ep) x.t.ep = d.ep || undefined; // 같은 접속처 — 열쇠만 바꿔 붙인다(중앙 업그레이드로 처음 받는 경우 · 수집기 재시작 없음)
      if (normInterval(d.interval) !== x.interval) { x.col.setInterval(d.interval); x.interval = normInterval(d.interval); }
      if (normProcEvery(d.procEvery) !== x.procEvery) { x.col.setProcEvery?.(d.procEvery); x.procEvery = normProcEvery(d.procEvery); }
    }
    const wasLimited = new Map(limited);
    limited.clear();
    let started = 0;
    for (const [id, d] of want) {
      if (live.has(id)) continue;
      const capped = live.size >= MAX_STREAMS;
      if (capped || started >= START_BURST) {
        const was = wasLimited.get(id);
        const prev = was && was.state === (capped ? 'limit' : 'connecting') ? was : null;
        const st = prev || (!capped ? { state: 'connecting', since: Date.now(), error: '', interval: normInterval(d.interval) } : { state: 'limit', since: Date.now(), error: `이 노드의 동시 수집 상한(${MAX_STREAMS}대)을 넘어 시작하지 않았습니다.`, interval: normInterval(d.interval) });
        limited.set(id, st);
        // 전체 점검 29회차 F4(재현): limited 에만 넣고 sink 로 내보내지 않아 화면 · 엣지 본문에 'limit' 이 닿지 않았다(머리말 '조용히 빼지 않는다' 위반).
        //   새로 막힌 대상만 한 번 알린다(틱마다 다시 쓰지 않게).
        if (!prev) { try { sink?.status?.(id, { ...st }); } catch { /* 상태 전달 실패가 조정을 멈추지 않게 */ } }
        continue;
      }
      const t = { id, host: d.host, port: Number(d.port) || 22, username: d.username, demo: !!d.demo, ...(d.ep ? { ep: d.ep } : {}) };
      const col = make(t, d.interval, d.procEvery);
      live.set(id, { col, t, interval: normInterval(d.interval), procEvery: normProcEvery(d.procEvery) });
      col.start();
      started += 1;
    }
    // 30회차 D(재현): 상한으로 막혀 있다가 수집에서 빠진 대상은 'limit' 이 그대로 남아 카드가 '노드 상한' 이었다 — 멈춤으로 알린다
    //   (상한에서 풀려 시작한 대상은 수집기가 스스로 상태를 알린다).
    for (const [id, st] of wasLimited) {
      if (want.has(id)) continue;
      try { sink?.status?.(id, { state: 'stopped', since: Date.now(), error: '', interval: st.interval }); } catch { /* */ }
    }
    return { running: live.size, limited: limited.size };
  }

  return {
    reconcile,
    /** 대상별 상태(실행 중 + 상한으로 못 띄운 것). */
    statuses() {
      const out = {};
      for (const [id, x] of live) out[id] = x.col.status();
      for (const [id, st] of limited) out[id] = st;
      return out;
    },
    running: () => [...live.keys()],
    /** ‘다시 연결’ — 60초에 한 번. */
    retry(id, target = null) {
      const x = live.get(String(id));
      const now = Date.now();
      // 60초 검사가 **먼저** — 예전 라우트는 정지를 먼저 지우고 429 를 돌려줘, '다시 연결 → 시험' 을 번갈아 누르면 로그인 시도가 무제한이었다(반증 6번).
      // 문 안인가는 **양쪽 비교**(공용 inRetryWindow) — 한쪽 비교는 벽시계가 뒤로 간 만큼(NTP 보정 등) ‘다시 연결’ 을 거절했다(화면에는 ‘약 60초 뒤’ 라고만 보인다)
      const last = lastRetry.get(id);
      if (last != null && inRetryWindow(now, last + RETRY_MIN_MS, RETRY_MIN_MS)) return retryTooSoon(last + RETRY_MIN_MS - now);
      lastRetry.set(id, now);
      if (!x) {
        if (target) { focusAuthGuard.clearAuthStop(authIdOf(target), { verified: false }); return { ok: true, running: false }; } // 수집 중이 아니면 정지만 푼다(다음 시험 · 시작이 한 번 시도)
        return { ok: false, code: 'not-running', reason: '지금 수집 중인 대상이 아닙니다.' };
      }
      x.col.retry();
      return { ok: true, running: true };
    },
    /**
     * 미뤄 둔 ‘다시 연결’ 이 지금도 할 일이 있는가(v3.122.1 반증 F3 — 문을 보지도 쓰지도 않는다).
     *  · 수집기가 멈췄거나 물러나 있으면(거부로 멈춤 · 닿지 않음 · 오류 …) 있다.
     *  · 수집기가 **정상 · 접속 중이면 풀 정지가 있을 때만** 있다 — 정지가 없으면 멀쩡한 세션을 끊고 다시 로그인하지 않는다. 수집 중이 아닌 대상도 같다(풀 정지가 있을 때만).
     * 상태만으로 답하지 않는다(반증 2회차 C1 — 실제 sshd 로 재현): 조정(reconcile)이 방금 만든 수집기는 첫 접속을 하기 전까지 ‘접속 중’ 이고, 풀 정지가 남아 있으면
     * 그 첫 접속은 시도 없이 ‘거부로 멈춤’ 이 된다. 엣지 워커는 한 동기화 안에서 조정 다음에 이것을 묻는다 — 예전 판은 ‘접속 중 = 할 일 없음’ 이라며 미뤄 둔 요청을
     * 기록 없이 버렸다(정지는 그대로 · 화면은 ‘다시 연결을 누르세요’). 정상인 수집기도 같은 판정이다 — 세션이 이어지는 동안 연결 시험이 거부돼 정지가 생겼으면
     * (그사이 서버에서 키를 뺀 경우) 사람이 누른 ‘다시 연결’ 은 문에 걸리지 않았을 때와 똑같이 그 정지를 풀고 한 번 다시 붙는다.
     */
    retryNeeded(id, target = null) {
      const x = live.get(String(id));
      if (x) { const s = x.col.status()?.state; if (s !== 'ok' && s !== 'connecting') return true; }
      if (!target) return false;
      try { return !!focusAuthGuard.peekAuthStop(authDevOf(target, keys.keyInfo()?.fingerprint)); } catch { return true; }
    },
    async test(t) {
      if (t.demo || isDemoTarget(t.id)) return { ok: true, kind: 'ok', hello: demoHello(t.id), ms: 12 };
      return testTarget(t, { keys, connect });
    },
    stopAll() { for (const x of live.values()) x.col.stop(); live.clear(); limited.clear(); },
  };
}
