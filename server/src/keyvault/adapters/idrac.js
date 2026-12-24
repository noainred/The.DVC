/**
 * keyvault/adapters/idrac.js — 관리 보드(Dell iDRAC · HPE iLO · OME)의 대상과 쓰이는 계정(비밀 없음). 모양은 common.js.
 *
 *  · 저장소는 지금 것 그대로 — 장비 = idrac/registry.js(idrac.json), 묶음 = 스캔 대역 idrac/scanRanges.js(idrac-scan-ranges.json). 대역 하나에 계정이 두 벌(Dell · iLO)이라 묶음 id 는 ‘대역id|dell’ · ‘대역id|ilo’.
 *  · 장비 항목은 대역 계정을 **물려받는 것이 아니라 사본을 갖는다**(스캔이 넣는다). 그래서 단계는 그 자리에서 견주어 말한다: 항목의 scanRangeId 대역의 지금 값과 같으면 ‘묶음’, 다르면 ‘대상 전용’.
 *    견주기는 메모리에서만 — 결과(같다 · 다르다)밖에 내지 않는다. 묶음을 바꾸면 사본도 함께 바꾼다(안 바꾸면 다음 스캔까지 옛 값으로 붙는다).
 *  · 엣지가 등록한 서버는 중앙에 계정이 없다 — ‘엣지에서 정함’ 으로 세고(‘계정 없음’ 이 아니다), 여기서 계정을 넣지 않는다.
 *  · ‘확인됨’ 은 지금 값으로 로그인에 성공한 것을 아는 때만: 등록부 파일이 마지막으로 바뀐 뒤에 시작한 수집의 성공, 또는 이 화면이 방금 한 확인(값의 지문 — 이 프로세스의 메모리뿐).
 *  · 로그인은 기존 testServer(저장된 주소 고정 · SSRF 가드)로 **한 번**. 거부되면 다시 하지 않는다(계정 잠금).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { loadRegistryShared, registryLoadError, registryUndoPoint, updateServer, importServers, testServer, isHpeEntry } from '../../idrac/registry.js';
import { listScanRanges, getScanRangeRaw, saveScanRanges, scanRangesLoadError, scanHoldText } from '../../idrac/scanRanges.js';
import { scanSiteOf, hostIpNum } from '../../idrac/scanSite.js';
import { getPollerStatus, pollNow, releaseIdracAuthStop, noteIdracAuthStop } from '../../idrac/poller.js';
import { remoteServersResolved, hostVcByTag, withMappedVc, scanSiteIndex, withScanDatacenter } from '../../insights/analysisServers.js';
import { resolveCollectorByName } from '../../collector/registry.js';
import { hasCollectorServers, collectorServersDropped } from '../../collector/remoteInventory.js';
import { resolvePickedDc } from '../../collector/datacenterMatch.js';
import { listDatacenters, getDatacenterAssign, datacentersLoadError } from '../../datacenter/store.js';
import { isPlaceholderTag } from '../../bmusage/commonTag.js';
import { listAccountsRaw, keyStoreLoadError } from '../../bmusage/onboard/keyStore.js';
import { isAuthFailureText, isPeerRejectText, isUnreadStop } from '../../util/authGuard.js';
import { isSealed } from '../../security/secretVault.js';
import { createYielder } from '../../util/timeSlice.js';
import { passwordInput, nameInput, secretGiven, sameUser, failedLogin } from '../ops.js';
import { fileSealRefusal } from '../own.js';
import { refOf, NO_CORP, SIG, RAW, IDENT, identOf, reachOf, OTHERS_WAIT, HELD_BACK } from './common.js';
import { attemptKey } from '../attemptKey.js';
import { credSig } from '../accounts.js';
import { SEEN, markOf } from '../seen.js';

export const family = 'idrac';
export const kinds = Object.freeze(['idrac']);
export const loadError = () => (registryLoadError() ? { code: 'registry-unreadable', reason: 'iDRAC 등록부(idrac.json)를 읽지 못했습니다.' } : null);
const rangesError = () => (scanRangesLoadError() ? { code: 'scan-ranges-unreadable', reason: 'iDRAC 스캔 대역(idrac-scan-ranges.json)을 읽지 못했습니다.' } : null);

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const lc = (v) => t(v).toLowerCase();
const no = (code, reason, status = 409, extra = {}) => ({ ok: false, code, reason, status, ...extra });
const EDGE_WHY = '그 엣지 포탈이 자기 계정으로 붙습니다';
const CANDIDATES_MAX = 50;
const VENDOR = Object.freeze({ dell: 'Dell iDRAC', hpe: 'HPE iLO', ome: 'OME', '': '' });
const isOme = (s) => s.type === 'ome';
const isDemo = (s) => String(s.id).startsWith('mock-');

/* ── 이름 · 주소 · 열쇠 ───────────────────────────────────────── */

/** 이 프로세스에서만 쓰는 지문 — 밖으로 내지 않는다. */
const SALT = crypto.randomBytes(32);
const mac = (v) => crypto.createHmac('sha256', SALT).update(v).digest('hex');
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 32);
const SAFE = /^[A-Za-z0-9_.:-]{1,190}$/;
const KEPT = /^(?:edge:|idrac:|x\.)/;
/** 등록부 id → ref 에 실을 열쇠. 등록부 id 는 아무 글자나 될 수 있어(한글 · 공백) 주소에 못 싣는 것은 짧은 지문으로 바꾼다. */
const keyOf = (id) => { const s = String(id); return SAFE.test(s) && !KEPT.test(s) ? s : `x.${sha(s)}`; };
/** 엣지 서버의 열쇠 — 등록부 id 와도, 다른 엣지의 같은 id 와도 겹치지 않는다. */
const edgeKeyOf = (s) => { const c = String(s.collectorId || ''); const k = `edge:${c}:${s.id}`; return SAFE.test(k) && /^[^:]+$/.test(c) ? k : `edge:x.${sha(`${c}\n${s.id}`)}`; };
const bare = (id) => t(id, 240).replace(/^idrac:/, '');
/** 화면에 보일 주소 — https 는 떼고 http 는 남긴다. 주소에 적힌 계정(사용자:비밀번호@)은 싣지 않는다. */
function addrText(host) {
  const h = t(host, 2048); const m = /^(https?):\/\//i.exec(h); const rest = m ? h.slice(m[0].length) : h;
  const cut = rest.indexOf('/'); const auth = cut < 0 ? rest : rest.slice(0, cut);
  return `${m && m[1].toLowerCase() === 'http' ? 'http://' : ''}${auth.slice(auth.lastIndexOf('@') + 1)}${cut < 0 ? '' : rest.slice(cut)}`.slice(0, 200);
}
/** 화면이 본 주소 · 계정 이름(저장 때 되돌려 받는다). 너무 길거나 주소에 계정이 적힌 것은 지문으로. */
const expectOf = (s) => { const v = `${t(s.host, 2048)}|${t(s.username)}`; return v.length > 300 || String(s.host).includes('@') ? `h.${mac(v)}` : v; };
const nameOf = (s) => t(s.name) || addrText(s.host) || String(s.id);

/* ── 읽기 재료(비밀이 든 것은 이 파일 밖으로 나가지 않는다) ─────── */

const localAgent = (a) => !a || a === '__local__';
const slotOf = (s) => (isHpeEntry(s) ? 'ilo' : 'dell');
const gidOf = (rid, slot) => `${rid}|${slot}`;
const rawJson = (file) => { try { return JSON.parse(fs.readFileSync(path.join(config.configDir, file), 'utf8')); } catch (e) { return e?.code === 'ENOENT' ? {} : null; } };
/**
 * 등록부가 빈 값으로 연 비밀번호 가운데 파일에는 봉인된 값이 남아 있는 것 — 열쇠가 달라 못 연 것이지 ‘비밀번호 없음’ 이 아니다.
 * 빈 값이 하나도 없으면 파일을 읽지 않는다. 파일을 읽지 못하면 빈 값은 모두 모른다.
 */
function lostEntries(list) {
  if (!list.some((s) => !s.password)) return () => false;
  const j = rawJson('idrac.json'); if (!j) return () => true;
  const ids = new Set((Array.isArray(j.servers) ? j.servers : []).filter((s) => isSealed(s?.password)).map((s) => String(s.id)));
  return (s) => !s.password && ids.has(String(s.id));
}
function rangeMap() {
  if (scanRangesLoadError()) return null;
  const out = new Map(); let j;
  const lost = (id, slot) => { if (j === undefined) j = rawJson('idrac-scan-ranges.json'); if (!j) return true; const e = (j.entries || j.datacenters || j.vcenters || {})[id]; return isSealed(slot === 'ilo' ? e?.ilo?.password : e?.password); };
  for (const { id } of listScanRanges()) {
    const e = getScanRangeRaw(id); if (!e) continue;
    const slot = (k, u, p) => { const username = t(u); const password = typeof p === 'string' ? p : ''; return { username, password, lost: !!username && !password && lost(id, k) }; };
    out.set(id, { id, datacenterId: t(e.datacenterId, 128), service: t(e.service, 128), ranges: (Array.isArray(e.ranges) ? e.ranges : []).map((x) => t(x, 128)).filter(Boolean), agent: localAgent(t(e.agent, 128)) ? '' : t(e.agent, 128), enabled: e.enabled !== false,
      dell: slot('dell', e.username, e.password), ilo: slot('ilo', e.ilo?.username, e.ilo?.password) });
  }
  return out;
}
const usable = (c) => !!c?.username && !!c.password;
const rangeAddr = (r) => (r.ranges.length ? `${r.ranges[0]}${r.ranges.length > 1 ? ` 외 ${r.ranges.length - 1}` : ''}` : '');
const labelOf = (r, slot) => `${r.service || rangeAddr(r) || '(대역 이름 없음)'}${slot === 'ilo' ? ' (iLO)' : ''}`;

/** 법인 — 목록에 있는 id 로만 말한다(대소문자만 다르면 맞춘다). 목록에 없는 법인은 ‘법인에 넣지 않은 대상’ 으로 세고 원래 id 는 따로 싣는다. 목록을 못 읽었으면 적힌 그대로. */
function corpPick(raw, ctx) {
  const v = t(raw, 128); if (!v) return { corp: NO_CORP };
  const id = resolvePickedDc(v, ctx.dcs); if (id) return { corp: id };
  return ctx.dcBad ? { corp: v } : { corp: NO_CORP, corpMissing: v };
}
/** 장비의 법인 — 항목의 법인 → vCenter 의 할당(서비스 태그로 찾은 vCenter 포함) → 그 IP 를 스캔한 대역의 법인. 서버 분석 목록(routes/admin/idracCore.js)과 같은 순서 · 같은 함수다(OME 는 대역으로 찾지 않는다). */
function corpOf(s, ctx) {
  if (t(s.datacenterId, 128)) return corpPick(s.datacenterId, ctx);
  const lean = withMappedVc({ host: s.host, serviceTag: s.serviceTag || s.inv?.system?.serviceTag || '', vcenterId: s.vcenterId || '', datacenterId: '' }, ctx.tagMap);
  const vc = t(lean.vcenterId || lean.mappedVcenterId, 256);
  if (vc && Object.hasOwn(ctx.assign, vc) && ctx.assign[vc]) return corpPick(ctx.assign[vc], ctx);
  return isOme(s) ? { corp: NO_CORP } : corpPick(withScanDatacenter(lean, ctx.site, ctx.assign).datacenterId, ctx);
}

/** 이 화면이 방금 확인한 값(열쇠 → 때 · 값의 지문). 값이 바뀌면 지문이 달라 저절로 버려진다. */
const _seen = new Map(); const SEEN_MAX = 5_000;
const credMac = (s, c = s) => mac(JSON.stringify([s.host, c.username, c.password]));
function noteSeen(s, c, at = Date.now()) { const k = keyOf(s.id); _seen.delete(k); _seen.set(k, { at, fp: credMac(s, c) }); if (_seen.size > SEEN_MAX) _seen.delete(_seen.keys().next().value); }

/** 엣지가 등록한 서버 — 중앙 등록부와 겹치는 것(같은 id · 같은 서비스 태그)은 중앙 줄 하나로. 자리표시 태그(‘None’ 등)로는 같은 장비라 하지 않는다. */
function edgeList(list) {
  const ids = new Set(list.map((s) => String(s.id))); const tags = new Set(list.map((s) => lc(s.serviceTag)).filter((x) => x && !isPlaceholderTag(x)));
  return remoteServersResolved().filter((s) => !ids.has(String(s.id)) && !tags.has(lc(s.serviceTag)));
}
function ctxOf() {
  const list = loadRegistryShared(); const p = getPollerStatus();
  return { list, isLost: lostEntries(list), ranges: rangeMap(), edges: edgeList(list), dcs: listDatacenters(), dcBad: !!datacentersLoadError(), assign: getDatacenterAssign(), tagMap: hostVcByTag(), site: scanSiteIndex(),
    stops: new Map((p.authStops || []).map((x) => [String(x.id), x])), polled: polledOk(p.lastRun), cids: new Map() };
}
/**
 * 최근 수집에서 성공한 장비 → 그 수집이 시작한 때. 수집 결과는 어느 값으로 붙었는지 적지 않는다 — 등록부 파일이 그 수집보다 먼저 마지막으로 바뀌었을 때만 ‘지금 값의 성공’ 이다.
 */
function polledOk(run) {
  const out = new Map(); const at = Number(run?.startedAt || run?.at) || 0; if (!at || !Array.isArray(run.results)) return out;
  let changed; try { changed = fs.statSync(path.join(config.configDir, 'idrac.json')).mtimeMs; } catch { return out; }
  if (changed <= at) for (const r of run.results) if (!r.error && !r.authStopped && !r.eventBusy) out.set(String(r.id), at);
  return out;
}
const collectorOf = (agent, ctx) => { if (!ctx.cids.has(agent)) ctx.cids.set(agent, t(resolveCollectorByName(agent).collector?.id, 128)); return ctx.cids.get(agent); };
/** 엣지 서버가 중앙의 어느 대역에서 나왔는가 — 그 대역을 맡긴 엣지가 보낸 것일 때만(엣지도 자기 대역을 갖는다). */
function edgeRangeOf(s, ctx) { const r = t(s.scanRangeId, 128) ? ctx.ranges?.get(t(s.scanRangeId, 128)) : null; return r?.agent && collectorOf(r.agent, ctx) === String(s.collectorId) ? r : null; }
const edgeSlotOf = (s) => (s.vendor === 'hpe' ? 'ilo' : 'dell');
/** 맡긴 대역에서 엣지가 등록한 서버 수 — 목록을 아직 받지 못했거나 일부만 받았거나 옛 엣지(대역 표시 없음)면 null(모름). */
function edgeCount(r, slot, ctx) {
  const cid = collectorOf(r.agent, ctx); if (!cid || !hasCollectorServers(cid) || collectorServersDropped(cid)) return null;
  const xs = ctx.edges.filter((s) => String(s.collectorId) === cid && !isOme(s)); if (xs.some((s) => s.scanRangeId === undefined)) return null;
  return xs.filter((s) => t(s.scanRangeId, 128) === r.id && edgeSlotOf(s) === slot).length;
}

/* ── 대상 한 줄 ──────────────────────────────────────────────── */

/** 항목의 값이 대역 계정의 사본인가. @returns {{gid:string, group:string, same:boolean, range:object|null, slot:string, unread?:string}} */
function groupOf(s, ctx) {
  const rid = isOme(s) ? '' : t(s.scanRangeId, 128); const slot = slotOf(s); const none = { gid: '', group: '', same: false, range: null, slot };
  if (!rid) return none;
  if (!ctx.ranges) return { ...none, unread: '스캔 대역 목록을 읽지 못해 대역 계정인지 모릅니다' };
  const r = ctx.ranges.get(rid); if (!r) return none;   // 지운 대역 — 값은 이 항목에만 있다
  const c = r[slot]; const at = { gid: gidOf(rid, slot), group: labelOf(r, slot), same: false, range: r, slot };
  if (c.lost) return { ...at, unread: '대역에 저장된 비밀번호를 열지 못해 같은 계정인지 모릅니다' };
  return { ...at, same: usable(c) && !!s.password && c.username === t(s.username) && c.password === s.password };
}
const headOf = (s, ctx, g) => ({ ref: refOf(family, keyOf(s.id)), name: nameOf(s), addr: addrText(s.host), vendor: isOme(s) ? 'ome' : isHpeEntry(s) ? 'hpe' : 'dell', sub: VENDOR[isOme(s) ? 'ome' : isHpeEntry(s) ? 'hpe' : 'dell'], ...corpOf(s, ctx), group: g.group, groupId: g.gid, kind: 'idrac', base: 'idrac', os: '',
  edge: '', enabled: s.enabled !== false, expectAddr: expectOf(s), ...reachOf(!isDemo(s)), [IDENT]: identOf(keyOf(s.id), addrText(s.host), 'direct') });   // 이름은 넣지 않는다 — 스캔이 장비가 알려 준 이름으로 저절로 고친다
function stateOf(s, ctx) {
  const stop = ctx.stops.get(String(s.id)); const seen = _seen.get(keyOf(s.id)); const lastOkAt = Math.max(ctx.polled.get(String(s.id)) || 0, seen && seen.fp === credMac(s) ? seen.at : 0);
  // 함께 가져온 같은 계정을 다른 장비에서 먼저 확인하는 중이거나 그 장비가 거부했다 — 이 장비가 거부한 것이 아니다
  // 거부 뒤에 확인이 통했다 — 계정은 맞지만 정지는 그 값으로 푼다(network.js 와 같은 말)
  if (stop && !isUnreadStop(stop) && lastOkAt > (Number(stop.at) || 0) && Number(stop.at) > 0) return { state: 'stopped', why: '로그인은 되지만 주기 수집이 멈춰 있습니다 — ‘접속 시험’ 이 성공하면 다시 시작합니다', stoppedAt: Number(stop.at), lastOkAt };
  if (stop && !isUnreadStop(stop)) return { state: 'rejected', why: '장비가 로그인을 거부해 주기 수집이 멈췄습니다', stoppedAt: Number(stop.at) || null, lastOkAt };
  if (lastOkAt) return { state: 'ok', why: '', lastOkAt };
  return stop ? { state: 'unknown', why: '로그인 정지 기록을 읽지 못했습니다', lastOkAt } : { state: 'unverified', why: '', lastOkAt };
}
const sigText = (c) => JSON.stringify([t(c.username), c.password]);
function rowOf(s, ctx) {
  const g = groupOf(s, ctx); const head = headOf(s, ctx, g); const line = { level: 'target', who: t(s.username), acct: `idrac-own:${keyOf(s.id)}`, auth: 'password', keyName: '', features: null, lastOkAt: 0, setAt: null };
  if (!s.password) return ctx.isLost(s) ? { ...head, ...line, state: 'unknown', why: '저장된 비밀번호를 열지 못했습니다' } : { ...head, ...line, level: '', acct: '', auth: '', state: 'none', why: '계정 이름만 있고 비밀번호가 없습니다' };
  if (g.unread) return { ...head, ...line, level: '', acct: '', state: 'unknown', why: g.unread };
  const st = stateOf(s, ctx); const differs = !g.same && usable(g.range?.[g.slot]); const raw = credSig(sigText(s));
  return { ...head, ...line, ...(g.same ? { level: 'group', acct: `idrac-range:${g.gid}` } : {}), [SIG]: g.same ? '' : raw, [RAW]: raw, ...st, why: st.why || (differs ? '대역 계정과 다름' : '') };
}
function edgeRowOf(s, ctx) {
  const r = edgeRangeOf(s, ctx); const slot = edgeSlotOf(s); const vendor = isOme(s) ? 'ome' : s.vendor === 'hpe' || s.vendor === 'dell' ? s.vendor : '';   // 옛 엣지는 제조사를 보내지 않는다 — Dell 이라 단정하지 않는다
  return { ref: refOf(family, edgeKeyOf(s)), name: nameOf(s), addr: addrText(s.host), vendor, sub: VENDOR[vendor], ...corpOf(s, ctx), group: r ? labelOf(r, slot) : '', groupId: r ? gidOf(r.id, slot) : '', kind: 'idrac', base: 'idrac', os: '',
    edge: t(s.collectorId, 128), enabled: true, expectAddr: expectOf(s), ...reachOf(false), [IDENT]: identOf(edgeKeyOf(s), addrText(s.host), `edge:${t(s.collectorId, 128)}`), level: '', who: '', acct: '', auth: '', keyName: '', features: null, state: 'edge', why: EDGE_WHY, lastOkAt: 0, setAt: null };
}

/** only — 이 id 들만(가져오기의 대기 하나를 다시 볼 때). */
export async function rows({ only = null } = {}) {
  if (loadError()) return [];
  const ctx = ctxOf(); const pause = createYielder(); const out = [];
  for (const s of ctx.list) { if (only && !only.has(keyOf(s.id))) continue; out.push(rowOf(s, ctx)); await pause(); }
  for (const s of ctx.edges) { if (only && !only.has(edgeKeyOf(s))) continue; out.push(edgeRowOf(s, ctx)); await pause(); }
  return out;
}
/** 그 장비에 지금 저장된 자격의 열쇠 — attemptKey 라 비밀이 없다. */
export function storedKey(id) { const key = bare(id); const s = key && !loadError() ? loadRegistryShared().find((x) => keyOf(x.id) === key) : null; return s?.password ? attemptKey({ auth: 'password', username: s.username, password: s.password }) : null; }

/** 장비 목록을 아직 보내지 않은(또는 일부만 받은) 엣지의 대역 — 그 법인의 iDRAC 칸을 ‘대상 없음’ 이나 전체 수로 읽지 않게 한다. */
export function gaps() {
  if (loadError()) return []; const ctx = ctxOf(); const out = new Map();
  for (const r of ctx.ranges?.values() || []) {
    if (!r.agent || !r.enabled) continue; const cid = collectorOf(r.agent, ctx); if (cid && hasCollectorServers(cid) && !collectorServersDropped(cid)) continue;
    const corp = corpPick(r.datacenterId, ctx).corp; out.set(`${corp}\n${r.agent}`, { corp, kinds: [...kinds], why: `엣지 ${r.agent} 의 장비 목록을 ${cid && hasCollectorServers(cid) ? '일부만' : '아직'} 받${cid && hasCollectorServers(cid) ? '았습니다' : '지 못했습니다'}` });
  }
  return [...out.values()];
}

/* ── 묶음(스캔 대역) ─────────────────────────────────────────── */

const SLOTS = Object.freeze(['dell', 'ilo']);
/** 대역 계정을 지금 쓰는 장비(사본이 같은 것) — 대역마다 등록부를 다시 훑지 않게 한 번에 모은다. all = 그 대역에서 나온 장비 수(자기 계정을 쓰는 것도). */
function membership(ctx) {
  if (!ctx.members) { ctx.members = new Map(); for (const s of ctx.list) { const g = groupOf(s, ctx); if (!g.gid) continue; const m = ctx.members.get(g.gid) || { xs: [], all: 0 }; m.all += 1; if (g.same) m.xs.push(s); ctx.members.set(g.gid, m); } }
  return ctx.members;
}
const membersOf = (gid, ctx) => membership(ctx).get(gid)?.xs || [];
/** 여러 장비가 함께 쓰는 계정의 상태 — 한 대라도 붙었으면 확인됨 · 쓰는 장비가 모두 거부해 멈췄으면 정지. */
function sharedStateOf(c, xs, ctx) {
  if (c.lost) return { state: 'unknown', why: '저장된 비밀번호를 열지 못했습니다' };
  if (!c.password) return { state: 'none', why: '계정 이름만 있고 비밀번호가 없습니다' };
  const st = xs.map((s) => stateOf(s, ctx).state);
  if (st.includes('ok')) return { state: 'ok', why: '' };
  return st.length && st.every((x) => x === 'rejected') ? { state: 'stopped', why: '이 계정을 쓰는 장비가 모두 로그인을 거부했습니다' } : { state: 'unverified', why: '' };
}
/** 이 법인의 스캔 대역에 걸린 계정 — 쓰는 장비가 없어도 보인다. 못 읽으면 null(모름). */
export function groups({ corp = '', base = 'idrac' } = {}) {
  if (base !== 'idrac') return []; if (loadError() || rangesError()) return null;
  const ctx = ctxOf(); if (!ctx.ranges) return null; const out = [];
  for (const r of ctx.ranges.values()) {
    if (corpPick(r.datacenterId, ctx).corp !== corp) continue;
    for (const slot of SLOTS) {
      const c = r[slot]; if (!c.username) continue; const gid = gidOf(r.id, slot);
      out.push({ groupId: gid, group: labelOf(r, slot), os: '', acct: `idrac-range:${gid}`, who: c.username, name: '', auth: 'password', keyName: '', features: null, setAt: null, ...sharedStateOf(c, membersOf(gid, ctx), ctx), [SIG]: usable(c) ? credSig(sigText(c)) : '', [SEEN]: markOf(sigText(c), !!c.lost) });
    }
  }
  return out;
}
/** 고를 수 있는 묶음 — 대역마다 두 벌. targets 는 그 대역에서 나온 장비(자기 계정을 쓰는 것도 든다). */
export function groupChoices({ corp = '', base = 'idrac' } = {}) {
  if (base !== 'idrac') return []; if (loadError() || rangesError()) return null;
  const ctx = ctxOf(); if (!ctx.ranges) return null; const out = [];
  for (const r of ctx.ranges.values()) {
    if (corpPick(r.datacenterId, ctx).corp !== corp) continue;
    for (const slot of SLOTS) {
      const gid = gidOf(r.id, slot); const far = r.agent ? edgeCount(r, slot, ctx) : 0;
      out.push({ groupId: gid, group: labelOf(r, slot), who: r[slot].username, has: !!r[slot].username, targets: far === null ? null : (membership(ctx).get(gid)?.all || 0) + far,
        note: [r.service ? rangeAddr(r) : '', r.agent ? `엣지 ${r.agent} 이 수집` : '', r.enabled ? '' : '스캔 꺼짐'].filter(Boolean).join(' · ') });
    }
  }
  return out;
}

/* ── 대상 하나 ───────────────────────────────────────────────── */

/** 다음 스캔이 이 항목에 대역 계정을 다시 넣을 수 있는 대역 — 스캔은 IP 를 id 로 하는 항목에 자기 계정을 덮어쓴다(중앙이 스캔하고 켜진 대역만). */
function overwriterOf(s, ctx) {
  const ip = hostIpNum(s.host); if (!ctx.ranges || isOme(s) || ip == null || hostIpNum(s.id) !== ip) return null;
  for (const c of scanSiteOf(ip, ctx.site).candidates) { const r = ctx.ranges.get(c.entryId); if (r && !r.agent && r.enabled && usable(r[slotOf(s)])) return r; }
  return null;
}
const overwriteNote = (s, ctx) => { const r = overwriterOf(s, ctx); return r ? `이 장비는 스캔 대역 ‘${labelOf(r, slotOf(s))}’ 안에 있습니다 — 대역 계정으로도 로그인되면 다음 스캔이 대역 계정으로 되돌립니다.` : ''; };
/** 공통 계정(iDRAC)은 적용할 때 값이 항목에 복사된다 — 그 기록(copies)은 지워지지 않아, 지금도 같은 값인지 견주어 말한다. */
function copyNote(s) {
  if (keyStoreLoadError()) return '공통 계정 목록을 읽지 못해 복사한 값인지 모릅니다.';
  const from = listAccountsRaw().filter((a) => a.kind === 'idrac' && a.copies.includes(String(s.id))); if (!from.length) return '';
  const same = from.find((a) => a.password && a.password === s.password && t(a.username) === t(s.username)); const a = same || from[from.length - 1]; const name = a.name || a.username;
  if (same) return `공통 계정 ‘${name}’ 에서 복사한 값입니다 — 공통 계정을 바꿔도 이 장비는 바뀌지 않습니다.`;
  return a.password ? `공통 계정 ‘${name}’ 에서 복사한 적이 있습니다 — 지금 값은 그 계정과 다릅니다.` : `공통 계정 ‘${name}’ 에서 복사한 적이 있습니다 — 그 계정의 값을 알 수 없어 지금도 같은지는 모릅니다.`;
}
const STEP0 = Object.freeze({ who: '', acct: '', auth: '', keyName: '', features: null, use: 'none', state: '', why: '' });
/** 단계 둘 — 1 대상 전용 · 3 묶음(사용자 구분 · 기본 구분의 계정은 아직 이 바탕에서 쓰이지 않는다). */
function stepsOf(row, r, slot, edge) {
  const c = r?.[slot]; const label = r ? labelOf(r, slot) : ''; const one = { n: 1, level: 'target', label: '', ...STEP0 }; const three = { n: 3, level: 'group', label, ...STEP0 };
  if (row.level === 'target') Object.assign(one, { who: row.who, acct: row.acct, auth: row.auth, use: row.state === 'unknown' ? 'issue' : 'used', state: row.state, why: row.why });
  else if (row.state === 'none') Object.assign(one, { state: 'none', why: row.why });
  else if (row.state === 'unknown') Object.assign(one, { who: row.who, use: 'issue', state: 'unknown', why: row.why });
  else if (edge) Object.assign(one, { state: 'edge', why: row.why });
  if (c?.username) {
    Object.assign(three, { who: c.username, acct: `idrac-range:${gidOf(r.id, slot)}`, auth: 'password' });
    if (row.level === 'group') Object.assign(three, { use: 'used', state: row.state, why: row.why });
    else if (edge) Object.assign(three, { use: 'issue', state: 'edge', why: '스캔할 때 이 계정이 엣지로 실려 갑니다 — 엣지에서 지금 쓰는 값은 여기서 모릅니다' });
    else if (row.state === 'none') Object.assign(three, { use: 'issue', why: '이 장비에는 아직 복사되지 않았습니다' });
    else if (row.state === 'unknown' && row.level !== 'target') Object.assign(three, { use: 'issue', state: 'unknown', why: row.why });
    else Object.assign(three, { use: 'hidden' });
  }
  return [one, three];
}
/** 대상 전용 자리의 서명(seen.js) — 등록부의 그 항목. 엣지가 등록한 장비 · 없는 장비는 null(여기서 바꿀 수 없다). */
const seenMark = (s) => markOf(expectOf(s), s.username, s.password ?? null);
export function seen(id) { const key = bare(id); const s = key && !loadError() ? loadRegistryShared().find((x) => keyOf(x.id) === key) : null; return s ? { ref: refOf(family, keyOf(s.id)), mark: seenMark(s) } : null; }
export async function target(id) {
  const key = bare(id); if (!key || loadError()) return null; const ctx = ctxOf(); const s = ctx.list.find((x) => keyOf(x.id) === key);
  if (!s) {
    const e = ctx.edges.find((x) => edgeKeyOf(x) === key); if (!e) return null;
    const row = edgeRowOf(e, ctx); return { ...headPart(row), approved: true, split: false, lines: [row], steps: stepsOf(row, edgeRangeOf(e, ctx), edgeSlotOf(e), true), auths: ['password'], note: `엣지 ${row.edge} 가 등록하고 수집하는 장비입니다 — 계정은 그 엣지 포탈의 iDRAC 등록부에 있고 이 포탈에는 없습니다.` };
  }
  const row = rowOf(s, ctx); const g = groupOf(s, ctx); const steps = stepsOf(row, g.range, g.slot, false);
  if (!ctx.ranges && t(s.scanRangeId)) Object.assign(steps[1], { use: 'issue', state: 'unknown', why: '스캔 대역 목록을 읽지 못했습니다' });
  return { ...headPart(row), approved: true, split: false, lines: [row], steps, auths: ['password'], [SEEN]: seenMark(s), note: [s.password ? copyNote(s) : '', row.level === 'target' ? overwriteNote(s, ctx) : ''].filter(Boolean).join(' ') };
}
const HEAD = Object.freeze(['ref', 'name', 'addr', 'vendor', 'sub', 'corp', 'corpMissing', 'group', 'groupId', 'kind', 'base', 'os', 'edge', 'enabled', 'expectAddr', 'reach', 'canTest']);
const headPart = (row) => Object.fromEntries(HEAD.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));

/* ── 입력 · 로그인 · 쓰기 ─────────────────────────────────────── */

/** 저장할 자격. cur = 지금 값(username · password · lost). 비밀번호 칸을 비우면 계정 이름이 그대로일 때만 저장된 값을 쓴다. */
function credInput(input, cur) {
  const x = input && typeof input === 'object' ? input : {}; const auth = t(x.auth, 16) || 'password';
  if (auth !== 'password') return no('bad-auth', '관리 보드(iDRAC · iLO · OME)에는 비밀번호 방식만 씁니다.', 400);
  const asked = x.username === undefined ? cur.username : t(x.username, 256); let username = asked;
  // 지금 이름 그대로면 글자 규칙을 다시 보지 않는다 — 등록부에는 ‘도메인\계정’ 꼴도 있다(이름을 바꿀 때만 본다)
  if (!asked || asked !== cur.username || t(x.domain)) { const n = nameInput({ auth, os: '', username: asked, domain: x.domain }); if (!n.ok) return n; username = n.username; }
  if (secretGiven(x.password)) { const p = passwordInput(x.password, { username, family, ack: x.ackPassword === true }); return p.ok ? { ok: true, username, password: x.password, changed: true } : p; }
  if (cur.lost) return no('need-secret', '저장된 비밀번호를 열지 못했습니다 — 비밀번호를 다시 넣으세요.', 400);
  if (!cur.password) return no('need-secret', '비밀번호를 입력하세요.', 400);
  if (!sameUser(username, cur.username)) return no('need-secret', '계정 이름이 바뀌면 비밀번호를 다시 넣어야 합니다.', 400);
  return { ok: true, username, password: cur.password, changed: username !== cur.username };
}
/** 그 파일에 지금 키로 새 비밀번호를 적어도 되는가 — 다른 키면 원래 키를 되돌렸을 때 새 값을 열 수 없다(own.js 한 판정). */
const sealIssue = (...files) => { for (const [name, what] of files) { const s = fileSealRefusal(name, what); if (s) return no(s.code, s.reason, s.status); } return null; };
const REG_FILE = Object.freeze(['idrac.json', 'iDRAC 등록부']); const RANGE_FILE = Object.freeze(['idrac-scan-ranges.json', '스캔 대역']);
/** 확인 로그인이 통한 값을 저장했다 — 같은 값으로 멈춰 있던 주기 수집을 푼다(그 값이 맞다는 증거다). */
const release = (s, c) => { try { releaseIdracAuthStop({ id: s.id, host: s.host, username: c.username, password: c.password }); } catch { /* 정지 기록을 못 풀어도 저장 · 시험 결과는 그대로다 */ } };
/** 오류 문구를 짧게 — 주소에 적힌 계정 · 방금 쓴 비밀번호가 섞여 나가지 않게. */
const scrub = (v, secret) => { const s = String(v || '').slice(0, 2_000).replace(/\s+/g, ' ').replace(/\/\/[^\s/@]{1,400}@/g, '//'); return (secret ? s.split(secret).join('***') : s).slice(0, 160); };
/** 그 장비에 한 번 로그인한다(저장하지 않는다). 전력 값이 없는 장비라도 로그인이 됐으면 성공이다. */
async function login(s, c, maySend = null) {
  const at = Date.now(); let r;
  try { r = await testServer({ id: s.id, host: s.host, type: s.type, vendor: s.vendor, serviceTag: s.serviceTag, username: c.username, password: c.password, once: true }, { maySend }); } catch (e) { r = { ok: false, reason: String(e?.message || e) }; }
  const why = String(r?.reason || '');
  if (r?.ok) return { ok: true, kind: 'ok', reason: '', at }; if (r?.withheld) return { ok: false, kind: 'withheld', withheld: true, reason: why };
  const sent = r?.passwordSent ? { passwordSent: true } : {};   // 같은 장비가 다른 포트로 옮겨 준 뒤의 인증서 거부면 비밀번호는 이미 나갔다
  if (isPeerRejectText(why, r?.code)) return { ok: false, kind: 'tls', reason: '장비의 인증서를 신뢰하지 않아 끊었습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.', ...sent };
  if (why.startsWith('전력 정보를 찾을 수 없습니다')) return { ok: true, kind: 'ok', reason: '로그인은 됐습니다 — 이 장비는 전력 값을 주지 않습니다.', at };
  if (why.startsWith('섀시 Power 조회 실패')) return isAuthFailureText(why) ? { ok: false, kind: 'read-failed', reason: '로그인은 됐지만 이 계정의 권한으로 전력 값을 읽지 못했습니다.' } : { ok: true, kind: 'ok', reason: '로그인은 됐습니다 — 전력 값은 읽지 못했습니다.', at };
  if (isAuthFailureText(why)) return { ok: false, kind: 'auth-rejected', reason: '로그인이 거부됐습니다(다시 시도하지 않습니다 — 계정 잠금 방지).' };
  const cause = scrub(why, c.password);
  return { ok: false, kind: 'connect', reason: `접속하지 못했습니다(${cause})`, ...sent };
}
/** 등록부 함수를 부르고 거절 · 던진 오류를 한 모양으로. 시스템 오류 원문(경로)은 싣지 않는다 — 등록부가 만든 한국어 까닭만. */
function put(fn, what) {
  try {
    const r = fn(); if (r?.ok) return r; const why = String(r?.reason || ''); const code = r?.code || 'save-failed';
    return no(code, (why.startsWith('저장 실패(') && !/[가-힣]/.test(why.slice(why.indexOf('):') + 2)) ? '' : scrub(why)) || what, /-unreadable$/.test(code) ? 503 : r?.status || 409);
  } catch (e) {
    const code = String(e?.code || ''); console.warn(`[키볼트] iDRAC 계정 저장 실패: ${t(code || e?.name || 'Error', 60)}`);
    const known = !!e?.refusal || code.startsWith('SECRETS_') || /-unreadable$/.test(code); return no(known ? code || 'save-failed' : 'save-failed', known ? String(e.message).slice(0, 600) : what, known ? 503 : Number(e?.status) || 409);
  }
}
/** 저장 뒤 한 번 읽는다 — 기존 등록부 화면(PUT /idrac/:id)과 같다(행마다 부르지 않는다). */
let poke = () => { pollNow().catch(() => {}); };
export function _setPokeForTest(fn) { const was = poke; poke = fn || was; return was; }
export function _resetForTest() { _seen.clear(); }

const MOVED = '대상의 주소나 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.';
const testBlock = (s) => (isDemo(s) ? '데모 장비라 실제로 붙지 않습니다' : '');
/** 바꿀 장비 — 못 읽음 503 · 엣지가 등록한 것 409 · 없음 404 · 화면과 다름 409. */
function ownOf(id, expectAddr) {
  const err = loadError(); if (err) return no(err.code, err.reason, 503); const key = bare(id); const list = loadRegistryShared(); const s = key ? list.find((x) => keyOf(x.id) === key) : null;
  if (s) return expectAddr === expectOf(s) ? { ok: true, s } : no('moved', MOVED);
  const e = key ? edgeList(list).find((x) => edgeKeyOf(x) === key) : null;
  return e ? no('edge-delegated', `엣지 ${t(e.collectorId, 128)} 가 등록하고 수집하는 장비입니다 — 계정은 그 엣지 포탈의 iDRAC 등록부에서 바꾸세요. 이 포탈에는 넣을 자리가 없습니다.`) : no('not-found', '장비를 찾을 수 없습니다.', 404);
}
/** 확인하는 동안(로그인은 길면 수십 초) 그 항목이 그대로인가. */
const sameEntry = (s) => { const x = loadRegistryShared().find((y) => y.id === s.id); return !!x && expectOf(x) === expectOf(s) && x.password === s.password ? x : null; };

/** probe — 로그인만 해 보고 저장하지 않는다(가져오기의 ‘한 대 먼저’ — 통하면 부르는 쪽이 여러 대를 한 번에 저장하고 seen() 을 부른다). 네 바탕이 같다. */
export async function saveOwn({ id = '', expectAddr = null, input = {}, verify = true, by = '', dryRun = false, probe = false, still = () => null, maySend = null } = {}) {
  void by; const g = ownOf(id, expectAddr); if (!g.ok) return g; const { s } = g; const ctx = ctxOf();
  const c = credInput(input, { username: t(s.username), password: s.password, lost: ctx.isLost(s) }); if (!c.ok) return c;
  const note = overwriteNote(s, ctx); const effect = { uses: 1, ...(note ? { note } : {}) };
  if (!c.changed) return { ok: true, ...(dryRun ? { dry: true } : {}), effect, unchanged: true };
  const si = sealIssue(REG_FILE); if (si) return si; const block = testBlock(s);
  if (verify !== false && block) return no('cannot-verify', `${block} — 확인을 끄고 저장하세요.`);
  if (dryRun) return { ok: true, dry: true, effect };
  let at = 0; if (verify !== false) {
    const r = await login(s, c, maySend); if (r.withheld) return { ...HELD_BACK }; if (!r.ok) return no('verify-failed', `${nameOf(s)} 에 이 계정으로 로그인하지 못해 저장하지 않았습니다 — ${r.reason}`, 409, { verified: failedLogin(nameOf(s), r) });
    at = r.at; const verified = { server: nameOf(s), ok: true }; if (!sameEntry(s)) return no('moved', '확인하는 사이 이 장비가 바뀌었습니다 — 저장하지 않았습니다. 화면을 다시 읽으세요.', 409, { verified });
    if (probe) return { ok: true, probed: true, verified, seen: () => { noteSeen(s, c, at); release(s, c); } };
    const mv = still(); if (mv) return { ...mv, verified };
  }
  const w = put(() => updateServer(s.id, { username: c.username, password: c.password }), '등록부에 저장하지 못했습니다(서버 기록 확인).'); if (!w.ok) return w;
  if (at) { noteSeen(s, c, at); release(s, c); } poke();
  return { ok: true, effect, ...(at ? { verified: { server: nameOf(s), ok: true } } : { unverified: true }), ...(note ? { note } : {}) };
}
/** 여러 장비를 한 번에(키볼트 가져오기) — 판정은 saveOwn 과 같고(먼저 로그인하지 않는다) 등록부는 한 번만 쓴다. 한 대라도 등록부가 받지 않으면 되돌리고 거절한다.
 *  수집은 done 에서 깨운다 — 뒤의 저장처(키볼트)가 실패해 되돌린 값이 먼저 나가지 않게. */
export function bulk() {
  const err = loadError(); if (err) return no(err.code, err.reason, 503); const ctx = ctxOf(); const byKey = new Map(ctx.list.map((s) => [keyOf(s.id), s])); let seal;
  const at = ({ id, expectAddr, input }) => {
    const s = byKey.get(bare(id)); if (!s) { const g = ownOf(id, expectAddr); return g.ok ? no('moved', MOVED) : g; } if (expectAddr !== expectOf(s)) return no('moved', MOVED);
    const c = credInput(input, { username: t(s.username), password: s.password, lost: ctx.isLost(s) }); if (!c.ok) return c;
    if (c.changed && seal === undefined) seal = sealIssue(REG_FILE); return (c.changed && seal) || { ok: true, s, c };
  };
  return {
    ok: true, judge: (it) => { const j = at(it); return j.ok ? { ok: true, note: overwriteNote(j.s, ctx) } : j; },
    commit: (items) => {
      const list = []; for (const it of items) { const j = at(it); if (!j.ok) return { ...j, id: it.id }; if (j.c.changed) list.push({ id: j.s.id, username: j.c.username, password: j.c.password }); }
      if (!list.length) return { ok: true, undo: () => ({ ok: true }), done: () => {} };
      const point = put(() => ({ ok: true, back: registryUndoPoint() }), '등록부를 읽지 못해 저장하지 않았습니다(서버 기록 확인).'); if (!point.ok) return point;
      const undo = () => { const u = put(() => { point.back(); return { ok: true }; }, '등록부를 되돌리지 못했습니다(서버 기록 확인).'); return u.ok ? u : { ...u, left: ['iDRAC 등록부'] }; };
      const w = put(() => importServers(list, 'merge'), '등록부에 저장하지 못했습니다(서버 기록 확인).'); if (!w.ok) { const u = undo(); return { ...w, ...(u.ok ? {} : { left: u.left }) }; }
      if (w.skipped?.length) { const x = w.skipped[0]; const u = undo(); return no('registry-refused', `등록부가 받지 않아 저장하지 않았습니다 — ${scrub(x.reason)}`, 409, { id: x.id, ...(u.ok ? {} : { left: u.left }) }); }
      return { ok: true, undo, done: () => poke() };
    },
  };
}
/** 전용 계정 지우기 — 등록부는 계정 없는 항목을 받지 않는다. 이 장비가 나온 대역에 계정이 있으면 그 값을 넣어 묶음 계정을 쓰게 하고, 없으면 거절한다. */
export async function removeOwn({ id = '', expectAddr = null, by = '', dryRun = false } = {}) {
  void by; const g = ownOf(id, expectAddr); if (!g.ok) return g; const { s } = g; const ctx = ctxOf();
  if (t(s.scanRangeId) && !isOme(s) && !ctx.ranges) return no('scan-ranges-unreadable', `${rangesError()?.reason || '스캔 대역을 읽지 못했습니다.'} 돌아갈 대역 계정을 몰라 지우지 않았습니다.`, 503);
  const at = groupOf(s, ctx); if (at.same) return no('no-own', '이 장비에는 전용 계정이 없습니다 — 스캔 대역의 계정을 씁니다.', 404);
  const c = at.range?.[at.slot]; if (c?.lost) return no('scan-ranges-unreadable', '대역에 저장된 비밀번호를 열지 못해 지우지 않았습니다.', 503);
  if (!usable(c)) return no('need-account', '돌아갈 스캔 대역 계정이 없습니다 — iDRAC 등록부는 계정 없는 장비를 받지 않아 지우지 않았습니다. 다른 계정으로 바꾸거나 iDRAC 등록부에서 장비를 지우세요.');
  const effect = { uses: 1, after: 'inherited', note: `스캔 대역 ‘${at.group}’ 의 계정(${c.username})을 씁니다 — 로그인해 보지는 않았습니다.` }; const si = sealIssue(REG_FILE); if (si) return si;
  if (dryRun) return { ok: true, dry: true, effect };
  const w = put(() => updateServer(s.id, { username: c.username, password: c.password }), '등록부에 저장하지 못했습니다(서버 기록 확인).'); if (!w.ok) return w;
  poke(); return { ok: true, effect, unverified: true, note: effect.note };
}

/** 묶음 id → 대역과 벌. 대역 저장 함수는 모르는 id 를 받으면 **새 대역을 만든다** — 실재를 먼저 본다. */
function groupAt(groupId, base) {
  if (base && base !== 'idrac') return no('bad-kind', '이 구분에는 스캔 대역 묶음이 없습니다.', 400);
  const err = loadError() || rangesError(); if (err) return no(err.code, err.reason, 503);
  const v = t(groupId, 200); const cut = v.lastIndexOf('|'); const slot = v.slice(cut + 1); const ctx = ctxOf(); const r = cut > 0 && SLOTS.includes(slot) ? ctx.ranges?.get(v.slice(0, cut)) : null;
  return r ? { ok: true, r, slot, ctx, gid: gidOf(r.id, slot), c: r[slot] } : no('not-found', '스캔 대역을 찾을 수 없습니다.', 404);
}
const slotSig = (r, slot) => JSON.stringify([r.datacenterId, r.agent, r.ranges, r[slot].username, r[slot].password]);
/** 그 벌의 계정 칸만 바꾸는 저장 — 비밀번호를 함께 실어 ‘계정이 바뀌면 저장된 비밀번호를 버린다’ 규칙에 걸리지 않게 한다. */
const slotBody = (r, slot, c) => ({ id: r.id, datacenterId: r.datacenterId, ...(slot === 'ilo' ? (c.username ? { iloUsername: c.username, iloPassword: c.password } : { iloClear: true }) : { username: c.username, password: c.password }) });
const deliverNote = (r) => (r.agent ? `엣지 ${r.agent} 가 맡은 대역입니다 — 새 계정은 다음 스캔 때 그 엣지로 실려 가고, 그때까지 엣지에 등록된 장비는 지금 값으로 붙습니다.${r.enabled ? '' : ' 이 대역의 스캔이 꺼져 있어 켜거나 직접 돌려야 실려 갑니다.'}` : r.enabled ? '' : '이 대역의 스캔은 꺼져 있습니다.');

/** 묶음 계정 — 대역의 그 벌과, 지금 그 값을 쓰는 장비 항목(사본)을 함께 바꾼다. 붙을 수 있는 장비가 있으면 한 대에 먼저 로그인한다(끌 수 없다). */
export async function saveGroup({ groupId = '', base = 'idrac', input = {}, verifyId = '', by = '', dryRun = false, still = () => null, maySend = null, skip = null, wait = false } = {}) {
  void by; const g = groupAt(groupId, base); if (!g.ok) return g; const { r, slot, ctx, gid } = g; const c = credInput(input, g.c); if (!c.ok) return c;
  const members = membersOf(gid, ctx); const far = r.agent ? edgeCount(r, slot, ctx) : 0; const deliver = deliverNote(r); const label = labelOf(r, slot);
  const effect = { uses: far === null ? null : members.length + far, ...(deliver ? { note: deliver } : {}) };
  if (!c.changed) return { ok: true, ...(dryRun ? { dry: true } : {}), effect, unchanged: true };
  const si = sealIssue(RANGE_FILE, ...(members.length ? [REG_FILE] : [])); if (si) return si;
  const near = members.filter((s) => !testBlock(s)); const able = near.filter((s) => !skip?.has(refOf(family, keyOf(s.id))));   // skip — 다른 대기가 기다리는 장비(가져오기만 넘긴다)
  if (wait && near.length && !able.length) return no('only-others', OTHERS_WAIT, 409, { effect }); const pick = verifyId ? able.find((s) => keyOf(s.id) === bare(verifyId)) : null;
  if (able.length && !pick) {
    const sorted = [...able.filter((s) => stateOf(s, ctx).state === 'ok'), ...able.filter((s) => stateOf(s, ctx).state !== 'ok')];   // 지금 붙는 장비를 앞에
    return no('need-verify', verifyId ? '고른 장비는 이 대역의 계정을 쓰지 않습니다 — 아래에서 다시 고르세요.' : `‘${label}’ 의 계정을 쓰는 장비 ${able.length}대 중 한 대를 골라 먼저 로그인해 보세요(저장 전 확인).`, 409, { candidates: sorted.slice(0, CANDIDATES_MAX).map((s) => ({ id: refOf(family, keyOf(s.id)), name: nameOf(s) })), effect });
  }
  const blind = pick ? '' : r.agent ? '이 포탈이 직접 붙을 수 있는 장비가 없어 확인하지 못했습니다.' : '이 대역의 계정을 쓰는 장비가 아직 없어 확인하지 못했습니다.';
  if (dryRun) return { ok: true, dry: true, effect, ...(blind ? { unverified: true } : {}) };
  let at = 0; let now = members; if (pick) {
    const v = await login(pick, c, maySend); if (v.withheld) return { ...HELD_BACK }; if (!v.ok) return no('verify-failed', `${nameOf(pick)} 에 이 계정으로 로그인하지 못해 저장하지 않았습니다 — ${v.reason}`, 409, { verified: failedLogin(nameOf(pick), v) });
    // 확인하는 사이 대역이 바뀌었으면 덮지 않는다. 장비는 지금 다시 고른다(그 사이 자기 계정을 받은 장비를 덮지 않게).
    at = v.at; const g2 = groupAt(gid, base); if (!g2.ok || slotSig(g2.r, slot) !== slotSig(r, slot)) return no('moved', '확인하는 사이 이 대역이 바뀌었습니다 — 저장하지 않았습니다. 화면을 다시 읽으세요.'); now = membersOf(gid, g2.ctx);
  }
  const mv = still(); if (mv) return { ...mv, ...(at ? { verified: { server: nameOf(pick), ok: true } } : {}) };
  const w = put(() => saveScanRanges(slotBody(r, slot, c)), '스캔 대역에 저장하지 못했습니다(서버 기록 확인).'); if (!w.ok) return w;
  let kept = 0; if (now.length) {
    const m = put(() => importServers(now.map((s) => ({ id: s.id, username: c.username, password: c.password })), 'merge'), '장비 항목에 저장하지 못했습니다(서버 기록 확인).');
    if (!m.ok) {   // 대역만 바뀐 채 두면 장비는 옛 값으로 붙는다 — 대역을 되돌린다
      const back = put(() => saveScanRanges(slotBody(r, slot, g.c)), '');
      return no(m.code, back.ok ? `${m.reason} 스캔 대역도 되돌려 바뀐 것이 없습니다.` : `${m.reason} 스캔 대역은 새 계정으로 바뀐 채 되돌리지 못했습니다 — 다시 저장하세요.`, m.status);
    }
    kept = Array.isArray(m.skipped) ? m.skipped.length : 0; poke();
  }
  if (at) { noteSeen(pick, c, at); release(pick, c); } const changed = now.length - kept;
  const note = [blind, deliver, kept ? `장비 ${kept}대는 등록부가 받지 않아 지금 값 그대로입니다.` : ''].filter(Boolean).join(' ');
  return { ok: true, effect: { ...effect, uses: far === null ? null : changed + far }, changed, ...(at ? { verified: { server: nameOf(pick), ok: true } } : { unverified: true }), ...(note ? { note } : {}) };
}
/** 대역의 그 벌에 지금 든 값이 이 값 그대로인가(서버 안에서만 — targets.groupHolds). */
export function groupHolds({ groupId, base = 'idrac', input = {} } = {}) { const g = groupAt(groupId, base); return g.ok && g.c?.username && g.c.password && g.c.username === t(input.username) && g.c.password === input.password ? { id: '' } : null; }
/** 묶음 계정 지우기 — 대역의 그 벌만 비운다. 장비 항목은 사본을 갖고 있어 수집은 이어진다(그때부터 ‘장비 전용’ 이다). */
export async function removeGroup({ groupId = '', base = 'idrac', by = '', dryRun = false } = {}) {
  void by; const g = groupAt(groupId, base); if (!g.ok) return g; const { r, slot, ctx, gid } = g; if (!g.c.username) return no('no-account', '이 대역에는 계정이 걸려 있지 않습니다.', 404);
  const n = membersOf(gid, ctx).length; const far = r.agent ? edgeCount(r, slot, ctx) : 0; const hold = scanHoldText({ username: slot === 'dell' ? '' : r.dell.username, password: slot === 'dell' ? '' : r.dell.password, ilo: slot === 'ilo' ? null : { username: r.ilo.username, password: r.ilo.password } });
  const effect = { uses: far === null ? null : n + far, note: `${n ? `이 계정을 쓰던 장비 ${n}대는 지금 값을 그대로 갖고 있어 수집은 이어집니다(‘장비 전용’ 으로 보입니다). ` : ''}${r.agent ? `엣지 ${r.agent} 에 등록된 장비의 값은 바뀌지 않습니다. ` : ''}새 계정 ${hold}.` };
  if (dryRun) return { ok: true, dry: true, effect };
  const w = put(() => saveScanRanges(slotBody(r, slot, { username: '', password: '' })), '스캔 대역에 저장하지 못했습니다(서버 기록 확인).'); return w.ok ? { ok: true, effect } : w;
}

/** 저장된 값으로 한 번 로그인. 성공하면 같은 값으로 멈춰 있던 주기 수집을 풀고(그 값이 맞다는 증거다), 거부되면 정지로 적는다 — 적지 않으면 다음 주기가 같은 값을 한 번 더 보낸다. */
export async function test(id, { by = '', maySend = null } = {}) {
  void by; const err = loadError(); if (err) return no(err.code, err.reason, 503); const key = bare(id); const list = loadRegistryShared(); const s = key ? list.find((x) => keyOf(x.id) === key) : null;
  if (!s) { const e = key ? edgeList(list).find((x) => edgeKeyOf(x) === key) : null; return e ? no('cannot-verify', `엣지 ${t(e.collectorId, 128)} 가 수집하는 장비라 이 포탈에서 붙어 볼 수 없습니다 — 그 엣지 포탈에서 시험하세요.`) : no('not-found', '장비를 찾을 수 없습니다.', 404); }
  const block = testBlock(s); if (block) return no('cannot-verify', `${block}.`);
  if (!s.password) return lostEntries(list)(s) ? no('secret-unreadable', '저장된 비밀번호를 열지 못했습니다 — 비밀번호를 다시 넣으세요.', 503) : no('no-account', '저장된 비밀번호가 없습니다.');
  const r = await login(s, s, maySend); if (r.withheld) return r; if (r.ok) { noteSeen(s, s, r.at); release(s, s); } else if (r.kind === 'auth-rejected') { try { noteIdracAuthStop(s, r.reason); } catch { /* 못 적어도 시험 결과는 그대로다 */ } }
  return { ok: r.ok, kind: r.kind, reason: r.reason, account: t(s.username), who: t(s.username), ...(r.passwordSent ? { passwordSent: true } : {}) };
}
