import './_isolateConfig.js';
/**
 * test/cvpFlow362.test.js — v3.62 ⑪ 트래픽 흐름(수신 · 집계 · 저장 · 중앙 정제 · 설정) 회귀. 디코더는 cvpFlowDecode362.
 *  ① 집계 — 차원 키 · 서비스 포트 · 비율 모르는 레코드는 노드 순위 밖(unscaled) · 키 상한은 other · 두 장비가 본 대화 = dup · 합치기
 *  ② 설정 — 기본 꺼짐 · 저장은 송신원을 좁히기만 · 더하기는 형식 검사(/0 · /7 거절) · 1024 아래 포트 · 같은 포트 둘
 *  ③ 수신기 — 허용 밖은 해석하지 않고 센다 · 허용 대조가 상한보다 먼저 · 송신원 상한 · 순번 결손 · 구간 닫기(부분)
 *  ④ 저장소 — 구간 쓰기 멱등 · 범위 합치기 · 보내지 않은 구간 · 하루 묶음(근사 · 합계는 정확) · 보존(엣지는 보내지 않은 것 지킴)
 *  ⑤ 중앙 정제 — 미래 · 경계 안 맞음 · 오래됨 거절 · 키 모양 · 위임 밖 장비 잇기 지움 · 상한을 밝힘
 *  ⑥ 범위 계획 · 5분 행 줄이기 · 중앙 답 판정
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tcpDatagram } from './_flowBytes.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvpflow362-'));
process.env.CONFIG_DIR = tmp;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const A = await import('../src/cvp/flow/agg.js');
const S = await import('../src/cvp/flow/settings.js');
const ST = await import('../src/cvp/flow/store.js');
const CE = await import('../src/central/cvpFlowEdge.js');
const W = await import('../src/cvp/flow/worker.js');
const RT = await import('../src/routes/api/cvpFlow.js');
const IF = await import('../src/cvp/flow/ifname.js');

const rec = (o = {}) => ({ src: '10.1.1.1', dst: '10.2.2.2', proto: 6, sport: 51000, dport: 443, bytes: 1000, pkts: 1, input: 3, scaled: true, rate: 1024, ...o });

// ── ① 집계 ─────────────────────────────────────────────────────────────────
test('집계 — 차원 키 · 서비스 포트(작은 쪽) · 포트 없으면 빈 칸 · ifIndex 없으면 인터페이스 키 없음', () => {
  const k = A.keysOf('10.0.0.1', rec());
  assert.deepEqual(k, { conv: '10.1.1.1>10.2.2.2|6|443', src: '10.1.1.1', dst: '10.2.2.2', app: '6|443', iface: '10.0.0.1|3' });
  assert.equal(A.svcPortOf({ sport: 443, dport: 51000 }), 443, '응답 방향도 서비스 포트는 443');
  assert.equal(A.keysOf('x', rec({ sport: null, dport: null, proto: 1 })).app, '1|', 'ICMP — 포트 없음');
  assert.equal(A.keysOf('x', rec({ input: null })).iface, null);
  assert.equal(A.keysOf('x', rec({ src: null })), null, '패킷을 못 읽음');
});

test('집계 — 비율 모르는 레코드는 노드 순위 밖 · 장비 레인에는 남는다', () => {
  const g = A.createFlowAgg();
  g.add('10.0.0.1', rec({ bytes: 5000 }));
  g.add('10.0.0.1', rec({ src: '10.9.9.9', bytes: 999_999, scaled: false, rate: null }));
  const r = g.result();
  assert.equal(r.node.bytes, 5000, '노드 합계는 보정한 값만');
  assert.equal(r.node.unscaled, 999_999);
  assert.equal(r.node.tops.src.length, 1, '비율 모르는 끝점은 노드 순위에 없다');
  assert.equal(r.exporters[0].unscaledSamples, 1);
  assert.equal(r.exporters[0].tops.conv.length, 2, '장비 레인은 둘 다');
});

test('집계 — 키 상한을 넘은 몫은 other 로 · 조용히 버리지 않는다', () => {
  const g = A.createFlowAgg({ keyMax: 2 });
  for (let i = 0; i < 5; i++) g.add('10.0.0.1', rec({ src: `10.1.1.${i}`, bytes: 100 }));
  const r = g.result();
  assert.equal(r.node.bytes, 500);
  assert.equal(r.node.tops.src.length, 2);
  assert.equal(r.node.other.src, 300);
  assert.ok(r.node.overflow > 0);
});

test('집계 — 같은 대화를 두 장비가 표본하면 dup · 한 장비면 0', () => {
  const g = A.createFlowAgg();
  g.add('10.0.0.1', rec({ bytes: 700 })); g.add('10.0.0.2', rec({ bytes: 300 })); g.add('10.0.0.1', rec({ dst: '10.3.3.3', bytes: 50 }));
  const r = g.result();
  assert.equal(r.node.dup, 1000);
});

test('집계 — 상위 N 합치기는 키별 합 · 나머지 · 키 수', () => {
  const m = A.mergeTops([[['a', 10, 1], ['b', 5, 1]], [['a', 1, 1], ['c', 20, 2]]], 2);
  assert.deepEqual(m.top, [['c', 20, 2], ['a', 11, 2]]);
  assert.equal(m.rest, 5);
  assert.equal(m.keys, 3);
});

// ── ② 설정 ─────────────────────────────────────────────────────────────────
test('설정 — 기본 꺼짐 · 포트 기본값 · 1024 아래 포트는 기본값 · 같은 포트 둘이면 IPFIX 끔', () => {
  S._resetFlowSettingsForTest();
  const s = S.loadFlowSettings();
  assert.equal(s.enabled, false);
  assert.equal(s.sflowPort, 6343); assert.equal(s.ipfixPort, 4739);
  assert.equal(S.normalizeFlowSettings({ sflowPort: 514 }).sflowPort, 6343);
  assert.equal(S.normalizeFlowSettings({ sflowPort: 0 }).sflowPort, 0, '0 = 끄기');
  const same = S.normalizeFlowSettings({ sflowPort: 7000, ipfixPort: 7000 });
  assert.equal(same.ipfixPort, 0);
  assert.equal(S.normalizeFlowSettings({ ipfixDefaultRate: '' }).ipfixDefaultRate, null, '빈 값은 모름(1 을 지어내지 않는다)');
});

test('설정 — 저장은 송신원을 좁히기만 · 더하기는 형식 검사 · 항목 = (노드, 송신원)', () => {
  S._resetFlowSettingsForTest();
  const add = S.addFlowSources(['10.20.0.0/16', '0.0.0.0/0', '10.0.0.0/7', '10.30.1.5', '2001:db8::5', '010.1.1.1', 'leaf1']);
  assert.deepEqual(add.added, ['10.20.0.0/16', '10.30.1.5', '2001:db8::5']);
  assert.equal(add.rejected.length, 4);
  const srcs = (r) => r.settings.extraSources.map((e) => `${e.node}|${e.src}`);
  const r = S.saveFlowSettings({ extraSources: ['10.20.0.0/16', '172.16.0.0/12'], enabled: true });
  assert.deepEqual(srcs(r), ['*|10.20.0.0/16'], '저장은 새 송신원을 더하지 않는다');
  assert.deepEqual(r.addIgnored, ['172.16.0.0/12']);
  assert.equal(S.cleanSource('10.20.3.4/16'), '10.20.0.0/16', '대역은 정규화');
  // 노드별 항목 — 같은 송신원도 노드가 다르면 다른 항목 · 저장으로 다른 노드로 옮길 수 없다(옮기기 = 넓히기)
  S.addFlowSources(['10.99.0.0/16'], { node: 'edge-x' });
  const moved = S.saveFlowSettings({ extraSources: [{ src: '10.20.0.0/16', node: '*' }, { src: '10.99.0.0/16', node: 'edge-y' }] });
  assert.deepEqual(srcs(moved), ['*|10.20.0.0/16'], '다른 노드로 옮기는 패치는 그 항목을 남기지 않는다(좁히기만)');
  assert.equal(S.addFlowSources(['10.1.0.0/16'], { node: 'bad name!' }).badNode, true);
});

test('설정 — 엣지에는 모든 노드 + 그 엣지 몫 송신원만 · 중앙 직접 몫은 엣지로 가지 않음(점검 보안 F7)', async () => {
  const SRC = await import('../src/cvp/flow/sources.js');
  const st = S.normalizeFlowSettings({ enabled: true, centralDailyDays: 999,
    extraSources: [{ src: '10.1.0.0/16', node: '*' }, { src: '10.2.0.0/16', node: 'Edge-X' }, { src: '10.3.0.0/16', node: 'edge-y' }, { src: '10.4.0.0/16', node: '' }, '10.5.0.5'] });
  const e = S.edgeFlowSettingsOf(st, 'edge-x');
  assert.equal(e.centralDailyDays, undefined);
  assert.equal(e.enabled, true);
  assert.deepEqual(e.extraSources.map((x) => x.src).sort(), ['10.1.0.0/16', '10.2.0.0/16', '10.5.0.5'], '엣지 이름은 대소문자 무시');
  assert.deepEqual(SRC.sourcesForNode(st.extraSources, '').sort(), ['10.1.0.0/16', '10.4.0.0/16', '10.5.0.5'], '중앙은 * + 중앙 몫');
  assert.deepEqual(SRC.sourcesForNode(st.extraSources, 'edge-y').sort(), ['10.1.0.0/16', '10.3.0.0/16', '10.5.0.5']);
  assert.deepEqual(SRC.sourcesForNode(st.extraSources, 'EDGE-x').sort(), ['10.1.0.0/16', '10.2.0.0/16', '10.5.0.5'], '수신기의 자기 이름도 대소문자 무시');
  // 복원 — (노드, 송신원) 교집합: 백업에만 있는 항목 · 다른 노드로 옮긴 항목은 되살리지 않는다
  const RR = await import('../src/cvp/flow/restoreRule.js');
  const cur = JSON.stringify({ extraSources: [{ src: '10.1.0.0/16', node: '*' }, { src: '10.2.0.0/16', node: 'edge-x' }] });
  const bak = JSON.stringify({ enabled: true, extraSources: [{ src: '10.1.0.0/16', node: '*' }, { src: '10.2.0.0/16', node: '*' }, { src: '10.9.0.0/16', node: 'edge-x' }] });
  const out = RR.reconcileFlowSettingsText(bak, cur);
  assert.deepEqual(JSON.parse(out.text).extraSources, [{ src: '10.1.0.0/16', node: '*' }]);
  assert.deepEqual(out.droppedSources.sort(), ['10.2.0.0/16', '10.9.0.0/16@edge-x']);
});

test('설정 — 받을 주소는 엣지로 내려보내지 않는다(반증 W2) · 복원은 켜기 · 포트 · 받을 주소를 넓히지 않는다(반증 W1)', async () => {
  const e = S.edgeFlowSettingsOf(S.normalizeFlowSettings({ enabled: true, bind: '192.0.2.10' }), 'edge-x');
  assert.equal(Object.hasOwn(e, 'bind'), false);
  const RR = await import('../src/cvp/flow/restoreRule.js');
  const cur = JSON.stringify({ enabled: false, sflowPort: 0, ipfixPort: 0, bind: '0.0.0.0', extraSources: [] });
  const bak = JSON.stringify({ enabled: true, sflowPort: 6343, ipfixPort: 4739, bind: '10.0.0.5', fineHours: 24, extraSources: [] });
  const out = RR.reconcileFlowSettingsText(bak, cur);
  const j = JSON.parse(out.text);
  assert.deepEqual([j.enabled, j.sflowPort, j.ipfixPort, j.bind, j.fineHours], [false, 0, 0, '10.0.0.5', 24], '넓히는 칸은 지금 값 · 좁히는 받을 주소(와일드카드 → 특정) · 보관은 백업 값');
  assert.deepEqual(out.heldReceive.sort(), ['IPFIX 포트', 'sFlow 포트', '수신 켜기'].sort());
  // 좁히는 값은 백업을 따른다(반증 W1' — 포트 0 = 끔) · 넓히는 받을 주소(특정 → 와일드카드)는 지금 값
  const nar = RR.reconcileFlowSettingsText(JSON.stringify({ enabled: true, ipfixPort: 0, bind: '0.0.0.0' }), JSON.stringify({ enabled: true, ipfixPort: 4739, bind: '10.1.1.5' }));
  assert.deepEqual([JSON.parse(nar.text).ipfixPort, JSON.parse(nar.text).bind], [0, '10.1.1.5']);
  assert.deepEqual(nar.heldReceive, ['받을 주소']);
  // 지금도 켜져 있으면 켜짐 유지 · 같은 값이면 그대로
  const on = RR.reconcileFlowSettingsText(JSON.stringify({ enabled: true, sflowPort: 6343 }), JSON.stringify({ enabled: true, sflowPort: 6343 }));
  assert.deepEqual(on.heldReceive, []);
  // 지금 파일을 못 읽으면 꺼짐
  assert.equal(JSON.parse(RR.reconcileFlowSettingsText(bak, '{손상').text).enabled, false);
});

test('하루 묶음 — 날짜 오프셋을 바꿔도 하루 행을 지우지 않는다 · 겹치는 날은 묶지 않는다 · 조회는 경계를 넘는 하루 행 앞에서 시간 행으로(반증 F5\'\')', async () => {
  const D = 86_400_000;
  const base = A.localDayStart(Date.UTC(2026, 0, 20, 12));
  // 옛 오프셋 하루 행(9시간 어긋남) 3개를 직접 둔다
  for (let i = 0; i < 3; i++) await ST.writeBucket({ agent: 'tzA', res: 86_400, ts: base - (5 - i) * D + 9 * 3600_000, node: { bytes: 1000, tops: {} }, at: 1 });
  // 그 사이 시간 행이 오고 그 날이 dirty → 겹치므로 묶지 않는다 · 옛 행은 그대로
  const hourTs = base - 4 * D + 3 * 3600_000;
  await ST.writeBucket({ agent: 'tzA', res: 3600, ts: hourTs, node: { bytes: 50, tops: {} }, dirty: true, at: 2 });
  const r = await ST.rollDays({ now: base + 2 * D });
  assert.equal(r.skippedOverlap, 1);
  const days = await ST.rangeBuckets({ res: 86_400, from: base - 10 * D, to: base + D, agents: new Set(['tzA']) });
  assert.equal(days.rows.length, 3, '옛 하루 행은 지우지 않는다(연쇄 · 0 으로 바꾸기 없음)');
  assert.equal(days.rows.reduce((a, x) => a + x.bytes, 0), 3000);
  // 조회 계획: 하루 부분 끝(b)을 넘는 하루 행이 있으면 그 행부터 시간 행으로
  const plan = { parts: [{ res: 86_400, from: base - 10 * D, to: base - 3 * D }, { res: 3600, from: base - 3 * D, to: base }], approx: true };
  const cut = RT.cutAtCrossing(plan, [base - 5 * D + 9 * 3600_000, base - 4 * D + 9 * 3600_000]);
  assert.equal(cut.parts[0].to, base - 4 * D + 9 * 3600_000);
  assert.equal(cut.parts[1].from, base - 4 * D + 9 * 3600_000);
  assert.equal(RT.cutAtCrossing(plan, [base - 6 * D]).parts[0].to, base - 3 * D, '넘지 않으면 그대로');
});

test('하루 경계는 흐름 DB 에 고정 — 처음 정한 값을 계속 쓴다(환경 변수가 바뀌어도 겹치는 하루 행이 생기지 않는다 · 반증 F5\'\'\')', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  await ST.dayOffsetMin();   // 열기(처음이면 지금 값으로 고정)
  const f = ST.flowDbFile();
  const db = new DatabaseSync(f);
  assert.equal(db.prepare("SELECT v FROM flow_meta WHERE k='day_offset_min'").get().v, '540', '처음 열 때 지금 경계(기본 한국 시각)로 고정');
  db.prepare("UPDATE flow_meta SET v='0' WHERE k='day_offset_min'").run();   // 옛 DB 가 UTC 경계로 만들어졌다고 치자
  db.close();
  ST._closeFlowDbForTest();
  assert.equal(await ST.dayOffsetMin(), 0, '다시 열면 DB 에 고정된 값(환경 변수 540 이 아니라)');
  const t = Date.UTC(2026, 5, 10, 20, 0, 0);
  assert.equal(A.localDayStart(t), Date.UTC(2026, 5, 10), '하루 행 경계도 그 값(UTC 자정)');
  const db2 = new DatabaseSync(f); db2.prepare("UPDATE flow_meta SET v='540' WHERE k='day_offset_min'").run(); db2.close();
  ST._closeFlowDbForTest();
  assert.equal(await ST.dayOffsetMin(), 540);
});

test('하루 경계 — 포탈 날짜 코어(고정 오프셋)라 서버 시간대 · 서머타임과 무관(반증 F5 · F5\')', () => {
  const before = process.env.TZ;
  try {
    const days = [];
    for (const tz of ['UTC', 'Europe/Warsaw', 'Asia/Seoul']) {
      process.env.TZ = tz;
      const t = Date.UTC(2026, 2, 29, 12, 0, 0);   // 바르샤바 서머타임 시작 날
      days.push([A.localDayStart(t), ST.nextDay(A.localDayStart(t)) - A.localDayStart(t)]);
    }
    assert.ok(days.every((d) => d[0] === days[0][0]), '서버 시간대가 바뀌어도 같은 하루 시작');
    assert.ok(days.every((d) => d[1] === 86_400_000), '하루는 늘 24시간');
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});

test('설정 — 넓히는 저장 판정(켜기 · 켜진 채 포트 열기 · 받을 주소) = 소유자 등급 + OTP · 끄기 · 보관은 아님', () => {
  const off = S.normalizeFlowSettings({ enabled: false });
  const on = S.normalizeFlowSettings({ enabled: true });
  assert.equal(RT.widensFlow(off, { enabled: true }), true);
  assert.equal(RT.widensFlow(off, { sflowPort: 7000 }), false, '꺼진 채 포트를 바꾸는 것은 열지 않는다');
  assert.equal(RT.widensFlow(on, { enabled: false }), false);
  assert.equal(RT.widensFlow(on, { ipfixPort: 0 }), false, '포트 끄기는 좁히기');
  assert.equal(RT.widensFlow(on, { ipfixPort: 4800 }), true);
  assert.equal(RT.widensFlow(on, { bind: '10.0.0.5' }), true);
  assert.equal(RT.widensFlow(on, { fineHours: 24, maxPps: 100 }), false);
  assert.equal(RT.widensFlow(on, { enabled: true }), false, '이미 켜져 있으면 넓히지 않는다');
});

test('집계 · 중앙 정제 — 설정 비율(가정)로 보정한 양 · 해석기가 버린 레코드 · 못 읽은 데이터그램을 따로 센다(점검 정직 M3 · M12)', () => {
  const g = A.createFlowAgg();
  g.add('10.0.0.1', rec({ bytes: 1000 }));
  g.add('10.0.0.1', rec({ bytes: 4000, rateFromSetting: true }));
  g.addDropped(3); g.addBad(2);
  const r = g.result();
  assert.equal(r.node.bytes, 5000);
  assert.equal(r.node.assumed, 4000, '가정 비율로 보정한 양은 합계의 일부로 따로');
  assert.equal(r.node.dropped, 3);
  assert.equal(r.node.bad, 2);
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);
  const ok = CE.cleanBucket({ res: 300, ts: now - 600_000, node: { bytes: 100, assumed: 40, dropped: 2, bad: 1, tops: {} } }, { now });
  assert.equal(ok.node.assumed, 40);
  assert.equal(ok.node.dropped, 2);
  assert.equal(CE.cleanBucket({ res: 300, ts: now - 600_000, node: { bytes: 100, assumed: 400, tops: {} } }, { now }).drop, 'inconsistent', '가정 보정 양이 합계보다 크면 받지 않는다');
});

// ── ③ 수신기(작업 스레드 안 상태 기계 — receiverCore) ──────────────────────
const RC = await import('../src/cvp/flow/receiverCore.js');
test('수신기 — 허용 밖 주소는 해석하지 않고 센다 · 허용되면 집계 · 순번 결손 · 구간 닫기(덮은 시간만큼 부분)', () => {
  const closed = []; let now = Date.UTC(2026, 0, 1, 10, 1, 0);
  const c = RC.createReceiverCore({ onClose: (b) => closed.push(b), clock: () => now });
  c.configure({ maxPps: 2000 });
  c.setActive(true, now);
  const dg = tcpDatagram({ seq: 10 });
  assert.equal(c.handle('sflow', dg, '10.0.0.1', now).rejected, true);
  c.setAllow([{ mgmtIp: '10.0.0.1', cvpId: 'c1', key: 'k1', hostname: 'leaf1' }], []);
  assert.equal(c.handle('sflow', dg, '::ffff:10.0.0.1', now).ok, true, 'IPv4-mapped 주소도 같은 장비');
  c.handle('sflow', tcpDatagram({ seq: 14 }), '10.0.0.1', now + 10);
  assert.equal(c.status().rejectedSources, 1);
  const rows = c.exporterRows();
  assert.equal(rows[0].seqLost, 3, '10 → 14 = 셋 잃음');
  assert.equal(rows[0].hostname, 'leaf1');
  now += 60_000; c.closeAll(now);
  const fine = closed.find((x) => x.res === 300);
  assert.equal(fine.node.bytes, 2 * 1000 * 1024, '표본 바이트 × 비율');
  assert.equal(fine.partial, true);
  assert.equal(fine.coverMs, 60_000, '받는 중이었던 시간만');
  assert.equal(fine.node.tops.conv[0][0], '10.1.1.1>10.2.2.2|6|443');
});

test('수신기 — 받지 않은 구간(포트를 못 연 · 꺼진)은 쓰지 않는다 · 멈춘 시간은 덮은 시간에서 뺀다(점검 반증 F4 · 정확성 M2)', () => {
  const closed = []; let now = Date.UTC(2026, 0, 1, 10, 0, 0);
  const c = RC.createReceiverCore({ onClose: (b) => closed.push(b), clock: () => now });
  c.tick(now);   // 창은 열리지만 받는 중이 아니다
  now += 301_000; c.tick(now);
  assert.equal(closed.length, 0, '안 받은 구간은 0 바이트 행으로 쓰지 않는다');
  c.setActive(true, now);
  now += 100_000; c.setActive(false, now);   // 100초 받고 멈춤
  now += 100_000; c.setActive(true, now);    // 다시 50초
  now += 50_000; c.closeAll(now);
  const f = closed.find((x) => x.res === 300);
  assert.equal(f.coverMs, 150_000);
});

test('수신기 — 허용 대조가 상한보다 먼저 · 송신원 상한 · 처리 시간 예산 · 버린 데이터그램은 순번 결손으로 세지 않는다', () => {
  let now = Date.UTC(2026, 0, 1, 10, 1, 0);
  let t = 0; const perf = () => t;
  const c = RC.createReceiverCore({ clock: () => now, perf });
  c.configure({ maxPps: 400 });
  c.setAllow([{ mgmtIp: '10.0.0.1' }, { mgmtIp: '10.0.0.2' }], []);
  c.setActive(true, now);
  const dg = tcpDatagram();
  for (let i = 0; i < 5000; i++) c.handle('sflow', dg, '192.168.9.9', now);
  assert.equal(c.handle('sflow', dg, '10.0.0.1', now).ok, true, '목록 밖 5000개 뒤에도 정상 장비는 받는다');
  let thr = 0;
  for (let i = 0; i < 300; i++) if (c.handle('sflow', tcpDatagram({ seq: 8 + i }), '10.0.0.1', now).throttled) thr++;
  assert.ok(thr > 0, '한 장비는 송신원 상한(maxPps/4 · 최소 200)에 걸린다');
  assert.equal(c.handle('sflow', dg, '10.0.0.2', now).ok, true, '다른 장비 몫은 남아 있다');
  // 다음 초 — 버린 순번만큼은 잃은 것으로 세지 않는다
  now += 1000;
  c.handle('sflow', tcpDatagram({ seq: 308 }), '10.0.0.1', now);
  const e = c.exporterRows().find((x) => x.exporter === '10.0.0.1');
  assert.equal(e.seqLost, 0, `버린 ${thr}개는 순번 결손이 아니다`);
  // 처리 시간 예산 — 해석 한 번이 송신원 예산을 넘기면 그 초의 나머지는 거절
  now += 1000;
  const c2 = RC.createReceiverCore({ clock: () => now, perf: () => (t += RC.SOURCE_MS_PER_SEC + 1) });
  c2.configure({ maxPps: 2000 }); c2.setAllow([{ mgmtIp: '10.0.0.1' }], []); c2.setActive(true, now);
  assert.equal(c2.handle('sflow', dg, '10.0.0.1', now).ok, true);
  assert.equal(c2.handle('sflow', dg, '10.0.0.1', now).throttled, true);
  assert.equal(c2.status().budgetThrottled, 1);
});

test('수신기 — 순번 결손 판정(첫 판 · 되감김 · 큰 차는 0 · 버린 수를 뺀다) · 허용 판정', () => {
  assert.equal(RC.seqLost(undefined, 5), 0);
  assert.equal(RC.seqLost(5, 6), 0);
  assert.equal(RC.seqLost(5, 9), 3);
  assert.equal(RC.seqLost(5, 9, 2), 1);
  assert.equal(RC.seqLost(100, 3), 0, '재기동');
  assert.equal(RC.seqLost(1, 5_000_000), 0);
  const allow = RC.makeAllow(['10.0.0.1'], ['10.20.0.0/16', '2001:db8::5']);
  assert.equal(allow('10.0.0.1'), true);
  assert.equal(allow('10.20.9.9'), true);
  assert.equal(allow('10.21.0.1'), false);
  assert.equal(allow('2001:db8::5'), true);
  assert.equal(allow('0.0.0.0'), false);
});

test('수신기 — 실제 작업 스레드 · 실제 UDP 소켓 왕복(구간이 본체로 온다 · 끄면 스레드가 멈춘다)', async () => {
  const dgram = await import('node:dgram');
  const { Worker } = await import('node:worker_threads');
  const w = new Worker(new URL('../src/cvp/flow/receiverThread.js', import.meta.url));
  const got = []; let status = null;
  w.on('message', (m) => { if (m.type === 'bucket') got.push(m.bucket); if (m.type === 'status') status = m; });
  const port = 20000 + Math.floor(Math.random() * 20000);
  w.postMessage({ type: 'settings', s: S.normalizeFlowSettings({ enabled: true, sflowPort: port, ipfixPort: 0, bind: '127.0.0.1' }), hasCvps: true });
  w.postMessage({ type: 'allow', devices: [{ mgmtIp: '127.0.0.1', cvpId: 'c1', key: 'k1', hostname: 'leaf1' }], sources: [] });
  const until = async (f, ms = 8000) => { const t0 = Date.now(); while (!f()) { if (Date.now() - t0 > ms) throw new Error('시간 초과'); await new Promise((r) => setTimeout(r, 50)); } };
  const sock = dgram.createSocket('udp4');
  try {
    await until(() => status?.sockets?.sflow?.state === 'listening');
    await new Promise((r) => sock.send(tcpDatagram(), port, '127.0.0.1', r));
    await new Promise((r) => setTimeout(r, 200));
    w.postMessage({ type: 'stop' });
    await until(() => got.length >= 2);
    assert.equal((status?.exporters || []).length, 1, '스레드가 장비 통계를 보낸다');
  } finally { sock.close(); await w.terminate(); }
  const fine = got.find((x) => x.res === 300);
  assert.equal(fine.node.bytes, 1000 * 1024);
  assert.equal(fine.partial, true);
});

// ── ④ 저장소 ───────────────────────────────────────────────────────────────
const lane = (bytes, tops = {}) => ({ bytes, pkts: bytes / 100, samples: 1, unparsed: 0, unscaled: 0, unscaledSamples: 0, dup: 0, overflow: 0, other: {}, tops });
test('저장소 — 구간 쓰기는 멱등 · 범위 합치기 · 보내지 않은 구간 · 보냄 표시', async () => {
  const H = 3600_000;
  const t1 = Date.UTC(2026, 0, 1, 0); const t2 = t1 + H;
  await ST.writeBucket({ res: 3600, ts: t1, node: lane(100, { src: [['10.1.1.1', 60, 1], ['10.1.1.2', 40, 1]] }), exporters: [{ exporter: '10.0.0.1', ...lane(100, { conv: [['10.1.1.1>10.2.2.2|6|443', 60, 1]] }) }] });
  await ST.writeBucket({ res: 3600, ts: t1, node: lane(100, { src: [['10.1.1.1', 60, 1], ['10.1.1.2', 40, 1]] }) });   // 같은 구간 다시 — 두 배가 되지 않는다
  await ST.writeBucket({ res: 3600, ts: t2, node: lane(50, { src: [['10.1.1.2', 50, 1]] }) });
  const r = await ST.rangeTop({ res: 3600, dim: 'src', from: t1, to: t2 + H, n: 10 });
  assert.deepEqual(r.top.map((x) => [x[0], x[1]]), [['10.1.1.2', 90], ['10.1.1.1', 60]]);
  const up = await ST.unpushedBuckets({ maxBuckets: 10 });
  assert.equal(up.rows.length, 2);
  await ST.markBucketsPushed([{ res: 3600, ts: t1 }]);
  assert.equal((await ST.unpushedBuckets({ maxBuckets: 10 })).rows.length, 1);
});

test('저장소 — 하루 묶음: 합계는 시간 줄의 정확한 합 · 근사 표시 · 일부 시간만이면 부분', async () => {
  const day = A.localDayStart(Date.UTC(2026, 1, 3, 12));
  for (let h = 0; h < 3; h++) await ST.writeBucket({ agent: 'edge-a', res: 3600, ts: day + h * 3600_000, node: lane(100, { dst: [['10.5.5.5', 70, 1], [`10.5.5.${h + 10}`, 30, 1]] }), dirty: true });
  const r = await ST.rollDays({ now: ST.nextDay(day) + 3 * 3600_000 });
  assert.ok(r.made >= 1);
  const b = await ST.rangeBuckets({ res: 86_400, from: day, to: day + 1, agents: new Set(['edge-a']) });
  assert.equal(b.rows[0].bytes, 300);
  assert.equal(b.rows[0].approx, true);
  assert.equal(b.rows[0].partial, true, '24시간 중 3시간만');
  const t = await ST.rangeTop({ res: 86_400, dim: 'dst', from: day, to: day + 1, agents: new Set(['edge-a']), n: 1 });
  assert.deepEqual(t.top[0].slice(0, 2), ['10.5.5.5', 210]);
});

test('저장소 — 보존: 엣지는 보내지 않은 구간을 보존의 2배까지 지킨다', async () => {
  const now = Date.UTC(2026, 3, 1);
  const old = now - 40 * 3600_000;   // fineHours 24 보다 오래 · 48 보다 짧음
  await ST.writeBucket({ res: 300, ts: old - (old % 300_000), node: lane(10) });
  await ST.pruneFlow({ fineHours: 24, hourlyDays: 30, keepUnpushed: true, now });
  let b = await ST.rangeBuckets({ res: 300, from: old - 600_000, to: old + 600_000 });
  assert.equal(b.rows.length, 1, '보내지 않았으니 지키기');
  await ST.pruneFlow({ fineHours: 24, hourlyDays: 30, keepUnpushed: false, now });
  b = await ST.rangeBuckets({ res: 300, from: old - 600_000, to: old + 600_000 });
  assert.equal(b.rows.length, 0);
});

// ── ⑤ 중앙 정제 ────────────────────────────────────────────────────────────
test('중앙 정제 — 미래 · 경계 안 맞음 · 오래됨 · 모르는 해상도는 버린다', () => {
  const now = Date.UTC(2026, 5, 1, 12, 0, 0);
  const ok = { res: 3600, ts: now - 3600_000, node: lane(10) };
  assert.equal(CE.cleanBucket(ok, { now }).res, 3600);
  assert.equal(CE.cleanBucket({ ...ok, ts: now + 3600_000 }, { now }).drop, 'future');
  assert.equal(CE.cleanBucket({ ...ok, ts: now - 3600_000 + 7 }, { now }).drop, 'ts');
  assert.equal(CE.cleanBucket({ ...ok, ts: now - 500 * 86_400_000 }, { now }).drop, 'old');
  assert.equal(CE.cleanBucket({ ...ok, res: 86_400 }, { now }).drop, 'res', '하루 행은 중앙이 만든다');
});

test('중앙 정제 — 키 모양(화면에 그대로 나가는 글자) · 상위 N 상한을 밝힘 · 음수는 0', () => {
  assert.equal(CE.keyOk('conv', '10.1.1.1>10.2.2.2|6|443'), true);
  assert.equal(CE.keyOk('conv', '<img src=x>|6|443'), false);
  assert.equal(CE.keyOk('src', '2001:db8::1'), true);
  assert.equal(CE.keyOk('iface', '10.0.0.1|49001'), true);
  assert.equal(CE.keyOk('iface', '10.0.0.1|x'), false);
  assert.equal(CE.keyOk('app', '17|'), true);
  const dropped = {};
  const now = Date.UTC(2026, 5, 1, 12, 0, 0);
  const many = Array.from({ length: 40 }, (_, i) => [`10.1.1.${i}`, 10, 1]);
  const c = CE.cleanBucket({ res: 3600, ts: now - 3600_000, node: { bytes: 1000, dup: -5, tops: { src: [...many, ['bad key!', 1, 1]] } } }, { now, dropped });
  assert.equal(c.node.dup, 0, '음수는 0');
  assert.equal(c.node.tops.src.length, A.TOP_NODE.src);
  assert.ok(dropped.topsCapped > 0);
});

test('중앙 정제(점검 반영) — 상위 합 · dup 이 합계를 넘으면 받지 않는다 · 보존보다 오래된 구간 · 영구 거절 키', async () => {
  const now = Date.UTC(2026, 5, 1, 12, 0, 0);
  assert.equal(CE.cleanBucket({ res: 3600, ts: now - 3600_000, node: { bytes: 10, tops: { src: [['10.1.1.1', 5_000_000, 1]] } } }, { now }).drop, 'inconsistent');
  assert.equal(CE.cleanBucket({ res: 3600, ts: now - 3600_000, node: { bytes: 10, dup: 9e9 } }, { now }).drop, 'inconsistent');
  assert.equal(CE.cleanBucket({ res: 300, ts: now - 5 * 86_400_000, node: { bytes: 1 } }, { now, keep: { fineMs: 96 * 3600_000, hourMs: 90 * 86_400_000 } }).drop, 'old');
  const r = await CE.importEdgeFlow('edge-z', { buckets: [{ res: 3600, ts: now - 3600_000 + 7, node: lane(1) }, { res: 3600, ts: now + 7_200_000, node: lane(1) }] }, new Set(), { now });
  assert.deepEqual(r.dropKeys, [{ res: 3600, ts: now - 3600_000 + 7 }], '경계가 틀린 것은 영구 거절 · 미래는 영구가 아니다');
});

test('중앙 정제 — 위임 밖 CVP 의 장비 잇기는 지운다 · 모르는 프로토콜 거절', () => {
  const owned = new Set(['c1']);
  assert.equal(CE.cleanExporter({ exporter: '10.0.0.1', proto: 'sflow', cvpId: 'c1', key: 'k', hostname: 'leaf1' }, owned).hostname, 'leaf1');
  const x = CE.cleanExporter({ exporter: '10.0.0.1', proto: 'sflow', cvpId: 'other', key: 'k', hostname: 'leaf9' }, owned);
  assert.equal(x.cvpId, null); assert.equal(x.hostname, null);
  assert.equal(CE.cleanExporter({ exporter: '10.0.0.1', proto: 'snmp' }, owned), null);
});

test('중앙 적재 — 받은 구간 키 · 장비 상태 · 수신기 상태(주소 모양 · 16개)', async () => {
  const now = Date.UTC(2026, 6, 1, 12, 0, 0);
  const body = {
    buckets: [{ res: 3600, ts: now - 3600_000, node: lane(10, { src: [['10.1.1.1', 10, 1]] }) }, { res: 3600, ts: now + 7_200_000, node: lane(1) }],
    exporters: [{ exporter: '10.0.0.1', proto: 'sflow', cvpId: 'c1', key: 'k', hostname: 'leaf1', lastAt: now + 99_999_999 }],
    receiver: { enabled: true, rejected: Array.from({ length: 30 }, (_, i) => ({ addr: `192.168.0.${i}`, n: 1 })).concat([{ addr: '<x>', n: 1 }]) },
  };
  const r = await CE.importEdgeFlow('edge-b', body, new Set(['c1']), { now });
  assert.deepEqual(r.keys, [{ res: 3600, ts: now - 3600_000 }]);
  assert.equal(r.dropped.future, 1);
  const ex = await ST.listExporters({ agents: new Set(['edge-b']) });
  assert.ok(ex.rows[0].lastAt <= now + 5_000, '엣지 시각은 수신 시각으로 자른다');
  const ns = await ST.listNodeStatus();
  const n = ns.rows.find((x) => x.agent === 'edge-b');
  assert.equal(n.status.rejected.length, 16);
});

// ── ⑥ 범위 계획 · 줄이기 · 답 판정 · 포트 이름 ──────────────────────────────
test('범위 계획 — 6시간까지 5분 · 7일까지 시간 · 그 넘으면 중앙은 하루 + 어제부터 시간 · 엣지는 시간(보관 30일로 자름)', () => {
  const now = Date.UTC(2026, 7, 10, 5, 0, 0);
  assert.equal(RT.planRange(3600_000, { now }).parts[0].res, 300);
  assert.equal(RT.planRange(7 * 86_400_000, { now }).parts[0].res, 3600);
  const c = RT.planRange(90 * 86_400_000, { now });
  assert.deepEqual(c.parts.map((p) => p.res), [86_400, 3600]);
  assert.equal(c.approx, true);
  assert.equal(c.parts[0].to, c.parts[1].from, '하루 행과 시간 행이 겹치지 않는다');
  const e = RT.planRange(90 * 86_400_000, { now, edge: true, edgeHourlyDays: 30 });
  assert.equal(e.parts[0].res, 3600);
  assert.ok(e.clipped);
});

test('5분 행 줄이기 — 중앙 몫 상위 N · 줄인 만큼 other 에', () => {
  const node = { tops: { src: Array.from({ length: 30 }, (_, i) => [`10.0.0.${i}`, 10, 1]) }, other: { src: 5 } };
  const t = W.trimFine(node);
  assert.equal(t.tops.src.length, A.TOP_FINE_CENTRAL.src);
  assert.equal(t.other.src, 5 + (30 - A.TOP_FINE_CENTRAL.src) * 10);
});

test('중앙 답 판정 — 칸 없음 = 구버전 중앙 · 키 모양', () => {
  assert.equal(W.flowAckOf({ ok: true, saved: {} }).kind, 'old-central');
  assert.equal(W.flowAckOf({ ok: true, saved: { flow: { keys: [{ res: 300, ts: 600000 }, { res: 'x' }] } } }).keys.length, 1);
});

test('포트 이름 — Arista 관례 추정은 그 장비 포트 목록에 있을 때만', () => {
  assert.deepEqual(IF.ifNameOf(49001, new Set(['Ethernet49/1'])), { name: 'Ethernet49/1', basis: 'arista-guess' });
  assert.deepEqual(IF.ifNameOf(49001, new Set(['Ethernet1'])), { name: 'ifIndex 49001', basis: 'ifindex' }, '목록에 없으면 지어내지 않는다');
  assert.equal(IF.aristaIfGuess(1000005), 'Port-Channel5');
  assert.equal(IF.aristaIfGuess(0), null);
});
