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
  if (row.scoreState === 'noadmin') return '관리자 아님';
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
/** 'N일 뒤' 입력 → 기한(ms). 1 ~ maxDays(서버 값 — 기본 365)만. */
export function untilFromDays(days, now, maxDays = 365) {
  const d = Number(String(days ?? '').trim());
  const max = Number.isSafeInteger(maxDays) && maxDays > 0 ? maxDays : 365;
  if (!Number.isSafeInteger(d) || d < 1 || d > max) return null;
  return now + d * 86_400_000;
}
/** 예외의 기한 — 빼기('계속 뺌')와 달리 기한이 지나면 원래 결과로 돌아간다(5축 4-2). */
export function exceptionUntilText(until, now) {
  const u = untilState(until, now);
  return u.expired ? '기한 지남 — 원래 결과로 돌아감' : u.text;
}
/** 비율 → 글('3분의 2' · '50%'). 값이 없으면 '기준'. */
export function ratioText(r) {
  const x = numOrNull(r);
  if (x == null || x <= 0 || x > 1) return '기준';
  if (Math.abs(x - 2 / 3) < 1e-9) return '3분의 2';
  return `${Math.round(x * 100)}%`;
}
/** 상세의 '통과 ÷ 판정' — 둘 다 못 읽었으면 '—'(null 을 0 으로 더하지 않는다 — 5축 4-1). */
export function judgedText(d) {
  const p = numOrNull(d?.pass); const f = numOrNull(d?.fail);
  if (p == null && f == null) return '—';
  return `통과 ${withUnit(p ?? 0, '')} ÷ 판정 ${withUnit((p ?? 0) + (f ?? 0), '')}`;
}
/** 이력 한 칸 — 점수가 없으면 그 이유(판정 부족 · 판정 없음)를 서버의 점수 상태로(5축 4-4). */
export function historyScoreText(h) {
  if (!h) return '—';
  if (h.state !== 'ok') return STATE_TEXT[h.state] || h.state || '—';
  const n = numOrNull(h.score);
  if (n != null) return String(n);
  if (h.scoreState === 'insufficient') return '판정 부족';
  if (h.scoreState === 'noadmin') return '관리자 아님';
  if (h.scoreState === 'none') return '판정 없음';
  return '—';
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
  if (sup.mode === 'systemd') return 'systemd 단위(격리 — 다른 OS 계정 · 포탈 프로세스를 보지 못함 · 설정 폴더를 가림 · 읽기 전용 · 네트워크 없음)';
  if (sup.mode === 'off') return '띄우지 않음(OSSEC_SERVICE=off)';
  if (sup.mode === 'not-installed') return sup.reason === 'windows' ? '쓸 수 없음 — 이 판은 Linux 의 격리 단위만(Windows 서버)' : '설치 필요 — 이 서버에 격리 단위가 없습니다';
  if (sup.external) return '데모용 자식 대신 이미 돌던 보안 서비스를 씀';
  return '데모 · 개발용 자식 프로세스(OS 격리 없음 — 데이터 원천이 mock 일 때만)';
}
/** 설치가 필요한 이유 — 서버 판정(mode.js reason)마다. 운영에서 보안 서비스는 격리 단위 하나뿐이다(2026-12-04 사용자 결정). */
export function notInstalledText(reason) {
  if (reason === 'windows') return 'Windows 서버에서는 보안 서비스를 쓸 수 없습니다(이 판은 Linux 의 격리 단위만) — Linux 포탈에서 점검하세요.';
  if (reason === 'unit-env') return '포탈 단위에 보안 서비스 줄이 반쪽만 있습니다(OSSEC_DIR 이 없거나 절대 경로가 아님) — 이 판의 install.sh 를 root 로 다시 실행하세요.';
  if (reason === 'off') return '보안 서비스를 꺼 두었습니다(OSSEC_SERVICE=off).';
  return '이 서버에는 보안 서비스가 설치되지 않았습니다 — 오프라인 설치 패키지의 install.sh 를 root 로 한 번 실행하면 격리 단위로 설치됩니다(자동 업그레이드는 root 가 아니라 단위를 깔 수 없습니다).';
}
/** 설치 필요 알림의 굵은 줄 — 사유마다(꺼짐 · Windows 를 '설치되지 않았습니다' 로 부르지 않는다 — 5축 D4 · 반증 3-8). */
export function notInstalledTitle(reason) {
  if (reason === 'off') return '보안 서비스를 꺼 두었습니다 — OS 보안 점검을 돌리지 않습니다.';
  if (reason === 'windows') return '이 Windows 서버에서는 OS 보안 점검을 돌리지 않습니다.';
  if (reason === 'unit-env') return '보안 서비스 설치가 반쪽입니다 — OS 보안 점검을 돌리지 않습니다.';
  return '이 서버에는 보안 서비스가 설치되지 않았습니다 — OS 보안 점검을 돌리지 않습니다.';
}
/** 그 알림에서 할 일 한 줄 — 굵은 줄과 같은 말을 되풀이하지 않는다(Chromium 판독: 같은 문장이 두 번). */
export function notInstalledAction(reason) {
  if (reason === 'off') return 'portal.env 에서 OSSEC_SERVICE=off 줄을 지우고 포탈을 다시 시작하면 씁니다 — 격리 단위가 설치된 서버만이고, 없으면 설치 필요로 바뀝니다.';
  if (reason === 'windows') return '이 판의 보안 서비스는 Linux 의 격리 단위만 지원합니다 — Linux 포탈에서 점검하세요.';
  if (reason === 'unit-env') return '포탈 단위의 OSSEC_DIR 이 없거나 절대 경로가 아닙니다(직접 고친 단위 · portal.env 의 OSSEC_ 줄 확인) — 이 판의 install.sh 를 root 로 다시 실행하세요.';
  return '오프라인 설치 패키지의 install.sh 를 root 로 한 번 실행하면 격리 단위(포탈과 다른 OS 계정)로 설치됩니다 — 자동 업그레이드는 root 가 아니라 단위를 깔 수 없습니다.';
}
/** 응답이 없을 때 어디를 보라고 할지 — 길마다 다르다(지어내지 않는다: 모르면 일반 안내). */
export function supervisorHint(sup) {
  if (sup?.mode === 'systemd') return "서버에서 'systemctl status vmware-portal-sec' 로 확인하세요.";
  if (sup?.mode === 'off') return 'OSSEC_SERVICE=off 라 보안 서비스를 쓰지 않습니다 — portal.env 에서 그 줄을 지우고 포탈을 다시 시작하세요.';
  if (sup?.mode === 'not-installed') return notInstalledText(sup.reason);
  if (sup?.mode === 'child') {
    const ex = sup.lastExit;
    const why = ex ? ` 마지막으로 끝난 코드 ${ex.code ?? '—'}${ex.signal ? `(${ex.signal})` : ''}.` : '';
    return `데모 · 개발 실행 — 포탈이 보안 서비스를 자식 프로세스로 다시 띄우는 중일 수 있습니다(띄운 횟수 ${Number.isSafeInteger(sup.starts) ? sup.starts : '—'}).${why} 포탈 로그의 [ossec] 줄을 보세요.`;
  }
  return '포탈 로그의 [ossec] 줄을 보세요.';
}
/** 503 본문이 '설치 필요' 인가 — '응답 없음' 과 다르게 보인다(서비스가 죽은 것이 아니라 이 서버에 없다). */
export const isNotInstalled = (body) => body?.error === 'ossec-not-installed';
/** 서버 오류 → 화면 글. 503 은 '보안 서비스 응답 없음'. */
export function errorText(e) {
  const st = e?.status ?? e?.s;
  const body = e?.body ?? e?.j;
  if (isNotInstalled(body)) return body?.message || notInstalledText(body?.reason);
  if (st === 503 || body?.error === 'ossec-unavailable') return body?.message || '보안 서비스가 응답하지 않습니다';
  if (st === 403) return body?.reason || body?.message || '권한이 없습니다';
  if (st === 409) return body?.message || '다른 작업과 겹쳤습니다 — 새로 읽고 다시 하세요';
  return body?.message || String(e?.message || e || '오류');
}
