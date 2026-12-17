/**
 * util/workerMode.js — '이 프로세스가 수집 작업자인가' 표지와 그에 따른 두 가지 규칙(순수 — fs · 도메인 모듈을 싣지 않는다).
 *
 * 수집 작업자(collectWorker/child.js)는 접속 · 응답 해석만 한다 — **디스크에 쓰지 않고**, 기록(장비 신뢰 · 감사 로그 · 집계)은 포탈이 한다.
 * 작업자는 포탈과 같은 수집 모듈을 그대로 싣기 때문에, 그 모듈들이 평소 하던 쓰기가 작업자 안에서도 일어날 수 있다. 두 프로세스가 같은 설정
 * 파일을 각자의 메모리 사본으로 덮어쓰면 한쪽의 변경이 사라진다(장비 신뢰 저장소 — 승인 · 회수가 낡은 사본에 덮인다). 그래서:
 *
 *  ① 쓰기 진입점(util/atomicWrite.js · util/sqliteOpen.js · audit.js)이 `refuseWorkerWrite()` 로 거절한다(코드 `COLLECT_WORKER_READONLY`).
 *     프로세스 수준 차단(Node 권한 모델 — collectWorker/supervisor.js childExecArgv)이 바깥 방어선이고, 이것은 그 안쪽이다:
 *     권한 모델이 막지 않는 것(node:sqlite — Node 22 실측)과 권한 모델을 못 쓰는 Node 판을 덮고, 무엇이 왜 막혔는지 말한다.
 *  ② 포탈이 남겨야 하는 사실은 `workerNote(kind, payload)` 로 통로에 실어 보낸다(포탈이 같은 함수로 기록한다 — collectWorker/notes.js).
 *  ③ 포탈의 상태가 있어야 하는 **판정**은 `workerAsk(kind, payload)` 로 포탈에 묻는다(장비 인증서 지문 — security/tlsTrust.js). 작업자가 저장소
 *     사본으로 스스로 판정하지 않는다: 승인 · 회수가 사본에 늦게 닿는 틈이 생기고, 판정 코어가 둘이 된다. 답이 없으면 **닫힌 쪽**(거절)이다.
 *
 * 표지는 **child.js 가 스스로 켠다**(`enterCollectWorker`). 환경 변수(`COLLECT_WORKER=1`)만으로는 켜지지 않는다 — 포탈의 환경에 그 값이
 * 잘못 들어가도 포탈이 쓰기를 거절하지 않게(포탈이 쓰지 못하면 전 기능이 멈춘다).
 */
import { envPositive } from './envNumber.js';
let _worker = false;

/** 수집 작업자 시작점만 부른다(collectWorker/child.js — 다른 곳에서 부르지 말 것). */
export function enterCollectWorker() { _worker = true; }
/** 이 프로세스가 수집 작업자인가. */
export function inCollectWorker() { return _worker; }
/** 시험 전용 — 표지를 바꾼다. */
export function _setCollectWorkerForTest(on) { _worker = !!on; }

export const WORKER_READONLY_CODE = 'COLLECT_WORKER_READONLY';

/** 쓰기 진입점의 첫 문장 — 수집 작업자면 던진다(무엇을 쓰려 했는지는 파일 이름만 — 경로를 싣지 않는다). */
export function refuseWorkerWrite(what = '') {
  if (!_worker) return;
  const name = String(what || '').split(/[\\/]/).pop().slice(0, 80);
  throw Object.assign(new Error(`수집 작업자는 디스크에 쓰지 않습니다${name ? `(${name})` : ''} — 기록은 포탈이 합니다`), { code: WORKER_READONLY_CODE });
}

/**
 * 포탈에 사실 하나를 알린다(작업자 → 포탈 · 답을 기다리지 않는다). 작업자가 아니거나 통로가 없으면 false.
 * kind 는 포탈 쪽 등록부(collectWorker/notes.js)가 아는 이름이어야 한다 — 모르는 kind 는 포탈이 버린다.
 */
export function workerNote(kind, payload) {
  if (!_worker || typeof process.send !== 'function' || !process.connected) return false;
  try { process.send({ t: 'note', kind: String(kind).slice(0, 32), payload }); return true; } catch { return false; }
}

/* ── 끝날 때 하는 정리(작업자) ─────────────────────────────────────────────────── */
const _leaveHooks = new Set();
/** 작업자가 끝날 때 한 번 부를 정리(예: vCenter 증분 세션 로그아웃 — 일의 모듈이 실릴 때 등록한다). 던져도 다른 정리를 막지 않는다. */
export function onWorkerLeave(fn) { if (typeof fn === 'function') _leaveHooks.add(fn); }
/** 등록된 정리를 모두 부르고 끝나기를 기다린다 — **시한 안에서만**(끝내기를 붙잡지 않는다). 등록된 것이 없으면 바로 풀린다. */
export function runWorkerLeaveHooks(timeoutMs = 800) {
  const list = [..._leaveHooks]; _leaveHooks.clear();
  if (!list.length) return Promise.resolve(0);
  const all = Promise.allSettled(list.map((fn) => { try { return Promise.resolve(fn()); } catch (e) { return Promise.reject(e); } })).then(() => list.length);
  return Promise.race([all, new Promise((r) => { const t = setTimeout(() => r(list.length), timeoutMs); t.unref?.(); })]);
}

/* ── 물음(작업자 → 포탈 → 작업자) ─────────────────────────────────────────────── */

/**
 * 물음의 시한(기본 10초 · 환경 변수 `COLLECT_WORKER_ASK_TIMEOUT_MS` 1 ~ 60초). 포탈이 이 시간 안에 답하지 못하면 그 연결은 닫힌다(그 주기는 작업자 장애로 — '오래됨').
 * 포탈이 자주 바빠 답이 늦는 현장에서 늘릴 수 있다(늘린 만큼 연결 하나가 그 시간 동안 판정을 기다린다).
 */
export const WORKER_ASK_TIMEOUT_MS = Math.max(1_000, envPositive(process.env.COLLECT_WORKER_ASK_TIMEOUT_MS, 10_000, { max: 60_000 }));
const _asks = new Map();   // id → { resolve, reject, timer }
let _askSeq = 0;

/**
 * 포탈에 판정을 묻고 답을 기다린다. 작업자가 아니거나 통로가 없으면 · 시한(기본 10초) 안에 답이 없으면 거절한다(code `WORKER_ASK_FAILED`) —
 * 부른 쪽은 이것을 '판정 못 받음 = 닫힘' 으로 다룬다(열지 말 것).
 */
export function workerAsk(kind, payload, { timeoutMs = WORKER_ASK_TIMEOUT_MS } = {}) {
  // askFail — 왜 못 받았는가: 'unanswered'(시한 · 통로 — 포탈이 답하지 못했다) / 'refused'(포탈이 거절로 답했다 — 아래 deliverWorkerAnswer). 부른 쪽이 둘을 가른다.
  const fail = (why) => Object.assign(new Error(`포탈의 판정을 받지 못했습니다(${why})`), { code: 'WORKER_ASK_FAILED', askFail: 'unanswered' });
  if (!_worker || typeof process.send !== 'function' || !process.connected) return Promise.reject(fail('통로 없음'));
  return new Promise((resolve, reject) => {
    const id = ++_askSeq;
    const timer = setTimeout(() => { _asks.delete(id); reject(fail(`${Math.round(timeoutMs / 1000)}초 동안 답 없음`)); }, timeoutMs);
    timer.unref?.();
    _asks.set(id, { resolve, reject, timer });
    try { process.send({ t: 'ask', id, kind: String(kind).slice(0, 32), payload }); } catch (e) {
      clearTimeout(timer); _asks.delete(id); reject(fail(String(e?.code || e?.message || e).slice(0, 80)));
    }
  });
}
/** 포탈이 보낸 답을 기다리던 물음에 돌려준다(collectWorker/child.js 가 부른다). 늦게 온 답(이미 시한이 지남)은 버린다. */
export function deliverWorkerAnswer(m) {
  const p = _asks.get(m?.id);
  if (!p) return false;
  _asks.delete(m.id); clearTimeout(p.timer);
  if (m.ok) p.resolve(m.value);
  else p.reject(Object.assign(new Error(String(m.error?.message || '포탈이 판정을 거절했습니다').slice(0, 500)), { code: 'WORKER_ASK_FAILED', askFail: 'refused' }));
  return true;
}
/** 통로가 끊겼다 — 기다리던 물음을 모두 거절한다(작업자가 끝나는 중). */
export function failWorkerAsks(why = '통로 끊김') {
  for (const [id, p] of _asks) { _asks.delete(id); clearTimeout(p.timer); p.reject(Object.assign(new Error(`포탈의 판정을 받지 못했습니다(${why})`), { code: 'WORKER_ASK_FAILED', askFail: 'unanswered' })); }
}
