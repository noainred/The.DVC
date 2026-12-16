/**
 * 설정 › 수집 주기·임계 › 수집 작업자 — 문구 · 판정(순수 · collectWorkerText.test.js 가 고정). 설계 docs/design/multi-process(1단계 시안 ① ② ③ ④).
 *
 * 규약: 못 읽은 값(null)은 ‘—’ 이고 단위를 붙이지 않는다(0 으로 쓰지 않는다) · 늦은 값은 ‘오래됨’(정상으로 칠하지 않는다) ·
 * 주기 · 상한 숫자는 서버 응답의 것을 쓴다(여기 박지 않는다) · CPU 는 한 코어 = 100% 기준.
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

/** 작업자 상태 → 글 · 색. */
export function workerState(w) {
  switch (w?.state) {
    case 'ready': return { label: n0(w.inflight) > 0 ? '수집 중' : '대기', color: 'green' };
    case 'starting': return { label: '띄우는 중', color: 'amber' };
    case 'backoff': return { label: '다시 띄우는 중', color: 'amber' };
    case 'halted': return { label: '멈춤', color: 'red' };
    case 'stopped': return { label: '꺼짐', color: 'gray' };
    default: return { label: String(w?.state || '—'), color: 'gray' };
  }
}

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

/** vCenter 한 줄의 상태 칸 — { label, color, note }. 늦은 값은 정상으로 칠하지 않는다. */
export function targetStatus(t, { now = Date.now(), intervalMs = null } = {}) {
  if (!t) return { label: '—', color: 'gray', note: '' };
  if (t.phase === 'site') return { label: '엣지가 수집', color: 'gray', note: '' };
  if (t.phase === 'maintenance') return { label: '점검 중', color: 'gray', note: '' };
  if (t.phase === 'disabled') return { label: '사용 안 함', color: 'gray', note: '' };
  if (t.authStopped) return { label: '인증 실패로 멈춤', color: 'red', note: 'vCenter 등록의 계정 · 비밀번호를 고치면 다시 수집합니다' };
  if (t.phase === 'kept') return { label: '포탈에 둠', color: 'amber', note: t.keptReason || '' };
  if (t.phase === 'fallback') return { label: '포탈이 되가져옴', color: 'amber', note: t.fallbackReason || '' };
  if (t.phase === 'probation') {
    const s = n0(t.firstTryAt) != null ? Math.max(0, Math.round((now - t.firstTryAt) / 1000)) : null;
    return { label: '넘기는 중', color: 'amber', note: `작업자의 첫 수집을 기다리는 중${s != null ? `(${s}초째)` : ''}${t.lastError ? ` — 마지막 오류: ${t.lastError}` : ''}` };
  }
  if (t.stale || t.status === 'unreachable') return { label: '오래됨', color: 'amber', note: t.lastError || '' };
  if (t.phase === 'worker' && n0(t.lastOkAt) != null && n0(intervalMs) != null && now - t.lastOkAt > intervalMs * 3) return { label: '오래됨', color: 'amber', note: t.lastError || '' };
  if (t.lastError && t.phase === 'worker' && (n0(t.lastErrorAt) ?? 0) > (n0(t.lastOkAt) ?? 0)) return { label: '수집 실패', color: 'amber', note: t.lastError };
  if (t.status === 'connected') return { label: '정상', color: 'green', note: '' };
  if (t.status === 'pending' || t.status == null) return { label: '첫 수집 전', color: 'gray', note: '' };
  return { label: String(t.status), color: 'gray', note: '' };
}

/** 머리 배지 — 가장 무거운 상태 하나. */
export function headBadge(v) {
  if (!v) return { label: '읽는 중', color: 'gray' };
  if (!v.enabled) {
    if (v.configured?.enabled && v.reason) return { label: '켜 두었지만 돌지 않음', color: 'amber' };
    if (v.cannot) return { label: '켤 수 없음', color: 'gray' };
    return { label: '꺼짐', color: 'gray' };
  }
  const s = v.summary || {};
  if (s.workersHalted > 0) return { label: `작업자 ${s.workersHalted}개 멈춤 · 포탈이 되가져옴`, color: 'red' };
  if (s.workersDown > 0) return { label: `작업자 ${s.workersDown}개 다시 띄우는 중`, color: 'amber' };
  if (s.probation > 0) return { label: `넘기는 중 ${intText(s.handed)} / ${intText(s.assigned)}`, color: 'amber' };
  if (s.kept > 0) return { label: `켜짐 · ${s.kept}곳은 포탈에 둠`, color: 'amber' };
  return { label: `켜짐 · 작업자 ${intText(s.workersReady)}개 정상`, color: 'green' };
}

/** 머리 아래 설명 한 줄(켜짐 · 꺼짐). */
export function headDesc(v) {
  if (v?.enabled) return 'vCenter · VM 수집을 별도 프로세스가 맡습니다. 이 포탈 프로세스는 결과를 받아 합치고 보여 주는 일만 합니다.';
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
    { k: 'portal', label: '포탈 프로세스', value: pctText(main), sub: mainSrc ? `${mainSrc} · 최근 30초 · 한 코어 = 100%` : '아직 측정 전입니다(기동 뒤 30초)' },
  ];
  if (v.enabled) {
    cards.push({ k: 'workers', label: '작업자 CPU 합', value: pctText(cpuSum),
      sub: cpuSum != null && cores != null ? `${cores}코어 중 약 ${Math.round(cpuSum) / 100}코어 · 한 코어 = 100%` : '작업자가 아직 값을 보내지 않았습니다' });
  } else {
    cards.push({ k: 'server', label: '이 서버', value: cores == null ? '—' : `${cores}코어`, sub: p.memTotal != null ? `메모리 ${memText(p.memTotal)}${p.memAvailable != null ? ` · 쓸 수 있는 ${memText(p.memAvailable)}` : ''}` : '' });
  }
  cards.push({ k: 'targets', label: v.enabled ? '수집 대상' : '이 포탈이 직접 수집',
    value: `vCenter ${intText(s.eligible)} · VM ${vmsText}`,
    sub: [s.hosts != null ? `호스트 ${intText(s.hosts)}` : '', v.enabled ? `작업자가 맡은 것 ${intText(s.handed)} / ${intText(s.eligible)}` : '', s.site > 0 ? `법인 엣지가 수집 ${s.site}곳은 그대로` : ''].filter(Boolean).join(' · ') });
  if (v.enabled) {
    cards.push({ k: 'oldest', label: '가장 오래된 수집', value: agoText(s.oldestOkAt, now),
      sub: [n0(v.intervalMs) != null ? `수집 주기 ${Math.round(v.intervalMs / 1000)}초` : '', s.late != null ? `늦은 vCenter ${s.late}` : '', s.neverOk > 0 ? `아직 못 받은 ${s.neverOk}` : ''].filter(Boolean).join(' · ') });
    cards.push({ k: 'mem', label: '작업자 메모리 합', value: memText(s.workerRss),
      sub: [p.memTotal != null ? `서버 ${memText(p.memTotal)} 중` : '', p.rss != null ? `포탈 ${memText(p.rss)}` : ''].filter(Boolean).join(' · ') });
  }
  return cards;
}

/** 정상이 아닐 때의 안내 줄들 — [{ tone:'red'|'amber'|'gray', text, worker? }]. */
export function notices(v, now = Date.now()) {
  if (!v) return [];
  const out = [];
  if (v.registryUnread) out.push({ tone: 'amber', text: 'vCenter 등록부를 읽지 못했습니다 — 아래 목록이 비어 있어도 등록된 vCenter 가 없다는 뜻이 아닙니다.' });
  if (!v.enabled) {
    if (v.configured?.enabled && v.reason) out.push({ tone: 'amber', text: `켜 두었지만 작업자가 돌지 않습니다 — ${v.reason}` });
    else if (v.cannot) out.push({ tone: 'gray', text: v.cannot.reason });
    return out;
  }
  for (const w of v.workers || []) {
    if (w.state === 'halted') {
      out.push({ tone: 'red', worker: w.name, text: `${w.name} 이(가) 계속 죽어 멈췄습니다${w.haltReason ? ` — ${w.haltReason}` : ''}. 담당 vCenter ${intText(w.vcenters)}곳은 이 포탈이 직접 수집합니다(작업자가 끝난 것을 확인한 뒤에만 되가져옵니다).` });
    } else if (w.state === 'backoff' || w.state === 'starting') {
      const ex = w.lastExit;
      const why = ex ? (ex.signal ? `종료 신호 ${ex.signal}` : ex.code != null ? `종료 코드 ${ex.code}` : '') : '';
      out.push({ tone: 'amber', worker: w.name, text: `${w.name} 을(를) 다시 띄우는 중입니다${ex?.at ? ` — ${agoText(ex.at, now)}에 끝났습니다${why ? `(${why})` : ''}` : ''}. 그동안 담당 vCenter ${intText(w.vcenters)}곳의 값은 마지막 값(오래됨)으로 보입니다.` });
    }
    if (n0(w.talkDropped) > 0) out.push({ tone: 'amber', worker: w.name, text: `${w.name} 의 물음 · 알림 ${intText(w.talkDropped)}건을 상한을 넘겨 버렸습니다(정상에서는 생기지 않습니다 — 서버 로그 확인).` });
  }
  const s = v.summary || {};
  if (s.probation > 0) out.push({ tone: 'amber', text: `vCenter 를 넘기는 중입니다(${intText(s.handed)} / ${intText(s.assigned)}) — 작업자의 첫 수집이 성공한 것을 확인한 뒤에 넘김으로 굳힙니다. 그 전에 실패한 주기는 이 포탈이 수집합니다${n0(v.probationMs) != null ? `(${Math.round(v.probationMs / 60_000)}분 안에 성공하지 못하면 포탈에 둡니다)` : ''}.` });
  if (s.kept > 0) out.push({ tone: 'amber', text: `${s.kept}곳은 작업자의 첫 수집이 성공하지 못해 이 포탈에 두었습니다(아래 표의 사유). ‘다시 배정’ 을 누르면 다시 시도합니다.` });
  return out;
}

/** 작업자 수 고르기 — [{ value, label }]. 0 = 자동. 상한은 응답의 countMax 와 대상 수. */
export function countChoices(v) {
  const max = Math.max(1, Math.min(n0(v?.countMax) ?? 16, Math.max(1, n0(v?.summary?.eligible) ?? 1)));
  const auto = n0(v?.autoCount);
  const out = [{ value: 0, label: `자동(${auto != null && auto > 0 ? auto : '—'})` }];
  for (let i = 1; i <= max; i += 1) out.push({ value: i, label: `${i}개` });
  return out;
}

/** 다시 띄운 횟수 칸 — ‘0’ · ‘1 · 11시간 전’(마지막으로 끝난 때). */
export function restartText(w, now = Date.now()) {
  const n = n0(w?.restarts);
  if (n == null) return '—';
  if (n === 0 || !w.lastExit?.at) return String(n);
  return `${n} · ${relAgo(w.lastExit.at, now)}`;
}

/** 쓰기 잠금 사유(빈 글이면 쓸 수 있다). 서버가 다시 판정한다 — 이것은 버튼을 미리 잠그는 안내다. */
export function writeLock(user, { unreadLocked = false } = {}) {
  if (unreadLocked) return '설정 파일을 읽지 못해 바꿀 수 없습니다.';
  if (user?.settingsOwnerTier === true || user?.name === 'Anonymous') return '';
  return '설정 소유자만 켜고 끌 수 있습니다.';
}

/** 켜기 전 확인 문구. */
export function enableConfirm(v) {
  const n = v?.configured?.count > 0 ? v.configured.count : v?.autoCount;
  return `vCenter · VM 수집을 ${n == null ? '작업자 프로세스' : `작업자 프로세스 ${n}개`}로 넘길까요?\n\n· vCenter 마다 작업자의 첫 수집이 성공한 것을 확인한 뒤에 넘깁니다(그 전에는 이 포탈이 수집합니다).\n· ‘끄기’ 를 누르면 이 포탈이 다시 직접 수집합니다.`;
}
export const DISABLE_CONFIRM = '수집 작업자를 끌까요?\n\n작업자가 끝난 것을 확인한 뒤에 이 포탈이 다시 직접 수집합니다.';
