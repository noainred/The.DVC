/**
 * bmstor/registry.js — 베어메탈 스토리지 서버 목록 + 설정(v2.340).
 * CONFIG_DIR/bm-storage.json (0600, 원자적 쓰기, 손상 보존, v2.296 비밀 봉인) —
 * 수집 서버/배포 대상 레지스트리와 동일 계약.
 *
 * 서버: { id, name, host, port, username, password, agent(엣지 이름 — 빈 값=중앙 직접),
 *         groups(합산 그룹 배열 — 최대 3개, v2.344), mounts:[절대경로...], enabled,
 *         keyRef(SSH 키 저장소 키 id — 7b) · credRef(법인 공통 계정 id — 7b) · vcenterId(법인 — 7b 온보딩) ·
 *         collectVia('edge'|'central'|'auto' — 7b 온보딩이 기록 · 경계 판정은 agent 그대로) · viaChangedAt · note · onboardAt }
 *   ⚠ 7b: keyRef · credRef 는 **비밀 참조**다 — 접속처(host · port · 계정)가 바뀌면 요청이 다시 고르지 않는 한 승계하지 않는다(secretCarry 와 같은 판정).
 *   v3.24(서버 접속 — 설계 docs/design/server-access §4.6): os('linux'|'windows'|'' — 계층 지정의 OS 종류) · inherit({ key, at, by } — 계층 지정을 물려받아도 된다는
 *   **승인** · 설정 소유자 등급 + 본인 OTP 를 지난 `setBmServerInherit` 만 세운다). 승인은 그때의 주소 · 포트 · OS(`inheritKeyOf`)에 묶인다 — 셋 중 하나라도 바뀌면
 *   어느 쓰기 경로로 바뀌었든 승인이 저절로 효력을 잃는다(`inheritActive` — 저장 비밀을 OTP 없이 새 주소 · 다른 OS 로 보내지 않게). 엣지가 수집하는 서버(agent)는 물려받지 않는다.
 *   ★ 이 서버만의 비밀번호(겹침 — 최상위 `splits`): 공통 계정으로 붙는 서버의 비밀번호만 따로 바꾼 것(일괄 비밀번호 변경 — pwrotate/splitShared.js). 서버 항목(참조 · 계정 · 비밀번호 칸)은 그대로 두고
 *   옆에 한 줄을 둔다: { id:'<서버 id>~split', sid, acct(공통 계정 id), username(그 비밀번호의 로그인 이름), host, port, password, at, by('rotate'|'user'), gone?('moved' — 서버 주소가 바뀌어 값을 버림) }.
 *   참조를 떼던 판은 계정의 기능 제한 · 사용 중지 · 접속 방식 · 법인 규칙을 함께 잃었고, 다시 등록하는 길마다 옛 공통 비밀번호가 나갔다(재현 20건). 해석은 onboard/refs.js resolveOsAuth 하나.
 *   줄의 저장 · 암호문 지키기 · 키볼트는 서버 항목과 **같은 코드**를 지난다(`rowsOf` — 두 목록을 이은 것). 줄(객체)은 고치지 않고 새 것으로 바꾼다 — 되돌리기는 옛 배열을 다시 거는 것이다.
 *   줄의 정리(서버가 없어짐 · 주소가 바뀜)는 `persist` 한 곳이고, 저장이 끝난 뒤에만 메모리에 둔다. 3.129 이하의 판은 이 칸을 모른다(다음 저장에서 지운다).
 *   키볼트 단계 2(설계 docs/design/key-vault §11): kind(사용자 구분의 키 — 없으면 기본 구분) · ownFeatures(전용 계정을 쓰는 기능 목록 — 없으면 전부. 나머지 기능은 물려받은 계정이고, 그 계정의 이름에
 *   이 서버만의 비밀번호가 있으면 그것) · inherit.dc(승인할 때의 법인 — 구분 전체 계정은 이것이 지금과 같을 때만 쓴다). 모두 일반 저장 본문은 무시하고 전용 함수(`setBmServersKind` · `setBmServerOwn` · 승인)만 바꾼다.
 * 설정: { intervalMinutes } — 사용자가 정하는 수집 주기(기본 10분, 1~1440 클램프).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { ssrfBlockReason } from '../collector/registry.js'; // v2.537: 등록 시 SSRF 정적 가드
import { atomicWriteFileSync, fileWriteProblem } from '../util/atomicWrite.js';
import { datacenterOfServer, datacentersLoadError, onCorpLinksChange } from '../datacenter/store.js';   // 승인할 때의 법인이 지금과 같은가
import { logAudit } from '../audit.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { makeLoadError, filterObjectElements } from '../util/registryCore.js'; // v2.613 PERSIST2613-04
import { openSecretsDeep, sealSecretsDeep, isSealed, openIfKeyReady } from '../security/secretVault.js';
import { createOwnVault, keyIssue, openStrict } from '../keyvault/own.js';   // 키볼트(단계 1): 서버 단독 비밀번호는 여기서만 읽는다
import { FILE as vaultFile } from '../keyvault/db.js';
import { sanitizeMounts } from './collect.js';
import { accessMoved } from '../util/secretCarry.js'; // v2.607 LEFT2607-06
import { normalizeBmGroups, groupsOf } from './agg.js';
import { datacenterInputIssue } from './corp.js'; // v2.915: 법인(선택) — 설계 bm-san-compare §4.4
import { octalHost, AMBIGUOUS_HOST_TEXT } from '../util/ipv4.js';
import { ambiguousHost } from '../pwrotate/seats.js';
import { bindOfWrite, addrKey, bodyUser } from '../bmusage/onboard/bindRule.js'; // 7b r3(R-N1): 비밀을 주소에 묶는 판정 하나(choke point)

const FILE = path.join(config.configDir, 'bm-storage.json');
const DEFAULT_INTERVAL_MIN = 10;

let cache = null;
// v2.613 PERSIST2613-04: 로드 오류 상태·원소 필터는 util/registryCore.js 하나(다른 등록부 4벌과 같은 판정). 예전에는 원소 null 하나에
//   아래 groups 변형이 던져 **파일 전체를 손상으로 보존하고 목록을 비웠다**(정상 서버까지 소실 — 스크래치 CONFIG_DIR 재현).
const loadErr = makeLoadError({ label: 'OS 계정 등록부', file: FILE });   // 결정(76~105 남긴 것 · 2026-11-20) A1: 서비스 점검 '장비 등록부 파일' 행(표시 전용)
export function registryLoadError() { load(); return loadErr.get(); }

/**
 * 손으로 고친 등록부에 같은 id 가 둘이면 뒤 서버에 새 id 를 준다(주소 · 순서로 정해 재시작해도 같다 · 다음 저장에 남는다). id 는 수집 결과 · 정지 기록 · 키볼트의 열쇠라
 *   둘이 섞였다: 한 서버의 거부 기록을 다른 서버의 조회가 ‘다른 접속처’ 로 보고 지워, 거부된 비밀번호가 주기마다 다시 나갔다(재현).
 */
function splitSameIds(servers) {
  const seen = new Set(servers.map((s) => String(s.id || ''))); const used = new Set(); let n = 0;
  for (const s of servers) {
    const id = String(s.id || '');
    if (id && !used.has(id)) { used.add(id); continue; }
    let next; let k = 0;
    do { next = crypto.createHash('sha256').update(`${id}|${addrKey(s.host, s.port, s.username)}|${k}`).digest('hex').slice(0, 10); k += 1; } while (seen.has(next) || used.has(next));
    s.id = next; used.add(next); n += 1;
  }
  if (n) console.warn(`[bmstor] 등록부에 id 가 같거나 없는 서버 ${n}대 — 뒤 서버에 새 id 를 줬습니다(수집 결과 · 정지 기록이 섞이지 않게)`);
}

// 결정(78 남긴 것 ①): parse 실패(형식 · 복호 · 마이그레이션 포함 — 예전 try 블록과 같은 범위)만 손상이다.
const parseDb = (text) => {
  const j = JSON.parse(text);
  const own = Array.isArray(j?.servers) ? j.servers : [];
  const lines = splitLinesOf(j?.splits);
  const arr = own.concat(lines);   // 이 서버만의 비밀번호도 서버와 같은 길로 연다(못 푼 값 · 보관하던 암호문 · 평문)
  const sealed = arr.map((s) => (s && typeof s === 'object' && isSealed(s.password) ? s.password : ''));
  openSecretsDeep(arr);
  const servers = filterObjectElements(own).list; // 객체 원소만 — 변형 루프가 null 에서 던지지 않게
  splitSameIds(servers);
  // 키볼트: 암호를 풀지 못한 비밀번호는 '' 가 아니라 **null**(못 읽음 ≠ 없음) — 저장할 때 원래 암호문을 그대로 다시 쓴다(예전에는 이름만 고친 저장 한 번이 암호문을 지웠다).
  lostSealed = new Map(); openedSeals = new WeakSet(); healDue = false; healAt = 0;
  const was = j?.sealedWas && typeof j.sealedWas === 'object' ? j.sealedWas : {}; let swapped = 0; let aside = 0;
  arr.forEach((s, i) => {
    const old = s && typeof s === 'object' && Object.hasOwn(was, String(s.id)) && isSealed(was[s.id]) ? was[s.id] : '';
    if (!sealed[i]) {   // 비밀번호 칸이 평문(저장 방식을 평문으로 바꿨다) — 그 값을 쓰고, 보관하던 암호문은 이어서 보관한다(읽지 않고 지나갔더니 다음 저장이 말없이 지웠다 — 재현)
      if (old && typeof s.password === 'string' && s.password) { lostSealed.set(s, { sealed: '', old, as: s.password, fixed: true }); const o = openIfKeyReady(old); if (o && o !== s.password) aside += 1; }   // 어느 쪽이 새것인지는 알 수 없다 — 바꾸지 않고 말한다(열 수 있는 키가 이미 있을 때만 견준다)
      return;
    }
    if (s.password !== '') { openedSeals.add(s); if (old) lostSealed.set(s, { sealed: '', old, as: s.password, fixed: true }); return; }
    // 보관하던 암호문을 봉인한 키가 돌아왔다 — 그 값으로 접속하고, **밀려난 암호문을 바꿔 보관한다**. 버렸더니 옛 키로 한 번 시작한 것만으로 최신 비밀번호가 두 곳에서 모두 지워졌다(재현). 어느 키로 시작해도 그 키로 쓰던 값이 돌아온다.
    const back = old ? openStrict(old) : null;
    if (back?.ok && back.value) { s.password = back.value; openedSeals.add(s); lostSealed.set(s, { sealed: '', old: sealed[i], as: back.value, fixed: true }); healDue = true; swapped += 1; return; }
    s.password = null; lostSealed.set(s, { sealed: sealed[i], old, as: null });
  });
  if (swapped) console.warn(`[bmstor] 따로 보관하던 비밀번호 ${swapped}건이 지금 암호화 키로 풀려 그 값으로 접속합니다 — 다른 키로 봉인된 값은 바꿔 보관합니다(그 키로 다시 시작하면 돌아옵니다 · 그 전에 저장 방식을 평문으로 바꾸면 자동으로는 돌아오지 않습니다)`);
  if (aside) console.warn(`[bmstor] 지금 쓰는 비밀번호와 다른, 따로 보관하던 비밀번호가 ${aside}건 있습니다(지금 암호화 키로 풀립니다) — 평문으로 쓰는 동안에는 어느 쪽이 새것인지 알 수 없어 바꾸지 않습니다. 그 서버가 로그인을 거부하면 비밀번호를 다시 넣으세요`);
  // v2.340 저장분(단일 group 문자열) → groups 배열 마이그레이션(로드 시 정규화 — 다음 저장에 영속).
  for (const s of servers) { if (!Array.isArray(s.groups)) s.groups = groupsOf(s); delete s.group; }
  return { servers, splits: lines, settings: j?.settings || {}, gone: j?.vaultDrop };
};
/** 이 서버만의 비밀번호 줄의 id — 키볼트 · 보관 암호문의 열쇠. 서버 하나에 한 줄이다. */
const lineIdOf = (sid) => `${sid}~split`;
/** 파일의 splits → 줄 목록(서버 id · 계정 id 가 있는 것만 · 같은 서버의 둘째 줄은 버린다 — 손으로 고친 파일). */
function splitLinesOf(list) {
  const out = new Map();
  for (const l of filterObjectElements(Array.isArray(list) ? list : []).list) {
    const sid = String(l.sid ?? '').trim(); const acct = String(l.acct ?? '').trim();
    if (sid && acct && !out.has(sid)) out.set(sid, Object.assign(l, { id: lineIdOf(sid), sid, acct }));
  }
  return [...out.values()];
}
/** 비밀번호를 가진 것 전부(서버 항목 + 이 서버만의 비밀번호 줄) — 키볼트 · 저장이 도는 목록 하나. */
const rowsOf = (data) => (data.splits.length ? data.servers.concat(data.splits) : data.servers);
const _lineIx = new WeakMap();   // splits 배열 → Map(서버 id → 줄). 배열을 고치지 않고 바꾸므로 배열이 열쇠다
/** 이 서버의 줄(없으면 null). */
function lineOf(data, sid) {
  let ix = _lineIx.get(data.splits); if (!ix) { ix = new Map(data.splits.map((l) => [l.sid, l])); _lineIx.set(data.splits, ix); }
  return ix.get(String(sid)) || null;
}
const spot = (x) => addrKey(x.host, x.port, '');   // 주소 · 포트만(로그인 이름은 줄의 것이 따로 있다)
/** 서버를 이 접속처로 고쳐 저장하면(at 없음 = 항목째 빠진다) 그 줄의 값이 지워지는가 — 지우는 것은 `tidyLines` 다. 이미 빈 줄은 지울 것이 없고, 못 푼 값(null)은 있는 값이다. */
const lineDrops = (l, at) => !!l && (!!l.password || l.password === null) && (!at || spot(l) !== spot(at));
const WHAT = 'OS 계정 등록부(bm-storage.json)';
/*
 * 키볼트 단계 1(설계 docs/design/key-vault · 재컨펌 2026-12-22): **서버 단독 비밀번호**는 키볼트 저장소(keyvault.db)에 두고, 이 등록부는 주소 · 계정 이름만 원본이다.
 *   · 이 파일의 password 칸은 사용자가 확인할 때까지 남겨 두는 사본이다(되돌리기 · 백업) — **읽는 곳은 `listBmServersRaw` 하나**이고 그 값은 키볼트에서 채운다.
 *   · 저장은 `persist` 한 곳 — 두 저장소가 한 번에 바뀌거나 둘 다 그대로다(keyvault/own.js commit). 모든 쓰기 경로(화면 · CSV · 온보딩 · 일괄 비밀번호 변경 · 삭제)가 지난다.
 *   · 저장 방식이 평문인 포탈은 키볼트를 쓰지 않는다(예전 그대로 — D10). 값을 못 읽은 서버는 `vaultIssue`(비밀 아닌 코드)를 달고 나가 접속하지 않는다(onboard/refs.js).
 */
/**
 * 암호를 풀지 못한 서버(객체) → { sealed: 비밀번호 칸의 암호문, old: 그 전에 고쳐 쓰며 남겨 둔 암호문(있으면 — 더 앞의 것을 지킨다), as: 지금 메모리의 값(null = 못 읽음 · 글자 = 키볼트가 되살린 값), fixed: 되살린 값을 파일에도 고쳐 썼는가 }.
 *   값이 as 그대로인 동안 원래 암호문을 파일에 남긴다 — 고치기 전에는 비밀번호 칸에, 고친 뒤에는 따로(`sealedWas[id]`). 사람이 새 값을 넣거나 주소를 바꾸면 버린다.
 */
let lostSealed = new Map();
let healDue = false; let healAt = 0;   // 되살린 값을 파일에 아직 못 고쳐 썼다 — 1분에 한 번 다시
const HEAL_RETRY_MS = 60_000;
let openedSeals = new WeakSet(); // 파일의 봉인을 지금 키로 연 서버(객체) — ‘지금 키가 맞는 키인가’ 의 근거(평문이던 값은 근거가 아니다)
// 이 서버만의 비밀번호 줄은 접속처에 **공통 계정**도 묶는다 — 서버마다 저장소 대상이 하나라, 못 푸는 줄(계정 X)을 Y 로 바꿨다가 되돌리면 X 의 줄이 같은 이름 · 같은 주소라는 까닭으로 Y 의 비밀번호를 이어받았다(재현).
const KV = createOwnVault({ prefix: 'bm:', what: '베어메탈 서버 계정', addrOf: (s) => `${addrKey(s.host, s.port, s.username)}${s.sid && s.acct ? `|${s.acct}` : ''}`, opened: (s) => openedSeals.has(s) });
function load() {
  const data = loadFile();
  if (loadErr.readPending()) return data;   // 등록부를 못 읽는 동안에는 맞추지 않는다(빈 목록으로 저장소를 지우지 않게)
  const { heal } = KV.ensure(rowsOf(data));
  if (heal.length) healFrom(data, new Map(heal.map((h) => [h.id, h.value])));
  if (healDue && !inRetryWindow(Date.now(), healAt + HEAL_RETRY_MS, HEAL_RETRY_MS)) healFile(data);
  return data;
}
/** 등록부 쪽 암호는 못 풀었지만 키볼트에는 있는 값 — 메모리(접속)는 곧바로, 등록부 파일은 `healFile` 이 고쳐 쓴다. */
function healFrom(data, by) {
  for (const s of rowsOf(data)) {
    if (s.password !== null || !by.has(String(s.id))) continue;
    s.password = by.get(String(s.id)); const l = lostSealed.get(s); if (l) { l.as = s.password; l.fixed = false; }
    healDue = true;
  }
}
/**
 * 되살린 값을 등록부 파일에도 고쳐 쓴다 — 고치지 않으면 저장소를 잃는 순간(손상 · 평문 전환 · 이전 판으로 되돌림 · 백업만 옮김) 포탈이 알고 있던 비밀번호를 전부 잃는데 화면은 정상이었다(재현).
 *   **원래 암호문은 버리지 않는다**(`sealedWas`): 다른 키로 봉인된 더 새로운 비밀번호일 수 있다 — 그 키가 돌아오면 그 값이 이긴다(재현 — 예비 호스트에 운영 백업을 되돌리고 키를 나중에 옮김).
 *   지금 키를 믿을 수 없거나 저장할 수 없으면 고치지 않고 1분마다 다시 본다. 그동안의 건수는 화면이 말한다(bmVaultStatus fileSealed).
 */
function healFile(data) {
  healAt = Date.now();
  const list = rowsOf(data).filter((s) => { const l = lostSealed.get(s); return l && !l.fixed && typeof l.as === 'string' && l.as === s.password; });
  const why = KV.writeRefusal(Date.now(), { peek: true });
  if (why) { if (list.length && unfixedNoted !== why.code) { unfixedNoted = why.code; console.warn(`[bmstor] 등록부 파일의 비밀번호 ${list.length}건을 지금 암호화 키로 풀지 못해 키볼트의 값으로 접속합니다 — 파일은 아직 고치지 못했습니다(${why.code})`); } return; }
  for (const s of list) lostSealed.get(s).fixed = true;
  const ids = list.slice(0, 20).map((s) => s.name || s.host || s.id).join(', ');
  try {
    persist(); healDue = false; unfixedNoted = '';
    if (!list.length) return;
    console.log(`[bmstor] 등록부 파일에서 풀지 못한 비밀번호 ${list.length}건을 키볼트의 값으로 고쳐 썼습니다(${ids}) — 원래 암호문은 따로 남겨 둡니다`);
    try { logAudit({ user: 'system', action: '키볼트 · 등록부 고침', target: WHAT, detail: `등록부 파일에서 풀지 못한 비밀번호 ${list.length}건을 키볼트의 값으로 고쳐 씀(${ids}) · 원래 암호문은 남김` }); } catch { /* 기록 실패는 결과를 바꾸지 않는다 */ }
  } catch (e) {
    for (const s of list) { const l = lostSealed.get(s); if (l) l.fixed = false; }   // 파일에는 원래 암호문이 그대로 있다
    console.warn(`[bmstor] 키볼트의 값으로 고친 비밀번호 ${list.length}건을 등록부 파일에는 쓰지 못했습니다(${String(e?.code || 'error').slice(0, 32)}) — 접속에는 쓰고, 1분 뒤 다시 씁니다`);
  }
}
let unfixedNoted = '';
function loadFile() {
  if (cache && !loadErr.readPending()) return cache;
  // 손상은 보존본으로 옮기고(사유 포함) 오류를 세운다(loadErr.read). 결정(78 남긴 것 ①): 읽기 오류는 원본을 그대로 두고 · 캐시하지 않고 · 쓰기를 거절한다.
  const r = loadErr.read(FILE, parseDb);
  cache = r.kind === 'ok' ? { servers: r.value.servers, settings: r.value.settings, splits: r.value.splits } : null;
  if (r.kind === 'ok') KV.goneBefore(r.value.gone);
  if (!cache) { loadErr.checkCorruptOnly(FILE); cache = { servers: [], settings: {}, splits: [] }; }
  return cache;
}
/** 결정(78 남긴 것 ①): 읽기 오류 중의 쓰기 거절(409) 또는 null — 로드를 먼저 한다(첫 호출이 쓰기여도 상태가 서게). */
export function registryWriteRefusal() { load(); return loadErr.writeRefusal(WHAT); }

/**
 * 저장할 줄 — 서버가 없어진 줄은 버리고, 서버의 주소 · 포트가 바뀐 줄은 값을 버리고 새 주소로 옮긴다(gone:'moved' — 값 없는 줄로 남는다: 지우면 옛 공통 비밀번호가 그 서버로 나간다).
 *   지금 쓰이지 않는 줄(서버가 다른 계정을 고름)은 두어야 한다 — 원래 계정을 다시 골랐을 때 옛 공통 비밀번호가 나가면 그 계정을 쓰는 서버 전부가 멈춘다.
 */
function tidyLines(data) {
  if (!data.splits.length) return data.splits;
  const at = new Map(data.servers.map((s) => [String(s.id), s])); let same = true; const out = [];
  for (const l of data.splits) {
    const s = at.get(l.sid);
    if (!s) { same = false; continue; }
    if (spot(s) === spot(l)) { out.push(l); continue; }
    same = false; out.push({ ...l, host: s.host, port: Number(s.port) || 22, password: '', gone: 'moved' });
  }
  return same ? data.splits : out;
}
/** src — 이 저장이 넣은 비밀번호의 출처(직접 입력 set · 일괄 변경 rotate · 가져오기 import — 화면의 ‘출처’). 호출부가 정한다 — 요청 본문에서 받지 않는다. ages — 되돌리는 저장만: 값을 넣은 때 · 출처도 예전으로(own.js fromSave). */
function persist({ src = 'set', ages = null } = {}) {
  loadErr.assertWritable(WHAT); // 결정(78 남긴 것 ①): 마지막 방어선 — 어느 경로도 읽기 오류 중에 원본을 덮지 않는다(던진다)
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  // 못 푼 비밀번호(null · 아직 파일에 못 고친 값)는 원래 암호문 그대로 — sealSecretsDeep 은 이미 봉인된 값을 건드리지 않는다. 고쳐 쓴 값의 원래 암호문은 sealedWas 에 남긴다
  const was = {};
  const lines = tidyLines(cache); const rows = rowsOf({ servers: cache.servers, splits: lines }); const nOwn = cache.servers.length;
  const servers = rows.map((s) => {
    const l = lostSealed.get(s); const held = !!l && l.as === s.password;
    if (held && (l.fixed || l.old)) was[String(s.id)] = l.old || l.sealed;
    if (held && l.fixed) return s;
    return s.password === null || held ? { ...s, password: l?.sealed || '' } : s;
  });
  const sealed = () => {
    const gone = KV.dropList(rows);   // 지웠지만 저장소에서는 아직 못 지웠을 수 있는 서버(id 만) — 재시작해도 이어서 지운다
    const out = sealSecretsDeep({ servers: servers.slice(0, nOwn), settings: cache.settings, ...(lines.length ? { splits: servers.slice(nOwn) } : {}), ...(gone.length ? { vaultDrop: gone } : {}), ...(Object.keys(was).length ? { sealedWas: was } : {}) });
    // 키를 디스크에 못 써 메모리 임시 키로 도는 중이면, 파일에 평문으로 있던 비밀번호를 그 키로 봉인하지 않는다 — 설정 저장 한 번이 재시작 뒤 전부를 못 열게 했다(재현 · 새 비밀번호는 키볼트가 거절한다)
    if (KV.modeNow() !== 'off' && keyIssue()?.code === 'key-ephemeral') rowsOf({ servers: out.servers, splits: out.splits || [] }).forEach((o, i) => { const p = servers[i].password; if (typeof p === 'string' && p) o.password = p; });
    return out;
  };
  const write = () => atomicWriteFileSync(FILE, JSON.stringify(sealed(), null, 2), { mode: 0o600 });
  KV.commit(rows, { write, keep: keepFile, src, ages });
  cache.splits = lines;   // 저장이 끝난 뒤에만 — 실패하면 메모리의 줄도 예전 그대로다
  loadErr.clear(); // v2.612 LEFT2612-01 과 같은 규칙
}
/** 지금 파일의 바이트를 잡아 두고, 되돌리는 함수를 돌려준다(키볼트 커밋이 실패했을 때만 부른다). 없던 파일이면 지운다. */
function keepFile() {
  let prev = null;
  try { prev = fs.readFileSync(FILE); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  return () => { if (prev === null) fs.rmSync(FILE, { force: true }); else atomicWriteFileSync(FILE, prev, { mode: 0o600 }); };
}
/**
 * 쓰기에 실패하면 메모리도 되돌린다 — 디스크에 없는 값이 메모리에만 남아 다음 저장에 섞이지 않게(키볼트 단계 1: 쓰기가 거절될 수 있는 경우가 늘었다).
 *   lostSealed 는 서버 **객체**가 열쇠라, 되돌린 사본에도 같은 암호문을 이어 준다.
 */
function persistOrRevert(data, before) {
  try { persist(); } catch (e) { data.servers = before.servers; data.settings = before.settings; throw e; }
}
function snapshotOf(data) {
  const servers = data.servers.map((s) => { const c = structuredClone(s); if (lostSealed.has(s)) lostSealed.set(c, { ...lostSealed.get(s) }); if (openedSeals.has(s)) openedSeals.add(c); return c; });
  return { servers, settings: structuredClone(data.settings || {}), splits: data.splits };   // 줄은 고치지 않고 바꾼다 — 옛 배열이 곧 사본이다
}

/** 비밀번호가 있는가 — 풀지 못한 값(null)도 ‘있음’ 이다. */
const redact = ({ password, ...rest }) => ({ ...rest, hasPassword: Boolean(password) || password === null });
/** 화면용 — 이 서버만의 비밀번호는 누구의 것(계정 id · 로그인 이름) · 언제 · 쓸 수 있는가만(값 · 지문 없음). 그 계정으로 붙고 있을 때만 쓰인다(`acct` 가 지금 계정이 아니면 잠들어 있다). */
function redactIn(data, s) {
  const l = lineOf(data, s.id); if (!l) return redact(s);
  const v = lineView(l); return { ...redact(s), split: { acct: v.acct, login: v.login, at: v.at, state: v.password && !v.issue && v.addr === spot(s) ? 'ok' : 'missing' } };
}

export function listBmServers() { const data = load(); return data.servers.map((s) => redactIn(data, s)); }
/** 등록부의 비밀번호 암호를 풀지 못한 서버 id — 키볼트를 쓰지 않는 평문 포탈에 남은 옛 암호문은 `listBmServersRaw` 가 예전처럼 빈 값으로 주므로, ‘없음’ 과 ‘못 읽음’ 을 여기서 가른다(화면의 셈 전용). */
export function bmUnreadPasswordIds() { return new Set(load().servers.filter((s) => s.password === null).map((s) => String(s.id))); }
/** 등록 항목의 사본에 접속에 쓸 비밀번호를 채운다(키볼트 → 못 읽으면 표지). */
function withVaultSecret(s) {
  delete s.vaultIssue;
  const t = KV.take(s);                      // null = 키볼트를 쓰지 않음(평문 포탈) — 등록부 값
  if (!t) { if (s.password === null) { s.password = ''; s.vaultIssue = 'vault-value-lost'; } return s; }   // 평문 포탈에 남은 옛 암호문을 풀지 못함 — ‘정한 계정이 없음’ 이 아니다(사유가 화면과 달랐고 엣지에는 빈 비밀번호 잡이 갔다)
  s.password = t.value || '';
  if (t.issue) s.vaultIssue = t.issue;       // 못 읽음 — 접속하지 않는다(값도 옛 칸도 쓰지 않는다)
  return s;
}
/** 줄 → 접속 해석이 쓰는 꼴(비밀 포함 — onboard/refs.js 전용). `issue` 는 이 줄의 값을 못 읽음(서버 자신의 vaultIssue 와 섞지 않는다) · `addr` 는 이 비밀번호를 보내도 되는 주소 · 포트. */
function lineView(l) {
  const k = KV.take(l); const issue = k ? k.issue || '' : l.password === null ? 'vault-value-lost' : '';
  return { acct: l.acct, login: String(l.username || ''), password: (k ? k.value : l.password) || '', at: Number(l.at) || null, by: String(l.by || ''), addr: spot(l), ...(issue ? { issue } : {}), ...(l.gone ? { gone: String(l.gone) } : {}) };
}
const withLine = (data, s) => { delete s.split; const l = lineOf(data, s.id); if (l) s.split = lineView(l); return s; };
/**
 * 폴러 전용 원본(비밀 포함, 클론 · 이 서버만의 비밀번호는 `split`) — API 응답에 절대 그대로 내보내지 말 것. 다른 객체에 펼칠 때는 `password` 와 `split` 을 함께 뺀다.
 * @param {((s:object)=>boolean)|null} [only] 이 항목만(읽기만 — 고치지 않는다) — 한 대를 찾으려고 2,000대를 복제하지 않게
 */
export function listBmServersRaw(only = null) { const data = load(); const out = structuredClone(typeof only === 'function' ? data.servers.filter((s) => only(s)) : data.servers); for (const s of out) withLine(data, withVaultSecret(s)); return out; }
/** 한 대만(없으면 null) — 서버마다 묻는 곳이 등록부 전체를 복제하지 않게: 2,000대에서 비밀번호를 한꺼번에 고치면 정지 판정이 대수의 제곱으로 늘어 포탈이 17초 멈췄다(재현). */
export function bmServerRawOf(id) { const data = load(); const s = data.servers.find((x) => String(x?.id) === String(id)); return s ? withLine(data, withVaultSecret(structuredClone(s))) : null; }
/** 이 서버를 그 접속처({ host, port } · null = 이 등록부에서 뺀다)로 고치면 이 서버만의 비밀번호가 지워지는가 — 등록 파일의 분석이 저장과 **같은 판정**으로 말한다(값은 나가지 않는다). */
export function bmSplitDrops(id, at = null) { return lineDrops(lineOf(load(), id), at); }
/** 전용 비밀번호의 나이 재료(비밀 없음) — { changedAt(넣은 때 · 모르면 null), movedAt(키볼트로 옮긴 때) } 또는 null(저장소에 없음). */
export function bmOwnPwAge(id) { load(); return KV.ageOf(id); }
/**
 * 키볼트 상태(비밀 없음) — 설정 › 키볼트. 풀지 못한 서버는 이름 · 주소만.
 * @param {(s:object)=>'used'|'idle'|'blocked'} useOf 그 서버의 접속이 자기 비밀번호를 쓰는가(refs.ownPasswordUse — refs 가 이 파일을 import 하므로 받는다). 없으면 가르지 않는다(모두 쓰는 것으로).
 */
export function bmVaultStatus(useOf = () => 'used', lineUseOf = () => 'used') {
  const data = load();
  const st = KV.status(data.servers);
  const byId = new Map(data.servers.map((s) => [String(s.id), s])); const seen = (s) => (lineOf(data, s.id) ? withLine(data, { ...s }) : s);
  // 키 · 공통 계정이 먼저라 지금 쓰이지 않는 비밀번호 — 옮기되 따로 말한다(설계 §4 ‘가려짐’)
  const shadowed = st.mode === 'on' ? data.servers.filter((s) => (s.password || s.password === null) && useOf(seen(s)) !== 'used').length : 0;
  // 못 푼 값도 갈라 말한다 — 쓰이지 않는 비밀번호를 못 푼 서버는 키 · 공통 계정으로 그대로 접속한다(‘접속하지 않습니다’ 는 거짓이다). 그 키 · 계정도 못 풀면(blocked) ‘영향이 없다’ 도 거짓이다.
  const lost = (st.lost || []).map((id) => byId.get(id)).filter(Boolean).map((s) => ({ s, use: useOf(seen(s)) }));
  // 이 서버만의 비밀번호 — 공통 계정으로 붙는 서버의 값이라 서버 칸의 값과 따로 센다. 못 푼 것이 지금 쓰이면(잠든 줄이 아니면) 그 서버도 접속하지 않는다
  let own = 0;
  for (const l of data.splits) { const s = byId.get(l.sid); if (!s) continue; const v = lineView(l); if (v.password && !v.issue) own += 1; if (v.issue && st.mode !== 'off') lost.push({ s, use: lineUseOf(withLine(data, { ...s })) }); }
  const n = (use) => lost.filter((x) => x.use === use).length;
  return { ...st, splits: own, shadowed, lost: lost.filter((x) => x.use === 'used').map(({ s }) => ({ id: String(s.id), name: String(s.name || ''), host: String(s.host || '') })), lostUnused: n('idle'), lostBlocked: n('blocked'),
    fileSealed: rowsOf(data).filter((s) => { const l = lostSealed.get(s); return l && !l.fixed && typeof l.as === 'string' && l.as === s.password; }).length,   // 되살린 값으로 접속하지만 등록부 파일은 아직 못 고친 서버 — 저장소를 잃으면 함께 잃는다
    registryUnreadable: !!loadErr.get(), registryGone: !!loadErr.get()?.onlyPreserved, registryWritable: !loadErr.writeRefusal(WHAT) };
}
/** 키볼트가 켜져 있는가(저장 방식 ‘암호화’) — 비밀번호가 든 내보내기를 닫는 판정 하나. 저장 방식을 **못 읽었을 때도 켜진 것으로** 본다(평문이라고 확인됐을 때만 꺼짐). */
export function bmVaultOn() { load(); return KV.modeNow() !== 'off' || !KV.plainConfirmed(); }
/** 지금 서버 비밀번호를 새로 저장할 수 없는 이유({status, code, reason} · 없으면 null) — 라우트가 OTP 를 쓰기 전에 묻는다. peek = 화면(잠금을 기다리지 않는다). */
export function bmVaultWriteRefusal({ peek = false } = {}) { load(); return KV.writeRefusal(Date.now(), { peek }) || fileRefusal(peek); }
let fileSeen = null; const FILE_SEEN_MS = 20_000;
/** 저장소를 볼 때 본체 크기에 더하는 여유 — 저장은 본체가 아니라 -wal 뒤에 붙는다. 본체만큼만 써 봤더니 ‘저장할 수 있음’ 이라 답한 직후 저장이 실패했다(재현 — 본체 4KB · 한 번에 저장한 60대가 16KB 여유에서). 서버 1,000대를 한 번에 저장하는 만큼. */
const VAULT_SPARE = 1024 * 1024;
/**
 * 등록부 파일(bm-storage.json) · 키볼트 저장소의 폴더에 지금 쓸 수 없는 이유(없으면 null) — 키볼트가 멀쩡해도 등록부 파일을 못 쓰면 저장은 실패한다(재현 — 화면은 초록이었다). 파일 크기만큼 실제로 써 본다. 화면(peek)은 잠깐 기억한 결과를 쓴다.
 *   저장소는 다른 디스크에 있을 수 있고(dbDir), 디스크 가득은 되돌리는 시험 쓰기(probeWrite)로는 드러나지 않는다 — 첫 저장이 OTP 를 쓴 뒤에 실패했다(재현).
 */
function fileRefusal(peek) {
  const t = Date.now(); if (peek && fileSeen && t >= fileSeen.t && t - fileSeen.t < FILE_SEEN_MS) return fileSeen.no;
  const c = fileWriteProblem(FILE); const v = !c && KV.modeNow() !== 'off' ? fileWriteProblem(vaultFile(), { spare: VAULT_SPARE }) : null;
  const no = c ? registryFileFailure({ code: c }) : v ? { status: 503, code: 'keyvault-write-failed', reason: `키볼트 저장소(keyvault.db)가 있는 폴더에 쓸 수 없습니다(${v}) — 디스크 여유와 파일 권한을 확인하세요.` } : null;
  fileSeen = { t, no }; return no;
}
/** 등록부 파일을 쓰다 난 파일 오류(ENOSPC · EROFS · EACCES …) → 응답({status, code, reason}). 그 밖의 오류는 null. */
export function registryFileFailure(e) {
  const c = String(e?.code || ''); if (!/^(?:E[A-Z0-9]{2,20}|write-error|worker-read-only)$/.test(c)) return null;
  return { status: 503, code: 'registry-write-failed', reason: `서버 등록부 파일(bm-storage.json)을 쓸 수 없습니다(${c}) — 디스크 여유와 파일 권한을 확인하세요.` };
}
/** 키볼트에 있는데 등록부에 없는 비밀번호(고아 점검 — 비밀 없음). 등록부를 못 읽었으면 null: 무엇이 ‘없는 서버’ 인지 모른다. */
export function listBmVaultOrphans() { const d = load(); return registryLoadError() ? null : KV.orphanList(d.servers); }
/** 사람이 고른 것만 지운다(설정 소유자 등급 + 본인 OTP 라우트 뒤). 등록부를 못 읽었으면 지우지 않는다 — 지금 있는 서버의 비밀번호일 수 있다. */
export function dropBmVaultOrphans(ids, { dryRun = false } = {}) {
  const d = load(); if (registryLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 어느 서버의 것인지 모릅니다 — 지우지 않았습니다.' };
  return KV.dropOrphans(d.servers, ids, { dryRun });
}

export function getBmSettings() {
  const s = load().settings || {};
  const iv = Number(s.intervalMinutes);
  return { intervalMinutes: Number.isFinite(iv) && iv >= 1 ? Math.min(1440, Math.round(iv)) : DEFAULT_INTERVAL_MIN };
}

export function saveBmSettings(body = {}) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①)
  const iv = Number(body.intervalMinutes);
  if (!Number.isFinite(iv) || iv < 1 || iv > 1440) return { ok: false, reason: '수집 주기는 1~1440분 사이여야 합니다.' };
  const data = load();
  const before = { servers: data.servers, settings: data.settings };
  data.settings = { ...data.settings, intervalMinutes: Math.round(iv) };
  persistOrRevert(data, before);
  return { ok: true, settings: getBmSettings() };
}

/**
 * 저장과 동일 규칙의 입력 검증(단일 소스) — CSV 드라이런(v2.341)도 이 함수를 쓴다.
 * 통과 시 null, 실패 시 사유 문자열. (정규화 값은 saveBmServer 가 다시 계산 — 검증은 순수하게)
 * @param {string|null} [had] 다른 노드(엣지)에 저장할 행이면 그 노드에 이미 있는 주소('' = 없음). 주지 않으면 이 등록부다.
 */
export function bmServerInputIssue(body = {}, had = null) {
  const host = String(body.host || '').trim();
  if (!host) return 'host는 필수입니다.';
  if (host.length > 253 || /[\s'"`;|&<>$\\]/.test(host)) return 'host에 사용할 수 없는 문자가 있습니다.';
  // v2.537: SSH 대상도 루프백·링크로컬은 거부한다(storage/registry.js 와 같은 방식 — URL 파서 재사용).
  { const ssrf = ssrfBlockReason(`https://${host}`); if (ssrf) return octalHost(host) ? AMBIGUOUS_HOST_TEXT : `host 거부: ${ssrf}`; }   // '10.0.0.08' 은 URL 로 읽지 못한다 — 형식이 아니라 채운 0 이 까닭이다
  // 0 을 채운 칸 · 빠진 칸의 IP 는 접속할 때 다른 서버로 읽힌다(재현 — 공통 비밀번호가 다른 서버로 갔다). 같은 글자로 이미 있는 주소는 받는다(다른 칸의 저장을 막지 않는다)
  if (ambiguousHost(host) && (had == null ? !load().servers.some((s) => s.host === host) : had !== host)) return AMBIGUOUS_HOST_TEXT;
  const port = body.port === undefined || body.port === '' ? 22 : Number(body.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return 'SSH 포트가 올바르지 않습니다.';
  const username = String(body.username ?? 'root').trim() || 'root';
  if (/[\s'"`;|&<>$\\]/.test(username)) return '계정에 사용할 수 없는 문자가 있습니다.';
  const { mounts, errors } = sanitizeMounts(body.mounts);
  if (errors.length) return errors[0];
  if (!mounts.length) return '측정할 마운트 포인트를 1개 이상 입력하세요(예: / 또는 /data).';
  if (mounts.length > 64) return '마운트 포인트는 서버당 최대 64개입니다.';
  // 멀티 그룹(v2.344): 최대 3개 — 배열/문자열(쉼표·세미콜론 구분) 모두 허용, 구형 group 하위호환.
  const { error: gErr } = normalizeBmGroups(body.groups !== undefined ? body.groups : body.group);
  if (gErr) return gErr;
  const dcErr = datacenterInputIssue(body.datacenterId);   // v2.915: 법인 id(선택 · 64자 · 제어 문자 금지)
  if (dcErr) return dcErr;
  // 7b: 참조 칸은 id 꼴만(존재 판정은 호출부 — 키 저장소를 이 등록부가 import 하지 않는다).
  if (body.keyRef !== undefined && body.keyRef !== '' && !REF_RE.key.test(String(body.keyRef))) return 'SSH 키 참조가 올바르지 않습니다.';
  if (body.credRef !== undefined && body.credRef !== '' && !REF_RE.acc.test(String(body.credRef))) return '공통 계정 참조가 올바르지 않습니다.';
  if (body.collectVia !== undefined && body.collectVia !== '' && !COLLECT_VIA.includes(String(body.collectVia))) return '수집 경로는 edge · central · auto 중 하나입니다.';
  if (body.note !== undefined && String(body.note).length > 500) return '메모는 500자까지입니다.';
  if (body.os !== undefined && body.os !== '' && !SERVER_OS.includes(String(body.os))) return 'OS 는 linux · windows 중 하나입니다.';
  return null;
}

/** v3.24: 서버 OS 종류(계층 지정 단계). 빈 값 = 미지정. */
export const SERVER_OS = Object.freeze(['linux', 'windows']);
/**
 * 계층 지정 승인이 묶이는 값 — 주소 · 포트 · OS · **법인**(판정 하나 — 등록부 · refs · 화면). 계정은 물려받는 쪽이 정하므로 넣지 않는다.
 *   v3.24 반증 F1(재현): 법인이 빠져 있어 승인 뒤 법인 칸만 바꾸면(OTP 없는 서버 저장) **다른 법인의 공통 계정 비밀번호**가 그 서버로 갔다.
 */
export function inheritKeyOf(s = {}) {
  const kind = String(s.kind ?? '').trim();   // 키볼트: 사용자 구분이 바뀌면 물려받을 계정이 달라진다 — 구분이 없는 서버의 승인 키는 예전과 같은 글자다
  return `${String(s.host ?? '').trim().toLowerCase()}:${Number(s.port) || 22}|${SERVER_OS.includes(s.os) ? s.os : ''}|${String(s.vcenterId ?? '').trim()}${kind ? `|k:${kind}` : ''}`;
}
/** 전용 계정을 일부 기능에만 쓰는 서버인가(키볼트 ‘한 대상에 계정 둘’) — 나머지 기능은 물려받은 계정이라 전용 계정이 있어도 승인을 지우지 않는다. */
export const isSplitOwn = (s = {}) => Array.isArray(s?.ownFeatures);
/**
 * 전용 계정과 나눠 쓰기 · 승인의 뒷정리(모든 쓰기 경로의 끝에서 하나). 전용 계정이 없어졌으면 그 계정에 딸린 표지(쓰는 기능 목록)도 지운다.
 *   엣지가 수집하는 서버로 바꿔도 목록은 남긴다 — 엣지로 가는 스토리지 수집 잡에는 중앙에 저장된 비밀번호가 실리므로, 목록을 지우면 OTP 없는 저장 하나로 ‘명령 실행에만’ 둔 비밀번호가 엣지로 나갔다(재현).
 */
function settleOwn(s) {
  if (!hasOwnCred(s)) { delete s.ownFeatures; return; }
  // v3.24 반증 F5(재현): 자기 자격이 생기면 계층 승인을 지운다 — 남겨 두면 위 단계 지정이 바뀌는 동안(이 서버는 ‘따로 정함’ 이라 확인 대상에서 빠진다)
  //   묻혀 있다가 OTP 없는 ‘떼기’ 한 번으로 새 지정의 비밀번호를 물려받았다. 다시 물려받으려면 소유자 + OTP 승인.
  if (!isSplitOwn(s)) delete s.inherit;
}
/** 이 서버가 지금 계층 지정을 물려받아도 되는가 — 승인이 있고, 승인 때의 주소 · 포트 · OS · 법인과 같고, 엣지 위임 서버가 아니다. */
export function inheritActive(s = {}) {
  const ih = s && typeof s.inherit === 'object' && s.inherit ? s.inherit : null;
  return !!ih && typeof ih.key === 'string' && ih.key === inheritKeyOf(s) && !String(s.agent || '').trim();
}
/**
 * 141회차(재현 — 137 남긴 것 P4): 승인은 **효력을 잃는 쓰기에서 죽는다**(승인 키를 비워 표지만 남긴다 — 화면 ‘승인 대기(주소 · OS 바뀜)’ 는 그대로).
 *   예전에는 OS · 법인 · 주소 · 포트 · 엣지 지정을 바꿨다가 되돌리는 쓰기(bm-storage 서버 저장 — 관리자 · 묶음이 아니라 OTP 없음)가 잠든 승인을 되살렸다:
 *   잠든 동안 바뀐 지정(물려받는 서버가 없어 확인 없이 저장된 계정)의 비밀번호가 소유자 OTP · 먼저 확인 없이 그 서버로 갔다(화면 · 문서는 ‘다시 승인하세요’).
 *   쓰기 **전에도 뒤에도** 효력이 있을 때만 그대로 둔다. 다시 물려받으려면 소유자 + OTP 승인(setBmServerInherit — 새 키).
 */
function settleInherit(s, wasActive) {
  if (s && s.inherit && typeof s.inherit === 'object' && s.inherit.key !== '' && !(wasActive && inheritActive(s))) s.inherit = { ...s.inherit, key: '' };
}
/**
 * 승인할 때의 법인(`inherit.dc`)이 지금과 달라졌으면 그 표지를 지운다 — 남겨 두면 법인을 되돌렸을 때 승인이 저절로 살아나, 그 사이 (걸리는 서버가 없어 확인 없이) 바뀐 구분 전체 계정이 그대로 나갔다(재현).
 *   묶음(vCenter)에 걸린 계정은 법인과 무관하므로 계속 쓴다. 사용자 구분의 서버는 고르는 순서째 승인한 것이라 승인을 통째로 거둔다(안 그러면 구분 계정 대신 묶음 계정이 나간다). 목록을 못 읽는 동안은 모르므로 그대로 둔다.
 * @returns {boolean} 바꿨는가
 */
function settleCorp(s) {
  const dc = s?.inherit?.dc; if (!dc || datacentersLoadError() || datacenterOfServer(s) === dc) return false;
  const { dc: _was, ...rest } = s.inherit; s.inherit = String(s.kind || '').trim() ? { ...rest, key: '' } : rest;
  return true;
}
/** vCenter · 법인의 연결이 바뀐 저장 뒤 — 어긋난 승인을 한 번에 정리한다(한 번 쓰기). 쓰지 못하면 메모리를 되돌린다: 지금은 법인이 달라 어차피 쓰이지 않는다. */
function settleCorps() {
  const data = load(); if (loadErr.get()) return;
  const had = data.servers.filter((s) => s.inherit?.dc).map((s) => [s, s.inherit]);
  if (!had.filter(([s]) => settleCorp(s)).length) return;
  try { persist(); } catch (e) { for (const [s, was] of had) s.inherit = was; console.warn(`[bmstor] 법인이 바뀐 서버의 승인을 정리하지 못했습니다(${String(e?.code || 'error').slice(0, 40)}) — 그 서버들은 지금 물려받지 않습니다`); }
}
onCorpLinksChange(settleCorps);
/**
 * 서버가 자기 자격(키 · 공통 계정 · 비밀번호)을 갖고 있는가 — 있으면 ‘따로 정함’ 이고 계층 지정을 보지 않는다.
 *   키볼트: 비밀번호를 **못 읽은** 서버(`vaultIssue` 표지 · 등록부 메모리의 null)도 자기 자격이 있는 서버다 — ‘없음’ 으로 보면 위 단계의 다른 계정이 그 서버로 간다(거부되면 넘어가지 않는다는 D8 과 같은 이유).
 */
export function hasOwnCred(s = {}) {
  return !!(String(s.keyRef || '').trim() || String(s.credRef || '').trim() || (typeof s.password === 'string' && s.password !== '') || s.password === null || s.vaultIssue);
}

/** 7b: 참조 id 꼴(키 저장소 `k_` · 공통 계정 `a_` + 12 hex). */
export const REF_RE = Object.freeze({ key: /^k_[0-9a-f]{12}$/, acc: /^a_[0-9a-f]{12}$/ });
export const COLLECT_VIA = Object.freeze(['edge', 'central', 'auto']);

/**
 * 추가/수정 — id 있으면 수정(빈 비밀번호는 기존 유지), 없으면 신규. 검증은 저장과 단일 소스.
 * @param {object} body
 * @param {{src?:string, toSplit?:boolean}} [o] src — 누가 고친 비밀인가(키볼트의 ‘변경’ 표시 — 일괄 비밀번호 변경은 'rotate').
 *   toSplit — 넣은 비밀번호가 **이 서버만의 비밀번호**(공통 계정으로 붙는 서버의 splits 줄)다. 서버 편집 창이 그렇게 밝힌 저장에만 라우트가 세운다(본문에 적힌 것은 읽지 않는다).
 *   없으면 서버 칸에만 쓴다: 예전에는 CSV 를 다시 올리기만 해도 파일의 옛 비밀번호가 방금 바꾼 비밀번호를 덮었고, 그 로그인이 거부되면 공통 계정 전체가 멈췄다(재현).
 */
export function saveBmServer(body = {}, { src = 'set', toSplit = false } = {}) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①): 읽지 못한 빈 목록에 넣지 않는다
  const data = load();
  // 쓰지 못하면 이 한 대만 되돌린다(전체 사본을 뜨지 않는다 — CSV 가 행마다 부른다). 제자리 복원 — 원래 암호문(lostSealed · 객체 열쇠)도 함께 되돌린다.
  const target = body.id ? data.servers.find((s) => s.id === body.id) : null;
  const had = target ? structuredClone(target) : null; const hadSeal = target ? lostSealed.get(target) : null; const hadSplits = data.splits;
  const r = applyServerInput(data, body, { now: Date.now(), toSplit: toSplit === true });
  if (!r.ok) return r;
  try { persist({ src }); } catch (e) {
    data.splits = hadSplits;
    if (target) { for (const k of Object.keys(target)) delete target[k]; Object.assign(target, had); if (hadSeal) lostSealed.set(target, hadSeal); } else data.servers.pop();
    throw e;
  }
  return r;
}

/** 등록 상한(대). 7b 온보딩 일괄 적용도 같은 상한. */
export const MAX_BM_SERVERS = 1000;
const ROOM_REASON = '서버는 최대 1,000대까지 등록할 수 있습니다.';
/** 새 서버를 더 넣을 자리가 없는가(사유 · 있으면 null) — 라우트가 1회용 OTP 를 쓰기 전에 묻는다(저장이 다시 같은 판정을 한다). */
export function bmServerRoomIssue(body = {}) { const { servers } = load(); return servers.length >= MAX_BM_SERVERS && !(body.id && servers.some((s) => s.id === body.id)) ? ROOM_REASON : null; }

/**
 * 한 행을 메모리의 data 에 반영한다(쓰지 않는다 — saveBmServer · applyBmServerBatch 가 한 번 persist). 검증은 bmServerInputIssue 하나.
 * @returns {{ok:true, server:object, created:boolean, droppedSecrets?:string[], splitSaved?:true, splitKept?:true} | {ok:false, reason:string}}  splitSaved — 이 서버만의 비밀번호를 바꿨다 · splitKept — 넣은 비밀번호를 서버 칸에만 두었다(이 서버는 이 서버만의 비밀번호로 접속한다)
 */
function applyServerInput(data, body = {}, { now = Date.now(), toSplit = false } = {}) {
  const issue = bmServerInputIssue(body);
  if (issue) return { ok: false, reason: issue };
  const host = String(body.host || '').trim();
  const port = body.port === undefined || body.port === '' ? 22 : Number(body.port);
  const existing = body.id ? data.servers.find((s) => s.id === body.id) : null;
  const username = bodyUser(body, existing);
  const { mounts } = sanitizeMounts(body.mounts);

  if (!existing && data.servers.length >= MAX_BM_SERVERS) return { ok: false, reason: ROOM_REASON };
  const inheritWasActive = !!existing && inheritActive(existing);   // 141회차: 쓰기 전 승인 효력(되돌리는 쓰기가 잠든 승인을 되살리지 않게)
  // 7b r3(재검증 R-N1) — **choke point**: 키 · 공통 계정 참조를 주소에 묶는(새 항목 · 주소 이동 · 다른 참조 · 같은 주소의 인증 방식 변경) 쓰기는
  //   게이트(설정 소유자 등급 + 본인 OTP)를 통과한 호출이 세운 `bindApproved === true` 가 있을 때만 묶는다. 없으면 주소가 바뀐 쓰기는 참조를 버리고,
  //   같은 주소면 기존 참조 · 인증 방식을 그대로 둔다(bindRefused). 판정은 bindRule.bindOfWrite 하나(분석 · bm-storage 라우트와 같은 함수).
  const bind = bindOfWrite(existing, body);
  const bindRefused = bind.binds && body.bindApproved !== true;
  const detach = (f) => body[f] !== undefined && !String(body[f] || '').trim();   // 떼기는 묶음이 아니다 — 거절돼도 뗀다
  const kept = (f) => (bind.moved || detach(f) ? '' : String(existing?.[f] || ''));
  const refOut = bindRefused ? { credRef: kept('credRef'), keyRef: kept('keyRef') } : { credRef: bind.cred, keyRef: bind.key };
  const server = existing || { id: crypto.randomBytes(5).toString('hex') };
  const refsBefore = { key: String(existing?.keyRef || ''), cred: String(existing?.credRef || '') };
  const droppedSecrets = [];
  // v2.479(감사 S-2): host 변경 시 비밀번호 이월 금지. v2.607(감사 LEFT2607-06): host 만 보던 것을 공용 판정
  //   (host·port·username)으로 — 계정·포트를 바꿔도 옛 비밀번호가 새 계정으로 시도됐다. agent 변경은 승계한다(위임 수집에 필요).
  const hostChanged = !!existing && accessMoved(
    { host: existing.host, port: Number(existing.port) || 22, username: existing.username || 'root' },
    { host, port, username }, ['host', 'port', 'username']);
  server.host = host;
  server.port = port;
  server.username = username;
  server.name = String(body.name || '').trim() || host;
  server.agent = String(body.agent || '').trim();
  // 위임 전달 방식(v2.341): poll(에이전트 폴링 — NAT 뒤 엣지 표준, iDRAC/IP스캔과 동일) | push(중앙→엣지 직접).
  server.dispatch = body.dispatch === 'push' ? 'push' : 'poll';
  // 멀티 그룹(v2.344): groups 배열이 진실의 원천(최대 3개 — bmServerInputIssue 가 선검증).
  // 구형 클라이언트가 group(단일 문자열)만 보내도 수용. 미전달이면 기존 그룹 유지(무관 편집이
  // 그룹을 지우지 않게). 저장은 groups 만 쓰고 legacy group 필드는 제거(v2.340 저장분 마이그레이션).
  if (body.groups !== undefined || body.group !== undefined) {
    server.groups = normalizeBmGroups(body.groups !== undefined ? body.groups : body.group).groups;
  } else if (!Array.isArray(server.groups)) {
    server.groups = groupsOf(server);
  }
  delete server.group;
  // v2.915(설계 §4.4): 법인(DataCenter id · 선택). 미전달이면 기존 유지(무관 편집이 지우지 않게) · 빈 문자열이면 지운다(폼의 '선택 안 함').
  if (body.datacenterId !== undefined) server.datacenterId = String(body.datacenterId || '').trim().slice(0, 64);
  else if (typeof server.datacenterId !== 'string') server.datacenterId = '';
  server.mounts = mounts;
  server.enabled = body.enabled !== false;
  // 빈/마스킹 비밀번호는 기존 유지(편집 시 재입력 강요 안 함) — 신규인데 비었으면 빈 값 저장.
  //   146회차(141 결정 D2): 비밀번호도 키도 없는 서버는 접속하지 않는다(‘무비번 SSH’ 시도 없음 — refs.withResolvedAuth no-cred · 수집 함수 · 엣지 위임 잡에서 뺌).
  const typed = body.password !== undefined && body.password !== null && body.password !== '' && body.password !== '********';
  // 공통 계정으로 붙는 서버에 이 서버만의 비밀번호가 있을 때 — 그것을 바꾸겠다고 밝힌 저장(toSplit)만 **그 줄의 값**이 된다. 주소를 함께 바꾸면 새 주소의 값이다. 밝히지 않은 비밀번호(CSV · 옛 화면)는 서버 칸에만 두고 그 사실을 돌려준다.
  const line = existing ? lineOf(data, existing.id) : null; const lineUsed = typed && !!line && refOut.credRef === line.acct; const toLine = toSplit && lineUsed;
  if (!toLine && lineDrops(line, { host, port })) droppedSecrets.push('split');   // 쓸 때 tidyLines 가 값을 비운다 — 말없이 지우면 그 서버의 비밀번호를 가진 유일한 자리가 사라진 것을 모른다
  if (toLine) setLine(data, { sid: line.sid, acct: line.acct, username: line.username, host, port, password: String(body.password), at: now, by: 'user' });
  if (typed && !toLine) { server.password = String(body.password); lostSealed.delete(server); }   // 사람이 다시 넣었다 — 키볼트가 되살린 값과 같더라도 옛 암호문을 지키지 않는다
  else if (!existing || hostChanged) {                    // 신규 또는 접속처 변경 → 빈 값(재입력 필요)
    if (existing && (server.password || server.password === null)) droppedSecrets.push('password');
    server.password = '';
  }
  // 7b: 키 · 공통 계정 참조 — 요청이 칸을 주면 그 값(빈 값 = 해제), 안 주면 기존 유지. ⚠ 접속처가 바뀌면 요청이 다시 고르지 않는 한 버린다.
  //   r3: 값은 위 choke point 판정(refOut)이 정한다 — 요청이 떼지 않았는데 사라지는 참조는 droppedSecrets 로 알린다.
  for (const f of ['keyRef', 'credRef']) {
    const v = refOut[f];
    if (v) server[f] = v;
    else if (server[f]) { if (!detach(f)) droppedSecrets.push(f); delete server[f]; }
  }
  if (body.vcenterId !== undefined) { const v = String(body.vcenterId || '').trim().slice(0, 128); if (v) server.vcenterId = v; else delete server.vcenterId; }
  if (body.collectVia !== undefined) {
    const v = COLLECT_VIA.includes(String(body.collectVia)) ? String(body.collectVia) : '';
    if (v && v !== server.collectVia) { if (server.collectVia || existing) server.viaChangedAt = now; server.collectVia = v; }
    else if (!v) delete server.collectVia;
  }
  if (body.note !== undefined) { const v = String(body.note || '').trim().slice(0, 500); if (v) server.note = v; else delete server.note; }
  // 7b: 인증 방식 고정 — 'password' 면 공통 계정에 기본 키가 있어도 비밀번호로(onboard/refs.js resolveOsAuth). 빈 값 = 키 우선(기본).
  if (body.osAuth !== undefined && !(bindRefused && !bind.moved)) { if (body.osAuth === 'password') server.osAuth = 'password'; else delete server.osAuth; }
  if (body.onboardAt !== undefined && Number(body.onboardAt) > 0) server.onboardAt = Number(body.onboardAt);
  // v3.24: OS 종류 — 칸을 주면 그 값(빈 값 = 미지정), 안 주면 기존 유지. 바뀌면 계층 지정 승인은 저절로 효력을 잃는다(inheritActive — 승인 칸은 요청이 세울 수 없다).
  if (body.os !== undefined) { const v = SERVER_OS.includes(String(body.os)) ? String(body.os) : ''; if (v) server.os = v; else delete server.os; }
  // v2.993(OS 주소 제안 — 설계 bm-folders §13 ②): '주소만' 표지 — 새 항목에서 요청이 true 를 줄 때만 세운다(계정 · 비밀번호 없이 주소만 기록).
  //   이 표지가 있는 동안 사용률 수집 색인(bmusage/targets.js indexOsHosts)이 이 항목을 쓰지 않는다(계정 없는 SSH 시도 · 엣지 위임 이탈 방지).
  //   계정이 생기면(비밀번호 · 키 · 공통 계정 참조) 표지를 지운다 — 그때부터 보통 항목. false 를 주면 지운다.
  if (!existing && body.addrOnly === true) server.addrOnly = true;
  else if (body.addrOnly === false) delete server.addrOnly;
  settleInherit(server, inheritWasActive);   // 141회차: 이 쓰기로 효력을 잃었거나(OS · 법인 · 주소 · 포트 · 엣지) 잠든 승인이 되돌림으로 살아나면 — 죽인다
  settleCorp(server);
  if (server.addrOnly && (server.password || server.keyRef || server.credRef || inheritActive(server))) delete server.addrOnly;
  if (String(server.keyRef || '') !== refsBefore.key || String(server.credRef || '') !== refsBefore.cred) delete server.ownFeatures;   // 다른 키 · 계정을 고르는 화면은 ‘이 서버의 계정’ 을 정한다 — 모든 기능에
  settleOwn(server);
  if (!existing) data.servers.push(server);
  return { ok: true, server: redactIn(data, server), created: !existing, ...(droppedSecrets.length ? { droppedSecrets } : {}), ...(bindRefused ? { bindRefused: true } : {}), ...(toLine ? { splitSaved: true } : lineUsed ? { splitKept: true } : {}) };
}

/**
 * 7b 온보딩 일괄 적용 — 행마다 applyServerInput 후 **한 번** 원자적으로 쓴다(1,000행이 1,000번 쓰지 않게).
 * 등록부를 못 읽었으면 쓰지 않는다(registry-unreadable — 빈 목록으로 덮어 보존본의 서버를 잃지 않게). 한 행이라도 실패하면 **아무것도 쓰지 않는다**(전부 또는 없음).
 * @param {object[]} inputs  saveBmServer 와 같은 본문(id 있으면 갱신) · @param {{now?:number, removeIds?:string[], src?:string}} [o] src — 누가 고친 비밀인가(saveBmServer 와 같다 — 일괄 비밀번호 변경은 'rotate')
 * @returns {{ok:true, results:object[]} | {ok:false, reason:string, code?:string, index?:number}}
 */
export function applyBmServerBatch(inputs = [], { now = Date.now(), removeIds = [], src = 'set' } = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', reason: 'OS 계정 등록부(bm-storage.json)를 읽지 못해 적용하지 않았습니다.' };
  const back = snapshotOf(data); const before = back.servers;
  const results = [];
  // 7b: 경로 변경(중앙 → 엣지)으로 이 노드에서 빼는 항목 — 같은 한 번 쓰기 안에서.
  const drop = new Set((Array.isArray(removeIds) ? removeIds : []).map((x) => String(x)));
  const removed = drop.size ? data.servers.filter((x) => drop.has(String(x.id))).map((x) => x.id) : [];
  if (drop.size) data.servers = data.servers.filter((x) => !drop.has(String(x.id)));
  for (let i = 0; i < inputs.length; i += 1) {
    const r = applyServerInput(data, inputs[i] || {}, { now });
    if (!r.ok) { data.servers = before; data.splits = back.splits; return { ok: false, reason: r.reason, index: i }; }
    results.push(r);
  }
  try { persist({ src }); } catch (e) { data.servers = before; data.splits = back.splits; throw e; }
  return { ok: true, results, removed };
}

/** 줄 하나를 넣거나 바꾼다(메모리 — 저장은 부르는 쪽). 배열 · 줄을 고치지 않고 새로 만든다. */
function setLine(data, line) { data.splits = data.splits.filter((l) => l.sid !== line.sid).concat([{ id: lineIdOf(line.sid), ...line }]); }
const writeFailed = (e) => (Number.isInteger(e?.status) && typeof e?.reason === 'string' && e.reason
  ? { ok: false, code: e.code || 'write-failed', status: e.status, reason: e.reason }
  : { ok: false, code: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 'SECRETS_POLICY_UNAVAILABLE' : 'write-failed', status: 503, reason: `OS 계정 등록부를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` });
/** 줄 목록을 바꿔 한 번 저장한다 — 쓰지 못하면 메모리도 예전 목록이다. @returns {null | {ok:false, code, status, reason}} */
function saveLines(data, next, src = 'set') {
  const before = data.splits; data.splits = next;
  try { persist({ src }); return null; } catch (e) { data.splits = before; return writeFailed(e); }
}
const lineUnread = (what) => (loadErr.get() ? { ok: false, code: 'registry-unreadable', status: 503, reason: `OS 계정 등록부를 읽지 못해 ${what}` } : null);
function lineIssue(s, it, cur) {
  const no = (code, status, reason) => ({ ok: false, code, status, reason });
  if (String(s.agent || '').trim()) return no('edge-delegated', 409, '엣지가 수집하는 서버입니다 — 계정은 그 엣지 포탈에서 정합니다.');
  if (addrKey(s.host, s.port, s.username) !== String(it.expectAddr)) return no('moved', 409, '서버 주소 · 포트 · 계정이 바뀌었습니다.');
  if (!/^(?:a|kv)_[0-9a-f]{12}$/.test(String(it.acct || ''))) return no('bad-ref', 400, '공통 계정 참조가 올바르지 않습니다.');
  if (!(String(s.credRef || '') === it.acct || ((!hasOwnCred(s) || isSplitOwn(s)) && inheritActive(s)) || cur?.acct === it.acct)) return no('not-shared', 409, '그 사이 이 서버의 계정이 바뀌었습니다.');
  if (!String(it.login || '').trim() || String(it.login).length > 256) return no('bad-username', 400, '로그인 이름이 올바르지 않습니다.');
  return typeof it.password === 'string' && it.password !== '' ? null : no('need-secret', 400, '비밀번호가 없습니다.');
}
/**
 * 공통 계정으로 붙는 서버에 **이 서버만의 비밀번호**를 둔다(있으면 바꾼다) — 여러 대 · 한 번 쓰기. 한 대라도 안 되면(주소 · 계정이 바뀜 · 등록부를 못 씀) 아무것도 바꾸지 않는다.
 *  · ⚠ 비밀을 주소에 묶는 쓰기 — 부르는 곳은 pwrotate(splitShared.js · credsync.js) 하나(설정 소유자 등급 + 본인 OTP 로 시작한 회차 · 소스 스윕). 값은 그 서버가 **이미 쓰던** 공통 계정의 비밀번호이거나 그 서버에서 로그인을 확인한 새 값이다.
 *  · `undo(ids, { sharedOf })` — 비밀번호가 바뀌지 **않은** 서버의 줄을 되돌린다. 이번에 만든 줄이고(그 사이 값 · 계정 · 주소가 그대로) 공통 계정의 지금 비밀번호(sharedOf(acct))가 줄의 값과 같을 때만:
 *    도는 사이 공통 계정이 지워지거나 비밀번호가 바뀌었으면 줄이 그 서버에 맞는 비밀번호를 가진 유일한 자리다 → 두고 `left` 로 알린다. 다른 계정의 잠든 줄을 바꿨던 것이면 그 줄을 도로 놓는다.
 * @param {{sid:string, acct:string, login:string, password:string, expectAddr:string}[]} items
 * @returns {{ok:true, undo:Function} | {ok:false, code:string, status:number, reason:string, id?:string}}
 */
export function putBmServerSplits(items, { by = 'rotate', now = Date.now() } = {}) {
  const data = load(); const bad = lineUnread('바꾸지 않았습니다.'); if (bad) return bad;
  const byId = new Map(data.servers.map((x) => [String(x.id), x])); const made = new Map(); const had = new Map();
  for (const it of items) {
    const sid = String(it?.sid || ''); const s = byId.get(sid);
    const no = !s ? { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' } : made.has(sid) ? { ok: false, code: 'duplicate', status: 409, reason: '같은 서버가 두 번 들어 있습니다.' } : lineIssue(s, it, lineOf(data, sid));
    if (no) return { ...no, id: sid };
    made.set(sid, { id: lineIdOf(sid), sid, acct: it.acct, username: String(it.login).trim(), host: s.host, port: Number(s.port) || 22, password: it.password, at: now, by }); had.set(sid, lineOf(data, sid));
  }
  if (made.size) { const no = saveLines(data, data.splits.filter((l) => !made.has(l.sid)).concat([...made.values()]), by === 'rotate' ? 'rotate' : 'set'); if (no) return no; }
  const undo = (ids, { sharedOf = () => null } = {}) => {
    const d = load(); const left = []; const done = new Set(); const unread = lineUnread('되돌리지 못했습니다.'); if (unread) return { ...unread, done: [], left: [...new Set(ids)] };
    for (const id of new Set(ids)) {
      const m = made.get(id); const cur = lineOf(d, id); const v = cur ? lineView(cur) : null;
      if (m && v && !v.issue && v.password === m.password && cur.acct === m.acct && cur.at === m.at && spot(cur) === spot(m) && sharedOf(m.acct) === m.password) done.add(id); else left.push(id);
    }
    if (!done.size) return { ok: true, done: [], left };
    const no = saveLines(d, d.splits.filter((l) => !done.has(l.sid)).concat([...done].map((id) => had.get(id)).filter(Boolean)));
    return no ? { ...no, done: [], left: [...new Set(ids)] } : { ok: true, done: [...done], left };
  };
  return { ok: true, undo };
}
/**
 * 이 서버만의 비밀번호를 지운다(공통 계정의 비밀번호로 되돌림) — 부르는 곳은 sshaccess/service.js `useSharedPassword` 하나(소유자 + 본인 OTP · 공통 비밀번호로 그 서버에 로그인해 본 뒤).
 *   `expect` = 확인을 시작할 때 본 줄({ acct, at }) — 그 사이 바뀌었으면(회차가 새 값을 적음) 지우지 않는다: 방금 확인한 공통 비밀번호가 더는 그 서버의 비밀번호가 아니다.
 */
export function dropBmServerSplit(id, { expect = {}, expectAddr = null } = {}) {
  const data = load(); const bad = lineUnread('바꾸지 않았습니다.'); if (bad) return bad;
  const s = data.servers.find((x) => String(x.id) === String(id || '')); const l = s && lineOf(data, s.id);
  if (!l) return { ok: false, code: 'not-found', status: 404, reason: s ? '이 서버만의 비밀번호가 없습니다 — 화면을 다시 읽으세요.' : '서버를 찾을 수 없습니다.' };
  if ((expectAddr != null && addrKey(s.host, s.port, s.username) !== String(expectAddr)) || l.acct !== expect.acct || (Number(l.at) || null) !== (expect.at ?? null)) return { ok: false, code: 'moved', status: 409, reason: '그 사이 이 서버의 주소나 비밀번호가 바뀌었습니다 — 화면을 다시 읽으세요.' };
  return saveLines(data, data.splits.filter((x) => x !== l)) || { ok: true };
}
/** 지운 공통 계정의 줄을 함께 지운다(refs.deleteAccountIfUnused — 그 계정을 쓰는 서버가 0일 때라 모두 잠든 줄이다). */
export function dropBmSplitsOfAccount(acct) {
  const data = load(); const bad = lineUnread('지우지 못했습니다.'); if (bad) return bad;
  const next = data.splits.filter((l) => l.acct !== String(acct)); const n = data.splits.length - next.length;
  return n ? saveLines(data, next) || { ok: true, n } : { ok: true, n: 0 };
}

/** 7b: 키 · 공통 계정 참조 수(사용처) — 원본에서 센다. */
export function bmServerRefCounts() {
  const byKey = new Map(); const byAcc = new Map();
  for (const s of load().servers) {
    if (s.keyRef) byKey.set(s.keyRef, (byKey.get(s.keyRef) || 0) + 1);
    if (s.credRef) byAcc.set(s.credRef, (byAcc.get(s.credRef) || 0) + 1);
  }
  return { byKey, byAcc };
}

/** 7b 키 회전: 서버의 keyRef 를 from → to 로(한 번 쓰기). 바꾼 서버 id 목록. 등록부를 못 읽었으면 쓰지 않는다. */
export function replaceBmServerKeyRefs(fromId, toId) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', reason: 'OS 계정 등록부를 읽지 못해 키 참조를 바꾸지 않았습니다.' };
  const ids = []; const hit = [];
  for (const s of data.servers) if (s.keyRef === fromId) { s.keyRef = toId; ids.push(s.id); hit.push(s); }
  if (ids.length) { try { persist(); } catch (e) { for (const s of hit) s.keyRef = fromId; throw e; } }
  return { ok: true, ids };
}

/** 전용 계정에 딸린 표지(비밀 아님 — 쓰는 기능 목록)의 사본 · 되돌리기 — 키 · 공통 계정 고르기의 previous 가 함께 싣는다. */
const ownMarks = (s) => ({ ownFeatures: isSplitOwn(s) ? [...s.ownFeatures] : null });
function putOwnMarks(s, previous = {}) { if (Array.isArray(previous.ownFeatures)) s.ownFeatures = [...previous.ownFeatures]; else delete s.ownFeatures; }
/**
 * v3.9.0 SSH 공용 접속 — **같은 주소**에서 이 서버가 쓸 키만 바꾼다(키 회전 `replaceBmServerKeyRefs` 와 같은 꼴 — 접속처 불변이라 choke point 를 지나지 않는다).
 *  · keyRef 빈 값 = 서버 키를 떼고 공통 계정의 기본 키(또는 비밀번호)를 따른다. 키를 고르면 '비밀번호 고정'(osAuth) 표지를 지운다(고른 키가 쓰이게).
 *  · `expectAddr` = 화면이 본 접속처(host · port · 계정 — bindRule.addrKey). 다르면 409 — 낡은 화면에서 고른 키를 바뀐 주소에 묶지 않는다(점검 A-8).
 *  · ⚠ 비밀을 주소에 묶는 쓰기다 — 부르는 곳은 `sshaccess/service.js` 하나(설정 소유자 등급 + 본인 OTP 라우트 뒤 · 소스 스윕 테스트가 고정).
 *  · 등록부를 못 읽었으면 쓰지 않는다. 쓰기에 실패하면 메모리도 되돌린다.
 * @returns {{ok:true, previous:{keyRef:string, osAuth:string, addrOnly:boolean, addr:string}} | {ok:false, code:string, status?:number, reason:string}}
 */
export function setBmServerKeyRef(id, keyRef, { expectAddr = null } = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 키를 바꾸지 않았습니다.' };
  const s = data.servers.find((x) => x.id === String(id || ''));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  const addr = addrKey(s.host, s.port, s.username);
  if (expectAddr != null && addr !== String(expectAddr)) return { ok: false, code: 'moved', status: 409, reason: '서버 주소 · 포트 · 계정이 바뀌었습니다 — 화면을 다시 읽으세요.' };
  const k = String(keyRef || '').trim();
  if (k && !REF_RE.key.test(k)) return { ok: false, code: 'bad-ref', reason: 'SSH 키 참조가 올바르지 않습니다.' };
  const previous = { keyRef: String(s.keyRef || ''), osAuth: s.osAuth === 'password' ? 'password' : '', addrOnly: s.addrOnly === true, addr, inherit: s.inherit ? { ...s.inherit } : null, ...ownMarks(s) };
  const had = { keyRef: s.keyRef, osAuth: s.osAuth, addrOnly: s.addrOnly, inherit: s.inherit, ownFeatures: s.ownFeatures };
  if (k) s.keyRef = k; else delete s.keyRef;
  delete s.osAuth;
  if (s.addrOnly && (s.password || s.keyRef || s.credRef)) delete s.addrOnly;
  delete s.ownFeatures; settleOwn(s);   // 이 화면은 ‘이 서버가 쓸 키’ 를 정한다 — 모든 기능에(되돌리기는 previous)
  try { persist(); } catch (e) {
    for (const f of ['keyRef', 'osAuth', 'addrOnly', 'inherit', 'ownFeatures']) { if (had[f] === undefined) delete s[f]; else s[f] = had[f]; }
    return { ok: false, code: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 'SECRETS_POLICY_UNAVAILABLE' : 'write-failed', status: 503, reason: `OS 계정 등록부를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` };
  }
  return { ok: true, previous };
}
/**
 * 되돌리기 — setBmServerKeyRef 가 돌려준 previous 그대로(키 · 비밀번호 고정 · 주소만 표지).
 * ⚠ 그 사이 접속처가 바뀌었으면(다른 관리자가 주소를 고침 — 등록부가 참조를 이미 버렸다) **되돌리지 않는다** — 옛 키를 새 주소에 다시 묶는 길이 된다(점검 A-1 · C-4).
 */
export function restoreBmServerKeyRef(id, previous = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 되돌리지 못했습니다.' };
  const s = data.servers.find((x) => x.id === String(id || ''));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버가 그 사이 지워졌습니다.' };
  if (addrKey(s.host, s.port, s.username) !== String(previous.addr || '')) return { ok: false, code: 'moved', status: 409, reason: '그 사이 서버 주소 · 포트 · 계정이 바뀌어 되돌리지 않았습니다(옛 키를 새 주소에 묶지 않음) — 서버 설정을 확인하세요.' };
  const had = { keyRef: s.keyRef, osAuth: s.osAuth, addrOnly: s.addrOnly, inherit: s.inherit, ownFeatures: s.ownFeatures };
  putOwnMarks(s, previous);
  if (previous.keyRef) s.keyRef = previous.keyRef; else delete s.keyRef;
  if (previous.osAuth === 'password') s.osAuth = 'password'; else delete s.osAuth;
  if (previous.addrOnly) s.addrOnly = true; else delete s.addrOnly;
  if (previous.inherit) s.inherit = { ...previous.inherit };   // 그 사이 OS · 법인이 바뀌었으면 승인 키가 달라 저절로 효력이 없다(inheritActive)
  try { persist(); } catch (e) {
    for (const f of ['keyRef', 'osAuth', 'addrOnly', 'inherit', 'ownFeatures']) { if (had[f] === undefined) delete s[f]; else s[f] = had[f]; }
    return { ok: false, code: 'write-failed', status: 503, reason: `되돌리지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` };
  }
  return { ok: true };
}

const INHERIT_FIELDS = Object.freeze(['inherit', 'keyRef', 'credRef', 'osAuth', 'addrOnly', 'password', 'ownFeatures']);
const OWN_FIELDS = Object.freeze([...INHERIT_FIELDS, 'username']);
/** 승인 하나를 세운다(한 대 · 여러 대가 같은 함수). dc — 승인할 때의 법인(키볼트 구분 전체 계정은 이것이 지금과 같을 때만 쓴다 — vCenter 를 다른 법인으로 옮기는 일은 OTP 없이 된다). */
function grantInherit(s, { clearOwn = false, dc = '', by = '', now = Date.now() } = {}) {
  if (clearOwn) { delete s.keyRef; delete s.credRef; delete s.osAuth; delete s.ownFeatures; s.password = ''; }
  s.inherit = { key: inheritKeyOf(s), at: now, by: String(by || '').slice(0, 64), ...(dc ? { dc: String(dc).slice(0, 64) } : {}) };
  delete s.addrOnly;
}

/**
 * v3.24 계층 지정 — 이 서버가 법인 › OS 종류의 지정을 물려받도록 **승인**(on) · 승인 거두기(off).
 *  · ⚠ 저장 비밀(공통 계정)을 주소에 묶는 쓰기다 — 부르는 곳은 `sshaccess/service.js` 하나(설정 소유자 등급 + 본인 OTP 라우트 뒤 · 소스 스윕).
 *  · `expectAddr` = 화면이 본 접속처(bindRule.addrKey) — 다르면 409(낡은 화면의 승인을 바뀐 주소에 묶지 않게 — setBmServerKeyRef 와 같은 규칙).
 *  · clearOwn: ‘물려받기로 되돌리기’ — 서버 자기 자격 참조(키 · 공통 계정 · 비밀번호 고정)를 떼고 승인한다. 서버 비밀번호도 지운다(남아 있으면 ‘따로 정함’ 으로 남는다).
 *  · 엣지가 수집하는 서버는 물려받지 않는다(그 엣지가 자기 계정 · 키로 접속한다).
 * @returns {{ok:true, previous:object} | {ok:false, code:string, status?:number, reason:string}}  previous 는 비밀을 담지 않는다(되돌리기는 메모리의 previousSecret 로)
 */
export function setBmServerInherit(id, { on = true, clearOwn = false, expectAddr = null, expectKey = null, dc = '', by = '', now = Date.now() } = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.' };
  const s = data.servers.find((x) => x.id === String(id || ''));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (String(s.agent || '').trim()) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 계정은 그 엣지 포탈에서 정합니다(비밀은 법인 밖으로 나가지 않습니다).' };
  const addr = addrKey(s.host, s.port, s.username);
  if (expectAddr != null && addr !== String(expectAddr)) return { ok: false, code: 'moved', status: 409, reason: '서버 주소 · 포트 · 계정이 바뀌었습니다 — 화면을 다시 읽으세요.' };
  // v3.24 반증 F8: 승인은 화면이 본 승인 키(주소 · 포트 · OS · 법인)와 같을 때만 — 본 뒤 OS · 법인이 바뀌면 소유자가 본 것과 다른 단계를 승인하게 된다.
  if (on && expectKey != null && inheritKeyOf(s) !== String(expectKey)) return { ok: false, code: 'moved', status: 409, reason: '서버의 OS 종류 · 법인이 바뀌었습니다 — 화면을 다시 읽으세요.' };
  const FIELDS = INHERIT_FIELDS;
  const had = Object.fromEntries(FIELDS.map((f) => [f, s[f] === undefined ? undefined : structuredClone(s[f])]));
  if (on) {
    if (!clearOwn && hasOwnCred(s) && !isSplitOwn(s)) return { ok: false, code: 'has-own', status: 409, reason: '이 서버는 따로 정한 계정이 있습니다 — ‘물려받기로 되돌리기’ 로 그 계정을 떼면서 승인하세요.' };
    grantInherit(s, { clearOwn, dc, by, now });
  } else {
    delete s.inherit;
  }
  try { persist(); } catch (e) {
    for (const f of FIELDS) { if (had[f] === undefined) delete s[f]; else s[f] = had[f]; }
    return { ok: false, code: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 'SECRETS_POLICY_UNAVAILABLE' : 'write-failed', status: 503, reason: `OS 계정 등록부를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` };
  }
  return { ok: true, previous: { addr, inherit: had.inherit ? { ...had.inherit } : null, keyRef: had.keyRef || '', credRef: had.credRef || '', osAuth: had.osAuth || '', addrOnly: had.addrOnly === true, ...ownMarks(had), hadPassword: !!had.password } };
}

/**
 * 점검 2회차 Q2(재현 — 1,000대 등록부 중 666대 승인에 이벤트 루프 최대 1.7초(평문) · 3.6초(암호화)): 승인 여러 대를 **한 번 쓰기**로.
 *  · 서버마다 setBmServerInherit 와 같은 판정(엣지 · 접속처 · 승인 키 · 자기 자격)을 하고, 통과한 것만 메모리에 세운 뒤 persist 한 번.
 *  · 쓰기에 실패하면 이번에 바꾼 서버를 모두 되돌린다(일부만 남지 않는다).
 * @param {Array<{id:string, expectAddr:string, expectKey:string, dc?:string}>} items
 * @returns {{ok:boolean, done:string[], failed:Array<{id,code,reason}>, code?, status?, reason?}}
 */
export function setBmServersInherit(items = [], { clearOwn = false, by = '', now = Date.now() } = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.', done: [], failed: [] };
  const FIELDS = INHERIT_FIELDS;
  const byId = new Map(data.servers.map((x) => [x.id, x]));
  const undo = []; const done = []; const failed = [];
  for (const it of Array.isArray(items) ? items : []) {
    const s = byId.get(String(it?.id || ''));
    const fail = (code, reason) => failed.push({ id: String(it?.id || ''), code, reason });
    if (!s) { fail('not-found', '서버를 찾을 수 없습니다.'); continue; }
    if (String(s.agent || '').trim()) { fail('edge-delegated', '엣지가 수집하는 서버입니다.'); continue; }
    if (it.expectAddr == null || addrKey(s.host, s.port, s.username) !== String(it.expectAddr)) { fail('moved', '서버 주소 · 포트 · 계정이 바뀌었습니다 — 화면을 다시 읽으세요.'); continue; }
    if (it.expectKey == null || inheritKeyOf(s) !== String(it.expectKey)) { fail('moved', '서버의 OS 종류 · 법인이 바뀌었습니다 — 화면을 다시 읽으세요.'); continue; }
    if (!clearOwn && hasOwnCred(s) && !isSplitOwn(s)) { fail('has-own', '이 서버는 따로 정한 계정이 있습니다.'); continue; }
    undo.push([s, Object.fromEntries(FIELDS.map((f) => [f, s[f] === undefined ? undefined : structuredClone(s[f])]))]);
    grantInherit(s, { clearOwn, dc: it.dc, by, now });
    done.push(s.id);
  }
  if (!done.length) return { ok: failed.length === 0, done, failed };
  try { persist(); } catch (e) {
    for (const [s, had] of undo) for (const f of FIELDS) { if (had[f] === undefined) delete s[f]; else s[f] = had[f]; }
    return { ok: false, code: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 'SECRETS_POLICY_UNAVAILABLE' : 'write-failed', status: 503, reason: `OS 계정 등록부를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).`, done: [], failed };
  }
  return { ok: failed.length === 0, done, failed };
}

/**
 * v3.24 ‘따로 정하기 — 다른 공통 계정’: **같은 주소**에서 이 서버가 쓸 공통 계정만 바꾼다(키 고르기 `setBmServerKeyRef` 와 같은 꼴).
 *   서버에 고정한 키 · 비밀번호 고정 · 계층 승인은 뗀다(고른 계정이 그대로 쓰이게). 서버 비밀번호는 건드리지 않는다(공통 계정이 비밀을 가진다 — saveAccount 가 강제).
 *  · ⚠ 비밀을 주소에 묶는 쓰기 — 부르는 곳은 sshaccess/service.js 하나(설정 소유자 등급 + OTP 라우트 뒤). 접속 확인에 실패하면 서비스가 restoreBmServerCredRef 로 되돌린다.
 */
export function setBmServerCredRef(id, credRef, { expectAddr = null } = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.' };
  const s = data.servers.find((x) => x.id === String(id || ''));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  if (String(s.agent || '').trim()) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 계정은 그 엣지 포탈에서 정합니다.' };
  const addr = addrKey(s.host, s.port, s.username);
  if (expectAddr != null && addr !== String(expectAddr)) return { ok: false, code: 'moved', status: 409, reason: '서버 주소 · 포트 · 계정이 바뀌었습니다 — 화면을 다시 읽으세요.' };
  const c = String(credRef || '').trim();
  if (!REF_RE.acc.test(c)) return { ok: false, code: 'bad-ref', reason: '공통 계정 참조가 올바르지 않습니다.' };
  const FIELDS = ['credRef', 'keyRef', 'osAuth', 'inherit', 'addrOnly', 'ownFeatures'];
  const had = Object.fromEntries(FIELDS.map((f) => [f, s[f] === undefined ? undefined : structuredClone(s[f])]));
  s.credRef = c; delete s.keyRef; delete s.osAuth; delete s.inherit; delete s.addrOnly; delete s.ownFeatures;
  try { persist(); } catch (e) {
    for (const f of FIELDS) { if (had[f] === undefined) delete s[f]; else s[f] = had[f]; }
    return { ok: false, code: 'write-failed', status: 503, reason: `OS 계정 등록부를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` };
  }
  return { ok: true, previous: { addr, credRef: had.credRef || '', keyRef: had.keyRef || '', osAuth: had.osAuth || '', inherit: had.inherit ? { ...had.inherit } : null, addrOnly: had.addrOnly === true, ...ownMarks(had) } };
}
/** 되돌리기(setBmServerCredRef · setBmServerInherit 의 previous). 그 사이 접속처가 바뀌었으면 되돌리지 않는다(restoreBmServerKeyRef 와 같은 규칙). */
export function restoreBmServerAccess(id, previous = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 되돌리지 못했습니다.' };
  const s = data.servers.find((x) => x.id === String(id || ''));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버가 그 사이 지워졌습니다.' };
  if (addrKey(s.host, s.port, s.username) !== String(previous.addr || '')) return { ok: false, code: 'moved', status: 409, reason: '그 사이 서버 주소 · 포트 · 계정이 바뀌어 되돌리지 않았습니다 — 서버 설정을 확인하세요.' };
  const FIELDS = ['credRef', 'keyRef', 'osAuth', 'inherit', 'addrOnly', 'ownFeatures'];
  const had = Object.fromEntries(FIELDS.map((f) => [f, s[f] === undefined ? undefined : structuredClone(s[f])]));
  for (const f of ['credRef', 'keyRef', 'osAuth']) { if (previous[f]) s[f] = previous[f]; else delete s[f]; }
  if (previous.inherit) s.inherit = { ...previous.inherit }; else delete s.inherit;
  if (previous.addrOnly) s.addrOnly = true; else delete s.addrOnly;
  putOwnMarks(s, previous);
  try { persist(); } catch (e) {
    for (const f of FIELDS) { if (had[f] === undefined) delete s[f]; else s[f] = had[f]; }
    return { ok: false, code: 'write-failed', status: 503, reason: `되돌리지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` };
  }
  return { ok: true };
}

/** v3.24 OS 종류 쓰기(같은 주소 — OS 만). OS 가 바뀌면 계층 승인은 저절로 효력을 잃는다(inheritActive). */
export function setBmServerOs(id, os) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.' };
  const s = data.servers.find((x) => x.id === String(id || ''));
  if (!s) return { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' };
  const v = String(os || '');
  if (v && !SERVER_OS.includes(v)) return { ok: false, code: 'bad-os', reason: 'OS 는 linux · windows 중 하나입니다.' };
  const had = s.os;
  const hadInherit = s.inherit; const wasActive = inheritActive(s);
  if (v) s.os = v; else delete s.os;
  if (had === s.os) return { ok: true, changed: false };
  settleInherit(s, wasActive);   // 141회차: OS 를 바꾸면 승인은 죽는다(되돌려도 살아나지 않는다 — 다시 승인)
  try { persist(); } catch (e) {
    if (had === undefined) delete s.os; else s.os = had;
    if (hadInherit === undefined) delete s.inherit; else s.inherit = hadInherit;
    return { ok: false, code: 'write-failed', status: 503, reason: `OS 계정 등록부를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` };
  }
  return { ok: true, changed: true };
}

/**
 * v3.24 OS 종류 여러 대(제안 일괄 적용) — 한 번 쓰기. map: id → 'linux' | 'windows' | ''(미지정으로). 모르는 id · 값은 건너뛴다.
 * 점검 2회차 Q2(재현 — 666대에 이벤트 루프 1.7~3.6초): ‘미지정으로’ 도 여기서 한 번에(예전에는 서버마다 등록부 전체를 다시 썼다).
 */
export function setBmServersOs(map = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.' };
  const had = new Map();
  for (const s of data.servers) {
    const v = Object.hasOwn(map, s.id) ? String(map[s.id] ?? '') : null;
    if (v == null || (v !== '' && !SERVER_OS.includes(v)) || (s.os || '') === v) continue;
    const wasActive = inheritActive(s);
    had.set(s.id, { os: s.os, inherit: s.inherit });
    if (v) s.os = v; else delete s.os;
    settleInherit(s, wasActive);   // 141회차: OS 를 바꾸면(미지정으로 포함) 승인은 죽는다
  }
  if (!had.size) return { ok: true, changed: 0 };
  try { persist(); } catch (e) {
    for (const s of data.servers) if (had.has(s.id)) { const h = had.get(s.id); if (h.os === undefined) delete s.os; else s.os = h.os; if (h.inherit === undefined) delete s.inherit; else s.inherit = h.inherit; }
    return { ok: false, code: 'write-failed', status: 503, reason: `OS 계정 등록부를 쓰지 못했습니다(${String(e?.code || e?.message || e).slice(0, 60)}).` };
  }
  return { ok: true, changed: had.size };
}

/**
 * 키볼트 — 사용자 구분 바꾸기(여러 대 · 한 번 쓰기). kind '' = 기본 구분으로. 구분이 있는지 · 바탕이 맞는지는 호출부(keyvault/service.js)가 본다.
 *  · 물려받을 계정이 달라지므로 승인은 죽는다(settleInherit — 되돌려도 살아나지 않는다 · 다시 승인). 전용 계정은 그대로다.
 *  · 화면이 본 값(expectKind · expectKey)과 다르면 그 서버만 건너뛴다. 엣지가 수집하는 서버는 계정을 물려받지 않아 구분을 두지 않는다.
 * @param {Array<{id:string, expectKey?:string}>} items
 */
export function setBmServersKind(items = [], kind = '') {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.', done: [], failed: [] };
  const k = String(kind || '').trim().slice(0, 40);
  const byId = new Map(data.servers.map((x) => [x.id, x]));
  const undo = []; const done = []; const failed = []; let lost = 0;
  for (const it of Array.isArray(items) ? items : []) {
    const s = byId.get(String(it?.id || ''));
    const fail = (code, reason) => failed.push({ id: String(it?.id || ''), code, reason });
    if (!s) { fail('not-found', '서버를 찾을 수 없습니다.'); continue; }
    if (k && String(s.agent || '').trim()) { fail('edge-delegated', '엣지가 수집하는 서버입니다 — 그 엣지 포탈에서 정합니다.'); continue; }   // 빼는 것(빈 값)은 된다 — 이 값은 중앙에만 있다
    if (it.expectKey != null && inheritKeyOf(s) !== String(it.expectKey)) { fail('moved', '서버의 주소 · OS · 법인 · 구분이 바뀌었습니다 — 화면을 다시 읽으세요.'); continue; }
    if (String(s.kind || '') === k) { done.push(s.id); continue; }
    const wasActive = inheritActive(s);
    undo.push([s, s.kind, s.inherit]);
    if (k) s.kind = k; else delete s.kind;
    settleInherit(s, wasActive);
    if (wasActive) lost += 1;
    done.push(s.id);
  }
  if (!undo.length) return { ok: failed.length === 0, done, failed, changed: 0, inheritLost: 0 };
  try { persist(); } catch (e) {
    for (const [s, kd, ih] of undo) { if (kd === undefined) delete s.kind; else s.kind = kd; if (ih === undefined) delete s.inherit; else s.inherit = ih; }
    return { ...writeFailed(e), done: [], failed };
  }
  return { ok: failed.length === 0, done, failed, changed: undo.length, inheritLost: lost };
}

/**
 * 키볼트 — **대상 전용 계정** 정하기 · 바꾸기 · 지우기(같은 주소 · 한 번 쓰기).
 *  · ⚠ 비밀을 주소에 묶는 쓰기 — 부르는 곳은 keyvault/service.js 하나(설정 소유자 등급 + 본인 OTP 라우트 뒤 · 소스 스윕).
 *  · own = null 이면 지운다. 아니면 { username, password | keyRef, features } — features 가 배열이면 그 기능에만 쓰고 나머지는 물려받은 계정(승인은 남는다), null 이면 모든 기능(승인은 지운다).
 *    비밀번호를 비우면 지금 것을 그대로 둔다(계정 이름이 같을 때만 — 이름이 바뀌면 다른 계정이다).
 *  · 접속 확인에 실패하면 서비스가 `undo()` 로 되돌린다 — 되돌리기는 메모리의 예전 값으로 하고(비밀을 밖으로 내주지 않는다) 그 사이 접속처가 바뀌었으면 하지 않는다.
 */
export function setBmServerOwn(id, own, { expectAddr = null } = {}) {
  const r = putBmServersOwn([{ id, own, expectAddr }]); if (!r.ok) return r;
  return { ok: true, had: r.had[0], undo: r.undo };
}
/** 한 대의 자격 칸을 메모리에서 바꾼다(쓰지 않는다). @returns {object|null} 거절이면 그 까닭 — 바꾼 것이 없다 */
function applyTargetOwn(s, own, expectAddr) {
  // 엣지가 수집하는 서버의 비밀번호는 지금처럼 중앙에 두고 수집 잡에 실린다(D7) — 키는 엣지로 보내지 않으므로 여기서 정하지 않는다
  if (String(s.agent || '').trim() && String(own?.keyRef || '').trim()) return { ok: false, code: 'edge-delegated', status: 409, reason: '엣지가 수집하는 서버입니다 — 키는 그 엣지 포탈에서 등록합니다(키는 엣지로 보내지 않습니다).' };
  if (expectAddr != null && addrKey(s.host, s.port, s.username) !== String(expectAddr)) return { ok: false, code: 'moved', status: 409, reason: '서버 주소 · 포트 · 계정이 바뀌었습니다 — 화면을 다시 읽으세요.' };
  if (!own) { delete s.keyRef; delete s.credRef; delete s.osAuth; delete s.ownFeatures; s.password = ''; settleOwn(s); return null; }
  const username = String(own.username || '').trim();
  if (!username || username.length > 256 || /[\s'"`;|&<>$]/.test(username)) return { ok: false, code: 'bad-username', status: 400, reason: '계정 이름에 쓸 수 없는 글자가 있습니다.' };
  const keyRef = String(own.keyRef || '').trim();
  if (keyRef && !REF_RE.key.test(keyRef)) return { ok: false, code: 'bad-ref', status: 400, reason: 'SSH 키 참조가 올바르지 않습니다.' };
  const given = typeof own.password === 'string' && own.password !== '';
  const same = username.toLowerCase() === String(s.username || 'root').toLowerCase() && !s.keyRef && !s.credRef;
  if (!keyRef && !given && !(same && (s.password || s.password === null))) return { ok: false, code: 'need-secret', status: 400, reason: '비밀번호나 키를 넣으세요.' };
  s.username = username; delete s.credRef; delete s.osAuth;
  if (keyRef) { s.keyRef = keyRef; s.password = ''; } else { delete s.keyRef; if (given) s.password = own.password; }
  if (Array.isArray(own.features)) s.ownFeatures = [...new Set(own.features.map((x) => String(x)))]; else delete s.ownFeatures;
  delete s.addrOnly; settleOwn(s);
  return null;
}
/**
 * 여러 대의 전용 계정을 **한 번의 쓰기로**(키볼트 가져오기 — 200대를 하나씩 쓰면 3.6초). 한 대라도 거절되거나 쓰지 못하면 아무것도 바꾸지 않는다.
 * @param {{id:string, own:object|null, expectAddr?:string|null}[]} items  own — setBmServerOwn 과 같다 · 같은 서버가 두 번 들어 있으면 거절한다
 * @returns {{ok:true, had:object[], undo:() => object}|{ok:false, code, status, reason, id?:string}} undo — 부르기 전으로(그 사이 주소 · 계정이 바뀌었으면 거절). src — 전용 비밀번호의 출처(own.js)
 */
export function putBmServersOwn(items, { src = 'set' } = {}) {
  const data = load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: 'OS 계정 등록부를 읽지 못해 바꾸지 않았습니다.' };
  const byId = new Map(data.servers.map((x) => [x.id, x])); const done = new Map();
  const take = (s) => Object.fromEntries(OWN_FIELDS.map((f) => [f, s[f] === undefined ? undefined : structuredClone(s[f])]));
  const put = (s, v, sealed) => { for (const f of OWN_FIELDS) { if (v[f] === undefined) delete s[f]; else s[f] = v[f]; } if (sealed && s.password === null) lostSealed.set(s, sealed); };
  const back = () => { for (const [s, x] of done) put(s, x.had, x.sealed); };
  for (const it of items) {
    const s = byId.get(String(it.id || ''));
    const bad = !s ? { ok: false, code: 'not-found', status: 404, reason: '서버를 찾을 수 없습니다.' } : done.has(s) ? { ok: false, code: 'duplicate', status: 409, reason: '같은 서버가 두 번 들어 있습니다.' } : null;
    if (bad) { back(); return { ...bad, id: String(it.id || '') }; }
    const x = { had: take(s), sealed: lostSealed.get(s) }; const no = applyTargetOwn(s, it.own, it.expectAddr ?? null);
    if (no) { back(); return { ...no, id: s.id }; }
    done.set(s, x);
  }
  const ages = new Map([...done.keys()].map((s) => [String(s.id), KV.ageOf(s.id)]));
  try { persist({ src }); } catch (e) { back(); return writeFailed(e); }
  const after = new Map([...done.keys()].map((s) => [s, addrKey(s.host, s.port, s.username)]));
  const undo = () => {
    const live = new Map(load().servers.map((y) => [y.id, y]));
    for (const [s, addr] of after) {
      const x = live.get(s.id);
      if (!x) return { ok: false, code: 'not-found', status: 404, reason: '서버가 그 사이 지워졌습니다.' };
      if (x !== s || addrKey(x.host, x.port, x.username) !== addr) return { ok: false, code: 'moved', status: 409, reason: '그 사이 서버 주소 · 포트 · 계정이 바뀌어 되돌리지 않았습니다 — 서버 설정을 확인하세요.' };
    }
    const cur = new Map([...done.keys()].map((s) => [s, take(s)])); back();
    try { persist({ ages }); } catch (e) { for (const [s, v] of cur) put(s, v, null); return writeFailed(e); }
    return { ok: true };
  };
  const had = (h) => ({ secret: !!(h.password || h.password === null), keyRef: h.keyRef || '', credRef: h.credRef || '', username: h.username || '', ownFeatures: Array.isArray(h.ownFeatures) ? h.ownFeatures : null });
  return { ok: true, had: [...done.values()].map((x) => had(x.had)), undo };
}

export function removeBmServer(id) {
  const refused = registryWriteRefusal(); if (refused) return refused;   // 결정(78 남긴 것 ①): '서버를 찾을 수 없습니다' 보다 먼저
  const data = load();
  const next = data.servers.filter((s) => s.id !== id);
  if (next.length === data.servers.length) return { ok: false, reason: '서버를 찾을 수 없습니다.' };
  const before = { servers: data.servers, settings: data.settings };
  data.servers = next;
  persistOrRevert(data, before);   // 전용 계정도 같은 쓰기에서 지운다(D13 — keyvault/own.js commit)
  return { ok: true };
}

/**
 * v2.708 데모(mock) 시드 전용 — 서버 목록이 **비어 있을 때만** 넣는다(id 는 호출부가 `mock-` 접두).
 * 검증은 bmServerInputIssue 단일 소스. 손상 보존 상태면 시드하지 않는다.
 * @returns {{seeded:number, skipped:number, reason?:string}}
 */
export function seedBmServersIfEmpty(list) {
  const data = load();
  if (loadErr.get()) return { seeded: 0, skipped: 0, reason: 'registry-unreadable' };
  if (data.servers.length) return { seeded: 0, skipped: 0, reason: 'not-empty' };
  const before = { servers: [], settings: data.settings };
  const skipped = pushDemoBm(data, list);
  if (data.servers.length) persistOrRevert(data, before);
  return { seeded: data.servers.length, skipped };
}

/** v3.26.0: 데모 보충 — 등록부가 데모(mock-) 서버뿐일 때 없는 id 만 덧붙인다(mock/demo/storage.js 만 부른다). */
export function topUpDemoBmServers(list) {
  const data = load();
  if (loadErr.get()) return { added: 0, reason: 'registry-unreadable' };
  if (data.servers.some((b) => !String(b.id || '').startsWith('mock-'))) return { added: 0, reason: 'real-entries' };
  const have = new Set(data.servers.map((b) => String(b.id)));
  const prev = { servers: data.servers.slice(), settings: data.settings };
  const before = data.servers.length;
  pushDemoBm(data, (Array.isArray(list) ? list : []).filter((b) => b && !have.has(String(b.id))));
  const added = data.servers.length - before;
  if (added) persistOrRevert(data, prev);
  return { added };
}

function pushDemoBm(data, list) {
  let skipped = 0;
  for (const b of Array.isArray(list) ? list : []) {
    if (!b || typeof b !== 'object' || !String(b.id || '').startsWith('mock-') || bmServerInputIssue(b)) { skipped += 1; continue; }
    data.servers.push({
      id: String(b.id), host: String(b.host).trim(), port: 22, username: String(b.username || 'root'),
      name: String(b.name || b.host), agent: '', dispatch: 'poll',
      groups: normalizeBmGroups(b.groups).groups, mounts: sanitizeMounts(b.mounts).mounts,
      datacenterId: String(b.datacenterId || '').trim().slice(0, 64),   // v2.915: 데모 법인(데모 vCenter 의 DataCenter)
      enabled: b.enabled !== false, password: String(b.password || ''),
    });
  }
  return skipped;
}
