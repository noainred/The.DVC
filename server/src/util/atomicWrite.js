import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { threadId } from 'node:worker_threads';
import { refuseWorkerWrite, inCollectWorker } from './workerMode.js'; // 수집 작업자는 디스크에 쓰지 않는다(collectWorker/CLAUDE.md)

/**
 * 원자적 파일 쓰기 — 임시파일에 기록 후 rename으로 교체한다. writeFileSync는 기록 도중
 * 크래시/정전 시 파일을 truncate/부분기록 상태로 남겨, 다음 로드에서 JSON 파싱 실패 →
 * 빈 값 반환 → 다음 저장이 손상본을 덮어쓰며 데이터가 영구 유실될 수 있다. rename은 같은
 * 파일시스템에서 원자적이므로 '온전한 이전본' 또는 '온전한 새본'만 남는다.
 */
/**
 * v2.689(G2 B3): Buffer·TypedArray 도 받는다(백업 gzip 아카이브). `fs.writeSync(fd, buf)` 는 쓴 바이트 수를 돌려줄 뿐
 * 전부 썼다고 보장하지 않으므로 바이너리는 끝까지 이어 쓴다. 문자열 경로는 예전과 같다.
 */
function writeAll(fd, data) {
  // v3.10.3: 문자열도 Buffer 로 바꿔 끝까지 쓴다 — `fs.writeSync(fd, string)` 는 쓴 바이트 수를 돌려줄 뿐이라 짧게 쓰인 것을 놓치면
  //   잘린 파일이 rename 으로 원본을 대신한다(원자적 쓰기의 목적이 무너진다).
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8')
    : !ArrayBuffer.isView(data) ? Buffer.from(String(data ?? ''), 'utf8')
      : Buffer.isBuffer(data) ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  let off = 0;
  while (off < buf.length) {
    const n = fs.writeSync(fd, buf, off, buf.length - off);
    if (!(n > 0)) throw new Error(`atomicWrite: 쓰기가 진행되지 않습니다(${off}/${buf.length}바이트)`);
    off += n;
  }
}

let _tmpSeq = 0;
const ASYNC_TMP_TAG = '.atmp-';   // 비동기판 임시 파일 표지(동기판 '.tmp-' 와 겹치지 않게 — sweepStaleAsyncTmp 가 이것만 치운다)

export function atomicWriteFileSync(file, data, { mode = 0o600 } = {}) {
  refuseWorkerWrite(file);   // 수집 작업자 — 임시 파일 · 폴더도 만들지 않는다
  // 125회차 F1: 본문은 문자열 · Buffer(TypedArray · DataView)만 받는다. v3.10.3 이 '그 밖의 값' 을 String(data ?? '') 로 바꿔 쓰게 하면서
  //   `JSON.stringify(undefined)`(= undefined) · null 이 **0바이트 파일로 원본을 대신**했고 객체는 '[object Object]' 가 됐다(재현 — 그 전에는
  //   fs.writeSync 가 ERR_INVALID_ARG_TYPE 로 던져 원본이 남았다). 임시 파일을 만들기 전에 던진다 — 원본도 폴더도 건드리지 않는다.
  if (typeof data !== 'string' && !ArrayBuffer.isView(data)) {
    const got = data === null ? 'null' : Array.isArray(data) ? 'array' : typeof data;
    throw Object.assign(new TypeError(`atomicWrite: 본문은 문자열 · Buffer 여야 합니다(받은 것: ${got}) — ${path.basename(String(file))} 을 쓰지 않았습니다`), { code: 'ERR_INVALID_ARG_TYPE' });
  }
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  // v3.10.3: 순번을 붙인다 — 같은 프로세스의 워커 스레드(같은 pid)가 같은 ms 에 같은 파일을 쓰면 임시 이름이 겹쳐 서로의 내용을 덮었다.
  const tmp = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-t${threadId}-${++_tmpSeq}`);
  try {
    // 임시파일 데이터를 디스크에 fsync한 뒤 rename — fsync 없이는 rename 메타데이터가 데이터보다
    // 먼저 디스크에 닿아, 정전 시 대상이 0바이트/부분 파일로 남을 수 있다(정전 안전성 확보).
    const fd = fs.openSync(tmp, 'w', mode);
    try { writeAll(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    try { fs.chmodSync(tmp, mode); } catch { /* */ }
    fs.renameSync(tmp, file); // 같은 FS에서 원자적 교체
    // 디렉터리 엔트리(rename)도 fsync — 새 파일명이 정전에도 유실되지 않게. 미지원 플랫폼은 무시.
    try { const dfd = fs.openSync(dir, 'r'); try { fs.fsyncSync(dfd); } finally { fs.closeSync(dfd); } } catch { /* */ }
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* */ }
    throw e;
  }
}

/**
 * 이 파일을 지금 크기만큼 새로 쓸 수 있는가 — 같은 폴더에 같은 크기의 임시 파일을 실제로 써 보고(fsync) 지운다. 되면 null, 안 되면 오류 코드(글자).
 *   spare = 크기에 더해 써 볼 바이트(파일 뒤에 덧붙여 쓰는 저장소 — SQLite 의 -wal).
 *   권한만 보면 디스크 여유가 파일보다 작은 경우를 놓친다(재현 — 일괄 비밀번호 변경이 장비 40대를 바꾸는 동안 등록부는 한 번도 저장되지 않았다). 난수로 채운다 — 압축하는 파일시스템에서도 자리를 실제로 쓰게.
 */
export function fileWriteProblem(file, { spare = 4096 } = {}) {
  if (inCollectWorker()) return 'worker-read-only';
  let tmp = '';
  try {
    let size = 0; try { size = fs.statSync(file).size; } catch (e) { if (e?.code !== 'ENOENT') throw e; }
    // 교체(rename)를 막는 파일 자체의 속성 — 바꿀 수 없음(chattr +i)이면 root 도 쓰기로 못 연다(EPERM). 읽기 전용 모드(EACCES)는 교체가 되므로 막지 않는다 — 단 읽기로도 못 열면 막는다: 저장이 파일의 못 푼 암호문을 확인하려고 읽는다(security/keepSealed.js · 재현 — 장비를 바꾼 뒤에야 거절됐다). 옆에 써 보는 것만으로는 모른다(재현 — 첫 묶음의 장비가 바뀐 뒤에야 저장이 실패했다)
    //   ⚠ SQLite 파일은 열지 않는다 — 같은 프로세스가 그 파일을 열었다 닫으면 POSIX 잠금이 전부 풀려, 바깥 도구가 한 번 읽고 닫을 때 -wal 이 지워지고 그 뒤의 쓰기가 재시작 때 사라졌다(재현). 쓸 수 있는지는 SQLite 로 써 본다(keyvault/db.js probeWrite).
    if (!/\.db$/i.test(file)) try { fs.closeSync(fs.openSync(file, 'r+')); } catch (e) { if (e?.code === 'EPERM' || e?.code === 'EROFS') throw e; if (e?.code === 'EACCES') fs.closeSync(fs.openSync(file, 'r')); }
    tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-t${threadId}-${++_tmpSeq}`);
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { writeAll(fd, crypto.randomBytes(size + spare)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    return null;
  } catch (e) { return String(e?.code || 'write-error').slice(0, 32); } finally { if (tmp) { try { fs.unlinkSync(tmp); } catch { /* 만들지 못했다 */ } } }
}

/**
 * atomicWriteFileSync 의 비동기판(v3.80 — 2026-12-04 멈춤 프로파일: SAN 스냅샷 13.7MB 를 주기 끝마다 동기로 쓰며 주 스레드가 멈췄다).
 * 쓰기 · fsync · rename · 디렉터리 fsync 가 libuv 스레드 풀에서 돈다 — 주 스레드는 기다리지 않는다. 같은 정전 안전 순서(tmp → fsync → rename → 디렉터리 fsync).
 *
 * 같은 파일을 **동기로도** 쓰는 저장소(종료 flush · 삭제 즉시 쓰기)와 함께 쓸 때의 규약 — 옛 본문이 새 본문을 덮지 않게:
 *   · `onTmp(tmp)` 로 임시 경로를 알린다. 동기 쪽은 자기 쓰기 **전에** 그 경로를 지운다(`fs.unlinkSync`) — rename 은 원자라 이 쓰기는
 *     그 전에 끝났거나(그러면 동기 쪽이 뒤에 덮는다) ENOENT 로 실패한다.
 *   · `stillWanted()` 를 매 await 뒤와 rename 직전에 본다 — false 면 임시 파일을 지우고 false 를 돌려준다(동기 쪽이 세대를 올렸다).
 *   · 본문은 **조각 배열**도 받는다(문자열 · Buffer 의 배열 — 차례로 쓴다). 큰 본문을 하나로 join 하면 그 join 과 UTF-8 변환이 주 스레드에서
 *     파일 크기에 비례해 한 덩어리로 돈다(반증 F2 재현: 20MB 43ms) — 호출부가 양보하며 조각을 Buffer 로 만들어 넘긴다.
 *   · 임시 파일 표지는 `.atmp-`(동기판 '.tmp-' 와 다르다) — 쓰는 도중 프로세스가 끝나 남은 것은 `sweepStaleAsyncTmp(file)` 로 기동 때 치운다(반증 F5 ·
 *     ipam/scanStore.js · idrac/sensorDetailCache.js 와 같은 규약).
 * @param {string} file
 * @param {string|ArrayBufferView|Array<string|ArrayBufferView>} data
 * @param {{mode?:number, stillWanted?:() => boolean, onTmp?:(tmp:string|null) => void}} [opt]
 * @returns {Promise<boolean>} 썼으면 true, stillWanted 가 거절해 그만뒀으면 false(오류는 던진다)
 */
export async function atomicWriteFileAsync(file, data, { mode = 0o600, stillWanted = () => true, onTmp = null } = {}) {
  refuseWorkerWrite(file);
  const okPart = (x) => typeof x === 'string' || ArrayBuffer.isView(x);
  if (!okPart(data) && !(Array.isArray(data) && data.every(okPart))) {
    const got = data === null ? 'null' : Array.isArray(data) ? 'array(문자열 · Buffer 가 아닌 조각)' : typeof data;
    throw Object.assign(new TypeError(`atomicWrite: 본문은 문자열 · Buffer(또는 그 배열)여야 합니다(받은 것: ${got}) — ${path.basename(String(file))} 을 쓰지 않았습니다`), { code: 'ERR_INVALID_ARG_TYPE' });
  }
  const dir = path.dirname(file);
  const tmp = path.join(dir, `.${path.basename(file)}${ASYNC_TMP_TAG}${process.pid}-${Date.now()}-t${threadId}-${++_tmpSeq}`);
  const drop = async () => { try { await fs.promises.unlink(tmp); } catch { /* 없음 — 동기 쪽이 지웠다 */ } };
  await fs.promises.mkdir(dir, { recursive: true });
  if (!stillWanted()) return false;
  onTmp?.(tmp);
  try {
    const fh = await fs.promises.open(tmp, 'w', mode);
    try {
      if (Array.isArray(data)) {
        // FileHandle.writeFile 은 열린 핸들의 현재 위치부터 쓴다(조각을 차례로 이어 쓴다 — 부분 쓰기는 writeFile 이 끝까지 반복한다).
        for (const part of data) { await fh.writeFile(part); if (!stillWanted()) break; }
      } else await fh.writeFile(data);
      await fh.sync();
    } finally { await fh.close(); }
    try { await fs.promises.chmod(tmp, mode); } catch { /* */ }
    if (!stillWanted()) { await drop(); return false; }
    await fs.promises.rename(tmp, file);
    try { const d = await fs.promises.open(dir, 'r'); try { await d.sync(); } finally { await d.close(); } } catch { /* */ }
    return true;
  } catch (e) {
    await drop();
    throw e;
  } finally { onTmp?.(null); }
}

/**
 * atomicWriteFileAsync 가 쓰는 도중 프로세스가 끝나(강제 종료 · 정전) 남긴 임시 파일을 치운다 — **다른 프로세스(pid)의 것만**(이 프로세스의 진행 중 쓰기는
 * 건드리지 않는다). 기동 때 그 파일을 쓰는 모듈이 한 번 부른다. 지운 개수를 돌려준다(디렉터리가 없으면 0).
 * v3.80 반증(관찰): 컨테이너처럼 PID 가 기동마다 같으면 앞 프로세스가 남긴 것도 '이 프로세스 것' 으로 보여 영영 남았다 — 같은 pid 라도 수정 시각이
 *   이 프로세스 시작보다 앞서면(2초 여유 — 시계 · 파일 시스템 시각 단위) 앞 프로세스의 것이라 치운다.
 * @param {string} file  본 파일 경로(같은 디렉터리의 `.<이름>.atmp-<pid>-…` 를 본다)
 */
export function sweepStaleAsyncTmp(file) {
  if (inCollectWorker()) return 0;   // 남은 임시 파일은 포탈이 치운다(작업자는 지우지도 않는다)
  const dir = path.dirname(file);
  const pre = `.${path.basename(file)}${ASYNC_TMP_TAG}`;
  let n = 0;
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    if (!name.startsWith(pre)) continue;
    const pid = Number(name.slice(pre.length).split('-')[0]);
    if (pid === process.pid) {
      let mt = Infinity;
      try { mt = fs.statSync(path.join(dir, name)).mtimeMs; } catch { continue; }
      if (!(mt < Date.now() - process.uptime() * 1000 - 2000)) continue;   // 이 프로세스가 쓰는 중일 수 있다
    }
    try { fs.unlinkSync(path.join(dir, name)); n++; } catch { /* 이미 없음 */ }
  }
  return n;
}

/**
 * v2.744(리드 후속 RY): 파일 로드 오류 사유를 **원문 글자 없이** 분류한다(순수 — 판정은 이 함수 하나).
 *   V8 의 JSON.parse 오류는 오류 위치 앞뒤 원문 약 10자를 싣는다(짧은 파일은 내용 **전부**) — 손상된 파일이 자격증명·토큰 파일이면 그 조각이
 *   평문 비밀번호 일부다(재현: `"password": SuperSecret123!` → `Unexpected token 'S', ..."assword": SuperSecre"... is not valid JSON`).
 *   ⚠ 따옴표 쌍만 지우는 정규식으로는 부족하다 — 그 메시지의 따옴표는 짝이 맞지 않고(`..."assword": SuperSecre"...`), 조각이 여러 줄일 수도 있다.
 *   그래서 문장을 고쳐 쓰지 않고 **분류 + 숫자**만 남긴다:
 *     · kind 'parse' — JSON 형식 오류. 숫자(줄·칸·위치)만 옮긴다(V8 의 'Unexpected token X, "…"' 형식은 위치를 주지 않는다 — 그때는 분류만).
 *     · kind 'other' — 그 밖. `safeText` 는 따옴표·백슬래시·제어 문자가 없고 짧은(LOAD_REASON_SAFE_MAX) 사람 문장일 때만 원문(호출부가 직접 쓴
 *       '객체가 아님' 같은 사유), `sysCode` 는 EACCES 같은 시스템 오류 코드(경로는 옮기지 않는다).
 *   등록부 요약(util/registryCore.js summarizeRegistryError)도 이 함수로 판정한다 — 두 벌이면 한쪽만 고쳐진다.
 * @param {any} reason  오류 문자열 또는 Error(호출부가 넘기는 `e.message`·`e`)
 * @returns {{kind:'none'|'parse'|'other', line:(number|null), column:(number|null), position:(number|null), sysCode:(string|null), safeText:(string|null)}}
 */
export const LOAD_REASON_SAFE_MAX = 100;
const LOAD_PARSE_RE = /JSON|Unexpected (token|end|non-whitespace|number)|Bad (control|escaped|Unicode)|Expected |Unterminated /;
const LOAD_SYS_RE = /(?:^|[^A-Z])(E[A-Z]{2,15})(?![A-Za-z])/;
// 따옴표(ASCII·유니코드)·백슬래시·제어 문자 — 이것이 든 문장은 값이 끼어 있을 수 있다고 본다.
const LOAD_UNSAFE_RE = /["'`‘’‚‛“”„‟«»\\\u0000-\u001F\u007F]/;
const loadPosInt = (v) => {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 1e9 ? n : null;
};
function loadReasonRaw(reason) {
  try {
    const v = reason && typeof reason === 'object' && 'message' in reason ? reason.message : reason;
    if (v == null) return '';
    // 정규식 입력 상한 — 길이를 먼저 자른다(엣지가 보낸 글자도 지나간다).
    return (typeof v === 'string' ? v : String(v)).slice(0, 400);
  } catch { return ''; }
}
export function classifyLoadReason(reason) {
  const raw = loadReasonRaw(reason);
  const out = { kind: 'none', line: null, column: null, position: null, sysCode: null, safeText: null };
  if (!raw) return out;
  if (LOAD_PARSE_RE.test(raw)) {
    out.kind = 'parse';
    const lc = /\(line (\d{1,9}) column (\d{1,9})\)/.exec(raw);
    if (lc) { out.line = loadPosInt(lc[1]); out.column = loadPosInt(lc[2]); }
    const p = /at position (\d{1,9})/.exec(raw);
    if (p) out.position = loadPosInt(p[1]);
    return out;
  }
  out.kind = 'other';
  const s = LOAD_SYS_RE.exec(raw);
  if (s) out.sysCode = s[1];
  const t = raw.trim();
  if (t && t.length <= LOAD_REASON_SAFE_MAX && !LOAD_UNSAFE_RE.test(t)) out.safeText = t;
  return out;
}
/** 위치 문구(관리자·콘솔용) — 줄·칸이 있으면 그것, 없으면 위치, 둘 다 없으면 ''. */
export function loadReasonWhere({ line = null, column = null, position = null } = {}) {
  if (line != null && column != null) return `${line}번째 줄 ${column}번째 칸`;
  return position != null ? `위치 ${position}` : '';
}
/**
 * 로드 오류 사유의 **사람이 읽는 요약**(원문 조각 없음) — preserveCorrupt 콘솔 줄이 쓴다. 이 줄은 엣지 링 버퍼로 중앙 엣지 로그에 당겨지고
 *   로그 가림(edgelog/redact)은 `KEY=값` 꼴만 잡아 V8 조각을 지우지 못한다. 원문은 보존본 파일(`<file>.corrupt.<시각>`)에 그대로 있다.
 * @returns {string}  빈 사유면 ''
 */
export function summarizeLoadReason(reason) {
  const c = classifyLoadReason(reason);
  if (c.kind === 'none') return '';
  if (c.kind === 'parse') { const w = loadReasonWhere(c); return `JSON 형식 오류${w ? `(${w})` : ''}`; }
  if (c.safeText) return c.safeText;
  if (c.sysCode) return `읽기 오류(${c.sysCode})`;
  return '읽기 오류(사유 원문은 파일 내용이 들어갈 수 있어 싣지 않습니다 — 보존본 파일을 직접 여세요)';
}

/**
 * v2.744(회귀 검토 리드): **이미 사람 문장으로 만든 사유는 그대로 두고**, 값이 끼었을 수 있는 원문만 요약한다. 판정 기준은 `LOAD_UNSAFE_RE`
 *   (따옴표·백슬래시·제어 문자) — V8 의 JSON.parse 오류는 파일 조각을 언제나 따옴표로 감싸 보여 준다('…"assword": SuperSecre"…'). 따옴표 없는
 *   V8 문구('Bad control character … at position 32 (line 1 column 33)')와 이 저장소가 만든 한글 사유는 그대로 남는다(조치 단서를 지우지 않게).
 * @returns {string}  빈 사유면 ''
 */
export function safeLoadText(reason, max = 200) {
  const raw = loadReasonRaw(reason).slice(0, max);
  if (!raw) return '';
  return LOAD_UNSAFE_RE.test(raw) ? summarizeLoadReason(reason) : raw;
}
/** 반증 11h N2: 원문이 안전할 때만 그대로(아니면 '') — 파일 읽기가 아닌 곳(DB 적재 · 코드 결함)은 '보존본 파일을 직접 여세요' 요약이 틀린 말이라 호출부가 코드 · 이름으로 대신한다. */
export function safeRawLoadText(reason, max = 200) {
  const raw = loadReasonRaw(reason).slice(0, max);
  return raw && !LOAD_UNSAFE_RE.test(raw) ? raw : '';
}

/**
 * 손상된 자격증명/설정 파일을 `<file>.corrupt.<ts>`로 보존한다(로드 시 JSON 파싱 실패 대응).
 * 손상본을 조용히 빈 값으로 취급하면, 다음 저장이 '온전했던 원본'을 빈/축소 목록으로 덮어써
 * 자격증명이 영구 유실된다(과거 감사 지적 H11/H12). 파싱 실패한 파일을 먼저 옆으로 치워
 * 운영자가 수동 복구할 수 있게 하고, 실패해도(권한 등) best-effort로 넘어간다.
 * v2.744(리드 후속 RY): 콘솔 줄의 사유는 `summarizeLoadReason` 요약이다 — 예전에는 `reason`(대개 JSON.parse 오류 원문 = 파일 조각)을 그대로
 *   찍어 그 조각이 엣지 로그로 중앙에 당겨졌다. '파싱 실패' 문구와 파일 이름·보존본 이름은 그대로다(로그 분석 규칙·테스트가 그 문구를 본다).
 * @returns 보존에 성공하면 백업 경로, 아니면 null.
 */
/**
 * v3.25.1: 손상 보존본 이름 `<file>.corrupt.<ms>` — 같은 밀리초에 이미 있으면 다음 숫자로 비켜 간다(형식은 숫자 그대로).
 *   예전에는 `Date.now()` 만 붙여, 같은 밀리초에 두 번 보존하면 renameSync 가 **앞 보존본을 덮어썼다**(빠른 CI 러너에서 재현 —
 *   rebut105a A4 '새 손상본도 옮긴다 1 !== 2' 로 v3.23.2 첫 게시 실행이 멈췄다). 동기 코드라 확인 ~ rename 사이에 끼어드는 쓰기는 없다.
 */
export function corruptBackupPath(file, now = Date.now()) {
  let ts = Math.floor(Number(now)) || 0;
  for (let i = 0; i < 1000; i += 1, ts += 1) {
    const p = `${file}.corrupt.${ts}`;
    try { fs.lstatSync(p); } catch (e) { if (e?.code === 'ENOENT') return p; }
  }
  return `${file}.corrupt.${ts}`;
}

const _preserveFailLogged = new Set();   // 옮기기 실패를 이미 콘솔에 남긴 파일(125회차 F5 — 파일마다 한 번)
export function preserveCorrupt(file, reason = '') {
  // 수집 작업자는 손상본을 옮기지 않는다(null = '옮기지 못함' — 원본은 그 자리에 남는다). 같은 파일을 포탈이 읽을 때 포탈이 보존한다.
  //   작업자가 먼저 옮기면 포탈은 '파일 없음' 으로 읽어 빈 값으로 시작한다(보존 사실을 화면 · 콘솔이 말하지 못한다).
  if (inCollectWorker()) return null;
  try {
    if (!fs.existsSync(file)) return null;
    const bak = corruptBackupPath(file);
    fs.renameSync(file, bak);
    const why = summarizeLoadReason(reason);
    console.error(`[atomicWrite] ${path.basename(file)} 파싱 실패${why ? `(${why})` : ''} — 손상본을 ${path.basename(bak)}로 보존하고 빈 값으로 시작합니다. 자동 재저장이 덮어쓰기 전 수동 복구하세요.`);
    return bak;
  } catch (e) {
    // 125회차 F5: 옮기기 실패(못 쓰는 폴더 · EBUSY · EPERM)가 무음이었다 — 손상본은 **그 자리에 그대로** 있는데 콘솔 · 화면 어디에도 없어
    //   운영자는 없는 보존본(.corrupt.*)을 찾았다(재현: 서비스 계정이 못 쓰는 폴더 — 원본 남음 · 보존본 0개 · 콘솔 0줄). 파일마다 한 번만 남긴다
    //   (로드할 때마다 다시 시도하는 호출부가 콘솔을 채우지 않게). 반환값(null)은 그대로다.
    try {
      const key = String(file);
      if (!_preserveFailLogged.has(key)) {
        if (_preserveFailLogged.size >= 200) _preserveFailLogged.clear();
        _preserveFailLogged.add(key);
        const code = typeof e?.code === 'string' && /^E[A-Z0-9_]{2,31}$/.test(e.code) ? e.code : '사유 미상';
        console.error(`[atomicWrite] ${path.basename(key)} 파싱 실패 — 손상본을 보존본(.corrupt.*)으로 옮기지 못했습니다(${code}). 손상본은 그 자리에 그대로 있습니다 — 저장하면 보존본 없이 덮어쓰니 먼저 수동으로 복사해 두세요.`);
      }
    } catch { /* 콘솔 실패는 무시 */ }
    return null;
  }
}
