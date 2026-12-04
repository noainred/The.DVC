/**
 * osSecurityState.js — 'OS 보안 점검' 화면의 상태 판정(v3.78 점검 수정). **순수**(React · api.js 를 부르지 않는다 — vitest node 환경).
 *
 *  - 진행 여부는 /service 를 한 번이라도 읽었으면 그 값만 본다(점검 o2 · f1: 처음 읽은 전체 현황의 실행 상태가 남아 '점검 중' 이 풀리지 않았다).
 *  - 503 본문에도 detail · canWrite 가 실린다 — 탭은 잠긴 채 보인다(점검 o4 · f5).
 *  - 수 입력은 친 글자를 그대로 두고 판정만 한다(점검 o14 · f14: 'NaN' · '0' 이 칸에 찍혔다). 범위는 API 값(없으면 정수만 본다).
 */
import { withUnit } from './osSecurityText.js';

/** 지금 도는 회차 — /service 를 읽었으면(svc 가 있으면) 그것만, 아직이면 전체 현황의 실행 상태. 없으면 null. */
export function runningOf(svc, base) {
  if (svc && typeof svc === 'object') return svc.runner?.running || null;
  return base?.runner?.running || null;
}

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
 * 못 읽음 · 겹침 거르기는 점수가 없어 '점수 낮은' 이 아니다(점검 f19).
 */
export function targetsCountText(total, shown, state) {
  const head = withUnit(total, '대');
  if (!(Number.isSafeInteger(total) && Number.isSafeInteger(shown) && total > shown)) return head;
  const how = state === 'unread' || state === 'busy' ? '이름순' : '점수 낮은 순';
  return `${head} 중 ${how}으로 ${withUnit(shown, '대')} 표시 — 찾기 · 거르기로 좁히세요`;
}

/**
 * 보안 서비스 탭이 보일 상태의 출처 — /service 를 읽었으면 그것, 아니면 전체 현황 응답의 service(같은 health · 상태).
 * 둘 다 없으면 읽는 중(pending) 또는 읽지 못함(failed) — '응답 없음 · 응답한 적 없음' 으로 단정하지 않는다(점검 f9).
 */
export function serviceSource(svc, svcFailed, baseService) {
  if (svc && typeof svc === 'object') return { src: svc, fromBase: false, pending: false, failed: false };
  if (baseService && typeof baseService === 'object') return { src: baseService, fromBase: true, pending: false, failed: !!svcFailed };
  return { src: null, fromBase: false, pending: !svcFailed, failed: !!svcFailed };
}

/** 대상 상세의 쓰기 버튼을 열 수 있나 — 상세를 읽었고(조회 실패가 아니고) 잠기지 않았고 보내는 중이 아닐 때(점검 o11). */
export const detailWritable = ({ d, err, disabled, busy }) => !!d && !err && !disabled && !busy;
/** '이 대상만 다시 점검' — 뺀 대상은 회차에서 건너뛰어 대상 0대 회차가 생겼다(점검 f18). 도는 중 · 보내는 중이면 잠금. */
export const rerunAllowed = ({ d, err, disabled, busy, running }) => detailWritable({ d, err, disabled, busy }) && !running && !d.exclusion;
