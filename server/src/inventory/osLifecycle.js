// inventory/osLifecycle.js — 실제 설치 OS 의 지원 상태(실제 OS 2단계 · 사용자 결정 2026-11-27 'EOL 이번에 포함') — 순수 판정 + 기준 표.
//
// 기준 표는 포탈에 함께 실린다(오프라인 설치 — 실행 중 인터넷 조회 없음). 릴리스 때 갱신하고 LIFECYCLE_AS_OF 를 바꾼다.
//   표의 모든 날짜는 제조사 공식 문서에서 확인한 값만 넣는다(출처는 docs/design/real-os/lifecycle-sources.md). 확인하지 못한 항목은 **넣지 않는다** —
//   표에 없는 버전은 '기준 없음'(unknown)이지 '지원 중' 이 아니다.
// 날짜는 'YYYY-MM-DD'(그날까지 지원) — 그날 UTC 23:59:59 를 지나면 끝난 것으로 본다.
//
// 상태(LIFE_STATUS — 화면 web/src/views/tools/realOsProbeText.js LIFE_TEXT 가 같은 키를 쓴다):
//   supported       지원 중
//   notLatestMinor  주 버전은 지원 중이지만 최신 마이너가 아니다(Rocky · Alma 는 최신 마이너만 업데이트 — RHEL 은 EUS 가입 시 예외를 note 로)
//   minorUnknown    최신 마이너 정책인 종류인데 보고에 마이너가 없다(판정 보류)
//   standardEnded   표준 지원이 끝났고 유료 연장(ESM · ESU · LTSS · ELS)이 남았다 — 가입 여부는 포탈이 알 수 없다
//   ended           유료 연장까지 끝났다(또는 연장이 없다)
//   extendedKernel  끝났거나 최신 마이너가 아닌데 연장 지원 커널(TuxCare ELS 등)을 쓴다 — '지원 종료' 로 단정하지 않는다
//   unknown         기준 표에 없다(종류 · 버전 · 주 버전)

export const LIFE_STATUS = Object.freeze(['supported', 'notLatestMinor', 'minorUnknown', 'standardEnded', 'ended', 'extendedKernel', 'unknown']);

/** 기준 표 작성일 — 화면이 '지원 기준 표 YYYY-MM-DD' 로 밝힌다. */
export const LIFECYCLE_AS_OF = '2026-12-01';

/*
 * 기준 표. 종류 키는 inventory/osIdentity.js OS_KINDS.
 *   policy 'latestMinor' — majors[주].end(주 버전 지원 끝) · latestMinor(표 작성일 기준 최신 마이너) · eus{마이너: 끝}(RHEL)
 *   policy 'major'       — majors[주].end · extEnd(유료 연장 끝) · extName
 *   policy 'version'     — versions[버전 행 글자].end · extEnd · extName · endOther(Windows 클라이언트 Home/Pro 판 끝 — Enterprise/Education 이 아닐 때)
 */
export const LIFECYCLE = Object.freeze({});

const DAY_END = 'T23:59:59Z';
function passed(date, now) {
  if (typeof date !== 'string') return false;
  const t = Date.parse(date + DAY_END);
  return Number.isFinite(t) && now > t;
}
const isEntEdition = (ed) => typeof ed === 'string' && /enterprise|education|iot/i.test(ed.slice(0, 64));

/**
 * 판정(osIdentity.identifyOs 결과) → 지원 상태.
 * @param {object} id
 * @param {{ now?: number, fleetMaxMinor?: number, table?: object }} opts  fleetMaxMinor: 함대에서 본 같은 종류 · 주 버전의 가장 높은 마이너 —
 *   기준 표가 만들어진 뒤 새 마이너가 나왔으면 그 VM 이 보고한 마이너가 최신이다(표가 낡아도 '지원 중' 으로 잘못 말하지 않게).
 * @returns {{ status:string, end:string|null, extEnd:string|null, note:string|null, latest:string|null }}
 */
export function lifecycleOf(id, { now = Date.now(), fleetMaxMinor, table = LIFECYCLE } = {}) {
  const out = (status, rec = null, extra = {}) => ({ status, end: rec?.end ?? null, extEnd: rec?.extEnd ?? null, note: null, latest: null, ...extra });
  if (!id || !id.kind) return out('unknown');
  const t = table[id.kind];
  if (!t) return out('unknown');
  let rec = null;
  if (t.policy === 'version') {
    rec = id.version != null && t.versions && Object.hasOwn(t.versions, id.version) ? t.versions[id.version] : null;
    if (rec && rec.endOther && !isEntEdition(id.edition)) rec = { ...rec, end: rec.endOther, extEnd: rec.extEndOther ?? null };
  } else {
    rec = id.major != null && t.majors && Object.hasOwn(t.majors, String(id.major)) ? t.majors[String(id.major)] : null;
  }
  if (!rec || !rec.end) return out('unknown');
  const els = id.elsKernel === true;
  const extName = rec.extName || t.extName || null;
  // 1) 표준 지원이 끝났다 — 유료 연장이 남았으면 standardEnded, 아니면 ended. 연장 지원 커널이면 extendedKernel.
  if (passed(rec.end, now)) {
    if (els) return out('extendedKernel', rec, { note: '연장 지원 커널(제3자 유료 지원)로 보안 업데이트를 받는 것으로 보입니다' });
    if (rec.extEnd && !passed(rec.extEnd, now)) return out('standardEnded', rec, { note: extName ? `${extName} 가입 시 ${rec.extEnd} 까지` : null });
    return out('ended', rec);
  }
  // 2) 주 버전 · 버전은 지원 중 — 최신 마이너 정책이면 마이너를 본다.
  if (t.policy === 'latestMinor') {
    const tableLatest = Number.isSafeInteger(rec.latestMinor) ? rec.latestMinor : null;
    const fleet = Number.isSafeInteger(fleetMaxMinor) ? fleetMaxMinor : null;
    const latest = tableLatest == null ? fleet : fleet == null ? tableLatest : Math.max(tableLatest, fleet);
    const latestText = latest != null ? `${id.major}.${latest}` : null;
    if (id.minor == null) return out('minorUnknown', rec, { latest: latestText });
    if (latest == null) return out('supported', rec);
    if (id.minor >= latest) return out('supported', rec, { latest: latestText });
    if (els) return out('extendedKernel', rec, { latest: latestText, note: '연장 지원 커널(제3자 유료 지원)로 보안 업데이트를 받는 것으로 보입니다' });
    const eusEnd = rec.eus && Object.hasOwn(rec.eus, String(id.minor)) ? rec.eus[String(id.minor)] : null;
    const note = eusEnd && !passed(eusEnd, now) ? `EUS 가입 시 ${eusEnd} 까지` : (t.minorNote || null);
    return out('notLatestMinor', rec, { latest: latestText, note });
  }
  return out('supported', rec, { note: rec.note || null });
}
