/**
 * 수집 작업자 1단계 **재점검**(2026-12-17 — 동등성 · 보안 · 동시성 · 화면 · 반증 · 장애/운영 6축)에서 확정한 것의 회귀. 앞 점검의 것은 collectWorkerStage1Fix.
 * 가짜 작업자(시계 · 끝남을 손으로 만든다)와 가짜 감독으로 본다 — 실제 프로세스가 필요한 것은 맨 아래 한 건.
 *
 * 고정하는 것:
 *  배정   - 작업자가 늘어도 이미 맡은 vCenter 는 옮기지 않는다(나누는 것은 '다시 배정') · 새 대상은 멈춘 작업자에 붙이지 않는다 · 손으로 정하는 수의 상한은 코어의 절반.
 *  감독   - 긴 창의 둘째 멈춤 기준(몇 분마다 죽는 작업자) · 오래 돌다 끝난 것은 짧은 창에서만 처음부터 · 끄기는 exit **또는** close 로 풀린다(출력이 밀려 close 가 안 와도) ·
 *           끄기의 상한(끝남을 못 보면 떼어 내고 false) · 요청한 끝남의 표지와 횟수 초기화 · 포탈이 끝나는 중에는 '꺼짐' 으로 답하지 않는다 · 끝난 뒤 다시 띄우지 않는다 ·
 *           준비 시한 · 규약 판이 다른 작업자 · 디스크의 판이 바뀌면 띄우지 않는다 · stderr 꼬리와 힙 부족 안내 · 띄움/준비/끔 로그 · NODE_OPTIONS 의 안전한 표지.
 *  배분   - 켜는 중 · 끄는 중 표지 · 줄의 담당은 지금의 배정(수집 기록이 덮지 않는다) + 설정의 고정 · 포탈이 수집에 성공하면 작업자 장애 시계를 지운다 ·
 *           포탈이 판정에 답하지 못한 실패는 작업자 장애(유예) · 화면의 사유는 직접 수집과 같은 풀이 · 포탈에서 돌아올 때 증분 세션을 닫는다 · 빠진 vCenter 의 기록 · 끌 때 담당 범위 ·
 *           vcinfo 적재 · GPU 강제 전달 · 서비스 점검용 상태.
 *  통로   - 결과 크기는 같은 순회에서 어림한다(두 번 문자열로 만들지 않는다) · 물음 실패의 까닭(답 없음 / 거절).
 *  포탈   - 끄기는 저장에 실패해도 적용된다(로그 · 표지) · 멈춘 작업자 알림 · 서비스 점검 등재.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { SLOW_TEST } from './_collectWorkerPing.js';

const DIR = process.env.CONFIG_DIR;
const sv = await import('../src/collectWorker/supervisor.js');
const { createSupervisor, childExecArgv, nodeOptionTokens, codeDriftOf, readAppVersion, HALT_AFTER, HALT_LONG_AFTER, HALT_LONG_WINDOW_MS, HALT_WINDOW_MS } = sv;
const { PROTOCOL_V, jsonIssue, checkResult, ERROR_FIELDS, serializeError, reviveError } = await import('../src/collectWorker/protocol.js');
const { planAssignment, maxVcWorkerCount, autoVcWorkerCount, MIN_CORES } = await import('../src/collectWorker/assign.js');
const disp = await import('../src/collectWorker/vcenterDispatch.js');
const scope = await import('../src/collectWorker/scope.js');
const settings = await import('../src/collectWorker/settings.js');
const { buildVcenterWorkerView } = await import('../src/collectWorker/statusView.js');
const vcinfo = await import('../src/vcinfo/collect.js');
const side = await import('../src/collectWorker/sideRows.js');
const { statusViewOf } = await import('../src/vmcfg/cache.js');
const { STATUS_SPEC } = await import('../src/edgelog/spec.js');
const { stripComments } = await import('./_stripComments.js');

const keepAlive = setInterval(() => {}, 1_000);
const sups = [];
after(async () => { clearInterval(keepAlive); for (const s of sups) { try { await s.shutdown(); } catch { /* */ } } disp._setVcenterDispatchDepsForTest(null); settings._resetCollectWorkerSettingsCache(); });
const src = (rel) => stripComments(fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8'));
const tick = () => new Promise((r) => setImmediate(r));

/** 가짜 시계 · 타이머 — 시험이 시간을 손으로 민다. */
function fakeClock(start = 1_000_000) {
  let now = start; let seq = 0; const timers = new Map();
  const add = (fn, ms, every) => { const id = ++seq; timers.set(id, { fn, at: now + ms, every: every ? ms : 0 }); return { id, unref() { return this; } }; };
  return {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, false), setInterval: (fn, ms) => add(fn, ms, true),
    clearTimeout: (t) => { if (t) timers.delete(t.id); }, clearInterval: (t) => { if (t) timers.delete(t.id); },
    pending: () => timers.size,
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next.t.at)) next = { id, t };
        if (!next) break;
        now = next.t.at;
        if (next.t.every) next.t.at = now + next.t.every; else timers.delete(next.id);
        next.t.fn();
        await tick();
      }
      now = end; await tick();
    },
  };
}
/** 가짜 작업자 — 끝남 · 준비를 손으로 만든다. */
function fakeFork() {
  const made = [];
  const fork = (_p, _a, opts) => {
    const c = new EventEmitter();
    Object.assign(c, { pid: 50_000 + made.length, connected: true, sent: [], killed: [], opts, stdout: Object.assign(new EventEmitter(), { resumed: 0, resume() { this.resumed += 1; } }), stderr: Object.assign(new EventEmitter(), { resumed: 0, resume() { this.resumed += 1; } }),
      send(m, cb) { c.sent.push(m); queueMicrotask(() => cb?.(null)); return true; },
      kill(sig) { c.killed.push(sig); return true; },
      ready(v = PROTOCOL_V) { c.emit('message', { t: 'ready', v, pid: c.pid, name: 'x', tasks: [] }); },
      exitOnly(code = 0, signal = null) { c.connected = false; c.emit('exit', code, signal); },
      end(code = 0, signal = null) { c.connected = false; c.emit('exit', code, signal); c.emit('close', code, signal); },
    });
    made.push(c);
    return c;
  };
  return { fork, made, last: () => made[made.length - 1] };
}
const logsOf = () => { const a = []; return { list: a, log: (m) => a.push(['log', String(m)]), warn: (m) => a.push(['warn', String(m)]), error: (m) => a.push(['error', String(m)]) }; };
const mk = (over = {}) => {
  const clock = fakeClock(); const f = fakeFork(); const log = logsOf();
  const sup = createSupervisor({ fork: f.fork, log, onLog: () => {}, echo: () => {}, codeDrift: () => null, env: {}, execArgv: [], ...clock, ...over });
  sups.push(sup);
  return { sup, clock, f, log };
};

test('배정 — 작업자가 늘어도 이미 맡은 vCenter 는 옮기지 않는다 · 새 대상 · 다시 배정은 멈춘 작업자에 붙이지 않는다 · 손으로 정하는 수의 상한은 코어의 절반', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']; const wt = { a: 3000, b: 2000, c: 1500, d: 800, e: 500, f: 200 };
  const prev = new Map(ids.map((i) => [i, 'vc-1']));
  const on = (m, n) => [...m].filter(([, w]) => w === n).map(([id]) => id).sort();
  // 작업자가 늘어도 직전 배정 그대로다(규칙 ② — 옮기면 그 vCenter 의 구성 값 · 태그가 빈다). 고르게 다시 나누는 것은 사람의 '다시 배정'(fresh).
  //   자동으로 옮기는 판(level)은 재점검 중에 넣었다가 뺐다 — 회차마다 새 결함이 났다(미뤄 둔 옮기기가 엉뚱한 때 돎 · 기존 작업자끼리 자리 바꿈).
  const stay = planAssignment({ ids, weightOf: (i) => wt[i], workers: ['vc-1', 'vc-2', 'vc-3'], prev });
  assert.deepEqual([on(stay, 'vc-1'), on(stay, 'vc-2'), on(stay, 'vc-3')], [ids, [], []]);
  assert.ok(!/\blevel\b/.test(src('collectWorker/assign.js')) && !/levelPending|\bgrew\b/.test(src('collectWorker/vcenterDispatch.js')), '자동으로 옮기는 판을 되살리지 않는다');
  // 새 vCenter 는 가장 가벼운 작업자에(이미 맡은 것은 그대로)
  const added = planAssignment({ ids: [...ids, 'g'], weightOf: (i) => wt[i] ?? 100, workers: ['vc-1', 'vc-2'], prev });
  assert.equal(added.get('g'), 'vc-2'); assert.deepEqual(on(added, 'vc-1'), ids);
  // 다시 배정(fresh): 고르게 — 고정은 지킨다
  const re = planAssignment({ ids, weightOf: (i) => wt[i], workers: ['vc-1', 'vc-2'], prev, fresh: true, pins: { f: 'vc-1' } });
  const sum = (m, n) => on(m, n).reduce((a, id) => a + wt[id], 0);
  assert.ok(Math.abs(sum(re, 'vc-1') - sum(re, 'vc-2')) <= 1000, `고르게: ${sum(re, 'vc-1')} / ${sum(re, 'vc-2')}`); assert.equal(re.get('f'), 'vc-1');
  // avoid — 멈춘 작업자에는 새 대상 · 다시 배정의 대상을 붙이지 않는다(붙이면 그 vCenter 는 포탈 직접 수집이 된다 — 재확인 반증 L-2). 이미 맡은 것 · 고정은 그대로.
  const av = planAssignment({ ids: [...ids, 'g'], weightOf: (i) => wt[i] ?? 100, workers: ['vc-1', 'vc-2', 'vc-3'], prev: new Map([['a', 'vc-3']]), avoid: ['vc-3'], pins: { b: 'vc-3' } });
  assert.deepEqual(on(av, 'vc-3'), ['a', 'b'], '이미 맡은 것 · 고정한 것만 남는다');
  const avFresh = planAssignment({ ids, weightOf: (i) => wt[i], workers: ['vc-1', 'vc-2', 'vc-3'], prev, fresh: true, avoid: ['vc-3'] });
  assert.deepEqual(on(avFresh, 'vc-3'), [], '다시 배정도 멈춘 작업자에는 나누지 않는다');
  assert.equal(avFresh.size, 6);
  // 전부 멈춰 있으면 가릴 것이 없다(어디에 붙이든 포탈이 직접 수집한다) — 배정은 한다
  assert.equal(planAssignment({ ids, workers: ['vc-1', 'vc-2'], fresh: true, avoid: ['vc-1', 'vc-2'] }).size, 6);
  // 수의 상한: 코어의 절반 · MIN_CORES 미만은 0 · 자동 계산은 늘 그 안
  assert.deepEqual([2, 3, 4, 6, 8, 16, 32, null, NaN].map(maxVcWorkerCount), [0, 0, 2, 3, 4, 8, 16, 0, 0]);
  for (const c of [4, 8, 12, 16, 64]) assert.ok(autoVcWorkerCount(c, 99) <= maxVcWorkerCount(c));
  assert.equal(MIN_CORES, 4);
});

test('감독 — 긴 창의 둘째 멈춤 기준(몇 분마다 죽는 작업자) · 오래 돌다 끝난 것은 짧은 창에서만 처음부터 센다 · 다시 시도는 둘 다 비운다', async () => {
  // 3분마다 죽는다(재점검 반증 C-2): 짧은 창(10분 안 5번)에는 걸리지 않는다 — 긴 창(60분 안 6번)이 멈춘다
  const { sup, clock, f, log } = mk({ stableMs: 5 * 60_000 });
  sup.ensure('w'); f.last().ready();
  let deaths = 0;
  for (; deaths < HALT_LONG_AFTER + 2 && sup.get('w').state !== 'halted'; deaths += 1) {
    await clock.advance(3 * 60_000);
    f.last().end(1, null);
    if (sup.get('w').state === 'halted') { deaths += 1; break; }
    await clock.advance(61_000);          // 다시 띄우기 대기(최대 60초)
    f.last().ready();
  }
  assert.equal(sup.get('w').state, 'halted');
  assert.equal(deaths, HALT_LONG_AFTER, `긴 창에서 ${HALT_LONG_AFTER}번째에 멈춘다(짧은 창 ${HALT_AFTER}번 · ${HALT_WINDOW_MS / 60_000}분에는 걸리지 않았다)`);
  assert.match(sup.get('w').haltReason, new RegExp(`^${HALT_LONG_WINDOW_MS / 60_000}분 안에 ${HALT_LONG_AFTER}번 끝났습니다`));
  assert.ok(log.list.some(([lv, m]) => lv === 'error' && m.includes('w: 멈춥니다')));
  // 다시 시도 → 두 창의 기록이 모두 비워진다(한 번 더 죽어도 곧바로 멈추지 않는다)
  assert.equal(sup.resume('w'), true); f.last().ready();
  f.last().end(1, null);
  assert.equal(sup.get('w').state, 'backoff');

  // N05: 오래(stableMs 넘게) 돌다 끝난 것은 '계속 죽음'(짧은 창)을 처음부터 센다 — 4번 빨리 죽은 뒤 오래 돌다 죽어도 멈추지 않는다
  const b = mk({ stableMs: 60_000, haltLongAfter: 99 });
  b.sup.ensure('s'); b.f.last().ready();
  for (let i = 0; i < HALT_AFTER - 1; i += 1) { b.f.last().end(1, null); await b.clock.advance(61_000); b.f.last().ready(); }
  await b.clock.advance(61_000);       // 이번에는 오래 돌았다
  b.f.last().end(1, null);
  assert.equal(b.sup.get('s').state, 'backoff', '오래 돌다 끝난 것은 짧은 창의 다섯 번째가 아니다');
});

test('감독 — 끄기는 exit 또는 close 로 풀린다 · 끝남을 못 보면 상한에서 떼어 내고 false · 요청한 끝남은 표지를 달고 횟수를 처음부터', async () => {
  // 출력이 밀려 close 가 오지 않아도(재점검 동시성 1 — 수집 전체가 섰다) exit 로 풀린다. 끝난 작업자의 출력 스트림을 푼다(resume).
  const a = mk();
  a.sup.ensure('w'); a.f.last().ready();
  const c1 = a.f.last();
  let done = null; a.sup.stop('w').then((v) => { done = v; });
  await tick();
  assert.deepEqual(c1.killed, ['SIGTERM']); assert.equal(done, null);
  c1.exitOnly(0, null); await tick();
  assert.equal(done, true, "'exit' 만으로 풀린다");
  assert.ok(c1.stdout.resumed >= 1 && c1.stderr.resumed >= 1, '끝난 작업자의 멈춰 둔 출력을 푼다');
  assert.deepEqual({ st: a.sup.get('w').state, req: a.sup.get('w').lastExit.requested }, { st: 'stopped', req: true });
  assert.ok(a.log.list.some(([lv, m]) => lv === 'log' && m.endsWith('w: 껐습니다')));

  // 껐다 켜면 '다시 띄운 횟수' 는 처음부터 — 죽은 적이 있어도(재점검 화면 13: 운영자의 끄기 뒤에 '다시 띄우는 중 · 횟수 5 · 종료 코드 0' 이 보였다)
  const r = mk();
  r.sup.ensure('w'); r.f.last().ready(); r.f.last().end(1, null); await r.clock.advance(2_100); r.f.last().ready();
  assert.equal(r.sup.get('w').restarts, 1);
  const pr = r.sup.stop('w'); r.f.last().end(0, null); await pr;
  assert.deepEqual({ n: r.sup.get('w').restarts, req: r.sup.get('w').lastExit.requested }, { n: 0, req: true });
  r.sup.ensure('w');
  assert.equal(r.sup.get('w').state, 'starting'); assert.equal(r.sup.get('w').restarts, 0);

  // 상한: SIGKILL 뒤에도 끝남을 못 보면 풀고 false — 그 프로세스를 떼어 내 다시 켜면 새 작업자를 띄운다(이 이름이 영원히 '끄는 중' 으로 남지 않는다)
  const z = mk({ stopKillMs: 1_000, stopConfirmMs: 4_000 });
  z.sup.ensure('w'); z.f.last().ready();
  const stuck = z.f.last();
  let res = null; z.sup.stop('w').then((v) => { res = v; });
  await z.clock.advance(1_100);
  assert.deepEqual(stuck.killed, ['SIGTERM', 'SIGKILL']); assert.equal(res, null);
  await z.clock.advance(4_100);
  assert.equal(res, false);
  assert.ok(z.log.list.some(([lv, m]) => lv === 'error' && m.includes('끝난 것을 확인하지 못했습니다')));
  assert.deepEqual({ st: z.sup.get('w').state, pid: z.sup.get('w').pid }, { st: 'stopped', pid: null });
  z.sup.ensure('w');
  assert.equal(z.f.made.length, 2, '새 작업자를 띄운다');
  // C04: 떼어 낸 작업자가 멈춤(halted)이었으면 띄우지 않는다 — 끄는 도중에 다시 켜졌어도(멈춤은 사람의 '다시 시도' · 포탈 재시작만 푼다).
  //   멈췄는데 프로세스가 아직 남아 있는 경우: 규약 판이 달라 멈춘 작업자(끝내라고 했지만 끝남을 아직 못 봤다)
  const zh = mk({ stopKillMs: 1_000, stopConfirmMs: 4_000 });
  zh.sup.ensure('w'); zh.f.last().ready(PROTOCOL_V + 1);
  assert.equal(zh.sup.get('w').state, 'halted');
  let hres = null; zh.sup.stop('w').then((x) => { hres = x; });
  zh.sup.ensure('w');                               // 끄는 도중에 다시 켜졌다
  await zh.clock.advance(5_200);
  assert.equal(hres, false);
  assert.deepEqual({ st: zh.sup.get('w').state, made: zh.f.made.length }, { st: 'halted', made: 1 }, '떼어 낸 뒤에도 멈춤은 남는다(새로 띄우지 않는다)');
  stuck.end(null, 'SIGKILL'); await tick();   // 뒤늦게 끝난 옛 프로세스 — 새 작업자의 상태를 건드리지 않는다
  assert.equal(z.sup.get('w').state, 'starting'); assert.equal(z.sup.get('w').restarts, 0);
  // 상한이 도는 그 바퀴에 exit 가 함께 와 있으면(포탈의 이벤트 루프가 상한보다 길게 막혔다 풀린 경우 — 타이머 단계가 먼저 돈다) '확인 못 함' 이 아니다: 한 바퀴 넘긴 뒤 판정한다
  const later = [];
  const q = mk({ stopKillMs: 1_000, stopConfirmMs: 4_000, setImmediate: (fn) => { later.push(fn); } });
  q.sup.ensure('w'); q.f.last().ready();
  const dead = q.f.last();
  let qres = null; q.sup.stop('w').then((x) => { qres = x; });
  await q.clock.advance(5_100);                 // 상한 타이머가 돌았다 — 판정은 한 바퀴 뒤로 미뤄져 있다
  assert.equal(later.length, 1); assert.equal(qres, null);
  dead.exitOnly(null, 'SIGTERM');               // 그 바퀴의 폴 단계에서 exit 가 처리된다
  later.shift()(); await tick();
  assert.equal(qres, true, '이미 끝난 작업자를 확인 못 했다고 하지 않는다');
  assert.ok(!q.log.list.some(([lv, m]) => lv === 'error' && m.includes('끝난 것을 확인하지 못했습니다')));
});

test('감독 — 포탈이 끝나는 중에는 꺼짐으로 답하지 않는다(직접 수집을 시작하지 않게) · 끝난 뒤에는 다시 띄우지 않는다 · 준비 시한 · 끄는 중에 다시 켜도 멈춤은 남는다', async () => {
  // 재점검 동시성 3: shutdown 뒤 줄 서 있던 일에 'stopped' 로 답해, 포탈이 곧 버려질 직접 수집(로그인)을 시작했다
  const a = mk();
  a.sup.ensure('w'); a.f.last().ready();
  const waiting = a.sup.run('w', 'x', {}).catch((e) => e);
  await tick();
  const sd = a.sup.shutdown();
  const late = await a.sup.run('w', 'x', {}).catch((e) => e);
  assert.deepEqual({ code: late.code, state: late.state }, { code: 'WORKER_UNAVAILABLE', state: 'not-ready' });
  assert.deepEqual({ code: (await a.sup.run('없는이름', 'x', {}).catch((e) => e)).state }, { code: 'not-ready' }, '없는 작업자도 종료 중에는 not-ready(missing 은 직접 수집으로 이어진다)');
  a.f.last().end(null, 'SIGTERM');
  assert.equal(await sd, true);
  assert.equal((await waiting).code, 'WORKER_GONE');
  // N30: 끝난 뒤에는 다시 띄우지 않는다(대기 타이머도 걸지 않는다)
  await a.clock.advance(120_000);
  a.sup.ensure('w'); a.sup.resume('w');
  assert.equal(a.f.made.length, 1);

  // 띄우는 중에 종료 → 기다리던 일도 not-ready
  const b = mk();
  b.sup.ensure('w');
  const p = b.sup.run('w', 'x', {}).catch((e) => e);
  await tick();
  const sd2 = b.sup.shutdown(); b.f.last().end(null, 'SIGTERM'); await sd2;
  assert.equal((await p).state, 'not-ready');

  // 다시 띄우기 대기 중(자식 없음)에 준비를 기다리던 일도 종료 때 not-ready(재확인 동시성 3의 남은 구멍 — 'stopped' 로 거절돼 직접 수집이 허용됐다)
  const bw = mk();
  bw.sup.ensure('w'); bw.f.last().ready(); bw.f.last().end(1, null);
  assert.equal(bw.sup.get('w').state, 'backoff');
  const pw = bw.sup.run('w', 'x', {}).catch((e) => e);
  await tick();
  await bw.sup.shutdown();
  assert.deepEqual({ code: (await pw).code, state: (await pw).state }, { code: 'WORKER_UNAVAILABLE', state: 'not-ready' });

  // N29: 준비 시한을 넘기면 끝내고 다시 띄운다
  const c = mk({ readyTimeoutMs: 15_000 });
  c.sup.ensure('w');
  await c.clock.advance(15_100);
  assert.deepEqual(c.f.last().killed, ['SIGKILL']);
  assert.ok(c.log.list.some(([lv, m]) => lv === 'warn' && m.includes('15초 안에 준비되지 않아')));
  c.f.last().end(null, 'SIGKILL');
  await c.clock.advance(2_100);
  assert.equal(c.f.made.length, 2);

  // 2026-12-19: run() 이 준비를 기다리는 기본 상한은 감독 의존값 readyWaitMs(운영 10초 — 실제 작업자 시험은 CALM_BOOT 로 넉넉히 · _collectWorkerPing.js) · 일마다 opts 가 우선
  const settle = (p) => { const o = { done: false, v: null }; p.then((v) => { o.done = true; o.v = v; }); return o; };
  const rw = mk();
  rw.sup.ensure('w');
  const w10 = settle(rw.sup.run('w', 'x', {}).catch((e) => e));
  await rw.clock.advance(9_900);
  assert.equal(w10.done, false, '운영 기본 10초 전에는 기다린다');
  await rw.clock.advance(200);
  assert.deepEqual({ done: w10.done, code: w10.v?.code, msg: /10초 안에 준비되지 않았습니다/.test(w10.v?.message) }, { done: true, code: 'WORKER_UNAVAILABLE', msg: true });
  const rw3 = mk({ readyWaitMs: 3_000 });
  rw3.sup.ensure('w');
  const w3 = settle(rw3.sup.run('w', 'x', {}).catch((e) => e));
  const w1 = settle(rw3.sup.run('w', 'x', {}, { readyWaitMs: 1_000 }).catch((e) => e));
  await rw3.clock.advance(1_100);
  assert.deepEqual({ w1: w1.done && /1초 안에/.test(w1.v?.message), w3: w3.done }, { w1: true, w3: false }, '일마다 준 값이 감독 의존값보다 먼저');
  await rw3.clock.advance(2_000);
  assert.ok(w3.done && /3초 안에 준비되지 않았습니다/.test(w3.v?.message), String(w3.v?.message));

  // 2026-12-19 반증 3차: 포탈 종료의 상한도 한 바퀴 넘긴 뒤에 판정한다 — 상한 타이머와 같은 바퀴에 이미 와 있는 exit 를 '확인하지 못함'(false)으로 답하지 않게
  //   (이벤트 루프가 상한보다 길게 막혔다 풀리면 타이머 단계가 exit 처리보다 먼저 돈다 — 상한 콜백 바로 뒤에 끝남을 내어 그 순서를 만든다)
  let hold = null; let capFired = 0;
  const sh = mk({ stopKillMs: 100, setTimeout: (fn, ms) => hold.clock.setTimeout(ms === 1_600 ? () => { capFired += 1; fn(); hold.f.last().end(null, 'SIGKILL'); } : fn, ms) });
  hold = sh;
  sh.sup.ensure('w'); sh.f.last().ready();
  const shd = settle(sh.sup.shutdown());
  await sh.clock.advance(1_700);
  assert.equal(capFired, 1, '종료 상한 타이머(stopKillMs + 1_500)를 찾았다 — 공식이 바뀌면 이 시험도 함께 고친다');
  assert.deepEqual(sh.f.last().killed, ['SIGTERM', 'SIGKILL']);
  assert.deepEqual({ done: shd.done, v: shd.v }, { done: true, v: true }, '같은 바퀴에 온 끝남은 확인한 것이다');
  // 끝남이 끝내 오지 않으면 상한에서 false(포탈 종료가 매달리지 않는다)
  const sh2 = mk({ stopKillMs: 100 });
  sh2.sup.ensure('w'); sh2.f.last().ready();
  const shd2 = settle(sh2.sup.shutdown());
  await sh2.clock.advance(1_500);
  assert.equal(shd2.done, false);
  await sh2.clock.advance(200);
  assert.deepEqual({ done: shd2.done, v: shd2.v }, { done: true, v: false });

  // N06: 멈춘 작업자를 끄는 도중에 다시 켜도(대상 수가 줄었다 늘어난 경우) 멈춤이 풀리지 않는다 — 사람의 '다시 시도' 만 푼다
  const d = mk({ haltAfter: 2 });
  d.sup.ensure('w'); d.f.last().ready(); d.f.last().end(1, null); await d.clock.advance(2_100); d.f.last().ready(); d.f.last().end(1, null);
  assert.equal(d.sup.get('w').state, 'halted');
  d.sup.resume('w'); d.f.last().ready(); d.f.last().end(1, null); await d.clock.advance(2_100); d.f.last().ready();
  const live = d.f.last();
  live.end(1, null);                                  // 다시 멈춤(2번)
  assert.equal(d.sup.get('w').state, 'halted');
  const n = d.f.made.length;
  const ps = d.sup.stop('w'); d.sup.ensure('w'); await ps;
  d.sup.ensure('w');
  assert.equal(d.sup.get('w').state, 'halted'); assert.equal(d.f.made.length, n, '띄우지 않는다');
});

test('감독 — 규약 판이 다른 작업자 · 디스크의 판이 바뀐 뒤에는 띄우지 않는다(업그레이드 적용 ~ 재시작 사이) — 죽음으로 세지 않고 까닭을 적어 멈춘다', async () => {
  // 재점검 운영 1(실측): 새 판의 작업자가 옛 포탈 밑에서 떠, 준비 신호가 버려지고 '15초 안에 준비되지 않아' 가 5번 이어진 뒤 멈췄다(까닭을 말하지 않았다)
  const a = mk();
  a.sup.ensure('w');
  const c = a.f.last();
  c.ready(PROTOCOL_V + 1);
  assert.deepEqual({ st: a.sup.get('w').state, killed: c.killed }, { st: 'halted', killed: ['SIGKILL'] });
  assert.match(a.sup.get('w').haltReason, /^작업자 코드의 판이 포탈과 다릅니다\(통로 규약 \d+ ≠ \d+ — 업그레이드가 적용됐고 재시작을 기다리는 중으로 보입니다\) — 포탈이 재시작하면 맞습니다$/);
  c.end(null, 'SIGKILL'); await a.clock.advance(120_000);
  assert.deepEqual({ st: a.sup.get('w').state, restarts: a.sup.get('w').restarts, made: a.f.made.length, req: a.sup.get('w').lastExit.requested }, { st: 'halted', restarts: 0, made: 1, req: true }, '죽음으로 세지 않고 다시 띄우지 않는다');
  const e = await a.sup.run('w', 'x', {}).catch((x) => x);
  assert.equal(e.state, 'halted', '맡긴 일은 멈춤 — 부른 쪽이 포탈 안 수집으로 되돌아간다');
  // 준비된 뒤에 온 판 다른 말은 그냥 버린다(이미 도는 작업자를 죽이지 않는다)
  const b = mk();
  b.sup.ensure('w'); b.f.last().ready(); b.f.last().ready(PROTOCOL_V + 1);
  assert.equal(b.sup.get('w').state, 'ready');

  // 디스크의 판이 바뀌었으면 띄우지 않는다 — 켜기 · 다시 띄우기 · 다시 시도 모두
  let drift = null;
  const d = mk({ codeDrift: () => drift });
  d.sup.ensure('w'); d.f.last().ready();
  drift = { from: '3.96.0', to: '3.97.0' };
  d.f.last().end(1, null);                 // 죽었다 — 대기 뒤 다시 띄우려 한다
  await d.clock.advance(2_100);
  assert.equal(d.f.made.length, 1, '새 판의 코드로 띄우지 않는다');
  assert.equal(d.sup.get('w').state, 'halted');
  assert.match(d.sup.get('w').haltReason, /^포탈 코드가 디스크에서 바뀌었습니다\(v3\.96\.0 → v3\.97\.0 — 업그레이드가 적용됐고 재시작을 기다리는 중\) — 포탈이 재시작하면 작업자가 다시 뜹니다$/);
  assert.ok(d.log.list.some(([lv, m]) => lv === 'warn' && m.includes('w: 띄우지 않습니다')));
  d.sup.resume('w');
  assert.equal(d.f.made.length, 1); assert.equal(d.sup.get('w').state, 'halted');
  d.sup.ensure('새이름');
  assert.equal(d.sup.get('새이름').state, 'halted');
  drift = null; d.sup.resume('w');
  assert.equal(d.f.made.length, 2);
  // 판 읽기(순수): 같으면 · 어느 쪽이든 못 읽으면 null
  assert.equal(codeDriftOf('1.0.0', '1.0.0'), null); assert.equal(codeDriftOf(null, '1.0.1'), null); assert.equal(codeDriftOf('1.0.0', null), null);
  assert.deepEqual(codeDriftOf('1.0.0', '1.0.1'), { from: '1.0.0', to: '1.0.1' });
  assert.equal(readAppVersion(path.join(DIR, '없는파일.json')), null);
  fs.writeFileSync(path.join(DIR, 'pkg.json'), JSON.stringify({ version: '9.8.7' }));
  assert.equal(readAppVersion(path.join(DIR, 'pkg.json')), '9.8.7');
  assert.equal(typeof readAppVersion(), 'string', '저장소 루트의 package.json 을 읽는다');
});

test('감독 — stderr 꼬리가 멈춘 사유에 실린다(힙 부족이면 조치를 말한다) · 끝난 작업자의 수치를 남기지 않는다 · 띄움 · 준비 로그 · NODE_OPTIONS 의 안전한 표지만', async () => {
  const a = mk({ haltAfter: 2 });
  a.sup.ensure('w'); a.f.last().ready();
  assert.ok(a.log.list.some(([lv, m]) => lv === 'log' && /w: 띄웁니다\(pid \d+\)$/.test(m)) && a.log.list.some(([lv, m]) => lv === 'log' && /w: 준비됐습니다\(pid \d+ · [\d.]+(?:ms|초)\)$/.test(m)));
  // 감시의 답으로 수치(CPU · 메모리)가 실린 뒤 — 끝나면 비운다(K06: 멈춘 줄에 죽기 전 값이 남아 합계에도 들어갔다)
  const OOM = '<--- Last few GCs --->\nFATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n';
  await a.clock.advance(10_000);
  const ping1 = a.f.last().sent.filter((m) => m.t === 'ping').at(-1);
  a.f.last().emit('message', { t: 'pong', id: ping1.id, cpu: { user: 1_000_000, system: 0 }, rss: 300 * 1048576, heapUsed: 5 });
  await a.clock.advance(10_000);
  const ping2 = a.f.last().sent.filter((m) => m.t === 'ping').at(-1);
  a.f.last().emit('message', { t: 'pong', id: ping2.id, cpu: { user: 3_000_000, system: 0 }, rss: 310 * 1048576, heapUsed: 5 });
  assert.deepEqual({ cpu: a.sup.get('w').cpuPct, rss: a.sup.get('w').rss }, { cpu: 20, rss: 310 * 1048576 }, '돌고 있는 동안에는 수치가 있다');
  a.f.last().stderr.emit('data', OOM);
  a.f.last().end(null, 'SIGABRT');
  assert.deepEqual({ cpu: a.sup.get('w').cpuPct, rss: a.sup.get('w').rss, misses: a.sup.get('w').misses }, { cpu: null, rss: null, misses: 0 }, '끝난 작업자의 수치를 남기지 않는다');
  assert.equal(a.sup.get('w').haltTail, null, '멈추지 않았으면 멈춤 꼬리는 없다');
  assert.equal(a.sup.get('w').tail.length, 2, '다시 띄우는 중에는 끝난 실행의 꼬리(죽은 까닭)');
  await a.clock.advance(2_100); a.f.last().ready();
  assert.ok(a.log.list.some(([lv, m]) => lv === 'log' && m.includes('다시 띄운 횟수 1')));
  assert.deepEqual(a.sup.get('w').tail, [], '꼬리는 실행마다 처음부터(앞 실행의 줄이 이번 실행의 죽은 까닭처럼 보이지 않게)');
  a.f.last().stderr.emit('data', OOM);
  a.f.last().end(null, 'SIGABRT');
  const w = a.sup.get('w');
  assert.equal(w.state, 'halted');
  assert.match(w.haltReason, /끝났습니다\(마지막: SIGABRT\) — 메모리\(힙\) 부족으로 끝났습니다: 환경 변수 COLLECT_WORKER_HEAP_MB\(지금 \d+\)를 올리거나, 작업자 수를 늘린 뒤 ‘다시 배정’ 으로 vCenter 를 나누세요$/);
  assert.ok(w.haltTail.some((l) => l.includes('heap out of memory')));
  // 힙 부족 안내는 **끝난 그 실행**이 Node 의 치명 오류 줄(틀 없는 출력)로 말했을 때만(재확인 반증 N-1 — 재현: 일상 경고 줄에 'Allocation failed' 가 든 뒤 SIGKILL 로 죽여도 힙 부족이라 안내했다)
  const fp = mk({ haltAfter: 2 });
  fp.sup.ensure('w'); fp.f.last().ready();
  fp.f.last().stderr.emit('data', OOM); fp.f.last().end(null, 'SIGABRT');          // 앞 실행은 힙 부족이었다
  await fp.clock.advance(2_100); fp.f.last().ready();
  // 다시 띄우는 중(대기가 끝나 새 프로세스가 뜬 뒤 · 준비 전)에도 보이는 꼬리는 **끝난 실행**의 것이다(죽은 까닭 — 새 실행의 꼬리는 아직 비어 있다)
  assert.equal(fp.sup.get('w').state, 'ready');
  //   이번 실행: 콘솔 경고(틀 — 장비가 준 글에 힙 부족 문장이 그대로 들어 있다)뿐. 틀 있는 줄은 힙 부족 표지를 세우지 않는다
  fp.f.last().stderr.emit('data', '\x1ew\x1f[storage] 장비 응답: FATAL ERROR: Allocation failed - JavaScript heap out of memory\x1d\n');
  fp.f.last().end(null, 'SIGKILL');
  assert.equal(fp.sup.get('w').haltReason, '10분 안에 2번 끝났습니다(마지막: SIGKILL)', '이번 실행은 힙 부족으로 끝난 것이 아니다');
  assert.deepEqual(fp.sup.get('w').haltTail, ['[storage] 장비 응답: FATAL ERROR: Allocation failed - JavaScript heap out of memory']);
  const ex = mk();
  ex.sup.ensure('w'); ex.f.last().ready();
  ex.f.last().stderr.emit('data', 'Error: 죽은 까닭\n'); ex.f.last().end(1, null);
  await ex.clock.advance(2_100);                    // 새 프로세스가 떴다(준비 전)
  assert.deepEqual({ st: ex.sup.get('w').state, tail: ex.sup.get('w').tail }, { st: 'starting', tail: ['Error: 죽은 까닭'] });
  ex.f.last().stderr.emit('data', '새 실행의 경고\n');
  assert.deepEqual(ex.sup.get('w').tail, ['Error: 죽은 까닭'], '준비 전에는 끝난 실행의 꼬리');
  ex.f.last().ready();
  assert.deepEqual(ex.sup.get('w').tail, ['새 실행의 경고'], '준비된 뒤에는 이번 실행의 것');
  // 꼬리는 줄 수 · 줄 길이에 상한
  const b = mk();
  b.sup.ensure('w');
  for (let i = 0; i < 60; i += 1) b.f.last().stderr.emit('data', `${'가'.repeat(i === 59 ? 900 : 5)}${i}\n`);
  assert.equal(b.sup.get('w').tail.length, sv.TAIL_LINES);
  assert.ok(b.sup.get('w').tail.at(-1).length <= 301);
  // 화면 본문: 꼬리는 멈춤 · 다시 띄우는 중인 작업자에만 실린다(정상 작업자의 경고 줄을 늘 싣지 않는다) · 요청한 끝남 · 띄우기 실패 사유
  const view = (workers) => buildVcenterWorkerView({ status: { enabled: true, configured: { enabled: true, count: 0, pins: {} }, cores: 16, workers, assign: [] }, registry: [], env: { now: 1 } }).workers;
  const vw = view([{ name: 'vc-1', state: 'ready', tail: ['경고 줄'], haltTail: null, misses: 2 }, { name: 'vc-2', state: 'halted', tail: ['x'], haltTail: ['죽은 까닭'], lastExit: { at: 1, code: 1, signal: null, ranMs: 5, error: 'spawn EAGAIN' } },
    { name: 'vc-3', state: 'backoff', restarts: 1, tail: ['다시 뜨는 중의 줄'], lastExit: { at: 1, code: 0, signal: null, ranMs: 5, requested: true } }]);
  assert.deepEqual(vw.map((x) => x.tail), [null, ['죽은 까닭'], ['다시 뜨는 중의 줄']]);
  assert.deepEqual([vw[0].misses, vw[1].lastExit.error, vw[1].lastExit.requested, vw[2].lastExit.requested], [2, 'spawn EAGAIN', undefined, true]);

  // 단위 파일은 표지를 NODE_OPTIONS 로만 준다(재점검 운영 7) — 안전한 표지만 물려준다(진단 포트 · 로더 · 값 받는 표지는 아니다). NODE_OPTIONS 자체는 물려주지 않는다.
  assert.deepEqual(nodeOptionTokens('--experimental-sqlite  --inspect=0.0.0.0:9229 --require ./x.js --max-old-space-size=4096'), ['--experimental-sqlite', '--inspect=0.0.0.0:9229', '--require', './x.js', '--max-old-space-size=4096']);
  assert.deepEqual(nodeOptionTokens(undefined), []);
  const c = mk({ env: { NODE_OPTIONS: '--experimental-sqlite --inspect=0.0.0.0:9229 --require ./x.js --experimental-loader=./l.mjs --no-warnings', KEEP: '1' }, execArgv: ['--experimental-sqlite'], allowedFlags: new Set() });
  c.sup.ensure('w');
  const o = c.f.last().opts;
  assert.deepEqual(o.execArgv.filter((x) => !x.startsWith('--max-old-space-size=')), ['--experimental-sqlite', '--no-warnings'], '중복 없이 · 안전한 것만');
  assert.equal(o.env.NODE_OPTIONS, undefined); assert.equal(o.env.KEEP, '1');
  assert.deepEqual(childExecArgv(['--experimental-sqlite', '--experimental-sqlite'], 512, new Set()), ['--experimental-sqlite', '--max-old-space-size=512']);
});

/* ── 배분(가짜 감독) ─────────────────────────────────────────────────────────── */
const REG = (ids) => ids.map((id) => ({ id, name: id.toUpperCase(), host: `${id}.example` }));
const DATA = (id) => ({ vcenter: { id, status: 'connected' }, hosts: [], vms: [{ id: `${id}:v1`, vcenterId: id }], datastores: [], networks: [], alarms: [] });
function fakeSup() {
  const s = { ensured: [], stopped: [], runs: [], states: new Map(), mode: new Map(),
    ensure(n) { s.ensured.push(n); if (!s.states.has(n)) s.states.set(n, { name: n, state: 'ready', restarts: 0, permission: true }); },
    stop: async (n) => { s.stopped.push(n); s.states.delete(n); return true; },
    resume: () => true,
    status: () => [...s.states.values()],
    run: async (name, task, args, opts) => {
      s.runs.push({ name, task, args, opts });
      const m = s.mode.get(args.vc.id) || s.mode.get('*') || 'ok';
      if (typeof m === 'function') return m(name, args);
      if (m === 'gone') throw Object.assign(new Error(`수집 작업자 ${name}: 일을 끝내기 전에 끝났습니다(SIGKILL)`), { code: 'WORKER_GONE' });
      if (m === 'halted') throw Object.assign(new Error(`수집 작업자 ${name}: 멈춰 있습니다 — 10분 안에 5번 끝났습니다`), { code: 'WORKER_UNAVAILABLE', state: 'halted' });
      return { data: DATA(args.vc.id), side: { vcInfo: { alarms: { at: 5, items: [{ name: `${args.vc.id} 알람` }] } }, rows: { vmcfg: { vcenterId: args.vc.id, at: 5, vms: 1 } } } };
    } };
  return s;
}
function mkDisp({ cfg = { enabled: true, count: 2, pins: {} }, cores = 16, over = {} } = {}) {
  const sup = fakeSup(); const st = { cfg, now: 1_000_000, direct: 0, closed: [] };
  disp._setVcenterDispatchDepsForTest({ sup, settings: () => ({ vcenter: st.cfg }), cores: () => cores, gpuForced: () => false, now: () => st.now, unlocked: () => true,
    direct: async (vc) => { st.direct += 1; if (st.directFail) throw st.directFail; return DATA(vc.id); }, closeSession: async (id) => { st.closed.push(id); }, waitUpdates: () => true, ...over });
  return { sup, st };
}

test('배분 — 켜는 중 · 끄는 중 표지(저장은 됐고 다음 맞추기 전) · 줄의 담당은 지금의 배정 + 설정의 고정 · 작업자가 늘어도 옮기지 않는다(다시 배정으로) · 수의 상한', async () => {
  const { sup, st } = mkDisp({ cfg: { enabled: false, count: 0, pins: {} } });
  const reg = REG(['a', 'b', 'c', 'd']);
  await disp.syncVcenterWorkers(reg);
  assert.equal(disp.vcenterWorkerStatus().applying, null);
  // 켰다(저장) — 맞추기가 아직 보지 못했다: 화면이 '켜 두었지만 돌지 않음 — 꺼짐' 이라 말하지 않게(재점검 화면 1)
  st.cfg = { enabled: true, count: 1, pins: {} };
  assert.deepEqual({ a: disp.vcenterWorkerStatus().applying, en: disp.vcenterWorkerStatus().enabled }, { a: 'on', en: false });
  await disp.syncVcenterWorkers(reg);
  assert.deepEqual({ a: disp.vcenterWorkerStatus().applying, en: disp.vcenterWorkerStatus().enabled }, { a: null, en: true });
  // 켤 수 없는 사유로 돌지 않는 것은 '켜는 중' 이 아니다(맞추기가 그 설정을 봤다)
  for (const vc of reg) await disp.collectVcenter(vc);
  assert.deepEqual(disp.vcenterWorkerStatus().assign.map((x) => x.worker), ['vc-1', 'vc-1', 'vc-1', 'vc-1']);
  // 작업자 수 1 → 2: 이미 맡은 vCenter 는 옮기지 않는다(구성 캐시를 지킨다 — 화면이 맡은 것이 없는 작업자를 알리고 '다시 배정' 을 권한다). '다시 배정' 을 누르면 고르게 나뉜다.
  st.cfg = { enabled: true, count: 2, pins: {} };
  await disp.syncVcenterWorkers(reg);
  const by = (n) => disp.vcenterWorkerStatus().assign.filter((x) => x.worker === n).length;
  assert.deepEqual([by('vc-1'), by('vc-2')], [4, 0]);
  disp.requestVcenterRebalance();
  await disp.syncVcenterWorkers(reg);
  assert.deepEqual([by('vc-1'), by('vc-2')], [2, 2]);
  // 고정 직후: 줄의 담당은 **지금의 배정**이다 — 수집 기록(마지막으로 수집한 작업자)이 덮지 않는다(재점검 화면 3: vc-2 에 고정했는데 vc-1 고정으로 보였다)
  const moved = disp.vcenterWorkerStatus().assign.find((x) => x.worker === 'vc-1').id;
  st.cfg = { enabled: true, count: 2, pins: { [moved]: 'vc-2' } };
  let row = disp.vcenterWorkerStatus().assign.find((x) => x.id === moved);
  assert.deepEqual({ worker: row.worker, pinned: row.pinned, pin: row.pin }, { worker: 'vc-1', pinned: false, pin: 'vc-2' }, '맞추기 전 — 담당은 아직 vc-1 · 설정의 고정은 vc-2(화면이 옮기는 중이라고 말한다)');
  await disp.syncVcenterWorkers(reg);
  row = disp.vcenterWorkerStatus().assign.find((x) => x.id === moved);
  assert.deepEqual({ worker: row.worker, pinned: row.pinned, pin: row.pin, confirmed: !!row.confirmedAt }, { worker: 'vc-2', pinned: true, pin: 'vc-2', confirmed: true }, '맞춘 뒤 — 그 vCenter 의 다음 수집 전이어도 담당은 vc-2');
  // 끄기(저장) — 맞추기 전: '끄는 중'
  st.cfg = { enabled: false, count: 2, pins: {} };
  assert.deepEqual({ a: disp.vcenterWorkerStatus().applying, en: disp.vcenterWorkerStatus().enabled }, { a: 'off', en: true });
  await disp.syncVcenterWorkers(reg);
  assert.equal(disp.vcenterWorkerStatus().applying, null);
  // M70: 끌 때 담당 범위(인증서 물음의 범위)를 비운다
  assert.deepEqual([scope.workerTlsScope('vc-1'), scope.workerTlsScope('vc-2')].map((x) => [...(x || [])].length), [0, 0]);
  // 목 데이터 모드(맞추기가 돌지 않는다)에서도 '켜는 중' 으로 남지 않는다
  st.cfg = { enabled: true, count: 2, pins: {} };
  assert.equal(disp.vcenterWorkerStatus().applying, 'on');
  await disp.stopVcenterWorkers('목 데이터 모드 — vCenter 를 수집하지 않습니다');
  assert.deepEqual({ a: disp.vcenterWorkerStatus().applying, r: disp.vcenterWorkerStatus().reason }, { a: null, r: '목 데이터 모드 — vCenter 를 수집하지 않습니다' });

  // 손으로 정한 수는 코어의 절반까지(4코어 → 2개 · 재점검 반증 E-4: 16개까지 떴다) · 코어가 모자라면 까닭에 박힌 수가 없다(MIN_CORES)
  const four = mkDisp({ cfg: { enabled: true, count: 16, pins: {} }, cores: 4 });
  await disp.syncVcenterWorkers(REG(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']));
  assert.deepEqual([...new Set(four.sup.ensured)], ['vc-1', 'vc-2']);
  mkDisp({ cfg: { enabled: true, count: 3, pins: {} }, cores: 2 });
  assert.equal((await disp.syncVcenterWorkers(reg)).reason, `이 서버의 코어(2개)로는 작업자를 띄우지 않습니다(코어 ${MIN_CORES}개부터) — 포탈이 직접 수집합니다`);
  assert.ok(!src('collectWorker/vcenterDispatch.js').includes('4개부터'));
});

test('배분 — 포탈이 수집에 성공하면 작업자 장애 시계를 지운다 · 판정 무응답은 작업자 장애(유예) · 사유는 직접 수집과 같은 풀이 · 포탈에서 돌아올 때 증분 세션을 닫는다 · 빠진 vCenter 의 기록', async () => {
  const { sup, st } = mkDisp({ cfg: { enabled: true, count: 1, pins: {} }, over: { faultGraceMs: 300_000 } });
  const reg = REG(['a', 'b']); const [a, b] = reg;
  await disp.syncVcenterWorkers(reg);
  await disp.collectVcenter(a);
  assert.deepEqual(st.closed, ['a'], '처음 넘긴 순간 포탈의 증분 세션을 닫는다');
  // 재점검 동시성 2: 작업자 장애(T0) → 멈춤 → 포탈이 되가져가 성공 → 1시간 뒤 다시 시도 → 또 장애. 유예는 **새 장애의 때**부터다(T0 가 아니다)
  sup.mode.set('a', 'gone');
  const e0 = await disp.collectVcenter(a).catch((e) => e);
  assert.deepEqual({ grace: e0.workerFaultGrace, since: e0.workerFaultSince }, { grace: true, since: st.now });
  sup.mode.set('a', 'halted');
  st.now += 60_000;
  await disp.collectVcenter(a);                         // 포탈이 직접 수집(되가져옴)
  assert.equal(st.direct, 1);
  assert.equal(disp.vcenterWorkerStatus().assign.find((x) => x.id === 'a').faultSince, null, '포탈이 성공했으면 장애 시계를 지운다');
  st.now += 3_600_000;
  sup.mode.set('a', 'ok');
  st.closed.length = 0;
  await disp.collectVcenter(a);                         // 다시 시도 뒤 작업자로 복귀
  assert.deepEqual(st.closed, ['a'], '포탈이 되가져갔다 돌아온 순간에도 포탈의 증분 세션을 닫는다(그동안 다시 열렸다)');
  await disp.collectVcenter(a);
  assert.deepEqual(st.closed, ['a'], '그 뒤로는 닫지 않는다');
  sup.mode.set('a', 'gone');
  const e1 = await disp.collectVcenter(a).catch((e) => e);
  assert.deepEqual({ grace: e1.workerFaultGrace, since: e1.workerFaultSince }, { grace: true, since: st.now }, '유예는 이번 장애부터');
  assert.equal(disp.isWorkerFaultWithinGrace(e1), true); assert.equal(disp.isWorkerFault(e1), true);

  // 재점검 반증 C-5: 포탈이 작업자의 인증서 물음에 답하지 못했다(시한) — vCenter 의 문제가 아니다: 작업자 장애로(유예 · '연결 실패' 로 적지 않는다)
  const unanswered = Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('vCenter b.example:443 인증서 판정을 받지 못해 연결을 끊었습니다'), { name: 'TlsPeerError', code: 'ERR_TLS_PEER_UNTRUSTED', workerFault: 'verdict-unavailable' }) });
  sup.mode.set('b', () => { throw unanswered; });
  const e2 = await disp.collectVcenter(b).catch((e) => e);
  assert.deepEqual({ grace: disp.isWorkerFaultWithinGrace(e2), fault: disp.isWorkerFault(e2), direct: st.direct }, { grace: true, fault: true, direct: 1 }, '확인 중이어도 포탈이 되받지 않는다(같은 vCenter 를 둘이 수집하지 않는다)');
  st.now += 300_001;
  const e3 = await disp.collectVcenter(b).catch((e) => e);
  assert.deepEqual({ grace: disp.isWorkerFaultWithinGrace(e3), fault: disp.isWorkerFault(e3) }, { grace: false, fault: true }, '유예를 넘기면 실패로 올린다(그래도 작업자 장애다)');
  // 포탈이 거절로 답한 것(승인되지 않은 지문 등)은 판정이다 — 작업자 장애가 아니다
  const refused = Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('vCenter b.example:443 장비 인증서를 신뢰할 수 없어 연결을 끊었습니다'), { name: 'TlsPeerError', code: 'ERR_TLS_PEER_UNTRUSTED' }) });
  sup.mode.set('b', () => { throw refused; });
  const e4 = await disp.collectVcenter(b).catch((e) => e);
  assert.deepEqual({ grace: disp.isWorkerFaultWithinGrace(e4), fault: disp.isWorkerFault(e4) }, { grace: false, fault: false });
  // 표지는 통로를 탄다(작업자 → 포탈) · 표지를 다는 곳은 물음이 '답 없음' 일 때뿐(거절은 아니다)
  assert.ok(ERROR_FIELDS.includes('workerFault'));
  assert.equal(reviveError(serializeError(unanswered)).cause.workerFault, 'verdict-unavailable');
  assert.match(src('security/tlsTrust.js'), /const unanswered = e\?\.askFail !== 'refused';/);
  assert.match(src('security/tlsTrust.js'), /unanswered \? \{ workerFault: 'verdict-unavailable' \} : \{\}/);
  assert.match(src('util/workerMode.js'), /askFail: 'refused'/);

  // 화면에 실리는 사유는 포탈이 직접 수집할 때와 같은 풀이(재점검 화면 11 ①: 작업자 쪽 실패는 'fetch failed' 뿐이었다)
  const c = mkDisp({ cfg: { enabled: true, count: 1, pins: {} } });
  await disp.syncVcenterWorkers(reg);
  const refusedConn = Object.assign(new Error('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:443'), { code: 'ECONNREFUSED' }) });
  c.sup.mode.set('a', () => { throw refusedConn; });
  c.st.directFail = refusedConn;
  await disp.collectVcenter(a).catch(() => {});
  const why = disp.vcenterWorkerStatus().assign.find((x) => x.id === 'a').lastError;
  assert.ok(why.includes('ECONNREFUSED') && why !== 'fetch failed', `원인이 실린다: ${why}`);
  // 결과 모양이 다를 때의 문구 — 이름 뒤 조사를 고정하지 않는다('vc-1 가 돌려준')
  c.sup.mode.set('b', () => ({ data: { vcenter: null } }));
  c.st.directFail = null;
  await disp.collectVcenter(b);
  assert.match(disp.vcenterWorkerStatus().assign.find((x) => x.id === 'b').probeError, /^수집 작업자 vc-1: 돌려준 결과의 모양이 다릅니다/);
  for (const f of ['collectWorker/vcenterDispatch.js', 'collectWorker/supervisor.js']) assert.ok(!/\$\{(?:w\.)?name\} (?:가|이|을|를|은|는) /.test(src(f)), `${f}: 작업자 이름 뒤에 조사를 고정하지 않는다`);
  assert.ok(!/의 일\(\$\{task\}\)/.test(src('collectWorker/supervisor.js')), '내부 일 이름을 운영자 문구에 싣지 않는다');
  // K01: 확인에 실패해 포탈에 둔 vCenter 는 KEPT_RETRY_MS 뒤에 다시 확인한다(사람이 '다시 배정' 을 누르지 않아도 — 포탈 재시작마다 3분 불통이던 vCenter 가 조용히 포탈에 남았다)
  const k = mkDisp({ cfg: { enabled: true, count: 1, pins: {} }, over: { probationMs: 1_000, keptRetryMs: 600_000 } });
  await disp.syncVcenterWorkers(reg);
  k.sup.mode.set('a', () => { throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }); });
  await disp.collectVcenter(a); k.st.now += 1_500; await disp.collectVcenter(a);
  assert.equal(disp.vcenterWorkerStatus().assign.find((x) => x.id === 'a').kept, true);
  k.sup.mode.set('a', 'ok');
  const runs0 = k.sup.runs.length;
  k.st.now += 599_000; await disp.collectVcenter(a);
  assert.equal(k.sup.runs.length, runs0, '그 전에는 포탈이 수집한다(작업자에 맡기지 않는다)');
  k.st.now += 2_000; await disp.collectVcenter(a);
  assert.equal(k.sup.runs.length, runs0 + 1, '시간이 지나면 작업자에 다시 맡겨 확인한다');
  const ra = disp.vcenterWorkerStatus().assign.find((x) => x.id === 'a');
  assert.deepEqual({ kept: ra.kept ?? false, confirmed: !!ra.confirmedAt, via: ra.via }, { kept: false, confirmed: true, via: 'worker' });
  // N17: 등록부에서 빠진 vCenter 의 확인 기록을 남기지 않는다
  await disp.syncVcenterWorkers(REG(['a']));
  assert.deepEqual(disp.vcenterWorkerStatus().assign.map((x) => x.id), ['a']);
  await disp.syncVcenterWorkers(reg);
  assert.equal(disp.vcenterWorkerStatus().assign.find((x) => x.id === 'b').probeError, undefined, '다시 들어오면 처음부터 확인한다');
});

test('배분 — 적재의 배선: vcinfo 는 포탈 캐시에 · 상태 줄은 포탈 줄이 없을 때만 · GPU 강제는 작업자에 전달 · 서비스 점검용 상태', async () => {
  vcinfo._resetVcInfo(); side._resetWorkerRows();
  let forced = false;
  const { sup, st } = mkDisp({ cfg: { enabled: true, count: 2, pins: {} }, over: { gpuForced: () => forced } });
  const reg = REG(['a', 'b', 'c']);
  // 꺼져 있을 때 · 켜진 직후의 한 줄 상태
  assert.deepEqual(disp.collectWorkersHealthStatus(), { enabled: false, reason: null });
  await disp.syncVcenterWorkers(reg);
  for (const vc of reg) await disp.collectVcenter(vc);
  // M68: 작업자가 돌려준 vCenter 정보는 포탈의 캐시에 들어간다(화면 API 가 그 캐시를 읽는다)
  assert.equal(vcinfo.getVcInfo('a')?.alarms?.items?.[0]?.name, 'a 알람');
  // N20: 작업자 줄은 포탈 자신의 줄이 **없을 때만** 붙는다 · 한 vCenter 의 상태 조회는 작업자 줄을 본다
  assert.deepEqual(side.mergeWorkerRows('vmcfg', [{ vcenterId: 'a', at: 9, own: true }]).map((r) => [r.vcenterId, r.own === true]), [['a', true], ['b', false], ['c', false]]);
  assert.equal(statusViewOf('b')?.worker, sup.runs.find((r) => r.args.vc.id === 'b').name);
  // M56 · M57: GPU 강제 표지를 작업자에 넘긴다(그 주기만) · 작업자 쪽은 받은 표지로 켜고 끝나면 내린다
  assert.equal(sup.runs.at(-1).args.gpuForce, false);
  forced = true; await disp.collectVcenter(reg[0]);
  assert.equal(sup.runs.at(-1).args.gpuForce, true);
  // 2026-12-19: 배분은 작업자 준비를 운영 5초만 기다리고(넘기면 그 주기는 작업자 장애 — 유예) 다시 띄우기 대기 중이면 곧바로 넘긴다 · 시험은 CALM_BOOT 로 넉넉히 주입한다
  assert.equal(disp.READY_WAIT_MS, 5_000);
  assert.deepEqual({ wait: sup.runs.at(-1).opts?.readyWaitMs, fast: sup.runs.at(-1).opts?.failFastOnBackoff }, { wait: disp.READY_WAIT_MS, fast: true });
  const task = src('collectWorker/tasks/vcenterCollect.js');
  assert.match(task, /if \(args\.gpuForce === true\) forceGpuUtilCollect\(\);[\s\S]*finally \{\s*if \(args\.gpuForce === true\) clearGpuUtilForce\(\);/);
  // M55: 작업자는 받은 목록(known)으로 구성 캐시를 맞춘다 — 목록은 그 작업자의 것만(id · 접속처)
  assert.match(task, /if \(Array\.isArray\(args\.known\)\) syncVcConfigCaches\(args\.known\);/);
  const mine = (n) => reg.filter((vc) => sup.runs.find((r) => r.args.vc.id === vc.id).name === n).map((vc) => ({ id: vc.id, host: vc.host }));
  for (const r of sup.runs.slice(-1)) assert.deepEqual([...r.args.known].sort((x, y) => x.id.localeCompare(y.id)), mine(r.name));

  // 서비스 점검 · 엣지 상태 · 알림이 읽는 한 줄 상태(재점검 운영 4 · 반증 E-6: 멈춤이 설정 화면과 콘솔에만 보였다)
  let h = disp.collectWorkersHealthStatus();
  assert.deepEqual({ en: h.enabled, at: h.at, workers: h.workers, ready: h.ready, assigned: h.assigned, warn: h.warn, text: h.warnText }, { en: true, at: st.now, workers: 2, ready: 2, assigned: 3, warn: false, text: '' });
  assert.ok(h.intervalMs > 0);
  Object.assign(sup.states.get('vc-2'), { state: 'halted', haltedAt: 7, haltReason: '10분 안에 5번 끝났습니다(마지막: SIGABRT)' });
  Object.assign(sup.states.get('vc-1'), { permission: false });
  h = disp.collectWorkersHealthStatus();
  assert.equal(h.warn, true);
  assert.deepEqual(h.halted.map((x) => [x.name, x.reason, x.vcenters > 0]), [['vc-2', '10분 안에 5번 끝났습니다(마지막: SIGABRT)', true]]);
  assert.match(h.warnText, /^멈춘 작업자 vc-2\(그 vCenter 는 포탈이 직접 수집 — 설정 › 수집 작업자에서 다시 시도\) \/ 프로세스 수준 쓰기 금지가 빠진 작업자 1개$/);
  // 등재: 엣지 로그 표 · 서비스 점검 대응표
  const spec = STATUS_SPEC.find((s) => s.key === 'collect.workers');
  assert.deepEqual({ mod: spec.mod, fn: spec.fn, group: spec.group }, { mod: '../collectWorker/vcenterDispatch.js', fn: 'collectWorkersHealthStatus', group: 'collect' });
  assert.match(src('health/services.js'), /'\.\.\/collectWorker\/vcenterDispatch\.js': m_collectWorkers,/);
});

test('통로 — 결과 크기는 같은 순회에서 어림한다(두 번 문자열로 만들지 않는다) · 옮길 수 없는 값의 자리는 그대로 찾는다', () => {
  const big = { vms: Array.from({ length: 2_000 }, (_, i) => ({ id: `vc:vm-${i}`, name: `가상머신-${i}`, on: i % 2 === 0, cpu: i, tags: ['a', 'b'], none: null })) };
  const size = { chars: 0 };
  assert.equal(jsonIssue(big, { size }), null);
  const real = JSON.stringify(big).length;
  assert.ok(Math.abs(size.chars - real) / real < 0.25, `어림 ${size.chars} · 실제 ${real}`);
  assert.equal(checkResult(big), size.chars);
  assert.throws(() => checkResult(big, { max: Math.floor(real / 2) }), (e) => e.code === 'WORKER_RESULT_TOO_LARGE');
  assert.doesNotThrow(() => checkResult(big, { max: real * 2 }));
  // 크기를 세는 순회에서도 옮길 수 없는 값의 자리는 같다
  const bad = { a: [{ ok: 1 }, { deep: [1, 2, new Map()] }], b: new Date(0) };
  assert.equal(jsonIssue(bad), '결과.a[1].deep[2]: Map');
  assert.equal(jsonIssue(bad, { size: { chars: 0 } }), '결과.a[1].deep[2]: Map');
  assert.throws(() => checkResult(bad), (e) => e.code === 'WORKER_BAD_RESULT' && e.message.includes('결과.a[1].deep[2]: Map'));
  assert.ok(!/JSON\.stringify\(value\)/.test(src('collectWorker/protocol.js')), '크기를 재려고 결과를 한 번 더 문자열로 만들지 않는다');
});

test('설정 저장 — 끄기는 저장에 실패해도 적용된다(로그 한 줄 · 표지) · 그 밖의 저장은 실패 그대로 · 다음 저장이 되면 표지가 사라진다', () => {
  settings._resetCollectWorkerSettingsCache();
  const file = path.join(DIR, 'collect-workers.json');
  settings.saveCollectWorkerSettings({ vcenter: { enabled: true, count: 2 } });
  assert.equal(settings.loadCollectWorkerSettings().vcenter.enabled, true);
  // 설정 폴더에 쓸 수 없게: 파일 자리를 비어 있지 않은 폴더로 바꾼다(원자 쓰기의 이름 바꾸기가 실패한다 — 권한과 무관하게 루트에서도)
  const keep = fs.readFileSync(file, 'utf8');
  fs.rmSync(file); fs.mkdirSync(file); fs.writeFileSync(path.join(file, 'x'), '1');
  const errs = []; const orig = console.error; console.error = (...a) => errs.push(a.join(' '));
  try {
    // 켜기 · 수 · 고정은 실패 그대로(메모리에만 켜 두지 않는다)
    assert.throws(() => settings.saveCollectWorkerSettings({ vcenter: { count: 3 } }), (e) => e.code === 'save-failed' && e.status === 500 && !String(e.message).includes(DIR), '고정 코드로 던진다(errno · 경로를 싣지 않는다)');
    assert.equal(settings.loadCollectWorkerSettings().vcenter.count, 2);
    assert.equal(errs.length, 1);
    assert.match(errs[0], /^\[collect-worker\] 설정을 저장하지 못했습니다\(collect-workers\.json — [A-Z_]+\) — 설정 폴더의 권한 · 디스크를 확인하세요$/, '오류 원문 · 경로가 아니라 코드만');
    assert.ok(!errs[0].includes(DIR));
    // 끄기는 적용된다 — 재점검 운영 3: 설정 폴더에 쓸 수 없으면 화면에서 끌 수 없었다(500)
    const r = settings.saveCollectWorkerSettings({ vcenter: { enabled: false } });
    assert.deepEqual({ en: r.vcenter.enabled, unsaved: r.unsaved }, { en: false, unsaved: true });
    assert.deepEqual({ en: settings.loadCollectWorkerSettings().vcenter.enabled, unsaved: settings.loadCollectWorkerSettings().unsaved }, { en: false, unsaved: true });
    assert.equal(errs.length, 2);
  } finally { console.error = orig; fs.rmSync(file, { recursive: true, force: true }); fs.writeFileSync(file, keep); }
  // 저장이 다시 되면 표지가 사라진다
  const ok = settings.saveCollectWorkerSettings({ vcenter: { enabled: false } });
  assert.equal(ok.unsaved, undefined);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).vcenter.enabled, false);
  settings._resetCollectWorkerSettingsCache();
});

test('멈춘 작업자 알림 — 상태를 받았을 때만 판정한다(못 받았으면 해소로 치지 않는다) · 꺼져 있으면 없다', async () => {
  const alerts = await import('../src/alerts.js');
  const cfg = { ...alerts.loadAlertConfig(), rules: { ...alerts.loadAlertConfig().rules, vcenterDown: { enabled: true } } };
  const snap = { vcenters: [], hosts: [], vms: [], datastores: [], alarms: [] };
  // 알림 엔진은 늘 상태를 넘긴다 — 못 읽었으면(workers:null) 그 종류 전체를 보류한다(발생 중인 알림을 해소로 치지 않는다). extra 없이 부르는 호출(이 평가만 보는 시험)은 이 종류를 다루지 않는다.
  const none = alerts.evaluate(snap, cfg, { workers: null });
  assert.ok(none.heldPrefixes.has('cworker:'));
  assert.ok(!alerts.evaluate(snap, cfg).heldPrefixes.has('cworker:'), 'extra 없는 호출의 보류 목록은 예전 그대로');
  const off = alerts.evaluate(snap, cfg, { workers: { enabled: false } });
  assert.ok(!off.heldPrefixes.has('cworker:')); assert.equal(off.filter((a) => a.key.startsWith('cworker:')).length, 0);
  const on = alerts.evaluate(snap, cfg, { workers: { enabled: true, halted: [{ name: 'vc-2', reason: '60분 안에 6번 끝났습니다(마지막: 종료 코드 1)', vcenters: 7 }] } });
  assert.deepEqual(on.filter((a) => a.key.startsWith('cworker:')).map((a) => [a.key, a.severity, a.title, a.detail]),
    [['cworker:vc-2', 'warning', '수집 작업자 멈춤: vc-2', '60분 안에 6번 끝났습니다(마지막: 종료 코드 1) — 담당 vCenter 7곳은 이 포탈이 직접 수집 중입니다(설정 › 수집 작업자에서 원인을 확인하고 ‘다시 시도’)']]);
  assert.equal(alerts.evaluate(snap, cfg, { workers: { enabled: true, halted: [] } }).filter((a) => a.key.startsWith('cworker:')).length, 0);
  // 규칙이 꺼져 있으면 내지 않는다
  assert.equal(alerts.evaluate(snap, { ...cfg, rules: { ...cfg.rules, vcenterDown: { enabled: false } } }, { workers: { enabled: true, halted: [{ name: 'vc-1', reason: 'x', vcenters: 1 }] } }).filter((a) => a.key.startsWith('cworker:')).length, 0);
  // 알림 엔진이 실제 상태를 넘긴다
  assert.match(src('alerts.js'), /workers = collectWorkersHealthStatus\(\);[\s\S]{0,120}evaluate\(snap, cfg, \{ workers \}\)/);
});

/* ── 재확인(2차 — 같은 6축이 수정분을 다시 본 것)에서 고친 것 ───────────────────────────── */

test('재확인 — 작업자 이름은 인자로(프로세스 제목을 덮지 않는다) · 틀 없는 출력의 머리는 표준 출력에도 · 멈춘 종류(계속 죽음 / 판이 다름) · 긴 창 안에 끝난 횟수 · 값 받는 실험 표지', async () => {
  // 운영: process.title 로 바꾸니 `ps` 에서 힙 상한 · 권한 표지가 안 보였다 — 인자 `--collect-worker=<이름>` 으로(작업자는 읽지 않는다)
  const echoed = []; const logged = [];
  const a = mk({ echo: (which, text) => echoed.push([which, text]), onLog: (lv, line) => logged.push([lv, line]) });
  const forkArgs = []; const origFork = a.f.fork;
  a.sup.ensure('vc-7');
  assert.ok(!/process\.title\s*=/.test(src('collectWorker/child.js')), '작업자가 프로세스 제목을 덮지 않는다');
  assert.match(src('collectWorker/supervisor.js'), /deps\.fork\(deps\.childPath, \[`--collect-worker=\$\{String\(w\.name\)\.slice\(0, 32\)\}`\], \{/);
  void forkArgs; void origFork;
  // 틀 없는 출력(Node 치명 오류 · 스택)은 로그 버퍼와 **표준 출력(journal) 둘 다** 이름 머리(여러 줄이면 줄마다) · 콘솔 줄(틀)은 둘 다 그대로
  const c = a.f.last();
  c.stderr.emit('data', 'Error: 모듈 적재 실패\n    at x (file.js:1)\n\x1ew\x1f[vmcfg] vc-a 갱신 실패\x1d\n');
  assert.deepEqual(logged, [['error', '[collect-worker] vc-7 출력: Error: 모듈 적재 실패'], ['error', '[collect-worker] vc-7 출력:     at x (file.js:1)'], ['warn', '[vmcfg] vc-a 갱신 실패']]);
  assert.deepEqual(echoed.map(([, t]) => t), ['[collect-worker] vc-7 출력: Error: 모듈 적재 실패\n', '[collect-worker] vc-7 출력:     at x (file.js:1)\n', '[vmcfg] vc-a 갱신 실패\n']);
  // 우리가 준 표지(--allow-worker)에 Node 가 작업자를 띄울 때마다 찍는 경고 두 줄은 어디에도 싣지 않는다(로그 버퍼 · 표준 출력 · 꼬리)
  const n0 = [logged.length, echoed.length];
  c.stderr.emit('data', '(node:4242) SecurityWarning: The flag --allow-worker must be used with extreme caution. It could invalidate the permission model.\n(Use `node --trace-warnings ...` to show where the warning was created)\n');
  assert.deepEqual([logged.length, echoed.length], n0);
  assert.ok(!a.sup.get('vc-7').tail.some((l) => l.includes('SecurityWarning')));

  // 멈춘 종류: 계속 죽음(deaths — 사람의 '다시 시도') / 판이 다름(version — 포탈 재시작으로만) · 다시 시도하면 지워진다
  const d = mk({ haltAfter: 1 });
  d.sup.ensure('w'); d.f.last().ready(); d.f.last().end(1, null);
  assert.deepEqual([d.sup.get('w').state, d.sup.get('w').haltKind], ['halted', 'deaths']);
  let drift = { from: '1', to: '2' };
  const v = mk({ codeDrift: () => drift });
  v.sup.ensure('w');
  assert.deepEqual([v.sup.get('w').state, v.sup.get('w').haltKind], ['halted', 'version']);
  drift = null; v.sup.resume('w');
  assert.deepEqual([v.sup.get('w').state, v.sup.get('w').haltKind], ['starting', null]);
  const p = mk(); p.sup.ensure('w'); p.f.last().ready(PROTOCOL_V + 1);
  assert.equal(p.sup.get('w').haltKind, 'version');
  // 긴 창(1시간) 안에 끝난 횟수 — 조회 시점 기준(오래된 것은 빠진다)
  const r = mk({ haltLongAfter: 99, haltAfter: 99 });
  r.sup.ensure('w'); r.f.last().ready();
  for (let i = 0; i < 3; i += 1) { await r.clock.advance(13 * 60_000); r.f.last().end(1, null); await r.clock.advance(61_000); r.f.last().ready(); }
  assert.equal(r.sup.get('w').recentExits, 3);
  await r.clock.advance(40 * 60_000);
  assert.equal(r.sup.get('w').recentExits, 2, '창을 벗어난 것은 세지 않는다');
  // 값을 띄어 받는 실험 표지는 표지만 넘어가면 작업자가 뜨지 못한다(보안 N5) — 뒤 낱말이 표지 꼴이 아니면 버린다
  assert.deepEqual(childExecArgv(['--experimental-default-type', 'module', '--experimental-sqlite', '--experimental-test-isolation', 'none', '--no-warnings'], 512, new Set()), ['--experimental-sqlite', '--no-warnings', '--max-old-space-size=512']);
  assert.deepEqual(childExecArgv(['--experimental-sqlite', '--experimental-vm-modules'], 512, new Set()), ['--experimental-sqlite', '--experimental-vm-modules', '--max-old-space-size=512']);
});

test('재확인 — 멈춘 작업자에는 새 대상 · 다시 배정을 붙이지 않고, 스스로 옮기지 않는다 · 서비스 점검 문구는 멈춘 까닭에 맞게(다시 시도 / 재시작) · 자주 다시 뜨는 작업자 · 작업자 쪽 장애로 오래된 vCenter · 결과 정제는 글자 id 만', async () => {
  const { sup, st } = mkDisp({ cfg: { enabled: true, count: 1, pins: {} } });
  const reg = REG(['a', 'b', 'c', 'd']);
  await disp.syncVcenterWorkers(reg);
  for (const vc of reg) await disp.collectVcenter(vc);
  // 새 작업자가 뜨지 못한다(판이 바뀜 — 멈춤): 그 작업자에는 새 vCenter 도 · '다시 배정' 의 대상도 붙이지 않는다(붙이면 포탈 직접 수집이 된다 — 재확인 반증 L-2 · 운영)
  const ensure0 = sup.ensure.bind(sup);
  sup.ensure = (n) => { ensure0(n); if (n === 'vc-2' && !sup.fixed) Object.assign(sup.states.get(n), { state: 'halted', haltKind: 'version', haltReason: '포탈 코드가 디스크에서 바뀌었습니다(v1 → v2) — 포탈이 재시작하면 작업자가 다시 뜹니다', haltedAt: 1 }); };
  st.cfg = { enabled: true, count: 2, pins: {} };
  await disp.syncVcenterWorkers(reg);
  const by = (n) => disp.vcenterWorkerStatus().assign.filter((x) => x.worker === n).length;
  assert.deepEqual([by('vc-1'), by('vc-2')], [4, 0]);
  disp.requestVcenterRebalance();
  await disp.syncVcenterWorkers([...reg, ...REG(['e'])]);
  assert.deepEqual([by('vc-1'), by('vc-2')], [5, 0], '다시 배정 · 새 vCenter 모두 멈춘 작업자를 피한다');
  // 서비스 점검 문구: 재시작 대기는 '다시 시도' 를 권하지 않는다
  let h = disp.collectWorkersHealthStatus();
  assert.deepEqual(h.halted.map((x) => [x.name, x.kind]), [['vc-2', 'version']]);
  //   맡은 vCenter 가 없는 작업자에 '그 vCenter 는 포탈이 직접 수집' 이라 하지 않는다
  assert.match(h.warnText, /^포탈 재시작을 기다리는 작업자 vc-2\(업그레이드가 적용됐습니다 — 맡은 vCenter 없음 · 재시작하면 다시 뜹니다\)$/);
  assert.ok(!h.warnText.includes('다시 시도'));
  assert.equal(disp.versionHaltReason('vc-2').startsWith('포탈 코드가 디스크에서 바뀌었습니다'), true);
  assert.equal(disp.versionHaltReason('vc-1'), null);
  // 멈춤이 풀려도(여기서는 상태를 되돌림) 스스로 옮기지 않는다 — 사람이 '다시 배정' 을 눌러야 나뉜다(옮기기를 미뤄 두었다가 엉뚱한 때 도는 일이 없다 — 재확인 반증 L-1)
  sup.fixed = true; Object.assign(sup.states.get('vc-2'), { state: 'ready', haltKind: null, haltReason: '', haltedAt: null });
  await disp.syncVcenterWorkers(reg);
  await disp.syncVcenterWorkers(reg, { weightOf: (id) => (id === 'a' ? 9_000 : 1) });
  assert.deepEqual([by('vc-1'), by('vc-2')], [4, 0]);
  st.cfg = { enabled: true, count: 1, pins: {} }; await disp.syncVcenterWorkers(reg);
  st.cfg = { enabled: true, count: 2, pins: {} }; await disp.syncVcenterWorkers(reg);
  assert.deepEqual([by('vc-1'), by('vc-2')], [4, 0], '수를 줄였다 늘려도 옮기지 않는다');
  disp.requestVcenterRebalance(); await disp.syncVcenterWorkers(reg);
  assert.deepEqual([by('vc-1'), by('vc-2')], [2, 2]);
  // 가리는 것은 **멈춘** 작업자뿐이다 — 다시 띄우는 중(backoff · starting)인 작업자는 곧 돌아오므로 새 vCenter 를 받는다(가리면 한쪽으로 쏠린다)
  const onVc1 = disp.vcenterWorkerStatus().assign.find((x) => x.worker === 'vc-1').id;
  Object.assign(sup.states.get('vc-2'), { state: 'backoff' });
  await disp.syncVcenterWorkers([...reg, ...REG(['z'])], { weightOf: (id) => (id === onVc1 ? 9_000 : 1) });
  assert.equal(disp.vcenterWorkerStatus().assign.find((x) => x.id === 'z').worker, 'vc-2');
  Object.assign(sup.states.get('vc-2'), { state: 'ready' });
  await disp.syncVcenterWorkers(reg);
  // 계속 죽어 멈춘 것은 '다시 시도' · 자주 다시 뜨는 작업자(긴 창 안 3번 이상 — 멈춤 기준에는 못 미친다) · 작업자 쪽 장애로 오래된 vCenter
  Object.assign(sup.states.get('vc-1'), { recentExits: disp.FLAPPY_EXITS });
  Object.assign(sup.states.get('vc-2'), { recentExits: disp.FLAPPY_EXITS - 1 });
  sup.mode.set('a', 'gone'); await disp.collectVcenter(reg[0]).catch(() => {});
  h = disp.collectWorkersHealthStatus();
  assert.equal(h.warn, true);
  assert.equal(h.warnText, `자주 다시 뜨는 작업자 vc-1(최근 1시간 ${disp.FLAPPY_EXITS}번) — 포탈 로그에서 ‘[collect-worker]’ 로 시작하는 줄(끝난 까닭 · 출력)을 확인하세요 / 작업자 쪽 장애로 값이 오래된 vCenter 1곳`);
  sup.mode.set('a', 'ok'); await disp.collectVcenter(reg[0]);
  Object.assign(sup.states.get('vc-1'), { recentExits: 0, state: 'halted', haltKind: 'deaths', haltReason: '60분 안에 6번 끝났습니다(마지막: 종료 코드 1)' });
  h = disp.collectWorkersHealthStatus();
  assert.match(h.warnText, /^멈춘 작업자 vc-1\(그 vCenter 는 포탈이 직접 수집 — 설정 › 수집 작업자에서 다시 시도\)$/);

  // 결과 정제(보안 N3): id · vcenterId 는 글자일 때만 — 배열 · 객체 · 수는 버린다(글자로 바꾸면 남의 id 가 되거나 던진다)
  const dirty = { vcenter: { id: 'x' }, hosts: [], datastores: [], networks: [], alarms: [{ name: 'id 없는 알람' }],
    vms: [{ id: 'vc-a:vm-1', vcenterId: 'vc-a' }, { id: ['vc-b:vm-0'] }, { id: { toString: 1 } }, { id: 7 }, { id: 'vc-a:vm-2', vcenterId: ['vc-a'] }, { id: 'vc-b:vm-9' }, { id: 'vc-a:vm-3' }, null, 'x', [1]] };
  const clean = disp.sanitizeWorkerData(dirty, 'vc-a');
  assert.deepEqual(clean.vms, [{ id: 'vc-a:vm-1', vcenterId: 'vc-a' }, { id: 'vc-a:vm-3', vcenterId: 'vc-a' }]);
  assert.deepEqual(clean.alarms, [{ name: 'id 없는 알람', vcenterId: 'vc-a' }], 'id 가 없는 원소(알람)는 받는다');
  assert.equal(clean.vcenter.id, 'vc-a');
});

test('재확인 — 화면 본문: 꼬리는 로그 조회와 같은 가림을 거친다 · 멈춘 종류 · 알림 문구는 멈춘 까닭에 맞게', SLOW_TEST, async () => {
  const view = (workers) => buildVcenterWorkerView({ status: { enabled: true, configured: { enabled: true, count: 0, pins: {} }, cores: 16, workers, assign: [] }, registry: [], env: { now: 1 } }).workers;
  // 보안 N1: 같은 줄이 /admin/logs 에서는 가려지는데 여기서는 원문이었다
  const secrets = ['GET https://svc:p4ssw0rd@vc.example/x 실패', 'Authorization: Basic c2VjcmV0', '{"password":"p4ss"}', 'Bearer abc.def.ghi', '[vmcfg] vc-a 갱신 실패: SOAP 500'];
  const w = view([{ name: 'vc-1', state: 'halted', haltKind: 'version', haltTail: secrets, tail: [], recentExits: 4 }, { name: 'vc-2', state: 'halted', haltTail: [] }, { name: 'vc-3', state: 'ready', haltKind: 'version' }]);
  const out = w[0].tail.join('\n');
  for (const leak of ['p4ssw0rd', 'c2VjcmV0', 'p4ss"', 'abc.def.ghi']) assert.ok(!out.includes(leak), `꼬리에 ${leak} 이 실리지 않는다`);
  assert.equal(w[0].tail[4], '[vmcfg] vc-a 갱신 실패: SOAP 500', '비밀이 아닌 줄은 그대로');
  assert.deepEqual(w.map((x) => [x.haltKind, x.recentExits]), [['version', 4], ['deaths', null], [null, null]]);
  const alerts = await import('../src/alerts.js');
  const cfg = { ...alerts.loadAlertConfig(), rules: { ...alerts.loadAlertConfig().rules, vcenterDown: { enabled: true } } };
  const snap = { vcenters: [], hosts: [], vms: [], datastores: [], alarms: [] };
  const got = alerts.evaluate(snap, cfg, { workers: { enabled: true, halted: [{ name: 'vc-1', kind: 'version', reason: '판이 다릅니다', vcenters: 3 }, { name: 'vc-2', kind: 'deaths', reason: '10분 안에 5번', vcenters: 2 }] } }).filter((x) => x.key.startsWith('cworker:'));
  assert.ok(got[0].detail.endsWith('(포탈을 재시작하면 작업자가 다시 뜹니다)') && !got[0].detail.includes('다시 시도'));
  assert.ok(got[1].detail.endsWith('(설정 › 수집 작업자에서 원인을 확인하고 ‘다시 시도’)'));
  assert.ok(got[0].detail.includes('담당 vCenter 3곳은 이 포탈이 직접 수집 중입니다'));
  const none0 = alerts.evaluate(snap, cfg, { workers: { enabled: true, halted: [{ name: 'vc-3', kind: 'deaths', reason: 'x', vcenters: 0 }] } }).find((x) => x.key === 'cworker:vc-3');
  assert.ok(none0.detail.includes('맡은 vCenter 는 없습니다') && !none0.detail.includes('0곳'), none0.detail);
  // 서비스 점검: 설정은 켜졌는데 다른 까닭(환경 변수 · 코어 · 대상 없음)으로 돌지 않으면 그 까닭을 말한다('설정에서 꺼짐' 이라 단정하지 않는다)
  const { pollerCheck } = await import('../src/health/services.js');
  mkDisp({ cfg: { enabled: true, count: 0, pins: {} }, over: { unlocked: () => false } });
  await disp.syncVcenterWorkers(REG(['a']));
  const offBy = disp.collectWorkersHealthStatus();
  assert.deepEqual({ en: offBy.enabled, has: offBy.offText.startsWith('환경 변수 COLLECT_WORKERS_DISABLE 로') }, { en: false, has: true });
  assert.deepEqual({ st: pollerCheck(offBy).status, d: pollerCheck(offBy).detail.startsWith('비활성 — 환경 변수 COLLECT_WORKERS_DISABLE 로') }, { st: 'off', d: true });
  mkDisp({ cfg: { enabled: false, count: 0, pins: {} } });
  await disp.syncVcenterWorkers(REG(['a']));
  assert.equal(disp.collectWorkersHealthStatus().offText, undefined);
  assert.equal(pollerCheck(disp.collectWorkersHealthStatus()).detail, '비활성(설정에서 꺼짐)');
  assert.equal(pollerCheck({ enabled: false }).detail, '비활성(설정에서 꺼짐)', '다른 폴러의 꺼짐 문구는 그대로');
});

test('재확인 — 포탈 출력이 밀리면 작업자 쪽 읽기를 멈췄다가 비워지면 잇는다: 출력마다 대기 하나 · 끊겨도 푼다(공용 waitDrain)', async () => {
  const mkOut = () => Object.assign(new EventEmitter(), { writableNeedDrain: true, destroyed: false, closed: false });
  const mkSrc = () => ({ paused: 0, resumed: 0, pause() { this.paused += 1; }, resume() { this.resumed += 1; } });
  const out = mkOut(); const a = mkSrc(); const b = mkSrc();
  sv._holdUntilDrainForTest(out, a); sv._holdUntilDrainForTest(out, a); sv._holdUntilDrainForTest(out, b);
  assert.deepEqual([a.paused, b.paused, a.resumed], [1, 1, 0], '스트림마다 한 번만 멈춘다(틀마다가 아니다)');
  assert.equal(out.listenerCount('drain'), 1, '출력마다 대기 하나 — 스트림 수만큼 리스너를 달지 않는다');
  out.emit('drain'); await tick(); await tick();
  assert.deepEqual([a.resumed, b.resumed], [1, 1], '비워지면 함께 푼다');
  assert.equal(out.listenerCount('drain') + out.listenerCount('close') + out.listenerCount('error'), 0, '건 리스너를 모두 뗀다');
  // 다시 밀리면 새 묶음으로 같은 스트림을 또 멈춘다 · 출력이 끊겨도(close) 풀린다(멈춘 채 남지 않는다)
  sv._holdUntilDrainForTest(out, a);
  assert.equal(a.paused, 2);
  out.emit('close'); await tick(); await tick();
  assert.equal(a.resumed, 2);
});
