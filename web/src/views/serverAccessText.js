/**
 * serverAccessText.js — 설정 › 보안 › 서버 접속(SSH · Windows)의 **계층 지정(법인 › OS 종류 › 서버)** · 공통 계정 화면 도우미
 * (v3.24 · 설계 docs/design/server-access §4.6 · 순수 — React · api.js 를 import 하지 않는다: vitest node 환경).
 *
 * 판정(이 서버가 어느 단계의 계정을 쓰는가 · 승인이 살아 있는가)은 **서버가 한다**(refs.effectiveAccountOf — 응답의 source · level · pending · mismatch).
 * 여기는 그 값을 글자로 바꾸고 트리를 묶기만 한다. 단, ‘이 단계에 지정을 바꾸면 무엇이 닿는가’ 미리 보기(nodeAccount)는 화면용 어림이다 —
 * 저장 때 서버가 같은 규칙으로 다시 세고(affected) 다르면 서버 값이 맞다.
 */
import { accessNotice, credGroup, isInherited, sourceLabel } from './keyvault/credNotice.js';

export const LEVELS = Object.freeze(['all', 'linux', 'windows']);
export const LEVEL_LABEL = Object.freeze({ all: '법인', linux: 'Linux', windows: 'Windows' });
export const OS_LABEL = Object.freeze({ linux: 'Linux', windows: 'Windows', none: 'OS 미지정' });

/** 공통 계정 종류 글자 — Linux · Windows 로컬 · Windows AD(예전 계정 os '' 는 Linux). */
export function accountKindText(a) {
  if (!a) return '—';
  if (a.os === 'windows') return a.logon === 'ad' ? 'Windows AD' : 'Windows 로컬';
  return 'Linux';
}
/** 계정 OS 계열(서버 응답 family 가 있으면 그것 — 없으면 os 로). */
export const familyOf = (a) => (a?.family || (a?.os === 'windows' ? 'windows' : 'linux'));
/** 서버 OS 칸 → 트리 키. 빈 값은 'none'(OS 미지정). */
export const serverOsKey = (s) => (s?.os === 'linux' || s?.os === 'windows' ? s.os : 'none');

/** 지정 찾기(서버 응답 assign 배열). 못 읽었으면(assign null) undefined — ‘없음’ 과 다르다. */
export function assignOf(assign, corp, level) {
  if (!Array.isArray(assign)) return undefined;
  return assign.find((x) => x.corp === corp && x.level === level) || null;
}

/**
 * 트리(법인 › OS 종류). 서버 잎은 OS 노드마다 앞 maxLeaves 대(나머지는 ‘N대 더’). 엣지 위임 서버는 세지만 물려받지 않는다(그 엣지에서 정한다).
 * @returns {{id:string, kind:'corp'|'os', corp:string, os?:string, count:number, state:'set'|'inherit'|'empty'|'unknown', leaves?:object[], more?:number}[]}
 */
export function buildHierTree({ corps = [], servers = [], assign = null, accounts = [] } = {}, { maxLeaves = 5 } = {}) {
  const out = [];
  const accById = new Map((accounts || []).map((a) => [a.id, a]));
  for (const c of corps || []) {
    const cs = (servers || []).filter((s) => (s.vcenterId || '') === c.id);
    const all = assignOf(assign, c.id, 'all');
    out.push({ id: `corp:${c.id}`, kind: 'corp', corp: c.id, count: cs.length, state: all === undefined ? 'unknown' : (all ? 'set' : 'empty') });
    for (const os of ['linux', 'windows', 'none']) {
      const list = cs.filter((s) => serverOsKey(s) === os);
      const na = nodeAccount({ corp: c.id, os }, assign, accById);
      out.push({ id: `os:${c.id}:${os}`, kind: 'os', corp: c.id, os, count: list.length, state: na.state,
        leaves: list.slice(0, maxLeaves), more: Math.max(0, list.length - maxLeaves) });
    }
  }
  return out;
}

/**
 * 노드의 계정 — 이 단계에 정함(set) · 위(법인)에서 물려받음(inherit) · 비움(empty) · 상태 파일 모름(unknown).
 * OS 미지정 노드는 OS 단계를 건너뛰고 법인 단계 계정이 Linux 계열일 때만 닿는다(서버 판정 effectiveAccountOf 와 같은 규칙).
 * @param {{corp:string, os?:'linux'|'windows'|'none'}} node  os 없으면 법인 노드
 */
export function nodeAccount(node, assign, accById = new Map()) {
  const all = assignOf(assign, node.corp, 'all');
  if (all === undefined) return { state: 'unknown' };
  if (!node.os) return all ? { state: 'set', level: 'all', assign: all, account: accById.get(all.account) || null } : { state: 'empty' };
  if (node.os === 'linux' || node.os === 'windows') {
    const own = assignOf(assign, node.corp, node.os);
    if (own) return { state: 'set', level: node.os, assign: own, account: accById.get(own.account) || null };
  }
  const fam = node.os === 'windows' ? 'windows' : 'linux';
  if (all) {
    const acc = accById.get(all.account) || null;
    if (acc && familyOf(acc) === fam) return { state: 'inherit', level: 'all', assign: all, account: acc };
    return { state: 'empty', blockedByOs: !!acc };
  }
  return { state: 'empty' };
}

/** 이 서버의 계정이 오는 곳 — 서버 판정 access 가 있으면 그것, 없으면(옛 응답) source. */
const sourceOf = (s) => s?.access?.source || s?.source || 'none';
/**
 * 서버가 계정을 쓰는 쪽들 — 보통 하나. 전용 계정을 일부 기능에만 쓰는 서버(응답의 `sharedSide`)는 둘이다: 전용 쪽(서버의 칸 그대로)과, 그 밖의 기능이 쓰는 물려받은 쪽(칸을 덮은 사본 — `partly`).
 *   이 서버가 **그 계정을 쓰는가 · 거부했는가 · 멈췄는가** 는 두 쪽을 다 본다 — 전용 쪽만 보던 판은 공통 계정의 ‘쓰는 서버’ 가 0대이고 다시 확인할 서버도 없었다(재현).
 */
export const serverSides = (s) => (!s ? [] : s.sharedSide ? [s, { ...s, ...OWN_ONLY, ...s.sharedSide }] : [s]);
/** 물려받은 쪽의 사본에 남기지 않는 칸 — 전용 계정의 일이다(전용 비밀번호를 못 읽은 것은 물려받은 쪽의 일이 아니다). */
const OWN_ONLY = Object.freeze({ heldByAccount: false, accountLogin: undefined, vaultIssue: '', hasPassword: false, passwordPinned: false, ownCred: false, installed: null, sharedSide: null, partly: true });
/** 물려받은 쪽(없으면 null). */
export const sharedSideOf = (s) => serverSides(s)[1] || null;
/** 그 쪽을 부르는 말 — 표의 둘째 줄 · 도움말이 함께 쓴다. */
export const SHARED_SIDE = '전용 계정을 쓰지 않는 기능';
/** 물려받은 쪽의 표지(상태 · 거부 · 정지)를 표에 낼 때 — 도움말에 어느 쪽의 일인지 먼저 말한다(서버가 통째로 멈춘 것으로 읽히지 않게). */
export const onSide = (x, s) => (x && s?.partly ? { ...x, title: `${SHARED_SIDE}이 쓰는, 물려받은 계정의 상태입니다 — 전용 계정을 쓰는 기능과는 상관없습니다.${x.title ? ` ${x.title}` : ''}` } : x);
/** 이 공통 계정을 쓰는 서버들 — 두 쪽 가운데 그 계정을 쓰는 쪽의 칸으로 준다(다시 확인 · 자기 비밀번호 표시가 그 쪽의 것이 되게). 서버의 serversUsing 과 같은 답이어야 한다. */
export const accountUsers = (servers = [], id = '') => (id ? servers.flatMap((s) => { const x = s.agent ? null : serverSides(s).find((y) => y.accountId === id && (y.source === 'own' || isInherited(sourceOf(y)))); return x ? [x] : []; }) : []);
/** 이 키로 붙는 서버들(두 쪽 가운데 하나라도) — 키를 직접 고정한 서버와, 그 키가 걸린 계정을 물려받은 서버. 엣지가 수집하는 서버는 그 엣지의 키로 붙어 세지 않는다. */
export const keyUsers = (servers = [], id = '') => (id ? servers.filter((s) => !s.agent && serverSides(s).some((x) => x.keyId === id)) : []);
const UNREAD = new Set(['account-state-unreadable', 'kv-unreadable', 'dc-unreadable']);
/** ‘쓰는 서버 N대’ 의 글자 — 승인했는데 어느 계정으로 붙는지 읽지 못한 서버가 있으면 센 수는 전부가 아니다(‘0대’ 라고 하지 않는다). @param {{servers?:object[], registryUnreadable?:boolean}} v 화면 응답 */
export function usersText(n, v) {
  if (v?.registryUnreadable) return '—';
  const unread = (v?.servers || []).some((s) => !s.agent && s.inheritApproved && serverSides(s).some((x) => sourceOf(x) === 'none' && UNREAD.has(x.access?.code)));
  return unread ? (n ? `${n.toLocaleString()}대 이상` : '모름') : `${n.toLocaleString()}대`;
}
/**
 * 정해진 계정으로 지금 붙을 수 없는 까닭(없으면 null). 이 화면은 기능을 정하지 않고 묻는다 — ‘쓸 수 있는 기능’ 에 걸린 코드는 어느 기능에서 막히는지를 말하지 않으므로 여기서는 막혔다고 하지 않는다(기능 화면이 말한다).
 *   엣지가 수집하는 서버는 그 엣지가 정한다 — 말하지 않는다.
 */
export const serverBlock = (s) => (!s || s.agent || credGroup(s.access?.code) === 'feature' ? null : accessNotice(s.access));
/** 물려받은 쪽만의 까닭 — 전용 계정은 두고 나머지 기능만 지금 붙지 못한다(없으면 null). 물려받을 계정이 없거나 승인 전인 것은 그렇게 정한 것이라 말하지 않는다. */
export const sharedBlock = (s) => { const x = sharedSideOf(s); return x && !['none', 'pending'].includes(credGroup(x.access?.code)) ? serverBlock(x) : null; };
const SOURCE_TITLE = Object.freeze({
  own: '이 서버만의 계정 · 키 · 비밀번호 — 위 단계를 바꿔도 이 서버는 그대로입니다.', kind: '키볼트에서 이 서버의 사용자 구분에 정한 구분 전체 계정입니다.', base: '키볼트에서 법인 × 기본 구분에 정한 구분 전체 계정입니다 — 이 화면의 공통 계정 목록에는 없습니다.',
});

/** 서버의 계정 출처 → 글자 · 톤 · 설명(서버 응답 access · source · pending · inheritStale · mismatch · agent). block = 계정은 정해져 있는데 지금 붙을 수 없는 까닭(있을 때만). */
export function serverSourceText(s) {
  if (!s) return { label: '—', tone: 'muted' };
  if (s.agent) return { label: '엣지에서 정함', tone: 'muted', title: '엣지가 수집하는 서버 — 계정은 그 엣지 포탈에서 정합니다.' };
  const from = sourceOf(s); const known = sourceLabel(from);
  if (known) { const block = serverBlock(s); return { ...known, ...(Object.hasOwn(SOURCE_TITLE, from) ? { title: SOURCE_TITLE[from] } : {}), ...(block ? { block } : {}) }; }
  if (s.inheritStale) return { label: '승인 대기(주소 · OS 바뀜)', tone: 'warn', title: '승인 뒤 주소 · 포트 · OS 가 바뀌어 물려받지 않습니다 — 다시 승인하세요.' };
  if (s.pending) return { label: '승인 대기', tone: 'warn', title: '위 단계에 계정이 있지만 이 서버는 아직 물려받도록 승인되지 않았습니다(설정 소유자 + 본인 OTP).' };
  if (s.mismatch) return { label: '법인 계정 OS 다름', tone: 'muted', title: '법인 단계 계정의 OS 가 이 서버와 달라 닿지 않습니다 — OS 종류 단계에 계정을 정하세요.' };
  const no = serverBlock(s);
  if (no && credGroup(s.access.code) !== 'none') return { label: no.chip, tone: no.tone, title: no.why };   // 구분을 모름 · 저장소를 못 읽음 — ‘계정이 없다’ 가 아니다
  if (s.partly) return { label: '물려받을 계정 없음', tone: 'muted', title: '전용 계정을 일부 기능에만 쓰는 서버인데 나머지 기능이 물려받을 계정이 없습니다 — 그 기능은 이 서버에 접속하지 않습니다.' };   // 그렇게 정할 수 있다(명령에만 전용 계정) — ‘미설정’ 이라고 붉게 칠하지 않는다
  return { label: '미설정', tone: 'bad', title: '어느 단계에도 계정이 없습니다 — 접속하지 않습니다.' };
}
/** 트리 잎의 짧은 글 — 240px 트리에서 두 줄로 꺾이지 않게 키볼트 계정 · 막힌 서버는 ‘…에서 물려받음’ 을 뺀다(온 글자는 title 과 아래 표에 있다). */
export function leafText(s) {
  const { label, block } = serverSourceText(s); const short = label.replace('에서 물려받음', ''); const part = block ? null : sharedBlock(s);
  return block ? `${short} · ${block.chip}` : part ? `${short} · 일부 ${part.chip}` : ['kind', 'base'].includes(sourceOf(s)) ? short : label;
}

/**
 * 머리 숫자 — 한 대는 한 칸에만 들어간다(합 = 전체). 엣지가 수집하는 서버는 edge.
 * @returns {{inherit:number, own:number, pending:number, none:number, other:number, edge:number, stuck:{inherit:number, own:number, part:number}}} other = 계정을 정하지 못함(구분을 모름 · 저장소를 못 읽음) · stuck = 정해져 있지만 지금 붙지 못하는 수(위 두 칸 안에서) ·
 *   part = 따로 정한 서버 가운데 전용 계정은 붙는데 물려받은 쪽만 붙지 못하는 수(전용 계정을 쓰지 않는 기능만 멈춤)
 */
export function sourceCounts(servers = []) {
  const n = { inherit: 0, own: 0, pending: 0, none: 0, other: 0, edge: 0, stuck: { inherit: 0, own: 0, part: 0 } };
  for (const s of servers || []) {
    if (s.agent) { n.edge += 1; continue; }
    const from = sourceOf(s); const at = isInherited(from) ? 'inherit' : from === 'own' ? 'own' : '';
    if (at) { n[at] += 1; if (serverBlock(s)) n.stuck[at] += 1; else if (sharedBlock(s)) n.stuck.part += 1; continue; }
    const g = credGroup(s.access?.code);
    n[from !== 'none' ? 'other' : s.pending || g === 'pending' ? 'pending' : !g || g === 'none' ? 'none' : 'other'] += 1;
  }
  return n;
}
/** 이 서버의 계정을 키볼트에서 다루는가(사용자 구분 · 구분 전체 계정 — 이 화면의 목록에 없다) → 링크 글. 아니면 ''. */
export function vaultLinkText(s) {
  if (!s || s.agent) return '';
  const code = s.access?.code || ''; const vault = [sourceOf(s), s.level].some((x) => x === 'kind' || x === 'base') || /^(?:kind|kv)-/.test(code);
  return vault ? serverBlock(s)?.link || '키볼트에서 보기' : '';
}
/** 승인을 기다리는 계정이 이 화면의 단계(법인 · OS 종류)에 정한 것인가 — 키볼트의 구분 전체 계정을 기다리는 서버는 세지 않는다. 단계를 모르면(옛 응답) 예전처럼 센다. */
export const waitsHere = (s) => serverSides(s).some((x) => !!x.pending && (!x.level || LEVELS.includes(x.level)));
/** 이 공통 계정을 물려받아 쓰는 서버인가. */
export const inheritsAccount = (s, id) => !!s && !s.agent && serverSides(s).some((x) => x.accountId === id && isInherited(sourceOf(x)));

/* ── 이 서버만의 비밀번호(공통 계정의 이름으로 붙되 비밀번호만 서버마다 다른 서버 — 일괄 비밀번호 변경이 나눈 것) ── */
/** 값이 없을 때의 까닭 — 지워진 것인지 못 읽은 것인지는 응답이 가르지 않으므로 단정하지 않는다. */
export const SPLIT_MISSING_WHY = '이 서버만의 비밀번호가 없거나 읽지 못해 접속하지 않습니다(공통 계정의 비밀번호로 넘어가지 않습니다). 서버의 주소 · 포트가 바뀌면 그 비밀번호를 지웁니다 — 비밀번호를 다시 넣거나 공통 비밀번호로 되돌리세요. 바꾼 적이 없다면 설정 › 보안 › 키볼트를 확인하세요.';
/**
 * 서버 응답 `split`('' | 'own' | 'missing') → 표지. 키로 붙는 서버는 비밀번호를 쓰지 않으므로 말하지 않는다(‘접속하지 않습니다’ 가 사실이 아니게 된다).
 * @returns {null|{label:string, tone:'ok'|'bad', title:string, why:string}}
 */
export function serverSplitText(s) {
  if (!s || byKeyOf(s)) return null;
  if (s.split === 'own') return { label: '이 서버만의 비밀번호', tone: 'ok', title: '공통 계정의 이름으로 로그인하고, 비밀번호는 이 서버만의 것을 씁니다. 공통 계정의 비밀번호를 바꿔도 이 서버는 그대로이고, 쓸 수 있는 기능과 법인 사용 중지는 공통 계정을 따릅니다.', why: '' };
  if (s.split === 'missing') return { label: '이 서버만의 비밀번호 없음', tone: 'bad', title: SPLIT_MISSING_WHY, why: SPLIT_MISSING_WHY };
  return null;
}
/** 공통 계정의 비밀번호로 확인할 수 있는 서버인가 — 자기 비밀번호를 쓰는 서버로는 공통 비밀번호가 맞는지 알 수 없다. */
export const usesSharedPassword = (s) => !!s && s.split !== 'own' && s.split !== 'missing';
/** ‘한 대로 다시 확인’ 에서 이 서버만의 비밀번호로 확인하는 서버인가 — WinRM 으로 붙는 서버만(SSH 로 붙는 서버의 정지는 ‘연결 시험’ · ‘지금 수집’ 이 푼다 — 서버도 그렇게 가른다). */
export const usesOwnWinrm = (s) => !!s && s.split === 'own' && s.via === 'winrm';
/** ‘한 대로 다시 확인’ 의 대상 — 공통 비밀번호로 붙는 서버가 먼저다(계정의 정지와 확인 기록은 그 서버로만 바뀐다). 키를 고정한 서버는 그 뒤로: 공통 비밀번호를 평소에 쓰지 않아 다를 수 있다 — 먼저 고르면 맞는 비밀번호가 거부된 것으로 보인다(K-R4V-1). 빼지는 않는다(그런 서버뿐인 계정도 있다). */
export const verifyTargets = (servers = []) => { const shared = servers.filter(usesSharedPassword); return [...shared.filter((s) => s.keyMode !== 'pinned'), ...shared.filter((s) => s.keyMode === 'pinned'), ...servers.filter(usesOwnWinrm)]; };
/** 그 서버의 수집이 아직 쓰지 않는 공통 비밀번호로 먼저 로그인해 보는 자리에서 누르기 전에 말한다(연결 시험처럼 지금 쓰는 자격 그대로면 다음 수집이 똑같이 보내므로 말하지 않는다) — 거부가 고른 서버 하나의 일로 끝나지 않을 수 있다(서버 sshaccess/accountTrust.js 의 규칙). */
export const refusalRisk = (who = '이 계정') => `비밀번호 로그인이 거부되면 최근에 로그인된 다른 서버로 한 번 더 확인하고, 확인할 서버가 없거나 그 서버도 거부하면 ${who}을 쓰는 서버가 모두 멈춥니다.`;
/** 이 계정을 그렇게 쓰면 비밀번호가 나가는가 — 키로 붙는 계정의 거부는 다른 서버로 확인하지도, 계정을 멈추지도 않는다(서버 service.js byPassword 와 같은 가름). */
export const sendsPassword = (acc, { auth = '', via = '' } = {}) => !!acc && (!acc.keyRef || auth === 'password' || via === 'winrm');
const byKeyOf = (s) => s?.via !== 'winrm' && (s?.keyMode === 'pinned' || s?.keyMode === 'corp-default');
/** ‘한 대로 다시 확인’ 이 키로 로그인하는가 — 서버에 고정한 키가 아니라 **그 계정의** 자격으로 붙는다: 계정에 기본 키가 없으면(accKey) 키를 고정한 서버에도 공통 비밀번호가 나간다(K-R4-1). */
const verifiesByKey = (s, accKey) => byKeyOf(s) && (s.keyMode === 'corp-default' || accKey);
/** 고른 서버가 무엇을 확인하는가(누르기 전). 이미 이 계정을 거부한 서버 · 키로 확인하는 서버의 거부는 다른 서버로 번지지 않고, 계정이 이미 멈춰 있으면(stopped) 더 멈출 것이 없다. */
export const verifyNote = (s, { stopped = false, accKey = false } = {}) => (usesOwnWinrm(s)
  ? '이 서버만의 비밀번호로 이 서버에 WinRM 으로 한 번만 로그인합니다(실패해도 다시 시도하지 않습니다). 로그인되면 이 서버의 접속 정지를 풉니다 — 공통 비밀번호를 확인한 것이 아니므로 공통 계정의 정지와 확인 기록은 그대로입니다.'
  : `지금 저장된 자격으로 이 서버에 한 번만 로그인합니다(실패해도 다시 시도하지 않습니다). 성공하면 계정 정지를 풀고 확인 기록을 남깁니다.${s && !stopped && !s.refused && !verifiesByKey(s, accKey) ? ` ${refusalRisk()}` : ''}`);
/** 승인은 됐는데 먼저 확인한 서버가 없을 때의 까닭 — using: 승인으로 계정을 쓰게 되는 서버 수(서버 응답). 0 이 아니면 그 서버들은 모두 이 서버만의 비밀번호로 붙는다. */
export const approvedUncheckedText = (r) => (Number(r?.using) > 0
  ? ` — 공통 계정을 쓰게 되는 ${Number(r.using).toLocaleString()}대는 모두 이 서버만의 비밀번호를 써서 공통 비밀번호로는 확인하지 않았습니다`
  : ' — 지금 닿는 계정이 없어 확인하지 않았습니다(위 단계에 계정을 정하면 물려받습니다)');
/** 로그인된 뒤의 결과 — 서버 응답 `ownPassword` 면 resumed 는 계정이 아니라 그 서버의 정지다. */
export const verifiedText = (r, accountName) => (r.ownPassword
  ? `${r.server} — 이 서버만의 비밀번호로 로그인됨${r.resumed ? ' · 이 서버의 접속 정지를 풀었습니다' : ''}${r.rejoined ? ' · 이 서버가 거부했던 기록을 지웠습니다' : ''}. 공통 계정의 정지와 확인 기록은 그대로입니다.`
  : `${accountName} — ${r.server} 에서 로그인됨${r.resumed ? ' · 계정 정지를 풀었습니다' : ''}${r.rejoined ? ' · 이 서버가 거부했던 기록을 지웠습니다' : ''}.${r.keptStop ? ` ${r.reason}` : ''}`);
/** 저장하기 전에 — 로그인 이름이 같은 다른 공통 계정을 골랐다(판정은 서버 refs.splitOfOther · 고르기 목록의 splitOther). */
const SPLIT_OTHER_PICK = '이 서버에는 이 서버만의 비밀번호가 있습니다 — 고른 공통 계정의 비밀번호로는 붙지 못할 수 있습니다. 그 비밀번호는 다른 공통 계정에 묶여 있어 고른 계정으로는 쓰이지 않습니다. 서버의 비밀번호를 고른 계정의 것으로 이미 맞춘 것이 아니면 저장하지 마세요 — 로그인이 거부되면 이 서버의 수집이 멈추고, 확인하러 간 다른 서버도 거부하거나 확인할 서버가 없으면 고른 계정을 쓰는 서버의 수집이 모두 멈춥니다.';
/**
 * 베어메탈 스토리지 서버 폼의 안내 — 저장된 서버(목록의 `split: { acct, login, at, state }`)와 지금 폼.
 *   `head` 는 비밀번호 칸 위에 둔다(‘아래 비밀번호 칸’) · `drop` 은 저장하기 전에 알리는 폐기(주소 · 포트가 바뀌면 그 비밀번호를 지운다 — 다른 서버로 보내지 않게).
 * @param {{accounts?:{id:string,name:string,splitOther?:boolean}[], locked?:boolean}} o  locked — 비밀번호를 넣을 수 없는 관리자(키볼트가 켜진 포탈의 설정 소유자가 아닌 사람)
 */
export function splitFormNote(saved, form, { accounts = [], locked = false } = {}) {
  const none = { head: '', drop: '', tone: '' }; const sp = saved?.split;
  if (!sp || typeof sp !== 'object' || !form) return none;
  const auth = form.auth || ''; const inherits = !auth && !!saved.inherit?.key && !saved.hasPassword;
  if (auth !== `acc:${sp.acct}` && !inherits) return (accounts || []).some((a) => a?.splitOther === true && auth === `acc:${a.id}`) ? { head: SPLIT_OTHER_PICK, drop: '', tone: 'warn' } : none;   // 다른 인증을 골랐다 — 이 비밀번호는 쓰이지 않는다(잠들어 있다)
  const who = `공통 계정 ‘${(accounts || []).find((a) => a && a.id === sp.acct)?.name || sp.login || '이름 없음'}’`;
  const spot = (x) => `${String(x.host || '').trim().toLowerCase()}|${Number(x.port) || 22}`;
  const drop = spot(saved) !== spot(form) && !form.password
    ? `주소 · 포트를 바꾸면 이 서버만의 비밀번호를 지웁니다(다른 곳으로 보내지 않게). 공통 계정의 비밀번호로 넘어가지 않으므로, ${locked ? '설정 소유자가 새 비밀번호를 넣거나' : '새 비밀번호를 넣거나'} 공통 비밀번호로 되돌릴 때까지 이 서버를 수집하지 않습니다.` : '';
  // 물려받는 서버는 주소가 바뀌면 물려받기 승인도 풀린다 — 공통 계정으로 묶인 서버의 문구(‘공통 비밀번호로 되돌릴 때까지’)는 할 수 없는 일을 시킨다
  const inhDrop = drop && `주소 · 포트를 바꾸면 이 서버만의 비밀번호를 지우고 물려받기 승인도 풀립니다 — 설정 › 보안 › 서버 접속에서 다시 승인하거나 ${locked ? '설정 소유자가 여기에' : '여기에'} 새 비밀번호를 넣으세요.`;
  if (inherits) return { head: `위 단계에서 물려받는 서버이고, ${who} 에 쓰는 이 서버만의 비밀번호가 따로 있습니다. 아래 비밀번호 칸에 넣으면 물려받지 않고 여기 적은 계정과 비밀번호로 접속합니다.`, drop: inhDrop, tone: '' };
  const fix = locked ? '설정 소유자가 아래 비밀번호 칸에 넣거나' : '아래 비밀번호 칸에 새로 넣거나';
  return sp.state === 'missing'
    ? { head: `${who} 의 이름에 쓰는 이 서버만의 비밀번호가 없거나 읽지 못해 이 서버에 접속하지 않습니다 — ${fix} 설정 › 보안 › 서버 접속에서 공통 비밀번호로 되돌리세요.`, drop, tone: 'warn' }
    : { head: `${who} 의 이름에 이 서버만의 비밀번호를 씁니다 — 아래 비밀번호 칸에 넣으면 그 비밀번호가 바뀝니다(공통 계정의 비밀번호는 그대로입니다).`, drop, tone: '' };
}

/** 계정 단위 정지(서버 응답 stop) → 글자. current:false 는 비밀번호를 바꿔 이미 풀린 옛 기록. */
export function accountStopText(stop) {
  if (!stop) return null;
  if (stop.unreadable) return { label: '정지 상태 모름', tone: 'bad' };
  if (!stop.current) return { label: '정지 기록(비밀번호 바꿔 풀림)', tone: 'muted' };
  // 3회차 F2: 비밀번호를 보낸 뒤 판정을 시한 안에 받지 못함이 연달아 건 정지는 ‘거부’ 가 아니다(비밀번호가 맞을 수 있다 — DC 지연 등)
  if (stop.cause === 'timeout' && stop.first) return { label: '로그인 거부 · 확인 못 함 — 정지 중', tone: 'bad', title: `${stop.first} 에서 로그인이 거부돼 다른 서버(${stop.server})로 확인했는데, 비밀번호를 보낸 뒤 판정을 받지 못했습니다. 계정 잠금을 막으려고 더 보내지 않습니다 — 비밀번호를 확인한 뒤 ‘한 대로 다시 확인’ 으로 푸세요.` };
  if (stop.cause === 'timeout') return { label: '로그인 판정 시한 연달음 — 정지 중', tone: 'bad', title: '비밀번호를 보낸 뒤 판정을 시한 안에 받지 못한 것이 연달아 계정 잠금 방지로 멈췄습니다 — 거부를 본 것은 아닙니다. 서버 · 도메인 컨트롤러 응답을 확인한 뒤 ‘한 대로 다시 확인’ 으로 푸세요.' };
  if (stop.first) return { label: '로그인 거부 — 정지 중', tone: 'bad', title: `${stop.first} 에서 로그인이 거부돼 다른 서버(${stop.server})로 한 번 더 확인했는데 그 서버도 거부했습니다. 공통 비밀번호가 바뀌었는지 확인하세요.` };
  return { label: '로그인 거부 — 정지 중', tone: 'bad' };
}
/** 공통 계정을 거부해 **그 서버만** 멈춘 서버들(계정 목록의 `refused: { n, names(앞 5), at }`). 없으면 null. stopped — 계정이 지금 멈춰 있다(그때는 나머지 서버도 접속하지 않는다). */
export function accountRefusedText(refused, stopped = false) {
  const n = Number(refused?.n) || 0; if (n < 1) return null;
  const names = Array.isArray(refused.names) ? refused.names : []; const rest = n - names.length;
  return {
    label: `거부한 서버 ${n.toLocaleString()}대`, tone: 'warn',
    names: `${names.join(' · ')}${rest > 0 ? ` 외 ${rest.toLocaleString()}대` : ''}`,
    title: stopped
      ? '계정이 멈추기 전에 이 서버들이 공통 계정의 로그인을 거부했습니다. 지금은 계정이 멈춰 있어 다른 서버에도 접속하지 않습니다 — 정지를 풀어도 이 서버들에는 접속하지 않습니다.'
      : '이 서버들이 공통 계정의 로그인을 거부했고, 같은 비밀번호로 다른 서버에는 로그인되어 이 서버들에만 접속하지 않습니다 — 나머지 서버는 그대로 수집합니다. 서버의 비밀번호가 공통 계정과 다르면 서버에 따로 넣으세요.',
  };
}
/**
 * 서버 표의 표시 — 이 서버가 지금 쓰는 공통 계정을 거부했다(서버 목록의 `refused`). 해당이 없으면 null.
 *   고치는 자리가 셋으로 갈린다: 공통 비밀번호로 붙는 서버 · 이 서버만의 비밀번호로 SSH(‘연결 시험’) · 이 서버만의 비밀번호로 WinRM(‘한 대로 다시 확인’ — 연결 시험은 SSH 로만 붙는다).
 * @param {boolean} stopped  계정이 지금 멈춰 있다 — 그때는 이 서버만의 일이 아니다
 */
export function serverRefused(s, stopped = false) {
  if (!s?.refused) return null;
  const out = (title) => ({ label: '공통 계정을 거부함', tone: 'warn', title }); const only = s.via === 'winrm' && s.keyMode && s.keyMode !== 'password'; const again = '‘공통 계정’ 탭의 ‘한 대로 다시 확인’ 에서 이 서버를 고르세요.';
  if (stopped) return out('계정이 멈추기 전에 이 서버가 공통 계정의 로그인을 거부했습니다. 지금은 계정이 멈춰 있어 이 계정을 쓰는 다른 서버에도 접속하지 않습니다 — 정지를 풀어도 이 서버에는 ' + (only ? 'WinRM 으로는 ' : '') + '접속하지 않습니다.');
  if (s.split === 'own') return out(`이 서버가 공통 계정의 로그인을 거부했는데, 이 서버에 넣은 비밀번호가 공통 비밀번호와 같아 이 서버에 ${only ? 'WinRM 으로는 ' : ''}접속하지 않습니다(계정 잠금 방지). 서버의 지금 비밀번호를 다시 넣거나, 서버 쪽을 고쳤다면 ${usesOwnWinrm(s) ? again : s.partly ? '설정 › 보안 › 키볼트에서 이 서버의 물려받은 계정을 접속 시험하세요.' : '‘법인 · 서버(키)’ 탭의 ‘연결 시험’ 을 누르세요.'}`);
  return out(`이 서버가 공통 계정의 로그인을 거부해 이 서버에${only ? ' WinRM 으로는' : '만'} 접속하지 않습니다(계정 잠금 방지). 비밀번호가 다르면 이 서버에 따로 넣고, 서버 쪽을 고쳤다면 ${again}`);
}
/** ‘거부한 서버 다시 시도’ 를 누른 뒤의 말. 계정이 멈춰 있으면 다음 수집도 보내지 않는다. @returns {{text:string, tone:'ok'|'warn'}} */
export const retriedText = (name, n, stopped = false) => ({ tone: stopped ? 'warn' : 'ok', text: `${name} — 거부한 서버 ${Number(n || 0).toLocaleString()}대의 기록을 지웠습니다. ${stopped
  ? '계정이 멈춰 있어 정지를 풀기 전에는 이 계정을 쓰는 서버에 접속하지 않습니다.' : '다음 수집이 다시 로그인해 봅니다 — 또 거부하면 최근에 로그인된 다른 서버로 확인하고, 확인할 서버가 없거나 그 서버도 거부하면 이 계정을 쓰는 서버가 모두 멈춥니다.'}` });

/** 비밀번호 나이 · 교체 예정 글자. 모르면 '—'(0 으로 지어내지 않는다). */
export function passwordAgeText(a, now = Date.now()) {
  if (!a || !a.hasPassword) return a?.passwordLost ? '풀지 못함' : '저장하지 않음';
  const age = Number.isFinite(a.pwAgeDays) ? `${a.pwAgeDays}일 전 등록` : '등록 시각 모름';
  if (a.rotateDue) return `${age} · 교체 예정일이 지났습니다`;
  if (a.rotateBy) {
    const left = Math.ceil((a.rotateBy - now) / 86_400_000);
    return `${age} · 교체 예정 ${left > 0 ? `${left}일 뒤` : '오늘'}`;
  }
  return age;
}

/** 지정할 수 있는 계정(그 법인 · 전 법인 공용 · 단계 OS 계열). 법인 단계는 OS 를 가리지 않는다(닿는 서버는 계열이 같은 서버뿐). */
export function assignableAccounts(accounts = [], corp = '', level = 'all') {
  return (accounts || []).filter((a) => (!a.corp || a.corp === corp) && (level === 'all' || familyOf(a) === level));
}

/** 서버 표에 보일 서버(노드 아래). OS 노드 'none' = OS 미지정. */
export function serversOfNode(servers = [], node = {}) {
  return (servers || []).filter((s) => (s.vcenterId || '') === node.corp && (node.kind !== 'os' || serverOsKey(s) === node.os));
}

/** 로그인 이름 미리 보기(서버 keyStore.loginNameOf 와 같은 규칙 — 화면 입력 중 보여 주기만). */
export function loginNamePreview({ os = '', logon = '', domain = '', username = '' } = {}) {
  const u = String(username || '').trim();
  const d = String(domain || '').trim();
  if (os !== 'windows' || logon !== 'ad' || !d) return u;
  return d.includes('.') ? `${u}@${d}` : `${d.toUpperCase()}\\${u}`;
}

/**
 * 교체 예정일(ms) → 입력 칸 값 'YYYY-MM-DD'. 서버는 날짜만 받아 **UTC 자정**으로 저장한다(keyStore dateMs) — 그래서 같은 달력 날짜로
 * 되돌리려면 UTC 날짜로 읽는다(로컬 날짜로 읽으면 UTC 보다 늦은 시간대에서 하루 앞당겨져 다시 저장된다). 못 읽으면 ''.
 */
export function rotateByInput(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}
