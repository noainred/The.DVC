// 랙 실장도 — 2026-12-23 75회차 L 축(등록 · 대수 · 전력).
//   R75L-3(74회차가 덜 고친 것): 이름(호스트명)이 같은 서버 가운데 태그를 모르는 한 대가 먼저 오면, 나머지가 통째로 그 한 대로 보여 대수와 전력이 줄었다(5대 1,500W → 1대 300W). 순서만 바꾸면 5대였다.
//   R75L-4(71 · 72회차): 이름이 같은 iDRAC 이 한 법인에 둘일 때, 그 이름의 OS 등록을 다른 서버의 행이 말없이 가져갔다(이름을 바꾸는 행이 짝이라며 앞 서버의 OS 주소를 덮어썼다).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr75l'); const { S, KS, BM, IDR, look, up, scan } = G; after(G.done);
const INV = await import(`${S}/idrac/invCache.js`); const { getDb } = await import(`${S}/idrac/db.js`); const { allMeasuredPower } = await import(`${S}/idrac/service.js`); const { getFleetInventory } = await import(`${S}/insights/fleetInventory.js`); const { createNameClaims } = await import(`${S}/idrac/sameBox.js`);
KS.saveAccount({ name: 'ci', kind: 'idrac', username: 'root', password: 'PI' }, { by: 't' }); KS.saveAccount({ name: 'co', kind: 'os', username: 'mon', password: 'PO' }, { by: 't' });
const line = (n, corp, ip, tag, os) => `${n},${corp},${ip ? `https://${ip},ci` : ','},${tag},${os ? `${os},,co` : ',,'},central`; const code = (r) => `${r.action}${r.code ? `:${r.code}` : ''}`;
const put = async (...x) => { const { rows, ap } = await up(line(...x)); return [ap, rows[0]]; }; const os = (ip) => BM.listBmServersRaw().filter((e) => e.host.startsWith(ip)).map((e) => [e.name, e.host.slice(ip.length), e.vcenterId]).sort();

test('R75L-3 같은 호스트명 여섯 대(한 대는 태그를 모름) — 등록 순서와 누가 전력을 보냈는지에 상관없이 대수와 전력이 같다', async () => {
  const d = await getDb(); const seen = []; let n = 0; const vcenters = [{ id: 'vcC', name: 'KR' }];
  for (const order of [[0, 1, 2, 3, 4, 5], [5, 4, 3, 2, 1, 0], [3, 0, 1, 5, 2, 4]]) for (const all of [true, false]) {
    n += 1; const net = `10.80.${n}.`; const name = `localhost${n}`; for (const i of order) scan(`${net}${i + 1}`, i ? `DELL${n}0${i}` : '', 'vcC', 'P1', name); d.insertMany(order.filter((i) => all || i).map((i) => ({ serverId: `${net}${i + 1}`, watts: 300, ts: Date.now() })));
    const pw = (await allMeasuredPower({ hosts: [] })).filter((x) => String(x.serverId).startsWith(net)); const bm = (await getFleetInventory({ hosts: [], vcenters })).bareMetal.filter((b) => String(b.serverId).startsWith(net)); seen.push([pw.length, pw.reduce((a, x) => a + x.watts, 0), bm.length]);
  }
  assert.deepEqual(seen, seen.map(() => [5, 1500, 5]), '태그를 모르는 한 대는 이름으로 겹친 것으로 친다(예전 그대로 — 같은 장비를 두 번 세지 않는 쪽)');
});

test('R75L-3 값을 보내지 않은 서버의 태그도 근거다 — 등록부가 둘을 따로 갖고 있으면, 원격이 알린 것이 어느 것인지 헷갈리지 않는다', () => {
  const mk = (source) => (x, vcenterId = 'vcC') => ({ source, collectorId: 'c1', remoteAgent: 'ea', serviceTag: x && `TAG-${x}`, vcenterId }); const [i, r, e, o] = ['idrac', 'remote', 'edge', 'ome'].map(mk);
  const count = (list, known = list) => { const c = createNameClaims(known); let n = 0; for (const x of list) { if (c.same(['h'], x)) continue; n += 1; c.add(['h'], x); } return n; };
  const orders = (l) => (l.length < 2 ? [l] : l.flatMap((x, at) => orders(l.filter((_, q) => q !== at)).map((y) => [x, ...y]))); const T = [
    ['한 등록부의 셋', [i('A'), i('B'), i('C')], 3], ['한 등록부 — 태그를 모르는 것이 섞임', [i('A'), i('B'), i('')], 2], ['두 등록부가 같은 둘을 앎', [i('A'), i('B'), r('A'), r('B')], 2], ['엣지가 하나를 더 앎', [i('A'), r('A'), r('B')], 2], ['법인이 다른 같은 이름', [i('A', 'vcC'), r('B', 'vcD')], 2], ['법인이 같고 태그가 다르게 적힘(한 장비)', [i('A'), r('B')], 1],
    ['같은 태그는 법인 · 출처가 달라도 한 대', [i('A', 'vcC'), r('A', 'vcD'), e('A', '')], 1], ['엣지 · 원격이 다른 둘을 앎', [r('A'), e('A'), r('B'), e('B')], 2], ['OME 는 이름으로 겹친다', [i('A'), o('A'), o('')], 1], ['OME 가 겹친 태그의 다른 법인 서버까지 빠지지 않는다', [i('A', 'vcC'), o('B', 'vcD'), e('B', 'vcD')], 2]];
  for (const [name, list, want] of T) for (const l of orders(list)) if (name[0] !== 'O' || l[0].source === 'idrac') assert.equal(count(l), want, `${name}: ${l.map((x) => `${x.source}/${x.serviceTag}`).join(' ')}`);
  // 알려 준 것이 있어야 가려지는 것: 값을 보낸 것은 i(A) · r(B) 뿐이지만 등록부에는 B 도 따로 있다
  assert.deepEqual([count([i('A'), r('B')]), count([i('A'), r('B')], [i('A'), i('B'), r('B')])], [1, 2]); const c = createNameClaims([null, undefined]); assert.equal(c.same([], i('')), ''); c.add([], i('Z')); assert.equal(c.same([], r('Z', 'vcD')), 'tag-z', '이름이 없어도 태그로 찾는다');
  // 이름을 여러 개 가진 서버 — 하나만 맞아도 겹친다 · 법인이 맞는 장비가 먼저다
  // 이름으로만 센 장비(OME)의 태그도 견준다 · 다른 장비를 만나도 같은 묶음의 다음 장비까지 본다
  const q = createNameClaims([i('A'), i('B')]); q.add(['h'], o('A')); assert.equal(q.same(['h'], i('B')), '', 'OME 의 A 와 등록부의 B 는 다른 장비다'); q.add(['h'], i('B')); assert.equal(q.same(['h'], i('A')), 'h');
  const g = createNameClaims([i('A'), i('C'), e('A'), e('B')]); g.add(['h'], e('A')); g.add(['h'], e('B')); assert.equal(g.same(['h'], i('C')), 'h', 'A 와는 다르지만 B 와는 같을 수 있다');
  const m = createNameClaims([i('A', ''), i('B', 'vcC'), r('Q', 'vcC'), r('R', 'vcC')]); m.add(['a1', 'x'], i('A', '')); m.add(['b1', 'x'], i('B', 'vcC')); assert.equal(m.same(['none', 'x'], r('Q', 'vcC')), 'x'); assert.equal(m.same(['b1'], r('R', 'vcC')), '', 'B 가 Q 를 품었으니 같은 등록부의 R 은 다른 장비다'); assert.equal(m.same(['a1'], r('R', 'vcC')), 'a1');
});

test('R75L-3 서버 수천 대가 같은 이름이어도 느려지지 않는다 — 대수를 네 배로 늘려도 시간은 대략 네 배(비율)', () => {
  const cost = (N) => { const l = Array.from({ length: N }, (_, k) => ({ source: ['idrac', 'remote', 'edge'][k % 3], collectorId: 'c1', remoteAgent: 'ea', serviceTag: `T${k}`, vcenterId: `v${k % 28}` })); let best = Infinity; for (let z = 0; z < 3; z += 1) { const t = process.cpuUsage(); const c = createNameClaims(l); for (const x of l) if (!c.same(['localhost'], x)) c.add(['localhost'], x); const u = process.cpuUsage(t); best = Math.min(best, u.user + u.system); } return best; };
  cost(500); const a = cost(1500); const b = cost(6000); assert.ok(b / Math.max(a, 2000) < 24, `${a} → ${b}µs`);
});

test('R75L-4 이름이 같은 iDRAC 이 둘 — 이름을 바꾸는 행은 그 이름의 OS 등록을 가져가지 않고 새로 등록한다 · 이름을 두면 어느 서버의 것인지 묻는다', async () => {
  scan('10.81.1.1', 'LT1', 'vcC', 'PI', 'db01'); scan('10.81.1.2', 'LT2', 'vcC', 'PI', 'db01'); let [ap] = await put('db01', 'KR-CENTRAL', '10.81.1.2', 'LT2', '10.81.2.2'); assert.equal(ap.ok, true); assert.deepEqual(os('10.81.2.'), [['db01', '2', 'vcC']]);
  const r = (await look(line('db01', 'KR-CENTRAL', '10.81.1.1', 'LT1', '10.81.2.9'))).rows[0]; assert.equal(r.action, 'reject', JSON.stringify(r)); assert.match(r.reason, /이름이 ‘db01’ 인 iDRAC 이 둘 이상이라 등록된 OS 계정이 어느 서버의 것인지 모릅니다/); assert.doesNotMatch(r.reason, /OS 등록이 둘 이상/);
  let row; [ap, row] = await put('db09', 'KR-CENTRAL', '10.81.1.1', 'LT1', '10.81.2.9'); assert.equal(ap.ok, true); assert.deepEqual(os('10.81.2.'), [['db01', '2', 'vcC'], ['db09', '9', 'vcC']], '앞 서버의 OS 등록이 그대로다'); assert.deepEqual([row.idrac, row.os, row.changes], ['update', 'new', ['name', 'idrac_cred']]); assert.match(row.warnings.find((w) => w.code === 'pair-unsure')?.text || '', /이 서버의 것인지 모릅니다\(그 이름의 iDRAC 이 이 법인에 둘 이상이거나, 스캔이 읽은 호스트명만 같습니다\) — 그대로 둡니다.*OS ‘db01’/);
  // 주소로 확인되면 이 서버의 것이다 — 이름을 바꿔도 따라간다
  [ap] = await put('db02', 'KR-CENTRAL', '10.81.1.2', 'LT2', '10.81.2.2'); assert.equal(ap.ok, true); assert.deepEqual(os('10.81.2.'), [['db02', '2', 'vcC'], ['db09', '9', 'vcC']]); assert.equal(code((await look(line('db02', 'KR-CENTRAL', '10.81.1.2', 'LT2', '10.81.2.2'))).rows[0]), 'unchanged');
});

test('R75L-4 그대로 두는 OS 등록이 있으면 말한다 — iDRAC 만 적은 행도 · 이름이 그대로거나 그 OS 주소를 적었거나 하나뿐이면 말하지 않는다', async () => {
  scan('10.83.1.1', 'WT1', 'vcC', 'PI', 'ap1'); scan('10.83.1.2', 'WT2', 'vcC', 'PI', 'ap1'); await put('ap1', 'KR-CENTRAL', '10.83.1.2', 'WT2', '10.83.2.2'); const says = async (...x) => { const r = (await look(line(...x))).rows[0]; return [r.action, r.warnings.map((w) => w.code).filter((c) => /^pair-/.test(c)).join()]; };
  assert.deepEqual(await says('ap9', 'KR-CENTRAL', '10.83.1.1', 'WT1', ''), ['update', 'pair-unsure']); assert.deepEqual(await says('ap1', 'KR-CENTRAL', '10.83.1.1', 'WT1', ''), ['update', '']); assert.deepEqual(await says('ap9', 'KR-CENTRAL', '10.83.1.2', 'WT2', '10.83.2.2'), ['update', '']);
  IDR.removeServer('10.83.1.2'); assert.deepEqual(await says('ap9', 'KR-CENTRAL', '10.83.1.1', 'WT1', ''), ['update', 'pair-left']);
});

test('R75L-4 다른 법인으로 옮기는 행도 — 이름이 같은 둘 가운데 한 대만 옮기면 남은 서버의 OS 등록은 그 법인에 남는다', async () => {
  scan('10.82.1.1', 'MT1', 'vcC', 'PI', 'web1'); scan('10.82.1.2', 'MT2', 'vcC', 'PI', 'web1'); assert.equal((await put('web1', 'KR-CENTRAL', '10.82.1.2', 'MT2', '10.82.2.2'))[0].ok, true);
  const [ap] = await put('web1', 'DE', '10.82.1.1', 'MT1', '10.82.2.9'); assert.equal(ap.ok, true); assert.deepEqual(os('10.82.2.'), [['web1', '2', 'vcC'], ['web1', '9', 'vcD']]); assert.equal(IDR.loadRegistry().find((e) => e.serviceTag === 'MT1').vcenterId, 'vcD'); assert.equal(INV.getInventory('10.82.1.1') ?? null, null);
});

test('짝을 이름으로 잇는 규칙(rowIdentity 규칙 7) — 그 이름의 iDRAC 이 하나면 예전처럼 짝이다', async () => {
  const { makeRowIdentity } = await import(`${S}/bmusage/onboard/rowIdentity.js`); const k = (h) => String(h || '').replace(/^https:\/\//, ''); const I = (id, host, serviceTag, name = 'a', vcenterId = 'v1') => ({ id, name, host, serviceTag, vcenterId }); const O = (id, host, name = 'a', vcenterId = 'v1') => ({ id, name, host, port: 22, vcenterId });
  const ask = (idr, osr, q) => { const w = makeRowIdentity({ idr, osr, idracKeyOf: k, hostKeyOf: k }).of({ vc: 'v1', port: null, ...q }); return [w.exIdr?.id || '', w.exOs?.id || '', w.many, w.others.map((x) => x.e.id).join()]; }; const two = [I('i1', 'h1', 'T1'), I('i2', 'h2', 'T2')];
  assert.deepEqual(ask([two[0]], [O('o1', 'p1')], { name: 'b', tag: 'T1', ik: 'h1', oh: 'p9' }), ['i1', 'o1', '', ''], '하나면 짝');
  assert.deepEqual(ask(two, [O('o1', 'p1')], { name: 'b', tag: 'T1', ik: 'h1', oh: 'p9' }), ['i1', '', '', ''], '둘이면 새 OS 등록'); assert.deepEqual(ask(two, [O('o1', 'p1')], { name: 'a', tag: 'T1', ik: 'h1', oh: 'p9' }), ['i1', '', 'pair', ''], '이름이 그대로면 묻는다');
  assert.deepEqual(ask(two, [O('o1', 'p1')], { name: 'a', tag: 'T1', ik: 'h1', oh: 'p1' }), ['i1', 'o1', '', ''], '주소가 맞으면 이 서버의 것'); assert.deepEqual(ask(two, [O('o1', 'p1'), O('o2', 'p9', 'c')], { name: 'a', tag: 'T1', ik: 'h1', oh: 'p9' }), ['i1', 'o2', '', 'o1'], '주소로 찾은 다른 이름의 것을 쓰면, 이름이 같은 것이 따로 있다고 말한다');
  const mv = makeRowIdentity({ idr: two, osr: [O('o1', 'p1')], idracKeyOf: k, hostKeyOf: k }).of({ name: 'a', vc: 'v2', tag: 'T2', ik: 'h2', oh: 'p1', port: 2222 }); assert.deepEqual([mv.exOs?.id, mv.unsure], ['o1', null], '법인과 포트를 함께 바꾸는 행 — 고치는 OS 등록을 두고 ‘모릅니다’ 라고 말하지 않는다');
  assert.deepEqual(ask([I('i1', 'h1', 'T1'), I('i2', 'h2', 'T2', 'a', 'v2')], [O('o1', 'p1')], { name: 'b', tag: 'T1', ik: 'h1', oh: 'p9' }), ['i1', 'o1', '', ''], '다른 법인의 같은 이름은 세지 않는다');
});
