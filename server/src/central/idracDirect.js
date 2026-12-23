/**
 * central/idracDirect.js — 중앙이 직접 스캔하는 iDRAC 대역을 '법인 관리' 로 바꾸는 절차 나(v3.128.0 — iDRAC 법인 전환 5-4 · 결정 I6 · docs/design/corp-federation-idrac).
 *
 *  1) 법인 포탈에서 같은 대역을 등록한다(계정은 법인이 넣는다 — 중앙 계정을 넘기지 않는다) → 대조 '양쪽 등록 — 전환 준비'.
 *  2) 엣지 스캔이 끝나면 **서비스 태그**로 중앙 수집분과 나란히 센다. 한쪽만 0 · 낡음 · 모름이면 막는다. 엣지가 실제로 수집한 서버가 있어야 한다(스캔만으로는 부족하다).
 *  3) 전환: 이력 연결 저장 → 대역 표지 + 계정 지움 → 중앙 등록부에서 이 대역이 등록한 서버 지움(서버별 계정 포함). 도중에 실패하면 되돌린다.
 *  4) 되돌리기는 절차 가와 같다(central/idracCorp.js revertRange — 계정은 다시 넣는다).
 *  하나씩 등록한 서버(대역 스캔이 아닌 등록)는 건드리지 않고 수로 알린다.
 *  일괄 변경이 난수로 바꾼 서버는 비밀번호가 서버마다 달라, 엣지가 그 값을 모르면 전환한 뒤 아무도 수집하지 못한다. 엣지가 지금도 수집하고 있는 것이 확인되지 않은 서버를 이름으로 알린다(randOnly —
 *    값은 일괄 변경의 기록에 남아 있어 잃지는 않는다). 엣지의 옛 수집 기록은 근거가 아니다 — 바꾸기 전의 것일 수 있다.
 */
import { createHash } from 'node:crypto';
import { scanRangesLoadError, scanRangesWriteRefusal, listScanRanges, getScanRangeRaw, updateScanRangeEntries, scannedAsIs } from '../idrac/scanRanges.js';
import { loadRegistryShared, registryLoadError, registryFileRefusal, removeServersBatch, PW_BY_ROTATE } from '../idrac/registry.js';
import { getInventory } from '../idrac/invCache.js';
import { scanCoverage } from '../idrac/iprange.js';
import { hostIpNum } from '../idrac/scanSite.js';
import { saveHistoryLinks, historyLinksWriteRefusal, historyLinksSnapshot, restoreHistoryLinks } from '../idrac/historyLinks.js';
import { remoteServersOf, collectorServersDropped } from '../collector/remoteInventory.js';
import { resolveCollectorByName } from '../collector/registry.js';
import { isPlaceholderTag } from '../bmusage/commonTag.js';
import { EDGE_RANGE_STALE_MS } from './edgeIdracRanges.js';
import { currentRangeCompare, convertRanges, accountsOf, passwordsOf } from './idracCorp.js';
import { knownEmpty } from './idracHandover.js';
import { capStr } from '../util/capStr.js';

const lc = (s) => String(s ?? '').trim().toLowerCase();
const tagOf = (s) => { const t = lc(s); return t && !isPlaceholderTag(t) ? t : ''; };
const NAMES_MAX = 20;

/**
 * 이 대역의 스캔이 등록한 서버(scoped — 전환하면 지운다)와, 주소는 대역 안이지만 이 대역의 등록이라고 말할 수 없는 서버(manual — 남기고 이름을 보인다).
 *   scoped 는 등록에 이 대역의 번호가 있고 법인이 같을 때만이다. 번호 없는 등록(하나씩 · IP 목록 등록 · 옛 등록)은 스캔이 한 것인지 알 수 없고, 사람이 다른 법인으로 옮긴 서버는 이 전환의 것이 아니다.
 *   지금 없는 대역의 번호가 붙은 등록은 '번호 없음' 과 같다(liveRangeIds). 지금 있는 다른 대역의 서버와 번호 없는 다른 법인의 서버(사설 주소는 법인마다 겹친다)는 세지 않는다.
 */
export function centralServersOf(entry, registry, liveRangeIds = new Set()) {
  const iv = scanCoverage(entry.ranges).iv; const corp = lc(entry.datacenterId);
  const scoped = []; const manual = [];
  for (const s of registry) {
    if (!s || s.type === 'ome') continue;
    const mine = s.scanRangeId === entry.id; const sc = lc(s.datacenterId);
    if (mine && (sc ? sc === corp : !s.vcenterId)) { scoped.push(s); continue; }
    if (!mine && ((s.scanRangeId && liveRangeIds.has(s.scanRangeId)) || (sc && sc !== corp))) continue;
    const n = hostIpNum(s.host);
    if (mine || (n != null && iv.some(([x, y]) => n >= x && n <= y))) manual.push(s);
  }
  return { scoped, manual };
}

/**
 * 서비스 태그로 두 목록을 맞춘다(순수). 태그가 없거나 자리표시 · 한쪽에서 겹치면 '태그 모름' 이다 — 주소로 맞춰 넣지 않는다.
 * @param {Array<{tag:string,name:string,rand?:boolean}>} c 중앙(rand = 일괄 변경이 바꾼 비밀번호) @param {Array<{tag:string,name:string,ok?:boolean,live?:boolean}>} e 엣지(ok = 엣지가 값을 수집했다 · live = 지금도 수집하고 있다)
 */
export function matchByTag(c, e) {
  const index = (l) => { const n = new Map(); for (const x of l) { const t = tagOf(x.tag); if (t) n.set(t, n.has(t) ? null : x); } return n; };
  const cm = index(c); const em = index(e);
  const known = (m) => [...m].filter(([, x]) => x);
  const both = known(cm).filter(([t]) => em.get(t)); const cOnly = known(cm).filter(([t]) => !em.has(t)); const eOnly = known(em).filter(([t]) => !cm.has(t));
  const nm = (l) => l.slice(0, NAMES_MAX).map((x) => capStr(x.name || x.tag, 80)); const names = (l) => nm(l.map(([, x]) => x));
  const idle = both.filter(([t]) => !em.get(t).ok); const cUnknown = c.filter((x) => !cm.get(tagOf(x.tag)) || em.get(tagOf(x.tag)) === null);
  const rand = c.filter((x) => x.rand && !(cm.get(tagOf(x.tag)) && em.get(tagOf(x.tag))?.live));
  return { foundOnly: idle.length, foundOnlyNames: names(idle), centralUnknown: cUnknown.length, centralUnknownNames: nm(cUnknown), ...(rand.length ? { randOnly: rand.length, randOnlyNames: nm(rand) } : {}),
    // 미리 본 것과 실행하는 것이 같은가 — 지워질 서버와, 그 가운데 엣지가 수집한다고 확인되지 않은 서버(난수로 바꾼 것은 따로)의 목록
    seen: createHash('sha256').update(JSON.stringify([c.map((x) => x.id).sort(), [...cOnly, ...idle].map(([, x]) => x.id).concat(cUnknown.map((x) => x.id)).sort(), ...(rand.length ? [rand.map((x) => x.id).sort()] : [])])).digest('hex').slice(0, 24),
     central: c.length, edge: e.length, both: both.length, collected: both.filter(([t]) => em.get(t).ok).length,
    centralOnly: cOnly.length, centralOnlyNames: names(cOnly), edgeOnly: eOnly.length, edgeOnlyNames: names(eOnly),
    unknown: c.length + e.length - 2 * both.length - cOnly.length - eOnly.length };
}

/** 수 판정(순수) — 통과면 ''. empty = 중앙 마지막 스캔이 '서버 없음' 을 온전히 확인했다 · found = 엣지 스캔이 찾은 수. */
export function countBlock(m, { empty = false, found = null, hasAccount = true } = {}) {
  if ((m.central === 0) !== (m.edge === 0)) return `서버 수가 한쪽만 0 입니다(중앙 ${m.central}대 · 엣지 ${m.edge}대).${m.central === 0 && !hasAccount ? ' 중앙이 이 대역을 스캔하지 않을 것이면 이 중앙 항목을 지우세요 — 엣지의 대역이 다음 보고 때 법인 관리(법인이 정해져 있지 않으면 승인 대기)로 올라옵니다.' : ''}`;
  if (m.central === 0) return empty && found === 0 ? '' : '양쪽 모두 서버가 0대입니다 — 중앙과 엣지 스캔이 모두 정상으로 0대일 때만 전환합니다. 중앙에서 이 대역을 지금의 주소 · 계정으로 한 번 스캔한 뒤 다시 보세요.';
  if (!m.both) return '서비스 태그가 같은 서버가 하나도 없습니다 — 같은 망인지 확인하세요.';
  if (!m.collected) return '엣지가 이 서버들을 아직 수집하지 않았습니다(발견만 됨) — 수집이 한 번 끝난 뒤 전환하세요.';
  return '';
}

/** 대조 한 행(중앙 직접 · 양쪽 등록)의 수 대조 + 전환 가능 여부. */
function checkRow(r, entry, registry, now, live) {
  const { scoped, manual } = centralServersOf(entry, registry, live);
  const base = { manual: manual.length, manualNames: manual.slice(0, NAMES_MAX).map((s) => capStr(s.name || s.id, 80)) };
  const col = resolveCollectorByName(r.direct.agent).collector;
  const got = col ? remoteServersOf(col.id) : null;
  const why = !col ? '엣지가 수집 서버 목록에 없습니다 — 엣지가 수집한 서버를 받아 올 수 없습니다.'
    : !got || got.at == null ? '엣지가 수집한 서버 목록을 아직 받지 못했습니다.'
      : Math.abs(now - got.at) > EDGE_RANGE_STALE_MS ? '엣지가 수집한 서버 목록이 오래됐습니다 — 엣지 통신을 확인하세요.' : '';
  const central = scoped.map((s) => ({ tag: s.serviceTag || getInventory(String(s.id))?.system?.serviceTag || '', name: s.name || s.id, id: String(s.id), rand: s.pwBy === PW_BY_ROTATE }));
  if (why) return { counts: { ...base, central: central.length, edge: null }, block: r.direct.block || why, scoped };
  const edge = got.servers.filter((s) => s.scanRangeId === r.direct.rangeId).map((s) => ({ tag: s.serviceTag || s.inv?.system?.serviceTag || '', name: s.name || s.id, ok: !!(s.inv || s.sensors), live: s.sensors?.t > 0 && Math.abs(now - s.sensors.t) <= EDGE_RANGE_STALE_MS }));
  const m = matchByTag(central, edge);
  const dropped = collectorServersDropped(col.id) || 0;   // 상한 · 형식으로 받지 못한 서버 — '엣지에 없음' 으로 단정하지 않게 수를 함께 준다
  return { counts: { ...base, ...m, ...(dropped ? { edgeDropped: dropped } : {}) }, block: r.direct.block || countBlock(m, { empty: scannedAsIs(entry) && knownEmpty(entry.lastRun), found: r.direct.found, hasAccount: accountsOf(entry) > 0 }), scoped };
}

/** 대조 행에 절차 나의 수 대조를 붙인다(행을 고친다). 등록부를 못 읽었으면 '모름' 으로 막는다. */
export function decorateDirect(rows, now = Date.now()) {
  const due = rows.filter((r) => r.direct); if (!due.length) return rows;
  const registry = loadRegistryShared(); const bad = registryLoadError(); const live = new Set(listScanRanges().map((e) => e.id));
  for (const r of due) {
    const entry = getScanRangeRaw(r.central.id); if (!entry) continue;
    const c = bad ? { counts: null, block: '중앙 iDRAC 등록부를 읽지 못했습니다.' } : checkRow(r, entry, registry, now, live);
    r.convertible = !c.block; if (c.block) r.convertBlock = c.block; else r.handAgent = r.direct.agent;
    if (c.counts) r.counts = c.counts;
  }
  return rows;
}

/** 절차 나 미리 보기 · 실행. expect = 미리 본 { id: 담당 엣지 } · seen = 미리 본 { id: counts.seen }(지워질 서버와 확인 안 된 서버가 그대로인가 — 실행에는 꼭 있어야 한다). */
export function switchDirect(ids, { dryRun = false, expect = null, seen = null, now = Date.now() } = {}) {
  if (scanRangesLoadError()) return { ok: false, code: 'registry-unreadable', reason: 'iDRAC 스캔 대역(idrac-scan-ranges.json)을 읽지 못해 바꾸지 않았습니다.' };
  if (registryLoadError()) return { ok: false, code: 'registry-unreadable', reason: 'iDRAC 등록부(idrac.json)를 읽지 못해 바꾸지 않았습니다.' };
  const registry = loadRegistryShared(); const live = new Set(listScanRanges().map((e) => e.id));
  const rows = new Map(currentRangeCompare(now, { maxRows: Infinity }).rows.filter((r) => r.direct).map((r) => [r.central.id, r]));
  const plan = []; const skipped = []; const work = [];
  for (const id of [...new Set(ids.map(String))].slice(0, 500)) {
    const r = rows.get(id); const e = getScanRangeRaw(id); const name = e ? capStr(e.service || (e.ranges || [])[0] || id, 80) : '';
    if (!r || !e) { skipped.push({ id, name, reason: '엣지에 같은 대역이 등록되어 있지 않습니다.' }); continue; }
    const c = checkRow(r, e, registry, now, live);
    if (c.block) { skipped.push({ id, name, reason: c.block }); continue; }
    if (expect && lc(expect[id]) !== lc(r.direct.agent)) { skipped.push({ id, name, reason: '미리 본 뒤 담당 엣지가 바뀌었습니다 — 다시 미리 보기를 하세요.' }); continue; }
    if (!dryRun && seen?.[id] !== c.counts.seen) { skipped.push({ id, name, reason: '미리 본 뒤 서버 목록이 바뀌었습니다 — 다시 미리 보기를 하세요.' }); continue; }
    plan.push({ id, name, kind: 'direct', datacenterId: e.datacenterId || '', agent: r.direct.agent, ranges: (e.ranges || []).slice(0, 30), rangeCount: (e.ranges || []).length, accounts: accountsOf(e), passwords: passwordsOf(e),
      serverAccounts: c.scoped.filter((s) => s.password).length, counts: c.counts, edgeVersion: r.direct.ver, edgeIntervalMs: r.direct.intervalMs });
    work.push({ id, rangeId: r.direct.rangeId, agent: r.direct.agent, servers: c.scoped });
  }
  const totals = { accounts: 0, passwords: plan.reduce((a, p) => a + p.passwords, 0), servers: plan.reduce((a, p) => a + p.counts.central, 0) };
  if (dryRun || !plan.length) return { ok: true, dryRun: !!dryRun, plan, skipped, totals, started: [] };
  const refusal = scanRangesWriteRefusal() || registryFileRefusal() || historyLinksWriteRefusal();
  if (refusal) return { ok: false, code: 'write-failed', reason: refusal.reason };
  const links0 = historyLinksSnapshot();
  for (const w of work) {
    const err = saveHistoryLinks(w.servers.map((s) => ({ tag: s.serviceTag || getInventory(String(s.id))?.system?.serviceTag || '', id: s.id })), { agent: w.agent, now });
    if (err) { restoreHistoryLinks(links0); return { ok: false, code: 'write-failed', reason: `서버 이력 연결을 저장하지 못해 바꾸지 않았습니다: ${capStr(err, 120)}` }; }
  }
  const before = new Map(work.map((w) => [w.id, getScanRangeRaw(w.id)]));
  const err = updateScanRangeEntries((entries) => {
    for (const w of work) {
      const { handover: _h, corpNew: _n, ...e } = entries[w.id];
      entries[w.id] = { ...e, username: '', password: '', ilo: { username: '', password: '' }, agent: w.agent, managedBy: 'corp', corpAgent: w.agent, corpRangeId: w.rangeId, corpFrom: 'direct', corpAt: now, corpSwitchedAt: now, updatedAt: now };
    }
  });
  if (err) { restoreHistoryLinks(links0); return { ok: false, code: 'write-failed', reason: `저장 실패: ${capStr(err, 120)}` }; }
  // 표지를 먼저 붙여 중앙 스캔이 다시 등록하지 못하게 한 뒤 서버를 지운다. 지우지 못하면 대역도 원래대로 — 계정이 남은 채 '법인 관리' 라고 하지 않는다.
  let del; try { del = removeServersBatch(work.flatMap((w) => w.servers.map((s) => s.id))); } catch (e) { del = { ok: false, reason: e.message || String(e) }; }
  if (!del.ok) {
    const back = updateScanRangeEntries((entries) => { for (const [id, e] of before) { const { id: _i, ...raw } = e; entries[id] = raw; } });
    if (!back) restoreHistoryLinks(links0);
    return { ok: false, code: 'write-failed', ...(back ? { partial: plan } : {}), reason: `중앙 등록부에서 서버를 지우지 못했습니다(${capStr(del.reason || '사유 모름', 120)}) — ${back ? '대역은 이미 법인 관리로 바뀌었습니다. 중앙 서버 목록에 남은 서버를 확인하세요' : '아무것도 바꾸지 않았습니다'}.` };
  }
  return { ok: true, dryRun: false, plan, skipped, totals, started: plan };
}

/** 전환 한 번에 — 중앙 직접 대역은 절차 나, 그 밖은 절차 가(넘겨주기). */
export function convertAny(ids, opts = {}) {
  const direct = ids.filter((id) => { const e = getScanRangeRaw(id); const a = String(e?.agent || '').trim(); return e && e.managedBy !== 'corp' && (!a || a === '__local__'); });
  const rest = ids.filter((id) => !direct.includes(id));
  if (!direct.length) return convertRanges(ids, opts);
  const d = switchDirect(direct, opts); if (!d.ok || !rest.length) return d;
  const h = convertRanges(rest, opts);
  if (!h.ok) return d.started.length ? { ...d, skipped: [...d.skipped, ...rest.map((id) => ({ id, name: '', reason: h.reason }))] } : h;
  return { ...d, plan: [...d.plan, ...h.plan], skipped: [...d.skipped, ...h.skipped], started: [...d.started, ...h.started],
    totals: { accounts: h.totals.accounts, passwords: d.totals.passwords + h.totals.passwords, servers: d.totals.servers } };
}
