#!/usr/bin/env node
/**
 * ossec/service/main.js — **보안 서비스 프로세스** 진입점(v3.78 안 · 결정 42 '나').
 *
 *   node --experimental-sqlite server/src/ossec/service/main.js        (systemd: vmware-portal-sec.service — portal.env 를 읽지 않는다)
 *
 * 포탈 본체(index.js)와 **다른 프로세스**로 돈다(설계 §5-14 · 목업 ㉔):
 *  1. 보안 분석(해석 · 판정 · 집계)이 포탈의 이벤트 루프 · DB 와 섞이지 않는다.
 *  2. 인프라 계정(vCenter · 게스트 · 베어메탈)이 이 프로세스에 없다 — 이 파일은 계정 저장소를 불러오지 않는다(시험이 import 를 본다).
 *  3. 포탈이 다시 시작하는 동안에도 받은 결과를 마저 저장한다.
 * 막지 못하는 것: 포탈이 침해되면 이 서비스의 기록 · 코드에도 닿는다(포탈 계정이 설치 폴더 — 이 코드 — 를 바꿀 수 있고 소켓 그룹에 들어 있다) —
 * 화면 ㉔ 와 README 에 그대로 적었다. 운영은 격리 단위(다른 OS 계정 vmportal-sec)로만 돈다 · 데모 · 개발은 포탈의 자식(같은 계정).
 *
 * 받는 것은 보안 서비스 폴더(rpc.js ossecDirOf — 단위 /var/lib/vmware-portal-sec · 자식 CONFIG_DIR/ossec)의 소켓 + 토큰으로 온
 * **정해 둔 호출 다섯 가지**뿐이다(rpc.js).
 *
 * 업그레이드: 포탈의 자체 업그레이드는 앱 폴더를 바꾼 뒤 **포탈 프로세스만** 끝낸다(upgrade.js restartProcess — systemd 가 다시 띄운다).
 * 이 서비스는 옛 코드로 계속 돌 수 있으므로, 디스크의 판(package.json)을 1분마다 보고 **판이 바뀌면 스스로 끝낸다** — systemd
 * (Restart=always)가 새 코드로 다시 띄운다(PartOf 가 자동 재시작에도 퍼지는지에 기대지 않는다 · 데모 자식은 포탈이 다시 띄운다).
 * 이미 다른 보안 서비스가 돌고 있으면 끝 코드 3 으로 끝난다(단위는 RestartPreventExitStatus=3 — 같은 서비스를 둘 띄우지 않게).
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { resolveConfigDir } from '../../util/configDir.js';   // config.js 를 불러오지 않는다 — 그 모듈이 secretVault 를 동적으로 불러온다(5축 2-2)
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { envPositive, ENV_INT_MAX } from '../../util/envNumber.js';
import { isMainModule, isEntryPath } from '../../util/isMainModule.js';
import { socketPathFor, ensureToken, parseRequest, readLine, responseLine, REQUEST_MAX_BYTES, ossecDirOf } from '../rpc.js';
import { openOssecDb } from './db.js';
import { readAppVersion } from '../appVersion.js';
import { createHandlers, LIFE_REJUDGE_CHECK_MS } from './handlers.js';
import { RUN_VC_PARALLEL, CONFIG_RANGES } from '../config.js';
import { startStallWatch } from './stallWatch.js';

export { readAppVersion };
const APP = readAppVersion() || '';
/**
 * 연결 상한(계약 C1 · 반증 10회차 S10-1 — 재현: 동시 적재 64 에서 회차가 거짓 '응답 없음' 으로 멈췄다).
 * 실행기는 vCenter RUN_VC_PARALLEL 곳 × '동시에 점검' 수(최대 CONFIG_RANGES.concurrency.max)만큼 일꾼을 돌리고 일꾼마다 결과를 연결 하나로 넣는다 —
 * 상한은 그 최대 동시 수에 화면 조회 · 감시(health) · 범위 알림 몫(CONN_SPARE)을 더한 값이다(시험이 부등식을 고정).
 * 상한을 넘는 연결은 끊지 않고 **기다리게 한다**(받기를 멈춘 채 줄에 — CONN_WAIT_MAX 개 · CONN_WAIT_MS 까지). 그보다 넘치면 끊고 세고 남긴다(health.conn · 로그).
 */
export const CONN_SPARE = 32;
export const MAX_CONN = RUN_VC_PARALLEL * CONFIG_RANGES.concurrency.max + CONN_SPARE;
export const CONN_WAIT_MAX = 128;
/** 기다리는 시한 — 포탈 호출 시한 중 가장 짧은 것(health 5초 · client.js TIMEOUTS)보다 짧게: 줄에서 꺼낸 요청은 포탈이 아직 기다리는 요청이다(포기한 요청을 늦게 처리하지 않게). */
export const CONN_WAIT_MS = 4_000;
/** 요청 한 줄을 다 받을 때까지의 시한 — 연결만 열고 보내지 않는 것이 자리를 붙들지 않게. */
export const REQUEST_READ_MS = 15_000;
/** 같은 진단 줄은 이 간격에 한 번(그 사이의 수는 다음 줄에 붙인다) — 로그가 넘치지 않게. */
export const DIAG_LOG_EVERY_MS = 60_000;
/** 정해 둔 거부(통신 검사) — 뜻밖의 오류로 세지 않는다. */
const PROTOCOL_CODES = new Set(['unauthorized', 'unknown-call', 'bad-frame', 'version-mismatch']);

/**
 * 진단(반증 10회차 S10-3 — 서비스 안의 뜻밖의 오류가 서비스 로그 · 포탈 로그 어디에도 남지 않았다): 뜻밖의 오류 · 연결 거부를 세고,
 * 같은 종류는 DIAG_LOG_EVERY_MS 에 한 줄만 남긴다. health 에 수 · 마지막 시각 · 코드(관리자 판본만 — routes forViewer).
 * @returns {{ note: (where: string, e: unknown) => void, warn: (key: string, msg: string) => void, view: () => object, conn: object }}
 */
export function createDiag({ log = console, now = () => Date.now(), conn = null } = {}) {
  const errors = { count: 0, lastAt: null, lastCode: null, lastWhere: null };
  const said = new Map();   // key → { at, skipped }
  const throttled = (key, emit) => {
    const t = now(); const m = said.get(key);
    if (m && t - m.at >= 0 && t - m.at < DIAG_LOG_EVERY_MS) { m.skipped += 1; return; }
    if (said.size > 200) said.clear();
    said.set(key, { at: t, skipped: 0 });
    emit(m?.skipped || 0);
  };
  const firstLine = (e) => String(e?.message || e || '').split('\n', 1)[0].slice(0, 200);
  return {
    conn,
    note(where, e) {
      const code = String(e?.code || 'error').slice(0, 40);
      Object.assign(errors, { count: errors.count + 1, lastAt: now(), lastCode: code, lastWhere: String(where).slice(0, 40) });
      throttled(`e|${where}|${code}`, (skipped) => log.error?.(`[ossec] 뜻밖의 오류(${where}): ${code} — ${firstLine(e)}${skipped ? `(그 사이 같은 오류 ${skipped}건 더)` : ''}`));
    },
    warn(key, msg) { throttled(`w|${key}`, (skipped) => log.warn?.(`${msg}${skipped ? `(그 사이 ${skipped}건 더)` : ''}`)); },
    view: () => ({ conn: conn ? { ...conn } : null, errors: { ...errors } }),
  };
}

/**
 * 시작 표지(남긴 것 4 · 반증 10회차 재현: 죽은 소켓이 남은 채 서비스 둘이 같은 순간 뜨면 20번 중 6번 둘 다 떴다).
 * 폴더 안의 표지 폴더를 mkdir 한 번으로 **잡은 쪽만** 토큰 확인 · 남은 소켓 확인 · 지우기 · 듣기를 하고 놓는다 — 확인과 지우기 사이에 남의 새 소켓을 지우지 않게.
 * 잡은 채 죽은 표지는 START_LOCK_STALE_MS 뒤 남은 것으로 보고 치운다(이름을 바꿔 치움 — 같은 표지를 둘이 치우지 않게). 기다림은 START_LOCK_WAIT_MS 까지.
 */
export const START_LOCK_NAME = 'start.lock';
export const START_LOCK_STALE_MS = 30_000;
export const START_LOCK_WAIT_MS = 10_000;
export async function withStartLock(dir, fn, { now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const lockDir = path.join(dir, START_LOCK_NAME);
  const t0 = now();
  for (;;) {
    try { fs.mkdirSync(lockDir, { mode: 0o700 }); break; } catch (e) { if (e?.code !== 'EEXIST') throw e; }
    let st = null;
    try { st = fs.statSync(lockDir); } catch { continue; }   // 방금 풀렸다 — 다시 잡아 본다
    if (now() - st.mtimeMs > START_LOCK_STALE_MS) {
      const gone = `${lockDir}.stale-${process.pid}-${now()}`;
      try { fs.renameSync(lockDir, gone); fs.rmdirSync(gone); } catch { /* 다른 쪽이 먼저 치웠다 */ }
      continue;
    }
    if (now() - t0 > START_LOCK_WAIT_MS) throw Object.assign(new Error(`보안 서비스 시작 표지(${lockDir})를 ${Math.round(START_LOCK_WAIT_MS / 1000)}초 안에 잡지 못했습니다 — 다른 보안 서비스가 시작 중입니다`), { code: 'already-running' });
    await sleep(25);
  }
  try { return await fn(); } finally { try { fs.rmdirSync(lockDir); } catch { /* 이미 없음 */ } }
}
const NONCE32_RE = /^[0-9a-f]{32}$/;   // 통신 요청 표지(rpc.js callService — 16바이트 hex)
/** 오류 응답에 되돌릴 요청 표지 — 요청을 다 읽었으면 그 표지, 검사 단계 오류면 오류에 붙은 표지(e.nonce · 32hex), 그 밖은 빈 표지. */
export function replyNonceOf(reqNonce, err) {
  if (reqNonce) return reqNonce;
  return typeof err?.nonce === 'string' && NONCE32_RE.test(err.nonce) ? err.nonce : '';
}
export const EXIT_ALREADY_RUNNING = 3;

/**
 * 판 바뀜 감시 — 읽은 판이 시작 때와 다르면 onChange 한 번. 못 읽음(null)은 바뀜이 아니다.
 * @returns {{ check: () => boolean, stop: () => void }}
 */
export function watchAppVersion({ started = APP, read = readAppVersion, onChange, intervalMs = 60_000, timers = { setInterval, clearInterval } } = {}) {
  let fired = false;
  const check = () => {
    if (fired || !started) return false;
    const v = read();
    if (v == null || v === started) return false;
    fired = true;
    onChange?.(v);
    return true;
  };
  const t = timers.setInterval(check, intervalMs);
  t?.unref?.();
  return { check, stop: () => timers.clearInterval(t) };
}

/**
 * 부모 감시 — 포탈의 자식으로 떴을 때(OSSEC_PARENT_PID) 부모가 사라지면 onGone 한 번(반증 7 — 포탈이 SIGKILL 로 죽으면 고아로 남았다).
 * kill(pid, 0) 이 ESRCH 면 없음 · EPERM 이면 있음(다른 계정 — 같은 계정이라 보통 없다).
 */
export function watchParent({ pid, kill = (p, sig) => process.kill(p, sig), onGone, intervalMs = 5_000, timers = { setInterval, clearInterval } }) {
  if (!Number.isSafeInteger(pid) || pid <= 1) return { check: () => false, stop() {} };
  let fired = false;
  const check = () => {
    if (fired) return false;
    try { kill(pid, 0); return false; } catch (e) { if (e?.code !== 'ESRCH') return false; }
    fired = true; onGone?.();
    return true;
  };
  const t = timers.setInterval(check, intervalMs);
  t?.unref?.();
  return { check, stop: () => timers.clearInterval(t) };
}

/**
 * 서비스 하나를 띄운다(시험도 같은 함수를 쓴다). 소켓이 남아 있으면 — 아무도 듣지 않을 때만 지운다(살아 있는 서비스를 가로채지 않게).
 * @returns {Promise<{ server: net.Server, socketPath: string, close: () => Promise<void> }>}
 */
export async function startService({ configDir = resolveConfigDir(), dir = ossecDirOf(configDir), dbFile = path.join(dir, 'ossec.db'), now = () => Date.now(), log = console, shareGroup = process.env.OSSEC_SHARE_GROUP === '1',
  maxConn = MAX_CONN, waitMax = CONN_WAIT_MAX, waitMs = CONN_WAIT_MS, readMs = REQUEST_READ_MS } = {}) {
  // 보안 서비스의 것은 한 폴더에. 포탈의 자식(같은 계정)이면 0700 · 0600. 격리 단위(다른 계정 · OSSEC_SHARE_GROUP=1)면 포탈이 그룹으로 닿게
  // 폴더 0750 · 소켓 0660 · 토큰 0640(DB 는 어느 쪽이든 0600 — 보안 기록은 이 계정만).
  const shared = shareGroup;
  const dirMode = shared ? 0o750 : 0o700;
  fs.mkdirSync(dir, { recursive: true, mode: dirMode });
  if (process.platform !== 'win32') { try { fs.chmodSync(dir, dirMode); } catch { /* 이미 있는 폴더 — 소켓 · 토큰 권한이 다음 방어 */ } }
  const db = await openOssecDb(dbFile);
  const dbBytes = () => { let n = 0; for (const f of [dbFile, `${dbFile}-wal`]) { try { n += fs.statSync(f).size; } catch { /* 없음 */ } } return n; };
  // 연결 수(health.conn — 관리자 판본) · 진단
  const conn = { max: maxConn, open: 0, waiting: 0, peakOpen: 0, peakWaiting: 0, waited: 0, refused: 0, waitTimeouts: 0, readFails: 0, lastRefusedAt: null };
  const diag = createDiag({ log, now: () => Date.now(), conn });
  const h = createHandlers({ db, now, app: APP, startedAt: now(), dbBytes, diag });
  const socketPath = socketPathFor(dir);
  let token = null;

  const seen = new Map();   // 받은 요청 표지(되보내기 거부 — rpc.js parseRequest)
  const queue = [];         // 상한을 넘어 기다리는 연결 { sock, timer } — 받기를 멈춘 채
  const handle = (sock) => {
    let callName = '';
    readLine(sock, { maxBytes: REQUEST_MAX_BYTES, timeoutMs: readMs }).then((line) => {
      let res; let nonce = '';
      try {
        const req = parseRequest(line, { token, now: Date.now(), seen });   // 통신 시각 검사는 실제 시계(판정 시계 now 는 시험이 바꾼다)
        nonce = req.nonce; callName = req.call;
        res = { ok: true, result: h[req.call](req.args) ?? null };
      } catch (e) {
        // 본문을 푼 뒤의 검사 오류(모르는 호출 · args 형식 · 되보내기 · 시각 폭)는 rpc.js 가 요청 표지(e.nonce)를 붙인다 — 그것으로 답해야
        // 포탈이 원래 코드로 받는다(빈 표지면 '다른 요청의 응답' → 503 응답 없음으로 보였다 — dbg1 f1-5). 표지 형식이 아니면 지금처럼 빈 표지.
        nonce = replyNonceOf(nonce, e);
        const code = String(e?.code || 'error').slice(0, 40);
        if (code === 'unauthorized' || code === 'unknown-call') diag.warn(`reject|${code}`, `[ossec] 거부한 요청: ${code}`);
        // 정해 두지 않은 오류(status 없음 · 통신 검사 밖 — 손상된 행 · 디스크 가득 · DB 오류)는 세고 남긴다(반증 10회차 S10-3)
        else if (!Number.isSafeInteger(e?.status) && !PROTOCOL_CODES.has(code)) diag.note(`호출 ${callName || '?'}`, e);
        res = { ok: false, error: { code, message: String(e?.message || e).slice(0, 300), ...(Number.isSafeInteger(e?.status) ? { status: e.status } : {}) } };
      }
      if (!sock.destroyed) {
        // 응답을 받고도 닫지 않는 연결이 자리(maxConn)를 무기한 차지하지 않게(반증 4ⓐ) — **다 보낸 뒤** 2초에 닫는다
        // (보내기 시작부터 세면 큰 응답이 잘려 거짓 503 이었다 — 반증 2차) · 받는 쪽이 읽지 않아 다 보내지 못하면 30초에 닫는다.
        sock.end(responseLine(token, nonce, res), () => { setTimeout(() => sock.destroy(), 2_000).unref(); });
        setTimeout(() => sock.destroy(), 30_000).unref();
      }
    }, (e) => {
      conn.readFails += 1;
      if (e?.code === 'too-large') diag.note('요청 읽기', e);   // 포탈이 상한보다 큰 요청을 보냈다 — 포탈 쪽 결함의 단서
      sock.destroy();
    });
    sock.resume();   // 기다리던 연결은 멈춰 두었다(pause) — readLine 이 수신기를 단 뒤에 흐르게
  };
  const serve = (sock) => {
    conn.open += 1; conn.peakOpen = Math.max(conn.peakOpen, conn.open);
    sock.once('close', () => { conn.open -= 1; drain(); });
    handle(sock);
  };
  const drain = () => {
    while (conn.open < maxConn && queue.length) {
      const w = queue.shift();
      clearTimeout(w.timer);
      if (w.sock.destroyed) continue;
      serve(w.sock);
    }
    conn.waiting = queue.length;
  };
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    if (conn.open < maxConn && !queue.length) { serve(sock); return; }
    if (queue.length >= waitMax) {
      // 기다리는 줄까지 넘쳤다 — 끊되 세고 남긴다(예전에는 흔적 없이 끊어 원인을 찾을 수 없었다)
      conn.refused += 1; conn.lastRefusedAt = Date.now();
      diag.warn('conn-refused', `[ossec] 연결이 상한(${maxConn} + 기다림 ${waitMax})을 넘어 끊었습니다 — 누적 ${conn.refused}건`);
      sock.destroy();
      return;
    }
    sock.pause();
    const w = { sock, timer: null };
    w.timer = setTimeout(() => {
      const i = queue.indexOf(w);
      if (i < 0) return;
      queue.splice(i, 1); conn.waiting = queue.length;
      conn.waitTimeouts += 1;
      diag.warn('conn-wait-timeout', `[ossec] 연결이 ${waitMs}ms 동안 자리를 기다리다 끊겼습니다(상한 ${maxConn}) — 누적 ${conn.waitTimeouts}건`);
      sock.destroy();
    }, waitMs);
    w.timer.unref?.();
    sock.once('close', () => { const i = queue.indexOf(w); if (i >= 0) { queue.splice(i, 1); clearTimeout(w.timer); conn.waiting = queue.length; } });
    queue.push(w);
    conn.waited += 1; conn.waiting = queue.length; conn.peakWaiting = Math.max(conn.peakWaiting, conn.waiting);
  });
  try {
    // 토큰 확인 · 남은 소켓 치우기 · 듣기는 시작 표지를 잡은 쪽만(남긴 것 4 — 같은 순간 둘이 뜨면 서로의 새 소켓 · 토큰을 덮었다)
    await withStartLock(dir, async () => {
      token = ensureToken(dir, { write: (f, t, o) => atomicWriteFileSync(f, t, o), mode: shared ? 0o640 : 0o600 });
      if (process.platform !== 'win32') await clearStaleSocket(socketPath);
      await new Promise((resolve, reject) => {
        server.once('error', (e) => { reject(e?.code === 'EADDRINUSE' ? Object.assign(new Error(`보안 서비스가 이미 돌고 있습니다(${socketPath})`), { code: 'already-running' }) : e); });
        server.listen(socketPath, () => {
          server.removeAllListeners('error');
          // 듣기 시작한 뒤의 오류(accept 의 EMFILE 등)에 수신기가 없으면 처리되지 않은 'error' 로 프로세스가 끝난다(dbg1 f2-5) — 남기고 계속 듣는다
          server.on('error', (e) => { diag.note('소켓', e); });
          resolve();
        });
      });
      if (process.platform !== 'win32') { try { fs.chmodSync(socketPath, shared ? 0o660 : 0o600); } catch { /* 폴더 권한이 1차 방어 */ } }
    });
  } catch (e) { try { db.close(); } catch { /* 이미 닫힘 */ } throw e; }
  // 끝날 때 소켓 파일을 지우지 않는다 — Node 의 server.close() 가 **부른 순간** 유닉스 소켓 파일을 스스로 지운다(연결이 열려 있어도 ·
  // 콜백은 연결이 다 끝나야 온다 · v22.23.5 실측 — 시험 S2-5). 콜백에서 경로로 지우면 그 사이 같은 경로로 뜬 새 서비스의 소켓을 지웠고
  // (dbg1 a6), dev · ino 표지는 같은 경로에 새로 만든 소켓이 같은 ino 를 받을 수 있어(반증 R6 의 ext4 실측) 그것을 막지 못했다.
  log.log?.(`[ossec] 보안 서비스 시작 — 소켓 ${socketPath} · DB ${dbFile} · pid ${process.pid}`);
  // 수명 항목 매일 다시 판정(사용자 결정 2026-12-12) — 10분마다 '하루 지났나' 만 본다(다시 판정 자체는 조각 · 양보)
  const lifeTimer = setInterval(() => { try { h.maybeDailyRejudge(); } catch (e) { diag.note('rejudge', e); } }, LIFE_REJUDGE_CHECK_MS);
  lifeTimer.unref?.();
  const close = () => new Promise((resolve) => {
    clearInterval(lifeTimer);
    server.close(() => {
      try { db.close(); } catch { /* 이미 닫힘 */ }
      resolve();
    });
  });
  return { server, socketPath, close };
}

/**
 * 소켓 파일이 남아 있으면 — 연결해 보고 아무도 듣지 않을 때만 지운다. 소켓이 아닌 파일이면 지우지 않고 멈춘다.
 * **시작 표지(withStartLock) 안에서만** 부른다 — 반증 2회차 T2 · 10회차(남긴 것 4)의 재현: 죽은 소켓이 남은 채 서비스 둘이 같은 순간 뜨면
 * 확인과 지우기 사이에서 한쪽이 다른 쪽이 방금 만든 소켓을 지워 둘 다 떴다(20번 중 6번). 표지를 잡은 쪽만 확인 · 지우기 · 듣기를 한다.
 */
async function clearStaleSocket(p) {
  let st;
  // ⚠ 소켓 경로는 **bigint 로만** stat 한다: Node 의 fs.realpathSync 는 숫자형 stat 이 함께 쓰는 공유 statValues 를 보고 소켓 · FIFO 면
  // 멈춘다 — 마지막 숫자형 stat 대상이 소켓이면 그 뒤 모듈 경로 풀기가 링크를 풀지 않아(node_modules · 설치 폴더가 링크일 때)
  // 같은 모듈이 둘로 갈렸다(ossecRoutes378 에서 express Router undefined 실측 · Node v22.23.5). bigint 는 다른 배열이라 영향이 없다(시험 S9-2 · S9-3).
  try { st = fs.lstatSync(p, { bigint: true }); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (!st.isSocket()) throw new Error(`${p} 가 소켓이 아닙니다 — 지우지 않고 멈춥니다(확인 후 직접 옮기세요)`);
  const alive = await new Promise((resolve) => { const s = net.createConnection(p); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
  if (alive) throw Object.assign(new Error(`보안 서비스가 이미 돌고 있습니다(${p})`), { code: 'already-running' });
  fs.unlinkSync(p);
}

/*
 * 진입 판정은 공용 `util/isMainModule.js` 하나(dbg1 a1 · 반증 R4 · T5 를 그리로 옮겼다 — 설치 폴더가 링크면 출력 없이 끝 코드 0 으로 끝났다).
 * `isEntryArgv` 는 **폴백 코어**(import.meta.main 이 없는 Node 의 판정 — 헬퍼 isEntryPath)를 이 파일 기준으로 보는 시험용 export 다(ossecDbg1S S1 · Dbg2S S2-3).
 * 실제 진입은 아래 isMainModule(import.meta) — 22.18 이상에서는 Node 의 답이다.
 */
export const isEntryArgv = (argv1) => isEntryPath(argv1, import.meta.url);

if (isMainModule(import.meta)) {
  startService().then((svc) => {
    // 이벤트 루프 멈춤 감시(반증 10회차 S10-5) — 운영 단위에는 '살아 있으나 걸림' 을 푸는 장치가 없었다(Restart=always 는 끝났을 때만).
    // 다른 스레드가 심박을 보고 멈춤이 이어지면 프로세스를 끝낸다 → systemd 가 다시 띄운다(데모 자식이면 감독기가).
    startStallWatch();
    let stopping = false;
    const stop = () => { if (stopping) return; stopping = true; svc.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    watchAppVersion({ onChange: (v) => { console.log(`[ossec] 판이 바뀌었습니다(${APP} → ${v}) — 새 코드로 다시 뜨도록 끝냅니다`); stop(); } });
    // pid 는 양의 정수만(envNumberSweep99 — Number('') 0 · 음수 · Infinity 를 pid 로 쓰지 않는다). 단위로 뜨면 없다(부모 감시 없음).
    const ppid = envPositive(process.env.OSSEC_PARENT_PID, 0, { max: ENV_INT_MAX });
    if (ppid > 0) watchParent({ pid: ppid, onGone: () => { console.log(`[ossec] 부모 포탈(pid ${ppid})이 없어 끝냅니다 — 새 포탈이 다시 띄웁니다`); stop(); } });
  }, (e) => {
    console.error(`[ossec] 보안 서비스를 시작하지 못했습니다: ${String(e?.message || e).slice(0, 300)}`);
    process.exit(e?.code === 'already-running' ? EXIT_ALREADY_RUNNING : 1);
  });
}
