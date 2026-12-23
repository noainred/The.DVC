/**
 * osSecurityWatch.js(회차 지켜보기 상태 기계) 시험 — 반증 6회차 뒤 재설계.
 *  (a) 상태 × 사건 표 — 지켜보기 상태마다 사건 하나가 무엇을 바꾸나(지켜보는 회차 · 끝 처리 · 보낸 요청 · 띠 · 시계)
 *  (b) 무작위 사건열 속성 시험 — 시드 고정 · 가짜 서버(실행 상태 · 요청이 서버에 닿는 순간의 값 · 지연 · 순서 바뀜 · 대체된 응답 · 시한) 위에서
 *      모듈 머리말의 불변식 I1 ~ I11 을 매 단계 검사하고, 끝에 '조용한 꼬리'(회차 없음 · 사람 동작 없음)에서 지켜보기가 제한 시간 안에 끝나는지 본다.
 */
import { describe, it, expect } from 'vitest';
import * as W from './osSecurityWatch.js';
import { runStateText, busyText, STARTING_TEXT, UNKNOWN_HEAD, BUSY_TITLE, SESSION_CHANGED_TEXT } from './osSecurityText.js';
import { Drive, T0, run, svcBody, baseBody, downBody, okR, failR, expiredR } from '../../test/_osSecWatchKit.js';

const fmt = (t) => `@${t}`;
const band = (s) => W.runView(s);
const plan = (s) => { const p = W.timerPlan(s); return p ? `${p.path}:${p.delay}` : null; };
const wid = (s) => (s.watch ? s.watch.id : null);

// ── (a) 상태 × 사건 표 ─────────────────────────────────────────────────────────────────────────────────────────
// 상태(앞 사건열) — 이름 붙여 여러 사건과 짝짓는다
const ST = {
  idle: ['open', 'base ok -', 'svc ok -'],
  watchSvc: ['open', 'base ok -', 'svc ok r1:5'],                     // /service 가 처음 본 회차(살아 있음)
  watchBase: ['open', 'svc 500', 'base ok r1:5'],                     // 전체 현황이 심은 회차(/service 실패 1)
  baseFirst: ['open', 'base ok r1:5'],                                // 처음 — 전체 현황이 먼저 닿아 심음(/service 는 가는 중)
  pre202: ['open', 'base ok -', 'svc ok -', 'reload', 'svc ok -'],    // 다시 읽기의 전체 현황이 가는 중
  watch202: ['open', 'base ok -', 'svc ok -', 'run 202 r9'],          // 202 — /service 응답 전(진행 모름 · 묻는 중)
  watch202run: ['open', 'base ok -', 'svc ok -', 'run 202 r9', 'svc ok r9:3'],
  stale: ['open', 'base ok -', 'svc ok r1:5', 'tick', 'svc 500', 'tick', 'svc 500', 'base ok r1:6'],   // 못 읽음 문턱(실패 2) — 자동 전체 현황이 r1 6 을 받음
  denied: ['open', 'base ok -', 'svc ok r1:5', 'tick', 'svc 403', 'base ok r1:6'],
  star: ['open', 'base ok -', 'svc ok -', 'run 409 busy null'],       // 세우는 중의 409 — '*'
  starting: ['open', 'base ok -', 'svc ok -', 'run 409 busy null', 'svc ok *'],
  err: ['open', 'svc ok -', 'base 403'],
  errSeen: ['open', 'svc ok -', 'base ok -', 'reloadBase', 'base 403'],   // 값을 받은 적이 있는 뒤의 오류 상자
  pre202x: ['open', 'base ok -', 'svc ok -', 'reload', 'svc ok -', 'base ok r1:5'],   // 더 새 /service(안 돎) 때문에 심지 않은 옛 전체 현황(r1)
  // 반증 10회차
  errDenied: ['open', 'base ok -', 'svc ok r1:5', 'reload', 'base 403', 'svc 403'],   // 도구 거부 — 오류 상자 · /service 도 403
  errPost: ['open', 'base ok -', 'svc ok -', 'post', 'reloadBase', 'base 403'],          // POST 가 가는 동안 오류 상자
  lateNull: ['open', 'base ok -', 'svc ok r1:5', 'post', 'tick', 'svc ok -', 'late 409 busy null'],   // 끝 뒤에 닿은 세우는 중 409 — 새로 읽기가 가는 중 · 알림 기다림
  duringPost: ['open', 'base ok -', 'svc ok -', 'reload', 'post', 'base ok -', 'svc ok r5:1'],         // POST 가 가는 동안 그 전에 보낸 /service 가 r5 를 심음
};
const ROWS = [
  // 지켜보지 않음
  ['idle', 'svc 의 도는 회차를 본 순간부터 지켜본다(남이 · 주기로 시작한 회차)', ['reload', 'base ok -'], 'svc ok r2:1', { watch: 'r2', ends: 0, band: 'run', plan: 'svc:3000' }],
  ['idle', '세우는 중을 본 순간부터 \'*\' 로 지켜본다', ['reload', 'base ok -'], 'svc ok *', { watch: '*', band: 'starting' }],
  ['idle', '돌지 않으면 시계가 없다(상시 폴링 없음 · I10)', ['reload', 'base ok -'], 'svc ok -', { watch: null, band: null, plan: null, out: [] }],
  ['idle', '전체 현황의 도는 회차로 지켜보기를 심는다', ['reload', 'svc 500'], 'base ok r3:2', { watch: 'r3', band: 'run' }],
  ['idle', '더 나중에 보낸 /service(안 돎)가 이미 있으면 옛 전체 현황(도는 중)은 심지 않는다(W3-4) — 두 응답이 어긋나 확인 시계는 건다(I13 다 · 반증 10회차)', ['reload', 'svc ok -'], 'base ok r3:2', { watch: null, band: null, plan: 'check:3000' }],
  ['idle', 'I13 다 — 그 확인 읽기가 둘 다 안 돎이면(그 사이 끝난 회차) 확인도 끝 · 시계 없음', ['reload', 'svc ok -', 'base ok r3:2', 'tick', 'base ok -'], 'svc ok -', { watch: null, plan: null, checkNull: true, ends: 0 }],
  ['idle', 'I13 다 — 그 확인 읽기가 그 회차를 보이면(그 사이 시작한 회차) 지켜본다(서버는 도는데 띠가 없는 채로 멈추지 않음)', ['reload', 'svc ok -', 'base ok r3:2', 'tick'], 'base ok r3:4', { watch: 'r3', band: 'run', checkNull: true }],
  ['idle', 'I13 다 — 앞 것이 끝 처리 전에 보낸 값이면(끝난 회차의 옛 모습) 어긋남이 아니다 — 끝의 전체 현황이 실패해도 시계 없음', ['reload', 'base ok -', 'svc ok r1:1', 'reloadBase', 'base ok r1:2', 'tick', 'svc ok -'], 'base 0', { watch: null, plan: null, ends: 0 }],
  ['idle', 'I13 다 — 더 나중에 보낸 전체 현황(안 돎)이 먼저 와 있으면 늦게 닿은 옛 /service(도는 중)는 심지 않고 확인 시계', ['reload', 'reloadBase', 'base ok -'], 'svc ok r3:2', { watch: null, plan: 'check:3000' }],
  // 반증 11회차 L-2 를 넣으며: 이 조건이 없으면 /service 만 실패하는 동안 확인이 풀리지 않아 이어 읽기(36초)가 끝없이 돌았다
  ['idle', 'I13 다 · L-2 — 그 /service 를 받은 뒤에 보낸 전체 현황이 안 돎이면 정해진 것 — /service 가 실패해도 확인이 풀린다(시계 · 시도 수 없음)', ['reload', 'reloadBase', 'base ok -', 'svc ok r3:2', 'tick', 'base ok -'], 'svc 500', { watch: null, plan: null, checkNull: true }],
  ['idle', '지켜보지 않으면 /service 실패가 전체 현황을 부르지 않는다(W9)', ['run 409 nt'], 'svc 500', { out: [], plan: null }],
  ['idle', '409 no-targets — 지켜보지 않고 진행만 한 번 묻는다(K32)', [], 'run 409 nt', { watch: null, out: ['svc'] }],
  ['idle', '202 — 그 회차를 지켜보고 진행을 묻는다 · 응답 전 띠는 진행 모름(묻는 중)', [], 'run 202 r9', { watch: 'r9', out: ['svc'], band: 'unknown', text: '진행 상태를 묻는 중입니다' }],
  ['idle', 'runId 없는 202 — 다음에 보는 회차(\'*\')', [], 'run 202 -', { watch: '*', out: ['svc'] }],
  ['idle', '409 busy runId — 그 회차를 지켜본다(W4-2)', [], 'run 409 busy x9', { watch: 'x9', out: ['svc'] }],
  ['idle', '409 busy runId null — 세우는 중(\'*\') · 띠 · 머리 · 설명이 같은 말(W6-3)', [], 'run 409 busy null', { watch: '*', out: ['svc'] }],
  ['idle', '그 밖의 /run 응답(503 등)은 지켜보기 · 요청 · 알림을 바꾸지 않고 가는 POST 표지만 내린다(반증 8회차 관찰 1)', ['post'], 'late 503', { watch: null, out: [], plan: null, postNull: true, notice: null }],
  ['idle', '— 가는 POST 가 없을 때의 그 밖의 응답은 아무것도 바꾸지 않는다(같은 객체)', [], 'late 503', { same: true }],
  ['idle', '다시 읽기 — 전체 현황 + /service(같은 사건)', [], 'reload', { out: ['base', 'svc'] }],
  ['idle', '쓰기 성공 — 전체 현황만(오류 상자가 아닐 때)', [], 'reloadBase', { out: ['base'] }],
  ['idle', '시계가 없을 때의 늦은 시계는 버린다', [], 'tick old', { same: true }],
  // /service 로 지켜봄(살아 있음)
  ['watchSvc', '같은 회차 — 계속(3초)', ['tick'], 'svc ok r1:9', { watch: 'r1', ends: 0, plan: 'svc:3000', done: 9 }],
  ['watchSvc', '돌지 않음 — 끝 처리 한 번 · 전체 현황을 다시 읽는다', ['tick'], 'svc ok -', { watch: null, ends: 1, out: ['base'], band: null, plan: null }],
  ['watchSvc', '두 폴링 사이에 회차가 바뀜 — 앞 회차 끝 · 새 회차를 지켜봄', ['tick'], 'svc ok r2:1', { watch: 'r2', ends: 1, out: ['base'], band: 'run' }],
  ['watchSvc', '앞 회차가 끝나고 다음을 세우는 중 — 앞 회차 끝 · \'*\'(W5-1)', ['tick'], 'svc ok *', { watch: '*', ends: 1, out: ['base'], band: 'starting' }],
  ['watchSvc', 'runner 없는 /service 응답은 돌지 않음(옛 판정과 같게)', ['tick'], 'svc ok {}', { watch: null, ends: 1 }],
  ['watchSvc', '/service 가 살아 있으면 나중에 보낸 전체 현황의 안 돎도 끝을 정하지 않는다(N1 ②)', ['reload', 'svc ok r1:6', 'reloadBase'], 'base ok -', { watch: 'r1', ends: 0, band: 'run', done: 6 }],
  ['watchSvc', '같은 회차의 진행 수는 큰 쪽(뒤로 가지 않음 · N1 ③)', ['reload', 'svc ok r1:52', 'reloadBase'], 'base ok r1:46', { done: 52, src: 'svc' }],
  // 반증 11회차(W 수정 중 넓은 시드 55012 에서 찾음 — 10회차 판에도 있던 것): 최고치를 한 칸에 두어 다른 회차를 보인 응답이 앞 회차의 최고치를 덮었다(29 → 0)
  ['watchSvc', 'I7 — 최고치는 회차마다: 권한 없는 전체 현황이 다른 회차(r6)를 보였다가 안 돎이 되어도 앞 회차(r1)의 띠는 뒤로 가지 않는다', ['reloadBase', 'base ok r1:29', 'reloadBase', 'base ok r6:0', 'reloadBase'], 'base ok -', { watch: 'r1', band: 'run', done: 29, src: 'base' }],
  ['watchSvc', '실패 1 — 3초 · 자동 전체 현황 없음', ['tick'], 'svc 500', { out: [], plan: 'svc:3000', ends: 0 }],
  ['watchSvc', '403 — /service 는 더 묻지 않고 전체 현황을 한 번 · 그 뒤 36초마다(I8 · I9)', ['tick'], 'svc 403', { out: ['base'], plan: null }],
  ['watchSvc', '늦은 시계(계획이 바뀐 뒤)는 버린다', [], 'tick old', { same: true }],
  ['watchSvc', '전체 현황의 안 돎을 받아 둔 뒤 /service 가 못 읽음이 되면 그 값으로 끝낸다(재확인 · I4 · I6)', ['reloadBase', 'base ok -', 'tick', 'svc 500', 'tick'], 'svc 500', { watch: null, ends: 1, out: [], band: null }],
  ['watchSvc', '시계 — 앞 응답이 온 뒤에만 /service(겹친 조회 없음 · W4-7)', [], 'tick', { out: ['svc'], plan: null }],
  // 전체 현황으로 지켜봄(/service 실패 1 — 살아 있다고 봄)
  ['watchBase', '그 뒤 /service 가 돌지 않음 — 끝(시작 뒤에 보냄)', ['tick'], 'svc ok -', { watch: null, ends: 1 }],
  ['baseFirst', '전체 현황을 심을 때 가던 /service(그 전에 보냄)는 끝을 정하지 않는다', [], 'svc ok -', { watch: 'r1', ends: 0, band: 'run', plan: 'svc:3000' }],
  // 202 — 진행 모름
  ['watch202', '/service 실패 — 진행 모름(읽지 못하고 있음) · 잠금 유지', [], 'svc 500', { watch: 'r9', band: 'unknown', text: '진행 상태를 읽지 못하고 있습니다' }],
  ['watch202', '빨리 끝난 회차 — 첫 /service 가 벌써 안 돎이어도 끝 처리(X1 · R1)', [], 'svc ok -', { watch: null, ends: 1, out: ['base'] }],
  ['pre202', '202 전에 보낸 전체 현황(안 돎)은 띠를 풀지 않는다(N1)', ['run 202 r9'], 'base ok -', { watch: 'r9', ends: 0, band: 'unknown' }],
  ['watch202run', '/service 가 진행 수를 준다', ['tick'], 'svc ok r9:4', { band: 'run', done: 4, src: 'svc' }],
  // 못 읽음(연속 실패 2 · 자동 전체 현황이 r1 6)
  ['stale', '띠의 진행 수 · 시각은 그 값을 준 전체 현황의 것(V13)', [], 'wait 0', { band: 'run', done: 6, src: 'base', textRe: /\(진행 수는 @\d+에 보낸 전체 현황의 값\)/ }],
  ['stale', '실패 뒤 성공하면 폴링은 다시 3초(K4)', ['tick'], 'svc ok r1:7', { plan: 'svc:3000' }],
  ['stale', '못 읽음으로 전체 현황이 끝낸 뒤, 그 전에 보낸 /service 가 늦게 도는 중을 알려도 되살리지 않는다(fence · I3)', ['tick', 'svc 500', 'tick', 'svc 500', 'tick', 'svc 500', 'tick', 'base ok -'], 'svc ok r1:9', { watch: null, ends: 0, plan: null }],
  ['stale', '못 읽는 동안 다시 읽은 전체 현황의 안 돎이 끝을 정한다(R6 · K15)', ['reload', 'svc 500'], 'base ok -', { watch: null, ends: 1, out: [] }],
  ['stale', '실패 3 · 4 는 자동 전체 현황 없음 · 5 에서 다시(간격 상한 — I8)', ['tick', 'svc 500', 'tick', 'svc 500', 'tick'], 'svc 500', { out: ['base'] }],
  ['stale', '시작 뒤에 보낸 전체 현황이 가는 중이면 자동 다시 읽기는 덮는다(W5-2 · W4-4)', ['tick', 'svc 500', 'reload', 'svc 500', 'tick'], 'svc 500', { out: [] }],
  ['stale', '폴링 간격은 실패 수로 넓힌다(상한 4배)', ['tick', 'svc 500', 'tick', 'svc 500', 'tick'], 'svc 500', { plan: 'svc:12000' }],
  // 권한 거절
  ['denied', '/service 를 시계로 묻지 않고 전체 현황을 36초마다(I9 · I8)', [], 'wait 0', { plan: `base:${W.BASE_EVERY_MS}`, band: 'run', text: '권한이 없어 더 묻지 않습니다' }],
  ['denied', '36초 시계 — 전체 현황만(/service 없음)', [], 'tick', { out: ['base'] }],
  ['denied', '그 전체 현황이 안 돎 — 끝(못 읽는 중이라 전체 현황이 정함 · R13)', ['tick'], 'base ok -', { watch: null, ends: 1, out: [] }],
  ['denied', '다시 읽기 — /service 를 한 번 다시 묻는다(사람의 동작 · I9)', [], 'reload', { out: ['base', 'svc'] }],
  ['denied', '다시 읽기의 /service 가 또 403 — 함께 보낸 전체 현황이 덮어 더 보내지 않는다(W4-4)', ['reload'], 'svc 403', { out: [] }],
  ['denied', '다시 읽기의 /service 가 살아나면 전체 현황의 안 돎으로 끝내지 않는다(R17)', ['reload', 'svc ok r1:7'], 'base ok -', { watch: 'r1', ends: 0 }],
  // '*'
  ['star', '세우는 중 — 끝이 아니다(I5 · W5-1)', [], 'svc ok *', { watch: '*', ends: 0, band: 'starting', plan: 'svc:3000' }],
  ['star', '세우기가 대상 0 으로 끝남 — \'*\' 끝', [], 'svc ok -', { watch: null, ends: 1 }],
  ['starting', '세운 뒤 도는 회차 — 이름을 붙인다(끝 처리 없음)', ['tick'], 'svc ok r5:9', { watch: 'r5', ends: 0, band: 'run', done: 9 }],
  ['starting', '세우는 중을 본 뒤 /service 가 계속 실패해도 더 새 전체 현황(도는 중)이 띠를 정한다(W6-1)', ['tick', 'svc 500', 'tick'], 'svc 500', { out: ['base'] }],
  ['starting', '— 그 전체 현황이 r5 1234 를 주면 띠는 그 값 · 못 읽음(W6-1)', ['tick', 'svc 500', 'tick', 'svc 500'], 'base ok r5:34', { band: 'run', done: 34, src: 'base', text: '진행 상태를 읽지 못하고 있습니다' }],
  ['starting', '/service 가 살아 있을 때 전체 현황의 도는 회차는 \'*\' 에 이름만 붙인다', ['reload', 'svc ok *', 'reloadBase'], 'base ok r5:2', { watch: 'r5', ends: 0, band: 'run' }],
  // 오류 상자
  ['err', '오류 상자 — 지켜보기 · 시계 · 띠 없음(I10)', [], 'wait 0', { watch: null, band: null, plan: null }],
  ['err', '오류 상자에서 /service 가 도는 회차를 보여도 지켜보지 않는다', ['reload'], 'svc ok r1:1', { watch: null, plan: null }],
  ['err', '오류 상자에서 다른 사유로 실패하면 그 사유로(W3-6)', ['reloadBase'], 'base 0', { errNot403: true }],
  ['err', '회복 — 전체 현황의 도는 회차로 지켜본다', ['reloadBase'], 'base ok r2:3', { watch: 'r2', band: 'run' }],
  ['errSeen', '값을 받은 적이 있어도 오류 상자를 보이는 중이면 다른 실패는 한 줄이 아니라 상자로(W3-6)', ['reloadBase'], 'base 0', { errNot403: true, staleNull: true }],
  ['pre202x', '202 전에 받은 응답(다른 회차가 도는 중)은 띠 값이 아니다 — 진행 모름(W3-2)', [], 'run 202 r9', { watch: 'r9', band: 'unknown' }],
  // 반증 7회차 — W7-1(늦게 닿은 /run 응답) · W7-3 · W7-4 · W7-5 · 자동 전체 현황 차례(관찰)
  ['idle', 'W7-1 — POST 가 가는 동안 그 회차를 다른 응답으로 지켜보고 끝냈으면 늦게 닿은 202 는 다시 지켜보지 않는다(끝 처리 한 번)', ['post', 'reload', 'base ok r9:1', 'svc ok r9:1', 'tick', 'svc ok -', 'base ok -'], 'late 202 r9', { watch: null, ends: 0, out: ['svc'], noticeEnded: true, plan: null }],
  ['idle', 'W8-3 — 끝 처리 뒤에 보낸 POST 가 그 회차를 도는 중이라 하면(틀린 끝 · id 를 다시 쓰는 서버) 되살려 지켜본다 · 이미 끝났다고 단정하지 않음', ['reload', 'base ok r9:1', 'svc ok r9:1', 'tick', 'svc ok -', 'base ok -'], 'run 202 r9', { watch: 'r9', ends: 0, noticeEnded: false, notice: 'run:bound' }],
  ['idle', 'W8-3 — 끝 처리 뒤에 보낸 응답이 그 회차를 도는 중이라 하면 되살린다(틀린 끝 — runner 칸 없는 200 이 끝냄)', ['reload', 'base ok -', 'svc ok r1:1', 'tick', 'svc ok {}', 'base ok r1:9', 'reload', 'base ok r1:12'], 'svc ok r1:12', { watch: 'r1', band: 'run', done: 12 }],
  ['idle', 'W8-3 — 끝 처리 전에 보낸 옛 응답은 그 회차를 되살리지 못한다(W7-1 유지)', ['reload', 'base ok -', 'svc ok r1:1', 'reloadBase', 'tick', 'svc ok -'], '#3 base ok r1:2', { watch: null }],
  ['idle', 'W7-1 — 늦게 닿은 409 busy(끝낸 회차)도 다시 지켜보지 않는다', ['post', 'reload', 'base ok r9:1', 'svc ok r9:1', 'tick', 'svc ok -', 'base ok -'], 'late 409 busy r9', { watch: null, ends: 0, noticeEnded: true }],
  ['idle', 'W7-1 — POST 가 가는 동안 앞 회차가 끝났고 응답이 새 회차면 지켜본다', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -', 'base ok -'], 'late 202 r2', { watch: 'r2', ends: 0, band: 'unknown', noticeEnded: false }],
  ['idle', 'W7-1 — 끝 처리 뒤에 닿은 이름 없는 409(세우는 중)는 바로 믿지 않고 새로 읽는다', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -', 'base ok -'], 'late 409 busy null', { watch: null, out: ['svc', 'base'] }],
  ['idle', 'W7-1 — 지켜보기가 POST 뒤에 안 것이면(더 새 값) 늦은 응답의 다른 회차로 바꾸지 않는다', ['post', 'reload', 'base ok -', 'svc ok r5:1'], 'late 202 r6', { watch: 'r5', ends: 0 }],
  // 반증 11회차 W11-2 — 지켜보는 중의 /run 응답은 지켜보기를 바꾸지 않는다(예전 기대값: POST 전에 보낸 응답이 알려 준 지켜보기면 POST 가 이겨 앞 회차 끝 — 보낸 차례 ≠ 닿은 차례라 I3 을 어겼다)
  ['watchSvc', 'W11-2 — 지켜보는 중(POST 전에 보낸 응답이 알려 준 r1)에 닿은 409 busy r2 는 지켜보기를 바꾸지 않는다 — 알림은 기다리고 그 뒤 /service 가 정한다', ['post'], 'late 409 busy r2', { watch: 'r1', ends: 0, out: ['svc'], notice: 'busy:pending' }],
  ['watchSvc', 'W11-2 — 그 /service 가 r2 를 보이면 그때 앞 회차 끝 · r2 를 지켜보고 알림을 묶는다', ['post', 'late 409 busy r2'], 'svc ok r2:3', { watch: 'r2', ends: 1, out: ['base'], notice: 'busy:bound' }],
  ['watchSvc', 'W11-2 — 그 /service 가 r1 을 보이면 r2 는 이미 끝난 회차 — 지켜보기 그대로 · 알림은 그 사이 끝났습니다', ['post', 'late 409 busy r2'], 'svc ok r1:9', { watch: 'r1', ends: 0, notice: 'busy:ended' }],
  ['idle', '알림 — 202 는 그 회차의 지켜보기에 묶인다', [], 'run 202 r9', { notice: 'run:bound' }],
  ['watch202run', '알림 — 그 회차가 끝나면 시작 알림을 치운다(X1)', ['tick'], 'svc ok -', { notice: null }],
  ['watch202run', '알림 — 오류 상자로 지켜보기를 내리면 기다림으로(상자뿐이라 보이지 않음 · 회복한 값이 정한다)', ['reload'], 'base 403', { notice: 'run:pending', watch: null }],
  ['watch202run', 'W7-2 — 회복한 전체 현황이 안 돎이면(그동안 끝남) 시작 알림을 치운다', ['reload', 'base 403', 'reloadBase'], 'base ok -', { notice: null, watch: null }],
  ['watch202run', 'N1 — 회복한 전체 현황이 그 회차가 아직 돈다고 하면 시작 알림을 다시 묶는다', ['reload', 'base 403', 'reloadBase'], 'base ok r9:5', { notice: 'run:bound', watch: 'r9' }],
  ['star', '알림 — 세우던 회차에 이름이 붙으면(돌기 시작) 세우는 중 알림을 치운다(W7-3)', [], 'svc ok r5:1', { notice: null, watch: 'r5' }],
  ['star', '알림 — 세우는 중이 이어지면 그대로', [], 'svc ok *', { notice: 'busy:bound' }],
  // W8-1 의 장면(POST 전에 보낸 /service 가 남의 회차 r8 을 심음) — 11회차부터 202 가 바로 이기지 않고 그 뒤 /service 가 정한다(W11-2 · 예전 기대값: 202 에 watch r9 · ends 1)
  ['idle', 'W8-1 · W11-2 — POST 전에 보낸 /service 가 심은 지켜보기(r8)는 늦은 202(r9)가 바꾸지 않는다 — 시작 알림은 기다리고 진행을 한 번 묻는다', ['reload', 'post', 'base ok -', 'svc ok r8:50'], 'late 202 r9', { watch: 'r8', ends: 0, out: ['svc'], notice: 'run:pending' }],
  ['idle', 'W8-1 — 그 다음 /service 가 r9 를 보이면 r8 끝 · r9 를 지켜보고 시작 알림이 묶여 남는다', ['reload', 'post', 'base ok -', 'svc ok r8:50', 'late 202 r9'], 'svc ok r9:1', { watch: 'r9', ends: 1, notice: 'run:bound' }],
  // 반증 11회차 W11-2 재현(repro/w11-i3) — 먼저 보낸 /service(#2)가 서버에는 POST 뒤에 닿아 r2(그 사이 다른 사람이 시작)를 보였다: 늦은 202(r1)가 r2 를 끝 처리하고
  // r1 을 지켜봐, 다음 /service 가 r2 를 되살려 같은 회차를 두 번 끝냈다(I3). 이제 r2 는 실제로 끝날 때 한 번만 끝난다
  ['idle', 'W11-2 — 늦게 닿은 202(r1)는 도는 회차(r2)를 끝 처리하지 않는다', ['open', 'base ok -', 'post', 'svc ok r2:0'], 'late 202 r1', { watch: 'r2', ends: 0, ended: [], notice: 'run:pending', band: 'run' }],
  ['idle', 'W11-2 — 그 뒤 /service 가 r2 를 보이면 r1 은 그 사이 끝난 회차(알림 글 끝에 붙음) · r2 를 이어 지켜봄', ['open', 'base ok -', 'post', 'svc ok r2:0', 'late 202 r1'], 'svc ok r2:3', { watch: 'r2', ends: 0, notice: 'run:ended', done: 3 }],
  ['idle', 'W11-2 — r2 가 끝나면 끝 처리는 그때 한 번(ended r2 하나)', ['open', 'base ok -', 'post', 'svc ok r2:0', 'late 202 r1', 'svc ok r2:3', 'tick'], 'svc ok -', { watch: null, ends: 1, ended: ['r2'] }],
  ['star', 'W11-2 — 세우는 중(\'*\')을 지켜보는 동안 닿은 202(r9)도 이름을 붙이지 않는다 — 그 뒤 /service 가 r9 를 보이면 이름을 붙이고 알림을 묶는다', ['post', 'late 202 r9'], 'svc ok r9:1', { watch: 'r9', ends: 0, notice: 'run:bound' }],
  ['star', 'W11-2 — 그 /service 가 아직 세우는 중이면 r9 는 그 사이 끝난 회차(한 번에 한 회차 — 다음 회차를 세우는 중)', ['post', 'late 202 r9'], 'svc ok *', { watch: '*', ends: 0, notice: 'run:ended' }],
  ['star', 'W11-2 — 세우는 중을 지켜볼 때 닿은 202 는 지켜보기 · 알림만(이름 붙임 없음)', ['post'], 'late 202 r9', { watch: '*', ends: 0, out: ['svc'], notice: 'run:pending', band: 'starting' }],
  ['idle', 'W8-1 — POST 뒤에 보낸 응답이 심은 지켜보기(r5)는 늦은 202(r6)가 바꾸지 않고, 알림은 r6 을 기다린다', ['post', 'reload', 'base ok -', 'svc ok r5:5'], 'late 202 r6', { watch: 'r5', ends: 0, notice: 'run:pending' }],
  ['idle', '— 그 뒤(알림 뒤에 보낸) /service 가 r5 를 보이면 r6 은 이미 끝난 것(알림 글 끝에 붙음)', ['post', 'reload', 'base ok -', 'svc ok r5:5', 'late 202 r6'], 'svc ok r5:6', { watch: 'r5', notice: 'run:ended' }],
  ['idle', '— 그 /service 가 r6 을 보이면 r6 을 지켜보고 알림을 묶는다', ['post', 'reload', 'base ok -', 'svc ok r5:5', 'late 202 r6'], 'svc ok r6:1', { watch: 'r6', notice: 'run:bound' }],
  ['idle', 'W8-2 — 끝 처리 뒤에 닿은 이름 없는 409 busy null 의 알림은 새로 읽기 동안 기다린다', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -', 'base ok -'], 'late 409 busy null', { watch: null, notice: 'busy:pending' }],
  ['idle', 'W8-2 — 새로 읽기가 세우는 중 지켜보기를 심으면 그 알림을 그 지켜보기에 묶는다(사라지지 않음)', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -', 'base ok -', 'late 409 busy null'], 'svc ok *', { watch: '*', notice: 'busy:bound' }],
  ['idle', 'W8-2 — 새로 읽기가 안 돎이면 세우던 회차는 끝났다 — 세우는 중 알림을 치운다', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -', 'base ok -', 'late 409 busy null'], 'svc ok -', { watch: null, notice: null }],
  ['idle', 'W8-2 — runId 없는 202 도 같다(새로 읽기가 도는 회차를 보이면 묶음)', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -', 'base ok -', 'late 202 -'], 'svc ok r7:1', { watch: 'r7', notice: 'run:bound' }],
  ['idle', '알림 — 기다리는 알림은 권한 없는 관측(/service 가 살아 있을 때의 전체 현황 — 끝을 정하지 못하는 값)이 정하지 않는다', ['post', 'reload', 'base ok -', 'svc ok r5:5', 'late 202 r6', 'reloadBase'], 'base ok -', { watch: 'r5', notice: 'run:pending' }],
  ['idle', '알림 — 기다리는 알림은 그 알림 전에 보낸 응답이 정하지 않는다(POST 보다 먼저 처리됐을 수 있다 — 알림 뒤에 보낸 응답이 정함)', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -', 'late 409 busy null'], 'base ok -', { watch: null, notice: 'busy:pending' }],
  ['idle', 'W8-3 — 이미 끝남이던 알림은 끝 뒤에 보낸 응답이 그 회차를 되살리면 다시 묶인다(글에서 이미 끝남이 빠짐) · 끝낸 기억에서도 뺀다', ['post', 'reload', 'base ok r9:1', 'svc ok r9:1', 'tick', 'svc ok -', 'base ok -', 'late 202 r9'], 'svc ok r9:3', { watch: 'r9', notice: 'run:bound', noticeEnded: false, ended: [] }],
  ['idle', 'W8-3 — 세우는 중(\'*\')에 이름을 붙이며 되살려도 끝낸 기억에서 뺀다', ['reload', 'base ok -', 'svc ok r1:1', 'tick', 'svc ok *', 'base ok *', 'tick'], 'svc ok r1:2', { watch: 'r1', ends: 0, ended: [] }],
  ['idle', 'W8-3 — 되살린 회차를 다시 끝내면 그 끝의 fence 로 — 그 사이에 보낸 POST 의 늦은 409 는 다시 지켜보지 않는다', [...['post', 'reload', 'base ok r9:1', 'svc ok r9:1', 'tick', 'svc ok -', 'base ok -', 'late 202 r9'], 'svc ok r9:3', 'post', 'tick', 'svc ok -', 'base ok -'], 'late 409 busy r9', { watch: null, ends: 0, noticeEnded: true, ended: ['r9'] }],
  ['idle', '알림 — 다음 지금 점검을 누르면(post) 앞 알림은 치운다', ['run 202 r9'], 'post', { notice: null }],
  ['idle', 'W8-4 J2 — 늦은 409 busy(이미 끝낸 회차)는 이미 끝남 알림(글은 화면이 붙임)', ['post', 'reload', 'base ok r9:1', 'svc ok r9:1', 'tick', 'svc ok -', 'base ok -'], 'late 409 busy r9', { notice: 'busy:ended' }],
  ['idle', 'W8-4 G5 — 지켜보던 \'*\'(id 없는 202)에 409 busy null 이 닿으면 응답 값이 없어도 띠는 세우는 중', ['run 202 -', 'post'], 'late 409 busy null', { watch: '*', band: 'starting' }],
  ['idle', 'W8-4 G8 — runId 칸이 없는 409 busy(어느 서버 판도 보내지 않는 꼴 — 방어 길 · L-5)는 세우는 중이 아니다(진행 모름)', [], 'run 409 busy', { watch: '*', band: 'unknown' }],
  ['watchSvc', 'W8-4 G7 — 새로 읽기는 끝 처리 뒤에 보낸 가는 요청이 있으면 그 경로는 다시 보내지 않는다', ['tick', 'svc 500', 'tick', 'svc 500', 'tick', 'base ok -', 'reloadBase'], 'svc ok *', { watch: null, out: ['svc'] }],
  ['idle', 'W8-4 G3b — 끝 처리 뒤 늦은 이름 없는 409 의 새로 읽기도 가는 전체 현황(끝 뒤에 보냄)은 다시 보내지 않는다', ['reload', 'base ok -', 'svc ok r1:1', 'post', 'tick', 'svc ok -'], 'late 409 busy null', { watch: null, out: ['svc'] }],
  ['idle', 'W8-4 V14 — 새로 읽기는 403 중에 /service 를 묻지 않는다(I9 · 반증 8회차가 찾은 길)', ['run 409 busy null', 'svc ok *', 'reloadBase', 'base ok -', 'reload', 'svc 403'], 'base ok *', { watch: null, out: ['base'] }],
  ['star', 'W7-3 — 409 busy null 뒤 /service 실패 — 띠도 세우는 중(알림 · 머리와 같은 말 · 지금 점검 요청의 값)', [], 'svc 500', { band: 'starting', textRe: /^점검 중 — 회차를 세우는 중입니다 — 진행 상태를 읽지 못하고 있습니다\(세우는 중은 @\d+에 보낸 지금 점검 요청의 값\)$/ }],
  ['star', 'W7-3 — 409 busy null 직후(응답 전)도 세우는 중', [], 'wait 0', { band: 'starting', textRe: /^점검 중 — 회차를 세우는 중입니다$/ }],
  ['idle', 'W7-4 — id 없는 회차는 앞 회차의 최고 진행 수를 끌고 오지 않는다', ['reload', 'base ok -', 'svc ok ?:900', 'tick'], 'svc ok ?:3', { band: 'run', done: 3 }],
  ['idle', 'W7-5 — 더 새 /service 가 세우는 중이면 못 읽게 된 순간 옛 전체 현황의 안 돎으로 끝내지 않는다(새로 읽음)', ['run 409 busy null', 'svc ok *', 'reloadBase', 'base ok -', 'tick', 'svc ok *', 'tick', 'svc 500', 'tick'], 'svc 500', { watch: '*', ends: 0, out: ['base'] }],
  ['idle', 'W7-5 — 그 새 전체 현황(마지막 /service 성공보다 나중)이 안 돎이면 그때 끝', ['run 409 busy null', 'svc ok *', 'reloadBase', 'base ok -', 'tick', 'svc ok *', 'tick', 'svc 500', 'tick', 'svc 500'], 'base ok -', { watch: null, ends: 1 }],
  ['watchBase', '관찰 — 지켜보기 전부터 못 읽던 /service 가 못 읽음 문턱을 넘는 첫 실패에서 전체 현황을 읽는다(한 박자 늦지 않게)', ['tick'], 'svc 500', { out: ['base'] }],
  ['stale', '관찰 — 전체 현황을 보낸 뒤에는 실패 3번째에서만(4번째는 읽지 않음)', ['tick', 'svc 500', 'tick'], 'svc 500', { out: [] }],
  ['watchSvc', '끝 처리 뒤, 그 전에 보낸 /service 가 세우는 중을 알리면 끝난 회차의 옛 모습일 수 있어 새로 읽는다(fence · 이름 없는 값)', ['tick', 'svc 500', 'tick', 'svc 500', 'tick', 'base ok -'], 'svc ok *', { watch: null, out: ['base', 'svc'] }],
  ['watchSvc', '— 그 새로 읽은 값이 세우는 중이면 그때 지켜본다', ['tick', 'svc 500', 'tick', 'svc 500', 'tick', 'base ok -', 'svc ok *'], 'base ok *', { watch: '*', band: 'starting' }],
  // 반증 10회차 — W10-1(오류 상자의 다시 읽기) · W10-2(실제 401) · W9-2(확인 시계) · W9-3(회복의 관측) · W10-3(살아남은 변이 L16 · M10 · M5 · M17)
  ['errDenied', 'W10-1 — 오류 상자의 다시 읽기(reload)는 두 경로를 묻는다(사람의 동작 · I9)', [], 'reload', { out: ['base', 'svc'], watch: null }],
  ['errDenied', 'W10-1 — 회복한 전체 현황이 먼저 닿아도, 같은 다시 읽기의 /service 가 가는 동안 띠에 \'더 묻지 않습니다\' 가 없다', ['reload'], 'base ok r1:6', { watch: 'r1', band: 'run', textNo: '권한이 없어' }],
  ['errDenied', 'W10-1 — 그 /service 가 200 이면 권한 안내 없이 3초 폴링(전에는 403 이 남아 36초마다 · \'권한이 없어 더 묻지 않습니다\')', ['reload', 'base ok r1:6'], 'svc ok r1:7', { watch: 'r1', plan: 'svc:3000', done: 7, textNo: '권한이 없어' }],
  ['denied', 'W10-1 — 사람의 다시 읽기가 보낸 /service 가 가는 동안은 \'더 묻지 않습니다\' 대신 못 읽음만(묻는 중)', [], 'reload', { band: 'run', textNo: '권한이 없어', text: '진행 상태를 읽지 못하고 있습니다' }],
  ['idle', 'W10-1 — /service 403 뒤 지켜보기를 연 지금 점검의 /service 가 가는 동안 진행 모름 띠는 \'읽지 못하고 있습니다\'(권한 안내 꼬리 없음)', ['reload', 'svc 403'], 'run 202 r9', { band: 'unknown', text: '진행 상태를 읽지 못하고 있습니다', textNo: '권한이 없어' }],
  ['watchSvc', 'W10-2 — 실제 401(상태 없는 실패 — api.js)은 거절이 아니다: 3초 뒤 다시 묻고 · 전체 현황을 부르지 않고 · 띠에 권한 안내 없음', ['tick'], 'svc 401', { plan: 'svc:3000', out: [], textNo: '권한이 없어' }],
  ['idle', 'W10-2 — 전체 현황의 실제 401 은 가진 화면을 두고 한 줄(세션이 바뀌었다는 글 · 오류 상자 아님)', ['reloadBase'], 'base 401', { staleText: SESSION_CHANGED_TEXT }],
  ['lateNull', 'W9-2 — 기다리는 알림이 있는 동안 새로 읽기가 둘 다 실패하면 확인 시계(3초)가 다시 읽는다(I13)', ['base 0'], 'svc 0', { watch: null, plan: 'check:3000', notice: 'busy:pending' }],
  ['lateNull', 'W9-2 — 확인 시계는 두 경로를 새로 읽는다', ['base 0', 'svc 0'], 'tick', { out: ['base', 'svc'], plan: null, watch: null }],
  ['lateNull', 'W9-2 — 그 다시 읽기가 세우는 중을 보이면 지켜보고 알림을 묶는다 · 시도 수를 비운다', ['base 0', 'svc 0', 'tick'], 'base ok *', { watch: '*', notice: 'busy:bound', checkNull: true }],
  ['lateNull', 'W9-2 — 그 다시 읽기가 안 돎이면 세우던 회차는 끝났다 — 알림을 치우고 확인도 끝(시계 없음)', ['base 0', 'svc 0', 'tick', 'base 0'], 'svc ok -', { watch: null, notice: null, plan: null, checkNull: true }],
  ['watchSvc', 'W9-2 — 알림 없이도: 끝 처리 전에 보낸 이름 없는 값의 새로 읽기가 실패하면 확인 시계', ['tick', 'svc 500', 'tick', 'svc 500', 'tick', 'base ok -', 'svc ok *', 'base 0'], 'svc 0', { watch: null, plan: 'check:3000' }],
  ['watchSvc', 'W9-2 — id 없는 회차(\'?\' — 어느 서버 판도 보내지 않는 꼴 · 방어 길 · L-5)의 옛 값도 같다', ['tick', 'svc 500', 'tick', 'svc 500', 'tick', 'base ok -', 'svc ok ?:3', 'base 0'], 'svc 0', { watch: null, plan: 'check:3000' }],
  ['idle', 'W9-2 — 확인할 것이 없으면 다시 읽기가 실패해도 시계가 없다(상시 폴링 없음 · I10)', ['reload', 'base 0'], 'svc 0', { plan: null }],
  ['errPost', 'W9-3 — 오류 상자 동안 닿은 더 새 /service(r9 도는 중)가 회복한 전체 현황을 가리지 않는다 — 회복하는 순간 가장 새 응답으로 관측(I14)', ['reload', 'late 202 r9', 'svc ok r9:3'], 'base ok r9:1', { watch: 'r9', band: 'run', done: 3, src: 'svc', plan: 'svc:3000', notice: 'run:bound' }],
  ['errPost', 'W9-3 — 쓰기 성공(reloadBase)으로 회복해도 같다(반증 9회차 재현 그대로)', ['reloadBase', 'late 202 r9', 'svc ok r9:3'], 'base ok r9:1', { watch: 'r9', plan: 'svc:3000', notice: 'run:bound' }],
  ['errPost', 'W9-3 — 그 더 새 /service 가 안 돎이면 그것이 정한다 — 지켜보지 않고 시작 알림은 이미 끝남(두 응답이 어긋나 확인 읽기 한 번 — I13 다)', ['reload', 'late 202 r9', 'svc ok -'], 'base ok r9:1', { watch: null, band: null, plan: 'check:3000', notice: 'run:ended' }],
  ['errPost', 'W9-3 — 오류 상자 동안의 /service 는 값만 적는다(지켜보기 · 시계 없음)', ['reload', 'late 202 r9'], 'svc ok r9:3', { watch: null, plan: null, band: null }],
  ['duringPost', 'L16 — 이름 없는 알림(세우는 중 409)은 알림 뒤에 보낸 응답이 지켜보는 회차를 보이면 그 지켜보기에 묶는다(그 사이 폴링이 있었어도)', ['tick', 'late 409 busy null'], 'svc ok r5:2', { watch: 'r5', notice: 'busy:bound' }],
  ['duringPost', 'L16 — (폴링 없이 곧바로 — 같은 결과)', ['late 409 busy null'], 'svc ok r5:2', { watch: 'r5', notice: 'busy:bound' }],
  ['duringPost', 'L16 — 이름 없는 202(runId 칸 없는 꼴 — 방어 길 · L-5)도 — 그 회차가 도는데 \'그 사이 끝났습니다\' 를 붙이지 않는다(N4)', ['tick', 'late 202 -'], 'svc ok r5:2', { notice: 'run:bound', noticeEnded: false }],
  ['duringPost', 'L16 — 알림 뒤에 보낸 응답이라도 그 회차를 보이지 않으면(권한 없는 전체 현황의 안 돎) 묶지 않고 기다린다', ['tick', 'late 409 busy null', 'reloadBase'], 'base ok -', { watch: 'r5', notice: 'busy:pending' }],
  ['duringPost', 'L16 — 다른 회차(r6)를 보이는 권한 없는 전체 현황도 지켜보는 r5 에 묶지 않는다', ['tick', 'late 409 busy null', 'reloadBase'], 'base ok r6:1', { watch: 'r5', notice: 'busy:pending' }],
  ['duringPost', 'L16 — 세우는 중을 보이는 권한 없는 전체 현황도 이름 있는 지켜보기(r5)에 묶지 않는다', ['tick', 'late 409 busy null', 'reloadBase'], 'base ok *', { watch: 'r5', notice: 'busy:pending' }],
  ['watchSvc', 'M10 — POST 번호가 끝의 fence 와 같으면(끝 처리 전에 보냄) 이름 없는 409 는 바로 믿지 않고 새로 읽는다(I3 경계)', ['tick', 'post', 'svc ok -'], 'late 409 busy null', { watch: null, out: ['svc'], notice: 'busy:pending' }],
  ['idle', 'M5 — 끝낸 회차가 둘이어도 앞 회차(r1)의 늦은 202 는 다시 지켜보지 않는다(끝낸 회차는 여럿 기억 · I3)', ['post', 'reload', 'base ok r1:1', 'svc ok r1:1', 'tick', 'svc ok -', 'base ok -', 'reload', 'base ok r2:1', 'svc ok r2:1', 'tick', 'svc ok -', 'base ok -'], 'late 202 r1', { watch: null, ends: 0, noticeEnded: true, ended: ['r1', 'r2'] }],
  ['errPost', 'M17 — 오류 상자는 fence 를 올린다: 회복한 값(안 돎) 뒤에 닿은 그 전 POST 의 이름 없는 409 는 바로 믿지 않고 새로 읽는다', ['reload', 'base ok -', 'svc ok -'], 'late 409 busy null', { watch: null, out: ['svc', 'base'], notice: 'busy:pending' }],
  // 반증 11회차 L-1(10회차 남긴 것 1) — 오류 상자가 뜬 순간 가던 저장이 성공(reloadBase)해 회복하면 /service 403 이 남았다
  ['errDenied', 'L-1 — 오류 상자 중의 쓰기 성공(reloadBase)은 다시 읽기처럼 두 경로를 묻는다(사람의 동작 · I9)', [], 'reloadBase', { out: ['base', 'svc'], watch: null }],
  ['errDenied', 'L-1 — 그 전체 현황이 먼저 닿아 회복해도 /service 가 가는 동안 띠에 \'더 묻지 않습니다\' 가 없다', ['reloadBase'], 'base ok r1:9', { watch: 'r1', band: 'run', textNo: '권한이 없어' }],
  ['errDenied', 'L-1 — 그 /service 가 200 이면 3초 폴링(예전: 403 이 남아 36초 전체 현황만 · 권한 안내)', ['reloadBase', 'base ok r1:9'], 'svc ok r1:10', { watch: 'r1', plan: 'svc:3000', done: 10, textNo: '권한이 없어' }],
];

describe('osSecurityWatch (a) 상태 × 사건 표', () => {
  for (const [st, name, pre, evLine, want] of ROWS) {
    it(`${st} × ${evLine} — ${name}`, () => {
      const d = new Drive();
      d.do(ST[st], pre);
      const prev = d.s;
      const s = d.do(evLine);
      if (want.same) { expect(s).toBe(prev); return; }
      if ('watch' in want) expect(wid(s)).toBe(want.watch);
      if ('ends' in want) expect(s.ends - prev.ends).toBe(want.ends);
      if ('out' in want) expect(s === prev ? [] : d.outPaths()).toEqual(want.out);
      if ('band' in want) expect(band(s)?.kind ?? null).toBe(want.band);
      if ('plan' in want) expect(plan(s)).toBe(want.plan);
      if ('done' in want) expect(band(s).run.done).toBe(want.done);
      if ('src' in want) expect(band(s).src).toBe(want.src);
      if ('text' in want) expect(runStateText(band(s), fmt).band).toContain(want.text);
      if ('textRe' in want) expect(runStateText(band(s), fmt).band).toMatch(want.textRe);
      if (want.staleNull) expect(s.base.stale).toBeNull();
      if (want.postNull) expect(s.post).toBeNull();
      if ('noticeEnded' in want) expect(!!s.notice?.endedAlready).toBe(want.noticeEnded);
      if ('ended' in want) expect(s.ended.map((x) => x.id)).toEqual(want.ended);
      if ('notice' in want) expect(s.notice ? `${s.notice.kind}:${s.notice.serial != null ? (s.watch && s.notice.serial === s.watch.serial ? 'bound' : 'BAD') : s.notice.endedAlready ? 'ended' : 'pending'}` : null).toBe(want.notice);
      if (want.errNot403) { expect(s.base.err).toBeTruthy(); expect(s.base.err?.status).not.toBe(403); }
      if ('textNo' in want) expect(runStateText(band(s), fmt).band).not.toContain(want.textNo);
      if ('staleText' in want) { expect(s.base.stale?.text).toBe(want.staleText); expect(s.base.err).toBeNull(); }
      if (want.checkNull) expect(s.check).toBeNull();
      // 표의 모든 줄에서 — 띠 ⟺ 지켜보기(I6)
      expect(!!band(s)).toBe(!!s.watch && !s.base.err);
    });
  }
  it('늦게 닿은 옛 응답 · 대체된 응답은 상태를 바꾸지 않는다(I2) — 같은 객체', () => {
    const d = new Drive(); d.do('open');
    const old = d.s.svc.q.no;
    d.do('reload');                                     // /service 를 다시 보냄 — 앞 요청은 대체
    const prev = d.s;
    expect(d.do(`#${old} svc ok r1:1`)).toBe(prev);
    expect(d.do(`#${old - 1} base ok r1:1`)).toBe(prev);
    expect(d.do('#999 svc ok -')).toBe(prev);
    expect(W.reduce(prev, { type: 'nope', now: T0 })).toBe(prev);
  });
  it('요청 번호 — 두 경로 공용 · 보낸 차례 · 같은 경로에 가던 것은 대체(I1)', () => {
    const d = new Drive(); d.do('open');
    expect(d.sent.map((o) => `${o.path}#${o.no}`)).toEqual(['base#1', 'svc#2']);
    d.do('reload');
    expect(d.s.base.q.no).toBe(3); expect(d.s.svc.q.no).toBe(4);
    expect(d.s.base.q.at).toBe(T0); expect(d.s.svc.q.step).toBe(d.s.base.q.step, '같은 사건(함께 보냄)');
    d.do('wait 5000', 'svc ok -');
    expect(d.s.svc.at).toBe(T0, "띠 · 탭의 기준 시각은 **보낸** 시각(받은 시각이 아니다 — N1)");
  });
  it('끝 처리는 지켜보기마다 한 번 · 끝난 회차를 그 전에 보낸 응답이 되살리지 않는다(I3 · fence)', () => {
    const d = new Drive();
    d.do('open', 'base ok -', 'svc ok r1:5');
    const ord = d.s.ord;
    d.do('reloadBase');                                 // 이 전체 현황(#ord+1)은 끝 판정 전에 보냄
    const early = d.s.base.q.no;
    d.do('tick', 'svc ok -');                           // 끝 — 전체 현황을 다시 읽는다(앞의 것은 대체)
    expect(d.s.ends).toBe(1); expect(d.s.base.q.no).toBeGreaterThan(early);
    expect(d.do(`#${early} base ok r1:9`).watch).toBeNull();   // 대체된 응답
    d.do('base ok -');                                  // 끝 처리의 전체 현황
    expect(d.s.watch).toBeNull(); expect(d.s.ends).toBe(1); expect(W.timerPlan(d.s)).toBeNull();
    expect(ord).toBeGreaterThan(0);
  });
  it('W6-2 — 들어올 때 /service 403 이 전체 현황보다 먼저 닿아도 요청은 한 건씩 · 띠는 처음부터 권한 안내', () => {
    const d = new Drive();
    d.do('open', 'svc 403', 'base ok r1:3');
    expect(wid(d.s)).toBe('r1');
    expect(d.count('svc')).toBe(1); expect(d.count('base')).toBe(1);
    expect(plan(d.s)).toBe(`base:${W.BASE_EVERY_MS}`, '시계는 /service 가 아니라 36초 전체 현황');
    expect(runStateText(band(d.s), fmt).band).toContain('권한이 없어 더 묻지 않습니다');
    // 반대 순서(R9)도 같다
    const e = new Drive(); e.do('open', 'base ok r1:3', 'svc 403');
    expect(e.count('svc')).toBe(1); expect(e.count('base')).toBe(1);
  });
  it('W6-3 — 세우는 중 · 진행 모름 · 도는 중이 띠 · 머리 · 지금 점검 설명에서 같은 말', () => {
    const d = new Drive(); d.do(ST.starting);
    const t = runStateText(band(d.s), fmt);
    for (const x of [t.band, t.head, t.title]) expect(x).toContain(STARTING_TEXT.replace('입니다', ''));
    expect(t.head).not.toMatch(/지금 도는 회차/);
    expect(t.title).not.toMatch(/이미 돌고/);
    const u = new Drive(); u.do(ST.watch202, 'svc 500');
    const tu = runStateText(band(u.s), fmt);
    expect(tu.head).toBe(UNKNOWN_HEAD);
    for (const x of [tu.band, tu.head, tu.title]) expect(x).toContain('진행 상태');
    const r = new Drive(); r.do(ST.watch202run);
    const tr = runStateText(band(r.s), fmt);
    expect(tr.title).toBe(BUSY_TITLE);
    expect(tr.head).toBe(`지금 도는 회차 시작 @${T0 - 60_000} · 수동`);
    expect(tr.band).toBe(`점검 중 · 수동 · 시작 @${T0 - 60_000} · 3 / 100대`);
    expect(runStateText(null, fmt)).toBeNull();
    // 409 busy 알림 — runId 칸이 있고 null(세우는 중)일 때만 같은 말 · 그 밖은 서버 글(null)
    expect(busyText({ ok: false, error: 'busy', runId: null })).toContain(STARTING_TEXT.replace('입니다', ''));
    for (const d of [{ error: 'busy', runId: 'r1' }, { error: 'busy' }, { error: 'no-targets', runId: null }, null, 'busy']) expect(busyText(d)).toBeNull();
  });
  // 사용자 결정 2026-12-12(반증 11회차 L-2): 세 번 뒤에도 36초마다 성공 한 번까지 이어 읽는다(예전 기대값: 세 번 뒤 시계 없음 · 사람의 동작까지 멈춤)
  it('W9-2 · L-2 — 확인 시계는 3 · 6 · 12초 뒤 36초마다 성공할 때까지 · 시도 수는 상한에서 멈춤 · 성공하면 풀리고 시계 · 시도 수가 없다(I13)', () => {
    const d = new Drive(); d.do(ST.lateNull, 'base 0', 'svc 0');
    const delays = [];
    for (let i = 0; i < W.CHECK_RETRIES + 3; i += 1) { delays.push(plan(d.s)); d.do('tick'); expect(d.outPaths()).toEqual(['base', 'svc']); expect(plan(d.s), '가는 요청이 있으면 시계 없음').toBeNull(); d.do('base 0', 'svc 0'); }
    expect(delays).toEqual(['check:3000', 'check:6000', 'check:12000', `check:${W.CHECK_SLOW_MS}`, `check:${W.CHECK_SLOW_MS}`, `check:${W.CHECK_SLOW_MS}`]);
    expect(W.CHECK_SLOW_MS).toBe(36_000);
    expect([plan(d.s), d.s.check.n, W.unsettled(d.s)]).toEqual([`check:${W.CHECK_SLOW_MS}`, W.CHECK_RETRIES, true]);
    // 사람의 다시 읽기가 실패해도 같은 이어 읽기(시도 수를 처음부터 다시 세지 않음 — 짧은 간격을 되풀이하지 않는다)
    d.do('reload', 'base 0', 'svc 0');
    expect(plan(d.s)).toBe(`check:${W.CHECK_SLOW_MS}`);
    // 늦게 온 이전 응답은 버린다(I2) — 이어 읽기가 가는 동안 그 전 번호의 응답
    d.do('tick'); const old = d.s.base.q.no - 2;
    expect(d.do(`#${old} svc ok -`)).toBe(d.s);
    // 이어 읽기가 성공하면 풀린다 — 알림이 정해지고 시계 · 시도 수가 없다(상시 폴링 아님)
    d.do('base ok -', 'svc ok -');
    expect([d.s.notice, d.s.check, W.unsettled(d.s), plan(d.s)]).toEqual([null, null, false, null]);
    // 이어 읽기의 /service 가 세우는 중을 보이면 지켜보기로(확인 끝)
    const f = new Drive(); f.do(ST.lateNull, 'base 0', 'svc 0');
    for (let i = 0; i < W.CHECK_RETRIES + 1; i += 1) f.do('tick', 'base 0', 'svc 0');
    f.do('tick', 'base 0', 'svc ok *');
    expect([wid(f.s), f.s.check, plan(f.s)]).toEqual(['*', null, 'svc:3000']);
    // 403 이면 확인 시계도 /service 는 묻지 않는다(I9)
    const e = new Drive(); e.do('open', 'base ok -', 'svc ok r1:5', 'tick', 'svc 403', 'base ok r1:5', 'post', 'tick', 'base ok -', 'late 409 busy null');
    expect(e.outPaths()).toEqual(['svc', 'base'], '지금 점검 응답은 사람의 동작이라 /service 도 한 번 · 끝 뒤 이름 없는 값이라 전체 현황도');
    e.do('svc 403', 'base 0');
    e.do('tick');
    expect(e.outPaths()).toEqual(['base']);
  });
  // 반증 12회차 W12-5: 속성 시험의 I12 예외 길(i12Check — 11회차 W11-5 다)을 기본 시드 1 ~ 13,000 이 한 번도 밟지 않았다. 그 길을 사건열로 고정한다
  it('W12-5 · I12 예외 길 — 끝을 정한 응답보다 나중에 보냈으나 끝 처리 전에 보낸 세우는 중이 가장 새 응답이고 새로 읽기가 실패하면, 띠 없이 확인 시계(I13)가 다시 읽고 그 세우는 중을 지켜본다', () => {
    const d = new Drive();
    d.do('open', 'base ok r1:5', 'svc ok r1:6', 'tick', 'svc 500', 'tick', 'svc 500');   // /service 못 읽음(실패 2) — 자동 전체 현황이 간다(I8)
    expect(d.outPaths()).toEqual(['base']);
    d.do('tick');                                                                          // 그 전체 현황이 가는 동안 /service 폴링도 간다
    const sv = d.s.svc.q.no; const bq = d.s.base.q.no;
    expect(sv).toBeGreaterThan(bq);
    d.do('base ok -');                                                                     // 못 읽는 중이라 전체 현황(안 돎)이 끝을 정한다 — 끝의 증거 #bq
    expect([d.s.ends, wid(d.s), d.s.fence]).toEqual([1, null, sv]);
    d.do('svc ok *');                                                                      // 끝 처리 전에 보낸 /service(#sv > #bq)가 세우는 중 — 끝난 회차의 옛 모습일 수 있어 새로 읽는다
    expect([d.outPaths(), wid(d.s)]).toEqual([['base', 'svc'], null]);
    d.do('base 500', 'svc 500');                                                           // 새로 읽기가 실패
    // I12 의 조건: 가장 새 응답(#sv)이 세우는 중 · 끝의 증거(#bq)보다 나중에 보냄 · 더 나중 요청이 가지 않음 — 그런데 띠가 없다. 허용하는 까닭은 확인 중(I13)이고 확인 시계가 걸려 있어서다
    const held = [[d.s.svc.no, d.s.svc.body], [d.s.base.no, d.s.base.body]].sort((a, b) => b[0] - a[0]);
    expect([held[0][0], W.runnerOf(held[0][1]).starting, held[0][0] > bq, held[0][0] <= d.s.fence, !!d.s.base.q || !!d.s.svc.q]).toEqual([sv, true, true, true, false]);
    expect([band(d.s), W.unsettled(d.s), plan(d.s)]).toEqual([null, true, 'check:3000']);
    // 그 시계가 다시 읽고 세우는 중을 보이면 띠(지켜보기)로 — 서버는 세우는데 띠가 없는 채로 멈추지 않는다(I12)
    d.do('tick'); expect(d.outPaths()).toEqual(['base', 'svc']);
    d.do('base 500', 'svc ok *');
    expect([wid(d.s), band(d.s)?.kind, d.s.check, W.unsettled(d.s)]).toEqual(['*', 'starting', null, false]);
  });
  it('W10-2 — 401 은 거절이 아니다(실제로는 상태 없이 닿는다 · 상태가 붙어 와도 다음 요청이 지금 토큰이라 거절로 멈추지 않는다)', () => {
    expect([W.isDenied(401), W.isDenied(403), W.isDenied(0), W.isDenied(undefined)]).toEqual([false, true, false, false]);
  });
  it('M5 — 끝낸 회차 기억은 최근 ENDED_MAX 개(넘치면 가장 옛 것부터 잊는다 — 늦게 닿는 응답은 몇 초 안의 것)', () => {
    const d = new Drive(); d.do('open', 'base ok -', 'svc ok -');
    for (let i = 1; i <= W.ENDED_MAX + 1; i += 1) d.do('reload', `base ok q${i}:1`, `svc ok q${i}:1`, 'tick', 'svc ok -', 'base ok -');
    expect(d.s.ends).toBe(W.ENDED_MAX + 1);
    expect(d.s.ended).toHaveLength(W.ENDED_MAX);
    expect(d.s.ended[0].id).toBe('q2'); expect(d.s.ended.at(-1).id).toBe(`q${W.ENDED_MAX + 1}`);
  });
  it('503(보안 서비스 사유) 본문의 실행 상태도 전체 현황으로 쓴다 · 그 밖의 503 은 다시 읽기 실패 한 줄', () => {
    const d = new Drive(); d.do('open', 'svc 500', 'base 503 r2:4');
    expect(wid(d.s)).toBe('r2'); expect(d.s.base.down).toBeTruthy(); expect(d.s.base.body).toBeNull();
    d.do('reloadBase', 'base 503x');
    expect(d.s.base.stale?.text).toMatch(/HTTP 503/); expect(d.s.base.err).toBeNull();
  });
});

// ── (c) '정지 대상도 다시 시도' 의 수명(pick — 반증 12회차 W12-1 · 사용자 결정 4 · 계약 C8 · 메인 결정 2026-12-13 표지 대조 · 기다림 시한) ─────────────
// 회차 글자의 '!' 는 내 마지막 표지 + 선택을 실음 · '%' 는 남의 표지 + 선택 · '&' 는 내 표지 · 선택 없음 · 'L…' 은 runner.last(_osSecWatchKit)
const picked = (...lines) => { const d = new Drive(); d.do('open', 'base ok -', 'svc ok -', 'pick on', ...lines); return d; };
// 반증 13회차 W13-1: pick 에 기억한 표지(refs — 이 화면이 지금 선택으로 보낸 POST 의 표지 { ref, no, at })가 생겼다 — 아래 기대값의 refs 는 그 칸(풀리면 · 사람이 바꾸면 빈 목록)
const R1 = { ref: 'kitref0001', no: 3, at: T0 };   // picked() 의 첫 전체 점검(요청 번호 3 · T0) 표지
// 반증 14회차 W14-1 · P6(사용자 결정 16회차): 기억한 표지가 하루(PICK_REFS_TTL_MS)를 넘어 선택을 내린 값 — aged 칸은 이때만 있다.
// 반증 16회차 W16-1: 내린 때 기억에 있던 표지(agedRefs — picked() 의 첫 전체 점검 표지)를 따로 둔다 — 그 회차가 뒤에 보이면 선택을 실었는지 내린 글이 말한다(예전 기대값은 그 칸 없음)
const AGED = { on: false, wait: null, lapsed: false, refs: [], aged: true, agedRefs: ['kitref0001'] };
describe('osSecurityWatch (c) 정지 대상 선택 — 서버가 그 POST 의 표지를 가진 회차를 보이면 푼다 · 기다림에는 시한(P1 ~ P4)', () => {
  it('W12-1 — 202 를 잃으면(답 없음) 선택 · 기다림(표지 · 시한)이 남고 진행을 한 번 묻는다 · 그 /service 가 내 표지의 회차를 보이면 풀린다(자동으로 다시 보내지 않음)', () => {
    const d = picked('run 0');
    expect([d.s.pick.on, d.s.pick.wait.ref, d.s.pick.wait.until, W.pickPending(d.s), d.outPaths()]).toEqual([true, 'kitref0001', T0 + W.PICK_SETTLE_MS, true, ['svc']]);
    expect(d.s.pick.refs).toEqual([R1]);
    expect(W.PICK_SETTLE_MS).toBe(60_000);
    d.do('svc ok r5:3!');
    expect([d.s.pick, W.pickPending(d.s), wid(d.s)]).toEqual([{ on: false, wait: null, lapsed: false, refs: [] }, false, 'r5']);
    // 상태 기계는 POST 를 보내지 않는다 — 내보낸 요청은 두 읽기 경로뿐(P3)
    expect(new Set(d.sent.map((o) => o.path))).toEqual(new Set(['base', 'svc']));
  });
  it('W12-1 — 끝난 회차(runner.last)로도 · 표지를 실은 최근 회차 목록(recentRefs — running · last 에서 밀려난 뒤)으로도 · 503(보안 서비스 사유) 전체 현황 본문으로도 · 사람의 다시 읽기 응답으로도 · POST 가 가는 동안 닿은 폴링으로도 푼다', () => {
    expect(picked('run 0', 'svc ok - Lr5:100!').s.pick.on).toBe(false);
    expect(picked('run 0', 'svc ok r7:2 Lr6:100 R:r6%,r5!,r4%').s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    expect(picked('run 0', 'svc 500', 'reload', 'base 503 - R:r5!').s.pick.on).toBe(false);
    expect(picked('run 0', 'svc 500', 'reload', 'base 503 r5:2!').s.pick.on).toBe(false);
    expect(picked('run 0', 'svc 0', 'reload', 'base ok r5:9!').s.pick.on).toBe(false);
    const fly = picked('reload', 'post', 'base ok -', 'svc ok r5:1!');
    expect([fly.s.post?.retry, fly.s.pick.on, fly.s.pick.wait]).toEqual([true, false, null]);
  });
  it('계약 C8 · P1 — 표지가 다른 회차(남의 POST · 내 앞 POST) · 표지가 같아도 선택이 없는 회차 · 선택 없는 다른 회차로는 풀지 않는다(시계를 견주지 않는다)', () => {
    for (const tok of ['r5:3', 'r5:3%', '- Lr5:100%', '- R:r5%', '- R:']) {
      const d = picked('run 0', `svc ok ${tok}`);
      expect([d.s.pick.on, !!d.s.pick.wait], tok).toEqual([true, true]);
    }
    // 같은 표지인데 선택이 없다고 하면(서버 판단 — 202 의 retryStopped:false 와 같은 뜻) 기다림을 내리고 그 표지를 잊는다 · 선택은 남긴다(시한 글 없음)
    for (const tok of ['r5:3&', '- Lr5:100&', '- R:r5&']) {
      const d = picked('run 0', `svc ok ${tok}`);
      expect(d.s.pick, tok).toEqual({ on: true, wait: null, lapsed: false, refs: [] });
    }
    // 내 앞 POST(kitref0001)의 회차 — 지금 기다리는 것은 kitref0002 의 POST
    const prev = picked('run 202 r4 rs', 'pick on', 'run 0');
    expect([prev.s.pick.wait.ref, prev.s.pick.on]).toEqual(['kitref0002', true]);
    const q = prev.s.svc.q;
    prev.ev({ type: 'reply', path: 'svc', no: q.no, r: okR(svcBody(null, { last: { ...run('r4', 100), retryStopped: true, clientRef: 'kitref0001', finished: T0 } })) });
    expect(prev.s.pick.on).toBe(true);
    // retryStopped 가 true 가 아니면(참스러운 값 포함) · 표지 꼴이 아니면 증거가 아니다
    for (const [rs, cr] of [[1, 'kitref0001'], ['true', 'kitref0001'], [true, 'kitref0001 '], [true, null]]) {
      const t = picked('run 0'); const qq = t.s.svc.q;
      t.ev({ type: 'reply', path: 'svc', no: qq.no, r: okR(svcBody({ ...run('r5', 1), retryStopped: rs, clientRef: cr })) });
      expect(t.s.pick.on, `${rs} ${cr}`).toBe(true);
    }
    // 꼴이 아닌 표지로 보낸 POST(화면은 늘 pickRef 로 만든다 — 닿지 않는 방어 길)는 표지 없이 기다리고, 어떤 회차로도 풀리지 않는다
    const bad = new Drive(); bad.do('open', 'base ok -', 'svc ok -', 'pick on'); bad.ev({ type: 'post', full: true, ref: 'x' });
    expect([bad.s.post.retry, bad.s.post.ref, bad.s.pick.wait.ref]).toEqual([true, null, null]);
    expect(W.pickProof(bad.s.pick, svcBody({ ...run('r5', 1), retryStopped: true, clientRef: null }))).toBe(false);
    expect(bad.s.pick.refs).toEqual([]);
  });
  it('W11-1 그대로 — 그 POST 의 202(표지가 같음)는 푼다(retryStopped:true · 칸 없음) · false 면 남는다 · 표지가 없거나 다르면 남는다 · 시작하지 않았다는 응답은 기다림만 내린다', () => {
    expect(picked('run 202 r9 rs').s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    expect(picked('run 202 r9').s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    expect(picked('run 202 - rs').s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    // 시작하지 않았다는 응답 · 선택을 싣지 않았다는 202(같은 표지 · retryStopped:false)는 그 표지를 잊는다 · 표지가 없거나 다른 202 는 선택을 실었는지 모른다 — 표지를 기억한다(W13-1)
    for (const [l, refs] of [['run 202 r9 rs0', []], ['run 202 r9 rs noref', [R1]], ['run 202 r9 rs badref', [R1]], ['run 409 busy x9', []], ['run 409 busy null', []], ['run 409 nt', []], ['run 503', []], ['run 400', []]]) {
      expect(picked(l).s.pick, l).toEqual({ on: true, wait: null, lapsed: false, refs });
    }
    // 그 뒤 선택을 실은 회차가 보여도(기다림이 없다) 풀지 않는다 · 남는 선택은 다음 전체 점검에 실린다(새 표지로)
    const busy = picked('run 409 busy x9', 'svc ok x9:3!');
    expect(busy.s.pick.on).toBe(true);
    busy.do('post'); expect([busy.s.post.retry, busy.s.post.ref]).toEqual([true, 'kitref0002']);
  });
  it('W12-1 — 결과를 모르는 /run 응답(답 없음 · 5xx · 사유 없는 503 · 앞단이 넘긴 응답)은 진행을 한 번 묻는다 · 시작하지 않았다는 응답은 묻지 않는다(I2 동작 시험)', () => {
    for (const l of ['run 0', 'run 500', 'run 502', 'run 503x', 'run redirect']) {
      const d = picked(l);
      expect([d.outPaths(), W.pickPending(d.s), d.s.post], l).toEqual([['svc'], true, null]);
    }
    for (const l of ['run 503', 'run 400']) expect(picked(l).outPaths(), l).toEqual([]);
    // 선택이 없어도 같다(서버가 회차를 시작했으면 띠가 뜬다 — 사람의 동작이라 403 이어도 한 번 · I9)
    const d = new Drive(); d.do('open', 'base ok -', 'svc ok r1:5', 'tick', 'svc 403', 'base ok -', 'run 0');
    expect(d.outPaths()).toEqual(['svc']);
    // 가는 POST 가 없을 때의 결과 모름은 아무것도 바꾸지 않는다(같은 객체 — 닿지 않는 방어 길)
    const e = new Drive(); e.do('open', 'base ok -', 'svc ok -'); const prev = e.s;
    expect(e.do('late 0')).toBe(prev);
  });
  it('P4 — 기다림의 시한: 지켜보지 않으면 시한에 한 번 읽고(pick 시계) 그 응답이 내 회차도 세우는 중도 아니면 기다림을 내린다(선택은 남음 · lapsed) — 그 뒤 시계 · 요청 없음', () => {
    const d = picked('run 0', 'svc ok -');
    expect([W.pickPending(d.s), plan(d.s)]).toEqual([true, `pick:${W.PICK_SETTLE_MS}`]);
    d.do('wait 59999');
    d.do('reload', 'base ok -', 'svc ok -');            // 시한 전의 응답은 내리지 않는다
    expect([W.pickPending(d.s), d.s.pick.lapsed]).toEqual([true, false]);
    d.do('wait 1', 'tick');
    expect(d.outPaths()).toEqual(['base', 'svc']);     // 마지막 읽기는 두 경로(둘 다 실행 상태를 싣는다)
    expect(plan(d.s)).toBeNull();                       // 그 읽기가 가는 동안 시계 없음
    d.do('svc ok -');
    expect(W.pickPending(d.s)).toBe(true);              // 다른 경로가 아직 가는 중 — 그 증거를 기다린다
    d.do('base ok -');
    // 내린 뒤에도 표지는 기억한다(W13-1 — 뒤에 닿은 증거로 푼다)
    expect([d.s.pick, W.pickPending(d.s), plan(d.s)]).toEqual([{ on: true, wait: null, lapsed: 'unseen', refs: [R1] }, false, null]);
    // 한 경로가 실패해도 다른 경로가 내 회차를 보이면 푼다 · 둘 다 실패하면 시한 뒤라 내린다(확인 못 함) · 403 이면 /service 는 묻지 않는다(I9)
    const one = picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'svc 500');
    one.do('base ok - Lr5:100!'); expect(one.s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    // 시한 전에 읽힌 응답(안 돎)은 근거가 아니다 — 서버가 그 회차를 아직 싣기 전일 수 있다 · 시한 뒤의 읽기가 둘 다 실패하면 '읽지 못함'
    const f = picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'svc 0');
    f.do('base 500'); expect(f.s.pick).toEqual({ on: true, wait: null, lapsed: 'unread', refs: [R1] });
    // POST 보다 먼저 보낸 읽기가 늦게 닿아(회차를 싣기 전의 값 · 빈 목록) 시한 뒤에 처리돼도 근거가 아니다(속성 시험이 찾은 길)
    const early = picked('reload', 'post', 'late 0', 'wait 60000', 'base ok - R:');
    expect(W.pickPending(early.s)).toBe(true);           // 결과 모름 뒤의 /service 가 아직 가는 중
    // 반증 13회차 W13-2: 시한 전에 보낸 응답들로는 내리지 않는다(예전 기대값 'unread' — 시한 전에 보낸 /service 의 실패로 내렸다) — 곧바로(시계 0) 시한 뒤의 읽기를 보내
    // 그 응답이 정한다
    early.do('svc 0');
    expect([early.s.pick.lapsed, W.pickPending(early.s), early.s.pick.wait.due, plan(early.s)]).toEqual([false, true, true, 'pick:0']);
    early.do('tick'); expect(early.outPaths()).toEqual(['base', 'svc']);
    early.do('base ok - R:', 'svc 0'); expect(early.s.pick.lapsed).toBe('unseen');
    // 결과를 모른 뒤 하나도 읽지 못했으면 '보이지 않음' 이 아니라 '읽지 못함'
    const u = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 500');
    expect(u.s.pick).toEqual({ on: true, wait: null, lapsed: 'unread', refs: [R1] });
    // 시한 무렵(시한 + 마지막 읽기의 시계)이 한참 지나 보낸 읽기(오류 상자에서 늦게 회복 등)는 '보이지 않음' 의 근거가 아니다 — 그 사이 회차가 밀렸을 수 있다
    const late = picked('run 0', 'svc 0', `wait ${2 * W.PICK_SETTLE_MS + 1}`, 'reload', 'base ok -');
    expect(W.pickPending(late.s)).toBe(true);           // 다른 경로가 가는 중
    late.do('svc ok -'); expect(late.s.pick.lapsed).toBe('unread');
    const edge = picked('run 0', 'svc 0', `wait ${2 * W.PICK_SETTLE_MS}`, 'reload', 'base ok -', 'svc ok -');
    expect(edge.s.pick.lapsed).toBe('unseen');
    // 최근 회차 목록(recentRefs)을 실은 응답이면 늦게 보낸 읽기도 근거다 — 목록에 표지가 없으면 '보이지 않음'(목록은 회차가 밀려나도 남는다 · 메인 5a0329bda)
    const lateList = picked('run 0', 'svc 0', `wait ${2 * W.PICK_SETTLE_MS + 1}`, 'reload', 'base ok - R:r4%', 'svc ok - R:r4%');
    expect(lateList.s.pick.lapsed).toBe('unseen');
    // 목록 칸이 배열이 아니면 옛 응답과 같다(목록으로 보지 않는다 — 서버 라우트는 배열이 아니면 빈 목록을 싣는다) — 증거도 아니고 늦은 읽기의 근거도 아니다
    for (const bad of [{ clientRef: 'kitref0001', retryStopped: true, id: 'r5' }, 'kitref0001', 1]) {
      const t = picked('run 0', 'svc 0', `wait ${2 * W.PICK_SETTLE_MS + 1}`, 'reload', 'base 500'); const qq = t.s.svc.q;
      t.ev({ type: 'reply', path: 'svc', no: qq.no, r: okR({ ...svcBody(null), runner: { running: null, last: null, starting: false, recentRefs: bad } }) });
      expect(t.s.pick, JSON.stringify(bad)).toEqual({ on: true, wait: null, lapsed: 'unread', refs: [R1] });
    }
    // 목록에 내 표지가 있으면(선택을 실음) 시한 뒤여도 푼다 — 밀려난 짧은 회차 둘(속성 시험이 찾은 '보이지 않음' 오판 길)
    const pushed = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'base ok r9:1 Lr8:50 R:r7!', 'svc ok r9:2 Lr8:50 R:r7!');
    expect(pushed.s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    const den = picked('run 0', 'svc 403', 'wait 60000', 'tick');
    expect(den.outPaths()).toEqual(['base']);
    den.do('base ok -'); expect(den.s.pick.lapsed).toBe('unseen');
    // 내리고 난 뒤 표지는 사람이 선택을 바꾸거나 새 전체 점검을 보내면 지운다
    const t1 = picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'svc ok -', 'base ok -', 'pick off', 'pick on'); expect(t1.s.pick).toEqual({ on: true, wait: null, lapsed: false, refs: [] });
    // (13회차 메인 결정 ② · P5: 예전 기대값은 새 전체 점검이 선택을 다시 싣고 시한 글을 지웠다 — 이제 결과를 모르는 동안은 싣지 않고 글도 남긴다 · 사람이 바꾸면 다시 실음)
    const t2 = picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'svc ok -', 'base ok -', 'post');
    expect([t2.s.post.retry, t2.s.post.held, t2.s.pick.lapsed, t2.s.pick.refs]).toEqual([false, true, 'unseen', [R1]]);
    const t3 = picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'svc ok -', 'base ok -', 'pick off', 'pick on', 'post');
    expect([t3.s.post.retry, t3.s.post.held, t3.s.pick.lapsed, t3.s.pick.refs.map((x) => x.ref)]).toEqual([true, false, false, ['kitref0002']]);
  });
  it('P4 — 시한 뒤라도 그 응답이 내 회차를 보이면 풀고 · 서버가 세우는 중이면 기다림을 둔다(지켜보기 폴링이 정함) · 지켜보는 동안은 시한 뒤 첫 응답이 정한다', () => {
    expect(picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'base ok -', 'svc ok r5:1!').s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    const st = picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'base ok -', 'svc ok *');
    expect([wid(st.s), W.pickPending(st.s), plan(st.s)]).toEqual(['*', true, 'svc:3000']);
    st.do('tick', 'svc ok r5:1!'); expect(st.s.pick.on).toBe(false);
    const st2 = picked('run 0', 'svc ok -', 'wait 60000', 'tick', 'base ok -', 'svc ok *', 'tick', 'svc ok r6:1');   // 세운 회차가 남의 것
    expect(st2.s.pick).toEqual({ on: true, wait: null, lapsed: 'unseen', refs: [R1] });
    // 다른 회차를 지켜보는 중(내 POST 는 겹침이었음) — 폴링이 시한 뒤 첫 응답에서 내린다(pick 시계는 없다)
    const w = picked('run 0', 'svc ok r6:1');
    expect([wid(w.s), plan(w.s)]).toEqual(['r6', 'svc:3000']);
    w.do('wait 30000', 'tick', 'svc ok r6:2'); expect(W.pickPending(w.s)).toBe(true);
    w.do('wait 30000', 'tick', 'svc ok r6:3'); expect(w.s.pick).toEqual({ on: true, wait: null, lapsed: 'unseen', refs: [R1] });
  });
  it('P4 · I13 — 확인 중(I13)과 선택의 기다림이 겹치면 확인 시계(짧은 간격)가 먼저 — 그 읽기의 응답이 기다림도 정한다 · 확인이 풀리면 선택 시계', () => {
    // W12-5 의 I12 예외 길로 확인 중을 만든 뒤(끝 처리 전에 보낸 세우는 중이 가장 새 응답 · 새로 읽기 실패) 선택을 실은 지금 점검의 응답을 잃음
    const d = new Drive();
    d.do('open', 'base ok r1:5', 'svc ok r1:6', 'tick', 'svc 500', 'tick', 'svc 500', 'tick', 'base ok -', 'svc ok *', 'base 500', 'svc 500');
    expect([W.unsettled(d.s), plan(d.s)]).toEqual([true, 'check:3000']);
    d.do('pick on', 'post', 'late 0');
    expect(d.outPaths()).toEqual(['svc']);
    d.do('svc 500');
    expect([W.unsettled(d.s), W.pickPending(d.s), plan(d.s)]).toEqual([true, true, 'check:3000']);
    // 확인 읽기가 안 돎을 보이면 확인은 풀리고 선택 시계가 걸린다
    d.do('tick', 'base ok -', 'svc ok -');
    expect([W.unsettled(d.s), W.pickPending(d.s), plan(d.s)]).toEqual([false, true, `pick:${W.PICK_SETTLE_MS}`]);
  });
  it('P3 — 사람이 선택을 바꾸면 기다림을 내린다(그 뒤 증거로 사람의 새 선택을 풀지 않음) · 대상 하나 다시 점검은 선택 · 표지를 싣지도 기다림을 바꾸지도 않는다', () => {
    const d = picked('run 0', 'svc ok -', 'pick off', 'pick on');
    expect(d.s.pick).toEqual({ on: true, wait: null, lapsed: false, refs: [] });
    d.do('reload', 'base ok r5:3!');
    expect(d.s.pick.on).toBe(true);
    const one = picked('run 0', 'svc 0'); const w0 = one.s.pick.wait;
    // (13회차 메인 결정 ①: 표지는 대상 하나 다시 점검에도 — 예전 기대값 post.ref null)
    one.do('post1'); expect([one.s.post.retry, one.s.post.held, one.s.post.ref, one.s.pick.wait]).toEqual([false, false, 'kitref0002', w0]);
    one.do('late 202 r7'); expect(one.s.pick).toEqual({ on: true, wait: w0, lapsed: false, refs: [R1] });
    // 고르지 않았으면 전체 점검도 싣지 않는다 · 같은 값으로 바꾸면 같은 객체
    const off = new Drive(); off.do('open', 'post'); expect([off.s.post.retry, off.s.post.held, off.s.post.ref, off.s.pick.wait]).toEqual([false, false, 'kitref0001', null]);
    const same = new Drive(); same.do('open'); const p0 = same.s; expect(same.do('pick off')).toBe(p0);
    // 보내는 동안은 '모름' 이 아니다(시한 없음 — 가는 POST 가 그 기다림의 것) · 응답을 잃으면 모름
    const fly = picked('post'); expect([fly.s.pick.wait.until, W.pickPending(fly.s), plan(fly.s)]).toEqual([null, false, null]);
    fly.do('late 0'); expect(W.pickPending(fly.s)).toBe(true);
  });
  it('I2 — 늦게 닿은 옛 응답(대체됨)은 내 표지의 회차를 보여도 · 시한 뒤여도 상태를 바꾸지 않는다 · 실패 응답 본문은 증거가 아니다', () => {
    const d = picked('run 0'); const old = d.s.svc.q.no;
    d.do('reload');                                     // 그 /service 를 대체
    const prev = d.s;
    expect(d.do(`#${old} svc ok r5:3!`)).toBe(prev);
    d.do('wait 60000');
    expect(d.do(`#${old} svc ok -`)).toBe(d.s);
    d.do('svc 500'); expect(d.s.pick.on).toBe(true);
  });
  // ── 반증 13회차 W13-1 · W13-2 · 기억 상한 · 결정 3 ──
  /** 선택을 실은 회차 — clientRef 를 정해(Drive 의 '!' 는 마지막 표지만 쓴다). */
  const mineRun = (id, done, ref) => run(id, done, { retryStopped: true, clientRef: ref });
  const replyNow = (d, path, body) => d.ev({ type: 'reply', path, no: d.s[path].q.no, r: okR(body) });
  it('W13-1 ① — 시한으로 내린 뒤(읽지 못함 · 보이지 않음)에 닿은 증거(running · last · recentRefs)로 푼다 · 다음 전체 점검은 선택을 싣지 않는다(실제 서버 s4 장면)', () => {
    // 응답을 잃음(서버는 내 회차 r5 를 시작) · 읽기가 시한 넘게 실패 → 읽지 못함 → 망 회복 · 사람의 다시 읽기가 내 회차를 보임
    const d = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0');
    expect(d.s.pick).toEqual({ on: true, wait: null, lapsed: 'unread', refs: [R1] });
    d.do('wait 30000', 'reload', 'base ok r5:900! R:r5!');
    expect(d.s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    d.do('svc ok r5:905! R:r5!', 'wait 3000', 'tick', 'svc ok - Lr5:4927! R:r5!');
    expect(d.do('post').post.retry).toBe(false);
    // 끝난 회차(last)로도 · 목록으로만도 · '보이지 않음' 으로 내린 뒤에도
    for (const tok of ['- Lr5:100!', 'r9:1 Lr8:50 R:r5!']) {
      const t = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', 'wait 5000', 'reload', `base ok ${tok}`);
      expect(t.s.pick.on, tok).toBe(false);
    }
    const u = picked('run 0', 'svc ok - R:', 'wait 60000', 'tick', 'svc ok - R:', 'base ok - R:');
    expect(u.s.pick.lapsed).toBe('unseen');
    u.do('wait 90000', 'reload', 'base ok - Lr5:100! R:r5!'); expect(u.s.pick.on).toBe(false);
    // 내린 뒤에도 남의 회차 · 선택 없는 회차로는 풀지 않는다(P1)
    const f = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', 'reload', 'base ok r6:3% R:r6%');
    expect([f.s.pick.on, f.s.pick.lapsed]).toEqual([true, 'unseen']);   // 목록에 내 표지가 없다 — 'unread' 를 바로잡는다(아래 시험)
  });
  it('W13-1 ② — 응답을 잃은 뒤 곧바로 다시 누른 409 busy(도는 것은 앞 POST 의 회차): 앞 표지를 기억해 그 회차의 진행 응답으로 푼다 · 다시 누른 POST 의 표지는 잊는다(실제 서버 s5 장면)', () => {
    const d = picked('run 0', 'svc 0');
    d.do('wait 2000', 'post');
    // 메인 결정 ② · P5 — 다시 누른 POST 는 선택을 싣지 않는다(앞 POST 의 결과를 모름) · 앞 POST 의 기다림 · 표지는 그대로
    expect([d.s.post.retry, d.s.post.held, d.s.post.ref, d.s.pick.wait.no, d.s.pick.refs]).toEqual([false, true, 'kitref0002', 3, [R1]]);
    d.do('late 409 busy r5');
    expect([d.s.pick.on, d.s.pick.wait.no, d.s.pick.refs, wid(d.s)]).toEqual([true, 3, [R1], 'r5']);
    replyNow(d, 'svc', svcBody(mineRun('r5', 10, 'kitref0001'), { recentRefs: [{ clientRef: 'kitref0001', retryStopped: true, id: 'r5', started: T0 }] }));
    expect(d.s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    expect(d.do('post').post.retry).toBe(false);
    // 409 busy 의 회차가 남의 것이면(앞 POST 는 서버에 닿지 않음) 선택은 남는다 · 다시 누른 POST 의 표지를 가진 회차(있을 수 없는 꼴)로도 풀지 않는다
    const o = picked('run 0', 'svc 0', 'run 409 busy x7');
    replyNow(o, 'svc', svcBody({ ...run('x7', 4), retryStopped: true, clientRef: 'someoneelse01' }));
    expect([o.s.pick.on, o.s.pick.refs]).toEqual([true, [R1]]);
    o.do('wait 3000', 'tick'); replyNow(o, 'svc', svcBody(mineRun('x7', 5, 'kitref0002')));
    expect(o.s.pick.on).toBe(true);
  });
  it('W13-1 기억 상한 · P5 — 결과를 모르는 선택 POST 가 있으면 다시 누른 전체 점검은 싣지 않아 기억은 하나 · 사람이 바꾸면 다시 실음 · 보낸 지 PICK_REFS_TTL_MS 를 넘으면 선택을 내림(그 표지의 증거로는 풀지 않음 · 다시 싣지 않음 — P6)', () => {
    // (13회차 메인 결정 ② 전에는 아홉 번 누르면 기억이 8개로 밀렸다 — 이제 결과를 모르는 동안 싣지 않아 기억은 많아야 하나 · PICK_REFS_MAX 는 방어 상한)
    expect([W.PICK_REFS_MAX, W.PICK_REFS_TTL_MS]).toEqual([8, 24 * 3_600_000]);
    const d = new Drive(); d.do('open', 'base ok -', 'svc ok -', 'pick on');
    for (let i = 0; i < W.PICK_REFS_MAX + 1; i += 1) { d.do('post'); expect([d.s.post.retry, d.s.post.held], `${i}`).toEqual([i === 0, i > 0]); d.do('late 0', 'svc 0'); }
    expect(d.s.pick.refs).toEqual([R1]);
    // 다시 누른(싣지 않은) POST 의 표지 회차는 선택을 푸는 증거가 아니다 · 실은 POST 의 표지 회차는 증거다
    d.do('reload'); replyNow(d, 'base', baseBody(null, { last: { ...mineRun('r2', 100, 'kitref0002'), finished: T0 } }));
    expect(d.s.pick.on).toBe(true);
    replyNow(d, 'svc', svcBody(null, { last: { ...mineRun('r1', 100, 'kitref0001'), finished: T0 } }));
    expect(d.s.pick.on).toBe(false);
    // 사람이 선택을 바꾸면 기억을 비워 다시 싣는다
    const t = picked('run 0', 'svc 0', 'pick off', 'pick on', 'post'); expect([t.s.post.retry, t.s.post.held]).toEqual([true, false]);
    // 시간 상한(P6 · 반증 14회차 W14-1 · 사용자 결정 16회차) — 경계 바로 전까지는 싣지 않고(held) · 경계에서는 선택을 내려 싣지 않는다
    // (예전 기대값: 경계에서 [true, false] — 기억만 잊고 다시 실었다. 화면 글은 그린 때의 '싣지 않습니다' 였다)
    const late = (ms) => { const x = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0'); x.do(`wait ${ms - 60000}`, 'post'); return [x.s.post.retry, x.s.post.held, x.s.pick]; };
    expect(late(W.PICK_REFS_TTL_MS - 1).slice(0, 2)).toEqual([false, true]);
    expect(late(W.PICK_REFS_TTL_MS)).toEqual([false, false, AGED]);
    // 화면 글의 판정(pickHeld · pickAt)도 같은 시각 규칙 · 꺼져 있으면 아님
    const g = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0');
    expect([W.pickHeld(g.s, T0 + W.PICK_REFS_TTL_MS - 1), W.pickHeld(g.s, T0 + W.PICK_REFS_TTL_MS), W.pickHeld(picked().s, T0)]).toEqual([true, false, false]);
    expect([W.pickAt(g.s, T0 + W.PICK_REFS_TTL_MS - 1) === g.s.pick, W.pickAt(g.s, T0 + W.PICK_REFS_TTL_MS)]).toEqual([true, AGED]);
    // 꼴이 아닌 표지로 보낸 선택 POST(닿지 않는 방어 길 — 기억에 없음)도 그 기다림이 있는 동안은 다음 전체 점검에 싣지 않는다
    const bad = new Drive(); bad.do('open', 'base ok -', 'svc ok -', 'pick on'); bad.ev({ type: 'post', full: true, ref: 'x' }); bad.do('late 0', 'svc 0');
    expect([bad.s.pick.refs, !!bad.s.pick.wait, W.pickHeld(bad.s, T0)]).toEqual([[], true, true]);
    bad.do('post'); expect([bad.s.post.retry, bad.s.post.held]).toEqual([false, true]);
    // 시간 — 경계 바로 안은 증거로 풀고(내린 글 없음) · 경계에서는 그 다시 읽기(받아들인 사건)의 처음에 선택을 내린다(그 응답의 증거로 풀지 않음 — 예전 기대값은 기억만 잊고 선택 'unread' 가 남음)
    const at = (ms) => { const t = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0'); t.do(`wait ${ms - 60000}`, 'reload'); replyNow(t, 'base', baseBody(null, { last: { ...mineRun('r5', 100, 'kitref0001'), finished: T0 } })); return t.s.pick; };
    expect(at(W.PICK_REFS_TTL_MS - 1)).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    // (반증 16회차 W16-1: 그 응답이 보인 회차는 내린 표지의 것이고 선택을 실었다 — 풀지 않고 그 사실만 적는다 · 예전 기대값 AGED — 내린 글이 '필요하면 다시 고르세요' 뿐)
    expect(at(W.PICK_REFS_TTL_MS)).toEqual({ on: false, wait: null, lapsed: false, refs: [], aged: true, agedCarried: true });
  });
  it('W13-2 — 시한 전에 보내 시한 뒤에 닿은 응답으로는 내리지 않는다: 지켜보는 중이면 다음 폴링이 · 아니면 곧바로(시계 0) 보낸 시한 뒤의 읽기가 정한다 — 읽기가 모두 성공했으면 \'보이지 않음\'', () => {
    // 남의 회차를 지켜봄 — 시한 0.2초 전에 보낸 폴링이 시한 0.3초 뒤에 닿음(목록에 내 표지 없음)
    const d = picked('run 0', 'svc ok r8:1% R:r8%');
    let t = 0;
    while (t + 3000 < W.PICK_SETTLE_MS) { d.do('wait 3000', 'tick', 'svc ok r8:9% R:r8%'); t += 3000; }
    d.do(`wait ${W.PICK_SETTLE_MS - t - 200}`, 'tick', 'wait 500', 'svc ok r8:20% R:r8%');
    expect([W.pickPending(d.s), d.s.pick.lapsed, plan(d.s)]).toEqual([true, false, 'svc:3000']);
    d.do('wait 3000', 'tick', 'svc ok r8:21% R:r8%');
    expect(d.s.pick).toEqual({ on: true, wait: null, lapsed: 'unseen', refs: [R1] });
    // 지켜보지 않음 — 시한 직전에 누른 다시 읽기가 시한 뒤에 닿음 → 곧바로 마지막 읽기(두 경로) → 그 응답이 정한다
    const r = picked('run 0', 'svc ok - R:', `wait ${W.PICK_SETTLE_MS - 100}`, 'reload', 'wait 400', 'base ok - R:', 'svc ok - R:');
    expect([r.s.pick.lapsed, r.s.pick.wait.due, plan(r.s)]).toEqual([false, true, 'pick:0']);
    r.do('tick'); expect(r.outPaths()).toEqual(['base', 'svc']);
    r.do('svc ok - R:'); expect(W.pickPending(r.s)).toBe(true);
    r.do('base ok - R:'); expect(r.s.pick.lapsed).toBe('unseen');
    // 그 마지막 읽기가 모두 실패하면 '읽지 못함'(시한 뒤에 보낸 읽기가 닿았다 — 그 글이 사실)
    const x = picked('run 0', 'svc ok - R:', `wait ${W.PICK_SETTLE_MS - 100}`, 'reload', 'wait 400', 'base ok - R:', 'svc ok - R:', 'tick', 'svc 0', 'base 0');
    expect(x.s.pick.lapsed).toBe('unread');
  });
  it('W13-1 글 몫 — \'읽지 못함\' 으로 내린 뒤 목록을 실은 성공 응답이 기억한 표지를 보이지 않으면 \'보이지 않음\' 으로(다시 읽기로 확인) · 실패 · 목록 없는 응답은 그대로', () => {
    const base = () => picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', 'reload');
    const a = base(); a.do('base ok - R:r4%'); expect([a.s.pick.lapsed, a.s.pick.on]).toEqual(['unseen', true]);
    const b = base(); b.do('base 500'); expect(b.s.pick.lapsed).toBe('unread');
    const c = base(); c.do('base ok -'); expect(c.s.pick.lapsed).toBe('unread');   // 옛 응답 꼴(목록 없음)
    // 사람이 선택을 바꿔 기억이 없으면(내린 글도 지워짐) 아무것도 바꾸지 않는다
    const e = base(); e.do('base 500', 'pick off', 'pick on', 'reload', 'base ok - R:'); expect(e.s.pick).toEqual({ on: true, wait: null, lapsed: false, refs: [] });
    // 기억한 표지가 없으면 바꾸지 않는다 — 그 표지의 회차가 선택 없이 시작했다고 보임(그 POST 는 회차를 시작했다 — '시작하지 않은 것으로' 가 아니다) · 기억의 시한이 지남
    const g = base(); g.do('base ok - R:r5&'); expect([g.s.pick.lapsed, g.s.pick.refs]).toEqual(['unread', []]);
    // (기억의 시한이 지나면 선택을 내린다 — P6 · 예전 기대값 ['unread', []])
    const h = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', `wait ${W.PICK_REFS_TTL_MS}`, 'reload', 'base ok - R:r4%');
    expect(h.s.pick).toEqual(AGED);
  });
  it('W14-1 · P6(사용자 결정 16회차 — 하루 뒤 선택 내림) — 그린 때 \'싣지 않습니다\' 인 화면을 하루 넘게 두고 누르면 싣지 않고 선택을 내린다 · 다시 고르면 싣는다 · 늦은 응답 · 늦은 시계로는 바꾸지 않는다(I2)', () => {
    // 재현 A1(반증 14회차 W)의 사건열 — 선택 POST 의 응답을 잃음 → 시한의 마지막 읽기(목록에 내 표지 없음) → '보이지 않음' 으로 내림(선택 · 기억은 남음 · held) · 지켜보지 않아 시계가 없다(I10)
    const d = picked('run 0', 'svc ok - R:', 'wait 60000', 'tick', 'base ok - R:', 'svc ok - R:');
    expect([d.s.pick.lapsed, d.s.pick.refs, W.pickHeld(d.s, d.now), W.timerPlan(d.s)]).toEqual(['unseen', [R1], true, null]);
    const drawn = W.pickHeld(d.s, d.now);   // 그린 때의 글 — '… 에는 싣지 않습니다'
    d.do(`wait ${W.PICK_REFS_TTL_MS}`);       // 사건 없이 하루(화면을 그대로 둠 — 상태는 그대로)
    expect([d.s.pick.on, W.pickAt(d.s, d.now)]).toEqual([true, AGED]);   // 그 사이 다시 그리면 내린 값(체크 꺼짐 · 내린 글)
    d.do('post');
    expect([drawn, d.s.post.retry, d.s.post.held, d.s.pick]).toEqual([true, false, false, AGED]);
    // 내린 뒤의 응답 · 사건은 내린 글을 지우지 않는다(사람이 고를 때만)
    d.do('late 202 r9', 'svc ok r9:1& R:r9&'); expect(d.s.pick).toEqual(AGED);
    // 다시 고르면 싣는다(사람의 새 판단 — 내린 글은 없어진다)
    d.do('pick on'); expect(d.s.pick).toEqual({ on: true, wait: null, lapsed: false, refs: [] });
    d.do('post'); expect([d.s.post.retry, d.s.post.held]).toEqual([true, false]);
    // 내린 것을 그린 칸을 다시 고름(상태는 아직 내리지 않음) — pick 사건이 시간 상한을 건 값에서 켠다(예전 기억은 버림 · 같은 값이라며 버리지 않는다)
    const c = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', `wait ${W.PICK_REFS_TTL_MS}`);
    expect(c.s.pick.on).toBe(true);
    c.do('pick on'); expect(c.s.pick).toEqual({ on: true, wait: null, lapsed: false, refs: [] });
    c.do('post'); expect([c.s.post.retry, c.s.pick.refs.map((x) => x.ref)]).toEqual([true, ['kitref0002']]);
    // 내린 글이 보이는 동안 끄면(화면에서는 닿지 않는 길 — 칸이 이미 꺼져 있다) 그 글을 지운다 · 내린 상태에서 끈 값을 또 보내면 같은 객체
    const f = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', `wait ${W.PICK_REFS_TTL_MS}`, 'reload');
    expect(f.s.pick).toEqual(AGED);
    f.do('pick off'); expect(f.s.pick).toEqual({ on: false, wait: null, lapsed: false, refs: [] });
    const same = f.s; expect(f.do('pick off')).toBe(same);
    // 시간 상한은 받아들인 사건에서만 — 늦게 닿은 옛 응답 · 늦은 시계는 상태를 바꾸지 않는다(I2 · 같은 객체)
    const l = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', `wait ${W.PICK_REFS_TTL_MS}`);
    const s0 = l.s;
    expect(l.do('#2 svc ok -')).toBe(s0);
    expect(l.do('tick old')).toBe(s0);
    // 기다림만 있는 선택(꼴이 틀린 표지로 보낸 POST — 기억 없음 · 닿지 않는 방어 길)은 시각으로 내리지 않는다(보낸 시각을 아는 기억만) · 시각을 모르는 사건도 그대로
    const bad = new Drive(); bad.do('open', 'base ok -', 'svc ok -', 'pick on'); bad.ev({ type: 'post', full: true, ref: 'x' }); bad.do('late 0', 'svc 0', `wait ${W.PICK_REFS_TTL_MS}`, 'reload');
    expect([bad.s.pick.on, !!bad.s.pick.wait, bad.s.pick.aged]).toEqual([true, true, undefined]);
    const n = picked('run 0', 'svc 0'); const n0 = n.s;
    expect(W.reduce(n0, { type: 'reload' }).pick).toBe(n0.pick);
    // 시각을 모르는 표지(at 없음 — 방어 길)는 내리지 않는다
    expect(W.pickAt({ pick: { on: true, wait: null, lapsed: false, refs: [{ ref: 'kitref0001', no: 3 }] } }, T0 + 10 * W.PICK_REFS_TTL_MS).on).toBe(true);
    // POST 가 가는 동안 기억이 하루를 넘으면 그 응답(받아들인 사건)의 처음에 내린다 — 결과 모름 · 시작하지 않음 · 409 · 202 어느 갈래든(begin 과 같은 값 · 한 사건 늦게 내리지 않는다)
    for (const l of ['late 0', 'late 503', 'late 409 nt', 'late 202 r9']) {
      const t = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', `wait ${W.PICK_REFS_TTL_MS - 60_000 - 100}`, 'post');
      expect([t.s.post.held, t.s.pick.on], l).toEqual([true, true]);
      t.do('wait 200', l);
      expect(t.s.pick, l).toEqual(AGED);
    }
  });
  it('W14-7 — 결과 모름 알림(unk)은 503(보안 서비스 사유) 전체 현황 본문의 실행기 칸으로도 확인함 · 그 밖의 503 본문은 근거가 아니다(변이 M1 — withPick 의 같은 줄은 M2 가 잡았다)', () => {
    const d = new Drive(); d.do('open', 'base ok -', 'svc ok -', 'run 0', 'svc 500', 'reload', 'base 503 r5:2&');
    expect(d.s.unk.seen).toEqual({ released: false });
    const l = new Drive(); l.do('open', 'base ok -', 'svc ok -', 'run1 0', 'svc 500', 'reload', 'base 503 - Lr5:100& R:r5&');
    expect(l.s.unk.seen).toEqual({ released: false });
    const x = new Drive(); x.do('open', 'base ok -', 'svc ok -', 'run 0', 'svc 500', 'reload', 'base 503x');
    expect(x.s.unk.seen).toBeNull();
    // 같은 줄의 선택 풂(M2 — 이미 잡힘)과 함께: 선택을 실은 POST 면 503 본문의 그 회차로 풀고 알림도 '풂'
    const p = picked('run 0', 'svc 500', 'reload', 'base 503 r5:2!');
    expect([p.s.pick.on, p.s.unk.seen]).toEqual([false, { released: true }]);
  });
  it('W14-7 — 선택을 실은 POST 는 시한 글(lapsed)을 지운다: 기억한 표지의 회차가 선택 없이 시작했다고 보여(그 표지를 잊음) 내린 글만 남은 뒤 다시 누름(변이 M5 — 24시간 길은 P6 으로 없어졌다)', () => {
    const g = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', 'reload', 'base ok - R:r5&');
    expect([g.s.pick.lapsed, g.s.pick.refs, W.pickHeld(g.s, g.now)]).toEqual(['unread', [], false]);
    g.do('post');
    expect([g.s.post.retry, g.s.pick.lapsed, g.s.pick.wait.ref, g.s.pick.refs.map((x) => x.ref)]).toEqual([true, false, 'kitref0002', ['kitref0002']]);
  });
  it('W16-1(반증 16회차) — 하루가 지나 내린 뒤 닿은 \'선택을 실은 내 회차\' 의 증거: 내림 · 체크는 그대로 · 그 사실을 적는다(agedCarried · 모름 알림 carried) — 싣지 않은 회차 · 남의 회차 · 다른 503 은 아님', () => {
    const TTL = W.PICK_REFS_TTL_MS;
    // 재현 A(dbg16r/W/p6.mjs) — 응답을 잃음 → 시한의 읽기 실패 → 하루 넘게 둠 → 다시 읽기가 그 선택을 실은 회차(끝남 · 목록)를 보임
    const lost = () => picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', `wait ${TTL}`, 'reload');
    const a = lost(); a.do('base ok - Lr5:100! R:r5!');
    expect([a.s.pick, a.s.unk.seen]).toEqual([{ on: false, wait: null, lapsed: false, refs: [], aged: true, agedCarried: true }, { released: false, carried: true }]);
    expect(W.pickAt(a.s, a.now)).toBe(a.s.pick);
    // 그 뒤의 응답 · 사건은 적은 사실을 지우지 않는다(사람이 고를 때만 — 다시 고르면 싣는다: 사람이 그 사실을 읽은 뒤의 판단)
    a.do('svc ok - Lr5:100! R:r5!', 'reload', 'base ok -', 'svc 0'); expect(a.s.pick.agedCarried).toBe(true);
    a.do('pick on'); expect(a.s.pick).toEqual({ on: true, wait: null, lapsed: false, refs: [] });
    a.do('post'); expect(a.s.post.retry).toBe(true);
    // 503(보안 서비스 사유) 전체 현황 본문 · 도는 회차(running)로도 · 앞서 근거 없는 읽기가 있은 뒤에도
    const b = lost(); b.do('base 503 - R:r5!'); expect(b.s.pick.agedCarried).toBe(true);
    const r = lost(); r.do('base ok r5:9!'); expect(r.s.pick.agedCarried).toBe(true);
    const l = lost(); l.do('base ok - R:r4%', 'svc ok -'); expect(l.s.pick).toEqual(AGED);
    l.do('reload', 'base ok - R:r5!,r4%'); expect(l.s.pick.agedCarried).toBe(true);
    // 그 표지의 회차가 선택을 싣지 않았다고 하면 표지만 뺀다(내린 글은 결정의 글 그대로) · 남의 회차 · 다른 503 · 실패는 아무것도 바꾸지 않는다
    const n = lost(); n.do('base ok - R:r5&');
    expect([n.s.pick, n.s.unk.seen]).toEqual([{ on: false, wait: null, lapsed: false, refs: [], aged: true }, { released: false }]);
    n.do('reload', 'base ok - R:r5!'); expect(n.s.pick.agedCarried).toBeUndefined();   // 뺀 표지 — 그 뒤의 본문으로 바꾸지 않는다
    for (const tok of ['base ok - R:r5%', 'base 503x', 'base 500', 'base ok -']) { const x = lost(); x.do(tok); expect(x.s.pick, tok).toEqual(AGED); }
    // retryStopped 칸이 참이 아닌 회차(칸 없음 · 참스러운 값 — 선택을 실었는지 서버가 말하지 않음)는 '실은 회차' 라고 하지 않는다(그 표지는 withPick 처럼 뺀다)
    for (const rs of [undefined, 1, 'true']) {
      const u = lost(); replyNow(u, 'base', baseBody(null, { last: { ...run('r5', 100), clientRef: 'kitref0001', finished: T0, ...(rs === undefined ? {} : { retryStopped: rs }) } }));
      expect([u.s.pick, u.s.unk.seen], String(rs)).toEqual([{ on: false, wait: null, lapsed: false, refs: [], aged: true }, { released: false }]);
    }
    // 하루 안이면 예전처럼 푼다(그 증거로 내리지 않는다 — 비교)
    const k = picked('run 0', 'svc 0', 'wait 60000', 'tick', 'svc 0', 'base 0', `wait ${TTL - 120_000}`, 'reload', 'base ok - Lr5:100! R:r5!');
    expect([k.s.pick, k.s.unk.seen]).toEqual([{ on: false, wait: null, lapsed: false, refs: [] }, { released: true }]);
    // POST 가 가는 동안 하루가 지남 — 그 POST 의 202 가 선택을 실었다고 하면(칸이 없는 202 도 — 풂과 같은 규칙) 적고, 싣지 않았다고 하면 표지만 뺀다 · 다른 표지면 아님
    const fly = (l2) => { const d = new Drive(); d.do('open', 'base ok -', 'svc ok -', 'pick on', 'post', `wait ${TTL}`, l2); return d.s.pick; };
    expect(fly('late 202 r9 rs')).toEqual({ on: false, wait: null, lapsed: false, refs: [], aged: true, agedCarried: true });
    expect(fly('late 202 r9').agedCarried).toBe(true);
    expect(fly('late 202 r9 rs0')).toEqual({ on: false, wait: null, lapsed: false, refs: [], aged: true });
    for (const l2 of ['late 202 r9 rs badref', 'late 202 r9 rs noref', 'late 409 nt', 'late 0']) expect(fly(l2), l2).toEqual(AGED);
    // 사람이 선택을 바꾼 뒤 닿은 증거 — 모름 알림이 그 회차가 선택을 실었음을 말한다(풀 선택이 없음 · 다시 고른 선택은 그대로)
    const t = picked('run 0', 'svc 0', 'pick off', 'reload', 'base ok r5:2!');
    expect([t.s.unk.seen, t.s.pick]).toEqual([{ released: false, carried: true }, { on: false, wait: null, lapsed: false, refs: [] }]);
    // 선택 없는 POST 의 회차(서버 값 retryStopped:false)는 carried 가 아니다
    const p = new Drive(); p.do('open', 'base ok -', 'svc ok -', 'run 0', 'svc ok r5:2&'); expect(p.s.unk.seen).toEqual({ released: false });
  });
  it('결정 3 runRetryOf — 그 회차 id 의 retryStopped 를 가진 응답(running · last · recentRefs · 503 본문)에서 찾는다 · 없거나 참거짓이 아니면 null', () => {
    const d = new Drive(); d.do('open', 'base ok r5:3! R:r5!', 'svc ok r5:4 Lr4:100&');
    expect(W.runRetryOf(d.s, { id: 'r5' })).toBe(true);
    expect(W.runRetryOf(d.s, { id: 'r4' })).toBe(false);
    for (const x of [{ id: 'r9' }, { id: '' }, { id: 5 }, null, undefined]) expect(W.runRetryOf(d.s, x), JSON.stringify(x)).toBeNull();
    const o = new Drive(); o.do('open', 'base ok -', 'svc ok r5:4'); expect(W.runRetryOf(o.s, { id: 'r5' })).toBeNull();   // 칸 없는 옛 응답
    const l = new Drive(); l.do('open', 'base 503 - R:r7!', 'svc 500'); expect(W.runRetryOf(l.s, { id: 'r7' })).toBe(true);
    // 메인 결정 ③(계약 C11) — 실행기 칸에 없으면 회차 기록 자신의 칸(현황 lastRun.retryStopped — 포탈 재시작 뒤에도) · 실행기 칸이 먼저 · 참거짓이 아니면 null
    expect(W.runRetryOf(o.s, { id: 'r5', retryStopped: true })).toBe(true);     // 실행기의 r5 에 칸이 없음(옛 꼴) → 기록 칸
    expect(W.runRetryOf(o.s, { id: 'r9', retryStopped: false })).toBe(false);
    expect(W.runRetryOf(d.s, { id: 'r5', retryStopped: false })).toBe(true);    // 실행기 칸이 있으면 그것
    for (const v of [1, 'true', null, undefined]) expect(W.runRetryOf(o.s, { id: 'r9', retryStopped: v }), String(v)).toBeNull();
    expect(W.runRetryOf(new Drive().s, { id: 'r1', retryStopped: true })).toBe(true);   // 응답이 하나도 없어도 기록 칸
  });
});

// ── (b) 무작위 사건열 속성 시험 ─────────────────────────────────────────────────────────────────────────────────
const realIdT = (id) => id != null && id !== '' && id !== '*' && id !== '?';
/** 시드 고정 의사난수(mulberry32). */
function prng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const HANG_MS = 20_000;   // api.js GET 시한
const TAIL_LIMIT_MS = 75_000;   // 조용한 꼬리에서 지켜보기가 끝나야 하는 상한(/service 403 · 연속 실패 · 가는 요청의 시한까지 넣은 값)

/**
 * 가짜 세상 하나 — 서버의 실제 실행 상태(truth) · 요청이 서버에 닿는 순간의 값 · 지연 · 대체(끊음) · 시계(React effect 처럼 key · delay 가 바뀔 때만 다시 건다).
 * 실행기(useWatch)와 같은 규칙으로 out 을 보내고 응답을 reply 사건으로 돌려준다.
 */
class World {
  /**
   * bias: 확인 시계(I13 · W9-2)가 도는 길을 자주 밟게 — 도는 중에도 자주 누름 · /run 응답이 더 늦음 · 실패가 잦음(반증 10회차: 기본 세상에서는 3,000열 중 몇 번뿐).
   * anon: 이름 없는 /run 응답(runId 칸 없는 409 busy · 202)의 비율 — 어느 서버 판도 보내지 않는 꼴(반증 11회차 L-5 — 방어 길)이라 0 이면 지금 서버의 꼴만.
   */
  constructor(seed, { bias = false, anon = null, pick = false } = {}) {
    this.bias = bias; this.anon = Number.isFinite(anon) ? anon : bias ? 0.5 : 0.1;
    this.rnd = prng(seed); this.now = T0; this.s = W.initWatch();
    // pick: '정지 대상도 다시 시도' 세상(반증 12회차 W12-1 · 계약 C8 · 표지 대조 · 기다림 시한) — 사람이 선택을 고르고 풂 · 대상 하나 다시 점검 · 지금 점검 응답을
    //   잃음(서버는 처리함) · POST 가 서버에 닿지 않음 · 앞단 502 · 서버가 회차 칸 · 202 에 그 POST 의 표지(clientRef)를 돌려줌 · 마지막 회차(runner.last).
    //   이 세상의 결정은 따로 뽑는 난수(prk)로 — pick 이 아닌 세 세상의 난수열 · 사건열은 그대로다(12회차 수정 전후 통계가 같음을 시험 기록에 남김)
    this.pick = !!pick; this.prk = prng(((seed * 2654435761) ^ 0x9e3779b9) >>> 0);
    this.runs = new Map(); this.lastRun = null; this.retryRuns = new Set(); this.pickWait = null; this.refN = 0; this.pickSeen = new Set();
    // 반증 13회차 W13-1 · W13-2: 이 화면이 지금 선택으로 보낸 POST 의 표지(상태 기계 pick.refs 의 거울 — 가짜 세상이 따로 센다) · 시한 뒤에 보낸 읽기가 닿은 기다림 ·
    // 응답을 잃은 선택 POST 뒤의 장면(pickEp — 'late' 읽기가 시한 넘게 끊긴 사이 서버가 그 회차를 끝내고 다른 회차까지 · 'again' 진행 조회가 끊긴 채 곧바로 다시 누름)
    this.pickPosts = []; this.pickRead = new Set(); this.pickEp = null; this.lapsedPost = null; this.heldSince = false; this.unkRetry = null;
    // 표지를 실은 최근 회차 목록(runner.recentRefs — 메인 5a0329bda · 가장 새 것부터 상한 8). 시드의 2할은 목록이 없는 옛 응답 꼴(예전 규칙이 그대로인지)
    this.recentRefs = []; this.oldShape = this.pick && this.prk() < 0.2;
    // 반증 14회차 W14-1 · P6: 화면이 마지막으로 그린 선택(그린 때의 시각으로 시간 상한을 건 값 — pickAt) · 하루 넘게 화면을 그대로 두는 장면(pick 세상 · 따로 뽑는 난수 —
    // 그 장면이 없는 시드의 사건열은 그대로)
    this.drawn = null; this.dayRnd = prng(((seed * 40503) ^ 0x2545f491) >>> 0);
    // 반증 16회차 W16-1: 내린 표지의 거울(agedPosts — 내린 때 이 화면이 지금 선택으로 보낸 POST 의 표지 · 상태 기계 agedRefs 의 거울) · 그 회차가 선택을 실었다고 보였나(agedSeen)
    this.agedPosts = []; this.agedSeen = false;
    this.truth = { phase: 'idle', id: null, done: 0 }; this.nextId = 1;
    this.modes = { svc: 'ok', base: 'ok' };
    this.net = []; this.live = { base: null, svc: null }; this.snap = new Map();
    this.deps = { key: null, delay: 0 }; this.timer = null;
    this.ended = new Set(); this.shown = new Map(); this.applied = new Set(); this.reliable = false; this.rcv = { svc: 0, base: 0 };
    this.posts = []; this.lastEndEv = 0;   // 가는 POST /run(서버에 닿는 때 · 답하는 때 — 다른 응답 · 시계와 섞인다 · W7-1) · 마지막 끝의 증거 번호(I12)
    this.stats = { events: 0, sends: 0, ends: 0, endBySvc: 0, endByBase: 0, replace: 0, retarget: 0, seedSvc: 0, seedBase: 0, watch202: 0, watchBusy: 0, watchBusyNull: 0,
      starting: 0, unknown: 0, runBand: 0, denied: 0, race: 0, hang: 0, err: 0, autoBase: 0, latePost: 0, endedAlready: 0, freshRead: 0, hintBand: 0, noticePending: 0, noticeBound: 0,
      checkTick: 0, checkSlow: 0, unsettled: 0, recover: 0, recoverBySvc: 0, errReload: 0, errWrite: 0, expired401: 0, runKeep: 0, n1Gone: 0, i12Check: 0,
      pickToggle: 0, pickRetryPost: 0, pickLost: 0, pickNever: 0, pickRelease202: 0, pickReleaseReply: 0, pickReleaseLast: 0, pickKeepRefused: 0, pickKeepOther: 0, unknownRead: 0,
      pickFinalRead: 0, pickLapse: 0, pickLapseCreated: 0, pickLapseCreatedUnseen: 0, pickForeign: 0, pickLapseUnseen: 0, pickLapseUnread: 0, pickReleaseList: 0,
      pickReleaseLapsed: 0, pickReleaseOlder: 0, pickUpgrade: 0, pickDue: 0, pickDueTick: 0, pickBusyForget: 0, lateEpisode: 0, reclick: 0, unkSeen: 0, unkSeenReleased: 0,
      pickHeld: 0, pickReleaseHeld: 0, unkSeenPlain: 0, pickLapsePushed: 0, dayJump: 0, dayRedraw: 0, pickAged: 0, pickAgedPress: 0, pickAgedDrawn: 0, pickAgedStale: 0, pickAgedRepick: 0,
      agedCarried: 0, agedNotCarried: 0, unkSeenCarried: 0 };
    this.fails = [];
  }
  pickOf(a) { return a[Math.floor(this.rnd() * a.length)]; }
  truthRunner() {
    const t = this.truth;
    const last = this.pick && this.lastRun ? { ...this.lastRun } : null;
    const meta = this.pick && t.id ? this.runs.get(t.id) : null;
    const refs = this.pick && !this.oldShape ? { recentRefs: this.recentRefs.map((x) => ({ ...x })) } : {};
    if (t.phase === 'running') return { running: run(t.id, t.done, meta ? { started: meta.started, retryStopped: meta.retry, ...(meta.ref ? { clientRef: meta.ref } : {}) } : {}), starting: false, last, ...refs };
    return { running: null, starting: t.phase === 'starting', last, ...refs };
  }
  /**
   * 서버가 회차를 세운다(시작 시각 · 선택을 실었나 · 그 POST 의 표지 — 서버가 회차 칸에 돌려준다) — pick 세상만 기록한다. 표지는 모든 POST 의 것이라(13회차 메인 결정 ①)
   * 선택 없는 회차도 최근 목록(서버 runner.js:228 — 표지가 있으면)에 들어가 선택 회차를 더 빨리 밀어낸다.
   */
  born(id, retry, ref = null) {
    if (!this.pick) return;
    this.runs.set(id, { started: this.now, retry: !!retry, ref: ref || null });
    if (retry) this.retryRuns.add(id);
    if (ref) this.recentRefs = [{ clientRef: ref, retryStopped: !!retry, id, started: this.now }, ...this.recentRefs].slice(0, 8);
  }
  /** 회차가 끝났다 — 마지막 회차(runner.last)로. */
  died() {
    const t = this.truth; const meta = this.runs.get(t.id);
    if (this.pick && t.phase === 'running' && meta) this.lastRun = { id: t.id, trigger: 'manual', started: meta.started, finished: this.now, planned: 100, done: t.done, retryStopped: meta.retry, ...(meta.ref ? { clientRef: meta.ref } : {}) };
  }
  bad(msg) { if (this.fails.length < 5) this.fails.push(`${msg} (step ${this.stats.events} · now +${this.now - T0}ms)`); }
  /** 사건 하나 — 실행기처럼: reduce · 불변식 검사 · out 을 보냄 · 시계를 다시 걸지 본다. */
  dispatch(ev, ctx = {}) {
    const prev = this.s;
    const next = W.reduce(prev, { ...ev, now: this.now });
    this.stats.events += 1;
    if (ev.type === 'reply' && (!prev[ev.path].q || prev[ev.path].q.no !== ev.no) && next !== prev) this.bad('I2 대체된 · 늦은 응답이 상태를 바꿈');
    if (next === prev) return;
    this.s = next;
    next.out.forEach((o, i) => { if (o.no !== prev.ord + i + 1) this.bad('I1 요청 번호가 보낸 차례가 아님'); this.send(o); });
    this.check(prev, next, ev, ctx);
    this.drawn = W.pickAt(next, this.now);   // 화면은 상태가 바뀔 때마다 그린다(그때의 시각으로 — OsSecurityTool pickAt)
    this.arm();
  }
  send(o) {
    const old = this.live[o.path];
    if (old) { old.aborted = true; if (this.rnd() < 0.15) old.race = true; }   // 대체 — 실행기가 끊는다(가끔은 끊기 전에 응답이 닿는다: race)
    const lat = () => this.pickOf([0, 5, 40, 200, 700, 1500]);
    const it = { path: o.path, no: o.no, sendAt: this.now, arriveAt: this.now + lat(), aborted: false, race: false, hang: !this.reliable && this.rnd() < 0.03 };
    it.replyAt = it.hang ? this.now + HANG_MS : it.arriveAt + lat();
    this.net.push(it); this.live[o.path] = it; this.stats.sends += 1;
  }
  arm() {
    const p = W.timerPlan(this.s);
    const key = p ? p.key : null; const delay = p ? p.delay : 0;
    if (key !== this.deps.key || delay !== this.deps.delay) { this.deps = { key, delay }; this.timer = key == null ? null : { key, at: this.now + delay }; }
  }
  /** 실행기 · 가짜 서버가 할 일 중 가장 이른 것 하나(시각 순) — 없으면 null. */
  nextDue(limit) {
    let best = null;
    for (const it of this.net) {
      if (!it.arrived && !it.hang && it.arriveAt <= limit && (!best || it.arriveAt < best.t)) best = { t: it.arriveAt, kind: 'arrive', it };
      if (it.replyAt <= limit && (!best || it.replyAt < best.t)) best = { t: it.replyAt, kind: 'reply', it };
    }
    if (this.timer && this.timer.at <= limit && (!best || this.timer.at < best.t)) best = { t: this.timer.at, kind: 'timer' };
    for (const p of this.posts) {
      if (!p.arrived && p.arriveAt <= limit && (!best || p.arriveAt < best.t)) best = { t: p.arriveAt, kind: 'postArrive', p };
      if (p.arrived && p.replyAt <= limit && (!best || p.replyAt < best.t)) best = { t: p.replyAt, kind: 'postReply', p };
    }
    return best;
  }
  advance(ms) {
    const limit = this.now + ms;
    for (let guard = 0; guard < 500; guard += 1) {
      const d = this.nextDue(limit);
      if (!d) break;
      this.now = d.t;
      if (d.kind === 'arrive') { d.it.arrived = true; this.snap.set(d.it.no, { ...this.truthRunner(), mode: this.modes[d.it.path] }); continue; }
      if (d.kind === 'timer') { const k = this.timer.key; this.timer = null; this.dispatch({ type: 'tick', key: k }); continue; }
      if (d.kind === 'postArrive') {
        // 서버에 닿지 않은 POST(pick 세상) — 서버는 아무것도 하지 않고 화면은 답을 받지 못한다
        if (d.p.never) { d.p.arrived = true; d.p.r = { status: 0, data: null }; d.p.truth = this.truthRunner(); } else this.decidePost(d.p);
        continue;
      }
      if (d.kind === 'postReply') { this.posts = this.posts.filter((x) => x !== d.p); this.dispatch({ type: 'run', status: d.p.r.status, data: d.p.r.data }, { postTruth: d.p.truth, postNo: d.p.no, created: d.p.created, idle: d.p.idle, retry: d.p.retry }); continue; }
      const it = d.it; this.net = this.net.filter((x) => x !== it);
      if (it.aborted && !it.race) continue;
      if (it.aborted) this.stats.race += 1;
      if (this.live[it.path] === it) this.live[it.path] = null;
      this.dispatch({ type: 'reply', path: it.path, no: it.no, r: this.replyOf(it) });
    }
    this.now = limit;
  }
  replyOf(it) {
    if (it.hang) { this.stats.hang += 1; return failR(0); }
    const sn = this.snap.get(it.no); const m = sn.mode;
    // 401 은 실제 꼴(상태 없는 실패 — api.js fetchJson · 반증 10회차 W10-2)
    if (m === '401') { this.stats.expired401 += 1; return expiredR(); }
    // 마지막 회차(runner.last)는 pick 세상만 싣는다(그 밖은 null — 본문이 수정 전과 같다)
    if (it.path === 'svc') {
      if (m === 'ok') return okR(svcBody(sn.running, { starting: sn.starting, last: sn.last, recentRefs: sn.recentRefs }));
      return m === 'net' ? failR(0) : failR(Number(m));
    }
    if (m === 'ok') return okR(baseBody(sn.running, { starting: sn.starting, last: sn.last, recentRefs: sn.recentRefs }));
    if (m === '503') return failR(503, downBody(sn.running, { starting: sn.starting, last: sn.last, recentRefs: sn.recentRefs }));
    return m === 'net' ? failR(0) : failR(Number(m));
  }
  /**
   * 화면을 하루 넘게 그대로 둠(반증 14회차 W14-1 · P6) — 가는 요청 · POST 를 먼저 끝내고(시한 안에 닿는다), 시계가 없을 때만(지켜보지 않음 · 확인할 것 · 선택 시한이 없음 —
   * I10: 그런 화면은 다시 그리지 않는다) 시각을 하루(PICK_REFS_TTL_MS) 넘게 옮긴다. 서버의 회차는 그 사이 끝난다(회차 상한 6시간). 절반은 그 뒤 화면이 한 번 다시
   * 그려진다(탭 이동 등 상태와 무관한 그리기 — 그린 때가 하루 뒤) · 나머지는 그린 때가 하루 전인 채로 사람이 누르거나 고른다(그린 때 ≠ 누른 때).
   */
  dayJump() {
    for (let i = 0; i < 80 && (this.posts.length || this.net.length) && !this.fails.length; i += 1) this.advance(500);
    if (this.fails.length || this.posts.length || this.net.length || this.timer) return;
    if (this.truth.phase === 'running') this.died();
    this.truth = { phase: 'idle', id: null, done: 0 };
    this.now += W.PICK_REFS_TTL_MS + [0, 1, 60_000][Math.floor(this.dayRnd() * 3)];
    this.stats.dayJump += 1;
    if (this.dayRnd() < 0.5) { this.drawn = W.pickAt(this.s, this.now); this.stats.dayRedraw += 1; }
    // 돌아온 사람이 곧바로 '지금 점검' 을 누름(절반 — 결과를 모르는 선택 POST 의 기억이 있을 때 · 재현 A1 의 길) · 나머지는 다음 걸음들이 정한다
    if (this.s.pick.refs.length && this.dayRnd() < 0.5 && !this.s.base.err && !W.runView(this.s)) this.click(true);
  }
  /** 사람이 '지금 점검' — 화면은 post 사건을 보내고 POST 를 보낸다. 서버는 POST 가 닿은 순간의 실행 상태로 정하고(runner.js startRun) 응답은 늦게 닿을 수 있다(W7-1). */
  click(forceFull = false) {
    // 전체 점검 · 대상 하나 다시 점검(pick 세상만 — 그 밖은 늘 전체 · 선택이 꺼져 있어 본문은 같다)
    const full = forceFull || (this.pick ? this.prk() < 0.8 : true);
    // 표지 — 화면처럼 전체 점검마다 새로(상태 기계가 선택을 실을 때만 쓴다 · pick 이 아닌 세상은 선택이 늘 꺼져 있어 쓰이지 않는다)
    this.refN += 1;
    // 표지는 모든 POST 에(13회차 메인 결정 ① — 화면처럼 · 대상 하나 다시 점검도)
    this.dispatch({ type: 'post', full, ref: `w${String(this.refN).padStart(7, '0')}` });
    const p = { idle: !W.runView(this.s), no: this.s.post ? this.s.post.no : null, retry: this.s.post?.retry === true, ref: this.s.post?.ref ?? null, arriveAt: this.now + this.pickOf([0, 0, 30, 300, 1200]), arrived: false, r: null, truth: null };
    p.replyAt = p.arriveAt + this.pickOf(this.bias ? [400, 1500, 4000, 9000, 15000] : [0, 0, 50, 400, 1500, 4000, 9000]);
    if (p.replyAt > this.now) this.stats.latePost += 1;
    if (this.pick) {
      p.lose = this.prk() < 0.15; p.never = !p.lose && this.prk() < 0.04; p.gw = !p.lose && !p.never && this.prk() < 0.04;
      if (p.lose || p.never || p.gw) this.stats.pickLost += 1;
      if (p.never) this.stats.pickNever += 1;
    }
    if (p.retry) { this.pickWait = { no: p.no, created: null }; this.stats.pickRetryPost += 1; }
    // 응답을 잃은 선택 POST 뒤의 장면(반증 13회차 W13-1 — 12회차 판이 놓친 두 길) — 그 POST 뒤의 진행 조회도 끊기게 망을 끊어 둔다(그 조회가 증거를 주면 장면이 없다)
    if (this.pick && p.retry && p.lose && !forceFull && this.prk() < 0.8) { this.pickEp = this.prk() < 0.5 ? 'late' : 'again'; this.modes = { svc: 'net', base: 'net' }; }
    this.posts.push(p);
  }
  decidePost(p) {
    p.arrived = true;
    const t = this.truth; let r;
    const anon = this.anon;   // 이름 없는 응답(runId 칸 없는 409 · 202 — 방어 길 · L-5) — 끝 뒤에 닿으면 새로 읽는다(확인 · I13)
    if (t.phase === 'running') r = { status: 409, data: this.rnd() < anon ? { ok: false, error: 'busy' } : { ok: false, error: 'busy', runId: t.id } };
    else if (t.phase === 'starting') r = { status: 409, data: { ok: false, error: 'busy', runId: null } };
    else {
      const x = this.rnd();
      if (x < 0.15) r = { status: 409, data: { ok: false, error: 'no-targets', skipped: {} } };
      else if (x < 0.2) r = { status: 503, data: { ok: false, error: 'registry-unreadable' } };
      else {
        const id = `r${this.nextId++}`; this.truth = { phase: 'running', id, done: 0 }; p.created = id; this.born(id, p.retry, p.ref);
        r = { status: 202, data: this.rnd() < anon ? { ok: true, planned: 100 } : { ok: true, runId: id, planned: 100 } };
        // pick 세상: 202 에 그 회차가 선택을 실었는지(계약 C8 — retryStopped 칸이 없는 응답도 가끔 · 그때는 202 를 증거로) · 그 POST 의 표지(계약 C8 보강)
        if (this.pick && this.prk() >= 0.2) r.data.retryStopped = p.retry;
        if (this.pick && p.ref) r.data.clientRef = p.ref;
        if (p.retry && this.pickWait && this.pickWait.no === p.no) this.pickWait.created = id;
      }
    }
    // 응답을 잃음 · 앞단 502(pick 세상) — 서버는 위에서 처리했다(회차를 세웠을 수 있다)
    if (p.lose) r = { status: 0, data: null };
    else if (p.gw) r = { status: 502, data: null };
    p.r = r; p.truth = this.truthRunner();
  }
  /**
   * 늦은 증거(반증 13회차 W13-1 ①): 선택을 실은 POST 의 응답을 잃었고(서버는 회차를 세웠을 수 있다) 읽기가 시한 넘게 실패하는 사이 서버는 그 회차를 이어 돌리거나
   * 끝내고 가끔 다른 회차까지 돌린다(그 회차가 running · last 에서 밀려남). 망이 돌아온 뒤의 폴링 · 사람의 다시 읽기가 시한으로 내린 **뒤에** 증거를 준다.
   */
  lateEvidence() {
    this.stats.lateEpisode += 1;
    this.modes = { svc: 'net', base: 'net' };
    const until = this.now + W.PICK_SETTLE_MS + this.pickOf([2_000, 15_000, 40_000, 90_000]);
    // 반쯤은 서버가 도는 회차를 끝내고 다른(선택 없는) 회차 하나를 더 돌려 끝낸다 — 그 회차는 running · last 에서 밀려나 목록(recentRefs)에만 남는다(목록으로만 풂 — W13-5)
    let push = this.prk() < 0.5 ? 0 : -1;
    while (this.now < until && !this.fails.length) {
      this.advance(this.pickOf([500, 3_000, 9_000]));
      if (push >= 0 && push < 2) {
        if (this.truth.phase === 'running') { this.died(); this.truth = { phase: 'idle', id: null, done: 0 }; }
        if (push === 0) { const id = `r${this.nextId++}`; this.truth = { phase: 'running', id, done: 1 }; this.born(id, false); }
        push += 1;
      } else if (push < 0 && this.prk() < 0.3) this.truthStep();
    }
    this.modes = { svc: 'ok', base: 'ok' };
    if (this.prk() < 0.6 && !this.fails.length) this.dispatch({ type: 'reload' });   // 사람의 다시 읽기(글이 권한 것) — 아니면 다음 사람 동작 · 폴링이 증거를 준다
  }
  /**
   * 곧바로 다시 누름(반증 13회차 W13-1 ②): 응답을 잃고 진행 조회도 끊긴 화면은 잠기지 않아 사람이 '지금 점검' 을 다시 누른다 — 서버는 앞 POST 의 회차가 돌아
   * 409 busy(그 회차 id). 화면이 잠긴 때(지켜보는 회차 · 오류 상자)는 누르지 않는다. 그 응답이 닿은 뒤 망을 되살린다(그 회차의 진행 조회가 앞 표지를 보인다).
   */
  reclick() {
    if (!this.s.base.err && !W.runView(this.s) && !this.posts.length) { this.stats.reclick += 1; this.click(true); }
    for (let i = 0; i < 40 && this.posts.length && !this.fails.length; i += 1) this.advance(500);
    this.modes = { svc: 'ok', base: 'ok' };
  }
  truthStep() {
    const t = this.truth; const x = this.rnd();
    if (t.phase === 'idle') { if (x < 0.5) this.truth = { phase: 'starting', id: null, done: 0 }; return; }
    if (t.phase === 'starting') { this.truth = x < 0.7 ? { phase: 'running', id: `r${this.nextId++}`, done: 0 } : { phase: 'idle', id: null, done: 0 }; if (this.truth.id) this.born(this.truth.id, false); return; }
    if (x < 0.7) this.truth = { ...t, done: t.done + 1 + Math.floor(this.rnd() * 30) };
    else { this.died(); this.truth = { phase: 'idle', id: null, done: 0 }; }
  }
  /** 매 사건 뒤 불변식. */
  check(prev, next, ev, ctx) {
    const st = this.stats;
    // 응답을 받은 때(그 사건 전의 보낸 차례) — 그 뒤 번호의 요청은 그 응답을 받은 뒤에 보냈다(I13 다 · 가짜 세상이 따로 적는다)
    if (next.svc.no !== prev.svc.no) this.rcv.svc = prev.ord;
    if (next.base.no !== prev.base.no) this.rcv.base = prev.ord;
    // I1 — 상태가 가는 요청으로 아는 번호 = 실제로 가는(끊지 않은) 요청
    for (const p of ['base', 'svc']) if ((next[p].q?.no ?? null) !== (this.live[p]?.no ?? null)) this.bad(`I1 ${p} 가는 요청 장부가 어긋남`);
    // I6 · I10
    const rv = W.runView(next); const pl = W.timerPlan(next);
    // 반영된 응답의 (경로 · 보낸 시각 · 회차 · 진행 수) — 띠의 값은 이 가운데 하나여야 한다(I7)
    for (const [p, body] of [['svc', next.svc.body], ['base', next.base.body || next.base.down]]) {
      const rn = W.runnerOf(body); if (rn.running) this.applied.add(`${p}|${next[p].at}|${rn.id}|${rn.running.done}`);
    }
    if (!!rv !== (!!next.watch && !next.base.err)) this.bad('I6 띠 ⟺ 지켜보기 어긋남');
    if (next.base.err && (next.watch || pl)) this.bad('I10 오류 상자인데 지켜보기 · 시계');
    if (!next.watch && pl && pl.path !== 'check' && pl.path !== 'pick') this.bad('I10 지켜보지 않는데 시계(확인 시계 · 선택 시한이 아님)');
    // P4 · I10 — 선택 시한 시계는 지켜보지 않고 · 가는 요청이 없고 · 결과를 모르는 기다림이 있을 때만(한 번 읽기)
    if (pl && pl.path === 'pick' && (next.watch || next.base.err || next.base.q || next.svc.q || !W.pickPending(next) || W.unsettled(next))) this.bad('P4 선택 시한 시계인데 조건이 아님');
    if (pl && pl.path === 'check' && (next.watch || next.base.err || !W.unsettled(next) || next.base.q || next.svc.q)) this.bad('I13 확인 시계인데 확인할 것이 없거나 가는 요청이 있음');
    if (ev.type === 'tick' && W.timerPlan(prev)?.path === 'check' && ev.key === W.timerPlan(prev).key) st.checkTick += 1;
    // I3 의 두 전제(반증 10회차 W10-3 — 지운 죽은 줄 E1 · E2 · 동등 변이 M18 의 근거를 매 단계 검사):
    //   지켜보는 동안 끝낸 회차 기억의 fence 는 모두 since 보다 작다 · fence 이하 번호로 가는 요청은 많아야 한 경로
    if (next.watch && next.ended.some((x) => x.fence >= next.watch.since)) this.bad('I3 지켜보기 시작 뒤의 fence 를 가진 끝낸 회차 기억(E1 · E2 를 지운 전제)');
    if (['base', 'svc'].filter((p) => next[p].q && next[p].q.no <= next.fence).length > 1) this.bad('I3 fence 이하로 가는 요청이 두 경로(M18 동등의 전제)');
    // 지켜보기는 늘 그 회차를 알려 준 번호(seed)를 갖는다 — 띠는 그 응답의 값도 쓴다(rawView inWatch)
    if (next.watch && next.watch.seed == null) this.bad('지켜보기에 seed 가 없음');
    // I4 · W11-2 — /run 응답은 지켜보는 회차를 바꾸지 않는다(끝 처리 · 이름 붙임 · 새 지켜보기 없음 — '*' 의 세우는 중 표지만). 보낸 차례로 POST 와 그 회차를 알려 준
    // 응답 중 어느 쪽이 서버에 먼저 닿았는지 모른다 — 그 뒤 /service 가 정한다(반증 11회차: 늦은 202 가 도는 회차를 끝 처리해 같은 회차를 두 번 끝냈다)
    if (ev.type === 'run' && prev.watch) {
      if (next.ends !== prev.ends || !next.watch || next.watch.serial !== prev.watch.serial || next.watch.id !== prev.watch.id) this.bad('I4 /run 응답이 지켜보는 회차를 바꿈(W11-2)');
      else if (ctx.postTruth && W.runnerOf({ runner: ctx.postTruth }).id !== prev.watch.id) st.runKeep += 1;
    }
    // I14 — 오류 상자에서 회복하는 순간 가진 응답 중 가장 나중 것으로 관측 · 그 응답은 오류 상자 뒤에 보낸 것(M16 동등의 전제)
    if (prev.base.err && !next.base.err) {
      st.recover += 1;
      const newest = Math.max(next.svc.body ? next.svc.no : 0, next.base.body || next.base.down ? next.base.no : 0);
      if (newest <= prev.fence) this.bad('I14 회복한 관측이 오류 상자 전에 보낸 응답');
      // 오류 상자로 내린 알림(dropped)은 회복하는 관측이 정한다(다시 묶거나 치움) — 그 뒤로 dropped 알림의 after 를 견줄 일이 없다(동등 변이 M16 의 전제)
      if (next.notice && next.notice.dropped) this.bad('I14 회복했는데 내린 알림이 기다림으로 남음');
      if (next.svc.body && next.svc.no > next.base.no) st.recoverBySvc += 1;
    }
    if (next.watch && !next.base.err) {
      if (W.isDenied(next.svc.status)) { if (!next.base.q && (!pl || pl.path !== 'base' || pl.delay !== W.BASE_EVERY_MS)) this.bad('I8 권한 거절 중 36초 전체 현황 시계 없음'); }
      else if (!next.svc.q && (!pl || pl.path !== 'svc' || pl.delay > W.SVC_POLL_MS * W.POLL_BACKOFF_MAX)) this.bad('I10 지켜보는데 가는 /service 도 시계도 없음(멈춤)');
    }
    // I9 — 권한 거절 중 시계는 /service 를 보내지 않는다
    if (ev.type === 'tick' && W.isDenied(prev.svc.status) && next.out.some((o) => o.path === 'svc')) this.bad('I9 403 뒤 시계가 /service 를 보냄');
    const svcOut = next.out.some((o) => o.path === 'svc');
    // 오류 상자 중의 쓰기 성공(reloadBase)은 사람의 동작으로 회복하는 것 — 다시 읽기처럼 /service 도(반증 11회차 L-1)
    if (svcOut && !(['open', 'reload', 'run', 'tick', 'reply'].includes(ev.type) || (ev.type === 'reloadBase' && prev.base.err))) this.bad('I9 사람 동작 · 시계가 아닌 사건이 /service 를 보냄');
    if (svcOut && ev.type === 'reloadBase') st.errWrite += 1;
    // 응답이 /service 를 보내는 것은 이름 없는 옛 값의 새로 읽기뿐 — 그 결정은 이 응답을 반영한 **뒤** 상태로(반증 11회차 W11-5 가: 사람의 다시 읽기가 보낸
    // /service 가 200(세우는 중)으로 닿아 권한이 돌아왔는데 앞 상태의 403 을 보고 실패했다)
    if (svcOut && ev.type === 'reply') { if (prev.watch || next.watch || W.isDenied(next.svc.status)) this.bad('I9 응답이 /service 를 보냄(이름 없는 옛 값 확인이 아님)'); else st.freshRead += 1; }
    // I3 · I4 · I5 — 끝 처리
    if (next.ends !== prev.ends) {
      st.ends += 1;
      if (next.ends - prev.ends !== 1 || !prev.watch) this.bad('I3 끝 처리가 한 번이 아님');
      const id = prev.watch?.id;
      if (id && id !== '*' && id !== '?') { if (this.ended.has(id)) this.bad(`I3 같은 회차 ${id} 를 두 번 끝냄`); this.ended.add(id); }
      // 끝을 알린 증거 — 응답(그 요청이 서버에 닿은 순간의 값) · 못 읽음 재확인(이미 받은 전체 현황). /run 응답은 끝을 정하지 않는다(위 W11-2 검사 — 증거 없음으로도 잡힌다)
      let ev2 = null; let by = null; let evNo = null;
      if (ev.type === 'reply' && ev.r?.ok) { ev2 = this.snap.get(ev.no); by = ev.path; evNo = ev.no; }
      else if (ev.type === 'reply' && ev.path === 'base') { ev2 = this.snap.get(ev.no); by = 'base'; evNo = ev.no; }
      else if (ev.type === 'reply' && ev.path === 'svc') { ev2 = this.snap.get(next.base.no); by = 'base'; evNo = next.base.no; }
      if (evNo != null) this.lastEndEv = Math.max(this.lastEndEv, evNo);
      // W7-5 · W7-6 나: 전체 현황이 정한 끝은 마지막 /service 성공보다 나중 값이어야 한다 — 더 새 /service 가 그 회차(세우는 중)를 보였으면 어긋난 끝
      if (by === 'base' && evNo != null && prev.svc.no > evNo && prev.svc.body) {
        const sv = W.runnerOf(prev.svc.body);
        if (id === '*' ? (sv.starting || sv.running) : sv.id === id) this.bad(`W7-5 더 새 /service(${sv.id || (sv.starting ? '세우는 중' : '-')})와 어긋난 전체 현황의 끝(${id})`);
      }
      if (by) st[by === 'svc' ? 'endBySvc' : 'endByBase'] += 1;
      if (!ev2) this.bad('I4 증거 없는 끝');
      else if (id === '*' ? (ev2.running || ev2.starting) : ev2.running?.id === id) this.bad(`I4/I5 끝이 아닌데 끝(${id} · 증거 ${JSON.stringify({ r: ev2.running?.id, s: ev2.starting })})`);
      if (by === 'base' && ev.type === 'reply' && !W.svcStale(next) && !W.svcStale(prev)) this.bad('I4 /service 가 살아 있는데 전체 현황이 끝을 정함');
      if (ev.type === 'reply' && ev.r?.ok && ev.no < prev.watch.since) this.bad('I4 시작 전에 보낸 응답이 끝을 정함');
      if (next.watch && next.watch.serial !== prev.watch.serial) st.replace += 1;
    }
    // 새 지켜보기 · 이름 붙이기 — 끝난 회차를 되살리지 않는다(I3) · 응답으로 심을 때는 가장 나중에 보낸 값 · fence 뒤(W3-4)
    if (next.watch && (!prev.watch || next.watch.serial !== prev.watch.serial || next.watch.id !== prev.watch.id)) {
      const id = next.watch.id;
      if (id !== '*' && id !== '?' && this.ended.has(id)) this.bad(`I3 끝난 회차 ${id} 를 다시 지켜봄`);
      if (prev.watch && prev.watch.serial === next.watch.serial) st.retarget += 1;
      else if (ev.type === 'run') st[ev.status === 202 ? 'watch202' : ev.data?.runId === null ? 'watchBusyNull' : 'watchBusy'] += 1;
      else if (!prev.watch && ev.type === 'reply') {
        st[ev.path === 'svc' ? 'seedSvc' : 'seedBase'] += 1;
        if (prev.base.err) {
          // 오류 상자에서 회복(I14) — 이 응답이 아니라 가진 응답 중 가장 나중에 보낸 것이 심는다(W9-3)
          const newest = Math.max(next.svc.body ? next.svc.no : 0, next.base.no);
          if (next.watch.seed !== newest) this.bad(`I14 회복한 지켜보기를 가장 나중 응답(#${newest})이 아닌 #${next.watch.seed} 가 심음`);
        } else {
          const other = ev.path === 'svc' ? next.base.no : next.svc.no;
          if (other > ev.no || ((next.watch.id === '*' || next.watch.id === '?') && ev.no <= prev.fence)) this.bad('I3 옛 응답이 지켜보기를 심음');
        }
      }
    }
    if (ev.type === 'reply' && ev.path === 'svc' && !ev.r?.ok && next.out.some((o) => o.path === 'base') && next.ends === prev.ends) st.autoBase += 1;
    // I7 — 띠의 값은 그 응답의 값 · 같은 회차의 진행 수는 뒤로 가지 않는다
    if (rv) {
      st[rv.kind === 'run' ? 'runBand' : rv.kind] += 1;
      if (rv.denied) st.denied += 1;
      if (rv.kind === 'run' || rv.kind === 'starting') {
        const body = rv.src === 'svc' ? next.svc.body : (next.base.body || next.base.down);
        const at = rv.src === 'svc' ? next.svc.at : next.base.at;
        const rn = W.runnerOf(body);
        if (rv.kind === 'starting' && rv.src === 'run') {
          st.hintBand += 1;
          if (!(next.watch.id === '*' && next.watch.hint && rv.at === next.watch.hint.at)) this.bad('I7 세우는 중 띠(지금 점검 응답)인데 409 busy null 로 안 \'*\' 가 아님');
        } else {
          if (rv.kind === 'starting' && rv.at !== at) this.bad('I7 띠의 시각이 그 값을 준 응답의 것이 아님');
          if (rv.kind === 'starting' && !rn.starting) this.bad('I7 세우는 중 띠인데 그 응답이 세우는 중이 아님');
        }
        if (rv.kind === 'run' && !this.applied.has(`${rv.src}|${rv.at}|${rv.id}|${rv.run.done}`)) this.bad('I7 띠의 진행 수 · 시각이 받은 응답의 값이 아님');
      }
      if (rv.kind === 'run' && Number.isSafeInteger(rv.run.done)) {
        const k = `${next.watch.serial}|${rv.id}`; const was = this.shown.get(k);
        if (was != null && rv.run.done < was) this.bad(`I7 같은 회차 진행 수가 뒤로 감(${was} → ${rv.run.done})`);
        this.shown.set(k, rv.run.done);
      }
      // I11 — 한 상태를 세 곳이 같은 말로
      const t = runStateText(rv, fmt);
      const all = [t.band, t.head, t.title];
      if (rv.kind === 'starting' ? !all.every((x) => x.includes('회차를 세우는 중')) : all.some((x) => x.includes('세우는 중'))) this.bad('I11 세우는 중 글이 셋에서 다름');
      if (rv.kind === 'unknown' && !(t.head === UNKNOWN_HEAD && all.every((x) => x.includes('진행 상태')))) this.bad('I11 진행 모름 글이 셋에서 다름');
      if (rv.kind === 'run' && t.title !== BUSY_TITLE) this.bad('I11 도는 중 설명이 다름');
    }
    if (next.base.err && !prev.base.err) st.err += 1;
    if (ev.type === 'run' && next.notice?.endedAlready) st.endedAlready += 1;
    // 알림(반증 8회차 — 수명은 상태 기계만): N2 묶인 알림은 그 지켜보기가 살아 있을 때만(409 는 이름도 같을 때) · N3 끝 · 내림 · 바뀜이면 사라짐(N2 와 같은 검사) ·
    // N1 내 POST 의 202 가 알린 회차를 지켜보는 중이면 그 시작 알림이 있다 · 이미 끝남이라는 알림은 서버에서도 그 회차가 돌지 않는다
    const nt = next.notice;
    if (nt && nt.serial != null && (!next.watch || next.watch.serial !== nt.serial || (nt.kind === 'busy' && next.watch.id !== nt.bindId))) this.bad('N2 · N3 묶인 알림인데 그 지켜보기가 없거나 바뀜');
    if (nt && nt.serial != null && nt.kind === 'run' && realIdT(nt.id) && next.watch.id !== nt.id) this.bad('N2 시작 알림이 다른 회차의 지켜보기에 묶임');
    if (ev.type === 'post') { this.myRun = null; this.myAnon = null; }
    if (ev.type === 'run' && ev.status === 202 && realIdT(ev.data?.runId)) this.myRun = { id: String(ev.data.runId), seq: nt ? nt.seq : null };
    // 이름 없는 202(runId 칸 없는 꼴 — 방어 길 · L-5) — 화면은 id 를 모르지만 가짜 세상은 안다: 그 회차가 서버에서 도는데 '그 사이 끝났습니다' 면 틀린 말(N4)
    if (ev.type === 'run' && ev.status === 202 && !realIdT(ev.data?.runId) && ctx.created) this.myAnon = { id: ctx.created, seq: nt ? nt.seq : null, idle: ctx.idle };
    if (this.myAnon && nt && nt.seq === this.myAnon.seq && nt.endedAlready && this.truth.phase === 'running' && this.truth.id === this.myAnon.id) this.bad(`N4 서버는 내 회차 ${this.myAnon.id}(이름 없는 202 · 누를 때 띠 ${this.myAnon.idle ? '없음' : '있음'})가 도는데 알림이 이미 끝났다고 함`);
    // 내 시작 알림이 사라진 사건(새 지금 점검이 아닌) — 그 관측이 서버에서도 그 회차가 돌지 않을 때만 맞다(N1 · N3). 맞게 사라진 뒤에는 그 회차를 다시 지켜봐도
    // 알림을 요구하지 않는다: 같은 다시 읽기의 전체 현황(안 돎)과 /service(도는 중)가 서버에 거꾸로 닿으면 늦게 처리한 /service 가 이미 끝난 회차를 다음 폴링까지
    // 지켜본다 — 머리말 I4 가 받아들인 길(반증 11회차 W11-5 라). 한 번 끝난 회차는 다시 돌지 않는다(id 는 하나뿐)
    const aliveMine = (x) => !!x && x.seq === this.myRun?.seq && !x.endedAlready;
    if (this.myRun && !this.myRun.gone && ev.type !== 'post' && aliveMine(prev.notice) && !aliveMine(nt)) {
      // 그 관측: 성공 응답이면 그 응답(오류 상자에서 회복하면 가진 응답 중 가장 나중 것 — I14) · /service 실패면 못 읽음이 되어 다시 관측한 전체 현황(onSvc)
      const recovered = prev.base.err && !next.base.err;
      let evNo = null;
      if (ev.type === 'reply' && recovered) evNo = Math.max(next.svc.body ? next.svc.no : 0, next.base.body || next.base.down ? next.base.no : 0);
      else if (ev.type === 'reply' && (ev.r?.ok || ev.path === 'base')) evNo = ev.no;
      else if (ev.type === 'reply' && ev.path === 'svc') evNo = next.base.no;
      const snap = evNo != null ? this.snap.get(evNo) : null;
      if (!snap) this.bad(`N1 관측 없이 시작 알림을 치움(${ev.type})`);
      else if (snap.running && snap.running.id === this.myRun.id) this.bad(`N1 서버는 ${this.myRun.id} 를 돌리는데(#${evNo}) 시작 알림을 치움`);
      else { this.myRun.gone = true; st.n1Gone += 1; }
    }
    if (this.myRun && !this.myRun.gone && next.watch && next.watch.id === this.myRun.id && !next.base.err && !(nt && nt.seq === this.myRun.seq && nt.serial === next.watch.serial)) this.bad(`N1 내가 시작한 회차 ${this.myRun.id} 를 지켜보는데 시작 알림이 없음`);
    if (nt && nt.endedAlready && realIdT(nt.id) && this.truth.phase === 'running' && this.truth.id === nt.id) this.bad(`N4 서버는 ${nt.id} 가 도는데 알림이 이미 끝났다고 함`);
    if (next.watch && next.ended.some((x) => x.id === next.watch.id)) this.bad('I3 지켜보는 회차가 끝낸 회차 기억에 있음(되살림 — W8-3)');
    if (new Set(next.ended.map((x) => x.id)).size !== next.ended.length) this.bad('I3 끝낸 회차 기억에 같은 id 가 둘');
    if (nt && nt.serial == null && !nt.endedAlready) st.noticePending += 1;
    if (nt && nt.serial != null) st.noticeBound += 1;
    // I13 — 확인할 것(지켜보지 않는데 기다리는 알림 · 가진 가장 새 응답이 끝 처리 전에 보낸 이름 없는 값)이 있으면 가는 요청 · 확인 시계 · 상한 중 하나(W9-2)
    {
      const held = [[next.svc.no, next.svc.body], [next.base.no, next.base.body || next.base.down]].filter(([no, b]) => no > 0 && b).sort((a, b) => b[0] - a[0]);
      const hr = held.length ? W.runnerOf(held[0][1]) : null;
      const unconf = !!hr && held[0][0] <= next.fence && (hr.starting || hr.id === '?');
      // 두 응답이 어긋남(W3-4 로 버린 더 옛 값이 끝 처리 뒤에 보낸 도는 중 · 세우는 중인데 가장 새 값은 안 돎 · 가장 새 값을 그 앞 것을 받기 전에 보냄 — 받은 뒤에
      // 보낸 안 돎이면 서버에도 나중에 닿은 값이라 정해졌다 · 반증 11회차 L-2)
      const pos = (b) => { const r = W.runnerOf(b); return !!r.running || r.starting; };
      const rcvOf = (no) => (no === next.svc.no ? this.rcv.svc : this.rcv.base);
      const conflict = held.length === 2 && !pos(held[0][1]) && held[1][0] > next.fence && pos(held[1][1]) && held[0][0] <= rcvOf(held[1][0]);
      const need = !next.watch && !next.base.err && (!!(nt && nt.serial == null && !nt.endedAlready) || unconf || conflict);
      if (need !== W.unsettled(next)) this.bad(`I13 unsettled(${W.unsettled(next)}) 가 확인할 것(${need})과 어긋남`);
      if (need) st.unsettled += 1;
      const tries = next.check ? next.check.n : 0;
      if (tries > W.CHECK_RETRIES) this.bad('I13 확인 시도가 상한을 넘음');
      if (!need && next.check) this.bad('I13 확인할 것이 없는데 시도 수가 남음');
      if (need && !next.base.q && !next.svc.q) {
        // 시도 수와 상관없이 늘 확인 시계(L-2 사용자 결정 — 세 번 뒤에는 36초 간격)
        if (!(pl && pl.path === 'check')) this.bad('I13 확인할 것이 있는데 가는 요청도 확인 시계도 없음(W9-2 · L-2)');
        else if (pl.delay !== (tries < W.CHECK_RETRIES ? W.pollDelay(tries + 1) : W.CHECK_SLOW_MS)) this.bad(`I13 확인 시계 간격이 ${pl.delay}ms(시도 ${tries})`);
        if (tries >= W.CHECK_RETRIES) st.checkSlow += 1;
      }
    }
    if (ev.type === 'run' && !next.watch && next.out.some((o) => o.path === 'base')) st.freshRead += 1;   // 끝 처리 뒤에 닿은 이름 없는 /run 응답 — 새로 읽음
    if (!next.base.err && !next.watch) {
      const bodies = [[next.svc.no, next.svc.body], [next.base.no, next.base.body || next.base.down]].filter(([no, b]) => no > 0 && b).sort((a, b) => b[0] - a[0]);
      if (bodies.length) {
        const [no, body] = bodies[0]; const rn = W.runnerOf(body);
        const positive = rn.starting || (rn.running && !this.ended.has(rn.id));
        const newerGoing = ['base', 'svc'].some((p) => next[p].q && next[p].q.no > no);
        if (positive && no > this.lastEndEv && !newerGoing) {
          // 확인 중(I13 — 끝 처리 전에 보낸 이름 없는 값을 새로 읽다 실패)이면 확인 시계가 다시 읽는다(반증 11회차 W11-5 다 — 머리말 I12 가 받아들인 길 ·
          // 세 번 뒤에도 36초마다 — L-2)
          if (W.unsettled(next) && pl && pl.path === 'check') st.i12Check += 1;
          else this.bad(`I12 가장 새 응답(#${no})이 ${rn.id || '세우는 중'} 인데 띠 없음`);
        }
      }
    }
    this.checkPick(prev, next, ev, ctx);
  }
  /**
   * P1 ~ P4 — '정지 대상도 다시 시도' 의 수명(반증 12회차 W12-1 · 13회차 W13-1 · W13-2 · W13-3 · 계약 C8 · 표지 대조 · 기다림 시한 · 표지 기억). 가짜 세상은 진실을 안다:
   * 어느 회차가 이 화면의 선택을 실은 POST 로 섰는지(retryRuns · runs 의 ref) · 이 화면이 지금 선택으로 보낸 POST 의 표지(pickPosts — 상태 기계 refs 의 거울을 따로 센다).
   * 풀림은 그 표지들의 회차를 본 때만 · 그 회차를 본 응답 뒤에는 선택이 반드시 풀려 있다(기다림을 내린 뒤 · 다시 누른 409 뒤에도 — W13-1).
   */
  checkPick(prev, next, ev, ctx) {
    const st = this.stats;
    // 이 응답이 화면에 보인 회차(running · last) — 본문을 받은 응답만(/service 성공 · 전체 현황 성공 · 보안 서비스 사유 503 본문) · 대체된 응답은 상태가 보지 않는다(I2)
    const taken = ev.type === 'reply' && prev[ev.path].q?.no === ev.no;
    const hasBody = taken && !!(ev.r?.ok || (ev.path === 'base' && ev.r?.s === 503 && ev.r?.j?.error === 'ossec-unavailable'));
    const seen = hasBody ? [ev.r.j?.runner?.running, ev.r.j?.runner?.last].filter((x) => x && typeof x === 'object') : [];
    // 표지를 실은 최근 회차 목록(recentRefs — 목록이 있는 응답만) · 이 응답이 보인 표지 있는 회차 전부(running · last · 목록)
    const refList = hasBody && Array.isArray(ev.r.j?.runner?.recentRefs) ? ev.r.j.runner.recentRefs : null;
    const seenAll = [...seen, ...(refList || [])];
    // 이 사건 전 이 화면이 지금 선택으로 보낸 POST 의 표지(거울) — 기억 상한(수 · 시간)을 같은 규칙으로
    const mine0 = this.pickPosts.filter((x) => this.now - x.at < W.PICK_REFS_TTL_MS).slice(-W.PICK_REFS_MAX);
    const mineSet = new Set(mine0.map((x) => x.ref));
    // 시한 뒤에 보낸 읽기가 닿았나(read) · 그 본문이 '보이지 않음' 의 근거인가(seen — 목록이 없는 옛 응답이면 시한 + 마지막 읽기의 시계까지) — 내릴 때의 글(W13-2)
    {
      const pw1 = prev.pick.wait; const qa = taken ? prev[ev.path].q?.at : null;
      if (taken && pw1 && pw1.until != null && Number.isFinite(qa) && qa >= pw1.until) {
        this.pickRead.add(pw1.no);
        if (hasBody && (Array.isArray(ev.r.j?.runner?.recentRefs) || qa <= pw1.until + W.PICK_SETTLE_MS)) this.pickSeen.add(pw1.no);
      }
    }
    // P3 — 기다림 · 기억은 선택이 켜져 있을 때만 · 사람이 바꾸면 둘 다 없다
    if (next.pick.wait && !next.pick.on) this.bad('P3 기다림인데 선택이 꺼짐');
    if (next.pick.refs.length && !next.pick.on) this.bad('P3 기억한 표지인데 선택이 꺼짐');
    // P6(반증 14회차 W14-1 · 사용자 결정 16회차) — 이 화면이 지금 선택으로 보낸 POST 의 표지(거울)가 하루를 넘었으면 받아들인 사건의 처음에 선택을 내린다(그 사건의 증거로
    // 풀지 않는다 · 시간이 지나 다시 싣지 않는다) · 하루 전에는 내리지 않는다 · 내린 글은 사람이 고를 때만 없어진다 · 사람이 고르는 사건은 그 값에서 정한다
    const expired = prev.pick.on && this.pickPosts.some((x) => this.now - x.at >= W.PICK_REFS_TTL_MS);
    if (ev.type === 'pick') {
      if (next.pick.aged) this.bad('P6 사람이 골랐는데 내린 글이 남음');
      if (expired && ev.on === true) st.pickAgedRepick += 1;
    } else if (expired) {
      const p = next.pick;
      if (p.on || p.wait || p.refs.length || p.lapsed || p.aged !== true) this.bad(`P6 기억이 하루를 넘었는데 선택을 내리지 않음(${ev.type} · ${JSON.stringify(p)})`);
      else st.pickAged += 1;
    } else if (next.pick.aged && !prev.pick.aged) this.bad(`P6 기억이 하루를 넘지 않았는데 선택을 내림(${ev.type})`);
    else if (prev.pick.aged && !next.pick.aged) this.bad(`P6 내린 글이 사람의 동작 없이 없어짐(${ev.type})`);
    // W16-1(반증 16회차) — 내린 표지(거울)의 회차가 보이면: 선택을 실었으면 agedCarried(가짜 세상의 진실 — 그 POST 가 선택을 실은 회차를 세웠을 때만) · 싣지 않았으면 그 표지를 뺀다.
    // 상태 기계의 agedRefs · agedCarried 가 거울과 같다 · 내리지 않았으면 두 칸이 없다 · 사람이 고르면 비운다(내림 · 체크는 P6 검사가 본다)
    if (ev.type === 'pick') { this.agedPosts = []; this.agedSeen = false; } else {
      if (expired) { this.agedPosts = this.pickPosts.map((x) => x.ref); this.agedSeen = false; }
      if (next.pick.aged && this.agedPosts.length) {
        const d202 = ev.type === 'run' && ev.status === 202 && ev.data && this.agedPosts.includes(ev.data.clientRef) ? [{ clientRef: ev.data.clientRef, retryStopped: ev.data.retryStopped !== false, id: ctx.created }] : [];
        const hits = ev.type === 'run' ? d202 : seenAll.filter((x) => this.agedPosts.includes(x.clientRef));
        if (hits.some((x) => x.retryStopped === true)) {
          this.agedSeen = true; this.agedPosts = []; st.agedCarried += 1;
          if (!hits.some((x) => x.retryStopped === true && this.retryRuns.has(String(x.id)) && this.runs.get(String(x.id))?.ref === x.clientRef)) this.bad('W16-1 선택을 실은 회차가 아닌데 내린 표지의 회차가 실었다고 봄');
        } else if (hits.length) { this.agedPosts = this.agedPosts.filter((r) => !hits.some((x) => x.clientRef === r)); st.agedNotCarried += 1; }
      }
    }
    {
      const p = next.pick;
      if (!p.aged && (p.agedRefs !== undefined || p.agedCarried !== undefined)) this.bad(`W16-1 내리지 않았는데 내린 표지 · 실었음 칸이 있음(${ev.type})`);
      if (p.aged && ((p.agedRefs || []).join(',') !== this.agedPosts.join(',') || (p.agedRefs && !p.agedRefs.length) || (p.agedCarried !== undefined && p.agedCarried !== true) || !!p.agedCarried !== this.agedSeen)) {
        this.bad(`W16-1 내린 표지 · 실었음(${JSON.stringify(p.agedRefs)} · ${p.agedCarried})이 세상([${this.agedPosts}] · ${this.agedSeen})과 다름(${ev.type})`);
      }
    }
    if (ev.type === 'pick') { if (next.pick.wait || next.pick.refs.length) this.bad('P3 사람이 바꿨는데 기다림 · 기억이 남음'); this.pickPosts = []; this.heldSince = false; this.syncRefs(next); return; }
    // P5(13회차 메인 결정 ②) — 결과를 모르는 선택 POST(기다림 · 기억)가 있는 동안 전체 점검은 선택을 싣지 않는다 · 그래서 기억은 많아야 하나 · 표지는 모든 POST 에(①)
    if (ev.type === 'post') {
      // (반증 14회차 W14-1: 다시 싣는 때에서 '시간 상한이 지난 뒤' 가 빠졌다 — 하루를 넘었으면 내려서 싣지 않는다 · 예전 규칙은 mine0 이 비어 retry 였다)
      const held = ev.full === true && prev.pick.on && !expired && (mine0.length > 0 || !!prev.pick.wait);
      const retry = ev.full === true && prev.pick.on && !expired && !held;
      if (next.post.retry !== retry || next.post.held !== held) this.bad(`P5 보낸 POST 의 선택(${next.post.retry}/${next.post.held})이 규칙(${retry}/${held})과 다름`);
      if (next.post.ref !== ev.ref) this.bad('① POST 의 표지가 화면이 준 것이 아님');
      if (held) { st.pickHeld += 1; this.heldSince = true; }
      // W14-1 — 그린 글과 보낸 POST 가 같다(그린 때 ≠ 누른 때 포함): 화면 글이 '누르는 다음 … 한 번만 시도합니다'(켜짐 · held 아님)였을 때만 싣는다
      if (ev.full === true && this.drawn) {
        const said = this.drawn.on && !(this.drawn.refs.length > 0 || !!this.drawn.wait);
        if (next.post.retry !== said) this.bad(`W14-1 그린 글(${said ? '싣는다' : this.drawn.on ? '싣지 않는다' : '꺼짐 · 내림'})과 보낸 POST 의 선택(${next.post.retry})이 다름`);
        if (expired) { st.pickAgedPress += 1; if (this.drawn.aged) st.pickAgedDrawn += 1; else if (this.drawn.on) st.pickAgedStale += 1; }
      }
    }
    if (next.pick.refs.length > 1) this.bad(`P5 기억한 표지가 ${next.pick.refs.length}개(결과를 모르는 선택 POST 가 있는 동안 싣지 않으므로 하나뿐)`);
    // P1 — 켜지는 것은 사람의 동작만 · 풀리는 것은 서버가 이 화면이 그 선택으로 보낸 POST 의 회차가 선택을 실었다고 보였을 때만
    if (!prev.pick.on && next.pick.on) this.bad(`P1 사람의 동작 없이 선택이 켜짐(${ev.type})`);
    const runOfMine = (x) => !!x && mineSet.has(x.clientRef) && this.runs.get(String(x.id))?.ref === x.clientRef && this.retryRuns.has(String(x.id));
    let releasedBy = null;
    if (prev.pick.on && !next.pick.on && !expired) {
      if (ev.type === 'run') {
        const post = mine0.find((x) => x.no === ctx.postNo);
        if (!(ev.status === 202 && post && ctx.retry && ctx.created && this.runs.get(ctx.created)?.ref === post.ref && ev.data?.clientRef === post.ref && ev.data?.retryStopped !== false)) this.bad(`P1 그 POST 의 회차가 아닌 /run 응답(${ev.status})이 선택을 풂`);
        else { st.pickRelease202 += 1; releasedBy = post.ref; }
      } else if (ev.type === 'reply') {
        const hit = seenAll.find((x) => x.retryStopped === true && runOfMine(x));
        if (!hit) this.bad('P1 이 화면이 보낸 선택 POST 의 회차를 보이지 않은 응답이 선택을 풂');
        else {
          releasedBy = hit.clientRef;
          st.pickReleaseReply += 1; if (hit === ev.r.j.runner.last) st.pickReleaseLast += 1; if (!seen.includes(hit)) st.pickReleaseList += 1;
          if (prev.pick.lapsed) st.pickReleaseLapsed += 1;
          if (mine0.length && hit.clientRef !== mine0[mine0.length - 1].ref) st.pickReleaseOlder += 1;
          if (this.heldSince) st.pickReleaseHeld += 1;
        }
      } else this.bad(`P1 ${ev.type} 사건이 선택을 풂`);
      if (next.pick.wait || next.pick.refs.length || next.pick.lapsed) this.bad('P1 풀었는데 기다림 · 기억 · 시한 글이 남음');
    }
    // P2(W13-1) — 이 사건이 이 화면의 선택 POST 의 회차(선택을 실음)를 보였으면 선택이 풀려 있다 — 기다림을 내린 뒤 · 다시 누른 POST 가 기다림을 덮은 뒤에도
    {
      let saw = seenAll.some((x) => x.retryStopped === true && runOfMine(x));
      if (ev.type === 'run' && ev.status === 202) { const post = mine0.find((x) => x.no === ctx.postNo); if (post && ev.data?.clientRef === post.ref && ev.data?.retryStopped !== false) saw = true; }
      if (saw && next.pick.on) this.bad('P2 이 화면이 보낸 선택 POST 의 회차(선택을 실음)를 봤는데 선택이 남음(W13-1)');
    }
    // 그 POST 의 응답 — 시작하지 않음이면 기다림을 내리고 선택은 남음 · 모름이면 기다림을 두고 진행을 한 번 묻는다(P2)
    const outcome = ev.type !== 'run' ? null : ev.status === 202 ? 'ok' : ev.status === 409 || (ev.status === 503 && typeof ev.data?.error === 'string') || (ev.status >= 400 && ev.status < 500) ? 'refused' : 'unknown';
    if (ev.type === 'run' && prev.pick.wait && ctx.postNo === prev.pick.wait.no && !expired) {
      if (outcome === 'refused') { if (next.pick.wait || next.pick.on !== prev.pick.on) this.bad('P2 시작하지 않았다는 응답인데 기다림이 남거나 선택이 바뀜'); else st.pickKeepRefused += 1; }
      if (outcome === 'unknown' && !(next.pick.wait && next.pick.wait.no === prev.pick.wait.no && next.pick.wait.ref === prev.pick.wait.ref && next.pick.wait.until === this.now + W.PICK_SETTLE_MS)) this.bad('P2 · P4 결과를 모르는 응답 뒤 기다림 · 시한이 다름');
    }
    if (outcome === 'unknown') {
      if (!next.out.some((o) => o.path === 'svc')) this.bad(`P2 결과를 모르는 /run 응답(${ev.status}) 뒤에 진행을 묻지 않음`);
      else st.unknownRead += 1;
      // W13-3 — 모름 알림(unk)은 그 POST 의 것(그 POST 의 표지 — 모든 POST · 메인 결정 ①)
      const pr = prev.post;
      if (pr && !(next.unk && next.unk.ref === pr.ref && !next.unk.seen && next.unk.seq === next.noticeSeq)) this.bad('W13-3 결과 모름 알림이 그 POST 의 것이 아님');
      if (pr) this.unkRetry = pr.retry === true;
    }
    // W13-3 — 모름 알림이 '확인함' 이 되는 것은 그 표지의 회차를 보인 응답뿐 · '풂' 은 그 사건에 선택을 풀었을 때만 · 새 POST 는 알림을 치운다
    if (next.unk && next.unk.seen && !(prev.unk && prev.unk.seen)) {
      if (!(ev.type === 'reply' && prev.unk && seenAll.some((x) => x.clientRef === prev.unk.ref))) this.bad('W13-3 그 표지의 회차를 보이지 않은 사건이 모름 알림을 확인함으로 바꿈');
      st.unkSeen += 1;
      if (this.unkRetry === false) { st.unkSeenPlain += 1; if (next.unk.seen.released) this.bad('W13-3 선택을 싣지 않은 POST 의 확인이 \'선택을 풀었습니다\''); }
      if (next.unk.seen.released) { st.unkSeenReleased += 1; if (releasedBy !== next.unk.ref) this.bad('W13-3 그 표지로 풀지 않았는데 알림이 \'선택을 풀었습니다\''); }
      // W16-1(반증 16회차) — 풀지 않은 확인이면 그 응답이 보인 그 표지의 회차가 선택을 실었나(서버 값)를 carried 로 · 풀었으면 풂 글이 먼저(carried 칸 없음) ·
      // 선택을 싣지 않은 POST 면 carried 가 아니다(가짜 서버는 본문의 선택만 싣는다)
      if (prev.unk) {
        const said = seenAll.some((x) => x.clientRef === prev.unk.ref && x.retryStopped === true);
        if (next.unk.seen.released ? next.unk.seen.carried !== undefined : (next.unk.seen.carried !== undefined && next.unk.seen.carried !== true) || !!next.unk.seen.carried !== said) this.bad(`W16-1 모름 알림의 '실은 회차'(${next.unk.seen.carried})가 그 응답(${said})과 다름`);
        if (next.unk.seen.carried) { st.unkSeenCarried += 1; if (this.unkRetry === false) this.bad('W16-1 선택을 싣지 않은 POST 의 확인이 \'실은 회차\''); }
      }
    }
    if (ev.type === 'post' && next.unk) this.bad('W13-3 새 POST 뒤에 앞 모름 알림이 남음');
    // 기다리는 동안 남의 POST · 내 앞 POST 의 회차(선택을 실음)를 봄 — 풀지 않는다(셈만 · 풀었다면 위 P1 이 잡는다)
    if (prev.pick.wait && seenAll.some((x) => x.retryStopped === true && this.retryRuns.has(String(x.id)) && this.runs.get(String(x.id))?.ref !== prev.pick.wait.ref)) st.pickForeign += 1;
    // P4 — 기다림을 시한으로 내림(lapsed): 시한 뒤에 닿은 응답이고 · 시한 **뒤에 보낸** 읽기가 닿았고(W13-2) · 그 응답이 기다리던 POST 의 회차도 세우는 중도 보이지 않을 때만.
    // 그 POST 가 실제로 회차를 세웠는데 내린 것은 셈(pickLapseCreated — 응답이 볼 수 있던 때 그 회차가 이미 running · last 에서 밀려남 · 가짜 세상의 회차는 실제보다 훨씬 짧다)
    if (prev.pick.wait && !next.pick.wait && next.pick.on && next.pick.lapsed) {
      const pw0 = prev.pick.wait;
      if (ev.type !== 'reply' || pw0.until == null || this.now < pw0.until) this.bad(`P4 시한 전 · 응답이 아닌 사건(${ev.type})이 기다림을 내림`);
      else if (seenAll.some((x) => x.clientRef === pw0.ref) || (ev.r?.ok && W.runnerOf(ev.r.j).starting)) this.bad('P4 그 회차(표지) · 세우는 중을 보인 응답에서 기다림을 내림');
      else if (next.base.q || next.svc.q) this.bad('P4 다른 경로의 읽기가 가는 중에 기다림을 내림');
      if (!this.pickRead.has(pw0.no)) this.bad('P4 시한 뒤에 보낸 읽기가 닿지 않았는데 내림(W13-2 — 시한 전에 보낸 응답으로 내림)');
      if (next.pick.lapsed !== (this.pickSeen.has(pw0.no) ? 'unseen' : 'unread')) this.bad(`P4 내린 글의 갈래가 다름(${next.pick.lapsed})`);
      st[next.pick.lapsed === 'unread' ? 'pickLapseUnread' : 'pickLapseUnseen'] += 1;
      st.pickLapse += 1;
      this.lapsedPost = { no: pw0.no, created: this.pickWait && this.pickWait.no === pw0.no ? this.pickWait.created : null };
      if (this.pickWait && this.pickWait.no === pw0.no && this.pickWait.created) {
        st.pickLapseCreated += 1;
        if (next.pick.lapsed === 'unseen') {
          st.pickLapseCreatedUnseen += 1;
          // 목록(recentRefs)을 싣는 서버면 '보이지 않음' 오판은 없어야 한다 — 그 POST 의 회차는 목록에 남는다(메인 5a0329bda · 반증 W 가 넘긴 남은 한계). 예외는 목록
          // 상한(8)에서 밀려난 때뿐 — 모든 POST 가 표지를 실어(13회차 ①) 선택 없는 회차도 목록을 채운다. 밀려남은 되돌아오지 않으므로 지금 서버 목록으로 가른다
          if (!this.oldShape && this.recentRefs.some((x) => x.id === this.pickWait.created)) this.bad(`P4 그 POST 가 회차(${this.pickWait.created})를 세웠는데 목록을 싣는 응답으로 '보이지 않음'`);
          else if (!this.oldShape) st.pickLapsePushed += 1;
        }
      }
      if (this.pickWait && this.pickWait.no === pw0.no) this.pickWait = null;
    }
    // 내린 뒤의 글 — 'unread' → 'unseen' 만(목록을 실은 성공 응답이 기억한 표지를 보이지 않을 때 · W13-1 글 몫) · 그 밖의 바뀜은 풂 · 사람 · 새 POST 뿐
    if (prev.pick.lapsed && next.pick.lapsed && prev.pick.lapsed !== next.pick.lapsed) {
      if (!(prev.pick.lapsed === 'unread' && next.pick.lapsed === 'unseen' && taken && refList && !prev.pick.wait && mine0.length)) this.bad(`P4 내린 글이 까닭 없이 바뀜(${prev.pick.lapsed} → ${next.pick.lapsed})`);
      else {
        st.pickUpgrade += 1;
        if (refList.some((x) => mineSet.has(x.clientRef))) this.bad('P4 목록에 기억한 표지가 있는데 \'보이지 않음\' 으로 바꿈');
        if (this.lapsedPost && this.lapsedPost.created && !this.oldShape) {
          if (this.recentRefs.some((x) => x.id === this.lapsedPost.created)) this.bad(`P4 그 POST 가 회차(${this.lapsedPost.created})를 세웠는데 목록 응답으로 '보이지 않음'(내린 뒤)`);
          else st.pickLapsePushed += 1;
        }
      }
    }
    if (!prev.pick.wait?.due && next.pick.wait?.due) st.pickDue += 1;
    if (ev.type === 'tick' && W.timerPlan(prev)?.path === 'pick' && ev.key === W.timerPlan(prev).key) { st.pickFinalRead += 1; if (prev.pick.wait?.due) st.pickDueTick += 1; }
    // 풀지도 시한으로 내리지도 않고 기다림이 없어짐 — 응답이 그 표지의 회차가 선택을 싣지 않았다고 한 때만(가짜 서버는 선택을 실은 POST 의 회차를 늘 실음으로 둔다)
    if (prev.pick.wait && !next.pick.wait && next.pick.on && !next.pick.lapsed && ev.type === 'reply' && !seenAll.some((x) => x.clientRef === prev.pick.wait.ref && x.retryStopped !== true)) this.bad('P1 · P4 까닭 없이 기다림이 없어짐');
    // 기다리는 POST 가 세운 회차의 셈(내림 · 풂) — 풀리면 그 기록은 끝
    if (this.pickWait && !next.pick.on) this.pickWait = null;
    // 기다리는 동안 선택이 없는 다른 회차를 봄 — 선택은 남는다(계약 C8 · 셈만)
    if (next.pick.wait && next.pick.on && seen.some((x) => x.retryStopped === false)) st.pickKeepOther += 1;
    // 거울을 이 사건대로 옮기고(보낸 선택 POST 를 더함 · 시작하지 않았다는 응답의 POST 를 뺌 · 풀리면 비움) 상태 기계의 기억과 대조한다
    if (ev.type === 'post' && next.post?.retry && next.post.ref) this.pickPosts = [...mine0, { no: next.post.no, ref: next.post.ref, at: this.now }].slice(-W.PICK_REFS_MAX);
    else this.pickPosts = mine0;
    if (ev.type === 'run' && outcome === 'refused' && ctx.postNo != null && this.pickPosts.some((x) => x.no === ctx.postNo)) {
      this.pickPosts = this.pickPosts.filter((x) => x.no !== ctx.postNo);
      if (this.pickPosts.length) st.pickBusyForget += 1;
    }
    if (!next.pick.on) { this.pickPosts = []; this.heldSince = false; }
    this.syncRefs(next);
  }
  /** 상태 기계의 기억(pick.refs)이 거울(이 화면이 지금 선택으로 보낸 POST 중 시작하지 않았다는 답이 없는 것 · 상한 안)과 같은가. */
  syncRefs(next) {
    const a = next.pick.refs.map((x) => `${x.no}:${x.ref}`).join(','); const b = this.pickPosts.map((x) => `${x.no}:${x.ref}`).join(',');
    if (a !== b) this.bad(`P2 기억한 표지가 이 화면이 보낸 선택 POST 와 다름(상태 [${a}] · 세상 [${b}])`);
  }
  /** 무작위 구간 — 사람 동작 · 서버 실행 상태 · 실패 방식 · 시간. */
  play(steps) {
    for (let i = 0; i < steps && !this.fails.length; i += 1) {
      // 응답을 잃은 선택 POST 의 장면 — 그 POST 의 응답(잃음)이 닿은 뒤에(pick 세상)
      if (this.pickEp && !this.posts.length) { const k = this.pickEp; this.pickEp = null; if (k === 'late') this.lateEvidence(); else this.reclick(); continue; }
      // 사람이 '정지 대상도 다시 시도' 를 고르거나 풂(pick 세상) — 화면처럼 잠기지 않았을 때만(보내는 중 · 지켜보는 회차 · 서비스 없음 · 오류 상자면 잠김 · runLocked)
      if (this.pick && this.prk() < 0.06 && !this.posts.length && !W.runView(this.s) && !this.s.base.down && !this.s.base.err) {
        // 사람은 그려진 체크 칸을 뒤집는다(하루가 지나 내린 것을 그렸으면 꺼진 칸 — W14-1)
        this.dispatch({ type: 'pick', on: !(this.drawn ? this.drawn.on : this.s.pick.on) }); this.pickWait = null; this.stats.pickToggle += 1; continue;
      }
      // 화면을 하루 넘게 그대로 둠(pick 세상 · 반증 14회차 W14-1 · P6) — 결과를 모르는 선택 POST 의 기억이 있을 때 더 자주(그 길이 P6 의 본길)
      if (this.pick && this.dayRnd() < (this.s.pick.on && this.s.pick.refs.length ? 0.05 : 0.003)) { this.dayJump(); continue; }
      const x = this.rnd();
      // 오류 상자의 다시 읽기도 두 경로(reload — 반증 10회차 W10-1: 예전 가짜 세상은 화면처럼 전체 현황만 보내 W9-3 이 드물었다)
      if (x < 0.08) { if (this.s.base.err) this.stats.errReload += 1; this.dispatch({ type: 'reload' }); }
      // 쓰기 성공 — 오류 상자 동안에도 가끔(상자가 뜬 순간 가던 저장이 성공 — 반증 11회차 L-1)
      else if (x < 0.11) { if (!this.s.base.err || this.rnd() < 0.25) this.dispatch({ type: 'reloadBase' }); }
      else if (x < 0.17) { if (!this.s.base.err && !this.posts.length && (!W.runView(this.s) || this.rnd() < (this.bias ? 0.7 : 0.2))) this.click(); }
      else if (x < 0.27) this.truthStep();
      else if (x < 0.32) this.modes.svc = this.pickOf(this.bias ? ['ok', 'ok', '500', '401', 'net', 'net', '403'] : ['ok', 'ok', 'ok', '500', '403', '401', 'net']);
      else if (x < 0.35) this.modes.base = this.pickOf(this.bias ? ['ok', 'ok', '500', '503', '401', 'net', 'net'] : ['ok', 'ok', 'ok', 'ok', '500', '503', '403', '401', 'net']);
      else this.advance(this.pickOf([0, 1, 30, 300, 1000, 3000, 6000, 12_000, 25_000]));
    }
  }
  /**
   * 살아 있는 꼬리 — 서버는 회차 X 를 계속 돌고 · 통신 정상 · 사람 동작 없음(반증 10회차 살아남 검사를 시험으로). 화면이 X 를 안 적이 있으면(가진 응답 ·
   * 그 회차의 알림 · 기다리는 알림) 오류 상자가 아닌 한 2분 안에 띠가 X 를 보인다(I12 · I13). 돌려주는 것: 'skip'(회차 없음) | 'err' | 'ok' | 'unknown'(화면이 X 를 모름).
   */
  liveTail() {
    for (let i = 0; i < 40 && this.posts.length && !this.fails.length; i += 1) this.advance(500);
    if (this.truth.phase !== 'running' || this.fails.length) return 'skip';
    const R = this.truth.id; this.reliable = true; this.modes = { svc: 'ok', base: 'ok' };
    this.advance(120_000);
    if (this.s.base.err) return 'err';
    const rv = W.runView(this.s);
    if (rv && rv.kind === 'run' && rv.id === R) return 'ok';
    const nt = this.s.notice;
    const told = [this.s.svc.body, this.s.base.body || this.s.base.down].some((b) => W.runnerOf(b).id === R) || (nt && (!nt.endedAlready || nt.id === R));
    // (반증 11회차 L-2 사용자 결정 — 확인 시도 상한 뒤에도 36초마다 이어 읽으므로 '상한을 다 써 멈춤' 예외는 없다)
    if (told) this.bad(`살아남 — 서버는 ${R} 를 2분 돌리는데 띠가 ${rv ? rv.id : '없음'}(화면은 ${R} 를 안 적이 있음 · 알림 ${nt ? nt.kind : '-'})`);
    return 'unknown';
  }
  /** 조용한 꼬리 — 회차가 끝나고 사람 동작 · 서버 변화가 없을 때 지켜보기가 제한 시간 안에 끝나고(I8) 그 뒤로 요청이 없다(I10). 돌려주는 것: 끝날 때까지 걸린 ms. */
  tail() {
    for (let i = 0; i < 60 && this.posts.length && !this.fails.length; i += 1) this.advance(500);   // 가는 POST 를 먼저(서버가 회차를 세울 수 있다)
    this.died(); this.truth = { phase: 'idle', id: null, done: 0 }; this.reliable = true;   // 새 요청은 시한까지 걸리지 않는다(이미 가는 요청은 걸릴 수 있다 — 상한에 넣음) · 도는 회차는 마지막 회차로(pick 세상)
    this.modes = { svc: this.pickOf(['ok', '500', '403', 'net']), base: 'ok' };
    const t0 = this.now; let endAt = this.s.watch || this.s.base.err ? null : t0;
    for (let ms = 0; ms < TAIL_LIMIT_MS + 30_000 && !this.fails.length; ms += 500) { this.advance(500); if (endAt == null && !this.s.watch) endAt = this.now; }
    if (this.s.base.err) return 0;
    if (this.s.watch || endAt == null || endAt - t0 > TAIL_LIMIT_MS) { this.bad(`I8 조용한 꼬리에서 지켜보기가 ${TAIL_LIMIT_MS}ms 안에 끝나지 않음(svc ${this.modes.svc} · ${this.s.watch?.id})`); return null; }
    // I13 · L-2 — 확인할 것이 남았으면 확인 시계(시도 상한 뒤에는 36초)의 새 읽기(성공)가 한 간격 안에 푼다(그 전에 가던 요청의 시한까지 넣은 상한)
    for (let ms = 0; ms < W.CHECK_SLOW_MS + HANG_MS + 5_000 && !this.fails.length && !this.s.base.err && W.unsettled(this.s); ms += 500) this.advance(500);
    if (!this.s.base.err && W.unsettled(this.s)) this.bad(`I13 · L-2 조용한 꼬리에서 확인할 것이 ${W.CHECK_SLOW_MS + HANG_MS + 5_000}ms 안에 풀리지 않음(시도 ${this.s.check ? this.s.check.n : 0})`);
    // P4 — 결과를 모르는 선택의 기다림도 시한(+ 마지막 읽기 · 가던 요청의 시한) 안에 끝난다(보류에는 반드시 시한)
    const pickLimit = W.PICK_SETTLE_MS * 2 + HANG_MS * 2 + 5_000;
    for (let ms = 0; ms < pickLimit && !this.fails.length && !this.s.base.err && this.s.pick.wait; ms += 500) this.advance(500);
    if (!this.s.base.err && this.s.pick.wait) this.bad(`P4 조용한 꼬리에서 선택의 기다림이 ${pickLimit}ms 안에 끝나지 않음(시한 ${this.s.pick.wait.until} · 지금 ${this.now})`);
    const sends = this.stats.sends;
    this.advance(120_000);
    if (this.stats.sends !== sends) this.bad(`I10 끝난 뒤에도 요청 ${this.stats.sends - sends}건`);
    return endAt - t0;
  }
}

/**
 * 시드 범위 — 기본 1 ~ 13,000(반증 11회차 W11-5: 1 ~ 3,000 에서만 초록이었고 3,001 ~ 13,000 에서 검사 셋이 설계가 허용한 길을 실패로 셌다 · 시드열이 한 칸 밀려도
 * 까닭 없이 빨개지지 않게 넓힘). 더 넓게는 OSSEC_WATCH_SEEDS='시작-끝'(예: 1-60000 — 11회차 수정 때 세 세상 × 6만 열을 돌렸다).
 */
const SEED_RANGE = (() => {
  const m = /^(\d+)-(\d+)$/.exec(String(globalThis.process?.env?.OSSEC_WATCH_SEEDS || ''));
  return m && Number(m[1]) >= 1 && Number(m[2]) >= Number(m[1]) ? [Number(m[1]), Number(m[2])] : [1, 13_000];
})();
const SEEDS_LABEL = `시드 ${SEED_RANGE[0].toLocaleString('ko-KR')} ~ ${SEED_RANGE[1].toLocaleString('ko-KR')}`;
const PROP_MS = 600_000;

describe('osSecurityWatch (b) 무작위 사건열 속성 시험', () => {
  it(`${SEEDS_LABEL} × 160단계(/run 응답도 늦게 닿음) — 매 단계 I1 ~ I12 · W7-5 · 알림 N1 ~ N4 · 조용한 꼬리에서 I8 · I10`, () => {
    const total = {}; let maxTail = 0; const bad = [];
    for (let seed = SEED_RANGE[0]; seed <= SEED_RANGE[1] && bad.length < 3; seed += 1) {
      const w = new World(seed);
      w.dispatch({ type: 'open' });
      w.play(160);
      const t = w.fails.length ? null : w.tail();
      if (t != null) maxTail = Math.max(maxTail, t);
      for (const [k, v] of Object.entries(w.stats)) total[k] = (total[k] || 0) + v;
      if (w.fails.length) bad.push(`시드 ${seed}: ${w.fails.join(' / ')}`);
    }
    expect(bad, bad.join('\n')).toEqual([]);
    // 생성기가 공간을 실제로 밟았나(어느 갈래도 0 이 아니게) — 수는 보고용
    // (반증 11회차: /run 응답은 끝을 정하지 않는다 — endByRun 을 빼고, 지켜보는 중의 다른 회차 /run 응답(runKeep) · 맞게 사라진 시작 알림(n1Gone) · 오류 상자 중 쓰기 성공(errWrite)을 더함)
    for (const k of ['ends', 'endBySvc', 'endByBase', 'replace', 'retarget', 'seedSvc', 'seedBase', 'watch202', 'watchBusy', 'watchBusyNull', 'starting', 'unknown', 'runBand', 'denied', 'race', 'hang', 'err', 'autoBase',
      'latePost', 'endedAlready', 'freshRead', 'hintBand', 'noticePending', 'noticeBound', 'checkTick', 'recover', 'recoverBySvc', 'errReload', 'errWrite', 'expired401', 'runKeep', 'n1Gone']) {
      expect(total[k], k).toBeGreaterThan(0);
    }
    expect(maxTail).toBeLessThanOrEqual(TAIL_LIMIT_MS);
    // eslint-disable-next-line no-console
    console.log(`[osSecurityWatch 속성] ${SEEDS_LABEL} · 사건 ${total.events} · ${JSON.stringify(total)} · 꼬리 최장 ${maxTail}ms`);
  }, PROP_MS);
  it(`${SEEDS_LABEL} × 2(기본 · 확인 시계 쪽 세상) — 살아 있는 꼬리: 서버가 회차를 계속 돌면 화면이 그 회차를 안 이상 2분 안에 띠가 그 회차(I12 · I13 · 반증 10회차 살아남 검사)`, () => {
    const tally = { skip: 0, err: 0, ok: 0, unknown: 0 }; const bad = [];
    for (const bias of [false, true]) {
      for (let seed = SEED_RANGE[0]; seed <= SEED_RANGE[1] && bad.length < 3; seed += 1) {
        const w = new World(seed, { bias });
        w.dispatch({ type: 'open' });
        w.play(120);
        const r = w.fails.length ? 'skip' : w.liveTail();
        tally[r] += 1;
        if (w.fails.length) bad.push(`${bias ? '확인 쪽 ' : ''}시드 ${seed}: ${w.fails.join(' / ')}`);
      }
    }
    // eslint-disable-next-line no-console
    console.log(`[osSecurityWatch 살아 있는 꼬리] ${SEEDS_LABEL} · ${JSON.stringify(tally)}`);
    expect(bad, bad.join('\n')).toEqual([]);
    expect(tally.ok).toBeGreaterThan((SEED_RANGE[1] - SEED_RANGE[0] + 1) / 3);
  }, PROP_MS);
  it(`${SEEDS_LABEL} × 160단계 — 확인 시계(I13 · W9-2)를 자주 밟는 세상(도는 중에도 누름 · 늦은 /run 응답 · 잦은 실패)에서도 같은 불변식`, () => {
    const total = {}; const bad = [];
    for (let seed = SEED_RANGE[0]; seed <= SEED_RANGE[1] && bad.length < 3; seed += 1) {
      const w = new World(seed, { bias: true });
      w.dispatch({ type: 'open' });
      w.play(160);
      if (!w.fails.length) w.tail();
      for (const [k, v] of Object.entries(w.stats)) total[k] = (total[k] || 0) + v;
      if (w.fails.length) bad.push(`시드 ${seed}: ${w.fails.join(' / ')}`);
    }
    // eslint-disable-next-line no-console
    console.log(`[osSecurityWatch 속성 · 확인 시계 쪽] ${SEEDS_LABEL} · 사건 ${total.events} · ${JSON.stringify(total)}`);
    expect(bad, bad.join('\n')).toEqual([]);
    // 확인 시계가 실제로 돌고(시도) · 상한까지 다 쓴 경우도 밟는다 · 새로 읽기 · 회복 · 끝 뒤 늦은 /run 응답
    // checkSlow — 짧은 확인 세 번 뒤 36초 이어 읽기를 실제로 밟는다(L-2)
    for (const k of ['checkTick', 'checkSlow', 'freshRead', 'recover', 'recoverBySvc', 'endedAlready', 'noticePending']) expect(total[k], k).toBeGreaterThan(0);
  }, PROP_MS);
  // 반증 12회차 W12-5: I12 예외 길(i12Check — 확인 중이라 띠 없음을 허용 · 11회차 W11-5 다)은 기본 시드 1 ~ 13,000 의 두 세상에서 0 번이었다. 넓은 시드에서 찾은
  // 그 길을 밟는 시드(기본 세상 37835 — 이름 없는 응답 0% 세상도 같은 시드)를 따로 돌려 실제로 밟았고 위반이 없는지 단언한다. 세상을 바꿔 이 시드가 더 밟지 않으면
  // 이 시험이 먼저 깨진다 — 그때는 넓은 시드(OSSEC_WATCH_SEEDS)에서 다시 찾아 바꾼다. 그 길의 뜻은 (a) 'W12-5 · I12 예외 길' 사건열이 고정한다
  it('W12-5 — I12 예외 길을 밟는 시드(기본 세상 37835)에서 그 길을 실제로 밟고 위반이 없다', () => {
    for (const opt of [{}, { anon: 0 }]) {
      const w = new World(37835, opt);
      w.dispatch({ type: 'open' });
      w.play(160);
      if (!w.fails.length) w.tail();
      expect(w.fails, JSON.stringify(opt)).toEqual([]);
      expect(w.stats.i12Check, JSON.stringify(opt)).toBeGreaterThan(0);
    }
  });
  // 반증 12회차 W12-1(사용자 결정 4 · 계약 C8) — 선택의 수명을 상태 기계로 옮기며 더한 세상. 위 세 세상의 사건열은 그대로다(선택 · 응답 잃음을 따로 뽑는 난수로)
  it(`${SEEDS_LABEL} × 160단계 — 정지 대상 선택 세상(사람이 고르고 풂 · 대상 하나 다시 점검 · 지금 점검 응답을 잃음 · 서버에 닿지 않음 · 앞단 502 · 표지 · 기다림 시한)에서 P1 ~ P4 와 위 불변식`, () => {
    const total = {}; const bad = [];
    for (let seed = SEED_RANGE[0]; seed <= SEED_RANGE[1] && bad.length < 3; seed += 1) {
      const w = new World(seed, { pick: true });
      w.dispatch({ type: 'open' });
      w.play(160);
      if (!w.fails.length) w.tail();
      for (const [k, v] of Object.entries(w.stats)) total[k] = (total[k] || 0) + v;
      if (w.fails.length) bad.push(`시드 ${seed}: ${w.fails.join(' / ')}`);
    }
    // eslint-disable-next-line no-console
    console.log(`[osSecurityWatch 속성 · 정지 대상 선택] ${SEEDS_LABEL} · 사건 ${total.events} · ${JSON.stringify(total)}`);
    expect(bad, bad.join('\n')).toEqual([]);
    // 202 로 풂 · 응답 본문(running · last)으로 풂 — 응답을 잃은 길 · 시작하지 않았다는 응답 · 선택 없는 다른 회차를 보며 기다림 · 결과 모름 뒤 진행 조회를 실제로 밟는다
    // 시한으로 내림(pickLapse) · 시한의 마지막 읽기(pickFinalRead) · 남의 · 앞 POST 의 회차를 보며 풀지 않음(pickForeign)도 밟는다
    for (const k of ['pickToggle', 'pickRetryPost', 'pickLost', 'pickNever', 'pickRelease202', 'pickReleaseReply', 'pickReleaseLast', 'pickKeepRefused', 'pickKeepOther', 'unknownRead',
      'pickFinalRead', 'pickLapse', 'pickLapseUnseen', 'pickLapseUnread', 'pickForeign', 'pickReleaseList',
      // 반증 13회차 — 늦은 증거로 풂(시한으로 내린 뒤 · 다시 누른 POST(선택을 싣지 않음 — 메인 결정 ②) 뒤) · 내린 글 바로잡음 · 시한 전에 보낸 응답 뒤의 곧바른 읽기 ·
      // 모름 알림 확인(선택 POST · 선택 없는 POST — 메인 결정 ①)
      // (pickDueTick — 시한 전에 보낸 응답 뒤 곧바른 마지막 읽기 — 는 응답 지연이 시한을 걸쳐야 해 드물다: 뜻은 (c) 'W13-2' 사건열이 고정하고 여기서는 셈만 보인다 ·
      //  pickReleaseOlder · pickBusyForget(앞 선택 POST 의 표지가 둘 이상 기억된 길)은 메인 결정 ② 뒤로 생기지 않는다 — 기억은 하나 · P5 검사가 매 단계 본다)
      'pickReleaseLapsed', 'pickUpgrade', 'pickDue', 'lateEpisode', 'reclick', 'unkSeen', 'unkSeenReleased', 'pickHeld', 'pickReleaseHeld', 'unkSeenPlain',
      // 반증 14회차 W14-1 · P6 — 하루 넘게 둔 화면(dayJump) · 그 뒤 다시 그림(dayRedraw) · 선택을 내림(pickAged) · 하루 넘은 기억으로 누름(pickAgedPress) — 그린 때가 하루 전인
      // 채로(pickAgedStale — 그린 글은 '싣지 않습니다' · 재현 A1) · 다시 그린 뒤(pickAgedDrawn — 내린 글) · 내린 것을 그린 칸을 다시 고름(pickAgedRepick)
      'dayJump', 'dayRedraw', 'pickAged', 'pickAgedPress', 'pickAgedDrawn', 'pickAgedStale', 'pickAgedRepick',
      // 반증 16회차 W16-1 — 내린 뒤 그 표지의 회차(선택을 실음)를 봄(agedCarried) · 풀지 않은 확인이 '실은 회차'(unkSeenCarried — 하루 뒤 · 사람이 바꾼 뒤).
      // (agedNotCarried — 내린 표지의 회차가 선택을 싣지 않았다고 함 — 는 가짜 서버가 선택 POST 의 회차를 늘 실음으로 둬 생기지 않는다: 뜻은 (c) 'W16-1' 사건열이 고정)
      'agedCarried', 'unkSeenCarried']) expect(total[k], k).toBeGreaterThan(0);
  }, PROP_MS);
});
