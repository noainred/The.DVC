/**
 * ossec/mode.js — 보안 서비스를 **어떤 길로 쓰나**(v3.78 · 2026-12-04 사용자 결정 '격리 단위 하나').
 *
 * 운영에서 보안 서비스는 **install.sh 가 깐 격리 단위**(`vmware-portal-sec.service` — 포탈과 다른 OS 계정 · 설정 폴더 가림 ·
 * 읽기 전용 · 네트워크 없음) 하나뿐이다. 포탈의 자식으로 띄우는 길은 **개발 · 데모(데이터 원천 mock)** 에만 남긴다 —
 * 예전 안(자동 업그레이드만 받은 서버 · Windows 는 자식)은 격리가 없는 길이 운영에 섞이고, 두 길의 폴더 · 계정 · 옮기기가
 * 엇갈리는 결함이 점검 회차마다 새로 나왔다(설계 README §5-14 '1차 구현에서 달라진 것').
 *
 *  systemd       : 포탈 단위에 `OSSEC_SERVICE=systemd` + 절대 경로 `OSSEC_DIR`(install.sh 가 두 단위에 같은 값을 싣는다).
 *  child         : 데이터 원천이 지금 mock 일 때만(실행 중 live 로 바꾸면 **그 호출부터** 쓰지 않는다 — 매 호출 판정).
 *  off           : `OSSEC_SERVICE=off`.
 *  not-installed : 그 밖 — 점검을 돌리지 않고 화면이 설치(install.sh 를 root 로 한 번)를 안내한다.
 *                  reason: 'no-unit'(Linux · 단위 없음) · 'windows'(이 판은 Linux 단위만) · 'unit-env'(단위 줄이 반쪽 — OSSEC_DIR 없음).
 *
 * 보안 서비스 폴더(소켓 · 토큰 · DB)도 길이 정한다(`ossecDirFor`): systemd 는 단위의 OSSEC_DIR, child 는 CONFIG_DIR/ossec.
 * 자식에는 OSSEC_DIR 을 넘기지 않으므로(supervisor childEnv) 포탈이 OSSEC_DIR 을 들고 있어도 데모에서 두 쪽이 어긋나지 않는다.
 */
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
  if (v === 'systemd') {
    if (platform !== 'win32' && typeof env.OSSEC_DIR === 'string' && path.isAbsolute(env.OSSEC_DIR)) return { mode: 'systemd', reason: '' };
    return { mode: 'not-installed', reason: 'unit-env' };
  }
  if (mock ?? isMockMode()) return { mode: 'child', reason: 'demo' };
  return { mode: 'not-installed', reason: platform === 'win32' ? 'windows' : 'no-unit' };
}

/** 길에 맞는 보안 서비스 폴더 — 쓸 수 없는 길이면 null. */
export function ossecDirFor(m, configDir, env = process.env) {
  if (m?.mode === 'systemd') return env.OSSEC_DIR;
  if (m?.mode === 'child') return path.join(configDir, 'ossec');
  return null;
}

/* ── 설치 안내(관리자 판본에만 싣는다 — 경로 · 계정 이름) ───────────────────────────────── */
const INSTALL_DEFAULT = Object.freeze({ prefix: '/opt/vmware-portal', user: 'vmportal', configDir: '/etc/vmware-portal' });
/** 셸에 그대로 붙여도 되게 — 안전 글자 밖이면 작은따옴표로 감싼다(보이기만 한다 · 실행하지 않는다). */
export const shellArg = (v) => (/^[A-Za-z0-9._/@%+=:,-]+$/.test(v) ? v : `'${String(v).replace(/'/g, `'\\''`)}'`);
/**
 * 이 서버에서 보안 서비스를 설치하는 명령. install.sh 배치(앱 <prefix>/app · 설정 /etc/vmware-portal)가 아니면 command 없음(지어내지 않는다).
 * install.sh 는 설정 폴더를 /etc/vmware-portal 로 고정한다 — 다른 설정 폴더로 돌던 서버에 그대로 돌리면 새 설정으로 설치된다.
 */
export function installHint({ configDir, here = fileURLToPath(import.meta.url), user, version = readAppVersion() } = {}) {
  const appDir = path.resolve(path.dirname(here), '..', '..', '..');
  const prefix = path.basename(appDir) === 'app' ? path.dirname(appDir) : null;
  let u = user;
  if (u === undefined) { try { u = os.userInfo().username || null; } catch { u = null; } }
  const standard = !!prefix && !!configDir && path.resolve(configDir) === INSTALL_DEFAULT.configDir;
  const args = [];
  if (prefix && prefix !== INSTALL_DEFAULT.prefix) args.push(`--prefix ${shellArg(prefix)}`);
  if (u && u !== INSTALL_DEFAULT.user) args.push(`--user ${shellArg(u)}`);
  return {
    standard, prefix, user: u || null, configDir: configDir || null, version: version || null,
    package: version ? `vmware-portal-offline-${version}-el9-x64.tar.gz` : null,
    command: standard ? ['sudo ./install.sh', ...args].join(' ') : null,
  };
}
