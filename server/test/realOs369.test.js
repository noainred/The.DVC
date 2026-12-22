// v3.69 — 실제 설치 OS 3단계: 저장(os-inventory.db — inventory/osDb.js) · Tools 보고 기록기(osRecorder.js) · 게스트 조회 저장소의 DB 이전(osStore.js).
import './_isolateConfig.js';   // 첫 import — 이 시험은 설정 폴더에 DB · JSON 을 쓴다
import test0 from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { config } from '../src/config.js';
import { normalizeGos } from '../src/inventory/guestDetail.js';
import { osDb, osKeyOf, FILE as DB_FILE, _resetOsDb, CHANGE_KEEP_DAYS } from '../src/inventory/osDb.js';
import { runOsRecordOnce, planVm, osSigOf, idLabel, detailOfRow, osLatestOf, osChangesOf, pruneChanges, osRecorderStatus, REWRITE_MIN_MS, confidentId, differentOs, _resetOsRecorder, _osRecorderMemLoaded } from '../src/inventory/osRecorder.js';
import { identifyOs } from '../src/inventory/osIdentity.js';
import * as osStore from '../src/inventory/osStore.js';
import { openRawDb } from './_rawDb.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../src');
const H = 3_600_000;
// 기준 시각: 실제 시각을 정시 경계로 떨어뜨려 고정(docs/rules/common.md — Date.now() 직접 · 고정 epoch 금지)
const T0 = Math.floor(Date.now() / H) * H - 48 * H;

const L = (distroName, distroVersion, prettyName, kernelVersion = null, extra = {}) => ({ familyName: 'Linux', distroName, distroVersion, prettyName, kernelVersion, architecture: 'X86', bitness: '64', ...extra });
const W = (pretty, kernel, build) => ({ familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', prettyName: pretty, kernelVersion: kernel, buildNumber: build, architecture: 'X86', bitness: '64' });
const gos = (at, detailed, more = {}) => normalizeGos({ at, asked: true, parse: 'ok', detailed, ...more });
const vm = (vc, ref, uuid, g, name = ref) => ({ id: `${vc}:${ref}`, vcenterId: vc, name, instanceUuid: uuid, ...(g ? { gos: g } : {}) });
const snapOf = (vms, vcs = null, extra = {}) => ({ generatedAt: new Date(T0).toISOString(), vcenters: (vcs || [...new Set(vms.map((v) => v.vcenterId))].map((id) => ({ id, status: 'connected' }))), vms, ...extra });
const NO_UNREAD = new Map();
const rec = (snap, now, o = {}) => runOsRecordOnce({ now, snap, unread: NO_UNREAD, registryIds: o.registryIds ?? [...new Set(snap.vcenters.map((v) => v.id))], prune: !!o.prune, ...(o.unread ? { unread: o.unread } : {}) });
const changes = () => osDb().db.prepare('SELECT * FROM vm_os_change ORDER BY id').all();
const latestRows = () => osDb().db.prepare('SELECT * FROM vm_os_latest ORDER BY vc, vkey').all();

/** JSON 을 읽기로 여는 것을 막는다(when() 이 참일 때) — 저장소는 일반 파일인지 보려고 fd 로 연다(v3.76.1 반증 11회차 V2). 되돌리는 함수를 준다. */
function failJsonOpen(J, code, when = () => true) {
  const open0 = fs.openSync; const W = fs.constants.O_WRONLY | fs.constants.O_RDWR;
  fs.openSync = function (f, fl, ...a) { if (when() && String(f) === J && typeof fl === 'number' && !(fl & W)) { const e = new Error(`${code}(시험)`); e.code = code; throw e; } return open0.call(this, f, fl, ...a); };
  return () => { fs.openSync = open0; };
}
// 옆 파일 없음 판 — import 주소의 ?noside 로 가르고(환경 변수가 아니라 · 반증 13회차 F2) 시험 이름 뒤에 표시한다(F1 · 14회차 G1 — realOsStamp3761 과 같다).
const NO_SIDE = new URL(import.meta.url).searchParams.has('noside');
const test = NO_SIDE ? (name, ...a) => test0(`${name} [옆 파일 없음]`, ...a) : test0;   // 표지는 뒤에 — `^` 로 고정한 이름 패턴이 두 판을 함께 고르게(반증 14회차 G1)
function fresh() {
  _resetOsRecorder(); osStore._resetOsStore(); _resetOsDb();
  for (const f of [DB_FILE(), `${DB_FILE()}-wal`, `${DB_FILE()}-shm`, path.join(config.configDir, 'os-inventory.json'), path.join(config.configDir, 'os-inventory.json.floor')]) { try { fs.rmSync(f, { recursive: true, force: true }); } catch { /* */ } }
  // 깨진 JSON 보존본도 — 격리를 끈 한 프로세스 실행(원래 판 + 옆 파일 없음 판이 설정 폴더를 함께 쓴다)에서 앞 판의 보존본이 S14b 의 '하나' 를 깼다(반증 13회차 F2 뒤)
  for (const f of fs.readdirSync(config.configDir)) if (f.startsWith('os-inventory.json.corrupt.')) fs.rmSync(path.join(config.configDir, f), { force: true });
  // 옆 파일 없음 판(realOs369NoSide.test.js — 반증 12회차 D1): 바닥 옆 파일 자리를 막아 그것이 가리던 장치를 혼자서도 시험한다
  if (NO_SIDE) fs.mkdirSync(path.join(config.configDir, 'os-inventory.json.floor'), { recursive: true });
}

const R94 = L('Rocky Linux', '9.4', 'Rocky Linux 9.4 (Blue Onyx)', '5.14.0-427.42.1.el9_4.x86_64');
const R95 = L('Rocky Linux', '9.5', 'Rocky Linux 9.5 (Blue Onyx)', '5.14.0-503.14.1.el9_5.x86_64');
const W19a = W('Windows Server 2019, 64-bit (Build 17763.1879)', '17763.1879', '17763');
const W19b = W('Windows Server 2019, 64-bit (Build 17763.2931)', '17763.2931', '17763');
const W22 = W('Windows Server 2022, 64-bit (Build 20348.3328)', '20348.3328', '20348');
const U4 = L('Ubuntu', '22.04', 'Ubuntu 22.04.4 LTS', '5.15.0-1068-azure');
const U5 = L('Ubuntu', '22.04', 'Ubuntu 22.04.5 LTS', '5.15.0-1070-azure');

/* ─────────────────────────── 열쇠 · 판정 ─────────────────────────── */

test('S1 VM 열쇠 — instanceUuid 가 있으면 그것 · 없으면 vm:<vmId> · \'vm:\' 로 시작하는 uuid 는 uuid 가 아니다 · 둘 다 없으면 null', () => {
  assert.equal(osKeyOf({ id: 'vc:vm-1', instanceUuid: '5003a1b2-0000-1111-2222-333344445555' }), '5003a1b2-0000-1111-2222-333344445555');
  assert.equal(osKeyOf({ id: 'vc:vm-1', instanceUuid: '' }), 'vm:vc:vm-1');
  assert.equal(osKeyOf({ id: 'vc:vm-1', instanceUuid: '   ' }), 'vm:vc:vm-1');
  assert.equal(osKeyOf({ id: 'vc:vm-1', instanceUuid: 'vm:forged' }), 'vm:vc:vm-1', 'uuid 칸에 vm: 을 넣어 다른 VM 의 열쇠를 흉내 내지 못한다');
  assert.equal(osKeyOf({ id: 'vc:vm-1' }), 'vm:vc:vm-1');
  assert.equal(osKeyOf({}), null);
  assert.equal(osKeyOf(null), null);
  assert.equal(osKeyOf({ id: 'x', instanceUuid: 'u'.repeat(100) }).length, 64);
});

test('S2 변경 판정 열쇠 — 종류 · 버전 행 · 에디션만(누적 업데이트 · 포인트 판 · 커널은 변경이 아니다)', () => {
  assert.notEqual(idLabel(R94), idLabel(R95), 'Rocky 9.4 → 9.5 는 변경');
  assert.equal(idLabel(W19a), idLabel(W19b), 'Windows 누적 업데이트(17763.1879 → .2931)는 변경이 아니다 — 매달 행이 쌓인다');
  assert.notEqual(idLabel(W19a), idLabel(W22), '2019 → 2022 는 변경');
  assert.equal(idLabel(U4), idLabel(U5), 'Ubuntu 22.04.4 → 22.04.5 는 같은 버전 행');
  assert.equal(idLabel({ ...R94, kernelVersion: 'other' }), idLabel(R94));
  assert.equal(idLabel(null), null);
  // 원문 열쇠는 커널 · cpe · 아키텍처를 보지 않는다
  assert.equal(osSigOf({ ...R94, kernelVersion: 'x', cpeString: 'y', architecture: 'ARM' }), osSigOf(R94));
  assert.notEqual(osSigOf({ ...R94, distroAddlVersion: '9.4 (Blue Onyx)' }), osSigOf(R94));
  // 행 → 판정 입력이 판정을 바꾸지 않는다(저장 왕복)
  const row = { family_name: R94.familyName, distro_name: R94.distroName, distro_ver: R94.distroVersion, distro_addl: null, pretty: R94.prettyName, kernel: R94.kernelVersion, build: null, arch: 'X86', bitness: '64', cpe: null };
  assert.equal(idLabel(detailOfRow(row)), idLabel(R94));
  assert.equal(detailOfRow({}), null);
});

/* ─────────────────────────── 기록기 ─────────────────────────── */

test('S3 첫 기록 — 보고를 읽은 VM 만 · 첫 관측은 변경이 아니다 · 같은 스냅샷을 다시 읽으면 쓰기 0', async () => {
  fresh();
  const vms = [
    vm('vc-a', 'vm-1', 'u-1', gos(T0, R94)),
    vm('vc-a', 'vm-2', 'u-2', gos(T0, W19a)),
    vm('vc-a', 'vm-3', 'u-3', normalizeGos({ at: T0, asked: true, parse: null })),                // 보고 없음
    vm('vc-a', 'vm-4', 'u-4', normalizeGos({ at: T0, asked: true, parse: 'unreadable' })),        // 읽기 거부
    vm('vc-a', 'vm-5', 'u-5', normalizeGos({ at: T0, asked: true, parse: 'malformed', raw: 'garbage' })),
    vm('vc-a', 'vm-6', 'u-6', null),                                                              // 미수집
    vm('vc-a', 'vm-7', 'u-7', normalizeGos({ at: T0, asked: false })),                            // 묻지 않음
  ];
  const r = await rec(snapOf(vms), T0 + 1000);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.written, 2);
  assert.equal(r.changed, 0);
  const rows = latestRows();
  assert.deepEqual(rows.map((x) => x.vkey), ['u-1', 'u-2']);
  const a = rows[0];
  assert.equal(a.vm_id, 'vc-a:vm-1'); assert.equal(a.distro_name, 'Rocky Linux'); assert.equal(a.kernel, R94.kernelVersion);
  assert.equal(a.since_at, T0); assert.equal(a.observed_at, T0); assert.equal(a.written_at, T0 + 1000); assert.equal(a.parse, 'ok');
  assert.equal(changes().length, 0, '첫 관측을 변경으로 남겼다');
  const again = await rec(snapOf(vms), T0 + 61_000);
  assert.equal(again.written, 0, '같은 스냅샷을 다시 읽었는데 썼다');
  assert.equal(again.rows, 2);
});

test('S4 같은 원문의 새 관측 — REWRITE_MIN_MS 안이면 쓰지 않고, 지나면 관측 시각만 앞으로(처음 본 시각은 그대로) · 오래된 관측은 무시', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0, R94))]), T0);
  const k2 = { ...R94, kernelVersion: '5.14.0-427.50.1.el9_4.x86_64' };   // 커널만 바뀜 — 원문 열쇠 같음
  let r = await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0 + REWRITE_MIN_MS - 1, k2))]), T0 + REWRITE_MIN_MS);
  assert.equal(r.written, 0, '30분 안의 같은 원문을 다시 썼다(엣지 시계가 앞서면 push 마다 쓴다)');
  r = await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0 + REWRITE_MIN_MS, k2))]), T0 + REWRITE_MIN_MS + 1);
  assert.equal(r.written, 1);
  let row = latestRows()[0];
  assert.equal(row.observed_at, T0 + REWRITE_MIN_MS); assert.equal(row.since_at, T0); assert.equal(row.kernel, k2.kernelVersion);
  assert.equal(changes().length, 0, '커널만 바뀐 것을 OS 변경으로 남겼다');
  r = await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0 + 1, R95))]), T0 + 2 * REWRITE_MIN_MS);
  assert.equal(r.written, 0, '더 오래된 관측이 최신값을 덮었다');
  row = latestRows()[0];
  assert.equal(row.distro_ver, '9.4');
});

test('S5 OS 변경 — Rocky 9.4 → 9.5 · 2019 → 2022 는 이력 1행(앞뒤 이름 · 앞 관측 시각) · 누적 업데이트 · 포인트 판 · 칸 모양만 바뀐 것은 이력 없이 갱신', async () => {
  fresh();
  const t1 = T0; const t2 = T0 + 6 * H; const t3 = T0 + 12 * H;
  await rec(snapOf([vm('vc-a', 'r', 'u-r', gos(t1, R94)), vm('vc-a', 'w', 'u-w', gos(t1, W19a)), vm('vc-a', 'u', 'u-u', gos(t1, U4)), vm('vc-a', 'p', 'u-p', gos(t1, R94))]), t1);
  const r2 = await rec(snapOf([
    vm('vc-a', 'r', 'u-r', gos(t2, R95)),
    vm('vc-a', 'w', 'u-w', gos(t2, W19b)),                                       // 누적 업데이트
    vm('vc-a', 'u', 'u-u', gos(t2, U5)),                                         // 포인트 판
    vm('vc-a', 'p', 'u-p', gos(t2, { ...R94, distroAddlVersion: '9.4 (Blue Onyx)' })),   // Tools 판이 바뀌어 칸이 새로 옴
  ]), t2);
  assert.equal(r2.written, 4, '원문이 바뀐 VM 은 30분 안이어도 바로 쓴다');
  assert.equal(r2.changed, 1);
  let ch = changes();
  assert.equal(ch.length, 1);
  assert.deepEqual([ch[0].vkey, ch[0].src, ch[0].at, ch[0].prev_at, ch[0].from_text, ch[0].to_text], ['u-r', 'tools', t2, t1, R94.prettyName, R95.prettyName]);
  assert.equal(ch[0].from_label, idLabel(R94)); assert.equal(ch[0].to_label, idLabel(R95));
  const byKey = Object.fromEntries(latestRows().map((x) => [x.vkey, x]));
  assert.equal(byKey['u-r'].since_at, t2, '바뀐 OS 의 처음 본 시각은 바뀐 관측');
  for (const k of ['u-w', 'u-u', 'u-p']) assert.equal(byKey[k].since_at, t1, `${k}: 같은 OS 인데 처음 본 시각을 바꿨다`);
  assert.equal(byKey['u-w'].pretty, W19b.prettyName);
  await rec(snapOf([vm('vc-a', 'w', 'u-w', gos(t3, W22))]), t3);
  ch = changes();
  assert.equal(ch.length, 2);
  assert.equal(ch[1].from_text, W19b.prettyName); assert.equal(ch[1].to_text, W22.prettyName); assert.equal(ch[1].prev_at, t2);
  // 읽기 함수
  assert.equal(osChangesOf({ vcenterId: 'vc-a', id: 'vc-a:w', instanceUuid: 'u-w' }).length, 1);
  assert.equal(osLatestOf({ vcenterId: 'vc-a', id: 'vc-a:w', instanceUuid: 'u-w' }).pretty, W22.prettyName);
  assert.equal(osLatestOf({ vcenterId: 'vc-b', id: 'vc-b:w', instanceUuid: 'u-w' }), null, '다른 vCenter 의 같은 uuid 는 다른 VM');
});

test('S6 열쇠 바꿈 — instanceUuid 를 못 읽던 VM(vm:<id>)이 uuid 를 얻으면 행을 이어받는다(첫 관측 아님 · 옛 행 지움) · moref 가 바뀐 같은 VM 은 vm_id 만 바뀐다', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'vm-1', '', gos(T0, R94))]), T0);
  assert.deepEqual(latestRows().map((x) => x.vkey), ['vm:vc-a:vm-1']);
  const r = await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0 + H, R95))]), T0 + H);
  assert.equal(r.rekeyed, 1);
  const rows = latestRows();
  assert.deepEqual(rows.map((x) => x.vkey), ['u-1'], '옛 열쇠 행이 남았다');
  assert.equal(changes().length, 1, '열쇠를 바꾼 뒤 OS 변경을 놓쳤다(이어받기)');
  assert.equal(changes()[0].vkey, 'u-1');
  // moref 변경(다시 등록) — 같은 uuid · 새 vmId
  const r2 = await rec(snapOf([vm('vc-a', 'vm-99', 'u-1', gos(T0 + 2 * H, R95))]), T0 + 2 * H);
  assert.equal(r2.written, 1);
  assert.equal(latestRows()[0].vm_id, 'vc-a:vm-99');
  assert.equal(latestRows()[0].since_at, T0 + H);
  assert.equal(changes().length, 1);
});

test('S7 같은 vCenter 에 같은 열쇠가 두 VM — 둘 다 쓰지 않는다(값이 번갈아 바뀌며 이력이 쌓이지 않게) · 다른 vCenter 의 같은 uuid 는 다른 VM', async () => {
  fresh();
  const r = await rec(snapOf([vm('vc-a', 'a', 'dup', gos(T0, R94)), vm('vc-a', 'b', 'dup', gos(T0, W22)), vm('vc-b', 'c', 'dup', gos(T0, R95))]), T0);
  assert.equal(r.dupKeys, 2);
  assert.deepEqual(latestRows().map((x) => [x.vc, x.vkey]), [['vc-b', 'dup']]);
});

test('S8 정리 — 등록에서 지운 vCenter · 온전히 읽은 vCenter 에서 사라진 VM 만 지운다(첫 수집 중 · 연결 실패 · 낡은 위임 · 첫 병합 전 · 등록부 못 읽음은 남긴다)', async () => {
  fresh();
  const all = [vm('vc-ok', 'keep', 'k1', gos(T0, R94)), vm('vc-ok', 'gone', 'k2', gos(T0, R94)), vm('vc-pend', 'p', 'k3', gos(T0, R94)),
    vm('vc-down', 'd', 'k4', gos(T0, R94)), vm('vc-stale', 's', 'k5', gos(T0, R94)), vm('vc-removed', 'x', 'k6', gos(T0, R94))];
  await rec(snapOf(all), T0);
  assert.equal(latestRows().length, 6);
  const vcs = [{ id: 'vc-ok', status: 'connected' }, { id: 'vc-pend', status: 'pending' }, { id: 'vc-down', status: 'unreachable' }, { id: 'vc-stale', status: 'connected' }];
  const unread = new Map([['vc-stale', 'stale']]);
  // 첫 병합 전 골격 — VM 단위 정리 없음
  let r = await runOsRecordOnce({ now: T0 + H, snap: { initial: true, vcenters: vcs, vms: [] }, unread, registryIds: ['vc-ok', 'vc-pend', 'vc-down', 'vc-stale', 'vc-removed'], prune: true });
  assert.equal(latestRows().length, 6, JSON.stringify(r));
  // 등록부를 못 읽음(null) — vCenter 단위 정리 없음
  r = await runOsRecordOnce({ now: T0 + H, snap: { vcenters: vcs, vms: [all[0]] }, unread, registryIds: null, prune: true });
  assert.deepEqual(latestRows().map((x) => x.vkey).sort(), ['k1', 'k3', 'k4', 'k5', 'k6'], '등록부를 못 읽었는데 지워진 vCenter 로 판정했거나 VM 정리를 안 했다');
  r = await runOsRecordOnce({ now: T0 + H, snap: { vcenters: vcs, vms: [all[0]] }, unread, registryIds: ['vc-ok', 'vc-pend', 'vc-down', 'vc-stale'], prune: true });
  assert.deepEqual(latestRows().map((x) => x.vkey).sort(), ['k1', 'k3', 'k4', 'k5']);
  assert.equal(r.prune.removedVcenter, 1);
  assert.ok(r.prune.keptUnread >= 3);
  // 다시 읽어도 메모리 사본과 DB 가 같다(지운 VM 이 돌아오면 첫 관측)
  _resetOsRecorder();
  const back = await rec(snapOf([vm('vc-ok', 'gone', 'k2', gos(T0 + 2 * H, R95))], vcs), T0 + 2 * H);
  assert.equal(back.written, 1); assert.equal(back.changed, 0);
});

test('S9 긴급중단(샘플러 판정의 stopped) — 쓰지도 지우지도 않고 상태에 emergencyStop · 기록 DB 를 못 열면 실패를 상태(warn)로', async () => {
  fresh();
  const s = snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0, R94))]);
  const r = await runOsRecordOnce({ now: T0, snap: s, unread: new Map([['vc-a', 'stopped']]), registryIds: [], prune: true });
  assert.equal(r.idle, 'emergency-stop');
  assert.equal(latestRows().length, 0);
  const st = osRecorderStatus();
  assert.equal(st.emergencyStop, true);
  assert.equal(st.lastRun.emergencyStop, true);
  // DB 자리에 폴더 — 잠금이 아닌 실패는 래치 · 상태 warn
  fresh();
  fs.mkdirSync(DB_FILE(), { recursive: true });
  _resetOsDb();
  const r2 = await rec(s, T0);
  assert.equal(r2.ok, false);
  const st2 = osRecorderStatus();
  assert.equal(st2.warn, true);
  assert.match(st2.warnText, /DB 사용 불가/);
  fs.rmSync(DB_FILE(), { recursive: true, force: true });
  _resetOsDb();
});

test('S10 재시작 — 메모리 사본을 DB 에서 다시 채워 같은 스냅샷은 쓰기 0 · 변경 판정이 이어진다', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0, R94))]), T0);
  _resetOsRecorder(); _resetOsDb();
  const r = await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0, R94))]), T0 + H);
  assert.equal(r.written, 0);
  const r2 = await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0 + H, R95))]), T0 + H);
  assert.equal(r2.changed, 1);
});

test('S11 변경 이력 보관 — CHANGE_KEEP_DAYS 보다 오래된 행만 지운다', async () => {
  fresh();
  const x = osDb();
  const now = T0;
  const ins = x.db.prepare("INSERT INTO vm_os_change (vc, vkey, src, at) VALUES ('vc', 'k', 'tools', ?)");
  ins.run(now - CHANGE_KEEP_DAYS * 86_400_000 - 1); ins.run(now - CHANGE_KEEP_DAYS * 86_400_000 + 1000); ins.run(now);
  const r = await pruneChanges(now);
  assert.equal(r.deleted, 1);
  assert.equal(changes().length, 2);
});

test('S12 planVm — 보고가 없거나 관측 시각이 없으면 계획 없음(순수)', () => {
  const none = () => ({ prev: null, rekeyFrom: null });
  assert.equal(planVm(vm('vc', 'a', 'u', normalizeGos({ at: null, asked: true, parse: 'ok', detailed: R94 })), none), null);
  assert.equal(planVm({ id: 'x', instanceUuid: 'u', gos: gos(T0, R94) }, none), null, 'vCenter 를 모르는 VM');
  // 정규화를 거치지 않은 값(읽은 칸이 남아 있어도 parse 가 ok · partial 이 아니면) — 기록하지 않는다(못 읽음은 '없음' 도 '값' 도 아니다)
  for (const parse of ['malformed', 'unreadable', 'legacy', 'empty', null]) assert.equal(planVm(vm('vc', 'a', 'u', { at: T0, asked: true, parse, detailed: R94 }), none), null, `parse ${parse} 를 기록했다`);
  assert.equal(planVm(vm('vc', 'a', 'u', { at: T0, asked: true, parse: 'ok', detailed: 'Rocky' }), none), null);
  const p = planVm(vm('vc', 'a', 'u', gos(T0, R94, { vapp: { name: 'VMware vCenter Server Appliance', vendor: 'VMware Inc.', version: '8.0.3' } })), none);
  assert.equal(p.vkey, 'u'); assert.equal(p.sigChanged, true); assert.equal(p.gos.vapp.vendor, 'VMware Inc.');
});

/* ─────────────────────────── 게스트 조회 저장소(osStore) ─────────────────────────── */

const gvm = (vc, ref, uuid = '', guestOS = 'Red Hat Enterprise Linux 8 (64-bit)') => ({ id: `${vc}:${ref}`, name: ref, vcenterId: vc, host: 'esx1', cluster: 'c', guestOS, instanceUuid: uuid });
const RHEL9 = { os: 'Red Hat Enterprise Linux 9.2', osVersion: '9.2', family: 'RHEL', osId: 'rhel', kernel: '5.14' };
const RHEL94 = { os: 'Red Hat Enterprise Linux 9.4 (Plow)', osVersion: '9.4', family: 'RHEL', osId: 'rhel', kernel: '5.14.0-427' };

test('S13 JSON 들여오기 — 처음 열 때 한 번 · 레코드 모양 그대로 · 원본은 지우지 않는다 · 다시 열면 다시 들여오지 않는다 · 깨진 레코드는 건너뛴다', () => {
  fresh();
  const J = path.join(config.configDir, 'os-inventory.json');
  const a = { vmId: 'vc-a:vm-1', vmName: 'vm-1', vcenterId: 'vc-a', host: 'h', cluster: 'c', esxiGuestOS: 'X', os: 'Rocky Linux 9.4', osId: 'rocky', osVersion: '9.4', family: 'Rocky', kernel: 'k', mismatch: true, error: '', at: T0, okAt: T0 };
  const b = { vmId: 'vc-a:vm-2', vmName: 'vm-2', vcenterId: 'vc-a', host: '', cluster: '', esxiGuestOS: '', os: '', osId: '', osVersion: '', family: '', kernel: '', mismatch: false, error: '로그인 실패', at: T0, okAt: null, errorAt: T0 };
  fs.writeFileSync(J, JSON.stringify({ 'vc-a:vm-1': a, 'vc-a:vm-2': b, bad: 'not-an-object', 'vc-a:vm-3': [1, 2] }));
  const rows = osStore.getOsResults();
  assert.equal(osStore.osStoreMode(), 'db');
  // v3.73(5단계): 계열은 읽을 때 판정 코어의 종류 이름으로 맞춘다('Rocky' → 'Rocky Linux' — 옛 classifyOs 를 합쳤다). 나머지 칸은 그대로.
  assert.deepEqual(rows.find((r) => r.vmId === 'vc-a:vm-1'), { ...a, family: 'Rocky Linux' }, '들여온 레코드 모양이 달라졌다(화면 · API 가 읽는 칸)');
  assert.deepEqual(rows.find((r) => r.vmId === 'vc-a:vm-2'), b);
  assert.equal(rows.length, 2);
  assert.ok(fs.existsSync(J), '원본 JSON 을 지웠다(이전 판으로 되돌리면 그 판이 읽는다)');
  assert.equal(osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest').get().n, 2);
  // 다시 열기 — JSON 이 그대로면 들여오지 않는다(DB 에서 지운 행이 되살아나지 않는다)
  osDb().db.prepare("DELETE FROM vm_os_guest WHERE vm_id='vc-a:vm-2'").run();
  osStore._resetOsStore();
  assert.equal(osStore.getOsResults().length, 1, '바뀌지 않은 JSON 을 다시 들여왔다');
});

test('S14 다른 프로세스가 JSON 을 고쳤으면(되돌린 이전 판 · DB 를 못 연 프로세스) 그 뒤 바뀐 레코드만 칸 묶음별로 합친다 — 옛 OS 로 돌아가지 않고 지운 행이 되살아나지 않는다(반증 A-3 · 5축 F4)', () => {
  fresh();
  const J = path.join(config.configDir, 'os-inventory.json');
  const now = Date.now();
  const rec = (id, at, okAt, os, osVersion, error = '') => ({ vmId: id, vmName: id, vcenterId: 'vc-a', host: '', cluster: '', esxiGuestOS: '', os, osId: 'rhel', osVersion, family: 'RHEL', kernel: '', mismatch: false, error, at, okAt });
  fs.writeFileSync(J, JSON.stringify({ 'vc-a:1': rec('vc-a:1', T0, T0, 'RHEL 9.0', '9.0'), 'vc-a:2': rec('vc-a:2', T0, T0, 'RHEL 9.0', '9.0'), 'vc-a:3': rec('vc-a:3', T0, T0, 'RHEL 9.0', '9.0') }));
  osStore.getOsResults();
  osStore.upsertOs(gvm('vc-a', '1'), { ...RHEL94 });   // DB 에서 9.4 로 새로 읽음(okAt 새로움)
  osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', '1'), gvm('vc-a', '2')] }, { registryIds: ['vc-a'] });   // 3 은 지움
  osStore._flushOsStore();   // DB 저장 + 내보내기(JSON 이 DB 와 같아짐)
  assert.equal(JSON.parse(fs.readFileSync(J, 'utf8'))['vc-a:1'].os, RHEL94.os, 'DB 일 때 JSON 을 내보내기본으로 갱신하지 않았다(백업 · 되돌린 판이 옛 값을 읽는다)');
  assert.equal(JSON.parse(fs.readFileSync(J, 'utf8'))['vc-a:3'], undefined);
  // 되돌린 판이 '들여온 시점 이전' 사본을 읽었다고 치고: 1 은 로그인 실패(옛 OS 9.0 을 남긴 채 at 만 새로움) · 3 은 옛 사본에 남아 있음 · 2 는 새로 성공(9.6)
  fs.writeFileSync(J, JSON.stringify({
    'vc-a:1': rec('vc-a:1', now + 5_000, T0, 'RHEL 9.0', '9.0', '게스트 로그인 실패'),
    'vc-a:2': rec('vc-a:2', now + 5_000, now + 5_000, 'Red Hat Enterprise Linux 9.6', '9.6'),
    'vc-a:3': rec('vc-a:3', T0, T0, 'RHEL 9.0', '9.0'),
  }));
  const future = new Date(Date.now() + 60_000); fs.utimesSync(J, future, future);
  osStore._resetOsStore();
  const r1 = osStore.getScanInfo('vc-a:1');
  assert.equal(r1.os, RHEL94.os, '실패 기록의 옛 OS 가 DB 의 새 OS 를 덮었다(at 만 비교)');
  assert.equal(r1.error, '게스트 로그인 실패', '더 새 시도의 오류를 받지 않았다');
  assert.equal(r1.at, now + 5_000);
  assert.equal(osStore.getScanInfo('vc-a:2').os, 'Red Hat Enterprise Linux 9.6', '그 뒤 새로 성공한 레코드를 받지 않았다');
  assert.equal(osStore.getScanInfo('vc-a:3'), null, 'DB 에서 지운 행이 옛 JSON 사본으로 되살아났다');
  // 다시 열어도(우리가 쓴 내보내기는) 다시 들여오지 않는다
  osStore._flushOsStore(); osStore._resetOsStore();
  assert.equal(osStore.getScanInfo('vc-a:1').os, RHEL94.os);
});

test('S14b JSON 읽기 오류는 들여옴으로 적지 않는다(다음에 다시) · 깨진 JSON 은 보존본으로 옮기고 다시 경고하지 않는다(5축 F5)', () => {
  fresh();
  const J = path.join(config.configDir, 'os-inventory.json');
  fs.mkdirSync(J, { recursive: true });   // 읽기 오류(EISDIR)
  osStore.getOsResults();
  for (const k of ['json_hash', 'json_imported_at']) assert.equal(osDb().db.prepare('SELECT v FROM os_meta WHERE k=?').get(k), undefined, `읽지 못한 JSON 을 들여옴으로 적었다(${k})`);   // v3.76.1: 수정 시각 대신 내용(json_hash)
  fs.rmSync(J, { recursive: true, force: true });
  fs.writeFileSync(J, JSON.stringify({ 'vc-a:9': { vmId: 'vc-a:9', vcenterId: 'vc-a', os: 'Rocky Linux 9.4', osVersion: '9.4', at: T0, okAt: T0 } }));
  osStore._resetOsStore();
  assert.equal(osStore.getScanInfo('vc-a:9')?.os, 'Rocky Linux 9.4', '읽기 오류가 풀린 뒤 들여오지 않았다');
  // 깨진 파일
  fresh();
  fs.writeFileSync(J, '{"vc-a:1": {');
  osStore.getOsResults();
  const baks = fs.readdirSync(config.configDir).filter((f) => f.startsWith('os-inventory.json.corrupt.'));
  assert.equal(baks.length, 1, '깨진 JSON 의 보존본이 없다');
  assert.equal(fs.readFileSync(path.join(config.configDir, baks[0]), 'utf8'), '{"vc-a:1": {');
});

test('S14c DB 저장이 실패하면(쓰기 거부) JSON 에 남기고 다시 시도한다 · 그 사이 종료해도 다음 기동이 들여온다(반증 G3)', () => {
  fresh();
  osStore.getOsResults();
  const x = osDb();
  x.db.exec("CREATE TRIGGER boom BEFORE INSERT ON vm_os_guest BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;");
  osStore.upsertOs(gvm('vc-a', 'g1'), RHEL94);
  osStore._flushOsStore();
  const J = path.join(config.configDir, 'os-inventory.json');
  assert.equal(JSON.parse(fs.readFileSync(J, 'utf8'))['vc-a:g1']?.os, RHEL94.os, 'DB 저장 실패를 JSON 에도 남기지 않았다');
  assert.equal(x.db.prepare("SELECT COUNT(*) AS n FROM vm_os_guest").get().n, 0);
  x.db.exec('DROP TRIGGER boom');
  // 종료 · 재기동을 흉내 — 메모리 사본을 버리고 다시 열면 JSON 에서 들여온다
  osStore._resetOsStore();
  assert.equal(osStore.getScanInfo('vc-a:g1')?.os, RHEL94.os, 'DB 저장이 실패한 기록이 재기동 뒤 사라졌다');
});

test('S15 게스트 조회 upsert — DB 에 바뀐 행만 · 다시 읽으면 같은 레코드 · 성공이 다른 OS 면 이력(src guest) · 실패 · 첫 조회 · 표시 이름만 다름은 이력 없음 · 정리도 DB 에', () => {
  fresh();
  osStore.getOsResults();
  const v = gvm('vc-ok', 'm1', 'uu-1');
  const first = osStore.upsertOs(v, RHEL9);
  osStore.upsertOs(v, null, '게스트 로그인 실패');
  osStore.upsertOs(v, { ...RHEL9, os: 'Red Hat Enterprise Linux 9.2 (Plow)' });   // 표시 이름만 다름
  osStore._flushOsStore();
  assert.equal(changes().length, 0, '첫 조회 · 실패 · 표시 이름 차이를 OS 변경으로 남겼다');
  osStore.upsertOs(v, RHEL94);
  osStore._flushOsStore();
  const ch = changes();
  assert.equal(ch.length, 1);
  assert.deepEqual([ch[0].src, ch[0].vc, ch[0].vkey, ch[0].vm_id, ch[0].from_text, ch[0].to_text], ['guest', 'vc-ok', 'uu-1', 'vc-ok:m1', 'Red Hat Enterprise Linux 9.2 (Plow)', RHEL94.os]);
  const before = osStore.getScanInfo('vc-ok:m1');
  osStore._resetOsStore();
  assert.deepEqual(osStore.getScanInfo('vc-ok:m1'), before, 'DB 왕복에서 레코드가 달라졌다');
  assert.equal(first.mismatch, true);
  assert.equal(osDb().db.prepare("SELECT vkey FROM vm_os_guest WHERE vm_id='vc-ok:m1'").get().vkey, 'uu-1');
  // 정리 — 온전히 읽은 vCenter 에서 사라진 VM 은 DB 에서도 지운다
  const pr = osStore.pruneMissing({ vcenters: [{ id: 'vc-ok', status: 'connected' }], vms: [] }, { registryIds: ['vc-ok'] });
  assert.equal(pr.removedVm, 1);
  osStore._flushOsStore();
  osStore._resetOsStore();
  assert.equal(osStore.getScanInfo('vc-ok:m1'), null, '정리한 행이 DB 에 남아 다시 읽혔다');
  assert.equal(osStore.guestOsChanged({ osVersion: '9.2' }, { osVersion: '' }), false, '한쪽이 빈 칸이면 비교하지 않는다');
  assert.equal(osStore.guestOsChanged({ family: 'RHEL' }, { family: 'rhel' }), false);
});

test('S16 DB 를 못 열면 JSON 으로 돈다(예전 동작) · 열리게 되면 그 JSON 을 들여오고 DB 로 옮긴다', () => {
  fresh();
  fs.mkdirSync(DB_FILE(), { recursive: true });   // DB 자리에 폴더 — 열기 실패(잠금 아님)
  _resetOsDb();
  osStore.upsertOs(gvm('vc-a', 'j1'), RHEL9);
  assert.equal(osStore.osStoreMode(), 'json');
  osStore._flushOsStore();
  const J = path.join(config.configDir, 'os-inventory.json');
  assert.equal(JSON.parse(fs.readFileSync(J, 'utf8'))['vc-a:j1'].os, RHEL9.os, 'JSON 으로 저장하지 않았다');
  fs.rmSync(DB_FILE(), { recursive: true, force: true });
  _resetOsDb();
  osStore.upsertOs(gvm('vc-a', 'j2'), RHEL94);
  osStore._flushOsStore();
  assert.equal(osStore.osStoreMode(), 'db');
  const ids = osDb().db.prepare('SELECT vm_id FROM vm_os_guest ORDER BY vm_id').all().map((r) => r.vm_id);
  assert.deepEqual(ids, ['vc-a:j1', 'vc-a:j2']);
});

test('S17 종료 직전 저장 — 디바운스 중에 process.exit 해도 DB 에 남는다(자식 프로세스)', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'os367-'));
  const code = `
    const osStore = await import(${JSON.stringify(path.join(SRC, 'inventory/osStore.js'))});
    osStore.upsertOs({ id: 'vc:e1', name: 'e1', vcenterId: 'vc', guestOS: '', instanceUuid: 'ue1' }, { os: 'Rocky Linux 9.5', osVersion: '9.5', family: 'Rocky', osId: 'rocky', kernel: '' });
    process.exit(0);`;
  const r = spawnSync(process.execPath, ['--experimental-sqlite', '--no-warnings', '--input-type=module', '-e', code], { env: { ...process.env, CONFIG_DIR: dir }, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'os-inventory.db'));
  const row = db.prepare("SELECT os, vkey FROM vm_os_guest WHERE vm_id='vc:e1'").get();
  db.close();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ }
  assert.equal(row?.os, 'Rocky Linux 9.5', '종료 직전 저장이 DB 에 쓰지 않았다');
  assert.equal(row.vkey, 'ue1');
});

/* ─────────────────────────── 성능 · 배선 ─────────────────────────── */

test('S18 6천 VM 첫 기록 · 다음 틱 — 쓰기는 청크 트랜잭션 · 두 번째는 쓰기 0 · 이벤트 루프를 길게 막지 않는다', async () => {
  fresh();
  const vms = [];
  for (let i = 0; i < 6000; i++) vms.push(vm(`vc-${i % 30}`, `vm-${i}`, `uuid-${i}`, gos(T0, i % 3 ? R94 : W19a)));
  const s = snapOf(vms);
  let maxGap = 0; let last = performance.now();
  const iv = setInterval(() => { const n = performance.now(); maxGap = Math.max(maxGap, n - last); last = n; }, 5);
  const t0 = performance.now();
  const r = await rec(s, T0);
  const ms1 = performance.now() - t0;
  const t1 = performance.now();
  const r2 = await rec(s, T0 + 60_000);
  const ms2 = performance.now() - t1;
  clearInterval(iv);
  assert.equal(r.written, 6000); assert.equal(r2.written, 0);
  assert.equal(latestRows().length, 6000);
  // 실측 기준(이 컨테이너): 첫 기록 수백 ms · 다음 틱 수십 ms. 느린 CI 를 위해 넉넉히.
  // 이 컨테이너 실측 첫 기록 61~75ms · 다음 틱 6ms · 최대 정지 29~34ms — 느린 CI 를 위해 몇 배 여유(5축: 수십 배 여유는 퇴행을 못 잡는다)
  assert.ok(ms1 < 2500, `첫 기록 ${Math.round(ms1)}ms`);
  assert.ok(ms2 < 400, `다음 틱 ${Math.round(ms2)}ms`);
  assert.ok(maxGap < 500, `이벤트 루프 최대 정지 ${Math.round(maxGap)}ms — 청크 사이 양보가 없다`);
  console.log(`# S18 첫 기록 ${Math.round(ms1)}ms · 다음 틱 ${Math.round(ms2)}ms · 최대 정지 ${Math.round(maxGap)}ms`);
});

test('S19 배선 — 기동 목록 · 서비스 점검(중앙 전용) · DB 위치 이전 대상 · 포탈 DB 설명 · 엣지는 기동하지 않는다 · 긴급중단 판정은 샘플러 한 벌', () => {
  const idx = fs.readFileSync(path.join(SRC, 'index.js'), 'utf8');
  assert.match(idx, /import \{ startOsRecorder \} from '\.\/inventory\/osRecorder\.js'/);
  assert.match(/const stagger = \[([\s\S]*?)\];/.exec(idx)[1], /\bstartOsRecorder,/);
  const svc = fs.readFileSync(path.join(SRC, 'health/services.js'), 'utf8');
  assert.match(svc, /key: 'collect\.osRecord'[^\n]*centralOnly: true/);
  const rec = fs.readFileSync(path.join(SRC, 'inventory/osRecorder.js'), 'utf8');
  assert.match(rec, /if \(timer \|\| isEdge\(\)\) return;/);
  assert.match(rec, /samplingUnreadReasons\(snap\)/);
  assert.match(fs.readFileSync(path.join(SRC, 'insights/dbLocation.js'), 'utf8'), /file: 'os-inventory\.db'/);
  assert.match(fs.readFileSync(path.join(SRC, 'insights/portalDb.js'), 'utf8'), /'os-inventory\.db': \{/);
  assert.match(fs.readFileSync(path.join(SRC, 'insights/dbGuideData.js'), 'utf8'), /"os-inventory\.db": \{/);
  // 판정은 저장하지 않는다 — 최신 표에 종류 · 버전 칸이 없다(판정 코어 하나)
  const dbsrc = fs.readFileSync(path.join(SRC, 'inventory/osDb.js'), 'utf8');
  const latestDdl = /CREATE TABLE IF NOT EXISTS vm_os_latest \(([\s\S]*?)\);/.exec(dbsrc)[1];
  assert.doesNotMatch(latestDdl, /\bkind\b|\bversion TEXT|lifecycle/, '최신 표에 판정 결과 칸이 생겼다');
  // 최신값 upsert 는 관측 시각이 클 때만(perf-db.md)
  assert.match(dbsrc, /WHERE excluded\.observed_at > vm_os_latest\.observed_at/);
});

/* ─────────────────────────── 반증 1회차 · 5축 점검 회귀 ─────────────────────────── */

test('S20 트랜잭션 중간 실패 — 메모리 사본을 버리고 다음 틱이 DB 에서 다시 채워 빠짐없이 쓴다 · 변경 이력이 사라지지 않는다(5축 F2 · 반증 A-1)', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'a', 'u-a', gos(T0, R94)), vm('vc-a', 'b', 'u-b', gos(T0, R94)), vm('vc-a', 'c', 'u-c', gos(T0, R94))]), T0);
  const x = osDb();
  x.db.exec("CREATE TRIGGER boom BEFORE UPDATE ON vm_os_latest WHEN NEW.vkey = 'u-c' BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;");
  const s2 = snapOf([vm('vc-a', 'a', 'u-a', gos(T0 + 6 * H, R95)), vm('vc-a', 'b', 'u-b', gos(T0 + 6 * H, R95)), vm('vc-a', 'c', 'u-c', gos(T0 + 6 * H, R95))]);
  const r = await rec(s2, T0 + 6 * H);
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(_osRecorderMemLoaded(), false, '실패한 트랜잭션 뒤에도 메모리 사본을 그대로 썼다(DB 보다 앞선다)');
  assert.equal(changes().length, 0, '되돌린 트랜잭션의 이력이 남았다');
  x.db.exec('DROP TRIGGER boom');
  const r2 = await rec(s2, T0 + 6 * H + 60_000);
  assert.equal(r2.written, 3, '같은 스냅샷을 다시 읽었을 때 실패분을 쓰지 않았다');
  assert.equal(changes().length, 3, 'OS 변경 이력이 사라졌다');
  assert.deepEqual(latestRows().map((x2) => x2.distro_ver), ['9.5', '9.5', '9.5']);
});

test('S21 메모리 사본 적재가 실패하면 빈 사본으로 굳지 않는다(5축 F8)', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'a', 'u-a', gos(T0, R94))]), T0);
  _resetOsRecorder();
  const x = osDb();
  const orig = x.st.latestAll;
  x.st.latestAll = { all() { throw new Error('SQLITE_IOERR(시험)'); } };
  const r = await rec(snapOf([vm('vc-a', 'a', 'u-a', gos(T0 + 6 * H, R95))]), T0 + 6 * H);
  assert.equal(r.ok, false);
  assert.equal(_osRecorderMemLoaded(), false);
  x.st.latestAll = orig;
  const r2 = await rec(snapOf([vm('vc-a', 'a', 'u-a', gos(T0 + 6 * H, R95))]), T0 + 6 * H);
  assert.equal(r2.changed, 1, '적재 실패 뒤 첫 관측으로 덮어 변경을 놓쳤다');
  assert.equal(latestRows()[0].since_at, T0 + 6 * H);
});

test('S22 정리의 \'있음\' — REST 폴백 vCenter(uuid · 보고 없음) · uuid 를 못 읽는 VM 의 행은 지우지 않는다 · moref 를 재사용한 다른 uuid VM 의 옛 행은 지운다(5축 F1 · 반증 A-2)', async () => {
  fresh();
  await rec(snapOf([vm('vc-r', 'a', 'u-a', gos(T0, R94)), vm('vc-r', 'b', 'u-b', gos(T0, R94)), vm('vc-s', 'c', 'u-c', gos(T0, R94)), vm('vc-s', 'd', 'u-d', gos(T0, W19a))]), T0);
  // REST 폴백 — status connected 인데 VM 에 uuid · gos 가 없다
  const restSnap = { generatedAt: new Date(T0).toISOString(), vcenters: [{ id: 'vc-r', status: 'connected', collectSource: 'rest' }, { id: 'vc-s', status: 'connected' }],
    vms: [{ id: 'vc-r:a', vcenterId: 'vc-r', name: 'a', instanceUuid: '' }, { id: 'vc-r:b', vcenterId: 'vc-r', name: 'b', instanceUuid: '' },
      vm('vc-s', 'c', '', gos(T0, R94)),                 // 접근 불가 — uuid '' 인데 보고는 캐시에서 붙음
      vm('vc-s', 'd', 'u-OTHER', gos(T0 + H, W22))] };    // 같은 moref 에 다른 uuid(재설치 · 재등록) — 다른 VM
  const r = await runOsRecordOnce({ now: T0 + H, snap: restSnap, unread: NO_UNREAD, registryIds: ['vc-r', 'vc-s'], prune: true });
  const keys = latestRows().map((x2) => `${x2.vc}/${x2.vkey}`).sort();
  assert.ok(keys.includes('vc-r/u-a') && keys.includes('vc-r/u-b'), `REST 폴백 vCenter 의 행을 지웠다: ${keys}`);
  assert.ok(keys.includes('vc-s/u-c'), 'uuid 를 지금 못 읽는 VM 의 행을 지웠다');
  assert.ok(!keys.includes('vc-s/u-d'), 'moref 를 재사용한 다른 VM 의 옛 행을 남겼다');
  assert.ok(keys.includes('vc-s/u-OTHER'));
  assert.equal(changes().length, 0, '다른 uuid 의 VM 을 이어받아 거짓 OS 변경을 남겼다(5축 F3)');
  assert.ok(r.prune.removedVm === 1, JSON.stringify(r.prune));
});

test('S23 열쇠 이어받기 — uuid 를 새로 얻으면 관측을 기다리지 않고 옮긴다(정리가 먼저 와도 잃지 않음) · 변경 이력도 새 열쇠로 따라간다(반증 C3a · 5축 F7)', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'vm-1', '', gos(T0, R94))]), T0);
  await rec(snapOf([vm('vc-a', 'vm-1', '', gos(T0 + 6 * H, R95))]), T0 + 6 * H);   // vm: 열쇠에서 9.4 → 9.5
  assert.equal(changes().length, 1);
  assert.equal(changes()[0].vkey, 'vm:vc-a:vm-1');
  // uuid 를 얻었는데 관측 시각은 그대로 — 같은 틱에 정리도 돈다
  const r = await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0 + 6 * H, R95))]), T0 + 7 * H, { prune: true });
  assert.equal(r.rekeyed, 1, '관측이 새로 오기 전에는 열쇠를 옮기지 않았다(그 사이 정리가 지운다)');
  assert.deepEqual(latestRows().map((x2) => x2.vkey), ['u-1']);
  assert.equal(latestRows()[0].since_at, T0 + 6 * H, '이어받은 행의 처음 본 시각이 바뀌었다');
  assert.equal(osChangesOf({ vcenterId: 'vc-a', id: 'vc-a:vm-1', instanceUuid: 'u-1' }).length, 1, '열쇠를 옮긴 뒤 이전 변경 이력이 조회에서 끊겼다');
  // 다음 변경도 이어진다
  await rec(snapOf([vm('vc-a', 'vm-1', 'u-1', gos(T0 + 12 * H, L('Rocky Linux', '9.6', 'Rocky Linux 9.6 (Blue Onyx)')))]), T0 + 12 * H);
  assert.equal(osChangesOf({ vcenterId: 'vc-a', id: 'vc-a:vm-1', instanceUuid: 'u-1' }).length, 2);
});

test('S24 확실한 판정 · 다른 OS — 이름 없는 보고 · 제품 이름 없는 Windows · 마이너 없는 마이너 단위는 기준점이 아니다 · 모르는 배포판은 주.부 · 에디션은 둘 다 알 때만', () => {
  const id = (d) => identifyOs(d);
  const RH = (v, pretty) => L('Red Hat Enterprise Linux', v, pretty);
  const alp = (v) => L('Alpine Linux', v, `Alpine Linux v${v}`);
  assert.equal(confidentId(id({ familyName: 'Linux' })), false, '이름 없는 보고를 기준점으로 삼았다');
  assert.equal(confidentId(id(RH('9', null))), false, "마이너 단위 종류의 '9' 를 기준점으로 삼았다");
  assert.equal(confidentId(id(RH('9.4', 'Red Hat Enterprise Linux 9.4 (Plow)'))), true);
  assert.equal(confidentId(id({ familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', buildNumber: '17763', kernelVersion: '17763.1879' })), false, '제품 이름 없는 Windows 를 기준점으로 삼았다');
  assert.equal(confidentId(id(W19a)), true);
  assert.equal(confidentId(id(U4)), true);
  assert.equal(confidentId(id(alp('3.18.4'))), true);
  assert.equal(differentOs(id(alp('3.18.4')), id(alp('3.18.5'))), false, '모르는 배포판의 포인트 판을 변경으로 셌다');
  assert.equal(differentOs(id(alp('3.18.4')), id(alp('3.19.1'))), true);
  assert.equal(differentOs(id(R94), id(alp('3.18.4'))), true, '배포판 교체를 놓쳤다');
  assert.equal(differentOs(id(W19a), id(W22)), true);
  assert.equal(differentOs(id(W19a), id(W19b)), false);
  assert.equal(differentOs(id(W19a), id(W('Windows Server 2019 Datacenter, 64-bit (Build 17763.2931)', '17763.2931', '17763'))), false, '한쪽만 아는 에디션을 변경으로 셌다');
  assert.equal(differentOs(id(U4), id(U5)), false);
});

test('S24b 확실하지 않은 관측이 끼어도 진짜 변경을 놓치지 않는다 · 거짓 변경도 없다 · 처음 본 시각은 기준점이 바뀐 관측(반증 2회차 N1 · N1f · N1g · N1h)', async () => {
  const run = async (seq) => {
    fresh();
    let t = T0;
    for (const g of seq) { t += 6 * H; await rec(snapOf([vm('vc-a', 'v', 'u-v', typeof g === 'function' ? g(t) : gos(t, g))]), t); }
    return { ch: changes(), row: latestRows()[0] };
  };
  const partialOf = (d) => (at) => normalizeGos({ at, asked: true, parse: 'partial', detailed: d, raw: `${JSON.stringify(d).slice(0, 40)} 형식 밖 조각` });
  const nameless = { familyName: 'Linux' };
  const RHnoMinor = L('Rocky Linux', '9', null);
  const WinNoName = { familyName: 'Windows', distroName: 'Windows', distroVersion: '10.0', buildNumber: '17763', kernelVersion: '17763.2931', architecture: 'X86', bitness: '64' };
  // N1c — 칸을 다 읽은 partial 이 낀 진짜 변경
  let r = await run([R94, partialOf(R95), R95]);
  assert.equal(r.ch.length, 1, 'partial 이 낀 9.4 → 9.5 를 놓쳤다');
  assert.equal(r.row.since_at, T0 + 12 * H, '처음 본 시각이 옛 OS 를 처음 본 시각으로 남았다');
  // N1e — 첫 관측이 partial(확실) → 다음 ok 9.5
  r = await run([partialOf(R94), R95]);
  assert.equal(r.ch.length, 1);
  // 이름 없는 보고가 낌 · 마이너 없는 보고가 낌(N1f)
  r = await run([R94, nameless, R95]);
  assert.equal(r.ch.length, 1, '이름 없는 보고가 낀 변경을 놓쳤다');
  assert.equal(r.ch[0].from_text, R94.prettyName);
  r = await run([R94, RHnoMinor, R95]);
  assert.equal(r.ch.length, 1, "마이너 없는 '9' 가 낀 9.4 → 9.5 를 놓쳤다");
  // 같은 OS 사이에 애매한 관측 — 거짓 변경 없음 · 처음 본 시각 유지
  r = await run([R94, nameless, R94]);
  assert.equal(r.ch.length, 0);
  assert.equal(r.row.since_at, T0 + 6 * H);
  // Windows — 이름 있는 2019 → 이름 없는 2019 → 이름 있는 2022(N1h · N1g)
  r = await run([W19a, WinNoName, W19b]);
  assert.equal(r.ch.length, 0, '이름 없는 Windows 보고로 거짓 변경이 생겼다');
  r = await run([W19a, WinNoName, W22]);
  assert.equal(r.ch.length, 1, '이름 없는 Windows 가 낀 2019 → 2022 를 놓쳤다');
  // 확실한 판정이 한 번도 없다가 처음 생기면 변경이 아니다
  r = await run([nameless, nameless, R94]);
  assert.equal(r.ch.length, 0);
  assert.equal(r.row.since_at, T0 + 18 * H);
});

test('S24c uuid 를 잠시 못 읽는 VM 은 이미 있는 uuid 행에 쓴다 — 두 번째 행을 만들지 않는다 · 그 uuid 를 지금 다른 VM 이 말하면 쓰지 않는다(반증 2회차 N2)', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'm1', 'U1', gos(T0, R94)), vm('vc-a', 'm2', 'U2', gos(T0, R94))]), T0);
  // m1 이 접근 불가 — uuid '' 인데 보고는 캐시에서 붙는다(새 관측 9.5)
  await rec(snapOf([vm('vc-a', 'm1', '', gos(T0 + 6 * H, R95)), vm('vc-a', 'm2', 'U2', gos(T0, R94))]), T0 + 6 * H, { prune: true });
  assert.deepEqual(latestRows().map((x2) => x2.vkey), ['U1', 'U2'], 'uuid 를 못 읽는 VM 에 두 번째 행이 생겼다(4단계 합계가 이중으로 센다)');
  assert.equal(latestRows()[0].distro_ver, '9.5');
  assert.equal(changes().length, 1);
  assert.equal(changes()[0].vkey, 'U1', '변경 이력이 vm: 열쇠의 고아로 남았다');
  // uuid 넘겨받기 — m2 가 U1 을 말하고 m1 은 uuid 를 못 읽음: m1 은 U1 행에 쓰지 않는다
  await rec(snapOf([vm('vc-a', 'm1', '', gos(T0 + 12 * H, W22)), vm('vc-a', 'm2', 'U1', gos(T0 + 12 * H, R95))]), T0 + 12 * H);
  assert.notEqual(latestRows().find((x2) => x2.vkey === 'U1').distro_name, 'Windows', '다른 VM 이 말하는 uuid 행에 덮어썼다');
});

test('S25 vCenter 가 0 이어도 돈다 — 상태에 실행 기록 · 등록에서 마지막 vCenter 를 지우면 그 행을 정리한다(5축 F11 · 반증 D5)', async () => {
  fresh();
  await rec(snapOf([vm('vc-gone', 'a', 'u-a', gos(T0, R94))]), T0);
  const r = await runOsRecordOnce({ now: T0 + H, snap: { generatedAt: new Date(T0).toISOString(), vcenters: [], vms: [] }, unread: NO_UNREAD, registryIds: [], prune: true });
  assert.equal(r.ok, true);
  assert.equal(r.idle, 'no-inventory');
  assert.equal(latestRows().length, 0, '등록에서 지운 마지막 vCenter 의 행이 영구히 남는다');
  assert.ok(osRecorderStatus().lastRun?.ok, '실행 기록이 없어 서비스 점검이 \'한 번도 돌지 않음\' 이 된다');
  // 등록부를 못 읽으면 지우지 않는다
  await rec(snapOf([vm('vc-x', 'a', 'u-a', gos(T0, R94))]), T0);
  await runOsRecordOnce({ now: T0 + H, snap: { vcenters: [], vms: [] }, unread: NO_UNREAD, registryIds: null, prune: true });
  assert.equal(latestRows().length, 1);
});

test('S26 게스트 조회 Windows — ver 폴백(패치 번호 붙음)과 PowerShell 판 · 누적 업데이트는 변경이 아니다 · 빌드가 다르면 변경(5축 F10 · 반증 A-4)', () => {
  // v3.73(5단계): 판정 코어로 판정한다 — 실제 레코드 모양(os 칸이 있다)으로. os 가 빈 칸(옛 레코드 · 실패)은 비교하지 않는다.
  const w = (os, osVersion, kernel = '') => ({ os, osId: 'windows', family: 'Windows', osVersion, kernel });
  const ver = (v) => w(`Windows (build ${v})`, v);
  assert.equal(osStore.guestOsChanged(ver('10.0.17763'), ver('10.0.17763.1879')), false);
  assert.equal(osStore.guestOsChanged(ver('10.0.17763.1879'), ver('10.0.17763.2931')), false);
  assert.equal(osStore.guestOsChanged(ver('10.0.17763'), ver('10.0.20348')), true, 'ver 폴백도 빌드가 다르면 변경');
  const ws19 = w('Microsoft Windows Server 2019 Standard', '10.0.17763', '17763');
  assert.equal(osStore.guestOsChanged(ws19, ver('10.0.17763.1879')), false, 'PowerShell 판 → ver 폴백(같은 빌드)은 변경이 아니다');
  assert.equal(osStore.guestOsChanged(ws19, w('Microsoft Windows Server 2022 Standard', '10.0.20348', '20348')), true);
  const rh = (v) => ({ os: `Red Hat Enterprise Linux ${v} (Plow)`, osId: 'rhel', family: 'RHEL', osVersion: v });
  assert.equal(osStore.guestOsChanged(rh('9.2'), rh('9.4')), true, 'Linux 마이너 판 올림은 변경');
  const ub = (p) => ({ os: `Ubuntu ${p} LTS`, osId: 'ubuntu', family: 'Ubuntu', osVersion: '22.04' });
  assert.equal(osStore.guestOsChanged(ub('22.04.4'), ub('22.04.5')), false, 'Ubuntu 포인트 판은 변경이 아니다');
  assert.equal(osStore.guestOsChanged({ osId: 'windows', family: 'Windows', osVersion: '10.0.17763' }, { osId: 'windows', family: 'Windows', osVersion: '10.0.20348' }), false, 'os 가 빈 칸이면 비교하지 않는다');
});

// v3.76.1: 이 시험은 main CI 에서 가끔 실패했다(error 가 null) — 내보내기와 JSON 모드 쓰기가 같은 밀리초면 들여오기가
// 그 레코드를 건너뛰었다(시각만 엄격 비교). 제품을 쓰기 순서 표지로 고쳤고, 시계를 고정해 결정적으로 재현하는 판은 realOsStamp3761 ①.
test('S27 JSON 모드에서 정리 · 실패 기록 뒤 DB 가 열리면 지운 것은 지우고 OS 는 성공한 새 값을 지킨다(5축 F4)', () => {
  fresh();
  osStore.getOsResults();
  osStore.upsertOs(gvm('vc-a', 'k1'), RHEL94);
  osStore.upsertOs(gvm('vc-a', 'k2'), RHEL94);
  osStore._flushOsStore();
  // 이 프로세스가 DB 를 놓쳤다(잠금 · 폴더)고 치고 — JSON 모드로 다시 연다
  osStore._resetOsStore();
  fs.mkdirSync(DB_FILE() + '.blocker', { recursive: true });
  const real = DB_FILE();
  _resetOsDb();
  fs.renameSync(real, real + '.moved');
  fs.mkdirSync(real, { recursive: true });
  osStore.upsertOs(gvm('vc-a', 'k1'), null, '게스트 로그인 실패');
  assert.equal(osStore.osStoreMode(), 'json');
  osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'k1')] }, { registryIds: ['vc-a'] });
  osStore._flushOsStore();
  // DB 가 돌아온다
  fs.rmSync(real, { recursive: true, force: true });
  fs.renameSync(real + '.moved', real);
  fs.rmSync(DB_FILE() + '.blocker', { recursive: true, force: true });
  _resetOsDb();
  osStore._flushOsStore();
  assert.equal(osStore.osStoreMode(), 'db');
  const rows = osDb().db.prepare('SELECT vm_id, os, error FROM vm_os_guest ORDER BY vm_id').all();
  assert.deepEqual(rows.map((r) => r.vm_id), ['vc-a:k1'], 'JSON 모드에서 지운 행이 DB 에 되살아났다');
  assert.equal(rows[0].os, RHEL94.os);
  assert.equal(rows[0].error, '게스트 로그인 실패');
});

test('S28 DB 는 열리는데 옮기기(들여오기)가 실패하면 — 읽기마다 다시 시도하며 JSON 을 통째로 다시 쓰지 않는다 · 간격이 지나면 옮긴다(반증 2회차 N4 · R7 — 기동 들여오기는 얹고 저장이 다시 쓴다)', () => {
  // R7(반증 6회차 N3-c) 정정: 기동 들여오기 트랜잭션이 실패하면 예전에는 JSON 모드로 떨어졌다(그 파일의 옛 값 · 지운 VM 을 보였다). 이제 DB 로 돌며 계산한 병합을
  //   메모리에 얹고 저장이 다시 쓴다 — 결과는 보이고(3000), 얹은 것뿐이면 저장이 실패해도 파일을 다시 쓰지 않는다. 옮기기 간격은 ② JSON 모드에서 그대로 본다.
  fresh();
  const J = path.join(config.configDir, 'os-inventory.json');
  const recs = {};
  for (let i = 0; i < 3000; i++) recs[`vc-a:${i}`] = { vmId: `vc-a:${i}`, vcenterId: 'vc-a', vmName: `v${i}`, os: 'Rocky Linux 9.4', osVersion: '9.4', family: 'Rocky', osId: 'rocky', at: T0, okAt: T0 };
  fs.writeFileSync(J, JSON.stringify(recs));
  const BOOM28 = "CREATE TRIGGER boom BEFORE INSERT ON vm_os_guest BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;";
  const nRows = () => osDb().db.prepare('SELECT COUNT(*) AS n FROM vm_os_guest').get().n;
  // ① 기동 — 들여오기 트랜잭션 실패
  osDb().db.exec(BOOM28);
  osStore._resetOsStore();
  const w0 = console.warn; console.warn = () => {};
  try {
    assert.equal(osStore.getOsResults().length, 3000, 'DB 옮기기가 실패해도 JSON 의 결과는 보여야 한다');
    assert.equal(osStore.osStoreMode(), 'db', '들여오기 트랜잭션 하나가 실패했다고 JSON 모드로 떨어졌다');
    const m0 = fs.statSync(J).mtimeMs;
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) { osStore.getOsResults(); osStore.getScanInfo('vc-a:1'); }
    const ms = performance.now() - t0;
    assert.ok(ms < 500, `읽기 200번에 ${Math.round(ms)}ms — 매번 옮기기를 다시 시도한다`);
    osStore._flushOsStore(); osStore._flushOsStore();                     // 얹은 것을 저장 — 실패
    assert.equal(nRows(), 0, '시험 전제 — 저장이 실패해야 한다');
    assert.equal(fs.statSync(J).mtimeMs, m0, '얹은 것뿐인데 저장 실패마다 JSON 을 통째로 다시 썼다');
    osDb().db.exec('DROP TRIGGER boom');
    osStore._flushOsStore();
    assert.equal(nRows(), 3000, '트리거를 지운 뒤 저장이 얹은 것을 쓰지 않았다');
    osStore._resetOsStore();
    assert.equal(osStore.getOsResults().length, 3000);
    // ② JSON 모드에서 옮기기 — 옮기기 트랜잭션 실패는 간격을 두고 다시 시도한다
    fresh();
    fs.writeFileSync(J, JSON.stringify(recs));
    fs.rmSync(DB_FILE(), { recursive: true, force: true }); fs.mkdirSync(DB_FILE(), { recursive: true }); _resetOsDb();
    osStore._resetOsStore();
    assert.equal(osStore.getOsResults().length, 3000);
    assert.equal(osStore.osStoreMode(), 'json');
    osStore.upsertOs(gvm('vc-a', 'new'), RHEL94);
    fs.rmSync(DB_FILE(), { recursive: true, force: true }); _resetOsDb(); osDb().db.exec(BOOM28);
    osStore._osStoreRetryNow(); osStore.getOsResults();                  // 옮기기 — 쌓인 쓰기 트랜잭션이 실패
    assert.equal(osStore.osStoreMode(), 'json');
    const m1 = fs.statSync(J).mtimeMs;
    const t1 = performance.now();
    for (let i = 0; i < 100; i++) { osStore.getOsResults(); osStore.getScanInfo('vc-a:1'); }
    const ms1 = performance.now() - t1;
    assert.equal(fs.statSync(J).mtimeMs, m1, '읽기마다 JSON 을 다시 썼다');
    assert.ok(ms1 < 500, `읽기 200번에 ${Math.round(ms1)}ms — 매번 옮기기를 다시 시도한다`);
    osDb().db.exec('DROP TRIGGER boom');
    osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'json', '간격 안에 다시 시도했다');
    osStore._osStoreRetryNow();
    osStore.getOsResults();
    assert.equal(osStore.osStoreMode(), 'db', '간격이 지난 뒤 옮기지 않았다');
    assert.equal(nRows(), 3001);
  } finally { console.warn = w0; }
});

test('S29 이력의 직전 시각은 바뀌기 전 OS 를 마지막으로 확실히 본 시각(기준점) · moref 를 재사용한 새 VM(이름 다름 · uuid 못 읽음)은 지워진 VM 의 행을 덮지 않는다 · 옛 표에 칸을 보강한다(반증 3회차 Q4a · A1 · C4)', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'v', 'u-v', gos(T0, R94))]), T0);
  await rec(snapOf([vm('vc-a', 'v', 'u-v', gos(T0 + 6 * H, { familyName: 'Linux' }))]), T0 + 6 * H);   // 확실하지 않은 관측
  await rec(snapOf([vm('vc-a', 'v', 'u-v', gos(T0 + 12 * H, R95))]), T0 + 12 * H);
  assert.equal(changes().length, 1);
  assert.equal(changes()[0].prev_at, T0, '직전 시각을 확실하지 않은 관측 시각으로 적었다(그때 이미 9.5 였을 수 있다)');
  // A1 — X(vm-12) 가 지워지고 새 VM 이 vm-12 를 받았는데 uuid 를 못 읽는다(이름 다름)
  fresh();
  await rec(snapOf([vm('vc-a', 'vm-12', 'U-X', gos(T0, R94), 'old-db-01')]), T0);
  const r = await rec(snapOf([vm('vc-a', 'vm-12', '', gos(T0 + H, W19a), 'new-win-07')]), T0 + H, { prune: true });
  assert.equal(changes().length, 0, '지워진 VM 의 행에 새 VM 을 써 거짓 OS 변경이 생겼다');
  let keys = latestRows().map((x2) => x2.vkey);
  assert.ok(keys.includes('vm:vc-a:vm-12'), '새 VM 은 제 행에 써야 한다');
  assert.equal(latestRows().find((x2) => x2.vkey === 'U-X').distro_name, 'Rocky Linux', '지워진 VM 의 행을 덮었다');
  // uuid 를 못 읽는 동안은 옛 행을 남긴다(판단할 수 없다 · 반증 5회차 E1) — 그 VM 이 다른 uuid 를 말하면 지운다
  assert.ok(keys.includes('U-X'), JSON.stringify(r.prune));
  await rec(snapOf([vm('vc-a', 'vm-12', 'U-NEW', gos(T0 + H, W19a), 'new-win-07')]), T0 + 2 * H, { prune: true });
  keys = latestRows().map((x2) => x2.vkey);
  assert.ok(!keys.includes('U-X'), `새 VM 이 다른 uuid 를 말하는데도 옛 행을 남겼다: ${keys}`);
  // C4 — 칸이 없는 옛 표를 열어도 쓴다
  fresh();
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');
  fs.mkdirSync(path.dirname(DB_FILE()), { recursive: true });
  const old = openRawDb(DB_FILE());
  old.exec(`CREATE TABLE vm_os_latest (vc TEXT NOT NULL, vkey TEXT NOT NULL, vm_id TEXT, vm_name TEXT, family_name TEXT, distro_name TEXT, distro_ver TEXT, distro_addl TEXT, pretty TEXT,
    kernel TEXT, build TEXT, arch TEXT, bitness TEXT, cpe TEXT, parse TEXT, vapp_name TEXT, vapp_vendor TEXT, vapp_version TEXT, sig TEXT NOT NULL, since_at INTEGER NOT NULL,
    observed_at INTEGER NOT NULL, written_at INTEGER NOT NULL, PRIMARY KEY (vc, vkey))`);
  old.close();
  _resetOsDb();
  const r3 = await rec(snapOf([vm('vc-a', 'v', 'u-v', gos(T0, R94))]), T0);
  assert.equal(r3.ok, true, `칸이 없는 옛 표에서 열기 · 쓰기가 실패했다: ${JSON.stringify(r3)}`);
  assert.ok(latestRows()[0].conf_detail);
});

test('S30 읽기 오류로 들여오기를 미룬 원본을 내보내기가 덮지 않는다 · 읽히면 들여온 뒤 내보낸다 · 다른 판이 쓴 JSON 을 들여오면 다시 내보낸다 · 내보내기는 쌓인 저장을 먼저 쓴다 · 저장소 상태(5축 2회차 N4 · N5 · N8)', async () => {
  fresh();
  const J = path.join(config.configDir, 'os-inventory.json');
  const old5 = {};
  for (let i = 0; i < 5; i++) old5[`vc-a:o${i}`] = { vmId: `vc-a:o${i}`, vcenterId: 'vc-a', os: 'Rocky Linux 9.2', osVersion: '9.2', family: 'Rocky', osId: 'rocky', at: T0, okAt: T0 };
  fs.writeFileSync(J, JSON.stringify(old5));
  const realRead = fs.readFileSync;
  let fail = true;
  fs.readFileSync = function patched(f, ...a) { if (fail && String(f) === J) { const e = new Error('EMFILE(시험)'); e.code = 'EMFILE'; throw e; } return realRead.call(this, f, ...a); };
  const undoOpen = failJsonOpen(J, 'EMFILE', () => fail);
  try {
    osStore.getOsResults();
    assert.equal(osStore.osStoreStatus().importPending, true);
    osStore.upsertOs(gvm('vc-a', 'n1'), RHEL94);
    osStore._flushOsStore();   // 저장 + 내보내기 시도
    assert.equal(Object.keys(JSON.parse(realRead(J, 'utf8'))).length, 5, '아직 들여오지 못한 원본 JSON 을 내보내기로 덮었다(이전 판의 게스트 결과가 사라진다)');
    fail = false;
    osStore._flushOsStore();
  } finally { fs.readFileSync = realRead; undoOpen(); }
  const after = JSON.parse(fs.readFileSync(J, 'utf8'));
  assert.equal(Object.keys(after).length, 6, '읽히게 된 뒤 들여오고 함께 내보내지 않았다');
  assert.equal(osStore.getScanInfo('vc-a:o3')?.os, 'Rocky Linux 9.2');
  assert.equal(osStore.osStoreStatus().importPending, false);
  // N5 — 다른 판이 쓴 JSON(옛 값)을 들여온 뒤 디스크 JSON 이 DB 와 같아진다
  fs.writeFileSync(J, JSON.stringify({ 'vc-a:n1': { vmId: 'vc-a:n1', vcenterId: 'vc-a', os: 'RHEL 9.0', osVersion: '9.0', family: 'RHEL', osId: 'rhel', at: T0, okAt: T0 } }));
  const future = new Date(Date.now() + 60_000); fs.utimesSync(J, future, future);
  osStore._resetOsStore();
  osStore.getOsResults();
  osStore._flushOsStore();
  assert.equal(JSON.parse(fs.readFileSync(J, 'utf8'))['vc-a:n1'].os, RHEL94.os, '다른 판이 쓴 옛 JSON 을 들여온 뒤 디스크 JSON 이 옛 값으로 남았다');
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(J, 'utf8'))).length, 6);
  // 상태 — JSON 모드면 경고
  const { osScanStatus } = await import('../src/inventory/osScanner.js');
  assert.equal(osScanStatus().warn, undefined);
  assert.equal(osScanStatus().store.mode, 'db');
});

test('S31 변이 보강 — 버전 없는 CentOS · 주 버전 없는 모르는 배포판은 확실하지 않다 · 판정 코어가 바뀌어 확실하지 않게 된 기준점은 변경 비교에 쓰지 않는다 · REST vCenter 에서 사라진 VM 의 행은 남긴다 · 바뀐 것 없는 전환은 JSON 을 다시 쓰지 않는다', async () => {
  assert.equal(confidentId(identifyOs(L('CentOS Linux', null, null))), false, '버전 없는 CentOS 를 기준점으로 삼았다');
  assert.equal(confidentId(identifyOs(L('Kylin Linux', null, 'Kylin Linux'))), false, '주 버전 없는 모르는 배포판을 기준점으로 삼았다');
  // 기준점이 확실하지 않다(판정 코어가 바뀐 경우) — 변경이 아니라 '처음 확실' 로
  fresh();
  await rec(snapOf([vm('vc-a', 'v', 'u-v', gos(T0, R94))]), T0);
  osDb().db.prepare("UPDATE vm_os_latest SET conf_detail=? WHERE vkey='u-v'").run(JSON.stringify({ familyName: 'Linux' }));
  await rec(snapOf([vm('vc-a', 'v', 'u-v', gos(T0 + 6 * H, R95))]), T0 + 6 * H);
  assert.equal(changes().length, 0, '확실하지 않은 기준점과 비교해 변경을 만들었다');
  assert.equal(latestRows()[0].since_at, T0 + 6 * H);
  // REST 로 받은 vCenter — VM 이 목록에서 빠져도(지워졌는지 확신할 수 없다) 행을 남긴다
  fresh();
  await rec(snapOf([vm('vc-r', 'a', 'u-a', gos(T0, R94)), vm('vc-r', 'b', 'u-b', gos(T0, R94))]), T0);
  const restSnap = { vcenters: [{ id: 'vc-r', status: 'connected', collectMethod: 'rest' }], vms: [{ id: 'vc-r:a', vcenterId: 'vc-r', name: 'a', instanceUuid: '' }] };
  await runOsRecordOnce({ now: T0 + H, snap: restSnap, unread: NO_UNREAD, registryIds: ['vc-r'], prune: true });
  assert.equal(latestRows().length, 2, 'REST 로만 받은 vCenter 의 목록으로 행을 지웠다');
  // 바뀐 것 없는 JSON 모드 → DB 전환은 JSON 을 다시 쓰지 않는다
  fresh();
  const J = path.join(config.configDir, 'os-inventory.json');
  osStore.getOsResults(); osStore.upsertOs(gvm('vc-a', 's1'), RHEL94); osStore._flushOsStore();
  osStore._resetOsStore();
  fs.renameSync(DB_FILE(), DB_FILE() + '.moved'); fs.mkdirSync(DB_FILE(), { recursive: true }); _resetOsDb();
  osStore.getOsResults();
  assert.equal(osStore.osStoreMode(), 'json');
  fs.rmSync(DB_FILE(), { recursive: true, force: true }); fs.renameSync(DB_FILE() + '.moved', DB_FILE()); _resetOsDb();
  const m0 = fs.statSync(J).mtimeMs;
  osStore._osStoreRetryNow(); osStore.getOsResults();
  assert.equal(osStore.osStoreMode(), 'db');
  assert.equal(fs.statSync(J).mtimeMs, m0, '바뀐 것 없는 전환이 JSON 을 다시 썼다');
});

test('S32 접근 불가 VM — 이름이 .vmx 경로로 바뀌고 uuid 를 못 읽어도(보고는 캐시에서 그대로) 두 번째 행을 만들지 않고 정리도 지우지 않는다 · 처음 본 시각 유지(반증 4회차 이름 전제 · R6c)', async () => {
  fresh();
  const g0 = gos(T0, R94);
  await rec(snapOf([vm('vc-a', 'vm-5', 'U5', g0, 'erp-db-05')]), T0);
  const r = await rec(snapOf([vm('vc-a', 'vm-5', '', g0, '[ds01] erp-db-05/erp-db-05.vmx')]), T0 + 6 * H, { prune: true });
  assert.deepEqual(latestRows().map((x2) => x2.vkey), ['U5'], `접근 불가 VM 의 행을 지우거나 두 번째 행을 만들었다: ${JSON.stringify(r)}`);
  assert.equal(latestRows()[0].since_at, T0);
  // 돌아오면 그대로 이어진다
  await rec(snapOf([vm('vc-a', 'vm-5', 'U5', gos(T0 + 12 * H, R95), 'erp-db-05')]), T0 + 12 * H);
  assert.equal(changes().length, 1);
});

test('S33 읽지 못한 원본 JSON 은 DB 실패 폴백 · JSON 모드 저장도 덮지 않는다 · 읽히면 합친다(반증 4회차 S2 · S5)', () => {
  const J = path.join(config.configDir, 'os-inventory.json');
  const orig = { 'vc-a:keep': { vmId: 'vc-a:keep', vcenterId: 'vc-a', os: 'Rocky Linux 9.6', osVersion: '9.6', family: 'Rocky', osId: 'rocky', at: T0, okAt: T0 } };
  const realRead = fs.readFileSync;
  let undoOpen = null;
  const patch = (on) => { fs.readFileSync = on ? function p(f, ...a) { if (String(f) === J) { const e = new Error('EIO(시험)'); e.code = 'EIO'; throw e; } return realRead.call(this, f, ...a); } : realRead; if (on && !undoOpen) undoOpen = failJsonOpen(J, 'EIO'); if (!on && undoOpen) { undoOpen(); undoOpen = null; } };
  // S2 — DB 모드 · 미룬 들여오기 중 DB 저장 실패
  fresh();
  fs.writeFileSync(J, JSON.stringify(orig));
  patch(true);
  try {
    osStore.getOsResults();
    osDb().db.exec("CREATE TRIGGER boom BEFORE INSERT ON vm_os_guest BEGIN SELECT RAISE(ABORT, 'disk full(시험)'); END;");
    osStore.upsertOs(gvm('vc-a', 'z'), RHEL94);
    osStore._flushOsStore();
  } finally { patch(false); }
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(J, 'utf8'))), ['vc-a:keep'], 'DB 실패 폴백이 아직 읽지 못한 원본 JSON 을 덮었다');
  osDb().db.exec('DROP TRIGGER boom');
  osStore._flushOsStore();
  assert.equal(osStore.getScanInfo('vc-a:keep')?.os, 'Rocky Linux 9.6', '읽히게 된 뒤 원본을 들여오지 않았다');
  assert.equal(osStore.getScanInfo('vc-a:z')?.os, RHEL94.os, '그 사이의 조회 결과를 잃었다');
  // S5 — JSON 모드 기동 때 읽기 오류
  fresh();
  fs.writeFileSync(J, JSON.stringify(orig));
  fs.renameSync(path.dirname(DB_FILE()), path.dirname(DB_FILE()));   // (no-op — 아래에서 DB 자리를 막는다)
  fs.mkdirSync(DB_FILE(), { recursive: true }); _resetOsDb();
  patch(true);
  try {
    osStore.upsertOs(gvm('vc-a', 'j'), RHEL94);
    assert.equal(osStore.osStoreMode(), 'json');
    osStore._flushOsStore();
  } finally { patch(false); }
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(J, 'utf8'))), ['vc-a:keep'], 'JSON 모드 저장이 기동 때 읽지 못한 원본을 덮었다');
  osStore.getOsResults();   // 다시 읽기 → 합침
  osStore._flushOsStore();
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(J, 'utf8'))).sort(), ['vc-a:j', 'vc-a:keep']);
  fs.rmSync(DB_FILE(), { recursive: true, force: true }); _resetOsDb();
});


test('S34 vmcfg 캐시 — moref 가 다른 VM(다른 instanceUuid)을 가리키면 그 항목을 버린다(같은 주소로 vCenter 재구축 · 반증 5회차 E4) · uuid 를 못 읽으면 판단하지 않는다 · 수집기가 이 판정으로 붙인다', async () => {
  const c = await import('../src/vmcfg/cache.js');
  c._resetVmCfgCache();
  c.put('vc', 'vm-1', 'os', { at: T0, parse: 'ok' });
  assert.equal(c.checkRefUuid('vc', 'vm-1', 'U-A'), true, '처음 붙일 때는 쓴다(uuid 를 적는다)');
  assert.equal(c.checkRefUuid('vc', 'vm-1', ''), true, 'uuid 를 못 읽으면 판단하지 않는다');
  assert.equal(c.checkRefUuid('vc', 'vm-1', 'U-A'), true);
  assert.ok(c.get('vc', 'vm-1')?.os);
  assert.equal(c.checkRefUuid('vc', 'vm-1', 'U-B'), false, 'moref 가 다른 VM 을 가리키는데 옛 항목을 썼다');
  assert.equal(c.get('vc', 'vm-1'), null, '다른 VM 의 항목을 버리지 않았다(다음 주기에 다시 읽어야 한다)');
  assert.equal(c.checkRefUuid('vc', 'vm-9', 'U-Z'), true, '항목이 없으면 그대로');
  c._resetVmCfgCache();
  const src = fs.readFileSync(path.join(SRC, 'vcenter/soapClient.js'), 'utf8');
  assert.match(src, /const cfgEntry = vmCfgRefUuidOk\(vc\.id, o\.ref, iuRaw\) \? vmCfgCacheGet\(vc\.id, o\.ref\) : null;/, '수집기가 VM 에 캐시를 붙일 때 uuid 를 확인하지 않는다');
});

test('S35 JSON 모드에서 다시 읽기가 그 사이 정리로 지운 VM 을 되살리지 않는다(반증 5회차 M1)', () => {
  fresh();
  const J = path.join(config.configDir, 'os-inventory.json');
  fs.writeFileSync(J, JSON.stringify({ 'vc-a:x': { vmId: 'vc-a:x', vcenterId: 'vc-a', os: 'RHEL 9.0', osVersion: '9.0', family: 'RHEL', osId: 'rhel', at: T0, okAt: T0 },
    'vc-a:y': { vmId: 'vc-a:y', vcenterId: 'vc-a', os: 'RHEL 9.0', osVersion: '9.0', family: 'RHEL', osId: 'rhel', at: T0, okAt: T0 } }));
  fs.mkdirSync(DB_FILE(), { recursive: true }); _resetOsDb();
  const realRead = fs.readFileSync;
  fs.readFileSync = function p(f, ...a) { if (String(f) === J) { const e = new Error('EIO(시험)'); e.code = 'EIO'; throw e; } return realRead.call(this, f, ...a); };
  const undoOpen = failJsonOpen(J, 'EIO');
  try {
    osStore.upsertOs(gvm('vc-a', 'x'), RHEL94);
    osStore.pruneMissing({ vcenters: [{ id: 'vc-a', status: 'connected' }], vms: [gvm('vc-a', 'y')] }, { registryIds: ['vc-a'] });
  } finally { fs.readFileSync = realRead; undoOpen(); }
  osStore.getOsResults();   // 다시 읽기
  assert.equal(osStore.getScanInfo('vc-a:x'), null, '정리로 지운 VM 이 옛 파일 값으로 되살아났다');
  assert.equal(osStore.getScanInfo('vc-a:y')?.os, 'RHEL 9.0');
  fs.rmSync(DB_FILE(), { recursive: true, force: true }); _resetOsDb();
});


test('S36 읽기도 쓰기와 같은 규칙 — uuid 를 잠시 못 읽는 VM 의 최신 행 · 이력은 그 vmId 의 uuid 행에서 찾는다 · 지워진 VM 의 남은 행은 스냅샷 VM 기준으로 세면 끼지 않는다(반증 6회차 C1)', async () => {
  fresh();
  await rec(snapOf([vm('vc-a', 'a', 'UA', gos(T0, R94), 'a'), vm('vc-a', 'b', 'UB', gos(T0, R94), 'b'), vm('vc-a', 'c', 'UC', gos(T0, W19a), 'c')]), T0);
  await rec(snapOf([vm('vc-a', 'b', 'UB', gos(T0 + 6 * H, R95), 'b')]), T0 + 6 * H);
  // b 는 uuid 를 잠시 못 읽고(보고는 캐시), c 는 지워졌고 그 moref 를 uuid 없는 새 VM d 가 받았다
  const g = gos(T0 + 6 * H, R95);
  const snapVms = [vm('vc-a', 'a', 'UA', gos(T0, R94), 'a'), vm('vc-a', 'b', '', g, 'b'), vm('vc-a', 'c', '', gos(T0 + 7 * H, U4), 'd-new')];
  await rec(snapOf(snapVms), T0 + 7 * H, { prune: true });
  const seen = snapVms.map((v) => osLatestOf(v)?.vkey ?? null);
  assert.deepEqual(seen, ['UA', 'UB', 'vm:vc-a:c'], `스냅샷 VM 기준 조회가 쓰기와 다른 행을 찾았다: ${seen}`);
  assert.equal(osChangesOf(snapVms[1]).length, 1, 'uuid 를 못 읽는 VM 의 이력을 찾지 못했다');
  assert.ok(!seen.includes('UC'), '지워진 VM 의 행이 새 VM 에 붙었다');
});
