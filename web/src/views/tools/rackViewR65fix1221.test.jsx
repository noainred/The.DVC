// 랙 실장도 65회차 W 확정 1건(낮음) 회귀. 서버 몫(R65S-1 iDRAC 주소 꼴 · 되돌리기 응답의 removedIds · revivedIds)은 rackR65fix1221.
//   R65W-1(W Chromium 재현 · 판 되돌리기 도입(11-20 `f8f8d91f`)부터 — 63회차 판과 A/B 같음): 판 되돌리기가 고른 데이터센터를 없앤 뒤 목록 다시 읽기가 실패하면
//     없어진 데이터센터가 골라진 채 '+ 전산실' · '데이터센터 이름 · 삭제' 가 열려 있었다(저장 → 404 '대상을 찾지 못했습니다') — 64회차 R64W-1 고침이 지우기 두 연산만 덮었다.
//     고침: 서버가 되돌리기 성공 응답에 없앤 · 되살린 데이터센터 · 전산실 id 를 싣고(`removedIds` · `revivedIds`) 부모 몸통(`restoredParentRun`)이 다시 읽기를 띄운 뒤
//     그 번호로 숨김 표(`gone` — 지우기와 같은 표)를 맞춘다(`goneRestore` — 없앤 것은 숨김 · 되살린 것은 숨김에서 뺌 — 앞서 지워 숨긴 전산실을 되살리면 보이게 · W 관찰).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import { stripComments } from '../../../../server/test/_stripComments.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = stripComments(fs.readFileSync(path.join(here, 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('R65W-1 goneRestore — 없앤 것은 그 번호까지 숨김 · 되살린 것은 숨김에서 뺌', () => {
  it('없앤 id 는 need 로 · 되살린 id 는 빼고 · 그린 번호 이하의 옛 줄은 버린다 · 새 Map', () => {
    const g0 = new Map([['old', 2], ['rX', 9], ['keep', 9]]);
    const g1 = V.goneRestore(g0, { removedIds: ['s1', 'r1'], revivedIds: ['rX'] }, 10, 3);
    expect([...g1]).toEqual([['keep', 9], ['s1', 10], ['r1', 10]]);
    expect(g1).not.toBe(g0); expect([...g0]).toEqual([['old', 2], ['rX', 9], ['keep', 9]]);
    expect([...V.goneHidden(g1, 8)].sort()).toEqual(['keep', 'r1', 's1']); expect([...V.goneHidden(g1, 9)].sort()).toEqual(['r1', 's1']);
    expect([...V.goneHidden(g1, 10)]).toEqual([]);
  });
  it('같은 id 가 둘 다면 없앤 쪽(서버가 둘 다 싣는 일은 없다 — 순서 고정) · 글자 아닌 값 · 빈 값 무시 · 배열 아니면 무시 · 상한', () => {
    expect([...V.goneRestore(null, { removedIds: ['a'], revivedIds: ['a'] }, 5, 0)]).toEqual([['a', 5]]);
    expect([...V.goneRestore(null, { removedIds: [1, null, '', { id: 'x' }, 'b'], revivedIds: 'b' }, 5, 0)]).toEqual([['b', 5]]);
    expect([...V.goneRestore(undefined, undefined, 5, 0)]).toEqual([]);
    const many = Array.from({ length: 7000 }, (_, i) => `id${i}`);
    expect(V.goneRestore(null, { removedIds: many }, 5, 0).size).toBe(6000);
  });
});

describe('R65W-1 restoredParentRun — 다시 읽기를 띄운 뒤 그 번호로 숨김을 맞춘다', () => {
  const ioOf = (ev, seq) => ({
    signal: (c) => ev.push(['signal', c]), corpNow: () => 'kr', closeIfOpen: () => ev.push(['close']), say: (k) => ev.push(['say', k]),
    loadRoom: () => { ev.push(['loadRoom']); return Promise.resolve({}); },
    loadTree: () => { seq.n += 1; ev.push(['loadTree', seq.n]); return Promise.resolve({}); },
    treeSeqNow: () => seq.n, regone: (ch, need) => ev.push(['regone', ch, need]),
  });
  it('순서 — 신호 · 알림 → 전산실 · 목록 읽기 시작 → 방금 띄운 목록 읽기 번호로 regone(목록이 붙잡혀도 곧바로)', async () => {
    const ev = []; const seq = { n: 4 }; const g = gate();
    const io = { ...ioOf(ev, seq), loadTree: () => { seq.n += 1; ev.push(['loadTree', seq.n]); return g.p; } };
    const ch = { removedIds: ['s9'], revivedIds: [] };
    const p = V.restoredParentRun({ text: 't', forCorp: 'kr', from: null, changed: ch }, io);
    await tick();
    expect(ev).toEqual([['signal', 'kr'], ['close'], ['say', 'ok'], ['loadRoom'], ['loadTree', 5], ['regone', ch, 5]]);
    g.open({}); await p;
  });
  it('changed 가 없으면(옛 서버 · 실패 · 결과 모름 갈래) regone 을 부르지 않는다', async () => {
    const ev = []; const seq = { n: 0 };
    await V.restoredParentRun({ text: 't', forCorp: 'kr', from: null }, ioOf(ev, seq));
    expect(ev.some((e) => e[0] === 'regone')).toBe(false);
  });
  it('versionRestoreRun — 성공 응답의 removedIds · revivedIds 를 onRestored 셋째 인자로(목록 다시 읽기 앞)', async () => {
    const ev = [];
    const io = {
      post: async () => ({ ok: true, restoredFrom: 2, latestId: 5, removedIds: ['s9', 'r9'], revivedIds: ['r1'] }),
      reload: async () => { ev.push(['reload']); }, setBusy() {}, setMsg() {}, setConfirm() {}, refreshDetail() {}, clearPick() {},
      onRestored: (text, c, ch) => ev.push(['restored', c, ch]), onFailed: () => ev.push(['failed']),
    };
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 2, latestId: 4 }, io)).toBe('ok');
    expect(ev).toEqual([['restored', 'kr', { removedIds: ['s9', 'r9'], revivedIds: ['r1'] }], ['reload']]);
  });
  it('실제 함수 — 되돌리기 뒤 목록 읽기가 실패하면 옛 목록에서 없앤 데이터센터를 숨기고 되살린 전산실은 보인다 · 다시 시도가 성공하면 숨김 끝', async () => {
    const fetches = []; let shown = 0; let drawn = null;
    const load = V.latestLoader(() => { const g = gate(); fetches.push(g); return g.p; }, { ok: (t, my) => { shown = my; drawn = t; }, fail: () => {} });
    load(); fetches[0].open({ sites: [{ id: 's1' }, { id: 's9' }], rooms: [{ id: 'r1' }, { id: 'r2' }] }); await tick();
    // 앞서 r1 을 지워 숨겼다(목록 실패 동안) — 그 숨김 번호는 아직 그려지지 않은 읽기
    let gone = V.goneAdd(null, 'r1', 2, shown);
    load(); fetches[1].fail(new Error('503')); await tick();
    const io = {
      signal() {}, corpNow: () => 'kr', closeIfOpen() {}, say() {}, loadRoom: () => Promise.resolve(null), loadTree: load, treeSeqNow: () => load.seq(),
      regone: (ch, need) => { gone = V.goneRestore(gone, ch, need, shown); },
    };
    const p = V.restoredParentRun({ text: 't', forCorp: 'kr', from: null, changed: { removedIds: ['s9'], revivedIds: ['r1'] } }, io);
    await tick();
    expect([...gone]).toEqual([['s9', 3]]);
    fetches[2].fail(new Error('503')); await p;
    const hid = V.goneHidden(gone, shown);
    expect(drawn.sites.filter((s) => !hid.has(s.id)).map((s) => s.id)).toEqual(['s1']);
    expect(drawn.rooms.filter((r) => !hid.has(r.id)).map((r) => r.id)).toEqual(['r1', 'r2']);
    load(); fetches[3].open({ sites: [{ id: 's1' }], rooms: [{ id: 'r1' }, { id: 'r2' }] }); await tick();
    expect(V.goneHidden(gone, shown).size).toBe(0);
  });
});

describe('R65W-1 배선 — RackTool(주석 제거 뒤)', () => {
  it('판 기록 창 → 부모 → restoredParentRun 으로 changed 를 넘긴다 · restoreIo 는 지우기와 같은 숨김 표(gone)에 goneRestore 로', () => {
    expect(src).toMatch(/onRestored: \(text, c, changed\) => onRestored\(text, c, self\.current, changed\)/);
    expect(src).toMatch(/onRestored=\{\(text, forCorp, from, changed\) => restoredParentRun\(\{ text, forCorp, from, changed \}, restoreIo\(modal\)\)\}/);
    expect(src).toMatch(/const restoreIo = \(shown\) => \(\{[\s\S]{0,400}treeSeqNow: \(\) => loadTree\.seq\(\), regone: \(changed, need\) => setGone\(\(g\) => goneRestore\(g, changed, need, treeSeqRef\.current\)\)/);
  });
});
