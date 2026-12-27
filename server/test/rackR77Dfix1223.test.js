/**
 * 랙 실장도 77회차 S 축 ② — 이 주소에 **지금 어느 장비가 있는가**(R77S-1 · 2 · 3 · 6 · R77L-1 · 3).
 *  75 · 76회차는 말하는 쪽마다 '이쪽이 먼저' 를 정해, 고칠 때마다 다른 쪽의 새 태그를 놓치고 앞 장비의 비밀번호를 새 장비로 보냈다. 77회차에 규칙을 하나로 다시 썼다(`idrac/deviceTag.js decideDevice`).
 *  여기는 규칙 · 등록부 · 엣지가 싣는 칸(`dev`) · 중앙이 받는 칸 — 회차까지 이은 시험은 rackR77Efix1223.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';

process.env.DATA_SOURCE = 'live';
const T = await import('../src/idrac/deviceTag.js'); const I = await import('../src/idrac/registry.js'); const V = await import('../src/idrac/invCache.js'); const H = await import('../src/bmusage/onboard/moveHold.js');
const N = await import('../src/pwrotate/deviceNow.js'); const RI = await import('../src/collector/remoteInventory.js'); const FL = await import('../src/central/fleet.js'); const { buildExport } = await import('../src/collector/agent.js');
const FP = await import('../src/agent/fleetPush.js'); const { config } = await import('../src/config.js'); const { store } = await import('../src/store.js');
const real = Date.now; const M = 60_000; const HR = 60 * M; const at = async (ms, fn) => { Date.now = () => real() + ms; try { return await fn(); } finally { Date.now = real; } };
after(() => { Date.now = real; });
const say = (d) => (d.split ? `갈림 ${[...d.tags].sort().join()}` : d.tag); const r = (tag, t) => ({ tag, read: true, at: t }); const w = (tag, t = null) => ({ tag, read: false, at: t });
const add = (id, ip, tag = '', o = {}) => { const x = I.addServer({ id, name: id, host: `https://${ip}`, username: 'root', password: 'P', vcenterId: 'vcE', serviceTag: tag, ...o }); assert.ok(x.ok, x.reason); return () => I.loadRegistry().find((e) => e.id === id); };
const inv = (tag, t = Date.now()) => ({ system: { serviceTag: tag }, collectedAt: t });
/** place = 그 항목을 맡은 자리. 엣지 이름은 등록부의 법인으로 정한다(vcE → Edge-A · vcF → Edge-B · 나머지 이 포탈). */
const place = (e) => ({ vcE: 'edge:Edge-A', vcF: 'edge:Edge-B' }[e.vcenterId] || 'local'); const see = (e, p = place) => say(N.deviceReader({ list: I.loadRegistryShared, held: () => H.heldEntries('idrac'), heldClaim: H.heldClaim, place: p })(e));
const PULL = (rows, o) => RI.setCollectorServers('Edge-A', 'KR', rows.map(([ip, tag, x = {}]) => ({ id: `r-${ip}`, name: 'e', host: `https://${ip}`, vcenterId: 'vcE', serviceTag: tag, type: 'idrac', ...x })), o);
const PUSH = (rows, { agent = 'Edge-A', verified = true } = {}) => FL.setEdgeFleet(agent, rows.map(([ip, tag, x = {}]) => ({ fleetId: `${ip}-${tag}`, name: 'e', serviceTag: tag, model: 'R750', vcenterId: 'vcE', source: 'idrac', mgmtHost: ip, ...x })), new Date().toISOString(), { verified });
const dev = (tag, age = 0, read = true) => ({ dev: { tag, read, age } });

test('규칙 — 장비가 답한 가장 새 태그가 답이다 · 그 뒤에 적힌 다른 태그가 있거나 앞뒤를 모르는데 다르면 답하지 않는다', () => {
  const now = 1_790_000_000_000; const d = (...c) => say(T.decideDevice(c, now));
  assert.equal(d(), ''); assert.equal(d(w('')), ''); assert.equal(d(w('a')), 'a'); assert.equal(d(w('a'), w('a', now - 1)), 'a'); assert.equal(d(r('a', null), w('')), 'a');
  assert.equal(d(r('b', now - M), r('a', now - HR)), 'b', '나중에 읽은 것'); assert.equal(d(r('b', now - M), w('a', now - HR)), 'b', '읽은 뒤에 적힌 것이 없다'); assert.equal(d(w('b', now - M), r('a', now - HR)), '갈림 a,b', '읽은 뒤에 다른 태그가 적혔다');
  assert.equal(d(r('b', now - T.FRESH_MS), w('a')), 'b', '언제 적힌지 모르는 등록값은 갓 읽은 것을 막지 않는다'); assert.equal(d(r('b', now - T.FRESH_MS - 1), w('a')), '갈림 a,b', '읽은 지 오래면 모른다');
  assert.equal(d(r('b', now - M), r('a', null)), '갈림 a,b', '읽은 때를 모르는 다른 태그'); assert.equal(d(w('a'), w('b')), '갈림 a,b'); assert.equal(d(w('a', now - M), w('b', now - HR)), '갈림 a,b', '적힌 것끼리는 새것도 답이 아니다');
  assert.equal(d(r('a', now - M), r('b', now - M)), '갈림 a,b', '같은 때 다르게 답했다'); assert.equal(d(r('b', now + HR), r('a', now - M)), '갈림 a,b', '앞선 시계의 시각은 모르는 것이다'); assert.equal(d(r('b', now + 30_000), r('a', now - M)), 'b');
  assert.deepEqual(T.decideDevice([w('a'), w('b')], now), { tag: '', split: true, tags: ['a', 'b'], at: null, read: false }, '갈리면 태그 하나를 답하지 않는다'); assert.equal(d(r('c', now - M), r('b', now - HR), w('a', now - 2 * HR)), 'c'); assert.equal(d(r('c', now - HR), r('b', now - 2 * HR), w('a', now - M)), '갈림 a,b,c');
});

test('엣지가 싣는 칸 — 시각 대신 몇 초 전 · 엉뚱한 값은 모름이 되고, 모양이 아니면 그 칸이 없는 옛 엣지와 같다', () => {
  const now = 1_790_000_000_000; assert.deepEqual(T.packClaim(r('a', now - 90_400), now), { tag: 'a', read: true, age: 90 }); assert.deepEqual(T.packClaim(w('a'), now), { tag: 'a', read: false, age: null });
  assert.equal(T.packClaim(r('a', now + HR), now).age, null, '엣지 시계가 앞서 있던 때의 것'); assert.equal(T.packClaim(r('a', now + 30_000), now).age, 0); assert.equal(T.packClaim(r('x'.repeat(300), now), now).tag.length, 64);
  for (const bad of [null, undefined, 'TAG', 7, [], [{ tag: 'A' }]]) assert.equal(T.sanitizeDev(bad), null);
  for (const age of [-1, NaN, Infinity, '5', null, 1e9, {}]) assert.equal(T.sanitizeDev({ tag: 'A', read: true, age }).age, null, String(age)); assert.deepEqual(T.sanitizeDev({ tag: ' TAGAAA1 ', read: 'yes', age: 1.6, evil: 1 }), { tag: 'tagaaa1', read: false, age: 2 });
  for (const tag of [{}, 7, null, 'To Be Filled By O.E.M.', '']) assert.equal(T.sanitizeDev({ tag, read: true, age: 0 }).tag, '', JSON.stringify(tag)); assert.equal(T.sanitizeDev({ tag: 'z'.repeat(5000) }).tag.length <= 64, true);
  assert.deepEqual(T.edgeClaim({ tag: 'a', read: true, age: 60 }, now), { tag: 'a', read: true, at: now - 60_000 - 120_000 }, '오가는 시간만큼 더 옛것으로'); assert.equal(T.edgeClaim({ tag: 'a', read: true, age: null }, now).at, null); assert.equal(T.edgeClaim({ tag: 'a', read: true, age: 5 }, 0).at, null, '받은 때를 모른다');
});

test('0폭 글자 · 전각으로 적힌 태그도 같은 장비다', () => { assert.equal(T.idracClaim({ id: 'none', serviceTag: 'ＴＡＧ\u200bＡＡＡ1' }, () => null).tag, T.idracClaim({ id: 'none', serviceTag: 'tagaaa1' }, () => null).tag); });

test('등록부 — 태그가 새로 적힌 때를 안다: 등록 · 고침 · 스캔 · 그대로인 저장은 아니다 · 지우면 잊는다', async () => {
  const e = add('W1', '10.93.1.1', 'TAGAAA1', { vcenterId: 'vcC' }); const c = () => { const x = T.idracClaim(e()); return [x.tag, x.read, x.at !== null]; };
  assert.deepEqual(c(), ['tagaaa1', false, true]); const t0 = T.idracClaim(e()).at; await at(HR, () => { I.updateServer('W1', { name: '이름만', serviceTag: 'TAGAAA1' }); }); assert.equal(T.idracClaim(e()).at, t0, '태그가 그대로인 저장이 새로 적힌 것이 됐다');
  await at(2 * HR, () => { I.updateServer('W1', { serviceTag: 'TAGBBB2' }); }); assert.deepEqual([c()[0], T.idracClaim(e()).at > t0], ['tagbbb2', true]);
  const s = I.registerScanned([{ ip: '10.93.1.1', serviceTag: 'TAGBBB2', hostName: '' }], 'root', 'P', 'merge', 'vcC'); assert.ok(s.ok); const same = I.loadRegistry().filter((x) => x.host.includes('10.93.1.1')); assert.ok(same.some((x) => T.idracClaim(x).read), '스캔이 방금 장비에게 물은 태그다');
  I.removeServersBatch(same.map((x) => x.id)); const e2 = add('W1', '10.93.1.1', '', { vcenterId: 'vcC' }); assert.deepEqual([T.writtenClaim(e2()).at !== null, T.idracClaim(e2()).tag], [true, ''], '태그 없이 새로 등록한 때도 안다 — 그 전에 들은 말은 이 등록의 것이 아니다');
});

test('등록부 — 다른 태그로 고치거나 주소를 바꾸면 앞 장비의 인벤토리를 버리고, 그 전에 시작해 늦게 끝난 읽기는 받지 않는다(R77S-1)', async () => {
  const e = add('L1', '10.93.2.1', 'TAGAAA1', { vcenterId: 'vcC' }); V.setInventory('L1', inv('TAGAAA1')); const mark = V.staleMarkOf('L1');
  I.updateServer('L1', { serviceTag: 'TAGBBB2' }); assert.equal(V.getInventory('L1'), null); assert.equal(V.setInventory('L1', inv('TAGAAA1'), { mark }), false, '늦은 읽기가 앞 장비를 도로 넣었다'); assert.equal(T.idracTagNow(e()), 'tagbbb2');
  const m2 = V.staleMarkOf('L1'); assert.equal(V.setInventory('L1', inv('TAGBBB2'), { mark: m2 }), true); assert.equal(V.setInventory('L1', inv('TAGAAA1'), { mark }), false, '새 장비를 읽은 뒤에 끝난 옛 읽기'); assert.equal(T.idracClaim(e()).read, true);
  I.updateServer('L1', { host: 'https://10.93.2.9' }); assert.equal(V.getInventory('L1'), null); assert.equal(V.setInventory('L1', inv('TAGBBB2'), { mark: m2 }), false);
});

test('인벤토리 — 한 번 못 읽으면 마지막 태그를 **그때의 시각** 과 함께 남긴다 · 시계가 앞서 있던 때의 것은 다시 읽는다', () => {
  const t = real() - 5 * HR; V.setInventory('Z1', inv('TAGAAA1', t)); V.setInventory('Z1', { system: {}, collectedAt: real() }); assert.deepEqual(T.idracClaim({ id: 'Z1', serviceTag: 'TAGZZZ9' }), { tag: 'tagaaa1', read: true, at: t }); V.setInventory('Z1', { system: {}, collectedAt: real() + 1 }); assert.equal(V.getInventory('Z1').lastTagAt, t);
  V.setInventory('Z2', inv('A', real() + HR)); assert.equal(V.inventoryStale('Z2', 30 * M), true); V.setInventory('Z2', inv('A')); assert.equal(V.inventoryStale('Z2', 30 * M), false); V.removeInventory('Z1'); V.removeInventory('Z2');
  // 등록 하나가 하는 말 — 지금 태그 · 전에 읽은 태그 가운데 나중에 읽은 것이다. 앞선 시계로 적힌 때는 모르는 것이라 때를 아는 것에 진다
  const say = (tag, at, last, lastAt) => { const x = T.idracClaim({ id: 'none2' }, () => ({ system: { serviceTag: tag }, collectedAt: at, lastTag: last, lastTagAt: lastAt })); return [x.tag, x.at]; }; const n = real();
  assert.deepEqual(say('TAGNEW1', n - HR, 'TAGOLD1', n - 2 * HR), ['tagnew1', n - HR]); assert.deepEqual(say('TAGOLD1', n - 2 * HR, 'TAGNEW1', n - HR), ['tagnew1', n - HR]); assert.deepEqual(say('TAGFAST', n + HR, 'TAGKNOW', n - HR), ['tagknow', n - HR]); assert.deepEqual(say('TAGFAST', n + HR, '', null), ['tagfast', null]);
});

test('엣지가 싣는 말 — 당겨 가는 본문과 밀어 올리는 본문이 같은 태그를 말한다 · 한 번 못 읽어도 장비가 답한 새 태그다(R77S-3)', { timeout: 60_000 }, async () => {
  const e = add('X1', '10.93.3.1', 'TAGXAA1'); let body = null; const srv = http.createServer((q, s) => { const b = []; q.on('data', (x) => b.push(x)); q.on('end', () => { const raw = Buffer.concat(b); body = JSON.parse(q.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(raw) : raw); s.setHeader('content-type', 'application/json'); s.end('{"ok":true}'); }); });
  await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); }); const was = { ...config.agent }; const snap = store.snapshot; const { log, warn } = console; console.log = console.warn = () => {};
  try {
    Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${srv.address().port}`, centralToken: 't', name: 'Edge-A' }); store.snapshot = { vcenters: [], hosts: [], vms: [], datastores: [], generatedAt: new Date().toISOString() }; FP._setFleetWithholdSinceForTest(null, null);
    const both = async () => { const ex = (await buildExport()).servers.find((x) => x.id === 'X1'); const p = await FP.pushFleetNow(); assert.ok(p.ok, JSON.stringify(p)); return [ex, body.baremetal.find((x) => x.mgmtHost === '10.93.3.1')]; };
    V.setInventory('X1', inv('TAGXBB2', real() - 10 * M)); for (const x of await both()) { assert.deepEqual([x.dev.tag, x.dev.read, Math.round(x.dev.age / 60)], ['tagxbb2', true, 10]); }
    V.setInventory('X1', { system: {}, collectedAt: real() }); for (const x of await both()) assert.deepEqual([x.dev.tag, x.dev.read, Math.round(x.dev.age / 60)], ['tagxbb2', true, 10], '못 읽은 한 번에 등록부의 옛 태그로 돌아갔다');
    V.removeInventory('X1'); for (const x of await both()) assert.deepEqual([x.dev.tag, x.dev.read], ['tagxaa1', false]); void e;
  } finally { Object.assign(config.agent, was); store.snapshot = snap; console.log = log; console.warn = warn; srv.close(); }
});

test('중앙 — 엣지가 읽은 새 태그가 등록부의 옛 태그를 이기고, 밀어 올린 것과 당긴 것 가운데 나중에 읽은 것을 듣는다 · 그 뒤 사람이 고친 태그와는 엇갈린다(R77S-1 · 6)', async () => {
  const ip = '10.93.4.1'; const e = add('E1', ip, 'TAGAAA1');
  await at(HR, () => { PULL([[ip, 'TAGAAA1', dev('TAGBBB2')]]); assert.equal(see(e()), 'tagbbb2'); });
  await at(HR + 10 * M, () => { PUSH([[ip, 'TAGAAA1', dev('TAGCCC3', 60)]]); assert.equal(see(e()), 'tagccc3'); PUSH([[ip, 'TAGAAA1', dev('TAGCCC3', 3600)]]); assert.equal(see(e()), 'tagbbb2', '받은 때가 아니라 읽은 때로 견준다'); PUSH([]); });
  await at(HR + 20 * M, () => { I.updateServer('E1', { serviceTag: 'TAGDDD4' }); assert.equal(see(e()), '갈림 tagbbb2,tagddd4', '그 뒤에 고친 등록을 엣지의 옛 말이 이겼다'); });
  await at(HR + 40 * M, () => { PULL([[ip, 'TAGDDD4', dev('TAGDDD4')]]); assert.equal(see(e()), 'tagddd4'); });
  await at(HR + 50 * M, () => { I.updateServer('E1', { serviceTag: 'TAGEEE5' }); I.updateServer('E1', { serviceTag: 'TAGDDD4' }); assert.equal(see(e()), 'tagddd4', '되돌린 등록'); });
  PULL([]);
});

test('중앙 — 엣지가 맡은 서버에서 이 포탈이 읽은 것은 듣지 않고, 다른 엣지 · 다른 포트 · 확인되지 않은 이름 · 다른 엣지가 답한 목록도 듣지 않는다', async () => {
  const ip = '10.93.5.1'; const e = add('F1', ip, 'TAGAAA1'); const far = add('F2', ip, 'TAGFFF6', { vcenterId: 'vcF' }); add('F3', ip, 'TAGCCC3', { vcenterId: 'vcC' });
  await at(HR, () => {
    V.setInventory('F1', inv('TAGXXX9', Date.now())); assert.equal(see(e()), 'tagaaa1', '이 포탈의 망에 있는 같은 사설 주소의 다른 장비'); assert.equal(see(far()), 'tagfff6'); V.removeInventory('F1');
    PULL([[`${ip}:8443`, 'TAGPPP1', dev('TAGPPP1')]]); assert.equal(see(e()), 'tagaaa1', '포트포워딩한 다른 iDRAC'); PULL([[ip, 'TAGBBB2', dev('TAGBBB2')]], { foreign: true }); assert.equal(RI.collectorServersShared('Edge-A'), null); assert.equal(see(e()), 'tagaaa1');
    PUSH([[ip, 'TAGBBB2', dev('TAGBBB2')]], { verified: false }); assert.equal(see(e()), 'tagaaa1'); PUSH([[ip, 'TAGBBB2', dev('TAGBBB2')]], { agent: 'edge-a' }); assert.deepEqual([see(e()), see(far())], ['tagbbb2', 'tagfff6'], '이름의 대소문자만 다른 같은 엣지 · 다른 엣지의 같은 주소');
  });
  PULL([]); PUSH([], { agent: 'edge-a' });
  // 이 포탈에서 스캔한 태그는 '읽은 것' 이 아니라 적힌 것이다 — 엣지가 읽은 뒤에 적혔으면 갈린다 · 이름의 대소문자만 다른 기록이 둘이면 나중에 받은 쪽
  const ip2 = '10.93.5.2'; const g = add('F4', ip2, ''); await at(HR, () => PULL([[ip2, 'TAGBBB2', dev('TAGBBB2')]])); await at(HR + 10 * M, () => { const x = I.registerScanned([{ ip: ip2, serviceTag: 'TAGAAA1', hostName: '' }], 'root', 'P', 'merge', 'vcE'); assert.ok(x.ok); const it = I.loadRegistry().filter((y) => y.host.includes(ip2)); assert.ok(it.some((y) => T.idracClaim(y).read)); for (const y of it) assert.equal(see(y), '갈림 tagaaa1,tagbbb2'); }); void g; PULL([]);
  const ip3 = '10.93.5.3'; const q = add('F5', ip3, ''); await at(HR, () => PUSH([[ip3, 'TAGBBB2', dev('TAGBBB2')]])); await at(HR + 10 * M, () => { PUSH([[ip3, 'TAGCCC3', dev('TAGCCC3')]], { agent: 'edge-a' }); assert.equal(see(q()), 'tagccc3'); }); await at(HR + 20 * M, () => { PUSH([[ip3, 'TAGDDD4', dev('TAGDDD4')]]); assert.equal(see(q()), 'tagddd4'); }); PUSH([]); PUSH([], { agent: 'edge-a' });
});

test('중앙 — 엣지가 등록부를 못 읽어 직전 목록을 붙잡는 동안 그 목록은 새것이 되지 않는다(R77S-2 · R77L-1)', async () => {
  const ip = '10.93.6.1'; const e = add('H1', ip, 'TAGAAA1'); await at(HR, () => PUSH([[ip, 'TAGAAA1', dev('TAGAAA1')]])); await at(HR + 5 * M, () => PULL([[ip, 'TAGBBB2', dev('TAGBBB2')]])); await at(HR + 6 * M, () => assert.equal(see(e()), 'tagbbb2'));
  for (const m of [10, 20, 30]) await at(HR + m * M, () => { const k = FL.holdEdgeFleet('Edge-A', { registryUnreadable: { code: 'EACCES' } }); assert.equal(k.kept, 1); assert.equal(see(e()), 'tagbbb2', `${m}분`); });
  PULL([]); PUSH([]);
});

test('옛 엣지(dev 칸 없음) — 인벤토리로 읽은 것은 그때의 말 · 밀어 올린 태그는 언제 읽었는지 모른다: 다르면 기다린다', async () => {
  const ip = '10.93.7.1'; const e = add('O1', ip, 'TAGAAA1'); await at(HR, () => { PULL([[ip, 'TAGAAA1', { inv: inv('TAGBBB2', Date.now()) }]]); assert.equal(see(e()), 'tagbbb2'); });
  await at(HR + M, () => { PUSH([[ip, 'TAGAAA1']]); assert.equal(see(e()), '갈림 tagaaa1,tagbbb2'); PUSH([[ip, 'TAGBBB2']]); assert.equal(see(e()), 'tagbbb2'); PULL([]); assert.equal(see(e()), '갈림 tagaaa1,tagbbb2'); }); PUSH([]);
  await at(2 * HR, () => { PULL([[ip, 'TAGAAA1', { inv: inv('TAGBBB2', Date.now() + 5 * HR) }]]); assert.equal(see(e()), '갈림 tagaaa1,tagbbb2', '시계가 앞선 엣지가 언제 읽었는지는 모른다'); }); PULL([]);
});

test('이 포탈의 두 등록 — 어느 쪽으로 물어도 답이 같다 · 맡은 곳이 다르면 섞지 않는다 · 옛 쪽을 고쳐도 새로 읽은 것을 잊지 않는다(R77S-1)', async () => {
  const ip = '10.93.8.1'; const a = add('T1', ip, 'TAGAAA1', { vcenterId: 'vcC' }); V.setInventory('T1', inv('TAGAAA1', real())); assert.equal(see(a()), 'tagaaa1');
  await at(HR, () => { const s = I.registerScanned([{ ip, serviceTag: 'TAGBBB2', hostName: '' }], 'root', 'P2', 'merge', 'vcD'); assert.ok(s.ok); }); const b = () => I.loadRegistry().find((x) => x.id === ip); assert.ok(b());
  await at(HR + M, () => { assert.deepEqual([see(a()), see(b())], ['tagbbb2', 'tagbbb2']); assert.equal(see(a(), (x) => (x.id === 'T1' ? 'local' : 'edge:Edge-A')), 'tagaaa1', '맡은 곳이 다른 같은 사설 주소'); assert.equal(see(a(), () => 'conflict'), 'tagaaa1', '맡은 곳을 정할 수 없으면 같은 망인지 모른다'); I.updateServer('T1', { name: 'T1x' }); assert.equal(see(a()), 'tagbbb2'); });
  await at(HR + 2 * M, () => { I.updateServer('T1', { serviceTag: 'TAGCCC3' }); assert.equal(see(b()), '갈림 tagbbb2,tagccc3'); });
});

test('엣지로 옮기려고 보관했다가 되살린 항목 — 보관 중에도 되살린 뒤에도 장비가 답해 둔 태그를 잃지 않고, 그때가 지금이 되지도 않는다(R77S-1)', async () => {
  const ip = '10.93.9.1'; const e = add('K1', ip, 'TAGKAA1', { vcenterId: 'vcC' }); const t = real() + HR; V.setInventory('K1', inv('TAGKBB2', t));
  await at(2 * HR, () => {
    const h = H.addHold([{ name: 'k1', corp: 'vcC', agent: 'edge-a', os: null, idrac: e() }], { by: 't' }); assert.ok(h.ok); I.removeServersBatch(['K1']); const kept = H.heldEntries('idrac').find((x) => x.id === 'K1'); assert.deepEqual(H.heldClaim(kept), { tag: 'tagkbb2', read: true, at: t }); assert.equal(see(kept), 'tagkbb2');
    const twin = add('K1b', ip, 'TAGKAA1', { vcenterId: 'vcC' }); assert.equal(see(twin()), '갈림 tagkaa1,tagkbb2', '보관 중인 항목도 같은 주소의 등록이다'); I.removeServersBatch(['K1b']);
  });
  const BM = await import('../src/bmstor/registry.js'); const ED = await import('../src/bmusage/onboard/edgeDeploy.js'); await at(5 * HR, () => { const x = H.restoreHeld('k1', { ED, BM, IDR: I }); assert.deepEqual([x?.ok, x?.skipped], [true, 0], JSON.stringify(x)); });
  await at(5 * HR, () => { assert.deepEqual(T.idracClaim(e()), { tag: 'tagkbb2', read: true, at: t }); }); I.updateServer('K1', { serviceTag: 'TAGKCC3' }); assert.equal(T.idracTagNow(e()), 'tagkcc3', '사람이 다시 고친 등록');
});

test('어느 장비인가 칸은 화면으로 나가지 않는다 — 원격 서버 목록 · 하나 찾기 · 엣지 베어메탈 · 등록부 목록', async () => {
  const ip = '10.93.10.1'; add('Q1', ip, 'TAGAAA1'); PULL([[ip, 'TAGAAA1', dev('TAGLEAK9')]]); PUSH([[ip, 'TAGAAA1', dev('TAGLEAK9')]]);
  for (const x of [RI.allRemoteServers(), RI.findRemoteServer(`r-${ip}`), FL.getEdgeFleetServers(), FL.listEdgeFleet(), I.listRegistry()]) { assert.ok(x); assert.doesNotMatch(JSON.stringify(x), /leak9|"dev"|tagAt/i); }
  assert.match(JSON.stringify(RI.collectorServersShared('Edge-A')), /tagleak9/); PULL([]); PUSH([]);
});

test('등록부 — 태그는 그대로 두고 주소만 옮긴 등록은 그때 적힌 것이다: 엣지가 그 주소에서 전에 읽은 다른 태그가 이기지 않는다', async () => {
  const e = add('MV1', '10.93.11.1', 'TAGAAA1'); await at(HR, () => PULL([['10.93.11.2', 'TAGBBB2', dev('TAGBBB2')]])); await at(HR + 10 * M, () => { I.updateServer('MV1', { host: 'https://10.93.11.2' }); assert.equal(see(e()), '갈림 tagaaa1,tagbbb2'); }); PULL([]);
});

test('보관했다가 되살릴 때 번호가 바뀐 항목 — 장비가 답해 둔 태그는 새 번호를 따라간다', async () => {
  const ip = '10.93.12.1'; const e = add('RN1', ip, 'TAGRAA1', { vcenterId: 'vcC' }); const t = real() + HR; V.setInventory('RN1', inv('TAGRBB2', t)); await at(2 * HR, () => { assert.ok(H.addHold([{ name: 'rn1', corp: 'vcC', agent: 'edge-a', os: null, idrac: e() }], { by: 't' }).ok); I.removeServersBatch(['RN1']); });
  add('RN1', '10.93.12.9', 'TAGRZZ9', { vcenterId: 'vcC' }); const BM = await import('../src/bmstor/registry.js'); const ED = await import('../src/bmusage/onboard/edgeDeploy.js'); await at(3 * HR, () => { const x = H.restoreHeld('rn1', { ED, BM, IDR: I }); assert.equal(x?.ok, true, JSON.stringify(x)); });
  const back = I.loadRegistry().find((x) => x.host.includes(ip)); assert.notEqual(back.id, 'RN1'); await at(3 * HR, () => { assert.deepEqual(T.idracClaim(back), { tag: 'tagrbb2', read: true, at: t }); }); assert.equal(T.idracClaim(I.loadRegistry().find((x) => x.id === 'RN1')).tag, 'tagrzz9');
});

test('인벤토리 — 버린 것은 곧 파일에서도 빠진다(다음 정기 저장을 기다리지 않는다 — 그 사이 포탈이 죽으면 앞 장비의 것이 되살아난다)', { timeout: 30_000 }, async () => {
  const F = path.join(config.configDir, 'idrac-inventory.json'); const has = (tag) => { try { return fs.readFileSync(F, 'utf8').includes(tag); } catch { return null; } };
  V.setInventory('PS1', inv('TAGPSA1')); V.setInventory('PS2', inv('TAGPSB2')); await V._persistNowForTest(); for (let i = 0; i < 100 && !has('TAGPSA1'); i += 1) await new Promise((ok) => { setTimeout(ok, 20); }); assert.equal(has('TAGPSA1'), true);
  V.setInventory('PS2', inv('TAGPSB3')); V.removeInventory('PS1'); for (let i = 0; i < 250 && has('TAGPSA1') !== false; i += 1) await new Promise((ok) => { setTimeout(ok, 20); }); assert.deepEqual([has('TAGPSA1'), has('TAGPSB3')], [false, true], '정기 저장(10초)이 이미 걸려 있어도 당겨 쓴다');
});

test('당겨 온 목록 — 그 주소에 다른 엣지가 답했으면(포워딩 어긋남) 그 목록으로 장비를 판정하지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.93.13.1'; const e = add('PF1', ip, 'TAGAAA1'); const C = await import('../src/collector/registry.js'); const P = await import('../src/collector/puller.js'); let who = 'Edge-A'; const { log, warn } = console;
  const srv = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ version: '3.122.0', agent: who, datacenter: 'KR', power: { byHost: [] }, servers: [{ id: 'q1', name: 'e', host: `https://${ip}`, vcenterId: 'vcE', serviceTag: 'TAGBBB2', type: 'idrac', ...dev('TAGBBB2') }] })); }); await new Promise((ok) => { srv.listen(0, '127.0.0.1', ok); });
  process.env.COLLECTOR_HTTP_ALLOW = '127.0.0.1'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; console.log = console.warn = () => {};
  try { const reg = C.addCollector({ id: 'Edge-A', name: 'Edge-A', url: `http://127.0.0.1:${srv.address().port}`, token: 't', enabled: true }); assert.ok(reg.ok, reg.reason); assert.equal(await P.pullCollectorByAgent('Edge-A'), true); assert.equal(RI.collectorServersShared('Edge-A')?.list.length, 1); await at(M, () => assert.notEqual(see(e()), 'tagaaa1')); who = 'Edge-Z'; await P.pullCollectorByAgent('Edge-A'); assert.equal(RI.collectorServersShared('Edge-A'), null); assert.equal(see(e()), 'tagaaa1'); } finally { console.log = log; console.warn = warn; srv.close(); C.removeCollector('Edge-A'); delete process.env.COLLECTOR_HTTP_ALLOW; delete process.env.SSRF_ALLOW_LOOPBACK; PULL([]); }
});
