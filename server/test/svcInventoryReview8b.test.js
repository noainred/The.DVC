// 서비스 인벤토리 8차 보강 A단계(사용자 '8차 보강: 5축 점검' → '전부 · 3단계 릴리스') — 5축 점검이 찾은 데이터 손실 · 쓰기 안전 결함 회귀.
//   A1 스캔 대역 파일을 못 읽음 · A2 수동 분류(fleet-tags)를 못 읽음 · A3 분류가 던짐 · A4 VM 폴더 경로 모름 — 사람이 정한 고정이 '불필요' · '유령' 으로 지워졌다
//   A5 다른 법인 직접 고정이 같은 법인 별칭 고정을 가렸다 · A6 한 대씩 고정이 쓰기 범위 밖 다른 법인 고정을 덮어썼다 · A7 디스크 쓰기 실패 뒤 다시 저장하지 않음
//   A8 법인 id '__proto__' 가 프로세스 전체를 오염 · A9 keys · expect 의 강제 변환 함정이 500 · A10 판정과 쓰기 사이의 세대 대조 · A11 지운 고정의 이전 값 감사
//   A12 법인 항목 정리 expect 필수 · 물리서버 폴더 규칙 추가 미리보기 대조 · A13 데모 정리가 0건 쓰기를 되풀이 · A14 사람이 고친 데모 전역 · A15 0건 쓰기는 세대 유지
//   A16~A18 범위 계정 · 비관리자에게 출처 목록 · 법인 수 · 오류 원문을 싣지 않는다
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

const tmp = tmpDir('svcinv-r8b-');
process.env.CONFIG_DIR = tmp;

const { buildInventory } = await import('../src/servicemap/build.js');
const sm = await import('../src/servicemap/store.js');
const registry = await import('../src/idrac/registry.js');
const { store } = await import('../src/store.js');
const route = await import('../src/routes/api/svcInventory.js');
const demo = await import('../src/mock/demo/svcinv.js');
const gen = await import('../src/mock/generator.js');
const { setDataSource } = await import('../src/runtime-settings.js');

const S = (id, name, extra = {}) => ({ id, name, path: '', tier: 2, owner: '', note: '', globalId: '', ...extra });
const corpOf = (c = {}) => ({ folders: [], services: [], folderRules: [], aliases: [], nameRules: [], bmFolderRules: [], tagEnabled: false, ...c });
const routes = new Map();
route.registerSvcInventory({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
const { registerBmFolders } = await import('../src/routes/api/bmFolders.js');
registerBmFolders({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h), put: (p, ...h) => routes.set(`PUT ${p}`, h), delete: (p, ...h) => routes.set(`DELETE ${p}`, h) });
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
const OPER = { username: 'oper8b', role: 'operator', scope: { vcenters: [], regions: [], writeVcenters: [] } };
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
const auditLines = (needle) => { try { return fs.readFileSync(path.join(tmp, 'audit.ndjson'), 'utf8').split('\n').filter((l) => l.includes(needle)); } catch { return []; } };
const SRV1 = (extra = {}) => ({ id: 'srv1', name: 'kr-db-01', host: 'https://192.0.2.11', username: 'root', password: 'x', serviceTag: 'TAG1', vcenterId: 'vc-a', ...extra });

// ───────── A1 · A2 · A3: 입력을 못 읽거나 분류가 던지면 사람이 정한 고정을 지우지 않는다 ─────────
test('A1: 스캔 대역 파일을 못 읽는 동안 스캔 라벨을 뒤집은 고정은 불필요한 고정이 아니고 지우기는 409 — 복구 뒤 사람이 정한 소속 그대로', async () => {
  const prev = store.snapshot;
  const SCAN = path.join(tmp, 'idrac-scan-ranges.json');
  const GOOD = JSON.stringify({ entries: { e1: { datacenterId: 'dc1', service: 'ERP', ranges: ['192.0.2.0/24'], username: '', password: '' } } });
  try {
    fs.writeFileSync(SCAN, GOOD);
    registry.importServers([SRV1({ scanRangeId: 'e1' })], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's2' }] }) },
      pins: { 'st:tag1': { serviceId: 's2', corp: 'vc-a', by: 'kim', at: 1, reviewed: true, reviewedAuto: 's1' } } });
    store.snapshot = snapOf();
    assert.equal((await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.find((x) => x.key === 'st:tag1').autoServiceId, 's1');
    fs.writeFileSync(SCAN, '{ broken');
    store.snapshot = snapOf();
    const main = await call('GET /tools/svc-inventory');
    assert.ok(main.body.meta.sourceErrors.some((x) => x.startsWith('스캔 대역')), JSON.stringify(main.body.meta.sourceErrors));
    assert.equal((await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } })).body.redundant.n, 0);
    const del = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.clear', corp: 'vc-a', keys: ['st:tag1'], onlyIfRedundant: true } });
    assert.equal(del.statusCode, 409, JSON.stringify(del.body));
    assert.ok(sm.getPins().pins['st:tag1']);
    // 고정이 없는 같은 서버는 미지정 '스캔 대역을 못 읽음' 묶음(모르는 엔트리가 아니다) · 확인 안 됨
    sm.mutatePins((d) => { delete d.pins['st:tag1']; return {}; });
    sm.mutateMap((d) => { d.corps['vc-a'].nameRules = []; return { result: {} }; });
    store.snapshot = snapOf();
    const un = (await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } })).body.unassigned;
    const g = un.find((x) => x.kind === 'manual');
    assert.equal(g?.value, 'entries-unread', JSON.stringify(un));
    assert.equal(g.uncheckedBm, 1); assert.deepEqual(g.uncheckedBy, { scan: 1 }, '무엇을 못 읽었는지(반증 N7)');
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); fs.rmSync(SCAN, { force: true }); for (const f of fs.readdirSync(tmp)) if (f.startsWith('idrac-scan-ranges.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true }); }
});

test('A2: 통합 서버 인벤토리 수동 분류(fleet-tags)를 못 읽는 동안 강제 베어메탈 서버의 고정은 유령이 아니라 보류 — 정리로 지워지지 않는다', async () => {
  const prev = store.snapshot;
  const FT = path.join(tmp, 'fleet-tags.json');
  const snapH = () => snapOf({ hosts: [{ id: 'vc-a:host-1', name: 'esx01.corp', vcenterId: 'vc-a', serviceTag: 'TAGH', connectionState: 'connected' }] });
  try {
    registry.importServers([{ id: 'srv1', name: 'esx01-idrac', host: 'https://192.0.2.11', username: 'root', password: 'x', serviceTag: 'TAGH', vcenterId: 'vc-a' }], 'replace');
    fs.writeFileSync(FT, JSON.stringify({ tags: { tagh: 'baremetal' } }));
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) }, pins: { 'st:tagh': { serviceId: 's1', corp: 'vc-a', by: 'kim', at: 1 } } });
    store.snapshot = snapH();
    assert.ok((await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.some((x) => x.key === 'st:tagh'));
    fs.writeFileSync(FT, '{ broken');
    store.snapshot = snapH();
    const q = await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } });
    assert.equal(q.body.bmBlocked, true);
    assert.deepEqual(q.body.ghosts.map((x) => x.key), []);
    assert.ok(q.body.ghostsHeld.some((x) => x.key === 'st:tagh' && x.held === 'bm-source-unread'), JSON.stringify(q.body.ghostsHeld));
    assert.ok(q.body.bmBlockedSources.some((u) => u.source === 'fleet-tags'), '전체 범위 관리자에게는 막힌 출처가 보인다');
    const dry = await call('POST /tools/svc-inventory/op', { body: { op: 'ghosts.prune', corp: 'vc-a', dry: true } });
    assert.deepEqual(dry.body.result.keys, []);
    assert.ok(sm.getPins().pins['st:tagh']);
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); fs.rmSync(FT, { force: true }); for (const f of fs.readdirSync(tmp)) if (f.startsWith('fleet-tags.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true }); }
});

test('A3: 서버 분류가 던지면 베어메탈 고정은 보류(fail-closed) — 정리 대상이 아니다', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([SRV1()], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'DB')] }) }, pins: { 'st:tag1': { serviceId: 's1', corp: 'vc-a', by: 'kim', at: 1 } } });
    const VM = { id: 'vm1', vcenterId: 'vc-a', name: 'vm1', instanceUuid: 'u1', powerState: 'POWERED_ON', folderPath: '/x' };
    const bad = { vcenterId: 'vc-a', name: 'esx1', connectionState: 'CONNECTED', get powerWatts() { throw new Error('boom'); } };
    store.snapshot = snapOf({ hosts: [bad], vms: [VM] });
    const q = await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } });
    assert.equal(q.body.bmBlocked, true);
    assert.ok(q.body.bmBlockedSources.some((u) => u.source === 'fleet-classify'));
    const dry = await call('POST /tools/svc-inventory/op', { body: { op: 'ghosts.prune', corp: 'vc-a', dry: true } });
    assert.deepEqual(dry.body.result.keys, []);
    assert.ok(sm.getPins().pins['st:tag1']);
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); }
});

// ───────── A4 · A5 (판정 코어 — 순수) ─────────
test('A4 · N4 · B4: VM 폴더 경로를 모르면(undefined) 그 법인에 폴더 규칙이 있을 때 아래 순위 판정은 확인 안 됨 — null(위치 없음 · vApp)은 확인할 것이 없다', () => {
  const map = { settings: { tagCategory: '' }, corps: { A: corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], folderRules: [{ prefix: '/Prod', serviceId: 's1' }], nameRules: [{ match: 'prefix', value: 'db-', serviceId: 's2' }] }) } };
  const vm = (folderPath) => ({ key: 'iu:A:1', kind: 'vm', corp: 'A', name: 'db-01', folderPath, tags: undefined });
  const pins = { 'iu:A:1': { serviceId: 's2', corp: 'A', by: 'kim', at: 1 } };
  const unknown = buildInventory({ members: [vm(undefined)], map, pins });
  assert.equal(unknown.resolved.get('iu:A:1').auto.unchecked, true);
  assert.equal(unknown.queues.redundant.length, 0, '모르는 경로로 정한 판정으로 불필요한 고정을 만들지 않는다');
  assert.equal(unknown.resolved.get('iu:A:1').auto.uncheckedBy, 'folder');
  const nul = buildInventory({ members: [vm(null)], map, pins });
  assert.equal(nul.resolved.get('iu:A:1').auto.unchecked, undefined, 'null 은 입력 수집이 vApp(부모 폴더 없음)일 때만 준다 — 영원히 확인 안 됨이 되지 않게(반증 B4)');
  assert.equal(nul.queues.redundant.length, 1);
  assert.equal(buildInventory({ members: [vm('/Dev')], map, pins }).queues.redundant.length, 1, '경로를 읽었으면 그대로');
  const noRules = { settings: { tagCategory: '' }, corps: { A: corpOf({ services: [S('s2', 'DB')], nameRules: [{ match: 'prefix', value: 'db-', serviceId: 's2' }] }) } };
  assert.equal(buildInventory({ members: [vm(undefined)], map: noRules, pins }).resolved.get('iu:A:1').auto.unchecked, undefined, '폴더 규칙이 없으면 확인할 것이 없다');
});

test('A4(라우트): REST 폴백 vCenter 의 VM(폴더 경로 필드 없음)은 입력 수집이 모름(undefined)으로 남겨 불필요한 고정을 만들지 않는다', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], folderRules: [{ prefix: '/Prod', serviceId: 's1' }], nameRules: [{ match: 'prefix', value: 'db-', serviceId: 's2' }] }) },
      pins: { 'iu:vc-a:u1': { serviceId: 's2', corp: 'vc-a', by: 'kim', at: 1 } } });
    const vm = { id: 'vm-1', vcenterId: 'vc-a', name: 'db-01', instanceUuid: 'u1', powerState: 'POWERED_ON' };   // folderPath 없음(REST 폴백)
    store.snapshot = snapOf({ vms: [vm] });
    assert.equal((await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } })).body.redundant.n, 0);
    store.snapshot = snapOf({ vms: [{ ...vm, folderPath: '/Dev' }] });
    assert.equal((await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } })).body.redundant.n, 1, '경로를 읽었으면 그대로 불필요한 고정');
    // 반증 N4 · B4: 따라가지 못한 null 은 모름(확인 안 됨) · 수집기가 부모 폴더 없음(vmParentless — vApp)이라 한 null 은 위치 없음
    store.snapshot = snapOf({ vms: [{ ...vm, folderPath: null }] });
    assert.equal((await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } })).body.redundant.n, 0, '따라가지 못한 경로는 모름');
    store.snapshot = snapOf({ vms: [{ ...vm, folderPath: null, vmParentless: true }] });
    assert.equal((await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-a' } })).body.redundant.n, 1, 'vApp 안 VM 은 확인할 폴더가 없다');
  } finally { store.snapshot = prev; }
});

test('A5: 다른 법인 직접 고정이 있어도 같은 법인 옛 키(별칭) 고정을 쓴다 — 불일치 행은 그대로 보인다', () => {
  const map = { globals: [], settings: {}, corps: { A: corpOf({ services: [S('sa', 'ERP')] }), B: corpOf({ services: [S('sb', 'DB')] }) } };
  const m = { key: 'st:t1', keyKind: 'serviceTag', aliasKeys: ['fl:h1'], kind: 'bm', corp: 'B', name: 'srv', scan: null };
  const pins = { 'st:t1': { serviceId: 'sa', corp: 'A', by: 'x', at: 1 }, 'fl:h1': { serviceId: 'sb', corp: 'B', by: 'y', at: 2 } };
  const inv = buildInventory({ members: [m], map, pins });
  const r = inv.resolved.get('st:t1');
  assert.equal(r.serviceId, 'sb'); assert.equal(r.src, 'pin'); assert.equal(r.pinKey, 'fl:h1');
  assert.deepEqual(inv.queues.mismatch.map((x) => [x.key, x.pinCorp]), [['st:t1', 'A']], '다른 법인 직접 고정은 불일치로 보인다');
  assert.deepEqual(inv.queues.aliasPins.map((x) => x.aliasKey), ['fl:h1'], '쓰는 옛 키 고정이 옛 키 카드에 보인다');
});

// ───────── A6 · A10 · A11 · A15: 고정 쓰기 ─────────
test('A6(법인별 고정) · A11: 귀속이 바뀐 서버에 지금 법인이 고정해도 다른 법인 고정은 잠든 채 남고, 귀속이 돌아오면 그 고정이 다시 쓰인다 — 감사에 바뀐 키 · 이전 값', async () => {
  const prev = store.snapshot;
  const vcs = [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }, { id: 'vc-b', name: 'vcenter-b', status: 'connected' }];
  try {
    registry.importServers([SRV1()], 'replace');   // 귀속 vc-a
    setup({ corps: { 'vc-a': corpOf({ services: [S('a1', 'A-ERP'), S('a2', 'A-DB')] }), 'vc-b': corpOf({ services: [S('b1', 'B-DB')] }) },
      pins: { 'st:tag1': { serviceId: 'b1', corp: 'vc-b', by: 'lee', at: 1 } } });
    store.snapshot = snapOf({ vcenters: vcs });
    const OPA = { username: 'opa', role: 'operator', scope: { vcenters: ['vc-a'], regions: [], writeVcenters: [] } };
    const tok = (await call('GET /tools/svc-inventory/members', { user: OPA, query: { corp: 'vc-a' } })).body.members.find((x) => x.kind === 'bm').key;
    const r = await call('POST /tools/svc-inventory/op', { user: OPA, body: { op: 'pins.set', corp: 'vc-a', keys: [tok], serviceId: 'a1' } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body)); assert.equal(r.body.result.changed, 1);
    const rec = sm.getPins().pins['st:tag1'];
    assert.equal(sm.pinFor(rec, 'vc-a').serviceId, 'a1', '지금 법인 고정');
    assert.equal(sm.pinFor(rec, 'vc-b').serviceId, 'b1', '다른 법인 고정은 잠든 채 남는다'); assert.equal(sm.pinFor(rec, 'vc-b').by, 'lee');
    let row = (await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.find((x) => x.key === 'st:tag1');
    assert.equal(row.serviceId, 'a1'); assert.equal(row.src, 'pin');
    // 지금 법인 고정을 다시 바꾸면 그 이전 값(a1)을 감사에 남긴다 · 바뀐 키 목록도
    assert.equal((await call('POST /tools/svc-inventory/op', { body: { op: 'pins.set', corp: 'vc-a', keys: ['st:tag1'], serviceId: 'a2' } })).statusCode, 200);
    assert.ok(auditLines('svc-inventory.pins.set').some((l) => l.includes('st:tag1→a1(opa)') && l.includes('키 st:tag1')), auditLines('svc-inventory.pins.set').join('\n'));
    // 귀속이 vc-b 로 돌아온다 → B 의 고정이 다시 쓰인다 · A 의 고정은 잠든다(불일치 행)
    registry.importServers([SRV1({ vcenterId: 'vc-b' })], 'replace');
    store.snapshot = snapOf({ vcenters: vcs });
    row = (await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-b' } })).body.members.find((x) => x.key === 'st:tag1');
    assert.equal(row.serviceId, 'b1', 'B 사람이 정한 소속이 그대로 돌아온다');
    const q = await call('GET /tools/svc-inventory/queues', { query: { corp: 'vc-b' } });
    assert.ok(q.body.mismatch.some((x) => x.key === 'st:tag1' && x.pinCorp === 'vc-a'), JSON.stringify(q.body.mismatch));
    // 불일치 행 지우기(그 고정이 있는 법인으로) — A 고정만 지우고 B 고정은 그대로
    const clr = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.clear', corp: 'vc-a', keys: ['st:tag1'], onlyIfUnused: true } });
    assert.equal(clr.statusCode, 200, JSON.stringify(clr.body));
    const rec2 = sm.getPins().pins['st:tag1'];
    assert.equal(sm.pinFor(rec2, 'vc-a'), null); assert.equal(sm.pinFor(rec2, 'vc-b').serviceId, 'b1');
    assert.ok(auditLines('svc-inventory.pins.clear').some((l) => l.includes('st:tag1→a2')));
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); }
});

test('법인별 고정 도우미(순수): withPin · withoutPin · pinFor · pinEntries · normalizePin(others)', () => {
  const a = { serviceId: 'a1', by: 'x', at: 2 };
  let rec = sm.withPin(null, 'A', a);
  assert.deepEqual([rec.corp, rec.serviceId], ['A', 'a1']);
  rec = sm.withPin(rec, 'B', { serviceId: 'b1', by: 'y', at: 5 });
  assert.equal(rec.corp, 'B', '쓴 법인이 대표(반증 B3 — 구버전으로 되돌려도 지금 쓰는 고정이 남는다)'); assert.equal(sm.pinFor(rec, 'A').serviceId, 'a1'); assert.equal(sm.pinFor(rec, 'C'), null);
  assert.deepEqual(sm.pinEntries(rec).map(([c]) => c), ['B', 'A']);
  rec = sm.withPin(rec, 'A', { serviceId: 'a2', by: 'z', at: 9 });
  assert.equal(rec.corp, 'A'); assert.equal(rec.serviceId, 'a2'); assert.equal(sm.pinFor(rec, 'B').serviceId, 'b1', '대표를 바꿔도 다른 법인은 그대로');
  const noA = sm.withoutPin(rec, 'A');
  assert.equal(noA.corp, 'B', '대표를 빼면 다른 법인이 대표가 된다'); assert.equal(noA.others, undefined);
  assert.equal(sm.withoutPin(noA, 'B'), null, '남은 것이 없으면 null(키를 지운다)');
  assert.equal(sm.withoutPin(rec, 'C'), rec, '없는 법인은 그대로');
  // 반증 B2: 다른 법인 고정이 상한(16)을 넘으면 가장 오래된 것을 뺀다 — 새로 쓴 법인은 늘 남는다(예전: 응답 changed 인데 저장되지 않음)
  let many = null; for (let i = 0; i < 20; i++) many = sm.withPin(many, `C${i}`, { serviceId: `s${i}`, at: i + 1 });
  assert.equal(many.corp, 'C19'); assert.equal(Object.keys(many.others).length, 16); assert.equal(sm.pinFor(many, 'C0'), null, '가장 오래된 것부터 뺀다'); assert.equal(sm.pinFor(many, 'C18').serviceId, 's18');
  assert.equal(sm.pinFor(sm.normalizePin('k', many), 'C19').serviceId, 's19', '정리해도 남는다');
  const n = sm.normalizePin('k', { serviceId: 's', corp: 'A', others: { B: { serviceId: 'b', at: 1 }, A: { serviceId: 'dup' }, __proto__: { serviceId: 'p' }, constructor: { serviceId: 'c' }, C: 'bad' } });
  assert.deepEqual(Object.keys(n.others), ['B'], '대표와 같은 법인 · 상속 속성 이름 · 모양이 틀린 항목은 싣지 않는다');
  assert.equal(Object.getPrototypeOf(n.others), Object.prototype);
  assert.equal(sm.normalizePin('k', { serviceId: 's', corp: 'A' }).others, undefined, '예전 기록은 그대로');
});

test('법인별 고정(판정): 같은 키에 두 법인 고정 — 구성원 법인의 고정만 쓰고 다른 법인 고정은 불일치 행 · 유령은 (법인, 키) 마다', () => {
  const map = { globals: [], settings: {}, corps: { A: corpOf({ services: [S('sa', 'ERP')] }), B: corpOf({ services: [S('sb', 'DB')] }) } };
  const pins = { 'st:t1': sm.withPin(sm.withPin(null, 'B', { serviceId: 'sb', by: 'y', at: 1 }), 'A', { serviceId: 'sa', by: 'x', at: 2 }) };
  const inv = buildInventory({ members: [{ key: 'st:t1', aliasKeys: [], kind: 'bm', corp: 'A', name: 'srv' }], map, pins });
  assert.equal(inv.resolved.get('st:t1').serviceId, 'sa');
  assert.deepEqual(inv.queues.mismatch.map((x) => x.pinCorp), ['B']);
  // 옛 키(별칭)에 다른 법인 고정만 있으면 쓰지 않는다(불일치 행 · aliasKey)
  // (서비스 id 가 A 에도 있는 경우 — 다른 법인 고정을 쓰면 A 의 그 서비스로 잘못 정해진다)
  const mapX = { globals: [], settings: {}, corps: { A: corpOf({ services: [S('sa', 'ERP'), S('sx', 'X')] }), B: corpOf({ services: [S('sx', 'X')] }) } };
  const al = buildInventory({ members: [{ key: 'st:t2', aliasKeys: ['fl:h2'], kind: 'bm', corp: 'A', name: 'srv2' }], map: mapX, pins: { 'fl:h2': { serviceId: 'sx', corp: 'B', by: 'y', at: 1 } } });
  assert.equal(al.resolved.get('st:t2').src, 'none'); assert.deepEqual(al.queues.mismatch.map((x) => [x.aliasKey, x.pinCorp]), [['fl:h2', 'B']]);
  // 구성원이 사라지면 두 법인 고정 모두 유령(법인마다 한 행)
  const gone = buildInventory({ members: [], map, pins, knownCorps: new Set(['A', 'B']) });
  assert.deepEqual(gone.queues.ghosts.map((x) => x.corp).sort(), ['A', 'B']);
});

test('A10: 판정과 쓰기 사이에 저장소가 바뀌면 판정에 기댄 고정 쓰기는 409', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([SRV1()], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's1' }] }) }, pins: { 'st:tag1': { serviceId: 's1', corp: 'vc-a', by: 'kim', at: 1 } } });
    store.snapshot = snapOf();
    route._setBeforePinsWriteForTest(() => { sm.mutateMap((d) => { d.corps['vc-a'].folders = ['끼어든 쓰기']; return { result: {} }; }); });
    const r = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.clear', corp: 'vc-a', keys: ['st:tag1'], onlyIfRedundant: true } });
    assert.equal(r.statusCode, 409, JSON.stringify(r.body));
    assert.ok(sm.getPins().pins['st:tag1']);
  } finally { route._setBeforePinsWriteForTest(null); store.snapshot = prev; registry.importServers([], 'replace'); }
});

test('A15: 바꾼 것이 0건인 쓰기(유령 정리 · 옛 키 옮기기 · 전부 건너뛴 고정)는 저장소 세대를 올리지 않는다', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([SRV1()], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) } });
    store.snapshot = snapOf();
    const r0 = sm.storeRev();
    for (const body of [{ op: 'ghosts.prune', corp: 'vc-a', keys: ['iu:none:none'] }, { op: 'pins.rekey', corp: 'vc-a' }, { op: 'pins.set', corp: 'vc-a', keys: ['iu:other:zzz'], serviceId: 's1' }, { op: 'pins.clear', corp: 'vc-a', keys: ['iu:none:x'] }]) {
      const r = await call('POST /tools/svc-inventory/op', { body });
      assert.equal(r.statusCode, 200, JSON.stringify(body) + JSON.stringify(r.body));
      assert.equal(sm.storeRev(), r0, JSON.stringify(body));
    }
    // 저장소 함수 자체도(두 파일 모두)
    assert.equal(sm.mutateMap(() => ({ noop: true, result: { x: 1 } })).noop, true); assert.equal(sm.mutatePins(() => ({ noop: true })).noop, true);
    assert.equal(sm.storeRev(), r0);
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); }
});

// ───────── A7 · A8 · A9 · A12 ─────────
test('A7: 디스크 쓰기가 실패하면 반영된 사실을 알리고(500 applied) 점점 늘려 다시 저장한다 — 디스크가 돌아오면 저장되고 표지가 지워진다', async () => {
  const prev = store.snapshot;
  const MAP = path.join(tmp, 'service-map.json');
  try {
    setup({ corps: { 'vc-a': corpOf() } });
    store.snapshot = snapOf();
    sm.peekMap();
    const saved = fs.readFileSync(MAP, 'utf8');
    fs.rmSync(MAP); fs.mkdirSync(MAP); fs.writeFileSync(path.join(MAP, 'x'), 'x');
    const a = await call('POST /tools/svc-inventory/op', { body: { op: 'service.add', corp: 'vc-a', name: '결제' } });
    assert.equal(a.statusCode, 500); assert.equal(a.body.applied, true); assert.match(a.body.reason, /다시 누르지 마십시오/);
    assert.ok(sm.storeSaveError());
    assert.equal((await call('GET /tools/svc-inventory')).body.meta.storeUnsaved, true);
    assert.ok(auditLines('svc-inventory.save-failed').length >= 1);
    fs.rmSync(MAP, { recursive: true }); fs.writeFileSync(MAP, saved);
    await new Promise((r) => setTimeout(r, 1300));   // 첫 재시도 1초
    assert.equal(sm.storeSaveError(), null);
    assert.ok(JSON.parse(fs.readFileSync(MAP, 'utf8')).corps['vc-a'].services.some((s) => s.name === '결제'), '다시 저장됐다');
    assert.equal((await call('GET /tools/svc-inventory')).body.meta.storeUnsaved, false);
  } finally { store.snapshot = prev; try { if (fs.statSync(MAP).isDirectory()) fs.rmSync(MAP, { recursive: true }); } catch { /* 없음 */ } }
});

test('A8: 상속 속성 이름 법인 id(__proto__ · constructor · toString)는 400 — 프로세스 전역을 오염시키지 않고 파일에 있어도 싣지 않는다', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: { 'vc-a': corpOf() } });
    store.snapshot = snapOf({ vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }, { id: '__proto__', name: 'p', status: 'ok' }, { id: 'constructor', name: 'c', status: 'ok' }] });
    for (const corp of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      for (const body of [{ op: 'tag.enable', corp, enabled: true }, { op: 'folder.add', corp, path: 'x' }, { op: 'corp.purge', corp, dry: true }]) {
        const r = await call('POST /tools/svc-inventory/op', { body });
        assert.equal(r.statusCode, 400, `${corp} ${body.op} ${JSON.stringify(r.body)}`);
      }
    }
    assert.equal(({}).tagEnabled, undefined); assert.equal(Object.tagEnabled, undefined);
    const raw = '{"rev":1,"globals":[],"settings":{},"corps":{"__proto__":{"tagEnabled":true,"services":[]},"vc-a":{"services":[]}}}';
    const nc = sm.normalizeMap(JSON.parse(raw)).corps;
    assert.deepEqual(Object.keys(nc), ['vc-a']);
    assert.equal(Object.getPrototypeOf(nc), Object.prototype, '파일의 __proto__ 키가 법인 표의 프로토타입을 바꾸지 않는다');
    assert.equal(nc.tagEnabled, undefined);
    assert.equal(({}).tagEnabled, undefined);
  } finally { store.snapshot = prev; }
});

test('A9: 글자 칸 목록 밖(keys 원소 · key · expect)의 강제 변환 함정은 500 이 아니다(상태 변화 없음)', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')], folders: ['F'] }) } });
    store.snapshot = snapOf();
    const trap = () => JSON.parse('{"toString":1}');
    for (const body of [{ op: 'pins.set', corp: 'vc-a', keys: [trap()], serviceId: 's1' }, { op: 'pins.clear', corp: 'vc-a', key: trap() }, { op: 'ghosts.prune', corp: 'vc-a', keys: [trap()] }, { op: 'folder.remove', corp: 'vc-a', path: 'F', expect: trap() }]) {
      const r = await call('POST /tools/svc-inventory/op', { body });
      assert.ok(r.statusCode < 500, `${body.op} ${r.statusCode} ${JSON.stringify(r.body)}`);
    }
    assert.deepEqual(sm.getMap().corps['vc-a'].folders, ['F']);
  } finally { store.snapshot = prev; }
});

test('A12: 법인 항목 정리는 미리보기 개수(expect) 없이 지우지 않는다 · 물리서버 폴더 규칙 추가는 미리 본 개수와 다르면 409', async () => {
  const prev = store.snapshot;
  const regFile = path.join(tmp, 'vcenters.json');
  try {
    fs.writeFileSync(regFile, JSON.stringify({ vcenters: [{ id: 'vc-a', name: 'vcenter-a', host: 'vc-a.corp' }] }));
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }), 'vc-gone': corpOf({ services: [S('g1', 'Old')] }) } });
    store.snapshot = snapOf();
    const no = await call('POST /tools/svc-inventory/op', { body: { op: 'corp.purge', corp: 'vc-gone' } });
    assert.equal(no.statusCode, 400, JSON.stringify(no.body)); assert.ok(sm.getMap().corps['vc-gone']);
    // 물리서버 폴더 규칙 — 미리보기 개수 대조
    fs.writeFileSync(path.join(tmp, 'bm-folders.json'), JSON.stringify({ rev: 1, corps: { 'vc-a': { folders: ['DB'] } }, rules: [], settings: { autoRules: false } }));
    fs.writeFileSync(path.join(tmp, 'bm-folders-assign.json'), JSON.stringify({ rev: 1, assign: { 'st:tag1': { corp: 'vc-a', path: 'DB', name: 'kr-db-01', by: 'kim', at: 1 } } }));
    (await import('../src/bmfolders/store.js'))._resetForTest();
    registry.importServers([SRV1()], 'replace');
    store.snapshot = snapOf();
    const dry = await call('POST /tools/svc-inventory/op', { body: { op: 'bmrule.add', corp: 'vc-a', prefix: 'DB', dry: true } });
    assert.equal(dry.statusCode, 200, JSON.stringify(dry.body)); assert.equal(dry.body.result.members, 1);
    const stale = await call('POST /tools/svc-inventory/op', { body: { op: 'bmrule.add', corp: 'vc-a', prefix: 'DB', serviceId: 's1', expect: { members: 2, kept: 0 } } });
    assert.equal(stale.statusCode, 409, JSON.stringify(stale.body)); assert.deepEqual(sm.getMap().corps['vc-a'].bmFolderRules, []);
    const ok = await call('POST /tools/svc-inventory/op', { body: { op: 'bmrule.add', corp: 'vc-a', prefix: 'DB', serviceId: 's1', expect: { members: dry.body.result.members, kept: dry.body.result.kept } } });
    assert.equal(ok.statusCode, 200, JSON.stringify(ok.body)); assert.equal(sm.getMap().corps['vc-a'].bmFolderRules.length, 1);
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); for (const f of ['vcenters.json', 'bm-folders.json', 'bm-folders-assign.json']) fs.rmSync(path.join(tmp, f), { force: true }); }
});

// ───────── A13 · A14: 데모 정리 ─────────
test('A13 · A14: 사람 손이 닿은 데모 법인이 남아도 이후 쓰기마다 정리 쓰기 · 감사를 되풀이하지 않는다 · 사람이 고친 데모 전역은 남긴다', () => {
  const SNAP = gen.generateSnapshot();
  try {
    setup({ corps: {} });
    setDataSource('mock');
    demo._resetSvcInvDemoForTest(); demo._resetSvcInvDemoPurgeForTest();
    assert.equal(demo.ensureSvcInvDemo(SNAP, { vmKeyOf: route.vmKeyOf })?.seeded, true);
    const corps = Object.keys(sm.peekMap().corps);
    const touched = corps[0];
    sm.mutateMap((d) => {
      d.corps[touched].services = d.corps[touched].services.map((x, i) => (i === 0 ? { ...x, owner: '실제 담당팀' } : x));
      const g = d.globals.find((x) => x.id === 'g_demo_mes'); if (g) g.note = '실제로 쓰는 MES';
      return { result: {} };
    });
    setDataSource('live');
    const before = auditLines('svc-inventory.demo-purge').length;
    const first = demo.purgeSvcInvDemoIfLive();
    assert.ok(first && first.skippedCorps === 1, JSON.stringify(first));
    assert.ok(sm.peekMap().globals.some((g) => g.id === 'g_demo_mes'), '사람이 고친 데모 전역은 남는다');
    const after1 = auditLines('svc-inventory.demo-purge').length;
    assert.equal(after1, before + 1);
    for (let i = 0; i < 3; i++) {
      sm.mutateMap((d) => { d.corps[touched].folders = [...d.corps[touched].folders, `사람 폴더 ${i}`]; return { result: {} }; });
      const r0 = sm.storeRev();
      assert.equal(demo.purgeSvcInvDemoIfLive(), null, '지울 것이 없으면 아무것도 하지 않는다');
      assert.equal(sm.storeRev(), r0, '세대를 올리지 않는다');
    }
    assert.equal(auditLines('svc-inventory.demo-purge').length, after1, '0건 감사를 남기지 않는다');
  } finally { setDataSource('mock'); }
});

// ───────── A17 · A18 ─────────
test('A17 · A18: 스캔 라벨 403 문구에 법인 수가 없다 · 입력 오류 원문(sourceErrors)은 전체 범위 관리자만', async () => {
  const prev = store.snapshot;
  try {
    const sr = await import('../src/idrac/scanRanges.js');
    fs.writeFileSync(path.join(tmp, 'datacenters.json'), JSON.stringify({ datacenters: [{ id: 'dc1', name: 'DC1' }], assign: { 'vc-a': 'dc1', 'vc-b': 'dc1', 'vc-c': 'dc1' }, deleted: [], order: [] }));
    const saved = sr.saveScanRanges({ datacenterId: 'dc1', ranges: ['10.1.1.0/24'], service: '' });
    const id = saved?.entry?.id || saved?.id || sr.listScanRanges()[0]?.id;
    setup({ corps: { 'vc-a': corpOf({ services: [S('a1', 'A-ERP')] }) } });
    store.snapshot = snapOf();
    const OPA = { username: 'opa', role: 'operator', scope: { vcenters: ['vc-a'], regions: [], writeVcenters: [] } };
    const r = await call('POST /tools/svc-inventory/op', { user: OPA, body: { op: 'scan.label', corp: 'vc-a', entryId: id, label: 'X' } });
    assert.equal(r.statusCode, 403, JSON.stringify(r.body)); assert.ok(!/\d+곳/.test(r.body.reason), r.body.reason);
    // 스캔 대역 파일을 깨 입력 오류를 만든다
    fs.writeFileSync(path.join(tmp, 'idrac-scan-ranges.json'), '{ broken');
    store.snapshot = snapOf();
    assert.ok((await call('GET /tools/svc-inventory')).body.meta.sourceErrors.length > 0, '전체 범위 관리자는 본다');
    assert.deepEqual((await call('GET /tools/svc-inventory', { user: OPER })).body.meta.sourceErrors, [], '비관리자는 원문을 받지 않는다');
  } finally {
    store.snapshot = prev;
    for (const f of fs.readdirSync(tmp)) if (f.startsWith('idrac-scan-ranges.json') || f === 'datacenters.json') fs.rmSync(path.join(tmp, f), { force: true });
  }
});

test('N3: 초기화가 손상본을 옮기지 못하면(rename 실패) 손상 상태를 그대로 두고 500 — 재저장이 원본을 빈 저장소로 덮지 않는다', async () => {
  const prev = store.snapshot;
  const MAP = path.join(tmp, 'service-map.json');
  const origRename = fs.renameSync;
  try {
    sm._resetForTest();
    fs.writeFileSync(MAP, '{ broken but precious');
    fs.writeFileSync(path.join(tmp, 'service-map-pins.json'), JSON.stringify({ rev: 0, pins: {} }));
    store.snapshot = snapOf();
    assert.ok(sm.storeLoadError());
    fs.renameSync = (a, b) => { if (String(a).endsWith('service-map.json') && String(b).includes('.corrupt')) { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } return origRename(a, b); };
    const r = await call('POST /tools/svc-inventory/op', { body: { op: 'store.reset' } });
    assert.equal(r.statusCode, 500, JSON.stringify(r.body)); assert.equal(r.body.error, 'preserveFailed');
    assert.ok(sm.storeLoadError(), '손상 상태 그대로(쓰기 차단 유지)');
    await new Promise((res) => setTimeout(res, 1200));
    assert.equal(fs.readFileSync(MAP, 'utf8'), '{ broken but precious', '원본이 그대로');
  } finally {
    fs.renameSync = origRename; store.snapshot = prev;
    for (const f of fs.readdirSync(tmp)) if (f.startsWith('service-map.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true });
    sm._resetForTest();
  }
});

// ───────── 법인별 고정 — 쓰기마다 그 법인 고정만(반증 2회차 전 보강) ─────────
test('법인별 고정(쓰기): 고정 유지 · 법인 항목 정리 · 유령 정리는 그 법인 고정만 고친다 — 같은 키의 다른 법인 고정은 그대로', async () => {
  const prev = store.snapshot;
  const regFile = path.join(tmp, 'vcenters.json');
  try {
    registry.importServers([SRV1()], 'replace');   // st:tag1 귀속 vc-a
    const two = (aSvc, bSvc, bCorp = 'vc-b') => sm.withPin({ serviceId: bSvc, corp: bCorp, by: 'lee', at: 1, reviewed: false }, 'vc-a', { serviceId: aSvc, by: 'kim', at: 2 });
    setup({ corps: { 'vc-a': corpOf({ services: [S('a1', 'A-ERP'), S('a2', 'A-DB')], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 'a2' }] }), 'vc-b': corpOf({ services: [S('b1', 'B')] }), 'vc-gone': corpOf({ services: [S('g1', 'G')] }) },
      pins: { 'st:tag1': two('a1', 'b1'), 'iu:vc-a:gone': two('a1', 'b1'), 'iu:x:both': two('a1', 'g1', 'vc-gone') } });
    fs.writeFileSync(regFile, JSON.stringify({ vcenters: [{ id: 'vc-a', name: 'vcenter-a', host: 'a' }, { id: 'vc-b', name: 'vcenter-b', host: 'b' }] }));
    store.snapshot = snapOf({ vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }, { id: 'vc-b', name: 'vcenter-b', status: 'connected' }],
      vms: [{ id: 'vm1', vcenterId: 'vc-a', name: 'vm1', instanceUuid: 'u1', powerState: 'POWERED_ON', folderPath: '/x' }] });   // VM 이 있는 법인(없으면 VM 고정은 보류 corp-no-vms)
    // 고정 유지(반증 N2): 이 법인(vc-a) 고정만 검토 표지 — 대표(vc-b) 고정은 그대로
    const rv = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.review', corp: 'vc-a', keys: ['st:tag1'] } });
    assert.equal(rv.statusCode, 200, JSON.stringify(rv.body));
    const rec = sm.getPins().pins['st:tag1'];
    assert.equal(sm.pinFor(rec, 'vc-a').reviewed, true); assert.equal(sm.pinFor(rec, 'vc-b').reviewed, false, '다른 법인 고정을 고치지 않는다');
    // 유령 정리: vc-a 유령만 — 같은 키의 vc-b 고정은 남는다
    const dry = await call('POST /tools/svc-inventory/op', { body: { op: 'ghosts.prune', corp: 'vc-a', dry: true } });
    assert.ok(dry.body.result.keys.includes('iu:vc-a:gone'), JSON.stringify(dry.body));
    assert.equal((await call('POST /tools/svc-inventory/op', { body: { op: 'ghosts.prune', corp: 'vc-a', keys: ['iu:vc-a:gone'] } })).statusCode, 200);
    assert.equal(sm.pinFor(sm.getPins().pins['iu:vc-a:gone'], 'vc-a'), null); assert.equal(sm.pinFor(sm.getPins().pins['iu:vc-a:gone'], 'vc-b').serviceId, 'b1');
    // 법인 항목 정리: vc-gone 고정만 — 같은 키의 vc-a 고정은 남는다
    const pd = await call('POST /tools/svc-inventory/op', { body: { op: 'corp.purge', corp: 'vc-gone', dry: true } });
    assert.equal(pd.statusCode, 200, JSON.stringify(pd.body)); assert.equal(pd.body.result.counts.pins, 1);
    assert.equal((await call('POST /tools/svc-inventory/op', { body: { op: 'corp.purge', corp: 'vc-gone', expect: pd.body.result.counts } })).statusCode, 200);
    const both = sm.getPins().pins['iu:x:both'];
    assert.equal(sm.pinFor(both, 'vc-gone'), null); assert.equal(sm.pinFor(both, 'vc-a').serviceId, 'a1');
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); fs.rmSync(regFile, { force: true }); }
});

test('N5: 유령 정리 · 물리서버 폴더 규칙 추가도 판정(미리보기) 세대와 쓰는 세대가 다르면 409', async () => {
  const prev = store.snapshot;
  try {
    registry.importServers([SRV1()], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) }, pins: { 'iu:vc-a:gone': { serviceId: 's1', corp: 'vc-a', by: 'kim', at: 1 } } });
    fs.writeFileSync(path.join(tmp, 'bm-folders.json'), JSON.stringify({ rev: 1, corps: { 'vc-a': { folders: ['DB'] } }, rules: [], settings: { autoRules: false } }));
    fs.writeFileSync(path.join(tmp, 'bm-folders-assign.json'), JSON.stringify({ rev: 1, assign: { 'st:tag1': { corp: 'vc-a', path: 'DB', name: 'kr-db-01', by: 'kim', at: 1 } } }));
    (await import('../src/bmfolders/store.js'))._resetForTest();
    store.snapshot = snapOf({ vms: [{ id: 'vm1', vcenterId: 'vc-a', name: 'vm1', instanceUuid: 'u1', powerState: 'POWERED_ON', folderPath: '/x' }] });
    route._setBeforePinsWriteForTest(() => { sm.mutateMap((d) => { d.corps['vc-a'].folders = [...d.corps['vc-a'].folders, `끼어듦${Math.random()}`]; return { result: {} }; }); });
    const pr = await call('POST /tools/svc-inventory/op', { body: { op: 'ghosts.prune', corp: 'vc-a', keys: ['iu:vc-a:gone'] } });
    assert.equal(pr.statusCode, 409, JSON.stringify(pr.body)); assert.ok(sm.getPins().pins['iu:vc-a:gone']);
    const add = await call('POST /tools/svc-inventory/op', { body: { op: 'bmrule.add', corp: 'vc-a', prefix: 'DB', serviceId: 's1', expect: { members: 1, kept: 0 } } });
    assert.equal(add.statusCode, 409, JSON.stringify(add.body)); assert.deepEqual(sm.getMap().corps['vc-a'].bmFolderRules, []);
  } finally { route._setBeforePinsWriteForTest(null); store.snapshot = prev; registry.importServers([], 'replace'); for (const f of ['bm-folders.json', 'bm-folders-assign.json']) fs.rmSync(path.join(tmp, f), { force: true }); }
});

test('N8: 물리서버 폴더 쓰기도 상속 속성 이름 법인 id 는 400', async () => {
  const prev = store.snapshot;
  try {
    store.snapshot = snapOf();
    for (const corp of ['__proto__', 'constructor', 'toString']) {
      const r = await call('POST /tools/bm-folders/op', { body: { op: 'folder.add', corp, path: 'X' } });
      assert.equal(r.statusCode, 400, `${corp} ${r.statusCode} ${JSON.stringify(r.body)}`);
    }
    assert.equal(({}).folders, undefined);
  } finally { store.snapshot = prev; }
});

test('B1 · B5: 대량 지우기 감사에 이전 값이 남는다(상한에 잘리지 않게 먼저) · 쓰기 뒤 읽기 참조의 다른 법인 고정도 깊게 동결', async () => {
  const prev = store.snapshot;
  try {
    const keys = Array.from({ length: 30 }, (_, i) => `iu:vc-a:${'0123456789abcdef'.repeat(2)}-${String(i).padStart(4, '0')}`);
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) }, pins: Object.fromEntries(keys.map((k) => [k, { serviceId: 's1', corp: 'vc-a', by: 'kim', at: 1 }])) });
    store.snapshot = snapOf();
    const r = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.clear', corp: 'vc-a', keys } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body)); assert.equal(r.body.result.changed, 30);
    const line = auditLines('svc-inventory.pins.clear').at(-1);
    assert.ok(line.includes('이전 값(서비스별: s1 30)') && line.includes('→s1(kim)') && /외 \d+건/.test(line), line);
    assert.ok(line.includes(' · 키 iu:vc-a:'), '이전 값이 글자 상한 안에서 끝나 바뀐 키 목록도 남는다');
    // B5
    sm.mutatePins((d) => { d.pins['iu:x:1'] = sm.withPin(sm.withPin(null, 'vc-b', { serviceId: 'b', at: 1 }), 'vc-a', { serviceId: 's1', at: 2 }); return {}; });
    const rec = sm.peekPins()['iu:x:1'];
    assert.ok(Object.isFrozen(rec) && Object.isFrozen(rec.others) && Object.isFrozen(rec.others['vc-b']));
    assert.throws(() => { rec.others['vc-b'].serviceId = 'HACK'; });
  } finally { store.snapshot = prev; }
});

test('C1 · C3: 범위 계정 구성원 행에 범위 밖 법인의 잠든 고정 표지를 싣지 않는다 · 상한을 넘어 빠진 잠든 고정도 감사에 남는다', async () => {
  const prev = store.snapshot;
  const vcs = [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }, { id: 'vc-b', name: 'vcenter-b', status: 'connected' }];
  try {
    registry.importServers([SRV1()], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('a1', 'A')] }), 'vc-b': corpOf({ services: [S('b1', 'B')] }) }, pins: { 'st:tag1': { serviceId: 'b1', corp: 'vc-b', by: 'lee', at: 1 } } });
    store.snapshot = snapOf({ vcenters: vcs });
    const OPA = { username: 'opa', role: 'operator', scope: { vcenters: ['vc-a'], regions: [], writeVcenters: [] } };
    assert.equal((await call('GET /tools/svc-inventory/members', { user: OPA, query: { corp: 'vc-a' } })).body.members.find((x) => x.kind === 'bm').pinMismatch, undefined);
    assert.equal((await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.find((x) => x.key === 'st:tag1').pinMismatch, true, '전체 범위는 그대로');
    // C3: 다른 법인 고정이 상한(대표 1 + 잠든 16)까지 찬 키에 지정 → 가장 오래된 것이 빠지고 감사에 남는다
    let rec = null; for (let i = 0; i < 17; i++) rec = sm.withPin(rec, `vc-o${String(i).padStart(2, '0')}`, { serviceId: `o${i}`, by: 'old', at: i + 1 });
    sm.mutatePins((d) => { d.pins['st:tag1'] = rec; return {}; });
    assert.equal((await call('POST /tools/svc-inventory/op', { body: { op: 'pins.set', corp: 'vc-a', keys: ['st:tag1'], serviceId: 'a1' } })).statusCode, 200);
    assert.equal(sm.pinFor(sm.getPins().pins['st:tag1'], 'vc-o00'), null, '가장 오래된 잠든 고정이 빠진다');
    assert.ok(auditLines('svc-inventory.pins.set').at(-1).includes('st:tag1→o0(old)'), auditLines('svc-inventory.pins.set').at(-1));
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); }
});

test('반증 4회차: 잠든 고정이 여럿이면 범위 안 법인이 하나라도 있을 때 표지 · 옛 키 옮기기도 상한을 넘어 빠진 잠든 고정을 감사에 남긴다', async () => {
  const prev = store.snapshot;
  const vcs = [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }, { id: 'vc-b', name: 'vcenter-b', status: 'connected' }, { id: 'vc-c', name: 'vcenter-c', status: 'connected' }];
  try {
    registry.importServers([SRV1()], 'replace');
    // 대표 = 마지막에 쓴 vc-b(범위 밖) · 잠든 vc-c(범위 안)
    const rec = sm.withPin(sm.withPin(null, 'vc-c', { serviceId: 'c1', at: 1 }), 'vc-b', { serviceId: 'b1', at: 2 });
    setup({ corps: { 'vc-a': corpOf({ services: [S('a1', 'A')] }), 'vc-b': corpOf({ services: [S('b1', 'B')] }), 'vc-c': corpOf({ services: [S('c1', 'C')] }) }, pins: { 'st:tag1': rec } });
    store.snapshot = snapOf({ vcenters: vcs });
    const OPAC = { username: 'opac', role: 'operator', scope: { vcenters: ['vc-a', 'vc-c'], regions: [], writeVcenters: [] } };
    assert.equal((await call('GET /tools/svc-inventory/members', { user: OPAC, query: { corp: 'vc-a' } })).body.members.find((x) => x.kind === 'bm').pinMismatch, true, '범위 안 법인(vc-c)의 잠든 고정이 있다');
    // 옛 키 옮기기: 새 키에 다른 법인 고정이 상한까지 찬 상태에서 이 법인 옛 키 고정을 옮긴다
    registry.importServers([], 'replace');
    let full = null; for (let i = 0; i < 17; i++) full = sm.withPin(full, `vc-o${String(i).padStart(2, '0')}`, { serviceId: `o${i}`, by: 'old', at: i + 1 });
    setup({ corps: { 'vc-a': corpOf({ services: [S('a1', 'A')] }) }, pins: { 'iu:vc-a:u1': full, 'vm:vm-1': { serviceId: 'a1', corp: 'vc-a', by: 'kim', at: 99 } } });
    store.snapshot = snapOf({ vms: [{ id: 'vm-1', vcenterId: 'vc-a', name: 'vm1', instanceUuid: 'u1', powerState: 'POWERED_ON', folderPath: '/x' }] });
    const rk = await call('POST /tools/svc-inventory/op', { body: { op: 'pins.rekey', corp: 'vc-a' } });
    assert.equal(rk.statusCode, 200, JSON.stringify(rk.body)); assert.equal(rk.body.result.moved, 1, JSON.stringify(rk.body));
    assert.equal(sm.pinFor(sm.getPins().pins['iu:vc-a:u1'], 'vc-a').serviceId, 'a1');
    assert.ok(auditLines('svc-inventory.pins.rekey').at(-1).includes('→o0(old)'), auditLines('svc-inventory.pins.rekey').at(-1));
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); }
});
