/**
 * v3.74.1 — 서비스 점검 '전력 수집(iDRAC/OME)' 행은 **물리 출처(iDRAC · OME · 원격)끼리만 중복 제거한 현재 전력 대수**로 판정한다.
 *   기존 결함(v3.74.0 반증이 찾음): health/services.js 가 `rollups.powerReporting`(없는 칸 — 값은 rollups.global 에 있다)을 읽어 '측정 호스트' 가 늘 0 이었고
 *   ok/off 가 원격 수집기 '개수' 로만 갈렸다(실패 중인 수집기도 정상 근거).
 *   첫 수정의 결함(반증 2회차 F1 — 재현): global.powerReporting 으로 바꾸자 vCenter 추정 전력 호스트(vcenterFirst · includeVcenterPower 기본 켬)까지 세어
 *   iDRAC/OME 가 0대여도 '정상 · 전력 보고 서버 632' 가 됐다(목 데이터 632대 전부 vCenter 출처). 판정 근거를 measuredPower.physical 로 다시 설계했다.
 *  ① 순수 판정(powerServiceRow) — 물리 > 0 정상 · 출처가 있는데 0 이면 주의 · 출처가 없으면 꺼짐 · 못 읽으면 모름(0 이 아니다) · vCenter 추정은 참고만
 *  ② 실제 getServiceCheck(목 스냅샷) — vCenter 추정 수백 대여도 물리 0 · 출처 없음이면 '정상' 이 아니다 · 연결부(첫 수집 전 · 수집기 상태 · 등록부 못 읽음)
 *  ③ allMeasuredPower physicalOut — 반환 목록은 그대로 · 물리 대수는 '물리만 부른 결과' 와 같다(vcenterFirst 목록의 source 로 세면 줄어든다)
 *  ④ 연결부 — 등록부 읽기 오류가 전달된다(마지막 — 다시 읽기 간격 때문)
 *  ⑤ 소스 스윕 — 전력 행이 관제 콘솔 수(powerReporting)로 판정하지 않는다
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

const { store } = await import('../src/store.js');
const H = await import('../src/health/services.js');
const CS = await import('../src/collector/state.js');

const PH = (o = {}) => ({ idrac: 0, ome: 0, remote: 0, registeredIdrac: 0, registeredOme: 0, ...o });
const snapOf = (physical, extra = {}) => ({ measuredPower: { servers: 632, physical, vcenterEstimated: 632, ...extra }, rollups: { global: { powerReporting: 632 } } });
const row = (p) => H.powerServiceRow(p);

test('① powerServiceRow — 물리 대수로 판정 · vCenter 추정 수백 대는 정상 근거가 아니다 · 모름은 0 이 아니다', () => {
  const T = 1_700_000_000_000;
  let r = row({ snap: snapOf(PH({ idrac: 3, ome: 2, remote: 1, registeredIdrac: 4, registeredOme: 1 })), now: T });
  assert.equal(r.status, 'ok'); assert.equal(r.at, T);
  assert.match(r.detail, /^물리 실측 6대\(iDRAC 3 · OME 2 · 원격 1\) · 등록 iDRAC 4대 · OME 연결 1개 · 전력 원격 수집기 0곳 · vCenter 추정 632대\(판정에 넣지 않음\)$/, r.detail);

  // 반증 2회차 F1: 관제 콘솔 수(powerReporting · servers 632 — 전부 vCenter 추정)가 있어도 물리 0 · 출처 없음이면 꺼짐
  r = row({ snap: snapOf(PH()) });
  assert.equal(r.status, 'off', r.detail);
  assert.match(r.detail, /물리 실측 0대\(iDRAC 0 · OME 0 · 원격 0\) · 등록된 iDRAC\/OME · 전력을 보내는 원격 수집기가 없습니다/);
  assert.match(r.detail, /vCenter 추정 632대\(판정에 넣지 않음\)/);

  // 등록된 활성 iDRAC 이 있는데 물리 0 → 주의 / OME 연결만 있어도 주의
  r = row({ snap: snapOf(PH({ registeredIdrac: 5 })) });
  assert.equal(r.status, 'warn'); assert.match(r.detail, /등록된 출처가 있는데 현재 전력 값이 하나도 없습니다 · 등록 iDRAC 5대/);
  assert.equal(row({ snap: snapOf(PH({ registeredOme: 1 })) }).status, 'warn');

  // 원격 수집기: 전력 호스트를 보내던(hosts > 0) 것만 출처 · 스토리지 전용(hosts 0) · 한 번도 성공 못 함(hosts 없음)은 출처가 아니다
  r = row({ snap: snapOf(PH()), collectors: [{ ok: true, hosts: 3 }] });
  assert.equal(r.status, 'warn'); assert.match(r.detail, /전력 원격 수집기 1곳/);
  for (const c of [{ ok: true, hosts: 0 }, { ok: false, neverOk: true }, { ok: true, hosts: '' }, { ok: true, hosts: [] }, null, 'x']) {
    assert.equal(row({ snap: snapOf(PH()), collectors: [c] }).status, 'off', JSON.stringify(c));
  }

  // 반증 F3: 실패 중인 수집기는 정상 근거가 아니다 — 물리 > 0 이어도 전력을 보내던 수집기가 실패 중이면 주의
  r = row({ snap: snapOf(PH({ idrac: 4 })), collectors: [{ ok: false, hosts: 3 }, { ok: true, hosts: 2 }] });
  assert.equal(r.status, 'warn'); assert.match(r.detail, /전력을 보내던 원격 수집기 1곳이 실패 중입니다/); assert.match(r.detail, /전력 원격 수집기 2곳\(실패 1\)/);
  assert.equal(row({ snap: snapOf(PH({ idrac: 4 })), collectors: [{ ok: true, degraded: true, hosts: 3 }] }).status, 'ok', '저하(일시 오류)는 실패가 아니다');
  // 예전 기준(수집기 '개수' 면 정상)으로 돌아가지 않는다 — 물리 0 · 실패 중인 수집기만 있으면 주의
  assert.equal(row({ snap: snapOf(PH()), collectors: [{ ok: false, hosts: 3 }] }).status, 'warn');

  // 물리 0 · 출처 없음 · iDRAC 등록부를 못 읽음 → 등록 여부를 모른다(꺼짐으로 단정하지 않는다)
  r = row({ snap: snapOf(PH()), registryUnreadable: true });
  assert.equal(r.status, 'unknown'); assert.match(r.detail, /iDRAC 등록부를 읽지 못해 등록 여부를 모릅니다/);
  assert.equal(row({ snap: snapOf(PH({ idrac: 1 })), registryUnreadable: true }).status, 'ok', '물리 값이 들어오면 등록부 오류와 무관하게 정상(그 오류는 registry-files 행)');

  // 집계를 못 읽음(측정 전력 없음 · physical 없음 · 칸이 수가 아님) → 0 이 아니라 '—' · unknown · 단위 없음 · 줄표 겹침 없음
  for (const snap of [undefined, {}, { measuredPower: null }, { measuredPower: { servers: 632 } }, snapOf(null), snapOf(PH({ idrac: null })),
    snapOf(PH({ ome: '' })), snapOf(PH({ remote: [] })), snapOf('x')]) {
    r = row({ snap });
    assert.equal(r.status, 'unknown', JSON.stringify(snap));
    assert.match(r.detail, /^물리 실측 — · 측정 전력 집계를 읽지 못했습니다 · /, r.detail);
    assert.doesNotMatch(r.detail, /—\s*—|—대|—개|undefined|null|NaN/, r.detail);
  }
  // 첫 수집 전 → 스냅샷에 수가 있어도 모름(등록 수도 '—')
  r = row({ snap: snapOf(PH({ idrac: 9, registeredIdrac: 9 })), beforeFirst: true, collectors: [{ ok: true, hosts: 4 }] });
  assert.equal(r.status, 'unknown', '첫 수집 전에는 수집기가 있어도 모름(수집기 개수는 전력 값의 근거가 아니다)');
  assert.match(r.detail, /^물리 실측 — · 첫 수집 전이라 아직 모릅니다 · 등록 iDRAC — · OME 연결 — · 전력 원격 수집기 1곳$/, r.detail);
});

test('② getServiceCheck(목 스냅샷) — vCenter 추정 수백 대여도 물리 0 · 출처 없음이면 정상이 아니다 · 연결부 입력이 실제로 전달된다', async () => {
  await store.refresh({ force: true });
  const s = store.get();
  const g = s?.rollups?.global;
  assert.ok(Number.isInteger(g?.powerReporting) && g.powerReporting > 0, `전제: 관제 콘솔 수가 0 보다 크다(아니면 F1 대조가 빈 검사) — ${g?.powerReporting}`);
  const ph = s.measuredPower?.physical;
  assert.deepEqual(ph, PH(), '전제: 목 모드에는 iDRAC · OME · 원격 등록이 없다(목 전력은 전부 vCenter 추정)');
  assert.equal(s.measuredPower.vcenterEstimated, g.powerReporting, '목 전력 보고 서버는 전부 vCenter 추정');
  const pr = () => H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
  let r = pr();
  assert.ok(r, 'power 행이 있다');
  assert.equal(r.status, 'off', `반증 2회차 F1 — vCenter 추정 ${g.powerReporting}대로 '정상' 이 되면 안 된다: ${r.detail}`);
  assert.match(r.detail, new RegExp(`vCenter 추정 ${g.powerReporting}대\\(판정에 넣지 않음\\)`));

  // 연결부 ①: 원격 수집기 상태(목록 — 개수가 아니다)가 전달된다 — 실패 중 · 전력을 보내던 수집기 → 주의
  CS.setCollectorStatus('t3741-a', { ok: false, hosts: 3, error: 'x' });
  CS.setCollectorStatus('t3741-b', { ok: true, hosts: 2 });
  try {
    r = pr();
    assert.equal(r.status, 'warn', r.detail); assert.match(r.detail, /전력 원격 수집기 2곳\(실패 1\)/);
  } finally { CS.clearCollectorStatus('t3741-a'); CS.clearCollectorStatus('t3741-b'); }
  assert.equal(pr().status, 'off', '수집기 상태 정리 뒤 원래대로');

  // 연결부 ②: 첫 수집 전 표지가 전달된다 — 스냅샷에 수(물리 0)가 있어도 '꺼짐' 이 아니라 '첫 수집 전' 모름
  //   (목 모드는 병합 표지가 서서 publishSkeleton 이 거절한다 — store 주석이 말하는 '테스트의 직접 대입' 으로 initial 골격을 만든다)
  const prev = store.snapshot;
  store.snapshot = { ...prev, initial: true };
  try {
    assert.equal(store.beforeFirstCollection(), true);
    r = pr();
    assert.equal(r.status, 'unknown', r.detail); assert.match(r.detail, /^물리 실측 — · 첫 수집 전이라 아직 모릅니다/, r.detail);
  } finally { store.snapshot = prev; }
  assert.equal(pr().status, 'off');
});

test('③ allMeasuredPower physicalOut — 반환 목록은 그대로 · 물리 대수 = 물리만 부른 결과(vcenterFirst 목록의 source 로 세면 줄어든다)', async () => {
  const svc = await import('../src/idrac/service.js');
  const { getDb } = await import('../src/idrac/db.js');
  const ome = await import('../src/idrac/omeCache.js');
  const now = Date.now();
  fs.writeFileSync(REG, JSON.stringify({ servers: [
    { id: 's1', name: 'esx01', host: '10.9.0.1', hostNames: ['esx01'] },          // ESXi 를 받치는 iDRAC — vcenterFirst 목록에서는 vCenter 추정에 밀린다
    { id: 's2', name: 'bm01', host: '10.9.0.2', hostNames: ['bm01'] },            // 베어메탈
    { id: 's3', name: 'old01', host: '10.9.0.3', enabled: false },                // 비활성 — 등록 수 · 물리 수 밖
    { id: 's4', name: 'nos01', host: '10.9.0.4' },                                // 활성이지만 표본 없음 — 등록 수에만
    { id: 'o1', name: 'OME-A', host: '10.9.1.1', type: 'ome' },
    { id: 'o2', name: 'OME-B', host: '10.9.1.2', type: 'ome', enabled: false },
  ] }));
  const db = await getDb();
  for (const id of ['s1', 's2', 's3']) db.insert(id, 300, now - 60_000);
  ome.setOmeDevices('o1', [{ serviceTag: 'TAG1', name: 'ome-srv1', watts: 400 }, { serviceTag: 'TAG2', name: 'bm01', watts: 410 }]); // bm01 = s2 와 같은 박스(물리끼리 dedup)
  ome.setOmeDevices('o2', [{ serviceTag: 'TAG3', name: 'off-srv', watts: 300 }]);
  CS.setRemoteHost('esx02', { watts: 250, ts: now - 30_000, collectorId: 'c3741', serverId: 7, serverName: 'esx02' });
  CS.setRemoteHost('ome-srv1', { watts: 5, ts: now - 30_000, collectorId: 'c3741', serverId: 8, serverName: 'ome-srv1' }); // OME 와 같은 박스
  try {
    const hosts = [{ name: 'esx01', powerWatts: 300, vcenterId: 'vc1' }, { name: 'esx02', powerWatts: 280, vcenterId: 'vc1' }];
    const key = (list) => list.map((m) => ({ ...m, ts: m.source === 'vcenter' ? null : m.ts }));
    const phys = {};
    const withOut = await svc.allMeasuredPower({ hosts, vcenterFirst: true, physicalOut: phys });
    const plain = await svc.allMeasuredPower({ hosts, vcenterFirst: true });
    assert.deepEqual(key(withOut), key(plain), '반환 목록은 physicalOut 과 무관하게 같다');
    assert.deepEqual(phys, { idrac: 2, ome: 1, remote: 1, registeredIdrac: 3, registeredOme: 1 });

    const only = await svc.allMeasuredPower({ hosts: [] });
    const bySrc = (list) => list.reduce((a, m) => ({ ...a, [m.source]: (a[m.source] || 0) + 1 }), {});
    assert.deepEqual(bySrc(only), { idrac: phys.idrac, ome: phys.ome, remote: phys.remote }, '물리만 부른 결과와 같다');
    assert.deepEqual(bySrc(plain), { vcenter: 2, idrac: 1, ome: 1 }, 'vcenterFirst 목록의 source 로 세면 물리가 줄어든다(이 시험이 별도 추적기를 두는 이유)');
    const physB = {};
    await svc.allMeasuredPower({ hosts, physicalOut: physB });
    assert.deepEqual(physB, phys, '우선순위(vcenterFirst)와 무관하다');

    // 스토어 덧씌우기가 같은 수를 싣는다(목 호스트와 이름이 겹치지 않는 서버들)
    await store.refresh({ force: true });
    assert.deepEqual(store.get().measuredPower.physical, { idrac: 2, ome: 1, remote: 1, registeredIdrac: 3, registeredOme: 1 });
    const r = H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
    assert.equal(r.status, 'ok', r.detail); assert.match(r.detail, /^물리 실측 4대\(iDRAC 2 · OME 1 · 원격 1\) · 등록 iDRAC 3대 · OME 연결 1개 · /);
  } finally {
    CS.clearCollectorHosts('c3741');
    ome.setOmeDevices('o1', []); ome.setOmeDevices('o2', []);
    fs.rmSync(REG, { force: true });
  }
});

test('④ 연결부 — iDRAC 등록부를 못 읽으면(읽기 오류 — 폴더) 물리 0 · 출처 없음은 꺼짐이 아니라 모름', async () => {
  // ⚠ 마지막에 둔다 — 등록부 읽기 오류 뒤에는 다시 읽기 간격(READ_RETRY_MS 30초) 동안 디스크를 보지 않아 뒤 시험이 빈 등록부를 받는다.
  await store.refresh({ force: true });
  const pr = () => H.getServiceCheck({ isAdmin: true }).checks.find((c) => c.key === 'power');
  assert.equal(pr().status, 'off', '전제: 등록부가 없으면 꺼짐');
  fs.mkdirSync(REG);
  try {
    const r = pr();
    assert.equal(r.status, 'unknown', r.detail); assert.match(r.detail, /iDRAC 등록부를 읽지 못해 등록 여부를 모릅니다/);
  } finally { fs.rmSync(REG, { recursive: true, force: true }); }
});

test('⑤ 소스 스윕 — 전력 행은 관제 콘솔 수(powerReporting · servers)로 판정하지 않는다', () => {
  const src = stripComments(fs.readFileSync(path.join(SRC, 'health/services.js'), 'utf8'));
  const a = src.indexOf('export function powerServiceRow');
  const body = src.slice(a, src.indexOf('\nexport function', a + 10));
  assert.ok(a > 0 && body.length > 200, 'powerServiceRow 를 찾았다');
  assert.doesNotMatch(body, /powerReporting|\.servers\b|rollups/, '관제 콘솔 수로 판정하지 않는다');
  assert.match(body, /\.physical\b/, 'measuredPower.physical 로 판정한다');
  assert.doesNotMatch(src, /\br\s*\.\s*powerReporting\b/, '옛 꼴(r = rollups || {} → r.powerReporting)');
});
