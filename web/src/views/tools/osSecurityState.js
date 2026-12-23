/**
 * osSecurityState.js — 'OS 보안 점검' 화면의 상태 판정(v3.78 점검 수정). **순수**(React · api.js 를 부르지 않는다 — vitest node 환경).
 *
 *  - 회차 지켜보기 · 진행 조회(어느 응답을 믿나 · 끝 판정 · 폴링 · 자동 전체 현황)는 osSecurityWatch.js 의 상태 기계 하나가 맡는다(반증 6회차 뒤 재설계 —
 *    여기에 흩어져 있던 runningOf · nextRunTrack · svcPollPlan 등 판정 열다섯 개를 지웠다).
 *  - 화면(OsSecurityTool.jsx)은 이 판정을 부르기만 한다 — 화면 파일은 node 시험 환경에서 그릴 수 없어서(반증: 화면 변이 13개 생존).
 *  - 503 본문에도 detail · canWrite 가 실린다 — 탭은 잠긴 채 보인다(점검 o4 · f5).
 *  - 수 입력은 친 글자를 그대로 두고 판정만 한다(점검 o14 · f14: 'NaN' · '0' 이 칸에 찍혔다). 범위는 API 값(없으면 정수만 본다).
 */
import { withUnit, endedLine, runSeenText } from './osSecurityText.js';
import { writeOutcome } from '../../writeOutcome.js';

/** 503 본문이 보안 서비스 사유(응답 없음 · 설치 필요)인가 — 그 밖의 503(포탈 재시작 · 앞단 프록시)은 일반 오류다(반증 R16). */
export const isOssecDownBody = (j) => !!j && typeof j === 'object' && (j.error === 'ossec-unavailable' || j.error === 'ossec-not-installed');
/**
 * 전체 현황 읽기 결과를 어떻게 반영하나(반증 R2) — 'ok' · 'down'(보안 서비스 사유 503) ·
 * 'stale'(이미 보이는 화면이 있음 — 가진 값을 두고 한 줄로 알림) · 'error'(처음 읽기 실패 · 403 — 오류 상자).
 */
export function loadOutcome(r, hasData) {
  if (r?.ok) return 'ok';
  // 403 은 일시 실패가 아니라 권한이 실제로 사라진 것 — 가진 화면을 두지 않고 권한 안내(오류 상자)로(반증 2회차 N3).
  // 401 은 상태 없이 닿는다(api.js fetchJson — 세션 끝 처리 뒤 상태 없는 Error). 화면이 남는 401 은 그 요청의 토큰이 지금 토큰과 다를 때뿐이라
  // 다음 다시 읽기가 지금 토큰으로 간다 — 일시 실패와 같게 둔다(반증 10회차 W10-2 · 글은 osSecurityText errorText 가 세션이 바뀌었다고 밝힌다)
  if (r?.s === 403) return 'error';
  if (r?.s === 503 && isOssecDownBody(r.j)) return 'down';
  return hasData ? 'stale' : 'error';
}

/** 탭 안 상태 유지(반증 R14) — 한 번 연 탭은 숨겨 두고(언마운트하지 않음) 새로 읽기 번호는 **보이는 탭만** 따라간다(숨긴 탭이 API 를 부르지 않게). */
export const syncTabKeys = (prev, tab, key) => (prev && prev[tab] === key ? prev : { ...(prev || {}), [tab]: key });
export const markVisited = (set, tab) => (set.has(tab) ? set : new Set([...set, tab]));

/**
 * '이 대상만 다시 점검' 의 결과 글을 어디에 보이나(반증 R3) — 누른 상세가 열려 있으면 그 안에(머리 알림은 화면 위로 밀려 보이지 않았다),
 * 아니면 머리에. 한쪽에만 보인다(같은 글이 두 번 읽히지 않게).
 */
export function msgPlace(msg, { tab, targetSel }) {
  if (!msg) return null;
  if (msg.from != null && tab === 'targets' && targetSel === msg.from) return 'detail';
  return 'main';
}
/**
 * 화면에 보일 알림 — 지금 점검 알림(seq 가 있음)의 수명은 상태 기계(osSecurityWatch notice · unk)만 정한다(반증 8회차 — 화면이 묶던 7회차 판이 W8-1 · W8-2 를 만들었다):
 * 상태 기계의 알림이 같은 번호일 때만 보이고, 그 회차가 이미 끝났으면 글 끝에 그 사실을 붙인다(W7-1 · W8-3 — 되살아나면 떼어진다).
 * 결과를 모르는 지금 점검의 알림(unk)은 서버가 그 POST 의 표지를 가진 회차를 보이면 '시작한 것을 확인했습니다' 로 바뀐다(반증 13회차 W13-3). 그 POST 가 결과를 모르는
 * 앞 선택 POST 때문에 선택을 싣지 않았으면(unk.held — P5) 확인 글에도 그 사실을 남긴다(반증 14회차 W14-3 — 바뀌며 사라졌다). 그 회차가 선택을 실었는데 풀 선택이 없었으면
 * (unk.seen.carried — 하루가 지나 내린 뒤 · 사람이 바꾼 뒤) 그 사실을 말한다(반증 16회차 W16-1). 그 밖의 알림(거절 · 오류)은 그대로.
 */
export function shownMsg(msg, notice, unk = null) {
  if (!msg || msg.seq == null) return msg;
  if (unk && unk.seq === msg.seq) return unk.seen ? { ...msg, tone: 'ok', text: runSeenText(unk.seen.released === true, unk.held === true, unk.seen.carried === true) } : msg;
  if (!notice || notice.seq !== msg.seq) return null;
  return notice.endedAlready ? { ...msg, text: endedLine(msg.text, notice.kind) } : msg;
}
/** 머리에 보일 때의 결과 글 — 상세에서 누른 것이면 대상 이름을 앞에(상세를 닫거나 옮기면 어느 대상의 글인지 없었다 — 반증 2회차 N6). */
export function msgText(msg, place) {
  if (!msg) return '';
  return place === 'main' && msg.from != null && typeof msg.fromName === 'string' && msg.fromName ? `${msg.fromName} — ${msg.text}` : msg.text;
}

/**
 * 주기 점검 설정 저장(op 'schedule')의 결과를 모른 뒤 다시 읽은 설정(cfg — GET /settings 의 config)이 보낸 값(sent — 그 PUT 의 enabled · schedule · concurrency ·
 * targetTimeoutSec)과 같은가 — 'same' | 'differs' | null(견줄 수 없음 — 보낸 값 · 서버 값이 없음). 반증 13회차 W13-4.
 */
export function schedCompare(sent, cfg) {
  if (!sent || typeof sent !== 'object' || !cfg || typeof cfg !== 'object' || !cfg.schedule || typeof cfg.schedule !== 'object') return null;
  const same = cfg.enabled === sent.enabled && cfg.schedule.weekday === sent.schedule?.weekday && cfg.schedule.hour === sent.schedule?.hour
    && cfg.concurrency === sent.concurrency && cfg.targetTimeoutSec === sent.targetTimeoutSec;
  return same ? 'same' : 'differs';
}
/**
 * 결과를 모르는 주기 설정 저장의 기억(unk = { req: 보낸 값, after: 그 모름 응답을 받은 때 마지막으로 보낸 읽기 번호 })을 이 읽기(번호 my — 화면 Settings 의 보낸 차례)로
 * 견주나 — 모름 응답 **뒤에 보낸** 읽기(my > after)만 schedCompare 로 견주고, 그 전에 보낸 읽기는 null(견주지 않음 — 기억을 두고 다음 읽기가 정한다).
 * 반증 14회차 W14-2: 저장이 가는 동안 보낸 읽기를 서버가 저장보다 먼저 처리했으면(옛 값) 그 응답으로 '지금 서버 값: …' 을 틀리게 말하고 기억을 비워, 그 뒤의 진짜
 * 다시 읽기가 바로잡지 못했다(W13-2 와 같은 꼴 — 그때처럼 보낸 차례로 가른다 · 응답 하나를 받고 나서 보낸 요청만 그 응답보다 서버에 늦게 닿는다).
 */
export function schedSettle(unk, my, cfg) {
  if (!unk || typeof unk !== 'object' || !Number.isSafeInteger(my) || !Number.isSafeInteger(unk.after) || my <= unk.after) return null;
  return schedCompare(unk.req, cfg);
}
/** 주기 칸(화면의 편집 값 — 수 칸은 글자)이 보낸 값과 같은가 — 결과를 모른 뒤 칸을 더 고쳤는지(그러면 '저장하지 않은 바꿈' 은 남는다). */
export function schedSameAsSent(sched, sent) {
  if (!sched || !sent) return false;
  const num = (t) => (/^\d{1,7}$/.test(String(t ?? '').trim()) ? Number(String(t).trim()) : null);
  return sched.enabled === sent.enabled && sched.weekday === sent.schedule?.weekday && sched.hour === sent.schedule?.hour
    && num(sched.concurrency) === sent.concurrency && num(sched.targetTimeoutSec) === sent.targetTimeoutSec;
}

/** 상세 저장 성공 응답의 새 판(rev)을 바로 쓴다(반증 R5 — 다시 읽기 전 두 번째 저장이 옛 판으로 가 409). */
export function withSavedRev(d, data) {
  const rev = data?.config?.rev;
  return d && typeof d === 'object' && Number.isSafeInteger(rev) ? { ...d, rev } : d;
}

/** vCenter 거르기 선택지 — 마지막으로 성공한 목록의 vCenter + 지금 고른 값(목록이 실패해도 '전체' 로 보이지 않게 — 반증 R10). */
export function vcOptions(names, vc) {
  const ids = Object.keys(names && typeof names === 'object' ? names : {});
  return vc && !ids.includes(vc) ? [...ids, vc] : ids;
}

/** 연장 폼이 아직 맞나 — 그 빼기 항목이 목록에 남아 있을 때만(반증 R13: 푼 뒤에도 폼이 남아 없는 id 로 보냈다). */
export const extStillValid = (ext, exclusions) => !!ext && Array.isArray(exclusions) && exclusions.some((x) => x?.id === ext.id);

/** 보이는 탭 — 정상 응답이든 503 본문이든 서버가 준 detail · canWrite 로(값을 못 받았으면 닫는다). */
export function visibleTabs(all, info) {
  const detail = !!info?.detail; const canWrite = !!info?.canWrite;
  return all.filter(([k]) => (k === 'targets' ? detail : k === 'settings' ? canWrite : true));
}
/** 서 있던 탭이 목록에서 없어졌으면(권한이 실제로 달라짐) 첫 탭으로. 있으면 그대로. */
export function fixTab(tab, tabs) {
  return tabs.some(([k]) => k === tab) ? tab : (tabs[0]?.[0] ?? 'overview');
}

/**
 * 수 입력 칸 판정 — 10진 정수 글자만. range = { min, max }(API 값 — 없으면 1 이상만 본다).
 * 돌려주는 것: { ok, value, error } — error 는 화면 글(범위를 알린다).
 */
export function intField(text, range) {
  const t = String(text ?? '').trim();
  const min = Number.isSafeInteger(range?.min) ? range.min : null;
  const max = Number.isSafeInteger(range?.max) ? range.max : null;
  const span = min != null && max != null ? `${min} ~ ${max}` : min != null ? `${min} 이상` : max != null ? `${max} 이하` : '1 이상';
  if (!/^\d{1,7}$/.test(t)) return { ok: false, value: null, error: t ? `정수만 넣을 수 있습니다(${span})` : `값을 넣으세요(${span})` };
  const v = Number(t);
  if ((min != null && v < min) || (max != null && v > max) || (min == null && v < 1)) return { ok: false, value: null, error: `범위 밖입니다(${span})` };
  return { ok: true, value: v, error: '' };
}
/** 범위 표기(라벨) — API 값이 있을 때만. */
export const rangeLabel = (range) => (Number.isSafeInteger(range?.min) && Number.isSafeInteger(range?.max) ? ` · ${range.min} ~ ${range.max}` : '');

/**
 * 대상별 목록 머리의 수 — 서버는 점수 낮은 순(점수 없는 대상은 이름순으로 뒤)으로 자른다.
 * 못 읽음 · 겹침 · 판정 부족 · 관리자 아닌 계정 거르기는 점수가 없어 '점수 낮은' 이 아니다(점검 f19 · 반증 R12 · 점수 없음(noscore) — 서버는 이름순).
 */
const NAME_ORDER_STATES = new Set(['unread', 'busy', 'insufficient', 'noadmin', 'noscore']);
export function targetsCountText(total, shown, state) {
  const head = withUnit(total, '대');
  if (!(Number.isSafeInteger(total) && Number.isSafeInteger(shown) && total > shown)) return head;
  const how = NAME_ORDER_STATES.has(state) ? '이름순' : '점수 낮은 순';
  return `${head} 중 ${how}으로 ${withUnit(shown, '대')} 표시 — 찾기 · 거르기로 좁히세요`;
}

/**
 * 보안 서비스 탭이 보일 상태의 출처 — /service 를 읽었으면 그것, 아니면 전체 현황 응답의 service(같은 health · 상태).
 * 둘 다 없으면 읽는 중(pending) 또는 읽지 못함(failed) — '응답 없음 · 응답한 적 없음' 으로 단정하지 않는다(점검 f9).
 * stale: /service 를 한 번 읽은 뒤 새로 읽지 못하고 있음(반증 R6 ③ — 옛 값이 표시 없이 '지금' 으로 남았다).
 */
export function serviceSource(svc, svcFailed, baseService, stale = false) {
  if (svc && typeof svc === 'object') return { src: svc, fromBase: false, pending: false, failed: !!stale };
  if (baseService && typeof baseService === 'object') return { src: baseService, fromBase: true, pending: false, failed: !!svcFailed };
  return { src: null, fromBase: false, pending: !svcFailed, failed: !!svcFailed };
}

/**
 * 대상 상세의 쓰기 버튼을 열 수 있나 — 상세를 읽었고(조회 실패가 아니고) 잠기지 않았고 보내는 중이 아니고 **새로 읽는 중이 아닐 때**(점검 o11 ·
 * 반증 2회차 N2: 숨긴 탭에 열어 둔 폼이 다시 보일 때 새로 읽기가 끝나기 전에 옛 판(rev)으로 저장돼 409).
 */
export const detailWritable = ({ d, err, disabled, busy, loading = false }) => !!d && !err && !disabled && !busy && !loading;
/**
 * '이 대상만 다시 점검' 을 막는 이유(보이는 글) — 서버가 **반드시** 건너뛰는 것만: 설정이 정한 범위 밖(끈 vCenter · 고르지 않음 — 반증 R17)과 뺀 대상(점검 f18).
 * 인벤토리 사유(지움 · 위임 · 사유 없는 옛 응답)는 막지 않는다 — 인벤토리로 돌아온 대상은 한 대상 다시 점검이 되고 그때 범위 안으로 돌아온다
 * (서버 selectTargets 는 지금 인벤토리 후보만 본다 · 반증 2회차 N4). 안 돌아왔으면 서버가 409 no-targets 와 사유를 주고 그 글이 상세 안에 보인다. 막지 않으면 ''.
 */
export function rerunBlockedText(d) {
  if (!d || typeof d !== 'object') return '';
  if (d.exclusion) return '점검에서 뺀 대상이라 다시 점검해도 건너뜁니다 — 빼기를 풀면 점검합니다.';
  if (!d.gone) return '';
  // 왜 범위 밖인지 · 어떻게 되돌리는지는 상세의 범위 밖 줄(goneText)이 말한다 — 여기는 버튼을 잠근 이유만
  if (d.goneReason === 'off') return '설정에서 끈 vCenter 라 다시 점검해도 건너뜁니다.';
  if (d.goneReason === 'notSelected') return '‘고른 대상만’ 에서 고르지 않은 대상이라 다시 점검해도 건너뜁니다.';
  return '';
}
/** '이 대상만 다시 점검' — 쓰기 조건 + 도는 중 · 보내는 중이 아니고 막는 이유가 없을 때(점검 f18 · 반증 R17). */
export const rerunAllowed = ({ d, err, disabled, busy, running }) => detailWritable({ d, err, disabled, busy }) && !running && !rerunBlockedText(d);

/**
 * '지금 점검' 요청 본문(10회차 C4) — 대상을 고른 다시 점검은 targetIds(정지 대상 건너뛰기는 전체 수동 회차에만 있다) · 전체 회차는 '정지 대상도 다시 시도' 를
 * 실을 때만 retryStopped: true(서버는 === true 만 본다 — 실을지는 상태 기계 post.retry). 표지 clientRef 는 **모든** POST 에(계약 C8 보강 · 13회차 메인 결정 ① —
 * 서버가 202 와 그 회차의 runner 칸에 돌려준다 · 화면은 결과를 모르는 POST 를 그 표지의 회차로 확인하고, 선택을 실은 표지의 회차만 내 선택을 실은 회차로 본다).
 * 꼴이 맞지 않는 표지는 싣지 않는다.
 */
export function runBody(targetIds, retryStopped, clientRef = null) {
  const ref = isPickRef(clientRef) ? { clientRef } : {};
  if (Array.isArray(targetIds) && targetIds.length) return { targetIds, ...ref };
  return retryStopped === true ? { retryStopped: true, ...ref } : ref;
}
/** 선택을 실은 POST 의 표지 꼴(계약 C8 보강 — 서버와 같은 정규식). */
export const PICK_REF_RE = /^[A-Za-z0-9_-]{8,40}$/;
export const isPickRef = (v) => typeof v === 'string' && PICK_REF_RE.test(v);
/**
 * 새 표지 — crypto.getRandomValues 16바이트를 URL 안전 base64(22자)로. 내 POST 하나를 서버 회차와 짝짓는 데만 쓴다(비밀이 아니다 · 시계를 견주지 않으려고 —
 * 메인 결정 2026-12-13: 보낸 시각 ± 폭으로 견주면 남의 회차를 내 것으로 볼 수 있었다). crypto 가 없는 실행 환경이면 Math.random 으로(짝짓기만 하므로 충돌만 피하면 된다).
 */
export function pickRef(rand = globalThis.crypto) {
  const b = new Uint8Array(16);
  if (rand && typeof rand.getRandomValues === 'function') rand.getRandomValues(b);
  else for (let i = 0; i < b.length; i += 1) b[i] = Math.floor(Math.random() * 256);
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let out = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (i + 1 < b.length ? A[(n >> 6) & 63] : '') + (i + 2 < b.length ? A[n & 63] : '');
  }
  return out;
}
/*
 * '정지 대상도 다시 시도' 를 언제 푸나는 지켜보기 상태 기계(osSecurityWatch pick)가 정한다 — 반증 12회차 W12-1(사용자 결정 4 · 계약 C8): 202 응답만 보던
 * retryStoppedSpent(11회차 W11-1)는 응답을 잃으면(서버는 회차를 시작함) 선택을 남겨 다음 전체 점검에 또 실었다. 이제 서버가 그 선택을 실은 회차를 보이면 푼다.
 */

/*
 * 쓰기 결과 — 판정 코어는 writeOutcome.js 한 벌(반증 12회차 W12-2 · 스냅샷 보류 · VM 성격 지정과 같은 규칙: 상태가 먼저 · 앞단이 넘긴(3xx) 응답 · JSON 이 아닌 2xx ·
 * ok 없는 2xx 는 '모름'). 예전에는 200 이면 본문 · 넘김을 보지 않고 '저장했습니다' 로 읽어, 앞단이 PUT 을 303 으로 넘기면 같은 주소의 GET(설정 본문 200)을
 * 저장 성공으로 읽었다. 라우트마다 다른 것은 성공 모양과 '시작하지 않음' 의 꼴뿐이다.
 */
/**
 * 설정 쓰기(PUT /settings)의 결과 — 성공 모양은 새 판(config.rev 정수 — 화면이 다음 저장에 쓴다). 'ok' · 'refused' · 'gone' · 'unknown'(writeOutcome 의 'changed' 는
 * 이 라우트에 없다 — 판 충돌은 409 'refused'). 503 은 보안 서비스를 부르다 멈춘 것이라 쓴 뒤일 수 있어 모름 — 다만 설치 필요(ossec-not-installed)는 부르기 전에
 * 거절한 것이라 받지 않음(아무것도 쓰지 않았다).
 */
export function settingsOutcome(r) {
  const d = r?.data;
  if (!r?.redirected && Number(r?.status) === 503 && d && typeof d === 'object' && d.error === 'ossec-not-installed') return 'refused';
  const o = writeOutcome(r?.status, d, !!r?.redirected);
  return o === 'ok' && !Number.isSafeInteger(d?.config?.rev) ? 'unknown' : o;
}
/**
 * 지금 점검(POST /run)의 결과 — 'ok'(202 시작) · 'refused'(시작하지 않음 — 409 겹침 · 대상 없음 · 4xx · 포탈이 사유를 붙인 503) · 'unknown'(시작했는지 모름 —
 * 답 없음 · 5xx · 앞단 오류 · 앞단이 넘긴 응답 · 알아볼 수 없는 2xx).
 * 포탈의 503 은 사유를 error 칸에 싣는다(START_BLOCKED · 보안 서비스 응답 없음 — 실행기가 회차를 세우기 전에 멈췄다). writeOutcome 의 '못 읽음' 코드는 code 칸을
 * 보므로 이 꼴만 먼저 가른다. 사유 없는 503(앞단 · 포탈 재시작)은 모름.
 */
export function runOutcome(r) {
  const st = Number(r?.status) || 0; const d = r?.data;
  if (!r?.redirected && st === 503 && d && typeof d === 'object' && typeof d.error === 'string' && d.error !== '') return 'refused';
  const o = writeOutcome(st, d, !!r?.redirected);
  if (o === 'ok') return st === 202 ? 'ok' : 'unknown';
  return o === 'unknown' ? 'unknown' : 'refused';
}
/**
 * 쓰기(sendJsonStatus)가 던진 오류 → 쓰기 응답 꼴 { status, data }. 401 은 상태를 싣는다 — api.js 는 그 401 에 status 401 을 단 Error 를 던지고,
 * 화면이 남았으면 그 요청의 토큰이 지금 토큰과 달랐던 것이라 글은 읽기와 같은 판정(osSecurityText isSessionChanged — 반증 11회차 W11-4: 쓰기는 상태를 버리고
 * '세션이 만료되었습니다.' 만 보였다). 상태 없는 오류(연결 끊김 · 시한 — sendJsonStatus 가 던지는 나머지)는 { status: 0, data: null } — 글은 읽기의 연결 실패와 같은
 * errorText 의 글(11회차 W 수정 중 발견: Error 글을 본문 글로 실어 'Failed to fetch' · 'signal timed out' 같은 브라우저 영문 글이 그대로 보였다).
 */
export const writeFailed = (e) => (Number.isSafeInteger(e?.status) && e.status > 0 ? { status: e.status, data: { message: String(e?.message || e) } } : { status: 0, data: null });
/** '지금 점검' · '정지 대상도 다시 시도' 의 잠금 — 보안 서비스를 쓸 수 없음 · 지켜보는 회차가 있음 · 보내는 중(둘이 같은 조건 — 반증 11회차 W11-6). */
export const runLocked = ({ down, running, runBusy }) => !!down || !!running || !!runBusy;
