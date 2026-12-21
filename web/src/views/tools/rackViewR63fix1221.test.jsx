// 랙 실장도 63회차 W 확정 1건(낮음 · 시험 공백) 회귀. 서버 몫(R63L-1 가림 집계 한 시점)은 rackR63fix1221.
//   R63W-1(W 변이 · Chromium — 11-24 `1c01222c` 부터 시험 없음 · 잠금을 풀게 된 것은 47회차부터): 쓰기가 성공한 뒤 본문을 다시 읽는 배선이 RackTool.jsx 의 갈래마다 손으로 적혀
//     시험에 닿지 않았다 — '목록 다음 전산실' 로 바꾸거나(afterRoomWrite · 전산실 이름 바꾸기) 갈래에서 빼거나(장비 저장 · 끌어 놓기 · 장비 빼기 · 랙 추가 · 고치기 · 지우기)
//     판 되돌리기 부모 몸통 앞에 목록 다시 읽기를 끼운(R62W-2 와 같은 꼴) 변이 13이 웹 시험 전량을 통과했다. 변이 판은 목록 GET 을 붙잡으면 저장 뒤 45초 넘게
//     고치기 · 저장이 잠겼다(전산실 GET 0건 — 지금 판은 0.3초).
//   고침(구조): 랙 종류 밖 모든 쓰기는 `write` 하나(rackView.js writeThenReload) — 무엇을 다시 읽는지는 연산 표(`RELOAD_AFTER_OP`) · 다시 읽기는 `reloadAfter`
//     (전산실을 먼저 띄우고 목록을 기다리지 않는다) · 판 되돌리기 부모 몸통은 `restoredParentRun` · `restoreFailedParentRun`. 여기서 그 함수를 실제로 부르고, 배선은 RackTool 에 다른 길이 없음을 본다.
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
const W_OK = 'onRestored={(text, forCorp, from, changed) => restoredParentRun({ text, forCorp, from, changed }, restoreIo(modal))}';
const W_FAIL = 'onFailed={(text, forCorp, alive, from, unknown) => restoreFailedParentRun({ text, forCorp, alive, from, unknown }, restoreIo(modal))}';

/** 다시 읽기 흉내 — 부른 차례를 적고, 목록 읽기는 문(gate)이 열릴 때까지 붙잡는다. */
const reloads = (ev, treeGate = null, roomGate = null) => ({
  loadRoom: () => { ev.push('loadRoom'); return roomGate ? roomGate.p : Promise.resolve('room'); },
  loadTree: () => { ev.push('loadTree'); return treeGate ? treeGate.p : Promise.resolve('tree'); },
});

describe('R63W-1 다시 읽기 표 · 다시 읽기', () => {
  it('연산 표 — 전산실 자료를 바꾸는 쓰기는 room(전산실 + 목록) · 목록만 바꾸는 쓰기는 tree · 그 밖은 없음', () => {
    expect(V.RELOAD_AFTER_OP).toEqual({
      'place.add': 'room', 'place.update': 'room', 'place.remove': 'room', 'rack.add': 'room', 'rack.update': 'room', 'rack.remove': 'room', 'room.rename': 'room', 'demo.accept': 'room',
      'site.add': 'tree', 'site.rename': 'tree', 'site.remove': 'tree', 'room.add': 'tree', 'room.remove': 'tree',
    });
    expect(Object.isFrozen(V.RELOAD_AFTER_OP)).toBe(true);
  });

  it("reloadAfter('room') — 전산실 읽기를 먼저 · 같은 동기 구간에 띄우고 목록 읽기를 기다리지 않는다 · 둘 다 끝나야 돌아온다", async () => {
    const ev = []; const tree = gate(); let done = false;
    const p = V.reloadAfter('room', reloads(ev, tree)).then(() => { done = true; });
    expect(ev).toEqual(['loadRoom', 'loadTree']);   // 부른 즉시(await 전) 둘 다 — 전산실이 먼저
    await tick();
    expect(done).toBe(false);   // 목록이 붙잡혀 있는 동안은 돌아오지 않는다(뒤에 할 일 — 새 항목 고르기 — 가 목록을 기다린다)
    tree.open('tree'); await p;
    expect(done).toBe(true);
  });

  it("reloadAfter('tree') — 목록만 · 읽기가 던지거나 거절해도 돌아온다(실패는 로더가 화면에 적는다)", async () => {
    const ev = [];
    await V.reloadAfter('tree', reloads(ev));
    expect(ev).toEqual(['loadTree']);
    await expect(V.reloadAfter('room', { loadRoom: () => { throw new Error('x'); }, loadTree: () => Promise.reject(new Error('y')) })).resolves.toEqual([null, null]);
  });
});

describe('R63W-1 writeThenReload — 쓰기 하나 + 성공 뒤 다시 읽기', () => {
  it('성공 — run → before → 전산실 읽기 → 목록 읽기 · 목록이 붙잡혀도 전산실은 곧바로 · after 는 목록 뒤', async () => {
    const ev = []; const tree = gate();
    const io = { run: async (b) => { ev.push(`run:${b.op}`); return { ok: true, id: 'p9', rev: 6 }; }, ...reloads(ev, tree) };
    const p = V.writeThenReload({ op: 'place.update', id: 'p1' }, { roomId: 'r1' }, { before: (r) => ev.push(`before:${r.id}`), after: (r) => ev.push(`after:${r.id}`) }, io);
    await tick();
    expect(ev).toEqual(['run:place.update', 'before:p9', 'loadRoom', 'loadTree']);
    tree.open('tree');
    expect(await p).toEqual({ ok: true, id: 'p9', rev: 6 });
    expect(ev).toEqual(['run:place.update', 'before:p9', 'loadRoom', 'loadTree', 'after:p9']);
  });

  it('목록만 바꾸는 연산(데이터센터 추가)은 전산실을 읽지 않는다 · 새 항목 고르기(after)는 목록 뒤', async () => {
    const ev = [];
    // 64회차 R64W-1: after 는 다시 읽은 목록이 새 항목을 담았을 때만 — 그 목록을 돌려준다
    const io = { run: async () => ({ ok: true, id: 's9' }), ...reloads(ev), loadTree: () => { ev.push('loadTree'); return Promise.resolve({ sites: [{ id: 's9' }] }); } };
    await V.writeThenReload({ op: 'site.add', corpId: 'kr', name: 'S' }, {}, { after: (r) => ev.push(`after:${r.id}`) }, io);
    expect(ev).toEqual(['loadTree', 'after:s9']);
  });

  it('실패 · 거절 · 결과 모름(run 이 null)이면 다시 읽지 않는다 — 결과 모름 뒤 다시 읽기는 roomWriteRun 이 한다', async () => {
    const ev = [];
    const io = { run: async () => null, ...reloads(ev) };
    expect(await V.writeThenReload({ op: 'rack.remove', id: 'k1' }, { roomId: 'r1' }, { before: () => ev.push('before'), after: () => ev.push('after') }, io)).toBe(null);
    expect(ev).toEqual([]);
  });

  it('표에 없는 연산은 보내지 않고 던진다(새 연산이 다시 읽기 없이 들어오지 않게)', async () => {
    let sent = 0;
    await expect(V.writeThenReload({ op: 'place.teleport' }, {}, {}, { run: async () => { sent += 1; return { ok: true }; }, ...reloads([]) })).rejects.toThrow(/다시 읽기 표에 없는 연산/);
    await expect(V.writeThenReload({ op: 'type.add' }, {}, {}, { run: async () => { sent += 1; return { ok: true }; }, ...reloads([]) })).rejects.toThrow(/다시 읽기 표에 없는 연산/);   // 랙 종류는 따로(typesReloadHold)
    expect(sent).toBe(0);
  });

  it('실제 함수 — 장비 저장 성공 뒤 목록 GET 이 붙잡혀도 고치기 창 · 저장 잠금은 전산실 자료가 오면 풀린다(W Chromium: 지금 판 0.3초 · 변이 판 45초+)', async () => {
    let st = V.WRITES_IDLE;
    const t = V.writeTracker((b) => b.__p(), (a) => { st = V.writesReducer(st, a); });
    const s = { view: { room: { id: 'r1' }, corp: { id: 'c1' }, rev: 5, readAt: 0 }, loading: false };
    const tree = gate(); const room = gate(); let roomCalls = 0;
    const loadRoom = async () => {
      roomCalls += 1; const readAt = t.now(); s.loading = true;
      try { await room.p; s.view = { ...s.view, rev: 6, readAt }; return s.view; } finally { s.loading = false; }
    };
    const loadTree = () => tree.p;
    const io = {
      track: (sc, fn) => t.track(sc, fn), modal: () => null, spot: () => ({ room: 'r1', site: 's1', corp: 'c1' }),
      setBusy() {}, setBusyModal() {}, setModalErr() {}, say() {}, setModal() {},
      setView: (f) => { s.view = typeof f === 'function' ? f(s.view) : f; }, loadRoom, loadTree, lastRoomErr: () => null,
    };
    const run = (b, o) => V.roomWriteRun(b, o, io);
    const p = V.writeThenReload({ __p: () => Promise.resolve({ ok: true, id: 'p1', rev: 6 }), op: 'place.update', id: 'p1', rev: 5 }, { roomId: 'r1' }, {}, { run, loadRoom, loadTree });
    await tick(); await tick();
    expect(roomCalls).toBe(1);   // 목록 읽기가 붙잡혀 있어도 전산실 읽기는 이미 나갔다
    expect(V.editOpenBlocked(s.view, st)).toBe(true);   // 쓰기가 끝난 뒤 · 다시 읽기 전 — 고치기 창은 잠긴다
    room.open(); await tick(); await tick();
    expect(V.editOpenBlocked(s.view, st)).toBe(false);   // 전산실 자료가 그 쓰기를 담았다 — 목록은 아직 붙잡힌 채
    expect(V.roomRevHold(s.view, st, s.loading)).toBe('');
    tree.open(); await p;
  });
});

describe('R63W-1 판 되돌리기 부모 몸통', () => {
  const restoreIo = (ev, { corp = 'kr', treeGate = null } = {}) => ({
    signal: (c, from) => ev.push(['signal', c, from]), corpNow: () => corp, closeIfOpen: () => ev.push('close'), say: (k, t) => ev.push(['say', k, t]),
    ...reloads(ev, treeGate),
  });

  it('성공 — 신호 → (그 법인을 보고 있으면) 닫기 · 알림 → 전산실 읽기 → 목록 읽기 · 목록이 붙잡혀도 전산실은 곧바로', async () => {
    const ev = []; const tree = gate(); const from = {};
    const p = V.restoredParentRun({ text: '되돌렸습니다', forCorp: 'kr', from }, restoreIo(ev, { treeGate: tree }));
    expect(ev).toEqual([['signal', 'kr', from], 'close', ['say', 'ok', '되돌렸습니다'], 'loadRoom', 'loadTree']);
    tree.open(); await p;
  });

  it('성공 — 다른 법인을 보고 있으면 닫지도 알리지도 않고 다시 읽기만', async () => {
    const ev = [];
    await V.restoredParentRun({ text: 'x', forCorp: 'kr', from: null }, restoreIo(ev, { corp: 'jp' }));
    expect(ev).toEqual([['signal', 'kr', null], 'loadRoom', 'loadTree']);
  });

  it('실패 — 결과 모름이면 알림(창이 사라졌고 그 법인을 보고 있을 때) 뒤 전산실을 먼저 다시 읽는다 · 거절이면 다시 읽지 않는다', async () => {
    const ev = []; const tree = gate();
    const p = V.restoreFailedParentRun({ text: '게이트웨이 오류', forCorp: 'kr', alive: false, from: null, unknown: true }, restoreIo(ev, { treeGate: tree }));
    expect(ev).toEqual([['signal', 'kr', null], ['say', 'err', V.restoreFailNoticeText('게이트웨이 오류', true)], 'loadRoom', 'loadTree']);
    tree.open(); await p;
    const ev2 = [];
    await V.restoreFailedParentRun({ text: '권한이 없습니다.', forCorp: 'kr', alive: true, from: null, unknown: false }, restoreIo(ev2));
    expect(ev2).toEqual([['signal', 'kr', null]]);   // 시작한 창이 살아 있으면 창 안 문구로 · 거절은 다시 읽지 않는다
  });
});

describe('R63W-1 배선 — RackTool 에 다른 쓰기 · 다시 읽기 길이 없다(주석 제거 뒤)', () => {
  const opsOf = (re) => [...src.matchAll(re)].map((m) => m[1]);
  it('랙 종류 밖 쓰기는 모두 write 하나 · 그 연산 집합 = 다시 읽기 표', () => {
    expect([...new Set(opsOf(/\brun\(\{ op: '([^']+)'/g))].sort()).toEqual(['type.add', 'type.remove']);
    const written = opsOf(/\bwrite\(\{ op: '([^']+)'/g);
    expect([...new Set(written)].sort()).toEqual(Object.keys(V.RELOAD_AFTER_OP).sort());
    expect(written.length).toBe(14);   // place.update 두 곳(끌어 놓기 · 장비 저장) + 나머지 열두 연산 한 곳씩
    expect(src).toContain('const reloadIo = { loadRoom: () => loadRoom(roomIdRef.current), loadTree };');
    expect(src).toContain('const write = (body, opts, steps) => writeThenReload(body, opts, steps, {\n    run, ...reloadIo, treeSeqNow: () => loadTree.seq(), hide: (id, need) => setGone((g) => goneAdd(g, id, need, treeSeqRef.current)),\n  });');   // 64회차 R64W-1 숨김 배선
  });
  it('쓰기 뒤 다시 읽기를 손으로 적지 않는다 — Promise.all · await loadTree · await loadRoom · afterRoomWrite 없음', () => {
    expect(src).not.toContain('Promise.all(');
    expect(src).not.toMatch(/await\s+loadTree\(/);
    expect(src).not.toMatch(/await\s+loadRoom\(/);
    expect(src).not.toContain('afterRoomWrite');
  });
  it('판 되돌리기 부모는 두 함수로만 · 배선이 넘기는 것', () => {
    expect(src).toContain(W_OK);
    expect(src).toContain(W_FAIL);
    const io = src.slice(src.indexOf('const restoreIo = (shown) => ({'), src.indexOf('});', src.indexOf('const restoreIo = (shown) => ({')));
    expect(io).toContain('...reloadIo, say, corpNow: () => corpIdRef.current,');
    expect(io).toContain('signal: (corp, from) => setVerSignal((v) => ({ corp, n: v.n + 1, from })),');
    expect(io).toContain('closeIfOpen: () => { if (modalRef.current === shown) setModal(null); },');
  });
  it('before · after 자리 — 끌어 놓기 반영 · 선택 옮기기는 다시 읽기 앞 · 새 항목 고르기는 목록 뒤', () => {
    expect(src).toMatch(/\{ before: \(r\) => \{ if \(!r\.unchanged\) setView\(\(v\) => viewAfterMove\(v, writeRoom, d\.id, rack\.id, c\.uStart\)\); \} \}\);/);
    expect(src).toContain('const pick = { before: (r) => { if (r?.id) setSelId(r.id); } };');
    expect(src).toContain("{ before: () => setSelId('') });");
    expect(src).toContain('{ after: (r) => { if (unmoved(at)) setSiteId(r.id); } });');
    expect(src).toContain('{ after: (r) => { if (unmoved(at)) setRoomId(r.id); } });');
  });
});
