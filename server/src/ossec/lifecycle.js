/**
 * ossec/lifecycle.js — OS 지원 종료일 **내장 표**(v3.78 안 · L-PT-02 · W-PT-02).
 *
 * ⚠ 정직 기록(2026-12-12 사용자 결정 '내장 표에 추가 · 제조사 문서 대조'): 처음 판의 날짜는 기억 기준이었다. 2026-12-12 에 제조사 공식 페이지와 대조해
 *   맞은 줄 · 고친 줄 · 더한 줄과 **대조하지 못한 줄**을 줄마다 주석으로 밝힌다(출처 URL 이 있는 줄은 URL 도). 대조하지 못한 줄은 기억 기준 그대로다.
 *   ① 확신하는 판만 싣고(모르는 판은 '못 읽음 · 수명 표에 없음' — 통과로 치지 않는다 · RHEL 10 은 종료일을 확인하지 못해 싣지 않음)
 *   ② 화면 · 판정 근거에 BUILTIN_LABEL 로 밝히고 ③ 보안 자료 꾸러미(v3.79 · secfeed/)의 수명 표가 들어오면 그것을 먼저 쓴다(아래 `linuxEolSourced` · `windowsEolSourced` — 없는 판만 이 표).
 *   날짜를 고칠 때는 출처 · 대조일을 그 줄 주석에 적는다. 표를 바꾸면 저장된 판정은 서비스가 뜰 때 · 매일 지금 표로 다시 판정된다(service/handlers.js scheduleRejudge).
 *
 * 날짜는 그날까지 지원(YYYY-MM-DD, 그날 끝까지). 지원 종료일 = 일반 · 보안 수정 지원이 끝나는 날(유료 연장 지원은 넣지 않는다 · Debian 은 LTS 끝).
 */
import crypto from 'node:crypto';

/** 내장 표의 출처 글 — 화면 · 판정 근거가 이 글 하나를 쓴다(2026-12-12 대조 · 일부 줄은 대조 못 함). */
export const BUILTIN_LABEL = '내장 표(제조사 문서와 대조 2026-12-12 — 일부 줄은 대조 못 함)';
export const LIFECYCLE_SOURCE = Object.freeze({ kind: 'builtin', verified: 'partial', checkedAt: '2026-12-12', label: BUILTIN_LABEL });

/** Linux — os-release 의 ID → 판(주 번호, Ubuntu 는 '22.04' 처럼 둘) → 지원 종료일. */
const LINUX = Object.freeze({
  // 대조 2026-12-12(메인 — 제조사 공식 페이지 · 이 줄들의 URL 은 받지 못함): rhel 8 · 9 맞음. rhel 7 은 다시 대조 못 함(기억 기준).
  // RHEL 10 은 싣지 않는다 — Red Hat 수명 페이지에 닿지 못했고 검색 결과에 정비 지원 끝날이 없었다(못 읽음으로 남음).
  rhel: { 7: '2024-06-30', 8: '2029-05-31', 9: '2032-05-31' },
  // centos 7 · 8 — 다시 대조 못 함(기억 기준)
  centos: { 7: '2024-06-30', 8: '2021-12-31' },
  // rocky 8 · 9 — 대조 2026-12-12 맞음(URL 받지 못함). 10 — 더함: https://docs.rockylinux.org/10/releases ('security support through 31 May 2035') · 대조 2026-12-12
  rocky: { 8: '2029-05-31', 9: '2032-05-31', 10: '2035-05-31' },
  // almalinux 8(01 Mar 2029) · 9 — 대조 2026-12-12 맞음(URL 받지 못함). 10 — 더함: https://wiki.almalinux.org/release-notes ('security support until 31 May 2035') · 대조 2026-12-12
  almalinux: { 8: '2029-03-01', 9: '2032-05-31', 10: '2035-05-31' },
  // https://ubuntu.com/about/release-cycle(standard security maintenance — 달만 있어 그 달 끝날) · 대조 2026-12-12:
  //   18.04 · 20.04 맞음 · 22.04 고침(2027-06-30 → 'May 2027') · 24.04 고침(2029-06-30 → 'May 2029') — 예전 날은 늦은 쪽이라 거짓 통과 쪽 오류였다.
  //   26.04 더함 — ⚠ release-cycle 은 'May 2031', 26.04 릴리스 노트는 'April 2031' 로 두 문서가 어긋난다. 이른 쪽(4월 끝날)을 쓴다 —
  //   늦은 쪽이 틀렸다면 그 한 달이 거짓 통과(지원 끝난 판을 통과)라서다(메인 판단 2026-12-12 · 사용자 결정은 '내장 표에 추가' 까지).
  ubuntu: { '18.04': '2023-05-31', '20.04': '2025-05-31', '22.04': '2027-05-31', '24.04': '2029-05-31', '26.04': '2031-04-30' },
  // Debian 은 LTS 끝날. 10 · 11 · 12 — 대조 2026-12-12 맞음(URL 받지 못함) · 9 — 다시 대조 못 함(기억 기준).
  // 13 — 더함: https://www.debian.org/releases/trixie/ ('LTS … until June 30th, 2030') · 대조 2026-12-12
  debian: { 9: '2022-06-30', 10: '2024-06-30', 11: '2026-08-31', 12: '2028-06-30', 13: '2030-06-30' },
});
const LINUX_NAME = Object.freeze({ rhel: 'RHEL', centos: 'CentOS', rocky: 'Rocky Linux', almalinux: 'AlmaLinux', ol: 'Oracle Linux', ubuntu: 'Ubuntu', debian: 'Debian' });

/**
 * Windows Server — 빌드 번호 → [이름, 지원 종료일]. 클라이언트 판(제품 종류 1)은 싣지 않는다(같은 빌드라도 수명이 다르다).
 * 대조 2026-12-12(메인 — Microsoft 수명 주기 공식 페이지 · 이 줄들의 URL 은 받지 못함): 일곱 줄 모두 맞음(2008 R2 1/14/2020 · 2012 · 2012 R2 2023-10-10 ·
 * 2016 2027-01-12 · 2019 2029-01-09 · 2022 2031-10-14 · 2025 2034-10-10).
 */
const WINDOWS_SERVER = Object.freeze({
  7601: ['Windows Server 2008 R2', '2020-01-14'],
  9200: ['Windows Server 2012', '2023-10-10'],
  9600: ['Windows Server 2012 R2', '2023-10-10'],
  14393: ['Windows Server 2016', '2027-01-12'],
  17763: ['Windows Server 2019', '2029-01-09'],
  20348: ['Windows Server 2022', '2031-10-14'],
  26100: ['Windows Server 2025', '2034-10-10'],
});

const ID_RE = /^[a-z][a-z0-9._-]{0,31}$/;
const VER_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);

/**
 * Linux 판의 지원 종료일. 못 찾으면 null.
 * @returns {{ name:string, eol:string } | null}
 */
export function linuxEol(id, version, table = LINUX) {
  const i = String(id || '').trim().toLowerCase();
  const v = String(version || '').trim();
  if (!ID_RE.test(i) || !VER_RE.test(v)) return null;
  const row = own(table, i);
  if (!row) return null;
  const key = i === 'ubuntu' ? v.split('.').slice(0, 2).join('.') : v.split('.')[0];
  const eol = own(row, key);
  return eol ? { name: `${LINUX_NAME[i] || i} ${key}`, eol } : null;
}

/**
 * Windows 판의 지원 종료일 — 서버 판(제품 종류 2 · 3)만. 못 찾으면 null.
 * 꾸러미 표에는 '같은 빌드의 판이 여럿' 인 항목이 [이름, 가장 이른 종료일, 가장 늦은 종료일] 로 올 수 있다(v3.79 점검 A5-03) — 그때 eolMax 를 함께 돌려준다.
 * @returns {{ name:string, eol:string, eolMax?:string } | null}
 */
export function windowsEol(build, productType, table = WINDOWS_SERVER) {
  // 10진 정수만(반증 10회차 S10-7 — Number() 가 '0x4563' · '1.7763e4' · '0b…' 를 17763 으로 받아 표의 판으로 통과했다 · judge.js 의 다른 칸 규칙과 같게)
  const bs = String(build ?? '').trim();
  const ps = String(productType ?? '').trim();
  if (!BUILD_RE.test(bs) || !/^\d{1,2}$/.test(ps)) return null;
  const b = Number(bs); const pt = Number(ps);
  if (b <= 0) return null;
  if (pt !== 2 && pt !== 3) return null;
  const row = own(table, String(b));
  if (!row) return null;
  return row.length === 3 ? { name: row[0], eol: row[1], eolMax: row[2] } : { name: row[0], eol: row[1] };
}

/** 'YYYY-MM-DD' 그날 끝(UTC 기준 다음 날 0시) — 지원 종료 판정용. */
export function eolEndMs(eol) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(eol || ''));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
}

/* ───────── 보안 자료 꾸러미(secfeed)의 수명 표 — v3.79 ─────────
 * 포탈이 검증한 꾸러미(서명 · 해시 · 형식)의 endoflife.date 값을 보안 서비스의 `config` 호출(op 'lifecycle')로 넘긴다 — 호출 수는 다섯 그대로.
 * 받는 쪽(보안 서비스)이 이 함수로 **다시 검사**한다(아는 칸만 · 상한 · 타입 — 하나라도 틀리면 전체 거부 · 이전 표 유지).
 * 판정은 꾸러미 표를 먼저 보고, 없는 판만 내장 표로 — 어느 표로 판정했는지는 판정 항목의 `life`(src · hash)에 남기고 화면은 '읽는 방법' 줄에 밝힌다
 * (읽은 값에 꾸러미 판 번호를 넣지 않는다 — 판이 매일 바뀌어 '실패한 대상의 읽은 값' 이 판마다 쪼개졌다 · 점검 A5-04).
 * Windows 의 같은 빌드가 여러 판에 있으면(17763 = 1809 SAC · 2019 LTSC, 3790 = 2003 · SP1 · SP2) 만드는 쪽(secfeed/ossecSync.js)이
 * ① 장기 지원(lts) 판이 하나면 그 판 ② 아니면 [이름, 가장 이른 종료일, 가장 늦은 종료일] 로 싣는다 — 판정은 후보가 모두 같은 쪽일 때만(eolJudge).
 */
export const BUNDLE_LIFE_LIMITS = Object.freeze({ linuxIds: 32, keysPerId: 100, windows: 300, nameLen: 80, labelLen: 160 });
const LIN_KEY_RE = /^(?:\d{1,3}|\d{2}\.\d{2})$/;
const BUILD_RE = /^\d{3,6}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const BUNDLE_VER_RE = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;
const ISO_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const CTRL = /[\u0000-\u001f\u007f]/;
const isPlainObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype;
const isDay = (s) => typeof s === 'string' && DAY_RE.test(s) && eolEndMs(s) != null && new Date(eolEndMs(s) - 86_400_000).toISOString().slice(0, 10) === s;

/** 키를 정렬한 JSON — 같은 표면 같은 해시(포탈 · 보안 서비스가 같은 값을 낸다). */
function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
/**
 * 해시 둘(반증 1회차 O1 — 매일 새 꾸러미가 같은 수명 자료여도 판 · 시각 · 라벨이 바뀌어 전 대상 행을 다시 썼다):
 *  - 전체 해시(hash = table + meta): **대조 · 보내기** 기준 — 판 · 라벨이 바뀌면 보안 서비스에 넘긴다(화면의 '지금 표' 가 새 판을 말하게).
 *  - 표 해시(tableHash = table 만): **다시 판정 · 항목 life.hash** 기준 — 표가 같으면 다시 판정하지 않고 행도 바뀌지 않는다.
 */
export const lifecycleHash = (norm) => crypto.createHash('sha256').update(canon({ table: norm.table, meta: norm.meta })).digest('hex');
export const lifecycleTableHash = (table) => crypto.createHash('sha256').update(canon(table)).digest('hex');

/**
 * 꾸러미 수명 표 검사 · 정규화(순수). table = { linux: { id: { 판: 'YYYY-MM-DD' } }, windows: { 빌드: [이름, 'YYYY-MM-DD'] } } · meta = { version, builtAt, label }.
 * @returns {{ ok:true, table, meta, hash } | { ok:false, reason }}
 */
export function normLifecycleTable(table, meta) {
  const L = BUNDLE_LIFE_LIMITS;
  if (!isPlainObj(table)) return { ok: false, reason: '수명 표가 객체가 아닙니다' };
  if (!isPlainObj(meta)) return { ok: false, reason: '수명 표 출처(meta)가 객체가 아닙니다' };
  const linIn = table.linux ?? {}; const winIn = table.windows ?? {};
  if (!isPlainObj(linIn) || !isPlainObj(winIn)) return { ok: false, reason: '수명 표의 linux · windows 가 객체가 아닙니다' };
  const linIds = Object.keys(linIn);
  if (linIds.length > L.linuxIds) return { ok: false, reason: 'Linux 배포판 수가 상한보다 많습니다' };
  const linux = {};
  for (const id of linIds) {
    if (!ID_RE.test(id)) return { ok: false, reason: `Linux 배포판 id 형식이 아닙니다(${id.slice(0, 32)})` };
    const row = linIn[id];
    if (!isPlainObj(row) || Object.keys(row).length > L.keysPerId) return { ok: false, reason: `Linux ${id} 의 판 목록이 틀렸거나 너무 깁니다` };
    const out = {};
    for (const [k, v] of Object.entries(row)) {
      if (!LIN_KEY_RE.test(k) || !isDay(v)) return { ok: false, reason: `Linux ${id} ${k.slice(0, 16)} 의 판 · 날짜 형식이 틀렸습니다` };
      out[k] = v;
    }
    linux[id] = out;
  }
  const winKeys = Object.keys(winIn);
  if (winKeys.length > L.windows) return { ok: false, reason: 'Windows 빌드 수가 상한보다 많습니다' };
  const windows = {};
  for (const b of winKeys) {
    const v = winIn[b];
    if (!BUILD_RE.test(b) || !Array.isArray(v) || (v.length !== 2 && v.length !== 3)) return { ok: false, reason: `Windows 빌드 ${b.slice(0, 16)} 항목이 틀렸습니다` };
    const [name, day, dayMax] = v;
    if (typeof name !== 'string' || !name.trim() || name.length > L.nameLen || CTRL.test(name) || !isDay(day)) return { ok: false, reason: `Windows 빌드 ${b} 의 이름 · 날짜 형식이 틀렸습니다` };
    // 판 여럿(범위) — 가장 늦은 날이 가장 이른 날보다 뒤여야 한다(같으면 한 날짜로 싣는다)
    if (v.length === 3 && (!isDay(dayMax) || !(dayMax > day))) return { ok: false, reason: `Windows 빌드 ${b} 의 종료일 범위가 틀렸습니다` };
    windows[b] = v.length === 3 ? [name, day, dayMax] : [name, day];
  }
  const version = String(meta.version ?? ''); const builtAt = String(meta.builtAt ?? ''); const label = String(meta.label ?? '');
  if (!BUNDLE_VER_RE.test(version) || version.length > 32) return { ok: false, reason: '수명 표 출처의 꾸러미 판 형식이 틀렸습니다' };
  if (!ISO_AT_RE.test(builtAt)) return { ok: false, reason: '수명 표 출처의 만든 시각 형식이 틀렸습니다' };
  if (!label.trim() || label.length > L.labelLen || CTRL.test(label)) return { ok: false, reason: '수명 표 출처 이름이 틀렸습니다' };
  const norm = { table: { linux, windows }, meta: { version, builtAt, label } };
  return { ok: true, ...norm, hash: lifecycleHash(norm), tableHash: lifecycleTableHash(norm.table) };
}

/** 지금 쓰는 수명 표 출처(화면 · health). stored = normLifecycleTable 결과(ok) 또는 null. */
export function lifecycleSourceOf(stored) {
  if (!stored?.ok) return { ...LIFECYCLE_SOURCE, hash: null, tableHash: null };
  return { kind: 'bundle', verified: 'source', label: `${stored.meta.label} — 꾸러미에 없는 판은 ${BUILTIN_LABEL}`, version: stored.meta.version, builtAt: stored.meta.builtAt, hash: stored.hash, tableHash: stored.tableHash };
}

/**
 * 판정 항목 하나가 **어느 수명 표로** 판정됐는지의 글(보안 서비스가 target · check 보기의 '읽는 방법' 줄 끝에 붙인다 — 화면은 그 칸을 이미 보인다).
 * basis = 항목의 life({ src, hash = 그때의 **표 해시** }) — 없으면 v3.78 저장분(그때는 내장 표뿐)으로 본다. life = 지금 표(normLifecycleTable 결과 또는 null).
 * 판 · 라벨만 바뀌고 표가 같으면 같은 표로 본다(라벨은 지금 판을 말한다 — 표 자료가 같다).
 * 그때의 표 해시가 지금 표와 다르면 그 사실을 밝힌다(다시 판정하지 못한 항목 — 읽은 칸이 저장되지 않은 옛 판정 · 다시 판정이 도는 중 — hasFields 로 가른다).
 */
export function lifeBasisText(basis, life, { hasFields = false } = {}) {
  const cur = life?.ok ? life.tableHash : null;
  const src = basis ? (basis.src ?? null) : 'builtin';
  const hash = basis ? (basis.hash ?? null) : null;
  let what;
  if (src === 'bundle') what = life?.ok && hash === cur ? life.meta.label : '그때의 보안 자료 꾸러미 수명 표';
  else if (src === 'builtin') what = hash ? `${BUILTIN_LABEL} · 꾸러미 수명 표에 이 판의 종료일이 없음` : BUILTIN_LABEL;
  else what = hash ? '꾸러미 수명 표 · 내장 표 어디에도 이 판이 없음' : '내장 표에 이 판이 없음';
  // 읽은 칸이 저장된 판정은 표가 바뀌면 보안 서비스가 곧 다시 판정한다 · 없으면(v3.78 저장분) 다음 점검 때
  const stale = hash !== cur ? ` — 지금 수명 표와 다른 표로 판정했습니다(${hasFields ? '지금 표로 다시 판정하는 중' : '다음 점검 때 지금 표로 다시 판정'})` : '';
  return `이 판정: ${what}${stale}`;
}

/** 판정용 — 꾸러미 표를 먼저 보고 없으면 내장 표. src 로 어느 표인지 돌려준다. */
export function linuxEolSourced(id, version, life = null, builtin = LINUX) {
  const b = life?.ok ? linuxEol(id, version, life.table.linux) : null;
  if (b) return { ...b, src: 'bundle' };
  const m = linuxEol(id, version, builtin);
  return m ? { ...m, src: 'builtin' } : null;
}
export function windowsEolSourced(build, productType, life = null, builtin = WINDOWS_SERVER) {
  const b = life?.ok ? windowsEol(build, productType, life.table.windows) : null;
  if (b) return { ...b, src: 'bundle' };
  const m = windowsEol(build, productType, builtin);
  return m ? { ...m, src: 'builtin' } : null;
}
