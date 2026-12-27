/**
 * OS 보안 점검 — 디버깅 17회차 S 묶음(보안 서비스 통신). 반증 보고 dbg16r S.md 의 S16R-1 ~ S16R-3.
 *
 *  S16R-1 16회차의 되보내기 기억 정리(rpc.js rememberNonce — 넣은 차례의 줄 머리)는 차례가 시각과 어긋나면(시계가 뒤로 돈 뒤 — 같은 서버에서도 생김)
 *         지울 수 없는 머리(창 안 미래 · 지금 · 창 안 지난 표지)가 뒤의 지울 수 있는 표지를 막았다. 10분 역행 · 초당 약 67건에서 기억 6만(예전 고리 4만) ·
 *         30분 역행에서 8만 · 막힌 뒤 한 요청에 4만 ~ 5만 7천 건을 몰아 지움. 변이 R6(창 안 미래도 뒤로) · N6(먼 미래 문턱 두 배)은 시험을 지났다(동치 아님).
 *         이제 시각의 최소 힙 — 머리가 언제나 시각이 가장 이른 표지다. 시험: ① 10분 역행 장면 — 기억 ≤ max(2만, 지금 지울 수 없는 수)(예전 고리와 같은 상한) ·
 *         지울 수 없는 표지를 지우지 않음 · 되보내기 거부 · 몰아 지우지 않음 · Map 을 다시 돌지 않음 ② 경계 — 넣은 차례 맨 앞의 지울 수 없는 표지 다섯
 *         (창보다 1ms 먼 미래 · 창 끝 미래 · 창 안 미래 · 지금 · 정확히 5분 전)이 막지 않는다 ③ 무작위 시계 — 같은 상한 · 힙 차례.
 *  S16R-2 '지운 표지의 되보내기는 시각 검사가 거부' 는 시계가 단조일 때만 맞다 — 0.128초 역행에도 방금 지운 표지를 받는다(예전 고리와 같은 성질 · 알려진 한계를 고정).
 *  S16R-3 '수가 아닌 값은 예전에도 지운 적이 없다' 는 틀렸다 — 예전 고리는 수로 바뀌는 값을 지웠다. 지금 판은 유한한 수가 아니면 지우지 않는다(운영 Map 에는 생기지 않음).
 * 기준 시각은 실제 시각을 정시 경계로 떨어뜨려 고정한다(docs/rules/common.md).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const RPC = await import('../src/ossec/rpc.js');

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MIN = 60_000;
const SKEW = RPC.SKEW_MS;
const T0 = Math.floor(Date.now() / HOUR) * HOUR - 20 * DAY + 30 * MIN;   // 정시 경계에서 30분 떨어뜨린 고정 시각
const HIGH = 20_000;   // 정리를 시작하는 수(rpc.js SEEN_HIGH)
const LOW = 10_000;    // 줄이는 목표(rpc.js SEEN_LOW)
const TOKEN = crypto.createHash('sha256').update('ossec-dbg17s').digest('hex');

let nonceSeq = 0;
const nextNonce = () => (nonceSeq += 1).toString(16).padStart(32, '0');
const lineOf = (nonce, ts) => JSON.stringify({ v: RPC.PROTOCOL_V, body: RPC.sealBody(TOKEN, 'req', JSON.stringify({ call: 'health', args: {}, app: 't', nonce, ts })) });
const parse = (line, now, seen) => RPC.parseRequest(line, { token: TOKEN, now, seen });
const errOf = (fn) => { try { fn(); return null; } catch (e) { return e; } };
/** 지금 지울 수 없는 표지(시각 검사가 지금 통과시킬 수 있는 것 — 5분 안 · 미래)인가. rpc.js 의 지우는 조건(now - t > SKEW)의 부정. */
const undeletable = (now, t) => !(now - t > SKEW);
const countUndeletable = (seen, now) => { let c = 0; for (const t of seen.values()) if (undeletable(now, t)) c += 1; return c; };

/** 예전 고리(31ffe512a ~ 1e53a4134 rpc.js) — 대조 판. 바꾸지 말 것. */
function oldRemember(seen, nonce, ts, now) {
  seen.set(nonce, ts);
  if (seen.size > 20_000) for (const [k, t] of seen) { if (now - t > SKEW) seen.delete(k); if (seen.size <= 10_000) break; }
}
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** 일을 세는 Map — walks: Map 을 처음부터 돈 수 · gets: 표지 하나를 들여다본 수(정리가 힙 머리에서 본 표지마다 한 번). */
class CountingMap extends Map {
  constructor() { super(); this.walks = 0; this.gets = 0; }
  [Symbol.iterator]() { this.walks += 1; return super[Symbol.iterator](); }
  entries() { this.walks += 1; return super.entries(); }
  keys() { this.walks += 1; return super.keys(); }
  values() { this.walks += 1; return super.values(); }
  forEach(...a) { this.walks += 1; return super.forEach(...a); }
  get(k) { this.gets += 1; return super.get(k); }
}
const valuesOf = (m) => Map.prototype.values.call(m);

/* ═════════ S16R-1 ① 시계 10분 역행 ═════════ */
test('S16R-1 ① 시계가 10분 뒤로 돈 뒤(초당 약 67건) — 기억은 언제나 max(2만, 지금 지울 수 없는 수) 이하(예전 고리와 같은 4만 · 16회차 줄 판 6만) · 지울 수 없는 표지를 지우지 않음 · 되보내기 거부 · 한 요청에 몰아 지우지 않음 · Map 을 다시 돌지 않음', () => {
  const seen = new CountingMap();
  const r = rng(1717);
  const GAP = 15;
  let now = T0; let calls = 0; let maxSize = 0; let maxDrop = 0; let checks = 0; let replays = 0;
  const acc = [];   // [nonce, ts, line, 역행 뒤인가]
  const send = (after) => {
    const n = nextNonce(); const ts = now - 3; const l = lineOf(n, ts);
    const before = seen.size;
    parse(l, now, seen); calls += 1;
    maxDrop = Math.max(maxDrop, before + 1 - seen.size); maxSize = Math.max(maxSize, seen.size);
    acc.push([n, ts, l, after]);
  };
  for (let i = 0; i < 21_000; i++) { now += GAP; send(false); }
  // 역행 전에 지운 표지는 되보내기 확인에서 뺀다 — 시계가 뒤로 돌면 받아들여질 수 있다(S16R-2 · 예전 고리와 같은 알려진 한계)
  const keptAtStep = new Set(acc.filter(([n]) => seen.has(n)).map(([n]) => n));
  now -= 10 * MIN;   // NTP 계단 · 관리자 조정 — 그 전에 받은 표지 2만은 5 ~ 10분 미래(창보다 먼 미래 → 창 안 미래 → 창 안 지난 표지)
  for (let i = 0; i < 48_000; i++) {
    now += GAP; send(true);
    if (i % 7 === 3) {
      const [n, ts, l, after] = acc[Math.floor(r() * acc.length)];
      if (after || keptAtStep.has(n)) {
        const g0 = seen.gets;
        const e = errOf(() => parse(l, now, seen));
        assert.equal(e?.code, 'unauthorized', `요청 ${i} — 받은 줄을 다시 보내면 거부`);
        if (Math.abs(now - ts) <= SKEW) { assert.match(e.message, /되보내기/, `요청 ${i} — 창 안이면 기억이 거부`); replays += 1; }
        assert.equal(seen.gets, g0, '거부한 되보내기는 정리를 돌리지 않는다');
      }
    }
    if (i % 600 === 0) {
      checks += 1;
      for (const [n, ts, , after] of acc) if (undeletable(now, ts) && (after || keptAtStep.has(n))) assert.ok(seen.has(n), `요청 ${i} — 지울 수 없는 표지 ${n} 를 지웠다`);
      const kc = countUndeletable({ values: () => valuesOf(seen) }, now);
      assert.ok(seen.size <= Math.max(HIGH, kc), `요청 ${i} — 기억 ${seen.size} > max(2만, 지금 지울 수 없는 ${kc})`);
    }
  }
  assert.ok(checks >= 80 && replays > 1_000, `확인 ${checks} · 창 안 되보내기 ${replays}`);
  assert.ok(maxSize <= 40_001, `최대 기억 ${maxSize} — 역행 전 2만 + 5분치 2만(예전 고리 4만 · 16회차 줄 판 6만)`);
  assert.ok(maxSize > 39_000, `장면이 상한에 닿았다(${maxSize})`);
  assert.ok(maxDrop <= 4, `한 요청에 지운 수 최대 ${maxDrop} — 막힘이 없으면 요청마다 1 ~ 2개(16회차 줄 판은 막힌 뒤 한 요청에 4만)`);
  assert.equal(seen.walks, 1, `Map 을 처음부터 돈 것은 첫 요청(빈 Map 싣기) 한 번뿐(${seen.walks})`);
  assert.ok(seen.gets <= 2 * calls, `힙 머리에서 본 표지 ${seen.gets} ≤ 요청 ${calls} × 2(지운 수 + 멈춘 머리 하나)`);
  const st = RPC._seenStatsForTest(seen);
  assert.equal(st.queued, seen.size, `힙 ${st.queued} = 기억 ${seen.size}`);
  assert.equal(st.ordered, true, '힙 차례(부모 시각 ≤ 자식 시각)');
});

/* ═════════ S16R-1 ② 경계 ═════════ */
test('S16R-1 ② 경계 — 넣은 차례 맨 앞의 지울 수 없는 표지 다섯(창보다 1ms 먼 미래 · 창 끝 미래 · 창 안 미래 · 지금 · 정확히 5분 전)이 뒤의 지울 수 있는 표지를 막지 않는다 · 5분 + 1ms 지난 표지는 모두 지우고 정확히 5분 된 표지는 남긴다', () => {
  const seen = new Map(); const X = T0;
  /** ts 시각의 표지를 그 시각의 시계로 받는다(시각 검사 통과 — 시계가 앞뒤로 움직인 셈). */
  const put = (ts) => { const n = nextNonce(); parse(lineOf(n, ts), ts, seen); return n; };
  const edge = { '창보다 1ms 먼 미래': put(X + SKEW + 1), '창 끝 미래': put(X + SKEW), '창 안 미래': put(X + 1), '지금': put(X), '정확히 5분 전': put(X - SKEW) };
  const fresh = []; for (let i = 0; i < 10_500; i++) fresh.push(put(X - SKEW + 1 + (i % 1_000)));   // 창 안 지난 표지(지울 수 없음 · 1만보다 많게)
  const stale = []; for (let i = 0; i < 9_600; i++) stale.push(put(X - SKEW - 1 - i));          // 지금(X) 기준 5분 + 1ms 이상 지남
  assert.equal(seen.size, 20_105, '넣는 동안에는 지울 것이 없다(그때 시계 기준으로는 모두 창 안)');
  const last = put(X);   // 20,106 → 정리
  for (const [name, n] of Object.entries(edge)) assert.ok(seen.has(n), `${name} — 지울 수 없어 남는다`);
  assert.equal(fresh.filter((n) => seen.has(n)).length, fresh.length, '창 안 지난 표지는 남는다');
  assert.equal(stale.filter((n) => seen.has(n)).length, 0, '5분 + 1ms 지난 표지는 한 요청에 모두 지운다(맨 앞의 지울 수 없는 표지에 막히지 않음 — 16회차 줄 판은 0건 지움)');
  assert.ok(seen.has(last));
  assert.equal(seen.size, 5 + 10_500 + 1, '지울 수 없는 표지만 남는다(1만보다 많아도 — 예전 고리와 같은 크기)');
  // 되보내기: 다섯 모두 지금(X) 시각 검사에서 — 창 안 넷은 기억이 거부 · 창보다 먼 미래는 시각 검사가 거부(시계가 따라오면 기억이 거부)
  const e1 = errOf(() => parse(lineOf(edge['창 끝 미래'], X + SKEW), X, seen));
  assert.equal(e1?.code, 'unauthorized'); assert.match(e1.message, /되보내기/);
  const e2 = errOf(() => parse(lineOf(edge['창보다 1ms 먼 미래'], X + SKEW + 1), X + 1, seen));
  assert.equal(e2?.code, 'unauthorized'); assert.match(e2.message, /되보내기/, '1ms 뒤 창 안으로 들어온 먼 미래 표지 — 기억이 거부');
});

/* ═════════ S16R-1 ③ 무작위 시계 ═════════ */
test('S16R-1 ③ 무작위(시드 셋 — 시계가 앞뒤로 크게 흔들림 · 표지 시각은 창 안 어디든) — 정리 뒤 기억 ≤ max(2만, 지금 지울 수 없는 수) · 지울 수 없는 표지는 하나도 지우지 않음 · 힙 차례 · Map 을 다시 돌지 않음', () => {
  for (const seed of [3, 777, 50021]) {
    const r = rng(seed);
    const seen = new CountingMap(); const acc = [];
    let now = T0; let jumps = 0; let sinceJump = 0;
    for (let i = 0; i < 40_000; i++) {
      now += Math.floor(r() * 25);
      if (r() < 0.0004) { now += (r() < 0.5 ? -1 : 1) * Math.floor(r() * 3 * SKEW); jumps += 1; sinceJump = acc.length; }
      const ts = now + Math.floor((r() * 2 - 1) * SKEW);
      const n = nextNonce();
      parse(lineOf(n, ts), now, seen);
      acc.push([n, ts]);
      if (i % 2_000 === 1_999) {
        const kc = countUndeletable({ values: () => valuesOf(seen) }, now);
        assert.ok(seen.size <= Math.max(HIGH, kc), `시드 ${seed} 요청 ${i} — 기억 ${seen.size} > max(2만, 지울 수 없는 ${kc})`);
        const st = RPC._seenStatsForTest(seen);
        assert.equal(st.ordered, true, `시드 ${seed} 요청 ${i} — 힙 차례`);
        assert.equal(st.queued, seen.size, `시드 ${seed} 요청 ${i} — 힙 ${st.queued} = 기억 ${seen.size}`);
        // 지울 수 없는 표지는 남는다 — 마지막 흔들림 뒤에 받은 표지만 본다(그 전 시계로 지운 표지는 지금 창 안일 수 있다 — S16R-2 · 알려진 한계)
        for (let j = sinceJump; j < acc.length; j++) if (undeletable(now, acc[j][1])) assert.ok(seen.has(acc[j][0]), `시드 ${seed} 요청 ${i} — 지울 수 없는 표지 ${acc[j][0]} 를 지웠다`);
      }
    }
    assert.ok(jumps >= 3, `시드 ${seed} — 흔들림 ${jumps}`);
    assert.ok(acc.length - seen.size > 5_000, `시드 ${seed} — 정리가 지운 표지 ${acc.length - seen.size}`);
    assert.equal(seen.walks, 1, `시드 ${seed} — Map 을 다시 돌지 않는다(${seen.walks})`);
  }
});

/* ═════════ S16R-1 ④ 부르는 쪽이 고친 · 지운 표지 ═════════ */
test('S16R-1 ④ 부르는 쪽이 고치거나 지운 표지(힙에 낡은 칸) — 힙 머리에 와도 멈추지 않고 버린다 · 새 시각으로 고친 표지는 지우지 않는다 · 낡은 칸은 힙에 남지 않는다', () => {
  const seen = new Map();
  const old = [];   // 시각이 이른 차례(old[0] 이 가장 이름) — 힙 머리에 먼저 온다
  for (let i = 0; i < 6_000; i++) { const ts = T0 - SKEW - 1 - (6_000 - i); const n = nextNonce(); parse(lineOf(n, ts), ts, seen); old.push(n); }
  for (let i = 0; i < 1_000; i++) seen.delete(old[i]);   // 가장 이른 1,000 은 부르는 쪽이 지움(힙에는 낡은 칸)
  seen.set(old[1_000], T0);                              // 그다음 하나는 새 시각으로 고침(힙의 값은 옛 시각 — 지울 수 있어 보인다)
  for (let i = 0; i < 15_001; i++) parse(lineOf(nextNonce(), T0), T0, seen);   // 5,000 + 15,001 = 20,001 → 정리
  assert.ok(seen.has(old[1_000]), '새 시각으로 고친 표지는 남는다(힙의 옛 값으로 지우지 않음)');
  assert.equal(old.slice(1_001).filter((n) => seen.has(n)).length, 0, '낡은 칸 1,001 개에서 멈추지 않고 뒤의 5분 지난 표지 4,999 를 지운다');
  assert.equal(seen.size, 15_002);
  const st = RPC._seenStatsForTest(seen);
  assert.equal(st.queued, seen.size - 1, '낡은 칸은 모두 빠졌다 · 고친 표지의 새 값은 힙에 없다(그 표지는 지우지 않음)');
  assert.equal(st.ordered, true);
});

/* ═════════ S16R-2 알려진 한계 ═════════ */
test('S16R-2 알려진 한계(예전 고리와 같은 성질 — dbg16r S f4 재현) — 지운 표지의 되보내기를 시각 검사가 거부하는 것은 시계가 뒤로 돌지 않을 때뿐: 초당 약 67건에서 시계가 0.128초 뒤로 돌면 지울 때 나이가 (5분, 5분 + 0.128초] 이던 표지만 받아들여진다 · 단조면 0', () => {
  for (const back of [0, 128]) {
    const seen = new Map(); let now = T0; const lines = [];
    for (let i = 0; i < 28_000; i++) {
      now += 15; const ts = now - 2; const n = nextNonce(); const l = lineOf(n, ts);
      parse(l, now, seen); lines.push([n, ts, l]);
    }
    const last = now; const at = now - back;
    const accAges = [];
    for (const [, ts, l] of lines) {
      const e = errOf(() => parse(l, at, seen));
      if (!e) accAges.push(last - ts); else assert.equal(e.code, 'unauthorized');
    }
    if (back === 0) assert.equal(accAges.length, 0, '시계가 단조면 지운 표지의 되보내기는 모두 시각 검사가 거부한다');
    else {
      assert.ok(accAges.length >= 5 && accAges.length <= Math.ceil(back / 15) + 1, `0.128초 역행 — 받아들인 되보내기 ${accAges.length}건(약 ${back}/15)`);
      for (const age of accAges) assert.ok(age > SKEW && age <= SKEW + back, `받아들인 표지는 지울 때 나이 (5분, 5분 + ${back}ms] — ${age}`);
    }
  }
});

/* ═════════ S16R-3 유한한 수가 아닌 값 ═════════ */
test('S16R-3 미리 든 값이 유한한 수가 아니면(null · Date · 글자 수 · true · ±Infinity · NaN · 글자 · undefined · 객체) 지우지 않고 뒤의 정리를 막지도 않는다 — 예전 고리는 수로 바뀌는 값(null · Date · 글자 수 · true · -Infinity)은 지웠다(운영 Map 에는 생기지 않는 값)', () => {
  const kinds = {
    null: () => null, Date: () => new Date(T0 - 2 * SKEW), "'1000'": () => '1000', true: () => true, '-Infinity': () => -Infinity,
    Infinity: () => Infinity, NaN: () => NaN, "'x'": () => 'x', undefined: () => undefined, '{}': () => ({}),
  };
  const oldDeletes = new Set(['null', 'Date', "'1000'", 'true', '-Infinity']);
  for (const [name, mk] of Object.entries(kinds)) {
    const seen = new Map(); const oracle = new Map(); const odd = []; const stale = [];
    for (let i = 0; i < 2_000; i++) { const k = nextNonce(); odd.push(k); seen.set(k, mk()); oracle.set(k, mk()); }
    for (let i = 0; i < 4_000; i++) { const k = nextNonce(); stale.push(k); seen.set(k, T0 - SKEW - 1 - i); oracle.set(k, T0 - SKEW - 1 - i); }
    for (let i = 0; i < 15_000; i++) { const k = nextNonce(); seen.set(k, T0); oracle.set(k, T0); }
    const n = nextNonce(); parse(lineOf(n, T0), T0, seen); oldRemember(oracle, n, T0, T0);   // 21,001 → 정리
    assert.equal(odd.filter((k) => seen.has(k)).length, 2_000, `${name} — 지금 판은 지우지 않는다`);
    assert.equal(stale.filter((k) => seen.has(k)).length, 0, `${name} — 뒤의 5분 지난 표지는 지운다(막지 않음)`);
    assert.equal(odd.filter((k) => oracle.has(k)).length, oldDeletes.has(name) ? 0 : 2_000, `${name} — 예전 고리는 ${oldDeletes.has(name) ? '지웠다' : '남겼다'}`);
    assert.equal(RPC._seenStatsForTest(seen).queued, seen.size - 2_000, `${name} — 힙에는 유한한 수만`);
  }
  // 힙 끝 칸 — 기억의 거의 전부가 유한한 수가 아닌 값이면 힙이 두 칸에서 한 칸으로 줄어드는 길을 지난다(마지막 칸을 머리에 놓아야 한다)
  const seen = new Map();
  for (let i = 0; i < 19_998; i++) seen.set(nextNonce(), 'x');
  const s1 = nextNonce(); const s2 = nextNonce(); seen.set(s1, T0 - SKEW - 2); seen.set(s2, T0 - SKEW - 1);
  const last = nextNonce(); parse(lineOf(last, T0), T0, seen);   // 20,001 → 5분 지난 둘을 지움
  assert.ok(!seen.has(s1) && !seen.has(s2) && seen.has(last));
  const st = RPC._seenStatsForTest(seen);
  assert.equal(st.queued, 1, '힙에는 방금 받은 표지 하나(잃지 않음)');
  const t1 = T0 + SKEW + 1;   // 그 표지도 5분이 지난 뒤 — 둘을 더 받아 2만을 넘기면 지운다
  const a1 = nextNonce(); parse(lineOf(a1, t1), t1, seen);
  const a2 = nextNonce(); parse(lineOf(a2, t1), t1, seen);
  assert.ok(!seen.has(last), '힙에 남은 표지는 때가 되면 지운다');
  assert.ok(seen.has(a1) && seen.has(a2));
  assert.equal(RPC._seenStatsForTest(seen).queued, 2);
});
