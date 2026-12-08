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
import { fileURLToPath } from 'node:url';
import { resolveConfigDir } from '../../util/configDir.js';   // config.js 를 불러오지 않는다 — 그 모듈이 secretVault 를 동적으로 불러온다(5축 2-2)
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { envPositive, ENV_INT_MAX } from '../../util/envNumber.js';
import { socketPathFor, ensureToken, parseRequest, readLine, responseLine, REQUEST_MAX_BYTES, ossecDirOf } from '../rpc.js';
import { openOssecDb } from './db.js';
import { readAppVersion } from '../appVersion.js';
import { createHandlers } from './handlers.js';

export { readAppVersion };
const APP = readAppVersion() || '';
const MAX_CONN = 32;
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
export async function startService({ configDir = resolveConfigDir(), dir = ossecDirOf(configDir), dbFile = path.join(dir, 'ossec.db'), now = () => Date.now(), log = console, shareGroup = process.env.OSSEC_SHARE_GROUP === '1' } = {}) {
  // 보안 서비스의 것은 한 폴더에. 포탈의 자식(같은 계정)이면 0700 · 0600. 격리 단위(다른 계정 · OSSEC_SHARE_GROUP=1)면 포탈이 그룹으로 닿게
  // 폴더 0750 · 소켓 0660 · 토큰 0640(DB 는 어느 쪽이든 0600 — 보안 기록은 이 계정만).
  const shared = shareGroup;
  const dirMode = shared ? 0o750 : 0o700;
  fs.mkdirSync(dir, { recursive: true, mode: dirMode });
  if (process.platform !== 'win32') { try { fs.chmodSync(dir, dirMode); } catch { /* 이미 있는 폴더 — 소켓 · 토큰 권한이 다음 방어 */ } }
  const token = ensureToken(dir, { write: (f, t, o) => atomicWriteFileSync(f, t, o), mode: shared ? 0o640 : 0o600 });
  const db = await openOssecDb(dbFile);
  const dbBytes = () => { let n = 0; for (const f of [dbFile, `${dbFile}-wal`]) { try { n += fs.statSync(f).size; } catch { /* 없음 */ } } return n; };
  const h = createHandlers({ db, now, app: APP, startedAt: now(), dbBytes });
  const socketPath = socketPathFor(dir);
  if (process.platform !== 'win32') {
    try { await clearStaleSocket(socketPath); } catch (e) { try { db.close(); } catch { /* 이미 닫힘 */ } throw e; }
  }

  let open = 0;
  const seen = new Map();   // 받은 요청 표지(되보내기 거부 — rpc.js parseRequest)
  const server = net.createServer((sock) => {
    if (open >= MAX_CONN) { sock.destroy(); return; }
    open += 1;
    sock.once('close', () => { open -= 1; });
    sock.on('error', () => {});
    readLine(sock, { maxBytes: REQUEST_MAX_BYTES, timeoutMs: 15_000 }).then((line) => {
      let res; let nonce = '';
      try {
        const req = parseRequest(line, { token, now: Date.now(), seen });   // 통신 시각 검사는 실제 시계(판정 시계 now 는 시험이 바꾼다)
        nonce = req.nonce;
        res = { ok: true, result: h[req.call](req.args) ?? null };
      } catch (e) {
        // 본문을 푼 뒤의 검사 오류(모르는 호출 · args 형식 · 되보내기 · 시각 폭)는 rpc.js 가 요청 표지(e.nonce)를 붙인다 — 그것으로 답해야
        // 포탈이 원래 코드로 받는다(빈 표지면 '다른 요청의 응답' → 503 응답 없음으로 보였다 — dbg1 f1-5). 표지 형식이 아니면 지금처럼 빈 표지.
        nonce = replyNonceOf(nonce, e);
        const code = String(e?.code || 'error').slice(0, 40);
        if (code === 'unauthorized' || code === 'unknown-call') log.warn?.(`[ossec] 거부한 요청: ${code}`);
        res = { ok: false, error: { code, message: String(e?.message || e).slice(0, 300), ...(Number.isSafeInteger(e?.status) ? { status: e.status } : {}) } };
      }
      if (!sock.destroyed) {
        // 응답을 받고도 닫지 않는 연결이 자리(MAX_CONN)를 무기한 차지하지 않게(반증 4ⓐ) — **다 보낸 뒤** 2초에 닫는다
        // (보내기 시작부터 세면 큰 응답이 잘려 거짓 503 이었다 — 반증 2차) · 받는 쪽이 읽지 않아 다 보내지 못하면 30초에 닫는다.
        sock.end(responseLine(token, nonce, res), () => { setTimeout(() => sock.destroy(), 2_000).unref(); });
        setTimeout(() => sock.destroy(), 30_000).unref();
      }
    }, () => { sock.destroy(); });
  });
  await new Promise((resolve, reject) => {
    server.once('error', (e) => { try { db.close(); } catch { /* 이미 닫힘 */ } reject(e?.code === 'EADDRINUSE' ? Object.assign(new Error(`보안 서비스가 이미 돌고 있습니다(${socketPath})`), { code: 'already-running' }) : e); });
    server.listen(socketPath, () => {
      server.removeAllListeners('error');
      // 듣기 시작한 뒤의 오류(accept 의 EMFILE 등)에 수신기가 없으면 처리되지 않은 'error' 로 프로세스가 끝난다(dbg1 f2-5) — 남기고 계속 듣는다
      server.on('error', (e) => { log.error?.(`[ossec] 소켓 오류: ${String(e?.code || e?.message || e).slice(0, 120)}`); });
      resolve();
    });
  });
  if (process.platform !== 'win32') { try { fs.chmodSync(socketPath, shared ? 0o660 : 0o600); } catch { /* 폴더 권한이 1차 방어 */ } }
  // 끝날 때 소켓 파일을 지우지 않는다 — Node 의 server.close() 가 **부른 순간** 유닉스 소켓 파일을 스스로 지운다(연결이 열려 있어도 ·
  // 콜백은 연결이 다 끝나야 온다 · v22.23.5 실측 — 시험 S2-5). 콜백에서 경로로 지우면 그 사이 같은 경로로 뜬 새 서비스의 소켓을 지웠고
  // (dbg1 a6), dev · ino 표지는 같은 경로에 새로 만든 소켓이 같은 ino 를 받을 수 있어(반증 R6 의 ext4 실측) 그것을 막지 못했다.
  log.log?.(`[ossec] 보안 서비스 시작 — 소켓 ${socketPath} · DB ${dbFile} · pid ${process.pid}`);
  const close = () => new Promise((resolve) => {
    server.close(() => {
      try { db.close(); } catch { /* 이미 닫힘 */ }
      resolve();
    });
  });
  return { server, socketPath, close };
}

/**
 * 소켓 파일이 남아 있으면 — 연결해 보고 아무도 듣지 않을 때만 지운다. 소켓이 아닌 파일이면 지우지 않고 멈춘다.
 * 남긴 것(반증 2회차 T2 — 재현): 죽은 소켓이 남은 채 서비스 둘이 **같은 순간에** 뜨면 확인과 지우기 사이에서 한쪽이 다른 쪽이 방금 만든
 * 소켓을 지워 둘 다 뜰 수 있다(실제 프로세스 둘 동시 시작 10번 중 3번). 운영 단위는 systemd 가 하나만 띄우고 데모 자식은 감독기가 하나만
 * 띄워 이 꼴이 생기지 않는다고 보고 남겼다(감독기의 순서는 반증이 보지 않음 — 추정). 고친다면 폴더의 배타 잠금 파일(wx)을 잡은 쪽만 치운다.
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
 * 진입 판정은 **실제 경로(realpath)로** 비교한다(dbg1 a1 — 재현): Node 는 진입 모듈의 import.meta.url 을 실제 경로로 풀지만 argv[1] 은 풀지 않는다.
 * 설치 폴더(또는 그 위)가 심볼릭 링크면 경로 문자열이 달라 startService 를 부르지 않고 **출력 없이 끝 코드 0** 으로 끝났다 —
 * 단위는 Restart=always 라 5초마다 뜨고 끝나기를 되풀이했다. upgrade/verifyCli.js 와 같은 방식.
 */
const realOrNull = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const realOf = (p) => realOrNull(p) ?? path.resolve(p);
export function isMainModule(argv1, selfUrl = import.meta.url) {
  if (!argv1) return false;
  const self = realOf(fileURLToPath(selfUrl));
  const got = realOrNull(argv1);
  if (got != null) return got === self;
  // 확장자 없이 부른 진입(`node …/service/main`) — Node 는 main.js 를 돌리지만 argv[1] 에는 확장자가 없다(반증 R4: 출력 없이 끝 코드 0).
  // 그 이름의 파일이 없을 때만 '.js' 를 붙인 실제 경로를 견준다(정확히 이 파일일 때만 — 다른 파일을 진입으로 보지 않는다).
  // 남긴 것(반증 2회차 T5 — 이론): ⓐ `node -e` 로 이 모듈을 불러오기만 하면서 첫 인자로 확장자 없는 이 파일 경로를 주면 진입으로 본다 ·
  // ⓓ 확장자 없는 이름과 같은 이름의 폴더가 옆에 있으면 진입이 아니다. 제품 코드에 그렇게 부르는 곳이 없어(grep) 남겼다.
  const withJs = realOrNull(`${argv1}.js`);
  return withJs != null ? withJs === self : path.resolve(argv1) === self;
}

if (isMainModule(process.argv[1])) {
  startService().then((svc) => {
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
