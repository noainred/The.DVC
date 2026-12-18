/**
 * 설정 › 수집 주기·임계 › 수집 작업자 — 문구 · 판정(순수 · collectWorkerText.test.js 가 고정). 설계 docs/design/multi-process(1단계 시안 ① ② ③ ④).
 *
 * 규약: 못 읽은 값(null)은 ‘—’ 이고 단위를 붙이지 않는다(0 으로 쓰지 않는다) · 늦은 값은 ‘오래됨’(정상으로 칠하지 않는다) ·
 * 주기 · 상한 숫자는 서버 응답의 것을 쓴다(여기 박지 않는다) · CPU 는 한 코어 = 100% 기준.
 * 판정은 서버 한 곳이다 — ‘오래됨’(줄의 late — vCenter 별 수집 주기 기준) · 작업자 상태의 셈(summary.workersDown · workersStarting)을 여기서 다시 계산하지 않는다.
 * 문구: 조사를 ‘이(가)’ · ‘을(를)’ 로 병기하지 않는다(이름 뒤에는 쌍점으로 끊는다) · 까닭을 단정하지 않는다(받은 사실만).
 */
import { numOrNull } from '../numOrNull.js';
import { agoText as relAgo } from './tools/relTime.js';

const n0 = (v) => numOrNull(v);
export const intText = (v) => { const n = n0(v); return n == null ? '—' : n.toLocaleString('ko-KR'); };
export const pctText = (v) => { const n = n0(v); return n == null ? '—' : `${Math.round(n * 10) / 10}%`; };
/** 바이트 → MB/GB(작업자 · 포탈 메모리). 못 읽으면 ‘—’. */
export function memText(b) {
  const n = n0(b);
  if (n == null) return '—';
  const mb = n / 1048576;
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}
/** 밀리초 → ‘9.4초’ · ‘820ms’. */
export function durText(ms) {
  const n = n0(ms);
  if (n == null) return '—';
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}초` : `${Math.round(n)}ms`;
}
/** ‘12초 전’ · ‘3분 전’ — 공용 상대 시각(views/tools/relTime.js — 사본을 만들지 않는다). 시각을 모르면 ‘—’. */
export const agoText = (at, now = Date.now()) => relAgo(at, now);
/** 문장 안에 넣는 때 — ‘12초 전에’ · ‘방금’(‘방금에’ 가 되지 않게). 시각을 모르면 빈 글. */
export function whenText(at, now = Date.now()) {
  if (n0(at) == null || n0(at) <= 0) return '';
  const t = relAgo(at, now);
  return !t || t === '—' ? '' : t.endsWith('전') ? `${t}에` : t;
}

/** 작업자 상태 → 글 · 색. */
export function workerState(w) {
  switch (w?.state) {
    // 응답을 연달아 놓치는 중(메인 스레드가 붙잡힌 작업자 — 포탈이 곧 끝내고 다시 띄운다): 그동안 '수집 중' 이라고만 하지 않는다(재점검 운영 6: 39초 동안 정상으로 보였다).
    case 'ready': return n0(w.misses) > 0 ? { label: '응답 없음', color: 'amber' } : { label: n0(w.inflight) > 0 ? '수집 중' : '대기', color: 'green' };
    // 처음 띄우는 것과 끝난 뒤 다시 띄우는 것을 가른다(처음 켠 작업자를 ‘다시 띄우는 중’ 이라 말하지 않는다).
    case 'starting': return { label: n0(w.restarts) > 0 ? '다시 띄우는 중' : '띄우는 중', color: 'amber' };
    case 'backoff': return { label: '다시 띄우는 중', color: 'amber' };
    // 판이 달라 멈춘 것(업그레이드 적용 뒤 재시작 대기)은 고장이 아니다 — 안내 줄과 같은 색 · 같은 말로(마지막 재확인 화면: 줄은 주황인데 배지는 빨강 '멈춤' 이었다)
    case 'halted': return w.haltKind === 'version' ? { label: '재시작 대기', color: 'amber' } : { label: '멈춤', color: 'red' };
    case 'stopped': return { label: '꺼짐', color: 'gray' };
    default: return { label: String(w?.state || '—'), color: 'gray' };
  }
}

/**
 * vCenter 가 다른 작업자로 옮겨질 때(작업자 수 변경 · 다시 배정 · 고정)의 안내 한 마디 — 구성 캐시는 작업자의 메모리에 있어, 옮겨진 vCenter 의 구성 값(VM 구성 · 장치 · 실제 OS ·
 * 경합 · 호스트 구성 · 태그)은 새 작업자가 다시 읽을 때까지 화면에서 '미수집' 으로 빈다(재점검 동등성 N2 — 인벤토리 · 알람 · 권한은 비지 않는다).
 */
export const MOVE_NOTE = '옮겨지는 vCenter 의 구성 값 · 태그는 새 작업자가 다시 읽을 때까지 잠시 빌 수 있습니다';
/** 고정을 바꿨고 다음 수집 주기가 아직 옮기지 않았다 — 담당 칸 아래의 한 줄(아니면 빈 글). 서버의 `pin`(설정에 적힌 고정)과 `worker`(지금의 담당)가 다를 때. */
export function pinMoveText(t) {
  return typeof t?.pin === 'string' && t.pin && t.worker && t.pin !== t.worker ? `다음 주기에 옮깁니다: ${t.worker} → ${t.pin}` : '';
}
/** 고정 선택 상자의 값 — 설정에 적힌 고정(서버가 주면 그것 · 옛 응답이면 pinned 로). */
export function pinValue(t) { return typeof t?.pin === 'string' ? t.pin : t?.pin === null ? '' : (t?.pinned ? t.worker || '' : ''); }
/** vCenter 한 줄의 넘김 단계 → 담당 칸의 글. */
export function phaseText(t) {
  switch (t?.phase) {
    case 'worker': return t.worker || '—';
    case 'probation': return `${t.worker || '—'} · 넘기는 중`;
    case 'kept': return '이 포탈(넘기지 않음)';
    case 'fallback': return `이 포탈(${t.worker || '작업자'} 멈춤)`;
    case 'site': return '법인 엣지(위임)';
    case 'maintenance': return '점검 중';
    case 'disabled': return '사용 안 함';
    default: return '이 포탈';
  }
}

/** 초 · 분으로 읽는 주기(‘30초’ · ‘5분’). 모르면 빈 글. */
const everyText = (ms) => { const n = n0(ms); if (n == null || n <= 0) return ''; return n >= 60_000 && n % 60_000 === 0 ? `${n / 60_000}분` : `${Math.round(n / 1000)}초`; };

/**
 * vCenter 한 줄의 상태 칸 — { label, color, note }. 늦은 값은 정상으로 칠하지 않는다.
 * 순서(무거운 것이 먼저): 수집 대상 아님 → 인증 실패로 멈춤 → 포탈에 둠 · 되가져옴 · 넘기는 중 → 오래됨(마지막 정상값을 이월 중) → 연결 실패(받은 값이 없다) →
 *   오래됨(작업자가 주기를 넘겨 새 값을 못 줌 — 서버가 줄의 late 로 판정) → 수집 실패 → 수집 정상 → 첫 수집 전.
 */
export function targetStatus(t, { now = Date.now() } = {}) {
  if (!t) return { label: '—', color: 'gray', note: '' };
  if (t.phase === 'site') return { label: '엣지가 수집', color: 'gray', note: '' };
  if (t.phase === 'maintenance') return { label: '점검 중', color: 'gray', note: '' };
  if (t.phase === 'disabled') return { label: '사용 안 함', color: 'gray', note: '' };
  if (t.authStopped) return { label: '인증 실패로 멈춤', color: 'red', note: 'vCenter 등록의 계정 · 비밀번호를 고치면 다시 수집합니다' };
  if (t.phase === 'kept') return { label: '포탈에 둠', color: 'amber', note: t.keptReason || '' };
  if (t.phase === 'fallback') return { label: '포탈이 되가져옴', color: 'amber', note: t.fallbackReason || '' };
  if (t.phase === 'probation') {
    const s = n0(t.firstTryAt) != null ? Math.max(0, Math.round((now - t.firstTryAt) / 1000)) : null;
    // 위 안내는 '몇 분 안에' 라고 말한다 — 같은 단위로(245초째 가 아니라 4분째)
    const since = s == null ? '' : s >= 120 ? `(${Math.floor(s / 60)}분째)` : `(${s}초째)`;
    return { label: '넘기는 중', color: 'amber', note: `작업자의 첫 수집을 기다리는 중${since}${t.lastError ? ` — 마지막 오류: ${t.lastError}` : ''}` };
  }
  if (t.stale) return { label: '오래됨', color: 'amber', note: t.error || t.lastError || '' };
  // 연결하지 못했고 이월할 값도 없다 — ‘오래됨’(예전 값이 있다는 뜻)이 아니다. 받은 오류와 확인 항목을 그대로 보인다.
  if (t.status === 'unreachable') return { label: '연결 실패', color: 'red', note: [t.error, t.hint].filter(Boolean).join(' — ') || t.lastError || '' };
  if (t.late === true) {
    const every = everyText(t.intervalMs);
    return { label: '오래됨', color: 'amber', note: t.lastError || (every ? `수집 주기(${every})보다 오래 새 값을 받지 못했습니다` : '') };
  }
  if (t.lastError && t.phase === 'worker' && (n0(t.lastErrorAt) ?? 0) > (n0(t.lastOkAt) ?? 0)) return { label: '수집 실패', color: 'amber', note: t.lastError };
  // ‘정상’ 한 마디는 꺼진 화면에서 작업자가 정상이라는 말로 읽혔다 — 무엇이 정상인지 밝힌다(이 vCenter 의 수집).
  if (t.status === 'connected') return { label: '수집 정상', color: 'green', note: '' };
  if (t.status === 'pending' || t.status == null) return { label: '첫 수집 전', color: 'gray', note: '' };
  return { label: String(t.status), color: 'gray', note: '' };
}

/** 작업자가 맡은 vCenter 가운데 볼 것이 있는 줄 수(늦음 · 아직 못 받음 · 연결 실패 · 인증 멈춤 · 오래됨) — 서버가 준 줄에서 센다(줄이 없으면 요약의 늦음 · 못 받음). */
export function problemCount(v, now = Date.now()) {
  // 판정은 줄의 상태 칸과 **한 벌**이다(targetStatus — 재확인 화면 4: 따로 세어 배지 6 · 초록이 아닌 줄 7 로 어긋났다): 작업자에 넘겼거나 넘기려던 줄 가운데 빨강 · 주황인 것.
  const rows = Array.isArray(v?.targets) ? v.targets.filter((t) => t && ['worker', 'probation', 'kept', 'fallback'].includes(t.phase)) : null;
  if (rows && rows.length) return rows.filter((t) => { const c = targetStatus(t, { now }).color; return c === 'red' || c === 'amber'; }).length;
  const s = v?.summary || {};
  return (n0(s.late) || 0) + (n0(s.neverOk) || 0);
}
/** 머리 배지 — 가장 무거운 상태 하나. */
export function headBadge(v) {
  if (!v) return { label: '읽는 중', color: 'gray' };
  // 저장은 됐고 다음 수집 주기가 맞추기 전(재점검 화면 1 · 2: 주기가 도는 중에 켜면 '켜 두었지만 돌지 않음 — 꺼짐' 이, 끄면 '켜짐 · 정상' 이 그대로 떴다) — 서버가 표지를 준다.
  if (v.applying === 'on') return { label: '켜는 중', color: 'amber' };
  if (v.applying === 'off') return { label: '끄는 중', color: 'amber' };
  if (!v.enabled) {
    if (v.cannot?.code === 'locked') return { label: '환경 변수로 꺼 둠', color: 'gray' };
    if (v.configured?.enabled && v.reason) return { label: '켜 두었지만 돌지 않음', color: 'amber' };
    if (v.cannot) return { label: '켤 수 없음', color: 'gray' };
    return { label: '꺼짐', color: 'gray' };
  }
  const s = v.summary || {};
  if (s.workersHalted > 0) {
    // 멈춘 작업자가 모두 '재시작 대기'(판이 다름)면 장애로 읽히지 않게 — 하나라도 계속 죽어 멈춘 것이 있으면 빨강
    const halted = (v.workers || []).filter((w) => w?.state === 'halted');
    if (halted.length > 0 && halted.every((w) => w.haltKind === 'version')) return { label: `작업자 ${intText(halted.length)}개 재시작 대기 · 포탈이 수집`, color: 'amber' };
    return { label: `작업자 ${s.workersHalted}개 멈춤 · 포탈이 되가져옴`, color: 'red' };
  }
  if (s.workersDown > 0) return { label: `작업자 ${s.workersDown}개 다시 띄우는 중`, color: 'amber' };
  if (s.workersStarting > 0) return { label: `작업자 ${s.workersStarting}개 띄우는 중`, color: 'amber' };
  // 넘기는 중과 포탈에 둔 것이 함께 있으면 둘 다 말한다(앞의 것만 말하면 포탈에 둔 vCenter 가 머리에서 사라진다).
  if (s.probation > 0) return { label: `넘기는 중 ${intText(s.handed)} / ${intText(s.assigned)}${s.kept > 0 ? ` · ${s.kept}곳은 포탈에 둠` : ''}`, color: 'amber' };
  if (s.kept > 0) return { label: `켜짐 · ${s.kept}곳은 포탈에 둠`, color: 'amber' };
  // 준비된 작업자가 하나도 없는데(막 켠 직후 등) ‘0개 정상’ 이라 말하지 않는다.
  if (!(s.workersReady > 0)) return { label: '켜짐 · 준비된 작업자 없음', color: 'amber' };
  // 작업자는 멀쩡해도 vCenter 줄에 볼 것이 있으면 초록 '정상' 이라 하지 않는다(재점검 화면: 늦은 vCenter 4 · 연결 실패가 있어도 초록이었다 — 머리만 보고 지나친다).
  // 응답을 놓치는 작업자가 있으면 '정상' 이 아니다(재확인 화면 3: 줄은 '응답 없음' 인데 머리는 초록이었다)
  const mute = (v.workers || []).filter((w) => w?.state === 'ready' && n0(w.misses) > 0).length;
  if (mute > 0) return { label: `작업자 ${intText(mute)}개 응답 없음(확인 중)`, color: 'amber' };
  const look = problemCount(v);
  if (look > 0) return { label: `켜짐 · 확인할 vCenter ${intText(look)}곳`, color: 'amber' };
  return { label: `켜짐 · 작업자 ${intText(s.workersReady)}개 정상`, color: 'green' };
}

/** 머리 아래 설명 한 줄(켜짐 · 꺼짐). */
export function headDesc(v) {
  // '보여 주는 일만' 이라 하지 않는다(재점검 반증 C-8) — 성능 표본 · 로그 수집 같은 그 밖의 vCenter 폴러와 장비 수집은 포탈 프로세스에 남아 있다.
  if (v?.enabled) return 'vCenter · VM 인벤토리 수집(접속 · 응답 해석)을 별도 프로세스가 맡습니다. 이 포탈 프로세스는 결과를 받아 합치고 적재합니다.';
  return '지금은 이 포탈 프로세스 하나가 화면과 vCenter · VM 수집을 함께 합니다.';
}

/** 요약 카드 다섯 개 — [{ k, label, value, sub }]. 못 읽은 값은 ‘—’. */
export function summaryCards(v, now = Date.now()) {
  if (!v) return [];
  const s = v.summary || {}; const p = v.portal || {};
  const main = n0(p.cpu?.mainPct) ?? n0(p.cpu?.eluPct);
  const mainSrc = n0(p.cpu?.mainPct) != null ? '메인 스레드' : n0(p.cpu?.eluPct) != null ? '이벤트 루프 이용률' : null;
  const cores = n0(v.cores);
  const cpuSum = n0(s.workerCpuPct);
  const vmsText = s.vms == null ? '—' : `${intText(s.vms)}${s.vmsPartial ? ' 이상' : ''}`;
  const cards = [
    // 측정 창(몇 초 동안의 평균인가)은 응답의 값 — 모르면 그 말을 하지 않는다. 값이 없는 까닭(기동 직후인지 · 측정이 꺼졌는지)은 여기서 알 수 없으므로 단정하지 않는다.
    { k: 'portal', label: '포탈 프로세스', value: pctText(main), sub: mainSrc ? [mainSrc, n0(p.cpuWindowMs) > 0 ? `최근 ${everyText(p.cpuWindowMs)}` : '', '한 코어 = 100%'].filter(Boolean).join(' · ') : '포탈의 CPU 값을 아직 받지 못했습니다' },
  ];
  if (v.enabled) {
    cards.push({ k: 'workers', label: '작업자 CPU 합', value: pctText(cpuSum),
      sub: cpuSum != null && cores != null ? `${cores}코어 중 약 ${Math.round(cpuSum) / 100}코어 · 한 코어 = 100%` : cpuSum != null ? '한 코어 = 100%' : '작업자의 CPU 값을 아직 받지 못했습니다' });
  } else {
    cards.push({ k: 'server', label: '이 서버', value: cores == null ? '—' : `${cores}코어`, sub: p.memTotal != null ? `메모리 ${memText(p.memTotal)}${p.memAvailable != null ? ` · 쓸 수 있는 ${memText(p.memAvailable)}` : ''}` : '' });
  }
  cards.push({ k: 'targets', label: v.enabled ? '수집 대상' : '이 포탈이 직접 수집',
    value: `vCenter ${intText(s.eligible)} · VM ${vmsText}`, parts: [`vCenter ${intText(s.eligible)}`, `VM ${vmsText}`],   // parts — 줄이 바뀌어도 낱말 가운데서 끊기지 않게 묶음 단위로 그린다
    sub: [s.hosts != null ? `호스트 ${intText(s.hosts)}` : '', v.enabled ? `작업자가 맡은 것 ${intText(s.handed)} / ${intText(s.eligible)}` : '', s.site > 0 ? `법인 엣지가 수집 ${s.site}곳은 그대로` : ''].filter(Boolean).join(' · ') });
  if (v.enabled) {
    cards.push({ k: 'oldest', label: '가장 오래된 수집', value: agoText(s.oldestOkAt, now),
      // 주기는 vCenter 마다 다를 수 있다(등록부에서 따로 정한 것) — 여기 적는 것은 기본 주기다. 늦음은 서버가 vCenter 별 주기로 센 수.
      sub: [everyText(v.intervalMs) ? `기본 수집 주기 ${everyText(v.intervalMs)}` : '', s.late != null ? `늦은 vCenter ${s.late}` : '', s.neverOk > 0 ? `아직 못 받은 ${s.neverOk}` : ''].filter(Boolean).join(' · ') });
    cards.push({ k: 'mem', label: '작업자 메모리 합', value: memText(s.workerRss),
      sub: [p.memTotal != null ? `서버 ${memText(p.memTotal)} 중` : '', p.rss != null ? `포탈 ${memText(p.rss)}` : ''].filter(Boolean).join(' · ') });
  }
  return cards;
}

/** 정상이 아닐 때의 안내 줄들 — [{ tone:'red'|'amber'|'gray', text, worker? }]. */
export function notices(v, now = Date.now()) {
  if (!v) return [];
  const out = [];
  if (v.registryUnread) out.push({ tone: 'amber', text: 'vCenter 등록부를 읽지 못했습니다 — 등록된 vCenter 가 없다는 뜻이 아닙니다(목록 · 수를 모르는 상태입니다 · 파일 권한 · 디스크 확인).' });
  // 저장은 됐고 다음 수집 주기가 맞추기 전 — 그 사이의 '꺼짐' · '켜짐' 은 지난 상태다(사유로 읽지 않는다).
  if (v.applying === 'on') { out.push({ tone: 'amber', text: '켜는 중입니다 — 지금 도는 수집 주기가 끝나면 작업자를 띄우고 vCenter 를 하나씩 넘깁니다.' }); return out; }
  // 끈 상태가 설정 파일에 저장되지 않았다(설정 폴더에 쓸 수 없음) — 재시작하면 다시 켜진다는 것을 저장이 될 때까지 말한다.
  //   action — 화면이 이 줄에 ‘끈 상태 저장’ 단추를 단다(꺼진 화면에는 ‘끄기’ 단추가 없다 — 다시 저장할 길이 없었다).
  if (v.unsaved) out.push({ tone: 'red', action: 'save-off', text: '끈 상태를 설정 파일에 저장하지 못했습니다 — 포탈이 재시작하면 다시 켜집니다. 설정 폴더의 권한 · 디스크를 확인한 뒤 ‘끈 상태 저장’ 을 누르세요(그때까지 꺼 두려면 환경 변수 COLLECT_WORKERS_DISABLE=1).' });
  if (v.applying === 'off') out.push({ tone: 'amber', text: '끄는 중입니다 — 지금 도는 수집 주기가 끝나면 작업자를 끝내고, 끝난 것을 확인한 뒤 이 포탈이 직접 수집합니다.' });
  if (!v.enabled) {
    if (v.configured?.enabled && v.reason) out.push({ tone: 'amber', text: `켜 두었지만 작업자가 돌지 않습니다 — ${v.reason}` });
    else if (v.cannot && !(v.registryUnread && v.cannot.code === 'registry')) out.push({ tone: 'gray', text: v.cannot.reason });   // 등록부 못 읽음은 위 줄이 이미 말했다(같은 말 두 줄)
    return out;
  }
  for (const w of v.workers || []) {
    const mine = n0(w.vcenters) > 0 ? `담당 vCenter ${intText(w.vcenters)}곳` : '';
    if (w.state === 'halted') {
      // 멈춘 까닭은 서버가 말한다(계속 죽음 · 판이 다름 · 디스크의 코드가 바뀜) — 모르면 '계속 죽어'. tail — 죽기 직전의 오류 출력(있으면 화면이 펼쳐 보인다).
      //   resume — '다시 시도' 가 듣는 멈춤인가: 판이 달라 멈춘 것(haltKind 'version')은 포탈 재시작으로만 풀린다(단추를 달지 않는다 · 색도 주의 — 고장이 아니라 재시작 대기다).
      const waitRestart = w.haltKind === 'version';
      out.push({ tone: waitRestart ? 'amber' : 'red', worker: w.name, resume: !waitRestart, ...(Array.isArray(w.tail) && w.tail.length ? { tail: w.tail } : {}), text: `작업자 ${w.name}: ${w.haltReason ? `멈췄습니다 — ${w.haltReason}` : '계속 죽어 멈췄습니다'}. ${mine ? `${mine}은 이 포탈이 직접 수집합니다(작업자가 끝난 것을 확인한 뒤에만 되가져옵니다). ` : ''}포탈 로그에 ‘[collect-worker] ${w.name}’ 으로 시작하는 줄이 남습니다.` });
    } else if (w.state === 'starting' && !(n0(w.restarts) > 0)) {
      // 처음 띄우는 중 — 끝난 적이 없으므로 ‘다시’ 가 아니다.
      // 담당 vCenter 가 그동안 어떻게 보이는지는 줄마다 다르다(아직 넘기지 않은 것은 이 포탈이 수집한다 — 아래 '넘기는 중' 줄) — 여기서 한 가지로 말하지 않는다.
      out.push({ tone: 'gray', worker: w.name, text: `작업자 ${w.name}: 띄우는 중입니다.${mine ? ` 준비되면 ${mine}을 맡습니다.` : ''}` });
    } else if (w.state === 'backoff' || w.state === 'starting') {
      const ex = w.lastExit;
      // 띄우기 자체가 실패했으면(프로세스를 만들지 못함) 그 까닭을 말한다 — 종료 코드가 없다
      const why = ex ? (ex.signal ? `종료 신호 ${ex.signal}` : ex.code != null ? `종료 코드 ${ex.code}` : ex.error ? `띄우지 못했습니다: ${String(ex.error).slice(0, 120)}` : '') : '';
      const left = n0(w.nextStartAt) != null ? Math.max(0, Math.round((w.nextStartAt - now) / 1000)) : null;
      // 띄우지 못한 것은 '끝났습니다' 가 아니다(재확인 화면: '끝났습니다(띄우지 못했습니다: …)' 가 어색했다)
      const failed = !!ex && !ex.signal && ex.code == null && !!ex.error;
      const bits = [n0(w.restarts) > 0 ? `지금까지 다시 띄운 횟수 ${intText(w.restarts)}` : '', whenText(ex?.at, now) ? (failed ? `${whenText(ex.at, now)} ${why}` : `${whenText(ex.at, now)} 끝났습니다${why ? `(${why})` : ''}`) : '', w.state === 'backoff' && left != null ? `다음 시도 ${left}초 뒤` : ''].filter(Boolean);
      out.push({ tone: 'amber', worker: w.name, ...(Array.isArray(w.tail) && w.tail.length ? { tail: w.tail } : {}), text: `작업자 ${w.name}: 다시 띄우는 중입니다${bits.length ? ` — ${bits.join(' · ')}` : ''}.${mine ? ` 그동안 ${mine}의 값은 마지막 값(오래됨)으로 보입니다.` : ''}` });
    }
    // 작업자가 포탈에 보내는 말(장비 인증서 판정 요청 · 감사 기록)이 한도를 넘었다 — 무엇이 어떻게 됐는지 말한다(‘물음 · 알림을 버렸다’ 는 뜻이 전해지지 않았다).
    if (n0(w.talkDropped) > 0) out.push({ tone: 'amber', worker: w.name, text: `작업자 ${w.name}: 포탈에 보낸 판정 요청 · 기록 ${intText(w.talkDropped)}건이 한도를 넘어 처리되지 않았습니다(판정 요청은 거절로 답해 그 연결은 맺지 않았습니다). 정상에서는 생기지 않습니다 — 포탈 로그의 ‘[collect-worker] ${w.name}’ 줄을 확인하세요.` });
  }
  // 맡은 vCenter 가 없는 작업자(작업자 수를 늘린 뒤 · 멈췄다 돌아온 뒤): 이미 맡은 vCenter 는 스스로 옮기지 않는다 — 나누는 길(다시 배정)과 그 대가를 말한다.
  const idle = (v.workers || []).filter((w) => w?.state === 'ready' && n0(w.vcenters) === 0).map((w) => w.name);
  if (idle.length && (v.workers || []).some((w) => n0(w.vcenters) > 1)) {
    out.push({ tone: 'gray', text: `작업자 ${idle.join(' · ')}: 맡은 vCenter 가 없습니다 — 이미 맡은 vCenter 는 스스로 옮기지 않습니다(그 작업자가 쌓아 둔 구성 값을 지키려고). 고르게 나누려면 ‘다시 배정’ 을 누르세요(${MOVE_NOTE}).` });
  }
  const s = v.summary || {};
  // 프로세스 수준 쓰기 금지(Node 권한 모델)가 이 서버의 Node 에 없어 빠졌다 — 조용히 넘어가지 않는다(안쪽 방어선은 그대로 동작한다는 것도 함께 말한다).
  if (n0(s.workersNoPermission) > 0) out.push({ tone: 'amber', text: `이 서버의 Node 에는 권한 모델이 없어 작업자 ${intText(s.workersNoPermission)}개에 프로세스 수준의 쓰기 금지가 걸리지 않았습니다 — 쓰기 진입점의 거절은 동작합니다. Node 를 올리면 두 겹이 됩니다.` });
  if (s.probation > 0) out.push({ tone: 'amber', text: `vCenter 를 넘기는 중입니다(${intText(s.handed)} / ${intText(s.assigned)}) — 작업자의 첫 수집이 성공한 것을 확인한 뒤에 넘김으로 굳힙니다. 그 전에 vCenter 수집이 실패한 주기는 이 포탈이 수집합니다(작업자 프로세스가 죽거나 뜨지 못하는 경우는 그 작업자가 멈출 때까지 기다린 뒤 되가져옵니다)${n0(v.probationMs) != null ? `(${Math.round(v.probationMs / 60_000)}분 안에 성공하지 못하면 포탈에 둡니다)` : ''}.` });
  if (s.kept > 0) out.push({ tone: 'amber', text: `${s.kept}곳은 작업자의 첫 수집이 성공하지 못해 이 포탈에 두었습니다(아래 표의 사유). ‘다시 배정’ 을 누르면 다시 시도합니다.` });
  return out;
}

/** 작업자 수 고르기 — [{ value, label }]. 0 = 자동. 상한은 응답의 countMax 와 대상 수(둘 다 모르면 자동만 — 상한을 지어내지 않는다). */
export function countChoices(v) {
  const cap = n0(v?.countMax); const elig = n0(v?.summary?.eligible);
  const max = cap == null || elig == null ? 0 : Math.max(1, Math.min(cap, Math.max(1, elig)));
  const auto = n0(v?.autoCount);
  const out = [{ value: 0, label: auto != null && auto > 0 ? `자동(${auto}개)` : '자동' }];
  for (let i = 1; i <= max; i += 1) out.push({ value: i, label: `${i}개` });
  // 저장된 값이 선택지 밖이면(상한이 바뀜 · 대상이 줄어듦) 그 값도 보인다 — 고르지 않은 값이 고른 것처럼 보이지 않게.
  const cur = n0(v?.configured?.count);
  if (cur != null && cur > max) out.push({ value: cur, label: `${cur}개(저장된 값)` });
  return out;
}

/** 다시 띄운 횟수 칸 — ‘0’ · ‘1 · 11시간 전’(마지막으로 끝난 때). */
export function restartText(w, now = Date.now()) {
  const n = n0(w?.restarts);
  if (n == null) return '—';
  if (n === 0 || !w.lastExit?.at || w.lastExit.requested) return String(n);   // 운영자가 끈 것(요청한 끝남)은 '끝난 때' 로 보이지 않는다
  return `${n} · ${relAgo(w.lastExit.at, now)}`;
}

/** 쓰기 잠금 사유(빈 글이면 쓸 수 있다). 서버가 다시 판정한다 — 이것은 버튼을 미리 잠그는 안내다. */
export function writeLock(user, { unreadLocked = false } = {}) {
  if (unreadLocked) return '설정 파일을 읽지 못해 바꿀 수 없습니다.';
  if (user?.settingsOwnerTier === true || user?.name === 'Anonymous') return '';
  // 이 화면에 들어온 계정은 이미 설정 소유자 목록에 있다 — 잠기는 까닭은 '소유자 등급' 이 아니어서다(소유자 ∧ 전체 범위 — 범위가 지정된 소유자는 바꾸지 못한다).
  return '설정 소유자 등급(전체 범위) 계정만 바꿀 수 있습니다 — 이 계정은 조회만 됩니다(켜고 끄기 · 작업자 수 · 고정 · 다시 배정 · 다시 시도).';
}

/** 켜기 전 확인 문구. 작업자 수를 모르면(코어 수를 못 읽음 · 자동 계산 없음) 수를 말하지 않는다(‘0개로 넘길까요’ 가 아니다). */
export function enableConfirm(v) {
  const c = n0(v?.configured?.count); const a = n0(v?.autoCount);
  const n = c != null && c > 0 ? c : a != null && a > 0 ? a : null;
  return `vCenter · VM 수집을 ${n == null ? '작업자 프로세스' : `작업자 프로세스 ${n}개`}로 넘길까요?\n\n· vCenter 마다 작업자의 첫 수집이 성공한 것을 확인한 뒤에 넘깁니다(그 전에는 이 포탈이 수집합니다 — 작업자 프로세스가 뜨지 못하면 멈출 때까지 잠시 값이 늦을 수 있습니다).\n· ‘끄기’ 를 누르면 이 포탈이 다시 직접 수집합니다.`;
}
export const DISABLE_CONFIRM = '수집 작업자를 끌까요?\n\n작업자가 끝난 것을 확인한 뒤에 이 포탈이 다시 직접 수집합니다.';

/** 꺼져 있을 때의 '켜면 이렇게 나눕니다' 설명 — 작업자 수를 손으로 정해 두었으면 '자동 계산' 이라 하지 않는다. */
export function planDesc(v) {
  const base = `코어 ${intText(v?.cores)}개 · 직접 수집 vCenter ${intText(v?.summary?.eligible)}곳`;
  const hand = n0(v?.configured?.count) > 0;
  const n = Array.isArray(v?.plan) ? v.plan.length : null;
  return hand
    ? `${base} — 작업자 수를 손으로 정해 둔 기준입니다${n != null ? `(${n}개)` : ''}. VM 수가 고르게 나뉩니다. 켠 뒤에도 바꿀 수 있습니다.`
    : `${base} 기준 자동 계산입니다(VM 수가 고르게). 켠 뒤에도 바꿀 수 있습니다.`;
}

/** 표가 상한에서 잘렸을 때의 안내(잘리지 않았으면 빈 글) — 몇 곳 가운데 몇 곳을 보이는지 밝힌다. */
export function limitNote(total, limit) {
  const t = n0(total); const l = n0(limit);
  if (t == null || l == null || l <= 0 || t <= l) return '';
  return `vCenter ${intText(t)}곳 가운데 ${intText(l)}곳만 보입니다 — 표 제목을 눌러 정렬하면 그 순서의 앞 ${intText(l)}곳이 보입니다.`;
}

/** 다시 읽기에 실패했을 때의 줄 — 아래 값이 언제 읽은 것인지 밝힌다(시각을 모르면 그 말을 하지 않는다). */
export function staleReadText(error, readAt, now = Date.now()) {
  const when = whenText(readAt, now) ? `${whenText(readAt, now)} ` : '';
  return `다시 읽지 못했습니다(${readFailText(error)}) — 아래는 ${when}마지막으로 읽은 값입니다. 그 뒤의 변화는 보이지 않습니다.`;
}

/** 조회 실패의 까닭 — 브라우저 · 통신 계층의 원문('Failed to fetch' · '/path -> 502')은 풀어 쓴다. 서버가 준 사유는 그대로(300자). */
export function readFailText(error) {
  const raw = String(error?.message ?? error ?? '').trim();
  const status = n0(error?.status);
  if (/^(TypeError: )?(Failed to fetch|NetworkError|Load failed)/i.test(raw) || raw === '') return '서버에 닿지 못했습니다';
  const m = /-> (\d{3})$/.exec(raw);
  const code = m ? Number(m[1]) : status;
  if (m || raw === 'forbidden') return code === 403 || raw === 'forbidden' ? '권한이 없습니다' : `서버 응답 ${code}`;
  return raw.slice(0, 300);
}
/** 주기 조회를 이어 갈 것인가 — 켜져 있거나 켜 두었을 때만(꺼짐은 한 번) · 권한이 없다는 답(403)을 받았으면 멈춘다(화면 규약 — 같은 403 을 15초마다 만들지 않는다). */
export const POLL_MS = 15_000;
export function pollMs(v, error) {
  if (n0(error?.status) === 403) return 0;
  return v && (v.enabled || v.configured?.enabled || v.applying) ? POLL_MS : 0;
}
/** 쓰기 뒤 한 번 더 읽기까지(ms) — 저장 응답은 다음 수집 주기가 맞추기 전의 모습이다(띄우는 중 · 켜는 중). 15초 뒤의 주기 조회를 기다리지 않는다. */
export const RECHECK_MS = 2_500;
/** vCenter 배정 표의 설명 한 줄 — 켜짐 · 꺼짐 · 켤 수 없음(켤 수 없을 때 ‘켜면 넘어갑니다’ 라 말하지 않는다). */
export function targetsDesc(v) {
  // 켜는 중(저장은 됐고 다음 주기 전)에는 '켜면 …' 이라 하지 않는다
  if (!v?.enabled && v?.applying === 'on') return '다음 수집 주기부터 아래 vCenter 를 작업자에게 넘깁니다. 법인 엣지가 수집하는 vCenter 는 그대로 둡니다.';
  if (v?.enabled) return '새 vCenter 는 가장 가벼운 작업자에 붙이고, 이미 맡은 vCenter 는 옮기지 않습니다(고르게 다시 나누려면 ‘다시 배정’). 담당 작업자를 골라 고정할 수 있습니다(다음 주기에 그 vCenter 만 옮깁니다).';
  // 직접 수집하는 vCenter 가 하나도 없어 켤 수 없는 경우에 '이 포탈이 직접 수집합니다' 라 하지 않는다(위 줄과 반대로 읽혔다).
  if (v?.cannot?.code === 'no-targets') return '아래 vCenter 가운데 이 포탈이 직접 수집하는 것이 없습니다(법인 엣지 위임 · 점검 중 · 사용 안 함) — 작업자에 넘길 대상이 없습니다.';
  if (v?.cannot) return '지금은 아래 vCenter 를 이 포탈이 직접 수집합니다(법인 엣지가 수집하는 vCenter 는 엣지가 수집합니다).';
  return '켜면 아래 vCenter 가 작업자에게 넘어갑니다. 법인 엣지가 수집하는 vCenter 는 그대로 둡니다.';
}

/** 실행 뒤 성공 안내를 지우기까지(ms) — 지우지 않으면 다음 주기의 값 위에 옛 안내가 계속 남는다. 실패 안내는 지우지 않는다(읽을 때까지). */
export const OK_MSG_MS = 8_000;
