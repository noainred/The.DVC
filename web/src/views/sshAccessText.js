/**
 * sshAccessText.js — 설정 › 보안 › 서버 접속(SSH · Windows) 화면의 문구 · 표시 도우미(순수 — React · api.js 를 import 하지 않는다: vitest node 환경).
 * 판정(이 서버에 이 키를 쓸 수 있는가 · 키 점검 등급)은 서버가 한다 — 여기는 서버가 준 값을 글자로 바꾸고 목록을 묶기만 한다.
 */
import { credGroup } from './keyvault/credNotice.js';
import { onSide, serverBlock, serverSourceText, serverSplitText, serverRefused } from './serverAccessText.js';

/** 키 점검 등급 → 글자 · 톤. 'unknown' 은 회색(정상도 장애도 아님). */
export const LEVEL_TEXT = Object.freeze({ bad: '위험', warn: '확인', ok: '정상', unknown: '모름' });
export const LEVEL_TONE = Object.freeze({ bad: 'bad', warn: 'warn', ok: 'ok', unknown: 'muted' });
export const LEVEL_ORDER = Object.freeze(['bad', 'warn', 'unknown', 'ok']);

/** 서버의 인증 방식(서버 keyMode). */
export const KEY_MODE_TEXT = Object.freeze({
  pinned: '이름 고정',
  'corp-default': '법인 기본 키',
  password: '비밀번호',
  none: '인증 수단 없음',
});

/** 서버가 주는 issue code → 짧은 글자(화면의 ‘고를 수 없음’ 사유). 긴 문구는 서버 응답 reason 을 그대로 싣는다. */
export const ISSUE_TEXT = Object.freeze({
  'key-folder': '다른 법인 · 다른 서버의 폴더',
  'key-feature': '이 기능에 허용되지 않음',
  'key-retired': '퇴역한 키',
  'key-tampered': '키가 포탈 밖에서 바뀜(바꿔치기 의심)',
  'account-tampered': '공통 계정이 포탈 밖에서 바뀜',
  'corp-stopped': '법인 키 사용 중지 중',
  'state-unreadable': '상태 파일을 읽지 못함',
});

/** 받는 곳 파일 code → 글자. 'ready' 만 승인할 수 있다(passphrase 가 필요한 키는 입력하면 된다). */
export const INBOX_CODE_TEXT = Object.freeze({
  ready: '승인 대기',
  'need-passphrase': 'passphrase 필요',
  symlink: '심볼릭 링크 — 읽지 않음',
  'not-file': '일반 파일 아님',
  'too-large': '너무 큼',
  'too-long': '너무 긺',
  unreadable: '읽지 못함',
  'public-only': '공개키 파일 — 개인키 아님',
  'weak-dsa': 'DSA — 받지 않음',
  'weak-rsa': 'RSA 2048 비트 미만 — 받지 않음',
  'unsupported-format': '읽을 수 없는 형식',
  'unsupported-type': '지원하지 않는 종류',
  'multi-key': '키가 여러 개',
  empty: '빈 파일',
});

export const EVENT_TEXT = Object.freeze({
  'corp-stop': '법인 키 사용 중지',
  'corp-resume': '법인 키 사용 재개',
  'inbox-new': '받는 곳에 새 키 파일',
  'inbox-approved': '받은 키 승인',
  'inbox-discarded': '받은 키 파일 삭제',
  'key-tampered': '키 바꿔치기 의심',
  'key-changed-outside': '키가 포탈 밖에서 바뀜',
  'key-added-outside': '키가 포탈 밖에서 들어옴',
  'account-changed-outside': '공통 계정이 포탈 밖에서 바뀜',
  'state-reloaded': '상태 파일 다시 읽음',
  'keystore-reloaded': '키 저장소 다시 읽음(포탈 밖 변경 받아들임)',
  // v3.24 서버 접속 — 계층 지정 · 계정 단위 정지
  'assign-set': '계층 지정 바꿈',
  'assign-clear': '계층 지정 지움',
  'account-stopped': '공통 계정 정지(로그인 거부 · 판정 시한)',
  'account-resumed': '공통 계정 정지 풀림',
  'account-refused': '공통 계정 거부(계정은 멈추지 않음)',
  'account-refused-cleared': '공통 계정 거부 기록 지움',
});

/** 사용 기록 결과 code → 글자. */
/** 접속하지 않은 까닭(서버 refs.AUTH_ERROR 의 코드 · loginOnce 의 notSent) — 지금은 기록하지 않지만 앞 판이 적은 줄이 남아 있다. 로그인 실패가 아니다(빠진 코드가 있으면 시험이 실패한다). */
const NOT_SENT = Object.freeze({
  'account-stopped': '계정 정지', 'account-refused-here': '이 서버가 거부해 멈춤', 'account-probe-unreached': '이번에는 쉼', 'account-login-unknown': '이번에는 쉼', 'same-cred-rejected': '이번에는 쉼', 'same-cred-unreached': '이번에는 쉼', 'account-moved': '계정이 바뀜',
  'account-corp-stopped': '법인 사용 중지', 'account-state-unreadable': '상태 파일 모름', 'store-unreadable': '키 저장소 모름', 'vault-unreadable': '키볼트 모름', 'kv-unreadable': '키볼트 모름', 'dc-unreadable': '법인 목록 모름',
  'key-missing': '키 없음', 'key-unreadable': '키를 풀지 못함', 'key-parse': '키를 풀지 못함', 'key-retired': '퇴역 키', 'key-tampered': '키가 포탈 밖에서 바뀜', 'key-folder': '키 폴더 밖', 'key-feature': '키의 기능 밖', 'edge-no-key': '엣지가 수집',
  'account-missing': '계정 없음', 'account-kind': 'OS 계정 아님', 'account-tampered': '계정이 포탈 밖에서 바뀜', 'account-feature': '계정의 기능 밖', 'account-os': 'OS 다름', 'account-other-corp': '다른 법인 계정', 'account-no-secret': '비밀번호 · 키 없음', 'account-secret-lost': '비밀번호를 풀지 못함', 'kv-account-lost': '계정을 풀지 못함',
  'winrm-needs-password': 'WinRM 은 비밀번호만', 'split-missing': '이 서버만의 비밀번호 없음', 'vault-value-lost': '비밀번호를 풀지 못함', 'not-configured': '계정 없음', 'no-account': '계정 없음', 'inherit-pending': '승인 대기', 'kind-unapproved': '승인 대기', 'own-feature': '전용 계정의 기능 밖',
  'kind-missing': '구분 없음', 'kind-off': '키볼트 꺼짐', 'kind-mismatch': '구분과 OS 다름', 'kind-feature': '구분의 기능 밖', 'kind-auth': '구분의 인증 방식 밖',
});
/** 기록의 결과 코드가 ‘접속하지 않음’ 인가 — 로그인 실패(붉은색)로 칠하지 않는다. */
export const isNotSent = (code) => Object.hasOwn(NOT_SENT, code) || ['corp-stopped', 'state-unreadable', 'no-secret', 'auth-unresolved', 'auth-stopped'].includes(code);
export const USE_CODE_TEXT = Object.freeze({
  ...Object.fromEntries(Object.entries(NOT_SENT).map(([k, w]) => [k, `보내지 않음(${w})`])),
  ok: '성공', 'auth-rejected': '로그인 실패', 'auth-stopped': '인증 정지 중', fail: '실패', hostkey: '호스트키 미신뢰', tls: '인증서 미신뢰', connect: '접속 실패', timeout: '시한 넘음',
  'auth-unresolved': '자격 해석 실패', 'no-secret': '인증 수단 없음', gone: '서버 지워짐', 'corp-stopped': '법인 사용 중지 중', 'state-unreadable': '상태 파일 모름',
  'no-password-login': '비밀번호 로그인을 받지 않음',   // 키만 받는 서버 — 비밀번호를 보내지 않았다
  'pw-unasked': '확인 안 됨(묻지 않고 받아 줌)',   // 19회차 PN-L5: 서버가 비밀번호(키)를 묻지 않고 로그인을 받아 줬다 — 통함도 실패도 아니다
});
/**
 * 19회차 PN-L5: 서버가 비밀번호(키)를 **묻지 않고** 로그인을 받아 준 결과의 한 줄(서버 `pwUnproven` 칸 — sshaccess/loginMark.js). 읽은 값은 사실이지만
 *   저장한 비밀번호(키)가 맞다는 확인이 아니어서 인증 정지 · 계정 판정은 풀리지 않는다 — '읽기는 성공인데 정지가 그대로' 인 까닭. 숫자 · 백틱 없음.
 */
export const PW_UNPROVEN_NOTE = '서버가 비밀번호(키)를 묻지 않고 로그인을 받아 줬습니다 — 읽은 값은 그대로 보이지만 저장한 비밀번호(키)가 맞다는 확인이 아니어서 이 서버의 인증 정지와 계정 판정은 풀리지 않습니다. 빈 비밀번호 허용이나 질문 없는 PAM 이면 sshd 와 PAM 설정을 확인하세요.';
export const PW_UNPROVEN_CHIP = '비밀번호 확인 안 됨';
/**
 * 정지 목록의 꼬리 한 문장 — 정지된 대상 가운데 마지막 수집이 묻지 않고 받아 준 로그인이었던 것(`pwUnproven`). '성공하면 정지가 풀립니다' 가 그 대상에는 맞지 않는 까닭을 말한다.
 *   베어메탈 사용률(정지 목록 authStops) · 베어메탈 스토리지(서버 행)가 같은 글을 쓴다. 없으면 ''. 이름은 앞 넷(**강조** 만 · 백틱 없음).
 */
export function pwUnprovenStopTail(list = []) {
  const u = (Array.isArray(list) ? list : []).filter((x) => x?.pwUnproven === true);
  if (!u.length) return '';
  const names = u.slice(0, 4).map((x) => String(x?.name ?? x?.key ?? '').trim()).filter(Boolean);
  return ` 그중 ${u.length}대(${names.join(' · ')}${u.length > names.length ? ` 외 ${u.length - names.length}대` : ''})는 마지막 수집에서 서버가 **비밀번호를 묻지 않고 로그인을 받아 줘** 값은 읽었지만 비밀번호 확인이 아니어서 정지가 풀리지 않았습니다 — 빈 비밀번호 허용이나 질문 없는 PAM 이면 sshd 와 PAM 설정을 확인하세요.`;
}
export const UNUSUAL_TEXT = Object.freeze({ 'new-server': '처음 쓰인 서버', 'new-feature': '처음 쓰인 기능' });

/** 지문 줄임(앞 12자 + … + 끝 4자). 없으면 '—'. */
export function shortFp(fp) {
  const s = String(fp || '');
  if (!s) return '—';
  const body = s.replace(/^SHA256:/, '');
  return body.length > 18 ? `SHA256:${body.slice(0, 12)}…${body.slice(-4)}` : s;
}
/** ms → 'YYYY-MM-DD HH:mm'(브라우저 현지 시각). 없으면 '—'. */
export function dateTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const d = new Date(n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** 며칠 전(정수). 없으면 null. */
export function ageDays(ms, now = Date.now()) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(0, Math.floor((now - n) / 86_400_000));
}

/**
 * 예전 방식(기능 목록 없음 = null)의 글자 — 서버가 ‘직접 켜야’ 로 표시한 기능(catalog 의 explicit — v3.30 서버 명령 실행)은 빠진다고 밝힌다.
 */
export function legacyFeaturesText(catalog = []) {
  const ex = explicitLabels(catalog);
  return ex.length ? `모든 기능(예전 방식 — ${ex.join(' · ')} 제외)` : '모든 기능(예전 방식)';
}
const explicitLabels = (catalog) => (catalog || []).filter((f) => f && f.explicit).map((f) => f.label || f.id);
/** 기능 고르기의 ‘제한 없음’ 칸 글자. */
export function legacyPickText(catalog = []) {
  const ex = explicitLabels(catalog);
  return ex.length ? `제한 없음(예전 방식 — ${ex.join(' · ')} 제외)` : '제한 없음(예전 방식 — 모든 기능)';
}
/** 허용 기능 → 글자. null = 모든 기능(예전 키 — 직접 켜야 하는 기능은 빼고), [] = 없음. */
export function featuresText(features, catalog = []) {
  if (features == null) return legacyFeaturesText(catalog);
  if (!features.length) return '없음';
  const name = new Map((catalog || []).map((f) => [f.id, f.label]));
  return features.map((id) => name.get(id) || id).join(' · ');
}

/**
 * 키 폴더 트리 — 법인마다 ‘공통’ + ‘서버별 › 서버’, 그리고 ‘미분류’. 서버별 폴더는 키가 있거나 그 법인 서버로 등록된 것만.
 * @returns {{id:string, kind:'corp'|'common'|'servers'|'server'|'none', corp:string, server:string, label:string, depth:number, count:number}[]}
 */
export function folderTree(view) {
  const corps = Array.isArray(view?.corps) ? view.corps : [];
  const keys = Array.isArray(view?.keys) ? view.keys : [];
  const servers = Array.isArray(view?.servers) ? view.servers : [];
  const out = [];
  for (const c of corps) {
    const ck = keys.filter((k) => k.folderCorp === c.id);
    out.push({ id: `corp:${c.id}`, kind: 'corp', corp: c.id, server: '', label: c.name || c.id, depth: 0, count: ck.length });
    out.push({ id: `common:${c.id}`, kind: 'common', corp: c.id, server: '', label: '공통', depth: 1, count: ck.filter((k) => !k.folderServer).length });
    const names = new Map();
    for (const k of ck) if (k.folderServer) names.set(k.folderServer.toLowerCase(), k.folderServer);
    for (const s of servers) if (s.vcenterId === c.id) { const nm = String(s.name || ''); if (nm && !names.has(nm.toLowerCase())) names.set(nm.toLowerCase(), nm); }
    const list = [...names.values()].sort((a, b) => a.localeCompare(b));
    out.push({ id: `servers:${c.id}`, kind: 'servers', corp: c.id, server: '', label: '서버별', depth: 1, count: ck.filter((k) => k.folderServer).length });
    for (const nm of list) out.push({ id: `server:${c.id}:${nm}`, kind: 'server', corp: c.id, server: nm, label: nm, depth: 2, count: ck.filter((k) => k.folderServer && k.folderServer.toLowerCase() === nm.toLowerCase()).length });
  }
  out.push({ id: 'none', kind: 'none', corp: '', server: '', label: '미분류(폴더 없음)', depth: 0, count: keys.filter((k) => !k.folderCorp).length });
  return out;
}

/** 고른 폴더의 키. corp 노드 = 그 법인 전부, servers 노드 = 서버별 전부. */
export function keysInFolder(view, node) {
  const keys = Array.isArray(view?.keys) ? view.keys : [];
  if (!node) return [];
  if (node.kind === 'none') return keys.filter((k) => !k.folderCorp);
  const ck = keys.filter((k) => k.folderCorp === node.corp);
  if (node.kind === 'corp') return ck;
  if (node.kind === 'common') return ck.filter((k) => !k.folderServer);
  if (node.kind === 'servers') return ck.filter((k) => k.folderServer);
  return ck.filter((k) => k.folderServer && k.folderServer.toLowerCase() === node.server.toLowerCase());
}

/** 고른 폴더의 받는 곳 파일. */
export function inboxInFolder(view, node) {
  const items = Array.isArray(view?.inbox?.items) ? view.inbox.items : [];
  if (!node || node.kind === 'none') return [];
  return items.filter((it) => it.corp === node.corp && (node.kind === 'corp' || (node.kind === 'common' ? !it.server : node.kind === 'servers' ? !!it.server : String(it.server || '').toLowerCase() === node.server.toLowerCase())));
}

/** 키 점검 항목을 등급 순으로. */
export function sortedCheck(items) {
  return [...(Array.isArray(items) ? items : [])].sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level));
}

/**
 * 서버 표의 ‘이 서버만의 비밀번호’ 표지 — 그 비밀번호는 나눌 때의 로그인 이름과 함께 나간다. 공통 계정의 이름을 그 뒤에 바꿨으면(서버가 `accountLogin` = 공통 계정의 지금 이름을 준다) 도움말이 두 이름을 말한다.
 */
export function splitLabelOf(s) {
  const x = serverSplitText(s);
  if (!x || s.split !== 'own' || !s.accountLogin) return x;
  return { ...x, title: `비밀번호를 나눌 때의 이름(${s.loginName})으로 로그인하고, 비밀번호는 이 서버만의 것을 씁니다 — 공통 계정의 지금 이름은 ${s.accountLogin} 입니다. 공통 계정의 이름이나 비밀번호를 바꿔도 이 서버는 그대로이고, 쓸 수 있는 기능과 법인 사용 중지는 공통 계정을 따릅니다.` };
}
/**
 * 계정을 바꾸거나 승인하기 전의 경고 — 서버의 `splitOther: { n, names(상한) }`(다른 공통 계정에 묶인 이 서버만의 비밀번호가 있고 로그인 이름이 같은 서버). 없으면 빈 글자.
 */
export function splitOtherText(x) {
  const n = Number(x?.n) || 0; if (n < 1) return '';
  const names = Array.isArray(x.names) ? x.names : []; const rest = n - names.length;
  return `이 서버만의 비밀번호가 있는 ${n.toLocaleString()}대는 새 공통 비밀번호로 붙지 못할 수 있습니다${names.length ? `(${names.join(' · ')}${rest > 0 ? ` 외 ${rest.toLocaleString()}대` : ''})` : ''}. 그 비밀번호는 다른 공통 계정에 묶여 있어 이 계정으로는 쓰이지 않습니다. 로그인을 거부한 서버는 그 서버만 멈춥니다. 확인하러 간 다른 서버도 거부하거나 확인할 서버가 없으면 이 계정을 쓰는 서버의 수집이 모두 멈춥니다.`;
}
/** 먼저 확인할 서버의 후보 이름 — 위에 든 서버면 표시한다. refused — 거부한 것이 무엇인가(새 비밀번호를 넣는 폼에서는 지금까지의 비밀번호다). */
export const candidateText = (c, refused = '이 계정을 거부함') => { const why = [c?.splitOther && '이 서버만의 비밀번호 있음', c?.refused && refused].filter(Boolean).join(' · '); return `${c?.name || ''}${why ? ` — ${why}` : ''}`; };

/** 주기 수집 기능 — 서버 표가 ‘이 키는 수집에 허용되지 않음’ 을 가를 때 본다(서버 FEATURE_CATALOG 의 수집 기능 id). */
export const COLLECT_FEATURES = Object.freeze(['bm-usage', 'bm-storage']);

/**
 * 그 공통 계정이 멈춰 있어 이 서버에 접속하지 않는가(서버 표 둘이 함께 쓴다 — 한쪽에만 있던 판은 계정 계층의 표가 멈춘 서버를 정상처럼 보였다) — 아니면 null.
 *   엣지에 맡긴 서버에는 이 포탈이 붙지 않는다(정지와 상관없다) · 이 서버만의 비밀번호로 붙는 서버는 공통 계정의 정지와 상관없다(부르는 쪽이 먼저 가른다) — 그 값이 아직 공통 비밀번호와 같으면 함께 멈춘다(서버의 `heldByAccount`) · WinRM 으로 붙는 서버는 계정에 기본 키가 있어도 WinRM 에는 비밀번호가 나간다.
 */
export function accountStopped(s) {
  if (!s?.accountId || s.agent) return null;
  const why = s.heldByAccount ? '이 서버에 넣은 비밀번호가 아직 공통 비밀번호와 같아, 공통 계정과 함께 멈춰 있습니다(계정 잠금 방지)' : ''; const go = '‘공통 계정’ 탭에서 까닭을 보고 푸세요.';
  if (s.keyMode === 'password') return { label: '공통 계정 정지 중', tone: 'bad', title: `${why || '이 서버가 쓰는 공통 계정이 멈춰 있어 접속하지 않습니다(계정 잠금 방지)'} — ${go}` };
  if (s.via === 'winrm') return { label: '키 · WinRM 정지 중', tone: 'warn', title: why ? `${why} — 멈춘 것은 WinRM 접속이고, SSH 키로 하는 수집은 이 정지와 상관없습니다. ${go}` : `공통 계정이 멈춰 있어 WinRM 으로는 접속하지 않습니다(계정 잠금 방지) — SSH 키로 하는 수집은 이 정지와 상관없습니다. ${go}` };
  return null;   // 키로만 붙는 서버 — 비밀번호의 정지와 상관없다
}

/**
 * 서버 표 ‘상태’ 칸 — 실제로 접속을 막는 사유를 먼저(서버가 준 값 그대로 · 화면이 폴더 · 기능을 새로 판정하지 않는다). accStopped — 그 공통 계정이 멈춰 있다.
 *   전용 계정을 일부 기능에만 쓰는 서버는 쪽마다 한 번씩 부른다(serverAccessText.js serverSides).
 * @returns {{label:string, tone:'ok'|'warn'|'bad'|'muted', title?:string}}
 */
export function serverStatus(s, o = {}) {
  if (s.partly && s.source === 'none' && !['broken', 'stopped'].includes(credGroup(s.access?.code))) return serverSourceText(s);   // 물려받을 계정이 없거나 승인 전이다 — ‘인증 수단 없음’ 이 아니라 그렇게 정한 것이다
  return onSide(statusOf(s, o), s);
}
function statusOf(s, { tampered = [], stop = false, accStopped = false } = {}) {
  if (s.accountMissing) return { label: '공통 계정 없음', tone: 'bad' };
  if (s.keyMissing) return { label: '키 없음(삭제됨)', tone: 'bad' };
  if (stop && (s.keyMode === 'pinned' || s.keyMode === 'corp-default')) return { label: '키 사용 중지', tone: 'bad', title: '법인 키 사용 중지 — 이 노드는 이 서버에 키로 접속하지 않습니다.' };
  if (s.keyId && (tampered || []).includes(s.keyId)) return { label: '키가 포탈 밖에서 바뀜', tone: 'bad' };
  if (s.placementIssue) return { label: ISSUE_TEXT[s.placementIssue] || s.placementIssue, tone: 'bad' };
  if (s.keyStatus === 'retired') return { label: '퇴역 키', tone: 'bad' };
  if (s.refused) return serverRefused(s, accStopped);
  const cut = accStopped ? accountStopped(s) : null; if (cut && s.heldByAccount) return cut;
  const own = splitLabelOf(s);   // 이 서버만의 비밀번호로 붙는 서버 — 공통 계정의 비밀번호와 다르다(값이 없으면 접속하지 않는다)
  if (own?.tone === 'bad') return { label: own.label, tone: own.tone, title: own.title };
  if (s.keyMode === 'password' && s.vaultIssue) return { label: '비밀번호를 못 읽음', tone: 'bad', title: '키볼트에서 이 서버의 비밀번호를 읽지 못해 접속하지 않습니다 — 설정 › 보안 › 키볼트를 확인하세요.' };
  const no = serverBlock(s);   // 서버의 판정(정지 · 승인 대기 · 풀지 못함 …) — 붙지 못하는 서버의 칸이 ‘비밀번호’ · ‘인증 수단 없음’ 이었다
  if (no && credGroup(s.access.code) !== 'none') return { label: no.chip, tone: no.tone, title: no.why };
  if (own) return { label: own.label, tone: 'warn', title: own.title };
  if (cut) return cut;
  if (s.keyMode === 'none') return { label: '인증 수단 없음', tone: 'bad' };
  if (s.keyMode === 'password') return { label: '비밀번호', tone: 'warn' };
  if (Array.isArray(s.keyFeatures) && !COLLECT_FEATURES.some((f) => s.keyFeatures.includes(f))) return { label: '수집 기능 미허용', tone: 'warn', title: '이 키의 ‘쓸 수 있는 기능’ 에 베어메탈 사용률 · 스토리지가 없습니다 — 주기 수집이 이 키로 접속하지 않습니다.' };
  return { label: '키', tone: 'ok' };
}

/** 감사 로그 시각(ISO 문자열 — UTC) → ms. 못 읽으면 0. 화면은 dateTime 으로 이 브라우저 시각에 맞춘다(사건 행과 같은 시간대). */
export function auditTime(at) {
  const n = Date.parse(String(at || ''));
  return Number.isFinite(n) ? n : 0;
}

/** 받는 곳 승인 때 기본 이름(파일 이름 → 키 이름 규칙에 맞는 글자). 서버 NAME_RE 와 같은 글자만 남긴다(서버가 다시 판정한다). */
export function suggestKeyName(item) {
  const base = `${String(item?.corp || '').slice(0, 20)}-${String(item?.server || 'common').slice(0, 24)}-${String(item?.file || 'key').slice(0, 16)}`;
  const s = base.replace(/[^A-Za-z0-9가-힣._-]/g, '-').replace(/^[^A-Za-z0-9가-힣]+/, '').replace(/-{2,}/g, '-').slice(0, 64);
  return s || 'imported-key';
}

/** 저장에 성공한 결과 문구의 색 — 따로 할 일(⚠)을 함께 말하면 초록으로 두지 않는다(퇴역한 키라 접속에 쓰지 않는다는 말이 초록이었다). */
export const doneTone = (text) => (String(text || '').includes('⚠') ? 'warn' : 'ok');
/** 이미 있던 키의 개인키를 다시 채운 결과 — 입력한 이름 · 폴더 · 기능은 쓰지 않았다고 말한다(서버가 같은 지문을 알아본 것). */
export function keyRestoredText(key) {
  const done = `같은 키가 ‘${key?.name || '이름 없음'}’ 으로 이미 있어, 풀지 못하던 개인키만 다시 채웠습니다 — 이름 · 폴더 · 쓸 수 있는 기능은 전에 정한 그대로입니다.`;
  return key?.status === 'retired' ? `${done} ⚠ 이 키는 퇴역한 키라 접속에 쓰지 않습니다 — 그 서버에 지금 쓰는 키를 지정하거나 새 키를 만들어 등록하세요.` : done;
}
