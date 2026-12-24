/**
 * keyvault/accountForm.js — 계정 추가 · 고치기 폼의 순수한 부분(처음 값 · 켤 칸 · 보낼 본문 · 거절을 어떻게 이어 가나). React · api.js 를 import 하지 않는다.
 *
 *  · 저장할 수 있는가의 판정은 서버가 한다(keyvault/ops.js · adapters) — 여기서는 비어 있는 칸처럼 보내기 전에 알 수 있는 것만 말한다.
 *  · 비밀(비밀번호 · 토큰 · 개인 키 · 키 암호)은 본문에만 실린다. 처음 값에도 문구에도 넣지 않는다 — 고치기는 빈 칸으로 열고 ‘비우면 저장된 값 유지’.
 *  · 설계 docs/design/key-vault §11.4(구분마다 되는 것) · 시안 2판 ② ‘계정 추가’.
 */
import { AUTH, AUTH_ORDER, authText } from './kvText.js';
import { shortFp } from '../sshAccessText.js';
import { dateOnly } from '../../dayStamp.js';

export const PATH = '/settings/key-vault';
/** 저장 전에 새 키의 형식만 읽는 자리(저장하지 않음). 서버 접속 화면에는 이런 API 가 없어 이 이름으로 부른다 — 없으면(404) ‘저장할 때 서버가 읽습니다’ 로 말한다. */
export const KEY_READ_PATH = `${PATH}/keys/read`;
/** 개인 키 원문 상한 — 서버 bmusage/onboard/keyParse.js KEY_TEXT_MAX 와 같은 값(시험이 대조). 큰 파일을 읽어 들이지 않게 고를 때 먼저 본다. */
export const KEY_TEXT_MAX = 16 * 1024;
const DAY = 86_400_000;

export const SCOPES = Object.freeze([['kind', '구분 전체(기본 계정)'], ['group', '묶음'], ['target', '대상 한 개']]);

/** 뒤에 말을 이어 붙일 문장 — 끝의 마침표를 뗀다(‘… 못했습니다. — …’ 가 되지 않게). */
export const noDot = (v) => { const s = String(v ?? '').trim(); return s.endsWith('.') ? s.slice(0, -1) : s; };

/**
 * 폼을 가르는 열쇠 — 바뀌면 입력을 버리고 새로 시작한다. k = 열 때마다 바뀌는 수(여는 쪽이 준다). 없던 때에는 다른 법인을 고르고 ‘계정 추가’ 를 다시 눌러도 앞 법인의 폼이 넣던 값과 함께 남았다.
 */
export const formKey = (p = {}) => JSON.stringify([p.k ?? null, p.corp, p.kind, p.scope, p.groupId, p.ref, p.account?.level, p.account?.acct, p.account?.updatedAt]);

/**
 * 이 법인의 자리에 계정을 걸 수 있는가를 정하는 사정(응답 view 에서).
 * gone — 지운 법인의 이름(구분 전체 계정만 남아 있다) · missing — 목록에 아예 없는 법인(폼을 열어 둔 사이 지웠거나, 이 화면이 읽은 뒤에 생겼다) · noCorps — 법인 목록을 읽지 못함 · noAccts — 구분 · 구분 전체 계정의 저장소를 읽지 못하는 까닭.
 */
export function placeOf(view, corp = '') {
  const xs = view?.corps || []; const c = xs.find((x) => x.id === corp); const bad = view?.acctsUnreadable || null;
  return { corp, gone: c?.gone ? c.name || corp : '', missing: !!corp && !c && xs.length > 0 && !view?.corpsUnreadable, noCorps: !!view?.corpsUnreadable, noAccts: bad ? bad.reason || '키볼트 저장소를 읽지 못했습니다.' : '' };
}
/** 폼이 보일 법인 · 구분 — 대상을 읽었으면 서버가 준 그 대상의 것(target.corp · target.kind), 아니면 고른 것. 모르는 구분(지워진 사용자 구분)이면 고른 것 그대로. */
export const seatOf = (f, t, known = () => true) => ({ corp: typeof t?.corp === 'string' ? t.corp : f.corp, kind: t?.kind && known(t.kind) ? t.kind : f.kind });
/** 지금 이 범위에 저장할 수 없는 사정('' = 없음) — 추가와 고치기가 같은 판정이다. 지우기는 막지 않는다(서버가 정한다). */
export function heldWhy(id, { kind = null, gone = '', missing = false, noCorps = false, noAccts = '', edit = false } = {}) {
  if (id === 'kind' && noAccts) return `${noDot(noAccts)} — 읽을 수 있을 때까지 구분 전체 계정은 넣거나 고치지 않습니다.`;
  if (noCorps && (id !== 'target' || kind?.family === 'bm')) return '법인 목록을 읽지 못해 어느 법인의 계정인지 정할 수 없습니다 — 읽을 수 있을 때까지 저장하지 않습니다.';   // 법인에 넣지 않은 것이 아니다. 베어메탈은 서버가 대상 전용도 거절한다(ops.js storesIssue)
  if (gone && id !== 'target') return `‘${gone}’ 은 법인 목록에 없습니다 — 새 계정을 걸거나 고칠 수 없습니다. 남은 계정은 열어서 지울 수 있습니다.`;
  if (missing && id !== 'target') return `이 법인은 지금 법인 목록에 없습니다 — 저장할 수 없습니다. ${edit ? '이 폼을 닫으세요.' : '다른 법인을 고르거나 화면을 다시 읽으세요.'}`;   // 고치는 폼은 법인을 바꿀 수 없다
  return '';
}
/** 이 범위를 고를 수 없는 까닭('' = 고를 수 있음). kind = view.kinds 의 한 줄 · 나머지는 placeOf 의 것. */
export function scopeWhy(id, { kind = null, corp = '', ...place } = {}) {
  if (!kind) return '구분을 먼저 고르세요.';
  if (id === 'kind' && !kind.usable) return kind.notYet || `‘${kind.name}’ 은 아직 구분 전체 계정을 쓰지 않습니다.`;
  if (id !== 'kind' && kind.custom && !kind.usable) return kind.notYet || `‘${kind.name}’ 에는 아직 계정을 넣지 않습니다.`;
  if (id === 'group') {
    if (kind.family === 'network') return '네트워크 장비에는 묶음이 없습니다 — 장비마다 하나씩 겁니다.';
    if (kind.custom) return '묶음 계정은 기본 구분에서 겁니다 — 사용자 구분의 계정은 묶음보다 먼저 쓰입니다.';
  }
  const held = heldWhy(id, { kind, ...place }); if (held) return held;
  if (!corp && id !== 'target') return `법인에 넣지 않은 대상에는 ${id === 'kind' ? '구분 전체 계정' : '묶음 계정'}을 걸 수 없습니다 — 그 대상을 법인에 먼저 넣으세요.`;
  return '';
}
/** 범위 단추. edit 면 지금 범위만 켠다(고치는 계정의 자리는 바꾸지 않는다). */
export const scopeItems = ({ edit = false, scope = '', ...ctx } = {}) => SCOPES.map(([id, text]) => {
  const why = edit ? (id === scope ? '' : '고치는 계정의 범위는 바꾸지 않습니다 — 새로 추가하세요.') : scopeWhy(id, ctx);
  return [id, text, !!why, why];
});
/** 고를 수 있는 첫 범위(없으면 ''). */
export const firstScope = (ctx) => SCOPES.map(([id]) => id).find((id) => !scopeWhy(id, ctx)) || '';

/** 엣지가 수집하는 서버(베어메탈)인가 — 대상 전용 비밀번호는 여기서 넣고 그 엣지의 다음 수집 작업에 실린다. 키는 실어 보내지 않는다. */
export const edgeServer = (t) => (t?.edge && familyOf(t.ref) === 'bm' ? t.edge : '');
/** 이 자리가 받는 인증 방식 — 구분이 좁힌 것은 물려받는 계정에만 적용된다(설계 §11.2). 대상 전용은 그 대상이 받는 것(target.auths) → 바탕 구분의 것. */
export function authsFor({ kind = null, base = null, scope = 'kind', target = null } = {}) {
  const list = scope === 'kind' ? kind?.auths : scope === 'target' && Array.isArray(target?.auths) && target.auths.length ? target.auths : (base || kind)?.auths;
  const noKey = scope === 'target' && !!edgeServer(target);   // 서버 ops.js saveServerOwn 도 거절한다
  return AUTH_ORDER.filter((a) => (list || []).includes(a) && !(noKey && a === 'ssh-key'));
}
export const authItems = (auths, target = null) => AUTH_ORDER.map((a) => [a, AUTH[a], !auths.includes(a), auths.includes(a) ? '' : a === 'ssh-key' && edgeServer(target) ? `엣지 ${target.edge} 가 수집하는 서버입니다 — 키는 그 엣지 포탈에 등록합니다.` : '이 구분이 받지 않는 방식입니다.']);

/** 고를 수 있는 기능 목록 — 베어메탈만(그 밖은 null = 칸 없음). 구분이 좁혔으면 그 안에서(대상 전용에는 적용하지 않는다). */
export function featureList({ kind = null, base = null, scope = 'kind', features = [] } = {}) {
  if (kind?.family !== 'bm') return null;
  const only = scope === 'kind' ? kind.features : scope === 'group' ? base?.features : null;
  return Array.isArray(only) ? features.filter((f) => only.includes(f.id)) : [...features];
}
/** 처음 켜 둘 기능 — 여러 대에 걸리는 계정은 ‘직접 켜야’ 하는 것(서버 명령)을 뺀다. 대상 전용은 그 대상의 계정이므로 모두. */
export const defaultFeatures = (list, scope) => (list || []).filter((f) => scope === 'target' || !f.explicit).map((f) => f.id);
/**
 * 지금 보이고 보내는 폼 — 사람이 **고르지 않은 것**은 값을 들고 있지 않고 지금 화면의 것으로 읽는다: 허용 기능(null — 그 자리가 처음 켜는 것. 한 번이라도 고르면 처음 값과 같아도 고른 것이다: ‘수집 전용’ 을 누른 계정이 나중에 넓어지지 않게) · 받지 않게 된 인증 방식(첫 것) · 없어진 묶음(고르지 않은 것).
 * 처음 값을 폼에 담아 두었더니, 열어 둔 사이 · 다른 탭에 다녀온 사이 넓힌 구분의 새 기능이 꺼진 채 저장되거나 화면과 다르게 켜졌다(재현). list = featureList 의 것(null — 기능을 나누지 않는 구분) · groups = 읽은 묶음(못 읽었으면 배열이 아니다).
 */
export function nowForm(f, { auths = [], list = null, groups = null } = {}) {
  const lost = !f.edit && f.scope === 'group' && !!f.groupId && Array.isArray(groups) && !groups.some((x) => x.groupId === f.groupId);
  return { ...f, auth: auths.includes(f.auth) ? f.auth : auths[0] || '', features: !f.edit && f.features === null && list ? defaultFeatures(list, f.scope) : f.features, ...(lost ? { groupId: '' } : {}) };
}

const dayOf = (ms) => (Number.isFinite(ms) && ms > 0 ? dateOnly(ms) : '');
const LEVEL_SCOPE = { kind: 'kind', base: 'kind', group: 'group', target: 'target' };
const SECRETS = Object.freeze({ password: '', token: '', privateKey: '', passphrase: '', ack: false });
/** 보낸 뒤 비우는 칸. */
export const clearSecrets = (f) => ({ ...f, ...SECRETS });

/**
 * 폼의 처음 값. prefill = kv.form({ corp?, kind?, scope?, groupId?, ref?, name?, account? }) · sel = 화면이 고른 { corp, kind }.
 * account 가 있으면 고치기다 — 이름 · 인증 · 기능 · 메모 · 만료일은 채우고 비밀 칸은 비운다. 법인을 받지 못했으면 지우지 않은 첫 법인이다.
 */
export function initialForm(prefill = {}, view = null, sel = null) {
  const kinds = view?.kinds || []; const a = prefill.account || null; const find = (key) => kinds.find((k) => k.key === key) || null;
  const kind = find(prefill.kind || a?.kind || '') || find(sel?.kind || '') || kinds.find((k) => !k.hidden) || null;
  const corps = view?.corps || []; const corp = prefill.corp ?? a?.corp ?? sel?.corp ?? (corps.find((c) => !c.gone) || corps[0])?.id ?? '';
  const scope = prefill.scope || LEVEL_SCOPE[a?.level] || firstScope({ kind, ...placeOf(view, corp) }) || 'target';
  const base = kind ? find(kind.base) || kind : null; const auths = authsFor({ kind, base, scope });
  return {
    corp, kind: kind?.key || '', scope, groupId: prefill.groupId || a?.groupId || '', ref: prefill.ref || '', name: prefill.name || a?.name || '',
    edit: !!a, id: scope === 'kind' ? a?.acct || '' : '', acct: scope === 'group' ? a?.acct || '' : '', groupOs: scope === 'group' && a ? a.os ?? null : null, updatedAt: a?.updatedAt ?? null, lost: !!a?.bad, was: a && !a.bad && !a.sharedName ? { auth: a.auth || '', username: userOf(a), domain: a.domain || domainOf(a), os: kind?.os || '' } : null,
    expectAddr: a ? prefill.expectAddr ?? null : null, rev: a ? prefill.rev ?? a.rev ?? '' : '',   // 이 칸들을 채운 그 응답의 표지 — 저장 · 지우기가 되돌려 보낸다(seenOf)
    auth: a?.auth && auths.includes(a.auth) ? a.auth : auths[0] || '', username: a ? userOf(a) : '', domain: a ? a.domain || domainOf(a) : '', ...SECRETS,
    keyMode: 'saved', keyRef: a?.keyRef || '', keyName: a?.keyName || '', newKeyName: '',
    // 값을 풀지 못했거나 목록에서 찾지 못한 계정은 무엇을 허용했는지도 모른다 — 빈 채로 두고 사람이 고른다(빼고 보내면 서버가 기본 기능을 켠다: 화면에는 꺼져 보이는데 켜져 저장된다)
    features: a ? (a.featuresUnknown || (scope === 'kind' && a.bad) ? [] : Array.isArray(a.features) ? [...a.features] : scope === 'target' ? defaultFeatures(featureList({ kind, base, scope, features: view?.features || [] }), scope) : null) : null,   // 새로 넣는 폼은 고르기 전까지 null(nowForm)
    expires: dayOf(a?.expires), note: a?.note || '', verify: true, verifyServerId: '', otp: '', wiped: false,
  };
}
/** 사람이 넣는 칸 — 하나라도 차 있던 폼을 비우면 비웠다고 말한다. */
const TYPED = Object.freeze(['username', 'domain', 'password', 'token', 'privateKey', 'passphrase', 'keyRef', 'newKeyName', 'expires', 'note', 'otp']);
/**
 * 칸 하나를 바꾼 다음 값 — 법인 · 구분이 바뀌면 넣던 것을 모두 비우고 새로 시작한다(앞 법인의 비밀번호가 다른 법인의 계정으로 저장되지 않게 · wiped = 비운 것이 있다). 범위가 바뀌면 그에 딸린 것(고른 묶음 · 대상 · 먼저 확인할 대상 · 기능)을 새로 정한다.
 * 비밀번호 · 계정 이름이 바뀌면 ‘그대로 저장’ 의 확인도 새로 받는다.
 * 범위는 **그 구분이 받지 않을 때만** 옮긴다. 법인 · 구분이 목록에서 없어졌거나 못 읽은 것은 지금 저장할 수 없는 까닭이지(formIssue 가 막는다) 사람이 고른 범위를 바꿀 까닭이 아니다 — 한국이 지워진 폼에서 구분을 먼저 고르면 ‘구분 전체’ 가 ‘대상 한 개’ 가 되고 법인을 골라도 돌아오지 않았다(재현).
 */
export function changeForm(f, patch, view = null) {
  const x = { ...f, ...patch }; const has = (...ks) => ks.some((k) => k in patch && patch[k] !== f[k]);
  if (has('password', 'username', 'domain', 'auth')) x.ack = false;
  if (has('corp', 'kind', 'scope', 'groupId', 'ref')) x.verifyServerId = '';
  if (x.wiped && TYPED.some((k) => k in patch)) x.wiped = false;
  if (!has('corp', 'kind', 'scope')) return x;
  const kinds = view?.kinds || []; const kind = kinds.find((k) => k.key === x.kind) || null; const base = kind ? kinds.find((k) => k.key === kind.base) || kind : null; const ctx = { kind, corp: x.corp };
  if (kind && scopeWhy(x.scope, ctx)) { const { noCorps, noAccts } = placeOf(view, x.corp); x.scope = firstScope({ ...ctx, noCorps, noAccts }) || firstScope(ctx) || 'target'; }   // 옮길 곳은 지금 저장할 수 있는 범위 먼저(없으면 받는 범위)
  const auths = authsFor({ kind, base, scope: x.scope }); if (!auths.includes(x.auth)) x.auth = auths[0] || '';
  if (has('corp', 'kind')) return { ...initialForm({ corp: x.corp, kind: x.kind, scope: x.scope }, view), kind: x.kind, auth: x.auth, wiped: f.wiped || TYPED.some((k) => !!String(f[k] ?? '').trim()) };
  x.groupId = ''; x.ref = ''; x.name = '';
  if (x.scope !== f.scope && !x.edit) x.features = null;
  return x;
}
/** 화면이 고른 칸(sel)과 폼의 자리가 다르면 말한다('' = 같다) — 표는 미국을 보이는데 저장은 폴란드에 가는 일이 없게. 대상을 이미 고른 폼은 대상 이름이 자리를 말한다. */
export function elsewhereText(sel, f, { corpName = (c) => c, kindName = (k) => k } = {}) {
  if (!sel || (f.scope === 'target' && f.ref) || (sel.corp === f.corp && (!sel.kind || sel.kind === f.kind))) return '';
  const at = (c, k) => [corpName(c), k ? kindName(k) : ''].filter(Boolean).join(' › ');
  return `지금 고른 칸은 ${at(sel.corp, sel.kind)} 인데, 이 저장은 ${at(f.corp, f.kind)} 에 갑니다.`;
}
/** 저장이 가는 자리 — ‘한국 › 베어메탈 Linux · 묶음 vCenter A’. 저장 단추 위의 줄과 저장한 뒤의 말이 함께 쓴다. */
export const whereText = (scope, { corp = '', kind = '', group = '', target = '' } = {}) => [[corp, kind].filter(Boolean).join(' › '), scope === 'group' ? `묶음 ${group || '(고르지 않음)'}` : scope === 'target' ? `대상 ${target || '(고르지 않음)'}` : ''].filter(Boolean).join(' · ');
/** 줄이 준 계정 이름(‘도메인\계정’ · ‘계정@도메인’ 이면 계정만). 구분 전체 계정은 username 칸이 따로 온다. */
const userOf = (a) => (a.username ? a.username : a.auth === 'domain' ? splitLogin(a.who).user : a.who || '');
const domainOf = (a) => (a.auth === 'domain' ? splitLogin(a.who).domain : '');
/** ‘도메인\계정’ · ‘계정@도메인’ → { user, domain }. 서버 ops.js nameInput 과 같은 정리(시험이 대조). */
export function splitLogin(v) {
  const s = String(v ?? '').slice(0, 256).trim();
  const i = s.indexOf('\\'); if (i > 0 && i < s.length - 1 && !/[\\@]/.test(s.slice(i + 1)) && !s.slice(0, i).includes('@')) return { user: s.slice(i + 1), domain: s.slice(0, i) };
  const j = s.indexOf('@'); if (j > 0 && j < s.length - 1 && !/[\\@]/.test(s.slice(j + 1)) && !s.slice(0, j).includes('\\')) return { user: s.slice(0, j), domain: s.slice(j + 1) };
  return { user: s, domain: '' };
}
/** 도메인 표기를 어떻게 정리해 보내는지 — 정리할 것이 없으면 ''. */
export function domainText({ auth, username, domain }, auths = []) {
  const p = splitLogin(username);
  if (auth !== 'domain') return p.domain && auth === 'password' && auths.includes('domain') ? '도메인이 붙은 이름입니다 — 도메인 계정이면 인증 방식을 ‘도메인 계정’ 으로 고르세요.' : '';
  if (!p.domain) return '';
  if (domain && domain.trim().toLowerCase() !== p.domain.toLowerCase()) return `계정 이름에 적은 도메인(‘${p.domain}’)과 도메인 칸(‘${domain.trim()}’)이 다릅니다 — 한쪽을 지우세요.`;
  return `도메인 ‘${p.domain}’ 의 계정 ‘${p.user}’ 로 정리해 저장합니다.`;
}

/** 앞뒤 공백 — 막지 않고 말한다(제조사 기본값 조합은 저장할 때 서버가 말한다). */
export const spaceText = (pw) => (pw && pw !== pw.trim() ? '비밀번호 앞이나 뒤에 공백이 있습니다.' : '');
/** 저장된 비밀번호를 이어 쓸 수 있는가 — 고치기이고 인증 방식 · 계정 이름 · 도메인이 그대로일 때만(서버도 같은 규칙으로 되묻는다). 이름의 대소문자는 Windows 만 가리지 않는다(서버 ops.js sameUser — 시험이 대조). */
export function keepsSecret(f) {
  if (!f.edit || f.lost || !f.was || f.was.auth !== f.auth) return false;
  const lc = (v) => String(v ?? '').trim().toLowerCase();
  if (f.auth === 'token') return true;
  const p = f.auth === 'domain' ? splitLogin(f.username) : { user: f.username, domain: '' };
  return (f.was.os === 'windows' ? lc(p.user) === lc(f.was.username) : String(p.user ?? '').trim() === String(f.was.username ?? '').trim()) && (f.auth !== 'domain' || lc(p.domain || f.domain) === lc(f.was.domain));
}

/* ── 새 키 ───────────────────────────────────────────────────── */

/** 서버에 보내기 전에 알 수 있는 것 — PuTTY 형식 · 너무 김. '' = 문제 없음. */
export function keyTextIssue(text) {
  const s = String(text ?? '');
  if (s.length > KEY_TEXT_MAX) return `개인 키가 너무 깁니다(${KEY_TEXT_MAX / 1024}KB 초과) — 키 파일 하나만 넣으세요.`;
  if (/^\s{0,20}PuTTY-User-Key-File-\d/.test(s.slice(0, 200))) return 'PuTTY 형식(.ppk)은 읽지 못합니다 — PuTTYgen 에서 그 파일을 열고 메뉴 Conversions › Export OpenSSH key 로 저장한 파일을 넣으세요.';
  return '';
}
/** 형식을 읽어 볼 만큼 들어왔나(붙여 넣는 도중에는 묻지 않는다). */
export const keyLooksWhole = (text) => /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]{40,}-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/.test(String(text ?? '').slice(0, KEY_TEXT_MAX + 1));
/** 읽은 결과 → 칩과 글(시안 — ‘읽음 ed25519 · 지문 SHA256:… · 키 암호 필요’). r = 응답 또는 null(읽지 못한 채 — 까닭 err). */
export function keyReadText(r, err = null) {
  if (err || !r) return { tone: 'muted', chip: '읽어 보지 않음', text: '저장할 때 서버가 형식 · 종류 · 지문을 읽고, 읽지 못하면 저장하지 않습니다.' };
  const k = r.key || r;
  if (r.ok) return { tone: 'ok', chip: '읽음', text: [`${k.algo || k.type || '종류 모름'}${k.algo !== 'ed25519' && Number.isFinite(k.bits) ? ` ${k.bits}비트` : ''}`, k.fingerprint ? `지문 ${shortFp(k.fingerprint)}` : '지문 모름', ...(k.encrypted || k.hasPassphrase ? ['키 암호 필요(넣은 암호로 풀림)'] : ['키 암호 없음'])].join(' · ') };
  if (r.code === 'need-passphrase') return { tone: 'warn', chip: '키 암호 필요', text: '아래 키 암호를 넣으면 종류와 지문을 읽습니다.' };
  if (r.code === 'bad-passphrase') return { tone: 'bad', chip: '키 암호가 맞지 않음', text: r.reason || '넣은 키 암호로 이 키를 풀지 못했습니다.' };
  return { tone: 'bad', chip: '읽지 못함', text: r.reason || '읽을 수 없는 형식입니다.' };
}
/** 저장된 키의 선택지 — 쓰는 중(active)인 것만. 서버별 폴더의 키는 여러 대에 거는 계정에 쓸 수 없다(서버가 거절한다 — 미리 끈다). cur = 고치는 계정의 지금 키. */
export function keyChoices(keys, { scope = 'kind', keyRef = '', keyName = '' } = {}) {
  const out = (keys || []).filter((k) => k?.status === 'active').map((k) => ({
    id: k.id, off: scope !== 'target' && !!k.folderServer,
    text: `${k.name} — ${k.algo || '종류 모름'}${k.hasPassphrase ? ' · 키 암호 있음' : ''}${k.folderServer ? ` · ${k.folderServer} 전용 폴더` : ''}`,
  }));
  out.sort((a, b) => a.text.localeCompare(b.text));
  return keyRef && !out.some((k) => k.id === keyRef) ? [{ id: keyRef, off: false, text: `지금 키 ‘${keyName || '이름 모름'}’ — 쓰는 중인 키 목록에 없음` }, ...out] : out;
}

/** 고치는 계정의 키 — 대상 줄은 키 이름만 준다(열쇠는 없다). 쓰는 중인 키 가운데 이름이 같은 것 하나뿐일 때만 고른다. */
export function keyIdByName(keys, name) {
  const xs = name ? (keys || []).filter((k) => k?.status === 'active' && k.name === name) : [];
  return xs.length === 1 ? xs[0].id : '';
}

/* ── 대상 고르기 ─────────────────────────────────────────────── */

export const familyOf = (ref) => String(ref || '').split(':')[0];
/** 대상 줄에서 고를 목록 — 한 대상에 줄이 둘이면 하나로. @returns {{items:object[], total:number}} */
export function targetChoices(rows, q = '', limit = 30) {
  const w = String(q || '').trim().toLowerCase(); const seen = new Map();
  for (const r of rows || []) { const x = seen.get(r.ref); if (x) { if (r.who) x.who.push(r.who); } else seen.set(r.ref, { ref: r.ref, name: r.name, addr: r.addr, edge: r.edge || '', group: r.group || '', who: r.who ? [r.who] : [] }); }
  const hit = [...seen.values()].filter((x) => !w || [x.name, x.addr, x.group, ...x.who].some((v) => String(v || '').toLowerCase().includes(w)));
  return { items: hit.slice(0, limit), total: hit.length };
}
/** 이 대상의 구분 · 승인(물려받는 계정)을 여기서 정하지 않는 까닭 — 엣지가 수집하는 서버와 엣지가 등록한 관리 보드. 대상 전용 계정을 넣을 수 있는지는 ownWhy 가 따로 본다. VM 과 네트워크 장비는 엣지가 수집해도 계정은 중앙에 있다. */
export const targetWhy = (t) => (edgeServer(t) ? `엣지 ${t.edge} 가 수집하는 서버입니다 — 구분과 승인은 그 엣지 포탈에서 정합니다.` : ownWhy(t));
/** 이 대상의 전용 계정을 여기서 넣고 바꾸고 지울 수 없는 까닭('' = 할 수 있다) — 엣지가 스스로 등록한 관리 보드만이다(이 포탈의 등록부에 없어 넣을 자리가 없다 · 서버 adapters/idrac.js edge-delegated). 엣지가 수집하는 서버는 된다(비밀번호만 — edgeServer). */
export const ownWhy = (t) => (t?.edge && familyOf(t.ref) === 'idrac' ? `엣지 ${t.edge} 가 등록하고 수집하는 장비입니다 — 계정은 그 엣지 포탈에서 정합니다.` : '');
/** 엣지가 수집하는 서버를 골랐을 때의 한 줄('' = 해당 없음). */
export const edgeNote = (t) => (edgeServer(t) ? `엣지 ${t.edge} 가 수집하는 서버입니다 — 여기서는 비밀번호만 넣고, 저장하면 그 엣지의 다음 수집에 실립니다.${t.os === 'windows' ? '' : ' SSH 키는 그 엣지 포탈에 등록합니다.'}` : '');

/** ‘한 대 먼저 확인’ 의 상태 — 여러 대에 걸리면 끌 수 없고, 붙어 볼 수 없는 대상이면 꺼진 채다. 까닭을 함께. */
export function verifyState({ scope, target = null, verify = true } = {}) {
  if (scope === 'target' && edgeServer(target)) return { on: false, locked: true, why: `엣지 ${target.edge} 가 수집하는 서버라 이 포탈이 그 서버에 직접 붙지 않습니다 — 확인하지 않고 저장합니다.` };
  if (scope !== 'target') return { on: true, locked: true, why: '여러 대가 함께 쓰는 계정이라 끌 수 없습니다 — 틀린 값이 한꺼번에 쓰이면 계정이 잠깁니다.' };
  if (target && target.canTest === false) return { on: false, locked: true, why: `${target.testWhy || (target.edge ? `엣지(${target.edge})가 수집하는 대상입니다` : '지금 이 포탈에서 붙을 수 없는 대상입니다')} — 먼저 붙어 볼 수 없어 저장하면 ‘미확인’ 으로 남습니다.` };
  return { on: verify !== false, locked: false, why: verify !== false ? '' : '확인하지 않고 저장합니다 — ‘미확인’ 으로 남고, 틀린 값이면 다음 접속에서 거부됩니다.' };
}

/* ── 저장 전에 보이는 말 ─────────────────────────────────────── */

const n = (v) => v.toLocaleString('ko-KR');
/** 확인 로그인이 비밀번호를 몇 번 보내는가 — 이 문구는 여기 하나뿐이다(계정 잠금을 걱정하는 사람이 읽는다). 서버는 모든 바탕에서 한 번만 보낸다(idrac/redfish.js loginSingle · ome.js login({once}) · fosSsh.js singlePasswordAttempt). */
/** 이 계정의 이름에 자기 비밀번호를 쓰는 서버 — 이 저장이 바꾸지 않는다. */
const splitStay = (k) => `이 서버만의 비밀번호를 쓰는 ${n(k)}대는 그대로입니다.`;
export const LOGIN_NOTE = '확인 로그인은 한 번만 보냅니다 — 거부되면 다시 시도하지 않습니다.';
/**
 * 노란 띠 — ‘이 저장은 대상 N대에 걸립니다’(E14). 모르는 수는 0 이 아니라 ‘모름’.
 * @param {{scope:string, family?:string, effect?:{uses:number|null, splitN?:number, pending?:number, note?:string}|null, loading?:boolean, error?:string, group?:object|null, target?:object|null, verify?:{on:boolean}}} o @returns {{head:string, text:string}}
 */
export function effectText({ scope, family = '', effect = null, loading = false, error = '', group = null, target = null, verify = { on: true } } = {}) {
  const once = LOGIN_NOTE; const tail = `‘한 대 먼저 확인’ 을 켜 두면 고른 한 대에 먼저 붙어 보고, 성공했을 때만 나머지에 쓰이기 시작합니다. 거부되면 바꾸기 전 계정이 그대로 남습니다. ${once}`;
  if (scope === 'target') {
    if (!target) return { head: '대상을 고르면 무엇이 바뀌는지 보입니다.', text: '' };
    return { head: `이 저장은 대상 1대(${target.name})에만 걸립니다.`, text: verify.on ? `저장하기 전에 이 대상에 먼저 붙어 보고, 성공했을 때만 저장합니다. 거부되면 바꾸기 전 계정이 그대로 남습니다. ${once}` : '먼저 붙어 보지 않고 저장합니다.' };
  }
  if (loading) return { head: '몇 대에 걸리는지 세는 중입니다…', text: '' };
  if (error) return { head: '몇 대에 걸리는지 모릅니다.', text: error };
  const wait = effect?.pending ? ` 승인 대기 ${n(effect.pending)}대는 승인한 뒤부터 씁니다.` : '';
  if (effect && Number.isFinite(effect.uses)) {
    const split = effect.splitN || 0; const mine = effect.uses - split; const stay = split ? ` ${splitStay(split)}` : '';   // 일괄 변경이 나눈 서버는 이 저장의 값을 쓰지 않는다 — 함께 세면 ‘N대에 걸린다’ 가 틀린 말이다
    if (mine <= 0) return { head: '지금 이 계정을 바로 쓰게 되는 대상은 없습니다.', text: `먼저 붙어 볼 대상이 없어 저장하면 ‘미확인’ 으로 남습니다.${stay}${wait}` };
    return { head: `이 저장은 대상 ${n(mine)}대에 걸립니다.`, text: `${tail}${stay}${wait}` };
  }
  if (scope === 'group') {
    if (!group) return { head: '묶음을 고르면 몇 대인지 보입니다.', text: '' };
    if (Number.isFinite(group.targets)) return { head: `이 묶음의 대상은 ${n(group.targets)}대입니다.`, text: `그 가운데 더 앞 단계(대상 전용 · 사용자 구분)의 계정이 없는 대상에 걸립니다. ${tail}` };
  }
  return { head: '몇 대에 걸리는지 모릅니다.', text: tail };
}

/** 만료일이 지났나 — 그날까지는 유효하다(서버 ops.js expiresInput 과 같은 셈). */
export const isExpired = (day, now = Date.now()) => { const ms = Date.parse(`${day}T00:00:00Z`); return !!day && Number.isFinite(ms) && ms + DAY <= now; };

/** 아직 보낼 수 없는 까닭 하나('' = 보낼 수 있다). targetErr — 대상을 읽지 못한 까닭 · groups — 묶음 목록을 읽은 결과 { read, err }(새로 넣는 폼은 지금 그 묶음이 있는지 보고 나서 연다) · place = placeOf(view, f.corp) · stale — 연 계정이 그 사이 바뀌었다(다시 열기 전에는 보내지 않는다). */
export function formIssue(f, { kind = null, target = null, targetErr = '', groups = null, existing = '', writeIssue = '', features = null, place = {}, stale = false, now = Date.now() } = {}) {
  if (!kind) return '구분을 고르세요.';
  if (stale) return '그 사이 바뀐 계정입니다 — 지금 값으로 다시 연 뒤 저장하세요.';
  const sw = f.edit ? heldWhy(f.scope, { kind, ...place, edit: true }) : scopeWhy(f.scope, { kind, ...place, corp: f.corp }); if (sw) return sw;
  if (f.scope === 'kind') { if (writeIssue) return writeIssue; if (!f.edit && existing) return '이 법인 · 구분에는 이미 계정이 있습니다 — 그 계정을 고치세요.'; }
  if (f.scope === 'group') { if (!f.groupId) return '묶음을 고르세요.'; if (!f.edit && groups && !groups.read) return groups.err ? '묶음을 읽지 못했습니다 — 지금 그 묶음이 있는지 모릅니다.' : '묶음을 읽는 중입니다.'; if (!f.edit && existing) return '이 묶음에는 이미 계정이 있습니다 — 그 계정을 고치세요.'; }
  if (f.scope === 'target') { if (!f.ref) return '대상을 고르세요.'; if (!target) return targetErr || '대상을 읽는 중입니다.'; const tw = ownWhy(target); if (tw) return tw; }
  if (!f.auth) return '인증 방식을 고르세요.';
  if (f.auth !== 'token' && !f.username.trim()) return '계정 이름을 입력하세요.';
  if (f.auth === 'domain') { const p = splitLogin(f.username); if (!p.domain && !f.domain.trim()) return '도메인을 입력하세요.'; if (p.domain && f.domain.trim() && f.domain.trim().toLowerCase() !== p.domain.toLowerCase()) return '계정 이름에 적은 도메인과 도메인 칸이 다릅니다.'; }
  if (f.auth === 'ssh-key') {
    if (f.keyMode === 'saved' && !f.keyRef) return '저장된 키를 고르세요.';
    if (f.keyMode === 'new') { if (!f.privateKey.trim()) return '개인 키를 넣으세요.'; const ki = keyTextIssue(f.privateKey); if (ki) return ki; if (!f.newKeyName.trim()) return '키 이름을 입력하세요.'; }
  } else if (!(f.auth === 'token' ? f.token : f.password) && !keepsSecret(f)) {
    const what = f.auth === 'token' ? '토큰을' : '비밀번호를';
    if (f.lost) return `저장된 값을 풀지 못한 계정입니다 — ${what} 다시 넣으세요.`;
    return f.edit && f.was ? `계정 이름 · 도메인 · 인증 방식이 바뀌면 ${what} 다시 넣어야 합니다.` : `${what} 넣으세요.`;
  }
  if (features && Array.isArray(f.features) && !f.features.some((x) => features.some((y) => y.id === x))) return '허용 기능을 하나 이상 고르세요.';
  if (isExpired(f.expires, now)) return '만료일이 이미 지났습니다 — 지난 자격은 저장하지 않습니다.';
  return '';
}

/** 대상 저장 · 지우기가 되돌려 보낼 표지(접속처 · 회차). 연 계정이 있으면 화면이 본 그 응답의 것이다 — 방금 다시 읽은 것을 보내면 ‘그 사이 바뀜’ 대조가 듣지 않아, 옛 이름을 보며 새 계정을 덮거나 지웠다. 새로 넣는 폼은 방금 읽은 대상의 것(그것으로 ‘이미 전용 계정이 있습니다’ 를 말한다). */
const seenOf = (f, t) => { const x = f.expectAddr != null ? f : t; return { expectAddr: x?.expectAddr ?? '', ...(x?.rev ? { rev: x.rev } : {}) }; };
/** 폼을 채운 뒤 다시 읽은 대상이 그때와 다른가('' = 같다). 접속 시험 · 확인 로그인이 바꾸는 것(정지 · 마지막 성공)은 표지에 들지 않는다. */
export function turnedText(f, t) {
  if (f.scope !== 'target' || !f.edit || f.expectAddr == null || !t) return '';
  return f.expectAddr !== t.expectAddr || (f.rev && t.rev && f.rev !== t.rev) ? '이 대상의 주소나 계정이 그 사이 바뀌었습니다 — 이 폼은 바뀌기 전의 값으로 열렸습니다.' : '';
}
/**
 * 보낼 요청. 비어 있는 비밀 칸은 싣지 않는다(= 저장된 값 유지) · 만료일 · 메모는 범위와 무관하게(빈 칸 = 지움) · 허용 기능은 베어메탈만.
 * @returns {{method:'POST'|'PUT', path:string, body:object}}
 */
export function buildSave(f, { target = null, features = null } = {}) {
  const cred = { auth: f.auth, expires: f.expires || null, note: f.note.trim() };
  if (f.auth === 'domain') { const p = splitLogin(f.username); cred.username = p.user; cred.domain = (p.domain || f.domain).trim(); } else if (f.auth !== 'token') cred.username = f.username.trim();
  if (f.auth === 'ssh-key') { if (f.keyMode === 'new') cred.newKey = { name: f.newKeyName.trim(), privateKey: f.privateKey, passphrase: f.passphrase }; else cred.keyRef = f.keyRef; }
  else if (f.auth === 'token') { if (f.token) cred.token = f.token.trim(); }
  else if (f.password) { cred.password = f.password; if (f.ack) cred.ackPassword = true; }
  if (features && Array.isArray(f.features)) cred.features = features.filter((x) => f.features.includes(x.id)).map((x) => x.id);
  if (f.scope === 'target') return { method: 'PUT', path: `${PATH}/target`, body: { ref: f.ref, ...seenOf(f, target), ...cred, verify: verifyState({ scope: 'target', target, verify: f.verify }).on, otp: f.otp.trim() } };
  const where = { corp: f.corp, kind: f.kind, ...(f.verifyServerId ? { verifyServerId: f.verifyServerId } : {}), otp: f.otp.trim() };
  if (f.scope === 'group') return { method: 'POST', path: `${PATH}/groups/account`, body: { ...where, groupId: f.groupId, acct: f.acct || '', ...(f.rev ? { rev: f.rev } : {}), ...cred } };   // acct · rev — 화면이 본 그 묶음의 지금 계정('' = 없었음)과 회차. 그 사이 바뀌었으면 서버가 덮지 않는다
  return { method: 'POST', path: `${PATH}/accounts`, body: { ...where, ...(f.id ? { id: f.id } : {}), ...(f.id && f.updatedAt != null ? { updatedAt: f.updatedAt } : {}), ...cred } };
}
/** 지우기 요청의 주소(DELETE 는 본문이 없다 — OTP 는 다른 화면과 같이 주소의 칸으로). */
export function deletePath(f, { target = null, verifyServerId = '', confirmLosing = false, otp = '' } = {}) {
  const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
  if (f.scope === 'target') return `${PATH}/target?${qs({ ref: f.ref, ...seenOf(f, target), otp })}`;
  const more = { verifyServerId, confirmLosing: confirmLosing ? '1' : '', otp };
  if (f.scope === 'group') return `${PATH}/groups/account?${qs({ corp: f.corp, kind: f.kind, groupId: f.groupId, acct: f.acct, rev: f.rev, ...more })}`;
  return `${PATH}/accounts/${encodeURIComponent(f.id)}?${qs({ updatedAt: f.updatedAt, ...more })}`;
}

/**
 * 거절을 어떻게 이어 가나. keep — 비밀 칸을 그대로 둔다(같은 저장을 한 번 더 보내야 끝나는 답일 때만. 그 밖은 비운다). unsure — 서버의 답이 아니다(저장됐는지 모른다).
 * @param {object} e must() · api.js 가 던진 오류 @returns {{step:'pick'|'ack'|'losing'|'otp'|'reload'|'exists'|'fail', text:string, keep:boolean, unsure?:boolean, candidates?:object[], splitOther?:{n:number, names:string[]}|null, warnings?:string[], effect?:object}}
 */
export function rejectStep(e) {
  const b = e?.body || {}; const text = b.reason || e?.message || String(e);
  if (b.code === 'need-verify' && Array.isArray(b.candidates) && b.candidates.length) return { step: 'pick', text, keep: true, candidates: b.candidates, splitOther: b.splitOther || null, effect: b.effect || null };
  if (b.code === 'confirm-password') return { step: 'ack', text, keep: true, warnings: Array.isArray(b.warnings) && b.warnings.length ? b.warnings : [text] };
  if (b.code === 'confirm-losing') return { step: 'losing', text, keep: true, effect: b.effect || null };
  if (b.needOtp) return { step: 'otp', text, keep: true };
  if (b.code === 'verify-failed') return { step: 'fail', text: `${text} 저장된 것은 바뀌지 않았습니다. OTP 는 이미 썼으니 다시 보낼 때는 새 코드를 넣으세요.`, keep: false };
  if (b.code === 'moved') return { step: 'reload', text, keep: false };
  if (b.code === 'exists') return { step: 'exists', text, keep: false };
  return e?.body || e?.status ? { step: 'fail', text, keep: false } : { step: 'fail', text: `${noDot(text)} — 서버의 답을 받지 못했습니다. 반영됐는지는 화면을 다시 읽어 확인하세요.`, keep: false, unsure: true };
}
/** 실패한 저장이 비운 칸 — 이름만 말한다(값은 말하지 않는다). 비밀을 넣지 않은 저장이면 ''. */
export function emptiedText(f) {
  const xs = f.auth === 'ssh-key' ? (f.keyMode === 'new' ? [f.privateKey && '개인 키', f.passphrase && '키 암호'] : []) : f.auth === 'token' ? [f.token && '토큰'] : [f.password && '비밀번호'];
  const ys = xs.filter(Boolean); return ys.length ? `넣은 ${ys.join(' · ')} 칸은 비웠습니다 — 다시 저장하려면 새로 넣으세요.` : '';
}
const DROPS = Object.freeze([['auth', '인증 방식'], ['username', '계정'], ['domain', '도메인'], ['password', '비밀번호'], ['token', '토큰'], ['privateKey', '개인 키'], ['passphrase', '키 암호'], ['newKeyName', '키 이름'], ['keyRef', 'SSH 키'], ['features', '허용 기능'], ['expires', '만료일'], ['note', '메모']]);
/** 적은 글이 아닌 것 — 자리(법인 · 구분 · 범위 · 묶음 · 대상)와 목록에서 고른 것. 다른 탭에 다녀와도 그대로다. 자리를 잃으면 사람이 비밀번호만 다시 적어 **다른 법인에** 저장한다(재현). */
const PICKS = Object.freeze(['corp', 'kind', 'scope', 'groupId', 'ref', 'name', 'auth', 'features', 'keyMode', 'keyRef', 'keyName', 'verify']);
/** 사람이 고친 칸의 이름(값은 말하지 않는다) — first = 이 폼을 채운 처음 값. 고친 것이 없으면 ''. 새로 넣는 폼에서 고른 것은 되살리므로 세지 않는다(범위를 바꿔 저절로 달라진 허용 기능도). */
export function typedNames(f, first) { const v = (x) => (Array.isArray(x) ? `[${[...x].sort().join(' ')}]` : x ?? ''); return DROPS.filter(([k]) => (f.edit || !PICKS.includes(k)) && v(f[k]) !== v(first?.[k])).map(([, name]) => name).join(' · '); }
/** 지금 값으로 다시 열면 사라지는 것. */
export const dropsText = (f, first) => { const xs = typedNames(f, first); return xs ? `다시 열면 이 폼에서 고친 것(${xs})은 지워집니다.` : ''; };
/**
 * 다른 탭에 다녀온 폼은 **떠날 때의 폼에서 적은 글만 비운 것**이다 — 값(비밀번호가 든다)은 화면 밖에 남기지 않고 무엇이 비었는지 칸 이름만 말한다. 고치기 폼은 자리를 바꿀 수 없어 저장된 값으로 다시 연다.
 * 자리를 다시 만들지 않는다: 그 사이 법인 · 구분 · 묶음이 없어졌거나 구분이 넓어진 것은 **열어 둔 폼에서도** 생기는 일이라 한 길(nowForm · placeOf · formIssue)이 말한다. 돌아올 때 따로 짐작해 고쳤더니, 고칠 때마다 다른 자리 · 다른 기능으로 바뀐 폼이 나왔다(재현 셋).
 * sent — 저장을 보낸 채 떠났다(다시 넣을 것이 없다) · still — 돌아와 보인 칸 이름을 아직 읽고 있다(칸을 건드리지 않았다): 한 번 더 다녀와도 그 말을 잃지 않는다.
 */
export const leaving = (key, f, first, sent = false, still = '') => ({ key, names: sent ? '' : typedNames(f, first) || still, picks: f.edit ? null : Object.fromEntries(PICKS.map((k) => [k, f[k]])) });
export function returned(left, key, f0) {
  if (!left || left.key !== key) return { f: f0, names: '', text: '' };
  return { f: f0.edit ? f0 : { ...f0, ...left.picks }, names: left.names, text: left.names ? `다른 탭에 다녀오는 사이 이 폼에 적던 것(${left.names})은 지워졌습니다 — 다시 넣으세요.` : '' };
}
/** 연 계정의 지금 줄 — /scope 의 accounts 에서. 구분 전체는 법인 × 구분에 하나뿐이라 id 가 바뀌어도(지우고 새로 만듦) 그 자리의 것을 준다. 묶음은 같은 묶음에 OS 별로 둘일 수 있어 열쇠가 같은 것이 먼저다. 없으면 null(지워짐). */
export function accountNow(accounts, f) {
  const xs = (accounts || []).filter((a) => (f.scope === 'group' ? a.level === 'group' && a.groupId === f.groupId : a.level !== 'group' && a.level !== 'target' && !!a.acct && (!a.kind || a.kind === f.kind)));
  const mine = xs.filter((a) => a.acct === (f.scope === 'group' ? f.acct : f.id));   // 같은 계정이 OS 단계와 법인 단계에 다 걸려 있을 수 있다 — 연 줄의 단계가 먼저다
  return (f.scope === 'group' && f.groupOs != null && mine.find((a) => (a.os ?? null) === f.groupOs)) || mine[0] || xs[0] || null;
}

/* ── 늦게 온 답 — 저장이 떠 있는 동안 폼을 떠났을 때 ─────────────── */

/** ‘앞서 보낸 저장(svc_mon · 한국 › 베어메탈 Linux)’ — 화면이 이미 다른 것을 보이므로 어느 일의 결과인지부터 말한다. what = { act, who, where } */
export const lateHead = ({ act = '저장', who = '', where = '' } = {}) => { const at = [who, where].filter(Boolean).join(' · '); return `앞서 보낸 ${act}${at ? `(${at})` : ''}`; };
const ASKED = Object.freeze({ pick: '먼저 확인할 한 대를 골라야 합니다', ack: '비밀번호 경고를 확인해야 합니다', losing: '쓸 계정이 없어지는 대상이 있어 한 번 더 확인해야 합니다' });
/** 폼을 떠난 뒤에 온 거절 — 되물은 것은 이어 갈 폼이 없으므로 아직 바뀐 것이 없다고 말한다. */
export function lateText(s, what) {
  const body = ASKED[s.step] || s.step === 'otp' ? `${ASKED[s.step] || noDot(s.text)}. 아직 바뀐 것은 없습니다 — 다시 열어 처음부터 하세요.` : s.text;
  return `${lateHead(what)} — ${body}`;
}
/**
 * 요청 하나를 보내고 답을 어디에 말할지 가른다(저장 · 지우기 · 구분 바꾸기 · 승인이 함께 쓴다).
 * 화면이 그대로면(live) 부른 쪽의 ok · no 가 폼을 움직이고, 떠났으면 폼은 건드리지 않고 위 알림(say)으로만 말한다 — 새로 연 폼을 닫지 않고, 실패가 사라지지 않게.
 * 확인 로그인이 거부되면(verify-failed) 폼은 그대로 두고 화면만 다시 읽는다 — 저장된 것은 그대로여도 서버의 정지 · 거부 기록이 바뀌었다(위의 표는 ‘미확인’ 인데 글은 ‘모두 멈췄습니다’ 라고 했다).
 * away — 떠난 뒤의 성공(다른 탭에 다녀오면 저장이 끝난 폼이 다시 열린다 — 바로 그 폼만 닫는다).
 * @param {()=>Promise<object>} send @param {{live:()=>boolean, what:object, text:(r:object, late:boolean)=>string, tone?:(r:object)=>string, ok:(r:object)=>void, away?:()=>void, no:(s:object, e:object)=>void, say:(t:string, tone:string)=>void, reload:()=>void}} o
 */
export async function settle(send, { live, what, text, tone = () => 'ok', ok, away = () => {}, no, say, reload }) {
  let r;
  try { r = await send(); } catch (e) {
    const s = rejectStep(e); const refused = e?.body?.code === 'verify-failed'; if (live()) { no(s, e); if (refused) reload(); return; }
    say(lateText(s, what), 'bad'); if (refused || s.unsure || s.step === 'reload' || s.step === 'exists' || e?.body?.code === 'partial') reload();
    return;
  }
  if (live()) { say(text(r, false), tone(r)); ok(r); } else { say(`${lateHead(what)} — ${text(r, true)}`, tone(r)); away(); }
  reload();
}

/** 저장한 뒤의 한 줄. where = ‘한국 › 베어메탈 Linux’ 같은 자리 · edge = 그 서버를 수집하는 엣지(이 포탈은 확인하지 못했다) · auth = 보낸 인증 방식. secretKept(서버) — 비밀 칸을 비운 저장이다: 거절이 비운 칸을 모르고 한 번 더 누른 사람에게 새 값이 저장된 것처럼 말하지 않는다. */
export function savedText(r, { who = '', where = '', edge = '', auth = '' } = {}) {
  if (r?.unchanged) return `바뀐 것이 없어 저장된 값을 그대로 두었습니다${r.note ? ` — ${r.note}` : '.'}`;
  const at = [who, where].filter(Boolean).join(' · '); const out = [`저장했습니다${at ? ` — ${at}` : ''}.`]; if (r?.secretKept) out.push(auth === 'token' ? '토큰은 저장된 값 그대로입니다.' : '비밀번호는 저장된 값 그대로입니다.');
  out.push(r?.verified?.ok ? `${r.verified.server || '고른 대상'} 에 먼저 붙어 확인했습니다.` : edge ? `이 포탈은 그 서버에 붙지 않아 확인하지 않았습니다 — 엣지 ${edge} 의 다음 수집에 실립니다.` : r?.unverified ? '먼저 붙어 확인하지 않았습니다(미확인).' : '먼저 붙어 본 대상은 없습니다.');
  const e = r?.effect || {}; const mine = Number.isFinite(e.uses) ? e.uses - (e.splitN || 0) : 0; if (mine > 0) out.push(`대상 ${n(mine)}대에 쓰입니다.`); if (e.splitN) out.push(splitStay(e.splitN)); if (e.pending) out.push(`승인 대기 ${n(e.pending)}대는 승인한 뒤부터 씁니다.`);
  if (e.inheritLost) out.push('물려받던 계정의 승인은 풀렸습니다 — 이 전용 계정을 지우면 다시 승인해야 그 계정으로 접속합니다.');
  const note = r?.note || e.note; if (note) out.push(note);
  return out.join(' ');
}
/** 저장은 됐지만 저장처 일부에 쓰지 못했으면(엣지 사본 · 부분 반영) 초록으로 말하지 않는다. */
export const savedTone = (r) => (r?.failedStores?.length ? 'warn' : 'ok');
/** 대상 전용 계정이 없어지면 무엇으로 붙나(서버 ops.js ownGone) — 지우기 전(before)과 지운 뒤가 같은 판정을 읽는다. '' = 할 말이 없다. */
export function goneText(g, before = false) {
  const at = before ? '지우면 ' : ''; const now = before ? '' : '이제 ';
  if (g?.after === 'inherited') return `${at}이 대상은 ${now}물려받은 계정을 씁니다.`;
  if (g?.after === 'pending') return `${at}물려받을 계정${g.who ? `(${g.who})` : ''}은 아직 승인하지 않아, 승인할 때까지 이 대상에 접속하지 않습니다.`;
  if (g?.after === 'unknown') return `${at}물려받을 계정을 지금 읽지 못해, 이 대상이 ${now}무엇으로 접속하게 될지 모릅니다.`;
  if (g?.after === 'edge') return `${at}이 대상은 ${now}그 서버를 수집하는 엣지가 정한 계정을 씁니다 — 없으면 접속하지 않습니다.`;
  return g?.after === 'none' ? `${at}이 대상에는 쓸 계정이 없어 접속하지 않습니다.` : '';
}
/** 지운 뒤의 한 줄. */
export function deletedText(r, { scope, who = '' } = {}) {
  const out = [`지웠습니다${who ? ` — ${who}` : ''}.`]; const e = r?.effect || {};
  const gone = scope === 'target' ? goneText(e) : ''; if (gone) out.push(gone);
  if (e.moving) out.push(`대상 ${n(e.moving)}대는 다음 단계의 계정으로 옮겨 갔습니다.`); if (e.losing) out.push(`대상 ${n(e.losing)}대는 쓸 계정이 없어 접속하지 않습니다.`); else if (e.losing === null) out.push('쓸 계정이 없어진 대상이 몇 대인지는 알 수 없습니다.');
  if (r?.verified?.ok) out.push(`옮겨 간 계정은 ${r.verified.server} 에서 먼저 확인했습니다.`);
  if (e.note) out.push(e.note);
  return out.join(' ');
}
/** 시안 ② ‘인증 방식을 바꾸면 칸이 바뀝니다’ 표. */
export const AUTH_GUIDE = Object.freeze([
  ['password', '계정 이름 · 비밀번호', '앞뒤 공백 · 제조사 기본값과 같은 조합'],
  ['ssh-key', '계정 이름 · 저장된 키 또는 새 키 · 키 암호', '형식을 읽었는지 · 종류와 길이 · 지문 · 키 암호가 맞는지. PuTTY 형식(.ppk)은 읽지 못한다고 말하고 바꾸는 법을 안내'],
  ['domain', '계정 이름 · 도메인 · 비밀번호', '‘도메인\\계정’ · ‘계정@도메인’ 표기를 하나로 정리 · 여러 대에서 거부되면 계정이 잠길 수 있다는 안내'],
  ['token', '토큰 · 만료일', '만료일이 지났으면 저장 거부 · 만료가 가까우면 목록에 표시'],
].map(([k, input, tell]) => Object.freeze({ key: k, name: authText(k), input, tell })));
