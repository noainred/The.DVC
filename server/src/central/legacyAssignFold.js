/**
 * central/legacyAssignFold.js — 옛 '엣지별 IP 배정'(agent-assignments.json)을 iDRAC 스캔 대역으로 옮긴다(v3.128.0 — iDRAC 법인 전환 5-4 · 결정 I7).
 *
 *  왜: 배정은 스캔 때마다 계정을 엣지로 내려보내는 두 번째 길이다. 대역으로 합치면 다른 대역과 같은 절차 가(한 번 넘겨주고 중앙에서 지움)로 법인 관리가 된다.
 *  - 새 배정 · 수정 · 가져오기는 닫혔다(routes/admin/horizonAssign.js). 남은 배정은 옮길 때까지 예전대로 엣지가 받아 간다 — 업그레이드만으로 스캔이 멈추지 않게.
 *  - 같은 엣지에 같은 대역(IP 집합)이 이미 있으면 새로 만들지 않고 배정만 지운다. 그 대역에 iDRAC 비밀번호가 없으면 배정의 계정으로 채운다(같은 엣지 · 같은 주소라 접속처가 바뀌지 않는다).
 *  - 법인은 엣지에 정해 둔 값 하나면 그것, 아니면 관리자가 고른다.
 *  순서: 대역 저장 → 배정 지움. 그 사이에 멈춰도 다음에 다시 하면 '이미 있는 대역' 으로 보고 배정만 지운다.
 */
import crypto from 'node:crypto';
import { loadAssignments, assignmentsLoadError, assignmentsWriteRefusal, removeAssignments, assignRanges } from './assignments.js';
import { scanRangesLoadError, scanRangesWriteRefusal, listScanRanges, updateScanRangeEntries } from '../idrac/scanRanges.js';
import { sameCoverage, scanCoverage } from '../idrac/iprange.js';
import { rangeAgentAliases, realDc, presetCorpsOf } from './idracCorp.js';
import { corpMaps } from './vcPrep.js';
import { idracScanStatus } from '../idrac/scanPoller.js';
import { numOrNull } from '../util/numOrNull.js';
import { capStr } from '../util/capStr.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();

function unreadable() {
  if (assignmentsLoadError()) return { ok: false, code: 'registry-unreadable', reason: '옛 엣지별 배정(agent-assignments.json)을 읽지 못했습니다.' };
  if (scanRangesLoadError()) return { ok: false, code: 'registry-unreadable', reason: 'iDRAC 스캔 대역(idrac-scan-ranges.json)을 읽지 못했습니다.' };
  return null;
}

/** 남은 배정마다 옮길 계획(비밀 없음). picks = { 엣지 이름(소문자): 고른 법인 id }. */
export function planFold(picks = {}) {
  const bad = unreadable(); if (bad) return bad;
  const { edgeCorpUnread } = corpMaps(); const entries = listScanRanges();
  const rows = loadAssignments().map((a) => {
    const agent = String(a.agent); const names = new Set([agent, ...rangeAgentAliases(agent)].map(lc)); const ranges = assignRanges(a.ips); const cov = scanCoverage(ranges);
    const presets = [...new Set([...names].flatMap(presetCorpsOf))];
    const pick = Object.hasOwn(picks, lc(agent)) ? realDc(picks[lc(agent)]) : '';
    const owned = (e) => (e.managedBy === 'corp' ? names.has(lc(e.corpAgent)) : names.has(lc(e.agent)));
    const same = entries.find((e) => owned(e) && sameCoverage(e.ranges, ranges)) || null;
    const corp = same ? same.datacenterId : pick || (presets.length === 1 ? presets[0] : '');
    let block = '';
    if (edgeCorpUnread) block = '엣지에 정해 둔 법인을 읽지 못했습니다 — 다시 시도하세요.';
    else if (!cov.n) block = '스캔할 주소가 없습니다 — 필요 없으면 이 배정을 지우세요.';
    else if (!corp) block = '법인을 정하세요.';
    else if (!same && presets.length && !presets.some((p) => lc(p) === lc(corp))) block = '이 엣지에 정해 둔 법인과 다릅니다.';
    else if (same && a.enabled !== false && same.enabled === false) block = '같은 대역이 꺼진 채로 있습니다 — 옮기면 스캔이 멈춥니다. 그 대역을 켜거나, 스캔하지 않을 것이면 이 배정을 지우세요.';
    const fill = !!same && a.enabled !== false && same.managedBy !== 'corp' && !same.handover && !same.hasPassword && !!a.password;
    return { agent, ranges: ranges.slice(0, 30), rangeCount: ranges.length, ips: cov.n, enabled: a.enabled !== false, hasPassword: !!a.password, presets, corp, corpFixed: !!same || presets.length === 1, block,
      action: same ? 'merge' : 'create', ...(same ? { rangeId: same.id, rangeName: capStr(same.service || same.ranges[0] || same.id, 80), fill } : {}) };
  });
  let intervalMs = null; try { intervalMs = numOrNull(idracScanStatus().intervalMs); } catch { /* 모름 */ }
  return { ok: true, rows, intervalMs };   // intervalMs 0 = 중앙 주기 스캔이 꺼져 있어 옮긴 대역이 저절로 스캔되지 않는다
}

/** 고른 배정을 옮긴다. agents = 엣지 이름들. */
export function foldAssignments(agents, picks = {}, { now = Date.now() } = {}) {
  const p = planFold(picks); if (!p.ok) return p;
  const refusal = assignmentsWriteRefusal() || scanRangesWriteRefusal(); if (refusal) return { ok: false, code: 'write-failed', reason: refusal.reason };
  const want = new Map(agents.map((a) => [lc(a), String(a)])); const raw = new Map(loadAssignments().map((a) => [lc(a.agent), a]));
  const due = p.rows.filter((r) => want.has(lc(r.agent))); const skipped = due.filter((r) => r.block).map((r) => ({ agent: r.agent, reason: r.block }));
  for (const [k, a] of want) if (!raw.has(k)) skipped.push({ agent: a, reason: '이미 없는 배정입니다.' });
  const work = due.filter((r) => !r.block);
  if (!work.length) return { ok: true, moved: [], skipped };
  const err = updateScanRangeEntries((entries) => {
    for (const w of work) {
      const a = raw.get(lc(w.agent)); const cred = { username: String(a.username || ''), password: String(a.password || '') };
      if (w.action === 'merge') { if (w.fill) entries[w.rangeId] = { ...entries[w.rangeId], ...cred, updatedAt: now }; continue; }
      entries[crypto.randomUUID()] = { datacenterId: w.corp, service: '', ranges: assignRanges(a.ips), ...cred, ilo: { username: '', password: '' }, agent: w.agent, dispatch: 'poll', enabled: w.enabled, mode: 'merge', updatedAt: now, lastRun: null };
    }
  });
  if (err) return { ok: false, code: 'write-failed', reason: `대역을 저장하지 못해 옮기지 않았습니다: ${capStr(err, 120)}` };
  const del = removeAssignments(work.map((w) => w.agent));
  if (!del.ok) return { ok: false, code: 'write-failed', reason: `대역은 만들었지만 옛 배정을 지우지 못했습니다(${capStr(del.reason, 120)}) — 다시 누르면 배정만 지웁니다.` };
  return { ok: true, moved: work.map((w) => ({ agent: w.agent, corp: w.corp, action: w.action, fill: !!w.fill, ranges: w.rangeCount, hasPassword: w.hasPassword })), skipped };
}
