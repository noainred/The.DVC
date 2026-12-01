// inventory/osLifecycle.js — 실제 설치 OS 의 지원 상태(실제 OS 2단계 · 사용자 결정 2026-11-27 'EOL 이번에 포함') — 순수 판정 + 기준 표.
//
// 기준 표는 포탈에 함께 실린다(오프라인 설치 — 실행 중 인터넷 조회 없음). 릴리스 때 갱신하고 LIFECYCLE_AS_OF 를 바꾼다.
//   날짜마다 확인 등급(grade)을 단다 — 'official': 제조사 공식 문서(또는 그 게시 원본)에서 직접 확인 · 'indirect': 원문을 열지 못해 제조사 소유 데이터 ·
//   제조사 공식 패키지 · 집계 사이트(원문 링크 포함) 두 곳 이상이 맞는 값으로 넣었다. 화면이 'indirect' 를 밝힌다. 출처는 docs/design/real-os/lifecycle-sources.md.
//   **확인하지 못한 값은 넣지 않는다** — 표에 없는 버전은 '기준 없음'(unknown)이지 '지원 중' 이 아니다. 끝나는 날을 못 찾은 유료 연장은 end:null(있다는 것만).
// 날짜는 'YYYY-MM-DD'(그날까지 지원) — 그날 UTC 23:59:59 를 지나면 끝난 것으로 본다. 제조사가 월만 밝힌 값(Ubuntu · Oracle)은 그달 마지막 날로 적는다(출처 문서에 밝힘).
//
// 상태(LIFE_STATUS — 화면 web/src/views/tools/realOsProbeText.js LIFE_TEXT 가 같은 키를 쓴다):
//   supported       지원 중
//   notLatestMinor  주 버전은 지원 중이지만 최신 마이너가 아니다(Rocky · Alma 는 최신 마이너만 업데이트 — 공식 문구는 출처 문서)
//   minorUnknown    최신 마이너 정책인 종류인데 보고에 마이너가 없다(판정 보류)
//   standardEnded   표준 지원이 끝났고 유료 연장(ESM · ESU · LTSS · ELS · Extended Support)이 남았다 — 가입 여부는 포탈이 알 수 없다
//   ended           유료 연장까지 끝났다(또는 연장이 없다)
//   extendedKernel  끝났거나 최신 마이너가 아닌데 연장 지원 커널(TuxCare ELS 등)을 쓴다 — '지원 종료' 로 단정하지 않는다
//   unknown         기준 표에 없다(종류 · 버전 · 주 버전)

export const LIFE_STATUS = Object.freeze(['supported', 'notLatestMinor', 'minorUnknown', 'standardEnded', 'ended', 'extendedKernel', 'unknown']);

/** 기준 표 작성일 — 화면이 '지원 기준 표 YYYY-MM-DD' 로 밝힌다. */
export const LIFECYCLE_AS_OF = '2026-12-01';

const O = 'official';
const I = 'indirect';
const ext = (name, end) => ({ name, end });

/*
 * 기준 표. 종류 키는 inventory/osIdentity.js OS_KINDS.
 *   policy 'latestMinor' — majors[주]: end(주 버전 지원 끝) · latestMinor(표 작성일 기준 최신 마이너) · eus{마이너: 끝}(RHEL) · ext[](유료 연장 단계)
 *   policy 'major'       — majors[주]: end · ext[] · softEnd/softNote(끝 전에 지원 방식이 바뀌는 날 — Debian 정규 보안 → LTS)
 *   policy 'version'     — versions[버전 행 글자]: end · ext[] · endOther · extOther(Windows 클라이언트 — Enterprise/Education/IoT 가 아닌 에디션) · endIot
 *   state 'ended' | 'active' — 날짜 없이 공식 상태만 확인된 것(Photon). grade 는 그 행의 확인 등급.
 */
export const LIFECYCLE = Object.freeze({
  rocky: {
    policy: 'latestMinor', minorNote: '최신 마이너로 올려야 업데이트를 받습니다',
    majors: { 8: { end: '2029-05-31', latestMinor: 10, grade: O }, 9: { end: '2032-05-31', latestMinor: 9, grade: O }, 10: { end: '2035-05-31', latestMinor: 3, grade: O } },
  },
  alma: {
    policy: 'latestMinor', minorNote: '최신 마이너로 올려야 업데이트를 받습니다',
    majors: { 8: { end: '2029-05-31', latestMinor: 10, grade: O }, 9: { end: '2032-05-31', latestMinor: 9, grade: O }, 10: { end: '2035-05-31', latestMinor: 3, grade: O } },
  },
  rhel: {
    policy: 'latestMinor', minorNote: 'EUS(유료) 가입 여부에 따라 지원될 수 있습니다 — 그 기한은 기준 표에 없습니다',
    majors: {
      7: { end: '2024-06-30', ext: [ext('ELS(유료)', '2029-05-31')], grade: I },
      8: { end: '2029-05-31', latestMinor: 10, ext: [ext('ELS(유료)', null)], eus: { 4: '2023-05-31', 6: '2024-05-31', 8: '2025-05-31' }, grade: I },
      9: { end: '2032-05-31', latestMinor: 9, ext: [ext('ELS(유료)', null)], eus: { 0: '2024-05-31', 2: '2025-05-31', 4: '2026-04-30' }, grade: I },
      10: { end: '2035-05-31', latestMinor: 3, ext: [ext('ELS(유료)', null)], grade: I },
    },
  },
  oracle: {
    policy: 'major',
    majors: {
      7: { end: '2024-12-31', ext: [ext('Extended Support(유료)', '2029-07-31')], grade: O },
      8: { end: '2029-07-31', ext: [ext('Extended Support(유료)', '2032-07-31')], grade: O },
      9: { end: '2032-06-30', ext: [ext('Extended Support(유료)', '2035-06-30')], grade: O },
    },
  },
  centos: { policy: 'major', majors: { 7: { end: '2024-06-30', grade: O }, 8: { end: '2021-12-31', grade: O } } },
  'centos-stream': { policy: 'major', majors: { 8: { end: '2024-05-31', grade: O }, 9: { end: '2027-05-31', grade: O }, 10: { end: '2030-05-31', grade: O } } },
  ubuntu: {
    policy: 'version',
    versions: {
      '16.04 LTS': { end: '2021-04-30', ext: [ext('ESM(Ubuntu Pro)', '2026-05-31'), ext('Legacy 애드온(유료)', '2031-05-31')], grade: O },
      '18.04 LTS': { end: '2023-05-31', ext: [ext('ESM(Ubuntu Pro)', '2028-05-31'), ext('Legacy 애드온(유료)', '2033-05-31')], grade: O },
      '20.04 LTS': { end: '2025-05-31', ext: [ext('ESM(Ubuntu Pro)', '2030-05-31'), ext('Legacy 애드온(유료)', '2035-05-31')], grade: O },
      '22.04 LTS': { end: '2027-05-31', ext: [ext('ESM(Ubuntu Pro)', '2032-05-31'), ext('Legacy 애드온(유료)', '2037-05-31')], grade: O },
      '24.04 LTS': { end: '2029-05-31', ext: [ext('ESM(Ubuntu Pro)', '2034-05-31'), ext('Legacy 애드온(유료)', '2039-05-31')], grade: O },
      '26.04 LTS': { end: '2031-05-31', ext: [ext('ESM(Ubuntu Pro)', '2036-05-31'), ext('Legacy 애드온(유료)', '2041-05-31')], grade: O },
      '26.10': { end: '2027-07-31', grade: O },
    },
  },
  debian: {
    policy: 'major',
    majors: {
      10: { end: '2024-06-30', softEnd: '2022-09-10', softNote: 'Debian LTS 기간(일부 아키텍처 · 패키지)', grade: I },
      11: { end: '2026-08-31', softEnd: '2024-08-14', softNote: 'Debian LTS 기간(일부 아키텍처 · 패키지)', grade: I },
      12: { end: '2028-06-30', softEnd: '2026-07-11', softNote: 'Debian LTS 기간(일부 아키텍처 · 패키지)', grade: I },
      13: { end: '2030-06-30', softEnd: '2028-08-09', softNote: 'Debian LTS 기간(일부 아키텍처 · 패키지)', grade: I },
    },
  },
  sles: {
    policy: 'version',
    versions: {
      '12 SP5': { end: '2024-10-31', ext: [ext('LTSS(유료)', '2027-10-31')], grade: I },
      '15 SP3': { end: '2022-12-31', ext: [ext('LTSS(유료)', '2025-12-31')], grade: I },
      '15 SP4': { end: '2023-12-31', ext: [ext('LTSS(유료)', '2026-12-31')], grade: I },
      '15 SP5': { end: '2024-12-31', ext: [ext('LTSS(유료)', '2027-12-31')], grade: I },
      '15 SP6': { end: '2025-12-31', ext: [ext('LTSS(유료)', '2028-12-31')], grade: I },
      '15 SP7': { end: '2031-07-31', ext: [ext('LTSS(유료)', '2034-07-31')], grade: I },
    },
  },
  photon: {
    policy: 'version',
    versions: { '3.0': { state: 'ended', grade: O }, '4.0': { state: 'active', grade: O }, '5.0': { state: 'active', grade: O } },
  },
  'windows-server': {
    policy: 'version',
    versions: {
      2012: { end: '2023-10-10', ext: [ext('ESU(유료)', '2026-10-13')], grade: O },
      '2012 R2': { end: '2023-10-10', ext: [ext('ESU(유료)', '2026-10-13')], grade: O },
      2016: { end: '2027-01-12', ext: [ext('ESU(유료)', '2030-01-12')], grade: I },
      2019: { end: '2029-01-09', grade: I },
      2022: { end: '2031-10-14', grade: I },
      2025: { end: '2034-11-14', grade: I },
    },
  },
  'windows-10': {
    policy: 'version',
    versions: {
      1507: { end: '2017-05-09', grade: I },
      1511: { end: '2017-10-10', grade: I },
      1607: { end: '2019-04-09', endOther: '2018-04-10', grade: I },
      1703: { end: '2019-10-08', endOther: '2018-10-09', grade: I },
      1709: { end: '2020-10-13', endOther: '2019-04-09', grade: I },
      1803: { end: '2021-05-11', endOther: '2019-11-12', grade: I },
      1809: { end: '2021-05-11', endOther: '2020-11-10', grade: I },
      1903: { end: '2020-12-08', grade: I },
      1909: { end: '2022-05-10', endOther: '2021-05-11', grade: I },
      2004: { end: '2021-12-14', grade: I },
      '20H2': { end: '2023-05-09', endOther: '2022-05-10', grade: I },
      '21H1': { end: '2022-12-13', grade: I },
      '21H2': { end: '2024-06-11', endOther: '2023-06-13', grade: I },
      '22H2': { end: '2025-10-14', ext: [ext('ESU(유료)', '2028-10-10')], grade: I },
      'LTSB 2015': { end: '2025-10-14', grade: I },
      'LTSB 2016': { end: '2026-10-13', ext: [ext('ESU(유료)', '2029-10-13')], grade: I },
      'LTSC 2019': { end: '2029-01-09', grade: I },
      'LTSC 2021': { end: '2027-01-12', ext: [ext('ESU(유료)', '2030-01-12')], endIot: '2032-01-13', grade: I },
    },
  },
  'windows-11': {
    policy: 'version',
    versions: {
      '21H2': { end: '2024-10-08', endOther: '2023-10-10', grade: I },
      '22H2': { end: '2025-10-14', endOther: '2024-10-08', grade: I },
      '23H2': { end: '2026-11-10', endOther: '2025-11-11', grade: I },
      '24H2': { end: '2027-10-12', endOther: '2026-10-13', grade: I },
      '25H2': { end: '2028-10-10', endOther: '2027-10-12', grade: I },
      '26H1': { end: '2029-03-13', endOther: '2028-03-14', grade: I },
      '26H2': { end: '2029-10-09', endOther: '2028-10-10', grade: I },
      'LTSC 2024': { end: '2029-10-09', endIot: '2034-10-10', grade: I },
    },
  },
});

const DAY_END = 'T23:59:59Z';
function passed(date, now) {
  if (typeof date !== 'string') return false;
  const t = Date.parse(date + DAY_END);
  return Number.isFinite(t) && now > t;
}
const edLow = (ed) => (typeof ed === 'string' ? ed.slice(0, 64).toLowerCase() : '');
const ELS_NOTE = '연장 지원 커널(제3자 유료 지원)로 보안 업데이트를 받는 것으로 보입니다';

/** 에디션에 따라 끝을 고른다(Windows 클라이언트) — IoT 는 endIot, Enterprise · Education · IoT 가 아니면 endOther. */
function pickRec(rec, edition) {
  const ed = edLow(edition);
  if (rec.endIot && ed.includes('iot')) return { ...rec, end: rec.endIot, ext: rec.extIot ?? null };
  if (rec.endOther && !/enterprise|education|iot/.test(ed)) return { ...rec, end: rec.endOther, ext: rec.extOther ?? null };
  return rec;
}

/**
 * 판정(osIdentity.identifyOs 결과) → 지원 상태.
 * @param {object} id
 * @param {{ now?: number, fleetMaxMinor?: number, table?: object }} opts  fleetMaxMinor: 함대에서 본 같은 종류 · 주 버전의 가장 높은 마이너 —
 *   기준 표가 만들어진 뒤 새 마이너가 나왔으면 그 VM 이 보고한 마이너가 최신이다(표가 낡아도 옛 마이너를 '지원 중' 으로 말하지 않게).
 * @returns {{ status:string, end:string|null, extEnd:string|null, note:string|null, latest:string|null, grade:string|null }}
 */
export function lifecycleOf(id, { now = Date.now(), fleetMaxMinor, table = LIFECYCLE } = {}) {
  const out = (status, rec = null, extra = {}) => {
    const steps = Array.isArray(rec?.ext) ? rec.ext : [];
    const last = steps.length ? steps[steps.length - 1].end : null;
    return { status, end: rec?.end ?? null, extEnd: last ?? null, note: null, latest: null, grade: rec?.grade ?? null, ...extra };
  };
  if (!id || !id.kind) return out('unknown');
  const t = table[id.kind];
  if (!t) return out('unknown');
  let rec = null;
  if (t.policy === 'version') {
    rec = id.version != null && t.versions && Object.hasOwn(t.versions, id.version) ? pickRec(t.versions[id.version], id.edition) : null;
  } else {
    rec = id.major != null && t.majors && Object.hasOwn(t.majors, String(id.major)) ? t.majors[String(id.major)] : null;
  }
  if (!rec) return out('unknown');
  const els = id.elsKernel === true;
  // 날짜 없이 공식 상태만 확인된 행(Photon) — 끝나는 날을 지어내지 않는다.
  if (rec.state === 'ended') return els ? out('extendedKernel', rec, { note: ELS_NOTE }) : out('ended', rec, { note: '공식 상태 EOL — 끝난 날은 기준 표에 없습니다' });
  if (rec.state === 'active') return out('supported', rec, { note: '공식 상태 지원 중 — 끝나는 날은 기준 표에 없습니다' });
  if (!rec.end) return out('unknown');
  // 1) 표준 지원이 끝났다 — 끝나지 않은 유료 연장 단계가 있으면 standardEnded, 아니면 ended. 연장 지원 커널이면 extendedKernel.
  if (passed(rec.end, now)) {
    if (els) return out('extendedKernel', rec, { note: ELS_NOTE });
    const steps = Array.isArray(rec.ext) ? rec.ext : [];
    const open = steps.find((s) => s.end == null || !passed(s.end, now));
    if (open) return out('standardEnded', rec, { note: open.end ? `${open.name} 가입 시 ${open.end} 까지` : `${open.name} — 끝나는 날은 기준 표에 없습니다` });
    return out('ended', rec);
  }
  // 2) 주 버전 · 버전은 지원 중 — 최신 마이너 정책이면 마이너를 본다.
  if (t.policy === 'latestMinor') {
    const tableLatest = Number.isSafeInteger(rec.latestMinor) ? rec.latestMinor : null;
    const fleet = Number.isSafeInteger(fleetMaxMinor) ? fleetMaxMinor : null;
    const latest = tableLatest == null ? fleet : fleet == null ? tableLatest : Math.max(tableLatest, fleet);
    const latestText = latest != null ? `${id.major}.${latest}` : null;
    if (id.minor == null) return out('minorUnknown', rec, { latest: latestText });
    if (latest == null || id.minor >= latest) return out('supported', rec, { latest: latestText });
    if (els) return out('extendedKernel', rec, { latest: latestText, note: ELS_NOTE });
    const eusEnd = rec.eus && Object.hasOwn(rec.eus, String(id.minor)) ? rec.eus[String(id.minor)] : null;
    const note = eusEnd && !passed(eusEnd, now) ? `EUS 가입 시 ${eusEnd} 까지` : (t.minorNote || null);
    return out('notLatestMinor', rec, { latest: latestText, note });
  }
  const soft = rec.softEnd && passed(rec.softEnd, now) ? rec.softNote || null : null;
  return out('supported', rec, { note: soft });
}
