// 서비스 인벤토리 8차 보강 B단계(사용자 '8차 보강: 5축 점검' → '전부 · 3단계 릴리스') — 5축 점검이 찾은 표시 정확성 결함 회귀.
//   D1 백업 칸이 Bareos 판정 코어와 따로 놀았다(사람이 멈춘 실행 · 꺼 둔 잡 · 막 등록한 잡 · Director 를 못 읽는 법인을 모두 '실패·지연')
//   D2 전역 합계 · 법인 행이 못 읽은 법인 · 첫 수집 전 법인을 표지 없이 빼고 셌다(부분 합) · D3 CSV 드리프트 칸이 '고정 유지' 한 드리프트를 '같음'
//   D4 폴더 경로를 256자에서 자른 뒤 비교(세그먼트 경계가 아닌 곳에서 걸림 · 257자 규칙은 영영 안 걸림) · D5 중앙 OME · vCenter 베어메탈이 '수동 등록'
//   D6 vCPU · 메모리의 '모름' 을 세지 않음 · D7 '확인 안 됨' 원인을 원문 없이 알림 · D8 수동 소속을 못 읽을 때 법인 없음 사유 · D9 태그를 읽은 뒤 생긴 VM 의 빈 태그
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

const tmp = tmpDir('svcinv-r8c-');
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

// ───────── D1: 백업 칸 = Bareos 판정 코어(bareosClass · directorState) ─────────
test('D1: 백업 칸은 Bareos 분류 그대로 — 사람이 멈춤 · 잡 꺼짐 · 막 등록 · 첫 실행 중은 실패가 아니다(예전에는 모두 \'실패·지연\')', () => {
  const ok = NOW - HOUR;
  assert.equal(backupOf(null, NOW), null);
  assert.equal(backupOf({ job: false }, NOW), 'none');
  assert.equal(backupOf({ job: true, on: true, st: 'ok', ok }, NOW), 'ok');
  assert.equal(backupOf({ job: true, on: true, st: 'warning', ok }, NOW), 'ok', '경고도 성공');
  assert.equal(backupOf({ job: true, on: true, st: 'error', ok }, NOW), 'fail', '마지막 실행 오류');
  assert.equal(backupOf({ job: true, on: true, st: 'ok', ok: NOW - 2 * 86_400_000 }, NOW), 'fail', '켜진 잡이 24시간 넘게 성공 없음(지연)');
  assert.equal(backupOf({ job: true, on: true, st: 'canceled', ok }, NOW), 'cancel', '사람이 멈춤 — 24시간 안 성공은 있다');
  assert.equal(backupOf({ job: true, on: true, st: 'canceled', ok: NOW - 2 * 86_400_000 }, NOW), 'fail', '멈췄고 성공도 오래됨 — Bareos 우선 확인과 같이 지연');
  assert.equal(backupOf({ job: true, on: false, st: null, ok: null }, NOW), 'off', '잡을 꺼 둠');
  assert.equal(backupOf({ job: true, on: false, st: 'ok', ok: NOW - 9 * 86_400_000 }, NOW), 'off', '꺼진 잡은 오래됨으로 세지 않는다(Bareos old 는 켜진 잡만)');
  assert.equal(backupOf({ job: true, on: false, st: 'error', ok }, NOW), 'fail', '꺼졌어도 마지막 실행 오류는 실패(Bareos priorityKind 와 같은 순서)');
  assert.equal(backupOf({ job: true, on: true, st: null, ok: null }, NOW), 'never', '막 등록 — 한 번도 안 돎');
  assert.equal(backupOf({ job: true, on: true, st: null, ok: null, run: 'running' }, NOW), 'never', '첫 실행 중');
});

test('D1: Director 결과를 믿을 수 없으면(조회 정지 · 실패 · 미설정) 결과 분류는 모름 — 잡 유무 · 꺼짐은 원장으로 안다', () => {
  const unk = { resultsKnown: false };
  assert.equal(backupOf({ job: true, on: true, st: 'ok', ok: NOW - 3 * 86_400_000 }, NOW, unk), null, '예전에는 옛 성공 시각으로 \'실패·지연\'');
  assert.equal(backupOf({ job: true, on: true, st: 'error', ok: NOW - HOUR }, NOW, unk), null);
  assert.equal(backupOf({ job: true, on: true, st: null, ok: null }, NOW, unk), null);
  assert.equal(backupOf({ job: true, on: false, st: 'ok', ok: NOW - HOUR }, NOW, unk), 'off', '꺼짐은 원장만 보면 안다');
  assert.equal(backupOf({ job: false }, NOW, unk), 'none', '잡 없음도 원장만 보면 안다');
  // 잘린 조회(partial): 진행 중인 VM 만 모름(55회차 #9 — directorState 의 partial)
  const part = { resultsKnown: true, partial: true };
  assert.equal(backupOf({ job: true, on: true, st: 'ok', ok: NOW - HOUR, run: 'running' }, NOW, part), null);
  assert.equal(backupOf({ job: true, on: true, st: 'ok', ok: NOW - HOUR }, NOW, part), 'ok');
});

test('D1: 라우트 — 법인 Director 가 설정되지 않았으면(접속값 없음) 그 법인 잡 있는 VM 의 결과는 모름 · 꺼진 잡은 잡 꺼짐 · meta 에 결과 모르는 법인 수', async () => {
  const prev = store.snapshot;
  const BS = path.join(tmp, 'bareos.json'); const BJ = path.join(tmp, 'bareos-jobs.json');
  try {
    // 접속값이 덜 찬 Director(비밀번호 없음) — directorState 'unset'(결과를 믿을 수 없음). Bareos 화면과 같은 판정
    fs.writeFileSync(BS, JSON.stringify({ version: 2, directors: [{ id: 'dir_d1', name: 'D1', host: '192.0.2.50', consoleName: 'admin' }], sites: [{ vcenterId: 'vc-a', directorId: 'dir_d1' }] }));
    fs.writeFileSync(BJ, JSON.stringify({ version: 1, jobs: [
      { id: 'j1', vcenterId: 'vc-a', vmId: 'vc-a:vm-1', vmName: 'erp-01', directorId: 'dir_d1', enabled: true, lastRun: { jobid: 7, status: 'T', startedAt: NOW - 2 * HOUR, endedAt: NOW - HOUR, level: 'I' } },
      { id: 'j2', vcenterId: 'vc-a', vmId: 'vc-a:vm-2', vmName: 'erp-02', directorId: 'dir_d1', enabled: false },
    ], retired: [] }));
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }] }) } });
    store.snapshot = snapOf({ vms: [1, 2, 3].map((i) => ({ id: `vc-a:vm-${i}`, vcenterId: 'vc-a', name: `erp-0${i}`, folderPath: '/ERP', powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 })) });
    const r = await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body));
    const by = Object.fromEntries(r.body.members.map((m) => [m.name, m.backup]));
    assert.deepEqual(by, { 'erp-01': null, 'erp-02': 'off', 'erp-03': 'none' }, JSON.stringify(by));
    assert.equal(r.body.backup.resultsUnknown, 1, JSON.stringify(r.body.backup));
    const main = await call('GET /tools/svc-inventory');
    const st = main.body.services.find((s) => s.id === 's1').stat.backup;
    assert.deepEqual([st.ok, st.fail, st.off, st.none, st.unknown], [0, 0, 1, 1, 1], JSON.stringify(st));
    // CSV 도 같은 말(영문 코드 금지)
    const csv = String((await call('GET /tools/svc-inventory.csv')).body);
    assert.ok(csv.includes(',잡 꺼짐,') && csv.includes(',모름,'), csv.split('\r\n').slice(0, 4).join('\n'));
  } finally { store.snapshot = prev; fs.rmSync(BS, { force: true }); fs.rmSync(BJ, { force: true }); }
});

test('D1(반증 4): 데모(mock)에서 어느 법인이 Bareos 를 쓰는지도 Director 판정과 같은 설정(메모리 데모 설정)으로 본다 — Bareos 화면과 같은 출처', async () => {
  const prev = store.snapshot;
  const { setDataSource } = await import('../src/runtime-settings.js');
  try {
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }] }) } });
    // 설정 · 원장 파일이 없는 상태(앞 시험의 캐시를 비운다) — 파일만 보면 'Bareos 미사용' 이다
    fs.rmSync(path.join(tmp, 'bareos.json'), { force: true }); fs.rmSync(path.join(tmp, 'bareos-jobs.json'), { force: true });
    (await import('../src/bareos/settings.js'))._resetForTest(); (await import('../src/bareos/registry.js'))._resetForTest();
    setDataSource('mock');
    store.snapshot = snapOf({ vms: [{ id: 'vc-a:vm-1', vcenterId: 'vc-a', name: 'erp-01', folderPath: '/ERP', powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 }] });
    const r = await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } });
    assert.equal(r.body.backup.used, true, JSON.stringify(r.body.backup));
    assert.notEqual(r.body.members[0].backup, undefined, '해당 없음이 아니다(데모 Director 가 이 법인을 맡는다)');
  } finally { setDataSource('live'); store.snapshot = prev; }
});

test('D1: 결과 모르는 법인 수는 범위 안만 — 범위 계정에 함대 전체 수를 싣지 않는다', () => {
  const g = { backupMeta: { used: true, corps: 2 }, bareosCorps: new Set(['A', 'B']), bareosDirUnknown: new Set(['A', 'B']) };
  assert.deepEqual(backupMetaFor(g, null), { used: true, corps: 2, resultsUnknown: 2 });
  assert.deepEqual(backupMetaFor(g, new Set(['A', 'X'])), { used: true, corps: 1, resultsUnknown: 1 });
  assert.deepEqual(backupMetaFor({ ...g, bareosDirUnknown: new Set() }, new Set(['A'])), { used: true, corps: 1 });
});

// ───────── D2 · D6 · D7: 부분 합에 표지 ─────────
test('D2: 전역 서비스 — 연결된 법인 전부에 칸(구성원 0 이어도) · 못 읽음 · 첫 수집 전 표지 · 부분 합 수 · 법인 행 보류 사유', () => {
  const corp = (sid) => corpOf({ services: [S(sid, 'ERP', { globalId: 'g1' })], folderRules: [{ prefix: '/ERP', serviceId: sid }] });
  const map = { globals: [{ id: 'g1', name: 'ERP', tier: 2, owner: '' }], settings: {}, corps: { A: corp('sa'), B: corp('sb'), C: corp('sc') } };
  const vm = (c, i) => ({ key: `iu:${c}:${i}`, keyKind: 'instanceUuid', kind: 'vm', corp: c, name: `erp-${i}`, folderPath: '/ERP', powered: true, cores: 2, memGB: 4, storageGB: 10, usage: { state: 'ok', cpuPct: 50, memPct: 50 } });
  const inv = buildInventory({ members: [vm('A', 1), vm('A', 2)], map, unreadCorps: new Set(['C']), corpHold: new Map([['B', 'corp-pending']]) });
  const g = inv.global.globals[0];
  assert.deepEqual(Object.keys(inv.global.cells.g1).sort(), ['A', 'B', 'C'], '예전에는 A 만 칸이 있었다');
  assert.equal(inv.global.cells.g1.B.held, 'corp-pending'); assert.equal(inv.global.cells.g1.B.empty, true); assert.equal(inv.global.cells.g1.B.n, 0);
  assert.equal(inv.global.cells.g1.C.stale, true); assert.equal(inv.global.cells.g1.C.empty, true);
  assert.equal(inv.global.cells.g1.A.empty, undefined); assert.equal(inv.global.cells.g1.A.held, undefined);
  // 빈 칸은 짧은 형태(집계 객체 없음 — 전역 응답이 법인 수 × 전역 수만큼 커지지 않게)
  assert.equal(inv.global.cells.g1.B.alloc, undefined); assert.equal(inv.global.cells.g1.B.backup, undefined);
  assert.ok(JSON.stringify(inv.global.cells.g1.B).length < 120, JSON.stringify(inv.global.cells.g1.B));
  assert.deepEqual(g.partial, { stale: 1, held: 1 });
  assert.equal(g.stat.n.total, 2);
  assert.equal(inv.corps.find((c) => c.vcenterId === 'B').held, 'corp-pending');
  assert.equal(inv.corps.find((c) => c.vcenterId === 'A').held, null);
  // 범위 계정: 범위 밖 법인은 칸 · 부분 합에 넣지 않는다
  const sc = buildInventory({ members: [vm('A', 1)], map, allowed: new Set(['A', 'B']), unreadCorps: new Set(['C']), corpHold: new Map([['B', 'corp-pending']]) });
  assert.deepEqual(Object.keys(sc.global.cells.g1).sort(), ['A', 'B']);
  assert.deepEqual(sc.global.globals[0].partial, { stale: 0, held: 1 });
});

test('D6: 할당 합계의 모름 — vCPU · VM 메모리 · 베어메탈 메모리도 센다(예전에는 스토리지 · 베어메탈 코어만)', () => {
  const map = { globals: [], settings: {}, corps: { A: corpOf({ services: [S('s1', 'ERP')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }], aliases: [{ kind: 'scan', value: 'ERP', serviceId: 's1' }] }) } };
  const members = [
    { key: 'vm:1', kind: 'vm', corp: 'A', name: 'v1', folderPath: '/ERP', powered: true, cores: 4, memGB: 8, storageGB: 10, usage: { state: 'ok' } },
    { key: 'vm:2', kind: 'vm', corp: 'A', name: 'v2', folderPath: '/ERP', powered: true, cores: null, memGB: null, storageGB: null, usage: { state: 'ok' } },
    { key: 'st:b1', kind: 'bm', corp: 'A', name: 'b1', scan: { entryId: 'e1', label: 'ERP' }, powered: true, cores: null, memGB: null, usage: { state: 'ok' } },
  ];
  const a = buildInventory({ members, map }).services[0].stat.alloc;
  assert.deepEqual([a.vcpu, a.vcpuUnknown, a.vmMemGB, a.vmMemUnknown, a.storageUnknown, a.bmCapUnknown, a.bmMemUnknown], [4, 1, 8, 1, 1, 1, 1], JSON.stringify(a));
});

test('D7: 확인 안 됨 원인별 수(범위 안) — 오류 원문을 받지 않는 계정도 띠로 이유를 안다', () => {
  const map = { globals: [], settings: { tagCategory: 'Service' }, corps: {
    A: corpOf({ services: [S('s1', 'ERP')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's1' }] }),
    B: corpOf({ services: [S('s2', 'DB')], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's2' }], tagEnabled: true }) } };
  const members = [
    { key: 'vm:1', kind: 'vm', corp: 'A', name: 'kr-1', folderPath: undefined, tags: [], powered: true, usage: { state: 'ok' } },   // 폴더 경로 모름
    { key: 'vm:2', kind: 'vm', corp: 'B', name: 'kr-2', folderPath: '/x', tags: null, powered: true, usage: { state: 'ok' } },        // 태그 못 읽음
    { key: 'vm:3', kind: 'vm', corp: 'B', name: 'kr-3', folderPath: '/x', tags: null, powered: true, usage: { state: 'ok' } },
  ];
  assert.deepEqual(buildInventory({ members, map }).uncheckedBy, { folder: 1, tag: 2 });
  assert.deepEqual(buildInventory({ members, map, allowed: new Set(['A']) }).uncheckedBy, { folder: 1 }, '범위 밖 법인 수는 싣지 않는다');
});

test('D2 · D7: 라우트 meta — 범위 안 첫 수집 전 · 꺼진 법인 목록과 확인 안 됨 원인별 수', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's1' }] }) } });
    store.snapshot = snapOf({ vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'connected' }, { id: 'vc-p', name: 'vcenter-p', status: 'pending' }, { id: 'vc-d', name: 'vcenter-d', status: 'disabled' }],
      vms: [{ id: 'vc-a:vm-1', vcenterId: 'vc-a', name: 'kr-1', powerState: 'POWERED_ON' }] });   // folderPath 없음 = 모름
    const m = (await call('GET /tools/svc-inventory')).body.meta;
    assert.deepEqual(m.heldCorps.map((x) => [x.vc, x.why]).sort(), [['vc-d', 'corp-disabled'], ['vc-p', 'corp-pending']]);
    assert.deepEqual(m.uncheckedBy, { folder: 1 });
    const scoped = (await call('GET /tools/svc-inventory', { user: { username: 'scoped8c', role: 'admin', scope: { vcenters: ['vc-a'], regions: [], writeVcenters: [] } } })).body.meta;
    assert.deepEqual(scoped.heldCorps, [], '범위 밖 법인의 보류는 싣지 않는다');
  } finally { store.snapshot = prev; }
});

// ───────── D3: CSV 드리프트 칸 ─────────
test('D3: CSV 드리프트 칸 — \'고정 유지\' 로 검토한 드리프트는 \'같음\' 이 아니라 \'다름 — 고정 유지 검토함\'', async () => {
  const prev = store.snapshot;
  try {
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], folderRules: [{ prefix: '/ERP', serviceId: 's1' }] }) },
      pins: { 'iu:vc-a:u1': { serviceId: 's2', corp: 'vc-a', by: 'kim', at: 1, reviewed: true, reviewedAuto: 's1' }, 'iu:vc-a:u2': { serviceId: 's1', corp: 'vc-a', by: 'kim', at: 1 } } });
    store.snapshot = snapOf({ vms: [
      { id: 'vc-a:vm-1', vcenterId: 'vc-a', name: 'erp-01', instanceUuid: 'u1', folderPath: '/ERP', powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 },
      { id: 'vc-a:vm-2', vcenterId: 'vc-a', name: 'erp-02', instanceUuid: 'u2', folderPath: '/ERP', powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096 }] });
    const lines = String((await call('GET /tools/svc-inventory.csv')).body).split('\r\n');
    const l1 = lines.find((l) => l.includes('erp-01')); const l2 = lines.find((l) => l.includes('erp-02'));
    assert.ok(l1.includes('다름 — 고정 유지 검토함(자동: ERP)'), l1);
    assert.ok(!/,같음,/.test(l1), l1);
    assert.ok(/,같음,/.test(l2), '고정과 자동이 정말 같으면 같음');
  } finally { store.snapshot = prev; }
});

// ───────── D4: 폴더 경로 길이 경계 ─────────
test('D4: 폴더 경로를 256자에서 자르지 않는다 — 경계가 아닌 곳에서 걸리지 않고 257자 규칙도 걸리며 · 상한을 넘는 경로는 모름', () => {
  const head = `/${'a'.repeat(250)}`;                    // 251자
  const rule256 = `${head}/eee`;                          // 255자
  const rule257 = `${head}/eeeXY`;                        // 257자(접두 정리가 '/' 를 붙인 경우)
  assert.equal(rule257.length, 257);
  const pathX = `${head}/eeeXYZ/vm-folder`;               // 세그먼트 'eeeXYZ'
  const map = { corps: { A: corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], folderRules: [{ prefix: rule256, serviceId: 's1' }, { prefix: `${head}/eeeXYZ`, serviceId: 's2' }] }) } };
  const idx = buildIndex(map);
  const r = autoResolve({ key: 'vm:1', kind: 'vm', corp: 'A', name: 'x', folderPath: pathX }, idx, {});
  assert.equal(r.serviceId, 's2', `세그먼트 경계가 아닌 '…/eee' 가 '…/eeeXYZ/…' 를 잡으면 안 된다 — ${JSON.stringify(r)}`);
  const idx2 = buildIndex({ corps: { A: corpOf({ services: [S('s1', 'ERP')], folderRules: [{ prefix: rule257, serviceId: 's1' }] }) } });
  assert.equal(autoResolve({ key: 'vm:2', kind: 'vm', corp: 'A', name: 'x', folderPath: `${rule257}/sub` }, idx2, {}).serviceId, 's1', '257자 규칙도 걸린다');
  const long = `/${'b'.repeat(FOLDER_INPUT_MAX + 10)}`;
  const u = autoResolve({ key: 'vm:3', kind: 'vm', corp: 'A', name: 'x', folderPath: long }, idx2, {});
  assert.equal(u.serviceId, null); assert.equal(u.unchecked, true); assert.equal(u.uncheckedBy, 'folder');
  assert.equal(u.reason, 'placement-unknown', '잘라 맞추지 않고 모름');
});

// ───────── D5 · D8: 사유 ─────────
test('D5: 중앙 OME 장치 · 베어메탈로 정한 vCenter 호스트는 \'수동 등록\' 이 아니라 등록부 밖 출처 · 등록부 iDRAC 은 그대로', () => {
  assert.deepEqual(scanInfoOf({ source: 'ome', serverId: 'ome:1' }), { scan: null, scanWhy: 'outside-registry' });
  assert.deepEqual(scanInfoOf({ source: 'vcenter', serverId: 'vc-a:host-1' }), { scan: null, scanWhy: 'outside-registry' });
  assert.deepEqual(scanInfoOf({ source: 'idrac', serverId: 'srv-x' }), { scan: null, scanWhy: undefined }, '등록부 서버의 빈 엔트리는 수동 등록');
  assert.deepEqual(scanInfoOf({ source: 'edge', serverId: 'e1' }, { edgeScan: new Map() }).scanWhy, 'not-reported', '엣지 쪽은 v2.901 그대로');
  const idx = buildIndex({ corps: { A: corpOf() } });
  assert.equal(autoResolve({ key: 'st:x', kind: 'bm', corp: 'A', name: 'x', scan: null, scanWhy: 'outside-registry' }, idx, {}).reason, 'source-outside-registry');
  const inv = buildInventory({ members: [{ key: 'st:x', kind: 'bm', corp: 'A', name: 'x', scan: null, scanWhy: 'outside-registry', powered: true, usage: { state: 'ok' } }], map: { corps: { A: corpOf() } } });
  assert.equal(inv.queues.groups?.[0]?.value ?? inv.queues.unassigned?.[0]?.value, 'outside-registry', JSON.stringify(inv.queues.groups || inv.queues.unassigned));
});

test('D8: 수동 소속(fleet-assign)을 못 읽는 동안 법인이 빈 베어메탈은 \'어느 규칙에도 맞지 않음\' 이 아니다', async () => {
  const prev = store.snapshot;
  const FA = path.join(tmp, 'fleet-assign.json');
  try {
    registry.importServers([{ id: 'srv9', name: 'lone-bm', host: 'https://192.0.2.99', username: 'root', password: 'x', serviceTag: 'TAG9', vcenterId: '' }], 'replace');
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP')] }) } });
    store.snapshot = snapOf();
    const before = (await call('GET /tools/svc-inventory/members', { query: { nocorp: '1' } })).body.members.find((m) => m.name === 'lone-bm');
    assert.equal(before?.reason, 'no-corp', JSON.stringify(before));
    fs.writeFileSync(FA, '{ broken');
    store.snapshot = snapOf();
    const after = (await call('GET /tools/svc-inventory/members', { query: { nocorp: '1' } })).body.members.find((m) => m.name === 'lone-bm');
    assert.equal(after?.reason, 'no-corp-assign-unread', JSON.stringify(after));
    const un = (await call('GET /tools/svc-inventory/queues', { query: { nocorp: '1' } })).body.unassigned;
    assert.ok(un.some((g) => g.kind === 'nocorp' && g.value === 'assign-unread'), JSON.stringify(un));
  } finally { store.snapshot = prev; registry.importServers([], 'replace'); fs.rmSync(FA, { force: true }); for (const f of fs.readdirSync(tmp)) if (f.startsWith('fleet-assign.json.corrupt')) fs.rmSync(path.join(tmp, f), { force: true }); }
});

// ───────── D9: 태그를 읽은 뒤 생긴 VM ─────────
// 반증 1(재설계): 처음 본 시각 비교는 요청 빈도 · 키 전환(iu ↔ vm) · 끄고 켜기에 흔들려 오래된 VM 까지 '확인 안 됨' 으로 만들었다 —
//   수집기가 태그를 읽을 때 있던 VM 목록(tagInv.tagVms)으로만 판정한다. 목록이 없는 보고(구버전 엣지 · 목)는 지금까지처럼 읽은 것으로 본다.
test('D9: 태그를 읽을 때 없던 VM(수집기 tagVms 에 없음)의 빈 태그는 모름 · 목록에 있으면 태그 없음 · 목록이 없는 보고는 지금까지처럼 · 요청 순서와 무관', async () => {
  const prev = store.snapshot;
  const tagInv = (tagVms) => ({ categories: [{ name: 'Service' }], tags: [{ name: 'ERP', cat: 0 }], vmTags: { 'vm-1': [0] }, tagsAt: Date.now() - 60_000, partialTags: false, truncated: { tags: 0 }, ...(tagVms ? { tagVms } : {}) });
  const vmOf = (i) => ({ id: `vc-a:vm-${i}`, vcenterId: 'vc-a', name: `kr-${i}`, folderPath: '/x', powerState: 'POWERED_ON' });
  const snapT = (tagVms, n) => snapOf({ vcenters: [{ id: 'vc-a', name: 'vcenter-a', status: 'connected', tagInv: tagInv(tagVms) }], vms: Array.from({ length: n }, (_, i) => vmOf(i + 1)) });
  const rows = async () => Object.fromEntries((await call('GET /tools/svc-inventory/members', { query: { corp: 'vc-a' } })).body.members.map((m) => [m.name, [m.serviceId, !!m.unchecked, m.uncheckedBy || '']]));
  try {
    setup({ corps: { 'vc-a': corpOf({ services: [S('s1', 'ERP'), S('s2', 'DB')], aliases: [{ kind: 'tag', value: 'ERP', serviceId: 's1' }], nameRules: [{ match: 'prefix', value: 'kr-', serviceId: 's2' }], tagEnabled: true }) }, settings: { tagCategory: 'Service' } });
    // 처음 여는 요청이어도(요청 순서 무관) 목록에 있던 VM 은 '태그 없음' — kr-3 은 태그를 읽은 뒤 생겼다
    store.snapshot = snapT(['vm-1', 'vm-2'], 3);
    assert.deepEqual(await rows(), { 'kr-1': ['s1', false, ''], 'kr-2': ['s2', false, ''], 'kr-3': ['s2', true, 'tag'] });
    assert.deepEqual((await call('GET /tools/svc-inventory')).body.meta.uncheckedBy, { tag: 1 });
    // 태그를 다시 읽었다(목록에 kr-3) — 이제 '읽었고 없음'
    store.snapshot = snapT(['vm-1', 'vm-2', 'vm-3'], 3);
    assert.deepEqual(await rows(), { 'kr-1': ['s1', false, ''], 'kr-2': ['s2', false, ''], 'kr-3': ['s2', false, ''] });
    // 목록이 없는 보고(구버전 엣지 · 목 데이터) — 지금까지처럼 읽은 것으로 본다(모르는 것을 지어내지 않는다)
    store.snapshot = snapT(null, 3);
    assert.deepEqual(await rows(), { 'kr-1': ['s1', false, ''], 'kr-2': ['s2', false, ''], 'kr-3': ['s2', false, ''] });
  } finally { store.snapshot = prev; }
});

test('D9: 수집기 · 엣지 정제 · 판정 — 태그를 읽을 때의 VM 목록', async () => {
  const { tagVmsOf, TAG_VMS_MAX } = await import('../src/tags/collect.js');
  const { sanitizeTagInv } = await import('../src/tags/parse.js');
  const { tagVmKnown } = await import('../src/tags/analyze.js');
  assert.deepEqual(tagVmsOf(['vm-1', '', null, 'x'.repeat(65), 'vm-2']), ['vm-1', 'vm-2']);
  assert.equal(tagVmsOf(Array.from({ length: TAG_VMS_MAX + 5 }, (_, i) => `vm-${i}`)).length, TAG_VMS_MAX);
  const base = { at: 1, tagsAt: 1, categories: [{ name: 'S' }], tags: [{ name: 'A', cat: 0 }], vmTags: { 'vm-1': [0] } };
  const sv = sanitizeTagInv({ ...base, tagVms: ['vm-1', '__proto__', 'a b', 7, 'vm-9'] });
  assert.deepEqual(sv.value.tagVms, ['vm-1', 'vm-9'], '형식이 맞는 참조만(엣지가 보낸 것은 정제)');
  assert.ok(sv.dropped >= 3);
  assert.equal(Object.hasOwn(sanitizeTagInv(base).value, 'tagVms'), false, '구버전 엣지(필드 없음)는 싣지 않는다 — 모른다');
  assert.equal(tagVmKnown({ tagVms: ['vm-1'] }, 'vm-1'), true);
  assert.equal(tagVmKnown({ tagVms: ['vm-1'] }, 'vm-2'), false);
  assert.equal(tagVmKnown({}, 'vm-2'), null);
  assert.equal(tagVmKnown(null, 'vm-2'), null);
  // 반증 2회차 3: 상한에 잘린 목록 — 목록에 없는 VM 을 '그 뒤에 생김' 으로 단정하지 않는다(null)
  assert.equal(tagVmKnown({ tagVms: ['vm-1'], tagVmsTruncated: true }, 'vm-2'), null);
  assert.equal(tagVmKnown({ tagVms: ['vm-1'], tagVmsTruncated: true }, 'vm-1'), true);
  const big = sanitizeTagInv({ ...base, tagVms: Array.from({ length: 50_010 }, (_, i) => `vm-${i}`) }).value;
  assert.equal(big.tagVms.length, 50_000); assert.equal(big.tagVmsTruncated, true);
  assert.equal(sanitizeTagInv({ ...base, tagVms: ['vm-1'], tagVmsTruncated: true }).value.tagVmsTruncated, true, '엣지가 잘렸다고 하면 받는다');
  assert.equal(Object.hasOwn(sanitizeTagInv({ ...base, tagVms: ['vm-1'] }).value, 'tagVmsTruncated'), false);
});

test('D9(반증 2회차 2 → 후속): 태그 인벤토리(tagInv)는 통째로 상시 폴링 응답(롤업 sites — /vcenters · /overview)에 싣지 않는다', async () => {
  const { scopedRollups } = await import('../src/store.js');   // 전체 롤업과 같은 rollupsOf 를 탄다(범위 계정용 공개 진입점)
  const tagInv = { tagsAt: 1, categories: [{ name: 'Service' }], tags: [{ name: 'ERP', cat: 0 }], vmTags: { 'vm-1': [0] }, tagVms: ['vm-1', 'vm-2'], tagVmsTruncated: true };
  const vc = { id: 'vc-a', name: 'a', status: 'connected', location: { region: 'r' }, clusterCfg: { clusters: [{ name: 'c1' }] }, licenses: [{ name: 'vSphere' }], solutions: [{ key: 'nsx' }], tagInv };
  const vcNoTag = { id: 'vc-b', name: 'b', status: 'connected', location: { region: 'r' } };
  const r = scopedRollups({ vcenters: [vc, vcNoTag], hosts: [], vms: [], datastores: [], networks: [], alarms: [] }, new Set(['vc-a', 'vc-b']));
  for (const site of r.sites) {
    assert.equal(Object.hasOwn(site, 'tagInv'), false, `${site.id}: sites 에 tagInv 키 자체가 없다`);
    assert.ok(site.metrics, `${site.id}: metrics 는 그대로 붙는다`);
  }
  const site = r.sites.find((x) => x.id === 'vc-a');
  // 반증(v3.74.0) M8 · M9: tagInv 말고는 원본과 같은 칸 · 같은 값(다른 칸을 함께 빼거나 tagInv 를 다른 이름으로 다시 실으면 실패)
  const { metrics: _m, ...siteRest } = site; const { tagInv: _t, ...vcRest } = vc;
  assert.deepEqual(siteRest, vcRest, '나머지 vCenter 필드는 그대로(tagInv 만 빠진다)');
  assert.equal(vc.tagInv, tagInv, '판정용 원본(스냅샷 vcenters)은 같은 객체 그대로');
  assert.deepEqual(vc.tagInv.tagVms, ['vm-1', 'vm-2']); assert.deepEqual(vc.tagInv.vmTags, { 'vm-1': [0] });
  assert.equal(Object.hasOwn(vc, 'metrics'), false, '원본 vCenter 객체에 metrics 를 붙이지 않는다(사본에만)');
  // 실제 /vcenters · /overview 핸들러(목 스냅샷 · 전체 · 범위 계정)는 test/rollupSitesTagInv3740.test.js 가 본다.
});

test('D9: 태그 수집기(refreshTagInv)를 실제로 불러 — 읽은 때의 VM 목록을 남기고, 예산으로 잘려 직전 연결을 지킬 때는 목록도 직전 그대로', async () => {
  const tags = await import('../src/tags/collect.js');
  const { VCenterClient } = await import('../src/vcenter/restClient.js');
  tags._resetTagInv();
  const P = VCenterClient.prototype;
  const saved = {};
  let slow = false;
  const patch = {
    login: async () => {}, logout: async () => {},
    listTagCategories: async () => ['cat-1'],
    getTagCategory: async (id) => ({ id, name: 'Service', cardinality: 'SINGLE', associable_types: ['VirtualMachine'] }),
    listTags: async () => Array.from({ length: 150 }, (_, i) => `tag-${i}`),
    getTag: async (id) => ({ id, name: id, category_id: 'cat-1' }),
    listAttachedObjectsOnTags: async (ids) => { if (slow) await new Promise((r) => setTimeout(r, 80)); return ids.map((tag_id) => ({ tag_id, object_ids: [{ id: 'vm-1', type: 'VirtualMachine' }] })); },
  };
  for (const k of Object.keys(patch)) { saved[k] = P[k]; P[k] = patch[k]; }
  try {
    const c = { sc: {}, retrieveObjectProps: async () => [], retrieveManyObjectProps: async () => [] };
    const vc = { id: 'vc-tagvms', host: 'https://h', username: 'u', password: 'p' };
    const settings = { tagScan: true, tagRefreshMs: 6 * HOUR };
    const full = await tags.refreshTagInv(c, vc, ['vm-1', 'vm-2'], { now: NOW, settings, budgetMs: 45_000 });
    assert.deepEqual(full.tagVms, ['vm-1', 'vm-2']);
    slow = true;
    const cut = await tags.refreshTagInv(c, vc, ['vm-1', 'vm-2', 'vm-3'], { now: NOW + 6 * HOUR + 60_000, settings, budgetMs: 40 });
    assert.equal(cut.tagsKeptPrev, true);
    assert.deepEqual(cut.tagVms, ['vm-1', 'vm-2'], '직전 연결을 지키면 목록도 그 연결을 읽을 때의 것 — vm-3 은 여전히 모름');
    // 반증 2회차 3: 상한을 넘는 VM 수면 잘림 표시
    slow = false; tags._resetTagInv();
    const many = await tags.refreshTagInv(c, vc, Array.from({ length: tags.TAG_VMS_MAX + 3 }, (_, i) => `vm-${i}`), { now: NOW, settings, budgetMs: 45_000 });
    assert.equal(many.tagVms.length, tags.TAG_VMS_MAX); assert.equal(many.tagVmsTruncated, true);
  } finally { for (const k of Object.keys(saved)) P[k] = saved[k]; tags._resetTagInv(); }
});
