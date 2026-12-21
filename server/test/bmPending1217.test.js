/**
 * 2026-12-17 — 베어메탈 사용률 11-20 세션이 남긴 의심 · 대기 정리(사용자 선택 '전부').
 *   ① 엣지 봉투 정제 의심 5건(PR #1142 '의심(세지 않음)'):
 *      a. 대상 안의 엣지 시각(license.at · hbaBasis.at)도 수신 시각으로 자르고 원본은 그 객체의 atRaw
 *      b. 수치는 십진 표기만('0x10' · '0b11' · '0o7' → null — util/decNumOrNull.js)
 *      c. 글자 목록 원소 상한 64 → 256(license.names 가 엣지 위임에서만 64자로 끊기던 것)
 *      d. 중앙이 버린 수(sanitizeUnknown · sanitizeDropped)를 엣지 표에 보인다(전체 범위만)
 *   ② 정비 창 시계 차(PR #1141 의심): 중앙 사건 시각(at · confirmedAt · endedAt · deleted.at)을 엣지 시계로 옮긴다(serverNow ↔ 요청 전후 가운데).
 *   ③ SAN 전체(san:all) 피크 합 바닥(v2.971 반증 F8)의 전용 시험(ioSeries.sanAllPeakRaw).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

process.env.DATA_SOURCE = 'live';
delete process.env.CENTRAL_URL;

const HOUR = 3_600_000; const MIN = 60_000; const DAY = 24 * HOUR;
const NOW = Math.floor(Date.now() / HOUR) * HOUR;   // 정시 경계로 고정(docs/rules/common.md)

const { decNumOrNull } = await import('../src/util/decNumOrNull.js');
const E = await import('../src/central/bmUsageEdgePull.js');
const { sanitizePerfFields } = await import('../src/central/bmPerfSanitize.js');

/* ── ① b ─────────────────────────────────────────────────────────────── */
test('①b decNumOrNull — 십진 표기만 · 16진 · 2진 · 8진 · 긴 글자는 null · 수는 그대로', () => {
  for (const v of ['0x10', '0X1f', '0b11', '0o7', ' 0x10 ', '1_000', 'Infinity', '1e400', '', '  ', 'abc', '1'.repeat(65), null, undefined, [], {}, NaN]) {
    assert.equal(decNumOrNull(v), null, JSON.stringify(v));
  }
  assert.equal(decNumOrNull('16'), 16); assert.equal(decNumOrNull(' -1.5e3 '), -1500); assert.equal(decNumOrNull('.5'), 0.5); assert.equal(decNumOrNull('5.'), 5);
  assert.equal(decNumOrNull('0'), 0, '0 은 읽은 값'); assert.equal(decNumOrNull(16), 16); assert.equal(decNumOrNull(0), 0);
  // 수정 전 판정(numOrNull)이 이 입력을 수로 바꿨다는 근거(재현)
  assert.equal(Number('0x10'), 16);
});

test('①b 봉투 — 대상 · 행 · 정지 목록 · 성능 항목의 16진 글자는 못 읽음(null) · 십진 글자는 수', () => {
  const s = E.sanitizeBmUsageSnap({ node: { agent: 'e1' }, truncated: '0x10',
    targets: [{ key: 'K', name: 'n', vcenterId: 'vcA', osMounts: '0x10', license: { count: '0b11', expired: '2' } }],
    rows: [{ key: 'K', name: 'n', cpu_pct: '0x10', mem_pct: '12.5', ts: '0x10' }],
    authStops: [{ key: 'K', attempts: '0o7', since: '5' }],
    perfThresholds: { cpu: '0x10' } }, { receivedAt: NOW });
  assert.equal(s.targets[0].osMounts, null); assert.equal(s.targets[0].license.count, null); assert.equal(s.targets[0].license.expired, 2);
  assert.equal(s.rows[0].cpu_pct, null, '예전 16'); assert.equal(s.rows[0].mem_pct, 12.5); assert.equal(s.rows[0].ts, null);
  assert.equal(s.authStops[0].attempts, null); assert.equal(s.authStops[0].since, 5);
  assert.equal(s.truncated, 0, '개수도 십진만(못 읽으면 0 — 예전 cnt 규칙)');
  // 반증 1인 지적(낮음): 같은 봉투의 하위 정제기(정비 창 · 전력 상한)도 같은 판정
  const sub = E.sanitizeBmUsageSnap({ node: { agent: 'e1' }, targets: [{ key: 'K', name: 'n', vcenterId: 'vcA' }], maint: { deployed: { n: '0x10' }, local: '0x10' }, powerCaps: [{ key: 'K', limitWatts: '0x100', at: NOW - 1 }] }, { receivedAt: NOW });
  const subJ = JSON.stringify({ maint: sub.maint, powerCaps: sub.powerCaps });
  assert.ok(!/(?:^|[^0-9])(?:16|256)(?:[^0-9]|$)/.test(subJ), `16진 글자가 16 · 256 으로 바뀌지 않는다: ${subJ}`);
  const pf = sanitizePerfFields({ perfVersion: '0x2', perfThresholds: { x: 1 } }, NOW);
  assert.equal(pf.fields.perfVersion, null, '성능 항목 정제(bmPerfSanitize)도 같은 판정');
  // 반증 1인 지적(낮음): 성능 항목의 엣지 시각(clampEdgeTs 인자)도 십진만 — '0x10' 시각은 16(1970년)이 아니라 못 읽음
  const pe = sanitizePerfFields({ perf: [{ key: 'K', ts: '0x10', osAt: '0x10' }] }, NOW);
  assert.equal(pe.fields.perf[0].ts, null, '예전 16'); assert.equal(pe.fields.perf[0].osAt, null);
});

/* ── ① a ─────────────────────────────────────────────────────────────── */
test('①a license.at · hbaBasis.at — 미래면 수신 시각으로 자르고 원본은 atRaw · 지난 시각은 그대로 · 엣지가 보낸 atRaw 는 버린다', () => {
  const fut = NOW + 5 * HOUR; const past = NOW - HOUR;
  const s = E.sanitizeBmUsageSnap({ node: { agent: 'e1' }, targets: [
    { key: 'K1', name: 'a', vcenterId: 'vcA', license: { tier: 'enterprise', at: fut, atRaw: { at: 1 } }, hbaBasis: { ports: 2, at: String(fut) } },
    { key: 'K2', name: 'b', vcenterId: 'vcA', license: { tier: 'express', at: past }, hbaBasis: { ports: 1, at: past } },
    { key: 'K3', name: 'c', vcenterId: 'vcA', license: { tier: 'unknown', at: null }, hbaBasis: { ports: 1, at: '0x10' } },
  ] }, { receivedAt: NOW });
  const [a, b, c] = s.targets;
  assert.equal(a.license.at, NOW, '예전: 미래 시각 그대로(화면이 ‘앞으로 본 값’)'); assert.deepEqual(a.license.atRaw, { at: fut }, '원본은 엣지가 보낸 atRaw 가 아니라 이 중앙이 만든 것');
  assert.equal(a.hbaBasis.at, NOW); assert.deepEqual(a.hbaBasis.atRaw, { at: fut });
  assert.equal(b.license.at, past); assert.equal(Object.hasOwn(b.license, 'atRaw'), false, '자르지 않았으면 atRaw 없음');
  assert.equal(b.hbaBasis.at, past); assert.equal(Object.hasOwn(b.hbaBasis, 'atRaw'), false);
  assert.equal(c.license.at, null); assert.equal(Object.hasOwn(c.license, 'atRaw'), false, '못 읽음(null)은 자른 것이 아니다');
  assert.equal(c.hbaBasis.at, null);
});

/* ── ① c ─────────────────────────────────────────────────────────────── */
test('①c 글자 목록 원소 — 256자까지(라이선스 이름이 64자에서 끊기지 않는다) · 원소 수 상한 32 그대로', () => {
  const long = `iDRAC9 Datacenter License ${'x'.repeat(100)}`;   // 126자
  const s = E.sanitizeBmUsageSnap({ node: { agent: 'e1' }, targets: [
    { key: 'K', name: 'n', vcenterId: 'vcA', license: { names: [long, 'y'.repeat(400)] }, missing: Array.from({ length: 40 }, (_, i) => `m${i}`) },
  ] }, { receivedAt: NOW });
  const t = s.targets[0];
  assert.equal(t.license.names[0], long, '예전 64자에서 잘림');
  assert.equal(t.license.names[1].length <= 257, true, '256자 상한(capStr 말줄임 포함)');
  assert.equal(t.missing.length, 32);
});

/* ── ① d ─────────────────────────────────────────────────────────────── */
test('①d 중앙이 버린 수 — 엣지 표 응답(전체 범위만) · 화면 문구', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/bmUsage.js', import.meta.url), 'utf8'));
  assert.match(src, /sanitized: !allowed && snap && \(snap\.sanitizeUnknown \|\| snap\.sanitizeDropped\)/, '범위 계정(allowed)에는 싣지 않는다');
  const s = E.sanitizeBmUsageSnap({ node: { agent: 'e1' }, targets: [{ key: 'K', name: 'n', vcenterId: 'vcA', future1: 1, future2: { a: 1 } }, 'x'] }, { receivedAt: NOW });
  assert.equal(s.sanitizeUnknown, 2); assert.equal(s.sanitizeDropped, 1);
});

/* ── ② ─────────────────────────────────────────────────────────────────── */
const ST = await import('../src/bmusage/maint/store.js');
const J = await import('../src/bmusage/maint/judge.js');
const SC = await import('../src/bmusage/maint/schedule.js');
const hhmm = (ms) => SC.fmtLocal('Asia/Seoul', ms).slice(11, 16);
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const TARGET = { key: 'K1', vcenterId: 'vcA' };
const daily = (at, extra = {}) => ({ id: `w-${at}`, name: 'd', reason: 'r', vcenterId: 'vcA', tz: 'Asia/Seoul', target: { kind: 'server', keys: ['K1'] },
  scopes: { exclude: true, alerts: true }, schedule: { kind: 'weekly', days: ALL_DAYS, time: hhmm(NOW - HOUR), durMin: 180 }, rev: 1, at, confirmedAt: at, ...extra });

test('② centralSkewMs — 중앙 − 엣지(요청 전후 가운데) · 작은 차 0 · 못 재면 null', () => {
  assert.equal(ST.centralSkewMs(NOW + 10 * MIN, NOW - 500, NOW + 500), 10 * MIN);
  assert.equal(ST.centralSkewMs(NOW - 10 * MIN, NOW - 500, NOW + 500), -10 * MIN);
  assert.equal(ST.centralSkewMs(NOW + 1_000, NOW - 500, NOW + 500), 0, '왕복 절반 + 2초 이하는 0(인출마다 흔들리지 않게)');
  assert.equal(ST.centralSkewMs(NOW + 2_400, NOW - 500, NOW + 500), 0); assert.equal(ST.centralSkewMs(NOW + 2_600, NOW - 500, NOW + 500), 2_600);
  assert.equal(ST.centralSkewMs(undefined, NOW, NOW + 1), null, '구버전 중앙(serverNow 없음) — 옮기지 않는다');
  assert.equal(ST.centralSkewMs(String(NOW + 10 * MIN), NOW, NOW + 1), null, '글자는 받지 않는다');
  assert.equal(ST.centralSkewMs(NOW + 2 * DAY, NOW, NOW + 1), null, '하루 넘는 차는 못 잰 것으로');
  assert.equal(ST.centralSkewMs(NOW, NOW, NOW - 1), null); assert.equal(ST.centralSkewMs(NOW, NOW, NOW + 2 * MIN), null, '왕복 60초 초과');
});

test('② 시계 차 재현 → 수정: 중앙 시계가 10분 앞이면 만든 시각이 엣지 시계로 미래 — 지난 구간 앞부분이 빠지던 것', () => {
  const skew = 10 * MIN;
  const wCentral = daily(NOW + skew);   // 중앙이 엣지 NOW 에 만든 창 — 중앙 시계로는 NOW + 10분
  const before = J.coverIntervals([wCentral], TARGET, NOW - DAY, NOW + 3 * HOUR, { scope: 'exclude' });
  assert.deepEqual(before.map((x) => [x.from, x.to]), [[NOW + skew, NOW + 2 * HOUR]], '재현: 앞 10분이 빠졌다');
  const w = ST.shiftCentralStamps(wCentral, skew, NOW + MIN);
  assert.equal(w.at, NOW); assert.equal(w.confirmedAt, NOW);
  const after = J.coverIntervals([w], TARGET, NOW - DAY, NOW + 3 * HOUR, { scope: 'exclude' });
  assert.deepEqual(after.map((x) => [x.from, x.to]), [[NOW, NOW + 2 * HOUR]], '만든 시각(엣지 시계)부터');
  // 끝내기 · 지운 시각도 같은 시계로 · 일정 · endedOccStart · 편집 기록은 그대로
  const e = ST.shiftCentralStamps({ ...wCentral, endedAt: NOW + HOUR + skew, endedOccStart: NOW - HOUR, deleted: { at: NOW + 2 * HOUR + skew, by: 'op' }, edits: [{ at: NOW + skew, by: 'op', fields: [] }] }, skew, NOW + 3 * HOUR);
  assert.equal(e.endedAt, NOW + HOUR); assert.equal(e.deleted.at, NOW + 2 * HOUR); assert.equal(e.endedOccStart, NOW - HOUR);
  assert.deepEqual(e.schedule, wCentral.schedule); assert.equal(e.edits[0].at, NOW + skew);
  // 시계 차를 못 쟀더라도 만든 시각은 엣지의 지금보다 미래로 두지 않는다
  assert.equal(ST.shiftCentralStamps(daily(NOW + HOUR), 0, NOW).at, NOW);
  assert.equal(ST.shiftCentralStamps(daily(null), skew, NOW).at, null, '모르는 만든 시각은 모르는 채로(0 이 아니다)');
});

test('② 엣지 인출 워커 — serverNow 로 잰 시계 차로 배포본(지금 창 · 지난 구간 history)의 중앙 사건 시각을 옮겨 저장한다 · 구버전 중앙은 그대로', async () => {
  ST._resetMaintStoreForTest?.();
  const W = await import('../src/agent/bmMaintPull.js');
  const skew = 10 * MIN;
  const realNow = Date.now();
  // 반증 1인 지적(중간): at 이 미래인 창만 쓰면 '미래 at → 지금' 자르기가 시계 차 없이도 단언을 통과시킨다 — 과거 시각(자르기가 끼어들지 않는 값)으로 본다.
  const live = { ...daily(realNow - HOUR + skew), id: 'mw-skewlive1', confirmedAt: realNow - 2 * HOUR + skew, endedAt: realNow - 30 * MIN + skew, endedOccStart: realNow - 2 * HOUR };
  const past = { ...daily(realNow - 3 * DAY + skew), id: 'mw-skewhist1', deleted: { at: realNow - DAY + skew, by: 'op' } };
  const body = (extra) => ({ ok: true, distribute: true, sig: 'a'.repeat(32), windows: [live], history: [past], ...extra });
  const mk = (extra) => async () => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body(extra)), json: async () => body(extra), body: null, arrayBuffer: async () => Buffer.from(JSON.stringify(body(extra))) });
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 5_000, `${msg}: ${a - b}ms`);
  const r = await W.pullBmMaintNow({ fetchImpl: mk({ serverNow: realNow + skew }) });
  assert.equal(r.ok, true, JSON.stringify(r));
  near(r.skewMs, skew, '상태에 시계 차');
  const dep = ST.loadDeployed();
  const it = dep.items.find((x) => x.id === 'mw-skewlive1');
  near(it.at, realNow - HOUR, '만든 시각'); near(it.confirmedAt, realNow - 2 * HOUR, '재확인 시각'); near(it.endedAt, realNow - 30 * MIN, '끝내기 시각');
  assert.equal(it.endedOccStart, realNow - 2 * HOUR, '일정의 발생 시작은 옮기지 않는다');
  const h = dep.history.find((x) => x.id === 'mw-skewhist1');
  assert.ok(h, '지난 구간용 창이 저장됐다');
  near(h.at, realNow - 3 * DAY, '지난 구간용 — 만든 시각'); near(h.deleted.at, realNow - DAY, '지난 구간용 — 지운 시각');
  // 같은 본문을 다시 받아도 누적해서 밀리지 않는다(매번 중앙 원문에서 옮긴다)
  await W.pullBmMaintNow({ fetchImpl: mk({ serverNow: Date.now() + skew }) });
  near(ST.loadDeployed().items.find((x) => x.id === 'mw-skewlive1').at, realNow - HOUR, '두 번째 인출 뒤에도 한 번만 옮김');
  // 구버전 중앙(serverNow 없음) — 예전 그대로(옮기지 않는다)
  const r2 = await W.pullBmMaintNow({ fetchImpl: mk({}) });
  assert.equal(r2.ok, true); assert.equal(Object.hasOwn(r2, 'skewMs'), false);
  assert.equal(ST.loadDeployed().items.find((x) => x.id === 'mw-skewlive1').at, realNow - HOUR + skew, '중앙 원문 그대로');
});

test('② 중앙 인출 응답 — serverNow(이 중앙의 지금)를 싣는다', async () => {
  const { stripComments } = await import('./_stripComments.js');
  const src = stripComments(fs.readFileSync(new URL('../src/bmusage/maint/deploy.js', import.meta.url), 'utf8'));
  assert.match(src, /return \{ distribute: true, serverNow: Date\.now\(\),/);
});

/* ── ③ ─────────────────────────────────────────────────────────────────── */
test('③ SAN 전체 피크 합 — 평균 합 아래로 내려가지 않는다 · 평균 합이 없는 칸은 null · 피크가 크면 피크 합', async () => {
  const { sanAllPeakRaw } = await import('../src/bmstor/ioSeries.js');
  const isArray = (s) => s.key.startsWith('arr');
  const agg = { buckets: [0, 1, 2, 3], series: [
    { key: 'arr1', peak: [500, null, 900, null] },
    { key: 'arr2', peak: [null, null, 800, 10] },   // 칸 0: arr2 피크 없음(부분 합 500 < 평균 합 1,000)
    { key: 'host9', peak: [99_999, 99_999, 99_999, 99_999] },   // 어레이 아닌 끝점은 더하지 않는다
  ] };
  const total = [1_000, 300, 1_200, null];
  assert.deepEqual(sanAllPeakRaw(agg, total, isArray), [1_000, 300, 1_700, null]);
  // 변이 대조: 바닥이 없으면(p 그대로) 칸 0 · 1 이 평균 합보다 작다 — 이 시험이 잡는다
  assert.notDeepEqual([500, 0, 1_700, null], sanAllPeakRaw(agg, total, isArray));
  assert.deepEqual(sanAllPeakRaw({ buckets: [0], series: [] }, [0], isArray), [0], '모두 0 이면 0(모름이 아니다)');
  assert.deepEqual(sanAllPeakRaw(null, null, isArray), []);
  // 라우트가 이 함수를 쓴다(예전 라우트 안 반복문 — 시험이 닿지 않던 자리)
  const { stripComments } = await import('./_stripComments.js');
  const src = stripComments(fs.readFileSync(new URL('../src/routes/api/bmstor.js', import.meta.url), 'utf8'));
  assert.match(src, /const peakRaw = sanAllPeakRaw\(agg, t\.total,/);
});
