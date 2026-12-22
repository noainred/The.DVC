/**
 * bmusage/onboard/moveHold.js — 중앙 → 엣지로 옮기는 서버의 **중앙 항목 보관**(중앙 노드 · 69회차 R69W-1 · 사용자 결정 '미리 거부 + 확인 뒤 삭제').
 *
 *  까닭(W 재현 · 7b단계부터): 온보딩 적용이 배포 목록을 쓴 바로 뒤 중앙 항목(저장 비밀번호 포함)을 지웠다. 엣지가 그 행을 거부하면(계정 칸이 비었다 · 엣지에 그 이름의
 *   공통 계정이 없다 · 자기 법인이 아니다) 서버가 **양쪽에서** 사라지고, 엣지 보고는 수 · 서명뿐이라 중앙 화면은 '반영됨' 이었다.
 *  이제 중앙 항목은 등록부에서 이 파일로 **옮겨 두고**(수집 · 목록에서는 빠진다 = 꺼 둔 상태 — 같은 서버를 두 곳이 열지 않는다):
 *   · 그 엣지가 지금 배포 판(서명)을 **거부 0건**으로 반영했다고 알리면 지운다 · 거부가 있거나 수를 못 읽었으면 그대로 둔다(화면이 말한다).
 *   · 배포 행을 빼면(이동 취소) 엣지가 그 판을 반영한 뒤 중앙 등록부로 **되살린다** — 엣지가 답하지 않으면 관리자가 화면에서 되살린다.
 *  등록부 안에 '사용 안 함' 으로 남기지 않는 까닭: 등록부와 엣지 서버 목록을 합치는 화면 · 집계가 서른 곳이 넘어, 꺼 둔 항목이 엣지의 산 서버를 가리거나(같은 id) 같은 장비를
 *   두 대로 세었다(랙 실장도는 시리얼 겹침으로 잇지 않는다).
 *
 *  파일 `CONFIG_DIR/bm-onboard-hold.json`(0600 · 원자적 쓰기 · secretVault 봉인 — `SECRET_FILES` 등재 · 손상 보존 + 쓰기 거절):
 *   { items: [{ name, corp, agent, at, by, os: OS 등록부 항목|null, idrac: iDRAC 등록부 항목|null }] }. 비밀은 응답 · 로그 · 엣지로 나가지 않는다(`holdSummary` 가 유일한 출구).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.js';
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { makeLoadError } from '../../util/registryCore.js';
import { makeJsonFileReader } from '../../util/jsonFileLoad.js';
import { parseJsonObject } from '../../util/jsonObject.js';
import { openSecretsDeep, sealSecretsDeep } from '../../security/secretVault.js';

export const HOLD_FILE_NAME = 'bm-onboard-hold.json';
const FILE = path.join(config.configDir, 'bm-onboard-hold.json');   // = HOLD_FILE_NAME(문서 생성기가 글자 그대로 찾는다)
export const MAX_HOLD = 20_000;
const t = (v) => String(v ?? '').trim();
const lc = (v) => t(v).toLowerCase();
const entryOf = (x) => (x && typeof x === 'object' && !Array.isArray(x) && x.id !== undefined && x.host ? x : null);

let cache = null;
const loadErr = makeLoadError();
function parseHold(text) {
  const j = openSecretsDeep(parseJsonObject(text));
  const items = [];
  for (const v of Array.isArray(j.items) ? j.items : []) {
    if (!v || typeof v !== 'object' || Array.isArray(v) || !lc(v.name)) continue;
    const os = entryOf(v.os); const idrac = entryOf(v.idrac);
    if (!os && !idrac) continue;
    items.push({ name: String(v.name).slice(0, 128), corp: String(v.corp || '').slice(0, 128), agent: lc(v.agent).slice(0, 64), at: Number(v.at) > 0 ? Number(v.at) : 0, by: String(v.by || '').slice(0, 64), os, idrac });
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
export function _resetMoveHoldForTest() { cache = null; loadErr.clear(); _reader.reset(); _readPending = false; }

function save(items) {
  if (load() && loadErr.get()) throw new Error(`${HOLD_FILE_NAME} 을 읽지 못해 쓰지 않았습니다`);
  if (!items.length) { if (cache.items.length) fs.rmSync(FILE, { force: true }); cache = { items: [] }; return; }   // 빈 보관은 파일을 남기지 않는다(비밀 파일을 이유 없이 두지 않는다)
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  atomicWriteFileSync(FILE, JSON.stringify(sealSecretsDeep({ items }), null, 2), { mode: 0o600 });
  cache = { items };
}

/** 화면 · 감사용 — 비밀 · 주소 없음. */
export function holdSummary() {
  return load().items.map((x) => ({ name: x.name, corp: x.corp, agent: x.agent, at: x.at || null, os: !!x.os, idrac: !!x.idrac }));
}

/** 분석용 — 이름 · 법인 · 태그 · 주소(배포 행과 같은 칸 이름). 계정 · 비밀 없음 — 응답으로 내보내지 말 것(주소는 holdSummary 에 없다). */
export function heldAddrs() {
  return load().items.map((x) => ({ name: x.name, corp: x.corp, agent: x.agent, serviceTag: x.idrac?.serviceTag || '', idracHost: x.idrac?.host || '', osHost: x.os?.host || '', osPort: Number(x.os?.port) || 22 }));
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

/**
 * 보관에 더한다(중앙 등록부에서 빼기 **전에** 부른다 — 여기서 실패하면 아무것도 지우지 않는다). 같은 이름이 있으면 새로 온 쪽만 바꾼다(다시 적용한 이동).
 *  중앙 항목이 없는 행(엣지 → 다른 엣지)은 이미 보관된 이름이면 기다릴 엣지만 바꾼다 — 배포에서 빼면 그 엣지가 반영한 뒤에 되살린다.
 * @returns {{ok:true, added:number, undo:()=>void}|{ok:false, code:string, reason:string}}
 */
export function addHold(incoming = [], { by = '', now = Date.now() } = {}) {
  load();
  if (loadErr.get()) return { ok: false, code: 'registry-unreadable', reason: `중앙 항목 보관 파일(${HOLD_FILE_NAME})을 읽지 못해 옮기지 않았습니다.` };
  const prev = cache.items;
  const next = new Map(prev.map((x) => [lc(x.name), x]));
  let added = 0; let moved = 0;
  for (const it of incoming) {
    const os = entryOf(it.os); const idrac = entryOf(it.idrac);
    if (!lc(it.name)) continue;
    const old = next.get(lc(it.name));
    if (!os && !idrac) { if (old && old.agent !== lc(it.agent)) { next.set(lc(it.name), { ...old, agent: lc(it.agent) }); moved += 1; } continue; }
    next.set(lc(it.name), { name: String(it.name), corp: String(it.corp || ''), agent: lc(it.agent), at: now, by: String(by || '').slice(0, 64), os: structuredClone(os) || old?.os || null, idrac: structuredClone(idrac) || old?.idrac || null });
    added += 1;
  }
  if (next.size > MAX_HOLD) return { ok: false, code: 'too-many', reason: `옮기는 중인 중앙 항목 보관은 ${MAX_HOLD.toLocaleString()}대까지입니다.` };
  if (added || moved) save([...next.values()]);
  return { ok: true, added, undo: () => { if (added || moved) save(prev); } };
}

/** 보관 항목을 중앙 등록부로 되살리고 보관에서 뺀다. 그 사이 같은 id · 같은 주소로 다시 등록된 것은 넣지 않는다(지금 등록부가 진실). */
function giveBack(items, { BM, IDR }) {
  const os = items.map((x) => x.os).filter(Boolean); const idrac = items.map((x) => x.idrac).filter(Boolean);
  const out = { os: 0, idrac: 0, skipped: 0 };
  for (const [k, list, reg] of [['os', os, BM], ['idrac', idrac, IDR]]) {
    if (!list.length) continue;
    const r = reg.restoreServersRaw(list);
    if (!r.ok) return { ok: false, code: r.code, reason: r.reason, ...out };
    out[k] = r.restored.length; out.skipped += r.skipped.length;
  }
  const gone = new Set(items.map((x) => lc(x.name)));
  save(cache.items.filter((x) => !gone.has(lc(x.name))));
  return { ok: true, ...out };
}

/**
 * 엣지 인출(검증된 이름)이 알린 적용 결과로 보관을 정리한다 — `settlePending` **앞에서** 부른다(그 함수는 빈 엣지 항목을 지운다).
 *  · 서명이 지금 배포 판이 아니면 아무것도 하지 않는다. 행이 남아 있는 서버는 거부가 정확히 0 일 때만 지운다(null = 못 읽음 — 0 이 아니다).
 *  · 배포에서 뺀 서버(어느 엣지 행에도 없다)는 되살린다 — 이 판에는 그 서버가 없으므로 거부 수와 무관하다.
 *  · 다른 엣지로 옮겨 간 서버는 그 엣지의 보고를 기다린다(행의 지금 주인으로 본다).
 *  · 행이 iDRAC · OS 중 한쪽만 담고 있으면 담기지 않은 쪽은 지우지 않고 되살린다 — 엣지는 그 쪽을 등록한 적이 없다(배포에서 뺐다가 한쪽만 다시 올린 경우).
 * @returns {{ok:boolean, dropped:number, restored:number, code?:string}}
 */
export function settleHold(agent, { appliedSig = '', rejected = null } = {}, { ED, BM, IDR }) {
  const none = { ok: true, dropped: 0, restored: 0 };
  if (!load().items.length && !loadErr.get()) return none;
  if (loadErr.get() || ED.edgeDeployLoadError()) return { ok: false, dropped: 0, restored: 0, code: 'registry-unreadable' };
  const a = lc(agent);
  if (!a || String(appliedSig || '') !== ED.sigOf(ED.edgeRowsFor(a))) return none;
  const holder = new Map(ED.allEdgeRows().map((r) => [lc(r.name), r]));
  const left = (x) => { const r = holder.get(lc(x.name)); return { ...x, os: t(r.osHost) ? null : x.os, idrac: t(r.idracHost) ? null : x.idrac }; };   // 이 행이 담지 않은 쪽
  const mine = rejected === 0 ? cache.items.filter((x) => holder.has(lc(x.name)) && lc(holder.get(lc(x.name)).agent) === a) : [];
  const part = mine.map(left).filter((x) => x.os || x.idrac); const partNames = new Set(part.map((x) => lc(x.name)));
  const back = [...cache.items.filter((x) => !holder.has(lc(x.name)) && x.agent === a), ...part];
  const gone = new Set(mine.filter((x) => !partNames.has(lc(x.name))));
  if (gone.size) save(cache.items.filter((x) => !gone.has(x)));
  const dropped = gone.size;
  if (!back.length) return { ok: true, dropped, restored: 0 };
  const r = giveBack(back, { BM, IDR });
  return r.ok ? { ok: true, dropped, restored: back.length } : { ok: false, dropped, restored: 0, code: r.code };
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
    const r = giveBack([it], { BM, IDR });
    return r.ok ? r : { ...r, status: 503 };
  } catch (e) {
    return { ok: false, code: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 'SECRETS_POLICY_UNAVAILABLE' : 'write-failed', status: e?.code === 'SECRETS_POLICY_UNAVAILABLE' ? 503 : 500, reason: `되살리지 못했습니다(${String(e?.code || e?.message || e).slice(0, 120)}) — 보관은 그대로입니다.` };
  }
}
