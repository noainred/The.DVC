// 코어 방향 전체 시안 — 상태별 데모 모델. 경로 126 · 묶음 6 · 엣지 한 곳의 연결 모양(정상 25 + 판정 안 함 4)은 목 서버 응답 그대로.
import fs from 'node:fs';
import { dur } from './kit.mjs';
export const df = JSON.parse(fs.readFileSync(new URL('./df-sample.json', import.meta.url), 'utf8'));
export const GROUPS = df.groups.map((g) => ({ id: g.id, name: g.name, short: g.short, routes: g.routes }));
const RBY = new Map(df.routes.map((r) => [r.id, r]));
const ONE = df.linksOne.map((l) => ({ ...l, group: RBY.get(l.route).group, kind: RBY.get(l.route).kind, path: RBY.get(l.route).path }));
const rid = (path) => df.routes.find((r) => r.path === path).id;
export const rname = (r) => `${r.method} ${r.side === 'collector' ? '/api/collector' : '/api/agent'}${r.path}`;
const size = (b) => (b == null ? '—' : b < 1024 ? `${b}B` : b < 1048576 ? `${(b / 1024).toFixed(1)}KB` : `${(b / 1048576).toFixed(1)}MB`);

const CITY = ['Seoul', 'Busan', 'Tokyo', 'Osaka', 'Shanghai', 'Shenzhen', 'Taipei', 'Hanoi', 'Bangkok', 'Singapore', 'Jakarta', 'Sydney', 'Mumbai', 'Bengaluru',
  'Dubai', 'Istanbul', 'Warsaw', 'Frankfurt', 'Paris', 'London', 'Madrid', 'Dublin', 'Virginia', 'Chicago', 'Dallas', 'San Jose', 'Mexico City', 'São Paulo',
  'Incheon', 'Daegu', 'Nagoya', 'Fukuoka', 'Beijing', 'Chengdu', 'Hong Kong', 'Manila', 'Kuala Lumpur', 'Ho Chi Minh', 'Melbourne', 'Auckland', 'Delhi', 'Chennai',
  'Riyadh', 'Tel Aviv', 'Prague', 'Vienna', 'Amsterdam', 'Brussels', 'Lisbon', 'Milan', 'Zurich', 'Stockholm', 'Toronto', 'Montreal', 'Seattle', 'Denver',
  'Gwangju', 'Daejeon', 'Sapporo', 'Sendai', 'Wuhan', 'Guangzhou', 'Kaohsiung', 'Cebu', 'Penang', 'Da Nang', 'Perth', 'Brisbane', 'Pune', 'Hyderabad', 'Doha', 'Cairo',
  'Budapest', 'Munich', 'Lyon', 'Manchester', 'Barcelona', 'Rome', 'Oslo', 'Helsinki', 'Atlanta', 'Boston', 'Phoenix', 'Portland', 'Monterrey', 'Bogotá',
  'Ulsan', 'Suwon', 'Kobe', 'Hiroshima', 'Nanjing', 'Xiamen', 'Hsinchu', 'Surabaya', 'Colombo', 'Adelaide'];

const SCN = {
  main: { n: 28, extra: true }, nogroups: { n: 28 }, calm: { n: 28 }, pinned: { n: 28, extra: true }, lost: { n: 28, extra: true }, registry: { n: 28, extra: true },
  fail: { n: 28 }, warm: { n: 28 }, nodata: { n: 28 }, many56: { n: 56 }, many80: { n: 80 }, many96: { n: 96 },
};

export function makeModel(scn = 'main') {
  const o = SCN[scn]; const names = CITY.slice(0, o.n).map((c) => 'Edge-' + c);
  // ── 연결(엣지 × 경로)을 먼저 만들고 나머지는 전부 여기서 센다
  let links = [];
  names.forEach((id, i) => {
    for (const l of ONE) {
      if (i % 7 === 3 && l.group === 'storage') continue;               // 스토리지가 없는 법인
      if (i % 9 === 5 && l.group === 'switch') continue;                // 스위치를 올리지 않는 엣지
      if (i % 5 === 2 && l.path === '/gpu-guest-data') continue;        // GPU 가 없는 법인
      links.push({ edge: id, route: l.route, group: l.group, kind: l.kind, path: l.path, state: l.state, seen: l.seen });
    }
  });
  const E = (c) => 'Edge-' + c; const of = (e) => links.filter((l) => l.edge === e);
  const set = (e, path, st) => { const l = links.find((q) => q.edge === e && q.path === path); if (l) l.state = st; };
  if (scn !== 'nodata') { links = links.filter((l) => l.edge !== E('Dublin')); links = links.filter((l) => l.edge !== E('Dubai') || l.state === 'skip'); }
  if (['main', 'pinned', 'lost', 'registry', 'many56', 'many80', 'many96'].includes(scn)) { set(E('Warsaw'), '/export', 'fail'); set(E('São Paulo'), '/storage-data', 'stale'); set(E('São Paulo'), '/pdu-data', 'stale'); }
  if (scn === 'many56' || scn === 'many80' || scn === 'many96') { set(E('Chengdu'), '/fleet', 'stale'); set(E('Lisbon'), '/svc-status', 'fail'); }
  if (scn === 'many80' || scn === 'many96') set(E('Doha'), '/inventory', 'stale');
  if (scn === 'many96') set(E('Kobe'), '/storage-data', 'stale');
  if (scn === 'fail') { for (const l of of(E('Warsaw'))) if (l.state === 'ok') l.state = 'fail'; for (const c of ['Mumbai', 'Bengaluru', 'Hanoi']) set(E(c), '/fleet', 'stale'); }
  if (scn === 'warm') links = links.filter((l, k) => l.state === 'ok' && ['vc', 'watch', 'server'].includes(l.group) && names.indexOf(l.edge) % 3 !== 1 && k % 5 !== 0 && (RBY.get(l.route).cadence === 'periodic') && (ONE.find((q) => q.route === l.route).periodMs <= 60e3));
  if (scn === 'nodata') links = [];
  if (o.extra) { names.push('edge-lab-07'); for (const p of ['/fleet', '/inventory', '/svc-status']) { const l = ONE.find((q) => q.path === p); links.push({ edge: 'edge-lab-07', route: l.route, group: l.group, kind: l.kind, path: l.path, state: 'ok', seen: l.seen }); } }

  const worst = (x) => (x.fail ? 'fail' : x.stale ? 'stale' : x.ok ? 'ok' : x.skip ? 'skip' : 'none');
  const Z = () => ({ ok: 0, stale: 0, fail: 0, skip: 0 });
  const edges = names.map((id, i) => {
    const g = Object.fromEntries(GROUPS.map((q) => [q.id, Z()])); const e = { id, i, g, ...Z(), tags: [] };
    for (const l of links) if (l.edge === id) { g[l.group][l.state] += 1; e[l.state] += 1; }
    e.used = e.ok + e.stale + e.fail + e.skip; e.state = worst(e); for (const k of Object.keys(g)) g[k].state = worst(g[k]);
    e.ago = e.used ? ((i * 7) % 9) + 1 : null;
    e.note = e.fail ? `실패 ${e.fail}` : e.stale ? `낡음 ${e.stale}` : e.state === 'skip' ? '판정 안 함' : e.state === 'none' ? '기록 없음' : `${e.ago}초 전`;
    if (id === 'edge-lab-07') e.tags.push(['등록부 밖', '등록부에 없는 이름']);
    if (id === E('Dublin') && scn !== 'nodata') e.tags.push(['비활성', '등록부에서 꺼 둔 엣지']);
    if (id === E('Hanoi') && o.extra) e.tags.push(['미검증', '이름 미검증 — 이 엣지의 연결이 전부 그 엣지의 토큰으로 확인되지 않았습니다']);
    if ((id === E('Tokyo') || id === E('Osaka')) && o.extra) e.tags.push(['공유', '주소 공유 — 같은 주소를 쓰는 엣지의 중앙 호출은 어느 엣지 것인지 몰라 선에 넣지 않습니다']);
    if (scn === 'registry') e.tags = [['?', '등록 여부 모름 — 등록부를 읽지 못했습니다']];
    return e;
  });
  const totals = Z(); for (const l of links) totals[l.state] += 1;
  totals.links = links.length; totals.noEdge = edges.filter((e) => !e.used).length; totals.judged = totals.ok + totals.stale + totals.fail;
  const gtot = Object.fromEntries(GROUPS.map((q) => { const t = Z(); const used = new Set(); for (const l of links) if (l.group === q.id) { t[l.state] += 1; used.add(l.route); } t.state = worst(t); t.used = used.size; return [q.id, t]; }));
  const routes = df.routes.map((r) => { const t = { id: r.id, side: r.side, method: r.method, path: r.path, kind: r.kind, group: r.group, cadence: r.cadence, ...Z() }; return t; });
  const RT = new Map(routes.map((r) => [r.id, r])); for (const l of links) RT.get(l.route)[l.state] += 1;
  for (const r of routes) { r.n = r.ok + r.stale + r.fail + r.skip; r.state = worst(r); }
  const rstat = routes.reduce((a, r) => { a[r.state] = (a[r.state] || 0) + 1; return a; }, {});

  // ── 확인이 필요한 연결: 실패 → 낡음 · 같은 엣지의 연결이 4건 이상이면 한 줄로 묶는다(새 규칙 — 결정 필요)
  const per = (path) => ONE.find((q) => q.path === path) || {};
  const bad = links.filter((l) => l.state === 'fail' || l.state === 'stale').sort((a, b) => (a.state === b.state ? 0 : a.state === 'fail' ? -1 : 1));
  const byEdge = new Map(); for (const l of bad) byEdge.set(l.edge, (byEdge.get(l.edge) || 0) + 1);
  const attention = []; const done = new Set(); let ago = 47;
  for (const l of bad) {
    if (byEdge.get(l.edge) >= 4) { if (done.has(l.edge)) continue; done.add(l.edge); const n = byEdge.get(l.edge); const all = edges.find((e) => e.id === l.edge);
      const l1 = n === all.fail && !all.ok && !all.stale ? '이 엣지의 판정 연결 전부' : `${n}개 경로`;
      attention.push({ st: 'fail', edge: l.edge, link: l, grouped: n, head: `실패 ${n}건`, l1, l2: '마지막 성공 14분 전', text: `실패 ${n}건 · ${l1} · 마지막 성공 14분 전` }); continue; }
    const r = RT.get(l.route);
    if (l.state === 'fail') { const code = r.kind === 'cpull' ? 'HTTP 504' : 'HTTP 502'; attention.push({ st: 'fail', edge: l.edge, link: l, r, l1: r.kind === 'cpull' ? `중앙이 호출 · ${code}` : code, l2: '12초 전 · 연속 3회', text: `실패 · ${code} · 12초 전` }); }
    else { const l2 = `주기 ${dur(per(l.path).periodMs)} · 한도 ${dur(per(l.path).boundMs)}`; attention.push({ st: 'stale', edge: l.edge, link: l, r, l1: `${ago}분 전`, l2, text: `낡음 · ${ago}분 전 · ${l2}` }); ago += 5; }
  }
  // ── 최근 통신(작업 인출 제외 · 새것이 위)
  const live = edges.filter((e) => e.ok > 0 && e.id !== 'edge-lab-07'); let t = 14 * 3600 + 32 * 60 + 8; const CLOCK = '14:32:08';
  const pool = df.recent.filter((q) => RBY.get(q.route) && RBY.get(q.route).kind !== 'job');
  let recent = live.length ? pool.slice(0, 12).map((q, i) => {
    t -= [0, 1, 0, 2, 1, 1, 3, 0, 2, 1, 4, 1][i]; const r = RBY.get(q.route); const e = live[(i * 5 + 3) % live.length];
    const hh = String(Math.floor(t / 3600)).padStart(2, '0'), mm = String(Math.floor(t / 60) % 60).padStart(2, '0'), ss = String(t % 60).padStart(2, '0');
    return { at: `${hh}:${mm}:${ss}`, edge: e.id, rid: r.id, route: `${r.method} ${r.path}`, path: r.path, size: size(q.bytes), st: 'ok' };
  }) : [];
  recent = recent.filter((q) => links.some((l) => l.edge === q.edge && l.route === q.rid));
  const firstFail = bad.find((l) => l.state === 'fail' && l.kind !== 'job');
  if (firstFail && recent.length > 1) { const r = RT.get(firstFail.route); recent[1] = { at: recent[1].at, edge: firstFail.edge, rid: r.id, route: `${r.method} ${r.path}`, path: r.path, size: '—', st: 'fail' }; }
  if (scn === 'warm') recent = recent.slice(0, 6);
  const jobLinks = links.filter((l) => l.kind === 'job').length;
  // ── 관측한 요청(성공 + 실패 · 종류별)
  const seen = { up: 0, down: 0, job: 0, central: 0 };
  for (const l of links) { const k = l.kind === 'push' || l.kind === 'reply' ? 'up' : l.kind === 'pull' ? 'down' : l.kind === 'job' ? 'job' : 'central'; seen[k] += l.seen * 11; }
  seen.total = seen.up + seen.down + seen.job + seen.central;

  const m = { scn, edges, links, totals, gtot, routes, RT, rstat, attention, need: totals.fail + totals.stale, recent, jobLinks, seen, CLOCK,
    sinceText: scn === 'warm' ? '3분 전' : '3시간 12분 전', agoText: '12초 전', bands: [], auto: 'on', nav: true, registered: o.n, extraNames: o.extra ? 1 : 0 };
  m.queue = { a: Math.min(6, attention.length), b: Math.min(7, recent.length) }; m.queue.n = m.queue.a + m.queue.b;
  if (o.extra) { m.claimed = { n: 2, fail: 0 }; m.shared = { edges: 2, calls: 18 }; }
  if (scn === 'registry') { m.orphan = 3; m.rejects = 5; }
  // ── 지금 비추는 연결(확인 칸의 줄 → 최근 통신 순)
  const spotOf = (a, k) => ({ k, edge: a.edge, rid: a.grouped ? null : a.link.route, st: a.st, text: a.text });
  if (attention.length) m.spot = spotOf(attention[0], 1);
  else if (recent.length) { const q = recent[0]; m.spot = { k: 1, edge: q.edge, rid: q.rid, st: 'ok', text: `정상 · ${q.at} · ${q.size}` }; }
  if (scn === 'pinned') { const k = attention.findIndex((q) => q.st === 'stale'); m.spot = spotOf(attention[k], k + 1); m.spot.pinned = true; m.auto = 'paused'; }
  if (scn === 'lost') { m.bands.push('최근 조회가 실패했습니다 — 아래는 직전 값(2분 전 조회)입니다. 다시 받아 올 때까지 자동 넘김을 멈춥니다.'); m.auto = 'off'; m.lost = true; m.agoText = '2분 전'; }
  if (scn === 'registry') { m.bands.push('수집 서버 등록부를 읽지 못했습니다 — 엣지가 등록돼 있는지, 꺼 둔 엣지인지 알 수 없습니다(이름 옆 ‘?’).'); m.bands.push('원천을 읽지 못했습니다: 주기 설정 — 주기를 모르는 경로는 판정하지 않습니다.'); m.regUnread = true; }
  if (scn === 'warm') m.note = '기록을 시작한 지 3분 — 주기가 긴 경로는 아직 오지 않았을 수 있습니다(기록 없음으로 보입니다).';
  if (scn === 'nodata') { m.bands.push('기록을 시작한 지 3시간인데 엣지 통신 기록이 없습니다 — 기다려도 채워지지 않을 수 있습니다. 통신 점검에서 중앙 ↔ 엣지 통신을 확인하세요.'); m.auto = 'off'; m.nav = false; m.unauth = { count: 412, last: '2분 전' }; }
  if (scn === 'nogroups') m.noGroups = true;
  return m;
}
