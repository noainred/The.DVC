import './_isolateConfig.js';
/**
 * test/macMask365.test.js — v3.65 MAC 가림(사용자 2026-12-02 "그 세 곳도 MAC 가려줘" — 범위 'CVP 세 곳 + 호스트 · VM 상세 NIC 표').
 *  ① 순수 cvp/keyMask.js(색인 없이 모양으로 — 반증 3차 뒤 구조) — 키 칸 토큰 · 이름 없는 장비 · 합성 키 마디 · 그 밖의 MAC 모양 글자 '(MAC 가림)' · 객체 키 이름 ·
 *     바뀐 곳만 복사 · 입력 되돌림 제외 · 비동기 판 = 동기 판 · 요청 키(토큰 → 키 · MAC 모양 원문 → 모르는 토큰) · 선형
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

test('① 순수 — 키 칸 토큰 · 이름 없는 장비 · 합성 키 마디 · 그 밖의 MAC 모양 글자 · 객체 키 · 바뀐 곳만 복사 · 입력 되돌림', () => {
  KM._resetKeyMaskForTest();
  const tok = KM.maskKeyString(MACKEY, 'key');
  assert.ok(tok.startsWith('masked-'));
  assert.equal(KM.maskKeyString(MACKEY, 'deviceKey'), tok, '같은 글자 → 같은 토큰');
  assert.equal(KM.maskKeyString(MACKEY, 'hostname'), KM.MAC_HIDDEN, '키 칸이 아니면 MAC 가림(이름 없는 장비 판정은 객체 단위)');
  assert.equal(KM.maskKeyString(`e1\u0000${cvpId}\u0000${MACKEY}`, 'id'), `e1\u0000${cvpId}\u0000${tok}`, '합성 키 \\0');
  assert.equal(KM.maskKeyString(`${cvpId}/${MACKEY}`, 'id'), `${cvpId}/${KM.MAC_HIDDEN}`, "'/' · '|' 는 데이터와 무관하게 MAC 만 가림(반증 5차 V1 — 입력 되돌림 토큰 오라클)");
  assert.equal(KM.maskKeyString(`${cvpId}|${MACKEY}`, 'id'), `${cvpId}|${KM.MAC_HIDDEN}`);
  assert.equal(KM.maskKeyString('장비 001c.73aa.bbcc 스트리밍 끊김', 'title'), `장비 ${KM.MAC_HIDDEN} 스트리밍 끊김`, '글 안 · 다른 표기');
  assert.equal(KM.maskKeyString('장애 — 001c73000444 전원', 'title'), `장애 — ${KM.MAC_HIDDEN} 전원`, '어느 장비 키인지 몰라도(지워진 장비 · 이벤트에만 나오는 ID) 가린다 — 색인이 없다');
  assert.equal(KM.maskKeyString('cafe12345678', 'hostname'), KM.MAC_HIDDEN, '장비가 정한 MAC 모양 이름도 비관리자에게는 가린다(v3.64 NL1 을 바꿈)');
  assert.equal(KM.maskKeyString('Ethernet1/1', 'port'), 'Ethernet1/1');
  assert.equal(KM.maskKeyString('JPE00000001', 'key'), 'JPE00000001', '시리얼 키는 그대로');
  assert.equal(KM.maskKeyString('2001:db8:0:0:0:0:0:1', 'addr'), '2001:db8:0:0:0:0:0:1', 'IPv6 는 MAC 이 아니다');
  const body = { rows: [{ key: MACKEY, hostname: '', port: 'Ethernet1' }, { key: MACKEY2, hostname: MACKEY2 }, { key: 'JPE1', hostname: 'leaf1' }, { key: 'JPE2', hostname: 'cafe12345678' }],
    byKey: { [MACKEY]: 3 }, query: { value: MACKEY } };
  const before0 = JSON.stringify(body);
  const out = KM.maskDeviceKeys(body, { skipTop: new Set(['query']) });
  assert.equal(JSON.stringify(body), before0, '원본은 바꾸지 않는다');
  assert.equal(out.rows[0].key, tok);
  assert.equal(out.rows[0].hostname, KM.NAMELESS, "키가 가려진 객체의 빈 이름 → '(이름 없는 장비)'(화면 '이름 || 키' 가 토큰을 보이지 않게)");
  assert.equal(out.rows[1].hostname, KM.NAMELESS, '이름 = 키(MAC) → 이름 없는 장비');
  assert.equal(out.rows[2], body.rows[2], '안 바뀐 행은 같은 참조(바뀐 곳만 복사)');
  assert.deepEqual(out.rows[3], { key: 'JPE2', hostname: KM.MAC_HIDDEN }, '키는 시리얼 · 이름만 MAC 모양');
  assert.deepEqual(Object.keys(out.byKey), [tok], '객체 키 이름도');
  assert.equal(out.query, body.query, '입력 되돌림 칸은 그대로 — 가리면 넣은 MAC 이 장비 키라는 단서가 된다');
});

test('① 순수 — 비동기 판은 동기 판과 같은 결과 · 요청 키 · 선형', async () => {
  KM._resetKeyMaskForTest();
  const big = { ok: true, rows: Array.from({ length: 3000 }, (_, i) => ({ key: i % 7 ? `SN${i}` : MACKEY, hostname: i % 7 ? `leaf-${i}` : '', nested: { k: i % 5 ? 'x' : `${cvpId}/${MACKEY}`, t: i % 11 ? 'ok' : '이웃 00:50:56:aa:bb:cc' } })) };
  assert.deepEqual(await KM.maskDeviceKeysAsync(big), KM.maskDeviceKeys(big));
  const tok = KM.maskKeyString(MACKEY, 'key');
  assert.equal(KM.requestKeyValue(tok), MACKEY, '가린 적 있는 토큰 → 원래 키');
  assert.equal(KM.requestKeyValue('00:1C:73:AA:BB:CC'), KM.UNKNOWN_KEY_TOKEN, 'MAC 모양 원문 → 모르는 토큰(없는 장비와 같은 답)');
  assert.equal(KM.requestKeyValue('aaaaaaaaaaaa'), KM.UNKNOWN_KEY_TOKEN, '어느 MAC 이든 같은 답 — 장비 키 여부를 맞춰 보지 못한다');
  assert.equal(KM.requestKeyValue('JPE1'), 'JPE1');
  assert.equal(KM.requestKeyValue('masked-zzzz'), 'masked-zzzz', '모르는 토큰은 그대로(없는 장비)');
  // 선형 — 길이 10배에 시간이 40배가 되지 않는다(정규식 규약). 동시 실행에서 작은 측정이 흔들리지 않게 크게 · 세 번 중 최솟값(단독 실측 약 10배)
  const once = (n) => { const s = '0a:'.repeat(n); const t0 = process.hrtime.bigint(); for (let i = 0; i < 20; i++) KM.maskKeyString(s, 'title'); return Number(process.hrtime.bigint() - t0); };
  const tm = (n) => Math.min(once(n), once(n), once(n));
  tm(200); assert.ok(tm(6000) < tm(600) * 40);
});

test('① 반증 4차 U1 · U2 · U3 — 다른 글자와 붙은 MAC · 긴 글자의 뒷부분 · 깊은 덩어리 · 이름으로 대신한 키', () => {
  KM._resetKeyMaskForTest();
  const H = KM.MAC_HIDDEN;
  for (const [src, want] of [['leaf-001c73aabbcc', `leaf-${H}`], ['host001c73aabbcc', `host${H}`], ['to 001c73aabbcc-eth1', `to ${H}-eth1`], ['spine-00:1c:73:aa:bb:cc', `spine-${H}`],
    ['vEOS_001c73aabbcc', `vEOS_${H}`], ['0x001c73aabbcc', `0x${H}`], ['0050-5612-3456', H]]) assert.equal(KM.maskKeyString(src, 'title'), want, src);
  for (const keep of ['20:00:00:24:09:e4:bb:7e', 'abc001c73aabbcc', '1:1:1:1:1:1', '2001:db8:0:0:0:0:0:1', 'Ethernet1/1', 'deadbeef00112233', '00-1c-73-aa-bb-cc-dd'])
    assert.equal(KM.maskKeyString(keep, 'title'), keep, `MAC 이 아니다(WWN · 긴 16진 · 슬롯 경로 · IPv6): ${keep}`);
  // U2: 2만 자 뒤 · 경계에 걸친 MAC
  const long = `${'x'.repeat(19_995)}001c73aabbcc 그리고 ${'y'.repeat(30_000)} 00:1c:73:aa:bb:cd`;
  const ml = KM.maskKeyString(long, 'desc');
  assert.ok(!/001c73aabbcc|00:1c:73:aa:bb:cd/.test(ml), '긴 글자의 어디에 있어도 가린다');
  // U3: 깊이 60 을 넘는 덩어리
  let deep = { mac: '00:1c:73:aa:bb:ce' }; for (let i = 0; i < 80; i++) deep = { d: deep };
  assert.ok(!JSON.stringify(KM.maskDeviceKeys({ x: deep })).includes('00:1c:73:aa:bb:ce'), '깊은 곳도 가린다');
  // 이름으로 대신한 키(시리얼 · 시스템 MAC 이 없는 장비 — 키 = 이름)에 MAC 이 들어 있으면 값 통째로 토큰 → 되돌림으로 상세가 열린다
  const kt = KM.maskKeyString('vEOS-001c73aabbcc', 'key');
  assert.ok(kt.startsWith('masked-'));
  assert.equal(KM.requestKeyValue(kt), 'vEOS-001c73aabbcc');
  assert.equal(KM.requestKeyValue('vEOS-001c73aabbcc'), KM.UNKNOWN_KEY_TOKEN, 'MAC 이 든 원문 키 → 모르는 토큰');
  const o = KM.maskDeviceKeys({ key: 'vEOS-001c73aabbcc', hostname: 'vEOS-001c73aabbcc' });
  assert.deepEqual(o, { key: kt, hostname: `vEOS-${H}` }, '이름 정보는 남기고 MAC 만 가린다');
  assert.equal(KM.maskKeyString(`e1\u0000${cvpId}\u0000vEOS-001c73aabbcc`, 'id'), `e1\u0000${cvpId}\u0000${kt}`, "서버 내부 합성('\\0') 마디도 같은 토큰");
});

test('① 반증 5차 — 11자 콜론 MAC · UUID 끝 마디 · 긴 글자 속 슬롯 경로 · 깊이 상한', () => {
  const H = KM.MAC_HIDDEN;
  assert.equal(KM.maskKeyString('a:b:c:d:e:f', 'title'), H, '앞자리를 생략한 11자 콜론 MAC(V4)');
  assert.equal(KM.maskKeyString('evt 550e8400-e29b-41d4-a716-446655440000', 'key'), 'evt 550e8400-e29b-41d4-a716-446655440000', 'UUID 는 MAC 이 아니다(V2 — CVP 식별자 · 요청에 되돌려 쓴다)');
  assert.equal(KM.maskKeyString('slot 1:1:1:1:1:1 port Ethernet1', 'desc'), 'slot 1:1:1:1:1:1 port Ethernet1', '긴 글자 속 십진 슬롯 경로는 MAC 이 아니다(Z3)');
  let d100 = { mac: '00:1c:73:aa:bb:ce' }; for (let i = 0; i < 100; i++) d100 = { d: d100 };
  const s100 = JSON.stringify(KM.maskDeviceKeys({ x: d100 }));
  assert.ok(!s100.includes('00:1c:73:aa:bb:ce') && s100.includes(KM.MAC_HIDDEN) && !s100.includes('깊이 초과'), '깊이 100 도 같은 규칙으로 가린다(덩어리는 그대로 싣고)');
  let d2k = { mac: '00:1c:73:aa:bb:cf', n: 123456789012 }; for (let i = 0; i < 1100; i++) d2k = { d: d2k };
  const s2 = JSON.stringify(KM.maskDeviceKeys({ x: d2k }));
  assert.ok(!s2.includes('00:1c:73:aa:bb:cf') && s2.includes('깊이 초과'), '상한을 넘는 부분은 싣지 않는다(V3 — 글자로 풀면 수 칸이 깨져 통째로 null 이었다)');
});

test('① 반증 6차 — UUID 전체 꼴만 뺀다(X1) · 서버 식별자 모양일 때만 마디 토큰(X3)', () => {
  const H = KM.MAC_HIDDEN;
  for (const [src, want] of [['face-001c73aabbcc', `face-${H}`], ['esx-2024-001c73aabbcc', `esx-2024-${H}`], ['rack-1234-001c73aabbcc', `rack-1234-${H}`], ['port 0042-0050569a0b0c', `port 0042-${H}`]])
    assert.equal(KM.maskKeyString(src, 'desc'), want, src);
  assert.ok(KM.maskKeyString('veos-0001-001c73aabbcc', 'key').startsWith('masked-'), '키 칸 — MAC 이 들면 통째로 토큰');
  assert.equal(KM.maskKeyString('550e8400-e29b-41d4-a716-446655440000', 'id'), '550e8400-e29b-41d4-a716-446655440000', 'UUID 는 그대로');
  const tok = KM.maskKeyString(MACKEY, 'key');
  assert.equal(KM.maskKeyString(`edge-a\u0000${cvpId}\u0000${MACKEY}\u0000Ethernet1`, 'id'), `edge-a\u0000${cvpId}\u0000${tok}\u0000Ethernet1`, '서버 식별자 모양(4마디)');
  for (const bad of [`a\u0000b\u0000c\u0000d\u0000${MACKEY}`, `${MACKEY}\u0000${cvpId}\u0000x`, `x y\u0000${cvpId}\u0000${MACKEY}`, `x\u0000${MACKEY}`, `edge-a\u0000${cvpId}\u0000JPE1\u0000${MACKEY}`])
  { const o = KM.maskKeyString(bad, 'id'); assert.ok(!o.includes('masked-') && !o.includes(MACKEY) && o.includes(H), `모양이 아니면 토큰 없이 MAC 만 가림: ${JSON.stringify(bad)} → ${JSON.stringify(o)}`); }
});

test('③ 반증 6차 X2 — MAC 모양 시리얼로 찾지 못하고 통합 검색에 싣지 않는다', async () => {
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: '001c73cc0001', ts: TS, hostname: 'leaf-sn', serial: '001c73cc0001', ports: [] }] });
  const cnt = (j) => (j.items || j.devices || j.rows || []).length;
  assert.equal(cnt((await get('/tools/cvp/devices?q=73cc00', 'op')).j), 0, '비관리자 — 시리얼 대조 없음(건수로 맞춰 보기)');
  assert.equal(cnt((await get('/tools/cvp/devices?q=73cc00')).j), 1, '관리자는 찾는다');
  const ix = await import('../src/search/inventoryIndex.js');
  const ac = await import('../src/search/inventoryAccess.js');
  const q = await import('../src/search/inventoryQuery.js');
  const r = ix.mkRow('netswitch', { id: `${cvpId}|001c73cc0001`, name: 'leaf-sn', hide: ['001c73cc0001'], addr: '10.0.0.9', serials: ['001c73cc0001'] });
  assert.deepEqual(ac.publicRow(r, { admin: false }).serials, [], '가린 값이 든 시리얼은 싣지 않는다');
  assert.deepEqual(ac.publicRow(r, { admin: true }).serials, ['001c73cc0001']);
  assert.equal(q.matchTier(r, q.parseQuery('sn:73cc0001'), { addrSearchable: false }), null, 'sn: 모드도');
  assert.equal(q.matchTier(r, q.parseQuery('73cc0001'), { addrSearchable: false }), null, '글자 검색도');
  assert.ok(q.matchTier(r, q.parseQuery('sn:73cc0001'), { addrSearchable: true }) != null, '관리자는 찾는다');
  // 실제 색인 경로(fromCvp)가 MAC 모양 시리얼을 hide 에 싣는다
  const idx = await ix.inventoryIndex({ force: true, now: Date.now() + 3_600_000 });   // 강제 재생성 스로틀을 넘긴다(다른 시험이 먼저 만든 색인을 쓰지 않게)
  const row = idx.rows.find((x) => x.kind === 'netswitch' && x.name === 'leaf-sn');
  assert.ok(row && (row._hide || []).includes('001c73cc0001') && row._snAddr === true, JSON.stringify(row && { hide: row._hide, snAddr: row._snAddr }));
});

test('⑦ 반증 5차 V1 — 구분자를 붙인 MAC 입력의 되돌림이 장비 키 토큰과 같아지지 않는다 · 요청의 \\0 을 지운다', async () => {
  const dj = (await get('/tools/cvp/devices', 'op')).j;
  const tokens = new Set((dj.items || dj.devices || dj.rows).map((d) => d.key).filter((k) => String(k).startsWith('masked-')));
  for (const sep of ['/', '|']) {
    const pk = await get(`/tools/cvp/path?a=${encodeURIComponent(`x${sep}00:1c:73:aa:bb:cc`)}&b=10.9.9.9`, 'op');
    const px = await get(`/tools/cvp/path?a=${encodeURIComponent(`x${sep}00:1c:73:12:34:56`)}&b=10.9.9.9`, 'op');
    assert.equal(pk.s, px.s);
    assert.equal(JSON.stringify(pk.j?.a?.label), JSON.stringify(px.j?.a?.label), `끝 이름이 MAC 과 무관하게 같다(${sep})`);
    for (const t of tokens) assert.ok(!pk.t.includes(t), `응답에 장비 키 토큰이 나오지 않는다(${sep})`);
  }
  // '%00' 으로 넣은 '\0' 은 지워져 서버 내부 합성 식별자 꼴이 되지 않는다
  const pn = await get(`/tools/cvp/path?a=${encodeURIComponent('x\u000000:1c:73:aa:bb:cc')}&b=10.9.9.9`, 'op');
  for (const t of tokens) assert.ok(!pn.t.includes(t), '\\0 입력도');
  const { cvpKeyMaskMiddleware } = await import('../src/routes/api/cvpKeyMask.js');
  const req = { user: OPER, query: { a: 'x\u0000y' }, body: { n: { v: 'p\u0000q' } } };
  cvpKeyMaskMiddleware(req, { json() { return this; }, status() { return this; } }, () => {});
  assert.equal(req.query.a, 'xy');
  assert.equal(req.body.n.v, 'pq');
});

test('③ CVP 공통 처리 — 목록 · 상세 · 토큰으로 상세 · 원문 MAC 키 = 없는 장비 · 관리자 원문', async () => {
  const op = await get('/tools/cvp/devices', 'op');
  assert.equal(op.s, 200);
  noRawMac(op.j, [MACKEY, HEX2, 'cafe12345678'], '비관리자 장비 목록');
  const items = op.j.items || op.j.devices || op.j.rows;
  assert.ok(Array.isArray(items), Object.keys(op.j).join(','));
  const nameless = items.filter((d) => d.hostname === KM.NAMELESS);
  assert.ok(nameless.length >= 2, '이름 없는 장비 · 이름 = 키 장비');
  const leaf = items.find((d) => d.key === 'JPE00000002');
  assert.equal(leaf.hostname, KM.MAC_HIDDEN, '장비가 정한 MAC 모양 이름도 비관리자에게는 가린다(v3.64 NL1 을 바꿈 — 키는 시리얼이라 그대로)');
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
  assert.equal(cnt((await get('/tools/cvp/devices?q=cafe1234', 'op')).j), 0, 'MAC 모양 이름으로도 찾지 못한다(응답에서 가린 글자)');
  // MAC 이 '들어 있는' 이름(반증 4차 U1) — 비관리자는 그 이름으로 찾지 못하고 응답에서도 MAC 부분이 가려진다
  await cdb.saveDevices({ agent: '', cvpId, devices: [{ key: 'JPE00000004', ts: TS, hostname: 'leaf-001c7300face', serial: 'JPE00000004', ports: [] }] });
  assert.equal(cnt((await get('/tools/cvp/devices?q=7300face', 'op')).j), 0);
  assert.equal(cnt((await get('/tools/cvp/devices?q=7300face')).j), 1, '관리자는 찾는다');
  const lj = (await get('/tools/cvp/devices', 'op')).j;
  assert.equal((lj.items || lj.devices || lj.rows).find((d) => d.key === 'JPE00000004').hostname, `leaf-${KM.MAC_HIDDEN}`);
  assert.equal(cnt((await get('/tools/cvp/devices?q=cafe1234')).j), 1, '관리자는 찾는다');
  // CSV 는 'data.csv' 권한(관리자 전용 — auth/permissions.js)이라 비관리자는 받지 못한다. 라우트 안의 비관리자 가림은 권한 표가 바뀔 때의 이중 방어다.
  const csv = await get('/tools/cvp/devices.csv', 'op');
  assert.equal(csv.s, 403);
  assert.deepEqual(csv.j.requiredPerm, ['data.csv']);
  assert.ok((await get('/tools/cvp/devices.csv')).t.includes(MACKEY2), '관리자 CSV 는 원문');
  assert.match(fs.readFileSync(new URL('../src/routes/api/cvp.js', import.meta.url), 'utf8'), /admin \? d\.hostname : maskKeyString\(d\.hostname \|\| '', 'hostname'\)/, '이중 방어 — 비관리자 CSV 이름 칸 가림');
  // 새 MAC 키 장비 — 바로 가린다(색인이 없다)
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
  const idx = await ix.inventoryIndex({ force: true, now: Date.now() + 7_200_000 });   // 스로틀을 넘긴다(앞 시험의 색인을 쓰지 않게)
  const sw = idx.rows.filter((x) => x.kind === 'netswitch' && /^(00:1c:73:dd:ee:01|001c73aabbcc|cafe12345678|leaf-001c7300face)$/.test(x.name));
  assert.ok(sw.length >= 4 && sw.every((x) => Array.isArray(x._hide) && x._hide.length), JSON.stringify(sw.map((x) => [x.name, x._hide])));
  // 전력 합 — 스위치 항목 id 'cvpId/key' · 이름
  const OC = await import('../src/routes/api/overviewCards.js');
  const masked = KM.maskDeviceKeys({ items: [{ id: `${cvpId}/${MACKEY}`, name: MACKEY }] });
  assert.equal(masked.items[0].name, KM.MAC_HIDDEN);
  const ocSrc = String(OC.registerOverviewCards);
  assert.ok(ocSrc.includes('maskDeviceKeys') && ocSrc.includes("maskKeyString(id.slice(i + 1), 'key')"), "전력 합 라우트 — 항목 id 'cvpId/key' 의 키 부분은 토큰(이름 없는 장비 둘이 같은 id 가 되지 않게)");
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

test('⑧ 반증 R3 · R4 — 베어메탈 포트 대조 · 이벤트에만 나오는 MAC 장비 ID(색인 없이 가린다)', async () => {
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
  assert.equal(op.nics[0].port.device, KM.MAC_HIDDEN, '포트의 장비 이름 칸(이름이 없으면 키) — MAC 모양이면 가림');
  const ad = await B.bmPortsView({ user: ADMIN, params: { key: 'S' }, query: {} }, {}, deps);
  assert.equal(ad.candidates[0].deviceKey, MACKEY, '관리자 원문');
  // R4: 장비 목록에 없는 MAC 장비 ID 가 이벤트 · 위치 결과에만 나온다
  await cdb.saveEvents('', cvpId, [{ key: 'ev-r4', ts: Date.now() - 60_000, severity: 'warning', title: '스트리밍 끊김', devices: ['001c73000888'] }]);
  const ev = await get('/tools/cvp/events?hours=24', 'op');
  assert.equal(ev.s, 200);
  noRawMac(ev.j, ['001c73000888'], '이벤트');
});

test('⑨ 공통 처리 — 상태 코드 보존(R5) · 키 칸만 되돌림(본문 포함) · 두 번째 json 버림', async () => {
  const { cvpKeyMaskMiddleware } = await import('../src/routes/api/cvpKeyMask.js');
  const fakeRes = (resolve) => ({ headersSent: false, statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.headersSent = true; resolve({ code: this.statusCode, b }); return this; }, set() { return this; } });
  KM._resetKeyMaskForTest();
  const tok = KM.maskKeyString(MACKEY, 'key');
  const r5 = await new Promise((resolve, reject) => {
    const req = { user: OPER, query: { key: tok, q: tok }, body: { deviceKey: tok, text: tok, devKey: '00:1c:73:12:34:56' } };
    const res = fakeRes(resolve);
    cvpKeyMaskMiddleware(req, res, () => {
      try {
        assert.equal(req.query.key, MACKEY, '키 칸 토큰 → 원래 키');
        assert.equal(req.query.q, tok, '키 칸이 아니면 그대로(R1)');
        assert.equal(req.body.deviceKey, MACKEY, '본문 키 칸도');
        assert.equal(req.body.text, tok);
        assert.equal(req.body.devKey, KM.UNKNOWN_KEY_TOKEN, 'MAC 모양 원문 → 모르는 토큰');
      } catch (e) { reject(e); return; }
      res.json({ key: MACKEY }); res.status(500); res.json({ ok: false });
    });
  });
  assert.equal(r5.code, 200, '첫 json 때의 상태로 보낸다');
  assert.equal(r5.b.key, tok);
  // 관리자는 손대지 않는다
  await new Promise((resolve, reject) => {
    const req = { user: ADMIN, query: { key: tok }, body: {} };
    const res = fakeRes((x) => { try { assert.equal(x.b.key, MACKEY, '관리자 응답은 원문'); resolve(); } catch (e) { reject(e); } });
    cvpKeyMaskMiddleware(req, res, () => { try { assert.equal(req.query.key, tok, '관리자 요청의 토큰은 되돌리지 않는다'); } catch (e) { reject(e); return; } res.json({ key: MACKEY }); });
  });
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
