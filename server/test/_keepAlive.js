/**
 * test/_keepAlive.js — 시험 서버의 유휴 연결을 **시험 길이보다 오래** 둔다(2026-12-24 · `_isolateConfig.js` 가 불러 모든 시험 파일에 걸린다 · 시험 전용이라 릴리스 없음).
 *
 * 왜: Node http 서버는 유휴 연결을 5초(keepAliveTimeout 기본값) 뒤 닫는다. 시험은 서버와 클라이언트가 **한 프로세스**라, 소스 전수 훑기 같은 동기 시험이 5초 넘게 이벤트 루프를 막으면
 *   풀리는 순간 다음 시험의 요청이 남아 있던 연결에 먼저 실리고, 곧이어 밀려 있던 서버 타이머가 그 연결을 닫는다 → `fetch failed` · `read ECONNRESET`.
 *   부하가 걸린 전량 실행에서만 났다(auditCoverage3111 A18 — 앞 시험 9.2초 · unreadNote1202 F18-2 — 앞 시험 11.5초). 앞에 7초 막힘을 넣으면 두 파일 모두 3번에 3번 실패한다.
 *   제품 결함이 아니다 — 포탈은 요청을 받는 프로세스가 자기 요청을 보내는 구조가 아니고, 5초 막힘은 따로 막는다(docs/rules/perf-db.md).
 *
 * 어떻게: 서버를 띄우는 시험 파일이 800개가 넘어 파일마다 적지 않는다. Node 의 진단 채널로 요청이 올 때 그 서버의 시한만 올린다(prototype 을 바꾸지 않는다).
 *   · **열려 있는 동안만** 올린다. 응답 도중 close() 하거나 unref() 한 서버는 원래 값으로 되돌린다 — 두면 시험 프로세스가 그 연결 때문에 늘린 시한만큼 살아 있다
 *     (실측: 응답 도중 close() 한 서버의 연결은 유지 시한까지 남는다).
 *   · 시험이 **스스로 정한 값**(1 · 120_000 …)은 건드리지 않는다. 기본값과 같은 5000 을 적은 것은 기본값과 가를 수 없어 함께 올라간다.
 * 못 막는 것: 서버가 **다른 프로세스**(시험이 띄운 포탈)인데 시험 쪽이 5초 넘게 막히는 꼴 — 그 서버의 시계는 막히지 않는다. 그런 시험은 요청에 `connection: close` 를 쓴다.
 */
import { subscribe } from 'node:diagnostics_channel';
import http from 'node:http';

const DEFAULT_MS = http.createServer().keepAliveTimeout;   // 이 Node 의 기본값(22 에서 5000)
export const LONG_MS = 120_000;                            // npm test 의 파일 시한(--test-timeout)과 같다 — 이보다 오래 막히면 시험 자체가 시한으로 실패한다

const _raised = new WeakSet();   // 이 파일이 올려 둔 서버

/** 이 서버의 유휴 연결 시한을 지금 상태에 맞춘다 — 응답 머리말(Keep-Alive: timeout)과 응답 뒤의 타이머가 모두 이 값을 읽는다. */
const adjust = ({ server }) => {
  if (!server || (server.keepAliveTimeout !== DEFAULT_MS && server.keepAliveTimeout !== LONG_MS)) return;   // 시험이 정한 값
  const open = server.listening && !server._unref;
  if (server.keepAliveTimeout === DEFAULT_MS) { if (open) { _raised.add(server); server.keepAliveTimeout = LONG_MS; } }
  else if (!open && _raised.delete(server)) server.keepAliveTimeout = DEFAULT_MS;                          // 시험이 같은 값(LONG_MS)을 스스로 정했으면 _raised 에 없다
};
subscribe('http.server.request.start', adjust);     // 머리말을 쓰기 전
subscribe('http.server.response.finish', adjust);   // 유휴 타이머를 걸기 전 — 응답 도중 닫힌 서버를 여기서 되돌린다
