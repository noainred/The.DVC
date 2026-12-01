// 랙 실장도 — 2026-12-01 10회차(9회차 확정분 수정의 반증 — 3축 · 결함마다 2관점) 수정의 회귀.
//   P10-1 범위 검사는 글의 부분 문자열 표(쓰기 하나의 메모리 = 글 길이²) · P10-2 읽기 뒤에 지운 값을 낡은 흡수가 되살리지 않는다 ·
//   P10-3 더 새 흡수가 판정한 종류를 낡은 목록이 비우지 않는다 · P10-4 등록부 읽기 뒤 루프 한 바퀴 · P10-5 주소 판정은 '맞은 구간이 있는가' ·
//   R10L-2 공백 꼴만 다른 이름도 같은 이름 · R10U-1 보내는 쪽은 기여 순 · R10U-4 수집 시각 해석은 하나(엄격 · RFC 3339) · lowSameLen 빠른 길.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr10fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const T = await import(`${S}/rack/textMask.js`);
const { invTimeMs } = await import(`${S}/util/invTime.js`);
const { lowSameLen } = await import(`${S}/util/ruleName.js`);
const { nextLoopTurn } = await import(`${S}/util/timeSlice.js`);
after(() => R._closeForTest());
const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const okOp = async (body, user = ADMIN) => { const r = await op(body, user); assert.equal(r.statusCode, 200, `${body.op}: ${JSON.stringify(r.body)}`); return r.body; };
const quiet = () => { const warns = []; const ow = console.warn; console.warn = (...a) => { warns.push(a.map(String).join(' ')); }; return { warns, restore: () => { console.warn = ow; } }; };
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }
const W = {};

test('준비', async () => {
  W.site = (await okOp({ op: 'site.add', corpId: 'kr', name: 'S' })).id;
  W.room = (await okOp({ op: 'room.add', siteId: W.site, name: 'R' })).id;
});

// ── R10L-2 ──
test('R10L-2: 공백 꼴(NBSP · 좁은 공백 · 공백 두 칸)만 다른 이름도 같은 이름 — 새로 만들면 409 · 그대로 저장은 unchanged', async () => {
  await okOp({ op: 'room.add', siteId: W.site, name: 'A B' });
  for (const nm of ['A\u00a0B', 'A  B', 'A\u202fB', 'A\u2009B', 'A\u3000B']) assert.equal((await op({ op: 'room.add', siteId: W.site, name: nm })).statusCode, 409, JSON.stringify(nm));
  // 옛 원장에 'C\u00a0D' 와 'C D' 가 함께 있으면(옛 값) — 그대로 저장은 그대로
  const x = await okOp({ op: 'room.add', siteId: W.site, name: 'C D' });
  const y = await okOp({ op: 'room.add', siteId: W.site, name: 'C-OLD' });
  (await R.openRackDb()).prepare('UPDATE rack_room SET name = ? WHERE id = ?').run('C\u00a0D', y.id);
  assert.equal((await okOp({ op: 'room.rename', id: y.id, name: 'C\u00a0D' })).unchanged, true);
  assert.equal((await okOp({ op: 'room.rename', id: x.id, name: 'C D' })).unchanged, true);
});

// ── P10-2 · P10-3 ──
test('P10-2: 읽기 뒤에 지운 값은 그 읽기의 (낡은) 흡수가 다시 넣지 않는다 · 지운 뒤의 읽기는 넣는다', async () => {
  await R.maskAbsorb(['forget-me.mgmt.example'], []);
  const stale = R.maskReadMark();   // 지우기 전에 등록부를 읽은 요청
  assert.equal(await R.maskForget([{ kind: 'h', key: 'forget-me.mgmt.example' }]), 1);
  await R.maskAbsorb(['forget-me.mgmt.example'], [], { read: stale });
  assert.ok(!(await R.maskState()).hosts.has('forget-me.mgmt.example'), '낡은 흡수가 되살리지 않는다');
  const fresh = R.maskReadMark();   // 지운 뒤에 읽은 요청 — 그때 등록부에 있으면 지금 값이다
  await R.maskAbsorb(['forget-me.mgmt.example'], [], { read: fresh });
  assert.ok((await R.maskState()).hosts.has('forget-me.mgmt.example'));
  await R.maskForget([{ kind: 'h', key: 'forget-me.mgmt.example' }]);
});

test('P10-3: 메모리 몫이 넘친 상태 — 더 새 흡수가 지금 값 전부로 판정한 뒤 낡은 목록이 와도 지금 값을 버리지 않는다(경고도 없다)', async () => {
  const d = await R.openRackDb();
  d.exec('BEGIN');
  const ins = d.prepare("INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES ('h', ?, 0)");
  for (let i = 0; i < 200_000; i += 1) ins.run(`fill10-${i}.example`);
  d.exec('COMMIT');
  restart();
  const A = Array.from({ length: 30_000 }, (_, i) => `aaa-${i}.edge.example`);
  const B = Array.from({ length: 30_000 }, (_, i) => `bbb-${i}.edge.example`);
  await R.maskAbsorb(A, [], { read: R.maskReadMark() });
  const oldRead = R.maskReadMark();   // A 를 읽은 낡은 요청(양보 중)
  const q = quiet();
  try {
    await R.maskAbsorb(B, [], { read: R.maskReadMark() });   // 더 새 요청 — 지금 값은 B(A 는 등록부에서 빠졌다)
    const st1 = await R.maskState();
    assert.ok(st1.overHosts.has('bbb-0.edge.example') && !st1.overHosts.has('aaa-0.edge.example'), '새 흡수는 A 를 버리고 B 를 담았다');
    const g1 = st1.gen;
    q.warns.length = 0;
    await R.maskAbsorb(A, [], { read: oldRead });   // 낡은 목록이 늦게 도착
    const st2 = await R.maskState();
    assert.equal([...st2.overHosts].filter((h) => h.startsWith('bbb-')).length, 30_000, '지금 값(B)을 버리지 않는다');
    assert.ok(!q.warns.some((w) => /지금 등록부에 없는 값 \d+건을 버렸습니다/.test(w)), q.warns.join('\n'));
    assert.ok(st2.gen >= g1);
    // I2b 꼴(10회차 반증 정정 ②): 더 새 흡수가 메모리 몫을 **비우지 않고** 끝났어도(넘치지 않음) 낡은 목록은 비우지 않는다 · 낡은 목록의 못 담은 값은 담지 못한 수로 세지 않는다(503 금지)
    const C = Array.from({ length: 10_000 }, (_, i) => `ccc-${i}.edge.example`);
    const oldRead2 = R.maskReadMark();   // D 를 읽은 낡은 요청
    const fresh2 = R.maskReadMark();
    const outNew = {};
    await R.maskAbsorb([...B.slice(0, 15_000), ...C.slice(0, 5_000)], [], { read: fresh2, out: outNew });   // 지금 값: B 앞 1.5만 + C 5천
    q.warns.length = 0;
    const outOld = {};
    const D = Array.from({ length: 40_000 }, (_, i) => `ddd-${i}.edge.example`);   // 낡은 요청이 읽은 목록(빈자리 3만보다 많다 — 넘친다)
    await R.maskAbsorb(D, [], { read: oldRead2, out: outOld });
    const st3 = await R.maskState();
    assert.ok(st3.overHosts.has('bbb-0.edge.example') && st3.overHosts.has('ccc-0.edge.example'), '지금 값은 남는다');
    assert.equal(st3.overHosts.size, 50_000, '낡은 목록은 빈자리만 채웠다');
    assert.equal(outOld.shortBy.h, 0, '낡은 목록의 못 담은 값은 담지 못한 수가 아니다(그 요청의 조회 계정 응답이 503 이 되지 않게)');
    assert.equal((await R.maskSeenCounts()).short.h, outNew.shortBy.h, '집계의 담지 못한 수도 새 흡수의 값 그대로');
    assert.ok(!q.warns.some((w) => /지금 등록부에 없는 값 \d+건을 버렸습니다/.test(w)), q.warns.join('\n'));
    // 번호 없이 부르면(옛 호출 · 시험) 예전처럼 지금 값 전부로 본다
    const out = {};
    await R.maskAbsorb(B, [], { out });
    assert.equal(out.shortBy.h, 0);
  } finally { q.restore(); }
  (await R.openRackDb()).exec("DELETE FROM rack_mask_seen WHERE key LIKE 'fill10-%'");
  restart();
});

test('P10-2 · P10-3 배선: 흡수는 첫 양보 전에 읽기 번호를 잡아 넘긴다', () => {
  const src = fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export async function absorbFleet('), src.indexOf('export async function absorbFleet(') + 2000);
  const iRead = fn.indexOf('const read = R.maskReadMark();'); const iTurn = fn.indexOf('await nextLoopTurn()');
  assert.ok(iRead > 0 && iTurn > iRead, '번호를 먼저');
  assert.ok(fn.includes("complete: { h: true, t: inv }, read });"));
});

// ── P10-4 ──
test('P10-4: nextLoopTurn 은 I/O 처리기 안에서도 타이머 차례를 한 번 넘긴다(setImmediate 한 번은 같은 바퀴에 이어진다)', async () => {
  const probe = (yieldFn) => new Promise((resolve) => {
    fs.readFile(new URL(import.meta.url), async () => {   // 폴 단계(I/O 처리기)
      let fired = false;
      setTimeout(() => { fired = true; }, 0);
      const t0 = Date.now(); while (Date.now() - t0 < 8) { /* 긴 동기 블록 흉내 */ }
      await yieldFn();
      resolve(fired);
    });
  });
  assert.equal(await probe(() => new Promise((r) => setImmediate(r))), false, '대조: setImmediate 한 번은 타이머를 넘기지 못한다');
  assert.equal(await probe(nextLoopTurn), true);
});

// ── P10-5 ──
test('P10-5: 주소 판정은 "맞은 구간이 있는가" — 등록 주소가 가림 글 "(주소 가림)" 그대로여도 세대 색인 판정과 범위 판정이 같다', async () => {
  const servers = [{ id: 's0', host: '(주소 가림)' }];
  const ix = M.hostIndexOf(M.fleetMaterial(servers).hosts);
  const tm = RT._textMaskOfForTest({ admin: false, showSerial: true, ix });
  for (const t of ['A (주소 가림)', '(주소 가림)', 'B 없음']) assert.equal(tm.hasHost(t), await M.scopedSerialHostHit([t], servers), t);
  assert.equal(tm.serial('A (주소 가림)'), '', '출력도 같은 판정');
  assert.equal(T.needleHit('x (주소 가림) y', ix.hostIdx), true);
  // 합친 구간이 '(주소 가림)' 인 경우(등록 주소 둘이 겹쳐 맞음 — 10회차 반증 보강)도 같다
  const two = [{ id: 'a', host: '(주소' }, { id: 'b', host: '주소 가림)' }];
  const ix2 = M.hostIndexOf(M.fleetMaterial(two).hosts);
  const tm2 = RT._textMaskOfForTest({ admin: false, showSerial: true, ix: ix2 });
  for (const t of ['A (주소 가림)', '（주소 가림） x']) assert.equal(tm2.hasHost(t), await M.scopedSerialHostHit([t], two), t);
});

// ── R10U-1 · S9-5 ──
test('R10U-1: 보내는 쪽은 기여(values) 순 — 조금 보내는 곳이 함께 올리는 큰 수집 서버를 밀어내지 않는다 · 셋이 함께 보내도 values 를 센다 · 10곳까지', async () => {
  const st = { hosts: new Set(), tags: new Set() };
  const big = (c) => Array.from({ length: 50 }, (_, i) => ({ id: `${c}${i}`, host: `shared-${i}.edge.example`, remote: true, collectorId: c }));
  const small = (c, n) => Array.from({ length: n }, (_, i) => ({ id: `${c}${i}`, host: `${c}-only-${i}.edge.example`, remote: true, collectorId: c }));
  const src = await M.materialSources([...small('s1', 3), ...small('s2', 2), ...big('fb'), ...big('fc'), ...big('fd'), ...small('s3', 1)], st, null);
  assert.deepEqual(src.slice(0, 3).map((x) => x.source), ['collector:fb', 'collector:fc', 'collector:fd']);
  assert.deepEqual(src.slice(0, 3).map((x) => [x.values, x.only]), [[50, 0], [50, 0], [50, 0]], '셋이 함께 보내는 값도 각자 values 로(변이 X11)');
  assert.deepEqual(src.slice(3).map((x) => [x.source, x.values, x.only]), [['collector:s1', 3, 3], ['collector:s2', 2, 2], ['collector:s3', 1, 1]]);
  const many = await M.materialSources(Array.from({ length: 12 }, (_, k) => small(`m${String(k).padStart(2, '0')}`, k + 1)).flat(), st, null);
  assert.equal(many.length, 10, '10곳까지(변이 X12)'); assert.equal(many[0].source, 'collector:m11');
});

// ── R10U-4 ──
test('R10U-4: 수집 시각 해석은 하나(엣지 정제 · GPU 집계) — RFC 3339 꼴(대소문자 · 소수 초 · 시간대)은 받고 느슨한 글은 받지 않는다', async () => {
  for (const [v, want] of [
    ['2025-01-01T00:00:00z', Date.parse('2025-01-01T00:00:00Z')], ['2025-01-01t00:00:00Z', Date.parse('2025-01-01T00:00:00Z')],
    ['2025-11-24T15:00:00+09:00', Date.parse('2025-11-24T15:00:00+09:00')], ['2025-11-24T15:00:00+0900', Date.parse('2025-11-24T15:00:00+09:00')],
    ['2025-01-01T00:00:00.1234567890Z', Date.parse('2025-01-01T00:00:00.123Z')], ['2025-01-01 00:00:00 UTC', Date.parse('2025-01-01T00:00:00Z')],
    ['2025-11-24', Date.parse('2025-11-24')], ['Mon, 24 Nov 2025 15:00:00 GMT', Date.parse('Mon, 24 Nov 2025 15:00:00 GMT')], [1764000000000, 1764000000000], ['1764000000000', 1764000000000],
  ]) assert.equal(invTimeMs(v), want, JSON.stringify(v));
  for (const v of ['Wed Jan 01 2025 09:00:00 GMT+0900 (Korean Standard Time)', 'Jan 2025 (admin pw hunter2, bmc 10.77.66.55)', '1/1/2025', '2025-01-01 +09', `2025-01-01${' '.repeat(70)}`, true, {}, null, ''])
    assert.equal(invTimeMs(v), null, JSON.stringify(v));
  const { stripComments } = await import('./_stripComments.js');
  const gpu = stripComments(fs.readFileSync(new URL('../src/idrac/gpuCount.js', import.meta.url), 'utf8'));
  const inv = stripComments(fs.readFileSync(new URL('../src/collector/remoteInventory.js', import.meta.url), 'utf8'));
  assert.ok(gpu.includes('const tsMs = invTimeMs;') && !/Date\.parse/.test(gpu), 'GPU 집계도 같은 함수');
  assert.ok(inv.includes("import { invTimeMs } from '../util/invTime.js';") && !/function invTimeMs/.test(inv));
});

test('lowSameLen ASCII 빠른 길 — 옛 구현과 같다(무작위 · 전 ASCII · 길이가 바뀌는 글자)', () => {
  const old = (s) => { let o = ''; for (const ch of String(s ?? '')) { const l = ch.toLowerCase(); o += l.length === ch.length ? l : ch; } return o; };
  let seed = 5; const r = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const al = 'AbcZ09.-_:@ İÅKΣ가ẞ';
  for (let t = 0; t < 20000; t += 1) { let s = ''; for (let i = r(20); i > 0; i -= 1) s += al[r(al.length)]; assert.equal(lowSameLen(s), old(s), JSON.stringify(s)); }
  for (let c = 0; c < 128; c += 1) assert.equal(lowSameLen(String.fromCharCode(c)), old(String.fromCharCode(c)));
  assert.equal(lowSameLen(null), ''); assert.equal(lowSameLen('İX'), 'İx');
});

test('R10L-1: 화면 검색 키(web rackView.js serialSearchKey)는 서버 비교 키(serialKeyOf)와 같다 — 같은 입력으로 대조', async () => {
  const L = await import(`${S}/rack/layout.js`);
  const V = await import('../../web/src/views/tools/rackView.js');
  let seed = 17; const r = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const al = ['A', 'b', 'Z', '0', '9', '-', '_', '.', ':', ' ', 'Ｆ', 'ｗ', '０', '\u3000', '\u200b', '\u00ad', '\u2060', '\ufeff', '\u00a0', '\u202f', '\t', 'İ', '가', '️'];
  for (let t = 0; t < 20000; t += 1) {
    let s = ''; for (let i = r(16); i > 0; i -= 1) s += al[r(al.length)];
    assert.equal(V.serialSearchKey(s), L.serialKeyOf(s), JSON.stringify(s));
  }
});

test('R10L-1: 서버의 주 시리얼이 서버 아닌 장비의 주 시리얼 · 다른 서버의 추가 시리얼과만 겹치면 잇는다(잇지 않는 것은 서버 둘의 주 시리얼뿐) · 겹침은 양쪽에', async () => {
  const registry = await import(`${S}/idrac/registry.js`);
  registry.importServers([{ id: 'ls1', name: 'ls1', host: 'https://bmc-ls1.mgmt.example', username: 'root', password: 'x', serviceTag: 'LSRV0001', vcenterId: 'vc-a' }], 'merge');
  const k = await okOp({ op: 'rack.add', roomId: W.room, rev: (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } })).body.rev, rack: { name: 'K1', heightU: 42 } });
  let rev = k.rev;
  const add = async (label, u, extra) => { const r = await okOp({ op: 'place.add', rackId: k.id, rev, place: { face: 'full', uStart: u, uSize: 1, label, ...extra } }); rev = r.rev; return r.id; };
  const srv = await add('srv', 1, { kind: 'server', serial: 'LSRV0001' });
  const sto = await add('sto', 2, { kind: 'storage', serial: 'TMPSTO01' });
  const s2 = await add('srv2', 3, { kind: 'server', serial: 'OTHER001', extraSerials: ['TMPEXT01'] });
  const d = await R.openRackDb();
  d.prepare('UPDATE rack_place SET serial = ? WHERE id = ?').run('ＬＳＲＶ０００１', sto);                       // 서버 아닌 장비의 **주** 시리얼(변이 T13)
  d.prepare('UPDATE rack_place SET extra_serials = ? WHERE id = ?').run(JSON.stringify(['LSRV-0001']), s2);   // 다른 **서버**의 추가 시리얼(변이 T14)
  await R._resyncForTest();
  const ix = await R.placedSerialIndex('kr');
  assert.ok(!ix.serverDups.has('lsrv0001'), JSON.stringify([...ix.serverDups]));
  const room = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: W.room } })).body;
  const by = (id) => room.places.find((x) => x.id === id);
  assert.equal(by(srv).linkState, 'linked', '서버의 주 시리얼은 하나뿐 — 잇는다');
  assert.deepEqual(by(srv).serialDupWith, ['S › R › K1 · srv2', 'S › R › K1 · sto']);
  assert.deepEqual(by(sto).serialDupWith, ['S › R › K1 · srv', 'S › R › K1 · srv2']);
  assert.equal(by(s2).linkState, 'not-found', 'srv2 는 자기 주 시리얼(OTHER001)로');
  for (const id of [srv, sto, s2]) { rev = (await okOp({ op: 'place.remove', id, rev })).rev; }
});
