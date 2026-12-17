/**
 * ossec/supervisor.js — 보안 서비스 프로세스를 **누가 띄우나**(v3.78 안 · 결정 42 '나' · 2026-12-04 사용자 결정 '격리 단위 하나').
 *
 * 길은 `mode.js ossecMode` 하나가 정한다(설계 README §5-14 '1차 구현에서 달라진 것'):
 *  ① systemd(운영의 유일한 길): install.sh 가 깐 `vmware-portal-sec.service`(포탈과 다른 OS 계정 · 설정 폴더 가림 · 읽기 전용 · 네트워크 없음)가 띄운다.
 *     포탈은 띄우지 않고 부르기만 한다.
 *  ② child(개발 · 데모 전용): 데이터 원천이 mock 일 때만 포탈의 자식으로 띄운다(격리 없음 — 데모 자료만 다룬다).
 *     끝나면 다시 띄운다(2초부터 두 배 · 최대 60초 · 5분 넘게 돌았으면 처음부터) · 살아 있는데 걸리면 1분마다 health 3번 연속 무응답에 SIGKILL ·
 *     이미 다른 보안 서비스가 같은 폴더를 들으면 자식은 끝 코드 3 — 그것을 쓰고 1분마다 살아 있는지만 본다.
 *  ③ not-installed · off: 아무것도 띄우지 않는다 — 점검을 돌리지 않고 화면이 설치를 안내한다(client.js 가 연결도 하지 않는다).
 *
 * 데이터 원천은 실행 중에 바뀐다(관리자 화면) — 1분마다 길을 다시 보고(`reconcile`), mock 이 아니게 되면 자식을 끝내고 다시 띄우지 않는다.
 * 자식의 환경은 **PATH · CONFIG_DIR · 시간대 · 언어 · (Windows 필수 몇 개)** 뿐이다 — portal.env 의 AUTH_SECRET · 토큰 · 계정이 실리지 않게
 * (process.env 를 넘기지 않는다 — 시험이 본다).
 */
import { spawn as nodeSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { ossecCall, notInstalledText } from './client.js';
import { ossecMode, ossecDirFor, installHint, SEC_UNIT } from './mode.js';

export const MAIN_PATH = fileURLToPath(new URL('./service/main.js', import.meta.url));
export const EXIT_ALREADY_RUNNING = 3;   // service/main.js 와 같은 값(그 파일을 불러오지 않는다 — DB 코드를 포탈에 싣지 않게)
const BACKOFF_MIN_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;
const STABLE_MS = 5 * 60_000;
const EXTERNAL_POLL_MS = 60_000;
const WATCHDOG_MS = 60_000;     // 자식이 살아 있는데 응답하지 않으면(걸림) — 1분마다 묻고
const WATCHDOG_MISSES = 3;      // 3번 연속 응답이 없으면 끝내고 다시 띄운다(끝날 때만 다시 띄우면 걸린 자식은 영원히 남는다 — Chromium 판독 중 SIGSTOP 으로 재현)
const RECONCILE_MS = 60_000;    // 길을 다시 보는 주기(데이터 원천이 mock → live 로 바뀌면 자식을 끝낸다)
const LEAVE_KILL_MS = 1_500;    // 길이 바뀌어 자식을 끝낼 때 SIGTERM 뒤 SIGKILL 까지
const ENV_KEEP = Object.freeze(['PATH', 'TZ', 'LANG', 'LC_ALL', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'ComSpec', 'PATHEXT']);

/** 자식에 넘길 환경 — 고른 이름만. OSSEC_DIR 은 넘기지 않는다(자식은 CONFIG_DIR/ossec — mode.js ossecDirFor 와 같은 폴더). */
export function childEnv(env = process.env, configDir = config.configDir, parentPid = process.pid) {
  const out = {};
  for (const k of ENV_KEEP) if (typeof env[k] === 'string' && env[k]) out[k] = env[k];
  out.CONFIG_DIR = configDir;
  out.NODE_ENV = 'production';
  // 부모(포탈)가 SIGKILL 로 죽으면 자식이 고아로 남았다(반증 7) — 자식이 이 pid 가 살아 있는지 보고 스스로 끝낸다(main.js watchParent)
  out.OSSEC_PARENT_PID = String(parentPid);
  return out;
}
export function nextBackoff(prev) { return Math.min(BACKOFF_MAX_MS, Math.max(BACKOFF_MIN_MS, prev ? prev * 2 : BACKOFF_MIN_MS)); }

// probing — 남의 서비스(external)가 살아 있는지 묻는 중(그 사이 timer · child 가 비어 reconcile 이 자식을 또 띄웠다 — 반증 10회차 S10-4) · externalMisses — 남의 것이 이어 무응답인 수
const fresh = () => ({ started: false, mode: null, reason: '', child: null, pid: null, starts: 0, lastExit: null, lastStartAt: null, external: false, stopping: false, timer: null, backoff: 0, wd: null, misses: 0, hungKills: 0, rc: null, leaving: null, probing: false, externalMisses: 0 });
const st = fresh();
const REAL_DEPS = () => ({
  spawn: nodeSpawn, health: () => ossecCall('health', {}, { timeoutMs: 5_000 }), now: () => Date.now(), setTimeout, clearTimeout, log: console,
  execPath: process.execPath, env: process.env, watchdogMs: WATCHDOG_MS, reconcileMs: RECONCILE_MS, mode: () => ossecMode(),
});
let deps = REAL_DEPS();
/** 시험용 — 자식 실행 · 시계 · 타이머 · 길 판정을 바꾼다. null 이면 원래대로(상태도 비운다). */
export function _setSupervisorDepsForTest(over = null) {
  deps = over ? { ...deps, ...over } : REAL_DEPS();
  Object.assign(st, fresh());
}

const wantChild = () => deps.mode().mode === 'child';

/** 화면 · /service 용(부르지 않는다). 길은 **지금** 판정(데이터 원천이 바뀌었으면 바로 보인다). */
export function supervisorStatus() {
  const m = deps.mode();
  return { mode: m.mode, reason: m.reason, unit: SEC_UNIT, pid: st.pid, starts: st.starts, lastExit: st.lastExit, lastStartAt: st.lastStartAt, external: st.external, backoffMs: st.child ? 0 : st.backoff, hungKills: st.hungKills };
}

/**
 * 설치 안내(이 서버의 경로 · 서비스 계정) — 설치가 필요할 때만, 없으면 null. supervisorStatus 에 싣지 않는다(엣지 로그 · 상태 칸으로 퍼지지 않게) —
 * 라우트가 전체 범위 관리자 판본에만 붙인다(routes/api/osSecurity.js forViewer).
 */
export function supervisorInstallHint() {
  const m = deps.mode();
  return m.mode === 'not-installed' && m.reason !== 'windows' ? installHint({ configDir: config.configDir, port: config.port }) : null;
}

function schedule(fn, ms) {
  if (st.stopping) return;
  if (st.timer) deps.clearTimeout(st.timer);
  st.timer = deps.setTimeout(() => { st.timer = null; fn(); }, ms);
  st.timer?.unref?.();
}
function clearPending() {
  if (st.timer) { deps.clearTimeout(st.timer); st.timer = null; }
  if (st.wd) { deps.clearTimeout(st.wd); st.wd = null; }
}

function spawnChild() {
  if (st.stopping || st.child || st.probing || !wantChild()) return;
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
  // 끝남은 한 번만 처리한다 — 'exit' 가 오지 않는 끝남이 있다: 실행 자체가 비동기로 실패하면(ENOENT · EAGAIN) Node 는 'error' 와 'close' 만 낸다
  // (반증 3-6 재현 — 'exit' 만 들어 죽은 자식을 붙든 채 다시 띄우지 않았다). 'close' 는 'exit' 뒤에도 오므로 한 번만 처리.
  let ended = false;
  const onEnd = (code, signal) => { if (ended) return; ended = true; onChildEnd(child, code, signal); };
  child.once('error', (e) => {
    deps.log.warn?.(`[ossec] 보안 서비스 프로세스 오류: ${String(e?.message || e).slice(0, 200)}`);
    if (child.pid == null) onEnd(null, null);   // 실행되지 못했다(pid 없음) — 'exit' 가 오지 않는다
  });
  child.once('exit', (code, signal) => onEnd(code, signal));
  child.once('close', (code, signal) => onEnd(code, signal));
}

/** 자식 하나가 끝났을 때(한 번). */
function onChildEnd(child, code, signal) {
  const ranMs = deps.now() - (st.lastStartAt || 0);
  const current = st.child === child;
  if (current) { st.child = null; st.pid = null; }
  if (st.leaving?.child === child) { deps.clearTimeout(st.leaving.t); st.leaving = null; }
  st.lastExit = { at: deps.now(), code: code ?? null, signal: signal ?? null };
  if (!current || st.stopping || !wantChild()) return;   // 지난 자식 · 끝내는 중 · 길이 바뀜(mock 이 아님) — 다시 띄우지 않는다
  if (code === EXIT_ALREADY_RUNNING) {
    // 다른 보안 서비스(남은 프로세스)가 같은 폴더를 듣고 있다 — 그것을 쓰고, 죽으면 다시 띄운다.
    st.external = true; st.backoff = 0;
    deps.log.log?.('[ossec] 다른 보안 서비스가 이미 돌고 있어 그것을 씁니다 — 1분마다 살아 있는지 봅니다');
    schedule(watchExternal, EXTERNAL_POLL_MS);
    return;
  }
  st.backoff = ranMs >= STABLE_MS ? BACKOFF_MIN_MS : nextBackoff(st.backoff);
  deps.log.warn?.(`[ossec] 보안 서비스가 끝났습니다(코드 ${code ?? '—'}${signal ? ` · ${signal}` : ''}) — ${Math.round(st.backoff / 1000)}초 뒤 다시 띄웁니다`);
  schedule(spawnChild, st.backoff);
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
  if (st.probing) return;   // 이미 묻는 중(타이머는 하나라 생기지 않는 꼴 — 겹쳐 묻지 않는다)
  if (st.stopping || st.child || !wantChild()) { st.external = false; return; }
  let alive = true;
  // 묻는 동안은 표지를 세운다 — 그 사이의 reconcile(1분 주기 · 데이터 원천 PUT)이 자식을 띄우지 않게(반증 10회차 S10-4: 띄운 수 2)
  st.probing = true;
  try { await deps.health(); } catch { alive = false; } finally { st.probing = false; }
  // 기다리는 사이 길이 바뀌었거나(데모 → live) 끝내는 중이면 — 남의 것을 계속 보지 않는다(5축 D12 — external 이 남았다)
  if (st.stopping || !wantChild()) { st.external = false; return; }
  if (alive) { st.externalMisses = 0; schedule(watchExternal, EXTERNAL_POLL_MS); return; }
  st.externalMisses += 1;
  // 남의 서비스가 소켓은 붙든 채 답하지 않으면(걸림) 새 자식은 끝 코드 3 으로 곧 끝나 다시 이 길로 온다 — 포탈은 남의 프로세스를 끝내지 못하므로 사람에게 알린다(두 번째부터 · 한 번)
  if (st.externalMisses === 2) deps.log.warn?.('[ossec] 같은 폴더를 듣는 다른 보안 서비스가 살아 있으나 응답하지 않습니다(걸림) — 포탈은 그 프로세스를 끝내지 못합니다. 그 보안 서비스 프로세스를 끝내 주세요(데모 · 개발 길)');
  st.external = false; spawnChild();
}

/** 길이 child 가 아니게 됐을 때 — 자식을 끝낸다(SIGTERM → LEAVE_KILL_MS → SIGKILL). 다시 띄우지 않는다(exit 처리기가 wantChild 를 본다). */
function leaveChild() {
  clearPending();
  st.external = false; st.backoff = 0; st.misses = 0;
  const c = st.child;
  if (!c || st.leaving?.child === c) return;
  deps.log.log?.('[ossec] 데이터 원천이 데모(mock)가 아니게 되어 데모용 보안 서비스(자식 프로세스)를 끝냅니다 — 운영은 격리 단위만 씁니다');
  try { c.kill('SIGTERM'); } catch { /* 이미 끝남 */ }
  const t = deps.setTimeout(() => { if (st.leaving?.child === c) st.leaving = null; try { c.kill('SIGKILL'); } catch { /* 이미 끝남 */ } }, LEAVE_KILL_MS);
  t?.unref?.();
  st.leaving = { child: c, t };
}

function announce(m) {
  if (m.mode === 'systemd') deps.log.log?.(`[ossec] 보안 서비스는 격리 단위(${SEC_UNIT} · 다른 OS 계정)가 띄웁니다 — 포탈은 부르기만 합니다(${ossecDirFor(m, config.configDir, deps.env)})`);
  else if (m.mode === 'child') deps.log.log?.('[ossec] 데모(mock) — 보안 서비스를 포탈의 자식 프로세스로 띄웁니다(격리 없음 · 개발 · 데모 전용)');
  else deps.log.log?.(`[ossec] OS 보안 점검을 돌리지 않습니다 — ${notInstalledText(m.reason)}`);
}

/** 길을 지금 판정에 맞춘다 — 기동 때와 1분마다. */
function reconcile() {
  if (st.stopping) return;
  const m = deps.mode();
  const changed = m.mode !== st.mode || m.reason !== st.reason;
  st.mode = m.mode; st.reason = m.reason;
  if (changed) announce(m);
  if (m.mode === 'child') { if (!st.child && !st.timer && !st.probing) spawnChild(); }
  else if (st.child || st.timer) leaveChild();
}
function armReconcile() {
  if (!(deps.reconcileMs > 0) || st.stopping) return;
  st.rc = deps.setTimeout(() => { st.rc = null; reconcile(); armReconcile(); }, deps.reconcileMs);
  st.rc?.unref?.();
}

/** 데이터 원천을 바꾼 직후 — 1분을 기다리지 않고 길을 다시 본다(5축 D13 · 관리자 PUT /data-source). 기동 전이면 아무것도 하지 않는다. */
export function ossecReconcileNow() {
  if (!st.started || st.stopping) return supervisorStatus();
  reconcile();
  return supervisorStatus();
}

/** 포탈 기동 때 한 번. 길을 정하고(데모면) 띄운다. */
export function startOssecService() {
  if (st.started) return supervisorStatus();
  st.started = true; st.stopping = false;
  reconcile();
  armReconcile();
  return supervisorStatus();
}

/** 포탈이 끝날 때 — 다시 띄우지 않고, 자식이 있으면 SIGTERM 후 waitMs 까지 기다린 뒤 SIGKILL. */
export function stopOssecService({ waitMs = 1_500 } = {}) {
  st.stopping = true;
  clearPending();
  if (st.rc) { deps.clearTimeout(st.rc); st.rc = null; }
  if (st.leaving) { deps.clearTimeout(st.leaving.t); }
  const c = st.child || st.leaving?.child;
  st.leaving = null;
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

export const _forTest = { st, WATCHDOG_MS, WATCHDOG_MISSES, BACKOFF_MIN_MS, BACKOFF_MAX_MS, STABLE_MS, EXTERNAL_POLL_MS, RECONCILE_MS, LEAVE_KILL_MS };
