/**
 * storageLinkText.js — 스토리지 현황 · 관제 콘솔의 **연결 판정**(순수, v3.90.0 — 사용자 신고 2026-12-15
 * "‘스토리지 현황’ 메뉴에서는 아이실론이 1일전에 끊겨도 ‘정상’ 이라고 나온다" · 요청 "살아있는지 여부는 1분마다 체크 · 연결 끊기면 메일").
 *
 * 왜 이 모듈이 있나: 상태 열의 '정상' 은 마지막 스냅샷의 `ok` 만 봤다 — 엣지가 꺼지거나 중앙과 끊기면 엣지가 마지막으로 보낸 '성공' 이 기한 없이 남았다.
 *   장비가 살아 있는지는 포탈 서비스 상태 모니터링(svcstatus — 등록된 주소:포트 TCP · 연속 failThreshold 회 끊김 · 메일)이 이미 본다.
 *   서버가 그 행을 장비 id 로 꿰어 `row.link` 로 싣고(routes/api/storageMon.js), 이 모듈은 그것과 **수집 시각의 낡음**(storageFaultText.isStaleSnap — 경계는 서버 주기 값)을
 *   묶어 한 가지 판정을 낸다. 판정 코어는 이 함수 하나 — 표 · 안내 · KPI · 법인 칩 · 관제 콘솔이 모두 이것을 부른다(같은 대수가 화면마다 갈라지지 않게).
 *
 * 판정(kind):
 *   · `cut`      끊김 — ① 서비스 상태가 '끊김'(장비 포트에 연속 실패 — why 'device')
 *                         ② 엣지가 재는 장비의 서비스 상태가 '못 잼'(엣지 보고 없음 등 — why 'edge') **이면서** 수집 결과도 낡음
 *                         ③ 연결 판정이 없는데(엣지 노드 · 측정 꺼짐 · 스토리지 종류 꺼짐 · 제외 · 못 읽음) 수집 결과가 낡음(why 'stale')
 *   · `stalled`  수집 멈춤 — 포트에는 닿는데(서비스 상태 정상 · 지연) 수집 결과가 낡음. 장비는 살아 있다 — '끊김' 이라 부르지 않는다.
 *   · `up`       연결 정상(서비스 상태 정상 · 지연) · 수집 결과 최근
 *   · `none`     판정할 것이 없음(수집 전 · 비활성 · 연결 판정 없음 + 수집 최근 · 판정 중) — 상태 열은 예전처럼 수집 성패만.
 * ⚠ '못 잼' 만으로는 끊김이라 하지 않는다 — 엣지가 이 기능을 모르는 옛 판이거나 측정 DB 를 못 읽은 것일 수 있다. 수집 결과도 낡았을 때만.
 * ⚠ 수집이 실패(ok:false)해도 연결이 끊김이면 'cut' 이다(끊긴 것이 원인). 연결이 정상이면 예전처럼 '실패'(로그인 · API 문제) — 상태 열이 정한다.
 */
import { isStaleSnap, snapAgeMs } from './storageFaultText.js';
import { spanText, failText, reasonShort, intervalText } from './svcStatusText.js';
import { numOrNull } from '../../numOrNull.js';

const t = (v) => String(v ?? '').trim();

/**
 * '못 잼' 중 '엣지 보고 끊김' 으로 볼 수 있는 사유 — 서버 `svcstatus/view.js edgeReasonOf` 가 엣지 대상의 no-data · stale 을 바꾼 코드 중 **엣지 자체가 조용한 것** 하나뿐이다.
 *   edge-missing(엣지는 보고하는데 이 대상만 빠짐) · edge-waiting(첫 보고 전) · edge-old-version(옛 엣지) 은 엣지가 끊긴 것이 아니다 — 이 장비는 연결 판정 없이 수집 시각으로만 본다(5축 점검 #6).
 *   코드가 서버 사유 표에 있는지는 시험이 svcStatusText.REASON_TEXT 로 대조한다.
 */
export const EDGE_QUIET_REASONS = Object.freeze(['edge-silent']);

/**
 * @param {object} row `/tools/storage` 장비 행(`snap` · `link` · `agent` · `enabled`)
 * @param {object} fjo storageFaultText.faultJudgeOpts(응답, now) — 낡음 경계(서버 주기)
 * @returns {{ kind:'cut'|'stalled'|'up'|'none', why:''|'device'|'edge'|'stale', since:number|null, link:object|null, stale:boolean }}
 */
export function linkViewOf(row, fjo) {
  const link = row?.link && typeof row.link === 'object' ? row.link : null;
  const snap = row?.snap || null;
  if (row?.enabled === false || !snap) return { kind: 'none', why: '', since: null, link, stale: false };
  const stale = isStaleSnap(row, fjo);
  const collectedAt = numOrNull(snap.collectedAt);
  const state = t(link?.state);
  if (state === 'down') {
    const since = numOrNull(link.since) ?? numOrNull(link.lastTs);
    // 5축 점검 #5: 끊김이라는 판정 **뒤에** 수집이 성공했으면 수집이 닿는다는 증거다 — 재는 포트와 수집 포트가 다른 경우(엣지 env 포트 · lp)가
    //   영구 '끊김' 이 되지 않게 판정하지 않는다(서비스 상태 화면에는 그대로 보인다). 끊긴 뒤 성공이 없으면(보통의 끊김) 수집이 최근이어도 끊김이다.
    if (snap.ok === true && !stale && since != null && collectedAt != null && collectedAt > since) return { kind: 'none', why: '', since: null, link, stale };
    return { kind: 'cut', why: 'device', since, link, stale };
  }
  if (state === 'ok' || state === 'slow') {
    // 5축 점검 #3: 수집이 실패 중인 장비(인증 실패로 멈춤 등)는 결과가 낡아도 '수집 멈춤' 이 아니다 — 상태 열의 '실패' 가 맞는 안내다(계정을 고치라는).
    if (stale && snap.ok === true) return { kind: 'stalled', why: '', since: collectedAt, link, stale };
    return stale ? { kind: 'none', why: '', since: null, link, stale } : { kind: 'up', why: '', since: null, link, stale };
  }
  if (state === 'unknown' && link.byEdge === true && EDGE_QUIET_REASONS.includes(t(link.reason))) {
    return stale ? { kind: 'cut', why: 'edge', since: collectedAt, link, stale } : { kind: 'none', why: '', since: null, link, stale };
  }
  // 연결 판정 없음(엣지 노드 · 꺼짐 · 제외 · 못 읽음 · 판정 중) — 수집 시각만 본다.
  if (stale && snap.ok === true) return { kind: 'cut', why: 'stale', since: collectedAt, link, stale };
  return { kind: 'none', why: '', since: null, link, stale };
}

/** 사람이 읽는 판정 이유(짧게 — 상태 열 둘째 줄). */
export const WHY_TEXT = Object.freeze({ device: '장비 접속 안 됨', edge: '엣지 보고 끊김', stale: '새 값 없음' });

/** 상태 열 둘째 줄 — 끊김 · 수집 멈춤일 때만(그 밖은 빈 글자 — 부르는 쪽이 예전 줄을 쓴다). */
export function linkSubText(lv, now = Date.now()) {
  if (!lv || (lv.kind !== 'cut' && lv.kind !== 'stalled')) return '';
  const since = numOrNull(lv.since);
  const dur = since != null && now >= since ? `${spanText(now - since)}째` : '';
  if (lv.kind === 'stalled') return `수집 멈춤${dur ? ` ${dur}` : ''} · 포트는 응답`;
  return `끊김${dur ? ` ${dur}` : ''} · ${WHY_TEXT[lv.why] || '연결 없음'}`;
}

/**
 * 배지 설명(title) — 무엇을 근거로 그렇게 판정했는지. rules = 응답 `linkRules`(주기 · 연속 횟수 — 숫자를 박지 않는다).
 */
export function linkTitle(lv, rules = null, row = null, now = Date.now()) {
  if (!lv) return '';
  const L = lv.link || {};
  const every = rules?.intervalMs ? `${intervalText(rules.intervalMs)}마다` : '주기마다';
  const times = numOrNull(rules?.failThreshold);
  const fk = failText(L.failKind);
  const age = row ? snapAgeMs(row.snap, now) : null;
  const ageText = age != null && age >= 0 ? `${spanText(age)} 전` : '모름';
  if (lv.kind === 'cut' && lv.why === 'device') {
    return `연결 끊김 — 포탈 서비스 상태 모니터링이 ${every} 이 장비의 등록된 주소:포트에 TCP 로 접속해 보는데 ${times != null ? `${times}회 ` : ''}연달아 실패했습니다${fk ? `(${fk})` : ''}.`
      + `\n마지막 수집: ${ageText} — 아래 값은 그때 값입니다.${L.by && L.by !== 'central' ? `\n확인하는 곳: 엣지 ${L.by}` : '\n확인하는 곳: 중앙 포탈'}`;
  }
  if (lv.kind === 'cut' && lv.why === 'edge') {
    return `엣지 보고 끊김 — 이 장비를 맡은 엣지${L.by ? ` ${L.by}` : ''}의 생존 확인 보고가 오지 않고(${reasonShort(L.reason) || '못 잼'}), 수집 결과도 새로 오지 않습니다.`
      + `\n마지막 수집: ${ageText} — 아래 값은 그때 값입니다. 장비가 꺼졌는지 엣지가 끊겼는지는 이것만으로 가릴 수 없습니다.`;
  }
  if (lv.kind === 'cut') {
    return `새 값 없음 — 수집 결과가 수집 주기의 몇 배가 지나도록 오지 않습니다(마지막 수집 ${ageText}). 이 장비의 생존 확인 결과는 없습니다`
      + `(포탈 서비스 상태 모니터링에서 측정을 끄거나 · 스토리지를 빼거나 · 제외했거나 · 아직 읽지 못함). 아래 값은 그때 값입니다.`;
  }
  if (lv.kind === 'stalled') {
    return `수집 멈춤 — 장비 포트는 응답하지만(포탈 서비스 상태: ${L.state === 'slow' ? '지연' : '정상'}) 수집 결과가 수집 주기의 몇 배가 지나도록 오지 않습니다(마지막 수집 ${ageText}).`
      + `\n수집을 맡은 ${row?.agent ? `엣지 ${row.agent}` : '중앙'}의 스토리지 수집 · 전송을 확인하세요. 아래 값은 그때 값입니다.`;
  }
  if (lv.kind === 'up') return `연결 정상 — 포탈 서비스 상태 모니터링이 ${every} 확인합니다.`;
  return '';
}

/**
 * 목록 집계(순수) — KPI · 법인 칩 · 안내가 같은 수를 쓴다.
 * @returns {{ cut:number, stalled:number, byEdge:Map<string,string[]>, device:string[], stale:string[], stalledNames:string[] }}
 */
export function linkSummary(rows = [], fjo, nameOf = (r) => t(r?.name) || t(r?.id)) {
  const out = { cut: 0, stalled: 0, byEdge: new Map(), device: [], stale: [], stalledNames: [] };
  for (const r of Array.isArray(rows) ? rows : []) {
    const lv = r?._lv || linkViewOf(r, fjo);
    if (lv.kind === 'stalled') { out.stalled += 1; out.stalledNames.push(nameOf(r)); continue; }
    if (lv.kind !== 'cut') continue;
    out.cut += 1;
    if (lv.why === 'edge') { const a = t(lv.link?.by) || t(r.agent) || '(담당 모름)'; if (!out.byEdge.has(a)) out.byEdge.set(a, []); out.byEdge.get(a).push(nameOf(r)); }
    else if (lv.why === 'device') out.device.push(nameOf(r));
    else out.stale.push(nameOf(r));
  }
  return out;
}

/** 이름 목록을 몇 개만 — '가 · 나 · 다 외 N대'. */
export function namesText(list = [], max = 4) {
  const xs = (Array.isArray(list) ? list : []).filter(Boolean);
  if (xs.length <= max) return xs.join(' · ');
  return `${xs.slice(0, max).join(' · ')} 외 ${xs.length - max}대`;
}
