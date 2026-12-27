/**
 * keyvault/credNotice.js — 기능 화면(베어메탈 스토리지 · 서버 정보 · 서버 명령 · 서버 접속)이 서버의 계정 판정을 말로 옮기는 **한 곳**(시안 2판 ② ‘기능 화면에서 달라지는 것’). 순수 함수.
 *   기능 화면에는 계정 입력 칸을 두지 않는다 — 상태 칩 + 이유 + 키볼트로 가는 링크만. 판정은 서버가 준 코드만 읽는다(문구를 뜯어 보지 않는다).
 *   · `access = { code, source, who, name }` — 그 기능으로 **지금** 붙을 수 있는가(서버 bmusage/onboard/refs.js accessOf). code '' = 붙을 수 있다. 문구가 없어 까닭은 여기서 말한다.
 *   · `credCode`(· reason) — **지난** 수집 · 읽기가 계정 때문에 접속하지 않은 까닭. access 가 있으면 지금 상태는 access 가 먼저다.
 *   등록부 칸(비밀번호 있음 · 승인 있음)만 보고 짐작하던 동안, 붙는 서버를 ‘미설정’ 이라 하고 붙지 않는 서버를 ‘접속합니다’ 라고 했다(점검 재현). 짐작은 access 가 없는 옛 응답에서만 한다.
 */
import { kvHref } from './kvText.js';

/* ── 계정이 오는 곳 ───────────────────────────────────────────── */

/** 물려받은 계정인가 — 서버 keyvault/kinds.js isInherited 와 같은 집합(시험이 대조한다). 웹에서는 여기 하나만 쓴다. */
const INHERITED = new Set(['kind', 'os', 'corp', 'base']);
export const isInherited = (source) => INHERITED.has(source);
/** 출처 → 글 · 톤. ‘OS 종류 · 법인’ 은 서버 접속 화면이 쓰는 단계 이름 그대로다. */
const SOURCE = Object.freeze({
  own: { label: '따로 정함', tone: 'warn', what: '따로 정한 계정' }, kind: { label: '사용자 구분에서 물려받음', tone: 'ok', what: '사용자 구분의 계정' }, os: { label: 'OS 종류에서 물려받음', tone: 'ok', what: 'OS 종류에 정한 공통 계정' },
  corp: { label: '법인에서 물려받음', tone: 'ok', what: '법인에 정한 공통 계정' }, base: { label: '구분 전체에서 물려받음', tone: 'ok', what: '구분 전체 계정' },
});
/** @returns {{label:string, tone:string}|null} null = 없음(none · 빈 값) · 모르는 출처는 ‘없음’ 이 아니라 ‘모름’ */
export function sourceLabel(source) {
  if (!source || source === 'none') return null;
  return Object.hasOwn(SOURCE, source) ? { label: SOURCE[source].label, tone: SOURCE[source].tone } : { label: '모름', tone: 'muted' };
}
/** 칩 아래 작은 글 — 붙을 수 있으면 로그인 이름, 막혔으면 어느 계정인지만(막힌 판정의 who 는 그 계정의 이름이 아닐 수 있다). */
export function accountText(access) {
  if (!access) return '';
  return access.code ? (access.name ? `계정 ${access.name}` : '') : access.who ? `계정 ${access.who}` : '';
}
/** 그 계정을 고치는 화면 — 구분 전체 · 사용자 구분의 계정은 키볼트에, 공통 계정(OS 종류 · 법인 · 직접 고른 것)은 서버 접속에 있다. 모르면 ''. */
const placeOf = (source) => (source === 'kind' || source === 'base' ? '설정 › 보안 › 키볼트에서 ' : ['os', 'corp', 'own'].includes(source) ? '설정 › 보안 › 서버 접속에서 ' : '');

/* ── 까닭의 코드 → 칩 · 이유 · 링크 ─────────────────────────────── */

const SEE = '키볼트에서 보기';
const GROUP = Object.freeze({
  none: { chip: '계정 없음', tone: 'muted', link: '키볼트에서 넣기' },        // 쓸 계정이 없다 — 넣으면 된다
  pending: { chip: '승인 대기', tone: 'warn', link: '키볼트에서 승인' },      // 걸린 계정은 있다 — 또 넣을 일이 아니다
  feature: { chip: '이 기능 밖', tone: 'muted', link: SEE },                  // 사람이 이 기능에는 쓰지 않기로 했다
  stopped: { chip: '정지', tone: 'bad', link: SEE },                          // 로그인이 거부돼(또는 사람이) 멈춤
  wait: { chip: '이번엔 쉼', tone: 'warn', link: SEE },                       // 이번에만 보내지 않았다 — 사람이 고칠 것이 아니다
  broken: { chip: '접속 안 함', tone: 'bad', link: SEE },                     // 그 밖 — 계정 · 키 · 저장소를 쓸 수 없다
});
const PENDING = '이 서버에 걸린 계정을 아직 승인하지 않았습니다(승인한 뒤 주소 · OS · 법인 · 구분이 바뀐 것일 수도 있습니다).';
/** 서버 AUTH_ERROR 의 코드 전부 + 결과에만 나오는 셋(server-auth-stopped · auth-rejected · cred) — 빠진 코드가 있으면 시험이 실패한다. [묶음, 이유(서버가 문구를 주지 않았을 때)] */
const CODE = Object.freeze({
  'not-configured': ['none', '이 서버에 쓸 계정이 키볼트에 없습니다.'],
  'no-account': ['none', '물려받기는 승인했지만 이 서버에 걸린 계정이 없습니다.'],
  'inherit-pending': ['pending', PENDING], 'kind-unapproved': ['pending', PENDING],
  'own-feature': ['feature', '이 서버의 전용 계정은 이 기능에 쓰지 않도록 정했고, 이 기능이 물려받을 계정이 없습니다.'],
  'account-feature': ['feature', (at) => `이 서버에 걸린 계정이 이 기능에 쓰이도록 켜져 있지 않습니다 — ${at}그 계정의 ‘쓸 수 있는 기능’ 을 확인하세요.`],
  'key-feature': ['feature', '이 SSH 키가 이 기능에 쓰이도록 켜져 있지 않습니다 — 설정 › 보안 › 서버 접속에서 키의 ‘쓸 수 있는 기능’ 을 확인하세요.'],
  'kind-feature': ['feature', '이 구분의 계정은 이 기능에 쓰지 않도록 정했습니다 — 설정 › 보안 › 키볼트의 구분 관리에서 ‘쓸 수 있는 기능’ 을 확인하세요.'],
  'account-stopped': ['stopped', (at) => `로그인 거부(또는 로그인 판정이 시한 안에 오지 않음이 연달음)로 이 계정을 멈췄습니다 — 이 계정을 쓰는 서버 전부에 보내지 않습니다. ${at}사유를 보고 비밀번호를 고치세요.`],
  'account-refused-here': ['stopped', (at) => `이 서버가 이 계정의 로그인을 거부해 이 서버에만 보내지 않습니다 — 서버의 비밀번호가 이 계정과 다르면 서버에 따로 넣고, 서버 쪽을 고쳤다면 ${at}이 서버로 다시 확인하세요.`],
  'server-auth-stopped': ['stopped', '로그인 거부로 멈춰 있습니다.'], 'auth-rejected': ['stopped', '로그인이 거부됐습니다.'],
  'corp-stopped': ['stopped', '이 법인의 SSH 키 사용을 중지했습니다 — 설정 › 보안 › 서버 접속에서 재개합니다.'],
  'account-corp-stopped': ['stopped', '이 법인의 계정 · 키 사용을 중지했습니다 — 설정 › 보안 › 서버 접속에서 재개합니다.'],
  'account-probe-unreached': ['wait', '같은 계정을 쓰는 서버가 연달아 접속되지 않아 이번에는 보내지 않았습니다.'],
  'account-login-unknown': ['wait', '이 서버의 로그인 판정이 오지 않아 잠시 쉽니다(계정 잠금 방지).'],
  'account-moved': ['wait', '이 서버의 접속 계정이 그 사이 바뀌어 이번에는 접속하지 않았습니다 — 다음 수집부터 지금 계정으로 붙습니다.'],
  'same-cred-unreached': ['wait', '같은 계정의 다른 서버 결과를 보고 이번에는 접속하지 않았습니다.'], 'same-cred-rejected': ['wait', '같은 계정의 다른 서버가 거부돼 이번에는 접속하지 않았습니다.'],
  'vault-unreadable': ['broken', '키볼트 저장소를 읽지 못해 이 서버의 비밀번호를 모릅니다.'], 'vault-value-lost': ['broken', '이 서버의 저장된 비밀번호를 풀지 못했습니다(암호화 키가 바뀌었을 수 있습니다).'],
  'kv-unreadable': ['broken', '키볼트 저장소를 읽지 못해 이 서버가 물려받는 계정을 모릅니다.'], 'kv-account-lost': ['broken', '이 서버가 물려받는 구분 전체 계정을 풀지 못했습니다(암호화 키가 바뀌었을 수 있습니다).'],
  'dc-unreadable': ['broken', '법인 목록을 읽지 못해 이 서버에 걸린 계정을 정하지 못했습니다.'], 'store-unreadable': ['broken', 'SSH 키 저장소를 읽지 못해 키 · 공통 계정을 모릅니다.'],
  'state-unreadable': ['broken', '서버 접속 상태 파일을 읽지 못해 정지 기록을 모릅니다.'], 'account-state-unreadable': ['broken', '서버 접속 상태 파일을 읽지 못해 계정 지정 · 정지 기록을 모릅니다.'],
  'kind-missing': ['broken', '이 서버에 정한 구분이 키볼트에 없습니다 — 구분을 다시 고르세요.'], 'kind-off': ['broken', '사용자 구분의 계정을 쓰는 서버인데 키볼트가 꺼져 있습니다(자격증명 저장 방식이 평문).'],
  'kind-mismatch': ['broken', '이 서버의 구분이 서버의 OS 종류와 맞지 않습니다 — 구분을 다시 고르세요.'], 'kind-auth': ['broken', '이 구분이 받지 않는 인증 방식의 계정입니다.'],
  'account-missing': ['broken', '이 서버가 가리키는 공통 계정이 없습니다(삭제됨).'], 'account-kind': ['broken', '이 서버가 가리키는 계정이 OS 계정이 아닙니다.'],
  'account-tampered': ['broken', '이 계정이 포탈 밖에서 바뀌어 쓰지 않습니다 — 설정 › 보안 › 서버 접속의 키 보안을 확인하세요.'], 'account-os': ['broken', '계정의 OS 가 서버의 OS 와 다릅니다.'],
  'account-other-corp': ['broken', '다른 법인의 공통 계정이라 물려받지 않습니다.'], 'account-no-secret': ['broken', '이 서버에 걸린 계정에 비밀번호 · 키가 없습니다.'],
  'account-secret-lost': ['broken', '이 서버에 걸린 공통 계정의 비밀번호를 풀지 못했습니다(암호화 키가 바뀌었을 수 있습니다).'], 'split-missing': ['broken', '이 서버만의 비밀번호가 없거나 읽지 못했습니다(서버의 주소 · 포트가 바뀌면 지웁니다) — 공통 계정의 비밀번호로 넘어가지 않습니다. 설정 › 보안 › 서버 접속에서 공통 비밀번호로 되돌리거나 키볼트에서 이 서버의 비밀번호를 다시 넣으세요.'], 'winrm-needs-password': ['broken', 'WinRM 은 비밀번호로만 붙는데 이 계정에 비밀번호가 없습니다.'],
  'key-missing': ['broken', '이 서버가 가리키는 SSH 키가 없습니다(삭제됨).'], 'key-unreadable': ['broken', 'SSH 키를 열지 못했습니다(암호화 키가 바뀌었을 수 있습니다).'], 'key-retired': ['broken', '퇴역한 SSH 키를 가리킵니다 — 새 키를 고르세요.'],
  'key-parse': ['broken', 'SSH 키를 풀지 못했습니다(키 암호가 다르거나 형식이 맞지 않습니다).'], 'key-tampered': ['broken', 'SSH 키의 지문이 등록 때와 달라 쓰지 않습니다 — 설정 › 보안 › 서버 접속의 키 보안을 확인하세요.'],
  'key-folder': ['broken', 'SSH 키가 다른 법인 · 다른 서버의 폴더에 있어 이 서버에는 쓰지 않습니다.'], 'edge-no-key': ['broken', '이 서버의 스토리지 사용량은 엣지가 수집합니다 — SSH 키와 공통 계정은 엣지로 보내지 않으니, 비밀번호로 접속하게 하거나 그 엣지 포탈에 이 서버를 등록하세요.'],
  cred: ['broken', '이 서버의 계정을 쓸 수 없어 접속하지 않습니다.'],
});
/** 까닭이 어느 묶음인가 — none · pending · feature · stopped · wait · broken. '' = 까닭 없음 · 모르는 코드는 broken. */
export const credGroup = (code) => (!code ? '' : Object.hasOwn(CODE, code) ? CODE[code][0] : 'broken');

/**
 * @param {{code?:string, reason?:string, stopped?:boolean, source?:string}} x code = 서버가 준 계정 판정 코드(access.code · credCode · authErrorCode) · reason = 서버가 준 까닭(있으면) ·
 *   stopped = 이 서버의 인증 정지(코드가 있으면 코드가 먼저 — 정지는 앞 주기의 것일 수 있다) · source = 그 계정이 오는 곳(어느 화면에서 고치는지를 말한다)
 * @returns {null | {chip:string, tone:'muted'|'warn'|'bad', why:string, link:string}} null = 계정 문제가 아니다
 */
export function credNotice({ code = '', reason = '', stopped = false, source = '' } = {}) {
  const said = String(reason || '').trim();
  if (!code && !stopped) return null;
  const c = code || 'server-auth-stopped'; const g = credGroup(c); const own = Object.hasOwn(CODE, c) ? CODE[c][1] : CODE.cred[1]; const at = placeOf(source);
  // 할 일이 갈리는 까닭은 우리 말로 짧게(서버 문구는 두 화면을 함께 가리킨다). 어느 화면인지 모르면 서버 문구가 낫다. 그 밖은 서버가 준 까닭이 먼저다.
  const mine = typeof own === 'function' ? !!at : ['none', 'pending', 'feature'].includes(g);
  return { ...GROUP[g], why: (!mine && said) || (typeof own === 'function' ? own(at) : own) };
}

/** 지금 붙을 수 없는 까닭(access) → 칩 · 이유 · 링크. null = 붙을 수 있거나 판정이 없다. reason = 같은 코드로 끝난 지난 결과의 서버 문구(있으면). */
export const accessNotice = (access, reason = '') => (access?.code ? credNotice({ code: access.code, source: access.source, reason }) : null);

/* ── 지난 결과 ─────────────────────────────────────────────── */

/** access 는 키를 풀지도 로그인하지도 않고 정한다 — 이 까닭들은 access 가 ‘붙을 수 있음’ 이어도 아직 살아 있을 수 있다. */
const UNSEEN = new Set(['key-parse', 'key-tampered', 'winrm-needs-password']);
const stillTrue = (code) => UNSEEN.has(code) || ['wait', 'stopped'].includes(credGroup(code)) && !['account-stopped', 'corp-stopped', 'account-corp-stopped'].includes(code);

/**
 * 서버 정보 · 서버 명령의 결과 한 줄({ok, code, credCode, reason}) → 계정 문제만. 접속 · 호스트키 · 시한 실패는 null(키볼트로 보낼 일이 아니다).
 * access 를 주면(지금 판정) 이미 풀린 까닭은 지난 일이라고 말하고 링크를 달지 않는다 — 계정을 넣은 뒤에도 ‘계정 없음 — 키볼트에서 넣기’ 가 남아 또 넣게 했다.
 */
export function credOfRead(r, access = null) {
  if (!r || r.ok || r.ran) return null;
  const code = r.code === 'cred' || r.code === 'not-configured' ? r.credCode || r.code : ['auth-rejected', 'same-cred-rejected'].includes(r.code) ? r.code : '';
  const n = credNotice({ code, reason: r.reason, source: access?.code === code ? access.source : r.auth?.source });
  if (!n || !access || access.code || stillTrue(code)) return n;
  return { ...n, tone: 'muted', why: `그때는 접속하지 않았습니다(${n.why.replace(/\.$/, '')}). 지금은 계정이 정해져 있습니다 — 다시 읽으세요.`, link: '' };
}

/* ── 베어메탈 스토리지(표 · 서버 창) ──────────────────────────────── */

/** 등록부 항목만 보고 아는 ‘계정 없음’. 서버 판정(access)이 있으면 그것만 — 없으면 물려받기 승인이 있는 서버는 판정을 기다린다. */
export function hasNoCred(cfg) {
  if (!cfg) return false;
  if (cfg.access) return credGroup(cfg.access.code) === 'none';
  return !cfg.hasPassword && !cfg.keyRef && !cfg.credRef && !cfg.inherit;
}

/** 표 한 줄 · 서버 창이 함께 쓰는 ‘지금 상태’ — row = 수집 현황 줄({credCode, error, authStopped, at}) · cfg = 등록부 항목({access …}). null = 계정 문제가 아니다. */
export function rowCred(row, cfg) {
  const r = row || {}; const a = cfg?.access; const later = () => ({ chip: '수집 대기', tone: 'muted', why: `지난 수집은 계정 때문에 접속하지 않았습니다. 지금은 계정이 정해져 있${cfg.enabled === false ? '지만 수집이 꺼져 있습니다' : '어 다음 수집에서 붙어 봅니다'}.`, link: '' });
  if (!a && cfg && credGroup(r.credCode) === 'none' && !hasNoCred(cfg)) return later();   // 판정이 없는 응답(옛 서버)이라도 등록부에 계정이 있으면 ‘계정이 없습니다’ 가 아니다
  if (!a) return credNotice({ code: r.credCode || (!r.at && !r.error && hasNoCred(cfg) ? 'not-configured' : ''), reason: r.error, stopped: !!r.authStopped });
  if (a.code) return accessNotice(a, r.credCode === a.code ? r.error : '');
  if (r.credCode && !stillTrue(r.credCode)) return later();
  return credNotice({ code: r.credCode, reason: r.error, stopped: !!r.authStopped, source: a.source });
}

/** 무엇으로 붙는가 — ‘대상 전용 비밀번호로(계정 mon)’ · by=false 면 ‘대상 전용 비밀번호(계정 mon)’. 이름을 모르면 붙이지 않는다. */
function whatOf(cfg, by = true) {
  const a = cfg.access; const inh = a ? isInherited(a.source) : !cfg.credRef && !cfg.keyRef && !cfg.hasPassword; const own = !inh && !cfg.credRef;
  const what = inh ? (a ? SOURCE[a.source].what : '물려받은 계정') : cfg.credRef ? '고른 공통 계정' : cfg.keyRef && cfg.osAuth !== 'password' ? '대상 전용 SSH 키' : '대상 전용 비밀번호';
  if (a?.split && !a.code) return `이 서버만의 비밀번호${by ? '로' : ''}(${what} · 계정 ${a.who})`;   // 공통 계정의 이름 + 비밀번호만 서버마다 다름(일괄 비밀번호 변경)
  const who = a?.who || (own ? String(cfg.username || '').trim() || 'root' : '');
  return `${what}${by ? (what.endsWith('계정') ? '으로' : '로') : ''}${who ? `(계정 ${who})` : ''}`;
}

/**
 * 서버 추가 · 수정 창의 ‘접속 계정’ 줄 — 표와 같은 상태를 말한다(rowCred). cfg = 등록부 항목(새 서버면 없음) · row = 수집 현황 줄(있으면).
 *   ‘접속합니다’ 는 서버가 붙을 수 있다고 판정했을 때만(access.code === '') — 판정이 없으면 ‘정해져 있음’ 까지만 말한다.
 */
export function credSummary(cfg, row = null) {
  if (!cfg?.id) return { chip: '계정 없음', tone: 'muted', why: '계정은 키볼트에서 넣습니다 — 먼저 서버를 저장하면 그 서버의 ‘키볼트에서 넣기’ 가 나옵니다.', link: '' };
  const n = rowCred(row, cfg);
  if (n?.link) return n;
  if (!cfg.access) return hasNoCred(cfg) ? credNotice({ code: 'not-configured' }) : { chip: '정해져 있음', tone: 'muted', why: `${whatOf(cfg, false)} — 바꾸는 것은 키볼트에서 합니다.`, link: SEE };
  return { chip: '있음', tone: 'ok', why: `${cfg.agent ? `엣지 ${cfg.agent} 에서 ` : ''}${whatOf(cfg)} 접속합니다 — 바꾸는 것은 키볼트에서 합니다.`, link: SEE };
}

/** 방금 저장한 서버에 할 일이 남았다는 띠 — next = { name, dropped } · access = 다시 읽은 등록부의 판정(아직 없으면 ‘계정 없음’ 으로 말한다). */
export function savedNotice(next, access = null) {
  const wait = credGroup(access?.code) === 'pending'; const did = next?.dropped ? '주소 · 포트가 바뀌어 정해 둔 계정을 지웠습니다' : '아직 접속 계정이 없습니다';
  return { ...(wait ? GROUP.pending : GROUP.none), tone: 'warn', why: `‘${next?.name || ''}’ 서버를 저장했습니다 — ${wait ? `${next?.dropped ? `${did}. ` : ''}이 서버에 걸린 계정이 있습니다. 승인해야 수집합니다.` : `${did}. 계정을 넣어야 수집합니다.`}` };
}

/**
 * 서버 수정 창 — **저장하기 전에** 알린다: 주소 · 포트가 바뀌면 이 서버에 정해 둔 계정을 지운다(다른 곳으로 보내지 않게 — 서버 util/secretCarry · bindRule · settleInherit). '' = 지울 것이 없다.
 *   지울 것이 있는가는 등록부 칸으로 본다 — 지금 붙을 수 있는가(access)와 다르다: 정지된 비밀번호 · 이 기능 밖 계정도 주소를 바꾸면 지워진다.
 * @param {object|undefined} saved 등록부 항목 @param {{host?:string, port?:any}} form
 */
export function moveDropsText(saved, form) {
  if (!saved?.id || !(saved.hasPassword || saved.keyRef || saved.credRef || saved.inherit)) return '';
  const at = (x) => `${String(x?.host || '').trim().toLowerCase()}|${Number(x?.port) || 22}`;
  if (at(saved) === at(form)) return '';
  return '주소 · 포트를 바꾸면 이 서버에 정해 둔 계정(비밀번호 · 키 · 고른 계정 · 물려받기 승인)을 지웁니다(다른 곳으로 보내지 않게). 저장한 뒤 키볼트에서 다시 정해야 수집이 이어집니다.';
}

/** 베어메탈 서버의 대상 주소. */
export const bmHref = (id) => kvHref(id ? `bm:${id}` : '');
