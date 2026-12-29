/**
 * pwrotate/policy.js — 새 비밀번호 만들기와 검사(순수 · 비밀을 저장하지 않는다).
 *
 * 방식 4가지(설계 `docs/design/admin-password-rotation/README.md` §4):
 *   compose  규칙 조합 — 서버 이름 · 주소 조각 + 고정 문구 + **회차 비밀 문구(필수)**
 *   single   단일 비밀번호 — 범위(법인마다 · 서버 종류마다 · 전부)별로 사람이 넣은 값
 *   derive   비밀 씨앗 파생 — HMAC(씨앗, 서버 고유 번호) → 서버마다 다른 값, 씨앗으로 재계산
 *   random   서버별 무작위
 *
 * ⚠ 지킬 것
 *  · 값은 **대상 고정 시점에 중앙에서 한 번** 만든다(§4-1 M1) — 실행 때 다시 계산하지 않는다(주소가 바뀌면 검사한 값과 달라진다).
 *  · 재료(이름 · 주소)를 못 읽었으면 지어내지 않는다 — 그 서버는 실패 목록으로 돌려준다.
 *  · 기준에 못 미치는 값이 한 대라도 있으면 `planPasswords` 는 ok:false 다(일부만 만든 계획을 쓰지 않는다).
 *  · 이 파일의 어떤 반환값 · 오류 문구에도 비밀번호 원문을 싣지 않는다(실패 사유는 코드로만).
 */
import crypto from 'node:crypto';
import { pushAll } from '../util/pushAll.js';

export const METHODS = Object.freeze(['compose', 'single', 'derive', 'random']);
export const SINGLE_SCOPES = Object.freeze(['corp', 'kind', 'all']);
/**
 * 이 회차가 공통 계정으로 붙는 서버에 **그 서버만의 비밀번호**를 두는가 — 판정은 이것 하나다(시작 판정 · 변경 · 승인 표지 · 화면의 `splits` · 감사). `cfg.splitShared` 를 직접 보지 말 것:
 *   켜 두었어도 저장 계정을 갱신하지 않는 회차(나눠도 새 값을 적지 않아 옛 값이 남는다) · 단일 비밀번호(닫을 때 공통 계정을 갱신한다) · 공통 계정으로 붙는 물리 서버가 없는 종류는 나누지 않는다.
 *   (반증 secweb-2 — 화면 · 승인 상자 · 감사가 `cfg.splitShared` 만 보고 나누지 않는 회차를 ‘나눔’ 이라 했다)
 */
export const splitOn = (op) => op?.cfg?.splitShared === true && (op.kind ?? 'os') === 'os' && op.cfg.method !== 'single' && op.cfg.settings?.credSync !== false;
/** 서버 종류 — 운영체제 네 종류 + 별도 회차 종류(ESXi · iDRAC). */
export const KINDS = Object.freeze(['vm-linux', 'vm-windows', 'bm-linux', 'bm-windows', 'esxi', 'idrac']);

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';       // 헷갈리는 I · O 제외(사람이 원장을 보고 손으로 넣을 때)
const LOWER = 'abcdefghijkmnopqrstuvwxyz';      // l 제외
const DIGIT = '23456789';                        // 0 · 1 제외
// 통로(표준 입력 · 파일 · JSON)에서 안전하다고 본 특수문자만 만든다. 따옴표 · 역슬래시 · 공백 · % · & · | · < > 는 만들지 않는다(§4-1 M9).
const SPECIAL = '!@#$^*_-+=.,?~';
/** 사람이 넣은 값(단일 · 고정 문구 · 회차 문구)에 허용하는 문자 — 이 밖의 문자가 있으면 거부한다. */
const ALLOWED_RE = /^[A-Za-z0-9!@#$^*_\-+=.,?~:;()[\]{}]+$/;

/**
 * 장비 종류별 규칙. 길이 상한은 장비 문서 기준의 보수적인 기본값이고 실기에서 확인하지 않았다.
 * 설정으로 바꾸는 길은 **없다**(v3.116 정정 — 예전 주석은 '설정으로 바꿀 수 있다' 고 했지만 `deviceRules` 인자를 넘기는 호출부가 없다 · 설정 파일에도 그 칸이 없다).
 * 인자를 살리려면 계획(`runner.makePlan`)과 재계산(`rederivePassword`)에 **같이** 넘길 것 — 한쪽만 넘기면 씨앗 파생 값의 길이가 갈려 재계산이 다른 값을 낸다.
 */
export const DEVICE_RULES = Object.freeze({
  'vm-linux': { maxLen: 64, forbid: '' },
  'bm-linux': { maxLen: 64, forbid: '' },
  'vm-windows': { maxLen: 64, forbid: '' },
  'bm-windows': { maxLen: 64, forbid: '' },
  esxi: { maxLen: 39, forbid: '' },
  idrac: { maxLen: 20, forbid: ':;()[]{}' },
});

export const DEFAULT_COMPLEXITY = Object.freeze({ minLen: 14, upper: true, lower: true, digit: true, special: true });
export const MIN_LEN_FLOOR = 8;
export const MAX_LEN_CEIL = 64;

/**
 * 최소 길이 칸에 **값이 왔는가**(순수) — 수이거나 숫자 글자일 때만. '' · null · boolean · 배열은 '안 줌' 이다
 * (v3.116 점검 D3: `Number('') === 0` · `Number(null) === 0` · `Number(true) === 1` 이 하한 8자로 내려가 새 값 기준이 말없이 낮아졌다 — settings.js clampInt 와 같은 뜻).
 */
export function minLenGiven(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  return typeof v === 'string' && v.length <= 8 && /^\s*[0-9]{1,4}\s*$/.test(v);
}

export function normalizeComplexity(c = {}) {
  const n = minLenGiven(c?.minLen) ? Math.floor(Number(c.minLen)) : NaN;
  return {
    minLen: Number.isFinite(n) ? Math.min(MAX_LEN_CEIL, Math.max(MIN_LEN_FLOOR, n)) : DEFAULT_COMPLEXITY.minLen,
    upper: c.upper !== false, lower: c.lower !== false, digit: c.digit !== false, special: c.special !== false,
  };
}

const deviceRule = (kind, overrides) => {
  const base = DEVICE_RULES[kind] || DEVICE_RULES['vm-linux'];
  const o = overrides?.[kind];
  const m = Math.floor(Number(o?.maxLen));
  return { maxLen: Number.isFinite(m) && m >= MIN_LEN_FLOOR ? Math.min(127, m) : base.maxLen, forbid: base.forbid };
};

/**
 * 값 하나를 검사한다. 반환 issues 는 **코드**다(원문을 싣지 않는다).
 * @param {string} pw
 * @param {{complexity?:object, kind?:string, candidates?:string[], deviceRules?:object}} [o]
 */
export function checkPassword(pw, { complexity = DEFAULT_COMPLEXITY, kind = 'vm-linux', candidates = [], deviceRules = null } = {}) {
  const issues = [];
  if (typeof pw !== 'string' || pw === '') return { ok: false, issues: ['empty'] };
  const c = normalizeComplexity(complexity);
  const d = deviceRule(kind, deviceRules);
  if (!ALLOWED_RE.test(pw)) issues.push('charset');
  // v3.116(점검 B9): 설정의 최소 길이가 이 장비 종류의 상한보다 크면 어떤 값도 둘을 함께 맞출 수 없다 — 예전에는 만든 값이 전부 '짧다' 로만 떨어져 원인(설정)을 알 수 없었다
  if (c.minLen > d.maxLen) issues.push('min-over-device');
  else { if (pw.length < c.minLen) issues.push('short'); if (pw.length > d.maxLen) issues.push('long'); }
  if (c.upper && !/[A-Z]/.test(pw)) issues.push('upper');
  if (c.lower && !/[a-z]/.test(pw)) issues.push('lower');
  if (c.digit && !/[0-9]/.test(pw)) issues.push('digit');
  if (c.special && !/[^A-Za-z0-9]/.test(pw)) issues.push('special');
  for (const ch of d.forbid) if (pw.includes(ch)) { issues.push('device-char'); break; }
  if ((candidates || []).some((x) => typeof x === 'string' && x !== '' && x === pw)) issues.push('same-as-old');
  return { ok: issues.length === 0, issues };
}

export const ISSUE_TEXT = Object.freeze({
  empty: '값이 없습니다', charset: '허용하지 않는 문자가 있습니다', short: '최소 길이보다 짧습니다', long: '이 장비 종류의 길이 상한을 넘습니다',
  upper: '대문자가 없습니다', lower: '소문자가 없습니다', digit: '숫자가 없습니다', special: '특수문자가 없습니다',
  'device-char': '이 장비 종류에서 쓸 수 없는 문자가 있습니다', 'same-as-old': '기존 후보와 같은 값입니다',
  'same-as-current': '원장의 현재 값과 같습니다 — 바뀌지 않습니다. 패턴 방식이면 비밀 문구를, 단일 값이면 값을 바꾸세요',   // v3.118 — runner.makePlan 이 판정한다(원장을 읽어야 한다)
  'min-over-device': '설정의 최소 길이가 이 장비 종류의 길이 상한보다 큽니다 — 새 값 기준의 최소 길이를 낮추세요',
  'no-host': '서버 이름을 읽지 못했습니다', 'host-short': '서버 이름이 규칙의 글자 수보다 짧습니다', 'ip-short': '주소의 숫자가 규칙의 자릿수보다 적습니다', 'no-ip': '주소를 읽지 못했습니다', 'no-secret': '회차 비밀 문구가 없습니다',
  'no-single': '이 범위에 넣은 단일 비밀번호가 없습니다', 'no-seed': '비밀 씨앗이 없습니다', 'no-key': '서버 고유 번호가 없습니다', 'derive-version': '이 판이 모르는 파생 판본입니다',
});

/* ── 규칙 조합 ──────────────────────────────────────────────────────────── */

const TOKEN_TYPES = ['host', 'ip', 'fixed', 'secret'];
const MAX_TOKENS = 8;

/** 사용자가 만든 조합 규칙을 정규화한다. 회차 비밀 문구 조각이 없으면 거부(이름 · 주소만으로 만든 값은 계산된다 — §5-2). */
export function normalizeRule(input = {}) {
  const errors = [];
  const src = Array.isArray(input.tokens) ? input.tokens.slice(0, MAX_TOKENS) : [];
  const tokens = [];
  for (const t of src) {
    if (!t || typeof t !== 'object' || !TOKEN_TYPES.includes(t.type)) { errors.push('모르는 조각 종류가 있습니다'); continue; }
    if (t.type === 'host') {
      const n = Math.floor(Number(t.n));
      if (!(n >= 1 && n <= 16)) { errors.push('서버 이름 조각의 글자 수는 1~16 입니다'); continue; }
      tokens.push({ type: 'host', from: t.from === 'head' ? 'head' : 'tail', n, case: ['upper', 'lower'].includes(t.case) ? t.case : 'keep' });
    } else if (t.type === 'ip') {
      const n = Math.floor(Number(t.n));
      if (!(n >= 1 && n <= 6)) { errors.push('주소 조각의 자릿수는 1~6 입니다'); continue; }
      tokens.push({ type: 'ip', n });
    } else if (t.type === 'fixed') {
      const text = String(t.text ?? '');
      if (!text || text.length > 24 || !ALLOWED_RE.test(text)) { errors.push('고정 문구는 1~24자, 허용 문자만 쓸 수 있습니다'); continue; }
      tokens.push({ type: 'fixed', text });
    } else tokens.push({ type: 'secret' });
  }
  if (Array.isArray(input.tokens) && input.tokens.length > MAX_TOKENS) errors.push(`조각은 ${MAX_TOKENS}개까지입니다`);
  if (!tokens.length) errors.push('조각이 없습니다');
  if (!tokens.some((t) => t.type === 'secret')) errors.push('회차 비밀 문구 조각이 꼭 하나 있어야 합니다(서버 이름 · 주소는 비밀이 아닙니다)');
  return errors.length ? { ok: false, errors } : { ok: true, rule: { tokens } };
}

const shortHost = (name) => String(name || '').trim().split('.')[0].replace(/[^A-Za-z0-9-]/g, '');
/**
 * 주소 조각의 숫자열 — IPv4 의 옥텟을 **3자리로 채워**(zero-pad) 이은 12자리. 예전에는 점만 뺀 숫자열이라 10.0.1.23 과 10.0.12.3 의 끝 3자리가 같았다
 * (자리 경계가 사라진다 — v3.94). 채운 숫자열은 주소마다 하나라 끝 N 자리가 같으면 실제로 그 자리의 옥텟 숫자가 같다. IPv4 가 아니면 ''(지어내지 않는다).
 * ⚠ 화면 미리보기(web `pwrotate/pwText.js rulePreview`)가 같은 계산의 사본이다 — 함께 고칠 것.
 */
export const ipDigits = (ip) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(String(ip || '').trim()) ? String(ip).trim().split('.').map((o) => o.padStart(3, '0')).join('') : '');

/** 조합 값 하나. 재료를 못 읽었으면 { issue } — 지어내지 않는다. */
export function composePassword(rule, target = {}, secret = '') {
  let out = '';
  for (const t of rule?.tokens || []) {
    if (t.type === 'host') {
      const h = shortHost(target.name);
      if (!h) return { issue: 'no-host' };
      if (h.length < t.n) return { issue: 'host-short' };   // v3.93 점검 ③-4: 이름이 조각 길이보다 짧으면 말없이 짧은 값을 만들지 않는다
      let part = t.from === 'head' ? h.slice(0, t.n) : h.slice(-t.n);
      if (t.case === 'upper') part = part.toUpperCase(); else if (t.case === 'lower') part = part.toLowerCase();
      out += part;
    } else if (t.type === 'ip') {
      const d = ipDigits(target.ip);
      if (!d) return { issue: 'no-ip' };
      if (d.length < t.n) return { issue: 'ip-short' };
      out += d.slice(-t.n);
    } else if (t.type === 'fixed') out += t.text;
    else { if (!secret) return { issue: 'no-secret' }; out += secret; }
  }
  return { value: out };
}

/* ── 파생 · 무작위 ─────────────────────────────────────────────────────── */

function classesOf(c) {
  const sets = [];
  if (c.upper) sets.push(UPPER); if (c.lower) sets.push(LOWER); if (c.digit) sets.push(DIGIT); if (c.special) sets.push(SPECIAL);
  return sets.length ? sets : [UPPER, LOWER, DIGIT];
}

/** 바이트 흐름에서 치우침 없이 0..n-1 을 뽑는다(거부 표본). next() 는 0..255. */
function pick(n, next) {
  const lim = 256 - (256 % n);
  for (;;) { const b = next(); if (b < lim) return b % n; }
}

function buildFrom(next, len, sets, forbid) {
  const ok = (s) => [...s].filter((ch) => !forbid.includes(ch)).join('');
  const use = sets.map(ok).filter(Boolean);
  const all = use.join('');
  const chars = [];
  for (const s of use) chars.push(s[pick(s.length, next)]);           // 종류마다 하나는 반드시
  while (chars.length < len) chars.push(all[pick(all.length, next)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = pick(i + 1, next); [chars[i], chars[j]] = [chars[j], chars[i]]; }   // 자리 섞기
  return chars.join('');
}

const genLen = (c, d) => Math.min(d.maxLen, Math.max(c.minLen, Math.min(20, d.maxLen)));

/** 서버별 무작위. */
export function randomPassword({ complexity = DEFAULT_COMPLEXITY, kind = 'vm-linux', deviceRules = null } = {}) {
  const c = normalizeComplexity(complexity); const d = deviceRule(kind, deviceRules);
  let buf = crypto.randomBytes(256); let i = 0;
  const next = () => { if (i >= buf.length) { buf = crypto.randomBytes(256); i = 0; } return buf[i++]; };
  return buildFrom(next, genLen(c, d), classesOf(c), d.forbid);
}

/** 씨앗 파생의 판본 — 라벨 첫 칸. 바꾸면 예전 회차의 값을 재계산할 수 없다(새 판본을 더하고 옛 판본 계산을 남길 것). */
export const DERIVE_VERSION = 'pwrotate-derive-v1';

/**
 * 씨앗 파생 — 같은 (씨앗, 작전 이름, 서버 고유 번호, 계정, 종류, 기준)이면 같은 값.
 * 서버 이름이 아니라 **고유 번호**를 쓴다(이름은 바뀐다 — §4-1 M2).
 */
export function derivePassword(seed, target = {}, { opName = '', complexity = DEFAULT_COMPLEXITY, deviceRules = null } = {}) {
  if (typeof seed !== 'string' || seed.length < 16) return { issue: 'no-seed' };
  if (!target.key) return { issue: 'no-key' };
  const kind = target.kind || 'vm-linux';
  const c = normalizeComplexity(complexity); const d = deviceRule(kind, deviceRules);
  const label = JSON.stringify([DERIVE_VERSION, String(opName), String(target.key), String(target.account || ''), kind, genLen(c, d), c.upper, c.lower, c.digit, c.special]);
  let block = Buffer.alloc(0); let i = 0; let ctr = 0;
  const next = () => {
    if (i >= block.length) { block = crypto.createHmac('sha256', seed).update(label).update(String(ctr++)).digest(); i = 0; }
    return block[i++];
  };
  return { value: buildFrom(next, genLen(c, d), classesOf(c), d.forbid) };
}

/**
 * 씨앗 파생 값의 **재료**(비밀 아님) — 씨앗과 이 재료가 있으면 한 대의 값을 다시 계산할 수 있다(v3.94). 회차(ops 행 · cfg.settings.complexity)와 대상(op_targets.kind)에 남아 있다.
 * 장비 종류별 길이 상한(DEVICE_RULES)은 코드에 있다 — 그 표를 바꾸면 판본을 올릴 것.
 * @returns {{version:string, campaign:string, opId:string, key:string, account:string, kind:string, complexity:object}}
 */
export function deriveMaterial({ campaign = '', opId = '', key = '', account = '', kind = 'vm-linux', complexity = DEFAULT_COMPLEXITY } = {}) {
  return { version: DERIVE_VERSION, campaign: String(campaign), opId: String(opId), key: String(key), account: String(account), kind: String(kind || 'vm-linux'), complexity: normalizeComplexity(complexity) };
}

/**
 * 씨앗 + 재료 → 그 서버 · 계정의 값(순수 · 저장하지 않는다). `planPasswords` 의 derive 경로와 **같은 계산**이다(시험이 대조).
 * 씨앗이 다르면 다른 값이 나올 뿐이다 — 맞는 씨앗인지는 부른 쪽이 회차의 지문(cfg.secretFp)으로 대조한다.
 * @returns {{value:string}|{issue:string}}
 */
export function rederivePassword(seed, material = {}) {
  const m = deriveMaterial(material);
  if (material.version && material.version !== DERIVE_VERSION) return { issue: 'derive-version' };
  if (!m.key || !m.account || !m.opId) return { issue: 'no-key' };
  return derivePassword(seed, { key: `${m.key}\n${m.account}`, account: m.account, kind: m.kind }, { opName: `${m.campaign}\n${m.opId}`, complexity: m.complexity });
}

/**
 * 디렉터리(도메인) 계정 꼴인가(순수) — `DOMAIN\\user` · `DOMAIN/user` · `user@domain`. 이런 계정을 로그인 후보 · 함께 바꿀 계정으로 넣으면 서버마다의 거부가
 * **도메인 쪽 한 계정**에 쌓여 잠긴다(서버 로컬 시도 예산으로는 못 막는다). 받지 않는다 — 꼴이면 사유 코드, 아니면 ''.
 */
export function directoryAccountIssue(name) {
  const v = String(name ?? '').trim();
  if (!v) return '';
  if (v.includes('\\') || v.includes('/')) return 'directory-account';
  if (v.includes('@')) return 'directory-account';
  return '';
}
/** 목록에서 디렉터리 계정 꼴을 골라낸다(순수 · 글자만). */
export function directoryAccountsIn(list) {
  return (Array.isArray(list) ? list : []).filter((a) => typeof a === 'string' && directoryAccountIssue(a)).map((a) => a.trim().slice(0, 64));
}
/**
 * 계정 이름 목록의 형식 문제(순수 · v3.141). 예전에는 쓸 수 없는 이름 · 상한을 넘은 이름을 **말없이 걸렀고**, 하나도 남지 않으면 기본 계정으로 바꿔 돌았다 —
 *   사람은 바뀐 줄 아는 계정이 옛 값으로 남거나, 적지 않은 계정으로 로그인을 시도했다. 문구에는 넣은 글자를 싣지 않는다(칸을 잘못 골라 비밀번호를 넣었을 수 있다 — 몇 번째인지만).
 * @param {unknown} list @param {{label:string, ok:(name:string)=>boolean, max:number, hint:string}} o @returns {string} 문제 문구(없으면 '')
 */
export function accountListIssue(list, { label, ok, max, hint }) {
  if (list == null) return '';
  if (!Array.isArray(list)) return `${label}의 형식이 올바르지 않습니다(목록이어야 합니다)`;
  const names = [];
  for (const [i, x] of list.entries()) {
    if (x != null && typeof x !== 'string') return `${label} ${i + 1}번째의 형식이 올바르지 않습니다(글자여야 합니다)`;
    const v = String(x ?? '').trim();
    if (!v) continue;   // 빈 칸은 건너뛴다
    if (!ok(v)) return `${label} ${i + 1}번째 이름은 쓸 수 없는 형식입니다 — ${hint}`;
    names.push(v);
  }
  return names.length > max ? `${label}은 ${max}개까지입니다(${names.length}개를 넣었습니다)` : '';
}
/** 계정 이름 규칙의 한마디(두 화면 · 두 라우트가 같은 문구). 규칙 자체는 `linux.ACCOUNT_RE` · `windows.WIN_ACCOUNT_RE`. */
export const ACCOUNT_HINT = Object.freeze({
  linux: '영문자나 밑줄로 시작하는 32자까지(영문 · 숫자 · . _ -)',
  windows: '20자까지(영문 · 숫자 · . _ -). 띄어쓰기나 한글이 든 이름은 아직 바꿀 수 없습니다. 여럿이면 쉼표로 나누세요',
  extra: '영문 · 숫자 · . _ - 만 쓸 수 있습니다(Linux 32자 · Windows 20자까지)',
});
export const DIRECTORY_ACCOUNT_TEXT = '디렉터리(도메인) 계정은 로그인 계정 · 함께 바꿀 계정으로 받지 않습니다(DOMAIN\\user · user@domain 꼴) — 서버마다의 거부가 도메인 쪽 한 계정에 쌓여 잠깁니다. 서버 로컬 계정 이름만 넣으세요.';

/* ── 전체 대상 미리 계산 ───────────────────────────────────────────────── */

/**
 * 대상 전부의 새 값을 만든다. 하나라도 기준에 못 미치면 ok:false — values 를 돌려주지 않는다.
 * @param {object} p
 * @param {'compose'|'single'|'derive'|'random'} p.method
 * @param {Array<{key:string,name?:string,ip?:string,corp?:string,kind:string,account?:string}>} p.targets
 * @param {{secret?:string, seed?:string, single?:{scope:string, values:Record<string,string>, own?:Set<string>}}} [p.secrets]
 * @returns {{ok:true, values:Map<string,string>}|{ok:false, failures:Array<{key:string,issues:string[]}>, errors?:string[]}}
 */
export function planPasswords({ method, rule = null, targets = [], secrets = {}, complexity = DEFAULT_COMPLEXITY, candidates = [], opName = '', deviceRules = null }) {
  if (!METHODS.includes(method)) return { ok: false, failures: [], errors: ['모르는 방식입니다'] };
  const errors = [];
  let r = null;
  if (method === 'compose') { const n = normalizeRule(rule || {}); if (!n.ok) pushAll(errors, n.errors); else r = n.rule; if (!secrets.secret) errors.push(ISSUE_TEXT['no-secret']); else if (!ALLOWED_RE.test(secrets.secret) || secrets.secret.length < 6) errors.push('회차 비밀 문구는 6자 이상, 허용 문자만 쓸 수 있습니다'); }
  let single = null;
  if (method === 'single') {
    single = secrets.single || {};
    if (!SINGLE_SCOPES.includes(single.scope)) errors.push('단일 비밀번호의 범위를 고르지 않았습니다');
    // 범위끼리 같은 값이면 '범위마다 다른 값' 이 아니다 — 거부(§4 단일 비밀번호). 이 회차가 이미 값을 쓴 범위(`own` — 부르는 쪽이 그 값과 같은지 지문으로 본다)는 다시 묻지 않는다.
    const vals = Object.entries(single.values || {}).filter(([k, v]) => typeof v === 'string' && v && !single.own?.has(k)).map(([, v]) => v);
    if (single.scope !== 'all' && new Set(vals).size !== vals.length) errors.push('범위끼리 같은 값을 넣었습니다 — 서로 다른 값이어야 합니다');
  }
  if (method === 'derive' && !(typeof secrets.seed === 'string' && secrets.seed.length >= 16)) errors.push('비밀 씨앗은 16자 이상이어야 합니다');
  if (errors.length) return { ok: false, failures: [], errors };

  const values = new Map(); const failures = [];
  for (const t of targets) {
    let got;
    if (method === 'compose') got = composePassword(r, t, secrets.secret);
    else if (method === 'single') { const k = single.scope === 'all' ? '*' : single.scope === 'corp' ? String(t.corp || '') : String(t.kind || ''); const v = single.values?.[k]; got = v ? { value: v } : { issue: 'no-single' }; }
    else if (method === 'derive') got = derivePassword(secrets.seed, t, { opName, complexity, deviceRules });
    else got = { value: randomPassword({ complexity, kind: t.kind, deviceRules }) };
    if (got.issue) { failures.push({ key: t.key, issues: [got.issue] }); continue; }
    const chk = checkPassword(got.value, { complexity, kind: t.kind, candidates, deviceRules });
    if (!chk.ok) { failures.push({ key: t.key, issues: chk.issues }); continue; }
    values.set(t.key, got.value);
  }
  if (failures.length) return { ok: false, failures };
  return { ok: true, values, sameValue: method === 'compose' ? sameValueServers(values) : 0 };
}
/**
 * 값이 같은 서버의 수(순수). 규칙 조합은 서버 이름 끝 · 주소 끝이 같은 서버끼리 같은 값이 된다(주소는 옥텟을 3자리로 채운 숫자열의 끝자리 — 끝 옥텟이 같은 서버끼리 끝 3자리가 같다).
 * 막지는 않고(규칙이 그렇게 정했다) **몇 대가 다른 서버와 같은 값인지** 알려 준다(v3.93 점검 ③-4).
 * @param {Map<string,string>} values '서버\n계정' → 값
 */
export function sameValueServers(values) {
  const by = new Map(); let n = 0;
  for (const [k, v] of values) { const srv = String(k).split('\n')[0]; if (!by.has(v)) by.set(v, new Set()); by.get(v).add(srv); }
  for (const set of by.values()) if (set.size > 1) n += set.size;
  return n;
}

/** 화면 미리보기용 — 값은 싣지 않고 길이와 문자 종류만. */
export function shapeOf(pw) {
  if (typeof pw !== 'string' || !pw) return null;
  return { length: pw.length, upper: /[A-Z]/.test(pw), lower: /[a-z]/.test(pw), digit: /[0-9]/.test(pw), special: /[^A-Za-z0-9]/.test(pw) };
}
