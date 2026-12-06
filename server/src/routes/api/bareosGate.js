/**
 * bareosGate.js — Bareos 라우트의 '설정 파일을 못 읽음' 관문(보안 잔여 11-27 화면 반증 5회차 — 구조 재설계).
 *
 * 왜: Bareos 설정(bareos.json)을 못 읽으면(읽기 오류 · 손상) loadSettings 는 빈 설정을 준다 — 그 위에서 'Director 가 설정에 없습니다 · 묶여 있지 않습니다 ·
 *   찾을 수 없습니다 · 미설정' 을 답하는 자리가 회차마다 새로 나왔다(4회차 N4-1 은 라우트 열 곳을 하나씩 고쳤고, 5회차에 잡 삭제가 Director 를 끄지 않고
 *   원장에서만 지우는 경로(S5-1 — 파괴적) · 그룹 실행 202 뒤 실패 · 정책 수집 400 · Director 수정 404 · 통합 현황 '미설정' 20곳이 또 나왔다).
 *   → 라우트마다 판정을 넣지 않고 **등록하는 쪽에서 막는다**: Bareos 라우트는 모두 이 감싸개로 등록되고, 허용 목록에 없는 라우트는 마지막 처리 함수 바로 앞에
 *   이 관문이 붙는다(권한 · 관리자 전용 같은 앞 미들웨어는 그대로 먼저 돈다 — operator 는 여전히 403). 새 라우트도 저절로 막힌다(기본 거절).
 *
 *  · 판정은 service.settingsUnreadableError 하나(대상 등록 · Director 세션 · 등록 가능 판정과 같은 글자) — 503 code 'settings-unreadable'.
 *  · 데모 계정은 관문을 지나간다: 그 판본은 실제 설정을 보지 않는다(데모 Director 만 · 못 읽으면 가린 판본 — bareosSettingsFor hidden) — 실제 설정의 못 읽음
 *    상태를 데모 계정에 싣지 않는다(5회차 N5-3 · portal-check/field 와 같은 원칙). 데모 계정의 쓰기 · 실제 Director 접속은 원래 경로가 403 으로 막는다.
 *  · 허용 목록 = 설정을 고치는 길과 그 안내(목록 · 설정 화면 · 설정 저장 · Director 추가 — 읽기 오류면 저장 자체가 409 로 거절된다 · 손상이면 저장이 푼다) +
 *    멈추는 동작(그룹 회차 중단 · 재해 복구 회차 멈춤 · 설치 작업 멈춤 — 보내는 일을 줄일 뿐이다) + 설치 화면 조회(번들 · 작업 진행 — 설정과 무관한 값).
 *    넓힐 때는 시험(secResidual1127BareosUnreadable)의 목록과 문서(docs/rules/security-api.md '반증 5회차')를 함께 고친다.
 */
import { settingsUnreadableError } from '../../bareos/service.js';
import { isDemoGuest } from '../../auth/demoGuest.js';

export const BAREOS_UNREADABLE_ALLOW = Object.freeze([
  'GET /tools/bareos-backup',
  'GET /tools/bareos-backup/settings',
  'PUT /tools/bareos-backup/settings',
  'POST /tools/bareos-backup/settings/directors',
  'POST /tools/bareos-backup/groups/:id/cancel',
  'POST /tools/bareos-backup/dr/runs/:id/stop',
  'GET /tools/bareos-backup/settings/install',
  'GET /tools/bareos-backup/settings/install/jobs/:id',
  'POST /tools/bareos-backup/settings/install/jobs/:id/stop',
]);

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);

/**
 * 관문 미들웨어 — 설정을 못 읽었으면 503(데모 계정 제외). settingsUnreadableError 는 안에서 판정 예외를 못 읽음으로 바꾼다(fail-closed) —
 *   그래도 던지면 라우터 오류 처리(500)로 가 처리 함수에 닿지 않는다(여기서 삼키지 않는다 — 삼키는 분기는 닿지 않는 코드였다 · 5회차 변이).
 */
export function bareosSettingsGate(req, res, next) {
  if (isDemoGuest(req.user)) return next();
  const ue = settingsUnreadableError();
  if (!ue) return next();
  return res.status(503).json({ ok: false, code: ue.code, reason: ue.message });
}
// 게이트 태그(requireRole · requirePerm 처럼 — util/asyncRoute.js 가 감싼 함수에 복사한다): 라우터 스택을 읽는 시험 · 아키텍처 점검이 이 관문을 알아본다.
bareosSettingsGate.gate = Object.freeze({ kind: 'bareosSettings' });

/**
 * Bareos 라우트를 등록할 api 감싸개. get · post · put · patch · delete 만 감싼다(그 밖은 원래 api 그대로).
 *   경로는 글자(문자열)만 받는다 — 관문 대상 판정이 등록 글자로 이뤄지므로(배열 · 정규식 경로는 등록 때 던진다).
 * @param {import('express').Router} api
 * @param {{ allow?: readonly string[] }} [o]
 */
export function gatedBareosApi(api, { allow = BAREOS_UNREADABLE_ALLOW } = {}) {
  const allowSet = new Set(allow);
  return new Proxy(api, {
    get(target, prop) {
      if (typeof prop === 'string' && METHODS.has(prop)) {
        return (path, ...handlers) => {
          if (typeof path !== 'string' || !path.startsWith('/tools/bareos-')) throw new Error(`Bareos 라우트 등록: 경로는 '/tools/bareos-' 로 시작하는 글자여야 합니다(${String(path)})`);
          const last = handlers[handlers.length - 1];
          if (typeof last !== 'function') throw new Error(`Bareos 라우트 등록: 마지막 처리 함수가 없습니다(${prop.toUpperCase()} ${path})`);
          if (allowSet.has(`${prop.toUpperCase()} ${path}`)) return target[prop](path, ...handlers);
          return target[prop](path, ...handlers.slice(0, -1), bareosSettingsGate, last);
        };
      }
      const v = Reflect.get(target, prop, target);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
}
