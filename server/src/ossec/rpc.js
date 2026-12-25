/**
 * ossec/rpc.js — 포탈 프로세스 ↔ 보안 서비스 프로세스의 **정해 둔 호출**(v3.78 안 · 결정 42).
 *
 * 설계 `docs/design/os-security/README.md` §5-14 끝(목업 ㉔). 1차 구성은 같은 서버의 두 프로세스다.
 *  - 폴더: 보안 서비스의 것(소켓 · 토큰 · DB)은 한 폴더에 둔다. 운영(격리 단위)은 systemd StateDirectory `/var/lib/vmware-portal-sec`
 *    (0750 · 보안 계정 소유 · 포탈은 그 그룹으로만 — 소켓 0660 · 토큰 0640 · DB 0600), 데모 · 개발의 자식은 `CONFIG_DIR/ossec/`(0700 · 0600).
 *    단위는 설정 폴더를 통째로 가린다(packaging/offline/vmware-portal-sec.service — 서비스가 portal.env · 계정 파일을 읽지 못하게). 포탈 쪽 폴더 선택은 mode.js.
 *  - 통로: Linux · macOS 는 그 폴더의 유닉스 소켓(`ossec.sock`), Windows(데모 · 개발만)는 이름 있는 파이프.
 *  - **토큰**: 보안 서비스가 처음 뜰 때 그 폴더에 `ossec-token`(32바이트)을 만들고 포탈이 읽는다. **토큰은 선 위로 보내지 않는다**(판 2):
 *    요청 · 응답 본문을 토큰에서 뽑은 키(방향마다 다름)로 **AES-256-GCM 봉인**한다 — 기밀(가로챈 쪽이 점검 출력을 읽지 못함) + 인증(GCM 태그 — 위조 불가).
 *    요청은 표지(nonce) · 시각을 싣고 응답은 그 표지를 되돌린다(반증 2차 — HMAC 만으로는 가로챈 쪽이 이미 보낸 요청 본문을 평문으로 받았다).
 *    반증(2026-12-04): Windows 이름 있는 파이프는 이름을 미리 알 수 있어, 진짜 서비스가 다시 뜨는 틈에 다른 계정이 먼저 만들면
 *    예전 판은 포탈이 매 요청에 토큰을 그쪽에 보냈다. 이제 가로챈 쪽은 토큰을 얻지 못하고 응답도 위조하지 못한다(포탈은 '응답 없음' 으로 본다).
 *    소켓 파일 권한이 1차 방어이고 상호 확인이 2차다.
 *  - 틀: 요청 · 응답 모두 JSON 한 줄(줄바꿈으로 끝). 한 연결에 요청 하나 · 응답 하나. 줄 길이 상한을 **읽는 중에** 건다.
 *  - **호출은 다섯 가지뿐**(CALLS) — 그 밖의 이름은 거부하고 센다. 포탈에서 보안 기록을 **지우는 호출은 없다**(오래된 원본 정리는 보안 서비스가 스스로).
 *  - 판(PROTOCOL_V)이 다르면 거부 — 업그레이드 중 옛 판과 새 판이 서로 다른 뜻으로 읽지 않게.
 * 이 파일은 순수 부분(경로 · 틀 · 검사)과 소켓 입출력 도우미를 함께 둔다 — 두 프로세스가 같은 코드를 쓴다.
 */
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';

export const PROTOCOL_V = 2;
/** 정해 둔 호출 — 늘릴 때는 handlers.js · client.js · 시험을 함께. 지우기(delete · purge) 호출을 더하지 말 것. */
export const CALLS = Object.freeze(['health', 'run', 'ingest', 'query', 'config']);
export const REQUEST_MAX_BYTES = 1024 * 1024;
/**
 * 봉인 전 평문 요청이 가질 수 있는 최대 바이트(점검 R5). 한 줄 = `{"v":2,"body":"<iv 16>.<암호문 base64>.<태그 24>"}\n` 이고 base64 는 3바이트 → 4글자라
 * 평문이 약 4/3 배가 된다. 줄의 고정 부분(머리 · 꼬리 · 구분점 — 60바이트, 여유 둬 64)을 빼고 3/4 를 곱한 뒤, 호출 봉투(call · app · nonce · ts — 약 130바이트)
 * 여유 512 를 더 뺀다. 라우트는 보내려는 args 의 JSON 바이트를 이 값과 견준다(넘으면 400 — 시험이 실제 봉인으로 1MB 안인지 본다).
 */
export const REQUEST_PLAIN_MAX_BYTES = Math.floor((REQUEST_MAX_BYTES - 64) / 4) * 3 - 512;
export const RESPONSE_MAX_BYTES = 16 * 1024 * 1024;
const TOKEN_RE = /^[0-9a-f]{64}$/;

/**
 * 보안 서비스 폴더 — 보안 서비스(main.js)가 쓰는 셈. 단위는 절대 `OSSEC_DIR`, 데모 · 개발의 자식은 `CONFIG_DIR/ossec`(OSSEC_DIR 을 받지 않는다).
 * 포탈 쪽은 길에 맞춰 `mode.js ossecDirFor` 로 같은 폴더를 고른다.
 * install.sh 의 격리 단위는 다른 OS 계정이라 systemd StateDirectory(`/var/lib/vmware-portal-sec`)를 쓰고, **두 단위 파일이 같은 OSSEC_DIR 을 직접 싣는다**
 * (portal.env 에 두지 않는다 — 보안 서비스 단위는 portal.env 를 읽지 않아 어긋난다). 절대 경로만 받는다.
 */
export const ossecDirOf = (configDir, env = process.env) => (typeof env.OSSEC_DIR === 'string' && path.isAbsolute(env.OSSEC_DIR) ? env.OSSEC_DIR : path.join(configDir, 'ossec'));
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
export function ensureToken(configDir, { write, mode = 0o600 }) {
  const cur = readToken(configDir);
  if (cur) { try { fs.chmodSync(tokenPathFor(configDir), mode); } catch { /* 권한을 맞추지 못해도 읽을 수는 있다 */ } return cur; }
  const t = crypto.randomBytes(32).toString('hex');
  write(tokenPathFor(configDir), `${t}\n`, { mode });
  return t;
}
// 예전 tokenEqual(토큰 대조)은 지웠다 — 통신 판 2 부터 토큰을 선에 싣지 않고 봉인 키로만 쓴다(반증 10회차 S10-11 — 호출처 없음)

const bad = (code, message) => Object.assign(new Error(message), { code });
const NONCE_RE = /^[0-9a-f]{32}$/;
/** 요청 시각 허용 폭 — 두 프로세스는 같은 서버라 시계가 같다(넉넉히 5분). */
export const SKEW_MS = 5 * 60_000;
/** 방향별 키 — 요청과 응답은 다른 키(같은 봉인을 되돌려 보내 통과시키지 못하게). */
const keyOf = (token, kind) => crypto.createHmac('sha256', Buffer.from(String(token), 'utf8')).update(`ossec-v2-${kind}`).digest();
const SEALED_RE = /^[A-Za-z0-9+/]{16}\.[A-Za-z0-9+/=]*\.[A-Za-z0-9+/]{22}==$/;
/** 본문 봉인(AES-256-GCM) — '<iv>.<암호문>.<태그>'(base64). */
export function sealBody(token, kind, plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyOf(token, kind), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `${iv.toString('base64')}.${ct.toString('base64')}.${c.getAuthTag().toString('base64')}`;
}
/** 봉인 풀기 — 키가 다르거나 바뀌었으면 unauthorized. */
export function openBody(token, kind, sealed) {
  if (typeof sealed !== 'string' || !SEALED_RE.test(sealed)) throw bad('unauthorized', '봉인 형식이 아닙니다');
  const [iv, ct, tag] = sealed.split('.').map((x) => Buffer.from(x, 'base64'));
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', keyOf(token, kind), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  } catch { throw bad('unauthorized', '봉인을 풀지 못했습니다(키가 다르거나 바뀐 본문)'); }
}

/*
 * 되보내기 표지 기억(seen — 부르는 쪽이 넘기는 Map: 표지 → 요청 시각)의 정리(반증 14회차 S14-1 · 16회차 S16R-1).
 * 뜻: 2만(SEEN_HIGH)을 넘으면 **지금 지울 수 있는** 표지(now - ts > 5분 — SKEW_MS)를 요청 시각이 이른 것부터 지워 1만(SEEN_LOW)까지 줄인다.
 * 지울 수 없는 표지(5분 안 · 미래 — 지금 시각 검사를 지날 수 있는 것)는 하나도 지우지 않는다 — 되보내기 거부가 그것에 기댄다.
 * 그래서 정리 뒤 기억은 언제나 max(2만, 지금 지울 수 없는 표지 수) 이하다 — 예전 고리(Map 을 처음부터 훑음)와 같은 상한이고, 이 뜻을 지키는 정리 중 가장 작다.
 * 차례는 요청 시각의 **최소 힙**(Map 마다 WeakMap 에 평행 배열 둘)이다 — 머리가 언제나 시각이 가장 이른 표지라, 머리를 지울 수 없으면 지울 것이 없다.
 * 요청 하나의 일 = 넣기 하나 + 지운 수(+ 부르는 쪽이 고친 표지 버리기) — 하나에 O(log n)(n 이 10만이어도 17 단계) · 지운 수는 넣은 수를 넘지 않는다(분할 상환).
 * Map 을 처음부터 훑는 정리로 되돌리지 말 것 — 예전 고리는 지울 것이 없으면 요청마다 Map 전체를 돌았고(7만 요청 뒤 요청당 3.7ms), '첫 새 표지에서 멈춤' 도
 * V8 이 지운 칸을 건너뛰느라 크기에 비례한다(2만 19µs · 20만 54µs).
 * 넣은 차례의 줄로도 되돌리지 말 것(16회차 판): 시계가 뒤로 돌면(NTP 계단 · 관리자 조정 — 같은 서버에서도) 차례가 시각과 어긋나, 지울 수 없는 머리(창 안 미래 ·
 * 창 안 지난 표지)가 뒤의 지울 수 있는 표지를 막았다 — 10분 역행 · 초당 약 67건에서 기억 6만 · 30분 역행에서 8만(예전 고리 4만) · 막힌 뒤 한 요청에 4만 ~ 5만 7천 건 몰아 지움.
 * 힙은 같은 장면에서 4만 · 한 요청 최대 2건이다(dbg17 S 재현).
 * 되보내기: 지운 표지는 그 순간 now - ts > 5분이라 시각 검사가 거부한다. 그 뒤로도 거부되는 것은 **시계가 뒤로 돌지 않을 때뿐**이다 — 시계가 δ 만큼 뒤로 돌면 지울 때 나이가
 * (5분, 5분 + δ] 이던 표지는 시각 검사를 다시 지나고 기억에도 없어 받아들여진다(δ = 0.128초 — ntpd 계단 문턱 — 여도 · 예전 고리와 같은 성질 · 16회차 반증 S16R-2).
 * 나이가 5분에 가까운 표지를 지우는 것은 5분 안 요청이 1만을 넘을 때(초당 약 33건 이상이 5분 이어질 때)뿐이고, 그보다 낮으면 지우는 표지는 1만 번째보다 오래됐다.
 * 이 길로 되보낼 줄을 얻을 수 있는 쪽은 이미 키를 가졌다: Linux 의 유닉스 소켓 흐름은 root 와 두 끝 프로세스의 계정(ptrace · 그 메모리)만 볼 수 있고 셋 다 토큰
 * (0640 — 보안 계정 소유 · 포탈 그룹)을 읽는다 — 되보내기 없이도 새 요청을 봉인할 수 있다. Windows(데모 · 개발) 파이프를 먼저 차지한 쪽이 얻는 줄은 진짜 서비스가 받은 적 없는 줄이다
 * (진짜 서비스는 그 이름을 듣지 못하고 끝난다 — service/main.js 'already-running') — 이 구멍과 무관하다. 그래서 동작은 바꾸지 않았다(지우는 조건에 여유를 두면 여유만큼의 역행만 막고 기억이 요청률 × 여유만큼 는다).
 * 미리 든 표지: 그 Map 을 처음 볼 때 한 번 힙에 싣는다(O(n) · service/main.js 는 빈 Map 에서 시작). 값이 **유한한 수가 아니면** 싣지 않는다 — 지우지 않고 머리도 막지 않는다.
 * 예전 고리는 now - t 로 견줘 수로 바뀌는 값(null · Date · '1000' · true · -Infinity)은 지웠고 NaN 이 되는 값('x' · undefined · {})과 Infinity 만 남겼다(16회차 반증 S16R-3).
 * 운영 Map 에는 여기서 넣은 안전한 정수만 있어(parseRequest 가 Number.isSafeInteger 로 거름) 그런 값이 생기지 않는다.
 * 힙의 값이 Map 의 지금 값과 다르면(부르는 쪽이 따로 고치거나 지운 표지) 그 칸은 지우지 않고 버린다 — 부르는 쪽이 Map 을 고치지 않으면 힙 크기 = 기억 크기.
 */
const SEEN_HIGH = 20_000;
const SEEN_LOW = 10_000;
const SEEN_HEAP = new WeakMap();   // seen Map → { k: [표지…], t: [요청 시각…] } — 최소 힙(t[0] 이 가장 이른 시각 · 부모 ≤ 자식)
/** i 자리에 (k, t) 를 놓고 아래로 내린다 — 자식 중 이른 쪽이 t 보다 이르면 올린다. */
function siftDown(h, i, k, t) {
  const n = h.t.length;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= n) break;
    if (c + 1 < n && h.t[c + 1] < h.t[c]) c += 1;
    if (!(h.t[c] < t)) break;
    h.k[i] = h.k[c]; h.t[i] = h.t[c]; i = c;
  }
  h.k[i] = k; h.t[i] = t;
}
function heapPush(h, k, t) {
  let i = h.t.length; h.k.push(k); h.t.push(t);
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!(t < h.t[p])) break;
    h.k[i] = h.k[p]; h.t[i] = h.t[p]; i = p;
  }
  h.k[i] = k; h.t[i] = t;
}
/** 머리를 뺀다 — 끝 칸을 머리에 놓고 내린다. */
function heapShift(h) {
  const k = h.k.pop(); const t = h.t.pop();
  if (h.t.length > 0) siftDown(h, 0, k, t);
}
function rememberNonce(seen, nonce, ts, now) {
  let h = SEEN_HEAP.get(seen);
  if (!h) {
    h = { k: [], t: [] };
    for (const [k, t] of seen) if (Number.isFinite(t)) { h.k.push(k); h.t.push(t); }   // 유한한 수가 아닌 값은 싣지 않는다(지우지 않음 — 위 머리말)
    for (let i = (h.t.length >> 1) - 1; i >= 0; i--) siftDown(h, i, h.k[i], h.t[i]);   // 한 번에 힙으로(아래에서 위로 — O(n))
    SEEN_HEAP.set(seen, h);
  }
  seen.set(nonce, ts); heapPush(h, nonce, ts);
  if (seen.size <= SEEN_HIGH) return;
  while (seen.size > SEEN_LOW && h.t.length > 0) {
    const k = h.k[0]; const t = h.t[0];
    if (seen.get(k) === t) {
      if (!(now - t > SKEW_MS)) break;   // 가장 이른 표지를 지울 수 없으면 지울 것이 없다
      seen.delete(k);
    }
    heapShift(h);
  }
}
/** 시험용 — 그 Map 의 힙 상태(queued: 힙에 든 표지 · ordered: 모든 칸이 부모 시각 ≤ 자식 시각인가 — O(n)). 힙이 없으면 null. */
export function _seenStatsForTest(seen) {
  const h = SEEN_HEAP.get(seen);
  if (!h) return null;
  let ordered = h.k.length === h.t.length;
  for (let i = 1; ordered && i < h.t.length; i++) if (h.t[(i - 1) >> 1] > h.t[i]) ordered = false;
  return { queued: h.t.length, ordered };
}

/**
 * 요청 한 줄 검사(보안 서비스 쪽). 같은 표지를 다시 보낸 요청은 거부한다(seen — 부르는 쪽이 넘기는 Map: nonce → 시각 · 정리는 rememberNonce).
 * @returns {{ call:string, args:object, nonce:string, app:string }}
 */
export function parseRequest(line, { token, now = Date.now(), seen = null }) {
  let m;
  try { m = JSON.parse(line); } catch { throw bad('bad-frame', '요청이 JSON 이 아닙니다'); }
  if (!m || typeof m !== 'object' || Array.isArray(m)) throw bad('bad-frame', '요청이 객체가 아닙니다');
  if (m.v !== PROTOCOL_V) throw bad('version-mismatch', `통신 판이 다릅니다(받은 ${String(m.v).slice(0, 8)} · 이 서비스 ${PROTOCOL_V}) — 포탈과 보안 서비스를 같은 판으로 다시 시작하세요`);
  const plain = openBody(token, 'req', m.body);
  let b;
  try { b = JSON.parse(plain); } catch { throw bad('bad-frame', '본문이 JSON 이 아닙니다'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw bad('bad-frame', '본문이 객체가 아닙니다');
  if (typeof b.nonce !== 'string' || !NONCE_RE.test(b.nonce)) throw bad('bad-frame', '요청 표지 형식이 아닙니다');
  // 점검 R17: 여기부터 던지는 오류는 요청 표지를 안다 — 오류에 nonce 를 실어 서비스가 그 표지로 답하게 한다(예전에는 빈 표지 응답을 포탈이
  // '다른 요청의 응답'(unauthorized → 503 '응답 없음')으로 바꿨다 — 모르는 호출 · args 형식 · 되보내기 · 시각 폭이 다 '응답 없음' 으로 보였다)
  const badN = (code, message) => Object.assign(bad(code, message), { nonce: b.nonce });
  if (!Number.isSafeInteger(b.ts) || Math.abs(now - b.ts) > SKEW_MS) throw badN('unauthorized', '요청 시각이 허용 폭 밖입니다');
  if (seen) {
    if (seen.has(b.nonce)) throw badN('unauthorized', '이미 받은 요청입니다(되보내기)');
    rememberNonce(seen, b.nonce, b.ts, now);
  }
  if (!CALLS.includes(b.call)) throw badN('unknown-call', `정해 두지 않은 호출입니다(${String(b.call).slice(0, 40)})`);
  const args = b.args == null ? {} : b.args;
  if (typeof args !== 'object' || Array.isArray(args)) throw badN('bad-frame', 'args 가 객체가 아닙니다');
  return { call: b.call, args, nonce: b.nonce, app: typeof b.app === 'string' ? b.app.slice(0, 32) : '' };
}
/** 응답 한 줄(보안 서비스 쪽) — 요청 표지를 되돌리고 서명한다. 표지를 모르면(요청을 못 읽음) 빈 표지. */
export function responseLine(token, nonce, payload) {
  const plain = JSON.stringify({ ...payload, nonce: NONCE_RE.test(String(nonce || '')) ? nonce : '' });
  return `${JSON.stringify({ v: PROTOCOL_V, body: sealBody(token, 'res', plain) })}\n`;
}
/** 연결이 끊겨 답을 받지 못한 것 — '응답 없음' 으로 센다(예전 판은 500 으로 새고 화면이 '도는 중' 으로 남았다 — 반증 4ⓑ). */
export const DROP_CODES = Object.freeze(['ENOENT', 'ECONNREFUSED', 'EACCES', 'EPERM', 'ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ETIMEDOUT']);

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
    const nonce = crypto.randomBytes(16).toString('hex');
    const line = `${JSON.stringify({ v: PROTOCOL_V, body: sealBody(token, 'req', JSON.stringify({ call, args, app, nonce, ts: Date.now() })) })}\n`;
    // request:true — 포탈이 보내려던 요청이 큰 것(응답이 큰 것과 가른다 — client.js httpOf 가 400 으로)
    if (Buffer.byteLength(line) > REQUEST_MAX_BYTES) { reject(Object.assign(bad('too-large', '요청이 상한보다 큽니다'), { request: true })); return; }
    const sock = net.createConnection(socketPath);
    let settled = false;
    const fin = (err, val) => { if (settled) return; settled = true; sock.destroy(); if (err) reject(err); else resolve(val); };
    sock.on('error', (e) => fin(DROP_CODES.includes(e.code) ? bad('unavailable', `보안 서비스에 연결하지 못했거나 연결이 끊겼습니다(${e.code})`) : e));
    sock.once('connect', () => {
      sock.write(line);
      readLine(sock, { maxBytes: RESPONSE_MAX_BYTES, timeoutMs }).then((resLine) => {
        let m;
        try { m = JSON.parse(resLine); } catch { fin(bad('bad-frame', '응답이 JSON 이 아닙니다')); return; }
        if (!m || m.v !== PROTOCOL_V) { fin(bad('version-mismatch', '보안 서비스의 통신 판이 다릅니다 — 같은 판으로 다시 시작하세요')); return; }
        // 응답이 진짜 보안 서비스의 것인가(토큰을 아는 쪽만 봉인한다) · 이 요청의 응답인가
        let plain;
        try { plain = openBody(token, 'res', m.body); } catch { fin(bad('unauthorized', '응답 봉인을 풀지 못했습니다 — 다른 프로세스가 통로를 차지했을 수 있습니다')); return; }
        let r;
        try { r = JSON.parse(plain); } catch { fin(bad('bad-frame', '응답 본문이 JSON 이 아닙니다')); return; }
        if (!r || r.nonce !== nonce) { fin(bad('unauthorized', '다른 요청의 응답입니다')); return; }
        if (r.ok) fin(null, r.result);
        // answered — 봉인이 풀리고 이 요청의 표지로 온 오류: 서비스는 살아서 답했다(후속 F-C — client.js 가 '응답 없음' 으로 세지 않는다)
        else fin(Object.assign(new Error(String(r.error?.message || '보안 서비스 오류').slice(0, 300)), { code: String(r.error?.code || 'error').slice(0, 40), status: Number.isSafeInteger(r.error?.status) ? r.error.status : undefined, answered: true }));
      }, (e) => fin(e?.code === 'closed' ? bad('unavailable', '보안 서비스가 답하기 전에 연결을 닫았습니다') : e));
    });
  });
}
