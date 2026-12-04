#!/usr/bin/env node
/**
 * ossec/service/main.js — **보안 서비스 프로세스** 진입점(v3.78 안 · 결정 42 '나').
 *
 *   node --experimental-sqlite server/src/ossec/service/main.js        (systemd: vmware-portal-sec.service — portal.env 공유)
 *
 * 포탈 본체(index.js)와 **다른 프로세스**로 돈다(설계 §5-14 · 목업 ㉔):
 *  1. 보안 분석(해석 · 판정 · 집계)이 포탈의 이벤트 루프 · DB 와 섞이지 않는다.
 *  2. 인프라 계정(vCenter · 게스트 · 베어메탈)이 이 프로세스에 없다 — 이 파일은 계정 저장소를 불러오지 않는다(시험이 import 를 본다).
 *  3. 포탈이 다시 시작하는 동안에도 받은 결과를 마저 저장한다.
 * 막지 못하는 것(같은 서버 · 같은 계정): 포탈이 침해되면 이 서비스의 기록 · 코드에도 닿는다 — 화면 ㉔ 와 README 에 그대로 적었다.
 *
 * 받는 것은 설정 폴더의 소켓(0600) + 토큰(ossec-token, 0600)으로 온 **정해 둔 호출 다섯 가지**뿐이다(rpc.js).
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../../config.js';
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { socketPathFor, ensureToken, parseRequest, readLine, PROTOCOL_V, REQUEST_MAX_BYTES } from '../rpc.js';
import { openOssecDb } from './db.js';
import { createHandlers } from './handlers.js';

const APP = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version || ''; } catch { return ''; } })();
const MAX_CONN = 32;

/**
 * 서비스 하나를 띄운다(시험도 같은 함수를 쓴다). 소켓이 남아 있으면 — 아무도 듣지 않을 때만 지운다(살아 있는 서비스를 가로채지 않게).
 * @returns {Promise<{ server: net.Server, socketPath: string, close: () => Promise<void> }>}
 */
export async function startService({ configDir = config.configDir, dbFile = path.join(config.dbDir || config.configDir, 'ossec.db'), now = () => Date.now(), log = console } = {}) {
  fs.mkdirSync(configDir, { recursive: true });
  const token = ensureToken(configDir, { write: (f, t, o) => atomicWriteFileSync(f, t, o) });
  const db = await openOssecDb(dbFile);
  const dbBytes = () => { let n = 0; for (const f of [dbFile, `${dbFile}-wal`]) { try { n += fs.statSync(f).size; } catch { /* 없음 */ } } return n; };
  const h = createHandlers({ db, now, app: APP, startedAt: now(), dbBytes });
  const socketPath = socketPathFor(configDir);
  if (process.platform !== 'win32') await clearStaleSocket(socketPath);

  let open = 0;
  const server = net.createServer((sock) => {
    if (open >= MAX_CONN) { sock.destroy(); return; }
    open += 1;
    sock.once('close', () => { open -= 1; });
    sock.on('error', () => {});
    readLine(sock, { maxBytes: REQUEST_MAX_BYTES, timeoutMs: 15_000 }).then((line) => {
      let res;
      try {
        const req = parseRequest(line, { token });
        res = { v: PROTOCOL_V, ok: true, result: h[req.call](req.args) ?? null };
      } catch (e) {
        const code = String(e?.code || 'error').slice(0, 40);
        if (code === 'unauthorized' || code === 'unknown-call') log.warn?.(`[ossec] 거부한 요청: ${code}`);
        res = { v: PROTOCOL_V, ok: false, error: { code, message: String(e?.message || e).slice(0, 300), ...(Number.isSafeInteger(e?.status) ? { status: e.status } : {}) } };
      }
      if (!sock.destroyed) sock.end(`${JSON.stringify(res)}\n`);
    }, () => { sock.destroy(); });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, () => { server.off('error', reject); resolve(); }); });
  if (process.platform !== 'win32') { try { fs.chmodSync(socketPath, 0o600); } catch { /* 폴더 권한이 1차 방어 */ } }
  log.log?.(`[ossec] 보안 서비스 시작 — 소켓 ${socketPath} · DB ${dbFile} · pid ${process.pid}`);
  const close = () => new Promise((resolve) => {
    server.close(() => { try { db.close(); } catch { /* 이미 닫힘 */ } if (process.platform !== 'win32') { try { fs.unlinkSync(socketPath); } catch { /* 없음 */ } } resolve(); });
  });
  return { server, socketPath, close };
}

/** 소켓 파일이 남아 있으면 — 연결해 보고 아무도 듣지 않을 때만 지운다. 소켓이 아닌 파일이면 지우지 않고 멈춘다. */
async function clearStaleSocket(p) {
  let st;
  try { st = fs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (!st.isSocket()) throw new Error(`${p} 가 소켓이 아닙니다 — 지우지 않고 멈춥니다(확인 후 직접 옮기세요)`);
  const alive = await new Promise((resolve) => { const s = net.createConnection(p); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
  if (alive) throw new Error(`보안 서비스가 이미 돌고 있습니다(${p})`);
  fs.unlinkSync(p);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startService().then((svc) => {
    const stop = () => { svc.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  }, (e) => {
    console.error(`[ossec] 보안 서비스를 시작하지 못했습니다: ${String(e?.message || e).slice(0, 300)}`);
    process.exit(1);
  });
}
