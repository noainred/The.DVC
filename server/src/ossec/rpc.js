/**
 * ossec/rpc.js — 포탈 프로세스 ↔ 보안 서비스 프로세스의 **정해 둔 호출**(v3.78 안 · 결정 42).
 *
 * 설계 `docs/design/os-security/README.md` §5-14 끝(목업 ㉔). 1차 구성은 같은 서버의 두 프로세스다.
 *  - 폴더: 보안 서비스의 것은 전부 `CONFIG_DIR/ossec/`(0700) 한 곳에 둔다(소켓 · 토큰 · DB). systemd 단위는 설정 폴더를 통째로 가리고
 *    이 폴더만 보이게 한다(packaging/offline/vmware-portal-sec.service — 서비스가 portal.env · 계정 파일을 읽지 못하게).
 *  - 통로: Linux · macOS 는 그 폴더의 유닉스 소켓(`ossec.sock` · 0600), Windows 는 이름 있는 파이프.
 *  - **토큰**: 보안 서비스가 처음 뜰 때 그 폴더에 `ossec-token`(0600 · 32바이트)을 만들고 포탈이 읽는다. 모든 요청이 싣는다.
 *    소켓 파일 권한이 1차 방어이고 토큰은 2차다(Windows 파이프는 기본 권한이 넓다 — 토큰 없이 받으면 다른 계정이 부를 수 있다).
 *  - 틀: 요청 · 응답 모두 JSON 한 줄(줄바꿈으로 끝). 한 연결에 요청 하나 · 응답 하나. 줄 길이 상한을 **읽는 중에** 건다.
 *  - **호출은 다섯 가지뿐**(CALLS) — 그 밖의 이름은 거부하고 센다. 포탈에서 보안 기록을 **지우는 호출은 없다**(오래된 원본 정리는 보안 서비스가 스스로).
 *  - 판(PROTOCOL_V)이 다르면 거부 — 업그레이드 중 옛 판과 새 판이 서로 다른 뜻으로 읽지 않게.
 * 이 파일은 순수 부분(경로 · 틀 · 검사)과 소켓 입출력 도우미를 함께 둔다 — 두 프로세스가 같은 코드를 쓴다.
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';

export const PROTOCOL_V = 1;
/** 정해 둔 호출 — 늘릴 때는 handlers.js · client.js · 시험을 함께. 지우기(delete · purge) 호출을 더하지 말 것. */
export const CALLS = Object.freeze(['health', 'run', 'ingest', 'query', 'config']);
export const REQUEST_MAX_BYTES = 1024 * 1024;
export const RESPONSE_MAX_BYTES = 16 * 1024 * 1024;
const TOKEN_RE = /^[0-9a-f]{64}$/;

/** 보안 서비스 폴더 — 두 프로세스가 같은 식으로 셈한다(환경변수로 바꾸지 않는다: 단위 파일은 portal.env 를 읽지 않아 어긋난다). */
export const ossecDirOf = (configDir) => path.join(configDir, 'ossec');
/** 통로 주소 — 보안 서비스 폴더마다 하나(같은 서버에 설치가 둘이어도 섞이지 않게). 인자는 ossecDirOf 의 값. */
export function socketPathFor(configDir, platform = process.platform) {
  if (platform === 'win32') {
    const h = crypto.createHash('sha256').update(path.resolve(configDir)).digest('hex').slice(0, 16);
    return `\\\\.\\pipe\\vmware-portal-ossec-${h}`;
  }
  return path.join(configDir, 'ossec.sock');
}
export const tokenPathFor = (configDir) => path.join(configDir, 'ossec-token');

/** 토큰 읽기 — 없거나 형식이 틀리면 null(만들지 않는다: 만드는 것은 보안 서비스뿐). */
export function readToken(configDir) {
  try {
    const t = fs.readFileSync(tokenPathFor(configDir), 'utf8').trim();
    return TOKEN_RE.test(t) ? t : null;
  } catch { return null; }
}
/** 보안 서비스 기동 때 — 있으면 그대로, 없거나 틀리면 새로(0600 · 원자적 쓰기). */
export function ensureToken(configDir, { write }) {
  const cur = readToken(configDir);
  if (cur) return cur;
  const t = crypto.randomBytes(32).toString('hex');
  write(tokenPathFor(configDir), `${t}\n`, { mode: 0o600 });
  return t;
}
export function tokenEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !TOKEN_RE.test(a) || !TOKEN_RE.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const bad = (code, message) => Object.assign(new Error(message), { code });

/** 요청 한 줄 검사(보안 서비스 쪽). */
export function parseRequest(line, { token }) {
  let m;
  try { m = JSON.parse(line); } catch { throw bad('bad-frame', '요청이 JSON 이 아닙니다'); }
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw bad('bad-frame', '요청이 객체가 아닙니다');
  if (m.v !== PROTOCOL_V) throw bad('version-mismatch', `통신 판이 다릅니다(받은 ${String(m.v).slice(0, 8)} · 이 서비스 ${PROTOCOL_V}) — 포탈과 보안 서비스를 같은 판으로 다시 시작하세요`);
  if (!tokenEqual(m.token, token)) throw bad('unauthorized', '토큰이 맞지 않습니다');
  if (!CALLS.includes(m.call)) throw bad('unknown-call', `정해 두지 않은 호출입니다(${String(m.call).slice(0, 40)})`);
  const args = m.args == null ? {} : m.args;
  if (typeof args !== 'object' || Array.isArray(args)) throw bad('bad-frame', 'args 가 객체가 아닙니다');
  return { call: m.call, args, app: typeof m.app === 'string' ? m.app.slice(0, 32) : '' };
}

/**
 * 한 줄(줄바꿈까지)을 상한 안에서 읽는다 — 상한을 넘으면 읽는 중에 끊는다(전부 받아 놓고 자르지 않는다).
 * @returns {Promise<string>}
 */
export function readLine(sock, { maxBytes, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0; let done = false;
    const fin = (err, val) => {
      if (done) return; done = true;
      clearTimeout(timer);
      sock.removeListener('data', onData); sock.removeListener('end', onEnd); sock.removeListener('error', onErr); sock.removeListener('close', onEnd);
      if (err) reject(err); else resolve(val);
    };
    const onData = (b) => {
      const nl = b.indexOf(0x0a);
      const part = nl >= 0 ? b.subarray(0, nl) : b;
      size += part.length;
      if (size > maxBytes) { fin(bad('too-large', `한 줄이 상한(${maxBytes}바이트)을 넘었습니다`)); sock.destroy(); return; }
      chunks.push(part);
      if (nl >= 0) fin(null, Buffer.concat(chunks).toString('utf8'));
    };
    const onEnd = () => fin(bad('closed', '줄이 끝나기 전에 연결이 닫혔습니다'));
    const onErr = (e) => fin(e);
    const timer = setTimeout(() => { fin(bad('timeout', `${timeoutMs}ms 안에 답이 없습니다`)); sock.destroy(); }, timeoutMs);
    timer.unref?.();
    sock.on('data', onData); sock.on('end', onEnd); sock.on('close', onEnd); sock.on('error', onErr);
  });
}

/**
 * 포탈 쪽 호출 — 연결 → 요청 한 줄 → 응답 한 줄 → 닫기.
 * @returns {Promise<any>} 응답의 result. 실패는 code 가 붙은 Error(unavailable · timeout · unauthorized · …).
 */
export function callService({ socketPath, token, call, args = {}, timeoutMs = 10_000, app = '' }) {
  return new Promise((resolve, reject) => {
    if (!token) { reject(bad('no-token', '보안 서비스 토큰이 없습니다 — 보안 서비스가 한 번도 뜨지 않았습니다')); return; }
    const body = `${JSON.stringify({ v: PROTOCOL_V, token, call, args, app })}\n`;
    if (Buffer.byteLength(body) > REQUEST_MAX_BYTES) { reject(bad('too-large', '요청이 상한보다 큽니다')); return; }
    const sock = net.createConnection(socketPath);
    let settled = false;
    const fin = (err, val) => { if (settled) return; settled = true; sock.destroy(); if (err) reject(err); else resolve(val); };
    sock.once('error', (e) => fin(['ENOENT', 'ECONNREFUSED', 'EACCES', 'EPERM'].includes(e.code) ? bad('unavailable', `보안 서비스에 연결하지 못했습니다(${e.code})`) : e));
    sock.once('connect', () => {
      sock.write(body);
      readLine(sock, { maxBytes: RESPONSE_MAX_BYTES, timeoutMs }).then((line) => {
        let m;
        try { m = JSON.parse(line); } catch { fin(bad('bad-frame', '응답이 JSON 이 아닙니다')); return; }
        if (!m || m.v !== PROTOCOL_V) { fin(bad('version-mismatch', '보안 서비스의 통신 판이 다릅니다 — 같은 판으로 다시 시작하세요')); return; }
        if (m.ok) fin(null, m.result);
        else fin(Object.assign(new Error(String(m.error?.message || '보안 서비스 오류').slice(0, 300)), { code: String(m.error?.code || 'error').slice(0, 40), status: Number.isSafeInteger(m.error?.status) ? m.error.status : undefined }));
      }, (e) => fin(e));
    });
  });
}
