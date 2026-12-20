// 랙 실장도 — 2026-12-20 50회차(49회차 수정분 반증) 수정의 화면 몫.
//   R50S-1 미리 채우기 눈이 빈 글리프 U+1D159 · U+16FE4 를 보지 않아 등록부 이름 '10.20<U+1D159>.30.71' 이 그대로 채워졌다(11-26 부터) — 서버 정리가 공백으로 저장하는 글자 전부를 뺀다 ·
//   R50S-3 점 닮은 글자('。' · '․' · '·' …)로 적은 IPv4 도 점으로 본다(서버 가림 집계 `rack/altIp.js` 와 같은 구분자 — 53회차부터 손 목록 대신 규칙 `altSep` · 54회차부터 토큰 판정 `quadWholeW`) ·
//   R50W-1 랙 종류 동작 중 창을 닫았다 다시 열면 목록 다시 읽기 동안 새 창의 단추가 풀렸다(49회차 고침은 같은 창만 덮었다) — 부모가 센다(`pendingRun`) ·
//   R50W-2 되돌리기 대조 번호를 목록의 latestId 로 보내 되돌리기 신호로 목록만 다시 읽은 뒤 옛 미리 보기로 누른 되돌리기가 대조를 통과했다(49회차 R49W-3 ② 의 회귀) —
//     서버가 미리 보기와 같은 시점에 싣는 `restoreBase` 를 보낸다. 서버 몫은 rackR50fix1220.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as V from './rackView.js';
import * as S from '../../../../server/src/rack/layout.js';
import * as A from '../../../../server/src/rack/altIp.js';
import { stripComments } from '../../../../server/test/_stripComments.js';

const src = stripComments(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'RackTool.jsx'), 'utf8'));
const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
/** useState 세터 흉내 — 함수면 지금 값에 적용(React 의 함수 갱신과 같다). */
const cell = (v0) => { const c = { v: v0, set: (f) => { c.v = typeof f === 'function' ? f(c.v) : f; } }; return c; };
/** 52회차까지의 손 목록(`DOT_LIKE` · `LABEL_DOTS`) — 53회차부터 규칙(`altSep` · 54회차부터 토큰 판정 `quadWholeW`)이 대신한다. 옛 목록의 글자는 여전히 구분자여야 한다. */
const OLD_DOT_LIKE = ['\u00B7', '\u2024', '\u2027', '\u2219', '\u22C5', '\u3002', '\u30FB', '\uFE52', '\uFF61', '\uFF65', '\u2E31', '\u2E33', '\uA4F8', '\u06F0'];

describe('R50S-1 · R50S-3 미리 채우기 — 서버 정리 · 집계와 같은 눈', () => {
  it('빼는 글자 = JS 공백류 + 서버 빈 글리프 집합 · 점으로 보는 글자 = 서버 점 닮은 글자 목록(같은 목록)', () => {
    // 51회차 재설계: 빈 글리프 3자 목록 → 서버 글자 허용 목록 밖 글자 전부(`layout.js unshownCp` — 전 코드 포인트 대조는 rackViewR51fix1220)
    for (const ch of ['\u2800', '\u{1D159}', '\u{16FE4}', '\uFFFC', '\u{16910}']) expect(new RegExp(V.LABEL_BLANKS.source, 'u').test(ch)).toBe(true);
    for (const d of OLD_DOT_LIKE) { expect(A.altSep(d), d).toBe(true); expect(V.quadWholeW(`10${d}20${d}30${d}71`), d).toBe(true); }
  });
  it('서버 정리가 공백으로 저장하는 글자(전 글자)로 띄운 IPv4 는 채우지 않는다 — 원문 꼴도 · 저장된 꼴도', () => {
    let spaced = 0;
    // 51회차: 공백으로 저장하는 글자가 허용 목록 밖 전부(100만여 자)로 늘어 — BMP 는 전부 · 아스트랄 평면(모두 허용 목록 밖 — 같은 갈래)은 61자마다 + 잰 빈 글리프.
    //   미리 채우기 눈(LABEL_BLANKS)과 서버 판정이 전 코드 포인트에서 같은지는 rackViewR51fix1220 이 본다.
    const cps = [];
    for (let cp = 0; cp <= 0xffff; cp += 1) cps.push(cp);
    for (let cp = 0x10000; cp <= 0x10ffff; cp += 61) cps.push(cp);
    cps.push(0x1d159, 0x16fe4, 0x16910, 0x13441, 0x13442, 0x1f600);
    for (const cp of cps) {
      const ch = String.fromCodePoint(cp);
      if (S.cleanText(`a${ch}b`, 20) !== 'a b') continue;
      spaced += 1;
      const hex = `U+${cp.toString(16)}`;
      expect(V.defaultLabelOf({ name: `10.20${ch}.30.71` }), hex).toBe('');
      expect(V.defaultLabelOf({ name: S.cleanText(`10.20${ch}.30.71`, 64) }), `저장된 꼴 ${hex}`).toBe('');
      expect(V.defaultLabelOf({ name: `SVZ${ch}0009`, serviceTag: 'SVZ0009' }), `태그 ${hex}`).toBe('');
    }
    expect(spaced).toBeGreaterThan(1000);   // White_Space 25 + 허용 목록 밖 글자(51회차)
  });
  it('점 닮은 글자로 적은 IPv4(포트 포함)는 채우지 않는다 · 점 닮은 글자가 든 이름 · 세 마디는 그대로', () => {
    for (const d of OLD_DOT_LIKE) {
      const hex = `U+${d.codePointAt(0).toString(16)}`;
      expect(V.defaultLabelOf({ name: `10${d}20${d}30${d}71` }), hex).toBe('');
      expect(V.defaultLabelOf({ name: `10.20${d}30.71:443` }), hex).toBe('');
      expect(V.defaultLabelOf({ name: `web${d}01` }), hex).toBe(`web${d}01`);
      expect(V.defaultLabelOf({ name: `1${d}2${d}3` }), hex).toBe(`1${d}2${d}3`);
      expect(V.defaultLabelOf({ name: `SV${d}Q1`, serviceTag: `SV${d}Q1` }), `태그도 같은 눈 ${hex}`).toBe('');
    }
    expect(V.defaultLabelOf({ name: 'ad01.dc1' })).toBe('ad01.dc1');
  });
});

describe('R50W-1 랙 종류 동작 — 부모가 센다(다시 연 창도 끝날 때까지 잠긴다)', () => {
  it('fn 은 그 자리에서 부르고 값을 넘긴다 · 겹친 동작의 끝이 다른 동작을 풀지 않는다 · 거절 · 던짐도 줄인다', async () => {
    const n = cell(0); const run = V.pendingRun(n.set);
    let called = false;
    const p0 = run(() => { called = true; return 7; });
    expect(called).toBe(true); expect(n.v).toBe(1);
    expect(await p0).toBe(7); expect(n.v).toBe(0);
    const g1 = gate(); const g2 = gate();
    const p1 = run(() => g1.p); const p2 = run(() => g2.p);
    expect(n.v).toBe(2);
    g1.open(true); expect(await p1).toBe(true);
    expect(n.v).toBe(1);   // 뒤 동작이 가는 중 — 잠금 유지
    g2.fail(new Error('x')); await expect(p2).rejects.toThrow('x');
    expect(n.v).toBe(0);
    await expect(run(() => { throw new Error('sync'); })).rejects.toThrow('sync');
    expect(n.v).toBe(0);
  });
  it('동작(요청 + 목록 다시 읽기) 중 창을 닫았다 다시 열어도(누른 표식 없음) 부모의 수로 잠긴다 — 다시 읽기가 끝나야 풀린다', async () => {
    const n = cell(0); const run = V.pendingRun(n.set);
    const post = gate(); const tree = gate();
    let parentBusy = false;
    const action = run(async () => { parentBusy = true; await post.p; parentBusy = false; await tree.p; return true; });   // run 의 저장 표시는 요청 동안만
    const reopened = () => V.typesLocked(parentBusy || n.v > 0, null);   // 새 창 — acting 은 비어 있다
    expect(reopened()).toBe(true);
    post.open(); await Promise.resolve(); await Promise.resolve();
    expect(parentBusy).toBe(false);
    expect(reopened(), '요청은 끝났고 목록을 다시 읽는 중 — 49회차 판은 여기서 풀렸다').toBe(true);
    tree.open(); await action;
    expect(reopened()).toBe(false);
  });
  it('배선 — 창의 busy 에 부모의 수를 더하고 추가 · 지우기가 typesRun 을 지난다(창을 닫아도 수는 부모에 남는다)', () => {
    expect(src).toMatch(/const \[typesPending, setTypesPending\] = useState\(0\);/);
    expect(src).toMatch(/const typesRun = useMemo\(\(\) => pendingRun\(setTypesPending\), \[\]\);/);
    expect(src).toMatch(/<TypesModal types=\{types\} busy=\{busy \|\| typesPending > 0\}/);
    expect(src).toMatch(/onAdd=\{\(name, heightU\) => typesRun\(async \(\) => \{ const r = await run\(\{ op: 'type\.add'[^}]*\}[^}]*\}\); if \(r\) await reloadAfterTypes\(\); return !!r; \}\)\}/);   // 53회차 R53W-1: 다시 읽기는 잠금 도우미(typesReloadHold)로
    expect(src).toMatch(/onRemove=\{\(id\) => \{ if \(!window\.confirm\(.*?\)\) return false; return typesRun\(async \(\) => \{ const r = await run\(\{ op: 'type\.remove', id \}/);
    expect(src.match(/typesRun\(/g)).toHaveLength(2);
  });
});

describe('R50W-2 되돌리기 대조 번호 — 미리 보기와 같은 시점의 서버 값', () => {
  it('versionRestoreRun 에 detail.restoreBase 를 넘긴다(없으면 null — 서버가 409 로 미리 보기를 다시 읽게) · 목록의 latestId 를 넘기지 않는다', () => {
    expect(src).toMatch(/versionRestoreRun\(\{ corpId, versionId: selVid, latestId: Number\.isInteger\(detail\?\.restoreBase\) \? detail\.restoreBase : null, types: /);   // 51회차 R51L-1 — 종류 표지도 함께(rackViewR51fix1220)
    expect(src).not.toMatch(/versionRestoreRun\(\{[^}]*list\?\.latestId/);
  });
  it('보낸 번호가 그대로 expectLatestId 로 · 충돌이면 미리 보기를 다시 읽는다', async () => {
    const sent = []; const calls = [];
    const io = (code) => ({
      post: async (b) => { sent.push(b); return code ? { ok: false, code, reason: 'r' } : { ok: true, restoredFrom: 3, latestId: 9 }; },
      reload: async () => ({ latestId: 9 }), setBusy: () => {}, setMsg: () => {}, setConfirm: () => {},
      refreshDetail: () => calls.push('refresh'), clearPick: () => {}, onRestored: () => {}, onFailed: () => {},
    });
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 3, latestId: 7 }, io('versionConflict'))).toBe('conflict');
    expect(sent[0].expectLatestId).toBe(7); expect(calls).toEqual(['refresh']);
    expect(await V.versionRestoreRun({ corpId: 'kr', versionId: 3, latestId: null }, io(null))).toBe('ok');
    expect(sent[1].expectLatestId).toBe(null);
  });
});
