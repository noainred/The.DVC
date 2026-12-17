/**
 * ossec/mode.js — 보안 서비스를 **어떤 길로 쓰나**(v3.78 · 2026-12-04 사용자 결정 '격리 단위 하나').
 *
 * 운영에서 보안 서비스는 **install.sh 가 깐 격리 단위**(`vmware-portal-sec.service` — 포탈과 다른 OS 계정 · 설정 폴더 가림 ·
 * 읽기 전용 · 네트워크 없음) 하나뿐이다. 포탈의 자식으로 띄우는 길은 **개발 · 데모(데이터 원천 mock)** 에만 남긴다 —
 * 예전 안(자동 업그레이드만 받은 서버 · Windows 는 자식)은 격리가 없는 길이 운영에 섞이고, 두 길의 폴더 · 계정 · 옮기기가
 * 엇갈리는 결함이 점검 회차마다 새로 나왔다(설계 README §5-14 '1차 구현에서 달라진 것').
 *
 *  systemd       : 포탈 단위에 `OSSEC_SERVICE=systemd` + 절대 경로 `OSSEC_DIR`(install.sh 가 두 단위에 같은 값을 싣는다) · 데이터 원천 live.
 *  child         : 데이터 원천이 지금 mock 이면 **단위가 있어도** 자식(CONFIG_DIR/ossec 의 데모 전용 DB) — 데모 회차가 운영 보안 DB 에 합성 결과를
 *                  쓰고 진짜 대상을 '점검 범위 밖' 으로 바꾸던 것(반증 3 · 5축 D1 재현 — 단위 우선이던 처음 판)을 막는다. 실행 중 live 로 바꾸면
 *                  **그 호출부터** 쓰지 않는다(매 호출 판정 · 회차는 시작 때의 길에 묶인다 — runner.js expectMode).
 *  off           : `OSSEC_SERVICE=off`(데모여도).
 *  not-installed : 그 밖 — 점검을 돌리지 않고 화면이 설치(install.sh 를 root 로 한 번)를 안내한다.
 *                  reason: 'no-unit'(Linux · 단위 없음) · 'windows'(이 판은 Linux 단위만 — Windows 면 단위 줄이 있어도 이 사유) ·
 *                  'unit-env'(Linux 인데 단위 줄이 반쪽 — OSSEC_DIR 없음 · 상대 경로).
 *
 * 보안 서비스 폴더(소켓 · 토큰 · DB)도 길이 정한다(`ossecDirFor`): systemd 는 단위의 OSSEC_DIR, child 는 CONFIG_DIR/ossec.
 * 자식에는 OSSEC_DIR 을 넘기지 않으므로(supervisor childEnv) 포탈이 OSSEC_DIR 을 들고 있어도 데모에서 두 쪽이 어긋나지 않는다.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMockMode } from '../mock/demo/flags.js';
import { readAppVersion } from './appVersion.js';

export const SEC_UNIT = 'vmware-portal-sec.service';
export const MODES = Object.freeze(['systemd', 'child', 'off', 'not-installed']);

let override = null;
/** 시험 전용 — 판정을 바꾼다(null 이면 원래대로). */
export function _setOssecModeForTest(fn = null) { override = typeof fn === 'function' ? fn : null; }

/**
 * 지금의 길. 순수 판정(입력만 본다) — 호출부는 매번 부른다(데이터 원천은 실행 중에 바뀐다).
 * @returns {{ mode: 'systemd'|'child'|'off'|'not-installed', reason: string }}
 */
export function ossecMode({ env = process.env, mock, platform = process.platform } = {}) {
  if (override) return override({ env, mock, platform });
  const v = String(env.OSSEC_SERVICE || '').trim().toLowerCase();
  if (v === 'off') return { mode: 'off', reason: 'off' };
  if (mock ?? isMockMode()) return { mode: 'child', reason: 'demo' };
  if (platform === 'win32') return { mode: 'not-installed', reason: 'windows' };
  if (v === 'systemd') {
    if (typeof env.OSSEC_DIR === 'string' && path.isAbsolute(env.OSSEC_DIR)) return { mode: 'systemd', reason: '' };
    return { mode: 'not-installed', reason: 'unit-env' };
  }
  return { mode: 'not-installed', reason: 'no-unit' };
}

/** 길에 맞는 보안 서비스 폴더 — 쓸 수 없는 길이면 null. */
export function ossecDirFor(m, configDir, env = process.env) {
  if (m?.mode === 'systemd') return env.OSSEC_DIR;
  if (m?.mode === 'child') return path.join(configDir, 'ossec');
  return null;
}

/* ── 설치 안내(관리자 판본에만 싣는다 — 경로 · 계정 이름) ───────────────────────────────── */
const INSTALL_DEFAULT = Object.freeze({ prefix: '/opt/vmware-portal', user: 'vmportal', configDir: '/etc/vmware-portal', port: 4000 });
/** install.sh vp_check_user 와 같은 규칙 — 이 규칙 밖의 이름이면 명령을 만들지 않는다(install.sh 가 거부할 명령을 보이지 않게 · 5축 D10). */
const INSTALL_USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
/** 보안 서비스 계정 이름(install.sh · vmware-portal-sec.service) — 포탈 계정이 이 이름이면 install.sh 가 보안 단위를 깔지 않는다(포탈과 다른 계정이어야 한다 · 점검 F4). */
export const SEC_USER = 'vmportal-sec';
/**
 * install.sh `vp_check_prefix` 와 같은 규칙(점검 R15 — 어긋나면 install.sh 가 거부할 명령을 보였다): 영문 · 숫자 · . _ - / 만 쓴 절대 경로 · '..' · '.' 조각 불가 ·
 * 시스템 최상위 폴더 자체 불가 · bin/boot/dev/etc/lib…/proc/root/run/sbin/sys/snap/lost+found 아래 불가 · usr/var/home 바로 아래(공용 폴더) 불가.
 * 시험(`ossecDbg1R`)이 install.sh 의 함수를 같은 입력으로 돌려 대조한다.
 * 두 표의 'lost+found' 는 닿지 않는 항목이다 — '+' 가 앞의 글자 규칙에서 먼저 거부된다(2회차 D3). install.sh 의 case 문에도 같은 항목이 있어
 * 줄마다 대조하기 쉽게 그대로 둔다(지워도 결과는 같다 — 대조 시험이 '/lost+found/x' 를 둘 다 거부함을 고정).
 */
const PREFIX_TOP_SYS = new Set(['', 'bin', 'boot', 'dev', 'etc', 'lib', 'lib32', 'lib64', 'libx32', 'proc', 'root', 'run', 'sbin', 'sys', 'usr', 'var', 'home', 'opt', 'srv', 'tmp', 'mnt', 'media', 'snap', 'lost+found']);
const PREFIX_TOP_DENY = new Set(['bin', 'boot', 'dev', 'etc', 'lib', 'lib32', 'lib64', 'libx32', 'proc', 'root', 'run', 'sbin', 'sys', 'snap', 'lost+found']);
export function installPrefixOk(v) {
  const raw = String(v ?? '');
  if (!/^\/[A-Za-z0-9._/-]+$/.test(raw) || /(^|\/)\.\.(\/|$)/.test(raw)) return false;
  let p = raw.replace(/\/{2,}/g, '/');
  while (p.endsWith('/') && p !== '/') p = p.slice(0, -1);
  if (/(^|\/)\.(\/|$)/.test(p)) return false;
  const top = p.slice(1).split('/')[0];
  const rest = p.slice(1 + top.length);
  if (!PREFIX_TOP_SYS.has(top)) return true;
  if (!rest) return false;
  if (PREFIX_TOP_DENY.has(top)) return false;
  if ((top === 'usr' || top === 'var' || top === 'home') && !rest.slice(1).includes('/')) return false;
  return true;
}
/**
 * install.sh `vp_prefix_unit_visible` 과 같은 규칙(반증 10회차 I '실기 3' — 메인이 화면 안내에 맞춤): 포탈 · 보안 서비스 단위는 ProtectHome=true · PrivateTmp=true 라
 * /home · /root · /run/user · /tmp · /var/tmp 아래의 설치 폴더를 단위 안에서 보지 못한다(systemd.exec(5)) — install.sh 가 거부하므로 그 명령을 보이지 않는다.
 * 준 경로와 링크를 푼 경로(`readlink -m` 처럼 — 있는 마디까지 실경로 · 없는 마디는 그대로) 둘 다 본다. 시험(`ossecDbg10R` 메인 절)이 셸 함수와 같은 입력으로 대조한다.
 */
const UNIT_HIDDEN_RE = /^\/(home|root|run\/user|tmp|var\/tmp)\//;
function resolveLikeReadlinkM(p) {
  const parts = path.resolve(p).split('/').filter(Boolean);
  for (let i = parts.length; i >= 0; i -= 1) {
    const head = `/${parts.slice(0, i).join('/')}`;
    try { const real = fs.realpathSync(head); return path.join(real, ...parts.slice(i)); } catch { /* 없는 마디 — 한 단계 위로 */ }
  }
  return p;
}
export function installPrefixUnitVisible(v) {
  const raw = String(v ?? '');
  for (const x of [raw, resolveLikeReadlinkM(raw)]) if (UNIT_HIDDEN_RE.test(`${x}/`)) return false;
  return true;
}
/** 셸에 그대로 붙여도 되게 — 안전 글자 밖이면 작은따옴표로 감싼다(보이기만 한다 · 실행하지 않는다). */
export const shellArg = (v) => (/^[A-Za-z0-9._/@%+=:,-]+$/.test(v) ? v : `'${String(v).replace(/'/g, `'\\''`)}'`);
/**
 * 이 서버에서 보안 서비스를 설치하는 명령. install.sh 배치(앱 <prefix>/app · 설정 /etc/vmware-portal)가 아니면 command 없음(지어내지 않는다).
 * install.sh 는 설정 폴더를 /etc/vmware-portal 로 고정한다 — 다른 설정 폴더로 돌던 서버에 그대로 돌리면 새 설정으로 설치된다.
 * 포트(--port)도 싣는다 — 빠지면 install.sh 가 firewalld 에 4000/tcp 를 새로 열었다(반증 3-7 · 5축 D8 · portal.env 의 PORT 는 그대로라 포탈은 원래 포트).
 * @returns {{ standard:boolean, why:string, prefix:string|null, user:string|null, port:number|null, configDir:string|null, version:string|null, package:string|null, manifest:string|null, command:string|null }}
 */
export function installHint({ configDir, here = fileURLToPath(import.meta.url), user, version = readAppVersion(), port = process.env.PORT } = {}) {
  const appDir = path.resolve(path.dirname(here), '..', '..', '..');
  const prefix = path.basename(appDir) === 'app' ? path.dirname(appDir) : null;
  let u = user;
  if (u === undefined) { try { u = os.userInfo().username || null; } catch { u = null; } }
  const p = /^\d{1,5}$/.test(String(port ?? '')) && Number(port) >= 1 && Number(port) <= 65535 ? Number(port) : null;
  let why = '';
  if (!prefix) why = 'layout';
  else if (!installPrefixOk(prefix)) why = 'prefix';
  else if (!installPrefixUnitVisible(prefix)) why = 'prefix-hidden';
  else if (!configDir || path.resolve(configDir) !== INSTALL_DEFAULT.configDir) why = 'config-dir';
  else if (!u || !INSTALL_USER_RE.test(u)) why = 'user';
  else if (u === SEC_USER) why = 'sec-user';   // 돌려도 보안 단위가 깔리지 않는 명령을 보이지 않는다
  else if (port != null && String(port).trim() !== '' && p == null) why = 'port';
  const standard = !why;
  const args = [];
  if (prefix && prefix !== INSTALL_DEFAULT.prefix) args.push(`--prefix ${shellArg(prefix)}`);
  if (u && u !== INSTALL_DEFAULT.user) args.push(`--user ${shellArg(u)}`);
  if (p != null && p !== INSTALL_DEFAULT.port) args.push(`--port ${p}`);
  return {
    standard, why, prefix, user: u || null, port: p, configDir: configDir || null, version: version || null,
    package: version ? `vmware-portal-offline-${version}-el9-x64.tar.gz` : null,
    manifest: version ? `vmware-portal-${version}.manifest.json` : null,
    command: standard ? ['sudo ./install.sh', ...args].join(' ') : null,
  };
}
