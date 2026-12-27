/**
 * 게스트 조사 스케줄러 — 사용자가 지정한 주기로 게스트 OS를 조사해 기록·저장한다.
 * 조사 유형: 'login-fails'(로그인 실패), 'net-issues'(패킷드랍/에러). vCenter별·OS별 지정.
 * 작업 정의는 CONFIG_DIR/guest-scans.json(자격증명 포함, 0600).
 */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { morefOf } from '../vcenter/registry.js';   // v2.447: vcenterId 에 콜론이 있어도 안전한 moref 추출(감사 B1)
import path from 'node:path';
import { config, loadVcenterConfig } from '../config.js';
import { store } from '../store.js';
import { VimSoapClient, validateGuestCreds, guestManagerRefs, guestLogonAccepted } from '../gpu/guestops.js';
import { loadGpuGuestSettings, resolveVmCreds } from '../gpu/settings.js';
import { scanGuestLoginFails } from './guestLoginScan.js';
import { scanGuestNetCounters } from './guestNetScan.js';
import { recordLoginFails } from './loginStore.js';
import { recordNetScan } from './netIssueStore.js';
import { enqueueNotify as notify } from '../alerts.js'; // v2.742(감사 TIMING-01): 결과를 기다리지 않는 발송은 alerts.js 대기열로 — 동시 발송이 메일 인증 정지 가드를 우회하지 않게 한 번에 하나씩 보낸다.
import { atomicWriteFileSync, safeLoadText, corruptBackupPath } from '../util/atomicWrite.js';
import { makeJsonFileReader } from '../util/jsonFileRead.js';   // 103회차 F7: 읽기 오류 ≠ 손상
import { openSecretsDeep, sealSecretsDeep, decryptFailureCount, keyLostConfirmed } from '../security/secretVault.js'; // v2.538: 이 파일은 v2.537 까지 봉인 대상 미등록이었다(감사 M4 계열)
import { createAuthGuard, authStopView, authStopText, createAuthBreaker, runWithBreakerWarmup } from '../util/authGuard.js';
import { vcAuthGuard, isVcAuthError } from '../vcenter/restClient.js';
import { directCollectSkipReason } from '../vcenter/collectTarget.js';   // 12회차 R12-M2: 확인용 다시 로그인의 건너뜀 규칙(세 도구 같은 makeVcRelogin)
import { gpuAuthGuard, isGpuAuthError, guestAccountStopDev } from '../gpu/sshCollect.js';
import { gpuStoredCredsOf } from '../gpu/poller.js';   // 17회차(반증 R16-M2 ②): 확인 후보의 '지금 저장 계정'(GPU 게스트 수집과 같은 함수)
// 10회차 D2(사용자 결정 '세 도구를 한 판정 코어로'): 게스트 계정 판정은 OS 보안 점검과 같은 상태 기계 · 디스크 기록 뜻(ossec/acctGate.js createAcctRun)
import { createAcctRun, planAccounts, makeVcRelogin, ACCT_THRESHOLD, isSystemVm, guestCredsOf, shuffleTargets, vmStopOf, acctKeyOf, sameSpelling, isOwnStop, isOtherStop, isConfirmedStop, isSharedUnconfirmed, otherSpellingReason, spellingHeld, spellingUnseen, spellingPassed, heavierRec, CRED_COOLDOWN_MS, COOL_MIN } from '../ossec/acctGate.js';
// 11회차 R11-M1: 대상 준비(vCLS 제외 · Windows VM 에 Linux 공용 계정을 쓰지 않음 · 차례 섞기)도 OS 보안 점검 실행기와 같은 코어(acctGate)
import { numOrNull } from '../util/numOrNull.js';
import { fileMissing } from '../util/fileMissing.js';
import { isMockMode } from '../mock/demo/flags.js';   // v3.75.0 데모 작업(mock/demo/guestscan.js)

const FILE = path.join(config.configDir, 'guest-scans.json');

/**
 * 손상 파일 보존 — 파싱 실패를 조용히 빈 목록으로 리셋하면 다음 persist(스캔 1회만 돌아도 발생)가
 * 손상본을 덮어써 게스트 자격증명을 포함한 작업 정의가 영구 유실되고 원인 추적도 불가능해진다.
 * <file>.corrupt.<ts>로 옮겨 두고(rename이라 0600 그대로) 경고만 — 기동은 계속(빈 목록).
 */
function backupCorrupt(err) {
  try {
    const bak = corruptBackupPath(FILE);   // v3.25.1: 같은 밀리초 보존본을 덮어쓰지 않게
    fs.renameSync(FILE, bak);
    // v2.744(최종 수정분 검토 RV2744F-LOAD-01): 사유는 요약(safeLoadText) — V8 JSON.parse 오류 원문은 파일 조각(게스트 비밀번호 앞부분)을 싣는다.
    console.warn(`[gscan] ${FILE} 읽기/파싱 실패(${safeLoadText(err) || '사유 미상'}) — ${bak}로 보존하고 빈 목록으로 시작합니다.`);
  } catch { /* 보존 실패가 기동을 막지 않게 */ }
}

let cache = null;
/*
 * 103회차 F7(재현 — EISDIR): 예전 catch 하나는 **읽기 오류**도 손상으로 보고 원본(게스트 자격증명 봉인본 포함 작업 정의)을 `.corrupt.*` 로 옮긴 뒤
 *   빈 목록을 캐시했다 — 다음 저장 한 번이 그 한 건만 든 guest-scans.json 을 써서 나머지 작업 · 비밀이 보존본에만 남았다.
 *   읽기 단계는 공용 읽기(util/jsonFileRead.js — 30초 간격 재읽기): 읽기 오류는 원본을 두고 · 캐시하지 않고 · 저장 · 삭제를 409 로 거절한다
 *   (실행 기록 persist 는 쓰지 않는다). parse · 형식 · 복호 실패는 예전과 같이 backupCorrupt.
 */
const _reader = makeJsonFileReader(() => FILE, { parse: (t) => t, preserve: false, tag: 'gscan' });
let _readErr = null;   // { at, code }
/** 103회차 F7: guest-scans.json 읽기 오류(원본은 그대로)면 `{ at, code }`, 아니면 null. */
export function guestScansReadError() { load(); return _readErr ? { ..._readErr } : null; }
/*
 * 105회차 A3(103 추정 반증 · 재현): 복호 실패는 손상으로 옮기지 않는다(openSecret 이 던지지 않고 '' 로 연다) — 103 추정은 틀렸다. 실제 결함은 그 반대다:
 *   키가 **바뀐**(SECRETS_KEY 가 다른 값) 뒤에는 금고의 저장 거절(키 없음 전용)이 걸리지 않아, 이름만 고친 저장 한 번 · 정기 실행 기록(persist) 한 번이
 *   **전 작업의 게스트 비밀번호 암호문을 '' 로 덮었다**(키를 되돌려도 복구 불가). 이제 연 값 중 복호 실패가 있으면 실행 기록은 쓰지 않고(메모리만) ·
 *   저장 · 삭제는 409 로 거절한다(bmusage/onboard/keyStore 의 undecryptable 과 같은 판정). 키를 정말 잃었다고 확정한(SECRETS_KEY_LOST=true) 설치는 예전처럼 저장된다.
 */
let _undecryptable = 0;
/** 105회차 A3: 봉인을 풀지 못한 게스트 비밀 수(0 이면 정상). */
export function guestScansUndecryptable() { load(); return _undecryptable; }
function assertWritable() {
  if (_undecryptable && !keyLostConfirmed()) throw Object.assign(new Error(`봉인을 풀지 못한 게스트 비밀 ${_undecryptable}개가 있어(자격증명 비밀키 불일치 의심) 게스트 조사 작업을 저장하지 않았습니다 — 저장하면 그 암호문이 지워집니다. 원래 비밀키(SECRETS_KEY · secrets-key)로 되돌린 뒤 다시 시도하세요(키를 정말 잃었으면 SECRETS_KEY_LOST=true 로 재시작).`), { status: 409, code: 'secrets-undecryptable' });   // 105회차 A3
  if (!_readErr) return;
  throw Object.assign(new Error(`게스트 조사 작업 파일(guest-scans.json)을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류(${_readErr.code})이고 원본(자격증명 포함)은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽습니다).`), { status: 409, code: 'settings-unreadable', readError: true });
}
function load() {
  if (cache) return cache;
  const rr = _reader.read();
  if (rr.kind === 'read-error') {
    if (!_readErr) _readErr = { at: Date.now(), code: String(rr.error?.code || 'read-error').slice(0, 32) };
    return [];   // 캐시하지 않는다 — 저장 · 삭제는 assertWritable 이 거절한다
  }
  _readErr = null;
  cache = [];
  _undecryptable = 0;
  try {
    if (rr.kind === 'ok') {
      const p = JSON.parse(rr.value);
      if (!Array.isArray(p)) throw new Error('배열이 아님'); // 형식 불일치도 손상으로 취급
      const failBefore = decryptFailureCount();
      cache = openSecretsDeep(p);
      _undecryptable = Math.max(0, decryptFailureCount() - failBefore);   // 105회차 A3
    }
  } catch (e) { cache = []; _undecryptable = 0; backupCorrupt(e); }
  return cache;
}
// 원자적 쓰기(0600) — runJob이 매 실행마다 lastRun/lastErr을 저장하므로 쓰기 빈도가 높고,
// 그중 한 번이라도 부분기록으로 끊기면 load가 []가 되어 자격증명 포함 작업 정의가 사라진다.
function persist() { if (!cache || (_undecryptable && !keyLostConfirmed())) return; try { writeList(cache); } catch { /* 실행 기록(lastRun 등)만 — 다음 저장에 함께 */ } }   // 103회차 F7: 캐시가 없으면(읽기 오류) 쓰지 않는다 · 105회차 A3: 복호 실패가 있으면 쓰지 않는다(암호문 보존)
// 21회차 L-3(재현): 사람이 하는 저장 · 삭제는 쓰기 실패를 삼키지 않는다 — 예전에는 응답이 정상인데 메모리만 바뀌어(파일은 그대로)
//   메모리 작업이 게스트 로그인을 하고 재시작 뒤 사라졌다(삭제 실패면 되살아났다). 쓰기가 성공한 뒤에만 메모리를 바꾼다.
function writeList(list) { atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep(list), null, 2), { mode: 0o600 }); }

const redact = (j) => ({ id: j.id, name: j.name, type: j.type, vcenterId: j.vcenterId, os: j.os, intervalMin: j.intervalMin, days: j.days, maxVms: j.maxVms, enabled: j.enabled, lastRun: j.lastRun || null, lastFound: j.lastFound ?? null, lastErr: j.lastErr || '', lastAuth: j.lastAuth || null });
export function listGuestScans() { return load().map(redact); }

// 양의 정수 설정 — 빈 값·숫자 아님·0 이하는 def(예전 `Number(x) || def` 와 같이 0 도 '미지정'. 이 필드들은 1 이상만
// 뜻이 있고 0 을 하한 1 로 올리면 1분 주기가 된다). 값이면 [1, max] 로 자른다.
function posOr(v, max, def) {
  const n = numOrNull(v);
  if (n == null || n <= 0) return def;
  return Math.max(1, Math.min(max, Math.round(n)));
}

/**
 * v3.95(비밀번호 일괄 변경 — 공통 값 갱신): 작업에 **직접 저장한 게스트 계정**이 있는 작업의 목록(비밀번호 없음 · 계정 이름은 판정에만 쓴다 — 응답에 싣지 말 것).
 * 계정이 없는 작업은 GPU 게스트 공용 계정을 쓰므로 여기 나오지 않는다.
 * @returns {Array<{id:string, vcenterId:string, os:string, guestUser:string}>}
 */
export function guestScanCredJobs() {
  return load().filter((j) => j && j.guestUser && j.guestPass && j.vcenterId).map((j) => ({ id: j.id, vcenterId: j.vcenterId, os: j.os, guestUser: j.guestUser }));
}
/**
 * v3.95: 작업의 게스트 비밀번호**만** 바꾼다 — saveGuestScan 은 빈 칸을 기본값으로 되돌려(이름 · 종류 · vCenter) 부분 저장에 쓸 수 없다.
 * 계정 이름이 지금 저장된 것과 같을 때만(그 사이에 사람이 계정을 바꿨으면 건드리지 않는다). 쓰기가 성공한 뒤에만 메모리를 바꾼다(21회차 L-3).
 * @returns {{ok:boolean, code?:string}}
 */
export function setGuestScanPassword(id, guestUser, value) {
  load();
  assertWritable();
  if (!(typeof value === 'string' && value !== '')) return { ok: false, code: 'no-value' };
  const idx = cache.findIndex((x) => x.id === id);
  if (idx < 0) return { ok: false, code: 'not-found' };
  if (String(cache[idx].guestUser || '') !== String(guestUser || '') || !cache[idx].guestUser) return { ok: false, code: 'other-account' };
  const next = cache.map((x, i) => (i === idx ? { ...x, guestPass: value } : x));
  writeList(next);
  cache = next;
  return { ok: true };
}

export function saveGuestScan(body = {}) {
  load();
  assertWritable();   // 103회차 F7
  // v2.783: 새 id 는 시각만으로 만들지 않는다 — 같은 밀리초에 두 개를 만들면 id 가 겹쳐 새 항목이 기존 항목의 '수정' 이 되고 이전 값을 물려받았다
  //   (CI 빠른 러너에서 audit2600e LO2600-0x 가 [1440,…] 을 받은 원인). 시각 + 임의 6자리.
  const id = body.id || `gscan_${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
  // v2.600 LO2600-02: 수정 저장의 빈 숫자 칸은 **이전 값 유지**(새 항목일 때만 기본값). 예전 `Number('') || 60` 은
  // 기존 1440분 주기를 60분으로 되돌려 게스트 로그인 빈도가 24배가 됐다(adminOnly API 직접 호출 경로 — v2.596 규약).
  const prev = cache.find((x) => x.id === id) || {};
  const j = {
    id, name: String(body.name || '무제 조사').slice(0, 80),
    type: ['login-fails', 'net-issues'].includes(body.type) ? body.type : 'login-fails',
    vcenterId: String(body.vcenterId || ''), os: ['linux', 'windows', 'all'].includes(body.os) ? body.os : 'all',
    intervalMin: posOr(body.intervalMin, 10080, posOr(prev.intervalMin, 10080, 60)),
    days: posOr(body.days, 90, posOr(prev.days, 90, 7)),
    maxVms: posOr(body.maxVms, 2000, posOr(prev.maxVms, 2000, 100)),
    enabled: body.enabled !== false,
    guestUser: body.guestUser || '', guestPass: body.guestPass || '',
    lastRun: null, lastFound: null, lastErr: '',
  };
  const idx = cache.findIndex((x) => x.id === id);
  let next; let retarget = false;
  if (idx >= 0) {
    const p = cache[idx];
    j.guestUser = body.guestUser || p.guestUser;
    // 21회차 L-2(재현): 계정 이름이나 vCenter 가 바뀌면 저장된 게스트 비밀번호를 물려주지 않는다(gpu/settings.js v2.611 과 같은 규약 —
    //   빈 칸 = 기존 유지는 '같은 계정 · 같은 대상' 일 때만). 예전에는 vc-A 의 도메인 계정 비밀번호가 vc-B 의 다른 계정 이름으로 쓰였다.
    const moved = j.guestUser !== p.guestUser || j.vcenterId !== p.vcenterId;
    j.guestPass = body.guestPass || (moved ? '' : p.guestPass);
    retarget = j.vcenterId !== p.vcenterId;
    j.lastRun = p.lastRun; j.lastFound = p.lastFound; j.lastErr = p.lastErr; j.lastAuth = p.lastAuth || null;
    next = cache.map((x, i) => (i === idx ? j : x));
  } else next = [...cache, j];
  writeList(next);   // 21회차 L-3: 실패면 던진다(메모리 불변)
  cache = next;
  // 다른 vCenter 를 보게 한 작업의 계정 기록은 앞 vCenter 에서 거부된 것이다 — 한 번 푼다(계정만 바꾸면 자격 지문이 달라 저절로 풀린다). VM 단위 기록은 열쇠에 vCenter 가 들어 있어 그대로 둔다(되돌리면 다시 맞는다).
  if (retarget) guestScanAuthGuard.purgeWhere((k) => k === `gscan|${id}`);
  return redact(j);
}
/**
 * v3.75.0 데모(mock): 빈 설치본에 데모 작업을 넣는다 — **파일이 없고**(읽기 오류 · 봉인 불일치 · 이미 있는 작업 없음) mock 일 때만, `mock-gscan-` id 만.
 * 넣은 수를 돌려준다(0 = 넣지 않음). 사람이 저장한 작업이 하나라도 있으면 아무것도 하지 않는다.
 */
export function seedDemoGuestScans(jobs = []) {
  if (!isMockMode()) return 0;
  load();
  if (_readErr || _undecryptable || (cache && cache.length) || !fileMissing(FILE)) return 0;
  const list = (Array.isArray(jobs) ? jobs : []).filter((j) => j && String(j.id || '').startsWith('mock-gscan-') && !j.guestPass);
  if (!list.length) return 0;
  writeList(list);
  cache = list;
  return list.length;
}
/**
 * v3.76.0 데모 정리(mock/demo/purge.js 가 live 에서 부른다): 데모 작업(`mock-gscan-` · 비밀 없음)을 걷어 낸다. 사람이 저장한 작업은 그대로.
 * 읽기 오류 · 봉인 불일치 중에는 하지 않는다(쓰면 원본 · 암호문을 덮는다). 지운 수.
 */
export function purgeDemoGuestScans() {
  load();
  if (_readErr || _undecryptable || !cache) return 0;
  const keep = cache.filter((j) => !(String(j?.id || '').startsWith('mock-gscan-') && !j.guestPass));
  const n = cache.length - keep.length;
  if (!n) return 0;
  writeList(keep);
  cache = keep;
  return n;
}
export function removeGuestScan(id) {
  load();
  assertWritable();   // 103회차 F7
  const next = cache.filter((x) => x.id !== id);
  if (next.length === cache.length) return false;
  writeList(next);   // 21회차 L-3
  cache = next;
  return true;
}


/**
 * 게스트 조사 **작업 전용 계정**의 인증 실패 정지(v2.591 — 감사 F2). 작업 계정(`guestUser/guestPass`)은 그 작업
 * 하나가 수천 대를 도는 도메인 계정인 경우가 많아, GPU 게스트 기록(`gpu-auth-stops.json`)과 **다른 파일·다른
 * 이름공간**을 쓴다: 작업 단위 `gscan|<jobId>` · VM 단위 `gscan|<jobId>|<vmId>`. 작업 계정이 비어 GPU 게스트 공용
 * 계정(`resolveVmCreds`)으로 도는 VM 은 **GPU 폴러와 같은 기록**(`vm|<vcId>|<vmId>`)을 쓴다 — 같은 VM·같은 계정을
 * 두 도구가 따로 관리하면 한쪽이 멈춰도 다른 쪽이 계속 실패 로그온한다.
 */
export const guestScanAuthGuard = createAuthGuard({ file: 'guestscan-auth-stops.json' });
const jobDevOf = (j) => ({ id: `gscan|${j.id}`, username: j.guestUser, password: j.guestPass });
const jobCredsOf = (j) => (j?.guestUser && j?.guestPass ? { username: j.guestUser, password: j.guestPass } : null);

/* ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
 * 계정 판정은 OS 보안 점검 · OS 판별과 같은 **포탈 전체 장부**(ossec/acctGate.js — 12회차 사용자 결정 '포탈 전체 하나의 장부'): 같은 계정(계정 키)을 쓰는 작업 · 도구가
 * 근거 없음(서로 다른 VM 의 거부) · 끊김 · vCenter 멈춤을 함께 센다. 작업마다 실행 하나(createAcctRun)를 장부에 붙이고 끝나면 떼어 낸다(close).
 *   · 실행 문(동시 4)은 작업마다(12회차 R12-M3 — 11회차의 한 장부는 같은 계정 작업 전체가 동시 4 를 나눠 써 처리량이 작업 수만큼 줄었다).
 *   · 확인 호출의 세션은 장부에 붙은 실행들의 세션 · 없으면 이 작업이 다시 로그인(makeVcRelogin — R12-M2: 11회차 한 장부에는 다시 로그인이 없어 앞 작업이 통한 VM 의
 *     세션이 닫힌 뒤 확인을 하나도 보내지 못하고 계정 전체를 끊었다).
 *   · 11회차의 '만든 지 30분' 장부 수명(R12-K1 — 30분 1초 떨어진 작업마다 3번씩)과 그 죽은 조건(R12-L5)은 없앴다 — 장부는 상태로 정리한다(acctGate 머리말 '마당').
 *   · 작업 계정의 기록은 예전처럼 작업마다(`gscan|<작업>` — 화면 '작업 계정 정지'). 같은 계정(계정 키)을 같은 vCenter 에 쓰는 작업 무리를 한 기록처럼 본다
 *     (jobGuard — 쓰기 · 지우기는 무리 전부에 · 보기는 무리에서 가장 무거운 것).
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */
const liveJobs = new Map();   // 도는 작업(id → 작업) — 목록에서 지워진 채 도는 작업도 무리에 넣는다
const jobDevs = new Map();    // 작업 계정 장부의 기록 dev id → { vcId, creds }
const JOB_DEVS_MAX = 4_096;
/** 작업 계정 장부의 기록 dev — 그 vCenter · 그 계정 키의 작업 무리 하나(id 에 계정 키 해시 — 비밀번호를 그대로 싣지 않는다 · 메모리에만). */
function jobStopDev(vcId, creds) {
  const id = `gscanacct|${vcId}|${acctKeyOf(creds)}`;
  // 가장 오래 쓰지 않은 것부터 덜어낸다(통째로 비우면 쓰기 직전의 dev 를 잃어 기록이 빠질 수 있다 — 장부는 쓰기 바로 앞에 이 함수를 부른다)
  jobDevs.delete(id);
  if (jobDevs.size >= JOB_DEVS_MAX) jobDevs.delete(jobDevs.keys().next().value);
  jobDevs.set(id, { vcId, creds });
  return { id, username: creds?.username, password: creds?.password };
}
/** 그 vCenter · 그 계정(계정 키)의 작업 무리 — 작업 계정이 있는 작업(목록 + 도는 작업). */
function jobGroupOf(vcId, creds) {
  const k = acctKeyOf(creds);
  const out = new Map();
  const listed = load() || [];
  // 도는 사이에 다른 vCenter 를 보게 고친 작업은 무리에서 뺀다 — `gscan|<작업>` 기록은 이제 새 vCenter 의 것이다(앞 vCenter 의 늦은 거부가 새 것을 멈추고, 늦은 성공이 새 정지를 풀었다).
  const retargeted = (x) => listed.some((c) => c.id === x.id && c.vcenterId !== x.vcenterId);
  for (const x of [...listed, ...[...liveJobs.values()].filter((v) => !retargeted(v))]) {
    const cr = jobCredsOf(x);
    if (cr && x.vcenterId === vcId && acctKeyOf(cr) === k && !out.has(x.id)) out.set(x.id, x);
  }
  return [...out.values()];
}
/** 그 dev 의 작업 무리 — 작업 계정이 있고 · 그 vCenter 이고 · 계정 키가 같은 작업(목록 + 도는 작업). */
function jobsOfDev(id) {
  const d = jobDevs.get(id);
  return d ? jobGroupOf(d.vcId, d.creds) : [];
}
/**
 * 13회차(조정 ① — 11R 결정 ② · L2 가 부하 아래 흔들림 · 제품 결함): 작업 계정의 **VM 단위** 기록(`gscan|<작업>|<VM>`)도 무리로 본다.
 *   예전에는 작업마다 따로 봐, 같은 작업 계정을 같은 vCenter 에 쓰는 두 작업이 같이 돌면 한 작업이 거부된 VM 을 다른 작업이 다시 두드렸다 — 같은 VM 의 되풀이는
 *   vCenter 멈춤 셈(서로 다른 VM)에 한 번만 들어 '어디서도 안 통함 · vCenter 하나 3' 이 4 ~ 6 이 됐다(차례에 따라 — 부하 아래에서만 보이던 까닭).
 *   보기는 무리의 그 VM 기록 가운데 가장 무거운 것(이 작업 자리는 authStopFor — 못 읽는 동안의 탐침 규칙 그대로) · 쓰기는 이 작업 자리 · 지우기(통함 — 성공 신호)는 무리 전부
 *   (다른 작업의 낡은 기록이 통하는 VM 을 무리 전체에서 계속 건너뛰게 하지 않는다).
 */
/** 다른 표기가 통해 한 번 다시 연 VM 단위 정지(`gscan|<작업>|<VM>`) — 이 프로세스의 기억 · 상한. */
const reopenedVms = new Set();
const REOPENED_MAX = 20_000;
function jobVmGuardOf(j) {
  const own = `gscan|${j.id}|`;
  // 16회차(반증 R14-L6 — 재현 'DOM\job9' · 'job9@dom.local' 두 작업: 한 작업이 거부된 VM 을 다른 작업이 다시 두드림): 무리는 계정 키(표기 무관 — acctKeyOf)로 묶는데
  //   다른 작업 자리의 기록은 **그 작업의 원래 표기**로 써져 있다(지문 = 그 표기 + 암호). 예전에는 이 작업의 표기로 봐 표기가 다르면 보이지 않았다 —
  //   이제 다른 작업 자리는 그 작업의 계정(jobCredsOf)으로 본다(작업 계정 장부의 jobGuard 와 같은 규칙 — 표기 정규화는 acctKeyOf 하나).
  const others = (dev) => {
    const vmPart = String(dev?.id || '').startsWith(own) ? String(dev.id).slice(own.length) : null;
    if (vmPart == null) return [];
    // main v3.130.1: 작업(job)도 싣는다 — 지우기가 그 작업의 표기로 통한 자격을 넘긴다(아래 clearAuthStop) · dev 는 보기에 쓰는 그 작업 자리(16회차 R14-L6 — 그 작업의 표기)
    return jobGroupOf(j.vcenterId, dev).filter((x) => x.id !== j.id).map((x) => { const id = `gscan|${x.id}|${vmPart}`; return { job: x, id, dev: { ...dev, ...jobCredsOf(x), id } }; });
  };
  // 못 읽는 동안의 '모름'(unread)은 뺀다 — 같은 계정이라 이 작업 자리의 판정(authStopFor — 탐침 규칙)이 정하고, 넣으면 이 작업이 확인할 차례여도 '다른 대상이 확인 중' 으로 읽혀 두 작업이 서로를 기다렸다(재현 — 조사 0대가 이어졌다).
  //   보기는 그 작업의 표기로(16회차 R14-L6 — 그 자리의 기록 · 거부된 지문은 그 표기로 적혀 있다 · 이 작업의 표기로 보면 표기가 다를 때 보이지 않았다).
  //   병합(main v3.131.3 표기 — '거부 기록은 거부한 표기의 것'): **다른 표기**의 VM 기록은 이 작업의 표기가 이 vCenter 에서 통했으면(spellingPassed — 이 표기로는 계정이 맞다) 보지 않는다
  //   (그 거부는 그 표기 · 그 VM 의 일일 수 있다 — 맞는 표기가 다른 표기의 거부로 그 VM 을 멈추지 않게). 통한 근거가 없으면 R14-L6 그대로 보되 **식힘(CRED_COOLDOWN_MS) 동안만** —
  //   그 뒤에는 이 표기로 한 번 볼 수 있다(장부의 '30분 뒤 한 번 다시' 와 같은 셈 · 거부면 이 표기의 기록이 남는다). 끝없이 보면 틀린 표기가 먼저 돈 뒤 맞는 표기가 그 VM 들을
  //   영영 보지 못했다(재현 — acctSpelling '재시작이 잦아도' 맞는 표기 0 · 0 · 0 …). 같은 표기의 작업은 예전 그대로. 보고서 '결정 필요'(R14-L6 와 표기 장부의 뜻이 겹치는 자리).
  const ownSpell = jobCredsOf(j);
  const other = (o) => { const c = jobCredsOf(o.job); return !!c && !!ownSpell && !sameSpelling(c, ownSpell); };
  const fresh = (r, o) => !other(o) || (!spellingPassed(ownSpell, j.vcenterId) && (!Number.isFinite(r.at) || acctClock() - r.at < CRED_COOLDOWN_MS));
  const seen = (dev) => others(dev).map((o) => [o, guestScanAuthGuard.peekAuthStop(o.dev)]).filter(([o, r]) => r && !r.unread && fresh(r, o)).map(([, r]) => r);
  return {
    unreadable: () => guestScanAuthGuard.unreadable(),
    peekAuthStop: (dev) => heaviestRec([guestScanAuthGuard.peekAuthStop(dev), ...seen(dev)]),
    authStopFor: (dev) => heaviestRec([guestScanAuthGuard.authStopFor(dev), ...seen(dev)]),
    markAuthStopped: (id, dev, reason) => guestScanAuthGuard.markAuthStopped(id, dev, reason),
    clearAuthStop: (id, o) => {
      let any = guestScanAuthGuard.clearAuthStop(id, o);
      // 다른 작업의 기록은 그 작업의 표기(`도메인\계정` · `계정@도메인`)로 적혀 있다 — 통한 자격도 그 표기로 넘긴다(이 작업의 표기로 넘기면 그 지문이 닫힌 채 남았다 — 재현)
      // 다른 표기의 VM 정지는 그 표기의 거부다 — 이 작업이 통했다고 그냥 풀지 않는다(재현 — VM 2대 작업이 11분마다 거부 2 · 끝없이). 푸는 때는 둘 · 실제 거부 기록이 있고 그 표기의 거부가 이어지지 않을 때만:
      //   ① 그 표기도 이 vCenter 에서 통한 적이 있다 — 틀린 표기가 아니라 잠깐의 일(잠금 등)일 수 있다. VM 마다 한 번(그 표기가 그 VM 에서 다시 통하면 다시 한 번 · 재현 — 두면 두 표기가 다 맞는데 그 VM 을 수동까지 건너뛴다)
      //   ② 못 읽는 동안 — 계정 단위 기록을 보지 않아 이 기록 하나가 그 표기를 통째로 막고 있다(모르는 VM 까지 미리 풀면 그 VM 수만큼 다시 두드렸다 — 재현)
      const reopen = (x) => {
        const c = jobCredsOf(x.job); const r = guestScanAuthGuard.peekAuthStop({ ...c, id: x.id });
        if (!r || r.unread || spellingHeld(c, acctClock())) return false;
        if (guestScanAuthGuard.unreadable()) return true;
        if (reopenedVms.has(x.id) || !spellingPassed(c, j.vcenterId)) return false;
        if (reopenedVms.size >= REOPENED_MAX) reopenedVms.delete(reopenedVms.values().next().value);
        reopenedVms.add(x.id);
        return true;
      };
      reopenedVms.delete(id);   // 이 작업의 표기가 이 VM 에서 통했다 — 다음에 또 잠깐 거부되면 한 번 더
      for (const x of others({ id, username: j.guestUser, password: j.guestPass })) {
        const c = jobCredsOf(x.job);
        if (!sameSpelling(c, jobCredsOf(j)) && !reopen(x)) continue;
        any = guestScanAuthGuard.clearAuthStop(x.id, { ...o, ...(o?.dev ? { dev: { ...o.dev, ...c, id: x.id } } : {}) }) || any;
      }
      return any;
    },
  };
}
/** 무리의 기록 가운데 가장 무거운 것 — 확인된 끊김 > 다시 시도를 쓴 soft > soft > 못 읽음(같은 무게면 늦은 것 · acctGate heavierRec 하나). 잠금 쪽으로 보수적. */
function heaviestRec(recs) { return recs.reduce((a, r) => heavierRec(a, r), null); }
/**
 * 작업 계정 장부의 가드 — 무리의 작업마다 기록(`gscan|<작업>` · 그 작업의 원래 표기)에 쓰고 지우고, 보기는 가장 무거운 것.
 * 표기(2026-12-24): 무리는 이름과 암호로 묶이지만 거부 기록은 **거부한 표기의 것**이다(예전에는 무리 전부에 쓰고 지웠다 — 틀린 표기의 거부가 맞는 표기의 작업까지 멈추고,
 *   맞는 표기의 통함이 틀린 표기의 정지를 풀어 거부가 되풀이됐다).
 *   쓰기 — 같은 표기의 작업에 그대로 · 다른 표기의 작업에는 계정 장부의 결정일 때만 표지 없는 무른 기록(30분 쉬고 한 번 다시 — 이미 기록이 있으면 건드리지 않는다).
 *   보기 — 같은 표기의 작업만. 지우기(통함) — 같은 표기의 작업 · 다른 표기의 작업은 그 표기만 거부가 이어지는 것(isOwnStop — 기록 · spellingHeld — 이 프로세스의 장부)이 아닐 때만 ·
 *   재시작 뒤 장부가 아직 그 표기를 보지 못했으면 다른 표기 때문에 쉬던 것(isOtherStop)만 지운다.
 *   계정 전체의 끊김(isConfirmedStop)은 어느 표기든 통하면 지운다 — 그 판정이 끝난 것이다(그 표기가 정말 틀렸으면 다시 본 한 번의 거부로 제 기록이 남는다).
 *   계정 장부가 확인하지 못하고 멈춘 것(isSharedUnconfirmed)도 이 프로세스가 그 표기를 봤으면 같다(재현 — 두면 두 표기가 다 맞는데 잠깐 거부된 뒤 한쪽이 수동까지 0대).
 */
const keepOther = (creds, rec) => {
  if (isConfirmedStop(rec)) return false;
  if (isOwnStop(rec)) return true;
  if (spellingUnseen(creds)) return !!rec && !rec.unread && !isOtherStop(rec);   // 재시작 뒤 — 풀면 재시작이 잦은 동안 틀린 표기가 그때마다 다시 두드렸다(재현 — 30분마다 재시작 · 12시간에 거부 48)
  return !isSharedUnconfirmed(rec) && spellingHeld(creds);
};
const jobGuard = {
  unreadable: () => guestScanAuthGuard.unreadable(),
  peekAuthStop: (dev) => heaviestRec(jobsOfDev(dev?.id).filter((x) => sameSpelling(jobCredsOf(x), dev)).map((x) => guestScanAuthGuard.peekAuthStop(jobDevOf(x)))),
  authStopFor: (dev) => jobGuard.peekAuthStop(dev),
  markAuthStopped(id, dev, reason) {
    const other = otherSpellingReason(reason);
    let last = null;
    for (const x of jobsOfDev(id)) {
      if (sameSpelling(jobCredsOf(x), dev)) last = guestScanAuthGuard.markAuthStopped(`gscan|${x.id}`, jobDevOf(x), reason);
      else if (other && !guestScanAuthGuard.peekAuthStop(jobDevOf(x))) guestScanAuthGuard.markAuthStopped(`gscan|${x.id}`, jobDevOf(x), other);
    }
    return last;
  },
  // 장부(acctGate)의 지우기는 통함(succeed — 성공 신호)뿐이다. by — 통한 계정(표기): 같은 표기의 작업만 · 다른 표기의 작업은 clearOthers
  clearAuthStop: (id, { by = null, ...o } = {}) => {
    let any = false;
    for (const x of jobsOfDev(id)) if (!by || sameSpelling(jobCredsOf(x), by)) any = guestScanAuthGuard.clearAuthStop(`gscan|${x.id}`, o) || any;
    return any;
  },
  /** 계정이 깨끗하게 통했다(by — 통한 표기) — 다른 표기의 작업에서 그 표기만의 거부가 아닌 기록을 지운다(통한 표기의 작업에 기록이 없어도 부른다). */
  clearOthers(id, by) {
    for (const x of jobsOfDev(id)) {
      if (sameSpelling(jobCredsOf(x), by)) continue;
      const rec = guestScanAuthGuard.peekAuthStop(jobDevOf(x));
      if (rec && !keepOther(jobCredsOf(x), rec)) guestScanAuthGuard.clearAuthStop(`gscan|${x.id}`, { verified: false, dev: jobDevOf(x) });   // 그 표기로 로그인이 통한 것은 아니다 — 못 읽는 동안 그 표기의 지문은 열지 않는다
    }
  },
};

/** 화면에 싣는 작업 단위 정지 — other: 이 작업의 이름은 거부된 적 없고 같은 계정을 다른 이름으로 쓴 거부 때문에 쉰다(화면이 ‘계정을 고치라’ 고 하지 않게). */
const jobStopView = (rec) => { const v = authStopView(rec); return v && isOtherStop(rec) ? { ...v, other: true, coolMin: COOL_MIN } : v; };
async function runJob(j, { manual = false } = {}) {
  // v3.75.0 데모(mock): 데모 작업은 게스트에 접속하지 않는다 — 화면 분석과 같은 합성 자료로 발견 수만 채운다(mock/demo/guestscan.js · 저장소에 쓰지 않음).
  if (isMockMode() && String(j.id).startsWith('mock-gscan-')) {
    const [{ demoGuestScanFound }, users] = await Promise.all([import('../mock/demo/guestscan.js'), import('../mock/demo/users.js')]);
    let found = null; try { found = demoGuestScanFound(j, store.get(), Date.now(), users); } catch { found = null; }
    const fields = { lastRun: Date.now(), lastFound: found, lastErr: '', lastAuth: null };
    Object.assign(j, fields);
    const cur = (load() || []).find((x) => x.id === j.id);
    if (cur && cur !== j) Object.assign(cur, fields);
    if (cur) persist();
    console.log(`[gscan] ${j.name} 데모 실행 — 게스트 접속 없음 · ${found ?? '—'}건(합성 자료)`);
    return;
  }
  const vc = (loadVcenterConfig().vcenters || []).find((v) => v.id === j.vcenterId);
  if (!vc) { const cur = (load() || []).find((x) => x.id === j.id) || j; cur.lastRun = j.lastRun = Date.now(); cur.lastErr = j.lastErr = 'vCenter 설정 없음(live 필요)'; persist(); return; }
  const jobCreds = !!(j.guestUser && j.guestPass);
  liveJobs.set(j.id, j);
  try { await runJobIn(j, { manual, jobCreds, vc }); } finally { liveJobs.delete(j.id); }
}

async function runJobIn(j, { manual, jobCreds, vc }) {
  // 11회차 L8: vmUnread — 정지 기록 파일을 못 읽어 이번 실행에서 조사하지 않은 VM(인증 실패가 아니다 · 화면 authSkipText)
  const lastAuth = { at: Date.now(), manual, vcStopped: null, jobStopped: null, vmStopped: 0, vmSkipped: 0, vmUnread: 0, breaker: null };
  const finish = (found, errs) => {
    const any = lastAuth.vcStopped || lastAuth.jobStopped || lastAuth.vmStopped || lastAuth.vmSkipped || lastAuth.vmUnread || lastAuth.breaker;
    // v2.595(감사 FS-3): 실행 중 편집으로 캐시 항목이 새 객체가 됐으면 **현재 항목**에 쓴다(옛 객체에 쓰면 lastRun 이 사라져 곧바로 재실행).
    const fields = { lastRun: Date.now(), lastFound: found, lastErr: errs.slice(0, 5).join(' · '), lastAuth: any ? lastAuth : null };
    Object.assign(j, fields);
    const cur = (load() || []).find((x) => x.id === j.id);
    if (cur && cur !== j) Object.assign(cur, fields);
    if (cur) persist();
  };
  /*
   * 10회차 D2 · 12회차: 계정 판정 — OS 보안 점검 · OS 판별과 같은 포탈 전체 장부(acctGate createAcctRun — 이 작업의 실행 하나). 작업 계정이면 기록은 이 작업의 이름공간
   * (guestScanAuthGuard · 계정 단위 `gscan|<작업>` — 같은 계정 · vCenter 의 작업 무리), 공용 계정이면 GPU 게스트 기록(gpuAuthGuard · `acct|<vCenter>|<계정>` — 세 도구 같은 뜻).
   */
  const jc = jobCredsOf(j);
  // 11회차 K5 · 12회차 R12-L1 · C9: cool · coolUntil — 건너뜀 가운데 이 실행의 거부가 근거에 들지 않은 것(앞선 식힘 · 같은 계정을 쓰는 다른 실행이 낸 끊김 · 멈춤)과 풀리는 시각 ·
  //   coolMin — 식힘 길이(분 · 화면 글이 '30분' 을 박지 않게). tripped 는 이 실행의 거부가 근거에 든 결정만(own).
  const breakerView = { threshold: ACCT_THRESHOLD, tripped: [], skipped: 0, cool: 0, coolUntil: null, coolMin: COOL_MIN };
  const me = { session: null, managers: null };
  const plannedMap = new Map();
  let regIds = [j.vcenterId];
  try { regIds = [...new Set([...regIds, ...(loadVcenterConfig().vcenters || []).map((x) => x?.id).filter((x) => typeof x === 'string')])]; } catch { /* 이 작업의 vCenter 만 */ }
  const acct = createAcctRun({
    now: () => acctClock(),
    concurrency: 4,
    guard: jobCreds ? jobGuard : gpuAuthGuard,
    stopDev: jobCreds ? jobStopDev : guestAccountStopDev,
    planned: plannedMap, regIds, manual,
    validate: (sc, moref, creds, o) => validateGuestCreds(sc, moref, creds, o),
    sessionOf: (id) => (id === j.vcenterId ? me.session : null),
    managersOf: (id) => (id === j.vcenterId ? me.managers : null),
    relogin: makeVcRelogin({ loadVcenterConfig, newClient: (x) => new VimSoapClient(x), vcAuthGuard, isVcAuthError, skipReason: directCollectSkipReason, managersOf: (id) => (id === j.vcenterId ? me.managers : null) }),
    // 17회차(R16-M2 ②): 확인 고리가 저장 계정 출처의 후보를 고를 때 그 VM 의 지금 저장 계정 키가 장부 키와 다르면 건너뛴다(작업 계정의 후보는 저장 계정이 아니라 보지 않는다 — acctGate)
    credsOf: gpuStoredCredsOf,
    hooks: {
      onCut: (kind, vcId, k, o = {}) => { if (o.own !== false) breakerView.tripped.push({ kind, at: Date.now() }); console.warn(`[gscan] ${j.name}: 같은 게스트 계정 거부가 이어져 그 계정을 끊었습니다(${kind}${o.own === false ? ' — 같은 계정을 쓰는 다른 실행의 거부' : ''} · 포탈 전체 장부)`); },
      onVcStop: (vcId, k, o = {}) => { if (o.own !== false) breakerView.tripped.push({ kind: 'vc-only', at: Date.now() }); console.warn(`[gscan] ${j.name}: 통한 VM 없이 게스트 계정 거부(서로 다른 VM) ${ACCT_THRESHOLD}회 — 이 vCenter 의 그 계정 주기 실행을 멈춥니다(식힘 뒤 한 번 다시)`); },
    },
  });
  try { await scanJob(); } finally { acct.close(); }
  async function scanJob() {
    // v2.591(감사 F1): 인벤토리 수집과 같은 vCenter 계정 — 멈춰 있으면 **주기 실행**은 로그인하지 않는다(읽기 전용 조회 —
    //   해제는 주 폴러·연결 테스트만). 수동 '지금 실행' 은 막지 않는다.
    if (!manual) {
      const st = vcAuthGuard.peekAuthStop(vc);
      if (st) { lastAuth.vcStopped = authStopView(st); finish(null, [authStopText(st, `vCenter 인증 실패로 주기 실행 정지(${st.attempts}회) — 비밀번호를 고치거나 설정 › vCenter 연결 테스트가 성공하면 재개`)]); return; }
      // 작업 계정이 인증 실패로 멈춰 있으면 주기 실행은 시작하지 않는다(확인된 끊김 · 다시 시도를 쓴 soft 기록 · 30분 안의 soft 기록). 계정을 고치면 지문이 달라
      // 기록에 걸리지 않아 이번 주기부터 다시 돈다(자동 재개 — 11회차 R11-L1: 기록은 보기만 · 지우지 않는다). soft 기록이 30분 지났으면 한 번 다시(acctGate periodicVerdict).
      if (jobCreds) {
        const v = acct.periodic(j.vcenterId, jc);
        if (v.skip) {
          const js = jobGuard.peekAuthStop(jobStopDev(j.vcenterId, jc));   // 같은 계정 · vCenter 의 작업 무리 기록(R-L3)
          lastAuth.jobStopped = jobStopView(js);
          // 이 이름은 거부된 적이 없고 같은 계정을 다른 이름으로 쓴 거부 때문에 쉬는 중이면 그대로 말한다(고칠 계정이 이 작업의 것이 아니다)
          finish(null, [authStopText(js, (x) => (isOtherStop(x) ? `같은 계정을 다른 이름으로 쓴 작업이 거부되어 이 작업의 주기 실행도 쉽니다 — 멈춘 지 ${COOL_MIN}분 뒤 한 번 다시 확인`
            : `작업 계정 ${j.guestUser} 인증 실패로 주기 실행 정지(${x?.attempts ?? 0}회) — 계정을 고치면 자동 재개`))]); return;
        }
      }
    }
    const snap = store.get();
    const hostByName = new Map(); for (const h of snap.hosts || []) if (h.vcenterId === j.vcenterId) hostByName.set(h.name, h);
    const gset = loadGpuGuestSettings();
    let vms = (snap.vms || []).filter((v) => v.vcenterId === j.vcenterId && !v.template && v.powerState === 'POWERED_ON' && v.toolsStatus === 'RUNNING');
    if (j.os === 'linux') vms = vms.filter((v) => !/windows/i.test(v.guestOS || ''));
    else if (j.os === 'windows') vms = vms.filter((v) => /windows/i.test(v.guestOS || ''));
    // 11회차 R11-M1: vSphere 시스템 VM(vCLS)은 조사하지 않는다(acctGate isSystemVm — 세 도구 공용 · 수는 로그에)
    const systemN = vms.filter((v) => isSystemVm(v)).length;
    if (systemN) vms = vms.filter((v) => !isSystemVm(v));
    // VM 마다 쓸 계정·정지 기록 — 작업 계정이면 이 작업의 이름공간, 아니면 GPU 게스트 공용 기록.
    // 11회차 R11-M1: 공용 계정은 세 도구 공용 규칙(acctGate guestCredsOf) — Windows VM 에 Linux 공용 계정을 쓰지 않는다(없으면 '계정없음'). 작업 계정은 사람이 그 작업에 고른 것 그대로.
    const jobVmGuard = jobCreds ? jobVmGuardOf(j) : null;   // 작업 계정의 VM 단위 기록 — 무리로 본다(조정 ①)
    const credOf = (v) => {
      const isWindows = /windows/i.test(v.guestOS || '');
      if (jobCreds) return { isWindows, creds: { username: j.guestUser, password: j.guestPass }, guard: jobVmGuard, id: `gscan|${j.id}|${v.id}` };
      const creds = guestCredsOf(resolveVmCreds(gset, j.vcenterId, v.id, isWindows), isWindows);
      return { isWindows, creds, guard: gpuAuthGuard, id: `vm|${j.vcenterId}|${v.id}` };
    };
    // 주기 실행: 게스트 계정이 멈춘 VM 은 고르지 않는다(maxVms 슬롯을 정지 VM 이 차지하지 않게). 개수는 밝힌다.
    if (!manual) {
      vms = vms.filter((v) => {
        const k = credOf(v);
        // 11회차 R11-L8: 보기만(탐침을 주지 않음) — 실제 정지만 뺀다. 못 읽음 정지는 남겨 일꾼이 authStopFor 로(지문마다 한 대상이 탐침 — 세 도구 공용 vmStopOf)
        if (k.creds?.username) { const vs = vmStopOf(k.guard, { id: k.id, username: k.creds.username, password: k.creds.password }, { grant: false }); if (vs && !vs.unread) { lastAuth.vmSkipped += 1; return false; } }
        // 공용 계정(GPU 게스트 설정)의 계정 단위 기록 — 세 도구 공용 판정(확인된 끊김은 건너뜀 · soft 는 30분 뒤 한 번 다시). 작업 계정은 위의 작업 단위 판단이 담당한다.
        if (!jobCreds && k.creds?.username && acct.periodic(j.vcenterId, k.creds).skip) { lastAuth.vmSkipped += 1; return false; }
        return true;
      });
    }
    // 11회차 R11-M1: 고른 대상(maxVms 까지 — 어느 VM 을 고르는지는 예전 그대로)의 차례를 실행마다 섞는다(세 도구 공용 — acctGate shuffleTargets)
    vms = shuffleTargets(vms.slice(0, j.maxVms), targetRandom);
    // 이 실행이 그 계정으로 돌 vCenter(D5 — 계정 전체 끊김의 기록 자리 · 장부는 붙은 실행마다의 계획을 모은다)
    for (const [k, m] of planAccounts(vms.map((v) => ({ vcenterId: j.vcenterId, v })), (t) => credOf(t.v).creds)) plannedMap.set(k, m);

    // v2.591(감사 F2): 첫 로그인 성공 전까지는 하나씩 돈다(워밍업만 — 계정 판정은 acct). 수동 실행에도 적용한다(한 번 누르면 수천 대일 수 있다 — 도메인 계정은
    //   첫 실행에 잠금 임계를 넘는다). 멈춘 지 30분 안의 수동도 식힌다(OS 보안 점검과 같은 규칙 · 점검 R14).
    const breaker = createAuthBreaker({ threshold: ACCT_THRESHOLD });
    const c = new VimSoapClient(vc);
    let found = 0; const errs = [];
    try {
      try { await c.login(); }
      catch (e) {
        if (isVcAuthError(e)) lastAuth.vcStopped = authStopView(vcAuthGuard.markAuthStopped(vc.id, vc, e.message));
        throw e;
      }
      me.session = c;
      me.managers = await guestManagerRefs(c);
      await runWithBreakerWarmup(vms, 4, breaker, async (v) => {
        const { isWindows, creds, guard: vmGuard, id } = credOf(v);
        if (!creds || !creds.username) { errs.push(`${v.name}:계정없음`); return; }
        // 다시 시도하는 vCenter 면 첫 통함까지 한 번에 하나(probation — 위에서 이미 판단 · 같은 값) · 수동도 멈춰 있던(soft · 30분 지남) vCenter 는 하나씩(사용자 결정 2026-12-12)
        if (!manual) acct.periodic(j.vcenterId, creds); else acct.manualProbation(j.vcenterId, creds);
        const g = acct.gateOf(creds);
        const release = await acct.acquire(g, j.vcenterId);
        try {
          const bw = acct.blockedWhy(g, j.vcenterId, creds);
          if (bw) {   // 끊김 · 멈춤 · 식힘 — 시작하지 않는다(K5 · R12-L1: 이 실행의 거부가 근거에 들지 않은 것은 식힘으로 세고 언제까지)
            if (bw.why === 'acct-stopped') { lastAuth.vmSkipped += 1; return; }   // 굳은 끊김이 이어짐 — 계정 정지와 같은 갈래
            breakerView.skipped += 1;
            if (bw.why === 'acct-cool' || bw.why === 'vc-cool' || !bw.own) {
              const until = bw.why === 'acct-cool' || bw.why === 'vc-cool' ? Number(bw.until) || 0 : (Number(bw.at) || 0) + CRED_COOLDOWN_MS;
              breakerView.cool += 1; breakerView.coolUntil = Math.max(breakerView.coolUntil || 0, until) || null;
            }
            return;
          }
          const dev = { id, username: creds.username, password: creds.password };
          // 11회차 R11-L8: 주기 — VM 단위를 게스트 작업 바로 앞에서 다시(authStopFor — 못 읽는 동안 지문마다 한 대상이 탐침). 못 읽음 정지는 조사하지 않고 따로 센다.
          if (!manual) { const vs = vmStopOf(vmGuard, dev); if (vs) { if (vs.unread) lastAuth.vmUnread += 1; else lastAuth.vmSkipped += 1; return; } }
          const moref = morefOf(v.id, v.vcenterId || j.vcenterId);
          const os = isWindows ? 'windows' : 'linux';
          const h = hostByName.get(v.host); const dlHosts = h ? [h.mgmtIp, h.name].filter(Boolean) : [];
          const gen0 = acct.begin(g, j.vcenterId, creds);
          try {
            if (j.type === 'login-fails') {
              const fails = await scanGuestLoginFails(c, moref, creds, { isWindows, days: j.days, dlHosts });
              found += recordLoginFails(fails.map((f) => ({ ...f, source: v.name, kind: 'guest', vm: v.name, vcenterId: j.vcenterId, os })));
            } else {
              const ifaces = await scanGuestNetCounters(c, moref, creds, { isWindows, dlHosts });
              const issues = recordNetScan({ vcenterId: j.vcenterId, vm: v.name, os }, ifaces, { threshold: 1 });
              if (issues.length) { found += issues.length; notify({ key: `netissue:${j.vcenterId}:${v.name}`, severity: 'warning', title: `게스트 네트워크 이슈: ${v.name}`, detail: issues.map((i) => `${i.iface} 드롭 ${i.newDrop}/에러 ${i.newErr}`).join(', ') }).catch(() => {}); }
            }
            breaker.ok(dev);
            vmGuard.clearAuthStop(id, { dev });   // 통한 자격 — 못 읽는 동안 그 비밀번호만 연다(OS 판별 · GPU 수집과 같다)
            // 계정 단위(공용 계정 `acct|…` · 작업 계정 `gscan|<작업>`)의 '통함' 은 세대 규칙대로(acctGate — 거부가 끼지 않은 성공만 계정 기록을 지운다)
            acct.succeed(g, j.vcenterId, gen0, creds, { vcId: j.vcenterId, moref, creds, vmId: v.id });
          } catch (e) {
            if (isGpuAuthError(e)) {
              const rec = vmGuard.markAuthStopped(id, dev, e.message);
              lastAuth.vmStopped += 1;
              errs.push(`${v.name}:게스트 인증 실패(${rec.attempts}회)`);
              await acct.reject(g, j.vcenterId, e.message, v.id);   // 서로 다른 VM 셈(12회차 R12-M1)
            } else {
              // 11회차 K1: 게스트가 계정을 받아들인 뒤의 실패(올리기 전송 등 — guestLogonAccepted)는 계정이 통한 것이다(세 도구 같은 규칙)
              if (guestLogonAccepted(e)) { breaker.ok(dev); vmGuard.clearAuthStop(id, { dev }); acct.succeed(g, j.vcenterId, gen0, creds, { vcId: j.vcenterId, moref, creds, vmId: v.id }); }
              else breaker.neutral();   // 인증과 무관한 실패 — 계정이 맞는지 모른다(도구 미동작·시한 초과도 여기로 온다). 성공으로 세지 않는다
              errs.push(`${v.name}:${String(e.message).slice(0, 50)}`);
            }
          } finally {
            try { await acct.end(g, j.vcenterId); } catch (e2) { console.warn('[gscan] 계정 상태 끝 처리 실패:', e2?.message || e2); }
          }
        } finally { release(); }
      });
    } catch (e) { errs.push(`로그인:${e.message}`); }
    finally { me.session = null; await c.logout().catch(() => {}); }
    if (breakerView.tripped.length || breakerView.skipped) lastAuth.breaker = breakerView;
    // 작업 계정의 작업 단위 기록이 있으면(이 실행에서 멈춤 · 끊김) 상태에 싣는다 — 다음 주기의 건너뜀을 화면이 말한다(같은 계정 · vCenter 무리의 기록 — R-L3)
    if (jobCreds) { const js = jobGuard.peekAuthStop(jobStopDev(j.vcenterId, jc)); if (js) lastAuth.jobStopped = jobStopView(js); }
    finish(found, errs);
    console.log(`[gscan] ${j.name}(${j.type}/${j.os}) ${vms.length}대 조사 → ${found}건${breakerView.skipped ? ` · 인증 차단기로 건너뜀 ${breakerView.skipped}대` : ''}${lastAuth.vmSkipped ? ` · 정지 VM 제외 ${lastAuth.vmSkipped}대` : ''}${lastAuth.vmUnread ? ` · 정지 기록 파일을 못 읽어 건너뜀 ${lastAuth.vmUnread}대` : ''}${systemN ? ` · vCLS 시스템 VM 제외 ${systemN}대` : ''}`);
  }
}

/** 10회차: 계정 판정의 시계(식힘 30분 · 다시 시도 시각) — 시험이 '30분 뒤' 를 만든다. */
let acctClock = () => Date.now();
/** 시험 전용. */
export function _setAcctClockForTest(fn = null) { acctClock = typeof fn === 'function' ? fn : () => Date.now(); }
/** 11회차 R11-M1: vCenter 안 대상 차례를 섞는 난수(acctGate shuffleTargets) — 시험이 차례를 고정한다. */
let targetRandom = Math.random;
/** 시험 전용. */
export function _setTargetRandomForTest(fn = null) { targetRandom = typeof fn === 'function' ? fn : Math.random; }
let timer = null;
const runningJobs = new Set(); // 작업 id별 재진입 방지(긴 조사가 다음 tick과 겹치지 않게)
/**
 * 스케줄러 한 틱(v2.591 — 테스트가 **실제 타이머 경로**를 부를 수 있게 떼어 냈다). 도래한 작업을 'schedule' 로 돌린다.
 * @returns {Promise[]} 시작한 실행들
 */
export function guestScanTick(now = Date.now()) {
  const started = [];
  for (const j of load()) {
    if (!j.enabled || runningJobs.has(j.id)) continue;
    if (!isMockMode() && String(j.id).startsWith('mock-gscan-')) continue;   // v3.75.0: 데모 작업은 live 에서 돌지 않는다(목 vCenter — 사람이 지운다)
    if (j.lastRun && now - j.lastRun < j.intervalMin * 60_000) continue;
    started.push(runGuestScanNow(j.id, { trigger: 'schedule' }).catch(() => {}));
  }
  return started;
}
export function startGuestScanScheduler() {
  timer = setInterval(() => { guestScanTick(); }, 60_000);
  timer.unref?.();
  console.log('[gscan] 게스트 조사 스케줄러 시작');
}
/**
 * 작업 1회 실행 — 수동('manual', 기본)과 스케줄('schedule')이 **같은 재진입 가드**를 쓴다.
 * v2.591: 수동은 인증 실패 정지를 무시하고 시도한다(고친 뒤 확인할 길 — authGuard 규칙 3). 회로 차단기는 둘 다 적용.
 */
export async function runGuestScanNow(id, { trigger = 'manual' } = {}) {
  const j = load().find((x) => x.id === id);
  if (!j) return { ok: false, reason: '작업 없음' };
  // 스케줄러와 동일한 재진입 가드 공유 — 수동 '지금 실행'이 진행 중 스캔과 겹쳐 같은 job에
  // 두 runJob이 동시에 돌며 게스트 ops·파일 저장이 경쟁하는 것을 막는다(중복 클릭 포함).
  if (runningJobs.has(id)) return { ok: false, reason: '이미 실행 중입니다.' };
  runningJobs.add(id);
  try { await runJob(j, { manual: trigger === 'manual' }); return { ok: true, ...redact(j) }; }
  finally { runningJobs.delete(id); }
}

/** 테스트 전용(103회차). */
export function _resetGuestScansForTest() { cache = null; _readErr = null; _undecryptable = 0; _reader.reset(); jobDevs.clear(); }
/** 시험 전용(11회차 R-L3 · 12회차) — 작업 계정 무리의 dev 기억을 비운다(장부 자체는 acctGate _resetAcctMemoryForTest). */
export function _resetGuestScanLedgersForTest() { jobDevs.clear(); reopenedVms.clear(); }
/** 시험 전용 — 작업 계정 장부의 가드와 그 계정의 기록 dev. */
export function _jobGuardForTest(vcId, creds) { return { guard: jobGuard, dev: jobStopDev(vcId, creds) }; }
