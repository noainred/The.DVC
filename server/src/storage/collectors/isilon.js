/**
 * storage/collectors/isilon.js — Isilon/PowerScale(OneFS Platform API) 수집기(v2.302).
 *
 * 공통 수집기 계약(types.js): collect(device) → NormalizedSnapshot.
 * OneFS REST 는 HTTPS(8080) + HTTP Basic 인증을 지원한다. 장비는 대개 자체서명 인증서라
 * **이 모듈 전용 로컬 디스패처**로만 검증을 완화한다(전역 TLS 디스패처 금지 — server/CLAUDE.md).
 *
 * 섹션별 best-effort(iDRAC redfish fetchInventory 와 같은 철학): 한 엔드포인트 실패가 전체
 * 수집을 죽이지 않고, sections{} 에 섹션별 결과('ok'|오류)를 정직하게 남긴다 — OneFS 버전에
 * 따라 경로/필드가 다를 수 있어(8.x/9.x) 주 경로 실패 시 대체 경로를 시도한다.
 * ⚠ 실장비 검증 전(2026-08-15): 엔드포인트는 OneFS Platform API 표준 경로 기준 구현이며,
 *   현장 버전별 차이는 sections 오류 문구로 드러난다 — 첫 실행 후 문구를 보고 보정할 것.
 */

import { Agent } from 'undici';
import { withSsrfLookup } from '../../util/ssrfLookup.js';
import { deviceTlsConnect } from '../../security/tlsTrust.js'; // 2026-10-09 S-02: CA 체인 또는 승인 지문 — 자격증명 전에 판정
import { emptySnapshot } from '../types.js';
// v2.513: 전송 계층 실패(`fetch failed`·`aborted`)를 행동 가능한 사유로 — restCommon 과 같은 규약.
import { describeFetchError, isTransportError } from './netError.js';
import { credRejectError, isCredReject } from './restCommon.js'; // v2.742(감사 DEV-03): 자격증명 거부 판정 단일 소스
import { healthWord } from '../healthWord.js'; // v2.586 — 노드 상태 판정 단일 소스
import { powerProbe } from '../power.js';
import { pickIsiPowerKey, keyNamesOfRest, isiPowerFromStats, isiPowerResult, cachedIsiPowerKey, rememberIsiPowerKey } from './isilonPower.js';

/** 초당 바이트 → 초당 비트(v2.599 C2599-01). null·비유한값은 null(0 으로 채우면 '트래픽 없음' 거짓). */
export function bytesRateToBps(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v * 8 : null;
}
import { numOrNull } from '../../util/numOrNull.js';
import { reqTimeoutMs } from '../../agent/envTimeout.js';
import { NO_REDIRECT, refuseRedirect } from '../../util/noRedirect.js';
import { fetchMarked } from '../../util/notSent.js';
import { isiNodeHwFromRest } from './isilonHw.js';
import { ISI_NODE_LOAD_REST_KEYS, restNodeLoadFields, nodeLoadProbeOf, ISI_REST_LOAD_SOURCE } from './isilonNodeLoad.js'; // v2.926 노드 디스크·CPU
import { restPortOf } from '../endpoint.js'; // v3.54: 기종별 REST 포트(env)는 storage/endpoint.js 표 하나 — 설정 카탈로그 · 포탈 서비스 상태가 같은 값을 쓴다

// Isilon 전용 로컬 TLS 디스패처(다른 fetch 에 주입 금지). 2026-10-09 S-02: 인증서는 deviceTlsConnect 가 판정한다 —
// 미설정 = CA 체인 또는 장비별 승인 지문 · STORAGE_TLS_VERIFY=true 엄격 · =false 명시적 예외(restCommon.js 와 같은 env).
// v2.537: DNS 리바인딩(TOCTOU) 차단 — util/ssrfLookup.js 머리말. v2.506 배선(11곳)에서 빠져 있던 dispatcher.
const isilonDispatcher = new Agent({ connect: deviceTlsConnect({ subsystem: 'storage', envKey: 'STORAGE_TLS_VERIFY', envRaw: process.env.STORAGE_TLS_VERIFY, tls: withSsrfLookup({}) }) });
const PORT = restPortOf('isilon');   // 결정(56~75 남긴 것) 57: 포트 env 는 1~65535 정수만(예전 `Number(env) || 443` 은 −1 · 70000 · 1.5 를 그대로 썼다)(형제 — 65535 초과도 기본값)
// v2.605(TIM2605-04): 음수·2^31 초과 env 는 AbortSignal.timeout 의 RangeError·즉시 중단이 된다 → [1초, 10분].
const TIMEOUT_MS = reqTimeoutMs(process.env.STORAGE_HTTP_TIMEOUT_MS, 15_000);

export async function get(device, apiPath, { signal } = {}) { // v2.308: 영역 수집기(areasCollector)가 재사용
  const url = `https://${device.host}:${PORT}${apiPath}`;
  const auth = Buffer.from(`${device.username}:${device.password || ''}`).toString('base64');
  // v2.598 T2598-01: 바깥 시한(영역 수집 withDeadline · 폴러가 넘기는 device._signal)이 요청을 **실제로** 끊게
  // 건별 시한과 합친다(v2.417 규약) — 예전엔 건별 15초만 있어 시한이 지나도 남은 엔드포인트를 계속 호출했다.
  const outer = signal || device?._signal || null;
  let res;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' },
      redirect: NO_REDIRECT, // v2.620 SEC2620-01
      dispatcher: isilonDispatcher,
      signal: outer ? AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), outer]) : AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    if (!isTransportError(e)) throw e;
    throw new Error(describeFetchError(e, { host: device.host, port: PORT, timeoutMs: TIMEOUT_MS }), { cause: e });
  }
  refuseRedirect(res, 'Isilon');
  if (res.status === 401) throw credRejectError(); // v2.742(감사 DEV-03): 표지(authFailed·status)를 싣는다 — 판정은 isCredReject
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** OneFS 오류 본문({errors:[{code,message}]})에서 사람이 읽을 한 줄 — 없으면 ''. */
function onefsErrorText(text) {
  try {
    const j = JSON.parse(text);
    const es = Array.isArray(j?.errors) ? j.errors : [];
    return es.map((e) => [e?.code, e?.message].filter((x) => typeof x === 'string' && x).join(': ')).filter(Boolean).join(' / ').slice(0, 600);
  } catch { return ''; }
}

/**
 * v3.89.0 아이실론 OneFS 내장 메뉴(onefs/exec.js)용 범용 호출 — 같은 로컬 디스패처(TLS 판정 · SSRF lookup)를 쓴다(새 Agent 금지).
 * account: 'read'(등록 계정) | 'write'(변경용 계정 device.opAccount — 없으면 던진다). 응답 본문은 maxBytes 로 자른다.
 * 오류는 'HTTP <상태> — <OneFS 오류 문구>' 로 던지고 e.status 를 싣는다(지어내지 않는다 — 장비가 준 문구 그대로).
 * @returns {Promise<{ status:number, data:any, truncated:boolean }>}
 */
export const WRITE_TIMEOUT_MS = reqTimeoutMs(process.env.STORAGE_ONEFS_WRITE_TIMEOUT_MS, 60_000);   // v3.89.0 반증 C3 — 변경은 읽기(15초)보다 오래 걸린다(AD 가입 · 업그레이드 시작)
export async function apiRequest(device, { method = 'GET', path: apiPath, body = null, headers = null, signal, account = 'read', maxBytes = 4 * 1048576 } = {}) {
  const limitMs = account === 'write' ? WRITE_TIMEOUT_MS : TIMEOUT_MS;
  let user; let pass;
  if (account === 'write') {
    const op = device?.opAccount;
    if (!op || !op.username || !op.password) { const e = new Error('이 장비에 변경용 계정이 등록되지 않았습니다 — 스토리지 현황 › 장비 수정에서 변경용 계정을 넣으세요.'); e.code = 'no-write-account'; throw e; }
    user = op.username; pass = op.password;
  } else { user = device.username; pass = device.password || ''; }
  const url = `https://${device.host}:${PORT}${apiPath}`;
  const auth = Buffer.from(`${user}:${pass}`).toString('base64');
  const outer = signal || null;
  const h = { Authorization: `Basic ${auth}`, Accept: 'application/json', ...(headers || {}) };
  if (body !== null && body !== undefined) h['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetchMarked(url, {   // 421 로 다시 보내다 난 연결 실패를 ‘보내지 않음’ 으로 읽지 않게(util/notSent.js)
      method, headers: h, body: body !== null && body !== undefined ? JSON.stringify(body) : undefined,
      redirect: NO_REDIRECT, dispatcher: isilonDispatcher,
      signal: outer ? AbortSignal.any([AbortSignal.timeout(limitMs), outer]) : AbortSignal.timeout(limitMs),
    });
  } catch (e) {
    if (!isTransportError(e) && e?.name !== 'TimeoutError' && e?.name !== 'AbortError') throw e;
    // 반증 C3: 전송 오류 표지 — 연결 자체가 안 된 것(보내지 않음)과 보낸 뒤 끊긴 것(결과 모름)을 호출부(exec.runChange)가 가른다
    const err = new Error(describeFetchError(e, { host: device.host, port: PORT, timeoutMs: limitMs }), { cause: e });
    err.transport = true;
    err.netCode = String(e?.cause?.code || e?.code || e?.name || '');
    throw err;
  }
  refuseRedirect(res, 'Isilon');
  if (res.status === 401) { const e = credRejectError(); e.account = account; throw e; }
  // 본문은 상한까지만 읽는다(큰 목록 · 파일 내용이 메모리를 채우지 않게)
  const reader = res.body?.getReader?.();
  const chunks = []; let size = 0; let truncated = false;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { truncated = true; try { await reader.cancel(); } catch { /* */ } break; }
      chunks.push(value);
    }
  }
  const text = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8');
  if (!res.ok) {
    const detail = onefsErrorText(text);
    const e = new Error(`HTTP ${res.status}${detail ? ` — ${detail}` : ''}`);
    e.status = res.status;
    throw e;
  }
  if (!text.trim()) return { status: res.status, data: null, truncated: false };
  if (truncated) return { status: res.status, data: null, truncated: true };
  try { return { status: res.status, data: JSON.parse(text), truncated: false }; } catch { return { status: res.status, data: { text: text.slice(0, 20000) }, truncated: text.length > 20000 }; }
}

/**
 * 주 경로 실패 시 대체 경로 순차 시도(버전별 경로 차이 흡수). 전부 실패면 마지막 오류 throw.
 * 57회차 I1: 자격증명 거부(401)는 즉시 던진다 — 형제 restCommon.tryAny 와 같은 규칙(계정 잠금 예방). 예전에는 다음 후보 경로로 같은
 *   잘못된 자격증명을 한 번 더 보냈다(수집 · 노드 부하 표본 · PowerScale 점검이 함께 쓴다).
 */
export async function getAny(device, paths) {
  let err;
  for (const p of paths) {
    try { return await get(device, p); } catch (e) { err = e; if (isCredReject(e)) throw e; }
  }
  throw err;
}

/**
 * OneFS 응답 → NormalizedSnapshot 정규화(순수 — storageMon.test.js 픽스처 고정).
 * raw 인자: { config, stats, nodes, users, pools, events } (섹션별 원본 또는 null).
 */
export function normalizeIsilon(device, raw) {
  const snap = emptySnapshot(device);
  if (raw.config) {
    snap.name = raw.config.name || device.name;
    snap.version = raw.config.onefs_version?.release || raw.config.onefs_version?.version || '';
    snap.serial = raw.config.guid || '';
    if (snap.serial) snap.extra.serialKind = 'guid';   // v2.735.2 — 화면이 'GUID' 라고 부른다(장비 시리얼이 아니다)
    snap.sections.config = 'ok';
  }
  if (raw.stats) {
    // /statistics/current 응답: { stats: [{ key, value }] } — ifs.bytes.* 키가 클러스터 용량.
    // v2.597(감사 C2597-03 — 재현): 값이 null·'' 인 키를 0 으로 넣지 않는다 — 넣으면 '읽었다' 가 되어 SSD 0% · HDD 에 SSD 분 포함.
    const byKey = Object.fromEntries((raw.stats.stats || []).map((s) => [s.key, numOrNull(s.value)]).filter(([, v]) => v != null));
    const total = byKey['ifs.bytes.total'] || 0;
    // v2.595(감사 C2595-05): 전체 용량 키가 없으면 '정상 · 0 TB' 가 아니라 섹션 오류다(받은 키를 밝힌다).
    if (!(total > 0)) {
      snap.sections.capacity = `오류: ifs.bytes.total 없음(받은 키 ${Object.keys(byKey).slice(0, 8).join(', ') || '없음'})`;
    }
    // v2.593(감사 DATA-01): 사용량을 못 읽으면 0 이 아니라 null — 0 은 '비었다' 는 거짓이고 증가량에 거짓 급변을 만든다(v2.561 규약).
    const usedRaw = (raw.stats.stats || []).find((s) => s.key === 'ifs.bytes.used');
    const availRaw = (raw.stats.stats || []).find((s) => s.key === 'ifs.bytes.avail');
    const usedN = numOrNull(usedRaw?.value), availN = numOrNull(availRaw?.value);
    const used = usedN != null ? usedN : (total && availN != null ? total - availN : null);
    snap.capacity = { totalBytes: total, usedBytes: used, pct: total && used != null ? Math.round((used / total) * 1000) / 10 : null };
    // 미디어(디스크 풀) 분리(v2.303, 사용자 요구 — isi status 의 HDD/SSD 컬럼): OneFS 통계 키
    // ifs.ssd.bytes.* 가 SSD 풀 전용 카운터이고, ifs.bytes.* 는 클러스터 전체(HDD+SSD 스토리지)
    // 합이다 — HDD = 전체 − SSD 로 산출한다. ⚠ SSD 가 메타데이터 전용(L3/VHS)인 구성에서는
    // ifs.ssd.bytes.* 가 0 또는 부재일 수 있어 그 경우 media.ssd 는 0 으로, HDD=전체가 된다
    // (실장비 검증 전 가정 — 값이 이상하면 섹션 상태/실측으로 보정할 것, 은폐하지 않음).
    const ssdTotal = byKey['ifs.ssd.bytes.total'] || 0;
    // SSD 사용량: used → (total − avail) → SSD 풀이 없으면 0, 있는데 못 읽으면 null(HDD 사용량도 null — 부분 차감 금지).
    const ssdUsed = byKey['ifs.ssd.bytes.used'] != null ? byKey['ifs.ssd.bytes.used']
      : (ssdTotal && byKey['ifs.ssd.bytes.avail'] != null ? ssdTotal - byKey['ifs.ssd.bytes.avail'] : (ssdTotal > 0 ? null : 0));
    // total 0 인 미디어는 null — '풀 없음'(SSD 메타 전용/무SSD 구성)을 0TB 로 오표시하지 않는다.
    // v2.594(감사 R2594-03): 사용량을 못 읽었으면(used null) HDD 사용량·% 도 null — max(0, null − x) 는 0 이 되어
    // '비었다' 는 거짓이 DB hdd_used 에 적재됐다.
    const mk = (t, u) => (t > 0 ? { totalBytes: t, usedBytes: u, pct: u == null ? null : Math.round((u / t) * 1000) / 10 } : null);
    snap.media = {
      hdd: mk(Math.max(0, total - ssdTotal), used == null || ssdUsed == null ? null : Math.max(0, used - ssdUsed)),
      ssd: mk(ssdTotal, ssdUsed),
    };
    if (total > 0) snap.sections.capacity = 'ok';
  }
  if (raw.nodes) {
    const list = raw.nodes.nodes || [];
    snap.nodes.count = list.length;
    // OneFS 노드 상태 필드는 버전별 상이(status/health) — 명시적으로 정상 아닌 것만 센다(모르면 0).
    // v2.600(감사 COL-2600-05): status 가 health 키 없는 **객체**면 String() 이 '[object object]' 를 만들고, healthWord 가
    //   모르는 단어를 나쁨으로 봐 **전 노드가 비정상**이 됐다(위 주석 '모르면 0' 과 반대). 문자열(또는 숫자)일 때만 쓴다.
    const word = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
    const healthOf = (n) => (word(n.status?.health) || word(n.status) || word(n.health)).toLowerCase() || 'unknown';
    // v2.586 — 판정은 `storage/healthWord.js` 하나(앵커 없는 부분 일치가 'unhealthy'·'broken' 을 정상으로 셌다).
    snap.nodes.unhealthy = list.filter((n) => healthWord(healthOf(n)) === 'bad').length;
    // v2.615(SF-R1-02): **전 노드** 기준 상태 미확인 수 — 목록은 64대로 잘리므로 화면이 목록만 보면 상한 밖 노드의
    //   '못 읽음' 을 정상으로 단정한다(66노드 클러스터 실재). unhealthy 와 같은 판정 함수로 센다.
    snap.nodes.unknown = list.filter((n) => healthWord(healthOf(n)) === 'unknown').length;
    // 노드별 상세(v2.303) — devid(= 노드 id) 기준으로 노드별 통계를 조인. IP 필드는 버전별 상이라
    // 흔한 후보(ip/ip_address/ip_addresses[0]/ext_ip)를 순서대로 취하고 없으면 ''(정직 표기 — 위조 금지).
    const perNode = new Map(); // devid → { key → value }
    for (const r of (raw.nodeStats?.stats || [])) {
      if (r.devid == null) continue;
      if (!perNode.has(r.devid)) perNode.set(r.devid, {});
      // v2.597(감사 C2597-04 — 재현): null 값은 키를 넣지 않는다 — has() 가 '읽었다' 를 뜻하게(0 bps·사용량 0 거짓 방지).
      const v = numOrNull(r.value);
      if (v != null) perNode.get(r.devid)[r.key] = v;
    }
    const mkPool = (t, u) => (t > 0 ? { totalBytes: t, usedBytes: u, pct: u == null ? null : Math.round((u / t) * 1000) / 10 } : null); // total 0 = 무디스크(No Storage HDDs)
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    snap.nodes.list = list.slice(0, 64).map((n) => {
      const lnn = n.lnn ?? n.id;
      // v2.603(감사 COL-2603-02): 통계의 devid 는 노드 **장치 번호(= /cluster/nodes 의 id)** 이고 lnn(논리 번호)과
      //   다를 수 있다(노드 교체 뒤). lnn 으로 찾으면 다른 노드의 값이 오류 없이 붙는다. id 로 조인하고,
      //   id 가 없는 응답에서만 lnn 으로 찾는다(표시 id 는 예전처럼 lnn). ⚠ 실장비 devid≠lnn 응답은 확인하지 못했다.
      const st = (n.id != null ? perNode.get(n.id) : perNode.get(lnn)) || {};
      // v2.735.2 — 노드 시리얼·제품명(이미 받은 /cluster/nodes 응답의 hardware 하위 — 왕복 0). 없으면 키를 만들지 않는다.
      const hw = isiNodeHwFromRest(n);
      return {
        id: lnn,
        ...(hw.serial ? { serial: hw.serial } : {}),
        ...(hw.chassisSerial && hw.chassisSerial !== hw.serial ? { chassisSerial: hw.chassisSerial } : {}),
        ...(hw.model ? { model: hw.model } : {}),
        ip: String(n.ip || n.ip_address || (Array.isArray(n.ip_addresses) ? n.ip_addresses[0] : '') || n.ext_ip || ''),
        health: healthOf(n),
        // v2.599(감사 C2599-01): node.net.ext.bytes.*.rate 는 **초당 바이트(B/s)** 인데 칸 이름·화면(bps())·SSH 경로
        //   (isilonSsh.parseBps — 'Throughput (bps)')는 초당 비트다. 그대로 두면 REST 노드가 8배 과소로 보였다.
        //   ×8 은 sanswitch/rates.js toBps 와 같은 규칙이고, 못 읽은 값(null)은 그대로 null 이다.
        inBps: bytesRateToBps(st['node.net.ext.bytes.in.rate']),
        outBps: bytesRateToBps(st['node.net.ext.bytes.out.rate']),
        // v2.926 — 디스크 쓰기·읽기(B/s 그대로 — 네트워크처럼 ×8 하지 않는다)·CPU %. 키가 없으면 필드를 만들지 않는다(isilonNodeLoad.js).
        ...restNodeLoadFields(st),
        hdd: mkPool(Math.max(0, (st['node.ifs.bytes.total'] || 0) - (st['node.ifs.ssd.bytes.total'] || 0)),
                    has(st, 'node.ifs.bytes.used') && (has(st, 'node.ifs.ssd.bytes.used') || !((st['node.ifs.ssd.bytes.total'] || 0) > 0))
                      ? Math.max(0, st['node.ifs.bytes.used'] - (st['node.ifs.ssd.bytes.used'] || 0)) : null),
        ssd: mkPool(st['node.ifs.ssd.bytes.total'] || 0, has(st, 'node.ifs.ssd.bytes.used') ? st['node.ifs.ssd.bytes.used'] : null),
      };
    });
    // v2.735.2 — 시리얼을 몇 대 읽었는지 밝힌다(못 읽은 노드는 '—' — 지어내지 않는다).
    {
      const read = snap.nodes.list.filter((x) => x.serial).length;
      const source = 'REST /platform/N/cluster/nodes (hardware)';
      snap.extra.nodeSerials = { source, read, total: snap.nodes.list.length, at: null, cached: false };
      if (!read && snap.nodes.list.length) snap.extra.nodeSerialProbe = { source, reason: 'no-field', detail: '노드 응답에 hardware.serial_number 가 없습니다' };
    }
    // v2.926 — 노드 부하(디스크·CPU)를 몇 대에서 읽었는지(노드 통계를 받았을 때만 — 못 받았으면 sections.nodeStats 가 말한다).
    if (raw.nodeStats) snap.extra.nodeLoadProbe = nodeLoadProbeOf(snap.nodes.list, ISI_REST_LOAD_SOURCE);
    snap.sections.nodes = 'ok';
  }
  if (raw.users) {
    snap.accounts = (raw.users.users || []).slice(0, 200)
      .map((u) => ({ name: u.name || u.id || '', enabled: u.enabled !== false }));
    snap.sections.accounts = 'ok';
  }
  if (raw.pools) {
    snap.pools = (raw.pools.storagepools || raw.pools.nodepools || []).slice(0, 32).map((p) => {
      const u = p.usage || {};
      // v2.620(SRV2620-06): 전체를 못 읽은 풀을 `|| 0` 으로 0 바이트라 싣지 않는다 — null(화면 '—'). 0 이하도 '못 읽음'.
      const t0 = numOrNull(u.total_bytes ?? u.usable_bytes);
      const total = t0 != null && t0 > 0 ? t0 : null;
      const used = numOrNull(u.used_bytes);
      return { name: p.name || '', totalBytes: total, usedBytes: used, pct: total && used != null ? Math.round((used / total) * 1000) / 10 : null };
    });
    snap.sections.pools = 'ok';
  }
  if (raw.events) {
    // v2.600(감사 COL-2600-09): 조회가 `limit=1` 이라 목록 길이는 **전체 건수가 아니다**(최대 1). 예전에는 total 이 없으면
    //   그 길이를 전체로 썼고, v1 폴백(`/platform/1/event/events`)의 `events` 키는 읽지 않아 0 이 됐다.
    //   total 이 있으면 그것, 없고 목록이 비었으면 0(확정), 목록에 항목이 있으면 **하한**(1건 이상)으로 밝힌다.
    const ev = raw.events;
    const total = numOrNull(ev.total);
    const list = Array.isArray(ev.eventgroups) ? ev.eventgroups : Array.isArray(ev.events) ? ev.events : [];
    if (total != null) snap.alerts.unresolved = total;
    else {
      snap.alerts.unresolved = list.length;
      if (list.length) {
        snap.extra.alertsLowerBound = true;
        snap.extra.alertsNote = `장비가 전체 건수(total)를 주지 않아 미해결 경보는 ${list.length}건 이상입니다(조회 상한 기준 하한값).`;
      }
    }
    snap.sections.alerts = 'ok';
  }
  // 성공 판정: 최소한 config 또는 capacity 를 읽었으면 '수집됨'(부분 실패는 sections 가 설명).
  snap.ok = snap.sections.config === 'ok' || snap.sections.capacity === 'ok';
  return snap;
}

/**
 * OneFS REST 전원(v2.667) — 통계 키 탐색(6시간 캐시) → 그 키 하나의 현재값을 노드별로 합산.
 * v2.732(B2-07): `expectedNodes`(cluster/nodes 로 읽은 노드 수)보다 적게 읽었거나 값 없는 노드 행이 있으면 부분 합(partial)으로 싣는다.
 */
async function collectIsilonRestPower(device, extra, { expectedNodes = null } = {}) {
  const source = 'OneFS statistics(전원 키 탐색)';
  try {
    let c = cachedIsiPowerKey(device.host);
    if (!c) {
      const body = await get(device, '/platform/1/statistics/keys?queryable=true');
      rememberIsiPowerKey(device.host, pickIsiPowerKey(keyNamesOfRest(body)));
      c = cachedIsiPowerKey(device.host);
    }
    if (!c?.key) { extra.powerProbe = powerProbe('no-field', { source, detail: '통계 키 목록에 전원 키가 없습니다' }); return; }
    const st = await get(device, `/platform/1/statistics/current?key=${encodeURIComponent(c.key)}&devid=all`);
    const p = isiPowerFromStats(st, c.key, { expectedNodes });
    const r = isiPowerResult(p, c.key, `OneFS statistics ${c.key}`);
    if (r) extra.power = r;
    else extra.powerProbe = powerProbe('no-field', { source, detail: `${c.key} 값을 읽지 못했습니다`, seenKeys: c.seen });
  } catch (e) {
    extra.powerProbe = powerProbe('request-failed', { source, detail: e?.message || String(e) });
  }
}

export async function collect(device, { signal = null } = {}) {
  // v2.605(TIM2605-02): 폴러·연결 테스트가 넘기는 opts.signal 도 받는다 — get() 은 device._signal 을 읽으므로
  //   _signal 없이 opts 로만 온 신호를 거기에 싣는다(형제 unity·powerstore 와 같은 계약).
  if (signal && !device?._signal) device = { ...device, _signal: signal };
  // 수집 방식 분기(v2.304): 기본 ssh(isi status 파싱 — isilonSsh.js), 'api' 선택 시 아래 REST 경로.
  if (device.collectMethod !== 'api') {
    const { collectViaSsh, ISI_DEADLINE_MARGIN_MS } = await import('./isilonSsh.js');
    // v3.41.1(점검 1회차 — 재현): 연결 테스트(`_test` · 바깥 시한 60초)는 **그 시한에 맞춘 예산 + 부가 명령의 짧은 시한**으로 돈다.
    //   v3.39.0 이 부가 명령을 설정값(3분)까지 기다리게 하면서 이 경로를 빠뜨려, 부가 명령 하나가 응답하지 않으면 테스트가 통째로
    //   '시간 초과(방화벽·포트 확인)' 였다 — `isi status` 는 이미 받았는데도. 예산은 바깥 시한 − 여유(폴러가 `_testTimeoutMs` 로 알려 준다).
    if (device._test) {
      const outer = Number(device._testTimeoutMs) > 0 ? Number(device._testTimeoutMs) : 60_000;
      return collectViaSsh(device, { quick: true, budgetMs: Math.max(5_000, outer - ISI_DEADLINE_MARGIN_MS) });
    }
    return collectViaSsh(device);
  }
  const raw = { config: null, stats: null, nodes: null, nodeStats: null, users: null, pools: null, events: null };
  const snap = emptySnapshot(device);
  const trySection = async (key, fn) => {
    try { raw[key] = await fn(); }
    catch (e) { if (key === 'nodeStats') { snap.sections.nodeStats = `오류: ${e.message}`; return; } snap.sections[key === 'stats' ? 'capacity' : key === 'events' ? 'alerts' : key === 'users' ? 'accounts' : key] = `오류: ${e.message}`; }
  };
  // config 를 먼저 — 인증 실패(401)면 나머지를 시도하지 않고 즉시 실패로 끝낸다(계정 잠금 방지:
  // 잘못된 비번으로 엔드포인트 6개 × 폴링마다 두드리면 장비 쪽 실패 잠금을 유발한다).
  try { raw.config = await get(device, '/platform/1/cluster/config'); }
  catch (e) {
    // v2.742(감사 DEV-03): 문구 부분 일치(`/401/`)는 호스트명(isi-401.corp)·포트가 실린 전송 오류까지 '인증 실패' 로 읽어
    //   나머지 섹션을 하나도 시도하지 않았다. 판정은 restCommon 의 isCredReject 하나다.
    if (isCredReject(e)) {
      const out = normalizeIsilon(device, raw);
      out.error = e.message; out.sections.config = `오류: ${e.message}`;
      return out;
    }
    snap.sections.config = `오류: ${e.message}`;
  }
  await trySection('stats', () => get(device, '/platform/1/statistics/current?key=ifs.bytes.total&key=ifs.bytes.used&key=ifs.bytes.avail&key=ifs.ssd.bytes.total&key=ifs.ssd.bytes.used&key=ifs.ssd.bytes.avail&devid=0'));
  await trySection('nodes', () => getAny(device, ['/platform/3/cluster/nodes', '/platform/1/cluster/nodes']));
  // 노드별 통계(v2.303, 사용자 요구 — isi status 노드 표): devid=all 이면 stats[] 각 행에
  // devid(=노드 lnn)가 붙어 노드 단위 값이 온다. node.ifs.bytes.* = 노드 로컬 디스크 풀,
  // node.net.ext.bytes.{in,out}.rate = 외부망 처리량(B/s). 실패해도 노드 수/상태(nodes 섹션)는 유지.
  await trySection('nodeStats', () => get(device, '/platform/1/statistics/current?devid=all'
    + '&key=node.ifs.bytes.total&key=node.ifs.bytes.used&key=node.ifs.ssd.bytes.total&key=node.ifs.ssd.bytes.used'
    + '&key=node.net.ext.bytes.in.rate&key=node.net.ext.bytes.out.rate'
    // v2.926 — 같은 호출에 디스크 쓰기·읽기·CPU 키(왕복 0). 장비가 모르는 키면 그 키만 빠진다(실장비 미확인 — isilonNodeLoad.js 머리말).
    + ISI_NODE_LOAD_REST_KEYS.map((k) => `&key=${k}`).join('')));
  await trySection('users', () => get(device, '/platform/1/auth/users?limit=200'));
  await trySection('pools', () => getAny(device, ['/platform/1/storagepool/storagepools', '/platform/1/storagepool/nodepools']));
  await trySection('events', () => getAny(device, ['/platform/3/event/eventgroup-occurrences?resolved=false&limit=1', '/platform/1/event/events?resolved=false&limit=1']));
  const out = normalizeIsilon(device, raw);
  // v2.667 — 전원(부가 정보 — 실패해도 섹션 오류로 만들지 않는다).
  // v2.732(B2-07): 노드 목록을 읽었을 때만 그 수로 대조한다(못 읽었으면 0 — 대조하지 않는다).
  await collectIsilonRestPower(device, out.extra, { expectedNodes: raw.nodes ? out.nodes?.count : null });
  // normalize 가 만든 sections 위에, 시도 단계에서 기록한 오류 문구를 보존(덮어쓰기 방지).
  for (const [k, v] of Object.entries(snap.sections)) if (String(v).startsWith('오류')) out.sections[k] = v;
  if (!out.ok && !out.error) out.error = out.sections.config !== 'ok' ? String(out.sections.config) : '수집 실패(섹션 오류 참조)';
  return out;
}
