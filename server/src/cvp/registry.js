/**
 * cvp/registry.js — Arista CloudVision(CVP) 서버 등록부(v2.608).
 *
 * 등록은 **중앙**에서 하고 수집 주체(agent)를 지정한다: agent '' = 중앙 직접 · '<엣지명>' = 그 엣지가 수집.
 * 엣지는 자기 몫을 `agent/cvpConfigPull.js` 로 받아 반영한다(SAN 스위치·스토리지와 같은 위임 축).
 *
 * 보안(server/CLAUDE.md — 되돌리지 말 것):
 *  - token·password 는 secretVault 봉인 대상('cvp-servers.json' 을 SECRET_FILES 에 등록 + .gitignore).
 *  - 원자적 쓰기 + 로드 손상 시 preserveCorrupt(빈 목록 저장이 전 자격증명을 지우는 사고 방지).
 *  - host 는 형식 검사 + ssrfBlockReason(링크로컬/루프백/우회표기 차단, RFC1918 허용).
 *  - **접속 대상(host·username·authMode)이 바뀌면 저장 비밀을 승계하지 않는다**(util/secretCarry — v2.500).
 *  - 응답에는 비밀을 싣지 않는다(`********` + hasToken/hasPassword).
 */
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync } from '../util/atomicWrite.js';
import { makeLoadError, filterObjectElements, devicesForThisNode as coreDevicesForThisNode, devicesForAgent as coreDevicesForAgent, splitForPull } from '../util/registryCore.js'; // v2.613 PERSIST2613-04
import { openSecretsDeep, sealSecretsDeep } from '../security/secretVault.js';
import { keepLostSeals } from '../security/keepSealed.js';
import { ssrfBlockReason } from '../collector/registry.js';
import { accessMoved, dropCarriedSecrets, secretProvided } from '../util/secretCarry.js';
import { cvpAuthGuard } from './authGuard.js';
import { releaseMovedStops } from '../util/authGuard.js';
import { fileUndoPoint } from '../util/fileUndo.js';

const FILE = () => path.join(config.configDir, 'cvp-servers.json');
export const MAX_SERVERS = 64;
export const REDACTED = '********';
const RE_NAME = /^[^<>"'\x00-\x1f\x7f]{1,64}$/; // eslint-disable-line no-control-regex
const RE_HOSTNAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,253}$/;
const CTRL = /[\x00-\x1f\x7f]/; // eslint-disable-line no-control-regex

/** 엣지 이름 비교 — 대소문자·앞뒤 공백 무시(토큰 바인딩·장비 배정과 같은 규칙 — util/agentKey.js 머리말). */
export const agentKeyEq = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

let _db = null;

/**
 * v2.612 LEFT2612-01: 등록부 파일을 읽지 못했으면(손상 → preserveCorrupt) 그 사실을 기억한다. 설정 pull 라우트
 *   (routes/central.js)가 이 값을 보고 503 으로 답한다 — 빈 목록을 ok:true 로 내려보내면 엣지가 장비 목록·스냅샷을
 *   통째로 지운다. 다음 저장이 성공하면 풀린다(그때부터는 관리자가 다시 만든 목록이 진실이다).
 */
// v2.613 PERSIST2613-04 · DEPS2613-04: 손상 보존본 판정(corruptOnlyReason)·로드 오류 상태·원소 필터·법인 축 판정은 util/registryCore.js 하나다.
const loadErr = makeLoadError({ label: 'CVP 등록부', file: FILE, mustOpen: true });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
export function registryLoadError() { load(); return loadErr.get(); }

// 결정(78 남긴 것 ①): parse 실패(형식 · 복호 포함 — 예전 try 블록과 같은 범위)만 손상이다.
const parseDb = (text) => {
  const raw = JSON.parse(text);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('형식 오류');
  const p = openSecretsDeep(raw);
  return { servers: filterObjectElements(p.servers).list }; // v2.613 PERSIST2613-04: 원소 필터는 util/registryCore.js 하나
};
const WHAT = 'CVP 등록부(cvp-servers.json)';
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
/** 결정(78 남긴 것 ①): 거절이면 던진다(status 409 · code 'registry-unreadable') — 던지는 저장 함수(saveServer)의 규약에 맞춘다. */
function assertWritable() { load(); loadErr.assertWritable(WHAT); }

/** 비밀 칸 — 이어받아도 되는가는 접속처 · 계정 · 인증 방식(saveServer 의 moved 와 같은 셋). 방식이 쓰지 않는 칸은 싣지 않는다(지운 것이다). */
function* secretSlots(d) { for (const s of Array.isArray(d?.servers) ? d.servers : []) if (s && typeof s === 'object') yield { id: String(s.id), same: `${s.host ?? ''}\n${s.username ?? ''}\n${s.authMode ?? ''}`.toLowerCase(), box: s, field: s.authMode === 'password' ? 'password' : 'token', at: s.updatedAt }; }
function persist(servers = load().servers) {
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로(엣지 pull · 시드)도 읽기 오류 중에 원본을 덮지 않는다(던진다)
  const before = _db?.servers;   // 쓰기 전 목록 — 호출부는 쓰기가 끝난 뒤에 메모리를 바꾼다
  atomicWriteFileSync(FILE(), JSON.stringify(sealSecretsDeep(keepLostSeals(FILE(), { version: 1, servers }, secretSlots)), null, 2), { mode: 0o600 });
  loadErr.clear(); // v2.612 LEFT2612-01
  releaseMovedStops(cvpAuthGuard, before, servers, cvpAccessMoved);   // 접속처를 고친 서버는 인증 정지를 한 번 푼다(util/authGuard.js '접속처를 고치면')
}
/** 접속처(주소 · 계정 · 인증 방식)가 바뀌었는가 — 저장 비밀을 버리는 판정(saveServer)과 정지를 푸는 판정(persist)이 같은 하나다. */
const cvpAccessMoved = (prev, next) => accessMoved(prev, next, ['host', 'username', 'authMode']);

/**
 * host 입력 → 기준 URL(`https://host[:port]`). URL(스킴 http/https) 또는 `host[:port]` 를 받는다.
 * 경로·쿼리·계정(userinfo)은 받지 않는다(토큰이 URL 에 실려 로그로 새지 않게). 오류면 { issue }.
 * @returns {{ base?: string, issue?: string }}
 */
export function baseUrlOf(host) {
  const raw = typeof host === 'string' ? host.trim() : '';
  if (!raw) return { issue: 'host 를 입력하세요.' };
  if (CTRL.test(raw) || /\s/.test(raw)) return { issue: 'host 에 공백·제어문자가 있습니다.' };
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); }
  catch { return { issue: 'host 형식 오류 — URL(https://cvp.example) 또는 호스트[:포트]' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { issue: 'http/https 만 허용됩니다.' };
  if (u.username || u.password) return { issue: 'host 에 계정 정보를 넣지 마세요(인증 칸을 쓰세요).' };
  if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return { issue: 'host 에는 경로·쿼리를 넣지 마세요(주소와 포트만).' };
  const hn = u.hostname.replace(/^\[|\]$/g, '');
  if (!hn || (!RE_HOSTNAME.test(hn) && !/^[0-9a-f:.]+$/i.test(hn))) return { issue: 'host 형식 오류 — IP/호스트명만' };
  const ssrf = ssrfBlockReason(u.origin);
  if (ssrf) return { issue: `host 차단: ${ssrf}` };
  return { base: u.origin };
}

const pub = (s) => {
  if (!s) return null;
  const { token, password, ...rest } = s;
  return { ...rest, token: token ? REDACTED : '', password: password ? REDACTED : '', hasToken: !!token, hasPassword: !!password };
};

/** 목록 — 비밀은 절대 반환하지 않는다. */
export function listServers() { return load().servers.map(pub); }
export function getServer(id) { return pub(load().servers.find((s) => s.id === id) || null); }
/** 비밀 포함(수집기·엣지 배포 전용 — 라우트 응답에 싣지 말 것). */
export function getServerWithSecret(id) { return load().servers.find((s) => s.id === id) || null; }

/** 입력 검증(순수). 오류면 사유, 정상이면 null. `prev` 는 수정 대상(비밀 승계 여부 판정에 쓴다). */
export function serverInputIssue(input = {}, prev = null) {
  if (!input || typeof input !== 'object') return '입력 형식 오류';
  if (!RE_NAME.test(String(input.name ?? '').trim())) return '표시명 형식 오류(1~64자, <>"\' 금지)';
  const b = baseUrlOf(input.host);
  if (b.issue) return b.issue;
  const mode = input.authMode === 'password' ? 'password' : input.authMode === 'token' || input.authMode == null || input.authMode === '' ? 'token' : null;
  if (!mode) return "authMode 는 'token' 또는 'password' 입니다.";
  const moved = prev ? accessMoved(prev, normFields(input), ['host', 'username', 'authMode']) : true;
  if (mode === 'token') {
    const t = input.token;
    if (typeof t === 'string' && CTRL.test(t)) return '토큰에 제어문자(개행·탭 등)가 있습니다 — 붙여넣기 내용을 확인하세요.';
    if (!secretProvided(t) && (moved || !prev?.token)) return '서비스 계정 토큰을 입력하세요.';
  } else {
    if (!String(input.username ?? '').trim()) return '접속 계정을 입력하세요.';
    const p = input.password;
    if (typeof p === 'string' && CTRL.test(p)) return '비밀번호에 제어문자(개행·탭 등)가 있습니다 — 붙여넣기 내용을 확인하세요.';
    if (!secretProvided(p) && (moved || !prev?.password)) return '비밀번호를 입력하세요.';
  }
  const agent = String(input.agent ?? '');
  if (agent.length > 64 || CTRL.test(agent)) return '담당 엣지 이름 형식 오류(64자 이하)';
  return null;
}

function normFields(input) {
  return {
    host: String(input.host ?? '').trim(),
    username: String(input.username ?? '').trim(),
    authMode: input.authMode === 'password' ? 'password' : 'token',
  };
}

/**
 * 저장(신규·수정). 반환은 공개 형태 + (접속 대상이 바뀌어 버린 비밀이 있으면) `droppedSecrets`.
 */
export function saveServer(input = {}) {
  assertWritable();   // 결정(78 남긴 것 ①): '없는 CVP 서버' · 중복 판정보다 먼저(읽지 못한 빈 목록과 견주지 않는다)
  const db = load();
  const existing = input.id ? db.servers.find((s) => s.id === input.id) : null;
  if (input.id && !existing) throw new Error('없는 CVP 서버입니다.');
  const issue = serverInputIssue(input, existing);
  if (issue) throw new Error(issue);
  const f = normFields(input);
  // 25회차 F-6(재현): 사본에 고치고 쓰기 성공 뒤에만 메모리를 바꾼다(저장 실패에도 폴러 · /cvp-config 가 새 host · 토큰을 쓰던 것)
  const srv = existing ? { ...existing } : { id: `cvp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, createdAt: Date.now() };
  const moved = !!existing && cvpAccessMoved(existing, f);
  let droppedSecrets = [];
  if (moved) droppedSecrets = dropCarriedSecrets(srv, input, ['token', 'password']);
  if (secretProvided(input.token)) srv.token = String(input.token).trim();
  if (secretProvided(input.password)) srv.password = String(input.password);
  // 모드와 무관한 비밀은 남기지 않는다(토큰 모드로 바꾸면 비밀번호를 버린다 — 쓰지 않는 비밀을 쥐고 있지 않게).
  if (f.authMode === 'token' && srv.password !== undefined && !secretProvided(input.password)) { delete srv.password; if (existing) droppedSecrets.push('password'); }
  if (f.authMode === 'password' && srv.token !== undefined && !secretProvided(input.token)) { delete srv.token; if (existing) droppedSecrets.push('token'); }
  Object.assign(srv, {
    name: String(input.name).trim(),
    host: f.host,
    authMode: f.authMode,
    username: f.authMode === 'password' ? f.username : '',
    agent: String(input.agent ?? '').trim(),
    verifyTls: input.verifyTls === true,
    enabled: input.enabled !== false,
    datacenterId: String(input.datacenterId ?? '').trim().slice(0, 64),
    note: String(input.note ?? '').slice(0, 200),
    updatedAt: Date.now(),
  });
  if (!existing && db.servers.length >= MAX_SERVERS) throw new Error(`CVP 서버는 최대 ${MAX_SERVERS}개까지 등록할 수 있습니다.`);
  // 25회차 F-7(재현): 중복(주소 + 담당) 검사가 신규에만 있어 수정으로 같은 CVP 를 두 번 수집했다(장비 행 두 벌 · Overview 부풀림) — 자기 자신을 뺀 목록과
  //   27회차 반증 D-6: 수정은 **키(주소 · 담당)를 바꿀 때만** 견준다(이미 있던 중복 두 대가 비활성화까지 잠기던 것) · 상대 서버를 밝힌다.
  const keyChanged = !existing || baseUrlOf(existing.host).base !== baseUrlOf(f.host).base || !agentKeyEq(existing.agent, srv.agent);
  const dupSrv = keyChanged ? db.servers.find((s) => s !== existing && baseUrlOf(s.host).base === baseUrlOf(f.host).base && agentKeyEq(s.agent, srv.agent)) : null;
  if (dupSrv) throw new Error(`같은 주소·같은 담당의 CVP 서버가 이미 등록되어 있습니다 — '${String(dupSrv.name || dupSrv.id || '').slice(0, 80)}'.`);
  const nextList = existing ? db.servers.map((s) => (s === existing ? srv : s)) : [...db.servers, srv];
  persist(nextList);
  db.servers = nextList;
  return { ...pub(srv), ...(droppedSecrets.length ? { droppedSecrets: [...new Set(droppedSecrets)] } : {}) };
}

export function deleteServer(id) {
  assertWritable();   // 결정(78 남긴 것 ①): '없는 CVP 서버' 404 보다 먼저
  const db = load();
  const i = db.servers.findIndex((s) => s.id === id);
  if (i < 0) return false;
  const nextList = db.servers.filter((_, j) => j !== i);
  persist(nextList); db.servers = nextList;   // 25회차 F-6: 쓰기 성공 뒤에만
  return true;
}

/** 이 노드가 수집할 서버(비밀 포함). 중앙 여부는 centralUrl 로 가른다. */
export function serversForThisNode({ servers = load().servers, agentName = config.agent.name, isEdge = !!config.agent.centralUrl } = {}) {
  return coreDevicesForThisNode(servers, { agentName, isEdge }); // v2.613 DEPS2613-04: 판정은 util/registryCore.js 하나(agentKeyEq 와 같은 정규화)
}

/** 특정 엣지 몫(중앙의 config 서빙용 — 비밀 포함: 엣지가 CVP 에 로그인해야 한다). */
export function serversForAgent(agentName) {
  return coreDevicesForAgent(load().servers, agentName); // v2.613 DEPS2613-04
}

/** 엣지: 중앙 pull 결과 반영 — 내 몫을 통째로 교체. 빠진 id 를 돌려준다(호출자가 스냅샷·DB 행을 지운다). */
export function applyPulledServers(list) {
  const db = load();
  const next = (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s === 'object' && typeof s.id === 'string' && s.id)
    .slice(0, MAX_SERVERS)
    .map((s) => ({ ...s, pulled: true }));
  const { keep, mine: before } = splitForPull(db.servers, next, config.agent.name);
  const all = [...keep, ...next];
  persist(all); db.servers = all;   // 25회차 F-6: 쓰기 성공 뒤에만
  const nextIds = new Set(next.map((s) => s.id));
  return { count: next.length, removed: [...before].filter((id) => !nextIds.has(id)) };
}

/**
 * v2.708 데모(mock) 시드 — 등록부가 **비어 있을 때만** 주어진 CVP 서버를 그대로 넣는다(id 는 호출자가 `mock-` 접두로 준다).
 * 입력 검증·SSRF 판정을 건너뛰는 것은 데모 전용이라서다(접속하지 않는다) — 라우트에서 부르지 말 것(mock/demo/cvp.js 만 부른다).
 * 등록부를 못 읽었으면(손상) 시드하지 않는다.
 */
export function seedDemoServers(list) {
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: '시드할 CVP 서버가 없습니다.' };
  const db = load();
  if (db.servers.length) return { ok: false, reason: '등록부가 비어 있지 않습니다.' };
  if (loadErr.get()) return { ok: false, reason: '등록부를 읽지 못했습니다(손상 보존본이 있습니다).' };
  db.servers = list.slice(0, MAX_SERVERS).map((s) => ({ ...s, id: String(s.id), createdAt: s.createdAt || Date.now(), updatedAt: Date.now() }));
  persist();
  return { ok: true, count: db.servers.length };
}

/**
 * v3.26.0: 데모 보충 — 등록부가 **데모(mock-) 서버뿐**일 때 없는 id 만 덧붙인다(시연 규모로 늘어난 CVP). mock/demo/cvp.js 만 부른다.
 */
export function topUpDemoServers(list) {
  if (!Array.isArray(list) || !list.length) return { ok: false, reason: '보충할 CVP 서버가 없습니다.' };
  const db = load();
  if (loadErr.get()) return { ok: false, reason: '등록부를 읽지 못했습니다(손상 보존본이 있습니다).' };
  if (db.servers.some((x) => !String(x.id || '').startsWith('mock-'))) return { ok: false, reason: '사람이 등록한 CVP 가 있습니다.' };
  const have = new Set(db.servers.map((x) => String(x.id)));
  const add = list.filter((x) => String(x.id || '').startsWith('mock-') && !have.has(String(x.id))).slice(0, Math.max(0, MAX_SERVERS - db.servers.length));
  if (!add.length) return { ok: true, count: 0, added: [] };
  db.servers = [...db.servers, ...add.map((x) => ({ ...x, id: String(x.id), createdAt: x.createdAt || Date.now(), updatedAt: Date.now() }))];
  persist();
  return { ok: true, count: add.length, added: add.map((x) => String(x.id)) };
}

/**
 * 결정 D7(2026-12-19 사용자 '법인별 엣지 수는 유동적' · '엣지 이관 화면 하나'): 담당 엣지(agent)만 일괄로 바꾼다 — 엣지가 늘거나 줄 때 장비를 옮긴다.
 *   접속처(host · 계정 · 포트)는 그대로라 저장 비밀은 승계한다(저장 함수의 'agent 변경은 승계' 와 같은 규칙 — util/secretCarry.js 는 접속처 변경에만).
 *   쓰기는 한 번 · 쓰기 성공 뒤에만 메모리를 바꾼다. 중앙 전용(엣지 사본은 다음 pull 이 덮는다 — 라우트가 엣지 노드에서 막는다).
 * @param {string[]} ids 옮길 id(글자만 · 없는 id 는 missing)
 * @param {string} agent 새 담당('' = 중앙 직접)
 * @returns {{ changed:Array<{id:string,name:string,from:string}>, same:string[], missing:string[], conflict:Array<{id:string,name:string,with:string}> }}
 */
export function setAgentMany(ids, agent) {
  assertWritable();
  const db = load();
  const to = String(agent ?? '').trim().slice(0, 64);
  const want = new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && x));
  const changed = []; const same = []; const seen = new Set(); const conflict = [];
  let next = db.servers.slice();
  for (let i = 0; i < next.length; i++) {
    const d = next[i];
    if (!want.has(d.id) || seen.has(d.id)) continue;
    seen.add(d.id);
    const from = String(d.agent ?? '').trim();
    if (from.toLowerCase() === to.toLowerCase()) { same.push(d.id); continue; }   // 대소문자만 다르면 같은 엣지(util/agentKey.js 규칙) — 이관으로 세지 않는다
    // 25회차 F-7 규칙(주소 + 담당 중복 금지)을 옮긴 뒤에도 지킨다 — 같은 CVP 를 새 담당이 이미 갖고 있으면 옮기지 않는다(장비 행 두 벌).
    const base = baseUrlOf(d.host).base;
    const dup = next.find((s, j) => j !== i && baseUrlOf(s.host).base === base && agentKeyEq(s.agent, to));
    if (dup) { conflict.push({ id: d.id, name: String(d.name ?? ''), with: String(dup.name || dup.id || '').slice(0, 80) }); continue; }
    changed.push({ id: d.id, name: String(d.name ?? ''), from });
    next[i] = { ...d, agent: to, updatedAt: Date.now() };   // 저장 함수와 같게 고친 시각을 갱신
  }
  if (changed.length) { persist(next); db.servers = next; }
  return { changed, same, missing: [...want].filter((x) => !seen.has(x)), conflict };
}

/** 등록부를 지금 그대로 되돌리는 함수(한 틱 안에서만 — util/fileUndo.js) — 다음 읽기가 파일에서 다시 읽는다. */
export function registryUndoPoint() { const file = fileUndoPoint(FILE()); return () => { _db = null; file(); }; }
export function _resetForTest() { _db = null; loadErr.clear(); }
