/**
 * pwrotate/ops.js — 회차(op)의 저장 · 조회 · 순수 판정(시도 예산 · 단계 대상 고르기 · 승인 표지).
 * 실행(접속)은 runner.js 가 한다 — 이 파일은 DB 와 계산만.
 *
 * 되돌리면 안 되는 규칙(설계 §4-1)
 *  · 회차는 만들 때 설정을 **사본으로** 갖는다(cfg.settings) — 진행 중인 회차의 2인 승인 · 시도 상한을 설정 변경으로 **풀 수 없다**. 조인 보호 설정은 이미 만든 회차에도 듣는다(`opRow` — 더 엄격한 쪽).
 *  · 기존 후보 값은 `op_cands` 에 **항상 봉인**해 둔다(전역 저장 정책과 무관 — vault.sealAlways). 회차를 닫으면 지운다.
 *  · 회차 비밀 문구 · 씨앗 · 단일 비밀번호는 저장하지 않는다(같은 값을 다시 넣었는지 대조할 지문만 — 풀 수 없다).
 *  · 넣을 조합은 **시도 예산** 안에서만 고른다. 한 번도 맞은 적 없는 (계정, 값)은 거부되면 다시 넣지 않는다(맞았던 값은 창마다 한 번). 자동 재시도 없음.
 *  · 응답에 값(비밀번호)을 싣지 않는다 — 지문도 응답에는 싣지 않는다(내부 대조용).
 */
import crypto from 'node:crypto';
import { pwDb, jparse, opError, opRowRaw } from './db.js';
import { sealAlways, openStrict } from './vault.js';
import { fingerprint, attemptState, currentValue, peerValue, madeElsewhere, accountSpelling, elsewhereIn, loggedInAs, TYPED, doubtPairs, NOT_STALE, OPEN_HOLD_SQL } from './ledger.js';
import { METHODS, SINGLE_SCOPES, normalizeRule, directoryAccountsIn, DIRECTORY_ACCOUNT_TEXT, accountListIssue, ACCOUNT_HINT, splitOn } from './policy.js';
import { ACCOUNT_RE } from './linux.js';
import { WIN_ACCOUNT_RE } from './windows.js';
import { TERMINAL, STATES, SETTLED_SKIP, summarize, accountKey, uniqAccounts } from './classify.js';
import { loadSettings, readableSettings, guardSettings, LIMITS } from './settings.js';
import { approvalOf, approvalPending, isExtraKey, isTyped } from './approval.js';
import { loadTargets, filterTargets, movedVms, movedHosts, normHost, sameExec, OS_KINDS } from './targets.js';
import { saveRecs, peersOf, relatedIn, relatedOf, nearOf, hintOf, kinAmong, kinOfAll, sharesName } from './records.js';
import { sameAcct, SU_ROOT } from './holds.js';
import { createYielder, nextLoopTurn } from '../util/timeSlice.js';
import { unsavedView, unsavedSummary, withNotes } from './unsaved.js';
import { sameIpNow } from './storeEntry.js';
import { storeUse } from './credsync.js';
import { demoChannelsInUse } from './demoMode.js';

export const OP_KINDS = Object.freeze(['os', 'esxi', 'idrac']);
/**
 * 포탈에 **공통 계정 저장처가 있는** 회차 종류(v3.118 2차 R4) — 닫을 때의 갱신 · 작전 단위 다시 판정(`credsync`)이 보는 종류와 같다(ESXi 는 저장하는 곳이 없다 · 시험이 credsync 소스와 대조한다).
 *   화면은 `opView().sharedStore` 로만 '공통 계정 다시 판정…' 을 연다(종류 이름을 화면에 박지 않는다).
 */
export const SHARED_STORE_KINDS = Object.freeze(['os', 'idrac']);
/**
 * 그 가운데 **작전 단위 다시 판정(`credsync.rejudgeShared`)으로 실제 갱신될 수 있는** 종류(v3.118 3차 F5) — 다시 판정은 '닫는 회차' 가 없어 로그인 확인 없이 쓰는 저장처를
 *   전부 건너뛴다(`credsync` 의 `blindOk` — iDRAC 스캔 대역 · iDRAC 공통 계정 · 게스트 공용 값). 로그인 확인을 거쳐 쓰는 저장처(OS 공통 계정 — `saveAccountChecked`)가 있는 종류만 여기 든다.
 *   iDRAC 회차에 '다시 판정…' 단추를 보이면 눌러도 늘 '건너뜀' 이다 — 화면은 `opView().sharedRejudge`(아래 `rejudgeOf` — 방식까지 본다)로만 단추를 연다(시험이 credsync 소스의 판정과 대조한다).
 */
export const REJUDGE_KINDS = Object.freeze(['os']);
export const MAX_CANDS = 5;
const DEFAULT_PILOT = 5;   // 시험 대수를 적지 않은 요청
export const MAX_TARGETS = 20_000;
const ACTIVE = "('idle','running','paused')";
const now = () => Date.now();
const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
export { opError };

/* ── 만들기 ─────────────────────────────────────────────────────────────── */

/**
 * 범위 정제. **지정하지 않은 칸(없음 · undefined · null)만 '전체'** 다 — 칸이 왔는데 형이 틀리거나 일부가 정제에서 떨어지면 거절한다(v3.116 점검 D1).
 * 예전에는 그런 칸이 말없이 빈 목록이 되어 '범위 없음 = 전 대상' 으로 회차가 만들어졌다(고른 서버 목록의 형이 틀리면 전 대상 회차).
 *  · 목록 칸(vcenterIds · kinds · keys): 배열이어야 하고, 항목은 전부 빈칸 아닌 글자 · 형식 · 상한 안이어야 한다(하나라도 떨어지면 400 — 일부만으로 만들지 않는다).
 *    빈 배열은 vcenterIds · kinds 에서는 '가리지 않음'(화면이 그렇게 보낸다), **keys 에서는 '고른 서버 없음' 이라 거절**한다.
 *  · kinds 는 OS 회차에서만(다른 종류의 회차에 값이 오면 거절) · ad 는 any · joined · unjoined · folder 는 { vcenterId, path } 글자.
 *  · **모르는 칸도 거절**한다(v3.141 H20 — 재현: 칸 이름을 한 글자 틀리면(`vcenterId` · `key`) 그 칸이 없는 것으로 읽혀 전 대상 회차가 됐다).
 */
const KEY_RE = /^[A-Za-z]{1,8}:[^\s]{1,280}$/;
const SCOPE_FIELDS = new Set(['vcenterIds', 'kinds', 'keys', 'ad', 'folder']);
function normalizeScope(input, kind) {
  const bad = (what) => opError(400, `범위의 ${what} 값이 올바르지 않습니다 — 회차를 만들지 않았습니다(범위를 다시 고르세요)`, { code: 'bad-scope' });
  if (input == null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) throw bad('형식');
  if (Object.keys(input).some((k) => !SCOPE_FIELDS.has(k))) throw bad('칸 이름');
  const given = (v) => v !== undefined && v !== null;
  const arr = (v, what, max, ok) => {
    if (!given(v)) return [];
    if (!Array.isArray(v) || v.length > max) throw bad(what);
    for (const x of v) if (typeof x !== 'string' || !x.trim() || x.length > 300 || (ok && !ok(x.trim()))) throw bad(what);
    return [...new Set(v.map((x) => x.trim()))];
  };
  if (given(input.keys) && Array.isArray(input.keys) && !input.keys.length) throw opError(400, '고른 서버가 없습니다 — 회차를 만들지 않았습니다', { code: 'bad-scope' });
  if (kind !== 'os' && given(input.kinds) && (!Array.isArray(input.kinds) || input.kinds.length)) throw bad('서버 종류(kinds — OS 회차에서만 씁니다)');
  if (given(input.ad) && !['any', 'joined', 'unjoined'].includes(input.ad)) throw bad('AD 가입 여부(ad)');
  const scope = {
    vcenterIds: arr(input.vcenterIds, '법인(vcenterIds)', 200),
    kinds: kind === 'os' ? arr(input.kinds, '서버 종류(kinds)', 4, (k) => OS_KINDS.includes(k)) : [],
    keys: arr(input.keys, '서버 목록(keys)', MAX_TARGETS, (k) => KEY_RE.test(k)),
    ad: input.ad === 'joined' || input.ad === 'unjoined' ? input.ad : 'any',
    folder: null,
  };
  if (given(input.folder)) {
    const f = input.folder;
    if (typeof f !== 'object' || Array.isArray(f) || typeof f.path !== 'string' || f.path.length > 1024 || typeof f.vcenterId !== 'string' || !f.vcenterId.trim() || f.vcenterId.length > 128) throw bad('폴더(folder)');
    scope.folder = { vcenterId: f.vcenterId.trim(), path: f.path };
  }
  return scope;
}

const BODY_FIELDS = new Set(['campaign', 'kind', 'title', 'scope', 'method', 'rule', 'singleScope', 'accounts', 'candidates', 'pilotCount', 'splitShared', 'requestId', 'otp']);
const ACCOUNT_FIELDS = new Set(['linuxLogin', 'winLogin', 'root', 'loginSelf', 'extra', 'device']);
/**
 * 회차 만들기 본문의 **형식 검사**(순수 — 대상 목록 · 설정 · 금고 · DB 를 읽지 않는다. v3.118). 틀리면 400 을 던지고, 맞으면 정리한 값을 돌려준다.
 *   판정은 이 함수 **하나**다: 라우트가 OTP 확인 앞에서 부르고(`PRE_OTP` — 형식이 틀린 요청에 1회용 OTP 를 쓰지 않게), `createOp` 도 첫 줄에서 같은 함수를 부른다
 *   (예전에는 같은 검사가 라우트와 createOp 에 두 벌 있었다 — 시험이 같은 입력으로 대조했지만 한쪽만 고치면 어긋났다). 값(후보)은 문구에 싣지 않는다.
 *   범위의 형식(`normalizeScope`)도 여기서 본다(v3.141 C11 — 예전에는 OTP 를 쓴 뒤에야 틀렸다고 했다). 상한을 넘은 값은 **자르거나 기본값으로 바꾸지 않고** 거절한다(C24 — 81자 이름이 80자로 잘려
 *   다른 작전이 됐고, 시험 대수 0 이 5 가 됐다). 모르는 칸도 거절한다(반증 E-18 — `accounts.loginself:false` 한 글자 차이로 로그인 계정까지 바꾸는 회차가 됐다 · `otp` 는 라우트가 쓰는 칸이다).
 * @returns {{kind:string, campaign:string, title:string, method:string, rule:object|null, singleScope:string|null, accounts:object, candidates:string[], scope:object, pilotCount:number, requestId:string}}
 *   accounts = 본문의 계정 묶음(정리 전) · candidates = 빈 칸을 뺀 후보 · requestId = 같은 만들기를 다시 보낸 것인지 가리는 화면의 표지(없으면 '')
 */
export function createOpFormat(input = {}) {
  const b = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const noExtra = (o, known, at) => { const k = Object.keys(o).find((x) => !known.has(x)); if (k !== undefined) throw opError(400, `모르는 칸이 있습니다(${at}${k.slice(0, 40)}) — 칸 이름을 확인하세요. 회차를 만들지 않았습니다`, { code: 'bad-input' }); };
  noExtra(b, BODY_FIELDS, '');
  // 글자 칸에 배열 · 객체가 오면 글자로 바꿔 받지 않는다(v3.116 점검 D12 — `String(['a'])` 는 'a' 다)
  for (const [k, label] of [['campaign', '작전 이름'], ['title', '제목'], ['kind', '회차 종류'], ['method', '새 비밀번호 방식'], ['singleScope', '단일 비밀번호 범위']]) {
    if (b[k] != null && typeof b[k] !== 'string') throw opError(400, `${label} 칸의 형식이 올바르지 않습니다(글자여야 합니다)`, { code: 'bad-input' });
  }
  const kind = OP_KINDS.includes(b.kind) ? b.kind : null;
  if (!kind) throw opError(400, '회차 종류(os · esxi · idrac)를 고르지 않았습니다');
  const campaign = String(b.campaign ?? '').trim();
  if (!/^[^\s][^\r\n\t]{1,79}$/.test(campaign)) throw opError(400, '작전 이름은 2~80자여야 합니다');
  const title = String(b.title ?? '').trim();
  if (title.length > 120) throw opError(400, '제목은 120자까지입니다 — 회차를 만들지 않았습니다', { code: 'bad-input' });
  const requestId = b.requestId ?? '';
  if (requestId !== '' && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(requestId))) throw opError(400, '요청 표지(requestId)의 형식이 올바르지 않습니다 — 회차를 만들지 않았습니다', { code: 'bad-input' });
  const pilotCount = b.pilotCount ?? DEFAULT_PILOT;
  if (!Number.isInteger(pilotCount) || pilotCount < 1 || pilotCount > LIMITS.pilotMax) throw opError(400, `시험 변경 대수는 1~${LIMITS.pilotMax} 사이의 정수여야 합니다 — 회차를 만들지 않았습니다`, { code: 'bad-input' });
  const method = METHODS.includes(b.method) ? b.method : null;
  if (!method) throw opError(400, '새 비밀번호 방식을 고르지 않았습니다');
  // 공통 계정으로 붙는 서버를 전용 비밀번호로 나눈다(splitShared.js) — 단일 비밀번호는 나누지 않는다(닫을 때 공통 계정의 값을 그대로 갱신한다). 말없이 무시하지 않는다
  if (b.splitShared != null && typeof b.splitShared !== 'boolean') throw opError(400, '공통 계정 나누기(splitShared) 칸의 형식이 올바르지 않습니다', { code: 'bad-input' });
  if (b.splitShared === true && method === 'single') throw opError(400, SPLIT_SINGLE_TEXT, { code: 'bad-input' });
  let rule = null;
  if (method === 'compose') { const n = normalizeRule(b.rule || {}); if (!n.ok) throw opError(400, n.errors[0], { errors: n.errors }); rule = n.rule; }
  if (method === 'single' && b.singleScope && !SINGLE_SCOPES.includes(b.singleScope)) throw opError(400, '단일 비밀번호의 범위(법인마다 · 종류마다 · 전부)를 고르지 않았습니다 — 회차를 만들지 않았습니다', { code: 'bad-input' });
  if (b.accounts != null && (typeof b.accounts !== 'object' || Array.isArray(b.accounts))) throw opError(400, '계정 칸(accounts)의 형식이 올바르지 않습니다 — 회차를 만들지 않았습니다', { code: 'bad-input' });
  const a = b.accounts || {}; noExtra(a, ACCOUNT_FIELDS, 'accounts.');
  if ([a.root, a.loginSelf].some((v) => v != null && typeof v !== 'boolean')) throw opError(400, '바꿀 계정의 선택(root · 로그인에 쓴 계정)은 true/false 여야 합니다 — 회차를 만들지 않았습니다', { code: 'bad-input' });   // 'false' 라는 글자가 '바꾼다' 로 읽히지 않게
  // 디렉터리(도메인) 계정 꼴은 받지 않는다 — 틀린 후보가 도메인 쪽에 거부로 쌓여 그 계정이 도메인 전체에서 잠긴다(B10). 예전에는 말없이 걸러 기본 계정으로 대체했다.
  if ([a.linuxLogin, a.winLogin, a.extra].some((l) => directoryAccountsIn(l).length)) throw opError(400, DIRECTORY_ACCOUNT_TEXT);
  // 쓸 수 없는 이름 · 상한을 넘은 이름도 말없이 거르지 않는다(v3.141)
  if (kind === 'os') {
    for (const [k, label, ok, hint] of [['linuxLogin', 'Linux 로그인 계정', (x) => ACCOUNT_RE.test(x), ACCOUNT_HINT.linux], ['winLogin', 'Windows 로그인 계정', (x) => WIN_ACCOUNT_RE.test(x), ACCOUNT_HINT.windows], ['extra', '함께 바꿀 계정', (x) => ACCOUNT_RE.test(x) || WIN_ACCOUNT_RE.test(x), ACCOUNT_HINT.extra]]) {
      const bad = accountListIssue(a[k], { label, ok, max: LIMITS.accounts, hint });
      if (bad) throw opError(400, `${bad} — 회차를 만들지 않았습니다`, { code: 'bad-input' });
    }
    if (a.root === false && a.loginSelf === false && !(a.extra || []).some((x) => String(x ?? '').trim())) throw opError(400, '바꿀 계정이 없습니다 — root · 로그인에 쓴 계정 · 함께 바꿀 계정 가운데 하나는 골라야 합니다', { code: 'bad-input' });
  } else if (a.device != null && a.device !== '' && (typeof a.device !== 'string' || !ACCOUNT_RE.test(a.device.trim()))) {
    throw opError(400, `바꿀 계정의 이름이 쓸 수 없는 형식입니다 — ${ACCOUNT_HINT.linux}. 회차를 만들지 않았습니다`, { code: 'bad-input' });   // 예전에는 말없이 root 로 바꿨다
  }
  // 후보는 말없이 빼지 않는다(v3.116 점검 D12 — 256자 넘는 후보 · 줄바꿈이 든 후보가 조용히 빠져, 사람은 넣었다고 아는 값이 시도되지 않았다). 빈 칸만 건너뛴다. 문구에 값은 싣지 않는다.
  if (b.candidates != null && !Array.isArray(b.candidates)) throw opError(400, '기존 비밀번호 후보의 형식이 올바르지 않습니다(목록이어야 합니다)', { code: 'bad-input' });
  if (Array.isArray(b.candidates) && b.candidates.length > MAX_CANDS) throw opError(400, `기존 비밀번호 후보는 ${MAX_CANDS}개까지입니다`);
  const candidates = [];
  for (const [i, c] of (b.candidates || []).entries()) {
    if (c === '' || c == null) continue;
    if (typeof c !== 'string') throw opError(400, `기존 비밀번호 후보 ${i + 1}번의 형식이 올바르지 않습니다(글자여야 합니다)`, { code: 'bad-input' });
    if (c.length > 256) throw opError(400, `기존 비밀번호 후보 ${i + 1}번이 너무 깁니다(256자까지) — 회차를 만들지 않았습니다`, { code: 'bad-input' });
    if (/[\r\n\0]/.test(c)) throw opError(400, `기존 비밀번호 후보 ${i + 1}번에 줄바꿈 · 제어 문자가 있습니다 — 회차를 만들지 않았습니다`, { code: 'bad-input' });
    candidates.push(c);
  }
  return { kind, campaign, title, method, rule, singleScope: method === 'single' ? b.singleScope || 'corp' : null, accounts: a, candidates, scope: normalizeScope(b.scope, kind), pilotCount, requestId, splitShared: b.splitShared === true };
}
export const SPLIT_SINGLE_TEXT = '단일 비밀번호 회차는 공통 계정을 나누지 않습니다 — 모든 서버가 같은 새 값이면 회차를 닫을 때 공통 계정의 값이 갱신됩니다';

/** 겹쳐서 뺀 줄의 설명 — 먼저 등록된 서버와, 그쪽에서 바꾸는지(아니면 왜 함께 뺐는지). */
function dupText(r) {
  const who = s(r.dupName, 80) || r.dupOf;
  if (r.dupStuck) return `${r.dupClash ? '같은 주소로' : '같은 장비로'} 등록된 ‘${who}’ 의 실행 위치를 정하지 못해 함께 뺐습니다 — 담당 엣지를 확인하세요`;
  if (r.dupClash) return `같은 주소로 등록된 iDRAC 이 있습니다(${who}) — 서비스 태그나 법인이 서로 다르거나 적혀 있지 않아 같은 장비인지 알 수 없습니다. 등록을 확인하세요`;
  return `같은 서버가 먼저 등록돼 있습니다(${who}) — 그 서버 쪽에서 바꿉니다`;
}
/**
 * 회차 만들기. 대상 목록을 지금의 인벤토리로 굳히고(이후 인벤토리가 바뀌어도 이 회차의 대상은 그대로), 후보 값을 봉인해 둔다.
 * @param {object} input { campaign, kind, title, scope, method, rule, singleScope, accounts:{linuxLogin, winLogin, root, loginSelf, extra, device}, candidates:[string], pilotCount, splitShared, requestId }
 * @returns {Promise<{id:string, targets:number, usable:number, excluded:Record<string,number>, skipped:number, missingKeys:number, folderUnknown:number, candidates:number, splits:boolean, reused?:boolean}>}
 *   usable = 바꿀 수 있는 서버(제외 · 건너뜀이 아닌 것) · excluded = 제외 사유(코드)별 수 · missingKeys = 고른 서버 가운데 지금 목록에 없어 넣지 못한 수 ·
 *   folderUnknown = 폴더로 좁힌 회차에서 그 vCenter 의 VM 가운데 **폴더 위치를 몰라** 넣지 못한 수(나머지 조건은 맞는다 — v3.141 반증 D-10: 말없이 빠졌다) ·
 *   reused = 같은 사람이 같은 `requestId` 로 이미 만든 회차를 돌려준 것(응답을 받지 못해 다시 누름 — v3.141 F-23: 같은 서버를 잡은 회차가 둘 생겼다). 화면은 본문이 한 글자라도 달라지면 새 표지를 만든다.
 *     그 회차가 이미 닫혔거나 내용이 다르면 돌려주지 않고 거절한다(반증 C-16 재현: '만들었습니다' 라고 답하고 새로 넣은 후보 · 범위는 버렸다).
 */
export async function createOp(input = {}, { by = '', _targets = null } = {}) {
  // 형식(글자 칸 · 종류 · 작전 이름 · 방식 · 규칙 · 디렉터리 계정 꼴 · 후보 · 범위 · 시험 대수)은 `createOpFormat` 하나 — 라우트의 OTP 앞 검사와 같은 함수다
  const { kind, campaign, title, method, rule, singleScope, accounts: a, candidates: rawCands, scope, pilotCount: wantPilot, requestId, splitShared } = createOpFormat(input);
  const db = await pwDb(); const maker = s(by, 64);
  const reqFp = requestId ? await fingerprint(JSON.stringify([kind, campaign, title, method, rule, singleScope, a, rawCands, scope, wantPilot, splitShared])) : '';   // 후보가 든 글이라 지문만 남긴다(응답에도 싣지 않는다)
  const madeBefore = () => {
    const had = requestId ? db.get('SELECT id, status, cfg FROM ops WHERE req = ? AND created_by = ?', requestId, maker) : null; if (!had) return null;
    const cfg = jparse(had.cfg, {}); const over = ['done', 'cancelled'].includes(had.status);
    if (over || (cfg.reqFp && cfg.reqFp !== reqFp)) throw opError(409, `${over ? '앞서 이 요청으로 만든 회차가 이미 닫혔거나 취소됐습니다' : '앞서 이 요청으로 만든 회차와 내용이 다릅니다'} — 회차를 만들지 않았습니다. 다시 만들기를 누르세요`, { code: 'request-used' });
    return { id: had.id, ...cfg.made, splits: splitOn({ kind, cfg }), reused: true };
  };
  { const had = madeBefore(); if (had) return had; }

  const settings = readableSettings();   // 못 읽는 동안에는 만들지 않는다 — 기본값에는 허용 시간 창이 없다(v3.141 B13)
  const list = (v, re, d, family = '') => { const r = Array.isArray(v) ? uniqAccounts(family, v.map((x) => s(x, 40)).filter((x) => re.test(x))).slice(0, LIMITS.accounts) : []; return r.length ? r : uniqAccounts(family, d); };
  const device = s(a.device, 40);
  const accounts = {
    linuxLogin: list(a.linuxLogin, ACCOUNT_RE, settings.linuxLogin), winLogin: list(a.winLogin, WIN_ACCOUNT_RE, settings.winLogin, 'windows'),
    root: a.root !== false, loginSelf: a.loginSelf !== false,
    extra: Array.isArray(a.extra) ? [...new Set(a.extra.map((x) => s(x, 40)).filter((x) => ACCOUNT_RE.test(x) || WIN_ACCOUNT_RE.test(x)))].slice(0, LIMITS.accounts) : [],
    device, ...(device ? { deviceExact: true } : {}),   // 비움 = 장비마다 정한다(`deviceAccount`)
  };

  const loaded = _targets || await loadTargets(kind);
  // 없는 법인은 거절한다 — 고른 법인 가운데 하나를 말없이 빼고 만들지 않는다(v3.141 H20)
  const corps = new Set(loaded.rows.map((r) => r.corp)); for (const v of loaded.vcenters || []) corps.add(String(v.id));
  if ([...scope.vcenterIds, ...(scope.folder ? [scope.folder.vcenterId] : [])].some((id) => !corps.has(id))) throw opError(400, '고른 법인(vCenter)이 지금 목록에 없습니다 — 회차를 만들지 않았습니다(화면을 다시 읽고 고르세요)', { code: 'bad-scope' });
  const rows = filterTargets(loaded.rows, scope);
  const folderUnknown = scope.folder?.path && !scope.keys.length ? filterTargets(loaded.rows, { ...scope, folder: { ...scope.folder, path: '' } }).filter((r) => r.folderPath == null).length : 0;
  if (!rows.length) throw opError(400, `고른 범위에 대상이 없습니다${folderUnknown ? ` — 폴더 위치를 모르는 VM 이 ${folderUnknown.toLocaleString()}대 있습니다(이 폴더에 있는지 알 수 없어 넣지 않습니다)` : ''}`);
  if (rows.length > MAX_TARGETS) throw opError(400, `대상이 ${MAX_TARGETS.toLocaleString()}대를 넘습니다 — 법인을 나눠 회차를 만드세요`);
  const listed = scope.keys.length ? new Set(loaded.rows.map((r) => r.key)) : null; const missingKeys = scope.keys.filter((k) => !listed.has(k)).length;
  // 2인 승인이 켜진 회차의 시험 대수 상한(v3.93 점검 ④-1 재현: 시험 200대로 잡으면 승인 없이 200대를 바꿨다) — 대상의 일부만 시험이 되게 한다.
  const pilotCount = Math.min(wantPilot, pilotCap(rows.length, settings.twoPerson !== false));

  // 봉인은 트랜잭션 밖에서 먼저(실패하면 아무것도 쓰지 않는다)
  const cands = [];
  for (const v of rawCands) { const fp = await fingerprint(v); if (!cands.some((c) => c.fp === fp)) cands.push({ fp, sealed: sealAlways(v) }); }
  // 줄의 재료도 트랜잭션 밖에서 양보하며 만든다(v3.141 — 1만 대에서 145ms 를 한 덩어리로 막았다)
  const pause = createYielder(); const refs = []; const sameOf = sameAddressCorps(loaded.rows);
  for (const r of rows) {
    const { same, own } = sameOf(r);
    // reg · vcUuid · vcAddr · vmUuid · agent = 그때의 등록 번호와 접속처(v3.141 — 실행 직전의 담당 찾기 `targets.execNow` · 접속한 vCenter 의 대조 · 저장 계정 갱신이 쓴다. `agent` 칸이 있으면 v3.141 부터의 회차다)
    refs.push(JSON.stringify({ ...(same.length ? { same } : {}), ...(own ? { own: 1 } : {}), reg: r.reg || r.key, vcUuid: r.seat?.vcUuid || '', vcAddr: r.seat?.vcAddr || '', vmUuid: r.seat?.vmUuid || '', agent: r.agent || '', host: r.ip, port: r.port || 0, vcenterId: r.vcenterId, ...(r.guess ? { guess: 1 } : {}), moref: r.moref || '', esxHost: r.esxHost || '', family: r.family, ...(r.sshPort ? { sshPort: r.sshPort } : {}), ...(r.key.startsWith('vm:') && r.sameIp !== '?' ? { sameIp: r.sameIp || '' } : {}), hostName: r.hostName || r.name, account: r.account || '', folderPath: r.folderPath ?? null, corpName: r.corpName, alt: r.alt || '', twin: r.twin ? { ...twinView(r.twin), hostName: s(r.twin.hostName, 200) } : null }));   // twin — 같은 서버의 다른 통로(v3.118 · 칸은 항상 있다: 짝이 없으면 null — 실행기가 '칸 없음 = 옛 회차' 로 가른다)
    await pause();
  }

  const id = `op-${crypto.randomBytes(8).toString('hex')}`;
  const ts = now();
  // 범위로 거르기 **전** 이 종류의 법인별 대상 수(v3.141) — 승인 없이 바꿀 수 있는 수의 분모(`approvalNeed`). 회차를 잘게 나눠도 분모가 회차마다 작아지지 않게 회차에 적어 둔다.
  //   vCenter 에서 온 줄만 센다 — 사람이 등록한 줄(서버 등록부 · 추가 대상 · iDRAC)까지 세면 없는 서버를 등록해 승인 없이 바꿀 수 있는 대수를 늘릴 수 있다(재현: 반증 C-4 · 2차 YC-5)
  //   등록한 줄은 **로그인되는 것만** 따로 센다 — 여기서는 이 회차에 넣지 않은 줄의 번호만 법인마다 적어 두고(`ops.typed`), 그 가운데 점검에서 로그인된 것은 물을 때 센다(`approval.typedTotals`)
  //   법인 이름은 사람이 적은 글자일 수 있어 Map 에 센다(3차 반증 ZC-6 재현: 이름이 `constructor` 인 줄 하나로 상한이 '수가 아님' 이 되어 승인을 한 번도 묻지 않았다)
  const totals = new Map(); const others = new Map(); const mine = new Set(rows.map((r) => r.key));
  for (const r of loaded.rows) if (r.channel !== 'none') {
    if (!isTyped(r.kind)) totals.set(r.corp, (totals.get(r.corp) || 0) + 1);
    else if (!mine.has(r.key) && !sameOf(r).own) { const l = others.get(r.corp); if (l) l.push(r.key); else others.set(r.corp, [r.key]); }
    await pause();
  }
  const corpTotals = Object.fromEntries(totals); const typed = JSON.stringify(Object.fromEntries(others));
  await doubtPairs(await saveRecs(db, rows, loaded.rows));   // 이 기록 번호들이 어느 서버의 것인지 · 지금의 짝 — 회차 대상으로 적기 전에
  const holders = await openHolders(db, rows.map((r) => r.key));
  await nextLoopTurn();
  return db.tx(() => {
    const had = madeBefore(); if (had) return had;   // 같은 요청이 나란히 들어왔다 — 먼저 끝난 쪽을 돌려준다
    // 대상 수만큼 조회하지 않는다(2만 대 × 2문장이 이벤트 루프를 잡는다) — 두 문장으로 집합을 만들어 대조
    const { held, kin } = holders();
    const doneHere = campaignDoneKeys(db, campaign, accounts);
    const made = { targets: rows.length, usable: 0, excluded: {}, skipped: 0, missingKeys, folderUnknown, candidates: cands.length };
    const marks = rows.map((r) => {
      let state = 'pending'; let reason = ''; let detail = null;
      if (r.channel === 'none') { state = 'excluded'; reason = r.noChannel || 'no-channel'; if (r.dupOf) detail = s(dupText(r), 300); }
      else if (r.adDc === true) { state = 'excluded'; reason = 'domain-controller'; }          // AD 목록이 도메인 컨트롤러라고 한 서버
      else if (r.laps === true) { state = 'excluded'; reason = 'laps'; }
      else if (held.has(r.key)) { state = 'excluded'; reason = 'in-other-op'; detail = `열린 회차 ‘${held.get(r.key)}’ 에 들어 있습니다 — 그 회차를 닫은 뒤 새 회차를 만드세요`; }   // 어느 회차인지 적는다(v3.141 B9 — 예전에는 ‘다른 회차가 잡고 있음’ 뿐이라 어디를 닫아야 하는지 알 수 없었다)
      else if (kin.has(r.key)) { state = 'excluded'; reason = 'in-other-op'; detail = `열린 회차 ‘${kin.get(r.key)}’ 에 같은 서버일 수 있는 줄이 들어 있습니다(다른 번호나 앞 주소로 등록됨) — 그 회차를 닫은 뒤 새 회차를 만드세요`; }
      else if (doneHere.has(r.key) && doneHere.get(r.key)(r.family)) state = 'skipped';   // 같은 작전에서 바꿀 계정이 **전부** 변경 · 검증됨(일부만 바뀐 서버는 남은 계정을 바꾸러 다시 들어간다)
      if (state === 'pending') made.usable += 1; else if (state === 'skipped') made.skipped += 1; else made.excluded[reason] = (made.excluded[reason] || 0) + 1;
      return [state, reason, detail];
    });
    const cfg = { scope, method, rule, singleScope, accounts, pilotCount, splitShared, corpTotals, settings, made, ...(loaded.edges ? { edges: loaded.edges } : {}), ...(reqFp ? { reqFp } : {}), secretFp: null, plannedAt: null, reverifyAt: null, reverifiedAt: null };
    db.run('INSERT INTO ops (id, campaign, kind, scope, title, status, phase, wave, cfg, created_by, created_at, updated_at, req, typed, filled) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,2)',
      id, campaign, kind, scope.folder ? 'folder' : 'fleet', title, 'idle', 'created', -1, JSON.stringify(cfg), maker, ts, ts, requestId || null, typed);
    cands.forEach((c, i) => db.run('INSERT INTO op_cands (op_id, idx, account, fp, sealed) VALUES (?,?,?,?,?)', id, i, null, c.fp, c.sealed));
    rows.forEach((r, i) => db.run('INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ip, ref, ad, state, reason, detail) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, r.key, i, r.corp, r.exec, r.kind, r.channel, s(r.name), s(r.ip, 64), refs[i], r.ad || 'unknown', ...marks[i]));
    return { id, ...made, splits: splitOn({ kind, cfg }) };   // splits — 실제로 나누는 회차인가(감사 문구가 읽는다)
  });
}

/**
 * 사람이 등록한 서버(서버 등록부 · 추가 대상 — 종류가 bm-*)와 **주소가 같은 목록의 서버**가 속한 법인들(`[법인, 이름, 그 vCenter 의 고유 번호, 접속 주소]` — 그 줄의 `ref.same`). 등록한 줄의 법인 칸은 사람이 적은
 *   글자라, 그 이름만 믿으면 작은 법인의 VM 을 큰 법인 이름으로 넣어 승인 상한을(반증 C-4 재현), 다른 시간대의 법인 이름으로 넣어 허용 시간을(2차 반증 YC-6 재현) 피할 수 있었다. 쓰는 곳: `approval.bucketsOf` · `runner.corpsOf`.
 *  · 적힌 법인의 vCenter 가 그 주소의 서버를 알면 그 법인 하나만 적는다(다른 법인에 우연히 같은 사설 주소가 있어도). 그 밖에 적힌 법인이 이 목록에 들지는 않는다.
 *  · 그때 그 줄이 **그 VM 을 등록한 것**이면 `own`(`ref.own` — 승인 누계가 그 법인의 VM 한 대로 센다). 한 주소 뒤에 포트로 나뉜 물리 서버들일 수 있으면 아니다: SSH 포트가 22 가 아니거나, 같은 주소의 등록 줄이 더 있다
 *    (3차 반증 ZC-7 재현: 점프 서버 VM 의 주소로 등록한 물리 60대가 그 법인 VM 400대의 몫으로 세어져 승인 없이 모두 바뀌었다). 그 줄은 사람이 등록한 서버로도, 그 법인의 VM 으로도 센다.
 *  · 두 줄을 **서로 다른 엣지**가 맡으면 다른 서버다(엣지마다 자기 법인망을 본다 — `targets.sameUnit` 과 같은 생각). 빼지 않으면 사설 대역이 겹치는 두 법인의 멀쩡한 서버가, 두 법인의 허용 시간이 겹치지 않는다는 까닭으로 영영 바뀌지 않는다.
 *    하나는 중앙이 · 하나는 엣지가 맡으면 **적힌 법인이 그 대역(/24)을 실제로 쓸 때만** 다른 서버로 본다 — 근거는 그 법인의 vCenter 목록이다(사람이 적은 줄은 근거가 아니다). 이름의 첫 마디까지 같으면 같은 서버다.
 *      · 가르지 않으면: 본사의 물리 서버가, 주소가 겹친 폴란드 법인의 VM 때문에 본사의 허용 시간에 한 번도 나가지 못한다(3차 반증 Z-D2 재현).
 *      · 늘 가르면: 망이 이어진 곳에서 그 법인의 VM 을 다른 법인으로(또는 법인 없이) 등록한 줄이 그 법인의 허용 시간 밖에 나간다(YC-6 의 중앙 쪽).
 *  · 대상 수만큼 견주지 않는다(등록한 줄의 주소 → 줄 표 하나).
 * @returns {(row:object) => {same:Array<[string, string, string, string]>, own:boolean}}
 */
function sameAddressCorps(rows) {
  const typed = (r) => String(r.kind).startsWith('bm-') && !!r.ip; const at = new Map(); const entry = (r) => [r.corp, r.corpName || r.corp, r.seat?.vcUuid || '', r.seat?.vcAddr || ''];
  for (const r of rows) if (typed(r)) at.set(normHost(r.ip), []);
  if (at.size) for (const r of rows) if (r.ip && !isExtraKey(r.key)) at.get(normHost(r.ip))?.push(r);
  const net = (ip) => /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(normHost(ip))?.[1] || ''; let nets = null;   // 법인 → 그 vCenter 의 목록이 쓰는 /24 대역(물을 때 한 번 만든다)
  const uses = (corp, ip) => {
    if (!nets) { nets = new Set(); for (const x of rows) if (!isTyped(x.kind)) { const n = net(x.ip); if (n) nets.add(`${x.corp}\n${n}`); } }
    return nets.has(`${corp}\n${net(ip)}`);
  };
  const edge = (r) => /^edge:/i.test(r.exec); const placed = (r) => r.exec === 'local' || edge(r);
  /** 목록의 줄 x 가 등록한 줄 r 과 주소만 같은 다른 서버인가 — 어디서 실행할지 모르는 줄은 같은 서버로 본다(더 엄격). */
  const apart = (x, r) => placed(x) && placed(r) && !sameExec(x.exec, r.exec)
    && ((edge(x) && edge(r)) || (x.corp !== r.corp && !sharesName([x.name, x.hostName], [r.name, r.hostName]) && uses(r.corp, r.ip)));
  return (r) => {
    const near = typed(r) ? at.get(normHost(r.ip)).filter((x) => x.key !== r.key && !apart(x, r)) : [];
    const vm = near.find((x) => x.corp === r.corp && !typed(x));
    if (vm) return { same: [entry(vm)], own: (r.channel !== 'ssh' || (Number(r.port) || 22) === 22) && !near.some((x) => typed(x) && x.channel !== 'none') };
    const by = new Map(); for (const x of near) if (x.corp !== r.corp && (!by.has(x.corp) || !typed(x))) by.set(x.corp, entry(x));   // 그 법인의 VM 이 있으면 그것(vCenter 를 안다)
    return { same: [...by.values()], own: false };
  };
}
/* ── 같은 작전에서 이미 끝난 서버 ───────────────────────────────────────── */

/**
 * 같은 작전에서 이 서버의 바꿀 계정이 **전부** 검증됐는가(순수).
 * 예전에는 계정 하나라도 검증된 서버를 통째로 건너뛰었다 — root 만 바뀌고 admin 이 남은 서버가 다음 회차에서 '건너뜀' 이 되어 남은 계정이 옛 값으로 남았다.
 *  · 바꿀 계정 = (Linux 이고 root 를 바꾸는 회차면 root) + 추가 계정 + (로그인 계정도 바꾸면 마지막 점검의 로그인 계정) + 원장에 이 작전의 검증이 아닌 채로 남은 계정.
 *  · 그 계정이 이 작전에서 검증됐거나, 마지막 점검이 바꿀 수 없다고 확정했으면(없음 · 디렉터리 계정 · 잠김) 끝난 것으로 본다.
 *  · 로그인 계정을 모르면(점검 기록 없음) 끝났다고 하지 않는다 — 다시 들어가 사전 점검부터 한다(모름을 '끝남' 에 넣지 않는다).
 * @param {object} p
 * @param {'linux'|'windows'|'device'|string|null} p.family
 * @param {{root?:boolean, loginSelf?:boolean, extra?:string[], linuxLogin?:string[], winLogin?:string[]}} p.accounts 회차의 계정 설정
 * @param {Set<string>} p.verified 이 작전에서 검증된 계정
 * @param {string[]} [p.others] 원장에 있으나 이 작전의 검증이 아닌 계정(예정 값이 남았거나 · 다른 작전 값이거나 · 값 없음)
 * @param {{account?:string, skipped?:Array<{account:string, why:string}>}|null} [p.survey] 마지막 점검 기록
 */
export function campaignDone({ family, accounts: acc = {}, verified = new Set(), others = [], survey = null }) {
  if (!verified.size) return false;
  const k = (a) => accountKey(family, a);   // Windows 는 이름의 대소문자를 가리지 않는다(v3.141)
  const settled = new Set((survey?.skipped || []).filter((x) => x && typeof x.account === 'string' && SETTLED_SKIP.has(x.why)).map((x) => k(x.account)));
  const ok = new Set([...verified].map(k));
  const done = (a) => ok.has(k(a)) || settled.has(k(a));
  const login = typeof survey?.account === 'string' ? survey.account : '';
  if (family === 'linux' || family === 'windows') {
    const need = new Set(); const extra = Array.isArray(acc.extra) ? acc.extra : [];
    const loginSelf = acc.loginSelf !== false;   // Windows 도 끈 선택을 따른다(v3.141)
    if (family === 'linux' && acc.root !== false) need.add('root');
    for (const a of extra) need.add(a);
    if (loginSelf) { if (!login) return false; need.add(login); }
    // 원장에 남은 계정 가운데 이 회차가 바꿀 수 있는 것만(이 회차가 원하지 않는 계정 때문에 매 회차 다시 들어가지 않게)
    const could = new Set([...(family === 'linux' && acc.root !== false ? ['root'] : []), ...extra, ...(loginSelf ? (family === 'windows' ? acc.winLogin : acc.linuxLogin) || [] : [])].map(k));
    for (const a of others) if (could.has(k(a))) need.add(a);
    return [...need].every(done);
  }
  // 장비(iDRAC · ESXi) — 계정은 장비 계정 하나다. 원장에 남은 계정이 없어야 한다.
  return others.every(done) && (!login || done(login));
}

/**
 * 이 작전에서 검증된 계정이 있는 서버 → 판정 함수(family 를 받아 campaignDone). 대상 수만큼 조회하지 않는다 — 두 문장으로 집합을 만든다.
 * @returns {Map<string, (family:string)=>boolean>}
 */
function campaignDoneKeys(db, campaign, accounts) {
  const inC = "SELECT key FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL";
  const stale = new Set(db.all(`SELECT st.key AS key, st.account AS account FROM ledger_stale st WHERE st.key IN (${inC})`, campaign).map((r) => `${r.key}\n${r.account}`));   // 재검증에서 거부된 계정 — 검증됨으로 세지 않는다(v3.94-7)
  const by = new Map();   // key → { verified:Set, others:[], survey }
  for (const r of db.all(`SELECT key, account, campaign, phase, plan IS NOT NULL AS hp FROM ledger WHERE key IN (${inC})`, campaign)) {
    if (!by.has(r.key)) by.set(r.key, { verified: new Set(), others: [], survey: null });
    const e = by.get(r.key);
    if (r.campaign === campaign && r.phase === 'verified' && !r.hp && !stale.has(`${r.key}\n${r.account}`)) e.verified.add(r.account); else e.others.push(r.account);
  }
  for (const r of db.all(`SELECT key, account, accounts FROM survey WHERE key IN (${inC})`, campaign)) {
    const e = by.get(r.key); if (e) e.survey = { account: r.account || '', skipped: jparse(r.accounts, {})?.skipped || [] };
  }
  const out = new Map();
  for (const [key, e] of by) out.set(key, (family) => campaignDone({ family, accounts, ...e }));
  return out;
}

/* ── 조회(값 없음) ───────────────────────────────────────────────────────── */

/** 회차 한 건. `cfg.settings` = 이 회차에 **지금 적용되는** 설정(보호 칸은 만들 때 값과 지금 설정 가운데 더 엄격한 쪽 — `settings.guardSettings`) · `baseSettings` = 만들 때 값(원본). */
export async function opRow(id) {
  const op = await opRowRaw(id);
  return { ...op, cfg: { ...op.cfg, settings: guardSettings(op.cfg.settings, loadSettings()) }, baseSettings: op.cfg.settings };
}

/* ── 새 값은 (서버, 계정) 단위(v3.141) ─────────────────────────────────── */

/** 대상 행의 계정 목록(글자 또는 변경을 거친 {account, state} 꼴) → 이름만. */
export const accountNames = (text) => { const v = jparse(text, []); return (Array.isArray(v) ? v : []).map((a) => (a && typeof a === 'object' ? a.account : a)).filter((a) => typeof a === 'string' && a); };
const acctId = (kind, account) => accountKey(/windows$/.test(String(kind || '')) ? 'windows' : '', account);   // Windows 는 이름의 대소문자를 가리지 않는다
const NAMES = 'group_concat(account, char(10))';   // 원장의 계정들을 글자 하나로(줄마다 하나)
/** 대상 줄(op_targets)을 읽을 때 함께 읽는 칸 — 이 회차가 만들어 둔 새 값이 있는 계정들(없으면 null). `planGaps` 의 재료다. */
export const PLANNED = `(SELECT ${NAMES} FROM ledger WHERE plan_op = op_targets.op_id AND ledger.key = op_targets.key AND plan IS NOT NULL) AS planned`;
/**
 * 이 회차의 서버마다 **새 값이 어디까지 준비됐나**를 읽는 함수를 만든다 — 'ready'(바꿀 계정의 새 값이 전부 있다) · 'plan'(빠진 계정이 있다 — missing) · 'done'(바꿀 계정이 전부 이 작전에서 검증됐다).
 *   v3.141(재현 `pwrotateHunt3123j`): 예전에는 서버에 예정 값이 **하나라도** 있으면 '이미 만들었다' 고 보았다 — 점검을 다시 해 로그인 계정이 달라진 서버 · 정책이 값 하나를 거절한 서버에
 *   빠진 값을 만들 길이 없고, 단계에 넣어도 '변경 예정 값을 읽지 못함' 만 되풀이했다. `makePlan`(만들 값) · `previewWave`(넣을 서버) · `opView.waiting`(화면의 할 일)이 이 판정 하나를 쓴다.
 *   서버가 많으므로(2만 대) 예정 값이 있는 계정은 대상 줄과 함께 읽고(`PLANNED`), 이 작전에서 검증된 계정은 빠진 계정이 있을 때만 한 번 읽는다. 있는 계정은 글자 하나로 모아 — 바꿀 계정과 있는 계정이 같은 서버들은 판정도 한 번만 한다.
 * @returns {(t:{key:string, kind:string, accounts:string, planned?:string|null}) => {state:'ready'|'plan'|'done', missing:string[]}} planned = `PLANNED` 칸(읽지 않은 줄이면 그 서버만 따로 묻는다) · 답은 여러 서버가 함께 쓴다 — 고치지 말 것
 */
export function planGaps(db, op) {
  let past = null; const seen = new Map(); let last = null;
  const judge = (t, plan, done) => {
    const id = `${t.kind}\n${t.accounts}\n${plan}\n\n${done}`; let g = seen.get(id); if (g) return g;
    const names = accountNames(t.accounts); const has = new Set(`${plan}\n${done}`.split('\n').map((a) => acctId(t.kind, a))); const missing = names.filter((a) => !has.has(acctId(t.kind, a)));
    seen.set(id, g = { state: missing.length ? 'plan' : plan ? 'ready' : names.length ? 'done' : 'plan', missing }); return g;
  };
  return (t) => {
    const plan = (t.planned === undefined ? db.get(`SELECT ${NAMES} AS n FROM ledger WHERE plan_op = ? AND key = ? AND plan IS NOT NULL`, op.id, t.key).n : t.planned) || '';
    if (last?.plan !== plan || last.accounts !== t.accounts || last.kind !== t.kind) last = { kind: t.kind, accounts: t.accounts, plan, g: judge(t, plan, '') };   // 이웃한 서버는 대개 같다
    if (!last.g.missing.length) return last.g;
    past ??= new Map(db.all(`SELECT key, ${NAMES} AS n FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL AND ${NOT_STALE()} GROUP BY key`, op.campaign).map((r) => [r.key, r.n]));
    const done = past.get(t.key); return done ? judge(t, plan, done) : last.g;
  };
}
/** 이 연결이 지금까지 바꾼 줄 수 — 같으면 저장소가 그대로다(pwrotate.db 는 이 연결만 쓴다). */
const changesOf = (db) => db.get('SELECT total_changes() AS v').v;
/**
 * 이 회차에서 센 것을 기억한다 — 화면이 회차를 창마다 4초에 한 번 묻는다. 저장소에 쓴 것이 없으면(`changesOf`) 앞서 센 것을 그대로 준다. 도는 회차는 늘 쓰므로 `COUNT_STALE_MS` 까지 묵혀 준다.
 *  · 회차의 상태 · 바뀐 시각이 다르면 앞서 센 것이 아니다: 회차를 읽고 세는 사이에 실행이 끝나면, 도는 회차로 센 것이 끝난 회차의 것으로 남는다.
 *  · `until` = 쓴 것이 없어도 그만큼(ms) 지나면 다시 센다(시도 창처럼 시각에 따라 달라지는 수). DB 가 아닌 것(설정)에 따라 달라지는 수는 여기 넣지 않거나 이름에 넣는다.
 *  · 돌려주는 것은 사본이다.
 */
const COUNT_STALE_MS = 1000;
const _counted = new WeakMap();   // 연결 → Map(회차 · 이름 → { v, rev, at, val })
export function remembered(db, op, name, count, until = Infinity) {
  const v = changesOf(db); const rev = `${op.status}\n${op.updated_at}`; const at = now(); const id = `${op.id}\n${name}`;
  let memo = _counted.get(db); if (!memo) _counted.set(db, memo = new Map());
  const hit = memo.get(id); const age = hit ? Math.abs(at - hit.at) : 0;   // 시계가 뒤로 가도 오래 묵히지 않는다
  if (hit?.rev === rev && age < until && (hit.v === v || (op.status === 'running' && age < COUNT_STALE_MS))) return structuredClone(hit.val);
  const val = count(); memo.delete(id); memo.set(id, { v, rev, at, val });
  if (memo.size > 100) memo.delete(memo.keys().next().value);
  return structuredClone(val);
}
/**
 * 회차의 대상을 센다: 묶음(법인 · 단계 · 상태 · 점검 상태)마다 대수 · 법인 이름 · 대기 서버에 할 일.
 *  · waiting(합 = 대기 수): `{ precheck, plan, ready }` = 점검 전 · 새 값 없음 · 시작할 수 있음. 도는 동안은 null(화면의 단추가 전부 잠겨 있다 — 새 값을 만든 수만 줄을 읽지 않는다).
 */
function countTargets(db, op) {
  const rows = db.all('SELECT corp, wave, state, pre_state, pre_at IS NOT NULL AS pre, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY corp, wave, state, pre_state, pre', op.id);
  const corps = [...new Set(rows.map((r) => r.corp))].map((corp) => ({ corp, corpName: jparse(db.get('SELECT ref FROM op_targets WHERE op_id = ? AND corp = ? LIMIT 1', op.id, corp)?.ref, {}).corpName || corp || '법인 미지정' }));
  let waiting = null;
  if (op.status !== 'running') {
    waiting = { precheck: rows.reduce((n, r) => n + (r.state === 'pending' && r.pre_state == null ? r.n : 0), 0), plan: 0, ready: 0 }; const gapOf = planGaps(db, op);
    for (const t of db.all(`SELECT key, kind, accounts, ${PLANNED} FROM op_targets WHERE op_id = ? AND state = 'pending' AND pre_state = 'pending'`, op.id)) waiting[gapOf(t).state === 'ready' ? 'ready' : 'plan'] += 1;
  }
  return { rows, corps, waiting, planned: db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', op.id).n };
}
/** 회차를 부르는 이름(메모용) — 제목이 없으면 작전 이름. */
const opName = (r) => s(r?.title, 60) || s(r?.campaign, 60) || '이름 모름';
/**
 * **열린 회차가 잡고 있는** 서버 → 그 회차의 이름. 한 서버는 열린 회차 하나에만 들어간다 — 회차 만들기와 '다시 대기로'(`runner.retryTargets`)가 이 판정 하나를 쓴다(v3.141 — 재현 s2 · s11:
 *   변경 단계에서 제외돼 놓아준 서버를 다른 회차가 가져간 뒤, 앞 회차가 '다시 대기로' 로 되찾아 두 회차가 같은 서버를 잡았다).
 * 두 걸음이다(v3.141 재현 — 2만 대가 잡혀 있으면 만들기 트랜잭션이 0.8초를 한 덩어리로 막았다): ① 여기서, 트랜잭션 **밖에서** 고른 번호마다 그 서버일 수 있는 다른 기록을 찾아 둔다(나눠 읽으며 양보)
 *   ② 돌려준 함수를 **트랜잭션 안에서** 부르면 지금 잡힌 번호를 한 문장으로 다시 읽어 견준다. 그 사이에 새로 잡힌 번호만 그 자리에서 더 찾는다(나란히 만든 회차).
 * @param {string[]} keys 넣거나 되돌리려는 기록 번호
 * @returns {Promise<() => {held:Map<string,string>, kin:Map<string,string>}>} held = 잡힌 기록 번호 · kin = 고른 번호 가운데, 잡힌 서버일 수 있는 다른 번호(`records.kinIn` — 번호 · 주소 · 포트가 바뀐 등록)
 */
export async function openHolders(db, keys, exceptId = '') {
  const now = () => new Map(db.all(`SELECT t.key AS key, o.title AS title, o.campaign AS campaign FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE o.id != ? AND ${OPEN_HOLD_SQL}`, exceptId).map((r) => [r.key, opName(r)]));
  const before = now(); const near = before.size ? await kinOfAll(db, keys) : new Map();
  return () => {
    const held = now(); const kin = new Map();
    for (const [k, list] of near) { const x = list.find((y) => held.has(y)); if (x !== undefined) kin.set(k, held.get(x)); }
    for (const [k, list] of kinAmong(db, [...held.keys()].filter((x) => !before.has(x)))) for (const x of list) if (!kin.has(x)) kin.set(x, held.get(k));
    return { held, kin };
  };
}
/**
 * **다른 회차**가 보낸 새 값이 아직 확정되지 않은 서버(변경 보냄 · 확인 필요 — 닫힌 회차의 것도) → 그 회차의 이름. key 를 주면 그 서버만.
 *   그 서버에는 그 값이 살아 있을 수 있다: 옛 값을 넣어 보지도(점검), 새 값을 만들어 덮지도 않는다. 같은 서버를 다른 번호나 **다른 통로**로 바꾼 회차도 같다(`records.relatedIn` 의 now — 재현: 짝으로 보낸
 *   변경의 결과를 모르는 동안 이 줄을 점검하면, 한 값씩 넣어 root 의 실패를 쌓고 '후보 불일치' 라고 했다). hint = 회차 줄에 적힌 짝(`records.hintOf`).
 */
export function heldByOther(db, opId, key = null, hint = null) {
  const live = "plan IS NOT NULL AND plan_op != ? AND phase IN ('sent','check')"; const out = new Map();
  const mine = key == null ? [] : [key, ...relatedOf(db, key, hint).filter((x) => x.now).map((x) => x.key)]; const pick = key == null ? 'l.plan_op IS NOT NULL' : `l.key IN (${mine.map(() => '?').join(',')})`;
  for (const r of db.all(`SELECT l.key AS key, o.title AS title, o.campaign AS campaign FROM ledger l LEFT JOIN ops o ON o.id = l.plan_op WHERE ${pick} AND l.${live.replaceAll(' AND ', ' AND l.')}`, ...mine, opId)) out.set(key ?? r.key, opName(r));
  if (key == null && out.size) for (const [k, list] of relatedIn(db, [...out.keys()])) for (const x of list) if (x.now && !out.has(x.key)) out.set(x.key, out.get(k));
  return out;
}
/**
 * 다른 **열린** 회차가 새 값을 만들어 두고 잡고 있는 서버 → 그 회차의 이름. 새 값을 만들 때만 본다(`runner.makePlan`) — 그 회차가 로그인하는 사이 예정 값을 덮으면 서버에 들어간 값이 포탈에 없게 된다
 *   (`ledger.planValues` 가 통째로 거절한다 — 여기서 그 서버만 빼 나머지를 만들 수 있게 한다). 두 회차가 이미 같은 서버를 잡은 옛 판의 자료에서만 생긴다.
 */
export function plannedByOther(db, opId) {
  return new Map(db.all(`SELECT l.key AS key, o.title AS title, o.campaign AS campaign FROM ledger l JOIN ops o ON o.id = l.plan_op JOIN op_targets t ON t.op_id = l.plan_op AND t.key = l.key
    WHERE l.plan_op IS NOT NULL AND l.plan IS NOT NULL AND l.plan_op != ? AND l.phase = 'planned' AND ${OPEN_HOLD_SQL}`, opId).map((r) => [r.key, opName(r)]));
}
const HELD_HEAD = '다른 회차(';
/** 대상 메모(고정 문구 — 회차 이름만 끼운다). */
export const heldMemo = (name) => `${HELD_HEAD}${name})가 이 서버에 보낸 새 값이 아직 확인되지 않았습니다 — 그 회차에서 ‘결과 모르는 서버 검증’ 을 하거나 정리한 뒤, 이 회차에서 다시 점검하세요`;
export const plannedMemo = (name) => `${HELD_HEAD}${name})가 이 서버의 새 값을 만들어 두었습니다 — 그 회차를 닫은 뒤, 이 회차에서 다시 대기로 돌려 점검하세요`;
export const isHeldMemo = (text) => String(text ?? '').startsWith(HELD_HEAD);
/** 점검이 vCenter 계정의 권한을 '없음' 으로 읽은 ESXi 호스트의 메모 — 제외하지는 않는다(권한 읽기를 실기로 확인하지 못했다). */
export const ESXI_ROLE_MEMO = 'vCenter 계정에 이 호스트의 로컬 계정을 바꿀 권한(Host.Local.ManageUserGroups)이 없는 것으로 읽혔습니다 — 변경이 거절될 수 있습니다. vCenter 역할을 확인하세요';
/** 사전 점검이 적는 메모인가 — 다음 점검이 사정이 풀렸으면 거둔다. */
export const isPreMemo = (text) => isHeldMemo(text) || text === ESXI_ROLE_MEMO;
/** 회차가 어디까지 왔나 — 적어 둔 칸이 아니라 **남은 사실**에서 읽는다(v3.141 — 재현: 새 값을 다 적은 뒤 회차 칸 한 줄을 못 쓰면, 값은 '이미 만들었다' · 시작은 '새 값을 먼저 만드세요' 로 둘 다 막혔다). */
export function phaseOf(db, op) {
  if (op.wave >= 0) return 'wave';
  if (db.get('SELECT 1 AS x FROM ledger WHERE plan_op = ? AND plan IS NOT NULL LIMIT 1', op.id)) return 'planned';
  return db.get('SELECT 1 AS x FROM op_targets WHERE op_id = ? AND pre_at IS NOT NULL LIMIT 1', op.id) ? 'prechecked' : 'created';
}
/** 이 회차가 새 값을 만든 적이 있는가 — 비밀 문구 · 씨앗 · 단일 값이 '이미 정해졌는가' 의 근거다(값을 적기 전에 지문부터 적으므로, 지문이 있다는 것만으로는 알 수 없다). */
export const madeValues = (db, opId) => !!db.get("SELECT 1 AS x FROM ledger_hist WHERE op_id = ? AND event = 'planned' LIMIT 1", opId);

/** 화면에 보이는 상태 — 사전 점검에서 걸린 서버(불일치 · 닿지 못함 · 제외)는 '대기' 가 아니라 그 상태로 보인다(시도 전과 시도 후를 섞지 않는다). */
export const effState = (t) => (t.state === 'pending' && t.pre_state && t.pre_state !== 'pending' ? t.pre_state : t.state);
const effReason = (t) => (t.state === 'pending' && t.pre_state && t.pre_state !== 'pending' ? (t.pre_reason || '') : (t.reason || ''));

/**
 * 같은 서버의 다른 통로 대상(v3.118 — 표시만 · 값 없음): `{ key, name } | null`. 대상 목록(`views.targetsWithStatus`) · 회차 대상(`publicTarget`)이 `twin` 을 화면에 싣기 전에
 * 이 꼴로만 추린다(모르는 칸을 그대로 넘기지 않는다). 칸이 없거나 꼴이 다르면 null — 화면은 아무것도 보이지 않는다.
 */
export function twinView(t) {
  if (!t || typeof t !== 'object' || typeof t.key !== 'string' || !t.key) return null;
  return { key: t.key.slice(0, 300), name: typeof t.name === 'string' ? t.name.slice(0, 200) : '' };
}

/**
 * '다른 통로에서 이미 변경됨' 메모의 **배지 재료**(v3.118 4차 — 표시만 · 값 없음): `{ hint: true } | null`. 뜻은 하나다 — 이 대상의 불일치에 실행기가 그 메모를 붙였다
 * (대상 행의 `hint` 칸 — 실행기 `runner.twinHints` 가 쓴다). 화면은 이 칸으로만 배지를 단다(메모 문구를 파싱하지 않는다).
 */
export const TWIN_HINT_MARK = 'twin';
export const twinMemoOf = (hint) => (hint === TWIN_HINT_MARK ? { hint: true } : null);

export function publicTarget(t) {
  const ref = jparse(t.ref, {});
  return {
    key: t.key, seq: t.seq, corp: t.corp, corpName: ref.corpName || t.corp, exec: t.exec, kind: t.kind, type: t.kind, channel: t.channel, name: t.name || '', ip: t.ip || '',
    ad: t.ad || 'unknown', wave: t.wave, pilot: t.pilot === 1, state: effState(t), rawState: t.state, reason: effReason(t), detail: t.detail || '',
    prechecked: t.pre_at != null, preState: t.pre_state || '', loginAccount: t.login_account || '', escalation: t.escalation || '', accounts: jparse(t.accounts, []),
    folderPath: ref.folderPath ?? null, vcenterId: ref.vcenterId || '', alt: ref.alt || '',
    twin: twinView(ref.twin),   // 같은 서버의 다른 통로 대상(v3.118 — 표시만 · 없으면 null)
    twinMemo: twinMemoOf(t.hint),   // '다른 통로에서 변경됨' 배지 재료(메모만 — 문구를 파싱하지 않는다)
    startedAt: t.started_at ?? null, sentAt: t.sent_at ?? null, doneAt: t.done_at ?? null, ms: t.ms ?? null,
  };
}

/** 포탈에 저장하지 못한 서버(대상 번호 → 판정) — 볼 때마다 지금 등록부와 견준다(짧게 기억). 못 견줬으면 null. */
const unsavedNow = (op) => unsavedView(op).catch((e) => { console.warn(`[pwrotate] 저장 계정 확인 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); return null; });
const UNSAVED_UNKNOWN = Object.freeze({ left: null, text: '바뀐 비밀번호가 포탈에 저장됐는지 확인하지 못했습니다(내부 오류).' });

const TARGETS_PER_READ = 1000;
/**
 * 회차의 대상 행 전부 — 번호 차례로 나눠 읽으며 양보하고, 다 읽은 뒤 회차의 차례(seq)로 놓는다(v3.141 반증 E-13 재현: 2만 대에서 한 덩어리로 약 0.3초를 막았다).
 * 바뀐 비밀번호를 포탈에 저장하지 못한 서버는 메모 앞에 그 사실을 붙인다(unsaved.js — 적어 두지 않고 볼 때마다 견준다).
 */
export async function listOpTargets(id, { limit = MAX_TARGETS } = {}) {
  const un = await unsavedNow(await opRow(id));
  const db = await pwDb(); const pause = createYielder(); const out = []; let last = '';
  for (let rows; ;) {
    rows = db.all('SELECT * FROM op_targets WHERE op_id = ? AND key > ? ORDER BY key LIMIT ?', String(id), last, TARGETS_PER_READ);
    for (const r of rows) out.push([r.seq, publicTarget(un ? { ...r, detail: withNotes(r.detail, un.get(r.key)) } : r)]);
    if (rows.length < TARGETS_PER_READ) break;
    last = rows[rows.length - 1].key; await pause();
  }
  return out.sort((x, y) => x[0] - y[0]).slice(0, Math.floor(limit)).map((x) => x[1]);
}

/**
 * ‘공통 계정 다시 판정’(작전 단위 — `credsync.rejudgeShared`)으로 실제 갱신될 수 있는가 — 없으면 까닭을 함께 준다(화면의 한 줄): 'each' = 서버마다 다른 값을 쓴 회차가 있다 · 'off' = 저장 계정 갱신을 끄고 만든 회차뿐이다 · '' = 종류 때문이다(화면의 기본 글).
 *   그 판정은 같은 작전의 (갱신을 켠) 회차가 **전부** 단일 비밀번호일 때만 쓴다(변경을 시작하지 않은 회차는 빼고) — 하나라도 아니면 세기만 해서, 단추를 누르면 OTP 만 쓰고 늘 0 이었다(5차 반증 H-10).
 *   작전의 다른 회차를 읽는 것은 **닫힌** 회차에서만이다(단추가 거기에만 있다): 몇 초마다 읽는 응답이고, 회차의 설정 글에는 고른 서버 번호가 다 들어 있다. 설정을 못 읽는 회차는 그 판정처럼 건너뛴다.
 */
function rejudgeOf(db, op) {
  const mine = storeUse(op.kind, op.cfg.method, op.cfg.settings?.credSync); let no = mine === 'single' ? '' : mine;
  if (!REJUDGE_KINDS.includes(op.kind)) return { sharedRejudge: false, rejudgeNo: no };
  // 시작하기 전에 취소한 회차는 근거가 아니다(rejudgeKinds 와 같다) — 그 회차의 상자도 작전의 답을 말한다. 서버마다 다른 값을 쓴 닫은 회차는 볼 것도 없이 '세기만' 이다.
  // 열려 있어도 아직 시작하지 않은 회차도 아니다: 그 때문에 단추를 숨기던 판은 닫은 회차의 메모가 없는 단추를 누르라고 했다(8차 재현 — 누르면 그 회차부터 닫거나 취소하라고 답한다)
  if (op.status === 'cancelled' || (mine !== 'each' && op.status === 'done')) {
    const all = remembered(db, op, 'rejudge', () => db.all("SELECT DISTINCT json_extract(cfg, '$.method') AS m, json_extract(cfg, '$.settings.credSync') AS c FROM ops WHERE campaign = ? AND kind = ? AND (status = 'done' OR wave >= 0) AND json_valid(cfg)", op.campaign, op.kind));
    const uses = all.map((r) => storeUse(op.kind, r.m, r.c !== 0)).filter((u) => u !== 'off'); if (all.length) no = uses.includes('each') ? 'each' : uses.length ? '' : 'off';
  }
  return { sharedRejudge: !no, rejudgeNo: no };
}

export async function opView(id) {
  const op = await opRow(id);
  const db = await pwDb();
  const { rows, corps, waiting, planned } = remembered(db, op, 'view', () => countTargets(db, op));
  const shown = (list) => summarize(list.map((r) => ({ n: r.n, state: effState(r) })));
  const waves = op.cfg.settings?.waves || [100];
  const stage = stageView(rows, waves);
  const { settings, corpTotals: _totals, made: _made, reqFp: _reqFp, edges: _edges, scope: { keys = [], ...scopeRest } = {}, ...cfgRest } = op.cfg;   // 고른 서버 목록은 수만 — 도는 동안 몇 초마다 읽는 응답이다(2만 대면 약 1MB)
  const view = {   // 여기까지 한 시점의 모습이다 — 저장 계정을 견주는 일(오래 걸릴 수 있다)은 그 뒤에 한다
    id: op.id, campaign: op.campaign, kind: op.kind, sharedStore: SHARED_STORE_KINDS.includes(op.kind), ...rejudgeOf(db, op), scope: op.scope, title: op.title || '', status: op.status, phase: phaseOf(db, op), wave: op.wave, note: op.note || '', waiting,
    createdBy: op.created_by || '', createdAt: op.created_at, updatedAt: op.updated_at, finishedAt: op.finished_at ?? null,
    cfg: { ...cfgRest, scope: { ...scopeRest, keyCount: keys.length }, secretFp: undefined, singleFps: undefined, singleVals: undefined, hasSecretFp: !!op.cfg.secretFp && madeValues(db, op.id) },
    splits: splitOn(op),   // 이 회차가 공통 계정 서버를 나누는가 — 화면은 이 값만 읽는다(cfg.splitShared 는 ‘켜 두었는가’ 일 뿐이다)
    settings: { twoPerson: settings?.twoPerson !== false, waves, batchSize: settings?.batchSize, perAccountTries: settings?.perAccountTries, perTargetTries: settings?.perTargetTries, tryWindowMin: settings?.tryWindowMin, winMode: settings?.winMode, windows: settings?.windows || [], revert: settings?.revert !== false },
    waveCount: waves.length + 1, lastWave: waves.length,
    candidates: db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', op.id).n,
    plannedValues: planned,
    prechecked: rows.reduce((n, r) => n + (r.pre ? r.n : 0), 0),
    summary: shown(rows),
    // 법인별 단계(v3.94) — `wave` 는 '마지막으로 시작한 단계' 라 법인을 골라 시작하면 작아진다. 화면의 '지금 단계' 는 이 값들로 그린다.
    stages: stage.stages,
    corps: corps.map((c) => ({ ...c, summary: shown(rows.filter((r) => r.corp === c.corp)), stage: stage.byCorp.get(c.corp) || null })).sort((x, y) => x.corpName.localeCompare(y.corpName)),
    approval: approvalOf(op),
  };
  const un = await unsavedNow(op);
  return { ...view, unsaved: un ? unsavedSummary(un) : UNSAVED_UNKNOWN };   // 장비는 바뀌었는데 포탈 · 법인 엣지에 적지 못한 서버(수와 고정 문구 — 이름 · 값 없음)
}

/** 닫기 · 취소 뒤에 '결과 모름 · 확인 필요' 로 남는 대상 상태(`runner.closeOp` 의 attentionLeft 와 같은 집합 — 시험이 소스와 대조한다). */
export const CLOSE_LEFT_STATES = Object.freeze(['sent', 'check', 'verify-pending', 'reverted']);
/**
 * 확인 창이 그 집합을 **두 줄로 나눠** 보인다(시안 ⑪ — 사용자 결정 '5줄'). 둘의 합집합 = CLOSE_LEFT_STATES(시험이 고정 — 한쪽에만 넣으면 수가 어긋난다).
 *  · 결과 모름 = 변경을 보냈으나 결과를 받지 못함(sent) · 변경했으나 검증을 끝내지 못함(verify-pending) — 새 값이 들어갔는지 모른다
 *  · 확인 필요 = 변경했으나 새 값으로 인증이 거부됨(check) · 그래서 되돌림(reverted) — 검증 실패
 */
export const CLOSE_UNKNOWN_STATES = Object.freeze(['sent', 'verify-pending']);
export const CLOSE_CHECK_STATES = Object.freeze(['check', 'reverted']);
/**
 * 회차를 닫거나 취소하면 무엇이 일어나는지(v3.118 — 확인 창이 보이는 수 · 값 없음 · 아무것도 바꾸지 않는다).
 *  · total = 이 회차의 대상 수 · changed = '변경 · 검증됨' 서버 수(원장에 현재 값으로 남는다) · sentChanges = 변경을 보낸 적이 있는 서버 수(취소 창 — 시작 전 회차면 0)
 *  · dropValues / dropServers = 거둘 예정 값 수 · 그 서버 수(`runner.closeOp` 이 거두는 것과 같은 조건 — 이 회차가 만든 값 가운데 아직 '변경 예정' 인 것)
 *  · attentionLeft = 닫은 뒤에도 '변경 보냄 · 확인 필요 · 검증 대기 · 되돌림' 으로 남는 서버 수(그 값은 원장에 그대로 남는다) = unknownLeft + checkLeft
 *  · store = 닫을 때 공통 계정에 하는 일(`storeUse` — 데모는 저장 계정을 고치지 않으므로 '').
 *  · candidates = 지울 기존 값 후보 수. **집계 함수는 문장마다 하나**(perf-db 규약 — 한 문장에 COUNT 둘을 넣지 않는다). 서버 이름 · 계정 이름 · 값 · 지문은 싣지 않는다.
 */
export async function closePreview(id) {
  const op = await opRow(id);
  const db = await pwDb();
  const closed = op.status === 'done' || op.status === 'cancelled';
  const one = (sql, ...a) => db.get(sql, ...a).n;
  const inStates = (list) => one(`SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state IN (${list.map(() => '?').join(',')})`, op.id, ...list);
  return {
    id: op.id, status: op.status, closed, started: op.wave >= 0, store: demoChannelsInUse() ? '' : storeUse(op.kind, op.cfg.method, op.cfg.settings?.credSync),
    total: one('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ?', op.id),
    changed: inStates(['changed']),
    sentChanges: one('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND sent_at IS NOT NULL', op.id),
    dropValues: closed ? 0 : one("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id),
    dropServers: closed ? 0 : one("SELECT COUNT(DISTINCT key) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id),
    attentionLeft: inStates(CLOSE_LEFT_STATES),
    unknownLeft: inStates(CLOSE_UNKNOWN_STATES),
    checkLeft: inStates(CLOSE_CHECK_STATES),
    candidates: one('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', op.id),
  };
}

/** 목록용 — 회차 cfg 의 단계 수(못 읽으면 null: 화면은 이름을 지어내지 않는다). */
function lastWaveOf(cfgText) {
  try { const w = JSON.parse(cfgText || 'null')?.settings?.waves; return Array.isArray(w) ? w.length : null; } catch { return null; }
}

export async function listOps({ limit = 200 } = {}) {
  const db = await pwDb();
  // 최근 것만 보이되 **열린 회차**와 **확정되지 않은 값이 남은 회차**는 아무리 오래돼도 빼지 않는다(v3.141 B9 — 재현: 200개를 넘기면 서버를 잡고 있는 회차가 목록에서 사라져 닫을 길이 없었다)
  const ops = db.all(`SELECT id, campaign, kind, scope, title, status, phase, wave, created_by, created_at, updated_at, finished_at, note, cfg, approvals FROM ops
    WHERE status IN ${ACTIVE} OR id IN (SELECT plan_op FROM ledger WHERE plan_op IS NOT NULL AND plan IS NOT NULL) OR id IN (SELECT id FROM ops ORDER BY created_at DESC LIMIT ?) ORDER BY created_at DESC`, Math.floor(limit));
  return ops.map((o) => {
    const rows = db.all('SELECT state, pre_state, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY state, pre_state', o.id).map((r) => ({ state: effState(r), n: r.n }));
    return { id: o.id, campaign: o.campaign, kind: o.kind, scope: o.scope, title: o.title || '', status: o.status, phase: phaseOf(db, o), wave: o.wave, createdBy: o.created_by || '', createdAt: o.created_at, updatedAt: o.updated_at, finishedAt: o.finished_at ?? null, note: o.note || '', lastWave: lastWaveOf(o.cfg), approvalPending: ['idle', 'paused'].includes(o.status) && approvalPending(jparse(o.approvals, null)), summary: summarize(rows) };
  });
}

/** 회차 행의 칸을 고친다(동기 — 다른 쓰기와 한 트랜잭션으로 묶을 때). 아는 칸만. */
export function setOpSync(db, id, patch) {
  const keys = Object.keys(patch).filter((k) => ['status', 'phase', 'wave', 'note', 'finished_at', 'approvals', 'cfg'].includes(k));
  if (!keys.length) return;
  const vals = keys.map((k) => (k === 'cfg' || k === 'approvals' ? (patch[k] == null ? null : JSON.stringify(patch[k])) : patch[k]));
  db.run(`UPDATE ops SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...vals, now(), id);
}
export async function setOp(id, patch) { setOpSync(await pwDb(), id, patch); }

/* ── 후보 · 시도 예산 ───────────────────────────────────────────────────── */

/** 이 회차의 후보 값을 연다(메모리에서만 쓴다). 하나라도 못 열면 던진다 — 일부만으로 돌면 '후보 불일치' 를 지어낸다. */
export async function openCandidates(opId) {
  const db = await pwDb();
  const out = [];
  for (const c of db.all('SELECT idx, fp, sealed FROM op_cands WHERE op_id = ? ORDER BY idx', opId)) {
    const o = openStrict(c.sealed);
    if (!o.ok) throw opError(503, '저장된 후보 값을 열지 못했습니다(암호화 키를 확인하세요) — 실행하지 않습니다', { code: 'PW_VAULT' });
    out.push({ fp: c.fp, value: o.value });
  }
  return out;
}

/**
 * 넣을 조합 고르기(순수) — 시도 예산 안에서만.
 * @param {object} p
 * @param {string[]} p.accounts 로그인해 볼 계정(순서대로)
 * @param {Array<{account:string|null, fp:string, value:string, left?:boolean}>} p.values 값 후보(원장 현재 값이 앞 · account 가 있으면 그 계정에만 · left = 사람이 이번 후보에서 뺀 값 — 넣은 후보 뒤에 있고 su 에서도 앞세우지 않는다)
 * @param {{rejectsByAccount:Map, rejectsTotal:number, rejected:Set, rejectedRecent?:Set, okBefore?:Set, rejectRuns?:Map, holdsByAccount?:Map, holdsTotal?:number, sudoHolds?:Map, sudoAt?:Map, unclearAt?:Map, unclearRuns?:Map, unclearHolds?:Map, lostAt?:Map, lostIn?:Map}} p.st 지금까지의 시도 기록(창 안 — `ledger.attemptState`)
 * @param {{perAccount:number, perTarget:number}} p.limit
 * @param {{a:string, fp:string, rfp?:string}|null} p.combo 사전 점검에서 맞은 조합
 * @param {boolean} [p.comboOnly] 맞은 조합이 있으면 **그것만** 넣는다(변경 — 기본). 끄면(다시 하는 사전 점검) 그 조합을 먼저 넣고, 통하지 않으면 이어서 다른 후보를 상한까지 넣는다
 *   (v3.141 — 재현 `pwrotateHunt3123j`: 앞서 들어간 계정의 로그인을 막은 서버를 다시 점검하면 그 조합 하나만 넣어 보고 '후보 불일치' 라고 했다 — 다른 계정의 맞는 후보는 한 번 더 점검해야 넣었다)
 * @param {boolean} p.wantSu root 가 아닌 계정으로 들어가 su 로 올라갈 수 있게 root 값도 준비할지(Linux)
 * @param {string} [p.family] 'windows' 면 계정 이름의 대소문자를 가리지 않는다(시도 기록 `st` 도 같은 열쇠로 담겨 있다 — `attemptState({family})`)
 * v3.141
 *  · 차례는 **계정마다 한 번씩**이다(시안 ⑦ '아래 계정을 순서대로 한 번씩') — 첫 계정에 후보를 상한까지 넣고 다음 계정으로 가면, 서버당 상한에 걸려 뒤에 적은 계정은 첫 점검에서 시도조차 되지 않는다.
 *  · 답을 받지 못한 시도(보류)도 거부 한 번으로 센다 — 그 때문에 한 번도 넣지 못하면 `holdHit`(후보가 틀렸다는 뜻이 아니다). 통하는 조합을 알고 있는데 보류가 상한에 닿았으면 다른 조합을 대신 넣지 않는다.
 *  · 맞았던 적이 있는 값(`okBefore`)의 거부는 창이 지나면 막지 않는다. 한 번 거부된 것은 다음 창에도 먼저 넣고(계정이 잠깐 잠겼던 것일 수 있다 — 뒤로 보내면 틀린 후보를 먼저 넣어 실패를 더 쌓는다),
 *    **두 번 거부되면 다른 후보 뒤**다(재현 h23: 늘 맨 앞에 두면 창마다 그 값이 상한을 다 써, 새로 넣은 후보에 영영 닿지 못했다). 다시 하는 점검에서 앞서 맞던 조합도 같다.
 *    답을 가리지 못한 값(`unclearAt`)도 뒤로 보낸다 — 그러지 않으면 첫 후보만 되풀이한다. 뒤로 보낸 것끼리는 **마지막으로 넣어 본 때가 오래된 것부터**다: 늘 맨 끝에 두면, 가리지 못한 후보가 상한만큼 남아 있는 서버에서
 *    잠겼다 풀린 계정의 맞는 값에 영영 닿지 못한다(모형 시험에서 찾음).
 *    답 없이 끊긴 값(`lostAt`)도 그 계정에서 두 묶음이 그렇게 끝난 뒤부터는 같은 차례다(4차 4A-F · holds.js).
 *  · **root 의 횟수는 하나다**(holds.js `sameAcct` · YC-4 재현: root 로 직접 거부된 것을 세지 않아 su 로 상한만큼 또 넣었고, 상한 2회에 root 가 세 번 거부돼 잠겼다) — 직접 로그인과 su 를 더해 센다.
 *  · `rootMax` = 이 창에서 root 에 더 쌓아도 되는 실패의 수. 엔진이 실행하며 쌓이는 것(root 로 직접 로그인한 거부 · 묻기만 해도 쌓이는 sudo · su)을 이 수까지만 한다. −1 = 이미 상한을 넘었다(맞던 값도 넣지 않는다).
 *  · `rootTries[].sure` = **이 서버에서 맞았고 그 뒤로 어긋난 적 없는** root 값(많아야 하나 · 맨 앞) — 엔진이 상한이 다 찼어도 **한 번은** 넣는다(짝의 거부가 상한을 채운 서버가 변경 단계에서 '상한' 으로 남았다). 단
 *    root 의 답 없는 시도가 상한에 닿은 서버에서는 그 값도 넣지 않는다(잠겼을 수 있다 — 맞는 값도 거부로 굳는다 · XD-1): 변경은 `holdHit`, 점검은 `rootBudgetHit` 이다.
 *    답은 왔는데 가리지 못한 것(`unclearHolds`)은 여기서 빼고 센다 — 거부처럼 하나씩 분명히 쌓인 수다. 빼지 않으면, su 의 거부를 거부라고 말하지 않는 서버(Ubuntu 24.04 + pam_faillock)가 두 줄로 들었을 때
 *    짝이 틀린 후보로 창마다 상한을 채워, 맞는 값을 아는 이 줄이 영영 통과하지 못한다(ZA-2 재현). 그 값 자신이 가리지 못한 답을 받으면 `sure` 가 아니게 되어 상한 안으로 들어온다.
 *  · `sudoAfter` = 전에 이 계정의 값으로 열리지 않던 sudo 에 **다시 물을 자리**(root 후보를 이만큼 넣은 뒤 · 그 사이 설정을 고쳤을 수 있다). 후보와 같은 규칙이다 — 오래전에 해 본 것부터: 아직 넣지 않은 후보와 지난번 물음보다
 *    먼저 넣어 본 후보 다음이다. 이 창에 이미 물었으면 null. 늘 맨 끝에 두면, 가리지 못한 후보가 상한만큼 남은 서버에서는 sudo 를 고쳐도 영영 묻지 않는다(모형 시험에서 찾음).
 *  · 로그인에 쓴 값이 sudo 에서 쌓은 것(`sudoHolds`)은 **그 값의** 로그인을 막지 않는다 — 로그인되면 0 으로 돌아간다. 같은 계정의 다른 값은 막는다.
 */
export function pickTries({ accounts = [], values = [], st, limit, combo = null, comboOnly = true, wantSu = false, family = '' }) {
  const k = (a) => accountKey(family, a);
  const rej = (a, fp) => { const id = `${k(a)}\n${fp}`; return st.rejected.has(id) && !(st.rejectedRecent && !st.rejectedRecent.has(id) && st.okBefore?.has(id)); };   // 한 번 거부된 조합은 다시 넣지 않는다
  const failed = (id) => (st.rejectRuns?.get(id) || 0) + (st.unclearRuns?.get(id) || 0);   // 마지막으로 맞은 뒤 통하지 않은 횟수 — 거부라고 분명히 말하지 않는 서버(pam_faillock 의 su)의 답도 센다
  const lost = (x) => st.lostIn?.get(x)?.size || 0;   // 답 없이 끝난 묶음의 수((계정, 지문) · 계정) — 한 번은 회선 탓일 수 있어 차례를 바꾸지 않는다(holds.js)
  const worn = (a, fp) => { const id = `${k(a)}\n${fp}`; return st.okBefore?.has(id) === true && failed(id) + lost(id) > 1; };   // 맞았던 값인데 그 뒤 두 번(두 시도 창) 통하지 않았다
  const late = (a, fp) => { const id = `${k(a)}\n${fp}`; return st.okBefore?.has(id) && !worn(a, fp) ? 0 : Math.max(st.unclearAt?.get(id) || 0, st.rejectedAt?.get(id) || 0, lost(k(a)) > 1 ? st.lostAt?.get(id) || 0 : 0); };   // 마지막으로 넣어 본 때 — 오래된 것부터라 어느 값이든 차례가 돌아온다
  const all = (a) => { const seen = new Set(); return values.filter((v) => (v.account == null || k(v.account) === k(a)) && !seen.has(v.fp) && seen.add(v.fp)); };
  /** `a` 의 후보를 `as` 라는 이름의 기록으로 걸러 차례대로(su 로 넣는 root 값은 'su:root' 로 따로 적힌다). */
  const forAcct = (a, as = a) => all(a).filter((v) => !rej(as, v.fp)).sort((x, y) => late(as, x.fp) - late(as, y.fp));
  const sum = (m, a) => (sameAcct(k(a)) === 'root' ? ['root', SU_ROOT] : [k(a)]).reduce((n, x) => n + (m?.get(x) || 0), 0);
  const heldBy = (a) => sum(st.holdsByAccount, a); const heldTotal = st.holdsTotal || 0;
  const usedBy = (a) => sum(st.rejectsByAccount, a) + heldBy(a);
  const bySudo = (a, fp) => st.sudoHolds?.get(`${k(a)}\n${fp}`) || 0;
  let tries = []; let budgetHit = false; let holdHit = false; let total = st.rejectsTotal + heldTotal;
  const rootHeld = heldBy('root') - sum(st.unclearHolds, 'root') >= limit.perAccount;   // 답이 온 것(가리지 못함)은 거부와 같다 — 빼고 센다(ZA-2)
  const known = combo?.a && combo.fp && (comboOnly || !worn(combo.a, combo.fp)) ? forAcct(combo.a).find((v) => v.fp === combo.fp) : null;
  if (known) {
    if (heldBy(combo.a) - bySudo(combo.a, known.fp) >= limit.perAccount || (comboOnly && combo.rfp && rootHeld)) return { tries: [], rootTries: [], budgetHit: true, rootBudgetHit: false, rootLeft: false, rootMax: 0, sudoAfter: null, holdHit: true };
    tries = [{ account: combo.a, fp: known.fp, value: known.value }];
  }
  if (!known || !comboOnly) {
    // 먼저 넣은 조합은 세고, 그 계정의 남은 후보에서 뺀다. 그 계정은 제 차례를 썼으므로 다음 차례는 다른 계정부터다
    const isMine = (a) => !!known && k(a) === k(combo.a);
    const queue = [...accounts.filter((a) => !isMine(a)), ...accounts.filter(isMine)].map((a) => ({ a, used: usedBy(a) + (isMine(a) ? 1 : 0), left: forAcct(a).filter((v) => !(isMine(a) && v.fp === known.fp)) }));
    if (known) total += 1;
    for (let more = true; more;) {
      more = false;
      for (const q of queue) {
        if (!q.left.length) continue;
        const at = total < limit.perTarget ? q.left.findIndex((v) => q.used - bySudo(q.a, v.fp) < limit.perAccount) : -1;
        if (at < 0) { budgetHit = true; if (q.used - heldBy(q.a) < limit.perAccount && total - heldTotal < limit.perTarget) holdHit = true; continue; }
        const [v] = q.left.splice(at, 1); tries.push({ account: q.a, fp: v.fp, value: v.value }); q.used += 1; total += 1; more = true;   // 전부 거부되는 최악을 가정해 센다
      }
    }
    if (tries.length) holdHit = false;
  }
  // 승격(su) 후보 — 맞던 값이 있으면 그것부터. 다 넣지 못한 까닭을 따로 돌려준다: 상한(rootBudgetHit) · 변경이라 맞던 값만 넣음(rootLeft). 둘 다 '승격 불가' 가 아니다(v3.141)
  //   재현: 점검 뒤 root 값이 바뀐 서버를 다시 점검하면 맞던 값 하나만 넣고 '승격 불가 · 제외' 라고 했다 — 맞는 후보가 남아 있었다.
  //   cur = 이 기록(원장)의 지금 값 — sudo 로 올라간 서버에서는 점검이 이것을 넣지 않고 해시로 대조한다(engine.js `survey.rootCur`)
  const rootTries = []; let rootBudgetHit = false; let rootLeft = false; const rootUsed = usedBy('root'); let sudoAfter = null; const curOf = (v) => (v.account != null && !v.other ? { cur: true } : {});
  if (wantSu) {
    const list = forAcct('root', SU_ROOT); let used = rootUsed;
    const sure = (v) => { const id = `${SU_ROOT}\n${v.fp}`; return st.okBefore?.has(id) === true && !failed(id); };
    const hit = rootHeld ? null : (combo?.rfp && (comboOnly || !worn(SU_ROOT, combo.rfp)) ? list.find((v) => v.fp === combo.rfp) : null) || (comboOnly ? null : list.find((v) => v.account != null && !v.left && !v.old && sure(v))); const rest = list.filter((v) => v !== hit);
    if (hit) { rootTries.push({ fp: hit.fp, value: hit.value, ...(sure(hit) ? { sure: true } : {}), ...curOf(hit) }); used += 1; }
    if (![...(st.sudoHolds?.keys() || [])].some((id) => id.startsWith(`${SU_ROOT}\n`))) { const asked = st.sudoAt?.get(SU_ROOT) || 0; sudoAfter = (hit && !sure(hit) ? 1 : 0) + rest.filter((v) => late(SU_ROOT, v.fp) <= asked).length; }   // 맞던 값(sure)은 세지 않는다 — 엔진이 늘 먼저 넣는다
    if (hit && comboOnly) rootLeft = rest.length > 0;
    else for (const v of rest) {
      if (used >= limit.perAccount) { rootBudgetHit = true; break; }   // 로그인 상한(budgetHit)과 따로 — 섞으면 로그인이 거부된 서버의 사유까지 '상한' 이 됐다
      rootTries.push({ fp: v.fp, value: v.value, ...curOf(v) }); used += 1;
    }
  }
  return { tries, rootTries, budgetHit, rootBudgetHit, rootLeft, rootMax: Math.max(-1, limit.perAccount - rootUsed), sudoAfter, holdHit };
}

/**
 * 지난번에 이 서버에 들어간 계정을 맨 앞으로(순수 · v3.141 — 설계 §4-1 H4 ④ '탐색 순서는 직전 기록 → 기본 순서'). 회차에 적힌 계정일 때만 — 적지 않은 계정을 더하지 않는다.
 * 왜: 적은 순서대로만 넣으면 root 직접 로그인이 막힌 서버마다, 회차를 만들 때마다 root 의 거부가 쌓이고 서버당 상한도 먼저 쓴다.
 */
export function knownFirst(family, accounts, last) {
  const hit = last ? accounts.find((a) => accountKey(family, a) === accountKey(family, last)) : null;
  return hit ? [hit, ...accounts.filter((a) => a !== hit)] : accounts;
}

/**
 * 장비 회차(iDRAC · ESXi)에서 바꿀 계정. 사람이 적은 이름이 먼저고, 비웠으면 iDRAC 은 **장비마다 등록부에 저장된 계정** · ESXi 는 root 다(v3.141 H15 — 예전에는 비움과 'root' 를 가리지 못했고,
 *   적은 이름보다 등록부의 이름이 먼저라 사람이 고른 계정이 아닌 계정을 바꿨다). v3.122 까지 만든 회차는 비움이 'root' 로 적혀 있다(`deviceExact` 없음) — 그 회차는 등록부의 계정이 먼저다.
 */
export const deviceAccount = (op, ref = {}) => { const a = op.cfg.accounts || {}; return (op.kind === 'esxi' || a.deviceExact === true ? a.device : ref?.account || a.device) || 'root'; };

/**
 * 앞서 알아낸 '이 서버의 sudo 는 로그인한 계정의 값으로 열리는가'(순수 · v3.141 반증 A4 · A7) — 엔진 입력에 싣는 `{ sudoSelf, sudoWho }` 또는 {}(모름). `sudoWho` = 그때 로그인한 계정: 엔진은 **그 계정으로 들어갔을 때만** 쓴다.
 * 없으면 엔진이 확인하느라 root 의 실패가 한 번 쌓일 수 있는 서버가 있다(pam_tally · targetpw). 사전 점검에도 싣는다 — 그 사이 sudo 설정을 고쳤을 수 있지만, 엔진이 다른 길을 다 본 뒤에 다시 묻는다(XA-9).
 * @param {string} family @param {{account?:string, accounts?:string}|null} seen 조사 기록 줄 @param {string[]} logins 이번에 로그인할 수 있는 계정들
 */
export function sudoSelfFor(family, seen, logins) {
  const v = family === 'linux' && seen?.account && seen.account !== 'root' && logins.includes(seen.account) ? jparse(seen.accounts, {})?.sudoSelf : undefined;
  return typeof v === 'boolean' ? { sudoSelf: v, sudoWho: seen.account } : {};
}

/** 대상 행 → 실행 입력의 바탕(값 없음 — 점검 · 변경 · 검증이 함께 쓴다). VM 의 주소는 지금 것이다(targets.movedVms) — 로그인은 번호로 하고, 주소는 법인 엣지가 자기 등록부에서 그 서버의 줄을 찾는 데만 쓴다. ESXi 도 지금 것이다(targets.movedHosts). */
export async function inputBase(t, ref) {
  const reg = ref.reg || t.key; const now = reg.startsWith('vm:') ? (await movedVms())(reg, ref.host, ref.family) : reg.startsWith('esxi:') ? (await movedHosts())(reg, ref.host) : null; const ip = sameIpNow(t.key, ref, now);
  return { key: t.key, reg, channel: t.channel, family: ref.family, host: now ? now.host : ref.host, port: ref.port, vcenterId: ref.vcenterId, vcUuid: ref.vcUuid, vmUuid: ref.vmUuid, moref: ref.moref, esxHost: ref.esxHost, sshPort: ref.sshPort, sameIp: ip.sameIp, ...(ip.late ? { _late: true } : {}) };   // _late — 겹치는지의 답이 뒤에 바뀔 수 있다(이 노드만 쓴다 — 엣지에 싣지 않는다)
}

/** 한 대의 실행 입력 만들기(값 포함 — 메모리에서만). mode 'precheck' = 앞서 맞은 조합이 통하지 않으면 다른 후보까지 넣어 본다(변경은 맞은 조합 하나만). */
export async function buildTargetInput(op, t, cands, mode = 'change') {
  const ref = jparse(t.ref, {});
  const set = op.cfg.settings; const acc = op.cfg.accounts; const base = await inputBase(t, ref);
  if (op.kind === 'esxi') return { ...base, tries: [{ account: deviceAccount(op, ref), fp: '', value: '' }], want: { extra: [] }, opts: { revert: false } };
  // Windows 는 이름의 대소문자를 가리지 않는다(v3.141) — 회차에 적은 이름을 이 서버의 원장 표기로 맞추고(현재 값을 찾는다 · 원장이 두 줄로 갈리지 않는다) 같은 계정은 하나로 센다
  const spell = await accountSpelling(t.key, ref.family, op.id); const db = await pwDb();
  const seen = db.get("SELECT account, accounts FROM survey WHERE key = ? AND login = 'ok'", t.key) || null;   // 이 서버의 마지막 점검 기록(어느 회차든)
  const accounts = op.kind === 'idrac' ? [deviceAccount(op, ref)] : knownFirst(ref.family, ref.family === 'windows' ? uniqAccounts('windows', acc.winLogin, spell) : acc.linuxLogin, seen?.account);
  // 원장의 현재 값을 어느 자리에 넣는가(v3.141 — 6B-8 · 7B 재현: 자리가 틀리면 맞는 후보에 닿기 전에 시도 상한이 찬다):
  //   ① 이 포탈이 바꿔 넣은 값 · 이번 후보에도 있는 값(지난번에 통했다) → 맨 앞
  //   ② 사람이 적었던 값(`ledger.TYPED`)인데 이번 후보에 없다 → 후보를 다 넣은 뒤(`left` — 사람이 뺀 것이다). 같은 서버일 수 있는 다른 기록에 **이 포탈이 바꿔 넣은 값**으로 적혀 있으면 포탈의 값이다(①)
  //   ③ 다른 등록에서 바뀌었다는 표지가 있다 → 이번 후보에 있으면 **사람이 적은 그 자리**(`old` — 되돌렸다고 알고 적은 것일 수 있다 · 앞당기지도 미루지도 않는다), 없으면 맨 뒤에서 한 번. 표지가 달린 뒤에 그 값이 이 서버에서 통했으면 표지가 없는 것과 같다
  const near = nearOf(db, t.key, hintOf(t.key, t.name, ref));
  const st = await attemptState(t.key, { windowMs: set.tryWindowMin * 60_000, family: ref.family, twinKeys: near });   // 같은 서버(일 수 있는) 기록의 거부도 센다 — 횟수만
  const values = []; const left = []; const typed = new Map(); const peers = peersOf(db, t.key); const given = new Set(cands.map((c) => c.fp));
  const byHand = new Set(db.all(`SELECT account FROM ledger WHERE key = ? AND ${TYPED()}`, t.key).map((r) => r.account));
  const marks = new Map([...elsewhereIn(db, t.key)].map(([a, ts]) => [accountKey(ref.family, a), ts]));
  const idsOf = (v) => { const a = accountKey(ref.family, v.account); return [`${a}\n${v.fp}`, ...(a === 'root' ? [`${SU_ROOT}\n${v.fp}`] : [])]; };   // root 의 값은 su 로 넣은 것도 그 값이다
  const goneAt = (v) => { const at = marks.get(accountKey(ref.family, v.account)); return at != null && !idsOf(v).some((id) => (st.okAt.get(id) || 0) > at) ? at : 0; };
  for (const a of new Set([...accounts, 'root'])) {
    // 지웠다 다시 등록한 같은 서버(번호가 다른 기록)의 지금 값 — 이 기록에 쓸 값이 없을 때만 한 번(`other` — 이 기록에서 맞았던 값으로 치지 않는다). 짝(다른 통로)의 값은 읽지 않는다
    const other = peers.length ? await peerValue(t.key, a, ref.family, peers) : null; if (other) values.push({ account: a, fp: await fingerprint(other), value: other, other: true });
    const cur = await currentValue(t.key, a); if (!cur.ok) continue;
    const v = { account: a, fp: await fingerprint(cur.value), value: cur.value };
    if (goneAt(v) && given.has(v.fp)) typed.set(v.fp, [...(typed.get(v.fp) || []), { ...v, old: true }]);
    else if (!goneAt(v) && byHand.has(a) && !given.has(v.fp) && !madeElsewhere(db, near, a, ref.family, v.value)) left.push({ ...v, left: true });
    else values.push(v);
  }
  for (const c of cands) { for (const v of typed.get(c.fp) || []) values.push(v); values.push({ account: null, fp: c.fp, value: c.value }); }
  for (const v of left) values.push(v);
  // 원장의 현재 값은 이 서버에서 맞았던 값이다(검증 · 로그인이 확인된 것만 들어간다) — 다만 **그 길로** 맞았던 것만 친다: 직접 로그인은 이 서버에서 로그인된 적이 있는 계정만
  //   (admin → su 로 바꾼 서버의 root 를 직접 로그인에 창마다 다시 넣지 않게), su 는 root 의 값.
  //   같은 서버의 다른 줄이 그 뒤에 바꾼 계정의 값은 반대다 — 옛 값인 줄 안다. 맨 뒤에서 한 번만 넣어 본다(통하면 같은 서버가 아니었거나 누가 되돌린 것이다 — `ledger.putCurrent` 가 표지를 거둔다).
  //   맨 앞에 두면 다음 회차마다 상한의 한 번을 먼저 쓰고, root 는 상한을 보지 않는 값(sure)으로 나갔다(재현).
  {
    const direct = new Set(loggedInAs(db, t.key).map((a) => accountKey(ref.family, a)));
    for (const v of values) if (v.account != null && !v.other) {
      const ids = idsOf(v); const at = v.old ? 0 : goneAt(v);
      if (at) for (const id of ids) { st.unclearAt.set(id, Math.max(at, st.unclearAt.get(id) || 0)); st.unclearRuns.set(id, Math.max(2, st.unclearRuns.get(id) || 0)); }
      else for (const id of ids) if (id !== ids[0] || direct.has(accountKey(ref.family, v.account))) st.okBefore.add(id);
    }
  }
  let combo = jparse(t.combo, null);
  // 사전 점검에서 맞은 조합은 **그 뒤 이 회차가 바꾼 계정**에는 낡았다 — 그 계정은 원장의 현재 값(방금 검증한 새 값)으로 바꿔 넣는다.
  //   (v3.93: 일부만 바뀐 서버를 다시 돌리면 su 에 옛 root 값을 넣어 거부 1회 + '승격 불가' 로 제외됐다.) 다른 계정 · 이전 작전의 원장 값은 건드리지 않는다.
  if (combo) {
    const mine = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).map((r) => r.account));
    const curFp = (a) => values.find((v) => v.account === a)?.fp;
    combo = { ...combo };
    if (combo.a && mine.has(combo.a) && curFp(combo.a)) combo.fp = curFp(combo.a);
    if (combo.rfp && mine.has('root') && curFp('root')) combo.rfp = curFp('root');
  }
  const picked = pickTries({ accounts, values, st, limit: { perAccount: set.perAccountTries, perTarget: set.perTargetTries }, combo, comboOnly: mode !== 'precheck', wantSu: ref.family === 'linux' && accounts.some((a) => a !== 'root'), family: ref.family });   // root 로만 들어가는 회차에는 su 가 없다
  // 추가 계정도 같은 표기로 — 로그인 계정을 다른 대소문자로 또 적으면 같은 계정을 두 번(서로 다른 값으로) 바꾸게 된다. 엔진은 글자로 중복을 거르므로 표기를 여기서 맞춘다.
  const spellAll = new Map([...accounts.map((a) => [accountKey(ref.family, a), a]), ...spell]);
  const extra = uniqAccounts(ref.family, (acc.extra || []).filter((a) => (ref.family === 'windows' ? WIN_ACCOUNT_RE : ACCOUNT_RE).test(a)), spellAll);
  return {
    ...base, tries: picked.tries, rootTries: picked.rootTries, rootMax: picked.rootMax, sudoAfter: picked.sudoAfter, budgetHit: picked.budgetHit, _rootBudgetHit: picked.rootBudgetHit, _rootLeft: picked.rootLeft, _holdHit: picked.holdHit && !picked.tries.length,
    ...sudoSelfFor(ref.family, seen, picked.tries.map((x) => x.account)),
    want: op.kind === 'idrac' ? { extra: [] } : { root: acc.root, login: acc.loginSelf, extra },
    opts: { winMode: set.winMode, revert: set.revert !== false },
    _fpValue: new Map(values.map((v) => [v.fp, v.value])),   // 결과의 지문 → 이전 값(원장에 남길 때만 쓴다 · 밖으로 내보내지 않는다)
    _combo: combo,                                           // 사전 점검에서 통한 조합(그 뒤 이 회차가 바꾼 계정은 새 값의 지문) — 보내기 직전에 원장에 남긴다
    _logins: accounts,                                       // 이 서버에서 로그인해 볼 계정(원장 표기) — '로그인에 쓴 계정' 을 바꾸는 회차에서 새 값을 만든 계정이 아직 바꿀 계정인지 가린다(`wantPlanned`)
  };
}

/**
 * 새 값을 만들어 둔 계정(예정) 가운데 이 회차가 **아직 바꾸려는** 계정(순수) — 회차의 선택(root · 로그인 계정 · 추가 계정)으로 가른다.
 *  · 사전 점검 때와 **다른 계정으로 로그인되는** 서버(v3.141 — 재현 `pwrotateHunt3123d`): 엔진은 '지금 로그인한 계정' 만 바꿀 계정으로 삼으므로, 앞서 새 값을 만든 로그인 계정이 빠진 채
 *    '변경됨' 이 되거나(예정 값이 남는다) 다시 돌려도 '새 값이 없음' 으로 막혔다. 그 계정을 추가 계정으로 넘겨 이번 접속에서 함께 바꾼다(옛 판본 엣지도 추가 계정은 안다).
 *  · 회차가 고르지 않은 계정(선택을 껐는데 옛 판이 새 값을 만들어 둔 것)은 `drop` — 보내지 않는다.
 * @param {object} input `buildTargetInput` 의 결과 @param {string[]} names 예정 값이 있는 계정 @returns {{extra:string[], drop:string[]}}
 */
export function wantPlanned(input, names) {
  const fam = input.family; const k = (a) => accountKey(fam, a); const want = input.want || {};
  if (fam === 'device') return { extra: want.extra || [], drop: [] };
  const extra = [...(want.extra || [])]; const have = new Set(extra.map(k)); const logins = new Set((input._logins || []).map(k)); const drop = [];
  for (const a of names) {
    if (have.has(k(a)) || (fam === 'linux' && want.root && a === 'root')) continue;
    if (want.login !== false && logins.has(k(a))) { extra.push(a); have.add(k(a)); } else drop.push(a);
  }
  return { extra, drop };
}

/* ── 단계 대상 고르기 ───────────────────────────────────────────────────── */

/**
 * 단계에 넣을 서버 고르기(순수).
 * @param {object[]} eligible 지금 바꿀 수 있는 서버(사전 점검 통과 · 새 값 있음 · 대기) — seq 순
 * @param {object} p { wave, waves:[비율], pilotCount, denomByCorp:Map<corp, 사전 점검 통과 전체 수>, assignedByCorp:Map<corp, 이미 단계에 넣은 수>, corps?:Set, keys?:Set, shut?:Set, stuck?:Map }
 *   shut = 지금 허용 시간 밖인 서버(`runner.shutNow`) · stuck = 지금 보낼 곳이 없는 서버(`runner.blocks`) — **지금 보낼 수 있는 서버를 먼저** 고르고 남는 자리에만 이 차례로 넣는다. 한 법인 안에서도 창이 갈리는데(사람이 등록한 서버는 주소가 같은 목록 서버의 법인도 열려 있어야 한다) 번호 차례로만 뽑으면,
 *   창이 함께 열리지 않는 한두 대가 늘 앞에서 뽑혀 시작이 거절되고 같은 법인의 나머지가 영영 시작되지 않았다(4차 반증 재현: 20대 가운데 두 대 때문에 18대).
 */
export function pickWave(eligible, { wave, waves = [100], pilotCount = 5, denomByCorp = new Map(), assignedByCorp = new Map(), denomByPart = new Map(), assignedByPart = new Map(), corps = null, keys = null, shut = null, stuck = null }) {
  const pool = corps ? eligible.filter((t) => corps.has(t.corp)) : eligible;
  const turnOf = (t) => (stuck?.has(t.key) ? 2 : shut?.has(t.key) ? 1 : 0);
  const turns = shut?.size || stuck?.size ? [0, 1, 2].map((n) => pool.filter((t) => turnOf(t) === n)) : [pool];
  // 사람이 고른 서버 — 시험 단계에서만, 그리고 시험 대수를 넘지 않는다(v3.92 반증 D1: 키 목록으로 시험 상한 · 2인 승인을 건너뛸 수 있었다)
  if (keys && wave === 0) return pool.filter((t) => keys.has(t.key)).slice(0, Math.max(0, pilotCount));
  if (wave === 0) {
    // 시험: 법인 · 종류를 돌아가며 한 대씩(한 묶음에 치우치지 않게)
    const out = [];
    for (const list of turns) {
      const groups = new Map();
      for (const t of list) { const g = `${t.corp}\n${t.kind}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); }
      const lists = [...groups.values()];
      for (let i = 0; out.length < pilotCount && lists.some((l) => l.length > i); i++) for (const l of lists) { if (l[i] && out.length < pilotCount) out.push(l[i]); }
    }
    return out;
  }
  const pct = waves[Math.min(waves.length, wave) - 1] ?? 100;
  if (pct >= 100) return pool;
  // 법인마다 누적 비율까지. 그 안에서 **목록에서 온 서버와 사람이 등록한 서버에도 비율을 따로** 맞춘다(시험 단계가 종류를 돌아가며 고르는 것과 같은 까닭) — 번호 차례로만 뽑으면 앞쪽인 VM 이 25% 단계에
  //   몰려, 단계대로 돌린 평범한 회차가 '승인 없이 바꾼 VM 이 비율을 넘었다' 에 걸린다. 한쪽에 넣을 서버가 모자라면(새 값이 아직 없다) 나머지는 어느 쪽이든 채운다 — 단계가 멈춰 있지 않게.
  const left = (denom, done) => { const m = new Map(); const of = (k) => { if (!m.has(k)) m.set(k, Math.ceil(((denom.get(k) || 0) * pct) / 100) - (done.get(k) || 0)); return m.get(k); }; return { of, use: (k) => m.set(k, of(k) - 1) }; };
  const byCorp = left(denomByCorp, assignedByCorp); const byPart = left(denomByPart, assignedByPart); const picked = new Set();
  for (const list of turns) for (const share of [true, false]) for (const t of list) if (!picked.has(t) && byCorp.of(t.corp) > 0 && (!share || byPart.of(partOf(t)) > 0)) { picked.add(t); byCorp.use(t.corp); byPart.use(partOf(t)); }
  return pool.filter((t) => picked.has(t));
}
/** 한 법인 안의 두 부분 — 목록(vCenter)에서 온 서버와 사람이 등록한 서버. */
const partOf = (t) => `${t.corp}
${isTyped(t.kind) ? 'typed' : ''}`;

/**
 * 한 법인의 다음 단계(순수) — 그 법인이 지금까지 단계에 넣은 대수에서 유도한다. 한 대도 넣지 않았으면 시험(0), 아니면 누적 비율을 아직 못 채운 첫 단계.
 * 비율이 작아 이미 채운 단계는 저절로 건너뛴다(대상이 적은 법인). 마지막 단계는 건너뛰지 않는다.
 */
export function corpStage({ assigned = 0, denom = 0, waves = [100] }) {
  if (!(assigned > 0)) return 0;
  for (let w = 1; w < waves.length; w += 1) { const pct = waves[w - 1]; if (pct >= 100 || assigned < Math.ceil((denom * pct) / 100)) return w; }
  return waves.length;
}

/**
 * 단계 계산의 재료(순수) — 법인별 분모(사전 점검 통과 **또는 아직 점검하지 않은 대기** · 제외 · 건너뜀 아님) · 이미 단계에 넣은 수 · 회차의 시험 대수 합계 · 점검을 통과한 서버가 있는 법인(`passed`).
 *  아직 점검하지 않은 서버도 이 회차에서 바뀔 서버다 — 빼면 100대 가운데 몇 대만 먼저 점검해 바꾸는 조심스러운 순서에서, 점검한 몇 대만으로 비율을 따져 두 번째 시작이 '전체 단계' 가 된다(3차 반증 ZC-10).
 *  점검에서 걸린 서버(불일치 · 닿지 못함)는 세지 않는다 — 다시 점검해 통과하면 그때 든다.
 * `runner.previewWave`(다음 단계 고르기)와 `opView`(화면 표시)가 같은 셈을 쓴다 — 두 벌로 두지 말 것.
 * @param {Array<{corp:string, kind?:string, wave:number, state:string, pre_state:string|null, n?:number}>} rows 회차의 대상 행(묶어 센 것이면 `n` = 대수) · kind 는 부분별 수(`…ByPart` — `pickWave`)에만 쓴다
 */
export function stageTally(rows = []) {
  const denomByCorp = new Map(); const assignedByCorp = new Map(); const denomByPart = new Map(); const assignedByPart = new Map(); const passed = new Set(); let piloted = 0; const add = (m, k, n) => m.set(k, (m.get(k) || 0) + n);
  for (const r of rows) {
    if (!(r.pre_state === 'pending' || isUnchecked(r)) || r.state === 'excluded' || r.state === 'skipped') continue;
    const n = r.n ?? 1; add(denomByCorp, r.corp, n); add(denomByPart, partOf(r), n); if (r.pre_state === 'pending') passed.add(r.corp);
    if (r.wave >= 0) { add(assignedByCorp, r.corp, n); add(assignedByPart, partOf(r), n); }
    if (r.wave === 0 && r.state !== 'pending') piloted += n;   // 시험에 **실제로 보낸** 서버만 — 넣기만 하고 멈춘 시험을 근거로 다른 법인이 시험을 건너뛰지 않게(v3.141)
  }
  return { denomByCorp, assignedByCorp, denomByPart, assignedByPart, passed, piloted };
}
/** 아직 점검하지 않은 대기 서버인가(점검이 결과를 적기 전 · 점검부터 다시 하기로 돌린 것). */
export const isUnchecked = (r) => r.pre_state == null && r.state === 'pending';

/** 한 법인의 다음 단계(순수) — corpStage + '시험은 회차에 한 번'(시험에 넣은 서버가 있으면 아직 0대인 법인은 첫 비율 단계부터). */
export function nextStageOf({ assigned = 0, denom = 0, waves = [100], piloted = 0 }) {
  const st = corpStage({ assigned, denom, waves });
  return st === 0 && piloted > 0 ? 1 : st;
}

/**
 * 법인별 단계 요약(순수 · 값 없음) — 화면이 '지금 단계' 를 회차 전역 번호(`wave`) 대신 이 값으로 보인다.
 *  · 법인마다 { started, next, assigned, denom, left }: started = 그 법인이 마지막으로 넣은 단계(없으면 -1) · next = 다음에 시작하면 들어갈 단계(더 넣을 서버가 없으면 null) ·
 *    assigned = 단계에 넣은 대수 · denom = 단계 비율의 분모(`stageTally`) · left = 아직 단계에 넣지 않은 대수(대기 · 사전 점검 통과 — 새 값이 있는지는 보지 않는다).
 *  · 전체 { min, max, nextMin, nextMax, mixed, piloted }: started 의 최소 · 최대(사전 점검을 통과한 서버가 있는 법인만) · next 의 최소 · 최대(더 넣을 법인만 · 없으면 null) ·
 *    mixed = 법인마다 단계가 다르다 · piloted = 회차의 시험 대수 합계.
 */
export function stageView(rows = [], waves = [100]) {
  const { denomByCorp, assignedByCorp, passed, piloted } = stageTally(rows);
  const started = new Map(); const left = new Map();
  for (const r of rows) {
    if (r.pre_state !== 'pending' || r.state === 'excluded' || r.state === 'skipped') continue;
    if (r.wave >= 0) started.set(r.corp, Math.max(started.get(r.corp) ?? -1, r.wave));
    else if (r.state === 'pending') left.set(r.corp, (left.get(r.corp) || 0) + (r.n ?? 1));
  }
  const byCorp = new Map(); const st = []; const nx = [];
  for (const [corp, denom] of denomByCorp) {
    if (!passed.has(corp)) continue;   // 점검을 통과한 서버가 아직 없는 법인
    const assigned = assignedByCorp.get(corp) || 0; const l = left.get(corp) || 0;
    const e = { started: started.get(corp) ?? -1, next: l > 0 ? nextStageOf({ assigned, denom, waves, piloted }) : null, assigned, denom, left: l };
    byCorp.set(corp, e); st.push(e.started); if (e.next != null) nx.push(e.next);
  }
  const min = st.length ? Math.min(...st) : -1; const max = st.length ? Math.max(...st) : -1;
  return { byCorp, stages: { min, max, nextMin: nx.length ? Math.min(...nx) : null, nextMax: nx.length ? Math.max(...nx) : null, mixed: min !== max, piloted } };
}

/** 시험 대수 상한(순수) — 2인 승인이 켜져 있으면 대상의 LIMITS.pilotSharePct % (적어도 LIMITS.pilotFloor 대)까지. 꺼져 있으면 설정 상한(LIMITS.pilotMax)만. */
export function pilotCap(total, twoPerson) {
  if (!twoPerson) return LIMITS.pilotMax;
  return Math.min(LIMITS.pilotMax, Math.max(LIMITS.pilotFloor, Math.ceil((Math.max(0, Number(total) || 0) * LIMITS.pilotSharePct) / 100)));
}

/* ── 사람이 정리하는 동작 ───────────────────────────────────────────────── */

export const isTerminal = (state) => TERMINAL.has(state);
export const knownState = (state) => STATES.includes(state);
