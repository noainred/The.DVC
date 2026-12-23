import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 OS 인벤토리 DB 와 조회 설정을 쓴다
/**
 * vmNatureDbg4Store.test.js — VM 성격 지정이 기대는 **OS 기록**(엣지 결과 · 관측 시각 · 갱신 주기) 쪽 디버깅 4회차(2026-12-23) 확정 결함 고정. 재료 쪽은 vmNatureDbg4Os.test.js.
 *   G 엣지 결과 받기 — 중앙이 이번에 고유 ID 를 못 읽은 VM 이면 엣지가 실은 고유 ID 가 열쇠다(앞 VM 의 열쇠로 적지 않는다)
 *   Q 엣지 결과 보내기 — 지금 VM 의 것이 아닌 결과(그 id 를 다시 받은 다른 VM · 지워진 VM)는 보내지 않는다(저장소에서 지우지는 않는다)
 *   T 포탈 시계가 앞섰다 바로잡힌 뒤 — 새 관측을 그 시각까지 버리지 않는다 · 수집 · 조회 주기도 그 차만큼 멈추지 않는다
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DIR = process.env.CONFIG_DIR;
Object.assign(process.env, { DB_DIR: DIR, DATA_SOURCE: 'live', AUTH_ENABLED: 'false' });
delete process.env.CENTRAL_URL;

const H = 3_600_000; const DAY = 24 * H;
const NOW = Math.floor(Date.now() / H) * H;   // 정시 경계(docs/rules/common.md)

const { store } = await import('../src/store.js');
const { normalizeGos } = await import('../src/inventory/guestDetail.js');
const { osDb, FILE: OS_DB_FILE, OBS_FUTURE_SLACK_MS, _resetOsDb } = await import('../src/inventory/osDb.js');
const REC = await import('../src/inventory/osRecorder.js');
const OSS = await import('../src/inventory/osStore.js');
const ACT = await import('../src/inventory/osActual.js');
const SCAN = await import('../src/inventory/osScanner.js');
const EDGE = await import('../src/central/osScanEdge.js');
const { NATURE_FUTURE_SLACK_MS, osChangeOf } = await import('../src/inventory/natureView.js');

function resetDb() {
  OSS._resetOsStore(); REC._resetOsRecorder(); _resetOsDb(); EDGE._resetOsScanEdgeForTest();
  for (const f of [OS_DB_FILE(), `${OS_DB_FILE()}-wal`, `${OS_DB_FILE()}-shm`, path.join(DIR, 'os-inventory.json'), path.join(DIR, 'os-inventory.json.floor')]) fs.rmSync(f, { recursive: true, force: true });
}
test.after(resetDb);

const VCS = [{ id: 'vcA', name: 'A', status: 'connected' }];
const snapOf = (vms, vcenters = VCS, extra = {}) => ({ source: 'live', vcenters, vms, hosts: [], ...extra });
const vm = (id, uuid, extra = {}) => ({ id: `vcA:${id}`, vcenterId: 'vcA', name: id, instanceUuid: uuid, powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, guestOS: 'CentOS 7 (64-bit)', gos: null, ...extra });
const all = (sql) => osDb().db.prepare(sql).all().map((r) => ({ ...r }));

// ── G 엣지 결과 받기 ────────────────────────────────────────────────────────────

const ROCKY = { os: 'Rocky Linux 9.4 (Blue Onyx)', osId: 'rocky', osVersion: '9.4', kernel: 'Linux 5.14' };
const CENTOS = { os: 'CentOS Linux 7 (Core)', osId: 'centos', osVersion: '7', kernel: 'Linux 3.10' };
const FAIL = { os: '', osId: '', osVersion: '', kernel: '', error: '게스트 로그인 실패' };
/** 엣지 한 요청 — 실제 수신 함수로(정제 · 소유 확인을 지난다). */
const receive = (v, os, { uuid, at, okAt = os.os ? at : null, error = os.error || '' }) => EDGE.receiveOsScanChunk({
  agent: 'e1', body: { chunk: 0, records: [{ vmId: 'vcA:m1', vcenterId: 'vcA', ...(uuid ? { uuid } : {}), ...os, error, at, okAt }] }, snap: snapOf([v]), denied: () => false, now: NOW,
});
const guest = (v) => { const g = OSS.guestOsOf(v); return g ? g.os : null; };
const A = vm('m1', 'uu-A', { name: 'old-appliance' });         // 앞 VM
const B = vm('m1', 'uu-B', { name: 'new-web' });               // 같은 VM id 를 다시 받은 VM
const B0 = { ...B, instanceUuid: '' };                         // 그 VM — 이번 수집에서 고유 ID 를 못 읽었다
const rows = () => { OSS._flushOsStore(); return [all("SELECT vkey, vm_name, COALESCE(os, '') AS os FROM vm_os_guest"), all('SELECT vkey, from_text, to_text FROM vm_os_change')]; };

test('G1 중앙이 고유 ID 를 못 읽은 사이에 온 새 VM 의 결과 — 엣지가 실은 고유 ID 로 적는다(앞 VM 의 열쇠 · 거짓 변경 이력이 아니다) · 고유 ID 가 읽히면 그대로 보이고 다시 받아도 새것 없음', () => {
  resetDb();
  assert.equal(receive(A, CENTOS, { uuid: 'uu-A', at: NOW - 10 * DAY }).kept, 1);
  assert.equal(receive(B0, ROCKY, { uuid: 'uu-B', at: NOW - H }).kept, 1);
  assert.deepEqual(rows(), [[{ vkey: 'uu-B', vm_name: 'new-web', os: ROCKY.os }], []]);
  assert.deepEqual([guest(B0), guest(B), guest(A)], [ROCKY.os, ROCKY.os, null], '고유 ID 가 읽힌 뒤에도 이 VM 의 결과다 · 앞 VM 의 것은 아니다');
  assert.deepEqual([receive(B, ROCKY, { uuid: 'uu-B', at: NOW - H }).same, receive(B0, ROCKY, { uuid: 'uu-B', at: NOW - H }).same], [1, 1]);
  // 새 VM 의 조회가 실패한 결과도 새 VM 의 것이다 — 앞 VM 의 OS 를 잇지 않는다
  resetDb(); receive(A, CENTOS, { uuid: 'uu-A', at: NOW - 10 * DAY });
  assert.equal(receive(B0, FAIL, { uuid: 'uu-B', at: NOW - H }).kept, 1);
  assert.deepEqual([rows()[0], OSS.scanInfoOf(B)?.error, guest(B)], [[{ vkey: 'uu-B', vm_name: 'new-web', os: '' }], FAIL.error, null]);
});

test('G2 지금 VM 이 어느 쪽인지 중앙이 모르면 나중에 조회한 쪽만 — 고유 ID 가 읽히면 엣지 시계가 늦어도 받는다(OS 도 그대로)', () => {
  resetDb();
  receive(A, CENTOS, { uuid: 'uu-A', at: NOW - 2 * H });
  assert.equal(receive(B0, ROCKY, { uuid: 'uu-B', at: NOW - 5 * H }).same, 1, '앞 VM 의 결과가 더 나중이다 — 아직 바꾸지 않는다');
  assert.equal(receive(B0, ROCKY, { uuid: 'uu-B', at: NOW - 2 * H }).same, 1, '같은 때도');
  assert.deepEqual([guest(A), rows()[0][0].vkey], [CENTOS.os, 'uu-A']);
  assert.equal(receive(B, ROCKY, { uuid: 'uu-B', at: NOW - 5 * H }).kept, 1, '고유 ID 가 읽혔다 — 이 VM 의 결과임이 확실하다');
  assert.deepEqual([rows(), guest(B)], [[[{ vkey: 'uu-B', vm_name: 'new-web', os: ROCKY.os }], []], ROCKY.os]);
  // 조회는 나중인데 OS 를 읽은 때가 앞 VM 의 결과보다 앞이다(그 뒤 실패) — 고유 ID 를 실었으니 그 OS 는 이 VM 의 것이다
  resetDb(); receive(A, CENTOS, { uuid: 'uu-A', at: NOW - 5 * H });
  assert.equal(receive(B0, ROCKY, { uuid: 'uu-B', at: NOW - H, okAt: NOW - 9 * H, error: '시한 초과' }).kept, 1);
  assert.deepEqual([guest(B), OSS.scanInfoOf(B).error], [ROCKY.os, '시한 초과']);
});

test('G3 고유 ID 를 싣지 않는 옛 판 엣지 · 같은 VM 은 예전 그대로 — 옛 결과 재전송은 새것 없음 · 앞 VM 의 OS 를 남긴 실패는 OS 를 비운다 · 같은 VM 의 변경은 이력 한 줄', () => {
  resetDb();
  receive(A, CENTOS, { uuid: 'uu-A', at: NOW - 10 * DAY });
  assert.equal(receive(B, CENTOS, { at: NOW - 10 * DAY }).same, 1, '앞 VM 의 결과를 다시 보냈다');
  assert.equal(receive(B, CENTOS, { at: NOW - H, okAt: NOW - 10 * DAY, error: '로그인 실패' }).kept, 1);
  assert.deepEqual([guest(B), OSS.scanInfoOf(B).error], [null, '로그인 실패'], '앞 VM 의 OS 를 새 VM 에 붙이지 않는다');
  // 같은 VM — 고유 ID 를 이번에 못 읽었어도 합친다
  resetDb(); receive(A, CENTOS, { uuid: 'uu-A', at: NOW - 10 * DAY });
  assert.equal(receive({ ...A, instanceUuid: '' }, ROCKY, { uuid: 'uu-A', at: NOW - H }).kept, 1);
  assert.deepEqual(rows(), [[{ vkey: 'uu-A', vm_name: 'old-appliance', os: ROCKY.os }], [{ vkey: 'uu-A', from_text: CENTOS.os, to_text: ROCKY.os }]]);
  // 누구의 결과인지 모르던 기록(고유 ID 없음)은 막지 않는다(열쇠 규칙의 너그러움) — 그 뒤로는 고유 ID 를 안다
  resetDb(); receive(B0, CENTOS, { at: NOW - 10 * DAY });
  assert.equal(rows()[0][0].vkey, 'vm:vcA:m1');
  assert.equal(receive(B0, FAIL, { uuid: 'uu-B', at: NOW - H }).kept, 1);
  assert.deepEqual([rows()[0][0].vkey, guest(B)], ['uu-B', CENTOS.os]);
});

// ── Q 엣지 결과 보내기 ──────────────────────────────────────────────────────────

test('Q1 스냅샷을 주면 그 id 를 다시 받은 다른 VM 의 결과 · 다 읽은 vCenter 에서 사라진 VM 의 결과를 뺀다 — 고유 ID 를 못 읽은 VM · 못 읽은 vCenter · 첫 병합 전은 그대로 · 저장소에는 남는다', () => {
  resetDb();
  const other = (id, uuid) => ({ ...vm(id, uuid), id: `vcB:${id}`, vcenterId: 'vcB' });
  for (const v of [A, vm('keep', 'uu-k'), vm('blank', 'uu-b'), vm('gone', 'uu-g'), other('b1', 'uu-b1')]) OSS.upsertOs(v, { ...CENTOS, family: '' });
  const now = [B, vm('keep', 'uu-k'), vm('blank', '')];
  const ids = (snap) => OSS.guestRecordsAll(snap).map((r) => r.vmId.slice(4)).sort();
  const both = (st, extra) => [...VCS, { id: 'vcB', name: 'B', status: st, ...extra }];
  assert.deepEqual(ids(snapOf(now, both('error'))), ['b1', 'blank', 'keep'], '다른 VM(m1) · 사라진 VM(gone) 을 뺀다 · 연결 못 한 vCenter 의 것은 둔다');
  assert.deepEqual(ids(snapOf(now, both('connected'))), ['blank', 'keep'], '다 읽은 vCenter 라면 b1 도 사라진 것이다');
  assert.deepEqual(ids(snapOf([], both('connected'), { initial: true })), ['b1', 'blank', 'gone', 'keep', 'm1'], '첫 병합 전 골격 — VM 0대는 사라진 것이 아니다');
  assert.deepEqual([ids(null), ids({ vcenters: VCS }), ids(undefined)].map((x) => x.length), [5, 5, 5], '스냅샷이 없으면 전부');
  assert.equal(OSS.guestRecordsAll(snapOf(now)).find((r) => r.vmId === 'vcA:keep').uuid, 'uu-k');
  assert.equal(OSS.getScanInfo('vcA:m1').os, CENTOS.os, '저장소에서 지우지 않는다(지우면 옛 판 엣지가 다시 보낸 앞 VM 의 결과가 새 VM 에 붙는다)');
});

// ── T 포탈 시계가 앞섰다 바로잡힌 뒤 ─────────────────────────────────────────────

const C7 = { familyName: 'Linux', distroName: 'CentOS Linux', distroVersion: '7', prettyName: 'CentOS Linux 7 (Core)', architecture: 'X86', bitness: '64' };
const R94 = { familyName: 'Linux', distroName: 'Rocky Linux', distroVersion: '9.4', prettyName: 'Rocky Linux 9.4 (Blue Onyx)', architecture: 'X86', bitness: '64' };
const VAGUE = { familyName: 'Linux', distroName: 'CentOS Linux', prettyName: 'CentOS Linux' };   // 판을 모른다 — 확실하지 않은 보고
const gos = (d, at) => normalizeGos({ at, asked: true, parse: 'ok', detailed: d, vapp: null });
const record = (vms, now) => REC.runOsRecordOnce({ now, snap: snapOf(vms), unread: new Map() });
const latest = () => all('SELECT vkey, vm_name, distro_name AS os, observed_at AS obs, conf_at AS conf, since_at AS since FROM vm_os_latest ORDER BY vkey');
const AHEAD = 30 * DAY;

test('T1 시계가 30일 앞선 동안 적은 행 — 바로잡힌 뒤의 새 관측을 곧바로 받는다: 바뀐 OS 는 이력에(앞 관측 시각은 모름) · 같은 OS 는 시각만 바로잡는다', async () => {
  const v = vm('t1', 'uu-t1');
  resetDb();
  assert.equal((await record([{ ...v, gos: gos(C7, NOW + AHEAD) }], NOW + AHEAD)).written, 1);
  const r = await record([{ ...v, gos: gos(R94, NOW) }], NOW);
  assert.deepEqual([r.written, r.changed], [1, 1], '30일 뒤까지 새 보고를 버렸다');
  assert.deepEqual(latest(), [{ vkey: 'uu-t1', vm_name: 't1', os: 'Rocky Linux', obs: NOW, conf: NOW, since: NOW }]);
  assert.deepEqual(all('SELECT at, prev_at FROM vm_os_change'), [{ at: NOW, prev_at: null }], '바뀐 때보다 뒤인 앞 관측 시각은 적지 않는다');
  // 화면까지 — 언제 바뀌었는지 모르니 '지정한 뒤' 라 단정하지 않는다
  const ch = osChangeOf({ seenOs: 'centos|7|', seenOsSrc: 'tools' }, { cur: { label: 'rocky|9.4|', src: 'tools' }, changesOf: () => all('SELECT * FROM vm_os_change'), base: NOW - DAY });
  assert.deepEqual([ch.change.kind, ch.change.at, ch.change.prevAt], ['around', NOW, null]);
  // 같은 OS — 관측 · 기준점 · 처음 본 시각이 미래로 남지 않는다. 간격(3시간)이 안 됐어도 쓴다
  resetDb();
  await record([{ ...v, gos: gos(C7, NOW + AHEAD) }], NOW + AHEAD);
  assert.deepEqual([(await record([{ ...v, gos: gos(C7, NOW) }], NOW)).written, latest()[0], all('SELECT * FROM vm_os_change').length],
    [1, { vkey: 'uu-t1', vm_name: 't1', os: 'CentOS Linux', obs: NOW, conf: NOW, since: NOW }, 0]);
  // 그 뒤는 평소 규칙(원문이 같은 잦은 관측은 쓰지 않는다)
  assert.equal((await record([{ ...v, gos: gos(C7, NOW + H) }], NOW + H)).written, 0);
  assert.equal((await record([{ ...v, gos: gos(C7, NOW + 3 * H) }], NOW + 3 * H)).written, 1);
});

test('T2 바로잡힌 뒤의 첫 보고가 확실하지 않으면 기준점은 그대로 두되 그 시각은 이 관측보다 뒤로 남기지 않는다 — 더 새로운 게스트 조회가 이긴다', async () => {
  const v = vm('t2', 'uu-t2');
  resetDb();
  await record([{ ...v, gos: gos(C7, NOW + AHEAD) }], NOW + AHEAD);
  await record([{ ...v, gos: gos(VAGUE, NOW) }], NOW);
  assert.deepEqual([latest()[0].obs, latest()[0].conf], [NOW, NOW]);
  const g = { ...ROCKY, family: 'Linux', okAt: NOW + 2 * H };
  assert.equal(ACT.pickVmOs(v, {}, { latestOf: REC.osLatestBatch(), guestOf: () => g }).src, 'guest');
  // 평소 — 확실하지 않은 보고는 기준점 시각을 바꾸지 않는다
  resetDb();
  await record([{ ...v, gos: gos(C7, NOW - 9 * H) }], NOW - 9 * H);
  await record([{ ...v, gos: gos(VAGUE, NOW) }], NOW);
  assert.deepEqual([latest()[0].obs, latest()[0].conf], [NOW, NOW - 9 * H]);
});

test('T3 여유(1시간) 안의 앞섬 · 바로잡힌 뒤에도 캐시에서 붙는 그때 보고 — 예전 그대로(다시 쓰지 않는다)', async () => {
  const v = vm('t3', 'uu-t3');
  assert.equal(OBS_FUTURE_SLACK_MS, NATURE_FUTURE_SLACK_MS, '지정 시각의 여유와 같다');
  resetDb();
  await record([{ ...v, gos: gos(C7, NOW + H) }], NOW + H);
  assert.equal((await record([{ ...v, gos: gos(R94, NOW) }], NOW)).written, 0, '한 시간까지는 엇갈림으로 본다');
  assert.equal((await record([{ ...v, gos: gos(R94, NOW - 1) }], NOW - 1)).written, 1, '한 시간을 넘으면 받는다');
  resetDb();
  const old = { ...v, gos: gos(C7, NOW + AHEAD) };
  await record([old], NOW + AHEAD);
  assert.deepEqual([(await record([old], NOW)).written, (await record([old], NOW + 60_000)).written], [0, 0], '틱마다 같은 보고를 다시 쓰지 않는다');
  // 저장 조건 자체 — 기억보다 새 행이 DB 에 있으면(업그레이드 때 두 프로세스가 잠깐 겹침) 몇 시간 늦은 관측이 덮지 않는다
  resetDb();
  await record([{ ...v, gos: gos(C7, NOW - 9 * H) }], NOW - 9 * H);
  osDb().db.prepare('UPDATE vm_os_latest SET observed_at = ?, distro_name = ?').run(NOW, 'Rocky Linux');
  await record([{ ...v, gos: gos(C7, NOW - 4 * H) }], NOW);
  assert.deepEqual(latest().map((r) => [r.os, r.obs]), [['Rocky Linux', NOW]]);
});

test('T4 고유 ID 를 못 읽은 VM — 앞섰던 때의 행은 \'보고가 늦지 않다\' 는 근거가 되지 않는다(그 VM id 를 다시 받은 다른 VM 이 앞 VM 의 행을 덮지 않게) · 이름이 같거나 그때 보고 그대로면 같은 VM', async () => {
  resetDb();
  await record([vm('m9', 'uu-old', { name: 'old', gos: gos(C7, NOW + AHEAD) })], NOW + AHEAD);
  const next = { ...vm('m9', '', { name: 'new' }), gos: gos(R94, NOW) };
  await record([next], NOW);
  assert.deepEqual(latest().map((r) => [r.vkey, r.vm_name, r.os]), [['uu-old', 'old', 'CentOS Linux'], ['vm:vcA:m9', 'new', 'Rocky Linux']]);
  assert.equal(all('SELECT * FROM vm_os_change').length, 0, '다른 VM 끼리 견준 거짓 변경');
  assert.equal(REC.osRowKeyOf(osDb(), next), 'vm:vcA:m9', '읽기도 같은 규칙');
  // 이름이 같으면 같은 VM — 그 행을 바로잡는다
  resetDb();
  await record([vm('m9', 'uu-old', { name: 'old', gos: gos(C7, NOW + AHEAD) })], NOW + AHEAD);
  await record([{ ...vm('m9', '', { name: 'old' }), gos: gos(R94, NOW) }], NOW);
  assert.deepEqual(latest().map((r) => [r.vkey, r.os, r.obs]), [['uu-old', 'Rocky Linux', NOW]]);
  // 접근 불가로 이름이 바뀌었어도 그때 보고가 캐시에서 그대로 붙어 있으면 같은 VM(두 번째 행을 만들지 않는다)
  resetDb();
  await record([vm('m9', 'uu-old', { name: 'old', gos: gos(C7, NOW + AHEAD) })], NOW + AHEAD);
  await record([{ ...vm('m9', '', { name: '/vmfs/volumes/x/old.vmx' }), gos: gos(C7, NOW + AHEAD) }], NOW);
  assert.deepEqual(latest().map((r) => r.vkey), ['uu-old']);
});

test('T5 게스트 조회 결과의 변경 이력 — 앞 결과의 시각이 미래면 적지 않는다', () => {
  resetDb();
  const real = Date.now; const v = vm('t5', 'uu-t5');
  try { Date.now = () => NOW + AHEAD; OSS.upsertOs(v, { ...CENTOS, family: '' }); Date.now = () => NOW; OSS.upsertOs(v, { ...ROCKY, family: '' }); OSS._flushOsStore(); } finally { Date.now = real; }
  assert.deepEqual(all('SELECT at, prev_at, from_text FROM vm_os_change'), [{ at: NOW, prev_at: null, from_text: CENTOS.os }]);
  resetDb();
  try { Date.now = () => NOW - DAY; OSS.upsertOs(v, { ...CENTOS, family: '' }); Date.now = () => NOW; OSS.upsertOs(v, { ...ROCKY, family: '' }); OSS._flushOsStore(); } finally { Date.now = real; }
  assert.deepEqual(all('SELECT at, prev_at FROM vm_os_change'), [{ at: NOW, prev_at: NOW - DAY }]);
});

test('T6 갱신 주기 — 읽은 때가 지금보다 뒤면 곧바로 다시 읽는다 · 주기 안이면 고르지 않고 지나면 고른다(VM 구성 · 호스트 · 경합 · 경로 · 데이터스토어 · 클러스터 · 태그)', async () => {
  const P = 6 * H; const vc = 'vc-t6'; const ref = 'x-1';
  const many = (o) => ({ async retrieveManyObjectProps(type, refs) { o.n += refs.length; return refs.map((r) => ({ ref: r, props: {} })); } });
  const pick = async (file, put, args) => { const m = await import(file); return { read: (now) => put(m, now), due: (now) => m.pickDue(vc, [ref], ...args({ now, periodMs: P, max: 10 })).length === 1 }; };
  const call = async (file, name, key, on) => { const m = await import(file); const o = { n: 0 }; const settings = { [on]: true, [`${key}RefreshMs`]: P, [`${key}PerCycle`]: 10 };
    const run = async (now) => { o.n = 0; await m[name](many(o), vc, [ref], { now, settings }); return o.n > 0; }; return { read: run, due: run }; };
  const { VCenterClient } = await import('../src/vcenter/restClient.js'); const tags = await import('../src/tags/collect.js');
  const proto = VCenterClient.prototype; const saved = {};
  for (const k of ['login', 'logout', 'listTagCategories', 'listTags']) { saved[k] = proto[k]; proto[k] = async () => []; }
  const tagRun = async (now) => { const prev = tags.getTagInv(vc); return (await tags.refreshTagInv({ sc: {}, retrieveObjectProps: async () => [], retrieveManyObjectProps: async () => [] }, { id: vc, host: 'https://h', username: 'u', password: 'p' },
    ['vm-1'], { now, settings: { tagScan: true, tagRefreshMs: P } })) !== prev; };
  const list = {
    'VM 구성(os)': await pick('../src/vmcfg/cache.js', (m, now) => m.put(vc, ref, 'os', { at: now }), (o) => ['os', o]),
    호스트: await pick('../src/hostcfg/cache.js', (m, now) => m.put(vc, ref, { at: now }), (o) => [o]),
    경합: await pick('../src/contention/cache.js', (m, now) => m.put(vc, 'vm', ref, { at: now }), (o) => ['vm', o]),
    경로: await pick('../src/storpath/cache.js', (m, now) => m.put(vc, ref, { at: now }), (o) => [o]),
    데이터스토어: await call('../src/dscfg/collect.js', 'refreshDsCfg', 'dsCfg', 'dsCfgScan'),
    클러스터: await call('../src/clustercfg/collect.js', 'refreshClusterCfg', 'clusterCfg', 'clusterCfgScan'),
    태그: { read: tagRun, due: tagRun },
  };
  try {
    for (const [name, x] of Object.entries(list)) {
      await x.read(NOW + AHEAD);
      assert.equal(await x.due(NOW + AHEAD + P - 1), false, `${name} — 주기 안(앞선 시계)`);
      assert.equal(await x.due(NOW), true, `${name} — 시계가 바로잡혔는데 다시 읽지 않는다`);
      await x.read(NOW);
      assert.equal(await x.due(NOW + P - 1), false, `${name} — 주기 안`);
      assert.equal(await x.due(NOW + P), true, `${name} — 주기가 지났다`);
    }
  } finally { for (const k of Object.keys(saved)) proto[k] = saved[k]; }
});

test('T7 읽기에 실패해 쉬는 대상 — 쉬는 길이만큼만 쉰다: 시계가 바로잡히면 곧바로 다시 묻는다(부가 갱신 공용 추적기 · 호스트 · 호스트 묶음)', async () => {
  const { createRetryTracker, AUX_RETRY_BASE_MS } = await import('../src/dscfg/collect.js');
  const t = createRetryTracker(); t.note('vc', ['a'], { now: NOW + AHEAD, periodMs: 6 * H });
  assert.deepEqual([0, AUX_RETRY_BASE_MS - 1, AUX_RETRY_BASE_MS].map((d) => t.resting('vc', 'a', NOW + AHEAD + d)), [true, true, false]);
  assert.deepEqual([t.resting('vc', 'a', NOW), t.resting('vc', 'b', NOW)], [false, false]);
  const HC = await import('../src/hostcfg/cache.js');
  HC._resetHostCfgCache(); HC.noteTransientFail('vc', 'h1', { now: NOW + AHEAD, periodMs: 6 * H });
  const due = (now) => HC.pickDue('vc', ['h1'], { now, periodMs: 6 * H, max: 5 }).length;
  assert.deepEqual([due(NOW + AHEAD), due(NOW + AHEAD + HC.HOST_RETRY_BASE_MS), due(NOW)], [0, 1, 1]);
  // 호스트 묶음(잠금 모드 등)을 못 읽은 기록 — 다음 주기를 기다리지 않는 규칙도 같은 판정
  const COL = await import('../src/hostcfg/collect.js'); HC._resetHostCfgCache(); COL._resetHostCfgGaps();
  const settings = { hostCfgScan: true, hostCfgRefreshMs: 6 * H, hostCfgPerCycle: 5 }; let broken = true; const asked = [];
  const c = { callRaw: async () => '', async retrieveManyObjectProps(type, refs, paths) { asked.push(paths.length); if (broken && paths.length === 1) throw new Error('일시 실패'); return refs.map((r) => ({ ref: r, props: {} })); } };
  const run = async (now) => { asked.length = 0; await COL.refreshHostCfg(c, 'vcG', ['h1'], { now, settings }); return asked.length > 0; };
  const warn = console.warn; console.warn = () => {};
  try {
    await run(NOW + AHEAD); assert.ok(COL.groupGapOf('vcG', 'h1'), '전제 — 묶음을 못 읽었다');
    HC.put('vcG', 'h1', { at: NOW }); broken = false;   // 본문은 바로잡힌 시계로 방금 읽었다 — 남은 것은 묶음 재시도뿐
    HC.noteTransientFail('vcG', 'h1', { now: NOW + AHEAD, periodMs: 6 * H });   // 앞섰던 때의 '요청 시한으로 쉼' 도 묶음 재시도를 막지 않는다
    assert.equal(await run(NOW + 60_000), true, '묶음 재시도가 앞섰던 때의 시각까지 멈췄다');
    assert.equal(await run(NOW + 120_000), false, '다 읽었으면 다시 묻지 않는다');
  } finally { console.warn = warn; }
});

test('T8 게스트 조회(실제 OS 스캔) — 앞선 시계로 적힌 마지막 실행 시각 · 결과 시각 때문에 그 차만큼 멈추지 않는다', async () => {
  resetDb();
  const FILE = path.join(DIR, 'os-scan.json'); const REG = path.join(DIR, 'vcenters.json');
  const set = (lastRun) => { fs.writeFileSync(FILE, JSON.stringify({ enabled: true, intervalMin: 60, rescanDays: 30, scope: 'all', maxVms: 200, concurrency: 1, lastRun })); SCAN._resetOsScanSettingsCacheForTest(); };
  const keep = store.snapshot; store.snapshot = snapOf([]);
  const log = console.log; const warn = console.warn; console.log = () => {}; console.warn = () => {};
  const ran = async () => { const p = SCAN.osScanTick(); if (p) await p; return p != null; };
  try {
    set(Date.now() + AHEAD); assert.equal(await ran(), true, '앞선 시각까지 주기 조회가 멈췄다');
    set(Date.now() - 30 * 60_000); assert.equal(await ran(), false, '주기 안');
    set(Date.now() - 61 * 60_000); assert.equal(await ran(), true, '주기가 지났다');
    // 다시 조회할 때(기본 30일)가 된 VM 고르기 — 결과 시각이 미래면 고른다 · 갓 조회한 것은 고르지 않는다(vCenter 접속은 실패한다 — 고른 수는 로그가 말한다)
    fs.writeFileSync(REG, JSON.stringify({ vcenters: [{ id: 'vcA', name: 'A', host: 'https://127.0.0.1:9', username: 'u', password: 'p' }] }));
    const list = [['미래', NOW + AHEAD], ['방금', NOW - H], ['30일 지남', NOW - 31 * DAY]].map(([name, at], i) => [vm(`s${i}`, `uu-s${i}`, { name }), at]);
    const real = Date.now; const picked = [];
    console.log = (m) => { const x = /^\[osscan\] vcA 대상 (\d+)/.exec(String(m)); if (x) picked.push(Number(x[1])); };
    for (const [v, at] of list) {
      try { Date.now = () => at; OSS.upsertOs(v, { ...ROCKY, family: '' }); } finally { Date.now = real; }
      store.snapshot = snapOf([v]); const n = picked.length; await SCAN.runOsScanNow('vcA', { trigger: 'manual' }); if (picked.length === n) picked.push(0);
    }
    assert.deepEqual(picked, [1, 0, 1], list.map(([v]) => v.name).join(' · '));
    set(null); fs.writeFileSync(FILE, JSON.stringify({ ...JSON.parse(fs.readFileSync(FILE, 'utf8')), rescanDays: 0 })); SCAN._resetOsScanSettingsCacheForTest(); picked.length = 0;
    await SCAN.runOsScanNow('vcA', { trigger: 'manual' }); assert.deepEqual(picked, [], '다시 조회 안 함(0일)이면 지난 것도 고르지 않는다');
  } finally { console.log = log; console.warn = warn; store.snapshot = keep; fs.rmSync(FILE, { force: true }); fs.rmSync(REG, { force: true }); }
});
