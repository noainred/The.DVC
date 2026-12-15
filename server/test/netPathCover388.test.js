import './_isolateConfig.js';
/**
 * netPathCover388.test.js — 통신 경로 점검 '표본 덮음' 재설계 A(v3.88 · 사용자 선택 'A 표본마다 실제 간격 기록').
 *   예전 덮음 = 표본 수 × 설정 주기 ÷ 창 — 실제 간격은 '주기 + 실행 시간' 이라 빠진 표본이 없어도 정상 포트를 '기간 일부' 로 말했다(점검 A R3-1 재현:
 *   주기 60초 · 실행 25초 → 덮음 0.72 · 주기 300 → 60초로 바꾼 뒤 24시간 창 0.23). 이제 표본 행마다 실제로 덮은 시간(span_ms)을 저장해 잰다.
 * 고정하는 것(되돌리면 실패):
 *   ① 정제 하나(sampleSpanMs) · portDelta 가 간격이 쓸 만할 때만 spanMs 를 준다
 *   ② 실제 간격이 주기 + 실행 시간이어도 sparse 가 아니다(R3-1 ①) · 주기를 바꾼 직후에도 아니다(R3-1 ②)
 *   ③ 진짜 공백은 sparse(정확한 몫 · 추정 아님) · 수집이 멈춘 꼬리도 · 다음 표본이 올 때가 아닌 꼬리는 아니다
 *   ④ 칸 하나만 표본 절반에서 못 읽으면 그 칸 덮음으로 sparse(partial 이 놓치는 경우)
 *   ⑤ 옛 행(span 없음)은 max(설정 주기, 관측 간격)로 추정하고 coverEstimated · 추정 간격도 모르면 덮음 모름(sparse 아님)
 *   ⑥ 엣지 전송 13칸 · 중앙 정제(1ms ~ 4일만) · 옛 엣지 12칸은 null · 로컬 장비 레코드 저장이 spanMs 를 싣는다
 * 기준 시각: 실제 시각을 정시로 떨어뜨려 고정(docs/rules/common.md) — portWindowSums 에 now 를 넘긴다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'netpathcover388-'));
process.env.CONFIG_DIR = tmp;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });

const P = await import('../src/cvp/parse.js');
const cdb = await import('../src/cvp/db.js');
const C = await import('../src/netpath/core.js');
const E = await import('../src/central/cvpEdge.js');

const H = 3600_000;
const NOW = Math.floor(Date.now() / H) * H;
let seq = 0;
/** 표본 행 묶음 — ts 목록(오름차순) · span(행마다 · null 이면 12칸 옛 행) · 칸 값 함수. 포트 이름은 부를 때마다 새것. */
async function put(tsList, { span = 'gap', outDrop = () => 0, agent = 'edge-x' } = {}) {
  const port = `Ethernet${++seq}`;
  const rows = tsList.map((t, i) => {
    const base = ['cvp-x', 'SN1', port, t, 1, 1, 1, 1, 0, 0, 0, outDrop(i)];
    if (span === null) return base;
    const sp = span === 'gap' ? (i > 0 ? t - tsList[i - 1] : 85_000) : span;
    return [...base, sp];
  });
  const r = await cdb.importSamples(agent, rows);
  assert.equal(r.inserted, rows.length);
  return { agent, cvpId: 'cvp-x', key: 'SN1', port };
}
async function stateOf(p, { sinceMs, intervalMs = null }) {
  const m = await cdb.portWindowSums([p], { sinceMs, limit: 20_000, span: true, now: NOW });
  const s = m.get(`${p.agent}\u0000${p.cvpId}\u0000${p.key}\u0000${p.port}`);
  return { s, st: C.portState(s, { since: NOW - sinceMs, span: sinceMs, intervalMs }) };
}
const every = (from, to, step) => { const out = []; for (let t = from; t <= to; t += step) out.push(t); return out; };

test('① 정제 하나 · portDelta spanMs', () => {
  const S = P.sampleSpanMs;
  assert.equal(S(60_000), 60_000); assert.equal(S('60000'), 60_000); assert.equal(S(1.4), 1); assert.equal(S(P.SPAN_MS_MAX), P.SPAN_MS_MAX);
  for (const v of [0, -5, 0.4, P.SPAN_MS_MAX + 1, NaN, Infinity, null, undefined, '', ' ', 'x', {}, []]) assert.equal(S(v), null, String(v));
  const I = 60_000; const c = { inOctets: 1, outOctets: 1, inErrors: 0, outErrors: 0, inDiscards: 0, outDiscards: 0 };
  assert.equal(P.portDelta({ at: NOW, c }, { at: NOW + 85_000, c }, 1e9, I).spanMs, 85_000, '쓸 만한 간격이면 그 간격');
  assert.equal(P.portDelta(null, { at: NOW, c }, 1e9, I).spanMs, null, '첫 표본');
  assert.equal(P.portDelta({ at: NOW, c }, { at: NOW + 4 * I, c }, 1e9, I).spanMs, null, '공백(주기 × 3 초과)');
});

test('② 실제 간격 = 주기 + 실행 시간이어도 · 주기를 바꾼 직후에도 sparse 가 아니다(R3-1)', async () => {
  if (!(await cdb.available())) return;
  // ① 1시간 창 · 주기 60초 · 실행 25초(간격 85초) — 예전 판정은 설정 주기로 덮음 0.72 → '기간 일부'
  const a = await put(every(NOW - H + 40_000, NOW - 20_000, 85_000));
  const ra = await stateOf(a, { sinceMs: H, intervalMs: 60_000 });
  assert.equal(ra.st.state, 'ok');
  assert.equal(ra.st.sparse, undefined, JSON.stringify(ra.st));
  // 덮은 시간 = 창 안 몫만(첫 표본이 창 시작 전부터 덮는 몫은 자른다) — 이어진 간격이면 마지막 표본 시각 − 창 시작과 같다
  assert.equal(ra.s.covMs.outDrop, ra.s.newestTs - (NOW - H));
  // 앞 공백은 가장 이른 표본이 '덮기 시작한 때' 기준 — 수집이 7분 늦게 시작했어도 첫 표본(85초 간격)이 5.6분부터 덮으면 창 10%(6분) 안
  const late = await put(every(NOW - H + 7 * 60_000, NOW - 20_000, 85_000), { span: 85_000 });
  const rl = await stateOf(late, { sinceMs: H, intervalMs: 60_000 });
  assert.equal(rl.st.lateStart, undefined, JSON.stringify(rl.st));
  assert.equal(rl.s.oldestStart, NOW - H + 7 * 60_000 - 85_000);
  // ② 24시간 창 · 1시간 전에 300초 → 60초로 변경 — 예전 판정은 덮음 0.23
  const b = await put([...every(NOW - 24 * H + 100_000, NOW - H, 300_000), ...every(NOW - H + 60_000, NOW - 30_000, 60_000)]);
  const rb = await stateOf(b, { sinceMs: 24 * H, intervalMs: 60_000 });
  assert.equal(rb.st.sparse, undefined, JSON.stringify(rb.st));
  assert.equal(rb.st.lateStart, undefined);
});

test('③ 진짜 공백은 sparse(정확한 몫) · 멈춘 꼬리도 · 아직 올 때가 아닌 꼬리는 아니다', async () => {
  if (!(await cdb.available())) return;
  // 24시간 창 · 300초 간격 · 가운데 10시간 공백(공백 뒤 첫 표본은 증가분이 없어 저장되지 않는다 — 다음 표본부터 300초 간격)
  const ts = [...every(NOW - 24 * H + 300_000, NOW - 14 * H, 300_000), ...every(NOW - 4 * H + 300_000, NOW - 100_000, 300_000)];
  //   행마다 span 300초(실제 저장 경로: 공백을 건넌 첫 표본은 portDelta 가 null 을 줘 저장되지 않고, 그다음 표본부터 300초)
  const c2 = await put(ts, { span: 300_000 });
  const r = await stateOf(c2, { sinceMs: 24 * H });
  assert.equal(r.st.sparse, true, JSON.stringify(r.st));
  assert.ok(r.st.cover > 0.55 && r.st.cover < 0.6, `덮음 ≈ 14/24(${r.st.cover})`);
  assert.equal(r.st.coverEstimated, undefined, '정확한 몫 — 추정이 아니다');
  // 꼬리: 마지막 표본 뒤가 마지막 간격의 1.5배 안이면 빠짐으로 세지 않는다 / 수집이 10시간 전에 멈췄으면 센다
  const d = await put(every(NOW - H + 50_000, NOW - 80_000, 85_000), { span: 85_000 });
  assert.equal((await stateOf(d, { sinceMs: H })).st.sparse, undefined);
  // 15분 주기 · 1시간 창 · 마지막 표본 20분 전(간격 15분 × 1.5 = 22.5분 안) — 다음 표본이 아직 올 때가 아니다(꼬리를 빼면 덮음 40/60 → '기간 일부' 로 잘못 말한다)
  const q = await put([NOW - 50 * 60_000, NOW - 35 * 60_000, NOW - 20 * 60_000], { span: 15 * 60_000 });
  const rq = await stateOf(q, { sinceMs: H });
  assert.equal(rq.st.sparse, undefined, JSON.stringify(rq.st));
  assert.deepEqual(C.coverOf(rq.s, { since: NOW - H, span: H }), { cover: 1, estimated: false });
  // 같은 표본인데 마지막이 25분 전이면(22.5분 넘음) 꼬리를 센다
  const q2 = await put([NOW - 55 * 60_000, NOW - 40 * 60_000, NOW - 25 * 60_000], { span: 15 * 60_000 });
  assert.ok(C.coverOf((await stateOf(q2, { sinceMs: H })).s, { since: NOW - H, span: H }).cover < 0.6);
  const e = await put(every(NOW - 24 * H + 300_000, NOW - 10 * H, 300_000), { span: 300_000 });
  const re = await stateOf(e, { sinceMs: 24 * H });
  assert.equal(re.st.sparse, true, '멈춘 꼬리는 빠짐');
  assert.equal(C.TAIL_GRACE, 1.5);
});

test('④ 칸 하나만 표본 절반에서 못 읽으면 그 칸 덮음으로 sparse', async () => {
  if (!(await cdb.available())) return;
  const p = await put(every(NOW - H + 40_000, NOW - 20_000, 85_000), { outDrop: (i) => (i % 2 ? null : 0) });
  const r = await stateOf(p, { sinceMs: H, intervalMs: 60_000 });
  assert.equal(r.st.partial, false, '받음 드롭은 모든 표본에 있어 dropN = 표본 수 — partial 은 놓친다');
  assert.equal(r.st.sparse, true, JSON.stringify(r.st));
  assert.ok(r.st.cover < 0.6);
});

test('⑤ 옛 행(span 없음)은 추정 · coverEstimated · 추정 간격도 모르면 덮음 모름', async () => {
  if (!(await cdb.available())) return;
  // 85초 간격 옛 행 · 설정 주기 60초 → 추정 간격 = max(60초, 관측 85초) — 공백이 없으면 sparse 아님(설정 주기만 쓰면 0.72)
  const a = await put(every(NOW - H + 40_000, NOW - 20_000, 85_000), { span: null });
  const ra = await stateOf(a, { sinceMs: H, intervalMs: 60_000 });
  assert.equal(ra.s.estN.outDrop, 0, '가장 이른 옛 행도 관측 간격으로 센다(나머지는 더 오래된 저장 행까지의 간격 — 반증 4회차 D6 · 5회차)');
  assert.ok(ra.s.estMs.outDrop > 0.9 * H, `옛 행 간격 추정 몫(${ra.s.estMs.outDrop})`);
  assert.equal(ra.st.coverEstimated, true, '덮음 부족이 아니어도 추정 몫이 있으면 표지(반증 5회차 E6)');
  assert.equal(ra.st.sparse, undefined, JSON.stringify(ra.st));
  // 공백이 있으면 sparse + coverEstimated
  const b = await put([...every(NOW - 24 * H + 300_000, NOW - 14 * H, 300_000), ...every(NOW - 4 * H + 300_000, NOW - 100_000, 300_000)], { span: null });
  const rb = await stateOf(b, { sinceMs: 24 * H, intervalMs: 300_000 });
  assert.equal(rb.st.sparse, true);
  assert.equal(rb.st.coverEstimated, true);
  // 반증 4회차 D6: 7일 창 · 옛 행이 주기 600초 → 60초 이력(빠진 표본 없음) — 이웃 간격으로 잘라 '덮음 부족' 으로 말하지 않는다(설정 주기 × 4 = 240초로만 자르면 49%)
  const hist = await put([...every(NOW - 7 * 24 * H + 600_000, NOW - 24 * H, 600_000), ...every(NOW - 24 * H + 60_000, NOW - 30_000, 60_000)], { span: null });
  const rh = await stateOf(hist, { sinceMs: 7 * 24 * H, intervalMs: 60_000 });
  assert.equal(rh.st.sparse, undefined, JSON.stringify(rh.st));
  // 반증 5회차 E5 · 점검 A5-1: 주기를 60초 → 600초로 늘린 뒤 — 옛 행(60초 간격)의 20분 공백은 여전히 드러난다(지금 주기를 바닥으로 쓰면 '다 덮음')
  const up = await put([...every(NOW - H + 60_000, NOW - 40 * 60_000, 60_000), ...every(NOW - 20 * 60_000, NOW - 30_000, 60_000)], { span: null });
  const rup = await stateOf(up, { sinceMs: H, intervalMs: 600_000 });
  assert.equal(rup.st.sparse, true, JSON.stringify(rup.st));
  // 반대 장면 — 60초 간격 사이 40분 공백은 이웃 간격(60초 × 3)으로 잘려 드러난다
  const hole = await put([...every(NOW - H + 60_000, NOW - 45 * 60_000, 60_000), ...every(NOW - 5 * 60_000, NOW - 30_000, 60_000)], { span: null });
  const rhole = await stateOf(hole, { sinceMs: H, intervalMs: 60_000 });
  assert.equal(rhole.st.sparse, true, JSON.stringify(rhole.st));
  assert.equal(rhole.st.coverEstimated, true);
  // 표본 하나 · 주기도 모름 → 추정 간격 없음 → 덮음 모름(sparse 를 단정하지 않는다)
  const c = await put([NOW - 10 * 60_000], { span: null });
  const rc = await stateOf(c, { sinceMs: H });
  assert.equal(rc.st.sparse, undefined);
  assert.equal(C.coverOf(rc.s, { since: NOW - H, span: H, estStep: null }), null);
  // 섞임: 새 행 + 옛 행 — 옛 몫만 추정
  const mix = { inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, covMs: { inDrop: 0.5 * H, outDrop: 0.5 * H, inErr: 0.5 * H, outErr: 0.5 * H }, estN: { inDrop: 10, outDrop: 10, inErr: 10, outErr: 10 }, newestTs: NOW, newestSpan: 60_000 };
  assert.deepEqual(C.coverOf(mix, { since: NOW - H, span: H, estStep: 180_000 }), { cover: 1, estimated: true });
  assert.deepEqual(C.coverOf(mix, { since: NOW - H, span: H, estStep: 60_000 }), { cover: 0.5 + (10 * 60_000) / H, estimated: true });
});

test('⑥ 엣지 13칸 · 중앙 정제 · 옛 엣지 12칸 · 로컬 장비 레코드', async () => {
  const owned = new Set(['cvp-x']);
  const row12 = ['cvp-x', 'SN1', 'Ethernet1', NOW, 1, 1, 1, 1, 0, 0, 0, 0];
  const b = E.sanitizeCvpBody({ rows: [[...row12, 85_000], [...row12, -1], [...row12, P.SPAN_MS_MAX + 1], [...row12, '300000'], row12] }, owned, NOW + 1000);
  assert.deepEqual(b.rows.map((r) => r.length), [13, 13, 13, 13, 12], '12칸 옛 엣지 행은 12칸 그대로');
  assert.deepEqual(b.rows.slice(0, 4).map((r) => r[12]), [85_000, null, null, 300_000], '1ms ~ 4일만 · 문자열 수치는 수로');
  if (!(await cdb.available())) return;
  // 로컬 수집(장비 레코드) → port_sample.span_ms → samplesAfter 13번째 칸
  const before = await cdb.maxRowid();
  await cdb.saveDevices({ agent: cdb.LOCAL_AGENT, cvpId: 'cvp-l', samples: true, devices: [{ key: 'SNL', ts: NOW - 60_000, hostname: 'leaf-l',
    ports: [{ name: 'Ethernet9', oper: 'up', admin: 'up', inBps: 5, outBps: 5, inUtil: 1, outUtil: 1, inErr: 0, outErr: 0, inDrop: 0, outDrop: 0, spanMs: 85_000 },
      { name: 'Ethernet10', oper: 'up', admin: 'up', inBps: 5, outBps: 5, inUtil: 1, outUtil: 1, inErr: 0, outErr: 0, inDrop: 0, outDrop: 0, spanMs: 'bad' }] }] });
  const sa = await cdb.samplesAfter(before);
  const mine = sa.rows.filter((r) => r[0] === 'cvp-l');
  assert.equal(mine.length, 2);
  assert.ok(mine.every((r) => r.length === 13));
  assert.deepEqual(mine.map((r) => [r[2], r[12]]).sort(), [['Ethernet10', null], ['Ethernet9', 85_000]]);
  // 폴러의 차이 적용이 spanMs 를 포트에 싣는다
  const { applyDeltas } = await import('../src/cvp/poller.js');
  const prev = new Map();
  const c = (n) => new Map([['Ethernet1', { inOctets: n, outOctets: n, inErrors: 0, outErrors: 0, inDiscards: 0, outDiscards: 0 }]]);
  const d1 = { key: 'K', countersAt: NOW, counters: c(1), ports: [{ name: 'Ethernet1', speedBps: 1e9 }] };
  applyDeltas('cvp-p', d1, 60_000, prev);
  assert.equal(d1.ports[0].spanMs, null);
  const d2 = { key: 'K', countersAt: NOW + 85_000, counters: c(2), ports: [{ name: 'Ethernet1', speedBps: 1e9 }] };
  applyDeltas('cvp-p', d2, 60_000, prev);
  assert.equal(d2.ports[0].spanMs, 85_000);
});

test('⑦ 반증 4회차 — 꼬리 유예는 수집 간격 기준(D7) · 엣지 지연 여유 · 끝 공백(lateEnd) · 엣지 간격은 저장 간격을 넘지 못함(B4-9) · 상한 4일', async () => {
  // D7: 마지막 표본 간격이 공백 뒤라 45분이어도 유예는 수집 간격(15분) × 1.5 — 30분 꼬리는 빠짐
  const s = { inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, covMs: { inDrop: 0.5 * H, outDrop: 0.5 * H, inErr: 0.5 * H, outErr: 0.5 * H }, estN: {}, estMs: {}, newestTs: NOW - 30 * 60_000, newestSpan: 45 * 60_000 };
  assert.equal(C.coverOf(s, { since: NOW - H, span: H, tailStep: 15 * 60_000 }).cover, 0.5, '꼬리 30분 > 22.5분 — 분모는 창 전체');
  assert.equal(C.coverOf(s, { since: NOW - H, span: H }).cover, 1, 'tailStep 이 없으면 마지막 간격(45분 × 1.5)으로');
  // 엣지 지연 여유: 꼬리 30분 · 간격 15분 — 여유 10분을 더하면 32.5분 안이라 빠짐 아님
  assert.equal(C.coverOf(s, { since: NOW - H, span: H, tailStep: 15 * 60_000, tailSlackMs: 10 * 60_000 }).cover, 1);
  // 끝 공백: 24시간 창 · 5분 간격 · 마지막 표본 5시간 전 — 덮음이 75% 를 넘어도 lateEnd
  const day = { samples: 228, dropN: 228, errN: 228, inDrop: 0, outDrop: 0, inErr: 0, outErr: 0, oldestTs: NOW - 24 * H + 300_000, newestTs: NOW - 5 * H, medStep: 300_000 };
  const le = C.portState(day, { since: NOW - 24 * H, span: 24 * H, intervalMs: 300_000 });
  assert.equal(le.lateEnd, true, JSON.stringify(le));
  assert.equal(le.newestTs, NOW - 5 * H);
  assert.equal(C.pathVerdict([{ hostname: 'x', ports: [{ port: 'E1', st: le }] }]).thin, 1, '끝 공백 0 도 기간 일부');
  assert.equal(C.portState({ ...day, newestTs: NOW - 4 * 60_000 }, { since: NOW - 24 * H, span: 24 * H, intervalMs: 300_000 }).lateEnd, undefined);
  // 엣지 포트는 전송 지연 여유만큼 넓힌다(창 10% = 6분 문턱 · 꼬리 9분 — 여유 10분이면 끝 공백 아님)
  const hr = { ...day, oldestTs: NOW - H + 60_000, newestTs: NOW - 9 * 60_000, medStep: 60_000 };
  assert.equal(C.portState(hr, { since: NOW - H, span: H }).lateEnd, true);
  assert.equal(C.portState(hr, { since: NOW - H, span: H, tailSlackMs: 10 * 60_000 }).lateEnd, undefined);
  // B4-9: 엣지가 표본마다 4일을 주장해도 더 오래된 저장 행까지의 간격을 넘지 못한다(창 안 몫의 합이 창보다 커지지 않는다)
  if (await cdb.available()) {
    const p = await put([NOW - 11 * 60_000, NOW - 10 * 60_000], { span: P.SPAN_MS_MAX });
    const r = await stateOf(p, { sinceMs: H });
    // 새 행은 더 오래된 저장 행까지(1분) · 가장 오래된 행은 창 밖 앞 행도 없어 관측 간격 × 3(3분)으로 — 4일 주장이 창을 덮지 못한다(반증 5회차 E4)
    assert.equal(r.s.covMs.outDrop, 4 * 60_000, JSON.stringify(r.s.covMs));
    // 창 밖 바로 앞 저장 행이 있으면 그 간격으로 자른다
    const p2 = await put([NOW - 3 * H, NOW - 11 * 60_000, NOW - 10 * 60_000], { span: P.SPAN_MS_MAX });
    const r2 = await stateOf(p2, { sinceMs: H });
    assert.equal(r2.s.covMs.outDrop, 50 * 60_000, '앞 행이 3시간 전 — 가장 오래된 행은 창 시작까지만');
  }
  // 상한 4일 — 수집 주기 상한(24시간) × 3 + 실행 소요도 새 표본이다(하루였을 때 '추정' 으로 떨어졌다)
  assert.equal(P.sampleSpanMs(3 * 86_400_000 + 60_000), 3 * 86_400_000 + 60_000);
  assert.equal(P.SPAN_MS_MAX, 4 * 86_400_000);
  // 데모 실시간 수집도 덮은 시간을 단다(점검 A4 관찰 — 데모 최근 행이 늘 추정이었다)
  const demo = stripComments(fs.readFileSync(new URL('../src/mock/demo/cvp.js', import.meta.url), 'utf8'));
  assert.match(demo, /for \(const d of devices\) for \(const p of Array\.isArray\(d\.ports\) \? d\.ports : \[\]\) if \(p && p\.oper === 'up'\) p\.spanMs = span;/);
});

test('반증 6회차 F6 — 창에 옛 행 하나 · 앞 저장 행이 며칠 전이면 그 며칠을 덮음으로 읽지 않는다', async () => {
  if (!(await cdb.available())) return;
  const p = await put([NOW - 6 * 24 * H, NOW - 2 * H], { span: null });   // 앞 행 6일 전 · 창(24시간) 안 옛 행 하나
  const r = await stateOf(p, { sinceMs: 24 * H, intervalMs: 300_000 });
  assert.equal(r.s.estN.outDrop, 1, '이웃 간격이 없으면 개수로만');
  assert.equal(r.st.sparse, true, JSON.stringify(r.st));
});

test('반증 7회차 G4 · 8회차 H1 — 옛 행 추정에 지금 설정 주기를 상한으로도 쓰지 않는다(주기를 줄인 뒤 정상 옛 행이 기간 일부가 됐다) · 고르게 빠진 옛 행은 타협', async () => {
  if (!(await cdb.available())) return;
  // H1: 그때 주기 10분 · 지금 1분 — 빠진 표본 없는 옛 행(7일)은 덮음(추정)이다
  const p = await put(every(NOW - 7 * 24 * H + 600_000, NOW - 60_000, 600_000), { span: null });
  const r = await stateOf(p, { sinceMs: 7 * 24 * H, intervalMs: 60_000 });
  assert.equal(r.st.sparse, undefined, JSON.stringify({ cover: r.st.cover, estMs: r.s.estMs }));
  assert.equal(r.st.coverEstimated, true);
  // G4(타협): 옛 행이 하루씩 고르게 떨어져 있으면 그때 주기를 몰라 정상 긴 주기와 가를 수 없다 — 덮음(추정)으로 읽는다(보고의 '타협한 것')
  const g4 = await put([NOW - 5 * 24 * H, NOW - 23 * H, NOW - 10 * 60_000], { span: null });
  const r4 = await stateOf(g4, { sinceMs: 24 * H, intervalMs: 300_000 });
  assert.equal(r4.st.sparse, undefined);
  assert.equal(r4.st.coverEstimated, true, '추정 표지는 단다');
  const src = stripComments(fs.readFileSync(new URL('../src/cvp/db.js', import.meta.url), 'utf8'));
  assert.ok(!/legacyMax/.test(src), '설정 주기 상한을 되살리지 않는다(H1)');
});
