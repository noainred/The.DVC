// 랙 실장도 — 2026-12-01 11회차(10회차 확정분 수정의 반증 — 2축 · 결함마다 2관점) 수정의 회귀.
//   구조 재설계(S11-1 · S11-2 · S11-3): 흡수 · 기록 지우기를 **한 줄 차례**로(`rack/material.js` absorbFleet · forgetMaterial) — 등록부는 차례가 온 뒤에 읽고 대조까지 그 차례 안에서 ·
//   기다리는 흡수 요청은 다음 흡수 하나를 함께 탄다 · 가림 색인 값도 그 차례 안에서 베낀다 · 차례마다 시한(놓아 준 차례는 늦게 깨어나도 쓰지 않는다).
//   10회차의 읽기 번호(낡은 목록 · 지운 값 표)는 걷어 냈다. S11-4 겹친 시리얼 색인 길 비용 · S11-5 상대 위치 상한 · W11-1 보내는 쪽 종류별 수.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr11fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
after(() => R._closeForTest());
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.text = JSON.stringify(o); return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OP = U('op', 'operator'); const OP_A = U('op-a', 'operator', ['vc-a']);
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const quiet = () => { const warns = []; const ow = console.warn; console.warn = (...a) => { warns.push(a.map(String).join(' ')); }; return { warns, restore: () => { console.warn = ow; } }; };
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }
const tick = () => new Promise((r) => setImmediate(r));
const has = async (k, v) => { const st = await R.maskState(); return k === 'h' ? st.hosts.has(v) || st.overHosts.has(v) : st.tags.has(v) || st.overTags.has(v); };
/** 대조 앞(마지막 양보)에서 멈추는 배열 차례 — 풀 때까지 그 차례가 줄을 붙잡는다. */
function gatedAbsorb(list, extra = {}) {
  let release; const gate = new Promise((r) => { release = r; });
  const pausesBeforeCompare = Math.floor(list.length / 1024) + 1;
  let calls = 0;
  const p = M.absorbFleet(list, { ...extra, pause: async () => { calls += 1; if (calls === pausesBeforeCompare) await gate; } });
  return { p, release, reached: async () => { while (calls < pausesBeforeCompare) await tick(); } };
}
const W = {};

test('준비', async () => {
  W.site = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: W.site, name: 'R' })).id;
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: 0, rack: { name: 'A', heightU: 42 } });
  W.rack = k.id; W.rev = k.rev;
});

// ── 구조 ──
test('구조: 읽기 번호 · 지운 값 표가 없다 · 기록을 바꾸는 길은 재료 차례뿐(소스) · 운영 흡수는 차례 안에서 등록부를 읽는다(null)', () => {
  assert.equal(R.maskReadMark, undefined, '10회차 읽기 번호는 걷어 냈다');
  const db = stripComments(fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8'));
  for (const w of ['_matForgot', '_matLastFull', '_matReadNo', 'read < ']) assert.ok(!db.includes(w), w);
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith('.js')) files.push(f); } };
  walk(new URL('../src', import.meta.url).pathname);
  const callers = files.filter((f) => /maskAbsorb\(|maskForget\(/.test(stripComments(fs.readFileSync(f, 'utf8'))));
  assert.deepEqual(callers.map((f) => path.relative(new URL('../src', import.meta.url).pathname, f)).sort(), ['rack/db.js', 'rack/material.js'], '기록을 바꾸는 함수는 재료 차례(material.js)만 부른다');
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.equal(mat.split('R.maskAbsorb(').length - 1, 1); assert.equal(mat.split('R.maskForget(').length - 1, 1);
  assert.ok(mat.includes('const complete = { h: !partial, t: inv && !partial };') && mat.includes('R.maskAbsorb(m.hosts, m.tags, { out: res, complete, alive });') && mat.includes('await R.maskForget(forget, { alive, counts: byKind })'), '차례의 시한(alive)을 넘긴다');   // 20회차 R20S-3: complete 는 먼저 묶어 시험 훅(_lastAbsorbCompleteForTest)에 남긴다
  const route = stripComments(fs.readFileSync(new URL('../src/routes/api/rack.js', import.meta.url), 'utf8'));
  const absorbCalls = route.match(/absorbFleet\([^)]*/g) || [];
  assert.ok(absorbCalls.length >= 5 && absorbCalls.every((c) => c.startsWith('absorbFleet(null,')), absorbCalls.join(' | '));
  assert.ok(route.includes('await forgetMaterial(items)') && !route.includes('fleetServers(req.user);\n  await absorbFleet'));
});

// ── 차례: 등록부는 차례가 온 뒤에 읽는다 · 함께 타기 ──
test('차례: 도는 흡수가 대조하기 전에는 다음 흡수가 시작하지 않는다 · 기다리던 요청은 다음 흡수 하나를 함께 타고 그 흡수는 차례가 온 뒤의 등록부를 읽는다 · forceInv 는 합친다', async () => {
  RI.setCollectorServers('turn-a', 'kr', [{ id: 'ta1', name: 'ta1', host: 'https://turn-a1.mgmt.example', serviceTag: 'TURNA001', vcenterId: 'vc-a' }]);
  await M.absorbFleet(null, { forceInv: true });   // 인벤토리 간격 시작(함께 타는 흡수가 forceInv 없이 돌면 인벤토리 태그를 모으지 않는다)
  const g = gatedAbsorb([]);
  await g.reached();
  const outs = [{}, {}, {}];
  const ps = [M.absorbFleet(null, { out: outs[0] }), M.absorbFleet(null, { out: outs[1], forceInv: true }), M.absorbFleet(null, { out: outs[2] })];
  await tick(); await tick();
  assert.deepEqual(M._turnStateForTest(), { running: true, waiting: 1, kinds: ['absorb'] }, '셋이 한 흡수를 함께 탄다');
  // 기다리는 사이 등록부가 바뀐다 — 함께 탄 흡수는 차례가 온 뒤에 읽으므로 새 목록
  //   (원격 서버의 인벤토리 태그는 그 서버 항목의 inv — 함께 탄 요청 하나가 forceInv 라야 이번 흡수가 모은다)
  RI.setCollectorServers('turn-a', 'kr', [{ id: 'ta1', name: 'ta1', host: 'https://turn-a1.mgmt.example', serviceTag: 'TURNA001', vcenterId: 'vc-a', inv: { system: { serviceTag: 'TURNINV9' }, collectedAt: Date.now() } },
    { id: 'ta2', name: 'ta2', host: 'https://turn-a2-late.mgmt.example', serviceTag: '', vcenterId: 'vc-a' }]);
  g.release();
  await g.p; await Promise.all(ps);
  assert.equal(new Set(outs.map((o) => o.gen)).size, 1, '같은 흡수의 결과');
  assert.ok(outs.every((o) => o.all.some((s) => s.id === 'ta2')), '차례가 온 뒤의 등록부');
  assert.ok(outs[0] !== outs[1] && outs.every((o) => o.shortBy.h === 0 && o.shortBy.t === 0));
  assert.ok(await has('h', 'https://turn-a2-late.mgmt.example'));
  assert.ok(await has('t', 'TURNINV9'), '함께 탄 요청 하나가 forceInv 면 인벤토리 태그까지 모은다');
  assert.deepEqual(M._turnStateForTest(), { running: false, waiting: 0, kinds: [] });
  // 이미 시작한 흡수(등록부를 이미 읽었다)에는 함께 타지 않는다 — 그 뒤에 온 요청은 다음 흡수를 탄다(변이 Q02)
  const first = {}; const late = {};
  const a = M.absorbFleet(null, { out: first });   // 곧바로 시작 — 등록부를 읽고 루프 한 바퀴를 넘기는 중
  assert.equal(M._turnStateForTest().running, true);
  RI.setCollectorServers('turn-b', 'kr', [{ id: 'tb1', name: 'tb1', host: 'https://turn-b-after.mgmt.example', serviceTag: '', vcenterId: 'vc-a' }]);
  const b = M.absorbFleet(null, { out: late });
  assert.deepEqual(M._turnStateForTest().kinds, ['absorb'], '새 차례로 줄을 선다');
  await Promise.all([a, b]);
  assert.ok(!first.all.some((s) => s.id === 'tb1') && late.all.some((s) => s.id === 'tb1'), '늦게 온 요청은 그 뒤의 등록부를 본 흡수를 탄다');
  assert.ok(late.gen >= first.gen);
  RI.clearCollectorServers('turn-a'); RI.clearCollectorServers('turn-b');
});

// ── S11-2 · P10-2: 기록 지우기는 차례 안에서 ──
test('S11-2 · P10-2: 지우기는 도는 흡수 뒤에 돈다 — 그 흡수의 요청은 그 차례에서 베낀 색인으로 가리고(지우기 사이 돌아온 값 · 재현 순서) · 빠진 값은 되살아나지 않는다', async () => {
  const XH = 'flap-x.mgmt.example';
  const big = Array.from({ length: 3000 }, (_, i) => ({ id: `fb${i}`, name: `fb${i}`, host: `https://fb${i}.big.example`, serviceTag: '', vcenterId: 'vc-a' }));
  const withX = () => RI.setCollectorServers('edge-x', 'kr', [...big, { id: 'x1', name: 'x1', host: `https://${XH}`, serviceTag: '', vcenterId: 'vc-a' }]);
  const withoutX = () => RI.setCollectorServers('edge-x', 'kr', big);
  const p = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: `old ${XH} box` } });
  W.rev = p.rev;
  const xKey = M.cleanTag(`https://${XH}`);
  const labelOf = (r) => r.body?.places?.find((x) => x.id === p.id)?.label;
  for (let t = 0; t < 5; t += 1) {
    withX(); await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } });
    const pV = call('GET /tools/rack/room/:id', { user: OP, params: { id: W.room } });
    await tick();   // 조회 계정 GET 의 흡수 차례가 등록부를 읽고(X 있음) 양보 중
    withoutX();
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: xKey }] });
    withX();
    const v = await pV;
    assert.equal(f.statusCode, 200); assert.equal(f.body.removed, 1, '지우기는 흡수 뒤에 돌아 X(그때 등록부에 없음)를 지운다');
    assert.equal(v.statusCode, 200);
    assert.equal(labelOf(v), 'old (주소 가림) box', `회차 ${t}: 그 요청이 읽은 지금 값은 그 요청의 응답에서 가린다`);
  }
  // X 가 돌아오지 않으면(정말 빠진 값) 지우기 뒤의 흡수가 되살리지 않는다 · 기록 관리 목록에도 다시 나타나지 않는다
  withX(); await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } });
  const g = gatedAbsorb(M.fleetServers());   // X 를 읽은 흡수가 대조 앞에서 멈춤
  await g.reached();
  withoutX();
  const fP = op({ op: 'mask.forget', items: [{ kind: 'h', key: xKey }] });
  await tick(); await tick();
  assert.deepEqual(M._turnStateForTest().kinds, ['forget'], '지우기는 도는 흡수 뒤에 줄을 선다');
  g.release(); await g.p;
  const f = await fP;
  assert.equal(f.body.removed, 1);
  assert.equal(await has('h', xKey), false, '지운 값이 되살아나지 않는다');
  await call('GET /tools/rack/room/:id', { user: OP, params: { id: W.room } });
  assert.equal(await has('h', xKey), false);
  const ms = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  assert.ok(!(ms.body.stale || []).some((r) => r.key === xKey));
  RI.clearCollectorServers('edge-x');
  W.rev = (await okOp({ op: 'place.remove', id: p.id, rev: W.rev })).rev;
});

test('차례 안의 색인: 흡수 뒤 줄에 선 지우기가 먼저 돌아도 그 흡수의 out.ix 는 흡수 직후의 기록 · 담지 못하면 베끼지 않는다(N8-1)', async () => {
  RI.setCollectorServers('ix-a', 'kr', [{ id: 'ixa1', name: 'ixa1', host: 'https://ix-snap.mgmt.example', serviceTag: '', vcenterId: 'vc-a' }]);
  const out = {};
  const a = M.absorbFleet(null, { out, index: 'h' });
  RI.setCollectorServers('ix-a', 'kr', []);
  const f = M.forgetMaterial([{ kind: 'h', key: 'https://ix-snap.mgmt.example' }]);
  await a;
  assert.deepEqual((await f).removed, 1, '지우기가 흡수 바로 뒤 차례에 돌았다');
  assert.equal(await has('h', 'https://ix-snap.mgmt.example'), false);
  const ix = await out.ix;
  assert.ok(ix.addrSet.has('ix-snap.mgmt.example') || ix.addrSet.has('https://ix-snap.mgmt.example'), '흡수 직후의 기록으로 만든 색인');
  const none = {};
  await M.absorbFleet(null, { out: none });
  assert.equal(none.ix, null, 'index 를 원하지 않으면 베끼지 않는다');
  // 함께 탄 요청이 원한 색인 꼴도 그 흡수가 베낀다 — 먼저 줄을 세운 요청은 색인을 원하지 않았어도(변이 Q13)
  const g = gatedAbsorb([]);
  await g.reached();
  const o1 = {}; const o2 = {};
  const p1 = M.absorbFleet(null, { out: o1 }); const p2 = M.absorbFleet(null, { out: o2, index: 'h' });
  g.release(); await g.p; await Promise.all([p1, p2]);
  assert.equal(o1.gen, o2.gen, '같은 흡수');
  assert.equal(o1.ix, null);
  assert.ok(o2.ix && (await o2.ix).addrSet instanceof Set, '함께 탄 쪽이 원한 색인');
  RI.clearCollectorServers('ix-a');
});

test('쓰기 검사(전체 범위 관리자)의 색인도 머리 흡수의 차례 안에서 베낀 값 — 뒤 차례의 지우기가 먼저 돌아도 그 쓰기가 읽은 등록 주소는 거절한다(변이 Q16)', async () => {
  const XH = 'wr-flap.mgmt.example';
  const withX = () => RI.setCollectorServers('wr-x', 'kr', [{ id: 'wx1', name: 'wx1', host: `https://${XH}`, serviceTag: '', vcenterId: 'vc-a' }]);
  withX();
  const p = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 9, uSize: 1, kind: 'storage', label: 'wr', serial: 'WRSER001' } });
  W.rev = p.rev;
  const xKey = M.cleanTag(`https://${XH}`);
  for (let t = 0; t < 3; t += 1) {
    withX(); await M.absorbFleet(null);
    const wP = op({ op: 'place.update', id: p.id, rev: W.rev, place: { serial: `x ${XH}` } });
    await tick();   // 쓰기의 머리 흡수가 등록부를 읽고(X 있음) 양보 중
    RI.setCollectorServers('wr-x', 'kr', []);
    const f = await op({ op: 'mask.forget', items: [{ kind: 'h', key: xKey }] });
    const w = await wP;
    assert.equal(f.body.removed, 1, '지우기는 머리 흡수 뒤에 돌았다');
    assert.equal(w.statusCode, 400, `회차 ${t}: ${JSON.stringify(w.body)}`);
  }
  RI.clearCollectorServers('wr-x');
  W.rev = (await okOp({ op: 'place.remove', id: p.id, rev: W.rev })).rev;
});

// ── 시한 ──
test('시한: 끝나지 않는 차례는 놓아 주고 늦게 깨어나도 쓰지 않는다 · 시작 전에 그만 기다린 지우기는 줄에서 빠져 지우지 않는다(라우트 503)', async () => {
  const q = quiet();
  // 차례 시한 타이머는 unref(포탈 밖에서 모듈을 읽은 도구가 시한만큼 붙잡히지 않게) — 시험은 루프를 붙잡아 둔다(멈춘 차례 말고는 할 일이 없다)
  const hold = setInterval(() => {}, 20);
  try {
    M._setTurnLimitsForTest({ runMs: 150, waitMs: 5000 });
    const g = gatedAbsorb([{ id: 'lt1', host: 'late-turn.mgmt.example' }]);
    await g.reached();
    const next = M.absorbFleet([{ id: 'nt1', host: 'next-turn.mgmt.example' }]);
    await assert.rejects(g.p, (e) => e instanceof R.MaskUnavailable, '시한을 넘긴 차례를 기다리던 쪽은 MaskUnavailable');
    await next;
    assert.ok(await has('h', 'next-turn.mgmt.example'), '다음 차례가 돌았다');
    g.release(); for (let i = 0; i < 5; i += 1) await tick();
    assert.equal(await has('h', 'late-turn.mgmt.example'), false, '놓아 준 차례는 늦게 깨어나도 쓰지 않는다');
    assert.ok(q.warns.some((w) => /가림 재료 차례\(흡수\) 하나가 0초를 넘어 놓아 줍니다|가림 재료 차례\(흡수\) 하나가 \d+초를 넘어 놓아 줍니다/.test(w)), q.warns.join('\n'));
    // 지우기: 시작 전에 그만 기다리면 줄에서 빠진다
    await R.maskAbsorb(['keep-me.mgmt.example'], []);
    M._setTurnLimitsForTest({ runMs: 10_000, waitMs: 150 });
    const h = gatedAbsorb([]);
    await h.reached();
    const r = await op({ op: 'mask.forget', items: [{ kind: 'h', key: 'keep-me.mgmt.example' }] });
    assert.equal(r.statusCode, 503); assert.equal(r.body.code, 'maskUnavailable'); assert.match(r.body.reason, /기록은 지우지 않았습니다/);
    assert.deepEqual(M._turnStateForTest(), { running: true, waiting: 0, kinds: [] }, '줄에서 빠졌다');
    h.release(); await h.p;
    assert.ok(await has('h', 'keep-me.mgmt.example'), '늦게 · 감사 없이 지우지 않는다');
    // 차례 시한 함수(alive)가 거짓이면 db 층도 쓰지 않는다
    await assert.rejects(R.maskAbsorb(['alive-no.mgmt.example'], [], { alive: () => false }), (e) => e instanceof R.MaskUnavailable);
    assert.equal(await has('h', 'alive-no.mgmt.example'), false);
    await assert.rejects(R.maskForget([{ kind: 'h', key: 'keep-me.mgmt.example' }], { alive: () => false }), (e) => e instanceof R.MaskUnavailable);
    assert.ok(await has('h', 'keep-me.mgmt.example'));
  } finally { M._setTurnLimitsForTest(); q.restore(); clearInterval(hold); }
  await R.maskForget([{ kind: 'h', key: 'keep-me.mgmt.example' }, { kind: 'h', key: 'next-turn.mgmt.example' }]);
});

// ── S11-1: 포화 중 경쟁 ──
test('S11-1: 포화 중 조회 계정 GET 의 흡수 사이에 주기 흡수 · 관리자 기록 관리 · 다른 조회가 끼어도 503 — 담지 못한 지금 주소가 원문으로 나가지 않는다', async () => {
  const q = quiet();
  try {
    const d = await R.openRackDb();
    d.exec('BEGIN');
    const ins = d.prepare("INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES ('h', ?, 0)");
    for (let i = 0; i < 200_000; i += 1) ins.run(`fill11-${i}.old.example`);
    d.exec('COMMIT');
    restart();
    const K = 7; const N = 50_000 + K;
    const hostOf = (i) => `cur-${String(i).padStart(6, '0')}.edge.example`;
    for (let c = 0; c * 20_000 < N; c += 1) {
      RI.setCollectorServers(`sat-${c}`, 'kr', Array.from({ length: Math.min(20_000, N - c * 20_000) }, (_, j) => { const i = c * 20_000 + j; return { id: `sr${i}`, name: `sr${i}`, host: `https://${hostOf(i)}`, serviceTag: '', vcenterId: 'vc-a' }; }));
    }
    const VICTIM = hostOf(N - 1);
    const p = await okOp({ op: 'place.add', rackId: W.rack, rev: W.rev, place: { face: 'full', uStart: 2, uSize: 1, kind: 'other', label: `db ${VICTIM} box` } });
    W.rev = p.rev;
    const view = async (user) => { const r = await call('GET /tools/rack/room/:id', { user, params: { id: W.room } }); return { status: r.statusCode, leaked: (r.text || '').includes(VICTIM) }; };
    assert.deepEqual(await view(OP), { status: 503, leaked: false }, '평소: 503');
    const race = async (user, other) => { const pV = view(user); await tick(); await other(); return pV; };
    for (let t = 0; t < 3; t += 1) {
      assert.deepEqual(await race(OP, () => M.materialWatchTick({ fileExists: async () => true })), { status: 503, leaked: false }, `주기 흡수 ${t}`);
      assert.deepEqual(await race(OP_A, () => call('GET /tools/rack/mask-seen', { user: ADMIN })), { status: 503, leaked: false }, `기록 관리 ${t}`);
    }
    const all = await Promise.all([view(OP), view(OP_A), view(OP), call('GET /tools/rack', { user: ADMIN }).then(() => null),
      new Promise((r) => setTimeout(r, 5)).then(() => M.materialWatchTick({ fileExists: async () => true })).then(() => null)]);
    for (const x of all.filter(Boolean)) assert.deepEqual(x, { status: 503, leaked: false });
    assert.ok((await R.maskSeenCounts()).short.h >= K, '관리자 집계도 포화');
    W.rev = (await okOp({ op: 'place.remove', id: p.id, rev: W.rev })).rev;
  } finally {
    q.restore();
    for (let c = 0; c < 3; c += 1) RI.clearCollectorServers(`sat-${c}`);
  }
  (await R.openRackDb()).exec("DELETE FROM rack_mask_seen WHERE key LIKE 'fill11-%'");
  restart();
});

// ── S11-4 ──
test('S11-4: 겹친 시리얼 — 색인 길(키 · 장비 id 만 읽고 겹친 키만 따로) = 원장 훑기(자기 점검 · 무작위 원장 3벌)', async () => {
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: W.rev, rack: { name: 'RND', heightU: 42 } });
  W.rev = k.rev;
  const ids = [];
  for (let i = 0; i < 40; i += 1) {
    const kind = ['server', 'server', 'storage', 'other'][i % 4];
    const p = await okOp({ op: 'place.add', rackId: k.id, rev: W.rev, place: { face: 'full', uStart: 1 + i, uSize: 1, kind, label: `r${i}`, serial: `UNIQ${i}X` } });
    W.rev = p.rev; ids.push(p.id);
  }
  const db = await R.openRackDb();
  const fw = (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  let seed = 11; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  for (let round = 0; round < 3; round += 1) {
    for (const id of ids) {
      const base = `KEY${rnd(12)}`;
      const serial = rnd(5) === 0 ? '' : [base, fw(base), `${base.slice(0, 2)}\u200b${base.slice(2)}`, `${base.slice(0, 3)}-${base.slice(3)}`][rnd(4)];
      const extra = rnd(3) === 0 ? [`KEY${rnd(12)}`] : [];
      db.prepare('UPDATE rack_place SET serial = ?, extra_serials = ? WHERE id = ?').run(serial, JSON.stringify(extra), id);
    }
    await R._resyncForTest();
    const ix = await R.placedSerialIndex('kr');   // RACK_SELF_CHECK=1 — 다르면 던진다
    assert.ok(ix.keys.size > 0 && ids.some((id) => ix.shared.has(id)), `회차 ${round}: 겹침이 있는 원장`);
  }
  for (const id of ids) db.prepare('UPDATE rack_place SET serial = ?, extra_serials = ? WHERE id = ?').run(`UNIQ${id}`, '[]', id);
  await R._resyncForTest();
  W.rnd = { rack: k.id, ids };
});

// ── S11-5 · W11-2 ──
test('S11-5 · W11-2: 상대 위치는 장비마다 앞 20곳 + 남은 수(묶음 상한 없음) · 위치 글에 U · 조회 계정에는 싣지 않는다', async () => {
  const db = await R.openRackDb();
  // 한 키를 25대가 함께 — 장비마다 상대 24곳 → 20곳 + 4
  const share = W.rnd.ids.slice(0, 25);
  for (const id of share) db.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('SHARE25', id);
  await R._resyncForTest();
  const v = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } })).body;
  for (const id of share) {
    const p = v.places.find((x) => x.id === id);
    assert.equal(p.serialDupWith.length, RT.SERIAL_DUP_SHOW, id); assert.equal(p.serialDupMore, 4);
    assert.ok(p.serialDupWith.every((w) => /^S › R › RND · U\d+ · r\d+$/.test(w)), p.serialDupWith[0]);
    const u = p.serialDupWith.map((w) => Number(w.match(/ U(\d+) · /)[1]));
    assert.deepEqual(u, [...u].sort((a, b) => a - b), '숫자 자연 순(U2 가 U10 앞에)');
  }
  for (const user of [OP, OP_A]) {
    const o = (await call('GET /tools/rack/room/:id', { user, params: { id: W.room } })).body;
    assert.ok(!JSON.stringify(o).includes('serialDupWith') && !JSON.stringify(o).includes('serialDupMore'), user.username);
  }
  // 다른 전산실과 205쌍(예전 묶음 상한 200을 넘는다) — 모든 장비에 상대 위치
  const room2 = (await okOp({ op: 'room.add', siteId: W.site, name: 'R2' })).id;
  const racksOf = async (roomId) => { const out = []; let rev = 0; for (let i = 0; i < 5; i += 1) { const r = await okOp({ op: 'rack.add', roomId, rev, rack: { name: `P${i}`, heightU: 42 } }); rev = r.rev; out.push(r.id); } return out; };
  const room1 = (await okOp({ op: 'room.add', siteId: W.site, name: 'R1' })).id;
  const r1 = await racksOf(room1);
  const r2 = await racksOf(room2);
  const insP = db.prepare(`INSERT INTO rack_place (id,rack_id,face,u_start,u_size,kind,label,model,serial,serial_key,extra_serials,note,rated_w,op_w,weight_kg,updated_at)
    VALUES (?,?,'full',?,1,'storage',?,'',?,'','[]','',NULL,NULL,NULL,0)`);
  const fw = (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0));
  db.exec('BEGIN');
  for (let i = 0; i < 205; i += 1) {
    insP.run(crypto.randomBytes(8).toString('hex'), r1[Math.floor(i / 42)], 1 + (i % 42), `a${i}`, `PAIR${i}Z`);
    insP.run(crypto.randomBytes(8).toString('hex'), r2[Math.floor(i / 42)], 1 + (i % 42), `b${i}`, fw(`PAIR${i}Z`));
  }
  db.exec('COMMIT');
  await R._resyncForTest();
  const v1 = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: room1 } })).body;
  assert.equal(v1.places.length, 205);
  assert.ok(v1.places.every((p) => p.serialDupWith?.length === 1 && /^S › R2 › P\d · U\d+ · b\d+$/.test(p.serialDupWith[0]) && p.serialDupMore === undefined), JSON.stringify(v1.places.find((p) => p.serialDupWith?.length !== 1)));
});

// ── W11-1 ──
test('W11-1: 보내는 쪽 종류별 수(valuesBy · onlyBy) · 종류마다 앞 10곳을 합친다(주소를 많이 보내는 곳들이 태그 원인을 밀어내지 않는다)', async () => {
  const st = { hosts: new Set(), tags: new Set() };
  const hostsOf = (c, n) => Array.from({ length: n }, (_, i) => ({ id: `${c}${i}`, host: `${c}-${i}.edge.example`, remote: true, collectorId: c }));
  const list = [...Array.from({ length: 12 }, (_, k) => hostsOf(`h${String(k).padStart(2, '0')}`, 20 + k)).flat(),
    { id: 'tg1', serviceTag: 'TAGONLY01', remote: true, collectorId: 'tagger' }, { id: 'tg2', serviceTag: 'TAGONLY02', remote: true, collectorId: 'tagger' },
    { id: 'mix1', host: 'mix-1.edge.example', serviceTag: 'MIXTAG01', remote: true, collectorId: 'mix' }, { id: 'mix2', host: 'mix-1.edge.example', serviceTag: '', remote: true, collectorId: 'h00' }];
  const src = await M.materialSources(list, st, null);
  const by = (s) => src.find((x) => x.source === `collector:${s}`);
  assert.deepEqual(by('tagger'), { source: 'collector:tagger', values: 2, only: 2, valuesBy: { h: 0, t: 2 }, onlyBy: { h: 0, t: 2 } }, '태그만 보내는 곳(주소 앞 10곳 밖)도 싣는다');
  assert.deepEqual(by('mix'), { source: 'collector:mix', values: 2, only: 1, valuesBy: { h: 1, t: 1 }, onlyBy: { h: 0, t: 1 } }, '함께 보내는 주소는 그곳만이 아니다');
  assert.ok(src.every((x) => x.values === x.valuesBy.h + x.valuesBy.t && x.only === x.onlyBy.h + x.onlyBy.t));
  assert.deepEqual(src.filter((x) => /^collector:h\d+$/.test(x.source)).map((x) => x.source).sort(), Array.from({ length: 10 }, (_, k) => `collector:h${String(k + 2).padStart(2, '0')}`), '주소 앞 10곳(h00 · h01 은 밖)');
  assert.ok(src.length <= 20);
  for (let i = 1; i < src.length; i += 1) assert.ok(src[i - 1].values >= src[i].values, '합 순');
});
