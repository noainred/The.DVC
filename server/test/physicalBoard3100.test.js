// v3.100 물리서버 관리(#/tools/physical-servers) — 시안 docs/design/physical-server(2026-12-18 컨펌).
//
// 고정하는 것:
//  ① 순수 코어(idrac/physicalBoard.js): 못 읽은 값은 0 이 아니다(null + 따로 셈 · 부분 합 표시) · 낡은 표본은 못 읽음 ·
//     상태 우선순위 fault > warn > unknown > ok · 흡기는 inlet 센서만(배기·CPU·PSU 제외) · 법인 순서(이슈 많은 순, 미지정 맨 뒤) ·
//     구분은 서버 분석 판정(serverInScope baremetal)과 같다.
//  ② 부품 칩(badKinds)은 기존 부품 추출기의 판정 그대로이고 개수 요약을 바꾸지 않는다.
//  ③ 라우트: 범위 admin 은 귀속 서버만 + omittedOutOfScope · 귀속 없음 미노출 · 상세는 범위 밖 404(존재 은닉) ·
//     비밀번호·BMC 계정명이 응답에 없다 · operator 는 403(adminOnly).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pboard3100-'));
process.env.CONFIG_DIR = tmp;
process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'true';
process.env.IDRAC_ENABLED = 'false';

fs.writeFileSync(path.join(tmp, 'idrac.json'), JSON.stringify({ servers: [
  { id: 's1', name: 'srv-in', host: 'https://10.1.1.11', username: 'bmcin', password: 'pw-in-secret', vcenterId: 'vc-us-east', serviceTag: 'TAGIN01' },
  { id: 's2', name: 'srv-brazil-01', host: 'https://10.9.9.22', username: 'bmcadmin', password: 'pw-out-secret', vcenterId: 'vc-eu-west', serviceTag: 'TAGOUT2' },
  { id: 's3', name: 'srv-orphan', host: 'https://10.7.7.33', username: 'orphanadm', password: 'pw-orphan', serviceTag: 'TAGNONE' },
] }), { mode: 0o600 });

const { buildPhysicalBoard, readSample, rowStatus, inletBuckets, subsystemHealth, boardKeyOf, memGiBOf, UNASSIGNED_CORP } = await import('../src/idrac/physicalBoard.js');
const { summarizeServerParts } = await import('../src/idrac/serverParts.js');

// 기준 시각: 실제 시각을 정시로 떨어뜨려 고정(docs/rules/common.md).
const NOW = Math.floor(Date.now() / 3600_000) * 3600_000;
const fresh = (o) => ({ t: NOW - 60_000, ...o });

test('① readSample — 흡기는 inlet 센서 최댓값만, 낡은 표본·시각 없음은 못 읽음(null), CPU 범위 밖은 null', () => {
  const r = readSample(fresh({ cpu: 42.26, temps: { 'System Board Inlet Temp': 23, 'System Board Exhaust Temp': 40, 'CPU1 Temp': 70, 'PSU1 Temp': 35, 'Front Ambient': 25 } }), { now: NOW });
  assert.equal(r.inlet, 25); assert.equal(r.cpu, 42.3); assert.equal(r.stale, false);
  const old = readSample({ t: NOW - 6 * 3600_000, cpu: 10, temps: { 'Inlet Temp': 20 } }, { now: NOW });
  assert.equal(old.inlet, null); assert.equal(old.cpu, null); assert.equal(old.stale, true);
  const noTs = readSample({ cpu: 10, temps: { 'Inlet Temp': 20 } }, { now: NOW });
  assert.equal(noTs.inlet, null); assert.equal(noTs.stale, true);
  // '못 읽음' 을 0 으로 바꾸지 않는다(Number(null)===0 함정).
  const blank = readSample(fresh({ cpu: null, temps: { 'Inlet Temp': null, 'Inlet 2': '' } }), { now: NOW });
  assert.equal(blank.inlet, null); assert.equal(blank.cpu, null);
  assert.equal(readSample(fresh({ cpu: 140, temps: {} }), { now: NOW }).cpu, null);
  assert.deepEqual(readSample(null, { now: NOW }), { inlet: null, cpu: null, at: null, stale: false, sampled: false });
});

test('① rowStatus — fault > warn > unknown > ok, 흡기 못 읽음은 상태를 바꾸지 않는다', () => {
  const ok = { judged: true, fault: 0, warn: 0, stale: false };
  assert.equal(rowStatus(ok, 22).status, 'ok');
  assert.equal(rowStatus(ok, null).status, 'ok', '흡기 못 읽음만으로 주의·못 읽음이 되지 않는다');
  assert.equal(rowStatus(ok, 28).status, 'warn');
  assert.equal(rowStatus({ ...ok, warn: 1 }, 22).status, 'warn');
  assert.equal(rowStatus({ ...ok, fault: 1, warn: 2 }, 35).status, 'fault');
  assert.equal(rowStatus({ judged: false, reason: 'no-inventory' }, 22).status, 'unknown');
  assert.equal(rowStatus({ ...ok, stale: true }, 22).status, 'unknown');
  assert.equal(rowStatus(null, 22).status, 'unknown');
  assert.equal(rowStatus({ judged: false }, 30).status, 'warn', '흡기 높음은 부품 판정 불가보다 앞선다');
  assert.deepEqual(rowStatus({ ...ok, fault: 1 }, 30).why, ['part-fault', 'inlet-high']);
});

function mk(over = {}) {
  return { id: 'x', name: 'x', host: '10.0.0.1', serviceTag: 'T', vcenterId: '', mappedVcenterId: '', datacenterId: '', ...over };
}
const okParts = { judged: true, reason: null, ok: 10, warn: 0, fault: 0, unknown: 0, absent: 2, total: 12, stale: false, collectedAt: NOW, badKinds: {} };

test('① buildPhysicalBoard — 합계는 읽은 값만, 못 읽은 대수와 부분 합을 밝힌다 · 법인 순서 · 구분', () => {
  const servers = [
    mk({ id: 'a', name: 'a', serviceTag: 'A', datacenterId: 'dc-kr' }),
    mk({ id: 'b', name: 'b', serviceTag: 'B', vcenterId: 'vc1' }), // 법인은 vCenter 할당으로
    mk({ id: 'c', name: 'c', serviceTag: 'C', datacenterId: 'dc-pl' }),
    mk({ id: 'd', name: 'd', serviceTag: 'D' }), // 법인 미지정
    mk({ id: 'e', name: 'e', serviceTag: 'E', type: 'ome' }), // OME 는 행이 아니다
  ];
  const latest = { a: fresh({ cpu: 50, temps: { 'Inlet Temp': 22 } }), b: fresh({ cpu: 30, temps: { 'Inlet Temp': 29 } }), c: null, d: fresh({ cpu: 10, temps: {} }) };
  const parts = { a: okParts, b: okParts, c: { ...okParts, fault: 1, badKinds: { psu: 'fault', fan: 'warn' } }, d: { judged: false, reason: 'no-inventory' } };
  const watts = { A: 400, B: 0, C: null, D: 250 };
  const board = buildPhysicalBoard(servers, {
    now: NOW, dcName: new Map([['dc-kr', '한국'], ['dc-pl', '폴란드']]), assign: { vc1: 'dc-kr' },
    latestOf: (s) => latest[s.id], invOf: (s) => (s.id === 'a' ? { system: { powerState: 'On' }, idrac: { firmwareVersion: '7.10' } } : null),
    partsOf: (s) => parts[s.id], wattsOf: (_s, tag) => watts[tag],
  });
  assert.equal(board.rows.length, 4, 'OME 제외');
  const by = Object.fromEntries(board.rows.map((r) => [r.id, r]));
  assert.equal(by.a.status, 'ok'); assert.equal(by.b.status, 'warn'); assert.equal(by.c.status, 'fault'); assert.equal(by.d.status, 'unknown');
  assert.equal(by.b.corpId, 'dc-kr', 'vCenter→법인 할당으로 법인을 찾는다');
  assert.equal(by.d.corpId, UNASSIGNED_CORP);
  assert.equal(by.b.kind, 'virt'); assert.equal(by.a.kind, 'baremetal');
  assert.equal(by.b.watts, null, '0 W 는 측정값이 아니다(못 읽음)');
  assert.equal(by.c.watts, null); assert.equal(by.c.inlet, null); assert.equal(by.c.cpu, null);
  assert.equal(by.a.powerState, 'on'); assert.equal(by.b.powerState, null, '인벤토리가 없으면 전원 상태는 못 읽음');
  assert.equal(by.a.idracFw, '7.10');
  assert.deepEqual(by.c.parts.badKinds, { psu: 'fault', fan: 'warn' });
  assert.deepEqual(by.d.parts.badKinds, {}, '판정 못 한 서버는 부품 칩을 싣지 않는다');
  const t = board.totals;
  assert.equal(t.total, 4); assert.equal(t.fault, 1); assert.equal(t.warn, 1); assert.equal(t.unknown, 1); assert.equal(t.ok, 1);
  assert.equal(t.watts, 650); assert.equal(t.wattsMeasured, 2); assert.equal(t.wattsUnread, 2); assert.equal(t.wattsPartial, true);
  assert.equal(t.inletAvg, 25.5); assert.equal(t.inletMeasured, 2); assert.equal(t.inletUnread, 2);
  assert.deepEqual(board.corps.map((c) => c.id), ['dc-pl', 'dc-kr', UNASSIGNED_CORP], '장애 있는 법인이 먼저, 미지정은 맨 뒤');
  const kr = board.corps.find((c) => c.id === 'dc-kr');
  assert.equal(kr.name, '한국'); assert.equal(kr.total, 2); assert.equal(kr.warn, 1);
  // 아무것도 못 읽었으면 합계는 0 이 아니라 null.
  const none = buildPhysicalBoard([mk({ id: 'z' })], { now: NOW, latestOf: () => null, partsOf: () => null, wattsOf: () => null });
  assert.equal(none.totals.watts, null); assert.equal(none.totals.inletAvg, null); assert.equal(none.totals.wattsPartial, false);
});

test('① boardKeyOf — 로컬·엣지 id 가 같아도 키가 갈린다', () => {
  assert.equal(boardKeyOf({ id: '7' }), 'l:7');
  assert.equal(boardKeyOf({ id: '7', remote: true, collectorId: 'nj' }), 'r:nj:7');
});

test('① inletBuckets · subsystemHealth — 빈 구간·빈 health 는 null(지어내지 않는다)', () => {
  const b = inletBuckets([{ t: NOW - 30 * 60_000, temps: { 'Inlet Temp': 24, 'Exhaust Temp': 40 } }, { t: NOW - 29 * 60_000, temps: { 'Inlet Temp': 26 } }], { now: NOW });
  assert.equal(b.length, 48);
  assert.equal(b[47].v, 26); assert.equal(b[0].v, null);
  const h = subsystemHealth({ health: { overall: 'OK', processor: 'Warning', memory: '', psu: 'Critical' }, memory: { health: 'OK' } });
  assert.deepEqual(h, { cpu: 'warn', memory: 'ok', psu: 'fault', storage: null, fan: null, overall: 'ok' });
  assert.deepEqual(subsystemHealth(null), { cpu: null, memory: null, psu: null, storage: null, fan: null, overall: null });
});

test('① memGiBOf — 빈 글자·공백·불리언·음수는 0·1 이 아니라 못 읽음(반증 L-1)', () => {
  for (const v of ['', '  ', true, false, null, undefined, -4, 0, 'abc', [], {}]) assert.equal(memGiBOf({ memory: { totalGiB: v } }), null, JSON.stringify(v));
  assert.equal(memGiBOf({ memory: { totalGiB: 512 } }), 512);
  assert.equal(memGiBOf({ memory: { totalGiB: '256' } }), 256);
  assert.equal(memGiBOf(null), null);
});

test('② badKinds — 종류별 가장 나쁜 상태, 개수 요약은 그대로', () => {
  const inv = {
    collectedAt: NOW, reachable: true,
    system: { model: 'R760', serviceTag: 'K1', health: 'Warning' },
    collections: { system: 'ok', psus: 'ok', fans: 'ok', disks: 'ok', memoryDimms: 'ok' },
    psus: [{ name: 'PSU1', health: 'Critical', state: 'Enabled' }, { name: 'PSU2', health: 'OK', state: 'Enabled' }],
    fans: [{ name: 'Fan1', health: 'Warning', state: 'Enabled' }],
    disks: [{ name: 'Disk0', health: 'OK', state: 'Enabled' }],
    memoryDimms: [],
  };
  const r = summarizeServerParts({ id: 's', name: 's', host: 'h', serviceTag: 'K1' }, inv, { now: NOW, withFaults: true });
  assert.equal(r.judged, true, `판정 불가(${r.reason}) — 추출기 입력 모양이 바뀌었으면 이 입력을 갱신`);
  assert.equal(r.badKinds.psu, 'fault');
  assert.equal(r.badKinds.fan, 'warn');
  assert.equal(r.badKinds.disk, undefined);
  assert.equal(r.fault, r.faults.filter((f) => f.state === 'fault').length);
});

/* ── ③ 라우트 ─────────────────────────────────────────────────────────────────────── */
let srv, base;
const USERS = {
  full: { username: 'full', role: 'admin', scope: null },
  sadm: { username: 'sadm', role: 'admin', scope: { vcenters: ['vc-us-east'] } },
  sop: { username: 'sop', role: 'operator', scope: null },
};
before(async () => {
  const express = (await import('express')).default;
  const { store } = await import('../src/store.js');
  await store.refresh().catch(() => {});
  const { adminRouter } = await import('../src/routes/admin.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
  app.use('/api/admin', adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}/api`;
});
after(() => { try { srv?.close(); } catch { /* */ } try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

async function call(u, p) {
  const r = await fetch(base + p, { headers: { 'x-u': u } });
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch { /* */ }
  return { s: r.status, t, j };
}
const OUT_MARKS = ['10.9.9.22', 'bmcadmin', 'srv-brazil-01', 'TAGOUT2', '10.7.7.33', 'orphanadm', 'srv-orphan', 'TAGNONE'];
const SECRETS = ['pw-in-secret', 'pw-out-secret', 'pw-orphan', 'bmcin'];

test('③ GET /admin/idrac/physical-board — 전체 범위 3대, 범위 admin 은 귀속 1대 + omittedOutOfScope, 비밀 없음', async () => {
  const f = await call('full', '/admin/idrac/physical-board');
  assert.equal(f.s, 200, f.t.slice(0, 200));
  assert.deepEqual(f.j.rows.map((r) => r.id).sort(), ['s1', 's2', 's3']);
  assert.equal(f.j.scoped, undefined);
  assert.equal(f.j.totals.total, 3);
  for (const m of SECRETS) assert.ok(!f.t.includes(m), `응답에 자격증명(${m})이 있다`);
  // 인벤토리가 없는 테스트 환경: 부품 판정 불가 → 못 읽음, 전력·흡기는 0 이 아니라 null.
  for (const r of f.j.rows) { assert.equal(r.status, 'unknown'); assert.equal(r.watts, null); assert.equal(r.inlet, null); }
  assert.equal(f.j.totals.watts, null);

  const s = await call('sadm', '/admin/idrac/physical-board');
  assert.equal(s.s, 200);
  assert.deepEqual(s.j.rows.map((r) => r.id), ['s1']);
  assert.equal(s.j.scoped, true); assert.equal(s.j.omittedOutOfScope, 2);
  assert.equal(s.j.totals.total, 1);
  for (const m of OUT_MARKS) assert.ok(!s.t.includes(m), `범위 밖·귀속 없는 값(${m})이 범위 응답에 있다`);
  for (const c of s.j.corps) assert.ok(c.total > 0);
});

test('③ 상세 — 범위 밖·귀속 없음·없는 키는 404(존재 은닉), 범위 안은 200', async () => {
  for (const key of ['l:s2', 'l:s3', 'l:none', 'r:x:s1', '']) {
    const s = await call('sadm', `/admin/idrac/physical-board/detail?key=${encodeURIComponent(key)}`);
    assert.equal(s.s, 404, `${key} → ${s.s}`);
    for (const m of OUT_MARKS) assert.ok(!s.t.includes(m), `${key}: 404 본문에 ${m}`);
  }
  const ok = await call('sadm', '/admin/idrac/physical-board/detail?key=l%3As1');
  assert.equal(ok.s, 200, ok.t.slice(0, 200));
  assert.equal(ok.j.row.id, 's1'); assert.equal(ok.j.scoped, true);
  assert.equal(ok.j.seriesAvailable, true); assert.equal(ok.j.inlet24h.length, 48);
  for (const m of SECRETS) assert.ok(!ok.t.includes(m));
  const f = await call('full', '/admin/idrac/physical-board/detail?key=l%3As2');
  assert.equal(f.s, 200); assert.equal(f.j.row.id, 's2');
});

test('③ adminOnly — operator 는 목록·상세 모두 403', async () => {
  assert.equal((await call('sop', '/admin/idrac/physical-board')).s, 403);
  assert.equal((await call('sop', '/admin/idrac/physical-board/detail?key=l%3As1')).s, 403);
});
