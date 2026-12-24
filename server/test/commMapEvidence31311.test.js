/**
 * 통신 지도 · 3단 지도 — push 판정은 **개별 토큰으로 확인된 근거가 있으면 그것만으로**(v3.131.1 반증 2차 E1).
 *
 * 재현한 결함(수정 전 · 실제 기록기 + buildCommMap):
 *   ① 개별 토큰으로 30초 전에 올린 건강한 엣지 — 공유 토큰이 그 이름으로 거부 한 건 → 통신 지도 · 3단 지도 '장애(거부됨)'
 *   ② 개별 토큰 push 가 2시간 전에 끊긴 엣지 — 공유 토큰이 그 이름으로 수신 한 건 → '정상'(끊긴 사실이 가려진다 · 신선 경계도 늘었다)
 *   ③ 이름이 대소문자만 다른 행(별칭으로 같은 엣지에 접힌다)의 거부 → '가장 늦은 행' 으로 뽑혀 '장애'
 * 그리고 그 규칙의 뒷면:
 *   ④ 개별 토큰을 **회수**한 뒤 공유 토큰으로 내려간 엣지 — 옛 검증 기록이 남아 있으면 1분 간격으로 통신해도 '낡음'(재현)
 *      → 회수 때 그 이름의 검증 표지를 내린다(`central/verifiedEvidence.js`)
 *
 * 입력은 손으로 만든 모양이 아니라 **실제 기록기**(recordIngest · recordReject · recordPull)가 만든다.
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const { buildCommMap, REASON_SEVERITY } = await import('../src/commmap/build.js');
const { pushEvidence, verifiedPullAgents } = await import('../src/commmap/pushEvidence.js');
const { buildDataFlow } = await import('../src/dataflow/build.js');
const { buildDeviceFlow } = await import('../src/devflow/build.js');
const { recordIngest, getIngestStats, resetIngestStats, forgetVerifiedIngest } = await import('../src/central/ingestStats.js');
const { recordReject, rejectStats, resetRejects, forgetVerifiedRejects } = await import('../src/central/ingestReject.js');
const { recordPull, pullStats, resetPullStats, forgetVerifiedPulls } = await import('../src/central/pullStats.js');
const { forgetVerifiedEvidence } = await import('../src/central/verifiedEvidence.js');

// 기준 시각 — 실제 시각에서 정시 경계로 떨어뜨려 고정(규약). 기록기에는 시험 전용 now 를 넘긴다.
const NOW = Math.floor(Date.now() / 3_600_000) * 3_600_000 - 30 * 60_000;
const M = 60_000;
const COLS = [
  { id: 'gm1', name: 'gm1', url: 'https://10.0.0.9:3000', enabled: true },
  { id: 'gm2', name: 'gm2', url: 'https://10.0.0.8:3000', enabled: true },
  { id: 'gm3', name: 'gm3', url: 'https://10.0.0.7:3000', enabled: true },
  { id: 'sh1', name: 'sh1', url: 'https://10.0.0.6:3000', enabled: true },
];
const STATUS = Object.fromEntries(COLS.map((c) => [c.id, { ok: true, at: NOW - 20_000 }]));
const reset = () => { resetIngestStats(); resetRejects(); resetPullStats(); };
const comm = (extra = {}) => buildCommMap({ now: NOW, collectors: COLS, status: STATUS, ingest: getIngestStats(), rejects: rejectStats(), pulls: pullStats(), siteStaleMs: 5 * M, ...extra });
const edgeOf = (m, id) => m.edges.find((e) => e.id === id);

test('① 건강한 개별 토큰 엣지 — 공유 토큰이 그 이름으로 낸 거부는 판정을 바꾸지 못하고, 뺀 수는 밝힌다', () => {
  reset();
  for (let t = NOW - 10 * M + 30_000; t <= NOW - 30_000; t += M) recordIngest('gm1', '/inventory', { wireBytes: 100, verified: true, now: t }); // 마지막 = 30초 전
  const before = edgeOf(comm(), 'gm1');
  assert.equal(before.state, 'ok'); assert.equal(before.push.state, 'ok'); assert.equal(before.push.verified, true); assert.equal(before.push.claimed, null);
  recordReject('gm1', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: NOW - 5_000 });
  recordReject('gm1', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: NOW - 4_000 });
  const e = edgeOf(comm(), 'gm1');
  assert.equal(e.push.state, 'ok', '미검증 거부가 검증된 엣지를 거부됨으로 만들지 않는다');
  assert.equal(e.state, 'ok'); assert.deepEqual(e.reasons, []);
  assert.equal(e.push.rejects, null, '확인된 거부가 없으면 거부 칸은 비운다(미검증 거부는 claimed 로)');
  assert.deepEqual(e.push.claimed, { rejects: 2, lastRejectAt: NOW - 4_000, lastPushAt: null });
  assert.equal(e.push.lastAt, NOW - 30_000, '마지막 수신은 확인된 수신의 시각');
});

test('② 끊긴 개별 토큰 엣지 — 공유 토큰 수신 한 건이 정상으로 되돌리지 못한다(시각 · 신선 경계 둘 다)', () => {
  reset();
  // 1분 간격으로 올리다 15분 전에 끊겼다
  for (let t = NOW - 25 * M; t <= NOW - 15 * M; t += M) recordIngest('gm2', '/inventory', { wireBytes: 100, verified: true, now: t });
  const before = edgeOf(comm(), 'gm2');
  assert.equal(before.push.state, 'stale'); assert.deepEqual(before.reasons, ['push-stale']);
  recordIngest('gm2', '/fleet', { wireBytes: 10, verified: false, now: NOW - 5_000 });
  const e = edgeOf(comm(), 'gm2');
  assert.equal(e.push.state, 'stale', '미검증 수신이 끊긴 엣지를 수신 중으로 만들지 않는다');
  assert.equal(e.state, 'warn'); assert.deepEqual(e.reasons, ['push-stale']);
  assert.equal(e.push.lastAt, NOW - 15 * M);
  assert.equal(e.push.ageMs, 15 * M);
  assert.equal(e.push.intervalSec, 60, '간격은 확인된 수신끼리의 것 — 섞인 간격이 아니다');
  assert.equal(e.push.freshMs, 5 * M, '신선 경계 = max(바닥, 확인된 간격 × 배수) — 미검증 한 건이 경계를 늘리지 못한다');
  assert.deepEqual(e.push.claimed, { rejects: 0, lastRejectAt: null, lastPushAt: NOW - 5_000 });
  // 전제: 기록기의 **섞인** 간격은 미검증 한 건(표본 895초)으로 늘어, 그 값으로 경계를 잡으면 15분 끊긴 엣지가 경계 안이다
  //   (시각만 확인된 것으로 바꾸고 간격을 섞인 값으로 두면 이 엣지는 '수신 중' 으로 남는다 — 그래서 간격도 따로 든다)
  const row = getIngestStats().rows.find((r) => r.agent === 'gm2');
  assert.ok(row.intervalSec * 3 * 1000 > 15 * M, `섞인 간격 ${row.intervalSec}s × 3 은 15분을 넘는다`);
  assert.equal(row.intervalSecVerified, 60);
});

test('③ 대소문자만 다른 이름의 행(별칭) — 미검증 행이 가장 늦어도 판정 근거가 되지 않는다', () => {
  reset();
  recordIngest('gm3', '/inventory', { wireBytes: 100, verified: true, now: NOW - 30_000 });
  // 미검증 별칭 행을 더 크게 — 수신 통계는 바이트 내림차순이라 이 행이 **먼저** 온다(행을 하나만 보면 확인된 행을 놓친다 — 변이 P13)
  recordIngest('GM3', '/inventory', { wireBytes: 5000, verified: false, now: NOW - 2 * 3600_000 });
  recordReject('GM3', '/pdu-data', { status: 403, kind: 'auth', reason: '토큰 불일치', verified: false, now: NOW - 5_000 });
  assert.equal(getIngestStats().rows[0].agent, 'GM3', '전제: 미검증 별칭 행이 첫 행이다');
  const e = edgeOf(comm(), 'gm3');
  assert.equal(e.push.state, 'ok'); assert.equal(e.state, 'ok');
  assert.equal(e.push.pushes, 1, '표시 수치는 확인된 근거가 있는 행의 것');
  assert.equal(e.push.claimed.rejects, 1);
});

test('④ 확인된 거부는 그대로 거부됨 — 이름 확인됨(unverified:false) · 종류 · 사유 · 건수는 확인된 것만', () => {
  reset();
  recordIngest('gm1', '/inventory', { wireBytes: 100, verified: true, now: NOW - 2 * M });
  recordReject('gm1', '/inventory', { status: 403, kind: 'owner', reason: '소유 엣지가 아닙니다', verified: true, now: NOW - M });
  recordReject('gm1', '/pdu-data', { status: 400, kind: 'bad-request', reason: '미검증 사유', verified: false, now: NOW - 5_000 });
  const e = edgeOf(comm(), 'gm1');
  assert.equal(e.push.state, 'rejected'); assert.equal(e.state, 'fail'); assert.ok(e.reasons.includes('push-rejected'));
  assert.deepEqual(e.push.rejects, { total: 1, lastAt: NOW - M, lastKind: 'owner', lastReason: '소유 엣지가 아닙니다', unverified: false });
  assert.equal(e.push.claimed.rejects, 1);
  // 그 뒤에 온 **미검증** 수신은 확인된 거부를 풀지 못한다(비교는 확인된 수신 시각과 — 행의 lastAt 이 아니다 · 변이 P10)
  recordIngest('gm1', '/fleet', { wireBytes: 10, verified: false, now: NOW - 3_000 });
  const e1 = edgeOf(comm(), 'gm1');
  assert.equal(e1.push.state, 'rejected', '공유 토큰 수신 한 건이 확인된 거부를 지우면 안 된다');
  assert.equal(e1.push.claimed.lastPushAt, NOW - 3_000);
  // 확인된 수신이 그 뒤에 오면 수신 중으로 돌아온다(거부 기록은 남는다)
  recordIngest('gm1', '/inventory', { wireBytes: 100, verified: true, now: NOW - 1_000 });
  const e2 = edgeOf(comm(), 'gm1');
  assert.equal(e2.push.state, 'ok'); assert.equal(e2.push.rejects.total, 1);
});

test('⑤ 확인된 근거가 없는 엣지(공유 토큰만) — 예전과 같다: 가장 늦은 행 · 거부 이름은 미검증', () => {
  reset();
  recordIngest('sh1', '/inventory', { wireBytes: 100, verified: false, now: NOW - 2 * M });
  recordReject('sh1', '/inventory', { status: 403, kind: 'auth', reason: '토큰 불일치', verified: false, now: NOW - M });
  const e = edgeOf(comm(), 'sh1');
  assert.equal(e.push.state, 'rejected'); assert.equal(e.push.verified, false); assert.equal(e.push.claimed, null);
  assert.equal(e.push.rejects.unverified, true); assert.equal(e.push.rejects.total, 1); assert.equal(e.push.rejects.lastKind, 'auth');
  // 기록이 없는 엣지는 none
  const none = edgeOf(comm(), 'gm3');
  assert.equal(none.push.state, 'none'); assert.equal(none.push.verified, false); assert.equal(none.push.rejects, null);
});

test('⑥ 확인된 거부만 있고 확인된 수신이 없는 엣지 — 거부됨(미검증 수신으로 덮이지 않는다)', () => {
  reset();
  recordReject('gm1', '/inventory', { status: 403, kind: 'owner', reason: 'x', verified: true, now: NOW - 3 * M });
  recordIngest('gm1', '/fleet', { wireBytes: 10, verified: false, now: NOW - 5_000 });
  const e = edgeOf(comm(), 'gm1');
  assert.equal(e.push.state, 'rejected'); assert.equal(e.push.lastAt, null); assert.equal(e.push.pushes, 0);
  assert.equal(e.push.claimed.lastPushAt, NOW - 5_000);
});

test('⑦ 3단 지도 — 엣지 상태가 통신 지도와 같은 근거를 쓴다(공격 뒤에도 정상 · 끊긴 엣지는 주의)', () => {
  reset();
  for (let t = NOW - 10 * M; t <= NOW - 30_000; t += M) recordIngest('gm1', '/inventory', { wireBytes: 100, verified: true, now: t });
  for (let t = NOW - 130 * M; t <= NOW - 120 * M; t += M) recordIngest('gm2', '/inventory', { wireBytes: 100, verified: true, now: t });
  recordReject('gm1', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: NOW - 5_000 });
  recordIngest('gm2', '/fleet', { wireBytes: 10, verified: false, now: NOW - 5_000 });
  const c = comm({ resMax: Infinity, directMax: Infinity });
  const routes = [{ side: 'central', method: 'POST', path: '/inventory' }, { side: 'central', method: 'POST', path: '/fleet' }, { side: 'central', method: 'POST', path: '/pdu-data' }];
  const flow = buildDataFlow({ now: NOW, routes, collectors: COLS, ingest: getIngestStats(), pulls: pullStats(), rejects: rejectStats(), outbound: { rows: [] } });
  const d = buildDeviceFlow({ comm: c, flow, idracLocal: [], idracRemote: [] });
  const g1 = d.edges.find((e) => e.id === 'gm1'); const g2 = d.edges.find((e) => e.id === 'gm2');
  assert.equal(g1.state, 'ok'); assert.deepEqual(g1.reasons, []); assert.equal(g1.push.state, 'ok');
  assert.equal(g2.state, 'warn'); assert.deepEqual(g2.reasons, ['push-stale']); assert.equal(g2.push.state, 'stale');
});

test('⑧ 토큰 회수 — 검증 표지를 내리면 공유 토큰으로 내려간 엣지가 실제 통신으로 판정된다(세 기록기 · 두 지도)', () => {
  reset();
  // 2시간 전 ~ 30분 전: 개별 토큰(1분 간격) → 30분 전에 토큰 회수 → 그 뒤 공유 토큰(1분 간격)
  for (let t = NOW - 120 * M; t <= NOW - 30 * M; t += M) { recordIngest('gm1', '/fleet', { wireBytes: 10, verified: true, now: t }); recordPull('gm1', '/storage-config', { status: 200, bytes: 5, verified: true, now: t }); }
  recordReject('gm1', '/fleet', { status: 403, kind: 'owner', reason: 'x', verified: true, now: NOW - 40 * M });
  // 마지막 확인된 요청이 **실패**였던 pull(반증 3차 — 살아남은 변이 G23: 회수가 확인된 실패 시각을 남기면 그 연결이 회수 뒤에도 '실패' 로 굳는다)
  recordPull('gm1', '/pdu-config', { status: 200, bytes: 5, verified: true, now: NOW - 35 * M });
  recordPull('gm1', '/pdu-config', { status: 500, bytes: 0, verified: true, now: NOW - 31 * M });
  for (let t = NOW - 29 * M; t <= NOW; t += M) recordPull('gm1', '/pdu-config', { status: 200, bytes: 5, verified: false, now: t });
  for (let t = NOW - 29 * M; t <= NOW; t += M) { recordIngest('gm1', '/fleet', { wireBytes: 10, verified: false, now: t }); recordPull('gm1', '/storage-config', { status: 200, bytes: 5, verified: false, now: t }); }
  const routes = [{ side: 'central', method: 'POST', path: '/fleet' }, { side: 'central', method: 'GET', path: '/storage-config' }, { side: 'central', method: 'GET', path: '/pdu-config' }];
  const flowOf = () => buildDataFlow({ now: NOW, routes, collectors: COLS, ingest: getIngestStats(), pulls: pullStats(), rejects: rejectStats(), outbound: { rows: [] } });
  const byRoute = (f) => Object.fromEntries(f.links.filter((l) => l.edge === 'gm1').map((l) => [l.route, [l.state, !!l.unverified]]));
  // 표지를 내리기 전 — 옛 검증 기록으로 판정해 낡음 · 실패(이 시험이 고치는 결함의 전제)
  const f0 = flowOf().links.filter((l) => l.edge === 'gm1');
  assert.deepEqual(byRoute(flowOf()), { 'central:POST /fleet': ['stale', false], 'central:GET /storage-config': ['stale', false], 'central:GET /pdu-config': ['fail', false] });
  assert.equal(f0.length, 3);
  assert.equal(edgeOf(comm(), 'gm1').push.state, 'stale');
  const r = forgetVerifiedEvidence('gm1');
  assert.deepEqual(r, { ingest: true, pulls: true, rejects: true });
  assert.deepEqual(byRoute(flowOf()), { 'central:POST /fleet': ['ok', true], 'central:GET /storage-config': ['ok', true], 'central:GET /pdu-config': ['ok', true] }, '회수 뒤에는 미검증 근거로 — 실제 통신이 보인다(확인된 실패 시각도 내려간다)');
  const e = edgeOf(comm(), 'gm1');
  assert.equal(e.push.state, 'ok'); assert.equal(e.push.verified, false); assert.equal(e.push.lastAt, NOW);
  assert.equal(e.push.rejects.unverified, true, '옛 거부도 미검증 근거로 돌아간다');
  // 기록은 지우지 않는다(횟수 · 시각 그대로)
  const row = getIngestStats().rows.find((x) => x.agent === 'gm1');
  assert.equal(row.pushes, 91 + 30); assert.equal(row.verified, false); assert.equal(row.intervalSecVerified, null);
  assert.ok(row.byEndpoint.every((x) => !x.lastVerifiedAt && x.intervalMsEwmaVerified == null));
  const prow = pullStats().rows.find((x) => x.agent === 'gm1');
  assert.equal(prow.verified, false); assert.equal(prow.lastVerifiedOkAt, 0);
  assert.ok(prow.byEndpoint.every((x) => !x.lastVerifiedOkAt && !x.lastVerifiedFailAt && !x.lastVerifiedAt && x.intervalMsVerified == null));
  const rrow = rejectStats().rows.find((x) => x.agent === 'gm1');
  assert.equal(rrow.verified, false); assert.equal(rrow.verifiedTotal, 0); assert.equal(rrow.total, 1);
  assert.ok(Object.values(rrow.lastByEndpoint).every((x) => !x.verified));
  assert.ok(rejectStats().recent.filter((x) => x.agent === 'gm1').every((x) => x.verified === false));
  // 새 토큰을 받으면 다시 검증 근거가 쌓인다
  recordIngest('gm1', '/fleet', { wireBytes: 10, verified: true, now: NOW + 1_000 });
  assert.equal(getIngestStats().rows.find((x) => x.agent === 'gm1').verified, true);
  // 없는 이름 · 빈 이름 · 글자가 아닌 값은 아무것도 하지 않는다(던지지 않는다)
  assert.deepEqual(forgetVerifiedEvidence('nope'), { ingest: false, pulls: false, rejects: false });
  assert.deepEqual(forgetVerifiedEvidence(''), { ingest: false, pulls: false, rejects: false });
  assert.deepEqual(forgetVerifiedEvidence({ toString() { throw new Error('x'); } }), { ingest: false, pulls: false, rejects: false });
  // 기록기 세 곳을 직접 불러도 빈 이름은 아무 칸도 건드리지 않는다(대소문자만 다른 칸을 **전부** 훑게 된 뒤로, 빈 이름이 ‘모든 칸’ 이 되면 안 된다 — 변이 S24 가 살아남았던 자리)
  recordPull('gm1', '/storage-config', { status: 200, bytes: 10, verified: true, now: NOW + 1_000 });
  recordReject('gm1', '/fleet', { status: 400, kind: 'bad-request', reason: 'x', verified: true, now: NOW + 1_000 });
  for (const empty of ['', '   ', null, undefined]) {
    assert.equal(forgetVerifiedIngest(empty), false); assert.equal(forgetVerifiedPulls(empty), false); assert.equal(forgetVerifiedRejects(empty), false);
  }
  assert.equal(getIngestStats().rows.find((x) => x.agent === 'gm1').verified, true, '빈 이름으로는 수신 표지가 내려가지 않는다');
  assert.equal(pullStats().rows.find((x) => x.agent === 'gm1').verified, true, '빈 이름으로는 요청 표지가 내려가지 않는다');
  assert.equal(rejectStats().rows.find((x) => x.agent === 'gm1').verified, true, '빈 이름으로는 거부 표지가 내려가지 않는다');
  // 반증 6차(살아남은 변이 셋): ① 칸의 키는 이름의 **앞 64자**다 — 긴 이름으로 내려도 그 칸이 내려가야 한다(자르기를 빼면 긴 이름은 영영 못 내린다)
  const LONG = `L${'n'.repeat(69)}`;   // 70자
  recordIngest(LONG, '/fleet', { wireBytes: 10, verified: true, now: NOW + 2_000 });
  recordPull(LONG, '/storage-config', { status: 200, bytes: 10, verified: true, now: NOW + 2_000 });
  recordReject(LONG, '/fleet', { status: 400, kind: 'bad-request', reason: 'x', verified: true, now: NOW + 2_000 });
  const cell = LONG.slice(0, 64);
  const longMarks = () => [getIngestStats().rows.find((x) => x.agent === cell)?.verified, pullStats().rows.find((x) => x.agent === cell)?.verified, rejectStats().rows.find((x) => x.agent === cell)?.verified];
  assert.deepEqual(longMarks(), [true, true, true], '전제: 70자 이름의 기록은 앞 64자 칸에 선다');
  assert.equal(forgetVerifiedIngest(LONG.toUpperCase()), true); assert.equal(forgetVerifiedPulls(LONG.toUpperCase()), true); assert.equal(forgetVerifiedRejects(LONG.toUpperCase()), true);
  assert.deepEqual(longMarks(), [false, false, false], '긴 이름(대소문자도 달리)으로 내려도 앞 64자 칸의 표지가 내려간다');
  // ② 인증 실패 묶음 칸은 이름으로 내릴 수 없다(그 칸에 확인 표지가 설 일은 없지만 — 내린 척 true 를 돌려주지 않는다)
  recordPull('(인증 실패)', '/storage-config', { status: 401, bytes: 0, verified: false, now: NOW + 2_000 });
  assert.ok(pullStats().rows.some((x) => x.agent === '(인증 실패)'), '전제: 인증 실패 칸이 있다');
  assert.equal(forgetVerifiedPulls('(인증 실패)'), false);
});

test('⑨ pushEvidence — 순수 판정(행 모양만으로) · 못 읽은 값은 근거가 아니다', () => {
  assert.deepEqual(pushEvidence(undefined, null), { verified: false, ing: null, okAt: null, intervalSec: null, rej: null, claimed: null });
  // lastVerifiedAt 이 글자 · 음수 · NaN 이면 확인된 근거가 아니다
  for (const bad of ['', 'x', -1, NaN, null, undefined, 0]) {
    const ev = pushEvidence([{ agent: 'a', lastAt: 100, intervalSec: 60, byEndpoint: [{ lastVerifiedAt: bad }] }], []);
    assert.equal(ev.verified, false, `lastVerifiedAt=${String(bad)}`); assert.equal(ev.okAt, 100);
  }
  // 거부의 verified 칸이 객체가 아니거나 시각이 없으면 확인된 거부가 아니다
  const ev2 = pushEvidence([], [{ agent: 'a', total: 3, lastAt: 50, lastKind: 'auth', lastReason: 'r', lastByEndpoint: { '/x': { at: 50, verified: true }, '/y': { at: 40, verified: { at: 0 } } } }]);
  assert.equal(ev2.verified, false); assert.deepEqual(ev2.rej, { total: 3, lastAt: 50, lastKind: 'auth', lastReason: 'r' });
  // 확인된 거부가 여러 경로에 있으면 가장 늦은 것
  const ev3 = pushEvidence([], [{ agent: 'a', total: 5, verifiedTotal: 2, lastAt: 90, lastKind: 'bad-request', lastReason: '미검증',
    lastByEndpoint: { '/x': { at: 90 }, '/y': { at: 70, verified: { at: 60, kind: 'owner', reason: '옛' } }, '/z': { at: 80, verified: { at: 80, kind: 'auth', reason: '새' } } } }]);
  assert.equal(ev3.verified, true);
  assert.deepEqual(ev3.rej, { total: 2, lastAt: 80, lastKind: 'auth', lastReason: '새' });
  assert.deepEqual(ev3.claimed, { rejects: 3, lastRejectAt: 90, lastPushAt: null });
  // 반증 3차(살아남은 변이 G06): 한 엣지로 접힌 행이 둘 다 확인됐으면(이름 · id 에 각각 토큰) **확인된 수신이 가장 늦은 행**이 표시 행이다 — 첫 행이 아니다
  const rowA = { agent: 'a', lastAt: 500, pushes: 9, intervalSecVerified: 10, byEndpoint: [{ lastVerifiedAt: 100 }] };
  const rowB = { agent: 'A', lastAt: 300, pushes: 2, intervalSecVerified: 77, byEndpoint: [{ lastVerifiedAt: 50 }, { lastVerifiedAt: 300 }] };
  for (const rows of [[rowA, rowB], [rowB, rowA]]) {
    const ev = pushEvidence(rows, []);
    assert.equal(ev.ing, rowB); assert.equal(ev.okAt, 300); assert.equal(ev.intervalSec, 77);
    assert.deepEqual(ev.claimed, { rejects: 0, lastRejectAt: null, lastPushAt: 500 }, 'rowA 의 마지막 수신(500)은 확인된 것(100)보다 뒤 — 미검증 요청이다');
  }
  // 확인된 pull 만 있는 엣지(반증 3차 F1) — 순수 판정: 확인됨 · push 근거 없음 · 뺀 기록은 claimed
  const sh = [{ agent: 'a', lastAt: 100, intervalSec: 60, byEndpoint: [{ lastVerifiedAt: 0 }] }];
  const rj = [{ agent: 'a', total: 2, lastAt: 90, lastKind: 'bad-request', lastReason: 'r', lastByEndpoint: { '/x': { at: 90 } } }];
  assert.deepEqual(pushEvidence(sh, rj, { verifiedPull: true }), { verified: true, ing: null, okAt: null, intervalSec: null, rej: null, claimed: { rejects: 2, lastRejectAt: 90, lastPushAt: 100 } });
  assert.deepEqual(pushEvidence([], [], { verifiedPull: true }), { verified: true, ing: null, okAt: null, intervalSec: null, rej: null, claimed: null });
  for (const v of [false, undefined, null, 1, 'true', {}]) assert.equal(pushEvidence(sh, rj, { verifiedPull: v }).verified, false, `verifiedPull=${String(v)} — 엄격히 true 일 때만`);
  assert.equal(pushEvidence(sh, rj).verified, false); assert.equal(pushEvidence(sh, rj, undefined).verified, false);
  // verifiedPullAgents — 경로별 확인 시각이 하나라도 있는 이름만(행의 verified 표지만으로는 아니다 · 모양이 깨진 행은 버린다)
  assert.deepEqual(verifiedPullAgents([{ agent: 'a', verified: true, byEndpoint: [{ lastVerifiedAt: 0 }] }, { agent: 'b', verified: false, byEndpoint: [{ lastVerifiedAt: 0 }, { lastVerifiedAt: 5 }] },
    { agent: 'c', byEndpoint: [{ lastVerifiedAt: 'x' }, { lastVerifiedAt: -1 }, null] }, { agent: 7, byEndpoint: [{ lastVerifiedAt: 5 }] }, null, 'x', { agent: 'd' }, { agent: 'e', byEndpoint: 'zz' }]), ['b']);
  assert.deepEqual(verifiedPullAgents(undefined), []); assert.deepEqual(verifiedPullAgents({ rows: [] }), []);
});

test('⑩ 배선 — 검증 표지는 회수 함수가 내린다(회수 경로가 몇이든) · 통신 지도는 행을 하나로 고르지 않는다', async () => {
  // 반증 3차 F2: 표지를 내리는 호출은 회수 함수(`revokeAgentToken`) 안에 하나 — 라우트 · 자동 적용 작업 같은 호출부에 두지 않는다.
  const srcDir = new URL('../src/', import.meta.url);
  const callers = [];
  const walk = (dir) => { for (const d of fs.readdirSync(dir, { withFileTypes: true })) { const u = new URL(d.name + (d.isDirectory() ? '/' : ''), dir); if (d.isDirectory()) walk(u); else if (d.name.endsWith('.js') && /forgetVerifiedEvidence\(/.test(stripComments(fs.readFileSync(u, 'utf8')))) callers.push(u.pathname.split('/src/')[1]); } };
  walk(srcDir);
  assert.deepEqual(callers.sort(), ['central/agentTokens.js', 'central/verifiedEvidence.js'], '부르는 곳은 회수 함수 하나(+ 선언)');
  const tok = stripComments(fs.readFileSync(new URL('central/agentTokens.js', srcDir), 'utf8'));
  const rvk = tok.slice(tok.indexOf('export function revokeAgentToken('), tok.indexOf('export function agentTokenLive('));
  assert.match(rvk, /cache = next;\s*try \{\s*save\(\);\s*\} catch \(e\) \{\s*cache = list;\s*throw e;\s*\}[\s\S]*for \(const name of agents\) \{ if \(liveCells\.has\(recordCellOf\(name\)\)\) continue; try \{ forgetVerifiedEvidence\(name\); \}/, '저장이 끝난 뒤에 · 회수된 이름마다 · 저장이 실패하면 메모리를 되돌리고 던진다(표지는 그대로 — 반증 4차 H3)');
  assert.match(stripComments(fs.readFileSync(new URL('central/tokenApplyDeps.js', srcDir), 'utf8')), /revoke: revokeAgentToken\b/, '자동 적용 작업의 발급 취소도 같은 함수다');
  const route = stripComments(fs.readFileSync(new URL('routes/admin/centralTokens.js', srcDir), 'utf8'));
  const del = route.slice(route.indexOf("adminRouter.delete('/central/agent-tokens/:agent'"));
  assert.match(del.slice(0, 500), /const \{ agents, \.\.\.r \} = revokeAgentToken\(req\.params\.agent\);\s*if \(r\.ok\) \{\s*logAudit\(/, '감사 로그는 회수가 된 때만(살아남은 변이 G32)');
  assert.doesNotMatch(del.slice(0, 700), /json\(\{[^}]*agents/, '회수 응답에 내부 이름 목록을 싣지 않는다');
  const build = stripComments(fs.readFileSync(new URL('commmap/build.js', srcDir), 'utf8'));
  assert.doesNotMatch(build, /latestBy\(/, '엣지별 행을 하나로 고르던 함수는 없다(pushEvidence 가 전부 받는다)');
  assert.match(build, /pushEvidence\(ingestRowsById\.get\(id\), rejectRowsById\.get\(id\), \{ verifiedPull: verifiedPullIds\.has\(id\) \}\)/);
  assert.match(stripComments(fs.readFileSync(new URL('routes/api/commMap.js', srcDir), 'utf8')), /pulls: pullStats\(\),/, '통신 지도 입력에 pull 기록이 실린다(3단 지도도 이 입력을 쓴다)');

  // 실제 등록부 — 회수 함수를 **직접** 부른다(자동 적용 작업이 부르는 그대로): 세 기록기의 표지가 내려간다 · 대소문자를 달리 불러도
  reset();
  const tokens = await import('../src/central/agentTokens.js');
  const issued = tokens.issueAgentToken('Ev-Edge-1');
  assert.equal(issued.ok, true);
  recordIngest('Ev-Edge-1', '/fleet', { wireBytes: 10, verified: true, now: NOW - 5 * M });
  recordPull('Ev-Edge-1', '/storage-config', { status: 500, bytes: 0, verified: true, now: NOW - 4 * M });
  recordReject('Ev-Edge-1', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: true, now: NOW - 3 * M });
  recordIngest('other-edge', '/fleet', { wireBytes: 10, verified: true, now: NOW - 5 * M });
  const marks = (name) => ({
    i: getIngestStats().rows.find((x) => x.agent === name)?.verified, p: pullStats().rows.find((x) => x.agent === name)?.verified, r: rejectStats().rows.find((x) => x.agent === name)?.verified,
    pf: pullStats().rows.find((x) => x.agent === name)?.byEndpoint.some((e) => e.lastVerifiedFailAt > 0),
  });
  assert.deepEqual(marks('Ev-Edge-1'), { i: true, p: true, r: true, pf: true }, '전제: 회수 전에는 세 기록기 모두 확인됨');
  // 없는 이름의 회수(실패)는 아무 표지도 내리지 않는다
  assert.equal(tokens.revokeAgentToken('no-such-edge').ok, false);
  assert.deepEqual(marks('Ev-Edge-1'), { i: true, p: true, r: true, pf: true });
  // 재발급(회전)은 표지를 내리지 않는다 — 그 이름의 검증은 이어진다(내리는 곳은 회수 하나 · 반증 5차 살아남은 변이 N30).
  //   내리면 회전 직후 그 엣지가 '확인 안 된 엣지' 로 돌아가 같은 이름의 공유 토큰 요청이 다시 판정에 들어간다.
  //   ⚠ 이름의 대소문자를 달리해 재발급한다 — 저장된 글자가 바뀐다(`ev-edge-1`). 기록 칸의 키는 글자 그대로라 옛 글자 칸(`Ev-Edge-1`)이 따로 남는다.
  const rotated = tokens.issueAgentToken('ev-edge-1');
  assert.equal(rotated.ok, true); assert.equal(tokens.resolveAgentByToken(issued.token), null, '전제: 옛 토큰은 회전으로 죽었다');
  assert.equal(tokens.resolveAgentByToken(rotated.token), 'ev-edge-1', '전제: 저장된 글자가 재발급한 글자로 바뀐다');
  assert.deepEqual(marks('Ev-Edge-1'), { i: true, p: true, r: true, pf: true }, '회전 뒤에도 표지는 그대로');
  assert.doesNotMatch(tok.slice(tok.indexOf('export function issueAgentToken('), tok.indexOf('export function revokeAgentToken(')), /forgetVerified/, '발급 함수는 표지를 건드리지 않는다');
  // 반증 5차 뒤(재현): 회수는 **대소문자만 다른 칸도 함께** 내린다 — 예전에는 저장된 글자(`ev-edge-1`)의 칸만 찾아, 위처럼 글자를 달리해 재발급한 뒤 회수하면
  //   옛 글자 칸(`Ev-Edge-1`)의 표지가 남았다(그 엣지가 공유 토큰으로 내려가도 옛 확인 기록으로 판정된다 — 반증 3차 F2 와 같은 증상).
  const rv = tokens.revokeAgentToken('EV-EDGE-1');
  assert.equal(rv.ok, true); assert.deepEqual(rv.agents, ['ev-edge-1']);
  assert.deepEqual(marks('Ev-Edge-1'), { i: false, p: false, r: false, pf: false }, '회수 함수만 불러도 표지가 내려간다(라우트를 거치지 않아도 · 옛 글자 칸도)');
  assert.equal(getIngestStats().rows.find((x) => x.agent === 'other-edge').verified, true, '다른 이름은 그대로');
  assert.equal(tokens.revokeAgentToken('ev-edge-1').ok, false);
  assert.equal(tokens.resolveAgentByToken(rotated.token), null);

  // 반증 5차 R4(손으로 고친 파일에서만 — 재현): 기록 칸은 이름의 앞 64자다. 64자를 넘는 이름을 회수할 때, 앞 64자가 같은 **다른 살아 있는 토큰**의 표지가 내려갔다.
  //   그 칸에 살아 있는 토큰이 남아 있으면 내리지 않는다(발급 API 는 64자를 넘는 이름을 받지 않는다 — 파일을 직접 고쳐야 생기는 꼴).
  reset();
  const TFILE = path.join(process.env.CONFIG_DIR, 'central-agent-tokens.json');
  // 앞 64자가 **대소문자만 다르다** — 표지 내리기는 대소문자를 가리지 않으므로(위) 남길지 정하는 쪽도 같은 접기여야 한다
  const N64 = `A${'a'.repeat(63)}`; const N65 = `${'a'.repeat(64)}y`;
  assert.equal(tokens.issueAgentToken(N65).ok, false, '전제: 발급 API 는 65자 이름을 거절한다');
  const t64 = tokens.issueAgentToken(N64); const tmp = tokens.issueAgentToken('r4-tmp');
  const before65 = fs.readFileSync(TFILE, 'utf8');
  const f65 = JSON.parse(before65); f65.tokens.find((t) => t.agent === 'r4-tmp').agent = N65;
  fs.writeFileSync(TFILE, JSON.stringify(f65), { mode: 0o600 }); tokens._resetAgentTokenCache();
  try {
    assert.equal(tokens.resolveAgentByToken(tmp.token), N65, '전제: 고친 파일의 65자 이름으로 인증된다');
    recordIngest(N64, '/fleet', { wireBytes: 10, verified: true, now: NOW - 5 * M });
    recordPull(N64, '/storage-config', { status: 500, bytes: 0, verified: true, now: NOW - 4 * M });
    recordReject(N64, '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: true, now: NOW - 3 * M });
    assert.equal(tokens.revokeAgentToken(N65).ok, true);
    assert.equal(tokens.resolveAgentByToken(tmp.token), null); assert.equal(tokens.resolveAgentByToken(t64.token), N64, '64자 이름의 토큰은 살아 있다');
    assert.deepEqual(marks(N64), { i: true, p: true, r: true, pf: true }, '같은 칸에 살아 있는 토큰이 있으면 표지를 내리지 않는다');
    assert.equal(tokens.revokeAgentToken(N64).ok, true);
    assert.deepEqual(marks(N64), { i: false, p: false, r: false, pf: false }, '그 칸의 마지막 토큰을 회수하면 내려간다');
  } finally { tokens.revokeAgentToken(N64); tokens.revokeAgentToken('r4-tmp'); tokens._resetAgentTokenCache(); }

  // 반증 4차 H3 — 회수 중 저장이 실패하면(디스크 가득 · 읽기 전용): 메모리도 되돌린다. 토큰이 그대로이므로 표지도 그대로이고, 고친 뒤 다시 회수할 수 있다.
  //   예전에는 메모리에서만 회수되고(재시작 때 디스크의 토큰이 되살아난다) 표지는 남았으며, 다시 회수하려 하면 '발급된 토큰이 없습니다' 였다.
  reset();
  const FILE = path.join(process.env.CONFIG_DIR, 'central-agent-tokens.json');
  const again = tokens.issueAgentToken('Ev-Edge-1');
  recordIngest('Ev-Edge-1', '/fleet', { wireBytes: 10, verified: true, now: NOW - 5 * M });
  recordPull('Ev-Edge-1', '/storage-config', { status: 500, bytes: 0, verified: true, now: NOW - 4 * M });
  recordReject('Ev-Edge-1', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: true, now: NOW - 3 * M });
  const disk = fs.readFileSync(FILE, 'utf8');
  fs.rmSync(FILE); fs.mkdirSync(FILE); fs.writeFileSync(path.join(FILE, 'x'), '1');   // 원자적 쓰기의 rename 이 실패한다(대상이 비어 있지 않은 폴더 — root 라 권한으로는 못 막는다)
  try {
    assert.throws(() => tokens.revokeAgentToken('ev-edge-1'), '저장 실패는 던진다(성공으로 답하지 않는다)');
    assert.equal(tokens.resolveAgentByToken(again.token), 'Ev-Edge-1', '메모리도 되돌린다 — 디스크에 남은 토큰과 같은 상태');
    assert.equal(tokens.agentTokenLive(tokens.resolveAgentToken(again.token).mark, 'Ev-Edge-1'), true);
    assert.deepEqual(marks('Ev-Edge-1'), { i: true, p: true, r: true, pf: true }, '토큰이 그대로이므로 표지도 그대로');
  } finally { fs.rmSync(FILE, { recursive: true, force: true }); fs.writeFileSync(FILE, disk, { mode: 0o600 }); }
  const retry = tokens.revokeAgentToken('ev-edge-1');
  assert.equal(retry.ok, true, `고친 뒤에는 다시 회수할 수 있다(${JSON.stringify(retry)})`);
  assert.deepEqual(marks('Ev-Edge-1'), { i: false, p: false, r: false, pf: false });
  assert.equal(tokens.resolveAgentByToken(again.token), null);
  assert.equal(JSON.parse(disk).tokens.some((t) => t.agent === 'Ev-Edge-1'), true, '전제: 저장이 실패하기 전 디스크에는 그 토큰이 있었다');
  assert.equal(JSON.parse(fs.readFileSync(FILE, 'utf8')).tokens.some((t) => String(t.agent).toLowerCase() === 'ev-edge-1'), false, '디스크에도 없다');
});

test('⑪ 확인된 pull 만 있는 엣지(반증 3차 F1) — 공유 토큰 수신 · 거부가 통신 지도 · 3단 지도의 판정을 바꾸지 못한다(데이터 흐름 지도와 같은 범위)', () => {
  reset();
  // gm2: 개별 토큰으로 가져가기(GET)만 했다 — 중앙 재시작 뒤 첫 올림 전, 또는 올리지 않는 엣지
  for (let t = NOW - 10 * M; t <= NOW - 30_000; t += M) recordPull('gm2', '/storage-config', { status: 200, bytes: 5, verified: true, now: t });
  const routes = [{ side: 'central', method: 'GET', path: '/storage-config' }, { side: 'central', method: 'POST', path: '/pdu-data' }, { side: 'central', method: 'POST', path: '/fleet' }];
  const maps = () => {
    const c = comm({ resMax: Infinity, directMax: Infinity });
    const flow = buildDataFlow({ now: NOW, routes, collectors: COLS, ingest: getIngestStats(), pulls: pullStats(), rejects: rejectStats(), outbound: { rows: [] } });
    return { c: edgeOf(c, 'gm2'), d: buildDeviceFlow({ comm: c, flow, idracLocal: [], idracRemote: [] }).edges.find((e) => e.id === 'gm2'), flow };
  };
  const m0 = maps();
  assert.equal(m0.c.push.state, 'none'); assert.equal(m0.c.push.verified, true); assert.equal(m0.c.push.claimed, null);
  const state0 = [m0.c.state, m0.d.state];
  const none0 = m0.c.reasons.filter((r) => r.startsWith('push-'));
  assert.equal(none0.length, 1); assert.match(none0[0], /^push-none(-expected)?$/);
  const claimedCode = none0[0].replace('push-none', 'push-claimed-only');
  // ① 공유 토큰이 그 이름으로 깨진 본문 한 건(거부)
  recordReject('gm2', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: NOW - 20_000 });
  const m1 = maps();
  assert.equal(m1.c.push.state, 'none', '거부됨이 되면 안 된다'); assert.equal(m1.c.push.rejects, null); assert.equal(m1.c.push.verified, true);
  assert.deepEqual(m1.c.push.claimed, { rejects: 1, lastRejectAt: NOW - 20_000, lastPushAt: null }, '뺀 기록은 숨기지 않는다');
  assert.deepEqual([m1.c.state, m1.d.state], state0, '엣지 상태가 그대로다(통신 지도 · 3단 지도)');
  // 반증 4차 H1: 사유는 '수신 기록이 없습니다' 가 아니라 '확인된 push 가 없다(같은 이름의 공유 토큰 요청은 있다)' — 심각도는 대신하는 사유와 같다(상태를 바꾸지 않는다)
  assert.deepEqual(m1.c.reasons.filter((r) => r.startsWith('push-')), [claimedCode]);
  assert.deepEqual(m1.d.reasons.filter((r) => r.startsWith('push-')), [claimedCode], '3단 지도도 같은 사유를 싣는다');
  assert.equal(REASON_SEVERITY[claimedCode], REASON_SEVERITY[none0[0]]);
  assert.ok(!m1.c.reasons.includes('push-rejected') && !m1.d.reasons.includes('push-rejected'));
  // 데이터 흐름 지도는 같은 요청을 '주장만 한 연결' 로 뺀다 — 세 지도가 같은 범위다
  const l1 = m1.flow.links.find((l) => l.edge === 'gm2' && l.route === 'central:POST /pdu-data');
  assert.equal(l1.claimed, true); assert.equal(l1.unverified, true);
  // ② 공유 토큰이 그 이름으로 성공한 수신 한 건
  recordIngest('gm2', '/fleet', { wireBytes: 10, verified: false, now: NOW - 10_000 });
  const m2 = maps();
  assert.equal(m2.c.push.state, 'none', "확인된 push 가 한 번도 없는 엣지가 '정상' 이 되면 안 된다"); assert.equal(m2.c.push.lastAt, null);
  assert.deepEqual(m2.c.push.claimed, { rejects: 1, lastRejectAt: NOW - 20_000, lastPushAt: NOW - 10_000 });
  assert.deepEqual([m2.c.state, m2.d.state], state0);
  assert.deepEqual(m2.c.reasons.filter((r) => r.startsWith('push-')), [claimedCode]);
  // ③ 그 엣지가 개별 토큰으로 올리면 그때부터 그 근거로 판정한다
  recordIngest('gm2', '/fleet', { wireBytes: 10, verified: true, now: NOW - 5_000 });
  const m3 = maps();
  assert.equal(m3.c.push.state, 'ok'); assert.equal(m3.c.push.lastAt, NOW - 5_000); assert.equal(m3.c.push.verified, true);
  assert.ok(!m3.c.reasons.some((r) => r.startsWith('push-claimed-only')), '확인된 push 가 오면 그 사유는 사라진다');
  // 위임 자원이 있는 엣지 — 대신하는 사유가 warn(push-none-expected)이므로 새 사유도 warn 이다: 두 갈래 모두 상태가 그대로다
  reset();
  for (let t = NOW - 10 * M; t <= NOW - 30_000; t += M) recordPull('gm2', '/storage-config', { status: 200, bytes: 5, verified: true, now: t });
  const withRes = () => edgeOf(comm({ vcenters: [{ id: 'vc-x', name: 'vc-x', collectMode: 'site', remoteAgent: 'gm2' }] }), 'gm2');
  const w0 = withRes();
  assert.ok(w0.resourceCounts.total > 0, `전제: 위임 자원이 있다(${JSON.stringify(w0.resourceCounts)})`);
  assert.deepEqual(w0.reasons.filter((r) => r.startsWith('push-')), ['push-none-expected']);
  recordIngest('gm2', '/fleet', { wireBytes: 10, verified: false, now: NOW - 10_000 });
  const w1 = withRes();
  assert.deepEqual(w1.reasons.filter((r) => r.startsWith('push-')), ['push-claimed-only-expected']);
  assert.equal(w1.state, w0.state); assert.equal(REASON_SEVERITY['push-claimed-only-expected'], 'warn'); assert.equal(REASON_SEVERITY['push-claimed-only'], 'info');
  // 확인된 적이 없는 엣지(공유 토큰만 · 기록 없음)는 예전 사유 그대로다 — 새 사유는 '확인된 엣지 + 뺀 기록' 일 때만
  assert.deepEqual(edgeOf(comm(), 'gm3').reasons.filter((r) => r.startsWith('push-')), ['push-none']);
  // 전제(고치기 전의 모양) — pull 입력이 없으면 같은 기록이 판정을 가져간다: 이 시험이 실제로 그 입력에 걸려 있다
  reset();
  for (let t = NOW - 10 * M; t <= NOW - 30_000; t += M) recordPull('gm2', '/storage-config', { status: 200, bytes: 5, verified: true, now: t });
  recordReject('gm2', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: NOW - 20_000 });
  const old = edgeOf(comm({ pulls: undefined }), 'gm2');
  assert.equal(old.push.state, 'rejected'); assert.equal(old.push.verified, false);
  // 별칭 — pull 행의 이름이 대소문자만 달라도 같은 엣지로 접힌다
  reset();
  recordPull('GM2', '/storage-config', { status: 200, bytes: 5, verified: true, now: NOW - 60_000 });
  recordReject('gm2', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: NOW - 20_000 });
  assert.equal(edgeOf(comm(), 'gm2').push.state, 'none');
  // 확인된 pull 이 없는 엣지(공유 토큰만)는 예전과 같다 — 다른 엣지의 확인된 pull 이 번지지 않는다
  recordReject('sh1', '/pdu-data', { status: 400, kind: 'bad-request', reason: 'x', verified: false, now: NOW - 20_000 });
  recordPull('sh1', '/storage-config', { status: 200, bytes: 5, verified: false, now: NOW - 60_000 });
  const s1 = edgeOf(comm(), 'sh1');
  assert.equal(s1.push.state, 'rejected'); assert.equal(s1.push.verified, false); assert.equal(s1.push.rejects.unverified, true);
});

test('⑫ 거부와 수신이 같은 순간이면 거부됨이 아니다(반증 3차 — 살아남은 변이 G12) · 1ms 라도 뒤면 거부됨', () => {
  reset();
  recordIngest('gm1', '/fleet', { wireBytes: 10, verified: true, now: NOW - 30_000 });
  recordReject('gm1', '/fleet', { status: 400, kind: 'bad-request', reason: 'x', verified: true, now: NOW - 30_000 });
  assert.equal(edgeOf(comm(), 'gm1').push.state, 'ok', '같은 ms — 방금 들어온 정상 수신을 거부가 덮지 않는다');
  recordReject('gm1', '/fleet', { status: 400, kind: 'bad-request', reason: 'x', verified: true, now: NOW - 29_999 });
  assert.equal(edgeOf(comm(), 'gm1').push.state, 'rejected');
});
