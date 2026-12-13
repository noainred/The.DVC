import './_isolateConfig.js';
/**
 * netPath387b.test.js — 통신 경로 점검(net-path · v3.87) 반증 2회차 · 점검 A/B 2회차 재현을 상설 시험으로(라우트를 실제로 돈다).
 * 고정하는 것(되돌리면 실패):
 *   R1   흐름 노드가 법인 미지정 CVP 도 맡으면 corpSharedUnassigned · R1b 같은 주소가 법인 미지정 vCenter 에도 있으면 ipCollision ''
 *   R2-1 한 방향(보냄 드롭)만 못 읽은 포트는 0 이 아니다(novalue + missing) — 경로 판정이 '모두 0' 이 되지 않는다
 *   R2-2a 상대가 다른 법인에만 있으면 B 끝을 자르지 않고 남긴다(otherCorp.kept) · R2-2b 법인 미지정 CVP 스위치의 A 끝을 찾는다 · A 끝은 다른 법인 후보를 뺀다
 *   R2-3 게스트 NIC 일부만 비교 → comparedIfaces · 점검 B N3 마지막 스캔 뒤 공백 → scanTailGap
 *   R3   비관리자 응답에 이름이 곧 주소인 호스트 · 상대가 없다 · R3b 자리표 표식은 부를 때마다 새것 · R3c 다른 대상의 주소와 같은 베어메탈 이름은 가린다
 *   R5a  오래된 MAC 표 → macStale · R5b 법인 미지정 vCenter 서버는 붙이되 corpUnknown · R5c MAC 이 많은 포트는 transit
 *   점검 A N2 · B N1 채널이 상한 넘음이면 멤버 줄도 over · 점검 A N3 링크가 내려간 묶음 멤버는 down(판정에서 따로)
 * 기준 시각: 포트 표본 · 흐름 행은 라우트가 Date.now() 로 잡는 '최근 1시간' 창 안에 둔다(정시로 떨어뜨리면 창 밖으로 나간다 — 그래서 실제 시각 기준 ·
 *   흐름 행은 5분 칸 경계로 떨어뜨린다).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'netpath387b-'));
process.env.CONFIG_DIR = tmp;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

fs.writeFileSync(path.join(tmp, 'datacenters.json'), JSON.stringify({
  datacenters: [{ id: 'kr', name: 'KR 법인' }, { id: 'pl', name: 'PL 법인' }],
  assign: { vcK: 'kr', vcP: 'pl' },   // vcU = 법인 미지정 vCenter
  deleted: [], order: [],
}));
fs.writeFileSync(path.join(tmp, 'cvp-servers.json'), JSON.stringify({ servers: [
  { id: 'cvp-kr', name: 'KR CVP', host: 'cvp-kr.example', agent: 'edge-kr', datacenterId: 'kr' },
  { id: 'cvp-ku', name: 'KR 접속 CVP', host: 'cvp-ku.example', agent: 'edge-kr' },              // 같은 엣지 · 법인 미지정 CVP
  { id: 'cvp-pl', name: 'PL CVP', host: 'cvp-pl.example', agent: 'edge-pl', datacenterId: 'pl' },
] }));

const FS = await import('../src/cvp/flow/store.js');
const cdb = await import('../src/cvp/db.js');
const NI = await import('../src/security/netIssueStore.js');
const RT = await import('../src/routes/api/netPath.js');
const HG = await import('../src/cvp/heavyGate.js');
const { store } = await import('../src/store.js');
const { maskedIdToken } = await import('../src/auth/addressMask.js');

const routes = new Map();
RT.registerNetPath({ get: (p, ...h) => routes.set(p, h) });
const ADMIN = { username: 'adm', role: 'admin' };
const OP = { username: 'op1', role: 'operator' };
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

const MIN = 60_000; const D = 86_400_000;
const mac = (n) => `00:50:56:aa:${Math.floor(n / 256).toString(16).padStart(2, '0')}:${(n % 256).toString(16).padStart(2, '0')}`;
const raw = (m) => m.replace(/:/g, '');
const pt = (name, extra = {}) => ({ name, oper: 'up', admin: 'up', inBps: 1, outBps: 1, inErr: 0, outErr: 0, inDrop: 0, outDrop: 0, ...extra });
const A21 = '005056aa0021'; const B22 = '005056bb0022';

const farm = Array.from({ length: 70 }, (_, i) => ({ id: `vm-m${i}`, name: `farm${String(i).padStart(2, '0')}`, vcenterId: 'vcK', host: 'esxk2', ipAddresses: [`10.50.0.${i + 1}`], dev: { nics: [{ mac: mac(0x100 + i) }] } }));
const vm = (id, name, vcenterId, ip, m, host = 'esxk2') => ({ id, name, vcenterId, host, ipAddresses: [ip], ...(m ? { dev: { nics: [{ mac: m }] } } : {}) });
function seedSnap() {
  store.snapshot = {
    ...(store.snapshot || {}),
    vcenters: [{ id: 'vcK', name: 'VC-KR' }, { id: 'vcP', name: 'VC-PL' }, { id: 'vcU', name: 'VC-신규' }],
    vms: [
      vm('vm-a', 'krapp', 'vcK', '10.0.0.1', mac(1), '10.0.1.11'),       // 이 VM 이 올라간 ESXi 의 이름이 곧 주소
      vm('vm-b', 'krweb2', 'vcK', '10.0.0.2', mac(2)),                   // 법인 미지정 CVP 스위치에 붙은 서버
      vm('vm-s', 'krstale', 'vcK', '10.0.0.3', mac(3)),                  // 오래된 MAC 표
      vm('vm-solo', 'krsolo', 'vcK', '10.0.0.4', null),                  // 같은 주소가 법인 미지정 vCenter 에도(R1b)
      vm('vm-utw', 'u-twin', 'vcU', '10.0.0.4', null, 'esxu1'),
      vm('vm-tw', 'krtw', 'vcK', '10.0.0.5', mac(5)),                    // 같은 주소가 다른 법인에도 — A 끝에서 뺀다
      vm('vm-ptw', 'pltw', 'vcP', '10.0.0.5', mac(0x56), 'esxp1'),
      vm('vm-mv', 'krmoved', 'vcK', '10.0.0.6', mac(6)),                 // KR 서버인데 PL 스위치에서만 보인다 — B 끝으로 남긴다
      vm('vm-k9', 'krdb', 'vcK', '10.0.0.9', mac(9)),
      vm('vm-p', 'pldb', 'vcP', '10.9.0.5', mac(0x55), 'esxp1'),
      vm('vm-u', 'newsrv', 'vcU', '10.0.0.77', mac(0x77), 'esxu1'),
      vm('vm-21', 'appA', 'vcK', '10.0.0.21', '00:50:56:aa:00:21', 'esx21'),
      vm('vm-22', 'dbB', 'vcK', '10.0.0.22', '00:50:56:bb:00:22', 'esx22'),
      ...farm,
    ],
    hosts: [
      { id: 'h-k1', name: '10.0.1.11', vcenterId: 'vcK', mgmtIp: '10.0.1.11', nics: [{ mac: 'ec:f4:bb:00:00:11' }] },
      { id: 'h-k2', name: 'esxk2', vcenterId: 'vcK', mgmtIp: '10.0.1.12', nics: [{ mac: 'ec:f4:bb:00:00:12' }] },
    ],
  };
}

let seeded = false;
async function seed() {
  if (seeded) return true;
  if (!(await cdb.available())) return false;
  seedSnap();
  const now = Date.now();
  for (let i = 0; i < 12; i++) {
    const ts = now - 58 * MIN + i * 5 * MIN;
    await cdb.saveDevices({ agent: 'edge-kr', cvpId: 'cvp-kr', samples: true, devices: [
      { key: 'SNK1', ts, hostname: 'kr-leaf1', ports: [pt('Ethernet1', { outDrop: null }), pt('Ethernet5'), pt('Ethernet9'), pt('Ethernet20', { inDrop: 4 }), pt('Ethernet30', { inDrop: 6 })] },
      { key: 'SNK2', ts, hostname: 'kr-leaf2', ports: [pt('Ethernet2', { inDrop: 3 })] },
      { key: 'SNK3', ts, hostname: 'kr-leaf3', ports: [pt('Ethernet40', { lag: 'Port-Channel40', inDrop: 2 }), pt('Port-Channel40')] },
      // 묶음: leafA Port-Channel1 = Ethernet49(정상) + Ethernet50(드롭) + Ethernet51(링크 내려감 — 표본은 링크가 올라온 포트만 저장된다)
      { key: 'SNA', ts, hostname: 'leafA', ports: [pt('Ethernet3'), pt('Ethernet49', { lag: 'Port-Channel1' }), pt('Ethernet50', { lag: 'Port-Channel1', inDrop: 5 }),
        pt('Ethernet51', { lag: 'Port-Channel1', oper: 'down' }), pt('Port-Channel1')] },
      { key: 'SNS', ts, hostname: 'spine', ports: [pt('Ethernet1', { lag: 'Port-Channel1' }), pt('Ethernet2', { lag: 'Port-Channel1' }), pt('Port-Channel1'), pt('Ethernet3')] },
      { key: 'SNB', ts, hostname: 'leafB', ports: [pt('Ethernet3'), pt('Ethernet49')] },
    ] });
    await cdb.saveDevices({ agent: 'edge-kr', cvpId: 'cvp-ku', samples: true, devices: [{ key: 'SNU1', ts, hostname: 'kr-acc1', ports: [pt('Ethernet7')] }] });
    await cdb.saveDevices({ agent: 'edge-pl', cvpId: 'cvp-pl', samples: true, devices: [{ key: 'SNP1', ts, hostname: 'pl-leaf1', ports: [pt('Ethernet5'), pt('Ethernet6'), pt('Ethernet7')] }] });
  }
  await cdb.saveL2('edge-kr', 'cvp-kr', [
    { key: 'SNK1', ts: now, lldp: [{ port: 'Ethernet30', idx: '1', sysName: 'core-c9500.corp', portId: 'Te1/0/1' }],
      fdb: [[raw(mac(1)), 10, 'Ethernet1'], [raw(mac(5)), 10, 'Ethernet5'], [raw(mac(9)), 10, 'Ethernet9'], [raw(mac(0x77)), 10, 'Ethernet20'],
        ...farm.map((_, i) => [raw(mac(0x100 + i)), 10, 'Ethernet30'])] },
    { key: 'SNK2', ts: now - 20 * D, fdbAt: now - 20 * D, lldp: [], fdb: [[raw(mac(3)), 10, 'Ethernet2']] },
    { key: 'SNK3', ts: now, lldp: [], fdb: [], fdbMeta: { portsOverCap: [{ port: 'Port-Channel40', macs: 500 }] } },
    { key: 'SNA', ts: now, fdb: [[A21, 10, 'Ethernet3'], [B22, 10, 'Port-Channel1']], lldp: [
      { port: 'Ethernet49', idx: '1', sysName: 'spine', portId: 'Ethernet1' }, { port: 'Ethernet50', idx: '2', sysName: 'spine', portId: 'Ethernet2' }] },
    { key: 'SNS', ts: now, fdb: [[A21, 10, 'Port-Channel1'], [B22, 10, 'Ethernet3']], lldp: [
      { port: 'Ethernet1', idx: '1', sysName: 'leafA', portId: 'Ethernet49' }, { port: 'Ethernet2', idx: '2', sysName: 'leafA', portId: 'Ethernet50' },
      { port: 'Ethernet3', idx: '3', sysName: 'leafB', portId: 'Ethernet49' }] },
    { key: 'SNB', ts: now, fdb: [[B22, 10, 'Ethernet3'], [A21, 10, 'Ethernet49']], lldp: [{ port: 'Ethernet49', idx: '1', sysName: 'spine', portId: 'Ethernet3' }] },
  ]);
  await cdb.saveL2('edge-kr', 'cvp-ku', [{ key: 'SNU1', ts: now, lldp: [], fdb: [[raw(mac(2)), 10, 'Ethernet7']] }]);
  await cdb.saveL2('edge-pl', 'cvp-pl', [{ key: 'SNP1', ts: now, lldp: [], fdb: [[raw(mac(0x55)), 10, 'Ethernet5'], [raw(mac(0x56)), 10, 'Ethernet6'], [raw(mac(6)), 10, 'Ethernet7']] }]);

  await FS.earliest(300);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(FS.flowDbFile());
  const t5 = Math.floor((now - 30 * MIN) / 300_000) * 300_000;
  const ins = db.prepare('INSERT OR REPLACE INTO flow_top (agent,res,ts,exporter,dim,k,bytes,pkts) VALUES (?,?,?,?,?,?,?,?)');
  const bk = db.prepare("INSERT OR IGNORE INTO flow_bucket (agent,res,ts,exporter) VALUES (?,?,?,'')");
  for (const [k, b] of [['10.0.0.1>10.9.0.5|6|1433', 9000], ['10.0.0.1>10.0.0.9|6|5432', 7000], ['10.0.0.1>10.0.1.11|6|443', 100], ['10.0.0.1>10.0.0.6|6|80', 800],
    ['10.0.0.2>10.0.0.9|6|5432', 5000], ['10.0.0.4>10.0.0.9|6|22', 300], ['10.0.0.5>10.0.0.9|6|22', 400], ['10.0.0.21>10.0.0.22|6|5432', 6000]]) {
    ins.run('edge-kr', 300, t5, '', 'conv', k, b, Math.ceil(b / 1000));
  }
  try { bk.run('edge-kr', 300, t5); } catch { /* 칸 표가 없는 판 */ }
  db.close();
  seeded = true;
  return true;
}
const peerOf = (ip) => maskedIdToken(`edge-kr\u0001${ip}`);
const portsOf = (body) => {
  const out = [];
  const hops = [...(body.path?.paths || []).flatMap((p) => p.hops), ...(body.path?.bSide || []), ...(body.endHops || [])];
  for (const h of hops) {
    for (const [side, port, st, mem] of [['in', h.inPort, h.inSt, h.inMembers], ['out', h.outPort, h.outSt, h.outMembers]]) {
      if (port) out.push({ host: h.hostname, side, port, st });
      for (const m of mem || []) out.push({ host: h.hostname, side, port: m.port, st: m.st, member: true });
    }
  }
  return out;
};

test('⑥ 흐름 — 법인 미지정 CVP 도 맡는 노드(R1) · 같은 주소가 법인 미지정 vCenter 에도 있으면 ipCollision \'\'(R1b)', async () => {
  if (!(await seed())) return;
  const r = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-solo', range: '1h' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const f = r.body.flow;
  assert.equal(f.corpSharedUnassigned, true, 'edge-kr 는 법인 미지정 CVP(cvp-ku)도 맡는다 — 그 쪽 대화는 어느 법인 것인지 모른다');
  assert.equal(f.corpShared, undefined, '다른 법인을 맡지는 않는다');
  assert.deepEqual(f.ipCollision, [''], '같은 10.0.0.4 를 법인 미지정 vCenter(vcU) VM 도 쓴다');
  // 같은 법인 vCenter 에만 있는 주소면 충돌 없음
  const k = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-k9', range: '1h' });
  assert.equal(k.body.flow.ipCollision, undefined);
  // 다른 법인 vCenter 에 같은 주소가 있어도 그 법인을 **이 노드가 맡지 않으면** 충돌이 아니다(edge-kr 기록에는 PL 스위치가 없다 — 맡은 법인끼리만 본다)
  const t = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-tw', range: '1h' });
  assert.equal(t.body.flow.ipCollision, undefined);
});

test('⑥ 경로 — 보냄 드롭을 한 번도 못 읽은 포트는 0 이 아니다 · 경로 판정은 일부만(R2-1) · 비관리자 응답에 이름이 곧 주소인 호스트가 없다(R3)', async () => {
  if (!(await seed())) return;
  const r = await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-a', peer: peerOf('10.0.0.9'), range: '1h' });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 800));
  const ps = portsOf(r.body);
  const e1 = ps.find((x) => x.host === 'kr-leaf1' && x.port === 'Ethernet1');
  assert.ok(e1, JSON.stringify(ps.map((x) => `${x.host} ${x.port}`)));
  assert.equal(e1.st.state, 'novalue', '읽은 칸이 모두 0 이어도 보냄 드롭을 못 읽었으면 0 이 아니다');
  assert.deepEqual(e1.st.missing, ['outDrop']);
  assert.equal(e1.st.outDrop, null);
  const e9 = ps.find((x) => x.host === 'kr-leaf1' && x.port === 'Ethernet9');
  assert.equal(e9.st.state, 'ok');
  assert.equal(e9.st.sparse, undefined, '5분 간격 표본 12개가 1시간을 덮는다(엣지 포트 — 표본 간격 중앙값)');
  const v = [...(r.body.verdicts || []), r.body.endVerdict].filter(Boolean);
  assert.ok(v.length);
  assert.ok(v.every((x) => x.state !== 'ok'), `'경로 위 포트 모두 0' 이 아니다 — ${JSON.stringify(v)}`);
  assert.ok(v.some((x) => x.state === 'partial' && x.novalue >= 1));
  // 비관리자 — 상대 · 앞 구간 · 경로 어디에도 이름이 곧 주소인 ESXi(10.0.1.11)가 없다
  for (const [p, q] of [['/tools/net-path/path', { ref: 'vm:vm-a', peer: peerOf('10.0.0.9'), range: '1h' }], ['/tools/net-path/server', { ref: 'vm:vm-a', range: '1h' }]]) {
    const o = await handler(p, OP, q);
    assert.equal(o.status, 200, JSON.stringify(o.body).slice(0, 400));
    assert.ok(!JSON.stringify(o.body).includes('10.0.1.11'), `${p} 비관리자 응답에 주소가 남았다`);
  }
  const a = await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-a', range: '1h' });
  assert.ok(JSON.stringify(a.body).includes('10.0.1.11'), '관리자는 원문');
});

test('⑥ 경로 끝 — 법인 미지정 CVP 스위치의 A 끝을 찾는다(R2-2b) · 다른 법인 상대는 자르지 않는다(R2-2a) · 다른 법인에만 보이면 남기고 밝힌다 · A 끝은 다른 법인 후보를 뺀다', async () => {
  if (!(await seed())) return;
  // R2-2b — krweb2 는 법인 미지정 CVP(kr-acc1)에만 보인다: 모름은 다름이 아니다
  const b2 = await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-b', peer: peerOf('10.0.0.9'), range: '1h' });
  assert.equal(b2.status, 200, JSON.stringify(b2.body).slice(0, 600));
  assert.equal(b2.body.path.a.edge?.hostname, 'kr-acc1');
  assert.equal(b2.body.path.a.edge?.port, 'Ethernet7');
  assert.equal(b2.body.path.a.otherCorp, undefined);
  // R2-2a — 상대 pldb 는 PL 법인 서버(이름으로 이었다) · PL 스위치에서 찾는다
  const pa = await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-a', peer: peerOf('10.9.0.5'), range: '1h' });
  assert.equal(pa.status, 200);
  assert.equal(pa.body.path.b.edge?.hostname, 'pl-leaf1');
  assert.equal(pa.body.path.b.otherCorp, undefined, '상대 법인과 같은 스위치 — 다른 법인 후보가 아니다');
  // KR 서버 krmoved 가 PL 스위치에서만 보인다 — B 끝은 남기고(kept) 밝힌다
  const mv = await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-a', peer: peerOf('10.0.0.6'), range: '1h' });
  assert.equal(mv.status, 200, JSON.stringify(mv.body).slice(0, 600));
  assert.equal(mv.body.path.b.edge?.hostname, 'pl-leaf1', '다른 법인 후보뿐이면 남긴다(법인 사이 통신일 수 있다)');
  assert.equal(mv.body.path.b.otherCorp?.kept, true);
  assert.deepEqual(mv.body.path.b.otherCorp?.corps, ['PL 법인']);
  assert.ok(mv.body.path.b.otherCorp.places >= 1);
  // A 끝은 엄격 — 같은 10.0.0.5 를 쓰는 PL 서버(pltw)와 그 위치는 뺀다
  const tw = await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-tw', peer: peerOf('10.0.0.9'), range: '1h' });
  assert.equal(tw.status, 200, JSON.stringify(tw.body).slice(0, 600));
  assert.equal(tw.body.path.a.edge?.hostname, 'kr-leaf1');
  assert.equal(tw.body.path.a.edge?.port, 'Ethernet5');
  const oc = tw.body.path.a.otherCorp;
  assert.ok(oc && oc.kept === false, JSON.stringify(tw.body.path.a));
  assert.deepEqual(oc.corps, ['PL 법인']);
  assert.ok(oc.servers >= 1 || oc.places >= 1);
});

test('⑥ 경로 — 묶음 형제 멤버의 드롭을 잡고 링크가 내려간 멤버는 down 으로 따로 센다(점검 A N3)', async () => {
  if (!(await seed())) return;
  const r = await handler('/tools/net-path/path', ADMIN, { ref: 'vm:vm-21', peer: peerOf('10.0.0.22'), range: '1h' });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 800));
  const ps = portsOf(r.body);
  const e50 = ps.find((x) => x.host === 'leafA' && x.port === 'Ethernet50');
  const e51 = ps.find((x) => x.host === 'leafA' && x.port === 'Ethernet51');
  assert.ok(e50 && e51, JSON.stringify(ps.map((x) => `${x.host} ${x.port}=${x.st?.state}`)));
  assert.equal(e50.st.state, 'issue');
  assert.equal(e51.st.state, 'down', '표본이 없고 링크가 내려간 멤버 — 못 읽음이 아니다');
  assert.equal(e51.st.oper, 'down');
  const v = r.body.verdicts[0];
  assert.equal(v.state, 'issue');
  assert.ok(v.down >= 1, JSON.stringify(v));
  assert.equal(v.unread, 0, '내려간 멤버를 못 읽은 포트로 세지 않는다');
});

test('⑥ 게스트 NIC — 일부만 비교했으면 comparedIfaces(R2-3) · 마지막 스캔 뒤 공백이면 scanTailGap(점검 B N3)', async () => {
  if (!(await seed())) return;
  NI.recordNetScan({ vcenterId: 'vcK', vm: 'krapp', os: 'linux' }, [{ iface: 'eth0', rxDrop: 10 }]);
  NI.recordNetScan({ vcenterId: 'vcK', vm: 'krapp', os: 'linux' }, [{ iface: 'eth0', rxDrop: 10 }, { iface: 'eth1', rxDrop: 50000 }]);
  const g = (await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-a', range: '1h' })).body.front.guest;
  assert.equal(g.compared, false, '새 NIC(eth1)은 첫 스캔뿐 — 전부 비교한 것이 아니다');
  assert.equal(g.comparedIfaces, 1);
  assert.equal(g.scanIfaces, 2);
  assert.deepEqual(g.ifaces, []);
  // 40분 전에 마지막 스캔(그 전 스캔은 45분 전) — 그 뒤 기간 끝까지는 모른다
  const real = Date.now; const base = real();
  try {
    Date.now = () => base - 45 * MIN; NI.recordNetScan({ vcenterId: 'vcK', vm: 'krdb', os: 'linux' }, [{ iface: 'eth0', rxDrop: 1 }]);
    Date.now = () => base - 40 * MIN; NI.recordNetScan({ vcenterId: 'vcK', vm: 'krdb', os: 'linux' }, [{ iface: 'eth0', rxDrop: 1 }]);
  } finally { Date.now = real; }
  const k = (await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-k9', range: '1h' })).body.front.guest;
  assert.equal(k.compared, true);
  assert.equal(k.scanTailGap, true, '스캔 간격 5분 · 마지막 스캔 뒤 40분 — 문턱(gapLimit) 밖');
  // 7일 창이면 문턱이 창의 10%(16.8시간)라 공백이 아니다
  const w = (await handler('/tools/net-path/server', ADMIN, { ref: 'vm:vm-k9', range: '7d' })).body.front.guest;
  assert.equal(w.scanTailGap, undefined);
});

test('⑥ 법인 현황 — 오래된 MAC 표(R5a) · 법인 미지정 vCenter 서버(R5b) · 지나는 곳(R5c) · 채널이 상한 넘음이면 멤버 줄도(점검 A N2 · B N1)', async () => {
  if (!(await seed())) return;
  const r = await handler('/tools/net-path/fleet', ADMIN, { days: '1' });
  assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 600));
  const rows = r.body.corps.flatMap((c) => c.rows);
  const row = (h, p) => rows.find((x) => x.hostname === h && x.port === p);
  const names = JSON.stringify(rows.map((x) => `${x.hostname} ${x.port} ${x.kind} ${x.macState}`));
  const st = row('kr-leaf2', 'Ethernet2');
  assert.ok(st, names);
  assert.equal(st.macState, 'ok');
  assert.equal(st.macStale, true, '20일 전에 읽은 MAC 표');
  assert.ok(Math.abs(st.macAt - (Date.now() - 20 * D)) < 10 * MIN);
  assert.deepEqual(st.servers.map((x) => x.name), ['krstale']);
  const un = row('kr-leaf1', 'Ethernet20');
  assert.deepEqual(un.servers.map((x) => [x.name, x.corpUnknown]), [['newsrv', true]], '법인 미지정 vCenter 서버 — 다른 법인이라 단정하지 않고 붙이되 표시');
  assert.equal(un.corpUnknownServers, 1);
  assert.equal(un.otherMacs, undefined);
  assert.equal(un.macStale, undefined);
  const tr = row('kr-leaf1', 'Ethernet30');
  assert.equal(tr.kind, 'transit', 'LLDP 이웃이 등록부 밖이어도 MAC 70개 — 지나는 곳');
  assert.equal(tr.macs, 70);
  assert.equal(tr.servers, undefined, '서버를 늘어놓지 않는다');
  const mem = row('kr-leaf3', 'Ethernet40');
  assert.ok(mem, names);
  assert.equal(mem.lag, 'Port-Channel40');
  assert.equal(mem.macState, 'over', '멤버 자신의 표는 비었어도 채널이 상한 넘음 — 배운 MAC 없음이 아니다');
  assert.equal(mem.overMacs, 500);
  assert.equal(mem.servers, undefined);
});

test('⑥ 가림 — 주소 글자 전체는 가린다 · 자리표 표식은 부를 때마다 새것(R3 · R3b)', async () => {
  const tok = maskedIdToken('x');
  const b = await RT.maskNetPathBody({ a: '10.1.2.3', b: ' fe80::1 ', c: 'web-10.1.2.3', ref: tok, d: tok, e: '\u00020', f: '\u0002ghijklmnopqr:0', g: ['10.0.0.1', { h: '00:1c:73:aa:bb:cc' }] });
  assert.equal(b.a, '(주소 가림)');
  assert.equal(b.b, '(주소 가림)');
  assert.equal(b.c, 'web-10.1.2.3', '이름 안에 든 주소 조각은 원천 화면들과 같이 그대로');
  assert.equal(b.ref, tok); assert.equal(b.d, tok);
  assert.equal(b.e, '\u00020', '예전 고정 표식 모양 글자가 다른 칸 값으로 바뀌지 않는다');
  assert.equal(b.f, '\u0002ghijklmnopqr:0');
  assert.equal(b.g[0], '(주소 가림)');
  assert.equal(b.g[1].h, '(MAC 가림)');
});

test('⑥ 베어메탈 — 다른 대상의 주소(FQDN)와 같은 이름은 비관리자에게 가린다(원천과 같은 판정기 · R3c · 점검 B N2)', async () => {
  seedSnap();
  const BP = await import('../src/central/bmUsageEdgePull.js');
  BP.putEdgeBmUsage('edge-kr', { ok: true, snap: { targets: [
    { key: 'bk-a', name: 'db-node.corp.example', vcenterId: 'vcK', osHostName: '10.0.0.60' },
    { key: 'bk-b', name: 'plain-b', vcenterId: 'vcK', osHostName: 'db-node.corp.example' },   // 다른 대상의 OS 주소가 bk-a 의 이름과 같다
  ] } });
  const a = await handler('/tools/net-path/find', ADMIN, { q: 'db-node' });
  const ar = a.body.rows.find((x) => x.type === 'bm' && x.name === 'db-node.corp.example');
  assert.ok(ar, JSON.stringify(a.body));
  const o = await handler('/tools/net-path/find', OP, { q: 'db-node' });
  assert.equal(o.status, 200);
  assert.equal(o.body.rows.some((x) => x.type === 'bm'), false, '주소인 이름으로는 찾지 않는다');
  assert.ok((await handler('/tools/net-path/find', OP, { q: 'plain' })).body.rows.some((x) => x.type === 'bm' && x.name === 'plain-b'));
  const sv = await handler('/tools/net-path/server', OP, { ref: ar.ref, range: '1h' });
  assert.equal(sv.status, 200, JSON.stringify(sv.body));
  assert.match(sv.body.subject.name, /^masked-[0-9a-f]{12} \(이름 가림\)$/);
  assert.ok(!JSON.stringify(sv.body).includes('db-node'), '비관리자 응답에 그 주소가 없다');
});

test('⑥ 경로 판정 — 덮음 부족(sparse)인 0 도 일부만 본 포트로 센다 · 표본 간격은 중앙값(공백 하나에 끌리지 않는다 — 점검 A N5)', async () => {
  const C = await import('../src/netpath/core.js');
  const v = C.pathVerdict([{ hostname: 'x', ports: [{ port: 'E1', side: 'in', st: { state: 'ok', sparse: true, drop: 0, err: 0 } }, { port: 'E2', side: 'out', st: { state: 'ok', drop: 0, err: 0 } }] }]);
  assert.equal(v.state, 'ok');
  assert.equal(v.thin, 1, '덮음 부족 0 은 기간 전체 0 이 아니다');
  if (!(await seed())) return;
  const now = Date.now();
  // 50분 전 하나 + 최근 10분 동안 1분 간격 10개 — 평균 간격은 약 5분, 중앙값은 1분
  for (const t of [now - 50 * MIN, ...Array.from({ length: 10 }, (_, i) => now - (10 - i) * MIN)]) {
    await cdb.saveDevices({ agent: 'edge-kr', cvpId: 'cvp-kr', samples: true, devices: [{ key: 'SNMED', ts: t, hostname: 'med-leaf', ports: [pt('Ethernet1')] }] });
  }
  const sums = await cdb.portWindowSums([{ agent: 'edge-kr', cvpId: 'cvp-kr', key: 'SNMED', port: 'Ethernet1' }], { sinceMs: 60 * MIN, span: true, limit: 200 });
  const s = [...sums.values()][0];
  assert.equal(s?.samples, 11, JSON.stringify(s));
  assert.equal(s.medStep, MIN);
  const st = C.portState(s, { since: now - 60 * MIN, span: 60 * MIN });
  assert.equal(st.state, 'ok');
  assert.equal(st.sparse, true, '1분 간격 표본 11개는 1시간의 약 18% — 평균 간격(5분)으로 보면 덮음 부족을 놓친다');
});
