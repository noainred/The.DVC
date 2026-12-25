/**
 * keyvault/importView.js — 키볼트 › 가져오기의 글과 판정(순수 · 시안 docs/design/key-vault/Import.dc.html). 판정과 사유는 서버(importPlan.js)가 하고 여기는 보이는 글만 만든다. 값은 서버가 보내지 않는다.
 */
import { csvCell } from '../../util/csv.js';
import { dateTime } from '../sshAccessText.js';
import { rejectStep } from './accountForm.js';
import { gapWhys, unreadFamilies, whyText } from './accountsView.js';
import { num } from './kvText.js';

export const IMPORT_HREF = '#/settings/key-vault/import';
export const AUTH_TEXT = Object.freeze({ password: '비밀번호', 'ssh-key': 'SSH 키', domain: '도메인 계정', token: 'API 토큰' });
/** 판정 넷 — [글, 색]. 순서가 칩의 순서다. */
export const VERDICTS = Object.freeze([['new', '새로 넣음', 'ok'], ['same', '그대로', 'muted'], ['confirm', '확인 필요', 'warn'], ['skip', '건너뜀', 'bad']]);
export const verdictOf = (v) => VERDICTS.find((x) => x[0] === v) || [v, v || '—', 'muted'];
const STATE = Object.freeze({ given: '있음', none: '없음', number: '숫자 칸', date: '날짜 칸', bool: '참/거짓 칸', formula: '수식 칸', error: '오류 칸', 'formula-error': '수식 오류' });

export const STEPS = Object.freeze([
  ['양식 받기', '빈 양식 또는 계정 없는 대상을 채운 양식(법인 · 구분을 골라서)'], ['파일 올리기', '.csv · .tsv · .xlsx(첫 시트)'], ['미리보기', '행마다 판정 — 아직 아무것도 저장하지 않음'],
  ['적용', '설정 소유자 등급 + 본인 OTP · 전부 넣거나 전부 안 넣거나'], ['접속 시험', '원할 때만 · 대상당 한 번 · 천천히'],
]);
/** 열 설명 — [열, 필수, 뜻, 예, 예가 글(고정폭 아님)인가]. 열 이름과 한글 머리글은 서버의 목록(columns)과 시험이 대조한다. */
export const COLUMN_HELP = Object.freeze([
  ['corp', '법인', '필수', '법인 이름. 계정은 이 법인 안에서만 쓰입니다.', '폴란드'],
  ['kind', '구분', '필수', '구분의 키 또는 이름. 사용자가 추가한 구분도 그대로 적습니다. 목록에 없는 값이면 그 행은 건너뜁니다(구분을 파일이 새로 만들지 않습니다).', 'vm-windows · DB 서버'],
  ['scope', '범위', '선택', 'all(구분 전체 — 기본 계정) · group(묶음) · target(대상 한 개). 비우면 target 칸이 있으면 target, 없으면 all 입니다. group 칸만 적었으면 비울 수 없습니다.', 'all'],
  ['target', '대상', '범위가 target 일 때', '등록된 이름 또는 주소. 베어메탈 · iDRAC · 네트워크 장비는 등록부의 이름 · 주소, VM 은 VM 이름입니다. 등록되지 않은 대상이면 건너뜁니다.', 'pl-app-203 · 198.51.100.203'],
  ['group', '묶음', '범위가 group 일 때', 'VM 은 vCenter(서비스) 이름, iDRAC 은 스캔 대역 이름. VM 이름이 여러 vCenter 에 겹치면 target 행에도 적어야 합니다.', 'vCenter B'],
  ['auth', '인증 방식', '선택', 'password · ssh-key · domain · token. 비우면 채워진 값 칸으로 알아봅니다. 그 구분이 받지 않는 방식이면 건너뜁니다.', 'password'],
  ['username', '계정', 'token 이 아니면 필수', '계정 이름.', 'svc_guest'],
  ['domain', '도메인', 'domain 일 때', 'Windows 도메인. 계정 칸에 ‘도메인\\계정’ 으로 적어도 됩니다.', 'CORP'],
  ['password', '비밀번호', 'password · domain 일 때', '앞뒤 공백도 값으로 봅니다(자르지 않음 — 미리보기에 ‘앞뒤 공백’ 표시).', '(값)'],
  ['key', 'SSH 키', 'ssh-key 일 때', '키볼트에 이미 저장된 SSH 키의 이름. **키 본문은 파일로 받지 않습니다** — 키는 화면이나 키 폴더로 먼저 넣습니다.', 'pl-collect-2026'],
  ['token', '토큰', 'token 일 때', 'API 토큰. 만료일을 알면 expires 칸에 적습니다.', '(값)'],
  ['expires', '만료일', '선택', '토큰 · 계정의 만료일(연-월-일).', '2027-03-01'],
  ['features', '허용 기능', '선택', '이 계정을 쓸 기능 또는 기능 묶음 이름. 비우면 올릴 때 고른 기본값. 허용 기능을 나누지 않는 구분(VM · iDRAC · 네트워크 장비)에서는 읽지 않습니다.', 'bm-usage, bm-storage'],
  ['note', '메모', '선택', '용도 · 담당.', 'DB 팀'],
]);
export const SAMPLE = [
  'corp,kind,scope,target,group,auth,username,domain,password,key,token,expires,features,note',
  '폴란드,vm-windows,target,pl-win-018,vCenter A,password,svc_guest,,(값),,,,,Windows VM',
  '폴란드,bm-linux,target,pl-app-203,,ssh-key,monitor,,,pl-collect-2026,,,"bm-usage, bm-storage",',
  '폴란드,idrac,group,,대역 A,password,svc_bmc,,(값),,,,,',
  '한국,network,target,kr-cvp-01,,token,,,,,(값),2027-03-01,,CVP 서버',
  '한국,DB 서버,all,,,password,svc_db,,(값),,,,collect,',
].join('\n');
export const PATHS = Object.freeze([
  '브라우저 → 포탈(HTTPS) → 메모리에서 해석. 파일도 해석한 값도 디스크 · 로그 · 감사 기록에 쓰지 않습니다.', '미리보기 응답에는 값이 없습니다. 값 칸은 ‘있음 · 없음 · 앞뒤 공백 · 숫자 칸’ 만 돌아옵니다.',
  '미리보기와 적용 사이에 서버는 값을 들고 있지 않습니다. 적용을 누르면 브라우저가 같은 파일을 다시 보내고, 서버는 미리보기 때와 같은 파일인지 확인합니다.', '적용은 한 번의 저장으로 묶습니다. 중간에 실패하면 한 건도 들어가지 않습니다.', '가져오기 이력에는 누가 · 언제 · 파일 이름 · 구분별 건수만 남습니다.',
]);
/** Excel · CSV 가 값을 바꾸는 경우 — [일어나는 일, 예, 키볼트가 하는 일, 근거] */
export const CHANGES = Object.freeze([
  ['앞자리 0 이 사라짐 · 긴 숫자가 지수 표기로', '‘00123’ 이 123 으로 · 16자리 숫자가 4.11E+15 로', '값 칸이 Excel 숫자 서식이면 받지 않고 사유를 보입니다. 양식은 값 칸을 텍스트 서식으로 내려 줍니다.', 'Microsoft 지원 문서 ‘앞에 오는 0 과 큰 수 유지’'],
  ['날짜처럼 생긴 글자가 날짜로', '‘12-16’ 이 12월 16일로', '값 칸이 날짜 서식이면 받지 않습니다.', 'Microsoft 지원 문서 ‘자동 데이터 변환 설정’'],
  ['수식으로 읽히는 첫 글자', '값이 = + - @ 로 시작', '가져올 때는 글자 그대로 받습니다(수식을 계산하지 않음). 포탈이 내보내는 파일(값 제외)에는 이런 칸이 수식으로 열리지 않게 처리합니다.', 'OWASP ‘CSV Injection’ · CWE-1236'],
  ['글자 인코딩', '한글 Excel 이 저장한 CSV 가 EUC-KR', 'UTF-8(서명 포함) · UTF-16 · EUC-KR 을 알아봅니다. 어느 것도 아니면 파일을 받지 않습니다.', '지금 서버 온보딩 가져오기의 규칙(importParse.js)'],
  ['복사하며 붙는 공백 · 줄바꿈', '값 끝의 공백 한 칸', '비밀번호는 자르지 않고 ‘앞뒤 공백’ 으로 표시해 사람이 고르게 합니다. 토큰의 앞뒤 공백은 떼고 넣습니다. 칸 안에 줄바꿈이 있으면 그 행은 건너뜁니다.', '비밀번호에 공백이 실제로 쓰일 수 있음'],
]);
export const TEST_RULES = Object.freeze(['대상당 로그인 한 번 · 동시에 몇 대씩만. 거부된 계정은 멈추고 다시 넣지 않습니다.', '여러 대상에 걸리는 계정(구분 전체 · 묶음 · 도메인 계정 · 같은 계정을 쓰는 네트워크 장비)은 한 대에 먼저 붙어 보고, 성공했을 때만 나머지에 쓰이기 시작합니다.', '같은 계정 이름이 여러 대상에서 잇따라 거부되면 남은 대상에는 보내지 않고 멈춥니다(도메인 계정 잠금 방지).']);

/** 값 칸 — 있는지와 모양만. */
export function valueText(v) { if (!v) return '—'; const s = v.key ? `키 ‘${v.key}’` : STATE[v.state] || '—'; return [s, v.expires && `만료 ${v.expires}`, v.spaces && '앞뒤 공백', v.note && '메모 있음'].filter(Boolean).join(' · '); }
/** 범위 · 대상 — [이름, 걸리는 대수(여러 대상 행만)] */
export function scopeText(r) { const n = r.scope !== 'target' && typeof r.n === 'number' ? `${num(r.n)}대` : ''; return [r.scope === 'all' ? '구분 전체' : r.scope === 'group' ? `묶음 ‘${r.group || '—'}’` : r.name || r.group || '—', n]; }
/** 메모가 든 행의 수 — 칸이 우연히 맞게 밀린 비밀번호 조각은 칸 수로는 알 수 없고 메모로 보일 뿐이라, 수를 말해 사람이 알아채게 한다. */
const memoCount = (p) => (Number.isFinite(p?.counts?.memo) ? p.counts.memo : (p?.rows || []).filter((r) => r.verdict !== 'skip' && r.value?.note).length);
/** ‘합 412행 · 구분별: …’ */
export const sumText = (p) => { const memo = memoCount(p); return `합 ${num((p?.rows || []).length)}행${(p?.kinds || []).length ? ` · 구분별: ${p.kinds.map((k) => `${k.name || '구분 모름'} ${num(k.n)}`).join(' · ')}` : ''}${memo > 0 ? ` · 메모 있음 ${num(memo)}건(메모는 가리지 않습니다)` : ''}`; };
/** 머리글보다 칸이 적은 줄(서버의 shape) — 끝의 빈 칸을 생략한 것인지 칸이 빠져 밀린 것인지 파일로는 알 수 없어, 파일에 한 번 묻는다. 답은 판정의 일부다(shapeOk). */
export const SHAPE = Object.freeze({
  ok: '맞습니다 — 끝의 빈 칸을 생략한 것입니다', why: '가운데 칸을 빠뜨려 뒤의 값이 앞으로 밀린 것이면 비밀번호가 계정 이름이나 메모로 저장됩니다. 답할 때까지 계정 칸을 가리고 적용을 잠급니다 — 밀린 것이면 파일을 고쳐 다시 올리세요.', locked: '위의 칸 수 물음에 답해야 적용할 수 있습니다 — 답하면 미리보기를 다시 읽습니다.',
});
export function shapeText(x) { if (!x) return ''; const xs = Array.isArray(x.lines) ? x.lines : []; return `머리글은 ${num(x.width)}칸인데 ${num(x.short)}줄은 그보다 적습니다${xs.length ? `(${xs.map((l) => num(l)).join(' · ')}번 줄${x.short > xs.length ? ' 등' : ''})` : ''} — 끝의 빈 칸을 생략한 것이 맞습니까?`; }
export const shapeOpen = (p, opts) => !!p?.shape && !opts?.shapeOk;
/** 한 대 먼저 확인할 계정이 기다릴 자리(서버의 limit) — 적용을 누른 뒤에야 알지 않게 미리 말한다. 막는 것은 서버의 판정이다(OTP 를 쓰기 전). */
export const limitText = (x) => (x ? `${x.asks ? '‘확인 필요’ 까지 모두 넣으면 한' : '한'} 대 먼저 확인할 계정이 ${num(x.need)}개인데 지금 남은 자리는 ${num(x.room)}개입니다 — ${x.asks ? '체크를 줄이거나, ' : ''}접속 시험을 끝내거나 대기를 지운 뒤 나눠 올리세요.` : '');
/** 적용될 건수 — 새로 넣음 + 체크한 확인 필요. */
export const applyCount = (p, ack) => (p ? p.counts.new + p.rows.filter((r) => r.verdict === 'confirm' && ack.has(r.line)).length : 0);
/** 지금 쓰이는 값을 갈아 끼우는 건수 — 덮어쓰기를 켰을 때만 있다. 새로 넣는 것과 같은 칩이라 여기서 굵게 말한다. */
const swaps = (n) => (n > 0 ? `(**그중 지금 있는 값을 바꾸는 것 ${num(n)}건**)` : '');
/**
 * 넣을 행이 어떻게 저장되는가 — ‘check’ 한 대에서 확인된 뒤 · ‘direct’ 이 포탈이 붙을 대상이 없어 확인 없이 바로 · '' 그 대상에만 바로. 판정은 서버의 first(참은 옛 답 — 확인 뒤).
 * 구분 전체 · 묶음 행은 표지가 없어도 언제나 대기로 간다 — 걸리는 대상이 하나도 없을 때만 바로 저장된다.
 */
const wayOf = (r) => (r.first === 'direct' ? 'direct' : r.first || ((r.scope === 'all' || r.scope === 'group') && r.n !== 0) ? 'check' : '');
const wayCount = (way) => (p, ack) => (p?.rows || []).filter((r) => (r.verdict === 'new' || (r.verdict === 'confirm' && !!ack?.has(r.line))) && wayOf(r) === way).length;
export const firstCount = wayCount('check'); export const directCount = wayCount('direct');
const firstText = (n) => (n > 0 ? ` 넣는 것 가운데 ${num(n)}건은 여러 대상이 함께 쓸 수 있는 계정이라(구분 전체 · 묶음 · 도메인 계정 · 같은 계정을 쓰는 장비 여러 대) 아래 접속 시험이 한 대에서 확인한 뒤에 저장됩니다.` : '');
const directText = (n) => (n > 0 ? ` ${num(n)}건은 이 포탈이 붙을 수 있는 대상이 없어 **확인하지 않고 바로 저장합니다** — 틀린 값이어도 저장되니 행의 사유를 보고 정하세요.` : '');
export const applyText = (p, ack = null) => `새로 넣음 ${num(p.counts.new)}건${swaps(p.replaces)}을 키볼트에 저장합니다. 건너뜀 ${num(p.counts.skip)}건 · 그대로 ${num(p.counts.same)}건은 바뀌지 않습니다.${p.counts.confirm ? ` 확인 필요 ${num(p.counts.confirm)}건${swaps(p.replacesAsk)}은 체크한 것만 들어갑니다.` : ''}${firstText(firstCount(p, ack))}${directText(directCount(p, ack))}`;
/** 적용한 뒤 한 줄. */
export function doneText(r) {
  return [`${num(r.saved + r.direct + r.held)}건을 넣었습니다.`, r.held ? `그중 ${num(r.held)}건은 한 대에 붙어 본 뒤에 쓰이기 시작합니다 — 가져오기 화면의 ⑤ 접속 시험을 돌리세요.` : '',
    r.waitingApprove > 0 ? `계정은 저장됐지만 서버 승인이 남은 것이 ${num(r.waitingApprove)}건 있습니다 — 가져오기 화면의 ⑤ 접속 시험이 한 대에 통하면 이어서 승인합니다.` : ''].filter(Boolean).join(' ');
}
/** 살펴볼 것은 따로 말한다 — 할 일(접속 시험)과 한 알림에 묶으면, 시험이 끝난 뒤에도 ‘시험을 돌리세요’ 가 주의와 함께 남는다. */
export const doneNote = (r) => (r.note ? `가져온 계정 — ${r.note}` : '');

/* ── ① 양식 — 셀 수 없는 것을 ‘없습니다’ 로 말하지 않는다 ─────────── */

const UNSURE = '지금은 셀 수 없습니다';
/** 양식을 채울 수 있는 법인 — 지운 법인 · ‘법인에 넣지 않은 대상’ 은 서버가 받지 않는다. */
export const templateCorps = (v) => (v?.corps || []).filter((c) => c.id && !c.gone);
/**
 * ‘계정 없는 대상을 채운 양식’ 단추 — 못 읽음 · 모름 · 법인 없음을 가른다. @returns {{n:number, text:string, why:string, noCorp?:boolean}} n 이 0 이면 단추를 열지 않는다
 */
export function templateState(v, { corp = '', kind = '' } = {}) {
  if (!templateCorps(v).length) return v?.corpsUnreadable ? { n: 0, text: UNSURE, why: '법인 등록부를 읽지 못해 대상이 어느 법인인지 알 수 없습니다.' } : { n: 0, text: '등록된 법인이 없습니다', why: '채운 양식은 법인마다 만듭니다 — 법인을 먼저 등록하고 대상을 그 아래에 넣으세요.', noCorp: true };
  const k = (v.kinds || []).find((x) => x.key === kind); const c = (v.cells || []).find((x) => x.corp === corp && x.kind === kind); const none = c?.none || 0; const unknown = c?.unknown || 0; const whys = gapWhys(v, corp, [kind]);
  if (k && unreadFamilies(v).has(k.family)) return { n: 0, text: UNSURE, why: `${v.errors?.[k.family]?.reason || '이 구분의 대상을 읽지 못했습니다.'} 계정 없는 대상이 있는지 모릅니다.` };
  const lost = [unknown ? `계정이 있는지 모르는 대상 ${num(unknown)}대` : '', whys.length ? `아직 목록을 받지 못한 곳(${whyText(whys)})의 대상` : ''].filter(Boolean).join(' · ');
  if (none) return { n: none, text: `계정 없는 대상 ${num(none)}대를 채운 양식(Excel)`, why: lost ? `양식에 들어가지 않는 것이 있습니다 — ${lost}.` : '' };
  return lost ? { n: 0, text: UNSURE, why: `계정 없는 대상이 있는지 모릅니다 — ${lost}.` } : { n: 0, text: '계정 없는 대상이 없습니다', why: '' };
}
/** 가져오기 화면의 못 읽음 띠 — 키볼트 첫 화면의 띠는 이 화면에 나오지 않는다. */
export const unreadTexts = (v) => [...Object.values(v?.errors || {}).map((e) => `${e.reason} 이 종류의 대상은 지금 세지도 찾지도 못합니다 — 파일에 적어도 그 행은 건너뜁니다.`), ...(v?.corpsUnreadable ? ['법인 등록부(datacenters.json)를 읽지 못했습니다 — 대상이 어느 법인인지 알 수 없어 미리보기를 읽지 못합니다.'] : [])];

/* ── ② 파일 ─────────────────────────────────────────────────── */

const ENCODING = Object.freeze({ 'utf-16le': '글자 인코딩을 UTF-16 으로 읽었습니다', 'utf-16be': '글자 인코딩을 UTF-16 으로 읽었습니다', 'euc-kr': '글자 인코딩을 EUC-KR 로 추정해 읽었습니다 — 글자가 다르게 보이면 ‘CSV UTF-8(쉼표로 분리)’ 로 저장해 다시 올리세요' });
/** 파일을 어떻게 읽었는가 — 읽은 시트 · 읽지 않은 시트와 행 · 추정한 인코딩. warn = 빠졌거나 다르게 읽혔을 수 있다. */
export function readText(p) {
  const s = p?.sheet; const c = p?.commented; const lines = c?.lines || [];
  const xs = [s ? `시트 ‘${s.name}’ 을 읽었습니다${s.others > 0 ? ` — 다른 시트 ${num(s.others)}개는 읽지 않았습니다` : ''}` : '', s?.hidden > 0 ? `숨긴 행 ${num(s.hidden)}개도 함께 읽었습니다` : '', ENCODING[p?.encoding] || '', c?.n > 0 ? `‘#’ 으로 시작하는 행 ${num(c.n)}개는 설명으로 보고 읽지 않았습니다${lines.length ? `(${lines.map((x) => num(x)).join(' · ')}행${c.n > lines.length ? ' 등' : ''})` : ''}` : ''].filter(Boolean);
  return { text: xs.join(' · '), warn: s?.others > 0 || s?.hidden > 0 || p?.encoding === 'euc-kr' || c?.n > 0 };
}
/** 놓는 칸을 눌렀을 때 파일 고르기를 열 것인가 — 안의 단추와 숨은 input 의 클릭이 위로 올라온 것이면 이미 열렸다. */
export const opensPicker = (el) => !el?.closest?.('button, input');

/* ── ④ 적용 — 저장이 막힌 까닭 · 답을 잃은 적용 ──────────────────── */

const MODE_CODES = new Set(['passwords-need-encryption', 'SECRETS_POLICY_UNAVAILABLE']);
/** ‘자격증명 저장 방식’ 으로 가는 링크를 붙일 까닭인가 — 저장소 손상 · 암호화 키 문제는 그 화면에서 고치지 못한다. */
export const modeBlocked = (block) => MODE_CODES.has(block?.code);
/** 적용 실패 — 서버의 답이 아니면(연결이 끊김 · 시한 · 까닭 없는 5xx · 알아볼 수 없는 답) 저장됐는지 모른다. */
export function applyFail(e) { if (busyWait(e)) return { text: BUSY.apply, unsure: false }; const s = rejectStep(e); return { text: s.text, unsure: !!s.unsure || (e?.status >= 500 && !e?.body?.reason && !e?.body?.code) }; }
export const LOST = Object.freeze({
  reading: '서버의 답을 받지 못해 저장됐는지 모릅니다 — 가져오기 이력과 미리보기를 다시 읽는 중입니다.', failed: '서버의 답을 받지 못해 저장됐는지 모릅니다 — 다시 읽지도 못했습니다. 다시 읽을 때까지 적용 단추를 열지 않습니다.',
  away: '서버의 답을 받지 못해 저장됐는지 모릅니다 — 가져오기 이력에 이 파일이 있는지 확인하세요.', none: '서버의 답을 받지 못했고, 가져오기 이력에 이 파일이 없습니다 — 저장되지 않은 것으로 보입니다. 미리보기를 다시 읽었으니 확인하고 다시 적용하세요.', noFile: '서버의 답을 받지 못했고, 지금 가져오기 이력에는 이 파일이 없습니다 — 저장이 늦게 끝났을 수 있으니 잠시 뒤 이력을 한 번 더 확인하세요.', unknown: '서버의 답을 받지 못해 저장됐는지 모릅니다 — 가져오기 이력에서도 확인하지 못했습니다. 다시 읽은 미리보기의 판정을 보고 정하세요.',
});
/** 답을 잃은 적용이 저장됐는가 — 보내기 전에 읽은 이력에 없던 줄이 이 파일 이름으로 생겼는가. before · after = 가져오기 상태 응답. */
export function lostText(before, after, fileName) {
  if (!before || before.historyUnreadable || !after || after.historyUnreadable) return LOST.unknown;
  const had = new Set((before.history || []).map((x) => x.id)); const name = String(fileName || '').slice(0, 200).trim(); const x = (after.history || []).find((h) => !had.has(h.id) && h.file === name);
  return x ? `서버의 답은 받지 못했지만 저장된 것으로 보입니다 — 가져오기 이력에 이 파일이 새로 생겼습니다(${dateTime(x.at)} · ${x.by || '누구인지 모름'}). 미리보기는 지금 상태로 다시 읽었습니다.` : LOST.none;
}
/** 서버가 다른 큰 파일을 읽는 중이라 이 요청을 읽지 않고 돌려보냈는가(util/bigJsonGate.js) — 기다릴 밀리초, 아니면 0. 아무것도 저장되지 않았다. */
export const busyWait = (e) => (e?.status === 503 && e?.body?.reason === 'central-parse-busy' ? Math.min(30, Math.max(1, Number(e.body.retryAfterSec) || 5)) * 1000 : 0);
export const BUSY = Object.freeze({ wait: '서버가 다른 큰 파일을 읽는 중입니다 — 끝나면 이어서 읽습니다.', gaveUp: '서버가 다른 큰 파일을 읽는 중이라 미리보기를 읽지 못했습니다 — 잠시 뒤 ‘미리보기 다시 읽기’ 를 누르세요.', apply: '서버가 다른 큰 파일을 읽는 중이라 적용하지 않았습니다 — 잠시 뒤 다시 누르세요.' });
/** 건너뛴 행 CSV — 값 칸은 싣지 않는다(서버도 보내지 않는다). */
export function skippedCsv(p) {
  const head = ['행', '법인', '구분', '범위', '대상', '묶음', '인증 방식', '계정', '값', '사유'];
  const rows = (p?.rows || []).filter((r) => r.verdict === 'skip').map((r) => [r.line, r.corpName, r.kindName, r.scope, r.name, r.group, AUTH_TEXT[r.auth] || '', r.who, valueText(r.value), r.reason]);
  return `\ufeff${[head, ...rows].map((x) => x.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
/** 이 파일을 올릴 수 있는가(서버도 다시 본다). */
export function fileIssue(f, mb = 4) {
  if (!f) return '파일을 고르세요.'; const name = String(f.name || ''); if (/\.xls$/i.test(name)) return '옛 형식(.xls)은 받지 않습니다 — .xlsx 나 .csv 로 저장해 올려 주세요.';
  if (!/\.(csv|tsv|txt|xlsx)$/i.test(name)) return '.csv · .tsv · .xlsx 파일만 받습니다.'; return f.size > mb * 1048576 ? `파일이 ${mb}MB 를 넘습니다 — 나눠 올리세요.` : f.size === 0 ? '빈 파일입니다.' : '';
}

/* ── ⑤ 접속 시험 ────────────────────────────────────────────── */

/** 단추 — 지금 실제로 시험할 수(서버 testable). 읽는 중 · 못 읽음 · 셀 수 없음을 ‘없습니다’ 로 말하지 않는다. again = 다시 읽기 단추를 보인다. */
export function testState(s, err = null) {
  if (!s) return err ? { n: 0, text: '시험할 계정을 읽지 못했습니다', again: true } : { n: 0, text: '시험할 계정을 읽는 중…' };
  const x = s.testable; if (!x) return { n: 0, text: UNSURE, why: s.testableError || '시험할 계정을 세지 못했습니다.', again: true };
  const n = (x.holds || 0) + (x.targets || 0); return { n, text: n ? `미확인 ${num(n)}건 접속 시험` : x.already?.later > 0 ? '지금 시험할 수 있는 계정이 없습니다' : '시험할 계정이 없습니다' };
}
const NAMES_MAX = 5;   // 서버가 보내는 이름의 수(importTest.js shape)
/** 단추의 수에서 뺀 것 — [글, 색]. blocked 는 대상 수라 이름의 수와 견주지 않는다. 멈춘 계정은 고친 파일로 풀리고, 비밀번호가 맞았다면 어디서든 로그인이 통하면 풀린다. */
export function leftOut(x) {
  const names = x?.blockedNames || []; const ok = x?.already?.ok || 0; const no = x?.already?.rejected || 0; const later = x?.already?.later || 0;
  return [x?.blocked > 0 && [`같은 계정이 거부돼 보내지 않은 ${num(x.blocked)}건${names.length ? `(${names.join(' · ')}${names.length >= NAMES_MAX ? ' 등' : ''})` : ''} — 비밀번호가 틀렸으면 파일을 고쳐 다시 가져오세요. 맞는 비밀번호면 그 계정을 받는 서버 한 대에 키볼트 계정 화면에서 넣어 확인하세요 — 로그인이 통하면 다시 시험할 수 있습니다.`, 'warn'], later > 0 && [`지금 닿지 않아 시험할 수 없는 ${num(later)}건 — 다시 닿으면 시험할 수 있습니다.`, 'warn'], x?.already?.gone > 0 && [`대상이 모두 바뀌어 저장할 수 없는 ${num(x.already.gone)}건 — 아래에서 그 대기를 지우고, 필요하면 다시 가져오세요.`, 'warn'], no > 0 && [`가져온 뒤 이미 거부된 ${num(no)}건은 다시 보내지 않습니다 — 키볼트 계정 화면에서 비밀번호를 고치세요.`, 'warn'], ok > 0 && [`가져온 뒤 이미 확인된 ${num(ok)}건은 시험하지 않습니다.`, 'muted']].filter(Boolean);
}
const RESULT = Object.freeze({ ok: ['확인됨', 'ok'], rejected: ['거부됨', 'bad'], failed: ['확인하지 못함', 'warn'], held: ['아직 안 쓰임', 'warn'], unverified: ['저장됨 · 확인하지 못함', 'warn'], edge: ['여기서 시험할 수 없음', 'muted'], skipped: ['보내지 않음', 'muted'] });
/** ‘닿지 않음’ 은 정말 닿지 않은 것뿐이다 — 신원을 못 믿어 포탈이 끊은 것 · 로그인은 된 것을 네트워크 문제로 짚게 하지 않는다. */
const FAILED = Object.freeze({ connect: '닿지 않음', hostkey: '신원을 확인하지 못해 보내지 않음', tls: '신원을 확인하지 못해 보내지 않음', 'read-failed': '로그인은 됐지만 읽지 못함' });
export const resultOf = (r, kind = '') => (r === 'failed' && Object.hasOwn(FAILED, kind) ? [FAILED[kind], 'warn'] : !r ? ['—', 'muted'] : Object.hasOwn(RESULT, r) ? RESULT[r] : RESULT.failed);
/** 실패를 원인별로 — 줄이 다 실려 있을 때만 가른다(잘렸으면 합만 — 일부를 전체처럼 말하지 않는다). */
function failedBy(job) {
  const xs = (job.results || []).filter((r) => r.result === 'failed'); if (rowsCount(xs) !== job.failed) return [[RESULT.failed[0], job.failed]];
  const m = new Map(); for (const x of xs) { const t = resultOf('failed', x.kind)[0]; m.set(t, (m.get(t) || 0) + rowsCount([x])); } return [...m];
}
export function progressText(job) {
  if (!job) return ''; const at = `진행 ${num(job.done)} / ${num(job.total)}`; if (job.running) return at;
  const xs = [['거부됨', job.rejected], ...failedBy(job), ...['held', 'unverified', 'edge', 'skipped'].map((k) => [RESULT[k][0], job[k]])].filter(([, n]) => n > 0).map(([t, n]) => `${t} ${num(n)}`);
  return [at, `확인됨 ${num(job.ok)}`, ...xs, ...(job.done < job.total ? ['도중에 멈춤'] : [])].join(' · ');
}
/** 언제 · 누가 돌린 시험인가. */
export const jobWhen = (job) => `${job.running ? `${dateTime(job.startedAt)} 시작` : `${dateTime(job.endedAt || job.startedAt)} 끝남`} · ${job.by || '누구인지 모름'}`;
/** 앞 시험인가 — 그 뒤에 새로 가져온 것이 있으면 이 결과에는 새 계정이 없다(거부된 대상은 고칠 유일한 목록이라 지우지 않고 앞 것이라고 말한다). */
export const isPastJob = (job, history) => !!job && !job.running && (history || []).some((h) => h.at > job.startedAt);
/** 확인되지 않은 수 — 줄 수가 아니라 작업의 건수다(줄은 상한이 있다). */
export const badCount = (job) => ['rejected', 'failed', 'held', 'unverified', 'edge', 'skipped'].reduce((a, k) => a + (job?.[k] || 0), 0);
/** 보이는 줄이 나타내는 건수 — ‘나머지 대상 4대’ 처럼 한 줄이 여럿을 대신하면 그 대상 수(n)로 센다. 작업의 건수도 대상 수다. */
export const rowsCount = (rows) => (rows || []).reduce((a, r) => a + (Number.isFinite(r?.n) && r.n > 0 ? r.n : 1), 0);
/** 확인됐지만 덧붙일 말이 있는 줄(만료일 · 메모를 적지 못했다 등) — ‘확인되지 않은 계정’ 이 아니라 따로 말한다. */
export const okNotes = (job) => (job?.results || []).filter((r) => r.result === 'ok' && (r.note || r.reason)).map((r) => `${r.name || '—'}${r.who ? `(${r.who})` : ''} — ${r.note || r.reason}`);
/** 줄로 싣지 않은 것이 있으면 그 말('' = 다 있다). shown = 보이는 줄의 건수(rowsCount). */
export const cutText = (job, shown) => (job?.running ? (badCount(job) > shown ? `시험이 도는 동안에는 최근 ${num(shown)}건만 보입니다.` : '') : job?.cut > 0 ? `${num(job.cut)}건은 줄로 싣지 않았습니다 — 거부된 것은 모두 있습니다.` : '');

/** 여러 대상을 묶은 대기의 대상들 — 서버가 준 이름 몇 개(없으면 첫 대상 하나)와 남은 수. 아는 이름이 없을 때만 수로 부른다. 조사(에)가 붙는 자리라 이름으로 끝나면 한 칸 띄운다. */
function manyText(h) {
  const names = (Array.isArray(h.names) && h.names.length ? h.names : [h.first]).filter(Boolean); if (!names.length) return `대상 ${num(h.n)}대`; const more = h.n - names.length;
  return `${names.join(' · ')} ${more > 0 ? `외 ${num(more)}대` : ''}`;
}
/** ⑤ 의 한 줄(기다리는 계정이 있을 때) — 미확인으로 시작해 주기 수집이 확인해 주는 계정과 다르다. days = 서버의 limits.holdDays. */
export const waitText = (days) => `아래에서 기다리는 계정은 접속 시험이 통해야 저장됩니다. 주기 수집으로는 확인되지 않고, ${days > 0 ? `가져온 지 ${num(days)}일이` : '아래 적힌 때가'} 지나면 값을 지웁니다.`;
/** 대기 하나의 글 — 계정이 이미 저장돼 쓰이는 것(saved)은 지워도 계정이 남고, 파일을 고쳐 다시 올려도 고쳐지지 않는다. */
export function holdText(h) {
  const why = h.why ? `${h.triedOn ? `${h.triedOn} — ` : ''}${String(h.why).replace(/\.$/, '')} · ` : ''; const until = dateTime(h.until); const what = h.scope === 'many' ? `${manyText(h)}에 넣을 계정입니다. 지우면 이 대상들에는 저장되지 않습니다.` : '';
  if (!h.saved) return { head: '', what, note: `${why}${h.rejected ? `다시 보내지 않습니다 — 지우고 파일을 고쳐 다시 가져오세요${h.scope === 'many' ? '(비밀번호를 고치거나, 이 계정을 받지 않는 대상을 뺍니다)' : ''}` : `${until} 까지 한 대에서 확인되지 않으면 값을 지웁니다`}`, act: '대기 지우기', sure: '지우기 — 확인', done: `${holdName(h)} 의 대기를 지웠습니다.`, fail: '대기 중인 계정을 지우지 못했습니다' };
  const use = !Number.isFinite(h.using) ? '계정은 저장됐습니다(쓰는 서버의 수는 지금 셀 수 없습니다)' : h.using > 0 ? `계정은 저장돼 ${num(h.using)}대가 쓰고 있습니다` : '계정은 저장됐고 쓰는 서버는 아직 없습니다';
  return { what: '', head: `${use} · 서버 ${Number.isFinite(h.left) ? `${num(h.left)}대의 ` : ''}승인만 남았습니다`, note: `${why}${h.rejected ? '다시 보내지 않습니다 — 키볼트 계정 화면에서 비밀번호를 고치거나 서버를 승인하세요' : `접속 시험이 한 대에 통하면 이어서 승인합니다 — 키볼트 계정 화면에서 서버를 승인해도 됩니다. ${until} 까지 통하지도 승인하지도 않으면 남은 승인을 그만둡니다`}`,
    act: '남은 승인 그만두기', sure: '그만두기 — 확인', done: `${holdName(h)} 의 남은 승인을 그만두었습니다 — 계정은 그대로 남아 있습니다. 남은 서버는 키볼트 계정 화면에서 승인하세요.`, fail: '남은 승인을 그만두지 못했습니다' };
}
/** 이력 한 줄의 구분별 건수 — ‘베어메탈 Linux 204 · iDRAC 131’ */
export const kindsText = (xs, k) => (xs || []).filter((x) => x[k]).map((x) => `${x.name || '구분 모름'} ${num(x[k])}`).join(' · ') || '없음';
/** 이력 한 줄에서 접속 시험을 기다린 것(여러 대상에 걸리는 계정 · 한 대 먼저 확인하는 행) — 넣은 건수에 들어 있지만 그때 바로 쓰인 것은 아니다. 기한 안에 확인되지 않아 지운 것은 저장된 적이 없다. */
export const heldText = (x) => [x?.counts?.held > 0 ? `그중 접속 시험을 기다린 것 ${num(x.counts.held)}건` : '', x?.expired > 0 ? `그중 ${num(x.expired)}건은 기한이 지나 지움` : ''].filter(Boolean).join(' — ');
/** 대기의 이름 — 여러 대상을 묶은 것은 첫 대상의 이름으로 부른다(같은 법인 · 같은 계정 이름에 비밀번호만 다른 대기 둘이 글자까지 같으면 어느 것인지 모른 채 지운다). */
export const holdName = (h) => `${h.corpName} · ${h.kindName} · ${h.scope === 'group' ? `묶음 ‘${h.group}’` : h.scope !== 'many' ? '구분 전체' : !h.first ? `대상 ${num(h.n)}대` : h.n > 1 ? `${h.first} 외 ${num(h.n - 1)}대` : h.first}`;
