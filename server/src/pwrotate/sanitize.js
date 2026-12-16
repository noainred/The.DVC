/**
 * pwrotate/sanitize.js — 실행 결과의 **정제**(순수). 법인 엣지가 보낸 결과는 이 함수를 지난 것만 쓴다(중앙 직접 실행도 같은 길을 탄다).
 *
 *  · 아는 필드만 · 객체만 · 상한. 상태 · 사유는 목록에 있는 값만(모르는 값은 버리지 않고 '결과 모름' 쪽으로 — 정상으로 넘겨짚지 않는다).
 *  · **보낸 대상의 결과만** 받는다(요청에 없던 key 는 버린다 — 엣지가 남의 서버 상태를 바꾸지 못한다).
 *  · 계정 이름은 형식 검사 · 지문은 정해진 글자만. 값(비밀번호)이 들어올 자리는 없다 — 모르는 필드는 통째로 버린다.
 */
import { STATES, REASONS, LOGIN, ESCALATIONS, SURVEY_CLASS } from './classify.js';

const ACCT = /^(su:)?[A-Za-z0-9._@-]{1,40}$/;
const FP = /^[A-Za-z0-9_-]{8,64}$/;   // ledger.fingerprint 의 모양(base64url 22자)
/** 형식 검사는 **글자일 때만**(v3.93 점검 ④-4: `RegExp.test(['root'])` 는 배열을 글자로 바꿔 통과시킨다 — 배열이 그대로 원장 반영까지 가 예외를 냈다). */
const isAcct = (v) => typeof v === 'string' && ACCT.test(v);
const isFp = (v) => typeof v === 'string' && FP.test(v);
const str = (v, re, d = '') => (typeof v === 'string' && re.test(v) ? v : d);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const reasonOf = (v) => (typeof v === 'string' && Object.prototype.hasOwnProperty.call(REASONS, v) ? v : (v ? 'internal' : ''));
const bool3 = (v) => (v === true ? true : v === false ? false : null);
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
    isAdmin: bool3(sv.isAdmin), isDc: bool3(sv.isDc), builtinAdmin: str(sv.builtinAdmin, ACCT), domain: typeof sv.domain === 'string' ? sv.domain.slice(0, 120).replace(/[^\w.-]/g, '') : null,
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
    const attempts = Array.isArray(r.attempts) ? r.attempts.filter((a) => a && isAcct(a.account) && isFp(a.fp) && (a.result === 'ok' || a.result === 'reject')).slice(0, 16).map((a) => ({ account: a.account, fp: a.fp, result: a.result })) : [];
    const ms = Number.isFinite(r.ms) && r.ms >= 0 ? Math.min(3_600_000, Math.round(r.ms)) : null;
    if (mode === 'verify') {
      const accounts = Array.isArray(r.accounts) ? r.accounts.filter((a) => a && isAcct(a.account)).slice(0, 8).map((a) => ({ account: a.account, login: oneOf(a.login, LOGIN, 'error'), state: oneOf(a.state, ['changed', 'check', 'verify-pending'], 'verify-pending') })) : [];
      out.set(r.key, { key: r.key, state: oneOf(r.state, ['changed', 'check', 'verify-pending'], 'verify-pending'), accounts, ms });
      continue;
    }
    const allowed = mode === 'precheck' ? ['pending', 'excluded', 'mismatch', 'unreachable'] : STATES.filter((s) => s !== 'running' && s !== 'skipped' && s !== 'pending');
    // 모르는 상태: 점검이면 '닿지 못함'(미변경이 분명), 변경이면 '변경 보냄 · 결과 모름'(바뀌었을 수 있다고 본다)
    const state = oneOf(r.state, allowed, mode === 'precheck' ? 'unreachable' : 'sent');
    const accounts = Array.isArray(r.accounts) ? r.accounts.filter((a) => a && isAcct(a.account)).slice(0, 8).map((a) => ({ account: a.account, state: oneOf(a.state, ACCT_STATE, 'check'), reason: reasonOf(a.reason), oldFp: str(a.oldFp, FP) || null })) : [];
    out.set(r.key, {
      key: r.key, state, reason: reasonOf(r.reason), attempts, ms, survey: cleanSurvey(r.survey), accounts,
      sentAccounts: Array.isArray(r.sentAccounts) ? r.sentAccounts.filter(isAcct).slice(0, 8) : [],
    });
  }
  return out;
}
