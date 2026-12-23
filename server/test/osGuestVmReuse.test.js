/**
 * osGuestVmReuse.test.js — 게스트 조회 저장소(inventory/osStore.js): **VM id 를 다시 받은 다른 VM** 에 앞 VM 의 결과가 붙지 않는다(실제 OS · VM 성격 지정 디버깅 3회차 C1).
 *   VM id(vCenter 등록 id + moref)는 같은 주소로 vCenter 를 다시 세우면 다른 VM 이 다시 받는다. 예전에는 읽기(guestOsOf)만 고유 ID 를 대조하고 쓰기는 VM id 로만 앞 결과를 찾았다 —
 *   새 VM 의 조회가 실패하면 앞 VM 의 OS 를 남긴 채 열쇠를 새 것으로 바꿔 그 OS 가 새 VM 에 붙었고(지원 종료로 셈), 성공하면 거짓 'OS 변경' 이 이력에 남았다.
 *   R1 조회 실패 · R2 조회 성공(이력) · R3 같은 VM 은 예전 그대로 · R4 고유 ID 를 한 번 못 읽음 · R5 엣지 결과(새 판 · 옛 판) · R6 목록 · 요약 · R7 다시 조회할 대상 · R8 JSON 모드에서 DB 로 옮길 때 ·
 *   R9 엣지 push 가 고유 ID 를 싣는다
 */
import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 DB · JSON 을 쓴다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

Object.assign(process.env, { DATA_SOURCE: 'mock', AUTH_ENABLED: 'false' });
delete process.env.CENTRAL_URL;

const { config } = await import('../src/config.js');
const { store } = await import('../src/store.js');
const { osDb, FILE: DB_FILE, _resetOsDb } = await import('../src/inventory/osDb.js');
const S = await import('../src/inventory/osStore.js');
const { buildOsActual } = await import('../src/inventory/osActual.js');
const scanner = await import('../src/inventory/osScanner.js');
const edge = await import('../src/central/osScanEdge.js');
const push = await import('../src/agent/osScanPush.js');

const H = 3_600_000;
const NOW = Math.floor(Date.now() / H) * H;   // 정시 경계(docs/rules/common.md)
const JSON_FILE = () => path.join(config.configDir, 'os-inventory.json');
const WIN = { os: 'Microsoft Windows Server 2012 R2 Standard', osId: 'windows', osVersion: '6.3.9600', family: 'Windows', kernel: '9600' };
const ROCKY = { os: 'Rocky Linux 9.4 (Blue Onyx)', osId: 'rocky', osVersion: '9.4', family: 'Rocky', kernel: '5.14.0-427' };
const RHEL = { os: 'Red Hat Enterprise Linux 8.10 (Ootpa)', osId: 'rhel', osVersion: '8.10', family: 'RHEL', kernel: '4.18.0' };
const vm = (uuid, name, more = {}) => ({ id: 'vc-1:vm-7', vcenterId: 'vc-1', name, instanceUuid: uuid, host: 'esx1', cluster: 'c1', guestOS: 'Other 5.x or later Linux (64-bit)', powerState: 'POWERED_ON', template: false,
  toolsStatus: 'RUNNING', toolsVersion: 11270, toolsRunningStatus: 'guestToolsRunning', ...more });
const OLD = vm('uu-old', 'old-ad-01', { guestOS: 'Microsoft Windows Server 2012 (64-bit)' });
const NEW = vm('uu-new', 'proxy-appliance');
const SNAP = (...vms) => ({ generatedAt: new Date(NOW).toISOString(), source: 'mock', vcenters: [{ id: 'vc-1', name: 'Seoul', status: 'connected' }], hosts: [], datastores: [], alarms: [], networks: [], vms });
const changes = () => osDb().db.prepare('SELECT vkey, vm_name, from_text, to_text FROM vm_os_change ORDER BY rowid').all().map((r) => ({ ...r }));
const vkeyOf = () => osDb().db.prepare('SELECT vkey FROM vm_os_guest WHERE vm_id = ?').get('vc-1:vm-7')?.vkey;
const ended = (...vms) => { const s = SNAP(...vms); return buildOsActual(s.vms, s.vcenters, { guestOf: S.guestOsOf }).support.vmware; };

function fresh() {
  S._resetOsStore(); _resetOsDb();
  for (const f of [DB_FILE(), `${DB_FILE()}-wal`, `${DB_FILE()}-shm`, `${DB_FILE()}.moved`, JSON_FILE(), `${JSON_FILE()}.floor`]) fs.rmSync(f, { recursive: true, force: true });
}
/** 재시작 — 쌓인 것을 저장하고 메모리를 비운다. */
function restart() { S._flushOsStore(); S._resetOsStore(); _resetOsDb(); }
test.after(() => { S._resetOsStore(); _resetOsDb(); });

test('R1 새 VM 의 조회가 실패하면 앞 VM 의 OS 를 남기지 않는다(재시작 뒤에도) — 같은 VM 이면 남긴다', () => {
  fresh();
  S.upsertOs(OLD, WIN);
  assert.equal(S.guestOsOf(OLD).os, WIN.os);
  assert.equal(S.guestOsOf(NEW), null, '전제 — 읽기는 예전부터 막았다');
  const before = JSON.stringify(ended(NEW));
  const r = S.upsertOs(NEW, null, '게스트 계정 없음');
  assert.deepEqual([r.os, r.osId, r.osVersion, r.family, r.okAt, r.error], ['', '', '', '', null, '게스트 계정 없음'], '앞 VM 의 OS 가 새 VM 의 결과에 남았다');
  assert.equal(S.guestOsOf(NEW), null, '앞 VM 의 OS 가 새 VM 에 붙었다');
  assert.equal(JSON.stringify(ended(NEW)), before, '조회 실패가 지원 상태 수를 바꿨다');
  restart();
  assert.equal(S.guestOsOf(NEW), null, '재시작 뒤 앞 VM 의 OS 가 되살아났다');
  assert.equal(S.scanInfoOf(NEW).error, '게스트 계정 없음', '새 VM 의 실패 기록이 남는다');
  assert.equal(vkeyOf(), 'uu-new');
  S.upsertOs(NEW, null, '다시 실패');
  assert.equal(S.guestOsOf(NEW), null);
});

test('R2 새 VM 의 첫 성공은 변경이 아니다 — 이력에 거짓 줄이 없고, 그 뒤 진짜 변경은 새 VM 의 열쇠로 남는다', () => {
  fresh();
  S.upsertOs(OLD, WIN); S._flushOsStore();
  S.upsertOs(NEW, ROCKY); S._flushOsStore();
  assert.deepEqual(changes(), [], '앞 VM 과 견준 거짓 변경이 남았다');
  assert.equal(S.guestOsOf(NEW).os, ROCKY.os);
  S.upsertOs(NEW, RHEL); S._flushOsStore();
  assert.deepEqual(changes(), [{ vkey: 'uu-new', vm_name: 'proxy-appliance', from_text: ROCKY.os, to_text: RHEL.os }]);
});

test('R3 같은 VM(고유 ID 같음 · 한쪽이 모름)은 예전 그대로 — 실패는 직전 OS 를 남기고 다른 OS 로 성공하면 변경 1행', () => {
  fresh();
  S.upsertOs(OLD, WIN);
  S.upsertOs({ ...OLD, name: 'renamed' }, null, '게스트 로그인 실패');
  assert.deepEqual([S.guestOsOf(OLD).os, S.scanInfoOf(OLD).error, S.scanInfoOf(OLD).vmName], [WIN.os, '게스트 로그인 실패', 'renamed']);
  S.upsertOs(OLD, ROCKY); S._flushOsStore();
  assert.equal(changes().length, 1);
  // 고유 ID 를 모르는 레코드(옛 판) — 막지 않는다(열쇠 규칙의 너그러움)
  fresh();
  S.upsertOs(vm('', 'old-ad-01'), WIN);
  assert.equal(S.guestOsOf(NEW).os, WIN.os);
  S.upsertOs(NEW, null, '실패');
  assert.equal(S.guestOsOf(NEW).os, WIN.os, '고유 ID 를 모르던 레코드의 OS 는 남긴다(uuid 를 늦게 배운 같은 VM)');
  S._flushOsStore();
  assert.equal(vkeyOf(), 'uu-new', '늦게 안 고유 ID 를 적는다');
});

test('R4 고유 ID 를 한 번 못 읽은 사이에 아는 열쇠를 자리표시로 내리지 않는다 — 그 뒤 다른 VM 이 나타나면 붙지 않는다', () => {
  fresh();
  S.upsertOs(OLD, WIN);
  S.upsertOs(vm('', 'old-ad-01'), null, '실패');   // 이번 주기에는 instanceUuid 를 못 읽었다
  S._flushOsStore();
  assert.equal(vkeyOf(), 'uu-old', '아는 고유 ID 를 vm: 자리표시로 덮었다');
  assert.equal(S.guestOsOf(OLD).os, WIN.os);
  assert.equal(S.guestOsOf(NEW), null, '앞 VM 의 OS 가 새 VM 에 붙었다');
});

test('R5 엣지 결과 — 새 VM 의 실패 · 성공 · 옛 판 엣지가 다시 보낸 앞 VM 의 결과 · 앞 VM 의 OS 를 남긴 실패', () => {
  const T = NOW - 5 * H;
  const E = (o, at, okAt, error = '') => ({ os: o?.os || '', osId: o?.osId || '', osVersion: o?.osVersion || '', kernel: o?.kernel || '', at, okAt, error });
  fresh();
  assert.equal(S.ingestEdgeGuest(OLD, E(WIN, T, T)), 'new');
  // 옛 판 엣지(고유 ID 없음)가 한 시간마다 같은 결과를 다시 보낸다 — 새 VM 에 붙이지 않는다
  assert.equal(S.ingestEdgeGuest(NEW, E(WIN, T, T)), 'same');
  assert.equal(S.guestOsOf(NEW), null, '다시 받은 앞 VM 의 결과가 새 VM 에 붙었다');
  // 옛 판 엣지는 새 VM 의 조회가 실패해도 앞 VM 의 OS(성공 시각은 예전)를 남겨 보낸다
  assert.equal(S.ingestEdgeGuest(NEW, E(WIN, T + H, T, '게스트 인증 실패')), 'new');
  assert.equal(S.guestOsOf(NEW), null, '실패에 딸려 온 앞 VM 의 OS 가 붙었다');
  assert.deepEqual([S.scanInfoOf(NEW).error, S.scanInfoOf(NEW).okAt], ['게스트 인증 실패', null]);
  // 새 VM 의 성공 — 이력 없음 · 그 뒤의 진짜 변경만
  assert.equal(S.ingestEdgeGuest(NEW, E(ROCKY, T + 2 * H, T + 2 * H)), 'new');
  S._flushOsStore();
  assert.deepEqual([S.guestOsOf(NEW).os, changes()], [ROCKY.os, []]);
  S.ingestEdgeGuest(NEW, E(RHEL, T + 3 * H, T + 3 * H)); S._flushOsStore();
  assert.deepEqual(changes().map((c) => [c.vkey, c.from_text, c.to_text]), [['uu-new', ROCKY.os, RHEL.os]]);
  // 바로 성공으로 온 경우(앞 VM 의 결과만 있을 때)
  fresh();
  S.ingestEdgeGuest(OLD, E(WIN, T, T));
  S.ingestEdgeGuest(NEW, E(ROCKY, T + H, T + H)); S._flushOsStore();
  assert.deepEqual([S.guestOsOf(NEW).os, changes(), vkeyOf()], [ROCKY.os, [], 'uu-new']);
  // 새 판 엣지의 실패(OS 없음)
  fresh();
  S.ingestEdgeGuest(OLD, E(WIN, T, T));
  S.ingestEdgeGuest(NEW, E(null, T + H, null, '게스트 계정 없음')); restart();
  assert.equal(S.guestOsOf(NEW), null);
  assert.equal(S.scanInfoOf(NEW).error, '게스트 계정 없음');
});

test('R5b 중앙 수신 — 레코드의 고유 ID 가 스냅샷 VM 과 다르면 인벤토리에 없는 VM 으로 센다(같으면 받고 · 없으면 예전대로)', () => {
  fresh(); edge._resetOsScanEdgeForTest();
  const T = NOW - 2 * H;
  const recOf = (more) => ({ vmId: NEW.id, vcenterId: 'vc-1', os: WIN.os, osId: 'windows', osVersion: '6.3.9600', kernel: '9600', at: T, okAt: T, error: '', ...more });
  // 데모 vCenter 는 받지 않으므로 실측 표지의 스냅샷으로
  const snap = { ...SNAP(NEW), source: 'live' };
  const go = (r) => edge.receiveOsScanChunk({ agent: 'edge-1', body: { chunk: 0, records: [r] }, snap, denied: () => false, now: NOW });
  const a = go(recOf({ uuid: 'uu-old' }));
  assert.deepEqual([a.kept, a.unknownVm, S.scanInfoOf(NEW)], [0, 1, null], '앞 VM 의 결과를 새 VM 에 붙였다');
  const b = go(recOf({ uuid: 'uu-new', os: ROCKY.os, osId: 'rocky', osVersion: '9.4' }));
  assert.deepEqual([b.kept, b.unknownVm, S.guestOsOf(NEW).os], [1, 0, ROCKY.os]);
  fresh();
  assert.deepEqual([go(recOf({})).kept, S.guestOsOf(NEW).os], [1, WIN.os], '고유 ID 를 싣지 않는 옛 판 엣지는 예전대로 받는다');
  // 정제 — 자리표시 · 글자가 아닌 값 · 상한을 넘는 값은 '모름'(잘라 받지 않는다)
  for (const u of ['vm:vc-1:vm-7', 7, '', ' ', 'x'.repeat(65), ['uu-old']]) assert.equal(edge.sanitizeOsScanRecord(recOf({ uuid: u }), NOW).rec.uuid, undefined, `uuid ${JSON.stringify(u)}`);
  assert.equal(edge.sanitizeOsScanRecord(recOf({ uuid: ' uu-new ' }), NOW).rec.uuid, 'uu-new');
});

test('R6 목록 · 요약 — 그 id 를 다시 받은 다른 VM 의 이름으로 앞 VM 의 OS 를 보이지 않는다', () => {
  fresh();
  S.upsertOs(OLD, WIN);
  S.upsertOs({ ...vm('uu-9', 'web-01'), id: 'vc-1:vm-9' }, ROCKY);
  const snap = SNAP(NEW, { ...vm('uu-9', 'web-01b'), id: 'vc-1:vm-9' });
  assert.deepEqual(S.getOsResults({ snap }).map((r) => [r.vmId, r.vmName, r.os]), [['vc-1:vm-9', 'web-01b', ROCKY.os]], '앞 VM 의 OS 를 새 VM 이름으로 보였다');
  assert.equal(S.osSummary(null, snap).scanned, 1);
  // 스냅샷을 주지 않으면(저장소 전체 — 진단) 그대로 · 스냅샷에 그 VM 이 없으면 저장값 그대로(예전 규칙)
  assert.equal(S.getOsResults().length, 2);
  assert.equal(S.getOsResults({ snap: SNAP() }).length, 2);
});

test('R7 다시 조회할 대상 — 앞 VM 의 최근 결과가 있어도 새 VM 은 조회한다(같은 VM 이면 재조회 간격을 따른다)', async () => {
  fresh();
  const prevSnap = store.snapshot;
  try {
    scanner.saveOsScanSettings({ enabled: true, scope: 'all', maxVms: 50, rescanDays: 30 });
    S.upsertOs(OLD, WIN);
    store.snapshot = SNAP(OLD);
    const at0 = S.scanInfoOf(OLD).at;
    await scanner.runOsScanNow(null);
    assert.deepEqual([S.scanInfoOf(OLD).os, S.scanInfoOf(OLD).at], [WIN.os, at0], '방금 읽은 같은 VM 을 다시 조회했다');
    store.snapshot = SNAP(NEW);
    await scanner.runOsScanNow(null);
    const r = S.scanInfoOf(NEW);
    assert.ok(r, '새 VM 을 조회하지 않았다 — 앞 VM 의 결과를 이 VM 의 것으로 보았다');
    assert.notEqual(r.os, WIN.os);
  } finally { store.snapshot = prevSnap; }
});

test('R8 JSON 모드에서 DB 로 옮길 때 — DB 의 행이 앞 VM 의 것이면 합치지 않고, 직접 읽지 않은 OS 도 남기지 않는다', () => {
  const lose = () => { S._flushOsStore(); S._resetOsStore(); const f = DB_FILE(); _resetOsDb(); fs.renameSync(f, `${f}.moved`); fs.mkdirSync(f, { recursive: true }); };
  const back = () => { const f = DB_FILE(); fs.rmSync(f, { recursive: true, force: true }); fs.renameSync(`${f}.moved`, f); _resetOsDb(); S._osStoreRetryNow(); S._flushOsStore(); assert.equal(S.osStoreMode(), 'db', '전제 — DB 로 돌아왔다'); };
  // 실패 — JSON 에는 VM 열쇠가 없어 앞 VM 의 OS 를 이어 든 채로 새 열쇠가 적힌다. DB 의 행이 앞 VM 의 것임을 말해 준다
  fresh(); S.upsertOs(OLD, WIN); lose();
  S.upsertOs(NEW, null, '게스트 계정 없음');
  assert.equal(S.osStoreMode(), 'json', '전제 — JSON 모드');
  back();
  assert.equal(S.guestOsOf(NEW), null, 'DB 로 옮기며 앞 VM 의 OS 가 새 VM 에 붙었다');
  assert.equal(S.scanInfoOf(NEW).error, '게스트 계정 없음');
  restart();
  assert.equal(S.guestOsOf(NEW), null);
  // 성공 — 직접 읽은 OS 는 남는다
  fresh(); S.upsertOs(OLD, WIN); lose();
  S.upsertOs(NEW, ROCKY); back();
  assert.deepEqual([S.guestOsOf(NEW).os, vkeyOf()], [ROCKY.os, 'uu-new']);
  // 같은 VM 의 실패 — 예전처럼 합친다(DB 의 OS 를 남긴다)
  fresh(); S.upsertOs(OLD, WIN); lose();
  S.upsertOs(OLD, null, '게스트 로그인 실패'); back();
  assert.deepEqual([S.guestOsOf(OLD).os, S.scanInfoOf(OLD).error], [WIN.os, '게스트 로그인 실패']);
});

test('R9 엣지 push — 그 결과를 낸 VM 의 고유 ID 를 싣는다(모르면 칸 없음)', () => {
  fresh();
  S.upsertOs(OLD, WIN);
  S.upsertOs({ ...vm('', 'no-uuid'), id: 'vc-1:vm-8' }, ROCKY);
  const slim = S.guestRecordsAll().map(push.slimOsRecord);
  assert.deepEqual(slim.map((r) => [r.vmId, r.uuid]), [['vc-1:vm-7', 'uu-old'], ['vc-1:vm-8', undefined]]);
  assert.ok(!('uuid' in slim[1]));
  assert.equal(slim[0].vmName, undefined, '이름 · 위치는 싣지 않는다');
  // 다시 조회한 뒤에는 새 VM 의 것
  S.upsertOs(NEW, null, '실패');
  assert.equal(S.guestRecordsAll().map(push.slimOsRecord)[0].uuid, 'uu-new');
});
