// 랙 실장도 64회차 W 확정 2건(낮음) 회귀. 서버 몫(R64S-1 가림 집계 재료 한 순간 · R64L-1 다른 법인 쓰기 시험)은 rackR64fix1221.
//   R64W-1(W Chromium 재현 · 1차(11-20 `f3c8e60b`)부터 — 63회차는 같은 순서를 옮겼을 뿐 · A/B 같음): '목록만' 다시 읽는 쓰기 뒤 목록 읽기가 실패하면
//     ① 추가(데이터센터 · 전산실)는 after 가 옛 목록에 없는 새 id 를 골라 선택이 관계없는 첫 항목으로 튀었고(Tokyo 3층 전산실 B → 3층 전산실 A · 알림은 '추가했습니다')
//     ② 지우기는 지운 전산실이 골라진 채 '+ 랙' · '전산실 이름 · 삭제' 가 열려 있었다(저장 → 404 · '다시 시도' 를 누를 때까지).
//     고침: after 는 다시 읽은 목록이 새 항목을 담았을 때만(`writeThenReload`) · 지운 항목은 그 쓰기 뒤 목록 읽기(번호)를 그릴 때까지 목록에서 숨긴다(`HIDE_AFTER_OP` · `goneAdd` · `goneHidden`).
//   R64W-2(W 변이 · 47회차부터의 시험 공백): 쓰기의 대상 자리(opts 의 roomId · siteId · corpId) 10곳과 장비 놓기 뒤 선택(`pick`)을 빼도 웹 시험이 통과했다 —
//     고침: 대상 자리는 연산 표(`WRITE_TARGET_OP` · `writeTargetOpts`) — 보낼 연산에서 읽고, 전산실이 없는 연산만 부르는 쪽이 주며, 없거나 다르면 보내기 전에 던진다.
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

/** 연산마다 대상 자리를 갖춘 보낼 연산 · opts(표 그대로의 정상 꼴). */
const FULL = {
  'place.add': [{ op: 'place.add', rackId: 'k1', rev: 5, place: {} }, { roomId: 'r1' }],
  'place.update': [{ op: 'place.update', id: 'p1', rev: 5, place: {} }, { roomId: 'r1' }],
  'place.remove': [{ op: 'place.remove', id: 'p1', rev: 5 }, { roomId: 'r1' }],
  'rack.update': [{ op: 'rack.update', id: 'k1', rev: 5, rack: {} }, { roomId: 'r1' }],
  'rack.remove': [{ op: 'rack.remove', id: 'k1', rev: 5 }, { roomId: 'r1' }],
  'rack.add': [{ op: 'rack.add', roomId: 'r1', rev: 5, rack: {} }, {}],
  'room.rename': [{ op: 'room.rename', id: 'r1', name: 'R' }, {}],
  'room.remove': [{ op: 'room.remove', id: 'r1' }, {}],
  'demo.accept': [{ op: 'demo.accept', corpId: 'kr' }, {}],
  'site.add': [{ op: 'site.add', corpId: 'kr', name: 'S' }, {}],
  'site.rename': [{ op: 'site.rename', id: 's1', name: 'S' }, {}],
  'site.remove': [{ op: 'site.remove', id: 's1' }, {}],
  'room.add': [{ op: 'room.add', siteId: 's1', name: 'R' }, {}],
};
const WANT = { 'place.add': 'r1', 'place.update': 'r1', 'place.remove': 'r1', 'rack.update': 'r1', 'rack.remove': 'r1', 'rack.add': 'r1', 'room.rename': 'r1', 'room.remove': 'r1',
  'demo.accept': 'kr', 'site.add': 'kr', 'site.rename': 's1', 'site.remove': 's1', 'room.add': 's1' };
const ioOf = (ev, extra = {}) => ({
  run: async (b, o) => { ev.push(['run', b.op, o]); return { ok: true, id: 'n9', rev: 6 }; },
  loadRoom: () => { ev.push(['loadRoom']); return Promise.resolve({}); },
  loadTree: () => { ev.push(['loadTree']); return Promise.resolve({ sites: [], rooms: [] }); },
  hide: (id, need) => ev.push(['hide', id, need]), treeSeqNow: () => 7,
  ...extra,
});

describe('R64W-2 대상 자리 표 — 연산마다 하나 · 없거나 다르면 보내기 전에 던진다', () => {
  it('표의 연산 = 다시 읽기 표의 연산 · 얼림 · 스냅숏', () => {
    expect(Object.keys(V.WRITE_TARGET_OP).sort()).toEqual(Object.keys(V.RELOAD_AFTER_OP).sort());
    expect(Object.isFrozen(V.WRITE_TARGET_OP)).toBe(true);
    for (const v of Object.values(V.WRITE_TARGET_OP)) expect(Object.isFrozen(v)).toBe(true);
    expect(Object.fromEntries(Object.entries(V.WRITE_TARGET_OP).map(([k, v]) => [k, [...v]]))).toEqual({
      'place.add': ['roomId', null], 'place.update': ['roomId', null], 'place.remove': ['roomId', null], 'rack.update': ['roomId', null], 'rack.remove': ['roomId', null],
      'rack.add': ['roomId', 'roomId'], 'room.rename': ['roomId', 'id'], 'room.remove': ['roomId', 'id'], 'demo.accept': ['corpId', 'corpId'],
      'site.add': ['corpId', 'corpId'], 'site.rename': ['siteId', 'id'], 'site.remove': ['siteId', 'id'], 'room.add': ['siteId', 'siteId'],
    });
  });
  it('writeTargetOpts — 보낼 연산에서 읽는다 · 부르는 쪽 값과 다르면 던진다 · 없으면 던진다 · 새 객체', () => {
    for (const [op, [body, opts]] of Object.entries(FULL)) {
      const [key] = V.WRITE_TARGET_OP[op];
      const o = V.writeTargetOpts(body, { ...opts, okText: 'x' });
      expect(o[key]).toBe(WANT[op]);
      expect(o.okText).toBe('x');
      expect(o).not.toBe(opts);
    }
    expect(() => V.writeTargetOpts({ op: 'room.remove', id: 'r1' }, { roomId: 'r2' })).toThrow(/대상 자리가 보낼 연산과 다릅니다/);
    expect(() => V.writeTargetOpts({ op: 'site.add', corpId: 'kr' }, { corpId: 'us' })).toThrow(/대상 자리가 보낼 연산과 다릅니다/);
    expect(V.writeTargetOpts({ op: 'site.add', corpId: 'kr' }, { corpId: 'kr' }).corpId).toBe('kr');   // 같은 값은 그대로
    expect(() => V.writeTargetOpts({ op: 'place.add', rackId: 'k1' }, {})).toThrow(/대상 자리 없이 보내지 않습니다: place\.add roomId/);
    expect(() => V.writeTargetOpts({ op: 'place.add', rackId: 'k1' }, undefined)).toThrow(/대상 자리 없이/);
    expect(() => V.writeTargetOpts({ op: 'room.add', name: 'R' }, { siteId: 's1' })).toThrow(/대상 자리가 보낼 연산과 다릅니다|대상 자리 없이/);
    expect(() => V.writeTargetOpts({ op: 'site.rename', name: 'S' }, {})).toThrow(/대상 자리 없이/);
    expect(() => V.writeTargetOpts({ op: 'type.add' }, {})).toThrow(/대상 자리 표에 없는 연산/);
  });
  it('writeThenReload — 연산마다 대상 자리 없이는 보내지 않는다 · 있으면 그 값으로 run 에 넘긴다', async () => {
    for (const [op, [body, opts]] of Object.entries(FULL)) {
      const [key, from] = V.WRITE_TARGET_OP[op];
      const bare = { ...body }; if (from) delete bare[from];
      const ev = [];
      await expect(V.writeThenReload(bare, from ? {} : {}, {}, ioOf(ev))).rejects.toThrow(/대상 자리/);
      expect(ev, op).toEqual([]);
      const ev2 = [];
      await V.writeThenReload(body, opts, {}, ioOf(ev2));
      expect(ev2[0][0]).toBe('run');
      expect(ev2[0][2][key], op).toBe(WANT[op]);
    }
  });
});

describe('R64W-1 추가 — 다시 읽은 목록이 새 항목을 담았을 때만 고른다', () => {
  const add = async (op, tree) => {
    const ev = [];
    const [body] = FULL[op];
    await V.writeThenReload(body, {}, { after: (r, t) => ev.push(['after', r.id, t]) }, ioOf(ev, { loadTree: () => { ev.push(['loadTree']); return Promise.resolve(tree); } }));
    return ev.filter((e) => e[0] === 'after');
  };
  it('목록 읽기 실패(null) — 고르지 않는다(옛 목록에 없는 id 를 고르면 선택이 첫 항목으로 튄다)', async () => {
    expect(await add('site.add', null)).toEqual([]);
    expect(await add('room.add', null)).toEqual([]);
  });
  it('목록이 새 항목을 담지 않았으면 고르지 않는다 · 담았으면 그 목록과 함께', async () => {
    expect(await add('site.add', { sites: [{ id: 's1' }], rooms: [] })).toEqual([]);
    expect(await add('room.add', { sites: [], rooms: [{ id: 'r1' }], })).toEqual([]);
    expect(await add('room.add', { sites: [], rooms: [] })).toEqual([]);
    expect(await add('room.add', { sites: [{ id: 'n9' }], rooms: [] })).toEqual([]);   // 다른 종류 목록에 같은 id 가 있어도 아니다
    const t1 = { sites: [{ id: 'n9' }], rooms: [] };
    expect(await add('site.add', t1)).toEqual([['after', 'n9', t1]]);
    const t2 = { sites: [], rooms: [{ id: 'n9' }] };
    expect(await add('room.add', t2)).toEqual([['after', 'n9', t2]]);
  });
  it('새 항목 연산이 아니면 목록 읽기가 성공했을 때 after(실패면 부르지 않는다)', async () => {
    const ev = [];
    await V.writeThenReload(...FULL['site.rename'].slice(0, 2), { after: () => ev.push('after') }, ioOf([], { loadTree: () => Promise.resolve(null) }));
    expect(ev).toEqual([]);
    await V.writeThenReload(...FULL['site.rename'].slice(0, 2), { after: () => ev.push('after') }, ioOf([]));
    expect(ev).toEqual(['after']);
  });
});

describe('R64W-1 지우기 — 그 쓰기 뒤 목록 읽기를 그릴 때까지 지운 항목을 숨긴다', () => {
  it('표 — 데이터센터 · 전산실 지우기만 · 얼림', () => {
    expect(V.HIDE_AFTER_OP).toEqual({ 'site.remove': true, 'room.remove': true });
    expect(Object.isFrozen(V.HIDE_AFTER_OP)).toBe(true);
  });
  it('순서 — run → before → 목록 읽기를 띄운 뒤 그 번호로 숨김(목록이 붙잡혀도 곧바로) · 실패면 숨기지 않음', async () => {
    for (const op of ['site.remove', 'room.remove']) {
      const ev = []; const tree = gate(); let seq = 3;
      const io = ioOf(ev, { loadTree: () => { seq += 1; ev.push(['loadTree', seq]); return tree.p; }, treeSeqNow: () => seq });
      const p = V.writeThenReload(FULL[op][0], {}, { before: () => ev.push(['before']) }, io);
      await tick();
      expect(ev.map((e) => e[0])).toEqual(['run', 'before', 'loadTree', 'hide']);
      expect(ev[3]).toEqual(['hide', FULL[op][0].id, 4]);   // 방금 띄운 읽기의 번호
      tree.open(null); await p;
      const ev2 = [];
      await V.writeThenReload(FULL[op][0], {}, {}, ioOf(ev2, { run: async () => null }));
      expect(ev2.filter((e) => e[0] === 'hide')).toEqual([]);
    }
    const ev3 = [];
    await V.writeThenReload(FULL['rack.remove'][0], FULL['rack.remove'][1], {}, ioOf(ev3));
    expect(ev3.filter((e) => e[0] === 'hide')).toEqual([]);   // 전산실 자료 연산은 숨기지 않는다(잠금은 roomRevHold)
  });
  it('숨길 배선이 없으면 보내기 전에 던진다', async () => {
    for (const op of ['site.remove', 'room.remove']) {
      let sent = 0;
      const io = ioOf([], { run: async () => { sent += 1; return { ok: true }; } });
      await expect(V.writeThenReload(FULL[op][0], {}, {}, { ...io, hide: undefined })).rejects.toThrow(/숨길 배선이 없습니다/);
      await expect(V.writeThenReload(FULL[op][0], {}, {}, { ...io, treeSeqNow: undefined })).rejects.toThrow(/숨길 배선이 없습니다/);
      expect(sent).toBe(0);
    }
  });
  it('goneAdd · goneHidden — 그 번호 앞 읽기의 목록이면 숨김 · 그 번호 이상을 그리면 보임 · 옛 줄은 버림', () => {
    let g = V.goneAdd(null, 'r1', 5, 3);
    expect([...V.goneHidden(g, 3)]).toEqual(['r1']);
    expect([...V.goneHidden(g, 4)]).toEqual(['r1']);
    expect([...V.goneHidden(g, 5)]).toEqual([]);
    expect([...V.goneHidden(g, 9)]).toEqual([]);
    g = V.goneAdd(g, 's2', 6, 4);
    expect([...V.goneHidden(g, 4)].sort()).toEqual(['r1', 's2']);
    expect([...V.goneHidden(g, 5)]).toEqual(['s2']);
    const g2 = V.goneAdd(g, 'r3', 8, 6);   // 이미 그린 번호(6) 이하 줄은 버린다
    expect([...g2.keys()].sort()).toEqual(['r3']);
    expect(g2).not.toBe(g);
    expect(V.goneHidden(null, 0).size).toBe(0);
  });
  it('실제 함수 — 쓰기 전에 시작한 읽기가 쓰기 뒤 읽기 실패 뒤에 그려져도(52회차 spare) 지운 전산실은 숨긴다 · 다시 시도가 성공하면 숨김 끝', async () => {
    const fetches = []; let shown = 0; let drawn = null; let failed = 0;
    const load = V.latestLoader(() => { const g = gate(); fetches.push(g); return g.p; }, { ok: (t, my) => { shown = my; drawn = t; }, fail: () => { failed += 1; } });
    load();   // #1 — 쓰기 전에 시작(지울 전산실이 든 목록)
    let gone = null;
    const io = {
      run: async () => ({ ok: true }), loadRoom: () => Promise.resolve(null), loadTree: load, treeSeqNow: () => load.seq(),
      hide: (id, need) => { gone = V.goneAdd(gone, id, need, shown); },
    };
    const p = V.writeThenReload({ op: 'room.remove', id: 'rX' }, {}, {}, io);
    await tick();
    expect(fetches.length).toBe(2);
    expect([...gone]).toEqual([['rX', 2]]);
    fetches[1].fail(new Error('503'));   // 쓰기 뒤 읽기 실패
    await p;
    fetches[0].open({ rooms: [{ id: 'rX' }, { id: 'r2' }] });   // 밀린 옛 읽기가 실패 뒤에 와서 그려진다
    await tick();
    expect(shown).toBe(1); expect(drawn.rooms.map((r) => r.id)).toEqual(['rX', 'r2']); expect(failed).toBeGreaterThan(0);
    const visible = drawn.rooms.filter((r) => !V.goneHidden(gone, shown).has(r.id)).map((r) => r.id);
    expect(visible).toEqual(['r2']);
    load(); fetches[2].open({ rooms: [{ id: 'r2' }] }); await tick();   // 다시 시도
    expect(shown).toBe(3);
    expect(V.goneHidden(gone, shown).size).toBe(0);
  });
});

/** RackTool 의 `write(` 호출 글(괄호 짝) — 주석 제거 뒤. */
function writeCalls(s) {
  const out = []; let i = 0;
  for (;;) {
    i = s.indexOf('write({ op:', i);
    if (i < 0) break;
    if (/[\w$.]/.test(s[i - 1] || '')) { i += 5; continue; }
    let depth = 0; let j = i + 5;
    for (; j < s.length; j += 1) { if (s[j] === '(') depth += 1; else if (s[j] === ')') { depth -= 1; if (depth === 0) break; } }
    out.push(s.slice(i, j + 1)); i = j;
  }
  return out;
}

describe('R64W-2 · R64W-1 배선 — RackTool(주석 제거 뒤)', () => {
  const calls = writeCalls(src);
  const opOf = (c) => /write\(\{ op: '([^']+)'/.exec(c)[1];
  it('쓰기 14곳 · 전산실이 없는 연산은 그 rev 를 읽은 화면의 전산실을 준다', () => {
    expect(calls.length).toBe(14);
    let need = 0;
    for (const c of calls) {
      const [, from] = V.WRITE_TARGET_OP[opOf(c)];
      if (from) continue;
      need += 1;
      expect(c, c).toMatch(/\broomId: (view\.room\.id|writeRoom)\b/);
      expect(c, c).toMatch(/\brev: view\.rev\b/);
    }
    expect(need).toBe(6);   // 장비 놓기 · 고치기 · 끌어 놓기 · 빼기 · 랙 고치기 · 지우기
    expect(src).toContain('const writeRoom = view.room.id;');
  });
  it('보낼 연산에서 읽는 대상은 opts 에 다시 적지 않는다(한 곳에서)', () => {
    for (const c of calls) {
      const [key, from] = V.WRITE_TARGET_OP[opOf(c)];
      if (!from) continue;
      const opts = c.slice(c.indexOf('}, ') + 3);
      expect(opts, c).not.toMatch(new RegExp(`\\b${key}:`));
    }
  });
  it('장비 놓기 · 고치기 성공 뒤 그 장비를 고른다(pick) · 빼기는 선택을 비운다', () => {
    const byOp = (op) => calls.filter((c) => opOf(c) === op);
    expect(byOp('place.add')).toHaveLength(1);
    expect(byOp('place.add')[0].endsWith(', pick)')).toBe(true);
    expect(byOp('place.update').filter((c) => c.endsWith(', pick)'))).toHaveLength(1);
    expect(byOp('place.remove')[0]).toContain("{ before: () => setSelId('') })");
    expect(src).toContain('const pick = { before: (r) => { if (r?.id) setSelId(r.id); } };');
  });
  it('지운 항목 숨김 배선 — 숨김 표 · 그린 번호로 목록을 거른다', () => {
    expect(src).toContain('const hidden = useMemo(() => goneHidden(gone, treeSeq), [gone, treeSeq]);');
    expect(src).toContain('const sites = useMemo(() => (tree?.sites || []).filter((s) => s.corpId === corpId && !hidden.has(s.id)), [tree, corpId, hidden]);');
    expect(src).toContain('const rooms = useMemo(() => (tree?.rooms || []).filter((r) => r.siteId === siteId && !hidden.has(r.id)), [tree, siteId, hidden]);');
    expect(src).toContain('treeSeqNow: () => loadTree.seq(), hide: (id, need) => setGone((g) => goneAdd(g, id, need, treeSeqRef.current)),');
    expect(src).toContain("const loadTree = useMemo(() => latestLoader(() => fetchJson('/tools/rack'), { ok: (t, my) => { treeSeqRef.current = my; setTreeSeq(my); setTree(t); setTreeErr(null); }");
  });
});
