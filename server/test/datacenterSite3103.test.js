import './_isolateConfig.js';
// 결정 D4(2026-12-19 — 사용자 결정 '법인과 데이터센터를 다른 단계로 나눔' · 데이터센터 목록은 랙 실장도 사이트로 통일):
//   vCenter → 물리 데이터센터(rack_site) 연결. 판정 코어 effectiveSiteOf · 저장 setVcenterSiteMany · 법인이 바뀌면 연결이 풀린다 ·
//   실제 관리자 라우터에 요청을 보내 게이트 · 검증 · 감사 줄을 본다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';

let S; let R; let adminRouter; let FILE; let AUDIT;
const FULL = { username: 'root', role: 'admin', scope: {} };
const SCOPED = { username: 'kr-admin', role: 'admin', scope: { vcenters: ['vc-a'] } };
let siteA1; let siteA2; let siteB1;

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

before(async () => {
  const { config } = await import('../src/config.js');
  FILE = path.join(config.configDir, 'datacenters.json');
  AUDIT = path.join(config.configDir, 'audit.ndjson');
  S = await import('../src/datacenter/store.js');
  R = await import('../src/rack/db.js');
  ({ adminRouter } = await import('../src/routes/admin.js'));
  assert.equal(S.addDatacenter({ id: 'kr', name: '한국' }).ok, true);
  assert.equal(S.addDatacenter({ id: 'pl', name: '폴란드' }).ok, true);
  assert.equal(S.setVcenterDatacenterMany([['vc-a', 'kr'], ['vc-b', 'kr'], ['vc-c', 'pl']]).ok, true);
  siteA1 = (await R.addSite({ corpId: 'kr', name: '가산', user: 't' })).id;
  siteA2 = (await R.addSite({ corpId: 'kr', name: '분당', user: 't' })).id;
  siteB1 = (await R.addSite({ corpId: 'pl', name: '바르샤바', user: 't' })).id;
});
after(() => { try { R?._closeForTest?.(); } catch { /* */ } });

test('effectiveSiteOf — 사이트가 있고 법인이 같을 때만', () => {
  const corp = new Map([['s1', 'kr'], ['s2', 'pl']]);
  const assign = { a: 'kr', b: 'kr', c: 'pl' };
  assert.equal(S.effectiveSiteOf('a', assign, { a: 's1' }, corp), 's1');
  assert.equal(S.effectiveSiteOf('b', assign, { b: 's2' }, corp), '', '다른 법인의 사이트');
  assert.equal(S.effectiveSiteOf('a', assign, { a: 'gone' }, corp), '', '지워진 사이트');
  assert.equal(S.effectiveSiteOf('z', assign, { z: 's1' }, corp), '', '법인 없는 vCenter');
  assert.equal(S.effectiveSiteOf('a', assign, {}, corp), '');
  assert.equal(S.effectiveSiteOf('constructor', assign, Object.create(null), corp), '', '프로토타입 이름');
  assert.equal(S.effectiveSiteOf('a', assign, { a: 's1' }, null), '', '사이트 목록을 못 받으면 없음');
});

test('저장 — 같은 법인 사이트만, 아니면 건너뛰고 개수를 밝힌다', () => {
  const corp = new Map([[siteA1, 'kr'], [siteA2, 'kr'], [siteB1, 'pl']]);
  const r = S.setVcenterSiteMany([
    { vcenterId: 'vc-a', siteId: siteA1 },
    { vcenterId: 'vc-b', siteId: siteB1 },          // 법인 다름
    { vcenterId: 'vc-x', siteId: siteA1 },          // 법인 없음
    { vcenterId: 'vc-c', siteId: 'nope' },          // 없는 사이트
    ['vc-a', siteA2], { vcenterId: 5 },             // 모양 틀림
  ], corp);
  assert.deepEqual(r, { ok: true, changed: 1, applied: [['vc-a', siteA1]], malformed: 2, unknownSite: 1, noCorp: 1, corpMismatch: 1 });
  assert.equal(S.getVcenterSiteAssign()['vc-a'], siteA1);
  const onDisk = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  assert.equal(onDisk.siteAssign['vc-a'], siteA1, '파일에 남는다');
  assert.equal(S.setVcenterSiteMany([{ vcenterId: 'vc-a', siteId: '' }], corp).changed, 1, '빈 값은 해제');
  assert.equal(S.getVcenterSiteAssign()['vc-a'], undefined);
});

test('법인을 바꾸거나 법인을 지우면 데이터센터 연결이 풀린다 — 다른 저장(순서 · 법인 수정)은 연결을 지우지 않는다', () => {
  const corp = new Map([[siteA1, 'kr'], [siteA2, 'kr'], [siteB1, 'pl']]);
  S.setVcenterSiteMany([{ vcenterId: 'vc-a', siteId: siteA1 }, { vcenterId: 'vc-b', siteId: siteA2 }, { vcenterId: 'vc-c', siteId: siteB1 }], corp);
  S.updateDatacenter('kr', { name: '한국 법인' });
  S.saveDatacenterOrder(['pl', 'kr']);
  assert.equal(S.getVcenterSiteAssign()['vc-a'], siteA1, '법인 수정 · 순서 저장은 연결을 지우지 않는다');
  S.setVcenterDatacenterMany([['vc-a', 'pl']]);
  assert.equal(S.getVcenterSiteAssign()['vc-a'], undefined, '법인이 바뀌면 옛 법인 사이트 연결을 지운다');
  assert.equal(S.getVcenterSiteAssign()['vc-b'], siteA2, '다른 vCenter 는 그대로');
  S.setVcenterDatacenter('vc-b', 'kr');
  assert.equal(S.getVcenterSiteAssign()['vc-b'], siteA2, '같은 법인으로 다시 저장하면 그대로');
  S.setVcenterDatacenter('vc-b', 'pl');
  assert.equal(S.getVcenterSiteAssign()['vc-b'], undefined, '단건 저장으로 법인을 바꿔도 연결을 지운다');
  S.setVcenterDatacenter('vc-b', 'kr');
  S.setVcenterSiteMany([{ vcenterId: 'vc-b', siteId: siteA2 }], corp);
  S.addDatacenter({ id: 'tmp', name: '임시' });
  S.setVcenterDatacenterMany([['vc-t', 'tmp']]);
  S.removeDatacenter('pl');
  const sa = S.getVcenterSiteAssign();
  assert.equal(sa['vc-c'], undefined, '지운 법인의 vCenter 연결도 지운다');
  assert.equal(sa['vc-b'], siteA2, '다른 법인 연결은 남는다');
  S.addDatacenter({ id: 'pl', name: '폴란드' });
  S.setVcenterDatacenterMany([['vc-c', 'pl'], ['vc-a', 'kr']]);
});

test('라우트 — 전체 범위 관리자만 · 원장 사이트로 검증 · 유효/풀린 연결을 나눠 보여 주고 · 감사 줄을 남긴다', async () => {
  const put = await call(FULL, 'PUT', '/datacenters/site-assign', { entries: [{ vcenterId: 'vc-a', siteId: siteA2 }, { vcenterId: 'vc-c', siteId: siteA1 }] });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.deepEqual({ changed: put.body.changed, corpMismatch: put.body.corpMismatch }, { changed: 1, corpMismatch: 1 });
  const lines = fs.readFileSync(AUDIT, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  // v3.111 결정 D6: vCenter 마다 한 줄 · 전 → 후 값(예전 한 줄 요약은 20건에서 잘렸다) + 건너뛴 원소는 따로 한 줄 · 한 묶음 번호.
  const al = lines.filter((e) => e.action === 'vCenter→데이터센터 연결');
  assert.equal(al.length, 1, '실제로 바꾼 vCenter 만(요청 원소를 연결로 적지 않는다)');
  assert.equal(al[0].target, 'vc-a');
  assert.match(al[0].detail, new RegExp(` → 분당\\[${siteA2}\\]$`));
  assert.equal(al[0].after, JSON.stringify({ site: `분당[${siteA2}]` }), '후 값 칸');
  const sk = lines.find((e) => e.action === 'vCenter→데이터센터 연결 건너뜀');
  assert.ok(sk && sk.detail === 'corpMismatch 1', '건너뛴 수');
  assert.ok(al[0].batch && al[0].batch === sk.batch, '한 요청의 줄은 한 묶음 번호');

  const get = await call(FULL, 'GET', '/datacenters/sites');
  assert.equal(get.status, 200);
  assert.ok(get.body.sites.some((x) => x.id === siteA1 && x.corpId === 'kr' && x.name === '가산'));
  assert.equal(get.body.siteAssign['vc-a'], siteA2);

  // 사이트의 법인과 어긋난 저장값(손으로 고친 파일 · 옛 판)은 유효 목록이 아니라 '풀림' 으로
  const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  raw.siteAssign['vc-c'] = siteA1;
  fs.writeFileSync(FILE, JSON.stringify(raw));
  const get2 = await call(FULL, 'GET', '/datacenters/sites');
  assert.equal(get2.body.siteAssign['vc-c'], undefined);
  assert.equal(get2.body.stale['vc-c'], siteA1);

  for (const [m, u] of [['GET', '/datacenters/sites'], ['PUT', '/datacenters/site-assign']]) {
    const r = await call(SCOPED, m, u, m === 'PUT' ? { entries: [{ vcenterId: 'vc-a', siteId: siteA1 }] } : undefined);
    assert.equal(r.status, 403, `범위 계정 ${m} ${u}`);
  }
  assert.equal((await call(FULL, 'PUT', '/datacenters/site-assign', { entries: [] })).status, 400);
  assert.equal((await call(FULL, 'PUT', '/datacenters/site-assign', { entries: [1, 'x'] })).status, 400);
  assert.equal((await call({ username: 'op', role: 'operator', scope: {} }, 'GET', '/datacenters/sites')).status, 403, '관리자만');
  // 반증 1: 데모 계정(관리자 역할 · 범위 없음)에는 사이트 이름 원문을 주지 않는다
  const demo = await call({ username: 'thedvcdemp', role: 'admin', demoGuest: true, scope: {} }, 'GET', '/datacenters/sites');
  assert.equal(demo.status, 403, JSON.stringify(demo.body));
  assert.ok(!JSON.stringify(demo.body).includes('가산'));
});

test('법인 id 대소문자가 섞여도 같은 법인 — 손으로 고친 대문자 할당(반증 6)', () => {
  const corp = new Map([['s1', 'KR']]);
  assert.equal(S.effectiveSiteOf('a', { a: 'kr' }, { a: 's1' }, corp), 's1');
  assert.equal(S.sameCorp('', ''), false);
});

test('라우트 — 원장을 못 열면 503(빈 목록 아님) · 저장도 하지 않는다', async () => {
  R._closeForTest();
  const { config } = await import('../src/config.js');
  const dbFile = fs.readdirSync(config.configDir).find((n) => /rack.*\.db$/.test(n));
  assert.ok(dbFile, '랙 원장 파일');
  const p = path.join(config.configDir, dbFile);
  const keep = fs.readFileSync(p);
  fs.writeFileSync(p, 'not a sqlite file');
  try {
    const before = fs.readFileSync(FILE, 'utf8');
    const g = await call(FULL, 'GET', '/datacenters/sites');
    assert.equal(g.status, 503, JSON.stringify(g.body));
    assert.equal(g.body.code, 'rackUnreadable', '지속 503 표지(화면이 같은 요청을 되풀이하지 않는다)');
    const u = await call(FULL, 'PUT', '/datacenters/site-assign', { entries: [{ vcenterId: 'vc-a', siteId: '' }] });
    assert.equal(u.status, 503);
    assert.equal(fs.readFileSync(FILE, 'utf8'), before, '파일을 바꾸지 않았다');
  } finally { R._closeForTest(); fs.writeFileSync(p, keep); }
});
