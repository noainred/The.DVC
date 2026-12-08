// 랙 실장도 24회차(전체 디버깅 6회차) 화면 · 시험 축 수정의 회귀.
//   R24W-1 가림 집계 창을 닫고 곧바로 다시 열면 새 창이 닫힌 창의 집계(서버는 연결이 끊겨도 동시 1건 잠금을 쥔 채 끝까지 센다)와 겹쳐 보냈다 —
//          브라우저가 같은 주소 GET 을 붙잡아 20초 시한 · 다시 보내기가 409 를 받고 수치 없이 오류 상자만 남았다(23회차 R23W-1 은 창마다 한 번에 하나였다).
//          진행 중 집계는 모듈의 흐름 하나(`sharedRun`)가 쥐고 다시 연 창이 이어 받는다 · 요청은 긴 시한 · 다시 보내지 않음.
//   R24W-2 창 본문의 상태 갈래(불러오는 중 · 오류만 · 수치 · 오류 + 옛 수치 · 바쁨 글)를 그려 보는 시험이 없었다(변이 W12~W15 · W18 생존) — 본문을 떼어 렌더로.
//   (R24W-3 은 `views/perfClientLogic.test.js` — Loading 의 서버 문턱 받기 배선)
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { RackMaskCensusView, CENSUS_FETCH_OPTS } from './RackMaskCensus.jsx';

const h = React.createElement;
const here = path.dirname(new URL(import.meta.url).pathname);
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const CENSUS = strip(fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8'));
const tick = (ms = 0) => new Promise((res) => { setTimeout(res, ms); });
const gate = () => { let open; const p = new Promise((res) => { open = res; }); return { p, open }; };
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

describe('R24W-1: 진행 중 집계는 모듈의 흐름 하나(sharedRun)', () => {
  const mk = () => {
    const st = { started: 0, finished: 0, running: 0, maxRunning: 0, gates: [] };
    const run = async () => {
      st.started += 1; st.running += 1; st.maxRunning = Math.max(st.maxRunning, st.running);
      const g = gate(); st.gates.push(g);
      const v = await g.p;
      st.running -= 1; st.finished += 1;
      if (v instanceof Error) throw v;
      return v;
    };
    return { st, flow: V.sharedRun(run) };
  };
  const win = (flow) => { const ev = []; const off = flow.subscribe((e) => ev.push(e)); return { ev, off, data: () => ev.filter((e) => 'data' in e).map((e) => e.data) }; };

  it('창을 닫고 곧바로 다시 열면 — 새로 보내지 않고 앞 집계를 이어 받는다(닫힌 창은 받지 않는다)', async () => {
    const { st, flow } = mk();
    const a = win(flow); flow.join();
    await tick();
    expect(st.started).toBe(1);
    a.off();   // 닫기
    const b = win(flow);   // 곧바로 다시 열기 — 진행 중이면 곧바로 바쁨
    expect(b.ev).toEqual([{ busy: true }]);
    const p = flow.join();
    await tick();
    expect(st.started).toBe(1);   // 겹쳐 보내지 않는다(서버 동시 1건 잠금 · 409)
    st.gates[0].open({ n: 1 });
    await p;
    expect(b.data()).toEqual([{ n: 1 }]);
    expect(b.ev.at(-1)).toEqual({ busy: false });
    expect(a.data()).toEqual([]);   // 닫힌 창에는 쓰지 않는다
    expect(st.maxRunning).toBe(1);
    expect(flow.running).toBe(false);
  });

  it('다시 세기(refresh)는 돌고 있는 것을 버리지 않고 끝난 뒤 한 번 더 — 그 사이 바쁨을 끄지 않는다(깜빡임 없음)', async () => {
    const { st, flow } = mk();
    const a = win(flow);
    const p1 = flow.join();
    await tick();
    const p2 = flow.refresh(); const p3 = flow.refresh();   // 지운 뒤의 다시 세기 · 또 한 번 — 합쳐진다
    expect(p2).toBe(p1); expect(p3).toBe(p1);
    expect(flow.join()).toBe(p1);   // 진행 중 join 은 한 번 더를 만들지 않는다
    st.gates[0].open({ n: 1 });
    await tick();
    expect(st.finished).toBe(1);
    expect(st.started).toBe(2);
    st.gates[1].open({ n: 2 });
    await p1;
    expect(a.data()).toEqual([{ n: 1 }, { n: 2 }]);
    expect(a.ev.filter((e) => e.busy === false)).toHaveLength(1);   // 끝에 한 번만
    expect(a.ev.at(-1)).toEqual({ busy: false });
    expect(st.maxRunning).toBe(1);
    // 끝난 뒤 다시 세기는 새 흐름
    const p4 = flow.refresh();
    expect(p4).not.toBe(p1);
    await tick(); st.gates[2].open({ n: 3 }); await p4;
    expect(st.started).toBe(3);
  });

  it('한 번 더는 볼 창이 있을 때만 — 다 닫히면 보내지 않고 · 다시 연 창이 그 사이 들어오면 지운 뒤의 값을 받는다', async () => {
    const { st, flow } = mk();
    const a = win(flow); flow.join(); await tick();
    flow.refresh();   // 지운 뒤의 다시 세기 예약
    a.off();          // 그 사이 창을 닫음
    st.gates[0].open({ n: 1 }); await tick(); await tick();
    expect(st.started).toBe(1);   // 닫힌 창 때문에 한 번 더 보내지 않는다(22회차 R22W-3)
    expect(flow.running).toBe(false);
    // 다시 열면 새로(지운 뒤의 값)
    const b = win(flow); const p = flow.join(); await tick();
    expect(st.started).toBe(2);
    st.gates[1].open({ n: 2 }); await p;
    expect(b.data()).toEqual([{ n: 2 }]);
    // 지운 뒤 닫고 — 앞 집계가 끝나기 전에 다시 열면 그 창을 위해 한 번 더 돈다(지우기 전 값만 받고 끝나지 않는다)
    const c = win(flow); flow.join(); await tick();
    flow.refresh(); c.off();
    const d = win(flow); const q = flow.join(); await tick();
    st.gates[2].open({ n: 'before' }); await tick();
    expect(st.started).toBe(4);
    st.gates[3].open({ n: 'after' }); await q;
    expect(d.data()).toEqual([{ n: 'before' }, { n: 'after' }]);
  });

  it('실패는 오류로 알리고(약속은 거부되지 않는다) 다음 열기는 새로 돈다 · 구독자가 던져도 흐름은 멈추지 않는다', async () => {
    const { st, flow } = mk();
    const bad = flow.subscribe(() => { throw new Error('구독자 오류'); });
    const a = win(flow); const p = flow.join(); await tick();
    st.gates[0].open(new Error('409 다른 가림 집계가 진행 중')); await p;
    expect(a.ev.map((e) => Object.keys(e)[0])).toEqual(['busy', 'error', 'busy']);
    expect(String(a.ev[1].error.message)).toContain('409');
    bad();
    const p2 = flow.join(); await tick();
    expect(st.started).toBe(2);
    st.gates[1].open({ n: 1 }); await p2;
    expect(a.data()).toEqual([{ n: 1 }]);
    // run 이 동기로 던져도 · 아무것도 던지지 않아도(undefined) 오류로
    const f2 = V.sharedRun(() => { throw undefined; });
    const w2 = win(f2); await f2.join();
    expect(w2.ev.some((e) => 'error' in e && e.error instanceof Error)).toBe(true);
  });

  it('배선 — 흐름은 모듈에 하나 · 긴 시한 · 다시 보내지 않음 · 창은 구독 · 이어 받기 · 닫으면 끊기 · 다시 세기는 refresh(지운 뒤는 25회차 stale · since)', () => {
    expect(CENSUS_FETCH_OPTS).toEqual({ timeoutMs: 180_000, retries: 0 });
    expect(Object.isFrozen(CENSUS_FETCH_OPTS)).toBe(true);
    const head = CENSUS.slice(0, CENSUS.indexOf('export default function RackMaskCensus('));
    expect(head).toMatch(/\nconst census = sharedRun\(\(\) => fetchJson\('\/tools\/rack\/mask-census', \{\}, undefined, CENSUS_FETCH_OPTS\)\);\n/);
    expect((CENSUS.match(/fetchJson\('\/tools\/rack\/mask-census'/g) || []).length).toBe(1);
    expect(CENSUS).not.toMatch(/coalescedRun/);
    const body = CENSUS.slice(CENSUS.indexOf('export default function RackMaskCensus('), CENSUS.indexOf('export function RackMaskCensusView('));
    expect(body).toMatch(/useEffect\(\(\) => \{\n\s+const off = census\.subscribe\(\(ev\) => \{\n\s+if \('busy' in ev\) setBusy\(ev\.busy\);\n\s+if \('data' in ev\) \{ setData\(ev\.data\); setErr\(null\); \}\n\s+if \('error' in ev\) setErr\(ev\.error\);\n\s+\}\);\n\s+census\.join\(\);\n\s+return off;\n\s+\}, \[\]\);/);
    expect(body).toMatch(/const load = useCallback\(\(\) => \{ census\.refresh\(\); \}, \[\]\);/);
    expect(body).toMatch(/<RackMaskCensusView data=\{data\} err=\{err\} busy=\{busy\} onReload=\{load\} \/>/);
    expect(body).not.toMatch(/fetchJson|census\.join\(\)[\s\S]*census\.join\(\)/);
    const view = CENSUS.slice(CENSUS.indexOf('export function RackMaskCensusView('), CENSUS.indexOf('\nfunction SeenRecords('));
    expect(view).toContain('{...lockedButtonProps(busy, onReload, { ...btn, minWidth: 96 })}>');   // 31회차 R31W-1: 초점이 남는 잠금 · 32회차: 모양도 같은 도우미
    expect(view).toMatch(/<SeenRecords material=\{data\.material\} \/>/);   // 25회차 R25W-1: 지운 뒤 집계는 기록 절이 모듈 흐름에 직접(rackViewR25fix1208)
  });
});

describe('R24W-2: 가림 집계 본문(RackMaskCensusView) — 상태 갈래를 그린 결과', () => {
  const at = Date.UTC(2026, 11, 1, 3, 4, 5);
  const data = { at, corps: [{ id: 'kr', name: 'KR' }, { id: 'us', name: 'US' }], fields: { label: { total: 4, addr: 1, tag: 1, firstLabel: 0, altIp: 0 } }, sum: { total: 4, addr: 1, tag: 1, firstLabel: 0, altIp: 0 }, notes: 0, samples: [], material: null };
  const err = new Error('409 다른 가림 집계가 진행 중입니다');
  const noop = () => {};
  const draw = (p) => renderToStaticMarkup(h(RackMaskCensusView, { data: null, err: null, busy: false, onReload: noop, ...p }));
  const seen = `센 때 ${new Date(at).toLocaleString()} · 법인 2곳.`;
  const has = (html) => ({ loading: /class="loading"/.test(html), error: /class="error-box"/.test(html), tiles: text(html).includes('서로 다른 글'), seen: text(html).includes(seen), anySeen: text(html).includes('센 때') });

  it('불러오는 중(값 · 오류 없음) — 불러오는 중만 · 단추는 바쁨', () => {
    const html = draw({ busy: true });
    expect(has(html)).toEqual({ loading: true, error: false, tiles: false, seen: false, anySeen: false });
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*>세는 중…<\/button>/);
  });
  it('오류만(처음 세기 실패) — 오류 상자만(불러오는 중을 함께 그리지 않는다)', () => {
    const html = draw({ err });
    expect(has(html)).toEqual({ loading: false, error: true, tiles: false, seen: false, anySeen: false });
    expect(text(html)).toContain('409');
    expect(html).toMatch(/<button[^>]*>다시 세기<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled/);   // aria-disabled 도 없다
  });
  it('수치 — 받은 값의 센 때(data.at) · 타일 · 오류 · 불러오는 중 없음', () => {
    const html = draw({ data });
    expect(has(html)).toEqual({ loading: false, error: false, tiles: true, seen: true, anySeen: true });
  });
  it('오류 + 옛 수치(다시 세기 실패) — 오류 상자를 숨기지 않고 옛 센 때와 함께', () => {
    const html = draw({ data, err });
    expect(has(html)).toEqual({ loading: false, error: true, tiles: true, seen: true, anySeen: true });
    expect(html.indexOf('class="error-box"')).toBeLessThan(html.indexOf('서로 다른 글'));
  });
  it('다시 세는 중(옛 수치 · 바쁨) — 센 때를 숨기지 않고 단추만 바쁨', () => {
    const html = draw({ data, busy: true });
    expect(has(html)).toEqual({ loading: false, error: false, tiles: true, seen: true, anySeen: true });
    expect(html).toMatch(/<button[^>]*aria-disabled="true"[^>]*>세는 중…<\/button>/);
    expect((html.match(/세는 중…/g) || []).length).toBe(1);
  });
});
