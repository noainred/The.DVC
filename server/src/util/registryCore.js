/**
 * util/registryCore.js — 장비 등록부(storage·sanswitch·pdu·cvp·bmstor)의 **공용 판정**(v2.613 PERSIST2613-04 · DEPS2613-04).
 *
 * 왜: 등록부 5벌이 같은 12줄(`load → openSecretsDeep → preserveCorrupt → corruptOnlyReason → 빈 목록`)을 복사해 들고 있었고
 *   이미 갈라져 있었다 — cvp 만 원소를 거르고(`s && typeof s === 'object'`), sanswitch·storage 는 원소 `null` 하나에
 *   `listDevices()` 가 **매 호출 TypeError**, bmstor 는 원소 변형(`s.groups`)에서 던져 **파일 전체를 손상으로 보존하고
 *   목록을 비웠다**(정상 서버까지 소실 — 스크래치 CONFIG_DIR 재현). `corruptOnlyReason` 은 4벌이 글자 그대로 같았다.
 *   CLAUDE.md '코어는 하나다'(v2.513)의 등록부 판이다.
 *
 * 범위: 손상 보존본 판정 · 로드 오류 상태 · 등록부 파일 읽기(read — 읽기 오류와 손상을 가른다 · 결정 78 남긴 것 ①) · 원소 형태 필터 · 법인 축(agent) 판정 **만**. 로드·저장 파이프라인 전체
 *   (`load/persist/secretCarry`)는 옮기지 않는다 — 비밀 승계(`accessMoved`)는 도구마다 접속 필드가 달라 한 벌로 묶으면
 *   회귀 위험이 이득보다 크다(verify-deps DEPS2613-04 판정). 각 등록부는 여기서 판정만 가져다 쓴다.
 *
 * ⚠ util/ 규약(arch2579): 도메인 모듈을 import 하지 않는다(fs·path + 같은 util/ 의 atomicWrite · jsonFileRead · fileMissing 만 — v2.744 리드 후속 RY · 결정 78 남긴 것 ① · 결정 A1).
 */
import fs from 'node:fs';
import path from 'node:path';
// v2.744(리드 후속 RY): 로드 오류 사유 분류는 atomicWrite 하나(preserveCorrupt 콘솔 줄과 같은 판정 — 두 벌 금지). atomicWrite 는 fs·path 만 import 한다(순환 없음).
import { classifyLoadReason, loadReasonWhere } from './atomicWrite.js';
// 결정(78 남긴 것 ①): 읽기 단계 실패(read-error)와 parse 실패(corrupt)를 가르는 판정은 공용 읽기 하나다(판정 사본 금지).
//   jsonFileLoad 가 아니라 순수 단계(jsonFileRead)에서 가져온다 — jsonFileLoad → settingsLoadError → registryCore 라 바로 가져오면 import 순환이다.
import { makeJsonFileReader, READ_RETRY_MS } from './jsonFileRead.js';
import { fileMissing, openProblem } from './fileMissing.js';   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검의 '보존본만 남음' 표시 판정(ENOENT 만 없음 — existsSync 금지 · 134회차)

/*
 * 결정 D1(2026-12-17 · 76~105 반증 1인 A1 성능 관찰): 서비스 점검 한 번에 'settings-files' · 'registry-files' 두 행이 파일 없는 항목마다
 *   설정 폴더를 동기 readdir 했다(실측 1,000개 폴더 6.4ms · 5,000개 33ms — 항목 수만큼 반복). withDirListingMemo(fn) 안에서는 같은 폴더를
 *   **한 번만** 읽고 그 목록을 다시 쓴다. 메모는 fn 이 끝나면 버린다(동기 호출 안에서만 — 요청 사이에 낡은 목록이 남지 않는다).
 *   readdir 실패도 메모한다(같은 호출 안에서 같은 오류를 다시 던진다 — 호출부 판정은 예전과 같다).
 */
let _dirMemo = null;
function listDirMemo(dir) {
  if (!_dirMemo) return fs.readdirSync(dir);
  if (_dirMemo.has(dir)) { const v = _dirMemo.get(dir); if (v instanceof Error) throw v; return v; }
  try { const v = fs.readdirSync(dir); _dirMemo.set(dir, v); return v; } catch (e) { _dirMemo.set(dir, e); throw e; }
}
/** 결정 D1: fn(동기)을 부르는 동안 corruptOnlyReason 의 폴더 목록을 폴더당 한 번만 읽는다. 중첩 호출은 바깥 메모를 그대로 쓴다. */
export function withDirListingMemo(fn) {
  if (_dirMemo) return fn();
  _dirMemo = new Map();
  try { return fn(); } finally { _dirMemo = null; }
}

/**
 * v2.612 LEFT2612-01: 파일이 없는데 손상 보존본(<파일>.corrupt.<시각>)만 있으면 재시작 뒤에도 '못 읽음' 이다 — 빈 목록으로
 *   출발하면 재시작 한 번으로 엣지 목록 삭제가 되살아난다. 관리자가 한 번 저장하면(파일이 생기면) 풀린다.
 * @returns {string|null} 사유 문구(가장 최근 보존본 이름 포함) 또는 null
 */
export function corruptOnlyReason(file) {
  try {
    const dir = path.dirname(file); const base = path.basename(file) + '.corrupt.';
    const hit = listDirMemo(dir).filter((n) => n.startsWith(base)).sort().pop();
    return hit ? `등록부 파일이 없고 손상 보존본(${hit})만 있습니다` : null;
  } catch { return null; }
}

/**
 * 로드 오류 상태(`registryLoadError()` 의 원천). 설정 pull 라우트(routes/central.js)가 이 값을 보고 503 으로 답한다 —
 *   빈 목록을 ok:true 로 내려보내면 엣지가 장비 목록·스냅샷을 통째로 지운다. 저장이 성공하면 `clear()`.
 * @param {{ label?:string, file?:(string|(() => string)), mustOpen?:boolean }} [opts]  mustOpen — 저장이 파일의 못 푼 암호문을 확인한다(keepLostSeals 를 쓰는 등록부만 — 아래 writeRefusal)
 *   결정(76~105 남긴 것 · 2026-11-20) A1: `label`(사람이 읽는 이름)을 주면 서비스 점검의 '장비 등록부 파일' 행(표시 전용)에 등록된다 —
 *   `file` 은 등록부 파일 경로(글자 또는 호출 시점에 계산하는 함수 — 테스트가 CONFIG_DIR 를 바꿀 수 있다). label 이 없으면 등록하지 않는다(예전과 같다).
 * @returns {{ get:() => (null|{at:number, reason:string}), set:(reason:any) => object, clear:() => void, checkCorruptOnly:(file:string) => void }}
 */
export function makeLoadError(opts = {}) {
  let err = null;
  // 결정(78 남긴 것 ①): 등록부 파일 읽기(read) 상태 — reader 는 처음 read() 때 그 파일로 만든다(테스트가 CONFIG_DIR 를 바꾸면 다시 만든다).
  let reader = null; let readerFile = ''; let curParse = JSON.parse;
  let pending = false;   // 마지막 read() 가 읽기 오류였다 — 호출부는 캐시(빈 목록)를 믿지 말고 다시 read() 한다(간격 안이면 디스크를 보지 않는다)
  const codeOf = (e) => String((e && typeof e === 'object' ? e.code : '') || 'read-error').slice(0, 32);
  const api = {
    get: () => err,
    set(reason) {
      const msg = reason && typeof reason === 'object' && 'message' in reason ? reason.message : reason;
      err = { at: Date.now(), reason: String(msg ?? '').slice(0, 200) };
      return err;
    },
    clear() { err = null; pending = false; reader?.reset(); },
    /**
     * 결정(78 남긴 것 ① — 사용자 '권장안대로'): 등록부 파일을 읽는다. 예전에는 등록부마다 `try { JSON.parse(readFileSync) } catch { preserveCorrupt; set }`
     *   하나로 받아 **읽기 오류**(EACCES · EIO · EISDIR)도 손상으로 보고 온전한 원본(자격증명 파일)을 `.corrupt.*` 로 옮긴 뒤 빈 목록으로 돌았다 —
     *   권한을 바로잡아도 원본은 보존본에만 남았고(재시작 뒤에도 '못 읽음'), 다음 저장이 빈 목록 위에 한 건만 든 파일을 썼다.
     *   이제 판정은 공용 로더(util/jsonFileLoad.js — 읽기 단계 실패 = read-error · parse 실패 = corrupt):
     *    - read-error: 원본을 **옮기지 않는다** · 오류(`readError:true`)를 세운다 · `readPending()` 이 참 — 호출부는 결과를 캐시로 믿지 않는다 ·
     *      다시 읽기는 READ_RETRY_MS(30초) 간격(간격 안의 read() 는 디스크를 보지 않는다 — 요청마다 부르는 경로) · 쓰기는 `writeRefusal`/`assertWritable` 이 거절한다.
     *      읽히면 그 오류만 지우고 정상으로 돌아온다(재시작 · 사람 조치 없이).
     *    - corrupt: 예전과 같다 — 원본을 보존본으로 옮기고(preserveCorrupt — 사유 포함) 오류를 세운다. 저장으로 풀리는 규약(v2.612)도 그대로다.
     *    - missing · ok: 오류를 세우지 않는다(missing 의 보존본 판정은 호출부의 checkCorruptOnly).
     * @param {string} file
     * @param {(text:string) => any} [parse]  JSON.parse + 형식 검사 · 복호 · 정규화(던지면 손상 — 예전 try 블록과 같은 범위)
     * @returns {{kind:'ok', value:any} | {kind:'missing'} | {kind:'corrupt'} | {kind:'read-error', code:string}}
     */
    read(file, parse = JSON.parse) {
      curParse = typeof parse === 'function' ? parse : JSON.parse;
      const f = String(file || '');
      if (!reader || readerFile !== f) { readerFile = f; reader = makeJsonFileReader(() => readerFile, { parse: (t) => curParse(t), tag: 'registry' }); }
      const r = reader.read();
      if (r.kind === 'read-error') {
        const code = codeOf(r.error);
        // 이어지는 읽기 오류는 처음 시각(at)을 유지한다. 사유는 고정 문구 + 시스템 오류 코드만(파일 조각 없음 — summarizeRegistryError 가 sysCode 를 뽑는다).
        if (!err?.readError) err = { at: Date.now(), reason: `읽기 오류(${code}) — 손상이 아니라 원본은 그대로 둡니다`, readError: true, code };
        pending = true;
        return { kind: 'read-error', code: err.code || code };
      }
      if (pending) { pending = false; if (err?.readError) err = null; }
      if (r.kind === 'corrupt') { api.set(r.error); return { kind: 'corrupt' }; }
      if (r.kind === 'missing') return { kind: 'missing' };
      return { kind: 'ok', value: r.value };
    },
    /** 결정(78 남긴 것 ①): 마지막 read() 가 읽기 오류였는가 — 참이면 캐시를 믿지 말고 다시 read() 한다. */
    readPending: () => pending,
    /**
     * 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(라우트 409 — 설정 파일의 settings-unreadable 과 같은 뜻). 손상(보존본으로 옮김)은 거절하지 않는다 —
     *   관리자 저장이 새 등록부를 만드는 v2.612 규약 그대로다(자동 경로는 autoWriteRefusal 이 따로 막는다). 읽기 오류는 원본이 그 자리에 있어
     *   원자적 쓰기(rename)가 그 원본을 **보존본도 없이** 덮는다 — 그래서 사람의 저장도 막는다.
     * mustOpen 등록부(저장할 때 파일의 못 푼 암호문을 확인하는 곳 — security/keepSealed.js)는 마지막 읽기가 됐어도 **지금** 열리지 않으면(권한만 바뀜 — 로더는 수정 시각만 보고 캐시를 쓴다) 같은 답을 한다. 로더의 상태는 바꾸지 않는다 — 수집은 읽어 둔 목록으로 계속 돈다.
     *   ⚠ 모든 등록부에 걸지 않는다: 나머지는 읽어 둔 목록으로 저장하면 권한까지 저절로 고쳐진다. 전부에 걸었더니 저장이 실패할 줄 모르는 길이 깨졌다(재현 — 법인 Director 의 비밀번호를 바꾼 뒤 저장이 거절돼 접속을 잃음 · 예약 백업이 표시 없이 멈춤 · 나간 백업을 실패로 답해 두 번 실행).
     * @param {string} what  사람이 읽는 이름(예 'PDU 등록부(pdu-devices.json)')
     * @returns {null|{ok:false, code:'registry-unreadable', status:409, readError:true, reason:string}}
     */
    writeRefusal(what = '등록부') {
      const at = opts?.mustOpen === true ? readerFile || (typeof opts.file === 'string' ? opts.file : '') : '';   // 이 프로세스가 만든 파일은 아직 읽은 적이 없다(캐시를 저장이 채운다)
      const now = err?.readError ? (err.code || 'read-error') : at ? openProblem(at) : '';
      if (!now) return null;
      const secs = Math.round(READ_RETRY_MS / 1000);
      return {
        ok: false, code: 'registry-unreadable', status: 409, readError: true,
        reason: `${what}를 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류(${now})이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(${secs}초마다 다시 읽고, 읽히면 저장이 다시 열립니다).`,
      };
    },
    /** writeRefusal 을 던지는 꼴(등록부의 persist() 가 마지막 방어선으로 부른다 — 어느 경로도 읽기 오류 중에 원본을 덮지 않게). */
    assertWritable(what = '등록부') {
      const ref = api.writeRefusal(what);
      if (!ref) return;
      const e = new Error(ref.reason);
      Object.assign(e, { code: ref.code, status: ref.status, readError: true, refusal: ref });
      throw e;
    },
    /** 오류가 없고 파일도 없을 때 손상 보존본만 남아 있으면 그 사유를 오류로 세운다(load() 끝에서 부른다). */
    checkCorruptOnly(file) {
      if (err) return;
      let exists = false;
      try { exists = fs.existsSync(file); } catch { exists = false; }
      if (exists) return;
      const why = corruptOnlyReason(file);
      if (why) Object.assign(api.set(why), { onlyPreserved: true });   // 지금 손상된 것이 아니라 파일이 없고 예전 보존본만 있다 — 안내가 다르다(더 최근 백업이 있을 수 있다)
    },
  };
  const label = typeof opts?.label === 'string' ? opts.label.trim().slice(0, 80) : '';
  if (label) registerRegistryStatus({ label, file: opts.file, get: () => err });
  return api;
}

/*
 * 결정(76~105 남긴 것 · 2026-11-20) A1(권장안): 장비 등록부의 '못 읽음'(읽기 오류 · 손상 · 보존본만 남음)을 **서비스 점검**에 — 예전에는 makeLoadError 가
 *   이름 · 파일 없이 만들어져 그 사실이 그 도구 화면의 배너(와 일부 설정 상태)에만 있었다. 서비스 점검의 'settings-files' 행은 makeSettingsLoadError 로
 *   등록한 설정 파일만 본다(util/settingsLoadError.js). 여기 등록한 것은 health/services.js 의 'registry-files' 행이 읽는다(**표시 전용**).
 *   ⚠ 'settings-files' 의 [기본값으로 확정] 과 섞지 않는다 — 등록부를 '지금 값(빈 목록)으로 확정' 하면 보존본에만 남은 장비 · 자격증명이 사라진다.
 *     그래서 여기에는 확정 함수가 없고, 확정 라우트(confirmSettingsDefault)는 이 목록의 파일을 모른다(unknown-file).
 */
const _registryFiles = [];

/**
 * 결정 A1: makeLoadError 를 쓰지 않는 등록부(읽기 상태를 따로 들고 있는 것 — 예 proxy/registry.js)가 같은 행에 등록한다.
 * @param {{ label:string, file?:(string|(() => string)), get:() => (null|{at?:number, reason?:string, readError?:boolean, code?:string}) }} ent
 *   `get` 은 상태만 돌려준다(던지면 그 줄을 건너뛴다). 파일을 다시 읽어야 한다면 그 모듈의 간격 규칙을 따를 것(조회는 15초마다 온다).
 */
export function registerRegistryStatus({ label, file, get } = {}) {
  const l = typeof label === 'string' ? label.trim().slice(0, 80) : '';
  if (!l || typeof get !== 'function') return;
  _registryFiles.push({ label: l, file, get });
}

const registryFullPath = (file) => { try { return String((typeof file === 'function' ? file() : file) || ''); } catch { return ''; } };

/**
 * 결정 A1: 등록한 장비 등록부 중 지금 '못 읽음' 인 것(서비스 점검용 — 표시 전용). 모듈을 다시 로드하지 않고 상태를 세우지도 않는다.
 *   파일이 **정말 없고**(ENOENT) 손상 보존본만 있으면(아직 로드되지 않은 등록부) 그 사실도 싣는다 — 표시만 하고 그 모듈의 표지는 건드리지 않는다
 *   (표지는 그 모듈의 load 가 checkCorruptOnly 로 세운다 — 조회가 503 을 켜지 않게).
 *   사유는 **요약**이다(summarizeRegistryError — 원문은 JSON.parse 오류 조각 = 자격증명 파일 내용 일부일 수 있다). `admin` 이면 위치까지(text), 아니면 분류 문구만(label).
 * @param {{ admin?:boolean }} [o]
 * @returns {{ file:string, label:string, at:(number|null), code:string, reason:string, sysCode?:string }[]}
 */
export function listRegistryLoadErrors({ admin = false } = {}) {
  const out = [];
  for (const ent of _registryFiles) {
    const full = registryFullPath(ent.file);
    let e = null;
    try { e = ent.get(); } catch { e = null; }
    if (!e && full) {
      try { if (fileMissing(full)) { const why = corruptOnlyReason(full); if (why) e = { at: null, reason: why }; } } catch { /* 판정 실패는 싣지 않는다 */ }
    }
    if (!e || typeof e !== 'object') continue;
    const sum = summarizeLocalLoadError(e);
    out.push({
      file: full ? path.basename(full) : '(경로 미상)', label: ent.label, at: Number.isFinite(e.at) ? e.at : null,
      code: sum.code, reason: admin ? sum.text : sum.label, ...(sum.sysCode ? { sysCode: sum.sysCode } : {}),
    });
  }
  return out;
}
/*
 * 결정 D1 반증 F1(2026-12-17 — 재현): summarizeRegistryError 는 JSON 문법 오류가 아닌 사유를 전부 'read-error' 로 보고 사유 글자에서 대문자 토큰(E…)을
 *   sysCode 로 뽑는다. 설정형 모듈 20곳은 형식 · 값 오류(sshaccess ShapeError 'stops.<키>' · bareos '형식 오류' · focusmon 감사 설정 invalid)도
 *   loadErr.set 으로 세워서, 서비스 점검이 손상을 '읽기 오류 — 원본 그대로 · 권한 확인' 으로 안내했고 파일 안의 키 이름(예 ESECRETTOKEN)이
 *   sysCode 로 비관리자 응답에까지 실렸다. 이 행(로컬 상태 — 엣지가 보낸 글자가 아니다)에서만 다음으로 고친다(엣지 경로 33곳의 분류는 그대로):
 *   · 읽기 오류는 표지(readError)가 있거나 사유에서 뽑은 코드가 **알려진 시스템 오류 코드**일 때만(sshaccess 는 표지 없이 '읽기 실패(EACCES)' 를 세운다).
 *   · sysCode 는 알려진 코드만 싣는다 — 그 밖의 대문자 토큰은 파일 내용일 수 있다.
 *   · 나머지(문법은 맞는데 모양 · 값이 틀림)는 'invalid' — 고정 문구만.
 */
export const LOCAL_SYS_CODES = Object.freeze(new Set(['EACCES', 'EPERM', 'EIO', 'EISDIR', 'ENOTDIR', 'EMFILE', 'ENFILE', 'EBUSY', 'ELOOP',
  'ENAMETOOLONG', 'EROFS', 'ENOSPC', 'EAGAIN', 'ETIMEDOUT', 'ENXIO', 'ESTALE', 'EINVAL', 'EFBIG', 'EOVERFLOW', 'EINTR', 'ENODEV', 'EBADF']));
export const LOCAL_INVALID_LABEL = '형식 · 값 오류';
export function summarizeLocalLoadError(e) {
  const sum = summarizeRegistryError(e) || summarizeRegistryError({ reason: '' });
  if (sum.code !== 'read-error') return sum;
  const own = e && typeof e.code === 'string' && LOCAL_SYS_CODES.has(e.code) ? e.code : null;
  const sys = own || (sum.sysCode && LOCAL_SYS_CODES.has(sum.sysCode) ? sum.sysCode : null);
  if (e?.readError === true || sys) {
    const label = REGISTRY_ERROR_LABEL['read-error'];
    return { ...sum, sysCode: sys, text: `${label}${sys ? `(${sys})` : ''}`, label };
  }
  return { code: 'invalid', line: null, column: null, position: null, sysCode: null, text: LOCAL_INVALID_LABEL, label: LOCAL_INVALID_LABEL };
}
/** 결정 A1: 등록한 장비 등록부 수(서비스 점검 '정상' 문구 · 테스트). */
export function registryStatusCount() { return _registryFiles.length; }

/**
 * v2.744(감사 EDGE-03): 등록부를 **읽지 못한 상태**에서 사람이 아닌 경로(엣지 현지 스캔·할당 스캐너·주기 스캔의 자동 등록)가 저장하려 할 때의 거절(순수).
 *   ⚠ v2.744(회귀 검토 GD-R3): 중앙 화면 '등록' 이 만든 위임 등록 잡은 사람 요청이다 — 그 경로는 `manualRemoteWriteRefusal`(아래)을 쓴다.
 *   그 저장이 성공하면 '읽지 못함' 표지가 지워지고(`loadErr.clear()`) 보존본(`.corrupt.<시각>`)에만 남은 등록이 조용히 사라진다 —
 *   v2.743 엣지 export 503 보호도 다음 자동 저장에서 풀려 중앙이 그 엣지의 다른 서버를 지웠다(재현). 표지를 지우는 것은
 *   관리자 저장(화면)뿐이다(`seedDevicesIfEmpty` 가 이미 같은 판단을 한다 — 손상이면 자동으로 쓰지 않는다).
 * @param {null|{at:number, reason:string}} err  그 등록부의 `registryLoadError()` 값
 * @param {string} what  사람에게 보일 등록부 이름(예: 'iDRAC 등록부(idrac.json)')
 * @returns {null|{ok:false, code:'registry-unreadable', reason:string, registryUnreadable:{at:(number|null), reason:string}}}
 *   읽을 수 있으면 null. `reason` 은 기존 호출부가 그대로 화면·회신에 싣는 사람 말이고 판정은 `code` 로 한다.
 */
export function autoWriteRefusal(err, what = '등록부') {
  if (!err) return null;
  // v2.744(회귀 검토 GD-R1): 사유는 원문(JSON.parse 오류 조각 — 자격증명 파일 내용 일부)이 아니라 요약이다 — 이 문구는 위임 결과·스캔 회신으로
  //   중앙에 올라간다(summarizeRegistryError 머리말). 원문은 그 노드의 콘솔(preserveCorrupt 줄)에 있다.
  const why = summarizeRegistryError(err)?.text || '사유 미상';
  return {
    ok: false, code: 'registry-unreadable',
    reason: `${what} 읽기 실패(${why}) — 자동으로 저장하지 않았습니다. 손상 보존본(.corrupt.*)을 되돌리거나 등록 화면에서 저장하면 다시 등록합니다`,
    registryUnreadable: { at: Number.isFinite(err.at) ? err.at : null, reason: why },
  };
}

/**
 * v2.744(회귀 검토 GD-R3): **사람이 다른 노드에서** 요청한 저장(중앙 화면의 '등록' → 엣지 위임 등록 잡)을 읽지 못한 등록부에서 받았을 때의 거절(순수).
 *   그 잡은 관리자 라우트(routes/admin/idracScan.js register-scanned 의 위임 분기)에서만 만들어진다 — 자동 경로가 아니다. 예전에는 워커가
 *   auto:true 로 불러 거절 문구가 '자동으로 저장하지 않았습니다 … 등록 화면에서 저장하면 다시 등록합니다' 였다. 사람이 방금 등록을 눌렀는데
 *   '자동' 이라 말하고 같은 동작을 다시 하라고 안내했다(조언이 틀리면 무음 실패보다 나쁘다 — v2.553).
 *   ⚠ 저장하지 않는 원칙은 그대로다 — 요청한 사람은 그 노드의 등록부를 보지 못했고, 손상된 빈 목록 위에 발견분만 저장하면 손상 보존본에만 남은
 *     그 노드의 기존 등록이 조용히 사라진다(autoWriteRefusal 과 같은 판단). 바뀌는 것은 사유와 조치(어느 노드에서 무엇을 할지)뿐이다.
 * @param {null|{at:number, reason:string}} err  그 노드 등록부의 `registryLoadError()` 값
 * @param {string} what  사람에게 보일 등록부 이름
 * @param {{node?:string}} [o]  등록부가 있는 노드 이름(엣지 이름). 비면 '이 노드'.
 * @returns {null|{ok:false, code:'registry-unreadable', manual:true, reason:string, registryUnreadable:{at:(number|null), reason:string}}}
 */
export function manualRemoteWriteRefusal(err, what = '등록부', { node = '' } = {}) {
  if (!err) return null;
  const why = summarizeRegistryError(err)?.text || '사유 미상';
  const n = String(node ?? '').trim().slice(0, 64);
  const where = n ? `엣지 ‘${n}’ 의 포탈` : '이 노드의 포탈';
  return {
    ok: false, code: 'registry-unreadable', manual: true,
    reason: `${where}에서 ${what} 읽기 실패(${why}) — 요청한 등록을 저장하지 않았습니다. 손상된 등록부에 저장하면 손상 보존본(.corrupt.*)에만 남은 기존 등록이 사라집니다. ${where}에서 보존본을 되돌리거나 iDRAC 등록 화면에서 등록부를 다시 저장한 뒤 다시 등록하세요`,
    registryUnreadable: { at: Number.isFinite(err.at) ? err.at : null, reason: why },
  };
}

/**
 * 랙 16회차 P16-2(재현): 등록부 · 설정을 못 읽은 503 · 거절 문구의 **조치**를 오류 종류로 가른다(순수).
 *   읽기 오류(EACCES · EIO · EISDIR — `makeLoadError` 의 `readError`)는 원본을 옮기지 않아 **보존본이 없다** — '손상 보존본을 확인하세요' 는
 *   있지도 않은 파일을 찾게 했다(스토리지 사용량 화면 — 15회차 표지로 일시 안내가 걷히며 이 문구가 주 안내가 됐다). 실제 조치는 권한 · 소유자 · 디스크다.
 *   같은 판단의 앞선 예: `storage/usageMail.js` · `util/exportPrefs.js`(113회차 R4).
 * @param {null|{readError?:boolean}} err  그 저장소의 오류 값(`registryLoadError()` 등)
 * @param {{file?:string, short?:boolean}} [o]  file = 보존본 이름 앞부분(예: 'storage-devices.json') · short = 괄호 안에 넣을 짧은 꼴
 * @returns {string}
 */
export function unreadableNote(err, { file = '', short = false } = {}) {
  if (err && typeof err === 'object' && err.readError) {
    // 다시 읽는 간격은 말하지 않는다(17회차 — 로더마다 다르다: 캐시해 두고 다시 읽지 않는 로더도 있다 · 그런 말은 115회차 R8 의 거짓 안내 꼴)
    return short ? '읽기 오류 — 원본 그대로 · 파일 권한 · 소유자 · 디스크 확인' : '읽기 오류입니다(원본은 그대로 있습니다). 파일 권한 · 소유자 · 디스크를 확인하세요';
  }
  return short ? '손상본 보존' : `손상 보존본(${String(file || '').slice(0, 80)}.corrupt.*)을 확인하세요`;
}

/**
 * v2.744(회귀 검토 GD-R1): 등록부 로드 오류를 **노드 밖으로 보내거나 화면에 실을 수 있는 요약**으로 바꾼다(순수).
 *   `registryLoadError().reason` 은 V8 JSON.parse 오류 원문이라 오류 위치 앞뒤 원문 약 10자를 싣는다 — 등록부가 자격증명 파일이라
 *   그 조각이 주소·평문 비밀번호 일부일 수 있다(재현: `"password": SuperSecret123!` → `..."assword": SuperSecre"... is not valid JSON`,
 *   짧은 파일은 내용 **전부**가 실린다). 엣지 fleet 상태 전용 보고가 그 원문을 중앙에 보내고 중앙이 fleetPartials 로 operator·viewer 에게
 *   실었다. 원문 글자를 **하나도 옮기지 않는다** — 분류 코드 + 숫자(줄·칸·위치) + 시스템 오류 코드(EACCES 같은 대문자 토큰)만 남기고
 *   문장은 고정 문구로 다시 만든다. 원문은 그 노드의 콘솔(preserveCorrupt 줄 — 서버 로그)에만 남는다.
 *   입력은 `registryLoadError()` 값이거나, 엣지가 보낸 `{code, line, column, position, sysCode, reason}` 이다. 알려진 `code` 가 오면
 *   글자(reason)는 **보지 않는다**(받은 글자를 믿지 않는다) · 코드가 없으면(원문을 보낸 엣지) 원문에서 분류만 한다.
 * @returns {null|{code:'parse-error'|'corrupt-only'|'read-error', line:(number|null), column:(number|null), position:(number|null),
 *   sysCode:(string|null), text:string, label:string}}  text = 분류 + 위치(관리자용) · label = 분류 고정 문구만(그 밖의 계정용)
 */
export const REGISTRY_ERROR_CODES = Object.freeze(['parse-error', 'corrupt-only', 'read-error']);
export const REGISTRY_ERROR_LABEL = Object.freeze({
  'parse-error': 'JSON 형식 오류',
  'corrupt-only': '등록부 파일이 없고 손상 보존본만 있음',
  'read-error': '등록부 읽기 오류',
});
const posInt = (v) => {
  if (v == null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 1e9 ? n : null;
};
export function summarizeRegistryError(err) {
  if (!err || typeof err !== 'object') return null;
  // 원문은 길이를 먼저 자른다(정규식 입력 상한 — 엣지가 보낸 글자도 지나간다).
  const raw = typeof err.reason === 'string' ? err.reason.slice(0, 400) : '';
  const given = REGISTRY_ERROR_CODES.includes(err.code) ? err.code : null;
  let code = given; let line = null; let column = null; let position = null; let sysCode = null;
  if (given) {
    line = posInt(err.line); column = posInt(err.column); position = posInt(err.position);
    sysCode = typeof err.sysCode === 'string' && /^E[A-Z]{2,15}$/.test(err.sysCode) ? err.sysCode : null;
  } else if (raw.startsWith('등록부 파일이 없고 손상 보존본')) {
    code = 'corrupt-only';
  } else {
    // v2.744(리드 후속 RY): JSON 형식 판정·숫자 추출·시스템 오류 코드는 공용 분류(atomicWrite.classifyLoadReason) 하나를 쓴다.
    const c = classifyLoadReason(raw);
    if (c.kind === 'parse') { code = 'parse-error'; line = c.line; column = c.column; position = c.position; } else { code = 'read-error'; sysCode = c.sysCode; }
  }
  const label = REGISTRY_ERROR_LABEL[code];
  const where = loadReasonWhere({ line, column, position });
  const text = `${label}${where ? `(${where})` : ''}${sysCode ? `(${sysCode})` : ''}`;
  return { code, line, column, position, sysCode, text, label };
}

/**
 * v2.744(감사 EDGE-03): 엣지 설정 pull 이 **읽지 못한 등록부**를 중앙 배포분으로 다시 쓸 때 남기는 기록(순수).
 *   스토리지·SAN 스위치·PDU·CVP 의 pull 적용은 막지 않는다 — 그 엣지가 수집하는 장비는 전부 중앙 배포분이고
 *   (devicesForThisNode 가 agent 가 자기 이름인 항목만 고른다) 중앙이 진실의 원천이라, 막으면 손상된 동안 위임 수집이 통째로 멈춘다
 *   (push 도 v2.621 부터 손상이면 보내지 않는다). 대신 '읽지 못해 배포분으로 다시 썼다' 와 '배포분이 아닌 로컬 항목은
 *   손상 보존본에만 남는다' 를 상태·콘솔이 말한다 — 조용히 표지만 지우지 않는다.
 * @param {null|{at:number, reason:string}} err  적용 **직전**의 `registryLoadError()` 값
 * @param {{what?:string, restored?:number}} [o]
 * @returns {null|{at:number, lostAt:(number|null), code:(string|null), reason:string, restored:(number|null), note:string}}  reason 은 요약(원문 없음)
 */
export function pullRecoveryNote(err, { what = '등록부', restored = null } = {}) {
  if (!err) return null;
  // v2.744(리드 후속 RY): 사유는 원문(JSON.parse 오류 조각 — 손상된 자격증명 파일 내용 일부)이 아니라 요약이다 — 이 기록은 엣지 상태·콘솔에
  //   실려 엣지 로그로 중앙에 당겨진다(summarizeRegistryError 머리말 · autoWriteRefusal 과 같은 판단). 원문은 그 노드의 보존본 파일에 있다.
  const sum = summarizeRegistryError(err);
  const why = sum?.text || '사유 미상';
  const n = Number.isFinite(restored) ? restored : null;
  return {
    at: Date.now(), lostAt: Number.isFinite(err.at) ? err.at : null, code: sum?.code || null, reason: why, restored: n,
    note: `${what} 읽기 실패(${why}) — 중앙 배포분${n == null ? '' : ` ${n}건`}으로 다시 썼습니다. 배포분이 아닌 로컬 항목은 손상 보존본(.corrupt.*)에만 남습니다`,
  };
}

/**
 * 등록부 목록의 원소 형태 필터 — 객체만 남긴다(null·문자열·배열 원소는 손편집·손상 파일에서 온다). 배열이 아니면 빈 배열.
 *   ⚠ 파일 **전체**를 손상으로 보존하지 않는다 — 원소 하나 때문에 정상 장비까지 비우면 그것이 곧 소실이다(bmstor 재현).
 * @returns {{ list: object[], dropped: number }}
 */
export function filterObjectElements(list) {
  if (!Array.isArray(list)) return { list: [], dropped: 0 };
  const out = list.filter((s) => s && typeof s === 'object' && !Array.isArray(s));
  return { list: out, dropped: list.length - out.length };
}

const agentKey = (v) => String(v ?? '').trim().toLowerCase();

/**
 * 이 노드가 수집할 장비(순수 판정). 중앙(isEdge=false)= agent 가 빈 장비 · 엣지 = agent 가 내 이름(대소문자·공백 무시)인 장비.
 *   ⚠ 엣지의 AGENT_NAME 기본값이 hostname 이라 중앙 여부는 이름이 아니라 centralUrl 로 가른다 — 호출부가 `isEdge` 로 넘긴다.
 *   이름이 빈 엣지는 아무것도 가져가지 않는다(빈 이름끼리 '같다' 로 중앙 직접 장비를 엣지가 가져가지 않게 — pdu 판정을 따랐다).
 * @param {object[]} list  등록부 원소 배열(`enabled === false` 는 제외)
 */
export function devicesForThisNode(list, { agentName = '', isEdge = false } = {}) {
  const me = agentKey(agentName);
  return (Array.isArray(list) ? list : []).filter((d) => {
    if (!d || d.enabled === false) return false;
    const a = agentKey(d.agent);
    return isEdge ? (!!a && a === me) : !a;
  });
}

/**
 * 엣지가 중앙에서 받은 목록으로 제 몫을 바꿀 때 남길 것(남의 몫 · 이 노드에서 등록한 것)과 지금까지의 제 몫 id(순수).
 *   ⚠ 받은 목록에 있는 id 는 담당 이름이 달라도 남기지 않는다 — 엣지 이름을 바꾸면 옛 이름의 항목이 남아 같은 id 가 둘이 되고, 수집은 새 항목으로 판정하고 옛 항목으로 접속해
 *   비밀번호를 고친 장비에 옛 비밀번호가 주기마다 나갔다(재현 — 스토리지 · SAN · CVP). 이름 비교는 devicesForThisNode 와 같은 agentKey.
 * @returns {{ keep: object[], mine: Set<string> }}
 */
export function splitForPull(list, pulled, agentName) {
  const me = agentKey(agentName);
  const got = new Set((Array.isArray(pulled) ? pulled : []).map((d) => String(d?.id)));
  const own = (d) => agentKey(d?.agent) === me;
  return { keep: list.filter((d) => !own(d) && !got.has(String(d?.id))), mine: new Set(list.filter(own).map((d) => String(d.id))) };
}

/** 특정 엣지 몫 장비(중앙의 config 서빙용). 이름이 비면 빈 배열 — 빈 이름이 중앙 직접 장비(agent '')와 짝지어지지 않게. */
export function devicesForAgent(list, agentName) {
  const me = agentKey(agentName);
  if (!me) return [];
  return (Array.isArray(list) ? list : []).filter((d) => d && d.enabled !== false && agentKey(d.agent) === me);
}
