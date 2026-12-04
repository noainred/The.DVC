/**
 * ossec/lifecycle.js — OS 지원 종료일 **내장 표**(v3.78 안 · L-PT-02 · W-PT-02).
 *
 * ⚠ 정직 기록: 이 표의 날짜는 **기억 기준**이다 — 이 판을 만들며 제조사 문서를 다시 열어 보지 않았다.
 *   그래서 ① 확신하는 판만 싣고(모르는 판은 '못 읽음 · 수명 표에 없음' — 통과로 치지 않는다) ② 화면 · 판정 근거에 '내장 표(기억 기준)' 라고 밝히고
 *   ③ 보안 업데이트 꾸러미(별도 프로젝트 · PR #1220)의 수명 표가 들어오면 그것을 먼저 쓴다(같은 함수 `eolFor` 의 `table` 인자).
 *   날짜를 고칠 때는 출처를 이 주석에 적는다.
 *
 * 날짜는 그날까지 지원(YYYY-MM-DD, 그날 끝까지). 지원 종료일 = 일반 · 보안 수정 지원이 끝나는 날(유료 연장 지원은 넣지 않는다).
 */

export const LIFECYCLE_SOURCE = Object.freeze({ kind: 'builtin', verified: 'memory', label: '내장 표(기억 기준 — 제조사 문서와 대조하지 않음)' });

/** Linux — os-release 의 ID → 판(주 번호, Ubuntu 는 '22.04' 처럼 둘) → 지원 종료일. */
const LINUX = Object.freeze({
  rhel: { 7: '2024-06-30', 8: '2029-05-31', 9: '2032-05-31' },
  centos: { 7: '2024-06-30', 8: '2021-12-31' },
  rocky: { 8: '2029-05-31', 9: '2032-05-31' },
  almalinux: { 8: '2029-03-01', 9: '2032-05-31' },
  ubuntu: { '18.04': '2023-05-31', '20.04': '2025-05-31', '22.04': '2027-06-30', '24.04': '2029-06-30' },
  debian: { 9: '2022-06-30', 10: '2024-06-30', 11: '2026-08-31', 12: '2028-06-30' },
});
const LINUX_NAME = Object.freeze({ rhel: 'RHEL', centos: 'CentOS', rocky: 'Rocky Linux', almalinux: 'AlmaLinux', ubuntu: 'Ubuntu', debian: 'Debian' });

/** Windows Server — 빌드 번호 → [이름, 지원 종료일]. 클라이언트 판(제품 종류 1)은 싣지 않는다(같은 빌드라도 수명이 다르다). */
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
 * @returns {{ name:string, eol:string } | null}
 */
export function windowsEol(build, productType, table = WINDOWS_SERVER) {
  const b = Number(String(build ?? '').trim());
  const pt = Number(String(productType ?? '').trim());
  if (!Number.isSafeInteger(b) || b <= 0) return null;
  if (pt !== 2 && pt !== 3) return null;
  const row = own(table, String(b));
  return row ? { name: row[0], eol: row[1] } : null;
}

/** 'YYYY-MM-DD' 그날 끝(UTC 기준 다음 날 0시) — 지원 종료 판정용. */
export function eolEndMs(eol) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(eol || ''));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
}
