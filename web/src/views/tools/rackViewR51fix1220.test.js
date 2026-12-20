// 랙 실장도 — 2026-12-20 51회차(50회차 수정분 반증) 수정의 화면 몫.
//   R51S-1 · R51S-2 → 글자 허용 목록 재설계: 웹 사본(`rackView.js SHOWN_SRC`)이 서버(`rack/layout.js`)와 전 코드 포인트에서 같은 판정 — 미리 채우기 눈(LABEL_BLANKS) ·
//     검색 키(serialSearchKey = 서버 serialKeyOf) · 부분 일치 글(serialFold = 서버 seenText 소문자) ·
//   R51W-2(R50W-1 덜 고침) 랙 종류 동작 잠금이 '그 쓰기를 담은 목록' 이 오기 전에 풀렸다 — 밀린 목록 읽기는 가장 새 읽기를 기다린다(`latestLoader`) ·
//   R51L-1 = R51W-3 되돌리기에 미리 보기의 종류 표지(restoreTypes → expectTypes)를 보내고, 그 충돌은 까닭을 밝힌다. 서버 몫은 rackR51fix1220.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import * as S from '../../../../server/src/rack/layout.js';
import { stripComments } from '../../../../server/test/_stripComments.js';

const src = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const cell = (v0) => { const c = { v: v0, set: (f) => { c.v = typeof f === 'function' ? f(c.v) : f; } }; return c; };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('재설계 — 웹 사본 = 서버 글자 허용 목록(전 코드 포인트)', () => {
  it('허용 목록 글자열이 같다 · 미리 채우기 눈(LABEL_BLANKS) = JS 공백류 ∪ 서버 unshownCp', () => {
    expect(V.SHOWN_SRC).toBe(S.SHOWN_SRC);
    const one = new RegExp(V.LABEL_BLANKS.source, 'u');
    for (let cp = 0; cp <= 0x10ffff; cp += 1) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const ch = String.fromCodePoint(cp);
      if (one.test(ch) !== (/\s/u.test(ch) || S.unshownCp(cp))) throw new Error(`U+${cp.toString(16)}`);
    }
  });
  it('검색 키 = 서버 시리얼 키 · 부분 일치 글 = 서버 눈(소문자) — 전 코드 포인트를 시리얼 사이에 끼워 · 무작위 글', () => {
    for (let cp = 0; cp <= 0x10ffff; cp += 1) {
      const x = `SVZ${String.fromCodePoint(cp)}0001`;
      if (V.serialSearchKey(x) !== S.serialKeyOf(x)) throw new Error(`키 U+${cp.toString(16)}`);
      if (V.serialFold(x) !== S.seenText(x).toLowerCase()) throw new Error(`글 U+${cp.toString(16)}`);
    }
    const POOL = ['A', 'z', '0', ' ', '-', '.', ':', '\u0301', '\u200b', '\t', '\u00a0', '\u2800', '\u{1F600}', '\uFFFC', '\u{16910}', '가', 'ｓ', '\u3000', '\uD800', '\uDC00', '\u3164', 'İ'];
    let seed = 51;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    for (let i = 0; i < 20000; i += 1) {
      let x = ''; const n = 1 + rnd(16);
      for (let j = 0; j < n; j += 1) x += POOL[rnd(POOL.length)];
      expect(V.serialSearchKey(x), JSON.stringify(x)).toBe(S.serialKeyOf(x));
      expect(V.serialFold(x), JSON.stringify(x)).toBe(S.seenText(x).toLowerCase());
    }
  });
  it('R51S-1: 손으로 고른 목록 밖 빈 글리프(U+FFFC · U+16910 · U+13441 · U+13442)로 띄운 IP · 태그는 채우지 않는다 · R51S-2: 그 태그를 놓은 시리얼과 검색 키가 같다', () => {
    for (const g of ['\uFFFC', '\u{16910}', '\u{13441}', '\u{13442}', '\u{1F600}']) {
      const h = `U+${g.codePointAt(0).toString(16)}`;
      expect(V.defaultLabelOf({ name: `10.20${g}.30.71` }), h).toBe('');
      expect(V.defaultLabelOf({ name: `10${g}.20.30.71:443` }), h).toBe('');
      expect(V.defaultLabelOf({ name: `SVZ${g}0001`, serviceTag: 'SVZ0001' }), h).toBe('');
      expect(V.defaultLabelOf({ name: 'srv-01', serviceTag: `SVZ${g}0001` }), h).toBe('srv-01');
      expect(V.serialSearchKey(`SVZ${g}0001`), h).toBe('svz0001');
      expect(V.serialsMatch([`SVZ${g}0001`], 'svz 0001'), h).toBe(true);
      expect(V.matchUnplaced({ name: 'x', serviceTag: `SVZ${g}0001` }, 'SVZ0001'), h).toBe(true);
    }
    expect(V.defaultLabelOf({ name: '한국 서버 01' })).toBe('한국 서버 01');
    expect(V.defaultLabelOf({ name: 'web·01' })).toBe('web·01');
  });
});

describe('R51W-2 목록 읽기 — 밀린 읽기는 가장 새 읽기를 기다린다(latestLoader)', () => {
  it('앞 읽기가 먼저 돌아와도 뒤 읽기가 끝날 때까지 기다리고 그 결과를 돌려준다 · 화면에는 가장 새 것만 한 번', async () => {
    const gs = [gate(), gate(), gate()]; let i = 0;
    const shown = []; const fails = [];
    const load = V.latestLoader(() => gs[i++].p, { ok: (t) => shown.push(t), fail: (e) => fails.push(e) });
    const p1 = load(); const p2 = load();
    let d1 = false; p1.then(() => { d1 = true; });
    gs[0].open('T1'); await tick(); await tick();
    expect(d1).toBe(false);   // 51회차 전에는 여기서 null 로 끝나 잠금이 풀렸다
    const p3 = load();   // 그 사이 또 하나(판 되돌리기의 목록 읽기 등)
    gs[1].open('T2'); await tick(); await tick();
    expect(d1).toBe(false);
    gs[2].open('T3');
    expect(await p1).toBe('T3'); expect(await p2).toBe('T3'); expect(await p3).toBe('T3');
    expect(shown).toEqual(['T3']); expect(fails).toEqual([]);
  });
  it('가장 새 읽기가 실패하면 모두 null · 실패는 한 번 그린다 · 밀린 읽기의 실패는 그리지 않는다', async () => {
    const gs = [gate(), gate()]; let i = 0;
    const shown = []; const fails = [];
    const load = V.latestLoader(() => gs[i++].p, { ok: (t) => shown.push(t), fail: (e) => fails.push(e) });
    const p1 = load(); const p2 = load();
    gs[0].fail(new Error('old')); gs[1].fail(new Error('new'));
    expect(await p1).toBe(null); expect(await p2).toBe(null);
    expect(fails.map((e) => e.message)).toEqual(['new']); expect(shown).toEqual([]);
    const gs2 = [gate(), gate()]; let k = 0; const f2 = []; const s2 = [];
    const load2 = V.latestLoader(() => gs2[k++].p, { ok: (t) => s2.push(t), fail: (e) => f2.push(e) });
    const q1 = load2(); const q2 = load2();
    gs2[0].fail(new Error('old')); gs2[1].open('NEW');
    expect(await q1).toBe('NEW'); expect(await q2).toBe('NEW'); expect(f2).toEqual([]); expect(s2).toEqual(['NEW']);
  });
  it('랙 종류 동작(pendingRun + 목록 다시 읽기) 중 다른 목록 읽기가 끼면 그 읽기가 끝날 때까지 잠겨 있다', async () => {
    const pending = cell(0);
    const run = V.pendingRun(pending.set);
    const gs = [gate(), gate()]; let i = 0;
    const load = V.latestLoader(() => gs[i++].p, { ok: () => {}, fail: () => {} });
    const post = gate();
    const act = run(async () => { const r = await post.p; if (r) await load(); return !!r; });   // 부모의 onRemove 와 같은 짜임
    post.open({ ok: true }); await tick(); await tick();
    load();   // 화면의 '새로 고침'
    gs[0].open('mine'); await tick(); await tick(); await tick();
    expect(pending.v).toBe(1);   // 51회차 전: 0(지운 줄이 남은 채 '지우기' 가 열렸다)
    gs[1].open('newest');
    expect(await act).toBe(true); await tick();
    expect(pending.v).toBe(0);
  });
  it('화면 배선: 목록 읽기는 latestLoader 하나 · 옛 순번 버리기(null) 짜임이 남지 않았다', () => {
    // 53회차 R53W-1: 그린 읽기의 번호(my)를 기억한다(랙 종류 창 잠금) — 버리기 판정은 여전히 latestLoader 하나
    expect(src).toMatch(/const loadTree = useMemo\(\(\) => latestLoader\(\(\) => fetchJson\('\/tools\/rack'\), \{ ok: \(t, my\) => \{ treeSeqRef\.current = my; setTreeSeq\(my\); setTree\(t\); setTreeErr\(null\); \}, fail: \(e\) => setTreeErr\(e\) \}\), \[\]\);/);
    expect(src).not.toMatch(/\+\+treeSeq|my !== treeSeq|my === treeSeq/);   // 옛 순번 버리기 짜임(1c01222c ~ 51회차 전)
  });
});

describe('R51L-1 = R51W-3 되돌리기 — 미리 보기의 종류 표지를 보낸다', () => {
  it('배선: detail.restoreTypes(글자일 때만)를 types 로 넘긴다', () => {
    expect(src).toMatch(/versionRestoreRun\(\{ corpId, versionId: selVid, latestId: Number\.isInteger\(detail\?\.restoreBase\) \? detail\.restoreBase : null, types: typeof detail\?\.restoreTypes === 'string' \? detail\.restoreTypes : undefined \}/);
  });
  it('글자면 expectTypes 로 싣고(빈 글자 포함) · 아니면 싣지 않는다 · 종류 충돌은 그 까닭을 밝히고 미리 보기를 다시 읽는다', async () => {
    const sent = []; const msgs = []; const calls = [];
    const io = (res) => ({
      post: async (b) => { sent.push(b); return res; }, reload: async () => ({ latestId: 9 }), setBusy: () => {}, setMsg: (m) => msgs.push(m), setConfirm: () => {},
      refreshDetail: () => calls.push('refresh'), clearPick: () => {}, onRestored: () => {}, onFailed: () => {},
    });
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 3, latestId: 7, types: '' }, io({ ok: true, restoredFrom: 3, latestId: 8 }))).toBe('ok');
    expect(sent[0]).toEqual({ op: 'version.restore', corpId: 'kr', versionId: 3, expectLatestId: 7, expectTypes: '' });
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 3, latestId: 7 }, io({ ok: true, restoredFrom: 3, latestId: 8 }))).toBe('ok');
    expect('expectTypes' in sent[1]).toBe(false);
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 3, latestId: 7, types: 't1' }, io({ ok: false, code: 'versionConflict', why: 'types', reason: 'r' }))).toBe('conflict');
    expect(sent[2].expectTypes).toBe('t1'); expect(calls).toEqual(['refresh']);
    expect(msgs.at(-1)).toBe(V.restoreConflictText('types'));
    expect(V.restoreConflictText('types')).toMatch(/랙 종류가 지워져/);
    expect(V.restoreConflictText(undefined)).toMatch(/랙 실장도가 바뀌어/);
  });
});
