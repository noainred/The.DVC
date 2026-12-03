/**
 * v3.74.1 — 서비스 점검 '전력 수집(iDRAC/OME)' 행은 **물리 출처(iDRAC · OME · 원격)끼리만 중복 제거한 현재 전력 대수**와
 *   **수집기가 실제로 도는 대상**(폴러 · puller 와 같은 판정 함수)으로 판정한다.
 *   기존 결함(v3.74.0 반증): `rollups.powerReporting`(없는 칸)을 읽어 '측정 호스트' 가 늘 0 · ok/off 가 원격 수집기 '개수' 로만 갈렸다.
 *   첫 수정의 결함(반증 2회차 F1 — 재현): global.powerReporting 은 vCenter 추정 호스트를 먼저 넣은 수라 iDRAC/OME 0대여도 '정상 632'.
 *   재설계의 결함(반증 3회차 R1 · R2 · R4 · E2 — 재현): 비활성 · 데모 수집기의 남은 상태 · 폴러가 건너뛰는 등록 항목 · IDRAC_ENABLED=false 를 출처로 세어
 *   영영 '주의' · 등록부를 못 읽었는데 '등록 0대'. 출처를 폴러(registry.isIdracPollTarget) · puller(isPullTarget) 판정 하나로 세게 다시 짰다.
 *  ① 순수 판정(powerServiceRow) — 로컬 · 원격 두 부분 · 못 읽은 부분은 '—' · 모름 · 문구 규약
 *  ② 실제 getServiceCheck(목 스냅샷) — vCenter 추정 632대여도 꺼짐 · 연결부(수집기 등록부 · 비활성 · 데모 · 폴러 꺼짐 · 폴 대상 판정 · 첫 수집 전)
 *  ③ allMeasuredPower physicalOut — 반환 목록 불변 · '물리만 부른 결과' 와 같다(별칭 충돌 포함) · 스토어가 목 호스트에 가린 iDRAC 도 센다
 *  ④ 연결부 — 등록부 읽기 오류(마지막 — 다시 읽기 간격 30초)
 *  ⑤ 소스 스윕 — 관제 콘솔 수로 판정하지 않는다 · 대상 판정은 하나
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'healthPower3741-'));
Object.assign(process.env, { CONFIG_DIR: DIR, DATA_DIR: DIR, IDRAC_DB_DIR: DIR, DATA_SOURCE: 'mock', AUTH_ENABLED: 'true', IPAM_WRITE_WORKER: '0' });
after(() => {
  try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* */ }
  process.once('exit', () => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 종료 중 */ } });
});
const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const REG = path.join(DIR, 'idrac.json');
const COLS = path.join(DIR, 'collectors.json');

const { store } = await import('../src/store.js');
const { config } = await import('../src/config.js');
const H = await import('../src/health/services.js');
const CS = await import('../src/collector/state.js');

const PH = (o = {}) => ({ idrac: 0, ome: 0, remote: 0, ...o });
const T0 = { idrac: 0, ome: 0 };
const snapOf = (physical, extra = {}) => ({ measuredPower: { servers: 632, physical, vcenterEstimated: 632, ...extra }, rollups: { global: { powerReporting: 632 } } });
const row = (p) => H.powerServiceRow({ idracTargets: T0, collectors: [], ...p });
const BAD_TEXT = /—\s*—|—\s*(대|개|곳)|undefined|null|NaN|`/;

test('① powerServiceRow — 로컬 · 원격 두 부분으로 판정 · vCenter 추정은 근거가 아니다 · 못 읽은 부분은 모름', () => {
  const T = 1_700_000_000_000;
  let r = row({ snap: snapOf(PH({ idrac: 3, ome: 2, remote: 1 })), idracTargets: { idrac: 4, ome: 1 }, now: T });
  assert.equal(r.status, 'ok'); assert.equal(r.at, T);
  assert.equal(r.detail, '물리 실측 6대(iDRAC 3 · OME 2 · 원격 1) · 폴 대상 iDRAC 4대 · OME 연결 1개 · 전력 원격 수집기 0곳 · vCenter 추정 632대(판정에 넣지 않음)');

  // 반증 2회차 F1: 관제 콘솔 수(632 — 전부 vCenter 추정)가 있어도 물리 0 · 출처 없음이면 꺼짐
  r = row({ snap: snapOf(PH()) });
  assert.equal(r.status, 'off', r.detail);
  assert.match(r.detail, /^물리 실측 0대\(iDRAC 0 · OME 0 · 원격 0\) · 전력 출처\(폴 대상 iDRAC\/OME · 전력을 보내는 원격 수집기\)가 없습니다 · /);

  // 로컬: 폴 대상이 있는데 값 0 → 주의 · OME 연결만 있어도 · 폴러 꺼짐이면 출처가 아니다(반증 3회차 R4)
  r = row({ snap: snapOf(PH()), idracTargets: { idrac: 5, ome: 0 } });
  assert.equal(r.status, 'warn'); assert.match(r.detail, /폴 대상이 있는데 iDRAC · OME 전력 값이 하나도 없습니다 · 폴 대상 iDRAC 5대/);
  assert.equal(row({ snap: snapOf(PH()), idracTargets: { idrac: 0, ome: 1 } }).status, 'warn');
  r = row({ snap: snapOf(PH()), idracTargets: { idrac: 5, ome: 1 }, idracPollerOn: false });
  assert.equal(r.status, 'off', r.detail); assert.match(r.detail, /iDRAC 폴러 꺼짐\(IDRAC_ENABLED=false\)/);
  assert.equal(row({ snap: snapOf(PH({ idrac: 2 })), idracPollerOn: false }).status, 'ok', '폴러를 꺼도 아직 신선한 값은 값이다');

  // 원격: 전력을 보내던(hosts > 0) 수집기만 출처 · 스토리지 전용 · 한 번도 성공 못 함 · 이상한 값은 출처가 아니다
  r = row({ snap: snapOf(PH()), collectors: [{ ok: true, hosts: 3 }] });
  assert.equal(r.status, 'warn'); assert.match(r.detail, /전력을 보내던 원격 수집기가 있는데 원격 전력 값이 하나도 없습니다 · .* · 전력 원격 수집기 1곳/);
  for (const c of [{ ok: true, hosts: 0 }, { ok: false, neverOk: true }, { ok: true, hosts: '' }, { ok: true, hosts: [] }, null, 'x']) {
    assert.equal(row({ snap: snapOf(PH()), collectors: [c] }).status, 'off', JSON.stringify(c));
  }
  // 반증 F3: 실패 중인 수집기는 정상 근거가 아니다 — 값이 있어도 전력을 보내던 수집기가 실패 중이면 주의
  r = row({ snap: snapOf(PH({ idrac: 4 })), collectors: [{ ok: false, hosts: 3 }, { ok: true, hosts: 2 }] });
  assert.equal(r.status, 'warn'); assert.match(r.detail, /전력을 보내던 원격 수집기 1곳이 실패 중입니다/); assert.match(r.detail, /전력 원격 수집기 2곳\(실패 1\)/);
  assert.equal(row({ snap: snapOf(PH({ idrac: 4, remote: 3 })), collectors: [{ ok: true, degraded: true, hosts: 3 }] }).status, 'ok', '저하(일시 오류)는 실패가 아니다');
  // 반증 3회차 N2: 전력을 보내지 않던 수집기(SAN 전용 · 한 번도 성공 못 함)의 실패는 이 행의 일이 아니다('collectors' 행)
  for (const c of [{ ok: false, hosts: 0 }, { ok: false, neverOk: true }]) assert.equal(row({ snap: snapOf(PH({ idrac: 4 })), collectors: [c] }).status, 'ok', JSON.stringify(c));
  // 한쪽 정상 · 다른 쪽 주의 → 주의(부분 장애를 정상으로 덮지 않는다)
  assert.equal(row({ snap: snapOf(PH({ remote: 2 })), idracTargets: { idrac: 3, ome: 0 }, collectors: [{ ok: true, hosts: 2 }] }).status, 'warn');

  // 반증 3회차 R2: iDRAC 등록부를 못 읽음(null) → 로컬 수 '—' · 로컬 모름(꺼짐 · 0대로 말하지 않는다)
  r = row({ snap: snapOf(PH()), idracTargets: null });
  assert.equal(r.status, 'unknown');
  assert.match(r.detail, /^물리 실측 —\(iDRAC — · OME — · 원격 0\) · iDRAC 등록부를 읽지 못해 iDRAC · OME 를 모릅니다 · 폴 대상 iDRAC — · OME 연결 — · /, r.detail);
  // 원격은 정상이어도 로컬을 모르면 모름(부분 합은 정상에 넣지 않는다) · 원격의 확실한 주의는 로컬 모름보다 앞선다(N6 — 순서를 정해 고정)
  assert.equal(row({ snap: snapOf(PH({ remote: 2 })), idracTargets: null, collectors: [{ ok: true, hosts: 2 }] }).status, 'unknown');
  assert.equal(row({ snap: snapOf(PH()), idracTargets: null, collectors: [{ ok: true, hosts: 2 }] }).status, 'warn');
  assert.equal(row({ snap: snapOf(PH({ remote: 2 })), idracTargets: null, collectors: [{ ok: false, hosts: 2 }] }).status, 'warn');
  // 수집 서버 등록부를 못 읽음(null) → 원격 모름 · 로컬이 정상이어도 모름 · 로컬의 확실한 주의는 앞선다
  r = row({ snap: snapOf(PH({ idrac: 3 })), collectors: null });
  assert.equal(r.status, 'unknown'); assert.match(r.detail, /수집 서버 등록부를 읽지 못해 원격 수집기를 모릅니다 · .* · 전력 원격 수집기 — · /, r.detail);
  assert.equal(row({ snap: snapOf(PH()), idracTargets: { idrac: 2, ome: 0 }, collectors: null }).status, 'warn');

  // 집계를 못 읽음(측정 전력 없음 · physical 없음 · 칸이 수가 아님) → 행 전체 모름 · '—' · 단위 없음
  for (const snap of [undefined, {}, { measuredPower: null }, { measuredPower: { servers: 632 } }, snapOf(null), snapOf(PH({ idrac: null })),
    snapOf(PH({ ome: '' })), snapOf(PH({ remote: [] })), snapOf('x')]) {
    r = row({ snap, idracTargets: { idrac: 3, ome: 0 }, collectors: [{ ok: true, hosts: 2 }] });
    assert.equal(r.status, 'unknown', JSON.stringify(snap));
    assert.match(r.detail, /^물리 실측 — · 측정 전력 집계를 읽지 못했습니다/, r.detail);
  }
  // 첫 수집 전 → 스냅샷에 수가 있어도 모름(수집기 개수는 전력 값의 근거가 아니다)
  r = row({ snap: snapOf(PH({ idrac: 9 })), beforeFirst: true, idracTargets: { idrac: 9, ome: 0 }, collectors: [{ ok: true, hosts: 4 }] });
  assert.equal(r.status, 'unknown'); assert.equal(r.detail, '물리 실측 — · 첫 수집 전이라 아직 모릅니다');

  // 문구 규약 — 조합 전부에서 줄표 겹침 · 값 없음에 단위 · 백틱 · undefined/null/NaN 없음
  const snaps = [snapOf(PH()), snapOf(PH({ idrac: 1, remote: 2 })), snapOf(null), {}];
  const tgts = [T0, { idrac: 2, ome: 1 }, null];
  const colss = [[], [{ ok: true, hosts: 2 }], [{ ok: false, hosts: 2 }], null];
  let n = 0;
  for (const snap of snaps) for (const idracTargets of tgts) for (const collectors of colss) for (const beforeFirst of [false, true]) for (const idracPollerOn of [true, false]) {
    r = H.powerServiceRow({ snap, idracTargets, collectors, beforeFirst, idracPollerOn });
    assert.ok(['ok', 'warn', 'unknown', 'off'].includes(r.status));
    assert.doesNotMatch(r.detail, BAD_TEXT, r.detail); n++;
  }
  assert.equal(n, 192);
});

test('② getServiceCheck(목 스냅샷) — vCenter 추정 632대여도 꺼짐 · 출처는 폴러 · puller 와 같은 판정(비활성 · 데모 · 폴러 꺼짐 · 건너뛰는 항목 제외)', async () => {
  await store.refresh({ force: true });
  const s = store.get();
  const g = s?.rollups?.global;
  assert.ok(Number.isInteger(g?.powerReporting) && g.powerReporting > 0, `전제: 관제 콘솔 수가 0 보다 크다(아니면 F1 대조가 빈 검사) — ${g?.powerReporting}`);
  assert.deepEqual(s.measuredPower?.physical, PH(), '전제: 목 모드에는 iDRAC · OME · 원격 값이 없다(목 전력은 전부 vCenter 추정)');
  assert.equal(s.measuredPower.vcenterEstimated, g.powerReporting, '목 전력 보고 서버는 전부 vCenter 추정');
  const pr = () => H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
  let r = pr();
  assert.ok(r, 'power 행이 있다');
  assert.equal(r.status, 'off', `반증 2회차 F1 — vCenter 추정 ${g.powerReporting}대로 '정상' 이 되면 안 된다: ${r.detail}`);
  assert.match(r.detail, new RegExp(`vCenter 추정 ${g.powerReporting}대\\(판정에 넣지 않음\\)`));

  // 원격(반증 3회차 R1 · E2): 상태 맵에 남은 비활성 · 데모 · 등록부에 없는 수집기는 출처가 아니다 — pull 대상(isPullTarget)의 상태만
  const ids = ['t3741-on', 't3741-off', 'edge-x', 't3741-gone'];
  fs.writeFileSync(COLS, JSON.stringify({ collectors: [
    { id: 't3741-on', name: 'on', url: 'https://10.1.0.1:8443', token: 'x', enabled: true },
    { id: 't3741-off', name: 'off', url: 'https://10.1.0.2:8443', token: 'x', enabled: false },
    { id: 'edge-x', name: 'demo', url: 'https://x.demo.invalid', token: 'x', enabled: true },
  ] }));
  CS.setCollectorStatus('t3741-on', { ok: true, hosts: 2 });
  CS.setCollectorStatus('t3741-off', { ok: false, hosts: 3, error: 'x' });
  CS.setCollectorStatus('edge-x', { ok: true, hosts: 9, demo: true });
  CS.setCollectorStatus('t3741-gone', { ok: false, hosts: 4 });
  try {
    r = pr();
    assert.equal(r.status, 'warn', r.detail);
    assert.match(r.detail, /전력을 보내던 원격 수집기가 있는데 원격 전력 값이 하나도 없습니다/);
    assert.match(r.detail, /전력 원격 수집기 1곳 · /, '활성 · 실제 수집기 하나만(비활성 · 데모 · 등록부에 없는 것 제외 — 실패 표시도 없다)');
    // 그 하나마저 비활성으로 바꾸면 출처가 없다(남은 상태로 '주의' 가 고정되지 않는다)
    fs.writeFileSync(COLS, JSON.stringify({ collectors: [{ id: 't3741-on', name: 'on', url: 'https://10.1.0.1:8443', token: 'x', enabled: false }] }));
    r = pr();
    assert.equal(r.status, 'off', r.detail);
  } finally { for (const id of ids) CS.clearCollectorStatus(id); fs.rmSync(COLS, { force: true }); }

  // 로컬(반증 3회차 R4): 폴 대상(계정 · 비밀번호 있음 · 활성 · mock- 아님)만 출처 · 폴러 꺼짐이면 출처가 아니다
  fs.writeFileSync(REG, JSON.stringify({ servers: [
    { id: 'p1', name: 'nopw', host: '10.2.0.1', username: 'root' },                                // 비밀번호 없음 — 폴러가 건너뛴다
    { id: 'mock-1', name: 'mockleft', host: '10.2.0.2', username: 'root', password: 'pw' },       // mock 잔존 — 폴러가 건너뛴다
    { id: 'p3', name: 'disabled', host: '10.2.0.3', username: 'root', password: 'pw', enabled: false },
  ] }));
  try {
    assert.equal(pr().status, 'off', '폴러가 건너뛰는 항목만 있으면 출처가 없다');
    fs.writeFileSync(REG, JSON.stringify({ servers: [
      { id: 'p1', name: 'nopw', host: '10.2.0.1', username: 'root' },
      { id: 'p4', name: 'target', host: '10.2.0.4', username: 'root', password: 'pw' },           // 폴 대상 — 값 없음
      { id: 'o9', name: 'OME-T', host: '10.2.1.1', username: 'admin', password: 'pw', type: 'ome' },
    ] }));
    r = pr();
    assert.equal(r.status, 'warn', r.detail); assert.match(r.detail, /폴 대상 iDRAC 1대 · OME 연결 1개/);
    const was = config.idrac.enabled;
    config.idrac.enabled = false;
    try {
      r = pr();
      assert.equal(r.status, 'off', r.detail); assert.match(r.detail, /iDRAC 폴러 꺼짐/);
    } finally { config.idrac.enabled = was; }
  } finally { fs.rmSync(REG, { force: true }); }

  // 첫 수집 전 표지가 전달된다 — 스냅샷에 수(물리 0)가 있어도 '꺼짐' 이 아니라 '첫 수집 전' 모름
  //   (목 모드는 병합 표지가 서서 publishSkeleton 이 거절한다 — store 주석이 말하는 '테스트의 직접 대입' 으로 initial 골격을 만든다)
  const prev = store.snapshot;
  store.snapshot = { ...prev, initial: true };
  try {
    assert.equal(store.beforeFirstCollection(), true);
    r = pr();
    assert.equal(r.status, 'unknown', r.detail); assert.equal(r.detail, '물리 실측 — · 첫 수집 전이라 아직 모릅니다');
  } finally { store.snapshot = prev; }
  assert.equal(pr().status, 'off');
});

test('③ allMeasuredPower physicalOut — 반환 목록 불변 · 물리만 부른 결과와 같다(별칭 충돌 포함) · 스토어는 목 호스트에 가린 iDRAC 도 센다', async () => {
  const svc = await import('../src/idrac/service.js');
  const { getDb } = await import('../src/idrac/db.js');
  const ome = await import('../src/idrac/omeCache.js');
  await store.refresh({ force: true });
  const mockHost = store.get().hosts.find((h) => Number(h.powerWatts) > 0 && h.connectionState === 'CONNECTED');
  assert.ok(mockHost, '전제: vCenter 추정 전력을 가진 목 호스트');
  const now = Date.now();
  const cred = { username: 'root', password: 'pw' };
  fs.writeFileSync(REG, JSON.stringify({ servers: [
    { id: 's1', name: 'esx01', host: '10.9.0.1', hostNames: ['esx01'], ...cred },          // 아래 직접 호출의 vCenter 호스트와 같은 박스 — vcenterFirst 목록에서 빠진다
    { id: 's2', name: 'bm01', host: '10.9.0.2', hostNames: ['bm01'], ...cred },            // 베어메탈
    { id: 's3', name: 'old01', host: '10.9.0.3', enabled: false, ...cred },                // 비활성
    { id: 's4', name: 'nos01', host: '10.9.0.4', ...cred },                                // 표본 없음
    { id: 's5', name: mockHost.name, host: '10.9.0.5', hostNames: [mockHost.name], ...cred }, // 목 호스트와 같은 박스 — 스토어 목록에서 빠진다(N29)
    { id: 's6', name: 'alias-x', host: '10.9.0.6', ...cred },                              // 표시 이름만 원격 호스트와 같다 — dedup 키가 아니다(N33)
    { id: 'o1', name: 'OME-A', host: '10.9.1.1', type: 'ome', ...cred },
    { id: 'o2', name: 'OME-B', host: '10.9.1.2', type: 'ome', enabled: false, ...cred },
  ] }));
  const db = await getDb();
  for (const id of ['s1', 's2', 's3', 's5', 's6']) db.insert(id, 300, now - 60_000);
  ome.setOmeDevices('o1', [{ serviceTag: 'TAG1', name: 'ome-srv1', watts: 400 }, { serviceTag: 'TAG2', name: 'bm01', watts: 410 }]); // bm01 = s2(물리끼리 dedup)
  ome.setOmeDevices('o2', [{ serviceTag: 'TAG3', name: 'off-srv', watts: 300 }]);
  CS.setRemoteHost('esx02', { watts: 250, ts: now - 30_000, collectorId: 'c3741', serverId: 7, serverName: 'esx02' });
  CS.setRemoteHost('ome-srv1', { watts: 5, ts: now - 30_000, collectorId: 'c3741', serverId: 8, serverName: 'ome-srv1' }); // OME 와 같은 박스
  CS.setRemoteHost('alias-x', { watts: 7, ts: now - 30_000, collectorId: 'c3741', serverId: 9, serverName: 'alias-x' });
  try {
    const hosts = [{ name: 'esx01', powerWatts: 300, vcenterId: 'vc1' }, { name: 'esx02', powerWatts: 280, vcenterId: 'vc1' }];
    const key = (list) => list.map((m) => ({ ...m, ts: m.source === 'vcenter' ? null : m.ts }));
    const phys = {};
    const withOut = await svc.allMeasuredPower({ hosts, vcenterFirst: true, physicalOut: phys });
    const plain = await svc.allMeasuredPower({ hosts, vcenterFirst: true });
    assert.deepEqual(key(withOut), key(plain), '반환 목록은 physicalOut 과 무관하게 같다');
    assert.deepEqual(phys, { idrac: 4, ome: 1, remote: 2 });

    const only = await svc.allMeasuredPower({ hosts: [] });
    const bySrc = (list) => list.reduce((a, m) => ({ ...a, [m.source]: (a[m.source] || 0) + 1 }), {});
    assert.deepEqual(bySrc(only), phys, '물리만 부른 결과와 같다(별칭이 겹치는 원격 alias-x 는 다른 서버)');
    assert.deepEqual(bySrc(plain), { vcenter: 2, idrac: 3, ome: 1, remote: 1 }, 'vcenterFirst 목록의 source 로 세면 물리가 줄어든다(별도 추적기를 두는 이유)');
    const physB = {};
    await svc.allMeasuredPower({ hosts, physicalOut: physB });
    assert.deepEqual(physB, phys, '우선순위(vcenterFirst)와 무관하다');

    // 스토어 덧씌우기: s5 는 목 호스트에 가려 목록(servers)에서는 빠지지만 물리 수에는 든다(N29 — 목록의 출처별 개수로 세면 3)
    await store.refresh({ force: true });
    const mp = store.get().measuredPower;
    assert.deepEqual(mp.physical, { idrac: 4, ome: 1, remote: 2 });
    assert.equal(mp.servers, mp.vcenterEstimated + 6, '목록에는 s1 · s2 · s6 · TAG1 · esx02 · alias-x 여섯 — s5 는 목 호스트에 가렸다(빈 검사 아님)');
    const r = H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
    assert.equal(r.status, 'ok', r.detail);
    assert.match(r.detail, /^물리 실측 7대\(iDRAC 4 · OME 1 · 원격 2\) · 폴 대상 iDRAC 5대 · OME 연결 1개 · /);
  } finally {
    CS.clearCollectorHosts('c3741');
    ome.setOmeDevices('o1', []); ome.setOmeDevices('o2', []);
    fs.rmSync(REG, { force: true });
  }
});

test('④ 연결부 — 등록부를 못 읽으면(읽기 오류 — 폴더) 그 부분은 모름 · 수는 —', async () => {
  // ⚠ 마지막에 둔다 — 등록부 읽기 오류 뒤에는 다시 읽기 간격(30초) 동안 디스크를 보지 않아 뒤 시험이 빈 등록부를 받는다.
  await store.refresh({ force: true });
  const pr = () => H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
  assert.equal(pr().status, 'off', '전제: 등록부가 없으면 꺼짐');
  fs.mkdirSync(REG);
  try {
    const r = pr();
    assert.equal(r.status, 'unknown', r.detail);
    assert.match(r.detail, /^물리 실측 —\(iDRAC — · OME — · 원격 0\) · iDRAC 등록부를 읽지 못해 iDRAC · OME 를 모릅니다 · 폴 대상 iDRAC — · OME 연결 — · /, r.detail);
  } finally { fs.rmSync(REG, { recursive: true, force: true }); }
  fs.mkdirSync(COLS);
  try {
    const r = pr();
    assert.equal(r.status, 'unknown', r.detail); assert.match(r.detail, /수집 서버 등록부를 읽지 못해 원격 수집기를 모릅니다 · .*전력 원격 수집기 —/);
  } finally { fs.rmSync(COLS, { recursive: true, force: true }); }
});

test('⑤ 소스 스윕 — 관제 콘솔 수로 판정하지 않는다 · 폴 대상 · pull 대상 판정은 하나', () => {
  const read = (f) => stripComments(fs.readFileSync(path.join(SRC, f), 'utf8'));
  const src = read('health/services.js');
  const a = src.indexOf('export function powerServiceRow');
  const body = src.slice(a, src.indexOf('\nfunction ', a + 10));
  assert.ok(a > 0 && body.length > 500, 'powerServiceRow 를 찾았다');
  assert.doesNotMatch(body, /powerReporting|\.servers\b|rollups/, '관제 콘솔 수로 판정하지 않는다');
  assert.match(body, /\.physical\b/, 'measuredPower.physical 로 판정한다');
  assert.doesNotMatch(src, /\br\s*\.\s*powerReporting\b/, '옛 꼴(r = rollups || {} → r.powerReporting)');
  assert.match(src, /isIdracPollTarget/); assert.match(src, /isPullTarget/);
  assert.doesNotMatch(src, /allCollectorStatus\(\)[^\n]*powerServiceRow|powerServiceRow\([^)]*allCollectorStatus/, '상태 맵 전체(비활성 · 데모 잔존 포함)를 넘기지 않는다');
  // 폴러 · puller 는 같은 판정 함수를 쓴다(복제 금지 — 서비스 점검과 어긋나면 R1 · R4 가 되살아난다)
  assert.doesNotMatch(read('idrac/poller.js'), /s\.username\s*&&\s*s\.password/, 'iDRAC 폴 대상 판정을 인라인으로 다시 쓰지 않는다');
  const pull = read('collector/puller.js');
  assert.doesNotMatch(pull, /enabled\s*!==\s*false\s*&&\s*\w+\.url\s*&&/, 'pull 대상 판정을 인라인으로 다시 쓰지 않는다');
  assert.ok((pull.match(/isPullTarget\(/g) || []).length >= 3, '정의 + 주기 pull + 즉시 당김');
});
