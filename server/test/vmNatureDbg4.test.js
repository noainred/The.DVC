import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 vCenter 등록부 · 지정 파일 · DB 를 쓴다
/**
 * vmNatureDbg4.test.js — 실제 OS · VM 성격 수동 지정, 디버깅 4회차(2026-12-23) 확정 결함 고정. 앞 회차는 vmNatureDbg3.test.js.
 *   R vCenter 등록부(vcenters.json)가 손상이라 옆으로 옮겨지면 '등록 0개' 가 아니라 모름이다 — OS 기록을 지우지 않는다 · 지정은 '정리 대상' 이 아니다
 *   C 지정 파일이 거듭 손상되면 화면들이 **지금** 보존 파일을 말한다(응답 캐시) · 손상 뒤 새 지정이 범위 밖에 있으면 범위 관리자에게도 알린다
 *   U 첫 수집 전 · 다 읽지 못한 vCenter — 고른 VM 이 안 보여도 '없는 VM' 이 아니다(저장 409 · 화면은 고른 것을 남긴다) · 목록 · Summary 는 0 대신 첫 수집 표지를 싣는다
 *   G 없는 VM 의 지정 — 이름은 명단에 마지막으로 있던 이름(지정 때 이름이 아니다 · 감사도) · 마지막으로 본 날은 이어 쓴 목록의 슬롯을 세지 않는다 · 고유 ID 를 잠시 못 읽은 VM 은 다시 등록돼 id 가 바뀌어도 '없음' 이 아니다
 *   T 저장 거절 · 감사의 글 — VM id 를 다시 받은 VM 의 이름을 말한다 · 다시 지정으로 바뀐 앞 제품 이름이 감사에 남는다 · 누가 바꿨는지 단정하지 않는다
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = process.env.CONFIG_DIR;
Object.assign(process.env, { DB_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'mock', API_RATE_DISABLED: 'true' });
delete process.env.CENTRAL_URL;

const H = 3_600_000; const DAY = 24 * H;
const NOW = Math.floor(Date.now() / H) * H;   // 정시 경계(docs/rules/common.md)

const express = (await import('express')).default;
const { store } = await import('../src/store.js');
const { normalizeGos } = await import('../src/inventory/guestDetail.js');
const { natureKey } = await import('../src/inventory/vmNature.js');
const NM = await import('../src/inventory/natureManual.js');
const { FILE: OS_DB_FILE, _resetOsDb } = await import('../src/inventory/osDb.js');
const REC = await import('../src/inventory/osRecorder.js');
const OSS = await import('../src/inventory/osStore.js');
const { loadRegistry, registryLoadError } = await import('../src/vcenter/registry.js');
const { listAudit } = await import('../src/audit.js');
const VT = await import('../src/vmtrack/db.js');
const { takeVmSnapshot } = await import('../src/vmtrack/service.js');

const C7 = { familyName: 'Linux', distroName: 'CentOS Linux', distroVersion: '7', prettyName: 'CentOS Linux 7 (Core)', architecture: 'X86', bitness: '64' };
const uuidOf = (id) => `uu-${id.replace(/[^a-z0-9]/gi, '')}`;
const vm = (id, name, d = C7) => ({ id, vcenterId: id.split(':')[0], name, instanceUuid: uuidOf(id), powerState: 'POWERED_ON', template: false, guestOS: 'Other Linux (64-bit)', cpuCount: 2, memMB: 4096, storageGB: 40,
  toolsStatus: 'RUNNING', toolsVersion: 12352, toolsRunningStatus: 'guestToolsRunning', ...(d ? { gos: normalizeGos({ at: NOW - H, asked: true, parse: 'ok', detailed: d, vapp: null }) } : { gos: null }) });
const VCS = [{ id: 'vc-1', name: 'Seoul', status: 'connected' }, { id: 'vc-2', name: 'Warsaw', status: 'connected' }];
let snapSeq = 0;
const SNAP = (vms, vcenters = VCS) => ({ generatedAt: new Date(NOW + (snapSeq += 1)).toISOString(), source: 'mock', vcenters, hosts: [], datastores: [], alarms: [], networks: [], vms });

const REG = path.join(DIR, 'vcenters.json');
const saveReg = (ids) => fs.writeFileSync(REG, JSON.stringify({ vcenters: ids.map((id) => ({ id, name: id, host: 'https://127.0.0.1' })) }));
const regCopies = () => fs.readdirSync(DIR).filter((n) => n.startsWith('vcenters.json.corrupt.'));
const wipeReg = () => { fs.rmSync(REG, { recursive: true, force: true }); for (const n of regCopies()) fs.rmSync(path.join(DIR, n), { recursive: true }); };
/** 등록부 손상 — 화면 · 폴러가 등록부를 읽는 순간 vcenter/registry.js 가 옆으로 옮긴다(운영에서는 몇 초 안). */
function breakReg() {
  const err = console.error; const warn = console.warn; console.error = () => {}; console.warn = () => {};
  try { fs.writeFileSync(REG, '{ "vcenters": [ { "id": "vc-1", '); assert.deepEqual(loadRegistry(), []); } finally { console.error = err; console.warn = warn; }
  assert.deepEqual([fs.existsSync(REG), regCopies().length > 0, !!registryLoadError()], [false, true, true], '전제 — 원본은 보존본으로 옮겨졌고 등록부 모듈은 손상을 안다');
}

const USERS = { fadm: { username: 'fadm', role: 'admin' }, sadm: { username: 'sadm', role: 'admin', scope: { vcenters: ['vc-1'] } },
  radm: { username: 'radm', role: 'admin', scope: { regions: ['Asia'] } }, wadm: { username: 'wadm', role: 'admin', scope: { writeVcenters: ['vc-1'] } }, op: { username: 'op', role: 'operator' } };
const { api } = await import('../src/routes/api.js');
const app = express();
app.use(express.json());
app.use((req, _res, next) => { if (req.headers['x-u']) req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
test.after(() => { srv.close(); });
function send(user, method, url, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port: srv.address().port, path: url, method, headers: { 'x-u': user, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
      let t = ''; res.setEncoding('utf8'); res.on('data', (c) => { t += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch { /* */ } resolve({ status: res.statusCode, body: j }); });
    });
    req.setTimeout(20_000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (data) req.write(data); req.end();
  });
}
const URL = '/api/tools/guest-os/nature'; const SUM = '/api/summary/os-actual'; const VMS = '/api/tools/guest-os/actual-vms';
const FILE = path.join(DIR, NM.NATURE_FILE_NAME); const BASE = path.basename(FILE);
const sibs = () => fs.readdirSync(DIR).filter((n) => n.startsWith(`${BASE}.corrupt.`));
function reset(vms = []) {
  fs.rmSync(FILE, { recursive: true, force: true }); for (const n of sibs()) fs.rmSync(path.join(DIR, n), { recursive: true });
  NM._resetNaturesForTest(); OSS._resetOsStore(); REC._resetOsRecorder(); _resetOsDb();
  for (const f of [OS_DB_FILE(), `${OS_DB_FILE()}-wal`, `${OS_DB_FILE()}-shm`, path.join(DIR, 'os-inventory.json')]) fs.rmSync(f, { recursive: true, force: true });
  wipeReg(); saveReg(['vc-1', 'vc-2']);
  store.snapshot = SNAP(vms);
}
const put = async (nature, vms, user = 'fadm') => {
  const { map } = NM.natureLookup();
  const r = await send(user, 'PUT', URL, { nature, reason: 'r', targets: vms.map((v) => { const e = map.get(natureKey(v.vcenterId, v.instanceUuid)); return { vcenterId: v.vcenterId, vmId: v.id, expectRev: e ? NM.natureRev(e) : null }; }) });
  assert.equal(r.status, 200, JSON.stringify(r.body)); return r;
};

// ── R vCenter 등록부를 못 읽음 ≠ 등록 0개 ────────────────────────────────────────

test('R1 등록부의 vCenter — 손상이라 옆으로 옮겨진 뒤에도 모름(null) · 파일도 보존본도 없으면 빈 목록 · 새로 저장하면 그 목록', () => {
  try {
    wipeReg(); assert.deepEqual(OSS.registryVcIds(), [], '미구성 · 데모 — 등록 0개를 안다');
    saveReg(['vc-1', 'vc-2']); assert.deepEqual(OSS.registryVcIds(), ['vc-1', 'vc-2']);
    saveReg([]); assert.deepEqual(OSS.registryVcIds(), [], '등록을 모두 지운 파일 — 0개를 안다');
    const err = console.error; console.error = () => {};
    try { fs.writeFileSync(REG, '{ "vcenters": ['); assert.equal(OSS.registryVcIds(), null, '손상 — 아직 그 자리'); } finally { console.error = err; }
    breakReg(); assert.equal(OSS.registryVcIds(), null, '손상 — 보존본으로 옮겨진 뒤');
    saveReg(['vc-9']); assert.deepEqual([OSS.registryVcIds(), regCopies().length > 0], [['vc-9'], true], '관리자가 새로 저장한 등록부 — 보존본이 남아 있어도 그 목록이다(v2.612)');
  } finally { wipeReg(); }
});

test('R2 다른 자리의 목록(예제 · 옛 자리)이 대신 답해도 등록부가 손상이면 모름이다', () => {
  // 손상된 등록부 대신 다른 후보가 답하는 것은 기동 때 정해진다(VCENTERS_EXAMPLE_FALLBACK) — 따로 띄운 프로세스에서 본다
  const dir = path.join(DIR, 'r2'); fs.mkdirSync(dir, { recursive: true });
  const src = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'inventory', 'osStore.js');
  const ask = () => {
    const r = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', `const m = await import(${JSON.stringify(src)}); console.log('R2=' + JSON.stringify(m.registryVcIds())); process.exit(0);`],
      { env: { ...process.env, CONFIG_DIR: dir, DB_DIR: dir, VCENTERS_EXAMPLE_FALLBACK: 'true', NODE_OPTIONS: '' }, encoding: 'utf8', timeout: 60_000 });
    const m = /R2=(.*)/.exec(r.stdout || ''); assert.ok(m, r.stderr); return JSON.parse(m[1]);
  };
  const ids = ask(); assert.ok(Array.isArray(ids) && ids.length > 0, '전제 — 등록부가 없으면 예제 목록이 답한다');
  fs.writeFileSync(path.join(dir, `vcenters.json.corrupt.${NOW}`), '{ 깨짐');
  assert.equal(ask(), null, '보존본만 남음 — 예제 목록에 없는 vCenter 를 지워진 것으로 보면 안 된다');
});

test('R3 등록부가 손상된 동안의 정리 — OS 기록 · 게스트 조회 결과를 지우지 않고, 등록부를 되돌리면 꺼진 VM 의 OS 도 그대로다(등록에서 정말 뺀 vCenter 는 지운다)', async () => {
  const a = vm('vc-1:a', 'a'); const b = vm('vc-2:b', 'b'); const g = vm('vc-2:g', 'g', null);
  try {
    reset([a, b, g]);
    assert.equal((await REC.runOsRecordOnce({ snap: store.get(), now: NOW })).written, 2);
    OSS.upsertOs(g, { os: 'Ubuntu 22.04', family: 'Ubuntu', at: NOW - H });
    assert.ok(OSS.getScanInfo('vc-2:g')?.os, '전제 — 게스트 조회 결과가 있다');
    const rows = () => ['vc-1:a', 'vc-2:b'].map((id) => !!REC.osLatestByKey(id.split(':')[0], uuidOf(id)));
    breakReg();
    const empty = SNAP([], []);   // 등록부를 빈 목록으로 읽은 수집기가 만드는 스냅샷
    const r = await REC.runOsRecordOnce({ snap: empty, now: NOW + 600_000, prune: true });
    assert.deepEqual([r.ok, r.prune?.removedVcenter, r.prune?.removedVm, r.prune?.keptUnread], [true, 0, 0, 2]);
    assert.deepEqual(rows(), [true, true], '등록부를 못 읽은 것이지 vCenter 가 빠진 것이 아니다');
    const p = OSS.pruneMissing(empty, { registryIds: OSS.registryVcIds() });
    assert.deepEqual([p.removed, p.keptUnread], [0, 1]); assert.ok(OSS.getScanInfo('vc-2:g')?.os);
    // 대조 — 읽히는 등록부에서 vc-2 를 뺐다
    wipeReg(); saveReg(['vc-1']);
    const only1 = SNAP([a], [VCS[0]]);
    assert.equal((await REC.runOsRecordOnce({ snap: only1, now: NOW + 1_200_000, prune: true })).prune?.removedVcenter, 1);
    assert.deepEqual(rows(), [true, false]);
    assert.equal(OSS.pruneMissing(only1, { registryIds: OSS.registryVcIds() }).removedVcenter, 1);
  } finally { reset(); wipeReg(); }
});

test('R4 등록부가 손상된 동안의 지정 — \'확인 못 함\'(vCenter 를 다 읽지 못함) · \'정리 대상 — 등록에서 빠짐\' 이 아니다 · Summary 의 칸도 같다', async () => {
  const a = vm('vc-1:a', 'a'); const b = vm('vc-2:b', 'b');
  try {
    reset([a, b]); await put('appliance', [a, b]);
    const see = async () => {
      const l = (await send('fadm', 'GET', URL)).body; const s = (await send('fadm', 'GET', SUM)).body;
      const e = Object.fromEntries(Object.entries(s.natureReview.effect).filter(([, n]) => n));
      return [l.rows.map((x) => `${x.vcenterId} ${x.state} ${x.why.join('+')} ${x.present}`), e];
    };
    breakReg(); store.snapshot = SNAP([], []);
    assert.deepEqual(await see(), [['vc-1 unknown unread null', 'vc-2 unknown unread null'], { unread: 2 }]);
    // 대조 — 읽히는 등록부에서 vc-2 를 뺐으면 정리 대상이다
    wipeReg(); saveReg(['vc-1']); store.snapshot = SNAP([a], [VCS[0]]);
    const [rows, e] = await see();
    assert.deepEqual([rows.sort(), e], [['vc-1 ok  true', 'vc-2 cleanup vcRemoved false'], { outWarn: 1, gone: 1 }]);
  } finally { reset(); wipeReg(); }
});

// ── C 지정 파일의 손상 안내 ─────────────────────────────────────────────────────

test('C1 지정 파일이 거듭 손상되면 — 지정 목록 · VM 목록 · Summary 가 곧바로 새 보존 파일을 말한다 · 새 것을 지우면 남은 것을', async () => {
  const a = vm('vc-1:a', 'a'); let mono = 0;
  const err = console.error; const warn = console.warn; console.error = () => {}; console.warn = () => {};
  try {
    reset([a]); NM._setNaturesRacyMsForTest(0); NM._setNaturesClockForTest(() => mono);
    const names = async () => { const [l, v, s] = [(await send('fadm', 'GET', URL)).body, (await send('fadm', 'GET', VMS)).body, (await send('fadm', 'GET', SUM)).body]; return [l.corruptFile?.name, v.natureCorruptFile?.name, s.natureCorruptFile?.name]; };
    fs.writeFileSync(FILE, '{ "items": [ 첫 번째'); const first = await names();
    const [A] = sibs(); assert.deepEqual([first, sibs().length], [[A, A, A], 1]);
    while (Date.now() <= Number(A.split('.').pop())) await new Promise((r) => setTimeout(r, 2));   // 보존 이름은 ms
    fs.writeFileSync(FILE, '{ "items": [ 고치다 또 틀림'); const second = await names();   // 같은 스냅샷 · 응답 캐시(12초) 안
    const B = sibs().find((x) => x !== A); assert.ok(B, '두 번째 보존 파일');
    assert.deepEqual(second, [B, B, B], '첫 보존 파일을 말하면 옛 파일을 고치게 된다');
    fs.rmSync(path.join(DIR, B)); mono += 31_000;   // 다시 읽기 간격(30초) 뒤
    assert.deepEqual(await names(), [A, A, A]);
  } finally { console.error = err; console.warn = warn; NM._setNaturesRacyMsForTest(); NM._setNaturesClockForTest(); reset(); wipeReg(); }
});

test('C2 손상 안내 — 범위 관리자에게는 늘 \'모든 범위가 함께 쓰는 파일\' 표지를 준다(되돌리면 다른 법인의 지정이 덮인다 · 범위 밖에 지정이 있는지는 드러내지 않는다 · 세 응답)', async () => {
  const a = vm('vc-1:a', 'a'); const e = vm('vc-2:e', 'e'); const f = vm('vc-2:f', 'f');
  try {
    reset([a, e, f]); fs.writeFileSync(path.join(DIR, `${BASE}.corrupt.${NOW - DAY}`), '{ 깨짐'); NM._resetNaturesForTest();
    const see = async (u) => { const [l, v, s] = [(await send(u, 'GET', URL)).body, (await send(u, 'GET', VMS)).body, (await send(u, 'GET', SUM)).body];
      const x = [[l.corruptNow, l.corruptShared], [v.natureCorruptNow, v.natureCorruptShared], [s.natureCorruptNow, s.natureCorruptShared]];
      assert.deepEqual([x[1], x[2]], [x[0], x[0]], '세 응답이 같은 말'); return x[0]; };
    assert.deepEqual([await see('fadm'), await see('sadm')], [[undefined, undefined], [undefined, true]], '새 지정 없음');
    await put('appliance', [e, f]);
    assert.deepEqual([await see('fadm'), await see('sadm')], [[2, undefined], [undefined, true]], '범위 밖에 새 지정이 생겨도 범위 관리자의 응답은 앞과 같다(드러나지 않는다)');
    await put('appliance', [a]);
    assert.deepEqual([await see('fadm'), await see('sadm')], [[3, undefined], [1, true]]);
    await put('auto', [e, f]);
    assert.deepEqual([await see('fadm'), await see('sadm')], [[1, undefined], [1, true]]);
    for (const n of sibs()) fs.rmSync(path.join(DIR, n)); NM._resetNaturesForTest(); await put('appliance', [e]);
    assert.deepEqual([await see('fadm'), await see('sadm')], [[undefined, undefined], [undefined, undefined]], '손상이 아니면 싣지 않는다');
  } finally { reset(); wipeReg(); }
});

// ── U 첫 수집 전 · 다 읽지 못한 vCenter ─────────────────────────────────────────

const FIRST = '첫 수집이 아직 끝나지 않아 고른 VM 을 찾을 수 없습니다(수집이 끝난 뒤 다시 시도하세요) — 아무것도 바꾸지 않았습니다.';
const REGION = [{ ...VCS[0], location: { region: 'Asia' } }, { ...VCS[1], location: { region: 'Europe' } }];
/** 기동 직후의 스냅샷 둘 — 생성자의 빈 것(정체성으로 안다) · 등록부의 vCenter 만 있는 골격(initial). */
const BOOTS = [['빈 스냅샷', () => store._bootSnapshot], ['골격', () => ({ ...SNAP([], REGION.map((v) => ({ ...v, status: 'pending' }))), initial: true })]];
const aim = (v, extra = {}) => ({ vcenterId: v.vcenterId, vmId: v.id, uuid: v.instanceUuid, expectRev: null, ...extra });
const key = (v) => { const e = NM.natureLookup().map.get(natureKey(v.vcenterId, v.instanceUuid)); return { vcenterId: v.vcenterId, uuid: v.instanceUuid, expectRev: e ? NM.natureRev(e) : null }; };

test('U1 첫 수집 전의 저장 · 미리 보기 — 409 와 까닭(404 는 화면이 \'VM 이 없어졌다\' 로 읽는다) · 어느 id 든 같은 답 · 지정(고유 ID)에 하는 되돌리기 · 다시 확인은 받는다 · 첫 병합 뒤에는 그대로', async () => {
  const a = vm('vc-1:a', 'a'); const e = vm('vc-2:e', 'e'); const none = vm('vc-1:none', 'none'); const out = vm('vc-9:x', 'x');
  try {
    for (const [what, boot] of BOOTS) {
      reset([a, e]); await put('appliance', [a, e]); const before = NM.natureLookup().map.size;
      store.snapshot = boot(); assert.equal(store.beforeFirstCollection(), true, `전제 — ${what}`);
      const save = (u, vms) => send(u, 'PUT', URL, { nature: 'appliance', reason: 'r', targets: vms.map((v) => aim(v)) });
      const said = [];
      for (const [u, vms] of [['fadm', [a]], ['fadm', [none]], ['fadm', [out]], ['sadm', [a]], ['sadm', [e]], ['sadm', [out]], ['radm', [a]], ['radm', [e]]]) { const r = await save(u, vms); said.push([r.status, r.body.code, r.body.reason]); }
      assert.deepEqual(said, said.map(() => [409, 'nature-vc-unread', FIRST]), `${what} — 있는 VM · 없는 VM · 범위 밖이 같은 답(존재를 흘리지 않는다)`);
      const pv = await send('fadm', 'POST', `${URL}/preview`, { nature: 'general', targets: [{ vcenterId: 'vc-1', vmId: a.id }] });
      assert.deepEqual([pv.status, pv.body.reason], [409, FIRST], `${what} — 미리 보기도 같은 까닭`);
      // VM 목록에서 하는 되돌리기(VM id)는 VM 을 찾아야 한다 · 지정 목록에서 하는 것(고유 ID)은 지정에 하는 쓰기다
      assert.equal((await send('fadm', 'PUT', URL, { nature: 'auto', targets: [aim(a)] })).body.code, 'nature-vc-unread');
      assert.equal((await send('sadm', 'POST', `${URL}/review`, { targets: [key(a)] })).status, 200, `${what} — 다시 확인`);
      assert.equal((await send('sadm', 'PUT', URL, { nature: 'auto', targets: [key(a)] })).status, 200, `${what} — 되돌리기`);
      assert.deepEqual([before, NM.natureLookup().map.size], [2, 1]);
      // 이미 지워진 지정은 첫 수집과 무관하게 없는 것이다 · 범위를 아직 모르는 계정(지역)에는 있는 지정도 없는 지정도 '첫 수집'
      assert.equal((await send('fadm', 'PUT', URL, { nature: 'auto', targets: [{ ...key(a), expectRev: null }] })).status, 404);
      for (const t of [key(e), { vcenterId: 'vc-2', uuid: 'uu-nothing', expectRev: null }]) assert.equal((await send('radm', 'PUT', URL, { nature: 'auto', targets: [t] })).body.code, 'nature-vc-unread', what);
      // 쓰기 범위 밖 지정이 섞였으면 그것부터 — 첫 수집을 기다려도 되지 않는 일이다
      const mix = await send('wadm', 'PUT', URL, { nature: 'auto', targets: [aim(a), key(e)] }); assert.deepEqual([mix.status, mix.body.code], [403, undefined], what);
    }
    store.snapshot = SNAP([a, e], REGION);
    assert.deepEqual([(await send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [aim(none)] })).status, (await send('radm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: [aim(e)] })).status], [404, 404], '첫 병합 뒤 — 없는 VM · 범위 밖은 404');
  } finally { reset(); wipeReg(); }
});

test('U2 다 읽지 못한 vCenter 의 VM — 409 와 그 vCenter 이름(점검 중 · 접속 실패 · 낡은 위임 · 데모로 채움 · 첫 수집 중 · 비활성) · 다 읽은 vCenter 의 없는 VM · 조회 밖 · 등록에서 빠진 vCenter 는 404 · 쓰기 밖은 403', async () => {
  const a = vm('vc-1:a', 'a'); const e = vm('vc-2:e', 'e');
  try {
    reset([a, e]);
    const save = (u, vms) => send(u, 'PUT', URL, { nature: 'appliance', reason: 'r', targets: vms.map((v) => aim(v)) });
    const why = (n) => `지금 VM 목록을 다 읽지 못한 vCenter 의 VM 이 들어 있습니다(${n}) — 그 vCenter 를 읽은 뒤 다시 시도하세요. 아무것도 바꾸지 않았습니다.`;
    for (const vc of [{ status: 'maintenance' }, { status: 'unreachable' }, { stale: true }, { mock: true }, { status: 'pending' }, { status: 'disabled' }]) {
      store.snapshot = SNAP([a], [VCS[0], { ...VCS[1], ...vc }]); const what = JSON.stringify(vc);
      for (const list of [[e], [a, e]]) { const r = await save('fadm', list); assert.deepEqual([r.status, r.body.code, r.body.reason], [409, 'nature-vc-unread', why('Warsaw')], what); }
      assert.equal(NM.natureLookup().map.size, 0, `${what} — 하나라도 걸리면 아무것도 바꾸지 않는다`);
      assert.equal((await send('fadm', 'POST', `${URL}/preview`, { nature: 'general', targets: [{ vcenterId: 'vc-2', vmId: e.id }] })).body.reason, why('Warsaw'));
      assert.deepEqual([(await save('sadm', [e])).status, (await save('wadm', [e])).status, (await save('fadm', [vm('vc-1:none', 'n')])).status, (await save('fadm', [e, vm('vc-1:none', 'n')])).status], [404, 403, 404, 404], `${what} — 조회 밖 404 → 쓰기 밖 403 → 없는 VM 404`);
      assert.equal((await save('fadm', [a])).status, 200, `${what} — 읽은 vCenter 의 VM 은 그대로 저장된다`); await put('auto', [a]);
    }
    // 등록에서 빠진 vCenter 는 '못 읽음' 이 아니다 · 등록부를 못 읽는 동안에는 빠졌는지 모른다
    saveReg(['vc-1']); store.snapshot = SNAP([a], [VCS[0]]); assert.equal((await save('fadm', [e])).status, 404);
    breakReg(); const r = await save('fadm', [e]); assert.deepEqual([r.status, r.body.reason], [409, why('vc-2')], '스냅샷에 없는 vCenter 는 id 로');
    // 여러 곳 — 셋까지 이름
    wipeReg(); const ids = ['vc-1', 'vc-2', 'vc-3', 'vc-4', 'vc-5']; saveReg(ids);
    store.snapshot = SNAP([], ids.map((id) => ({ id, name: `N-${id}`, status: 'unreachable' })));
    assert.equal((await save('fadm', ids.map((id) => vm(`${id}:x`, 'x')))).body.reason, why('N-vc-1 · N-vc-2 · N-vc-3 외 2곳'));
  } finally { reset(); wipeReg(); }
});

test('U4 지정 파일을 한 번도 못 읽었으면 — 지정(고유 ID)에 하는 되돌리기 · 다시 확인을 \'없는 지정\'(404)이라 하지 않는다: 503 과 못 읽음(지정이 있는지 모른다)', async () => {
  const a = vm('vc-1:a', 'a');
  try {
    reset([a]); await put('appliance', [a]); const k = key(a);
    const err = console.error; const warn = console.warn; console.error = () => {}; console.warn = () => {};
    try {
      fs.rmSync(FILE); fs.mkdirSync(FILE); NM._resetNaturesForTest(); store.snapshot = SNAP([]);   // VM 도 지워졌다
      for (const r of [await send('fadm', 'PUT', URL, { nature: 'auto', targets: [k] }), await send('fadm', 'POST', `${URL}/review`, { targets: [k] })]) assert.deepEqual([r.status, r.body.code], [503, 'natureUnreadable']);
    } finally { console.error = err; console.warn = warn; }
  } finally { reset(); wipeReg(); }
});

test('U3 목록 · Summary 의 표지 — 첫 수집 전 initial(범위가 아직 빈 지역 계정 · 고른 vCenter 도) · 다 읽지 못한 vCenter 는 지정할 수 있는 계정의 VM 목록에만', async () => {
  const a = vm('vc-1:a', 'a'); const e = vm('vc-2:e', 'e');
  const sameAs = async (u, what) => assert.deepEqual((await send(u, 'GET', `${VMS}?vcenterId=vc-2`)).body, (await send(u, 'GET', `${VMS}?vcenterId=vc-none`)).body, `${what} ${u} — 범위 밖 vCenter 를 고른 답은 없는 vCenter 를 고른 답과 같다(존재를 흘리지 않는다)`);
  try {
    for (const [what, boot] of BOOTS) {
      reset([a, e]); await put('appliance', [a, e]); store.snapshot = boot();
      for (const u of ['sadm', 'radm']) await sameAs(u, what);
      for (const u of ['fadm', 'sadm', 'radm', 'op']) {
        const got = []; for (const q of [VMS, `${VMS}?vcenterId=vc-1`, URL, SUM]) got.push((await send(u, 'GET', q)).body);
        if (u !== 'radm') assert.deepEqual([...new Set(got[2].rows.map((x) => `${x.state} ${x.why}`))], ['unknown unread'], `${what} ${u} — 지정은 모두 '확인 못 함'(등록에서 빠짐 · 없는 VM 이 아니다)`);
        assert.deepEqual(got.map((x) => [x.initial, x.unreadVcs]), got.map(() => [true, undefined]), `${what} ${u}`);
        // 지정할 수 있는 계정인지는 그대로 답한다 — 빠지면 화면이 고른 것 · 지정 칸 · 적던 사유를 내린다(지역 범위 계정이 고른 vCenter 는 범위가 비어 '범위 밖' 이었다)
        assert.deepEqual(got.slice(0, 2).map((x) => [x.canDesignate, !!x.natureLimits, x.items, x.total]), got.slice(0, 2).map(() => [u !== 'op', u !== 'op', [], 0]), `${what} ${u} — VM 목록`);
      }
    }
    store.snapshot = SNAP([a], [REGION[0], { ...REGION[1], status: 'unreachable' }]);
    const see = async (u, q = VMS) => { const b = (await send(u, 'GET', q)).body; return [b.initial, b.unreadVcs]; };
    assert.deepEqual([await see('fadm'), await see('sadm'), await see('radm'), await see('op')], [[undefined, ['vc-2']], [undefined, undefined], [undefined, undefined], [undefined, undefined]], '범위 안만 · 운영자에게는 싣지 않는다');
    assert.deepEqual([await see('fadm', URL), await see('fadm', SUM)], [[undefined, undefined], [undefined, undefined]]);
    // 못 읽는 동안에도 직전 VM 이 실려 있으면 싣지 않는다(그 목록에 없는 줄은 조건에 맞지 않게 된 것) · 데모로 채운 vCenter 의 VM 은 실제 인벤토리가 아니다
    store.snapshot = SNAP([a, e], [REGION[0], { ...REGION[1], status: 'unreachable', stale: true }]); assert.deepEqual([await see('fadm'), await see('fadm', `${VMS}?q=zzz`)], [[undefined, undefined], [undefined, undefined]]);
    store.snapshot = SNAP([a, e], [REGION[0], { ...REGION[1], mock: true }]); assert.deepEqual(await see('fadm'), [undefined, ['vc-2']]);
    store.snapshot = SNAP([a, e], REGION); assert.deepEqual(await see('fadm'), [undefined, undefined], '다 읽었으면 싣지 않는다');
    for (const u of ['sadm', 'radm']) await sameAs(u, '첫 병합 뒤');
  } finally { reset(); wipeReg(); }
});

// ── G 지금 인벤토리에 없는 VM 의 지정 ─────────────────────────────────────────────

const listOf = async (u = 'fadm') => new Map((await send(u, 'GET', URL)).body.rows.map((r) => [r.uuid, r]));
const track = (vc, ts, slot, live, { added = [], removed = [], carried = false } = {}) => {
  const m = (v) => ({ vmId: v.id, name: v.name, powerState: 'POWERED_ON' });
  return VT.commitSnapshot({ slot, ts, perVc: [{ vcenterId: vc, total: live.length, onCount: 0, added: added.map(m), removed: removed.map(m), live: live.map(m), carried }], totalRow: { total: 0, onCount: 0, added: 0, removed: 0 } }).then((r) => assert.equal(r.ok, true, r.reason));
};
const marked = (list, at) => assert.equal(NM.setNatures(list.map((v) => ({ vcenterId: v.vcenterId, uuid: v.instanceUuid, vmId: v.id, vmName: v.name, expectRev: null })), { nature: 'appliance', reason: 'r' }, 'x', at).ok, true);

test('G1 마지막으로 본 날 — VM 목록을 읽지 못해 이어 쓴 슬롯은 본 때가 아니다(엣지가 끊긴 동안) · 지금 그 VM id 를 다른 VM 이 쓰면 명단에 남은 줄로 말하지 않는다 · 지정한 때보다 이르지 않다', async () => {
  const D0 = NOW - 20 * DAY; const at = (i) => D0 + i * 12 * H; const V = 'vc-g1';
  const a = vm(`${V}:a`, 'a'); const b = vm(`${V}:b`, 'b'); const c = vm(`${V}:c`, 'c'); const x = vm(`${V}:x`, 'x');
  const q = async (list, opt) => Object.fromEntries([...(await VT.lastSeenInRoster(V, list.map(([key, id, since = D0 - H]) => ({ key, vmId: id, since })), opt))].map(([k, y]) => [k, [y.at, y.name]]));
  await track(V, at(0), 'g1-00', [a, b, c]);
  await track(V, at(1), 'g1-01', [a, b, c]);
  for (const i of [2, 3, 4, 5]) await track(V, at(i), `g1-0${i}`, [a, b, c], { carried: true });   // 이틀 동안 끊김 — 마지막 목록을 이어 씀
  assert.deepEqual(await q([['a', a.id]]), { a: [at(1), 'a'] }, '끊긴 동안 — 마지막으로 읽은 슬롯');
  await track(V, at(6), 'g1-06', [b, c], { removed: [a] });   // 돌아와 보니 a 가 없다
  assert.deepEqual(await q([['a', a.id], ['b', b.id]]), { a: [at(1), 'a'], b: [at(6), 'b'] }, '끊기기 전에 마지막으로 본 때(끊긴 동안의 슬롯이 아니다)');
  // 끊긴 뒤에 지정했으면 그때 VM 이 있었다 — 그보다 이른 날을 말하지 않는다
  assert.deepEqual(await q([['a', a.id, at(4) + H]]), { a: [at(4) + H, 'a'] });
  // b 의 id 를 다른 VM 이 받음 — 명단에 남은 줄이 누구 것인지 모른다 · 사라진 행이 있으면(a) 그 행으로 말한다
  assert.deepEqual(await q([['b', b.id], ['a', a.id]], { usedNow: (id) => id === b.id || id === a.id }), { a: [at(1), 'a'] });
  // c 가 새 id(x)로 다시 등록됨 — 이어 보다가, 그 id 의 VM 이 지금 있으면(고유 ID 가 다르다) 앞 id 로 있던 때까지만
  await track(V, at(7), 'g1-07', [b, { ...x, name: 'c' }], { removed: [c], added: [{ ...x, name: 'c' }] });
  assert.deepEqual([await q([['c', c.id]]), await q([['c', c.id]], { usedNow: (id) => id === x.id })], [{ c: [at(7), 'c'] }, { c: [at(6), 'c'] }]);
  // 읽은 슬롯이 하나도 없으면 때를 모른다 — 이름은 안다
  await track('vc-g1b', at(0), 'g1b-0', [vm('vc-g1b:z', 'z')], { carried: true });
  assert.deepEqual([...(await VT.lastSeenInRoster('vc-g1b', [{ key: 'z', vmId: 'vc-g1b:z', since: 0 }])).values()], [{ at: null, name: 'z' }]);
});

test('G2 VM 수량 슬롯 — 지금 읽은 목록이 아닌 vCenter(점검 중 · 접속 실패 · 낡은 위임)에 이월 표시 · 읽은 vCenter 에는 없음 · 수는 그대로 적는다', async () => {
  const ids = ['g2-ok', 'g2-maint', 'g2-down', 'g2-stale']; const vms = ids.map((id) => vm(`${id}:a`, 'a'));
  const snap = (over) => SNAP(vms, ids.map((id) => ({ id, name: id, status: 'connected', ...(over[id] || {}) })));
  const read = async (slot) => { const { db } = await VT.getDb(); return Object.fromEntries(db.prepare("SELECT vcenter_id AS v, carried, total FROM snaps WHERE slot=? AND vcenter_id<>''").all(slot).map((r) => [r.v, [r.carried, r.total]])); };
  const day0 = new Date(NOW - 40 * DAY); day0.setHours(1, 0, 0, 0); const day1 = new Date(day0.getTime() + DAY);
  const r0 = await takeVmSnapshot(snap({}), { now: day0 });
  const r1 = await takeVmSnapshot(snap({ 'g2-maint': { status: 'maintenance' }, 'g2-down': { status: 'unreachable' }, 'g2-stale': { stale: true } }), { now: day1 });
  assert.deepEqual([r0.ok, r1.ok], [true, true]);
  assert.deepEqual(await read(r0.slot), { 'g2-ok': [0, 1], 'g2-maint': [0, 1], 'g2-down': [0, 1], 'g2-stale': [0, 1] });
  assert.deepEqual(await read(r1.slot), { 'g2-ok': [0, 1], 'g2-maint': [1, 1], 'g2-down': [1, 1], 'g2-stale': [1, 1] });
  // 같은 슬롯을 다시 적으면(수동 실행) 그때의 상태로
  await takeVmSnapshot(snap({}), { now: day1 }); assert.deepEqual((await read(r1.slot))['g2-down'], [0, 1]);
});

test('G3 지정한 뒤 이름이 바뀐 VM 이 지워지면 — 지정 목록 · 되돌리기 감사 · 다시 확인 감사 · 파일이 명단의 마지막 이름으로 말한다 · 이력이 모르면 지정 때 이름이라고 밝힌다', async () => {
  const T0 = NOW - 10 * DAY; const V = 'vc-1'; const old = (id, name) => vm(`${V}:${id}`, name);
  const a = old('g3a', 'cache-0066'); const b = old('g3b', 'cache-0067'); const c = old('g3c', 'cache-0068'); const live = old('g3l', 'live');
  try {
    reset([live]); marked([a, b, c, live], T0);
    await track(V, T0 - H, 'g3-0', [a, b, live]); await track(V, T0 + 12 * H, 'g3-1', [{ ...a, name: 'fw-edge-01\u202E' }, { ...b, name: 'cache-0067' }, live]);
    await track(V, T0 + 24 * H, 'g3-2', [{ ...live, name: 'live-new' }], { removed: [{ ...a, name: 'fw-edge-01\u202E' }, b] });
    const rows = await listOf(); const pick = (v) => { const r = rows.get(v.instanceUuid); return [r.state, r.vmName.replace('\u202E', ''), r.lastSeenAt, r.nameAtMark]; };
    assert.deepEqual([pick(a), pick(b), pick(c), pick(live)], [['cleanup', 'fw-edge-01', T0 + 12 * H, undefined], ['cleanup', 'cache-0067', T0 + 12 * H, undefined], ['cleanup', 'cache-0068', null, true], ['ok', 'live', null, undefined]]);
    const lines = () => listAudit({ limit: 500 }).items.filter((x) => x.action === 'os.nature'); const n0 = lines().length;
    const t = (v) => { const e = NM.natureLookup().map.get(natureKey(V, v.instanceUuid)); return { vcenterId: V, uuid: v.instanceUuid, expectRev: NM.natureRev(e) }; };
    assert.equal((await send('fadm', 'POST', `${URL}/review`, { targets: [t(a)] })).status, 200);
    assert.equal(NM.natureLookup().map.get(natureKey(V, a.instanceUuid)).vmName, 'fw-edge-01', '다시 확인이 마지막 이름을 적는다(방향 제어 문자는 뺀다)');
    // 그 vCenter 를 못 읽는 동안에도 이름은 마지막 이름 — 없어졌다고도, 언제 봤다고도 하지 않는다
    store.snapshot = SNAP([], [{ ...VCS[0], status: 'maintenance' }]);
    const un = (await listOf()).get(b.instanceUuid); assert.deepEqual([un.state, un.why.join(), un.vmName, un.lastSeenAt, un.nameAtMark], ['unknown', 'unread', 'cache-0067', null, undefined]);
    const cu = (await listOf()).get(c.instanceUuid); assert.deepEqual([cu.state, cu.vmName, 'nameAtMark' in cu], ['unknown', 'cache-0068', false], '이력이 이름을 몰라도 — 없어진 줄에만 밝힌다');
    assert.equal((await listOf()).get(live.instanceUuid).vmName, 'live-new', '명단의 이름'); store.snapshot = SNAP([live]);
    assert.equal((await send('fadm', 'PUT', URL, { nature: 'auto', targets: [t(a), t(b), t(c), t(live)] })).status, 200);
    const got = lines().slice(0, lines().length - n0).map((x) => `${x.target} | ${x.detail}`).reverse();
    assert.equal(got.length, 5); const has = (re) => got.filter((x) => re.test(x)).length;
    assert.equal(has(/^vc-1\/fw-edge-01 \| 성격 지정 다시 확인함 · 지정 때 이름 cache-0066 — .* · VM 고유 ID uu-vc1g3a$/), 1, got.join('\n'));
    assert.equal(has(/^vc-1\/fw-edge-01 \| 성격 지정 지움 — .*\(여러 건 4건 중 \d\) · 지웠던 지정/), 1, '파일이 이미 마지막 이름을 적었다');
    assert.equal(has(/^vc-1\/cache-0067 \| [^|]*\(여러 건 4건 중 \d\) · 지웠던/), 1, '이름이 바뀌지 않은 VM — 덧붙일 말이 없다');
    assert.equal(has(/^vc-1\/cache-0068 \| [^|]*\(여러 건 4건 중 \d\) · 이름은 지정 때의 것 · 지웠던/), 1, '이력이 모르는 VM');
    assert.equal(has(/^vc-1\/live \| [^|]*\(여러 건 4건 중 \d\) · 지웠던/), 1);
  } finally { reset(); wipeReg(); }
});

test('G3b 지워진 VM 의 VM id 를 지금 다른 VM 이 쓰면 — 지정 목록 · 되돌리기 감사가 그 VM 의 이름 · 명단에 있던 날을 말하지 않는다(지정 때 이름이라고 밝힌다)', async () => {
  const T0 = NOW - 10 * DAY; const V = 'vc-1'; const a = vm(`${V}:g3x`, 'pay-01'); const taker = { ...vm(`${V}:g3x`, 'test-99'), instanceUuid: 'uu-taker' };
  try {
    reset([taker]); marked([a], T0);
    await track(V, T0 + 24 * H, 'g3b-1', [taker]);   // 하루 두 번의 스냅샷 사이에 지워지고 그 id 가 다시 쓰였다 — 명단은 같은 VM 이 이어진 것으로 안다
    const r = (await listOf()).get(a.instanceUuid);
    assert.deepEqual([r.state, r.why.join(), r.vmName, r.lastSeenAt, r.nameAtMark], ['cleanup', 'missing', 'pay-01', null, true]);
    const e = NM.natureLookup().map.get(natureKey(V, a.instanceUuid));
    assert.equal((await send('fadm', 'PUT', URL, { nature: 'auto', targets: [{ vcenterId: V, uuid: a.instanceUuid, expectRev: NM.natureRev(e) }] })).status, 200);
    const line = listAudit({ limit: 5 }).items.filter((x) => x.action === 'os.nature')[0];
    assert.match(`${line.target} | ${line.detail}`, /^vc-1\/pay-01 \| 성격 지정 지움 — 자동 판정으로 · 이름은 지정 때의 것 · 지웠던 지정: .* · VM 고유 ID uu-vc1g3x$/);
  } finally { reset(); wipeReg(); }
});

test('G4 고유 ID 를 이번에 읽지 못한 VM — 다시 등록돼 VM id 가 바뀌었어도 \'없음\' 이 아니다(기록기가 아는 지금 id · 그 행이 없으면 이름) · 정말 지워진 VM 은 다른 VM 의 고유 ID 가 비어 있어도 \'없음\'', async () => {
  const V = 'vc-1'; const blank = (v, over = {}) => ({ ...v, instanceUuid: undefined, ...over });
  const state = async (snap, e) => { store.snapshot = snap; const r = (await listOf()).get(e.instanceUuid); const s = (await send('fadm', 'GET', SUM)).body.natureReview.effect; return [r.state, r.why.join(), s.noKey, s.gone]; };
  const a = vm(`${V}:old`, 'sec-a'); const z = vm(`${V}:z`, 'db-z');
  const NOKEY = ['unknown', 'uuidUnread', 1, 0]; const GONE = ['cleanup', 'missing', 0, 1];
  try {
    // 기록기의 행 있음 — 다시 등록된 뒤 한 번 읽혔다가(행의 VM id 가 새 id) 고유 ID 가 빔 · 이름까지 바뀌어도
    reset([a]); await put('appliance', [a]); const moved = { ...a, id: `${V}:new` };
    await REC.runOsRecordOnce({ now: NOW, snap: SNAP([moved, z]) }); assert.equal(REC.osLatestByKey(V, a.instanceUuid)?.vm_id, moved.id, '전제');
    assert.deepEqual(await state(SNAP([moved, z]), a), ['ok', '', 0, 0], '다시 등록 — 고유 ID 로 붙는다');
    for (const over of [{}, { name: 'renamed-a' }]) assert.deepEqual(await state(SNAP([blank(moved, over), z]), a), NOKEY, JSON.stringify(over));
    assert.deepEqual(await state(SNAP([z]), a), GONE, '지워졌다');
    assert.deepEqual(await state(SNAP([blank(z)]), a), GONE, '다른 VM 의 고유 ID 가 비어 있어도 지워진 VM 은 지워진 것이다');
    assert.deepEqual(await state(SNAP([vm(moved.id, 'other', C7), z].map((v, i) => (i ? v : { ...v, instanceUuid: 'uu-else' }))), a), GONE, '그 id 를 다른 고유 ID 의 VM 이 씀');
    // 행 없음(정리됐다) — 이름으로 · 이름 끝 빈칸 · 다른 vCenter 의 같은 이름은 아니다 · REST vCenter 는 까닭이 다르다
    reset([a]); await put('appliance', [a]); const other = { ...blank(vm('vc-2:x', 'sec-a')) };
    assert.deepEqual(await state(SNAP([blank(moved), z]), a), NOKEY); assert.deepEqual(await state(SNAP([blank(moved, { name: 'sec-a ' }), z]), a), NOKEY);
    assert.deepEqual(await state(SNAP([blank(a, { name: 'renamed-a' }), z]), a), NOKEY, '이름이 바뀌고 행도 없지만 지정이 아는 VM id 그대로');
    assert.deepEqual(await state(SNAP([other, z]), a), GONE); assert.deepEqual(await state(SNAP([blank(moved, { name: 'renamed-a' })]), a), GONE, '이름도 바뀌고 행도 없으면 알 길이 없다(남긴 것)');
  } finally { reset(); wipeReg(); }
});

test('G5 VM 목록의 \'지정이 있지만 쓰지 않음\' — 이미 다른 VM 에 붙어 쓰이는 지정은 옛 VM id 를 받은 VM 에 붙이지 않는다 · 다시 등록돼 id 가 바뀐 VM 은 기록기가 아는 id 로 찾는다', async () => {
  const V = 'vc-1'; const a = vm(`${V}:old`, 'sec-a'); const moved = { ...a, id: `${V}:new` }; const taker = { ...vm(`${V}:old`, 'db-z'), instanceUuid: undefined };
  const list = async (vms) => { store.snapshot = SNAP(vms); return Object.fromEntries((await send('fadm', 'GET', VMS)).body.items.map((r) => [`${r.id} ${r.name}`, [r.manual || null, r.manualUnused || null]])); };
  try {
    reset([a]); await put('appliance', [a]);
    assert.deepEqual(await list([{ ...a, instanceUuid: undefined }]), { 'vc-1:old sec-a': [null, 'appliance'] }, '고유 ID 를 못 읽음 — 지정이 있다고 밝힌다');
    assert.deepEqual(await list([moved, taker]), { 'vc-1:new sec-a': ['appliance', null], 'vc-1:old db-z': [null, null] }, '지정은 다시 등록된 VM 에 붙어 있다 — 옛 id 의 다른 VM 과 무관하다');
    assert.deepEqual(await list([taker]), { 'vc-1:old db-z': [null, 'appliance'] }, '붙은 곳이 없으면 VM id 로');
    await REC.runOsRecordOnce({ now: NOW, snap: SNAP([moved]) });
    assert.deepEqual(await list([{ ...moved, instanceUuid: undefined }]), { 'vc-1:new sec-a': [null, 'appliance'] }, '새 id — 기록기의 행으로 찾는다');
  } finally { reset(); wipeReg(); }
});

// ── T 저장 거절 · 감사의 글 ─────────────────────────────────────────────────────

test('T1 거절 사유 — VM id 를 다시 받은 VM 의 지금 이름(셋까지 · 나머지는 수) · 화면이 목록을 다시 받은 결과를 스스로 말하므로 \'목록을 다시 받은 뒤\' 를 적지 않는다', async () => {
  const old = ['a', 'b', 'c', 'd'].map((n) => vm(`vc-1:${n}`, n));
  try {
    reset(old.map((v, i) => ({ ...v, name: `new-${i + 1}`, instanceUuid: `uu-new${i}` })));
    const go = (vms, extra = {}) => send('fadm', 'PUT', URL, { nature: 'appliance', reason: 'r', targets: vms.map((v) => ({ vcenterId: v.vcenterId, vmId: v.id, uuid: v.instanceUuid, expectRev: null, ...extra })) });
    const say = async (n) => { const r = await go(old.slice(0, n)); assert.deepEqual([r.status, r.body.code, NM.natureLookup().map.size], [409, 'nature-vm-changed', 0]); return r.body.reason; };
    assert.equal(await say(1), '그 사이 VM 1대가 다른 VM 으로 바뀌었습니다(같은 VM id 를 지금은 다른 VM 이 씁니다 — 지금 그 VM: new-1) — 아무것도 바꾸지 않았습니다.');
    assert.equal(await say(4), '그 사이 VM 4대가 다른 VM 으로 바뀌었습니다(같은 VM id 를 지금은 다른 VM 이 씁니다 — 지금 그 VM: new-1 · new-2 · new-3 외 1대) — 아무것도 바꾸지 않았습니다.');
    // 이름이 없는 VM 은 id · 이름은 지정 파일이 적는 글과 같게 정리한다(방향 제어 문자가 문장을 뒤집지 않게)
    store.snapshot = SNAP([{ ...old[0], name: '', instanceUuid: 'uu-x1' }, { ...old[1], name: '\u202Eabc', instanceUuid: 'uu-x2' }]);
    assert.match(await say(2), /지금 그 VM: vc-1:a · abc\) —/);
    store.snapshot = SNAP(old); const os = await go(old, { expectOs: 'rocky|9.4|' });
    assert.deepEqual([os.status, os.body.code], [409, 'nature-os-changed']);
    assert.equal(os.body.reason, '화면이 보이던 OS 와 지금 OS 가 다른 VM 이 4대 있습니다(a — Rocky Linux 9.4 → CentOS 7 · b — Rocky Linux 9.4 → CentOS 7 · c — Rocky Linux 9.4 → CentOS 7 외 1대) — 아무것도 바꾸지 않았습니다.');
    // 판이 다름 — 응답을 잃은 자기 저장과도 부딪친다
    await put('appliance', [old[0]]); const ch = await go([old[0]]);
    assert.deepEqual([ch.status, ch.body.code, ch.body.reason], [409, 'nature-changed', '그 사이 1대의 지정이 바뀌었습니다 — 목록을 다시 받은 뒤 다시 시도하세요.']);
  } finally { reset(); wipeReg(); }
});

test('T2 감사 — 다시 지정 · 되돌리기 · 다시 확인 줄에 앞 제품 이름이 남는다(다시 지정은 항목을 통째로 바꾼다)', async () => {
  const a = vm('vc-1:a', 'a');
  try {
    reset([a]); const T = () => { const e = NM.natureLookup().map.get(natureKey('vc-1', a.instanceUuid)); return { vcenterId: 'vc-1', vmId: a.id, expectRev: e ? NM.natureRev(e) : null }; };
    const ID = ' · VM 고유 ID uu-vc1a';   // 같은 vCenter 에 같은 이름의 VM 이 둘이어도 어느 VM 인지 남는다(되돌린 뒤에는 감사만 남는다)
    const last = () => listAudit({ limit: 5 }).items.filter((x) => x.action === 'os.nature')[0].detail;
    const go = async (method, url, body) => { const r = await send('fadm', method, url, body); assert.equal(r.status, 200, JSON.stringify(r.body)); return last(); };
    assert.equal(await go('PUT', URL, { nature: 'appliance', product: 'Acme Gate 12', reason: '보안 장비', targets: [T()] }), `성격 지정 어플라이언스(Acme Gate 12) · 사유: 보안 장비${ID}`);
    assert.equal(await go('POST', `${URL}/review`, { targets: [{ vcenterId: 'vc-1', uuid: a.instanceUuid, expectRev: T().expectRev }] }).then((x) => x.replace(/지정 \d{4}-\d\d-\d\d/, '지정 날짜')), `성격 지정 다시 확인함 — 어플라이언스(Acme Gate 12) · 지정 날짜 · 사유: 보안 장비${ID}`);
    assert.equal(await go('PUT', URL, { nature: 'appliance', reason: '사유만 고침', targets: [T()] }), `성격 지정 어플라이언스 · 앞 지정: 어플라이언스(Acme Gate 12) · 사유: 사유만 고침${ID}`);
    assert.equal(await go('PUT', URL, { nature: 'general', reason: '아님', targets: [T()] }), `성격 지정 일반 VM · 앞 지정: 어플라이언스 · 사유: 아님${ID}`);
    await go('PUT', URL, { nature: 'appliance', product: 'Acme Gate 13', reason: '새 판', targets: [T()] });
    assert.match(await go('PUT', URL, { nature: 'auto', targets: [T()] }), /^성격 지정 지움 — 자동 판정으로 · 지웠던 지정: 어플라이언스\(Acme Gate 13 · fadm · \d{4}-\d\d-\d\d\) · 사유: 새 판 · VM 고유 ID uu-vc1a$/);
  } finally { reset(); wipeReg(); }
});
