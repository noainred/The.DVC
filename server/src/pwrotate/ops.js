/**
 * pwrotate/ops.js — 회차(op)의 저장 · 조회 · 순수 판정(시도 예산 · 단계 대상 고르기 · 승인 표지).
 * 실행(접속)은 runner.js 가 한다 — 이 파일은 DB 와 계산만.
 *
 * 되돌리면 안 되는 규칙(설계 §4-1)
 *  · 회차는 만들 때 설정을 **사본으로 고정**한다(cfg.settings) — 진행 중인 회차의 2인 승인 · 시도 상한을 설정 변경으로 바꿀 수 없다.
 *  · 기존 후보 값은 `op_cands` 에 **항상 봉인**해 둔다(전역 저장 정책과 무관 — vault.sealAlways). 회차를 닫으면 지운다(결과를 모르는 서버에 들어갈 때 쓴 값만 그 서버가 정리될 때까지 남긴다 — `dropCands`).
 *  · 회차 비밀 문구 · 씨앗 · 단일 비밀번호는 저장하지 않는다(같은 값을 다시 넣었는지 대조할 지문만 — 풀 수 없다).
 *  · 넣을 조합은 **시도 예산** 안에서만 고른다. 한 번 거부된 (계정, 값)은 다시 넣지 않는다. 자동 재시도 없음.
 *  · 응답에 값(비밀번호)을 싣지 않는다 — 지문도 응답에는 싣지 않는다(내부 대조용).
 */
import crypto from 'node:crypto';
import { pwDb, jparse } from './db.js';
import { sealAlways, openStrict } from './vault.js';
import { fingerprint, attemptState, currentValueAt, verifiedAt, heldElsewhere, holdsOf, opNames } from './ledger.js';
import { endpointOf, endpointOfRow } from './endpoint.js';
import { METHODS, SINGLE_SCOPES, normalizeRule, directoryAccountsIn, DIRECTORY_ACCOUNT_TEXT } from './policy.js';
import { ACCOUNT_RE } from './linux.js';
import { WIN_ACCOUNT_RE } from './windows.js';
import { TERMINAL, STATES, summarize } from './classify.js';
import { loadSettings, LIMITS } from './settings.js';
import { loadTargets, filterTargets, OS_KINDS } from './targets.js';
import { unsavedNotes } from './unsaved.js';

export const OP_KINDS = Object.freeze(['os', 'esxi', 'idrac']);
/**
 * 포탈에 **공통 계정 저장처가 있는** 회차 종류(v3.118 2차 R4) — 닫을 때의 갱신 · 작전 단위 다시 판정(`credsync`)이 보는 종류와 같다(ESXi 는 저장하는 곳이 없다 · 시험이 credsync 소스와 대조한다).
 *   화면은 `opView().sharedStore` 로만 '공통 계정 다시 판정…' 을 연다(종류 이름을 화면에 박지 않는다).
 */
export const SHARED_STORE_KINDS = Object.freeze(['os', 'idrac']);
/**
 * 그 가운데 **작전 단위 다시 판정(`credsync.rejudgeShared`)으로 실제 갱신될 수 있는** 종류(v3.118 3차 F5) — 다시 판정은 '닫는 회차' 가 없어 로그인 확인 없이 쓰는 저장처를
 *   전부 건너뛴다(`credsync` 의 `blindOk` — iDRAC 스캔 대역 · iDRAC 공통 계정 · 게스트 공용 값). 로그인 확인을 거쳐 쓰는 저장처(OS 공통 계정 — `saveAccountChecked`)가 있는 종류만 여기 든다.
 *   iDRAC 회차에 '다시 판정…' 단추를 보이면 눌러도 늘 '건너뜀' 이다 — 화면은 `opView().sharedRejudge` 로만 단추를 연다(시험이 credsync 소스의 판정과 대조한다).
 */
export const REJUDGE_KINDS = Object.freeze(['os']);
export const MAX_CANDS = 5;
export const MAX_TARGETS = 20_000;
export const APPROVAL_TTL_MS = 30 * 60_000;
const ACTIVE = "('idle','running','paused')";
const now = () => Date.now();
const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const opError = (status, reason, extra = {}) => Object.assign(new Error(reason), { status, expose: true, ...extra });
export { opError };

/* ── 만들기 ─────────────────────────────────────────────────────────────── */

/**
 * 범위 정제. **지정하지 않은 칸(없음 · undefined · null)만 '전체'** 다 — 칸이 왔는데 형이 틀리거나 일부가 정제에서 떨어지면 거절한다(v3.116 점검 D1).
 * 예전에는 그런 칸이 말없이 빈 목록이 되어 '범위 없음 = 전 대상' 으로 회차가 만들어졌다(고른 서버 목록의 형이 틀리면 전 대상 회차).
 *  · 목록 칸(vcenterIds · kinds · keys): 배열이어야 하고, 항목은 전부 빈칸 아닌 글자 · 형식 · 상한 안이어야 한다(하나라도 떨어지면 400 — 일부만으로 만들지 않는다).
 *    빈 배열은 vcenterIds · kinds 에서는 '가리지 않음'(화면이 그렇게 보낸다), **keys 에서는 '고른 서버 없음' 이라 거절**한다.
 *  · kinds 는 OS 회차에서만(다른 종류의 회차에 값이 오면 거절) · ad 는 any · joined · unjoined · folder 는 { vcenterId, path } 글자.
 */
const KEY_RE = /^[A-Za-z]{1,8}:[^\s]{1,280}$/;
function normalizeScope(input, kind) {
  const bad = (what) => opError(400, `범위의 ${what} 값이 올바르지 않습니다 — 회차를 만들지 않았습니다(범위를 다시 고르세요)`, { code: 'bad-scope' });
  if (input == null) input = {};
  if (typeof input !== 'object' || Array.isArray(input)) throw bad('형식');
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

/**
 * 회차 만들기. 대상 목록을 지금의 인벤토리로 굳히고(이후 인벤토리가 바뀌어도 이 회차의 대상은 그대로), 후보 값을 봉인해 둔다.
 * @param {object} input { campaign, kind, title, scope, method, rule, singleScope, accounts:{linuxLogin, winLogin, root, loginSelf, extra}, candidates:[string], pilotCount }
 */
/**
 * 회차 만들기 본문의 **형식 검사**(순수 — 대상 목록 · 설정 · 금고 · DB 를 읽지 않는다. v3.118). 틀리면 400 을 던지고, 맞으면 정리한 값을 돌려준다.
 *   판정은 이 함수 **하나**다: 라우트가 OTP 확인 앞에서 부르고(`PRE_OTP` — 형식이 틀린 요청에 1회용 OTP 를 쓰지 않게), `createOp` 도 첫 줄에서 같은 함수를 부른다
 *   (예전에는 같은 검사가 라우트와 createOp 에 두 벌 있었다 — 시험이 같은 입력으로 대조했지만 한쪽만 고치면 어긋났다). 값(후보)은 문구에 싣지 않는다.
 * @returns {{kind:string, campaign:string, method:string, rule:object|null, accounts:object, candidates:string[]}} accounts = 본문의 계정 묶음(정리 전) · candidates = 빈 칸을 뺀 후보
 */
export function createOpFormat(input = {}) {
  const b = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  // 글자 칸에 배열 · 객체가 오면 글자로 바꿔 받지 않는다(v3.116 점검 D12 — `String(['a'])` 는 'a' 다)
  for (const [k, label] of [['campaign', '작전 이름'], ['title', '제목'], ['kind', '회차 종류'], ['method', '새 비밀번호 방식'], ['singleScope', '단일 비밀번호 범위']]) {
    if (b[k] != null && typeof b[k] !== 'string') throw opError(400, `${label} 칸의 형식이 올바르지 않습니다(글자여야 합니다)`, { code: 'bad-input' });
  }
  const kind = OP_KINDS.includes(b.kind) ? b.kind : null;
  if (!kind) throw opError(400, '회차 종류(os · esxi · idrac)를 고르지 않았습니다');
  const campaign = s(b.campaign, 80);
  if (!/^[^\s][^\r\n\t]{1,79}$/.test(campaign)) throw opError(400, '작전 이름은 2~80자여야 합니다');
  const method = METHODS.includes(b.method) ? b.method : null;
  if (!method) throw opError(400, '새 비밀번호 방식을 고르지 않았습니다');
  let rule = null;
  if (method === 'compose') { const n = normalizeRule(b.rule || {}); if (!n.ok) throw opError(400, n.errors[0], { errors: n.errors }); rule = n.rule; }
  const a = b.accounts && typeof b.accounts === 'object' ? b.accounts : {};
  // 디렉터리(도메인) 계정 꼴은 받지 않는다 — 틀린 후보가 도메인 쪽에 거부로 쌓여 그 계정이 도메인 전체에서 잠긴다(B10). 예전에는 말없이 걸러 기본 계정으로 대체했다.
  if ([a.linuxLogin, a.winLogin, a.extra].some((l) => directoryAccountsIn(l).length)) throw opError(400, DIRECTORY_ACCOUNT_TEXT);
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
  return { kind, campaign, method, rule, accounts: a, candidates };
}

/** 뺀 까닭이 풀리면 '다시 대기로' 돌릴 수 있는 사유 — 웹 `pwText.canRetry` 와 같은 집합(시험이 대조한다). */
export const BACKABLE = Object.freeze(['endpoint-moved', 'target-gone', 'in-other-op']);
/** 점검이 '그 서버가 아니다' 로 뺀 대상인가 — 회차는 그 서버를 놓은 것이다(안내가 '새 회차에서 하세요' 다 · 77회차: 앞 회차를 닫을 때까지 새 회차가 '다른 회차가 잡고 있음' 으로 뺐다). */
export const letGo = (t) => t.state === 'pending' && t.pre_state === 'excluded' && (t.pre_reason === 'endpoint-moved' || t.pre_reason === 'target-gone');
/** 열린 회차가 잡고 있는 서버들(except 회차의 것은 뺀다) — 새 회차 만들기 · 다시 대기로 · 다시 점검이 전부 이 규칙 하나를 본다(두 회차가 한 서버를 바꾸지 않게). */
export const heldKeys = (db, except = '') => new Set(db.all(`SELECT t.key AS key, t.state AS state, t.pre_state AS pre_state, t.pre_reason AS pre_reason FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE o.id != ? AND o.status IN ${ACTIVE} AND t.state NOT IN ('excluded','skipped')`, except).filter((t) => !letGo(t)).map((t) => t.key));

export async function createOp(input = {}, { by = '', _targets = null } = {}) {
  // 형식(글자 칸 · 종류 · 작전 이름 · 방식 · 규칙 · 디렉터리 계정 꼴 · 후보)은 `createOpFormat` 하나 — 라우트의 OTP 앞 검사와 같은 함수다
  const { kind, campaign, method, rule, accounts: a, candidates: rawCands } = createOpFormat(input);
  const singleScope = method === 'single' ? (SINGLE_SCOPES.includes(input.singleScope) ? input.singleScope : 'corp') : null;

  const settings = loadSettings();
  const list = (v, re, d) => { const r = Array.isArray(v) ? [...new Set(v.map((x) => s(x, 40)).filter((x) => re.test(x)))].slice(0, LIMITS.accounts) : []; return r.length ? r : [...d]; };
  const accounts = {
    linuxLogin: list(a.linuxLogin, ACCOUNT_RE, settings.linuxLogin), winLogin: list(a.winLogin, WIN_ACCOUNT_RE, settings.winLogin),
    root: a.root !== false, loginSelf: a.loginSelf !== false,
    extra: Array.isArray(a.extra) ? [...new Set(a.extra.map((x) => s(x, 40)).filter((x) => ACCOUNT_RE.test(x) || WIN_ACCOUNT_RE.test(x)))].slice(0, LIMITS.accounts) : [],
    device: ACCOUNT_RE.test(s(a.device, 40)) ? s(a.device, 40) : 'root',
  };
  const scope = normalizeScope(input.scope, kind);
  let pilotCount = Math.min(LIMITS.pilotMax, Math.max(1, Math.floor(Number(input.pilotCount)) || 5));

  const loaded = _targets || await loadTargets(kind);
  const rows = filterTargets(loaded.rows, scope);
  if (!rows.length) throw opError(400, '고른 범위에 대상이 없습니다');
  if (rows.length > MAX_TARGETS) throw opError(400, `대상이 ${MAX_TARGETS.toLocaleString()}대를 넘습니다 — 법인을 나눠 회차를 만드세요`);
  // 2인 승인이 켜진 회차의 시험 대수 상한(v3.93 점검 ④-1 재현: 시험 200대로 잡으면 승인 없이 200대를 바꿨다) — 대상의 일부만 시험이 되게 한다.
  pilotCount = Math.min(pilotCount, pilotCap(rows.length, settings.twoPerson !== false));

  // 봉인은 트랜잭션 밖에서 먼저(실패하면 아무것도 쓰지 않는다)
  const cands = [];
  for (const v of rawCands) { const fp = await fingerprint(v); if (!cands.some((c) => c.fp === fp)) cands.push({ fp, sealed: sealAlways(v) }); }

  const db = await pwDb();
  const id = `op-${crypto.randomBytes(8).toString('hex')}`;
  const ts = now();
  const cfg = { scope, method, rule, singleScope, accounts, pilotCount, settings, secretFp: null, plannedAt: null, reverifyAt: null, reverifiedAt: null };
  db.tx(() => {
    db.run('INSERT INTO ops (id, campaign, kind, scope, title, status, phase, wave, cfg, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      id, campaign, kind, scope.folder ? 'folder' : 'fleet', s(input.title, 120), 'idle', 'created', -1, JSON.stringify(cfg), s(by, 64), ts, ts);
    cands.forEach((c, i) => db.run('INSERT INTO op_cands (op_id, idx, account, fp, sealed) VALUES (?,?,?,?,?)', id, i, null, c.fp, c.sealed));
    // 대상 수만큼 조회하지 않는다(2만 대 × 2문장이 이벤트 루프를 잡는다) — 두 문장으로 집합을 만들어 대조
    const busy = heldKeys(db);
    const doneHere = campaignDoneKeys(db, campaign, accounts);
    let seq = 0;
    for (const r of rows) {
      let state = 'pending'; let reason = ''; let detail = null;
      if (r.channel === 'none') { state = 'excluded'; reason = r.noChannel || 'no-channel'; if (r.dupOf) detail = s(`같은 주소로 먼저 등록된 서버가 있습니다(${s(r.dupName, 80) || r.dupOf}) — 그 서버 쪽에서 바꿉니다`, 300); }
      else if (r.adDc === true) { state = 'excluded'; reason = 'domain-controller'; }          // AD 목록이 도메인 컨트롤러라고 한 서버
      else if (r.laps === true) { state = 'excluded'; reason = 'laps'; }
      else if (busy.has(r.key)) { state = 'excluded'; reason = 'in-other-op'; }
      else if (!r.split && doneHere.has(r.key) && doneHere.get(r.key)(r.family, endpointOfRow(r))) { state = 'skipped'; reason = ''; }   // 같은 작전에서 바꿀 계정이 **전부** 변경 · 검증됨(일부만 바뀐 서버는 남은 계정을 바꾸러 다시 들어간다). 어느 장비인지 말이 갈리는 서버(split — 77회차)는 끝났다고 하지 않는다
      const ref = { host: r.ip, port: r.port || 0, vcenterId: r.vcenterId, moref: r.moref || '', esxHost: r.esxHost || '', family: r.family, hostName: r.hostName || r.name, account: r.account || '', folderPath: r.folderPath ?? null, corpName: r.corpName, alt: r.alt || '', uuid: r.uuid || '', twin: twinView(r.twin) };   // twin — 같은 서버의 다른 통로(v3.118 · 칸은 항상 있다: 짝이 없으면 null — 실행기가 '칸 없음 = 옛 회차' 와 구별한다)
      db.run('INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ip, ref, ad, state, reason, detail) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        id, r.key, seq++, r.corp, r.exec, r.kind, r.channel, s(r.name), s(r.ip, 64), JSON.stringify(ref), r.ad || 'unknown', state, reason, detail);
    }
  });
  return { id, targets: rows.length, candidates: cands.length };
}

/* ── 같은 작전에서 이미 끝난 서버 ───────────────────────────────────────── */

/** 사전 점검이 '바꿀 수 없다' 고 확정한 사유 — 이 사유로 빠진 계정은 '남은 계정' 이 아니다(못 읽음 unknown-local 은 넣지 않는다 — 모름은 끝난 것이 아니다). */
const SETTLED_SKIP = new Set(['account-missing', 'directory-account', 'account-locked']);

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
  const settled = new Set((survey?.skipped || []).filter((x) => x && typeof x.account === 'string' && SETTLED_SKIP.has(x.why)).map((x) => x.account));
  const done = (a) => verified.has(a) || settled.has(a);
  const login = typeof survey?.account === 'string' ? survey.account : '';
  if (family === 'linux' || family === 'windows') {
    const need = new Set(); const extra = Array.isArray(acc.extra) ? acc.extra : [];
    const loginSelf = family === 'windows' || acc.loginSelf !== false;
    if (family === 'linux' && acc.root !== false) need.add('root');
    for (const a of extra) need.add(a);
    if (loginSelf) { if (!login) return false; need.add(login); }
    // 원장에 남은 계정 가운데 이 회차가 바꿀 수 있는 것만(이 회차가 원하지 않는 계정 때문에 매 회차 다시 들어가지 않게)
    const could = new Set([...(family === 'linux' && acc.root !== false ? ['root'] : []), ...extra, ...(loginSelf ? (family === 'windows' ? acc.winLogin : acc.linuxLogin) || [] : [])]);
    for (const a of others) if (could.has(a)) need.add(a);
    return [...need].every(done);
  }
  // 장비(iDRAC · ESXi) — 계정은 장비 계정 하나다. 원장에 남은 계정이 없어야 한다.
  return others.every(done) && (!login || done(login));
}

/**
 * 이 작전에서 검증된 계정이 있는 서버 → 판정 함수(family · 지금 접속처를 받아 campaignDone). 대상 수만큼 조회하지 않는다 — 두 문장으로 집합을 만든다.
 *  · 지금 접속처가 아닌 곳에서 검증된 계정은 '이 서버의 검증됨' 이 아니다(72회차 R72S-2 — 같은 id 의 장비가 바뀌면 바꿔야 할 서버를 말없이 건너뛰었다).
 * @returns {Map<string, (family:string, ep:object)=>boolean>}
 */
function campaignDoneKeys(db, campaign, accounts) {
  const inC = "SELECT key FROM ledger WHERE campaign = ? AND phase = 'verified' AND plan IS NULL";
  const stale = new Set(db.all(`SELECT st.key AS key, st.account AS account FROM ledger_stale st WHERE st.key IN (${inC})`, campaign).map((r) => `${r.key}\n${r.account}`));   // 재검증에서 거부된 계정 — 검증됨으로 세지 않는다(v3.94-7)
  const by = new Map();   // key → { verified:Set, others:[], survey }
  for (const r of db.all(`SELECT key, account, campaign, phase, cur_ep, plan IS NOT NULL AS hp FROM ledger WHERE key IN (${inC})`, campaign)) {
    if (!by.has(r.key)) by.set(r.key, { verified: new Map(), others: [], survey: null });
    const e = by.get(r.key);
    if (r.campaign === campaign && r.phase === 'verified' && !r.hp && !stale.has(`${r.key}\n${r.account}`)) e.verified.set(r.account, r.cur_ep); else e.others.push(r.account);
  }
  for (const r of db.all(`SELECT key, account, accounts FROM survey WHERE key IN (${inC})`, campaign)) {
    const e = by.get(r.key); if (e) e.survey = { account: r.account || '', skipped: jparse(r.accounts, {})?.skipped || [] };
  }
  const out = new Map();
  for (const [key, e] of by) {
    out.set(key, (family, ep) => {
      const verified = new Set(); const others = [...e.others];
      for (const [a, at] of e.verified) { if (verifiedAt(at, ep)) verified.add(a); else others.push(a); }
      return campaignDone({ family, accounts, verified, others, survey: e.survey });
    });
  }
  return out;
}

/* ── 조회(값 없음) ───────────────────────────────────────────────────────── */

export async function opRow(id) {
  const db = await pwDb();
  const r = db.get('SELECT * FROM ops WHERE id = ?', String(id || ''));
  if (!r) throw opError(404, '없는 회차입니다');
  return { ...r, cfg: jparse(r.cfg, {}), approvals: jparse(r.approvals, null) };
}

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
    ad: t.ad || 'unknown', wave: t.wave, pilot: t.pilot === 1, state: effState(t), rawState: t.state, reason: effReason(t), detail: [t.detail || '', ...unsavedNotes(t.unsaved)].filter(Boolean).join(' · '),
    prechecked: t.pre_at != null, preState: t.pre_state || '', loginAccount: t.login_account || '', escalation: t.escalation || '', accounts: jparse(t.accounts, []),
    folderPath: ref.folderPath ?? null, vcenterId: ref.vcenterId || '', alt: ref.alt || '',
    twin: twinView(ref.twin),   // 같은 서버의 다른 통로 대상(v3.118 — 표시만 · 없으면 null)
    twinMemo: twinMemoOf(t.hint),   // '다른 통로에서 변경됨' 배지 재료(메모만 — 문구를 파싱하지 않는다)
    startedAt: t.started_at ?? null, sentAt: t.sent_at ?? null, doneAt: t.done_at ?? null, ms: t.ms ?? null,
  };
}

export async function listOpTargets(id, { limit = MAX_TARGETS } = {}) {
  const db = await pwDb();
  const rows = db.all('SELECT * FROM op_targets WHERE op_id = ? ORDER BY seq LIMIT ?', String(id), Math.floor(limit));
  const busy = rows.some(letGo) ? heldKeys(db, String(id)) : null;   // 놓은 서버를 그새 다른 회차가 잡았으면 지금은 점검할 수 없다(taken)
  return rows.map((t) => (busy && letGo(t) && busy.has(t.key) ? { ...publicTarget(t), taken: true } : publicTarget(t)));
}

export async function opView(id) {
  const op = await opRow(id);
  const db = await pwDb();
  const rows = db.all('SELECT key, corp, state, reason, pre_state, pre_reason, pre_at, wave, ref FROM op_targets WHERE op_id = ?', op.id);
  const closed = op.status === 'done' || op.status === 'cancelled'; const waiting = closed ? [] : rows.filter((r) => r.state === 'pending');
  const held = waiting.length ? heldElsewhere(db, op.id) : new Map(); const heldBy = [...new Set(waiting.filter((r) => held.has(r.key)).map((r) => held.get(r.key)))];
  const free = waiting.filter(letGo); const busy = free.length ? heldKeys(db, op.id) : null;
  const eff = rows.map((r) => ({ ...r, state: effState(r) }));
  const byCorp = new Map();
  for (const r of eff) {
    if (!byCorp.has(r.corp)) byCorp.set(r.corp, { corp: r.corp, corpName: jparse(r.ref, {}).corpName || r.corp || '법인 미지정', rows: [] });
    byCorp.get(r.corp).rows.push(r);
  }
  const planned = db.get('SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ?', op.id).n;
  const waves = op.cfg.settings?.waves || [100];
  const stage = stageView(rows, waves);
  const { settings, ...cfgRest } = op.cfg;
  return {
    id: op.id, campaign: op.campaign, kind: op.kind, sharedStore: SHARED_STORE_KINDS.includes(op.kind), sharedRejudge: REJUDGE_KINDS.includes(op.kind), scope: op.scope, title: op.title || '', status: op.status, phase: op.phase, wave: op.wave, note: op.note || '',
    createdBy: op.created_by || '', createdAt: op.created_at, updatedAt: op.updated_at, finishedAt: op.finished_at ?? null,
    cfg: { ...cfgRest, secretFp: undefined, singleFps: undefined, readNote: undefined, hasSecretFp: !!op.cfg.secretFp },
    settings: { twoPerson: settings?.twoPerson !== false, waves, batchSize: settings?.batchSize, perAccountTries: settings?.perAccountTries, perTargetTries: settings?.perTargetTries, tryWindowMin: settings?.tryWindowMin, winMode: settings?.winMode, window: settings?.window, revert: settings?.revert !== false },
    waveCount: waves.length + 1, lastWave: waves.length,
    candidates: db.get('SELECT COUNT(*) AS n FROM op_cands WHERE op_id = ?', op.id).n,
    plannedValues: planned,
    prechecked: rows.filter((r) => r.pre_at != null).length,
    ready: rows.filter((r) => r.state === 'pending' && r.pre_state === 'pending' && !held.has(r.key)).length,   // 사전 점검을 통과한 대기 서버(새 값을 만들 수 있는 것 — `runner.makePlan` 과 같은 조건 · 랙 77회차 R77W-5)
    held: { servers: waiting.filter((r) => held.has(r.key)).length, by: opNames(db, heldBy).slice(0, 3), ops: heldBy.length },   // 다른 회차가 보낸 새 값의 결과를 몰라 이 회차가 손대지 않는 서버(77회차 R77W-1)
    holds: closed ? ((mine) => rows.filter((r) => CLOSE_LEFT_STATES.includes(r.state) && mine.has(r.key)).length)(holdsOf(db, op.id)) : 0,   // 닫은 뒤에도 이 회차가 잡고 있는 서버(다른 회차가 바꾸지 않는다) — 되돌린 서버 · 재검증에서 거부된 서버는 잡고 있지 않다
    waiting: rows.filter((r) => r.state === 'pending').length,   // 점검 · 단계에 넣을 수 있는 대기 서버(사전 점검에 걸려 빠진 것도 다시 점검할 수 있다) — 0 이면 '사전 점검을 돌리세요' 라고 하지 않는다(77회차)
    taken: busy ? free.filter((r) => busy.has(r.key)).length : 0,   // 그 대기 가운데 이 회차가 놓은 뒤 다른 회차가 잡은 서버 — 그 회차가 끝날 때까지 점검할 수 없다
    recheck: rows.some((r) => r.state === 'check') ? unseenChecks(db, op.id).size : 0,   // '확인 필요' 지만 아직 모르는 계정이 남아 다시 검증할 수 있는 서버
    backable: rows.filter((r) => r.state === 'excluded' && BACKABLE.includes(r.reason)).length,   // 뺀 까닭이 풀리면 '다시 대기로' 돌릴 수 있는 서버
    summary: summarize(eff),
    // 법인별 단계(v3.94) — `wave` 는 '마지막으로 시작한 단계' 라 법인을 골라 시작하면 작아진다. 화면의 '지금 단계' 는 이 값들로 그린다.
    stages: stage.stages,
    corps: [...byCorp.values()].map((c) => ({ corp: c.corp, corpName: c.corpName, summary: summarize(c.rows), stage: stage.byCorp.get(c.corp) || null })).sort((x, y) => x.corpName.localeCompare(y.corpName)),
    approval: op.approvals ? { wave: op.approvals.wave, requestedBy: op.approvals.requestedBy || '', requestedAt: op.approvals.requestedAt ?? null, approvedBy: op.approvals.approvedBy || '', approvedAt: op.approvals.approvedAt ?? null } : null,
  };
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
/** 새 값이 거부된 계정(대상의 계정 목록 — 원장의 'check' 단계는 '아직 모름' 도 함께 담는다). */
export const refusedOf = (accounts) => new Set((Array.isArray(accounts) ? accounts : []).filter((a) => a?.state === 'check').map((a) => a.account));
/** '확인 필요' 지만 새 값이 맞는지 **아직 모르는 계정이 남은** 서버들의 번호 — 로그인 계정이 거부해 나머지 계정을 보지 못했다(77회차 전의 판이 그렇게 남긴 서버 포함). 그 계정을 맞춘 뒤 다시 검증할 수 있다. */
export function unseenChecks(db, opId) {
  const out = new Set();
  for (const r of db.all("SELECT t.key AS key, t.accounts AS accounts, l.account AS account FROM op_targets t JOIN ledger l ON l.key = t.key AND l.plan_op = t.op_id AND l.plan IS NOT NULL AND l.phase IN ('sent','check') WHERE t.op_id = ? AND t.state = 'check'", opId)) if (!refusedOf(jparse(r.accounts, [])).has(r.account)) out.add(r.key);
  return out;
}
/** 회차를 닫을 때 후보 값을 지운다. **결과를 모르는 서버에 들어갈 때 쓴 값**만 그 서버가 정리될 때까지 남긴다 — 함께 지웠더니 root 의 직접 로그인을 막은 서버는 닫은 뒤에 검증할 길이 없었다(로그인 계정의 값은 원장에 없을 수 있다). */
const candsToKeep = (db, opId) => { const more = unseenChecks(db, opId); return new Set(db.all("SELECT key, state, combo FROM op_targets WHERE op_id = ? AND state IN ('sent','verify-pending','check') AND combo IS NOT NULL", opId).filter((t) => t.state !== 'check' || more.has(t.key)).map((t) => jparse(t.combo, null)?.fp).filter(Boolean)); };
export function dropCands(db, opId) {
  const keep = candsToKeep(db, opId);
  db.tx(() => { for (const c of db.all('SELECT idx, fp FROM op_cands WHERE op_id = ?', opId)) if (!keep.has(c.fp)) db.run('DELETE FROM op_cands WHERE op_id = ? AND idx = ?', opId, c.idx); });
}
/**
 * 회차를 닫거나 취소하면 무엇이 일어나는지(v3.118 — 확인 창이 보이는 수 · 값 없음 · 아무것도 바꾸지 않는다).
 *  · total = 이 회차의 대상 수 · changed = '변경 · 검증됨' 서버 수(원장에 현재 값으로 남는다) · sentChanges = 변경을 보낸 적이 있는 서버 수(취소 창 — 시작 전 회차면 0)
 *  · dropValues / dropServers = 거둘 예정 값 수 · 그 서버 수(`runner.closeOp` 이 거두는 것과 같은 조건 — 이 회차가 만든 값 가운데 아직 '변경 예정' 인 것)
 *  · attentionLeft = 닫은 뒤에도 '변경 보냄 · 확인 필요 · 검증 대기 · 되돌림' 으로 남는 서버 수(그 값은 원장에 그대로 남는다) = unknownLeft + checkLeft
 *  · candidates = 지울 기존 값 후보 수 · keptCandidates = 결과를 모르는 서버 때문에 남기는 수. **집계 함수는 문장마다 하나**(perf-db 규약 — 한 문장에 COUNT 둘을 넣지 않는다). 서버 이름 · 계정 이름 · 값 · 지문은 싣지 않는다.
 */
export async function closePreview(id) {
  const op = await opRow(id);
  const db = await pwDb();
  const closed = op.status === 'done' || op.status === 'cancelled';
  const one = (sql, ...a) => db.get(sql, ...a).n;
  const inStates = (list) => one(`SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND state IN (${list.map(() => '?').join(',')})`, op.id, ...list);
  const cands = db.all('SELECT fp FROM op_cands WHERE op_id = ?', op.id); const keep = candsToKeep(db, op.id); const kept = cands.filter((x) => keep.has(x.fp)).length;
  return {
    id: op.id, status: op.status, closed, started: op.wave >= 0,
    total: one('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ?', op.id),
    changed: inStates(['changed']),
    sentChanges: one('SELECT COUNT(*) AS n FROM op_targets WHERE op_id = ? AND sent_at IS NOT NULL', op.id),
    dropValues: closed ? 0 : one("SELECT COUNT(*) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id),
    dropServers: closed ? 0 : one("SELECT COUNT(DISTINCT key) AS n FROM ledger WHERE plan_op = ? AND phase = 'planned'", op.id),
    attentionLeft: inStates(CLOSE_LEFT_STATES),
    unknownLeft: inStates(CLOSE_UNKNOWN_STATES),
    checkLeft: inStates(CLOSE_CHECK_STATES),
    candidates: cands.length - kept, keptCandidates: kept,
  };
}

/** 목록용 — 회차 cfg 의 단계 수(못 읽으면 null: 화면은 이름을 지어내지 않는다). */
function lastWaveOf(cfgText) {
  try { const w = JSON.parse(cfgText || 'null')?.settings?.waves; return Array.isArray(w) ? w.length : null; } catch { return null; }
}

export async function listOps({ limit = 200 } = {}) {
  const db = await pwDb();
  const ops = db.all('SELECT id, campaign, kind, scope, title, status, phase, wave, created_by, created_at, updated_at, finished_at, note, cfg FROM ops ORDER BY created_at DESC LIMIT ?', Math.floor(limit));
  return ops.map((o) => {
    const rows = db.all('SELECT state, pre_state, COUNT(*) AS n FROM op_targets WHERE op_id = ? GROUP BY state, pre_state', o.id).map((r) => ({ state: effState(r), n: r.n }));
    return { id: o.id, campaign: o.campaign, kind: o.kind, scope: o.scope, title: o.title || '', status: o.status, phase: o.phase, wave: o.wave, createdBy: o.created_by || '', createdAt: o.created_at, updatedAt: o.updated_at, finishedAt: o.finished_at ?? null, note: o.note || '', lastWave: lastWaveOf(o.cfg), summary: summarize(rows) };
  });
}

export async function setOp(id, patch) {
  const db = await pwDb();
  const keys = Object.keys(patch).filter((k) => ['status', 'phase', 'wave', 'note', 'finished_at', 'approvals', 'cfg'].includes(k));
  if (!keys.length) return;
  const vals = keys.map((k) => (k === 'cfg' || k === 'approvals' ? (patch[k] == null ? null : JSON.stringify(patch[k])) : patch[k]));
  db.run(`UPDATE ops SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...vals, now(), id);
}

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
 * @param {Array<{account:string|null, fp:string, value:string, u?:string}>} p.values 값 후보(원장 현재 값이 앞 · account 가 있으면 그 계정에만 · u = 그 값을 확인한 iDRAC 의 번호)
 * @param {{rejectsByAccount:Map, rejectsTotal:number, rejected:Set}} p.st 지금까지의 시도 기록(창 안)
 * @param {{perAccount:number, perTarget:number}} p.limit
 * @param {{a:string, fp:string, rfp?:string}|null} p.combo 사전 점검에서 맞은 조합(있으면 그것만)
 * @param {boolean} p.wantSu root 가 아닌 계정으로 들어가 su 로 올라갈 수 있게 root 값도 준비할지(Linux)
 */
export function pickTries({ accounts = [], values = [], st, limit, combo = null, wantSu = false }) {
  const forAcct = (a) => {   // 같은 값은 한 번만 — 사람이 후보로도 넣은 값은 장비 번호(u)를 묻지 않는다(사람의 결정이 기록보다 앞선다 · 77회차)
    const by = new Map();
    for (const v of values) { if (v.account != null && v.account !== a) continue; const had = by.get(v.fp); if (!had) by.set(v.fp, v); else if (had.u && !v.u) by.set(v.fp, { ...had, u: '' }); }
    return [...by.values()];
  };
  const tryOf = (a, v) => ({ account: a, fp: v.fp, value: v.value, ...(v.u ? { u: v.u } : {}) });
  const rej = (a, fp) => st.rejected.has(`${a}\n${fp}`);
  const rejBy = (a) => st.rejectsByAccount.get(a) || 0;
  let tries = []; let budgetHit = false; let total = st.rejectsTotal;
  if (combo?.a && combo.fp) {
    const hit = forAcct(combo.a).find((v) => v.fp === combo.fp);
    if (hit && !rej(combo.a, combo.fp)) tries = [tryOf(combo.a, hit)];
  }
  if (!tries.length) {
    for (const a of accounts) {
      let used = rejBy(a);
      for (const v of forAcct(a)) {
        if (rej(a, v.fp)) continue;                                     // 한 번 거부된 조합은 다시 넣지 않는다
        if (used >= limit.perAccount || total >= limit.perTarget) { budgetHit = true; break; }
        tries.push(tryOf(a, v)); used += 1; total += 1;   // 전부 거부되는 최악을 가정해 센다
      }
    }
  }
  const rootTries = [];
  if (wantSu) {
    const su = 'su:root';
    if (combo?.rfp) { const hit = forAcct('root').find((v) => v.fp === combo.rfp); if (hit && !rej(su, hit.fp)) rootTries.push({ fp: hit.fp, value: hit.value }); }
    if (!rootTries.length) {
      let used = rejBy(su);
      for (const v of forAcct('root')) {
        if (rej(su, v.fp)) continue;
        if (used >= limit.perAccount) { budgetHit = true; break; }
        rootTries.push({ fp: v.fp, value: v.value }); used += 1;
      }
    }
  }
  return { tries, rootTries, budgetHit };
}

/** 한 대의 실행 입력 만들기(값 포함 — 메모리에서만). */
export async function buildTargetInput(op, t, cands) {
  const ref = jparse(t.ref, {});
  const set = op.cfg.settings; const acc = op.cfg.accounts;
  const base = { key: t.key, channel: t.channel, family: ref.family, host: ref.host, port: ref.port, vcenterId: ref.vcenterId, moref: ref.moref, esxHost: ref.esxHost };
  if (op.kind === 'esxi') return { ...base, tries: [{ account: acc.device, fp: '', value: '' }], want: { extra: [] }, opts: { revert: false } };
  const accounts = op.kind === 'idrac' ? [ref.account || acc.device] : ref.family === 'windows' ? acc.winLogin : acc.linuxLogin;
  const values = []; const owns = new Map();   // owns = 계정 → 원장의 현재 값 지문('' = 있는데 열지 못함 · 다른 주소에서 확인한 것 · 없는 계정은 싣지 않는다) — 점검이 그 값으로 들어갔는가(combo.own)를 여기서 가른다
  const ep = endpointOf(t.key, t.channel, ref); const moved = []; const idrac = op.kind === 'idrac';   // moved = 원장에 값이 있지만 **다른 접속처에서 확인한 것**이라 보내지 않는 계정(72회차 R72S-1)
  for (const a of new Set([...accounts, 'root'])) {   // 원장에 있는 현재 값이 첫 후보
    const cur = await currentValueAt(t.key, a, ep);
    if (cur.ok) values.push({ account: a, fp: await fingerprint(cur.value), value: cur.value, ...(idrac && cur.u ? { u: cur.u } : {}) });
    else if (cur.reason === 'endpoint-moved') moved.push({ account: a, was: cur.was, by: cur.by });
    if (cur.ok || cur.reason !== 'empty') owns.set(a, cur.ok ? values.at(-1).fp : '');
  }
  for (const c of cands) values.push({ account: null, fp: c.fp, value: c.value });
  const st = await attemptState(t.key, { windowMs: set.tryWindowMin * 60_000, ep });
  let combo = jparse(t.combo, null);
  // 사전 점검에서 맞은 조합은 **그 뒤 이 회차가 바꾼 계정**에는 낡았다 — 그 계정은 원장의 현재 값(방금 검증한 새 값)으로 바꿔 넣는다.
  //   (v3.93: 일부만 바뀐 서버를 다시 돌리면 su 에 옛 root 값을 넣어 거부 1회 + '승격 불가' 로 제외됐다.) 다른 계정 · 이전 작전의 원장 값은 건드리지 않는다.
  if (combo) {
    const db = await pwDb();
    const mine = new Set(db.all("SELECT DISTINCT account FROM ledger_hist WHERE key = ? AND op_id = ? AND event = 'verified'", t.key, op.id).map((r) => r.account));
    const curFp = (a) => values.find((v) => v.account === a)?.fp;
    combo = { ...combo };
    if (combo.a && mine.has(combo.a) && curFp(combo.a)) combo.fp = curFp(combo.a);
    if (combo.rfp && mine.has('root') && curFp('root')) combo.rfp = curFp('root');
  }
  const picked = pickTries({ accounts, values, st, limit: { perAccount: set.perAccountTries, perTarget: set.perTargetTries }, combo, wantSu: ref.family === 'linux' });
  const extra = (acc.extra || []).filter((a) => (ref.family === 'windows' ? WIN_ACCOUNT_RE : ACCOUNT_RE).test(a));
  return {
    ...base, ...(idrac ? { dev: ep.u } : {}), tries: picked.tries, rootTries: picked.rootTries, budgetHit: picked.budgetHit,
    want: op.kind === 'idrac' ? { extra: [] } : { root: acc.root, login: acc.loginSelf, extra },
    opts: { winMode: set.winMode, revert: set.revert !== false },
    _moved: moved,
    _refused: !picked.tries.length && !picked.budgetHit && values.some((v) => v.account == null || accounts.includes(v.account)),   // 넣어 볼 값은 있었지만 모두 이 서버에서 거부된 적이 있다
    _owns: owns,
    _fpValue: new Map(values.map((v) => [v.fp, v.value])),   // 결과의 지문 → 이전 값(원장에 남길 때만 쓴다 · 밖으로 내보내지 않는다)
  };
}

/* ── 단계 대상 고르기 ───────────────────────────────────────────────────── */

/**
 * 단계에 넣을 서버 고르기(순수).
 * @param {object[]} eligible 지금 바꿀 수 있는 서버(사전 점검 통과 · 새 값 있음 · 대기) — seq 순
 * @param {object} p { wave, waves:[비율], pilotCount, denomByCorp:Map<corp, 사전 점검 통과 전체 수>, assignedByCorp:Map<corp, 이미 단계에 넣은 수>, corps?:Set, keys?:Set }
 */
export function pickWave(eligible, { wave, waves = [100], pilotCount = 5, denomByCorp = new Map(), assignedByCorp = new Map(), corps = null, keys = null }) {
  let pool = corps ? eligible.filter((t) => corps.has(t.corp)) : eligible;
  // 사람이 고른 서버 — 시험 단계에서만, 그리고 시험 대수를 넘지 않는다(v3.92 반증 D1: 키 목록으로 시험 상한 · 2인 승인을 건너뛸 수 있었다)
  if (keys && wave === 0) return pool.filter((t) => keys.has(t.key)).slice(0, Math.max(0, pilotCount));
  if (wave === 0) {
    // 시험: 법인 · 종류를 돌아가며 한 대씩(한 묶음에 치우치지 않게)
    const groups = new Map();
    for (const t of pool) { const g = `${t.corp}\n${t.kind}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(t); }
    const out = []; const lists = [...groups.values()];
    for (let i = 0; out.length < pilotCount && lists.some((l) => l.length > i); i++) for (const l of lists) { if (l[i] && out.length < pilotCount) out.push(l[i]); }
    return out;
  }
  const pct = waves[Math.min(waves.length, wave) - 1] ?? 100;
  if (pct >= 100) return pool;
  const out = []; const taken = new Map();
  for (const t of pool) {
    const want = Math.ceil(((denomByCorp.get(t.corp) || 0) * pct) / 100) - (assignedByCorp.get(t.corp) || 0);
    const n = taken.get(t.corp) || 0;
    if (n < want) { out.push(t); taken.set(t.corp, n + 1); }
  }
  return out;
}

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
 * 단계 계산의 재료(순수) — 법인별 분모(사전 점검 통과 · 제외 · 건너뜀 아님) · 이미 단계에 넣은 수 · 회차의 시험 대수 합계.
 * `runner.previewWave`(다음 단계 고르기)와 `opView`(화면 표시)가 같은 셈을 쓴다 — 두 벌로 두지 말 것.
 * @param {Array<{corp:string, wave:number, state:string, pre_state:string|null}>} rows 회차의 대상 행
 */
export function stageTally(rows = []) {
  const denomByCorp = new Map(); const assignedByCorp = new Map(); let piloted = 0;
  for (const r of rows) {
    if (r.pre_state !== 'pending' || r.state === 'excluded' || r.state === 'skipped') continue;
    denomByCorp.set(r.corp, (denomByCorp.get(r.corp) || 0) + 1);
    if (r.wave >= 0) assignedByCorp.set(r.corp, (assignedByCorp.get(r.corp) || 0) + 1);
    if (r.wave === 0) piloted += 1;
  }
  return { denomByCorp, assignedByCorp, piloted };
}

/** 한 법인의 다음 단계(순수) — corpStage + '시험은 회차에 한 번'(시험에 넣은 서버가 있으면 아직 0대인 법인은 첫 비율 단계부터). */
export function nextStageOf({ assigned = 0, denom = 0, waves = [100], piloted = 0 }) {
  const st = corpStage({ assigned, denom, waves });
  return st === 0 && piloted > 0 ? 1 : st;
}

/**
 * 법인별 단계 요약(순수 · 값 없음) — 화면이 '지금 단계' 를 회차 전역 번호(`wave`) 대신 이 값으로 보인다.
 *  · 법인마다 { started, next, assigned, denom, left }: started = 그 법인이 마지막으로 넣은 단계(없으면 -1) · next = 다음에 시작하면 들어갈 단계(더 넣을 서버가 없으면 null) ·
 *    assigned = 단계에 넣은 대수 · denom = 사전 점검을 통과한 대수 · left = 아직 단계에 넣지 않은 대수(대기 · 사전 점검 통과 — 새 값이 있는지는 보지 않는다).
 *  · 전체 { min, max, nextMin, nextMax, mixed, piloted }: started 의 최소 · 최대(사전 점검을 통과한 서버가 있는 법인만) · next 의 최소 · 최대(더 넣을 법인만 · 없으면 null) ·
 *    mixed = 법인마다 단계가 다르다 · piloted = 회차의 시험 대수 합계.
 */
export function stageView(rows = [], waves = [100]) {
  const { denomByCorp, assignedByCorp, piloted } = stageTally(rows);
  const started = new Map(); const left = new Map();
  for (const r of rows) {
    if (r.pre_state !== 'pending' || r.state === 'excluded' || r.state === 'skipped') continue;
    if (r.wave >= 0) started.set(r.corp, Math.max(started.get(r.corp) ?? -1, r.wave));
    else if (r.state === 'pending') left.set(r.corp, (left.get(r.corp) || 0) + 1);
  }
  const byCorp = new Map(); const st = []; const nx = [];
  for (const [corp, denom] of denomByCorp) {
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

/** 승인 표지 — 승인자가 본 것(회차 · 단계 · 그때 바꿀 서버 수 · 방식)에 묶는다. 그 사이 대상이 달라지면 승인이 무효다. */
export function approvalDigest(op, wave, keys) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify([op.id, op.campaign, wave, op.cfg.method, [...keys].sort()]));
  return h.digest('hex').slice(0, 32);
}

/* ── 사람이 정리하는 동작 ───────────────────────────────────────────────── */

export const isTerminal = (state) => TERMINAL.has(state);
export const knownState = (state) => STATES.includes(state);
