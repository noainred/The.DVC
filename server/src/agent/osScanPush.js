/**
 * agent/osScanPush.js — 엣지가 로컬에서 돌린 게스트 조회(실제 OS 스캔) 결과를 중앙으로 push(v3.73 · 실제 OS 5단계 — 설계 docs/design/real-os/README.md §4 ②).
 *
 * 엣지의 osScanner 가 자기(site) vCenter 의 VM 을 로컬에서 조회해 엣지 osStore 에 남긴다. 이 워커는 그 레코드를 중앙에 올린다.
 *   중앙은 받은 레코드를 칸 묶음별로 합친다(central/osScanEdge.js — 새것이 없으면 아무것도 안 한다) → 교체가 아니라 병합이라 청크 하나가 실패해도
 *   '중앙 목록이 부분 상태' 가 되지 않는다(못 간 레코드는 다음 push 에 간다).
 *
 * 규약(v2.503 새 push 경로 체크리스트 · curUserPush.js 와 같다):
 *  ① gzip ② 중앙 BIG_JSON 등록(index.js `/api/central/os-scan`) ③ 413 은 재시도 대상이 아니라 명시적으로 오류 · 상태에 남김
 *  ④ 청크 — 개수 + 직렬화 길이 둘 다.
 *  ⑤ 무음 실패 금지 — 레코드가 0건이어도 상태(청크 0 의 status)를 올리고, 실패는 `last` 와 콘솔에(edgelog/spec.js 'push.osScan').
 *  언제: 2분마다 보고, 레코드 세대(osStore.osStoreGen)가 바뀌었거나 마지막 성공에서 한 시간이 지났으면 전체를 보낸다(중앙 재시작 · 실패 뒤 따라잡기).
 */
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config, currentVersion } from '../config.js';
import { envPositive } from '../util/envNumber.js';
import { inRetryWindow } from '../util/jsonFileRead.js';   // 반증 11e S3: 전체 전송 간격도 공용 판정
import { reqTimeoutMs } from './envTimeout.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { readCentralReply, dropSummaryOf, mergeDrop, warnDrop } from './centralReply.js';
import { agentHeaders, withAgentQuery, agentHostnameHeader } from './agentNameCarry.js';
import { store } from '../store.js';
import { guestRecordsAll, osStoreGen } from '../inventory/osStore.js';
import { osScanStatusForPush } from '../inventory/osScanner.js';
import { safeRawLoadText } from '../util/atomicWrite.js';   // 반증 11g N-b · 11h N2: 적재 실패 원인(콘솔)

const gzipAsync = promisify(zlib.gzip);
const PUSH_GZIP = process.env.AGENT_PUSH_GZIP !== 'false';
const CHUNK_BYTES = Math.max(100_000, envPositive(process.env.AGENT_OSSCAN_CHUNK_BYTES, 700_000));
const CHUNK_MAX_RECORDS = 300;
const CHECK_MS = Math.max(30_000, envPositive(process.env.AGENT_OSSCAN_PUSH_CHECK_MS, 120_000));
const FULL_MS = Math.max(5 * 60_000, envPositive(process.env.AGENT_OSSCAN_PUSH_FULL_MS, 3_600_000));

let last = null;          // { at, chunks, records, bytes, gzBytes, ms, error, … }
let lastOkAt = 0; let lastOkGen = -1;
let timer = null; let running = false;

export function osScanPushEnabled() { return !!(config.agent.pushOsScan && config.agent.centralUrl); }
export function osScanPushStatus() { return { enabled: osScanPushEnabled(), checkMs: CHECK_MS, fullMs: FULL_MS, last }; }

/**
 * push 에 실을 칸만(이름 · 위치 · 설정값은 중앙 스냅샷이 정본이라 싣지 않는다). 순수 — 시험이 고정.
 *   uuid — 그 결과를 낸 VM 의 고유 ID(알 때만): VM id 는 vCenter 를 다시 세우면 다른 VM 이 다시 받으므로 중앙이 같은 VM 인지 견준다(옛 중앙은 모르는 칸이라 버린다).
 */
export function slimOsRecord(r) {
  return {
    vmId: String(r?.vmId || ''), vcenterId: String(r?.vcenterId || ''), ...(r?.uuid ? { uuid: String(r.uuid).slice(0, 64) } : {}),
    os: String(r?.os || '').slice(0, 256), osId: String(r?.osId || '').slice(0, 64), osVersion: String(r?.osVersion || '').slice(0, 64),
    kernel: String(r?.kernel || '').slice(0, 256), error: String(r?.error || '').slice(0, 500),
    at: Number.isFinite(r?.at) ? r.at : null, okAt: Number.isFinite(r?.okAt) ? r.okAt : null, ...(Number.isFinite(r?.errorAt) ? { errorAt: r.errorAt } : {}),
  };
}

/** 개수 + 직렬화 길이로 나눈다(순수). 빈 목록도 청크 하나(상태를 싣는다). */
export function chunkOsRecords(records, limitBytes = CHUNK_BYTES, maxRecords = CHUNK_MAX_RECORDS) {
  const chunks = [[]]; let cur = 0;
  for (const r of records || []) {
    const est = JSON.stringify(r).length + 2;
    const tail = chunks[chunks.length - 1];
    if (tail.length && (cur + est > limitBytes || tail.length >= maxRecords)) { chunks.push([]); cur = 0; }
    chunks[chunks.length - 1].push(r); cur += est;
  }
  return chunks;
}

async function post(body) {
  const json = Buffer.from(JSON.stringify(body));
  const headers = {
    'Content-Type': 'application/json', ...agentHostnameHeader(), ...agentHeaders(config.agent.name),
    ...(config.agent.centralToken ? { 'X-Central-Token': config.agent.centralToken } : {}),
  };
  let payload = json;
  if (PUSH_GZIP) { try { payload = await gzipAsync(json); headers['Content-Encoding'] = 'gzip'; } catch { payload = json; } }
  const res = await resilientFetch(withAgentQuery(`${config.agent.centralUrl}/api/central/os-scan`, config.agent.name), {
    method: 'POST', headers, body: payload, timeoutMs: reqTimeoutMs(process.env.AGENT_OSSCAN_PUSH_TIMEOUT_MS, 60_000), retries: 1,
  });
  if (res.status === 413) throw new Error('os-scan -> 413 (중앙 본문 한도 초과 — AGENT_OSSCAN_CHUNK_BYTES 를 줄이세요. 이 요청은 재시도되지 않습니다 — 다음 push 에 다시 보냅니다)');
  if (res.status === 404) throw new Error('os-scan -> 404 (중앙이 이 경로를 모릅니다 — 중앙 판이 실제 OS 5단계보다 낮거나 중앙 수신이 꺼져 있습니다)');
  if (!res.ok) throw new Error(`os-scan -> ${res.status}`);
  const reply = await readCentralReply(res);
  // 중앙이 받지 않은 것(스냅샷에 없는 VM · 시각 자름 · 상한 초과)도 이 엣지 상태에 싣는다(5축 D L5 — 예전에는 중앙 화면에만 보였다)
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0);
  return { bytes: json.length, gzBytes: payload.length, drop: dropSummaryOf(reply), counts: { kept: n(reply?.kept), same: n(reply?.same), unknownVm: n(reply?.unknownVm), clamped: n(reply?.clamped), overLimit: n(reply?.overLimit) } };
}

/** 지금 전체를 보낸다(타이머 · 시험이 부른다). */
// 반증 11e S3: 시험이 세대 읽기 실패를 주입한다(실제 진입 함수를 부르는 시험 — 진입 함수 서명은 인자 없이 그대로: edgeSweep2574 IMP-06)
let _genForTest = null;
export function _setOsStoreGenForTest(fn) { _genForTest = typeof fn === 'function' ? fn : null; }
const readGen = () => (_genForTest || osStoreGen)();
export async function pushOsScanNow() {
  const now = Date.now();
  if (!osScanPushEnabled()) return { ok: false, reason: 'push 비활성' };
  if (running) return { ok: false, reason: 'push 진행 중' };
  running = true;
  const t0 = Date.now();
  let genAt = null; let loaded = false;   // 반증 11f N2: 적재 전 실패(보낸 것 없음)를 전송 실패처럼 말하지 않게
  let sent = 0; let bytes = 0; let gzBytes = 0; let drop = null; let chunks = [[]]; let records = 0;
  const central = { kept: 0, same: 0, unknownVm: 0, clamped: 0, overLimit: 0 };
  try {
    // 화면 반증 11d S11d-5: 세대 읽기도 try 안에서 — osStoreGen 은 미룬 들여오기가 있으면 적재(ready)를 하므로 던질 수 있다. 밖에서 던지면 running 이 영영 true 로 남아 push 가 멈췄다.
    genAt = readGen();
    const slim = guestRecordsAll(store.get()).map(slimOsRecord).filter((r) => r.vmId && r.vcenterId && r.at != null);
    records = slim.length;
    chunks = chunkOsRecords(slim); loaded = true;
    const status = { ...osScanStatusForPush(), version: currentVersion(), fullMs: FULL_MS };
    for (let i = 0; i < chunks.length; i++) {
      const r = await post({ agent: config.agent.name, generatedAt: now, chunk: i, chunks: chunks.length, ...(i === 0 ? { status } : {}), records: chunks[i] });
      sent += 1; bytes += r.bytes; gzBytes += r.gzBytes; drop = mergeDrop(drop, r.drop);
      for (const k of Object.keys(central)) central[k] += r.counts[k];
    }
    last = { at: Date.now(), ok: true, chunks: chunks.length, records, bytes, gzBytes, ms: Date.now() - t0, error: null, central, ...(drop ? { centralDropped: drop } : {}) };
    if (central.unknownVm || central.clamped || central.overLimit) console.warn(`[os-scan-push] 중앙이 일부를 반영하지 않았습니다 — 중앙 인벤토리에 없는 VM ${central.unknownVm} · 시각 자름 ${central.clamped} · 상한 초과 ${central.overLimit}`);
    lastOkAt = Date.now(); lastOkGen = genAt;
    warnDrop('os-scan-push', drop);
    return last;
  } catch (e) {
    // 못 간 청크의 레코드는 다음 push 에 간다(중앙은 병합 — 앞 청크가 반영됐어도 '부분 목록' 이 되지 않는다).
    last = { at: Date.now(), ok: false, chunks: chunks.length, sentChunks: sent, records, bytes, gzBytes, ms: Date.now() - t0,
      error: loaded ? `${e?.message || String(e)} — 청크 ${sent}/${chunks.length} 보냄 · 나머지는 다음 push(최대 ${Math.round(CHECK_MS / 60_000)}분 뒤)에 다시 보냅니다`
        : `OS 인벤토리 저장소를 읽지 못해 보내지 않았습니다(${String(e?.code || '적재 오류').slice(0, 32)}) — 다음 push(최대 ${Math.round(CHECK_MS / 60_000)}분 뒤)에 다시 읽어 보냅니다`, ...(drop ? { centralDropped: drop } : {}) };
    // 반증 11g N-b: 상태 문구는 코드만이라(SQLite 잠김 · 디스크 I/O 가 같은 ERR_SQLITE_ERROR) 콘솔에는 원인을 함께 — 11h N2: 따옴표 든 원문(경로 · 코드 결함의 (reading 'x'))이면
    //   오류 코드 · 이름만(파일 읽기 요약 '보존본 파일을 직접 여세요' 는 여기서 틀린 말이다)
    console.warn(`[os-scan-push] 실패: ${last.error}${loaded ? '' : ` — ${safeRawLoadText(e) || String(e?.code || e?.name || '원인 미상').slice(0, 40)}`}`);
    return last;
  } finally { running = false; }
}

/** 한 틱 — 바뀐 것이 있거나 한 시간이 지났으면 보낸다(시험이 실제 타이머 경로를 부를 수 있게 떼어 냈다). */
export function osScanPushTick(now = Date.now()) {
  if (!osScanPushEnabled() || running) return null;
  // 반증 11e S3(재현): 틱이 try 밖에서 세대를 먼저 읽어, 적재가 던지면 타이머 콜백이 던지고 상태(last)는 비었다(무음 실패) — pushOsScanNow 안의 고침(S11d-5)이
  //   실제 경로(이 틱이 유일한 호출부)에서는 닿지 않았다. 못 읽으면 보내러 간다 — pushOsScanNow 가 같은 실패를 상태에 남긴다.
  let g; try { g = readGen(); } catch { g = NaN; }
  // 한 시간 전체 전송 간격도 공용 판정(한쪽 비교면 시계가 뒤로 간 만큼 따라잡기 전송이 멈춘다)
  if (g === lastOkGen && inRetryWindow(now, lastOkAt + FULL_MS, FULL_MS)) return null;
  return pushOsScanNow();
}

export function startOsScanPush() {
  if (!osScanPushEnabled() || timer) return;
  setTimeout(() => { osScanPushTick(); }, 70_000).unref?.();
  timer = setInterval(() => { osScanPushTick(); }, CHECK_MS);
  timer.unref?.();
  console.log(`[os-scan-push] started — ${Math.round(CHECK_MS / 1000)}초마다 확인 · 바뀐 것이 있거나 ${Math.round(FULL_MS / 60_000)}분이 지나면 전체 전송`);
}
export function _resetOsScanPushForTest({ okAt = 0, okGen = -1 } = {}) { last = null; lastOkAt = okAt; lastOkGen = okGen; running = false; _genForTest = null; }
