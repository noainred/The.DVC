// inventory/osIdentity.js — 실제 설치 OS 판정 코어(실제 OS 2단계 · docs/design/real-os/README.md §4 · §9) — 순수.
//
// 입력: VMware Tools 보고(vm.gos.detailed — inventory/guestDetail.js DETAIL_KEYS). 출력: 종류 · 버전 행 · 세부(포인트 · 빌드) · 에디션 · 연장 지원 커널 · 시험판 표식.
//   같은 OS 가 보고 형식 차이로 여러 줄로 갈리지 않게 '종류 + 버전 행' 으로 합친다(2026-12-01 실측 — docs/design/real-os/measured-2026-12-01.md §4).
//   버전 행 단위(사용자 결정 2026-12-01 '그대로'): Rocky · Alma · RHEL · Oracle 은 마이너까지, SLES 는 서비스 팩, Ubuntu 는 YY.MM, Windows Server 는 릴리스(SAC 는 'SAC 1809'),
//   Windows 10 · 11 은 기능 업데이트 판(LTSC 는 채널 이름), 옛 Windows 클라이언트는 '7' · '8.1' 등, CentOS · Debian · Fedora 는 주 버전, Photon · openSUSE Leap 은 major.minor.
//   모르는 배포판은 'Other' 로 뭉치지 않는다 — kind 를 null 로 두고 보고된 이름 · 버전 그대로(kindName · version) 센다('모든 종류' 요구).
//   **다른 제품인데 이름 앞머리가 같은 것**(RHEL CoreOS · Fedora CoreOS · AlmaLinux Kitten)은 그 앞머리의 종류로 넣지 않는다(5축 점검 A-3 — 'RHEL 4.14' 가 됐다).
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
  'windows-legacy': { name: 'Windows(7 · 8 · 8.1 · Vista · XP)', family: 'windows', unit: 'feature' },
});

// 배포판 이름 앞머리 → 종류(소문자 비교 · 앞의 것부터). kind null = '그 앞머리의 종류가 아니다'(다른 제품 — 분류하지 못한 이름으로).
//   더 긴(구체적인) 앞머리가 먼저 와야 한다: 'red hat enterprise linux coreos' 가 'red hat enterprise linux' 보다, 'centos stream' 이 'centos' 보다.
const NAME_PREFIX = Object.freeze([
  ['red hat enterprise linux coreos', null], ['rhcos', null], ['fedora coreos', null], ['almalinux kitten', null],
  ['opensuse leap micro', null], ['ubuntu core', null],   // 5축 점검 A2-N4 — 앞머리가 같은 다른 제품
  ['rocky', 'rocky'], ['almalinux', 'alma'], ['alma linux', 'alma'],
  ['red hat enterprise linux', 'rhel'], ['rhel', 'rhel'],
  ['centos stream', 'centos-stream'], ['centosstream', 'centos-stream'], ['centos', 'centos'],
  ['oracle linux', 'oracle'],
  ['ubuntu', 'ubuntu'],
  ['debian', 'debian'],
  ['sles', 'sles'], ['suse linux enterprise server', 'sles'], ['sle_hpc', 'sles'],
  ['opensuse leap', 'opensuse-leap'],
  ['vmware photon os', 'photon'], ['photon os', 'photon'],
  ['amazon linux', 'amazon'],
  ['fedora', 'fedora'],
]);
// CPE(cpe:/o:<vendor>:<product>:…) 의 vendor:product → 종류 — 이름 칸에서 종류를 못 찾았을 때만 쓴다(다른 제품으로 걸러진 이름은 CPE 로 되살리지 않는다).
const CPE_KIND = Object.freeze({
  'rocky:rocky': 'rocky', 'almalinux:almalinux': 'alma', 'redhat:enterprise_linux': 'rhel', 'centos:centos': 'centos',
  'oracle:linux': 'oracle', 'suse:sles': 'sles', 'opensuse:leap': 'opensuse-leap', 'amazon:amazon_linux': 'amazon',
  'fedoraproject:fedora': 'fedora', 'canonical:ubuntu': 'ubuntu', 'debian:debian_linux': 'debian', 'vmware:photon_os': 'photon',
});

// Windows 빌드 → 릴리스(2026-12-01 실측 — Windows 는 distroVersion 이 모두 '10.0' 이라 빌드로 가른다). 대응표의 출처는 docs/design/real-os/lifecycle-sources.md.
const WIN_SERVER_BUILD = Object.freeze({ 3790: '2003', 6001: '2008', 6002: '2008', 6003: '2008', 7600: '2008 R2', 7601: '2008 R2', 9200: '2012', 9600: '2012 R2', 14393: '2016', 17763: '2019', 20348: '2022', 26100: '2025' });
// 이름에 연도가 없는 서버(반기 채널 SAC · 연간 채널) — 같은 빌드를 쓰는 LTSC 와 지원 기한이 다르다(5축 점검 A-7).
//   17763 은 LTSC 2019 와 SAC 1809 가 함께 쓴다 — 이름에 'version 1809' 표식이 있을 때만 SAC, 없으면 판(버전)을 짐작하지 않는다(A2-N1 — 연도 없는 2019 를 '지원 종료' 로 셌다).
const WIN_SERVER_SAC_BUILD = Object.freeze({ 16299: 'SAC 1709', 17134: 'SAC 1803', 17763: 'SAC 1809', 18362: 'SAC 1903', 18363: 'SAC 1909', 19041: 'SAC 2004', 19042: 'SAC 20H2', 25398: 'AC 23H2' });
const WIN_SERVER_SHARED_BUILD = new Set([17763]);
/** SAC · 연간 채널 → 기준 LTSC 연도(설정값 비교 — vSphere 에 SAC 전용 유형이 없다 · A2-N3). */
export const WIN_SERVER_SAC_BASE = Object.freeze({ 'SAC 1709': 2016, 'SAC 1803': 2016, 'SAC 1809': 2019, 'SAC 1903': 2019, 'SAC 1909': 2019, 'SAC 2004': 2019, 'SAC 20H2': 2019, 'AC 23H2': 2022 });
const WIN10_BUILD = Object.freeze({
  10240: '1507', 10586: '1511', 14393: '1607', 15063: '1703', 16299: '1709', 17134: '1803', 17763: '1809', 18362: '1903', 18363: '1909',
  19041: '2004', 19042: '20H2', 19043: '21H1', 19044: '21H2', 19045: '22H2',
});
const WIN11_BUILD = Object.freeze({ 22000: '21H2', 22621: '22H2', 22631: '23H2', 26100: '24H2', 26200: '25H2', 26300: '26H2', 28000: '26H1' });
// LTSC · LTSB 채널은 기능 업데이트 판이 아니라 채널 이름으로 지원 기한이 정해진다.
const WIN_LTSC_BUILD = Object.freeze({ 10240: 'LTSB 2015', 14393: 'LTSB 2016', 17763: 'LTSC 2019', 19044: 'LTSC 2021', 26100: 'LTSC 2024' });
/** 같은 빌드를 함께 쓰는 LTSC 와 일반 판('windows-10|LTSC 2019' → 'windows-10|1809') — 위 표에서 만든다. */
const WIN_LTSC_TWIN = new Map(Object.entries(WIN_LTSC_BUILD).map(([b, name]) => { const w11 = Number(b) >= 22000; const k = w11 ? 'windows-11' : 'windows-10'; return [`${k}|${name}`, `${k}|${(w11 ? WIN11_BUILD : WIN10_BUILD)[b]}`]; }));
/**
 * 두 판정 열쇠(labelOfIdentity)가 **같은 빌드**의 LTSC 와 일반 판인가 — Tools 의 이름 표에는 'LTSC' 글자가 없어 같은 VM 을 게스트 조회는 LTSC 2021, Tools 는 21H2 라 한다.
 *   출처가 다른 두 판정이 이만큼만 다르면 OS 가 바뀐 것이 아니다(natureView.osChangeOf — 디버깅 4회차).
 */
export function sameBuildLtsc(a, b) {
  const k = (l) => String(l ?? '').split('|').slice(0, 2).join('|'); const x = k(a); const y = k(b);
  return WIN_LTSC_TWIN.get(x) === y || WIN_LTSC_TWIN.get(y) === x;
}
// 옛 클라이언트(빌드 → 판). 이름이 이 판을 말하면 그것으로(빌드가 없을 때).
const WIN_LEGACY_BUILD = Object.freeze({ 2600: 'XP', 3790: 'XP', 6000: 'Vista', 6001: 'Vista', 6002: 'Vista', 7600: '7', 7601: '7', 9200: '8', 9600: '8.1' });   // 3790 = XP x64(서버 분기가 먼저라 Server 2003 과 섞이지 않는다)
const WIN_LEGACY_NAME = Object.freeze([['windows xp', 'XP'], ['windows vista', 'Vista'], ['windows 7', '7'], ['windows 8.1', '8.1'], ['windows 8', '8']]);
// 시험판 표식 — 함대 최신 마이너 계산에서 뺀다(베타 한 대가 정식판 전체를 '최신 아님' 으로 만들지 않게 · 5축 점검 B-4).
const PRERELEASE_WORDS = Object.freeze([' beta', ' alpha', ' rc', 'preview', 'insider', 'development']);

/** 글자 칸 위생 — 글자가 아니면 null, 앞뒤 공백 · 상한. */
function txt(v) {
  if (typeof v !== 'string') return null;
  const t = v.slice(0, TEXT_MAX * 2).trim();
  return t ? t.slice(0, TEXT_MAX) : null;
}
const isDigit = (c) => c >= 48 && c <= 57;
/** ASCII 만 소문자로 — 길이가 바뀌지 않는다(위치를 계산해 원문을 자르는 곳에서 'İ' 같은 글자가 두 글자로 늘어 위치가 밀리지 않게 · 반증 D10). */
//   5축 점검 C2-1: 모든 글자가 ASCII 면 toLowerCase(빠름 · 길이 그대로), 아닐 때만 한 글자씩(콜백 replace 가 집계 시간을 크게 늘렸다).
const NON_ASCII = /[^\x00-\x7F]/;
const lower = (s) => {
  if (typeof s !== 'string') return '';
  if (!NON_ASCII.test(s)) return s.toLowerCase();
  let out = '';
  for (let i = 0; i < s.length; i += 1) { const c = s.charCodeAt(i); out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : s[i]; }
  return out;
};

/** 글자 안의 첫 숫자 덩어리(점으로 이은) → [정수 …](최대 4개). 한 번 훑는다. 없으면 []. */
export function numParts(s, from = 0) {
  if (typeof s !== 'string') return [];
  const n = Math.min(s.length, TEXT_MAX * 2);
  let i = from;
  while (i < n && !isDigit(s.charCodeAt(i))) i += 1;
  const out = [];
  let cur = '';
  for (; i < n; i += 1) {
    const c = s.charCodeAt(i);
    if (isDigit(c)) { if (cur.length < 9) cur += s[i]; continue; }
    if (c === 46 && cur && out.length < 3 && i + 1 < n && isDigit(s.charCodeAt(i + 1))) { out.push(Number(cur)); cur = ''; continue; }
    break;
  }
  if (cur) out.push(Number(cur));
  return out.slice(0, 4);
}

/** 글자 안의 첫 숫자 덩어리 원문('22.04.4' · '7.9.2009' · '22.03' — 앞자리 0 을 지키려고 글자 그대로). 없으면 null. */
export function numText(s) {
  if (typeof s !== 'string' || !numParts(s).length) return null;
  const n = Math.min(s.length, TEXT_MAX * 2);
  let i = 0;
  while (i < n && !isDigit(s.charCodeAt(i))) i += 1;
  let j = i;
  let parts = 1;
  while (j < n) {
    const c = s.charCodeAt(j);
    if (isDigit(c)) { j += 1; continue; }
    if (c === 46 && parts < 4 && j + 1 < n && isDigit(s.charCodeAt(j + 1))) { parts += 1; j += 1; continue; }
    break;
  }
  return s.slice(i, j).slice(0, 32);
}

/** 'SP4' · '-SP4' · '_sp4' 의 서비스 팩 번호 — 글자 앞이 글자가 아니고 뒤가 숫자일 때만. 없으면 null. */
export function spOf(s) {
  if (typeof s !== 'string') return null;
  const low = lower(s.slice(0, TEXT_MAX));
  for (let i = 0; i + 2 < low.length; i += 1) {
    if (low[i] !== 's' || low[i + 1] !== 'p' || !isDigit(low.charCodeAt(i + 2))) continue;
    const prev = i === 0 ? ' ' : low[i - 1];
    if ((prev >= 'a' && prev <= 'z')) continue;
    return numParts(low, i + 2)[0] ?? null;
  }
  return null;
}

/** 이름 → 종류 키(앞머리). 맞는 앞머리가 없으면 undefined, '그 종류가 아닌 다른 제품' 이면 null. */
function kindOfName(name) {
  if (!name) return undefined;
  const low = lower(name);
  for (const [p, k] of NAME_PREFIX) if (low.startsWith(p)) return k;
  return undefined;
}
/** cpe:/o:vendor:product:… · cpe:2.3:o:vendor:product:… → 종류. */
function kindOfCpe(cpe) {
  if (!cpe) return undefined;
  const parts = lower(cpe).split(':', 7);
  const at = parts[0] === 'cpe' && parts[1] === '2.3' ? 3 : 2;
  const key = parts[at] && parts[at + 1] ? `${parts[at]}:${parts[at + 1]}` : '';
  return Object.hasOwn(CPE_KIND, key) ? CPE_KIND[key] : undefined;
}
/**
 * 종류 정하기 — 배포판 칸 · 보고된 이름 · CPE 순. 둘 중 하나라도 '다른 제품'(null)이면 null.
 * 옛 Tools(LSB 경로)는 배포판 칸에 'CentOS' 만 싣고 이름에 'CentOS Stream' 을 싣는다 — 이름이 더 구체적이면 이름이 이긴다(5축 점검 A-5).
 */
function decideKind(dname, pretty, cpe) {
  const kd = kindOfName(dname);
  const kp = kindOfName(pretty);
  if (kd === null || kp === null) return null;
  if (kd === 'centos' && kp === 'centos-stream') return kp;
  return kd ?? kp ?? kindOfCpe(cpe) ?? null;
}

/** 보고된 배포판 이름에서 뒤의 버전 · 'LTS' · 쉼표 · 괄호를 뗀 이름(모르는 배포판을 '보고된 이름 그대로' 셀 때 — 'Kylin Linux 10 SP2' → 'Kylin Linux'). */
export function baseName(name) {
  const s = txt(name);
  if (!s) return null;
  const out = [];
  for (const w0 of s.split(' ')) {
    if (!w0) continue;
    const w = w0.endsWith(',') ? w0.slice(0, -1) : w0;
    if (!w || isDigit(w.charCodeAt(0)) || /^(lts|sp\d*|release|\(.*)$/i.test(w.slice(0, 16)) || /^v\d+\.\d/.test(w.slice(0, 16))) break;   // 'v3.19'(Alpine — 소문자 v · 점) 같은 판 표기도 이름이 아니다(반증 D B6 덧붙임 · 'V10'(Kylin 세대 이름)은 남긴다 — 2단계 결정)
    out.push(w);
    if (w0.endsWith(',')) break;
  }
  return out.length ? out.join(' ') : s;
}
/** 쉼표 · 여는 괄호 앞까지(모르는 Windows 이름 — 'Windows XP Professional, 32-bit (…)' → 'Windows XP Professional'). */
function headOf(s) {
  if (!s) return null;
  const cut = s.search(/[,(]/);
  const h = (cut >= 0 ? s.slice(0, cut) : s).trim();
  return h ? h.slice(0, 64) : null;
}

/** Windows 빌드 · 패치 — buildNumber 칸 → kernelVersion('17763.2931') → 보고된 이름의 'Build 17763.2931'. */
function winBuild(d, pretty) {
  const b = numParts(txt(d.buildNumber) || '');
  const k = numParts(txt(d.kernelVersion) || '');
  let build = b.length === 1 && b[0] >= 1000 ? b[0] : null;
  let patch = null;
  if (k.length >= 1 && k[0] >= 1000 && (build == null || k[0] === build)) { build = k[0]; patch = k.length >= 2 ? k[1] : null; }
  if (build == null && pretty) {
    const at = lower(pretty).indexOf('build ');
    if (at >= 0) { const p = numParts(pretty, at + 6); if (p[0] >= 1000) { build = p[0]; patch = p.length >= 2 ? p[1] : null; } }
  }
  return { build, patch };
}

/** 이름에서 제품 글자(예 'windows 10') 뒤 · 쉼표와 괄호 앞을 에디션으로. 제품 글자가 없으면 null. */
function editionAfter(pretty, token) {
  const low = lower(pretty);
  const at = low.indexOf(token);
  if (at < 0) return null;
  const rest = headOf(pretty.slice(at + token.length)) || '';
  return rest ? rest.slice(0, 48) : null;
}

/** 상표 기호를 뗀 이름('Windows Server® 2008' · 'Windows Vista (TM)' — 에디션 위치가 어긋나지 않게 · A2-N6). */
function stripMarks(s) {
  return s ? s.replace(/®|™|\((?:R|TM)\)/gi, ' ').replace(/ {2,}/g, ' ').trim() : s;
}
// 클라이언트로 볼 이름 — 이 글자가 없으면(예 'Azure Stack HCI') 빌드가 10240 이상이어도 Windows 10 · 11 로 보지 않는다(A2-N5).
const CLIENT_WORDS = Object.freeze(['windows 10', 'windows 11', 'windows enterprise', 'windows pro', 'windows education', 'windows home', 'windows iot']);

function identifyWindows(d, pretty0) {
  const pretty = stripMarks(pretty0);
  const { build, patch } = winBuild(d, pretty);
  const point = build != null ? (patch != null ? `${build}.${patch}` : String(build)) : null;
  const none = { kind: null, version: null, major: null, minor: null, build, point, edition: null };
  // 보고된 이름이 없으면 서버 · 클라이언트를 가를 수 없다(14393 · 17763 · 26100 은 둘 다 쓰는 빌드) — 종류를 짐작하지 않는다.
  if (!pretty) return none;
  const low = lower(pretty);
  if (low.includes('server')) {
    const at = low.indexOf('server');
    const y = numParts(pretty, at + 6)[0];
    const yNear = y >= 2000 && y <= 2099 && low.indexOf(String(y), at) - at <= 8 ? y : null;   // 'Server 2019' 처럼 바로 뒤의 연도만(빌드 번호를 연도로 읽지 않게)
    let release = build != null && Object.hasOwn(WIN_SERVER_BUILD, build) ? WIN_SERVER_BUILD[build] : null;
    if (build != null && Object.hasOwn(WIN_SERVER_SAC_BUILD, build)) {
      const sacMark = low.includes('version ') || low.includes('semi-annual');
      if (!WIN_SERVER_SHARED_BUILD.has(build)) release = WIN_SERVER_SAC_BUILD[build];   // SAC · 연간 채널 전용 빌드 — 이름의 연도보다 빌드(반증 2회차 N1)
      else if (sacMark) release = WIN_SERVER_SAC_BUILD[build];                         // LTSC 와 같이 쓰는 빌드는 SAC 표식이 있을 때만
      else if (yNear == null) release = null;                                          // 연도도 표식도 없으면 판을 짐작하지 않는다(판정 보류)
    }
    if (!release && yNear != null) release = `${yNear}${low.includes(' r2') ? ' R2' : ''}`;   // 빌드가 없거나 표에 없을 때만 이름의 연도(빌드가 이긴다 — 이름은 게스트가 고칠 수 있다)
    // 에디션: 'server' · 연도 · 'R2' 뒤(빌드로 정한 릴리스와 이름의 연도가 달라도 — 5축 점검 A-6).
    let ed = headOf(pretty.slice(at + 6)) || '';
    if (yNear != null) ed = ed.replace(String(yNear), '').trim();
    if (lower(ed).startsWith('r2')) ed = ed.slice(2).trim();
    const sac = typeof release === 'string' && /^(SAC|AC) /.test(release);
    return { kind: 'windows-server', version: release, major: release && !sac ? Number(release.slice(0, 4)) : null, minor: null, build, point, edition: ed ? ed.slice(0, 48) : null };
  }
  // 옛 클라이언트(XP ~ 8.1) — 빌드가 먼저, 없으면 이름.
  let legacy = build != null && build < 10000 && Object.hasOwn(WIN_LEGACY_BUILD, build) ? WIN_LEGACY_BUILD[build] : null;
  if (!legacy && build == null) for (const [tok, v] of WIN_LEGACY_NAME) if (low.includes(tok)) { legacy = v; break; }
  if (legacy) {
    const tok = WIN_LEGACY_NAME.find(([, v]) => v === legacy)[0];
    return { kind: 'windows-legacy', version: legacy, major: null, minor: null, build, point, edition: editionAfter(pretty, tok) };
  }
  if (!CLIENT_WORDS.some((w) => low.includes(w))) return { ...none, kindName: headOf(pretty) };
  const isLtsc = low.includes('ltsc') || low.includes('ltsb');
  const is11 = build != null ? build >= 22000 : low.includes('windows 11');
  const is10 = !is11 && (build != null ? build >= 10240 : low.includes('windows 10'));
  if (!is10 && !is11) return { ...none, kindName: headOf(pretty) };
  const kind = is11 ? 'windows-11' : 'windows-10';
  const map = is11 ? WIN11_BUILD : WIN10_BUILD;
  let version = null;
  if (build != null) version = isLtsc ? (Object.hasOwn(WIN_LTSC_BUILD, build) ? WIN_LTSC_BUILD[build] : null) : (Object.hasOwn(map, build) ? map[build] : null);
  // 에디션은 이름에 **실제로 있는** 제품 글자 뒤에서 — 빌드로 11 이 된 'Windows 10 Enterprise …' 의 Enterprise 를 버리지 않는다(5축 점검 A-1 · B-2).
  const edition = editionAfter(pretty, 'windows 11') ?? editionAfter(pretty, 'windows 10') ?? null;
  // LTSC 와 같이 쓰는 빌드(1809 = LTSC 2019 · 21H2 = LTSC 2021 …) — open-vm-tools 이름 표에는 'LTSC' 글자가 없어(반증 3회차 R2) 이름에 표식이 없으면
  //   LTSC 일 수도 있다. 판정은 osLifecycle 이 두 갈래를 비교해 정한다(갈리면 보류 — 서버 17763 과 같은 원칙).
  const ltscCandidate = !isLtsc && build != null && Object.hasOwn(WIN_LTSC_BUILD, build) ? WIN_LTSC_BUILD[build] : null;
  return { kind, version, major: is11 ? 11 : 10, minor: null, build, point, edition, ltsc: isLtsc, ...(ltscCandidate ? { ltscCandidate } : {}) };
}

/** 리눅스 버전 행. nums = 보고된 버전 숫자 [major, minor, patch]. */
function linuxVersion(kind, nums, srcs) {
  const [major = null, minor = null, patch = null] = nums;
  const unit = OS_KINDS[kind]?.unit;
  if (major == null) return { version: null, major: null, minor: null };
  if (unit === 'minor') return { version: minor != null ? `${major}.${minor}` : String(major), major, minor };
  if (unit === 'major') return { version: String(major), major, minor };
  if (unit === 'majorMinor') return { version: `${major}.${minor ?? 0}`, major, minor: minor ?? 0 };
  if (unit === 'sp') {
    // SLES 16 부터는 서비스 팩이 아니라 16.0 · 16.1 소수 판이다(반증 D9).
    if (major >= 16) return { version: `${major}.${minor ?? 0}`, major, minor: minor ?? 0 };
    // SLES 15 이하 — distroVersion '15.4' 이 15 SP4(실측). 'SP4' · '15-SP4' 표기가 있으면 그것이 이긴다.
    let sp = minor;
    for (const s of srcs) { const v = spOf(s); if (v != null) { sp = v; break; } }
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
 * 판정 기억의 열쇠 — identifyOs 가 읽는 보고 칸 **전부**(osProbe.js 가 같은 보고를 한 번만 판정할 때). 판정이 읽는 칸을 늘리면 이 함수도 함께 늘린다 —
 * 시험(realOs362 I9)이 이 파일의 `detail.<칸>` · `d.<칸>` 읽기와 이 열쇠를 대조한다(시험 축 2회차 — 열쇠에서 kernelVersion 을 빼도 시험이 통과했다).
 */
export function identityInputKey(d) {
  if (!d || typeof d !== 'object') return 'null';
  return JSON.stringify([d.familyName, d.distroName, d.distroVersion, d.prettyName, d.kernelVersion, d.buildNumber, d.cpeString]);
}

/**
 * Tools 보고(detailed) → 판정. 보고가 없으면 null.
 * @returns {{ kind:string|null, kindName:string, family:'linux'|'windows'|null, version:string|null, major:number|null, minor:number|null,
 *            point:string|null, build:number|null, edition:string|null, ltsc?:boolean, elsKernel:boolean, prerelease:boolean, reported:string }}
 */
export function identifyOs(detail) {
  if (!detail || typeof detail !== 'object') return null;
  const pretty = txt(detail.prettyName);
  const dname = txt(detail.distroName);
  const fam = lower(txt(detail.familyName) || '');
  const kernel = txt(detail.kernelVersion);
  const kernelLow = lower(kernel || '');
  // 연장 지원 커널(TuxCare ELS 등 — 실측 '…el9_2.tuxcare.7.els15…'): 마이너 · 주 버전만 보고 '지원 종료' 라 단정하지 않는다.
  const elsKernel = kernelLow.includes('tuxcare') || kernelLow.includes('.els');
  const prettyLow = lower(pretty || '');
  const prerelease = PRERELEASE_WORDS.some((w) => prettyLow.includes(w));
  const reported = pretty || [dname || txt(detail.familyName), txt(detail.distroVersion)].filter(Boolean).join(' ') || '(이름 없는 보고)';
  const isWin = fam === 'windows' || lower(dname || '').startsWith('windows') || prettyLow.startsWith('windows') || prettyLow.startsWith('microsoft windows');
  if (isWin) {
    const w = identifyWindows(detail, pretty);
    return {
      kind: w.kind, kindName: w.kind ? OS_KINDS[w.kind].name : (w.kindName || headOf(pretty) || 'Windows'), family: 'windows',
      // 모르는 Windows 는 빌드를 버전 칸에(분류하지 못한 이름이 빌드로 갈리게 — 5축 점검 C-2 · A-4).
      version: w.kind ? w.version : (w.build != null ? String(w.build) : null), major: w.major, minor: w.minor, point: w.point, build: w.build, edition: w.edition,
      ...(w.ltsc ? { ltsc: true } : {}), ...(w.ltscCandidate ? { ltscCandidate: w.ltscCandidate } : {}), elsKernel: false, prerelease, reported,
    };
  }
  const kind = decideKind(dname, pretty, txt(detail.cpeString));
  const vtext = txt(detail.distroVersion);
  // 버전 숫자: distroVersion → 보고된 이름 → 배포판 이름 순(Ubuntu 는 distroName 에 '22.04.4' 가 섞여 오기도 한다 — 실측).
  //   버전 칸이 주 버전뿐('9')이고 이름이 같은 주 버전의 마이너('Rocky Linux 9.4')를 말하면 이름을 쓴다(5축 점검 B-12 — 마이너 모름이 됐다).
  let nums = numParts(vtext || '');
  const pn = numParts(pretty || '');
  if (!nums.length) nums = pn.length ? pn : numParts(dname || '');
  else if (nums.length === 1 && pn.length >= 2 && pn[0] === nums[0]) nums = pn;
  // 포인트 릴리스(행을 가르지 않는 세부): Ubuntu '22.04.4' · CentOS '7.9.2009' — 버전 · 이름 · 배포판 이름 중 점이 가장 많은 숫자 덩어리(글자 그대로).
  let point = null;
  for (const src of [vtext, pretty, dname]) {
    const p = numParts(src || '');
    if (!p.length || p[0] !== nums[0]) continue;
    if (point == null || p.length > numParts(point).length) point = numText(src);
  }
  if (!kind) {
    return {
      kind: null, kindName: baseName(dname) || baseName(pretty) || '(이름 없는 보고)', family: fam === 'linux' ? 'linux' : null,
      // 모르는 배포판의 버전은 보고 글자 그대로('22.03' 을 '22.3' 으로 바꾸지 않는다 — 5축 점검 D-5).
      version: (numParts(vtext || '').length >= nums.length ? numText(vtext || '') : null) || numText(pretty || '') || numText(vtext || '') || null,
      major: nums[0] ?? null, minor: nums[1] ?? null, point, build: null, edition: null, elsKernel, prerelease, reported,
    };
  }
  const v = linuxVersion(kind, nums, [pretty, vtext, dname]);
  return { kind, kindName: OS_KINDS[kind].name, family: OS_KINDS[kind].family, version: v.version, major: v.major, minor: v.minor, point, build: null, edition: null, elsKernel, prerelease, reported };
}

/* ------------------------------ vCenter 설정값(guestFullName) ------------------------------ */

/**
 * vCenter 에 설정된 게스트 OS 유형(summary.config.guestFullName) → { kind, majors?, releases?, minRelease?, compat? }. 못 읽음('unknown' · 빈 값)은 null.
 * 'Other 4.x or later Linux' 같은 일반 리눅스는 kind 'other-linux', 'Other (32-bit)' 는 'other' — 어느 배포판과도 같은 종류가 아니다.
 * vSphere 는 몇 유형을 여러 실제 OS 에 함께 쓴다(5축 점검 A-2): 'Windows Server 2012' = 2012 · 2012 R2, 'Windows 8.x' = 8 · 8.1, 'CentOS N' = CentOS Linux · Stream N.
 */
export function configKindOf(guestFullName) {
  const s0 = txt(guestFullName);
  if (!s0 || lower(s0) === 'unknown') return null;
  // 'Microsoft ' 접두는 있어도 없어도 같다(vCenter 는 붙이고 · 사람이 적은 값 · 데모는 없다).
  const s = lower(s0).startsWith('microsoft ') ? s0.slice(10) : s0;
  const low = lower(s);
  if (low.startsWith('windows server')) {
    const y = numParts(s, 'windows server'.length)[0];
    const yr = y >= 2000 && y <= 2099 ? y : null;
    if (low.includes('or later')) return { kind: 'windows-server', minRelease: yr };
    if (!yr) return { kind: 'windows-server' };
    if (low.includes(' r2')) return { kind: 'windows-server', releases: [`${yr} R2`] };
    // 'Windows Server 2012' 유형은 2012 R2 도 쓴다(vSphere 에 2012 R2 전용 유형이 없다). 2008 R2 는 전용 유형이 있다(A2-N2).
    return { kind: 'windows-server', releases: yr === 2012 ? ['2012', '2012 R2'] : [String(yr)] };
  }
  if (low.startsWith('windows 11')) return { kind: 'windows-11' };
  if (low.startsWith('windows 10')) return { kind: 'windows-10' };
  if (low.startsWith('windows 8')) return { kind: 'windows-legacy', releases: ['8', '8.1'] };
  if (low.startsWith('windows 7')) return { kind: 'windows-legacy', releases: ['7'] };
  if (low.startsWith('windows vista')) return { kind: 'windows-legacy', releases: ['Vista'] };
  if (low.startsWith('windows xp')) return { kind: 'windows-legacy', releases: ['XP'] };
  if (low.startsWith('windows')) return { kind: 'windows-other' };
  const withMajors = (kind) => {
    // 'CentOS 4/5/6/7' · 'Red Hat Enterprise Linux 9' — 빗금으로 이은 주 버전 목록. '(64-bit)' 의 64 는 버전이 아니다 — 괄호 앞까지만.
    const paren = s.indexOf('(');
    const head = paren >= 0 ? s.slice(0, paren) : s;
    const majors = [];
    let i = 0;
    while (i < head.length && majors.length < 8) {
      const p = numParts(head, i);
      if (!p.length) break;
      const at = head.indexOf(String(p[0]), i);
      majors.push(p[0]);
      i = at + String(p[0]).length;
      if (head[i] !== '/') break;
    }
    return majors.length ? { kind, majors } : { kind };
  };
  if (low.includes('opensuse')) return withMajors('opensuse-leap');
  if (low.includes('fedora')) return { kind: 'fedora' };
  const k = kindOfName(s) || (low.startsWith('suse linux enterprise') ? 'sles' : undefined);
  if (k) {
    if (low.includes('or later')) return { kind: k };
    return withMajors(k);
  }
  if (low.includes('linux')) return { kind: 'other-linux' };
  return { kind: 'other' };
}

/**
 * 설정값이 실제 OS 와 다른가 — 종류가 다르거나(일반 리눅스 'Other …Linux' · 'Other' 포함) 설정값이 말한 주 버전 · 릴리스와 다르면 true.
 * 설정값을 못 읽었거나, 실제 OS 의 종류를 모르거나, 설정값이 버전을 말하는데 실제 버전을 모르면 null(같다 · 다르다로 단정하지 않는다 — 셀 때 따로 센다).
 */
export function configDiffers(id, cfg) {
  // 판정 코어가 모르는 배포판은 단정하지 않는다(null — '비교 못 함' 으로 센다). v3.73 반증 D 1회차 B6 에서 '이름 있는 Linux + 특정 배포판 설정값 = 다름' 을 넣었다가
  //   2회차 반증으로 되돌렸다: RHCOS(RHEL 설정) · SLED(SUSE 15 설정) · OEL5 redhat-release · 이름이 'Linux' 뿐인 보고가 거짓 '다름' 이 됐다.
  if (!id || !id.kind || !cfg) return null;
  // 'CentOS N' 유형은 CentOS Linux 와 Stream 을 함께 쓴다(vSphere 에 Stream 전용 유형이 없던 판 — 5축 점검 A-2).
  const sameKind = cfg.kind === id.kind || (cfg.kind === 'centos' && id.kind === 'centos-stream');
  if (!sameKind) return true;
  if (Array.isArray(cfg.majors) && cfg.majors.length) return id.major == null ? null : !cfg.majors.includes(id.major);
  // SAC · 연간 채널은 같은 세대의 LTSC 연도로 비교한다(vSphere 에 SAC 전용 유형이 없다 · A2-N3).
  const sacBase = id.kind === 'windows-server' && id.version && Object.hasOwn(WIN_SERVER_SAC_BASE, id.version) ? WIN_SERVER_SAC_BASE[id.version] : null;
  if (Array.isArray(cfg.releases) && cfg.releases.length) {
    if (sacBase != null) return !cfg.releases.includes(String(sacBase));
    return id.version == null ? null : !cfg.releases.includes(id.version);
  }
  if (cfg.minRelease) {
    const y = sacBase ?? id.major;
    if (y == null) return null;   // 버전 모름 — 하한과 비교할 수 없다
    return y < cfg.minRelease;
  }
  return false;
}

/**
 * vCenter 설정값(summary.config.guestFullName)의 종류 이름 — Summary 'vCenter 설정값' 기준 표 · Guest OS 도구 계열 보기가 쓰는 **하나뿐인** 분류(v3.71 실제 OS 4단계 —
 * 예전 routes/api/shared.js osFamily 의 문자열 포함 검사(Windows · RHEL · Ubuntu · CentOS · SUSE · Debian · Other)를 판정 코어로 합쳤다: Rocky · Alma · Oracle · Photon 이
 * 'Other' 로 뭉치고, 'CentOS Stream' 이 CentOS 로 섞였다). 실제 OS 기준과 같은 종류 이름이라 기준을 바꿔도 행이 맞대어진다.
 * 못 읽음('unknown' · 빈 값)은 '미상'(Other 로 뭉치지 않는다).
 */
export function configFamilyName(guestFullName) {
  return configKindName(configKindOf(guestFullName));
}
/** configKindOf 결과 → 종류 이름(한 벌 — Summary '확인 안 됨' 행의 설정값 참고도 이 이름 · v3.71 반증 F: 웹이 따로 매핑해 'windows-other' 가 그대로 보였다). 못 읽음은 '미상'. */
export function configKindName(ck) {
  if (!ck) return '미상';
  if (OS_KINDS[ck.kind]) return OS_KINDS[ck.kind].name;
  if (ck.kind === 'other-linux') return '기타 Linux';
  if (ck.kind === 'windows-other') return '기타 Windows';
  return '기타';
}

/* ------------------------------ 확실한 판정 · 다른 OS(실제 OS 3단계 기록기 · 4단계 집계 공용) ------------------------------ */

const NAMELESS = '(이름 없는 보고)';
const lowerOf = (s) => (typeof s === 'string' ? s.toLowerCase() : '');
/** 버전 행 단위가 마이너(월)까지인 종류 — 마이너를 모르면 확실한 판정이 아니다('9' 는 9.4 인지 9.6 인지 모른다). */
const NEEDS_MINOR = new Set(['minor', 'yymm']);
/**
 * 확실한 판정인가 — 변경 판정의 기준점이 될 수 있는 관측(반증 2회차 재설계).
 *   아니다: 판정 없음 · 이름 없는 보고 · 제품 이름 없는 Windows(서버 · 클라이언트를 가를 수 없다) · 버전 모름 · 마이너 단위 종류인데 마이너 없음 ·
 *           판정 코어가 모르는 종류인데 주 버전 모름.
 *   일부만 읽은 보고(partial)도 위 조건을 채우면 확실하다(칸을 다 읽고 형식 밖 조각만 있는 보고 — 2회차 N1).
 */
export function confidentId(id) {
  if (!id) return false;
  if (!id.kind) {
    if (id.kindName === NAMELESS || id.family === 'windows') return false;
    return id.major != null;
  }
  if (id.version == null) return false;
  const unit = OS_KINDS[id.kind]?.unit;
  if (NEEDS_MINOR.has(unit) && id.minor == null) return false;
  return true;
}
/**
 * 확실한 두 판정이 다른 OS 인가 — 종류 · 버전 행(모르는 종류는 보고된 이름 · 주 · 부) · 에디션(둘 다 알 때만 — Windows 서버 보고 이름에는 에디션이 없는 것이 보통이다).
 * 포인트 · 빌드는 보지 않는다(Windows 누적 업데이트 'Build 17763.1879' · Ubuntu 22.04.4 → 22.04.5 는 같은 OS).
 */
export function differentOs(a, b) {
  if (a.kind !== b.kind) return true;
  if (!a.kind) {
    if (lowerOf(a.kindName) !== lowerOf(b.kindName) || a.major !== b.major) return true;
    return a.minor != null && b.minor != null && a.minor !== b.minor;
  }
  if (a.version !== b.version) return true;
  return !!(a.edition && b.edition && a.edition !== b.edition);
}

/* ------------------------------ 게스트 조회 결과 → 판정 입력(실제 OS 5단계 — 옛 osDetect.classifyOs 를 합쳤다) ------------------------------ */

/**
 * 게스트 조회 결과(osDetect — os-release · redhat-release · lsb · Win32_OperatingSystem)를 Tools 보고와 같은 판정 입력(guestDetailedData 꼴)으로.
 *   os = PRETTY_NAME · Windows 캡션 · 'Windows (build …)'(ver 폴백) · osVersion = VERSION_ID · Windows 버전('10.0.17763') · kernel = uname -sr · Windows BuildNumber.
 *   Windows 빌드는 BuildNumber → 없으면 버전의 세 번째 마디('10.0.17763.1879' → 17763). os-release ID('rhel' · 'ol')는 판정 이름 표에 없는 짧은 표기라 넣지 않는다
 *   (종류는 PRETTY_NAME 으로 — Tools 보고의 prettyName 과 같은 글자).
 * 결과를 못 읽었으면(os 가 빈 칸) null.
 * @param {{ os?:string, osId?:string, osVersion?:string, family?:string, kernel?:string }} rec
 */
export function detailOfGuest(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const os = txt(rec.os);
  if (!os) return null;
  const isWin = lower(`${txt(rec.osId) || ''} ${txt(rec.family) || ''}`).includes('windows') || lower(os).includes('windows');
  if (isWin) {
    const k = numParts(txt(rec.kernel) || '');
    const v = numParts(txt(rec.osVersion) || '');
    const build = k.length === 1 && k[0] >= 1000 ? k[0] : (v.length >= 3 && v[2] >= 1000 ? v[2] : null);
    return { familyName: 'Windows', prettyName: os, buildNumber: build != null ? String(build) : null };
  }
  const kernel = txt(rec.kernel);
  return { familyName: 'Linux', prettyName: os, distroVersion: txt(rec.osVersion), kernelVersion: kernel && lower(kernel).startsWith('linux ') ? kernel.slice(6).trim() || null : kernel };
}

/**
 * 판정 → 이력 판정 열쇠 글('종류|버전 행|에디션' · 모르는 종류는 '?이름|주.부|') — 기록기(osRecorder.idLabel)와 지정 목록(natureView)이 같은 글을 쓴다.
 * @returns {string|null}
 */
export function labelOfIdentity(id) {
  if (!id) return null;
  if (!id.kind) return [`?${id.kindName || ''}`, `${id.major ?? ''}.${id.minor ?? ''}`, ''].join('|');
  return [id.kind, id.version ?? '', id.edition ?? ''].join('|');
}

/** 게스트 조회 결과의 판정(판정 코어 identifyOs 한 벌). 못 읽었으면 null. */
export function identifyGuest(rec) {
  const d = detailOfGuest(rec);
  return d ? identifyOs(d) : null;
}

/** 게스트 조회 결과의 종류 이름(Guest OS 실제 OS 스캔 화면 '계열' 칸 · 계열 분포) — 판정 코어의 종류 이름. 못 읽었으면 ''. */
export function guestKindName(rec) {
  const id = identifyGuest(rec);
  return id ? id.kindName : '';
}
