import './_isolateConfig.js';
// 결정 D4 2단계(2026-12-19): 장비(스토리지 · SAN 스위치 · PDU) → 물리 데이터센터(랙 실장도 사이트) 연결.
//   판정 코어 effectiveDeviceSiteOf · 저장 setDeviceSiteMany(장비는 등록부에 있어야 · 사이트 법인 = 장비 법인 · 지운 장비 정리) ·
//   법인 삭제가 장비 연결을 잃지 않음 · 실제 관리자 라우터의 게이트 · 감사 전후 값 · 등록부 못 읽음이면 정리하지 않음.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

let S; let R; let RS; let RP; let adminRouter; let config; let AUDIT;
const FULL = { username: 'root', role: 'admin', scope: {} };
const SCOPED = { username: 'kr-admin', role: 'admin', scope: { vcenters: ['vc-a'] } };
const DEMO = { username: 'demo', role: 'admin', scope: {}, demoGuest: true };
let kr1; let kr2; let pl1;

async function call(user, method, url, body) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api/admin', adminRouter);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/admin${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally { srv.close(); }
}
const write = (name, obj) => fs.writeFileSync(path.join(config.configDir, name), JSON.stringify(obj));
const auditLines = () => (fs.existsSync(AUDIT) ? fs.readFileSync(AUDIT, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
function seedDevices() {
  write('storage-devices.json', { version: 1, devices: [
    { id: 'st-1', type: 'isilon', name: 'isi-kr', host: '10.0.0.1', username: 'u', password: 'p', datacenterId: 'kr' },
    { id: 'st-2', type: 'isilon', name: 'isi-nocorp', host: '10.0.0.2', username: 'u', password: 'p', datacenterId: '' },
  ] });
  write('pdu-devices.json', { devices: [{ id: 'pdu-1', name: 'pdu-pl', host: '10.0.2.1', username: 'u', password: 'p', datacenterId: 'PL' }] });
  write('sanswitch-devices.json', { version: 1, devices: [] });
  RS._resetForTest(); RP._resetForTest();
}

before(async () => {
  ({ config } = await import('../src/config.js'));
  AUDIT = path.join(config.configDir, 'audit.ndjson');
  S = await import('../src/datacenter/store.js');
  R = await import('../src/rack/db.js');
  RS = await import('../src/storage/registry.js');
  RP = await import('../src/pdu/registry.js');
  ({ adminRouter } = await import('../src/routes/admin.js'));
  assert.equal(S.addDatacenter({ id: 'kr', name: '한국' }).ok, true);
  assert.equal(S.addDatacenter({ id: 'pl', name: '폴란드' }).ok, true);
  kr1 = (await R.addSite({ corpId: 'kr', name: '가산', user: 't' })).id;
  kr2 = (await R.addSite({ corpId: 'kr', name: '분당', user: 't' })).id;
  pl1 = (await R.addSite({ corpId: 'pl', name: '바르샤바', user: 't' })).id;
});
after(() => { try { R?._closeForTest?.(); } catch { /* */ } });

test('deviceSiteKey · effectiveDeviceSiteOf — 종류 · 사이트 존재 · 법인 일치(대소문자 무시)', () => {
  assert.equal(S.deviceSiteKey('storage', ' st-1 '), 'storage:st-1');
  assert.equal(S.deviceSiteKey('veeam', 'x'), '', '대상 종류가 아니다');
  assert.equal(S.deviceSiteKey('storage', ''), '');
  assert.equal(S.deviceSiteKey('__proto__', 'x'), '');
  const corp = new Map([['s1', 'kr'], ['s2', 'pl']]);
  const m = Object.assign(Object.create(null), { 'storage:a': 's1', 'storage:b': 's2', 'storage:c': 'gone' });
  assert.equal(S.effectiveDeviceSiteOf('storage:a', 'KR', m, corp), 's1');
  assert.equal(S.effectiveDeviceSiteOf('storage:b', 'kr', m, corp), '', '다른 법인');
  assert.equal(S.effectiveDeviceSiteOf('storage:c', 'kr', m, corp), '', '지워진 사이트');
  assert.equal(S.effectiveDeviceSiteOf('storage:a', '', m, corp), '', '법인 없는 장비');
  assert.equal(S.effectiveDeviceSiteOf('storage:a', 'kr', m, null), '');
  assert.equal(S.effectiveDeviceSiteOf('toString', 'kr', m, corp), '');
});

test('setDeviceSiteMany — 등록부에 있는 장비 · 그 법인의 사이트만 · 지운 장비 정리(complete 일 때만)', () => {
  const siteCorp = new Map([[kr1, 'kr'], [kr2, 'kr'], [pl1, 'pl']]);
  const deviceCorp = new Map([['storage:st-1', 'kr'], ['storage:st-2', ''], ['pdu:pdu-1', 'PL']]);
  const r = S.setDeviceSiteMany([
    { kind: 'storage', id: 'st-1', siteId: kr1 },
    { kind: 'pdu', id: 'pdu-1', siteId: kr1 },          // 법인 다름
    { kind: 'storage', id: 'st-2', siteId: kr1 },       // 법인 없음
    { kind: 'storage', id: 'ghost', siteId: kr1 },      // 등록부에 없음
    { kind: 'storage', id: 'st-1x', siteId: 'nope' },   // 없는 장비가 먼저 걸린다
    { kind: 'veeam', id: 'v', siteId: kr1 },            // 형식(종류)
    { kind: 'pdu', id: 'pdu-1', siteId: pl1 },
  ], { deviceCorp, siteCorp });
  assert.equal(r.ok, true);
  assert.equal(r.changed, 2);
  assert.equal(r.corpMismatch, 1);
  assert.equal(r.noCorp, 1);
  assert.equal(r.unknownDevice, 2);
  assert.equal(r.malformed, 1);
  assert.deepEqual(S.getDeviceSiteAssign()['storage:st-1'], kr1);
  // 지운 장비의 옛 연결: complete=false 면 남기고 true 면 지운다
  const less = new Map([['storage:st-1', 'kr']]);
  const keep = S.setDeviceSiteMany([{ kind: 'storage', id: 'st-1', siteId: kr2 }], { deviceCorp: less, siteCorp });
  assert.equal(keep.pruned, undefined);
  assert.equal(S.getDeviceSiteAssign()['pdu:pdu-1'], pl1);
  const pr = S.setDeviceSiteMany([{ kind: 'storage', id: 'st-1', siteId: kr2 }], { deviceCorp: less, siteCorp, complete: true });
  assert.equal(pr.pruned, 1);
  assert.equal(S.getDeviceSiteAssign()['pdu:pdu-1'], undefined);
});

test('법인 삭제 · vCenter 할당 저장이 장비 연결을 잃지 않는다', () => {
  const siteCorp = new Map([[kr1, 'kr']]);
  S.setDeviceSiteMany([{ kind: 'storage', id: 'st-1', siteId: kr1 }], { deviceCorp: new Map([['storage:st-1', 'kr']]), siteCorp });
  assert.equal(S.addDatacenter({ id: 'tmp', name: '임시' }).ok, true);
  assert.equal(S.removeDatacenter('tmp').ok, true);
  assert.equal(S.setVcenterDatacenterMany([['vc-z', 'kr']]).ok, true);
  assert.equal(S.getDeviceSiteAssign()['storage:st-1'], kr1);
});

test('라우트 — 게이트(범위 · 데모) · 목록 · 저장 · 감사 전후 값', async () => {
  seedDevices();
  assert.equal((await call(SCOPED, 'GET', '/datacenters/device-sites')).status, 403);
  const d = await call(DEMO, 'GET', '/datacenters/device-sites');
  assert.equal(d.status, 403);
  assert.ok(!JSON.stringify(d.body).includes('isi-kr'));
  assert.equal((await call(DEMO, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: kr2 }] })).status, 403);
  assert.equal((await call(SCOPED, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: kr2 }] })).status, 403);

  const g = await call(FULL, 'GET', '/datacenters/device-sites');
  assert.equal(g.body.isEdge, false, '중앙 포탈 — 등록 폼의 데이터센터 칸은 엣지에서는 고르지 않는다(v3.119 반증 2)');
  assert.equal(g.status, 200);
  assert.equal(g.body.devices.length, 3);
  assert.ok(!JSON.stringify(g.body).includes('"password"'), '비밀 칸 없음');
  assert.equal(g.body.siteAssign['storage:st-1'], kr1, '앞 시험에서 저장한 값');

  const before = auditLines().length;
  const r = await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: kr2 }, { kind: 'pdu', id: 'pdu-1', siteId: pl1 }, { kind: 'pdu', id: 'pdu-1', siteId: kr1 }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.changed, 2);
  assert.equal(r.body.corpMismatch, 1);
  const lines = auditLines().slice(before);
  const st = lines.find((l) => l.action === '장비→데이터센터 연결' && l.target.includes('[storage:st-1]'));
  assert.equal(st.detail, `가산[${kr1}] → 분당[${kr2}]`, '전후 값 — 이름[id]');
  assert.match(st.target, /^isi-kr /);
  assert.ok(lines.some((l) => l.action === '장비→데이터센터 연결 건너뜀' && /corpMismatch 1/.test(l.detail)));
  assert.equal((await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [] })).status, 400);
  assert.equal((await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [1, 'x'] })).status, 400);
});

test('라우트 — 장비 법인이 바뀌면 연결이 풀림(stale) · 등록부를 못 읽으면 옛 연결을 정리하지 않는다', async () => {
  seedDevices();
  assert.equal((await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: kr1 }] })).status, 200);
  // 장비의 법인을 pl 로 바꾼다(등록 화면에서 바꾼 것과 같다)
  write('storage-devices.json', { version: 1, devices: [{ id: 'st-1', type: 'isilon', name: 'isi-kr', host: '10.0.0.1', username: 'u', password: 'p', datacenterId: 'pl' }] });
  RS._resetForTest();
  const g = await call(FULL, 'GET', '/datacenters/device-sites');
  assert.equal(g.body.siteAssign['storage:st-1'], undefined);
  assert.equal(g.body.stale['storage:st-1'], kr1);
  // PDU 등록부가 손상 → 그 종류는 unreadable · 저장해도 pdu 연결을 지우지 않는다
  seedDevices();
  assert.equal((await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'pdu', id: 'pdu-1', siteId: pl1 }] })).status, 200);
  fs.writeFileSync(path.join(config.configDir, 'pdu-devices.json'), '{ broken');
  RP._resetForTest();
  const g2 = await call(FULL, 'GET', '/datacenters/device-sites');
  assert.deepEqual(g2.body.unreadable.map((u) => u.kind), ['pdu']);
  const r = await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: kr2 }] });
  assert.equal(r.status, 200);
  assert.equal(r.body.pruned, undefined);
  assert.equal(S.getDeviceSiteAssign()['pdu:pdu-1'], pl1, '못 읽은 종류의 연결은 남긴다');
  seedDevices();
});

test('해제 · 정리 감사 · 지운 법인 · 못 읽음 503 · 저장 거절 409', async () => {
  seedDevices();
  assert.equal((await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: kr1 }] })).status, 200);
  // 해제(빈 siteId)
  const un = await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: '' }] });
  assert.equal(un.body.changed, 1);
  assert.equal(S.getDeviceSiteAssign()['storage:st-1'], undefined);
  // 정리 감사: 등록부에 없는 장비의 옛 연결은 키마다 줄
  S.setDeviceSiteMany([{ kind: 'storage', id: 'gone-1', siteId: kr1 }], { deviceCorp: new Map([['storage:gone-1', 'kr']]), siteCorp: new Map([[kr1, 'kr']]) });
  const before = auditLines().length;
  const p = await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: kr2 }] });
  assert.equal(p.body.pruned, 1);
  assert.equal(p.body.prunedKeys, undefined, '정리 키 목록은 응답에 싣지 않는다');
  const pl = auditLines().slice(before).find((l) => l.action === '장비→데이터센터 연결 정리(장비 없음)');
  assert.equal(pl.target, 'storage:gone-1');
  assert.equal(pl.detail, `가산[${kr1}] → (해제)`);
  // 지운 법인의 장비는 법인 없음 — 연결이 풀림
  assert.equal(S.addDatacenter({ id: 'tmpc', name: '임시' }).ok, true);
  const tmpSite = (await R.addSite({ corpId: 'tmpc', name: '임시DC', user: 't' })).id;
  write('storage-devices.json', { version: 1, devices: [{ id: 'st-1', type: 'isilon', name: 'isi-kr', host: '10.0.0.1', username: 'u', password: 'p', datacenterId: 'tmpc' }] });
  RS._resetForTest();
  assert.equal((await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: tmpSite }] })).body.changed, 1);
  assert.equal(S.removeDatacenter('tmpc').ok, true);
  const g = await call(FULL, 'GET', '/datacenters/device-sites');
  const dev = g.body.devices.find((x) => x.key === 'storage:st-1');
  assert.equal(dev.corp, '');
  assert.equal(dev.corpMissing, 'tmpc');
  assert.equal(g.body.siteAssign['storage:st-1'], undefined);
  assert.equal(g.body.stale['storage:st-1'], tmpSite);
  // datacenters.json 을 못 읽으면 조회 503 · 저장 409
  const f = path.join(config.configDir, 'datacenters.json');
  const saved = fs.readFileSync(f);
  fs.rmSync(f); fs.mkdirSync(f);
  S.resetDatacentersCacheForTest?.();
  try {
    const g2 = await call(FULL, 'GET', '/datacenters/device-sites');
    assert.equal(g2.status, 503);
    assert.equal(g2.body.code, 'settingsUnreadable');
    assert.equal((await call(FULL, 'GET', '/datacenters/sites')).status, 503);
    assert.equal((await call(FULL, 'PUT', '/datacenters/device-site-assign', { entries: [{ kind: 'storage', id: 'st-1', siteId: '' }] })).status, 409);
  } finally { fs.rmSync(f, { recursive: true, force: true }); fs.writeFileSync(f, saved); }
  seedDevices();
});
