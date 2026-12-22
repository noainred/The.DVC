import './_isolateConfig.js';
/**
 * v3.80 반증 3회차(R3) 회귀 시험 — 공용 차례 줄을 **모든 양보**로 넓힌다.
 *   R3-1 줄은 createYielder · drainGeneratorSliced 만 세웠다 — 직접 `new Promise((r) => setImmediate(r))` 양보(92곳)와 nextLoopTurn 은 줄 밖에서
 *        매 바퀴 깨어나, 줄에 선 작업(요청 포함)의 몫이 줄 밖 작업 수만큼 줄었다(반증 손계산 K=7 · R=2 → 요청 소요 약 2배). 이제 전부 yieldTurn(같은 줄).
 *   R3-3 펌프 표지가 한 번 굳으면(건 setImmediate 가 끝내 돌지 않음 — 가짜 타이머) 모든 양보가 멈췄다 → 펌프 세대 + 오래 걸린 펌프 다시 걸기.
 *   R3-2 SAN 데모 배치 — 늦게 끝난 옛 스냅샷 배치가 새 캐시를 덮었다 → 세대.
 *   L-1  로그 주기의 알림 입력 — 겹친 두 주기가 전역 Map 을 바꿔치기 · 지웠다 → 지역 Map + 마지막에 시작한 주기만 싣는다.
 *   L-2  ISL 단서 — 양보 뒤 중단 재확인 · L-3 데모 다중 계열 — 양보 뒤 취소 확인.
 * 바퀴 세기는 yieldFair3800 과 같다(스스로 다시 거는 setImmediate — 한 check 단계에 한 번).
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripComments } from './_stripComments.js';

process.env.DATA_SOURCE = 'mock';
process.env.AUTH_ENABLED = 'false';
delete process.env.CENTRAL_URL;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const read = (rel) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const TS = await import('../src/util/timeSlice.js');
let sqlite = true; try { await import('node:sqlite'); } catch { sqlite = false; }

function phaseCounter() {
  let n = 0; let on = true;
  const tick = () => { n += 1; if (on) setImmediate(tick); };
  setImmediate(tick);
  return { phase: () => n, stop: () => { on = false; } };
}
const spin = (ms) => { const t = performance.now(); while (performance.now() - t < ms) { /* 바쁜 대기 */ } };

/* ───────────── R3-1 소스 스윕 ───────────── */

// 줄 밖 양보로 남겨도 되는 곳 — 줄 자신 · 루프 응답성 측정(setImmediate 왕복 자체를 잰다)
const ALLOW = new Set(['util/timeSlice.js', 'perf/monitor.js']);
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'vendor') yield* walk(p); } else if (e.name.endsWith('.js')) yield p;
  }
}

test('R3-1 소스 스윕 — 직접 setImmediate 양보 · setImmediate 로 푸는 약속이 줄 밖에 없다', () => {
  const bad = [];
  // 약속의 resolve 를 setImmediate 에 넘기는 모든 모양(화살표 · 블록 · 이름 무관)
  const RE = /new Promise\(\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*\{?\s*setImmediate\(\s*\1\s*\)/g;
  for (const f of walk(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    if (ALLOW.has(rel)) continue;
    const s = stripComments(fs.readFileSync(f, 'utf8'));
    for (const m of s.matchAll(RE)) bad.push(`${rel}:${s.slice(0, m.index).split('\n').length}`);
    if (/promisify\(\s*setImmediate\s*\)|from 'node:timers\/promises'|from 'timers\/promises'/.test(s)) bad.push(`${rel}: timers/promises 양보`);
  }
  assert.deepEqual(bad, [], `줄 밖 양보 — yieldTurn()(util/timeSlice.js) 으로: ${bad.join(', ')}`);
  // 같은 이름 지역 정의가 가져온 함수를 가리지 않는다(랙 라우트에 있던 지역 yieldTurn)
  const shadow = [];
  for (const f of walk(SRC)) {
    const rel = path.relative(SRC, f).split(path.sep).join('/');
    if (rel === 'util/timeSlice.js') continue;
    const s = stripComments(fs.readFileSync(f, 'utf8'));
    if (/\b(const|let|function)\s+yieldTurn\b/.test(s)) shadow.push(rel);
  }
  assert.deepEqual(shadow, [], '지역 yieldTurn 정의 금지');
});

test('R3-1 바꾼 대표 자리 — 가져온 yieldTurn 을 쓴다', () => {
  // 랙 엑셀 조립은 routes/api/rack.js 에서 rack/roomXlsx.js(워커)로 옮겼다(랙 26회차 R26L-1) — 양보 자리도 함께 옮겼다
  for (const rel of ['rack/roomXlsx.js', 'routes/api/toolsCapacity.js', 'cvp/db.js', 'metrics/sampler.js', 'util/chunkedPrune.js', 'vcenter/soapClient.js', 'mock/demo/storage.js']) {
    const s = read(rel);
    assert.match(s, /import \{[^}]*\byieldTurn\b[^}]*\} from '(?:\.\.?\/)+(?:util\/)?timeSlice\.js';/, `${rel} — yieldTurn 가져오기`);
    assert.match(stripComments(s), /\byieldTurn\(\)/, `${rel} — yieldTurn() 호출`);
  }
});

/* ───────────── R3-1 동작 — 섞여도 한 바퀴에 하나 · 공정 ───────────── */

test('R3-1 createYielder · yieldTurn · nextLoopTurn · drainGeneratorSliced 가 섞여도 한 바퀴에 하나만 깨어나고 몫이 같다', async () => {
  const pc = phaseCounter();
  const wakes = [];   // [종류, 바퀴]
  const N = 10;
  const viaYielder = async () => { const y = TS.createYielder(1e-6); for (let i = 0; i < N; i++) { spin(0.3); if (await y()) wakes.push(['Y', pc.phase()]); } };
  const viaTurn = async (tag) => { for (let i = 0; i < N; i++) { spin(0.3); await TS.yieldTurn(); wakes.push([tag, pc.phase()]); } };
  const viaNext = async () => { for (let i = 0; i < N; i++) { spin(0.3); await TS.nextLoopTurn(); wakes.push(['N', pc.phase()]); } };
  const viaGen = async () => {
    function* g() { for (let i = 0; i < N; i++) { spin(0.3); yield; } return 'ok'; }
    let k = 0;
    const r = await TS.drainGeneratorSliced(g(), 1e-6, { yieldFn: async () => { await TS.yieldTurn(); wakes.push(['G', pc.phase()]); k += 1; return true; } });
    assert.equal(r, 'ok'); return k;
  };
  await Promise.all([viaYielder(), viaTurn('T1'), viaTurn('T2'), viaNext(), viaGen()]);
  pc.stop();
  const perPhase = new Map();
  for (const [, ph] of wakes) perPhase.set(ph, (perPhase.get(ph) || 0) + 1);
  const most = Math.max(...perPhase.values());
  assert.equal(most, 1, `한 바퀴에 ${most}개가 깨어났다 — 줄 밖 양보가 남아 있으면 같은 check 단계에 겹친다`);
  // 몫 — 앞 15번의 깨어남에 다섯 종류가 고르게(줄 밖 양보가 매 바퀴 끼어들면 T1 · T2 · N 이 앞을 차지한다)
  const head = wakes.slice(0, 15).map(([k]) => k);
  for (const k of ['Y', 'T1', 'T2', 'N', 'G']) {
    const c = head.filter((x) => x === k).length;
    assert.ok(c >= 2 && c <= 4, `앞 15번 중 ${k} ${c}번 — 고르게 돌아야 한다(${head.join(',')})`);
  }
  assert.equal(TS._turnQueueLength(), 0, '다 끝나면 줄이 빈다');
});

test('R3-1 nextLoopTurn 은 줄을 타도 타이머 차례를 반드시 한 번 넘긴다(I/O 처리기 안에서 불러도)', async () => {
  const fired = [];
  await new Promise((done) => {
    fs.stat(HERE, async () => {   // 폴 단계(I/O 처리기) — setImmediate 한 번은 같은 바퀴 check 단계로 이어진다
      const t = setTimeout(() => fired.push('timer'), 0);
      spin(2);   // 타이머 기한(1ms)을 넘겨 둔다
      await TS.nextLoopTurn();
      fired.push('resumed');
      clearTimeout(t);
      done();
    });
  });
  assert.deepEqual(fired, ['timer', 'resumed'], 'nextLoopTurn 뒤에는 그 전에 만기된 타이머가 이미 돌았다');
});

test('R3-1 _turnStats — 깨운 수를 센다(시험이 양보 횟수를 세는 창구)', async () => {
  const a = TS._turnStats().wakes;
  for (let i = 0; i < 5; i++) await TS.yieldTurn();
  assert.equal(TS._turnStats().wakes - a, 5);
  assert.equal(TS._turnStats().queued, 0);
});

/* ───────────── R3-3 펌프가 돌지 않으면 다시 건다 ───────────── */

test('R3-3 건 펌프가 끝내 돌지 않아도(가짜 setImmediate 를 버림) 다음 양보가 줄을 다시 움직인다', async () => {
  TS._setPumpStaleMsForTest(20);
  try {
    mock.timers.enable({ apis: ['setImmediate'] });
    let orphanDone = false;
    const orphan = TS.yieldTurn().then(() => { orphanDone = true; });   // 가짜 setImmediate 에 펌프를 건다
    mock.timers.reset();   // 그 펌프는 영영 돌지 않는다
    await new Promise((r) => { setTimeout(r, 40); });   // 펌프를 건 지 PUMP_STALE 이 지났다
    const t0 = performance.now();
    const ok = await Promise.race([TS.yieldTurn().then(() => true), new Promise((r) => { setTimeout(() => r(false), 500); })]);
    assert.equal(ok, true, '오래 걸린 펌프를 다시 걸어 줄이 움직였다(예전에는 영원히 멈췄다)');
    await Promise.race([orphan, new Promise((r) => { setTimeout(r, 500); })]);   // 고장이면 매달리지 않고 아래 단정으로 실패한다
    assert.equal(orphanDone, true, '먼저 선 작업도 깨어났다(먼저 선 순서)');
    assert.ok(performance.now() - t0 < 500);
    // 버려진 펌프가 나중에 돌아도(세대가 다르다) 한 바퀴에 둘을 깨우지 않는다 — 정상 경로로 확인
    const pc = phaseCounter(); const seen = [];
    await Promise.all([0, 1, 2].map(async (id) => { for (let i = 0; i < 5; i++) { await TS.yieldTurn(); seen.push(pc.phase()); } }));
    pc.stop();
    assert.equal(new Set(seen).size, seen.length, '다시 건 뒤에도 한 바퀴에 하나');
  } finally { mock.timers.reset(); TS._setPumpStaleMsForTest(null); }
});

test('R3-3 뒤이은 양보가 없어도(줄에 선 것이 마지막 하나) 감시가 굳은 펌프를 다시 건다', async () => {
  TS._setPumpStaleMsForTest(20);
  try {
    mock.timers.enable({ apis: ['setImmediate'] });
    const only = TS.yieldTurn();   // 가짜 setImmediate 에 펌프를 건다
    mock.timers.reset();
    const ok = await Promise.race([only.then(() => true), new Promise((r) => { setTimeout(() => r(false), 500); })]);
    assert.equal(ok, true, '감시 타이머가 펌프를 다시 걸었다(뒤이은 양보 없이)');
    assert.equal(TS._turnQueueLength(), 0);
  } finally { mock.timers.reset(); TS._setPumpStaleMsForTest(null); }
});

test('R3-3 세대 — 감시가 다시 건 펌프와 옛 펌프가 함께 돌아도 한 바퀴에 하나만 깨운다', async () => {
  TS._setPumpStaleMsForTest(1e-9);   // 감시가 매 타이머 차례(1ms)마다 다시 건다 — 옛 펌프가 아직 걸린 채로
  try {
    const pc = phaseCounter(); const seen = [];
    await Promise.all([0, 1, 2, 3].map(async () => { for (let i = 0; i < 40; i++) { spin(0.3); await TS.yieldTurn(); seen.push(pc.phase()); } }));
    pc.stop();
    const per = new Map(); for (const ph of seen) per.set(ph, (per.get(ph) || 0) + 1);
    const most = Math.max(...per.values());
    assert.equal(most, 1, `한 바퀴에 ${most}개 — 옛 세대 펌프가 함께 깨웠다`);
  } finally { TS._setPumpStaleMsForTest(null); }
});

test('R3-3 정상 경로 — 펌프가 돌고 있으면 다시 걸지 않는다(긴 줄이어도 한 바퀴에 하나)', async () => {
  const pc = phaseCounter(); const seen = [];
  await Promise.all(Array.from({ length: 6 }, async () => { for (let i = 0; i < 8; i++) { spin(0.2); await TS.yieldTurn(); seen.push(pc.phase()); } }));
  pc.stop();
  assert.equal(new Set(seen).size, seen.length);
});

/* ───────────── R3-2 SAN 데모 배치 세대 ───────────── */

function sanSnap(nVc, hostsPer, tag = 'y') {
  const vcenters = Array.from({ length: nVc }, (_, i) => ({ id: `vc-${tag}${i}` }));
  const hosts = [];
  for (const vc of vcenters) for (let j = 0; j < hostsPer; j++) hosts.push({ name: `esx${String(j).padStart(2, '0')}.${vc.id}`, vcenterId: vc.id });
  return { vcenters, hosts };
}

test('R3-2 늦게 끝난 옛 스냅샷 배치가 새 캐시를 덮지 않는다(동기 판으로 채운 새 캐시 · 나중에 시작한 비동기 배치)', async () => {
  const D = await import('../src/mock/demo/sanswitch.js');
  D._resetSanDemoForTest();
  const big = sanSnap(6, 18, 'old');
  const small = sanSnap(1, 2, 'new');
  // ① 옛(큰) 배치 진행 중에 새 스냅샷을 동기 판이 채운다
  const pOld = D.sanDemoLayoutsAsync(big, { sliceMs: 1e-6 });
  const fresh = D.sanDemoLayouts(small);
  const oldRes = await pOld;
  assert.notEqual(oldRes, fresh, '옛 배치는 자기 결과를 돌려준다');
  assert.equal(D.sanDemoLayouts(small), fresh, '새 캐시가 그대로다(옛 배치가 덮지 않았다)');
  // ② 옛(큰) 배치 진행 중에 새 스냅샷의 비동기 배치가 나중에 시작해 먼저 끝난다
  D._resetSanDemoForTest();
  const pA = D.sanDemoLayoutsAsync(big, { sliceMs: 1e-6 });
  const pB = D.sanDemoLayoutsAsync(small, { sliceMs: 1e-6 });
  const b = await pB; await pA;
  assert.equal(D.sanDemoLayouts(small), b, '나중에 시작한 배치의 캐시가 남는다');
  // ③ 같은 스냅샷이면 예전처럼 합류 · 캐시
  D._resetSanDemoForTest();
  const [x, y] = await Promise.all([D.sanDemoLayoutsAsync(small), D.sanDemoLayoutsAsync(small)]);
  assert.equal(x, y); assert.equal(D.sanDemoLayouts(small), x);
});

/* ───────────── L-1 로그 주기 알림 입력 ───────────── */

const HOUR = 3_600_000;
const NOW = Math.floor(Date.now() / HOUR) * HOUR - 30 * 60_000;
const syslog = (ts, msg) => { const d = new Date(ts); const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]; return `${M} ${String(d.getDate()).padStart(2, ' ')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')} h sshd[1]: ${msg}`; };
const secOut = (n) => ['##JOURNAL', 'J#absent', '##DMESG', 'K#absent', '##SECURE', ...Array.from({ length: n }, (_, i) => `S|${syslog(NOW - 60_000 + i, `Failed password for root from 203.0.113.${i % 200} port ${i} ssh2`)}`),
  'S#ino=11', 'S#size=900', 'S#mode=inc', `S#n=${n}`, 'S#off=900', '##AUDIT', 'A#absent', '##APPLOG', 'G#absent', 'F#absent', '##END'].join('\n');

test('L-1 겹친 두 로그 주기 — 알림 입력은 마지막에 시작한 주기 것만(옛 주기가 늦게 끝나도 섞거나 지우지 않는다)', async (t) => {
  if (!sqlite) return t.skip('node:sqlite 없음');
  const RUN = await import('../src/bmusage/logs/run.js');
  const { config } = await import('../src/config.js');
  RUN._resetLogRunForTest();
  const ctxOf = () => ({ on: true, cfg: RUN.LOG_DEFAULTS, agent: config.agent?.name || '', cursors: new Map() });
  const resA = Array.from({ length: 16 }, (_, i) => ({ target: { key: `LA${i}` }, os: { extra: { logs: { stdout: secOut(2) } } } }));
  const resB = Array.from({ length: 3 }, (_, i) => ({ target: { key: `LB${i}` }, os: { extra: { logs: { stdout: secOut(2) } } } }));
  // A: 서버마다 6ms(옛 주기 — 상한에 걸려 버려진 뒤에도 도는 것) · B: 나중에 시작해 먼저 끝난다
  const pA = RUN.finishLogCycle(resA, ctxOf(), { now: NOW, demoStdout: () => { spin(6); return secOut(2); } });
  const pB = RUN.finishLogCycle(resB, ctxOf(), { now: NOW, demoStdout: () => secOut(2) });
  const [a, b] = await Promise.all([pA, pB]);
  assert.equal(a.read, 16, JSON.stringify(a)); assert.equal(b.read, 3, JSON.stringify(b));
  const keys = [...RUN.logAlertInputs().keys()].sort();
  assert.deepEqual(keys, ['LB0', 'LB1', 'LB2'], `알림 입력은 B 주기 것만(실제 ${keys.join(',')})`);
  // 주기 하나면 그 주기 것(예전 동작)
  RUN._resetLogRunForTest();
  const resC = Array.from({ length: 2 }, (_, i) => ({ target: { key: `LC${i}` }, os: { extra: { logs: { stdout: secOut(2) } } } }));   // 새 키(위 주기가 쓴 읽기 위치와 겹치지 않게)
  await RUN.finishLogCycle(resC, ctxOf(), { now: NOW, demoStdout: () => secOut(2) });
  assert.deepEqual([...RUN.logAlertInputs().keys()].sort(), ['LC0', 'LC1']);
});

/* ───────────── L-2 · L-3 양보 뒤 중단 확인 ───────────── */

test('L-2 ISL 단서 — 이미 중단된 신호면 스위치를 조회하지 않고 멈춘다(양보 뒤 확인)', async () => {
  const I = await import('../src/sanswitch/islClue.js');
  const ac = new AbortController(); ac.abort();
  const out = await I.islCluesFor([{ id: 'sw-a' }, { id: 'sw-b' }], { signal: ac.signal, sliceMs: 1e-6 });
  assert.equal(out.size, 0, '중단 뒤에는 조회 결과(오류 포함)를 만들지 않는다');
  assert.match(read('sanswitch/islClue.js'), /await maybeYield\(\);\n\s+if \(signal\?\.aborted\) break;/);
});

test('L-3 데모 다중 계열 — 양보 뒤에도 취소를 확인한다(줄에서 기다리는 동안 온 취소)', () => {
  assert.match(read('sanswitch/perfDb.js'), /async \(\) => \{ checkCancel\(ctx\); await yielder\(\); checkCancel\(ctx\); \}/);
});
