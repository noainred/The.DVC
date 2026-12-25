/**
 * 이름이 통째로 주소인 호스트 · 서버의 포트 맞춤(cvp/hostMatch.js) — 2026-12-23.
 *   첫 점 앞('192')만으로 찾아 'to 192.0.2.99' 같은 **남의 포트**가 업링크로 붙었고, '10.…' 은 2자라 단서가 없어 자기 포트도 못 찾았다(재현).
 *  ① 단서 — 주소는 줄이지 않는다 · 이름은 그대로
 *  ② 설명 — 그 주소 전체일 때만(더 긴 주소 · 번호의 일부 · 자리 번호는 아니다) · IPv6 · 별칭으로 온 주소
 *  ③ LLDP — 이웃 이름이 같은 주소일 때만
 *  ④ 실제 라우트 — /hosts/:id/net-uplinks 에 남의 포트가 없다 · 앞자리가 같은 포트가 많아도 자기 포트가 상한에 밀려나지 않는다
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cpuRatio } from './_cpuRatio.js';

const DIR = process.env.CONFIG_DIR;
Object.assign(process.env, { DATA_SOURCE: 'live', AUTH_ENABLED: 'true' });
fs.writeFileSync(path.join(DIR, 'runtime.json'), JSON.stringify({ dataSource: 'live' }));
fs.writeFileSync(path.join(DIR, 'datacenters.json'), JSON.stringify({ datacenters: [{ id: 'corp-a', name: 'A' }], assign: { 'vc-a': 'corp-a' } }));
const closers = []; after(async () => { for (const c of closers.reverse()) await c(); });
const M = await import('../src/cvp/hostMatch.js');
const hit = (name, desc, x = {}) => M.matchUplinks([{ cvpId: 'c', key: 'd', port: 'Ethernet1', desc }], { name, ...x }).uplinks.length === 1;

test('① 단서 — 주소는 통째로 · 이름은 예전대로 짧게 · 2자 이름은 단서가 아니다', () => {
  const terms = (name) => { const t = M.hostMatchTerms({ name }); return [t.short, t.names]; };
  for (const a of ['192.0.2.10', '10.0.0.1', '2001:db8::10']) assert.deepEqual(terms(a), [a, [a]], a);
  assert.deepEqual(terms(' 2001:DB8::10 '), ['2001:db8::10', ['2001:db8::10']]);
  assert.deepEqual(terms('ESX01.corp.example'), ['esx01', ['esx01']]); assert.deepEqual(terms('db.corp.example'), ['db', []]); assert.deepEqual(terms(''), ['', []]);
  assert.deepEqual(M.hostMatchTerms({ name: '192.0.2.10', aliases: ['SVC1234', '198.51.100.7'] }).names, ['192.0.2.10', 'svc1234', '198.51.100.7']);
});

test('② 포트 설명 — 그 주소 전체일 때만', () => {
  const yes = ['to 192.0.2.10', '192.0.2.10', 'ESX 192.0.2.10 vmnic0', 'to-192.0.2.10', 'esx_192.0.2.10_mgmt', '(192.0.2.10)', '192.0.2.10/24', '192.0.2.10:443', 'uplink 192.0.2.10.', 'mgmt=192.0.2.10,vlan 10', 'to 192-0-2-10', 'srv-192-0-2-10-vmnic1', 'to_192_0_2_10', '192.0.2.99 / 192.0.2.10', '192.0.2.10.vmnic0', 'VLAN10.192.0.2.10', 'esx01-192.0.2.10', '192.0.2.10-vmnic1', '192.0.2.10 - 2F',
    '2026.12.23 - 192.0.2.10', '192.0.2.10 - 2026.12.23', 'R3.12.5 - 192.0.2.10', 'EOS 4.28.3 - 192.0.2.10', '192.0.2.10 - 25.6T', '192.0.2.10 - 3.2 rack', '198.51.100.1 - 192.0.2.10', '192.0.2.10 - 198.51.100.1', '198.51.100.1-192.0.2.10', '255.255.255.255 - 192.0.2.10', '192.0.2.10-198.51.100.1', '192.0.2.10~198.51.100.1', '192.0.2.10 ~ 198.51.100.1', '192.0.2.10-2026.12.23', '192.0.2.10-25.6T', '192.0.2.10-4.28.3', '192.0.2.10-2026', '192.0.2.10 - 20'];   // 뒤의 둘째 줄 = 이은 것이 같은 대역의 주소가 아니다(날짜 · 판 번호 · 용량 · 다른 끝의 주소)
  const no = ['to 192.0.2.99', 'to 192.0.2.100', 'to 192.0.2.1', 'to 1192.0.2.10', '192', '192.0.2', 'vlan 192 port 10', '10.192.0.2', '1.192.0.2.10', '192.0.2.10.5', 'port 192/0/2/10', '192 0 2 10', '192.0-2.10', 'rack-192-0-2-10-b', 'a-192-0-2-10', '192-0-2-10-5', '', 'to 198.51.100.10', '192.0.2.10-20', '192.0.2.10-20.', '192.0.2.10-10G', '192.0.2.10-200', '192.0.2.10~20', '192.0.2.10 ~ 20', '192.0.2.10 ~ 200', '192.0.2.5-192.0.2.10', '192.0.2.5 ~ 192.0.2.10', '192.0.2.10 - 192.0.2.20', '192.0.2.10-192.0.2.20', '192.0.2.10 ~ 192.0.2.20', '192.0.2.199 - 192.0.2.10', 'vlan 10 192.0.2.5 - 192.0.2.10'];
  for (const d of yes) assert.equal(hit('192.0.2.10', d), true, d); for (const d of no) assert.equal(hit('192.0.2.10', d), false, d);
  assert.equal(hit('10.0.0.1', 'to 10.0.0.1'), true, '예전에는 2자라 자기 포트도 못 찾았다'); assert.equal(hit('10.0.0.1', 'xe 10/0/0/1'), false, '인터페이스 자리'); assert.equal(hit('10.0.0.1', '10.0.0.10'), false);
  for (const d of ['rack 10-0-0-1', 'port 10-0-0-1', 'to 10_0_0_1']) assert.equal(hit('10.0.0.1', d), false, `자리 번호와 구별되지 않는 표기 — ${d}`); assert.equal(hit('10.0.0.100', 'to 10-0-0-100'), true);
  for (const d of ['to 2001:db8::10', '[2001:DB8::10] vmnic0', '2001:db8::10, mgmt', '2001:db8::10: uplink', '2001:db8::10.', 'mgmt:2001:db8::10', 'IP:2001:db8::10', '2001:db8::10:vmnic0', '2001:db8::10.vmnic0', '2001:db8::10:eth0']) assert.equal(hit('2001:db8::10', d), true, d);
  for (const d of ['to 2001:db8::1', 'to 2001:db8::100', 'to 2001:db8:10::', '2001:db8::10:5', '2001:db8::10::', 'x2001:db8::10', '2001 db8 10', '12001:db8::10', '2001:db8::10a', '2001:db8::10:beef', '2001:db8::10.5', 'fe80:2001:db8::10', '::2001:db8::10', '5.2001:db8::10']) assert.equal(hit('2001:db8::10', d), false, d);
  assert.equal(M.descHasName('to 2001:db8::10', ' 2001:DB8::10 '), true, '넘긴 이름의 대소문자 · 앞뒤 빈칸은 가르지 않는다');
  // 별칭(물리 서버의 OS 접속 주소)도 같은 규칙 · 이름 단서는 그대로
  const bm = { aliases: ['SVC1234', '192.0.2.10'] }; assert.equal(hit('db01.corp.example', '192.0.2.10 eno1', bm), true); assert.equal(hit('db01.corp.example', '192.0.2.100 eno1', bm), false); assert.equal(hit('db01.corp.example', '2026.12.23 - 192.0.2.10', bm), true); assert.equal(hit('100.64.200.100', '100.64.200.250 - 100.64.200.100'), false, '가장 긴 꼴의 범위도 본다'); assert.equal(hit('db01.corp.example', 'svc1234', bm), true); assert.equal(hit('db01.corp.example', 'db01-eno1', bm), true);
  // NIC MAC 이 적혀 있으면 이름과 무관하게 맞는다(예전 그대로)
  assert.equal(hit('192.0.2.10', 'host 0050.56aa.bbcc', { nics: [{ device: 'vmnic0', mac: '00:50:56:aa:bb:cc' }] }), true);
});

test('② 긴 설명 — 길이에 비례 · 1,024자에서 낱말 가운데가 잘려도 다른 주소로 읽지 않는다', () => {
  const near = { '192.0.2.10': '192.0.2.100 ', '2001:db8::10': '2001:db8::100 ', '2001:db8::11': '2001:db8::1' };   // 끝까지 헛맞는 글
  for (const [a, w] of Object.entries(near)) { const r = cpuRatio((n) => M.descHasName(w.repeat(n).slice(0, n * 12), a), 10, 80, 250); assert.equal(r.over, false, `${a} ${r.text}`); }
  for (const a of ['192.0.2.10', '2001:db8::10', 'esx01']) {
    const at = (end, tail) => `${'x'.repeat(end - a.length - 1)} ${a}${tail}`;   // a 의 끝이 end 번째 글자
    assert.equal(M.descHasName(at(1024, '0'), a), false, `잘린 낱말 — ${a}`); assert.equal(M.descHasName(at(1000, ` end${' y'.repeat(50)}`), a), true, a); assert.equal(M.descHasName(at(1024, ''), a), true, `딱 상한 — ${a}`);
  }
});

test('③ LLDP — 이웃 이름이 같은 주소일 때만 · 짧은 이름이 겹친 것으로 보지 않는다', () => {
  const row = (sysName, x = {}) => ({ agent: '', cvpId: 'c', key: sysName, port: 'Ethernet1', sysName, sysLc: sysName.toLowerCase(), sysShort: sysName.toLowerCase().split('.')[0], portId: 'vmnic0', ...x });
  const l2 = (name, rows, x) => M.matchL2({ host: { name, nics: [] }, lldpRows: rows, ...x }).uplinks.map((u) => u.key);
  assert.deepEqual(l2('192.0.2.10', [row('192.0.2.10'), row('192.0.2.99'), row('192'), row('esx01')]), ['192.0.2.10']);
  assert.deepEqual(l2('192.0.2.10', [row('192.0.2.10')], { shortAmbiguous: true }), ['192.0.2.10']);
  assert.deepEqual(l2('esx01.a.example', [row('esx01.a.example'), row('esx01'), row('esx01.b.example')]), ['esx01.a.example', 'esx01'], '이름은 예전 그대로');
});

test('④ 실제 라우트 — 남의 포트가 없고 자기 포트는 있다', async () => {
  const cdb = await import('../src/cvp/db.js'); if (!(await cdb.available())) return;
  const cvpId = (await import('../src/cvp/registry.js')).saveServer({ name: 'CVP-A', host: 'https://203.0.113.5', authMode: 'token', token: 't', agent: '', datacenterId: 'corp-a' }).id;
  const ts = Date.now() - 60_000; const port = (n, desc) => ({ name: `Ethernet${n}`, desc, oper: 'up', admin: 'up', speedBps: 25e9, inBps: 1e6, outBps: 1e6 });
  const many = Array.from({ length: 230 }, (_, i) => port(i + 1, `to 192.0.${3 + (i % 5)}.${1 + (i % 250)}`));   // 앞자리만 같은 포트 230개(SN1) · 그 주소로 시작하는 긴 주소 210개(SN0) — 둘 다 조회 상한(200)을 넘는다
  await cdb.saveDevices({ cvpId, devices: [{ key: 'SN1', ts, hostname: 'leaf1', ports: many }, { key: 'SN0', ts, hostname: 'leaf0', ports: Array.from({ length: 210 }, (_, i) => port(i + 1, `to 192.0.2.10${i % 10}`)) }, { key: 'SN2', ts, hostname: 'leaf2', ports: [port(1, 'to 192.0.2.10'), port(2, 'to 192.0.2.100'), port(3, ''), port(4, 'srv_192-0-2-10_vmnic2'), port(5, 'to_192_0_2_10')] }] });
  await cdb.saveL2('', cvpId, [{ key: 'SN2', ts, lldp: [{ port: 'Ethernet3', idx: '1', sysName: '192.0.2.10', portId: 'vmnic1' }, { port: 'Ethernet2', idx: '1', sysName: '192.0.2.100', portId: 'vmnic1' }] }]);
  const { store } = await import('../src/store.js'); const R = await import('../src/routes/api/hostSan.js'); const express = (await import('express')).default; const prev = store.snapshot; closers.push(async () => { store.snapshot = prev; });
  store.snapshot = { source: 'live', generatedAt: new Date().toISOString(), vcenters: [{ id: 'vc-a', name: 'vc-a' }], hosts: [{ id: 'vc-a:h1', name: '192.0.2.10', vcenterId: 'vc-a', nics: [{ device: 'vmnic0', mac: '02:00:00:00:00:01' }] }], vms: [], datastores: [] };
  const app = express(); app.use((req, _res, next) => { req.user = { username: 'adm', role: 'admin' }; next(); }); const api = express.Router(); R.registerHostSan(api); app.use('/api', api);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); }); closers.push(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }));
  const j = await (await fetch(`http://127.0.0.1:${srv.address().port}/api/hosts/${encodeURIComponent('vc-a:h1')}/net-uplinks`)).json();
  assert.equal(j.ok, true); assert.deepEqual(j.uplinks.map((u) => [u.key, u.port, u.basis]).sort(), [['SN2', 'Ethernet1', 'desc-name'], ['SN2', 'Ethernet3', 'lldp'], ['SN2', 'Ethernet4', 'desc-name'], ['SN2', 'Ethernet5', 'desc-name']]); assert.equal(j.truncated, false); assert.equal(j.terms.short, '192.0.2.10', '화면이 찾은 말로 보여 주는 글');
});
