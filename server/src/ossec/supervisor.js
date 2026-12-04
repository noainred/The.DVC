/**
 * ossec/supervisor.js — 보안 서비스 프로세스를 **누가 띄우나**(v3.78 안 · 결정 42 '나').
 *
 * 두 길이 있다(설계 README §5-14 '1차 구현에서 달라진 것'):
 *  ① systemd 단위(`vmware-portal-sec.service` — install.sh 가 깐다): 포탈 단위에 `OSSEC_SERVICE=systemd` 가 들어간다.
 *     포탈은 띄우지 않고 부르기만 한다. 단위가 설정 폴더를 가리고(ossec/ 만 보임) 파일 시스템을 읽기 전용으로 · 네트워크 없이 돌린다.
 *  ② 포탈의 자식 프로세스(그 밖 전부): **자체 업그레이드는 root 가 아니라 단위 파일을 깔 수 없다** — 자동 업그레이드된 포탈 · Windows ·
 *     엣지 원격 배포 · 개발 실행이 이 길이다. 별도 프로세스 · 별도 DB · 환경에 비밀이 없다는 성질은 같고, OS 격리(단위의 가림)는 없다.
 *     끝나면 다시 띄운다(2초부터 두 배 · 최대 60초 · 5분 넘게 돌았으면 처음부터). 포탈이 끝날 때 함께 끝낸다(SIGTERM → 기다림 → SIGKILL).
 *     이미 다른 보안 서비스가 돌고 있으면 자식은 끝 코드 3 으로 끝난다 — 그때는 그것을 쓰고 1분마다 살아 있는지만 본다.
 *  `OSSEC_SERVICE=off` 면 아무것도 띄우지 않는다(화면은 '응답 없음').
 *
 * 자식의 환경은 **PATH · CONFIG_DIR · 시간대 · 언어 · (Windows 필수 몇 개)** 뿐이다 — portal.env 의 AUTH_SECRET · 토큰 · 계정이 실리지 않게
 * (process.env 를 넘기지 않는다 — 시험이 본다).
 */
import fs from 'node:fs';
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { ossecCall } from './client.js';
import { ossecDirOf } from './rpc.js';

export const MAIN_PATH = fileURLToPath(new URL('./service/main.js', import.meta.url));
export const EXIT_ALREADY_RUNNING = 3;   // service/main.js 와 같은 값(그 파일을 불러오지 않는다 — DB 코드를 포탈에 싣지 않게)
const BACKOFF_MIN_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;
const STABLE_MS = 5 * 60_000;
const EXTERNAL_POLL_MS = 60_000;
const WATCHDOG_MS = 60_000;     // 자식이 살아 있는데 응답하지 않으면(걸림) — 1분마다 묻고
const WATCHDOG_MISSES = 3;      // 3번 연속 응답이 없으면 끝내고 다시 띄운다(끝날 때만 다시 띄우면 걸린 자식은 영원히 남는다 — Chromium 판독 중 SIGSTOP 으로 재현)
const ENV_KEEP = Object.freeze(['PATH', 'TZ', 'LANG', 'LC_ALL', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT']);

/** 자식에 넘길 환경 — 고른 이름만. */
export function childEnv(env = process.env, configDir = config.configDir, parentPid = process.pid) {
  const out = {};
  for (const k of ENV_KEEP) if (typeof env[k] === 'string' && env[k]) out[k] = env[k];
  out.CONFIG_DIR = configDir;
  out.NODE_ENV = 'production';
  // 부모(포탈)가 SIGKILL 로 죽으면 자식이 고아로 남았다(반증 7) — 자식이 이 pid 가 살아 있는지 보고 스스로 끝낸다(main.js watchParent)
  out.OSSEC_PARENT_PID = String(parentPid);
  return out;
}
/** OSSEC_SERVICE → 길. 모르는 값은 'child'(기본). */
export function modeOf(env = process.env) {
  const v = String(env.OSSEC_SERVICE || '').trim().toLowerCase();
  return v === 'systemd' || v === 'external' ? 'systemd' : v === 'off' ? 'off' : 'child';
}
export function nextBackoff(prev) { return Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_MIN_MS, prev ? prev * 2 : BACKOFF_MIN_MS)); }

const st = { mode: null, child: null, pid: null, starts: 0, lastExit: null, lastStartAt: null, external: false, stopping: false, timer: null, backoff: 0, wd: null, misses: 0, hungKills: 0 };
const REAL_DEPS = () => ({ spawn: nodeSpawn, health: () => ossecCall('health', {}, { timeoutMs: 5_000 }), now: () => Date.now(), setTimeout, clearTimeout, log: console, execPath: process.execPath, env: process.env, watchdogMs: WATCHDOG_MS });
let deps = REAL_DEPS();
/** 시험용 — 자식 실행 · 시계 · 타이머를 바꾼다. null 이면 원래대로(상태도 비운다). */
export function _setSupervisorDepsForTest(over = null) {
  deps = over ? { ...deps, ...over } : REAL_DEPS();
  Object.assign(st, { mode: null, child: null, pid: null, starts: 0, lastExit: null, lastStartAt: null, external: false, stopping: false, timer: null, backoff: 0, wd: null, misses: 0, hungKills: 0 });
}

/** 화면 · /service 용(부르지 않는다). */
export function supervisorStatus() {
  return { mode: st.mode, pid: st.pid, starts: st.starts, lastExit: st.lastExit, lastStartAt: st.lastStartAt, external: st.external, backoffMs: st.child ? 0 : st.backoff, hungKills: st.hungKills };
}

function schedule(fn, ms) {
  if (st.stopping) return;
  if (st.timer) deps.clearTimeout(st.timer);
  st.timer = deps.setTimeout(() => { st.timer = null; fn(); }, ms);
  st.timer?.unref?.();
}

function spawnChild() {
  if (st.stopping || st.child) return;
  let child;
  try {
    child = deps.spawn(deps.execPath, ['--experimental-sqlite', '--max-old-space-size=512', MAIN_PATH], {
      env: childEnv(deps.env, config.configDir), stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true,
    });
  } catch (e) {
    st.lastExit = { at: deps.now(), code: null, signal: null, error: String(e?.message || e).slice(0, 200) };
    st.backoff = nextBackoff(st.backoff);
    deps.log.warn?.(`[ossec] 보안 서비스를 띄우지 못했습니다(${st.lastExit.error}) — ${Math.round(st.backoff / 1000)}초 뒤 다시`);
    schedule(spawnChild, st.backoff);
    return;
  }
  st.child = child; st.pid = child.pid ?? null; st.starts += 1; st.lastStartAt = deps.now(); st.external = false; st.misses = 0;
  armWatchdog(child);
  child.once('error', (e) => { deps.log.warn?.(`[ossec] 보안 서비스 프로세스 오류: ${String(e?.message || e).slice(0, 200)}`); });
  child.once('exit', (code, signal) => {
    const ranMs = deps.now() - (st.lastStartAt || 0);
    st.child = null; st.pid = null;
    st.lastExit = { at: deps.now(), code: code ?? null, signal: signal ?? null };
    if (st.stopping) return;
    if (code === EXIT_ALREADY_RUNNING) {
      // 다른 보안 서비스(systemd 단위 · 남은 프로세스)가 같은 폴더를 듣고 있다 — 그것을 쓰고, 죽으면 다시 띄운다.
      st.external = true; st.backoff = 0;
      deps.log.log?.('[ossec] 다른 보안 서비스가 이미 돌고 있어 그것을 씁니다 — 1분마다 살아 있는지 봅니다');
      schedule(watchExternal, EXTERNAL_POLL_MS);
      return;
    }
    st.backoff = ranMs >= STABLE_MS ? BACKOFF_MIN_MS : nextBackoff(st.backoff);
    deps.log.warn?.(`[ossec] 보안 서비스가 끝났습니다(코드 ${code ?? '—'}${signal ? ` · ${signal}` : ''}) — ${Math.round(st.backoff / 1000)}초 뒤 다시 띄웁니다`);
    schedule(spawnChild, st.backoff);
  });
}

/** 걸린 자식 감시 — 그 자식이 살아 있는 동안만. 끝나면(exit) 다음 자식이 새로 건다. */
function armWatchdog(child) {
  if (!(deps.watchdogMs > 0)) return;
  const tick = async () => {
    st.wd = null;
    if (st.stopping || st.child !== child) return;
    try { await deps.health(); st.misses = 0; }
    catch {
      if (st.child !== child) return;
      st.misses += 1;
      if (st.misses >= WATCHDOG_MISSES) {
        st.hungKills += 1; st.misses = 0;
        deps.log.warn?.(`[ossec] 보안 서비스가 ${WATCHDOG_MISSES}번 연속 응답하지 않아(살아 있으나 걸림) 끝내고 다시 띄웁니다`);
        try { child.kill('SIGKILL'); } catch { /* 이미 끝남 */ }
        return;   // exit 처리기가 다시 띄운다
      }
    }
    if (!st.stopping && st.child === child) { st.wd = deps.setTimeout(tick, deps.watchdogMs); st.wd?.unref?.(); }
  };
  st.wd = deps.setTimeout(tick, deps.watchdogMs);
  st.wd?.unref?.();
}

async function watchExternal() {
  if (st.stopping || st.child) return;
  try { await deps.health(); schedule(watchExternal, EXTERNAL_POLL_MS); }
  catch { st.external = false; spawnChild(); }
}

/** 포탈 기동 때 한 번. 길을 정하고(자식이면) 띄운다. */
export function startOssecService() {
  if (st.mode) return supervisorStatus();
  st.mode = modeOf(deps.env);
  st.stopping = false;
  if (st.mode === 'systemd') {
    // 단위는 설정 폴더를 가리고 이 폴더만 보이게 한다 — 없으면 단위가 뜨지 못하므로(다시 시도만 한다) 서비스 계정인 포탈이 만든다(지워져도 되살린다).
    try { fs.mkdirSync(ossecDirOf(config.configDir), { recursive: true, mode: 0o700 }); } catch (e) { deps.log.warn?.(`[ossec] 보안 서비스 폴더를 만들지 못했습니다: ${String(e?.message || e).slice(0, 200)}`); }
    deps.log.log?.('[ossec] 보안 서비스는 systemd 단위(vmware-portal-sec)가 띄웁니다 — 포탈은 부르기만 합니다');
  }
  else if (st.mode === 'off') deps.log.log?.('[ossec] OSSEC_SERVICE=off — 보안 서비스를 띄우지 않습니다');
  else spawnChild();
  return supervisorStatus();
}

/** 포탈이 끝날 때 — 다시 띄우지 않고, 자식이 있으면 SIGTERM 후 waitMs 까지 기다린 뒤 SIGKILL. */
export function stopOssecService({ waitMs = 1_500 } = {}) {
  st.stopping = true;
  if (st.timer) { deps.clearTimeout(st.timer); st.timer = null; }
  if (st.wd) { deps.clearTimeout(st.wd); st.wd = null; }
  const c = st.child;
  if (!c) return Promise.resolve(false);
  return new Promise((resolve) => {
    let done = false; let t = null;
    const fin = (v) => { if (done) return; done = true; if (t) deps.clearTimeout(t); resolve(v); };
    c.once('exit', () => fin(true));
    try { c.kill('SIGTERM'); } catch { fin(false); return; }
    t = deps.setTimeout(() => { try { c.kill('SIGKILL'); } catch { /* 이미 끝남 */ } fin(false); }, waitMs);
    t?.unref?.();
  });
}

export const _forTest = { st, WATCHDOG_MS, WATCHDOG_MISSES, BACKOFF_MIN_MS, BACKOFF_MAX_MS, STABLE_MS, EXTERNAL_POLL_MS };
