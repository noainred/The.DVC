/**
 * osSecurityText.js — 'OS 보안 점검' 화면의 글 · 표기(v3.78). **순수**(React · api.js 를 부르지 않는다 — vitest node 환경).
 *
 * 규칙(루트 CLAUDE.md '화면'):
 *  - 값이 없으면 단위 없이 '—'. 못 읽음 · 판정 부족은 0 점이 아니다 — 점수 칸에 그 사실을 글로 쓴다.
 *  - 결과 · 상태 어휘는 서버(ossec/judge.js · handlers.js)의 코드와 1:1 이다.
 *  - 글에 백틱을 쓰지 않는다(BoldText 는 **강조** 만 읽는다).
 */
import { numOrNull } from '../../numOrNull.js';
import { unitText } from '../unitText.js';
import { portalTimeLabel } from './isiduText.js';

export const RESULT_TEXT = Object.freeze({ pass: '통과', fail: '실패', na: '해당 없음', unread: '못 읽음', exception: '예외' });
export const RESULT_TONE = Object.freeze({ pass: 'ok', fail: 'bad', na: 'muted', unread: 'warn', exception: 'muted' });
export const SEVERITY_TEXT = Object.freeze({ high: '높음', medium: '보통', low: '낮음' });
export const STATE_TEXT = Object.freeze({ ok: '점검함', unread: '못 읽음', busy: '겹침(건너뜀)' });
export const WEEKDAYS = Object.freeze(['일', '월', '화', '수', '목', '금', '토']);
export const MODE_TEXT = Object.freeze({ all: '전부', selected: '고른 대상만', off: '끔' });
export const SKIP_TEXT = Object.freeze({ null: '직접 수집', site: '엣지 위임 — 2차', disabled: '꺼진 vCenter', maintenance: '점검중', invalid: '설정 오류' });
const SKIPPED_LABEL = Object.freeze({ off: '끈 vCenter', notSelected: '고르지 않음', excluded: '뺀 대상', excludedExpired: '뺀 대상(날짜 지남)', notCollectable: '꺼진 VM', notRequested: '고르지 않음(이번 점검)', delegated: '엣지 위임 vCenter(2차)' });

/** 점수 칸 — 숫자 또는 왜 숫자가 없는지. */
export function scoreText(row) {
  if (!row) return '—';
  if (row.state === 'unread') return '못 읽음';
  if (row.state === 'busy') return '겹침';
  if (row.scoreState === 'insufficient') return '판정 부족';
  const n = numOrNull(row.score);
  return n == null ? '—' : String(n);
}
/** 점수 정렬 값 — 못 읽음 · 판정 부족은 뒤로(sortableText 는 data-sort 가 비면 뒤로 보낸다). */
export const scoreSort = (row) => (row?.state === 'ok' && row.scoreState === 'ok' && numOrNull(row.score) != null ? String(row.score).padStart(3, '0') : '');
export function scoreTone(row) {
  if (!row || row.state !== 'ok' || row.scoreState !== 'ok') return 'muted';
  const n = numOrNull(row.score);
  if (n == null) return 'muted';
  return n >= 80 ? 'ok' : n >= 60 ? 'warn' : 'bad';
}
/** 지난 점검 대비 — 둘 다 있을 때만. */
export function deltaText(cur, prev) {
  const a = numOrNull(cur); const b = numOrNull(prev);
  if (a == null || b == null) return '—';
  const d = a - b;
  return d === 0 ? '변화 없음' : `${d > 0 ? '+' : ''}${d}`;
}
export function avgDeltaText(d) {
  const n = numOrNull(d);
  if (n == null) return '—';
  return n === 0 ? '변화 없음' : `${n > 0 ? '+' : ''}${n}점`;
}
/** 회차의 건너뛴 수 — 0 은 싣지 않는다. */
export function skippedText(sk) {
  if (!sk || typeof sk !== 'object') return '';
  return Object.entries(sk).filter(([, n]) => Number.isSafeInteger(n) && n > 0).map(([k, n]) => `${SKIPPED_LABEL[k] || k} ${n.toLocaleString('ko-KR')}`).join(' · ');
}
/** 주기 문구 — 시각은 포탈 시각(서버 PORTAL_TZ_OFFSET_MIN — offsetMin). 이름은 공용 portalTimeLabel('한국 시각' · 'UTC±h'). */
export const scheduleText = (cfg, offsetMin) => (cfg?.enabled ? `매주 ${WEEKDAYS[cfg.schedule?.weekday] ?? '?'}요일 ${String(cfg.schedule?.hour ?? '?').padStart(2, '0')}시(${portalTimeLabel(offsetMin)})` : '꺼짐 — 주기 점검을 돌리지 않습니다');
export const triggerText = (t) => (t === 'schedule' ? '주기' : t === 'manual' ? '수동' : '—');
/** 빼기 · 예외의 기한 상태 — 날짜가 지나도 저절로 다시 넣지 않는다(결정 24). */
export function untilState(until, now) {
  const u = numOrNull(until);
  if (u == null) return { text: '—', tone: 'muted', expired: false };
  if (u <= now) return { text: '날짜 지남 — 계속 뺌', tone: 'warn', expired: true };
  const days = Math.ceil((u - now) / 86_400_000);
  return { text: `${days}일 남음`, tone: days <= 7 ? 'warn' : 'ok', expired: false };
}
/** 'N일 뒤' 입력 → 기한(ms). 1 ~ 365 만. */
export function untilFromDays(days, now) {
  const d = Number(String(days ?? '').trim());
  if (!Number.isSafeInteger(d) || d < 1 || d > 365) return null;
  return now + d * 86_400_000;
}
export const unreadReasonsText = (list) => (Array.isArray(list) ? list.slice(0, 3).map((r) => `${r.reason} ${Number(r.n).toLocaleString('ko-KR')}`).join(' · ') : '');
/** 수 + 단위 — 값이 없으면 단위 없이 '—'. 판정은 공용 unitText(Chromium 판독: 서비스가 멈췄을 때 '—대'). 수가 아닌 글은 값이 아니다. */
export const withUnit = (v, unit) => unitText(numOrNull(v), unit, { fmt: (x) => x.toLocaleString('ko-KR') });
/** 바이트 → 사람 단위(값이 없으면 '—'). */
export function bytesText(n) {
  const b = numOrNull(n);
  if (b == null || b < 0) return '—';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))}KB`;
  if (b < 1024 ** 3) return `${(b / 1024 / 1024).toFixed(1)}MB`;
  return `${(b / 1024 ** 3).toFixed(2)}GB`;
}
export function uptimeText(ms) {
  const n = numOrNull(ms);
  if (n == null || n < 0) return '—';
  const m = Math.floor(n / 60_000);
  if (m < 60) return `${m}분`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}시간 ${m % 60}분`;
  return `${Math.floor(h / 24)}일 ${h % 24}시간`;
}
/** 회차의 ' · 한 수 / 대상 수' — 범위 계정은 전 법인 수를 받지 않으므로(서버가 뺀다) 그때는 붙이지 않는다. */
export function runCountText(r) {
  if (!r || numOrNull(r.planned) == null) return '';
  return ` · ${withUnit(r.done, '')} / ${withUnit(r.planned, '대')}`;
}
/** 보안 서비스를 누가 띄우나(서버 ossec/supervisor.js 의 mode) → 화면 글. */
export function supervisorText(sup) {
  if (!sup || !sup.mode) return '—';
  if (sup.mode === 'systemd') return 'systemd 단위(격리 — 설정 폴더를 가리고 읽기 전용 · 네트워크 없음)';
  if (sup.mode === 'off') return '띄우지 않음(OSSEC_SERVICE=off)';
  if (sup.external) return '포탈의 자식 대신 이미 돌던 보안 서비스를 씀';
  return '포탈의 자식 프로세스(OS 격리 없음)';
}
/** 응답이 없을 때 어디를 보라고 할지 — 길마다 다르다(지어내지 않는다: 모르면 일반 안내). */
export function supervisorHint(sup) {
  if (sup?.mode === 'systemd') return "서버에서 'systemctl status vmware-portal-sec' 로 확인하세요.";
  if (sup?.mode === 'off') return 'OSSEC_SERVICE=off 라 포탈이 보안 서비스를 띄우지 않습니다 — portal.env 에서 그 줄을 지우고 포탈을 다시 시작하세요.';
  if (sup?.mode === 'child') {
    const ex = sup.lastExit;
    const why = ex ? ` 마지막으로 끝난 코드 ${ex.code ?? '—'}${ex.signal ? `(${ex.signal})` : ''}.` : '';
    return `포탈이 보안 서비스를 자식 프로세스로 다시 띄우는 중일 수 있습니다(띄운 횟수 ${Number.isSafeInteger(sup.starts) ? sup.starts : '—'}).${why} 포탈 로그의 [ossec] 줄을 보세요.`;
  }
  return '포탈 로그의 [ossec] 줄을 보세요.';
}
/** 서버 오류 → 화면 글. 503 은 '보안 서비스 응답 없음'. */
export function errorText(e) {
  const st = e?.status ?? e?.s;
  const body = e?.body ?? e?.j;
  if (st === 503 || body?.error === 'ossec-unavailable') return body?.message || '보안 서비스가 응답하지 않습니다';
  if (st === 403) return body?.reason || body?.message || '권한이 없습니다';
  if (st === 409) return body?.message || '다른 작업과 겹쳤습니다 — 새로 읽고 다시 하세요';
  return body?.message || String(e?.message || e || '오류');
}
