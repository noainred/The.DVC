/**
 * central/idracCorp.js — iDRAC 스캔 대역을 '법인 관리' 로 바꾸는 절차 가(이미 엣지가 스캔하는 대역 · v3.125.0 · 5-2).
 *
 *  - 넘겨주기는 엣지가 대역 요약을 올린 **응답**에 싣는다(개별 토큰 엣지만 · 한 번만 — '보냄' 을 먼저 저장하고 싣는다). 저장하지 못하면 보내지 않는다.
 *  - 엣지 저장 회신 + 엣지 자기 스캔 성공(central/idracHandover.js judgeFirstScan)이 확인되면 한 번의 쓰기로 표지를 붙이고 Dell · iLO 계정과 비밀번호를 지운다.
 *  - 법인 관리 항목의 대역 · 서비스 · 켜짐 · 등록 방식은 엣지 요약을 따라간다(주인 = 법인). 법인(datacenterId)은 중앙이 주인이라 바꾸지 않는다.
 */
import crypto from 'node:crypto';
import { scanRangesLoadError, getScanRangeRaw, updateScanRangeEntries, listScanRanges } from '../idrac/scanRanges.js';
import { sameCoverage, scanCoverage, intervalOverlap } from '../idrac/iprange.js';
import { loadAssignments, assignmentsLoadError, assignRanges } from './assignments.js';
import { listEdgeIdracRanges, listSharedEdgeIdracRanges, compareIdracRanges } from './edgeIdracRanges.js';
import { handoverPhase, judgeFirstScan, firstScanDeadlineMs, knownEmpty } from './idracHandover.js';
import { localCollectorAgent, corpMaps } from './vcPrep.js';
import { resolveCollectorByName } from '../collector/registry.js';
import { resolvePickedDc } from '../collector/datacenterMatch.js';
import { listDatacenters } from '../datacenter/store.js';
import { capStr } from '../util/capStr.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();
const NO_CREDS = { username: '', password: '', ilo: { username: '', password: '' } };
export const passwordsOf = (e) => (e?.password ? 1 : 0) + (e?.ilo?.password ? 1 : 0);
export const accountsOf = (e) => (e?.username && e?.password ? 1 : 0) + (e?.ilo?.username && e?.ilo?.password ? 1 : 0);

/** 중앙 대역의 '스캔 주체' 이름이 가리킬 수 있는 엣지 이름들(수집 서버 id · 표시 이름) — 표시 이름이 겹치면 잇지 않는다. */
export function rangeAgentAliases(agent) {
  try {
    const c = resolveCollectorByName(agent).collector; if (!c) return [];
    return [c.id, ...(c.name && resolveCollectorByName(c.name).collector?.id === c.id ? [c.name] : [])].map(String);
  } catch { return []; }
}

/** 이 엣지에 남은 옛 IP 배정이 그 주소와 겹치면 막는 사유(없으면 '') — 배정이 남으면 스캔마다 중앙 계정이 내려가 '중앙에 계정 없음' 이 거짓이 되고, 엣지 등록부의 법인 계정을 덮는다(5-4 반증 3). */
function legacyBlocker() {
  let rows = null;
  return (agent, iv) => {
    if (assignmentsLoadError()) return '옛 엣지별 IP 배정을 읽지 못했습니다 — 서비스 점검의 설정 파일을 확인하세요.';
    rows ??= loadAssignments().map((a) => ({ names: new Set([a.agent, ...rangeAgentAliases(a.agent)].map(lc)), iv: scanCoverage(assignRanges(a.ips)).iv }));
    const mine = new Set([agent, ...rangeAgentAliases(agent)].map(lc));
    return rows.some((r) => [...mine].some((n) => r.names.has(n)) && intervalOverlap(iv || [], r.iv) > 0) ? '이 엣지에 같은 주소의 옛 IP 배정이 남아 있습니다 — ‘에이전트 작업’ 에서 먼저 스캔 대역으로 옮기거나 지우세요.' : '';
  };
}

/** 지금의 대조(조회 라우트와 전환 판정이 함께 쓴다). */
export function currentRangeCompare(now = Date.now(), opts = {}) {
  const { edgeCorp, edgeCorpUnread } = corpMaps();
  return compareIdracRanges({ central: listScanRanges(), edges: listEdgeIdracRanges(), shared: listSharedEdgeIdracRanges(), now,
    localAgent: localCollectorAgent(), aliasesOf: rangeAgentAliases, edgeCorp, edgeCorpUnread, legacyOf: legacyBlocker(), ...opts });
}

const unreadable = () => (scanRangesLoadError() ? { ok: false, code: 'registry-unreadable', reason: 'iDRAC 스캔 대역(idrac-scan-ranges.json)을 읽지 못해 바꾸지 않았습니다.' } : null);

/**
 * 전환 미리 보기 · 실행. 실행은 넘겨주기를 '대기' 로 올릴 뿐이고 스캔 · 비밀번호는 그대로다.
 * @param {string[]} ids @param {{dryRun?:boolean, expect?:Record<string,string>, by?:string, now?:number}} o expect = 미리 본 { id: 담당 엣지 }
 */
export function convertRanges(ids, { dryRun = false, expect = null, by = '', now = Date.now() } = {}) {
  const bad = unreadable(); if (bad) return bad;
  const rows = new Map(currentRangeCompare(now).rows.filter((r) => r.central).map((r) => [r.central.id, r]));
  const plan = []; const skipped = [];
  for (const id of [...new Set(ids.map(String))].slice(0, 500)) {
    const r = rows.get(id); const raw = getScanRangeRaw(id);
    if (!r || !raw) { skipped.push({ id, name: '', reason: '중앙 스캔 대역에 없는 항목입니다.' }); continue; }
    const name = capStr(raw.service || (raw.ranges || [])[0] || id, 80);
    if (!r.convertible) { skipped.push({ id, name, reason: r.convertBlock || '전환할 수 없는 상태입니다.' }); continue; }
    if (expect && lc(expect[id]) !== lc(r.handAgent)) { skipped.push({ id, name, reason: '미리 본 뒤 담당 엣지가 바뀌었습니다 — 다시 미리 보기를 하세요.' }); continue; }
    plan.push({ id, name, datacenterId: raw.datacenterId || '', agent: r.handAgent, ranges: (raw.ranges || []).slice(0, 30), rangeCount: (raw.ranges || []).length, accounts: accountsOf(raw), passwords: passwordsOf(raw),
      edgeVersion: r.handVersion || '', edgeIntervalMs: r.handIntervalMs ?? null, edgeHas: r.handEdge || '' });
  }
  const totals = { accounts: plan.reduce((a, p) => a + p.accounts, 0), passwords: plan.reduce((a, p) => a + p.passwords, 0) };
  if (dryRun || !plan.length) return { ok: true, dryRun: !!dryRun, plan, skipped, totals, started: [] };
  const err = updateScanRangeEntries((entries) => {
    for (const p of plan) entries[p.id] = { ...entries[p.id], handover: { state: 'queued', reqId: crypto.randomUUID(), agent: p.agent, at: now, by: capStr(by, 64), ...(knownEmpty(entries[p.id].lastRun) ? { wasEmpty: true } : {}) } };
  });
  if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}` };
  return { ok: true, dryRun: false, plan, skipped, totals, started: plan };
}

/**
 * 이 엣지에 넘겨줄 것을 꺼낸다 — '보냄' 을 **먼저 저장한 뒤** 돌려준다(응답을 잃어도 다시 보내지 않는다). 비밀이 든 값이라 로그 · 기록에 싣지 말 것.
 */
export function takeHandovers(agent, now = Date.now()) {
  if (scanRangesLoadError()) return [];
  const due = listScanRanges().filter((e) => e.handover && lc(e.handover.agent) === lc(agent) && handoverPhase(e.handover, now)?.phase === 'queued').slice(0, 50);
  if (!due.length) return [];
  // 중앙에 지금 있는 모든 항목 번호 — 엣지가 '살아 있는 다른 항목의 자리' 와 '없어진 항목의 옛 사본' 을 가른다. 너무 많으면 싣지 않는다(모름 — 엣지는 남의 자리를 건드리지 않는다).
  const all = listScanRanges(); const ids = all.length <= 5000 ? all.map((x) => x.id) : null;
  const out = [];
  const err = updateScanRangeEntries((entries) => {
    for (const d of due) {
      const e = entries[d.id];
      entries[d.id] = { ...e, handover: { ...e.handover, state: 'sent', sentAt: now } };
      out.push({ reqId: e.handover.reqId, id: d.id, datacenterId: e.datacenterId || '', service: e.service || '', ranges: [...(e.ranges || [])], mode: e.mode || 'merge',
        username: e.username || '', password: e.password || '', iloUsername: e.ilo?.username || '', iloPassword: e.ilo?.password || '', ...(ids ? { ids } : {}) });
    }
  });
  return err ? [] : out;
}

/** 엣지의 저장 회신 반영. @returns {{ok:boolean, accepted:object[], ignored:number}} */
export function ackHandovers(agent, results, { now = Date.now(), intervalMs = null } = {}) {
  const bad = unreadable(); if (bad) return { ...bad, accepted: [], ignored: 0 };
  const byReq = new Map(listScanRanges().filter((e) => e.handover?.reqId && lc(e.handover.agent) === lc(agent)).map((e) => [e.handover.reqId, e]));
  const hit = []; let ignored = 0;
  for (const r of (Array.isArray(results) ? results : []).slice(0, 50)) {
    const e = r && typeof r === 'object' ? byReq.get(r.reqId) : null;
    // 보낸 것에 대한 회신만 — 이미 받은 회신이 다시 오면 그대로 둔다(같은 답). 늦은 회신(15분 뒤)도 사실이므로 받는다.
    if (!e || e.handover.state !== 'sent') { ignored += 1; continue; }
    byReq.delete(r.reqId);
    const edgeId = typeof r.edgeId === 'string' && r.edgeId && r.edgeId.length <= 128 ? r.edgeId : '';
    if (r.ok === true && edgeId) hit.push({ id: e.id, h: { ...e.handover, state: 'saved', savedAt: now, edgeId, existing: r.existing === true, filled: r.filled === 1 || r.filled === 2 ? r.filled : 0, deadline: now + firstScanDeadlineMs(intervalMs) }, ok: true, e });
    else hit.push({ id: e.id, h: { ...e.handover, state: 'failed', reason: `엣지가 저장하지 못했습니다 — ${capStr(typeof r.reason === 'string' ? r.reason : '사유 모름', 200)}` }, ok: false, e });
  }
  if (!hit.length) return { ok: true, accepted: [], ignored };
  const err = updateScanRangeEntries((entries) => { for (const x of hit) if (entries[x.id]) entries[x.id] = { ...entries[x.id], handover: x.h }; });
  if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}`, accepted: [], ignored };
  return { ok: true, ignored, accepted: hit.map((x) => ({ id: x.id, name: x.e.service || (x.e.ranges || [])[0] || x.id, ok: x.ok, existing: !!x.h.existing, filled: x.h.filled || 0, reason: x.h.reason || '' })) };
}

/** 법인 관리 항목이 엣지 요약을 따라갈 칸(다를 때만). 잘린 목록 · 못 쓰는 조각만 있는 항목은 대역을 바꾸지 않는다. */
function corpPatch(e, it) {
  const p = {};
  if (!it.rangesTruncated && it.ranges.length && !(sameCoverage(e.ranges, it.ranges) && (e.ranges || []).length === it.ranges.length)) p.ranges = [...it.ranges];
  if ((e.service || '') !== it.service) p.service = it.service;
  if ((e.enabled !== false) !== it.enabled) p.enabled = it.enabled;
  if ((e.mode || 'merge') !== it.mode) p.mode = it.mode;
  const l = it.last;
  if (l && !(e.lastRun?.fromEdge && l.stamp === e.lastRun.stamp)) p.lastRun = { at: l.at, stamp: l.stamp, fromEdge: true, agent: e.corpAgent || e.agent || '', found: l.found, authFailed: l.authFailed, authSkipped: l.authSkipped || 0, ...(l.own || l.ownFailed ? { ownPassword: (l.own || 0) + (l.ownFailed || 0), ownPasswordSkipped: l.own || 0, ownPasswordFailed: l.ownFailed || 0 } : {}), ...(l.state === 'stopped' ? { stopped: true } : {}), error: l.state === 'fail' ? '엣지 스캔 실패(사유는 법인 포탈에서 확인)' : null };
  return Object.keys(p).length ? p : null;
}

/**
 * 엣지 요약을 받을 때마다: ① 첫 스캔이 확인된 항목을 법인 관리로 마친다 ② 이미 법인 관리인 항목을 요약에 맞춘다. 다를 때만 쓴다.
 * @returns {{ok:boolean, finished:object[], changed:object[]}}
 */
export function syncRangesFromEdge(agent, now = Date.now()) {
  const none = { ok: true, finished: [], changed: [] };
  const bad = unreadable(); if (bad) return { ...bad, finished: [], changed: [] };
  const mine = listScanRanges().filter((e) => (e.managedBy === 'corp' && lc(e.corpAgent) === lc(agent)) || (e.handover?.state === 'saved' && lc(e.handover.agent) === lc(agent)));
  if (!mine.length) return none;
  const rec = listEdgeIdracRanges().find((x) => lc(x.agent) === lc(agent));
  if (!rec || rec.unreadable || rec.listed === false) return none;
  const items = new Map(rec.items.map((it) => [it.id, it]));
  const finished = []; const changed = [];
  for (const e of mine) {
    if (e.managedBy === 'corp') {
      const it = items.get(e.corpRangeId); const p = it ? corpPatch(e, it) : null;
      if (p) changed.push({ id: e.id, patch: p, name: e.service || e.id, before: { ranges: e.ranges, service: e.service, enabled: e.enabled, mode: e.mode } });
    } else if (handoverPhase(e.handover, now)?.phase === 'saved') {
      const it = items.get(e.handover.edgeId);
      if (judgeFirstScan(e, it, rec.recvAt).ok) { const raw = getScanRangeRaw(e.id); finished.push({ id: e.id, name: e.service || (e.ranges || [])[0] || e.id, datacenterId: e.datacenterId, agent: rec.agent, edgeId: e.handover.edgeId, by: e.handover.by || '', found: it.last.found, passwords: passwordsOf(raw), accounts: accountsOf(raw), lastRun: corpPatch({ ...e, corpAgent: rec.agent, lastRun: null }, it).lastRun }); }
    }
  }
  if (!finished.length && !changed.length) return none;
  const err = updateScanRangeEntries((entries) => {
    for (const f of finished) { const { handover: _h, ...e } = entries[f.id]; entries[f.id] = { ...e, ...NO_CREDS, managedBy: 'corp', corpAgent: f.agent, corpRangeId: f.edgeId, corpAt: now, updatedAt: now, lastRun: f.lastRun }; }
    for (const c of changed) entries[c.id] = { ...entries[c.id], ...c.patch };
  });
  if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}`, finished: [], changed: [] };
  return { ok: true, finished, changed };
}

/*
 * ── v3.127(5-3): 엣지가 스스로 등록한 대역 → 중앙 '법인 관리' 항목. 법인은 그 엣지에 정해 둔 값(vCenter 와 같은 값 — 결정 I3) 하나일 때만 자동으로 만든다.
 *    없거나 둘 이상이면 '승인 대기' 로 남고 관리자가 법인을 정해 승인한다. 발견된 서버는 따로 승인하지 않는다(I4). 중앙 항목에는 계정이 없다. ──
 */
export const CORP_RANGE_MAX = 5000;   // 중앙 대역 항목 수가 이보다 많으면 자동으로 더 만들지 않는다(승인도 거절)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 법인 id(대소문자 무시) → 지금 목록의 실제 id. 없으면 ''. */
export function realDc(id) { try { return resolvePickedDc(id, listDatacenters()) || ''; } catch { return ''; } }
/** 엣지에 정해 둔 법인들의 실제 id(없으면 빈 배열). */
export function presetCorpsOf(agent) { return [...(corpMaps().edgeCorp.get(lc(agent)) || [])].map(realDc).filter(Boolean); }

/** 요약 항목들 → 법인 관리 항목으로 한 번에 저장. picks = [{ item, agent, datacenterId, by }] */
function addCorpEntries(picks, now) {
  if (!picks.length) return { ok: true, added: [] };
  const room = CORP_RANGE_MAX - listScanRanges().length;
  if (room <= 0) return { ok: false, code: 'full', reason: `중앙 스캔 대역이 상한(${CORP_RANGE_MAX}개)에 닿아 더 만들지 않았습니다.`, added: [] };
  const added = [];
  const err = updateScanRangeEntries((entries) => {
    for (const { item: it, agent, datacenterId, by } of picks.slice(0, room)) {
      // 엣지 번호를 그대로 쓴다 — 서버의 스캔 대역 번호와 이어진다. 이미 쓰는 번호면 새 번호(남의 항목을 덮지 않는다).
      const id = UUID.test(it.id) && !Object.hasOwn(entries, it.id) ? it.id : crypto.randomUUID();
      const base = { datacenterId, service: '', ranges: [], ...NO_CREDS, agent, dispatch: 'poll', enabled: it.enabled, mode: it.mode, lastRun: null, managedBy: 'corp', corpAgent: agent, corpRangeId: it.id, corpAt: now, corpBy: by, corpNew: true, updatedAt: now };   // corpNew = 엣지가 스스로 등록한 대역(중앙에 있던 적이 없다)
      entries[id] = { ...base, ...(corpPatch(base, it) || {}) };
      added.push({ id, name: it.service || it.ranges[0] || it.id, agent, datacenterId, ranges: it.ranges.length });
    }
  });
  if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}`, added: [] };
  return { ok: true, added, ...(picks.length > added.length ? { left: picks.length - added.length } : {}) };
}

/** 요약을 받은 뒤: 법인이 하나로 정해진 엣지의 '승인 대기' 대역을 바로 법인 관리로 만든다. 정해 둔 법인이 바뀌었으면 자동으로 만든 항목의 법인도 따라간다. */
export function autoAddRanges(agent, now = Date.now()) {
  const none = { ok: true, added: [], moved: [] };
  const bad = unreadable(); if (bad) return { ...bad, added: [], moved: [] };
  if (corpMaps().edgeCorpUnread) return none;   // 못 읽은 동안은 만들지도 옮기지도 않는다(다음 요약 때 다시)
  const preset = presetCorpsOf(agent); if (preset.length !== 1) return none;
  const rec = listEdgeIdracRanges().find((x) => lc(x.agent) === lc(agent)); if (!rec || rec.unreadable || rec.listed === false) return none;
  const items = new Map(rec.items.map((it) => [it.id, it]));
  const wait = currentRangeCompare(now, { maxRows: Infinity }).rows.filter((r) => r.state === 'edge-only' && r.approvable && lc(r.edge[0].agent) === lc(agent));
  const moved = listScanRanges().filter((e) => e.managedBy === 'corp' && e.corpBy === 'preset' && lc(e.corpAgent) === lc(agent) && lc(e.datacenterId) !== lc(preset[0])).map((e) => ({ id: e.id, name: e.service || e.ranges[0] || e.id, from: e.datacenterId, to: preset[0] }));
  if (moved.length) {
    const err = updateScanRangeEntries((entries) => { for (const m of moved) entries[m.id] = { ...entries[m.id], datacenterId: m.to, updatedAt: now }; });
    if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}`, added: [], moved: [] };
  }
  const r = addCorpEntries(wait.map((x) => ({ item: items.get(x.edge[0].id), agent: rec.agent, datacenterId: preset[0], by: 'preset' })).filter((p) => p.item), now);
  return { ...r, moved };
}

/**
 * 승인 — 관리자가 법인을 정한다. 이미 관리자가 승인한 항목이면 법인만 고친다(엣지에 정해 둔 법인으로 만든 항목은 엣지 쪽 값을 고친다).
 * @returns {{ok:boolean, code?:string, reason?:string, id?:string, name?:string, agent?:string, from?:string, datacenterId?:string, created?:boolean}}
 */
export function approveRange(agent, rangeId, { datacenterId = '', now = Date.now() } = {}) {
  const bad = unreadable(); if (bad) return bad;
  const dc = realDc(datacenterId);
  if (!dc) return { ok: false, code: 'bad-datacenter', reason: datacenterId ? '없는 법인입니다.' : '법인을 정하세요.' };
  if (corpMaps().edgeCorpUnread) return { ok: false, code: 'registry-unreadable', reason: '엣지에 정해 둔 법인(엣지별 기본값 · 수집 서버 · 법인 목록)을 읽지 못해 승인하지 않았습니다 — 다시 시도하세요.' };
  const preset = presetCorpsOf(agent);
  if (preset.length && !preset.some((p) => lc(p) === lc(dc))) return { ok: false, code: 'preset-corp', reason: '이 엣지에 정해 둔 법인과 다릅니다 — 정해 둔 법인 가운데서 고르거나 엣지의 법인을 먼저 고치세요.' };
  const cur = listScanRanges().find((e) => e.managedBy === 'corp' && lc(e.corpAgent) === lc(agent) && e.corpRangeId === rangeId);
  if (cur) {
    if (preset.length === 1 && cur.corpBy === 'preset') return { ok: false, code: 'preset-corp', reason: '엣지에 정해 둔 법인을 따르는 대역입니다 — 엣지의 법인을 고치세요.' };
    const from = cur.datacenterId;
    if (from !== dc) { const err = updateScanRangeEntries((entries) => { entries[cur.id] = { ...entries[cur.id], datacenterId: dc, corpBy: 'admin', updatedAt: now }; }); if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}` }; }
    return { ok: true, id: cur.id, name: cur.service || cur.ranges[0] || cur.id, agent: cur.corpAgent, from, datacenterId: dc, created: false };
  }
  const row = currentRangeCompare(now, { maxRows: Infinity }).rows.find((r) => r.state === 'edge-only' && lc(r.edge[0].agent) === lc(agent) && r.edge[0].id === rangeId);
  if (!row) return { ok: false, code: 'not-pending', reason: '승인 대기인 대역이 아닙니다 — 목록을 다시 읽으세요.' };
  if (row.flags.includes('local-unknown')) return { ok: false, code: 'local-unknown', reason: '중앙의 로컬 수집 프로세스 설정을 읽지 못했습니다 — 다시 시도하세요.' };
  if (!row.approvable) return { ok: false, code: 'no-ips', reason: '스캔할 주소가 없는 대역입니다.' };
  const rec = listEdgeIdracRanges().find((x) => lc(x.agent) === lc(agent)); const item = rec?.items.find((it) => it.id === rangeId);
  if (!item) return { ok: false, code: 'not-pending', reason: '승인 대기인 대역이 아닙니다 — 목록을 다시 읽으세요.' };
  const r = addCorpEntries([{ item, agent: rec.agent, datacenterId: dc, by: preset.length === 1 ? 'preset' : 'admin' }], now);
  if (!r.ok) return r;
  return { ok: true, ...r.added[0], from: '', created: true };
}

/** '법인에서 삭제됨' 을 확인하고 중앙 항목을 지운다 — 지우기 직전에 다시 대조한다. 그 엣지의 요약 기록 자체가 없을 때(걷어낸 엣지)도 지울 수 있다. 서버 이력은 그대로다. */
export function removeDeletedRange(id, now = Date.now()) {
  const bad = unreadable(); if (bad) return bad;
  const row = currentRangeCompare(now, { maxRows: Infinity }).rows.find((r) => r.central?.id === id);
  if (!row) return { ok: false, code: 'not-found', reason: '없는 항목입니다.' };
  if (row.state !== 'corp-deleted' && !(row.state === 'corp' && row.flags.includes('no-summary'))) return { ok: false, code: 'not-deleted', reason: '법인에서 삭제된 대역이 아닙니다 — 목록을 다시 읽으세요.' };
  const e = getScanRangeRaw(id);
  const err = updateScanRangeEntries((entries) => { delete entries[id]; });
  if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}` };
  return { ok: true, removed: { id, name: e.service || (e.ranges || [])[0] || id, agent: e.corpAgent || '', datacenterId: e.datacenterId || '' } };
}

/** 엣지에 돌려줄 '중앙에서 본 내 대역' — 그 엣지가 올린 대역만(다른 엣지 · 계정 정보 없음). siteOf(중앙 항목 id, 법인) → 데이터센터 이름 | '' | null(못 읽음). */
export function rangeCentralView(agent, { now = Date.now(), siteOf = () => '' } = {}) {
  let names = new Map(); try { names = new Map(listDatacenters().map((d) => [lc(d.id), String(d.name || d.id)])); } catch { names = new Map(); }
  const out = [];
  for (const r of currentRangeCompare(now, { maxRows: Infinity }).rows) {
    const mine = r.edge.filter((e) => lc(e.agent) === lc(agent)); if (!mine.length) continue;
    const own = r.state === 'corp';
    for (const e of mine) {
      if (out.length >= 500) return out;
      const site = own ? siteOf(r.central.id, r.central.datacenterId) : '';
      out.push({ id: e.id, state: own ? 'corp' : r.state === 'edge-only' ? 'pending' : r.state === 'switching' ? 'switching' : 'central',
        ...(own ? { corp: capStr(names.get(lc(r.central.datacenterId)) || r.central.datacenterId, 80), site: site == null ? null : capStr(site, 80) } : {}) });
    }
  }
  return out;
}

/** 진행 중인 전환 취소 — 중앙 스캔 · 비밀번호는 그대로다. 이미 엣지에 저장된 사본은 엣지에 남는다(화면이 알린다). */
export function cancelHandover(id, now = Date.now()) {
  const bad = unreadable(); if (bad) return bad;
  const e = getScanRangeRaw(id);
  if (!e) return { ok: false, code: 'not-found', reason: '없는 항목입니다.' };
  if (!handoverPhase(e.handover, now)?.active) return { ok: false, code: 'not-switching', reason: '전환 중인 대역이 아닙니다.' };
  const err = updateScanRangeEntries((entries) => { entries[e.id] = { ...entries[e.id], handover: { ...entries[e.id].handover, state: 'failed', reason: '관리자가 전환을 취소했습니다' } }; });
  if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}` };
  return { ok: true, canceled: { id: e.id, name: e.service || (e.ranges || [])[0] || e.id, agent: e.handover.agent || '' } };
}

/** 중앙 관리로 되돌림 — 표지만 뗀다. 중앙이 다시 스캔하려면 계정을 다시 입력한다(그 전까지 스캔은 엣지가 자기 대역으로 계속한다). */
export function revertRange(id) {
  const bad = unreadable(); if (bad) return bad;
  const e = getScanRangeRaw(id);
  if (!e) return { ok: false, code: 'not-found', reason: '없는 항목입니다.' };
  if (e.managedBy !== 'corp') return { ok: false, code: 'not-corp', reason: '법인 관리 항목이 아닙니다.' };
  const err = updateScanRangeEntries((entries) => { const { managedBy: _m, corpAgent: _a, corpRangeId: _r, corpAt: _t, corpBy: _b, corpSwitchedAt: _s, corpFrom, ...rest } = entries[e.id]; entries[e.id] = { ...rest, ...(corpFrom === 'direct' ? { agent: '' } : {}), updatedAt: Date.now() }; });
  if (err) return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}` };
  return { ok: true, reverted: { id: e.id, name: e.service || (e.ranges || [])[0] || e.id, agent: e.corpAgent || '', direct: e.corpFrom === 'direct' } };
}
