/**
 * secfeed/service.js — 포탈(중앙)의 보안 자료 꾸러미 **받기 · 가져오기 · 앞 판으로 · 보류 · 상태**(v3.79 · 설계 docs/design/secfeed-bundle/README.md §4-4).
 *
 * 규칙(되돌리지 말 것 — 회귀 server/test/secfeed379*.test.js):
 *  - **서명이 맞고 해시가 같고 형식이 맞을 때만** 쓴다(bundleDoc.verifyBundle 하나 · 경고 폴백 없음). 파일로 가져오기도 같은 검증.
 *    신뢰 키는 전용 목록(trust.js — 포탈 릴리스 키와 겹치면 받지 않는다). 키가 없으면 **네트워크로 나가지 않는다**.
 *  - 중앙은 **릴리스 한 곳**(포인터 → manifest → 본체)에서만 받는다 — 출처 사이트로 나가지 않는다. 응답은 읽는 중에 자른다(포인터 8KiB · manifest 64KiB · 본체 = 포인터의 크기).
 *  - **낮은 판은 자동으로 받지 않는다**(옛 정상 판 되돌리기 방어 · §3-3). 같은 판인데 내용이 다르면 거부.
 *  - **되돌린 판은 보류**(held) — 자동 확인은 보류한 판 중 가장 높은 판보다 높은 판만 적용한다(§9 S-02). 보류한 판 · 낮은 판을 쓰려면 가져오기 + 확인(confirm).
 *    낮은 판을 확인하고 가져오면 그때까지 쓰던 판을 보류에 넣는다(명시적으로 내린 판을 다음 확인이 다시 올리지 않게).
 *  - 상태 파일을 못 읽으면 바꾸지 않고(503) · 손상이면 자동 적용을 멈춘다(store.js).
 *  - 받기 · 가져오기 · 앞 판으로 · 보류 풀기는 **동시에 하나**(busy) — 겹치면 409.
 *  - 본체 해석은 비동기 압축 해제 + 줄 사이 시간 기준 양보(createYielder) — 이벤트 루프를 막지 않는다.
 *  - 엣지는 받지 않는다(중앙만 — §4-4). 자동 조치 없음(읽기 전용 자료 — 사람이 판단한다).
 */
import { config } from '../config.js';
import { resilientFetch } from '../util/resilientFetch.js';
import { upgradeAgent } from '../upgrade/upgradeAgent.js';
import { createYielder } from '../util/timeSlice.js';
import { startAdaptiveTimer } from '../util/adaptiveTimer.js';
import {
  pointerName, pointerIssue, manifestName, verifyManifestFor, verifyBundle, cmpVersion, LIMITS, ITEM_KINDS, FORMAT_V,
} from './bundleDoc.js';
import { loadSecfeedTrust, trustSummary } from './trust.js';
import { getSecfeedSettings, secfeedSourceInfo, onSecfeedSettingsChange, secfeedSettingsNote } from './settings.js';
import { readState, updateState, readSlot, installNew, swapToPrevious, cleanIncoming, maxHeld, isHeld, HELD_MAX } from './store.js';
import { syncOssecLifecycle, ossecSyncStatus } from './ossecSync.js';

/** 만든 지 이만큼 지나면 '자료가 오래됨'(화면 · 상태). 오래된 자료로 '해당 없음' 을 말하지 않게 화면이 밝힌다. */
export const STALE_DAYS = 14;
const DAY = 86_400_000;
export const isEdgeNode = () => !!(config.agent?.centralUrl && config.agent?.centralToken);

const mem = { doc: null, version: null, keyId: null, sha256: null, size: null, stats: null, loadedAt: null, loadError: null };
let busy = null;
let _loaded = null;   // 기동 때 보관한 판 읽기 — 끝나기 전에 받기 · 가져오기가 '지금 판 없음' 으로 보고 낮은 판을 받지 않게 기다린다
let _fetch = null;
let _now = () => Date.now();
/** 시험 주입. */
export function _setSecfeedServiceForTest({ fetch = null, now = null } = {}) { _fetch = fetch; _now = now || (() => Date.now()); }
export function _resetSecfeedServiceForTest() { Object.assign(mem, { doc: null, version: null, keyId: null, sha256: null, size: null, stats: null, loadedAt: null, loadError: null }); busy = null; _loaded = null; }
const waitLoaded = async () => { if (_loaded) { try { await _loaded; } catch { /* 읽기 실패는 mem.loadError 에 */ } } };
/**
 * 지금 판의 기준 — 메모리(검증된 판)가 없으면 상태 파일의 판(보관한 판이 검증되지 않아도 그보다 낮은 판으로 자동으로 내리지 않게).
 * @returns {{ version: string|null, sha256: string|null, loaded: boolean }}
 */
const currentFloor = (st) => (mem.version ? { version: mem.version, sha256: mem.sha256, loaded: true } : { version: st.current?.version || null, sha256: st.current?.sha256 || null, loaded: false });
const doFetch = (url, opts) => (_fetch ? _fetch(url, opts) : resilientFetch(url, { dispatcher: upgradeAgent, ...opts }));

const err = (status, code, reason, extra = {}) => ({ ok: false, status, code, reason, ...extra });

async function readCapped(res, max) {
  const chunks = []; let n = 0;
  for await (const c of res.body) {
    n += c.length;
    if (n > max) throw Object.assign(new Error(`응답이 상한(${max}바이트)보다 큽니다`), { code: 'too-big' });
    chunks.push(Buffer.from(c));
  }
  return Buffer.concat(chunks);
}

/** 꾸러미 신뢰 판정 — 쓸 수 없으면 사유 본문. */
function trustOrError() {
  const t = loadSecfeedTrust();
  if (t.fatal) return { error: err(503, 'trust-error', `꾸러미 신뢰 키 목록에 문제가 있어 받지 않습니다 — ${(t.errors || [])[0] || '모름'}`) };
  if (!t.activeCount) return { error: err(409, 'no-trust', '꾸러미 신뢰 키가 아직 없습니다 — 전용 키의 공개키가 포탈 릴리스에 실려야 꾸러미를 받습니다(설계 문서 \'키 준비\')') };
  return { trust: t };
}

function setMem(v) {
  Object.assign(mem, { doc: v.doc, version: v.version, keyId: v.keyId, sha256: v.sha256, size: v.size, stats: v.stats, loadedAt: _now(), loadError: null });
  syncOssecLifecycle(mem.doc).catch(() => {});
}
function clearMem(loadError) {
  Object.assign(mem, { doc: null, version: null, keyId: null, sha256: null, size: null, stats: null, loadedAt: _now(), loadError });
  syncOssecLifecycle(null).catch(() => {});
}

/** 지금 칸을 읽고 검증해 메모리에 올린다(기동 · 바꾼 뒤). 신뢰가 바뀌었으면(회수) 여기서 걸러진다. */
export async function loadCurrent() {
  const s = readSlot('current');
  if (s.empty) { clearMem(null); return { ok: true, empty: true }; }
  if (s.error) { clearMem(s.error); return { ok: false, reason: s.error }; }
  const t = trustOrError();
  if (t.error) { clearMem(t.error.reason); return { ok: false, reason: t.error.reason }; }
  const v = await verifyBundle({ manifestText: s.manifestText, body: s.body, expectVersion: s.version }, t.trust, { yielder: createYielder(15) });
  if (!v.ok) { clearMem(`보관한 꾸러미(${s.version})가 검증되지 않습니다(${v.code}) — ${v.reason}`); return { ok: false, reason: v.reason }; }
  setMem(v);
  return { ok: true, version: v.version };
}

function begin(what) {
  if (busy) return err(409, 'busy', `다른 꾸러미 작업(${busy.what})이 진행 중입니다 — 끝난 뒤 다시 하세요`);
  busy = { what, since: _now() };
  return null;
}

/** 검증된 판을 지금 판으로(디스크 → 상태 → 메모리). */
function applyVerified(v, { body, manifestText, how, by, extraHold = null, unhold = null, clearBlock = false }) {
  installNew({ version: v.version, body, manifestText });
  const at = _now();
  updateState((st) => {
    st.previous = st.current;
    st.current = { version: v.version, sha256: v.sha256, size: v.size, keyId: v.keyId, appliedAt: at, how, by };
    if (unhold) st.held = st.held.filter((h) => h.version !== unhold);
    if (extraHold && !st.held.some((h) => h.version === extraHold)) st.held = [...st.held, { version: extraHold, at, by }].slice(-HELD_MAX);
    if (clearBlock) st.autoBlock = null;
    return st;
  });
  setMem(v);
}

/**
 * 릴리스에서 확인 · 받기. trigger 'auto'(주기) · 'manual'(관리자 '지금 확인').
 * @returns {Promise<{ ok, code, reason?, version?, applied? , status? }>}
 */
export async function checkNow({ trigger = 'manual', by = '' } = {}) {
  const b = begin('확인');
  if (b) return b;
  await waitLoaded();
  let pointerVersion = null;
  const record = (r) => {
    try {
      updateState((st) => {
        st.lastCheck = { at: _now(), trigger, ok: !!r.ok, code: r.code || null, reason: r.reason || null, pointerVersion, applied: r.applied || null };
        if (r.ok && trigger === 'manual') st.autoBlock = null;   // 관리자가 손으로 확인했다(상태 파일 손상 뒤 멈춤 해제)
        return st;
      });
    } catch { /* 상태 파일을 못 읽으면 기록만 못 한다 — 결과는 그대로 돌려준다 */ }
    return r;
  };
  try {
    if (isEdgeNode()) return { ...err(409, 'edge', '엣지 포탈은 꾸러미를 받지 않습니다 — 중앙이 받습니다') };
    const t = trustOrError();
    if (t.error) return record(t.error);
    const rs = readState();
    if (rs.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs.readError}) 받지 않습니다 — 보류 목록을 확인할 수 없습니다`);
    const st = rs.state;
    if (trigger === 'auto' && st.autoBlock) return record(err(409, 'auto-blocked', st.autoBlock.reason || '자동 적용이 멈춰 있습니다'));
    const base = secfeedSourceInfo().url;
    if (!base) return record(err(409, 'no-url', '받는 주소가 없습니다(업그레이드 패키지 주소 · SECFEED_BASE_URL · 설정)'));
    const pr = await doFetch(`${base}/${pointerName(FORMAT_V)}`, { timeoutMs: 30_000, retries: 2 });
    if (!pr.ok) return record(err(502, 'pointer', `꾸러미 포인터를 받지 못했습니다(HTTP ${pr.status}) — 아직 게시되지 않았거나 주소가 다릅니다`));
    let pointer;
    try { pointer = JSON.parse((await readCapped(pr, LIMITS.pointerBytes)).toString('utf8')); } catch (e) { return record(err(502, 'pointer', `꾸러미 포인터를 읽지 못했습니다(${e.code || 'JSON 아님'})`)); }
    const pi = pointerIssue(pointer);
    if (pi) return record(err(502, 'pointer', `꾸러미 포인터 형식 오류 — ${pi}`));
    pointerVersion = pointer.version;
    const cur = currentFloor(st);
    if (cur.version) {
      const c = cmpVersion(pointer.version, cur.version);
      if (c === 0 && pointer.body.sha256 !== cur.sha256) return record(err(409, 'conflict', `같은 판(${cur.version})인데 내용이 다릅니다 — 받지 않습니다`));
      if (c === 0 && cur.loaded) return record({ ok: true, code: 'up-to-date', version: cur.version });
      if (c < 0) return record(err(409, 'older', `포인터의 판(${pointer.version})이 지금 판(${cur.version})보다 낮습니다 — 자동으로 내리지 않습니다`));
    }
    const mh = maxHeld(st);
    if (isHeld(st, pointer.version) || (mh && cmpVersion(pointer.version, mh) <= 0)) return record(err(409, 'held', `보류한 판(${mh})보다 높은 판만 자동으로 받습니다(포인터 ${pointer.version}) — 쓰려면 파일로 가져오기에서 확인하세요`));
    const mr = await doFetch(`${base}/${manifestName(pointer.version)}`, { timeoutMs: 30_000, retries: 2 });
    if (!mr.ok) return record(err(502, 'manifest', `서명 manifest 를 받지 못했습니다(HTTP ${mr.status})`));
    const manifestText = (await readCapped(mr, LIMITS.manifestBytes)).toString('utf8');
    // 본체를 받기 전에 서명과 포인터의 크기 · 해시를 먼저 대조한다
    const pre = verifyManifestFor(manifestText, t.trust, { size: pointer.body.size, sha256: pointer.body.sha256, expectVersion: pointer.version });
    if (!pre.ok) return record(err(422, pre.code, pre.reason));
    const br = await doFetch(`${base}/${pointer.body.name}`, { timeoutMs: 120_000, retries: 1 });
    if (!br.ok) return record(err(502, 'body', `꾸러미 본체를 받지 못했습니다(HTTP ${br.status})`));
    const body = await readCapped(br, pointer.body.size);
    const v = await verifyBundle({ manifestText, body, expectVersion: pointer.version }, t.trust, { yielder: createYielder(15) });
    if (!v.ok) return record(err(422, v.code, v.reason));
    applyVerified(v, { body, manifestText, how: 'fetch', by: trigger === 'auto' ? 'auto' : by, clearBlock: trigger === 'manual' });
    return record({ ok: true, code: 'applied', version: v.version, applied: v.version });
  } catch (e) {
    const timedOut = e?.name === 'TimeoutError' || e?.cause?.name === 'TimeoutError';
    return record(err(502, e?.code === 'too-big' ? 'too-big' : 'fetch', timedOut ? '꾸러미 받기 시한이 지났습니다' : `꾸러미 받기 실패 — ${String((typeof e?.code === 'string' && e.code) || e?.message || e).slice(0, 160)}`));
  } finally { busy = null; }
}

/**
 * 파일로 가져오기(인터넷이 막힌 중앙 — 관리자가 받은 두 파일). 같은 검증. 낮은 판 · 보류한 판은 confirm 이 있어야 한다.
 * @returns {Promise<{ ok, status?, code, reason?, version?, needConfirm? }>}
 */
export async function importBundle({ body, manifestText, confirm = false, by = '' }) {
  if (isEdgeNode()) return err(409, 'edge', '엣지 포탈은 꾸러미를 받지 않습니다 — 중앙에서 가져오세요');
  const b = begin('가져오기');
  if (b) return b;
  await waitLoaded();
  try {
    const t = trustOrError();
    if (t.error) return t.error;
    const rs = readState();
    if (rs.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs.readError}) 가져오지 않았습니다`);
    if (!Buffer.isBuffer(body) || !body.length) return err(400, 'body', '꾸러미 본체(secfeed-<판>.json.gz)가 없습니다');
    if (typeof manifestText !== 'string' || !manifestText) return err(400, 'manifest-missing', '서명 manifest(secfeed-<판>.manifest.json)가 없습니다');
    const v = await verifyBundle({ manifestText, body }, t.trust, { yielder: createYielder(15) });
    if (!v.ok) return err(422, v.code, v.reason);
    let extraHold = null;
    const cur = currentFloor(rs.state);
    if (cur.version) {
      const c = cmpVersion(v.version, cur.version);
      if (c === 0 && v.sha256 !== cur.sha256) return err(409, 'conflict', `같은 판(${cur.version})인데 내용이 다릅니다 — 받지 않습니다`);
      if (c === 0 && cur.loaded) return { ok: true, code: 'already', version: v.version };
      if (c < 0) {
        if (!confirm) return err(409, 'older', `가져온 판(${v.version})이 지금 판(${cur.version})보다 낮습니다 — 내리려면 확인이 필요합니다(지금 판은 보류됩니다)`, { needConfirm: true, version: v.version, current: cur.version });
        extraHold = cur.version;
      }
    }
    if (isHeld(rs.state, v.version) && !confirm) return err(409, 'held', `보류한 판(${v.version})입니다 — 다시 쓰려면 확인이 필요합니다(보류가 풀립니다)`, { needConfirm: true, version: v.version });
    applyVerified(v, { body, manifestText, how: 'import', by, extraHold, unhold: v.version, clearBlock: true });
    return { ok: true, code: 'applied', version: v.version, held: extraHold };
  } catch (e) {
    return err(e?.status || 500, e?.code || 'error', String(e?.message || e).slice(0, 300));
  } finally { busy = null; }
}

/** 앞 판으로 — 지금 판을 보류하고 앞 판(검증되는 것만)을 지금 판으로. */
export async function rollbackBundle({ by = '' } = {}) {
  if (isEdgeNode()) return err(409, 'edge', '엣지 포탈은 꾸러미를 받지 않습니다');
  const b = begin('앞 판으로');
  if (b) return b;
  await waitLoaded();
  try {
    const t = trustOrError();
    if (t.error) return t.error;
    const rs = readState();
    if (rs.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs.readError}) 되돌리지 않았습니다`);
    const p = readSlot('previous');
    if (p.empty) return err(409, 'no-previous', '앞 판이 없습니다');
    if (p.error) return err(409, 'previous-unreadable', p.error);
    const v = await verifyBundle({ manifestText: p.manifestText, body: p.body, expectVersion: p.version }, t.trust, { yielder: createYielder(15) });
    if (!v.ok) return err(422, v.code, `앞 판이 검증되지 않습니다 — ${v.reason}`);
    const from = mem.version || rs.state.current?.version || null;   // 검증되지 않은 지금 판도 보류한다(다음 확인이 다시 올리지 않게)
    swapToPrevious();
    const at = _now();
    updateState((st) => {
      if (from && !st.held.some((h) => h.version === from)) st.held = [...st.held, { version: from, at, by }].slice(-HELD_MAX);
      st.current = { version: v.version, sha256: v.sha256, size: v.size, keyId: v.keyId, appliedAt: at, how: 'rollback', by };
      st.previous = null;
      st.held = st.held.filter((h) => h.version !== v.version);
      st.autoBlock = null;
      return st;
    });
    setMem(v);
    return { ok: true, code: 'rolled-back', version: v.version, held: from };
  } catch (e) {
    return err(e?.status || 500, e?.code || 'error', String(e?.message || e).slice(0, 300));
  } finally { busy = null; }
}

/** 보류 풀기 — 그 판(과 그보다 높은 판)을 다시 자동으로 받을 수 있게. */
export function releaseHold({ version, by = '' }) {
  const b = begin('보류 풀기');
  if (b) return b;
  try {
    const rs = readState();
    if (rs.unreadable) return err(503, 'state-unreadable', `상태 파일을 읽지 못해(${rs.readError}) 바꾸지 않았습니다`);
    if (!isHeld(rs.state, version)) return err(404, 'not-held', '보류 목록에 없는 판입니다');
    updateState((st) => { st.held = st.held.filter((h) => h.version !== version); return st; });
    return { ok: true, code: 'released', version, by };
  } catch (e) {
    return err(e?.status || 500, e?.code || 'error', String(e?.message || e).slice(0, 300));
  } finally { busy = null; }
}

/** 상태(관리자 화면 · API). 공개키 원문 · 출처 원문 글은 싣지 않는다. */
export function secfeedStatus() {
  const rs = readState();
  const st = rs.state;
  const s = getSecfeedSettings();
  const src = secfeedSourceInfo();
  const doc = mem.doc;
  const builtMs = doc ? Date.parse(doc.builtAt) : NaN;
  const ageDays = Number.isFinite(builtMs) ? Math.floor((_now() - builtMs) / DAY) : null;
  return {
    ok: true,
    role: isEdgeNode() ? 'edge' : 'central',
    current: doc ? {
      version: mem.version, builtAt: doc.builtAt, keyId: mem.keyId, size: mem.size, counts: mem.stats, ageDays, stale: ageDays != null && ageDays > STALE_DAYS,
      appliedAt: st.current?.version === mem.version ? st.current.appliedAt : null, how: st.current?.version === mem.version ? st.current.how : null, by: st.current?.version === mem.version ? st.current.by : null,
      sources: doc.sources.map((x) => ({ id: x.id, name: x.name, license: x.license, ok: x.ok, stale: x.stale, count: x.count, dropped: x.dropped, fetchedAt: x.fetchedAt, lastOkAt: x.lastOkAt, upstream: x.upstream, reason: x.reason })),
    } : null,
    loadError: mem.loadError,
    previous: st.previous ? { version: st.previous.version, appliedAt: st.previous.appliedAt } : null,
    held: st.held,
    lastCheck: st.lastCheck,
    autoBlock: st.autoBlock,
    stateUnreadable: rs.unreadable,
    busy: busy ? { what: busy.what, since: busy.since } : null,
    trust: trustSummary(),
    settings: { auto: s.auto, intervalHours: s.intervalHours, baseUrl: s.baseUrl, rev: s.rev, note: secfeedSettingsNote() || null },
    source: { url: src.url, from: src.from },
    ossec: ossecSyncStatus(),
    limits: { staleDays: STALE_DAYS, heldMax: HELD_MAX, bodyGzBytes: LIMITS.bodyGzBytes },
  };
}

const KIND_FIELDS = Object.freeze({
  kev: (x) => [x.cve, x.vendor, x.product, x.name],
  eol: (x) => [x.product, x.cycle, x.label, x.latest],
  rmm: (x) => [x.name, x.category, ...(x.files || [])],
});
/** 자료 보기(관리자) — 묶음 하나 · 글자 거르기 · 쪽. */
export function secfeedData(kind, { q = '', limit = 100, offset = 0 } = {}) {
  if (!ITEM_KINDS.includes(kind)) return err(400, 'kind', `묶음은 ${ITEM_KINDS.join(' · ')} 중 하나입니다`);
  if (!mem.doc) return err(404, 'no-bundle', mem.loadError || '아직 받은 꾸러미가 없습니다');
  const needle = String(q || '').slice(0, 100).toLowerCase();
  const lim = Math.min(500, Math.max(1, Number.isSafeInteger(limit) ? limit : 100));
  const off = Math.max(0, Number.isSafeInteger(offset) ? offset : 0);
  const all = mem.doc[kind];
  const rows = needle ? all.filter((x) => KIND_FIELDS[kind](x).some((v) => typeof v === 'string' && v.toLowerCase().includes(needle))) : all;
  return { ok: true, version: mem.version, kind, total: rows.length, offset: off, rows: rows.slice(off, off + lim) };
}

/* ───────── 주기 ───────── */

let _timer = null; let _ossecTimer = null;
async function tick() {
  const s = getSecfeedSettings();
  if (!s.auto) return;
  const t = loadSecfeedTrust();
  if (t.fatal || !t.activeCount) {
    // 키가 없으면 네트워크로 나가지 않는다 — 기록만(같은 사유를 매 주기 다시 쓰지 않게 바뀔 때만)
    const rs = readState();
    if (!rs.unreadable && rs.state.lastCheck?.code !== (t.fatal ? 'trust-error' : 'no-trust')) {
      try { updateState((st) => { st.lastCheck = { at: _now(), trigger: 'auto', ok: false, code: t.fatal ? 'trust-error' : 'no-trust', reason: t.fatal ? (t.errors || [])[0] || null : '꾸러미 신뢰 키가 아직 없습니다', pointerVersion: null, applied: null }; return st; }); } catch { /* */ }
    }
    return;
  }
  const r = await checkNow({ trigger: 'auto' });
  if (!r.ok && !['busy', 'held', 'older', 'auto-blocked'].includes(r.code)) console.warn(`[secfeed] 꾸러미 확인 실패(${r.code}) — ${String(r.reason || '').slice(0, 200)}`);
  if (r.ok && r.code === 'applied') console.log(`[secfeed] 꾸러미 ${r.version} 적용`);
}

/** 기동 — 중앙만. 보관한 판을 검증해 올리고(보안 서비스에 수명 표 대조), 주기 확인을 무장한다. */
export function startSecfeed() {
  if (_timer || isEdgeNode()) return;
  try { cleanIncoming(); } catch { /* */ }
  _loaded = loadCurrent().catch((e) => { console.warn(`[secfeed] 보관한 꾸러미를 읽지 못했습니다(${String(e?.message || e).slice(0, 160)})`); });
  _timer = startAdaptiveTimer(() => getSecfeedSettings().intervalHours * 3_600_000, tick, { firstDelayMs: 5 * 60_000, name: 'secfeed', subscribe: (fn) => onSecfeedSettingsChange(fn) });
  _ossecTimer = setInterval(() => { syncOssecLifecycle(mem.doc).catch(() => {}); }, 5 * 60_000);
  _ossecTimer.unref?.();
}
export function stopSecfeed() { _timer?.stop(); _timer = null; if (_ossecTimer) clearInterval(_ossecTimer); _ossecTimer = null; }
