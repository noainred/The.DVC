/**
 * pwrotate/demoMode.js — 이 기능의 데모(mock) 판정 하나. **데모는 데모 자리에만 쓴다**(v3.141 반증 D-13).
 *
 * 왜(재현 — v3.92 ~ v3.122 · 데모는 새 설치의 기본값이다): 데모에서 돌린 회차의 가짜 결과가 실제 자리에 남았다.
 *  ① 서버 등록부의 실제 저장 비밀번호를 가짜 새 값으로 덮었다 ② 데모 원장이 실제 모드에 '검증됨' 으로 보였다 ③ 데모로 도는 엣지의 가짜 성공이 실제 중앙의 원장에 남았다
 *  ④ 데모로 도는 중앙이 실제 엣지에 후보 · 새 비밀번호가 실린 변경 묶음을 내줬다(엣지는 실제 서버를 바꾼다).
 *
 * 규칙
 *  · 저장소는 따로다 — 데모의 회차 · 원장 · 추가 대상 · AD 연결은 `pwrotate-demo.db`(db.js). 두 저장소는 서로를 읽지 않는다. 설정 파일(pwrotate-settings.json)만 함께 쓴다.
 *  · 데모는 엣지에 일을 맡기지 않고(edgeOps.enqueueEdgeJob) 저장 계정을 고치지 않는다(credsync.js). 데모로 도는 엣지는 일을 받지 않는다(agent/pwrotateWorker.js · edgeOps.takeEdgeJobs).
 *  · **판정은 요청 · 실행이 시작될 때 한 번**이다(`inMode`) — 도는 회차는 도중에 데이터 소스를 바꿔도 시작한 자리에서 끝난다. 묶는 곳은 라우트의 `pwSafe` · `tick.js` · 엣지 워커의 인출(`agent/pwrotateWorker.js`) 셋이고,
 *    그 안에서 시작한 비동기 일(뒤에서 도는 회차 포함)이 전부 같은 판정을 본다. 남의 문맥(엣지 요청)에서 불릴 함수는 `bindMode` 로 감싼다.
 *  · 이 폴더의 코드는 `isMockMode()` 를 직접 묻지 않는다 — `demoNow()`(가짜 통로인지는 `demoChannelsInUse()`).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { isMockMode } from '../mock/demo/flags.js';

const ctx = new AsyncLocalStorage();   // { demo:boolean }

/** 데모인가 — 요청 · 실행에 묶인 판정이 있으면 그것, 없으면 지금의 데이터 소스. */
export function demoNow() { const c = ctx.getStore(); return c ? c.demo : isMockMode(); }
let testChannels = false;
/** 테스트 전용 — 시험이 통로를 끼웠는가(`exec._setChannelsForTest` 가 적는다). 판정을 여기 두는 까닭: 저장 갱신 · 엣지 위임이 이것 때문에 실행 모듈을 부르면 서로를 부르는 고리가 된다. */
export function noteTestChannels(on) { testChannels = on === true; }
/** 지금 가짜(데모) 통로로 도는가 — 그 결과로는 실제 자리(저장 계정 · 엣지)를 건드리지 않는다. 시험이 통로를 끼웠으면 데모가 아니다. */
export const demoChannelsInUse = () => !testChannels && demoNow();
/** fn 을 그 판정에 묶어 부른다(fn 이 시작한 비동기 일까지). */
export function inMode(demo, fn) { return ctx.run({ demo: demo === true }, fn); }
/** 지금의 판정을 붙잡은 함수 — 다른 문맥에서 불려도 만들 때의 판정으로 돈다. */
export function bindMode(fn) { const demo = demoNow(); return (...a) => inMode(demo, () => fn(...a)); }
/** 모드마다 하나씩 두는 메모리 상태 — 부를 때의 모드 것. `.all()` 은 지금까지 만든 것 전부(시험의 초기화). */
export function byMode(make) {
  const made = new Map();
  const get = () => { const d = demoNow(); if (!made.has(d)) made.set(d, make()); return made.get(d); };
  get.all = () => [...made.values()];
  return get;
}
