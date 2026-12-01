// inventory/osIdentity.js — 실제 설치 OS 판정 코어(실제 OS 2단계 · docs/design/real-os/README.md §4 · §9) — 순수.
//
// 입력: VMware Tools 보고(vm.gos.detailed — inventory/guestDetail.js DETAIL_KEYS). 출력: 종류 · 버전 행 · 세부(포인트 · 빌드) · 연장 지원 커널 표식.
//   같은 OS 가 보고 형식 차이로 여러 줄로 갈리지 않게 '종류 + 버전 행' 으로 합친다(2026-12-01 실측 — docs/design/real-os/measured-2026-12-01.md §4).
//   버전 행 단위(사용자 결정 2026-12-01 '그대로'): Rocky · Alma · RHEL · Oracle 은 마이너까지, SLES 는 서비스 팩, Ubuntu 는 YY.MM, Windows Server 는 릴리스,
//   Windows 10 · 11 은 기능 업데이트 판(LTSC 는 채널 이름), CentOS · Debian · Fedora 는 주 버전, Photon · openSUSE Leap 은 major.minor.
//   모르는 배포판은 'Other' 로 뭉치지 않는다 — kind 를 null 로 두고 보고된 이름 그대로(kindName) 센다('모든 종류' 요구).
// vCenter 설정값(summary.config.guestFullName)은 종류를 가르는 근거가 아니다 — configKindOf · configDiffers 는 '설정값과 다름' 을 세는 데만 쓴다.
// 외부 입력(게스트가 스스로 말한 글자)이라 길이를 먼저 자르고 정규식 대신 앞머리 비교 · 한 번 훑는 숫자 스캐너로 읽는다(루트 CLAUDE.md '정규식').

const TEXT_MAX = 160;

/** 종류 키 → 화면 이름 · 계열 · 버전 행 단위. 판정 · 지원 상태(osLifecycle.js) · 화면이 같은 키를 쓴다. */
export const OS_KINDS = Object.freeze({
  rocky: { name: 'Rocky Linux', family: 'linux', unit: 'minor' },
  alma: { name: 'AlmaLinux', family: 'linux', unit: 'minor' },
  rhel: { name: 'Red Hat Enterprise Linux', family: 'linux', unit: 'minor' },
  oracle: { name: 'Oracle Linux', family: 'linux', unit: 'minor' },
  centos: { name: 'CentOS', family: 'linux', unit: 'major' },
  'centos-stream': { name: 'CentOS Stream', family: 'linux', unit: 'major' },
  ubuntu: { name: 'Ubuntu', family: 'linux', unit: 'yymm' },
  debian: { name: 'Debian', family: 'linux', unit: 'major' },
  sles: { name: 'SUSE Linux Enterprise Server', family: 'linux', unit: 'sp' },
  'opensuse-leap': { name: 'openSUSE Leap', family: 'linux', unit: 'majorMinor' },
  photon: { name: 'VMware Photon OS', family: 'linux', unit: 'majorMinor' },
  amazon: { name: 'Amazon Linux', family: 'linux', unit: 'major' },
  fedora: { name: 'Fedora', family: 'linux', unit: 'major' },
  'windows-server': { name: 'Windows Server', family: 'windows', unit: 'release' },
  'windows-10': { name: 'Windows 10', family: 'windows', unit: 'feature' },
  'windows-11': { name: 'Windows 11', family: 'windows', unit: 'feature' },
});

// 배포판 이름 앞머리 → 종류(소문자 비교 · 앞의 것부터). 'centos stream' 이 'centos' 보다 앞이어야 한다.
const NAME_PREFIX = Object.freeze([
  ['rocky', 'rocky'], ['almalinux', 'alma'], ['alma linux', 'alma'],
  ['red hat enterprise linux', 'rhel'], ['rhel', 'rhel'],
  ['centos stream', 'centos-stream'], ['centos', 'centos'],
  ['oracle linux', 'oracle'],
  ['ubuntu', 'ubuntu'],
  ['debian', 'debian'],
  ['sles', 'sles'], ['suse linux enterprise server', 'sles'], ['sle_hpc', 'sles'],
  ['opensuse leap', 'opensuse-leap'],
  ['vmware photon os', 'photon'], ['photon os', 'photon'],
  ['amazon linux', 'amazon'],
  ['fedora', 'fedora'],
]);
// CPE(cpe:/o:<vendor>:<product>:…) 의 vendor:product → 종류 — 이름 칸이 비었을 때만 쓴다.
const CPE_KIND = Object.freeze({
  'rocky:rocky': 'rocky', 'almalinux:almalinux': 'alma', 'redhat:enterprise_linux': 'rhel', 'centos:centos': 'centos',
  'oracle:linux': 'oracle', 'suse:sles': 'sles', 'opensuse:leap': 'opensuse-leap', 'amazon:amazon_linux': 'amazon',
  'fedoraproject:fedora': 'fedora', 'canonical:ubuntu': 'ubuntu', 'debian:debian_linux': 'debian', 'vmware:photon_os': 'photon',
});

// Windows 빌드 → 릴리스(2026-12-01 실측 — Windows 는 distroVersion 이 모두 '10.0' 이라 빌드로 가른다). 대응표의 출처는 docs/design/real-os/lifecycle-sources.md.
const WIN_SERVER_BUILD = Object.freeze({ 6001: '2008', 6002: '2008', 7600: '2008 R2', 7601: '2008 R2', 9200: '2012', 9600: '2012 R2', 14393: '2016', 17763: '2019', 20348: '2022', 26100: '2025' });
const WIN10_BUILD = Object.freeze({
  10240: '1507', 10586: '1511', 14393: '1607', 15063: '1703', 16299: '1709', 17134: '1803', 17763: '1809', 18362: '1903', 18363: '1909',
  19041: '2004', 19042: '20H2', 19043: '21H1', 19044: '21H2', 19045: '22H2',
});
const WIN11_BUILD = Object.freeze({ 22000: '21H2', 22621: '22H2', 22631: '23H2', 26100: '24H2', 26200: '25H2', 26300: '26H2', 28000: '26H1' });
// LTSC · LTSB 채널은 기능 업데이트 판이 아니라 채널 이름으로 지원 기한이 정해진다.
const WIN_LTSC_BUILD = Object.freeze({ 10240: 'LTSB 2015', 14393: 'LTSB 2016', 17763: 'LTSC 2019', 19044: 'LTSC 2021', 26100: 'LTSC 2024' });

/** 글자 칸 위생 — 글자가 아니면 null, 앞뒤 공백 · 상한. */
function txt(v) {
  if (typeof v !== 'string') return null;
  const t = v.slice(0, TEXT_MAX * 2).trim();
  return t ? t.slice(0, TEXT_MAX) : null;
}

/** 글자 안의 첫 숫자 덩어리(점으로 이은) → [정수 …](최대 4개). 한 번 훑는다. 없으면 []. */
export function numParts(s, from = 0) {
  if (typeof s !== 'string') return [];
  const n = Math.min(s.length, TEXT_MAX * 2);
  let i = from;
  while (i < n && !(s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57)) i += 1;
  const out = [];
  let cur = '';
  for (; i < n; i += 1) {
    const c = s.charCodeAt(i);
    if (c >= 48 && c <= 57) { if (cur.length < 9) cur += s[i]; continue; }
    if (c === 46 && cur && out.length < 3 && i + 1 < n && s.charCodeAt(i + 1) >= 48 && s.charCodeAt(i + 1) <= 57) { out.push(Number(cur)); cur = ''; continue; }
    break;
  }
  if (cur) out.push(Number(cur));
  return out.slice(0, 4);
}

/** 글자 안의 첫 숫자 덩어리 원문('22.04.4' · '7.9.2009' — 앞자리 0 을 지키려고 글자 그대로). 없으면 null. */
export function numText(s) {
  const p = numParts(s);
  if (!p.length || typeof s !== 'string') return null;
  const n = Math.min(s.length, TEXT_MAX * 2);
  let i = 0;
  while (i < n && !(s.charCodeAt(i) >= 48 && s.charCodeAt(i) <= 57)) i += 1;
  let j = i;
  let parts = 1;
  while (j < n) {
    const c = s.charCodeAt(j);
    if (c >= 48 && c <= 57) { j += 1; continue; }
    if (c === 46 && parts < 4 && j + 1 < n && s.charCodeAt(j + 1) >= 48 && s.charCodeAt(j + 1) <= 57) { parts += 1; j += 1; continue; }
    break;
  }
  return s.slice(i, j).slice(0, 32);
}

/** 이름 → 종류 키(앞머리). 모르면 null. */
function kindOfName(name) {
  if (!name) return null;
  const low = name.toLowerCase();
  for (const [p, k] of NAME_PREFIX) if (low.startsWith(p)) return k;
  return null;
}
/** cpe:/o:vendor:product:… · cpe:2.3:o:vendor:product:… → 종류. */
function kindOfCpe(cpe) {
  if (!cpe) return null;
  const parts = cpe.toLowerCase().split(':', 7);
  const at = parts[0] === 'cpe' && parts[1] === '2.3' ? 3 : 2;
  const key = parts[at] && parts[at + 1] ? `${parts[at]}:${parts[at + 1]}` : '';
  return Object.hasOwn(CPE_KIND, key) ? CPE_KIND[key] : null;
}

/** 보고된 배포판 이름에서 뒤의 버전 · 'LTS' 를 뗀 이름(모르는 배포판을 '보고된 이름 그대로' 셀 때 — 'Kylin Linux 10 SP2' → 'Kylin Linux'). */
export function baseName(name) {
  const s = txt(name);
  if (!s) return null;
  const words = s.split(' ');
  const out = [];
  for (const w of words) {
    if (!w) continue;
    const c = w.charCodeAt(0);
    if ((c >= 48 && c <= 57) || /^(lts|sp\d*|release|\(.*)$/i.test(w.slice(0, 16))) break;
    out.push(w);
  }
  return out.length ? out.join(' ') : s;
}

/** Windows 빌드 · 패치 — buildNumber 칸 → kernelVersion('17763.2931') → 보고된 이름의 'Build 17763.2931'. */
function winBuild(d, pretty) {
  const b = numParts(txt(d.buildNumber) || '');
  const k = numParts(txt(d.kernelVersion) || '');
  let build = b.length === 1 && b[0] >= 1000 ? b[0] : null;
  let patch = null;
  if (k.length >= 1 && k[0] >= 1000 && (build == null || k[0] === build)) { build = k[0]; patch = k.length >= 2 ? k[1] : null; }
  if (build == null && pretty) {
    const at = pretty.toLowerCase().indexOf('build ');
    if (at >= 0) { const p = numParts(pretty, at + 6); if (p[0] >= 1000) { build = p[0]; patch = p.length >= 2 ? p[1] : null; } }
  }
  return { build, patch };
}

/** Windows 에디션 — 'Windows 10 Enterprise, 64-bit (Build …)' → 'Enterprise'. 'Microsoft' 접두 · 쉼표 · 괄호 뒤는 버린다. */
function winEdition(pretty, product) {
  if (!pretty) return null;
  const low = pretty.toLowerCase();
  const at = low.indexOf(product.toLowerCase());
  if (at < 0) return null;
  let rest = pretty.slice(at + product.length);
  const cut = rest.search(/[,(]/);
  if (cut >= 0) rest = rest.slice(0, cut);
  rest = rest.trim();
  return rest ? rest.slice(0, 48) : null;
}

function identifyWindows(d, pretty) {
  const { build, patch } = winBuild(d, pretty);
  // 보고된 이름이 없으면 서버 · 클라이언트를 가를 수 없다(14393 · 17763 · 26100 은 둘 다 쓰는 빌드) — 종류를 짐작하지 않는다.
  if (!pretty) return { kind: null, version: null, major: null, minor: null, build, point: build != null ? (patch != null ? `${build}.${patch}` : String(build)) : null, edition: null };
  const low = pretty.toLowerCase();
  const isServer = low.includes('server');
  const point = build != null ? (patch != null ? `${build}.${patch}` : String(build)) : null;
  if (isServer) {
    let release = build != null && Object.hasOwn(WIN_SERVER_BUILD, build) ? WIN_SERVER_BUILD[build] : null;
    if (!release && pretty) {
      // 빌드를 모르면 이름의 연도(빌드가 있으면 빌드가 이긴다 — 이름은 게스트가 고칠 수 있다).
      const at = low.indexOf('server ');
      const y = at >= 0 ? numParts(pretty, at + 7)[0] : null;
      if (y >= 2000 && y <= 2099) release = `${y}${low.includes(' r2') ? ' R2' : ''}`;
    }
    const edition = winEdition(pretty, `server ${release || ''}`.trim());
    return { kind: 'windows-server', version: release, major: release ? Number(release.slice(0, 4)) : null, minor: null, build, point, edition };
  }
  const isLtsc = low.includes('ltsc') || low.includes('ltsb');
  const is11 = build != null ? build >= 22000 : low.includes('windows 11');
  const is10 = !is11 && (build != null ? build >= 10240 : low.includes('windows 10'));
  if (!is10 && !is11) return { kind: null, version: null, major: null, minor: null, build, point, edition: null };
  const kind = is11 ? 'windows-11' : 'windows-10';
  const map = is11 ? WIN11_BUILD : WIN10_BUILD;
  let version = null;
  if (build != null) version = isLtsc ? (Object.hasOwn(WIN_LTSC_BUILD, build) ? WIN_LTSC_BUILD[build] : null) : (Object.hasOwn(map, build) ? map[build] : null);
  const edition = winEdition(pretty, is11 ? 'windows 11' : 'windows 10');
  return { kind, version, major: is11 ? 11 : 10, minor: null, build, point, edition, ltsc: isLtsc };
}

/** 리눅스 버전 행 · 세부. v = 보고된 버전 숫자 [major, minor, patch]. */
function linuxVersion(kind, nums, d, pretty) {
  const [major = null, minor = null, patch = null] = nums;
  const unit = OS_KINDS[kind]?.unit;
  if (major == null) return { version: null, major: null, minor: null };
  if (unit === 'minor') return { version: minor != null ? `${major}.${minor}` : String(major), major, minor };
  if (unit === 'major') return { version: String(major), major, minor };
  if (unit === 'majorMinor') return { version: `${major}.${minor ?? 0}`, major, minor: minor ?? 0 };
  if (unit === 'sp') {
    // SLES — distroVersion '15.4' 이 15 SP4(실측). 이름에 'SP' 가 있으면 그것이 이긴다.
    let sp = minor;
    const low = (pretty || '').toLowerCase();
    const at = low.indexOf(' sp');
    if (at >= 0) { const p = numParts(pretty, at + 3); if (p.length && pretty.charCodeAt(at + 3) >= 48 && pretty.charCodeAt(at + 3) <= 57) sp = p[0]; }
    return { version: sp ? `${major} SP${sp}` : String(major), major, minor: sp ?? 0 };
  }
  if (unit === 'yymm') {
    const mm = minor != null ? String(minor).padStart(2, '0') : null;
    if (mm == null) return { version: String(major), major, minor: null };
    const lts = minor === 4 && major % 2 === 0;
    return { version: `${major}.${mm}${lts ? ' LTS' : ''}`, major, minor, patch };
  }
  return { version: String(major), major, minor };
}

/**
 * Tools 보고(detailed) → 판정. 보고가 없으면 null.
 * @returns {{ kind:string|null, kindName:string, family:'linux'|'windows'|null, version:string|null, major:number|null, minor:number|null,
 *            point:string|null, build:number|null, edition:string|null, ltsc?:boolean, elsKernel:boolean, reported:string }}
 */
export function identifyOs(detail) {
  if (!detail || typeof detail !== 'object') return null;
  const pretty = txt(detail.prettyName);
  const dname = txt(detail.distroName);
  const fam = (txt(detail.familyName) || '').toLowerCase();
  const kernel = txt(detail.kernelVersion);
  const kernelLow = (kernel || '').toLowerCase();
  // 연장 지원 커널(TuxCare ELS 등 — 실측 '…el9_2.tuxcare.7.els15…'): 마이너 · 주 버전만 보고 '지원 종료' 라 단정하지 않는다.
  const elsKernel = kernelLow.includes('tuxcare') || kernelLow.includes('.els');
  const reported = pretty || [dname || txt(detail.familyName), txt(detail.distroVersion)].filter(Boolean).join(' ') || '(이름 없는 보고)';
  const isWin = fam === 'windows' || (dname || '').toLowerCase().startsWith('windows') || (pretty || '').toLowerCase().startsWith('windows')
    || (pretty || '').toLowerCase().startsWith('microsoft windows');
  if (isWin) {
    const w = identifyWindows(detail, pretty);
    return {
      kind: w.kind, kindName: w.kind ? OS_KINDS[w.kind].name : (baseName(pretty) || 'Windows'), family: 'windows',
      version: w.version, major: w.major, minor: w.minor, point: w.point, build: w.build, edition: w.edition, ...(w.ltsc ? { ltsc: true } : {}),
      elsKernel: false, reported,
    };
  }
  const kind = kindOfName(dname) || kindOfName(pretty) || kindOfCpe(txt(detail.cpeString));
  const vtext = txt(detail.distroVersion);
  // 버전 숫자: distroVersion → 보고된 이름 → 배포판 이름 순(Ubuntu 는 distroName 에 '22.04.4' 가 섞여 오기도 한다 — 실측).
  const nums = numParts(vtext || '').length ? numParts(vtext) : numParts(pretty || '').length ? numParts(pretty) : numParts(dname || '');
  // 포인트 릴리스(행을 가르지 않는 세부): Ubuntu '22.04.4' · CentOS '7.9.2009' — 보고된 이름 · 배포판 이름 · 버전 중 점이 가장 많은 숫자 덩어리(글자 그대로).
  let point = null;
  for (const src of [vtext, pretty, dname]) {
    const p = numParts(src || '');
    if (!p.length || p[0] !== nums[0]) continue;
    if (point == null || p.length > numParts(point).length) point = numText(src);
  }
  if (!kind) {
    return {
      kind: null, kindName: baseName(dname) || baseName(pretty) || '(이름 없는 보고)', family: fam === 'linux' ? 'linux' : null,
      version: nums.length ? nums.slice(0, 2).join('.') : null, major: nums[0] ?? null, minor: nums[1] ?? null, point, build: null, edition: null, elsKernel, reported,
    };
  }
  const v = linuxVersion(kind, nums, detail, pretty);
  return { kind, kindName: OS_KINDS[kind].name, family: OS_KINDS[kind].family, version: v.version, major: v.major, minor: v.minor, point, build: null, edition: null, elsKernel, reported };
}

/* ------------------------------ vCenter 설정값(guestFullName) ------------------------------ */

/**
 * vCenter 에 설정된 게스트 OS 유형(summary.config.guestFullName) → { kind, majors?, release?, minRelease? }. 못 읽음('unknown' · 빈 값)은 null.
 * 'Other 4.x or later Linux' 같은 일반 리눅스는 kind 'other-linux', 'Other (32-bit)' 는 'other' — 어느 배포판과도 같은 종류가 아니다.
 */
export function configKindOf(guestFullName) {
  const s0 = txt(guestFullName);
  if (!s0 || s0.toLowerCase() === 'unknown') return null;
  // 'Microsoft ' 접두는 있어도 없어도 같다(vCenter 는 붙이고 · 사람이 적은 값 · 데모는 없다).
  const s = s0.toLowerCase().startsWith('microsoft ') ? s0.slice(10) : s0;
  const low = s.toLowerCase();
  if (low.startsWith('windows server')) {
    const y = numParts(s, 'windows server'.length)[0];
    const release = y >= 2000 && y <= 2099 ? `${y}${low.includes(' r2') ? ' R2' : ''}` : null;
    if (low.includes('or later')) return { kind: 'windows-server', minRelease: y || null };
    return { kind: 'windows-server', release };
  }
  if (low.startsWith('windows 11')) return { kind: 'windows-11' };
  if (low.startsWith('windows 10')) return { kind: 'windows-10' };
  if (low.startsWith('windows')) return { kind: 'windows-other' };
  const withMajors = (kind, from) => {
    // 'CentOS 4/5/6/7' · 'Red Hat Enterprise Linux 9' — 빗금으로 이은 주 버전 목록.
    const majors = [];
    let i = from;
    while (i < s.length && majors.length < 8) {
      const p = numParts(s, i);
      if (!p.length) break;
      const at = s.indexOf(String(p[0]), i);
      majors.push(p[0]);
      i = at + String(p[0]).length;
      if (s[i] !== '/') break;
    }
    // '(64-bit)' 의 64 는 버전이 아니다 — 괄호 앞까지만.
    const paren = s.indexOf('(');
    const real = paren >= 0 ? majors.filter((m) => s.indexOf(String(m), from) < paren) : majors;
    return real.length ? { kind, majors: real } : { kind };
  };
  const k = kindOfName(s) || (low.startsWith('suse linux enterprise') ? 'sles' : null);
  if (k) {
    if (low.includes('or later')) return { kind: k };
    return withMajors(k, 0);
  }
  if (low.includes('linux')) return { kind: 'other-linux' };
  return { kind: 'other' };
}

/**
 * 설정값이 실제 OS 와 다른가 — 종류가 다르거나(일반 리눅스 · 'Other' 포함), 설정값이 주 버전 · 릴리스를 말하는데 그것과 다르면 true.
 * 설정값을 못 읽었거나 실제 OS 의 종류를 모르면 null(같다 · 다르다로 단정하지 않는다 — 셀 때 따로 센다).
 */
export function configDiffers(id, cfg) {
  if (!id || !id.kind || !cfg) return null;
  if (cfg.kind !== id.kind) return true;
  if (Array.isArray(cfg.majors) && cfg.majors.length && id.major != null) return !cfg.majors.includes(id.major);
  if (cfg.release && id.version) return cfg.release !== id.version;
  if (cfg.minRelease && id.major != null) return id.major < cfg.minRelease;
  return false;
}
