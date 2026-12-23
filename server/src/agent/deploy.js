/**
 * iDRAC-scan collector agent auto-deploy. The central portal pushes its offline
 * install package to a fresh Rocky 9 host over SSH, runs install.sh, injects the
 * agent settings into portal.env, and (re)starts the service — so a new
 * datacenter agent can be stood up from the portal without manual steps.
 *
 * The SSH user must be root (or passwordless sudo); install.sh requires root.
 */

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, currentVersion } from '../config.js';
import { withSsh } from '../proxy/sshExec.js';
import { sameHostName } from '../util/sameHostName.js';
import { manifestPathForArtifact, artifactVersionOf } from '../upgrade/signature.js'; // 2026-10-09 검토 S-10: 서명 manifest 를 패키지와 함께 보낸다
import { getPackageDir } from '../upgrade/packageSettings.js';
import { cmpVersion, parseVersion } from '../util/cmpVersion.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** 설치 패키지 파일명 규격 — 이 정규식을 만족하는 파일만 배포 대상이 될 수 있다(v2.447 감사 S1). */
const INSTALLER_RE = /^vmware-portal-offline-.*-(el9|cent9)-x64\.tar\.gz$/;

/**
 * 설치 패키지를 찾는 폴더(허용 폴더이기도 하다 — v2.447 S1): 저장소의 download/ · 패키지 저장 경로 · 환경변수 기본 경로.
 * 보안 잔여 11-27 G4 후속(함께 찾은 결함): '패키지 받기'(upgrade/fetchPackage.js downloadPackage)는 **웹에서 바꾼 저장 경로**
 *   (packageSettings.getPackageDir — /dl · 엣지 동기화 · 보유 패키지 목록도 같은 값)에 쓰는데 여기는 config.packages.dir 만 보아,
 *   저장 경로를 바꾼 설치본은 받은 설치 패키지를 배포가 찾지 못하고 옛 것을 골랐다. 환경변수 기본 경로는 그대로 둔다(예전에 거기 둔 파일).
 */
function installerDirs() {
  let webDir = null;
  try { webDir = getPackageDir(); } catch { /* 설정을 못 읽으면 기본 경로만 */ }
  return [...new Set([path.join(ROOT, 'download'), webDir, config.packages?.dir].filter(Boolean))];
}

/** 설치 패키지 이름의 판(못 읽으면 null) — 서명 manifest 를 찾는 판독(upgrade/signature.js artifactVersionOf)과 같은 규칙. */
export function installerVersionOf(name) {
  const base = path.basename(String(name || ''));
  return INSTALLER_RE.test(base) ? artifactVersionOf(base) : null;
}

/** 중앙 판(못 읽으면 null — currentVersion 의 '0.0.0' · 판 꼴이 아닌 글자 포함). */
function centralVersionOrNull(central) {
  const c = String(central ?? '').trim();
  return c && c !== '0.0.0' && parseVersion(c) ? c : null;
}

/**
 * 설치 패키지 판과 중앙(이 포탈) 판의 관계(순수). versionRelation: older | same | newer | unknown.
 * '못 읽은 값은 낮은 판이 아니다' — 이름에서 판을 못 읽거나 중앙 판을 못 읽으면(currentVersion 의 '0.0.0' 포함) unknown(거절하지 않는다).
 */
export function installerVersionCheck(name, central = currentVersion()) {
  const version = installerVersionOf(name);
  const centralVersion = centralVersionOrNull(central);
  const d = version && centralVersion ? cmpVersion(version, centralVersion) : null;
  const versionRelation = d == null ? 'unknown' : d < 0 ? 'older' : d > 0 ? 'newer' : 'same';
  return { version, centralVersion, versionRelation };
}

/**
 * 자동 선택의 등급(순수 — 높을수록 앞): 중앙과 같은 판 4 > 중앙보다 높은 판 3 > 중앙보다 낮은 판 2 > 판을 못 읽는 이름 0. 중앙 판을 모르면 판을 읽은 이름은 모두 1.
 * 반증 3회차 nit(6 — 재현 E7): 예전에는 판이 가장 높은 것을 골라, 중앙 업그레이드를 보류한 동안 받아 둔 새 판으로 엣지가 중앙을 앞질렀다 —
 *   edgeSync 는 'ahead' 엣지를 내리지 않고(upgrade/edgeSync.js), 되돌리려면 지정 경로가 필요했다. 같은 판이 없을 때만 높은 판(그중 중앙에 가장 가까운 것).
 *   낮은 판이라도 판을 읽은 이름이 판을 못 읽는 이름보다 앞이다 — 낮은 판은 SSH 전에 분명한 처방과 함께 거절되지만, 판을 못 읽는 이름은 검사 없이 설치되고
 *   서명 manifest 도 찾지 못한다(upgrade/signature.js manifestPathForArtifact — 판이 없으면 null).
 */
function installerRank(ver, central) {
  if (!ver) return 0;
  if (!central) return 1;
  const d = cmpVersion(ver, central);
  return d === 0 ? 4 : d > 0 ? 3 : 2;
}

/**
 * 자동 선택의 순서(순수 — 앞이면 양수): 등급(installerRank) > 같은 등급 안의 판(높은 판 등급은 낮은 것이, 그 밖은 높은 것이 앞) > 파일 시각(mtime)이 늦은 것 > 이름.
 * 보안 잔여 11-27 G4 후속(반증 2회차 [12] — 재현): 예전에는 mtime 최신만 보았다. 자동 업그레이드는 앱 번들만 남기고 설치 패키지는
 *   수동 '패키지 받기' 로만 들어오므로, 몇 달 전에 받은 옛 설치 패키지(옛 앱 + 보안 하한 미만 Node)나 나중에 다시 받은 옛 판이 골라졌다.
 */
function installerOrder(a, b, central = null) {
  const ra = installerRank(a.ver, central);
  const rb = installerRank(b.ver, central);
  if (ra !== rb) return ra > rb ? 1 : -1;
  if (a.ver && b.ver) { const d = cmpVersion(a.ver, b.ver); if (d) return ra === 3 ? -d : d; }
  if (a.m !== b.m) return a.m > b.m ? 1 : -1;
  return a.name > b.name ? 1 : a.name < b.name ? -1 : 0;
}

/** 설치 패키지로 쓸 수 있는 파일의 조건(화면 · 배포 사유 공용 — 웹 AgentDeploy 의 안내와 같은 글자를 시험이 대조). */
export const INSTALLER_RULE_TEXT = '허용 폴더는 download/ · 에이전트 설치 패키지 자동 다운로드 탭의 저장 경로 · 환경변수 PACKAGE_DIR(없으면 설정 폴더의 packages/) 세 곳이고, 그 안의 일반 파일이며 이름이 vmware-portal-offline-<판>-el9(또는 cent9)-x64.tar.gz 꼴이어야 합니다 — 심볼릭 링크는 링크 이름과 실파일이 모두 이 조건이어야 하며, 자동 선택은 각 폴더 맨 위의 이름만 보므로 하위 폴더의 파일은 지정 경로(또는 맨 위의 링크)로 씁니다';
export const INSTALLER_PATH_REFUSED_TEXT = `지정한 설치 패키지 경로를 쓸 수 없습니다(${INSTALLER_RULE_TEXT}). 경로를 고치거나 비워 자동 선택을 쓰세요.`;

/** 허용 폴더의 실경로(못 읽는 폴더는 뺀다). */
function allowedRealDirs(dirs) {
  const out = [];
  for (const d of dirs) { try { out.push(fs.realpathSync(d)); } catch { /* 없는 폴더 */ } }
  return out;
}

/**
 * 후보 경로를 실경로로 풀어 확인한다(지정 경로 · 자동 선택 공용) — 실경로가 허용 폴더 안이고, **실파일 이름도** 설치 패키지 규칙이며, 일반 파일이어야 한다.
 * 반증 3회차 nit(5 · 7 — 재현 E5 · E8): 예전 자동 선택은 링크를 확인 없이 따랐고 판을 **링크 이름**에서 읽었다 — 이름만 높은 판인 링크가 옛 판 실파일을
 *   가리키면 낮은 판 거절을 비켜 갔고, 규칙에 맞는 이름의 링크가 비밀 파일을 가리키면 그것을 보냈다(지정 경로는 v2.447 S1 부터 실경로를 보았다).
 *   이제 판 · 이름 · 시각은 모두 실파일의 것이고, 돌려주는 경로도 실경로다(서명 manifest 도 실파일 옆에서 같은 이름으로 찾는다).
 * @returns {{ real:string, m:number } | null}
 */
function realInstaller(p, realDirs) {
  let real;
  try { real = fs.realpathSync(p); } catch { return null; }
  if (!INSTALLER_RE.test(path.basename(real))) return null;
  if (!realDirs.some((rd) => real.startsWith(rd + path.sep))) return null;
  let st;
  try { st = fs.statSync(real); } catch { return null; }   // 훑는 사이 지워진 파일 — 그 파일만 건너뛴다
  return st.isFile() ? { real, m: st.mtimeMs } : null;
}

/** Find the best offline installer tarball in download/ or the packages dir (or a given path) — installerOrder 로 가장 앞선 것(실경로). */
export function resolveInstaller(explicit, { central = currentVersion() } = {}) {
  const dirs = installerDirs();
  const realDirs = allowedRealDirs(dirs);
  // v2.447(감사 S1): explicit 경로에 제한이 없어 `installerPath=/etc/vmware-portal/portal.env` 같은
  // 임의 파일을 지정할 수 있었고, deployAgent 가 tar 검증 **전에** SFTP 로 올리므로 그 파일이
  // 공격자 호스트로 그대로 전송됐다(AUTH_SECRET·TOTP·자격증명 유출 → 토큰 위조). 이제
  // ① 파일명이 설치 패키지 규격이어야 하고 ② 실경로가 허용 디렉터리 안이어야 한다(심볼릭 링크 우회 차단).
  // 운영 반증 6회차 범위 밖 관찰(재현): 본문의 installerPath 가 글자가 아닌 참값(숫자 · 배열 · 객체)이면 path.basename 이 TypeError 를 던졌다 —
  //   지정은 했으나 쓸 수 없는 경로로 본다(null → 호출부가 INSTALLER_PATH_REFUSED_TEXT). 거짓값(0 · false · '')은 예전처럼 '지정 없음'.
  if (explicit && typeof explicit !== 'string') return null;
  if (explicit) {
    if (!INSTALLER_RE.test(path.basename(explicit))) return null;
    return realInstaller(explicit, realDirs)?.real || null;
  }
  const c = centralVersionOrNull(central);
  let best = null;
  for (const dir of dirs) {
    let names;
    try { names = fs.readdirSync(dir); } catch { continue; /* dir may not exist */ }
    for (const f of names) {
      if (!INSTALLER_RE.test(f)) continue;
      const r = realInstaller(path.join(dir, f), realDirs);
      if (!r) continue;
      const name = path.basename(r.real);
      const cand = { p: r.real, m: r.m, name, ver: installerVersionOf(name) };
      if (!best || installerOrder(cand, best, c) > 0) best = cand;
    }
  }
  return best ? best.p : null;
}

/**
 * 고른 설치 패키지 + 판 관계(installerVersionCheck). 보안 잔여 11-27 G4 후속: 화면(에이전트 배포 · 대량 배포)이 중앙보다 낮은 판이면
 * 경고하고 '낮은 판 허용' 을 보이게 version · centralVersion · versionRelation 을 싣는다. 구버전 서버는 이 칸이 없다(화면은 판정하지 않는다).
 */
export function installerInfo(explicit) {
  const p = resolveInstaller(explicit);
  if (!p) return { available: false };
  const st = fs.statSync(p);
  const name = path.basename(p);
  return { available: true, path: p, name, sizeBytes: st.size, ...installerVersionCheck(name) };
}

/**
 * 낮은 판 거절 사유(순수 · 화면 문구 규약 — 백틱 · 강조 기호 없음 · 값 인용은 ‘ ’). 화면의 허용 칸 이름('낮은 판 설치 패키지 허용')과 탭 · 칸 이름을 그대로 쓴다.
 * 반증 3회차 must: 지정 경로(대상 편집 · 에이전트 추가 · 대량 배포의 설치 패키지 경로)가 옛 판이면 '패키지 받기' 처방이 듣지 않는다 — 받아도 그 경로는
 *   바뀌지 않는다(재현: 중앙 판을 받은 뒤에도 같은 사유로 거절). 그때는 경로를 비우거나 바꾸라고 말한다.
 */
export function installerOlderReason({ version, centralVersion, explicit = false }) {
  const head = `설치 패키지의 판(${version})이 중앙 판(${centralVersion})보다 낮아 배포하지 않았습니다 — 그대로 설치하면 엣지가 옛 앱과 그 판에 든 Node 런타임으로 내려갑니다`
    + '(자동 업그레이드는 앱만 다시 올리고 Node 런타임은 바꾸지 않습니다). ';
  const fix = explicit
    ? '이 배포는 지정한 설치 패키지 경로의 파일을 그대로 씁니다(자동 선택을 거치지 않아 새로 받은 설치 패키지로 바뀌지 않습니다) — '
      + '‘설치 패키지 경로’ 를 비워(저장된 대상은 대상 편집에서) 자동 선택을 쓰게 하거나 중앙 판 이상의 파일 경로로 바꾼 뒤 다시 배포하세요. '
    : '먼저 설정 › 원격 법인(DC)에 Edge 노드 포탈 설치 › 에이전트 설치 패키지 자동 다운로드에서 중앙 판 이상의 설치 패키지를 받은 뒤 다시 배포하세요. ';
  return head + fix + '일부러 낮은 판으로 설치하려면 ‘낮은 판 설치 패키지 허용’ 을 켜고 다시 실행하세요.';
}

/*
 * v2.599(감사 SEC2599-05 — 기제 재현): 토큰이 든 env 블록을 `exec("printf '%s' '<블록>' >> portal.env")` 로 붙이면
 *   sshd 가 그 문자열을 **셸의 -c 인자**로 넘기므로, 셸이 도는 동안 대상 호스트의 `ps`·`/proc/<pid>/cmdline` 에
 *   CENTRAL_TOKEN·COLLECTOR_TOKEN 이 보인다(로컬에서 같은 `bash -c "printf …"` 로 ps 노출 확인). 같은 withSsh 가
 *   SFTP `writeFile` 을 주므로 블록을 **0600 임시 파일**로 올린 뒤 cat 으로 붙이고 지운다 — 명령 인자에는 경로만 남는다.
 *   임시 파일은 대상 env 파일과 같은 디렉터리(root 소유)에 무작위 이름으로 둔다. 붙이기가 실패해도 지운다.
 */
export async function appendSecretText({ exec, writeFile }, envFile, text) {
  const tmp = `${envFile}.portal-append.${crypto.randomBytes(8).toString('hex')}`;
  try {
    await writeFile(tmp, text, 0o600);
    const r = await exec(`cat '${tmp}' >> '${envFile}'`);
    if (r && r.code !== 0) throw new Error(`${envFile} 에 추가하지 못했습니다: ${String(r.stderr || '').slice(0, 200)}`);
  } finally {
    await exec(`rm -f '${tmp}'`).catch(() => {});
  }
}

/**
 * v2.601(LO2601-01): env 블록 주입 검사 — `rma/deploy.js ENV_INJECT_RE` 와 같은 규칙(형제 누락이었다).
 * 값에 개행·CR·NUL 이 있으면 `AGENT_NAME=edge1\nAUTH_ENABLED=false` 처럼 **원격 portal.env 에 새 키 줄**이 생긴다
 * (CSV 대량 배포에서는 눈으로 확인하기 어렵다). 문제가 있으면 사유 문자열, 없으면 null.
 */
const ENV_INJECT_RE = /[\r\n\0]/;
export function envPairsIssue(pairs) {
  for (const [k, v] of pairs || []) {
    if (ENV_INJECT_RE.test(String(k)) || ENV_INJECT_RE.test(String(v))) {
      return `env 값에 개행·NUL 이 있어 중단했습니다(키 주입 방지): ${String(k).replace(/[\r\n\0]/g, ' ').slice(0, 40)}`;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(k))) return `env 키 형식 오류: ${String(k).replace(/[\r\n\0]/g, ' ').slice(0, 40)}`;
  }
  return null;
}

// 주입할 env 키/값 쌍(빈 값은 제외). 재배포 시 이 키들을 portal.env에서 교체(upsert)한다.
export function envPairs({ agentName, centralUrl, centralToken, collectorToken, collectorDatacenter, scanIntervalMs, autoUpgrade, upgradeIntervalMs, pushInventory, inventoryIntervalMs, gpuGuest, advertiseUrl }, port) {
  const p = [];
  if (port) p.push(['PORT', String(port)]); // 기존 portal.env의 PORT(예: 잘못된 22)도 교체
  // GPU 게스트 수집(또는 사이트 위임)을 하려면 실데이터 수집 모드여야 한다(mock 금지).
  if ((gpuGuest && gpuGuest.enabled) || pushInventory) p.push(['DATA_SOURCE', 'live']);
  if (agentName) p.push(['AGENT_NAME', agentName]);
  if (centralUrl) p.push(['CENTRAL_URL', centralUrl]);
  // 중앙에서 이 엣지에 접근하는 주소(v2.428, 구성도 미스매치 #4) — 중계 엣지의 포워딩 포트(예 http://<A>:4068) 뒤에 있으면 필수.
  if (advertiseUrl) p.push(['EDGE_ADVERTISE_URL', String(advertiseUrl).replace(/\/+$/, '')]);
  if (centralToken) p.push(['CENTRAL_TOKEN', centralToken]);
  if (scanIntervalMs) p.push(['AGENT_SCAN_INTERVAL_MS', String(scanIntervalMs)]);
  if (collectorToken) p.push(['COLLECTOR_TOKEN', collectorToken]);
  if (collectorDatacenter) p.push(['COLLECTOR_DATACENTER', collectorDatacenter]);
  // 사이트 위임 수집: 이 현장 서버가 로컬 vCenter 인벤토리를 중앙으로 push.
  if (pushInventory && centralUrl) {
    p.push(['AGENT_PUSH_INVENTORY', 'true']);
    if (inventoryIntervalMs) p.push(['AGENT_INVENTORY_INTERVAL_MS', String(inventoryIntervalMs)]);
  }
  // 자동 업그레이드(소스 = 현재 포탈의 /dl). 토큰 없이 공개 소스에서 pull.
  if (autoUpgrade && centralUrl) {
    const base = `${String(centralUrl).replace(/\/+$/, '')}/dl`;
    p.push(['UPGRADE_ENABLED', 'true'], ['UPGRADE_AUTO_APPLY', 'true'], ['UPGRADE_REMOTE_BASE', base],
      ['UPGRADE_INSTALL_DIR', '/opt/vmware-portal/app'], ['UPGRADE_PACKAGE_NAME', 'vmware-portal'],
      ['UPGRADE_POLL_INTERVAL_MS', String(upgradeIntervalMs || 3_600_000)]);
  }
  return p;
}

// signal(v2.432): 대량 배포의 노드당 기한/취소가 SSH 세션을 **실제로 끊도록** 넘긴다(v2.417 규약 — 결과만 포기하는 race 금지).
const creds = (t) => ({ host: t.host, port: t.port || 22, username: t.username, password: t.password, privateKey: t.privateKey || undefined, passphrase: t.passphrase || undefined, signal: t.signal });

/**
 * 도는 포탈이 읽는 설정 파일을 통째로 바꾼다 — 같은 폴더의 임시 파일(0600)에 다 쓰고 소유자를 맞춘 뒤 이름만 바꾼다(mv).
 * 디버깅 4회차(재현 — 응답이 800ms 늦은 SFTP): 제자리에 쓰면 약 1.6초 동안 파일이 0바이트다. install.sh 가 포탈을 이미 다시 띄운 뒤라, 그 틈에 포탈이 읽으면 손상으로 보고
 *   원본을 .corrupt.* 로 옮겨 **등록부가 통째로 사라졌다**(12회 중 2회) — 배포는 성공으로 보고됐다. 소유자를 못 바꾸면 포탈(서비스 계정)이 읽지 못하는 파일이 되므로 바꾸지 않고 실패로 알린다.
 */
async function replaceConfigFile({ exec, writeFile }, file, text, owner) {
  const tmp = `${file}.portal-new.${crypto.randomBytes(8).toString('hex')}`;
  try {
    await writeFile(tmp, text, 0o600);
    const r = await exec(`chmod 600 '${tmp}' && chown '${owner}' '${tmp}' && mv -f '${tmp}' '${file}'`);
    if (r?.code !== 0) throw new Error(`엣지의 ${path.basename(file)} 을 바꾸지 못했습니다(예전 파일 그대로): ${String(r?.stderr || '').slice(0, 200)}`);
  } finally {
    await exec(`rm -f '${tmp}'`).catch(() => {});
  }
}

/** SFTP 의 '그런 파일이 없음'(SSH_FX_NO_SUCH_FILE). */
const SFTP_NO_SUCH_FILE = 2;

/**
 * 배포 대상(agent)에 GPU 게스트 수집 설정을 직접 주입한다 — agent 포탈에 따로 로그인해
 * 구성할 필요 없이, vcenters.json(수집할 vCenter)과 gpu-guest.json(게스트 계정/사용)을
 * /etc/vmware-portal 에 써넣는다. 기존 파일이 있으면 같은 vCenter id를 병합한다.
 *   g: { vcenterId, vcenterName, vcenterHost, vcenterUser, vcenterPass, guestUser, guestPass, pollIntervalMs }
 */
async function writeGpuGuestConfig({ exec, readFile, writeFile }, g, { dir = '/etc/vmware-portal', owner = 'vmportal:vmportal' } = {}) {
  if (!g.vcenterId || !g.vcenterHost) return { ok: false, reason: 'vCenter id/host가 필요합니다.' };
  // 못 읽은 것(권한 · 끊김 · 형식 오류)을 '없음' 으로 보지 않는다 — 예전에는 빈 값 위에 이 vCenter 하나만 써서 그 엣지의 나머지 등록 · 게스트 계정을 지웠다. 두 파일을 다 읽은 뒤에만 쓴다.
  const readJson = async (f, okShape) => {
    let t = '';
    try { t = await readFile(`${dir}/${f}`); } catch (e) {
      if (e?.code === SFTP_NO_SUCH_FILE) return {};
      throw new Error(`엣지의 ${f} 을 읽지 못해 바꾸지 않았습니다: ${String(e?.message || e).slice(0, 200)}`);
    }
    if (!String(t || '').trim()) return {};
    let j = null;
    try { j = JSON.parse(t); } catch { j = null; }   // 오류 원문은 파일 조각(비밀번호)을 싣는다 — 옮기지 않는다
    if (!j || typeof j !== 'object' || Array.isArray(j) || !okShape(j)) throw new Error(`엣지의 ${f} 형식이 깨져 있어 바꾸지 않았습니다 — 그 파일을 고치거나 지운 뒤 다시 배포하세요`);
    return j;
  };
  const vcs = await readJson('vcenters.json', (j) => Array.isArray(j.vcenters));
  const gg = await readJson('gpu-guest.json', (j) => j.vcenters == null || (typeof j.vcenters === 'object' && !Array.isArray(j.vcenters)));

  // 1) vcenters.json — agent가 수집할 vCenter(중앙과 동일한 id로). 같은 id면 갱신.
  if (!Array.isArray(vcs.vcenters)) vcs.vcenters = [];
  const host = /^https?:\/\//i.test(g.vcenterHost) ? g.vcenterHost : `https://${String(g.vcenterHost).trim()}`; // 스킴 보강
  const entry = { id: g.vcenterId, name: g.vcenterName || g.vcenterId, host, username: g.vcenterUser || '', password: g.vcenterPass || '', enabled: true };
  const i = vcs.vcenters.findIndex((v) => v && v.id === g.vcenterId);
  if (i >= 0) vcs.vcenters[i] = { ...vcs.vcenters[i], ...entry }; else vcs.vcenters.push(entry);
  await replaceConfigFile({ exec, writeFile }, `${dir}/vcenters.json`, JSON.stringify(vcs, null, 2), owner);

  // 2) gpu-guest.json — 게스트 수집 on + 그 법인 공용 계정.
  gg.enabled = true;
  gg.pollIntervalMs = gg.pollIntervalMs || Number(g.pollIntervalMs) || 60_000;
  gg.concurrency = gg.concurrency || 4;
  gg.timeoutMs = gg.timeoutMs || 20_000;
  gg.maxVmsPerVcenter = gg.maxVmsPerVcenter || 1000;
  gg.vcenters = gg.vcenters || {};
  const prevVms = (gg.vcenters[g.vcenterId] && gg.vcenters[g.vcenterId].vms) || {};
  gg.vcenters[g.vcenterId] = { enabled: true, username: g.guestUser || '', password: g.guestPass || '', vms: prevVms };
  await replaceConfigFile({ exec, writeFile }, `${dir}/gpu-guest.json`, JSON.stringify(gg, null, 2), owner);
  return { ok: true, vcenterId: g.vcenterId, vcenterHost: g.vcenterHost, guestUser: g.guestUser || '' };
}
export { writeGpuGuestConfig as _writeGpuGuestConfigForTest };

// 번들 Node 22는 glibc >= 2.28(EL8/EL9, Rocky/Alma/RHEL 9 등) 필요. 대상 glibc 점검.
const MIN_GLIBC = [2, 28];
async function probeGlibc(exec) {
  // getconf 우선, 실패 시 ldd --version 파싱.
  let out = (await exec('getconf GNU_LIBC_VERSION 2>/dev/null').catch(() => ({ stdout: '' }))).stdout.trim();
  let m = /(\d+)\.(\d+)/.exec(out);
  if (!m) { out = (await exec('ldd --version 2>&1 | head -1').catch(() => ({ stdout: '' }))).stdout.trim(); m = /(\d+)\.(\d+)\s*$/.exec(out) || /(\d+)\.(\d+)/.exec(out); }
  if (!m) return { version: '', ok: null };
  const ver = [Number(m[1]), Number(m[2])];
  const ok = ver[0] > MIN_GLIBC[0] || (ver[0] === MIN_GLIBC[0] && ver[1] >= MIN_GLIBC[1]);
  return { version: `${ver[0]}.${ver[1]}`, ok };
}
const glibcHint = (g) => `대상 호스트의 glibc ${g.version}이(가) 너무 낮습니다. 번들된 Node 22는 glibc ${MIN_GLIBC.join('.')} 이상(Rocky/Alma/RHEL 8·9)이 필요합니다. EL7(CentOS/RHEL 7, glibc 2.17)에서는 동작하지 않습니다 — 에이전트 호스트를 EL8/EL9로 올리거나 EL8/9 호스트를 사용하세요.`;

/** SSH connectivity + prerequisite probe. */
export async function testTarget(target) {
  if (!target?.host || !target?.username) return { ok: false, reason: 'host/username을 입력하세요.' };
  try {
    return await withSsh(creds(target), async ({ exec }) => {
      const os = await exec('cat /etc/os-release 2>/dev/null | grep -E "^PRETTY_NAME" | cut -d= -f2 | tr -d \'"\'');
      const root = await exec('id -u');
      const sysd = await exec('command -v systemctl >/dev/null && echo yes || echo no');
      const glibc = await probeGlibc(exec);
      return {
        ok: true, os: os.stdout.trim(), isRoot: root.stdout.trim() === '0', systemd: sysd.stdout.includes('yes'),
        glibc: glibc.version, glibcOk: glibc.ok,
        warn: glibc.ok === false ? glibcHint(glibc) : undefined,
      };
    });
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

/**
 * 대상 호스트에 root 소유 0700 임시 디렉터리를 만든다(v2.600 SEC2600-01). `mktemp -d` 는 이름을 예측할 수 없고
 * O_EXCL 로 만들어 다른 사용자가 먼저 만들어 둔 경로를 쓸 수 없다. 반환값은 명령에 보간되므로 형식을 검증하고,
 * 소유자(-O)·심링크 아님(! -L)을 한 번 더 확인한다. 실패하면 던진다(고정 경로로 폴백하지 않는다).
 * @param exec  withSsh 의 exec
 * @param prefix [a-z-] 접두
 */
export async function remoteTmpDir(exec, prefix) {
  if (!/^[a-z][a-z-]{0,30}$/.test(prefix)) throw new Error('잘못된 임시 디렉터리 접두');
  const r = await exec(`mktemp -d /tmp/${prefix}.XXXXXXXXXX`);
  const d = String(r?.stdout || '').trim();
  if (r?.code !== 0 || !new RegExp(`^/tmp/${prefix}\\.[A-Za-z0-9]{10}$`).test(d)) {
    throw new Error(`원격 임시 디렉터리를 만들지 못했습니다(mktemp): ${String(r?.stderr || d).slice(0, 200)}`);
  }
  const own = await exec(`test -d ${d} && test ! -L ${d} && test -O ${d} && echo ok`);
  if (String(own?.stdout || '').trim() !== 'ok') throw new Error(`원격 임시 디렉터리 소유자 확인 실패: ${d}`);
  return d;
}

/** Deploy/refresh the agent on the target host. */
export async function deployAgent(target, { installerPath, port: portIn = 4000, allowOlderInstaller = false } = {}) {
  if (!target?.host || !target?.username) return { ok: false, reason: 'host/username을 입력하세요.' };
  // 포탈 포트는 숫자로만 — SSH 명령(install.sh --port, ss grep)에 문자열이 그대로 들어가는 것을 차단(명령 주입 방어심층).
  const port = Number.isInteger(Number(portIn)) && Number(portIn) > 0 && Number(portIn) <= 65535 ? Number(portIn) : 4000;
  // v2.601(LO2601-01): 설치를 시작하기 **전에** 거부한다 — 설치 뒤에 막으면 반쯤 구성된 엣지가 남는다.
  const envIssue = envPairsIssue(envPairs(target, port));
  if (envIssue) return { ok: false, reason: envIssue };
  const installer = resolveInstaller(installerPath);
  // 반증 5회차 nit(N4 — 재현): 경로를 지정했는데 그 경로를 못 쓰면(허용 폴더 밖 · 이름 규칙 밖 · 디렉터리) '경로를 지정하세요' 가 아니라 무엇이 틀렸는지를 말한다.
  if (!installer) return { ok: false, reason: installerPath ? INSTALLER_PATH_REFUSED_TEXT : `설치 패키지(offline tarball)를 찾을 수 없습니다. download/ 에 두거나 경로를 지정하세요(${INSTALLER_RULE_TEXT}).` };
  // 보안 잔여 11-27 G4 후속(반증 2회차 [12]): 중앙보다 낮은 판의 설치 패키지는 **SSH 전에** 거절한다 — 그대로 설치하면 엣지가 옛 앱과
  //   그 판에 든 Node 로 내려가고(install.sh 는 판을 견주지 않는다 · 서명은 같은 키라 옛 패키지도 통과), 자동 업그레이드는 앱만 다시 올린다.
  //   런타임 처방('엣지 배포 다시 실행')을 따른 관리자가 패키지 받기를 빠뜨린 경우가 바로 이 경우다. 경고만으로 두지 않은 근거:
  //   단건 · 저장된 대상 · 전체 배포 · 대량 배포가 모두 이 함수를 지나는데 화면 경고는 대량 배포의 행별 지정 경로 · 저장된 대상의 옛 지정 경로를
  //   보지 못한다. 일부러 낮은 판을 쓰는 정상 경우(배포할 판의 설치 패키지가 저장소에 아직 없는 개발 · 미러 · 되돌리기)는
  //   요청마다 정확히 true 인 allowOlderInstaller 로 연다(결과 · 감사에 남는다). 판단 불가(unknown)는 거절하지 않는다(못 읽은 값은 낮은 판이 아니다).
  const ver = installerVersionCheck(path.basename(installer));
  if (ver.versionRelation === 'older' && allowOlderInstaller !== true) {
    const explicit = !!installerPath;   // resolveInstaller 와 같은 판정(빈 문자열 = 지정 안 함 — 대상 편집에서 경로를 비운 대상) — 지정 경로면 그 경로를 바꾸라는 처방(반증 3회차 must)
    return { ok: false, code: 'installer-older', installer: path.basename(installer), installerVersion: ver.version, centralVersion: ver.centralVersion,
      ...(explicit ? { installerExplicit: true } : {}), reason: installerOlderReason({ ...ver, explicit }) };
  }
  const verTag = { installerVersion: ver.version, centralVersion: ver.centralVersion, ...(ver.versionRelation === 'older' ? { olderInstallerAllowed: true } : {}) };

  let out;
  try {
    out = await withSsh(creds(target), async ({ exec, putFile, readFile, writeFile }) => {
      const idu = await exec('id -u');
      if (idu.stdout.trim() !== '0') return { ok: false, reason: 'install.sh 는 root 권한이 필요합니다. root 계정으로 접속하세요.' };

      // 사전 점검: glibc가 낮으면 설치를 시도하지 않고 명확히 안내(혼란스러운 GLIBC 덤프 방지).
      const glibc = await probeGlibc(exec);
      if (glibc.ok === false) return { ok: false, reason: glibcHint(glibc), glibc: glibc.version };

      // v2.600 SEC2600-01: 고정 /tmp 경로(/tmp/vmportal-agent-deploy)는 대상 호스트의 로컬 사용자가 먼저 만들어 둘 수
      // 있었다 — `rm -rf && mkdir -p` 사이에 그 사용자가 디렉터리를 다시 만들면 root 가 **남의 디렉터리**에 풀고
      // 그 안의 install.sh 를 root 로 실행한다(교체 경합 = root 권한 상승). root 소유 0700 mktemp 디렉터리를 쓴다.
      const tmp = await remoteTmpDir(exec, 'vmportal-agent');
      // 2026-10-09 검토 S-10: 패키지를 **원래 이름**으로 올린다 — 대상의 install.sh(v2.730+)가 서명 manifest 에서
      //   파일 이름으로 항목을 찾는다. 이름 정규식이 셸 안전을 보장한다(아니면 예전 이름 — 그때는 manifest 대조가 실패해 멈춘다).
      const pkgBase = path.basename(installer);
      const remotePkg = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/.test(pkgBase) ? `${tmp}/${pkgBase}` : `${tmp}/pkg.tar.gz`;
      const workDir = `${tmp}/x`;
      try {
      await exec(`mkdir ${workDir}`);
      await putFile(installer, remotePkg);                       // SFTP upload (fastPut)
      // 패키지 폴더에 vmware-portal-<버전>.manifest.json 이 있으면 함께 보내 install.sh 가 서명을 확인하게 한다.
      // 없으면 대상이 v2.730 이상일 때 install.sh 가 사유와 함께 멈추고 그 사유가 배포 결과로 나간다(조용히 통과하지 않는다).
      const manLocal = manifestPathForArtifact(installer);
      let sigArgs = '';
      if (manLocal) {
        const remoteMan = `${tmp}/${path.basename(manLocal)}`;
        await putFile(manLocal, remoteMan);
        sigArgs = ` --package ${remotePkg} --manifest ${remoteMan}`;
      }
      const untar = await exec(`tar xzf ${remotePkg} -C ${workDir}`);
      if (untar.code !== 0) return { ok: false, reason: `압축 해제 실패: ${untar.stderr}` };

      const inst = await exec(`cd ${workDir}/vmware-portal-offline-* && ./install.sh --port ${port}${sigArgs}`);
      if (inst.code !== 0) return { ok: false, reason: `install.sh 실패: ${(inst.stderr || inst.stdout).slice(-500)}` };

      // Inject agent settings into portal.env — upsert(키 교체)로 재배포 시 중복/이전 값 정리.
      const pairs = envPairs(target, port);
      const lateIssue = envPairsIssue(pairs); // 방어심층 — 위 사전 검사와 같은 판정
      if (lateIssue) return { ok: false, reason: lateIssue };
      const delScript = pairs.map(([k]) => `/^${k}=/d`).join(';');
      if (delScript) await exec(`sed -i '${delScript}' /etc/vmware-portal/portal.env 2>/dev/null || true`);
      const block = '\n# --- portal agent (auto-deployed) ---\n' + pairs.map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
      // v2.599(SEC2599-05): 토큰이 든 블록을 명령 인자로 보내지 않는다(대상 호스트 ps 노출) — SFTP 임시 파일로 붙인다.
      await appendSecretText({ exec, writeFile }, '/etc/vmware-portal/portal.env', block);

      // GPU 게스트 수집 자동 구성: agent의 vcenters.json + gpu-guest.json 주입(원격 포탈 로그인 불필요).
      let gpuGuestApplied = null;
      if (target.gpuGuest && target.gpuGuest.enabled) {
        try { gpuGuestApplied = await writeGpuGuestConfig({ exec, readFile, writeFile }, target.gpuGuest); }
        catch (e) { gpuGuestApplied = { ok: false, reason: e.message }; }
      }

      await exec('systemctl restart vmware-portal 2>&1 || true');
      // 첫 기동(Node22 + node:sqlite)이 수 초 걸릴 수 있어 active 될 때까지 폴링(최대 ~30초).
      const activeState = await waitActive(exec, 15, 2);
      const isActive = activeState === 'active';
      let log = '';
      if (!isActive) {
        // 실패 시 서비스 로그를 자동 수집해 포탈에 그대로 보여준다(SSH 재접속 불필요).
        const st = await exec('systemctl status vmware-portal --no-pager -l 2>&1 | head -20').catch(() => ({ stdout: '' }));
        const jc = await exec('journalctl -u vmware-portal --no-pager -n 60 2>&1').catch(() => ({ stdout: '' }));
        const port4000 = await exec(`ss -ltnp 2>/dev/null | grep ":${port} " || true`).catch(() => ({ stdout: '' }));
        log = [st.stdout, '--- journalctl ---', jc.stdout, port4000.stdout ? `--- 포트 ${port} 사용 중 ---\n${port4000.stdout}` : ''].filter(Boolean).join('\n').slice(-4000);
      }
      return {
        ok: isActive,
        active: activeState,
        installer: path.basename(installer),
        glibc: glibc.version,
        gpuGuest: gpuGuestApplied,
        log,
        reason: isActive ? undefined : '서비스가 active 상태가 아닙니다. 아래 로그를 확인하세요.',
      };
      } finally {
        // 성공·실패·조기 반환 모두 임시 디렉터리를 지운다(예전엔 압축 해제·install.sh 실패 시 남았다).
        await exec(`rm -rf ${tmp}`).catch(() => {});
      }
    });
  } catch (err) {
    out = { ok: false, reason: err.message };
  }
  return { ...out, ...verTag };
}

// systemd 서비스가 active 될 때까지 폴링. active면 즉시 반환, 아니면 마지막 상태 반환.
async function waitActive(exec, tries = 15, delaySec = 2, unit = 'vmware-portal') {
  let state = '';
  for (let i = 0; i < tries; i++) {
    state = (await exec(`systemctl is-active ${unit}`).catch(() => ({ stdout: '' }))).stdout.trim();
    if (state === 'active') return 'active';
    if (state === 'failed' && i >= 2) return 'failed'; // 명백 실패면 빨리 종료
    await exec(`sleep ${delaySec}`);
  }
  return state || 'unknown';
}

/**
 * 수집 서버 URL의 포트를 실제로 서비스 중인 systemd 유닛/환경파일을 역추적한다.
 * 같은 호스트에 포탈 인스턴스가 여러 개(예: 기본 4000 + 별도 4001)면 기본 유닛만 고치는 것은
 * 무의미하므로, 리슨 중인 프로세스(pid→unit→EnvironmentFiles) 기준으로 대상을 결정하고,
 * 특정할 수 없으면 추측으로 진행하지 않고 명확한 진단과 함께 실패시킨다(exec 주입 방지 검증 포함).
 */
/** 토큰 동기화 등 env 수정을 허용하는 유닛(순수, v2.428) — 포탈 유닛만. haproxy/nginx/socat 같은 포워더 유닛의 EnvironmentFile 을
 *  건드리고 재시작하면 그 사이트의 포워딩 전부가 순간 단절된다(구성도: Edge DVC 의 :4068 은 haproxy.service 가 리슨). */
export function portalUnitAllowed(unit) {
  // vmware-portal · vmware-portal@inst · vmware-portal-irs(별도 인스턴스 명명) 허용, vmware-portal-rma@x 는 '@' 가 꼬리에 있어 제외.
  return /^vmware-portal([@-][A-Za-z0-9._-]+)?$/.test(String(unit || ''));
}

export async function resolvePortalUnit(exec, urlPort) {
  const def = { unit: 'vmware-portal', envFile: '/etc/vmware-portal/portal.env', note: '' };
  const port = Number(urlPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return def; // 포트 불명 → 기본 인스턴스
  const lsn = (await exec(`ss -ltnp 2>/dev/null | grep -E '[:.]${port}\\s' || true`).catch(() => ({ stdout: '' }))).stdout;
  const pid = /pid=(\d+)/.exec(lsn)?.[1];
  if (!pid) {
    // 리슨 없음: 기본 인스턴스의 PORT와 같으면 '그 서비스가 중지된 상태'로 보고 기본에 적용,
    // 다르면 NAT/다른 장비/별도 인스턴스 중지 가능성 — 엉뚱한 파일을 고치지 않는다.
    const envPort = (await exec(`grep -E '^PORT=' ${def.envFile} 2>/dev/null | tail -1 || true`).catch(() => ({ stdout: '' }))).stdout.trim().replace(/^PORT=/, '');
    if (envPort && Number(envPort) !== port) {
      return { error: `이 호스트에서 :${port} 를 리슨하는 프로세스가 없고, 기본 인스턴스(portal.env)는 PORT=${envPort} 입니다. 수집 서버 URL(:${port})이 포트포워딩(NAT)으로 다른 장비를 가리키거나 별도 인스턴스가 중지된 상태일 수 있습니다 — SSH 대상 호스트/URL을 확인하세요.` };
    }
    return { ...def, note: `:${port} 리슨 프로세스 없음(서비스 중지 추정) — 기본 인스턴스에 적용` };
  }
  const unitRaw = (await exec(`ps -o unit= -p ${pid} 2>/dev/null || true`).catch(() => ({ stdout: '' }))).stdout.trim();
  const unit = /^[A-Za-z0-9@:._-]+\.service$/.test(unitRaw) ? unitRaw.replace(/\.service$/, '') : '';
  if (!unit) return { error: `:${port} 는 systemd 서비스가 아닌 프로세스(pid ${pid})가 서비스 중입니다(docker/수동 실행 등). 자동 토큰 동기화를 적용할 수 없습니다 — 해당 프로세스의 COLLECTOR_TOKEN을 직접 수정하세요.` };
  if (!portalUnitAllowed(unit)) {
    // v2.428: 포워더(haproxy 등)의 EnvironmentFile 에 토큰을 쓰고 재시작하던 사고 차단(구성도 미스매치 #2).
    return { error: `:${port} 를 서비스하는 유닛이 '${unit}' 입니다(포탈이 아닌 포워더/프록시). 이 URL 은 포트포워딩으로 다른 장비(IRS)를 가리키므로 이 호스트의 파일을 고치면 안 됩니다 — 포워딩 대상 장비의 SSH 대상(예: 같은 host 의 :4067)을 지정해 적용하세요.` };
  }
  if (unit === def.unit) return def;
  const ef = (await exec(`systemctl show ${unit} -p EnvironmentFiles 2>/dev/null || true`).catch(() => ({ stdout: '' }))).stdout;
  const m = /EnvironmentFiles=(\S+)/.exec(ef);
  const envFile = m && /^[A-Za-z0-9/._-]+$/.test(m[1]) ? m[1] : '';
  if (!envFile) return { error: `:${port} 를 서비스 중인 유닛(${unit})의 EnvironmentFile을 확인할 수 없습니다.` };
  return { unit, envFile, note: `별도 인스턴스 감지: ${unit} (${envFile})` };
}

/**
 * 토큰 강제 동기화 — 수집 서버 '연결 테스트'가 403(토큰 불일치)일 때, SSH로 엣지의
 * portal.env 에서 COLLECTOR_TOKEN을 중앙 화면의 토큰으로 교체하고 서비스를 재시작한다
 * (재배포 없이 토큰만). urlPort가 있으면 그 포트를 서비스 중인 인스턴스를 역추적해 적용한다.
 * 값은 셸 주입 차단을 위해 문자 집합을 제한한다.
 */
export async function forceCollectorToken(target, token, { urlPort } = {}) {
  if (!target?.host || !target?.username) return { ok: false, reason: 'host/username이 필요합니다.' };
  const tk = String(token || '').trim();
  if (!tk) return { ok: false, reason: '토큰이 비어 있습니다.' };
  if (!/^[A-Za-z0-9._~+/=-]{4,512}$/.test(tk)) return { ok: false, reason: '토큰에 사용할 수 없는 문자가 있습니다(영숫자·._~+/=- 만 허용).' };
  try {
    return await withSsh(creds(target), async ({ exec, writeFile }) => {
      const idu = await exec('id -u');
      if (idu.stdout.trim() !== '0') return { ok: false, reason: 'portal.env 수정에는 root 권한이 필요합니다.' };
      const inst = await resolvePortalUnit(exec, urlPort);
      if (inst.error) return { ok: false, reason: inst.error };
      const { unit, envFile } = inst;
      const envOk = (await exec(`test -f ${envFile} && echo yes || echo no`)).stdout.includes('yes');
      if (!envOk) return { ok: false, reason: `${envFile} 가 없습니다. 이 호스트에 먼저 에이전트를 배포하세요.` };
      await exec(`sed -i '/^COLLECTOR_TOKEN=/d' ${envFile}`);
      // 마지막 줄에 개행이 없어도 앞 줄에 붙지 않도록 선행 개행 포함(빈 줄은 무해).
      // v2.599(SEC2599-05): 토큰을 명령 인자로 보내지 않는다 — SFTP 임시 파일(0600)로 붙인다.
      await appendSecretText({ exec, writeFile }, envFile, `\nCOLLECTOR_TOKEN=${tk}\n`);
      await exec(`systemctl restart ${unit} 2>&1 || true`);
      const state = await waitActive(exec, 15, 2, unit);
      const isActive = state === 'active';
      let log = '';
      if (!isActive) {
        const jc = (await exec(`journalctl -u ${unit} --no-pager -n 40 2>&1`).catch(() => ({ stdout: '' }))).stdout;
        log = jc.slice(-3000);
      }
      return { ok: isActive, active: state, unit, envFile, note: inst.note || '', log, reason: isActive ? undefined : `토큰은 교체됐지만 서비스(${unit}) 상태가 ${state}입니다. 로그를 확인하세요.` };
    });
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

/**
 * v2.776(엣지 개별 토큰 자동 적용 — SSH 통로): 수집 토큰 통로가 안 될 때(옛 판 엣지 등) SSH 로 portal.env 에 개별 central 토큰을 쓰고
 *   서비스를 재시작한다. forceCollectorToken 과 같은 규칙(root · 포탈 유닛만 · 토큰은 SFTP 임시 파일로 — 명령 인자 금지)에 더해:
 *   · 바꾸기 전 portal.env 를 같은 디렉터리에 0600 사본으로 남기고, 쓰기·재시작이 실패하면 그 사본으로 되돌린다.
 *     되돌리기(cp) 자체가 실패하면 `restoreFailed` 로 밝힌다 — '되돌렸다' 고 말하지 않는다(반증 F5).
 *   · v2.776+ 엣지(`edgeNew`)는 AGENT_CENTRAL_TOKEN 만 쓴다(보내는 토큰만). 옛 판·판 모름은 그 키를 읽지 않으므로 CENTRAL_TOKEN 을
 *     바꿔야 하는데, 그 키는 받는 문(config.central.token)이고 EDGE_MODE=all 에서는 EDGE_TOKEN·COLLECTOR_TOKEN 의 기본값이기도 하다
 *     (config.js — 반증 F6). 그래서 **키 이름만**(값은 읽지 않는다) 보고 안전한 구성일 때만 바꾼다:
 *       CENTRAL_TOKEN 줄이 있고, EDGE_MODE=all 이면 COLLECTOR_TOKEN 줄도 있어야 한다(없으면 수집 토큰까지 바뀌어 중앙 pull 이 403).
 *     그 밖(EDGE_TOKEN 만 쓰는 권장 구성 등)은 바꾸지 않고 멈춘다 — '엣지를 v2.776 이상으로 올린 뒤 다시' 를 사유로.
 * @param {object} target 배포 대상(host·username·password|privateKey)
 * @param {string} token  중앙이 방금 발급한 개별 토큰(base64url 43자)
 * @param {{ urlPort?:number, edgeNew?:boolean, onStep?:(key:string, ok:boolean, detail:string)=>void }} [o]
 */
export async function forceAgentCentralToken(target, token, { urlPort, edgeNew = false, onStep = () => {}, agent = target?.agentName || '', expectHostname = '' } = {}) {
  if (!target?.host || !target?.username) return { ok: false, reason: '배포 기록에 host/username 이 없습니다.' };
  const tk = String(token || '');
  if (!/^[A-Za-z0-9_-]{43}$/.test(tk)) return { ok: false, reason: '토큰 형식이 중앙 개별 토큰이 아닙니다.' };
  try {
    return await withSsh(creds(target), ({ exec, writeFile }) => applyAgentCentralTokenOverExec({ exec, writeFile }, tk, { host: target.host, urlPort, edgeNew, onStep, agent, expectHostname }));
  } catch (err) {
    return { ok: false, reason: String(err?.message || err).slice(0, 300) };
  }
}

/** 옛 판 엣지에서 CENTRAL_TOKEN 을 바꿔도 되는가(순수 — 키 이름·EDGE_MODE 값만). @returns {{ ok:boolean, reason?:string }} */
export function oldEdgeEnvDecision(keys, edgeMode) {
  const has = (k) => keys.includes(k);
  if (!has('CENTRAL_TOKEN')) return { ok: false, reason: has('EDGE_TOKEN') ? '이 엣지는 EDGE_TOKEN 으로 중앙에 붙습니다(CENTRAL_TOKEN 없음) — 옛 판은 개별 토큰을 받을 키가 없어, CENTRAL_TOKEN 을 새로 만들면 그 엣지의 /api/central 받는 문이 열립니다. 엣지를 v2.776 이상으로 올린 뒤 다시 실행하세요.' : 'portal.env 에 CENTRAL_TOKEN 이 없습니다 — 엣지를 v2.776 이상으로 올린 뒤 다시 실행하세요.' };
  if (String(edgeMode || '').trim().toLowerCase() === 'all' && !has('COLLECTOR_TOKEN')) return { ok: false, reason: 'EDGE_MODE=all 이고 COLLECTOR_TOKEN 줄이 없어, CENTRAL_TOKEN 을 바꾸면 이 엣지의 수집 토큰도 바뀝니다(중앙 pull 403). 엣지를 v2.776 이상으로 올린 뒤 다시 실행하세요.' };
  return { ok: true };
}

/**
 * v2.777(사용자 구성 '메인 → 엣지1:포워딩 → 엣지2' — SSH 도 엣지1 의 포워딩 포트로 엣지2 에 닿는다): 접속한 장비의 포탈이 **그 엣지**인지
 *   이름으로 확인한다(순수). config.js 와 같은 순서 — AGENT_NAME → COLLECTOR_DATACENTER → hostname. EnvironmentFile 은 같은 키가 여러 번이면
 *   마지막 값이 이긴다. 따옴표는 벗긴다. 포워딩이 바뀌어 엣지1 자신에 붙으면 그 이름은 엣지1 의 것이라 여기서 멈춘다 — 그대로 진행하면
 *   엣지1 의 portal.env 에 엣지2 의 토큰을 쓰고 재시작해 엣지1 이 이름 불일치(403)로 멈춘다.
 */
export function effectiveAgentName(envLines, hostname) {
  const last = (k) => {
    let v = '';
    for (const l of String(envLines || '').split('\n')) {
      const m = new RegExp(`^${k}=(.*)$`).exec(l.trim());
      if (m) v = m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    }
    return v;
  };
  return last('AGENT_NAME') || last('COLLECTOR_DATACENTER') || String(hostname || '').trim();
}

/** SSH 세션 안의 본문(테스트가 가짜 exec·writeFile 로 명령 순서·되돌리기를 본다). 토큰 형식은 호출자가 이미 확인했다. */
export async function applyAgentCentralTokenOverExec({ exec, writeFile }, tk, { host = '', urlPort, edgeNew = false, onStep = () => {}, waitTries = 20, waitDelaySec = 2, agent = '', expectHostname = '' } = {}) {
  const idu = await exec('id -u');
  if (idu.stdout.trim() !== '0') return { ok: false, reason: 'portal.env 수정에는 root 권한이 필요합니다(배포 기록의 SSH 계정).' };
  onStep('ssh', true, `${host} 접속 · root`);
  const inst = await resolvePortalUnit(exec, urlPort);
  if (inst.error) return { ok: false, reason: inst.error };
  const { unit, envFile } = inst;
  const envOk = (await exec(`test -f ${envFile} && echo yes || echo no`)).stdout.includes('yes');
  if (!envOk) return { ok: false, reason: `${envFile} 가 없습니다.` };
  // v2.777: 접속한 장비가 그 엣지인가 — 이름 키 두 개(비밀 아님)와 hostname 만 읽는다. 대상 이름을 모르면 진행하지 않는다.
  if (!agent) return { ok: false, reason: '배포 기록에 엣지 이름(agentName)이 없어 접속한 장비가 그 엣지인지 확인할 수 없습니다 — 배포 기록에 엣지 이름을 넣으세요.' };
  const nameLines = (await exec(`grep -E '^(AGENT_NAME|COLLECTOR_DATACENTER)=' '${envFile}' 2>/dev/null || true`)).stdout;
  const hn = (await exec('hostname 2>/dev/null || true')).stdout;
  const here = effectiveAgentName(nameLines, hn);
  if (!here || here.toLowerCase() !== String(agent).toLowerCase()) {
    const why = `접속한 장비(${host})의 포탈은 '${here || '이름 모름'}' 입니다 — 대상 엣지 '${agent}' 가 아닙니다. SSH 포워딩·배포 기록의 주소·포트를 확인하세요(아무것도 바꾸지 않았습니다).`;
    onStep('identity', false, why);
    return { ok: false, reason: why };
  }
  // v2.777(사용자 요청): 엣지가 pull 로 보고한 호스트 이름(중앙 기록)과 접속한 장비의 hostname 도 대조한다 — 이름 키는 복사된 portal.env 로 같을 수 있다.
  const hnNow = String(hn || '').trim();
  if (expectHostname && sameHostName(hnNow, expectHostname) === false) {
    const why = `접속한 장비(${host})의 호스트 이름 '${hnNow || '모름'}' 이 그 엣지가 보고한 호스트 이름 '${expectHostname}' 과 다릅니다 — 다른 장비에 접속했습니다. SSH 포워딩·배포 기록의 주소·포트를 확인하세요(아무것도 바꾸지 않았습니다).`;
    onStep('identity', false, why);
    return { ok: false, reason: why };
  }
  onStep('identity', true, `접속한 장비 — 포탈 이름 ${here} · 호스트 ${hnNow || '모름'}${expectHostname ? `(엣지가 보고한 ${expectHostname} 과 같음)` : '(엣지가 보고한 호스트 이름 없음 — 이름으로만 확인)'}`);
  let replaceCentral = false;
  if (!edgeNew) {
    // 키 이름만(값은 출력하지 않는다 — grep -o 가 'KEY=' 까지만 낸다) + EDGE_MODE 값(비밀 아님)
    const keys = (await exec(`grep -oE '^(CENTRAL_TOKEN|EDGE_TOKEN|COLLECTOR_TOKEN)=' '${envFile}' 2>/dev/null || true`)).stdout.split('\n').map((x) => x.replace(/=$/, '').trim()).filter(Boolean);
    const mode = (await exec(`grep -E '^EDGE_MODE=' '${envFile}' 2>/dev/null | tail -1 || true`)).stdout.trim().replace(/^EDGE_MODE=/, '');
    const dec = oldEdgeEnvDecision(keys, mode);
    if (!dec.ok) { onStep('inspect', false, dec.reason); return { ok: false, reason: dec.reason }; }
    replaceCentral = true;
    onStep('inspect', true, `옛 판(또는 판 모름) 엣지 — 키 ${keys.join('·')}${mode ? ` · EDGE_MODE=${mode}` : ''} → CENTRAL_TOKEN 도 바꿉니다(그 엣지의 /api/central 받는 문도 이 토큰이 됩니다)`);
  }
  const backup = `${envFile}.bak-token-${Date.now()}`;
  const cp = await exec(`cp -p '${envFile}' '${backup}' && chmod 600 '${backup}'`);
  if (cp && cp.code) return { ok: false, reason: `portal.env 사본을 만들지 못해 중단했습니다: ${String(cp.stderr || '').slice(0, 160)}` };
  onStep('backup', true, `${unit} · ${envFile} → 사본 ${backup}${inst.note ? ` · ${inst.note}` : ''}`);
  /** 사본으로 복구 — 종료 코드까지 본다(반증 F5). */
  const restore = async () => {
    const r = await exec(`cp -p '${backup}' '${envFile}'`).catch((e) => ({ code: 1, stderr: String(e?.message || e) }));
    return !(r && r.code);
  };
  // 지우기·붙이기 도중 실패하면 사본으로 되돌린다 — CENTRAL_TOKEN 줄만 지워진 채 남으면 다음 재시작에 엣지가 중앙에 못 붙는다.
  try {
    const d1 = await exec(`sed -i '/^AGENT_CENTRAL_TOKEN=/d' '${envFile}'`);
    if (d1 && d1.code) throw new Error(`sed 실패: ${String(d1.stderr || '').slice(0, 120)}`);
    let text = `\nAGENT_CENTRAL_TOKEN=${tk}\n`;
    if (replaceCentral) {
      const d2 = await exec(`sed -i '/^CENTRAL_TOKEN=/d' '${envFile}'`);
      if (d2 && d2.code) throw new Error(`sed 실패: ${String(d2.stderr || '').slice(0, 120)}`);
      text += `CENTRAL_TOKEN=${tk}\n`;
    }
    await appendSecretText({ exec, writeFile }, envFile, text);
  } catch (e) {
    const restored = await restore();
    const why = String(e?.message || e).slice(0, 160);
    onStep('write', false, restored ? `기록 실패 — 사본으로 되돌림: ${why}` : `기록 실패 — 사본으로 되돌리기도 실패(직접 복구 필요: ${backup}): ${why}`);
    return restored
      ? { ok: false, reverted: true, unit, envFile, backup, reason: `portal.env 에 쓰지 못해 사본으로 되돌렸습니다(서비스는 재시작하지 않았습니다): ${why}` }
      : { ok: false, restoreFailed: true, unit, envFile, backup, reason: `portal.env 에 쓰지 못했고 사본으로 되돌리지도 못했습니다 — ${envFile} 를 ${backup} 로 직접 복구하세요(서비스는 재시작하지 않았습니다): ${why}` };
  }
  onStep('write', true, replaceCentral ? 'AGENT_CENTRAL_TOKEN·CENTRAL_TOKEN 기록(옛 판 엣지 — CENTRAL_TOKEN 만 읽는다)' : 'AGENT_CENTRAL_TOKEN 기록');
  await exec(`systemctl restart ${unit} 2>&1 || true`);
  const state = await waitActive(exec, waitTries, waitDelaySec, unit);
  if (state === 'active') {
    onStep('restart', true, `${unit} 재시작 · active`);
    return { ok: true, unit, envFile, backup, replaced: replaceCentral };
  }
  // 되돌리기 — 사본으로 복구하고 다시 시작(그 엣지는 예전 토큰으로 돌아간다)
  const jc = (await exec(`journalctl -u ${unit} --no-pager -n 40 2>&1`).catch(() => ({ stdout: '' }))).stdout.slice(-2000);
  const restored = await restore();
  await exec(`systemctl restart ${unit} 2>&1 || true`).catch(() => {});
  const back = await waitActive(exec, waitTries, waitDelaySec, unit);
  onStep('restart', false, restored ? `${unit} 상태 ${state} → 사본으로 되돌리고 다시 시작(${back})` : `${unit} 상태 ${state} → 사본으로 되돌리기 실패(직접 복구 필요: ${backup}) · 다시 시작(${back})`);
  return restored
    ? { ok: false, reverted: true, unit, envFile, backup, log: jc, reason: `재시작 뒤 서비스 상태가 ${state} 였습니다 — portal.env 를 사본으로 되돌렸습니다(되돌린 뒤 ${back}).` }
    : { ok: false, restoreFailed: true, unit, envFile, backup, log: jc, reason: `재시작 뒤 서비스 상태가 ${state} 였고 사본으로 되돌리지도 못했습니다 — ${envFile} 를 ${backup} 로 직접 복구하세요.` };
}

/** 배포 후 에이전트(대상 호스트)의 vmware-portal 서비스 상태를 SSH로 재확인. */
export async function checkAgentStatus(target) {
  if (!target?.host || !target?.username) return { ok: false, reason: 'host/username이 필요합니다.' };
  try {
    return await withSsh(creds(target), async ({ exec }) => {
      const active = (await exec('systemctl is-active vmware-portal 2>&1').catch(() => ({ stdout: '' }))).stdout.trim();
      const isActive = active === 'active';
      const sub = (await exec('systemctl show vmware-portal -p SubState,ActiveEnterTimestamp,MainPID 2>/dev/null').catch(() => ({ stdout: '' }))).stdout.trim().replace(/\n/g, ' · ');
      const ver = (await exec('cat /etc/vmware-portal/VERSION 2>/dev/null || cat /opt/vmware-portal/app/VERSION 2>/dev/null || true').catch(() => ({ stdout: '' }))).stdout.trim();

      // GPU 게스트(패스쓰루) 수집 상태 — 에이전트의 gpu-guest.json 존재/활성 + 최근 [gpu-guest] 로그(수집/push 시각).
      const ggMtime = (await exec("stat -c '%Y' /etc/vmware-portal/gpu-guest.json 2>/dev/null || echo 0").catch(() => ({ stdout: '0' }))).stdout.trim();
      const ggEnabled = (await exec("grep -Eo '\"enabled\"[[:space:]]*:[[:space:]]*true' /etc/vmware-portal/gpu-guest.json 2>/dev/null | head -1 || true").catch(() => ({ stdout: '' }))).stdout.trim();
      const ggLog = (await exec("journalctl -u vmware-portal --no-pager -n 800 2>/dev/null | grep -F '[gpu-guest]' | tail -3 || true").catch(() => ({ stdout: '' }))).stdout.trim();
      const ggConfigured = ggMtime && ggMtime !== '0';
      const gpuGuest = {
        configured: !!ggConfigured,
        enabled: !!ggEnabled,
        configMtime: ggConfigured ? Number(ggMtime) * 1000 : null,
        recentLog: ggLog || '',
      };

      let log = '';
      if (!isActive) {
        const jc = (await exec('journalctl -u vmware-portal --no-pager -n 60 2>&1').catch(() => ({ stdout: '' }))).stdout;
        const st = (await exec('systemctl status vmware-portal --no-pager -l 2>&1 | head -20').catch(() => ({ stdout: '' }))).stdout;
        log = [st, '--- journalctl ---', jc].filter(Boolean).join('\n').slice(-4000);
      }
      return { ok: isActive, active, version: ver || undefined, detail: sub, gpuGuest, log, reason: isActive ? undefined : `서비스 상태: ${active}` };
    });
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}
