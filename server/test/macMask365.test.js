import './_isolateConfig.js';
/**
 * test/macMask365.test.js — v3.65 MAC 가림(사용자 2026-12-02 "그 세 곳도 MAC 가려줘" — 범위 'CVP 세 곳 + 호스트 · VM 상세 NIC 표').
 *  ① 순수 cvp/keyMask.js — MAC 모양 장비 키(시리얼 없는 장비)의 토큰 · '(이름 없는 장비)' · 합성 키 마디 · 글 안 · 객체 키 이름 · 빈 이름 채움 ·
 *     바뀐 곳만 복사 · 입력 되돌림 제외 · 비동기 판 = 동기 판 · 요청 키(토큰 → 키 · 원문 MAC 키 → 모르는 토큰) · 선형
 *  ② 색인 세대 — MAC 키 장비가 쓰이면 30초 기억을 기다리지 않고 다시 만든다
 *  ③ CVP 라우트 공통 처리(실제 라우터) — 목록 · 상세 · 토큰으로 상세 열기 · 원문 MAC 키 = 없는 장비 · 검색어 대조 · CSV · 새 장비 즉시 가림 · 관리자 원문
 *  ④ 호스트 · VM — /hosts/:id · /hosts · /vms(NIC · 게스트 NIC MAC) · 업링크 · VM 위치 · 판본별 캐시 분리 · 관리자 원문
 *  ⑤ CVP 밖의 장비 키 — 통합 검색 · 전력 합 · iDRAC 패널
 *  ⑥ 공통 처리가 덮는 범위 — CVP 라우트는 전부 /tools/cvp 아래 · 미들웨어가 CVP 라우트보다 먼저
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macmask365-'));
process.env.CONFIG_DIR = tmp;
process.env.AUTH_ENABLED = 'true';

const KM = await import('../src/cvp/keyMask.js');
const NM = await import('../src/inventory/nicMacMask.js');
const ADMIN = { username: 'noainred', role: 'admin', scope: null };
const OPER = { username: 'op1', role: 'operator', scope: null };   // 도구 권한이 있는 비관리자
const H = 3600_000;
const TS = Math.floor(Date.now() / H) * H;   // 실제 시각을 정시로(docs/rules/common.md)
const MACKEY = '001c73aabbcc';               // 시리얼 · 이름 없는 장비(키 = 시스템 MAC)
const MACKEY2 = '00:1c:73:dd:ee:01';         // 이름 = 키(콜론 표기)
const MAC_FORMS = (hex) => [hex, hex.replace(/(..)(?=.)/g, '$1:'), hex.replace(/(....)(?=.)/g, '$1.'), hex.replace(/(..)(?=.)/g, '$1-')];
const HEX2 = MACKEY2.replace(/:/g, '');
const HOST_NIC_MAC = '00:50:56:11:22:33';
const VM_NIC_MAC = '00:50:56:9a:0b:0c';
const VM_GUEST_MAC = '00:50:56:9a:0b:0d';
let srv; let base; let cvpId; let cdb;

const noRawMac = (j, hexes, why) => {
  const s = JSON.stringify(j).toLowerCase();
  for (const h of hexes) for (const f of MAC_FORMS(h)) assert.ok(!s.includes(f), `${why}: ${f} 가 남았다`);
};

before(async () => {
  const express = (await import('express')).default;
  const { api } = await import('../src/routes/api.js');
  const reg = await import('../src/cvp/registry.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = req.get('x-test-user') === 'op' ? OPER : ADMIN; next(); });
  app.use('/api', api);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
  cvpId = reg.saveServer({ name: 'CVP-M', host: 'https://10.99.0.71', authMode: 'token', token: 't', agent: '' }).id;
  cdb = await import('../src/cvp/db.js');
  const pt = (name, desc = '') => ({ name, oper: 'up', admin: 'up', speedBps: 25e9, desc });
  await cdb.saveDevices({ agent: '', cvpId, devices: [
    { key: MACKEY, ts: TS, hostname: '', model: 'vEOS', ports: [pt('Ethernet1', 'esx01 vmnic0')] },
    { key: MACKEY2, ts: TS, hostname: MACKEY2, model: 'vEOS', ports: [pt('Ethernet2')] },
    { key: 'JPE00000001', ts: TS, hostname: 'leaf1', serial: 'JPE00000001', model: 'DCS-7050', ports: [pt('Ethernet3')] },
    // 이름이 우연히 MAC 모양인 정상 장비(시리얼 키) — 가리지 않는다(v3.64 반증 NL1 과 같은 규칙)
    { key: 'JPE00000002', ts: TS, hostname: 'cafe12345678', serial: 'JPE00000002', model: 'DCS-7050', ports: [pt('Ethernet4')] },
  ] });
  // MAC 테이블 — 이름 없는 장비(키 = MAC)가 호스트 NIC MAC 을 배웠다 → 업링크 근거 문구에 그 MAC 이 실린다
  //   + LLDP 이웃(ESXi 는 포트 ID 로 vmnic MAC 을 알린다) → 근거 'LLDP 이웃 esx01 · 00:50:56:…' 에 호스트 NIC MAC 이 실린다(v3.47 이 남기던 것)
  await cdb.saveL2('', cvpId, [{ key: MACKEY, ts: TS, fdb: [{ mac: HOST_NIC_MAC.replace(/:/g, ''), vlan: 10, port: 'Ethernet1' }],
    lldp: [{ port: 'Ethernet1', idx: '1', sysName: 'esx01.example.local', portId: HOST_NIC_MAC }] }]);
  // 인벤토리 — 호스트 NIC · VM vNIC · 게스트 NIC MAC
  const { store } = await import('../src/store.js');
  store.snapshot = {
    ...(store.get() || {}), source: 'live', generatedAt: new Date(TS).toISOString(),
    vcenters: [{ id: 'vc-m', name: 'VC-M', status: 'ok' }],
    hosts: [{ id: 'vc-m:host-1', vcenterId: 'vc-m', name: 'esx01.example.local', connectionState: 'CONNECTED', nics: [{ device: 'vmnic0', mac: HOST_NIC_MAC, link: true, speedMb: 25000 }, { device: 'vmnic1', mac: '', link: false }] }],
    vms: [{ id: 'vc-m:vm-1', vcenterId: 'vc-m', name: 'web01', host: 'esx01.example.local', powerState: 'POWERED_ON',
      dev: { at: TS, nics: [{ label: 'Network adapter 1', mac: VM_NIC_MAC, connected: true }] },
      dns: { servers: ['10.0.0.53'], nics: [{ network: 'VM Network', mac: VM_GUEST_MAC, servers: ['10.0.0.53'] }] } }],
    datastores: [], networks: [], alarms: [],
  };
});
after(() => { try { srv?.close(); } catch { /* */ } try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const get = async (p, who) => {
  const r = await fetch(`${base}${p}`, { headers: who === 'op' ? { 'x-test-user': 'op' } : {} });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j, t };
};

test('① 순수 — 키 칸 토큰 · 이름 칸 이름 없음 · 합성 키 마디 · 글 안 · 객체 키 · 빈 이름 · 남의 MAC 모양 이름은 그대로', () => {
  const idx = KM.buildKeyIndex([{ key: MACKEY }, { key: MACKEY2 }, { key: 'JPE1' }]);
  assert.equal(idx.size, 2, 'MAC 모양 키만 색인');
  const tok = KM.maskKeyString(MACKEY, 'key', idx);
  assert.ok(tok.startsWith('masked-'));
  assert.equal(KM.maskKeyString('00:1C:73:AA:BB:CC', 'deviceKey', idx), tok, '표기 · 대소문자가 달라도 같은 토큰');
  assert.equal(KM.maskKeyString(MACKEY, 'hostname', idx), KM.NAMELESS);
  assert.equal(KM.maskKeyString(`e1\u0000${cvpId}\u0000${MACKEY}`, 'id', idx), `e1\u0000${cvpId}\u0000${tok}`, '합성 키 \\0');
  assert.equal(KM.maskKeyString(`${cvpId}/${MACKEY}`, 'id', idx), `${cvpId}/${tok}`, '합성 키 /');
  assert.equal(KM.maskKeyString(`${cvpId}|${MACKEY}`, 'id', idx), `${cvpId}|${tok}`, '합성 키 |');
  assert.equal(KM.maskKeyString('장비 001c.73aa.bbcc 스트리밍 끊김', 'title', idx), `장비 ${KM.NAMELESS} 스트리밍 끊김`, '글 안 · 다른 표기');
  assert.equal(KM.maskKeyString('cafe12345678', 'hostname', idx), 'cafe12345678', '색인에 없는 MAC 모양은 그대로');
  assert.equal(KM.maskKeyString('Ethernet1/1', 'port', idx), 'Ethernet1/1');
  assert.equal(KM.maskKeyString('00:1c:73:aa:bb:cd', 'title', idx), '00:1c:73:aa:bb:cd', '끝 한 자리만 달라도 남의 MAC');
  const body = { rows: [{ key: MACKEY, hostname: '', port: 'Ethernet1' }, { key: 'JPE1', hostname: 'leaf1' }], byKey: { [MACKEY]: 3 }, query: { value: MACKEY } };
  const before0 = JSON.stringify(body);
  const out = KM.maskDeviceKeys(body, idx, { skipTop: new Set(['query']) });
  assert.equal(JSON.stringify(body), before0, '원본은 바꾸지 않는다');
  assert.equal(out.rows[0].key, tok);
  assert.equal(out.rows[0].hostname, KM.NAMELESS, "키가 가려진 객체의 빈 이름 → '(이름 없는 장비)'(화면 '이름 || 키' 가 토큰을 보이지 않게)");
  assert.equal(out.rows[1], body.rows[1], '안 바뀐 행은 같은 참조(바뀐 곳만 복사)');
  assert.deepEqual(Object.keys(out.byKey), [tok], '객체 키 이름도');
  assert.equal(out.query, body.query, '입력 되돌림 칸은 그대로 — 가리면 넣은 MAC 이 장비 키라는 단서가 된다');
  assert.equal(KM.maskDeviceKeys(body, KM.buildKeyIndex([])), body, 'MAC 키 장비가 없으면 훑지 않는다');
});

test('① 순수 — 비동기 판은 동기 판과 같은 결과 · 요청 키 · 선형', async () => {
  const idx = KM.buildKeyIndex([{ key: MACKEY }]);
  const big = { ok: true, rows: Array.from({ length: 3000 }, (_, i) => ({ key: i % 7 ? `SN${i}` : MACKEY, hostname: i % 7 ? `leaf-${i}` : '', nested: { k: i % 5 ? 'x' : `${cvpId}/${MACKEY}` } })) };
  assert.deepEqual(await KM.maskDeviceKeysAsync(big, idx), KM.maskDeviceKeys(big, idx));
  const tok = KM.maskKeyString(MACKEY, 'key', idx);
  assert.equal(KM.requestKeyValue(tok, idx), MACKEY, '토큰 → 원래 키');
  assert.equal(KM.requestKeyValue('00:1C:73:AA:BB:CC', idx), KM.UNKNOWN_KEY_TOKEN, 'MAC 키 원문 → 모르는 토큰(없는 장비와 같은 답)');
  assert.equal(KM.requestKeyValue('aaaaaaaaaaaa', idx), 'aaaaaaaaaaaa', '색인에 없는 MAC 은 그대로(원래도 없는 장비)');
  assert.equal(KM.requestKeyValue('JPE1', idx), 'JPE1');
  assert.equal(KM.requestKeyValue('masked-zzzz', idx), 'masked-zzzz', '모르는 토큰은 그대로');
  // 선형 — 길이 10배에 시간이 40배가 되지 않는다(정규식 규약). 동시 실행에서 작은 측정이 흔들리지 않게 크게 · 세 번 중 최솟값(단독 실측 약 10배)
  const once = (n) => { const s = '0a:'.repeat(n); const t0 = process.hrtime.bigint(); for (let i = 0; i < 20; i++) KM.maskKeyString(s, 'title', idx); return Number(process.hrtime.bigint() - t0); };
  const tm = (n) => Math.min(once(n), once(n), once(n));
  tm(200); assert.ok(tm(6000) < tm(600) * 40);
});

test('② 색인 세대 — MAC 키 장비가 쓰이면 기억(30초)을 기다리지 않고 다시 만든다', async () => {
  KM._resetKeyMaskForTest();
  const a = await KM.macKeyIndex();
  assert.ok(a.byHex.has(MACKEY) && a.byHex.has(HEX2));
  assert.equal(await KM.macKeyIndex(), a, '같은 세대는 기억');
  const g0 = cdb.macKeyGen();
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73000099', ts: TS, hostname: '', ports: [] }] });
  assert.ok(cdb.macKeyGen() > g0, 'MAC 키 쓰기가 세대를 올린다');
  assert.equal(KM.keyIndexFresh(a), false);
  const b = await KM.macKeyIndex();
  assert.ok(b.byHex.has('001c73000099'), '새 장비가 바로 색인에');
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: 'JPE00000003', ts: TS, hostname: 'leaf3', ports: [] }] });
  assert.equal(KM.keyIndexFresh(b), true, '시리얼 키 쓰기는 세대를 올리지 않는다(다시 만들 일이 없다)');
});

test('③ CVP 공통 처리 — 목록 · 상세 · 토큰으로 상세 · 원문 MAC 키 = 없는 장비 · 관리자 원문', async () => {
  const op = await get('/tools/cvp/devices', 'op');
  assert.equal(op.s, 200);
  noRawMac(op.j, [MACKEY, HEX2, '001c73000099'], '비관리자 장비 목록');
  const items = op.j.items || op.j.devices || op.j.rows;
  assert.ok(Array.isArray(items), Object.keys(op.j).join(','));
  const nameless = items.filter((d) => d.hostname === KM.NAMELESS);
  assert.ok(nameless.length >= 2, '이름 없는 장비 · 이름 = 키 장비');
  const leaf = items.find((d) => d.hostname === 'cafe12345678');
  assert.equal(leaf.key, 'JPE00000002', '장비가 정한 MAC 모양 이름은 그대로');
  const t = nameless.find((d) => d.model === 'vEOS').key;
  assert.ok(t.startsWith('masked-'));
  const det = await get(`/tools/cvp/device?cvpId=${encodeURIComponent(cvpId)}&key=${encodeURIComponent(t)}`, 'op');
  assert.equal(det.s, 200, `토큰으로 장비 상세가 열린다 — ${det.t.slice(0, 200)}`);
  noRawMac(det.j, [MACKEY, HEX2], '비관리자 장비 상세');
  // 원문 MAC 키로 묻기 = 없는 MAC 으로 묻기(같은 상태 · 같은 사유 — 장비 여부를 맞춰 보지 못한다)
  const raw = await get(`/tools/cvp/device?cvpId=${encodeURIComponent(cvpId)}&key=${MACKEY}`, 'op');
  const none = await get(`/tools/cvp/device?cvpId=${encodeURIComponent(cvpId)}&key=aaaaaaaaaaaa`, 'op');
  assert.equal(raw.s, none.s);
  assert.deepEqual(raw.j, none.j);
  // 관리자는 원문
  const ad = await get('/tools/cvp/devices');
  assert.ok(JSON.stringify(ad.j).includes(MACKEY));
  assert.equal((await get(`/tools/cvp/device?cvpId=${encodeURIComponent(cvpId)}&key=${MACKEY}`)).s, 200);
});

test('③ 검색어 · CSV · 새 장비 즉시 가림', async () => {
  // 비관리자 검색은 MAC 모양 키와 맞춰 보지 않는다(키를 가려도 'MAC 일부로 검색 → 걸림' 으로 알아낼 수 있다)
  const cnt = (j) => (j.items || j.devices || j.rows || []).length;
  assert.equal(cnt((await get('/tools/cvp/devices?q=73aabb', 'op')).j), 0);
  assert.equal(cnt((await get('/tools/cvp/devices?q=73aabb')).j), 1, '관리자는 찾는다');
  assert.equal(cnt((await get('/tools/cvp/devices?q=cafe1234', 'op')).j), 1, '장비가 정한 이름은 찾는다');
  // CSV 는 'data.csv' 권한(관리자 전용 — auth/permissions.js)이라 비관리자는 받지 못한다. 라우트 안의 비관리자 가림은 권한 표가 바뀔 때의 이중 방어다.
  const csv = await get('/tools/cvp/devices.csv', 'op');
  assert.equal(csv.s, 403);
  assert.deepEqual(csv.j.requiredPerm, ['data.csv']);
  assert.ok((await get('/tools/cvp/devices.csv')).t.includes(MACKEY2), '관리자 CSV 는 원문');
  assert.match(fs.readFileSync(new URL('../src/routes/api/cvp.js', import.meta.url), 'utf8'), /admin \? d\.hostname : maskKeyString\(d\.hostname \|\| '', 'hostname', kidx\)/, '이중 방어 — 비관리자 CSV 이름 칸 가림');
  // 새 MAC 키 장비 — 기억된 색인이 있어도 다음 응답에서 바로 가린다(세대)
  await get('/tools/cvp/devices', 'op');
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73000777', ts: TS, hostname: '', ports: [] }] });
  noRawMac((await get('/tools/cvp/devices', 'op')).j, ['001c73000777'], '새 장비');
});

test('④ 호스트 · VM NIC MAC — 비관리자 가림 · 관리자 원문 · 판본별 캐시', async () => {
  const hexes = [HOST_NIC_MAC, VM_NIC_MAC, VM_GUEST_MAC].map((m) => m.replace(/:/g, ''));
  const h = await get('/hosts/vc-m%3Ahost-1', 'op');
  assert.equal(h.s, 200);
  noRawMac(h.j, hexes, '/hosts/:id');
  assert.equal(h.j.item.nics[0].macHidden, true);
  assert.equal(h.j.item.nics[1].macHidden, undefined, "값이 없던 NIC 은 '가림' 이 아니다(못 읽음과 섞지 않는다)");
  assert.equal(h.j.macHidden, true);
  assert.equal((await get('/hosts/vc-m%3Ahost-1')).j.item.nics[0].mac, HOST_NIC_MAC, '관리자 원문');
  // 목록 — 같은 URL 을 관리자 · 비관리자가 번갈아(캐시 열쇠에 판본)
  assert.equal((await get('/hosts')).j.items[0].nics[0].mac, HOST_NIC_MAC);
  noRawMac((await get('/hosts', 'op')).j, hexes, '/hosts');
  noRawMac((await get('/vms?limit=10', 'op')).j, hexes, '/vms');
  const av = (await get('/vms?limit=10')).j.items[0];
  assert.equal(av.dev.nics[0].mac, VM_NIC_MAC);
  assert.equal(av.dns.nics[0].mac, VM_GUEST_MAC);
  noRawMac((await get('/vms?limit=10&paged=1', 'op')).j, hexes, '/vms paged');
  // 업링크 · VM 위치(CVP 도구 권한 — 운영자는 기본 보유)
  const up = await get('/hosts/vc-m%3Ahost-1/net-uplinks', 'op');
  assert.equal(up.s, 200, up.t.slice(0, 200));
  noRawMac(up.j, [...hexes, MACKEY, HEX2], 'net-uplinks');
  assert.equal(up.j.macHidden, true);
  assert.ok(up.j.uplinks.some((u) => String(u.key).startsWith('masked-')), `이름 없는 장비의 업링크가 실렸다(가림 대상이 있다) — ${JSON.stringify(up.j.uplinks.map((u) => [u.key, u.basis]))}`);
  const adUp = await get('/hosts/vc-m%3Ahost-1/net-uplinks');
  assert.ok(JSON.stringify(adUp.j).includes(MACKEY), '관리자 원문');
  assert.ok(JSON.stringify(adUp.j).includes(HOST_NIC_MAC), `근거 문구에 호스트 NIC MAC 이 실린다(시험 전제) — ${JSON.stringify(adUp.j.uplinks.map((u) => u.evidence))}`);
  assert.ok(JSON.stringify(up.j.uplinks).includes('(MAC 가림)'), '비관리자 근거는 가림 글자');
  const ep = await get('/vms/vc-m%3Avm-1/endpoint-locations', 'op');
  assert.equal(ep.s, 200, ep.t.slice(0, 200));
  noRawMac(ep.j, [...hexes, MACKEY, HEX2], 'endpoint-locations');
  assert.equal(ep.j.rows[0].mac, null);
  assert.equal((await get('/vms/vc-m%3Avm-1/endpoint-locations')).j.rows[0].mac, VM_NIC_MAC.replace(/:/g, ''), '관리자 원문');
});

test('② 지워진 장비의 MAC 키도 계속 가린다(옛 장애 · 이벤트 · 스냅샷에 남는다 — mac_key_seen)', async () => {
  const CVP2 = (await import('../src/cvp/registry.js')).saveServer({ name: 'CVP-GONE', host: 'https://10.99.0.72', authMode: 'token', token: 't', agent: '' }).id;
  await cdb.saveDevices({ agent: '', cvpId: CVP2, devices: [{ key: '001c73000444', ts: TS, hostname: '', ports: [] }] });
  await cdb.pruneDevices('', { [CVP2]: [] });
  KM._resetKeyMaskForTest();
  const idx = await KM.macKeyIndex();
  assert.ok(idx.byHex.has('001c73000444'), '장비 목록에서 지워져도 색인에 남는다');
  assert.equal(KM.maskKeyString('장애 — 001c73000444 전원', 'title', idx), `장애 — ${KM.NAMELESS} 전원`);
});

test('② 경합 — 진행 중 색인 읽기는 같은 세대만 합류 · 응답을 보내는 순간 세대를 다시 본다', async () => {
  // (가) 읽기가 진행 중일 때 MAC 키 장비가 쓰이면, 그 뒤의 요청은 옛 읽기에 합류하지 않고 새로 읽는다
  KM._resetKeyMaskForTest();
  let calls = 0; const gates = [];
  KM._setKeyNamesForTest(() => { calls++; return new Promise((r) => gates.push(r)); });
  const p1 = KM.macKeyIndex();
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73000555', ts: TS, hostname: '', ports: [] }] });
  const p2 = KM.macKeyIndex();
  assert.equal(calls, 2, '세대가 바뀐 뒤의 요청은 새로 읽는다(옛 읽기에 합류하면 새 장비가 빠진 색인을 받는다)');
  gates[0]({ rows: [{ key: MACKEY }] }); gates[1]({ rows: [{ key: MACKEY }, { key: '001c73000555' }] });
  assert.ok((await p2).byHex.has('001c73000555'));
  await p1;
  KM._resetKeyMaskForTest();
  // (나) 미들웨어가 색인을 얻은 뒤 라우트가 읽는 사이 새 MAC 키 장비가 쓰이면 — 보내는 순간 다시 만들어 가린다
  const { cvpKeyMaskMiddleware } = await import('../src/routes/api/cvpKeyMask.js');
  const sent = await new Promise((resolve, reject) => {
    const req = { user: OPER, query: {}, body: {} };
    const res = { headersSent: false, statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.headersSent = true; resolve(b); return this; }, set() { return this; } };
    cvpKeyMaskMiddleware(req, res, async () => {
      try {
        await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73000666', ts: TS, hostname: '', ports: [] }] });
        res.json({ rows: [{ key: '001c73000666', hostname: '' }] });
      } catch (e) { reject(e); }
    }).catch(reject);
  });
  assert.ok(String(sent.rows[0].key).startsWith('masked-'), JSON.stringify(sent));
  assert.equal(sent.rows[0].hostname, KM.NAMELESS);
});

test('⑤ CVP 밖 — 통합 검색 행 · 전력 합 스위치 항목 · iDRAC 패널 · NIC 목록 함수', async () => {
  const ix = await import('../src/search/inventoryIndex.js');
  const ac = await import('../src/search/inventoryAccess.js');
  const q = await import('../src/search/inventoryQuery.js');
  const r = ix.mkRow('netswitch', { id: `${cvpId}|${MACKEY2}`, name: MACKEY2, hide: [MACKEY2], addr: '10.0.0.1', serials: [] });
  const pub = ac.publicRow(r, { admin: false });
  noRawMac(pub, [HEX2], '통합 검색 비관리자 행');
  assert.equal(ac.publicRow(r, { admin: true }).name, MACKEY2, '관리자는 원문');
  assert.equal(q.matchTier(r, q.parseQuery('73:dd:ee'), { addrSearchable: false }), null, '비관리자는 MAC 키로 찾지 못한다');
  // 실제 색인 경로(fromCvp)가 hide 를 싣는다 — 이름 = 키 장비 · 이름 없는 장비
  const idx = await ix.inventoryIndex({ force: true });
  const sw = idx.rows.filter((x) => x.kind === 'netswitch' && /^(00:1c:73:dd:ee:01|001c73aabbcc)$/.test(x.name));
  assert.ok(sw.length >= 2 && sw.every((x) => Array.isArray(x._hide) && x._hide.length), JSON.stringify(sw.map((x) => [x.name, x._hide])));
  // 전력 합 — 스위치 항목 id 'cvpId/key' · 이름
  const OC = await import('../src/routes/api/overviewCards.js');
  const km = KM.buildKeyIndex([{ key: MACKEY }]);
  const masked = KM.maskDeviceKeys({ items: [{ id: `${cvpId}/${MACKEY}`, name: MACKEY }] }, km);
  assert.ok(masked.items[0].id.startsWith(`${cvpId}/masked-`) && masked.items[0].name === KM.NAMELESS);
  assert.ok(String(OC.registerOverviewCards).includes('maskDeviceKeys'), '전력 합 라우트가 같은 가림을 지난다');
  // iDRAC 패널(호스트 상세) — iDRAC 포트 · NIC 포트 MAC
  const VMM = await import('../src/routes/api/vmMetrics.js');
  const hp = VMM.maskHostPower({ server: { host: '10.1.1.9' }, info: { network: [{ name: 'iDRAC', mac: 'd0:94:66:00:00:01', ipv4: '10.1.1.9' }], nics: [{ name: 'NIC.1', ports: [{ id: '1', mac: 'b0:26:28:00:00:02' }] }] } });
  noRawMac(hp, ['d09466000001', 'b02628000002'], 'iDRAC 패널');
  assert.equal(hp.macHidden, true);
  assert.equal(NM.maskNicList([{ mac: '' }, null, { mac: 'x' }])[0].macHidden, undefined);
  const same = [{ device: 'vmnic0' }];
  assert.equal(NM.maskNicList(same), same, '가릴 것이 없으면 같은 배열');
});

test('⑦ 반증 R1 · R2 — 키 칸이 아닌 칸의 토큰은 되돌리지 않는다 · 입력 되돌림으로 장비 키 여부를 맞춰 보지 못한다', async () => {
  const dj = (await get('/tools/cvp/devices', 'op')).j;
  const t = (dj.items || dj.devices || dj.rows).find((d) => d.model === 'vEOS' && d.hostname === KM.NAMELESS).key;
  // R1: 위치 찾기 q=<토큰> — 예전에는 토큰이 원래 키(MAC)로 바뀌어 query.value(가림 제외 칸)로 원문이 돌아왔다
  const r1 = await get(`/tools/cvp/locate?q=${encodeURIComponent(t)}`, 'op');
  noRawMac(r1.j, [MACKEY, HEX2], '위치 찾기 q=토큰');
  if (r1.j?.query) assert.equal(r1.j.query.value, t, '되돌리지 않은 입력 그대로');
  // 입력 되돌림: 장비 키인 MAC 과 아무 MAC 이 같은 모양으로 돌아온다(가림이 단서가 되지 않게)
  const rk = await get('/tools/cvp/locate?q=00:1c:73:aa:bb:cc', 'op');
  const rx = await get('/tools/cvp/locate?q=00:1c:73:12:34:56', 'op');
  assert.equal(rk.s, rx.s);
  assert.equal(String(rk.j.query?.value).replace(/[^0-9a-f]/gi, '').toLowerCase(), MACKEY, '입력은 그대로(가리지 않는다)');
  assert.equal(String(rx.j.query?.value).replace(/[^0-9a-f]/gi, '').toLowerCase(), '001c73123456');
  // R2: 경로 추적 끝 이름 — 장비 키인 MAC 과 아무 MAC 이 같은 글자
  const pk = await get('/tools/cvp/path?a=00:1c:73:aa:bb:cc&b=10.9.9.9', 'op');
  const px = await get('/tools/cvp/path?a=00:1c:73:12:34:56&b=10.9.9.9', 'op');
  assert.equal(pk.s, px.s, `${pk.t.slice(0, 160)} | ${px.t.slice(0, 160)}`);
  assert.equal(pk.s, 200, `경로 추적이 실제로 답해야 이 비교가 뜻이 있다 — ${pk.t.slice(0, 200)}`);
  {
    assert.equal(pk.j.a.label, px.j.a.label, '끝 이름이 같다');
    noRawMac(pk.j, [MACKEY], '경로 추적');
    assert.equal((await get('/tools/cvp/path?a=00:1c:73:aa:bb:cc&b=10.9.9.9')).j.a.label, '001c73aabbcc', '관리자는 입력 그대로');
  }
});

test('⑧ 반증 R3 · R4 — 베어메탈 포트 대조 · 이벤트에만 나오는 MAC 장비 ID', async () => {
  const B = await import('../src/routes/api/bmUsage.js');
  const now = Date.now();
  const target = { key: 'S', name: 'bm-kr1-db01', vcenterId: 'vc1', paths: ['os'] };
  const deps = {
    currentTargets: async () => ({ targets: [target] }), bmAddressHosts: async () => [], listEdgeBmUsage: async () => [],
    nicLatestFor: async () => ({ ok: true, nics: [{ nic: 'eno1', at: now, spanMs: 300_000, rxBps: 500_000, txBps: 1_000_000 }] }),
    cvpServers: async () => [{ id: 'c1', datacenterId: 'DC-KR' }], datacenterOfVcenter: async () => 'DC-KR',
    portLatestRows: async () => ({ rows: [{ cvp_id: 'c1', device_key: MACKEY, port: 'Et1', descr: 'bm-kr1-db01 eno1', in_bps: 8e6, out_bps: 4e6, rate_ts: now, hostname: '' }] }),
    portsByDesc: async () => ({ rows: [{ cvpId: 'c1', key: MACKEY, port: 'Et1', desc: 'bm-kr1-db01 eno1', hostname: '' }] }),
    cvpIntervalMs: async () => 300_000, cvpToolIssue: async () => null,
    listPortMap: async () => [{ nic: 'eno1', cvpId: 'c1', deviceKey: MACKEY, port: 'Et1', by: 'admin', at: 1 }],
  };
  const op = await B.bmPortsView({ user: OPER, params: { key: 'S' }, query: {} }, {}, deps);
  noRawMac(op, [MACKEY], '베어메탈 포트 대조(비관리자)');
  assert.ok(op.candidates.length && String(op.candidates[0].deviceKey).startsWith('masked-'));
  assert.equal(op.candidates[0].deviceName, KM.NAMELESS);
  assert.equal(op.nics[0].mapping.deviceKey, op.candidates[0].deviceKey, '같은 키 → 같은 토큰(화면 대조 유지)');
  assert.equal(op.nics[0].port.device, KM.NAMELESS);
  const ad = await B.bmPortsView({ user: ADMIN, params: { key: 'S' }, query: {} }, {}, deps);
  assert.equal(ad.candidates[0].deviceKey, MACKEY, '관리자 원문');
  const down = await B.bmPortsView({ user: OPER, params: { key: 'S' }, query: {} }, {}, { ...deps, keyIndex: async () => { throw new Error('db'); } });
  assert.equal(down.keyIndexUnavailable, true, '색인을 못 만들면 CVP 칸을 싣지 않는다');
  noRawMac(down, [MACKEY], '색인 실패');
  // R4: 장비 목록에 없는 MAC 장비 ID 가 이벤트 · 위치 결과에만 나온다
  await cdb.saveEvents('', cvpId, [{ key: 'ev-r4', ts: Date.now() - 60_000, severity: 'warning', title: '스트리밍 끊김', devices: ['001c73000888'] }]);
  await cdb.saveEndpoints('', cvpId, [{ mac: '0050569a0b99', at: Date.now(), status: 'ok', locations: [{ device: '001c73000999', port: 'Ethernet9', vlan: 10 }] }]);
  const idx = await KM.macKeyIndex();
  assert.ok(idx.byHex.has('001c73000888') && idx.byHex.has('001c73000999'), '이벤트 · 위치의 MAC 장비 ID 도 기록 표에');
  const ev = await get('/tools/cvp/events?hours=24', 'op');
  assert.equal(ev.s, 200);
  noRawMac(ev.j, ['001c73000888'], '이벤트');
});

test('⑨ 공통 처리 — 상태 코드 보존(R5) · 본문 키 칸 · 색인 0개에서 새 장비 · 낡은 색인이 새 색인을 덮지 않음', async () => {
  const { cvpKeyMaskMiddleware } = await import('../src/routes/api/cvpKeyMask.js');
  const fakeRes = (resolve) => ({ headersSent: false, statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.headersSent = true; resolve({ code: this.statusCode, b }); return this; }, set() { return this; } });
  KM._resetKeyMaskForTest();
  const tok = KM.maskKeyString(MACKEY, 'key', await KM.macKeyIndex());
  // (가) R5 — 첫 json 뒤 라우트가 예외로 상태를 500 으로 바꿔도 첫 응답은 그 상태(200)
  const r5 = await new Promise((resolve, reject) => {
    const req = { user: OPER, query: { key: tok, q: tok }, body: { deviceKey: tok, text: tok } };
    const res = fakeRes(resolve);
    cvpKeyMaskMiddleware(req, res, () => {
      try {
        assert.equal(req.query.key, MACKEY, '키 칸 토큰 → 원래 키');
        assert.equal(req.query.q, tok, '키 칸이 아니면 그대로(R1)');
        assert.equal(req.body.deviceKey, MACKEY, '본문 키 칸도');
        assert.equal(req.body.text, tok);
      } catch (e) { reject(e); return; }
      res.json({ key: MACKEY }); res.status(500); res.json({ ok: false });
    }).catch(reject);
  });
  assert.equal(r5.code, 200);
  assert.equal(r5.b.key, tok);
  // (나) 미들웨어 때 MAC 키가 0개였다가 라우트가 읽는 사이 생겨도 보내는 순간 가린다
  KM._resetKeyMaskForTest();
  const list = [];
  KM._setKeyNamesForTest(async () => ({ rows: list.map((k) => ({ key: k })) }));
  const got = await new Promise((resolve, reject) => {
    const res = fakeRes(resolve);
    cvpKeyMaskMiddleware({ user: OPER, query: {}, body: {} }, res, async () => {
      list.push('001c73000aaa');
      await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73000aaa', ts: TS, hostname: '', ports: [] }] });
      res.json({ key: '001c73000aaa' });
    }).catch(reject);
  });
  assert.ok(String(got.b.key).startsWith('masked-'), JSON.stringify(got.b));
  // (다) 늦게 끝난 옛 세대 읽기가 새 세대 색인을 덮지 않는다(덮으면 다음 요청이 다시 읽는다)
  KM._resetKeyMaskForTest();
  let calls = 0; const gates = [];
  KM._setKeyNamesForTest(() => { calls++; return new Promise((r) => gates.push(r)); });
  const p1 = KM.macKeyIndex();
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73000bbb', ts: TS, hostname: '', ports: [] }] });
  const p2 = KM.macKeyIndex();
  gates[1]({ rows: [{ key: '001c73000bbb' }] }); await p2;
  gates[0]({ rows: [] }); await p1;
  const p3 = await KM.macKeyIndex();
  assert.equal(calls, 2, '새 세대 색인이 남아 다시 읽지 않는다');
  assert.ok(p3.byHex.has('001c73000bbb'));
  KM._resetKeyMaskForTest();
});

test('⑩ 반증 2차 S1 · S2 — 기록 표: 아는 키는 쓰지 않음 · 엣지 · 출처마다 상한(가짜 ID 가 진짜 키를 밀어내지 못한다)', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { config } = await import('../src/config.js');
  const file = path.join(config.dbDir || config.configDir, 'cvp.db');
  const rowsOf = (agent, src) => { const d = new DatabaseSync(file); try { return d.prepare('SELECT device_key AS k FROM mac_key_seen WHERE agent=? AND src=?').all(agent, src).map((r) => r.k); } finally { d.close(); } };
  const mac = (p, i) => `${p}${i.toString(16).padStart(6, '0')}`;
  // S1: 같은 MAC 장비 ID 32개가 달린 이벤트 500건 — 처음 한 번만 쓰고(세대 +1), 다시 저장하면 쓰기 · 세대 0
  const ids = Array.from({ length: 32 }, (_, i) => mac('001c74', i));
  const evs = (tag) => Array.from({ length: 500 }, (_, i) => ({ key: `ev-s1-${tag}-${i}`, ts: Date.now() - 60_000, severity: 'warning', title: 't', devices: ids }));
  const g0 = cdb.macKeyGen();
  await cdb.saveEvents('edge-s1', cvpId, evs('a'));
  assert.equal(cdb.macKeyGen() - g0, 1, '새 키가 있는 저장 한 번에 세대 +1(이벤트 · ID 마다가 아니다)');
  assert.equal(rowsOf('edge-s1', 'ref').length, 32, '중복은 한 번만');
  const g1 = cdb.macKeyGen();
  await cdb.saveEvents('edge-s1', cvpId, evs('b'));
  assert.equal(cdb.macKeyGen(), g1, '아는 키만 있으면 세대를 올리지 않는다(쓰기 0 — 0.7초 막힘의 원인)');
  // S2: 한 엣지가 장비 목록 밖 ID 를 상한보다 많이 보내도 그 엣지 몫만 찬다 — 다른 엣지 · 중앙의 진짜 키는 기록되고 색인에 있다
  const cap = cdb.MAC_SEEN_CAP.ref;
  const flood = Array.from({ length: cap + 500 }, (_, i) => mac('000000', i));
  for (let i = 0; i < flood.length; i += 32) await cdb.saveEvents('edge-bad', cvpId, [{ key: `ev-f-${i}`, ts: Date.now() - 60_000, severity: 'warning', title: 'f', devices: flood.slice(i, i + 32) }]);
  assert.equal(rowsOf('edge-bad', 'ref').length, cap, '오염된 엣지는 자기 몫(상한)까지만');
  await cdb.saveEvents('', cvpId, [{ key: 'ev-real', ts: Date.now() - 60_000, severity: 'warning', title: '링크 다운', devices: ['001c73ddee02'] }]);
  KM._resetKeyMaskForTest();
  const idx = await KM.macKeyIndex();
  assert.ok(idx.byHex.has('001c73ddee02'), '다른 엣지의 진짜 키는 밀려나지 않는다');
  assert.equal(KM.maskKeyString('장비 001c73ddee02 링크 다운', 'title', idx), `장비 ${KM.NAMELESS} 링크 다운`);
  // 장비 목록 출처('dev')는 가득 차면 가장 먼저 넣은 것을 밀어낸다(새 장비가 우선)
  const dcap = cdb.MAC_SEEN_CAP.dev;
  const devs = Array.from({ length: dcap + 3 }, (_, i) => ({ key: mac('001c75', i), ts: TS, hostname: '', ports: [] }));
  await cdb.saveDevices({ agent: 'edge-dev', cvpId, devices: devs });
  const kept = rowsOf('edge-dev', 'dev');
  assert.equal(kept.length, dcap);
  assert.ok(kept.includes(mac('001c75', dcap + 2)) && !kept.includes(mac('001c75', 0)), '가장 먼저 넣은 것부터 밀려난다');
});

test('⑪ 되돌린 저장 뒤에도 기록 표와 메모리가 어긋나지 않는다(다음 저장이 다시 쓴다)', async () => {
  const bad = { get key() { throw new Error('중간 실패'); } };
  await assert.rejects(cdb.saveEvents('edge-rb', cvpId, [{ key: 'ev-rb1', ts: Date.now() - 60_000, severity: 'warning', title: 't', devices: ['001c73eeee01'] }, bad]));
  await cdb.saveEvents('edge-rb', cvpId, [{ key: 'ev-rb2', ts: Date.now() - 60_000, severity: 'warning', title: 't', devices: ['001c73eeee01'] }]);
  const names = await cdb.deviceKeyNames();
  assert.ok(names.rows.some((r) => r.key === '001c73eeee01'), '되돌린 트랜잭션의 키를 메모리가 "안다" 고 건너뛰면 표에 영영 없다');
});

test('⑥ 공통 처리가 덮는 범위 — CVP 라우트는 전부 /tools/cvp 아래 · 미들웨어가 등록보다 먼저', () => {
  const dir = new URL('../src/routes/api/', import.meta.url);
  const outside = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^cvp.*\.js$/.test(x) && x !== 'cvpKeyMask.js')) {
    const s = fs.readFileSync(new URL(f, dir), 'utf8');
    for (const m of s.matchAll(/api\.(?:get|post|put|patch|delete)\(\s*'([^']+)'/g)) if (!/^\/tools\/cvp(\/|$)/.test(m[1])) outside.push(`${f} ${m[1]}`);
  }
  assert.deepEqual(outside, [], 'CVP 라우트를 /tools/cvp 밖에 두면 공통 가림을 비켜 간다');
  const apiSrc = fs.readFileSync(new URL('../src/routes/api.js', import.meta.url), 'utf8');
  const mw = apiSrc.indexOf("api.use('/tools/cvp', cvpKeyMaskMiddleware)");
  assert.ok(mw > 0 && mw < apiSrc.indexOf('registerCvp(api)'), '미들웨어는 CVP 라우트 등록보다 먼저');
});
