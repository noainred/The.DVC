/**
 * sanswitch/collectors/fosRest.js — Brocade Fabric OS REST API 수집기(v2.410).
 *
 * 전제: **FOS 8.2.1 이상**에만 /rest 가 있다. 그 미만 펌웨어는 404 로 실패하므로 SSH 방식을
 * 써야 한다(등록 폼의 수집 방식 안내에도 그렇게 적혀 있다).
 *
 * 인증 흐름(FOS 고유 — 일반 Basic 이 아니다):
 *   POST /rest/login  (Authorization: Basic …)
 *     → 응답 헤더 Authorization: "Custom_Basic <token>"
 *   이후 모든 요청에 그 헤더 값을 **그대로** 실어 보낸다.
 *   POST /rest/logout 로 반드시 반납한다 — FOS 는 동시 REST 세션 수가 매우 제한적이라
 *   (모델에 따라 수 개) 반납하지 않으면 다음 수집이 'no free sessions' 로 막힌다.
 *   ⚠ 그래서 logout 은 finally 에서 실패해도 무시하고 호출한다.
 *
 * 응답 형태: { "Response": { "<컨테이너>": [ {...}, ... ] } } — 항목이 1개면 배열이 아니라
 * 객체로 오는 경우가 있어 항상 asArray() 로 감싼다(실제로 흔한 사고 지점).
 */

import { Agent } from 'undici';
import { reqTimeoutMs } from '../../agent/envTimeout.js';
import { withSsrfLookup } from '../../util/ssrfLookup.js';
import { deviceTlsConnect, unwrapTlsPeer } from '../../security/tlsTrust.js'; // 2026-10-09 S-02: CA 체인 또는 승인 지문 — 자격증명 전에 판정
import { emptySnapshot, summarizePorts, MAX_PORTS } from '../types.js';
import { applyRates, skipRates } from '../rates.js';
import { zoningFromRest } from '../zoningCollect.js';
import { isAbsentWord } from './fosParse.js';   // v2.742 DEV-02: 빈 슬롯 판정 — SSH 와 한 벌   // v2.511: 조닝 — SSH 경로와 같은 스키마

// FOS REST 전용 로컬 디스패처 — 전역 TLS 오염 금지(server/CLAUDE.md).
// 2026-10-09 S-02(사용자 승인 기본값 전환): 미설정 = CA 체인(시스템 루트 + 사설 CA 번들) 또는 장비별 승인 지문 —
// 예전 기본(자체서명 허용 · M-4 의 'SANSWITCH_TLS_VERIFY=true 일 때만 검증')은 스위치 계정을 상대 확인 없이 보냈다.
// SANSWITCH_TLS_VERIFY=true 는 CA 체인만(엄격), =false 는 명시적 예외(예전처럼 어떤 인증서든 — 상태에 드러난다).
// v2.537: DNS 리바인딩(TOCTOU) 차단 — util/ssrfLookup.js 머리말. v2.506 배선(11곳)에서 빠져 있던 dispatcher.
const dispatcher = new Agent({ connect: deviceTlsConnect({ subsystem: 'sanswitch', envKey: 'SANSWITCH_TLS_VERIFY', envRaw: process.env.SANSWITCH_TLS_VERIFY, tls: withSsrfLookup({}) }) });
import { NO_REDIRECT, refuseRedirect } from '../../util/noRedirect.js';
import { guardSend, isAnswer, sendGate } from '../../util/sendGuard.js';
const TIMEOUT_MS = reqTimeoutMs(process.env.SANSW_HTTP_TIMEOUT_MS, 20_000);   // v2.606 TIM2606-03: 음수·2^31 초과 차단

const RE_HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/; // eslint-disable-line no-control-regex

export const asArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/**
 * FOS 포트 타입 코드 → 표시 문자열. 신형 FOS 는 문자열 필드를 함께 주므로 그것을 우선한다.
 * 확신하지 못하는 코드는 추측하지 않고 'Type N' 으로 둔다(틀린 이름을 보여주느니 코드가 낫다).
 */
const PORT_TYPE = { 7: 'F-Port', 10: 'E-Port', 15: 'U-Port', 21: 'N-Port' };
export const portTypeLabel = (row) => row['port-type-string'] || PORT_TYPE[Number(row['port-type'])]
  || (row['port-type'] != null ? `Type ${row['port-type']}` : '');

/** operational-status(2=online,3=offline,5=faulty) + physical-state 로 정규 상태 산출. */
export function restPortState(row) {
  const phys = String(row['physical-state'] || '').toLowerCase();
  if (phys.includes('no_license') || phys.includes('nolicense')) return 'noLicense';
  if (row['is-enabled-state'] === false || phys === 'disabled') return 'disabled';
  const op = Number(row['operational-status']);
  if (op === 2) return 'online';
  if (op === 5 || phys.includes('flt') || phys.includes('faulty')) return 'faulty';
  return 'offline';
}

/** 속도(bit/s) → '32G'. 0/미상은 빈 문자열. */
export function speedLabel(bps) {
  const n = Number(bps);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${Math.round(n / 1e9)}G`;
}

/**
 * 광 파워 정규화 → dBm.
 * FOS REST(media-rdp)는 rx-power/tx-power 를 **µW 단위**로 준다(YANG 정의). CLI(sfpshow)는
 * dBm 으로 찍는다. 두 방식의 값이 다른 단위로 섞이면 임계 판정이 무의미해지므로 여기서 dBm 로
 * 통일한다. 0 이하 값은 이미 dBm 인 것으로 보고 그대로 둔다(펌웨어에 따라 dBm 을 주는 사례
 * 대비 — 양수 µW 와 음수 dBm 은 값의 부호로 구분된다).
 */
export function toDbm(v) {
  // ⚠ null/''/undefined 를 먼저 걸러야 한다 — `Number(null)` 은 0 이고 0 은 유한값이라,
  //   isFinite 만 보면 **미수집이 '0 dBm'(완벽한 광레벨)으로 둔갑**한다(회귀 테스트가 잡음).
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  // 0 µW 는 '빛 없음'(미연결/무광 SFP) — 0 dBm(완벽한 광레벨)이 아니라 null 로 둔다(v2.416 리뷰 확정).
  if (n === 0) return null;
  if (n < 0) return Math.round(n * 10) / 10;       // 이미 dBm
  return Math.round(10 * Math.log10(n / 1000) * 10) / 10; // µW → dBm
}

const sig = (ms, outer) => (outer ? AbortSignal.any([outer, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));
function makeClient(device, signal, maySend = null, log = null) {
  // 포트 기본 443 — 등록부에서 바꿀 수 있다(NAT/포트포워딩 뒤 스위치).
  const base = `https://${device.host}:${Number(device.httpsPort) || 443}/rest`;
  const auth = Buffer.from(`${device.username}:${device.password || ''}`).toString('base64');
  if (!RE_HEADER_VALUE.test(`Basic ${auth}`)) throw new Error('자격증명에 사용 불가 문자가 있습니다.');
  let token = '';
  const vf = device.vfId ? `?vf-id=${Number(device.vfId)}` : '';
  return {
    async login() {
      // S-02: 인증서 거부는 'fetch failed' 대신 판정 문구(대상·지문·조치)로 — 장비 화면의 오류 칸이 이 문구를 그대로 보인다.
      const res = await fetch(`${base}/login`, {
        method: 'POST', headers: { Authorization: `Basic ${auth}`, Accept: 'application/yang-data+json' },
        redirect: NO_REDIRECT, // v2.620 SEC2620-01
        dispatcher: guardSend(dispatcher, sendGate(maySend, { onSent: log?.sent })), signal: sig(TIMEOUT_MS, signal),
      }).catch((e) => { throw unwrapTlsPeer(e); });
      refuseRedirect(res, 'SAN 스위치');
      if (!res.ok && isAnswer(res.status)) log?.settled();   // 거부했거나 /rest 가 없다
      if (res.status === 401) throw new Error('인증 실패(401) — 계정/비밀번호 확인');
      if (res.status === 404) throw new Error('/rest 없음(404) — FOS 8.2.1 미만으로 보입니다. 수집 방식을 SSH 로 바꾸세요.');
      if (!res.ok) throw new Error(`login HTTP ${res.status}`);
      token = res.headers.get('authorization') || '';
      if (!token) throw new Error('login 응답에 Authorization 토큰이 없습니다.'); log?.settled();
      try { await res.body?.cancel?.(); } catch { /* */ }
    },
    async get(modulePath) {
      const res = await fetch(`${base}/running/${modulePath}${vf}`, {
        headers: { Authorization: token, Accept: 'application/yang-data+json' },
        redirect: NO_REDIRECT, // v2.620 SEC2620-01
        dispatcher, signal: sig(TIMEOUT_MS, signal),
      }).catch((e) => { throw unwrapTlsPeer(e); });
      refuseRedirect(res, 'SAN 스위치');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      return j?.Response || {};
    },
    async logout() {
      if (!token) return;
      try {
        const res = await fetch(`${base}/logout`, {
          method: 'POST', headers: { Authorization: token }, dispatcher, signal: AbortSignal.timeout(10_000),
        });
        try { await res.body?.cancel?.(); } catch { /* */ }
      } catch { /* 반납 실패는 무시 — 세션은 FOS 타임아웃으로도 회수된다 */ }
    },
  };
}

/** 응답 조각들 → 스냅샷(순수 — 테스트가 네트워크 없이 이 함수만 검증한다). */
// v2.602(감사 COL-2602-02): opts.countersAt = 누적 카운터(fibrechannel-statistics)를 **받은 시각**. 처리량의 분모는
//   두 주기의 '카운터 읽은 시각' 차이여야 한다 — 예전에는 스냅샷 조립 시각(뒤 GET 8개가 끝난 뒤)을 써서 뒤 단계 소요가
//   주기마다 흔들리면 오류 없이 틀린 값이 됐다(감사 재현: 뒤 단계 5초→65초면 17% 과소, 65초→5초면 25% 과다).
//   값이 없으면 예전처럼 호출 시각이다(시험·단독 호출 호환).
// v2.770(점검 R5-E3-3): opts.noRates = 연결 테스트 — 처리량 기준값(rates._prev)을 덮지 않는다(rates.skipRates).
export function buildSnapshot(device, parts = {}, { countersAt = null, noRates = false } = {}) {
  const snap = emptySnapshot(device);
  const sw = asArray(parts.switch?.['fibrechannel-switch'])[0] || {};
  const chassis = asArray(parts.chassis?.chassis)[0] || {};
  const ifaces = asArray(parts.ports?.fibrechannel);
  const stats = new Map(asArray(parts.stats?.['fibrechannel-statistics']).map((s) => [String(s.name), s]));
  const media = new Map(asArray(parts.media?.['media-rdp']).map((m) => [String(m.name), m]));
  const nameServer = new Map(asArray(parts.ns?.['fibrechannel-name-server'])
    .map((n) => [String(n['port-id'] || '').toLowerCase().replace(/^0x/, ''), n['port-symbolic-name'] || n['node-symbolic-name'] || '']));

  snap.name = sw['user-friendly-name'] || chassis['chassis-user-friendly-name'] || device.name || device.host;
  snap.fabricOs = sw['firmware-version'] || '';
  snap.model = chassis['product-name'] || '';
  snap.serial = chassis['serial-number'] || '';
  snap.wwn = sw['name'] || chassis['chassis-wwn'] || '';
  snap.domainId = sw['domain-id'] != null ? Number(sw['domain-id']) : null;
  snap.switchState = Number(sw['operational-status']) === 2 ? 'Online' : (sw['operational-status'] != null ? 'Offline' : '');
  // 조닝(v2.511) — SSH 경로와 **같은 스키마**를 만든다(types.js 규약: 수집 방식이 달라도 요약은 하나).
  snap.zoning = zoningFromRest(parts.zone, parts.zoneDefined);
  // 네임서버 FC4 역할(SSH 의 parseNsRoles 와 같은 스키마). REST 는 항목마다 `fc4-features`
  // (예: 'FCP-Target') 또는 `name-server-device-type`(예: 'Physical Initiator')에 역할이 실린다.
  // 두 필드 모두 없으면 빈 객체 — 그림은 구조 추론으로 떨어지고 '확정' 배지는 붙지 않는다.
  snap.nsRoles = {};
  for (const n of asArray(parts.ns?.['fibrechannel-name-server'])) {
    const wwn = String(n['port-name'] || '').toLowerCase();
    if (!/^[0-9a-f]{2}(:[0-9a-f]{2}){7}$/.test(wwn)) continue;
    const v = `${n['fc4-features'] || ''} ${n['name-server-device-type'] || ''}`;
    const init = /initiator/i.test(v); const targ = /target/i.test(v);
    if (init && targ) snap.nsRoles[wwn] = 'both';
    else if (init) snap.nsRoles[wwn] = 'initiator';
    else if (targ) snap.nsRoles[wwn] = 'target';
  }
  snap.fabric = {
    switches: asArray(parts.fabric?.['fabric-switch']).length,
    principal: asArray(parts.fabric?.['fabric-switch']).find((f) => Number(f['principal']) === 1)?.['switch-user-friendly-name'] || '',
  };

  const list = ifaces.slice(0, MAX_PORTS).map((row) => {
    const key = String(row.name);
    const st = stats.get(key) || {};
    const md = media.get(key) || {};
    const addr = String(row['fcid-hex'] || row.fcid || '').toLowerCase().replace(/^0x/, '');
    const slot = key.includes('/') ? Number(key.split('/')[0]) : null;
    return {
      index: row['default-index'] != null ? Number(row['default-index']) : Number(row.index ?? key.replace('/', '')),
      slot, slotPort: key, address: addr,
      state: restPortState(row), stateRaw: row['physical-state'] || '',
      speed: speedLabel(row.speed), maxSpeed: speedLabel(row['max-speed']),
      portType: portTypeLabel(row),
      attached: asArray(row.neighbor?.wwn), attachedName: nameServer.get(addr) || '',
      comment: '',
      errCrc: num(st['crc-errors']), errEncOut: num(st['encoding-errors-outside-frame']),
      errLinkFail: num(st['link-failures']), errLossSync: num(st['loss-of-sync']),
      errLossSig: num(st['loss-of-signal']), discC3: num(st['class-3-discards']),
      inFrames: num(st['in-frames']), outFrames: num(st['out-frames']),
      inBytes: num(st['in-octets']), outBytes: num(st['out-octets']),
      sfpTempC: num(md.temperature), sfpVoltageMv: num(md.voltage),
      txPowerDbm: toDbm(md['tx-power']), rxPowerDbm: toDbm(md['rx-power']),
      sfpVendor: md['vendor-name'] || '', sfpSerial: md['serial-number'] || '', sfpPartNumber: md['part-number'] || '',
    };
  });
  const rate = noRates ? skipRates(list) : applyRates(device.id, list, Number.isFinite(countersAt) ? countersAt : Date.now());
  snap.ports = { ...summarizePorts(list), truncated: ifaces.length > MAX_PORTS };
  snap.licenses = asArray(parts.license?.license).slice(0, 32)
    .map((l) => ({ key: '', name: l.name || l.feature || '', expires: l['expiration-date'] || '', pod: /ports?\s*on\s*demand|POD/i.test(String(l.name || '')) }));
  const fans = asArray(parts.fan?.fan);
  const psus = asArray(parts.psu?.['power-supply']);
  snap.health = {
    status: snap.switchState,
    // v2.742(DEV-02): operational-state 'absent'(빈 슬롯)는 total 에서 빼고 따로 센다 — SSH(parseFruShow)와 같은 규칙.
    fans: fruCounts(fans), psus: fruCounts(psus),
    tempC: list.reduce((mx, p) => (p.sfpTempC != null && p.sfpTempC > mx ? p.sfpTempC : mx), -Infinity) > -Infinity
      ? list.reduce((mx, p) => (p.sfpTempC != null && p.sfpTempC > mx ? p.sfpTempC : mx), -Infinity) : null,
    alerts: null, monitors: {},   // v2.590(감사 F6): REST 경로는 스위치 상태 모니터를 조회하지 않는다 — 0 이 아니라 '확인 불가'
  };
  snap.extra = { collectMethod: 'rest', rateReady: rate.computed, rateGapSec: rate.gapSec, rateUnit: 'bps',
    fabricName: sw['fabric-user-friendly-name'] || '' };
  snap.ok = true;
  return snap;
}

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** brocade-fru 팬·PSU 목록 → {ok,total,absent}. 빈 슬롯(isAbsentWord)은 장착 수(total)에 넣지 않는다(v2.742 DEV-02). */
export function fruCounts(list) {
  if (!Array.isArray(list) || !list.length) return null;
  const st = (x) => String(x?.['operational-state'] || '');
  const fitted = list.filter((x) => !isAbsentWord(st(x)));
  return { ok: fitted.filter((x) => st(x).toLowerCase() === 'ok').length, total: fitted.length, absent: list.length - fitted.length };
}

/** 수집 진입점. 섹션 실패는 sections 에 남기고 계속 진행한다(포트 표는 살린다). */
export async function collect(device, { signal, trace = null, noRates = false, maySend = null, log = null } = {}) {
  const c = makeClient(device, signal, maySend, log);
  const t0 = Date.now();
  trace?.(`REST 로그인 → https://${device.host}:${Number(device.httpsPort) || 443}/rest/login (Basic · 인증서는 CA 체인 또는 승인 지문 — security/tlsTrust.js)`);
  try { await c.login(); trace?.(`REST 로그인 성공 +${Date.now() - t0}ms`); }
  catch (e) { trace?.(`REST 로그인 실패: ${e.message} +${Date.now() - t0}ms`, 'error'); throw e; }
  const parts = {}; const sections = {}; const doneAt = {};
  const grab = async (key, modulePath, required = false) => {
    const t1 = Date.now();
    try { parts[key] = await c.get(modulePath); doneAt[key] = Date.now(); sections[key] = 'ok'; trace?.(`GET ${modulePath} ok +${Date.now() - t1}ms`); }
    catch (e) { sections[key] = e.message; trace?.(`GET ${modulePath} 실패: ${e.message}`, required ? 'error' : 'warn'); if (required) throw e; }
  };
  try {
    await grab('ports', 'brocade-interface/fibrechannel', true);
    await grab('switch', 'brocade-fibrechannel-switch/fibrechannel-switch');
    await grab('chassis', 'brocade-chassis/chassis');
    await grab('stats', 'brocade-interface/fibrechannel-statistics');
    await grab('media', 'brocade-media/media-rdp');
    await grab('license', 'brocade-license/license');
    await grab('fan', 'brocade-fru/fan');
    await grab('psu', 'brocade-fru/power-supply');
    await grab('fabric', 'brocade-fabric/fabric-switch');
    await grab('ns', 'brocade-name-server/fibrechannel-name-server');
    await grab('zone', 'brocade-zone/effective-configuration');
    // v2.511: 정의 설정에만 별칭(alias)이 있다 — 없으면 활성 zone 의 멤버가 별칭 이름으로 남아
    // 그림에서 '미해석' 으로 표시된다(조용히 버리지 않는다).
    await grab('zoneDefined', 'brocade-zone/defined-configuration');
  } finally {
    await c.logout(); // 세션 반납은 반드시(FOS 동시 REST 세션 수가 매우 적다)
  }
  const snap = buildSnapshot(device, parts, { countersAt: doneAt.stats ?? null, noRates });
  snap.sections = sections;
  return snap;
}
