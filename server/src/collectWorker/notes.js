/**
 * collectWorker/notes.js — 수집 작업자의 물음 · 알림을 처리하는 **포탈 쪽 등록부**(감독이 처음 올 때 싣는다 — supervisor.js REAL_DEPS).
 *
 * 작업자는 수집만 한다. 포탈의 상태가 있어야 하는 판정과, 포탈이 남겨야 하는 기록은 여기로 온다 — 그리고 **포탈 안 수집이 쓰는 것과 같은 함수**로 처리한다
 * (판정 코어는 하나 · 기록은 같은 자리). 새 kind 를 더할 때: ① 작업자가 보낸 것을 정제한다(아는 칸만 · 글자 상한 — 작업자도 신뢰 경계다:
 * 장비 응답을 해석하는 프로세스다) ② 모르는 kind 는 물음이면 거절(작업자는 닫힌 쪽으로), 알림이면 버리고 센다 ③ 비밀을 싣지 않는다.
 *
 *  물음(ask — 답을 돌려준다)
 *   · 'tls-judge'  장비 인증서 판정(security/tlsTrust.js answerWorkerTlsJudge → judgeTlsFacts — 승인 지문 대조 · 관찰/승인 대기 기록 · 거부 집계 · 감사 로그).
 *  알림(note — 답 없음)
 *   · 'audit'      작업자 안에서 생긴 감사 줄(audit.js logAudit 가 통로로 돌린 것) → logAuditMany.
 *   · 'tls-count'  판정 없이 지나간 연결(예외 모드 · 평문)의 집계 → 화면의 같은 칸.
 */
import { answerWorkerTlsJudge, noteWorkerTlsCount } from '../security/tlsTrust.js';
import { logAuditMany } from '../audit.js';

const ASKS = {
  'tls-judge': (payload) => answerWorkerTlsJudge(payload),
};
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const NOTES = {
  audit: (payload, ctx) => {
    const list = (Array.isArray(payload) ? payload : []).slice(0, 200).filter((o) => o && typeof o === 'object' && str(o.action, 200));
    if (!list.length) return;
    // 누가 남겼는지 밝힌다 — 작업자가 준 user 는 글자만 받고, 세부에 작업자 이름을 붙인다(포탈이 직접 남긴 줄과 구분).
    logAuditMany(list.map((o) => ({ user: str(o.user, 64) || 'system', action: str(o.action, 200), target: str(o.target, 1_100), detail: `${str(o.detail, 1_000)}${ctx?.worker ? ` · 수집 작업자 ${str(ctx.worker, 32)}` : ''}` })));
  },
  'tls-count': (payload) => { noteWorkerTlsCount(payload); },
};

let _unknown = 0;
/** 물음에 답한다. 모르는 kind · 모양이 틀린 본문은 던진다(감독이 거절로 답한다 — 작업자는 닫힌 쪽으로 다룬다). */
export function answerWorkerAsk(kind, payload, ctx = {}) {
  const fn = Object.hasOwn(ASKS, kind) ? ASKS[kind] : null;
  if (!fn) throw Object.assign(new Error(`모르는 물음입니다: ${String(kind).slice(0, 32)}`), { code: 'UNKNOWN_WORKER_ASK' });
  return fn(payload, ctx);
}
/** 알림을 처리한다. 모르는 kind 는 버리고 센다(던지지 않는다 — 알림 하나가 다음 알림을 막지 않게). */
export function handleWorkerNote(kind, payload, ctx = {}) {
  const fn = Object.hasOwn(NOTES, kind) ? NOTES[kind] : null;
  if (!fn) { _unknown += 1; return false; }
  fn(payload, ctx);
  return true;
}
export const workerNoteKinds = () => ({ asks: Object.keys(ASKS), notes: Object.keys(NOTES), unknown: _unknown });
