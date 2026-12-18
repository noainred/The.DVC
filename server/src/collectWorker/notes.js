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
import { workerTlsScope } from './scope.js';

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
/** 작업자가 쓰는 장비 신뢰 하위 시스템 — 1단계는 vCenter 수집뿐이다(2 · 3단계에서 종류가 늘면 여기에 더한다). */
export const WORKER_TLS_SUBSYSTEMS = Object.freeze(['vcenter']);
/** 감사 알림의 줄 예산(작업자마다 · 창마다) — 정상은 인증서 교체 · 거부 때의 몇 줄이다. 넘으면 버리고 센다(감사 로그는 2만 줄에서 줄여 쓴다 — 작업자 하나가 밀어내지 못하게). */
export const AUDIT_WINDOW_MS = 60_000;
export const AUDIT_MAX_LINES = 60;
const _auditBudget = new Map();   // worker → { at, n }
let _auditDropped = 0;
let _scopeRejected = 0;
/**
 * 접속처 하나에서 창마다 받아 주는 **서로 다른 새 지문** 수 · 판정 수. 판정은 새 지문마다 포탈의 장비 신뢰 저장소에 대기 항목을 쓰고(동기 파일 저장) 감사 줄 · 경고를 남긴다 —
 * 작업자가 맡은 접속처에 지문만 바꿔 가며 물으면(재점검 보안 축 — 재현: 4,998건에 포탈 15.3초 멈춤 · 감사 로그의 진짜 줄이 밀려남 · 승인 화면의 대기 지문이 작업자가 고른 값으로)
 * 감사 알림의 줄 예산을 돌아간다. 정상은 접속처마다 지문 1개(인증서 교체 때 2개) · 연결 수만큼의 판정이다. 넘으면 판정하지 않고 거절한다(작업자는 닫힌 쪽).
 */
export const FP_WINDOW_MS = 10 * 60_000;
// 10 — 장비 신뢰 저장소가 접속처마다 허용하는 신뢰 지문 수(peerTrust TRUSTED_MAX 8 — 인증서가 서로 다른 서버 여럿이 한 주소 뒤에 있는 접속처)보다 작으면 **승인된 지문**도 4번째부터
//   거절돼 작업자 방식에서만 간헐 실패한다(재확인 보안 N6). 시험이 FP_MAX_DISTINCT ≥ TRUSTED_MAX 를 고정한다.
export const FP_MAX_DISTINCT = 10;
export const JUDGE_WINDOW_MS = 60_000;
export const JUDGE_MAX = 240;
const _fp = new Map();      // `${host}:${port}` → { at, set:Set<fp>, jAt, jN }
let _fpRejected = 0;
let deps = { scope: workerTlsScope, judge: answerWorkerTlsJudge, audit: logAuditMany, now: () => Date.now() };
/** 시험용 — 담당 범위 · 판정 · 감사 기록 · 시계를 바꾼다. null 이면 원래대로. */
export function _setWorkerNotesDepsForTest(over = null) {
  deps = over ? { ...deps, ...over } : { scope: workerTlsScope, judge: answerWorkerTlsJudge, audit: logAuditMany, now: () => Date.now() };
  _auditBudget.clear(); _fp.clear();
}

const ASKS = {
  /**
   * 인증서 판정은 **그 작업자가 맡은 접속처만** 묻게 한다(점검 S-M3): 묶지 않으면 작업자(장비 응답을 해석하는 프로세스 — 신뢰 경계)가 임의의 주소 · 하위 시스템 이름으로
   * 물어 포탈의 장비 신뢰 저장소에 관찰 · 승인 대기 항목을 만들고(다른 장비의 자리를 선점 · 상한에서 진짜 항목을 밀어냄) 하위 시스템을 수천 개 등록할 수 있었다.
   * 범위 밖이면 거절한다(작업자는 닫힌 쪽 — 연결을 끊는다).
   */
  'tls-judge': (payload, ctx) => {
    const bad = (why) => { _scopeRejected += 1; return Object.assign(new Error(`tls-judge: ${why}`), { code: 'BAD_WORKER_ASK' }); };
    const o = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
    if (!o) throw bad('본문 없음');
    if (!WORKER_TLS_SUBSYSTEMS.includes(o.subsystem)) throw bad('이 작업자가 쓰지 않는 하위 시스템');
    const host = typeof o.host === 'string' ? o.host.trim().toLowerCase() : '';
    const port = typeof o.port === 'number' ? o.port : NaN;   // 수만(글자 '443' 을 수로 읽어 주지 않는다 — 통로는 형을 그대로 나른다)
    // 주소는 호스트 이름 · IP 글자만(줄바꿈 · 공백 · 제어 문자가 감사 줄 · 화면에 실리지 않게) — 그리고 맡은 접속처여야 한다.
    if (!host || host.length > 255 || !/^[a-z0-9._:-]+$/.test(host) || !Number.isInteger(port)) throw bad('주소');
    const scope = deps.scope(String(ctx?.worker ?? ''));
    if (!scope.some((t) => t.host === host && t.port === port)) throw bad('이 작업자가 맡지 않은 접속처');
    // 접속처마다의 상한(위 FP_MAX_DISTINCT · JUDGE_MAX) — 넘으면 판정 · 기록 없이 거절한다.
    const now = deps.now(); const key = `${host}:${port}`;
    let e = _fp.get(key);
    if (!e) { e = { at: now, set: new Set(), jAt: now, jN: 0 }; _fp.set(key, e); if (_fp.size > 2_000) _fp.delete(_fp.keys().next().value); }
    if (now - e.at >= FP_WINDOW_MS || now < e.at) { e.at = now; e.set.clear(); }
    if (now - e.jAt >= JUDGE_WINDOW_MS || now < e.jAt) { e.jAt = now; e.jN = 0; }
    e.jN += 1;
    if (e.jN > JUDGE_MAX) { _fpRejected += 1; throw bad('이 접속처의 판정 요청이 너무 많습니다'); }
    // 재개(resumed) 꼴이면 판정이 쓰는 지문은 `cached.fingerprint` 다 — 그것도 같은 집합에 센다(재확인 보안 N2: 재개 꼴로 물으면 이 상한을 돌아 새 지문 230개가 219건 판정됐다).
    const f = o.facts && typeof o.facts === 'object' ? o.facts : null;
    const rawFp = f ? (f.resumed === true ? f.cached?.fingerprint : f.fingerprint) : null;
    const fp = typeof rawFp === 'string' ? rawFp.replace(/[^0-9a-f]/gi, '').toLowerCase().slice(0, 128) : '';
    if (fp && !e.set.has(fp)) {
      if (e.set.size >= FP_MAX_DISTINCT) { _fpRejected += 1; throw bad('이 접속처에서 본 지문이 너무 자주 바뀝니다'); }
      e.set.add(fp);
    }
    return deps.judge({ ...o, host, port });
  },
};
const NOTES = {
  audit: (payload, ctx) => {
    const list = (Array.isArray(payload) ? payload : []).slice(0, 200).filter((o) => o && typeof o === 'object' && str(o.action, 200));
    if (!list.length) return;
    const who = str(String(ctx?.worker ?? ''), 32) || '?';
    const now = deps.now();
    let b = _auditBudget.get(who);
    if (!b || now - b.at >= AUDIT_WINDOW_MS || now < b.at) { b = { at: now, n: 0 }; _auditBudget.set(who, b); }
    const room = Math.max(0, AUDIT_MAX_LINES - b.n);
    if (list.length > room) _auditDropped += list.length - room;
    const take = list.slice(0, room);
    b.n += take.length;
    if (!take.length) return;
    // 점검 S-M2: ① 누가 했는지는 작업자가 정하지 못한다 — 작업자 안의 줄은 사람의 조작이 아니라 수집 중에 생긴 것이므로 user 는 늘 'system'
    //   (작업자가 준 이름을 그대로 받으면 관리자 계정 이름으로 감사 줄을 만들 수 있었다). ② '수집 작업자 <이름>' 표지는 세부의 **앞**에 둔다 — 뒤에 붙이면
    //   감사 로그의 세부 길이 상한에서 잘려 포탈이 직접 남긴 줄과 구분되지 않았다.
    //   ③ 동작 이름(action)에도 표지를 붙인다 — 작업자가 '사용자 추가' 같은 이름을 골라도 포탈이 남긴 그 동작의 줄로 읽히지 않게. 줄바꿈 · 제어 문자는 뺀다.
    // eslint-disable-next-line no-control-regex
    const flat = (v, max) => str(v, max).replace(/[\x00-\x1f\x7f]/g, ' ');
    deps.audit(take.map((o) => ({ user: 'system', action: `수집 작업자: ${flat(o.action, 180)}`, target: flat(o.target, 1_100), detail: `[수집 작업자 ${who}] ${flat(o.detail, 900)}` })));
  },
  'tls-count': (payload) => { if (WORKER_TLS_SUBSYSTEMS.includes(payload?.subsystem)) noteWorkerTlsCount(payload); },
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
export const workerNoteKinds = () => ({ asks: Object.keys(ASKS), notes: Object.keys(NOTES), unknown: _unknown, auditDropped: _auditDropped, scopeRejected: _scopeRejected, fpRejected: _fpRejected });
