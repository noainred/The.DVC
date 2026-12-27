/**
 * pwrotate/sanitize.js — 실행 결과의 **정제**(순수). 법인 엣지가 보낸 결과는 이 함수를 지난 것만 쓴다(중앙 직접 실행도 같은 길을 탄다).
 *
 *  · 아는 필드만 · 객체만 · 상한. 상태 · 사유는 목록에 있는 값만(모르는 값은 버리지 않고 '결과 모름' 쪽으로 — 정상으로 넘겨짚지 않는다).
 *  · **보낸 대상의 결과만** 받는다(요청에 없던 key 는 버린다 — 엣지가 남의 서버 상태를 바꾸지 못한다).
 *  · 계정 이름은 형식 검사 · 지문은 정해진 글자만. 값(비밀번호)이 들어올 자리는 없다 — 모르는 필드는 통째로 버린다.
 */
import { STATES, REASONS, LOGIN, ESCALATIONS, SURVEY_CLASS } from './classify.js';
import { deviceTagOf } from '../bmusage/commonTag.js';
import { capStr } from '../util/capStr.js';

const ACCT = /^(su:)?[A-Za-z0-9._@-]{1,40}$/;
const FP = /^[A-Za-z0-9_-]{8,64}$/;   // ledger.fingerprint 의 모양(base64url 22자)
/** 형식 검사는 **글자일 때만**(v3.93 점검 ④-4: `RegExp.test(['root'])` 는 배열을 글자로 바꿔 통과시킨다 — 배열이 그대로 원장 반영까지 가 예외를 냈다). */
const isAcct = (v) => typeof v === 'string' && ACCT.test(v);
const isFp = (v) => typeof v === 'string' && FP.test(v);
const str = (v, re, d = '') => (typeof v === 'string' && re.test(v) ? v : d);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const reasonOf = (v) => (typeof v === 'string' && Object.prototype.hasOwnProperty.call(REASONS, v) ? v : (v ? 'internal' : ''));
const bool3 = (v) => (v === true ? true : v === false ? false : null);
/** 비밀번호를 넣지 않은 까닭(77회차 — device = 장비가 다른 태그를 답했다 · split · edge-unread = 장비가 말하지 않아 기록으로 판정했다: `engine.js askDevice`) — 문구는 중앙이 붙인다. */
export const RESULT_SKIPS = Object.freeze(['device', 'split', 'edge-unread', 'silent']);
const ACCT_STATE = ['changed', 'check', 'verify-pending', 'reverted', 'failed', 'pending'];
const LOCAL = ['local', 'directory', 'missing', 'unknown'];

function cleanSurvey(sv) {
  if (!sv || typeof sv !== 'object' || Array.isArray(sv)) return null;
  const isLocal = {}; const uses = {};
  if (sv.isLocal && typeof sv.isLocal === 'object') for (const [k, v] of Object.entries(sv.isLocal).slice(0, 16)) if (isAcct(k)) isLocal[k] = oneOf(v, LOCAL, 'unknown');
  if (sv.uses && typeof sv.uses === 'object') for (const [k, v] of Object.entries(sv.uses).slice(0, 16)) if (isAcct(k) && v && typeof v === 'object') uses[k] = { services: Number.isInteger(v.services) && v.services >= 0 && v.services < 10000 ? v.services : null, cron: bool3(v.cron) };
  return {
    login: oneOf(sv.login, [...LOGIN, 'unknown'], 'unknown'), family: oneOf(sv.family, ['linux', 'windows', 'device'], null),
    account: str(sv.account, ACCT), fp: str(sv.fp, FP), rootFp: str(sv.rootFp, FP),
    escalation: oneOf(sv.escalation, ESCALATIONS, null), cls: oneOf(sv.cls, SURVEY_CLASS, 'unknown'),
    isAdmin: bool3(sv.isAdmin), isDc: bool3(sv.isDc), builtinAdmin: str(sv.builtinAdmin, ACCT), domain: bool3(sv.domain),   // v3.116 점검 C7: 엔진이 내는 값은 '도메인 가입 여부'(boolean|null)다 — 글자로만 받아 항상 버려졌다
    isLocal, uses,
    accounts: Array.isArray(sv.accounts) ? sv.accounts.filter(isAcct).slice(0, 8) : [],
    skippedAccounts: Array.isArray(sv.skippedAccounts) ? sv.skippedAccounts.filter((a) => a && isAcct(a.account)).slice(0, 8).map((a) => ({ account: a.account, why: reasonOf(a.why) })) : [],
  };
}

/**
 * @param {'precheck'|'change'|'verify'} mode
 * @param {unknown} results 실행 결과 배열
 * @param {string[]} keys 보낸 대상의 key
 * @returns {Map<string, object>} key → 정제된 결과(보낸 것 가운데 결과가 온 것만)
 */
export function sanitizeResults(mode, results, keys) {
  const want = new Set(keys);
  const out = new Map();
  if (!Array.isArray(results)) return out;
  for (const r of results.slice(0, 64)) {
    if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !want.has(r.key) || out.has(r.key)) continue;
    const tag = typeof r.dev === 'string' ? deviceTagOf(capStr(r.dev, 64)) : ''; const dev = tag ? { dev: tag } : r.mute === true ? { mute: true } : {};   // 장비가 답한 서비스 태그 · 물었는데 말하지 않았다
    if (RESULT_SKIPS.includes(r.skip)) { out.set(r.key, { key: r.key, skip: r.skip, ...dev }); continue; }   // 비밀번호를 넣지 않았다 — 결과가 아니다
    const attempts = Array.isArray(r.attempts) ? r.attempts.filter((a) => a && isAcct(a.account) && isFp(a.fp) && (a.result === 'ok' || a.result === 'reject')).slice(0, 16).map((a) => ({ account: a.account, fp: a.fp, result: a.result })) : [];
    const ms = Number.isFinite(r.ms) && r.ms >= 0 ? Math.min(3_600_000, Math.round(r.ms)) : null;
    if (mode === 'verify') {
      const accounts = Array.isArray(r.accounts) ? r.accounts.filter((a) => a && isAcct(a.account)).slice(0, 8).map((a) => ({ account: a.account, login: oneOf(a.login, LOGIN, 'error'), state: oneOf(a.state, ['changed', 'check', 'verify-pending'], 'verify-pending') })) : [];
      // 경유 열기의 인증 결과(v3.118 2차 S4 — 시도 기록용): 계정 이름 형식 · 맞음/거부만. 그 밖(닿지 못함 등)은 시도가 아니다 — 싣지 않는다
      const via = r.via && typeof r.via === 'object' && !Array.isArray(r.via) && isAcct(r.via.account) && (r.via.login === 'ok' || r.via.login === 'reject') ? { account: r.via.account, login: r.via.login } : null;
      out.set(r.key, { key: r.key, state: oneOf(r.state, ['changed', 'check', 'verify-pending'], 'verify-pending'), accounts, ...(via ? { via } : {}), ms, ...dev });
      continue;
    }
    const allowed = mode === 'precheck' ? ['pending', 'excluded', 'mismatch', 'unreachable'] : STATES.filter((s) => s !== 'running' && s !== 'skipped' && s !== 'pending');
    // 모르는 상태: 점검이면 '닿지 못함'(미변경이 분명), 변경이면 '변경 보냄 · 결과 모름'(바뀌었을 수 있다고 본다)
    const state = oneOf(r.state, allowed, mode === 'precheck' ? 'unreachable' : 'sent');
    const accounts = Array.isArray(r.accounts) ? r.accounts.filter((a) => a && isAcct(a.account)).slice(0, 8).map((a) => ({ account: a.account, state: oneOf(a.state, ACCT_STATE, 'check'), reason: reasonOf(a.reason), oldFp: str(a.oldFp, FP) || null })) : [];
    out.set(r.key, {
      key: r.key, state, reason: reasonOf(r.reason), attempts, ms, survey: cleanSurvey(r.survey), accounts,
      sentAccounts: Array.isArray(r.sentAccounts) ? r.sentAccounts.filter(isAcct).slice(0, 8) : [], ...(r.aside === true ? { aside: true } : {}), ...dev,
    });
  }
  return out;
}

/* ── 엣지 등록부 갱신 요약(v3.94) ───────────────────────────────────────── */

/** 엣지가 자기 등록부의 저장 계정을 갱신한 결과의 사유 코드(중앙 · 엣지 공용 — credsync.js 가 같은 목록을 쓴다). 문구는 중앙이 붙인다(엣지 문구를 싣지 않는다). */
export const CREDSYNC_REASONS = Object.freeze({
  'not-found': '엣지 등록부에 그 서버가 없음',
  ambiguous: '엣지 등록부에 같은 주소의 서버가 여럿',
  'other-account': '저장된 계정 이름이 다름',
  'shared-cred': '공통 계정으로 접속하는 서버',
  'ssh-key': 'SSH 키로 접속하는 서버',
  inherit: '계층 지정 계정을 물려받는 서버',
  'addr-only': '주소만 등록한 서버',
  'no-password': '저장 비밀번호가 없는 서버',
  'no-value': '새 값을 갖고 있지 않음',
  'registry-unreadable': '등록부를 읽지 못함',
  'write-failed': '등록부에 쓰지 못함',
  disabled: '저장 계정 자동 갱신이 꺼져 있음',
  internal: '내부 오류',
});
const CS_MAX = 100_000;
const count = (v) => (Number.isInteger(v) && v >= 0 ? Math.min(v, CS_MAX) : 0);

/**
 * 엣지가 보낸 갱신 요약의 정제(순수) — 객체만 · 아는 칸만 · 수는 정수(상한) · 사유는 아는 코드만(모르는 코드는 internal 로 모은다). 값 · 지문 · 서버 이름 · 문구가 들어올 자리가 없다.
 * @returns {{updated:number, skipped:number, failed:number, reasons:Record<string, number>}|null} 요약이 없거나 모양이 아니면 null
 */
export function sanitizeEdgeCredSync(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const reasons = {};
  if (v.reasons && typeof v.reasons === 'object' && !Array.isArray(v.reasons)) {
    for (const [k, n] of Object.entries(v.reasons).slice(0, 32)) {
      const code = typeof k === 'string' && Object.prototype.hasOwnProperty.call(CREDSYNC_REASONS, k) ? k : 'internal';
      const c = count(n);
      if (c) reasons[code] = Math.min(CS_MAX, (reasons[code] || 0) + c);
    }
  }
  return { updated: count(v.updated), skipped: count(v.skipped), failed: count(v.failed), reasons };
}

/** 정제된 요약 → 회차 메모 한 줄(고정 문구 · 값 없음). 요약이 없으면 ''. */
export function credSyncNote(cs) {
  if (!cs) return '';
  const why = Object.entries(cs.reasons || {}).map(([k, n]) => `${CREDSYNC_REASONS[k] || k} ${n}`).join(' · ');
  return `엣지 등록부 저장 계정 — 갱신 ${cs.updated} · 건너뜀 ${cs.skipped} · 실패 ${cs.failed}${why ? `(${why})` : ''}`;
}
