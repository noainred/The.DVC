/**
 * IP 스캔 설정(에이전트별) + 결과 저장소.
 * - 설정: config/ipam-scan.json → { agents: { [name]: cfg } }
 *     "__local__" = 이 포탈(중앙)에서 직접 스캔하는 설정.
 *     그 외 이름 = 해당 분산 에이전트가 중앙에서 읽어가 자기 사이트에서 스캔할 설정.
 * - 결과: config/ipam-scan-results.json (ip → 열린포트/서비스/호스트명/최근확인/agent)
 *   → IP 대장(ledger)이 이 결과를 병합해 물리/기타 서버 IP를 채운다.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config, clampIntervalMs } from '../config.js';
import { clampSetting } from '../util/clampSetting.js';
import { DEFAULT_PORTS, isIpv4 } from './scan.js';
import { atomicWriteFileSync, preserveCorrupt, safeLoadText } from '../util/atomicWrite.js';
import { makeJsonFileReader, READ_RETRY_MS } from '../util/jsonFileRead.js';   // 103회차 F19: 읽기 오류 ≠ 손상(스캔 설정)
import { getOverrides, overridesLoadError } from './overrides.js';
import { getPolicies, isCoveredByAnyPolicy, findPolicy, specToRange, rangePoliciesWriteRefusal } from './rangePolicies.js';
import { registerExitFlush } from '../util/exitFlush.js'; // v2.582 ARCH-4: 디바운스 저장은 종료 시 동기 flush 를 등록한다
import { ipToNum, canonIp } from '../util/ipv4.js';
import { numOrNull } from '../util/numOrNull.js';
import { makeSettingsLoadError } from '../util/settingsLoadError.js';
import { agentKeyOf, agentValueOf } from '../util/agentKey.js'; // v2.604 RECENT2604-01
import { registerStateFile } from '../util/stateFiles.js';
import { capStr } from '../util/capStr.js'; // v2.733: 엣지가 보낸 미완료 사유를 평탄화해 상주시킨다
import { NAME_METHODS, NAME_MISS_MAX, displayName, nameMismatch } from './hostNames.js'; // v2.991: 호스트명 확인(방식별 이름 · 표시 순서)
import { macInfo, entryMac } from './macVendor.js'; // v2.999: MAC → 제조사 · 종류(IP 상세 창) · 표시 MAC(ARP > NetBIOS)
import { confirmHoursOf, DNS_CONFIRM_HOURS_MIN, DNS_CONFIRM_HOURS_MAX, DNS_FWD_STATES, DNS_OTHER_MAX } from './dnsConfirm.js'; // v3.2.0: DNS 정합성
import { cleanQuiet } from './scanQuiet.js'; // v3.7.0: 주기 스캔 쉬는 시간
import { admitAgent, EDGE_MAX_AGENTS } from '../central/edgeRecord.js'; // 결정(56~75 남긴 것) 60: 에이전트별 보고 기록 상한(cvp-data 와 같은 판정)
import { fileMissing } from '../util/fileMissing.js';   // v3.75.0: 데모 시드 — 파일이 정말 없을 때만(134회차 판정)
import { isMockMode } from '../mock/demo/flags.js';     // v3.75.0: 데모 시드는 mock 에서만
import { isSeededDemoEdge } from '../mock/demo/edge.js';   // v3.76.0(재반증 N2): 정리는 시드가 쓴 정확한 엣지 이름만

const MAX_MERGE = 20_000; // 한 보고당 병합 상한(악의/오작동 에이전트의 대량 주입 방지)
// v2.603(감사 CEN2603-02): **전체** 상한. MAX_MERGE 는 한 호출에만 걸려, 배정 범위가 없는 토큰이 보고를 반복하면 results·history 가
//   무한히 쌓였다(그 IP 들이 원장 행이 되어 CEN2603-03 RangeError 로 이어졌다). 기본 262,144 = /14 한 개 분량. 넘치면 **새 IP 만**
//   받지 않고 개수를 돌려준다 — 이미 있는 IP(다른 엣지 것 포함)는 밀어내지 않는다(조용한 상한 금지 — 호출부가 응답·로그에 싣는다).
const _capEnv = numOrNull(process.env.IPAM_SCAN_RESULTS_MAX);
export const MAX_SCAN_IPS = _capEnv != null && _capEnv > 0 ? Math.floor(_capEnv) : 262_144;
const MAX_HIST_IPS = MAX_SCAN_IPS * 2; // 이력은 결과보다 오래 남는다(1년) — 여유를 둔다. v2.639: 바깥 호출부 0건(scanInfo.historyMax 로 나간다) — 내부 상수
let _histCapped = 0;   // 이력 상한으로 만들지 않은 이력 항목 수(누적 — scanInfo 가 밝힌다)
let _resultCount = 0;   // Object.keys(results).length 를 매 원소 세지 않게(v2.589 규약) — 새 IP 를 넣을 때만 늘린다
let _histCount = 0;

// v2.593(감사 DEPS-03): 손으로 쓴 사본이 '10..1.1'·'0x0a.1.1.1' 을 받았다 — IPv4 파서는 util/ipv4.js 하나다(v2.586).
const _ipNum = ipToNum;
// 운영자가 관리(수동 override 또는 대역 정책)하는 IP인지 판단하는 '예측자'를 1회 구성해 반환.
// 루프 안에서 매번 override 맵/정책 목록을 다시 읽지 않도록 컨텍스트를 캡처하고,
// 활성 정책이 하나도 없으면 findPolicy 자체를 건너뛴다(대다수 환경에서 O(N)로 동작).
function managedChecker() {
  // 25회차 F-4 ③: override 파일을 못 읽었으면 '관리 IP' 를 알 수 없다 — 모두 관리로 본다(관리 IP 의 스캔 결과 · 1년 이력이 정리되지 않게)
  if (overridesLoadError()) return () => true;
  // 115회차(107 반증 — 재현): 대역 정책 파일도 같다 — 읽기 오류 동안 getPolicies 는 빈 목록이라(107: 캐시하지 않음) 정책으로만 관리하는 IP 가
  //   '미관리' 로 판정돼 스캔 결과(보존 기간) · 1년 이력이 정리됐다. 못 읽은 정책은 '정책 없음' 이 아니다 — 모두 관리로 본다(다시 읽히면 예전 판정).
  if (rangePoliciesWriteRefusal()) return () => true;
  const ovMap = getOverrides();
  const hasPolicies = getPolicies().some((p) => p.enabled !== false);
  // ⚠ 회귀 방지(v2.287, 확정 버그 #11): 여기서 findPolicy(ip, '') 를 쓰면 claimedVcenterId 가
  // 붙은(특정 법인 귀속) 대역정책이 스코프 불일치로 제외돼, 귀속 정책으로만 관리되는 IP 가
  // '미관리'로 오판되고 스캔 결과·이력이 보존기간 후 삭제됐다. 관리 여부는 귀속 무관(어떤 활성
  // 정책이든 덮으면 관리)으로 판단한다.
  return (ip) => (Object.prototype.hasOwnProperty.call(ovMap, ip)) || (hasPolicies && isCoveredByAnyPolicy(_ipNum(ip)));
}

const CFG = path.join(config.configDir, 'ipam-scan.json');
const RES = path.join(config.configDir, 'ipam-scan-results.json');
// v2.674: 에이전트별 마지막 스캔 보고(시각·스캔 수·응답 수)라 **상태 파일**이다. 등록하지 않으면 엣지가 보고할 때마다
//   백업의 '설정 변경' 감시가 반응해 change 백업이 보관 슬롯을 채웠다(v2.590 P1 · v2.613 PERSIST2613-01 과 같은 유형).
const REP = path.join(config.configDir, 'ipam-scan-agents.json');   // ⚠ 리터럴 형태 유지 — scripts/config-doc.mjs 가 이 모양으로 파일을 찾는다
registerStateFile(REP);
const HIST = path.join(config.configDir, 'ipam-scan-history.json');
export const LOCAL = '__local__';

const MAX_EVENTS = 200;             // IP당 보관 이벤트 수(가장 오래된 것부터 삭제)
const HISTORY_RETENTION_MS = 365 * 86_400_000; // 1년 넘게 안 보인 IP는 이력에서 제거(무한 증식 방지)

const DEFAULTS = {
  enabled: false, ranges: [], ports: DEFAULT_PORTS,
  intervalMs: 3_600_000, concurrency: 128, timeoutMs: 700, reverseDns: true, ping: false, retentionDays: 30,
};

const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
// ⚠ v2.583 감사 #23: 손상 파일을 **조용히** 기본값으로 넘기면 다음 디바운스 저장이 온전했던 원본(사용자가 입력한
//   에이전트별 스캔 범위·포트, 1년치 up/down 이력)을 빈 값으로 덮어쓴다. 보존(.corrupt.<ts>) + 경고 후 기본값.
function readJson(file, dflt) {
  if (!fs.existsSync(file)) return dflt;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    preserveCorrupt(file, e?.message || String(e));
    console.warn(`[ipam] ${path.basename(file)} 파싱 실패(${safeLoadText(e) || '사유 미상'}) — 손상본을 .corrupt 로 보존하고 기본값으로 시작합니다.`);
    return dflt;
  }
}

// ---- 디바운스 원자적 쓰기 ---------------------------------------------------
// 분산 에이전트가 POST /ip-scan-result로 보고할 때마다 전체 results.json·history.json을
// '동기' writeFileSync 하던 것을 제거한다. 30개 에이전트 동시 보고 시 매 보고가 대형 JSON을
// 동기 직렬화·기록 → 이벤트 루프 블로킹(고RTT 환경 취약). 대신 dirty 플래그를 세우고 짧게
// 디바운스해 '한 번'만 atomicWriteFileSync(임시파일+rename)로 기록한다. 프로세스 종료 시
// flushAllNow()로 잔여 dirty를 동기 보존(데이터 유실 방지).
// v2.605(감사 TIM2605-04): env 를 그대로 setTimeout 에 넣으면 음수·2^31 초과가 **1ms** 가 되어 디바운스가 사라진다
//   (버스트마다 대형 JSON 동기 직렬화 — 위 블로킹 사고가 되살아난다). [100ms, 10분] 에 가둔다(종료 시 flush 가 있으니 상한은 유실이 아니라 지연).
export function writeDebounceMsFromEnv(raw) {
  return Math.min(600_000, clampIntervalMs(raw == null || String(raw).trim() === '' ? NaN : Number(raw), 1500, 100));
}
const WRITE_DEBOUNCE_MS = writeDebounceMsFromEnv(process.env.IPAM_WRITE_DEBOUNCE_MS);
/*
 * v2.731(점검 A6-01 — 재현): 위 머리말의 '동기 블로킹 제거' 는 사실이 아니었다. 디바운스는 버스트를 한 번으로 묶을 뿐이고 그 한 번이
 *   **결과 맵 전체 + 이력 맵 전체**를 들여쓰기 JSON 으로 메인 스레드에서 직렬화하고 fsync 했다 — 엣지 보고 1건(1/28)마다
 *   5만 IP 에서 336~480ms(이벤트 5개면 640~1,005ms), 설계 상한(26만 IP) 근처면 수 초 동안 포탈 전체가 멈췄다.
 *   이제 ① 들여쓰기를 뺀다 ② 결과·이력(IP 키 맵)은 항목을 조각으로 직렬화해 파일에 이어 쓰고 조각 사이에서 양보한다(시간 기준 —
 *   `WRITE_SLICE_MS`) ③ tmp → fsync → rename 을 **비동기**로 한다(진행 중 쓰기는 파일마다 1건 — 그 사이 바뀐 것은 dirty 로 다음 회차)
 *   ④ 종료 flush(`flushAllNow`)는 예전처럼 **동기**다(exit 훅에서 비동기는 실행되지 않는다 — util/exitFlush.js). 동기 flush 가
 *   진행 중 비동기 쓰기를 대체하면(세대 `gen`) 그 쓰기는 rename 하지 않는다 — 옛 본문이 새 본문을 덮지 않게(bulletin/store.js 와 같은 규칙).
 *   ⑤ lastSeen 만 바뀐 보고는 더 긴 디바운스(`SEEN_ONLY_DEBOUNCE_MS`)로 묶는다 — 그 값은 재시작 때 해제(down) 판정의 기준인데
 *   판정 임계는 최소 3시간(scanPoller releaseIdleMs)이라 몇 분 늦게 쓰여도 판정이 바뀌지 않는다. 내용 변화(새 IP·포트·서비스·
 *   호스트명·에이전트·up/down 전이)는 예전 디바운스 그대로다.
 *   조각 직렬화 결과는 변경이 없으면 `JSON.stringify(맵)` 과 **바이트 단위로 같다**(키 순서 동일 — 테스트가 고정). 쓰는 도중 바뀐 항목은
 *   그때 값으로 쓰이고(항목 하나는 한 번에 직렬화된다) dirty 가 다음 쓰기를 예약한다.
 */
const SEEN_ONLY_DEBOUNCE_MS = Math.min(600_000, Math.max(WRITE_DEBOUNCE_MS, 300_000));
const WRITE_SLICE_MS = 8;              // 조각 하나를 만드는 데 쓰는 최대 시간(이만큼 돌았으면 파일로 내보내며 양보한다)
const WRITE_CHUNK_CHARS = 256 * 1024;  // 조각 하나의 최대 길이(문자)
const TMP_TAG = '.atmp-';              // 비동기 쓰기 임시 파일 표지(동기 원자 쓰기의 '.tmp-' 와 겹치지 않게)
const SUPERSEDED = Symbol('superseded'); // 동기 flush 가 진행 중 비동기 쓰기를 대체했다
let _tmpSeq = 0;
const _stores = new Map(); // file -> { getData, map, dirty, urgent, timer, due, writing, gen, tmp, inflight, writes, failures, lastError, lastWriteAt, lastWriteMs }

/** @param {boolean} map 최상위가 IP 키 맵(결과·이력)이면 true — 항목 조각 직렬화 대상 */
function registerStore(file, getData, map = false) {
  _stores.set(file, { getData, map, dirty: false, urgent: false, timer: null, due: 0, writing: false, gen: 0, tmp: null, inflight: null, writes: 0, failures: 0, lastError: null, lastWriteAt: null, lastWriteMs: null });
}
/**
 * @param {string} file
 * @param {boolean} [seenOnly] lastSeen 만 바뀐 변경 — 긴 디바운스로 묶는다(내용 변경이 하나라도 오면 짧은 디바운스로 당긴다)
 */
function scheduleWrite(file, seenOnly = false) {
  const st = _stores.get(file);
  if (!st) return;
  st.dirty = true;
  if (!seenOnly) st.urgent = true;
  if (st.writing) return; // 진행 중인 쓰기가 끝나면 dirty 를 보고 다시 예약한다(늦게 끝난 옛 본문이 새 본문을 덮지 않게 — 파일마다 1건)
  const delay = st.urgent ? WRITE_DEBOUNCE_MS : SEEN_ONLY_DEBOUNCE_MS;
  const due = Date.now() + delay;
  if (st.timer) { if (due >= st.due) return; clearTimeout(st.timer); } // 이미 예약됨 → 버스트를 1회로 합침(더 이른 예약만 당긴다)
  st.due = due;
  st.timer = setTimeout(() => { st.timer = null; st.due = 0; startWrite(file); }, delay);
  st.timer.unref?.();
}

/** 문자열을 끝까지 쓴다 — FileHandle.write 는 한 번에 다 썼다고 보장하지 않는다(util/atomicWrite.js writeAll 과 같은 규칙). */
async function writeAllAsync(fh, str) {
  const buf = Buffer.from(str, 'utf8');
  let off = 0;
  while (off < buf.length) {
    const { bytesWritten } = await fh.write(buf, off, buf.length - off);
    if (!(bytesWritten > 0)) throw new Error(`쓰기가 진행되지 않습니다(${off}/${buf.length}바이트)`);
    off += bytesWritten;
  }
}

/** 조각 직렬화 — 최상위 맵의 항목을 `JSON.stringify(맵)` 과 같은 모양으로 이어 쓰며 시간 기준으로 양보한다. */
async function writeMapChunks(fh, data, st, gen) {
  const keys = Object.keys(data); // 시작 시점의 키 — 이후 조각마다 그때 값을 읽는다(지운 키는 건너뛴다 · 새 키는 dirty 가 다음 회차에 쓴다)
  const own = Object.prototype.hasOwnProperty;
  let buf = '{'; let first = true; let started = performance.now();
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!own.call(data, k)) continue;
    const s = JSON.stringify(data[k]);
    if (s === undefined) continue; // JSON.stringify(맵) 도 이 항목을 뺀다
    buf += (first ? '' : ',') + JSON.stringify(k) + ':' + s;
    first = false;
    if (buf.length >= WRITE_CHUNK_CHARS || performance.now() - started >= WRITE_SLICE_MS) {
      await writeAllAsync(fh, buf); // 파일 쓰기(스레드풀)를 기다리는 동안 이벤트 루프가 다른 일을 한다 — 이것이 양보다
      buf = '';
      if (gen !== st.gen) throw SUPERSEDED;
      started = performance.now();
    }
  }
  await writeAllAsync(fh, `${buf}}`);
}

function startWrite(file) {
  const st = _stores.get(file);
  if (!st || !st.dirty || st.writing) return;
  st.dirty = false; st.urgent = false; st.writing = true;
  const gen = ++st.gen;
  const dir = path.dirname(file);
  const tmp = path.join(dir, `.${path.basename(file)}${TMP_TAG}${process.pid}-${++_tmpSeq}`);
  st.tmp = tmp;
  const t0 = performance.now();
  st.inflight = (async () => {
    let fh = null; let failed = false;
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      fh = await fs.promises.open(tmp, 'w', 0o600);
      if (st.map) await writeMapChunks(fh, st.getData(), st, gen);
      else await writeAllAsync(fh, JSON.stringify(st.getData())); // 보고 기록·실행 이력 — 작다(수십~200 항목)
      await fh.sync();
      await fh.close(); fh = null;
      if (gen !== st.gen) throw SUPERSEDED;
      await fs.promises.chmod(tmp, 0o600).catch(() => {});
      await fs.promises.rename(tmp, file);
      try { const d = await fs.promises.open(dir, 'r'); try { await d.sync(); } finally { await d.close(); } } catch { /* 디렉터리 fsync 미지원 */ }
      if (gen === st.gen) { st.writes += 1; st.lastWriteAt = Date.now(); st.lastWriteMs = Math.round(performance.now() - t0); st.lastError = null; }
    } catch (e) {
      if (fh) await fh.close().catch(() => {});
      await fs.promises.unlink(tmp).catch(() => {});
      // 동기 flush 가 대체했다(그 flush 가 tmp 를 지워 rename 이 ENOENT 가 되기도 한다) — 실패로 세지 않는다.
      if (e !== SUPERSEDED && gen === st.gen) {
        failed = true;
        st.dirty = true; st.failures += 1; st.lastError = { at: Date.now(), code: e?.code || 'error' }; // 원문(임시 파일 절대 경로)은 상태에 싣지 않는다 — 콘솔에만
        console.warn(`[ipam] 저장 실패(${path.basename(file)}): ${e?.message || e}`);
      }
    } finally {
      st.writing = false; st.tmp = null; st.inflight = null;
      // 쓰는 동안 바뀐 것은 한 번 더(예전과 같은 디바운스). 실패한 것은 예전처럼 다음 변경·종료 flush 가 다시 쓴다(실패 재시도 루프를 만들지 않는다 — 큰 맵을 1.5초마다 다시 직렬화하지 않게).
      if (st.dirty && !failed) scheduleWrite(file, !st.urgent);
    }
  })();
}

/** 동기 원자 쓰기(종료 flush·테스트). 진행 중인 비동기 쓰기를 대체한다. */
function flushStore(file) {
  const st = _stores.get(file);
  if (!st || (!st.dirty && !st.writing)) return;
  if (st.timer) { clearTimeout(st.timer); st.timer = null; st.due = 0; }
  st.gen += 1; // 진행 중인 비동기 쓰기를 무효화한다(그 쓰기는 rename 하지 않는다)
  // 진행 중인 비동기 쓰기의 tmp 를 먼저 지운다 — 아직 커널에 닿지 않은 rename 은 ENOENT 로 실패하고(대체됨), 이미 끝난 rename 은
  //   아래 동기 쓰기가 덮는다(rename(2) 는 원자라 둘 중 하나다). bulletin/store.js flushSync 와 같은 규칙.
  if (st.writing && st.tmp) { try { fs.unlinkSync(st.tmp); } catch { /* 이미 rename 됐거나 아직 만들어지지 않았다 */ } }
  st.dirty = false; st.urgent = false;
  try { atomicWriteFileSync(file, JSON.stringify(st.getData()), { mode: 0o600 }); st.writes += 1; st.lastWriteAt = Date.now(); st.lastError = null; }
  catch (e) { st.dirty = true; st.failures += 1; st.lastError = { at: Date.now(), code: e?.code || 'error' }; console.warn(`[ipam] 저장 실패(${path.basename(file)}): ${e.message}`); }
}
/** 모든 dirty 저장소를 즉시 동기 기록(프로세스 종료 직전 데이터 보존용). */
export function flushAllNow() { for (const file of _stores.keys()) flushStore(file); }
/**
 * 예약된 쓰기를 기다리지 않고 지금 비동기로 쓰고, 진행 중인 쓰기가 전부 끝날 때까지 기다린다(테스트·측정용 — 운영 경로는 디바운스가 쓴다).
 * @returns {Promise<void>}
 */
export async function flushScanStoreAsync() {
  for (let round = 0; round < 10; round++) {
    let busy = false;
    for (const [file, st] of _stores) {
      if (st.timer) { clearTimeout(st.timer); st.timer = null; st.due = 0; }
      if (st.dirty && !st.writing) startWrite(file);
      if (st.inflight) { busy = true; await st.inflight; }
    }
    if (!busy && [..._stores.values()].every((s) => !s.dirty || s.lastError)) return;
  }
}
/** 파일별 쓰기 상태(진단·테스트) — 경로는 싣지 않는다(파일 이름만). */
export function scanStoreWriteStatus() {
  const out = {};
  for (const [file, st] of _stores) out[path.basename(file)] = { dirty: st.dirty, writing: st.writing, pending: !!st.timer, writes: st.writes, failures: st.failures, lastWriteAt: st.lastWriteAt, lastWriteMs: st.lastWriteMs, lastError: st.lastError };
  return out;
}
// 이전 프로세스가 비동기 쓰기 도중 끝나 남긴 임시 파일을 치운다(이 모듈의 표지가 붙은 것만).
try {
  for (const n of fs.readdirSync(config.configDir)) {
    if (/^\.ipam-scan-(results|history|agents|runs)\.json\.atmp-/.test(n)) { try { fs.unlinkSync(path.join(config.configDir, n)); } catch { /* */ } }
  }
} catch { /* 설정 디렉터리가 아직 없다 */ }
let _exitHooked = false;
function ensureExitFlush() {
  if (_exitHooked) return; _exitHooked = true;
  // v2.447(감사 I3): 시그널에서는 flush 만 — process.exit 를 부르면 index.js 의 정상 종료가
  // 실행되지 못한다(진행 중 HTTP 응답이 끊김). 'exit' 훅이 있어 flush 자체는 보장된다.
  // v2.582 ARCH-4: 공용 레지스트리(util/exitFlush.js) — 시그널 훅은 index.js gracefulExit 이 process.exit 으로 exit 를 낸다.
  registerExitFlush('ipam/scanStore', flushAllNow);
}

function normalizeCfg(p = {}) {
  return {
    enabled: !!p.enabled,
    ranges: Array.isArray(p.ranges) ? p.ranges.filter(Boolean) : [],
    ports: Array.isArray(p.ports) && p.ports.length ? p.ports.map(Number).filter((n) => n > 0 && n < 65536) : DEFAULT_PORTS,
    intervalMs: clamp(p.intervalMs, 60_000, 7 * 86_400_000, DEFAULTS.intervalMs),
    concurrency: clamp(p.concurrency, 1, 1024, DEFAULTS.concurrency),
    timeoutMs: clamp(p.timeoutMs, 100, 10_000, DEFAULTS.timeoutMs),
    reverseDns: p.reverseDns !== false,
    // v2.991: 호스트명 확인 — mDNS(같은 서브넷만) · NetBIOS(UDP 137). **기본 켜짐**(사용자 결정 2026-11-13 '새 방식 기본값 — 켜짐, 에이전트별로 끔').
    //   대상 장비로 질의를 새로 보내는 동작이라 끈 에이전트는 묻지 않는다(키가 없는 옛 설정 = 켜짐).
    mdns: p.mdns !== false,
    netbios: p.netbios !== false,
    // v3.2.0: 역DNS 이름의 정방향 확인(DNS 정합성) — 기본 켜짐(대상 장비가 아니라 DNS 서버에 묻는다 · 역DNS 를 끄면 묻지 않는다) · 답을 다시 쓰는 기간(시간).
    dnsConfirm: p.dnsConfirm !== false,
    dnsConfirmHours: confirmHoursOf(p.dnsConfirmHours),
    // ICMP ping 병행(v2.359) — 포트가 전부 닫힌 서버도 생존 감지. v2.360: 기본 OFF(opt-in).
    // 프로세스/FD 폭주로 포탈이 먹통이 된 장애(v2.359) 이후, 명시적으로 켤 때만 동작하고
    // 켜더라도 ping 전용 동시성 상한(scan.js PING_MAX)으로 소수만 동시에 실행된다.
    ping: p.ping === true,
    retentionDays: clamp(p.retentionDays, 0, 3650, DEFAULTS.retentionDays),
    // v2.638: 이 에이전트가 찾은 IP 를 귀속시킬 DataCenter(비우면 자동 — ipam/scanDatacenter.js). 엣지는 이 칸을 쓰지 않는다.
    datacenterId: typeof p.datacenterId === 'string' ? p.datacenterId.trim().slice(0, 64) : '',
    // v3.7.0(재설계 묶음 라 — 시안 ⑭): 쉬는 시간 — 스캔하는 쪽(엣지 · 이 포탈)이 자기 현지 시각으로 판정한다(ipam/scanQuiet.js). 없으면 [].
    quiet: cleanQuiet(p.quiet),
  };
}

/*
 * v2.632(감사 EDGE2632-03): 스캔 **설정**(ipam-scan.json — 엣지에 배정이 배포된다)의 로드 오류 상태. 손상 → 보존 → 빈 설정이면
 *   /api/central/ip-scan-assignment 가 assigned:false 로 답해 전 엣지 스캔이 멈췄다(원인은 손상). 오류면 그 라우트가 503 으로 답한다.
 *   재시작 뒤 보존본만 남은 경우도 못 읽은 것이다. 저장(saveAll)만 해제한다.
 */
const _cfgLoadErr = makeSettingsLoadError(() => CFG, { label: 'IP 스캔 배정', confirm: () => saveAll(loadAll()) });
/** 스캔 설정 파일을 못 읽었으면 { at, reason }, 읽었으면 null. */
export function scanSettingsLoadError() { loadAll(); return _cfgLoadErr.get(); }

/*
 * 103회차 F19(재현 — EISDIR): 예전 catch 하나는 스캔 설정의 **읽기 오류**도 손상으로 보고 원본(에이전트별 대역 · 포트 · 쉬는 시간)을 `.corrupt.*` 로 옮겨,
 *   다음 저장(에이전트 하나)이 그 한 건만 든 파일을 썼다 — 다른 엣지의 배정이 사라져 다음 pull 에 assigned:false 로 스캔이 멈췄다.
 *   읽기 단계는 공용 읽기(30초 간격 재읽기): 읽기 오류는 원본을 두고 · 캐시하지 않고 · 표지(readError — 배정 pull 503 은 그대로)를 세우고 · saveAll 이 409 로 거절한다.
 *   ⚠ 결과 · 이력(readJson)은 남겼다 — 그 값은 기동 때 한 번 읽어 디바운스 저장이 쓰므로, 읽기 오류에 원본을 두면 다음 저장이 보존본도 없이 덮는다(보류 장치가 필요 — 남긴 것).
 */
const _cfgReader = makeJsonFileReader(() => CFG, { parse: (t) => t, preserve: false, tag: 'ipam-scan' });
let _cfgReadErr = false;
function readCfg() {
  const rr = _cfgReader.read();
  if (rr.kind === 'read-error') { _cfgReadErr = true; _cfgLoadErr.readError(rr.error, { retryMs: READ_RETRY_MS }); return {}; }
  _cfgReadErr = false;
  if (rr.kind === 'missing') { _cfgLoadErr.missing(); return {}; }
  try {
    const j = JSON.parse(rr.value);
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('객체가 아닌 JSON 값');
    _cfgLoadErr.ok();
    return j;
  } catch (e) {
    _cfgLoadErr.corrupt(e);
    preserveCorrupt(CFG, e?.message || String(e));
    console.warn(`[ipam] ${path.basename(CFG)} 파싱 실패(${safeLoadText(e) || '사유 미상'}) — 손상본을 .corrupt 로 보존하고 기본값으로 시작합니다.`);
    return {};
  }
}

/*
 * v2.639(감사 I3): 설정 파일(ipam-scan.json)은 (mtime,size) 토큰 캐시다 — 예전에는 loadScanSettings·listScanAgents 가 **호출마다**
 *   readFileSync + JSON.parse 였다(원장 재구성·폴러·릴리스 타이머·설정 pull 이 부른다). rangeStore·datacenter/store 와 같은 방식.
 *   ⚠ 이 파일은 디바운스 저장소(_stores)에 **없다** — 결과·이력·보고·실행 이력만 디바운스이고 설정은 saveAll 이 즉시 원자 쓰기 한다.
 *   그래서 '메모리에는 있는데 파일에는 아직 없는 값' 과 mtime 캐시가 어긋날 경로가 없다(saveAll 이 캐시를 직접 세운다 — 같은 ms
 *   저장이어도 stat 을 다시 읽지 않고 방금 쓴 객체를 그대로 캐시로 둔다).
 *   파일이 없을 때(토큰 '')는 캐시하지 않는다 — readCfg 의 missing() 판정(.corrupt 보존본만 남았는가)을 매번 다시 보게.
 */
let _cfgCache = null;
let _cfgTok = '';
const cfgTok = () => { try { const st = fs.statSync(CFG); return `${st.mtimeMs}:${st.size}`; } catch { return ''; } };

function loadAll() {
  const tok = cfgTok();
  if (tok && _cfgCache && tok === _cfgTok) return _cfgCache;
  const p = readCfg();
  // 구버전(단일 설정) 마이그레이션: 최상위에 ranges가 있으면 __local__로 이전.
  const all = (!p.agents && (p.ranges || p.enabled !== undefined))
    ? { agents: { [LOCAL]: normalizeCfg(p) } }
    : { agents: p.agents && typeof p.agents === 'object' ? p.agents : {} };
  if (tok && !_cfgReadErr) { _cfgCache = all; _cfgTok = tok; } else { _cfgCache = null; _cfgTok = ''; }   // 103회차 F19: 읽기 오류의 빈 설정은 캐시하지 않는다
  return all;
}

function saveAll(all) {
  // 103회차 F19: 읽기 오류 중에는 쓰지 않는다 — all 은 캐시하지 않은 빈 설정에서 만든 것이다(라우트 409).
  if (_cfgLoadErr.get()?.readError) throw Object.assign(new Error(`IP 스캔 설정 파일(${path.basename(CFG)})을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽습니다).`), { status: 409, code: 'settings-unreadable', readError: true });
  fs.mkdirSync(path.dirname(CFG), { recursive: true });
  atomicWriteFileSync(CFG, JSON.stringify(all, null, 2));
  _cfgLoadErr.ok();
  _cfgCache = all; _cfgTok = cfgTok(); // 쓰기 성공 뒤에만 — 실패하면 캐시는 옛 값(디스크와 같다)
}

/** 한 에이전트(기본=로컬)의 설정. */
export function loadScanSettings(agent = LOCAL) {
  const all = loadAll();
  // v2.604(감사 RECENT2604-01 — 재현): 이름은 **대소문자 무시**로 찾는다(util/agentKey.js — v2.597 L2597-03 과 같은 규칙).
  //   예전에는 글자 그대로라 설정이 'edge-seoul', 토큰이 'Edge-Seoul' 이면 배정(?agent=)은 200 assigned:true 인데 결과
  //   (토큰 이름)는 범위 0 → v2.603 의 409 unassigned 로 **스캔은 돌고 결과만 전량 거부**됐다.
  return normalizeCfg(agentValueOf(all.agents, agent) || {});
}

/** 에이전트별 설정 저장(부분 업데이트). */
/*
 * 전체 점검 25회차 F-3(재현): 배정 파일 손상 중 한 에이전트 저장 · 삭제가 {agents:{그 하나}} 를 쓰고 표지를 풀어, 다른 엣지가
 *   /api/central/ip-scan-assignment 에서 200 assigned:false 를 받고 스캔이 조용히 멈췄다(18회차 B-3 iDRAC 배정과 같은 유형).
 *   손상 중에는 쓰지 않는다 — 해제는 서비스 점검 '기본값으로 확정' 또는 보존본 복구.
 */
function scanCfgWriteRefusal() {
  const e = _cfgLoadErr.get();
  if (!e) return null;
  const err = new Error(`IP 스캔 배정 파일(ipam-scan.json)을 읽지 못한 상태라 저장하지 않았습니다 — 지금 한 에이전트를 저장하면 다른 에이전트의 배정이 빠져 스캔이 멈춥니다. 서비스 점검에서 기본값으로 확정하거나 손상 보존본을 되돌리고 재시작하세요.`);
  err.code = 'settings-unreadable'; err.status = 409;
  return err;
}
export function saveScanSettings(agent, partial = {}) {
  const all = loadAll();
  { const r = scanCfgWriteRefusal(); if (r) throw r; }
  // v2.604 RECENT2604-01: 대소문자만 다른 기존 키가 있으면 그 키를 갱신한다(같은 엣지의 설정이 두 벌로 갈라지지 않게).
  const key = agentKeyOf(all.agents, agent) ?? agent;
  const cur = normalizeCfg(all.agents[key] || {});
  const next = { ...cur };
  if (partial.enabled !== undefined) next.enabled = !!partial.enabled;
  if (partial.ranges !== undefined) next.ranges = (Array.isArray(partial.ranges) ? partial.ranges : String(partial.ranges).split(/[\n,]/)).map((s) => String(s).trim()).filter(Boolean);
  if (partial.ports !== undefined) { const arr = (Array.isArray(partial.ports) ? partial.ports : String(partial.ports).split(/[\s,]+/)).map(Number).filter((n) => n > 0 && n < 65536); if (arr.length) next.ports = arr; }
  // v2.605(감사 LEFT2605-06 — 재현): 숫자 칸의 빈 값·숫자 아님은 **미지정**(이전 값 유지)이다. 예전 clamp(Number('')=0) 는
  //   주기 12시간 → 1분(전 대역 스캔이 1분마다) · 동시성 → 1 · 보존 90일 → 0(정리 안 함)이 됐다(오류 없이 '저장됨').
  //   명시적 숫자만 값이다(명시적 0 보존일 = 정리 안 함 — 화면 min={0} 으로 허용된 값). util/clampSetting.js(v2.595).
  if (partial.intervalMs !== undefined) next.intervalMs = clampSetting(partial.intervalMs, { min: 60_000, max: 7 * 86_400_000, def: cur.intervalMs });
  if (partial.concurrency !== undefined) next.concurrency = clampSetting(partial.concurrency, { min: 1, max: 1024, def: cur.concurrency });
  if (partial.timeoutMs !== undefined) next.timeoutMs = clampSetting(partial.timeoutMs, { min: 100, max: 10_000, def: cur.timeoutMs });
  if (partial.reverseDns !== undefined) next.reverseDns = !!partial.reverseDns;
  if (partial.mdns !== undefined) next.mdns = !!partial.mdns;       // v2.991
  if (partial.netbios !== undefined) next.netbios = !!partial.netbios; // v2.991
  if (partial.dnsConfirm !== undefined) next.dnsConfirm = !!partial.dnsConfirm; // v3.2.0
  if (partial.dnsConfirmHours !== undefined) next.dnsConfirmHours = clampSetting(partial.dnsConfirmHours, { min: DNS_CONFIRM_HOURS_MIN, max: DNS_CONFIRM_HOURS_MAX, def: cur.dnsConfirmHours }); // v3.2.0
  if (partial.ping !== undefined) next.ping = !!partial.ping; // v2.359 — 누락 시 저장이 조용히 무시됨
  if (partial.retentionDays !== undefined) next.retentionDays = clampSetting(partial.retentionDays, { min: 0, max: 3650, def: cur.retentionDays });
  // v2.638: 데이터센터 귀속(빈 값 = 자동). 존재 여부는 라우트가 등록부로 검사한다(여기는 형식만).
  if (partial.datacenterId !== undefined) next.datacenterId = typeof partial.datacenterId === 'string' ? partial.datacenterId.trim().slice(0, 64) : '';
  if (partial.quiet !== undefined) next.quiet = cleanQuiet(partial.quiet); // v3.7.0 — 형식 오류는 라우트가 먼저 400(parseQuietInput)
  saveAll({ ...all, agents: { ...all.agents, [key]: next } }); // v2.639 I3: 캐시 객체를 제자리에서 고치지 않는다(쓰기 실패 시 메모리≠디스크 방지)
  return next;
}

/**
 * v2.694: 에이전트 등록 삭제 — 스캔 설정 항목(대역·포트·주기)과 마지막 보고 기록을 지운다(대소문자 무시로 찾는다).
 *   엣지는 다음 배정 조회(/api/central/ip-scan-assignment)에서 assigned:false 를 받아 스캔을 멈춘다.
 *   ⚠ 이 에이전트가 이미 보고한 스캔 결과·실행 이력은 지우지 않는다 — 결과는 보존 기간·해제 판정으로 정리된다(관리상태가 붙은 IP 를 같이 지우지 않게).
 *   이 포탈(__local__)은 지우지 않는다(라우트가 대역만 비우게 한다).
 * @returns {{ removedSettings:boolean, removedReport:boolean, ranges:string[] }}
 */
export function deleteScanAgent(agent) {
  const all = loadAll();
  { const r = scanCfgWriteRefusal(); if (r) throw r; }   // 25회차 F-3
  const key = agentKeyOf(all.agents, agent);
  const ranges = key != null ? normalizeCfg(all.agents[key] || {}).ranges : [];
  let removedSettings = false;
  if (key != null) {
    const agents = { ...all.agents };
    delete agents[key];
    saveAll({ ...all, agents });
    removedSettings = true;
  }
  const rk = agentKeyOf(reports, agent);
  let removedReport = false;
  if (rk != null) { delete reports[rk]; scheduleWrite(REP); removedReport = true; }
  return { removedSettings, removedReport, ranges };
}

export function listScanAgents() {
  const all = loadAll();
  return Object.keys(all.agents).map((name) => ({ name, ...normalizeCfg(all.agents[name]) }));
}

// ---- 결과 ----------------------------------------------------------------
// v2.601(감사 CEN2601-01): 엣지가 보낸 alive[] 원소는 **아는 필드·타입만** 담는다. 예전에는 openPorts·
//   services·hostname 을 받은 그대로 저장해, 원소 하나({openPorts:{a:1}, services:'x', hostname:{}})가
//   대장(ledger.js)의 .join/.map 에서 던져 **매 주기 ipam.db 저장이 실패**하고 /tools/ipam/insights 가 500 이었다.
//   정제는 저장 함수 안에 둔다(라우트가 아니라 — 디스크에서 읽은 옛 파일도 같은 정제를 거친다. v2.598 CENTRAL 규약).
const MAX_PORTS = 256, MAX_SERVICES = 64, MAX_SVC_LEN = 64, MAX_HOST_LEN = 255;
// eslint-disable-next-line no-control-regex
const CTRL_RE = /[\u0000-\u001f\u007f]/g;
function cleanPorts(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const p of v) {
    if (out.length >= MAX_PORTS) break;
    if (typeof p !== 'number' && typeof p !== 'string') continue;
    const n = Number(p);
    if (Number.isInteger(n) && n >= 1 && n <= 65535) out.push(n);
  }
  return out;
}
function cleanServices(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const s of v) {
    if (out.length >= MAX_SERVICES) break;
    if (typeof s !== 'string' && typeof s !== 'number') continue;
    const t = String(s).replace(CTRL_RE, '').slice(0, MAX_SVC_LEN);
    if (t) out.push(t);
  }
  return out;
}
function cleanHostname(v) {
  return typeof v === 'string' ? v.replace(CTRL_RE, '').slice(0, MAX_HOST_LEN) : '';
}
/*
 * v2.991(호스트명 확인): 엣지가 보내는 새 칸도 **아는 키 · 아는 모양만** 받는다(v2.601 규약 — 디스크에서 읽은 옛 파일도 같은 정제).
 *   names  — { dns?, mdns?, netbios? } 글자만(각각 cleanHostname). 다른 키 · 객체 · 배열은 버린다.
 *   tried  — 실제로 물어본 방식(아는 값만 · 중복 제거). **없으면 null** = 옛 엣지(방식 정보 없음 — 역DNS 만 하던 판본).
 *   nbGroup — NetBIOS 작업 그룹(15자) · mac — NetBIOS 가 답한 어댑터 MAC(AA:BB:CC:DD:EE:FF 모양만 · 모두 0 이면 버림).
 */
const NB_GROUP_MAX = 15;
const MAC_RE = /^[0-9A-F]{2}(?::[0-9A-F]{2}){5}$/;
function cleanNames(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = {};
  for (const k of NAME_METHODS) { const x = cleanHostname(v[k]).trim(); if (x) o[k] = x; }
  return Object.keys(o).length ? o : null;
}
function cleanTried(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v.slice(0, 8)) if (NAME_METHODS.includes(x) && !out.includes(x)) out.push(x);
  return NAME_METHODS.filter((k) => out.includes(k));
}
function cleanMac(v) {
  if (typeof v !== 'string' || v.length > 32) return '';
  const m = v.trim().toUpperCase().replace(/-/g, ':');
  return MAC_RE.test(m) && m !== '00:00:00:00:00:00' ? m : '';
}
function cleanGroup(v) {
  return typeof v === 'string' ? v.replace(CTRL_RE, '').trim().slice(0, NB_GROUP_MAX) : '';
}
/**
 * v3.2.0: 역DNS 이름의 정방향 확인 결과 { v, at?, addrs? } 정제(순수 — 엣지가 보낸 값). v 는 아는 값만 · at 은 받은 시각(now)으로 자른다
 *   (엣지 시계가 앞서도 미래 시각을 저장하지 않는다 · 없으면 두지 않는다) · addrs 는 other 에서만(IPv4 정규형 · DNS_OTHER_MAX 개 — 없으면 버린다).
 */
export function cleanDnsFwd(v, now = Date.now()) {
  if (!v || typeof v !== 'object' || Array.isArray(v) || !DNS_FWD_STATES.includes(v.v)) return null;
  const out = { v: v.v };
  if (v.v !== 'unknown') { const at = numOrNull(v.at); if (at != null && at > 0) out.at = Math.min(at, now); }
  if (v.v === 'other') {
    const a = [];
    for (const x of Array.isArray(v.addrs) ? v.addrs.slice(0, 16) : []) { const ip = typeof x === 'string' && isIpv4(x) ? canonIp(x) : ''; if (ip && !a.includes(ip)) a.push(ip); if (a.length >= DNS_OTHER_MAX) break; }
    if (!a.length) return null;
    out.addrs = a;
  }
  return out;
}
const dnsFwdSig = (d) => (d ? `${d.v}:${(d.addrs || []).join(',')}` : '');
/** alive 원소 하나를 아는 필드로 좁힌다(순수). ip 는 호출부가 isIpv4 로 검사한다. v2.639: 바깥 호출부 0건(테스트도 mergeScanResults 로 검사한다) — 내부 함수. */
function cleanAliveHost(h) {
  const names = cleanNames(h.names);
  // v2.993(물리서버 §13 ③ 정방향 DNS): fwdName — 물리서버 이름을 DNS 에 물어 이 IP 가 나왔을 때 그 이름(엣지가 올린다 → 같은 정제). 없으면 칸을 두지 않는다.
  const fwdName = cleanHostname(h.fwdName);
  // 표시 이름은 방식별 이름에서 다시 고른다(보낸 hostname 과 names 가 어긋나도 한 규칙). 방식별 이름이 없으면 옛 계약의 hostname.
  const hostname = names ? displayName(names).name : cleanHostname(h.hostname);
  // v3.2.0: 정방향 확인은 역DNS 이름이 있을 때만 뜻이 있다(그 이름을 물은 결과).
  const dnsFwd = names?.dns ? cleanDnsFwd(h.dnsFwd) : null;
  // v2.999: arpMac — 스캐너 이웃 표(ARP)의 MAC(같은 꼴 검사) · arpTried — 표를 읽었고 그 IP 가 같은 서브넷(참일 때만 — 글자 'true' 등은 거짓).
  //   없으면(옛 엣지 · 다른 서브넷 · 표를 못 읽음) 둘 다 비고, 중앙은 그 보고를 'MAC 을 볼 수 없었다' 로 읽는다(지난 MAC 을 지우지 않는다).
  return { ip: h.ip, openPorts: cleanPorts(h.openPorts), services: cleanServices(h.services), hostname,
    names, tried: cleanTried(h.tried), nbGroup: cleanGroup(h.nbGroup), mac: cleanMac(h.mac), ...(fwdName ? { fwdName } : {}),
    arpMac: cleanMac(h.arpMac), arpTried: h.arpTried === true, ...(dnsFwd ? { dnsFwd } : {}) };
}
/** 저장된 ARP MAC { v, at, miss } 정제(없거나 꼴이 틀리면 null). */
function cleanStoredArp(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const mac = cleanMac(v.v);
  if (!mac) return null;
  const miss = numOrNull(v.miss);
  const n = numOrNull(v.n);   // v3.1.0: 같은 MAC 을 이어 본 완료 스캔 수(충돌 의심 '연속 N회') — 옛 저장본은 1
  return { v: mac, at: numOrNull(v.at) ?? 0, miss: miss != null && miss > 0 ? Math.min(Math.floor(miss), NAME_MISS_MAX) : 0, n: n != null && n >= 1 ? Math.min(Math.floor(n), ARP_SEEN_MAX) : 1 };
}
const ARP_SEEN_MAX = 1000;
/**
 * v2.999: 이번 보고(h — cleanAliveHost 결과)로 ARP MAC 을 갱신한다(순수). 이름(mergeNames)과 같은 규칙 —
 *   표에 있었으면 새 값(miss 0), 표를 읽었고 같은 서브넷인데 없었으면 값은 두고 miss+1(NAME_MISS_MAX 에 지운다 — 표에서 한 번 밀려난 것으로 깜박이지 않게),
 *   **볼 수 없었으면 그대로 둔다**(옛 엣지 · 다른 서브넷 에이전트 · 표 읽기 실패 — 보지 못한 것을 '없어졌다' 로 세지 않는다. 화면은 확인 시각으로 오래됨을 말한다).
 * @returns {{ arp: object|null, changed: null|{from:string, to:string} }}
 */
export function mergeArp(prevArp, h, ts) {
  const p = prevArp && typeof prevArp === 'object' && prevArp.v ? prevArp : null;
  // v3.1.0: n = 같은 MAC 을 이어 본 횟수(다른 MAC 이면 1부터) — 표에 없었던 스캔 · 볼 수 없던 보고는 n 을 바꾸지 않는다.
  if (h.arpMac) return { arp: { v: h.arpMac, at: ts, miss: 0, n: p && p.v === h.arpMac ? Math.min((p.n || 1) + 1, ARP_SEEN_MAX) : 1 }, changed: p && p.v !== h.arpMac ? { from: p.v, to: h.arpMac } : null };
  if (h.arpTried) {
    if (!p) return { arp: null, changed: null };
    const miss = (p.miss || 0) + 1;
    return { arp: miss < NAME_MISS_MAX ? { ...p, miss } : null, changed: null };
  }
  return { arp: p, changed: null };
}
export { entryMac }; // v2.999: 표시 MAC 판정은 macVendor.js 하나
/** 저장된 방식별 이름 { k: {v, at, miss} } 정제 — 값이 없는 키는 뺀다. */
function cleanStoredNames(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = {};
  for (const k of NAME_METHODS) {
    const e = v[k];
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    const name = cleanHostname(e.v).trim();
    if (!name) continue;
    const miss = numOrNull(e.miss);
    o[k] = { v: name, at: numOrNull(e.at) ?? 0, miss: miss != null && miss > 0 ? Math.min(Math.floor(miss), NAME_MISS_MAX) : 0 };
  }
  return Object.keys(o).length ? o : null;
}
/**
 * 이번 보고(h — cleanAliveHost 결과)로 방식별 이름을 갱신한다(순수). 물어본 방식이 답했으면 새 값(miss 0), 물었는데 답이 없으면
 *   이름은 두고 miss+1(NAME_MISS_MAX 에 닿으면 지운다), **묻지 않았으면 지운다**(그 방식을 끈 에이전트 — 더는 확인하지 않는 이름을
 *   지금 이름처럼 두지 않는다. v2.990 까지 역DNS 를 끄면 hostname 이 바로 비던 것과 같은 방향). 옛 엣지(tried 없음)는 역DNS 만 물은 것으로 본다.
 *   같은 방식이 전과 다른 이름을 답하면 renames 에 싣는다(대소문자만 다르면 이름 변경이 아니다).
 * @returns {{ names: object|null, renames: Array<{src:string, from:string, to:string}>, nbAnswered: boolean, nbDropped: boolean }}
 */
export function mergeNames(prevNames, h, ts) {
  const tried = h.tried ?? ['dns'];
  const got = h.names || (h.tried == null && h.hostname ? { dns: h.hostname } : {});
  const out = {}; const renames = [];
  let nbDropped = false;
  for (const k of NAME_METHODS) {
    const p = prevNames && prevNames[k] ? prevNames[k] : null;
    const v = got[k] || '';
    if (tried.includes(k)) {
      if (v) {
        out[k] = { v, at: ts, miss: 0 };
        if (p?.v && p.v.toLowerCase() !== v.toLowerCase()) renames.push({ src: k, from: p.v, to: v });
      } else if (p) {
        const miss = (p.miss || 0) + 1;
        if (miss < NAME_MISS_MAX) out[k] = { ...p, miss };
        else if (k === 'netbios') nbDropped = true;
      }
    } else if (p && k === 'netbios') nbDropped = true;
  }
  return { names: Object.keys(out).length ? out : null, renames, nbAnswered: tried.includes('netbios') && !!got.netbios, nbDropped };
}
/** 대장 재계산이 필요한 이름 변화의 지문 — 이름 · '지난 스캔 무응답' 여부 · 물어본 방식 · NetBIOS 그룹/MAC. 확인 시각 · miss 횟수(1→2)는 넣지 않는다. */
function nameSig(e) {
  if (!e) return '';
  const n = e.names || {};
  return `${NAME_METHODS.map((k) => (n[k] ? `${n[k].v}${n[k].miss > 0 ? '~' : ''}` : '')).join('|')}|${(e.tried || ['?']).join(',')}|${e.nbGroup || ''}|${e.mac || ''}`
    + `|${e.arp?.v || ''}${e.arp?.miss > 0 ? '~' : ''}`   // v2.999: ARP MAC · '지난 스캔 표에 없음' 표지(확인 시각 · miss 1→2 는 넣지 않는다)
    + `|${dnsFwdSig(e.dnsFwd)}`;   // v3.2.0: 정방향 확인 판정 · 다른 IP(확인 시각은 넣지 않는다 — 기억을 다시 쓴 스캔마다 대장을 다시 만들지 않게)
  // v3.1.0: 이어 본 횟수(arp.n)는 넣지 않는다 — 대장의 '충돌 의심' 은 conflictState 리비전(ipamRevKey |c)이 따로 무효화한다(스캔마다 재계산하지 않게).
}
// v2.999: 표시 MAC → 그 MAC 의 IP 들(IP 상세 창 '같은 MAC 의 다른 IP' — 요청마다 결과 전량을 훑지 않게). 갱신 지점은 _agentCount 와 같다:
//   로드 정제 · mergeScanResults(항목 교체) · pruneScanResults(삭제). results 를 다른 곳에서 고치면 여기도 함께.
const _macIps = new Map();
function indexMac(ip, before, after) {
  const a = before ? entryMac(before).mac : '';
  const b = after ? entryMac(after).mac : '';
  if (a === b) return;
  if (a) { const set = _macIps.get(a); if (set) { set.delete(ip); if (!set.size) _macIps.delete(a); } }
  if (b) { let set = _macIps.get(b); if (!set) { set = new Set(); _macIps.set(b, set); } set.add(ip); }
}
/** 그 MAC 을 표시 MAC 으로 가진 IP 수(대장 · 상세 — O(1)). */
export function macIpCount(mac) { const set = mac ? _macIps.get(mac) : null; return set ? set.size : 0; }
// v2.639(감사 I2): 결과에 나오는 에이전트 이름 → IP 수. 데이터센터 귀속 판정(scanDatacenterSource)이 '결과에 나오는 에이전트
//   집합' 을 매번 26만 개를 훑어 모으던 것을(실측 약 150ms) 적재·정리 시점에 유지한다. 갱신 지점은 셋뿐이다 — 로드 정제·
//   mergeScanResults(새 IP·에이전트 교체)·pruneScanResults(삭제). results 를 다른 곳에서 고치면 여기도 함께.
const _agentCount = new Map();
// v2.733(점검 3회차 C6-02 — 재현): 결과의 lastSeen 최댓값. scanInfo()(IP 스캔 '상태'·'설정' 화면이 **2초마다** 부른다)가 이 값 하나를 위해
//   결과 전량(상한 262,144)을 Object.values 로 훑었다(20만 p50 약 200ms). 적재·정리 시점에 유지한다 — 갱신 지점은 _agentCount 와 같다:
//   로드 정제 · mergeScanResults(새 IP·덮어쓰기·부분 결과의 마지막 확인 전진) · pruneScanResults(남은 항목으로 다시 계산 — 관리 IP 는 오래돼도 남으므로
//   '지운 것이 최댓값이면 0' 은 틀린다). ⚠ scanRev() 로 기억하면 틀린다 — lastSeen 만 전진한 보고는 scanRev 를 올리지 않는다.
//   비교는 예전 훑기와 같은 `(lastSeen || 0) > 현재` 다(값이 같다 — 테스트가 옛 훑기와 대조한다). results 를 다른 곳에서 고치면 여기도 함께.
let _maxSeen = 0;
function noteSeen(v) { const x = v || 0; if (x > _maxSeen) _maxSeen = x; }
function bumpAgent(agent, d) {
  const k = agent || LOCAL;
  const n = (_agentCount.get(k) || 0) + d;
  if (n > 0) _agentCount.set(k, n); else _agentCount.delete(k);
}
// v2.771(점검 R6-F2-3 — 재현): 키는 정규형(canonIp)이다. 예전에는 원문 키라 엣지가 보낸 '010.1.1.5' 가 '10.1.1.5' 와 별도 행이 되어
//   원장 known(정규형 VM IP)과 맞지 않는 '(네트워크 스캔)' 미등록 장비로 보이고 override(정규 키)도 붙지 않았다. 이미 저장된 비정규 키는
//   로드에서 정규 키로 합친다(같은 IP 가 둘이면 마지막 확인이 늦은 쪽). 카운터(_agentCount·_maxSeen)는 합친 뒤의 항목으로 센다.
/**
 * v2.991: 저장 항목 하나 — 방식별 이름이 있으면 표시 이름(hostname)을 거기서 다시 고른다. 옛 파일(names 없음)의 hostname 은
 *   역DNS 이름이다(v2.990 까지 스캔은 역DNS 만 했다 — scan.js) — 그대로 dns 이름으로 옮긴다. nbGroup · mac · tried 는 있을 때만 싣는다.
 */
function storedEntry(base, names, tried, arp = null) {
  const nm = names || (base.hostname ? { dns: { v: base.hostname, at: base.lastSeen || 0, miss: 0 } } : null);
  const e = { ip: base.ip, openPorts: base.openPorts, services: base.services, hostname: nm ? displayName(nm).name : '', lastSeen: base.lastSeen, agent: base.agent };
  if (nm) e.names = nm;
  if (tried) e.tried = tried;
  if (nm?.netbios && base.nbGroup) e.nbGroup = base.nbGroup;
  if (nm?.netbios && base.mac) e.mac = base.mac;
  if (base.fwdName) e.fwdName = base.fwdName;   // v2.993: 저장본의 정방향 DNS 이름(cleanAliveHost 가 정제)
  if (arp) e.arp = arp;                          // v2.999: ARP MAC { v, at, miss }
  if (base.dnsFwd && nm?.dns) e.dnsFwd = base.dnsFwd;   // v3.2.0: 역DNS 이름의 정방향 확인(cleanDnsFwd 가 정제)
  return e;
}
function cleanStoredResults(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, r] of Object.entries(raw)) {
    if (!r || typeof r !== 'object' || !isIpv4(k)) continue;
    const ip = canonIp(k);
    if (!ip) continue;
    const lastSeen = numOrNull(r.lastSeen) ?? 0;
    const e = storedEntry({ ...cleanAliveHost({ ...r, ip, names: undefined, tried: undefined }), lastSeen, agent: typeof r.agent === 'string' ? r.agent : LOCAL, dnsFwd: cleanDnsFwd(r.dnsFwd) },
      cleanStoredNames(r.names), cleanTried(r.tried), cleanStoredArp(r.arp));
    const prev = Object.prototype.hasOwnProperty.call(out, ip) ? out[ip] : null;
    if (prev && prev.lastSeen >= e.lastSeen) continue;
    out[ip] = e;
  }
  for (const e of Object.values(out)) {
    bumpAgent(e.agent, 1);
    noteSeen(e.lastSeen); // v2.733 C6-02
    indexMac(e.ip, null, e); // v2.999
  }
  return out;
}
let results = cleanStoredResults(readJson(RES, {}));
_resultCount = Object.keys(results).length;
registerStore(RES, () => results, true);
ensureExitFlush();

let scanRevN = 0; // 스캔 결과/이력 변경 리비전(대장 캐시 무효화 키)
export function scanRev() { return scanRevN; }
export function getScanResults() { return results; }
const cmpScanIp = (a, b) => (a.ip < b.ip ? -1 : 1);
export function scanResultList() { return Object.values(results).sort(cmpScanIp); }
/**
 * v2.991: 한 IP 의 스캔 결과(IP 상세 창 — 방식별 이름 · 확인 시각 · 연속 무응답 · NetBIOS 그룹/MAC · 물어본 방식). 없으면 null.
 *   자기 속성만 본다. 새 객체를 돌려준다(저장 객체를 응답으로 내보내지 않는다).
 */
export function scanDetailOf(ip) {
  if (typeof ip !== 'string' || !Object.prototype.hasOwnProperty.call(results, ip)) return null;
  const r = results[ip];
  if (!r || typeof r !== 'object') return null;
  const names = {};
  for (const k of NAME_METHODS) if (r.names?.[k]) names[k] = { ...r.names[k] };
  // display · alt 는 서버 판정(hostNames.js) 그대로 — 화면이 우선순위 · '이름 다름' 을 다시 판정하지 않게(판정 코어는 하나).
  return { ip: r.ip, hostname: r.hostname || '', names, display: displayName(names), alt: nameMismatch(names), tried: Array.isArray(r.tried) ? [...r.tried] : null,
    nbGroup: r.nbGroup || '', mac: r.mac || '', openPorts: [...(r.openPorts || [])], services: [...(r.services || [])], lastSeen: r.lastSeen || null,
    agent: r.agent || LOCAL, nameMissMax: NAME_MISS_MAX, hw: macDetailOf(r), ...(r.dnsFwd ? { dnsFwd: { ...r.dnsFwd, ...(r.dnsFwd.addrs ? { addrs: [...r.dnsFwd.addrs] } : {}) } } : {}) };
}
/**
 * v2.999: IP 상세 창의 'MAC · 제조사' 묶음. 표시 MAC(ARP > NetBIOS) · 제조사 · 종류 · ARP 확인 시각 · 지난 스캔 표에 없었는가 · NetBIOS MAC(ARP 와 다를 때만 —
 *   여러 NIC 의 Windows 는 다른 NIC 의 MAC 을 답한다, 보드 ⑥-6) · 같은 MAC 의 다른 IP(상한 SAME_MAC_LIST). MAC 이 없으면 null.
 *   MAC 이력(이력 항목의 macs)은 /tools/ipam/history 의 history 가 이미 싣는다.
 */
const SAME_MAC_LIST = 20;
function macDetailOf(r) {
  const em = entryMac(r);
  // MAC 이력(최근이 먼저) — 지금 MAC 이 지워졌어도(표에 3회 없었음) 이력은 보인다.
  const h = Object.prototype.hasOwnProperty.call(history, r.ip) ? history[r.ip] : null;
  const hist = (Array.isArray(h?.macs) ? h.macs : []).filter((x) => x && typeof x.mac === 'string').slice(-MAX_MACS).reverse()
    .map((x) => { const i = macInfo(x.mac); return { mac: x.mac, first: numOrNull(x.first), last: numOrNull(x.last), vendor: i?.vendor || null, kind: i?.kind || null, ...(i?.platform ? { platform: i.platform } : {}) }; });
  if (!em.mac) return hist.length ? { mac: '', src: null, history: hist } : null;
  const info = macInfo(em.mac) || { vendor: null, kind: null };
  const set = _macIps.get(em.mac);
  const others = set ? [...set].filter((x) => x !== r.ip) : [];
  others.sort((a, b) => (ipToNum(a) ?? 0) - (ipToNum(b) ?? 0));
  const arp = r.arp && r.arp.v ? r.arp : null;
  return {
    mac: em.mac, src: em.src, vendor: info.vendor || null, kind: info.kind || null, ...(info.platform ? { platform: info.platform } : {}),
    arpAt: arp ? (arp.at || null) : null, arpMiss: arp ? (arp.miss || 0) : 0,
    // 마지막 완료 스캔이 이 MAC 을 다시 보지 못했다(표에 없었음 · 볼 수 없는 에이전트 · 옛 엣지) — 화면이 확인 시각을 함께 보인다.
    stale: !!arp && ((arp.miss || 0) > 0 || (arp.at || 0) < (r.lastSeen || 0)),
    nbMac: r.mac && arp && r.mac !== arp.v ? r.mac : '',
    sameMac: { total: others.length, ips: others.slice(0, SAME_MAC_LIST) },
    history: hist,
  };
}
/** 스캔 결과 IP 수(세지 않는다 — 적재·정리 때 유지하는 값). v2.731: 원장 동기화가 동기/양보 경로를 고를 때 쓴다. */
export function scanResultCount() { return _resultCount; }
/**
 * v2.731(점검 A6-02): `scanResultList()` 와 **같은 순서**를 시간 기준으로 양보하며 만든다 — 26만 개를 한 번에 정렬하면
 *   그 한 번이 수백 ms 다(20만 개 270~330ms 실측). 조각(8,192개)마다 정렬하고 인접 조각끼리 병합한다. 결과 객체의 ip 는 키라
 *   유일하므로 정렬 결과가 하나뿐이다 — 조각 정렬 + 병합과 한 번 정렬의 결과가 같다(테스트가 대조한다).
 *   목록은 시작 시점의 키로 만들고 값은 읽는 순간의 객체다(양보 사이 바뀐 내용은 scanRev 가 오르므로 호출부가 결과를 버린다 —
 *   ledger.js buildIpamRowsAsync. lastSeen 만 바뀐 객체는 더 새 값으로 들어간다).
 * @param {() => Promise<boolean>} maybeYield util/timeSlice.js createYielder
 * @param {() => boolean} [isCancelled] 참이면 중간에 멈추고 null
 * @returns {Promise<object[]|null>}
 */
export async function scanResultListAsync(maybeYield, isCancelled = () => false) {
  // Object.values(결과) 한 번은 20만 개에서 130~144ms 다(Object.keys 는 약 50ms) — 키만 한 번에 받고 값은 조각마다 읽는다.
  //   그 사이 바뀐 항목은 그때 객체(지운 키는 건너뛴다) — 변경이 없으면 Object.values 와 같은 목록이다.
  const keys = Object.keys(results);
  const vals = [];
  for (let i = 0; i < keys.length; i++) {
    const v = results[keys[i]];
    if (v) vals.push(v);
    if ((i & 4095) === 4095 && (await maybeYield()) && isCancelled()) return null;
  }
  const CH = 8192;
  let runs = [];
  for (let i = 0; i < vals.length; i += CH) {
    runs.push(vals.slice(i, i + CH).sort(cmpScanIp));
    if ((await maybeYield()) && isCancelled()) return null;
  }
  while (runs.length > 1) {
    const next = [];
    for (let i = 0; i < runs.length; i += 2) {
      if (i + 1 >= runs.length) { next.push(runs[i]); continue; }
      const a = runs[i]; const b = runs[i + 1]; const m = new Array(a.length + b.length);
      let x = 0; let y = 0; let k = 0;
      while (x < a.length && y < b.length) {
        m[k++] = cmpScanIp(a[x], b[y]) > 0 ? b[y++] : a[x++]; // 같은 키는 없다(ip = 키) — 그래도 왼쪽을 먼저(안정)
        if ((k & 4095) === 0 && (await maybeYield()) && isCancelled()) return null;
      }
      while (x < a.length) m[k++] = a[x++];
      while (y < b.length) m[k++] = b[y++];
      next.push(m);
      if ((await maybeYield()) && isCancelled()) return null;
    }
    runs = next;
  }
  return runs[0] || [];
}
/** 스캔 결과에 나오는 에이전트 이름 목록(정렬 없음 · O(에이전트 수)). 결과가 0건인 이름은 없다. */
export function scanResultAgents() { return [..._agentCount.keys()]; }

const sameList = (a, b) => { const x = a || [], y = b || []; return x.length === y.length && x.every((v, i) => v === y[i]); };

/**
 * @param {object} [opts]
 * @param {boolean} [opts.seenOnly] v2.733(C1-02): **부분 결과**(시한에 걸린 스캔이 그때까지 찾은 생존 IP) — 이미 있는 IP 는 마지막 확인
 *   시각만 갱신한다(포트·서비스·호스트명·소유 에이전트는 완료된 스캔이 정한다 — 부분 결과에는 호스트명이 없다). 새 IP 는 그대로 넣는다
 *   (관측이다). 해제 판정 근거(완료 여부)는 이것이 아니라 recordAgentReport/recordAgentIncomplete 가 정한다.
 * @returns {{merged:number, capped:number}} 병합한 IP 수 · 전체 상한(MAX_SCAN_IPS)으로 받지 않은 새 IP 수
 */
export function mergeScanResults(alive, ts = Date.now(), agent = LOCAL, opts = {}) {
  if (isDemoAgentName(agent)) _demoHistMaybe = true;   // v3.76.0: 데모 엣지가 이력을 만들었을 수 있다(purgeDemoScan 이 이력을 훑을지)
  const seenOnly = opts?.seenOnly === true;
  // v3.1.0: 스캔이 본 변화(설계 ipam-alerts-mac-dns ① — 변화 기록 · 알림). 부분 결과(시한에 걸린 스캔)는 비교하지 않는다(보드 ③-4).
  const changes = seenOnly ? null : [];
  let baseCheck = null;   // 새 IP 의 기준선 판정 — 처음 새 IP 를 볼 때 한 번 만든다(에이전트 대역 컴파일)
  let changed = false;
  let resContent = false; let resWritten = false; // v2.731 A6-01: 결과 파일을 쓸 일이 있는가 · 그것이 내용 변화인가(lastSeen 만이면 긴 디바운스)
  let n = 0; let merged = 0; let capped = 0; const histCappedBefore = _histCapped;
  for (const raw of alive) {
    if (n++ >= MAX_MERGE) break;                 // 대량 주입 상한
    if (!raw || typeof raw !== 'object' || !isIpv4(raw.ip)) continue; // 잘못된/오염 IP 키 차단(__proto__, 333.0.0.0 등)
    // v2.771(점검 R6-F2-3): 키는 정규형 — 엣지가 보낸 비정규 표기('010.1.1.5')를 그대로 키로 쓰면 같은 IP 가 별도 행이 된다. 정규화 실패는 버린다.
    const ip = canonIp(raw.ip);
    if (!ip) continue;
    const h = cleanAliveHost({ ...raw, ip });   // v2.601 CEN2601-01: 아는 필드·타입만
    const prev = results[h.ip];
    // v2.603 CEN2603-02: 새 IP 는 결과 전체 상한 안에서만 받는다. 이력은 따로 상한(MAX_HIST_IPS)을 두고 넘치면 **이력 항목만** 만들지 않는다
    //   (이력은 1년 보존이라 결과 prune 뒤에도 남는다 — 이력 상한으로 결과를 막으면 IP 가 바뀐 대역이 1년 동안 안 들어온다).
    if (!prev && _resultCount >= MAX_SCAN_IPS) { capped++; continue; }
    if (!prev) _resultCount++;
    merged++;
    if (seenOnly && prev) {
      // v2.733 C1-02: 부분 결과 — 마지막 확인 시각만. 소유 에이전트도 바꾸지 않는다(이력 항목의 것을 그대로 넘긴다).
      if (ts > (prev.lastSeen || 0)) { prev.lastSeen = ts; resWritten = true; noteSeen(ts); }
      recordSeen(h, ts, history[h.ip]?.agent || prev.agent || agent);
      continue;
    }
    // 분산 멀티에이전트: 더 오래된(stale) 보고가 최신 관측을 덮어쓰지 않게 한다.
    if (prev && (prev.lastSeen || 0) > ts) { recordSeen(h, ts, agent); continue; }
    // v2.991: 방식별 이름 갱신(mergeNames — 답 없음은 miss 로 세고 바로 지우지 않는다) · NetBIOS 그룹/MAC 은 NetBIOS 가 답했을 때만 바꾼다.
    const mn = mergeNames(prev?.names || null, h, ts);
    const next = { ip: h.ip, openPorts: h.openPorts, services: h.services, hostname: mn.names ? displayName(mn.names).name : '', lastSeen: ts, agent };
    if (mn.names) next.names = mn.names;
    // 옛 엣지(tried 없음)의 보고는 물어본 방식을 '모름' 으로 둔다 — 이전 보고의 tried 를 남기면 IP 상세 창이 묻지 않은 방식을 '응답 없음' 으로 보인다.
    if (h.tried) next.tried = h.tried;
    const nbGroup = mn.nbAnswered ? h.nbGroup : (mn.nbDropped ? '' : (prev?.nbGroup || ''));
    const mac = mn.nbAnswered ? h.mac : (mn.nbDropped ? '' : (prev?.mac || ''));
    if (nbGroup && next.names?.netbios) next.nbGroup = nbGroup;
    if (mac && next.names?.netbios) next.mac = mac;
    if (h.fwdName) next.fwdName = h.fwdName;   // v2.993: 정방향 DNS 이름(이번 보고에 있을 때만 — 묻지 않은 보고는 칸이 빈다)
    // v3.2.0: 역DNS 이름의 정방향 확인 — 이번 보고에 있을 때만(옛 엣지 · 확인 끔 · 역DNS 이름 없음은 칸이 빈다). 이름이 지난 스캔에서 남은 값(miss)이면 그 결과도 두지 않는다.
    if (h.dnsFwd && next.names?.dns && !(next.names.dns.miss > 0)) next.dnsFwd = h.dnsFwd;
    const ma = mergeArp(prev?.arp || null, h, ts);   // v2.999: ARP MAC(볼 수 없었던 보고는 지난 값을 그대로 — mergeArp 머리말)
    if (ma.arp) next.arp = ma.arp;
    // 실제 내용(포트/서비스/호스트명/에이전트) 변화가 있을 때만 리비전을 올린다(불필요한 대장 재계산 방지).
    if (!prev || !sameList(prev.openPorts, next.openPorts) || !sameList(prev.services, next.services)
      || (prev.hostname || '') !== next.hostname || prev.agent !== agent || nameSig(prev) !== nameSig(next) || (prev.fwdName || '') !== (next.fwdName || '')) { changed = true; resContent = true; }
    if (!prev) bumpAgent(agent, 1); else if (prev.agent !== agent) { bumpAgent(prev.agent, -1); bumpAgent(agent, 1); } // v2.639 I2
    indexMac(h.ip, prev, next); // v2.999
    results[h.ip] = next;
    noteSeen(ts); // v2.733 C6-02
    resWritten = true;
    const hPrev = Object.prototype.hasOwnProperty.call(history, h.ip) ? history[h.ip] : null;
    const wasUp = hPrev?.status === 'up';   // v3.1.0: 사용 시작(새 IP · 해제 뒤 다시 응답) 판정 — recordSeen 이 바꾸기 전에 본다
    const flapTo = ma.changed ? macSeenBefore(hPrev, ma.changed.to) : false;   // v3.1.0: 예전에 본 MAC 으로 되돌아감(이중화 의심)
    recordSeen({ ...h, hostname: next.hostname }, ts, agent); // IP 사용 이력(온라인 전환) 갱신
    if (mn.renames.length) noteRenames(h.ip, mn.renames, ts, agent);
    if (h.arpMac) noteMac(h.ip, h.arpMac, ts, agent);   // v2.999: MAC 이력(스캐너 이웃 표에서 본 값만 — NetBIOS 가 말한 MAC 은 넣지 않는다)
    if (changes) {
      if (!hPrev) {
        if (!baseCheck) baseCheck = baselineChecker(agent);
        if (baseCheck(h.ip)) changes.push({ type: 'new-ip', ip: h.ip, services: h.services.slice(0, 6), ...(next.arp ? { mac: next.arp.v } : {}) });
      }
      if (!wasUp) { const st = mgmtStatusOf(h.ip); if (st === 'reserved' || st === 'deprecated') changes.push({ type: 'reserved-up', ip: h.ip, status: st, services: h.services.slice(0, 6) }); }
      for (const r of mn.renames) changes.push({ type: 'rename', ip: h.ip, src: r.src, from: r.from, to: r.to });
      if (ma.changed) changes.push({ type: 'mac-change', ip: h.ip, from: ma.changed.from, to: ma.changed.to, ...(flapTo ? { flap: true } : {}) });
      const dm = dnsMismatchChange(prev, next);   // v3.2.0: DNS 불일치(기록만)
      if (dm) changes.push({ ip: h.ip, ...dm });
    }
  }
  if (changes && changes.length) emitScanChanges({ agent, ts, changes });
  if (histDirty) changed = true; // up/down 전이·신규 이력도 대장(usageStatus/firstSeen)에 영향
  // v2.731 A6-01: 결과가 바뀌지 않은 보고(살아 있는 IP 0개·전부 더 오래된 보고)는 쓰지 않는다. lastSeen 만 바뀌었으면 긴 디바운스.
  if (resWritten) scheduleWrite(RES, !resContent);   // 디바운스 + 비동기 조각 쓰기(위 '디바운스 원자적 쓰기' 머리말)
  persistHist();
  if (changed) scanRevN++;
  if (_histCapped > histCappedBefore) console.warn(`[ipam] IP 사용 이력 상한(${MAX_HIST_IPS}개) — 새 이력 ${_histCapped - histCappedBefore}개를 만들지 않았습니다(스캔 결과는 받았습니다)`);
  if (capped) console.warn(`[ipam] 스캔 결과 전체 상한(${MAX_SCAN_IPS}개) — ${agent} 보고의 새 IP ${capped}개를 받지 않았습니다(IPAM_SCAN_RESULTS_MAX)`);
  return { merged, capped };
}


// ---- v3.1.0: 스캔이 본 변화(설계 docs/design/ipam-alerts-mac-dns ①) ---------------------------------
// 보고 하나(mergeScanResults 한 번)마다 { agent, ts, changes:[{type, ip, …}] } 를 구독자에게 준다(ipam/changeNotify.js — 기록 · 알림 묶음).
//   이 모듈은 알림을 모른다(의존 방향: changeNotify → scanStore). 구독자는 미뤄서 돈다(setImmediate — 병합을 막지 않는다).
//   종류: new-ip(처음 응답 — 그 대역 줄의 첫 완료 스캔이 끝난 뒤에만 · vCenter 가 아는 IP 인지는 구독자가 스냅샷으로 거른다) ·
//   reserved-up(관리상태 예약 · 폐기 IP 가 응답 시작) · rename(같은 방식이 다른 이름) · mac-change(같은 IP 의 ARP MAC 이 바뀜 — flap 은 예전 MAC 으로 되돌아감).
//   기준선(baseline): 그 줄의 완료 스캔이 처음 끝나면 recordAgentReport 가 표시하고 { type:'baseline', spec } 를 낸다.
const _changeListeners = new Set();
export function onScanChanges(fn) { if (typeof fn === 'function') _changeListeners.add(fn); return () => _changeListeners.delete(fn); }
function emitScanChanges(batch) {
  for (const fn of _changeListeners) setImmediate(() => { try { const r = fn(batch); if (r?.catch) r.catch(() => {}); } catch { /* 구독자 오류는 병합과 무관 */ } });
}
/** 그 IP 의 관리상태(IP 지정 > 대역 정책 — 전역 정책만: 스캔 IP 는 vCenter 귀속이 없다). 없으면 ''. */
function mgmtStatusOf(ip) {
  const ov = getOverrides();
  const o = Object.prototype.hasOwnProperty.call(ov, ip) ? ov[ip] : null;
  if (o && o.status) return o.status;
  const p = findPolicy(ipToNum(ip), '');
  return p?.status || '';
}
/**
 * v3.2.0: DNS 불일치 변화(순수) — 같은 역DNS 이름의 정방향 결과가 **알던 판정에서** 다른 IP · 정방향 없음으로 바뀐 경우만(판정 · 다른 IP 목록이 달라짐).
 *   지난 결과가 없거나(처음 확인 · 옛 엣지 · 확인 끔) 확인 못 함(unknown)이면 변화가 아니다(보지 못한 것은 변화가 아니다) · 이름이 바뀌었으면 rename 이 말한다.
 *   지금 어긋난 IP 전부는 추천 › DNS 정합성 카드가 보인다(첫 확인에서 쏟아지는 기록을 만들지 않는다).
 */
export function dnsMismatchChange(prev, next) {
  const a = prev?.dnsFwd; const b = next?.dnsFwd;
  if (!a || !b || a.v === 'unknown' || (b.v !== 'other' && b.v !== 'none')) return null;
  const pn = prev?.names?.dns?.v; const nn = next?.names?.dns?.v;
  if (!pn || !nn || String(pn).toLowerCase() !== String(nn).toLowerCase()) return null;
  if (dnsFwdSig(a) === dnsFwdSig(b)) return null;
  return { type: 'dns-mismatch', name: nn, status: b.v, from: a.v, ...(b.addrs ? { addrs: [...b.addrs] } : {}) };
}
/** MAC 이력에 그 MAC 이 이미 있었는가(마지막 줄 제외 — 지금 MAC 에서 바뀌는 것이므로). */
function macSeenBefore(h, mac) {
  const list = Array.isArray(h?.macs) ? h.macs : [];
  for (let i = 0; i < list.length - 1; i++) if (list[i]?.mac === mac) return true;
  return false;
}
// 기준선 — { 에이전트 키: { 대역 줄: 처음 완료한 시각 } }. 상태 파일(백업의 설정 변경 감시 대상이 아니다).
const BASE = path.join(config.configDir, 'ipam-change-baseline.json');
registerStateFile(BASE);
const baseKey = (a) => String(a || LOCAL).toLowerCase();   // 에이전트 이름은 대소문자 무시(설정 · 보고와 같은 규칙)
let baseline = (() => { const v = readJson(BASE, {}); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; })();
registerStore(BASE, () => baseline);
/*
 * 160회차(재현): 기준선 맵은 에이전트 이름을 **소문자로** 바꿔 키로 쓴다 — 자기 속성만 읽고 쓴다. 예전 `baseline[k]` 는 이름 ‘__PROTO__’(대문자 · 섞어 쓴 꼴)에서
 *   Object.prototype 을 '그 에이전트의 표시' 로 읽어, 완료 보고마다 대역 줄(‘10.0.0.0/24’ …)을 **Object.prototype 에 열거 속성으로** 써 넣었다(프로세스의 모든 객체가 그 키를 물려받는다).
 *   recordAgentReport 의 가드(25회차 F-10)는 글자 그대로의 ‘__proto__’ 만 막았다. 에이전트 이름 규칙(영숫자 · . _ -)은 그 이름을 받는다.
 */
const baseMarksOf = (k) => { const m = Object.prototype.hasOwnProperty.call(baseline, k) ? baseline[k] : null; return m && typeof m === 'object' && !Array.isArray(m) ? m : null; };
/** 그 에이전트의 대역 중 기준선이 잡힌 줄 안의 IP 인가 — 판정 함수를 돌려준다(대역은 한 번만 컴파일). */
function baselineChecker(agent) {
  const marks = baseMarksOf(baseKey(agent)) || {};
  const bounds = (loadScanSettings(agent)?.ranges || []).filter((spec) => marks[spec]).map(specToRange).filter(Boolean);
  if (!bounds.length) return () => false;
  return (ip) => { const n = ipToNum(ip); return n != null && bounds.some((r) => n >= r.lo && n <= r.hi); };
}
/** 완료 스캔 — 아직 기준선이 없는 그 에이전트의 대역 줄을 표시한다(새로 표시한 줄 목록). */
function markBaseline(agent, ts = Date.now()) {
  const k = baseKey(agent);
  let ranges = [];
  try { ranges = loadScanSettings(agent)?.ranges || []; } catch { return []; }
  const marks = baseMarksOf(k) || {};   // 160회차: 자기 속성만(위 머리말)
  const added = ranges.filter((spec) => typeof spec === 'string' && !Object.prototype.hasOwnProperty.call(marks, spec));
  if (!added.length) return added;
  for (const spec of added) Object.defineProperty(marks, spec, { value: ts, writable: true, enumerable: true, configurable: true });
  Object.defineProperty(baseline, k, { value: marks, writable: true, enumerable: true, configurable: true });   // ‘__proto__’ 대입은 원형을 바꾼다 — 자기 속성으로 둔다
  scheduleWrite(BASE);
  return added;
}
/** 테스트 · 진단 — 그 에이전트의 기준선 표시(사본). */
export function changeBaselineOf(agent = LOCAL) { return { ...(baseMarksOf(baseKey(agent)) || {}) }; }

// ---- IP 사용 이력 ----------------------------------------------------------
// 어떤 IP가 "사용 시작(up) → 미사용(down)"으로 바뀌는 전이를 기록해 대장에서 추이를 본다.
// up 전이: 스캔에서 새로 보이거나, down 이후 다시 보일 때 기록.
// down 전이: sweepReleases()가 일정 시간 미응답 IP를 '해제'로 마킹할 때 기록.
// v2.771(점검 R6-F2-3): 이력도 결과와 같은 정규 키로 합친다(옛 판본이 비정규 표기로 만든 항목). 정규화할 수 없는 키는 예전처럼 그대로 둔다
//   (이력 로드는 원래 정제하지 않았다 — 여기서 새로 버리는 것은 없다). 같은 IP 가 둘이면 마지막 확인이 늦은 쪽 + 이른 firstSeen.
function canonHistoryKeys(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, e] of Object.entries(raw)) {
    const ck = canonIp(k);
    if (!ck || ck === k || !e || typeof e !== 'object') { if (!Object.prototype.hasOwnProperty.call(out, k)) out[k] = e; continue; }
    const prev = Object.prototype.hasOwnProperty.call(out, ck) ? out[ck] : (Object.prototype.hasOwnProperty.call(raw, ck) ? raw[ck] : null);
    const moved = { ...e, ip: ck };
    if (!prev || typeof prev !== 'object') { out[ck] = moved; continue; }
    const keep = (numOrNull(prev.lastSeen) ?? 0) >= (numOrNull(moved.lastSeen) ?? 0) ? prev : moved;
    const fs0 = [numOrNull(prev.firstSeen), numOrNull(moved.firstSeen)].filter((x) => x != null);
    out[ck] = { ...keep, ip: ck, ...(fs0.length ? { firstSeen: Math.min(...fs0) } : {}) };
  }
  return out;
}
let history = canonHistoryKeys(readJson(HIST, {}) || {});
_histCount = Object.keys(history).length;
// 두 관심사를 분리한다:
//  histDirty      = 대장(ledger)에 영향 있는 이력 변화(신규 IP / up·down 전이) → scanRev 증가 유발.
//  histPersistDirty = 디스크 기록만 필요한 변화(안정 IP 의 lastSeen 전진) → scanRev 는 올리지 않는다.
// 겸용(과거)이면 lastSeen 전진마다 scanRev 가 올라 매 스캔 전 대장이 재계산된다(불필요한 부하 회귀).
let histDirty = false;
let histPersistDirty = false;
registerStore(HIST, () => history, true);

/*
 * v2.991: 같은 방식이 전과 다른 이름을 답했다 — 이력 항목의 `renames`(최근 MAX_RENAMES 건)에 남긴다. up/down 전이 목록(events)에
 *   섞지 않는다 — events 를 읽는 곳(해제 판정 · 사용 구간 · 네트워크 맵)은 up/down 만 있다고 가정한다. 이력 항목이 없으면(상한) 남기지 않는다.
 */
const MAX_RENAMES = 20;
/*
 * v2.999: MAC 이력 — 이력 항목의 `macs`(최근 MAX_MACS 개) = [{ mac, first, last, agent }]. 같은 MAC 이 이어지면 마지막 확인만 옮기고(디스크 기록만 —
 *   대장 재계산 없음), 다른 MAC 이 보이면 새 줄을 붙인다. ARP(스캐너 이웃 표)로 본 값만 넣는다 — 다음 묶음(변화 기록 · 'MAC 변경')의 근거라
 *   상대가 말한 값(NetBIOS)을 섞지 않는다. 이력 항목이 없으면(상한) 남기지 않는다. 오래된 보고(ts 가 마지막보다 이르면)는 넣지 않는다.
 */
export const MAX_MACS = 10;
function noteMac(ip, mac, ts, agent) {
  const e = history[ip];
  if (!e || typeof e !== 'object') return;
  const list = Array.isArray(e.macs) ? e.macs : [];
  const last = list[list.length - 1];
  if (last && last.mac === mac) {
    if (ts > (last.last || 0)) { last.last = ts; histPersistDirty = true; }
    return;
  }
  if (last && ts < (last.last || 0)) return;
  list.push({ mac, first: ts, last: ts, agent });
  e.macs = list.length > MAX_MACS ? list.slice(-MAX_MACS) : list;
  histPersistDirty = true;
}
function noteRenames(ip, renames, ts, agent) {
  const e = history[ip];
  if (!e || typeof e !== 'object') return;
  const list = Array.isArray(e.renames) ? e.renames : [];
  for (const r of renames) list.push({ ts, src: r.src, from: r.from, to: r.to, agent });
  e.renames = list.length > MAX_RENAMES ? list.slice(-MAX_RENAMES) : list;
  histDirty = true;
}

function pushEvent(entry, ev) {
  entry.events.push(ev);
  if (entry.events.length > MAX_EVENTS) entry.events.splice(0, entry.events.length - MAX_EVENTS);
}

function recordSeen(h, ts, agent) {
  const ip = h.ip;
  let e = history[ip];
  if (!e) {
    if (_histCount >= MAX_HIST_IPS) { _histCapped++; return; } // v2.603 CEN2603-02: 이력만 건너뛴다(결과는 받았다)
    _histCount++;
    e = history[ip] = { ip, firstSeen: ts, lastSeen: ts, status: 'up', agent, events: [] };
    pushEvent(e, { ts, type: 'up', hostname: h.hostname || '', ports: h.openPorts || [], agent });
    histDirty = true;
    return;
  }
  // 최신 관측만 반영 — stale(오래된) 보고가 lastSeen을 뒤로 돌려 IP가 조기 down 처리되지 않게 한다.
  // lastSeen 전진은 **디스크 기록만** 필요(histPersistDirty) — 안 켜면 안정(status='up') IP 의
  // 갱신된 lastSeen 이 디스크에 안 써져(persistHist 는 dirty 일 때만 기록), 재시작 후 오래된
  // lastSeen 으로 sweep 이 그 IP 를 가짜 down 처리한다. 단 내용 변화가 아니므로 histDirty(=scanRev)
  // 는 올리지 않는다(안 그러면 매 스캔 대장 재계산 — CLAUDE.md 불필요 재계산 방지 위반).
  if (ts > (e.lastSeen || 0)) { e.lastSeen = ts; e.agent = agent; histPersistDirty = true; }
  if (e.status !== 'up') {
    e.status = 'up';
    pushEvent(e, { ts, type: 'up', hostname: h.hostname || '', ports: h.openPorts || [], agent });
    histDirty = true;
  }
}

/*
 * v2.733(점검 3회차 C1-02 — v2.732 B4-02 가 만든 회귀): 해제 판정은 '마지막으로 본 시각' 만 봤다. 그런데 v2.732 부터 시한(SCAN_DEADLINE)을
 *   넘긴 스캔은 결과를 하나도 남기지 않아, 스캔이 매번 시한에 걸리는 대역은 **살아 있는 IP 가 3시간 뒤 전부 해제(down)** 로 바뀌었다(재현).
 *   보지 못한 것(관측 부재)을 '없어졌다'(부재의 관측)로 세면 안 된다 — 이제 소유 에이전트의 **완료된** 스캔이 해제 기준 시간 안에 없으면
 *   down 전환을 **보류**한다. 사유: `scan-incomplete`(마지막 시도가 미완료 — recordAgentIncomplete) / `no-recent-scan`(완료 보고가 기준 안에
 *   없다 — 스캔이 꺼졌거나 엣지가 보고하지 못한다).
 *   · 보류에는 시한이 있다(v2.601 '보류에는 반드시 시한'): 마지막 확인 + 기준 + max(기준, 24시간)이 지나면 down 으로 바꾸되 이벤트에
 *     `unverified:true` 와 사유를 남긴다(완료 스캔이 확인한 해제가 아니다). 영원히 보류하면 진짜 반납된 IP 를 영영 해제하지 못한다.
 *   · 완료된 스캔이 기준 안에 있으면 예전과 같다(그 스캔이 그 IP 를 보지 못했다 = 부재의 관측).
 *   · 보류 개수·사유·시한은 releaseHoldStatus() → 스캔 상태 응답(scanStatus().releaseHold) → 화면(IpamScanStatus.jsx)이 말한다.
 */
/** 보류 시한에 더하는 최소 여유(24시간) — 시한 = 기준 + max(기준, 이 값). */
export const RELEASE_HOLD_MIN_EXTRA_MS = 24 * 3_600_000;
/** 해제 기준(idleMs)에 대한 보류 시한(ms) — 마지막 확인으로부터 이만큼 지나면 보류를 풀고 '미확인 해제' 로 기록한다. */
export function releaseHoldLimitMs(idleMs) {
  const n = Number(idleMs);
  return Number.isFinite(n) && n > 0 ? n + Math.max(n, RELEASE_HOLD_MIN_EXTRA_MS) : RELEASE_HOLD_MIN_EXTRA_MS;
}
const _holds = new Map();   // 에이전트 → 마지막 판정의 보류 요약(전체 sweep 은 통째로, { agent } sweep 은 그 에이전트만 바꾼다)
let _holdSweepAt = null;
let _expiredTotal = 0;      // 보류 시한이 지나 '미확인 해제' 로 바꾼 IP 수(프로세스 시작 이후 누적)
let _lastExpiredAt = null;
const _holdLogged = new Map(); // 에이전트 → 마지막으로 콘솔에 알린 보류 사유(같은 상태를 10분마다 다시 적지 않게)

/** 보고 기록 하나(정확히 같은 이름 → 대소문자만 다른 이름). 자기 속성만 본다. */
function reportOf(agent) {
  const name = String(agent || LOCAL);
  if (Object.prototype.hasOwnProperty.call(reports, name)) return reports[name];
  return agentValueOf(reports, name);
}
/** 그 에이전트의 마지막 완료 스캔 시각 · 그보다 새(또는 같은) 미완료 기록. */
function completionOf(agent) {
  const rep = reportOf(agent);
  if (!rep || typeof rep !== 'object') return { completedAt: null, incomplete: null };
  const at = numOrNull(rep.at);
  const completedAt = at != null && at > 0 ? at : null;
  const inc = rep.incomplete && typeof rep.incomplete === 'object' ? rep.incomplete : null;
  const incAt = numOrNull(inc?.at);
  const newer = inc && incAt != null && (completedAt == null || incAt >= completedAt);
  return { completedAt, incomplete: newer ? inc : null };
}

/**
 * 일정 시간(idleMs) 이상 응답이 없던 'up' IP를 '해제(down)'로 마킹한다.
 * opts.agent를 주면 그 에이전트가 마지막으로 보고한 IP만 대상으로 한다 — 중앙이 직접 스캔한
 * 로컬 대역만 down 처리하고, 원격 사이트 에이전트 소유 IP를 중앙 스캔이 오탐 down하지 않게 한다.
 * v2.733: 소유 에이전트의 완료된 스캔이 기준 안에 없으면 보류한다(위 머리말). 반환값은 예전처럼 바뀐 항목 수다(보류는 세지 않는다).
 */
export function sweepReleases(idleMs, opts = {}) {
  const now = typeof opts === 'number' ? opts : (opts.now || Date.now());
  const onlyAgent = typeof opts === 'object' ? opts.agent : undefined;
  // opts.idleMsByAgent(Map name→ms): 소유 에이전트별 임계 — 주기가 긴(최대 7일) 원격 에이전트의
  // IP를 로컬 주기 기준으로 일괄 판정하면 스캔 사이마다 가짜 down/up 플립이 생긴다.
  const byAgent = (typeof opts === 'object' && opts.idleMsByAgent instanceof Map) ? opts.idleMsByAgent : null;
  if ((!idleMs || idleMs <= 0) && !byAgent) return 0;
  let changed = 0;
  const isManaged = managedChecker(); // 루프 시작 시 1회 구성(O(N) 유지)
  const verdicts = new Map(); // 에이전트 → completionOf(한 sweep 에 에이전트당 1회 — O(N) 유지)
  const agg = new Map();      // 에이전트 → 이번 판정의 보류 요약
  for (const e of Object.values(history)) {
    const ag = e.agent || LOCAL;
    const owned = onlyAgent === undefined || ag === onlyAgent;
    const eff = byAgent ? (byAgent.get(ag) ?? idleMs) : idleMs;
    if (owned && e.status === 'up' && eff > 0 && (e.lastSeen || 0) < now - eff) {
      let v = verdicts.get(ag);
      if (!v) { v = completionOf(ag); verdicts.set(ag, v); }
      if (v.completedAt != null && v.completedAt >= now - eff) {
        // 기준 안에 완료된 스캔이 있다 — 그 스캔이 이 IP 를 보지 못했다(예전과 같은 해제).
        e.status = 'down';
        pushEvent(e, { ts: now, type: 'down' });
        changed++;
      } else {
        const reason = v.incomplete ? 'scan-incomplete' : 'no-recent-scan';
        const limit = releaseHoldLimitMs(eff);
        const seen = e.lastSeen || 0;
        let a = agg.get(ag);
        if (!a) {
          a = { agent: ag, held: 0, expired: 0, reason, idleMs: eff, holdLimitMs: limit, oldestSeen: null, lastCompletedAt: v.completedAt,
            incomplete: v.incomplete ? { at: numOrNull(v.incomplete.at), since: numOrNull(v.incomplete.since), streak: numOrNull(v.incomplete.streak), code: String(v.incomplete.code || ''), reason: String(v.incomplete.reason || '') } : null };
          agg.set(ag, a);
        }
        if (seen >= now - limit) {
          a.held++;
          if (a.oldestSeen == null || seen < a.oldestSeen) a.oldestSeen = seen;
        } else {
          // 보류 시한이 지났다 — 해제하되 완료 스캔이 확인한 해제가 아니라는 사실을 남긴다.
          e.status = 'down';
          pushEvent(e, { ts: now, type: 'down', unverified: true, reason });
          changed++;
          a.expired++;
        }
      }
    }
    // 아주 오래 안 보인 IP의 이력은 정리(무한 증식 방지). 단, 운영자가 관리(override/대역정책)하는
    // IP는 사용 추이를 계속 보존한다(관리 대상의 이력 손실 방지).
    if ((e.lastSeen || 0) < now - HISTORY_RETENTION_MS && !isManaged(e.ip)) { delete history[e.ip]; _histCount--; changed++; }
  }
  if (changed) { histDirty = true; persistHist(); scanRevN++; }
  recordHolds(agg, onlyAgent, now);
  return changed;
}

/** 이번 판정의 보류 요약을 상태에 반영하고, 새로 생긴 보류·시한 만료를 콘솔에 한 번 알린다(무음 실패 금지 — 같은 상태는 다시 적지 않는다). */
function recordHolds(agg, onlyAgent, now) {
  if (onlyAgent !== undefined) _holds.delete(onlyAgent); else _holds.clear();
  for (const a of agg.values()) {
    const base = a.oldestSeen;
    _holds.set(a.agent, {
      agent: a.agent, held: a.held, expired: a.expired, reason: a.reason, idleMs: a.idleMs, holdLimitMs: a.holdLimitMs,
      heldSince: base == null ? null : base + a.idleMs, holdUntil: base == null ? null : base + a.holdLimitMs,
      lastCompletedAt: a.lastCompletedAt, incomplete: a.incomplete,
    });
    if (a.expired) {
      _expiredTotal += a.expired; _lastExpiredAt = now;
      console.warn(`[ipam] 해제 판정 보류 시한이 지나 ${a.agent} 의 IP ${a.expired}개를 '미확인 해제' 로 기록했습니다(사유 ${a.reason} — 완료된 스캔이 확인한 해제가 아닙니다)`);
    }
    const key = a.held ? a.reason : '';
    if (a.held && _holdLogged.get(a.agent) !== key) {
      console.warn(`[ipam] 해제 판정 보류 — ${a.agent} 의 IP ${a.held}개(사유 ${a.reason}: ${a.reason === 'scan-incomplete' ? '마지막 스캔이 미완료' : '해제 기준 시간 안에 완료된 스캔 보고가 없음'}) · 보류 시한 ${Math.round(a.holdLimitMs / 3_600_000)}시간`);
    }
    _holdLogged.set(a.agent, key);
  }
  for (const k of [..._holdLogged.keys()]) if (!_holds.has(k) && (onlyAgent === undefined || k === onlyAgent)) _holdLogged.delete(k);
  _holdSweepAt = now;
}

/**
 * v2.733: 해제 판정 보류 현황(스캔 상태 응답 · 화면). held = 지금 보류 중인 IP 수, expired = 보류 시한이 지나 '미확인 해제' 로 바꾼 누적 수(프로세스 시작 이후).
 * @returns {{at:number|null, held:number, byReason:object, expired:number, lastExpiredAt:number|null, minExtraMs:number, agents:object[]}}
 */
export function releaseHoldStatus() {
  const agents = [..._holds.values()].sort((a, b) => String(a.agent).localeCompare(String(b.agent)));
  let held = 0; const byReason = {};
  for (const a of agents) { held += a.held; if (a.held) byReason[a.reason] = (byReason[a.reason] || 0) + a.held; }
  return { at: _holdSweepAt, held, byReason, expired: _expiredTotal, lastExpiredAt: _lastExpiredAt, minExtraMs: RELEASE_HOLD_MIN_EXTRA_MS, agents };
}

function persistHist() {
  if (!histDirty && !histPersistDirty) return; // ledger 변화 또는 lastSeen 전진 중 하나라도 있으면 기록
  const seenOnly = !histDirty; // v2.731 A6-01: lastSeen 전진만이면 긴 디바운스(재시작 해제 판정 임계는 최소 3시간)
  histDirty = false;
  histPersistDirty = false;
  scheduleWrite(HIST, seenOnly); // 디바운스 + 비동기 조각 쓰기
}

/** 한 IP의 사용 이력(없으면 null). */
export function getIpHistory(ip) { return history[ip] || null; }

/**
 * v2.731(점검 A6-02): 한 IP 의 이력 항목(살아 있는 객체 — 읽기 전용으로 쓸 것) 또는 null. 원장(ledger.js)이 행마다 이것을 본다 —
 *   예전에는 재구성마다 `getIpHistoryMap()` 으로 이력 맵 **전체**를 복사했다(20만 IP 300~540ms). 자기 속성만 본다(IP 가 아닌
 *   문자열 'constructor' 등이 Object.prototype 값을 이력으로 읽지 않게).
 */
export function ipHistoryEntry(ip) {
  if (typeof ip !== 'string' || !Object.prototype.hasOwnProperty.call(history, ip)) return null;
  const e = history[ip];
  return e && typeof e === 'object' ? e : null;
}

/** ip → { firstSeen, lastSeen, status } 요약 맵(대장 주석용). */
export function getIpHistoryMap() {
  const m = {};
  for (const e of Object.values(history)) m[e.ip] = { firstSeen: e.firstSeen, lastSeen: e.lastSeen, status: e.status };
  return m;
}

/** ip → { firstSeen, lastSeen, status, agent, events[] } 전체 맵(시간축 시각화용 — up/down 전이 시계열 포함). v2.639: 바깥 호출부 0건(netmap 은 getIpHistory 를 쓴다) — 내부 함수(export 를 뗐다). */
// eslint-disable-next-line no-unused-vars
function getAllHistoryEvents() {
  const m = {};
  for (const e of Object.values(history)) {
    m[e.ip] = { firstSeen: e.firstSeen, lastSeen: e.lastSeen, status: e.status, agent: e.agent || '', events: e.events || [] };
  }
  return m;
}

export function pruneScanResults(retentionDays) {
  if (!retentionDays) return;
  const cut = Date.now() - retentionDays * 86_400_000;
  let changed = false;
  const isManaged = managedChecker();
  // 관리(override/대역정책) IP의 스캔 결과는 보존(보존기간 초과여도 운영 가시성 유지).
  let maxLeft = 0; // v2.733 C6-02: 남은 항목의 lastSeen 최댓값(같은 훑기에서)
  for (const [ip, r] of Object.entries(results)) {
    if ((r.lastSeen || 0) < cut && !isManaged(ip)) { bumpAgent(r.agent, -1); indexMac(ip, r, null); delete results[ip]; _resultCount--; changed = true; }
    else if ((r.lastSeen || 0) > maxLeft) maxLeft = r.lastSeen || 0;
  }
  _maxSeen = maxLeft;
  if (changed) { scheduleWrite(RES); scanRevN++; }
}

export function scanInfo() {
  // v2.639 I2: 정렬(scanResultList) 없이 — 에이전트별 개수는 _agentCount(값은 예전과 같다).
  const byAgent = {};
  for (const [a, n] of _agentCount) byAgent[a] = n;
  // v2.733 C6-02: 마지막 관측은 적재·정리 때 유지한 값이다(위 _maxSeen 머리말) — 요청마다 결과 전량을 훑지 않는다.
  return { count: _resultCount, max: MAX_SCAN_IPS, historyMax: MAX_HIST_IPS, ...(_histCapped ? { historyCapped: _histCapped } : {}), lastSeen: _maxSeen || null, byAgent };
}

// ---- 에이전트별 보고 기록(마지막 보고 시각·스캔/응답 수) ----------------------
let reports = readJson(REP, {}) || {};
registerStore(REP, () => reports);

/*
 * 결정(56~75 남긴 것) 60: 보고 기록(reports)은 이름마다 항목이 생기고 상한이 없었다 — 공유(중앙) 토큰의 `/ip-scan-result` 는 본문의 agent 이름을
 *   그대로 쓰므로(개별 토큰은 배정 범위로 막힌다) 이름만 바꿔 보내면 항목이 끝없이 늘었다. 스캔 설정에 등록된 에이전트와 이 포탈(LOCAL)은
 *   언제나 받는다. 그 밖의 이름은 cvp-data 와 같은 판정(central/edgeRecord.js admitAgent — 자리가 없으면 가장 오래 조용한 이름을 내리고,
 *   모두 최근이면 새 이름을 받지 않는다)이고, 넘친 사실은 콘솔 · agentReportsCapStatus() 에 남긴다(조용히 버리지 않는다).
 */
export const AGENT_REPORTS_MAX = EDGE_MAX_AGENTS;
const _reportsCap = { refused: 0, evicted: 0, lastAt: null, lastName: '', lastAction: '' };
export function agentReportsCapStatus() { return { max: AGENT_REPORTS_MAX, ..._reportsCap }; }
const reportAt = (r) => Math.max(numOrNull(r?.at) ?? 0, numOrNull(r?.incomplete?.at) ?? 0);
/** 이 이름의 보고 항목을 새로 둘 수 있는가(이미 있으면 언제나 참). 반환 { ok, evicted? }. */
function admitReport(name, now = Date.now()) {
  if (name === LOCAL || Object.prototype.hasOwnProperty.call(reports, name)) return { ok: true };
  const lo = (k) => String(k).trim().toLowerCase();
  let configured;
  try { configured = new Set(Object.keys(loadAll().agents || {}).map(lo)); } catch { configured = new Set(); }
  if (configured.has(lo(name))) return { ok: true };
  // 상한은 설정에 없는 이름끼리만 센다 — 등록된 엣지 · LOCAL 의 기록은 내리지 않는다(끊김 알림이 기록을 잃지 않게).
  const view = new Map(Object.entries(reports).filter(([k]) => k !== LOCAL && !configured.has(lo(k))));
  const adm = admitAgent(view, name, { atOf: reportAt, now, maxAgents: AGENT_REPORTS_MAX });
  if (adm.evicted) {
    delete reports[adm.evicted];
    Object.assign(_reportsCap, { evicted: _reportsCap.evicted + 1, lastAt: now, lastName: capStr(adm.evicted, 64), lastAction: 'evicted' });
    console.warn(`[ipam] 스캔 보고 기록 상한(${AGENT_REPORTS_MAX}) — 오래 조용한 '${capStr(adm.evicted, 64)}' 기록을 내리고 '${capStr(name, 64)}' 를 받았습니다`);
  } else if (!adm.ok) {
    Object.assign(_reportsCap, { refused: _reportsCap.refused + 1, lastAt: now, lastName: capStr(name, 64), lastAction: 'refused' });
    console.warn(`[ipam] 스캔 보고 기록 상한(${AGENT_REPORTS_MAX}) — 새 이름 '${capStr(name, 64)}' 의 보고 기록을 남기지 않았습니다(설정에 없는 이름이 모두 최근 보고)`);
  }
  return adm;
}

/**
 * v2.991: 스캔 한 번의 호스트명 확인 요약 { tried:{dns,mdns,netbios}, found:{…}, named, alive } — 엣지 본문에서도 오므로 수치만 좁힌다.
 *   못 읽은 칸은 null(0 이 아니다). 객체가 아니면 null = '방식 보고 없음'(이전 버전 엣지).
 */
export function cleanNameStats(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const cnt = (x) => { const n = numOrNull(x); return n != null && n >= 0 ? Math.min(Math.floor(n), 10_000_000) : null; };
  const pick = (o) => { const r = {}; for (const k of NAME_METHODS) r[k] = cnt(o && typeof o === 'object' ? o[k] : null); return r; };
  const out = { tried: pick(v.tried), found: pick(v.found), named: cnt(v.named), alive: cnt(v.alive) };
  const mac = cleanMacStats(v.mac);   // v2.999: 이웃 표(ARP) 요약 — 없으면 칸을 두지 않는다(옛 엣지 = 'MAC 보고 없음')
  if (mac) out.mac = mac;
  const df = cleanDnsFwdStats(v.dnsFwd);   // v3.2.0: 역DNS 이름의 정방향 확인 요약 — 없으면 칸을 두지 않는다(옛 엣지 · 확인 끔)
  if (df) out.dnsFwd = df;
  return out;
}
const DNS_STOPS = ['budget', 'unreachable'];
/** v3.2.0: { names, reused, asked, match, other, none, unknown, stopped? } — 수는 numOrNull(못 읽음 null) · stopped 는 아는 값만. 객체가 아니면 null. */
export function cleanDnsFwdStats(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const cnt = (x) => { const n = numOrNull(x); return n != null && n >= 0 ? Math.min(Math.floor(n), 10_000_000) : null; };
  const out = {};
  for (const k of ['names', 'reused', 'asked', 'match', 'other', 'none', 'unknown']) out[k] = cnt(v[k]);
  if (DNS_STOPS.includes(v.stopped)) out.stopped = v.stopped;
  return out;
}
const MAC_REASONS = ['unsupported', 'unreadable', 'off'];
/** v2.999: { onLink, found, reason } — 수는 numOrNull(못 읽음 null) · reason 은 아는 값만(그 밖은 null). 객체가 아니면 null. */
export function cleanMacStats(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const cnt = (x) => { const n = numOrNull(x); return n != null && n >= 0 ? Math.min(Math.floor(n), 10_000_000) : null; };
  return { onLink: cnt(v.onLink), found: cnt(v.found), reason: MAC_REASONS.includes(v.reason) ? v.reason : null };
}

export function recordAgentReport(agent, { scanned = 0, alive = 0, durationMs = null, nameStats = null } = {}) {
  const name = agent || LOCAL;
  if (name === '__proto__') return { ok: false };   // 25회차 F-10: 형제 recordAgentIncomplete 와 같은 가드(평범한 객체 맵의 프로토타입을 바꾸지 않게)
  const adm = admitReport(name);   // 결정 60: 이름별 항목 상한 — 넘치면 기록하지 않는다(사실은 남긴다)
  if (!adm.ok) return { ok: false, refused: true };
  // v2.601 CEN2601-01: 엣지 본문의 수치를 그대로 저장하지 않는다(객체·문자열이 화면·이력으로 새지 않게).
  scanned = numOrNull(scanned); alive = numOrNull(alive); durationMs = numOrNull(durationMs);
  const ns = cleanNameStats(nameStats);
  reports[name] = { at: Date.now(), scanned, alive, ...(ns ? { nameStats: ns } : {}) };
  scheduleWrite(REP); // 디바운스 원자 기록(에이전트 보고 핫패스 비차단)
  // v3.1.0: 완료 스캔 — 그 에이전트 대역 줄의 기준선(첫 완료 스캔)을 잡는다. 이번 스캔의 새 IP 는 이미 병합 때 '기준선 전' 으로 판정됐다(알리지 않음).
  const added = markBaseline(name);
  if (added.length) emitScanChanges({ agent: name, ts: Date.now(), changes: added.map((spec) => ({ type: 'baseline', spec })) });
  recordRun({ agent: name, scanned, alive, durationMs, nameStats: ns }); // 완료된 스캔 이력에 추가
  return { ok: true, ...(adm.evicted ? { evicted: adm.evicted } : {}) };
}

/**
 * v2.733(C1-02): 스캔 미완료(시한 초과·실패) 기록. 마지막 **완료** 시각(at)·스캔/응답 수는 그대로 두고 `incomplete` 만 갱신한다 —
 *   다음 완료 보고(recordAgentReport)가 기록을 통째로 바꿔 이 표지를 지운다. 완료된 스캔 이력(recordRun)에는 넣지 않는다.
 *   since = 연속 미완료가 시작된 시각, streak = 연속 횟수. 엣지가 보낸 값도 들어오므로 글자·수치를 좁힌다.
 * @returns {object|null} 기록한 incomplete(이름이 쓸 수 없는 값이면 null)
 */
export function recordAgentIncomplete(agent, { code = 'error', reason = '', durationMs = null, partial = null, done = null, total = null, at = null } = {}) {
  const name = String(agent || LOCAL);
  if (name === '__proto__') return null; // 평범한 객체 맵 — 프로토타입을 바꾸지 않게
  if (!admitReport(name).ok) return null;   // 결정 60: 이름별 항목 상한(recordAgentReport 와 같은 판정)
  const prev = Object.prototype.hasOwnProperty.call(reports, name) && reports[name] && typeof reports[name] === 'object' ? reports[name] : null;
  const prevInc = prev?.incomplete && typeof prev.incomplete === 'object' ? prev.incomplete : null;
  const t = numOrNull(at) ?? Date.now();
  const c = typeof code === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(code) ? code : 'error';
  const inc = {
    at: t,
    since: numOrNull(prevInc?.since) ?? t,
    streak: (numOrNull(prevInc?.streak) ?? 0) + 1,
    code: c,
    reason: typeof reason === 'string' ? capStr(reason.slice(0, 300).replace(CTRL_RE, ' '), 300) : '', // 평탄화 — 큰 본문을 붙잡지 않게(v2.607 TIM2607-01)
    durationMs: numOrNull(durationMs), partial: numOrNull(partial), done: numOrNull(done), total: numOrNull(total),
  };
  const prevNs = cleanNameStats(prev?.nameStats); // v2.991: 마지막 완료 스캔의 이름 확인 요약은 남긴다(미완료 스캔은 이름 단계에 닿지 못한다)
  reports[name] = { at: numOrNull(prev?.at), scanned: numOrNull(prev?.scanned), alive: numOrNull(prev?.alive), ...(prevNs ? { nameStats: prevNs } : {}), incomplete: inc };
  scheduleWrite(REP);
  return inc;
}

export function getAgentReports() { return reports; }

// ---- 스캔 실행 이력(완료된 스캔 로그, 최근 N건) ------------------------------
const RUNLOG = path.join(config.configDir, 'ipam-scan-runs.json');
const MAX_RUNS = 200;
let runs = (() => { const r = readJson(RUNLOG, {}); return Array.isArray(r?.runs) ? r.runs : []; })();
registerStore(RUNLOG, () => ({ runs }));

export function recordRun({ agent = LOCAL, scanned = 0, alive = 0, durationMs = null, nameStats = null } = {}) {
  const ns = cleanNameStats(nameStats);
  runs.unshift({ at: Date.now(), agent: String(agent), scanned: numOrNull(scanned), alive: numOrNull(alive), durationMs: numOrNull(durationMs), ...(ns ? { nameStats: ns } : {}) });
  if (runs.length > MAX_RUNS) runs = runs.slice(0, MAX_RUNS);
  scheduleWrite(RUNLOG); // 디바운스 원자 기록
}

export function getScanRuns(limit = 50) { return runs.slice(0, limit); }

/*
 * v3.75.0 데모(DATA_SOURCE=mock — mock/demo/ipscan.js 가 부른다): 비어 있는 스캔 설정 · 결과 · 이력 · 보고 · 실행 이력을 처음 한 번 채운다.
 *   그전에는 IP 관리 › 스캔(현황 · 일정 · 로그 · IP 변화 · 대역)이 모두 '기록 없음' 이었다(데모에는 스캔하는 엣지가 없다).
 *   · mock 에서만 · 데모 엣지 이름(mock-)만 · 다섯 파일(설정 · 결과 · IP 이력 · 보고 · 실행 이력)이 **모두 정말 없고** 메모리도 비었을 때만(134회차 fileMissing).
 *   · 이 포탈(LOCAL) 설정은 만들지 않는다 — 실제 스캔(scanPoller)이 돌지 않게. 엣지 배정은 데모 엣지 이름이라 실제 엣지가 받아 가지 않는다.
 *   · 결과는 진짜 병합(mergeScanResults)을 시각 순서로 부른다(대장 · 이력 · 에이전트별 개수 색인이 실제와 같은 길로 만들어지게).
 *     기준선은 병합이 **끝난 뒤** 첫 스캔 시각으로 표시한다 — 먼저 표시하면 첫 병합이 전부 '새 미등록 IP' 변화가 된다.
 *   · 실행 이력 · 보고는 지난 시각 그대로 넣는다(recordRun · recordAgentReport 는 '지금' 만 쓴다).
 * @returns {null | { agents:number, merged:number, runs:number, reports:number }} 넣지 않았으면 null
 */
const DEMO_AGENT_RE = /^mock-[A-Za-z0-9._-]{1,59}$/;
export function seedDemoScan({ settings = {}, merges = [], baselineAt = {}, runs: runList = [], reports: repMap = {} } = {}) {
  if (!isMockMode()) return null;
  const names = settings && typeof settings === 'object' ? Object.keys(settings) : [];
  if (!names.length || !names.every((n) => DEMO_AGENT_RE.test(n))) return null;
  if (_cfgLoadErr.get() || Object.keys(loadAll().agents || {}).length) return null;
  if (_resultCount || Object.keys(history).length || runs.length || Object.keys(reports).length) return null;
  for (const f of [CFG, RES, HIST, REP, RUNLOG]) if (!fileMissing(f)) return null;
  saveAll({ agents: Object.fromEntries(names.map((n) => [n, normalizeCfg(settings[n])])) });
  let merged = 0;
  for (const m of (Array.isArray(merges) ? merges : []).filter((x) => x && names.includes(x.agent) && numOrNull(x.ts) != null).sort((a, b) => a.ts - b.ts)) {
    merged += mergeScanResults(Array.isArray(m.alive) ? m.alive : [], m.ts, m.agent).merged;
  }
  for (const n of names) { const at = numOrNull(baselineAt?.[n]); if (at != null) markBaseline(n, at); }
  for (const r of Array.isArray(runList) ? runList : []) {
    if (!r || !names.includes(r.agent) || numOrNull(r.at) == null) continue;
    const ns = cleanNameStats(r.nameStats);
    runs.push({ at: numOrNull(r.at), agent: r.agent, scanned: numOrNull(r.scanned), alive: numOrNull(r.alive), durationMs: numOrNull(r.durationMs), ...(ns ? { nameStats: ns } : {}) });
  }
  runs.sort((a, b) => b.at - a.at);
  if (runs.length > MAX_RUNS) runs = runs.slice(0, MAX_RUNS);
  if (runs.length) scheduleWrite(RUNLOG);
  let nRep = 0;
  for (const n of names) {
    const r = repMap?.[n];
    if (!r || numOrNull(r.at) == null) continue;
    const ns = cleanNameStats(r.nameStats);
    reports[n] = { at: numOrNull(r.at), scanned: numOrNull(r.scanned), alive: numOrNull(r.alive), ...(ns ? { nameStats: ns } : {}) };
    nRep++;
  }
  if (nRep) scheduleWrite(REP);
  return { agents: names.length, merged, runs: runs.length, reports: nRep };
}

/* ── v3.76.0 데모 정리(mock/demo/purge.js 가 live 에서 부른다 — 반증 F1) ──
 * 설치 예제가 DATA_SOURCE=mock 이라 운영 포탈은 보통 mock 으로 처음 뜬 뒤 live 로 바뀐다. 그때 데모 엣지(시드가 쓴 이름 — mock/demo/edge.js isSeededDemoEdge)의
 * 스캔 자료가 남으면 실제 엣지 보고의 '이전 상태' 가 되어 가짜 호스트명 · MAC 변경 알림을 만들고(F1a), ARP 항목이 충돌 의심(기본 켜짐 · critical) 재료가 되고(F1b),
 * 대장 · ipam.db 에 '(네트워크 스캔)' 행으로 남는다(F1c). 여기서 데모 엣지의 설정 · 결과 · 이력 · 기준선 · 보고 · 실행 이력을 걷어 낸다.
 *  · 결과는 **마지막으로 본 에이전트가 데모인 IP 만**(실제 엣지가 그 뒤에 본 IP 는 실제 결과다) · 이력은 항목의 에이전트가 데모이고 남은 결과가 없는 IP 만.
 *  · 설정을 못 읽었으면(쓰기 거절 상태) 설정은 두고 나머지만 — 다음 호출이 다시 본다. 사람이 지정한 IP 관리상태(override)는 건드리지 않는다.
 *  · 결과 · 이력이 데모 흔적이 없으면 훑지 않는다(_demoHistMaybe — 기동 직후 한 번은 훑는다).
 */
const isDemoAgentName = (a) => isSeededDemoEdge(a);   // 재반증 N2: 'mock-' 접두가 아니라 시드가 쓴 이름만(사람 엣지 'mock-lab' 의 자료를 지웠다)
let _demoHistMaybe = true;
/**
 * @param {{isDemo?:(agent:string)=>boolean}} [o] 지울 엣지 판정 — 정리 단계가 '사람이 토큰으로 가져간 시드 이름' 을 뺀 판정을 넘긴다(재반증 3차 C3)
 * @returns {{settings:number, results:number, history:number, baseline:number, reports:number, runs:number, error?:string}}
 */
export function purgeDemoScan({ isDemo = isDemoAgentName } = {}) {
  const out = { settings: 0, results: 0, history: 0, baseline: 0, reports: 0, runs: 0 };
  // ① 설정(배정) — 읽기 · 쓰기 거절 중이면 두고 다음 호출에서
  try {
    const all = loadAll();
    const demo = Object.keys(all.agents || {}).filter(isDemo);
    if (demo.length) {
      const no = scanCfgWriteRefusal();
      if (no) out.error = String(no.reason || no.message || 'scan-settings-unwritable').slice(0, 160);
      else {
        const agents = { ...all.agents };
        for (const k of demo) delete agents[k];
        saveAll({ ...all, agents });
        out.settings = demo.length;
      }
    }
  } catch (e) { out.error = String(e?.message || e).slice(0, 160); }
  // ② 결과 — 데모 에이전트가 마지막으로 본 IP(카운터로 먼저 본다 — 없으면 훑지 않는다)
  if ([..._agentCount.keys()].some(isDemo)) {
    let maxLeft = 0;
    for (const [ip, r] of Object.entries(results)) {
      if (isDemo(r?.agent)) { bumpAgent(r.agent, -1); indexMac(ip, r, null); delete results[ip]; _resultCount--; out.results++; }
      else if ((r?.lastSeen || 0) > maxLeft) maxLeft = r.lastSeen || 0;
    }
    _maxSeen = maxLeft;
    if (out.results) { scheduleWrite(RES); scanRevN++; }
  }
  // ③ 이력 — 항목의 에이전트가 데모이고 그 IP 의 결과가 남지 않은 것
  if (_demoHistMaybe || out.results) {
    for (const [ip, e] of Object.entries(history)) {
      if (!e || typeof e !== 'object' || !isDemo(e.agent)) continue;
      if (Object.prototype.hasOwnProperty.call(results, ip)) continue;
      delete history[ip]; _histCount--; out.history++;
    }
    _demoHistMaybe = false;
    if (out.history) { histDirty = true; histPersistDirty = true; scheduleWrite(HIST); scanRevN++; }
  }
  // ④ 기준선 · 보고 · 실행 이력
  for (const k of Object.keys(baseline)) if (isDemo(k)) { delete baseline[k]; out.baseline++; }
  if (out.baseline) scheduleWrite(BASE);
  for (const k of Object.keys(reports)) if (isDemo(k)) { delete reports[k]; out.reports++; }
  if (out.reports) scheduleWrite(REP);
  const before = runs.length;
  runs = runs.filter((r) => !isDemo(r?.agent));
  out.runs = before - runs.length;
  if (out.runs) scheduleWrite(RUNLOG);
  return out;
}
