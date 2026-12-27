/**
 * 서버 관리자 비밀번호 일괄 변경 — 화면 문구 · 판정(순수 · React 없음. v3.92).
 *   상태 이름 · 사유 문구는 서버(/admin/pwrotate/status 의 labels)가 준다 — 여기서 같은 표를 다시 만들지 않는다.
 *   여기는 화면만의 판정(색 · 다음에 할 일 · 폴더 나무 · 규칙 미리보기)만 둔다.
 */
export const PW_TABS = [
  ['run', '진행'], ['new', '새 회차'], ['folder', 'VM 폴더'], ['targets', '대상'],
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
  unchanged: '예정 값 버림(미변경)', 'manual-unchanged': '사람이 미변경으로 정리', reverted: '예정 값 버림(이전 값으로 되돌림)', closed: '예정 값 버림(회차를 닫음)', 'plan-replaced': '예정 값 버림(다른 회차가 새 값을 만듦)',
  'viewed-cur': '현재 값 열람', 'viewed-prev': '이전 값 열람', 'viewed-plan': '변경 예정 값 열람', 'viewed-dropped': '버린 예정 값 열람',
  'viewed-cur-failed': '현재 값 열람 실패', 'viewed-prev-failed': '이전 값 열람 실패', 'viewed-plan-failed': '변경 예정 값 열람 실패', 'viewed-dropped-failed': '버린 예정 값 열람 실패',
  'offsite-export': '포탈 밖 사본 만들기', 'prev-seal-failed': '이전 값을 봉인하지 못함', 'prev-other-key': '이전 값을 다른 키로 봉인함', 'reverify-reject': '재검증에서 현재 값이 거부됨',
  'cur-replaced': '현재 값을 로그인에 실제 쓴 값으로 바꿈(밀려난 값은 이력에 봉인돼 있으나 화면에서 열람하지 못함)',
  'cur-reject': '원장의 현재 값이 서버에서 거부됨(거부 표지를 남김)',
  'cur-moved': '다른 주소 · 장비에서 확인한 현재 값을 이력으로 내림(값은 봉인돼 있으나 화면에서 열람하지 못함)',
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

/**
 * 서버별 목록을 다시 읽을 때를 아는 글자 — 4초 폴링이 '도는 중' 을 한 번도 못 본 채 끝난 실행(몇 대짜리 시험) · 다시 대기로 · 정리 뒤에도 바뀐다(v3.93 점검 ⑤-3 재현: 표가 '진행 중' 으로 남았다).
 *   대수만으로는 모자란다 — 점검은 통과해도 '대기', 재검증은 통과해도 '변경됨' 이다: 회차의 고친 시각을 함께 본다(76회차 R76W-2 재현: 위 상자는 ‘점검한 서버 2 / 2대’ 인데 표는 계속 ‘—’).
 *   도는 동안은 빈 글자로 고정한다(2만 줄 목록을 4초마다 읽지 않는다).
 */
export const rowsSig = (op) => (op?.running ? '' : JSON.stringify([op?.updatedAt ?? null, op?.summary?.by || {}]));

const TONE = {
  changed: 'green', pending: 'gray', running: 'blue', excluded: 'gray', skipped: 'gray',
  sent: 'red', check: 'red', reverted: 'red', 'verify-pending': 'amber', mismatch: 'amber', unreachable: 'amber', failed: 'red',
};
export const stateTone = (state) => TONE[state] || 'gray';
export const ledgerTone = (phase) => (phase === 'verified' ? 'green' : phase === 'planned' ? 'blue' : phase === 'sent' || phase === 'check' ? 'red' : 'gray');
/**
 * ‘다시 대기로’ 를 고를 수 있는 행 — 서버 `runner.retryTargets` 와 같은 조건(77회차: 사전 점검이 안 맞았을 뿐인 대기 서버는 이미 대기다 — 고르게 해 놓고 0대였다. 그 서버는 다시 점검한다).
 *   단계가 뺀 서버도 된다: 주소를 되돌렸거나(75회차 R75L-2) 잡고 있던 다른 회차가 끝났으면 이 회차에서 이어 한다.
 */
export const canRetry = (r) => ['unreachable', 'failed', 'mismatch'].includes(r.rawState) || (r.rawState === 'excluded' && ['endpoint-moved', 'target-gone', 'in-other-op'].includes(r.reason));
/** 사전 점검에 넣을 수 있는 행 — 서버 `runner.startPrecheck` 와 같은 조건(대기 가운데 아직 통과하지 못한 것 — 그새 다른 회차가 잡은 서버(taken)는 빼고). */
export const canPrecheck = (r) => r.rawState === 'pending' && (!r.prechecked || r.preState !== 'pending') && !r.taken;
/** 표에서 고른 행 가운데 그 단추로 **지금** 할 수 있는 것의 열쇠(77회차 R77W-4 — 고른 서버만 점검하면 체크 칸은 사라지는데 단추는 ‘고른 2대’ 그대로였고, 누르면 0대였다). */
export const pickedFor = (rows, picked, can) => (rows || []).filter((r) => picked.has(r.key) && can(r)).map((r) => r.key);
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

/**
 * 지금 단계 — 단계는 법인마다 따로 나아가므로 법인들의 '마지막으로 넣은 단계' 범위로 보인다(마지막에 시작한 단계 번호 하나로 보이면 법인을 골라 시작할 때 거꾸로 간다).
 *   74회차: 단계에 넣은 서버가 모두 빠졌으면(접속 주소 · 장비가 바뀜 · 허용 시간 밖 · 다시 대기로) 서버의 셈은 -1 이다 — 이미 시작한 회차를 '시작 전' 이라고 하지 않는다(목록은 '시험 변경' 이라고 한다).
 */
export function stageText(op) {
  const st = op.stages; const name = (w) => waveName(w, op.lastWave, op.settings.waves);
  if (!st || st.max == null) return name(op.wave);
  if (st.max < 0 && op.wave >= 0) return `${name(op.wave)}(넣은 서버가 모두 빠짐)`;
  return st.mixed && st.min !== st.max ? `${name(st.min)} ~ ${name(st.max)}(법인마다 다름)` : name(st.max);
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

/** 닫기 확인 창의 '지우는 기존 후보' 아래 글 — 결과를 모르는 서버에 들어갈 때 쓴 값은 남긴다(서버 `ops.dropCands`). */
export const candsHint = (kept) => (kept > 0 ? `이 회차에 넣은 후보 값 — 결과 모르는 서버에 들어갈 때 쓴 값 ${kept.toLocaleString()}개는 그 서버를 정리할 때까지 남깁니다` : '이 회차에 넣은 후보 값');
/** 닫은 회차에 남은 서버 안내. ‘다른 회차가 바꾸지 않는다’ 는 이 회차가 실제로 잡고 있는 서버(`op.holds`)에만 맞는 말이다 — 되돌린 서버 · 재검증에서 거부된 서버는 다른 회차가 바꿀 수 있다. */
export function closedLeftText({ left, holds = 0, unknown = 0 }) {
  if (!(left > 0)) return '';
  const held = Math.min(left, Number(holds) || 0); const free = left - held;
  const a = held ? ` ${free ? `그 가운데 ${held.toLocaleString()}대는 ` : ''}정리하기 전에는 다른 회차가 비밀번호를 바꾸지 않습니다 — ${unknown ? '‘결과 모르는 서버 검증’ 을 누르거나, ' : ''}서버에서 직접 확인한 뒤 아래 표에서 ‘미변경으로…’ 로 정리하세요.` : '';
  const b = free ? ` ${held ? `나머지 ${free.toLocaleString()}대는 ` : ''}서버에서 직접 확인하세요 — 비밀번호는 새 회차에서 바꿀 수 있습니다.` : '';
  return `결과를 모르거나 확인이 필요한 채로 닫은 서버가 ${left.toLocaleString()}대 있습니다.${a}${b}`;
}
/** 다른 회차가 보낸 새 값의 결과를 몰라 이 회차가 손대지 않는 서버(77회차 R77W-1 — 서버가 준 `op.held` · by 는 따옴표까지 붙은 회차 이름). 없으면 빈 글자. */
export function heldText(held) {
  if (!(held?.servers > 0)) return '';
  const by = (held.by || []).filter(Boolean); const more = (held.ops || 0) - by.length;
  return `${held.servers.toLocaleString()}대는 다른 회차${by.length ? `(${by.join(' · ')}${more > 0 ? ` 외 ${more}개` : ''})` : ''}가 보낸 새 비밀번호의 결과를 아직 모릅니다 — 그 회차에서 먼저 검증하거나 ‘미변경으로…’ 로 정리한 뒤, 점검하지 못한 서버는 다시 점검하세요.`;
}

/**
 * 지금 할 일 한 줄(값이 없는 이유를 단정하지 않는다 — 상태만 말한다).
 *  noneReady = 대기 서버는 있는데 지금 넣을 수 있는 서버가 없다(75회차 R75M-2 — ‘다시 대기로’ 돌린 서버는 다시 점검하고 새 값을 만들어야 들어가는데 '다음 단계를 시작할 수 있습니다' 라고 했다).
 */
export function nextHint(op, noneReady = false) {
  if (!op) return '';
  if (op.status === 'done') return '닫은 회차입니다.';
  if (op.status === 'cancelled') return '취소한 회차입니다.';
  if (op.running) return '돌고 있습니다 — 멈춤은 새 묶음을 보내지 않을 뿐, 이미 보낸 서버는 끝까지 확인합니다.';
  if (op.approval && !op.approval.approvedAt) return `전체 단계 승인을 기다립니다 — 요청한 사람(${op.approval.requestedBy || '모름'})이 아닌 다른 설정 소유자가 승인해야 합니다.`;
  // 77회차: 대기 서버가 0대인데 '사전 점검을 돌리세요' 라고 했다(누르면 400). 뺀 까닭이 풀리면 다시 넣는 길은 ‘다시 대기로’ 다
  const back = Number(op.backable) || 0; const backText = back ? `뺀 ${back.toLocaleString()}대는 까닭(다른 회차가 잡음 · 주소나 장비가 바뀜 · 목록에 없음)이 풀린 뒤 표에서 골라 ‘다시 대기로’ 를 누르세요` : '';
  if (op.phase === 'created' && op.waiting === 0) return `점검할 서버가 없습니다 — ${backText || '서버마다의 까닭은 표의 사유 칸에 있습니다. 이 회차는 닫으세요'}.`;
  if (op.phase === 'created') return '사전 점검을 돌리세요 — 로그인 · 승격 가능 여부만 읽고 아무것도 바꾸지 않습니다.';
  // 77회차 R77W-5: 통과한 서버가 없는데 '새 값을 만드세요' 라고 했다(누르면 거절된다)
  const held = [heldText(op.held), op.taken > 0 ? `${op.taken.toLocaleString()}대는 다른 회차가 잡고 있습니다 — 그 회차가 끝난 뒤 다시 점검하세요.` : ''].filter(Boolean).join(' ');
  const none = (op.phase === 'prechecked' && op.ready === 0) || (op.phase === 'planned' && noneReady && !((op.summary?.by?.pending || 0) > 0));   // 새 값을 만든 뒤 다시 점검해 모두 걸렸으면 ‘시험 변경을 시작하세요’ 도 거절된다
  if (none && held) return `지금 새 값을 만들 서버가 없습니다. ${held}`;
  if (none && back && op.waiting === 0) return `지금 새 값을 만들 서버가 없습니다 — ${backText}.`;
  // 통과한 서버가 전부 같은 작전에서 이미 끝나 건너뛴 회차는 점검에 실패한 것이 아니다 — 점검에서 걸린 서버가 있을 때만 그렇게 말한다(없으면 아래의 '닫으세요' 로)
  const by = op.summary?.by; const skipped = by?.skipped || 0;
  if (none && (!by || ['pending', 'mismatch', 'unreachable', 'failed', 'excluded'].some((k) => by[k] > 0))) return `${skipped ? '나머지 서버는 사전 점검을 통과하지 못했습니다' : '사전 점검을 통과한 서버가 없습니다'} — 사유 칸의 원인(연결 · vCenter · 맡은 곳)을 고친 뒤 다시 점검하세요. 후보 비밀번호가 맞지 않은 것이면 이 회차를 닫고 맞는 후보로 새 회차를 만드세요.`;
  if (op.phase === 'prechecked' && !none) return `새 값을 만드세요 — 원장에 먼저 기록한 뒤에만 서버로 보냅니다.${held ? ` ${held}` : ''}`;
  if (op.phase === 'planned' && !noneReady) return '시험 변경을 시작하세요 — 지정한 대수만 바꾸고 검증합니다.';
  const s = op.summary || { by: {} };
  if ((s.by?.sent || 0) > 0) return `결과를 모르는 서버가 ${s.by.sent.toLocaleString()}대 있습니다 — ‘결과 모르는 서버 검증’ 을 누르세요. 그래도 정해지지 않으면 서버에서 직접 확인한 뒤 ‘미변경으로…’ 로 정리하세요${(s.by?.pending || 0) > 0 ? '(그 전에는 다음 단계를 시작할 수 없습니다)' : ''}.`;
  if ((s.by?.pending || 0) > 0 && noneReady) return `대기 서버가 있지만 지금 넣을 수 있는 서버는 없습니다 — ② 사전 점검을 통과하고 ③ 새 값이 만들어진 서버만 들어갑니다.${held ? ` ${held}` : ''}`;
  if ((s.by?.pending || 0) > 0) return '다음 단계를 시작할 수 있습니다 — 확인 필요 서버가 있으면 먼저 살펴보세요.';
  if ((s.attention || 0) > 0) return '대기 서버는 없습니다 — 확인 필요 서버를 정리한 뒤 닫으세요.';
  return back ? `대기 서버는 없습니다 — ${backText}. 그대로 두려면 회차를 닫으세요.` : '모든 서버를 처리했습니다 — 회차를 닫으세요.';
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
 * 새로 만든 값이 지금 값과 같은지 견주지 못한 수의 말(값 없음). 까닭은 여럿이다(서버 `ledger.sameAsCurrent`) — '읽지 못해' 하나로 단정하지 않는다(73회차 R73W-1: 원장에서 잘 열리는 값인데 읽지 못했다고 했다).
 */
export const uncomparedText = (n) => (n > 0 ? `지금 값과 같은지 견주지 못한 값이 ${n}개 있습니다 — 원장의 현재 값을 읽지 못했거나, 지금 그 서버의 값이라고 볼 수 없습니다(거부됨 · 다른 값으로 로그인함 · 확인한 뒤 주소나 장비가 바뀜).` : '');

/**
 * 대상 한 줄의 '비밀번호 상태' — 돌고 있는 회차의 상태가 있으면 그것, 없으면 원장 단계.
 * @returns {{k:string, label:string, tone:string}}
 */
export function rowStatus(r, stateLabel = {}) {
  if (r?.op?.state && r.op.state !== 'excluded' && r.op.state !== 'skipped') {
    const st = r.op.state;
    if (st === 'pending') return r.ledger?.phase === 'verified' ? { k: 'queued', label: '다시 변경 대기', tone: 'blue' } : { k: 'queued', label: '변경 대기', tone: 'blue' };
    if (!(st === 'changed' && r.ledger?.phase === 'verified' && r.ledger.moved)) return { k: st, label: stateLabel[st] || st, tone: stateTone(st) };   // 회차가 열려 있어도 바꾼 뒤 주소 · 장비가 바뀌었으면 '변경됨' 이 아니다(73회차 R73W-5 — 닫아야 보였다)
  }
  const ph = r?.ledger?.phase;
  if (ph === 'verified' && r.ledger.moved) return { k: 'none', label: `${r.ledger.moved === 'device' ? '서버' : '주소'} 바뀜 · 다시 확인`, tone: 'amber' };   // 앞 주소 · 앞 장비에서 확인한 값이다(72회차 R72S-2 · 73회차 R73S-1)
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
