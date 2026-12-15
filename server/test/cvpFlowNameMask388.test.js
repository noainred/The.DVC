import './_isolateConfig.js';
/**
 * cvpFlowNameMask388.test.js — 흐름 설명의 '이름이 곧 주소' 가림(v3.88 · 통신 경로 점검 반증에서 갈라진 과제).
 *   비관리자 판본은 잇지 못한 주소만 '(주소 가림)' 으로 두고 이름은 그대로 실었다 — 그런데 IP 로 등록한 ESXi(이름 = '10.0.1.11') ·
 *   주소로 이름 붙인 VM · 장비는 **이름 칸으로 주소가 그대로** 나갔다(netPath 는 v3.88 에 같은 구멍을 막았다 — 판정은 하나로 공유).
 * 고정하는 것(되돌리면 실패):
 *   ① 판정 하나: auth/addressMask.js isWholeAddress — 글자 전체가 주소일 때만(주소 조각이 든 이름은 그대로) · netPath · cvpFlow 에 사본 판정이 없다
 *   ② /tools/cvp/flow 대화: 끝 이름(호스트 · VM · 스위치)이 주소면 가리고 종류는 남긴다 · 관리자는 원문
 *   ③ /tools/cvp/flow 인터페이스: 장비 이름이 주소면 가린다
 *   ④ /tools/cvp/flow/status: 보낸 장비 이름이 주소면 가린다
 *   ⑤ /tools/cvp/flow/snippet: 응답 이름 · 설정 문구 머리 줄의 장비 이름이 주소면 가린다(관리자는 원문)
 * 기준 시각: 흐름 구간은 라우트가 실제 지금으로 범위를 잡으므로 지금에서 30분 전 5분 경계(cvpRoutes362 와 같다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvpflowname387-'));
process.env.CONFIG_DIR = tmp;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
fs.writeFileSync(path.join(tmp, 'cvp-servers.json'), JSON.stringify({ servers: [{ id: 'cvp-c', name: 'C CVP', host: 'cvp-c.example', agent: '' }] }));

const AM = await import('../src/auth/addressMask.js');
const RT = await import('../src/routes/api/cvpFlow.js');
const FS = await import('../src/cvp/flow/store.js');
const cdb = await import('../src/cvp/db.js');
const HG = await import('../src/cvp/heavyGate.js');
const { store } = await import('../src/store.js');

const routes = new Map();
const reg = (p, ...h) => routes.set(p, h);
RT.registerCvpFlow({ get: reg, put: () => {}, post: () => {} });
const ADMIN = { username: 'adm', role: 'admin' };
const OPER = { username: 'op1', role: 'operator' };
const MASKED = '(주소 가림)';
function fakeRes() {
  const r = new EventEmitter();
  r.statusCode = 200; r.writableEnded = false; r.headers = {};
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; r.writableEnded = true; r.emit('done'); return r; };
  r.set = (k, v) => { r.headers[k] = v; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  return r;
}
async function handler(p, user, query = {}) {
  HG._resetHeavyGate();
  const chain = routes.get(p);
  const res = fakeRes();
  await chain[chain.length - 1]({ user, query, params: {}, method: 'GET' }, res);
  if (!res.writableEnded) await new Promise((ok) => { res.once('done', ok); setTimeout(ok, 8000).unref?.(); });
  return { status: res.statusCode, body: res.body };
}

const TS = Math.floor((Date.now() - 30 * 60_000) / 300_000) * 300_000;
const pt = (name) => ({ name, oper: 'up', admin: 'up', inBps: 1, outBps: 1, inErr: 0, outErr: 0, inDrop: 0, outDrop: 0 });
const IP_HOST = '10.0.1.11';     // IP 로 등록한 ESXi — 이름 = 관리 주소
const IP_VM_NAME = '10.0.0.30';  // 주소로 이름 붙인 VM(그 VM 의 실제 주소는 10.0.0.31 — 이름이 다른 주소여도 가린다)
const IP_VM = '10.0.0.31';
const FRAG_VM = '10.0.0.40';     // 이름 'web-10.0.0.5' — 주소 조각이 든 이름은 그대로
const SW_IP = '10.20.0.1';       // 이름이 곧 주소인 스위치(보낸 장비)
const SW_OK = '10.20.0.2';       // 이름 'leaf-b'

let seeded = null;
async function seed() {
  if (seeded != null) return seeded;
  if (!(await cdb.available())) { seeded = false; return false; }
  store.snapshot = {
    ...(store.snapshot || {}),
    vms: [
      { id: 'vm-ip', name: IP_VM_NAME, vcenterId: 'vc1', ipAddresses: [IP_VM] },
      { id: 'vm-frag', name: 'web-10.0.0.5', vcenterId: 'vc1', ipAddresses: [FRAG_VM] },
    ],
    hosts: [{ id: 'h1', name: IP_HOST, vcenterId: 'vc1', mgmtIp: IP_HOST }],
  };
  await FS.writeBucket({ agent: '', res: 300, ts: TS, node: { bytes: 9000, pkts: 9, samples: 9, tops: {
    conv: [[`${IP_HOST}>${SW_IP}|6|443`, 5000, 5], [`${IP_VM}>${FRAG_VM}|6|80`, 4000, 4]],
    iface: [[`${SW_IP}|5`, 5000, 5], [`${SW_OK}|7`, 4000, 4]],
  } }, at: Date.now() });
  await FS.replaceExporters('', [
    { exporter: SW_IP, proto: 'sflow', cvpId: 'cvp-c', key: 'SNIP', hostname: SW_IP, firstAt: TS, lastAt: Date.now(), datagrams: 1, records: 1 },
    { exporter: SW_OK, proto: 'sflow', cvpId: 'cvp-c', key: 'SNOK', hostname: 'leaf-b', firstAt: TS, lastAt: Date.now(), datagrams: 1, records: 1 },
  ]);
  await cdb.saveDevices({ agent: '', cvpId: 'cvp-c', samples: true, devices: [
    { key: 'SNIP', ts: Date.now(), hostname: SW_IP, ports: [pt('Ethernet5')] },
    { key: 'SNOK', ts: Date.now(), hostname: 'leaf-b', ports: [pt('Ethernet7')] },
  ] });
  seeded = true;
  return true;
}

test('① 판정 하나 — 글자 전체가 주소일 때만 · 이름 칸 판본 · 사본 판정 없음', () => {
  const W = AM.isWholeAddress;
  for (const v of ['10.0.0.1', ' 10.0.0.1 ', 'fe80::1', '2001:db8::5']) assert.equal(W(v), true, v);
  for (const v of ['web-10.0.0.5', 'esx01.corp', '', null, undefined, 42, '10.0.0.1/24', `${'1'.repeat(70)}`]) assert.equal(W(v), false, String(v));
  assert.equal(W('10.0.0.1'.padEnd(65, ' ')), false, '64자 상한 — 긴 글자는 isIP 에 넘기지 않는다');
  assert.equal(RT.nameView(IP_HOST, false), MASKED);
  assert.equal(RT.nameView(IP_HOST, true), IP_HOST, '관리자는 원문');
  assert.equal(RT.nameView('web-10.0.0.5', false), 'web-10.0.0.5', '주소 조각이 든 이름은 그대로');
  // 사본 판정 금지 — 두 라우트 모두 공용 판정을 가져다 쓴다(isIP 를 직접 부르지 않는다)
  for (const f of ['netPath.js', 'cvpFlow.js']) {
    const src = stripComments(fs.readFileSync(new URL(`../src/routes/api/${f}`, import.meta.url), 'utf8'));
    assert.ok(/\bisWholeAddress\b/.test(src), `${f} 는 isWholeAddress 를 쓴다`);
    assert.ok(!/\bisIP\s*\(/.test(src), `${f} 에 주소 판정 사본(isIP 직접 호출)이 없다`);
  }
});

test('② 흐름 대화 — 끝 이름이 주소면 가리고 종류는 남긴다 · 관리자는 원문', async () => {
  if (!(await seed())) return;
  const v = await handler('/tools/cvp/flow', OPER, { range: '1h', dim: 'conv' });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  const rows = v.body.rows;
  assert.equal(rows.length, 2);
  const hostRow = rows.find((r) => r.src.kind === 'host');
  assert.ok(hostRow, '호스트 끝이 이름으로 이어진다');
  assert.deepEqual(hostRow.src, { ip: null, name: MASKED, kind: 'host' }, 'IP 로 등록한 ESXi — 이름 칸으로 주소가 나가지 않는다');
  assert.deepEqual(hostRow.dst, { ip: null, name: MASKED, kind: 'switch' }, '이름이 곧 주소인 스위치(보낸 장비)도');
  const vmRow = rows.find((r) => r.src.kind === 'vm');
  assert.deepEqual(vmRow.src, { ip: null, name: MASKED, kind: 'vm' }, '주소로 이름 붙인 VM(이름이 다른 주소여도)');
  assert.equal(vmRow.dst.name, 'web-10.0.0.5', '주소 조각이 든 이름은 그대로(원천 화면들과 같다)');
  const txt = JSON.stringify(rows);
  for (const ip of [IP_HOST, SW_IP, IP_VM_NAME, IP_VM]) assert.ok(!txt.includes(ip), `비관리자 판본에 ${ip} 없음`);

  const a = await handler('/tools/cvp/flow', ADMIN, { range: '1h', dim: 'conv' });
  const ah = a.body.rows.find((r) => r.src.kind === 'host');
  assert.equal(ah.src.name, IP_HOST);
  assert.equal(ah.src.ip, IP_HOST);
  assert.equal(ah.dst.name, SW_IP);
  assert.equal(a.body.rows.find((r) => r.src.kind === 'vm').src.name, IP_VM_NAME);
});

test('③ 흐름 인터페이스 — 장비 이름이 주소면 가린다', async () => {
  if (!(await seed())) return;
  const v = await handler('/tools/cvp/flow', OPER, { range: '1h', dim: 'iface' });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  const devs = v.body.rows.map((r) => [r.device, r.exporter]).sort();
  assert.deepEqual(devs, [[MASKED, null], ['leaf-b', null]].sort());
  assert.ok(!JSON.stringify(v.body.rows).includes(SW_IP));
  const a = await handler('/tools/cvp/flow', ADMIN, { range: '1h', dim: 'iface' });
  assert.ok(a.body.rows.some((r) => r.device === SW_IP && r.exporter === SW_IP), '관리자는 원문');
});

test('④ 수신 점검 — 보낸 장비 이름이 주소면 가린다', async () => {
  if (!(await seed())) return;
  const v = await handler('/tools/cvp/flow/status', OPER);
  assert.equal(v.status, 200, JSON.stringify(v.body));
  const ex = v.body.exporters;
  assert.deepEqual(ex.map((e) => [e.hostname, e.exporter]).sort(), [[MASKED, null], ['leaf-b', null]].sort());
  assert.ok(!JSON.stringify(ex).includes(SW_IP));
  const a = await handler('/tools/cvp/flow/status', ADMIN);
  assert.ok(a.body.exporters.some((e) => e.hostname === SW_IP && e.exporter === SW_IP));
});

test('⑤ 설정 문구 — 응답 이름 · 문구 머리 줄의 장비 이름이 주소면 가린다', async () => {
  if (!(await seed())) return;
  const v = await handler('/tools/cvp/flow/snippet', OPER, { cvpId: 'cvp-c', key: 'SNIP', kind: 'sflow' });
  assert.equal(v.status, 200, JSON.stringify(v.body));
  assert.equal(v.body.hostname, MASKED);
  assert.ok(v.body.text.includes(`— ${MASKED}`), v.body.text);
  assert.ok(!v.body.text.includes(SW_IP), '문구에 주소가 없다');
  const vi = await handler('/tools/cvp/flow/snippet', OPER, { cvpId: 'cvp-c', key: 'SNIP', kind: 'ipfix' });
  assert.ok(!vi.body.text.includes(SW_IP) && vi.body.text.includes(`— ${MASKED}`), 'IPFIX 문구도');
  const ok = await handler('/tools/cvp/flow/snippet', OPER, { cvpId: 'cvp-c', key: 'SNOK', kind: 'sflow' });
  assert.equal(ok.body.hostname, 'leaf-b', '주소가 아닌 이름은 그대로');
  assert.ok(ok.body.text.includes('— leaf-b'));
  const a = await handler('/tools/cvp/flow/snippet', ADMIN, { cvpId: 'cvp-c', key: 'SNIP', kind: 'sflow' });
  assert.equal(a.body.hostname, SW_IP);
  assert.ok(a.body.text.includes(`— ${SW_IP}`), '관리자는 원문');
});

test('⑥ 점검 B4-4 — CVP 공통 가림: 장비 이름 칸(hostname · deviceName · devName)이 주소 그대로면 가린다 · 검색 대조에서도 뺀다', async () => {
  const KM = await import('../src/cvp/keyMask.js');
  const body = { devices: [{ key: 'SNIP', hostname: SW_IP, mgmtIp: '' }, { key: 'SNOK', hostname: 'leaf-b' }], faults: [{ deviceName: SW_IP, devName: ` ${SW_IP} ` }], servers: [{ name: '10.99.0.51' }] };
  const m = await KM.maskDeviceKeysAsync(body);
  assert.equal(m.devices[0].hostname, MASKED, '흐름 화면의 설정 문구 장비 고르기가 쓰는 장비 목록 — 같은 스위치가 원문으로 이어지지 않게');
  assert.equal(m.devices[1].hostname, 'leaf-b');
  assert.equal(m.faults[0].deviceName, MASKED); assert.equal(m.faults[0].devName, MASKED);
  assert.equal(m.servers[0].name, '10.99.0.51', "넓은 칸 'name' 은 손대지 않는다(서버 등록 이름 — 장비 이름 칸만)");
  assert.equal(KM.maskDeviceKeys({ hostname: 'web-10.0.0.5' }).hostname, 'web-10.0.0.5', '주소 조각이 든 이름은 그대로');
  // 점검 B5-1: 토폴로지 링크 끝 이름 · 베어메탈 포트 대조 장비 이름 · 전력 합계 스위치 이름
  const t = KM.maskDeviceKeys({ links: [{ aName: SW_IP, bName: 'leaf-b' }], port: { device: SW_IP } });
  assert.deepEqual([t.links[0].aName, t.links[0].bName, t.port.device], [MASKED, 'leaf-b', MASKED]);
  const oc = stripComments(fs.readFileSync(new URL('../src/routes/api/overviewCards.js', import.meta.url), 'utf8'));
  assert.match(oc, /name: km\.maskKeyString\(x\.name, 'hostname'\)/, '전력 합계 스위치 이름(name 칸)');
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/cvp.js', import.meta.url), 'utf8'));
  assert.match(src, /const searchNameOf = \(d, admin\) => \(admin \|\| \(!hasMac\(d\.hostname\) && !isWholeAddress\(d\.hostname\)\) \? d\.hostname : ''\);/, '가린 이름으로 찾게 두면 건수로 주소를 맞춰 본다');
});
