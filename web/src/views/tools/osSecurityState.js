/**
 * osSecurityState.js — 'OS 보안 점검' 화면의 상태 판정(v3.78 점검 수정). **순수**(React · api.js 를 부르지 않는다 — vitest node 환경).
 *
 *  - 진행 여부는 /service 와 전체 현황 중 늦게 받은 쪽(점검 o2 · f1 · 반증 R6). 회차 끝은 회차 id 로 판정한다(반증 R1).
 *  - 화면(OsSecurityTool.jsx)은 이 판정을 부르기만 한다 — 화면 파일은 node 시험 환경에서 그릴 수 없어서(반증: 화면 변이 13개 생존).
 *  - 503 본문에도 detail · canWrite 가 실린다 — 탭은 잠긴 채 보인다(점검 o4 · f5).
 *  - 수 입력은 친 글자를 그대로 두고 판정만 한다(점검 o14 · f14: 'NaN' · '0' 이 칸에 찍혔다). 범위는 API 값(없으면 정수만 본다).
 */
import { withUnit } from './osSecurityText.js';

/**
 * 지금 도는 회차 — /service 와 전체 현황 중 어느 실행 상태를 믿나. svcAt · baseAt 은 그 응답의 **요청을 보낸 시각**이다
 * (서버는 실행 상태를 요청이 닿은 순간 읽는다 — 받은 시각으로 견주면 늦게 닿은 옛 전체 현황이 '도는 중' 을 덮었다: 반증 2회차 N1).
 * opts.watching: 끝을 기다리는 회차가 있나(202 를 받았거나 /service 가 도는 것을 봄) · opts.svcStale: /service 를 새로 읽지 못하고 있나(연속 실패 · 권한 거절).
 *
 * 판정 표(둘 다 있을 때):
 *   | 더 최신(보낸 시각) | 전체 현황 | 지켜보는 회차 | /service 못 읽음 | 결과
 *   | /service(같은 시각 포함) | —        | —   | —   | /service 의 값
 *   | 전체 현황              | 도는 중  | —   | —   | 전체 현황의 값
 *   | 전체 현황              | 안 돎    | 없음 | —   | 안 돎
 *   | 전체 현황              | 안 돎    | 있음 | 아니오 | /service 의 값(끝은 /service 의 nextRunTrack 만 판정 — N1)
 *   | 전체 현황              | 안 돎    | 있음 | 예   | 안 돎(오래된 /service 가 '점검 중' 을 붙잡지 않는다 — 1회차 R6)
 * 한쪽만 있으면 그 값. 고른 값과 다른 쪽이 **같은 회차**면 진행 수(done)는 큰 쪽(진행 수가 뒤로 가지 않게 — N1 ③).
 *
 * 지켜보는 회차가 **시작된 뒤에 보낸** /service 응답이 아직 없을 때(opts.svcAfterStart === false · 반증 3회차 W3-2 — '뒤에 보냈나' 는 시각이 아니라 요청 번호로 가른다:
 *   같은 ms 에 보낸 두 요청을 시각으로는 가를 수 없다. 시작 = 202 를 받은 때 · 그 회차를 처음 본 응답):
 *   202 는 그 시각에 회차가 시작됐다는 확실한 사실이다 — 위 표보다 먼저 아래 표로 본다.
 *   | 그 뒤에 보낸 전체 현황 | /service 못 읽음 | 결과
 *   | 도는 중                | —               | 전체 현황의 값
 *   | 안 돎                  | 예              | 안 돎(1회차 R6 — 못 읽는 동안 그 뒤의 '안 돎' 을 믿는다 · 다시 읽기 · 자동 다시 읽기로 풀린다)
 *   | 안 돎                  | 아니오          | 점검 중(진행 모름 — 끝은 /service 의 nextRunTrack 만)
 *   | 없음                   | —               | 점검 중(진행 모름) — { id: 지켜보는 id, unknown: true } · 진행 수를 지어내지 않는다
 *   남는 길: /service 가 읽히면(성공) 위 표로 돌아가고 끝은 nextRunTrack 이 판정 · /service 를 못 읽으면 실패가 쌓여 '못 읽음'(연속 실패 · 시한 20초도 실패로 센다)이 되고
 *   화면이 전체 현황을 스스로 다시 읽어(reloadBaseOnSvcFail) 그 '안 돎' 으로 풀린다. 403 이면 /service 를 더 묻지 않고 전체 현황을 한 번 다시 읽는다.
 */
export function runningOf(svc, base, svcAt, baseAt, opts = {}) {
  const hasSvc = !!svc && typeof svc === 'object';
  const hasBase = !!base && typeof base === 'object';
  const sR = hasSvc ? svc.runner?.running || null : null;
  const bR = hasBase ? base.runner?.running || null : null;
  if (opts.watching && opts.svcAfterStart === false) {
    const baseAfter = hasBase && opts.baseAfterStart === true;
    if (baseAfter && bR) return sameRunMax(bR, sR);
    if (baseAfter && opts.svcStale) return null;
    return { id: opts.watchId ?? null, unknown: true };
  }
  // 지켜보는 중인데 /service 가 '회차를 세우는 중' 이라고 하면(W5-1) 진행 모름 · 시작 중으로
  if (opts.watching && hasSvc && !sR && svc.runner?.starting === true && opts.svcAfterStart !== false) return { id: opts.watchId ?? null, unknown: true, starting: true };
  if (!hasSvc) return bR;
  if (!hasBase) return sR;
  const baseNewer = Number.isFinite(svcAt) && Number.isFinite(baseAt) && baseAt > svcAt;
  let pick;
  if (!baseNewer) pick = sR;
  else if (bR) pick = bR;
  else pick = opts.watching && !opts.svcStale ? sR : null;
  return sameRunMax(pick, pick === sR ? bR : sR);
}
/** 같은 회차(id)의 두 실행 상태 — 진행 수(done)가 큰 쪽을 남긴다. 다른 회차 · 한쪽 없음이면 a 그대로. */
export function sameRunMax(a, b) {
  if (!a || !b || a.id == null || a.id !== b.id) return a;
  const da = Number.isSafeInteger(a.done) ? a.done : null; const db = Number.isSafeInteger(b.done) ? b.done : null;
  return db != null && (da == null || db > da) ? { ...a, done: db } : a;
}

/** 진행 폴링 간격의 기본(ms) · '진행 상태를 읽지 못함' 으로 볼 연속 실패 수 — 화면 글에 박지 않는다. */
export const SVC_POLL_MS = 3000;
export const SVC_STALE_FAILS = 2;

const runKey = (runner) => { const r = runner?.running; return r && typeof r === 'object' ? String(r.id ?? '?') : null; };
/**
 * 회차 끝 판정(반증 R1) — '도는 중을 한 번 봤다' 에 기대지 않고 **회차 id** 로 본다.
 * track: 지켜보는 회차 id(문자열) · '*'(202 에 id 가 없던 옛 응답 — 다음에 보는 회차가 그것) · null(지켜보는 것 없음).
 * runner: /service 의 runner. 돌려주는 것 { ended, track } — 지켜보던 회차가 더는 돌지 않으면 ended.
 * 내가 시작한 회차(202 의 runId) · 남이 시작한 회차 · 주기 회차(도는 것을 본 순간부터 지켜봄) 모두 같은 판정이다.
 */
export function nextRunTrack(track, runner) {
  const cur = runKey(runner);
  // 서버가 회차를 세우는 중(runner.starting — 화면 반증 5회차 W5-1): 아직 도는 회차는 없지만 끝난 것도 아니다. 지켜보던 회차가 있으면 그 회차는 끝났고
  // 세우는 회차를 '*'(다음에 보는 회차)로 지켜본다. 서버는 시작이 대상 0 · 막힘으로 끝나도 starting 을 내린다 — 그 다음 응답에서 '*' 가 끝난다.
  if (!cur && runner?.starting === true) {
    if (track == null || track === '*') return { ended: false, track: '*' };
    return { ended: true, track: '*' };
  }
  if (track === '*') return cur ? { ended: false, track: cur } : { ended: true, track: null };
  if (track != null && track !== cur) return { ended: true, track: cur };
  return { ended: false, track: cur };   // 여기 오면 track 은 null 이거나 cur 와 같다
}
/** 202 를 받은 순간 — 그 회차를 지켜본다(첫 /service 가 이미 '안 돎' 이어도 끝남이 돈다). */
export const startedTrack = (runId) => (runId == null || runId === '' ? '*' : String(runId));
/** 전체 현황(처음 읽기)이 도는 회차를 보이면 지켜보기만 시작한다 — 끝 판정은 /service 로만(늦게 온 옛 전체 현황이 끝을 만들지 않게). */
export const seedRunTrack = (track, runner) => (track != null ? track : runKey(runner));
/** 전체 현황으로 지켜보기를 심어도 되나 — 그보다 **나중에(또는 같은 때) 보낸** /service 응답이 이미 있으면 아니오(같은 ms 면 load → loadSvc 순이라 /service 가 나중)(늦게 닿은 옛 현황이 끝난 회차를 심어 끝 처리가 한 번 더 돌았다 — 반증 3회차 W3-4). */
export const maySeedFromBase = (baseSentAt, svcSentAt) => !(Number.isFinite(svcSentAt) && Number.isFinite(baseSentAt) && svcSentAt >= baseSentAt);
/**
 * 지켜보는 회차의 시작 표지(그때까지 보낸 요청 번호 { svc, base }) — 지켜보는 id 가 바뀔 때만 새로 정한다(같은 회차면 앞 값 유지 · 지켜보지 않으면 null).
 */
export const nextWatchSince = (prevTrack, prevSince, track, at) => (track == null ? null : track === prevTrack && prevSince != null ? prevSince : at);
/**
 * /service 를 못 읽는 동안 지켜보는 회차가 있으면 전체 현황을 스스로 다시 읽을 때(반증 3회차 W3-2 — '점검 중(진행 모름)' 이 영원히 남지 않게).
 * 401 · 403(더 묻지 않음)이면 한 번 · 연속 실패는 '못 읽음' 문턱에서 한 번, 그 뒤 세 번 실패마다 한 번(폴링 간격 12초 기준 약 36초마다 — 무거운 요청을 폴링마다 보내지 않게).
 */
/**
 * 다시 읽은 전체 현황이 지켜보던 회차를 끝내나(반증 4회차 W4-3 — 풀린 뒤에도 /service 12초 · 전체 현황 36초 요청이 끝없이 이어졌다).
 * 지켜보는 중 · /service 를 못 읽는 중 · 그 회차가 시작된 **뒤에 보낸** 전체 현황이 '안 돎' 이면 — 띠를 푸는 규칙(runningOf ②)과 같은 조건 — 지켜보기도 끝낸다.
 * /service 가 살아 있으면 끝은 /service 만 판정한다(N1 ②).
 */
export const baseEndsWatch = ({ watching, baseAfterStart, baseRunning, svcStale: stale }) => !!watching && baseAfterStart === true && !baseRunning && !!stale;
/**
 * 띠의 진행 수가 어느 응답의 값인가 — 'svc' · 'base' · null(진행 모름). 기준 시각을 그 값의 시각으로 보이려고(반증 4회차 관찰 — '마지막 확인' 은
 * /service 시각인데 수는 그 뒤의 전체 현황 값이었다). 두 응답이 같은 값이면 /service.
 */
export function runInfoSource(runInfo, svc, base) {
  if (!runInfo || runInfo.unknown) return null;
  const same = (r) => !!r && r.id === runInfo.id && (r.done ?? null) === (runInfo.done ?? null);
  if (same(svc?.runner?.running)) return 'svc';
  if (same(base?.runner?.running)) return 'base';
  return svc?.runner?.running?.id === runInfo.id ? 'svc' : 'base';
}
/**
 * 자동 다시 읽기를 가는 중인 전체 현황 때문에 건너뛸까 — 그 요청이 지켜보기 시작 **뒤에** 보낸 것일 때만(그 응답이 띠를 풀거나 값을 준다).
 * 시작 전에 보낸 것이면 그 응답은 '시작 뒤' 가 아니라 아무것도 하지 못하므로 막지 않는다(반증 5회차 W5-2 — 다음 자동 다시 읽기까지 30초를 기다렸다).
 */
export const baseInflightCovers = ({ inflightNo, startBase }) => Number.isSafeInteger(inflightNo) && Number.isSafeInteger(startBase) && inflightNo > startBase;
export function reloadBaseOnSvcFail({ fails, status, watching }) {
  if (!watching) return false;
  if (status === 401 || status === 403) return true;
  return Number.isSafeInteger(fails) && fails >= SVC_STALE_FAILS && (fails - SVC_STALE_FAILS) % 3 === 0;
}

/**
 * 진행 폴링 — 다음 /service 를 물을지 · 언제(반증 R6 ④: 403 이면 끝없이 묻지 않는다).
 * running: 지금 도는 회차가 있나 · watching: 끝을 기다리는 회차가 있나(첫 /service 가 실패해도 끝을 놓치지 않게) ·
 * status: 마지막 /service 응답의 HTTP 상태(성공이면 200) · fails: 연속 실패 수. 실패가 이어지면 간격을 넓힌다(4배까지).
 */
export function svcPollPlan({ running, watching, status, fails }) {
  if (status === 401 || status === 403) return { poll: false, delay: 0, why: 'denied' };
  if (!running && !watching) return { poll: false, delay: 0, why: 'idle' };
  const f = Number.isSafeInteger(fails) && fails > 0 ? fails : 0;
  return { poll: true, delay: SVC_POLL_MS * Math.min(4, 2 ** Math.max(0, f - 1)), why: '' };
}
/** /service 를 '새로 읽지 못하고 있다' 로 볼 때 — 연속 실패가 상수 이상이거나 권한 거절. */
export const svcStale = ({ fails, status }) => status === 401 || status === 403 || (Number.isSafeInteger(fails) && fails >= SVC_STALE_FAILS);

/** 503 본문이 보안 서비스 사유(응답 없음 · 설치 필요)인가 — 그 밖의 503(포탈 재시작 · 앞단 프록시)은 일반 오류다(반증 R16). */
export const isOssecDownBody = (j) => !!j && typeof j === 'object' && (j.error === 'ossec-unavailable' || j.error === 'ossec-not-installed');
/**
 * 전체 현황 읽기 결과를 어떻게 반영하나(반증 R2) — 'ok' · 'down'(보안 서비스 사유 503) ·
 * 'stale'(이미 보이는 화면이 있음 — 가진 값을 두고 한 줄로 알림) · 'error'(처음 읽기 실패 · 401/403 — 오류 상자).
 */
export function loadOutcome(r, hasData) {
  if (r?.ok) return 'ok';
  // 401 · 403 은 일시 실패가 아니라 권한이 실제로 사라진 것 — 가진 화면을 두지 않고 권한 안내(오류 상자)로(반증 2회차 N3)
  if (r?.s === 401 || r?.s === 403) return 'error';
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
/** 머리에 보일 때의 결과 글 — 상세에서 누른 것이면 대상 이름을 앞에(상세를 닫거나 옮기면 어느 대상의 글인지 없었다 — 반증 2회차 N6). */
export function msgText(msg, place) {
  if (!msg) return '';
  return place === 'main' && msg.from != null && typeof msg.fromName === 'string' && msg.fromName ? `${msg.fromName} — ${msg.text}` : msg.text;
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
