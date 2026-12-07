// 랙 실장도 25회차(전체 디버깅 7회차) 화면 · 시험 축 수정의 회귀.
//   R25W-1 기록을 지운 직후(성공 문구를 보고 · 목록 다시 읽기 중) 창을 닫고 진행 중 집계 동안 다시 열면 다시 연 창이 지우기 전에 시작한 집계 값만 받고 멈췄다
//          (24회차 R24W-1 '이어 받기' 의 덜 고친 갈래 — '센 때' 는 지우기보다 뒤라 지운 값이 반영된 것처럼 읽혔다). 고침: 지우기가 끝나면 창이 닫혔어도 `stale()` ·
//          지운 뒤 다시 세기는 `since(표)` — 그 뒤 새로 시작한 집계가 있으면 또 세지 않는다.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as V from './rackView.js';

const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const CENSUS = strip(fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8'));

const tick = (ms = 0) => new Promise((res) => { setTimeout(res, ms); });
const gate = () => { let open; const p = new Promise((res) => { open = res; }); return { p, open }; };

/** 창 배선 그대로 — RackMaskCensus 의 effect(subscribe → join) · SeenRecords 의 forgetFlow(stale: census.stale · changed: census.since). */
function harness() {
  const st = { started: 0, gates: [] };
  const flow = V.sharedRun(async () => { st.started += 1; const g = gate(); st.gates.push(g); return g.p; });
  const openWin = () => {
    const w = { data: null, err: null, busy: false, alive: true };
    const off = flow.subscribe((ev) => {
      if ('busy' in ev) w.busy = ev.busy;
      if ('data' in ev) { w.data = ev.data; w.err = null; }
      if ('error' in ev) w.err = ev.error;
    });
    flow.join();
    w.close = () => { w.alive = false; off(); };
    return w;
  };
  const forget = (w, over = {}) => V.forgetFlow({
    items: [{ kind: 'h', key: 'old.example' }], post: async () => ({ removed: 1 }), alive: () => w.alive,
    sent: () => {}, fail: () => {}, reload: async () => {}, stale: flow.stale, changed: flow.since, ...over,
  });
  return { st, flow, openWin, forget };
}

describe('R25W-1: 지운 뒤 진행 중 집계는 낡았다 — 창이 닫혔어도 표시(stale) · 다시 연 창은 지운 뒤 값을 받는다', () => {
  it('성공 문구 뒤(다시 읽기 중) 닫고 진행 중 집계 동안 다시 열면 — 앞 집계가 끝난 뒤 한 번 더 돌아 지운 뒤 값을 받는다', async () => {
    const { st, flow, openWin, forget } = harness();
    const w1 = openWin(); await tick();
    st.gates[0].open({ n: 'first' }); await tick();
    flow.refresh(); await tick();                           // 다시 세기 — 집계 2 가 돈다(지우기 전 재료)
    expect(st.started).toBe(2);
    const reloadGate = gate(); const msgs = [];
    const done = forget(w1, { sent: () => msgs.push('1건을 지웠습니다'), reload: () => reloadGate.p });
    await tick();
    expect(msgs).toEqual(['1건을 지웠습니다']);
    w1.close();                                              // 성공 문구를 보고 닫는다(다시 읽기 중)
    const w2 = openWin(); await tick();                      // 곧바로 다시 연다 — 집계 2 를 이어 받는다(새로 보내지 않는다)
    expect(st.started).toBe(2);
    expect(w2.busy).toBe(true);
    reloadGate.open(); expect(await done).toBe('closed');
    st.gates[1].open({ n: 'before-forget' }); await tick(); await tick();
    expect(st.started).toBe(3);                              // 고치기 전: 2 에서 멈추고 w2 는 'before-forget' · 바쁨 끝
    expect(w2.busy).toBe(true);
    expect(w2.data).toBe(null);                              // 낡은 세기의 값은 알리지 않는다(지우기 전 수치가 지우기 뒤 '센 때' 를 달고 보이지 않게)
    st.gates[2].open({ n: 'after-forget' }); await tick(); await tick();
    expect(w2.data).toEqual({ n: 'after-forget' });
    expect(w2.busy).toBe(false);
  });
  it('지우기 요청 중에 닫아도(성공 문구 전) 같다 — 표시는 창이 닫힌 뒤에도 한다', async () => {
    const { st, flow, openWin, forget } = harness();
    const w1 = openWin(); await tick();
    st.gates[0].open({ n: 'first' }); await tick();
    flow.refresh(); await tick();
    const postGate = gate();
    const done = forget(w1, { post: () => postGate.p });
    w1.close();
    const w2 = openWin(); await tick();
    postGate.open({ removed: 1 }); expect(await done).toBe('closed');
    st.gates[1].open({ n: 'before-forget' }); await tick(); await tick();
    expect(st.started).toBe(3);
    expect(w2.data).toBe(null);
    st.gates[2].open({ n: 'after-forget' }); await tick(); await tick();
    expect(w2.data).toEqual({ n: 'after-forget' });
  });
  it('닫힌 창은 새로 보내지 않는다(R22W-3 그대로) — 다 닫힌 채 앞 집계가 끝나면 한 번 더 없음 · 다음 열기가 새로 센다', async () => {
    const { st, flow, openWin, forget } = harness();
    const w1 = openWin(); await tick();
    const done = forget(w1, { post: async () => { w1.close(); return { removed: 1 }; } });
    expect(await done).toBe('closed');
    expect(st.started).toBe(1);
    st.gates[0].open({ n: 'before-forget' }); await tick(); await tick();
    expect(st.started).toBe(1);                              // 볼 창이 없다 — 보내지 않는다
    expect(flow.running).toBe(false);
    const w2 = openWin(); await tick();
    expect(st.started).toBe(2);
    st.gates[1].open({ n: 'after-forget' }); await tick();
    expect(w2.data).toEqual({ n: 'after-forget' });
  });
  it('진행 중 집계가 없을 때 닫힌 창의 지우기는 아무것도 보내지 않는다(stale 은 새로 보내지 않는다)', async () => {
    const { st, openWin, forget } = harness();
    const w1 = openWin(); await tick();
    st.gates[0].open({ n: 'first' }); await tick();
    expect(await forget(w1, { post: async () => { w1.close(); return { removed: 1 }; } })).toBe('closed');
    await tick();
    expect(st.started).toBe(1);
  });
  it('지우기가 실패해도(시한 · 끊김이면 서버가 지웠을 수 있다) 진행 중 집계를 낡았다고 표시한다', async () => {
    const { st, flow, openWin, forget } = harness();
    const w1 = openWin(); await tick();
    const fail = vi.fn();
    expect(await forget(w1, { post: async () => { throw new Error('시한'); }, fail })).toBe('failed');
    expect(fail).toHaveBeenCalledTimes(1);
    st.gates[0].open({ n: 'maybe-stale' }); await tick(); await tick();
    expect(st.started).toBe(2);
    expect(w1.data).toBe(null);
    expect(w1.busy).toBe(true);
    st.gates[1].open({ n: 'fresh' }); await tick();
    expect(w1.data).toEqual({ n: 'fresh' });
    expect(flow.running).toBe(false);
  });
  it('창이 열린 채 — 지우기 뒤 이미 새로 시작한 집계가 있으면 다시 읽기 뒤 또 세지 않는다(중복 집계 없음)', async () => {
    const { st, flow, openWin, forget } = harness();
    const w1 = openWin(); await tick();                      // 집계 1 진행 중
    const reloadGate = gate();
    const done = forget(w1, { reload: () => reloadGate.p });
    await tick();
    st.gates[0].open({ n: 'before-forget' }); await tick(); await tick();
    expect(st.started).toBe(2);                              // 표시 덕에 집계 1 이 끝나자 집계 2(지운 뒤) 시작
    expect(w1.data).toBe(null);
    reloadGate.open(); expect(await done).toBe('done');      // changed(표) — 집계 2 가 표 뒤에 시작했다
    await tick();
    st.gates[1].open({ n: 'after-forget' }); await tick(); await tick();
    expect(st.started).toBe(2);                              // 고치기 전 꼴(무조건 refresh)이면 3
    expect(w1.data).toEqual({ n: 'after-forget' });
    expect(flow.running).toBe(false);
  });
  it('창이 열린 채 · 진행 중 집계가 없으면 — 다시 읽기가 끝난 **뒤** 한 번 센다(예전 그대로 — 표시가 앞당겨 보내지 않는다)', async () => {
    const { st, openWin, forget } = harness();
    const w1 = openWin(); await tick();
    st.gates[0].open({ n: 'first' }); await tick();
    const reloadGate = gate();
    const done = forget(w1, { reload: () => reloadGate.p });
    await tick(); await tick();
    expect(st.started).toBe(1);                              // 다시 읽기(흡수) 중에는 집계를 겹쳐 보내지 않는다
    reloadGate.open(); expect(await done).toBe('done');
    await tick();
    expect(st.started).toBe(2);
    st.gates[1].open({ n: 'after-forget' }); await tick();
    expect(w1.data).toEqual({ n: 'after-forget' });
  });
});

describe('R25W-1: sharedRun.stale · since 와 forgetFlow 순서', () => {
  it('stale — 진행 중이 없으면 보내지 않고 표(시작한 세기 수)만 돌려준다 · since(표) 는 그 뒤 시작한 세기가 없으면 refresh', async () => {
    let n = 0; const gates = [];
    const f = V.sharedRun(async () => { n += 1; const g = gate(); gates.push(g); return g.p; });
    expect(f.stale()).toBe(0);
    expect(f.running).toBe(false);
    expect(n).toBe(0);
    const evs = []; f.subscribe((ev) => evs.push(ev));
    expect(f.stale()).toBe(0);                               // 볼 창이 있어도 진행 중이 없으면 보내지 않는다
    await tick();
    expect(n).toBe(0);
    expect(f.running).toBe(false);
    const p = f.since(0); await tick();
    expect(n).toBe(1);                                       // 표 0 뒤 시작한 세기 없음 → 센다
    expect(f.stale()).toBe(1);                               // 진행 중 — 표 1 · 끝난 뒤 한 번 더
    const q = f.since(0); await tick();                      // 표 0 뒤 세기 1 이 시작했다 → 또 세지 않는다(돌고 있는 것을 돌려준다)
    expect(q).toBe(p);
    gates[0].open(1); await tick(); await tick();
    expect(n).toBe(2);                                       // stale 의 '한 번 더'
    gates[1].open(2); await p;
    expect(n).toBe(2);
    expect(evs).toEqual([{ busy: true }, { busy: true }, { data: 2 }, { busy: false }]);   // 낡은 세기(1)의 값은 알리지 않는다 · 바쁨은 이어진다
    await f.since(1);                                        // 표 1 뒤 세기 2 가 시작했고 끝났다 → 보내지 않는다
    expect(n).toBe(2);
    expect(f.running).toBe(false);
    f.since(undefined); await tick();                        // 표가 없으면(옛 호출) refresh 와 같다
    expect(n).toBe(3);
    gates[2].open(3); await tick();
  });
  it('낡은 세기만 알리지 않는다 — 다시 세기(refresh)의 중간 값은 예전대로 알리고 · 낡은 세기가 실패해도 그 오류는 알리지 않는다', async () => {
    let n = 0; const gates = [];
    const f = V.sharedRun(async () => { n += 1; const g = gate(); gates.push(g); return g.p; });
    const evs = []; f.subscribe((ev) => evs.push(ev));
    f.join(); await tick();
    f.refresh();
    gates[0].open('mid'); await tick(); await tick();
    expect(evs).toEqual([{ busy: true }, { data: 'mid' }, { busy: true }]);   // 24회차 그대로
    f.stale();
    gates[1].open(Promise.reject(new Error('낡은 세기 실패'))); await tick(); await tick();   // 약속을 거부된 약속으로 풀면 거부된다
    expect(n).toBe(3);
    expect(evs.some((e) => 'error' in e)).toBe(false);
    gates[2].open('fresh'); await tick(); await tick();
    expect(evs.slice(-2)).toEqual([{ data: 'fresh' }, { busy: false }]);
  });
  it('forgetFlow — 보낸 뒤 stale(창이 닫혔어도 · 실패해도) → sent → reload → changed(stale 의 표)', async () => {
    const log = []; let isAlive = true;
    const mk = (over = {}) => ({
      items: [{ kind: 't', key: 'A' }],
      post: async () => { log.push('post'); return { removed: 1 }; },
      alive: () => isAlive, stale: () => { log.push('stale'); return 7; },
      sent: () => log.push('sent'), fail: () => log.push('fail'), reload: async () => { log.push('reload'); },
      changed: (m) => log.push(['changed', m]), ...over,
    });
    expect(await V.forgetFlow(mk())).toBe('done');
    expect(log).toEqual(['post', 'stale', 'sent', 'reload', ['changed', 7]]);
    log.length = 0;
    expect(await V.forgetFlow(mk({ post: async () => { log.push('post'); isAlive = false; return {}; } }))).toBe('closed');
    expect(log).toEqual(['post', 'stale']);
    log.length = 0; isAlive = true;
    expect(await V.forgetFlow(mk({ post: async () => { log.push('post'); throw new Error('x'); } }))).toBe('failed');
    expect(log).toEqual(['post', 'stale', 'fail']);
    log.length = 0;
    expect(await V.forgetFlow(mk({ stale: undefined, changed: (m) => log.push(['changed', m]) }))).toBe('done');   // stale 없는 호출(옛 꼴)도 그대로
    expect(log).toEqual(['post', 'sent', 'reload', ['changed', undefined]]);
  });
  it('배선 — 기록 관리는 지운 뒤 집계를 모듈 흐름에 직접(stale · since) · 본문은 기록 절에 다시 세기를 넘기지 않는다', () => {
    const seen = CENSUS.slice(CENSUS.indexOf('\nfunction SeenRecords('), CENSUS.indexOf('export function SeenRecordsView('));
    expect(seen).toMatch(/\n\s+stale: census\.stale,\n\s+changed: census\.since,\n\s+\}\);/);
    expect(seen).toMatch(/function SeenRecords\(\{ material \}\) \{/);
    expect(seen).not.toMatch(/onChanged/);
    const view = CENSUS.slice(CENSUS.indexOf('export function RackMaskCensusView('), CENSUS.indexOf('\nfunction SeenRecords('));
    expect(view).toMatch(/<SeenRecords material=\{data\.material\} \/>/);
    expect(CENSUS.indexOf('const census = sharedRun(')).toBeLessThan(CENSUS.indexOf('\nfunction SeenRecords('));
  });
});
