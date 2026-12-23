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
const SKIPPED_LABEL = Object.freeze({ off: '끈 vCenter', notSelected: '고르지 않음', excluded: '뺀 대상', excludedExpired: '뺀 대상(날짜 지남)', notCollectable: '꺼진 VM', notRequested: '고르지 않음(이번 점검)', delegated: '엣지 위임 vCenter(2차)', system: '시스템 VM(vCLS)' });
/** '점검 범위 밖' 이 무엇인가 — 서버 실행기가 범위 밖으로 세는 경우(인벤토리에 없음 · 등록부에서 끈 · 위임 vCenter · 점검 설정에서 끈 vCenter · 고른 대상만 방식에서 고르지 않음). */
export const GONE_TEXT = '인벤토리에 없음 · 끈 · 위임 vCenter · 점검 설정에서 끈 vCenter · 고른 대상만 방식에서 고르지 않은 대상';

/**
 * 대상 상세의 '범위 밖' 한 줄 — 서버 goneReason 마다(X1). 'off' · 'notSelected' 는 설정이 정한 것이라 goneAt 이 null 이다 — 시각 자리에 '—' 를 두지 않는다.
 * goneReason 이 없는 옛 응답은 inventory 와 같은 글. at 은 화면이 표기한 시각 글(없으면 괄호째 생략).
 */
export function goneText(reason, atText) {
  if (reason === 'off') return '지금 점검 범위 밖입니다 — 설정에서 이 vCenter 의 점검을 껐습니다(설정 탭에서 다시 켜면 돌아옵니다)';
  if (reason === 'notSelected') return '지금 점검 범위 밖입니다 — 설정이 ‘고른 대상만’ 인데 이 대상을 고르지 않았습니다';
  const at = typeof atText === 'string' && atText.trim() && atText.trim() !== '—' ? `(확인 ${atText.trim()})` : '';
  return `지금 점검 범위 밖입니다 — 인벤토리에 없거나(지움 · 이동) 이 포탈이 직접 점검하지 않는 vCenter 입니다${at}`;
}
/** 대상 목록 행의 짧은 '범위 밖' 표지 — 사유가 설정이면 그것을 짧게. */
export const goneShort = (reason) => (reason === 'off' ? '범위 밖(끈 vCenter)' : reason === 'notSelected' ? '범위 밖(고르지 않음)' : '범위 밖');
/**
 * 설치 명령을 만들지 않은 이유(서버 supervisorInstallHint 의 why) — 문장 전체. 모르는 why 도 빈 글 · undefined 가 보이지 않게 기본 문구(X4).
 */
export function installWhyText(ins) {
  const why = ins?.why;
  const tail = ' 보안 서비스는 install.sh 배치에서만 씁니다 — 설치 문서(OFFLINE-INSTALL.md)의 ‘보안 서비스’ 절을 보세요.';
  if (why === 'prefix') return `설치 경로가 install.sh 가 받는 경로(영문 · 숫자 · . _ - / 만 · 시스템 폴더 밖)가 아니어서 명령을 만들지 않았습니다.${tail}`;
  if (why === 'prefix-hidden') return `설치 경로(${ins?.prefix || '—'})가 /home · /root · /run/user · /tmp · /var/tmp 아래라 명령을 만들지 않았습니다 — 포탈 · 보안 서비스 단위(ProtectHome · PrivateTmp)가 그 폴더를 단위 안에서 비워 실행하지 못하므로 install.sh 가 거부합니다. 다른 전용 폴더로 다시 설치하세요.${tail}`;
  if (why === 'sec-user') return '포탈이 보안 서비스 계정(vmportal-sec)으로 돌고 있어 명령을 만들지 않았습니다 — 보안 서비스는 포탈과 다른 계정으로만 돕니다(포탈을 다른 --user 로 설치).';
  if (why === 'user') return `서비스 계정 이름(${ins?.user || '—'})이 install.sh 의 계정 규칙(영문 소문자 · 숫자 · _ · -)에 맞지 않아 안내할 명령을 만들지 않았습니다.${tail}`;
  if (why === 'port') return `포탈 포트를 읽지 못해 안내할 명령을 만들지 않았습니다.${tail}`;
  if (why === 'config-dir') return `설정 폴더가 install.sh 의 고정 위치(/etc/vmware-portal)가 아니어서${ins?.configDir ? `(지금 ${ins.configDir})` : ''} 안내할 명령을 만들지 않았습니다.${tail}`;
  return `이 서버는 install.sh 로 설치한 배치(앱 <설치 폴더>/app)가 아니어서 안내할 명령을 만들지 않았습니다.${tail}`;
}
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
/** '지난 대비' 정렬 값 — 차이 수(0 은 0 자리 · 값이 없으면 '' 라 늘 뒤로). '변화 없음' 글로 정렬하면 수 뒤로 갔다(점검 f16). */
export function deltaSort(cur, prev) {
  const a = numOrNull(cur); const b = numOrNull(prev);
  return a == null || b == null ? '' : String(a - b);
}
export function avgDeltaText(d) {
  const n = numOrNull(d);
  if (n == null) return '—';
  return n === 0 ? '변화 없음' : `${n > 0 ? '+' : ''}${n}점`;
}
/** 회차의 건너뛴 수 — 0 은 싣지 않는다. 모르는 칸(새 서버 칸)은 칸 이름 그대로가 아니라 '기타 N' 으로 합친다(반증 R15). */
export function skippedText(sk) {
  if (!sk || typeof sk !== 'object') return '';
  const parts = []; let other = 0;
  for (const [k, n] of Object.entries(sk)) {
    if (!Number.isSafeInteger(n) || n <= 0) continue;
    if (Object.prototype.hasOwnProperty.call(SKIPPED_LABEL, k)) parts.push(`${SKIPPED_LABEL[k]} ${n.toLocaleString('ko-KR')}`);
    else other += n;
  }
  if (other > 0) parts.push(`기타 ${other.toLocaleString('ko-KR')}`);
  return parts.join(' · ');
}
/** 대상 하나가 걸리는 범위 사유(서버 selectTargets — 그 대상의 사유). notRequested · delegated · system 은 다른 VM 의 수라 한 대상 점검의 사유가 아니다. */
const OWN_SKIP = Object.freeze(['off', 'notSelected', 'excluded', 'excludedExpired', 'notCollectable']);
/** 다른 VM 의 수(한 대상 점검의 사유가 아님) — 서버 selectTargets · buildCandidates 의 칸. */
const OTHERS_SKIP = Object.freeze(['notRequested', 'delegated', 'system']);
/** 후보에서 빠지는 것(서버 runner.js buildCandidates — 인벤토리에 없음 · 템플릿 · 직접 수집 아닌 vCenter · 위임 · 시스템 VM). */
const NOT_CANDIDATE_WHY = '인벤토리에 없음 · 템플릿 · 직접 수집하지 않는 vCenter · 시스템 VM';
const NOT_CANDIDATE = `점검 후보에 없음(${NOT_CANDIDATE_WHY})`;
/**
 * 대상 id 를 준 요청의 사유 나누기 — { own, sum, unknown } 또는 null(수를 믿을 수 없음).
 * 서버가 모르는 사유 칸(위 두 목록 밖)을 주면 unknown 에 더한다(그때는 '후보에 없음' 을 계산하지 않는다 — W4-5).
 */
function splitOwn(sk) {
  const own = {}; let sum = 0; let unknown = 0;
  for (const [k, n] of Object.entries(sk && typeof sk === 'object' ? sk : {})) {
    if (!Number.isSafeInteger(n) || n <= 0) continue;
    if (OWN_SKIP.includes(k)) { own[k] = n; sum += n; } else if (!OTHERS_SKIP.includes(k)) unknown += n;
  }
  return { own, sum, unknown };
}
/**
 * 회차의 건너뜀 글 — 202(시작) · 409(no-targets) 가 같은 낱말 · 수 표기를 쓰게 한 곳에서(반증 3회차 W3-8).
 * requested(대상 id 를 준 요청의 수)가 있으면 그 요청의 사유만: 위 OWN_SKIP 의 수 + '점검 후보에 없음' = 요청 수 − 시작한 수 − OWN_SKIP 의 합
 * (서버가 후보에 없는 id 는 어느 칸에도 세지 않는다 — selectTargets 가 후보만 돈다). 없으면 skippedText 그대로(전 대상 점검).
 */
export function runSkipText(sk, { requested = null, planned = 0 } = {}) {
  if (!Number.isSafeInteger(requested) || requested <= 0) return skippedText(sk);
  const { own, sum, unknown } = splitOwn(sk);
  const parts = [skippedText(own), unknown > 0 ? `기타 ${unknown.toLocaleString('ko-KR')}` : ''];
  // '후보에 없음' 은 수를 다 믿을 수 있을 때만 — 시작 수가 정수 · 모르는 사유 칸 없음(W4-5: 글자 planned · 새 사유 칸이면 단정하지 않는다)
  if (unknown === 0 && Number.isSafeInteger(planned) && planned >= 0) {
    const missing = requested - planned - sum;
    if (missing > 0) parts.push(`${NOT_CANDIDATE} ${missing.toLocaleString('ko-KR')}`);
  }
  return parts.filter(Boolean).join(' · ');
}
/** 요청한 대상 id 의 수 — 같은 id 는 한 번(서버 selectTargets 가 Set 으로 센다 — W4-5). 목록이 아니면 null(전 대상 점검). */
export const requestedCount = (ids) => (Array.isArray(ids) ? new Set(ids.filter((x) => typeof x === 'string' && x)).size : null);
/** '지금 점검' · '이 대상만 다시 점검' 의 202 글. */
export function runStartedText(data, requested = null) {
  // 시작 수는 한 번만 읽는다(글자 수도 같은 읽기로 — 대상 수 표기와 '후보에 없음' 계산이 서로 다른 값을 보지 않게 — W4-5)
  const p = numOrNull(data?.planned); const planned = Number.isSafeInteger(p) && p >= 0 ? p : null;
  const sk = runSkipText(data?.skipped, { requested, planned });
  return `점검을 시작했습니다 — 대상 ${withUnit(planned, '대')}${sk ? ` · 건너뜀: ${sk}` : ''}`;
}
/**
 * 409 no-targets 글 — 서버 글('건너뜀: 요청하지 않음 5630' — 다른 VM 수 · 서버 낱말) 대신 위 함수로. 대상 id 를 준 요청이 후보에 없었으면 그 사실을 글로.
 * skipped 가 없는 옛 응답이면 null(호출자가 서버 글을 쓴다).
 */
export function noTargetsText(body, requested = null) {
  const sk = body?.skipped;
  if (!sk || typeof sk !== 'object') return null;
  if (Number.isSafeInteger(requested) && requested > 0) {
    const { sum, unknown } = splitOwn(sk);
    if (unknown > 0) return null;   // 서버가 모르는 사유 칸 — 후보에 없다고 단정하지 않고 서버 글로(W4-5)
    if (sum === 0) return requested === 1 ? `점검할 대상이 없습니다 — 요청한 대상이 지금 점검 후보에 없습니다(${NOT_CANDIDATE_WHY})` : `점검할 대상이 없습니다 — 요청한 ${requested.toLocaleString('ko-KR')}대가 모두 지금 점검 후보에 없습니다(${NOT_CANDIDATE_WHY})`;
  }
  const t = runSkipText(sk, { requested, planned: 0 });
  return `점검할 대상이 없습니다${t ? ` — 건너뜀: ${t}` : ''}`;
}
/** 새로 읽는 동안 쓰기를 잠갔을 때의 한 줄(상세 폼 · 설정 탭이 같은 글 — 반증 3회차 W3-7). */
export const RELOADING_TEXT = '새로 읽는 중입니다 — 끝나면 저장할 수 있습니다.';
/** 주기 문구 — 시각은 포탈 시각(서버 PORTAL_TZ_OFFSET_MIN — offsetMin). 이름은 공용 portalTimeLabel('한국 시각' · 'UTC±h'). */
export const scheduleText = (cfg, offsetMin) => (cfg?.enabled ? `매주 ${WEEKDAYS[cfg.schedule?.weekday] ?? '?'}요일 ${String(cfg.schedule?.hour ?? '?').padStart(2, '0')}시(${portalTimeLabel(offsetMin)})` : '꺼짐 — 주기 점검을 돌리지 않습니다');
export const triggerText = (t) => (t === 'schedule' ? '주기' : t === 'manual' ? '수동' : '—');
/** 주기 점검 설정의 저장값 한 줄(켜짐 · 요일 · 시각 · 동시에 점검 · 대상 하나 시한) — 카드 머리(scheduleText)는 켜짐 · 요일 · 시각만 보여 나머지 저장값은 보이지 않았다. 값이 없으면 '—'. */
export function schedValueText(cfg, offsetMin) {
  const sc = cfg && typeof cfg === 'object' ? cfg.schedule : null;
  const day = Number.isSafeInteger(sc?.weekday) ? WEEKDAYS[sc.weekday] : undefined;
  const hr = Number.isSafeInteger(sc?.hour) && sc.hour >= 0 && sc.hour < 24 ? `${String(sc.hour).padStart(2, '0')}시` : '—';
  const on = cfg?.enabled === true ? '켜짐' : cfg?.enabled === false ? '꺼짐' : '—';
  return `자동 점검 ${on} · ${day ? `${day}요일` : '—'} ${hr}(${portalTimeLabel(offsetMin)}) · 동시에 점검 ${withUnit(cfg?.concurrency, '')} · 대상 하나 시한 ${withUnit(cfg?.targetTimeoutSec, '초')}`;
}
/**
 * 주기 점검 설정 저장의 결과를 모른 뒤(쓰기 '모름') 다시 읽은 서버 값을 보낸 값과 견준 글(반증 13회차 W13-4 — '다시 읽기로 지금 값을 확인하세요' 대로 다시 읽어도
 * 칸은 고친 값 · '저장하지 않은 바꿈이 있습니다' 가 남아 저장됐는지 보이지 않았다). cmp: osSecurityState schedCompare 의 'same' | 'differs'.
 * later: 같을 때 그 뒤에 칸을 더 고쳤나(그 칸은 저장하지 않은 바꿈으로 남는다) · cfg · offsetMin: 다를 때 보일 서버 값.
 * 다르다고 '저장되지 않았다' 고 쓰지 않는다 — 저장된 뒤 다른 사람이 바꿨을 수도 있다(지금 서버 값만 사실로).
 */
export function schedSettledText(cmp, { later = false, cfg = null, offsetMin = null } = {}) {
  if (cmp === 'same') return `다시 읽은 서버 값이 보낸 주기 점검 설정과 같습니다 — 저장돼 있습니다.${later ? ' 그 뒤에 고친 칸은 아직 저장하지 않았습니다.' : ''}`;
  return `다시 읽은 서버 값이 보낸 주기 점검 설정과 다릅니다 — 지금 서버 값: ${schedValueText(cfg, offsetMin)}. 칸은 고친 값 그대로입니다(저장하지 않은 바꿈).`;
}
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
  // 10진 정수 글자만 — Number() 는 '1e2'(100) · '0x10'(16) · ' 3 ' 도 받았다(점검 f13)
  const t = String(days ?? '').trim();
  if (!/^\d{1,6}$/.test(t)) return null;
  const d = Number(t);
  const max = Number.isSafeInteger(maxDays) && maxDays > 0 ? maxDays : 365;
  if (d < 1 || d > max) return null;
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
/**
 * 전체 현황 '마지막 회차' 의 수와 끝 — 끝나지 않은 회차의 한 수(회차 표의 done 은 끝날 때만 쓴다 — 그 전에는 0)는 **모르는 값**이다(점검 o6).
 * 지금 도는 회차(실행기 — 진행 띠와 같은 값)와 같은 회차면 그 수를, 아니면 수 없이 '끝 기록 없음'.
 */
export function lastRunTail(lastRun, running) {
  if (!lastRun) return '';
  // 10회차 C2: 끝 기록이 있어도 멈춘 회차(포탈 재시작 · 업그레이드 · 응답 없음 · 길 바뀜)는 그렇게 밝힌다 — 범위 계정은 노트를 받지 않아 이 표지만 본다
  if (lastRun.finished) return `${runCountText(lastRun)}${lastRun.cut === true ? ' · 끝까지 돌지 못하고 멈춘 회차' : ''}`;
  if (running && running.id != null && running.id === lastRun.id) return `${runCountText(running)} · 진행 중`;
  return ' · 끝 기록 없음(중단됐거나 진행 중)';
}
/**
 * 머리줄의 회차 글 — 도는 중이면 **지금 회차**(진행 띠와 같은 값 — 점검 o5: 전에 읽은 현황의 지난 회차 시각을 '지금' 으로 불렀다).
 * 끝난 회차는 '마지막 회차' 로 부르고 대상 수를 붙인다 — 한 대상만 다시 점검한 회차가 '마지막 점검' 으로 읽혀 전 대상을 그때 본 것처럼 보였다(점검 f18).
 * 멈춘 회차(cut === true — 포탈 재시작 · 업그레이드 · 응답 없음 · 길 바뀜)는 이름에 그 사실을 넣고 대상 수 대신 '한 수 / 대상 수' 를 붙인다 — 머리줄은 모든 탭에서
 * 보이는데 멈춤 표지는 전체 현황 탭에만 있어, 1,200대에서 멈춘 회차가 '대상 4,917대' 로 전 대상을 본 것처럼 읽혔다(반증 11회차 W11-7 · 범위 계정도 이 이름은 본다).
 * 범위 계정은 대상 수를 받지 않는다(그때는 붙이지 않음). 돌려주는 것: { label, run, tail } — 시각 표기는 화면이(fmtTime).
 */
export function headRun(lastRun, running) {
  if (running) return { label: '지금 도는 회차 시작', run: running, tail: '' };
  if (!lastRun) return null;
  const planned = numOrNull(lastRun.planned);
  if (lastRun.finished && lastRun.cut === true) return { label: '마지막 회차(끝까지 돌지 못하고 멈춤)', run: lastRun, tail: planned == null ? '' : runCountText(lastRun) };
  const tail = planned == null ? '' : ` · 대상 ${withUnit(planned, '대')}`;
  return { label: lastRun.finished ? '마지막 회차' : '마지막 회차 시작(끝 기록 없음)', run: lastRun, tail };
}
/**
 * 회차 표지 '정지 대상도 시도'(사용자 결정 3 · 반증 13회차) — 그 회차에 '정지 대상도 다시 시도' 가 실렸다(서버 값 retryStopped === true · 계약 C8). 진행 띠 · 머리 ·
 * 마지막 회차 줄에 붙인다. 칸이 없거나 false 면 ''(지금처럼 — 건너뛴 수는 회차 노트가 말한다).
 */
export const RETRY_MARK = '정지 대상도 시도';
export const retryTail = (v) => (v === true ? ` · ${RETRY_MARK}` : '');
/** 진행 상태 글의 낱말 — 띠 · 머리 · '지금 점검' 설명 · 409 알림이 같은 말을 쓰게 한 곳에(반증 6회차 W6-3). */
export const STARTING_TEXT = '회차를 세우는 중입니다';
export const UNKNOWN_HEAD = '지금 도는 회차(진행 상태를 아직 읽지 못함)';
export const BUSY_TITLE = '점검이 이미 돌고 있습니다';
export const DENIED_TAIL = ' · 권한이 없어 더 묻지 않습니다 — 다시 읽기로 다시 물어봅니다';
/**
 * 지금 진행 상태 한 벌의 화면 글 — { band(진행 띠), head(머리 회차 글), title('지금 점검' 설명) } | null(돌지 않음).
 * rv: osSecurityWatch runView · fmt: 시각 표기(화면이 fmtTime — 시험은 바꿔 끼운다). 세우는 중 · 진행 모름 · 도는 중이 세 곳에서 같은 말이다(W6-3:
 * 띠는 '세우는 중' 인데 머리는 '지금 도는 회차(…)' · 버튼은 '이미 돌고 있습니다' 였다).
 */
export function runStateText(rv, fmt) {
  if (!rv) return null;
  const srcName = rv.src === 'base' ? '전체 현황' : rv.src === 'run' ? '지금 점검 요청' : '진행 조회';
  // 못 읽는 중 — 보이는 값이 어느 응답의 것인지 · 그 요청을 보낸 시각(반증 4회차 관찰 · V13). 진행 수가 없는 세우는 중은 이 지켜보기의 첫 실패부터(진행 모름과 같게 — W7-3)
  const staleTail = (what, on = rv.stale) => (on ? ` — 진행 상태를 읽지 못하고 있습니다${rv.at != null ? `(${what} ${fmt(rv.at)}에 보낸 ${srcName}의 값)` : ''}${rv.denied ? DENIED_TAIL : ''}` : '');
  if (rv.kind === 'run') {
    const h = headRun(null, rv.run);
    return {
      band: `점검 중 · ${triggerText(rv.run.trigger)}${retryTail(rv.run.retryStopped)} · 시작 ${fmt(rv.run.started)}${runCountText(rv.run)}${staleTail('진행 수는')}`,
      head: `${h.label} ${fmt(rv.run.started)} · ${triggerText(rv.run.trigger)}${retryTail(rv.run.retryStopped)}${h.tail}`,
      title: BUSY_TITLE,
    };
  }
  if (rv.kind === 'starting') return { band: `점검 중 — ${STARTING_TEXT}${staleTail('세우는 중은', rv.stale || rv.failing)}`, head: STARTING_TEXT, title: `${STARTING_TEXT} — 끝나면 누를 수 있습니다` };
  const how = rv.denied ? `진행 상태를 읽지 못하고 있습니다${DENIED_TAIL}` : rv.failing ? '진행 상태를 읽지 못하고 있습니다' : '진행 상태를 묻는 중입니다';
  return { band: `점검 중 — ${how}`, head: UNKNOWN_HEAD, title: `${BUSY_TITLE}(진행 상태를 아직 읽지 못함)` };
}
/** 늦게 닿은 지금 점검 응답(202 · 409)이 가리킨 회차를 이 화면이 이미 끝 처리했을 때 알림 끝에 붙인다(W7-1). */
export const RUN_ALREADY_ENDED = '그 회차는 그 사이 끝났습니다';
/** 이미 끝난 회차를 가리킨 알림의 글 — 시작 알림(202)은 ' · ', 409 busy 알림은 ' — ' 로 잇는다. */
export const endedLine = (text, kind) => `${text}${kind === 'run' ? ' · ' : ' — '}${RUN_ALREADY_ENDED}`;
/** 409 busy 알림 — runId 가 null 이면 서버가 회차를 세우는 중(runner.js startRun)이라 띠 · 머리와 같은 말로(W6-3). 그 밖은 null(서버 글을 쓴다). */
export function busyText(data) {
  if (!data || typeof data !== 'object' || data.error !== 'busy' || !Object.prototype.hasOwnProperty.call(data, 'runId') || data.runId !== null) return null;
  // 지금 상태가 아니라 '누른 때' 의 일로 쓴다 — 알림이 남는 동안 회차가 돌기 시작해도 띠와 어긋난 말이 되지 않게(반증 9회차 W9-1)
  return '지금 점검을 보내지 않았습니다 — 누른 때 서버가 회차를 세우는 중이었습니다';
}
/** 보안 서비스를 누가 띄우나(서버 ossec/supervisor.js 의 mode) → 화면 글. */
export function supervisorText(sup) {
  if (!sup || !sup.mode) return '—';
  if (sup.mode === 'systemd') return 'systemd 단위(격리 — 다른 OS 계정 · 포탈 프로세스를 보지 못함 · 설정 폴더를 가림 · 읽기 전용 · 네트워크 없음)';
  if (sup.mode === 'off') return '띄우지 않음(OSSEC_SERVICE=off)';
  if (sup.mode === 'not-installed') {
    if (sup.reason === 'windows') return '쓸 수 없음 — 이 판은 Linux 의 격리 단위만(Windows 서버)';
    if (sup.reason === 'unit-env') return '설치가 반쪽 — 포탈 단위의 보안 서비스 줄(OSSEC_DIR)이 없거나 틀림';
    return '설치 필요 — 이 서버에 격리 단위가 없습니다';
  }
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
/**
 * 보안 서비스가 없을 때(설치 필요 · 꺼짐 · Windows · 반쪽 단위) 보안 서비스 탭의 글 — 사유마다(점검 f19: 반쪽 단위를 '설치되지 않음' 으로 불렀다).
 * kpi: 상태 칸 · unknown: 값을 모르는 이유 · card: '막는 것' 카드 제목 · head: 할 일 카드 제목.
 */
export function missingTexts(reason) {
  // overview: 전체 현황 탭 · 읽는 중 글(반증 R9 — 꺼 둔 것을 '없어' · '응답하지 않습니다' 로 불렀다)
  if (reason === 'off') return { kpi: '꺼짐', unknown: '꺼져 있음', card: '켜면 이 구성이 막는 것 · 못 막는 것', head: '꺼짐', overview: '보안 서비스를 꺼 두어 점검 결과를 볼 수 없습니다.' };
  if (reason === 'windows') return { kpi: '쓸 수 없음', unknown: '이 서버에서는 쓸 수 없음', card: 'Linux 격리 단위에서 이 구성이 막는 것 · 못 막는 것', head: '이 서버에서는 쓸 수 없음', overview: '이 Windows 서버에서는 보안 서비스를 쓸 수 없어 점검 결과를 볼 수 없습니다.' };
  if (reason === 'unit-env') return { kpi: '설치가 반쪽', unknown: '설치가 반쪽이라 알 수 없음', card: '다시 설치하면 이 구성이 막는 것 · 못 막는 것', head: '다시 설치', overview: '보안 서비스 설치가 반쪽이라 점검 결과를 볼 수 없습니다.' };
  return { kpi: '설치 필요', unknown: '설치되지 않음', card: '설치하면 이 구성이 막는 것 · 못 막는 것', head: '설치', overview: '보안 서비스가 설치되지 않아 점검 결과를 볼 수 없습니다.' };
}
export const VERSION_MISMATCH_TEXT = '포탈과 보안 서비스의 판이 다릅니다 — 둘 다 다시 시작하세요';
/** 503 본문이 판 다름인가(서버 ossec/client.js — ossec-unavailable + code 'version-mismatch'). */
export const isVersionMismatch = (down) => down?.error === 'ossec-unavailable' && down?.code === 'version-mismatch';
/** /service 실패 본문(200 · up:false — 서버가 error · code · message 를 싣는다)이 판 다름인가(반증 3회차 W3-9 — 탭이 전체 현황의 503 본문만 봤다). */
export const svcVersionMismatch = (svc) => !!svc && svc.up === false && isVersionMismatch(svc);
/**
 * 보안 서비스를 쓸 수 없을 때(503 본문) 한 줄 — 사유마다(반증 R8 · R9). 설치 필요 · 꺼짐 · Windows · 반쪽 단위는 missingTexts,
 * 판 다름은 서버 글(없으면 기본 글), 그 밖은 '응답하지 않습니다'. 마침표로 끝난다.
 */
export function downText(down) {
  if (!down) return '';
  if (isNotInstalled(down)) return missingTexts(down.reason).overview;
  if (isVersionMismatch(down)) { const m = typeof down.message === 'string' && down.message.trim() ? down.message.trim() : VERSION_MISMATCH_TEXT; return m.endsWith('.') ? m : `${m}.`; }
  return '보안 서비스가 응답하지 않습니다.';
}
/** '판정 부족' 카드의 덧붙임 — 판정할 항목이 없는 대상(전부 해당 없음 · 전부 예외 — 서버 totals.noScore). 0 · 없는 옛 응답이면 ''(0 으로 채우지 않는다). */
export function noScoreText(v) {
  const x = numOrNull(v);
  return x != null && x > 0 ? ` · 판정할 항목 없음 ${withUnit(x, '대')}(예외 · 해당 없음뿐)` : '';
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
export const NETWORK_ERROR_TEXT = '응답이 늦거나 연결이 끊겼습니다 — 잠시 뒤 다시 읽기로 다시 해 보세요.';
/**
 * api.js fetchJson 이 401 에 던지는 글 — 상태 없는 Error 다(세션 끝 처리 expireSession 뒤). 화면이 남아 이 글을 받는 것은 그 요청에 실은 토큰이
 * 지금 토큰과 다를 때(세션 연장 · 다른 창에서 다시 로그인)뿐이라 '연결이 끊겼습니다' 가 아니라 그 사실을 쓴다(반증 10회차 W10-2).
 * 이 글과 '상태 없음' 은 osSecurityToolSweep 이 api.js 원문과 대조한다 — api.js 가 바뀌면 그 시험이 먼저 깨진다.
 */
export const API_401_MESSAGE = '세션이 만료되었습니다. 다시 로그인하세요.';
export const SESSION_CHANGED_TEXT = '로그인 세션이 바뀌어 그 요청이 거절됐습니다 — 다시 하면 지금 세션으로 보냅니다.';
/**
 * 화면이 남아 받은 401 인가 — 읽기 · 쓰기 한 판정(반증 11회차 W11-4: 읽기만 고쳐 같은 순간의 쓰기는 '세션이 만료되었습니다.' 로 떠 다시 로그인해야 하는 것처럼 읽혔다).
 *   읽기: api.js fetchJson 은 401 에 상태 없는 Error(API_401_MESSAGE)를 던진다 · 쓰기: sendJsonStatus 는 status 401 을 단 Error 를 던지고 화면이 writeFailed 로
 *   그 상태를 싣는다(둘 다 osSecurityToolSweep 이 api.js 원문과 대조). 세션이 정말 끝났으면 api.js 가 로그아웃해 이 화면이 남지 않는다 — 남았으면 그 요청의 토큰이
 *   지금 토큰과 달랐던 것(세션 연장 · 다른 창에서 다시 로그인)이고 다음 요청은 지금 토큰으로 간다.
 */
export function isSessionChanged(st, err) {
  return st === 401 || (st == null && err?.message === API_401_MESSAGE);
}
/**
 * 서버 오류 → 화면 글. 503 은 '보안 서비스 응답 없음'.
 * 받는 모양: { status, body }(쓰기 — writeFailed) · readJson 이 감싼 { ok, s, j, e }(읽기) · Error. 본문 없이 실패한 읽기(시한 · 연결 끊김 · 502 · 504)를
 * '[object Object]' 로 쓰던 것(점검 f6 — 감싼 객체를 글로 바꿨다)을 막는다.
 */
export function errorText(e) {
  const inner = e && typeof e === 'object' && 'e' in e ? e.e : null;
  const st = e?.status ?? e?.s ?? inner?.status;
  const body = e?.body ?? e?.j ?? inner?.body ?? null;
  const bmsg = typeof body?.message === 'string' && body.message.trim() ? body.message : '';
  // 401 은 본문 글보다 먼저 — 쓰기의 Error 글('세션이 만료되었습니다.')이 본문 글로 실려 온다(W11-4)
  if (isSessionChanged(st, inner ?? e)) return SESSION_CHANGED_TEXT;
  if (isNotInstalled(body)) return bmsg || notInstalledText(body?.reason);
  // 503 이라도 보안 서비스 문제가 아닌 것(계정 저장소 · 등록부를 못 읽음 — X3)은 서버 글 그대로. 상태 코드가 아니라 error 칸으로 가른다.
  // 503 이라도 본문의 error 가 보안 서비스 사유가 아니면(포탈 재시작 · 앞단 프록시 · 본문 없음) '보안 서비스 응답 없음' 으로 단정하지 않는다(반증 R16).
  if (body?.error === 'ossec-unavailable') return bmsg || '보안 서비스가 응답하지 않습니다';
  if (st === 503) return bmsg || `요청을 처리하지 못했습니다(HTTP 503${body?.error ? ` · ${String(body.error).slice(0, 40)}` : ''}) — 포탈이 다시 시작하는 중일 수 있습니다. 잠시 뒤 다시 읽기로 다시 해 보세요.`;
  if (st === 403) return body?.reason || bmsg || '권한이 없습니다';
  if (st === 409) return bmsg || '다른 작업과 겹쳤습니다 — 새로 읽고 다시 하세요';
  if (bmsg) return bmsg;
  if (st == null || st === 0 || st === 502 || st === 504 || st === 408) return NETWORK_ERROR_TEXT;
  // 본문 없는 실패의 Error 글은 api.js 의 '<경로> -> <상태>' 라 사람이 읽는 글이 아니다(반증 R10) — 상태 코드만 괄호로
  return `서버가 요청을 처리하지 못했습니다(HTTP ${st}) — 잠시 뒤 다시 읽기로 다시 해 보세요.`;
}

/* ═════════ 반증 10회차 화면(W2) — 정지 대상 다시 시도 · 지원 종료 판정 기준 시각 · 지난 예외 정리 ═════════ */
/**
 * '정지 대상도 다시 시도'(10회차 C4 — 사용자 결정 '정지 VM 은 기본 건너뜀')를 고른 동안 보이는 글. 고르지 않았으면 '' —
 * 건너뛴 수는 회차 노트가 말한다('멈춘 VM N개는 건너뜀'). 모바일에는 title 이 없어 글로 둔다.
 * 고른 것은 **누르는 다음 전체 점검 한 번**에만 실린다 — 서버가 그 선택을 실은 회차를 시작한 것을 화면이 확인하면(202 · 그 뒤 응답이 보인 회차 — 이 화면이 보낸
 * 표지로) 풀어 기본(건너뜀)으로 돌아간다(반증 11회차 W11-1 · 12회차 W12-1 · 13회차 W13-1: 시한으로 내린 뒤 · 다시 누른 409 뒤에 닿은 증거로도 푼다). 시작하지
 * 못했으면(겹침 · 서비스 없음) 고른 채 남는다. pending: 그 선택을 실은 지금 점검의 결과를 아직 모른다(응답을 잃음 — 서버가 그 회차를 보이면 풀린다 · 자동으로 다시
 * 보내지 않는다). lapsed: 기다림의 시한까지 증거가 없어 기다림을 내렸다(osSecurityWatch P4 — 선택은 남김 · 시간 숫자는 쓰지 않는다) — 'unseen' 시한 뒤에 보낸
 * 읽기의 본문이 그 회차를 보이지 않음(시작하지 않은 것으로 보임 · 확인한 것은 아니다) · 'unread' 시한 뒤에 보낸 읽기가 닿았으나 근거가 될 본문이 없음(실패 ·
 * 시작했는지 모른다 — '보입니다' 라고 쓰지 않는다 · 그 뒤 목록을 실은 읽기가 그 표지를 보이지 않으면 'unseen' 으로 바뀌고, 보이면 풀린다 — 다시 읽기로 확인).
 * held: 결과를 모르는 선택 POST 가 있어 지금 누르는 전체 점검에는 싣지 않는다(osSecurityWatch pickHeld · P5 · 메인 결정 ②) — 머리 문장을 그 사실로 바꾼다.
 */
export function retryStoppedText(on, pending = false, lapsed = false, held = false) {
  if (!on) return '';
  // held(P5 · 메인 결정 ②): 결과를 모르는 선택 POST 가 있는 동안 누르는 전체 점검에는 싣지 않는다 — '누르는 다음 … 한 번만 시도합니다' 는 그동안 틀린 말이다
  const head = held
    ? '정지 대상도 다시 시도 — 고른 상태이지만, 앞서 이 선택을 실어 보낸 지금 점검의 결과를 확인할 때까지 누르는 전체 ‘지금 점검’ 에는 싣지 않습니다(앞 회차가 정지 대상을 이미 시도했을 수 있습니다 — 서버가 그 회차를 보이면 풀리고, 그래도 실으려면 선택을 풀었다가 다시 고르세요).'
    : '정지 대상도 다시 시도 — 누르는 다음 전체 ‘지금 점검’ 한 번만 게스트 계정 거부로 멈춘 VM 도 맨 뒤에 시도합니다(서버가 이 선택을 실은 회차를 시작하면 풀립니다).';
  const wait = pending ? ' 앞서 보낸 지금 점검의 응답을 받지 못해 이 선택이 실렸는지 아직 모릅니다 — 서버가 그 회차를 보이면 풀립니다.'
    : lapsed === 'unseen' ? ' 앞서 보낸 지금 점검은 이 선택을 실은 회차가 서버에 보이지 않아 회차를 시작하지 않은 것으로 보입니다(확인 못 함) — 선택은 그대로 두었습니다.'
      : lapsed === 'unread' ? ' 앞서 보낸 지금 점검이 이 선택을 실은 회차를 시작했는지 진행 상태를 읽지 못해 확인하지 못했습니다 — 선택은 그대로 두었습니다(다시 읽기로 확인할 수 있습니다).' : '';
  return `${head}${wait} 계정을 고친 뒤에 쓰세요(같은 계정이 다시 거부되면 거부가 쌓여 계정이 잠길 수 있습니다). 대상 하나 다시 점검에는 상관없습니다.`;
}
/**
 * 결과를 모르던 점검 요청(osSecurityWatch unk — 전체 · 대상 하나 다시 점검)의 표지를 가진 회차를 서버가 보였을 때 '모릅니다' 알림 대신 보이는 글(반증 13회차 W13-3 —
 * 선택을 풀었는데 '점검을 시작했는지 모릅니다' 가 띠 옆에 남았다 · 메인 결정 ①: 표지를 모든 POST 에 실어 선택 없는 요청도). released: 그 응답에 정지 대상 선택을
 * 풀었나(선택을 실은 회차) — 아니면 시작한 사실만. held: 그 요청이 결과를 모르는 앞 선택 POST 때문에 선택을 싣지 않았나(P5) — 그 사실을 끝에 남긴다(반증 14회차 W14-3:
 * 체크를 고른 채 누른 사람에게 '시작한 것을 확인했습니다' 만 남았다). 보낸 때의 일이라 과거로 쓴다(확인한 때에는 앞 POST 의 결과를 알 수도 있다 — HELD_LINE 의 '아직 모름' 이 아님).
 */
export const HELD_SEEN_LINE = '이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(보낸 때에는 앞서 보낸 지금 점검이 그 선택을 실었는지 몰랐습니다).';
/**
 * carried: 그 회차가 선택을 실었는데 이 사건에 풀 선택이 없었다(osSecurityWatch unk.seen.carried — 하루가 지나 내린 뒤 · 사람이 선택을 바꾼 뒤에 닿은 증거 · 반증 16회차
 * W16-1: '시작한 것을 확인했습니다' 뿐이라 그 회차가 정지 대상도 시도한다는 사실이 빠졌고, 바로 위 내린 글이 다시 고르기를 권했다). 풀었으면(released) 그 글이 먼저다.
 * 지금 선택이 켜져 있을 수도(사람이 다시 고름) 꺼져 있을 수도 있어 '다시 실으면' 으로 쓴다. '이미 시도했습니다' 라고 쓰지 않는다 — 정지 대상은 회차의 맨 뒤라
 * 도는 중이거나 회차 시한(6시간)으로 끊겼으면 아직 · 끝내 시도하지 않았을 수 있다.
 */
export const CARRIED_SEEN_LINE = ' — 정지 대상도 다시 시도를 실은 회차입니다(그 회차가 정지 대상도 시도합니다 — 다시 실으면 한 번 더 시도합니다)';
export function runSeenText(released, held = false, carried = false) {
  const tail = released ? ' — 정지 대상도 다시 시도를 실은 회차라 선택을 풀었습니다' : carried ? CARRIED_SEEN_LINE : '';
  return `응답을 받지 못한 점검 요청을 서버가 시작한 것을 확인했습니다${tail}.${held ? ` ${HELD_SEEN_LINE}` : ''}`;
}
/**
 * 기억의 시간 상한이 지나 '정지 대상도 다시 시도' 를 내렸을 때(osSecurityWatch P6 · pick.aged) 그 칸 아래 글 — 사용자 결정 16회차(반증 14회차 W14-1)의 글 그대로.
 * '하루' 는 PICK_REFS_TTL_MS(24시간)의 말이다 — 그 값을 바꾸면 이 글도 바꾼다(osSecurityText 시험이 둘을 함께 고정).
 */
export const PICK_AGED_TEXT = '하루가 지나 선택을 내렸습니다 — 필요하면 다시 고르세요';
/**
 * 내린 뒤 서버가 내린 표지의 회차(선택을 실음)를 보였을 때의 글(osSecurityWatch pick.agedCarried — 반증 16회차 W16-1). 내림(사용자 결정 16회차)은 그대로 —
 * '필요하면 다시 고르세요' 대신 그 회차가 선택을 실었다는 사실과 다시 고르면 일어나는 일(같은 정지 대상을 한 번 더 시도 — 계정 잠금 쪽)을 말한다.
 */
export const PICK_AGED_CARRIED_TEXT = '하루가 지나 선택을 내렸습니다 — 서버가 이 선택을 실은 회차를 보였습니다(앞서 보낸 지금 점검이 정지 대상도 시도하는 회차를 시작했습니다). 다시 고르면 다음 전체 ‘지금 점검’ 이 정지 대상을 한 번 더 시도합니다 — 계정을 고친 뒤에 고르세요';
/** 내린 글 — 내린 표지의 회차가 선택을 실었다고 보였으면(carried) 그 사실을, 아니면 결정의 글 그대로. */
export const pickAgedText = (carried) => (carried === true ? PICK_AGED_CARRIED_TEXT : PICK_AGED_TEXT);
/**
 * 결과를 모르는 선택 POST 가 있는 동안 보낸 전체 점검(osSecurityWatch post.held · P5 · 메인 결정 ②)의 결과 글 끝 — 그 요청에는 선택을 싣지 않았다는 사실.
 * 글이 마침표로 끝나면 새 문장으로, 아니면 ' · ' 로 잇는다.
 */
export const HELD_LINE = '이 요청에는 정지 대상도 다시 시도를 싣지 않았습니다(앞서 보낸 지금 점검이 그 선택을 실었는지 아직 모름)';
export const heldLine = (text) => (/[.]$/.test(String(text)) ? `${text} ${HELD_LINE}.` : `${text} · ${HELD_LINE}`);
/**
 * 쓰기 결과를 모를 때(writeOutcome 'unknown' — 그 쓰기가 서버에서 됐는지 모른다)의 한 줄: 까닭 + '{what} 모릅니다 — 다시 읽기로 지금 값을 확인하세요.'
 * what: '저장됐는지' · '점검을 시작했는지'. 성공 글도, '다시 해 보세요' 도 쓰지 않는다 — 서버에 닿았으면 두 번 쓴다(반증 12회차 W12-2: 303 으로 넘긴 PUT 이 같은 주소의
 * GET 200 을 받아 '저장했습니다' 가 떴다 · 답 없는 쓰기 · 5xx 는 읽기의 실패 글이라 됐는지 모른다는 사실이 없었다).
 * 까닭: 앞단이 넘긴(3xx) 응답 · 답 없음(연결 끊김 · 시한 · 앞단 408 · 502 · 504) · 알아볼 수 없는 2xx(JSON 아님 · 모양이 다름) · 처리 도중 오류(그 밖의 5xx — said: 서버 글).
 */
export function writeUnknownText(status, redirected, what, said = '') {
  const st = Number.isSafeInteger(status) ? status : 0;
  const msg = typeof said === 'string' ? said.trim().slice(0, 80) : '';
  const why = redirected ? `요청이 다른 주소로 넘겨져(HTTP ${st})`
    : st === 0 || st === 408 || st === 502 || st === 504 ? '응답이 늦거나 연결이 끊겨'
      : st >= 200 && st < 300 ? `응답을 알아볼 수 없어(HTTP ${st})`
        : `처리 도중 오류가 나(HTTP ${st}${msg ? ` · ${msg}` : ''})`;
  return `${why} ${what} 모릅니다 — 다시 읽기로 지금 값을 확인하세요.`;
}
/**
 * 실패한 쓰기의 글 — 결과(o: osSecurityState settingsOutcome · runOutcome)가 '모름' 이면 writeUnknownText, 아니면(받지 않음 · 대상 없음) errorText(401 은 세션이 바뀐 글 ·
 * 서버 글 — 읽기와 같은 판정). r: sendJsonStatus · writeFailed 꼴 { status, data, redirected? }.
 */
export function writeFailText(r, o, what) {
  if (o === 'unknown') return writeUnknownText(Number(r?.status) || 0, !!r?.redirected, what, r?.data && typeof r.data === 'object' ? r.data.message : '');
  return errorText({ status: r?.status, body: r?.data ?? null });
}
/**
 * 다시 판정 주기 — 서버 값(overview.limits.lifeRejudgeHours — 보안 서비스 handlers 의 LIMITS_VIEW)으로. 값이 없으면 숫자를 쓰지 않는다
 * (반증 11회차 W11-3: '하루 한 번' 을 박아 서버 값을 아무도 읽지 않았다 — 루트 규칙 '주기 · 상한 숫자를 화면에 박지 말 것').
 */
export const rejudgeEveryText = (hours) => (Number.isSafeInteger(hours) && hours > 0 ? `${hours.toLocaleString('ko-KR')}시간마다` : '주기적으로');
/**
 * 지원 종료 항목(L-PT-02 · W-PT-02)의 판정 기준 시각 — 보안 서비스가 표 바뀜 · 기동 · 정한 주기(hours — 서버 값)마다 그때 시각으로 다시 판정한다(10회차 결정 '매일 다시 판정').
 * 값이 없으면(옛 서비스 · 아직 다시 판정하지 않음) '' — 시각을 지어내지 않는다.
 */
export function lifeBasisText(at, fmt, hours) {
  return Number.isSafeInteger(at) && at > 0 ? ` · 마지막으로 다시 판정한 시각 ${fmt(at)}(${rejudgeEveryText(hours)} 그때 시각으로 다시 판정)` : '';
}
/** 항목 하나의 판정 기준 — 점검 시각과 같으면(지원 종료 항목이 아니거나 그 뒤 다시 판정하지 않음) null. hours: 다시 판정 주기(서버 값 — 없으면 숫자 없이). */
export function itemBasisText(basisAt, at, fmt, hours) {
  if (!Number.isSafeInteger(basisAt) || basisAt <= 0 || basisAt === at) return null;
  return `${fmt(basisAt)} 기준 — 지원 종료일은 ${rejudgeEveryText(hours)} 그때 시각으로 다시 판정합니다(읽은 판은 점검 ${Number.isSafeInteger(at) ? fmt(at) : '—'} 때의 값)`;
}
/** 예외를 등록하며 지운 '지난 지 오래된 예외' 수(10회차 결정 — 저장할 때 정리 · 감사 로그). 0 · 없음이면 ''. 보관 일수는 서버 값(화면에 박지 않음). */
export function prunedText(count, keepDays) {
  if (!Number.isSafeInteger(count) || count <= 0) return '';
  const older = Number.isSafeInteger(keepDays) && keepDays > 0 ? `기한이 지난 지 ${keepDays}일이 넘은` : '기한이 지난 지 오래된';
  return ` · ${older} 예외 ${count}건을 지웠습니다(감사 로그에 지운 수)`;
}
/** 설정 탭 예외 표 아래 — 지난 예외가 있을 때만. */
export function expiredKeepText(keepDays) {
  const older = Number.isSafeInteger(keepDays) && keepDays > 0 ? `지난 지 ${keepDays}일이 넘은 것` : '지난 지 오래된 것';
  return `기한이 지난 예외는 원래 결과로 돌아가 있습니다 — ${older}은 다음 예외 등록 때 지웁니다(감사 로그에 지운 수).`;
}
/**
 * 보안 서비스 진단(10회차 S10-1 · S10-3 — 관리자 판본에만 실린다: health.conn · health.errors). 둘 다 없으면 null(화면이 줄을 그리지 않음).
 * 수는 서비스가 켜진 뒤 센 값 · 연결 상한은 서비스 값(화면에 박지 않음). tone — 넘쳐 끊음 · 시한 · 뜻밖의 오류가 하나라도 있으면 warn.
 */
export function svcDiagText(h, fmt) {
  const c = h?.conn && typeof h.conn === 'object' ? h.conn : null;
  const e = h?.errors && typeof h.errors === 'object' ? h.errors : null;
  if (!c && !e) return null;
  // 값이 아니면(음수 · 글자 · 없음) 단위 없이 '—'(반증 11회차 W 수정 중 발견: '기다림 —회' · '오류 —건' 처럼 단위가 붙었다 — 루트 규칙 '값이 없으면 단위를 붙이지 않는다')
  const k = (v, unit = '') => (Number.isSafeInteger(v) && v >= 0 ? `${v.toLocaleString('ko-KR')}${unit}` : '—');
  const pos = (v) => Number.isSafeInteger(v) && v > 0;
  const parts = [];
  if (c) {
    parts.push(`연결 ${k(c.open)} / 상한 ${k(c.max)}(가장 많을 때 ${k(c.peakOpen)})`);
    parts.push(`상한에 걸려 기다림 ${k(c.waited, '회')}(한 번에 가장 많이 ${k(c.peakWaiting)})`);
    parts.push(`넘쳐 끊음 ${k(c.refused, '회')} · 기다림 시한 ${k(c.waitTimeouts, '회')} · 요청 읽기 시한 ${k(c.readFails, '회')}`);
  }
  if (e) parts.push(`뜻밖의 오류 ${k(e.count, '건')}${Number.isSafeInteger(e.lastAt) && e.lastAt > 0 ? `(마지막 ${fmt(e.lastAt)} · ${String(e.lastWhere || '—').slice(0, 40)} · ${String(e.lastCode || '—').slice(0, 40)} — 서비스 로그 [ossec])` : ''}`);
  // 경고 판정도 같은 값 판정으로(글은 '—' 인데 경고 색인 일이 없게)
  const bad = (c && (pos(c.refused) || pos(c.waitTimeouts) || pos(c.readFails))) || (e && pos(e.count));
  return { tone: bad ? 'warn' : 'muted', text: `서비스가 켜진 뒤 — ${parts.join(' · ')}` };
}
/**
 * 설치 명령 아래 — install.sh 가 아무것도 바꾸기 전에 멈추는 경우(반증 10회차 I D1 · 사용자 결정 '거부 + 우회 인자'). 위 길의 소유 · 권한 · ACL 은 포탈 계정으로 다 볼 수 없어
 * (ACL · 남의 폴더) 명령을 숨기지 않고 사실과 할 일을 글로 둔다. prefix 는 서버 값.
 */
export function sharedParentText(prefix) {
  const p = typeof prefix === 'string' && prefix ? `${prefix} 를` : '설치 폴더를';
  return `${p} 찾아가는 위 폴더 길을 root 말고 다른 계정도 바꿀 수 있으면(소유자 · 그룹 · 기타 쓰기 · ACL) install.sh 가 아무것도 바꾸지 않고 멈추며 사유를 알립니다 — 위 폴더를 root 전용으로 고치고 다시 실행하세요. 공유 위 폴더를 알고도 쓰려면 --allow-shared-parent 를 붙입니다(설치 · 제거 모두).`;
}

/* ═════════ 반증 11회차 S11-1 의 화면 몫(사용자 결정 '끊긴 회차는 지난 판정 기준에서 뺌') — 견준 지난 판정 · 끊긴 회차 · 같은 슬롯 한 번 더 ═════════ */
/**
 * 대상 상세 점수 칸의 '지난 점검' — 그 판정의 시각(prevAt)이 있으면 괄호로 밝힌다. 판정된 대상이면 견준 판정 — 같은 슬롯에서 한 번 더 돈 회차는 끊긴 회차의
 * 결과를 건너뛰고 그 앞의 온전한 판정과 견주므로(보안 서비스 prevBasisOf) 바로 앞 이력 줄이 '지난 점검' 이 아닐 수 있다. 못 읽은 · 겹친 대상이면 가장 새 판정
 * (알려진 지난 판정 — 끊긴 회차의 판정일 수 있다 · 반증 12회차 S12-1). 어느 판정인지 시각으로. 점수가 없으면 ''(0 은 점수). prevAt 이 없는 응답이면 괄호 없이 예전 글.
 */
export function prevScoreText(prevScore, prevAt, fmt) {
  const p = numOrNull(prevScore);
  if (p == null) return '';
  return ` · 지난 점검 ${p}${Number.isSafeInteger(prevAt) && prevAt > 0 ? `(${fmt(prevAt)})` : ''}`;
}
/**
 * 이력 한 칸 — 시각 · 그 회차의 판정 · 끊긴 회차(cut === true) · 지금의 '지난 점검' 줄(basis === true). 그 칸이 없는 응답은 표지 없이(지어내지 않음).
 * 반증 11회차 S 가 넘긴 것: '지난 점검 100' 옆 이력에 끊긴 회차의 83 이 표시 없이 보여 어느 것과 견줬는지 헷갈렸다.
 * judged: 지금 결과가 판정됐나(대상의 state === 'ok'). 판정됐으면 그 줄은 지난 대비 · 새로 실패가 **견준** 판정('지난 점검으로 견줌'), 못 읽음 · 겹침이면 견준 것이
 * 없고 그 줄은 가장 새 판정 — 알려진 실패를 그 판정으로 보인다('알려진 지난 판정'). 반증 12회차 S12-1 뒤로는 그 줄이 끊긴 회차일 수 있어 '(끊긴 회차 · 지난 점검으로
 * 견줌)' 이 못 읽은 대상에 붙으면 없는 비교를 말했다. 판정된 대상의 '(끊긴 회차 · 지난 점검으로 견줌)'(끊긴 회차 뒤의 다음 회차 · 수동 회차가 그 판정과 견줌)은 맞는 말이다.
 */
export function historyEntryText(h, fmt, judged = true) {
  if (!h || typeof h !== 'object') return '—';
  const tags = [h.cut === true ? '끊긴 회차' : null, h.basis === true ? (judged ? '지난 점검으로 견줌' : '알려진 지난 판정') : null].filter(Boolean);
  return `${fmt(h.at)} ${historyScoreText(h)}${tags.length ? `(${tags.join(' · ')})` : ''}`;
}
/**
 * 회차가 같은 주기 슬롯에서 끊긴 앞 회차를 한 번 더 돈 것이면(resumeOf — 그 끊긴 회차 id) 전체 현황 '마지막 회차' 줄 꼬리. 칸이 없거나 빈 값이면 ''.
 * 그 회차가 지금 도는 회차(running — 진행 띠와 같은 값 · lastRunTail 의 '진행 중' 과 같은 판정)이면 '다시 도는', 아니면 '다시 돈'(반증 12회차 판독: 도는 중에 지난 일처럼 읽혔다).
 */
export function resumeText(run, running = null) {
  if (!(typeof run?.resumeOf === 'string' && run.resumeOf)) return '';
  const now = !run.finished && running && running.id != null && running.id === run.id;
  return ` · 끊긴 앞 회차를 같은 슬롯에서 다시 ${now ? '도는' : '돈'} 회차(지난 점검 대비는 끊긴 회차를 건너뛰고 그 앞 판정과 견줌)`;
}
