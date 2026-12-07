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
// ⑪ 이 쓰는 모듈 — 맨 위에서(시험 등록 뒤의 최상위 await 는 앞 시험 · after 훅과 겹쳐 돈다 — 임시 폴더가 먼저 지워졌다)
const ES = await import('../src/security/emergencyStop.js');
const SAMP = await import('../src/metrics/sampler.js');
const { pollerCheck } = await import('../src/health/services.js');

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
/**
 * 보관 폴더를 비우고 모듈 상태를 처음으로. 앞 시험의 틱이 띄운 일 세대 실행기가 끝나기를 먼저 기다린다(시험 사이에 겹치지 않게 · 5축 T4) ·
 * 실시간 조회는 기본으로 '조회 못 함' 대체(시험이 실제 vCenter 주소로 로그인하지 않게 — 필요한 시험은 자기 대체를 건다).
 */
async function fresh(settings = null) {
  await S._awaitDailyForTest();
  try { fs.rmSync(path.join(TMP, 'inv-archive'), { recursive: true, force: true }); } catch { /* */ }
  try { fs.rmSync(path.join(TMP, 'inv-archive.json'), { force: true }); } catch { /* */ }
  if (settings) writeJson('inv-archive.json', settings);
  ST._resetStoreForTest(); S._resetForTest(); S._setLiveForTest(async () => ({ enriched: false }));
}
/** 기준 시각 — 실제 시각을 정시 경계로 떨어뜨려 고정(고정 epoch · Date.now() 직접 둘 다 깨진다 — docs/rules/common.md). */
const T0 = Math.floor(Date.now() / H) * H;
const MIN = 60_000;
/** 끊김이 장애 직전 확정 시간을 넘기도록 한 번 더 틱(같은 스냅샷). */
const CONFIRM = R.FAIL_CONFIRM_MS + MIN;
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
  await fresh();
  const a = vcSlice('vcA', 40, 4); const b = vcSlice('vcB', 30, 3);
  const t0 = T0;
  let snap = snapOf([a, b]);
  let r = await S.archiveTick(t0, { snap });
  assert.equal(r.action, 'ok'); assert.equal(r.wrote, 2);
  assert.equal((await S.archiveTick(t0 + 30 * 60_000, { snap })).wrote, 0, '간격(60분) 안에는 덮지 않는다');
  assert.equal((await S.archiveTick(t0 + 61 * 60_000, { snap })).wrote, 2);
  // vcA 끊김 — store 가 lastGood 을 서빙(unreachable + stale + staleSince), 마지막 최근본보다 새 값
  a.vc.status = 'unreachable'; a.vc.stale = true; a.vc.staleSince = t0 + 100 * 60_000; a.vms[0].name = 'changed-after-latest';
  snap = snapOf([a, b]);
  r = await S.archiveTick(t0 + 110 * 60_000, { snap });
  assert.equal(r.fail, 0, '반증 2회차 2-1 — 끊김이 확정 시간을 넘기기 전에는 굳히지 않는다(깜빡임)');
  assert.equal(ST.index().vcs.vcA.failDue, true);
  r = await S.archiveTick(t0 + 110 * 60_000 + CONFIRM, { snap });
  assert.equal(r.fail, 1);
  assert.equal(ST.index().vcs.vcA.failDue, undefined, '한 끊김에 한 번 — 굳힌 뒤 표지를 거둔다(실패해도 매 틱 다시 하지 않는다 · 변이 R25)');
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
  await fresh();
  const a = vcSlice('vcA', 50, 5); const b = vcSlice('vcB', 20, 3);
  const t0 = T0;
  await S.archiveTick(t0, { snap: snapOf([a, b]) });
  // 재시작(메모리 상태 초기화) — 색인의 state 'fresh' 는 파일에 남아 있다
  ST._resetStoreForTest(); S._resetForTest();
  a.vc.status = 'unreachable';
  await S.archiveTick(t0 + 10 * 60_000, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, b]) });
  ST._resetStoreForTest(); S._resetForTest();   // 확정 전 재시작 — 표지(failDue)는 색인에 남는다
  await S.archiveTick(t0 + 10 * 60_000 + CONFIRM, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, b]) });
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
    await S.archiveTick(t0 + 20 * 60_000 + CONFIRM, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, { ...b2, vms: [], hosts: [], datastores: [], networks: [] }]) });
    const fb = gensOf('vcB').filter((g) => g.kind === 'fail');
    assert.equal(fb.length, 1, `색인 재구성 뒤 처음 본 끊김(state 모름 + 최근본 있음) — 세대 ${before} → ${gensOf('vcB').length}`);
    // 같은 데이터 시각은 다시 굳히지 않는다 — vcA 는 다시 세운 뒤에도 끊긴 채(state 모름)라 확정 틱이 돌지만 이미 같은 값의 장애 직전이 있다(반증 M1 · 변이 R3)
    assert.equal(gensOf('vcA').filter((g) => g.kind === 'fail').length, 1, '같은 데이터 시각의 장애 직전은 하나');
    // 다시 정상으로(뒤 급변 시험을 위해)
    await S.archiveTick(t0 + 40 * 60_000, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, b]) });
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
  await fresh();
  const m = vcSlice('mock-1', 5, 1, { vc: { mock: true } });
  await S.archiveTick(t0, { snap: snapOf([m]) });
  assert.equal(gensOf('mock-1').length, 0);
  await S.archiveTick(t0, { snap: snapOf([m], { source: 'mock' }) });
  assert.equal(gensOf('mock-1').length, 1, '데모 포탈은 넣는다(화면 시험)');
});

/* ── ④ 일 세대 · 수신함 · 보존 · 색인 ──────────────────────────────── */
test('④ 일 세대 — 직접 수집은 실시간 조회분 · 엣지 위임은 수신함(36시간 안) · 그사이 끊기면 만들지 않음 · 설정으로 끔', async () => {
  await fresh();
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
  await fresh();
  a.vc.status = 'connected';
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => ({ enriched: false, enrichBlocked: { skipReason: 'x' } }));
  const t = await S.archiveTick(Date.now(), { snap: store.snapshot });
  assert.equal(t.queuedDaily, 1);
  for (let i = 0; i < 100 && S._dailyState(); i++) await new Promise((res) => setTimeout(res, 20));
  assert.equal(gensOf('vcA').find((g) => g.kind === 'daily')?.liveWhy, 'blocked', '로그인하지 않은 사유는 코드만(원문 · 주소 없음)');
});

test('④ 보존 실행 · 색인 읽기 오류면 쓰지 않음 · 색인 손상 · 없음이면 파일 머리로 다시 세움(고아로 지우지 않음)', async () => {
  await fresh({ ...R.DEFAULTS, dailyKeepDays: 1 });
  const a = vcSlice('vcA', 10, 2);
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => ({ enriched: false }));
  await S.runDaily(Date.now() - 3 * 86_400_000, ['vcA']);
  await S.runDaily(Date.now() - 2 * 86_400_000, ['vcA']);
  for (const g of gensOf('vcA')) g.savedAt -= 3 * 86_400_000;   // 오래된 것으로
  await ST.saveIndex();
  const oldDaily = gensOf('vcA').map((g) => g.id);
  await S.archiveTick(Date.now(), { snap: store.snapshot });   // 최근본(가장 새 것) — 오늘 몫 일 세대도 띄운다
  await S._awaitDailyForTest();
  const p = await S.pruneNow(Date.now());
  assert.equal(p.removed, 2, '보존 기간 넘은 일 세대');
  assert.ok(!gensOf('vcA').some((g) => oldDaily.includes(g.id)));
  assert.ok(gensOf('vcA').some((g) => g.kind === 'latest'));
  const files = fs.readdirSync(path.join(TMP, 'inv-archive', ST.dirOf('vcA')));
  assert.ok(!files.some((f) => oldDaily.some((id) => f.startsWith(id))), '파일도 지운다');
  assert.deepEqual(ST.index().vcs.vcA.trash, [], '휴지통 표지를 거뒀다');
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
  await fresh();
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
  await S.archiveTick(Date.now() - CONFIRM, { snap: store.snapshot });
  await S.archiveTick(Date.now(), { snap: store.snapshot });
  const fail = gensOf('vcA').find((g) => g.kind === 'fail');
  assert.ok(fail);
  assert.equal(fail.live?.copied, true, '장애 직전은 굳힐 때 앞선 일 세대 칸을 붙였다(스스로 완결)');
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
  assert.match(rows, /보관본 · 장애 직전/); assert.match(rows, /앞선 일 세대 조회분/); assert.match(rows, /합계 — 지금 값\(정상\)/);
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
  await fresh();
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
  // 5축 T2: 예전에는 없는 함수(takeSnapshot?.)를 불러 이 갈래가 늘 건너뛰어졌다 — 실제 함수로 한 슬롯을 남기고, DB 가 없으면 실패로 본다
  assert.ok(await db.getDb(), '추적 기록 DB 를 열 수 있다(node:sqlite)');
  const took = await svc.takeVmSnapshot(snapOf([b]), { trigger: 'manual' });
  assert.notEqual(took?.ok, false, JSON.stringify(took));
  assert.equal((await db.loadRoster('vcB')).size, 2, '추적 기록 로스터');
  const items = [{ vcenterId: 'vcA', source: `gen:${g.id}` }, { vcenterId: 'vcB', source: 'current' }];
  const z = await X.buildOfflineZip({ items, files: ['vm'], edition: 'admin' });
  const names = (await unzip(z.buffer)).keys();
  const list = [...names];
  assert.ok(!list.some((n) => n.includes('vc-seoul')), '지문이 다른 보관본으로 파일을 만들지 않는다');
  assert.ok(list.includes('01_VM_vc-warsaw.xlsx'), '다른 vCenter 는 만든다');
  assert.match(z.rows[0].note.join(' '), /지문이 색인과 다릅니다/);
  // D8 — 보관본이 없는 vCenter 의 추적 기록 축약 9열(같은 vCenter 를 두 시점으로 한 요청에 담지 않는다 — 따로)
  const zr = await X.buildOfflineZip({ items: [{ vcenterId: 'vcB', source: 'roster' }], files: ['vm', 'host', 'ds'], edition: 'admin' });
  const fr = await unzip(zr.buffer);
  const rn = [...fr.keys()].find((n) => /^01_VM_vc-warsaw_추적기록_\d{8}-\d{4}\.xlsx$/.test(n));
  assert.ok(rn, `추적 기록 축약 파일: ${[...fr.keys()].join(', ')}`);
  assert.ok(![...fr.keys()].some((n) => /^0[23]_/.test(n)), '축약 기록은 호스트 · 데이터스토어 파일이 없다');
  const rs = await sheetText(fr.get(rn));
  const head = rs['VM(축약)'].find((r) => r.includes('VM'));
  assert.deepEqual(head, ['VM', '클러스터', '호스트', '데이터스토어', '전원', 'vCPU', '메모리 MB', '디스크 GB', '게스트 OS', '자료 시점'], '9열 + 자료 시점');
  assert.equal(rs['VM(축약)'].filter((r) => String(r[0]).startsWith('vcB-vm-')).length, 2);
  assert.match(JSON.stringify(rs), /지금 값이 아닙니다/);
  assert.equal(zr.rows[0].label, 'VM 추적 기록(축약)'); assert.equal(zr.rows[0].hosts, null, '축약 기록의 호스트 수는 모름(0 아님)');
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
  await fresh();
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
  await fresh();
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
  await fresh();
  const a = vcSlice('vcA', 40, 4);
  // 기준 시각(2026-12-08 시각 의존 수정 — docs/rules/common.md '⚠ 재발'): 일 세대의 보관 시각은 runDaily 안의 **실제 시각**이다. 예전에는 틱만 20일 전(t0)으로 돌려
  //   일 세대가 늘 'vCenter 의 가장 새 세대'(prunePlan 이 지키는 마지막 한 벌)였고, 통과는 ① 첫 틱이 띄운 일 세대와 시험이 따로 부른 runDaily 가 겹쳐 만든 두 벌의
  //   ms 순서 ② t0+2H 틱이 일 세대 시각(00:10)을 넘어 띄운, 기다리지 않는 세 번째 일 세대 — 두 경합에 기댔다(KST 22:10~00:10 은 ② · 나머지 시각은 ① 의 뽑기).
  //   그래서 t0 를 실제 시각 **뒤**의 포탈 시각 03:00 으로 고정한다 — 일 세대(실제 시각) < 최근본 · 급변 직전 · 장애 직전(t0 뒤)이 늘 성립하고,
  //   03:00 ~ 08:11 은 일 세대 시각(00:10)을 넘지 않아 두 번째 일 세대가 생기지 않는다. 일 세대는 첫 틱이 띄운 실행기 하나만 기다린다(겹쳐 부르지 않는다).
  const t0 = R.dailySlotOf(Date.now() + H, '03:00') + 86_400_000;
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => ({ enriched: true, details: new Map(a.vms.map((v) => [v.id.slice(4), { props: { 'config.uuid': `u-${v.id}` }, nics: [{ mac: `mac-${v.id}` }], disks: [], guest: [] }])) }));
  await S.archiveTick(t0, { snap: store.snapshot });
  await S._awaitDailyForTest();
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'daily').length, 1, '전제: 첫 틱이 띄운 일 세대 한 벌');
  const daily = gensOf('vcA').find((g) => g.kind === 'daily');
  assert.ok(daily.live && daily.savedAt < t0, '전제: 일 세대는 실시간 칸을 지니고, 보관 시각(실제 시각)이 뒤 세대들보다 앞선다');
  // 급감(40 → 10) — 급변 직전은 급감 앞 최근본 + 그 데이터 시각 이전 일 세대(40대분)
  const cut = { ...a, vms: a.vms.slice(0, 10) };
  await S.archiveTick(t0 + 2 * H, { snap: snapOf([cut]) });
  const drop = gensOf('vcA').find((g) => g.kind === 'drop');
  assert.ok(drop?.live, '급변 직전이 실시간 칸을 함께 갖는다(자체 완결)');
  const dg = await ST.loadSlice('vcA', drop.id);
  assert.equal(dg.live.details.size, 40, '급감 앞 조회분(지워진 VM 의 MAC · UUID 포함 — 반증 M3)');
  assert.equal(dg.slice.meta.kind, 'drop', '반증 M4 — 파일 머리도 자기 종류를 말한다');
  // 끊김 → 장애 직전도 조회분을 함께(끊김이 확정 시간을 넘긴 뒤)
  const downSnap = snapOf([{ ...cut, vc: { ...cut.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }]);
  await S.archiveTick(t0 + 5 * H, { snap: downSnap });
  await S.archiveTick(t0 + 5 * H + CONFIRM, { snap: downSnap });
  const fail = gensOf('vcA').find((g) => g.kind === 'fail');
  assert.ok(fail?.live, '장애 직전이 실시간 칸을 함께 갖는다');
  // 15일 뒤 보존 — 일 세대가 지워져도 장애 직전 · 급변 직전의 칸은 남는다
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'daily').length, 1, '전제: 뒤 틱들이 두 번째 일 세대를 띄우지 않았다(03:00 ~ 08:11 — 일 세대 시각을 넘지 않는다)');
  await S.pruneNow(t0 + 16 * 86_400_000, { ...R.DEFAULTS });   // 일 세대(보관 시각 < t0)는 보존(14일)을 넘고, 급변 직전 · 장애 직전(t0 뒤 · 90일)은 안 넘는다
  const X = await import('../src/invarchive/export.js');
  const z = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: `gen:${fail.id}` }], files: ['vm'], edition: 'admin' });
  assert.match(z.rows[0].live, /조회분/, `보존 뒤에도 칸이 있다: ${z.rows[0].live}`);
  // 반증 2회차 2-2: 최근본도 쓸 때 스스로 완결 — 일 세대가 보존으로 지워져도 최근본 내보내기에 칸이 남는다(빌려 쓰던 일 세대 '보호' 가 작동하지 않았다)
  const lt = gensOf('vcA').find((g) => g.kind === 'latest');
  assert.equal(lt.live?.copied, true, '최근본이 앞선 일 세대 칸을 지닌다');
  assert.ok(!gensOf('vcA').some((g) => g.id === daily.id), '전제: 일 세대는 보존으로 지워졌다');
  const zl = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: `gen:${lt.id}` }], files: ['vm'], edition: 'admin' });
  assert.match(zl.rows[0].live, /조회분/, `일 세대가 지워진 뒤에도 최근본의 칸: ${zl.rows[0].live}`);
  // 하드 링크 — 일 세대를 지워도 붙인 파일은 남는다(같은 inode · 디스크 한 벌)
  assert.ok(fs.existsSync(path.join(TMP, 'inv-archive', ST.dirOf('vcA'), `${lt.id}.live.jsonl.gz`)));
});

test('⑨ H2 · M4 — 다시 세우기 전 수신 · 삭제가 반쪽 색인을 저장하지 않는다 · 색인에 없는 파일은 지우지 않고 편입(종류는 id 접두)', async () => {
  await fresh();
  const a = vcSlice('vcA', 5, 1); const site = vcSlice('vcS', 3, 1, { vc: { collectSource: 'site' } });
  store.snapshot = snapOf([a, site]);
  await S.archiveTick(Date.now() - 3 * H, { snap: store.snapshot });
  a.vc.status = 'unreachable';
  await S.archiveTick(Date.now() - 2 * H, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, site]) });
  await S.archiveTick(Date.now() - 2 * H + CONFIRM, { snap: snapOf([{ ...a, vms: [], hosts: [], datastores: [], networks: [] }, site]) });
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
  ST.index().vcs.vcA.gens = ST.index().vcs.vcA.gens.filter((x) => x.id !== g.id); await ST.saveIndex();
  ST._resetStoreForTest();
  await ST.ensureIndex();
  assert.ok(gensOf('vcA').some((x) => x.id === g.id), '고아는 편입');
});

test('⑨ M1 · 2-1 · 2-4 · L2 — 깜빡임은 장애 직전을 만들지 않고 · 깜빡임 뒤 진짜 장애는 그 직전 값으로 굳힌다 · 상한은 사고마다 첫 세대를 지킨다 · 최근본 파일이 없어도 급변에 최근본은 쓴다', async () => {
  await fresh();
  const a = vcSlice('vcA', 20, 2);
  // 운영처럼 틱 · 일 세대 실행기가 같은 스냅샷(store.get())을 본다 — 일 세대는 틱마다 끝까지 기다린다
  const tick = async (tt, sn) => { store.snapshot = sn; const r = await S.archiveTick(tt, { snap: sn }); await S._awaitDailyForTest(); return r; };
  let t = Date.now() - 10 * H;
  for (let i = 0; i < 12; i++) {
    a.vms[0].name = `n-${i}`;   // 정상 사이마다 값이 조금씩 바뀐다(새 lastGood)
    await tick(t, snapOf([a], { generatedAt: new Date(t).toISOString() })); t += 3 * 60_000;
    await tick(t, snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable', stale: true, staleSince: t - 60_000 } }], { generatedAt: new Date(t).toISOString() })); t += 3 * 60_000;
  }
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'fail').length, 0, '확정 시간보다 짧은 끊김(깜빡임)은 장애 직전을 만들지 않는다(반증 M1)');
  // 반증 2회차 2-1: 깜빡임 바로 뒤의 진짜 장애 — 예전 '6시간 억제' 가 막았다. 끊기기 직전 값(n-final)으로 굳힌다
  a.vms[0].name = 'n-final';
  await tick(t, snapOf([a], { generatedAt: new Date(t).toISOString() })); t += 60_000;
  const down = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable', stale: true, staleSince: t - 30_000 } }], { generatedAt: new Date(t).toISOString() });
  await tick(t, down);
  await tick(t + CONFIRM, down);
  const fails = gensOf('vcA').filter((g) => g.kind === 'fail');
  assert.equal(fails.length, 1, '진짜 장애는 굳힌다');
  assert.equal((await ST.loadSlice('vcA', fails[0].id)).slice.vms[0].name, 'n-final', '끊기기 직전 값');
  await tick(t + 3 * CONFIRM, down);
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'fail').length, 1, '한 끊김에 한 번(같은 데이터 시각은 다시 굳히지 않는다)');
  // 상한 — 한 사고(촘촘한 40개): 첫 세대는 지키고 가운데부터(오래된 것부터) 지운다
  const many = Array.from({ length: 40 }, (_, i) => ({ vcId: 'v', id: `f${i}`, kind: 'fail', savedAt: 1000 + i, bytes: 1 }));
  const plan = R.prunePlan([...many, { vcId: 'v', id: 'l', kind: 'latest', savedAt: 2000, bytes: 1 }], 3000, { ...R.DEFAULTS });
  const cnt = plan.remove.filter((x) => x.why === 'count').map((x) => x.id);
  assert.equal(cnt.length, 40 - R.EVENT_MAX_PER_VC, 'vCenter 마다 장애 직전 · 급변 직전 상한');
  assert.ok(!cnt.includes('f0'), '반증 2회차 2-4 — 사고의 첫 세대(사고 직전 값)는 지킨다');
  assert.ok(cnt.includes('f1') && !cnt.includes('f39'), '그 밖은 오래된 것부터');
  // 사고가 여럿(하루 넘게 떨어짐) — 사고마다 첫 세대를 지킨다
  const D = 86_400_000;
  const eps = [];
  for (let e = 0; e < 3; e++) for (let i = 0; i < 15; i++) eps.push({ vcId: 'v', id: `e${e}-${i}`, kind: 'drop', savedAt: e * 2 * D + i * 60_000, bytes: 1 });
  const p2 = R.prunePlan([...eps, { vcId: 'v', id: 'l', kind: 'latest', savedAt: 7 * D, bytes: 1 }], 7 * D, { ...R.DEFAULTS });
  const c2 = p2.remove.filter((x) => x.why === 'count').map((x) => x.id);
  assert.equal(c2.length, 45 - R.EVENT_MAX_PER_VC);
  for (const k of ['e0-0', 'e1-0', 'e2-0']) assert.ok(!c2.includes(k), `사고 첫 세대 ${k} 를 지킨다`);
  // L2: 최근본 파일이 사라졌는데 급감 — 급변 직전은 굳히지 못해도 최근본은 쓴다
  await fresh();
  const b = vcSlice('vcB', 30, 3);
  await S.archiveTick(Date.now() - 3 * H, { snap: snapOf([b]) });
  const lt = gensOf('vcB')[0];
  fs.rmSync(path.join(TMP, 'inv-archive', ST.dirOf('vcB'), `${lt.id}.jsonl.gz`));
  await S.archiveTick(Date.now() - H, { snap: snapOf([{ ...b, vms: b.vms.slice(0, 3) }]) });
  const l2 = gensOf('vcB').find((g) => g.kind === 'latest');
  assert.equal(l2.vms, 3, '최근본은 지금 값으로');
});

test('⑨ M2 · M9 · L1 — 조회 중 끊기면 일 세대를 쓰지 않음 · 쓰기 실패는 물러남(틱마다 로그인하지 않음) · 시계가 튀어도 보관이 멈추지 않음', async () => {
  await fresh();
  const a = vcSlice('vcA', 6, 1);
  store.snapshot = snapOf([a]);
  S._setLiveForTest(async () => { store.snapshot = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }]); return { enriched: true, details: new Map() }; });
  await S.runDaily(Date.now() - H, ['vcA']);
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'daily').length, 0, '반증 M2 — 0 대 일 세대를 지금 값으로 쓰지 않는다');
  // M9: 쓰기가 실패하면 그 vCenter 는 물러남 동안 다시 띄우지 않는다
  await fresh();
  store.snapshot = snapOf([a]);
  let calls = 0;
  S._setLiveForTest(async () => { calls += 1; throw new Error('boom /tmp/secret/path'); });
  for (let i = 0; i < 5; i++) {
    await S.archiveTick(Date.now() + i * 60_000, { snap: store.snapshot });
    for (let k = 0; k < 50 && S._dailyState(); k++) await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(calls, 1, `반증 M9 — 틱 5번에 실시간 조회 ${calls}번`);
  const hr = pollerCheck(S.invArchiveStatus(), { uptimeMs: 48 * H });
  assert.equal(hr.status, 'warn', '일 세대 실패는 서비스 점검에 주의로 남는다(다음 틱이 지우지 않는다)'); assert.match(hr.detail, /일 세대 — 1곳 실패/);
  assert.ok(!hr.detail.includes('/tmp/secret'), '경로 없음');
  assert.ok(!S.archiveStatus().lastError.message.includes('/tmp/secret'), '반증 M7 · L6 — 오류 문구에 경로가 없다');
  // L1: 1년 앞 틱 뒤 바로잡힌 시계 — 최근본 · 일 세대가 다시 돈다
  await fresh();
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
  await fresh();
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
  await fresh();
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
  const vm2 = JSON.stringify(await sheetText(f2.get([...f2.keys()].find((n) => n.startsWith('01_VM_')))));
  assert.match(vm2, /끔 — 캐시 값만/, '반증 M8 — VM 파일의 실시간 보강은 꺼진 채(로그인 시도 없음 · 변이 N18)');
  const ds = JSON.stringify(await sheetText(f2.get([...f2.keys()].find((n) => n.startsWith('03_')))));
  assert.match(ds, /마지막 값 .* · 지금 값 아님/, '반증 L4 — 자료 시점이 지금 값이 아님을 말한다');
  // L3: 값 없는 vCenter 의 지금 값 → 00 에 0 이 아니라 —
  store.snapshot = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }]);
  const z3 = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: 'current' }], files: ['ds'], edition: 'admin' });
  assert.equal(z3.rows[0].vms, null, '반증 L3 — 모르는 수는 0 이 아니다');
});

/* ── ⑩ 엣지 push 진입 함수 → 실제 중앙 라우터(같은 프로세스 · 가짜 중앙 주소) ─────────────────── */
test('⑩ pushInvLiveNow — 엣지가 자기 vCenter 실시간 칸을 실제 centralRouter 로 올리고 중앙 수신함에 들어간다 · 위임받은 · 목 · 비활성은 보내지 않는다', async () => {
  await fresh();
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

/* ── ⑪ 반증 2회차(2-1~2-9) · 5축 점검 남은 항목 · 살아남은 변이(N1 · N4 · N9 · N18) — 세대 수명 재설계 뒤 ─────────────────── */
const stopOn = () => ES.setEmergencyStop(true, ['a', 'b']);
const stopOff = () => { ES.setEmergencyStop(false, ['a', 'b']); };
/** 긴급중단 흔적을 지운다 — 해제 시각(상태 파일 at) 이전에 만든 스냅샷은 '얼어 있음' 으로 보므로(운영 판정) 뒤 시험의 과거 시각 스냅샷이 막히지 않게. */
const stopReset = () => { try { fs.rmSync(path.join(TMP, 'emergency-stop.json'), { force: true }); } catch { /* */ } ES._resetEmergencyStopForTest(); SAMP._resetStoppedSeenForTest(); };

test('⑪ S1 긴급중단 — 틱은 보관 · 장애 직전 · 일 세대를 멈춘다(의도한 정지) · 일 세대는 로그인하지 않는다 · 지금 값 내보내기는 로그인하지 않는다 · 푼 뒤 다음 병합에 다시', async () => {
  await fresh();
  const a = vcSlice('vcA', 6, 1, { name: 'vc-seoul' });
  store.snapshot = snapOf([a], { generatedAt: new Date(Date.now() - 60_000).toISOString() });
  let logins = 0;
  S._setLiveForTest(async () => { logins += 1; return { enriched: false }; });
  try {
    stopOn();
    const r = await S.archiveTick(Date.now(), { snap: store.snapshot });
    assert.equal(r.action, 'emergency-stop');
    assert.equal(gensOf('vcA').length, 0, '얼어 있는 값을 보관하지 않는다');
    assert.equal(ST.index().vcs.vcA, undefined, '상태도 바꾸지 않는다(끊김으로 보고 장애 직전을 굳히지 않는다)');
    const row = pollerCheck(S.invArchiveStatus(), { uptimeMs: 48 * H });
    assert.equal(row.status, 'off'); assert.match(row.detail, /긴급중단으로 멈춤/);
    assert.equal(S.archiveStatus().emergencyStop, true);
    const d = await S.runDaily(Date.now() - H, ['vcA']);
    assert.equal(logins, 0, '긴급중단 중 일 세대는 로그인하지 않는다');
    assert.equal(d.emergencyStop, true); assert.equal(d.wrote, 0);
    // 지금 값 내보내기 — 상태는 '지금 값 아님(긴급중단)' · 로그인 없음
    const X = await import('../src/invarchive/export.js');
    const z = await X.buildOfflineZip({ items: [{ vcenterId: 'vcA', source: 'current' }], files: ['vm'], edition: 'admin' });
    assert.match(z.rows[0].live, /조회하지 않음/); assert.match(z.rows[0].note.join(' '), /긴급중단/);
    const g = await call('GET', '/tools/offline-export');
    const ra = g.body.vcenters.find((v) => v.id === 'vcA');
    assert.equal(ra.now.state, 'old'); assert.equal(ra.now.why, 'stopped'); assert.equal(ra.now.live.mode, 'none');
    // 푼 직후 — 다음 병합 전 스냅샷은 여전히 얼어 있다(같은 판정 samplingUnreadReasons)
    stopOff();
    assert.equal((await S.archiveTick(Date.now(), { snap: store.snapshot })).action, 'emergency-stop', '푼 뒤 다음 병합 전');
    store.snapshot = snapOf([a], { generatedAt: new Date(Date.now() + 1000).toISOString() });
    assert.equal((await S.archiveTick(Date.now() + 2000, { snap: store.snapshot })).action, 'ok', '병합 뒤 다시 돈다');
    await S._awaitDailyForTest();
  } finally { try { stopOff(); } catch { /* */ } stopReset(); }
});

test('⑪ 2-3 지우기는 휴지통 표지를 거친다 — 파일 삭제가 실패해도 · 그 사이 꺼져도 재시작 뒤 되살아나지 않는다 · 최근본이 둘 편입되면 가장 새 것만', async () => {
  await fresh();
  const a = vcSlice('vcA', 4, 1);
  await S.archiveTick(Date.now() - 3 * H, { snap: snapOf([a]) });
  await S.runDaily(Date.now() - 2 * H, ['vcA']);
  store.snapshot = snapOf([a]);
  const d = gensOf('vcA').find((g) => g.kind === 'daily');
  const dfile = path.join(TMP, 'inv-archive', ST.dirOf('vcA'), `${d.id}.jsonl.gz`);
  const orig = fs.promises.unlink;
  fs.promises.unlink = async () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }); };
  try { assert.equal(await ST.removeSlice('vcA', d.id), true); } finally { fs.promises.unlink = orig; }
  assert.ok(fs.existsSync(dfile), '전제: 파일 삭제가 실패했다');
  assert.deepEqual(ST.index().vcs.vcA.trash, [d.id], '휴지통 표지가 색인에 남았다');
  ST._resetStoreForTest(); S._resetForTest();   // 재시작
  await ST.ensureIndex();
  assert.ok(!gensOf('vcA').some((g) => g.id === d.id), '지운 세대를 편입하지 않는다(되살리지 않는다)');
  assert.ok(!fs.existsSync(dfile), '기동 정리가 마저 지운다');
  assert.deepEqual(ST.index().vcs.vcA.trash, []);
  // 최근본 교체 도중 꺼짐 흉내 — 옛 최근본 파일이 색인 밖에 남았다(복사로 만든 둘째 최근본)
  const lt = gensOf('vcA').find((g) => g.kind === 'latest');
  const dir = path.join(TMP, 'inv-archive', ST.dirOf('vcA'));
  fs.copyFileSync(path.join(dir, `${lt.id}.jsonl.gz`), path.join(dir, 'latest-20000101-000000-old1.jsonl.gz'));
  fs.rmSync(path.join(dir, '..', 'index.json'));
  ST._resetStoreForTest(); S._resetForTest();
  await ST.ensureIndex();
  assert.equal(gensOf('vcA').filter((g) => g.kind === 'latest').length, 1, '최근본은 하나');
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('latest-') && !f.includes('.live.')).length, 1, '남는 최근본 파일도 하나');
});

test('⑪ 2-5 쓰다 실패하면 이번 파일을 치운다 · 붙일 칸 파일이 없으면 칸 없이 쓴다(고아 · 매 틱 실패 없음)', async () => {
  await fresh();
  const a = vcSlice('vcA', 4, 1);
  const dir = () => path.join(TMP, 'inv-archive', ST.dirOf('vcA'));
  await ST.ensureIndex();
  // 실시간 칸 인코딩이 던짐(BigInt) → 이미 쓴 조각 파일을 지우고 던진다
  await assert.rejects(ST.storeSlice({ vcId: 'vcA', name: 'vc', kind: 'daily', at: Date.now(), src: 'direct', slice: { vcenter: a.vc, ...a }, live: { at: Date.now(), details: new Map([['vm-0', { props: { x: 10n } }]]), src: 'direct' } }));
  assert.equal(fs.existsSync(dir()) ? fs.readdirSync(dir()).filter((f) => f.endsWith('.gz')).length : 0, 0, '고아 파일을 남기지 않는다');
  // 일 세대의 칸 파일이 사라짐 → 최근본은 칸 없이 쓴다(던지지 않는다)
  S._setLiveForTest(async () => ({ enriched: true, details: new Map([['vm-0', { props: { 'config.uuid': 'u' }, nics: [], disks: [], guest: [] }]]) }));
  store.snapshot = snapOf([a]);
  await S.runDaily(Date.now() - H, ['vcA']);
  const d = gensOf('vcA').find((g) => g.kind === 'daily');
  fs.rmSync(path.join(dir(), `${d.id}.live.jsonl.gz`));
  const r = await S.archiveTick(Date.now(), { snap: store.snapshot });
  await S._awaitDailyForTest();
  assert.equal(r.wrote, 1, '최근본은 쓴다');
  assert.equal(gensOf('vcA').find((g) => g.kind === 'latest').live, null, '칸 없이');
  const onDisk = fs.readdirSync(dir()).filter((f) => f.endsWith('.jsonl.gz') && !f.includes('.live.')).map((f) => f.replace('.jsonl.gz', '')).sort();
  assert.deepEqual(onDisk, gensOf('vcA').map((g) => g.id).sort(), '디스크 조각 = 색인 세대(고아 없음)');
});

test('⑪ F5 · 2-1 끊기기 직전 급감(최근본 간격 안) — 줄기 전 값을 급변 직전으로 · 장애 직전은 서빙 중인 줄어든 값 · 화면 기본은 급변 직전', async () => {
  await fresh();
  const a = vcSlice('vcA', 200, 4);
  let t = Date.now() - 5 * H;
  const at = (x) => ({ generatedAt: new Date(x).toISOString() });
  store.snapshot = snapOf([a], at(t));
  await S.archiveTick(t, { snap: store.snapshot });
  await S._awaitDailyForTest();
  t += 10 * MIN;
  const small = { ...a, vms: a.vms.slice(0, 20) };
  store.snapshot = snapOf([small], at(t));
  await S.archiveTick(t, { snap: store.snapshot });   // 간격 안 — 최근본은 그대로 200
  t += 5 * MIN;
  const down = snapOf([{ ...small, vc: { ...small.vc, status: 'unreachable', stale: true, staleSince: t - MIN } }], at(t));
  store.snapshot = down;
  const r0 = await S.archiveTick(t, { snap: down });
  // 반증 3회차 N1: 끊김 첫 틱에 서빙 중인 마지막 정상 값(20)을 최근본으로 곧바로 굳힌다 — 덮기 전 급감이라 급변 직전(200)부터
  assert.equal(r0.drop, 1, '끊기기 직전 급감 — 급변 직전을 먼저 굳힌다'); assert.equal(r0.wrote, 1, '마지막 정상 값을 최근본으로');
  assert.equal(gensOf('vcA').find((g) => g.kind === 'latest').vms, 20);
  const r = await S.archiveTick(t + CONFIRM, { snap: down });
  assert.equal(r.fail, 1, JSON.stringify({ r, gens: gensOf('vcA').map((g) => [g.kind, g.vms, g.at]) }));
  const dg = gensOf('vcA').find((g) => g.kind === 'drop'); const fg = gensOf('vcA').find((g) => g.kind === 'fail');
  assert.equal(dg.vms, 200); assert.equal(fg.vms, 20);
  const T = await import('../../web/src/views/tools/offlineExportText.js');
  const g = await call('GET', '/tools/offline-export');
  const row = g.body.vcenters.find((v) => v.id === 'vcA');
  assert.equal(T.defaultSource(row, t + CONFIRM), `gen:${dg.id}`, '화면 기본 — 급변 직전(가장 새 보관본도 줄어든 채)');
});

test('⑪ 2-7 · 2-8 · 2-9 · N4 · N9 — 조회 뒤 끊김도 물러남 · 기동 직후(첫 틱 전) 조회도 보관본을 본다 · 비활성 재등록은 등록 해제 표지를 거둔다 · 다시 세우기 전 저장 거절 · 꺼진 동안에도 색인을 세운다', async () => {
  await fresh();
  const a = vcSlice('vcA', 5, 1);
  store.snapshot = snapOf([a]);
  // 2-7: 조회 뒤 끊김 → 쓰지 않음 + 물러남(다음 틱이 다시 로그인하지 않는다) + 센다
  let calls = 0;
  S._setLiveForTest(async () => { calls += 1; store.snapshot = snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }]); return { enriched: true, details: new Map() }; });
  const t1 = await S.archiveTick(Date.now(), { snap: store.snapshot });
  assert.equal(t1.queuedDaily, 1);
  await S._awaitDailyForTest();
  assert.equal(S.archiveStatus().lastDaily.lost, 1, '조회 뒤 끊김을 센다');
  store.snapshot = snapOf([a]);
  const t2 = await S.archiveTick(Date.now() + MIN, { snap: store.snapshot });
  assert.equal(t2.queuedDaily, 0, '물러남 동안 다시 띄우지 않는다'); assert.equal(calls, 1);
  // 2-8: 색인이 사라진 채 기동 — 첫 틱 전 조회 · 내려받기도 다시 세운 색인을 본다
  const lt = gensOf('vcA').find((g) => g.kind === 'latest');
  fs.rmSync(path.join(TMP, 'inv-archive', 'index.json'));
  ST._resetStoreForTest(); S._resetForTest();
  const g = await call('GET', '/tools/offline-export');
  assert.equal(g.status, 200);
  assert.ok(g.body.vcenters.find((v) => v.id === 'vcA').archive?.gens?.some((x) => x.id === lt.id), '첫 틱 전에도 보관본이 보인다');
  // N4: 다시 세우기 전(편입 전) 색인은 저장하지 않는다
  fs.rmSync(path.join(TMP, 'inv-archive', 'index.json'));
  ST._resetStoreForTest(); S._resetForTest();
  assert.equal(ST.index().rebuild, true);
  ST.vcEntry('vcX', 'x');
  assert.equal(await ST.saveIndex(), false, '다시 세우기 전 저장 거절');
  assert.ok(!fs.existsSync(path.join(TMP, 'inv-archive', 'index.json')), '반쪽 색인이 디스크에 없다');
  // N9: 보관이 꺼진 동안의 틱도 색인을 다시 세운다
  ST._resetStoreForTest(); S._resetForTest();
  writeJson('inv-archive.json', { ...R.DEFAULTS, enabled: false });
  assert.equal((await S.archiveTick(Date.now(), { snap: store.snapshot })).action, 'off');
  const saved = JSON.parse(fs.readFileSync(path.join(TMP, 'inv-archive', 'index.json'), 'utf8'));
  assert.ok(saved.vcs.vcA.gens.some((x) => x.id === lt.id), '꺼진 동안에도 다시 세워 저장(그동안 수신 · 삭제가 반쪽 색인을 쓰지 않게)');
  writeJson('inv-archive.json', { ...R.DEFAULTS }); S._resetForTest();   // 설정 캐시를 버린다(켜짐으로)
  // 2-9: 등록 해제 → '비활성' 으로 다시 등록
  await S.archiveTick(Date.now() + 2 * MIN, { snap: snapOf([vcSlice('vcB', 2, 1)]) });
  assert.equal(ST.index().vcs.vcA.state, 'removed');
  await S.archiveTick(Date.now() + 3 * MIN, { snap: snapOf([{ ...a, vc: { ...a.vc, status: 'disabled' } }]) });
  assert.equal(ST.index().vcs.vcA.state, 'down', '비활성으로 다시 등록 — 등록 해제 표지를 거둔다');
  const sc = await call('GET', '/tools/offline-export', null, { username: 'sc', role: 'admin', scope: { vcenters: ['vcA'] } });
  assert.ok(sc.body.vcenters.find((v) => v.id === 'vcA').archive?.gens?.length, '범위 계정에도 보관본이 보인다');
  await S._awaitDailyForTest();
});

test('⑪ P1 색인은 바뀔 때만 저장 · 2-2 최근본은 쓸 때 칸을 붙인다(N1 — 데이터 시각 이후 일 세대는 붙이지 않는다) · 관리 가능 판정 · 서비스 점검 행', async () => {
  await fresh();
  const a = vcSlice('vcA', 5, 1);
  const t = Date.now();
  store.snapshot = snapOf([a], { generatedAt: new Date(t - 10 * MIN).toISOString() });
  await S.archiveTick(t - 10 * MIN, { snap: store.snapshot });
  await S._awaitDailyForTest();
  const idxFile = path.join(TMP, 'inv-archive', 'index.json');
  const ino = fs.statSync(idxFile).ino;
  await S.archiveTick(t - 9 * MIN, { snap: store.snapshot });   // 간격 안 · 바뀐 것 없음
  assert.equal(fs.statSync(idxFile).ino, ino, '바뀐 것이 없으면 색인을 다시 쓰지 않는다(틱마다 fsync 없음)');
  // N1: 최근본 데이터 시각(T-5분) 이전 일 세대(T-2시간)와 이후 일 세대(T-1분) — 이전 것을 붙인다
  await ST.storeSlice({ vcId: 'vcA', name: 'vc', kind: 'daily', at: t - 2 * H, src: 'direct', slice: { vcenter: a.vc, ...a }, live: { at: t - 2 * H, details: new Map([['vm-0', { props: { 'config.uuid': 'old' }, nics: [], disks: [], guest: [] }]]), src: 'direct' }, now: t - 2 * H });
  await ST.storeSlice({ vcId: 'vcA', name: 'vc', kind: 'daily', at: t - MIN, src: 'direct', slice: { vcenter: a.vc, ...a }, live: { at: t - MIN, details: new Map([['vm-0', { props: { 'config.uuid': 'after' }, nics: [], disks: [], guest: [] }]]), src: 'direct' }, now: t - MIN });
  const lt = await ST.storeSlice({ vcId: 'vcA', name: 'vc', kind: 'latest', at: t - 5 * MIN, src: 'direct', slice: { vcenter: a.vc, ...a }, liveFrom: ST.nearestDailyWithLive('vcA', t - 5 * MIN), now: t });
  assert.equal(lt.live.at, t - 2 * H, '데이터 시각 이전의 가장 새 일 세대');
  assert.equal((await ST.loadSlice('vcA', lt.id)).live.details.get('vm-0').props['config.uuid'], 'old');
  // 관리 가능 — 전체 범위 소유자(인증 꺼짐)는 true · 범위 계정은 false(게이트와 같은 판정)
  assert.equal((await call('GET', '/tools/offline-export')).body.canManage, true);
  const sc = await call('GET', '/tools/offline-export', null, { username: 'sc', role: 'admin', scope: { vcenters: ['vcA'] } });
  assert.equal(sc.body.canManage, false);
  assert.equal((await call('PUT', '/tools/offline-export/settings', { settings: {}, rev: sc.body.status.rev }, { username: 'sc', role: 'admin', scope: { vcenters: ['vcA'] } })).status, 403, '같은 판정');
  // 서비스 점검 행 — 평소 활성 · 상한 넘음은 주의
  assert.equal(pollerCheck(S.invArchiveStatus(), { uptimeMs: 48 * H }).status, 'ok');
  const svc = await import('../src/health/services.js');
  assert.ok(svc.CENTRAL_ONLY_SPEC.some((x) => x.key === 'collect.invArchive' && x.fn === 'invArchiveStatus'), '서비스 점검(중앙 전용)에 등재');
});

test('⑪ P2 · 2-6 · S5 · F7 엣지 — 조각으로 올리고 중앙이 다 모이면 받는다(덜 오면 쓰지 않음) · 실패한 vCenter 만 한 번 다시 · 이름은 중앙 것 · 지금 값 내보내기는 엣지 조회분', async () => {
  await fresh();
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
    const N = 3200;
    const s = vcSlice('vcS', N, 2, { name: 'vc-site-central' });
    store.snapshot = snapOf([s, vcSlice('vcF', 2, 1)]);
    (await import('../src/central/inventory.js')).setInventory('vcS', { vcenter: { id: 'vcS' }, hosts: [], vms: [], datastores: [], networks: [] }, 'edgeS', Date.now());
    const tok = issueAgentToken('edgeS').token;
    Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${port}`, centralToken: tok, name: 'edgeS' });
    // 조각 하나만(덜 옴) — 받지 않는다
    const entry = { props: { 'config.uuid': 'u' }, nics: [{ mac: '00:50:56:00:00:09' }], disks: [], guest: [] };
    const part = await fetch(`http://127.0.0.1:${port}/api/central/inv-live`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tok },
      body: JSON.stringify({ vcenterId: 'vcS', vcenterName: 'evil', batch: 'b1b1b1b1b1', chunk: 0, chunks: 2, items: [['vm-0', entry]] }) });
    const pj = await part.json();
    assert.equal(pj.partial, true, JSON.stringify(pj));
    assert.equal(ST.index()?.vcs?.vcS?.inbox ?? null, null, '덜 온 묶음은 쓰지 않는다');
    const bad = await fetch(`http://127.0.0.1:${port}/api/central/inv-live`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tok },
      body: JSON.stringify({ vcenterId: 'vcS', batch: 'x', chunk: 0, chunks: 2, items: [] }) });
    assert.equal(bad.status, 400, '조각 표지가 틀리면 400');
    // 처음 받는 vCenter(색인 항목 없음)에 엣지가 다른 이름을 보내도(조각 없는 옛 본문) 색인 이름은 중앙 스냅샷 것 — 변이 R16
    const ev = await fetch(`http://127.0.0.1:${port}/api/central/inv-live`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tok },
      body: JSON.stringify({ vcenterId: 'vcS', vcenterName: 'evil-name', items: [['vm-0', { ...entry, props: { 'config.uuid': 'u-vcS:vm-0' } }]] }) });
    assert.equal(ev.status, 200);
    assert.equal(ST.index().vcs.vcS.name, 'vc-site-central', '엣지 이름이 색인 이름을 정하지 않는다');
    // 엣지 진입 함수 — vcS 는 3200대(조각 3개) · vcF 는 실패
    const seen = [];
    P._setInvLiveForTest(async (id) => {
      seen.push(id);
      if (id === 'vcF') throw new Error('조회 실패');
      return { enriched: true, total: N, details: new Map(s.vms.map((v) => [v.id.slice(4), { ...entry, props: { 'config.uuid': `u-${v.id}` } }])) };
    });
    P._invLiveTimerForTest(true);
    const r = await P.pushInvLiveNow();
    assert.equal(r.sent, 1); assert.equal(r.errors.length, 1);
    assert.equal(ST.index().vcs.vcS.inbox.vms, N, '조각 셋이 다 모여 한 번에 받았다');
    assert.equal(ST.index().vcs.vcS.name, 'vc-site-central', '반증 S5 — 이름은 중앙 스냅샷의 것(엣지가 보낸 이름 아님)');
    // 이미 이름이 있는 색인 항목은 수신함이 이름을 바꾸지 않는다 — 변이 R16b
    await S.acceptEdgeLive('vcS', 'other-name', new Map([['vm-0', { ...entry, props: { 'config.uuid': 'u-vcS:vm-0' } }]]), { agent: 'edgeS' });
    assert.equal(ST.index().vcs.vcS.name, 'vc-site-central');
    assert.equal(P.invLivePushStatus().retryPending, true, '실패한 vCenter 재시도 예약');
    // 재시도 회차 — 실패한 vCenter 만 · 또 실패해도 다시 걸지 않는다
    P._invLiveTimerForTest(false); P._invLiveTimerForTest(true);
    seen.length = 0;
    const r2 = await P.retryInvLiveFailed(['vcF']);
    assert.deepEqual(seen, ['vcF'], '재시도는 실패한 vCenter 만');
    assert.equal(r2.errors.length, 1);
    assert.equal(P.invLivePushStatus().retryPending, false, '반증 2회차 2-6 — 재시도가 또 실패해도 다시 걸지 않는다');
    // 긴급중단 — 엣지도 로그인하지 않는다
    stopOn();
    seen.length = 0;
    const r3 = await P.pushInvLiveNow();
    assert.equal(r3.emergencyStop, true); assert.deepEqual(seen, []);
    assert.match(r3.reason || '', /긴급중단/, '진입에서 멈춘다(스냅샷 · 등록부를 보기 전에 — 변이 R13)');
    assert.equal(P.invLivePushStatus().last.emergencyStop, true); assert.equal(P.invLivePushStatus().last.sent, 0);
    stopOff(); stopReset();
    // F7: 엣지 위임 vCenter 의 '지금 값' — 중앙은 로그인하지 않고 엣지가 올린 조회분을 쓴다
    store.snapshot = snapOf([{ ...s, vc: { ...s.vc, collectSource: 'site', receivedAt: Date.now() } }]);
    const g = await call('GET', '/tools/offline-export');
    assert.equal(g.body.vcenters.find((v) => v.id === 'vcS').now.live.mode, 'edge');
    const X = await import('../src/invarchive/export.js');
    const z = await X.buildOfflineZip({ items: [{ vcenterId: 'vcS', source: 'current' }], files: ['vm'], edition: 'admin' });
    assert.match(z.rows[0].live, /엣지가 올린 조회분/);
    const vm = JSON.stringify(await sheetText((await unzip(z.buffer)).get('01_VM_vc-site-central.xlsx')));
    assert.ok(vm.includes('u-vcS:vm-0'), '엣지 조회분의 UUID'); assert.match(vm, /엣지가 올린 조회분/);
    assert.match(vm, /지금 값 .* · 실시간 칸은 .* 엣지 조회분/, '자료 시점 · 기준 줄이 실시간 칸의 시각을 따로 말한다(반증 3회차)');
  } finally {
    try { stopOff(); } catch { /* */ } stopReset();
    P._setInvLiveForTest(null); P._invLiveTimerForTest(false);
    Object.assign(config.agent, { centralUrl: keep.url, centralToken: keep.tok, name: keep.name });
    srv.closeAllConnections?.(); srv.close();
  }
});

/* ── ⑫ 반증 3회차(N1~N8) — 끊김 첫 틱에 마지막 정상 값을 최근본으로 · 시각 바로잡기 · 색인 저장 순서 · 붙인 칸 표지 · 엣지 조각 ─────────────────── */
test('⑫ N1 · N2 — 확정 대기 중 재시작 · 비활성 · 긴급중단이 끼어도 끊기기 직전 값으로 굳는다 · 미래 끊김 시각은 바로잡는다', async () => {
  const at = (x) => ({ generatedAt: new Date(x).toISOString() });
  const setup = async () => {
    await fresh();
    const a = vcSlice('vcA', 40, 4);
    let t = Date.now() - 5 * H;
    store.snapshot = snapOf([a], at(t));
    await S.archiveTick(t, { snap: store.snapshot }); await S._awaitDailyForTest();
    // 최근본 간격(60분) 안에 VM 이 늘었다 — 최근본은 40, 서빙 중인 마지막 정상 값은 45
    t += 30 * MIN;
    const grown = { ...a, vms: [...a.vms, ...vcSlice('vcA', 45, 4).vms.slice(40)] };
    store.snapshot = snapOf([grown], at(t));
    await S.archiveTick(t, { snap: store.snapshot });
    t += 2 * MIN;
    const down = snapOf([{ ...grown, vc: { ...grown.vc, status: 'unreachable', stale: true, staleSince: t - MIN } }], at(t));
    store.snapshot = down;
    const r = await S.archiveTick(t, { snap: down });
    assert.equal(r.wrote, 1, '끊김 첫 틱 — 서빙 중인 마지막 정상 값을 최근본으로 곧바로 디스크에');
    assert.equal(gensOf('vcA').find((g) => g.kind === 'latest').vms, 45);
    return { grown, t };
  };
  const empty = (x) => ({ ...x, vms: [], hosts: [], datastores: [], networks: [] });
  // ① 5분 뒤 재시작(lastGood 은 메모리라 사라짐) → 확정
  {
    const { grown, t } = await setup();
    ST._resetStoreForTest(); S._resetForTest();
    const gone = snapOf([empty({ ...grown, vc: { ...grown.vc, status: 'unreachable' } })], at(t + 5 * MIN));
    store.snapshot = gone;
    await S.archiveTick(t + CONFIRM, { snap: gone });
    assert.equal(gensOf('vcA').find((g) => g.kind === 'fail')?.vms, 45, '재시작이 끼어도 끊기기 직전 값(45)');
  }
  // ② 3분 뒤 비활성 → 2시간 뒤 다시 켰는데 여전히 끊김 → 확정
  {
    const { grown, t } = await setup();
    const off = snapOf([{ ...grown, vc: { ...grown.vc, status: 'disabled' } }], at(t + 3 * MIN));
    await S.archiveTick(t + 3 * MIN, { snap: off });
    const back = snapOf([empty({ ...grown, vc: { ...grown.vc, status: 'unreachable' } })], at(t + 2 * H));
    await S.archiveTick(t + 2 * H, { snap: back });
    assert.equal(gensOf('vcA').find((g) => g.kind === 'fail')?.vms, 45, '비활성이 끼어도 끊기기 직전 값');
  }
  // ③ 끊김 첫 틱의 시계가 1년 앞 → 바로잡힌 뒤 확정된다
  {
    await fresh();
    const a = vcSlice('vcA', 10, 2);
    const t = Date.now() - 3 * H;
    await S.archiveTick(t, { snap: snapOf([a], at(t)) }); await S._awaitDailyForTest();
    const down = snapOf([empty({ ...a, vc: { ...a.vc, status: 'unreachable' } })], at(t));
    await S.archiveTick(t + 365 * 86_400_000, { snap: down });
    await S.archiveTick(t + H, { snap: down });
    assert.ok(ST.index().vcs.vcA.downAt <= t + H, '미래 끊김 시각을 지금으로 바로잡아 저장');
    await S.archiveTick(t + H + CONFIRM, { snap: down });
    assert.equal(gensOf('vcA').filter((g) => g.kind === 'fail').length, 1, '확정이 무기한 미뤄지지 않는다');
  }
});

test('⑫ N6 · N7 — 겹친 색인 저장은 새 본문이 이긴다(첫 폴더 만들기가 늦어도) · 붙인 칸 표지는 색인을 다시 세워도 남는다', async () => {
  await fresh();
  const a = vcSlice('vcA', 5, 1);
  await ST.ensureIndex();
  ST.vcEntry('vcA', 'v1');
  // 첫 mkdir 을 늦춘다 — 옛 판은 본문을 만든 뒤 mkdir 을 기다려, 늦게 깬 옛 본문이 대기열 뒤에 들어갔다
  const orig = fs.promises.mkdir; let first = true;
  fs.promises.mkdir = async (...args) => { if (first) { first = false; await new Promise((r) => setTimeout(r, 50)); } return orig.apply(fs.promises, args); };
  try {
    const p1 = ST.saveIndex();
    ST.index().vcs.vcA.name = 'v2';
    const p2 = ST.saveIndex();
    await Promise.all([p1, p2]);
  } finally { fs.promises.mkdir = orig; }
  const disk = JSON.parse(fs.readFileSync(path.join(TMP, 'inv-archive', 'index.json'), 'utf8'));
  assert.equal(disk.vcs.vcA.name, 'v2', '디스크 색인은 새 본문(반증 3회차 N6)');
  // N7: 붙인 칸(copied) — 색인을 다시 세워도 남는다
  await fresh();
  S._setLiveForTest(async () => ({ enriched: true, details: new Map([['vm-0', { props: { 'config.uuid': 'u' }, nics: [], disks: [], guest: [] }]]) }));
  store.snapshot = snapOf([a]);
  await S.runDaily(Date.now() - 2 * H, ['vcA']);
  await S.archiveTick(Date.now(), { snap: store.snapshot }); await S._awaitDailyForTest();
  const lt = gensOf('vcA').find((g) => g.kind === 'latest');
  assert.equal(lt.live?.copied, true);
  fs.rmSync(path.join(TMP, 'inv-archive', 'index.json'));
  ST._resetStoreForTest(); S._resetForTest();
  await ST.ensureIndex();
  assert.equal(gensOf('vcA').find((g) => g.id === lt.id)?.live?.copied, true, '다시 세운 뒤에도 앞선 일 세대 칸 표지(반증 3회차 N7)');
});

test('⑫ N3 · N4 · N5 — 엣지 조각: 중앙이 묶음을 완성하지 못하면 엣지가 실패로 센다 · 묶음은 batch 로 따로 · 대기 묶음 바이트 상한 · 크기 기준 조각', async () => {
  await fresh();
  const { centralRouter, _invLivePendingForTest } = await import('../src/routes/central.js');
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  const { config } = await import('../src/config.js');
  const P = await import('../src/agent/invLivePush.js');
  let dropPendingAt = -1;   // 이 조각 번호가 오기 전에 중앙 대기 묶음을 비운다(중앙 재시작 흉내)
  let fakePartialAt = -1;   // 이 조각에 옛 중앙처럼 200 partial 로 답한다(409 를 모르는 중앙)
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/central/inv-live', (req, res, next) => {
    if (req.body?.chunk === fakePartialAt) return res.json({ ok: true, partial: true, received: 1, chunks: req.body.chunks });
    if (req.body?.chunk === dropPendingAt) _invLivePendingForTest(undefined, { clear: true });
    next();
  });
  app.use('/api/central', centralRouter);
  const srv = http.createServer(app);
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  const keep = { url: config.agent.centralUrl, tok: config.agent.centralToken, name: config.agent.name };
  try {
    const N = 1700;
    const s = vcSlice('vcS', N, 2, { name: 'vc-site-central' });
    store.snapshot = snapOf([s]);
    (await import('../src/central/inventory.js')).setInventory('vcS', { vcenter: { id: 'vcS' }, hosts: [], vms: [], datastores: [], networks: [] }, 'edgeS', Date.now());
    const tok = issueAgentToken('edgeS').token;
    Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${port}`, centralToken: tok, name: 'edgeS' });
    const entry = (id) => ({ props: { 'config.uuid': `u-${id}` }, nics: [{ mac: '00:50:56:00:00:01' }], disks: [], guest: [] });
    P._setInvLiveForTest(async () => ({ enriched: true, total: N, details: new Map(s.vms.map((v) => [v.id.slice(4), entry(v.id)])) }));
    // N3: 둘째(마지막) 조각 앞에서 중앙이 앞 조각을 잃음 → 409 → 엣지는 실패로 센다(보냄 아님)
    dropPendingAt = 1;
    const r = await P.pushInvLiveNow();
    assert.equal(r.sent, 0); assert.equal(r.errors.length, 1, JSON.stringify(r)); assert.match(r.errors[0], /409|완성/);
    assert.equal(ST.index()?.vcs?.vcS?.inbox ?? null, null, '덜 모인 묶음은 쓰지 않는다');
    dropPendingAt = -1;
    // 옛 중앙(409 를 모름)이 마지막 조각에 200 partial 로 답해도 엣지는 실패로 센다
    fakePartialAt = 1;
    const rp = await P.pushInvLiveNow();
    assert.equal(rp.sent, 0); assert.match(rp.errors[0] || '', /조각 1\/2 만/);
    fakePartialAt = -1;
    assert.equal((await P.pushInvLiveNow()).sent, 1, '다음 시도는 처음부터 — 받는다');
    assert.equal(ST.index().vcs.vcS.inbox.vms, N);
    // N4: 같은 엣지 · vCenter 의 두 묶음이 섞여도 서로 버리지 않는다(열쇠에 batch)
    const post = (body) => fetch(`http://127.0.0.1:${port}/api/central/inv-live`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tok }, body: JSON.stringify({ vcenterId: 'vcS', ...body }) });
    await post({ batch: 'aaaaaaaaaa', chunk: 0, chunks: 2, items: [['vm-0', entry('A0')]] });
    await post({ batch: 'bbbbbbbbbb', chunk: 0, chunks: 2, items: [['vm-1', entry('B0')]] });
    const fin = await post({ batch: 'aaaaaaaaaa', chunk: 1, chunks: 2, items: [['vm-2', entry('A1')]] });
    assert.equal(fin.status, 200, '다른 묶음이 끼어도 이 묶음은 완성된다');
    const inbA = await ST.readInbox('vcS');
    assert.deepEqual([...inbA.details.keys()].sort(), ['vm-0', 'vm-2'], '그 묶음의 조각만(다른 묶음이 섞이지 않는다)');
    const finB = await post({ batch: 'bbbbbbbbbb', chunk: 1, chunks: 2, items: [['vm-4', entry('B1')]] });
    assert.equal(finB.status, 200, '먼저 온 다른 묶음도 버려지지 않고 완성된다(열쇠에 batch — 변이 X5)');
    assert.deepEqual([...(await ST.readInbox('vcS')).details.keys()].sort(), ['vm-1', 'vm-4']);
    // 중간 조각이 사라진 묶음 — 마지막 조각에서 409(변이 X7b)
    await post({ batch: 'eeeeeeeeee', chunk: 0, chunks: 3, items: [['vm-5', entry('E0')]] });
    const gap = await post({ batch: 'eeeeeeeeee', chunk: 2, chunks: 3, items: [['vm-6', entry('E2')]] });
    assert.equal(gap.status, 409, '덜 모인 마지막 조각');
    const orphan = await post({ batch: 'dddddddddd', chunk: 1, chunks: 2, items: [['vm-3', entry('D1')]] });
    assert.equal(orphan.status, 409, '앞 조각 없는 마지막 조각 — 완성할 수 없다고 답한다(중앙)');
    assert.equal(ST.index().vcs.vcS.inbox.vms, 2);
    // N5: 대기 묶음 바이트 상한 — 넘으면 413(이 묶음 하나로도 넘을 때) · 다른 묶음은 오래된 것부터 버린다
    _invLivePendingForTest(4000);
    const big = Array.from({ length: 40 }, (_, i) => [`vm-${i}`, { ...entry(`x${i}`), disks: Array.from({ length: 5 }, (_, k) => ({ label: `d${k}`, fileName: 'f'.repeat(400) })) }]);
    const tooBig = await post({ batch: 'cccccccccc', chunk: 0, chunks: 2, items: big });
    assert.equal(tooBig.status, 413);
    assert.ok(_invLivePendingForTest().bytes <= 4000, `대기 바이트 ${_invLivePendingForTest().bytes} ≤ 상한`);
    _invLivePendingForTest(null);
    // 크기 기준 조각 — 수 상한 안이라도 본문이 크면 나눈다
    const parts = P.chunkLiveItems(Array.from({ length: 10 }, (_, i) => [`vm-${i}`, { s: 'x'.repeat(1000) }]), 1500, 3000);
    assert.ok(parts.length >= 4 && parts.every((c) => c.length >= 1), `조각 ${parts.map((c) => c.length).join(',')}`);
    assert.equal(parts.flat().length, 10);
  } finally {
    P._setInvLiveForTest(null); P._invLiveTimerForTest(false); _invLivePendingForTest(null);
    Object.assign(config.agent, { centralUrl: keep.url, centralToken: keep.tok, name: keep.name });
    srv.closeAllConnections?.(); srv.close();
  }
});

/* ── ⑬ 반증 4회차(4-1~4-4) ─────────────────── */
test('⑬ 4-1 끊김 갈래의 최근본 쓰기 하한 — 깜빡일 때마다 다시 쓰지 않는다', async () => {
  await fresh();
  const a = vcSlice('vcA', 30, 3);
  const at = (x) => ({ generatedAt: new Date(x).toISOString() });
  let t = Date.now() - 5 * H;
  const flapDown = (x) => snapOf([{ ...a, vc: { ...a.vc, status: 'unreachable', stale: true, staleSince: x - 30_000 } }], at(x));
  await S.archiveTick(t, { snap: snapOf([a], at(t)) }); await S._awaitDailyForTest();
  let writes = 0;
  for (let i = 0; i < 10; i++) {   // 2분마다 깜빡임 — 20분
    t += MIN; await S.archiveTick(t, { snap: snapOf([a], at(t)) });
    t += MIN; writes += (await S.archiveTick(t, { snap: flapDown(t) })).wrote;
  }
  assert.ok(writes <= 2, `20분 깜빡임에 끊김 갈래 최근본 쓰기 ${writes}번(하한 ${R.FAIL_CONFIRM_MS / MIN}분 — 예전에는 10번)`);
  assert.ok(writes >= 1, '하한이 지나면 마지막 정상 값을 다시 굳힌다');
});

test('⑬ 4-2 · 4-3 · 4-4 중앙 조각 — 앞 조각 없는 마지막 조각은 묶음을 만들지 않는다 · 완성한 묶음의 재전송은 같은 결과 · 수신 실패면 묶음을 남긴다 · 크기 추정', async () => {
  await fresh();
  const { centralRouter, _invLivePendingForTest } = await import('../src/routes/central.js');
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  const L = await import('../src/invarchive/liveSanitize.js');
  _invLivePendingForTest(undefined, { clear: true });
  const app = express();
  app.use(express.json({ limit: '16mb' }));
  app.use('/api/central', centralRouter);
  const srv = http.createServer(app);
  const port = await new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));
  try {
    store.snapshot = snapOf([vcSlice('vcS', 10, 1, { vc: { collectSource: 'site' } })]);
    (await import('../src/central/inventory.js')).setInventory('vcS', { vcenter: { id: 'vcS' }, hosts: [], vms: [], datastores: [], networks: [] }, 'edgeS', Date.now());
    const tok = issueAgentToken('edgeS').token;
    const post = (body) => fetch(`http://127.0.0.1:${port}/api/central/inv-live`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': tok }, body: JSON.stringify({ vcenterId: 'vcS', ...body }) });
    const entry = (u) => ({ props: { 'config.uuid': u }, nics: [], disks: [], guest: [] });
    // 4-2: 진행 중 묶음이 있을 때 앞 조각 없는 마지막 조각 — 묶음을 만들지 않고 409(다른 묶음을 밀어내지 않는다)
    await post({ batch: 'keepkeep01', chunk: 0, chunks: 2, items: [['vm-0', entry('k0')]] });
    // 대기 묶음을 개수 상한(64)까지 채운다 — 고아 조각이 묶음을 만들면 상한 밀어내기로 가장 오래된 묶음(keepkeep01)이 사라진다(변이 Y2)
    for (let i = 1; i < 64; i++) await post({ batch: `fill${String(i).padStart(6, '0')}`, chunk: 0, chunks: 2, items: [['vm-5', entry(`f${i}`)]] });
    assert.equal(_invLivePendingForTest().map.size, 64);
    const orphan = await post({ batch: 'orphan0001', chunk: 1, chunks: 2, items: [['vm-1', entry('o1')]] });
    assert.equal(orphan.status, 409);
    assert.equal(_invLivePendingForTest().map.size, 64, '고아 마지막 조각은 대기 묶음을 만들지 않는다(다른 묶음을 밀어내지 않는다)');
    // 4-3 ①: 완성 → 같은 마지막 조각을 다시 보내면(응답 유실) 같은 결과
    const ok1 = await post({ batch: 'keepkeep01', chunk: 1, chunks: 2, items: [['vm-2', entry('k1')]] });
    assert.equal(ok1.status, 200);
    const dup = await post({ batch: 'keepkeep01', chunk: 1, chunks: 2, items: [['vm-2', entry('k1')]] });
    assert.equal(dup.status, 200, '완성한 묶음의 재전송은 409 가 아니다'); assert.equal((await dup.json()).duplicate, true);
    // 4-3 ②: 보관 수신이 503(색인 못 읽음)이면 묶음을 남긴다 — 색인이 돌아온 뒤 같은 마지막 조각으로 완성
    await post({ batch: 'retry00001', chunk: 0, chunks: 2, items: [['vm-3', entry('r0')]] });
    const idx = path.join(TMP, 'inv-archive', 'index.json');
    fs.rmSync(idx, { force: true }); fs.mkdirSync(idx); ST._resetStoreForTest();
    const fail503 = await post({ batch: 'retry00001', chunk: 1, chunks: 2, items: [['vm-4', entry('r1')]] });
    assert.equal(fail503.status, 503);
    fs.rmdirSync(idx); ST._resetStoreForTest();
    const again = await post({ batch: 'retry00001', chunk: 1, chunks: 2, items: [['vm-4', entry('r1')]] });
    assert.equal(again.status, 200, '남긴 묶음으로 완성');
    assert.deepEqual([...(await ST.readInbox('vcS')).details.keys()].sort(), ['vm-3', 'vm-4']);
    const pend = _invLivePendingForTest();
    assert.ok(![...pend.map.keys()].some((k) => /keepkeep01|retry00001|orphan0001/.test(k)), '완성 · 고아 묶음은 대기에 없다');
    assert.equal(pend.bytes, [...pend.map.values()].reduce((n, v) => n + v.bytes, 0), '회계 = 남은 묶음 크기의 합');
    // 4-4: 크기 추정은 직렬화 글자 수보다 크게(실제 힙에 가깝게 — 과대 쪽)
    const big = { props: { 'config.uuid': 'u'.repeat(36), 'config.name': 'n'.repeat(200) }, nics: Array.from({ length: 4 }, () => ({ label: 'Network adapter 1', type: 'Vmxnet3', mac: '00:50:56:00:00:01', network: 'pg-app', connected: true })),
      disks: Array.from({ length: 4 }, () => ({ label: 'Hard disk 1', capacityGB: 40, thin: true, rdm: false, mode: 'persistent', datastore: 'ds-1', fileName: '[ds-1] a/a.vmdk' })), guest: [] };
    assert.ok(L.liveEntryBytes(big) >= 2 * JSON.stringify(big).length, `추정 ${L.liveEntryBytes(big)} ≥ 2 × ${JSON.stringify(big).length}`);
  } finally { _invLivePendingForTest(undefined, { clear: true }); srv.closeAllConnections?.(); srv.close(); }
});

test('⑬ 5-1 정상 틱에 최근본을 막 쓴 직후(10분 안) 끊기고 재시작이 끼어도 끊기기 직전 값으로 굳는다(쓰기 하한은 끊김 갈래 기준)', async () => {
  await fresh();
  const at = (x) => ({ generatedAt: new Date(x).toISOString() });
  const a = vcSlice('vcA', 40, 4);
  const T = Date.now() - 3 * H;
  store.snapshot = snapOf([a], at(T));
  await S.archiveTick(T, { snap: store.snapshot }); await S._awaitDailyForTest();   // 최근본(40) — 보관 시각 T
  const grown = { ...a, vms: [...a.vms, ...vcSlice('vcA', 45, 4).vms.slice(40)] };
  await S.archiveTick(T + 5 * MIN, { snap: snapOf([grown], at(T + 5 * MIN)) });     // 수집 성공(45) — 간격 안이라 최근본은 그대로
  const down = snapOf([{ ...grown, vc: { ...grown.vc, status: 'unreachable', stale: true, staleSince: T + 5 * MIN } }], at(T + 6 * MIN));
  const r = await S.archiveTick(T + 6 * MIN, { snap: down });
  assert.equal(r.wrote, 1, '정상 기간 뒤의 첫 끊김은 최근본을 쓴 지 10분 안이어도 마지막 정상 값을 굳힌다');
  ST._resetStoreForTest(); S._resetForTest();   // T+8 재시작(하한 안)
  const gone = snapOf([{ ...grown, vc: { ...grown.vc, status: 'unreachable' }, vms: [], hosts: [], datastores: [], networks: [] }], at(T + 8 * MIN));
  await S.archiveTick(T + 6 * MIN + CONFIRM, { snap: gone });
  assert.equal(gensOf('vcA').find((g) => g.kind === 'fail')?.vms, 45, '반증 5회차 5-1 — T~T+5 변화를 잃지 않는다');
});
