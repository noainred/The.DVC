/**
 * test/_keepAlive.js — 시험 서버의 유휴 연결을 **시험 길이보다 오래** 둔다(2026-12-24 · `_isolateConfig.js` 가 불러 모든 시험 파일에 걸린다 · 시험 전용이라 릴리스 없음).
 *
 * 왜: Node http 서버는 유휴 연결을 5초(keepAliveTimeout 기본값) 뒤 닫는다. 시험은 서버와 클라이언트가 **한 프로세스**라, 소스 전수 훑기 같은 동기 시험이 5초 넘게 이벤트 루프를 막으면
 *   풀리는 순간 다음 시험의 요청이 남아 있던 연결에 먼저 실리고, 곧이어 밀려 있던 서버 타이머가 그 연결을 닫는다 → `fetch failed` · `read ECONNRESET`.
 *   부하가 걸린 전량 실행에서만 났다(auditCoverage3111 A18 — 앞 시험 9.2초 · unreadNote1202 F18-2 — 앞 시험 11.5초). 앞에 7초 막힘을 넣으면 두 파일 모두 3번에 3번 실패한다.
 *   제품 결함이 아니다 — 포탈은 요청을 받는 프로세스가 자기 요청을 보내는 구조가 아니고, 5초 막힘은 따로 막는다(docs/rules/perf-db.md).
 *
 * 어떻게: 서버를 띄우는 시험 파일이 800개가 넘어 파일마다 적지 않는다. Node 의 진단 채널로, 응답이 끝나 유휴 타이머가 걸린 **그 소켓의 시한만** 늘린다(prototype 도 서버의 값도 바꾸지 않는다).
 *   → 응답 머리말은 `Keep-Alive: timeout=5` 그대로라 클라이언트는 예전처럼 약 4초 뒤 스스로 놓는다.
 *   ⚠ 서버의 keepAliveTimeout 을 바꾸지 말 것 — 두 판이 틀렸다(반증): ① 올려 둔 채 두자 머리말까지 120 이 되어, 응답을 취소한 뒤 한 번도 쓰이지 않은 연결을 클라이언트가 118초 쥐었다. `server.close()` 는 요청을 받은 적 없는 연결을
 *     닫지 않으므로 시험이 다 통과한 뒤에도 프로세스가 남아 파일 시한(120초)으로 실패했다(bmUsageNextGb 도 4초 → 31초). ② 그 순간만 올렸다 되돌리자, 한꺼번에 끝난 다른 응답(본문을 덜 받은 연결)이 올려 둔 값을 읽었다.
 *   · 늘리지 않는 연결: 닫히거나 unref() 한 서버 · 요청 본문이 끝내 다 오지 않은 연결 — 시험 프로세스를 늘린 시한만큼 붙잡는다. 본문보다 먼저 답한 요청(인증 거부 등)은 **본문이 다 온 때** 늘린다.
 *   · 시험이 **스스로 정한 값**(1 · 120_000 …)은 건드리지 않는다. 기본값과 같은 5000 을 적은 것은 기본값과 가를 수 없어 함께 늘어난다.
 * 못 막는 것: 서버가 **다른 프로세스**(시험이 띄운 포탈)인데 시험 쪽이 5초 넘게 막히는 꼴 — 그 서버의 시계는 막히지 않는다. 그런 시험은 요청에 `connection: close` 를 쓴다.
 *   응답을 받은 순간 바로 막혀 요청 본문이 아직 서버에 닿지 않은 꼴(큰 본문 · 100-continue)도 남는다.
 */
import { subscribe } from 'node:diagnostics_channel';
import http from 'node:http';

const DEFAULT_MS = http.createServer().keepAliveTimeout;   // 이 Node 의 기본값(22 에서 5000)
export const LONG_MS = 120_000;                            // npm test 의 파일 시한(--test-timeout)과 같다 — 이보다 오래 막히면 시험 자체가 시한으로 실패한다

const keep = (server) => !!server?.listening && !server._unref && server.keepAliveTimeout === DEFAULT_MS;
subscribe('http.server.response.finish', ({ request, server, socket }) => {   // Node 는 이 알림 바로 뒤, 같은 호출 안에서 이 소켓에 유휴 타이머를 건다
  if (!keep(server) || !socket) return;
  const lift = () => { if (keep(server) && socket.timeout >= DEFAULT_MS && socket.timeout < LONG_MS) socket.setTimeout(LONG_MS); };   // 다음 요청이 이미 왔으면 0 이다 — 건드리지 않는다
  if (request.complete) process.nextTick(lift); else request.once('end', lift);
});
