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
const R = await import('../src/cvp/flow/receiver.js');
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

test('설정 — 저장은 송신원을 좁히기만 · 더하기는 형식 검사', () => {
  S._resetFlowSettingsForTest();
  const add = S.addFlowSources(['10.20.0.0/16', '0.0.0.0/0', '10.0.0.0/7', '10.30.1.5', '2001:db8::5', '010.1.1.1', 'leaf1']);
  assert.deepEqual(add.added, ['10.20.0.0/16', '10.30.1.5', '2001:db8::5']);
  assert.equal(add.rejected.length, 4);
  const r = S.saveFlowSettings({ extraSources: ['10.20.0.0/16', '172.16.0.0/12'], enabled: true });
  assert.deepEqual(r.settings.extraSources, ['10.20.0.0/16'], '저장은 새 송신원을 더하지 않는다');
  assert.deepEqual(r.addIgnored, ['172.16.0.0/12']);
  assert.equal(S.cleanSource('10.20.3.4/16'), '10.20.0.0/16', '대역은 정규화');
});

test('설정 — 엣지 적용은 중앙 값 그대로 · 보관 중앙 칸은 싣지 않음', () => {
  const e = S.edgeFlowSettingsOf(S.normalizeFlowSettings({ enabled: true, centralDailyDays: 999 }));
  assert.equal(e.centralDailyDays, undefined);
  assert.equal(e.enabled, true);
});

// ── ③ 수신기 ───────────────────────────────────────────────────────────────
test('수신기 — 허용 밖 주소는 해석하지 않고 센다 · 허용되면 집계 · 순번 결손 · 구간 닫기', async () => {
  R._resetFlowReceiverForTest();
  const closed = [];
  R._setFlowReceiverForTest({ onClose: (b) => closed.push(b), settings: S.normalizeFlowSettings({ enabled: true, maxPps: 2000 }) });
  const t0 = Date.UTC(2026, 0, 1, 10, 1, 0);
  const dg = tcpDatagram({ seq: 10 });
  assert.equal(R.handleDatagram('sflow', dg, { address: '10.0.0.1' }, t0).rejected, true);
  R.setAllowDevices([{ mgmtIp: '10.0.0.1', cvpId: 'c1', key: 'k1', hostname: 'leaf1' }], []);
  assert.equal(R.handleDatagram('sflow', dg, { address: '::ffff:10.0.0.1' }, t0).ok, true, 'IPv4-mapped 주소도 같은 장비');
  R.handleDatagram('sflow', tcpDatagram({ seq: 14 }), { address: '10.0.0.1' }, t0 + 10);
  const st = R.flowReceiverStatus();
  assert.equal(st.rejectedSources, 1);
  const rows = R.exporterRows();
  assert.equal(rows[0].seqLost, 3, '10 → 14 = 셋 잃음');
  assert.equal(rows[0].hostname, 'leaf1');
  R._closeNowForTest(t0 + 60_000);
  await new Promise((r) => setImmediate(r));   // 저장은 다음 틱(수신 경로를 붙잡지 않는다)
  const fine = closed.find((b) => b.res === 300);
  assert.ok(fine);
  assert.equal(fine.node.bytes, 2 * 1000 * 1024, '표본 바이트 × 비율');
  assert.equal(fine.partial, true, '구간 일부만 받았다');
  assert.equal(fine.node.tops.conv[0][0], '10.1.1.1>10.2.2.2|6|443');
});

test('수신기 — 허용 대조가 상한보다 먼저(목록 밖 홍수가 정상 장비 몫을 먹지 않는다) · 송신원 상한', () => {
  R._resetFlowReceiverForTest();
  R._setFlowReceiverForTest({ onClose: () => {}, settings: S.normalizeFlowSettings({ enabled: true, maxPps: 400 }) });
  R.setAllowDevices([{ mgmtIp: '10.0.0.1', cvpId: 'c1', key: 'k1' }, { mgmtIp: '10.0.0.2', cvpId: 'c1', key: 'k2' }], []);
  const t = Date.UTC(2026, 0, 1, 10, 1, 0);
  const dg = tcpDatagram();
  for (let i = 0; i < 5000; i++) R.handleDatagram('sflow', dg, { address: '192.168.9.9' }, t);
  assert.equal(R.handleDatagram('sflow', dg, { address: '10.0.0.1' }, t).ok, true, '목록 밖 5000개 뒤에도 정상 장비는 받는다');
  let thr = 0;
  for (let i = 0; i < 300; i++) if (R.handleDatagram('sflow', dg, { address: '10.0.0.1' }, t).throttled) thr++;
  assert.ok(thr > 0, '한 장비는 송신원 상한(maxPps/4 · 최소 200)에 걸린다');
  assert.equal(R.handleDatagram('sflow', dg, { address: '10.0.0.2' }, t).ok, true, '다른 장비 몫은 남아 있다');
});

test('수신기 — 순번 결손 판정(첫 판 · 되감김 · 큰 차는 0)', () => {
  assert.equal(R.seqLost(undefined, 5), 0);
  assert.equal(R.seqLost(5, 6), 0);
  assert.equal(R.seqLost(5, 9), 3);
  assert.equal(R.seqLost(100, 3), 0, '재기동');
  assert.equal(R.seqLost(1, 5_000_000), 0);
});

test('수신기 — 허용 판정: 정확한 주소 · 더한 대역 · 대역 밖', () => {
  const allow = R.makeAllow(['10.0.0.1'], ['10.20.0.0/16', '2001:db8::5']);
  assert.equal(allow('10.0.0.1'), true);
  assert.equal(allow('10.20.9.9'), true);
  assert.equal(allow('10.21.0.1'), false);
  assert.equal(allow('2001:db8::5'), true);
  assert.equal(allow('0.0.0.0'), false);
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
  const c = CE.cleanBucket({ res: 3600, ts: now - 3600_000, node: { bytes: -5, tops: { src: [...many, ['bad key!', 1, 1]] } } }, { now, dropped });
  assert.equal(c.node.bytes, 0);
  assert.equal(c.node.tops.src.length, A.TOP_NODE.src);
  assert.ok(dropped.topsCapped > 0);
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
