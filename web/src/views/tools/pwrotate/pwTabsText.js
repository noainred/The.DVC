/**
 * 서버 관리자 비밀번호 일괄 변경 — 새 회차 · 대상 · VM 폴더 · 원장 · AD · 설정 탭의 문구 · 계산(순수 · React 없음. v3.141).
 *   대상 한 줄의 상태 판정은 `pwText.js rowStatus` 하나다 — 여기서 다시 만들지 않는다. 비밀 값은 문구에 싣지 않는다(후보는 번호로만 말한다).
 */
import { serviceDownKind } from '../../../components/serviceDownText.js';
import { ELSE_HELP, ELSE_LABEL, EXTRA_MAX, MAYBE_HELP, MAYBE_LABEL, OTHER_HELP, OTHER_LABEL, STALE_HELP, STALE_LABEL, curDoubt, histLabel, reasonLabel, rowWhy } from './pwText.js';

const num = (n) => Number(n).toLocaleString();
const count = (v) => (Array.isArray(v) ? v.length : Number.isInteger(v) && v > 0 ? v : 0);

/** 연결 끊김 · 시한 초과 · 서버 오류의 까닭 한 줄 — 앞의 둘은 브라우저의 영문 글(‘Failed to fetch’)이라 한글로 적는다. */
const downWhy = (kind, message, e) => (kind === 'network' ? '포탈에 연결하지 못했습니다(다시 시작하는 중일 수 있습니다).' : kind === 'timeout' ? '응답이 제한 시간 안에 오지 않았습니다.'
  : `서버가 처리하지 못했습니다(${e?.serverReason || (e?.status ? `HTTP ${e.status}` : message.replace(/^\S+ -> (\d{3})$/, 'HTTP $1'))}).`);
/** 주기 조회가 이어서 실패한 까닭(도구 맨 위의 갱신 실패 줄 — v3.141 3차 YE-7). 권한 안내 · 서버가 사유를 밝힌 오류는 원문이다. @param {string} message 훅이 준 오류 글 */
export function pollFailText(message) {
  const kind = serviceDownKind(message);
  return kind ? downWhy(kind, message) : message;
}
/**
 * 적어 둔 값이 있는 탭(새 회차 · 설정)에서 목록을 읽지 못했을 때의 글(v3.141 2차 재현). 공용 안내 카드(`ServiceDown`)의 ‘다시 시도’ 는 페이지 새로고침이고, 연결이 끊긴 오류에서는
 *   서버가 살아나면 **스스로** 새로 고친다 — 적어 둔 후보 · 고른 서버 · 설정이 말없이 사라졌다. 그 카드가 될 오류를 그 판정에 걸리지 않는 글로 바꾼다(권한 안내 · 서버가 사유를 밝힌 오류는 원문).
 */
export function readFailText(what, e) {
  const message = String(e?.message || ''); const kind = serviceDownKind(message, e);
  if (!kind) return message || what;
  return [what, downWhy(kind, message, e), '적어 둔 값은 그대로 있습니다 — 잠시 뒤 ‘다시 읽기’ 를 누르세요.'].filter(Boolean).join(' ');
}

/**
 * ‘지금 읽기’ 의 답을 화면이 기다리는 시간 — 엣지가 맡은 법인은 중앙이 엣지의 인출(120초) · 시작 확인(30초) · 회신(240초)을 차례로 기다린다. 기본 시한(180초)이면 화면이 먼저 포기해,
 *   읽기는 이어지는데 실패한 것으로 보였다. 서버의 세 시한을 더한 것보다 짧아지지 않게 시험이 대조한다(server/test/pwrotateHunt3123h).
 */
export const AD_WAIT_MS = 400_000;

/* ── 대상 · 폴더 탭 ─────────────────────────────────────────────────────── */

/** '비밀번호 상태' 배지의 도움말 — 그 상태가 무슨 뜻인지 + 사유(서버가 준 표). st = `rowStatus` 의 결과. */
export function statusTitle(st, reasons) {
  if (!st) return '';
  if (st.label === STALE_LABEL) return STALE_HELP;
  if (st.label === ELSE_LABEL) return ELSE_HELP;
  if (st.label === OTHER_LABEL) return OTHER_HELP;
  if (st.label === MAYBE_LABEL) return MAYBE_HELP;
  const why = rowWhy(reasons, st.reason, st.k === 'queued');
  const head = st.k === 'partial' ? '이 작전에서 계정 일부만 바뀌었습니다 — 나머지 계정은 예전 값일 수 있습니다.'
    : st.k === 'unchanged' ? '마지막 회차가 이 서버를 바꾸지 않은 채 닫혔습니다.' : '';
  return [head, why && (head ? `사유: ${why}` : why)].filter(Boolean).join(' ');
}

/**
 * 고른 폴더 안의 서버인가 — 서버 `targets.js filterTargets` 의 폴더 판정과 같은 규칙(시험이 같은 줄로 대조). 최상위('')는 그 vCenter 의 VM 전부다 — 폴더를 모르는 VM 도 센다.
 */
export function inFolder(r, folder) {
  if (!folder) return true;
  if (r?.corp !== folder.vcenterId) return false;
  if (folder.path === '') return String(r.kind || '').startsWith('vm-');
  return typeof r.folderPath === 'string' && (r.folderPath === folder.path || r.folderPath.startsWith(`${folder.path}/`));
}
/** 그 vCenter 에서 폴더 위치를 모르는 VM 수 — 하위 폴더로 좁힌 회차에는 들어가지 않는다(최상위 전체에는 들어간다 · 위 `inFolder`). 만들기 응답의 `folderUnknown` 과 같은 판정이다. */
export const noFolderPath = (rows, vcenterId) => (rows || []).filter((r) => r?.corp === vcenterId && String(r.kind || '').startsWith('vm-') && typeof r.folderPath !== 'string').length;

/** 목록에 자료를 싣지 못한 법인의 까닭(서버 `targets.js corpGapsOf` 의 why). 모르는 코드는 그대로 보인다(지어내지 않는다). */
const GAP_WHY = { disabled: '수집 끔', pending: '아직 받은 자료 없음', unreachable: '닿지 못함', maintenance: '점검 중', initial: '포탈이 막 켜짐', stale: '오래된 자료' };
const GAP_NAMES = 5;
/**
 * 대상 목록에 **넣지 못한 것** 한 줄(서버 `GET /targets` 의 `gaps`). 이 기능은 목록에 있는 서버만 바꾸므로, 목록에 없는 서버는 회차가 끝나도 그대로다 — 아는 만큼 말하고 모르면 모른다고 적는다.
 * @param {string} [onlyCorp] 한 법인의 VM 폴더로 좁힌 회차면 그 법인 — 다른 법인 · 물리 서버가 빠진 것은 그 회차와 무관하다
 * @returns {{text:string, warn:boolean}|null} warn = 빠진 것이 실제로 있다(주의 색) · 모름뿐이면 거짓 · 말할 것이 없으면 null
 */
export function gapsNote(gaps, kind, onlyCorp = '') {
  if (!gaps || typeof gaps !== 'object') return null;
  const corps = (Array.isArray(gaps.corps) ? gaps.corps : []).filter((c) => c && typeof c === 'object' && (!onlyCorp || c.id === onlyCorp));
  const names = (list) => `${list.slice(0, GAP_NAMES).map((c) => `${c.name || c.id}: ${GAP_WHY[c.why] || c.why || '까닭 모름'}`).join(' · ')}${list.length > GAP_NAMES ? ` 외 ${num(list.length - GAP_NAMES)}곳` : ''}`;
  const none = corps.filter((c) => c.why !== 'stale'); const old = corps.filter((c) => c.why === 'stale');
  const miss = []; const unknown = [];
  if (none.length) miss.push(`${kind === 'esxi' ? 'ESXi 호스트' : 'VM'} 자료가 없는 법인 ${num(none.length)}곳(${names(none)})`);   // 그 법인에 등록된 물리 서버는 목록에 있다(5차 반증 H-7)
  const more = (x) => (x.partial ? ' 이상' : '');   // 아직 못 읽은 출처가 있다 — 실제는 더 많을 수 있다
  if (kind === 'os' && !onlyCorp) {
    const p = gaps.physical;
    if (p && p.missing > 0) miss.push(`서버 분석이 아는 물리 서버 ${num(p.known)}대 가운데 ${num(p.missing)}대${more(p)}(서버 등록부 · 추가 서버와 이름 · 주소가 이어지지 않음${p.sample?.length ? ` — 예: ${p.sample.slice(0, 3).join(', ')}` : ''})`);
    else if (!p || p.partial) unknown.push('등록되지 않은 물리 서버가');
  }
  if (kind === 'idrac') {
    const e = gaps.edgeIdrac;
    if (e && e.count > 0) miss.push(`법인 엣지만 알고 중앙 등록부에 없는 iDRAC ${num(e.count)}대${more(e)}`);
    else if (!e || e.partial) unknown.push('법인 엣지만 아는 iDRAC 이');
  }
  const out = [];
  if (miss.length) out.push(`이 목록에 없는 것 — ${miss.join(' · ')}. 목록에 없는 서버는 회차에 들어가지 않습니다.`);
  if (old.length) out.push(`지금 자료가 아닌 법인 ${num(old.length)}곳(${old.slice(0, GAP_NAMES).map((c) => c.name || c.id).join(' · ')}${old.length > GAP_NAMES ? ` 외 ${num(old.length - GAP_NAMES)}곳` : ''}) — 목록은 마지막으로 받은 자료입니다.`);
  if (unknown.length) out.push(`${unknown[0]} 더 있는지는 확인하지 못했습니다.`);
  return out.length ? { text: out.join(' '), warn: miss.length > 0 || old.length > 0 } : null;
}

/** 붙여넣은 서버 목록(`parseExtraLines` 의 결과)을 보내지 않는 까닭 — 없으면 ''. 하나라도 읽지 못한 줄이 있으면 전부 보내지 않는다(일부만 들어가 무엇이 빠졌는지 모르게 하지 않는다). */
export function extraStop({ servers, errors, over }) {
  if (errors.length) return `${errors.slice(0, 5).map((e) => `${e.line}번째 줄: ${e.why}`).join(' · ')}${errors.length > 5 ? ` 외 ${num(errors.length - 5)}줄` : ''} — 아무것도 넣지 않았습니다. 고친 뒤 다시 누르세요.`;
  if (over) return `한 번에 ${num(EXTRA_MAX)}대까지 넣을 수 있습니다 — ${num(over)}줄이 넘습니다. 아무것도 넣지 않았습니다. 나눠서 넣으세요.`;
  return servers.length ? '' : '넣을 서버가 없습니다.';
}
/** 서버가 말하는 'N번째 줄' 은 보낸 줄의 차례다(빈 줄은 빠져 있다) — 입력칸의 실제 줄 번호로 바꾼다. */
export const realLines = (text, lines = []) => String(text || '').replace(/(\d{1,5})번째 줄/g, (m, n) => (lines[n - 1] ? `${lines[n - 1]}번째 줄` : m));
/** 추가 대상을 지운 결과 한 줄 — 목록에서 지워도 원장의 기록은 남는다(v3.141 2차 E-1: 말하지 않아 비밀번호 기록까지 지운 것으로 알 수 있었다). 서버가 `ledger`(현재 값이 있는 계정 수)를 줄 때만 말한다.
 *   다시 넣으면 이어지는지는 말하지 않는다(3차 — 원장 이어받기를 걷어 냈다: 주소만 같은 다른 서버가 앞 서버의 비밀번호를 물려받았다). */
export const removedNote = (r) => (r?.ledger > 0 ? `삭제했습니다 — 원장 기록 ${r.ledger}줄은 남습니다.` : '삭제했습니다.');

/* ── 새 회차 탭 ─────────────────────────────────────────────────────────── */

/** 사유 문구의 앞머리만(괄호 · 줄표 앞) — 한 줄에 여러 사유를 셀 때. */
const shortReason = (reasons, code) => (reasonLabel(reasons, code) || '사유 모름').split(/\(| — /)[0].trim();
/**
 * 회차를 만든 결과 한 줄(v3.141 F-7 — 예전에는 '대상 N대' 뿐이라, 다른 회차가 잡고 있어 한 대도 못 바꾸는 회차도 정상으로 보였다). 서버 응답에 아직 없는 칸은 말하지 않는다.
 *   만들기의 응답이 늦게 와 그 회차로 옮겨 가지 않는 때도 같은 글이 보인다 — 화면이 무엇을 한다고 적지 않는다.
 * @param {{targets:number, usable?:number, excluded?:Record<string,number>, skipped?:number, missingKeys?:number|string[], folderUnknown?:number, reused?:boolean}} r folderUnknown = 폴더로 좁힌 회차에서 위치를 몰라 넣지 못한 VM 수
 * @returns {{ok:boolean, text:string}} ok 거짓 = 바꿀 수 있는 서버가 한 대도 없다(그 사실이 먼저다)
 */
export function createdNote(r, reasons) {
  const ex = Object.entries(r?.excluded && typeof r.excluded === 'object' ? r.excluded : {}).map(([k, n]) => [k, count(n)]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const exN = ex.reduce((m, [, n]) => m + n, 0); const skipped = count(r?.skipped); const missing = count(r?.missingKeys);
  const total = Number.isInteger(r?.targets) ? r.targets : null; const usable = Number.isInteger(r?.usable) ? r.usable : null;
  const parts = [
    exN ? `제외 ${num(exN)}대(${ex.map(([k, n]) => `${shortReason(reasons, k)} ${num(n)}`).join(' · ')})` : '',
    skipped ? `같은 작전에서 이미 끝나 건너뜀 ${num(skipped)}대` : '',
    missing ? `고른 서버 가운데 ${num(missing)}대는 지금 목록에 없어 넣지 못함` : '',
  ].filter(Boolean);
  const head = r?.reused ? '앞서 누른 만들기가 서버에 닿아 있었습니다 — 회차를 또 만들지 않았습니다. ' : '';
  const tail = count(r?.folderUnknown) ? ` 폴더 위치를 모르는 VM ${num(r.folderUnknown)}대는 넣지 못했습니다.` : '';
  if (usable === 0) return { ok: false, text: `${head}바꿀 수 있는 서버가 한 대도 없습니다${head ? '' : ' — 회차는 만들어졌습니다'}. ${[total == null ? '' : `대상 ${num(total)}대`, ...parts].filter(Boolean).join(' · ') || '진행 탭에서 확인하세요'}.${tail}` };
  const body = total == null ? '' : usable == null ? `대상 ${num(total)}대` : `대상 ${num(total)}대 가운데 바꿀 수 있는 서버 ${num(usable)}대`;
  return { ok: true, text: `${head || '회차를 만들었습니다 — '}${[body, ...parts].filter(Boolean).join(' · ') || '진행 탭에서 확인하세요'}.${tail}` };
}

/** 규칙 조각의 글자 수 · 빈 문구 — 서버 `policy.normalizeRule` 과 같은 범위(시험이 대조). 없으면 ''. 쓸 수 없는 글자 같은 나머지는 서버가 OTP 를 쓰기 전에 말한다. */
export function ruleIssue(rule) {
  for (const t of rule?.tokens || []) {
    const n = Math.floor(Number(t.n));
    if (t.type === 'host' && !(n >= 1 && n <= 16)) return '서버 이름 조각의 글자 수는 1~16 이어야 합니다';
    if (t.type === 'ip' && !(n >= 1 && n <= 6)) return '주소 조각의 자릿수는 1~6 이어야 합니다';
    if (t.type === 'fixed' && !t.text) return '빈 고정 문구가 있습니다 — 글자를 넣거나 그 조각을 빼세요';
  }
  return '';
}

/** 후보 칸 아래 안내(v3.141 F-28) — 값은 말하지 않고 몇 번인지만. 막지 않는다(정말 공백이 든 비밀번호가 있을 수 있다). */
export function candNotes(cands = []) {
  const no = (list) => list.map((i) => `${i + 1}번`).join(' · ');
  const out = []; const at = new Map(); const space = [];
  cands.forEach((c, i) => { if (!c) return; if (c !== c.trim()) space.push(i); at.set(c, [...(at.get(c) || []), i]); });
  if (space.length) out.push(`후보 ${no(space)}의 앞뒤에 공백이 있습니다 — 비밀번호에 정말 공백이 있을 때만 그대로 두세요(틀린 값도 시도 한 번으로 셉니다).`);
  for (const l of at.values()) if (l.length > 1) out.push(`후보 ${l.length === 2 ? `${l[0] + 1}번과 ${l[1] + 1}번` : no(l)}이 같습니다 — 한 번만 넣습니다.`);
  return out;
}

/**
 * 만들기 요청의 표지(v3.141 F-23 — 재현: 응답만 끊긴 뒤 다시 누르면 두 번째 회차가 생겼다). 같은 내용으로 다시 누르면 같은 표지, 내용이 바뀌면 새 표지다.
 *   성공하면 부르는 쪽이 `prev` 를 비운다. 비밀이 아니다(내 요청 하나를 알아보는 무작위 글자).
 * @param {{sig:string, id:string}|null} prev @param {string} sig 요청 내용(OTP 는 넣지 않는다 — 다시 누를 때마다 바뀐다)
 */
export function requestMark(prev, sig, rand = globalThis.crypto) {
  if (prev?.id && prev.sig === sig) return prev;
  return { sig, id: Array.from(rand.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('') };
}

/* ── 원장 탭 ────────────────────────────────────────────────────────────── */

/** 버린 · 밀려난 값이 이력에 남은 까닭(서버 `ledger.js listDropped` 의 사건 이름). 모르는 사건은 이력의 이름으로 적는다 — 까닭을 지어내지 않는다. */
const DROP_WHY = {
  'manual-unchanged': '사람이 미변경으로 정리하며 버린 예정 값', reverted: '이전 값으로 되돌리며 버린 예정 값', unchanged: '서버를 바꾸지 않은 것으로 보고 버린 예정 값', closed: '회차를 닫으며 버린 예정 값',
  known: '점검에서 통했던 값(원장의 현재 값과 달랐음)', 'cur-replaced': '로그인으로 확인된 다른 값에 밀려난 앞서의 현재 값',
};
/** 보내려던 새 값(예정 값)이 아니라 **서버에 있던 값** — 서버는 이 둘에 늘 `sent: true` 를 준다(`ledger.js SIDE_EVENTS`). 새 값으로 보냈다는 말로 읽히므로 보냈는지를 적지 않는다. */
const NOT_PLANNED = ['known', 'cur-replaced'];
/**
 * 버린 · 밀려난 값 하나의 사실 한 줄(값은 싣지 않는다) — 왜 이력에 남았고, 서버로 보낸 적이 있는지, 그 뒤 다른 값이 확인됐는지.
 *   보냈는지 **모르면**(`sent` 가 null) 모른다고 적는다(v3.141 2차 E-7 재현: 서버가 모른다고 한 값을 ‘서버로 보낸 적이 없음’ 이라 단정했다 — 서버에 걸려 있을 수 있는 값을 사람이 지나친다).
 */
export function dropFacts(d) {
  const sent = NOT_PLANNED.includes(d?.event) ? '' : d?.sent === true ? '서버로 보낸 적이 있음' : d?.sent === false ? '서버로 보낸 적이 없음' : '보냈는지 기록이 없음';
  return [d?.event ? DROP_WHY[d.event] || histLabel(d.event) : '', sent, d?.laterVerified ? '그 뒤 이 계정에서 다른 값이 확인됨' : ''].filter(Boolean).join(' · ');
}
/**
 * 연 '버린 · 밀려난 값' 이 어느 값인지(v3.141) — 위의 사실에 시각과, 같은 계정에 그런 값이 더 있는지를 붙인다. 서버의 `othersSent` 는 나간 적이 있거나 **모르는** 것과 서버에 있던 값의 수다.
 * @param {{ts?:number, event?:string, sent?:boolean|null, laterVerified?:boolean, others?:number, othersSent?:number}} r 열람 응답 @param {(ts:number) => string} fmt 시각 글
 */
export function droppedText(r, fmt) {
  const more = r?.others > 0 ? `. 이 계정에 버린 · 밀려난 값이 ${num(r.others)}개 더 있습니다${r.othersSent > 0 ? `(그 가운데 서버로 나갔거나 서버에 있었을 수 있는 것 ${num(r.othersSent)}개)` : ''}` : '';
  return `버린 · 밀려난 값(${[r?.ts ? fmt(r.ts) : '', dropFacts(r)].filter(Boolean).join(' · ')})${more}`;
}

/** 결과 한 줄의 주의 모양 — 되긴 했으나 사람이 더 볼 것이 있는 결과(저장하지 않음 · 일부만 읽음 · 열지 못한 값)는 성공(초록)도 실패(빨강)도 아니다. 공용 `ActMsg` 는 둘만 안다. */
export const WARN_LINE = { fontSize: 12.5, color: 'var(--amber)', overflowWrap: 'anywhere' };

/**
 * 나타날 때 한 번 보이는 자리로 — 결과 한 줄을 `<div {...SEEN}>` 로 감싼다. 이미 보이면 움직이지 않는다(nearest). 여백은 고정된 머리띠(400px 에서 95px)와 아래 띠(52px)를 비키는 값이다.
 *   v3.141 2차 실측: 다른 탭에서 내려온 채 넘어온 배너(머리띠 뒤) · 원장 맨 아래의 결과(아래 띠 뒤) · 표 아래쪽 줄에서 눌러 거절된 까닭(AD 300px · 추가 서버 2,100px · 종류 지정 7,000px 위 — 아무 일도 없는 것처럼 보였다).
 *   `ref` 는 늘 같은 함수여야 한다: 부품 안에서 새로 만들면 그릴 때마다 불려, 글자를 적는 동안 화면을 끌고 간다.
 */
export const SEEN = { ref: (el) => { el?.scrollIntoView?.({ block: 'nearest' }); }, style: { minWidth: 0, scrollMarginBlock: '110px 70px' } };

const NOT_SURE = '지금 서버의 값이 아닐 수 있습니다';
/** 연 현재 값 아래의 한 줄(순수) — 지금 서버의 값이 아닐 수 있으면 그 까닭, 아니면 null. @param {object} r 열람 응답(서버가 그때의 표지 · 단계를 함께 준다) */
export function curNote(r) {
  const why = curDoubt(r);
  return why ? { text: `${why} — ${NOT_SURE}`, warn: true } : null;
}
/** 재계산한 값이 지금 무엇인가(서버 `which`) — cur 밖의 셋은 지금 서버의 값이라고 할 수 없다. never = 그 회차에서 검증된 적이 없는 값(취소했거나 ‘미변경’ 으로 정리한 회차 — ‘그 뒤 현재 값이 바뀌었다’ 고 하면 틀린 까닭이다). old 를 ‘다른 회차가 바꿨다’ 고 하지 않는다: 앞 회차의 씨앗을 넣었거나, 다른 값으로 로그인돼 현재 값이 밀려난 경우다(이력 `cur-replaced`). */
const SEED_WHICH = { cur: '지금 확인된 값', plan: '아직 확인되지 않은 예정 값 — 지금 서버의 값이 아닐 수 있습니다', old: '그 뒤 원장의 현재 값이 다른 값으로 바뀌었습니다 — 지금 서버의 값이 아닐 수 있습니다', never: '그 회차에서 서버에 들어간 것이 확인되지 않은 값입니다 — 지금 서버의 값이 아닐 수 있습니다' };
/**
 * 씨앗으로 다시 계산한 값이 **어느 회차의 어떤 값**인가 — 회차는 서버가 고른다(v3.141 3차 YE-6 재현: 아직 보내지 않은 예정 값을 ‘씨앗으로 다시 계산한 값’ 이라고만 해, 지금 값으로 알고 로그인할 수 있었다).
 *   서버가 주지 않은 것 · 모르는 것은 말하지 않는다. @param {object} [row] 원장의 그 줄 — 응답이 현재 값의 사정(표지 · 단계)을 싣지 않은 때만 쓴다. 지금 서버의 값이 아닐 수 있으면 ‘지금 확인된 값’ 이라고 하지 않는다 @returns {{text:string, warn:boolean}|null} warn = 지금 값이 아닐 수 있다
 */
export function seedFrom(r, fmt, row = null) {
  const op = r?.op || {}; const name = [op.campaign, op.title].filter(Boolean).join(' · ') || op.id;
  const doubt = r?.which === 'cur' ? curDoubt(typeof r.stale === 'boolean' ? r : { ...row, ...r }) : '';
  const state = doubt ? `원장의 현재 값이지만 ${doubt} — ${NOT_SURE}` : Object.hasOwn(SEED_WHICH, String(r?.which)) ? SEED_WHICH[r.which] : '';
  const text = [name ? `회차 ‘${name}’${op.createdAt ? `(${fmt(op.createdAt)} 만듦)` : ''}에서 만든 값` : '', state].filter(Boolean).join(' · ');
  // 대조할 수 없으면 서버도 어느 회차의 씨앗인지 모른다 — 지금 값을 만든 회차의 것으로 계산하므로, 뒤 회차의 씨앗을 넣은 사람이 갈 길을 말한다(그 칸을 고르면 그 회차로 계산한다)
  const other = text && r.seedChecked === false && r.which !== 'plan' && row?.hasPlan ? '. 뒤 회차의 씨앗을 넣었다면 위에서 ‘변경 예정 값’ 을 고른 뒤 다시 계산하세요' : '';
  return text ? { text: `${r.seedChecked === false ? '씨앗이 맞다면 ' : ''}${text}${other}`, warn: !!other || (!!state && state !== SEED_WHICH.cur) } : null;
}

/** '사본 만들기' 가 잠긴 까닭(v3.141 2차 E-20 — 까닭 없이 잠겨 있었다). 없으면 ''. OTP 는 부르는 쪽이 따로 본다. 문자 종류(3가지)는 서버가 OTP 를 쓰기 전에 말한다. */
export function offsiteStop(pass, again) {
  if (!pass) return '암호 문구를 먼저 넣으세요';
  if (pass.length < 16) return '암호 문구는 16자 이상이어야 합니다';
  return !again ? '암호 문구를 한 번 더 넣으세요(‘암호 문구 다시’ 칸)' : pass === again ? '' : '두 문구가 다릅니다';
}
/** '복원 시험' 이 잠긴 까닭 — 없으면 ''. @param {{name:string, text:string|null, issue?:string}|null} file 고른 사본(text null = 아직 읽는 중) */
export function restoreStop(file, pass) {
  if (!file) return '사본 파일을 먼저 고르세요';
  if (file.issue) return file.issue;
  if (file.text == null) return '파일을 읽는 중입니다';
  return !file.text ? '고른 파일이 비어 있습니다' : pass ? '' : '사본을 만들 때 정한 암호 문구를 넣으세요';
}

/**
 * '전체' 카드 — 단계 카드를 더하면 전체가 되게(v3.141 F-22: '변경 기록 없음'(이 기능이 바꾼 적 없음 — 현재 값은 있을 수 있다) 단계의 줄은 카드가 없어 합이 모자랐고, 2만 줄에서 말없이 잘렸다).
 * @param {Array<{phase:string}>} rows 받은 줄 @param {number|null} total 원장에 있는 줄 수(서버가 주지 않으면 받은 줄 수)
 */
export function ledgerTotal(rows, total = null) {
  const all = Number.isInteger(total) && total > rows.length ? total : rows.length;
  const none = rows.filter((r) => !r.phase || r.phase === 'none').length; const cut = all - rows.length;
  return { all, meta: [none ? `변경 기록 없음 ${num(none)}줄 포함` : '', cut ? `읽은 것은 ${num(rows.length)}줄` : ''].filter(Boolean).join(' · '),
    note: cut ? `${num(all)}줄 가운데 앞 ${num(rows.length)}줄만 읽었습니다 — 나머지 ${num(cut)}줄은 이 표와 위의 단계별 수에 없습니다.` : '' };
}

/* ── 설정 탭 ────────────────────────────────────────────────────────────── */

/** 안쪽 칸을 하나씩 합치는 묶음(서버 `settings.js normalizeSettings` — 안 준 칸은 지금 값을 유지한다). */
const GROUPS = ['window', 'breaker', 'complexity'];
const TZ_MAP = 'window.tzByCorp';   // 법인별 시간대 지도만 통째로 바뀐다(서버 규칙)
const plain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** 설정 → 칸 열쇠('window.start') 하나마다 값. */
function cellsOf(s) {
  const out = new Map();
  for (const [k, v] of Object.entries(s || {})) { if (GROUPS.includes(k) && plain(v)) for (const [k2, v2] of Object.entries(v)) out.set(`${k}.${k2}`, v2); else out.set(k, v); }
  return out;
}
const canon = (v) => JSON.stringify(plain(v) ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) : v ?? null);
/** 값이 다른 칸의 열쇠. */
export function changedCells(a, b) {
  const x = cellsOf(a); const y = cellsOf(b);
  return [...new Set([...y.keys(), ...x.keys()])].filter((k) => canon(x.get(k)) !== canon(y.get(k)));
}
/** 지도에서 내가 바꾼 법인만 지금 지도에 얹는다 — 다른 사람이 그사이 넣은 법인을 지우지 않는다. */
function mergeMap(base, mine, now) {
  const b = plain(base) ? base : {}; const m = plain(mine) ? mine : {}; const out = { ...(plain(now) ? now : b) };
  for (const k of new Set([...Object.keys(b), ...Object.keys(m)])) { if (b[k] === m[k]) continue; if (Object.hasOwn(m, k)) out[k] = m[k]; else delete out[k]; }
  return out;
}
/**
 * 저장 요청에 실을 칸 — **읽었을 때와 달라진 칸만**(v3.141 F-6 — 재현: 전부 보내서, 화면을 연 사이 다른 사람이 저장한 값이 내 저장으로 말없이 되돌아갔다).
 * @param {object} base 이 화면이 읽은 설정 @param {object} draft 화면의 지금 값 @param {object} [now] 가장 최근에 읽은 서버 설정
 */
export function settingsPatch(base, draft, now = base) {
  const d = cellsOf(draft); const out = {};
  for (const key of changedCells(base, draft)) {
    const v = key === TZ_MAP ? mergeMap(base?.window?.tzByCorp, d.get(key), now?.window?.tzByCorp) : d.get(key);
    const i = key.indexOf('.');
    if (i < 0) out[key] = v; else out[key.slice(0, i)] = { ...out[key.slice(0, i)], [key.slice(i + 1)]: v };
  }
  return out;
}
/**
 * 저장할 때 보낼 설정 — 보통은 내가 바꾼 칸만이다. 저장돼 있던 설정이 **손상됐으면**(lost) 화면에 보이는 값 전부다: 견줄 값이 없고, 바꾼 칸만 보내면 나머지는 화면의 값이 아니라 서버의 기본값이 된다
 *   (v3.141 2차 재현: 바꾼 칸이 없으면 보내지 않아, 안내 ‘값을 확인하고 저장하면 풀립니다’ 대로 해도 회차 만들기 · 점검 · 변경의 잠금이 풀리지 않았다).
 */
export const settingsToSend = (base, draft, now, lost) => (lost ? draft : settingsPatch(base, draft, now));
/** 손상된 동안의 한 줄 — 무엇이 보이고 무엇을 보내는지. fromBefore = 이 화면이 손상되기 전에 읽은 값을 들고 있는가(서버가 지금 주는 것은 기본값이다) */
export const lostText = (fromBefore) => `저장돼 있던 설정이 손상됐습니다 — ${fromBefore ? '이 화면에는 손상되기 전에 읽은 값이 남아 있습니다(다른 탭으로 옮기면 사라집니다)' : '고치지 않은 칸은 저장돼 있던 값이 아니라 기본값입니다'}. 저장하면 바꾼 칸만이 아니라 화면에 보이는 값 전부를 보냅니다 — 모든 칸을 확인하세요.`;
/** 손상된 설정을 되살리는 요청(`base-lost`)의 승인 상자에 붙이는 한 줄(다른 요청이면 '') — 승인하는 사람이 보는 전 · 후의 '전' 은 저장돼 있던 값이 아니고, 적히지 않은 칸도 적용된다 */
export const lostPendText = (p) => (!(p?.weak || []).some((w) => w.code === 'base-lost') ? ''
  : (p.changes || []).length ? '왼쪽 값은 저장돼 있던 값이 아니라 기본값입니다 — 여기에 적히지 않은 칸은 기본값으로 적용됩니다.' : '기본값과 다른 칸이 없는 요청입니다 — 승인하면 모든 칸이 기본값으로 적용됩니다.');
/**
 * 이 화면이 낸 승인 요청이 끝났을 때의 한 줄(v3.141 2차 재현: 다른 소유자가 승인한 뒤에도 ‘승인을 기다립니다(위 요청)’ 가 남고, 내가 요청한 값을 ‘다른 사람이 바꿨다’ 고 했다).
 *   왜 끝났는지는 서버가 주지 않는다 — 요청한 값이 지금 설정에 있는지(applied)만 사실이다. lost = 설정이 아직 손상된 채다
 */
export const requestEnded = (applied, lost) => (applied ? '기다리던 요청이 적용됐습니다 — 요청한 값이 지금 설정에 들어 있습니다.'
  : `기다리던 요청이 이제 없고, ${lost ? '설정은 아직 손상된 채입니다' : '지금 설정은 요청한 값과 다릅니다'} — 취소 · 만료됐거나, 그 사이의 설정 변경 · 포탈 재시작으로 무효가 됐을 수 있습니다.`);
/**
 * 서버가 돌려준 새 설정을 화면에 받아들이되 **내가 고친 칸은 남긴다**(v3.141 2차 E-19 재현: 승인하거나 저장하면 적어 두고 저장하지 않은 값이 말없이 서버 값으로 돌아갔다).
 * @param {object} next 새 서버 값 @param {object} from 견줄 값 — 저장이면 **보낸 값**(그 뒤에 더 고친 칸만 내 것이다 · 보낸 칸은 서버의 답을 따른다), 아니면 이 화면이 읽었던 값 @param {object} draft 화면의 지금 값
 * @returns {{settings:object, kept:string[]}} kept = 새 서버 값과 다른 채로 남은 칸
 */
export function keepMine(next, from, draft) {
  const patch = settingsPatch(from, draft, next); const settings = { ...next, ...patch };
  for (const g of GROUPS) if (patch[g]) settings[g] = { ...next?.[g], ...patch[g] };
  return { settings, kept: changedCells(next, settings) };
}
const cellNames = (keys, names) => `${keys.slice(0, 6).map((k) => names[k] || k).join(' · ')}${keys.length > 6 ? ` 외 ${keys.length - 6}칸` : ''}`;
/** 남긴 칸이 있으면 그 사실 한 줄(없으면 ''). */
export const keptText = (kept, names = {}) => (kept.length ? `적어 두고 저장하지 않은 칸(${cellNames(kept, names)})은 그대로 두었습니다 — 아직 저장되지 않았습니다.` : '');
/**
 * 앞서 낸 요청과 한 요청으로 합쳐졌으면 그 사실 한 줄(없으면 '') — `merged` = 앞 요청에서 온 칸(v3.141 3차 YE-4 재현: 같은 사람이 이어서 낸 요청이 앞의 것을 말없이 덮어, 승인된 뒤에도 앞의 칸은 그대로였다).
 *   합친 것은 새 요청이다 — 앞의 것을 이미 본 승인자도 다시 봐야 한다. @param {string[]} [merged] @param {(k:string) => string} nameOf 칸 열쇠 → 이름
 */
export function mergedNote(merged, nameOf) {
  const keys = (Array.isArray(merged) ? merged : []).filter((k) => k && typeof k === 'string');
  return keys.length ? `앞서 낸 요청(${cellNames(keys.map(nameOf), {})})과 한 요청으로 합쳤습니다 — 승인할 사람이 다시 확인해야 합니다.` : '';
}
/** 합치지 못하고 새 요청이 앞 요청을 대신했을 때의 한 줄(3차 반증 Z-D9 재현: 저장돼 있던 설정이 손상된 뒤의 둘째 요청이 앞의 것을 말없이 지웠다). */
export const REPLACED_NOTE = '앞서 낸 승인 요청은 없어지고 이 요청이 대신합니다 — 그 사이 저장돼 있던 설정이 달라졌거나 손상돼 합칠 수 없었습니다. 앞 요청에서 바꾸려던 칸이 더 있으면 함께 바꿔 다시 저장하세요.';

/** 참 · 거짓 칸 — 승인 상자는 서버 `settingsDiff` 의 글자('true' · 'false')를 받는다(시험이 서버의 기본 설정과 대조한다). */
const FLAGS = ['twoPerson', 'revert', 'credSync', 'window.enabled', 'complexity.upper', 'complexity.lower', 'complexity.digit', 'complexity.special'];
const FLAG_TEXT = { true: '켬', false: '끔' }; const WIN_MODE_TEXT = { change: '변경', reset: '재설정' };
/** 승인 상자의 값 하나 — 참 · 거짓은 '켬' · '끔', Windows 방식은 설정 칸의 이름으로. 그 밖(이름 칸에 적힌 'true' 같은 글자)은 그대로 둔다. */
export const settingText = (key, v) => (FLAGS.includes(key) ? FLAG_TEXT[v] : key === 'winMode' ? WIN_MODE_TEXT[v] : null) || String(v ?? '');

/**
 * 화면을 연 뒤 서버 값이 달라졌으면 그 사실 한 줄(없으면 ''). 내가 고친 칸과 겹치면 어느 칸인지 — 그 칸은 저장하면 내 값이 된다.
 * @param {Record<string,string>} [names] 칸 열쇠 → 이름(모르는 열쇠는 그대로)
 */
export function driftText(base, draft, now, names = {}) {
  const theirs = changedCells(base, now); if (!theirs.length) return '';
  const mine = new Set(changedCells(base, draft));
  const both = theirs.filter((k) => k !== TZ_MAP && mine.has(k));
  return `다른 사람이 그 사이 ${theirs.length}칸을 바꿨습니다(${cellNames(theirs, names)}). 저장하면 내가 고친 칸만 보내고 나머지는 지금 서버 값을 그대로 둡니다.${both.length ? ` 겹친 칸(${cellNames(both, names)})은 내가 넣은 값이 됩니다.` : ''}`;
}
/**
 * 들고 있는 상태 응답이 **내 저장보다 앞선 것**인가(v3.141 F-6) — 그 옛 값을 '다른 사람이 바꿨다' 로 읽지 않는다.
 *   ① 저장할 때 보던 그 응답 그대로다(폴링이 새 응답을 아직 받지 못했다 — 얼마나 지났든) ② 저장하고 1분 안인데 내가 방금 바꾼 칸이 저장한 값과 다르다(저장 전에 떠난 응답이 늦게 왔다).
 * @param {{seen:object, at:number, cells:string[], value:object}|null} saved 마지막 저장 — 그때 보던 상태 응답의 설정 · 시각 · 달라진 칸 · 저장된 값
 */
export function beforeMySave(saved, now, at) {
  if (!saved) return false;
  if (now === saved.seen) return true;
  if (at - saved.at > 60_000) return false;
  const diff = new Set(changedCells(saved.value, now));
  return saved.cells.some((k) => diff.has(k));
}
/** 숫자 목록 칸 → 수. 숫자로 읽히지 않는 조각은 **글자 그대로** 둔다(말없이 버리지 않는다 — 서버가 몇 번째 값인지 알려 주며 거절한다). */
export const numberList = (text) => String(text ?? '').split(/[\s,]+/).filter(Boolean).map((x) => (/^\d{1,9}$/.test(x) ? Number(x) : x));
