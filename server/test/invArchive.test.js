/**
 * test/invArchive.test.js — 오프라인 포함 전체 내보내기(v3.86 · 인벤토리 보관본). 설계 docs/design/offline-inventory-export(컨펌 2026-12-07 — D1~D8 권장안).
 *   ① 규칙(순수) — 설정 정규화 · 상태 판정 · 급변 · 일 세대 시각 · 보존 계획 · 세대 id
 *   ② 파일 형식 — 줄 묶음 왕복 · 지문 대조 · 형식 오류
 *   ③ 보관 틱 — 최근본 간격 · 장애 직전(lastGood 이 더 새것이면 그것 · 아니면 최근본 복사) · 끊긴 동안 새 세대 없음 · 급변 직전(덮기 전) · 등록 해제 · 목 vCenter
 *   ④ 일 세대 · 엣지 수신함 · 보존(나이 · 상한은 일 세대만 · 마지막 한 벌) · 색인 읽기 오류(쓰지 않음) · 색인 손상 · 없음(파일 머리로 다시 세움)
 *   ⑤ 엣지 실시간 칸 정제(화이트리스트 · 그 vCenter VM 만 · compactLive 결과가 그대로 지난다)
 *   ⑥ 내보내기 압축 파일 — 시점 표시 세 군데 · 보관된 실시간 칸 · 앞선 일 세대 조회분 · 일반 판본 가림 · 보관본 호스트 파일에 지금 값 없음 · 축약 기록 · 지문 불일치
 *   ⑦ 라우트 — 범위 계정은 자기 vCenter 만(조회 밖 404) · 등록 해제는 전체 범위만 · 관리자 판본 · 설정 저장(rev · 소유자) · 세대 삭제
 *   ⑧ 중앙 수신(/api/central/inv-live) — 개별 토큰 · site vCenter 만 · 남의 소유 403 · mock 차단 · 중앙 스냅샷에 없는 VM 은 뺀다
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'invarchive-'));
Object.assign(process.env, { CONFIG_DIR: TMP, DATA_SOURCE: 'live', AUTH_ENABLED: 'false', ASSET_MAIL_XLSX_WORKER: '0', CENTRAL_TOKEN: 'T'.repeat(40) });
delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ } });
const writeJson = (n, v) => fs.writeFileSync(path.join(TMP, n), JSON.stringify(v, null, 2));
writeJson('vcenters.json', { vcenters: [
  { id: 'vcA', name: 'vc-seoul', host: 'https://10.0.0.1', location: { region: 'APAC' } },
  { id: 'vcB', name: 'vc-warsaw', host: 'https://10.0.0.2', location: { region: 'EMEA' } },
  { id: 'vcS', name: 'vc-site', host: 'https://10.0.0.3', collectMode: 'site', location: { region: 'EMEA' } },
] });
const H = 3_600_000;
const express = (await import('express')).default;

const R = await import('../src/invarchive/rules.js');
const F = await import('../src/invarchive/format.js');
const ST = await import('../src/invarchive/store.js');
const S = await import('../src/invarchive/service.js');
const { store } = await import('../src/store.js');

/** 가짜 스냅샷 — vCenter 하나에 VM n 대 · 호스트 h 대 · DS 2 · 네트워크 2. */
function vcSlice(id, n, h, extra = {}) {
  const hosts = Array.from({ length: h }, (_, i) => ({ id: `${id}:host-${i}`, vcenterId: id, name: `esx-${id}-${i}`, cluster: 'C1', connectionState: 'CONNECTED', cpuCores: 32, memTotalMB: 262144,
    nics: [{ device: 'vmnic0', mac: `00:50:56:0${i}:aa:01`, linkSpeedMb: 10000 }] }));
  const vms = Array.from({ length: n }, (_, i) => ({ id: `${id}:vm-${i}`, vcenterId: id, name: `${id}-vm-${String(i).padStart(3, '0')}`, host: hosts[i % h]?.name, cluster: 'C1',
    powerState: 'POWERED_ON', cpuCount: 2, memMB: 4096, storageGB: 40, guestOS: 'Linux', ipAddress: `10.1.${i >> 8}.${i & 255}` }));
  return {
    vc: { id, name: extra.name || `vc-${id}`, status: 'connected', location: { region: 'APAC' }, ...extra.vc },
    hosts, vms,
    datastores: [{ id: `${id}:ds-1`, vcenterId: id, name: 'ds-1', type: 'NFS', remoteHost: '10.44.0.9', capacityGB: 1000, usedGB: 400, freeGB: 600, usagePct: 40, accessible: true },
      { id: `${id}:ds-2`, vcenterId: id, name: 'ds-2', type: 'VMFS', capacityGB: 2000, usedGB: 100, freeGB: 1900, usagePct: 5, accessible: true }],
    networks: [{ id: `${id}:pg-1`, vcenterId: id, name: 'pg-mgmt', type: 'STANDARD_PORTGROUP', vlanId: 100, hostCount: h, vmCount: n }, { id: `${id}:pg-2`, vcenterId: id, name: 'pg-app', vlanId: 200 }],
  };
}
function snapOf(slices, extra = {}) {
  return { generatedAt: new Date().toISOString(), source: 'live', vcenters: slices.map((s) => s.vc), hosts: slices.flatMap((s) => s.hosts), vms: slices.flatMap((s) => s.vms),
    datastores: slices.flatMap((s) => s.datastores), networks: slices.flatMap((s) => s.networks), alarms: [], ...extra };
}
/** 보관 폴더를 비우고 모듈 상태를 처음으로. */
function fresh(settings = null) {
  try { fs.rmSync(path.join(TMP, 'inv-archive'), { recursive: true, force: true }); } catch { /* */ }
  try { fs.rmSync(path.join(TMP, 'inv-archive.json'), { force: true }); } catch { /* */ }
  if (settings) writeJson('inv-archive.json', settings);
  ST._resetStoreForTest(); S._resetForTest(); S._setLiveForTest(null);
}
const gensOf = (id) => ST.index()?.vcs[id]?.gens || [];

/* ── ① 규칙 ─────────────────────────────────────────────────────────── */
test('① 설정 정규화 — 기본 · 400(field) · 글자 숫자 · 범위 밖 · 저장본이 틀린 칸만 기본', () => {
  const d = R.normalizeSettings({}).settings;
  assert.deepEqual(d, { ...R.DEFAULTS });
  assert.equal(d.enabled, true, '보관은 기본 켜짐(사고 전에 쌓여 있어야 한다)');
  assert.equal(R.normalizeSettings({ dailyKeepDays: '30' }).settings.dailyKeepDays, 30);
  for (const [k, v] of [['dailyKeepDays', 0], ['dailyKeepDays', ''], ['dailyKeepDays', null], ['dropPct', 99], ['maxMB', 1.5], ['dailyTime', '24:00'], ['enabled', 'yes']]) {
    assert.equal(R.normalizeSettings({ [k]: v }).field, k, `${k}=${JSON.stringify(v)} 는 400`);
  }
  assert.equal(R.normalizeSettings({}, { ...R.DEFAULTS, eventKeepDays: -3 }).settings.eventKeepDays, 90, '저장본의 틀린 칸만 기본으로');
  assert.equal(R.normalizeSettings({ enabled: false }, { ...R.DEFAULTS, liveDaily: false }).settings.liveDaily, false, '빠진 칸은 이전 값');
});

test('① 상태 판정 · 급변 · 일 세대 시각 · 세대 id', () => {
  const f = (why = null, unread = null, at = 1000) => ({ unreadWhy: () => why, unreadReason: () => unread, collectedAt: () => at });
  assert.deepEqual(R.vcStateOf({ id: 'a', status: 'connected' }, 5, f()), { state: 'fresh', at: 1000 });
  assert.equal(R.vcStateOf({ id: 'a', status: 'unreachable' }, 5, f('unreachable')).state, 'old', '마지막 값을 서빙 중');
  assert.equal(R.vcStateOf({ id: 'a', status: 'unreachable' }, 0, f('unreachable')).state, 'none', '값이 없으면 0 대가 아니라 none');
  assert.equal(R.vcStateOf({ id: 'a', status: 'pending' }, 0, f(null, 'pending')).state, 'none', '첫 수집 전');
  assert.equal(R.vcStateOf({ id: 'a', status: 'disabled' }, 9, f()).state, 'skip');
  assert.equal(R.dropOf({ vms: 100, hosts: 10 }, { vms: 70, hosts: 10 }, 30)?.vmsTo, 70, '정확히 30% 감소는 급변');
  assert.equal(R.dropOf({ vms: 100, hosts: 10 }, { vms: 71, hosts: 10 }, 30), null);
  assert.equal(R.dropOf({ vms: 9, hosts: 2 }, { vms: 3, hosts: 2 }, 30), null, '작은 vCenter 의 부분 감소는 보지 않는다');
  assert.ok(R.dropOf({ vms: 3, hosts: 1 }, { vms: 0, hosts: 1 }, 30), '반증 L7 — 0 대로 줄면 규모와 무관하게 급변');
  assert.ok(R.dropOf({ vms: 0, hosts: 1 }, { vms: 0, hosts: 0 }, 30), '호스트 0 대로');
  assert.equal(R.dropOf({ vms: 0, hosts: 0 }, { vms: 0, hosts: 0 }, 30), null, '원래 비었으면 급변이 아니다');
  assert.ok(R.dropOf({ vms: 5, hosts: 10 }, { vms: 5, hosts: 3 }, 30), '호스트 급감도 급변');
  assert.equal(R.dropOf(null, { vms: 0, hosts: 0 }, 30), null);
  const t = Date.UTC(2026, 11, 7, 3, 0);   // KST 12:00
  assert.equal(R.dailySlotOf(t, '00:10', 540), Date.UTC(2026, 11, 6, 15, 10), 'KST 00:10 = 전날 UTC 15:10');
  assert.equal(R.dailySlotOf(Date.UTC(2026, 11, 6, 15, 9), '00:10', 540), Date.UTC(2026, 11, 5, 15, 10), '그 시각 전이면 하루 앞');
  assert.equal(R.dailySlotOf(t, '7:00', 540), null);
  const id = R.genIdOf('fail', t, 'ab12');
  assert.match(id, R.GEN_ID_RE); assert.equal(id, 'fail-20261207-030000-ab12');
  assert.ok(!R.GEN_ID_RE.test('../x'), '경로 문자는 세대 id 가 아니다');
});

test('① 보존 계획 — 나이 · 마지막 한 벌 · 최근본 · 상한은 일 세대만(오래된 것부터) · 넘으면 overCap', () => {
  const now = 100 * 86_400_000;
  const D = 86_400_000;
  const g = (vcId, id, kind, ageD, mb) => ({ vcId, id, kind, savedAt: now - ageD * D, bytes: mb * 1_048_576 });
  const gens = [g('a', 'l', 'latest', 50, 1), g('a', 'd1', 'daily', 20, 1), g('a', 'd2', 'daily', 2, 1), g('a', 'f1', 'fail', 100, 1), g('a', 'f2', 'fail', 10, 1),
    g('b', 'only', 'daily', 400, 1)];
  const p = R.prunePlan(gens, now, { ...R.DEFAULTS });
  assert.deepEqual(p.remove.map((x) => x.id).sort(), ['d1', 'f1'], '14일 넘은 일 세대 · 90일 넘은 장애 직전');
  assert.ok(!p.remove.some((x) => x.id === 'only'), 'vCenter 의 마지막 한 벌은 기간이 지나도 둔다');
  assert.ok(!p.remove.some((x) => x.id === 'l'), '최근본은 지우지 않는다');
  const five = [g('a', 'n', 'latest', 0, 200), g('a', 'd1', 'daily', 3, 100), g('a', 'd2', 'daily', 2, 100), g('a', 'f', 'fail', 1, 200), g('a', 'd3', 'daily', 1, 100)];
  const cap = R.prunePlan(five, now, { ...R.DEFAULTS, maxMB: 550 });
  assert.deepEqual(cap.remove.map((x) => [x.id, x.why]), [['d1', 'cap'], ['d2', 'cap']], '상한은 오래된 일 세대부터 · 상한 안으로 들면 멈춘다');
  assert.equal(cap.overCap, false); assert.equal(cap.keptBytes, 500 * 1_048_576);
  const over = R.prunePlan(five, now, { ...R.DEFAULTS, maxMB: 350 });
  assert.deepEqual(over.remove.map((x) => x.id), ['d1', 'd2', 'd3']);
  assert.equal(over.overCap, true, '일 세대를 다 지워도 넘으면 overCap(장애 직전 · 최근본은 상한으로 지우지 않는다)');
  assert.equal(over.keptBytes, 400 * 1_048_576);
});

/* ── ② 파일 형식 ──────────────────────────────────────────────────── */
test('② 줄 묶음 왕복 · 지문 대조 · 형식 오류', async () => {
  const s = vcSlice('vcA', 1203, 7);
  const enc = await F.encodeSlice({ meta: { vcId: 'vcA', kind: 'latest' }, vcenter: s.vc, hosts: s.hosts, vms: s.vms, datastores: s.datastores, networks: s.networks });
  assert.ok(enc.rawBytes > enc.bytes);
  const back = await F.decodeSlice(enc.buffer, { sha: enc.sha });
  assert.deepEqual(back.vms, s.vms); assert.deepEqual(back.hosts, s.hosts); assert.deepEqual(back.vcenter, s.vc); assert.equal(back.meta.vcId, 'vcA');
  await assert.rejects(F.decodeSlice(enc.buffer, { sha: 'f'.repeat(64) }), (e) => e.code === 'sha');
  await assert.rejects(F.decodeSlice(zlib.gzipSync('{"t":"vcenter"}\n')), (e) => e.code === 'format', '머리 없음');
  await assert.rejects(F.decodeSlice(zlib.gzipSync('{"t":"meta"}\nnot json\n')), (e) => e.code === 'format');
  const live = new Map([['vm-1', { props: { 'config.uuid': 'u-1' }, nics: [{ mac: 'aa' }], disks: [], guest: [] }]]);
  const le = await F.encodeLive({ meta: { at: 5 }, details: live });
  const lb = await F.decodeLive(le.buffer, { sha: le.sha });
  assert.deepEqual([...lb.details], [...live]); assert.equal(lb.meta.at, 5);
});

/* ── ③ 보관 틱 ─────────────────────────────────────────────────────── */
test('③ 최근본은 간격마다 · 정상 → 끊김이면 장애 직전(lastGood 이 새것이면 그 값) · 끊긴 동안 새 세대 없음 · 돌아오면 다시', async () => {
  fresh();
  const a = vcSlice('vcA', 40, 4); const b = vcSlice('vcB', 30, 3);
  const t0 = 1_800_000_000_000;
  let snap = snapOf([a, b]);
  let r = await S.archiveTick(t0, { snap });
  assert.equal(r.action, 'ok'); assert.equal(r.wrote, 2);
  assert.equal((await S.archiveTick(t0 + 30 * 60_000, { snap })).wrote, 0, '간격(60분) 안에는 덮지 않는다');
  assert.equal((await S.archiveTick(t0 + 61 * 60_000, { snap })).wrote, 2);
  // vcA 끊김 — store 가 lastGood 을 서빙(unreachable + stale + staleSince), 마지막 최근본보다 새 값
  a.vc.status = 'unreachable'; a.vc.stale = true; a.vc.staleSince = t0 + 100 * 60_000; a.vms[0].name = 'changed-after-latest';
  snap = snapOf([a, b]);
  r = await S.archiveTick(t0 + 110 * 60_000, { snap });
  assert.equal(r.fail, 1);
  const fail = gensOf('vcA').find((g) => g.kind === 'fail');
  assert.equal(fail.at, t0 + 100 * 60_000, '장애 직전 = 서빙 중인 마지막 값의 시각');
  assert.equal((await ST.loadSlice('vcA', fail.id)).slice.vms[0].name, 'changed-after-latest', '최근본보다 새 lastGood 을 굳힌다');
  assert.equal(ST.index().vcs.vcA.state, 'down');
  const before = gensOf('vcA').length;
  r = await S.archiveTick(t0 + 400 * 60_000, { snap });
  assert.equal(gensOf('vcA').length, before, '끊긴 동안에는 새 세대를 만들지 않는다(최근본을 끊긴 값으로 덮지 않는다)');
  // lastGood 도 사라짐(6시간 창) — 빈 목록. 세대는 그대로
  a.vc.stale = false; delete a.vc.staleSince;
  snap = snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, b]);
  await S.archiveTick(t0 + 800 * 60_000, { snap });
  assert.equal(gensOf('vcA').length, before);
  assert.ok(gensOf('vcA').every((g) => g.vms === 40 || g.kind === 'fail'), '빈 목록이 세대를 덮지 않는다');
  // 돌아옴
  a.vc.status = 'connected';
  snap = snapOf([a, b]);
  await S.archiveTick(t0 + 900 * 60_000, { snap });
  assert.equal(ST.index().vcs.vcA.state, 'fresh');
  assert.ok(gensOf('vcA').find((g) => g.kind === 'latest').savedAt === t0 + 900 * 60_000);
});

test('③ 재시작 뒤 처음 본 끊김(lastGood 없음)도 최근본을 장애 직전으로 굳힌다 · 급변이면 덮기 전에 급변 직전 · 등록 해제 · 실데이터 포탈의 목 vCenter 는 넣지 않는다', async () => {
  fresh();
  const a = vcSlice('vcA', 50, 5); const b = vcSlice('vcB', 20, 3);
  const t0 = 1_800_000_000_000;
  await S.archiveTick(t0, { snap: snapOf([a, b]) });
  // 재시작(메모리 상태 초기화) — 색인의 state 'fresh' 는 파일에 남아 있다
  ST._resetStoreForTest(); S._resetForTest();
  a.vc.status = 'unreachable';
  await S.archiveTick(t0 + 10 * 60_000, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, b]) });
  const fail = gensOf('vcA').find((g) => g.kind === 'fail');
  assert.ok(fail, '재시작 뒤 처음 본 끊김');
  assert.equal(fail.vms, 50, '최근본을 복사');
  // 색인을 다시 세운 뒤(손상 — state 를 모른다) 처음 본 끊김도 최근본을 장애 직전으로
  {
    const b2 = vcSlice('vcB', 20, 3);
    fs.writeFileSync(path.join(TMP, 'inv-archive', 'index.json'), '{broken');
    ST._resetStoreForTest(); S._resetForTest();
    b2.vc.status = 'unreachable';
    const before = gensOf('vcB').length;
    await S.archiveTick(t0 + 20 * 60_000, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, { ...b2, vms: [], hosts: [], datastores: [], networks: [] }]) });
    const fb = gensOf('vcB').filter((g) => g.kind === 'fail');
    assert.equal(fb.length, 1, `색인 재구성 뒤 처음 본 끊김(state 모름 + 최근본 있음) — 세대 ${before} → ${gensOf('vcB').length}`);
    // 다시 정상으로(뒤 급변 시험을 위해)
    await S.archiveTick(t0 + 30 * 60_000, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, b]) });
  }
  // 급변: vcB VM 20 → 2(90% 감소)
  const bDrop = { ...b, vms: b.vms.slice(0, 2) };
  await S.archiveTick(t0 + 61 * 60_000, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, bDrop]) });
  const drop = gensOf('vcB').find((g) => g.kind === 'drop');
  assert.ok(drop, '급변 직전');
  assert.equal(drop.vms, 20, '덮기 전의 값'); assert.deepEqual(drop.drop, { vmsFrom: 20, vmsTo: 2, hostsFrom: 3, hostsTo: 3 });
  assert.equal(gensOf('vcB').find((g) => g.kind === 'latest').vms, 2, '최근본은 지금 값으로');
  // 등록 해제 — 스냅샷에서 빠짐
  await S.archiveTick(t0 + 130 * 60_000, { snap: snapOf([bDrop]) });
  assert.equal(ST.index().vcs.vcA.state, 'removed'); assert.ok(gensOf('vcA').length >= 2, '세대는 남는다');
  // 실데이터 포탈의 목 vCenter
  fresh();
  const m = vcSlice('mock-1', 5, 1, { vc: { mock: true } });
  await S.archiveTick(t0, { snap: snapOf([m]) });
  assert.equal(gensOf('mock-1').length, 0);
  await S.archiveTick(t0, { snap: snapOf([m], { source: 'mock' }) });
  assert.equal(gensOf('mock-1').length, 1, '데모 포탈은 넣는다(화면 시험)');
});

/* ── ④ 일 세대 · 수신함 · 보존 · 색인 ──────────────────────────────── */
test('④ 일 세대 — 직접 수집은 실시간 조회분 · 엣지 위임은 수신함(36시간 안) · 그사이 끊기면 만들지 않음 · 설정으로 끔', async () => {
  fresh();
  const a = vcSlice('vcA', 6, 2); const site = vcSlice('vcS', 4, 1, { vc: { collectSource: 'site', receivedAt: Date.now() } });
  const snap = snapOf([a, site]);
  store.snapshot = snap;
  const calls = [];
  S._setLiveForTest(async (id) => { calls.push(id); return { enriched: true, details: new Map([['vm-0', { props: { 'config.uuid': 'uuid-0' }, nics: [{ label: 'nic1', mac: '00:50:56:aa:bb:cc', network: 'pg-app', connected: true }], disks: [], guest: [] }]]) }; });
  // 엣지가 올린 실시간 칸(수신함)
  await S.acceptEdgeLive('vcS', 'vc-site', new Map([['vm-1', { props: { 'config.uuid': 'uuid-s1' }, nics: [], disks: [], guest: [] }]]), { agent: 'edgeS' });
  const slot = Date.now() - H;
  const r = await S.runDaily(slot, ['vcA', 'vcS']);
  assert.deepEqual(r, { slot, at: r.at, wrote: 2, live: 2, failed: 0 });
  assert.deepEqual(calls, ['vcA'], 'site vCenter 에는 로그인하지 않는다(수신함을 쓴다)');
  const dA = gensOf('vcA').find((g) => g.kind === 'daily');
  assert.equal(dA.live.src, 'direct'); assert.equal(dA.live.vms, 1);
  const dS = gensOf('vcS').find((g) => g.kind === 'daily');
  assert.equal(dS.live.src, 'edge');
  assert.equal(ST.index().vcs.vcA.dailySlotDone, slot);
  const got = await ST.loadSlice('vcA', dA.id);
  assert.equal(got.live.details.get('vm-0').nics[0].mac, '00:50:56:aa:bb:cc');
  // 수신함이 오래됨 → 'edge-none' · 실시간 칸 보관 끔 → 'off' · 그사이 끊김 → 만들지 않음
  ST.index().vcs.vcS.inbox.at = Date.now() - 40 * H;
  await S.runDaily(slot + 1, ['vcS']);
  assert.equal(gensOf('vcS').filter((g) => g.kind === 'daily').sort((x, y) => y.savedAt - x.savedAt)[0].liveWhy, 'edge-none');
  await S.runDaily(slot + 2, ['vcA'], { ...R.DEFAULTS, liveDaily: false });
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'daily').sort((x, y) => y.savedAt - x.savedAt)[0].liveWhy, 'off');
  const n = gensOf('vcA').length;
  a.vc.status = 'unreachable';
  store.snapshot = snapOf([{ ...a, vms: [] }, site]);
  await S.runDaily(slot + 3, ['vcA']);
  assert.equal(gensOf('vcA').length, n, '끊긴 vCenter 는 일 세대를 만들지 않는다');
  // 틱이 일 세대를 띄운다(오늘 몫이 없으면) — 끝날 때까지 기다린다
  fresh();
  a.vc.status = 'connected';
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => ({ enriched: false, enrichBlocked: { skipReason: 'x' } }));
  const t = await S.archiveTick(Date.now(), { snap: store.snapshot });
  assert.equal(t.queuedDaily, 1);
  for (let i = 0; i < 100 && S._dailyState(); i++) await new Promise((res) => setTimeout(res, 20));
  assert.equal(gensOf('vcA').find((g) => g.kind === 'daily')?.liveWhy, 'blocked', '로그인하지 않은 사유는 코드만(원문 · 주소 없음)');
});

test('④ 보존 실행 · 색인 읽기 오류면 쓰지 않음 · 색인 손상 · 없음이면 파일 머리로 다시 세움(고아로 지우지 않음)', async () => {
  fresh({ ...R.DEFAULTS, dailyKeepDays: 1 });
  const a = vcSlice('vcA', 10, 2);
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => ({ enriched: false }));
  await S.runDaily(Date.now() - 3 * 86_400_000, ['vcA']);
  await S.runDaily(Date.now() - 2 * 86_400_000, ['vcA']);
  for (const g of gensOf('vcA')) g.savedAt -= 3 * 86_400_000;   // 오래된 것으로
  ST.saveIndex();
  await S.archiveTick(Date.now(), { snap: store.snapshot });   // 최근본(가장 새 것)
  const p = await S.pruneNow(Date.now());
  assert.equal(p.removed, 2, '보존 기간 넘은 일 세대');
  assert.deepEqual(gensOf('vcA').map((g) => g.kind), ['latest']);
  const files = fs.readdirSync(path.join(TMP, 'inv-archive', ST.dirOf('vcA')));
  assert.equal(files.filter((f) => f.startsWith('daily-')).length, 0, '파일도 지운다');
  // 손상 → 머리로 다시 세운다
  const keep = gensOf('vcA')[0];
  fs.writeFileSync(path.join(TMP, 'inv-archive', 'index.json'), '{not json');
  ST._resetStoreForTest();
  await S.archiveTick(Date.now(), { snap: store.snapshot });
  assert.ok(gensOf('vcA').some((g) => g.id === keep.id), '손상된 색인 — 파일 머리로 세대를 되살린다');
  // 없음(누가 지움) → 머리로 다시 세운다
  fs.rmSync(path.join(TMP, 'inv-archive', 'index.json'));
  ST._resetStoreForTest();
  await S.archiveTick(Date.now(), { snap: store.snapshot });
  assert.ok(gensOf('vcA').some((g) => g.id === keep.id), '색인이 없어도 파일을 고아로 지우지 않는다');
  // 읽기 오류(EISDIR) → 쓰지 않는다
  const idx = path.join(TMP, 'inv-archive', 'index.json');
  fs.rmSync(idx); fs.mkdirSync(idx);
  ST._resetStoreForTest(); S._resetForTest();
  const before = fs.readdirSync(path.join(TMP, 'inv-archive', ST.dirOf('vcA'))).length;
  const r = await S.archiveTick(Date.now() + 2 * H, { snap: store.snapshot });
  assert.equal(r.action, 'index-unreadable');
  assert.equal(fs.readdirSync(path.join(TMP, 'inv-archive', ST.dirOf('vcA'))).length, before, '읽기 오류 중에는 아무것도 쓰지 않는다');
  fs.rmdirSync(idx);
});

/* ── ⑤ 엣지 정제 ─────────────────────────────────────────────────── */
test('⑤ 실시간 칸 정제 — 아는 필드만 · 상한 · 그 vCenter VM 만 · 엣지 compactLive 결과는 그대로 지난다', async () => {
  const L = await import('../src/invarchive/liveSanitize.js');
  const { compactLive } = await import('../src/vcenter/vmExport.js');
  const devXml = '<VirtualDevice xsi:type="VirtualVmxnet3"><label>Network adapter 1</label><macAddress>00:50:56:11:22:33</macAddress><backing><deviceName>pg-app</deviceName></backing><connectable><connected>true</connected></connectable></VirtualDevice>'
    + '<VirtualDevice xsi:type="VirtualDisk"><label>Hard disk 1</label><capacityInKB>41943040</capacityInKB><backing xsi:type="VirtualDiskFlatVer2BackingInfo"><fileName>[ds-1] a/a.vmdk</fileName><thinProvisioned>true</thinProvisioned><diskMode>persistent</diskMode></backing></VirtualDevice>';
  const guestXml = '<GuestDiskInfo><diskPath>/</diskPath><capacity>10737418240</capacity><freeSpace>5368709120</freeSpace></GuestDiskInfo>';
  const real = compactLive({ 'config.hardware.device': devXml, 'guest.disk': guestXml, 'config.uuid': 'u-1', 'config.createDate': '2025-03-11T00:00:00Z', 'summary.config.numVirtualDisks': 1 });
  const out = L.sanitizeLiveEntry(real);
  assert.deepEqual(out, real, '엣지가 만든 모양이 정제를 그대로 지난다(필드를 더하면 화이트리스트도)');
  const evil = L.sanitizeLiveEntry({ props: { 'config.uuid': 'x'.repeat(999), __proto__x: 1, 'secret.password': 'p', 'config.cpuHotAddEnabled': true }, nics: Array.from({ length: 50 }, () => ({ mac: 'm', extra: 'x' })), disks: [{ capacityGB: '12.5' }], guest: 'no' });
  assert.equal(evil.props['config.uuid'].length, 256); assert.ok(!('secret.password' in evil.props)); assert.equal(evil.props['config.cpuHotAddEnabled'], true);
  assert.equal(evil.nics.length, 32); assert.ok(!('extra' in evil.nics[0]));
  assert.equal(evil.disks[0].capacityGB, 12.5, '글자 수치는 수로'); assert.deepEqual(evil.guest, []);
  assert.equal(L.sanitizeLiveEntry('x'), null);
  const r = L.sanitizeLiveItems([['vm-1', real], ['vm-9', real], ['../x', real], ['vm-2', 'bad'], 'junk'], new Set(['vm-1', 'vm-2']));
  assert.deepEqual([...r.details.keys()], ['vm-1']);
  assert.deepEqual(r.dropped, { notVm: 1, bad: 3, over: 0 });
});

/* ── ⑥ 내보내기 ───────────────────────────────────────────────────── */
async function unzip(buf) {
  const out = new Map();
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8); const csize = buf.readUInt32LE(i + 18); const nlen = buf.readUInt16LE(i + 26); const xlen = buf.readUInt16LE(i + 28);
    const name = buf.toString('utf8', i + 30, i + 30 + nlen);
    const data = buf.subarray(i + 30 + nlen + xlen, i + 30 + nlen + xlen + csize);
    out.set(name, method === 8 ? zlib.inflateRawSync(data) : data);
    i += 30 + nlen + xlen + csize;
  }
  return out;
}
async function sheetText(xlsxBuf) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBuf);
  const out = {};
  wb.eachSheet((ws) => { const rows = []; ws.eachRow((r) => rows.push(r.values.slice(1).map((v) => (v && typeof v === 'object' && 'richText' in v ? v.richText.map((t) => t.text).join('') : v)))); out[ws.name] = rows; });
  return out;
}

test('⑥ 압축 파일 — 보관본 시점 표시 세 군데 · 보관된 실시간 칸 · 앞선 일 세대 조회분 · 지금 값 파일 · 일반 판본 MAC 가림 · 보관본 호스트 파일에 지금 값 없음', async () => {
  fresh();
  const X = await import('../src/invarchive/export.js');
  const a = vcSlice('vcA', 5, 2, { name: 'vc-seoul' }); const b = vcSlice('vcB', 3, 1, { name: 'vc-warsaw' });
  store.snapshot = snapOf([a, b]);
  S._setLiveForTest(async () => ({ enriched: true, details: new Map([['vm-0', { props: { 'config.uuid': 'uuid-zero' }, nics: [{ label: 'Network adapter 1', type: 'Vmxnet3', mac: '00:50:56:aa:bb:cc', network: 'pg-app', connected: true }], disks: [], guest: [] }]]) }));
  await S.runDaily(Date.now() - 2 * H, ['vcA']);
  // 그 뒤 VM 하나 생기고 vcA 끊김 → 장애 직전(실시간 칸은 앞선 일 세대 조회분)
  a.vms.push({ ...a.vms[0], id: 'vcA:vm-new', name: 'vcA-vm-new' });
  store.snapshot = snapOf([a, b]);
  await S.archiveTick(Date.now() - H, { snap: store.snapshot });
  a.vc.status = 'unreachable'; a.vc.stale = true; a.vc.staleSince = Date.now() - 30 * 60_000;
  store.snapshot = snapOf([a, b]);
  await S.archiveTick(Date.now(), { snap: store.snapshot });
  const fail = gensOf('vcA').find((g) => g.kind === 'fail');
  assert.ok(fail);
  const z = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: `gen:${fail.id}` }, { vcenterId: 'vcB', source: 'current' }], files: ['vm', 'host', 'ds', 'net'], edition: 'admin' });
  const files = await unzip(z.buffer);
  const names = [...files.keys()];
  assert.equal(names[0], '00_읽는법.xlsx');
  const vmName = names.find((n) => n.startsWith('01_VM_vc-seoul_보관본_'));
  assert.ok(vmName, `파일 이름에 보관 시각: ${names.join(', ')}`);
  assert.match(vmName, /_보관본_\d{8}-\d{4}\.xlsx$/);
  assert.ok(names.includes('01_VM_vc-warsaw.xlsx'), '지금 값은 꼬리 없음');
  const vm = await sheetText(files.get(vmName));
  const data = vm['데이터'];
  const flat = JSON.stringify(data);
  assert.match(JSON.stringify(vm['요약']), /보관본\(장애 직전\) — .* 에 읽은 값 · 지금 값이 아닙니다/, '기준 줄(요약 시트)');
  assert.match(JSON.stringify(vm['읽는 법']), /보관본\(장애 직전\)/, '읽는 법 시트의 인벤토리 줄');
  assert.match(JSON.stringify(vm['읽는 법']), /보관된 조회분 — /, '실시간 보강 줄');
  const headRow = data.find((r) => r.includes('자료 시점'));
  assert.ok(headRow, '행 끝 열 자료 시점');
  assert.ok(flat.includes('00:50:56:aa:bb:cc'), '보관된 실시간 칸(앞선 일 세대 조회분)');
  assert.ok(flat.includes('uuid-zero'));
  const newRow = data.find((r) => r.includes('vcA-vm-new'));
  assert.ok(newRow && newRow.includes('수집 안 됨'), '일 세대 뒤에 생긴 VM 은 수집 안 됨(0 · 빈칸 아님)');
  const readme = await sheetText(files.get('00_읽는법.xlsx'));
  const rows = JSON.stringify(readme['자료 시점']);
  assert.match(rows, /보관본 · 장애 직전/); assert.match(rows, /데이터 시각 이전의 일 세대 조회분/); assert.match(rows, /합계 — 지금 값\(정상\)/);
  assert.match(rows, /"보관본","1곳","—","—","—","—"/, '반증 L3 — 보관본 수는 더하지 않는다');
  const host = await sheetText(files.get(names.find((n) => n.startsWith('02_가상화호스트_vc-seoul_보관본_'))));
  const hostFlat = JSON.stringify(host);
  assert.match(hostFlat, /보관본에는 넣지 않습니다/, '재부팅 · iDRAC · Veeam 을 빼고 밝힌다');
  const nowHost = JSON.stringify(await sheetText(files.get(names.find((n) => n.startsWith('02_가상화호스트_vc-warsaw')))));
  assert.ok(nowHost.includes('예기치 않은 재부팅 후보'), '전제: 지금 값 호스트 파일은 재부팅 점검을 싣는다');
  assert.ok(!hostFlat.includes('예기치 않은 재부팅 후보'), '보관본 호스트 파일은 재부팅 점검(지금 이벤트 기준)을 싣지 않는다');
  const ds = await sheetText(files.get(names.find((n) => n.startsWith('03_데이터스토어_vc-seoul_보관본_'))));
  assert.ok(JSON.stringify(ds).includes('10.44.0.9'), '관리자 판본은 원격 호스트');
  // 일반 판본 — MAC · 원격 호스트 가림
  const zn = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: `gen:${fail.id}` }], files: ['vm', 'ds'], edition: 'normal' });
  const fn = await unzip(zn.buffer);
  const vmN = JSON.stringify(await sheetText(fn.get([...fn.keys()].find((n) => n.startsWith('01_VM_')))));
  assert.ok(!vmN.includes('00:50:56:aa:bb:cc'), '일반 판본 MAC 가림');
  const dsN = JSON.stringify(await sheetText(fn.get([...fn.keys()].find((n) => n.startsWith('03_')))));
  assert.ok(!dsN.includes('10.44.0.9'), '일반 판본은 원격 호스트 값이 없다');
  assert.ok(!dsN.includes('원격 호스트'), '일반 판본은 원격 호스트 열 자체가 없다(머리 · 값이 어긋나지 않게)');
});

test('⑥ 지문이 다르면 그 vCenter 는 못 만듦(다른 vCenter 는 만든다) · 추적 기록(축약 9열) · 등록 해제 vCenter 의 지금 값은 없음', async () => {
  fresh();
  const X = await import('../src/invarchive/export.js');
  const a = vcSlice('vcA', 4, 1, { name: 'vc-seoul' }); const b = vcSlice('vcB', 2, 1, { name: 'vc-warsaw' });
  store.snapshot = snapOf([a, b]);
  await S.archiveTick(Date.now(), { snap: store.snapshot });
  const g = gensOf('vcA')[0];
  const f = path.join(TMP, 'inv-archive', ST.dirOf('vcA'), `${g.id}.jsonl.gz`);
  const buf = fs.readFileSync(f); buf[buf.length - 5] ^= 0xff; fs.writeFileSync(f, buf);
  // 추적 기록 — vm-track.db 에 한 슬롯
  const db = await import('../src/vmtrack/db.js');
  const svc = await import('../src/vmtrack/service.js');
  let rosterOk = false;
  if (await db.getDb()) { await svc.takeSnapshot?.({ snap: snapOf([b]) }).catch(() => {}); rosterOk = (await db.loadRoster('vcB')).size > 0; }
  const items = [{ vcenterId: 'vcA', source: `gen:${g.id}` }, { vcenterId: 'vcB', source: 'current' }, ...(rosterOk ? [{ vcenterId: 'vcB', source: 'roster' }] : [])];
  const z = await X.buildOfflineZip({ items, files: ['vm'], edition: 'admin' });
  const names = (await unzip(z.buffer)).keys();
  const list = [...names];
  assert.ok(!list.some((n) => n.includes('vc-seoul')), '지문이 다른 보관본으로 파일을 만들지 않는다');
  assert.ok(list.includes('01_VM_vc-warsaw.xlsx'), '다른 vCenter 는 만든다');
  assert.match(z.rows[0].note.join(' '), /지문이 색인과 다릅니다/);
  if (rosterOk) assert.ok(list.some((n) => /^01_VM_vc-warsaw_추적기록_/.test(n)), '추적 기록 축약 파일');
  assert.equal(X.parseSource('gen:../x').ok, false); assert.equal(X.parseSource('current').ok, true);
});

/* ── ⑦ 라우트 ─────────────────────────────────────────────────────── */
async function call(method, url, body, user = { username: 'root', role: 'admin', scope: {} }) {
  const { api } = await import('../src/routes/api.js');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = user; next(); });
  app.use('/api', api);
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(500).json({ error: String(err?.message || err) }));
  const srv = http.createServer(app);
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api${url}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, body: ct.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
  } finally { srv.closeAllConnections?.(); srv.close(); }
}

test('⑦ 라우트 — 범위 계정은 자기 vCenter 만(조회 밖 404) · 등록 해제는 전체 범위만 · 시점 검사 · 설정 저장(rev) · 세대 삭제', async () => {
  fresh();
  const a = vcSlice('vcA', 3, 1, { name: 'vc-seoul' }); const b = vcSlice('vcB', 2, 1, { name: 'vc-warsaw' }); const old = vcSlice('vcOld', 2, 1, { name: 'vc-old' });
  await S.archiveTick(Date.now() - H, { snap: snapOf([a, b, old]) });
  store.snapshot = snapOf([a, b]);
  await S.archiveTick(Date.now(), { snap: store.snapshot });   // vcOld 등록 해제
  const scoped = { username: 'sc', role: 'admin', scope: { vcenters: ['vcA'] } };
  const g1 = await call('GET', '/tools/offline-export', null, scoped);
  assert.equal(g1.status, 200);
  assert.deepEqual(g1.body.vcenters.map((v) => v.id), ['vcA'], '범위 계정은 자기 vCenter 만');
  const g2 = await call('GET', '/tools/offline-export');
  assert.deepEqual(g2.body.vcenters.map((v) => [v.id, v.registered]).sort(), [['vcA', true], ['vcB', true], ['vcOld', false]], '전체 범위는 등록 해제된 vCenter 도');
  assert.ok(!JSON.stringify(g2.body).includes('"sha"'), '지문은 응답에 싣지 않는다');
  const genB = gensOf('vcB')[0];
  const genOld = gensOf('vcOld')[0];
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcB', source: `gen:${genB.id}` }] }, scoped)).status, 404, '범위 밖은 404');
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcOld', source: `gen:${genOld.id}` }] }, scoped)).status, 404, '등록 해제는 전체 범위만');
  // 범위에 등록 해제된 vCenter id 가 남아 있어도(옛 계정 범위) 전체 범위가 아니면 보지도 받지도 못한다
  const scopedOld = { username: 'sc2', role: 'admin', scope: { vcenters: ['vcA', 'vcOld'] } };
  assert.deepEqual((await call('GET', '/tools/offline-export', null, scopedOld)).body.vcenters.map((v) => v.id), ['vcA'], '범위에 남은 등록 해제 vCenter');
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcOld', source: `gen:${genOld.id}` }] }, scopedOld)).status, 404);
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcA', source: 'gen:latest-20000101-000000-zzzz' }] })).status, 404, '없는 세대');
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcOld', source: 'current' }] })).status, 400, '등록 해제는 지금 값 없음');
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [] })).status, 400);
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcA', source: 'current' }, { vcenterId: 'vcA', source: 'current' }] })).status, 400, '같은 vCenter 두 번');
  const ok = await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcOld', source: `gen:${genOld.id}` }], files: ['vm'], edition: 'admin' });
  assert.equal(ok.status, 200); assert.equal(ok.body.readUInt32LE(0), 0x04034b50, 'zip');
  // 설정 저장 — 범위 계정 403 · rev 없음 400 · 다른 rev 409 · 형식 오류 400(field)
  assert.equal((await call('PUT', '/tools/offline-export/settings', { settings: {}, rev: 'x' }, scoped)).status, 403);
  assert.equal((await call('PUT', '/tools/offline-export/settings', { settings: {} })).status, 400);
  assert.equal((await call('PUT', '/tools/offline-export/settings', { settings: {}, rev: 'stale' })).status, 409);
  const rev = g2.body.status.rev;
  const bad = await call('PUT', '/tools/offline-export/settings', { settings: { dropPct: 2 }, rev });
  assert.equal(bad.status, 400); assert.equal(bad.body.field, 'dropPct');
  const sv = await call('PUT', '/tools/offline-export/settings', { settings: { dailyKeepDays: 30 }, rev });
  assert.equal(sv.status, 200); assert.equal(sv.body.settings.dailyKeepDays, 30);
  // 세대 삭제 — 범위 계정 403 · 지움
  assert.equal((await call('DELETE', `/tools/offline-export/gen?vcenterId=vcB&id=${genB.id}`, null, scoped)).status, 403);
  assert.equal((await call('DELETE', `/tools/offline-export/gen?vcenterId=vcB&id=${genB.id}`)).status, 200);
  assert.ok(!gensOf('vcB').some((g) => g.id === genB.id));
  assert.equal((await call('DELETE', `/tools/offline-export/gen?vcenterId=vcB&id=${genB.id}`)).status, 404);
  // 색인을 못 읽으면 503(빈 목록을 내려보내지 않는다)
  const idx = path.join(TMP, 'inv-archive', 'index.json');
  fs.rmSync(idx); fs.mkdirSync(idx); ST._resetStoreForTest();
  const u = await call('GET', '/tools/offline-export');
  assert.equal(u.status, 503); assert.equal(u.body.code, 'archiveUnreadable');
  fs.rmdirSync(idx); ST._resetStoreForTest();
});

/* ── ⑧ 중앙 수신 ─────────────────────────────────────────────────── */
test('⑧ /api/central/inv-live — 개별 토큰 · site vCenter 만 · 남의 소유 403 · mock 차단 · 중앙 스냅샷에 없는 VM 은 뺀다', async () => {
  fresh();
  const { centralRouter } = await import('../src/routes/central.js');
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  const site = vcSlice('vcS', 3, 1, { vc: { collectSource: 'site' } });
  store.snapshot = snapOf([vcSlice('vcA', 2, 1), site]);
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/central', centralRouter);
  const srv = http.createServer(app);
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  try {
    const tokS = issueAgentToken('edgeS').token;
    const tokX = issueAgentToken('edgeX').token;
    // 소유 = 중앙 위임 인벤토리의 agent(TOFU — /guest-disk 와 같은 판정). 그 vCenter 의 인벤토리를 edgeS 가 올렸다.
    (await import('../src/central/inventory.js')).setInventory('vcS', { vcenter: { id: 'vcS', name: 'vc-site' }, hosts: [], vms: [], datastores: [], networks: [] }, 'edgeS', Date.now());
    const push = (tok, body) => fetch(`http://127.0.0.1:${port}/api/central/inv-live`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tok }, body: JSON.stringify(body) });
    const entry = { props: { 'config.uuid': 'u' }, nics: [{ mac: '00:50:56:00:00:01' }], disks: [], guest: [] };
    let r = await push(tokS, { vcenterId: 'vcS', vcenterName: 'vc-site', items: [['vm-0', entry], ['vm-1', entry], ['vm-99', entry]] });
    let b = await r.json();
    assert.equal(r.status, 200, JSON.stringify(b)); assert.equal(b.vms, 2); assert.deepEqual(b.dropped, { notVm: 1, bad: 0, over: 0 });
    assert.equal(ST.index().vcs.vcS.inbox.vms, 2); assert.equal(ST.index().vcs.vcS.inbox.agent, 'edgeS');
    const ib = await ST.readInbox('vcS');
    assert.equal(ib.details.get('vm-0').nics[0].mac, '00:50:56:00:00:01');
    r = await push(tokX, { vcenterId: 'vcS', items: [['vm-0', entry]] });
    assert.equal(r.status, 403, '다른 엣지는 덮어쓸 수 없다');
    r = await push(tokS, { vcenterId: 'vcA', items: [['vm-0', entry]] });
    assert.equal(r.status, 403, '중앙 직접 수집 vCenter 는 받지 않는다');
    r = await push(tokS, { vcenterId: 'vcS', source: 'mock', items: [['vm-0', entry]] });
    assert.equal(r.status, 400); assert.equal((await r.json()).mockBlocked, true);
    r = await push(tokS, { vcenterId: 'vcS', items: [['vm-77', entry]] });
    assert.equal(r.status, 400, '맞는 VM 이 없으면 받지 않는다(앞 수신함을 지우지 않는다)');
    assert.equal(ST.index().vcs.vcS.inbox.vms, 2);
    r = await push('wrong', { vcenterId: 'vcS', items: [] });
    assert.ok([401, 403].includes(r.status));
  } finally { srv.closeAllConnections?.(); srv.close(); }
});

/* ── ⑨ 반증 1회차 회귀(H1 · H2 · M1~M9 · L1~L7 — 재현 스크립트를 옮김) ─────────────────── */
test('⑨ H1 · M3 — 장애 직전 · 급변 직전은 굳힐 때 그 데이터 시각 이전의 일 세대 조회분을 함께 복사(일 세대가 보존으로 지워져도 남는다) · 최근본이 빌리는 일 세대는 보존이 지킨다', async () => {
  fresh();
  const a = vcSlice('vcA', 40, 4);
  const t0 = Date.now() - 20 * 86_400_000;
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => ({ enriched: true, details: new Map(a.vms.map((v) => [v.id.slice(4), { props: { 'config.uuid': `u-${v.id}` }, nics: [{ mac: `mac-${v.id}` }], disks: [], guest: [] }])) }));
  await S.archiveTick(t0, { snap: store.snapshot });
  await S.runDaily(t0, ['vcA']);
  const daily = gensOf('vcA').find((g) => g.kind === 'daily');
  // 급감(40 → 10) — 급변 직전은 급감 앞 최근본 + 그 데이터 시각 이전 일 세대(40대분)
  const cut = { ...a, vms: a.vms.slice(0, 10) };
  await S.archiveTick(t0 + 2 * H, { snap: snapOf([cut]) });
  const drop = gensOf('vcA').find((g) => g.kind === 'drop');
  assert.ok(drop?.live, '급변 직전이 실시간 칸을 함께 갖는다(자체 완결)');
  const dg = await ST.loadSlice('vcA', drop.id);
  assert.equal(dg.live.details.size, 40, '급감 앞 조회분(지워진 VM 의 MAC · UUID 포함 — 반증 M3)');
  assert.equal(dg.slice.meta.kind, 'drop', '반증 M4 — 파일 머리도 자기 종류를 말한다');
  // 끊김 → 장애 직전도 조회분을 함께
  await S.archiveTick(t0 + 5 * H, { snap: snapOf([{ ...cut, vc: { ...cut.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }]) });
  const fail = gensOf('vcA').find((g) => g.kind === 'fail');
  assert.ok(fail?.live, '장애 직전이 실시간 칸을 함께 갖는다');
  // 15일 뒤 보존 — 일 세대가 지워져도 장애 직전 · 급변 직전의 칸은 남는다
  await S.pruneNow(t0 + 16 * 86_400_000, { ...R.DEFAULTS });
  const X = await import('../src/invarchive/export.js');
  const z = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: `gen:${fail.id}` }], files: ['vm'], edition: 'admin' });
  assert.match(z.rows[0].live, /조회분/, `보존 뒤에도 칸이 있다: ${z.rows[0].live}`);
  // 최근본이 빌리는 일 세대(실시간 칸이 있는 가장 새 것)는 기간이 지나도 지키지 않으면 최근본의 칸이 사라진다 — 보존 계획이 지킨다
  const plan = R.prunePlan([{ vcId: 'v', id: 'l', kind: 'latest', savedAt: 100 * 86_400_000, bytes: 1 }, { vcId: 'v', id: 'd', kind: 'daily', savedAt: 1, bytes: 1, live: { sha: 'x' } }], 100 * 86_400_000, { ...R.DEFAULTS });
  assert.ok(!plan.remove.some((x) => x.id === 'd'), '빌려 쓰는 일 세대를 지키다');
  void daily;
});

test('⑨ H2 · M4 — 다시 세우기 전 수신 · 삭제가 반쪽 색인을 저장하지 않는다 · 색인에 없는 파일은 지우지 않고 편입(종류는 id 접두)', async () => {
  fresh();
  const a = vcSlice('vcA', 5, 1); const site = vcSlice('vcS', 3, 1, { vc: { collectSource: 'site' } });
  store.snapshot = snapOf([a, site]);
  await S.archiveTick(Date.now() - 3 * H, { snap: store.snapshot });
  a.vc.status = 'unreachable';
  await S.archiveTick(Date.now() - 2 * H, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, site]) });
  const ids = gensOf('vcA').map((g) => [g.id, g.kind]).sort();
  assert.deepEqual(ids.map((x) => x[1]).sort(), ['fail', 'latest']);
  // 색인이 사라짐 → 꺼진 채(틱이 일찍 돌아간다) 엣지 수신 먼저 → 재시작
  writeJson('inv-archive.json', { ...R.DEFAULTS, enabled: false });
  fs.rmSync(path.join(TMP, 'inv-archive', 'index.json'));
  ST._resetStoreForTest(); S._resetForTest();
  assert.equal((await S.archiveTick(Date.now(), { snap: store.snapshot })).action, 'off');
  await S.acceptEdgeLive('vcS', 'vc-site', new Map([['vm-0', { props: {}, nics: [], disks: [], guest: [] }]]), { agent: 'e' });
  ST._resetStoreForTest(); S._resetForTest();
  writeJson('inv-archive.json', { ...R.DEFAULTS });
  await S.archiveTick(Date.now(), { snap: store.snapshot });
  assert.deepEqual(gensOf('vcA').map((g) => [g.id, g.kind]).sort(), ids, '옛 세대가 그대로(지우지 않고 편입 · 장애 직전이 최근본으로 되돌아가지 않는다)');
  const files = fs.readdirSync(path.join(TMP, 'inv-archive', ST.dirOf('vcA')));
  assert.equal(files.filter((f) => f.endsWith('.jsonl.gz') && !f.includes('.live.')).length, 2, '파일도 그대로');
  // 색인에 없는 하루 넘은 파일(고아)도 지우지 않고 편입
  const g = gensOf('vcA')[0];
  ST.index().vcs.vcA.gens = ST.index().vcs.vcA.gens.filter((x) => x.id !== g.id); ST.saveIndex();
  ST._resetStoreForTest();
  await ST.ensureIndex();
  assert.ok(gensOf('vcA').some((x) => x.id === g.id), '고아는 편입');
});

test('⑨ M1 · L2 — 깜빡임마다 장애 직전이 쌓이지 않는다(같은 값 · 6시간 안) · vCenter 마다 개수 상한 · 최근본 파일이 없어도 급변에 최근본은 쓴다', async () => {
  fresh();
  const a = vcSlice('vcA', 20, 2);
  let t = Date.now() - 10 * H;
  for (let i = 0; i < 12; i++) {
    a.vms[0].name = `n-${i}`;   // 정상 사이마다 값이 조금씩 바뀐다(새 lastGood)
    await S.archiveTick(t, { snap: snapOf([a]) }); t += 3 * 60_000;
    await S.archiveTick(t, { snap: snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable', stale: true, staleSince: t - 60_000 } }]) }); t += 3 * 60_000;
  }
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'fail').length, 1, '6시간 안 깜빡임은 첫 장애 직전 하나');
  const many = Array.from({ length: 40 }, (_, i) => ({ vcId: 'v', id: `f${i}`, kind: 'fail', savedAt: 1000 + i, bytes: 1 }));
  const plan = R.prunePlan([...many, { vcId: 'v', id: 'l', kind: 'latest', savedAt: 2000, bytes: 1 }], 3000, { ...R.DEFAULTS });
  assert.equal(plan.remove.filter((x) => x.why === 'count').length, 40 - R.EVENT_MAX_PER_VC, 'vCenter 마다 장애 직전 · 급변 직전 상한');
  // L2: 최근본 파일이 사라졌는데 급감 — 급변 직전은 굳히지 못해도 최근본은 쓴다
  fresh();
  const b = vcSlice('vcB', 30, 3);
  await S.archiveTick(Date.now() - 3 * H, { snap: snapOf([b]) });
  const lt = gensOf('vcB')[0];
  fs.rmSync(path.join(TMP, 'inv-archive', ST.dirOf('vcB'), `${lt.id}.jsonl.gz`));
  await S.archiveTick(Date.now() - H, { snap: snapOf([{ ...b, vms: b.vms.slice(0, 3) }]) });
  const l2 = gensOf('vcB').find((g) => g.kind === 'latest');
  assert.equal(l2.vms, 3, '최근본은 지금 값으로');
});

test('⑨ M2 · M9 · L1 — 조회 중 끊기면 일 세대를 쓰지 않음 · 쓰기 실패는 물러남(틱마다 로그인하지 않음) · 시계가 튀어도 보관이 멈추지 않음', async () => {
  fresh();
  const a = vcSlice('vcA', 6, 1);
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => { store.snapshot = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }]); return { enriched: true, details: new Map() }; });
  await S.runDaily(Date.now() - H, ['vcA']);
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'daily').length, 0, '반증 M2 — 0 대 일 세대를 지금 값으로 쓰지 않는다');
  // M9: 쓰기가 실패하면 그 vCenter 는 물러남 동안 다시 띄우지 않는다
  fresh();
  store.snapshot = snapOf([a]);
  let calls = 0;
  S._setLiveForTest(async () => { calls += 1; throw new Error('boom /tmp/secret/path'); });
  for (let i = 0; i < 5; i++) {
    await S.archiveTick(Date.now() + i * 60_000, { snap: store.snapshot });
    for (let k = 0; k < 50 && S._dailyState(); k++) await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(calls, 1, `반증 M9 — 틱 5번에 실시간 조회 ${calls}번`);
  assert.ok(!S.archiveStatus().lastError.message.includes('/tmp/secret'), '반증 M7 · L6 — 오류 문구에 경로가 없다');
  // L1: 1년 앞 틱 뒤 바로잡힌 시계 — 최근본 · 일 세대가 다시 돈다
  fresh();
  S._setLiveForTest(async () => ({ enriched: false }));
  const now = Date.now();
  await S.archiveTick(now + 365 * 86_400_000, { snap: store.snapshot });
  for (let k = 0; k < 50 && S._dailyState(); k++) await new Promise((r) => setTimeout(r, 10));
  const r = await S.archiveTick(now + 2 * H, { snap: store.snapshot });
  assert.equal(r.wrote, 1, '시계가 되돌아온 뒤 최근본을 다시 쓴다');
  assert.equal(r.queuedDaily, 1, '일 세대도 다시');
  for (let k = 0; k < 50 && S._dailyState(); k++) await new Promise((res) => setTimeout(res, 10));
});

test('⑨ M5 · M7 — 다시 등록된 vCenter 는 한 줄 · 등록 해제 표지를 거둔다 · 비활성 vCenter 의 보관본도 보인다 · 범위 계정 상태에 함대 값 없음', async () => {
  fresh();
  const a = vcSlice('vcA', 3, 1, { name: 'vc-seoul' }); const b = vcSlice('vcB', 2, 1, { name: 'vc-warsaw' });
  await S.archiveTick(Date.now() - 3 * H, { snap: snapOf([a, b]) });
  await S.archiveTick(Date.now() - 2 * H, { snap: snapOf([b]) });   // vcA 등록 해제
  assert.equal(ST.index().vcs.vcA.state, 'removed');
  store.snapshot = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }, { ...b, vc: { ...b.vc, status: 'disabled' } }]);
  await S.archiveTick(Date.now() - H, { snap: store.snapshot });
  assert.equal(ST.index().vcs.vcA.state, 'down', '다시 등록(끊긴 채) — 등록 해제 표지를 거둔다');
  const g = await call('GET', '/tools/offline-export');
  assert.deepEqual(g.body.vcenters.map((v) => v.id).sort(), ['vcA', 'vcB'], '한 줄씩');
  const vb = g.body.vcenters.find((v) => v.id === 'vcB');
  assert.equal(vb.now.state, 'disabled'); assert.ok(vb.archive.gens.length, '비활성 vCenter 의 보관본도 보인다');
  assert.equal((await call('POST', '/tools/offline-export/zip', { items: [{ vcenterId: 'vcB', source: 'current' }] })).status, 400, '비활성은 지금 값 없음');
  const sc = await call('GET', '/tools/offline-export', null, { username: 'sc', role: 'admin', scope: { vcenters: ['vcA'] } });
  assert.equal(sc.body.status.scoped, true);
  for (const k of ['usage', 'lastError', 'lastTick', 'daily', 'lastDaily', 'lastPrune']) assert.ok(!(k in sc.body.status), `범위 계정 상태에 ${k} 없음`);
});

test('⑨ M6 · M8 · L3 · L4 — 보관본에 지금 값(Veeam · 게스트 디스크 DB · 내보낸 날 기준 계산)이 섞이지 않음 · 끊긴 vCenter 의 지금 값은 로그인하지 않음 · 00 의 모르는 수 · 자료 시점 문구', async () => {
  fresh();
  const X = await import('../src/invarchive/export.js');
  const a = vcSlice('vcA', 3, 1, { name: 'vc-seoul' });
  a.vms[0].bootTime = new Date(Date.now() - 86_400_000).toISOString();
  store.snapshot = snapOf([a]);
  await S.archiveTick(Date.now(), { snap: store.snapshot });
  const lt = gensOf('vcA')[0];
  const z = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: `gen:${lt.id}` }], files: ['vm'], edition: 'admin', now: Date.now() + 20 * 86_400_000 });
  const files = await unzip(z.buffer);
  const vm = await sheetText(files.get([...files.keys()].find((n) => n.startsWith('01_VM_'))));
  const headRow = vm['데이터'].find((r) => r.includes('VM 이름'));
  assert.ok(!headRow.some((h) => /Veeam/.test(String(h))), '반증 M6 — 보관본 VM 파일에 Veeam 열이 없다');
  // M8: 끊긴(lastGood 서빙) vCenter 의 지금 값 — 실시간 조회(로그인)를 하지 않는다
  const vmx = await import('../src/vcenter/vmExport.js');
  const before = vmx._vmExportCacheSize?.();
  store.snapshot = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable', stale: true, staleSince: Date.now() - H } }]);
  const z2 = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: 'current' }], files: ['vm', 'ds'], edition: 'admin' });
  assert.equal(vmx._vmExportCacheSize?.(), before, '반증 M8 — 실시간 조회를 시작하지 않았다');
  assert.match(z2.rows[0].live, /조회하지 않음/);
  const f2 = await unzip(z2.buffer);
  const ds = JSON.stringify(await sheetText(f2.get([...f2.keys()].find((n) => n.startsWith('03_')))));
  assert.match(ds, /마지막 값 .* · 지금 값 아님/, '반증 L4 — 자료 시점이 지금 값이 아님을 말한다');
  // L3: 값 없는 vCenter 의 지금 값 → 00 에 0 이 아니라 —
  store.snapshot = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }]);
  const z3 = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: 'current' }], files: ['ds'], edition: 'admin' });
  assert.equal(z3.rows[0].vms, null, '반증 L3 — 모르는 수는 0 이 아니다');
});

/* ── ⑩ 엣지 push 진입 함수 → 실제 중앙 라우터(같은 프로세스 · 가짜 중앙 주소) ─────────────────── */
test('⑩ pushInvLiveNow — 엣지가 자기 vCenter 실시간 칸을 실제 centralRouter 로 올리고 중앙 수신함에 들어간다 · 위임받은 · 목 · 비활성은 보내지 않는다', async () => {
  fresh();
  const { centralRouter } = await import('../src/routes/central.js');
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  const { config } = await import('../src/config.js');
  const P = await import('../src/agent/invLivePush.js');
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/central', centralRouter);
  const srv = http.createServer(app);
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  const keep = { url: config.agent.centralUrl, tok: config.agent.centralToken, name: config.agent.name };
  try {
    // 엣지 쪽 스냅샷: vcS 를 직접 수집(collectSource 없음) · 위임받은 것 · 목 · 비활성은 건너뛴다. 중앙 쪽 판정은 같은 프로세스의 등록부(vcS = site)를 본다.
    const s = vcSlice('vcS', 3, 1);
    store.snapshot = snapOf([s, vcSlice('vcOther', 2, 1, { vc: { collectSource: 'site' } }), vcSlice('mock-x', 2, 1, { vc: { mock: true } }), vcSlice('vcOff', 2, 1, { vc: { status: 'disabled' } })]);
    (await import('../src/central/inventory.js')).setInventory('vcS', { vcenter: { id: 'vcS' }, hosts: [], vms: [], datastores: [], networks: [] }, 'edgeS', Date.now());
    Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${port}`, centralToken: issueAgentToken('edgeS').token, name: 'edgeS' });
    const seen = [];
    P._setInvLiveForTest(async (id) => { seen.push(id); return { enriched: true, total: 3, details: new Map([['vm-0', { props: { 'config.uuid': 'edge-u0' }, nics: [{ label: 'n', type: 'x', mac: '00:50:56:ee:00:00', network: 'pg', connected: true }], disks: [], guest: [] }]]) }; });
    const r = await P.pushInvLiveNow();
    assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.sent, 1); assert.equal(r.skipped, 3, '위임받은 · 목 · 비활성');
    assert.deepEqual(seen, ['vcS']);
    const ib = await ST.readInbox('vcS');
    assert.equal(ib.details.get('vm-0').props['config.uuid'], 'edge-u0');
    assert.equal(P.invLivePushStatus().last.sent, 1, '상태를 남긴다(무음 실패 금지)');
    // 빈 조회는 올리지 않는다(중앙의 앞 조회분을 지우지 않게)
    P._setInvLiveForTest(async () => ({ enriched: true, details: new Map() }));
    const r2 = await P.pushInvLiveNow();
    assert.equal(r2.sent, 0); assert.equal(ST.index().vcs.vcS.inbox.vms, 1);
  } finally {
    P._setInvLiveForTest(null);
    Object.assign(config.agent, { centralUrl: keep.url, centralToken: keep.tok, name: keep.name });
    srv.closeAllConnections?.(); srv.close();
  }
});
