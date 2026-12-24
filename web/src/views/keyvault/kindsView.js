/**
 * keyvault/kindsView.js — 키볼트의 ‘구분 관리 · SSH 키 · 사용 기록’ 탭이 쓰는 계산과 문구(순수 — React · api.js 를 import 하지 않는다). 시안 docs/design/key-vault/Kinds.dc.html(③).
 *
 *  · 바탕이 받는 인증 방식은 서버가 준 기본 구분(view.kinds)에서, 베어메탈 계정의 기능은 view.features 에서 읽는다. 여기 적어 두는 것은 서버 응답에 없는 설명뿐이다
 *    (대상을 어디서 아나 · VM · iDRAC · 네트워크 장비의 기능 이름 · 지금 안 되는 까닭).
 *  · 입력 검사는 서버(server/src/keyvault/accounts.js kindInput)의 규칙 가운데 보내기 전에 알 수 있는 것만 **같은 말로** 먼저 한다 — 판정은 서버가 한다(kindsView.test.js 가 두 쪽에 같은 입력을 넣어 대조한다).
 *  · 못 읽은 것은 0 도 ‘없음’ 도 아니다(‘모름’).
 */
import { AUTH, AUTH_ORDER, BASE_TEXT, authText, splitText, unit } from './kvText.js';
import { USE_CODE_TEXT, INBOX_CODE_TEXT, auditTime, isNotSent } from '../sshAccessText.js';
import { keyUsers, usersText } from '../serverAccessText.js';
import { failText } from './historyCodes.js';

export const BASE_ORDER = Object.freeze(['bm-linux', 'bm-windows', 'vm-linux', 'vm-windows', 'idrac', 'network']);
/** 바탕 고르기의 짧은 접속 방식(시안 ③ 폼). */
const BASE_SHORT = Object.freeze({ 'bm-linux': '서버 OS — SSH', 'bm-windows': '서버 OS — WinRM', 'vm-linux': '게스트', 'vm-windows': '게스트', idrac: 'Redfish', network: 'API · SSH' });
const SOURCE_TEXT = Object.freeze({
  'bm-linux': '물리 서버 등록부(OS = Linux)', 'bm-windows': '물리 서버 등록부(OS = Windows)', 'vm-linux': 'vCenter 의 VM 목록(게스트 OS = Linux)', 'vm-windows': 'vCenter 의 VM 목록(게스트 OS = Windows)',
  idrac: 'iDRAC 등록부 · 스캔 대역', network: 'CVP 서버 등록부 · SAN 스위치 등록부',
});
/** 베어메탈이 아닌 바탕의 계정을 받아 쓰는 기능 — 서버 응답에 목록이 없다(그 기능들이 아직 자기 저장소에서 읽는다). 시안 ③ 의 글자. */
const OTHER_USES = Object.freeze({
  'vm-linux': 'GPU 게스트 수집 · 실제 OS 판별 · OS 보안 점검 · 게스트 조사 · 심층 검색 · 게스트 계정 추가 · 비밀번호 일괄 변경',
  idrac: '전력 · 온도 · 하드웨어 수집 · iDRAC 스캔', network: 'Arista CVP 수집 · SAN 스위치 수집 · 조닝',
});
/** WinRM 으로 붙는 기능 — 사용률 · 스토리지는 SSH 로만 붙는다(server bmusage/onboard/refs.js resolveOsAuth 의 winrm 설명 · serverinfo · servercmd 만 winrm 을 켠다). */
const WINDOWS_FEATURES = Object.freeze(['server-cmd', 'server-info']);
/** 사용률의 자격으로 도는 화면 — 허용 기능 칸은 따로 없다(server bmusage/focus/run.js 가 ‘bm-usage’ 로 붙는다). */
const FOCUS = '집중 모니터링';
const KO_NUM = Object.freeze(['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열']);

const hangul = (s) => { const c = String(s).charCodeAt(String(s).length - 1); return c >= 0xac00 && c <= 0xd7a3 ? { final: (c - 0xac00) % 28 > 0 } : null; };
/** 이름 뒤 조사 — 한글이면 붙이고(받침에 맞춰) 그 밖은 띄운다(시안: ‘베어메탈 Linux 를’ · ‘네트워크 장비를’). */
export function josa(name, withFinal, without) { const h = hangul(name); return h ? `${name}${h.final ? withFinal : without}` : `${name} ${/DRAC$/i.test(name) ? withFinal : without}`; }

const list = (v) => (Array.isArray(v) ? v : []);
export const baseKinds = (view) => BASE_ORDER.map((k) => list(view?.kinds).find((x) => !x.custom && x.key === k)).filter(Boolean);
export const baseOf = (view, key) => baseKinds(view).find((k) => k.key === key) || null;
/** 구분 관리 탭의 수 — 사용자 구분을 못 읽어 기본 구분만 온 것을 전체 수로 말하지 않는다(null → ‘모름’). */
export const kindTotal = (view) => (view?.acctsUnreadable || view?.state?.mode === 'unreadable' || !Array.isArray(view?.kinds) ? null : view.kinds.length);
/** 내보낸 뒤의 한 줄 — 대상 목록을 아직 받지 못한 곳(gaps)이 있으면 어느 법인이 빠졌을 수 있는지 주의로 말한다(파일에는 그 흔적이 없다). 구분 전체 · 묶음 계정은 대상 목록과 상관없이 들어 있다. */
export function exportedText(view, corpName = (id) => id) {
  const text = '내보냈습니다 — 값(비밀번호 · 키 · 토큰)은 들어 있지 않습니다.'; const corps = [...new Set(list(view?.gaps).map((g) => g.corp))]; if (!corps.length) return { text, tone: 'ok' };
  return { text: `${text} 법인 ${corps.length}곳(${corps.slice(0, 3).map(corpName).join(' · ')}${corps.length > 3 ? ` 외 ${corps.length - 3}곳` : ''})은 대상 목록을 다 읽지 못해, 그곳의 대상 전용 계정이 빠졌을 수 있습니다.`, tone: 'warn' };
}
export const customCount = (view) => list(view?.kinds).filter((k) => k.custom).length;
const isBm = (key) => key === 'bm-linux' || key === 'bm-windows';

/** 이 바탕의 계정을 쓸 수 있는 기능(좁힐 수 있는 것) — 베어메탈만 나눈다(D20). @returns {{id:string,label:string,explicit:boolean}[]} */
export function featureChoices(baseKey, view) {
  const all = list(view?.features);
  if (baseKey === 'bm-linux') return all;
  if (baseKey === 'bm-windows') return WINDOWS_FEATURES.map((id) => all.find((f) => f.id === id)).filter(Boolean);
  return [];
}
/** 고를 수 있는 인증 — off 는 바탕이 받지만 이 구분에서 끈 것. */
export function authsOf(k, view) {
  const base = baseOf(view, k.base || k.key); const take = list(base?.auths || k.auths); const on = AUTH_ORDER.filter((a) => list(k.auths).includes(a));
  const off = AUTH_ORDER.filter((a) => take.includes(a) && !on.includes(a)).map(authText).join(' · ');
  const name = (a) => (a === 'password' && (k.base || k.key) === 'bm-windows' ? `${authText(a)}(로컬 계정)` : authText(a));
  return { text: on.map(name).join(' · ') || '—', off: k.custom && off ? `(${josa(off, '은', '는')} 끔)` : '' };
}
/** ‘이 계정을 쓰는 기능’ 칸 — none 은 아직 쓰이지 않는 구분(까닭은 서버의 notYet). */
export function usesOf(k, view) {
  const b = k.base || k.key; const base = baseOf(view, b);
  if (k.custom && k.usable === false) return { none: true, text: k.notYet || '아직 이 구분의 계정으로 붙는 기능이 없습니다.', dim: '' };
  if (k.custom && k.features == null) return { text: `${josa(base?.name || b, '과', '와')} 같음`, dim: '' };
  const choices = featureChoices(b, view);
  if (k.custom) { const off = choices.filter((f) => !k.features.includes(f.id)).map((f) => f.label); return { text: choices.filter((f) => k.features.includes(f.id)).map((f) => f.label).join(' · ') || '없음', dim: off.length ? `(${josa(off.join(' · '), '은', '는')} 끔)` : '' }; }
  if (b === 'bm-linux') return { text: choices.flatMap((f) => (f.id === 'bm-storage' ? [f.label, FOCUS] : [f.label])).join(' · ') || '모름', dim: '' };
  if (b === 'bm-windows') return { text: choices.map((f) => f.label).join(' · ') || '모름', dim: choices.length ? `(${KO_NUM[featureChoices('bm-linux', view).length + 1] || featureChoices('bm-linux', view).length + 1} 기능 가운데 Windows 를 받는 것만)` : '' };
  if (b === 'vm-windows') return { text: `${josa(baseOf(view, 'vm-linux')?.name || 'VM Linux', '과', '와')} 같음`, dim: '' };
  return { text: OTHER_USES[b] || '모름', dim: '' };
}
/** 구분 목록 표의 줄 — 화면 순서대로(서버가 정한 순서 · order 를 주면 바꾸는 중인 순서). */
export function kindRows(view, order = null) {
  const kinds = list(view?.kinds); const at = new Map(kinds.map((k) => [k.key, k]));
  const src = order ? order.map((k) => at.get(k)).filter(Boolean) : kinds;
  return src.map((k, i) => {
    const b = k.base || k.key; const base = baseOf(view, b);
    return { n: i + 1, key: k.key, name: k.name, custom: !!k.custom, hidden: !!k.hidden, tag: k.custom ? ({ linux: 'Linux', windows: 'Windows' })[k.os] || '' : '', note: k.note || '',
      baseText: k.custom ? `${josa(base?.name || b, '을', '를')} 따름` : BASE_TEXT[b] || '—', auth: authsOf(k, view), uses: usesOf(k, view),
      source: !k.custom ? SOURCE_TEXT[b] || '—' : k.usable === false ? '사람이 지정 — 아직 대상을 넣을 수 없음' : '사람이 지정(계정 탭에서 고르기 · 가져오기 파일의 구분 칸)' };
  });
}
/** 한 칸 위 · 아래로(끝이면 그대로 — 같은 배열). */
export function moveKey(order, key, d) {
  const i = order.indexOf(key); const j = i + d; if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order]; [next[i], next[j]] = [next[j], next[i]]; return next;
}

/* ── 저장할 수 있는가 ─────────────────────────────────────────── */

const BLOCKS = new Set(['passwords-need-encryption', 'SECRETS_POLICY_UNAVAILABLE', 'keyvault-unreadable']);
/** 구분을 저장할 수 없는 상태의 까닭(없으면 ''). 비밀을 봉인하는 문제(키가 다름 …)는 구분 저장을 막지 않는다 — 서버가 비밀 없는 저장으로 다시 본다. */
export function kindWriteBlock(view) {
  const w = view?.writeIssue; if (w && BLOCKS.has(w.code)) return w.reason || '지금은 저장할 수 없습니다.';
  if (view?.state?.mode === 'unreadable') return `${view.state.issue?.reason || '키볼트 저장소를 읽지 못했습니다.'} 저장하지 않습니다.`;
  return '';
}
/** 사용자 구분을 못 읽어 목록이 기본 구분뿐인가 — ‘사용자 구분 없음’ 으로 보이지 않게. */
export const kindsUnread = (view) => view?.state?.mode === 'unreadable';
export function addBlock(view) {
  const b = kindWriteBlock(view); if (b) return b;
  const max = view?.maxKinds; return Number.isFinite(max) && customCount(view) >= max ? `구분은 ${max}개까지 추가할 수 있습니다.` : '';
}

/* ── 추가 · 고치기 폼 ─────────────────────────────────────────── */

export const KIND_KEY_RE = /^[a-z][a-z0-9-]{1,31}$/;
/** 구분 키로 쓰지 못하는 말 — 서버 accounts.js KIND_RESERVED 와 같다(시험이 대조). */
export const KEY_RESERVED = Object.freeze(['all', 'any', 'none', 'group', 'target', 'password', 'ssh-key', 'domain', 'token', 'windows', 'linux', 'network-device', 'vm', 'bm']);
export const NAME_MAX = 40; export const NOTE_MAX = 200;
const NAME_BAD = /[\u0000-\u001f\u007f<>]/;   // 서버 kindInput 과 같은 글자
const defaults = (baseKey, view) => featureChoices(baseKey, view).filter((f) => !f.explicit).map((f) => f.id);

export function blankForm(view, base = 'bm-linux') { return { mode: 'add', key: '', name: '', base, auths: [...list(baseOf(view, base)?.auths)], features: defaults(base, view), note: '', otp: '' }; }
/** 바탕을 바꾸면 인증 · 기능은 그 바탕이 받는 것으로 다시 채운다. */
export function withBase(form, base, view) { return { ...form, base, auths: [...list(baseOf(view, base)?.auths)], features: defaults(base, view) }; }
/**
 * 고치기 — 기본 구분은 이름 · 숨김만, 사용자 구분은 이름 · 인증 · 기능 · 설명. 기능 제한이 없는 구분(null)은 모두 켠 것으로 보인다.
 * was 는 폼을 연 때의 값이다 — ‘바꾼 칸’ 은 이것과 견준다(그사이 다른 사람이 고친 칸을, 손대지 않은 내 옛 값으로 되돌리지 않게).
 */
export function editForm(k, view) {
  const f = !k.custom ? { mode: 'base', key: k.key, name: k.name, hidden: !!k.hidden } : { mode: 'edit', key: k.key, name: k.name, base: k.base, auths: AUTH_ORDER.filter((a) => list(k.auths).includes(a)), features: k.features == null ? featureChoices(k.base, view).map((x) => x.id) : [...k.features], note: k.note || '' };
  return { ...f, was: { ...f }, otp: '' };
}
/** 모두 켰으면 ‘바탕과 같음’(null) — 나중에 바탕에 기능이 늘면 함께 받는다. 나누지 않는 바탕은 undefined(보내지 않는다). */
export function featuresValue(form, view) {
  if (!isBm(form.base)) return undefined;
  const ids = featureChoices(form.base, view).map((f) => f.id); const on = ids.filter((x) => list(form.features).includes(x));
  return ids.length && on.length === ids.length ? null : on;
}
/** 보내기 전에 알 수 있는 거절 — 문구는 서버 kindInput 과 같다. 없으면 ''. */
export function formIssue(form, view) {
  const name = String(form.name || '').trim(); const kinds = list(view?.kinds);
  if (form.mode === 'add') {
    const key = String(form.key || '').trim();
    if (!KIND_KEY_RE.test(key)) return '키는 영문 소문자로 시작하고 영문 소문자 · 숫자 · 하이픈만 2~32자입니다.';
    if (BASE_ORDER.includes(key) || KEY_RESERVED.includes(key)) return '이 키는 이미 쓰는 말입니다 — 다른 키를 쓰세요.';
    if (kinds.some((k) => k.key === key)) return '같은 키의 구분이 있습니다.';
  }
  if (form.mode === 'base') {   // 기본 구분은 비우면 처음 이름으로 돌아간다(서버 arrangeKinds)
    if (name.length > NAME_MAX || NAME_BAD.test(name)) return '이름은 40자까지입니다(꺾쇠 · 제어 문자는 쓸 수 없습니다).';
  } else if (!name || name.length > NAME_MAX || NAME_BAD.test(name)) return '이름은 1~40자입니다(꺾쇠 · 제어 문자는 쓸 수 없습니다).';
  if (name && kinds.some((k) => k.key !== form.key && k.name === name)) return '같은 이름의 구분이 있습니다.';
  if (form.mode === 'base') return '';
  const base = baseOf(view, form.base); if (!base) return '바탕은 기본 구분 가운데 하나입니다.';
  if (!list(form.auths).some((a) => base.auths.includes(a))) return `인증 방식은 바탕(${base.name})이 받는 것 가운데 하나 이상입니다.`;
  if (isBm(form.base) && !(featuresValue(form, view) === null || featuresValue(form, view).length)) return '쓸 수 있는 기능을 하나 이상 고르세요.';
  return '';
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/**
 * 보낼 본문(OTP 제외). 고치기는 **바꾼 칸만** 싣는다 — 화면이 모르는 값을 덮지 않게. 바꾼 것이 없으면 null.
 * @returns {{method:'POST'|'PUT', path:string, body:object}|null}
 */
export function kindRequest(form, view) {
  const P = '/settings/key-vault'; const name = String(form.name || '').trim(); const was = form.was || {};
  if (form.mode === 'base') {
    const p = { key: form.key, ...(name !== was.name ? { name } : {}), ...(!!form.hidden !== !!was.hidden ? { hidden: !!form.hidden } : {}) };
    return Object.keys(p).length > 1 ? { method: 'POST', path: `${P}/kinds-order`, body: { prefs: [p] } } : null;
  }
  const auths = AUTH_ORDER.filter((a) => list(form.auths).includes(a)); const features = featuresValue(form, view); const note = String(form.note || '').trim();
  if (form.mode === 'add') return { method: 'POST', path: `${P}/kinds`, body: { key: String(form.key).trim(), name, base: form.base, auths, ...(features === undefined ? {} : { features }), note } };
  const body = { ...(name !== was.name ? { name } : {}), ...(same(auths, was.auths) ? {} : { auths }), ...(features === undefined || same(features, featuresValue(was, view)) ? {} : { features }), ...(note !== was.note ? { note } : {}) };
  return Object.keys(body).length ? { method: 'PUT', path: `${P}/kinds/${encodeURIComponent(form.key)}`, body } : null;
}
export const baseOptions = (view) => baseKinds(view).map((k) => ({ key: k.key, label: `${k.name} (${BASE_SHORT[k.key]})` }));
/** 그 구분의 대상 수 — 바탕에 아직 세지 못한 곳이 있으면 전체 수가 아니다(null → ‘모름’). */
export const kindTargets = (view, k) => (list(view?.gaps).some((g) => list(g.kinds).includes(k?.base || k?.key)) || !Number.isFinite(k?.targets) ? null : k.targets);
/** 지우기 전에 남은 것 — 남았으면 서버와 같은 말로 먼저 옮기라고 한다. 수를 모르면 서버에 맡긴다(''). */
export function leftoverText(k) {
  const s = k?.targets; const a = k?.accounts;
  return s > 0 || a > 0 ? `이 구분에 대상 ${unit(s)} · 계정 ${unit(a, '개')}가 남아 있습니다 — 먼저 다른 구분으로 옮기고 계정을 지우세요.` : '';
}
/** 그 구분이 있는 법인(계정 탭에서 바로 열 칸). 대상이 많은 법인 먼저 · 대상이 없으면 그 구분의 계정이 걸린 법인(지운 법인일 수 있다) · 없으면 첫 법인. */
export function cellOf(view, key) {
  const c = list(view?.cells).filter((x) => x.kind === key && x.total > 0).sort((a, b) => b.total - a.total)[0] || list(view?.held).find((h) => h.kind === key && h.n > 0);
  return { corp: c ? c.corp : list(view?.corps)[0]?.id ?? '', kind: key };
}

/* ── 고르는 순서 · 인증 방식 표(시안 ③) ───────────────────────── */

/** 재컨펌 ①(2026-12-22) — 사용자 구분이 묶음보다 먼저다(서버 bmusage/onboard/refs.js effectiveAccountOf 와 같은 순서). strong 은 시안에서 색을 준 두 단계. */
export const STEPS = Object.freeze([
  { t: '대상 전용 계정', text: '그 서버 · 그 VM · 그 장비에만 넣은 계정.', ex: '예: kr-db-014 의 svc_mon', strong: true },
  { t: '법인 × 사용자 구분', text: '대상이 사용자 구분에 들어 있고 그 법인에 그 구분의 계정이 있을 때.', ex: '예: 한국 › DB 서버' },
  { t: '묶음 계정', text: '법인 안의 더 좁은 묶음. 베어메탈 · VM 은 vCenter(서비스), iDRAC 은 스캔 대역.', ex: '예: 한국 › VM Linux › vCenter B' },
  { t: '법인 × 기본 구분', text: '그 법인의 그 종류 전체에 거는 기본 계정.', ex: '예: 한국 › 베어메탈 Linux', strong: true },
  { t: '없음', text: '어느 것도 없으면 붙지 않고 ‘계정 없음’ 으로 보입니다.', ex: '기본 계정(root + 빈 비밀번호 등) 없음' },
]);
export const FIELDS_TEXT = Object.freeze({ password: '계정 이름 · 비밀번호', 'ssh-key': '계정 이름 · 저장된 키 고르기(또는 새 키 넣기) · 키 암호', domain: '계정 이름 · 도메인 · 비밀번호', token: '토큰(계정 이름 없음) · 만료일(아는 경우)' });
/** ‘지금 됨’ 칸의 덧말 / 안 되는 칸의 까닭 — 되는지 자체는 서버의 바탕 목록(auths)이 정한다. */
const NOW_NOTE = Object.freeze({ 'password/bm-windows': '로컬 계정', 'domain/bm-windows': 'NTLM · Kerberos 는 미지원', 'token/network': 'CVP 서버' });
const NOT_NOW = Object.freeze({
  'ssh-key/bm-windows': { t: '해당 없음', note: 'WinRM 은 키를 받지 않음' }, 'ssh-key/vm-linux': { t: '후보', tone: 'warn', note: 'SSH 통로일 때만' }, 'ssh-key/network': { t: '후보', tone: 'warn', note: 'SAN 스위치 SSH' },
  'domain/vm-windows': { t: '확인 필요', tone: 'warn', note: '계정 이름에 도메인을 적는 방식 — 코드로 확인하지 못함' },
});
export function authCell(auth, k) {
  const id = `${auth}/${k.key}`; if (list(k.auths).includes(auth)) return { t: '지금 됨', tone: 'ok', note: NOW_NOTE[id] || '' };
  return { tone: 'muted', t: '해당 없음', note: '', ...(NOT_NOW[id] || {}) };
}
/** 인증 방식 표 — 방식 네 가지 + 빈 비밀번호 계정(VM 전용 계정의 ‘비밀번호 없음’ — server gpu/settings.js vms[].passwordless). */
export function authRows(view) {
  const cols = baseKinds(view);
  return [...AUTH_ORDER.map((a) => ({ key: a, name: AUTH[a], fields: FIELDS_TEXT[a], cells: cols.map((k) => authCell(a, k)) })),
    { key: 'empty', name: '빈 비밀번호 계정', fields: '계정 이름 · ‘비밀번호 없음’ 표시', cells: cols.map((k) => (k.family === 'vm' ? { t: '지금 됨', tone: 'ok', note: 'VM 전용 계정에만' } : { t: '해당 없음', tone: 'muted', note: '' })) }];
}

/* ── SSH 키 탭(GET /settings/ssh-access) ──────────────────────── */

/**
 * 키마다 쓰는 계정과 대상 수. 대상은 ‘지금 이 키로 붙는 서버’(서버가 판정한 keyId — 직접 고정한 서버와 계정에서 물려받은 서버 모두)를 센다.
 *  · 엣지가 수집하는 서버는 그 엣지의 키로 붙으므로 세지 않고 따로 말한다. 등록부를 못 읽으면 수는 null(모름).
 *  · 공통 계정은 이름이 응답에 있고, 구분 전체 계정(키볼트)은 수만 안다(accountsUsing − 이름을 아는 계정). accountsUsing 이 null 이면 모름.
 */
export function keyRows(v) {
  const servers = list(v?.servers); const accts = list(v?.accounts); const bad = new Set(list(v?.tampered));
  return list(v?.keys).map((k) => {
    const names = accts.filter((a) => a.keyRef === k.id).map((a) => a.name || a.loginName || a.username || '—'); const mine = keyUsers(servers, k.id).length;
    return { id: k.id, name: k.name, algo: [k.algo, k.bits].filter(Boolean).join(' ') || '—', passphrase: !!k.hasPassphrase, fingerprint: k.fingerprint || '', retired: k.status === 'retired', rotateDue: !!k.rotateDue, tampered: bad.has(k.id),
      accounts: names, vaultAccounts: Number.isFinite(k.accountsUsing) ? Math.max(0, k.accountsUsing - names.length) : null,
      servers: v?.registryUnreadable ? null : mine, serversText: usersText(mine, v), edge: v?.registryUnreadable ? 0 : servers.filter((s) => s.agent && s.keyId === k.id).length, lastUse: k.lastUse || null };
  });
}
/** 쓰는 계정 칸의 글자 — 모르면 모른다고. */
export function keyAccountsText(r) {
  const more = r.vaultAccounts == null ? '구분 전체 계정은 모름' : r.vaultAccounts ? `구분 전체 계정 ${unit(r.vaultAccounts, '개')}` : '';
  return [...r.accounts, more].filter(Boolean).join(' · ') || '없음';
}
/** 키 폴더에 사람이 넣은 파일 — 승인할 수 있는 것과 그렇지 못한 것을 폴더마다. */
export function inboxRows(v, corpName = (x) => x) {
  const out = new Map();
  for (const it of list(v?.inbox?.items)) {
    const where = `${corpName(it.corp)} › ${it.server ? `서버별 › ${it.server}` : '공통'}`; let r = out.get(where); if (!r) { r = { where, wait: 0, other: new Map() }; out.set(where, r); }
    if (it.code === 'ready' || it.needPassphrase) r.wait += 1; else { const w = INBOX_CODE_TEXT[it.code] || it.code || '모름'; r.other.set(w, (r.other.get(w) || 0) + 1); }
  }
  return [...out.values()].map((r) => ({ where: r.where, wait: r.wait, other: [...r.other].map(([w, n]) => `${w} ${unit(n, '개')}`).join(' · ') }));
}

/* ── 사용 기록 탭(GET /settings/key-vault/usage) ──────────────── */

/** 조회 주소 — 법인 '' 은 ‘법인에 넣지 않은 대상’(그대로 보낸다) · null 은 전체(보내지 않는다). */
export function usagePath({ corp = null, kind = '', acct = '', q = '', limit = 0 } = {}) {
  const p = new URLSearchParams(); if (corp !== null) p.set('corp', corp); if (kind) p.set('kind', kind); if (acct) p.set('acct', acct); if (q) p.set('q', q); if (limit) p.set('limit', String(limit));
  const s = p.toString(); return `/settings/key-vault/usage${s ? `?${s}` : ''}`;
}
const MORE_FEATURES = Object.freeze({ 'conn-test': '접속 시험', 'disk-audit-install': '디스크 점검 프로그램 설치(root)', 'focus-mon-prep': '집중 모니터링 접속 준비(root)' });
export const featureName = (id, view) => list(view?.features).find((f) => f.id === id)?.label || MORE_FEATURES[id] || id || '—';
export const usageAuth = (a) => (a === 'ssh-key' ? AUTH['ssh-key'] : AUTH.password);
/** 결과 칸 — 마지막 결과가 먼저. 실패면 언제까지 됐는지(기록에 없으면 모름). */
export function usageResult(r) {
  if (r.lastOk) return { t: USE_CODE_TEXT.ok, tone: 'ok', sinceOk: null };
  return { t: USE_CODE_TEXT[r.lastCode] || r.lastCode || '실패', tone: r.lastCode === 'gone' || isNotSent(r.lastCode) ? 'warn' : 'bad', sinceOk: r.lastOkAt || 0 };
}
const OWN = 'own:'; const OPT_MAX = 300; const SPLIT = '~split'; const SPLIT_TEXT = splitText({ split: 'own' });   // 표지는 서버가 붙인다(server/src/sshaccess/usage.js ownUseFingerprint · keyvault/own.js) — 전용 계정이 아니라 공통 계정에 갈린 비밀번호다
const unsplit = (s) => (s.endsWith(SPLIT) ? s.slice(0, -SPLIT.length) : s);
/** 계정 고르기의 선택지 — 함께 쓰는 계정 · 키 먼저, 대상 전용은 대상 이름과 함께. 같은 이름의 계정이 법인마다 있어 법인을 붙인다. @returns {{items:{id,label}[], cut:number}} */
export function usageAccounts(rows, corpName = (x) => x) {
  const m = new Map();
  for (const r of list(rows)) { if (!r.acct) continue; let x = m.get(r.acct); if (!x) { x = { id: r.acct, who: r.who, auth: r.auth, server: r.server, corps: new Set() }; m.set(r.acct, x); } if (r.corp !== null && r.corp !== undefined) x.corps.add(r.corp); }
  const all = [...m.values()].map((x) => {
    const own = x.id.startsWith(OWN); const cs = [...x.corps].map((c) => corpName(c)).sort((a, b) => a.localeCompare(b, 'ko'));
    return { id: x.id, own, label: own ? `${x.id.endsWith(SPLIT) ? SPLIT_TEXT : '대상 전용'} — ${x.server}` : [x.who || '이름 모름', usageAuth(x.auth), cs.length ? `${cs[0]}${cs.length > 1 ? ` 외 ${cs.length - 1}` : ''}` : ''].filter(Boolean).join(' · ') };
  }).sort((a, b) => Number(a.own) - Number(b.own) || a.label.localeCompare(b.label, 'ko'));
  return { items: all.slice(0, OPT_MAX).map(({ id, label }) => ({ id, label })), cut: Math.max(0, all.length - OPT_MAX) };
}
/** 줄이 없을 때의 말 — ‘기록 없음’ 과 ‘못 읽음’ 과 ‘아직 남기지 않음’ 은 다르다. */
export function usageEmpty(resp, { kind = null, filtered = false } = {}) {
  if (resp?.loadFailed) return '모름 — 사용 기록 파일을 읽지 못했습니다(‘쓰인 적 없음’ 이 아닙니다).';
  if (kind && kind.usable === false) return `${josa(kind.name, '은', '는')} 아직 이 기록에 남지 않습니다 — 지금은 베어메탈 서버의 접속만 적습니다.`;
  return filtered ? '조건에 맞는 기록이 없습니다.' : '기록이 없습니다.';
}

/* ── 변경 이력(GET /settings/key-vault/history · E3) ──────────── */

const EVENT = Object.freeze({
  'kind-added': '구분 추가', 'kind-changed': '구분 고침', 'kind-removed': '구분 지움', 'kind-order': '구분 순서 바꿈', 'kind-renamed': '기본 구분 이름 바꿈', 'kind-hidden': '기본 구분 숨김', 'kind-shown': '기본 구분 다시 보임',
  'acct-added': '구분 전체 계정 넣음', 'acct-changed': '구분 전체 계정 바꿈', 'acct-removed': '구분 전체 계정 지움',
  set: '대상 전용 비밀번호 넣음', changed: '대상 전용 비밀번호 바꿈', cleared: '대상 전용 비밀번호 지움', removed: '대상을 지워 비밀번호도 지움', moved: '등록부의 비밀번호를 옮겨 옴', resynced: '등록부의 비밀번호로 맞춤',
  'meta-changed': '만료일 · 메모 바꿈',
  imported: '가져오기', 'hold-added': '가져온 계정이 접속 시험을 기다림', 'hold-applied': '기다리던 계정 저장', 'hold-removed': '기다리던 계정 지움', 'hold-expired': '기다리던 계정을 기한이 지나 지움',
});
/** 사건의 글 — ‘이 서버만의 비밀번호’ 의 사건이면 ‘대상 전용’ 이라 하지 않는다. */
const eventText = (e) => { const x = EVENT[e.event]; if (!x || !String(e.target).endsWith(SPLIT)) return x || e.event; return x.includes('대상 전용 비밀번호') ? x.replace('대상 전용 비밀번호', SPLIT_TEXT) : `${x}(${SPLIT_TEXT})`; };
const ACTION = Object.freeze({
  'kind.add': '구분 추가', 'kind.update': '구분 고치기', 'kind.delete': '구분 지우기', 'kind.arrange': '구분 순서 · 표시 바꾸기', 'account.add': '구분 전체 계정 넣기', 'account.update': '구분 전체 계정 고치기', 'account.delete': '구분 전체 계정 지우기',
  'group.account': '묶음 계정 저장', 'group.account-delete': '묶음 계정 지우기', 'target.account': '대상 전용 계정 저장', 'target.account-delete': '대상 전용 계정 지우기', 'orphans.delete': '목록에 없는 비밀번호 지우기', members: '대상의 구분 바꾸기 · 승인', export: '내보내기(값 제외)', test: '접속 시험',
  'import-apply': '가져오기', 'import-template': '가져오기 양식 내려받기', 'import-test': '가져온 계정 접속 시험 시작', 'import-test-end': '가져온 계정 접속 시험 끝', 'import-test-stop': '가져온 계정 접속 시험 멈춤', 'import-release': '기다리던 계정 저장', 'import-hold-delete': '기다리던 계정 지움',
});
/** 같은 저장이 두 기록(키볼트 저장소 · 감사 로그)에 남는 것 — 저장소 쪽에 있으면 감사 줄은 겹쳐 보이지 않게 뺀다. */
const TWIN = Object.freeze({
  'kind.add': ['kind-added'], 'kind.update': ['kind-changed'], 'kind.delete': ['kind-removed'], 'kind.arrange': ['kind-order', 'kind-renamed', 'kind-hidden', 'kind-shown'],
  'target.account': ['set', 'changed', 'cleared'], 'target.account-delete': ['cleared'],
  'import-apply': ['imported'], 'import-release': ['hold-applied'], 'import-hold-delete': ['hold-removed'],
  'account.add': ['acct-added', 'acct-changed'], 'account.update': ['acct-added', 'acct-changed'], 'account.delete': ['acct-removed'],
});
/** 짝의 대상 글자가 서로 다른 것 — 사람과 시각만으로 짝을 찾는다. */
const LOOSE = new Set(['kind.arrange']);
/** 가져오기의 감사 줄은 어느 사건의 것인지 상세에 싣는다(가져오기 번호 · 대기의 자리) — 사람과 시각으로만 찾던 판은 2분 안에 이어 넣은 파일들이 모두 마지막 파일의 이름이 됐다(재현). */
const twinOf = (a) => (a.act === 'import-apply' ? `import:${a.d.importId || ''}` : a.act.startsWith('import-') ? a.d.place || '' : a.ref || `${a.act.startsWith('kind.') ? 'kind' : 'acct'}:${a.target}`);
const AUDIT_TARGET = 128;    // 감사 대상 글자의 상한(routes/api/keyVault.js) — 꽉 찬 것은 잘렸을 수 있어 대상으로 열지 않는다
const BY_MAX = 64;           // 저장소가 적는 사람 이름의 상한(keyvault/db.js · accounts.js) — 감사 줄은 더 길 수 있다
const TWIN_MS = 120_000;   // 저장소의 시각은 확인 접속 전 · 감사는 뒤에 찍힌다
/** 감사 상세 — 길이 상한에 잘려 JSON 이 깨질 수 있다. 앞머리의 ok · code 만이라도 읽고, 그것도 안 되면 모른다고(거절을 ‘됨’ 으로 보이지 않게). */
const detailOf = (s) => {
  try { const o = JSON.parse(s); return o && typeof o === 'object' ? o : { unread: true }; } catch { /* 아래 */ }
  const m = /^\{"ok":(true|false)(?:,"code":"([^"\\]{0,60})")?/.exec(String(s || '')); return m ? { ok: m[1] === 'true', code: m[2] || '' } : { unread: true };
};
/** 접속 시험이 끝난 줄 — 상세가 글이다(server/src/routes/api/keyVaultImport.js endDetail). 끝났다고 다 통한 것이 아니다: 셈을 그대로 보인다(0 인 것은 뺀다 · 확인됨은 0 이어도). */
const testEnd = (s) => {
  const m = /^(멈춤 · )?시험 (\d+)\/(\d+) · (확인됨 (\d+) · 거부됨 (\d+)[^—]*)/.exec(String(s || '')); if (!m) return { unread: true };
  return { ok: true, res: { tone: Number(m[6]) ? 'bad' : Number(m[5]) === Number(m[3]) ? 'ok' : 'warn', t: [m[1] ? '멈춤' : '', ...m[4].trim().split(' · ').filter((x, i) => !i || !/ 0$/.test(x))].filter(Boolean).join(' · ') } };
};
/** 계정은 저장됐는데 뒤의 일이 남은 것 — ‘안 됨’ 이라고 하면 새 비밀번호가 저장되지 않은 줄 안다. */
/** hold-write — 승인까지 끝났고 대기만 남음 · hold-approve — 대기를 고쳐 적지 못해 승인을 시작하지 못함(그 서버들은 아직 이 계정으로 접속하지 않는다). */
const savedLeft = (code) => `저장됨 — ${code === 'hold-write' ? '대기를 정리하지 못함' : code === 'hold-approve' ? '대기를 고쳐 적지 못해 서버는 승인하지 않음' : code === 'hold-gone' ? '대기가 지워져 서버는 승인하지 않음' : `서버 승인은 남음${code ? `(${failText(code)})` : ''}`}`;
/**
 * 두 기록을 한 줄 모양으로 — 값은 어디에도 없다(서버가 싣지 않고, 감사의 before/after 도 여기서 쓰지 않는다).
 * @returns {{at:number, who:string, what:string, raw:boolean, target:string, ref:string, fail:string, unread?:boolean}[]}  fail — 거절 · 실패면 그 까닭(historyCodes.js) · res — ‘됨’ 도 ‘안 됨’ 도 아닌 결과의 글과 색 · unread — 결과를 읽지 못함
 */
export function historyRows(resp, { corpName = (x) => x, kindName = (x) => x, refName = () => '' } = {}) {
  const items = list(resp?.items); const audit = list(resp?.audit);
  // 지운 구분은 지금 목록에 이름이 없다 — 그 구분의 사건이 적어 둔 이름(detail)으로 읽는다(가장 최근 것 · items 는 새것부터)
  const gone = new Map(); for (const e of items) if (/^kind-(added|changed|removed)$/.test(e.event) && e.detail) { const k = String(e.target).slice(5); if (!gone.has(k)) gone.set(k, String(e.detail).slice(0, NAME_MAX)); }
  const kindOf = (k) => { const n = kindName(k); return n === k && gone.has(k) ? `${gone.get(k)}(${k})` : n; };
  const cell = (s) => { const i = s.indexOf('/'); return i < 0 ? s : `${corpName(s.slice(0, i))} › ${kindOf(s.slice(i + 1))}`; };
  const packs = new Map(items.filter((e) => e.event === 'hold-added' && String(e.target).startsWith('m:') && e.detail).map((e) => [e.target, String(e.detail).slice(0, 160)]));   // 같은 계정을 여러 대상에 넣는 대기 — 이름은 넣을 때의 사건에 있다
  const where = (t) => { const s = String(t || ''); if (s === 'kind:*') return '구분 목록'; if (s.startsWith('k:')) return cell(s.slice(2).replace('|', '/')); if (s.startsWith('m:')) return packs.get(s) || '여러 대상'; if (s.startsWith('import:')) return '파일'; if (s.startsWith('kind:')) return kindOf(s.slice(5)); if (s.startsWith('acct:')) return cell(s.slice(5)); const g = /^(?:g:)?([a-z]+)\|([^|]*)\|([^|]+)\|(.+)$/.exec(s); if (g) return `${cell(`${g[2]}/${g[3]}`)} › ${g[1] === 'bm' && g[4].endsWith('|all') ? g[4].slice(0, -4) : g[4]}`;   /* bm …|all — vCenter 의 법인 단계 자리(accounts.js groupPlace) */ return nameOf(unsplit(s)) || '—'; };
  const acts = audit.map((x) => {
    const target = String(x.target || '').slice(0, 400); const act = String(x.action || '').replace(/^key-vault\./, '');
    return { act, target, user: x.user || '', at: auditTime(x.at), d: act === 'import-test-end' ? testEnd(x.detail) : detailOf(x.detail), ref: act.startsWith('target.') && target.length < AUDIT_TARGET ? /(?:^|\s)([a-z]{2,8}:\S.*)$/.exec(target)?.[1] || '' : '' };
  });
  // 지금 목록에 없는 대상(지운 서버 · VM)은 감사 줄에 적힌 이름으로 — 그래도 모르면 표지 그대로
  const said = new Map(); for (const a of acts) { const n = a.ref ? a.target.slice(0, -a.ref.length).trim() : ''; if (n && !said.has(a.ref)) said.set(a.ref, n); }
  const nameOf = (ref) => refName(ref) || said.get(ref) || ref;
  // 대상 전용 비밀번호의 이력에는 누가 했는지가 없다(등록부가 스스로 적는다) — 짝이 되는 감사 줄의 사람으로 채운다
  const same = (a, e) => a.d.ok !== false && !a.d.unread && TWIN[a.act]?.includes(e.event) && (!e.by && a.ref ? true : e.by === a.user.slice(0, BY_MAX)) && Math.abs(e.ts - a.at) <= TWIN_MS
    && (LOOSE.has(a.act) || e.target === twinOf(a));
  const part = (e) => (e.event === 'hold-applied' && /^대상 \d+대 저장(?= · )( · \d+대는 바뀌거나 없어져 넣지 않음)?( · \d+대는 기다림)?$/.test(String(e.detail || '')) ? { res: { tone: 'warn', t: String(e.detail) } } : {});   // 목록을 받지 못한 대상은 아직 대기에 있고, 그 사이 바뀐 대상에는 넣지 않았다 — ‘됨’ 이라고 하지 않는다(accounts.js partText)
  const refOf = (s) => (/^[a-z]{2,8}:/.test(s) && !/^(kind|acct|import):/.test(s) ? unsplit(s) : '');
  const out = items.map((e) => ({ at: Number(e.ts) || 0, who: e.by || acts.find((a) => a.ref && same(a, e))?.user || '', what: [eventText(e), e.event === 'acct-changed' && e.detail === '키 회전' ? '키 회전' : ''].filter(Boolean).join(' — '), raw: !EVENT[e.event], target: (e.event === 'imported' && String(e.file || '')) || where(e.target), ref: refOf(String(e.target || '')), ...part(e), fail: '' }));
  for (const a of acts) {
    if (items.some((e) => same(a, e))) continue; const d = a.d; const cut = a.target.indexOf(' · ');
    const t = a.act.startsWith('account.') ? cell(a.target) : a.act.startsWith('group.') && cut > 0 ? `${cell(a.target.slice(0, cut))} › ${a.target.slice(cut + 3)}` : a.act.startsWith('kind.') && a.act !== 'kind.arrange' ? kindOf(a.target)
      : nameOf(a.ref || a.target);
    out.push({ at: a.at, who: a.user, what: ACTION[a.act] || a.act, raw: !ACTION[a.act], target: t || '—', ref: a.ref, ...(d.res ? { res: d.res } : d.ok === false && d.saved ? { res: { tone: 'warn', t: savedLeft(d.code) } } : {}), fail: d.ok === false && !d.saved ? failText(d.code || d.kind, { test: a.act === 'test' }) || '실패' : '', unread: !!d.unread });
  }
  return out.sort((x, y) => y.at - x.at);
}
