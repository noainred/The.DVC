/**
 * svctree/view.js — 서비스 트리 응답 조립(순수). 화면이 받는 꼴은 여기 하나다.
 *   합계 한 벌(s): { v: [VM, vCPU, vCPU 모름, 메모리 MB, 모름, 디스크 GB(할당), 모름, 사용 GB, 모름, 호스트], o: [같은 순서 — 꺼진 VM 몫 · 호스트는 꺼진 VM 만 있는 것],
 *     k: VM 백업 [됨, Veeam, Bareos, 둘 다, 모름, 미연동, 세지 않은 것(템플릿 · vCLS)], ko: [같은 순서 — 꺼진 VM 몫] | 0(꺼진 VM 이 없다) — '안 됨' 은 VM − 세지 않은 것 − 됨 − 모름 − 미연동,
 *     on: 켜진 VM, b: 물리 서버, x?: { 켠 추가 자료만 } } — 화면이 v − o 로 '꺼진 VM 빼고' 를 만든다(다시 받지 않는다).
 *   추가 자료(x): cpu · mem · io · net [VM 값, VM 모름, 물리 값, 물리 모름] · gpu [… , GPU 달린 VM, GPU 달린 물리] · backup [성공, 대상, 모름, 꺼진 VM 의 셋] · faults [물리, 모름, 호스트, 모름, 켜진 VM 이 있는 호스트, 모름].
 */
import { cmpName, hiddenAt } from './build.js';
import { placesOf } from './forest.js';

export const EXTRAS = Object.freeze(['cpu', 'mem', 'io', 'net', 'gpu', 'backup', 'faults']);
export const parseExtra = (v) => { const w = new Set(String(v ?? '').slice(0, 100).split(',')); return new Set(EXTRAS.filter((k) => w.has(k))); };
const r1 = (n) => (n == null ? null : Math.round(n * 10) / 10);

/** 호스트 장애 — faultOf(호스트 키) = 수 | null(모름). */
function hostFaults(hosts, faultOf) {
  let a = 0; let aU = 0; let l = 0; let lU = 0;
  for (const [k, live] of hosts) { const n = faultOf(k); if (n == null) { aU += 1; if (live) lU += 1; } else { a += n; if (live) l += n; } }
  return [a, aU, l, lU];
}
export function packStat(s, ex, faultOf = () => null) {
  const z = (o) => [o.n, o.vcpu, o.vcpuU, o.mem, o.memU, r1(o.disk), o.diskU, r1(o.used), o.usedU];
  let live = 0; for (const v of s.hosts.values()) if (v) live += 1;
  const bk = (o) => [o.kOk, o.kV, o.kB, o.kBoth, o.kU, o.kNone, o.kSys, o.kHv];
  const o = { v: [...z(s.a), s.hosts.size], o: s.f.n ? [...z(s.f), s.hosts.size - live] : 0, k: bk(s.a), ko: s.f.n ? bk(s.f) : 0, on: s.on, b: s.b };
  if (!ex?.size) return o;
  const x = {}; const four = (k) => [r1(s.vu[k]), s.vu[`${k}U`], r1(s.bu[k]), s.bu[`${k}U`]];
  for (const k of ['cpu', 'mem', 'io', 'net']) if (ex.has(k)) x[k] = four(k);
  if (ex.has('gpu')) x.gpu = [...four('gpu'), s.vu.gpuN, s.bu.gpuN];
  if (ex.has('backup')) x.backup = [s.a.bOk, s.a.bN, s.a.bU, s.f.bOk, s.f.bN, s.f.bU];
  if (ex.has('faults')) x.faults = [s.flt, s.fltU, ...hostFaults(s.hosts, faultOf)];
  o.x = x; return o;
}

/** 본 화면 트리 — 뺀 폴더(와 그 아래)는 줄을 싣지 않는다. 뿌리 줄에 '뺀 폴더 N · VM N' 만. t = 전체 합계에 들어간 몫 [VM, 그중 꺼진 VM, 물리 서버](줄의 수와 다를 때만). */
export function treeView(forest, { extra, faultOf, lastOf = () => null } = {}) {
  const vcs = forest.list.map((x) => {
    const rt = x.roll.root; const c = (s) => [s.a.n, s.f.n, s.b]; const sum = c(x.sum); const same = c(rt.stat).every((n, i) => n === sum[i]);
    return {
      vc: x.id, name: x.name, state: x.state, ...(x.state !== 'ok' && lastOf(x.id) ? { last: lastOf(x.id) } : {}), mode: x.tree.mode, ...(x.tree.over ? { over: true } : {}), ...(x.tree.manyDc ? { manyDc: true } : {}), hid: [rt.hiddenN, rt.hiddenVm, rt.hiddenBm], s: packStat(rt.stat, extra, faultOf), ...(same ? {} : { t: sum }),
      rows: x.roll.rows.filter((r) => !r.underHidden && !r.node.hidden).map((r) => ({ k: r.k, p: r.p, d: r.depth, n: r.node.name, ...(x.tree.manyDc && r.depth === 1 && r.node.dc ? { dc: r.node.dc } : {}), s: packStat(r.stat, extra, faultOf) })),
    };
  });
  return { vcs, total: packStat(forest.total, extra, faultOf), unread: forest.unread };
}

/** 그 폴더(하위 포함 · 뺀 폴더 제외)에 든 장비 — [{ d, k }] · 뺀 폴더이거나 없는 폴더면 null. own = 바로 아래만(설정 — 뺀 폴더도 된다). */
export function devicesUnder(x, k, { own = false } = {}) {
  if (k !== '' && !x.roll.rows.some((r) => r.k === k)) return null;
  const out = []; const take = (key) => { const o = x.at.get(key); if (o) for (const l of [o.bms, o.vms]) for (const d of l) out.push({ d, k: key }); };
  if (own) { take(k); return out; }
  if (hiddenAt(x.tree, k)) return null;
  const rows = x.roll.rows; let i = 0; let base = 0; take(k);
  if (k !== '') { i = rows.findIndex((r) => r.k === k); base = rows[i].depth; i += 1; }
  for (; i < rows.length && rows[i].depth > base; i += 1) if (!rows[i].node.hidden && !rows[i].underHidden) take(rows[i].k);
  return out;
}
/** 보기 · '꺼진 VM 포함' 거르기 — 화면의 합계(v − o)와 같은 판정. */
export const inView = (d, { view = 'all', off = true } = {}) => (d.kind === 'bm' ? view !== 'vm' : view !== 'bm' && (off || !d.off));

/** 장비 상태 — VM: on · off · sus · unk / 물리: off · fault · ok · on · unk(전원 · 장애를 둘 다 모름). */
export function statusOf(d) {
  if (d.kind === 'vm') return d.on ? 'on' : d.off ? 'off' : d.sus ? 'sus' : 'unk';
  if (d.powered === false) return 'off';
  if (d.faults != null) return d.faults > 0 ? 'fault' : 'ok';
  return d.powered === true ? 'on' : 'unk';
}
/** 장비 표 한 줄. vc = 지금 보는 vCenter — 다른 vCenter 의 폴더에서 온 VM 은 원래 vCenter 를 함께 싣는다(상세 화면은 그쪽에 있다). at = 놓인 vCenter 의 이름 · corp = 그 법인의 이름(법인 · 서비스를 골랐을 때만 — 표의 'vCenter' · '법인' 칸).
 *   물리 서버는 os = 운영체제 · md = 모델 · disk = 디스크 용량 합(모두 iDRAC 이 준 것 — 모르면 '' · null). bkAt = 마지막 백업 시각(추가 자료 '최근 백업' — 0 은 없음 · 키가 없으면 모름). */
export function deviceRow(d, { key, name, folder, extra, vc = d.vc, at, corp, faultOf = () => null }) {
  const o = {
    key, t: d.kind, n: name, st: statusOf(d), ...(at !== undefined ? { vn: at } : {}), ...(corp !== undefined ? { cn: corp } : {}), f: folder, os: d.os, ...(d.kind === 'bm' ? { md: d.model, ...(typeof d.powered === 'boolean' ? { pw: d.powered } : {}) } : {}), vcpu: d.kind === 'vm' ? d.vcpu : d.cores, mem: d.kind === 'vm' ? d.memMB : d.memGB == null ? null : d.memGB * 1024,
    disk: r1(d.diskGB), host: d.kind === 'vm' ? d.host : '', ...(d.kind === 'vm' ? { id: d.id, ...(d.vc !== vc ? { vc: d.vc } : {}) } : {}), ...(d.tpl ? { tpl: true } : {}), ...(d.hv ? { hv: true } : {}), ...(d.kind === 'bm' && d.faults > 0 ? { flt: d.faults } : {}),
  };
  if (!extra?.size) return o;
  const x = {};
  for (const [k, v] of [['cpu', d.cpu], ['mem', d.memPct], ['io', d.io], ['net', d.net]]) if (extra.has(k)) x[k] = r1(v);
  if (extra.has('gpu')) x.gpu = d.hasGpu ? r1(d.gpu) : undefined;   // undefined = GPU 없음 · null = 값을 모름
  if (extra.has('backup') && d.kind === 'vm') { x.backup = d.backup; if (d.bk?.at !== undefined) o.bkAt = d.bk.at; }
  if (extra.has('faults')) x.faults = d.kind === 'bm' ? d.faults : d.hostKey ? { host: faultOf(d.hostKey) } : null;
  o.x = x; return o;
}
/** 고른 서비스 칸의 '가장 높은 장비' — { cpu|mem|gpu: { n, v } }. */
export function topOf(list, nameOf) {
  const out = {};
  for (const [k, f] of [['cpu', 'cpu'], ['mem', 'memPct'], ['gpu', 'gpu']]) { let best = null; for (const { d } of list) if (d[f] != null && (!best || d[f] > best[f])) best = d; if (best) out[k] = { n: nameOf(best), v: r1(best[f]) }; }
  return out;
}
/** 물리 서버 먼저 · 이름 순(이름은 그 계정에 보이는 이름 — 가린 원문의 순서가 드러나지 않게). */
export function sortDevices(list, nameOf, keyOf) {
  const deco = list.map((x) => ({ x, b: x.d.kind === 'bm' ? 0 : 1, n: nameOf(x.d), k: keyOf(x.d) }));
  return deco.sort((a, b) => a.b - b.b || cmpName(a.n, b.n) || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0)).map((y) => y.x);
}

/** 설정 화면의 폴더 구조 — 뺀 폴더까지 전부. v · b = 그 폴더(하위 포함 · 뺀 것도)의 VM · 물리 서버 수, ov · ob = 바로 아래. canSee(kind, key, rec) = 그 계정이 볼 수 있는 장비의 기록인가. */
export function settingsView(x, data = null, canSee = () => true, gear = () => null) {
  // 포탈이 넣은 장비가 바로 아래에 든 폴더 — '바꾼 곳' 을 누르면 이름표가 없는 이 폴더들도 남아야 한다(put)
  const put = new Set(); if (data) { const o = placesOf(data, x.id); for (const kind of ['bm', 'vm']) for (const [key, p] of o[`${kind}s`]) if (canSee(kind, key, p)) put.add(x.tree.placeKey(p.folder)); }
  // 직접 넣은 스토리지 · 네트워크 — 바로 아래에 넣은 수(gs · gn). 볼 수 없는 장비는 세지 않는다
  const hand = new Map(); for (const [k, list] of x.gears) { const n = { st: 0, net: 0 }; for (const p of list) if (gear(p)) { n[p.g] += 1; put.add(k); } hand.set(k, { ...(n.st ? { gs: n.st } : {}), ...(n.net ? { gn: n.net } : {}) }); }
  return {
    vc: x.id, name: x.name, state: x.state, mode: x.tree.mode, ...(x.tree.over ? { over: true } : {}), ...hand.get(''), v: x.roll.root.allVm, b: x.roll.root.allBm, ov: x.roll.root.ownVm, ob: x.roll.root.ownBm, ...(put.has('') ? { put: true } : {}),
    rows: x.roll.rows.map((r) => {
      const n = r.node;
      return { k: r.k, p: r.p, d: r.depth, n: n.name, v: r.allVm, b: r.allBm, ov: r.ownVm, ob: r.ownBm, ...hand.get(r.k), ...(n.portal ? { portal: true } : {}), ...(n.renamed ? { was: n.vcName } : {}), ...(n.moved ? { moved: true } : {}), ...(n.hidden ? { hidden: true } : {}), ...(r.underHidden ? { under: true } : {}), ...(put.has(r.k) ? { put: true } : {}), ...(x.tree.manyDc && r.depth === 1 && n.dc ? { dc: n.dc } : {}) };
    }),
  };
}

/** VM 찾기 — 이름 · 게스트 호스트 이름 · IP 에 말 하나라도 들어가면(부분 일치 · 소문자). hits = 맞은 말. */
export function searchVms(devs, tokens, { nameOf = (d) => d.name } = {}) {
  const rows = []; const hits = new Set();
  if (!tokens.length) return { rows, hits };
  for (const d of devs) {
    const name = nameOf(d).toLowerCase().slice(0, 256); const hn = d.hn.toLowerCase().slice(0, 256); let on = false; let ip = '';
    for (const v of tokens) {
      const i = d.ips.find((a) => a.toLowerCase().includes(v));
      if (!i && !name.includes(v) && !hn.includes(v)) continue;
      on = true; hits.add(v); if (i && !ip) ip = i;
    }
    if (on) rows.push({ d, ip: ip || d.ips[0] || '' });
  }
  return { rows, hits };
}
/** 스토리지 · 네트워크 장비 찾기(순수) — list: [{ n, model, kind, addr }](이 계정에 보이는 값만 — 볼 수 없는 관리 주소는 부르는 쪽이 비워 둔다). 말 하나라도 맞으면 나온다(VM 찾기와 같다). */
export function searchGears(list, tokens) {
  const rows = []; const hits = new Set();
  for (const x of tokens.length ? list : []) {
    const text = [x.n, x.model, x.kind, x.addr].map((v) => String(v ?? '').toLowerCase().slice(0, 256)); let on = false;
    for (const v of tokens) if (text.some((w) => w.includes(v))) { on = true; hits.add(v); }
    if (on) rows.push(x);
  }
  return { rows, hits };
}
/** 찾는 말 — 띄어쓰기 · 쉼표 · 줄바꿈으로 나눈다. */
export const splitWords = (q) => String(q ?? '').slice(0, 1024).split(/[\s,]/).filter(Boolean);
