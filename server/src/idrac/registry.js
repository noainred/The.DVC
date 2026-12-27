/**
 * iDRAC registry — the managed list of Dell servers whose power draw we collect
 * over Redfish. Stored in CONFIG_DIR/idrac.json (gitignored, 0600, holds
 * credentials) so it survives upgrades and stays outside the app dir.
 *
 * Each entry maps an iDRAC endpoint to one or more ESXi host names so the portal
 * can show "this host's server power" when a host is clicked. Edited through the
 * admin API; supports CSV/JSON bulk import.
 */

import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { hostnameBlockReason } from '../util/ssrfBlock.js'; // v2.537: 등록 시 SSRF 정적 가드(= collector/registry.js ssrfBlockReason — 69회차: 판정이 읽은 이름으로)
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError, autoWriteRefusal, manualRemoteWriteRefusal } from '../util/registryCore.js'; // v2.743(감사 EDGE-01): 형제 등록부와 같은 로드 오류 판정(corruptOnlyReason 포함) · v2.744(EDGE-03) 자동 저장 거절
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js'; // 자격증명 저장 방식(평문/암호화, v2.296) — 로드 시 복호·저장 시 봉인
import { describeError } from '../util/errors.js';
import { retryTransient } from '../util/resilientFetch.js';
import { fetchPower, fetchInventory } from './redfish.js';
import { testOme } from './ome.js';
import { expandIpList } from './iprange.js';
import { bumpFleetRev } from '../insights/fleetRev.js';
import { removeInventory, markInventoryStale } from './invCache.js';
import { idracTagNow, noteTagWritten, forgetTagNotes } from './deviceTag.js';
import { deviceTagOf } from '../bmusage/commonTag.js';
import { removeSensorDetail } from './sensorDetailCache.js';
import { clearSensorSeries } from './sensorStore.js';
import { parseCsvRows } from '../util/csv.js';
import { planRestore } from '../bmusage/onboard/restorePlan.js';
import { accessMoved, dropCarriedSecrets } from '../util/secretCarry.js'; // v2.503: 접속처 변경 시 저장 비밀 폐기(공용 판정)
import { logAudit } from '../audit.js'; // v2.770(점검 R5-E4-01): 스캔 교체로 지운 등록을 감사 로그에 남긴다
import { canonIdracHost, judgeIdracHost, canonIdracForm, savedCarryKey, savedHostMoves, spotOf, NAME_LONG_REASON } from './hostForm.js'; // 66회차 R66W-2: 주소 꼴 하나(순수 모듈 — 끝 '/' 제거(155회차 선형)도 그쪽)

// 삭제된 서버의 파생 캐시 정리 — 안 하면 인벤토리(디스크 영속)와 센서 시계열(메모리, 서버당
// 최대 1440샘플×64센서)이 프로세스 수명 내내 남아 서버 등록/삭제 반복 시 무한 증식한다.
const _onGone = [];
/** 등록이 지워진 뒤 부른다(`fn(지운 id[])`) — 등록부가 모르는 쪽의 기록(온보딩 공통 계정의 사본 기록 — onboard/refs.js)을 치우는 자리. 던져도 지우기는 끝난 것이다. */
export function onServersGone(fn) { _onGone.push(fn); }
function dropDerivedCaches(ids) {
  if (ids.length) for (const fn of _onGone) { try { fn(ids); } catch (e) { console.warn(`[idrac] 지운 서버의 기록을 치우지 못했습니다(${e?.code || e?.name || 'Error'})`); } }
  for (const id of ids) {
    try { removeInventory(id); forgetTagNotes(id); } catch { /* best effort */ }
    try { removeSensorDetail(id); } catch { /* best effort */ }
    try { clearSensorSeries(id); } catch { /* best effort */ }
  }
}

/**
 * 등록이 바뀌어 저장해 둔 인벤토리가 **앞 장비의 것일 수 있을 때** 버리거나 다시 읽게 한다(74회차 R74S-3 — '지금 어느 장비인가' 는 인벤토리의 태그가 먼저다 · deviceTag.js).
 *  · 접속처가 바뀜 · 인벤토리와 다른 태그로 다시 등록함(스캔은 방금 장비에게 물은 것이라 등록값이 그대로여도) → 버린다. 다음 수집이 새로 읽는다.
 *  · 비밀번호만 바뀜 → 장비를 바꾸고 새 비밀번호를 넣은 것일 수 있다: 다음 수집에서 바로 다시 읽는다(30분을 기다리지 않는다). 포탈이 스스로 바꾼 비밀번호(sameDevice)는 아니다.
 *  · 버린 것은 다음 주기가 새로 읽는다(인벤토리가 없으면 읽을 차례다 · 앞 접속처를 읽던 중이던 수집은 늦게 끝나도 받지 않는다 — invCache.js) — 다시 읽기 표지는 버리지 않은 것에만 세운다.
 *  · 태그가 새로 적힌 때를 남긴다(77회차 R77S-6 — 엣지가 맡은 서버는 이 포탈에 버릴 인벤토리가 없다. 그 뒤에 읽은 것이 없으면 엣지의 옛 태그가 '지금 것' 이 되지 않게 · deviceTag.js decideDevice).
 */
function staleInventory(prev, next, { scanned = false, sameDevice = false } = {}) {
  if (!next || next.type === 'ome') return;
  const tag = deviceTagOf(next.serviceTag); const fresh = scanned ? !!tag : tag !== deviceTagOf(prev?.serviceTag);   // 비운 것도 새로 적은 것이다 — 그 앞에 들은 말(said)을 잇지 않는다
  const note = () => noteTagWritten(next.id, { read: scanned });
  if (!prev) { note(); return; }
  const read = idracTagNow({ id: next.id });
  const other = !!tag && !!read && tag !== read && (scanned || tag !== deviceTagOf(prev.serviceTag));
  const moved = accessMoved({ host: savedCarryKey(prev.host) }, { host: next.host }, ['host']);
  if (moved || other) { removeInventory(next.id); forgetTagNotes(next.id); }
  if (fresh || moved) note();
  if (!moved && !other && !sameDevice && prev.password !== next.password) markInventoryStale(next.id);
}

const FILE = path.join(config.configDir, 'idrac.json');

/** v2.742(감사 DEV-01): 스캔 엔트리 id 정규화 — 글자 128자, 제어 문자가 있으면 버린다(빈 문자열 = 표지 없음). */
function cleanScanRangeId(v) {
  const s = String(v ?? '').trim();
  if (!s || s.length > 128 || [...s].some((c) => c.charCodeAt(0) < 32)) return '';
  return s;
}

/** 등록 host('https://10.0.0.5' 등)의 주소 부분. 못 읽으면 ''. */
function hostAddrOf(host) {
  const h = String(host || '').trim();
  if (!h) return '';
  try { return new URL(/^https?:\/\//i.test(h) ? h : `https://${h}`).hostname.replace(/^\[|\]$/g, ''); }
  catch { return ''; }
}

/**
 * v2.742(감사 DEV-01): 스캔 '교체'(replace-datacenter)가 지울 수 있는 기존 항목 판정 — **그 스캔 엔트리가 등록한 서버만**.
 *   한 법인에 서비스별 스캔 엔트리를 여럿 두는 것이 설계인데(scanRanges.js 머리말), 예전 교체는 법인 전체를 지워 같은 법인의 다른
 *   엔트리가 등록한 서버(자격증명·인벤토리·센서 시계열 포함)를 매 주기 지웠다. 이제 지우는 것은
 *   ① 같은 엔트리 id 표지(scanRangeId)가 붙은 항목 ② 표지가 없는 옛 스캔 등록 항목 중 **주소가 그 엔트리 대역 안**에 있는 것뿐이다.
 *   ②의 '옛 스캔 등록' 은 registerScanned 가 늘 만들던 모양(id == 접속 주소)으로 가린다 — id 를 사람이 정한 수동 등록과
 *   다른 엔트리 표지가 붙은 항목·OME 연결은 남긴다. 대역을 모르면(ranges 없음) ②는 아무것도 지우지 않는다(추측하지 않는다).
 * @returns {(s:object) => boolean}
 */
export function makeScanReplaceScope({ scanRangeId = '', ranges = null } = {}) {
  const rid = cleanScanRangeId(scanRangeId);
  const text = Array.isArray(ranges) ? ranges.filter(Boolean).join('\n') : String(ranges || '');
  let ipSet = null;
  if (text.trim()) { try { ipSet = new Set(expandIpList(text).ips); } catch { ipSet = null; } }
  return (s) => {
    if (!s || s.type === 'ome') return false;
    const tag = cleanScanRangeId(s.scanRangeId);
    if (tag) return !!rid && tag === rid;
    if (!ipSet || !ipSet.size) return false;
    const addr = hostAddrOf(s.host);
    return !!addr && String(s.id) === addr && ipSet.has(addr);
  };
}

// copy-on-read 캐시 — 분석 라우트들이 요청 하나에서 loadRegistry()를 여러 번 부르며 매번
// readFileSync+JSON.parse(수백~수천 엔트리)를 반복했다. mtime/size 가 같으면 파싱을 건너뛰고
// '구조 복사본'을 돌려준다(호출부는 지금처럼 자유롭게 수정→save 가능 — 공유 객체 아님).
let _regCache = null; // { mtimeMs, size, servers }

/**
 * v2.743(감사 EDGE-01): 등록부 파일을 **읽지 못했다**는 사실(형제 등록부 storage·sanswitch·pdu·cvp·bmstor 와 같은 `util/registryCore.js`
 *   판정). 예전에는 손상 → preserveCorrupt → 빈 목록 뒤에 아무 표지가 없어, 엣지 `/api/collector/export` 가 200 + `servers:[]`·전력 0 을
 *   보냈고 중앙 puller 가 그것을 정상 pull 로 받아 **그 법인의 위임 서버·원격 전력을 통째로 지웠다**(재현). 원본은 `.corrupt.<시각>` 으로
 *   옮겨지므로 다음 pull·재시작 뒤에도 계속 0대였다 — 그래서 '원본 없이 보존본만 남은' 경우(corruptOnlyReason)도 못 읽은 것으로 본다.
 *   풀리는 때: 저장이 성공했을 때(saveRegistry) · 다시 나타난 파일을 정상으로 읽었을 때(사람이 보존본을 되돌린 경우).
 */
const loadErr = makeLoadError({ label: 'iDRAC 등록부', file: FILE });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
/**
 * @returns {null|{at:number, reason:string}} 못 읽었으면 사유. 판정 비용: 파일이 있으면 stat 1회(캐시가 맞으면 복제 없음), 없으면 설정 폴더 목록 1회.
 * 66회차(45회차 관찰 ② — 20회차부터 '다음 점검 후보'): 예전에는 loadRegistry() 를 불러 등록부 전체를 structuredClone 하고 버렸다 —
 *   랙 흡수(material.js fleetSourceGaps) · 랙 라우트가 loadRegistry 바로 뒤에 이것을 불러 한 동기 덩어리에서 등록부를 두 번 복제했다
 *   (6만 대 실측: 이 함수 81~156ms · 흡수 한 덩어리 196~349ms → 복제 없는 읽기로 121~200ms). 판정에 필요한 것은 캐시 · 오류 상태 갱신뿐이다.
 */
export function registryLoadError() {
  _loadFrozen();
  loadErr.checkCorruptOnly(FILE); // 오류가 이미 있거나 파일이 있으면 아무것도 하지 않는다
  return loadErr.get();
}

/**
 * v3.74.1: iDRAC 폴러가 실제로 폴링하는 등록 항목인가(iDRAC 서버 · OME 연결 공통) — 활성 · 주소 · 계정 · 비밀번호 있음 · mock 데모 잔존 아님.
 *   폴러(idrac/poller.js)와 서비스 점검 '전력 수집' 행(폴 대상이 있는데 값이 없으면 주의)이 같은 함수를 쓴다 — 폴러가 건너뛰는 항목을
 *   '출처' 로 세면 그 행이 영영 '주의' 였다(반증 3회차 R4). 건너뛰는 이유 문구는 폴러의 skipReason 이 말한다.
 * @param {object} s 등록 항목
 */
export function isIdracPollTarget(s) {
  return !!s && typeof s === 'object' && s.enabled !== false && !!s.host && !!s.username && !!s.password && !String(s.id).startsWith('mock-');
}

// 결정(78 남긴 것 ①): parse 실패(형식 · 복호 포함 — 예전 try 블록과 같은 범위)만 손상이다.
const parseServers = (text) => { const parsed = JSON.parse(text); return openSecretsDeep(Array.isArray(parsed?.servers) ? parsed.servers : []); }; // 캐시는 평문 보관(v2.296) — 소비 코드 무변경
const WHAT = 'iDRAC 등록부(idrac.json)';
/** 캐시는 깊게 얼린다(v3.80) — 읽기 전용 공유본(loadRegistryShared)을 받은 쪽이 고치면 조용히 캐시를 더럽히지 않고 그 자리에서 던진다. */
function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); for (const k of Object.keys(v)) deepFreeze(v[k]); }
  return v;
}
/**
 * 읽기 전용 공유본(v3.80 — 2026-12-04 멈춤 프로파일 기동 94~96초: bmusage 주기 시작 · 전력 합계가 부를 때마다 등록부 전체를 structuredClone 했다 —
 *   데모 등록부 한 번 약 20~35ms · 한 주기에 여러 번). **고치지 않는 호출부만** 쓴다(깊게 얼린 캐시 그대로 — 고치면 TypeError). 고칠 호출부는 loadRegistry(복사본).
 *   못 읽음 · 파일 없음 판정은 loadRegistry 와 같다(같은 코어). 판정만 하는 registryLoadError · registryWriteRefusal 도 이 공유본으로 본다(66회차 — 복제하지 않는다).
 */
export function loadRegistryShared() { return _loadFrozen(); }
/** 등록 목록의 **복사본**(호출부가 자유롭게 고친 뒤 저장해도 캐시와 섞이지 않는다 — copy-on-read). structuredClone 은 얼림을 옮기지 않는다. */
export function loadRegistry() { return structuredClone(_loadFrozen()); }
function _loadFrozen() {
  // ⚠ 파일이 없을 때의 corruptOnlyReason 판정(설정 폴더 목록)은 여기서 하지 않는다 — loadRegistry 는 요청·폴러마다 불리고,
  //   iDRAC 등록이 없는 엣지는 파일이 없는 것이 정상이다. 판정은 registryLoadError() 가 한다(export 라우트가 부른다).
  let st = null;
  try { st = fs.statSync(FILE); } catch (e) {
    if (e?.code === 'ENOENT') { _regCache = null; return []; }
    // 그 밖의 stat 실패(상위 폴더 권한 등)는 아래 읽기가 읽기 오류로 판정한다
  }
  if (st && _regCache && !loadErr.readPending() && _regCache.mtimeMs === st.mtimeMs && _regCache.size === st.size) return _regCache.servers;
  // v2.322: 파싱 실패 시 손상본 보존(빈 목록 반환이 다음 저장으로 전 자격증명 소거 방지 — loadErr.read 가 preserveCorrupt) · v2.743(EDGE-01): 조용한 빈 목록 금지(export 503).
  // 결정(78 남긴 것 ①): 읽기 오류(EACCES · EIO · EISDIR)는 손상이 아니다 — 원본을 그대로 두고 · 캐시하지 않고(30초마다 다시 읽음) · 저장을 거절한다(saveRegistry).
  const r = loadErr.read(FILE, parseServers);
  if (r.kind === 'ok') {
    const servers = deepFreeze(r.value);
    _regCache = st ? { mtimeMs: st.mtimeMs, size: st.size, servers } : null;
    loadErr.clear(); // v2.743(EDGE-01): 파일을 정상으로 읽었다(보존본을 되돌린 경우 포함)
    return servers;
  }
  _regCache = null;
  return [];
}
/** 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다(66회차: 복제 없이). 손상(보존본)은 예전처럼 관리자 저장을 막지 않는다. */
export function registryWriteRefusal() { _loadFrozen(); return loadErr.writeRefusal(WHAT); }

function saveRegistry(list) {
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로도 읽기 오류 중에 원본을 보존본도 없이 덮지 않는다(던진다)
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep({ servers: list }), null, 2), { mode: 0o600 }); // 암호화 모드면 password 봉인
  loadErr.clear(); // v2.743(EDGE-01): 저장이 성공하면 그때부터는 관리자가 다시 만든 목록이 진실이다(형제 등록부와 같다)
  // 방금 쓴 내용으로 캐시 즉시 동기화(다음 읽기의 재파싱 회피). 실패 시 캐시 무효화가 안전.
  try {
    const st = fs.statSync(FILE);
    _regCache = { mtimeMs: st.mtimeMs, size: st.size, servers: deepFreeze(structuredClone(list)) };
  } catch { _regCache = null; }
  // 레지스트리(서버 vcenterId·멤버십) 변경은 통합 인벤토리/전력 집계에 영향 → 플릿 캐시 무효화.
  bumpFleetRev();
}

/** Strip the password before returning an entry to the client. */
export function redact(s) {
  const { password, credCopy: _copy, ...rest } = s; void _copy;   // 사본 표지(credCopy)는 서버 안에서만 쓴다
  return { ...rest, hasPassword: Boolean(password) };
}

export function listRegistry() {
  return loadRegistry().map(redact);
}

/**
 * The set of ESXi host names an entry should match against, lower-cased.
 * Includes explicit hostNames plus the server name and service tag as
 * convenience aliases.
 */
export function matchKeys(entry) {
  const keys = new Set();
  for (const n of entry.hostNames || []) if (n) keys.add(String(n).trim().toLowerCase());
  if (entry.name) keys.add(String(entry.name).trim().toLowerCase());
  if (entry.serviceTag) keys.add(String(entry.serviceTag).trim().toLowerCase());
  return [...keys];
}

// iDRAC 주소 꼴은 `./hostForm.js canonIdracHost` 하나(65 · 66회차 — 규칙 · 까닭은 그 파일 머리말). 등록부 밖(온보딩 분석 — 순수 모듈)도 같은 함수를 쓰게 떼어 냈다(66회차 R66W-2).
export { canonIdracHost, canonIdracForm, idracHostStages, QUERY_REASON, SCHEME_LIKE_REASON, SPACE_REASON, ORPHAN_MARK_REASON, READ_DIFF_REASON, EMPTY_PART_REASON, EMPTY_NAME_REASON, NONCANON_IP_REASON, NAME_LONG_REASON, MARK_RUN_REASON, HOST_LONG_REASON, HOST_JUDGE_MAX } from './hostForm.js';

/**
 * 2026-12-22 랙 R71M-1 — 저장된 계정명 · 비밀번호가 **온보딩 공통 iDRAC 계정을 복사한 그대로**라는 표지(`credCopy` = 그 계정 id · keyStore.js). 온보딩 적용만 이 심볼로 적고(JSON 본문으로는 못 적는다),
 *   비밀번호 · 계정명이 다른 길로 바뀌면(비밀번호 일괄 변경 · 손 수정 · 가져오기 · 주소 이동으로 버림) 이 저장 함수가 지운다. 그래서 공통 계정과 값이 다를 때
 *   표지가 있으면 '계정이 바뀌었다 — 다시 복사', 없으면 '이 서버만 따로 바뀌었다 — 그대로' 다(순서 · 시각에 기대지 않는다).
 */
export const CRED_COPY = Symbol('credCopy');
/** Validate + normalize an incoming server payload. Returns [entry, error]. */
/** 155회차: 등록 · 연결 테스트가 받는 host 길이 상한(스킴 · 포트 · 경로 포함 — horizon · 수집 서버 URL 과 같은 2,048자). */
export const HOST_MAX_LEN = 2048;
function normalize(body, existing = null) {
  const e = existing ? { ...existing } : {};
  const id = String(body.id ?? e.id ?? '').trim();
  const name = String(body.name ?? e.name ?? '').trim();
  let host = String(body.host ?? e.host ?? '').trim();
  const username = String(body.username ?? e.username ?? '').trim();
  const type = (body.type ?? e.type ?? 'idrac') === 'ome' ? 'ome' : 'idrac';

  if (!id) return [null, 'id는 필수입니다.'];
  if (id.length > 128 || [...id].some((c) => c.charCodeAt(0) < 32)) return [null, 'id에 사용할 수 없는 문자가 있습니다.'];
  if (!name) return [null, 'name(서버 표시 이름)은 필수입니다.'];
  if (!host) return [null, type === 'ome' ? 'OME 주소(host)는 필수입니다.' : 'iDRAC 주소(host)는 필수입니다.'];
  if (!username) return [null, 'username은 필수입니다.'];

  // 155회차(실측): 길이를 **정규식보다 먼저** 자른다 — 예전에는 상한이 없고 끝 '/' 를 /\/+$/ 로 지워, '/' 가 길게 이어진 host 한 줄(관리자 등록 · CSV 칸 · 본문 1MB)이
  //   이벤트 루프를 막았다(4만 자 0.69초 · 8만 자 2.4초 — O(n²)) · 그 host 는 그대로 등록부에 저장됐다. 루트 규칙 ‘길이를 먼저 자르고 선형으로’.
  if (host.length > HOST_MAX_LEN) return [null, `host 가 너무 깁니다(최대 ${HOST_MAX_LEN.toLocaleString('en-US')}자).`];
  // Accept a bare IP/hostname and normalize to https://host — 꼴은 `canonIdracHost` 하나(65회차 R65S-1 — 대소문자 · 역빗금 · 겹친 스킴 · 다른 스킴).
  // 69회차 R69L-1(구조 재설계): 판정이 URL 로 읽은 이름(`judged.name`)을 아래 SSRF 판정이 그대로 쓴다 — 같은 주소를 URL 로 다시 읽지 않는다(판정 하나에 URL 읽기 한 번).
  const judged = judgeIdracHost(host);
  if (judged.issue) return [null, judged.issue];
  host = judged.host;
  // 160회차(155 F2 반증 — 재현): 상한은 **저장되는 꼴**(스킴을 붙인 뒤)에도 건다 — 위 검사만으로는 스킴 없는 2,041~2,048자 host 가 등록은 되고
  //   ‘https://’ 가 붙어 2,049자 넘게 저장돼, 그 뒤의 모든 수정(이름 · 사용 여부 · 병합 가져오기)이 저장값을 다시 읽다 '너무 깁니다' 로 거절됐다(지우기만 가능).
  if (host.length > HOST_MAX_LEN) return [null, `host 가 너무 깁니다(최대 ${HOST_MAX_LEN.toLocaleString('en-US')}자 — 스킴 포함).`];
  // v2.537(인증·인가 3차 감사): 루프백·링크로컬·우회표기 차단 — storage/sanswitch/pdu 등록부와 같은 규칙.
  // 이 등록부는 v2.536 까지 host 를 **검사 없이** 받았다(형식 정규화만). 폴러가 그 host 로 Redfish
  // 자격증명(Basic/Digest)을 보내므로 등록 = 접속이다. bulkAddByIps·registerScanned 도 importServers
  // → normalize 를 지나므로 여기 한 곳이 전 경로를 덮는다(우회 경로를 만들지 말 것).
  const ssrf = hostnameBlockReason(judged.name);   // 69회차: = ssrfBlockReason(host)(저장 꼴은 늘 'http(s)://' · '?' '#' 없음) — URL 을 다시 읽지 않는다
  if (ssrf) return [null, `host 거부: ${ssrf}`];

  // hostNames: ESXi host name(s) this iDRAC maps to. Accept array or
  // comma/space/newline-separated string. (OME auto-discovers devices, so
  // hostNames is optional/ignored there.)
  let hostNames = body.hostNames ?? e.hostNames ?? [];
  if (typeof hostNames === 'string') hostNames = hostNames.split(/[,\n\r]+/);
  hostNames = [...new Set((hostNames || []).map((h) => String(h).trim()).filter(Boolean))];

  const entry = {
    id, name, host, username, type,
    password: body.password ? String(body.password) : e.password || '',
    serviceTag: String(body.serviceTag ?? e.serviceTag ?? '').trim(),
    vcenterId: String(body.vcenterId ?? e.vcenterId ?? '').trim(), // 명시 지정 시 전력이 이 vCenter로 귀속(이름·태그 매칭보다 우선)
    datacenterId: String(body.datacenterId ?? e.datacenterId ?? '').trim(), // 소속 법인(DataCenter) — iDRAC 스캔으로 수집한 물리 서버의 법인 귀속
    hostNames,
    enabled: body.enabled != null ? Boolean(body.enabled) : (e.enabled != null ? e.enabled : true),
  };
  // v2.610: BMC 벤더 — 'hpe'(iLO) 만 기록한다. 없으면 Dell iDRAC(예전 항목 전부가 그렇다 — 파일을 바꾸지 않는다).
  //   v2.611 정정(감사 RECENT2611-06): 예전 주석은 '폴러는 이 값으로 Dell 전용 경로를 건너뛴다' 였는데 **사실이 아니다** —
  //   `idrac/poller.js` 는 vendor 를 보지 않는다(표준 Redfish 경로라 HPE 에도 그대로 돈다). 이 값을 실제로 읽는 곳은
  //   `bmusage/targets.js`(HPE 에 Dell 전용 racadm 대체 경로를 걸지 않는다) · `idrac/redfish.js` 의 서비스태그 추출
  //   (HPE 는 SerialNumber 우선) · `idrac/scanPoller.js`·`localScan.js`(replace 강등 판정 — v2.743 부터 hasHpeInScanReplaceScope) 다.
  //   그래서 이 값이 사라지면(가져오기 replace) 그 판단이 조용히 Dell 쪽으로 돌아간다 — CSV 가져오기도 vendor 열을 받는다.
  const vendor = normVendor(body.vendor !== undefined ? body.vendor : e.vendor);
  if (vendor) entry.vendor = vendor;
  // v2.742(감사 DEV-01): 이 서버를 등록한 **스캔 엔트리 id**(idrac-scan-ranges.json 의 엔트리 키) — 'replace-datacenter' 교체가
  //   법인 전체가 아니라 그 엔트리가 등록한 서버만 지우게 하는 표지다. 없으면(수동 등록·구버전 스캔 등록) 필드를 만들지 않는다
  //   (예전 항목의 파일 모양을 바꾸지 않는다). 수동 편집·병합 가져오기는 저장값을 이어받는다.
  const scanRangeId = cleanScanRangeId(body.scanRangeId !== undefined ? body.scanRangeId : e.scanRangeId);
  if (scanRangeId) entry.scanRangeId = scanRangeId;

  // ⚠ 보안 불변조건(v2.503, 감사 S1 #6) — **접속처가 바뀌면 저장 비밀을 승계하지 않는다.**
  // 판정은 `util/secretCarry.js` 하나로 한다(각자 구현하면 다음 스토어에서 또 빠진다 — v2.500 H1/H2/H4).
  // 이 파일은 v2.500 에서 '추정' 으로만 남아 있던 나머지 스토어 중 하나이고, 이번에 코드로 확인됐다:
  // `{host:'https://vc.attacker.example', password:''}` 로 저장하면 host 만 바뀌고 저장 비밀번호가
  // 그대로 남아, 다음 수집 주기에 **운영 계정·비밀번호가 그 호스트로 평문 전송**된다.
  // v2.480 의 "연결 테스트는 host 를 저장값으로 고정" 은 테스트 라우트만 막으므로 저장 1회로 우회된다.
  // 버린 키는 호출부가 `droppedSecrets` 로 받아 '비밀번호를 다시 입력하세요' 를 안내한다.
  // v2.770(점검 R5-E4-02): 비교는 **정규화한 값**으로 한다 — 예전에는 원문 body.host('10.0.0.5')를 저장값('https://10.0.0.5')과 비교해
  //   같은 주소를 스킴 없이 보낸 병합 가져오기·수정이 '이동' 으로 판정돼 비밀번호가 지워졌다. 스킴은 여전히 비교한다(http↔https 는 이동).
  // 66회차 R66W-3: 저장값 쪽도 같은 꼴로(`savedCarryKey` — 겉모양만 다른 옛 저장값은 지금 꼴 · 옛 판이 겹쳐 저장해 접속처가 바뀌는 값은 원문이라 늘 '이동').
  const droppedSecrets = existing && accessMoved({ ...existing, host: savedCarryKey(existing.host) }, { host, username }, ['host', 'username'])
    ? dropCarriedSecrets(entry, body, ['password']) : [];
  const copyOf = body[CRED_COPY] || (e.credCopy && entry.password === e.password && entry.username === e.username ? e.credCopy : '');
  if (copyOf) entry.credCopy = String(copyOf).slice(0, 64);
  return [entry, null, droppedSecrets];
}

/**
 * 7b 온보딩 — 저장과 같은 규칙의 입력 검증(순수 · 단일 소스 — normalize 를 그대로 부른다). 통과면 null, 아니면 사유.
 * 정규화한 host 도 돌려준다(분석이 기존 항목과 주소를 대조할 때 저장과 같은 꼴로 본다).
 */
export function idracInputIssue(body = {}, existing = null) {
  const [entry, err, dropped] = normalize(body, existing);
  // 68회차 R68W-2(W 재현 · 7b 온보딩부터): 저장과 같은 판정으로 '이 값으로 저장하면 저장 비밀번호를 버리는가'(접속처 이동 — 본문에 비밀번호가 없을 때)도 돌려준다.
  //   분석이 '기존 계정을 그대로 둡니다' 라고 말한 뒤 적용(merge)이 비밀번호를 조용히 버렸다.
  return err ? { issue: err, host: '' } : { issue: null, host: entry.host, ...(Array.isArray(dropped) && dropped.includes('password') ? { dropsSecret: true } : {}) };
}

export function addServer(body) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①)
  const list = loadRegistry();
  const [entry, err] = normalize(body);
  if (err) return { ok: false, reason: err };
  if (list.some((s) => s.id === entry.id)) return { ok: false, reason: `이미 존재하는 id: ${entry.id}` };
  list.push(entry);
  saveRegistry(list);
  staleInventory(null, entry);
  return { ok: true, server: redact(entry) };
}

/** @param {{sameDevice?:boolean}} [o] sameDevice = 포탈이 그 장비의 비밀번호를 스스로 바꾼 뒤의 저장(credsync) — 인벤토리를 다시 읽을 까닭이 없다 */
export function updateServer(id, body, { sameDevice = false } = {}) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①): '없는 서버' 보다 먼저
  const list = loadRegistry();
  const idx = list.findIndex((s) => s.id === id);
  if (idx === -1) return { ok: false, reason: `없는 서버: ${id}` };
  const prev = list[idx]; const [entry, err, droppedSecrets] = normalize({ ...body, id }, prev);
  if (err) return { ok: false, reason: err };
  list[idx] = entry;
  saveRegistry(list);
  staleInventory(prev, entry, { sameDevice });
  return { ok: true, server: redact(entry), droppedSecrets };
}

/** 7b(감사 L-6): 여러 항목을 **한 번** 원자적으로 지운다(id 마다 쓰지 않는다). 등록부를 못 읽었으면 쓰지 않는다. 지운 id 목록. */
export function removeServersBatch(ids = []) {
  const list = loadRegistry();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', reason: 'iDRAC 등록부를 읽지 못해 지우지 않았습니다.' };
  const drop = new Set((Array.isArray(ids) ? ids : []).map((x) => String(x)));
  const removed = list.filter((s) => drop.has(String(s.id))).map((s) => s.id);
  if (!removed.length) return { ok: true, removed: [] };
  saveRegistry(list.filter((s) => !drop.has(String(s.id))));
  dropDerivedCaches(removed);
  return { ok: true, removed };
}

/**
 * 69회차 R69W-1: 보관해 둔 항목(중앙 → 엣지 이동 취소)을 **원래 모습 그대로** 되살린다 — 부르는 곳은 `bmusage/onboard/moveHold.js` 하나.
 *   새 접속처 · 새 비밀을 받는 쓰기가 아니다(이 등록부에 있던 항목 그대로).
 *   무엇을 넣지 않는지(같은 서버가 이미 있다)는 `bmusage/onboard/restorePlan.js`(OS 등록부와 같은 판정).
 */
export function restoreServersRaw(entries = []) {
  const list = loadRegistry();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', reason: 'iDRAC 등록부를 읽지 못해 되살리지 않았습니다.' };
  const p = planRestore(list, entries, { addrOf: restoreAddr, isScan: untouchedScan });
  if (p.add.length) saveRegistry([...list, ...p.add]);
  return { ok: true, restored: p.add.map((s) => s.id), skipped: p.same, renamed: p.renamed, twins: p.twins };
}

const lc = (v) => String(v ?? '').trim().toLowerCase();
/** 스캔(· 주소 일괄 등록)이 만든 뒤 사람이 손대지 않은 등록인가(77회차) — 법인이 없고, 번호는 주소 · 이름은 주소나 장비가 말한 것이다. */
const untouchedScan = (s) => { const at = hostAddrOf(s.host); const id = String(s.id); return !!at && (id === at || id.startsWith(`${at}-`)) && !lc(s.vcenterId) && !s.credCopy && [id, at, s.serviceTag, ...(s.hostNames || [])].some((n) => lc(n) === lc(s.name)); };
const restoreAddr = (s) => canonIdracForm(String(s.host ?? '').slice(0, HOST_MAX_LEN)).host.toLowerCase();
/**
 * 보관한 항목을 지금 되살리면 id 가 바뀌는 것의 (앞) id 들 — 그 id 의 등록 항목은 보관한 서버가 아니라 **다른 서버**다(같은 서버를 다시 등록한 것이면 들지 않는다 — 되살리기와 같은 판정).
 *   공통 계정의 사본 기록은 등록 id 라, 이 판정이 없으면 그 다른 서버를 사본으로 읽는다(73회차). 쓰지 않는다.
 */
export function idsOfOtherServer(held = []) {
  const ids = new Set(_loadFrozen().map((s) => String(s.id)));
  if (!held.some((e) => ids.has(String(e.id)))) return new Set();
  return new Set(planRestore(_loadFrozen(), held, { addrOf: restoreAddr, isScan: untouchedScan }).renamed.map(([from]) => from));
}

/** 표지 고치기 하나(순수) — 항목 → 새 항목(바뀔 것이 없으면 같은 객체). 등록부와 이동 보관(moveHold.js)이 같은 규칙을 쓴다. */
export function copyMarker({ accountId = '', set = [], clear = [] } = {}) {
  const on = new Set(accountId ? set.map(String) : []); const off = new Set(clear.map(String));
  return (s) => {
    const { credCopy = '', ...rest } = s; const want = on.has(String(s.id)) ? String(accountId) : (off.has(String(s.id)) ? '' : credCopy);
    return want === credCopy ? s : (want ? { ...rest, credCopy: want } : rest);
  };
}
/** 보관 중인 항목의 비밀번호만 바꾼 새 항목(순수) — 다른 값이 되면 사본 표지도 지운다(normalize 와 같은 규칙). */
export function withPassword(entry, password) {
  const { credCopy, ...rest } = entry;
  return { ...rest, password, ...(credCopy && entry.password === password ? { credCopy } : {}) };
}
/**
 * 사본 표지를 고친다(값은 그대로) — `set`(id 목록)에는 그 공통 계정의 표지를, `clear`(id 목록)에서는 지운다. 바뀐 것이 있을 때만 한 번 쓴다.
 *   공통 계정을 바꾸기 직전(`onboard/refs.js`)과 비밀번호 일괄 변경이 공통 계정을 새 값으로 바꾼 뒤(`pwrotate/credsync.js`)에 부른다.
 */
export function markCredCopies({ accountId = '', set = [], clear = [] } = {}) {
  const refused = registryWriteRefusal(); if (refused) return refused;
  const mark = copyMarker({ accountId, set, clear });
  let changed = 0;
  const next = _loadFrozen().map((s) => { const m = mark(s); if (m !== s) changed += 1; return m; });
  if (changed) saveRegistry(next);
  return { ok: true, changed };
}

export function removeServer(id) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①): '없는 서버' 보다 먼저
  const list = loadRegistry();
  const next = list.filter((s) => s.id !== id);
  if (next.length === list.length) return { ok: false, reason: `없는 서버: ${id}` };
  saveRegistry(next);
  dropDerivedCaches([id]);
  return { ok: true };
}

/**
 * Import a list of servers. `mode` 'merge' (default) upserts by id; 'replace'
 * swaps the whole registry. Returns { ok, mode, added, updated, skipped[], total }.
 */
export function importServers(incoming, mode = 'merge', { replaceScope = null, scanned = false } = {}) {
  if (!Array.isArray(incoming)) return { ok: false, reason: 'servers 배열을 찾을 수 없습니다.' };
  // 93회차 F2: 등록부 읽기 오류면 먼저 409 결과로 — 예전에는 saveRegistry 의 마지막 방어선(assertWritable)이 던져
  //   가져오기 · 일괄 등록 · 스캔 등록 · 온보딩이 사유 없는 'bad request'(전역 오류 처리기)나 예외를 받았다(addServer 와 같은 순서).
  { const refused = registryWriteRefusal(); if (refused) return { ...refused, mode, added: 0, updated: 0, skipped: [] }; }
  const existing = loadRegistry();
  // mode:
  //  - 'replace'            : 레지스트리 전체 교체(기존 모두 삭제 후 incoming만)
  //  - 'replace-vcenter'    : incoming에 등장한 소속 vCenter의 기존 항목만 삭제 후 교체(다른 vCenter는 유지)
  //  - 'replace-datacenter' : incoming에 등장한 소속 법인(DataCenter)의 기존 항목만 삭제 후 교체(다른 법인은 유지)
  //  - 'merge'(기본)        : id 기준 upsert
  // 먼저 incoming을 검증해 '유효 항목'만 추린다(검증 실패 항목은 skip).
  const skipped = [];
  const valid = [];
  let scopeKept = null; // v2.742: replace-datacenter + replaceScope 일 때 범위 밖이라 남긴 같은 법인 항목 수
  // v2.770(점검 R5-E4-02): 접속처 이동으로 저장 비밀번호를 버린 항목 — 예전에는 normalize 의 droppedSecrets 를 버려 응답에 남지 않았고
  //   폴러는 '비밀번호 미저장' 으로 조용히 제외했다. updateServer 처럼 호출부가 '비밀번호를 다시 입력하세요' 를 말할 수 있게 싣는다.
  const droppedSecrets = [];
  for (const raw of incoming) {
    const base = mode === 'replace' ? null : existing.find((s) => s.id === raw?.id);
    const [entry, err, dropped] = normalize(raw || {}, base);
    if (err) { skipped.push({ id: raw?.id || '(id 없음)', reason: err }); continue; }
    if (Array.isArray(dropped) && dropped.length) droppedSecrets.push({ id: entry.id, keys: dropped });
    valid.push(entry);
  }
  let result;
  if (mode === 'replace') result = [];
  else if (mode === 'replace-vcenter') {
    // 삭제 대상 vCenter는 '유효한 incoming'이 실제 존재하는 vCenter로 한정한다.
    // (검증 실패로 0건이 된 vCenter의 기존 데이터를 통째로 지우는 사고 방지)
    const vcs = new Set(valid.map((e) => String(e.vcenterId || '').trim()).filter(Boolean));
    result = vcs.size ? existing.filter((s) => !vcs.has(String(s.vcenterId || '').trim())) : [...existing];
  } else if (mode === 'replace-datacenter') {
    // incoming에 등장한 법인(DataCenter)의 기존 항목만 삭제 후 교체(다른 법인은 유지).
    // 유효 incoming이 0건이면 기존을 지우지 않음(블립으로 인한 대량 삭제 방지).
    const dcs = new Set(valid.map((e) => String(e.datacenterId || '').trim()).filter(Boolean));
    // v2.742(감사 DEV-01): replaceScope(스캔 등록 경로가 준다)가 있으면 그 법인 안에서도 **범위 안 항목만** 지운다 —
    //   같은 법인의 다른 스캔 엔트리 등록·수동 등록을 남긴다. 없으면(직접 가져오기) 예전처럼 법인 전체를 교체한다.
    const scoped = typeof replaceScope === 'function';
    const drop = (s) => dcs.has(String(s.datacenterId || '').trim()) && (!scoped || replaceScope(s));
    result = dcs.size ? existing.filter((s) => !drop(s)) : [...existing];
    if (scoped && dcs.size) scopeKept = existing.filter((s) => dcs.has(String(s.datacenterId || '').trim()) && !replaceScope(s)).length;
  } else result = [...existing];
  // 안전장치: 'replace'인데 유효 incoming이 0건이면 전체 삭제하지 않는다(빈/전부무효 CSV로
  // 등록 서버·자격증명이 소실되는 사고 방지). replace-vcenter/datacenter는 위에서 이미 0건 가드됨.
  if (mode === 'replace' && valid.length === 0) {
    return { ok: false, mode, added: 0, updated: 0, skipped, total: existing.length, reason: '가져올 유효한 서버가 없어 전체 교체를 취소했습니다(기존 목록 유지).' };
  }
  let added = 0, updated = 0;
  for (const entry of valid) {
    const idx = result.findIndex((s) => s.id === entry.id);
    if (idx >= 0) { result[idx] = entry; updated++; } else { result.push(entry); added++; }
  }
  saveRegistry(result);
  // replace 계열로 밀려난(교체로 사라진) 서버의 파생 캐시도 정리 — removeServer/deleteServers와 동일.
  const keptIds = new Set(result.map((s) => s.id));
  const droppedIds = existing.filter((s) => !keptIds.has(s.id)).map((s) => s.id);
  if (droppedIds.length) dropDerivedCaches(droppedIds);
  { const was = new Map(existing.map((s) => [s.id, s])); for (const entry of valid) staleInventory(was.get(entry.id), entry, { scanned }); }
  // v2.770(점검 R5-E4-01): 스캔 교체(replaceScope)로 지운 등록 id(= 스캔 등록은 접속 주소)를 싣는다 — 일반 무응답 1회로도 교체가 지우므로
  //   무엇을 지웠는지 결과·감사 로그가 말해야 한다(registerScanned). 상한 200 + 절단 표지.
  const REMOVED_IDS_MAX = 200;
  return {
    ok: true, mode, added, updated, skipped, total: result.length,
    ...(droppedSecrets.length ? { droppedSecrets } : {}),
    ...(scopeKept != null ? { removed: droppedIds.length, scopeKept, removedIds: droppedIds.slice(0, REMOVED_IDS_MAX), removedIdsTruncated: droppedIds.length > REMOVED_IDS_MAX } : {}),
  };
}

/**
 * Bulk-register Dell servers from an IP list that all share the same iDRAC
 * credentials. `ips` is free-form text (one per line; ranges and CIDR allowed).
 * Each IP becomes a server whose id/name/host is the IP and whose hostNames
 * includes the IP (so a host registered by IP auto-matches). Returns a summary
 * including the import result and any IP-parse errors.
 */
export function bulkAddByIps(body) {
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  if (!username) return { ok: false, reason: 'username은 필수입니다.' };
  if (!password) return { ok: false, reason: 'password는 필수입니다.' };

  const { ips, errors, truncated } = expandIpList(body.ips || '');
  if (!ips.length) return { ok: false, reason: 'IP를 한 개 이상 입력하세요.', ipErrors: errors };

  const prefix = String(body.namePrefix || '').trim();
  const vcenterId = String(body.vcenterId || '').trim();
  const slot = body.mode === 'replace' ? (ip) => ({ id: ip }) : slotter();
  const servers = ips.map((ip) => ({
    id: slot(ip).id,
    name: prefix ? `${prefix}${ip}` : ip,
    host: ip,
    username,
    password,
    hostNames: [ip],
    vcenterId,
    enabled: true,
  }));
  const result = importServers(servers, body.mode === 'replace' ? 'replace' : 'merge');
  return { ...result, expanded: ips.length, ipErrors: errors, truncated };
}

/**
 * 스캔 · 주소 일괄 등록이 쓸 등록 번호(77회차). 번호는 주소지만 **번호가 같다고 그 자리의 서버는 아니다** — 사람이 등록의 주소를 고치면(서버를 옮겼다) 번호는 옛 주소로 남는다. 예전에는 옛 주소에 들어온 새 장비를 찾은 스캔이
 *   그 등록을 덮어, 옮긴 서버의 이름 · 법인 · 비밀번호가 사라졌다. 접속처(포트까지)가 다르면 다음 번호(`주소-2`)를 쓴다.
 *   follow(사람이 누르지 않은 스캔) = 이 접속처로 옮겨 온 스캔 등록이 있으면 그 등록이다(하나 더 만들지 않는다).
 * @returns {(ip:string) => {id:string, was:(object|null)}} was = 그 번호의 지금 등록
 */
const ADDR_ID = /^\d{1,3}(?:\.\d{1,3}){3}(?:-\d{1,4})?$/;
function slotter({ follow = false } = {}) {
  const byId = new Map(); const at = new Map();
  for (const s of _loadFrozen()) { const id = String(s.id); if (!ADDR_ID.test(id)) continue; byId.set(id, s); if (follow && !at.has(spotOf(s.host))) at.set(spotOf(s.host), s); }
  return (ip) => {
    const spot = spotOf(ip); let n = 1; const idOf = () => (n === 1 ? ip : `${ip}-${n}`);
    while (byId.has(idOf()) && spotOf(byId.get(idOf()).host) !== spot) n += 1;
    const was = byId.get(idOf()) || at.get(spot) || null;
    return { id: was ? String(was.id) : idOf(), was };
  };
}
/**
 * 사람이 누르지 않은 스캔은 그 등록에 사람이 적은 것(이름 · 법인 · 사용 여부 · 공통 계정 · 호스트 이름)을 되돌리지 않는다(77회차 — 예전에는 CSV 로 붙인 이름 · 법인 · 계정이 다음 주기 스캔에서 사라졌다). 비밀번호는 같은 계정이면
 *   스캔이 방금 로그인한 값이 맞다. 태그가 다르면 다른 장비가 들어온 것이라 새로 적는다. 이름이 주소 · 태그이거나 법인을 정하지 않은 등록의 장비 호스트명이면 스캔이 적은 이름이다.
 */
function keepTyped(raw, was) {
  const a = deviceTagOf(was.serviceTag); const b = deviceTagOf(raw.serviceTag); if (a && b && a !== b) return raw;
  const had = new Set((was.hostNames || []).map(lc)); const name = lc(was.name);
  const made = [raw.id, raw.host, was.serviceTag].some((v) => lc(v) === name) || (had.has(name) && !lc(was.vcenterId));
  return {
    ...raw, name: made ? raw.name : was.name, enabled: was.enabled !== false,
    vcenterId: raw.vcenterId || was.vcenterId, datacenterId: raw.datacenterId || was.datacenterId, serviceTag: raw.serviceTag || was.serviceTag,
    hostNames: raw.hostNames.every((n) => had.has(lc(n))) ? was.hostNames : raw.hostNames,
    ...(was.credCopy && was.username !== raw.username ? { username: was.username, password: was.password } : {}),
  };
}

/**
 * Register iDRACs discovered by a range scan. Each found item carries identity
 * (ip, serviceTag, hostName, model); the shared username/password are applied
 * to all. hostNames includes the discovered hostname + IP for auto-matching.
 */
export function registerScanned(found, username, password, mode = 'merge', vcenterId = '', datacenterId = '', { ilo = null, scanRangeId = '', scanRanges = null, auto = false, manualRemote = null } = {}) {
  if (!Array.isArray(found) || !found.length) return { ok: false, reason: '등록할 iDRAC가 없습니다.' };
  // v2.744(감사 EDGE-03 — 재현): **사람이 아닌 경로**(엣지 현지 스캔·할당 스캐너·주기 스캔 — 호출부가 auto:true 를 준다)는
  //   등록부를 읽지 못한 상태에서 저장하지 않는다. 손상된 빈 목록 위에 발견분만 저장하면 saveRegistry 가 '읽지 못함' 표지를 지워
  //   v2.743 엣지 export 503 보호가 풀리고, 다음 pull 에서 중앙이 그 엣지의 수동 등록·다른 엔트리 서버를 지웠다(검증 a7 재현).
  //   관리자 화면의 등록(routes/admin/idracScan.js)은 auto 를 주지 않는다 — 사람이 다시 만든 목록이 진실이다(saveRegistry 주석).
  // v2.744(회귀 검토 GD-R3): 위임 등록 잡(agent/idracScanWorker.js 의 register)은 **자동 경로가 아니다** — 중앙 관리자가 '등록' 을 눌러야만
  //   만들어진다(routes/admin/idracScan.js register-scanned 의 위임 분기가 유일한 생성처). 그 경로는 `manualRemote`(그 엣지 이름)를 주고,
  //   손상 등록부에는 여전히 저장하지 않되 사유를 '자동' 이 아니라 '사람이 요청한 등록 — 이 노드의 등록부가 손상' 으로 말한다
  //   (registryCore manualRemoteWriteRefusal). 요청한 사람은 이 노드의 등록부를 보지 못했으므로 덮어쓰지 않는 원칙은 같다.
  if (auto || manualRemote) {
    const err = registryLoadError();
    const refusal = auto
      ? autoWriteRefusal(err, 'iDRAC 등록부(idrac.json)')
      : manualRemoteWriteRefusal(err, 'iDRAC 등록부(idrac.json)', { node: typeof manualRemote === 'string' ? manualRemote : '' });
    if (refusal) return { ...refusal, added: 0, updated: 0, refused: found.length };
  }
  // v2.610: HPE iLO 로 발견된 항목은 **iLO 계정**으로 등록한다(Dell 계정을 붙이면 폴러가 매 주기 iLO 에 실패 로그인한다).
  //   계정이 없는 벤더의 항목은 등록하지 않고 개수를 밝힌다(skippedNoCreds).
  const iloU = String(ilo?.username || '').trim();
  const iloP = typeof ilo?.password === 'string' ? ilo.password : '';
  const credOf = (f) => (f?.vendor === 'hpe' ? (iloU && iloP ? [iloU, iloP] : null) : (username && password ? [username, password] : null));
  const usable = found.filter((f) => credOf(f));
  const skippedNoCreds = found.length - usable.length;
  if (!usable.length) return { ok: false, reason: 'username/password가 필요합니다.', skippedNoCreds };
  const vc = String(vcenterId || '').trim();
  const dc = String(datacenterId || '').trim();
  const rid = cleanScanRangeId(scanRangeId);
  const slot = slotter({ follow: auto });
  const servers = usable.map((f) => {
    const { id, was } = slot(f.ip); const raw = {
    id,
    // 표시 이름은 hostname으로 통일한다: iDRAC이 보고한 HostName이 있으면 그걸 쓰고,
    // 없으면 IP(주소)로 대체한다. 서비스태그는 이름으로 쓰지 않는다(서비스태그 열에만 표시).
    // 과거엔 hostName 없으면 serviceTag를 이름으로 써서 '어떤 건 이름=태그'로 뒤섞였다.
    name: f.hostName || f.ip,
    host: f.ip,
    username: credOf(f)[0],
    password: credOf(f)[1],
    vendor: f.vendor === 'hpe' ? 'hpe' : '',
    serviceTag: f.serviceTag || '',
    hostNames: [f.hostName, f.ip].filter(Boolean),
    vcenterId: vc,
    datacenterId: dc, // 법인(DataCenter) 스캔으로 발견 → 그 법인에 귀속(법인 DB)
    // v2.742(감사 DEV-01): 어느 스캔 엔트리가 등록했는지 — 교체(replace-datacenter)가 그 엔트리의 등록만 지우게 한다.
    ...(rid ? { scanRangeId: rid } : {}),
    enabled: true,
    };
    return auto && was ? keepTyped(raw, was) : raw;
  });
  // v2.742(감사 DEV-01): 스캔 등록의 replace-datacenter 는 **언제나** 범위를 준다 — 엔트리 id·대역을 모르는 호출(구버전 중앙의 잡 등)이면
  //   범위가 비어 아무것도 지우지 않는다(= 병합). 법인 전체 교체로 떨어지지 않게 한다.
  const r = importServers(servers, mode, { scanned: true, ...(mode === 'replace-datacenter' ? { replaceScope: makeScanReplaceScope({ scanRangeId: rid, ranges: scanRanges }) } : {}) });
  // v2.770(점검 R5-E4-01): 교체가 지운 등록(자격증명·인벤토리·센서 이력 포함)을 감사 로그·콘솔에 남긴다 — 일반 무응답 1회로도 지워지므로
  //   (폐기 서버 정리가 replace 의 목적이라 강등하지 않는다) 사람이 나중에 '무엇이 왜 사라졌는지' 를 찾을 수 있어야 한다.
  if (r.ok && (r.removed || 0) > 0) {
    const ids = Array.isArray(r.removedIds) ? r.removedIds : [];
    const list = ids.join(', ') + (r.removedIdsTruncated ? ` 외 ${r.removed - ids.length}대` : '');
    console.warn(`[idrac-scan] ${dc || '(법인 없음)'}: 법인 교체(replace-datacenter)로 이번 스캔에서 발견되지 않은 등록 ${r.removed}대를 지웠습니다 — ${list}`);
    logAudit({ user: manualRemote ? 'idrac-scan(관리자 위임 등록)' : (auto ? 'idrac-scan(자동)' : 'idrac-scan'), action: 'idrac.scan.replace.removed', target: `${dc}${rid ? ` · 대역 ${rid}` : ''}`, detail: `발견되지 않아 지운 등록 ${r.removed}대: ${list}` });
  }
  return skippedNoCreds ? { ...r, skippedNoCreds } : r;
}

/**
 * 다수 서버의 소속 vCenter를 일괄 지정/해제. ids 미지정 시 전체 적용.
 * Returns { ok, updated }.
 */
export function assignVcenter({ ids = null, vcenterId = '' } = {}) {
  // 93회차 F2: 읽기 오류면 빈 목록을 읽고 '0대 변경 · 성공' 이라 했다 — 409 거절로.
  { const refused = registryWriteRefusal(); if (refused) return refused; }
  const vc = String(vcenterId || '').trim();
  const list = loadRegistry();
  const want = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
  let updated = 0;
  for (const s of list) {
    if (want && !want.has(String(s.id))) continue;
    if (s.vcenterId !== vc) { s.vcenterId = vc; updated++; }
  }
  if (updated) saveRegistry(list);
  return { ok: true, updated, total: list.length };
}

/**
 * 서버 일괄 삭제. { all:true } 전체 삭제, { vcenterId } 해당 소속 vCenter 서버만 삭제
 * (빈 vcenterId는 '미지정' 서버를 삭제). Returns { ok, removed, total }.
 */
export function deleteServers({ all = false, vcenterId = undefined } = {}) {
  { const refused = registryWriteRefusal(); if (refused) return refused; }   // 93회차 F2: 던지지 않고 409 결과로(위 importServers 와 같다)
  const list = loadRegistry();
  let next;
  if (all) {
    next = [];
  } else if (vcenterId !== undefined) {
    const vc = String(vcenterId || '').trim();
    next = list.filter((s) => String(s.vcenterId || '').trim() !== vc);
  } else {
    return { ok: false, reason: '삭제 대상(all=true 또는 vcenterId)이 필요합니다.' };
  }
  const removed = list.length - next.length;
  saveRegistry(next);
  const kept = new Set(next.map((s) => s.id));
  dropDerivedCaches(list.filter((s) => !kept.has(s.id)).map((s) => s.id));
  return { ok: true, removed, total: next.length };
}

/**
 * Parse a CSV with header columns: name, host, username, password, serviceTag,
 * hostNames (hostNames may be ';'-separated). Returns an array of server objects.
 * 비밀번호 등 값에 쉼표·따옴표·줄바꿈이 있으면 "..."로 감싸면 온전히 보존된다.
 */
export function parseCsv(text) {
  const rows = parseCsvRows(text);
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const out = [];
  for (const cells of rows.slice(1)) {
    const row = {};
    // 비밀번호는 앞뒤 공백이 유의미할 수 있어 trim하지 않는다(다른 필드만 trim).
    header.forEach((h, i) => { const v = cells[i] ?? ''; row[h] = h === 'password' ? v : v.trim(); });
    if (!row.name && !row.host) continue;
    // v2.770(점검 R5-E4-02): 헤더에 **없는** 열은 키를 만들지 않는다(vendor 와 같은 처리) — 예전에는 늘 ''·[] 를 실어 같은 CSV 의
    //   병합 가져오기가 열이 없는 serviceTag·vcenterId·hostNames 를 지웠다. 열이 있으면(값이 비어도) 예전처럼 그 값으로 바꾼다.
    const has = (...ks) => ks.some((k) => Object.hasOwn(row, k));
    out.push({
      id: row.id || row.servicetag || row.name || row.host,
      name: row.name || row.host,
      host: row.host,
      username: row.username,
      password: row.password,
      ...(has('servicetag', 'service_tag') ? { serviceTag: row.servicetag || row.service_tag || '' } : {}),
      ...(has('vcenterid', 'vcenter', 'vcenter_id') ? { vcenterId: row.vcenterid || row.vcenter || row.vcenter_id || '' } : {}),
      ...(has('hostnames', 'host_names', 'esxi') ? { hostNames: (row.hostnames || row.host_names || row.esxi || '').split(/[;|]/).map((s) => s.trim()).filter(Boolean) } : {}),
      // v2.611(감사 RECENT2611-06): vendor 열(선택) — 'hpe' 만 값으로 인정한다(normVendor). 열이 없으면 undefined 라
      //   merge 는 기존 vendor 를 유지하고, replace 는 예전처럼 비운다(Dell). 예전에는 열 자체를 읽지 않아 replace 가져오기가
      //   HPE 표시를 지웠고, 그 결과 bmusage 의 HPE 제외(racadm 대체 경로)가 풀렸다.
      ...(Object.hasOwn(row, 'vendor') ? { vendor: normVendor(row.vendor) } : {}),
    });
  }
  return out;
}

const CARRY_MOVED_REASON = '접속 주소나 계정이 저장값과 달라 저장된 비밀번호를 쓰지 않습니다 — 비밀번호를 입력해 주세요.';   // 91회차 ⓐ — vcenter/registry.js 와 같은 문구
// 66회차 R66W-3: 옛 판이 겹쳐 저장한 주소는 수집이 다른 이름('https' 등)으로 붙는다 — 저장 비밀로 지금 꼴(사람이 적은 이름)에 붙어 보지 않는다(65회차 원칙 · 사실인 문구).
export const LEGACY_HOST_REASON = '저장된 iDRAC 주소가 옛 판이 겹쳐 저장한 꼴이라 수집이 다른 이름으로 읽습니다 — 저장된 비밀번호로는 시험하지 않습니다. 주소를 다시 저장하거나 비밀번호를 입력해 주세요.';
/** 저장(normalize)과 같은 host 꼴 — 스킴 없으면 https · 끝 / 제거(비교용). 길이를 먼저 자른다(외부 입력 정규식). */
const testHostKey = (h) => canonIdracForm(String(h ?? '').trim().slice(0, 2048)).host;   // 65회차: 저장과 같은 꼴 하나(67회차: 꼴만 — 판정은 아래 canonIdracHost)
/** Test connectivity + read current power for a server (uses stored pw if blank). */
export async function testServer(body) {
  let entry = body;
  if (!entry.password && entry.id) {
    const saved = loadRegistry().find((s) => s.id === entry.id);
    // 91회차 ⓐ: 저장 경로(normalize — **정규화한** host · username 이 바뀌면 비밀을 버린다, v2.770)와 같은 판정 — 다른 계정명 · 주소로 저장 비밀번호를 보내지 않는다.
    // 66회차 R66W-3(65회차가 만든 어긋남): 65회차는 새 값만 지금 꼴(testHostKey)로 바꾸고 저장값은 원문으로 비교해 ① 옛 항목을 저장값 그대로 시험해도 '주소가 다름'(거짓 문구)
    //   ② 주소 없이 시험하면 저장 비밀을 수집이 쓰지 않는 접속처(지금 꼴)로 보냈다(64 판은 수집과 같은 'https' 로 붙었다). 접속처가 바뀌는 옛 값은 따로 사실대로 거절하고, 나머지는 같은 꼴끼리 비교한다.
    // 67회차 R67L-1: 이름이 DNS 최대보다 긴 저장값은 비교가 URL 없이 '이동' 으로 본다 — 사유는 사실대로 ⑨('옛 판이 겹쳐 저장' 이 아닐 수 있다 — 'https:\\\\긴 이름')
    if (saved && canonIdracHost(saved.host).issue === NAME_LONG_REASON) return { ok: false, reason: NAME_LONG_REASON };
    if (saved && savedHostMoves(saved.host)) return { ok: false, reason: LEGACY_HOST_REASON };
    if (saved && accessMoved({ ...saved, host: savedCarryKey(saved.host) }, { host: body.host !== undefined ? testHostKey(body.host) : undefined, username: body.username !== undefined ? String(body.username).trim() : undefined }, ['host', 'username'])) {
      return { ok: false, reason: CARRY_MOVED_REASON };
    }
    if (saved) entry = { ...saved, ...body, password: saved.password, host: saved.host }; // v2.480(3차 감사 S6): 저장 비밀번호를 물려받는 테스트는 host 도 저장값으로 고정 — body.host 만 공격자 IP 로 바꿔 평문 비밀번호를 받는 경로 차단(PDU S-1 과 같은 규칙)
  }
  if (!entry.host || !entry.username || !entry.password) {
    return { ok: false, reason: 'host/username/password가 필요합니다.' };
  }
  // normalize host the same way as save
  let host = String(entry.host).trim();
  if (host.length > HOST_MAX_LEN) return { ok: false, reason: `host 가 너무 깁니다(최대 ${HOST_MAX_LEN.toLocaleString('en-US')}자).` };   // 155회차: 정규식보다 먼저(등록 normalize 와 같은 상한)
  const judged = judgeIdracHost(host);   // 65회차: 저장(normalize)과 같은 꼴 · 69회차: 이름도(아래 SSRF 판정 — URL 을 다시 읽지 않는다)
  if (judged.issue) return { ok: false, reason: judged.issue };
  host = judged.host;
  const normalized = { ...entry, host };
  // 전체 점검 33회차 F1(재현): 등록(normalize)과 같은 SSRF 정적 가드 — 예전에는 연결 테스트만 루프백 · 링크로컬 · 우회 표기를 그대로 찔렀다
  //   (IP 리터럴은 dispatcher 의 ssrfLookup 을 타지 않는다). 저장 비밀을 물려받는 테스트는 host 가 저장값이라 등록 때 이미 지났다.
  { const ssrf = hostnameBlockReason(judged.name); if (ssrf) return { ok: false, reason: `host 거부: ${ssrf}` }; }
  const started = Date.now();
  try {
    if (entry.type === 'ome') {
      const r = await testOme(normalized);
      return { ok: true, ms: r.ms, devices: r.devices, auth: r.auth, watts: r.sampleWatts, type: 'ome' };
    }
    // 고RTT 블립으로 '연결 실패' 오판되지 않도록 전력 확인은 1회 재시도.
    const r = await retryTransient(() => fetchPower(normalized));
    let info = null;
    try { info = await fetchInventory(normalized); } catch { /* power test still succeeds */ }
    return { ok: true, ms: Date.now() - started, watts: r.watts, model: r.model, serviceTag: r.serviceTag, powerState: r.powerState, info };
  } catch (err) {
    const d = describeError(err);
    return { ok: false, reason: d.message, hint: d.hint, code: d.code, ms: Date.now() - started };
  }
}

/** v2.610: BMC 벤더 정규화 — 'hpe' 만 값으로 남긴다(Dell 은 기본값이라 빈 문자열). 모르는 값은 버린다. */
export function normVendor(v) {
  const t = String(v ?? '').trim().toLowerCase();
  return (t === 'hpe' || t === 'hp' || t === 'ilo') ? 'hpe' : '';
}

/**
 * v2.610: 등록 항목이 HPE iLO 인가.
 * v2.611(감사 RECENT2611-06): v2.610 에는 호출부가 **0곳**이었다(주석만 '폴러가 쓴다' 고 적었다). 지금은
 *   hasHpeInDatacenter·hasHpeInScanReplaceScope(v2.743 — replace 강등 판정은 이쪽)가 쓴다.
 */
export function isHpeEntry(entry) { return normVendor(entry?.vendor) === 'hpe'; }

/**
 * v2.611: 이 법인(datacenterId)에 HPE 로 등록된 서버가 있는가.
 * ⚠ v2.743(감사 LEFT-01): replace 강등 판정에는 더 쓰지 않는다 — v2.742 DEV-01 뒤로 교체 범위가 **엔트리 단위**라 법인 전체를 보면
 *   범위 밖 HPE(다른 엔트리 등록·수동 등록 — 교체가 지우지 않는다) 하나 때문에 Dell 전용 엔트리의 replace 가 매번 merge 로 떨어져
 *   그 범위의 퇴역 등록이 남았다. 강등 판정은 아래 hasHpeInScanReplaceScope 다. 이 함수는 법인 단위 질의로 남긴다.
 */
export function hasHpeInDatacenter(datacenterId) {
  const dc = String(datacenterId || '').trim();
  if (!dc) return false;
  try { return loadRegistry().some((s) => String(s.datacenterId || '').trim() === dc && isHpeEntry(s)); }
  catch { return false; }
}

/**
 * v2.743(감사 LEFT-01): 이 스캔 엔트리의 '교체'(replace-datacenter)가 **실제로 지울 수 있는** 등록 중에 HPE 가 있는가 — iLO 계정 없는
 *   스캔은 HPE 를 found 에 넣지 못하므로(미지원 서버) 그런 HPE 가 있을 때만 replace 를 merge 로 강등해야 한다.
 *   술어는 교체 자신과 **같은 것**이다: importServers 의 drop = '그 법인' ∧ makeScanReplaceScope({scanRangeId, ranges}) — registerScanned 가
 *   교체에 넘기는 것과 같은 인자(엔트리 id·대역)를 받는다. 법인이 비면 교체가 아무것도 지우지 않으므로 false.
 *   예기치 않은 오류는 **true**(강등 = 지우지 않는 쪽)로 둔다 — false 로 두면 지워질 수 있는 HPE 를 못 본 채 replace 가 돈다.
 * @returns {boolean}
 */
export function hasHpeInScanReplaceScope({ datacenterId = '', scanRangeId = '', ranges = null } = {}) {
  const dc = String(datacenterId || '').trim();
  if (!dc) return false;
  try {
    const inScope = makeScanReplaceScope({ scanRangeId, ranges });
    return loadRegistry().some((s) => String(s.datacenterId || '').trim() === dc && isHpeEntry(s) && inScope(s));
  } catch { return true; }
}

/**
 * v2.611(감사 COL2611-01): HPE 서버의 서비스태그 교정 — **1회성**.
 *   v2.610 스캔은 HPE 의 `Systems.SKU`(주문 제품번호 — 같은 모델이면 전부 같다)를 serviceTag 로 등록했다. 등록부 값은
 *   partfault·bmusage 의 장비 키에서 인벤토리보다 먼저라 추출을 고쳐도 남는다. 인벤토리 조회가 **HPE 이고 등록부 태그가
 *   SKU 와 글자 그대로 같을 때만** 등록부를 SerialNumber 로 바꾼다(사람이 손으로 넣은 값·Dell 은 건드리지 않는다).
 * @returns {boolean} 바꿨으면 true
 */
export function correctHpeServiceTag(id, { sku = '', serial = '' } = {}) {
  const k = String(sku || '').trim();
  const sn = String(serial || '').trim();
  if (!k || !sn || k === sn) return false;
  const list = loadRegistry();
  const e = list.find((x) => x.id === id);
  if (!e || String(e.serviceTag || '').trim() !== k) return false;
  e.serviceTag = sn;
  saveRegistry(list);
  console.log(`[idrac] ${id}: HPE 서비스태그를 제품번호(SKU ${k})에서 시리얼(${sn})로 교정했습니다(v2.611 — 한 번만).`);
  return true;
}
