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
import { isIP } from 'node:net';
import { config } from '../config.js';
import { ssrfBlockReason } from '../collector/registry.js'; // v2.537: 등록 시 SSRF 정적 가드
import { atomicWriteFileSync, fileWriteProblem } from '../util/atomicWrite.js';
import { makeLoadError, autoWriteRefusal, manualRemoteWriteRefusal } from '../util/registryCore.js'; // v2.743(감사 EDGE-01): 형제 등록부와 같은 로드 오류 판정(corruptOnlyReason 포함) · v2.744(EDGE-03) 자동 저장 거절
import { keepLostSeals } from '../security/keepSealed.js';
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js'; // 자격증명 저장 방식(평문/암호화, v2.296) — 로드 시 복호·저장 시 봉인
import { describeError } from '../util/errors.js';
import { retryTransient } from '../util/resilientFetch.js';
import { fetchPower, fetchInventory, loginSingle } from './redfish.js';
import { testOme } from './ome.js';
import { expandIpList } from './iprange.js';
import { bumpFleetRev } from '../insights/fleetRev.js';
import { getInventory, removeInventory } from './invCache.js';
import { removeSensorDetail } from './sensorDetailCache.js';
import { clearSensorSeries } from './sensorStore.js';
import { parseCsvRows } from '../util/csv.js';
import { accessMoved, dropCarriedSecrets } from '../util/secretCarry.js'; // v2.503: 접속처 변경 시 저장 비밀 폐기(공용 판정)
import { logAudit } from '../audit.js'; // v2.770(점검 R5-E4-01): 스캔 교체로 지운 등록을 감사 로그에 남긴다
import { tagKey, unitTag } from '../bmusage/commonTag.js'; // 화이트박스 공통 태그(‘To Be Filled By O.E.M.’)는 같은 장비라는 근거가 아니다
import { trimTrailingSlashes } from '../util/trimSlashes.js'; // 155회차: 끝 '/' 제거는 선형으로(정규식 /\/+$/ 는 O(n²))
import { fileUndoPoint } from '../util/fileUndo.js';
import { heldMark, secretLog } from '../util/sendGuard.js';
import { octalHost, AMBIGUOUS_HOST_TEXT } from '../util/ipv4.js';
import { idracAddr } from '../pwrotate/seats.js';

// 삭제된 서버의 파생 캐시 정리 — 안 하면 인벤토리(디스크 영속)와 센서 시계열(메모리, 서버당
// 최대 1440샘플×64센서)이 프로세스 수명 내내 남아 서버 등록/삭제 반복 시 무한 증식한다.
/** 등록이 지워진 때 — 도는 중인 수집 주기가 떠 둔 목록으로 지운 서버에 다시 로그인하지 않게(지운 계정이다). 최근 1시간만 기억한다. */
const _removedAt = new Map();
export function removedSince(id, ts) { return (_removedAt.get(String(id)) ?? 0) >= ts; }
/** 줄의 접속 주소가 바뀐 때 — 그 전에 읽은 인벤토리는 앞 주소의 장비가 한 말이다(provenTag). 메모리에만 둔다: 다시 켜면 그 뒤 첫 수집까지는 앞 장비의 태그를 믿을 수 있다. */
const _seatAt = new Map();
function dropDerivedCaches(ids) {
  const now = Date.now();
  for (const [k, at] of _removedAt) if (now - at > 3_600_000 || at > now) _removedAt.delete(k);
  for (const id of ids) {
    _removedAt.set(String(id), now); _seatAt.delete(String(id));
    try { removeInventory(id); } catch { /* best effort */ }
    try { removeSensorDetail(id); } catch { /* best effort */ }
    try { clearSensorSeries(id); } catch { /* best effort */ }
  }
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
const loadErr = makeLoadError({ label: 'iDRAC 등록부', file: FILE, mustOpen: true });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
/** @returns {null|{at:number, reason:string}} 못 읽었으면 사유. 판정 비용: 파일이 있으면 loadRegistry 캐시, 없으면 설정 폴더 목록 1회. */
export function registryLoadError() {
  loadRegistry();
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
 *   못 읽음 · 파일 없음 판정은 loadRegistry 와 같다(같은 코어).
 */
export function loadRegistryShared() { return _loadFrozen(); }
export function loadRegistry() { return structuredClone(_loadFrozen()); }   // 얼린 캐시의 복사본 — structuredClone 은 얼림을 옮기지 않는다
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
/** 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다. 손상(보존본)은 예전처럼 관리자 저장을 막지 않는다. */
export function registryWriteRefusal() { loadRegistry(); return loadErr.writeRefusal(WHAT); }
/** 지금 이 파일에 쓸 수 없는 이유(없으면 null) — 파일 크기만큼 실제로 써 본다. 일괄 비밀번호 변경이 장비를 바꾸기 전에 묻는다(바꾼 뒤에 알면 수집이 옛 비밀번호로 거부된다). */
export function registryFileRefusal() { const r = registryWriteRefusal(); if (r) return r; const c = fileWriteProblem(FILE); return c ? { status: 503, code: 'registry-write-failed', reason: `iDRAC 등록부 파일(idrac.json)을 쓸 수 없습니다(${c}) — 디스크 여유와 파일 권한을 확인하세요.` } : null; }

/** 비밀 칸 — 이어받아도 되는가는 주소와 계정(위 normalize 의 접속처 판정과 같다). */
function* secretSlots(d) { for (const s of Array.isArray(d?.servers) ? d.servers : []) if (s && typeof s === 'object') yield { id: String(s.id), same: `${s.host ?? ''}\n${s.username ?? ''}`.toLowerCase(), box: s, field: 'password' }; }

/** fresh: 옛 목록을 물려받지 않는 저장(전체 교체) — 못 연 암호문도 남기지 않는다. 남기면 원래 키를 되돌렸을 때 교체로 지운 비밀번호가 되살아난다. */
function saveRegistry(list, { fresh = false } = {}) {
  const seats = new Map((_regCache?.servers || []).map((s) => [s.id, s.host])); const moved = list.filter((s) => seats.has(s.id) && seats.get(s.id) !== s.host).map((s) => String(s.id));
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로도 읽기 오류 중에 원본을 보존본도 없이 덮지 않는다(던진다)
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep(fresh ? { servers: list } : keepLostSeals(FILE, { servers: list }, secretSlots)), null, 2), { mode: 0o600 }); // 암호화 모드면 password 봉인 · 지금 키로 못 연 값의 암호문은 그대로 둔다
  for (const id of moved) _seatAt.set(id, Date.now());
  loadErr.clear(); // v2.743(EDGE-01): 저장이 성공하면 그때부터는 관리자가 다시 만든 목록이 진실이다(형제 등록부와 같다)
  // 방금 쓴 내용으로 캐시 즉시 동기화(다음 읽기의 재파싱 회피). 실패 시 캐시 무효화가 안전.
  try {
    const st = fs.statSync(FILE);
    _regCache = { mtimeMs: st.mtimeMs, size: st.size, servers: deepFreeze(structuredClone(list)) };
  } catch { _regCache = null; }
  // 레지스트리(서버 vcenterId·멤버십) 변경은 통합 인벤토리/전력 집계에 영향 → 플릿 캐시 무효화.
  bumpFleetRev();
}

/** 등록부를 지금 그대로 되돌리는 함수(한 틱 안에서만 — util/fileUndo.js). 못 연 암호문까지 그대로 돌아온다. */
export function registryUndoPoint() { const file = fileUndoPoint(FILE); return () => { _regCache = null; file(); bumpFleetRev(); }; }

/** Strip the password before returning an entry to the client. */
export function redact(s) {
  const { password, ...rest } = s;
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

/* ── 비밀번호의 출처 ─────────────────────────────────────────────────────
 * 일괄 비밀번호 변경이 바꾼 iDRAC 은 서버마다 다른 비밀번호를 쓴다. 그런데 서버 등록(CSV · 엣지 배포) · 일괄 등록 · 대역 스캔은 **여러 대가 함께 쓰는 값**(공통 계정 · 대역 계정)을 들고 와서,
 *   같은 장비를 다시 만나면 그 장비만의 값을 공통 값으로 덮었다(수집 정지 · 원장과 등록부의 값이 갈림). 그래서 그 변경이 쓴 항목에 표지(pwBy:'rotate')를 남긴다 — 비밀이 아니고, 화면 응답에도 실린다.
 *  · 표지는 **서버 안의 호출이 옵션으로만** 붙인다(본문의 pwBy 는 읽지 않는다 — 사람 · 엣지가 보낸 값으로 붙거나 떨어지지 않게).
 *  · 비밀번호를 다른 값으로 바꾸거나 접속처(주소 · 계정)가 바뀌면 떨어진다. 비밀번호를 주지 않았거나 같은 값이면 남는다.
 *  · 3.129 이하는 이 칸을 모른다 — 그 판으로 되돌려 등록부를 한 번 저장하면 표지가 사라진다(값은 그대로). 중앙은 원장으로 다시 채운다(pwrotate/idracLink.js).
 */
export const PW_BY_ROTATE = 'rotate';
/**
 * 그 장비가 **스스로 말한** 서비스 태그(소문자 · 모르면 '') — 등록 줄에 적힌 태그와, 수집기가 그 주소의 장비에서 읽은 태그(invCache — 줄의 주소를 고친 뒤에 읽은 것만)가 같을 때만이다. 일괄 변경의 신원(어느 장비의 비밀번호인가)은 이것으로 가른다(예외 하나 — 줄에 저장된 비밀번호가 그 기록의 지금 값이면 같은 장비다: pwrotate/targets.js learnUnits).
 *   등록 줄의 태그는 사람과 등록 파일이 적은 글자라, 자산 번호를 적은 줄 · 틀린 태그를 바로잡은 줄을 ‘다른 장비가 들어왔다’ 로 읽던 판은 돌고 있는 회차에서 그 서버를 빼고 바꾼 비밀번호를 저장하지 않았다(재현).
 *   글자 수가 Dell(7) · HPE(10)의 것일 때만 — 태그가 빈 장비는 보드의 일련번호를 답한다(redfish.js systemServiceTag). 엣지에 맡긴 장비는 중앙이 읽은 것이 없어 모른다.
 */
export function provenTag(d) {
  const t = unitTag(d?.serviceTag); if (t.length !== 7 && t.length !== 10) return '';
  const inv = getInventory(d.id); return t === unitTag(inv?.system?.serviceTag) && (Number(inv.collectedAt) || 0) > (_seatAt.get(String(d.id)) || 0) ? t : '';
}
/** 스킴 · 기본 포트 · 대소문자 차이를 걷은 접속처(`주소` 또는 `주소:포트`). 못 읽으면 ''. 0 을 채운 주소는 적은 글자다 — URL 이 푼 주소는 다른 장비의 것이라, 그 장비가 이 줄로 등록된 것이 되어 스캔 · 일괄 등록에서 빠진다. */
export function endpointKey(host) {
  const h = String(host || '').trim().slice(0, HOST_MAX_LEN);
  if (!h) return '';
  const x = idracAddr(h); if (octalHost(x?.addr)) return x.port === (x.plain ? 80 : 443) ? x.addr : `${x.addr}:${x.port}`;
  try { const u = new URL(/^https?:\/\//i.test(h) ? h : `https://${h}`); const a = u.hostname.replace(/^\[|\]$/g, '').toLowerCase(); return a && u.port ? `${a}:${u.port}` : a; }
  catch { return ''; }
}
/**
 * **이름(DNS)으로 등록한** 기본 포트의 iDRAC 이면 이름 칸(hostNames)에 적힌 주소들, 아니면 null(주소로 등록 · 다른 포트 · OME).
 *   스캔은 주소로만 장비를 만나므로 이런 줄은 접속처로 찾을 수 없다. 주소로 등록한 줄의 이름 칸은 서버 OS 의 주소이거나 옛 주소일 수 있어 보지 않는다.
 *   이름으로 등록한 줄도 그럴 수 있으므로, 이 주소만으로는 **로그인을 건너뛰거나 새 줄을 만들지 않는 데까지만** 쓴다(계정을 고치는 데는 서비스 태그가 필요하다 — registerScanned).
 */
export function namedHostIps(s) {
  const a = s?.type === 'ome' ? '' : endpointKey(s?.host);
  return !a || a.includes(':') || isIP(a) || octalHost(a) ? null : (Array.isArray(s.hostNames) ? s.hostNames : []).map((h) => String(h).trim().toLowerCase()).filter((h) => isIP(h));
}
/** 계정 이름 대조(같은 계정인가) — 등록부 · 원장 · 스캔 계정이 대소문자만 달리 적힌 경우를 같은 계정으로 본다. */
const sameUser = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
/**
 * 공통 값(공통 계정 · 대역 계정 · 일괄 등록)이 들어왔을 때 저장된 비밀번호를 **그대로 두어야** 하는 항목인가 — 일괄 변경이 바꾼 값이고, 같은 장비 · 같은 계정이다.
 *   저장된 값을 지금 열지 못해 비어 보여도 표지가 있으면 둔다(‘값이 없다’ 가 아니다). 주소나 계정이 바뀐 행은 사람이 그 장비의 접속 정보를 새로 정한 것이라 해당하지 않는다.
 *   서비스 태그가 달라진 행은 해당한다 — 태그를 바로잡은 것인지 장비를 바꾼 것인지 등록부는 모르고, 잃으면 되찾을 수 없는 쪽을 지킨다(장비를 바꾼 것이면 그 장비의 비밀번호를 키볼트에서 넣는다 — 등록 파일이 그렇게 말한다).
 *   서버 등록의 분석(경고)과 적용이 같은 이 함수를 쓴다.
 * @param {object|null} existing 등록 항목 · @param {{host?:string, username?:string}} want 들어온 행(비우면 바꾸지 않는다는 뜻)
 */
export function keepsRotatedPassword(existing, { host = '', username = '' } = {}) {
  if (!existing || existing.pwBy !== PW_BY_ROTATE) return false;
  if (host && endpointKey(host) !== endpointKey(existing.host)) return false;
  return !username || sameUser(username, existing.username);
}

/** 비밀번호를 새로 주지 않고 이 접속처로 고치면 저장된 비밀번호가 버려지는가(접속처가 바뀌면 잇지 않는다 — util/secretCarry.js). host 는 정규화한 값(idracInputIssue). 저장(normalize)과 서버 등록의 분석이 함께 쓴다 — 따로 판정하면 ‘그대로 둡니다’ 라고 말하고 지운다(재현). */
export const dropsSavedPassword = (existing, { host, username } = {}) => !!existing && accessMoved(existing, { host, username }, ['host', 'username']);
/** 적은 host 가 저장된 접속처를 다르게 적은 것뿐인가(기본 포트를 적음 · 끝 빗금 · 스킴을 적지 않음 — 그때는 저장된 스킴으로 읽는다). 스킴 · 포트 · 경로가 다르면 다른 접속처다. */
export function sameHostAs(existing, host) {
  const has = String(existing?.host || '').trim().slice(0, HOST_MAX_LEN); const want = String(host || '').trim().slice(0, HOST_MAX_LEN); if (!has || !want) return false;
  const of = (h) => { try { const u = new URL(/^https?:\/\//i.test(h) ? h : `${/^http:/i.test(has) ? 'http' : 'https'}://${h}`); return trimTrailingSlashes(u.href); } catch { return ''; } };
  const a = of(has); const x = idracAddr(has)?.addr; const y = idracAddr(want)?.addr;
  return !!a && a === of(want) && (x === y || !(octalHost(x) || octalHost(y)));   // 0 을 채운 주소는 적은 글자가 같을 때만 — URL 은 그것을 다른 장비의 주소로 푼다
}

/** 155회차: 등록 · 연결 테스트가 받는 host 길이 상한(스킴 · 포트 · 경로 포함 — horizon · 수집 서버 URL 과 같은 2,048자). */
export const HOST_MAX_LEN = 2048;
/** Validate + normalize an incoming server payload. Returns [entry, error]. pwBy: 비밀번호의 출처(위 ‘비밀번호의 출처’ — 서버 안의 호출만 준다). */
function normalize(body, existing = null, { pwBy = '', had = null } = {}) {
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
  // Accept a bare IP/hostname and normalize to https://host.
  if (!/^https?:\/\//.test(host)) host = `https://${host}`;
  host = trimTrailingSlashes(host);
  // 160회차(155 F2 반증 — 재현): 상한은 **저장되는 꼴**(스킴을 붙인 뒤)에도 건다 — 위 검사만으로는 스킴 없는 2,041~2,048자 host 가 등록은 되고
  //   ‘https://’ 가 붙어 2,049자 넘게 저장돼, 그 뒤의 모든 수정(이름 · 사용 여부 · 병합 가져오기)이 저장값을 다시 읽다 '너무 깁니다' 로 거절됐다(지우기만 가능).
  if (host.length > HOST_MAX_LEN) return [null, `host 가 너무 깁니다(최대 ${HOST_MAX_LEN.toLocaleString('en-US')}자 — 스킴 포함).`];
  // v2.537(인증·인가 3차 감사): 루프백·링크로컬·우회표기 차단 — storage/sanswitch/pdu 등록부와 같은 규칙.
  // 이 등록부는 v2.536 까지 host 를 **검사 없이** 받았다(형식 정규화만). 폴러가 그 host 로 Redfish
  // 자격증명(Basic/Digest)을 보내므로 등록 = 접속이다. bulkAddByIps·registerScanned 도 importServers
  // → normalize 를 지나므로 여기 한 곳이 전 경로를 덮는다(우회 경로를 만들지 말 것).
  const ssrf = ssrfBlockReason(host);
  if (ssrf) return [null, octalHost(idracAddr(host)?.addr) ? AMBIGUOUS_HOST_TEXT : `host 거부: ${ssrf}`];   // '10.0.0.08' 은 URL 로 읽지 못한다 — 형식이 아니라 채운 0 이 까닭이다
  // 0 을 채운 칸 · 빠진 칸의 IP 는 접속할 때 다른 장비로 읽힌다. 같은 글자로 이미 있는 주소는 받는다(다른 칸의 저장 · 전체 교체를 막지 않는다). had: 다른 노드(엣지)에 저장할 행이면 그 노드에 이미 있는 주소
  if (idracAddr(host)?.bad && (had == null ? !loadRegistryShared().some((s) => s.host === host) : testHostKey(had) !== host)) return [null, AMBIGUOUS_HOST_TEXT];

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
  const moved = dropsSavedPassword(existing, { host, username });
  const droppedSecrets = moved ? dropCarriedSecrets(entry, body, ['password']) : [];
  // 비밀번호의 출처 — 새로 준 값이면 준 쪽이 말한 출처, 아니면 저장된 값이 그대로 남은 때만 이어받는다(접속처가 바뀌었거나 다른 값이 들어왔으면 떨어진다)
  if (pwBy === PW_BY_ROTATE && body.password) entry.pwBy = PW_BY_ROTATE;
  else if (e.pwBy === PW_BY_ROTATE && entry.password === (e.password || '') && !moved) entry.pwBy = PW_BY_ROTATE;
  return [entry, null, droppedSecrets];
}

/**
 * 7b 온보딩 — 저장과 같은 규칙의 입력 검증(순수 · 단일 소스 — normalize 를 그대로 부른다). 통과면 null, 아니면 사유.
 * 정규화한 host 도 돌려준다(분석이 기존 항목과 주소를 대조할 때 저장과 같은 꼴로 본다). had: 다른 노드(엣지)에 저장할 행이면 그 노드에 이미 있는 주소('' = 없음).
 */
export function idracInputIssue(body = {}, existing = null, had = null) {
  const [entry, err] = normalize(body, existing, { had });
  return err ? { issue: err, host: '' } : { issue: null, host: entry.host };
}

export function addServer(body) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①)
  const list = loadRegistry();
  const [entry, err] = normalize(body);
  if (err) return { ok: false, reason: err };
  if (list.some((s) => s.id === entry.id)) return { ok: false, reason: `이미 존재하는 id: ${entry.id}` };
  list.push(entry);
  saveRegistry(list);
  return { ok: true, server: redact(entry) };
}

/** pwBy: 이 비밀번호를 누가 정했는가(PW_BY_ROTATE = 일괄 비밀번호 변경) — 서버 안의 호출만 준다. 라우트는 본문만 넘긴다(그러면 사람이 넣은 값이다). */
export function updateServer(id, body, { pwBy = '' } = {}) {
  const r = updateServers([{ id, body }], { pwBy });   // 검증 · 저장은 묶음과 한 벌이다
  return r.ok ? r.results[0] : r;
}

/**
 * 여러 항목을 **한 번** 쓰기로 고친다(v3.141 — 서버마다 고치면 등록부 전체를 그 수만큼 다시 봉인 · fsync 했다). `removeServersBatch` 의 고치기 짝.
 * 받을 수 없는 항목(없는 id · 검증 탈락)은 그 항목만 거절하고 나머지는 쓴다. 고칠 것이 없으면 쓰지 않는다. 같은 id 가 여럿이면 차례로 덮는다(뒤엣것이 앞엣것 위에).
 * 쓰지 못하면 던진다 — 그때는 하나도 반영되지 않았다(파일 · 메모리 모두 옛 값).
 * @param {Array<{id:string, body:object}>} items body 는 `updateServer` 와 같다(주지 않은 칸은 그대로) · @param {{pwBy?:string}} [o] `updateServer` 와 같다(묶음 전체에 하나)
 * @returns {{ok:true, results:Array<{ok:true, server:object, droppedSecrets:string[]}|{ok:false, reason:string}>}|{ok:false, code:string, status:number, reason:string}} results 는 받은 순서
 */
export function updateServers(items = [], { pwBy = '' } = {}) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①): '없는 서버' 보다 먼저
  const list = loadRegistry();
  const at = new Map(); list.forEach((s, i) => { if (!at.has(s.id)) at.set(s.id, i); });
  let changed = false;
  const results = (Array.isArray(items) ? items : []).map(({ id, body } = {}) => {
    const idx = at.get(id);
    if (idx === undefined) return { ok: false, reason: `없는 서버: ${id}` };
    const [entry, err, droppedSecrets] = normalize({ ...body, id }, list[idx], { pwBy });
    if (err) return { ok: false, reason: err };
    list[idx] = entry; changed = true;
    return { ok: true, server: redact(entry), droppedSecrets };
  });
  if (changed) saveRegistry(list);
  return { ok: true, results };
}

/** 저장된 값이 일괄 변경의 값과 같다고 확인된 항목에 표지를 채운다(한 번에 쓴다 — 표지를 모르던 판이 바꾼 항목). 값은 건드리지 않는다. 채운 수를 돌려준다. */
export function markRotated(ids = []) {
  if (registryWriteRefusal()) return 0;
  const want = new Set((Array.isArray(ids) ? ids : []).map(String));
  if (!loadRegistryShared().some((x) => want.has(String(x.id)) && x.type !== 'ome' && x.pwBy !== PW_BY_ROTATE)) return 0;
  const list = loadRegistry(); let n = 0;
  for (const x of list) if (want.has(String(x.id)) && x.type !== 'ome' && x.pwBy !== PW_BY_ROTATE) { x.pwBy = PW_BY_ROTATE; n += 1; }
  saveRegistry(list);
  return n;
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
 * scopeVc · scopeDc: 교체할 vCenter · 법인을 호출부가 정한다('' = 아무것도 지우지 않는다). 주지 않으면 들어온 항목에 적힌 것 — 스캔 등록은 사람이 정한 소속을 항목에 남기므로, 그것으로 정하면 스캔하지 않은 법인까지 교체한다.
 * rotatedIds: 비밀번호의 출처 표지(위 ‘비밀번호의 출처’)를 이어받을 항목.
 */
export function importServers(incoming, mode = 'merge', { replaceScope = null, scopeVc = null, scopeDc = null, rotatedIds = null } = {}) {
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
    const [entry, err, dropped] = normalize(raw || {}, base, rotatedIds?.has(String(raw?.id)) ? { pwBy: PW_BY_ROTATE } : {});
    if (err) { skipped.push({ id: raw?.id || '(id 없음)', reason: err }); continue; }
    if (Array.isArray(dropped) && dropped.length) droppedSecrets.push({ id: entry.id, keys: dropped });
    valid.push(entry);
  }
  let result;
  if (mode === 'replace') result = [];
  else if (mode === 'replace-vcenter') {
    // 삭제 대상 vCenter는 '유효한 incoming'이 실제 존재하는 vCenter로 한정한다.
    // (검증 실패로 0건이 된 vCenter의 기존 데이터를 통째로 지우는 사고 방지)
    const vcs = new Set((scopeVc != null && valid.length ? [scopeVc] : valid.map((e) => String(e.vcenterId || '').trim())).filter(Boolean));
    result = vcs.size ? existing.filter((s) => !vcs.has(String(s.vcenterId || '').trim())) : [...existing];
  } else if (mode === 'replace-datacenter') {
    // incoming에 등장한 법인(DataCenter)의 기존 항목만 삭제 후 교체(다른 법인은 유지).
    // 유효 incoming이 0건이면 기존을 지우지 않음(블립으로 인한 대량 삭제 방지).
    const dcs = new Set((scopeDc != null && valid.length ? [scopeDc] : valid.map((e) => String(e.datacenterId || '').trim())).filter(Boolean));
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
  saveRegistry(result, { fresh: mode === 'replace' });
  // replace 계열로 밀려난(교체로 사라진) 서버의 파생 캐시도 정리 — removeServer/deleteServers와 동일.
  const keptIds = new Set(result.map((s) => s.id));
  const droppedIds = existing.filter((s) => !keptIds.has(s.id)).map((s) => s.id);
  if (droppedIds.length) dropDerivedCaches(droppedIds);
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
  // 여러 대에 같은 값을 넣는 등록이다 — 일괄 변경이 바꾼 서버의 비밀번호는 덮지 않고 몇 대인지 말한다(그 서버만 바꾸려면 그 서버의 수정 화면에서). ‘전체 교체’ 는 목록을 새로 만드는 것이라 해당하지 않는다.
  const replaceAll = body.mode === 'replace';
  const rotated = new Map(); const byName = new Map();
  if (!replaceAll) for (const s of loadRegistryShared()) if (keepsRotatedPassword(s, { username })) { rotated.set(endpointKey(s.host), s); for (const ip of namedHostIps(s) || []) byName.set(ip, s); }   // 이름(DNS)으로 등록한 장비는 이름 칸의 주소로 알아본다(스캔과 같은 규칙 — 새 줄을 만들지 않는 데까지만 쓴다)
  let rotatedKept = 0; const rotatedSkipped = []; const servers = [];
  for (const ip of ips) {
    const at = rotated.get(ip); const keep = at || byName.get(ip); if (keep) rotatedKept += 1;
    if (keep && !(at && String(keep.id) === ip)) { if (rotatedSkipped.length < 200) rotatedSkipped.push({ ip, id: String(keep.id) }); continue; }   // 다른 이름으로 등록된 같은 장비 — 공통 값으로 둘째 줄을 만들면 그 줄이 주기마다 거부된다
    servers.push({ id: ip, name: prefix ? `${prefix}${ip}` : ip, ...(keep ? { host: keep.host, username: keep.username } : { host: ip, username, password }), hostNames: [ip], vcenterId, enabled: true });
  }
  const result = importServers(servers, replaceAll ? 'replace' : 'merge');
  return { ...result, expanded: ips.length, ipErrors: errors, truncated, ...(rotatedKept ? { rotatedKept } : {}), ...(rotatedSkipped.length ? { rotatedSkipped, rotatedReason: '일괄 변경이 비밀번호를 바꾼 장비로 이미 등록돼 있어 새로 등록하지 않았습니다' } : {}) };
}

/**
 * Register iDRACs discovered by a range scan. Each found item carries identity
 * (ip, serviceTag, hostName, model); the shared username/password are applied
 * to all. hostNames includes the discovered hostname + IP for auto-matching.
 * scanStart: 스캔이 시작될 때의 저장값 지문(scanAuth.js scanStartOf — `changed(entry, ip)`). 그때와 지금 저장값이 다르면 **스캔하는 사이 바뀐 장비**다: 로그인된 것은 바뀌기 전의 일이라
 *   ‘저장값이 틀렸다’ 는 근거가 아니므로 저장된 계정 · 표지를 그대로 두고 overwrote 에 넣지 않는다(changedDuringScan 으로 센다). 주지 않으면(앞선 스캔을 모르는 등록) 이 판정이 없다.
 * overwrote: 같은 계정의 **다른 저장 비밀번호**를 이번 스캔의 값으로 바꾼 장비 [{ id, ip, username }](값 없음) — 호출부가 일괄 변경 원장에 ‘그 값은 더 이상 맞지 않는다’ 를 표시한다(pwrotate/idracLink.js).
 */
export function registerScanned(found, username, password, mode = 'merge', vcenterId = '', datacenterId = '', { ilo = null, scanRangeId = '', scanRanges = null, auto = false, manualRemote = null, keepAddrs = null, scanStart = null } = {}) {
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
  // 이미 등록된 장비는 **주소로** 찾는다 — id 로만 찾으면 이름을 붙여 등록한 장비(id ≠ 주소)에 둘째 줄이 생기고, 그 줄이 대역 비밀번호로 따로 수집됐다.
  //   id 가 이 주소여도 접속처가 다른 곳이면(사람이 주소를 고친 항목 · OME · 다른 포트) 다른 장비다 — 덮지 않고 새 id 로 등록한다.
  //   이름(DNS)으로 등록한 장비는 주소로 찾을 수 없다 — 서비스 태그가 둘 다 있고 같을 때만 그 줄에 잇는다(둘째 줄 방지). 로그인을 보지 못한 발견은 태그도 모르므로 이름 칸의 주소가 맞으면 새 줄을 만들지 않는다(그 줄도 바꾸지 않는다).
  const { byId, byAddr, byTag, byNameIp } = indexByAddress(loadRegistryShared());
  const linked = new Map();   // 이름으로 등록한 줄 → 이번 스캔이 이미 이은 근거('seen' 로그인을 못 봄 · 'login'). 한 줄에 두 주소가 걸려도 로그인된 결과를 되돌리지 않는다
  const namedFor = (f, ip) => {
    const tag = tagKey(f.serviceTag); const hit = tag ? byTag.get(tag) : null; if (hit || f.loginUnknown !== true) return hit || null;
    return (byNameIp.get(ip) || []).find((s) => !tag || !tagKey(s.serviceTag)) || null;
  };
  const freeId = (ip) => { let id = ip; for (let i = 1; byId.has(id); i += 1) id = i === 1 ? `scan-${ip}` : `scan-${ip}-${i}`; return id; };
  let keptCreds = 0; let changedDuringScan = 0; const overwrote = []; const marked = new Set();
  const servers = usable.map((f) => {
    const [user, pass] = credOf(f);
    const ip = String(f.ip).toLowerCase(); const direct = byAddr.get(ip) || null; const named = direct ? null : namedFor(f, ip);
    const cur = direct || named; const own = !!named || (!!cur && String(cur.id) !== f.ip);   // own = 사람이 이름을 붙여 등록한 항목
    if (named) {
      const id = String(named.id); const before = linked.get(id); const unknown = f.loginUnknown === true;
      if (before && (unknown || before === 'login')) return null;   // 이미 이은 줄이다
      linked.set(id, unknown ? 'seen' : 'login');
      if (unknown) { keptCreds++; if (named.pwBy === PW_BY_ROTATE) marked.add(id); return { ...named }; }
    }
    const fresh = {
      id: cur ? cur.id : freeId(f.ip),
      // 표시 이름은 hostname으로 통일한다: iDRAC이 보고한 HostName이 있으면 그걸 쓰고,
      // 없으면 IP(주소)로 대체한다. 서비스태그는 이름으로 쓰지 않는다(서비스태그 열에만 표시).
      // 과거엔 hostName 없으면 serviceTag를 이름으로 써서 '어떤 건 이름=태그'로 뒤섞였다.
      name: f.hostName || f.ip,
      host: f.ip,
      username: user,
      password: pass,
      vendor: f.vendor === 'hpe' ? 'hpe' : '',
      serviceTag: f.serviceTag || '',
      hostNames: [f.hostName, f.ip].filter(Boolean),
      vcenterId: vc,
      datacenterId: dc, // 법인(DataCenter) 스캔으로 발견 → 그 법인에 귀속(법인 DB)
      // v2.742(감사 DEV-01): 어느 스캔 엔트리가 등록했는지 — 교체(replace-datacenter)가 그 엔트리의 등록만 지우게 한다.
      ...(rid ? { scanRangeId: rid } : {}),
      enabled: true,
    };
    if (!cur) return fresh;
    // 스캔이 모르는 것(사람이 정한 vCenter · 사용 여부)은 지키고, 스캔이 말하지 않은 법인은 지우지 않는다 — 주기 스캔은 vCenter 를 늘 빈 값으로 넘겨 매 주기 수동 지정이 지워졌다(재현).
    const place = { vcenterId: vc || cur.vcenterId || '', datacenterId: own ? cur.datacenterId || dc : dc || cur.datacenterId || '', enabled: cur.enabled !== false };
    // 로그인이 통했는지 보지 못한 발견(scan.js loginUnknown — 무응답 · 끊김 · 5xx)은 이미 등록된 장비의 계정 · 이름 · 서비스태그를 바꾸지 않는다: 대역 계정이 그 장비의 계정이라는 근거가 없다
    //   (서버마다 다른 비밀번호로 바꾼 iDRAC 이 한 번 늦게 답했다고 대역 공통 비밀번호로 덮였다 — 재현). 그래도 ‘발견됨’ 이므로 교체(replace)에서 지우지 않는다. 처음 보는 장비는 지금처럼 대역 계정으로 등록한다.
    if (f.loginUnknown === true) { keptCreds++; if (cur.pwBy === PW_BY_ROTATE) marked.add(String(cur.id)); return { ...cur, ...place, ...(rid && !own ? { scanRangeId: rid } : {}) }; }
    // 로그인됐다 — 같은 계정이면 저장된 값이 틀린 것이라(계정 하나에 비밀번호는 하나다) 새 값으로 바꾼다. **다른 계정**이면 저장된 값이 틀렸다는 근거가 아니다: 사람이 정한 항목과
    //   일괄 변경이 바꾼 항목은 저장된 계정을 그대로 둔다(스캔이 등록한 항목은 예전처럼 대역 계정을 따른다).
    const same = sameUser(cur.username, user); const changed = !(same && cur.password === pass) && scanStart?.changed(cur, ip) === true; if (changed) changedDuringScan++;
    const keep = changed || (!same && !!cur.username && (own || cur.pwBy === PW_BY_ROTATE));
    if (keep) keptCreds++;
    else if (same && cur.password && cur.password !== pass) overwrote.push({ id: cur.id, ip: f.ip, username: cur.username });
    if (cur.pwBy === PW_BY_ROTATE && (keep || cur.password === pass)) marked.add(String(cur.id));
    const cred = keep ? { username: cur.username, password: cur.password } : { username: same ? cur.username : user, password: pass };
    if (own) return { ...cur, ...place, ...cred, serviceTag: cur.serviceTag || fresh.serviceTag, vendor: cur.vendor || fresh.vendor, hostNames: [...(cur.hostNames || []), ...fresh.hostNames] };
    return { ...fresh, host: cur.host, ...place, ...cred };
  }).filter(Boolean);
  if (changedDuringScan) console.warn(`[idrac-scan] 스캔하는 사이 등록된 접속 정보가 바뀐 iDRAC ${changedDuringScan}대 — 이번 스캔의 계정으로 덮지 않고 지금 저장된 계정을 그대로 두었습니다.`);
  // v2.742(감사 DEV-01): 스캔 등록의 replace-datacenter 는 **언제나** 범위를 준다 — 엔트리 id·대역을 모르는 호출(구버전 중앙의 잡 등)이면
  //   범위가 비어 아무것도 지우지 않는다(= 병합). 법인 전체 교체로 떨어지지 않게 한다.
  // keepAddrs: 이번 스캔이 **일부러 로그인하지 않은** 등록 장비(대역과 다른 자기 비밀번호 — scanAuth.js own-password)의 주소. 발견 목록에 없는 것이 ‘없는 장비’ 라는 뜻이 아니므로 교체가 지우지 않는다 —
  //   지우면 다음 주기가 그 장비를 대역 비밀번호로 다시 등록한다.
  const inScope = mode === 'replace-datacenter' ? makeScanReplaceScope({ scanRangeId: rid, ranges: scanRanges }) : null;
  const r = importServers(servers, mode, { scopeVc: vc, scopeDc: dc, rotatedIds: marked, ...(inScope ? { replaceScope: (s) => inScope(s) && !keepAddrs?.has(endpointKey(s.host)) } : {}) });
  // v2.770(점검 R5-E4-01): 교체가 지운 등록(자격증명·인벤토리·센서 이력 포함)을 감사 로그·콘솔에 남긴다 — 일반 무응답 1회로도 지워지므로
  //   (폐기 서버 정리가 replace 의 목적이라 강등하지 않는다) 사람이 나중에 '무엇이 왜 사라졌는지' 를 찾을 수 있어야 한다.
  if (r.ok && (r.removed || 0) > 0) {
    const ids = Array.isArray(r.removedIds) ? r.removedIds : [];
    const list = ids.join(', ') + (r.removedIdsTruncated ? ` 외 ${r.removed - ids.length}대` : '');
    console.warn(`[idrac-scan] ${dc || '(법인 없음)'}: 법인 교체(replace-datacenter)로 이번 스캔에서 발견되지 않은 등록 ${r.removed}대를 지웠습니다 — ${list}`);
    logAudit({ user: manualRemote ? 'idrac-scan(관리자 위임 등록)' : (auto ? 'idrac-scan(자동)' : 'idrac-scan'), action: 'idrac.scan.replace.removed', target: `${dc}${rid ? ` · 대역 ${rid}` : ''}`, detail: `발견되지 않아 지운 등록 ${r.removed}대: ${list}` });
  }
  return { ...r, ...(skippedNoCreds ? { skippedNoCreds } : {}), ...(keptCreds ? { keptCreds } : {}), ...(changedDuringScan ? { changedDuringScan } : {}), ...(r.ok && overwrote.length ? { overwrote } : {}) };
}

/**
 * 등록부 → 주소로 찾는 색인(스캔이 보는 주소 = 기본 포트의 iDRAC). 같은 주소가 여럿이면 일괄 변경이 바꾼 항목 → id 가 주소인 항목(스캔이 만든 줄) → 먼저 나온 항목 순이다.
 *   byTag · byNameIp 는 이름(DNS)으로 등록한 항목만이다(namedHostIps) — 주소로 등록한 장비가 다른 주소에서 같은 태그로 나오면 주소가 바뀐 것이라 예전처럼 새 줄로 둔다(이으면 죽은 주소를 계속 수집한다).
 * @returns {{byId: Map<string, object>, byAddr: Map<string, object>, byTag: Map<string, object>, byNameIp: Map<string, object[]>}}
 */
function indexByAddress(list) {
  const byId = new Map(); const byAddr = new Map(); const byTag = new Map(); const byNameIp = new Map(); const rank = (s, a) => (s.pwBy === PW_BY_ROTATE ? 2 : 0) + (String(s.id) === a ? 1 : 0);
  for (const s of list) {
    byId.set(String(s.id), s); const a = s.type === 'ome' ? '' : endpointKey(s.host);
    if (a && (!byAddr.has(a) || rank(s, a) > rank(byAddr.get(a), a))) byAddr.set(a, s);
    const ips = namedHostIps(s); if (!ips) continue;
    const tag = tagKey(s.serviceTag); if (tag && (!byTag.has(tag) || rank(s, a) > rank(byTag.get(tag), a))) byTag.set(tag, s);
    for (const ip of ips) { const l = byNameIp.get(ip); if (l) l.push(s); else byNameIp.set(ip, [s]); }
  }
  return { byId, byAddr, byTag, byNameIp };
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
/** 저장(normalize)과 같은 host 꼴 — 스킴 없으면 https · 끝 / 제거(비교용). 길이를 먼저 자른다(외부 입력 정규식). */
const testHostKey = (h) => { let t = String(h ?? '').trim().slice(0, 2048); if (!/^https?:\/\//.test(t)) t = `https://${t}`; while (t.endsWith('/')) t = t.slice(0, -1); return t; };
/** Test connectivity + read current power for a server (uses stored pw if blank). */
export async function testServer(body, { maySend = null } = {}) {
  let entry = body;
  if (!entry.password && entry.id) {
    const saved = loadRegistry().find((s) => s.id === entry.id);
    // 91회차 ⓐ: 저장 경로(normalize — **정규화한** host · username 이 바뀌면 비밀을 버린다, v2.770)와 같은 판정 — 다른 계정명 · 주소로 저장 비밀번호를 보내지 않는다.
    if (saved && accessMoved(saved, { host: body.host !== undefined ? testHostKey(body.host) : undefined, username: body.username !== undefined ? String(body.username).trim() : undefined }, ['host', 'username'])) {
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
  if (!/^https?:\/\//.test(host)) host = `https://${host}`;
  const normalized = { ...entry, host: trimTrailingSlashes(host) };
  // 전체 점검 33회차 F1(재현): 등록(normalize)과 같은 SSRF 정적 가드 — 예전에는 연결 테스트만 루프백 · 링크로컬 · 우회 표기를 그대로 찔렀다
  //   (IP 리터럴은 dispatcher 의 ssrfLookup 을 타지 않는다). 저장 비밀을 물려받는 테스트는 host 가 저장값이라 등록 때 이미 지났다.
  { const ssrf = ssrfBlockReason(normalized.host); if (ssrf) return { ok: false, reason: `host 거부: ${ssrf}` }; }
  const started = Date.now(); const log = body?.once === true ? secretLog() : null;
  try {
    if (entry.type === 'ome') {
      const r = await testOme(normalized, { once: body?.once === true, maySend, log });
      return { ok: true, ms: r.ms, devices: r.devices, auth: r.auth, watts: r.sampleWatts, type: 'ome' };
    }
    // 고RTT 블립으로 '연결 실패' 오판되지 않도록 전력 확인은 1회 재시도.
    // once(키볼트 ‘먼저 확인’ · 접속 시험): 비밀번호를 한 번만 보낸다 — 방식마다 한 번씩 보내는 보통 길은 틀린 비밀번호 하나로 장비의 실패를 두세 번 쌓는다(재현). 시한 초과에도 다시 보내지 않는다.
    if (body?.once === true) await loginSingle(normalized, { maySend, log });
    const r = body?.once === true ? await fetchPower(normalized) : await retryTransient(() => fetchPower(normalized));
    let info = null;
    try { info = await fetchInventory(normalized); } catch { /* power test still succeeds */ }
    return { ok: true, ms: Date.now() - started, watts: r.watts, model: r.model, serviceTag: r.serviceTag, powerState: r.powerState, info };
  } catch (err) {
    const d = describeError(err);
    return { ok: false, reason: d.message, hint: d.hint, code: d.code, ms: Date.now() - started, ...log?.mark(), ...heldMark(err) };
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
