// 서비스 인벤토리 시안 충실(v3.114 — 사용자 '28건 모두 시안대로' · 서버 2곳 추가 승인): KPI '영향 호스트'(법인 단위 중복 없는 호스트 수) ·
//   판 '구성원 CSV'(CSV ?service=). 구현 기록 docs/design/svc-inventory-simplify/README.md §6.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP_DIRS = [];
const tmpDir = (prefix) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); TMP_DIRS.push(d); return d; };
const rmTmpDirs = () => { for (const d of TMP_DIRS) { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 늦게 flush 되는 기록기와의 경합 — exit 에서 한 번 더 */ } } };
after(() => { rmTmpDirs(); process.once('exit', () => { try { rmTmpDirs(); } catch { /* 종료 중 */ } }); });

const tmp = tmpDir('svcinv-f3114-');
process.env.CONFIG_DIR = tmp;

const { buildInventory } = await import('../src/servicemap/build.js');
const { autoResolve, buildIndex, FOLDER_INPUT_MAX } = await import('../src/servicemap/resolve.js');
const sm = await import('../src/servicemap/store.js');
const registry = await import('../src/idrac/registry.js');
const { store } = await import('../src/store.js');
const route = await import('../src/routes/api/svcInventory.js');
const { backupOf, scanInfoOf, backupMetaFor } = route;

const S = (id, name, extra = {}) => ({ id, name, path: '', tier: 2, owner: '', note: '', globalId: '', ...extra });
const corpOf = (c = {}) => ({ folders: [], services: [], folderRules: [], aliases: [], nameRules: [], bmFolderRules: [], tagEnabled: false, ...c });
const routes = new Map();
route.registerSvcInventory({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
let seq = 0;
async function call(key, { user = ADMIN, query = {}, body = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: undefined, headersSent: false,
    status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; this.headersSent = true; return this; },
    setHeader(k, v) { this.headers[k] = v; }, set(k, v) { this.headers[k] = v; return this; }, end() { this.headersSent = true; return this; }, send(x) { this.body = x; this.headersSent = true; return this; } };
  const req = { user, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `${key.replace(/^\w+ /, '/api')}?n=${(seq += 1)}` };
  for (const h of routes.get(key)) { let next = false; await h(req, res, (e) => { if (e) throw e; next = true; }); if (!next) break; }
  return res;
}
let genN = 0;
const snapOf = (extra = {}) => ({ ...store.snapshot, initial: false, generatedAt: Date.now() + 5000 + (genN += 13), vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }], hosts: [], vms: [], ...extra });
function setup({ corps, pins = {}, globals = [], settings = { tagCategory: '' } } = {}) {
  sm._resetForTest();
  fs.writeFileSync(path.join(tmp, 'service-map.json'), JSON.stringify({ rev: 0, globals, settings, corps }));
  fs.writeFileSync(path.join(tmp, 'service-map-pins.json'), JSON.stringify({ rev: 0, pins }));
}
const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR - 30 * 60_000;   // 정시 경계에서 떨어뜨린 기준 시각(docs/rules/common.md)


// ───────── 영향 호스트(KPI) — 법인마다 중복 없이 ─────────
test('영향 호스트: 법인 행 hosts 는 VM 이 놓인 호스트를 중복 없이 센다(서비스별 hosts 를 더하면 겹친다) · 미지정 VM 포함 · 베어메탈 제외', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: {
      'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }, { prefix: '/DB', serviceId: 's2' }] }),
      'vc-b': corpOf({ services: [S('s3', 'WEB')], folderRules: [{ prefix: '/WEB', serviceId: 's3' }] }),
    } });
    const vm = (id, vc, name, folderPath, host) => ({ id: `${vc}:${id}`, vcenterId: vc, name, folderPath, host, powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 });
    store.snapshot = snapOf({
      vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }, { id: 'vc-b', name: 'vcenter-b', status: 'connected' }],
      vms: [
        vm('vm-1', 'vc-a', 'erp-01', '/ERP', 'esx-01'), vm('vm-2', 'vc-a', 'db-01', '/DB', 'esx-01'),   // 두 서비스가 같은 호스트
        vm('vm-3', 'vc-a', 'erp-02', '/ERP', 'ESX-02'), vm('vm-4', 'vc-a', 'misc-01', '/Sandbox', 'esx-03'),   // 미지정도 센다
        vm('vm-5', 'vc-a', 'nohost', '/ERP', ''),                                                   // 호스트 모름은 세지 않는다
        vm('vm-6', 'vc-b', 'web-01', '/WEB', 'esx-01'),                                             // 다른 법인의 같은 이름 호스트
      ] });
    const body = (await call('GET /tools/svc-inventory')).body;
    const a = body.corps.find((c) => c.vcenterId === 'vc-a'); const b = body.corps.find((c) => c.vcenterId === 'vc-b');
    assert.equal(a.hosts, 3, JSON.stringify(a.hosts));
    assert.equal(b.hosts, 1);
    const sumSvc = body.services.filter((s) => s.corp === 'vc-a').reduce((n, s) => n + (s.stat?.hosts || 0), 0);
    assert.equal(sumSvc, 3, '서비스별 합(ERP 2 + DB 1)은 겹친 호스트를 두 번 센다 — 그래서 법인 칸이 따로 필요하다');
    // 범위 계정은 자기 법인 행만
    const scoped = (await call('GET /tools/svc-inventory', { user: { username: 'f3114s', role: 'admin', scope: { vcenters: ['vc-b'], regions: [], writeVcenters: [] } } })).body;
    assert.deepEqual(scoped.corps.map((c) => [c.vcenterId, c.hosts]), [['vc-b', 1]]);
  } finally { store.snapshot = prev; }
});

test('영향 호스트(폴더): folderHosts 는 폴더(하위 포함) 서비스 구성원의 호스트를 중복 없이 · 루트 서비스 · 미지정은 폴더에 넣지 않는다', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: {
      'vc-a': corpOf({ folders: ['업무', '업무\\개발'], services: [S('s1', 'ERP', { path: '업무' }), S('s2', 'DEV', { path: '업무\\개발' }), S('s3', 'ROOT')],
        folderRules: [{ prefix: '/ERP', serviceId: 's1' }, { prefix: '/DEV', serviceId: 's2' }, { prefix: '/ROOT', serviceId: 's3' }] }),
    } });
    const vm = (id, name, folderPath, host) => ({ id: `vc-a:${id}`, vcenterId: 'vc-a', name, folderPath, host, powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 });
    store.snapshot = snapOf({ vms: [
      vm('vm-1', 'erp-01', '/ERP', 'esx-01'), vm('vm-2', 'dev-01', '/DEV', 'esx-01'),   // 업무 · 업무\개발 이 같은 호스트
      vm('vm-3', 'dev-02', '/DEV', 'esx-02'), vm('vm-4', 'root-01', '/ROOT', 'esx-03'), vm('vm-5', 'misc', '/Sandbox', 'esx-04'),
    ] });
    const a = (await call('GET /tools/svc-inventory')).body.corps.find((c) => c.vcenterId === 'vc-a');
    assert.deepEqual(a.folderHosts, { 업무: 2, '업무\\개발': 2 });
    assert.equal(a.hosts, 4);
  } finally { store.snapshot = prev; }
});

test('영향 호스트: 첫 수집 전 · 꺼진 법인(보류)은 hosts · folderHosts 가 null — 0 이 아니라 모름(v3.114 5축 1-1) · 못 읽는 법인(stale)은 마지막 값', () => {
  const map = { globals: [], settings: {}, corps: {
    A: corpOf({ folders: ['업무'], services: [S('sa', 'ERP', { path: '업무' })], folderRules: [{ prefix: '/ERP', serviceId: 'sa' }] }),
    B: corpOf({ folders: ['업무'], services: [S('sb', 'ERP', { path: '업무' })], folderRules: [{ prefix: '/ERP', serviceId: 'sb' }] }),
    C: corpOf({ services: [S('sc', 'ERP')], folderRules: [{ prefix: '/ERP', serviceId: 'sc' }] }),
  } };
  const vm = (c, i, host) => ({ key: `iu:${c}:${i}`, keyKind: 'instanceUuid', kind: 'vm', corp: c, name: `erp-${i}`, folderPath: '/ERP', host, powered: true, cores: 2, memGB: 4, storageGB: 10, usage: { state: 'ok', cpuPct: 50, memPct: 50 } });
  const inv = buildInventory({ members: [vm('A', 1, 'esx-1'), vm('A', 2, 'esx-2'), vm('C', 3, 'esx-9')], map, unreadCorps: new Set(['C']), corpHold: new Map([['B', 'corp-pending']]) });
  const row = (vc) => inv.corps.find((c) => c.vcenterId === vc);
  assert.equal(row('A').hosts, 2);
  assert.deepEqual(row('A').folderHosts, { 업무: 2 });
  assert.equal(row('B').hosts, null, '보류 법인은 호스트를 센 적이 없다 — 0 을 주면 화면이 합에 0 을 더해 완전한 값처럼 보였다');
  assert.equal(row('B').folderHosts, null);
  assert.equal(row('B').held, 'corp-pending');
  assert.equal(row('C').hosts, 1, '못 읽는 법인은 마지막으로 읽은 값(stale 표지는 따로)');
  assert.equal(row('C').stale, true);
});

// ───────── 판 '구성원 CSV' — ?service= ─────────
test('CSV ?service=: 그 서비스 구성원만 · 없는 서비스 · 범위 밖 서비스는 404 · 조건 없으면 전부(예전과 같음)', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: {
      'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }, { prefix: '/DB', serviceId: 's2' }] }),
      'vc-b': corpOf({ services: [S('s3', 'WEB')], folderRules: [{ prefix: '/WEB', serviceId: 's3' }] }),
    } });
    const vm = (id, vc, name, folderPath) => ({ id: `${vc}:${id}`, vcenterId: vc, name, folderPath, host: 'esx-01', powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 });
    store.snapshot = snapOf({
      vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }, { id: 'vc-b', name: 'vcenter-b', status: 'connected' }],
      vms: [vm('vm-1', 'vc-a', 'erp-01', '/ERP'), vm('vm-2', 'vc-a', 'erp-02', '/ERP'), vm('vm-3', 'vc-a', 'db-01', '/DB'), vm('vm-4', 'vc-a', 'misc-01', '/X'), vm('vm-5', 'vc-b', 'web-01', '/WEB')] });
    const rows = (r) => String(r.body).split('\r\n').slice(1).filter(Boolean);
    const one = await call('GET /tools/svc-inventory.csv', { query: { service: 's1' } });
    assert.equal(one.statusCode, 200);
    const names = rows(one).map((l) => (l.match(/erp-0\d|db-01|misc-01|web-01/) || [''])[0]).sort();
    assert.deepEqual(names, ['erp-01', 'erp-02']);
    assert.match(one.headers['Content-Disposition'], /filename="svc-inventory-s1-\d+/);
    assert.ok(String(one.body).startsWith('\ufeff법인,'), '머리줄 · BOM 은 전체 CSV 와 같다');
    const all = await call('GET /tools/svc-inventory.csv');
    assert.equal(rows(all).length, 5, '조건이 없으면 예전처럼 범위 안 전부(미지정 포함)');
    assert.match(all.headers['Content-Disposition'], /filename="svc-inventory-\d+/);
    const none = await call('GET /tools/svc-inventory.csv', { query: { service: 'nope' } });
    assert.equal(none.statusCode, 404);
    const scopedUser = { username: 'f3114c', role: 'admin', scope: { vcenters: ['vc-b'], regions: [], writeVcenters: [] } };
    const outside = await call('GET /tools/svc-inventory.csv', { user: scopedUser, query: { service: 's1' } });
    assert.equal(outside.statusCode, 404, '범위 밖 서비스는 있는지도 흘리지 않는다');
    const inside = await call('GET /tools/svc-inventory.csv', { user: scopedUser, query: { service: 's3' } });
    assert.equal(rows(inside).length, 1);
    // 파일 이름에는 안전한 글자만
    setup({ corps: { 'vc-a': corpOf({ services: [S('s"1;x', 'ERP')], folderRules: [{ prefix: '/ERP', serviceId: 's"1;x' }] }) } });
    store.snapshot = snapOf({ vms: [vm('vm-1', 'vc-a', 'erp-01', '/ERP')] });   // 새 세대(판정 memo 는 스냅샷 세대 · 저장소 rev 로 갈린다 — 둘 다 같으면 앞 판정을 다시 쓴다)
    const odd = await call('GET /tools/svc-inventory.csv', { query: { service: 's"1;x' } });
    assert.equal(odd.statusCode, 200);
    assert.match(odd.headers['Content-Disposition'], /filename="svc-inventory-s1x-\d+/);
  } finally { store.snapshot = prev; }
});
