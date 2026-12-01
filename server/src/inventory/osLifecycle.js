// inventory/osLifecycle.js — 실제 설치 OS 의 지원 상태(실제 OS 2단계 · 사용자 결정 2026-11-27 'EOL 이번에 포함') — 순수 판정 + 기준 표.
//
// 기준 표는 포탈에 함께 실린다(오프라인 설치 — 실행 중 인터넷 조회 없음). 릴리스 때 갱신하고 LIFECYCLE_AS_OF 를 바꾼다.
//   행마다 확인 등급(grade)을 단다 — 'official': 제조사 공식 문서(또는 그 게시 원본)에서 직접 확인 · 'indirect': 원문을 열지 못해 제조사 소유 데이터 ·
//   제조사 공식 패키지 · 집계 사이트(행마다 제조사 원문 링크가 있는 endoflife.date)에서 가져왔다(출처 수는 값마다 출처 문서에). 화면이 'indirect' 를 밝힌다.
//   출처는 docs/design/real-os/lifecycle-sources.md — **표의 모든 값이 그 문서에 있어야 한다**(5축 점검 B-3).
//   출처끼리 어긋나는 값은 넣지 않는다 — 표에 없는 버전은 '기준 없음'(unknown)이지 '지원 중' 이 아니다. 끝나는 날을 못 찾은 유료 연장은 end:null(있다는 것만).
//   끝난 지 오래돼 날짜와 무관하게 상태가 확실한 것(옛 Windows · CentOS 6 등)과 날짜 없이 상태만 확인된 것(Photon — 공식 · Server 2025 — 출처끼리 날짜가 어긋남)은
//   state 로만 싣는다(행에 note 가 있으면 그 문구).
// 날짜는 'YYYY-MM-DD'(그날까지 지원) — 그날 UTC 23:59:59 를 지나면 끝난 것으로 본다. 제조사가 월만 밝힌 값(Ubuntu · Oracle)은 그달 마지막 날로 적는다(출처 문서에 밝힘).
//
// 상태(LIFE_STATUS — 화면 web/src/views/tools/realOsProbeText.js LIFE_TEXT 가 같은 키를 쓴다):
//   supported       지원 중
//   notLatestMinor  주 버전은 지원 중이지만 최신 마이너가 아니다(Rocky · Alma 는 최신 마이너만 업데이트 — 공식 문구는 출처 문서)
//   minorUnknown    최신 마이너 정책인 종류인데 보고에 마이너가 없다(판정 보류)
//   editionUnknown  Windows 클라이언트인데 에디션을 몰라 Enterprise · 그 밖 기한 중 무엇인지 가를 수 없다(판정 보류 — 짧은 기한으로 단정하지 않는다 · 5축 점검 B-2)
//   prerelease      시험판(베타 · RC · 미리 보기)으로 보고된 VM — 지원 대상이 아니라 판정하지 않는다(판정 보류 · '기준 없음' 과 따로 · 시험 축 2회차 O-2)
//   standardEnded   표준 지원이 끝났고 유료 연장(ESM · ESU · LTSS · ELS · Extended Support)이 남았다 — 가입 여부는 포탈이 알 수 없다
//   ended           유료 연장까지 끝났다(또는 연장이 없다)
//   extendedKernel  끝났거나 최신 마이너가 아닌데 연장 지원 커널(TuxCare ELS 등)을 쓴다 — '지원 종료' 로 단정하지 않는다
//   unknown         기준 표에 없다(종류 · 버전 · 주 버전)

export const LIFE_STATUS = Object.freeze(['supported', 'notLatestMinor', 'minorUnknown', 'editionUnknown', 'prerelease', 'standardEnded', 'ended', 'extendedKernel', 'unknown']);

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
 *   state 'ended' | 'active' — 날짜 없이 상태만 싣는 행(Photon — 공식 · 끝난 지 오래된 옛 Windows · SAC · CentOS 6 · Debian 8/9 · Server 2025 — 간접). grade 는 그 행의 확인 등급.
 */
export const LIFECYCLE = Object.freeze({
  rocky: {
    policy: 'latestMinor', minorNote: '최신 마이너로 올려야 업데이트를 받습니다',
    majors: { 8: { end: '2029-05-31', activeEnd: '2024-05-31', latestMinor: 10, grade: O }, 9: { end: '2032-05-31', activeEnd: '2027-05-31', latestMinor: 9, grade: O }, 10: { end: '2035-05-31', activeEnd: '2030-05-31', latestMinor: 3, grade: O } },
  },
  alma: {
    policy: 'latestMinor', minorNote: '최신 마이너로 올려야 업데이트를 받습니다',
    majors: { 8: { end: '2029-05-31', activeEnd: '2024-05-31', latestMinor: 10, grade: O }, 9: { end: '2032-05-31', activeEnd: '2027-05-31', latestMinor: 9, grade: O }, 10: { end: '2035-05-31', activeEnd: '2030-05-31', latestMinor: 3, grade: O } },
  },
  rhel: {
    policy: 'latestMinor', minorNote: '최신 마이너로 올려야 업데이트를 받습니다 — 이 마이너의 EUS(유료) 기한은 기준 표에 없습니다',
    majors: {
      7: { end: '2024-06-30', ext: [ext('ELS(유료)', '2029-05-31')], grade: I },
      8: { end: '2029-05-31', activeEnd: '2024-05-31', latestMinor: 10, ext: [ext('ELS(유료)', null)], eus: { 4: '2023-05-31', 6: '2024-05-31', 8: '2025-05-31' }, grade: I },
      9: { end: '2032-05-31', activeEnd: '2027-05-31', latestMinor: 9, ext: [ext('ELS(유료)', null)], eus: { 0: '2024-05-31', 2: '2025-05-31', 4: '2026-04-30' }, grade: I },
      10: { end: '2035-05-31', activeEnd: '2030-05-31', latestMinor: 3, ext: [ext('ELS(유료)', null)], grade: I },
    },
  },
  oracle: {
    policy: 'major', supportNote: '업데이트(마이너) 수준은 판정하지 않습니다 — 주 버전 지원 기간만 봅니다',
    majors: {
      7: { end: '2024-12-31', ext: [ext('Extended Support(유료)', '2029-07-31')], grade: O },
      8: { end: '2029-07-31', ext: [ext('Extended Support(유료)', '2032-07-31')], grade: O },
      9: { end: '2032-06-30', ext: [ext('Extended Support(유료)', '2035-06-30')], grade: O },
    },
  },
  centos: { policy: 'major', majors: { 6: { state: 'ended', grade: I }, 7: { end: '2024-06-30', grade: O }, 8: { end: '2021-12-31', grade: O } } },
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
      8: { state: 'ended', grade: I },
      9: { state: 'ended', grade: I },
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
      2003: { state: 'ended', grade: I },
      '2003 R2': { state: 'ended', grade: I },
      2008: { state: 'ended', grade: I },
      '2008 R2': { state: 'ended', grade: I },
      2012: { end: '2023-10-10', ext: [ext('ESU(유료)', '2026-10-13')], grade: O },
      '2012 R2': { end: '2023-10-10', ext: [ext('ESU(유료)', '2026-10-13')], grade: O },
      2016: { end: '2027-01-12', ext: [ext('ESU(유료)', '2030-01-12')], grade: I },
      2019: { end: '2029-01-09', grade: I },
      2022: { end: '2031-10-14', grade: I },
      2025: { state: 'active', grade: I, note: '지원 중 — 출처끼리 종료일이 어긋나 날짜는 기준 표에 없습니다' },   // 2034-10 · 2034-11-14 — 날짜를 넣지 않는다
      'SAC 1709': { state: 'ended', grade: I },
      'SAC 1803': { state: 'ended', grade: I },
      'SAC 1809': { state: 'ended', grade: I },
      'SAC 1903': { state: 'ended', grade: I },
      'SAC 1909': { state: 'ended', grade: I },
      'SAC 2004': { state: 'ended', grade: I },
      'SAC 20H2': { state: 'ended', grade: I },
      'AC 23H2': { end: '2026-05-12', grade: I },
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
  'windows-legacy': {
    policy: 'version',
    versions: { XP: { state: 'ended', grade: I }, Vista: { state: 'ended', grade: I }, 7: { state: 'ended', grade: I }, 8: { state: 'ended', grade: I }, '8.1': { state: 'ended', grade: I } },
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

const DAY_MS = 86_400_000;
/** 날짜(그날까지 지원)가 지났는가 — 다음 날 UTC 0시부터 지난 것(하루 마지막 1초 경계 — 5축 점검 B-11). */
function passed(date, now) {
  if (typeof date !== 'string') return false;
  const t = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(t) && now >= t + DAY_MS;
}
const asciiLower = (s) => (typeof s === 'string' ? s.slice(0, 64).replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32)) : '');
const ELS_NOTE = '연장 지원 커널(제3자 유료 지원)로 보안 업데이트를 받는 것으로 보입니다';

// 짧은 기한(그 밖 에디션) 쪽으로 볼 에디션 낱말 — 낱말 단위로 맞춘다('s' 가 다른 낱말의 첫 글자에 걸리지 않게).
const OTHER_EDITION_WORDS = Object.freeze(['pro', 'home', 'core', 'workstation', 'workstations', 'team', 's', 'se', 'n']);
const OTHER_EDITION_PHRASES = Object.freeze(['single language', 'pro education']);

/**
 * Windows 클라이언트 에디션 → 기한 갈래. 'iot' · 'ent'(Enterprise · Education — 'Pro Education' 은 아니다 · 5축 점검 B-5) · 'other'(그 밖 에디션) ·
 * null(에디션을 못 읽음 — 짧은 기한으로 단정하지 않는다).
 */
export function editionClass(edition) {
  const e = asciiLower(edition).trim();
  if (!e) return null;
  if (e.includes('iot')) return 'iot';
  if (e.includes('enterprise')) return 'ent';
  if (e.includes('education') && !e.includes('pro education')) return 'ent';
  // 짧은 기한 쪽은 아는 에디션 단어가 있을 때만 — 모르는 글자를 짧은 기한으로 단정하지 않는다(5축 점검 B2-N10).
  const words = e.split(/\s+/);
  if (OTHER_EDITION_PHRASES.some((p) => e.includes(p)) || words.some((w) => OTHER_EDITION_WORDS.includes(w))) return 'other';
  return null;
}
/** 에디션 갈래에 맞는 표 행(Windows 클라이언트). */
function recFor(rec, cls) {
  if (cls === 'iot' && rec.endIot) return { ...rec, end: rec.endIot, ext: rec.extIot ?? null };
  if (cls === 'other' && rec.endOther) return { ...rec, end: rec.endOther, ext: rec.extOther ?? null };
  return rec;
}

/**
 * 표에 실린 최신 마이너(종류 · 주 버전) — 함대 값을 받아들일 상한을 정할 때(osProbe.js buildClassify). 없으면 null.
 * 활성 지원(새 마이너 출시)이 끝난 주 버전은 표의 최신 마이너가 마지막이다 — closed:true(함대가 더 높은 마이너를 말해도 받지 않는다 · 반증 2회차 N2).
 */
export function tableLatestMinor(kind, major, table = LIFECYCLE, now = Date.now()) {
  const t = Object.hasOwn(table, kind) ? table[kind] : null;
  if (!t || t.policy !== 'latestMinor' || major == null || !t.majors || !Object.hasOwn(t.majors, String(major))) return null;
  const r = t.majors[String(major)];
  // closed 는 **표를 만든 날** 이미 활성 지원이 끝났을 때만 — 그래야 표의 최신 마이너가 마지막 마이너다(반증 3회차 R3 — 표를 갱신하지 않은 설치본이
  //   activeEnd 가 지나면 그 사이 나온 마지막 마이너를 모르는 채로 '마지막' 이라 단정했다). now 는 받지만 판정에 쓰지 않는다(표의 지식 시점이 기준).
  void now;
  return Number.isSafeInteger(r.latestMinor) ? { latest: r.latestMinor, closed: !!(r.activeEnd && passed(r.activeEnd, Date.parse(`${LIFECYCLE_AS_OF}T23:59:59Z`) + 1000)) } : null;
}

/** 표 행 하나로 판정(에디션 갈래는 부른 쪽이 고른다). */
function judgeRec(rec, id, t, now, fleetMaxMinor) {
  const steps = Array.isArray(rec?.ext) ? rec.ext : [];
  const out = (status, extra = {}) => ({
    status, end: rec?.end ?? null, extEnd: steps.length ? steps[steps.length - 1].end ?? null : null,
    ext: steps.map((x) => ({ name: x.name, end: x.end ?? null })), note: null, latest: null, latestFrom: null, grade: rec?.grade ?? null, ...extra,
  });
  const els = id.elsKernel === true;
  // 날짜 없이 상태만 확인된 행(Photon · 끝난 지 오래된 옛 OS) — 끝나는 날을 지어내지 않는다.
  if (rec.state === 'ended') return els ? out('extendedKernel', { note: ELS_NOTE }) : out('ended', { note: '지원 종료 — 끝난 날은 기준 표에 없습니다' });
  if (rec.state === 'active') return out('supported', { note: rec.note || '공식 상태 지원 중 — 끝나는 날은 기준 표에 없습니다' });
  if (!rec.end) return out('unknown');
  // 1) 표준 지원이 끝났다 — 끝나지 않은 유료 연장 단계가 있으면 standardEnded, 아니면 ended. 연장 지원 커널이면 extendedKernel.
  if (passed(rec.end, now)) {
    if (els) return out('extendedKernel', { note: ELS_NOTE });
    const open = steps.find((x) => x.end == null || !passed(x.end, now));
    if (open) return out('standardEnded', { note: open.end ? `${open.name} 가입 시 ${open.end} 까지` : `${open.name} — 끝나는 날은 기준 표에 없습니다` });
    return out('ended');
  }
  // 2) 주 버전 · 버전은 지원 중 — 최신 마이너 정책이면 마이너를 본다.
  if (t.policy === 'latestMinor') {
    const tableLatest = Number.isSafeInteger(rec.latestMinor) ? rec.latestMinor : null;
    const fleet = Number.isSafeInteger(fleetMaxMinor) ? fleetMaxMinor : null;
    const fromFleet = fleet != null && (tableLatest == null || fleet > tableLatest);
    const latest = fromFleet ? fleet : tableLatest;
    const latestText = latest != null ? `${id.major}.${latest}` : null;
    const lf = latest == null ? null : fromFleet ? 'fleet' : 'table';
    if (id.minor == null) return out('minorUnknown', { latest: latestText, latestFrom: lf });
    if (latest == null || id.minor >= latest) return out('supported', { latest: latestText, latestFrom: lf });
    if (els) return out('extendedKernel', { latest: latestText, latestFrom: lf, note: ELS_NOTE });
    // RHEL EUS — 표에 그 마이너의 EUS 끝이 있으면 지났는지에 따라 말한다(끝난 EUS 를 '지원될 수 있다' 로 쓰지 않는다 · 5축 점검 B-1).
    const eusEnd = rec.eus && Object.hasOwn(rec.eus, String(id.minor)) ? rec.eus[String(id.minor)] : null;
    let note = t.minorNote || null;
    if (eusEnd) note = passed(eusEnd, now) ? `최신 마이너로 올려야 업데이트를 받습니다 — 이 마이너의 EUS 도 ${eusEnd} 에 끝났습니다` : `EUS(유료) 가입 시 ${eusEnd} 까지`;
    return out('notLatestMinor', { latest: latestText, latestFrom: lf, note });
  }
  const soft = rec.softEnd && passed(rec.softEnd, now) ? rec.softNote || null : null;
  return out('supported', { note: soft || t.supportNote || null });
}

/**
 * 버전 행의 **기준 표 사실** — 표준 끝 · 유료 연장 단계 · 에디션별 끝 · 확인 등급 · 상태만 있는 행 · 최신 마이너(표 · 함대). 상태를 판정하지 않는다.
 * 행에 상태가 다른 VM 이 섞이므로 '행 대표 판정' 하나로 행을 설명하지 않는다(반증 1~7회차 — 대표를 고치는 방식마다 설명이 배지와 어긋나는 새 경우가 나왔다).
 * 같은 종류 · 버전 행이면 VM 과 무관하게 같은 값이다(최신 마이너는 같은 주 버전 — fleetMaxMinor 도 같다).
 */
export function lifecycleFacts(id, { fleetMaxMinor, table = LIFECYCLE } = {}) {
  const none = { end: null, ext: [], extEnd: null, editionEnds: null, grade: null, state: null, latest: null, latestFrom: null };
  if (!id || !id.kind) return none;
  const t = Object.hasOwn(table, id.kind) ? table[id.kind] : null;
  if (!t) return none;
  const rec = t.policy === 'version'
    ? (id.version != null && t.versions && Object.hasOwn(t.versions, id.version) ? t.versions[id.version] : null)
    : (id.major != null && t.majors && Object.hasOwn(t.majors, String(id.major)) ? t.majors[String(id.major)] : null);
  if (!rec) return none;
  const steps = Array.isArray(rec.ext) ? rec.ext.map((x) => ({ name: x.name, end: x.end ?? null })) : [];
  let latest = null;
  let latestFrom = null;
  if (t.policy === 'latestMinor' && id.major != null) {
    const tl = Number.isSafeInteger(rec.latestMinor) ? rec.latestMinor : null;
    const fl = Number.isSafeInteger(fleetMaxMinor) ? fleetMaxMinor : null;
    const fromFleet = fl != null && (tl == null || fl > tl);
    const v = fromFleet ? fl : tl;
    if (v != null) { latest = `${id.major}.${v}`; latestFrom = fromFleet ? 'fleet' : 'table'; }
  }
  return {
    end: rec.end ?? null, ext: steps, extEnd: steps.length ? steps[steps.length - 1].end : null,
    editionEnds: rec.endOther || rec.endIot ? { ent: rec.end ?? null, other: rec.endOther ?? null, iot: rec.endIot ?? null } : null,
    grade: rec.grade ?? null, state: rec.state ?? null, latest, latestFrom,
  };
}

/**
 * 판정 기억의 열쇠 — lifecycleOf 가 읽는 입력 **전부**(fleetMaxMinor 는 종류 · 주 버전에서 정해지므로 kind · major 로 덮인다).
 * 판정 입력을 늘리면 이 함수도 함께 늘린다 — 시험(realOs362 I8)이 이 파일의 `id.<칸>` 읽기와 이 열쇠를 대조하고, 기억 없는 직접 판정과 집계를 순서를 섞어 비교한다
 * (반증 5회차 S1 — 열쇠는 에디션 갈래, 판정은 에디션 글자를 봐서 같은 열쇠에 다른 판정이 나왔다).
 */
export function lifeInputKey(id) {
  if (!id) return 'null';
  return JSON.stringify([id.kind ?? null, id.version ?? null, id.major ?? null, id.minor ?? null, asciiLower(id.edition).trim(), id.elsKernel === true, id.prerelease === true, id.ltscCandidate ?? null]);
}

/**
 * 판정(osIdentity.identifyOs 결과) → 지원 상태.
 * @param {object} id
 * @param {{ now?: number, fleetMaxMinor?: number, table?: object }} opts  fleetMaxMinor: 함대에서 본 같은 종류 · 주 버전의 가장 높은 마이너(부른 쪽이 걸러서 준다 —
 *   시험판 · 템플릿 · 어플라이언스 제외 · 표보다 2 넘게 앞선 값 제외). 기준 표가 만들어진 뒤 새 마이너가 나왔으면 그것이 최신이다.
 * @returns {{ status, end, extEnd, ext:{name,end}[], note, latest, latestFrom:'table'|'fleet'|null, grade, editionEnds? }}
 */
export function lifecycleOf(id, { now = Date.now(), fleetMaxMinor, table = LIFECYCLE } = {}) {
  const none = { status: 'unknown', end: null, extEnd: null, ext: [], note: null, latest: null, latestFrom: null, grade: null };
  if (!id || !id.kind) return none;
  // 시험판(베타 · RC · 미리 보기)은 지원 대상이 아니다 — '지원 중' 으로 말하지 않고 판정을 보류한다(5축 점검 B2-N4).
  if (id.prerelease) return { ...none, status: 'prerelease', note: '시험판(베타 · RC · 미리 보기)으로 보고된 VM — 지원 상태를 판정하지 않습니다' };
  const t = Object.hasOwn(table, id.kind) ? table[id.kind] : null;
  if (!t) return none;
  let rec = null;
  if (t.policy === 'version') rec = id.version != null && t.versions && Object.hasOwn(t.versions, id.version) ? t.versions[id.version] : null;
  else rec = id.major != null && t.majors && Object.hasOwn(t.majors, String(id.major)) ? t.majors[String(id.major)] : null;
  if (!rec) return none;
  // LTSC 일 수도 있는 Windows 클라이언트(이름에 'LTSC' 가 없지만 LTSC 와 같은 빌드 · 그 밖 에디션이 아님) — 두 갈래 판정이 갈리면 보류(반증 3회차 R2).
  //   LTSC 판은 Enterprise · IoT Enterprise 뿐이다 — Education · Pro 등 다른 에디션을 읽었으면 LTSC 가 아니다(반증 4회차 Q1).
  const edl = asciiLower(id.edition);
  const ltscPossible = !edl.trim() || edl.includes('enterprise') || edl.includes('iot');
  if (id.ltscCandidate && ltscPossible && Object.hasOwn(t.versions || {}, id.ltscCandidate)) {
    const a = lifecycleOf({ ...id, ltscCandidate: undefined }, { now, fleetMaxMinor, table });
    const b = lifecycleOf({ ...id, version: id.ltscCandidate, ltsc: true, ltscCandidate: undefined }, { now, fleetMaxMinor, table });
    if (a.status === b.status) return a;
    // LTSC 갈래의 끝은 유료 연장 · IoT 까지 밝힌다(반증 4회차 Q3).
    const lt = t.versions[id.ltscCandidate];
    const ltParts = [lt.end ? `${lt.end}` : null, ...(Array.isArray(lt.ext) ? lt.ext.map((x) => `${x.name} ${x.end || '끝 미확인'}`) : []), lt.endIot ? `IoT ${lt.endIot}` : null].filter(Boolean);
    return { ...a, status: 'editionUnknown', note: `LTSC 여부를 알 수 없어 판정을 보류합니다 — 일반 채널 ${a.end || '—'} 까지 · ${id.ltscCandidate} ${ltParts.join(' · ') || '—'}` };
  }
  if (!(rec.endOther || rec.endIot)) return judgeRec(rec, id, t, now, fleetMaxMinor);
  // 에디션마다 끝이 다른 행(Windows 클라이언트) — 화면이 행에 갈래별 끝을 함께 보이도록 싣는다.
  const editionEnds = { ent: rec.end ?? null, other: rec.endOther ?? null, iot: rec.endIot ?? null };
  const cls = editionClass(id.edition);
  if (cls) return { ...judgeRec(recFor(rec, cls), id, t, now, fleetMaxMinor), editionEnds };
  // 에디션을 못 읽음 — 갈래들의 판정이 같으면 그것, 다르면 보류(짧은 기한으로 '지원 종료' 를 단정하지 않는다).
  const cands = ['ent', 'other', 'iot'].filter((c) => c === 'ent' || (c === 'other' && rec.endOther) || (c === 'iot' && rec.endIot)).map((c) => judgeRec(recFor(rec, c), id, t, now, fleetMaxMinor));
  if (cands.every((r) => r.status === cands[0].status)) return { ...cands[0], editionEnds };
  return { ...judgeRec(rec, id, t, now, fleetMaxMinor), status: 'editionUnknown', note: '에디션을 읽지 못해 판정을 보류합니다 — 에디션마다 끝이 다릅니다', editionEnds };
}
