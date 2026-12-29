/**
 * pwrotate/sanitize.js — 실행 결과의 **정제**(순수). 법인 엣지가 보낸 결과는 이 함수를 지난 것만 쓴다(중앙 직접 실행도 같은 길을 탄다).
 *
 *  · 아는 필드만 · 객체만 · 상한. 상태 · 사유는 목록에 있는 값만(모르는 값은 버리지 않고 '결과 모름' 쪽으로 — 정상으로 넘겨짚지 않는다).
 *  · **보낸 대상의 결과만** 받는다(요청에 없던 key 는 버린다 — 엣지가 남의 서버 상태를 바꾸지 못한다).
 *  · 계정 이름은 형식 검사 · 지문은 정해진 글자만. 값(비밀번호)이 들어올 자리는 없다 — 모르는 필드는 통째로 버린다.
 */
import { STATES, REASONS, LOGIN, ESCALATIONS, SURVEY_CLASS, WRONG_SERVER } from './classify.js';
import { cleanHeld } from './acctHold.js';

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
const VIA_LOGIN = ['ok', 'reject', 'no-password', 'more-auth', 'pw-unasked'];   // 경유 열기의 판정 가운데 부르는 쪽이 쓰는 것(engine verifyTarget 의 viaOut — SHUT 포함)
/** 넣은 값의 답 — 맞음 · 거부 · 답은 왔으나 가리지 못함 · 알려 준 것이 없음(engine.js 의 비용 표). 뒤의 둘은 시도 기록이 아니라 보류(holds.js)로 간다. */
const ATTEMPT = ['ok', 'reject', 'unclear', 'lost'];
const ATTEMPT_BY = ['sudo', 'told', 'more'];   // 그 줄의 까닭(engine.js 의 비용 표) — 다음에 넣을 차례가 달라진다
/** 한 대가 낼 수 있는 시도 줄의 상한 — 줄 하나가 서버의 실패 하나라, 같은 줄이 여러 번이어도 버리지 않는다. 지금 엔진의 최대는 60줄 안쪽이다(로그인 6 · sudo 5 · su 4 · 바꾸는 계정 8개마다 승격과 확인 4 · 되돌리기 3). */
const ATTEMPTS_MAX = 128;
const cleanAttempts = (v) => (Array.isArray(v) ? v.filter((a) => a && isAcct(a.account) && isFp(a.fp) && ATTEMPT.includes(a.result)).slice(0, ATTEMPTS_MAX).map((a) => ({ account: a.account, fp: a.fp, result: a.result, ...(ATTEMPT_BY.includes(a.by) ? { by: a.by } : {}) })) : []);

function cleanSurvey(sv) {
  if (!sv || typeof sv !== 'object' || Array.isArray(sv)) return null;
  const isLocal = {}; const uses = {};
  if (sv.isLocal && typeof sv.isLocal === 'object') for (const [k, v] of Object.entries(sv.isLocal).slice(0, 16)) if (isAcct(k)) isLocal[k] = oneOf(v, LOCAL, 'unknown');
  if (sv.uses && typeof sv.uses === 'object') for (const [k, v] of Object.entries(sv.uses).slice(0, 16)) if (isAcct(k) && v && typeof v === 'object') uses[k] = { services: Number.isInteger(v.services) && v.services >= 0 && v.services < 10000 ? v.services : null, cron: bool3(v.cron) };
  return {
    login: oneOf(sv.login, [...LOGIN, 'unknown'], 'unknown'), family: oneOf(sv.family, ['linux', 'windows', 'device'], null),
    account: str(sv.account, ACCT), fp: str(sv.fp, FP), rootFp: str(sv.rootFp, FP),
    escalation: oneOf(sv.escalation, ESCALATIONS, null), cls: oneOf(sv.cls, SURVEY_CLASS, 'unknown'),
    escSure: sv.escSure === true,   // v3.141: '승격할 수 없음' 을 엔진이 확인했다(sudo · su 를 쓸 수 없는 서버) — outcome.refineEscalation 이 본다
    ...(typeof sv.rootCur === 'boolean' ? { rootCur: sv.rootCur } : {}),   // v3.141 K-3: 원장이 아는 root 의 값이 그 서버의 해시와 같은가 — 점검이 대조했을 때만 있다(옛 엣지의 결과에는 없다)
    ...(typeof sv.sudoSelf === 'boolean' ? { sudoSelf: sv.sudoSelf } : {}),   // v3.141 반증 A-7: sudo 가 로그인 계정 자신의 값으로 열리는가 — 엔진이 확인했을 때만 있다(다음 실행의 입력 `t.sudoSelf`)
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
 * @param {{local?:boolean}} [o] local = 이 프로세스가 돌린 묶음 — 확인하는 로그인의 번호(engine.js loginNo)를 남긴다. 엣지가 보낸 번호는 받지 않는다(그 엣지 안에서만 뜻이 있다 — 이 포탈의 기록을 지우게 된다)
 * @returns {Map<string, object>} key → 정제된 결과(보낸 것 가운데 결과가 온 것만)
 */
export function sanitizeResults(mode, results, keys, { local = false } = {}) {
  const noOf = (a) => (local && Number.isFinite(a.loginNo) && a.loginNo > 0 ? { loginNo: a.loginNo } : {});
  const want = new Set(keys);
  const out = new Map();
  if (!Array.isArray(results)) return out;
  for (const r of results.slice(0, 64)) {
    if (!r || typeof r !== 'object' || typeof r.key !== 'string' || !want.has(r.key) || out.has(r.key)) continue;
    const attempts = cleanAttempts(r.attempts);
    const all = r.attemptsAll === true ? { attemptsAll: true } : {};   // 넣은 값의 답을 전부 실었다는 표지(v3.141 — holds.js). 옛 판본 엣지의 결과에는 없다
    const noAuth = (a) => (a.noAuth === true ? { noAuth: true } : {});   // 인증에 넣지 않고 판정한 계정(해시 대조) — 거부여도 서버의 실패 횟수는 늘지 않았다
    const ms = Number.isFinite(r.ms) && r.ms >= 0 ? Math.min(3_600_000, Math.round(r.ms)) : null;
    const fileLeft = typeof r.fileLeft === 'boolean' ? { fileLeft: r.fileLeft } : {};   // 비밀번호를 담은 임시 파일이 그 VM 에 남았을 수 있다(chGuest.js LEFT) — 문구는 중앙이 만든다
    if (mode === 'verify') {
      const accounts = Array.isArray(r.accounts) ? r.accounts.filter((a) => a && isAcct(a.account)).slice(0, 8).map((a) => ({ account: a.account, login: oneOf(a.login, LOGIN, 'error'), state: oneOf(a.state, ['changed', 'check', 'verify-pending'], 'verify-pending'), ...noAuth(a), ...noOf(a), ...(a.hashDiffer === true ? { hashDiffer: true } : {}) })) : [];   // hashDiffer — 해시 대조가 다르다고 답했다(참일 때만)
      // 경유 열기의 인증 결과(v3.118 2차 S4): 계정 이름 형식 · 맞음/거부, 그리고 그 계정이 비밀번호만으로 막힌 것(보낸 값을 붙들지 않게). 그 밖(닿지 못함 등)은 싣지 않는다
      const via = r.via && typeof r.via === 'object' && !Array.isArray(r.via) && isAcct(r.via.account) && VIA_LOGIN.includes(r.via.login) ? { account: r.via.account, login: r.via.login } : null;
      // 장부가 막아 보내지 않은 열기의 갈래(아는 갈래 · 시각 수만 — 메모는 중앙이 고정 문구로 만든다)
      const held = cleanHeld(r.held);
      out.set(r.key, { key: r.key, state: oneOf(r.state, ['changed', 'check', 'verify-pending'], 'verify-pending'), ...(WRONG_SERVER.has(r.reason) ? { reason: r.reason } : {}), accounts, attempts, ...all, ...fileLeft, ...(via ? { via } : {}), ...(typeof r.sudoSelf === 'boolean' ? { sudoSelf: r.sudoSelf } : {}),
        unsent: Array.isArray(r.unsent) ? r.unsent.filter(isAcct).slice(0, 9) : null, ...(held ? { held } : {}), ms });   // 값을 보내지 않은 계정 — null = 그 칸을 모르는 옛 엣지(빈 목록과 다르다)
      continue;
    }
    const allowed = mode === 'precheck' ? ['pending', 'excluded', 'mismatch', 'unreachable'] : STATES.filter((s) => s !== 'running' && s !== 'skipped' && s !== 'pending');
    // 모르는 상태: 점검이면 '닿지 못함'(미변경이 분명), 변경이면 '변경 보냄 · 결과 모름'(바뀌었을 수 있다고 본다)
    const state = oneOf(r.state, allowed, mode === 'precheck' ? 'unreachable' : 'sent');
    const accounts = Array.isArray(r.accounts) ? r.accounts.filter((a) => a && isAcct(a.account)).slice(0, 8).map((a) => ({ account: a.account, state: oneOf(a.state, ACCT_STATE, 'check'), reason: reasonOf(a.reason), oldFp: str(a.oldFp, FP) || null, ...noAuth(a), ...noOf(a) })) : [];
    const held = cleanHeld(r.held);
    // 서버가 비밀번호를 묻지 않고 받아 준 계정 이름(엔진 unasked — 'su:<계정>' 포함) — 메모는 중앙이 고정 문구로 만든다(runner unaskedMemo · 이름만)
    const unasked = Array.isArray(r.unasked) ? [...new Set(r.unasked.filter(isAcct))].slice(0, 8) : [];
    out.set(r.key, {
      key: r.key, state, reason: reasonOf(r.reason), attempts, ...all, ms, survey: cleanSurvey(r.survey), accounts,
      sentAccounts: Array.isArray(r.sentAccounts) ? r.sentAccounts.filter(isAcct).slice(0, 8) : [],
      ...(held ? { held } : {}), ...(unasked.length ? { unasked } : {}), ...fileLeft,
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
  'key-changed': '암호화 키나 저장 방식이 맞지 않아 저장하지 않음',
  'address-changed': '저장된 접속 주소가 바뀜',
  'split-failed': '공통 계정으로 붙는 서버에 이 서버만의 비밀번호를 두지 못함',
  'same-host-unsure': '주소가 같은 등록 서버가 같은 서버인지 확인하지 못함(SSH 포트가 다르거나, 같은 주소를 쓰는 VM 이 둘 이상이거나, 법인이 다르게 적혀 있거나 알 수 없음 — 저장된 값을 그대로 두었습니다. 같은 서버면 새 비밀번호를 직접 넣으세요)',
  'same-bmc-unsure': '주소가 같은 iDRAC 등록이 같은 장비인지 확인하지 못함(서비스 태그나 법인이 다르거나 적혀 있지 않음 — 저장된 값을 그대로 두었습니다. 같은 장비면 새 비밀번호를 직접 넣으세요)',
  differs: '엣지에 저장된 값이 바꾼 값과도, 바꾸기 전의 값과도 다름(사람이 넣은 값일 수 있어 덮지 않음)',
  unreadable: '엣지에 저장된 값을 읽지 못함',
  'changed-meanwhile': '도는 사이 저장된 값이 바뀌어 덮지 않음',
  disabled: '저장 계정 자동 갱신이 꺼져 있음',
  // v3.141(엣지 점검 2번 — 재현): 엣지의 저장 방식이 평문이면 새 비밀번호가 엣지 등록부에 평문으로 남았다 — 저장하지 않고 이 사유로 알린다(암호화로 바꾼 뒤 재검증하면 갱신된다)
  'edge-plain': '엣지의 자격증명 저장 방식이 평문이라 새 값을 저장하지 않음 — 엣지를 암호화로 바꾼 뒤 재검증하면 갱신됩니다',
  internal: '내부 오류',
});
/** 같은 서버 · 같은 장비인지 몰라 **일부러 적지 않은** 까닭인가 — 실패가 아니다(재검증이 다시 적지 않고, 회차를 멈추지 않는다). */
export const isHeldCode = (code) => code === 'same-host-unsure' || code === 'same-bmc-unsure';
/** 엣지가 서버마다 따로 알리기도 하는 ‘건너뜀’ 의 까닭. */
const TOLD_SKIPS = new Set(['shared-cred', 'inherit', 'edge-plain', 'same-host-unsure', 'same-bmc-unsure']);
const CS_MAX = 100_000;
const count = (v) => (Number.isInteger(v) && v >= 0 ? Math.min(v, CS_MAX) : 0);

/**
 * 엣지가 보낸 갱신 요약의 정제(순수) — 객체만 · 아는 칸만 · 수는 정수(상한) · 사유는 아는 코드만(모르는 코드는 internal 로 모은다). 값 · 문구가 들어올 자리가 없다(서버 번호 · 계정 이름은 중앙이 보낸 것과 대조한 것만 쓴다). at = 바꾸기 직전 그 자리에 있던 값의 지문(ledger.edgeMark — 원장이 지나온 값으로 적어 두고, 다음 재검증이 ‘그 값이면 덮어도 된다’ 로 되돌려 준다).
 * split = 공통 계정으로 붙어 이 서버만의 비밀번호를 둔 서버 수 — 칸이 없으면 나누기를 모르는 옛 엣지다(0 과 다르다).
 * @returns {{updated:number, skipped:number, failed:number, split?:number, reasons:Record<string, number>, unsaved?:Array<{key:string, account:string, code:string, at?:string}>, was?:Array<{key:string, account:string, at:string}>}|null} 요약이 없거나 모양이 아니면 null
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
  // unsaved = 엣지가 자기 등록부에 적지 못한 (서버, 계정, 까닭 코드) — 부른 쪽이 중앙이 보낸 번호 · 계정과 대조해 쓴다. 칸이 없으면 이 칸을 모르는 옛 엣지다(빈 목록과 다르다)
  const rows = (list) => list.slice(0, 200).filter((x) => x && typeof x === 'object' && !Array.isArray(x) && [x.key, x.account].every((k) => typeof k === 'string' && k && k.length <= 200));
  const was = !Array.isArray(v.was) ? [] : rows(v.was).filter((x) => isFp(x.at)).map((x) => ({ key: x.key, account: x.account, at: x.at }));   // 저장하면서 밀어낸 값의 지문
  const unsaved = !Array.isArray(v.unsaved) ? null : rows(v.unsaved)
    .map((x) => ({ key: x.key, account: x.account, code: typeof x.code === 'string' && Object.prototype.hasOwnProperty.call(CREDSYNC_REASONS, x.code) ? x.code : 'internal', ...(isFp(x.at) ? { at: x.at } : {}) }));
  return { updated: count(v.updated), skipped: count(v.skipped), failed: count(v.failed), ...(Number.isInteger(v.split) && v.split >= 0 ? { split: count(v.split) } : {}), ...(unsaved ? { unsaved } : {}), ...(was.length ? { was } : {}), reasons };
}

/**
 * 묶음마다 온 저장 계정 요약을 엣지별로 더한다(순수). 엣지가 어느 서버를 못 적었는지 알려 왔으면(unsaved) 그것은 더하지 않는다 — 대상 · 회차 화면이 지금 상태로 센다
 * (메모에 적은 실패는 다시 저장한 뒤에도 남았다 — 재현). 옛 엣지는 그 칸이 없어 메모로만 알 수 있다.
 *   old = 엣지가 옛 판본이라 중앙이 갱신을 시키지 않은 서버 수(edgeOps.takeEdgeJobs — 엣지가 보낸 칸이 아니다).
 */
export function addCredSync(sum, cs) {
  const out = sum || { updated: 0, skipped: 0, failed: 0, reasons: {} }; const known = Array.isArray(cs.unsaved); let skipped = cs.skipped;
  for (const [k, n] of Object.entries(cs.reasons || {})) {
    const told = known ? Math.min(n, cs.unsaved.filter((u) => u.code === k).length) : 0; if (TOLD_SKIPS.has(k)) skipped -= told;
    if (n > told) out.reasons[k] = (out.reasons[k] || 0) + n - told;
  }
  out.updated += cs.updated; out.skipped += Math.max(0, skipped); if (!known) out.failed += cs.failed; if (cs.split) out.split = (out.split || 0) + cs.split; if (cs.old) out.old = (out.old || 0) + cs.old;
  return out;
}
/** 엣지 하나의 요약 → 회차 메모 한 조각(값 · 서버 이름 없음 · 말할 것이 없으면 ''). 조각 안에 ‘ · ’ 를 쓰지 않는다 — 회차 메모가 그 글자로 나눠 겹친 조각을 지운다(재현: 엣지가 둘이면 수가 사라졌다). */
export const credSyncHead = (agent) => `법인 엣지 ‘${agent}’ 저장 계정 — `;
export function credSyncNote(cs, agent = '', head = credSyncHead(agent)) {
  const told = !!cs && (cs.updated > 0 || cs.skipped > 0 || cs.failed > 0 || cs.split > 0); if (!told && !cs?.old) return '';
  const why = Object.entries(cs.reasons || {}).map(([k, n]) => `${CREDSYNC_REASONS[k] || k} ${n}`).join(', ');
  return head + [told ? `${cs.split ? `이 서버만의 비밀번호를 둠 ${cs.split}, ` : ''}갱신 ${cs.updated}, 건너뜀 ${cs.skipped}${cs.failed ? `, 실패 ${cs.failed}` : ''}${why ? `(${why})` : ''}` : '',
    cs.old ? `엣지가 옛 판본이라 서버 ${cs.old}대의 저장 비밀번호는 갱신하지 않음(엣지를 업그레이드한 뒤 재검증하면 저장된 값을 확인해, 바꾸기 전의 값이면 갱신합니다)` : ''].filter(Boolean).join(', ');
}
/** 엣지가 많으면 한 줄로 — 회차 메모는 600자라 엣지마다 적으면 뒤가 잘린다(셋만 싣던 판은 나머지 법인의 수를 아무 데도 남기지 않았다). */
export const CREDSYNC_ALL = /^법인 엣지 \d{1,4}곳 저장 계정 — /;
export const credSyncAll = (list) => { const on = list.filter((s) => credSyncNote(s)); return credSyncNote(on.reduce((a, s) => addCredSync(a, s), null), '', `법인 엣지 ${on.length}곳 저장 계정 — `); };
