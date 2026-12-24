/**
 * 엣지(에이전트)별 개별 central 토큰 — 공유 CENTRAL_TOKEN 1개의 광역 스코프를 좁힌다.
 *
 * 문제(보안 점검): /api/central/* 은 단일 공유 CENTRAL_TOKEN만 검사하고 `?agent=` 는 호출자가
 * 임의로 지정한다. 그래서 토큰을 가진 엣지 한 곳(또는 토큰 유출)만으로 **다른 모든 사이트**의
 * iDRAC 평문 비번(/assignment)·게스트 SSH 비번(/gpu-guest-config)·사용자 passwordHash
 * (/users-config)를 agent 이름만 바꿔 전부 인출할 수 있었다(엣지 1대 침해 → 전 플릿 BMC 장악).
 *
 * 해결: 엣지별 개별 토큰을 발급해 '토큰 ↔ agent'를 바인딩한다. 개별 토큰으로 인증한 요청은
 * 자기 agent의 데이터만 조회할 수 있고, 남의 이름을 지정하면 403이다.
 *
 * 엣지 측 코드 변경이 필요 없다 — 엣지는 이미 이 값을 `X-Central-Token` 헤더로 보내므로,
 * 그 엣지의 CENTRAL_TOKEN(EDGE_TOKEN) 값만 개별 토큰으로 바꿔주면 된다. 따라서 사이트별로
 * 하나씩 점진 이관할 수 있고, 이관 전 엣지는 공유 토큰으로 계속 동작한다(무중단).
 *
 * 저장: CONFIG_DIR/central-agent-tokens.json (0600, 원자적 쓰기). 토큰 원문은 저장하지 않고
 * SHA-256 해시만 보관한다(파일이 유출돼도 토큰을 복원할 수 없다). 발급 시 1회만 평문을 보여준다.
 */

import crypto from 'node:crypto';
import { forgetVerifiedEvidence } from './verifiedEvidence.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWriteFileSync, safeLoadText } from '../util/atomicWrite.js';
import { fileMissing } from '../util/fileMissing.js';   // 134회차: '정말 없는가'(ENOENT 만 — existsSync 는 stat 실패도 false)
import { capStr, capTrim } from '../util/capStr.js';
import { makeLoadError, summarizeRegistryError } from '../util/registryCore.js'; // v2.771(점검 R6-F4-2): '읽지 못함' 표지
import { makeJsonFileReader, READ_RETRY_MS } from '../util/jsonFileLoad.js'; // 87회차 ⓐ: 읽기 오류 ≠ 손상(공용 읽기 판정)
import { isMockMode } from '../mock/demo/flags.js';
import { isSeededDemoEdge } from '../mock/demo/edge.js';   // v3.76.0(재반증 N2): 정리는 시드가 쓴 정확한 엣지 이름만
import { claimedNamesOfFile, normAgentName } from './agentClaims.js';   // v3.76.0(재반증 5차): 인증한 시드 이름(회전 · 회수에도 남는다)

const FILE = path.join(config.configDir, 'central-agent-tokens.json');
const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();
const norm = (a) => String(a || '').trim().toLowerCase();

let cache = null; // [{ agent, hash(hex), createdAt, lastUsedAt, note }]
let claimedSet = null; // v3.76.0: 실제 엣지가 개별 토큰으로 인증한 적이 있는 시드 이름(소문자) — 파일의 `claimed` 칸(agentClaims.js)

/**
 * v2.771(점검 R6-F4-2): 토큰 파일을 **읽지 못했다**는 사실. 예전에는 손상/읽기 오류면 rename 뒤 cache=[] 를 프로세스 수명 동안 고정해
 *   관리 화면이 '0개 발급' 으로 보였고(발급 없음과 구분 불가), 개별 토큰 엣지는 전부 '토큰 불일치' 403, 공유 토큰이 없으면 'central 비활성화' 404 였다.
 *   이제 표지를 두고(관리 화면·getCentralAuthStats·central 게이트 503 이 읽는다), 표지가 선 동안은 캐시를 고정하지 않고 파일이
 *   다시 나타나면(사람이 보존본을 되돌림) 다시 읽는다. 첫 설치(파일·보존본 모두 없음)는 오류가 아니다. 해제는 정상 읽기·관리자 발급/회수 저장뿐.
 */
const loadErr = makeLoadError({ label: '엣지 개별 토큰', file: FILE });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
/*
 * 87회차 ⓐ(84회차 남긴 것 ② — 권장안): 공용 읽기 판정(util/jsonFileLoad.js)을 쓴다. 예전에는 `JSON.parse(readFileSync)` 하나의 catch 가
 *   **읽기 오류**(EACCES · EIO — 권한 · 소유자 · 디스크)도 손상으로 보고 온전한 토큰 파일을 `.corrupt.*` 로 옮겼다 — 권한을 고쳐도 원본은 보존본에만 남았고
 *   503 이 '보존본을 되돌리거나 다시 발급하라' 고 안내해, 발급 한 번이 그 토큰 하나만 든 파일을 썼다(다른 모든 엣지의 개별 토큰 소실).
 *   이제 읽기 오류는 원본을 두고(옮기지 않는다) · 결과를 캐시로 믿지 않으며(READ_RETRY_MS 간격으로 다시 읽어 읽히면 재시작 없이 풀린다) ·
 *   발급 · 회수 · 사용 시각 저장을 거절한다(원자적 rename 이 보존본도 없이 원본을 덮는다). 손상(parse 실패)은 예전과 같다(보존 → 503 → 발급으로 풀림).
 */
const parseTokens = (text) => {
  const parsed = JSON.parse(text);
  return { tokens: Array.isArray(parsed?.tokens) ? parsed.tokens.filter((t) => t && t.agent && t.hash) : [], claimed: claimedNamesOfFile(parsed, isSeededDemoEdge) };
};
let reader = null; let readerFile = '';
let readPending = false;   // 마지막 읽기가 읽기 오류였다 — 캐시(빈 목록)를 믿지 않는다
function readTokens() {
  if (!reader || readerFile !== FILE) { readerFile = FILE; reader = makeJsonFileReader(() => FILE, { parse: parseTokens, preserve: true, tag: 'central-token' }); }
  return reader.read();
}

function load() {
  if (cache && !loadErr.get() && !readPending) return cache;
  // 134회차(재현): `fs.existsSync` 는 stat 실패(폴더 수준 EACCES · EIO · ESTALE)도 false 다 — 못 읽은 토큰 파일이 '없음' 이 되어 빈 목록을 **표지 없이 재시작까지** 캐시했다
  //   (개별 토큰 엣지 전부 401 · 그동안의 발급 한 번이 그 토큰 하나만 든 파일로 원본을 덮는다). 정말 없을 때(ENOENT)만 이 지름길을 탄다 — 그 밖은 아래 공용 읽기가 가른다.
  const exists = !fileMissing(FILE);
  if (!exists && !readPending) {
    // 표지가 선 채 파일이 없으면(보존본으로 옮겨진 뒤) 빈 목록 그대로 — 매 요청 existsSync 1회뿐이다.
    if (!cache) { loadErr.checkCorruptOnly(FILE); cache = []; }
    if (!claimedSet) claimedSet = new Set();
    return cache;
  }
  const r = readTokens();
  if (r.kind === 'read-error') {
    // 87회차 ⓐ: 원본은 그대로 · 처음 시각 유지 · 사유는 고정 문구 + 시스템 오류 코드(파일 조각 없음 — summarizeRegistryError 가 sysCode 를 뽑는다)
    const code = (capStr(r.error?.code, 32) || 'read-error');
    if (!readPending || !loadErr.get()) { loadErr.set(`${code}: 읽기 오류 — 손상이 아니라 원본은 그대로 둡니다`); }
    readPending = true;
    cache = [];
    return cache;
  }
  if (readPending) { readPending = false; loadErr.clear(); }
  if (r.kind === 'ok') { cache = r.value.tokens; claimedSet = r.value.claimed; loadErr.clear(); return cache; }
  if (r.kind === 'missing') { if (!cache) cache = []; if (!claimedSet) claimedSet = new Set(); loadErr.checkCorruptOnly(FILE); return cache; }
  // 손상 파일을 조용히 빈 값으로 덮어쓰면 전 엣지 토큰이 유실된다 → 보존(reader 가 preserveCorrupt 로 옮겼다) 후 경고.
  // v2.744(최종 수정분 검토 RV2744F-LOAD-01): 사유는 요약(safeLoadText) — V8 JSON.parse 오류 원문은 파일 조각을 싣는다(콘솔 → /admin/logs·엣지 로그).
  console.error(`[central-token] central-agent-tokens.json 파싱 실패(${safeLoadText(r.error) || '사유 미상'}) — 손상본을 .corrupt로 보존했습니다. 개별 토큰 인증은 보존본을 되돌리거나 토큰을 다시 발급할 때까지 503 으로 답합니다.`);
  loadErr.set(r.error);
  cache = [];
  // 이 프로세스가 **이미 읽은** '인증한 이름' 은 남긴다(다음 저장이 다시 쓴다). ⚠ 손상본으로 처음 기동했으면 빈 집합이다 — 손상본의 claimed 는 읽지 못한다(재반증 6차 X3 —
  //   그 뒤 재발급 저장이 claimed: [] 를 쓰고, 그 시드 이름의 엣지가 새 토큰으로 다시 인증하기 전에 기동이 끼면 그 이름의 스캔 자료가 정리된다 · docs/rules/demo.md '타협').
  if (!claimedSet) claimedSet = new Set();
  return cache;
}

/** 87회차 ⓐ: 읽기 오류 중의 쓰기 거절 사유(발급 · 회수) — 원본이 그 자리에 있어 저장이 보존본도 없이 덮는다. 아니면 null. */
function writeRefusal() {
  load();
  if (!readPending) return null;
  return `엣지 개별 토큰 파일(central-agent-tokens.json)을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류이고 원본은 그대로 있습니다. 파일 권한 · 소유자(포탈 서비스 계정) · 디스크를 확인하세요(${Math.round(READ_RETRY_MS / 1000)}초마다 다시 읽고, 읽히면 저장이 다시 열립니다).`;
}

function save() {
  // 87회차 ⓐ: 마지막 방어선 — 읽기 오류 중에는 어느 경로(발급 · 회수 · touch)도 원본을 덮지 않는다.
  if (readPending) throw Object.assign(new Error(writeRefusal() || '엣지 개별 토큰 파일을 읽지 못한 상태라 저장하지 않았습니다.'), { code: 'registry-unreadable', readError: true });
  // v2.771(R6-F4-2): 다시 읽지 않고 메모리 목록(cache — 발급·회수·touch 가 고친 것)을 쓴다. 표지가 선 동안 load() 는 파일을 다시 읽으므로
  //   보존 rename 이 실패해 손상 파일이 남아 있으면 방금 발급한 항목이 빈 목록으로 덮였다.
  const tokens = cache || load();
  atomicWriteFileSync(FILE, JSON.stringify({ tokens, claimed: [...(claimedSet || [])].sort() }, null, 2), { mode: 0o600 });   // v3.76.0: claimed — agentClaims.js
  loadErr.clear(); // v2.771(R6-F4-2): 관리자 발급/회수 저장이 성공하면 그 목록이 진실이다(touch 는 해석된 항목이 있을 때만 — 읽지 못한 동안엔 없다)
}

/**
 * v2.771(R6-F4-2): 토큰 파일을 읽지 못했으면 **요약**(원문 없음), 아니면 null. 관리 화면·central 게이트가 '발급 없음' 과 가른다.
 * @returns {null|{at:(number|null), code:(string|null), text:string}}
 */
export function agentTokensLoadError() {
  load();
  const e = loadErr.get();
  if (!e) return null;
  const s = summarizeRegistryError(e);
  return { at: Number.isFinite(e.at) ? e.at : null, code: s?.code || null, text: s?.text || '사유 미상', ...(readPending ? { readError: true } : {}) };   // 87회차 ⓐ: 읽기 오류는 조치가 다르다(권한 · 소유자)
}

/** 개별 토큰이 하나라도 발급돼 있는가(있으면 per-agent 인증 경로가 활성). */
// v3.76.0(반증 F4): 데모 항목(`demo: true` — 평문이 없는 해시라 어떤 요청도 인증하지 못한다)은 '개별 토큰이 있다' 로 세지 않는다 —
//   세면 공유 · 개별 토큰을 발급한 적 없는 설치본의 /api/central 이 404(엣지 6시간 물러남) 대신 403 을 돌려준다.
export function hasAnyAgentToken() { return load().some((e) => e?.demo !== true); }

/** 관리 화면용 목록 — 해시/토큰은 절대 노출하지 않는다. */
export function listAgentTokens() {
  return load().map((t) => ({ agent: t.agent, createdAt: t.createdAt || null, lastUsedAt: t.lastUsedAt || null, note: t.note || '' }));
}

/**
 * 162회차(160 I1 의 뿌리 — 실행 확인): 이름 규칙 `[A-Za-z0-9._-]{1,64}` 는 ‘__proto__’ · ‘constructor’ · ‘toString’ 을 받는다. 인증된 에이전트 이름은 여러 모듈이
 *   보통 객체의 키로(소문자로 바꿔서도) 쓴다 — IP 스캔 기준선이 ‘__PROTO__’ 로 Object.prototype 에 줄을 써 넣었다(160 I1). 자리마다 막는 대신 이름에서 막는다:
 *   원문 또는 소문자로 바꾼 값이 Object.prototype 의 이름이면 새로 발급하지 않는다(이미 발급된 것의 인증 · 폐기는 그대로). 순수.
 */
export function reservedAgentName(name) {
  const s = String(name ?? '');
  return (s in Object.prototype) || (s.toLowerCase() in Object.prototype);
}

/**
 * 엣지용 토큰 발급(재발급 시 기존 것을 대체 — 회전). 평문은 이 반환값에서만 얻을 수 있다.
 * @returns {{ ok:boolean, agent?:string, token?:string, reason?:string }}
 */
export function issueAgentToken(agent, { note = '' } = {}) {
  const name = String(agent || '').trim();
  if (!name) return { ok: false, reason: '에이전트 이름이 필요합니다.' };
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) return { ok: false, reason: '에이전트 이름 형식이 올바르지 않습니다(영숫자·._- 64자 이내).' };
  if (reservedAgentName(name)) return { ok: false, reason: '이 이름은 에이전트 이름으로 쓸 수 없습니다(__proto__ · constructor 처럼 예약된 이름).' };
  const refused = writeRefusal(); if (refused) return { ok: false, code: 'registry-unreadable', status: 409, readError: true, reason: refused };   // 87회차 ⓐ
  const token = crypto.randomBytes(32).toString('base64url'); // 256bit — 공유 토큰보다 강하게
  const list = load();
  const i = list.findIndex((t) => norm(t.agent) === norm(name));
  const entry = { agent: name, hash: sha256(token).toString('hex'), createdAt: Date.now(), lastUsedAt: null, note: capStr(note || '', 200) }; // v2.607(TIM2607-01)
  const prev = i >= 0 ? list[i] : null;
  if (i >= 0) list[i] = entry; else list.push(entry);
  try {
    save();
  } catch (e) {
    // v2.782(점검 K5 G-I1): 저장이 실패하면 메모리도 되돌린다 — load() 는 캐시 배열 자체를 돌려주므로 위 교체·push 가 곧 캐시다.
    //   되돌리지 않으면 디스크에 없는 해시가 재시작 전까지 인증을 통과하고('유령 토큰'), 토큰 적용 사전 점검은 '이미 발급됨' 으로 재실행을 막았다.
    //   회전(i>=0)은 옛 항목을 그대로 돌려놓는다(디스크와 같은 상태 — 옛 토큰을 쓰는 엣지가 끊기지 않는다).
    const k = list.indexOf(entry);
    if (k >= 0) { if (prev) list[k] = prev; else list.splice(k, 1); }
    throw e;
  }
  return { ok: true, agent: name, token };
}

export function revokeAgentToken(agent) {
  const refused = writeRefusal(); if (refused) return { ok: false, code: 'registry-unreadable', status: 409, readError: true, reason: refused };   // 87회차 ⓐ: '발급된 토큰이 없습니다' 로 답하지 않게
  const list = load();
  const next = list.filter((t) => norm(t.agent) !== norm(agent));
  if (next.length === list.length) return { ok: false, reason: `발급된 토큰이 없습니다: ${agent}` };
  // 회수된 이름(저장된 글자 그대로). 기록기의 표지 내리기는 대소문자를 가리지 않는다 — 대소문자를 달리해 재발급하면 저장된 글자가 바뀌어, 옛 글자 칸이 따로 남는다(반증 5차 뒤 재현).
  const agents = list.filter((t) => norm(t.agent) === norm(agent)).map((t) => String(t.agent || '')).filter(Boolean);
  cache = next;
  try {
    save();
  } catch (e) {
    // v3.130.1(반증 4차 H3 — 재현): 저장이 실패하면 메모리도 되돌린다(위 발급의 v2.782 K5 와 같은 규칙 — 메모리 = 디스크). 되돌리지 않으면
    //   ① 재시작 전까지만 회수된 것처럼 보이다가 디스크에 남은 토큰이 재시작 때 되살아나고 ② 다시 회수하려 해도 '발급된 토큰이 없습니다' 라 재시도할 수 없으며
    //   ③ 아래 표지 내리기를 건너뛰어 '토큰이 없는 이름에 검증 표지' 가 남았다. 토큰이 그대로이므로 표지도 그대로 둔다.
    cache = list;
    throw e;
  }
  // v3.130.1(반증 3차 F2): 그 이름의 '검증된 근거' 표지는 **여기서** 내린다 — 회수 경로가 둘(관리자 라우트 · 자동 적용 작업의 발급 취소 `tokenApplyJob`)인데
  //   라우트에서만 내려, 작업이 회수한 엣지는 공유 토큰으로 멀쩡히 통신해도 옛 검증 기록으로 판정돼 '낡음' 으로 굳었다(재현). 회수를 부르는 곳이 늘어도 빠지지 않게
  //   호출부가 아니라 회수 자체에 둔다. 계측은 best-effort — 회수 결과에 영향 없음.
  //   반증 5차 R4(손으로 고친 파일에서만 — 재현): 기록 칸은 이름의 앞 64자다(`capTrim`). 64자를 넘는 이름을 회수하면 앞 64자가 같은 **다른 살아 있는 토큰**의
  //   표지까지 내려갔다 — 그 칸에 살아 있는 토큰이 남아 있으면 내리지 않는다(불변은 '칸' 단위다: 표지는 지금 개별 토큰이 있는 칸에만 선다).
  const liveCells = new Set(next.map((t) => recordCellOf(t?.agent)));
  for (const name of agents) { if (liveCells.has(recordCellOf(name))) continue; try { forgetVerifiedEvidence(name); } catch { /* 계측 */ } }
  return { ok: true, agents };
}

/**
 * 이 지문(인증에 쓰인 토큰의 해시 — `resolveAgentToken().mark`)의 토큰이 **지금도 살아 있는가** — 계측의 '검증됨' 표지용(`routes/central.js centralRecordAgent`).
 *  요청은 시작할 때 인증하고 기록은 응답 끝에서 한다. 그 사이 토큰이 회수되면 회수 때 내린 표지를 그 요청 하나가 되살린다(반증 3차 — 되살아난 표지 하나로
 *  그 이름이 다시 '검증된 근거만으로 판정' 이 되어 공유 토큰 통신이 판정에서 빠진다). 표지는 **그 요청을 인증한 토큰이 살아 있을 때만** 선다.
 *  반증 4차(H4 · H5 · H7): 처음에는 '그 이름에 토큰이 있는가' 로 물었다 — ① 회전(같은 이름 재발급)에 걸친 **옛 토큰** 요청이 새 토큰의 검증 근거가 됐고
 *  ② 이름을 64자로 잘라 물어, 손으로 고친 65자 이름의 토큰은 영영 미검증이었고 ③ '못 읽으면 true' 라는 주석은 사실이 아니었다(읽기 오류에 던지지 않는다).
 *  이름이 아니라 **토큰 자체**로 묻는다. 목록을 못 읽는 동안에는 false 다(빈 목록 — 그때는 개별 토큰 인증 자체가 서지 않는다).
 * @param {string} mark 해시 hex — 평문 토큰이 아니다
 * @param {string} agent 그 토큰으로 인증된 이름(인증 객체의 agent — 저장된 글자)
 */
export function agentTokenLive(mark, agent) {
  if (typeof mark !== 'string' || !mark) return false;
  // 반증 5차 R4(손으로 고친 파일에서만 — 재현): 지문만 보면, 같은 해시가 두 이름에 적힌 파일에서 한 이름을 회수해도 그 이름으로 인증된 요청이
  //   다른 이름의 항목 덕에 '살아 있음' 이 됐다(회수된 이름에 표지가 섰다). **그 이름의 그 토큰**이 살아 있어야 한다(이름 대조는 회수와 같은 접기 — norm).
  const who = norm(agent);
  return !!who && load().some((t) => t?.hash === mark && norm(t.agent) === who);
}
/** 계측 기록기 세 곳(`ingestStats` · `pullStats` · `ingestReject`)의 표지 내리기가 칸을 찾는 방식 — 앞뒤 공백을 떼고 64자 · 대소문자를 가리지 않는다. */
const recordCellOf = (name) => capTrim(String(name ?? ''), 64).toLowerCase();

// lastUsedAt 갱신은 요청마다 디스크를 쓰면 안 된다(엣지 28대 × 여러 엔드포인트 × 60초 주기 =
// 초당 수 회 쓰기). 에이전트별 60초 스로틀로 묶는다.
const TOUCH_MS = 60_000;
function touch(entry) {
  const now = Date.now();
  if (entry.lastUsedAt && now - entry.lastUsedAt < TOUCH_MS) return;
  entry.lastUsedAt = now;
  try { save(); } catch { /* 사용시각 기록 실패는 인증에 영향 없음 */ }
}

/**
 * v3.75.0 데모(DATA_SOURCE=mock — mock/demo/edgetoken.js): 빈 설치본에 데모 엣지(`mock-` 이름)의 개별 토큰 항목을 넣는다.
 * **평문은 어디에도 없다** — 여기서 만든 난수의 해시만 저장하고 난수는 버린다(아무도 그 토큰을 모른다 → 이 항목으로 인증되는 요청은 없다).
 * 파일이 정말 없고(ENOENT) · 읽기 오류 · 손상 표지가 없고 · 항목이 0개일 때만. `demo: true` 를 단다(touchDemoAgentTokens 가 그것만 올린다). 넣은 수.
 */
export function seedDemoAgentTokens(entries = [], { now = Date.now() } = {}) {
  if (!isMockMode()) return 0;
  const list = load();
  if (list.length || loadErr.get() || readPending || !fileMissing(FILE)) return 0;
  const out = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    const agent = String(e?.agent || '').trim();
    if (!/^mock-[A-Za-z0-9._-]{1,59}$/.test(agent) || out.some((x) => norm(x.agent) === norm(agent))) continue;
    const createdAt = Number.isFinite(Number(e.createdAt)) && Number(e.createdAt) > 0 ? Number(e.createdAt) : now;
    const used = Number(e.lastUsedAt);
    out.push({ agent, hash: sha256(crypto.randomBytes(32).toString('hex')).toString('hex'), createdAt, lastUsedAt: Number.isFinite(used) && used >= createdAt ? used : null, note: capStr(String(e.note || ''), 200), demo: true });
  }
  if (!out.length) return 0;
  cache = out;
  save();
  return out.length;
}
/**
 * v3.75.0 데모: 데모 항목(`demo: true`)의 마지막 사용 시각을 데모 틱이 올린다 — 데모 엣지의 합성 pull 과 같은 뜻(실제 요청 없음).
 * mock 에서만 · 항목마다 60초 스로틀 · 바뀐 것이 있을 때만 저장 · 읽기 오류 · 손상 중에는 하지 않는다. 사람이 발급한 항목(demo 표지 없음)은 건드리지 않는다.
 */
export function touchDemoAgentTokens(now = Date.now()) {
  if (!isMockMode()) return 0;
  const list = load();
  if (loadErr.get() || readPending) return 0;
  let n = 0;
  for (const e of list) {
    if (e.demo !== true || !/^mock-/i.test(String(e.agent || ''))) continue;
    if (e.lastUsedAt && now - e.lastUsedAt < TOUCH_MS) continue;
    e.lastUsedAt = now; n += 1;
  }
  if (n) { try { save(); } catch { return 0; } }
  return n;
}

/**
 * 제시된 토큰이 어느 엣지의 개별 토큰인지 해석. 상수시간 비교(해시 32바이트 고정)로,
 * 등록된 항목 전부를 순회해도 일치 위치가 타이밍으로 새지 않는다.
 *
 * 보안 잔여 11-27 L4: **기본은 사용 시각을 기록하지 않는다**(디스크 쓰기 없음). 예전에는 해석할 때마다 touch → save(동기 원자적 쓰기)를
 *   해서, 본문을 읽기 전 판정(index.js bigJsonGate)과 오류 처리기까지 각자 디스크를 썼다 — '부작용 없는 조회' 라던 두 주석이 틀렸다.
 *   기록은 `opts.record === true`(엄격히 true — truthy 로 켜지지 않는다)를 준 호출만 한다: centralRouter 인증 미들웨어 한 곳
 *   (routes/central.js — 인증 성공 직후 · 이름 바인딩 대조 전이라 lastUsedAt 의 뜻은 예전과 같다). 60초 스로틀 · 읽기 오류 중 저장 거절은 그대로다.
 *   ⚠ '순수' 가 아니다: 캐시가 없거나 무효이면 load() 가 파일을 동기로 읽고, 손상 파일이면 공용 읽기 판정이 원본을 `.corrupt.*` 로 옮긴다.
 * @param {string} token
 * @param {{ record?: boolean }} [opts]
 * @returns {string|null} agent 이름(원래 표기) 또는 null
 */
/**
 * v3.76.0 데모 정리(mock/demo/purge.js 가 live 에서 부른다 — 반증 F4): 데모 항목(`demo: true` · `mock-` 이름)을 걷어 낸다. 사람이 발급한 항목은 그대로.
 * 읽기 오류 · 손상 중에는 하지 않는다(save 가 거절한다 — 원본을 덮지 않는다). 지운 수.
 */
export function purgeDemoAgentTokens() {
  const list = load();
  if (loadErr.get() || readPending) return 0;
  const keep = list.filter((e) => !(e?.demo === true && isSeededDemoEdge(e?.agent)));   // 재반증 N2: 시드가 쓴 엣지 이름만
  const n = list.length - keep.length;
  if (!n) return 0;
  cache = keep;
  save();
  return n;
}

/**
 * v3.76.0(재반증 3차 C3 · 5차 재설계): **실제 엣지가 개별 토큰으로 인증한 적이 있는 시드 이름**(소문자 — 토큰 파일 `claimed`, central/agentClaims.js).
 *   데모 엣지와 같은 이름이어도 실제 엣지가 보고를 시작했으면 그 이름의 자료는 사람 것이 섞였다 — 데모 정리(IP 스캔 자료)와 '스캔 보고 끊김' 제외가 이 목록을 본다.
 *   central 게이트가 **이름 바인딩 검사를 통과한 요청**에서만 더하고(noteAgentClaim), 토큰을 회전 · 회수해도 남는다(4차 S2 의 lastUsedAt 판정은 회전이 비웠고
 *   바인딩 전에 찍혔다). 발급만 하고 아무도 인증하지 않은 토큰은 넣지 않는다(mock 동안 시드 이름으로 다시 발급한 경우 — 4차 S2). 읽기 오류 · 손상 중이면 null(모름).
 * @returns {Set<string>|null}
 */
export function humanClaimedAgentNames() {
  load();
  if (loadErr.get() || readPending || !claimedSet) return null;
  return new Set(claimedSet);
}
/**
 * v3.76.0: central 게이트가 개별 토큰 요청의 **이름 바인딩 검사를 통과한 뒤** 부른다 — 시드 이름이면 '인증한 이름' 에 더하고 저장한다(이름마다 한 번 · 저장 실패는 60초 뒤 다시).
 *   시드 이름이 아니면 아무것도 하지 않는다(목록은 시드 이름 다섯 개를 넘지 않는다). 읽기 오류 · 손상 중에는 하지 않는다(인증도 되지 않는다).
 * @returns {boolean} 새로 적었는가
 */
const CLAIM_RETRY_MS = 60_000;
const _claimTried = new Map();
export function noteAgentClaim(agent, now = Date.now()) {
  if (!isSeededDemoEdge(agent)) return false;
  load();
  if (loadErr.get() || readPending || !claimedSet) return false;
  const k = normAgentName(agent);
  if (claimedSet.has(k)) return false;
  if (now - (_claimTried.get(k) || 0) < CLAIM_RETRY_MS) return false;
  _claimTried.set(k, now);
  claimedSet.add(k);
  try { save(); return true; } catch { claimedSet.delete(k); return false; }
}
/**
 * 데모 정리가 지울 엣지인가 — 시드가 쓴 이름(mock/demo/edge.js isSeededDemoEdge)이고 사람이 개별 토큰으로 가져가지 않았다. 토큰 목록을 못 읽으면 null(모름 — 정리는 건너뛴다).
 * @returns {((name:string)=>boolean)|null}
 */
export function unclaimedSeededEdgePredicate() {
  const claimed = humanClaimedAgentNames();
  if (!claimed) return null;
  return (name) => isSeededDemoEdge(name) && !claimed.has(String(name ?? '').trim().toLowerCase());
}

/**
 * 토큰 → `{ agent, mark }`(없으면 null). mark 는 그 토큰의 지문(저장된 해시 hex)이다 — 기록 시점에 `agentTokenLive(mark)` 로 '아직 살아 있는가' 를 묻는 데만 쓴다.
 *  평문이 아니지만 응답 · 로그 · 인증 객체의 열거 칸에 싣지 말 것(`routes/central.js` 는 WeakMap 에 둔다).
 */
export function resolveAgentToken(token, opts) {
  const t = String(token || '');
  if (!t) return null;
  const h = sha256(t);
  let found = null;
  for (const e of load()) {
    let stored;
    try { stored = Buffer.from(String(e.hash), 'hex'); } catch { continue; }
    if (stored.length !== h.length) continue;
    // 첫 일치에서 break 하지 않는다 — 조기 종료는 '몇 번째에서 맞았는지'를 타이밍으로 노출한다.
    if (crypto.timingSafeEqual(stored, h)) found = e;
  }
  if (!found) return null;
  if (opts?.record === true) touch(found);
  return { agent: found.agent, mark: String(found.hash) };
}

export function resolveAgentByToken(token, opts) {
  const hit = resolveAgentToken(token, opts);
  return hit ? hit.agent : null;
}

/** 테스트용 — 캐시를 비워 파일을 다시 읽게 한다. */
export function _resetAgentTokenCache() { cache = null; claimedSet = null; _claimTried.clear(); loadErr.clear(); readPending = false; reader = null; }
