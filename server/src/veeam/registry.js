/**
 * veeam/registry.js — Veeam Backup & Replication 서버 등록부(v2.751).
 *
 * 서버는 **중앙 포탈에서 등록**하고 ① 어느 vCenter 의 VM 을 백업하는지(vcenterIds) ② 누가 읽는지(agent)를 정한다:
 *   agent '' = 중앙이 직접 읽음 · agent '<엣지명>' = 그 엣지가 읽음(스토리지 원격 점검과 같은 축 — storage/registry.js).
 * 엣지는 자기 몫을 config pull(agent/veeamConfigPull.js)로 받아 이 등록부에 pulled:true 로 반영한다(같은 모듈이 양쪽에서 동작).
 *
 * 보안(server/CLAUDE.md — 자격증명 파일 규칙):
 *  - password 는 secretVault 봉인(SECRET_FILES 에 veeam-servers.json 등록) · 원자적 쓰기 · 로드 손상 preserveCorrupt.
 *  - host 는 형식 화이트리스트 + ssrfBlockReason(링크로컬·루프백·우회 표기 차단, RFC1918 허용).
 *  - 접속처(host·port·username)가 바뀌면 저장 비밀번호를 승계하지 않는다(util/secretCarry.js). agent 변경은 승계한다(같은 서버).
 *  - 비밀번호 제어문자 거부(헤더·폼 본문 오류 문구로 값이 새지 않게 — storage v2.311 과 같은 이유).
 */
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError, filterObjectElements, devicesForThisNode as coreForThisNode, devicesForAgent as coreForAgent } from '../util/registryCore.js';
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js';
import { ssrfBlockReason } from '../collector/registry.js';
import { accessMoved, dropCarriedSecrets } from '../util/secretCarry.js';

const FILE = () => path.join(config.configDir, 'veeam-servers.json');
export const MAX_SERVERS = 200;
const RE_HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,253}$/;
const RE_NAME = /^[^<>"']{1,64}$/;
const RE_API_VER = /^\d{1,2}\.\d{1,2}-rev\d{1,2}$/;
export const DEFAULT_PORT = 9419;
// v12.0 의 첫 판(1.1-rev0). 상위 판 서버(12.1~13)도 이전 판을 받는다 — 서버가 거절하면 화면에서 바꾼다.
export const DEFAULT_API_VERSION = '1.1-rev0';

let _db = null;
const loadErr = makeLoadError({ label: 'Veeam 서버 등록부', file: FILE });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
export function registryLoadError() { load(); return loadErr.get(); }

// 결정(78 남긴 것 ①): parse 실패(형식 · 복호 포함 — 예전 try 블록과 같은 범위)만 손상이다.
const parseDb = (text) => {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류');
  const p = openSecretsDeep(raw);
  return { servers: filterObjectElements(p.servers).list };
};
const WHAT = 'Veeam 서버 등록부(veeam-servers.json)';
function load() {
  if (_db && !loadErr.readPending()) return _db;
  // 손상은 보존본으로 옮기고(사유 포함) 오류를 세운다(loadErr.read). 결정(78 남긴 것 ①): 읽기 오류는 원본을 그대로 두고 · 캐시하지 않고 · 쓰기를 거절한다.
  const r = loadErr.read(FILE(), parseDb);
  if (r.kind === 'ok') { _db = r.value; return _db; }
  loadErr.checkCorruptOnly(FILE());
  _db = { servers: [] };
  return _db;
}
/** 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다. */
export function registryWriteRefusal() { load(); return loadErr.writeRefusal(WHAT); }
/** 결정(78 남긴 것 ①): 거절이면 던진다(status 409) — 제자리 변경(saveServer · applyPulledServers)보다 먼저 부른다. */
function assertWritable() { load(); loadErr.assertWritable(WHAT); }

function persist(servers = load().servers) {
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로도 읽기 오류 중에 원본을 덮지 않는다(던진다)
  atomicWriteFileSync(FILE(), JSON.stringify(sealSecretsDeep({ version: 1, servers }), null, 2), { mode: 0o600 });
  loadErr.clear();
}
/**
 * 94회차 F1(87회차 85 E2 확정 — 재현): 새 목록을 **먼저 파일에 쓰고**, 성공했을 때만 메모리에 반영한다.
 *   예전에는 db.servers 를 바꾼 뒤 persist 해, 쓰기 실패(ENOSPC · 봉인 정책 잠금 · EISDIR)로 던진 뒤에도 메모리만 새 값이었다 —
 *   pull 은 서명(_lastSig)을 갱신하지 않아 다음 pull 이 같은 목록을 다시 적용하는데, 그때 이전 값이 이미 메모리에서 사라져
 *   removed · moved 가 비었다(빠진 서버의 결과 · 인증 정지가 남고, 접속처를 고친 서버가 옛 접속처의 인증 정지로 계속 멈춤).
 *   관리 화면 저장 · 삭제도 실패(400)를 받았는데 폴러는 새 접속처 · 비밀번호로 돌았다(재시작하면 디스크 값으로 되돌아감).
 */
function commit(db, next) {
  persist(next);
  db.servers = next;
}

const redact = ({ password, ...d }) => ({ ...d, hasPassword: !!password });
/**
 * v2.762(G1·G2): 접속처 지문 — 소문자 host:port:username 의 sha256 앞 16자. 결과에 실어 '어느 접속처에서 읽은 것인가' 를 대조한다
 *   (secretCarry.accessMoved 와 같은 세 칸 · 사용자명 평문을 결과 파일·선로에 싣지 않는다). 비밀번호는 넣지 않는다(바꿔도 같은 서버).
 */
export function accessFingerprint(d) {
  if (!d || typeof d !== 'object') return '';
  const key = `${String(d.host ?? '').trim().toLowerCase()}:${Number(d.port) || DEFAULT_PORT}:${String(d.username ?? '').trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
}
/** 이 사본의 접속처가 등록부의 지금 접속처인가 — 작업이 도는 동안 주소 · 계정을 고쳤으면 그 늦은 거부로 고친 서버를 멈추지 않는다(호출부가 정지를 적기 전에 본다). 등록부에 없는 원소는 견줄 것이 없다(참). */
export function isCurrentAccess(d, get = getServerWithSecret) { const now = get(d?.id); return !now || accessFingerprint(now) === accessFingerprint(d); }
/** 목록 — 비밀번호는 반환하지 않는다(hasPassword 만). */
export function listServers() { return load().servers.map(redact); }
/** 수집기 전용(비밀 포함). */
export function getServerWithSecret(id) { return load().servers.find((d) => d.id === id) || null; }

/** 입력 검증(순수). 오류면 사유, 정상이면 null. */
export function serverInputIssue(input = {}) {
  if (!RE_NAME.test(String(input.name || '').trim())) return '표시명 형식 오류(1~64자, <>"\' 금지)';
  const host = String(input.host || '').trim();
  if (!RE_HOST.test(host)) return 'host 형식 오류 — IP/호스트명만(스킴·포트·공백·선행 - 불가)';
  const ssrf = ssrfBlockReason(`https://${host}`);
  if (ssrf) return `host 차단: ${ssrf}`;
  const port = input.port == null || input.port === '' ? DEFAULT_PORT : Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return '포트는 1~65535 정수여야 합니다.';
  if (!String(input.username || '').trim()) return '접속 계정을 입력하세요.';
  if (/[\x00-\x1f\x7f]/.test(String(input.password ?? ''))) return '비밀번호에 제어문자(개행·탭 등)가 포함되어 있습니다 — 붙여넣기 내용을 확인하세요.'; // eslint-disable-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(String(input.username ?? ''))) return '계정에 제어문자가 포함되어 있습니다.'; // eslint-disable-line no-control-regex
  const v = String(input.apiVersion || '').trim();
  if (v && !RE_API_VER.test(v)) return "API 판 형식 오류 — 예: '1.1-rev0'(v12.0)·'1.1-rev2'(v12.2)·'1.2-rev0'(v13)";
  const ids = normVcenterIds(input.vcenterIds);
  if (!ids.length) return '이 Veeam 서버가 백업하는 vCenter 를 하나 이상 고르세요.';
  return null;
}

function normVcenterIds(v) {
  const arr = Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []);
  const out = [];
  for (const x of arr) {
    const id = typeof x === 'string' ? x.trim() : '';
    if (id && id.length <= 128 && !/[\x00-\x1f]/.test(id) && !out.includes(id)) out.push(id); // eslint-disable-line no-control-regex
    if (out.length >= 32) break;
  }
  return out;
}

export function saveServer(input = {}) {
  assertWritable();   // 결정(78 남긴 것 ①): 제자리 변경 · '서버를 찾을 수 없습니다' 보다 먼저
  const db = load();
  const issue = serverInputIssue(input);
  if (issue) throw new Error(issue);
  const host = String(input.host || '').trim();
  const port = input.port == null || input.port === '' ? DEFAULT_PORT : Number(input.port);
  const username = String(input.username || '').trim();
  const existing = input.id ? db.servers.find((d) => d.id === input.id) : null;
  if (input.id && !existing) throw new Error('서버를 찾을 수 없습니다.');
  // 94회차 F1: 사본 위에서 고친다(쓰기가 실패하면 메모리의 기존 원소는 그대로 — commit)
  const dev = existing ? { ...existing } : { id: `vbr-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: Date.now(), pulled: false };
  // 접속처(host·port·username)가 바뀌면 옛 비밀번호를 새 접속처로 보내지 않는다(util/secretCarry.js).
  const moved = !!existing && accessMoved({ host: existing.host, port: String(existing.port || DEFAULT_PORT), username: existing.username || '' },
    { host, port: String(port), username }, ['host', 'port', 'username']);
  const password = String(input.password ?? '');
  let droppedSecrets = [];
  if (password && password !== '********') dev.password = password;
  else if (moved) droppedSecrets = dropCarriedSecrets(dev, input, ['password']);
  if (!existing && !dev.password) throw new Error('비밀번호를 입력하세요.');
  // v2.763(V1-4): 수정이라도 host:port 를 **바꾸면** 중복을 본다(예전에는 신규만 — 수정으로 남의 host:port 를 받아 같은 Veeam 을 두 번 읽었다).
  //   host:port 가 그대로인 수정은 보지 않는다 — 이미 중복인 쌍(옛 결함으로 생긴 것)의 비밀번호 수정·끄기까지 막지 않게.
  const keyChanged = !existing || String(existing.host || '').trim().toLowerCase() !== host.toLowerCase() || Number(existing.port || DEFAULT_PORT) !== port;
  if (keyChanged && db.servers.some((d) => d.id !== dev.id && String(d.host).toLowerCase() === host.toLowerCase() && Number(d.port || DEFAULT_PORT) === port)) {
    throw new Error(`이미 등록된 Veeam 서버입니다(${host}:${port}).`);
  }
  Object.assign(dev, {
    name: String(input.name || '').trim(), host, port, username,
    agent: String(input.agent || '').trim().slice(0, 64),
    vcenterIds: normVcenterIds(input.vcenterIds),
    apiVersion: String(input.apiVersion || '').trim() || DEFAULT_API_VERSION,
    enabled: input.enabled !== false, note: String(input.note || '').slice(0, 200),
  });
  if (!existing && db.servers.length >= MAX_SERVERS) throw new Error(`Veeam 서버는 최대 ${MAX_SERVERS}대까지 등록할 수 있습니다.`);
  commit(db, existing ? db.servers.map((d) => (d === existing ? dev : d)) : [...db.servers, dev]);
  // v2.761 B4: moved 를 돌려준다 — 호출부(관리 라우트·대량 가져오기)가 옛 접속처의 결과(lastOk)와 인증 정지를 지운다.
  return { ...redact(dev), ...(droppedSecrets.length ? { droppedSecrets } : {}), ...(moved ? { moved: true } : {}) };
}

export function deleteServer(id) {
  assertWritable();   // 결정(78 남긴 것 ①)
  const db = load();
  const i = db.servers.findIndex((d) => d.id === id);
  if (i < 0) return false;
  commit(db, db.servers.filter((_, k) => k !== i));   // 94회차 F1: 쓰기 성공 뒤에 메모리에서 뺀다
  return true;
}

/**
 * v2.763(V2-1=V5-3): 엣지 노드에서 중앙이 배정한(pulled) 서버는 이 노드에서 고치거나 지우지 않는다 — 고쳐도 pull 이 중앙 응답의 해시만
 *   비교해 되돌리지 않고(엣지 사본이 중앙과 어긋난 채 남는다), 재시작 뒤 첫 pull 에 아무 안내 없이 중앙 값으로 돌아간다. host 를 고치면
 *   중앙이 지문 대조(v2.762 G1)로 그 결과를 계속 버린다. 이 노드에서 직접 등록한 서버(pulled 아님)는 그대로 고칠 수 있다.
 * @returns {string|null} 막을 사유(관리 라우트 409 · 대량 가져오기 오류 행이 같은 문구) — 막지 않으면 null
 */
export function centralManagedReason(d, { isEdge = !!config.agent.centralUrl } = {}) {
  if (!isEdge || !d || d.pulled !== true) return null;
  return '중앙 포탈이 배정한 Veeam 서버라 이 엣지에서는 고치거나 지우지 않습니다 — 여기서 바꾸면 중앙과 어긋나고 재시작 뒤 중앙 값으로 되돌아갑니다. '
    + '중앙 포탈의 설정 › Veeam 백업 서버에서 고치세요(연결 시험·지금 읽기는 이 화면에서 할 수 있습니다).';
}

/** 이 노드가 읽을 서버(중앙 = agent '' · 엣지 = agent 가 내 이름). */
export function serversForThisNode({ servers = load().servers, agentName = config.agent.name, isEdge = !!config.agent.centralUrl } = {}) {
  return coreForThisNode(servers, { agentName, isEdge });
}
/** 특정 엣지 몫(중앙의 config 서빙용 — 비밀번호 포함: 엣지가 Veeam 에 로그인해야 한다). */
export function serversForAgent(agentName) { return coreForAgent(load().servers, agentName); }
/**
 * 데모(mock) Veeam 서버인가 — 판정 코어 하나(보안 잔여 11-27 L7 반증 2회차 nit). 폴러(collectOne — 데모 서버는 수집하지 않는다)와
 *   백업 실행 데모 판본(routes/api/backupRun.js — 데모 계정에는 데모 서버만)이 같은 함수를 쓴다(예전 둘이 대소문자 규칙이 달랐다 — 'MOCK-…' 는
 *   폴러가 실제 서버로 수집하면서 데모 판본에는 데모로 실렸다). 대소문자를 구분한다(폴러의 예전 규칙).
 */
export const isDemoVeeamServerId = (id) => String(id ?? '').startsWith('mock-');
/** 이 vCenter 에 연결된 서버(비밀 없음). */
export function serversForVcenter(vcenterId) {
  return load().servers.filter((d) => d.enabled !== false && Array.isArray(d.vcenterIds) && d.vcenterIds.includes(vcenterId)).map(redact);
}

/**
 * 엣지: 중앙 pull 결과 반영 — 내 몫을 통째로 교체(중앙에서 지운 서버가 유령으로 남지 않게). 빠진 id(removed)와
 * 접속처(host·port·username)가 바뀐 id(moved — v2.761 B4: 호출부가 옛 결과·인증 정지를 지운다)를 돌려준다.
 * v2.761 B6: 중앙에서 받은 원소(pulled)는 **agent 이름과 무관하게** 전부 교체한다 — 엣지 이름이 바뀌면 옛 이름으로 받은 서버
 *   (봉인된 비밀번호 포함)가 영구히 남았다. 남기는 것은 이 노드에서 직접 등록한(pulled 아님) 남의 몫뿐이다.
 */
export function applyPulledServers(list) {
  assertWritable();   // 결정(78 남긴 것 ①): 읽기 오류 중에는 pull 을 적용하지 않는다(던진다 — 다음 pull 이 다시 시도)
  const db = load();
  const mine = String(config.agent.name || '').toLowerCase();
  const replaced = (d) => d.pulled === true || String(d.agent || '').toLowerCase() === mine;
  const keep = db.servers.filter((d) => !replaced(d));
  const prevById = new Map(db.servers.filter(replaced).map((d) => [String(d.id), d]));
  const before = new Set(prevById.keys());
  const clean = (Array.isArray(list) ? list : []).filter((d) => d && typeof d === 'object' && typeof d.id === 'string' && !serverInputIssue({ ...d, password: d.password || '' }))
    .slice(0, MAX_SERVERS)
    .map((d) => ({
      id: d.id.slice(0, 64), name: String(d.name).trim(), host: String(d.host).trim(), port: Number(d.port) || DEFAULT_PORT,
      username: String(d.username).trim(), password: typeof d.password === 'string' ? d.password : '', agent: String(d.agent || '').trim(),
      vcenterIds: normVcenterIds(d.vcenterIds), apiVersion: RE_API_VER.test(String(d.apiVersion || '')) ? d.apiVersion : DEFAULT_API_VERSION,
      enabled: d.enabled !== false, note: String(d.note || '').slice(0, 200), pulled: true,
    }));
  commit(db, [...keep, ...clean]);   // 94회차 F1: 쓰기가 실패하면 던지고 메모리는 이전 목록 그대로 — 다음 pull 이 removed · moved 를 다시 계산한다
  const now = new Set(clean.map((d) => d.id));
  const moved = clean.filter((d) => {
    const p = prevById.get(d.id);
    return !!p && accessMoved({ host: p.host, port: String(p.port || DEFAULT_PORT), username: p.username || '' },
      { host: d.host, port: String(d.port), username: d.username }, ['host', 'port', 'username']);
  }).map((d) => d.id);
  return { count: clean.length, rejected: (Array.isArray(list) ? list.length : 0) - clean.length, removed: [...before].filter((id) => !now.has(id)), moved };
}

/**
 * 결정 D7(2026-12-19 사용자 '법인별 엣지 수는 유동적' · '엣지 이관 화면 하나'): 담당 엣지(agent)만 일괄로 바꾼다 — 엣지가 늘거나 줄 때 장비를 옮긴다.
 *   접속처(host · 계정 · 포트)는 그대로라 저장 비밀은 승계한다(저장 함수의 'agent 변경은 승계' 와 같은 규칙 — util/secretCarry.js 는 접속처 변경에만).
 *   쓰기는 한 번 · 쓰기 성공 뒤에만 메모리를 바꾼다. 중앙 전용(엣지 사본은 다음 pull 이 덮는다 — 라우트가 엣지 노드에서 막는다).
 * @param {string[]} ids 옮길 id(글자만 · 없는 id 는 missing)
 * @param {string} agent 새 담당('' = 중앙 직접)
 * @returns {{ changed:Array<{id:string,name:string,from:string}>, same:string[], missing:string[] }}
 */
export function setAgentMany(ids, agent) {
  assertWritable();
  const db = load();
  const to = String(agent ?? '').trim().slice(0, 64);
  const want = new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && x));
  const changed = []; const same = []; const seen = new Set();
  let next = db.servers.slice();
  for (let i = 0; i < next.length; i++) {
    const d = next[i];
    if (!want.has(d.id) || seen.has(d.id)) continue;
    seen.add(d.id);
    const from = String(d.agent ?? '').trim();
    if (from.toLowerCase() === to.toLowerCase()) { same.push(d.id); continue; }   // 대소문자만 다르면 같은 엣지(util/agentKey.js 규칙) — 이관으로 세지 않는다
    changed.push({ id: d.id, name: String(d.name ?? ''), from });
    next[i] = { ...d, agent: to };
  }
  if (changed.length) commit(db, next);
  return { changed, same, missing: [...want].filter((x) => !seen.has(x)) };
}

export function _resetForTest() { _db = null; loadErr.clear(); }
