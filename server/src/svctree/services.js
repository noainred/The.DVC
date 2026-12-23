/**
 * svctree/services.js — **서비스별 보기**의 모음(순수). 시안 docs/design/svc-inventory-vcenter-tree/README.md 14절(2026-12-23 컨펌 — 결정 72 ~ 75).
 *   서비스 = vCenter 바로 아래(1단계) 폴더 가운데 뺀 것이 아닌 것을 **이름으로** 모은 것(앞뒤 공백 · 대소문자는 가르지 않는다) — 여러 법인의 같은 이름 폴더가 한 서비스다.
 *   · 서비스 안의 줄 = 법인(corps.js 의 묶음 그대로). 법인을 하나도 정하지 않았거나 목록을 못 읽는 동안에는 vCenter 하나가 한 줄이다(by: 'vc').
 *   · 수는 **전체 합계에 들어간 몫**(forest.js x.sum 과 같은 판정)만 더한다 — 서비스의 합 + 어느 폴더에도 들지 않은 몫(rest) = 전체. 읽지 못한 vCenter 의 값은 들어가지 않고 bad · part 로 말한다.
 *   범위 계정에는 보이는 vCenter 로만 만든다(숲이 이미 그렇다).
 */
import { emptyStat, mergeStat, addVm, addBm, cmpName } from './build.js';
import { deviceState } from './forest.js';
import { devicesUnder, packStat } from './view.js';

/** 같은 서비스인가의 기준 — 다듬은 이름. 요청의 svc= 값이기도 하다. */
export const svcId = (name) => String(name ?? '').normalize('NFC').trim().toLowerCase();

/** 서비스 안의 줄을 무엇으로 묶는가 — cs = corps.js corpGroups 의 결과. */
export function linesOf(list, cs) {
  if (cs.unread || !cs.defined) return { by: 'vc', lines: list.map((x) => ({ id: `vc:${x.id}`, label: x.name, xs: [x] })) };
  return { by: 'corp', lines: cs.groups.map((g) => ({ id: g.id, label: g.label, xs: g.xs })) };
}
const topRows = (x) => x.roll.rows.filter((r) => r.depth === 1 && !r.node.hidden);
/** 이름이 빈칸뿐이라 서비스가 되지 못하는 1단계 폴더 — 그 몫은 '어느 폴더에도 들지 않은 몫' 에 넣는다(빠뜨리면 서비스의 합 + 그 몫이 전체보다 작다). */
const noName = (r) => !svcId(r.node.name);

/** 서비스 목록의 뼈대 — Map<id, { id, n, parts: [{ line, at: [{ x, k }] }] }>. 이름은 가장 많은 폴더가 쓰는 꼴(같으면 먼저 나온 것). */
export function servicesOf(forest, cs) {
  const { by, lines } = linesOf(forest.list, cs); const map = new Map();
  for (const line of lines) for (const x of line.xs) for (const r of topRows(x)) {
    const id = svcId(r.node.name); if (!id) continue;
    let s = map.get(id); if (!s) { s = { id, names: new Map(), parts: new Map() }; map.set(id, s); }
    const n = r.node.name.trim(); s.names.set(n, (s.names.get(n) || 0) + 1);
    let p = s.parts.get(line.id); if (!p) { p = { line, at: [] }; s.parts.set(line.id, p); } p.at.push({ x, k: r.k });
  }
  for (const s of map.values()) { let n = ''; let c = 0; for (const [w, m] of s.names) if (m > c) { n = w; c = m; } s.n = n; s.parts = [...s.parts.values()]; delete s.names; }
  return { by, lines, map };
}

/** 한 vCenter 의 몫을 1단계 폴더별로 — Map<폴더 키 | ''(어느 폴더에도 들지 않은 것), stat>. 다 더하면 x.sum. */
function sharesOf(x, byId) {
  const out = new Map(); const loose = emptyStat(); out.set('', loose); const sound = (d) => deviceState(byId, d, x) === 'ok';
  const take = (k, s) => { const o = x.at.get(k); if (!o) return; for (const d of o.vms) if (sound(d)) addVm(s, d); for (const d of o.bms) if (sound(d)) addBm(s, d); };
  take('', loose);
  // 다른 vCenter 의 장비가 들어와 있으면 장비마다 원래 vCenter 를 보고 센다. 아니면 이미 더해 둔 것을 쓴다(읽지 못한 vCenter 는 빈 몫)
  if (!x.guest) { for (const r of topRows(x)) if (noName(r)) { if (x.state === 'ok') mergeStat(loose, r.stat); } else out.set(r.k, x.state === 'ok' ? r.stat : emptyStat()); return out; }
  let cur = null; let off = false;
  for (const r of x.roll.rows) { if (r.depth === 1) { off = !!r.node.hidden; cur = off ? null : noName(r) ? loose : emptyStat(); if (!off && cur !== loose) out.set(r.k, cur); } if (!off && !r.node.hidden && !r.underHidden) take(r.k, cur); }
  return out;
}

/** 본 화면 응답의 svcs. */
export function servicesView(forest, cs, { extra, faultOf } = {}) {
  const { by, lines, map } = servicesOf(forest, cs); const pack = (s) => packStat(s, extra, faultOf);
  const share = new Map(forest.list.map((x) => [x, sharesOf(x, forest.byId)]));
  const list = [...map.values()].map((s) => {
    const all = emptyStat();
    const corps = s.parts.map(({ line, at }) => {
      const st = emptyStat(); for (const { x, k } of at) mergeStat(st, share.get(x).get(k)); mergeStat(all, st);
      const bad = at.filter(({ x }) => x.state !== 'ok').map(({ x }) => x.state); const why = bad.length ? { st: new Set(bad).size === 1 ? bad[0] : 'mixed' } : {};   // 왜 값이 없는가 — 첫 수집 전 · 수집 꺼짐을 '읽지 못함' 으로 말하지 않게
      return { id: line.id, label: line.label, s: pack(st), at: at.map(({ x, k }) => [x.id, k]), ...(bad.length === at.length ? { bad: true } : bad.length ? { part: true } : {}), ...why };
    });
    return { id: s.id, n: s.n, s: pack(all), corps, vms: all.a.n };
  }).sort((a, b) => b.vms - a.vms || cmpName(a.n, b.n) || (a.id < b.id ? -1 : 1));
  for (const s of list) delete s.vms;
  const rest = emptyStat(); const restBy = {}; for (const l of lines) { const st = emptyStat(); for (const x of l.xs) mergeStat(st, share.get(x).get('')); mergeStat(rest, st); restBy[l.id] = pack(st); }
  return { by, list, rest: pack(rest), restBy };
}

/** 고른 서비스(+ 그 안의 한 법인) — { id, n, line, at:[{ x, k, line }] } | null(없음 — 404). */
export function pickService(forest, cs, id, corp = '') {
  const s = servicesOf(forest, cs).map.get(svcId(id)); if (!s) return null;
  const parts = corp ? s.parts.filter((p) => p.line.id === corp) : s.parts; if (!parts.length) return null;
  return { id: s.id, n: s.n, line: corp ? parts[0].line : null, at: parts.flatMap((p) => p.at.map((y) => ({ ...y, line: p.line }))) };
}
/** 그 서비스에 든 장비 — [{ d, k, x, line }]. 서비스의 수와 같은 판정(뺀 폴더 제외 · 그 장비의 원래 vCenter 를 읽은 것만). */
export function devicesOfService(byId, svc) {
  const out = []; for (const { x, k, line } of svc.at) for (const y of devicesUnder(x, k) || []) if (deviceState(byId, y.d, x) === 'ok') out.push({ d: y.d, k: y.k, x, line });
  return out;
}
