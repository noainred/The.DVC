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
export const LEDGER_PHASE = { none: '변경 기록 없음', planned: '변경 예정', sent: '보냄 · 결과 모름', check: '확인 필요', verified: '검증됨' };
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
/** 서버 한 줄의 사유(순수). waiting = 아직 바꾸지 않은 대기 줄 — 거기 남은 사유는 **지난 시작에서 보내지 않은 까닭**이라 때를 밝힌다(담당 엣지를 안 뒤에도 ‘아직 확인하지 못함’ 이라고만 했다 — 7차 재현). 다음 시작에 들어가면 사라진다. */
export const rowWhy = (labels, code, waiting = false) => (code && waiting ? `지난 시작에서 보내지 않음: ${reasonLabel(labels, code)}` : reasonLabel(labels, code));

/** 원장 이력의 사건 이름(서버 `ledger.js` 가 ledger_hist.event 에 쓰는 값 전부 — 시험이 소스와 대조한다). 표에 없는 사건은 영문 코드 대신 '기타 기록'. */
export const HIST_EVENT = {
  planned: '변경 예정 기록', sent: '서버로 보냄', 'not-sent': '보내지 않음(보냄 표시 되돌림)', 'not-changed': '보냈지만 바뀌지 않은 것을 확인함(예정 값은 그대로)', verified: '검증됨(현재 값이 됨)', check: '확인 필요', 'verify-pending': '검증 대기',
  unchanged: '예정 값 버림(미변경)', 'manual-unchanged': '사람이 미변경으로 정리', reverted: '예정 값 버림(이전 값으로 되돌림)', closed: '예정 값 버림(회차를 닫음)',
  'viewed-cur': '현재 값 열람', 'viewed-prev': '이전 값 열람', 'viewed-plan': '변경 예정 값 열람', 'viewed-dropped': '버린 · 밀려난 값 열람',
  'viewed-cur-failed': '현재 값 열람 실패', 'viewed-prev-failed': '이전 값 열람 실패', 'viewed-plan-failed': '변경 예정 값 열람 실패', 'viewed-dropped-failed': '버린 · 밀려난 값 열람 실패',
  'offsite-export': '포탈 밖 사본 만들기', 'prev-seal-failed': '이전 값을 봉인하지 못함', 'prev-other-key': '이전 값을 다른 키로 봉인함', 'reverify-reject': '재검증에서 현재 값이 거부됨',
  'cur-replaced': '현재 값을 로그인에 실제 쓴 값으로 바꿈(밀려난 값은 ‘버린 · 밀려난 값’ 에서 열람)', known: '점검에서 통한 값 기록(원장의 현재 값은 그대로)',
  'cur-reject': '원장의 현재 값이 서버의 비밀번호와 맞지 않음(거부됐거나 해시가 다름 — 거부 표지를 남김)', 'cur-elsewhere': '같은 서버의 다른 등록 · 통로에서 다른 비밀번호가 확인됨', 'cur-doubt': '같은 서버일 수 있는 다른 등록 · 통로에서 바뀜(이 값도 옛 값일 수 있음)',
  'cur-other-server': '원장의 현재 값이 다른 서버의 것으로 보임(이 번호의 등록 주소가 바뀐 적이 있음)',
};
export const histLabel = (event) => HIST_EVENT[event] || '기타 기록';

/**
 * 진행 탭이 보일 회차(순수) — **사람이 고른(또는 굳힌) 회차가 먼저**이고, 없을 때만 기본 선택(닫히지 않은 첫 회차 → 없으면 목록의 첫 회차).
 *   기본 선택은 **처음 한 번만** 쓴다 — 그대로 두면 목록이 갱신될 때마다 움직이므로(보던 회차를 닫으면 다음 열린 회차로 · 다른 사람이 만들면 그 회차로) 화면이 곧바로 아래 `holdOp` 로 굳힌다(v3.141 F-2).
 *   닫기 · 취소 · 다시 판정 확인 창을 여는 순간의 고정(v3.118 2차 R1)도 그대로 둔다.
 *   **목록에 없는 `sel` 은 기본 선택으로 떨어뜨린다**(4차 I1 — 예전에는 그대로 돌려줘, 사라진 회차의 조회(404)가 주기마다 이어졌다). 닫은 회차는 목록에 남으므로 R1 은 그대로다.
 *   예외는 하나 — 방금 만든 회차(`fresh`): 목록은 주기 조회라 아직 없을 수 있다. 그 id 와 같을 때만 목록에 없어도 돌려준다.
 */
export function pickOp(sel, ops, fresh = '') {
  const list = Array.isArray(ops) ? ops : [];
  if (sel && (sel === fresh || list.some((o) => o && o.id === sel))) return sel;
  return list.find((o) => o && o.status !== 'done' && o.status !== 'cancelled')?.id || list[0]?.id || '';
}
/**
 * 지금 보이는 회차(`cur`)를 고른 것으로 굳힌다(순수 · v3.141 F-2 — 재현: 줄을 누르지 않고 보던 회차가 다른 사람이 회차를 만들자 말없이 그 회차로 바뀌었고,
 *   같은 자리의 ‘시험 변경 시작’ 이 남의 회차 서버의 비밀번호를 바꿨다). 이미 고른 회차면 null(할 일 없음).
 *   `moved` 는 고른 회차가 목록에서 사라져 기본 선택으로 옮겨 온 때만 참이다 — 화면이 그 사실을 말하고, 회차 상자가 새로 만들어져 OTP 칸이 빈다.
 * @returns {{sel:string, moved:boolean}|null}
 */
export function holdOp(sel, cur) {
  if (!cur || cur === sel) return null;
  return { sel: cur, moved: !!sel };
}
/** 닫은 뒤에도 사람이 살펴봐야 하는 서버의 수(순수) — 결과 모름(변경 보냄 · 검증 대기)과 확인 필요(인증 거부 · 되돌림). 서버 `CLOSE_LEFT_STATES` 와 같은 넷이다. */
export const leftOf = (summary) => ['sent', 'verify-pending', 'check', 'reverted'].reduce((n, k) => n + (Number(summary?.by?.[k]) || 0), 0);
/** 닫기 확인 창의 저장 계정 줄에 **보태는** 글 — 서버가 준 `store`(credsync.js storeUse)마다. 앞 문장(시안)은 창에 있다. 없는 칸('' = 저장처가 없는 종류 · 데모)이면 보태지 않는다. */
export const CLOSE_STORE = {
  single: '서버마다 저장된 비밀번호는 바꿀 때 갱신합니다.',
  each: '이 회차는 서버마다 다른 값이라 여러 서버가 함께 쓰는 저장 계정은 갱신하지 않습니다 — 서버마다 저장된 비밀번호는 바꿀 때 갱신합니다.',
  off: '이 회차는 저장 계정을 갱신하지 않습니다(설정의 ‘포탈에 저장된 수집 계정 값도 함께 갱신’ 을 끄고 만든 회차) — 바꾼 서버의 수집 계정은 직접 고치세요.',
};
/** 닫은 회차에 ‘공통 계정 다시 판정…’ 단추가 없는 까닭 — 서버가 준 `rejudgeNo`(ops.js rejudgeOf)마다. 없는 칸('' = 그 종류의 저장처는 닫을 때만 갱신한다)의 글은 상자에 있다. */
export const REJUDGE_NONE = {
  each: '포탈에 저장된 공통 계정은 단일 비밀번호 회차에서만 갱신합니다 — 이 작전에는 서버마다 다른 값을 쓴 회차가 있어 다시 판정으로는 갱신되지 않습니다.',
  off: '이 작전의 회차는 저장 계정을 갱신하지 않도록 만들었습니다(설정의 ‘포탈에 저장된 수집 계정 값도 함께 갱신’ 끔) — 다시 판정으로도 갱신되지 않습니다.',
};
/** 회차 목록에 보이는 **닫힌**(닫음 · 취소) 회차의 수 — 열린 회차와 확인할 서버가 남은 회차는 이 상한에 잘리지 않는다. */
export const SHUT_MAX = 50;
/**
 * 회차 목록의 줄(순수 · v3.141 3차 YE-5 재현: 닫힌 회차가 쌓이자 오래된 **열린** 회차가 상한에 잘려 목록에서 사라졌다 — 서버가 남았는데 이어 할 길이 보이지 않았다).
 *   열린 회차가 먼저고, 상한은 닫힌 회차에만 건다(확인할 서버가 남은 것은 그 밖에 있어도 보인다 — 닫은 뒤에도 검증 · 미변경 정리를 할 수 있고, 서버도 그런 회차는 아무리 오래돼도 목록에서 빼지 않는다). `order` = 표가 알려 준 지금 차례(제목을 눌러 정렬한 뒤의 회차 id) — 그 차례에서 앞의 닫힌 회차만 남긴다.
 *   줄은 모두 표에 넘기고 숨길 줄(`hide`)만 알린다: 먼저 잘라 넘기면 정렬해도 '앞 50개를 정렬한 표' 가 된다(STable 의 규칙).
 * @returns {{rows:object[], hide:Set<string>, note:string}} note = 숨긴 줄이 있을 때의 한 줄
 */
export function opList(ops, order = null) {
  const isShut = (o) => o.status === 'done' || o.status === 'cancelled';
  const shut = ops.filter(isShut); const ids = new Set(shut.map((o) => o.id)); const keep = new Set(shut.filter((o) => leftOf(o.summary)).map((o) => o.id));
  const rows = [...ops.filter((o) => !isShut(o)), ...shut];
  const hide = new Set((order || rows.map((o) => o.id)).filter((id) => ids.has(id)).slice(SHUT_MAX).filter((id) => !keep.has(id)));
  return { rows, hide, note: hide.size ? `닫힌 회차(취소 포함)는 지금 순서의 앞 ${SHUT_MAX}개만 보입니다. 열린 회차와 확인할 서버가 남은 회차는 모두 보입니다.` : '' };
}
/** `moved` 일 때 그 회차 상자 위의 한 줄. */
export const MOVED_TEXT = '보던 회차를 목록에서 찾지 못해 다른 회차를 보이고 있습니다 — 아래 단추는 지금 보이는 이 회차에만 적용됩니다.';

/**
 * 진행 탭의 주소에 실린 회차(순수 · v3.141 F-29) — `#/tools/pwrotate/run/<회차 id>`. 새로고침해도 보던 회차가 남고, 승인할 사람에게 그 주소로 알릴 수 있다.
 *   회차 id 에 쓰는 글자(영문 · 숫자 · '-' · '_')만 64자까지 읽는다 — 주소의 글자를 조회 경로에 그대로 넣지 않는다(뒤에 붙은 문장 부호는 버린다).
 */
export const hashOp = (hash) => /^#\/?tools\/pwrotate\/run\/([A-Za-z0-9_-]{1,64})/.exec(String(hash || ''))?.[1] || '';
/** 진행 탭을 가리키는 주소인가 — 탭을 적지 않은 주소(`#/tools/pwrotate` — 메뉴에서 이 도구를 다시 누름)도 진행 탭이다. */
export const isRunHash = (hash) => /^#\/?tools\/pwrotate(\/?$|\/run(\/|$))/.test(String(hash || ''));
export const runHash = (id) => `#/tools/pwrotate/run${id ? `/${id}` : ''}`;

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
/**
 * 표의 '확인 필요' 수(순수) — 서버가 합한 수(`summary.attention`)에서 **후보 불일치를 뺀다**(v3.141 2차 E-8 재현: 불일치가 ‘확인 필요’ 와 ‘후보 불일치’ 두 열에 들어 8대가 9대로 읽혔고, 단계를 넘길 때 묻는 수와도 달랐다).
 *   불일치는 아무것도 바꾸지 않은 서버라 화면이 따로 적는다.
 */
export const attentionOf = (summary) => Math.max(0, (Number(summary?.attention) || 0) - (Number(summary?.by?.mismatch) || 0));
/** 위 수가 무엇을 합한 것인지 — 상태 목록은 서버가 준 것(`status.attention`)으로 푼다(두 벌로 적지 않는다). 목록을 못 받았으면 빈 글자. */
export function attentionHelp(status) {
  const list = Array.isArray(status?.attention) ? status.attention : [];
  const name = (s) => status?.labels?.state?.[s] || s;
  const names = list.filter((s) => s && s !== 'mismatch').map(name);
  return names.length ? `사람이 살펴봐야 하는 서버 수 — ${names.join(' · ')} 을(를) 합한 수입니다.${list.includes('mismatch') ? ` ${name('mismatch')}는 바꾸지 않은 서버라 따로 셉니다.` : ''}` : '';
}
/** 원장의 현재 값이 그 서버에서 거부된 표지(`stale` — 재검증 또는 뒤 회차의 사전 점검에서). 대상 · 폴더 · 원장 탭이 같은 말을 쓴다. */
export const STALE_LABEL = '원장 값 거부됨';
export const STALE_HELP = '원장의 현재 값이 이 서버의 비밀번호와 맞지 않았습니다(재검증이나 다음 회차의 사전 점검에서 거부됐거나 해시가 달랐습니다) — 변경 뒤 값이 다시 바뀌었거나 서버의 로그인 방식 설정이 바뀌었을 수 있습니다. 다음 회차는 이 서버를 건너뛰지 않습니다.';
/** 같은 표지이지만 거부된 것이 아닌 것(서버 `staleWhy: 'elsewhere'` — v3.141 3차): 이 계정의 비밀번호를 같은 서버의 다른 등록 · 통로에서 바꿨거나, 그쪽 회차가 사람이 바꾼 값으로 들어갔다(6B-5).
 * ‘재검증’ 으로 사라진다고 말하지 않는다: 다른 줄이 **바꾼** 것이 근거이면 재검증은 이 값을 보내지 않아 되돌려 놓아도 그대로다(8차 8A-5 재현). 다시 바꾸는 길은 두 경우 모두 통한다. */
export const ELSE_LABEL = '다른 등록에서 바뀜';
export const ELSE_HELP = '같은 서버의 다른 등록이나 다른 통로에서 이 계정이 다른 비밀번호로 확인됐습니다 — 지금 값은 그쪽 원장에 있습니다. 그쪽에 없으면 포탈 밖에서 바꾼 것입니다. 이 줄을 새 회차에 넣어 이 계정을 다시 바꾸면 이 표시가 사라집니다.';
/** 이 번호가 전에 가리키던 **다른 서버의** 값(서버 `staleWhy: 'other-server'` — 앞 판이 적은 원장에만 있다). 포탈은 이 값을 스스로 쓰지 않는다. */
export const OTHER_LABEL = '다른 서버의 값';
export const OTHER_HELP = '이 등록의 주소가 바뀐 적이 있어, 원장의 현재 값이 앞에 등록돼 있던 서버의 비밀번호로 보입니다 — 포탈은 이 값을 지금 서버에 넣지 않습니다. 지금 서버의 비밀번호를 후보로 넣어 바꾸면 새 값으로 바뀝니다.';
/** 옛 값이라고 할 수는 없는 것(서버 `maybe` — v3.141): 같은 서버일 수 있는 다른 등록 · 통로에서 이 계정을 바꿨다 — 전에 같은 서버였는데 주소가 달라졌거나 목록에서 사라졌다 · 주소는 같은데 이름 · 포트 · 담당 엣지가 다르다. */
export const MAYBE_LABEL = '바뀌었을 수 있음';
export const MAYBE_HELP = '이 서버와 같은 서버일 수 있는 다른 등록이나 다른 통로에서 이 계정의 비밀번호를 바꿨습니다. 전에는 같은 서버였지만 주소가 달라졌거나 목록에서 사라졌거나, 주소는 같은데 이름 · 포트 · 담당 엣지가 달라 같은 서버인지 알 수 없습니다 — 다음 점검이나 재검증에서 이 값으로 로그인되면 이 표시는 사라집니다.';
/** 원장의 현재 값이 지금 서버의 값이 아닐 수 있는 까닭(순수 · 없으면 '') — 낡음 표지 · 뒤에 보낸 새 값의 결과를 모름. 값을 연 창과 씨앗 재계산이 함께 쓴다(3차 ZE-4: 표에는 배지가 있는데 연 창은 ‘현재 값’ 이라고만 했다). */
export const curDoubt = (r) => (r?.stale ? staleTag(r).now : ['sent', 'check'].includes(r?.phase) ? '그 뒤 새 값을 보냈으나 서버에 들어갔는지 아직 모릅니다' : r?.maybe ? staleTag(r).now : '');
/** `stale`(또는 `maybe`)인 줄의 표지 — 대상 · 폴더 · 원장 탭이 함께 쓴다. 까닭을 모르면 거부된 것이다(그 칸이 없는 판). `now` = 원장 값을 보일 때 그 값이 지금 서버의 값이 아닐 수 있는 까닭. */
export const staleTag = (r) => (!r?.stale && r?.maybe ? { label: MAYBE_LABEL, tone: 'amber', help: MAYBE_HELP, now: '그 뒤 같은 서버일 수 있는 다른 등록 · 통로에서 바뀌었습니다(같은 서버인지는 모릅니다)' }
  : r?.staleWhy === 'elsewhere' ? { label: ELSE_LABEL, tone: 'amber', help: ELSE_HELP, now: '그 뒤 같은 서버의 다른 등록 · 통로에서 다른 비밀번호가 확인됐습니다' }
    : r?.staleWhy === 'other-server' ? { label: OTHER_LABEL, tone: 'amber', help: OTHER_HELP, now: '이 번호가 전에 가리키던 다른 서버의 값으로 보입니다' }
      : { label: STALE_LABEL, tone: 'red', help: STALE_HELP, now: '이 서버에서 거부됐습니다' });
/** 원장 한 줄의 단계를 화면에서 세는 열쇠 — 검증됐던 현재 값이 나중에 거부된 줄(`stale`)은 '검증됨' 이 아니라 '확인 필요' 로 센다(v3.141). */
export const ledgerCountPhase = (r) => (r?.phase === 'verified' && r.stale ? 'check' : r?.phase || '');
/** 서버 메모 안의 UTC 시각 글자(`2026-12-22T12:40Z` — 재검증 통과 · 재검증하지 못함)를 화면의 다른 시각과 같은 꼴(브라우저 현지 시각)로 바꾼다. 날짜가 아닌 글자는 그대로 둔다. */
export function localizeStamps(text) {
  return String(text || '').replace(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z/g, (m, iso) => { const ts = Date.parse(`${iso}:00Z`); return Number.isFinite(ts) ? fmtTs(ts) : m; });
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
  // 시험이 아직 도는 중이거나 멈춘 채다 — 끝났다는 ✓ 를 붙이지 않고 진행 중으로 보인다(v3.141 F-21 재현: 시험이 도는 동안 '✓ ④ 시험 변경')
  const pilotOpen = at >= 3 && op?.wave === 0 && (op.running === true || op.status === 'paused');
  const allDone = (s.by?.pending || 0) === 0 && (s.active || 0) === 0 && at >= 3 && !pilotOpen;
  return [
    { k: 'created', label: '① 회차 만들기', done: at >= 0, on: false },
    { k: 'prechecked', label: '② 사전 점검(읽기 전용)', done: at >= 1, on: at === 0 },
    { k: 'planned', label: '③ 새 값 만들기', done: at >= 2, on: at === 1 },
    { k: 'pilot', label: '④ 시험 변경', done: at >= 3 && (op?.wave ?? -1) >= 0 && !pilotOpen, on: at === 2 || pilotOpen },
    { k: 'wave', label: '⑤ 단계 확대', done: allDone, on: at === 3 && !allDone && !pilotOpen },
    { k: 'close', label: '⑥ 검증 · 닫기', done: closed, on: allDone },
  ].map((x) => (closed ? { ...x, on: false } : x));   // 닫은 · 취소한 회차에는 진행 중인 단계가 없다
}

/** 앞 다섯 곳만 적고 나머지는 'N곳 더'(법인 · 엣지가 수십 곳이어도 한 줄로). */
const HEAD_N = 5;
const headOf = (list) => ({ head: list.slice(0, HEAD_N), rest: list.slice(HEAD_N) });
/** 0 보다 큰 정수 그대로 · 그 밖(모름 · 빈 값)은 0. */
const posInt = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
/** 서버가 준 법인별 대수([{corp, name, n}])를 한 줄로 — 많은 쪽부터 다섯 곳. 수가 없는 줄은 적지 않는다. */
function corpsText(list) {
  const { head, rest } = headOf((Array.isArray(list) ? list : []).filter((c) => c && posInt(c.n)).sort((x, y) => y.n - x.n));
  return head.map((c) => `${c.name || c.corp || '법인 미지정'} ${c.n.toLocaleString()}대`).join(' · ') + (rest.length ? ` · ${rest.length}곳 더(${rest.reduce((n, c) => n + c.n, 0).toLocaleString()}대)` : '');
}

/**
 * 지금 변경 허용 시간 밖이라 넣지 않을 서버(순수 · v3.141 2차 E-10) — 서버의 미리보기가 준 칸(`outside`)으로만 말한다. 없으면(전부 창 안 · 그 칸을 모르는 서버) 빈 글자다.
 *   all = 한 대도 나갈 수 없다(누르면 서버가 거절한다) → `lock` 이 단추를 잠그는 까닭이다. never = 창이 열리는 때가 없는 설정 — 기다리라고 하지 않는다 · neverNow = 지금 설정만으로도 그렇다(설정을 고친 **뒤** 회차를 새로 만들어야 풀린다) · neverThen = 만들 때의 창만으로 그렇다(설정을 되돌려도 풀리지 않는다 — 새로 만들기만) · late = 기다리는 승인 요청의 시한 안에는 열리지 않는다(기다렸다 승인하라고 하지 않는다 — 6차 반증 F2 재현).
 * @param {{approval?:boolean, act?:'시작'|'승인'}} o approval = 승인해야 도는 단계(그때 다시 가린다) · act = 이 화면에서 누르는 것
 */
export function outsideView(out, { approval = false, act = '시작' } = {}) {
  const n = posInt(out?.n);
  if (!n) return { text: '', lock: '' };
  const where = corpsText(out.corps); const at = where ? `(${where})` : ''; const say = `${n.toLocaleString()}대`;
  if (out.all) {
    const text = out.never
      ? `허용 시간이 열리는 때가 없는 설정입니다${at} — ${out.neverNow
        ? '직접 등록한 서버는 주소가 같은 목록 서버의 법인도 허용 시간이어야 합니다. 설정의 허용 시간을 고친 뒤 회차를 새로 만드세요.'
        : out.neverThen ? '회차를 만들 때의 허용 시간이 그렇습니다(지금 설정을 고쳐도 이 회차에는 그대로 남습니다). 회차를 닫고 새로 만드세요.'
        : '회차를 만들 때의 허용 시간과 지금 설정의 허용 시간이 함께 열려 있어야 바꿀 수 있습니다. 설정의 허용 시간을 되돌리거나, 회차를 닫고 새로 만드세요.'}`
      : `이번에 넣을 서버가 모두 변경 허용 시간 밖입니다${at} — ${out.late ? '이 요청의 승인 시한 안에는 허용 시간이 열리지 않습니다. 요청을 취소하고, 허용 시간이 된 뒤 다시 요청하세요' : `허용 시간이 되면 ${act}하세요`}.`;
    return { text, lock: text };
  }
  if (out.never) return { text: `${say}는 허용 시간이 열리는 때가 없는 설정이라 넣지 않습니다${at} — ${out.neverNow ? '설정의 허용 시간을 고친 뒤 ' : out.neverThen ? '' : '설정의 허용 시간을 되돌리거나 '}회차를 새로 만들어야 바꿀 수 있습니다.`, lock: '' };
  return { text: approval ? `${say}는 지금 변경 허용 시간 밖입니다${at} — 승인해 시작할 때도 밖이면 이번에 넣지 않습니다.` : `${say}는 허용 시간 밖이라 이번에 넣지 않습니다${at} — 대기로 남습니다.`, lock: '' };
}
/**
 * 이번 단계에서 지금 보내지 않을 서버(순수 · v3.141) — 서버의 미리보기로만 말한다: `outside` 허용 시간 밖 · `stuck` 보낼 수 없음(담당 엣지를 모름 · 그 엣지의 판이 낮음 …) · `none` 지금 보낼 수 있는 서버가 한 대도 없음(누르면 서버가 거절한다 → `lock`) ·
 *   `others` 멈춘 단계 대신 먼저 이어 갈 수 있는 다른 법인의 수(잠근 단추로는 서버의 같은 안내를 볼 수 없어 여기서 말한다).
 *   재현(6차): 허용 시간만 말하던 판은 ‘서버 4대의 비밀번호를 바꿉니다’ 라고 하고 1대를 바꿨다 — 나머지 3대는 보낼 곳이 없었는데 시작 · 승인 · 결과 어디에도 말이 없었다.
 * @returns {{text:string, held:string, lock:string}} text = 허용 시간 밖의 줄 · held = 보낼 수 없는 서버의 줄(한 대도 보낼 수 없고 까닭이 둘이면 이 줄 하나가 둘 다 말한다)
 */
export function heldView(p, { approval = false, act = '시작' } = {}) {
  const no = p?.stuck; const n = posInt(no?.n); const more = posInt(p?.others) ? ` 지금 보낼 수 있는 서버가 있는 다른 법인 ${p.others.toLocaleString()}곳은 ‘법인 한정’ 에서 골라 먼저 이어 갈 수 있습니다.` : '';
  const out = outsideView(p?.outside, { approval, act });
  if (!n) return out.lock ? { text: out.text + more, held: '', lock: out.lock + more } : { text: out.text, held: '', lock: '' };
  const at = (list) => { const t = corpsText(list); return t ? `(${t})` : ''; }; const why = no.text || '까닭을 모릅니다'; const end = /[.)]$/.test(why) ? '' : '.';
  if (p.none) {
    const shut = posInt(p.outside?.n); const late = !!shut && p.outside.late === true && !p.outside.never;   // 이 요청의 승인 시한 안에는 허용 시간이 열리지 않는다
    const all = `${shut ? `지금 보낼 수 있는 서버가 없습니다 — ${shut.toLocaleString()}대는 ${p.outside.never ? '허용 시간이 열리는 때가 없는 설정이고' : late ? '이 요청의 승인 시한 안에 허용 시간이 열리지 않고' : '변경 허용 시간 밖이고'}${at(p.outside.corps)}, ${n.toLocaleString()}대는 보낼 수 없습니다${at(no.corps)}` : `이번에 넣을 서버를 모두 지금 보낼 수 없습니다${at(no.corps)}`}. 까닭: ${why}${end}${late ? ' 시한 안에 그 까닭도 풀리지 않으면 이 요청으로는 시작할 수 없습니다 — 요청을 취소하고, 허용 시간이 되거나 까닭이 풀린 뒤 다시 요청하세요.' : ''}${more}`;
    return { text: '', held: all, lock: all };
  }
  return { text: out.text, held: `${n.toLocaleString()}대는 지금 보낼 수 없습니다${at(no.corps)} — ${approval ? '승인해 시작할 때도 그러면 이번에 넣지 않습니다' : '이번에 넣지 않고 대기로 남깁니다'}. 까닭: ${why}${end}`, lock: '' };
}
/** 지금 보낼 수 있는 서버가 없어 이번에 건너뛴 법인(순수 · 서버의 `passed`) — 없으면 빈 글자. 말하지 않으면 그 법인이 왜 이번 단계에 없는지 알 수 없다. none = 이번 단계에도 보낼 수 있는 서버가 없다(다른 법인을 골라도 같다는 뜻이 된다). */
export function passedText(list, none = false) {
  const all = (Array.isArray(list) ? list : []).filter((c) => c && posInt(c.n)); if (!all.length) return '';
  const { head, rest } = headOf(all); const why = (c) => (posInt(c.stuck) >= c.n ? '보낼 수 없음' : posInt(c.stuck) ? '허용 시간 밖 · 보낼 수 없음' : '허용 시간 밖');
  const who = `${head.map((c) => `${c.name || c.corp || '법인 미지정'} ${c.n.toLocaleString()}대(${why(c)})`).join(', ')}${rest.length ? ` 외 ${rest.length}곳` : ''}`; const n = `${all.length.toLocaleString()}곳`;
  return none ? `다른 법인 ${n}도 지금 보낼 수 있는 서버가 없습니다 — ${who}.` : `법인 ${n}은 지금 보낼 수 있는 서버가 없어 이번에 건너뜁니다 — ${who}. 다음 시작에서 다시 봅니다.`;
}
const WIN_STEP = 15; const WIN_AFTER = 2;   // 분
/**
 * 허용 시간이 열리거나 닫혔을 수 있는 다음 때까지 몇 ms(순수) — 그때만 미리보기를 다시 계산한다(실측: 2만 대 회차에서 한 번에 서버를 160~340ms 붙잡는다 — 분마다 묻지 않는다).
 *   시간대의 시차는 모두 15분 단위라 어느 법인에서나 '15로 나눈 나머지' 가 설정의 시각과 같은 분에만 바뀐다(서버의 판정 `windowOpen` 과 시험이 대조한다).
 *   이 PC 의 시계가 빠르면 그 분이 서버에는 아직 오지 않았다 — 뒤 2분도 본다. 시각의 꼴을 모르면 다음 분(잠긴 채 남지 않게).
 */
export function windowWait(windows, now = Date.now()) {
  const at = new Set();
  for (const x of (Array.isArray(windows) ? windows : []).flatMap((w) => [w?.start, w?.end])) {
    const m = /^\d\d:(\d\d)$/.exec(String(x ?? ''));
    for (let d = 0; d < WIN_STEP; d += 1) if (!m || d <= WIN_AFTER) at.add(((m ? Number(m[1]) : 0) + d) % WIN_STEP);
  }
  const t = Math.floor(now / 60_000); let d = 1; while (d < WIN_STEP && !at.has((t + d) % WIN_STEP)) d += 1;
  return (t + d) * 60_000 - now;
}
/**
 * 새 값 만들기의 결과 한 줄(순수) — 하나도 만들지 않았으면 그렇게 말하고(길이를 지어내지 않는다), 다른 회차 때문에 뺀 서버의 수도 말한다
 *   (v3.141 2차: 서버가 그 수를 주는데 화면이 말하지 않아, 몇 대가 빠졌는지 표를 보고서야 알았다).
 * @returns {{ok:boolean, text:string}} ok=false = 만든 값이 없고 뺀 서버만 있다
 */
export function planDone(r) {
  const num = (v) => (posInt(v) ? v.toLocaleString() : '');
  const text = [
    num(r?.values) ? `서버 ${num(r.servers)}대 · 값 ${num(r.values)}개를 원장에 기록했습니다(길이 ${r.lengths?.min}~${r.lengths?.max}자).` : '새로 만든 값이 없습니다.',
    num(r?.skipped) ? `같은 작전에서 이미 다 바뀐 ${num(r.skipped)}대는 건너뜁니다.` : '',
    num(r?.excluded) ? `다른 회차가 새 값을 만들었거나 보낸 서버 ${num(r.excluded)}대는 제외했습니다(까닭과 할 일은 서버별 사유에 적어 두었습니다).` : '',
    num(r?.sameValue) ? `규칙 조합의 재료(이름 끝 · 주소 끝)가 같아 다른 서버와 같은 값이 된 서버가 ${num(r.sameValue)}대 있습니다.` : '',
    num(r?.uncompared) ? `원장의 현재 값을 읽지 못해 지금 값과 같은지 견주지 못한 값이 ${num(r.uncompared)}개 있습니다(견주지 못한 값은 그대로 기록했습니다).` : '',
  ].filter(Boolean).join(' ');
  return { ok: !!num(r?.values) || !num(r?.excluded), text };
}
/** 시작한 뒤의 덧붙임 — 서버가 이번에 넣지 않은 대수를 준 때만. */
export const outsideDone = (r) => `${posInt(r?.outside) ? ` 허용 시간 밖 ${r.outside.toLocaleString()}대는 넣지 않았습니다.` : ''}${posInt(r?.stuck) ? ` ${r.stuck.toLocaleString()}대는 보낼 수 없어 대기로 남겼습니다(까닭은 서버별 사유에 적어 두었습니다).` : ''}`;
/** 점검 · 검증을 시작한 뒤의 한 줄(순수 · v3.141 3차 YC-9) — `started` 는 서버가 실제로 보낸 대수, `stuck` 은 실행할 곳을 정하지 못해 보내지 않은 대수(준 때만 말한다). say = 대수 뒤의 말. */
export function sentText(r, say) {
  const stuck = posInt(r?.stuck) ? `${r.stuck.toLocaleString()}대는 실행할 곳을 정하지 못해 보내지 않았습니다` : '';
  return stuck && r.started === 0 ? `보낸 서버가 없습니다 — ${stuck}.` : `${r.started}대${say}${stuck ? ` · ${stuck}` : ''}.`;
}

/**
 * 승인을 기다리는 요청(순수 · v3.141 C2 · F-9) — 승인할 사람이 **무엇을 승인하는지** 를 서버가 준 칸(`op.approval`)으로만 만든다. 승인된 요청 · 요청 없음이면 null.
 *   서버가 주지 않은 칸은 빈 글자 · null 이다(0 · '없음' 으로 읽지 않는다 — 화면은 그 줄을 적지 않는다). 단계는 이름으로 — 시험 · 비율 단계도 승인이 필요할 수 있다.
 * @param {string} [gap] 이제 승인할 수 없는 까닭(미리보기의 `approvalGap` — 승인할 때와 같은 판정 · 없으면 ''). 있으면 살펴봤다는 줄 대신 그 까닭과 할 일을 말한다(3차 ZE-2 · ZE-3: 승인하는 사람은 OTP 를 쓴 뒤에야, 요청한 사람은 끝내 몰랐다)
 */
export function approvalView(op, gap = '') {
  const a = op?.approval;
  if (!a || a.approvedAt) return null;
  const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
  const att = count(a.attention);
  return {
    stage: Number.isInteger(a.wave) && a.wave >= 0 ? waveName(a.wave, op.lastWave, op.settings?.waves) : '',
    count: count(a.count),
    corps: corpsText(a.byCorp),
    // 요청한 범위 — 승인할 사람의 미리보기를 같은 범위로 계산한다('' = 법인 미지정 · 빈 목록 = 전체). 서버가 준 범위(`corps`)를 먼저 쓴다: 전체로 낸 요청을 요청에 든 법인만으로 물으면, 그 뒤 다른 법인에 넣을 서버가 생겨도 보이지 않아 승인할 때의 판정(전체로 다시 고른다)과 어긋난다. 범위를 주지 않은 답이면 요청에 든 법인으로
    corpIds: (Array.isArray(a.corps) ? a.corps : (Array.isArray(a.byCorp) ? a.byCorp : []).map((c) => c?.corp)).filter((c) => typeof c === 'string').sort(),
    attention: a.ackAttention === true
      ? (att === null ? '확인 필요 서버를 알고 넘기는 요청입니다(대수는 알 수 없습니다).' : att ? `확인 필요 ${att.toLocaleString()}대를 알고 넘기는 요청입니다 — 요청한 사람이 살펴봤다고 표시했습니다.` : '확인 필요 서버는 없습니다.')
      : att === null ? '' : att ? `확인 필요 ${att.toLocaleString()}대가 있습니다 — 요청한 사람이 살펴봤다고 표시하지 않았습니다.` : '확인 필요 서버는 없습니다.',
    why: typeof a.whyText === 'string' ? a.whyText : '',   // 승인이 필요한 까닭(전체 단계 · 승인 없이 바꾼 서버가 정한 비율을 넘음 — 서버의 고정 문구)
    gap: gap && a.expired !== true ? `${gap} — 이 요청으로는 시작할 수 없습니다. 요청을 취소하고 다시 요청하세요.` : '',
    warn: att !== 0,   // 위 줄을 눈에 띄게 보일지 — 확인 필요 서버가 없다고 확인된 때만 아니다
    by: a.requestedBy || '', at: a.requestedAt ?? null, until: a.expiresAt ?? null, expired: a.expired === true, digest: a.digest,
  };
}

// 단계 시작 단추가 잠긴 까닭(없으면 빈 글자) — 아래 상자의 단추와 같은 차례로 본다. 맨 위 안내가 잠긴 단추를 누르라고 하지 않게(5차 반증 H-6 재현: 아래는 ‘나눌 수 없어 시작할 수 없습니다’ 인데 맨 위는 ‘시작하세요(시작할 수 있는 3대)’ 였다)
// 설정을 못 읽는 동안 · 다음 단계를 계산하지 못한 동안(단추가 아예 없다) · 승인할 사람이 없는 단계도 같다(같은 자리의 재현: 상자는 ‘시작하지 않습니다’ · ‘이대로는 시작할 수 없습니다’ 인데 맨 위는 ‘시작할 수 있습니다’)
const NO_KEY = '암호화 키가 준비되지 않았습니다(맨 위 안내)'; const NO_SET = '설정 파일을 읽지 못했습니다(맨 위 안내)';
const startStop = ({ noKey, noSet, lost, shared, alone }) => {
  const sh = sharedNotice(shared);
  return noKey ? NO_KEY : noSet ? NO_SET : lost ? '이번 단계를 계산하지 못했습니다(그 상자의 안내를 보세요)' : sh?.block && !sh.split ? '공통 계정을 쓰는 서버의 비밀번호를 나눌 수 없습니다(그 상자의 안내를 보세요)' : alone ? '승인할 수 있는 다른 설정 소유자가 없습니다(그 상자의 안내를 보세요)' : '';
};
/**
 * 대기 서버에 할 일(순수) — 서버가 준 셋(`op.waiting` = 점검 전 · 새 값 없음 · 시작할 수 있음)으로 말한다. 할 일이 없으면 null.
 *   v3.141 F-8 · F-12 재현: 새 값이 없는 서버만 남았는데 '다음 단계를 시작할 수 있습니다' 라고 해, 눌러도 0대인 단추로 보냈다. 셋을 받지 못했으면(옛 서버) 회차의 단계로만 말한다.
 */
function waitHint(op, { need, misfit, staged, out, no, none, others, noKey, noSet, stop }) {
  const w = op.waiting;
  const pilot = (op.wave ?? -1) < 0;
  if (!w) {
    if (op.phase === 'created') return { text: '사전 점검을 돌리세요 — 로그인 · 승격 가능 여부만 읽고 아무것도 바꾸지 않습니다.' };
    if (op.phase === 'prechecked') return { text: '새 값을 만드세요 — 원장에 먼저 기록한 뒤에만 서버로 보냅니다.' };
    if (op.phase === 'planned') return { go: true, text: '시험 변경을 시작하세요 — 지정한 대수만 바꾸고 검증합니다.' };
    return (op.summary?.by?.pending || 0) > 0 ? { go: true, text: '다음 단계를 시작할 수 있습니다 — 확인 필요 서버가 있으면 먼저 살펴보세요.' } : null;
  }
  const [check, plan, ready] = [posInt(w.precheck), posInt(w.plan), posInt(w.ready)];
  const n = (v) => `${v.toLocaleString()}대`;
  const go = pilot ? '④ 시험 변경' : '⑤ 다음 단계';
  const can = '준비된';   // 점검을 통과했고 새 값이 있는 서버의 수다 — ‘시작할 수 있는’ 이라고 하지 않는다: 허용 시간 밖 · 보낼 수 없음 · 이번에 건너뛰는 법인이 그 안에 섞여 있고(2차 E-10 · 7차 재현 — 6대라 하고 2대를 바꿨다), 한 단계에는 그 일부만 들어간다
  const more = posInt(others) ? '(지금 보낼 수 있는 다른 법인은 ⑤ 에서 골라 먼저 이어 갈 수 있습니다)' : '';
  const parts = [check && `점검 전 ${n(check)} → ② 사전 점검${noSet ? '(지금은 돌릴 수 없음)' : ''}`, plan && `새 값 없는 ${n(plan)} → ③ 새 값 만들기${noKey ? '(지금은 만들 수 없음)' : ''}`, ready && `${can} ${n(ready)} → ${go}${stop ? '(지금은 시작할 수 없음)' : none ? (no ? '(지금은 보낼 수 없음)' : '(지금은 허용 시간 밖)') : ''}`].filter(Boolean);
  if (!parts.length) return null;
  if (parts.length > 1) return { text: `대기 서버가 남았습니다 — ${parts.join(' · ')}.` };
  if (check) return { text: noSet ? `② 사전 점검은 지금 돌릴 수 없습니다 — ${NO_SET}.` : `② 사전 점검을 돌리세요(점검 전 ${n(check)}) — 로그인 · 승격 가능 여부만 읽고 아무것도 바꾸지 않습니다.` };
  if (plan) return { text: noKey ? `③ 새 값은 지금 만들 수 없습니다 — ${NO_KEY}.` : `③ 새 값을 만드세요(새 값 없는 ${n(plan)}) — 원장에 먼저 기록한 뒤에만 서버로 보냅니다.` };
  if (stop) return { text: `${pilot ? '④ 시험 변경은' : '⑤ 다음 단계는'} 지금 시작할 수 없습니다 — ${stop}.` };
  // 보낼 수 있는 서버가 없으면 이어서 시작하라고 하지 않는다(go 없음 — 멈춘 회차의 문구도 이 줄을 쓴다)
  if (none && no) return { text: `${pilot ? '④ 시험 변경은' : '⑤ 다음 단계는'} 지금 시작할 수 없습니다 — 이번에 넣을 서버를 모두 지금 보낼 수 없습니다(까닭은 그 상자의 안내를 보세요)${more}.` };
  if (none && out.never) return { text: `${pilot ? '④ 시험 변경을' : '⑤ 다음 단계를'} 시작할 수 없습니다 — 허용 시간이 열리는 때가 없는 설정입니다(그 상자의 안내를 보세요).` };
  if (none) return { text: `${pilot ? '④ 시험 변경은' : '⑤ 다음 단계는'} 허용 시간이 되면 시작하세요(${can} ${n(ready)}) — 지금은 이번에 넣을 서버가 모두 변경 허용 시간 밖입니다${more}.` };
  const many = `${can} ${n(ready)}${out || no ? ` · 이번 단계의 ${[out && `${n(out.n)}는 허용 시간 밖`, no && `${n(no.n)}는 보낼 수 없음`].filter(Boolean).join(', ')}` : ''}`;
  return { go: true, text: pilot ? `④ 시험 변경을 시작하세요(${many}) — 지정한 대수만 바꾸고 검증합니다.`
    : `⑤ 다음 단계를 시작할 수 있습니다(${many})${need.n ? ` — ${staged ? '앞 단계의 ' : ''}확인 필요 ${n(need.n)}를 먼저 살펴보세요` : ''}.${misfit ? ` 후보 불일치 ${n(misfit)}는 이번에 들어가지 않습니다(② 에서 다시 점검할 수 있습니다).` : ''}` };
}

/**
 * '결과 모르는 서버 검증' 이 다룰 서버 수(순수) — 서버가 준 수(`op.verify`)를 쓴다: ready = 지금 누르면 확인하는 서버(변경 보냄 · 검증 대기 · 시도 창이 지난 확인 필요), waiting = 시도 창 안이라 아직 넣지 않는 서버(방금 거부된 확인 필요 · 앞선 확인의 답을 받지 못한 서버),
 *   moving = 다른 회차가 바꾸는 중이라 지금은 확인할 수 없는 서버. 그 칸이 없으면(옛 서버) 변경 보냄 · 검증 대기만 센다 — 옛 서버는 확인 필요 서버를 검증하지 않는다.
 */
export function verifyLeft(op) {
  const v = op?.verify;
  if (Number.isInteger(v?.ready)) return { ready: Math.max(0, v.ready), waiting: posInt(v.waiting), moving: posInt(v.moving) };
  const by = op?.summary?.by || {};
  return { ready: (Number(by.sent) || 0) + (Number(by['verify-pending']) || 0), waiting: 0, moving: 0 };
}
/**
 * 회차를 닫은(취소한) 뒤의 한 줄(순수) — 서버가 준 수만 말한다. 재검증이 다시 저장할 서버(`unsavedLeft`)와 사람이 값을 직접 넣을 서버(`handLeft`)는 할 일이 다르다: 한 수로 말하던 판은 덮어쓰지 않는 서버를 두고도
 *   ‘재검증을 누르면 다시 저장합니다’ 라고 해, 눌러도 아무 일이 없었다(v3.141 4차 반증 4E-1). `already` = 창을 열어 둔 사이 다른 사람이 먼저 닫았거나 취소했다 — 내가 한 것처럼 적지 않는다(서버도 아무것도 바꾸지 않았다)
 */
export function closedText(x, { cancel = false, canVerify = false } = {}) {
  if (x.already) return `이미 ${x.status === 'cancelled' ? '취소한' : '닫은'} 회차입니다 — 이번 요청으로 바뀐 것은 없습니다.`;
  if (cancel) return '회차를 취소했습니다.';
  return [
    `회차를 닫았습니다${x.attentionLeft ? ` — 결과 모름 · 확인 필요 ${x.attentionLeft}대는 원장에 그대로 남습니다. 닫은 뒤에도 ${canVerify ? '아래 ‘결과 모르는 서버 검증’ 이나 ' : ''}표의 ‘미변경으로…’ 로 정리할 수 있습니다` : ''}.`,
    x.unsavedLeft ? `바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버가 ${x.unsavedLeft}대 있습니다 — 까닭을 고친 뒤 재검증을 누르면 다시 저장합니다.` : '',
    x.handLeft ? `저장된 비밀번호를 직접 확인할 서버가 ${x.handLeft}대 있습니다 — 재검증이 덮어쓰지 않으니, 맞는 값을 직접 넣으세요.` : '',
    x.sharedSync?.note || '',
  ].filter(Boolean).join(' ');
}

/**
 * 닫은 뒤의 결과 줄을 **지금의 수**로(순수) — 닫은 화면을 열어 둔 사이 다른 관리자가 재검증해 모두 저장했는데 ‘3대 있습니다’ 가 남았다(6차 반증 F4 재현). 지금의 수를 모르면(회차를 다시 읽지 못함) 닫을 때의 수 그대로다.
 * @param {{r:object, cancel?:boolean, canVerify?:boolean}} was 닫기의 답과 그때의 화면 @param {{left?:number|null, unsaved?:object|null}} now left = 결과 모름 · 확인 필요 서버 · unsaved = `op.unsaved`
 * @returns {{tone:'green'|'amber'|'red', text:string}} 갱신하지 못했으면 빨강 · 남은 서버가 있으면 주황 — 할 일이 남은 닫기를 초록으로 보이지 않는다
 */
export function closedNow({ r, cancel = false, canVerify = false }, { left = null, unsaved = null } = {}) {
  const x = { ...r, ...(Number.isInteger(left) ? { attentionLeft: left } : {}), ...(Number.isInteger(unsaved?.toSave) ? { unsavedLeft: posInt(unsaved.toSave), handLeft: posInt(unsaved.hand) } : {}) };
  const bad = !!r.sharedSync?.accountsUnread || Object.values(r.sharedSync || {}).some((v) => v?.failed > 0);
  return { tone: bad ? 'red' : !r.already && !cancel && (x.attentionLeft || x.unsavedLeft || x.handLeft) ? 'amber' : 'green', text: closedText(x, { cancel, canVerify }) };
}

/**
 * '재검증' 이 다룰 서버 수(순수) — 서버가 준 수(`op.verify.again`): 변경된 서버 + 일부 계정만 바뀐 서버 + 바꾼 값을 포탈에 저장하지 못한 서버. 그 칸이 없으면(옛 서버) 변경된 서버만 센다.
 *   재현(4차 4C-1): ‘변경됨’ 만 세어 단추를 잠갔더니, 같은 화면이 저장하지 못한 서버에 ‘재검증을 누르면 다시 저장합니다’ 라고 하면서 누를 수 없었다.
 */
export const recheckLeft = (op) => (Number.isInteger(op?.verify?.again) ? Math.max(0, op.verify.again) : Number(op?.summary?.by?.changed) || 0);
// 지금 확인하지 않는 까닭 둘은 할 일이 다르다 — 시도 창은 기다리면 되고, 다른 회차가 바꾸는 중이면 그 회차의 결과가 먼저다. 그래서 어디서든 따로 말한다
const AFTER_OTHER = '다른 회차가 바꾸는 중이라 그 회차의 결과가 나온 뒤';
/** 언제 다시 확인할 수 있는가(순수 — 안내 줄 · 닫은 회차). 지금 확인할 수 없는 서버가 없으면 빈 글자. */
export function verifyWhen({ waiting, moving }) {
  if (waiting && moving) return `${waiting.toLocaleString()}대는 시도 창이 지나면, ${moving.toLocaleString()}대는 ${AFTER_OTHER}`;
  return moving ? AFTER_OTHER : waiting ? '시도 창이 지나면' : '';
}
/** 검증 단추가 잠긴 까닭(순수) — 확인할 서버가 0대일 때 쓴다. */
export function verifyLock({ waiting, moving }) {
  if (!moving) return waiting ? '시도 창이 지난 뒤 다시 확인할 수 있습니다' : '결과를 모르는 서버가 없습니다';
  const other = `다른 회차가 바꾸는 중 ${moving.toLocaleString()}대`;
  return waiting ? `시도 창이 지나야 하는 서버 ${waiting.toLocaleString()}대 · ${other} — 그 뒤에 다시 확인할 수 있습니다` : `${other} — 그 회차의 결과가 나온 뒤 다시 확인할 수 있습니다`;
}
/** 이번 확인에 들어가지 않는 서버를 까닭마다 한 문장으로(순수) — 수는 서버가 준 것(`op.verify` · 검증 응답). 앞말은 첫 문장에만 붙인다. */
export function verifyRest(r, lead = '') {
  const w = posInt(r?.waiting); const m = posInt(r?.moving);
  return [w && `${w.toLocaleString()}대는 시도 창이 지난 뒤 다시 확인할 수 있습니다.`, m && `${m.toLocaleString()}대는 ${AFTER_OTHER} 다시 확인할 수 있습니다.`].filter(Boolean).map((t, i) => ` ${i ? '' : lead}${t}`).join('');
}

/** 사전 점검이 다시 고르는 서버인가(순수) — 서버(runner 의 사전 점검 시작)와 같은 조건이다: 아직 ‘대기’ 인데 점검한 적이 없거나 점검에서 걸린 서버. 만들 때 제외된 서버 · 변경 단계에서 끝난 서버는 아니다. */
export const toPrecheck = (r) => r?.rawState === 'pending' && (!r.prechecked || r.preState !== 'pending');
/**
 * ‘점검 안 한 서버 점검’ 이 고를 서버 수(순수 · 시험 `pwrotateAckNeed3123.test.js` 가 서버의 수와 대조) — v3.141 2차 E-9 재현: 화면에 보이는 상태로 세어, 만들 때 제외된 서버만 남아도 단추가 열렸고 누르면 OTP 를 쓴 뒤 거절됐다.
 *   null = 모름(서버별 목록을 다 받지 못했다) — 0 으로 읽지 않는다. 회차 응답(4초마다)이 목록보다 새것이므로, 거기서 0대가 확실하면 0 · 점검 전 서버가 있다고 하면 그보다 적게 세지 않는다.
 */
export function precheckLeft(op, rows) {
  const by = op?.summary?.by || {}; const fresh = op?.waiting?.precheck;
  if (fresh === 0 && !['mismatch', 'unreachable', 'excluded'].some((k) => by[k] > 0)) return 0;
  if (!Array.isArray(rows) || rows.length < (op?.summary?.total || 0)) return null;
  return Math.max(rows.filter(toPrecheck).length, posInt(fresh));
}
/** 점검에서 후보 불일치로 걸린 서버 수(아직 ‘대기’ — 변경 단계에서 불일치로 끝난 서버는 아래 ackNeed 가 센다). 목록을 못 읽었으면 0(말하지 않는다). */
export const preMisfit = (rows) => (Array.isArray(rows) ? rows.filter((r) => r.rawState === 'pending' && r.state === 'mismatch').length : 0);

/** 단계를 시작하기 전에 살펴볼 서버의 줄 — 아래 둘이 함께 쓴다(세는 것과 가리키는 것이 어긋나지 않게). */
const ackRows = (op, rows, states) => rows.filter((r) => r.wave >= 0 && (states || []).includes(r.rawState) && (r.rawState === 'sent' || r.wave === op.wave));
/**
 * 단계를 시작(이어 하기)하기 전에 살펴봤는지 물을 서버 수(순수) — **서버(runner 의 단계 시작)와 같은 셈**이다(시험 `pwrotateAckNeed3123.test.js` 가 대조): 결과 모름(변경 보냄)은 어느 단계의 것이든, 그 밖의 확인 필요는 마지막으로 시작한 단계의 것만.
 *   회차 전체의 확인 필요 수로 물으면 점검에서 걸린 서버 · 이미 살펴본 앞 단계의 서버까지 단계마다 다시 묻는다. 서버별 목록을 아직 못 읽었으면(null) 그 넓은 수로 묻는다 — 모름을 0 으로 읽지 않는다.
 * @returns {{n:number, unknown:number}} unknown = 그 가운데 바뀌었는지 모르는 서버
 */
export function ackNeed(op, rows, attentionStates) {
  if (!op || (op.wave ?? -1) < 0) return { n: 0, unknown: 0, trip: '' };
  const trip = typeof op.cfg?.trip?.why === 'string' ? op.cfg.trip.why : '';   // 차단기가 멈춘 회차 — 확인할 서버가 0대여도 묻는다(닿지 못함으로 멈추면 그렇다)
  if (!Array.isArray(rows)) return { n: op.summary?.attention || 0, unknown: Number(op.summary?.by?.sent) || 0, trip };
  const seen = ackRows(op, rows, attentionStates);
  return { n: seen.length, unknown: seen.filter((r) => r.rawState === 'sent').length, trip };
}
/** 그 서버들의 번호와 상태(순수) — 살펴봤다는 표시는 이것이 같은 동안만 쓴다(v3.141 3차 YE-3 재현: 대수와 차단기만 보아, 다른 서버로 바뀌어도 표시가 남아 그대로 넘어갔다). 목록을 못 읽었으면 빈 글자. */
export const ackSeen = (op, rows, attentionStates) => (Array.isArray(rows) ? ackRows(op, rows, attentionStates).map((r) => `${r.key} ${r.rawState}`).sort().join('\n') : '');
/** 확인 칸의 문구(표시하면 그 문장대로 넘어간다). resume = 멈췄던 단계를 이어 하는가 · staged = 어느 단계의 것인지 아는가(서버별 목록을 못 읽어 회차 전체의 넓은 수로 물을 때는 말하지 않는다). 서버가 물으라는데 화면이 아는 수가 0이면(목록이 아직 옛것) 대수를 지어내지 않는다. */
export function ackText(need, resume, staged = true) {
  const go = resume ? '그대로 이어서 시작합니다.' : '그대로 다음 단계로 넘어갑니다.';
  const trip = need.trip ? '차단기가 이 회차를 멈췄습니다' : '';
  if (!need.n) return `${trip ? `${trip} — ` : ''}회차 메모와 서버별 사유를 살펴봤고, ${go}`;
  const which = need.unknown ? `(그중 ${need.unknown.toLocaleString()}대는 바뀌었는지 모릅니다 — ‘결과 모르는 서버 검증’ 을 먼저 하는 것이 안전합니다)` : '';
  return `${trip ? `${trip}. ` : ''}${staged ? `${resume ? '이' : '앞'} 단계에 ` : ''}확인이 필요한 서버가 ${need.n.toLocaleString()}대 있습니다${which}. 살펴봤고, ${go}`;
}

/**
 * 지금 할 일 한 줄(값이 없는 이유를 단정하지 않는다 — 상태만 말한다). 순서(v3.141 F-8 · F-11 · F-12):
 *   도는 중 → 승인 대기 → 결과 모르는 서버의 검증 → (멈춘 회차면 사유 먼저) 대기 서버에 할 일 → 바뀌지 않은 서버 · 직접 확인할 서버 → 닫기.
 * @param {{need?:object, misfit?:number, staged?:boolean, held?:object, gap?:string, noKey?:boolean, noSet?:boolean, lost?:boolean, shared?:object, alone?:boolean}} o 아래 단계 상자와 **같은 재료**(2차 E-8 · E-10 — 따로 세면 같은 화면에서 수가 어긋난다): 확인 칸의 수(ackNeed) · 점검에서 걸린 불일치 · 그 수가 단계의 것인가 · 미리보기(지금 보내지 않을 서버 — `outside` · `stuck` · `none` · `others`) · 암호화 키가 준비되지 않았는가 · 설정 파일을 읽지 못했는가 · 미리보기를 계산하지 못했는가 · 미리보기의 공통 계정 판정 · 승인이 필요한 단계인데 승인할 사람이 없는가
 */
export function nextHint(op, { need = null, misfit = 0, staged = false, held = null, gap = '', noKey = false, noSet = false, lost = false, shared = null, alone = false } = {}) {
  if (!op) return '';
  if (op.status === 'done') return '닫은 회차입니다.';
  if (op.status === 'cancelled') return '취소한 회차입니다.';
  if (op.running) return '돌고 있습니다 — 멈춤은 새 묶음을 보내지 않을 뿐, 이미 보낸 서버는 끝까지 확인합니다.';
  const ap = approvalView(op, gap);
  if (ap) {
    const stage = ap.stage ? `${ap.stage} ` : '';
    if (ap.gap) return `${stage}승인 요청은 이제 승인할 수 없습니다 — 아래 상자에서 까닭을 확인하고, 요청을 취소한 뒤 다시 시작을 누르세요.`;
    if (ap.expired) return `${stage}승인 요청의 시한이 지났습니다 — 이어 가려면 요청한 사람이 다시 시작을 눌러야 합니다.`;
    // 지금은 승인해도 시작할 수 없다(승인 상자가 단추를 잠근 그 까닭) — 승인하라고만 하면, 요청한 사람도 승인할 사람도 왜 나아가지 않는지 모른 채 기다린다(6차 반증 F1 · F2 재현)
    if (heldView(held, { approval: true, act: '승인' }).lock) return held.outside?.late && !posInt(held.stuck?.n) ? `${stage}승인 요청의 시한 안에는 허용 시간이 열리지 않습니다 — 요청을 취소하고, 허용 시간이 된 뒤 다시 시작을 누르세요.` : `${stage}승인을 기다립니다 — 지금은 승인해도 시작할 수 없습니다(까닭은 아래 상자의 안내를 보세요).`;
    return `${stage}승인을 기다립니다 — 요청한 사람(${ap.by || '모름'})이 아닌 다른 설정 소유자가 승인해야 합니다.`;
  }
  const n = (...ks) => ks.reduce((sum, k) => sum + (Number(op.summary?.by?.[k]) || 0), 0);
  const say = (v) => `${v.toLocaleString()}대`;
  const unknown = n('sent', 'verify-pending');
  const shut = posInt(held?.outside?.n) ? held.outside : null; const no = posInt(held?.stuck?.n) ? held.stuck : null;   // 이번 단계에 허용 시간 밖인 · 보낼 수 없는 서버가 있다
  const none = !!(shut || no) && (typeof held.none === 'boolean' ? held.none : shut?.all === true && !no);   // 지금 보낼 수 있는 서버가 없다(그 칸을 모르는 서버면 허용 시간만으로)
  const stop = startStop({ noKey, noSet, lost, shared, alone });
  const canGo = !stop && !none && (op.waiting ? op.waiting.ready > 0 : n('pending') > 0);   // 넘어갈 다음 단계가 있는가 — 서버는 살펴봤다고 표시하면 결과 모르는 서버를 그대로 두고 다음 단계를 받는다
  const vl = verifyLeft(op);
  // 앞선 확인의 답을 받지 못한 서버는 시도 창이 지날 때까지, 다른 회차가 바꾸는 중인 서버는 그 결과가 나올 때까지 검증에도 넣지 않는다 — 그때 단추는 잠겨 있다. 누르라고 하지 않고 언제 되는지를 말한다
  const when = verifyWhen(vl);
  if (unknown && !vl.ready && when) return `결과를 모르는 서버가 ${say(unknown)} 있습니다 — ${when} ⑥ 의 ‘결과 모르는 서버 검증’ 으로 다시 확인할 수 있습니다.${canGo ? ' 기다리지 않으려면 ⑤ 에서 살펴봤다고 표시하고 넘어갈 수 있습니다.' : ''}`;
  if (unknown) return `결과를 모르는 서버가 ${say(unknown)} 있습니다 — ⑥ 의 ‘결과 모르는 서버 검증’ 을 먼저 누르세요(값을 다시 보내지 않고 새 값으로 로그인되는지만 봅니다).${canGo ? ' 검증해도 그대로면 ⑤ 에서 살펴봤다고 표시하고 넘어갈 수 있습니다.' : ''}`;
  const wait = waitHint(op, { need: need || ackNeed(op, null), misfit, staged, out: shut, no, none, others: held?.others, noKey, noSet, stop });
  const paused = op.status === 'paused';
  if (paused && wait?.go) return op.note ? '멈춘 회차입니다 — 아래 사유를 확인한 뒤 이어서 시작하세요.' : '멈춘 회차입니다 — 이어서 시작할 수 있습니다.';
  const lead = !paused ? '' : op.note ? '멈춘 회차입니다 — 아래 사유를 먼저 확인하세요. ' : '멈춘 회차입니다. ';
  if (wait) return lead + wait.text;
  const still = n('unreachable', 'mismatch', 'failed');   // 바뀌지 않은 것이 확실한 상태 — 아래 둘(검증 실패 · 되돌림)은 서버에서 직접 봐야 안다
  const look = n('check', 'reverted');
  // 여기까지 왔으면 결과 모름은 0대다 — vl 에 남은 것은 검증 실패(확인 필요)뿐
  const some = (v) => (v < look ? `그 가운데 ${say(v)}는 ` : '');
  const again = vl.ready ? `${some(vl.ready)}⑥ 의 ‘결과 모르는 서버 검증’ 으로 다시 확인할 수 있습니다. ` : when ? `${vl.waiting && vl.moving ? '' : some(vl.waiting + vl.moving)}${when} ⑥ 의 ‘결과 모르는 서버 검증’ 으로 다시 확인할 수 있습니다. ` : '';
  const odd = n('other');
  // 바꾼 비밀번호가 포탈에 없는 서버 — 바로 아래 주황 상자(`op.unsaved` — 서버 unsaved.js 의 문장)와 같은 말을 한다. 보지 않던 판은 상자가 ‘재검증을 누르면 다시 저장합니다’ 라고 하는 회차를 닫으라고 했다(5차 반증 H-3 재현)
  const un = op.unsaved; const [save, hand] = [posInt(un?.toSave), posInt(un?.hand)];
  const left = [
    save && `바꾼 비밀번호가 포탈에 저장돼 있지 않은 서버가 ${say(save)} 있습니다 — 까닭을 고친 뒤 ⑥ 의 ‘변경된 서버 재검증’ 을 누르세요.`,
    hand && `저장된 비밀번호를 직접 확인할 서버가 ${say(hand)} 있습니다 — 회차를 닫기 전에 아래 안내대로 맞는 값을 직접 넣으세요.`,
    still && `바뀌지 않은 서버 ${say(still)} — 표에서 골라 ② 로 다시 점검하거나 ‘다시 대기로’ 돌리고, 그래도 안 되면 닫은 뒤 새 회차에 넣으세요.`,
    // 다른 회차가 바꾸는 도중에는 예전 값이 아직 통할 수 있다 — 그것을 보고 정리하라고 하지 않는다
    look && `확인 필요 서버가 ${say(look)} 있습니다 — ${again}${vl.moving ? '그래도 남으면 ' : ''}서버에서 직접 확인해 예전 비밀번호로 로그인되면 표의 ‘미변경으로…’ 로 정리하세요.`,
    odd && `상태를 알 수 없는 서버가 ${say(odd)} 있습니다 — 아래 표에서 확인하세요.`,
  ].filter(Boolean);
  if (left.length) return lead + left.join(' ');
  const out = n('excluded');
  if (out && !n('changed', 'skipped')) return `${lead}바꿀 서버가 없습니다(제외 ${say(out)}) — 표에서 사유를 확인한 뒤 회차를 ${(op.wave ?? -1) < 0 ? '취소하세요' : '닫으세요'}.`;
  return `${lead}모든 서버를 처리했습니다${out ? `(제외 ${say(out)}는 바꾸지 않았습니다)` : ''} — ${un?.text ? '아래 안내를 확인한 뒤 ' : ''}회차를 닫으세요.`;   // 남은 안내(읽지 못함 · 같은 서버인지 모르는 항목 · 확인하지 못함)는 상자가 말한다
}

/**
 * 2인 승인 회차인데 지금 계정 말고 승인할 설정 소유자가 없을 때의 한 줄(순수 · v3.141) — 마지막 단계까지 다 온 뒤에야 막힌 것을 알지 않게 미리 말한다. 해당 없음 · 모름이면 빈 글자.
 *   이미 만든 회차는 만들 때의 2인 승인을 그대로 쓴다(설정을 꺼도 이 회차는 풀리지 않는다) — 그래서 '끈 뒤 새 회차' 다. 인증이 꺼진 포탈에는 사람의 구분이 없어 소유자를 더 두는 길이 없다.
 */
export function noApproverText(op, status) {
  if (op?.settings?.twoPerson !== true || status?.settingsApprovers !== 0) return '';
  if (!status.authEnabled) return '인증이 꺼진 포탈이라 요청한 사람과 승인한 사람을 가릴 수 없습니다 — 2인 승인이 필요한 단계(전체 단계 등)를 시작할 수 없습니다. 설정 탭에서 2인 승인을 끈 뒤 새 회차를 만드세요(이미 만든 회차에는 만들 때의 2인 승인이 남습니다).';
  return '지금 계정 말고 승인할 수 있는 설정 소유자가 없습니다 — 이대로는 2인 승인이 필요한 단계(전체 단계 등)를 시작할 수 없습니다. 설정 소유자를 한 명 더 두거나(전체 범위 관리자 · OTP 등록), 설정 탭에서 2인 승인을 끈 뒤 새 회차를 만드세요(이미 만든 회차에는 만들 때의 2인 승인이 남습니다).';
}

/**
 * 법인 엣지 상태(`status.edges`) 가운데 이 도구가 다르게 움직이는 것만 — 모름(null)은 말하지 않는다. [{k, text, stop}]
 *   stop = 그 엣지에 맡긴 서버를 바꿀 수 없다(눈에 띄는 상자로). 저장 방식은 저장 계정의 갱신에만 걸린다.
 *   데모로 도는 엣지(v3.141)를 나머지 줄에서 빼지 않는다 — 고칠 것이 더 있는데 하나만 알리면, 고치고 다시 시작한 뒤에야 다음 것을 안다.
 * @param {{demo?:boolean}} o demo = 중앙도 데모다: 데모 회차는 어느 엣지에도 맡기지 않으므로 데모 엣지를 탓하지 않는다(그 엣지를 live 로 바꾸라는 말이 틀린 길이 된다)
 */
export function edgeNotices(edges, { demo = false } = {}) {
  const list = (Array.isArray(edges) ? edges : []).filter((e) => e && e.agent);
  const names = (hit) => { const a = list.filter(hit).map((e) => String(e.agent)); const { head, rest } = headOf(a); return a.length ? head.join(' · ') + (rest.length ? ` · ${rest.length}곳 더` : '') : ''; };
  const mock = demo ? '' : names((e) => e.demo === true); const plain = names((e) => e.tls === false && e.httpAllowed !== true); const excused = names((e) => e.tls === false && e.httpAllowed === true); const open = names((e) => e.enc === false);
  return [
    mock && { k: 'demo', stop: true, text: `법인 엣지 ${mock} — 데모 모드(DATA_SOURCE=mock)로 돌고 있어 비밀번호 작업을 맡기지 않습니다. 그 엣지의 portal.env 에 DATA_SOURCE=live 를 넣고 다시 시작하세요.` },
    plain && { k: 'tls', stop: true, text: `법인 엣지 ${plain} — 중앙 주소가 평문 http 라 비밀번호를 내려보내지 않습니다.` },
    excused && { k: 'tls-allowed', stop: false, text: `법인 엣지 ${excused} — 중앙 주소가 평문 http 이지만 예외(중앙 portal.env 의 PWROTATE_HTTP_ALLOW)로 두어, 비밀번호가 암호화되지 않은 회선으로 내려갑니다.` },
    open && { k: 'enc', stop: false, text: `법인 엣지 ${open} — 엣지의 저장 방식이 평문이라 그 엣지의 저장 계정은 갱신하지 않습니다.` },
  ].filter(Boolean);
}

/**
 * 규칙 미리보기 — 비밀 문구는 화면에 싣지 않고 ● 로 자리만 보인다. 서버(`policy.composePassword`)가 값을 내지 못하는 조각(글자 수가 0 · 빈 칸 · 범위 밖, 이름 · 주소가 그보다 짧음, 빈 고정 문구)은 '?' 다
 *   (v3.141 F-26 재현: 글자 수 0 · 빈 칸이면 이름 전체가 보였다 — 시험이 서버 계산과 같은 입력으로 대조).
 */
export function rulePreview(rule, sample = { name: 'web-prod-0142', ip: '10.20.30.142' }) {
  const host = String(sample.name || '').split('.')[0].replace(/[^A-Za-z0-9-]/g, '');
  const digits = /^\d{1,3}(\.\d{1,3}){3}$/.test(String(sample.ip || '')) ? String(sample.ip).split('.').map((o) => o.padStart(3, '0')).join('') : '';   // 서버(policy.ipDigits)와 같은 계산 — 옥텟을 3자리로 채워 1.23 과 12.3 이 같아지지 않게
  const cut = (text, t, max) => { const n = Math.floor(Number(t.n)); return n >= 1 && n <= max && text.length >= n ? (t.from === 'head' ? text.slice(0, n) : text.slice(-n)) : '?'; };
  return (rule?.tokens || []).map((t) => {
    if (t.type === 'host') { const p = cut(host, t, 16); return t.case === 'upper' ? p.toUpperCase() : t.case === 'lower' ? p.toLowerCase() : p; }
    if (t.type === 'ip') return cut(digits, { n: t.n }, 6);
    if (t.type === 'fixed') return String(t.text || '') || '?';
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
/** 숫자에 없는 것 · 지금 목록이 아닌 것(서버가 준 까닭 그대로) → 안내 줄. 빠진 것은 그 법인의 **VM**(ESXi 탭이면 호스트)뿐이다 — 등록해 둔 물리 서버는 세어져 있어 ‘들어 있지 않은 법인’ 이 바로 아래 표와 어긋났다(5차 반증 H-7). */
export function policyNotes(d) {
  const out = []; const names = (l) => l.map((g) => (g.text ? `${g.name}(${g.text})` : g.name)).join(' · ');
  const all = missingCorps(d); const miss = all.filter((g) => g.code !== 'registry'); const old = Array.isArray(d?.gaps) ? d.gaps.filter((g) => g.code === 'stale') : []; const e = d?.edgeOnly;
  if (miss.length) out.push(Array.isArray(d.gaps) ? `위 숫자에 ${d.kind === 'esxi' ? 'ESXi 호스트가' : 'VM 이'} 들어 있지 않은 법인: ${names(miss)}` : `이 종류의 서버가 하나도 없는 법인: ${names(miss)} — 아직 수집하지 못했을 수 있어 위 숫자에 들어 있지 않습니다.`);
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

/** 회차가 그 서버를 다루지 않은 줄 — 건너뜀(같은 작전에서 이미 끝남) · 다른 회차가 잡고 있어 뺌. 서버 상태를 말하지 않는다(서버 `views.js HANDLED` 와 같은 판정). */
const notHandled = (x) => !x?.state || x.state === 'skipped' || (x.state === 'excluded' && x.reason === 'in-other-op');
/** 값이 바뀌었(을 수 있)거나 바꾸는 중 — 이 밖(대기 · 불일치 · 닿지 못함 · 거절 · 제외)은 그 회차가 손대지 못한 상태다(서버 `views.js TOUCHED` 와 같은 목록 — 시험이 대조). */
export const TOUCHED = ['running', 'sent', 'changed', 'verify-pending', 'check', 'reverted'];

/**
 * 대상 한 줄의 '비밀번호 상태'(v3.141 F-1). 순서가 뜻이다 — **주의가 필요한 것이 먼저**이고, 바뀌지 않은 서버를 바뀐 것으로 보이지 않는다.
 *  ① 열린 회차가 바꾸는 중이거나 바꾼 서버 → 그 상태  ② 원장이 '보냄 · 확인 필요' 이거나 현재 값이 거부된 서버 → 확인 필요(새 회차가 아직 손대기 전이어도)
 *  ③ 열린 회차의 대기 · 불일치 · 닿지 못함 · 거절 · 제외  ④ 열린 회차가 다루지 않으면 **마지막으로 닫은 회차의 결과**(`last`)  ⑤ 원장 단계.
 * @returns {{k:string, label:string, tone:string, reason:string, campaign:string}} reason = 사유 코드(없으면 '') · campaign = 그 상태를 남긴 회차의 작전
 */
export function rowStatus(r, stateLabel = {}) {
  const op = notHandled(r?.op) ? null : r.op;
  const last = notHandled(r?.last) ? null : r.last;
  const led = r?.ledger; const ph = led?.phase;
  const of = (k, label, tone, x) => ({ k, label, tone, reason: x?.reason || '', campaign: x?.campaign || led?.campaign || '' });
  if (op && TOUCHED.includes(op.state)) return of(op.state, stateLabel[op.state] || op.state, stateTone(op.state), op);
  if (ph === 'sent' || ph === 'check') return of('check', LEDGER_PHASE[ph], 'red', last);
  const x = op || last;
  if (op?.state === 'pending') return of('queued', ph === 'verified' ? '다시 변경 대기' : '변경 대기', 'blue', op);
  if (led?.stale && ph === 'verified') return of('check', staleTag(led).label, staleTag(led).tone, { campaign: led.campaign });   // 검증된 뒤 그 값이 서버에서 거부됐거나(누군가 · 무언가 값을 바꿨을 수 있다) 다른 등록 · 통로에서 바뀌었다 — 초록으로 보이지 않는다(v3.141)
  // 바뀐 서버로 세되(옛 값이라고 단정하지 않는다) 초록으로 단정하지도 않는다(v3.141)
  const changed = (y) => (led?.maybe && ph === 'verified' ? of('changed', MAYBE_LABEL, 'amber', y) : of('changed', stateLabel.changed || (y ? y.state : '변경 · 검증됨'), y ? stateTone(y.state) : 'green', y));
  if (x) {
    if (x.partial) return of('partial', '일부만 변경', 'red', x);
    if (x.state === 'pending') return of('unchanged', '변경 안 됨', 'amber', x);   // 회차를 닫을 때까지 손대지 않은 서버
    if (x.state === 'excluded' && r.channel === 'none') return of('nochannel', '통로 없음', 'gray', { ...x, reason: r.noChannel || x.reason });
    return x.state === 'changed' ? changed(x) : of(x.state, stateLabel[x.state] || x.state, stateTone(x.state), x);
  }
  if (ph === 'verified' && led.changedAt !== null) return changed();
  if (ph === 'planned') return of('queued', '변경 예정', 'blue');
  if (r?.channel === 'none') return of('nochannel', '통로 없음', 'gray', { reason: r.noChannel });
  return of('none', '변경 기록 없음', 'gray');
}
export const FOLDER_COUNT_ORDER = [['changed', '변경됨', 'green'], ['running', '진행 중', 'blue'], ['queued', '대기', 'blue'], ['check', '확인 필요', 'red'], ['none', '변경 기록 없음', 'gray'], ['nochannel', '통로 없음', 'gray']];
/** 폴더 한 줄의 개수 요약 — 일부만 변경 · 되돌림 · 거절은 '확인 필요' 로, 그 밖의 상태(불일치 · 닿지 못함 · 제외 · 변경 안 됨)는 '미변경' 으로 묶는다. */
export function folderCounts(by = {}) {
  const known = new Set(FOLDER_COUNT_ORDER.map((x) => x[0]));
  const out = FOLDER_COUNT_ORDER.map(([k, label, tone]) => ({ k, label, tone, n: by[k] || 0 }));
  let rest = 0; let att = 0;
  for (const [k, n] of Object.entries(by)) { if (known.has(k)) continue; if (['sent', 'reverted', 'verify-pending', 'failed', 'partial'].includes(k)) att += n; else rest += n; }
  out.find((x) => x.k === 'check').n += att;
  out.push({ k: 'rest', label: '미변경', tone: 'amber', n: rest });
  return out.filter((x) => x.n > 0);
}

/** 추가 대상의 '종류' 칸에 쓰는 낱말(소문자) — 빈칸은 Linux. 모르는 낱말은 짐작하지 않는다(v3.141 F-26 재현: ‘Darwin’ 이 win 을 품어 Windows 로, ‘윈도우’ 가 Linux 로 들어갔다). */
const EXTRA_KIND = new Map([['', 'bm-linux'], ['linux', 'bm-linux'], ['리눅스', 'bm-linux'], ['win', 'bm-windows'], ['windows', 'bm-windows'], ['윈도우', 'bm-windows']]);
/** 한 번에 넣는 서버 수 — 서버 `views.js parseExtra` 의 상한과 같다(시험이 대조). */
export const EXTRA_MAX = 5000;
/**
 * 여러 줄 입력 → 추가 대상. 한 줄 = '주소[, 이름][, 종류][, 포트]' — 셋째 칸이 숫자면 포트로 읽는다('주소, 이름, 2222').
 *   읽지 못한 줄은 짐작하거나 버리지 않고 `errors` 로 되돌린다(부르는 쪽은 하나라도 있으면 보내지 않는다). `lines` 는 `servers` 와 같은 순서의 실제 줄 번호다(빈 줄을 건너뛰어, 서버가 말하는 번호와 다를 수 있다).
 * @returns {{servers:object[], lines:number[], errors:{line:number, why:string}[], over:number}} over = 한 번에 넣는 수를 넘은 줄 수(말없이 자르지 않는다)
 */
export function parseExtraLines(text, corp = '') {
  const servers = []; const lines = []; const errors = [];
  String(text || '').split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    const c = raw.split(',').map((x) => x.trim()); const swap = /^\d+$/.test(c[2] || '');
    const word = (swap ? c[3] : c[2]) || ''; const port = (swap ? c[2] : c[3]) || ''; const kind = EXTRA_KIND.get(word.toLowerCase());
    const why = !c[0] ? '주소가 없습니다' : c.slice(4).some(Boolean) ? '칸이 더 많습니다(주소, 이름, 종류, 포트까지)' : !kind ? `모르는 종류 ‘${word.slice(0, 20)}’(linux · windows 만 씁니다)`
      : port && !(/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535) ? `쓸 수 없는 포트 ‘${port.slice(0, 10)}’(1~65535)` : '';
    if (why) { errors.push({ line: i + 1, why }); return; }
    servers.push({ host: c[0], name: c[1] || c[0], kind, port: kind === 'bm-linux' ? Number(port || 22) : '', corp });   // 물리 Windows 는 WinRM(포트는 설정 탭) — 여기 포트를 보내지 않는다
    lines.push(i + 1);
  });
  return { servers, lines, errors, over: Math.max(0, servers.length - EXTRA_MAX) };
}
