import './_isolateConfig.js';
/**
 * pwrotateHunt3123h2.test.js — v3.141 반증이 다시 찾은 결함(대상 목록 · 추가 대상):
 *   D-1 · D-12 같은 서버의 두 줄(잠금 열쇠 `serverLockKeys` · 짝 `twinIndex` · 중복 `claim`) · D-2 같은 vCenter 를 두 번호로 등록 · D-4 지금의 담당(`execNow`) ·
 *   D-7 이름이 같은 데이터센터 둘 · E-1 추가 대상 · 서버 등록부의 같은 서버(중복 판정) · E-2 모호한 IP 표기 · E-17 요청 칸의 형.
 *   기록 번호(그 줄이 어느 서버의 원장인가)는 `pwrotateHunt3123t.test.js`.
 * 서버 · 장비에는 접속하지 않는다. 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwhunt3123h2-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'live';
delete process.env.SSRF_ALLOW_LOOPBACK;
const wr = (name, obj) => fs.writeFileSync(path.join(tmp, name), typeof obj === 'string' ? obj : JSON.stringify(obj));
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) wr(f, { mode: 'encrypted', level: 1 });

const T = await import('../src/pwrotate/targets.js');
const V = await import('../src/pwrotate/views.js');
const { pwDb } = await import('../src/pwrotate/db.js');
const { store } = await import('../src/store.js');
const Idr = await import('../src/idrac/registry.js');
const B = await import('../src/bmstor/registry.js');
const { setDataSource } = await import('../src/runtime-settings.js');
const db = await pwDb();
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 치우지 못해도 시험 결과와 무관하다 */ } });

/* ── 준비 ─────────────────────────────────────────────────────────────── */

const LIN = 'Rocky Linux 9 (64-bit)';
const setVcs = (list) => wr('vcenters.json', { vcenters: list.map((v, i) => ({ name: v.id, host: `https://10.1.0.${i + 1}`, collectMode: 'direct', ...v })) });
/** 엣지가 수집하는 법인 — 담당은 등록값(지금 규칙)과 법인 관리 항목(확인된 담당) 둘 다로 적는다. */
const edgeVc = (id, agent, o = {}) => ({ id, collectMode: 'site', remoteAgent: agent, managedBy: 'corp', corpAgent: agent, ...o });
let gen = 0;
const setSnap = (snap) => { gen += 1; store.snapshot = { ...store.snapshot, initial: false, vcenters: [], vms: [], hosts: [], generatedAt: new Date(Date.UTC(2026, 11, 23) + gen * 1000).toISOString(), ...snap }; };
const vm = (vc, n, o = {}) => ({ id: `${vc}:vm-${n}`, vcenterId: vc, name: `srv-${vc}-${n}`, guestOS: LIN, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, ipAddress: `10.20.${Math.floor(n / 250)}.${(n % 250) + 1}`, vcDcPath: 'DC1', folderPath: '/', folder: 'vm', ...o });
const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]));
const clean = () => { for (const t of ['extra_targets', 'marks', 'ledger', 'ledger_hist', 'attempts', 'recs']) db.run(`DELETE FROM ${t}`); for (const b of B.listBmServers()) B.removeBmServer(b.id); for (const d of Idr.loadRegistry()) Idr.removeServer(d.id); };
const VCS = [{ id: 'vcA', name: '본사' }, { id: 'vcE', name: '폴란드' }, { id: 'vcF', name: '미국' }];
const EXEC = new Map([['vcA', { where: 'local' }], ['vcE', { where: 'edge', agent: 'EDGE-PL' }], ['vcF', { where: 'edge', agent: 'edge-us' }]]);
const compose = (o) => byKey(T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, ...o }));
const bm = (id, host, o = {}) => ({ id, name: `reg-${id}`, host, port: 22, os: 'linux', vcenterId: '', agent: '', ...o });
const ex = (id, host, o = {}) => ({ id, corp: '', kind: 'bm-linux', name: `phys-${id}`, host, port: 22, agent: '', ...o });

/* ── D-1 · D-12 같은 서버의 두 줄 ────────────────────────────────────── */

const target = (o = {}) => ({ key: 'k', channel: 'ssh', exec: 'local', family: 'linux', ip: '10.30.0.7', corp: '', ...o });
const meets = (a, b) => { const k = new Set(T.serverLockKeys(a)); return T.serverLockKeys(b).some((x) => k.has(x)); };

test('D-1: 같은 서버일 수 있는 두 대상은 잠금 열쇠가 겹친다 — 실행 위치가 달라도(엣지 게스트 ↔ 중앙 SSH) · 엣지 이름의 대소문자가 달라도 · 법인을 적지 않았어도', () => {
  const guest = target({ channel: 'guest', exec: 'edge:edge-a', corp: 'vc1' });
  assert.ok(meets(guest, target({ corp: 'vc1' })), '같은 법인 — 중앙이 SSH 로 붙는 등록부 줄(재현: 같은 순간에 두 번 바뀌었다)');
  assert.ok(meets(guest, target({ exec: 'edge:EDGE-A' })), '같은 엣지(대소문자만 다름) · 법인 없음');
  assert.ok(meets(guest, target({})), '법인도 엣지도 적지 않은 등록부 줄 — 어느 법인의 서버인지 모르므로 같은 서버일 수 있다');
  assert.ok(meets(guest, target({ family: 'windows', channel: 'winrm', corp: 'vc1' })), '종류를 다르게 적었어도 주소가 같다');
  assert.ok(meets(target({ corp: 'vc1' }), target({ corp: 'vc2' })), '같은 곳에서 같은 주소로 붙으면 같은 서버다');
  assert.ok(meets(target({ ip: 'DB01.corp.example.' }), target({ ip: 'db01.corp.example' })), '이름의 대소문자 · 끝 점');
  // 겹칠 수 있는 조합을 빠짐없이 — 법인이 양쪽에 다 있고 다르며 실행 위치도 다를 때만 겹치지 않아도 된다
  const corps = ['', 'vc1', 'vc2']; const execs = ['local', 'edge:edge-a', 'edge:Edge-A', 'edge:edge-b']; const rows = [];
  for (const corp of corps) for (const exec of execs) for (const channel of ['guest', 'ssh', 'winrm']) rows.push(target({ corp, exec, channel }));
  for (const a of rows) for (const b of rows) if (a.corp === b.corp || !a.corp || !b.corp || a.exec.toLowerCase() === b.exec.toLowerCase()) assert.ok(meets(a, b), `${JSON.stringify(a)} ↔ ${JSON.stringify(b)}`);
});

test('D-1: 다른 서버까지 줄 세우지 않는다 — 법인마다 같은 사설 주소는 서로 기다리지 않는다 · 주소가 다르면 겹치지 않는다', () => {
  assert.equal(meets(target(), target({ ip: '10.30.0.8' })), false);
  // 스물여덟 법인이 같은 주소(예: 컨테이너 다리 172.17.0.1)를 쓴다 — 법인을 몇 칸으로 나눠 잠그므로 우연히 같은 칸이면 겹칠 수 있지만 대부분은 겹치지 않는다
  const same = Array.from({ length: 28 }, (_, i) => target({ channel: 'guest', ip: '172.17.0.1', corp: `vc-${i}`, exec: `edge:e${i}` }));
  let pairs = 0; let hit = 0; for (let i = 0; i < 28; i += 1) for (let j = i + 1; j < 28; j += 1) { pairs += 1; if (meets(same[i], same[j])) hit += 1; }
  assert.ok(hit < pairs / 3, `겹친 쌍 ${hit}/${pairs}`);
});

test('D-1: 잠금 열쇠를 만들지 않는 대상 — 통로 없음 · ESXi · 주소 모름 · 이름 꼴 주소의 VM / 실행 위치를 못 정했으면 그 글자로 잇지 않는다 / iDRAC 은 주소 + 포트', () => {
  for (const o of [{ channel: 'none' }, { channel: 'esxi', family: 'device' }, { ip: '' }, { channel: 'guest', ip: 'app7' }]) assert.deepEqual(T.serverLockKeys(target(o)), [], JSON.stringify(o));
  for (const bad of [null, undefined, {}, 'x']) assert.deepEqual(T.serverLockKeys(bad), []);
  for (const exec of ['none', 'conflict', 'unverified', '']) assert.ok(T.serverLockKeys(target({ exec, corp: 'vc1' })).every((k) => !/none|conflict|unverified/.test(k)), exec);
  const idr = (ip, o = {}) => target({ channel: 'idrac', family: 'device', ip, ...o });
  assert.ok(meets(idr('https://10.30.1.1', { corp: 'vc1', exec: 'edge:edge-a' }), idr('10.30.1.1:443', { corp: 'vc1' })), '적은 꼴이 달라도 같은 장비');
  assert.equal(meets(idr('https://10.30.1.1'), idr('https://10.30.1.1:8443')), false); assert.equal(meets(idr('https://10.30.0.7'), target()), false, '같은 주소의 서버와는 다른 것이다');
});

/** 짝의 뜻을 그대로 옮긴 느린 판(제곱) — 빠른 판과 같은 입력으로 견준다. */
function twinSlow(rows) {
  const e = (r) => { const x = String(r.exec || '').toLowerCase(); return x === 'local' || x.startsWith('edge:') ? x : ''; };
  const usable = rows.filter((r) => ['guest', 'ssh', 'winrm'].includes(r.channel) && (r.family === 'linux' || r.family === 'windows') && r.ip);
  const far = (a, b) => e(a).startsWith('edge:') && e(b).startsWith('edge:') && e(a) !== e(b); const named = (a, b) => [a.name, a.hostName].some((x) => x && [b.name, b.hostName].includes(x));   // 한 법인의 두 엣지는 이름까지 같을 때만 상대다(6차 C4)
  const maybe = (a, b) => a !== b && a.family === b.family && a.ip === b.ip && (a.corp && b.corp ? a.corp === b.corp && (!far(a, b) || named(a, b)) : !!e(a) && e(a) === e(b));
  const out = new Map();
  for (const a of usable) {
    const peers = usable.filter((b) => maybe(a, b)); if (peers.length !== 1) continue;
    const [b] = peers; if (usable.filter((x) => maybe(b, x)).length !== 1) continue;
    if ((a.channel === 'guest') === (b.channel === 'guest')) continue;
    out.set(a.key, { key: b.key, name: b.name, hostName: b.hostName });
  }
  return out;
}

test('D-1 · D-12: 짝은 서로가 유일한 상대일 때만 — 실행 위치가 갈려도 같은 법인이면 잇고, 법인을 모르면 실행 위치가 같을 때만 잇는다', () => {
  const v = target({ key: 'vm:1', channel: 'guest', exec: 'edge:EDGE-A', corp: 'vc1', name: 'app7', hostName: 'app7.corp.example' }); const b = target({ key: 'bm:1', corp: 'vc1', name: 'app7-reg' });
  const tw = T.twinIndex([v, b]); assert.deepEqual(tw.get('vm:1'), { key: 'bm:1', name: 'app7-reg', hostName: '' }); assert.deepEqual(tw.get('bm:1'), { key: 'vm:1', name: 'app7', hostName: 'app7.corp.example' }, '표시 이름과 게스트가 답한 이름을 다 싣는다');
  assert.equal(T.twinIndex([v, { ...b, corp: '', exec: 'edge:edge-a' }]).size, 2, '엣지 이름의 대소문자');
  assert.equal(T.twinIndex([v, { ...b, corp: '' }]).size, 0, '법인을 모르고 실행 위치도 다르다 — 같은 서버라고 말하지 않는다(잠금은 함께 한다)');
  assert.equal(T.twinIndex([v, { ...b, corp: 'vc2', exec: 'edge:EDGE-A' }]).size, 0, '법인이 다르다');
  assert.equal(T.twinIndex([v, b, target({ key: 'x:9', corp: '', port: 2222 })]).size, 0, '등록부 쪽에 상대가 둘 — 어느 것이 그 서버인지 모른다');
  assert.equal(T.twinIndex([v, b, target({ key: 'vm:2', channel: 'guest', corp: 'vc2', exec: 'edge:edge-b' })]).size, 2, '다른 법인의 같은 사설 주소는 이 짝을 흐리지 않는다');
});

test('D-1: 짝 찾기의 빠른 판은 느린 판과 같은 답을 낸다(무작위 600벌) · 같은 주소가 많아도 줄 수에 비례해 읽는다', () => {
  let seed = 20261223; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const pick = (a) => a[rnd(a.length)];
  for (let t = 0; t < 600; t += 1) {
    const rows = Array.from({ length: 2 + rnd(6) }, (_, i) => { const ch = pick(['guest', 'guest', 'ssh', 'ssh', 'winrm', 'none']); return target({ key: `k${i}`, name: rnd(3) ? `n${i}` : 'app', hostName: rnd(4) ? `h${i}` : 'app', channel: ch, family: pick(['linux', 'linux', 'windows']), corp: pick(['', 'vc1', 'vc1', 'vc2']), exec: pick(['local', 'edge:a', 'edge:A', 'edge:b', 'none']), ip: pick(['10.30.0.1', '10.30.0.1', '10.30.0.2']) }); });
    assert.deepEqual([...T.twinIndex(rows)].sort(), [...twinSlow(rows)].sort(), JSON.stringify(rows));
  }
  const reads = (n) => { let c = 0; const rows = Array.from({ length: n }, (_, i) => { const r = target({ key: `k${i}`, channel: i % 2 ? 'ssh' : 'guest', name: 'n', exec: `edge:e${i % 7}` }); return Object.defineProperty(r, 'corp', { get() { c += 1; return i % 3 ? `vc${i % 28}` : ''; } }); }); T.twinIndex(rows); return c; };
  assert.ok(reads(4000) <= reads(1000) * 5, '네 배가 되어도 네 배쯤만 읽는다');
});

test('D-12: 중복 등록 판정도 엣지 이름의 대소문자를 가리지 않는다', () => {
  const by = compose({ bm: [bm('b1', '10.30.2.1', { agent: 'EDGE-PL', vcenterId: 'vcE' })], extra: [ex('e1', '10.30.2.1', { agent: 'edge-pl' })] });
  assert.deepEqual([by['x:e1'].noChannel, by['x:e1'].dupOf], ['duplicate-address', 'bm:b1']);
  const two = compose({ bm: [bm('b1', '10.30.2.2', { agent: 'edge-pl', vcenterId: 'vcE' })], extra: [ex('e1', '10.30.2.2', { corp: 'vcE' })] });
  assert.equal(two['x:e1'].noChannel, 'duplicate-address', '법인 담당(관측한 이름 ‘EDGE-PL’)을 따라간 줄과 사람이 적은 이름(‘edge-pl’)');
});

test('D-1: 같은 주소의 iDRAC 두 줄 — 실행 위치가 갈리고(법인이 있는 줄 · 빈 줄) 가릴 재료가 없으면 저마다 대상이되 동시에는 돌지 않는다 · 서비스 태그가 같으면 한 번만 · 법인이 다르면 다른 장비다', () => {
  const idrac = (id, vcenterId, host = 'https://10.30.3.1', serviceTag = '') => ({ id, name: `idrac-${id}`, host, vcenterId, username: 'root', serviceTag });
  const of = (list) => byKey(T.composeTargets({ kind: 'idrac', vcenters: VCS, execMap: EXEC, idrac: list }));
  const by = of([idrac('i1', 'vcE'), idrac('i2', '', '10.30.3.1:443')]);
  assert.deepEqual([by['idrac:i1'].channel, by['idrac:i2'].channel, by['idrac:i2'].dupOf], ['idrac', 'idrac', undefined], '빼면 다른 장비였을 때 옛 비밀번호가 말없이 남는다');
  assert.ok(meets(by['idrac:i1'], by['idrac:i2']), '엣지와 중앙이 한 장비를 함께 바꾸지 않는다'); assert.ok(meets(of([idrac('i1', 'vcE'), idrac('i2', 'vcF')])['idrac:i1'], of([idrac('i1', 'vcE'), idrac('i2', 'vcF')])['idrac:i2']), '법인 번호가 서로 다르게 적혔어도 주소 · 포트가 같으면 기다린다');
  const tag = of([idrac('i1', 'vcE', undefined, 'TAG0001'), idrac('i2', '', '10.30.3.1:443', 'tag0001')]); assert.deepEqual([tag['idrac:i1'].channel, tag['idrac:i2'].noChannel, tag['idrac:i2'].dupOf], ['idrac', 'duplicate-address', 'idrac:i1'], '서비스 태그가 같으면 한 장비다');
  const apart = of([idrac('i1', 'vcE'), idrac('i2', 'vcF')]); assert.deepEqual([apart['idrac:i1'].channel, apart['idrac:i2'].channel], ['idrac', 'idrac'], '법인마다 사설 대역이 겹친다');
  assert.equal(of([idrac('i1', 'vcE'), idrac('i2', '', 'https://10.30.3.1:8443')])['idrac:i2'].channel, 'idrac', '포트가 다르면 다른 것');
});

test('D-1: 법인을 모르는 줄 하나가 서로 다른 법인의 줄 둘을 모두 빼지 않는다 — 한 서버는 한 법인에만 있다', () => {
  const by = compose({ bm: [bm('b1', '10.30.4.1')], extra: [ex('e1', '10.30.4.1', { corp: 'vcE' }), ex('e2', '10.30.4.1', { corp: 'vcF' }), ex('e3', '10.30.4.1', { corp: 'vcE', name: '또' })] });
  assert.deepEqual(['bm:b1', 'x:e1', 'x:e2', 'x:e3'].map((k) => [by[k].channel, by[k].dupOf || '']), [['ssh', ''], ['none', 'bm:b1'], ['ssh', ''], ['none', 'bm:b1']]);
});

test('D-1: 물리 서버 두 줄 — 법인이 같으면 엣지 이름이 한쪽에만 적혀 실행 위치가 갈려도 한 번만 바꾼다 / 엣지 이름이 서로 다르거나 법인을 모르면 두 대상으로 둔다', () => {
  const of = (b, x, o) => { const by = compose({ bm: [bm('b1', '10.30.5.1', b)], extra: [ex('e1', '10.30.5.1', x)], ...o }); return by['x:e1'].noChannel || by['x:e1'].exec; };
  assert.equal(of({ vcenterId: 'vcA', agent: 'edge-x' }, { corp: 'vcA' }), 'duplicate-address', '중앙이 맡은 법인인데 등록부 줄만 엣지가 수집한다');
  assert.equal(of({ vcenterId: 'vcE' }, { corp: 'vcE', agent: 'edge-x' }), 'duplicate-address');
  assert.equal(of({ vcenterId: 'vcE' }, { agent: 'edge-pl' }), 'duplicate-address', '법인을 적지 않았어도 그 엣지가 맡은 법인이 하나면 그 법인이다');
  assert.equal(of({ vcenterId: 'vcE', agent: 'edge-x' }, { corp: 'vcE', agent: 'edge-y' }), 'edge:edge-y', '둘 다 적었고 다르다');
  assert.equal(of({ agent: 'edge-x' }, {}), 'local', '중앙에서 본 주소와 엣지에서 본 같은 사설 주소는 다른 서버일 수 있다'); assert.equal(of({ agent: 'edge-x' }, { corp: 'vcE' }), 'edge:EDGE-PL');
  assert.equal(of({ vcenterId: 'vcA', agent: 'edge-x' }, { corp: 'vcF' }), 'edge:edge-us', '법인이 다르다');
  // 무작위 — 새 줄이 남았으면 그때까지 남아 있던 어느 줄과도 같은 서버가 아니고, 뺀 줄은 이긴 줄과 같은 서버다. 같은 서버일 수 있는 줄이 하나이고 **같은 곳에서 보거나 법인이 같을 때만**(둘 다 엣지이고 서로 다르면 아니다 — 한 법인의 두 센터가 같은 대역을 쓴다) 뺀 줄에 한 지정(LAPS)이 남은 줄에도 쓰인다. 하나이면 법인을 모르던 줄은 그 줄의 법인을 물려받는다(겹침을 볼 때만 쓴다)
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); }; const pick = (a) => a[rnd(a.length)];
  const agents = ['', '', 'edge-x', 'EDGE-X', 'edge-pl']; const corps = ['', 'vcA', 'vcE', 'vcF']; const tally = [0, 0, 0, 0];
  for (let t = 0; t < 400; t += 1) {
    const src = Array.from({ length: 2 + rnd(5) }, (_, i) => ({ id: `r${i}`, corp: pick(t % 4 ? corps : ['vcE', 'vcF']), agent: pick(agents) })); if (t % 4 === 0) src.push({ id: 'last', corp: '', agent: '' });   // 네 벌에 한 번 — 엣지가 맡은 법인의 줄들 뒤에 법인을 모르는 줄
    const make = (marks) => T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, extra: src.map((x) => ex(x.id, '10.30.5.2', x)), marks }); const rows = make(new Map()); const agentOf = Object.fromEntries(src.map((x) => [`x:${x.id}`, x.agent]));
    const spot = (a, b) => a.exec.toLowerCase() === b.exec.toLowerCase(); const told = (r) => make(new Map([[r.key, { laps: 1 }]])).filter((w) => w.channel === 'ssh' && w.key !== r.key && w.laps === true).map((w) => w.key);   // r 에 한 지정이 닿는 남은 줄
    const unit = (a, b, ca) => { const [x, y] = [agentOf[a.key], agentOf[b.key]]; return !(x && y) && (ca && b.corp ? ca === b.corp : !x && !y); };
    const say = JSON.stringify(src); const known = new Map(rows.map((r) => [r.key, r.corp]));   // 줄마다 지금까지 아는 법인
    rows.forEach((r, i) => {
      const kept = rows.slice(0, i).filter((w) => w.channel === 'ssh'); const here = kept.filter((w) => spot(w, r)); const found = here.length ? here : kept.filter((w) => unit(w, r, known.get(w.key)));
      const edges = found.length === 1 && [found[0], r].every((x) => x.exec.startsWith('edge:')); const sure = found.length === 1 && (spot(found[0], r) || (!!r.corp && found[0].corp === r.corp && !edges));
      assert.equal(r.dupOf || '', found[0]?.key || '', `${r.key} · ${say}`); assert.deepEqual(told(r), sure ? [found[0].key] : [], `${r.key} · ${say}`); tally[found.length > 1 ? 2 : found.length && !sure ? 3 : found.length] += 1;
      if (found.length === 1 && !known.get(found[0].key)) known.set(found[0].key, r.corp);
    });
  }
  assert.ok(tally.every((n) => n > 20), `네 경우(없음 · 하나 · 둘 이상 · 하나지만 다른 서버일 수 있다)가 다 나왔다 — ${tally}`);
});

/* ── D-4 지금의 담당 ─────────────────────────────────────────────────── */

const saveBm = (name, host, o = {}) => { const r = B.saveBmServer({ name, host, username: 'root', addrOnly: true, mounts: ['/'], ...o }); assert.equal(r.ok, true, r.reason); return B.listBmServers().find((x) => x.name === name).id; };
/** 추가 대상 한 줄을 DB 에 바로 넣는다. */
const putExtra = (id, host, o = {}) => db.run('INSERT INTO extra_targets (id, corp, kind, name, host, port, agent, created_at) VALUES (?,?,?,?,?,?,?,?)', id, o.corp || '', o.kind || 'bm-linux', o.name || id, host, o.port === undefined ? 22 : o.port, o.agent || '', 1);
/** 대상 줄 → 회차의 대상 줄(담당을 물을 때 보는 칸만 — `ops.createOp` 가 적는 꼴). */
const inOp = (r) => ({ key: r.key, corp: r.corp, ref: JSON.stringify({ reg: r.reg, host: r.ip, agent: r.agent || '', vcenterId: r.vcenterId }) });
const putIdracs = (list) => { const r = Idr.importServers(list, 'merge'); assert.equal(r.ok, true, r.reason); };
/** 실제 등록부 · DB 로 한 벌: 법인 셋(중앙 · 엣지 · 담당 모름) + 줄마다 다른 갈래. */
function world() {
  clean();
  setVcs([{ id: 'vcA' }, edgeVc('vcE', 'edge-pl'), { id: 'vcN', collectMode: 'site' }]);
  setSnap({ vcenters: ['vcA', 'vcE', 'vcN'].map((id) => ({ id, status: 'connected' })), vms: ['vcA', 'vcE', 'vcN', 'vc-gone'].map((c, i) => vm(c, i + 1)),
    hosts: ['vcA', 'vcE', 'vcN'].map((c, i) => ({ id: `${c}:host-${i + 1}`, vcenterId: c, name: `esx-${c}`, mgmtIp: `10.21.0.${i + 1}`, connectionState: 'CONNECTED' })) });
  saveBm('reg-1', '10.31.0.1', { vcenterId: 'vcE' }); saveBm('reg-2', '10.31.0.2', { vcenterId: 'vcE', agent: 'edge-other' });
  for (const [id, corp, agent] of [['x1', 'vcA', ''], ['x2', 'vcE', ''], ['x3', 'vcN', ''], ['x4', '', ''], ['x5', 'vcE', 'edge-other'], ['x6', 'vc-gone', '']]) putExtra(id, `10.32.0.${id.slice(1)}`, { corp, agent });
  putIdracs([['vcA', 1], ['vcE', 2], ['vcN', 3], ['', 4], ['vc-gone', 5]].map(([vcenterId, n]) => ({ id: `d${n}`, name: `idrac-${n}`, host: `https://10.33.0.${n}`, username: 'root', password: 'x', vcenterId })));
}
const KINDS = ['os', 'esxi', 'idrac'];

test('D-4: 지금의 담당은 대상 목록과 같은 식이다 — 모든 줄에서 같은 답 · 실행할 곳을 못 정한 사유도 같다', async () => {
  world();
  const any = await T.execNow(); let n = 0;
  for (const kind of KINDS) {
    const now = await T.execNow(kind);
    for (const r of (await T.loadTargets(kind)).rows) {
      n += 1; const x = now(inOp(r));
      assert.equal(x?.exec, r.exec, r.key); assert.deepEqual(any(inOp(r)), x, r.key); assert.deepEqual(now({ key: r.key, corp: r.corp }), x, `앞 판의 회차(접속처를 적지 않았다) — ${r.key}`);
      assert.equal(x.reason, r.noChannel.startsWith('exec-') ? r.noChannel : '', r.key);
    }
  }
  assert.ok(n >= 20, `줄 ${n}`);
  assert.deepEqual([any({ key: 'x:x2', corp: 'vcE' }), any({ key: 'x:x3', corp: 'vcN' }), any({ key: 'bm:없음', corp: 'vcE', exec: 'edge:edge-x' }, 'settle'), any({ key: 'bm:없음', corp: 'vcE', exec: 'local' }, 'settle')], [{ exec: 'edge:edge-pl', reason: '' }, { exec: 'none', reason: 'exec-none' }, { exec: 'edge:edge-x', reason: '' }, { exec: 'local', reason: '' }], '접속처를 적지 않은 앞 판의 회차 — 등록이 사라진 서버의 결과는 값을 보낸 곳에서 확정한다');
  const OLD = 'edge:edge-old'; assert.deepEqual([['bm:없음', '', 'vcE', 'local'], ['bm:없음', 'edge-x', 'vcE', 'edge:edge-x'], ['x:없음', '', 'vcE', OLD], ['x:없음', '', '', 'local'], ['idrac:없음', '', 'vcE', OLD], ['idrac:없음', '', 'vc-gone', 'local'], ['idrac:없음', '', 'vc-gone', OLD], ['x:없음', '', 'vc-gone', OLD]].map(([key, agent, vcenterId, exec]) => { const t = { key, corp: 'vc-적힌것과-무관', exec, ref: { agent, vcenterId } }; assert.deepEqual(any(t), { exec: 'none', reason: 'reg-gone' }, `${key} — 보낸 값의 결과를 확정하는 검증이 아니면 보내지 않는다`); return any(t, 'settle').exec; }),
    ['local', 'edge:edge-x', OLD, 'local', OLD, 'local', OLD, OLD], '등록이 사라졌다 — 값을 보낸 곳이다(그 법인의 지금 담당이 같은 망을 보는지는 모른다)');
  for (const bad of [null, {}, { key: 7 }, { key: 'zz:1' }, { key: 'x' }]) assert.equal(any(bad), null);
});

test('D-4: 회차를 만든 뒤 담당이 바뀌면 바뀐 담당을 말한다 — VM · 추가 대상 · iDRAC / 등록부에서 빠진 법인의 VM 은 보낼 곳이 없다', async () => {
  world();
  const at = async () => { const now = await T.execNow('os'); const idr = await T.execNow('idrac'); return [now({ key: 'vm:vcE:vm-9', corp: 'vcE' }), now({ key: 'x:x2', corp: 'vcE' }), now({ key: 'x:x5', corp: 'vcE' }), idr({ key: 'idrac:d2', corp: 'vcE' })].map((x) => x && [x.exec, x.reason].join('/')); };
  assert.deepEqual(await at(), ['edge:edge-pl/', 'edge:edge-pl/', 'edge:edge-other/', 'edge:edge-pl/']);
  setVcs([{ id: 'vcA' }, edgeVc('vcE', 'edge-new')]);
  assert.deepEqual(await at(), ['edge:edge-new/', 'edge:edge-new/', 'edge:edge-other/', 'edge:edge-new/']);
  setVcs([{ id: 'vcA' }]);
  assert.deepEqual(await at(), ['none/exec-none', 'none/exec-none', 'edge:edge-other/', 'local/'], '사라진 법인 — 옛 엣지로 보내지 않는다');
  const x2 = { key: 'x:x2', corp: 'vcE', exec: 'edge:edge-pl', ref: { reg: 'x:x2', host: '10.32.0.2', agent: '', vcenterId: 'vcE' } };
  await V.removeExtra('x2'); { const now = await T.execNow('os'); assert.deepEqual([now(x2), now(x2, 'settle'), now({ ...x2, exec: undefined }, 'settle')], [{ exec: 'none', reason: 'reg-gone' }, { exec: 'edge:edge-pl', reason: '' }, { exec: 'none', reason: 'exec-none' }], '회차를 만든 뒤 지운 추가 대상 — 그 법인까지 사라졌으면 값을 보낸 엣지에서 결과를 확정한다'); }
  // 그 번호의 등록을 다른 서버의 주소로 고쳤다 — 그 줄의 엣지는 이 서버의 것이 아니다. 주소가 그대로면(표기만 다름) 그 줄을 따른다
  setVcs([{ id: 'vcA' }, edgeVc('vcE', 'edge-new')]); const say = async (host) => { db.run("DELETE FROM extra_targets WHERE id = 'x2'"); putExtra('x2', host, { agent: 'edge-moved' }); const now = await T.execNow('os'); return [now(x2).reason, now(x2, 'settle').exec].join('/'); };
  assert.deepEqual([await say('10.32.0.77'), await say('10.32.0.2'), await say('10.32.0.2.')], ['other-server/edge:edge-pl', '/edge:edge-moved', '/edge:edge-moved']);
  putIdracs([{ id: 'd2', name: 'idrac-2', host: 'https://10.33.0.77', username: 'root', password: 'x', vcenterId: 'vcA' }]); const d2 = (host, exec = 'edge:edge-pl') => ({ key: 'idrac:d2', corp: 'vcE', exec, ref: { reg: 'idrac:d2', host, agent: '', vcenterId: 'vcE' } });
  const idr = await T.execNow('idrac'); assert.deepEqual([idr(d2('https://10.33.0.2')).reason, idr(d2('https://10.33.0.2'), 'settle').exec, idr(d2('10.33.0.77:8443', 'local')).exec], ['other-server', 'edge:edge-pl', 'local'], '포트가 바뀐 것은 같은 장비다');
  assert.equal(T.sameExec('edge:EDGE-PL', 'edge:edge-pl'), true); assert.equal(T.sameExec('edge:edge-pl', 'local'), false);
});

test('D-4: 등록부를 못 읽으면 503 — 그 종류가 쓰는 등록부만 본다(서버 OS 회차를 iDRAC 등록부 때문에 막지 않는다)', async () => {
  world(); const gone = (e) => e.status === 503 && e.code === 'registryUnreadable';
  const put = (f, body) => { const p = path.join(tmp, f); const keep = fs.readFileSync(p, 'utf8'); fs.writeFileSync(p, body); return () => fs.writeFileSync(p, keep); };
  let back = put('idrac.json', '{ 깨짐');
  try {
    if (Idr.registryLoadError()) {
      await assert.rejects(T.execNow('idrac'), gone); assert.equal((await T.execNow('os'))({ key: 'x:x2', corp: 'vcE' }).exec, 'edge:edge-pl');
      const any = await T.execNow(); assert.equal(any({ key: 'x:x2', corp: 'vcE' }).exec, 'edge:edge-pl'); assert.throws(() => any({ key: 'idrac:d2', corp: 'vcE' }), gone);
    } else assert.fail('전제: 깨진 iDRAC 등록부는 읽기 오류여야 한다');
  } finally { back(); }
  back = put('vcenters.json', '{ 깨짐');
  try { for (const kind of [...KINDS, '']) await assert.rejects(T.execNow(kind), gone, kind); } finally { back(); }
  world(); assert.equal((await T.execNow('os'))({ key: 'vm:vcE:vm-1', corp: 'vcE' }).exec, 'edge:edge-pl', '다시 읽힌다');
});

test('D-4: 서버 등록부(bm-storage.json)를 못 읽으면 서버 OS 회차만 503 이다 — 종류를 주지 않으면 그 줄을 물을 때 던진다(새 프로세스)', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'fresh-')); const put = (f, body) => fs.writeFileSync(path.join(dir, f), body);   // 서버 등록부는 한 번 읽으면 메모리에 두어, 같은 프로세스에서는 손상이 보이지 않는다
  put('vcenters.json', JSON.stringify({ vcenters: [edgeVc('vcE', 'edge-pl', { host: 'https://10.1.0.1' })] })); put('bm-storage.json', '{"servers":[{"id":"b1","name":"db');
  const src = `const T = await import(${JSON.stringify(new URL('../src/pwrotate/targets.js', import.meta.url).href)});
    const say = async (f) => { try { const r = await f(); return r && r.exec; } catch (e) { return [e.status, e.code, e.message].join('|'); } };
    const any = await T.execNow(); const out = [await say(() => T.execNow('os')), await say(async () => (await T.execNow('idrac'))({ key: 'idrac:x', corp: '' })), await say(() => any({ key: 'bm:b1', corp: 'vcE' })), await say(() => any({ key: 'vm:vcE:vm-1', corp: 'vcE' }))];
    console.log('OUT ' + JSON.stringify(out)); process.exit(0);`;
  const text = execFileSync(process.execPath, ['--input-type=module', '-e', src], { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const out = JSON.parse(text.split('\n').find((l) => l.startsWith('OUT ')).slice(4));
  assert.match(out[0], /^503\|registryUnreadable\|서버 등록부를 읽지 못했습니다 — 어디서 실행할지 확인할 수 없어 시작하지 않습니다$/); assert.deepEqual(out.slice(1), ['none', out[0], 'edge:edge-pl'], '읽은 등록부에 없는 iDRAC 은 보낼 곳이 없고, 못 읽은 등록부의 줄은 던진다');
});

test('D-4: 데모 모드에서도 같은 답이다 — 데모가 더하는 같은 서버 줄까지(등록부 파일이 비어 있어도 던지지 않는다)', async () => {
  clean(); setVcs([]); setSnap({ vcenters: [{ id: 'vcA', name: '본사', status: 'connected' }], vms: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => vm('vcA', n)) });
  setDataSource('mock');
  try {
    const { rows } = await T.loadTargets('os'); const now = await T.execNow('os');
    assert.ok(rows.some((r) => r.key.startsWith('x:')), '전제: 데모의 같은 서버 줄이 있다'); assert.ok(rows.length >= 9);
    for (const r of rows) assert.deepEqual(now(r), { exec: r.exec, reason: '' }, r.key);
  } finally { setDataSource('live'); }
});

test('D-3 · D-4: 확인하지 못한 담당은 실행할 곳이 없는 것이다 — 사유가 따로다(통로 없음과 할 일이 다르다)', () => {
  const EX = new Map([...EXEC, ['vcU', { where: 'unverified', agent: 'edge-x', reason: '확인된 담당이 없음' }]]);
  const args = { vcenters: [...VCS, { id: 'vcU', name: '미확인' }], execMap: EX };
  const os = byKey(T.composeTargets({ kind: 'os', ...args, vms: [vm('vcU', 1)], extra: [ex('e1', '10.30.5.1', { corp: 'vcU' })] }));
  const es = byKey(T.composeTargets({ kind: 'esxi', ...args, hosts: [{ id: 'vcU:host-1', vcenterId: 'vcU', name: 'esx1', mgmtIp: '10.30.5.2' }] }));
  const id = byKey(T.composeTargets({ kind: 'idrac', ...args, idrac: [{ id: 'd1', name: 'd1', host: '10.30.5.3', vcenterId: 'vcU' }] }));
  for (const r of [os['vm:vcU:vm-1'], os['x:e1'], es['esxi:vcU:host-1'], id['idrac:d1']]) assert.deepEqual([r.exec, r.channel, r.noChannel], ['unverified', 'none', 'exec-unverified'], r.key);
});

test('D-3: 공유 토큰으로 올린 이름만 있는 법인은 확인하지 못한 담당이다 — 대상 목록 · 지금의 담당이 같이 막는다 / 개별 토큰으로 확인되면 그 엣지로 간다', async () => {
  clean(); setVcs([{ id: 'vcS', collectMode: 'site' }]); putExtra('u1', '10.32.9.1', { corp: 'vcS' });
  setSnap({ vcenters: [{ id: 'vcS', status: 'connected' }], vms: [vm('vcS', 1)] });
  const look = async () => { const rows = byKey((await T.loadTargets('os')).rows); const now = await T.execNow('os'); return ['vm:vcS:vm-1', 'x:u1'].map((k) => [rows[k].exec, rows[k].noChannel, now(rows[k]).exec, now(rows[k]).reason].join('|')); };
  const { setInventory, dropInventory } = await import('../src/central/inventory.js'); const slice = { vcenter: { id: 'vcS', status: 'connected' }, hosts: [], vms: [{ id: 'vcS:vm-1' }] };
  try {
    setInventory('vcS', slice, 'edge-claimed', Date.now(), { verified: false });
    assert.deepEqual(await look(), Array(2).fill('unverified|exec-unverified|unverified|exec-unverified'));
    dropInventory('vcS'); setInventory('vcS', slice, 'edge-real', Date.now(), { verified: true });
    assert.deepEqual(await look(), Array(2).fill('edge:edge-real||edge:edge-real|'));
  } finally { dropInventory('vcS'); }
});

/* ── E-1 서버 등록부와 추가 대상에 같은 서버가 있을 때 ──────────────────── */

test('E-1: 추가 대상으로 바꾼 서버를 서버 등록부에 올리면 등록부 줄 하나만 대상이다 — 법인 · 포트 · 통로가 다르면 다른 서버다 / 대상 줄에 다른 번호를 붙이지 않는다', () => {
  const of = (b, x) => compose({ bm: [bm('b1', '10.30.6.1', b)], extra: [ex('e1', '10.30.6.1', x)] })['x:e1'].noChannel || '대상';
  assert.deepEqual([of({}, {}), of({ vcenterId: 'vcE' }, { corp: 'vcE' }), of({ vcenterId: 'vcE' }, { corp: 'vcF' }), of({}, { port: 2222 }), of({}, { kind: 'bm-windows' })], ['duplicate-address', 'duplicate-address', '대상', '대상', '대상'], '둘째 — 등록부는 중앙 · 추가 대상은 그 법인의 엣지');
  const by = compose({ bm: [bm('b1', '10.30.6.1', { vcenterId: 'vcE' })], execMap: new Map([['vcE', { where: 'none' }]]), extra: [ex('e1', '10.30.6.1', { corp: 'vcE' }), ex('e2', '10.30.6.1', { corp: 'vcE' })] });
  assert.deepEqual([by['bm:b1'].channel, by['x:e1'].noChannel, by['x:e2'].noChannel], ['ssh', 'exec-none', 'exec-none']);
  for (const r of Object.values(by)) for (const k of ['aliases', 'apart', 'others']) assert.equal(k in r, false, `${r.key} ${k}`);
});

test('E-1: 같은 서버일 수 있는 줄이 둘이면 앞의 줄에 걸어 빼기만 한다 / 실행 위치까지 같은 줄이 있으면 그것이다 · 어느 것인지 모르면 법인도 물려받지 않는다', () => {
  const at = '10.30.6.2'; const kf = [ex('e1', at, { corp: 'vcE' }), ex('e2', at, { corp: 'vcF' })]; const ids = (by) => Object.values(by).map((r) => [r.key, r.dupOf || '']);
  assert.deepEqual(ids(compose({ extra: [...kf, ex('e3', at)] })), [['x:e1', ''], ['x:e2', ''], ['x:e3', 'x:e1']], '두 번 바꾸지 않게 뺀다');
  assert.deepEqual(ids(compose({ bm: [bm('b1', at, { vcenterId: 'vcF' })], extra: [kf[0], ex('e3', at)] })), [['bm:b1', ''], ['x:e1', ''], ['x:e3', 'bm:b1']], '중앙에서 같은 주소로 붙는 줄');
  assert.deepEqual(ids(compose({ extra: [ex('e1', at, { corp: 'vcE', agent: 'a' }), ex('e2', at, { corp: 'vcE', agent: 'b' }), ex('e3', at, { corp: 'vcE' })] })), [['x:e1', ''], ['x:e2', ''], ['x:e3', 'x:e1']], '엣지 이름을 서로 다르게 적은 두 줄');
  assert.deepEqual(ids(compose({ extra: [ex('e0', at), ex('e1', at, { corp: 'vcE', agent: 'a' }), ex('e2', at, { corp: 'vcE' }), ex('e3', at, { corp: 'vcF' })] })), [['x:e0', ''], ['x:e1', ''], ['x:e2', 'x:e0'], ['x:e3', 'x:e0']], 'vcE 의 줄(e2)이 둘에 걸렸다고 e0 를 vcE 의 서버로 정하면, e0 일 수 있는 vcF 의 줄이 따로 남아 두 번 바꾼다');
});

/* ── D-2 같은 vCenter 를 두 번호로 등록 ──────────────────────────────── */

const LOCAL = (ids) => new Map(ids.map((id) => [id, { where: 'local' }]));
/** ESXi 대상 — vcs: [{ id, host, uuid }] · hosts: [[vc, n, { name, ip, tag, state }]] → 'esxi:…' → 남은 줄은 '' · 뺀 줄은 남은 줄의 key */
function esxiOf(vcs, hosts, o = {}) {
  const rows = T.composeTargets({ kind: 'esxi', vcenters: vcs.map((v) => ({ name: `${v.id} 이름`, ...v })), execMap: LOCAL(vcs.map((v) => v.id)), vcState: new Map(vcs.map((v) => [v.id, { status: 'connected', uuid: v.uuid || '' }])),
    hosts: hosts.map(([vc, n, h = {}]) => ({ id: `${vc}:host-${n}`, vcenterId: vc, name: h.name ?? `esx${n}`, mgmtIp: h.ip ?? `10.50.0.${n}`, serviceTag: h.tag ?? '', connectionState: h.state ?? 'CONNECTED' })), ...o });
  for (const r of rows) assert.equal(r.channel, r.dupOf || r.noChannel ? 'none' : 'esxi', r.key);
  return { by: byKey(rows), dup: Object.fromEntries(rows.map((r) => [r.key.slice(5), r.dupOf ? (assert.equal(r.noChannel, 'duplicate-address'), r.dupOf.slice(5)) : r.noChannel])) };
}

test('D-2: 같은 vCenter 를 두 번호로 등록하면 그 ESXi 는 한 줄만 바꾼다 — 고유 번호 · 주소(스킴 · 포트 · 대소문자를 걷은 것) · moref + 이름 + 관리 IP', () => {
  const two = [['vcA', 1], ['vcB', 1]]; const dup = { 'vcA:host-1': '', 'vcB:host-1': 'vcA:host-1' };
  const r = esxiOf([{ id: 'vcA', host: 'https://VC.corp.example.' }, { id: 'vcB', host: 'https://vc.corp.example:443/' }], [['vcA', 1, { ip: '' }], ['vcB', 1, { ip: '' }]]);
  assert.deepEqual(r.dup, dup, '주소가 같다'); assert.equal(r.by['esxi:vcB:host-1'].dupName, 'esx1 · vcA 이름', '이름만으로는 어느 줄인지 모른다 — 법인 이름을 함께');
  assert.deepEqual(esxiOf([{ id: 'vcA', host: 'https://vc.corp.example', uuid: 'U-1' }, { id: 'vcB', host: 'https://10.1.0.9', uuid: 'u-1' }], [['vcA', 1, { ip: '' }], ['vcB', 1, { ip: '' }]]).dup, dup, '이름과 IP 로 따로 등록 — 고유 번호가 같다');
  assert.deepEqual(esxiOf([{ id: 'vcA' }, { id: 'vcB' }], two).dup, dup, '주소 · 고유 번호를 몰라도 moref · 이름 · 관리 IP 가 전부 같다(재현 u18)');
  assert.deepEqual(esxiOf([{ id: 'vcA' }, { id: 'vcB' }, { id: 'vcC' }], [['vcC', 1], ['vcB', 1], ['vcA', 1]]).dup, { 'vcA:host-1': '', 'vcB:host-1': 'vcA:host-1', 'vcC:host-1': 'vcA:host-1' }, '셋이어도 하나만 — 남는 줄은 목록 순서가 아니라 등록부 순서다');
});

test('D-2: 다른 호스트까지 빼지 않는다 — 장비 표지 · vCenter 고유 번호가 다르면 이름 · 주소 · moref 가 같아도 다른 호스트다(법인마다 같은 틀로 설치)', () => {
  const none = { 'vcA:host-1': '', 'vcB:host-1': '' }; const two = (a, b) => [['vcA', 1, a], ['vcB', 1, b]]; const V = [{ id: 'vcA' }, { id: 'vcB' }];
  assert.deepEqual(esxiOf(V, two({ tag: 'ABC1234' }, { tag: 'XYZ9876' })).dup, none, '표지가 둘 다 있고 다르다');
  assert.deepEqual(esxiOf([{ id: 'vcA', uuid: 'u-1' }, { id: 'vcB', uuid: 'u-2' }], two()).dup, none, '서로 다른 vCenter 의 같은 moref 는 우연이다');
  assert.deepEqual(esxiOf([{ id: 'vcA', host: 'https://vcsa.local', uuid: 'u-1' }, { id: 'vcB', host: 'https://vcsa.local', uuid: 'u-2' }], two()).dup, none, '법인마다 같은 이름의 주소 — 고유 번호가 다르다');
  assert.deepEqual(esxiOf([{ id: 'vcA', host: 'https://vcsa.local' }, { id: 'vcB', host: 'https://vcsa.local' }], two({ name: 'esx-kr', ip: '10.50.1.1' }, { name: 'esx-pl', ip: '10.60.1.1' })).dup, none, '주소가 같아도 이름 · 관리 IP 가 둘 다 다르면 모른다');
  assert.deepEqual(esxiOf(V, two({ name: 'esx-a', tag: 'CZ20480ABC' }, { name: 'esx-b', ip: '10.50.0.77', tag: 'CZ20480ABC' })).dup, none, '블레이드 섀시 번호 — 표지만 같고 이름 · 주소가 다르다');
  assert.deepEqual(esxiOf(V, two({ name: 'esxi01', ip: '10.50.1.1' }, { name: 'esxi01', ip: '10.60.1.1' })).dup, none, '표지를 모르고 관리 IP 가 다르다 — 법인마다 첫 호스트는 host-1 · esxi01 이다');
  for (const tag of ['To Be Filled By O.E.M.', '0123456789', 'None', 'Default string']) assert.deepEqual(esxiOf(V, [['vcA', 1, { tag }], ['vcB', 2, { name: 'esx1', ip: '10.50.0.9', tag }]]).dup, { 'vcA:host-1': '', 'vcB:host-2': '' }, `자리표시 문구 ‘${tag}’ 는 표지가 아니다`);
});

test('D-2: 두 vCenter 에 보이는 같은 호스트(표지와 이름이 같음)는 연결된 쪽을 남긴다 — 끊긴 쪽은 바꿀 수 없다 / 실행할 곳을 못 정한 줄은 다른 줄을 밀어내지 않는다', () => {
  const V = [{ id: 'vcA', uuid: 'u-1' }, { id: 'vcB', uuid: 'u-2' }]; const h = (vc, n, state) => [vc, n, { name: 'esx-moved', ip: '10.50.0.5', tag: 'ABC1234', state }];
  assert.deepEqual(esxiOf(V, [h('vcA', 5, 'DISCONNECTED'), h('vcB', 9, 'CONNECTED')]).dup, { 'vcA:host-5': 'vcB:host-9', 'vcB:host-9': '' });
  assert.deepEqual(esxiOf(V, [h('vcB', 9, 'MAINTENANCE'), h('vcA', 5, 'NOT_RESPONDING')]).dup, { 'vcA:host-5': 'vcB:host-9', 'vcB:host-9': '' }, '유지보수 모드는 연결돼 있다');
  assert.deepEqual(esxiOf(V, [h('vcB', 9, 'CONNECTED'), h('vcA', 5, 'CONNECTED')]).dup, { 'vcA:host-5': '', 'vcB:host-9': 'vcA:host-5' }, '둘 다 연결로 보이면 등록부 순서');
  assert.deepEqual(esxiOf([{ id: 'vcA' }, { id: 'vcB' }], [['vcA', 1], ['vcB', 1]], { execMap: new Map([['vcA', { where: 'none' }], ['vcB', { where: 'local' }]]) }).dup, { 'vcA:host-1': 'exec-none', 'vcB:host-1': '' });
});

test('D-2: 뺀 줄이 아는 표지는 남은 줄이 물려받는다 — 앞의 줄에 표지가 없어도 뒤의 다른 호스트와 섞이지 않는다', () => {
  const V = ['vcA', 'vcB', 'vcC'].map((id) => ({ id }));
  assert.deepEqual(esxiOf(V, [['vcA', 1], ['vcB', 1, { tag: 'ABC1234' }], ['vcC', 1, { tag: 'XYZ9876' }]]).dup, { 'vcA:host-1': '', 'vcB:host-1': 'vcA:host-1', 'vcC:host-1': '' }, 'B 를 이은 뒤의 A 는 ABC1234 다 — C 는 다른 호스트');
  assert.deepEqual(esxiOf(V, [['vcA', 1], ['vcB', 1, { tag: 'ABC1234' }], ['vcC', 7, { name: 'esx1', ip: '10.99.0.1', tag: 'ABC1234' }]]).dup, { 'vcA:host-1': '', 'vcB:host-1': 'vcA:host-1', 'vcC:host-7': 'vcA:host-1' }, 'B 의 표지로 C 도 같은 호스트다');
  assert.deepEqual(esxiOf([{ id: 'vcA', host: 'https://vcsa.local' }, { id: 'vcB', host: 'https://vcsa.local', uuid: 'u-1' }, { id: 'vcC', host: 'https://vcsa.local', uuid: 'u-2' }], [['vcA', 1], ['vcB', 1], ['vcC', 1]]).dup, { 'vcA:host-1': '', 'vcB:host-1': 'vcA:host-1', 'vcC:host-1': '' }, 'vCenter 의 고유 번호도 같다');
  assert.deepEqual(esxiOf([{ id: 'vcA', host: 'https://p.local' }, { id: 'vcB', host: 'https://q.local', uuid: 'u-1' }, { id: 'vcC', host: 'https://r.local', uuid: 'u-2' }], [['vcA', 1], ['vcB', 1], ['vcC', 1]]).dup, { 'vcA:host-1': '', 'vcB:host-1': 'vcA:host-1', 'vcC:host-1': '' }, '주소가 달라 호스트로 이어진 뒤에도 — vcA 는 u-1 이다');
});

test('D-2: 무작위 세계 — 한 호스트는 남은 줄이 꼭 하나다(두 번 바꾸지도 · 빠뜨리지도 않는다) · 목록 순서가 달라도 같은 줄이 남는다', () => {
  let seed = 11; const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let round = 0; round < 300; round += 1) {
    const real = 1 + rnd(3); const vcs = []; const hosts = []; const unit = new Map();
    for (let v = 0; v < real; v += 1) {
      const known = rnd(3) > 0; const regs = 1 + rnd(3);   // 실제 vCenter 하나를 한 번 ~ 세 번 등록
      const units = Array.from({ length: 1 + rnd(3) }, (_, i) => ({ n: i + 1, name: rnd(4) ? `esx${i + 1}` : `esx${i + 1}.site${v}`, ip: `10.50.0.${i + 1}`, tag: rnd(4) ? `TAG${v}A0${i}` : '' }));
      for (let k = 0; k < regs; k += 1) {
        const id = `vc${v}${'abc'[k]}`; vcs.push({ id, host: `https://vcsa${known ? '' : v}.local`, uuid: known ? `u-${v}` : '' });
        for (const u of units) { hosts.push([id, u.n, { ...u, state: 'CONNECTED' }]); unit.set(`${id}:host-${u.n}`, `${v}/${u.n}`); }
      }
    }
    const strict = vcs.every((v) => v.uuid) || hosts.every(([, , h]) => h.tag);   // 고유 번호도 표지도 모르는 두 법인의 같은 이름 · 주소 · moref 는 가를 수 없다(안전한 쪽 — 뺀다)
    const shuffled = hosts.map((x) => [rnd(1000), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const a = esxiOf(vcs, hosts).dup; assert.deepEqual(esxiOf(vcs, shuffled).dup, a, `판 ${round}`);
    const left = new Map(); for (const [k, of] of Object.entries(a)) { if (of) assert.equal(a[of], '', '뺀 줄은 남은 줄을 가리킨다'); else left.set(unit.get(k), (left.get(unit.get(k)) || 0) + 1); }
    for (const [u, n] of left) assert.equal(n, 1, `판 ${round}: 호스트 ${u} 가 ${n}줄 남았다`);
    if (strict) assert.equal(left.size, new Set(unit.values()).size, `판 ${round}: 빠진 호스트가 있다`);
  }
});

test('D-2: 같은 vCenter 를 두 번 등록하면 VM 도 한 줄만 — 다른 VM(고유 번호가 다름) · 복제본(moref 가 다름)은 빼지 않는다', () => {
  const V = [{ id: 'vcA', name: '본사', host: 'https://vc.corp.example' }, { id: 'vcB', name: '본사(다시 등록)', host: 'https://VC.corp.example/' }, { id: 'vcC', name: '지사', host: 'https://vc.other.example' }];
  const of = (vms, uuids = {}) => { const rows = T.composeTargets({ kind: 'os', vcenters: V, execMap: LOCAL(['vcA', 'vcB', 'vcC']), vcState: new Map(V.map((v) => [v.id, { status: 'connected', uuid: uuids[v.id] || '' }])), vms }); return Object.fromEntries(rows.map((r) => [r.key.slice(3), r.dupOf ? (assert.deepEqual([r.channel, r.noChannel], ['none', 'duplicate-address']), r.dupOf.slice(3)) : r.channel])); };
  const v = (vc, n, name, iu, o = {}) => vm(vc, n, { name, instanceUuid: iu, ...o });
  assert.deepEqual(of([v('vcB', 7, 'app7', 'iu-7'), v('vcA', 7, 'app7', 'iu-7')]), { 'vcB:vm-7': 'vcA:vm-7', 'vcA:vm-7': 'guest' }, '남는 줄은 등록부 순서');
  assert.deepEqual(of([v('vcA', 7, 'app7', ''), v('vcB', 7, 'app7', '')]), { 'vcA:vm-7': 'guest', 'vcB:vm-7': 'vcA:vm-7' });
  assert.deepEqual(of([v('vcA', 7, 'app7', 'iu-7'), v('vcB', 7, 'app7', 'iu-8')]), { 'vcA:vm-7': 'guest', 'vcB:vm-7': 'guest' }, '고유 번호가 다르면 다른 VM');
  assert.deepEqual(of([v('vcA', 7, 'app7', 'iu-7'), v('vcB', 7, 'app7', 'iu-7')], { vcA: 'u-1', vcB: 'u-2' }), { 'vcA:vm-7': 'guest', 'vcB:vm-7': 'guest' }, 'vCenter 의 고유 번호가 다르면 주소가 같아도 다른 vCenter');
  assert.deepEqual(of([v('vcA', 7, 'app7', 'iu-7'), v('vcC', 90, 'app7', 'iu-7'), v('vcC', 7, 'app7', 'iu-9')]), { 'vcA:vm-7': 'guest', 'vcC:vm-90': 'guest', 'vcC:vm-7': 'guest' }, '재해 복구 쪽의 복제본 · 이름과 moref 만 같은 다른 법인의 VM 은 그대로 대상이다');
  assert.deepEqual(of([v('vcA', 7, 'app7', 'iu-7'), v('vcC', 7, 'app7', 'iu-7')]), { 'vcA:vm-7': 'guest', 'vcC:vm-7': 'vcA:vm-7' }, '주소를 다르게 적은 같은 vCenter — moref · 이름 · 고유 번호가 전부 같다');
  assert.deepEqual(of([v('vcA', 7, 'app7', 'iu-7', { powerState: 'POWERED_OFF' }), v('vcB', 7, 'app7', 'iu-7')]), { 'vcA:vm-7': 'none', 'vcB:vm-7': 'guest' }, '쓸 수 없는 줄은 다른 줄을 밀어내지 않는다');
  for (const [x, y] of [['', ''], ['iu-7', ''], ['', 'iu-7']]) assert.deepEqual(of([v('vcA', 7, 'app7', x), v('vcC', 7, 'app7', y)]), { 'vcA:vm-7': 'guest', 'vcC:vm-7': 'guest' }, '주소가 다른 vCenter 이고 VM 의 고유 번호를 한쪽이라도 모른다 — 같다고 할 근거가 없다');
});

test('D-2: 물리 서버 · iDRAC 의 법인도 같은 vCenter 면 같은 법인이다 — 옛 번호와 새 번호로 갈려 적힌 한 서버를 두 번 바꾸지 않는다', () => {
  const vcenters = [{ id: 'vcA', name: 'A', host: 'https://vc.corp.example' }, { id: 'vcB', name: 'A(새)', host: 'https://vc.corp.example' }]; const execMap = new Map([['vcA', { where: 'local' }], ['vcB', { where: 'edge', agent: 'edge-a' }]]);
  const o = byKey(T.composeTargets({ kind: 'os', vcenters, execMap, bm: [bm('b1', '10.30.8.1', { vcenterId: 'vcA' })], extra: [ex('e1', '10.30.8.1', { corp: 'vcB' })] }));
  assert.deepEqual([o['bm:b1'].channel, o['x:e1'].noChannel], ['ssh', 'duplicate-address']);
  const two = (uuid) => { const d = byKey(T.composeTargets({ kind: 'idrac', vcenters, execMap, vcState: new Map(['vcA', 'vcB'].map((id) => [id, { status: 'connected', uuid }])), idrac: [{ id: 'd1', name: 'd1', host: '10.30.8.2', vcenterId: 'vcA' }, { id: 'd2', name: 'd2', host: 'https://10.30.8.2', vcenterId: 'vcB' }] })); return [d['idrac:d1'].channel, d['idrac:d2'].noChannel]; };
  assert.deepEqual([two('u-1'), two('')], [['idrac', 'duplicate-address'], ['idrac', '']], '고유 번호까지 같은 vCenter 면 한 장비다 · 고유 번호를 모르고 보는 곳이 다르면(중앙 · 엣지) 모르는 것이다 — 저마다 대상이다');
});

test('D-2 · E-1: 고유 번호를 모르고 vCenter 의 주소 글자만 같으면(보는 곳이 다르다) 물리 서버는 두 번 바꾸지 않게 빼기만 하고, iDRAC 은 저마다 대상이다 — 뺀 줄에 한 지정은 남은 줄에 쓰지 않는다(다른 법인의 서버일 수 있다)', () => {
  const at = '10.30.8.5'; const E = { where: 'edge', agent: 'edge-e' }; const F = { where: 'edge', agent: 'edge-f' }; const LAPS = (reg) => new Map([[reg, { laps: 1 }]]);
  /** 법인 둘의 물리 서버 · iDRAC 이 같은 주소에 있다 → [둘째 줄의 사유, 둘째 줄의 지정이 첫 줄에 쓰이는가, iDRAC 도 같은 순서로] */
  const of = (uuids, e = E, f = F, host = 'https://10.0.0.10') => {
    const o = { vcenters: ['vcE', 'vcF'].map((id) => ({ id, name: id, host })), execMap: new Map([['vcE', e], ['vcF', f]]), vcState: new Map([['vcE', { uuid: uuids[0] }], ['vcF', { uuid: uuids[1] }]]) };
    const by = byKey(T.composeTargets({ kind: 'os', ...o, bm: [bm('b1', at, { vcenterId: 'vcE' })], extra: [ex('e1', at, { corp: 'vcF' })], marks: LAPS('x:e1') })); const d = byKey(T.composeTargets({ kind: 'idrac', ...o, idrac: [['d1', 'vcE'], ['d2', 'vcF']].map(([id, vcenterId]) => ({ id, name: id, host: at, vcenterId })), marks: LAPS('idrac:d2') }));
    return [by['x:e1'].noChannel, by['bm:b1'].laps === true, d['idrac:d2'].noChannel, d['idrac:d1'].laps === true];
  };
  const [cut, two, one] = [['duplicate-address', false, '', false], ['', false, '', false], ['duplicate-address', true, 'duplicate-address', true]];
  assert.deepEqual([of(['u-1', '']), of(['', 'u-2']), of(['', ''])], [cut, cut, cut], '한쪽이라도 모른다(그 법인의 엣지가 끊겼거나 아직 한 번도 못 읽었다)');
  assert.deepEqual(of(['u-1', 'u-2']), two, '다른 vCenter — 다른 서버다'); assert.deepEqual(of(['u-1', 'u-1']), one, '같은 vCenter 다 — 그 법인의 같은 주소는 한 장비다. iDRAC 도 맡은 곳이 다르게 적혔을 뿐이다(온보딩이 만든 줄과 스캔이 만든 줄이 그렇다)');
  assert.deepEqual([of(['', ''], { where: 'local' }, { where: 'local' }), of(['', 'u-2'], E, { where: 'edge', agent: 'EDGE-E' })], [one, one], '같은 곳에서 같은 주소로 붙는다 — 같은 vCenter 다');
  assert.deepEqual(of(['', ''], { where: 'local' }), cut, '중앙이 본 주소와 엣지가 본 주소');
  assert.deepEqual(of(['', ''], { where: 'none' }, { where: 'none' }), ['exec-none', false, 'exec-none', false], '둘 다 어디서 보는지 모른다 — 같은 곳이라고 하지 않는다');
  const three = (from) => byKey(T.composeTargets({ kind: 'os', vcenters: [{ id: 'v1', name: 'v1', host: 'https://vc.corp.example' }, { id: 'v2', name: 'v2', host: 'https://10.0.0.10' }, { id: 'v3', name: 'v3', host: 'https://10.0.0.10' }], execMap: new Map([['v1', E], ['v2', F], ['v3', from]]), vcState: new Map([['v1', { uuid: 'u-1' }], ['v2', { uuid: 'u-1' }]]), bm: [bm('b1', at, { vcenterId: 'v1' })], extra: [ex('g3', at, { corp: 'v3' })], marks: LAPS('x:g3') }))['bm:b1'].laps === true;
  assert.deepEqual([three(E), three(F)], [false, true], '보는 곳은 **그 주소를 적은** 등록의 것이다 — v1 과 v3 의 엣지가 같아도 10.0.0.10 은 v2(다른 엣지)가 적은 주소다');
  const by = (reg) => byKey(T.composeTargets({ kind: 'os', vcenters: ['vcE', 'vcF'].map((id) => ({ id, name: id, host: 'https://10.0.0.10' })), execMap: new Map([['vcE', E], ['vcF', F]]), bm: [bm('b1', at)], extra: [ex('e1', at, { corp: 'vcE' }), ex('e2', at, { corp: 'vcF' })], marks: LAPS(reg) }));
  assert.deepEqual([by('x:e1')['x:e1'].dupOf, by('x:e1')['x:e2'].dupOf, by('x:e1')['bm:b1'].laps, by('x:e2')['bm:b1'].laps], ['bm:b1', 'bm:b1', null, null], '법인을 모르는 중앙의 줄 — 겹침을 보려고 vcE 의 서버로 정한 뒤에도 엣지가 맡은 법인의 지정을 쓰지 않는다');
});

test('D-2: 실제 등록부 · 스냅샷으로 — 등록부의 주소와 수집한 고유 번호를 읽는다', async () => {
  clean(); const hosts = ['vcA', 'vcB'].map((c) => ({ id: `${c}:host-1`, vcenterId: c, name: 'esx1', mgmtIp: '', connectionState: 'CONNECTED' }));
  const look = async (vcs, uuids) => { setVcs(vcs); setSnap({ vcenters: vcs.map((v, i) => ({ id: v.id, status: 'connected', instanceUuid: uuids[i] })), hosts, vms: [vm('vcA', 1, { name: 'same' }), vm('vcB', 1, { name: 'same' })] });
    const e = byKey((await T.loadTargets('esxi')).rows); const o = byKey((await T.loadTargets('os')).rows); return [e['esxi:vcB:host-1'].noChannel, o['vm:vcB:vm-1'].noChannel]; };
  const same = ['duplicate-address', 'duplicate-address'];
  assert.deepEqual(await look([{ id: 'vcA', host: 'https://vc.corp.example' }, { id: 'vcB', host: 'https://vc.corp.example' }], ['', '']), same);
  assert.deepEqual(await look([{ id: 'vcA' }, { id: 'vcB' }], ['u-1', 'u-1']), same);
  assert.deepEqual(await look([{ id: 'vcA', host: 'https://vc.corp.example' }, { id: 'vcB', host: 'https://vc.corp.example' }], ['u-1', 'u-2']), ['', '']);
});

test('E-1 · H12: 같은 서버라서 뺀 줄에 사람이 해 둔 LAPS 지정은 남은 줄에도 쓴다 — 두 줄 가운데 어느 쪽에 지정했든 LAPS 가 관리하는 계정을 바꾸지 않게 / 종류 지정은 옮기지 않는다', async () => {
  const at = '10.30.9.9'; const WIN = { corp: 'vcA', kind: 'bm-windows', name: 'win-1' }; const said = (laps, kind = null) => ({ kind, laps });
  const of = (marks, adLaps = 0, o = {}) => compose({ bm: [bm('b1', at, { os: 'windows', vcenterId: 'vcA', name: 'win-1' })], extra: ['g1', 'g2'].map((id) => ex(id, at, WIN)), marks: new Map(Object.entries(marks)),
    ad: new Map([['vcA', { complete: true, names: new Map([['win-1', { dns: '', dc: 0, laps: adLaps }]]) }]]), ...o })['bm:b1'].laps;
  assert.deepEqual([of({}), of({}, 1)], [false, true], '지정이 없으면 AD 가 말한 그대로');
  assert.deepEqual([of({ 'x:g1': said(1) }), of({ 'x:g2': said(1) }), of({ 'x:g1': said(0) }, 1)], [true, true, false], '뺀 줄의 지정도 사람의 지정이다 — AD 값보다 먼저');
  assert.deepEqual([of({ 'x:g1': said(1), 'x:g2': said(0) }), of({ 'x:g1': said(0), 'x:g2': said(1) })], [true, true], '서로 어긋나면 LAPS 쪽 — 순서와 상관없이');
  assert.deepEqual([of({ 'bm:b1': said(0), 'x:g1': said(1) }), of({ 'bm:b1': said(1), 'x:g1': said(0) })], [false, true], '이 줄에 한 지정이 먼저다(되돌리는 길)');
  assert.deepEqual([of({ 'bm:b1': said(null, 'windows'), 'x:g1': said(1) }), of({ 'x:g1': said(null, 'windows') }, 1), of({ 'x:g1': said(null, 'windows') })], [true, true, false], '종류만 지정한 줄은 LAPS 를 말하지 않은 것이다');
  assert.equal(of({ 'x:g1': said(1) }, 0, { extra: [ex('g1', at, { ...WIN, corp: 'vcE' })] }), false, '다른 법인의 서버다');
  // 어느 종류든 — 물리 서버끼리 · iDRAC · 두 번 등록한 vCenter 의 VM · ESXi
  const flows = (make, reg, to, kind = null) => byKey(make({ marks: new Map([[reg, said(1, kind)]]) }))[to]; const V3 = ['vcA', 'vcB', 'vcC'].map((id) => ({ id, name: id })); const same = new Map(V3.map((v) => [v.id, { status: 'connected', uuid: 'u-1' }]));
  const phys = (o) => T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, bm: [bm('b1', '10.30.9.1'), bm('b2', '10.30.9.1'), bm('b3', '10.30.9.1', { port: 2222 })], ...o }); assert.deepEqual(['bm:b2', 'bm:b3'].map((k) => flows(phys, k, 'bm:b1').laps), [true, null]);
  const idr = (o) => T.composeTargets({ kind: 'idrac', vcenters: VCS, execMap: EXEC, idrac: ['i1', 'i2', 'i3', 'i4'].map((id, i) => ({ id, name: id, host: '10.30.9.2', vcenterId: ['vcE', '', 'vcF', 'vcE'][i] })), ...o });
  assert.deepEqual([byKey(idr({}))['idrac:i2'].dupOf, byKey(idr({}))['idrac:i3'].dupOf, ...['idrac:i2', 'idrac:i4'].map((k) => flows(idr, k, 'idrac:i1').laps)], [undefined, undefined, null, true], '법인을 비운 등록(중앙)은 저마다 대상이고 그 줄의 지정을 옮기지 않는다 — vcE 의 iDRAC(엣지)과 다른 장비일 수 있다');
  const esx = (o) => T.composeTargets({ kind: 'esxi', vcenters: V3, execMap: LOCAL(['vcA', 'vcB', 'vcC']), vcState: same, hosts: V3.map((v) => ({ id: `${v.id}:host-1`, vcenterId: v.id, name: 'esx1', mgmtIp: '10.50.0.1', connectionState: 'CONNECTED' })), ...o }); assert.deepEqual(['esxi:vcB:host-1', 'esxi:vcC:host-1'].map((k) => flows(esx, k, 'esxi:vcA:host-1').laps), [true, true]);
  const vms = (o) => T.composeTargets({ kind: 'os', vcenters: V3, execMap: LOCAL(['vcA', 'vcB', 'vcC']), vcState: same, vms: ['vcA', 'vcB'].map((v) => vm(v, 7, { name: 'app7' })), bm: [bm('b1', '10.20.0.8', { vcenterId: 'vcA' })], ...o }); const got = flows(vms, 'vm:vcB:vm-7', 'vm:vcA:vm-7', 'windows'); const twin = flows(vms, 'bm:b1', 'vm:vcA:vm-7');
  assert.deepEqual([got.laps, got.family, twin.laps, twin.twin?.key], [true, 'linux', null, 'bm:b1'], '종류 지정은 그 번호의 것이다 · 다른 통로의 짝은 뺀 줄이 아니다');
  // 실제 등록부 · DB 로: 추가 대상에 지정 → 서버 등록부에도 올림 → 되돌리기
  world(); putExtra('x9', '10.32.0.9', { ...WIN, corp: 'vcE' }); await V.setMark('x:x9', { laps: true }); const id = saveBm('win-1', '10.32.0.9', { os: 'windows', vcenterId: 'vcE' });
  const now = async () => (await V.targetsWithStatus('os')).rows.find((r) => r.key === `bm:${id}`).laps; assert.equal(await now(), true);
  await V.setMark(`bm:${id}`, { laps: false }); assert.equal(await now(), false, '이 줄에 ‘아님’ 을 지정하면 풀린다'); await V.setMark(`bm:${id}`, { laps: null }); assert.equal(await now(), true, '그 지정을 풀면 다시 뺀 줄의 것');
});

/* ── D-7 이름이 같은 데이터센터 둘 ───────────────────────────────────── */

/** vcA 의 VM 들: [[데이터센터 길, 폴더 길], …] → { paths: 행의 폴더 길 · pick(길): 그 폴더로 고른 VM 의 자리(1부터) } */
function folders(list, more = []) {
  const rows = T.composeTargets({ kind: 'os', vcenters: VCS, execMap: EXEC, vms: [...list.map(([vcDcPath, folderPath], i) => vm('vcA', i + 1, { vcDcPath, folderPath })), ...more] });
  return { paths: rows.map((r) => r.folderPath), pick: (p) => T.filterTargets(rows, { folder: { vcenterId: 'vcA', path: p } }).map((r) => Number(r.key.slice(r.key.lastIndexOf('-') + 1))) };
}

test('D-7: 이름이 같은 데이터센터가 둘이면(KR/DC1 · US/DC1) 그 vCenter 는 데이터센터의 전체 길을 앞에 붙인다 — 폴더 범위에 다른 데이터센터의 VM 이 섞이지 않는다', () => {
  const r = folders([['KR/DC1', '/Prod'], ['KR/DC1', '/Prod/Web'], ['US/DC1', '/Prod'], ['US/DC1', '/'], ['Lab', '/Prod'], [null, null], [null, '/Prod']]);
  assert.deepEqual(r.paths, ['/KR/DC1/Prod', '/KR/DC1/Prod/Web', '/US/DC1/Prod', '/US/DC1', '/Lab/Prod', null, null]);
  assert.deepEqual([r.pick('/KR/DC1/Prod'), r.pick('/US/DC1'), r.pick('/US'), r.pick('/DC1/Prod'), r.pick('/Prod')], [[1, 2], [3, 4], [3, 4], [], []]);
  assert.deepEqual(folders([['DC1', '/Prod'], ['KR/DC1', '/Prod']]).paths, ['/DC1/Prod', '/KR/DC1/Prod'], '뿌리의 데이터센터와 폴더 속 데이터센터');
  const mix = folders([['KR/DC1', '/Web'], ['US/DC1', '/Web'], ['X/KR', '/DC1/Web']]);
  assert.deepEqual([mix.pick('/KR/DC1'), mix.pick('/X/KR/DC1')], [[1], [3]], '이름이 겹치지 않는 데이터센터만 끝 이름으로 두면 KR 의 DC1 폴더가 KR/DC1 과 같은 글자가 된다 — 그 vCenter 는 모두 전체 길이다');
  assert.deepEqual(folders([['KR/Lab%2fA', '/P'], ['US/Lab%2fA', '/P']]).paths, ['/KR/Lab%2fA/P', '/US/Lab%2fA/P'], '이름 속 빗금은 원문 그대로 — 마디가 아니다');
});

test('D-7: 이름이 겹치지 않는 vCenter 의 길은 그대로다 — 하나면 붙이지 않고, 둘 이상이고 이름이 다르면 끝 이름만 / 다른 vCenter 의 데이터센터는 상관없다', () => {
  assert.deepEqual(folders([['KR/DC1', '/Prod'], ['KR/DC1', '/'], [null, null]]).paths, ['/Prod', '/', null]);
  assert.deepEqual(folders([['KR/DC1', '/Prod'], ['US/DC2', '/Prod']]).paths, ['/DC1/Prod', '/DC2/Prod']);
  assert.deepEqual(folders([['KR/DC1', '/Prod']], [vm('vcE', 9, { vcDcPath: 'US/DC1', folderPath: '/Prod' })]).paths, ['/Prod', '/Prod']);
  assert.deepEqual(folders([['KR/DC1', '/Prod'], ['/KR/DC1', '/Prod'], [' ', '/Prod'], [{}, '/Prod']]).paths, ['/Prod', '/Prod', '/Prod', '/Prod'], '적은 꼴만 다른 같은 길은 하나다');
});

test('D-7: 무작위 나무 — 어떤 VM 의 폴더를 고르든 같은 데이터센터의 그 폴더 아래 VM 만 나온다', () => {
  let seed = 5; const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }; const one = (l) => l[rnd(l.length)]; let mixed = 0;
  for (let round = 0; round < 400; round += 1) {
    const dcs = [];   // 한 자리에 이름이 같은 폴더와 데이터센터는 함께 있을 수 없다(vSphere 가 거절한다)
    for (let i = 0; i < 1 + rnd(4); i += 1) { const p = [...Array.from({ length: rnd(3) }, () => one(['KR', 'US', 'DC1'])), one(['DC1', 'DC2', 'KR'])].join('/'); if (!dcs.some((q) => q === p || q.startsWith(`${p}/`) || p.startsWith(`${q}/`))) dcs.push(p); }
    const list = Array.from({ length: 12 }, () => [one(dcs), one(['/', '/Prod', '/Prod/Web', '/DC1', '/KR/DC1', '/DC1/Prod'])]); const used = new Set(list.map((x) => x[0]));
    const r = folders(list); if (used.size > 1) mixed += 1;
    for (const [i, [dc, f]] of list.entries()) {
      if (used.size < 2 && f === '/') continue;   // 하나뿐이면 뿌리의 VM 은 폴더가 아니라 최상위로 고른다
      const want = list.flatMap(([d, g], j) => (d === dc && (f === '/' || g === f || g.startsWith(`${f}/`)) ? [j + 1] : []));
      assert.deepEqual(r.pick(r.paths[i]), want, `판 ${round} · ${dc} ${f} → ${r.paths[i]}`);
    }
  }
  assert.ok(mixed > 200, `데이터센터가 둘 이상인 판 ${mixed}`);
});

/* ── E-1 추가 대상 넣고 지우기 ───────────────────────────────────────── */

const add = (o) => V.addExtra([{ kind: 'bm-linux', ...o }], { _vcenters: VCS });
const live = () => db.all('SELECT id, corp, kind, name, host, port, agent FROM extra_targets ORDER BY rowid').map((r) => ({ ...r }));
const idAt = (host) => live().find((x) => x.host === host)?.id;
const led = (key, account, o = {}) => db.run('INSERT INTO ledger (key, account, cur, plan, phase, verified_at, updated_at) VALUES (?,?,?,?,?,?,?)', key, account, o.cur === undefined ? 'sealed' : o.cur, o.plan ?? null, o.phase || 'verified', o.at ?? null, 1);
const REJECT = (re) => (e) => e.status === 400 && e.expose === true && re.test(e.message);

test('E-1: 지웠다 다시 넣은 서버는 새 번호다 — 지운 줄은 표 · 목록 · 대상에 없고, 앞 기록(원장 · 시도)은 그 번호에 그대로 남는다(값은 다음 회차가 후보로 쓴다)', async () => {
  clean(); setVcs([{ id: 'vcA' }, edgeVc('vcE', 'edge-pl')]); setSnap({});
  assert.deepEqual(await add({ host: '10.40.0.1', name: 'db-1' }), { added: 1, names: ['db-1 10.40.0.1:22'] });
  const id = idAt('10.40.0.1'); const key = `x:${id}`; assert.match(id, /^[0-9a-f]{16}$/);
  led(key, 'root'); led(key, 'svc'); led(key, 'plan-only', { cur: null, plan: 'sealed', phase: 'sent' }); led('x:other', 'root'); await V.setMark(key, { laps: true });
  assert.deepEqual(await V.removeExtra(id), { removed: 1, ledger: 2, name: 'db-1 10.40.0.1:22' }, '현재 값이 있는 계정 수');
  assert.deepEqual([live(), await V.listExtra(), (await T.loadTargets('os')).rows], [[], [], []]);
  assert.deepEqual(await V.removeExtra(id), { removed: 0, ledger: 0, name: '' }, '이미 지운 줄');
  assert.deepEqual(await add({ host: '10.40.0.1', name: 'db-1', corp: 'vcA' }), { added: 1, names: ['db-1 10.40.0.1:22'] });
  const [row] = (await T.loadTargets('os')).rows; assert.deepEqual([row.key === key, row.key, row.laps], [false, `x:${live()[0].id}`, null], '지정은 등록 줄에 한 말이다 — 지운 줄의 것은 따라오지 않는다');
  assert.equal(db.get('SELECT COUNT(*) AS n FROM ledger WHERE key = ?', key).n, 3);
});

test('E-1: 이미 있는 추가 대상과 같은 서버 = 종류 · 주소(Linux 는 포트도)가 같고 법인 · 엣지가 어긋나지 않는다', async () => {
  /** 있는 줄 하나(번호 old) 뒤에 넣으면 같은 서버라고 거절하는가 */
  const same = async (was, now, mark) => { clean(); putExtra('old', was.host || '10.40.1.1', was); if (mark) db.run('INSERT INTO marks (key, kind) VALUES (?,?)', 'x:old', mark); try { await add({ host: '10.40.1.1', ...now }); assert.equal(live().length, 2); return false; } catch (e) { assert.ok(REJECT(/이미 있는 추가 대상/)(e), e.message); assert.equal(live().length, 1); return true; } };
  assert.deepEqual([await same({}, {}), await same({ corp: 'vcE' }, {}), await same({}, { corp: 'vcE' }), await same({ corp: 'vcE' }, { corp: 'vcE' }), await same({ corp: 'vcE' }, { corp: 'vcF' })], [true, true, true, true, false], '법인을 모르는 줄은 같은 서버일 수 있다 — 두 번 바꾸지 않게 거절하고 법인을 적게 한다 · 법인마다 사설 대역이 겹친다');
  assert.equal(await same({ host: 'DB01.Corp.example' }, { host: 'db01.corp.example' }), true); assert.equal(await same({ host: 'db01' }, { host: 'db01.corp.example' }), false, 'DNS 는 묻지 않는다');
  assert.deepEqual([await same({ port: 22 }, { port: 2222 }), await same({ port: null }, {}), await same({ port: 2222 }, { port: '2222' })], [false, true, true], '포트가 다르면 다른 서버일 수 있다(한 주소에 포트로 여러 서버를 여는 곳) · 포트가 빈 옛 줄은 22');
  assert.deepEqual([await same({ kind: 'bm-windows', port: 22 }, { kind: 'bm-windows' }), await same({ kind: 'bm-windows', port: 0 }, {}), await same({}, { kind: 'bm-windows' })], [true, false, false], 'Windows 의 포트는 설정값이라 보지 않는다(예전 판은 22 로 적었다) · 종류가 다르면 다른 서버');
  assert.deepEqual([await same({}, { kind: 'bm-windows' }, 'windows'), await same({}, {}, 'windows')], [true, false], '사람이 종류를 지정한 서버는 그 종류로 본다');
  assert.deepEqual([await same({ agent: 'EDGE-1' }, { agent: 'edge-1' }), await same({ agent: 'edge-1' }, { agent: 'edge-2', corp: 'vcE' }), await same({ corp: 'vcE' }, { corp: 'vcE', agent: 'edge-1' })], [true, false, true], '엣지 이름은 대소문자를 가리지 않는다 · 둘 다 적었고 다르면 다른 서버 · 한쪽만 적었으면 법인이 같을 때');
  assert.deepEqual([await same({}, { agent: 'edge-1' }), await same({ corp: 'vcE', agent: 'edge-1' }, {})], [false, false], '엣지를 한쪽만 적었고 법인도 모르면 같은 서버라는 근거가 없다(중앙과 엣지에서 본 같은 사설 주소)');
});

test('E-1: 이미 있는 추가 대상과 같은 서버는 400 — 줄 번호와 그 서버를 말하고 아무것도 바꾸지 않는다 / 다른 법인 · 다른 포트는 그대로 받는다', async () => {
  clean(); putExtra('l1', '10.40.3.1', { corp: 'vcE', name: 'db-3' }); putExtra('l2', '10.40.3.2', { kind: 'bm-windows', port: 0 }); const was = live();
  await assert.rejects(V.addExtra([{ host: '10.40.3.9', kind: 'bm-linux' }, { host: '10.40.3.1', kind: 'bm-linux' }, { host: '10.40.3.2', kind: 'bm-windows', port: 22 }], { _vcenters: VCS }), (e) => REJECT(/^2번째 줄: 이미 있는 추가 대상과 같은 주소입니다\(db-3 10\.40\.3\.1:22\)/)(e) && e.errors.length === 2 && /^3번째 줄: /.test(e.errors[1]));
  assert.deepEqual(live(), was, '앞줄도 넣지 않았다');
  assert.equal((await V.addExtra([{ host: '10.40.3.1', kind: 'bm-linux', corp: 'vcF' }, { host: '10.40.3.1', kind: 'bm-linux', port: 2222, corp: 'vcE' }, { host: '10.40.3.9', kind: 'bm-linux' }], { _vcenters: VCS })).added, 3);
  await V.removeExtra('l1'); await add({ host: '10.40.3.1', corp: 'vcE' }); assert.ok(live().some((x) => x.host === '10.40.3.1' && x.port === 22 && x.corp === 'vcE'), '지운 뒤에는 넣는다(고치는 길)');
});

test('E-1: 무작위로 넣고 지우기 — 살아 있는 줄끼리 같은 서버가 없다 · 번호는 언제나 새것이다(지운 번호를 다른 서버가 이어 쓰지 않는다 · 2차 반증 YD-2)', async () => {
  clean(); let seed = 3; const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; }; const one = (l) => l[rnd(l.length)];
  const clash = (a, b) => a.kind !== b.kind || a.host !== b.host || (a.kind === 'bm-linux' && a.port !== b.port) || (!!a.corp && !!b.corp && a.corp !== b.corp) || (!!a.agent && !!b.agent && a.agent !== b.agent);
  const used = new Set(); let refused = 0; let again = 0;
  for (let i = 0; i < 1500; i += 1) {
    const rows = live();
    if (rows.length && rnd(5) < 2) { const x = one(rows); await V.removeExtra(x.id); assert.equal(live().some((r) => r.id === x.id), false); if (rnd(3)) continue; await add({ host: x.host, kind: x.kind, port: x.port, corp: x.corp, agent: x.agent }); again += 1; const y = live().at(-1); assert.equal(used.has(y.id), false, `판 ${i}`); used.add(y.id); continue; }
    const kind = one(['bm-linux', 'bm-linux', 'bm-windows']); const c = { host: `10.40.4.${1 + rnd(4)}`, kind, port: kind === 'bm-linux' ? one([22, 22, 2222]) : 0, corp: one(['', 'vcA', 'vcE', 'vcF']), agent: one(['', '', '', 'e1', 'e2']) };
    try { await add(c); } catch (e) { assert.ok(REJECT(/이미 있는 추가 대상/)(e), e.message); refused += 1; assert.ok(rows.some((r) => !clash(r, c)), `판 ${i}`); assert.deepEqual(live(), rows); continue; }
    const x = live().at(-1); assert.equal(used.has(x.id), false, `판 ${i}`); used.add(x.id);
    const all = live(); for (let a = 0; a < all.length; a += 1) for (let b = a + 1; b < all.length; b += 1) if (!clash(all[a], all[b])) assert.ok(!!all[a].agent !== !!all[b].agent && !(all[a].corp && all[a].corp === all[b].corp), `판 ${i}: 같은 서버가 두 줄 ${JSON.stringify([all[a], all[b]])}`);
  }
  assert.ok(refused > 50 && again > 50 && used.size > 200, JSON.stringify({ refused, again, used: used.size }));
});

/* ── E-2 다른 서버로 읽힐 수 있는 IP 표기 ────────────────────────────── */

const VAGUE = ['010.0.0.5', '10.0.0.05', '10.1', '1.2.3', '127.1', '1', '1234', '2130706433', '0x7f000001', '0x7f.1', '0177.0.0.1', '10.0.0.256', '999.1.1.1', '10.1.2.3.4', '00.1.2.3'];

test('E-2: 접속하는 프로그램이 다르게 읽는 IP 표기 — 숫자(16진 포함)와 점뿐이면 0 을 채우지 않은 네 칸만 주소다 / 이름 · IPv6 는 해당 없다', () => {
  for (const h of [...VAGUE, '10..0.5', '10.0.0.5.']) assert.equal(T.ambiguousHost(h), true, h);
  for (const h of ['10.0.0.5', '192.168.255.1', 'db01', 'DB01.corp.example', '10-0-0-5', '3par-n1', '0xdb.example', '1.2.3.4x', '10.0.0.5.corp', 'fe80::1', '[fd00::1]', '', null, undefined]) assert.equal(T.ambiguousHost(h), false, String(h));
  assert.equal(T.normHost('010.0.0.5') === T.normHost('10.0.0.5'), false, '같은 서버라고 읽지 않는다'); const long = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.`; assert.equal(T.normHost(`${long}${'d'.repeat(30)}x`) === T.normHost(`${long}${'d'.repeat(30)}y`), false, '긴 이름의 끝을 잘라 견주지 않는다');
});

test('E-2: 이미 저장된 모호한 주소는 대상이 아니다 — 서버 등록부 · 추가 대상 · iDRAC 등록값(사유가 보인다) · 그 줄이 바른 주소의 서버를 밀어내지 않는다', () => {
  for (const h of VAGUE) {
    const by = compose({ bm: [bm('b1', h, { vcenterId: 'vcE' }), bm('w1', h, { os: 'windows' })], extra: [ex('e1', h), ex('e2', '10.0.0.5')] });
    for (const k of ['bm:b1', 'bm:w1', 'x:e1']) assert.deepEqual([by[k].channel, by[k].noChannel, by[k].ip], ['none', 'bad-address', h], `${k} ${h}`); assert.equal(by['x:e2'].channel, 'ssh');
    const id = byKey(T.composeTargets({ kind: 'idrac', vcenters: VCS, execMap: EXEC, idrac: [h, `https://${h}`, `https://${h}:8443/redfish`, `${h}:443`, `https://admin@${h}/`].map((host, i) => ({ id: `d${i}`, name: `d${i}`, host })).concat({ id: 'ok', name: 'ok', host: 'https://10.0.0.5' }) }));
    for (const r of Object.values(id)) assert.deepEqual([r.channel, r.noChannel], r.key === 'idrac:ok' ? ['idrac', ''] : ['none', 'bad-address'], `${r.key} ${r.ip}`);
  }
  const o = byKey(T.composeTargets({ kind: 'idrac', vcenters: VCS, execMap: EXEC, idrac: ['https://idrac-01.corp.example', '10.30.9.1:443', 'https://[fd00::5]', 'https://1.2.3.4x'].map((host, i) => ({ id: `d${i}`, name: `d${i}`, host })) })); assert.deepEqual(Object.values(o).map((r) => r.noChannel), ['', '', '', '']);
});

test('E-2: 새로 넣을 때는 400 — 줄 번호와 바른 꼴을 말한다', () => {
  for (const host of VAGUE) assert.throws(() => V.parseExtra([{ host: '10.40.5.1', kind: 'bm-linux' }, { host, kind: 'bm-linux' }]), REJECT(/^2번째 줄: 주소 형식이 아닙니다 — 숫자로 된 주소는 0 을 채우지 않은 네 칸/), host);
  assert.deepEqual(V.parseExtra([{ host: ' 10.40.5.1 ', kind: 'bm-linux' }, { host: '3par-n1', kind: 'bm-linux' }, { host: '0xdb.example', kind: 'bm-linux' }]).map((x) => x.host), ['10.40.5.1', '3par-n1', '0xdb.example']);
});

/* ── E-17 요청 칸의 형 ───────────────────────────────────────────────── */

test('E-17: 추가 대상 한 줄의 형이 틀리면 바꿔 저장하지 않고 400 — 줄 번호와 칸 이름을 말한다 · 모르는 칸도 거절한다', () => {
  const say = (o, extra) => { try { V.parseExtra([{ host: '10.40.6.9', kind: 'bm-linux' }, extra === undefined ? { host: '10.40.6.1', kind: 'bm-linux', ...o } : extra]); return '받음'; } catch (e) { assert.equal(e.status, 400); assert.match(e.message, /^2번째 줄: /); return e.message.slice(7); } };
  for (const x of [null, 'web', 5, true, [], [{ host: '10.40.6.1' }]]) assert.equal(say(null, x), '서버 정보의 형식이 아닙니다', JSON.stringify(x));
  for (const k of ['host', 'name', 'corp', 'agent', 'note', 'kind']) for (const v of [['10.40.6.2'], { a: 1 }, 10, true, false, 0]) assert.equal(say({ [k]: v }), `‘${k}’ 칸은 글자여야 합니다`, `${k} ${JSON.stringify(v)}`);
  for (const port of [true, false, [22], { a: 1 }, '22abc', 1.5, '1.5', '0x16', '1e2', ' 22', NaN]) assert.equal(say({ port }), '포트는 정수여야 합니다', JSON.stringify(port));
  for (const port of [0, -1, 65536, '0', '-1', '65536', '222222']) assert.equal(say({ port }), '포트가 범위 밖입니다', String(port));
  assert.equal(say({ password: 'zz' }), '모르는 칸이 있습니다 — ‘password’'); assert.equal(say(null, JSON.parse('{"host":"10.40.6.1","kind":"bm-linux","__proto__":{"a":1}}')), '모르는 칸이 있습니다 — ‘__proto__’'); assert.equal(say({ constructor: 'x' }), '모르는 칸이 있습니다 — ‘constructor’');
  assert.equal(say({ '줄 바꿈\n!': 1 }), '모르는 칸이 있습니다', '이름 꼴이 아닌 칸 이름은 되풀이하지 않는다');
  for (const kind of ['bm-aix', 'linux', '', undefined, null]) assert.equal(say({ kind }), '종류는 bm-linux 또는 bm-windows 입니다', String(kind));
  assert.equal(say({ host: `${'a'.repeat(260)}` }), '‘host’ 칸이 너무 깁니다(최대 255자)', '잘라서 다른 이름으로 저장하지 않는다'); assert.equal(say({ agent: 'e'.repeat(65) }), '‘agent’ 칸이 너무 깁니다(최대 64자)'); assert.equal(say({ corp: 'c'.repeat(129) }), '‘corp’ 칸이 너무 깁니다(최대 128자)');
  assert.throws(() => V.parseExtra('x'), REJECT(/넣을 서버가 없습니다/)); assert.throws(() => V.parseExtra({ host: '10.40.6.1' }), REJECT(/넣을 서버가 없습니다/));
});

test('E-17: 바른 줄은 그대로 — 빈칸 · 없음 · null 은 기본값 · 포트는 정수나 정수 글자 · 이름 · 메모는 보이는 글이라 넘치면 자른다', () => {
  const base = { corp: '', kind: 'bm-linux', name: '10.40.7.1', host: '10.40.7.1', port: 22, agent: '', note: '' };
  for (const o of [{}, { port: '' }, { port: null }, { port: 22 }, { port: '22' }, { name: '', corp: null, agent: undefined, note: '' }, { name: '   ' }]) assert.deepEqual(V.parseExtra([{ host: '10.40.7.1', kind: 'bm-linux', ...o }]), [base], JSON.stringify(o));
  assert.deepEqual(V.parseExtra([{ host: '10.40.7.1', kind: 'bm-windows', port: 0, name: ' n ', corp: ' vcE ', agent: ' e1 ', note: ' m ' }]), [{ corp: 'vcE', kind: 'bm-windows', name: 'n', host: '10.40.7.1', port: 0, agent: 'e1', note: 'm' }]);
  const long = `${'h'.repeat(60)}.${'i'.repeat(60)}.example`; const [x] = V.parseExtra([{ host: long, kind: 'bm-linux', note: 'n'.repeat(300) }]); assert.deepEqual([x.host, x.name.length, x.note.length], [long, 120, 200]);
});
