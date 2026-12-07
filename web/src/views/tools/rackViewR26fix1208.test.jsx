// 랙 실장도 26회차(전체 디버깅 8회차) 화면 · 시험 축의 회귀.
//   R26W-1 25회차 시험은 '창이 닫혔어도 낡음 표시' 를 볼 창이 있는 순서로만 봤다 — 지우기 요청 중 닫고 → 볼 창 없이 응답(성공 · 실패) → 앞 집계가 끝나기 전 다시 여는 순서를
//          더한다(변이 MD 'stale 은 볼 창이 있을 때만' · MB '실패 표시는 창이 살아 있을 때만' 이 96건을 모두 통과했다).
//   관찰(문구 변이 생존 — 지금 코드는 맞다): 표본 생략 안내 · 기록의 '파일에 쓰는 중' · 표본의 법인 이름 · 가려져 보이는 글 타일의 경고색 · 바쁠 때 '보이는 것 모두 고르기' 잠금.
import { describe, it, expect } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as V from './rackView.js';
import { RackMaskCensusView, SeenRecordsView } from './RackMaskCensus.jsx';

const tick = (ms = 0) => new Promise((res) => { setTimeout(res, ms); });
const gate = () => { let open; const p = new Promise((res) => { open = res; }); return { p, open }; };
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

/** 창 배선 그대로 — rackViewR25fix1208 의 harness 와 같다. */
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

describe('R26W-1: 지우기 요청 중 닫기 → 볼 창 없이 응답 → 앞 집계가 끝나기 전 다시 열기', () => {
  for (const [name, post, outcome] of [
    ['성공', (g) => () => g.p, 'closed'],
    ['실패(시한 — 서버가 지웠을 수 있다)', (g) => () => g.p.then(() => { throw new Error('시한'); }), 'failed'],
  ]) {
    it(`${name} — 응답 때 볼 창이 없어도 진행 중 집계를 낡았다고 표시한다 · 다시 연 창은 지우기 전 값을 받지 않고 한 번 더 센 값을 받는다`, async () => {
      const { st, flow, openWin, forget } = harness();
      const w1 = openWin(); await tick();
      st.gates[0].open({ n: 'first' }); await tick();
      flow.refresh(); await tick();                          // 집계 2 — 지우기 전 재료로 돈다
      expect(st.started).toBe(2);
      const postGate = gate(); const fails = [];
      const done = forget(w1, { post: post(postGate), fail: (e) => fails.push(e) });
      w1.close();                                            // 지우기 요청 중 닫는다
      postGate.open({ removed: 1 });
      expect(await done).toBe(outcome);                      // 응답 — 이때 볼 창이 없다
      expect(fails).toEqual([]);                             // 닫힌 창에 실패를 알리지 않는다
      const w2 = openWin(); await tick();                    // 집계 2 가 끝나기 전에 다시 연다 — 이어 받는다(새로 보내지 않는다)
      expect(st.started).toBe(2);
      expect(w2.busy).toBe(true);
      st.gates[1].open({ n: 'before-forget' }); await tick(); await tick();
      expect(st.started).toBe(3);                            // 변이 MD · MB: 2 에서 멈추고 w2 가 'before-forget' 을 받았다
      expect(w2.data).toBe(null);
      expect(w2.busy).toBe(true);
      st.gates[2].open({ n: 'after-forget' }); await tick(); await tick();
      expect(w2.data).toEqual({ n: 'after-forget' });
      expect(w2.busy).toBe(false);
      expect(flow.running).toBe(false);
    });
  }
});

describe('관찰(26회차 문구 변이 생존) — 정직 문구 · 표시를 그린 결과로 고정', () => {
  const at = Date.UTC(2026, 11, 1, 3, 4, 5);
  const base = { at, corps: [{ id: 'kr', name: 'KR 법인' }], fields: { label: { total: 3, addr: 1, tag: 0, firstLabel: 0, altIp: 0 } }, sum: { total: 3, addr: 1, tag: 0, firstLabel: 0, altIp: 0 }, notes: 0, material: null };
  const sample = { corpId: 'kr', field: 'label', where: 'KR-1 › 3층 A', text: 'idrac-a1.mgmt.example 서버', hits: ['addr'] };
  const draw = (data) => renderToStaticMarkup(h(RackMaskCensusView, { data, err: null, busy: false, onReload: () => {} }));
  it('표본 생략 안내 — 서버가 더 있다고 하면 그 수를 적고, 없으면 적지 않는다', () => {
    expect(text(draw({ ...base, samples: [sample], sampleOmitted: 1234 }))).toContain('걸린 글 1건 (1,234건 더 있음 — 앞의 것만 보입니다)');
    const none = text(draw({ ...base, samples: [sample], sampleOmitted: 0 }));
    expect(none).toContain('걸린 글 1건');
    expect(none).not.toContain('더 있음');
  });
  it('표본의 법인 칸은 이름(목록에 없는 법인만 id)', () => {
    const html = draw({ ...base, samples: [sample, { ...sample, corpId: 'gone' }] });
    expect(html).toContain('<td>KR 법인</td>');
    expect(html).not.toContain('<td>kr</td>');
    expect(html).toContain('<td>gone</td>');
  });
  it('가려져 보이는 글이 있으면 그 타일만 경고색 · 없으면 경고색 없음', () => {
    const warnColor = '#fcd34d';
    const hot = draw({ ...base, samples: [] });
    const tileOf = (html, k) => html.slice(html.indexOf(`>${k}<`), html.indexOf(`>${k}<`) + 400);
    expect(tileOf(hot, '지금 가려져 보이는 글')).toContain(warnColor);
    expect(tileOf(hot, '서로 다른 글')).not.toContain(warnColor);
    const cold = draw({ ...base, sum: { ...base.sum, addr: 0 }, fields: { label: { ...base.fields.label, addr: 0 } }, samples: [] });
    expect(cold).not.toContain(warnColor);
  });
  const seenBase = { cap: { text: '본 적 있는 주소 1 · 태그 1(종류마다 상한 9)', warn: false }, sat: null, err: null, msg: '', sel: new Set(), items: [],
    onLoad: () => {}, onPickAll: () => {}, onForget: () => {}, onToggle: () => {} };
  const list = { stale: [{ kind: 'h', key: 'old-1.example', firstSeen: 1, pending: true }, { kind: 't', key: 'OLDTAG1', firstSeen: 2 }], staleTotal: 2 };
  const drawSeen = (p) => renderToStaticMarkup(h(SeenRecordsView, { ...seenBase, busy: false, list, ...p }));
  it('기록 목록 — 아직 파일에 쓰지 않은 값에만 \'파일에 쓰는 중\'', () => {
    const html = drawSeen({});
    const rows = html.split('<tr').filter((r) => r.includes('type="checkbox"'));
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain('· 파일에 쓰는 중');
    expect(text(rows[1])).not.toContain('파일에 쓰는 중');
  });
  it('바쁠 때는 \'보이는 것 모두 고르기\' 도 잠근다(지우는 동안 고른 것을 바꾸지 않게)', () => {
    const pick = (html) => html.match(/<button[^>]*>보이는 것 모두 고르기<\/button>/)[0];
    expect(pick(drawSeen({ busy: true }))).toMatch(/disabled=""/);
    expect(pick(drawSeen({ busy: false }))).not.toMatch(/disabled/);
    expect(pick(drawSeen({ busy: false, list: { stale: [], staleTotal: 0 } }))).toMatch(/disabled=""/);
  });
});
