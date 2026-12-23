/**
 * OS 보안 점검 — 디버깅 16회차 S 묶음(보안 서비스 통신). 반증 보고 dbg14 S.md 의 S14-1 · S14-2.
 *
 *  S14-1 되보내기 표지 기억(rpc.js parseRequest 의 seen — service/main.js 가 넘기는 Map)이 5분 안 요청 2만을 넘으면 **요청마다 Map 전체를 훑었다**
 *        (지울 것이 없으면 끝날 조건이 없었다 — 3만 요청 뒤 요청당 서비스 CPU 약 1ms · 7만 뒤 3.7ms). 16회차는 넣은 차례의 줄 머리에서 봤고, 17회차(S16R-1 — 시계가 뒤로 돌면
 *        지울 수 없는 머리가 뒤를 막아 기억이 예전 고리의 두 배)부터 요청 시각의 최소 힙 머리에서 본다(rememberNonce — 시계 역행 장면은 ossecDbg17S).
 *        시험: ① 요청 하나의 일이 기억 크기와 무관(Map 을 다시 돌지 않음 — 결정적으로 세기 + 시간 비율) ② 뜻은 예전 그대로 — 단조 시각이면 예전 고리와 **같은 표지**를 남긴다
 *        (2만을 넘으면 5분 지난 것만 1만까지) ③ 시각이 창 안에서 흔들려도 5분 안 표지는 하나도 지우지 않는다 · 되보내기는 언제나 거부 · 기억은 2만 이하이거나 최근 10분에 받은 수 이하
 *        ④ 경계 — 정확히 5분 된 표지는 남는다(시각 검사가 아직 통과시키는 마지막 ms) ⑤ 시계가 뒤로 크게 돌아 '창보다 먼 미래' 가 된 표지는 남기되 정리를 막지 않는다
 *        ⑥ 부르는 쪽이 미리 넣은 표지(유한한 수가 아닌 값 포함) · 따로 고친 표지.
 *  S14-2 13회차 새 코드에서 살아남은 변이 셋 — M7 설정 기억 열쇠가 rev(원문 대신) · M9 설정 행이 없을 때 앞 기억 · M16 주기 회차의 retryStopped 를 서비스가 다시 정함.
 * 기준 시각은 실제 시각을 정시 경계로 떨어뜨려 고정한다(docs/rules/common.md).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const RPC = await import('../src/ossec/rpc.js');
const HND = await import('../src/ossec/service/handlers.js');
const { openOssecDb, openOssecReadDb } = await import('../src/ossec/service/db.js');

const HOUR = 3_600_000;
const DAY = 86_400_000;
const MIN = 60_000;
const SKEW = RPC.SKEW_MS;
const T0 = Math.floor(Date.now() / HOUR) * HOUR - 30 * DAY + 30 * MIN;   // 정시 경계에서 30분 떨어뜨린 고정 시각
const HIGH = 20_000;   // 정리를 시작하는 수(rpc.js SEEN_HIGH — 예전 그대로)
const LOW = 10_000;    // 줄이는 목표(rpc.js SEEN_LOW)
const TOKEN = crypto.createHash('sha256').update('ossec-dbg16s').digest('hex');
const tmps = [];
const mkTmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ossec-dbg16s-')); tmps.push(d); return d; };
test.after(() => { for (const d of tmps) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } } });

let nonceSeq = 0;
const nextNonce = () => (nonceSeq += 1).toString(16).padStart(32, '0');
/** 봉인한 요청 한 줄(health) — 표지 · 시각을 정해서. */
const lineOf = (nonce, ts) => JSON.stringify({ v: RPC.PROTOCOL_V, body: RPC.sealBody(TOKEN, 'req', JSON.stringify({ call: 'health', args: {}, app: 't', nonce, ts })) });
const parse = (line, now, seen) => RPC.parseRequest(line, { token: TOKEN, now, seen });
const errOf = (fn) => { try { fn(); return null; } catch (e) { return e; } };

/** 예전 고리(31ffe512a ~ 1e53a4134 rpc.js) — 단조 시각에서 같은 표지를 남기는지 견줄 대조 판. 바꾸지 말 것. */
function oldRemember(seen, nonce, ts, now) {
  seen.set(nonce, ts);
  if (seen.size > 20_000) for (const [k, t] of seen) { if (now - t > SKEW) seen.delete(k); if (seen.size <= 10_000) break; }
}
/** 시드 고정 난수(mulberry32). */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/**
 * 일을 세는 Map — walks: Map 을 처음부터 돈 수(반복자) · gets: 표지 하나를 들여다본 수(정리 고리가 줄 머리에서 본 표지마다 한 번 — 요청 하나의 일).
 * parseRequest 의 되보내기 확인은 has 라 세지 않는다.
 */
class CountingMap extends Map {
  constructor() { super(); this.walks = 0; this.gets = 0; }
  [Symbol.iterator]() { this.walks += 1; return super[Symbol.iterator](); }
  entries() { this.walks += 1; return super.entries(); }
  keys() { this.walks += 1; return super.keys(); }
  values() { this.walks += 1; return super.values(); }
  forEach(...a) { this.walks += 1; return super.forEach(...a); }
  get(k) { this.gets += 1; return super.get(k); }
}

/* ═════════ S14-1 ① 요청 하나의 일 — 기억 크기와 무관 ═════════ */
test('S14-1 ① 5분 안 표지가 2만을 넘어도 요청마다 Map 을 다시 돌지 않는다(결정적으로 셈 — 미리 든 표지를 줄에 싣는 첫 요청 한 번뿐)', () => {
  const seen = new CountingMap();
  for (let i = 0; i < 30_000; i++) Map.prototype.set.call(seen, nextNonce(), T0);   // 모두 5분 안
  parse(lineOf(nextNonce(), T0), T0, seen);
  assert.equal(seen.walks, 1, '첫 요청은 미리 든 표지를 줄에 싣느라 한 번 돈다');
  const g0 = seen.gets;
  for (let i = 0; i < 400; i++) parse(lineOf(nextNonce(), T0 + i), T0 + i, seen);
  assert.equal(seen.walks, 1, `2만을 넘은 뒤 400 요청 — Map 을 다시 돌지 않는다(예전: 요청마다 전체 · ${seen.walks})`);
  assert.ok(seen.gets - g0 <= 400, `요청마다 힙 머리 하나만 본다(지울 것이 없으면) — ${seen.gets - g0}`);
  assert.equal(seen.size, 30_401, '5분 안 표지는 하나도 지우지 않는다');
});

test('S14-1 ① 시간 비율 — 5분 안 표지 20만에서 요청 하나의 검사 시간이 1천일 때의 몇 배 안(예전 약 300배)', () => {
  const perReq = (pre) => {
    const seen = new Map();
    for (let i = 0; i < pre; i++) seen.set(nextNonce(), T0);
    parse(lineOf(nextNonce(), T0), T0, seen);   // 줄 만들기(한 번)는 빼고 잰다
    let best = Infinity;
    for (let round = 0; round < 5; round++) {
      const lines = Array.from({ length: 200 }, () => lineOf(nextNonce(), T0));
      const a = performance.now();
      for (const l of lines) parse(l, T0, seen);
      best = Math.min(best, (performance.now() - a) / lines.length);
    }
    return best;
  };
  perReq(1_000);   // 데우기(JIT)
  const small = perReq(1_000); const big = perReq(200_000);
  assert.ok(big < small * 4, `20만 ${big.toFixed(4)}ms · 1천 ${small.toFixed(4)}ms — 비율 ${(big / small).toFixed(1)}(예전 약 300)`);
});

/* ═════════ S14-1 ② 뜻은 그대로 — 단조 시각이면 예전 고리와 같은 표지 ═════════ */
test('S14-1 ② 단조 시각(표지 시각 = 받은 시각)이면 예전 고리와 매 요청 같은 크기 · 같은 표지 — 2만을 넘으면 5분 지난 것만 1만까지 · 2만 이하면 지우지 않는다', () => {
  const seen = new Map(); const oracle = new Map();
  let now = T0; const sent = [];
  let pruned = 0;
  // 50,000 × 25ms ≈ 21분 — 5분 창(약 1만 2천 건)을 여러 번 넘어 정리가 네 번 돈다(2만 · 2만 8천 · 3만 6천 · 4만 4천 번째). 정리 사이에 힙이 줄고 다시 자라는 동안
  // 차례가 어긋나면(한 칸을 잃거나 내리기가 틀리면) 크기 · 표지가 예전 고리와 달라진다 — 그것을 이 대조가 본다
  for (let i = 0; i < 50_000; i++) {
    now += 25;
    const n = nextNonce(); const l = lineOf(n, now);
    const before = seen.size;
    parse(l, now, seen); oldRemember(oracle, n, now, now);
    if (seen.size < before) pruned += 1;
    assert.equal(seen.size, oracle.size, `요청 ${i} — 크기가 예전 고리와 같다`);
    if (i % 4_000 === 3_999) assert.deepEqual([...seen.keys()], [...oracle.keys()], `요청 ${i} — 남은 표지가 예전 고리와 같다`);
    if (i % 97 === 0) sent.push([l, now]);
  }
  assert.equal(pruned, 4, `정리가 네 번 돌았다(${pruned})`);
  assert.ok(seen.size <= HIGH + 1);
  // 힙은 Map 과 어긋나지 않고(힙에 든 표지 = 기억) 차례를 지킨다(부모 시각 ≤ 자식 시각)
  const st = RPC._seenStatsForTest(seen);
  assert.equal(st.queued, seen.size, `힙에 든 표지 ${st.queued} = 기억 ${seen.size}`);
  assert.equal(st.ordered, true, '힙 차례');
  // 보낸 줄을 다시 보내면 — 5분 안이면 '되보내기', 5분 밖이면 시각 검사가 거부(어느 쪽이든 unauthorized)
  let replayHit = 0;
  for (const [l, ts] of sent) {
    const e = errOf(() => parse(l, now, seen));
    assert.equal(e?.code, 'unauthorized', '보낸 줄을 다시 보내면 거부');
    if (now - ts <= SKEW) { assert.match(e.message, /되보내기/); replayHit += 1; }
  }
  assert.ok(replayHit > 10, `5분 안 되보내기를 기억으로 거부한 수 ${replayHit}`);
});

/* ═════════ S14-1 ③ 무작위 — 차례가 어긋난 표지 ═════════ */
test('S14-1 ③ 무작위(시드 셋) — 표지 시각이 창 안에서 흔들려도 5분 안 표지는 하나도 지우지 않는다 · 되보내기는 언제나 거부 · 기억은 2만 이하이거나 최근 10분에 받은 수 이하', () => {
  for (const seed of [11, 4242, 90001]) {
    const r = rng(seed);
    const seen = new Map(); const acc = [];   // [nonce, ts, 받은 시각, line]
    let now = T0;
    for (let i = 0; i < 24_000; i++) {
      now += Math.floor(r() * 60);
      const ts = now + Math.floor((r() * 2 - 1) * SKEW);   // 창 안 어디든(앞뒤 5분)
      const n = nextNonce(); const l = lineOf(n, ts);
      parse(l, now, seen);
      acc.push([n, ts, now, i % 50 === 0 ? l : null]);
      if (i % 50 === 25) {
        const pick = acc[Math.floor(r() * acc.length / 50) * 50];
        const e = errOf(() => parse(pick[3], now, seen));
        assert.equal(e?.code, 'unauthorized', `시드 ${seed} 요청 ${i} — 되보내기는 거부`);
      }
      if (i % 2_000 === 1_999 || i === 23_999) {
        for (const [k, t] of acc) if (Math.abs(now - t) <= SKEW) assert.ok(seen.has(k), `시드 ${seed} 요청 ${i} — 5분 안 표지 ${k} 를 지웠다`);
        const recent = acc.reduce((c, x) => c + (now - x[2] <= 2 * SKEW ? 1 : 0), 0);
        assert.ok(seen.size <= HIGH || seen.size <= recent, `시드 ${seed} 요청 ${i} — 기억 ${seen.size} · 최근 10분 ${recent}`);
      }
    }
    assert.ok(seen.size < acc.length, `시드 ${seed} — 정리가 돌았다(${seen.size} < ${acc.length})`);
    const st = RPC._seenStatsForTest(seen);
    assert.equal(st.queued, seen.size, `시드 ${seed} — 힙 ${st.queued} = 기억 ${seen.size}`);
    assert.equal(st.ordered, true, `시드 ${seed} — 힙 차례`);
  }
});

/* ═════════ S14-1 ④ 경계 ═════════ */
test('S14-1 ④ 경계 — 정확히 5분 된 표지는 지우지 않는다(그 ms 에는 시각 검사가 아직 통과시킨다) · 1ms 뒤에는 지운다(되보내기는 시각 검사가 거부)', () => {
  const seen = new Map();
  const first = lineOf(nextNonce(), T0);
  parse(first, T0, seen);
  for (let i = 0; i < HIGH; i++) parse(lineOf(nextNonce(), T0), T0, seen);
  assert.equal(seen.size, HIGH + 1);
  const t1 = T0 + SKEW;
  parse(lineOf(nextNonce(), t1), t1, seen);
  assert.equal(seen.size, HIGH + 2, '정확히 5분 — 하나도 지우지 않는다');
  const e1 = errOf(() => parse(first, t1, seen));
  assert.equal(e1?.code, 'unauthorized'); assert.match(e1.message, /되보내기/, '그 ms 의 되보내기는 기억이 거부한다(시각 검사는 통과)');
  const t2 = T0 + SKEW + 1;
  parse(lineOf(nextNonce(), t2), t2, seen);
  assert.equal(seen.size, LOW, '1ms 뒤 — 5분 지난 것을 1만까지');
  const e2 = errOf(() => parse(first, t2, seen));
  assert.equal(e2?.code, 'unauthorized'); assert.match(e2.message, /허용 폭/, '지운 표지의 되보내기는 시각 검사가 거부');
});

/* ═════════ S14-1 ⑤ 시계가 뒤로 ═════════ */
test('S14-1 ⑤ 시계가 뒤로 크게 돌면 — 그 전에 받은 표지(창보다 먼 미래)는 남기고(되보내기 거부) 정리를 막지 않는다(뒤의 지난 표지는 지운다)', () => {
  const seen = new Map(); const oracle = new Map();
  const tf = T0 + HOUR;
  const future = [];
  for (let i = 0; i < 100; i++) { const n = nextNonce(); const l = lineOf(n, tf); parse(l, tf, seen); oldRemember(oracle, n, tf, tf); future.push([n, l]); }
  // 시계가 한 시간 넘게 뒤로 — 그 뒤 받은 2만 1천 건(곧 5분이 지난다)
  let now = T0 - 6 * MIN;
  for (let i = 0; i < 21_000; i++) { now += 1; const n = nextNonce(); parse(lineOf(n, now), now, seen); oldRemember(oracle, n, now, now); }
  assert.ok(seen.size > HIGH);
  now = T0 + MIN;   // 2만 1천 건은 이제 5분 밖 · 앞의 100 건은 여전히 창보다 먼 미래(지울 수 없다)
  let calls = 0;
  while (seen.size > LOW + 50 && calls < 200) { calls += 1; now += 1; const n = nextNonce(); parse(lineOf(n, now), now, seen); oldRemember(oracle, n, now, now); }
  assert.ok(seen.size <= LOW + 50, `정리를 막지 않는다 — ${calls} 요청 뒤 기억 ${seen.size}(예전 고리 ${oracle.size})`);
  assert.ok(calls <= 20, `먼 미래 표지 100 은 힙 아래에 있어 머리에 오지 않는다 — ${calls} 요청`);
  for (const [n] of future) { assert.ok(seen.has(n), '먼 미래 표지는 남는다'); assert.ok(oracle.has(n), '예전 고리도 남겼다'); }
  // 시계가 그 시각 가까이 오면 그 줄은 시각 검사를 통과한다 — 기억이 거부해야 한다
  const e = errOf(() => parse(future[0][1], tf - 4 * MIN, seen));
  assert.equal(e?.code, 'unauthorized'); assert.match(e.message, /되보내기/);
});

test('S14-1 ⑤ 먼 미래 표지가 2만을 넘어도(시계가 뒤로 돈 직후 · 높은 요청률) 요청 하나의 일은 작다 — 힙 머리(가장 이른 시각) 하나만 보고 멈춘다', () => {
  const seen = new CountingMap();
  const tf = T0 + HOUR;
  for (let i = 0; i < 25_000; i++) parse(lineOf(nextNonce(), tf), tf, seen);
  let now = T0;
  const g0 = seen.gets; const s0 = seen.size;
  for (let i = 0; i < 300; i++) { now += 10; parse(lineOf(nextNonce(), now), now, seen); }
  assert.equal(seen.size, s0 + 300, '하나도 지우지 않는다(모두 창 안이거나 먼 미래)');
  assert.ok(seen.gets - g0 <= 300 * 2, `요청마다 힙 머리에서 본 표지 ≤ 2 — 300 요청에 ${seen.gets - g0}`);
  assert.equal(seen.walks, 1, '첫 요청이 빈 Map 의 줄을 만들 때 한 번뿐');
});

/* ═════════ S14-1 ⑥ 부르는 쪽이 미리 넣은 · 따로 고친 표지 ═════════ */
test('S14-1 ⑥ 미리 든 표지(글자 값 섞음)도 처음 한 번 힙에 싣고 시각이 이른 것부터 정리(예전 고리는 넣은 차례 — 크기는 같다 · 단조 시각이면 표지도 같다) · 글자 값(예전 고리도 남김)은 지우지 않고 정리를 막지도 않는다(수로 바뀌는 값은 예전 고리가 지웠다 — ossecDbg17S S16R-3) · 부르는 쪽이 새 시각으로 고친 표지는 지우지 않는다', () => {
  const seen = new Map(); const oracle = new Map();
  const put = (k, v) => { seen.set(k, v); oracle.set(k, v); };
  const send = () => { const n = nextNonce(); parse(lineOf(n, T0), T0, seen); oldRemember(oracle, n, T0, T0); };
  const strs = []; for (let i = 0; i < 3_000; i++) { const k = nextNonce(); strs.push(k); put(k, 'x'); }
  const old = []; for (let i = 0; i < 15_000; i++) { const k = nextNonce(); old.push(k); put(k, T0 - SKEW - 1_000 - i); }
  for (let i = 0; i < 1_000; i++) put(nextNonce(), T0);
  send();   // 첫 요청(힙 만들기) — 19,001 은 2만 이하라 정리 없음
  assert.equal(seen.size, 19_001);
  // 부르는 쪽이 지난 표지 하나를 새 시각으로 고침(힙에 실린 값과 다르다) — 지우지 않는다
  seen.set(old[0], T0); oracle.set(old[0], T0);
  for (let i = 0; i < 1_000; i++) send();   // 20,001 에서 정리
  assert.ok(seen.has(old[0]), '새 시각으로 고친 표지는 남는다');
  assert.equal(seen.size, LOW, '5분 지난 표지를 1만까지 지웠다');
  assert.equal(seen.size, oracle.size, '예전 고리와 같은 크기');
  // 지난 표지는 넣은 차례와 시각이 거꾸로다(old[i] = T0 - 5분 - 1초 - i ms). 지금 판은 시각이 가장 이른 10,001(old[4999 ~ 14999])을 지워 늦은 것(old[1 ~ 4998])을 남기고 —
  // 시계가 뒤로 돌면 먼저 창 안으로 돌아올 표지를 더 오래 든다 — 예전 고리는 넣은 차례로 old[1 ~ 10001] 을 지웠다
  assert.deepEqual(old.slice(1).filter((k) => seen.has(k)), old.slice(1, 4_999), '남은 지난 표지는 시각이 가장 늦은 것들');
  assert.deepEqual(old.slice(1).filter((k) => oracle.has(k)), old.slice(10_002), '예전 고리는 넣은 차례로 지웠다');
  for (const k of strs) assert.equal(seen.get(k), 'x', '글자 값은 지우지 않는다(예전 고리도 남겼다)');
  assert.equal(RPC._seenStatsForTest(seen).ordered, true, '미리 든 표지를 한 번에 힙으로 만든 차례');
});

/* ═════════ S14-2 살아남은 변이 셋 ═════════ */
async function idle(h) { for (let i = 0; i < 50000 && h.health().lifecycleRejudge.state === 'running'; i++) await new Promise((r) => setImmediate(r)); }
const NONCE = 'a1b2c3d4e5f60718';
const tgt = (i) => ({ id: `vm|vc0|u-${String(i).padStart(6, '0')}`, vcenterId: 'vc0', name: `web-${i}`, os: 'linux', kind: 'vm' });
const linuxOut = () => ({ stdout: [`OSSEC1 H nonce=${NONCE} pid=1 os=linux uid=0 v=1`, 'OSSEC1 V L-AC-01 count 0', 'OSSEC1 V L-AC-01 names ', 'OSSEC1 END', ''].join('\n'), stderr: '' });

test('S14-2 M7 · M9 설정 문맥 기억 — rev 는 그대로 두고 내용만 손으로 바꾼 원문도 바로 새 값(열쇠는 원문) · 설정 행을 지우면 기본 설정(앞 기억을 돌려주지 않음) · 다시 넣으면 그 값', async () => {
  const d = mkTmp();
  const file = path.join(d, 'o.db');
  const db = await openOssecDb(file);
  const rdb = await openOssecReadDb(file);
  const clock = { t: T0 };
  const h = HND.createHandlers({ db, readDb: rdb, now: () => clock.t, startedAt: T0 });
  try {
    await idle(h);
    h.run({ phase: 'begin', id: 'r1', trigger: 'manual', actor: 'a', planned: 1 });
    h.ingest({ runId: 'r1', target: tgt(0), nonce: NONCE, output: linuxOut() });
    const id = tgt(0).id;
    h.config({ op: 'set', actor: 'a', req: { op: 'exclude-add', targetId: id, reason: '뺄 사유', until: clock.t + 30 * DAY, rev: h.config({ op: 'get' }).rev } });
    const tq = () => h.query({ view: 'target', scope: null, detail: true, params: { id } });
    // 양보 판(읽기 연결의 스냅샷 — 설정도 그 연결에서) · 같은 세대의 캐시(10초) 밖으로
    const exa = async () => { clock.t += 11_000; return (await h.queryAsync({ view: 'targets', scope: null, detail: true, params: { state: 'excluded' } })); };
    const exaIds = (v) => v.rows.map((x) => x.targetId);
    const raw = () => db.prepare("SELECT v FROM kv WHERE k = 'config'").get().v;
    // 기억을 채운다(health · 대상 상세)
    const rev0 = h.health().configRev;
    assert.equal(tq().exclusion.reason, '뺄 사유');
    assert.equal(h.health().enabled, false);
    // M7: rev 는 그대로 · enabled · 뺀 대상 사유만 손으로 바꿈
    const doc = JSON.parse(raw()); doc.enabled = true; doc.exclusions[0].reason = '손으로 고침(rev 그대로)';
    db.prepare("UPDATE kv SET v = ? WHERE k = 'config'").run(JSON.stringify(doc));
    assert.equal(h.health().configRev, rev0, 'rev 는 그대로');
    assert.equal(h.health().enabled, true, 'rev 가 같아도 원문이 다르면 새 값(health)');
    assert.equal(tq().exclusion.reason, '손으로 고침(rev 그대로)', 'rev 가 같아도 원문이 다르면 새 값(대상 상세)');
    // M9: 설정 행을 지움 — 기본 설정(예전 판과 같다: 깨진 원문과 같은 길)
    db.prepare("DELETE FROM kv WHERE k = 'config'").run();
    assert.equal(h.health().configRev, 0, '설정 행 없음 — 기본 설정의 rev');
    assert.equal(h.health().enabled, false, '설정 행 없음 — 기본 설정(앞 기억 아님)');
    assert.equal(tq().exclusion, null, '설정 행 없음 — 뺀 대상 없음(동기 판)');
    assert.deepEqual(exaIds(await exa()), [], '설정 행 없음 — 뺀 대상 목록 빔(양보 판 · 스냅샷)');
    // 다시 넣으면 그 값
    db.prepare("INSERT INTO kv (k, v, at) VALUES ('config', ?, ?)").run(JSON.stringify(doc), clock.t);
    assert.equal(h.health().enabled, true);
    assert.equal(tq().exclusion.reason, '손으로 고침(rev 그대로)');
    assert.deepEqual(exaIds(await exa()), [id]);
  } finally { rdb.close(); db.close(); }
});

test('S14-2 M16 계약 C11 — 주기 회차도 실행기가 실은 retryStopped 를 그대로 적는다(정확히 true 일 때만 · 서비스가 뜻을 다시 정하지 않음)', async () => {
  const d = mkTmp();
  const db = await openOssecDb(path.join(d, 'o.db'));
  const clock = { t: T0 };
  const h = HND.createHandlers({ db, now: () => clock.t, startedAt: T0 });
  try {
    await idle(h);
    for (const [id, v, want] of [['s-true', true, true], ['s-str', 'true', false], ['s-none', undefined, false], ['s-true2', true, true]]) {
      clock.t += 4 * HOUR;   // 같은 슬롯 한 번 더(RESUME_WINDOW) 밖 — 서로 다른 주기 회차
      h.run({ phase: 'begin', id, trigger: 'schedule', actor: '주기 점검', planned: 0, ...(v === undefined ? {} : { retryStopped: v }) });
      const runs = h.query({ view: 'runs', scope: null }).runs;
      assert.deepEqual([runs[0].id, runs[0].trigger, runs[0].retryStopped], [id, 'schedule', want], `회차 목록 ${id}`);
      assert.equal(h.health().lastRun.retryStopped, want, `health lastRun ${id}`);
      assert.equal(h.run({ phase: 'end', id, done: 0, note: '' }).retryStopped, want, `끝 기록 ${id}`);
    }
  } finally { db.close(); }
});
