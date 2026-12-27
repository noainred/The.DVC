/**
 * bmusage/onboard/moveHold.js — 중앙 → 엣지로 옮기는 서버의 **중앙 항목 보관**(중앙 노드 · 69회차 R69W-1 · 사용자 결정 '미리 거부 + 확인 뒤 삭제').
 *
 *  까닭(W 재현 · 7b단계부터): 온보딩 적용이 배포 목록을 쓴 바로 뒤 중앙 항목(저장 비밀번호 포함)을 지웠다. 엣지가 그 행을 거부하면(계정 칸이 비었다 · 엣지에 그 이름의
 *   공통 계정이 없다 · 자기 법인이 아니다) 서버가 **양쪽에서** 사라지고, 엣지 보고는 수 · 서명뿐이라 중앙 화면은 '반영됨' 이었다.
 *  이제 중앙 항목은 등록부에서 이 파일로 **옮겨 두고**(수집 · 목록에서는 빠진다 = 꺼 둔 상태 — 같은 서버를 두 곳이 열지 않는다):
 *   · 그 엣지가 지금 배포 판(서명)을 **거부 0건**으로 반영했다고 알리면 지운다 · 거부가 있거나 수를 못 읽었으면 그대로 둔다(화면이 말한다).
 *   · 배포 행을 빼면(이동 취소) **어느 엣지의 배포 행에도 제거 대기에도 그 이름이 없을 때** 중앙 등록부로 되살린다 — 엣지가 답하지 않으면 관리자가 화면에서 되살린다.
 *     (70회차 R70S-5: 예전에는 보관이 '기다릴 엣지' 를 따로 적어, A 이동을 취소하고 B 로 다시 올렸다 빼면 B 가 아직 여는 서버를 A 의 보고가 되살렸다. 되살리는 조건은 배포 목록의 지금 상태에서만 읽는다.)
 *   · 되살린 OS 항목의 **계층 지정 승인은 잠든다**(R70S-4 — 보관 동안 지정이 바뀌어도 확인 대상이 아니었다). 공통 계정 저장의 법인 · 종류 확인(refs.accountUseIssue)은 보관 항목도 센다.
 *  등록부 안에 '사용 안 함' 으로 남기지 않는 까닭: 등록부와 엣지 서버 목록을 합치는 화면 · 집계가 서른 곳이 넘어, 꺼 둔 항목이 엣지의 산 서버를 가리거나(같은 id) 같은 장비를
 *   두 대로 세었다(랙 실장도는 시리얼 겹침으로 잇지 않는다).
 *
 *  보관 항목도 **포탈에 저장된 등록이다**(71회차 — 같은 뿌리가 R69W-1 · R70S-4 · R71S-2~4 로 다섯 번 나왔다): 등록부의 참조 · 비밀번호를 바꾸거나 세는 자리는 보관도 본다 —
 *   `heldEntries`(읽기) · `editHeld`(고치기). 지금 보는 자리: refs.js(사용처 수 · 키 회전 · 키 폴더 충돌 · 공통 계정 저장 · iDRAC 사본 표지) · pwrotate/credsync.js(검증된 새 비밀번호 · 회차 닫기).
 *
 *  파일 `CONFIG_DIR/bm-onboard-hold.json`(0600 · 원자적 쓰기 · secretVault 봉인 — `SECRET_FILES` 등재 · 손상 보존 + 쓰기 거절):
 *   { items: [{ name, corp, agent, at, by, os: OS 등록부 항목|null, idrac: iDRAC 등록부 항목|null, tag: 보관할 때 그 iDRAC 이 답한 서비스 태그 }] }. 비밀은 응답 · 로그 · 엣지로 나가지 않는다(`holdSummary` 가 유일한 출구).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { makeLoadError } from '../../util/registryCore.js';
import { makeJsonFileReader } from '../../util/jsonFileLoad.js';
import { parseJsonObject } from '../../util/jsonObject.js';
import { openSecretsDeep, sealSecretsDeep } from '../../security/secretVault.js';
import { carryCopies, forgetCopies } from './keyStore.js';
import { deviceTagOf } from '../commonTag.js';
import { idracClaim, keepTag } from '../../idrac/deviceTag.js';

export const HOLD_FILE_NAME = 'bm-onboard-hold.json';
const FILE = path.join(config.configDir, 'bm-onboard-hold.json');   // = HOLD_FILE_NAME(문서 생성기가 글자 그대로 찾는다)
export const MAX_HOLD = 20_000;
const t = (v) => String(v ?? '').trim();
const lc = (v) => t(v).toLowerCase();
const entryOf = (x) => (x && typeof x === 'object' && !Array.isArray(x) && x.id !== undefined && x.host ? x : null);

let cache = null;
const loadErr = makeLoadError({ label: '온보딩 이동 보관(엣지 확인 대기)', file: FILE });   // 결정 D1(main 병합): 서비스 점검 '등록부·설정 파일' 행(표시 전용)
function parseHold(text) {
  const j = openSecretsDeep(parseJsonObject(text));
  const items = [];
  for (const v of Array.isArray(j.items) ? j.items : []) {
    if (!v || typeof v !== 'object' || Array.isArray(v) || !lc(v.name)) continue;
    const os = entryOf(v.os); const idrac = entryOf(v.idrac);
    if (!os && !idrac) continue;
    items.push({ name: String(v.name).slice(0, 128), corp: String(v.corp || '').slice(0, 128), agent: lc(v.agent).slice(0, 64), at: Number(v.at) > 0 ? Number(v.at) : 0, by: String(v.by || '').slice(0, 64), os, idrac, tag: String(v.tag || '').slice(0, 64), tagRead: v.tagRead === true, tagAt: Number(v.tagAt) > 0 ? Number(v.tagAt) : null });
  }
  return { items };
}
// 읽기 오류(권한 · 디스크)는 손상이 아니다 — 원본 그대로 · 쓰기 거절 · 30초 간격으로 다시 읽는다(edgeDeploy.js 와 같은 규약)
const _reader = makeJsonFileReader(() => FILE, { tag: 'bm-onboard-hold', parse: parseHold });
let _readPending = false;
function load() {
  if (cache && !_readPending) return cache;
  const r = _reader.read();
  if (r.kind === 'read-error') {
    if (!_readPending || !loadErr.get()) { const e = loadErr.set(`읽기 오류(${String(r.error?.code || 'read-error').slice(0, 32)}) — 손상이 아니라 원본은 그대로 둡니다`); e.readError = true; }
    _readPending = true;
    cache = { items: [] };
    return cache;
  }
  if (_readPending) { _readPending = false; loadErr.clear(); }
  cache = r.kind === 'ok' ? r.value : null;
  if (r.kind === 'corrupt') loadErr.set(r.error);
  if (!cache) { loadErr.checkCorruptOnly(FILE); cache = { items: [] }; }
  return cache;
}
export function holdLoadError() { load(); return loadErr.get(); }
export function _resetMoveHoldForTest() { cache = null; loadErr.clear(); _reader.reset(); _readPending = false; recent = []; }

function save(items) {
  if (load() && loadErr.get()) throw new Error(`${HOLD_FILE_NAME} 을 읽지 못해 쓰지 않았습니다`);
  if (!items.length) { if (cache.items.length) fs.rmSync(FILE, { force: true }); cache = { items: [] }; return; }   // 빈 보관은 파일을 남기지 않는다(비밀 파일을 이유 없이 두지 않는다)
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep({ items }), null, 2), { mode: 0o600 });
  cache = { items };
}

/** 서버 안에서만 — 보관한 항목 **원본**(비밀 · 주소 포함 · 고치지 말 것). 응답 · 로그 · 엣지로 내보내지 않는다(그쪽은 holdSummary). side = 'os' | 'idrac'. 못 읽었는지는 holdLoadError. */
export function heldEntries(side) { return load().items.map((x) => x[side]).filter(Boolean); }
/** 보관한 iDRAC 항목(`heldEntries('idrac')` 의 것)이 어느 장비라고 말하는가(`deviceTag.js` 의 말) — 보관할 때 장비가 답해 둔 태그와 그때(74회차 — 등록에서 빼면 인벤토리도 지워진다). 없으면 등록할 때의 태그. */
export function heldClaim(entry) {
  const x = load().items.find((i) => i.idrac === entry); const text = deviceTagOf(entry?.serviceTag); const tag = deviceTagOf(x?.tag);
  return tag ? { tag, read: x.tagRead || tag !== text, at: x.tagAt } : { tag: text, read: false, at: null };   // 77회차 전의 보관에는 tagRead 가 없다 — 등록부와 다르면 읽은 것이다
}
/**
 * 보관 항목의 한쪽을 고친다 — `fn(항목)` 이 **새 객체**를 돌려주면 바꾸고, 같은 객체면 그대로. 바뀐 것이 있을 때만 한 번 쓴다. 파일을 못 읽었으면 쓰지 않는다.
 * @returns {{ok:true, changed:number}|{ok:false, code:string, reason:string}}
 */
export function editHeld(side, fn) {
  load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: HOLD_UNREADABLE };
  let changed = 0;
  const items = cache.items.map((x) => { const v = x[side] ? fn(x[side]) : null; if (!v || v === x[side]) return x; changed += 1; return { ...x, [side]: v }; });
  if (changed) save(items);
  return { ok: true, changed };
}
export const HOLD_UNREADABLE = `엣지로 옮기는 중인 중앙 항목 보관(${HOLD_FILE_NAME})을 읽지 못했습니다.`;

/** 되살아날 곳(원래 등록의 법인) — 조회 · 쓰기 권한은 이 법인 전부로 본다('' = 귀속 없음). */
const corpsOf = (x) => [...new Set([x.os, x.idrac].filter(Boolean).map((e) => t(e.vcenterId)))];
/** 화면 · 감사용 — 비밀 · 주소 없음. */
export function holdSummary() {
  return load().items.map((x) => {
    const corps = corpsOf(x);
    return { name: x.name, corp: corps[0] || '', corps, agent: x.agent, at: x.at || null, os: !!x.os, idrac: !!x.idrac };
  });
}
/** 공통 계정 저장 판정(refs.accountUseIssue)용 — 보관 중인 OS 항목의 참조 칸(비밀 · 주소 없음). */
export function heldOsRefs() {
  return load().items.filter((x) => x.os).map(({ os }) => ({ vcenterId: t(os.vcenterId), name: t(os.name), credRef: t(os.credRef), keyRef: t(os.keyRef), osAuth: t(os.osAuth), os: t(os.os) }));
}

/** 분석용 — 이름 · 법인(corp = 옮겨 가는 법인 · home = 되살아날 원래 등록의 법인) · 태그 · 주소(배포 행과 같은 칸 이름). 계정 · 비밀 없음 — 응답으로 내보내지 말 것(주소는 holdSummary 에 없다). */
export function heldAddrs() {
  return load().items.map((x) => ({ name: x.name, corp: x.corp, home: t((x.idrac || x.os).vcenterId), agent: x.agent, serviceTag: x.idrac?.serviceTag || '', idracId: x.idrac ? String(x.idrac.id) : '', idracHost: x.idrac?.host || '', osHost: x.os?.host || '', osPort: Number(x.os?.port) || 22 }));
}

/** 보관 항목이 가리키는 SSH 키 · OS 공통 계정 수 · iDRAC 항목 id — 키 · 계정 삭제 판정(refs.js refUsage)이 함께 센다(지우면 되살린 항목의 참조가 끊긴다). */
export function heldRefs() {
  const byKey = new Map(); const byAcc = new Map(); const idracIds = [];
  for (const { os, idrac } of load().items) {
    if (os?.keyRef) byKey.set(os.keyRef, (byKey.get(os.keyRef) || 0) + 1);
    if (os?.credRef) byAcc.set(os.credRef, (byAcc.get(os.credRef) || 0) + 1);
    if (idrac) idracIds.push(String(idrac.id));
  }
  return { byKey, byAcc, idracIds };
}

const seenOf = (c) => ({ tag: c.tag, tagRead: c.read, tagAt: c.at });
/**
 * 보관에 더한다(중앙 등록부에서 빼기 **전에** 부른다 — 여기서 실패하면 아무것도 지우지 않는다). 같은 이름이 있으면 새로 온 쪽만 바꾼다(다시 적용한 이동).
 * @returns {{ok:true, added:number, undo:()=>void, done:(IDR:object)=>void}|{ok:false, code:string, reason:string}}  undo = 배포 목록을 쓰지 못해 되돌린다 · done = 되돌릴 일이 없다(배포 목록을 쓴 뒤) — 보관에서 밀려난 앞 항목의 사본 기록을 치운다
 */
export function addHold(incoming = [], { by = '', now = Date.now() } = {}) {
  load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', reason: `중앙 항목 보관 파일(${HOLD_FILE_NAME})을 읽지 못해 옮기지 않았습니다.` };
  const prev = cache.items;
  const next = new Map(prev.map((x) => [lc(x.name), x]));
  let added = 0;
  for (const it of incoming) {
    const os = entryOf(it.os); const idrac = entryOf(it.idrac);
    if (!lc(it.name) || (!os && !idrac)) continue;
    const old = next.get(lc(it.name));
    next.set(lc(it.name), { name: String(it.name), corp: String(it.corp || ''), agent: lc(it.agent), at: now, by: String(by || '').slice(0, 64), os: structuredClone(os) || old?.os || null, idrac: structuredClone(idrac) || old?.idrac || null, ...(idrac ? seenOf(idracClaim(idrac)) : seenOf({ tag: old?.tag || '', read: old?.tagRead === true, at: old?.tagAt || null })) });
    added += 1;
  }
  if (next.size > MAX_HOLD) return { ok: false, code: 'too-many', reason: `옮기는 중인 중앙 항목 보관은 ${MAX_HOLD.toLocaleString()}대까지입니다.` };
  if (added) save([...next.values()]);
  return { ok: true, added, undo: () => { if (added) save(prev); }, done: (IDR) => { if (added) forgetGone(prev, IDR); } };
}

/** 보관이 끝난 서버의 공통 계정 사본 기록을 잊는다(77회차 — keyStore.forgetCopies) — 보관하는 동안 그 id 로 등록된 것은 **새 등록**이라(보관하면서 뺐다) 이 계정의 사본이 아니면 함께 잊는다. 남기는 것: 되살린 등록 · 빼지 못하고 남은 그 등록(계정명 · 비밀번호가 보관과 같다). 실패해도 정리는 끝난 것이다. */
function forgetGone(was, IDR) {
  const held = new Set(heldEntries('idrac').map((e) => String(e.id))); const gone = was.map((x) => x.idrac).filter((e) => e && !held.has(String(e.id))); if (!gone.length) return;
  try {
    const here = new Map(IDR.loadRegistry().map((e) => [String(e.id), e])); if (IDR.registryLoadError()) return;
    const left = (e) => { const x = here.get(String(e.id)); return !!x && x.password === e.password && x.username === e.username; };
    forgetCopies(gone.filter((e) => !left(e)).map((e) => String(e.id)), { entryOf: (id) => here.get(id) || null });
  } catch (e) { console.warn(`[bm-onboard] 옮긴 서버의 사본 기록을 치우지 못했습니다(${e?.code || e?.name || 'Error'})`); }
}
/** 보관 항목을 중앙 등록부로 되살리고 보관에서 뺀다. 그 사이 같은 서버로 다시 등록된 것은 넣지 않는다(지금 등록부가 진실 — 판정 restorePlan.js). servers = 하나라도 넣은 서버 수 · twins = 넣었는데 그 법인에 이름이 같은 다른 서버(태그가 다르다)가 이미 있는 서버 수(R73L-2). */
function giveBack(items, { BM, IDR }) {
  const os = items.map((x) => x.os).filter(Boolean); const idrac = items.map((x) => x.idrac).filter(Boolean);
  const out = { os: 0, idrac: 0, skipped: 0, inheritAsleep: 0, servers: 0 }; const put = new Set(); const twin = new Set();
  const each = new Map(items.map((x) => [lc(x.name), { name: x.name, corps: corpsOf(x), os: 0, idrac: 0, skipped: 0, inheritAsleep: 0, twins: 0 }]));   // 서버마다의 결과 — 화면 · 감사가 어느 서버인지 말한다(74회차 R74W-5)
  // OS 등록에는 태그가 없다 — 보관한 짝(iDRAC)의 태그 · 등록부는 같은 법인 같은 이름의 iDRAC 하나의 태그로 다른 서버인지 가린다(되살리기 **전** 등록부 기준)
  const mates = new Map(); for (const e of os.length ? IDR.loadRegistry() : []) { const k = `${lc(e.vcenterId)}\n${lc(e.name)}`; mates.set(k, [...(mates.get(k) || []), t(e.serviceTag)]); }
  const heldTag = new Map(items.filter((x) => x.os).map((x) => [x.os, t(x.idrac?.serviceTag)]));
  const tagOf = (e) => { if (heldTag.has(e)) return heldTag.get(e); const l = mates.get(`${lc(e.vcenterId)}\n${lc(e.name)}`) || []; return l.every(Boolean) ? l.join(' ') : ''; };   // 여럿이면 어느 것의 짝인지 모른다 — 이어 적어 어느 태그와도 같지 않게(버리지 않는 쪽)
  for (const [k, list, reg] of [['os', os, BM], ['idrac', idrac, IDR]]) {
    if (!list.length) continue;
    const r = k === 'os' ? reg.restoreServersRaw(list, { tagOf }) : reg.restoreServersRaw(list);
    if (!r.ok) return { ok: false, code: r.code, reason: r.reason, ...out };
    if (r.renamed?.length && k === 'idrac') { const now = new Map(IDR.loadRegistry().map((e) => [String(e.id), e])); carryCopies(r.renamed, { entryOf: (id) => now.get(id) || null }); }   // 공통 계정의 사본 기록(항목 id)을 새 id 로 — 실패해도 되살리기는 되돌리지 않는다
    const not = new Set(r.skipped.map(String));
    if (k === 'idrac') { const to = new Map((r.renamed || []).map(([from, id]) => [String(from), id])); for (const e of list) { const c = heldClaim(e); if (c.read && !not.has(String(e.id))) keepTag(to.get(String(e.id)) ?? e.id, c); } }   // 장비가 답해 둔 태그도 되살린다(77회차 — 다음 수집 전에는 등록부의 옛 태그뿐이라, 그 사이 새 장비에 앞 장비의 비밀번호를 보냈다)
    const near = new Set((r.twins || []).map(String)); const asleep = new Set((r.asleep || []).map(String));
    for (const x of items) {
      if (!x[k]) continue;
      const id = String(x[k].id); const e = each.get(lc(x.name));
      if (not.has(id)) e.skipped += 1; else { put.add(lc(x.name)); e[k] = 1; }
      if (near.has(id)) { twin.add(lc(x.name)); e.twins = 1; }
      if (asleep.has(id)) e.inheritAsleep = 1;
    }
    out[k] = r.restored.length; out.skipped += r.skipped.length; out.inheritAsleep += r.inheritAsleep || 0;
  }
  const gone = new Set(items.map((x) => lc(x.name)));
  save(cache.items.filter((x) => !gone.has(lc(x.name)))); forgetGone(items, IDR);
  return { ok: true, ...out, servers: put.size, ...(twin.size ? { twins: twin.size } : {}), each: [...each.values()] };
}

/* 저절로 정리된 서버의 결과(74회차 R74W-5 — 재현: 배포에서 빼 저절로 되살아난 서버의 '이미 등록되어 있어 넣지 않음 · 이름 겹침' 이 콘솔에만 있어, 73회차가 화면에 말한다고 한 것이 손으로 되살릴 때만이었다).
 * 화면의 엣지 배포 목록이 최근 것을 보인다. 메모리만(재시작하면 비운다) — 남는 기록은 감사 로그다. 비밀 · 주소 없음. */
export const MAX_RECENT = 2000;   // 한 번에 되살리는 서버 수만큼은 남긴다(76회차 — 50 이면 80대를 되살린 뒤 화면이 ‘그 밖에 45대(모두 감사 로그에 …)’ 라고 했고, 밀려난 쪽의 ‘확인할 것’ 도 세지 못했다). 화면을 열 때 한 번만 보낸다
let recent = [];
const noteRecent = (agent, each) => { recent = [...each.map((x) => ({ ...x, agent, at: Date.now() })), ...recent].slice(0, MAX_RECENT); };
/** 최근 저절로 되살린(또는 이미 등록되어 넣지 않은) 서버들 — 새것부터. corps 는 조회 범위 판정용(응답에 싣지 않는다). */
export function recentRestored() { return recent.map((x) => ({ ...x })); }

/**
 * 엣지 인출(검증된 이름)이 알린 적용 결과로 보관을 정리한다 — `settlePending` **뒤에** 부른다(그 엣지의 제거 대기가 이 보고로 풀린다).
 *  · 배포 행이 있는 서버: 그 행의 엣지가 **지금 판(서명)을 거부 0건**으로 알렸을 때만 — 행이 담은 쪽은 지운다 · 담지 않은 쪽은 되살린다(엣지는 그 쪽을 등록한 적이 없거나 이 판에서 지웠다). null = 못 읽음 — 0 이 아니다.
 *  · 배포 행이 없는 서버: 어느 엣지의 **제거 대기에도** 없으면 되살린다(보고한 엣지 · 거부 수와 무관 — 아직 여는 엣지가 없다). 대기가 남았으면 그 엣지가 반영할 때까지 기다린다.
 * @returns {{ok:boolean, dropped:number, restored:number, skipped?:number, code?:string}}  restored = 하나라도 되살린 서버 수(70회차 R70W-1 — 예전에는 넣지 않은 것도 셌다) · skipped = 이미 등록되어 넣지 않은 등록 수
 */
export function settleHold(agent, { appliedSig = '', rejected = null } = {}, { ED, BM, IDR }) {
  const none = { ok: true, dropped: 0, restored: 0 };
  if (!load().items.length && !loadErr.get()) return none;
  if (loadErr.get() || ED.edgeDeployLoadError()) return { ok: false, dropped: 0, restored: 0, code: 'registry-unreadable' };
  const a = lc(agent);
  const done = !!a && rejected === 0 && String(appliedSig || '') === ED.sigOf(ED.edgeRowsFor(a));   // 이 엣지가 지금 판을 남김없이 받았다
  const holder = new Map(ED.allEdgeRows().map((r) => [lc(r.name), r]));
  // 이름이 같은 제거 대기가 다른 서버의 것이면(태그가 다르다) 기다리지 않는다 — 74회차 R74M-3: 답하지 않는 다른 엣지의 같은 이름 때문에 되살아나지 못했다
  const pend = new Map(); for (const r of ED.allPendingRemovals()) pend.set(lc(r.name), [...(pend.get(lc(r.name)) || []), deviceTagOf(r.serviceTag)]);
  const waits = (x) => { const tag = deviceTagOf(x.idrac?.serviceTag); return (pend.get(lc(x.name)) || []).some((p) => !p || !tag || p === tag); };
  const keep = []; const back = []; let dropped = 0; let cut = false;
  for (const x of cache.items) {
    const r = holder.get(lc(x.name));
    if (r && !(done && lc(r.agent) === a)) { keep.push(x); continue; }
    const left = r ? { ...x, os: t(r.osHost) ? null : x.os, idrac: t(r.idracHost) ? null : x.idrac } : x;   // 행이 담은 쪽은 엣지가 받았다
    if (left.os !== x.os || left.idrac !== x.idrac) cut = true;
    if (!left.os && !left.idrac) dropped += 1;
    else if (waits(x)) keep.push(left);
    else back.push(left);
  }
  if (cut) { const was = cache.items; save([...keep, ...back]); forgetGone(was, IDR); }
  if (!back.length) return { ok: true, dropped, restored: 0 };
  const r = giveBack(back, { BM, IDR });
  if (!r.ok) return { ok: false, dropped, restored: 0, code: r.code };
  noteRecent(a, r.each);
  return { ok: true, dropped, restored: r.servers, skipped: r.skipped, ...(r.twins ? { twins: r.twins } : {}), ...(r.inheritAsleep ? { inheritAsleep: r.inheritAsleep } : {}), each: r.each.map(({ corps: _c, ...x }) => x) };
}

/** 정리 결과 한 줄(콘솔 · 감사) — 한 일이 없으면 ''. 넣지 않은 것만 있어도 말한다(보관이 지워졌다). */
export function settleText(r = {}) {
  if (!r.dropped && !r.restored && !r.skipped) return '';
  return `옮긴 중앙 항목 ${r.dropped || 0}대 지움 · 이동 취소 ${r.restored || 0}대 되살림${r.skipped ? ` · 이미 중앙에 등록되어 넣지 않은 등록 ${r.skipped}건` : ''}${r.twins ? ` · 같은 법인에 이름이 같은 다른 서버가 있음 ${r.twins}대(한쪽 이름을 바꾸세요)` : ''}${r.inheritAsleep ? ` · 계층 지정 키 · 계정을 다시 승인해야 접속하는 서버 ${r.inheritAsleep}대` : ''}`;
}

/** 관리자가 한 대를 되살린다(엣지가 답하지 않을 때). 배포 행이 남아 있으면 거절 — 먼저 빼야 두 곳이 같은 서버를 열지 않는다. */
export function restoreHeld(name, { ED, BM, IDR }) {
  load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', status: 503, reason: `중앙 항목 보관 파일(${HOLD_FILE_NAME})을 읽지 못했습니다.` };
  if (ED.edgeDeployLoadError()) return { ok: false, code: 'registry-unreadable', status: 503, reason: '엣지 배포 목록을 읽지 못해 되살리지 않았습니다.' };
  const it = cache.items.find((x) => lc(x.name) === lc(name));
  if (!it) return { ok: false, code: 'not-found', status: 404, reason: '보관 중인 항목을 찾을 수 없습니다.' };
  if (ED.allEdgeRows().some((r) => lc(r.name) === lc(name))) return { ok: false, code: 'edge-row-exists', status: 409, reason: '엣지 배포 목록에 이 서버가 있습니다 — 먼저 배포에서 빼 주세요.' };
  try {
    const { each: _e, ...r } = giveBack([it], { BM, IDR });
    return r.ok ? r : { ...r, status: 503 };
  } catch (e) {
    return { ok: false, code: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 'SECRETS_POLICY_UNAVAILABLE' : 'write-failed', status: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 503 : 500, reason: `되살리지 못했습니다(${String(e?.code || e?.message || e).slice(0, 120)}) — 보관은 그대로입니다.` };
  }
}
