// 랙 실장도 66회차 W 확정(낮음) 회귀. 서버 몫(R66S-1 iDRAC 주소 꼴 · R66W-2 온보딩 분석 주소 키)은 rackR66fix1221 · rackR66W2fix1221.
//   R66W-1(W 변이 · Chromium 재현 · 메인 재현 — 65회차 시험의 공백): 65회차 R65W-1 숨김 맞춤 가운데 '되살림만'(removedIds 빈 배열 — 지운 전산실을 되돌리기가 되살림 ·
//     되돌리기의 되돌리기) 갈래와 '다른 법인을 보는 중 되돌리기' 갈래가 웹 시험에 묶여 있지 않아, 그 갈래를 끄는 변이 셋(W7 · W21 · W23)이 랙 웹 시험 61파일 743건을
//     모두 통과했다(W Chromium: 되살린 전산실 탭이 '다시 시도' 전까지 숨음 · 다른 법인에서 돌아오면 없앤 데이터센터가 골라져 '+ 전산실' 404). 동작은 65회차 판이 맞다 — 시험만 더한다.
import { describe, it, expect } from 'vitest';
import * as V from './rackView.js';

const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

// 실제 latestLoader 와 goneRestore 로 부모 몸통을 돌린다 — corpNow 는 지금 보고 있는 법인
function harness({ corpNow = 'kr' } = {}) {
  const fetches = []; const st = { shown: 0, drawn: null, gone: null };
  const load = V.latestLoader(() => { const g = gate(); fetches.push(g); return g.p; }, { ok: (t, my) => { st.shown = my; st.drawn = t; }, fail: () => {} });
  const ev = [];
  const io = {
    signal: (c) => ev.push(['signal', c]), corpNow: () => corpNow, closeIfOpen: () => ev.push(['close']), say: (k) => ev.push(['say', k]),
    loadRoom: () => Promise.resolve(null), loadTree: load, treeSeqNow: () => load.seq(),
    regone: (ch, need) => { ev.push(['regone', need]); st.gone = V.goneRestore(st.gone, ch, need, st.shown); },
  };
  const visible = (list) => { const hid = V.goneHidden(st.gone, st.shown); return (st.drawn?.[list] || []).filter((x) => !hid.has(x.id)).map((x) => x.id); };
  return { fetches, st, load, io, ev, visible };
}

describe('R66W-1 되살림만(removedIds 빈 배열) — 앞서 지워 숨긴 전산실을 되돌리기가 되살리면 목록 읽기가 실패해도 곧바로 보인다', () => {
  it('지우기(목록 실패) → 되돌리기 응답 { removedIds: [], revivedIds: [r1] } → 목록 다시 실패 — r1 탭이 보인다(변이 W7: 다시 시도 전까지 숨음)', async () => {
    const h = harness();
    h.load(); h.fetches[0].open({ sites: [{ id: 's1' }], rooms: [{ id: 'r1' }, { id: 'r2' }] }); await tick();
    // 지우기 성공 · 그 뒤 목록 읽기 실패 — r1 은 숨김(지우기와 같은 표)
    h.st.gone = V.goneAdd(h.st.gone, 'r1', 2, h.st.shown);
    h.load(); h.fetches[1].fail(new Error('503')); await tick();
    expect(h.visible('rooms')).toEqual(['r2']);
    const p = V.restoredParentRun({ text: 't', forCorp: 'kr', from: null, changed: { removedIds: [], revivedIds: ['r1'] } }, h.io);
    await tick();
    expect(h.ev.filter((e) => e[0] === 'regone')).toEqual([['regone', 3]]);
    h.fetches[2].fail(new Error('503')); await p;
    expect(h.visible('rooms')).toEqual(['r1', 'r2']);
  });
  it('되돌리기의 되돌리기(목록 내내 실패) — 첫 응답이 없앤 데이터센터를 둘째 응답(removedIds: [])이 되살리면 고르기에 다시 보인다', async () => {
    const h = harness();
    h.load(); h.fetches[0].open({ sites: [{ id: 's1' }, { id: 's9' }], rooms: [] }); await tick();
    const p1 = V.restoredParentRun({ text: 't', forCorp: 'kr', from: null, changed: { removedIds: ['s9'], revivedIds: [] } }, h.io);
    await tick(); h.fetches[1].fail(new Error('503')); await p1;
    expect(h.visible('sites')).toEqual(['s1']);
    const p2 = V.restoredParentRun({ text: 't', forCorp: 'kr', from: null, changed: { removedIds: [], revivedIds: ['s9'] } }, h.io);
    await tick(); h.fetches[2].fail(new Error('503')); await p2;
    expect(h.visible('sites')).toEqual(['s1', 's9']);
  });
});

describe('R66W-1 다른 법인을 보는 중 되돌리기 — 알림은 그 법인을 볼 때만 · 숨김 맞춤은 언제나(돌아왔을 때 없앤 데이터센터가 골라지지 않게)', () => {
  it('forCorp ≠ corpNow — 닫기 · 알림 없음 · regone 은 부른다 · 원래 법인으로 돌아와 그린 옛 목록에서도 없앤 데이터센터는 숨김(변이 W23: 골라져 404)', async () => {
    const h = harness({ corpNow: 'pl' });
    h.load(); h.fetches[0].open({ sites: [{ id: 's1' }, { id: 'sAA' }], rooms: [] }); await tick();
    const p = V.restoredParentRun({ text: 't', forCorp: 'kr', from: null, changed: { removedIds: ['sAA'], revivedIds: [] } }, h.io);
    await tick();
    expect(h.ev).toEqual([['signal', 'kr'], ['regone', 2]]);
    h.fetches[1].fail(new Error('503')); await p;
    expect(h.visible('sites')).toEqual(['s1']);
  });
});

describe('R66W-1 versionRestoreRun — 응답의 removedIds · revivedIds 를 비어 있어도 그대로 셋째 인자로(변이 W21: 없앤 것이 없으면 null)', () => {
  const run = async (resp) => {
    const ev = [];
    const io = {
      post: async () => ({ ok: true, restoredFrom: 2, latestId: 5, ...resp }),
      reload: async () => { ev.push(['reload']); }, setBusy() {}, setMsg() {}, setConfirm() {}, refreshDetail() {}, clearPick() {},
      onRestored: (text, c, ch) => ev.push(['restored', c, ch]), onFailed: () => ev.push(['failed']),
    };
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 4 }, io)).toBe('ok');
    return ev;
  };
  it('되살림만 · 둘 다 빈 배열', async () => {
    expect(await run({ removedIds: [], revivedIds: ['r1'] })).toEqual([['restored', 'kr', { removedIds: [], revivedIds: ['r1'] }], ['reload']]);
    expect(await run({ removedIds: [], revivedIds: [] })).toEqual([['restored', 'kr', { removedIds: [], revivedIds: [] }], ['reload']]);
  });
});
