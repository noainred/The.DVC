/**
 * keyvault/kvText.js — 키볼트 화면의 공용 문구(순수). 판정은 서버가 한다(server/src/keyvault/view.js · adapters) — 여기서는 받은 상태를 말로 옮긴다.
 * 못 읽은 수는 0 이 아니라 ‘모름’ · ‘—’ 다. 설계 docs/design/key-vault(시안 2판 ② · ③) — 문구는 시안 그대로.
 */
import { dayStamp } from '../../dayStamp.js';

export const num = (v) => (Number.isFinite(v) ? v.toLocaleString('ko-KR') : '모름');
export const unit = (v, u = '대') => (Number.isFinite(v) ? `${v.toLocaleString('ko-KR')}${u}` : '모름');

/** 대상 한 줄의 상태 — 서버 adapters/common.js STATES 와 같은 키(시험이 대조한다). */
export const STATE = Object.freeze({
  ok: { t: '확인됨', tone: 'ok' }, unverified: { t: '미확인', tone: 'warn' }, rejected: { t: '거부 — 이 대상만', tone: 'bad' }, stopped: { t: '정지', tone: 'bad' },
  pending: { t: '승인 대기', tone: 'muted' }, none: { t: '계정 없음', tone: 'muted' }, unknown: { t: '모름', tone: 'muted' }, edge: { t: '엣지에서 정함', tone: 'muted' },
});
export const stateOf = (s) => STATE[s] || STATE.unknown;
export const AUTH = Object.freeze({ password: '비밀번호', 'ssh-key': 'SSH 키', domain: '도메인 계정', token: 'API 토큰' });
export const AUTH_ORDER = Object.freeze(['password', 'ssh-key', 'domain', 'token']);
export const authText = (a) => AUTH[a] || '—';
/** 바탕(기본 구분)의 접속 방식 — 구분 관리 · 계정 추가가 함께 쓴다(시안 ③ ‘바탕(접속 방식)’). */
export const BASE_TEXT = Object.freeze({
  'bm-linux': '서버 OS — SSH', 'bm-windows': '서버 OS — WinRM', 'vm-linux': 'VM 게스트 — VMware Tools 게스트 작업 · SSH', 'vm-windows': 'VM 게스트 — VMware Tools 게스트 작업', idrac: '관리 보드 — Redfish(HTTPS)', network: '장비 — HTTPS API · SSH',
});

/** 어느 범위의 계정인가(시안 ② 표). row = 대상 줄, kindName = 사용자 구분의 이름. */
export function levelText(row, kindName = '') {
  if (row?.level === 'target') return '대상 전용';
  if (row?.level === 'kind') return `${kindName || row.kind}(사용자 구분)`;
  if (row?.level === 'group') return `묶음${row.group ? ` ${row.group}` : ''}`;
  if (row?.level === 'base') return '구분 전체(기본 계정)';
  return '—';
}
/** 대상 전용 비밀번호의 출처(시안 ① ‘출처’) — ‘비밀번호 일괄 변경(12-20)’. 모르면 ''. at = 넣은 때(옮긴 값은 옮긴 때). */
const SRC_TEXT = Object.freeze({ set: '직접 입력', rotate: '비밀번호 일괄 변경', import: '가져오기', moved: '이전', resync: '등록부 값에 맞춤' });
export function srcText(row) {
  const t = Object.hasOwn(SRC_TEXT, row?.src || '') ? SRC_TEXT[row.src] : ''; if (!t) return '';
  const at = [row.setAt, row.setSince].find((x) => Number.isFinite(x) && x > 0);
  return at && row.src !== 'set' ? `${t}(${dayStamp(at).slice(5)})` : t;
}
/** 공통 계정의 이름으로 붙되 비밀번호는 이 서버만의 것인 줄(일괄 비밀번호 변경이 나눈 서버) — own 값이 있음 · missing 값이 없어 붙지 않음(공통 비밀번호로 넘어가지 않는다). */
export const splitText = (row) => (row?.split === 'own' ? '이 서버만의 비밀번호' : row?.split === 'missing' ? '이 서버만의 비밀번호 없음' : '');
/** 허용 기능 — null 은 제한 없음(모든 기능). 이름을 모르는 기능은 id 그대로. */
export function featuresText(ids, catalog = []) {
  if (ids == null) return '모든 기능';
  if (!ids.length) return '없음';
  const m = new Map((catalog || []).map((f) => [f.id, f.short || f.label]));
  return ids.map((x) => m.get(x) || x).join(' · ');
}

/** 계정 한 줄의 ‘허용 기능’ — 저장된 값을 풀지 못한 계정은 무엇을 허용했는지도 모른다. null(제한 없음)과 섞으면 가장 넓은 권한으로 말하게 된다. */
export const acctFeaturesText = (a, catalog = []) => (a?.featuresUnknown ? '모름' : featuresText(a?.features ?? null, catalog));
/** 이름을 끊어도 되는 자리(점 · 붙임표 · 밑줄 · 빗금 · 골뱅이 뒤) — 화면은 이 사이에만 줄바꿈 자리를 둔다. 이어 붙이면 원래 이름이다. */
export const breakParts = (name) => (String(name ?? '').match(/[^-_./\\@]*[-_./\\@]*/g) || []).filter(Boolean);
/** 이 파일에만 있는 것은 포탈 백업(json · env 만 담는다)에 들어가지 않는다 — 잃은 뒤에 알면 늦다. */
export const NOT_IN_BACKUP = '사용자 구분 · 구분 전체 계정은 포탈 백업에 들어가지 않습니다';

const DAY = 86_400_000;
const p2 = (n) => String(n).padStart(2, '0');
/** 마지막 성공 — 하루 안은 ‘n분 전’ · 그 밖은 날짜(올해면 월-일). 없으면 ‘—’. */
export function agoText(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const d = now - ms;
  if (d < 0) return '방금';
  if (d < 60_000) return '방금';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}분 전`;
  if (d < DAY) return `${Math.floor(d / 3_600_000)}시간 전`;
  const t = new Date(ms); const y = t.getFullYear() === new Date(now).getFullYear() ? '' : `${t.getFullYear()}-`;
  return `${y}${p2(t.getMonth() + 1)}-${p2(t.getDate())}`;
}
/** 값 나이 — 값을 넣은 때부터의 날 수. 넣은 때를 모르고 옮긴 때만 알면 ‘n일 넘음’(그 전은 모른다). */
export function ageText({ setAt = null, setSince = null } = {}, now = Date.now()) {
  const days = (ms) => Math.max(0, Math.floor((now - ms) / DAY));
  if (Number.isFinite(setAt) && setAt > 0) return `${days(setAt)}일`;
  if (Number.isFinite(setSince) && setSince > 0) return `${days(setSince)}일 넘음`;
  return '—';
}
/** 만료일 — 지났거나 90일 안이면 말한다(E21 — 표시만). @returns {{text:string, tone:string}|null} */
export function expiryText(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const d = Math.ceil((ms - now) / DAY);
  if (d < 0) return { text: `만료 ${-d}일 지남`, tone: 'bad' };
  return d <= 90 ? { text: `만료 ${d}일 남음`, tone: 'warn' } : null;
}
/** 법인 이름 — '' 은 법인에 넣지 않은 대상. */
export const corpNameOf = (view, id) => (view?.corps || []).find((c) => c.id === id)?.name || (id ? id : '법인에 넣지 않은 대상');
export const kindOfKey = (view, key) => (view?.kinds || []).find((k) => k.key === key) || null;
/** 다른 화면에서 키볼트의 그 대상으로 — ref 는 ‘bm:<서버 id>’ 같은 대상 열쇠(서버 adapters/common.js refOf). */
export const kvHref = (ref = '') => (ref ? `#/settings/key-vault/accounts/${encodeURIComponent(ref)}` : '#/settings/key-vault');
/** 주소의 네 번째 칸 → 대상 열쇠(모양이 아니면 ''). segs = hashSegments(hash). */
export function refFromHash(segs = []) {
  if (segs[2] !== 'accounts' || !segs[3]) return '';
  let r = ''; try { r = decodeURIComponent(segs[3].split('?')[0]); } catch { return ''; }
  return /^[a-z]{2,8}:[A-Za-z0-9_.:-]{1,200}$/.test(r) ? r : '';
}
