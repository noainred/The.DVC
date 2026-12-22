/**
 * v3.74 — 상시 폴링 응답(/vcenters · /overview)의 롤업 sites 에서 태그 인벤토리(tagInv)를 통째로 뺐다(서비스 인벤토리 8차 보강 후속).
 *   근거(목 20 vCenter · 5,991 VM 실측): /vcenters 476,434B(gzip 64,608B) 중 tagInv 396,888B(83%) — App 60초 · vCenter 화면 15초 · /overview 15초로 사용자마다 받았다.
 *   sites 의 tagInv 소비처는 0건(웹 · 공개 API 투사 · /platform/summary · 엣지 · pyportal 전수). 판정은 원본 snap.vcenters[].tagInv 에서 읽는다.
 *  ① 실제 /vcenters · /overview 핸들러(목 스냅샷 — 태그를 싣는다) — 응답의 어느 vCenter 에도 tagInv 키가 없다 · 원본 스냅샷에는 그대로 있다
 *  ② 범위 계정(/overview 는 scopedRollups 로 다시 계산) — 같은 규칙
 *  ③ 원본 판정 소비처는 여전히 태그를 읽는다(태그 점검 vm-tags — 스냅샷 vc.tagInv)
 *  실제 라우터 핸들러를 부르는 꼴은 scopeSig3232 를 본떴다.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rollupTagInv3740-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DATA_DIR: DIR, IDRAC_DB_DIR: DIR, DATA_SOURCE: 'mock', AUTH_ENABLED: 'true' });
after(() => {
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ }
  process.once('exit', () => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 종료 중 */ } });
});

const { store } = await import('../src/store.js');
const routes = new Map();
const reg = { get: (p, ...h) => routes.set(`GET ${p}`, h.at(-1)), post() {}, put() {}, patch() {}, delete() {}, use() {} };
for (const [fn, p] of [['registerVcTools', '../src/routes/api/vcTools.js'], ['registerOverviewNsx', '../src/routes/api/overviewNsx.js'],
  ['registerVmTags', '../src/routes/api/vmTags.js']]) (await import(p))[fn](reg);

async function call(key, user, { query = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; }, getHeader(k) { return this.headers[String(k).toLowerCase()]; },
    set(k, v) { if (k && typeof k === 'object') { for (const [a, b] of Object.entries(k)) this.headers[a.toLowerCase()] = b; } else this.headers[String(k).toLowerCase()] = v; return this; },
    end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; }, type() { return this; } };
  const p = key.replace(/^\w+ /, '');
  await routes.get(key)({ user, query, params: {}, body: {}, ip: '127.0.0.1', headers: {}, get: () => undefined, path: p, originalUrl: `/api${p}?u=${user.username}` }, res);
  if (typeof res.body === 'string') res.body = JSON.parse(res.body);
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const scoped = (vcs) => ({ username: `s-${vcs.join('-')}`, role: 'viewer', scope: { vcenters: vcs, regions: [], writeVcenters: [] } });

let snap;
before(async () => {
  await store.refresh({ force: true });
  snap = store.get();
});

const tagged = () => (snap.vcenters || []).filter((v) => v?.tagInv && typeof v.tagInv === 'object');
// 응답 vCenter 는 '원본에서 tagInv 만 빼고 metrics 를 더한 것' 과 값까지 같아야 한다(JSON 왕복 — 응답에 실리는 모양으로 비교).
//   반증(v3.74.0) M8 · M9: 다른 칸(clusterCfg · licenses · solutions)까지 빼거나 tagInv 를 다른 이름으로 다시 실어도 예전 단언(이름 · 상태 · 위치 · metrics)은 통과했다.
const J = (o) => JSON.parse(JSON.stringify(o));
function assertSiteIsOriginalMinusTagInv(s, where) {
  const vc = (snap.vcenters || []).find((v) => v?.id === s.id);
  assert.ok(vc, `${where} ${s.id}: 원본 vCenter 가 있다`);
  const { metrics: _m, ...siteRest } = J(s);
  const { tagInv: _t, vmFolders: _f, ...vcRest } = J(vc);   // vmFolders = 서비스 인벤토리의 폴더 목록(같은 까닭으로 상시 폴링 응답에 싣지 않는다)
  assert.equal(Object.hasOwn(s, 'vmFolders'), false, `${where} ${s.id}: vmFolders 가 실렸다`);
  assert.deepEqual(siteRest, vcRest, `${where} ${s.id}: tagInv · vmFolders 말고는 원본과 같은 칸 · 같은 값이어야 한다`);
}

test('전제: 목 스냅샷이 태그 인벤토리를 싣는다(아니면 아래 시험이 빈 검사가 된다)', () => {
  assert.ok((snap.vcenters || []).length >= 2, '목 vCenter 가 있다');
  assert.ok(tagged().length >= 2, '원본 snap.vcenters[].tagInv 가 있다');
  assert.ok((snap.vcenters || []).filter((v) => v?.vmFolders?.list?.length).length >= 2, '원본 snap.vcenters[].vmFolders 가 있다');
});

test('① /vcenters · /overview(전체 범위) — 응답 vCenter 에 tagInv 키가 없고 원본 스냅샷에는 그대로 있다', async () => {
  const before0 = new Map(tagged().map((v) => [v.id, v.tagInv]));
  const vcs = await call('GET /vcenters', ADMIN);
  assert.equal(vcs.statusCode, 200);
  assert.ok(Array.isArray(vcs.body) && vcs.body.length === snap.vcenters.length, '/vcenters 는 전 vCenter 목록');
  for (const s of vcs.body) {
    assert.equal(Object.hasOwn(s, 'tagInv'), false, `/vcenters ${s.id}: tagInv 가 실렸다`);
    assert.ok(s.metrics && typeof s.metrics === 'object', `/vcenters ${s.id}: metrics 는 그대로`);
    assert.equal(typeof s.name, 'string');
    assertSiteIsOriginalMinusTagInv(s, '/vcenters');
  }
  assert.ok(vcs.body.some((s) => s.clusterCfg && s.licenses && s.solutions), '목 데이터가 다른 큰 칸(clusterCfg · licenses · solutions)도 싣는다 — 위 대조가 빈 검사가 아니다');
  assert.equal(JSON.stringify(vcs.body).includes('"tagInv"'), false, '/vcenters 본문 어디에도 tagInv 가 없다');

  const ov = await call('GET /overview', ADMIN);
  assert.equal(ov.statusCode, 200);
  assert.ok(Array.isArray(ov.body.sites) && ov.body.sites.length === snap.vcenters.length);
  for (const s of ov.body.sites) { assert.equal(Object.hasOwn(s, 'tagInv'), false, `/overview ${s.id}: tagInv 가 실렸다`); assertSiteIsOriginalMinusTagInv(s, '/overview'); }
  assert.equal(JSON.stringify(ov.body).includes('"tagInv"'), false, '/overview 본문 어디에도 tagInv 가 없다');
  assert.ok(ov.body.global && Array.isArray(ov.body.byRegion), 'global · byRegion 은 그대로');

  for (const v of snap.vcenters) if (before0.has(v.id)) assert.equal(v.tagInv, before0.get(v.id), `${v.id}: 판정용 원본 tagInv 는 같은 객체 그대로`);
  for (const v of snap.vcenters) assert.equal(Object.hasOwn(v, 'metrics'), false, `${v.id}: 원본 vCenter 에 metrics 를 붙이지 않는다`);
});

test('② 범위 계정 — /overview 는 scopedRollups 로 다시 계산해도 tagInv 가 없다 · /vcenters 는 허용 vCenter 만', async () => {
  const ids = tagged().slice(0, 2).map((v) => v.id);
  const u = scoped(ids);
  const vcs = await call('GET /vcenters', u);
  assert.deepEqual(vcs.body.map((s) => s.id).sort(), [...ids].sort());
  for (const s of vcs.body) { assert.equal(Object.hasOwn(s, 'tagInv'), false); assertSiteIsOriginalMinusTagInv(s, '범위 /vcenters'); }
  const ov = await call('GET /overview', u);
  assert.equal(ov.body.scoped, true, '범위 롤업 경로를 탔다');
  assert.deepEqual(ov.body.sites.map((s) => s.id).sort(), [...ids].sort());
  for (const s of ov.body.sites) { assert.equal(Object.hasOwn(s, 'tagInv'), false); assertSiteIsOriginalMinusTagInv(s, '범위 /overview'); }
});

test('③ 원본 판정 소비처(태그 점검 /tools/vm-tags)는 여전히 스냅샷의 태그를 읽는다', async () => {
  const r = await call('GET /tools/vm-tags', ADMIN);
  assert.equal(r.statusCode, 200);
  const rows = r.body?.vcenters || [];
  const ids = new Set(tagged().map((v) => v.id));
  const seen = rows.filter((x) => ids.has(x.vcenterId));
  assert.ok(seen.length >= 2, '태그를 가진 vCenter 가 태그 점검에 나온다');
  assert.ok(seen.some((x) => Number(x.tags) > 0 || Number(x.categories) > 0), '태그 · 범주 수를 읽었다(빈 값이 아니다)');
});
