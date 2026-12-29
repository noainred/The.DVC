/**
 * 서버 관리자 비밀번호 일괄 변경 API(v3.92 — pwrotate/). 침해 대응용: 서버 수천 대의 관리자 계정 비밀번호를 법인별 · 단계별로 바꾼다.
 *
 * 권한(전 라우트): admin + **전체 범위**(전 법인 동작) + **설정 소유자 등급**. 상태를 바꾸는 동작과 값 열람은 여기에 **본인 OTP**(1회용 · 잠금)를 더한다 —
 *   세션 탈취만으로는 비밀번호를 바꾸거나 볼 수 없게. OTP 없이 받는 쓰기는 셋뿐이다 — '멈춤' · '승인 요청 취소'(둘 다 멈추는 방향 — 급할 때 막히지 않게) · '사본 복원 시험'(값을 돌려주지 않는 확인).
 * 응답 규약: **비밀번호를 싣는 응답은 `/ledger/reveal`(한 대 · 한 칸)  · `/ledger/offsite`(사람이 넣은 문구로 봉인된 사본) · `/ledger/rederive`(씨앗 재계산 — v3.94) 셋뿐**이고 모두 no-store · 감사 기록.
 *   목록 · 상태 · 내보내기(CSV)에는 값도 지문도 없다. 감사 로그에 값을 적지 않는다.
 * 요청 본문에는 비밀(기존 후보 · 회차 문구 · 단일 비밀번호 · 사본 문구)이 온다 — 이 파일은 본문을 로그 · 오류 문구에 싣지 않는다.
 */
import { config } from '../../config.js';
import { logAudit } from '../../audit.js';
import { verifyUserOtp, getUser, requirePerm as requireCsvPerm } from '../../auth/auth.js';
import { todayStamp } from '../../util/dayKey.js';
import { adminOnly, requireSettingsOwner, fullScopeOnlyWith, settingsOwnerGradeDenial } from './shared.js';
import { loadSessionSecurity } from '../../security/securitySettings.js';
import { isFullReadWriteScope } from '../../auth/scope.js';
import { store } from '../../store.js';
import { isMockMode } from '../../mock/demo/flags.js';
import { createDenyAuditGate, foldedNote } from '../../util/denyAuditGate.js';
import { nextLoopTurn } from '../../util/timeSlice.js';
import { codeOf503 } from '../../util/persistent503.js';

// CSV 내보내기는 관리자 이상 + 'data.csv' 권한(v2.643 규약).
const csvPerm = requireCsvPerm('data.csv');

const fleetOnly = fullScopeOnlyWith('서버 관리자 비밀번호 일괄 변경은 전 법인 동작이라 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다.');
const gate = [adminOnly, fleetOnly, requireSettingsOwner];

/**
 * 본인 OTP 게이트. **형식 검사를 먼저** 한다(v3.118 — 사용자 결정 '6번 ③ OTP 순서'): OTP 는 1회용이라, 칸이 빠졌거나 꼴이 틀린 요청에 써 버리면 다음 30초 코드를 기다려야 했다.
 *   먼저 하는 것은 **요청 본문만 보는 검사**(`PRE_OTP` — 필수 칸 · 목록 꼴 · 범위 꼴)뿐이다. 원장 · 금고 · 대상 목록 · 설정 파일 · 등록부를 읽는 검사는 전부 OTP 뒤(핸들러)에 둔다 —
 *   OTP 없이 서버 상태를 캐묻는 통로를 만들지 않는다. 권한(`gate`)은 여전히 이 함수보다 앞이다.
 */
function requireOwnOtp(req, res, next) {
  const check = PRE_OTP[routeKey(req)];
  Promise.resolve().then(() => (check ? check(req) : null)).then(() => checkOwnOtp(req, res, next)).catch((e) => { auditFormatReject(req, e); res.set('Cache-Control', 'no-store'); fail(res, e); });
}
function checkOwnOtp(req, res, next) {
  // v3.93 점검 ④-2(재현): 인증을 끈 포탈(AUTH_ENABLED=false)에서는 누구인지 모르는 요청이 원장 값을 열고 사본을 받고 변경을 시작했다(2인 승인도 요청자 = 승인자 = 이름 없음이라 성립하지 않는다).
  //   본인 OTP 가 필요한 동작은 인증이 켜진 포탈에서만 한다. 데모(mock)는 실제 서버 · 실제 값이 없어 그대로 둔다.
  if (!config.auth.enabled) {
    if (isMockMode()) return next();
    return res.status(409).json({ ok: false, code: 'auth-required', reason: '로그인 인증이 꺼진 포탈에서는 서버 비밀번호를 바꾸거나 열람할 수 없습니다 — 인증을 켜고(AUTH_ENABLED) OTP 를 등록한 계정으로 하세요.' });
  }
  const name = req.user?.username || '';
  const u = getUser(name);
  if (!u?.totpEnabled) return res.status(403).json({ ok: false, reason: '이 작업은 OTP 가 등록된 계정만 할 수 있습니다(서버 비밀번호 변경 · 열람). 사용자 관리에서 OTP 를 등록하세요.', needEnroll: true });
  const v = verifyUserOtp(name, req.body?.otp);
  if (!v.ok) { auditOtpReject(req, v.reason); return res.status(403).json({ ok: false, reason: `OTP 인증 실패 — ${v.reason}`, otpFailed: true }); }
  return next();
}
const gateOtp = [...gate, requireOwnOtp];

const who = (req) => req.user?.username || '';
const audit = (req, action, target = '', detail = '') => logAudit({ user: who(req), action, target: String(target).slice(0, 120), detail: String(detail).slice(0, 300), ip: req.ip || '' });
/**
 * **값을 싣는 응답 셋**(열람 · 재계산 · 포탈 밖 사본)이 OTP 앞의 형식 검사에서 거절되면 감사 한 줄을 남긴다(v3.118 점검 결함 6 — 재현):
 *   형식 검사를 OTP 앞으로 옮긴 뒤로, 권한을 가진 세션이 이 라우트를 두드린 흔적이 형식 오류일 때는 어디에도 남지 않았다(핸들러의 실패 감사는 OTP 뒤에만 있다).
 *   남기는 것은 **라우트 · 사용자 · 사유 문구가 아닌 고정 글**뿐이다 — 본문(서버 번호 · 계정 · 씨앗 · 사본 문구)은 싣지 않는다. 형식 오류(400)가 아닌 실패는 여기서 적지 않는다.
 */
export const VALUE_ROUTE_LABEL = Object.freeze({
  'post /pwrotate/ledger/reveal': '서버 비밀번호 열람',
  'post /pwrotate/ledger/rederive': '서버 비밀번호 재계산(씨앗 파생)',
  'post /pwrotate/ledger/offsite': '비밀번호 원장 포탈 밖 사본 만들기',
});
function auditFormatReject(req, e) {
  const label = VALUE_ROUTE_LABEL[routeKey(req)];
  if (!label || Number(e?.status) !== 400) return;
  try { audit(req, `${label} — 형식 오류로 거절`, 'pwrotate', 'OTP 확인 전 · 요청 형식이 올바르지 않음(본문 값은 기록하지 않음)'); } catch { /* 감사 기록 실패가 응답을 막지 않는다 */ }
}

/** 같은 셋에서 **OTP 가 틀린** 시도(v3.141 C9) — 공통 거부 줄(‘… (거부)’)로는 권한이 없는 것인지 OTP 를 맞히지 못한 것인지 가릴 수 없었다. 계정당 1분에 한 줄로 합친다. */
const otpRejectGate = createDenyAuditGate();
function auditOtpReject(req, reason) {
  const label = VALUE_ROUTE_LABEL[routeKey(req)]; if (!label) return;
  const sum = otpRejectGate(who(req)); if (!sum.write) return;
  try { audit(req, `${label} 거부 — OTP 인증 실패`, 'pwrotate', `${String(reason || '').slice(0, 160)}${foldedNote(sum.folded)}`); } catch { /* 감사 기록 실패가 응답을 막지 않는다 */ }
}
/** 시작한 대수의 감사 글 — 보내지 않는 서버(허용 시간 밖 · 실행할 곳을 정하지 못함 · 그 엣지의 판이 낮음)는 시작한 수에 넣지 않고 따로 적는다(v3.141 반증 E-10 · YC-9: 네 대 가운데 두 대만 바꾸고 '4대' 로 남았다). `what` = 대수 뒤에 붙일 말. */
const startedText = (r, what = '') => `${r.started}대${what}${r.outside ? ` · 허용 시간 밖이라 보내지 않음 ${r.outside}대` : ''}${r.stuck > (r.old || 0) ? ` · 실행할 곳을 정하지 못해 보내지 않음 ${r.stuck - (r.old || 0)}대` : ''}${r.old ? ` · 법인 엣지의 판이 낮아 보내지 않음 ${r.old}대` : ''}`;
/** 이름 목록을 감사 상세에 담는다 — 다 들어가지 않으면 '외 N대'(300자에서 말없이 잘리지 않게). */
function namesText(names, max = 230) {
  const out = []; let len = 0;
  for (const n of names) { const t = String(n).slice(0, 100); if (len + t.length + 2 > max) break; out.push(t); len += t.length + 2; }
  return `${out.join(', ')}${out.length < names.length ? ` 외 ${names.length - out.length}대` : ''}`;
}

/**
 * 설정 저장 · 승인 요청 · 승인 감사 상세 — `앞 줄 · 표지 머리(단독 소유자) · 바뀐 칸 이름 · 약화 사유` 순서로 **300자 안에**(`audit()` 가 자르는 길이 — 여기서 먼저 맞춘다).
 *   자리 순서(v3.118 3차 F6 — 재현: 약화 사유가 많으면 사유가 자리를 다 써서 **바뀐 칸 목록이 통째로 잘렸다**): 앞 줄과 표지 머리(`mark` — 짧은 고정 글)가 먼저,
 *   그다음 **바뀐 칸 목록**(사유의 '몇 건' 꼴만큼만 남기고 전부), 약화 사유(`reasons`)는 남는 자리에 들어가는 만큼 + '외 N건'(하나도 못 들어가면 '약화 사유 N건').
 *   표지 머리는 잘리지 않는다(2차 R7 — '단독 소유자 — 승인 없이 적용' 이 잘린 적이 있다). `mark` 는 ' · ' 로 시작하는 글이거나 빈 글 · 값은 싣지 않는다(칸 이름 · 고정 문구뿐).
 */
export const AUDIT_DETAIL_MAX = 300;
export function settingsAuditDetail(head, changedKeysText, before, next, mark = '', reasons = []) {
  const list = (Array.isArray(reasons) ? reasons : []).map((r) => String(r ?? '')).filter(Boolean);
  const countOnly = list.length ? ` · 약화 사유 ${list.length}건` : '';
  const base = `${head}${mark}`;
  const out = `${base} · ${changedKeysText(before, next, Math.max(40, AUDIT_DETAIL_MAX - base.length - 3 - countOnly.length))}`;
  if (!list.length) return out;
  const lead = ' · 약화: ';
  const shown = [];
  for (const r of list) {
    const rest = list.length - shown.length - 1;
    if (out.length + lead.length + [...shown, r].join(' · ').length + (rest > 0 ? ` 외 ${rest}건`.length : 0) > AUDIT_DETAIL_MAX) break;
    shown.push(r);
  }
  const left = list.length - shown.length;
  return shown.length ? `${out}${lead}${shown.join(' · ')}${left > 0 ? ` 외 ${left}건` : ''}` : `${out}${countOnly}`;
}

/**
 * '새 값 만들기' 거절 응답을 화면 꼴로(순수 — v3.118 3차 D1 · 시안 ⑫ `Twin.dc.html` '④ 새 값 만들기 — 지금 값과 같으면 거절').
 *   **지금 값과 같아 거절**(실패한 칸이 전부 `sameText` 사유 하나)이면 `sameValue` 를 붙인다 — 화면이 표(서버 · 계정 · 이유)와 요약 줄을 그리는 표지이자 수:
 *     values = 같은 값인 (서버, 계정) 수 · servers = 같은 값인 서버 수(러너가 `sameServers` 를 주면 그 수, 아니면 목록이 잘리지 않았을 때만 목록에서 센다 — 잘렸으면 null: 지어내지 않는다) ·
 *     noCurrentServers = 바꿀 계정의 현재 값이 원장에 없어 견줄 것이 없던 서버 수(러너가 판정과 같은 읽기에서 센 `noCurrentServers` — 없으면 null).
 *   값 · 지문은 싣지 않는다(수와 서버 · 계정 · 사유 문구뿐). 그 밖의 기준 미달 거절은 예전 꼴 그대로.
 */
export const PLAN_SAME_REASON = '새 값이 지금 값과 같은 서버가 있습니다 — 이 회차의 새 값을 기록하지 않았습니다';
export function planFailView(r, sameText) {
  if (!r || r.ok !== false) return r;
  const fails = Array.isArray(r.failures) ? r.failures : [];
  const errors = Array.isArray(r.errors) ? r.errors : [];
  const same = !!sameText && !errors.length && fails.length > 0 && fails.every((f) => Array.isArray(f?.issues) && f.issues.length === 1 && f.issues[0] === sameText);
  if (!same) return { ...r, reason: errors[0] || `새 값이 기준에 못 미치는 서버가 ${r.failureCount}대 있어 하나도 기록하지 않았습니다` };
  const int = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  const values = int(r.failureCount) ?? fails.length;
  const servers = int(r.sameServers) ?? (values <= fails.length ? new Set(fails.map((f) => String(f.key))).size : null);
  return { ...r, sameValue: { values, servers, noCurrentServers: int(r.noCurrentServers), ...(r.secretLocked === true ? { locked: true } : {}) }, reason: PLAN_SAME_REASON };   // locked = 이 회차에 먼저 만든 값이 있어 비밀 문구를 바꿀 수 없다(v3.141)
}

/** 감사 문구 — 이번 시작 · 승인 요청이 공통 계정 서버 몇 대를 나누는가(러너가 돌려준 수 — 나누지 않는 회차는 0). */
const splitAudit = (r) => (r.split ? ` · 공통 계정 서버 ${r.split}대는 바꾸기 직전에 자기 비밀번호로 나눔` : '');

/** 지속 503 의 응답 code — `util/persistent503.js persistent503Body`(웹 `serviceDownText.js` 와 같은 규칙)가 '다시 보내지 않는다 · 서버 사유를 보인다' 로 읽는 꼴. */
export const DB_503 = 'pwrotate-db-unreadable';
export const VAULT_503 = 'vault-unreadable';

/** 오류 → 응답. 내부 오류의 원문은 싣지 않는다(원격 출력 · 파일 조각이 섞일 수 있다). */
export function fail(res, e) {
  const status = Number(e?.status) || 500;
  // v3.116 점검 D4(재현): 저장소를 못 여는 503 · 키 문제 503 은 **다시 보내도 같은 상태**다 — 응답 code 를 지속 503 규칙(`util/persistent503.js` — `-unreadable` 로 끝남)에 맞춘다.
  //   예전 code(PWROTATE_DB_UNAVAILABLE · vault)는 규칙 밖이라 웹이 GET 을 세 번 보내고 '일시적으로 연결할 수 없습니다 · 5분 후' 카드로 실제 사유를 가렸다.
  if (e?.code === 'PWROTATE_DB_UNAVAILABLE') return res.status(503).json({ ok: false, reason: e.message, code: DB_503 });
  if (e?.expose) {
    const { needAck, attention, unknown, trip, ackDigest, waiting, moving, errors, code } = e;   // 수 · 차단기 사유 코드 · 살펴볼 것의 표지뿐(고정 문구)
    return res.status(status).json({ ok: false, reason: e.message, ...(needAck ? { needAck, attention, unknown, trip, ackDigest } : {}), ...(waiting ? { waiting } : {}), ...(moving ? { moving } : {}), ...(errors ? { errors } : {}), ...(code ? { code: status === 503 && code === 'PW_VAULT' ? VAULT_503 : code } : {}) });
  }
  if (e?.code === 'PW_VAULT') { const needEnc = e.vaultCode === 'passwords-need-encryption'; return res.status(needEnc ? 409 : 503).json({ ok: false, reason: e.message, code: needEnc ? 'passwords-need-encryption' : VAULT_503 }); }   // 저장 방식 · 키 판정(ledger.vaultOk) — 고정 문구라 그대로 싣는다
  if (e?.code === 'PW_PLAN_BLOCKED') return res.status(409).json({ ok: false, reason: e.message });
  if (e?.name === 'VaultError' || String(e?.code || '').startsWith('PW_')) return res.status(503).json({ ok: false, reason: '비밀 저장소(암호화 키)를 쓸 수 없어 중단했습니다 — 설정 › 보안 › 자격증명 저장 방식에서 상태를 확인하세요.', code: VAULT_503 });
  if (e?.code === 'registryUnreadable') return res.status(503).json({ ok: false, reason: e.message, registryUnreadable: true, code: 'registryUnreadable' });
  console.warn(`[pwrotate] 요청 실패: ${String(e?.code || e?.name || 'error').slice(0, 60)}`);
  return res.status(status >= 400 && status < 600 ? status : 500).json({ ok: false, reason: '처리하지 못했습니다(서버 로그 확인).' });
}
/**
 * 그 사람이 **지금** 이 기능의 요청 · 승인 자격이 있는가 — 소유자 목록에 있고 · 계정이 있고 · 관리자이며 · OTP 를 등록했고 · 소유자 등급(조회 ∧ 쓰기 전체 범위)을 지난다.
 *   `gateOtp` 가 요청자에게 보는 것과 같은 목록 · 같은 조건이다(더 엄격하지 않다). 소유자 파일을 읽지 못하면 그 파일에만 적힌 사람은 게이트에서도 소유자가 아니므로 여기서도 거짓이다(승인되지 않는 쪽).
 */
export function ownerReady(name) {
  const u = name ? getUser(name) : null;                            // 소유자 목록에 있는지는 settingsOwnerGradeDenial 이 본다(판정 하나)
  return !!u && !!u.totpEnabled && ['admin', 'super_admin'].includes(u.role) && !settingsOwnerGradeDenial({ user: u }) && isFullReadWriteScope(u, store.get());
}
/**
 * 요청자 말고 승인할 수 있는 소유자 수(v3.94). 0 이면 단독 소유자 설치다(승인할 사람이 없다 — 설정의 약화는 잠기지 않게 승인 없이 적용하고 그 사실을 남긴다).
 * 못 읽으면 '있다' 로 본다(승인 없이 적용하는 쪽으로 넘겨짚지 않는다). 인증이 꺼진 포탈(데모)에는 다른 사람이 없다.
 */
export function otherApprovers(me) {
  if (!config.auth.enabled) return 0;
  try { return [...new Set(loadSessionSecurity().settingsOwners || [])].filter((name) => name && name !== me && ownerReady(name)).length; }
  catch { return 1; }
}

// 이 기능의 응답은 전부 no-store(v3.116 — 대상 · 계정 이름 · AD 계정 DN 이 실리는 목록 응답에 머리가 없었다. 값을 싣는 응답은 원래부터).
// 요청의 데모 · 실제는 여기서 **한 번** 정해 끝까지 묶는다(v3.141 — pwrotate/demoMode.js). 첫 await 전에 읽는다: 인증을 끈 데모를 통과시키는 OTP 관문과 같은 판정이어야 한다.
const pwSafe = (fn) => async (req, res) => {
  const demo = isMockMode();
  try { res.set('Cache-Control', 'no-store'); await (await import('../../pwrotate/demoMode.js')).inMode(demo, () => fn(req, res)); } catch (e) { fail(res, e); }
};
const idOf = (req) => String(req.params.id || '').slice(0, 64);
const bad = (reason) => Object.assign(new Error(reason), { status: 400, expose: true });
/**
 * 본문의 목록 칸(keys · corps). **칸이 없으면 null(= 지정 안 함)** · 왔는데 배열이 아니거나 글자가 아닌 것이 섞였으면 400.
 * v3.116 점검 D2(재현): 예전에는 배열이 아닌 값을 null 로 바꿔 러너가 '전부' 로 읽었다 — `precheck {keys:{a:1}}` 가 회차의 전 대상(4,541대)에 후보 로그인 시도를 보냈다.
 *   글자가 아닌 항목을 말없이 거르지도 않는다(고른 것보다 적게 도는 것도 '고른 대로' 가 아니다).
 *   **빈 목록도 400** 이다(v3.141): 예전에는 `wave {corps:[]}` 가 '전 법인' 이고 `precheck {keys:[]}` 는 '없음' 이었다 — 고른 것이 하나도 없는 요청이 전 법인의 변경을 시작하지 않게. 전부면 칸을 뺀다.
 * @param {{blank?:boolean}} [o] blank = 빈 글자 항목을 받는다(법인 목록 — '법인 미지정' 서버의 법인 값이 빈 글자다)
 */
export function strs(v, max = 20_000, name = '서버 목록(keys)', { blank = false } = {}) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) throw bad(`${name}은 목록(배열)이어야 합니다 — 실행하지 않았습니다`);
  if (!v.length) throw bad(`${name}이 비었습니다 — 고른 것이 없습니다(전부면 이 칸을 빼세요). 실행하지 않았습니다`);
  if (v.length > max) throw bad(`${name}이 너무 깁니다(최대 ${max.toLocaleString()}개)`);
  if (v.some((x) => typeof x !== 'string' || (!x && !blank))) throw bad(`${name}에 글자가 아닌 항목이 있습니다 — 실행하지 않았습니다`);
  return v;
}
const CORPS = '법인 목록(corps)';
/**
 * 미리 보기 주소의 법인 목록(`?corps=`) — **JSON 배열 글자**(`["vc1",""]`). 없음 · 빈 글자는 전 법인. 쉼표로 이은 옛 표기도 받는다(법인 번호에 쉼표가 없고 '법인 미지정' 이 아닐 때만 맞다).
 *   v3.141 반증 E-5(재현): 쉼표로만 나눠서, 번호에 쉼표가 든 법인은 미리 보기가 0대(시작 단추가 잠김)였고 '법인 미지정' 은 전 법인을 세어 보여 준 뒤 시작에서 거절됐다.
 */
export function corpsQuery(v) {
  if (v === undefined || v === null || v === '') return null;
  const text = String(v);
  if (!text.startsWith('[')) return strs(text.split(',').filter(Boolean), 200, CORPS);
  let list = null; try { list = JSON.parse(text); } catch { throw bad(`${CORPS}의 형식이 올바르지 않습니다 — 계산하지 않았습니다`); }
  return strs(list, 200, CORPS, { blank: true });
}
/** 본문의 참 · 거짓 칸 — 없으면 거짓, 왔는데 참 · 거짓이 아니면 400(`cancel:'true'` 를 '닫기' 로, `re:1` 을 '검증' 으로 읽어 요청과 다른 동작을 하지 않는다 — v3.118). */
export function flag(v, name) {
  if (v === undefined || v === null) return false;
  if (typeof v !== 'boolean') throw bad(`${name} 칸은 참 · 거짓이어야 합니다 — 실행하지 않았습니다`);
  return v;
}
/** 본문의 필수 글자 칸 — 없거나 글자가 아니면 400. 값은 문구에 싣지 않는다. */
function need(v, max, name) {
  if (typeof v !== 'string' || !v) throw bad(`${name} 칸이 없거나 형식이 아닙니다 — 실행하지 않았습니다`);
  return v.slice(0, max);
}
/** 필수 글자 칸인데 **자르지 않는** 것 — 상한을 넘으면 400(v3.118 2차 R2: 작전 이름을 80자로 잘라 판정하면 요청한 것과 **다른 이름의 작전**을 다시 판정한다). 값은 문구에 싣지 않는다. */
function needWhole(v, max, name) {
  if (typeof v !== 'string' || !v) throw bad(`${name} 칸이 없거나 형식이 아닙니다 — 실행하지 않았습니다`);
  if (v.length > max) throw bad(`${name} 칸이 너무 깁니다(${max}자까지) — 실행하지 않았습니다`);
  return v;
}
/** 있을 때만 글자인지 본다(비밀 칸 — 없으면 빈 글자). 값은 문구에 싣지 않는다. */
function optText(v, name) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw bad(`${name} 칸의 형식이 올바르지 않습니다(글자여야 합니다) — 실행하지 않았습니다`);
  return v;
}
/** 작전 이름 길이 상한 — 회차를 만들 때의 상한(`ops.createOpFormat` — 2~80자)과 같다(시험이 소스와 대조한다). */
export const CAMPAIGN_MAX = 80;
const REVEAL_WHICH = ['cur', 'prev', 'plan', 'dropped'];
const routeKey = (req) => `${String(req.method || '').toLowerCase()} ${req.route?.path || ''}`;

/**
 * 회차 만들기 본문의 형식 검사 — 판정은 **`ops.createOpFormat` 하나**다(v3.118: 예전에는 같은 검사가 이 파일과 `ops.createOp` 에 두 벌 있었다). 여기는 그 함수를 부르는 얇은 길뿐이다
 *   (라우트 파일은 pwrotate 모듈을 동적으로만 읽는다 — 같은 모듈을 정적 · 동적으로 이중 import 하지 않는다). `createOp` 도 첫 줄에서 같은 함수를 부른다.
 */
export async function createOpFormat(b = {}) {
  const O = await import('../../pwrotate/ops.js');
  O.createOpFormat(b);
  return b;
}

/**
 * **OTP 확인 앞에서 하는 형식 검사 표**(v3.118 — 본인 OTP 를 받는 라우트 전부. 열쇠 = `메서드 경로`). 여기 넣는 것은 요청(본문 · 경로 칸)만 보는 순수한 검사뿐이다:
 *   원장 · 금고 · 대상 목록 · 설정 파일 · 등록부를 읽으면 안 된다(시험이 소스를 훑는다). 핸들러도 **같은 함수**를 불러 정리한 값을 받는다(판정 하나 — 게이트 없이 핸들러만 부르는 시험도 같은 답).
 *   OTP 를 받는 라우트를 더하면 여기에도 줄을 더한다(검사할 것이 없으면 `() => null` — 빠지면 시험이 실패한다).
 */
const body = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
/** 승인할 요청 — 화면에서 본 것(필수). 이 칸을 모르는 앞 판의 화면에서 누르면 몇 번을 눌러도 같은 거절이라, 할 일을 함께 말한다. */
const digestOf = (req) => { try { return need(body(req).digest, 64, '요청 표지(digest)'); } catch (e) { throw bad(`${e.message}. 화면에서 눌렀으면 화면을 새로 고친 뒤 다시 누르세요`); } };
const seenDigest = (req) => (body(req).digest == null ? '' : need(body(req).digest, 64, '요청 표지(digest)'));   // 취소할 요청 — 화면에서 본 것(없으면 지금 요청 · v3.141)
export const PRE_OTP = Object.freeze({
  'put /pwrotate/settings': async (req) => {
    const S = await import('../../pwrotate/settings.js');
    const issue = S.settingsFormatIssue(body(req).settings);   // 글자 · 배열 · 없음(v3.116 D12) · 모르는 칸 · 디렉터리 계정 꼴 · 시간대 이름(기본 · 법인별)
    if (issue) throw issue;
    if (!Object.keys(body(req).settings).length) throw bad('바꿀 칸이 없습니다 — 저장하지 않았습니다');
    return { settings: body(req).settings };
  },
  'post /pwrotate/settings/approve': (req) => ({ digest: digestOf(req) }),
  'post /pwrotate/settings/approval-cancel': (req) => ({ digest: seenDigest(req) }),
  'post /pwrotate/extra-targets': async (req) => { const V = await import('../../pwrotate/views.js'); V.parseExtra(body(req).servers); return null; },
  'delete /pwrotate/extra-targets/:id': (req) => ({ id: need(idOf(req), 64, '추가 대상 번호') }),
  'post /pwrotate/marks': async (req) => { const V = await import('../../pwrotate/views.js'); V.markFormat(body(req).key, { kind: body(req).kind, laps: body(req).laps }); return null; },
  'post /pwrotate/ops': (req) => createOpFormat(body(req)),
  'post /pwrotate/ops/:id/precheck': (req) => ({ keys: strs(body(req).keys), all: flag(body(req).all, '전체(all)') }),
  'post /pwrotate/ops/:id/plan': (req) => {
    const b = body(req);
    const single = b.single;
    if (single != null && (typeof single !== 'object' || Array.isArray(single))) throw bad('단일 비밀번호(single) 칸의 형식이 올바르지 않습니다 — 기록하지 않았습니다');
    const values = single?.values;
    if (values != null && (typeof values !== 'object' || Array.isArray(values) || Object.values(values).some((v) => v != null && typeof v !== 'string'))) throw bad('단일 비밀번호 값(single.values)의 형식이 올바르지 않습니다 — 기록하지 않았습니다');
    return { secret: optText(b.secret, '회차 비밀 문구(secret)'), seed: optText(b.seed, '비밀 씨앗(seed)'), single };
  },
  'post /pwrotate/ops/:id/wave': (req) => {
    const b = body(req); const { seen } = b;
    // seen = 화면이 보여 준 다음 단계(번호 · 대수 — v3.141). 그 사이 다른 사람이 단계를 시작했으면 '시험 5대' 를 보고 누른 시작이 더 큰 단계가 된다. 없으면 견주지 않는다(옛 화면 · API)
    if (seen != null && (typeof seen !== 'object' || Array.isArray(seen) || !Number.isSafeInteger(seen.wave) || !Number.isSafeInteger(seen.count))) throw bad('화면에서 본 단계(seen) 칸의 형식이 올바르지 않습니다 — 실행하지 않았습니다');
    return { corps: strs(b.corps, 200, CORPS, { blank: true }), keys: strs(b.keys), ackAttention: flag(b.ackAttention, '확인(ackAttention)'), ackDigest: optText(b.ackDigest, '확인한 것의 표지(ackDigest)'), splitShared: flag(b.splitShared, '공통 계정 나누기(splitShared)'), seen: seen ? { wave: seen.wave, count: seen.count } : null };
  },
  'post /pwrotate/ops/:id/approve': (req) => ({ digest: digestOf(req) }),   // 화면에서 본 요청(v3.141) — 그 사이 다른 요청으로 바뀌었으면 승인하지 않는다
  'post /pwrotate/ops/:id/verify': (req) => ({ re: flag(body(req).re, '재검증(re)'), keys: strs(body(req).keys) }),
  'post /pwrotate/ops/:id/retry': (req) => { const keys = strs(body(req).keys); if (!keys) throw bad('다시 대기로 돌릴 서버(keys)를 골라야 합니다 — 실행하지 않았습니다'); return { keys }; },
  // 미변경으로 정리 — 사람이 서버에서 직접 확인했다는 표지(confirmed:true)가 있어야 한다(v3.118 사용자 결정 '6번 ②' — 화면의 체크 상자. 변경 예정 값을 버리는 동작이라 한 번의 잘못 누름으로 일어나지 않게)
  'post /pwrotate/ops/:id/resolve': (req) => {
    const key = need(body(req).key, 300, '서버(key)');
    if (body(req).confirmed !== true) throw bad('서버에서 직접 확인했다는 표시(confirmed)가 없습니다 — 정리하지 않았습니다');
    return { key };
  },
  'post /pwrotate/ops/:id/close': (req) => ({ cancel: flag(body(req).cancel, '취소(cancel)') }),
  'post /pwrotate/ledger/reveal': (req) => {
    const b = body(req);
    if (b.which != null && !REVEAL_WHICH.includes(b.which)) throw bad('열람할 칸(which)을 알 수 없습니다 — 열지 않았습니다');   // 예전에는 모르는 값을 '현재 값' 으로 읽었다(요청과 다른 칸을 열었다)
    // 버린 예정 값이 여럿이면 이력의 `dropped` 목록에서 고른 번호(v3.141) — 없으면 서버가 고른다(`ledger.pickDropped`). 다른 칸에 실은 번호는 말없이 무시하지 않는다(요청과 다른 값을 열지 않게)
    if (b.histId != null && (b.which !== 'dropped' || !Number.isSafeInteger(b.histId) || b.histId < 1)) throw bad('버린 · 밀려난 값의 번호(histId)가 올바르지 않습니다 — 열지 않았습니다');
    return { key: need(b.key, 300, '서버(key)'), account: need(b.account, 64, '계정(account)'), which: b.which || 'cur', ...(b.histId != null ? { histId: b.histId } : {}) };
  },
  'post /pwrotate/ledger/rederive': async (req) => {
    const b = body(req);
    const key = need(b.key, 300, '서버(key)'); const account = need(b.account, 64, '계정(account)');
    if (b.opId != null && typeof b.opId !== 'string') throw bad('회차(opId) 칸의 형식이 올바르지 않습니다 — 계산하지 않았습니다');
    const seed = typeof b.seed === 'string' ? b.seed : '';   // 자르지 않는다 — 회차는 씨앗을 자르지 않고 썼다(자르면 긴 씨앗은 늘 '불일치' · 본문 크기는 전역 파서가 막는다)
    if (seed.length < 16) { const P = await import('../../pwrotate/policy.js'); throw bad(P.ISSUE_TEXT['no-seed']); }
    if (b.which != null && !REVEAL_WHICH.includes(b.which)) throw bad('보고 있던 칸(which)을 알 수 없습니다 — 계산하지 않았습니다');   // 같은 씨앗을 두 회차에 넣었을 때 어느 쪽인지 · 지문을 대조할 수 없을 때의 차례
    return { key, account, seed, opId: typeof b.opId === 'string' ? b.opId.slice(0, 64) : '', plan: b.which === 'plan' };
  },
  'post /pwrotate/ledger/offsite': async (req) => {
    const F = await import('../../pwrotate/offsite.js');
    const issue = F.passphraseIssue(body(req).passphrase);
    if (issue) throw bad(issue);
    return null;
  },
  // 공통 계정 다시 판정(작전 단위 — v3.118 한계 12). 작전 이름만 받는다(회차 상태 · 원장을 읽는 판정은 OTP 뒤 — credsync.rejudgeShared)
  'post /pwrotate/campaigns/rejudge': (req) => ({ campaign: needWhole(body(req).campaign, CAMPAIGN_MAX, '작전 이름(campaign)') }),
  'put /pwrotate/ad/:id': async (req) => {
    const A = await import('../../pwrotate/ad.js');
    need(idOf(req), 64, '법인');
    const b = body(req);
    const n = A.normalizeLink({ url: b.url, baseDn: b.baseDn, bindDn: b.bindDn, domain: b.domain, ...(Object.hasOwn(b, 'caPem') ? { caPem: b.caPem } : {}) });
    if (!n.ok) throw bad(n.reason);
    optText(b.password, '비밀번호');
    return null;
  },
  'delete /pwrotate/ad/:id': (req) => ({ id: need(idOf(req), 64, '법인') }),
  'post /pwrotate/ad/:id/sync': (req) => ({ id: need(idOf(req), 64, '법인') }),
});

/**
 * 다시 판정 결과를 응답 꼴로 추린다(순수) — **수와 코드만**: 판정 쪽이 다른 칸을 더해도 값 · 지문 · 계정 이름이 응답으로 새지 않게 아는 칸만 고른다.
 *   reasons 는 `코드 → 수` 만(코드 꼴이 아닌 열쇠 · 수가 아닌 값은 버린다). note 는 판정 쪽의 고정 문구(300자).
 */
export function rejudgeView(r) {
  const n = (v) => (Number.isFinite(Number(v)) && typeof v !== 'boolean' && v != null && v !== '' ? Math.max(0, Math.floor(Number(v))) : 0);
  const reasons = {};
  if (r?.reasons && typeof r.reasons === 'object' && !Array.isArray(r.reasons)) {
    for (const [k, v] of Object.entries(r.reasons).slice(0, 40)) if (/^[a-z][a-z0-9-]{0,40}$/.test(k) && Number.isFinite(Number(v)) && typeof v !== 'boolean') reasons[k] = n(v);
  }
  return {
    ok: r?.ok === true, ...(typeof r?.code === 'string' && /^[a-z][a-z0-9-]{0,40}$/.test(r.code) ? { code: r.code } : {}),
    updated: n(r?.updated), skipped: n(r?.skipped), failed: n(r?.failed), reasons,
    ...(typeof r?.note === 'string' && r.note ? { note: r.note.slice(0, 300) } : {}),
  };
}

/** 값을 기록해도 되는가 — 판정은 `ledger.vaultOk` 하나(러너도 같은 함수). */
async function vaultState(write) { const { vaultOk } = await import('../../pwrotate/ledger.js'); return vaultOk(write); }

export function registerPwRotate(adminRouter) {
  /* ── 상태 · 설정 ── */
  adminRouter.get('/pwrotate/status', ...gate, pwSafe(async (req, res) => {
    const [{ demoNow }, S, O, C, T, P, R, E] = await Promise.all([import('../../pwrotate/demoMode.js'), import('../../pwrotate/settings.js'), import('../../pwrotate/ops.js'), import('../../pwrotate/classify.js'), import('../../pwrotate/targets.js'), import('../../pwrotate/policy.js'), import('../../pwrotate/runner.js'), import('../../pwrotate/edgeOps.js')]);
    await R.recover();
    const ops = await O.listOps();
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true, demo: demoNow(), authEnabled: !!config.auth.enabled, me: who(req), key: await vaultState(false), settings: S.loadSettings(), settingsError: S.settingsLoadError(), limits: S.LIMITS,
      // v3.94: 약화하는 설정 변경은 다른 소유자의 승인 — 대기 중인 요청(설정 값뿐 · 비밀 없음)과, 승인할 수 있는 다른 소유자 수(0 = 단독 소유자 — 승인 없이 적용된다)
      settingsPending: S.pendingSettings(), settingsApprovers: otherApprovers(who(req)), weakenText: S.WEAKEN_TEXT,
      edgeCredSync: E.edgeCredSyncView(), edges: E.edgeInfoView(),   // edges = 이 기능의 일감을 가져가는 엣지의 마지막 연락 · 암호화 연결 · 저장 방식(엣지가 알린 것 — 모르면 null)
      ops: ops.map((o) => ({ ...o, running: R.isRunning(o.id) })),
      labels: { state: C.STATE_LABEL, reason: C.REASONS, kind: T.KIND_LABEL, survey: C.SURVEY_LABEL, escalation: C.ESCALATION_LABEL, issue: P.ISSUE_TEXT },
      attention: C.ATTENTION, methods: P.METHODS, singleScopes: P.SINGLE_SCOPES, maxCandidates: O.MAX_CANDS, deviceRules: P.DEVICE_RULES,
    });
  }));
  adminRouter.put('/pwrotate/settings', ...gateOtp, pwSafe(async (req, res) => {
    const S = await import('../../pwrotate/settings.js');
    const { settings: input } = await PRE_OTP['put /pwrotate/settings'](req);   // v3.116 D12: 글자 · 배열 · 없음에도 200 '저장' + 감사가 남았다 · v3.118: 틀린 시간대 이름도 400(말없이 거르지 않는다)
    const before = S.loadSettings();
    // 법인별 시간대에 **새로 넣는** 법인은 등록부에 있는 vCenter id 여야 한다(v3.118 — 틀린 id 의 줄은 어느 법인에도 적용되지 않는 채 남는다). 이미 있던 줄은 막지 않는다(등록부에서 빠진 법인의 줄을 지울 수 있게).
    //   등록부를 읽는 검사라 OTP 뒤(여기)에 둔다.
    { const add = Object.keys(input.window?.tzByCorp || {}).filter((c) => !Object.hasOwn(before.window?.tzByCorp || {}, c)); if (add.length) await (await import('../../pwrotate/views.js')).assertCorps(add); }
    // v3.94(사용자 결정 '권장안'): 안전장치를 약화하는 변경(2인 승인 끔 · 단계 줄임/비율 올림 · 시도 상한 올림 · 차단기 완화 · 허용 시간 창 끔)은 **다른 설정 소유자의 승인** 뒤에만 적용한다.
    //   강화 · 무관한 변경은 지금처럼 즉시. 승인할 다른 소유자가 없는 설치(단독 소유자)는 잠기지 않게 적용하되 감사 · 응답에 남긴다.
    const r = S.proposeSettings(input, { by: who(req), approvers: otherApprovers(who(req)) });
    if (!r.applied) {
      const m = r.merged || []; const joined = m.length ? ` · 앞 요청과 합침(${m.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')}${m.length > 3 ? ` 외 ${m.length - 3}개` : ''})` : r.droppedPending ? ' · 앞 요청을 이 요청으로 바꿈' : '';   // 같은 사람의 앞 요청에서 온 칸(YE-4) · 기준이 달라 합치지 못한 앞 요청(Z-D9)
      audit(req, '비밀번호 일괄 변경 설정 약화 — 승인 요청', 'pwrotate', settingsAuditDetail('아무것도 적용하지 않음', S.changedKeysText, before, r.pending.settings, joined, r.pending.weak.map((w) => w.text)));
      return res.json({ ok: true, applied: false, needApproval: true, pending: r.pending, ...(m.length ? { merged: m } : {}), ...(r.droppedPending ? { droppedPending: r.droppedPending } : {}), settings: before, reason: '안전장치를 약화하는 변경이라 다른 설정 소유자의 승인이 필요합니다 — 승인 전에는 아무것도 적용되지 않습니다(시한은 화면의 유효 시각).' });
    }
    const next = r.settings;
    const sole = r.soleOwner ? ' · 단독 소유자 — 승인 없이 적용' : '';   // 표지 머리(잘리지 않는다) — 약화 사유는 바뀐 칸 목록 뒤의 남는 자리에(F6)
    // 감사 상세(300자)에 **바뀐 칸 이름**을 싣는다(v3.118 결함 8 — 허용 창 · 시간대 · 차단기만 바꾼 저장이 무엇을 바꿨는지 없이 남았다). 값은 싣지 않는다 · 앞의 고정 줄과 단독 소유자 표지를 뺀 자리만큼 **맨 뒤에**.
    const gone = r.droppedPending ? ` · 대기 중이던 ${String(r.droppedPending.requestedBy).slice(0, 64)} 의 승인 요청 무효` : '';   // 이 저장으로 기준이 바뀌어 사라진 요청(v3.141)
    const head = `2인 승인 ${before.twoPerson ? '켬' : '끔'}→${next.twoPerson ? '켬' : '끔'} · 시도 상한 계정 ${next.perAccountTries}/서버 ${next.perTargetTries} · 단계 ${next.waves.join('/')}${gone}`;
    audit(req, r.soleOwner ? '비밀번호 일괄 변경 설정 저장(약화 · 단독 소유자 — 승인 없이 적용)' : '비밀번호 일괄 변경 설정 저장', 'pwrotate', settingsAuditDetail(head, S.changedKeysText, before, next, sole, r.soleOwner ? r.weak.map((c) => S.WEAKEN_TEXT[c] || c) : []));
    res.json({ ok: true, applied: true, settings: next, ...(r.droppedPending ? { droppedPending: r.droppedPending } : {}), ...(r.soleOwner ? { soleOwner: true, note: '단독 소유자 — 승인 없이 적용', weak: r.weak.map((code) => ({ code, text: S.WEAKEN_TEXT[code] || code })) } : {}) });
  }));
  adminRouter.post('/pwrotate/settings/approve', ...gateOtp, pwSafe(async (req, res) => {
    const S = await import('../../pwrotate/settings.js');
    const { digest } = PRE_OTP['post /pwrotate/settings/approve'](req);
    const before = S.loadSettings();
    const r = S.approveSettings({ by: who(req), digest, requesterOk: ownerReady });
    audit(req, '비밀번호 일괄 변경 설정 약화 — 승인 · 적용', 'pwrotate', settingsAuditDetail(`요청 ${String(r.requestedBy).slice(0, 64)} · 2인 승인 ${before.twoPerson ? '켬' : '끔'}→${r.settings.twoPerson ? '켬' : '끔'}`, S.changedKeysText, before, r.settings, '', r.weak.map((c) => S.WEAKEN_TEXT[c] || c)));
    res.json({ ok: true, applied: true, settings: r.settings });
  }));
  // 취소도 본인 OTP(멈추는 방향이지만 라우트 규약 — OTP 없는 쓰기를 늘리지 않는다). 승인할 사람이 다른 사람의 요청을 거절하는 길이기도 하다.
  adminRouter.post('/pwrotate/settings/approval-cancel', ...gateOtp, pwSafe(async (req, res) => {
    const S = await import('../../pwrotate/settings.js');
    const r = S.cancelSettingsRequest(PRE_OTP['post /pwrotate/settings/approval-cancel'](req).digest);
    audit(req, '비밀번호 일괄 변경 설정 약화 — 승인 요청 취소', 'pwrotate', r.cancelled ? '' : r.changed ? '화면에서 본 요청이 아님 — 취소하지 않음' : '대기 중인 요청 없음');
    res.json({ ok: true, ...r });
  }));

  /* ── 대상 ── */
  adminRouter.get('/pwrotate/targets', ...gate, pwSafe(async (req, res) => {
    const kind = req.query.kind === undefined || req.query.kind === '' ? 'os' : req.query.kind;
    if (!['os', 'esxi', 'idrac'].includes(kind)) throw bad('대상 종류(kind)는 os · esxi · idrac 가운데 하나입니다');   // 모르는 종류를 말없이 OS 목록으로 답하지 않는다
    const { targetsWithStatus } = await import('../../pwrotate/views.js');
    res.json({ ok: true, kind, ...(await targetsWithStatus(kind)) });
  }));
  /* 정책 준수 현황 — 서버마다 이 포탈이 난수 비밀번호로 바꾼 기록(읽기 전용 · 값 없음) */
  adminRouter.get('/pwrotate/policy', ...gate, pwSafe(async (req, res) => {
    const kind = ['os', 'esxi', 'idrac'].includes(req.query.kind) ? req.query.kind : 'os';
    const V = await import('../../pwrotate/policyView.js');
    res.json({ ok: true, kind, ...(await V.policyRows(kind)) });
  }));
  adminRouter.get('/pwrotate/policy/export', ...gate, csvPerm, pwSafe(async (req, res) => {
    const kind = ['os', 'esxi', 'idrac'].includes(req.query.kind) ? req.query.kind : 'os';
    const V = await import('../../pwrotate/policyView.js'); const v = await V.policyRows(kind); const csv = await V.policyCsv(v);
    const { KIND_LABEL } = await import('../../pwrotate/targets.js'); audit(req, '비밀번호 정책 준수 현황 내보내기(CSV · 비밀 없음)', 'pwrotate', `${KIND_LABEL[kind] || '서버 OS'} ${v.rows.length}대`);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="password-policy-${kind}-${todayStamp()}.csv"`);
    res.set('Cache-Control', 'no-store');
    res.send(csv);
  }));
  adminRouter.get('/pwrotate/extra-targets', ...gate, pwSafe(async (req, res) => { const V = await import('../../pwrotate/views.js'); res.json({ ok: true, rows: await V.listExtra() }); }));
  adminRouter.post('/pwrotate/extra-targets', ...gateOtp, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    await PRE_OTP['post /pwrotate/extra-targets'](req);
    const { names, ...r } = await V.addExtra(req.body?.servers);
    audit(req, '비밀번호 변경 대상(물리 서버) 추가', 'pwrotate', `${r.added}대 · ${namesText(names)}`);
    res.json({ ok: true, ...r });
  }));
  adminRouter.delete('/pwrotate/extra-targets/:id', ...gateOtp, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    const { name, ...r } = await V.removeExtra(idOf(req));
    if (!r.removed) return res.status(404).json({ ok: false, reason: '없는 추가 대상입니다 — 지운 것이 없습니다' });   // v3.116 D11: 없는 id 에도 200 + '삭제' 감사가 남았다
    audit(req, '비밀번호 변경 대상(물리 서버) 삭제', idOf(req), name);
    res.json({ ok: true, ...r });
  }));
  adminRouter.post('/pwrotate/marks', ...gateOtp, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    await PRE_OTP['post /pwrotate/marks'](req);
    const r = await V.setMark(req.body?.key, { kind: req.body?.kind, laps: req.body?.laps, by: who(req) });
    const { kind, laps } = req.body || {};   // 형식은 위(PRE_OTP)에서 봤다 — 보낸 칸만 적는다(v3.141 C9: LAPS 표지를 바꿔도 '종류 -' 로만 적혔다)
    audit(req, '비밀번호 변경 대상 지정', String(req.body?.key || '').slice(0, 120), r.cleared === false ? '지정이 없던 서버 — 바꾼 것 없음'
      : [kind === undefined ? '' : kind ? `종류 ${kind}` : '종류 지정 풂', laps === undefined ? '' : laps === true ? 'LAPS 관리로 지정' : laps === false ? 'LAPS 아님으로 지정' : 'LAPS 지정 풂'].filter(Boolean).join(' · '));
    res.json(r);
  }));

  /* ── 회차 ── */
  adminRouter.post('/pwrotate/ops', ...gateOtp, pwSafe(async (req, res) => {
    const [O, { methodText }] = await Promise.all([import('../../pwrotate/ops.js'), import('../../pwrotate/policyView.js')]);
    await PRE_OTP['post /pwrotate/ops'](req);   // 형식(v3.118 — OTP 앞에서도 같은 검사). 금고 · 대상 목록을 읽는 검사는 아래(OTP 뒤)
    // OTP 는 이미 썼다(gateOtp) — 화면은 status 의 key 로 이 상태를 미리 알고 만들기 버튼을 잠근다
    const k = await vaultState(true);
    if (!k.ok) return res.status(k.code === 'passwords-need-encryption' ? 409 : 503).json({ ok: false, reason: k.reason || '암호화 키가 준비되지 않아 회차를 만들 수 없습니다(새 값을 안전하게 기록할 수 없습니다).', code: k.code === 'passwords-need-encryption' ? k.code : VAULT_503 });
    const b = req.body || {};
    const r = await O.createOp({ campaign: b.campaign, kind: b.kind, title: b.title, scope: b.scope, method: b.method, rule: b.rule, singleScope: b.singleScope, accounts: b.accounts, candidates: b.candidates, pilotCount: b.pilotCount, splitShared: b.splitShared, requestId: b.requestId }, { by: who(req) });
    if (!r.reused) audit(req, '비밀번호 일괄 변경 회차 만들기', r.id, `대상 ${r.targets}대(바꿀 수 있는 ${r.usable}대) · 후보 ${r.candidates}개 · 방식 ${methodText(b.method)}${r.folderUnknown ? ` · 폴더 위치를 모르는 VM ${r.folderUnknown}대는 넣지 않음` : ''} · 작전 ${String(b.campaign || '').slice(0, 60)}${r.splits ? ' · 공통 계정 서버는 바꾸기 직전에 자기 비밀번호로 나눔' : ''}`);   // 다시 보낸 요청은 새로 만든 것이 없다
    res.json({ ok: true, ...r });
  }));
  adminRouter.get('/pwrotate/ops/:id', ...gate, pwSafe(async (req, res) => {
    const [O, R] = await Promise.all([import('../../pwrotate/ops.js'), import('../../pwrotate/runner.js')]);
    await R.recover();
    res.set('Cache-Control', 'no-store');
    const op = await O.opView(idOf(req)); await nextLoopTurn();   // 창마다 4초에 한 번 읽는다 — 두 셈을 한 덩어리로 잇지 않는다
    res.json({ ok: true, op: { ...op, verify: await R.verifiable(await O.opRow(op.id)), running: R.isRunning(op.id) } });
  }));
  adminRouter.get('/pwrotate/ops/:id/targets', ...gate, pwSafe(async (req, res) => {
    const O = await import('../../pwrotate/ops.js');
    await O.opRow(idOf(req));
    res.json({ ok: true, rows: await O.listOpTargets(idOf(req)) });
  }));
  // 닫기 · 취소 확인 창이 보이는 수(v3.118) — 거둘 예정 값 · 결과 모름/확인 필요로 남는 서버. 값 · 지문 · 계정 이름 없음 · 아무것도 바꾸지 않는다(조회).
  adminRouter.get('/pwrotate/ops/:id/close-preview', ...gate, pwSafe(async (req, res) => {
    const O = await import('../../pwrotate/ops.js');
    res.json({ ok: true, ...(await O.closePreview(idOf(req))) });
  }));
  adminRouter.post('/pwrotate/ops/:id/precheck', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const f = PRE_OTP['post /pwrotate/ops/:id/precheck'](req);
    const r = await R.startPrecheck(idOf(req), { keys: f.keys, all: f.all });
    audit(req, '비밀번호 변경 사전 점검 시작', idOf(req), startedText(r, '(읽기 전용)'));
    res.json({ ok: true, started: r.started, stuck: r.stuck });
  }));
  adminRouter.post('/pwrotate/ops/:id/plan', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const f = PRE_OTP['post /pwrotate/ops/:id/plan'](req);
    const r = await R.makePlan(idOf(req), { secret: f.secret, seed: f.seed, single: f.single }, { by: who(req) });
    // 거절이면 화면 꼴로(D1 — 지금 값과 같아 거절이면 요약 줄의 수를 붙인다. 수는 러너가 판정과 같은 읽기에서 센 것이다 — 여기서 따로 세지 않는다)
    const out = r.ok ? r : planFailView(r, (await import('../../pwrotate/policy.js')).ISSUE_TEXT['same-as-current']);
    const typed = !r.ok && !r.failureCount;   // 넣은 비밀 문구 · 씨앗 · 단일 값 자체의 문제(서버마다의 기준 미달이 아니다 — v3.141 반증 E-22: '기준 미달 0건' 으로 남았다)
    audit(req, r.ok ? '비밀번호 변경 새 값 만들기(원장 선기록)' : out.sameValue ? '비밀번호 변경 새 값 만들기 거절(지금 값과 같음)' : typed ? '비밀번호 변경 새 값 만들기 거절(넣은 값의 문제)' : '비밀번호 변경 새 값 만들기 실패(기준 미달)', idOf(req),
      r.ok ? `서버 ${r.servers}대 · 값 ${r.values}개${r.values ? ` · 길이 ${r.lengths.min}~${r.lengths.max}` : ''}${r.excluded ? ` · 다른 회차가 잡고 있어 뺀 서버 ${r.excluded}대` : ''}` : out.sameValue ? `지금 값과 같음 ${out.sameValue.values}건 · 아무것도 기록하지 않음` : typed ? '비밀 문구 · 씨앗 · 단일 비밀번호가 조건에 맞지 않음 · 아무것도 기록하지 않음' : `기준 미달 ${r.failureCount}건`);
    res.status(r.ok ? 200 : 400).json(out);
  }));
  adminRouter.get('/pwrotate/ops/:id/wave-preview', ...gate, pwSafe(async (req, res) => {
    const [R, A, D] = await Promise.all([import('../../pwrotate/runner.js'), import('../../pwrotate/approval.js'), import('../../pwrotate/db.js')]);
    const { pv, shared, until } = await R.previewShown(idOf(req), { corps: corpsQuery(req.query.corps) });   // 승인 요청이 기다리는 동안에는 그 요청의 것
    const byCorp = new Map(); for (const t of pv.rows) byCorp.set(t.corp, (byCorp.get(t.corp) || 0) + 1);   // 법인 칸은 사람이 적은 글자일 수 있다 — 객체의 기본 속성 이름(constructor …)이어도 제대로 센다
    const ask = A.approvalNeed(await D.pwDb(), pv.op, pv);   // 시작할 때와 같은 판정(runner.startWave)
    // 공통 계정으로 붙는 서버 수(값 없음) — 내부 칸 둘(held · total)만 빼고 그대로 싣는다(이름을 옮겨 적다 화면과 어긋났다)
    const approvalGap = await R.approvalGapOf(pv, { requesterOk: ownerReady, shared }); if (shared) { delete shared.held; delete shared.total; }
    // count = 이 단계의 대수(보내지 않을 서버 포함 — 시작이 본 단계와 견주는 수) · outside · stuck = 그 가운데 지금 허용 시간 밖 · 보낼 곳이 없어 보내지 않을 서버(없으면 null) · none = 보낼 수 있는 서버가 없다 · passed = 그래서 이번에 건너뛴 법인
    const held = R.blockedOf(pv.op.cfg.settings, pv.rows, pv.stuck, until);
    res.json({ ok: true, wave: pv.wave, resume: pv.resume, isLast: pv.isLast, lastWave: pv.lastWave, count: pv.rows.length, ...held, passed: pv.passed, others: pv.others, behind: pv.behind || 0, elsewhere: pv.elsewhere || 0, byCorp: Object.fromEntries(byCorp), keys: pv.rows.slice(0, 500).map((t) => t.key), needApproval: ask.need, approvalWhy: A.approvalWhyText(ask), approvalGap, ackDigest: R.ackNeed(await D.pwDb(), pv.op, pv).digest, shared });
  }));
  adminRouter.post('/pwrotate/ops/:id/wave', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const f = PRE_OTP['post /pwrotate/ops/:id/wave'](req);
    const r = await R.startWave(idOf(req), { by: who(req), corps: f.corps, keys: f.keys, ackAttention: f.ackAttention, ackDigest: f.ackDigest, seen: f.seen, splitShared: f.splitShared });
    audit(req, r.needApproval ? '비밀번호 변경 단계 승인 요청' : '비밀번호 변경 단계 시작', idOf(req), `단계 ${r.wave} · ${r.needApproval ? `${r.count}대 · ${r.why === 'last' ? '전체 단계' : '승인 없이 바꾼 서버가 정한 비율을 넘음'}` : startedText(r)}${r.turnedOn ? ' · 공통 계정 나누기 켬' : ''}${splitAudit(r)}${f.ackAttention ? ' · 확인 필요 서버를 살펴봤다고 표시함' : ''}`);
    res.json({ ok: true, needApproval: !!r.needApproval, wave: r.wave, count: r.needApproval ? r.count : r.started, outside: r.outside || 0, stuck: r.stuck || 0 });
  }));
  adminRouter.post('/pwrotate/ops/:id/approve', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const { digest } = PRE_OTP['post /pwrotate/ops/:id/approve'](req);
    const r = await R.approveWave(idOf(req), { by: who(req), digest, requesterOk: ownerReady });
    audit(req, '비밀번호 변경 단계 승인 · 시작', idOf(req), `단계 ${r.wave} · ${startedText(r)}${splitAudit(r)} · 요청 ${String(r.requestedBy || '').slice(0, 64)}`);
    res.json({ ok: true, wave: r.wave, count: r.started, outside: r.outside || 0, stuck: r.stuck || 0 });
  }));
  adminRouter.post('/pwrotate/ops/:id/approval-cancel', ...gate, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.cancelApproval(idOf(req), { digest: seenDigest(req), by: who(req) });   // 대기 중인 요청이 없거나 화면에서 본 것이 아니면 409 — 하지 않은 취소를 감사에 남기지 않는다
    audit(req, '비밀번호 변경 승인 요청 취소', idOf(req), `요청 ${String(r.requestedBy || '').slice(0, 64)}`);
    res.json({ ok: true });
  }));
  adminRouter.post('/pwrotate/ops/:id/stop', ...gate, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const stopped = R.stopOp(idOf(req));
    if (stopped) audit(req, '비밀번호 변경 멈춤', idOf(req), '새 묶음을 보내지 않음');
    else await (await import('../../pwrotate/ops.js')).opRow(idOf(req));   // 없는 회차면 404 · 돌고 있지 않으면 한 일이 없으므로 감사 줄도 없다
    res.json({ ok: true, stopped });
  }));
  adminRouter.post('/pwrotate/ops/:id/verify', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const f = PRE_OTP['post /pwrotate/ops/:id/verify'](req);
    const r = await R.startVerify(idOf(req), { re: f.re, keys: f.keys });
    audit(req, f.re ? '비밀번호 변경 재검증 시작' : '비밀번호 변경 검증 시작(다시 보내지 않음)', idOf(req), startedText(r));
    res.json({ ok: true, started: r.started, stuck: r.stuck, waiting: r.waiting, moving: r.moving });
  }));
  adminRouter.post('/pwrotate/ops/:id/retry', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.retryTargets(idOf(req), PRE_OTP['post /pwrotate/ops/:id/retry'](req).keys);
    audit(req, '비밀번호 변경 미변경 서버 다시 대기로', idOf(req), `${r.reset}대`);
    res.json({ ok: true, ...r });
  }));
  adminRouter.post('/pwrotate/ops/:id/resolve', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const { key } = PRE_OTP['post /pwrotate/ops/:id/resolve'](req);
    await R.resolveUnchanged(idOf(req), key);
    audit(req, '비밀번호 변경 서버를 미변경으로 정리(사람 확인 — 서버에서 직접 확인했다고 표시)', idOf(req), key.slice(0, 120));
    res.json({ ok: true });
  }));
  adminRouter.post('/pwrotate/ops/:id/close', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const { cancel } = PRE_OTP['post /pwrotate/ops/:id/close'](req);
    let r = await R.closeOp(idOf(req), { cancel, willSync: !cancel });
    // v3.94: 닫을 때(취소 제외) 공통 계정 · iDRAC 스캔 대역 계정을 본다 — 단일 비밀번호 회차이고 그 계정을 쓰는 서버가 전부 같은 새 값으로 검증됐을 때만 갱신,
    //   아니면 건드리지 않고 낡게 된 수만 남긴다(값 · 지문 · 계정 이름 없음). 던지지 않는다(회차는 이미 닫혔다).
    let shared = null;
    if (!cancel && r?.ok !== false && r?.attentionLeft != null) {   // 이미 닫힌 회차를 다시 닫는 요청(attentionLeft 없음)에는 다시 돌리지 않는다
      const C = await import('../../pwrotate/credsync.js');
      shared = await C.syncSharedForOp(idOf(req), { by: who(req) });
      shared = { ...shared, note: C.sharedSyncNote(shared) };
      const left = Object.values(shared).some((x) => x?.updated > 0) ? await R.closeLeft(idOf(req)) : null;   // 공용 값을 갱신했으면 다시 센다(5B-2)
      if (left) r = { ok: true, attentionLeft: r.attentionLeft, ...left };
    }
    // 이미 닫힌 회차에 온 요청은 아무것도 바꾸지 않았다 — '닫기 … 0대' 로 적지 않는다(v3.141)
    if (r.already) audit(req, '비밀번호 변경 회차 닫기 요청 — 이미 닫힌 회차', idOf(req), `바꾼 것 없음(지금 상태 ${r.status === 'cancelled' ? '취소됨' : '닫힘'})`);
    else audit(req, cancel ? '비밀번호 변경 회차 취소' : '비밀번호 변경 회차 닫기', idOf(req), `확인 필요로 남은 서버 ${r.attentionLeft ?? 0}대${r.unsavedLeft ? ` · 바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버 ${r.unsavedLeft}대` : ''}${r.handLeft ? ` · 저장된 비밀번호를 직접 확인할 서버 ${r.handLeft}대` : ''}${shared?.note ? ` · ${shared.note}` : ''}`);
    res.json({ ...r, ...(shared ? { sharedSync: shared } : {}) });
  }));

  /**
   * 공통 계정 다시 판정(v3.118 한계 12) — **작전 단위**: 닫을 때의 판정(`syncSharedForOp`)은 그 회차가 직접 검증한 서버만 본다. 작전을 회차 여럿으로 나눠 돌리면
   *   마지막 회차를 닫을 때 앞 회차의 서버가 빠져 공통 계정이 갱신되지 않은 채 남을 수 있다 — 그 작전의 회차가 전부 닫힌 뒤 사람이 한 번 더 판정하게 한다.
   *   도는 회차가 있으면 판정 쪽이 거절 코드를 준다(여기서 넘겨짚지 않는다). 응답은 **수와 코드만**(값 · 지문 · 계정 이름 없음) · 본인 OTP · 감사.
   */
  adminRouter.post('/pwrotate/campaigns/rejudge', ...gateOtp, pwSafe(async (req, res) => {
    const C = await import('../../pwrotate/credsync.js');
    const { campaign } = PRE_OTP['post /pwrotate/campaigns/rejudge'](req);
    const r = rejudgeView(await C.rejudgeShared(campaign, { by: who(req) }));
    audit(req, r.ok ? '비밀번호 변경 공통 계정 다시 판정(작전 단위)' : '비밀번호 변경 공통 계정 다시 판정 거절', campaign, r.note || (r.ok ? `갱신 ${r.updated} · 건너뜀 ${r.skipped} · 실패 ${r.failed}` : '거절'));
    // 거절 코드 → 상태: 없는 작전 404 · 작전 이름 꼴 400 · 그 밖(열린 회차 · 도는 중 · 갱신 꺼짐 · 겹친 요청 · 내부 오류)은 409. 문구는 판정 쪽의 고정 문구(note)
    const status = r.ok ? 200 : r.code === 'not-found' ? 404 : r.code === 'bad-campaign' ? 400 : 409;
    res.status(status).json(r.ok ? r : { ...r, reason: r.note || '공통 계정을 다시 판정하지 못했습니다 — 이 작전의 회차가 전부 닫힌(또는 취소된) 뒤에 하세요.' });
  }));

  /* ── 원장 ── */
  adminRouter.get('/pwrotate/ledger', ...gate, pwSafe(async (req, res) => {
    const L = await import('../../pwrotate/ledger.js');
    res.set('Cache-Control', 'no-store');
    const names = await (await import('../../pwrotate/views.js')).corpNames();
    const l = await L.listLedger();
    // 총수 · 잘렸는지를 함께 준다(v3.141 — 예전에는 앞 2만 줄에서 말없이 끊겨, 화면이 그것을 '전체' 로 세었다)
    res.json({ ok: true, total: l.total, truncated: l.truncated, rows: l.rows.map((r) => ({ ...r, type: r.kind, corpName: names.get(r.corp) || r.corp || '법인 미지정' })) });
  }));
  adminRouter.get('/pwrotate/ledger/history', ...gate, pwSafe(async (req, res) => {
    const L = await import('../../pwrotate/ledger.js');
    const [key, account] = [String(req.query.key || '').slice(0, 300), String(req.query.account || '').slice(0, 64)];
    // dropped = 버린 · 밀려난 값의 목록(값 없음 — 언제 · 어느 회차가 · 왜 버렸는지 · 서버로 나간 적이 있는지). 화면이 여기서 고른 번호로 한 건씩 연다. 다 싣지 못하면 전체 수(droppedTotal)를 함께(말없이 자르지 않는다)
    const all = await L.listDropped(key, account, { limit: Infinity });
    res.json({ ok: true, rows: await L.ledgerHistory(key, account), dropped: all.slice(0, L.DROPPED_LIST_MAX), ...(all.length > L.DROPPED_LIST_MAX ? { droppedTotal: all.length } : {}) });
  }));
  adminRouter.post('/pwrotate/ledger/reveal', ...gateOtp, pwSafe(async (req, res) => {
    const [L, S] = await Promise.all([import('../../pwrotate/ledger.js'), import('../../pwrotate/settings.js')]);
    const { key, account, which, histId } = PRE_OTP['post /pwrotate/ledger/reveal'](req);
    // 'dropped' = 사람이 '미변경' 으로 정리했거나 회차를 닫으며 버린 예정 값(한 건 — 번호가 없으면 서버에 걸려 있을 법한 것) — 실제로는 서버에 들어가 있었던 경우의 복구 길. 같은 게이트 · 같은 감사.
    const dropped = which === 'dropped';
    const r = dropped ? await L.revealDropped(key, account, { by: who(req), histId }) : await L.revealValue(key, account, which, { by: who(req) });
    audit(req, r.ok ? '서버 비밀번호 열람(한 대)' : '서버 비밀번호 열람 실패', key, `계정 ${account} · ${which === 'cur' ? '현재 값' : which === 'prev' ? '이전 값' : dropped ? `버린 · 밀려난 값${r.ok ? `(이력 ${r.histId})` : ''}` : '변경 예정 값'}`);
    res.set('Cache-Control', 'no-store');
    if (!r.ok) return res.status(r.reason === 'not-found' ? 404 : 409).json({ ok: false, reason: r.reason === 'empty' ? (histId ? '그 번호의 버린 · 밀려난 값이 없습니다 — 이력을 다시 읽으세요' : '그 칸에 값이 없습니다') : r.reason === 'not-found' ? '원장에 없는 서버 · 계정입니다' : '값을 열지 못했습니다(암호화 키를 확인하세요)' });
    // 버린 값은 여럿일 수 있다 — 무엇을 열었는지(번호 · 때 · 회차 · 왜 버렸는지 · 나간 적)와 남은 수를 함께 답한다(값은 하나)
    const meta = dropped ? { histId: r.histId, event: r.event, ts: r.ts, opId: r.opId, sent: r.sent, laterVerified: r.laterVerified, others: r.others, othersSent: r.othersSent } : {};
    if (which === 'cur') Object.assign(meta, { phase: r.phase, stale: r.stale, ...(r.staleWhy ? { staleWhy: r.staleWhy } : {}) });   // 지금 서버의 값이 아닐 수 있는 까닭(ZE-4)
    res.json({ ok: true, value: r.value, hideAfterSec: S.loadSettings().revealSeconds, ...meta });
  }));
  /**
   * 씨앗 파생 값 재계산(v3.94) — 한 대 · 한 계정 · 본인 OTP · no-store · 감사. 사람이 씨앗을 **본문으로** 다시 넣는다(저장 · 로그 · 감사에 싣지 않는다).
   *   재료(비밀 아님 — 작전 이름 · 회차 번호 · 서버 번호 · 계정 · 종류 · 복잡도 기준)는 회차 · 대상에서 읽는다. 씨앗이 그 회차에 처음 넣은 것과 다르면(풀 수 없는 지문 대조) 값을 내지 않는다.
   *   회차는 서버가 찾는다 — 이 서버 · 계정의 값을 만든 회차 가운데 **그 씨앗을 넣었던 것**(`ledger.madeBy` · 3차 반증 ZE-1). 맞는 회차가 없으면 어느 회차들과 견줬는지 말한다. 본문의 `opId` 는 한 회차만 본다.
   *   원장을 못 열게 됐을 때(키 분실)의 복구 길이다 — 원장의 값을 읽지 않는다. `/ledger/reveal` 과 같은 게이트이고, 값을 싣는 세 번째 응답이다.
   */
  adminRouter.post('/pwrotate/ledger/rederive', ...gateOtp, pwSafe(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const f = await PRE_OTP['post /pwrotate/ledger/rederive'](req);   // 필수 칸 · 씨앗 길이(v3.118 — OTP 앞에서도 같은 검사). 회차 · 대상 · 지문을 읽는 검사는 아래(OTP 뒤)
    const { deny, ...r } = await rederiveOne(f);
    if (deny) { audit(req, '서버 비밀번호 재계산 실패(씨앗 파생)', f.key, `계정 ${f.account} · ${deny.why}`); return res.status(deny.status).json({ ok: false, reason: deny.reason, ...codeOf503(deny) }); }
    const unsure = r.seedChecked ? '' : ' · 대조 못 함(지문 열쇠를 열 수 없음)';
    audit(req, '서버 비밀번호 재계산(씨앗 파생 · 한 대)', f.key, `계정 ${f.account} · 회차 ${r.op.id}${unsure}`);
    const S = await import('../../pwrotate/settings.js');
    res.json({ ok: true, ...r, hideAfterSec: S.loadSettings().revealSeconds });
  }));
  /** 위 라우트의 계산 — 값을 내거나 `deny`(상태 · 말 · 감사에 적을 까닭)로 거절한다. 따로 둔 까닭: 라우트 본문이 길면 `scripts/api-doc.mjs` 가 인자 목록을 읽지 못한다(3,000자). */
  async function rederiveOne({ key, account, seed, opId, plan }) {
    const [P, O, L, D] = await Promise.all([import('../../pwrotate/policy.js'), import('../../pwrotate/ops.js'), import('../../pwrotate/ledger.js'), import('../../pwrotate/db.js')]);
    const db = await D.pwDb();
    const ids = opId ? [opId] : L.madeBy(db, key, account, { plan });
    const deny = (status, reason, why) => ({ deny: { status, reason, why } });
    if (!key || !account || !ids.length) return deny(404, '이 서버 · 계정의 값을 만든 회차를 찾지 못했습니다', '회차 없음');
    const all = []; for (const id of ids) all.push(await O.opRow(id));
    const names = (list) => `${list.slice(0, 3).map((o) => `‘${[o.campaign, o.title].filter(Boolean).join(' · ') || o.id}’`).join(' · ')}${list.length > 3 ? ` 외 ${list.length - 3}개` : ''}`;
    const derived = all.filter((o) => o.cfg?.method === 'derive');
    if (!derived.length) return deny(409, `씨앗 파생 방식으로 만든 회차가 아닙니다 — ${names(all)}`, '방식 다름');
    const mine = derived.map((o) => ({ op: o, t: db.get('SELECT kind, accounts FROM op_targets WHERE op_id = ? AND key = ?', o.id, key) })).filter((x) => x.t);
    if (!mine.length) return deny(404, '그 회차의 대상이 아닌 서버입니다', '대상 아님');
    // 씨앗 대조 — 회차가 처음 받은 씨앗의 지문(풀 수 없다). 지문이 없는 회차(새 값을 만들기 전)는 대조할 것이 없어 거절한다
    //   지문 열쇠(meta.fpKey)는 볼트 키로 봉인돼 있다 — **키를 잃으면 대조할 수 없다**(반증 v3.94-5 재현: 이 기능이 약속한 바로 그 상황에서 던졌다).
    //   그때는 대조 없이 계산하고 `seedChecked:false` 로 알린다: 답은 본문의 씨앗과 비밀이 아닌 재료만으로 나오므로 틀린 씨앗은 틀린 값을 낼 뿐 원장의 무엇도 새지 않는다.
    //   대조할 수 없으면 회차도 가릴 수 없다 — 지금 값을 만든 회차(‘변경 예정 값’ 을 보고 있었으면 그 회차)의 것으로 계산하고, 어느 회차인지 답에 싣는다.
    const ready = mine.filter((x) => x.op.cfg.secretFp);
    if (!ready.length) return deny(400, '이 회차는 아직 새 값을 만들지 않았습니다 — 대조할 씨앗 기록이 없습니다', '씨앗 기록 없음');
    let fpOk = true; let hit = null;
    try { for (const x of ready) if ((await L.fingerprint(`${x.op.id}\n${seed}`)) === x.op.cfg.secretFp) { hit = x; break; } }
    catch (e) { if (e?.code !== 'PW_FPKEY_UNREADABLE') throw e; fpOk = false; hit = ready[0]; }
    if (!hit) return deny(400, `이 서버 · 계정의 새 값을 만든 회차(${names(ready.map((x) => x.op))})에 넣었던 씨앗과 다릅니다 — 값을 계산하지 않았습니다`, `씨앗 불일치 · 견준 회차 ${ready.length}개`);
    const { op, t } = hit;
    // 값을 만들 때의 계정 표기로(Windows 는 이름의 대소문자를 가리지 않는다)
    const { accountKey } = await import('../../pwrotate/classify.js'); const id = (a) => accountKey(/windows$/.test(t.kind) ? 'windows' : '', a);
    const material = P.deriveMaterial({ campaign: op.campaign, opId: op.id, key, account: O.accountNames(t.accounts).find((a) => id(a) === id(account)) ?? account, kind: t.kind, complexity: op.cfg.settings?.complexity });
    const d = P.rederivePassword(seed, material);
    if (d.issue) return deny(400, P.ISSUE_TEXT[d.issue] || '계산하지 못했습니다', '계산 실패');
    // 어느 회차의 값인지(YE-6 — 뒤에 다른 회차가 바꿨으면 지금 값이 아니다). 원장의 값은 열지 않는다: 이 회차의 예정 값(plan) · 마지막으로 검증한 회차의 값(cur) · 그 회차에서 검증된 적이 없는 값(never — 취소했거나 ‘미변경’ 으로 정리함) · 그 밖(old)
    const planned = db.get('SELECT 1 AS x FROM ledger WHERE key = ? AND account = ? AND plan IS NOT NULL AND plan_op = ?', key, account, op.id);
    const last = db.get("SELECT op_id, event FROM ledger_hist WHERE key = ? AND account = ? AND event IN ('verified','cur-replaced') ORDER BY id DESC LIMIT 1", key, account);   // 뒤의 것 = 다른 값으로 들어가져 그 값이 현재 값이 됐다
    const was = db.get("SELECT 1 AS x FROM ledger_hist WHERE key = ? AND account = ? AND op_id = ? AND event = 'verified' LIMIT 1", key, account, op.id);
    const which = planned ? 'plan' : last?.event === 'verified' && last.op_id === op.id ? 'cur' : was ? 'old' : 'never';
    return { value: d.value, material, seedChecked: fpOk, op: { id: op.id, title: op.title || '', campaign: op.campaign, createdAt: op.created_at }, which, ...(which === 'cur' ? L.currentFacts(db, key, account) : {}) };
  }
  adminRouter.post('/pwrotate/ledger/offsite', ...gateOtp, pwSafe(async (req, res) => {
    const F = await import('../../pwrotate/offsite.js');
    await PRE_OTP['post /pwrotate/ledger/offsite'](req);
    const r = await F.exportLedger(req.body?.passphrase, { by: who(req) });
    audit(req, '비밀번호 원장 포탈 밖 사본 만들기(문구 봉인)', 'pwrotate', `${r.count}줄 · 버린 값 ${r.dropped}개 · 못 연 값 ${r.unreadable}개`);
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, count: r.count, unreadable: r.unreadable, dropped: r.dropped, fileName: `pwrotate-ledger-${todayStamp()}.sealed.json`, text: r.text });
  }));
  adminRouter.post('/pwrotate/ledger/offsite-test', ...gate, pwSafe(async (req, res) => {
    const F = await import('../../pwrotate/offsite.js');
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 16_000_000) : '';
    const r = await F.inspectBundle(text, req.body?.passphrase);
    audit(req, r.ok ? '비밀번호 원장 사본 복원 시험 통과' : '비밀번호 원장 사본 복원 시험 실패', 'pwrotate', r.ok ? `${r.count}줄` : '');
    res.set('Cache-Control', 'no-store');
    res.status(r.ok ? 200 : 400).json(r);
  }));

  /* ── 로그인 정보 종합 ── */
  adminRouter.get('/pwrotate/survey', ...gate, pwSafe(async (req, res) => { const V = await import('../../pwrotate/views.js'); res.json({ ok: true, rows: await V.surveyRows() }); }));
  adminRouter.get('/pwrotate/survey/export', ...gate, csvPerm, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    const rows = await V.surveyRows();
    audit(req, '로그인 정보 종합 내보내기(CSV · 비밀 없음)', 'pwrotate', `${rows.length}대`);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="login-survey-${todayStamp()}.csv"`);
    res.set('Cache-Control', 'no-store');
    res.send(V.surveyCsv(rows));
  }));

  /* ── AD 컴퓨터 목록 연결 ── */
  adminRouter.get('/pwrotate/ad', ...gate, pwSafe(async (req, res) => { const A = await import('../../pwrotate/ad.js'); res.json({ ok: true, links: await A.listLinks() }); }));
  adminRouter.put('/pwrotate/ad/:id', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    const b = req.body || {};
    await PRE_OTP['put /pwrotate/ad/:id'](req);
    // v3.116 D11: 법인은 등록부에 있는 vCenter id 만 — 없는 법인의 연결(읽기 계정 비밀번호 포함)이 저장됐다. 이미 있는 연결의 수정은 막지 않는다(등록부에서 빠진 법인의 연결을 고쳐 쓸 수 있게).
    if (!(await A.listLinks()).some((l) => l.corp === idOf(req))) await (await import('../../pwrotate/views.js')).assertCorp(idOf(req));
    const r = await A.saveLink(idOf(req), { url: b.url, baseDn: b.baseDn, bindDn: b.bindDn, domain: b.domain, password: b.password, ...(Object.hasOwn(b, 'caPem') ? { caPem: b.caPem } : {}) });
    audit(req, 'AD 컴퓨터 목록 연결 저장', idOf(req), `${String(b.url || '').slice(0, 120)}${r.droppedPassword ? ' · 주소 · 계정 · 인증서(CA)가 바뀌어 저장 비밀번호를 버림' : ''}`);
    res.json(r);
  }));
  adminRouter.delete('/pwrotate/ad/:id', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    if (!(await A.listLinks()).some((l) => l.corp === idOf(req))) return res.status(404).json({ ok: false, reason: '이 법인의 AD 연결이 없습니다 — 지운 것이 없습니다' });   // v3.116 D11
    await A.removeLink(idOf(req));
    audit(req, 'AD 컴퓨터 목록 연결 삭제', idOf(req));
    res.json({ ok: true });
  }));
  adminRouter.post('/pwrotate/ad/:id/sync', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    const r = await A.syncCorp(idOf(req));
    audit(req, r.ok ? 'AD 컴퓨터 목록 읽기' : 'AD 컴퓨터 목록 읽기 실패', idOf(req), r.ok ? `${r.count}대${r.complete ? '' : r.unreadable ? ` · 이름을 못 읽은 항목 ${r.unreadable}개(가입 여부 모름)` : ' · 끝까지 못 읽음'}` : String(r.reason || '').slice(0, 200));
    res.status(r.ok ? 200 : 502).json(r);
  }));
  adminRouter.get('/pwrotate/ad/:id/computers', ...gate, pwSafe(async (req, res) => { const A = await import('../../pwrotate/ad.js'); res.json({ ok: true, rows: await A.listComputers(idOf(req)) }); }));
}
