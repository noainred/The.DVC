/**
 * idrac/pollCycle.js — 이 기동에서 **끝난** iDRAC · OME 정규 폴 주기의 요약(v3.74.1 반증 4회차 B · leaf — 아무것도 import 하지 않는다).
 *
 * 왜: 서비스 점검 '전력 수집' 행은 '폴 대상이 있는데 값이 하나도 없다' 를 주의로 본다. 그런데 OME 값은 메모리 캐시(omeCache)에서만 세고
 *   iDRAC 값도 신선도(2시간) 밖이면 빠지므로, 중앙 재시작 직후 첫 폴이 끝나기 전에는 장비가 멀쩡해도 0 이다(재현 — OME 만 있는 중앙에서
 *   재시작 직후 '주의'). 그래서 판정은 '대상 가운데 **이 기동에서 폴한** 것' 만 기대 출처로 센다 — 그 목록을 여기 둔다.
 *   store.js(스냅샷 판정 증거)가 이 모듈을 읽는다 — poller.js 는 무거운 그래프라 store 쪽에서 import 하지 않는다(poller 가 store 를 동적 import 한다).
 *
 * 이벤트 읽기(only — 몇 대만 읽기)는 주기가 아니라 기록하지 않는다(poller.js 의 lastRun 규약과 같다).
 */
let _last = null;   // { at, servers, ids:Set<string>, stopped, mock }

/** 정규 주기가 끝났을 때 poller 가 부른다(lastRun 꼴 그대로). */
export function noteIdracPollCycle(run) {
  if (!run || typeof run !== 'object') return;
  const ids = new Set();
  for (const r of Array.isArray(run.results) ? run.results : []) if (r && r.id != null) ids.add(String(r.id));
  _last = {
    at: Number.isFinite(run.finishedAt) ? run.finishedAt : (Number.isFinite(run.at) ? run.at : Date.now()),
    servers: Number.isFinite(run.servers) ? run.servers : ids.size,
    ids,
    stopped: run.skipped === '긴급중단',
    mock: run.mock === true,
  };
}

/** 이 기동에서 끝난 마지막 정규 주기(없으면 null — 아직 한 번도 끝나지 않았다). 돌려준 값을 고치지 말 것. */
export function lastIdracPollCycle() { return _last; }

/** 테스트 전용. */
export function _resetIdracPollCycleForTest(run = null) { _last = null; if (run) noteIdracPollCycle(run); }
