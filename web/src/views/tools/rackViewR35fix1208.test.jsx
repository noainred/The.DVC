// 랙 실장도 35회차 R35W-1(낮음 · 33회차 수정이 만든 것 — W 에이전트 Chromium 재현 · 메인 코드 확인) 회귀.
//   기록 지우기가 주소 · 태그를 지운 뒤 원장 시리얼에서 멈추면 서버는 503 `maskPartial`(+ removed)로 답한다(33회차 R33S-1). 화면 흐름(`forgetFlow`)은 실패를 모두
//   '안 지웠거나 모름' 으로 보고 진행 중 집계에 표식만 남겼다 — 돌고 있는 집계가 없으면 다시 세지 않아, 오류 상자는 '주소 · 태그 n건은 지웠지만 …' 인데
//   위 집계 타일('지금 가려져 보이는 글') · 걸린 글 표는 지우기 전 값 그대로였다('다시 세기' 를 눌러야 맞았다 — W 재현 32 → 32 → 손으로 31).
//   고침: `forgetPartiallyDone(e)`(503 maskPartial) 이면 성공과 같게 `changed(mark)`. 시한 · 끊김 · 그 밖 실패는 그대로 표식만(25회차 — 무거운 집계를 짐작으로 보내지 않는다).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from '../../api.js';
import * as V from './rackView.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const tick = (ms = 0) => new Promise((res) => { setTimeout(res, ms); });
const gate = () => { let open; const p = new Promise((res) => { open = res; }); return { p, open }; };
const REASON = '주소 · 태그 1건은 지웠지만 원장 시리얼 기록은 지우지 못했습니다 — 원장을 다시 여는 중입니다. 잠시 뒤 원장 시리얼만 다시 지우세요.';
const partial = () => new HttpError(REASON, { status: 503, path: '/tools/rack/op', body: { ok: false, code: 'maskPartial', reason: REASON, removed: 1 } });
const http = (status, body) => new HttpError('x', { status, path: '/tools/rack/op', body });

describe('R35W-1: forgetPartiallyDone — 일부는 지운 실패인가', () => {
  it('503 maskPartial 만 참', () => {
    expect(V.forgetPartiallyDone(partial())).toBe(true);
    expect(V.forgetPartiallyDone({ status: 503, body: { code: 'maskPartial' } })).toBe(true);
  });
  it('그 밖은 거짓 — 안 지움(maskUnavailable · 재료 공백 · ledgerBusy · 400 · 403) · 모름(시한 · 끊김) · 다른 상태의 같은 코드 · 꼴이 틀린 코드', () => {
    for (const e of [
      http(503, { code: 'maskUnavailable', reason: '기록은 지우지 않았습니다.' }), http(503, { code: 'materialGap' }), http(503, { code: 'ledgerBusy', reason: 'r' }),
      http(503, null), http(503, {}), http(400, { code: 'maskPartial' }), http(500, { code: 'maskPartial' }), http(502, { code: 'maskPartial' }),
      http(503, { code: ['maskPartial'] }), http(503, { code: 'maskpartial' }),
      new Error('시한'), null, undefined, {},
    ]) expect(V.forgetPartiallyDone(e)).toBe(false);
  });
});

describe('R35W-1: forgetFlow 순서', () => {
  const mk = (log, over = {}) => ({
    items: [{ kind: 'h', key: 'a.example' }, { kind: 's', key: 'x1' }],
    post: async () => { log.push('post'); throw partial(); },
    alive: () => true, stale: () => { log.push('stale'); return 7; },
    sent: () => log.push('sent'), fail: (e) => log.push(['fail', e?.body?.code ?? e?.message]), reload: async () => { log.push('reload'); },
    changed: (m) => log.push(['changed', m]), ...over,
  });
  it('일부만 지움 — stale → fail(오류 상자 · 목록 비움은 34회차 그대로) → changed(stale 의 표) · 결과는 failed · 다시 읽기는 보내지 않는다', async () => {
    const log = [];
    expect(await V.forgetFlow(mk(log))).toBe('failed');
    expect(log).toEqual(['post', 'stale', ['fail', 'maskPartial'], ['changed', 7]]);
  });
  it('일부만 지움이라도 창이 닫혔으면 — 표식만(실패 알림 · 다시 세기 없음 — R22W-3 · R26W-1 그대로)', async () => {
    const log = [];
    expect(await V.forgetFlow(mk(log, { alive: () => false }))).toBe('failed');
    expect(log).toEqual(['post', 'stale']);
  });
  it('대조 — 시한(모름) · 안 지움(maskUnavailable)은 예전처럼 다시 세지 않는다', async () => {
    for (const err of [new Error('시한'), http(503, { code: 'maskUnavailable', reason: 'r' })]) {
      const log = [];
      expect(await V.forgetFlow(mk(log, { post: async () => { log.push('post'); throw err; } }))).toBe('failed');
      expect(log).toEqual(['post', 'stale', ['fail', err?.body?.code ?? err.message]]);
    }
  });
  it('stale 없는 호출(옛 꼴)도 — changed(undefined)', async () => {
    const log = [];
    expect(await V.forgetFlow(mk(log, { stale: undefined }))).toBe('failed');
    expect(log).toEqual(['post', ['fail', 'maskPartial'], ['changed', undefined]]);
  });
});

describe('R35W-1: 창 배선 그대로(sharedRun · stale · since) — 집계가 실제로 다시 돈다', () => {
  function harness() {
    const st = { started: 0, gates: [] };
    const flow = V.sharedRun(async () => { st.started += 1; const g = gate(); st.gates.push(g); return g.p; });
    const w = { data: null, alive: true };
    flow.subscribe((ev) => { if ('data' in ev) w.data = ev.data; });
    flow.join();
    const forget = (over = {}) => V.forgetFlow({
      items: [{ kind: 'h', key: 'a.example' }], post: async () => { throw partial(); }, alive: () => w.alive,
      sent: () => {}, fail: () => {}, reload: async () => {}, stale: flow.stale, changed: flow.since, ...over,
    });
    return { st, flow, w, forget };
  }
  it('집계가 돌고 있지 않으면 — 일부만 지움 뒤 한 번 더 센다(W 재현: 예전엔 집계 요청 0)', async () => {
    const { st, flow, w, forget } = harness();
    st.gates[0].open({ n: 32 }); await tick(); await tick();
    expect(w.data).toEqual({ n: 32 });
    expect(flow.running).toBe(false);
    expect(await forget()).toBe('failed');
    expect(st.started).toBe(2);
    st.gates[1].open({ n: 31 }); await tick(); await tick();
    expect(w.data).toEqual({ n: 31 });
  });
  it('지우기 전에 시작한 집계가 돌고 있으면 — 끝난 뒤 한 번 더(낡은 값에서 멈추지 않는다) · 그 사이 또 보내지 않는다', async () => {
    const { st, flow, w, forget } = harness();
    expect(flow.running).toBe(true);
    expect(await forget()).toBe('failed');
    expect(st.started).toBe(1);
    st.gates[0].open({ n: 32 }); await tick(); await tick();
    expect(st.started).toBe(2);
    st.gates[1].open({ n: 31 }); await tick(); await tick();
    expect(w.data).toEqual({ n: 31 });
    expect(st.started).toBe(2);
  });
  it('대조 — 시한 실패는 집계가 돌고 있지 않으면 다시 세지 않는다(25회차 설계 그대로)', async () => {
    const { st, forget } = harness();
    st.gates[0].open({ n: 32 }); await tick(); await tick();
    expect(await forget({ post: async () => { throw new Error('시한'); } })).toBe('failed');
    expect(st.started).toBe(1);
  });
});

describe('R35W-1: 배선 — 기록 관리 절은 여전히 stale · since 를 넘긴다(실패 갈래도 같은 함수로 다시 센다)', () => {
  it('RackMaskCensus.jsx', () => {
    const src = fs.readFileSync(path.join(here, 'RackMaskCensus.jsx'), 'utf8');
    expect(src).toMatch(/\n\s+stale: census\.stale,\n\s+changed: census\.since,\n\s+\}\);/);
  });
});
