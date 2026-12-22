import './_isolateConfig.js';
/**
 * netPath388c.test.js — 통신 경로 점검(v3.88) 반증 3회차 · 점검 A/B 3회차 반영을 상설 시험으로(순수 판정 위주 — 라우트 수준은 netPath388b).
 * 고정하는 것(되돌리면 실패):
 *   N1 · B3-2  끝 좁히기는 서버 먼저 · 위치 행은 서버 MAC 으로 묶는다(narrowEnd) — 신원 섞임 없음 · 남김/뺌 · 위치/서버를 따로 센다
 *              끝 이름은 고른 위치의 MAC 을 가진 서버(endOf)
 *   N4         한 ESXi 호스트의 VM + 그 호스트 NIC 이면 지나는 곳이 아니다(singleHostOf)
 *   N3         게스트 비교 수는 마지막 스캔에 있던 인터페이스만(netScanSeen) — 이름이 바뀌는 veth 가 영원히 '일부만 비교' 로 남지 않는다
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'netpath388c-'));
process.env.CONFIG_DIR = tmp;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const C = await import('../src/netpath/core.js');
const { endOf } = await import('../src/routes/api/cvpPath.js');
const NI = await import('../src/security/netIssueStore.js');

// 법인: 행 = CVP 법인(cvpId 'kr' · 'pl' · '' 미지정) · 서버 = vCenter 법인(vcenterId 'vcK' · 'vcP' · 'vcU' 미지정) — 원하는 법인은 KR
const corpOfCvp = { kr: 'KR', pl: 'PL', '': '' };
const corpOfVc = { vcK: 'KR', vcP: 'PL', vcU: '' };
const relRow = (r) => C.corpRel('KR', corpOfCvp[r.cvpId]);
const relSubj = (x) => C.corpRel('KR', corpOfVc[x.vcenterId]);
const row = (mac, cvpId, port = 'Ethernet5') => ({ mac, cvpId, agent: `edge-${cvpId}`, key: `SN-${cvpId}`, port, hostname: `${cvpId}-leaf1` });
const sv = (name, vcenterId, macs) => ({ type: 'vm', name, vcenterId, macs });
const count = (oc) => ({ places: { kept: oc.places.kept.length, dropped: oc.places.dropped.length }, servers: { kept: oc.servers.kept.length, dropped: oc.servers.dropped.length }, onlyOther: oc.onlyOther });

test('N1 — 같은 주소의 KR 서버(위치 없음) + PL 서버(PL 스위치): PL 위치로 KR 이름을 그리지 않는다', () => {
  const r = C.narrowEnd({ edges: [row('pl1', 'pl')], subjects: [sv('krghost', 'vcK', ['kr1']), sv('pldb', 'vcP', ['pl1'])], relRow, relSubj, strict: false });
  assert.deepEqual(r.edges, [], 'pldb 의 MAC 에 묶인 위치는 pldb 와 함께 빠진다');
  assert.deepEqual(r.subjects.map((x) => x.name), ['krghost']);
  assert.deepEqual(count(r.oc), { places: { kept: 0, dropped: 1 }, servers: { kept: 0, dropped: 1 }, onlyOther: false }, '뺀 PL 서버도 센다(servers 0 이 아니다)');
});

test('B3-2 — 섞인 경우: KR 스위치가 배운 다른 MAC(인벤토리 밖) + PL 서버(PL 스위치) — 같은 법인 위치를 남기고 PL 은 둘 다 뺀다', () => {
  const r = C.narrowEnd({ edges: [row('x1', 'kr'), row('pl1', 'pl')], subjects: [sv('pl-db', 'vcP', ['pl1'])], relRow, relSubj, strict: false });
  assert.deepEqual(r.edges.map((x) => x.hostname), ['kr-leaf1']);
  assert.deepEqual(r.subjects, []);
  assert.deepEqual(count(r.oc), { places: { kept: 0, dropped: 1 }, servers: { kept: 0, dropped: 1 }, onlyOther: false }, "'다른 법인 쪽에서만' 이 아니다");
});

test('옮겨진 서버 · 다른 법인뿐 · A 끝 엄격 · 법인 미지정은 모름', () => {
  // KR 서버가 PL 스위치에만 보인다 — 서버가 남으면 그 위치도 남고 places.kept 로 밝힌다
  const mv = C.narrowEnd({ edges: [row('m6', 'pl')], subjects: [sv('krmoved', 'vcK', ['m6'])], relRow, relSubj, strict: false });
  assert.equal(mv.edges.length, 1);
  assert.deepEqual(count(mv.oc), { places: { kept: 1, dropped: 0 }, servers: { kept: 0, dropped: 0 }, onlyOther: false });
  // 다른 법인 후보뿐(B 끝) — 모두 남기고 onlyOther
  const oo = C.narrowEnd({ edges: [row('p5', 'pl')], subjects: [sv('pldb', 'vcP', ['p5'])], relRow, relSubj, strict: false });
  assert.equal(oo.edges.length, 1); assert.equal(oo.subjects.length, 1);
  assert.deepEqual(count(oo.oc), { places: { kept: 1, dropped: 0 }, servers: { kept: 1, dropped: 0 }, onlyOther: true });
  // A 끝(엄격) — 같은 입력이면 다 뺀다
  const st = C.narrowEnd({ edges: [row('p5', 'pl')], subjects: [sv('pldb', 'vcP', ['p5'])], relRow, relSubj, strict: true });
  assert.deepEqual([st.edges.length, st.subjects.length], [0, 0]);
  assert.deepEqual(count(st.oc), { places: { kept: 0, dropped: 1 }, servers: { kept: 0, dropped: 1 }, onlyOther: false });
  // 법인 미지정 vCenter 서버 · 법인 미지정 CVP 위치는 모름 — 다른 법인으로 자르지 않는다
  const un = C.narrowEnd({ edges: [row('u7', '')], subjects: [sv('newsrv', 'vcU', ['u7'])], relRow, relSubj, strict: true });
  assert.deepEqual([un.edges.length, un.subjects.length], [1, 1]);
  assert.deepEqual(count(un.oc), { places: { kept: 0, dropped: 0 }, servers: { kept: 0, dropped: 0 }, onlyOther: false });
  // MAC 주인이 둘(같은 MAC 을 KR · PL 서버가 함께) — A 끝(엄격)은 다른 법인 위치를 늘 뺀다(반증 4회차 D1) · B 끝은 같은 법인 위치가 없으면 남긴다(옮겨진 서버)
  const both = C.narrowEnd({ edges: [row('dup', 'pl')], subjects: [sv('k', 'vcK', ['dup']), sv('p', 'vcP', ['dup'])], relRow, relSubj, strict: true });
  assert.deepEqual([both.edges.length, both.subjects.map((x) => x.name)], [0, ['k']]);
  const bothB = C.narrowEnd({ edges: [row('dup', 'pl')], subjects: [sv('k', 'vcK', ['dup']), sv('p', 'vcP', ['dup'])], relRow, relSubj, strict: false });
  assert.deepEqual([bothB.edges.length, bothB.subjects.map((x) => x.name)], [1, ['k']]);
  // 거르지 않으면 그대로(⑭ 라우트 — endCorps 없음)
  const pass = C.narrowEnd({ edges: [row('a', 'pl')], subjects: [sv('s', 'vcP', ['a'])], relRow: null, relSubj: null });
  assert.deepEqual([pass.edges.length, pass.subjects.length, pass.oc], [1, 1, null]);
  // 모양이 틀린 입력
  assert.deepEqual(C.narrowEnd({ edges: null, subjects: 'x', relRow, relSubj }).edges, []);
});

test('반증 4회차 D1 · 점검 A4-2 · B4-5 — 같은 MAC 이 같은 법인 · 다른 법인 스위치에 함께 보이면 다른 법인 위치를 뺀다(A · B 모두)', () => {
  // KR 서버 k 의 MAC m 이 KR 스위치와 PL 스위치(옛 위치 · MAC 충돌)에 함께
  for (const strict of [true, false]) {
    const r = C.narrowEnd({ edges: [row('m', 'pl', 'Ethernet7'), row('m', 'kr', 'Ethernet5')], subjects: [sv('k', 'vcK', ['m'])], relRow, relSubj, strict });
    assert.deepEqual(r.edges.map((x) => x.hostname), ['kr-leaf1'], `strict=${strict}`);
    assert.deepEqual(count(r.oc), { places: { kept: 0, dropped: 1 }, servers: { kept: 0, dropped: 0 }, onlyOther: false });
  }
  // A 끝: 다른 법인 위치뿐이어도(서버는 이 법인) 뺀다 — 이 서버는 다른 법인 스위치에 있을 수 없다
  const a = C.narrowEnd({ edges: [row('m', 'pl')], subjects: [sv('k', 'vcK', ['m'])], relRow, relSubj, strict: true });
  assert.deepEqual([a.edges.length, a.subjects.length], [0, 1]);
  // endOf 순위: 같은 법인 위치를 CVP 근거보다 먼저(relOf)
  const body = { edge: [{ ...row('a', 'pl', 'Ethernet7'), sources: ['cvp'], basis: 'lldp' }, { ...row('b', 'kr', 'Ethernet5'), sources: ['fdb'], basis: 'mac' }], subjects: [] };
  assert.equal(endOf({ kind: 'ip', ip: '10.0.0.5' }, body, { relOf: relRow }).edge.port, 'Ethernet5');
  assert.equal(endOf({ kind: 'ip', ip: '10.0.0.5' }, body).edge.port, 'Ethernet7', 'relOf 가 없으면(⑭) 예전 순위 그대로');
});

test('N1 — 끝 이름은 고른 위치의 MAC 을 가진 서버(endOf)', () => {
  const body = { edge: [{ mac: 'bbbbbbbbbbbb', agent: 'a', cvpId: 'kr', key: 'K', port: 'Ethernet9', hostname: 'leaf', basis: 'mac', sources: ['fdb'] }],
    subjects: [sv('first', 'vcK', ['aaaaaaaaaaaa']), sv('owner', 'vcK', ['bbbbbbbbbbbb'])] };
  const e = endOf({ kind: 'name', name: 'x' }, body);
  assert.equal(e.subject.name, 'owner');
  assert.equal(e.edge.port, 'Ethernet9');
  // 위치가 없으면 첫 서버
  assert.equal(endOf({ kind: 'name', name: 'x' }, { edge: [], subjects: body.subjects }).subject.name, 'first');
});

test('N4 — 한 ESXi 호스트의 VM + 그 호스트 NIC 이면 한 호스트(singleHostOf)', () => {
  const idx = new Map();
  for (let i = 0; i < 70; i++) idx.set(`v${i}`, [{ type: 'vm', id: `v${i}`, name: `vdi${i}`, vcenterId: 'vcK', host: 'esxk3' }]);
  idx.set('h3', [{ type: 'host', id: 'h-k3', name: 'esxk3', vcenterId: 'vcK' }]);
  idx.set('w1', [{ type: 'vm', id: 'w1', name: 'web', vcenterId: 'vcK', host: 'esxk4' }]);
  idx.set('x1', [{ type: 'vm', id: 'x1', name: 'nohost', vcenterId: 'vcK', host: '' }]);
  idx.set('o1', [{ type: 'vm', id: 'o1', name: 'other', vcenterId: 'vcP', host: 'esxk3' }]);
  const vms = Array.from({ length: 70 }, (_, i) => `v${i}`);
  assert.deepEqual(C.singleHostOf([...vms, 'h3'], idx), { vcenterId: 'vcK', host: 'esxk3' });
  assert.equal(C.singleHostOf([...vms, 'w1'], idx), null, '다른 호스트의 VM 이 섞이면 아니다');
  assert.equal(C.singleHostOf([...vms, 'o1'], idx), null, '같은 이름 호스트라도 다른 vCenter 면 아니다');
  assert.equal(C.singleHostOf([...vms, 'x1'], idx), null, '호스트를 모르는 VM 이 섞이면 아니다');
  // 인벤토리에 없는 MAC — 10% 까지만 봐준다(71개 중 7개 = 9.9%)
  const unk = (n) => Array.from({ length: n }, (_, i) => `u${i}`);
  assert.ok(C.singleHostOf([...vms.slice(0, 64), ...unk(7)], idx));
  assert.equal(C.singleHostOf([...vms.slice(0, 63), ...unk(8)], idx), null, '모르는 MAC 이 10% 를 넘으면 단정하지 않는다');
  assert.equal(C.singleHostOf(unk(5), idx), null, '아는 MAC 이 없으면 아니다');
  assert.equal(C.singleHostOf([], idx), null);
  assert.equal(C.SINGLE_HOST_UNKNOWN_MAX, 0.1);
});

test('N3 — 마지막 스캔에 있던 인터페이스만 센다(이름이 바뀌는 veth · 사라진 NIC)', async () => {
  const wait = () => new Promise((r) => setTimeout(r, 5));   // 한 스캔의 인터페이스는 같은 시각 — 스캔끼리는 시각이 달라야 한다(실제로는 분 단위)
  const nic = (iface) => ({ iface, rxDrop: 0, txDrop: 0, rxErr: 0, txErr: 0, rxPkts: 1, txPkts: 1 });
  for (const v of ['veth1a2b', 'vethc3d4', 'vethe5f6']) { NI.recordNetScan({ vcenterId: 'vcK', vm: 'k8s01' }, [nic('eth0'), nic(v), nic('docker0')]); await wait(); }
  const s3 = NI.netScanSeen('vcK', 'k8s01');
  assert.equal(s3.ifaces, 3, '지금 있는 인터페이스 3개(예전 veth 둘은 세지 않는다)');
  assert.equal(s3.comparedIfaces, 2, 'eth0 · docker0 비교 · 새 veth 는 첫 스캔');
  assert.equal(s3.compared, false);
  // veth 없이 스캔하면 모두 비교 — 예전에는 영원히 false 였다
  NI.recordNetScan({ vcenterId: 'vcK', vm: 'k8s01' }, [nic('eth0'), nic('docker0')]); await wait();
  assert.deepEqual(NI.netScanSeen('vcK', 'k8s01'), { ifaces: 2, lastTs: NI.netScanSeen('vcK', 'k8s01').lastTs, compared: true, comparedIfaces: 2, prevTs: NI.netScanSeen('vcK', 'k8s01').prevTs });
  // 첫 스캔뿐 → false · 기록 없음 → null
  NI.recordNetScan({ vcenterId: 'vcK', vm: 'fresh' }, [nic('eth0')]);
  assert.equal(NI.netScanSeen('vcK', 'fresh').compared, false);
  assert.equal(NI.netScanSeen('vcK', 'nobody'), null);
});

test('반증 4회차 — 지금 링크 상태: 묶음 멤버(묶음 살아 있음)는 downNow · 그 밖은 linkDown(표본이 있어도) · 판정 linkdown 은 멤버를 세지 않는다', () => {
  const s = { samples: 10, dropN: 10, errN: 10, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0 };
  const mem = C.portState(s, { oper: 'notconnect', member: true });
  assert.equal(mem.downNow, true); assert.equal(mem.linkDown, undefined); assert.equal(mem.state, 'ok');
  const main = C.portState(s, { oper: 'notconnect' });
  assert.equal(main.linkDown, true); assert.equal(main.downNow, undefined); assert.equal(main.state, 'ok', '값은 그대로(드롭 · 오류 합) — 표지만 더한다');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'Et1', st: mem }] }]).state, 'ok', '살아 있는 묶음의 멤버가 내려가도 경로는 통한다');
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'Et1', st: main }] }]).state, 'linkdown');
  assert.equal(C.portState(s, { oper: 'up' }).linkDown, undefined);
  assert.equal(C.portState(s, { oper: null }).linkDown, undefined, '링크 상태를 모르면 표지 없음');
});

test('반증 5회차 E2 · 점검 B5-2 — 다른 법인 서버뿐인 끝은 서버 법인 스위치(집)를 쓰고 · A 끝에서 뺀 이 서버 자신의 위치는 따로 센다', () => {
  const sameCorp = (r, x) => { const a = corpOfCvp[r.cvpId]; const b = corpOfVc[x.vcenterId]; return a && b ? a === b : null; };
  // B 끝: PL 서버뿐(onlyOther) · 그 MAC 을 KR 스위치(L2 확장)와 PL 스위치가 함께 배웠다 — PL(집) 위치를 쓴다
  const b = C.narrowEnd({ edges: [row('p', 'kr', 'Ethernet40'), row('p', 'pl', 'Ethernet5')], subjects: [sv('pldb', 'vcP', ['p'])], relRow, relSubj, strict: false, sameCorp });
  assert.deepEqual(b.edges.map((x) => x.hostname), ['pl-leaf1']);
  assert.equal(b.oc.onlyOther, true);
  assert.deepEqual([b.oc.places.droppedExt.length, b.oc.places.droppedOwn.length, b.oc.places.dropped.length], [1, 0, 1]);
  // sameCorp 를 모르면(⑭ · 예전 호출) 그대로 둘 다
  assert.equal(C.narrowEnd({ edges: [row('p', 'kr'), row('p', 'pl')], subjects: [sv('pldb', 'vcP', ['p'])], relRow, relSubj, strict: false }).edges.length, 2);
  // A 끝(엄격): 이 서버(KR)의 MAC 이 PL 스위치에만 — 뺀 것은 다른 서버가 아니라 이 서버 자신의 위치(own)
  const a = C.narrowEnd({ edges: [row('m', 'pl')], subjects: [sv('k', 'vcK', ['m'])], relRow, relSubj, strict: true, sameCorp });
  assert.deepEqual([a.oc.places.dropped.length, a.oc.places.droppedOwn.length, a.oc.servers.dropped.length], [1, 1, 0]);
});

test('v3.88 재설계(반증 6회차 F1) — 끝은 링크 상태로 고르지 않고 같은 MAC 의 다른 위치를 alts 로 전부 싣는다 · 후보 판정은 끝마다 한 번(반증 7회차)', () => {
  const body = { edge: [{ ...row('m', 'kr', 'Ethernet1'), sources: ['cvp'], basis: 'lldp', key: 'SN-A' }, { ...row('m', 'kr', 'Ethernet1'), sources: ['fdb'], basis: 'mac', key: 'SN-B' },
    { ...row('z', 'kr', 'Ethernet9'), key: 'SN-C' }], subjects: [] };
  const e = endOf({ kind: 'ip', ip: '10.0.0.5' }, body);
  assert.equal(e.edge.dev.endsWith('SN-A'), true, '근거 순위(CVP · LLDP)로 기점만 고른다');
  assert.deepEqual(e.alts.map((x) => x.dev.split('\u0000')[2]), ['SN-B'], '같은 MAC 의 다른 위치만(다른 MAC 은 ambiguous 가 말한다)');
  // 후보 판정(반증 7회차 재구성): 끝마다 한 번 요약하고(altSummary) 경로 판정의 state 는 바꾸지 않는다(withAltEnds — altWarn 표지만)
  const ok = { state: 'ok', issue: 0, ok: 3, novalue: 0, unread: 0, ports: 3 };
  const L = (st, extra = {}) => ({ ports: [{ st }], ...extra });
  const okSt = { state: 'ok', samples: 12 };
  assert.equal(C.altSummary('a', [L({ state: 'unread', samples: 0, linkDown: true })]).state, 'altwarn');
  assert.equal(C.altSummary('a', [L({ state: 'issue', samples: 12, hasDrop: true })]).issue, 1);
  assert.equal(C.altSummary('a', [L(okSt)]).state, 'ok', '후보가 멀쩡하면 ok');
  assert.equal(C.altSummary('a', [L({ ...okSt, sparse: true })]).state, 'thin', '0 이지만 기간 일부면 ok 가 아니다');
  assert.equal(C.altSummary('a', [L({ state: 'unread', samples: 0 })]).state, 'unread');
  assert.equal(C.altSummary('a', [L({ state: 'unread', samples: 0 }), L(okSt)]).state, 'partial');
  assert.equal(C.altSummary('a', []), null);
  // G1: 기점이 지금 내려갔고 살아 있는 후보가 있으면 altlive(판정 문장이 살아 있는 짝을 말한다)
  const g1 = C.altSummary('a', [L(okSt)], { state: 'unread', samples: 0, linkDown: true });
  assert.deepEqual([g1.state, g1.live, g1.pickDown], ['altlive', 1, true]);
  assert.equal(C.altSummary('a', [L(okSt)], { state: 'ok', samples: 12 }).state, 'ok', '기점이 살아 있으면 altlive 가 아니다');
  assert.equal(C.altSummary('a', [L({ state: 'unread', samples: 0 })], { state: 'unread', linkDown: true }).state, 'unread', '살아 있는 후보가 없으면 altlive 가 아니다');
  // H2: 기점 포트 묶음 — 채널 줄은 못 읽음(행 없음) · 멤버가 모두 내려감이면 기점 내려감 · 살아 있는 멤버가 하나라도 있으면 아님
  const pk = (...sts) => sts.map((st) => ({ st }));
  assert.equal(C.altSummary('a', [L(okSt)], pk({ state: 'unread', samples: 0 }, { state: 'unread', samples: 0, linkDown: true }, { state: 'unread', samples: 0, linkDown: true })).state, 'altlive');
  assert.equal(C.altSummary('a', [L(okSt)], pk({ state: 'unread', samples: 0, linkDown: true }, { state: 'ok', samples: 12 })).pickDown, false, '살아 있는 멤버가 있으면 기점 내려감이 아니다');
  assert.equal(C.altSummary('a', [L(okSt)], pk({ state: 'unread', samples: 0 })).pickDown, false, '내려간 포트가 없으면 아니다');
  // G5: 경로 위 포트와 같은 후보는 세지 않는다
  const g5 = C.altSummary('b', [L({ state: 'issue', samples: 12 }, { onPath: true })]);
  assert.deepEqual([g5.state, g5.issue, g5.onPath, g5.n, g5.end], ['none', 0, 1, 0, 'b']);
  // G2: state 를 바꾸지 않는다 · altWarn 은 altwarn 끝이 있을 때만
  const w = C.withAltEnds(ok, [C.altSummary('a', [L({ state: 'unread', samples: 0, linkDown: true })])]);
  assert.deepEqual([w.state, w.altWarn, w.altEnds.length], ['ok', true, 1]);
  assert.equal(C.withAltEnds({ ...ok, state: 'unread' }, [g1]).state, 'unread', '원래 판정(포트 값 없음)을 덮지 않는다');
  assert.equal(C.withAltEnds(ok, [g1]).altWarn, undefined, 'altlive 는 표지가 아니라 꼬리(기점 판정이 이미 linkdown)');
  assert.deepEqual(C.withAltEnds(ok, []), ok);
  // G3: 판정이 센 포트에 그 끝의 기점 포트가 있을 때만 그 끝의 요약(B 쪽 구간에 A 끝 경고가 붙지 않는다)
  const sa = { end: 'a', state: 'altwarn' }; const sb = { end: 'b', state: 'ok' };
  assert.deepEqual(C.altEndsFor(new Set(['A1', 'x']), ['A1', 'B1'], { a: sa, b: sb }), [sa]);
  assert.deepEqual(C.altEndsFor(new Set(['B1']), ['A1', 'B1'], { a: sa, b: sb }), [sb]);
  assert.deepEqual(C.altEndsFor(new Set(['A1', 'B1']), ['A1', 'B1'], { a: sa, b: sb }), [sa, sb]);
  assert.deepEqual(C.altEndsFor(new Set(['A1']), ['A1', 'B1'], { b: sb }), [], '후보가 없는 끝은 싣지 않는다');
  assert.deepEqual(C.altEndsFor(new Set(['A1']), [null, null], { a: sa }), [], '기점 포트를 모르면 싣지 않는다');
  assert.deepEqual(C.altEndsFor(null, ['A1'], { a: sa }), []);
  assert.deepEqual(C.withAltEnds(ok, [null]), ok);
  assert.equal(C.pathVerdict([{ hostname: 'a', ports: [{ port: 'Po9', st: { state: 'unread', samples: 0, linkDown: true } }] }]).linkDownUnread, 1, '못 읽은 포트 중 링크 내려감 수(화면이 두 번 세지 않게 — F8)');
  // 반증 9회차 I1: 내려간 묶음의 멤버(sameLink)는 링크 내려감 수에서 빼고 드롭 · 오류는 센다
  const i1 = C.pathVerdict([{ hostname: 'a', ports: [{ port: 'Po5', channel: true, st: { state: 'ok', samples: 10, linkDown: true } },
    { port: 'Et28', sameLink: true, st: { state: 'issue', samples: 10, linkDown: true, drop: 3, err: 0 } }, { port: 'Et29', sameLink: true, st: { state: 'ok', samples: 10, linkDown: true } }] }]);
  assert.deepEqual([i1.linkDown, i1.issue, i1.state], [1, 1, 'issue']);
  // J1: 같은 링크인 못 읽은 멤버는 링크 수에서 빼되 '못 읽음' 에서도 빠지도록 linkDownUnread 에는 센다
  const j1 = C.pathVerdict([{ hostname: 'a', ports: [{ port: 'Et25', st: { state: 'unread', samples: 0, linkDown: true } }, { port: 'Et26', sameLink: true, st: { state: 'unread', samples: 0, linkDown: true } }] }]);
  assert.deepEqual([j1.linkDown, j1.unread, j1.linkDownUnread, j1.state], [1, 2, 2, 'linkdown']);
  // 끝 이름: 같은 MAC 주인이 둘(복제 VM · 두 법인) — 위치와 법인이 같은 주인 · 여럿이면 subjectAmbiguous
  const sameCorp = (r, x) => { const a = corpOfCvp[r.cvpId]; const b = corpOfVc[x.vcenterId]; return a && b ? a === b : null; };
  const b2 = { edge: [{ ...row('c', 'pl', 'Ethernet3'), key: 'SN-P' }], subjects: [sv('vm-kr', 'vcK', ['c']), sv('vm-pl', 'vcP', ['c'])] };
  const e2 = endOf({ kind: 'ip', ip: '10.0.0.7' }, b2, { sameCorp });
  assert.equal(e2.subject.name, 'vm-pl', '위치(PL 스위치)와 법인이 같은 주인');
  assert.equal(e2.subjectAmbiguous, undefined);
  assert.equal(e2.subjectOthers, 1, '다른 법인에도 같은 MAC 주인이 있으면 그 수(반증 7회차 G6 — 안내가 없었다)');
  assert.equal(endOf({ kind: 'ip', ip: '10.0.0.7' }, b2).subjectOthers, undefined, '법인을 모르면 subjectAmbiguous 가 말한다');
  assert.equal(endOf({ kind: 'ip', ip: '10.0.0.7' }, b2).subjectAmbiguous, 2, '법인을 모르면 주인 둘 — 모호');
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/cvpPath.js', import.meta.url), 'utf8'));
  assert.ok(!/downOf/.test(src), '링크 상태로 끝을 고르지 않는다(반증 6회차 F1 회귀의 원인)');
  assert.match(src, /if \(viaArp && e\.mac !== viaArp\.mac\) viaArp = null;/, 'ARP 로 찾은 MAC 이 끝 위치가 아니면 ARP 안내를 싣지 않는다(반증 5회차 E3)');
  assert.match(src, /alts: e\.alts\.map\(\(x\) => \(\{ dev: x\.dev, port: x\.port \}\)\)/, '후보 위치는 내부로 넘긴다(내부 장비 키는 응답에 싣지 않는다)');
  // 반증 7회차 G3: 판정마다 그 판정이 센 포트 키로 끝 요약을 고른다(모든 판정에 두 끝을 얹지 않는다)
  const np = stripComments(fs.readFileSync(new URL('../src/routes/api/netPath.js', import.meta.url), 'utf8'));
  assert.match(np, /verdicts: paths\.map\(\(p, i\) => verdictOf\(p\.hops, pathKeys\[i\]\)\)/);
  assert.match(np, /bSideVerdict: verdictOf\(bSide, bSideKeys\)/);
  assert.match(np, /endVerdict: verdictOf\(endHops, endKeys\)/);
  assert.ok(!/applyAltVerdict/.test(np), '판정 state 를 덮어쓰는 옛 함수가 돌아오지 않는다(G2)');
});

test('반증 6회차 F5 — 다른 법인 서버의 집이 법인 미지정 CVP 스위치면 그 위치를 이 법인 스위치(L2 확장)보다 먼저', () => {
  const sameCorp = (r, x) => { const a = corpOfCvp[r.cvpId]; const b = corpOfVc[x.vcenterId]; return a && b ? a === b : null; };
  const r = C.narrowEnd({ edges: [row('p', 'kr', 'Ethernet40'), row('p', '', 'Ethernet5')], subjects: [sv('pldb', 'vcP', ['p'])], relRow, relSubj, strict: false, sameCorp });
  assert.deepEqual(r.edges.map((x) => x.cvpId), ['']);
  assert.equal(r.oc.places.droppedExt.length, 1);
  assert.equal(r.oc.extHomeUnknown, true, '집이 법인 미지정 스위치면 밝힌다(반증 7회차 G6 — 안내가 서버 법인 스위치라고 불렀다)');
  // 집이 서버 법인 스위치(같음)면 표지 없음
  const r2 = C.narrowEnd({ edges: [row('p', 'kr', 'Ethernet40'), row('p', 'pl', 'Ethernet5')], subjects: [sv('pldb', 'vcP', ['p'])], relRow, relSubj, strict: false, sameCorp });
  assert.equal(r2.oc.places.droppedExt.length, 1);
  assert.equal(r2.oc.extHomeUnknown, undefined);
  // 이 법인 행이 없으면 모름 행을 집으로 고르지 않는다(그대로)
  assert.equal(C.narrowEnd({ edges: [row('p', '', 'Ethernet5'), row('p', 'pl', 'Ethernet6')], subjects: [sv('pldb', 'vcP', ['p'])], relRow, relSubj, strict: false, sameCorp }).edges.length, 1, 'PL(집) 위치가 있으면 그것');
});
