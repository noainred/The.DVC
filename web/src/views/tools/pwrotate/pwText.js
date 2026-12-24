/**
 * 서버 관리자 비밀번호 일괄 변경 — 화면 문구 · 판정(순수 · React 없음. v3.92).
 *   상태 이름 · 사유 문구는 서버(/admin/pwrotate/status 의 labels)가 준다 — 여기서 같은 표를 다시 만들지 않는다.
 *   여기는 화면만의 판정(색 · 다음에 할 일 · 폴더 나무 · 규칙 미리보기)만 둔다.
 */
export const PW_TABS = [
  ['run', '진행'], ['new', '새 회차'], ['folder', 'VM 폴더'], ['targets', '대상'], ['policy', '정책 준수'],
  ['ledger', '비밀번호 원장'], ['survey', '로그인 정보 종합'], ['ad', 'AD 연결'], ['settings', '설정'],
];
export const OP_KINDS = [['os', '서버 OS 계정(VM · 물리)'], ['esxi', 'ESXi 호스트 root'], ['idrac', 'iDRAC 관리 계정']];
export const METHOD_LABEL = {
  compose: '규칙 조합(서버 이름 · 주소 + 회차 비밀 문구)', single: '단일 비밀번호(범위마다 사람이 넣은 값)',
  derive: '씨앗 파생(비밀 씨앗에서 서버마다 다른 값)', random: '무작위(서버마다 다른 값 · 원장으로만 확인)',
};
export const SINGLE_SCOPE_LABEL = { corp: '법인마다 다른 값', kind: '서버 종류마다 다른 값', all: '전부 같은 값' };
export const LEDGER_PHASE = { none: '기록 없음', planned: '변경 예정', sent: '보냄 · 결과 모름', check: '확인 필요', verified: '검증됨' };
export const AD_LABEL = { joined: '가입', unjoined: '미가입', unknown: '모름' };
export const CHANNEL_LABEL = { guest: 'VM 게스트 작업', ssh: 'SSH', winrm: 'WinRM', esxi: 'vCenter 경유', idrac: 'Redfish' };
/** 다른 접근 경로(잠겼을 때 들어갈 길) — 서버가 준 코드 → 글. none 은 '없다' 가 아니라 포탈 등록부에서 찾지 못했다는 뜻이다. */
export const ALT_LABEL = { 'vc-console': 'vCenter 콘솔', idrac: '등록된 iDRAC', none: '찾지 못함', unknown: '확인 못 함' };
export const altTone = (alt) => (alt === 'none' ? 'amber' : alt === 'vc-console' || alt === 'idrac' ? 'green' : 'gray');
export const ALT_HELP = '비밀번호를 바꾸다 잠겼을 때 들어갈 다른 길입니다 — VM 은 vCenter 콘솔, 물리 서버 · ESXi 는 포탈에 등록된 iDRAC 입니다. ‘찾지 못함’ 은 포탈 등록부에 이름이 맞는 iDRAC 이 없다는 뜻이고(장비에 iDRAC 이 없다는 뜻이 아닙니다), iDRAC 은 등록 여부만 봅니다(가상 콘솔이 실제로 열리는지는 확인하지 않습니다). 표시일 뿐 변경을 막지 않습니다.';
/** 서버 사유 표(status.labels.reason)에 아직 없는 사유 — 서버 `pwrotate/views.js VIEW_REASONS` 와 같은 표(시험이 대조). 모르는 코드는 그대로 보인다(지어내지 않는다). */
export const REASON_EXTRA = { 'idrac-plain-http': 'iDRAC 주소가 http:// 로 등록돼 있습니다 — 평문으로는 보내지 않습니다' };
/** '지금 값과 같아 거절' 표의 이유 칸(시안 ⑫ 그대로 — 서버의 긴 사유 문구 대신 표에는 이 한 줄. 판정은 서버가 준 `sameValue` 표지). */
export const PLAN_SAME_ROW = '지금 값(원장의 현재 값)과 같음';
export const reasonLabel = (labels, code) => (code ? ((labels && labels[code]) || REASON_EXTRA[code] || code) : '');

/** 원장 이력의 사건 이름(서버 `ledger.js` 가 ledger_hist.event 에 쓰는 값 전부 — 시험이 소스와 대조한다). 표에 없는 사건은 영문 코드 대신 '기타 기록'. */
export const HIST_EVENT = {
  planned: '변경 예정 기록', sent: '서버로 보냄', 'not-sent': '보내지 않음(보냄 표시 되돌림)', verified: '검증됨(현재 값이 됨)', check: '확인 필요', 'verify-pending': '검증 대기',
  unchanged: '예정 값 버림(미변경)', 'manual-unchanged': '사람이 미변경으로 정리', reverted: '예정 값 버림(이전 값으로 되돌림)', closed: '예정 값 버림(회차를 닫음)',
  'viewed-cur': '현재 값 열람', 'viewed-prev': '이전 값 열람', 'viewed-plan': '변경 예정 값 열람', 'viewed-dropped': '버린 예정 값 열람',
  'viewed-cur-failed': '현재 값 열람 실패', 'viewed-prev-failed': '이전 값 열람 실패', 'viewed-plan-failed': '변경 예정 값 열람 실패', 'viewed-dropped-failed': '버린 예정 값 열람 실패',
  'offsite-export': '포탈 밖 사본 만들기', 'prev-seal-failed': '이전 값을 봉인하지 못함', 'prev-other-key': '이전 값을 다른 키로 봉인함', 'reverify-reject': '재검증에서 현재 값이 거부됨',
  'cur-replaced': '현재 값을 로그인에 실제 쓴 값으로 바꿈(밀려난 값은 이력에 봉인돼 있으나 화면에서 열람하지 못함)',
  'cur-reject': '원장의 현재 값이 서버에서 거부됨(거부 표지를 남김)',
};
export const histLabel = (event) => HIST_EVENT[event] || '기타 기록';

/**
 * 진행 탭이 보일 회차(순수) — **사람이 고른(또는 고정된) 회차가 먼저**이고, 없을 때만 기본 선택(닫히지 않은 첫 회차 → 없으면 목록의 첫 회차).
 *   기본 선택은 목록이 갱신되면 움직인다(보던 회차를 닫으면 다음 열린 회차로) — 그래서 닫기 · 취소 · 다시 판정 확인 창을 여는 순간 그 회차를 `sel` 로 고정한다
 *   (v3.118 2차 R1: 기본 선택 상태에서 닫으면 화면이 다른 회차로 넘어가 결과 문구가 사라졌다).
 *   **목록에 없는 `sel` 은 기본 선택으로 떨어뜨린다**(4차 I1 — 예전에는 그대로 돌려줘, 사라진 회차의 조회(404)가 주기마다 이어졌다). 닫은 회차는 목록에 남으므로 R1 은 그대로다.
 *   예외는 하나 — 방금 만든 회차(`fresh`): 목록은 주기 조회라 아직 없을 수 있다. 그 id 와 같을 때만 목록에 없어도 돌려준다.
 */
export function pickOp(sel, ops, fresh = '') {
  const list = Array.isArray(ops) ? ops : [];
  if (sel && (sel === fresh || list.some((o) => o && o.id === sel))) return sel;
  return list.find((o) => o && o.status !== 'done' && o.status !== 'cancelled')?.id || list[0]?.id || '';
}

/* ── 허용 시간 창 · 법인별 시간대(v3.118 — 설정 탭의 표시용. 저장 판정은 서버 `pwrotate/settings.js` 가 한다) ── */

/** 시간대 이름을 이 브라우저가 아는가 — 서버 `validTz` 와 같은 규칙(이름 꼴 + Intl · 시험이 같은 입력으로 대조). 저장을 막는 데 쓰지 않는다(브라우저와 서버의 시간대 자료가 다를 수 있다 — 표시만). */
export function tzKnown(tz) {
  if (typeof tz !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tz)) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}
/** 그 시간대의 지금 시각 'HH:MM'(24시간). 모르는 시간대면 빈 글자(지어내지 않는다). */
export function tzClock(tz, at = Date.now()) {
  if (!tzKnown(tz)) return '';
  try { const hm = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)); return /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(hm) ? hm : ''; } catch { return ''; }
}
/**
 * 'HH:MM' 이 허용 창 안인가 — 서버 `inWindow` 와 같은 규칙(시작 ≤ 끝이면 [시작, 끝) · 아니면 자정을 넘는다 · 시험이 대조).
 * @returns {boolean|null} 시각 · 창을 읽지 못하면 null(안이라고도 밖이라고도 하지 않는다)
 */
export function clockInWindow(win, hm) {
  const ok = (t) => typeof t === 'string' && /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(t);
  if (!ok(hm) || !ok(win?.start) || !ok(win?.end)) return null;
  return win.start <= win.end ? (hm >= win.start && hm < win.end) : (hm >= win.start || hm < win.end);
}
/** 법인별 시간대 표의 줄 — 지도(법인 id → 시간대) + 법인 목록(이름). 등록부에 없는 법인의 줄도 보인다(지울 수 있게 · known:false). 이름 순. */
export function tzRows(map, vcenters = []) {
  const name = new Map((vcenters || []).map((v) => [String(v.id), v.name || String(v.id)]));
  return Object.entries(map && typeof map === 'object' && !Array.isArray(map) ? map : {})
    .map(([corp, tz]) => ({ corp, tz: typeof tz === 'string' ? tz : '', name: name.get(corp) || corp, known: name.has(corp) }))
    .sort((x, y) => x.name.localeCompare(y.name));
}
/** 브라우저가 아는 시간대 이름 목록(자동완성용 — 없으면 빈 목록: 직접 입력은 그대로 된다). */
export function tzNames() {
  try { return typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []; } catch { return []; }
}

export const EXEC_LABEL = { local: '중앙', none: '담당 없음', conflict: '담당 충돌' };

const TONE = {
  changed: 'green', pending: 'gray', running: 'blue', excluded: 'gray', skipped: 'gray',
  sent: 'red', check: 'red', reverted: 'red', 'verify-pending': 'amber', mismatch: 'amber', unreachable: 'amber', failed: 'red',
};
export const stateTone = (state) => TONE[state] || 'gray';
export const ledgerTone = (phase) => (phase === 'verified' ? 'green' : phase === 'planned' ? 'blue' : phase === 'sent' || phase === 'check' ? 'red' : 'gray');
export const execLabel = (exec) => (EXEC_LABEL[exec] || (String(exec || '').startsWith('edge:') ? `법인 엣지 ${String(exec).slice(5)}` : String(exec || '—')));

/** 시각 — 값이 없으면 '—'(0 으로 읽지 않는다). */
export function fmtTs(ts) {
  if (ts == null || ts === '' || !Number.isFinite(Number(ts)) || Number(ts) <= 0) return '—';
  const d = new Date(Number(ts));
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 단계 이름. -1 = 아직 시작 전 · 0 = 시험 변경 · 마지막 = 전체. */
export function waveName(wave, lastWave, waves = []) {
  if (wave == null || wave < 0) return '시작 전';
  if (wave === 0) return '시험 변경';
  const pct = waves[wave - 1];
  return wave >= lastWave ? '전체 단계' : `${wave}단계${pct != null ? `(누적 ${pct}%)` : ''}`;
}

/** 회차 진행 줄 — [{k,label,done,on}] */
export function opSteps(op) {
  const order = ['created', 'prechecked', 'planned', 'wave'];
  const at = order.indexOf(op?.phase);
  const closed = op?.status === 'done' || op?.status === 'cancelled';
  const s = op?.summary || { by: {} };
  const allDone = (s.by?.pending || 0) === 0 && (s.active || 0) === 0 && at >= 3;
  return [
    { k: 'created', label: '① 회차 만들기', done: at >= 0, on: false },
    { k: 'prechecked', label: '② 사전 점검(읽기 전용)', done: at >= 1, on: at === 0 },
    { k: 'planned', label: '③ 새 값 만들기', done: at >= 2, on: at === 1 },
    { k: 'pilot', label: '④ 시험 변경', done: at >= 3 && (op?.wave ?? -1) >= 0, on: at === 2 },
    { k: 'wave', label: '⑤ 단계 확대', done: allDone, on: at === 3 && !allDone },
    { k: 'close', label: '⑥ 검증 · 닫기', done: closed, on: allDone && !closed },
  ];
}

/** 지금 할 일 한 줄(값이 없는 이유를 단정하지 않는다 — 상태만 말한다). */
export function nextHint(op) {
  if (!op) return '';
  if (op.status === 'done') return '닫은 회차입니다.';
  if (op.status === 'cancelled') return '취소한 회차입니다.';
  if (op.running) return '돌고 있습니다 — 멈춤은 새 묶음을 보내지 않을 뿐, 이미 보낸 서버는 끝까지 확인합니다.';
  if (op.approval && !op.approval.approvedAt) return `전체 단계 승인을 기다립니다 — 요청한 사람(${op.approval.requestedBy || '모름'})이 아닌 다른 설정 소유자가 승인해야 합니다.`;
  if (op.phase === 'created') return '사전 점검을 돌리세요 — 로그인 · 승격 가능 여부만 읽고 아무것도 바꾸지 않습니다.';
  if (op.phase === 'prechecked') return '새 값을 만드세요 — 원장에 먼저 기록한 뒤에만 서버로 보냅니다.';
  if (op.phase === 'planned') return '시험 변경을 시작하세요 — 지정한 대수만 바꾸고 검증합니다.';
  const s = op.summary || { by: {} };
  if ((s.by?.pending || 0) > 0) return '다음 단계를 시작할 수 있습니다 — 확인 필요 서버가 있으면 먼저 살펴보세요.';
  if ((s.attention || 0) > 0) return '대기 서버는 없습니다 — 확인 필요 서버를 정리한 뒤 닫으세요.';
  return '모든 서버를 처리했습니다 — 회차를 닫으세요.';
}

/** 규칙 미리보기 — 비밀 문구는 화면에 싣지 않고 ● 로 자리만 보인다. */
export function rulePreview(rule, sample = { name: 'web-prod-0142', ip: '10.20.30.142' }) {
  const host = String(sample.name || '').split('.')[0].replace(/[^A-Za-z0-9-]/g, '');
  const digits = /^\d{1,3}(\.\d{1,3}){3}$/.test(String(sample.ip || '')) ? String(sample.ip).split('.').map((o) => o.padStart(3, '0')).join('') : '';   // 서버(policy.ipDigits)와 같은 계산 — 옥텟을 3자리로 채워 1.23 과 12.3 이 같아지지 않게
  return (rule?.tokens || []).map((t) => {
    if (t.type === 'host') { let p = t.from === 'head' ? host.slice(0, t.n) : host.slice(-t.n); if (t.case === 'upper') p = p.toUpperCase(); else if (t.case === 'lower') p = p.toLowerCase(); return p || '?'; }
    if (t.type === 'ip') return digits ? digits.slice(-t.n) : '?';
    if (t.type === 'fixed') return String(t.text || '');
    return '●●●●';
  }).join('');
}
export const TOKEN_LABEL = { host: '서버 이름', ip: '주소 끝자리', fixed: '고정 문구', secret: '회차 비밀 문구' };
export const DEFAULT_RULE = { tokens: [{ type: 'host', from: 'tail', n: 4, case: 'upper' }, { type: 'fixed', text: '#' }, { type: 'secret' }, { type: 'fixed', text: '-' }, { type: 'ip', n: 3 }] };

/* ── 공통 계정으로 붙는 서버(서버 `runner.waveShared` 의 답 — 값 없음) ── */
export const SPLIT_LABEL = '공통 계정으로 접속하는 서버는 비밀번호만 서버마다 나눈다';
export const SPLIT_HELP = '여러 서버가 함께 쓰는 공통 계정으로 접속하던 서버에는, 바꾸기 직전에 그 서버만의 비밀번호를 따로 둡니다. 공통 계정에서 떼어 내지 않습니다 — 계정 이름 · 쓸 수 있는 기능 · 법인 사용 중지는 그대로이고, 이 서버만 다른 비밀번호로 접속합니다. 나누지 않으면 바꾼 서버가 옛 공통 비밀번호를 거부해 같은 계정을 쓰는 다른 서버의 수집까지 멈출 수 있습니다. 비밀번호가 바뀌지 않은 서버는 공통 비밀번호로 되돌립니다. SSH 키로 접속하는 서버는 그대로 둡니다.';

const named = (names, n) => { const l = (names || []).filter(Boolean).slice(0, 5); return l.length ? `(${l.map((x) => `‘${x}’`).join(' · ')}${n > l.length ? ` 외 ${n - l.length}개` : ''})` : ''; };
const sharedWho = (sh) => `공통 계정${named(sh.names, sh.accounts)}으로 접속하는 서버 ${Number(sh.n).toLocaleString()}대`;
const SPLIT_WHAT = '바꾸기 직전에 그 서버만의 비밀번호를 따로 둡니다. 공통 계정은 그대로 쓰고(계정 이름 · 쓸 수 있는 기능 · 법인 사용 중지도 그대로) 비밀번호만 서버마다 달라집니다. 비밀번호가 바뀌지 않은 서버는 공통 비밀번호로 되돌립니다.';
const stoppedText = (sh) => (sh.stopped > 0 ? ` 그 가운데 ${Number(sh.stopped).toLocaleString()}대는 공통 계정이 정지돼 있어(로그인 거부 등) 지금 공통 비밀번호로는 접속하지 않습니다 — 새 비밀번호가 확인되면 그 서버부터 다시 접속합니다.` : '')
  + (sh.refusedN > 0 ? `${sh.stopped > 0 ? ' 또' : ' 그 가운데'} ${Number(sh.refusedN).toLocaleString()}대는 지금의 공통 비밀번호를 거부해 그 서버만 멈춰 있습니다 — 새 비밀번호가 확인되면 다시 접속하고, 바뀌지 않으면 멈춘 채로 남습니다.` : '');
/**
 * 이 포탈이 나눌 수 없는 자리(서버 `splitShared.elsewhereUse` 의 수) — 시작을 막지 않는다. 세지 못하거나 손이 닿지 않는 곳이라, 0대라고만 보이면 다음 수집에서 공통 계정이 멈춘 뒤에야 안다.
 */
function elsewhereNotes(sh) {
  const k = (n) => Number(n).toLocaleString(); const out = [];
  if (sh.edgeN > 0 && sh.mode !== 'split') out.push(`법인 엣지의 공통 계정 서버는 미리 셀 수 없습니다 — 나누지 않고 바꾸면 그 엣지에서 같은 공통 계정을 쓰는 서버의 수집이 멈출 수 있습니다(이번 단계에서 법인 엣지가 바꾸는 서버 ${k(sh.edgeN)}대).${sh.mode === 'ask' ? ` 새 회차를 만들 때 ‘${SPLIT_LABEL}’ 를 켜면 엣지도 서버마다 비밀번호를 따로 둡니다.` : ''}`);
  if (sh.edgeSame > 0) out.push(`중앙이 바꾸는 서버와 같은 주소를 법인 엣지가 수집하는 등록 서버가 ${k(sh.edgeSame)}대 있습니다. 새 비밀번호는 그 엣지에 전해지지 않습니다 — 엣지가 공통 계정으로 접속하면 그 계정을 쓰는 서버의 수집이 멈출 수 있습니다. 바꾸기 전에 그 엣지에서 이 서버의 수집을 끄고, 바꾼 뒤 새 비밀번호를 넣고 다시 켜세요.`);
  if (sh.hubSame > 0) out.push(`법인 엣지가 바꾸는 서버와 같은 주소를 중앙이 직접 수집하는 등록 서버가 ${k(sh.hubSame)}대 있습니다. 새 비밀번호는 그 등록 서버에 저장되지 않습니다 — 공통 계정으로 접속하면 그 계정을 쓰는 서버의 수집이 멈출 수 있습니다. 바꾸기 전에 그 등록 서버의 수집을 끄고, 바꾼 뒤 새 비밀번호를 넣고 다시 켜세요.`);
  if (sh.unsureN > 0 && (sh.mode === 'split' || sh.mode === 'ask')) out.push(`바꾸는 서버와 주소는 같지만 같은 서버인지 알 수 없는 등록 서버가 ${k(sh.unsureN)}대 있습니다(SSH 포트가 다르거나, 같은 주소를 쓰는 VM 이 둘 이상이거나, 법인이 다르게 적혀 있음). 다른 서버의 비밀번호를 덮지 않으려고 새 비밀번호를 적지 않습니다 — 같은 서버라면 바꾼 뒤 그 등록 서버의 수집이 거부됩니다. 등록된 물리 서버를 대상으로 골라 바꾸거나, 바꾼 뒤 새 비밀번호를 직접 넣으세요. 다른 서버면 그대로 두되, 공통 계정을 쓰는 서버면 바꾼 뒤 서버 접속 화면의 ‘공통 비밀번호로 되돌리기’ 로 이 서버만의 비밀번호를 지우세요.${sh.waitN > 0 ? ` 그 가운데 ${k(sh.waitN)}대는 vCenter 의 첫 수집을 기다리는 중이라 아직 가리지 못했습니다 — VM 목록을 받은 뒤 시작하면 같은 서버로 가려진 곳에는 새 비밀번호를 적습니다.` : ''}`);
  return out;
}
/** 안내에 덧붙일 말(notes) — 본문이 없으면 첫 줄이 본문이 된다. */
const withNotes = (v, sh) => { const notes = elsewhereNotes(sh); return !notes.length ? v : v ? { ...v, notes } : { tone: 'amber', block: false, split: false, text: notes[0], notes: notes.slice(1) }; };
/**
 * 시작 전에 말할 것 — null = 말할 것 없음. `notes` = 덧붙일 말(이 포탈이 나눌 수 없는 자리 — 막지 않는다). `block` 이면 이대로는 시작할 수 없고, `split` 이면 ‘나누고 … 시작’ 단추로만 시작한다.
 *   받는 것은 다음 단계 미리보기 라우트의 `shared` **그대로**다(서버 `runner.waveShared` — 이름을 바꾸면 server/test/pwrotateSplitStart.test.js 의 계약 시험이 잡는다).
 *   나누지 않는 회차(single · nosync)는 막지 않고, 실제로 공통 계정 서버가 있을 때(n > 0)만 말한다(‘서버 0대가 있습니다’ 라고 하지 않는다).
 * @param {null|{n:number, accounts:number, names:string[], stopped:number, heldN:number, heldText:string, edgeN:number, edgeSame:number, hubSame:number, unsureN:number, waitN?:number, mode:'split'|'ask'|'single'|'nosync'}} sh
 */
export const sharedNotice = (sh) => (sh ? withNotes(ownNotice(sh), sh) : null);
function ownNotice(sh) {
  const n = sh.n > 0;
  if (sh.mode === 'single') return n ? { tone: '', block: false, split: false, text: `${sharedWho(sh)}가 있습니다. 단일 비밀번호 회차는 나누지 않습니다 — 같은 계정을 쓰는 서버가 모두 같은 새 값으로 확인되면 회차를 닫을 때 공통 계정의 값을 갱신합니다. 그 전까지는 바꾼 서버가 옛 비밀번호를 거부해 이 계정의 수집이 멈출 수 있습니다.` } : null;
  if (sh.mode === 'nosync') return n ? { tone: 'amber', block: false, split: false, text: `${sharedWho(sh)}가 있습니다. 이 회차는 ‘포탈에 저장된 수집 계정 값도 함께 갱신’ 이 꺼져 있어 나누지 않고, 새 값을 포탈에 저장하지 않습니다 — 바꾼 뒤 옛 비밀번호가 거부되면 그 서버의 수집이 멈추고, 같은 계정을 쓰는 서버 전부의 수집이 멈출 수 있습니다.` } : null;
  if (sh.heldN > 0) return { tone: 'red', block: true, split: false, text: `공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없어 시작할 수 없습니다. ${sh.heldText || ''}`.trim() };
  if (!n) return null;
  if (sh.mode === 'split') return { tone: '', block: false, split: false, text: `${sharedWho(sh)}는 ${SPLIT_WHAT}${stoppedText(sh)}` };
  return { tone: 'amber', block: true, split: true, text: `${sharedWho(sh)}가 이번 단계에 있습니다. 서버마다 다른 비밀번호로 바꾸면 공통 계정의 비밀번호와 맞지 않게 되어, 같은 계정을 쓰는 다른 서버의 수집까지 멈출 수 있습니다. 아래 ‘나누고’ 단추를 누르면 이 회차는 ${SPLIT_WHAT}${stoppedText(sh)}` };
}
/** 승인 상자의 안내 — 같은 판정(sharedNotice)을 **승인하는 사람** 의 말로 옮긴다. 승인자는 나누기를 켤 수 없으므로 막힌 요청이면 다시 요청하는 길을 말한다. `block` 이면 승인해도 시작하지 않는다. */
export const approvalNotice = (sh) => (sh ? withNotes(ownApproval(sh), sh) : null);
function ownApproval(sh) {
  const v = ownNotice(sh);
  if (!v) return null;
  if (v.split) return { tone: 'red', block: true, text: `${sharedWho(sh)}가 이번 단계에 있는데, 이 요청은 비밀번호를 나누지 않는 요청입니다. 승인해도 시작하지 않습니다 — ‘요청 취소’ 를 누른 뒤 ‘나누고’ 단추로 다시 요청하세요.` };
  if (v.block) return { tone: v.tone, block: true, text: `공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없어 지금은 승인해도 시작하지 않습니다. ${sh.heldText || ''}`.trim() };
  return { tone: v.tone, block: false, text: sh.mode === 'split' ? `승인하면 ${v.text}` : v.text };
}

/* ── 정책 준수 현황(판정은 서버 `pwrotate/policyView.js` — 상태 코드와 이름은 시험이 대조한다) ── */
export const POLICY_STATUS = {
  ok: { label: '난수 적용됨', tone: 'green', help: '무작위로 바꾸고 확인한 서버' },
  old: { label: '난수지만 오래됨', tone: 'amber', help: '기준 날수를 넘긴 서버' },
  other: { label: '다른 방식으로 바꿈', tone: 'amber', help: '규칙 조합 · 단일 · 씨앗 파생' },
  none: { label: '변경 기록 없음', tone: 'red', help: '이 포탈이 바꾼 기록이 없는 계정이 있는 서버' },
  unknown: { label: '결과 확인 필요', tone: 'red', help: '바뀌었는지, 바꾼 그 서버가 맞는지 확인되지 않은 서버' },
  rejected: { label: '바꾼 값이 거부됨', tone: 'red', help: '바꾼 비밀번호로 로그인되지 않은 서버(재검증 · 수집)' },
  blocked: { label: '바꿀 통로 없음', tone: 'gray', help: '꺼짐 · Tools 없음 등(사유는 표)' },
};
export const POLICY_KPI = ['ok', 'none', 'other', 'old', 'unknown', 'rejected', 'blocked'];
export const POLICY_METHOD = { random: '무작위', derive: '씨앗 파생', compose: '규칙 조합', single: '단일 비밀번호' };
/** 비율 — 내림이라 한 대라도 남으면 100% 가 되지 않는다. 대상이 없으면 ‘—’. */
export const policyPct = (n, total) => (total > 0 ? `${(Math.floor((n / total) * 1000) / 10).toFixed(1)}%` : '—');
const num = (n) => Number(n).toLocaleString();
/** 세지 못한 것이 있는가 — 목록을 받지 못한 법인(gaps · 옛 응답은 empty) · 읽지 못한 서버 등록부(gaps 의 code ‘registry’ — 법인이 아니라 물리 서버 전체다) · 법인 엣지에만 등록된 iDRAC(edgeOnly). 있으면 ‘100%’ · ‘대상 서버가 없습니다’ 라고 하지 않는다. */
const missingCorps = (d) => (Array.isArray(d?.gaps) ? d.gaps.filter((g) => g.code !== 'stale') : (d?.empty || []).map((name) => ({ corp: '', name, text: '' })));
export const policyUncounted = (d) => missingCorps(d).length > 0 || (d?.edgeOnly?.total || 0) > 0 || (d?.edgeOnly?.waiting || 0) > 0;
export function policyHead(t, d = null) {
  const part = policyUncounted(d);
  if (!(t.total > 0)) return part ? '이 포탈이 셀 수 있는 대상 서버가 없습니다 — 세지 못한 서버는 아래에 적었습니다.' : '이 종류의 대상 서버가 없습니다.';
  const all = part && t.ok === t.total;   // 센 것은 전부 적용됐지만 세지 못한 서버가 있다 — 비율을 적으면 ‘전부 끝났다’ 로 읽힌다
  return `대상 ${num(t.total)}대 가운데 ${num(t.ok)}대${all ? '' : `(${policyPct(t.ok, t.total)})`}에 난수 비밀번호가 적용돼 있습니다.${all ? ' 세지 못한 서버가 있어 비율은 적지 않습니다.' : ''}`;
}
/** 숫자에 없는 것 · 지금 목록이 아닌 것(서버가 준 까닭 그대로) → 안내 줄. */
export function policyNotes(d) {
  const out = []; const names = (l) => l.map((g) => (g.text ? `${g.name}(${g.text})` : g.name)).join(' · ');
  const all = missingCorps(d); const miss = all.filter((g) => g.code !== 'registry'); const old = Array.isArray(d?.gaps) ? d.gaps.filter((g) => g.code === 'stale') : []; const e = d?.edgeOnly;
  if (miss.length) out.push(Array.isArray(d.gaps) ? `위 숫자에 들어 있지 않은 법인: ${names(miss)}` : `이 종류의 서버가 하나도 없는 법인: ${names(miss)} — 아직 수집하지 못했을 수 있어 위 숫자에 들어 있지 않습니다.`);
  for (const g of all) if (g.code === 'registry') out.push(`${g.text} — 어느 법인의 몇 대가 빠졌는지 알 수 없어 법인별 비율도 전부 적용으로 적지 않습니다. 서버 등록부 파일(bm-storage.json)을 되돌리고 포탈을 재시작한 뒤 다시 확인하세요.`);
  if (old.length) out.push(`마지막으로 받은 목록으로 센 법인: ${old.map((g) => g.name).join(' · ')} — 지금 목록과 다를 수 있습니다.`);
  if (e?.total > 0) out.push(`법인 엣지에만 등록된 iDRAC ${num(e.total)}대는 위 숫자에 없습니다: ${(e.corps || []).map((c) => `${c.corpName} ${num(c.n)}대`).join(' · ')} — 이 포탈의 등록부에 없어 여기서 비밀번호를 바꿀 수 없습니다.`);
  if (e?.waiting > 0) out.push(`엣지 ${num(e.waiting)}곳의 iDRAC 목록을 아직 받지 못했습니다 — 엣지에만 등록된 장비가 더 있을 수 있습니다.`);
  return out;
}
/** 법인별 표의 줄 — 엣지에만 등록된 iDRAC 대수(edgeN)를 붙이고, 그것만 있는 법인도 줄로 둔다. partial = 세지 못한 서버가 있는 법인(비율 100% 를 적지 않는다) — 서버 등록부를 못 읽었으면 어느 법인의 서버가 빠졌는지 모르므로 모든 줄이 그렇다. */
export function policyCorpRows(d) {
  const edge = new Map((d?.edgeOnly?.corps || []).map((c) => [c.corpName, c])); const gaps = missingCorps(d); const miss = new Set(gaps.map((g) => g.name)); const blind = gaps.some((g) => g.code === 'registry');
  const rows = (d?.corps || []).map((c) => { const e = edge.get(c.corpName); edge.delete(c.corpName); return { ...c, edgeN: e ? e.n : 0, partial: blind || !!e || miss.has(c.corpName) }; });
  for (const e of edge.values()) rows.push({ corp: e.corp || '', corpName: e.corpName, total: 0, ok: 0, old: 0, other: 0, none: 0, unknown: 0, rejected: 0, blocked: 0, fresh: 0, edgeN: e.n, partial: true });
  return rows;
}
export const policyAge = (changedAt, asOf) => (Number.isFinite(changedAt) && Number.isFinite(asOf) ? Math.max(0, Math.floor((asOf - changedAt) / 86_400_000)) : null);
export const policyAccountText = (a) => `${a.account} — ${POLICY_STATUS[a.status]?.label || a.status}${a.changedAt == null ? '' : ` · ${POLICY_METHOD[a.method] || '방식 모름'} · ${fmtTs(a.changedAt)}`}${a.whyText ? ` — ${a.whyText}` : ''}`;
/** ‘바꿔야 할 서버’ 로 한꺼번에 고를 것 — 통로가 있고 아직 난수가 아니거나 오래된 서버. 결과를 모르는 서버는 먼저 그 회차에서 정리해야 하므로 넣지 않는다. */
export const policyCanPick = (r) => r.channel !== 'none' && ['none', 'other', 'old', 'rejected'].includes(r.status);

/** 폴더 나무 — rows 의 folderPath('/A/B')로 만든다. 노드: { name, path, folders:Map, rows[], total, by{} } */
export function folderTree(rows = []) {
  const mk = (name, path) => ({ name, path, folders: new Map(), rows: [], total: 0, by: {} });
  const root = mk('', '');
  const bump = (n, st) => { n.total += 1; n.by[st] = (n.by[st] || 0) + 1; };
  for (const r of rows) {
    const parts = String(r.folderPath || '').split('/').filter(Boolean).slice(0, 24);
    const st = rowStatus(r).k;
    let node = root; bump(root, st);
    let p = '';
    for (const part of parts) {
      p += `/${part}`;
      if (!node.folders.has(part)) node.folders.set(part, mk(part, p));
      node = node.folders.get(part); bump(node, st);
    }
    node.rows.push(r);
  }
  return root;
}
export function findFolder(root, path) {
  let node = root;
  for (const part of String(path || '').split('/').filter(Boolean)) { node = node?.folders.get(part); if (!node) return null; }
  return node;
}
export function folderRows(node, out = []) {
  if (!node) return out;
  for (const r of node.rows) out.push(r);
  for (const c of node.folders.values()) folderRows(c, out);
  return out;
}

/**
 * 대상 한 줄의 '비밀번호 상태' — 돌고 있는 회차의 상태가 있으면 그것, 없으면 원장 단계.
 * @returns {{k:string, label:string, tone:string}}
 */
export function rowStatus(r, stateLabel = {}) {
  if (r?.op?.state && r.op.state !== 'excluded' && r.op.state !== 'skipped') {
    const st = r.op.state;
    if (st === 'pending') return r.ledger?.phase === 'verified' ? { k: 'queued', label: '다시 변경 대기', tone: 'blue' } : { k: 'queued', label: '변경 대기', tone: 'blue' };
    return { k: st, label: stateLabel[st] || st, tone: stateTone(st) };
  }
  const ph = r?.ledger?.phase;
  if (ph === 'verified') return { k: 'changed', label: '변경 · 검증됨', tone: 'green' };
  if (ph === 'sent' || ph === 'check') return { k: 'check', label: LEDGER_PHASE[ph], tone: 'red' };
  if (ph === 'planned') return { k: 'queued', label: '변경 예정', tone: 'blue' };
  if (r?.channel === 'none') return { k: 'nochannel', label: '통로 없음', tone: 'gray' };
  return { k: 'none', label: '변경 기록 없음', tone: 'gray' };
}
export const FOLDER_COUNT_ORDER = [['changed', '변경됨', 'green'], ['running', '진행 중', 'blue'], ['queued', '대기', 'blue'], ['check', '확인 필요', 'red'], ['none', '기록 없음', 'gray'], ['nochannel', '통로 없음', 'gray']];
/** 폴더 한 줄의 개수 요약 — 그 밖의 상태(불일치 · 닿지 못함 등)는 '미변경' 으로 묶는다. */
export function folderCounts(by = {}) {
  const known = new Set(FOLDER_COUNT_ORDER.map((x) => x[0]));
  const out = FOLDER_COUNT_ORDER.map(([k, label, tone]) => ({ k, label, tone, n: by[k] || 0 }));
  let rest = 0; let att = 0;
  for (const [k, n] of Object.entries(by)) { if (known.has(k)) continue; if (['sent', 'reverted', 'verify-pending', 'failed'].includes(k)) att += n; else rest += n; }
  out.find((x) => x.k === 'check').n += att;
  out.push({ k: 'rest', label: '미변경', tone: 'amber', n: rest });
  return out.filter((x) => x.n > 0);
}

/** 여러 줄 입력 → 추가 대상. 한 줄 = '주소[,이름][,종류][,포트]'. 종류 생략 = bm-linux. */
export function parseExtraLines(text, corp = '') {
  const out = [];
  for (const line of String(text || '').split('\n').slice(0, 5000)) {
    const cols = line.split(',').map((x) => x.trim());
    if (!cols[0]) continue;
    const kind = /win/i.test(cols[2] || '') ? 'bm-windows' : 'bm-linux';
    out.push({ host: cols[0], name: cols[1] || cols[0], kind, port: kind === 'bm-linux' ? (cols[3] || 22) : '', corp });   // 물리 Windows 는 WinRM(포트는 설정 탭) — 여기 포트를 보내지 않는다
  }
  return out;
}
