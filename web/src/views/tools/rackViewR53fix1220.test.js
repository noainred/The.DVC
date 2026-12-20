// 랙 실장도 — 2026-12-20 53회차(52회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR53fix1220.
//   R53L-1 웹 눈(`eyeOf`)도 NFC 앞 결합 문자 연속 30자 상한 — 서버 `seenText` 와 같은 자리(빠지면 31자 뒤 합쳐지는 부호에서 두 눈이 갈린다) ·
//   R53S-1 접은 글(`foldCodeW` = 서버 `foldCode`) · R53S-2 미리 채우기의 점 닮은 글자 손 목록(`LABEL_DOTS`)을 규칙(`v4Flat` — 54회차에 토큰 판정 `quadWholeW` 로 바뀜 · 서버 집계 `altSep` 과 같은 구분자)으로 —
//     집계와 미리 채우기가 전 BMP 에서 같은 판정인지 대조한다 ·
//   R53W-1(W 재현 · 11-20 부터) 랙 종류 동작 뒤 목록 다시 읽기가 실패하면 창이 쓰기 전 목록을 단추가 열린 채 보였고(지운 종류의 '지우기' → 404 · 같은 이름 추가 → 409)
//     실패 띠는 창의 덮개 아래였다 — 그 읽기 이상을 그릴 때까지 잠그고 창 안에 띠(`typesListStale` · `typesReloadHold`) ·
//   R53W-2(W 변이 재현 — 시험 공백) 미리 채우기 변이 셋(점 닮은 글자 바꾸기 · 첫 판정 · 점 무더기)이 살아남았다 — 죽이는 입력을 고정한다.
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
const cell = (v0) => { const c = { v: v0, set: (f) => { c.v = typeof f === 'function' ? f(c.v) : f; } }; return c; };
const hex = (c) => `U+${c.toString(16)}`;
const MIX = ['\u0301', '\u0316', '\u0334', '\u0327', '\u031B', '\u0345', '\u05B0', '\u0E38', '\u302A', '\u302E', '\u1DCE', '\u0F71'];

describe('R53L-1 · R53S-1 웹 눈 = 서버 눈(결합 문자 연속 상한 · 접은 글)', () => {
  it('접기는 서버와 같다(전 BMP)', () => {
    for (let c = 0; c < 0x10000; c += 1) expect(V.foldCodeW(c), hex(c)).toBe(S.foldCode(c));
  });
  it('긴 결합 문자 연속 — 31자 뒤에 합쳐지는 부호가 와도 웹 · 서버 눈이 같다(상한이 같은 자리)', () => {
    // 'A' + 합쳐지지 않는 아래 부호 30자 + U+0301: 상한이 있으면 U+0301 은 잘려 'A' · 없으면 NFC 가 'Á' 로 합친다
    const below30 = `A${'\u0316'.repeat(30)}\u0301`;
    expect(S.seenText(below30)).toBe('A');
    expect(V.serialFold(below30)).toBe('a');
    let seed = 53;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const POOL = ['A', 'e', 'S', 'i', '0', '.', ' ', '가', 'テ', '\u1100', '\u1161', 'ｓ', '\u200B', '\t', ...MIX];
    for (let i = 0; i < 4000; i += 1) {
      let x = '';
      const parts = 1 + rnd(5);
      for (let j = 0; j < parts; j += 1) {
        x += POOL[rnd(POOL.length)];
        if (rnd(2) === 0) { const run = 20 + rnd(30); for (let q = 0; q < run; q += 1) x += MIX[rnd(MIX.length)]; }
      }
      expect(V.serialFold(x), JSON.stringify(x)).toBe(S.seenText(x).toLowerCase());
      expect(V.serialSearchKey(x), JSON.stringify(x)).toBe(S.serialKeyOf(x));
    }
  });
});

describe('R53S-2 · R53W-2 미리 채우기 — 구분자 규칙(집계와 같은 판정)', () => {
  it('집계(altIpLike)와 미리 채우기가 띄운 IPv4 ‘10X20X30X71’ 를 전 BMP 에서 같게 본다 — 전각 마침표 하나만 예외(접으면 보통 IPv4)', () => {
    const diff = [];
    for (let c = 0; c < 0x10000; c += 1) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const x = String.fromCharCode(c);
      if (/[0-9A-Za-z .:]/.test(x)) continue;   // 숫자 · 영문자 · 공백 · 점(보통 IPv4 — 지금 가림이 잡고 집계는 세지 않는다) · 콜론(포트)
      const name = `10${x}20${x}30${x}71`;
      if (A.altIpLike(name) !== (V.defaultLabelOf({ name }) === '')) diff.push(hex(c));
    }
    expect(diff).toEqual(['U+ff0e']);
    expect(V.defaultLabelOf({ name: '10\uFF0E20\uFF0E30\uFF0E71' })).toBe('');   // 예외 글자도 미리 채우기는 비운다(보통 IPv4)
  });
  it('52회차에 빠진 점 모양 글자 · 한글 아래아 · 한자 획 · 하이픈으로 나눈 IP 는 채우지 않는다 · 악센트 붙은 글자로 나눈 꼴 · 이름은 채운다', () => {
    for (const x of ['\u2F02', '\u31D4', '\u309C', '\u318D', '\u4E36', '-', '_', '/', '\u30FB', '\u00B7'])
      expect(V.defaultLabelOf({ name: `10${x}20${x}30${x}71` }), hex(x.charCodeAt(0))).toBe('');
    for (const name of ['10é20é30é71', 'web-01', 'db_02.dc1', 'rack 10 20', 'v1.2.3', '1.2.3 12U', '10 20 30 40 50', '한국 서버 01', 'いすゞ-db01', 'ad01.dc1'])
      expect(V.defaultLabelOf({ name }), name).toBe(name);
  });
  it('W 변이를 죽이는 입력(마디 안 빈칸 · 점 닮은 글자와 공백 섞기 · 구분자 무더기 · 그림 글자)', () => {
    for (const name of ['10\u300220 30\u300240', '10\u00B720 30\u00B771', '1 0.20.30.40', '10.2\u200A0.30.71', '10.20.3\u{1F600}0.71', '10   20   30   40', '10\t \t20 30 40',
      '..10.20.30.71..', '-10-20-30-71-', '10.20.30.71:443', '10\u300220\u300230\u300271:8443'])
      expect(V.defaultLabelOf({ name }), JSON.stringify(name)).toBe('');
    // 54회차: `v4Flat`(영문 · 숫자 밖 무더기를 모두 점으로) → 토큰 판정 `quadWholeW`(서버 `altIp.js quadWhole` 의 사본 — rackViewR54fix1220 이 대조)
    expect(V.quadWholeW('..10..20...30.71.')).toBe(true);
    expect(V.quadWholeW('.')).toBe(false);
    expect(V.quadWholeW('10.20.30.71:443')).toBe(true);
    expect(V.quadWholeW('10.20.30.71:123456')).toBe(false);
  });
  it('태그 그대로인 이름 — 글자 · 숫자만 남긴 키로 대조(구분자 · 악센트 무관) · 다른 태그는 채운다', () => {
    for (const [name, tag] of [['SVQ-000E', 'SVQ000E'], ['svq 000e', 'SVQ000E'], ['SVQ000\u00C9', 'SVQ000E'], ['SVQ・000E', 'SVQ000E'], ['\u015AVQ000E', 'SVQ000E']])
      expect(V.defaultLabelOf({ name, serviceTag: tag }), name).toBe('');
    expect(V.defaultLabelOf({ name: 'SVQ000F', serviceTag: 'SVQ000E' })).toBe('SVQ000F');
    expect(V.defaultLabelOf({ name: 'node SVQ000E', serviceTag: 'SVQ000E' })).toBe('node SVQ000E');
  });
});

describe('R53W-1 랙 종류 창 — 쓰기 뒤 목록을 그릴 때까지 잠근다', () => {
  it('typesListStale: 기다리는 읽기 번호보다 앞 읽기를 그렸으면 잠금', () => {
    expect(V.typesListStale(0, 0)).toBe(false);
    expect(V.typesListStale(3, 2)).toBe(true);
    expect(V.typesListStale(3, 3)).toBe(false);
    expect(V.typesListStale(3, 5)).toBe(false);
  });
  it('latestLoader 는 그린 읽기의 번호를 넘기고 load.seq() 는 마지막으로 시작한 번호', async () => {
    const got = []; const g1 = gate();
    const load = V.latestLoader(() => g1.p, { ok: (v, my) => got.push([v, my]), fail: () => {} });
    expect(load.seq()).toBe(0);
    const p = load();
    expect(load.seq()).toBe(1);
    g1.open('L1'); await p;
    expect(got).toEqual([['L1', 1]]);
  });
  it('typesReloadHold: 다시 읽기가 실패하면 그 번호로 잠그고 · 다시 시도가 성공하면 풀린다 · 밀린 읽기가 성공하면 잠그지 않는다', async () => {
    const shown = { n: 0 }; const need = cell(0); const errs = [];
    let next = null;
    const load = V.latestLoader(() => next(), { ok: (v, my) => { shown.n = my; }, fail: (e) => errs.push(e) });
    const reload = V.typesReloadHold(load, () => shown.n, need.set);
    next = async () => 'L1'; await load();                       // 처음 목록(1)
    next = async () => { throw new Error('down'); };
    await reload();                                              // 쓰기 뒤 다시 읽기(2) 실패
    expect(need.v).toBe(2); expect(shown.n).toBe(1);
    expect(V.typesListStale(need.v, shown.n)).toBe(true);        // 창은 잠기고 실패 띠
    next = async () => 'L3'; await load();                       // 다시 시도(3) 성공
    expect(V.typesListStale(need.v, shown.n)).toBe(false);
    // 밀린 읽기: 쓰기 뒤 읽기(4)가 가는 동안 새 읽기(5)가 시작돼 성공 — 4 는 5 를 기다리고, 5 를 그렸으니 잠그지 않는다
    const g4 = gate(); const g5 = gate();
    next = () => g4.p; const r = reload();
    next = () => g5.p; const p5 = load();
    g4.open('L4'); g5.open('L5'); await Promise.all([r, p5]);
    expect(shown.n).toBe(5); expect(V.typesListStale(need.v, shown.n)).toBe(false);
    // 쓰기 뒤 읽기(6)가 가는 동안 새 읽기(7)가 실패 · 6 이 뒤에 성공 — 6 을 그렸으니(쓰기를 담은 목록) 잠그지 않는다
    const g6 = gate(); const g7 = gate();
    next = () => g6.p; const r6 = reload();
    next = () => g7.p; const p7 = load();
    g7.fail(new Error('down7')); await p7;
    g6.open('L6'); await r6;
    expect(shown.n).toBe(6); expect(V.typesListStale(need.v, shown.n)).toBe(false);
  });
  it('배선: 목록 읽기가 그린 번호를 기억 · 동작 뒤 다시 읽기는 잠금 도우미로 · 창은 잠금 · 창 안 실패 띠', () => {
    expect(src).toMatch(/latestLoader\(\(\) => fetchJson\('\/tools\/rack'\), \{ ok: \(t, my\) => \{ treeSeqRef\.current = my; setTreeSeq\(my\);/);
    expect(src).toMatch(/const reloadAfterTypes = useMemo\(\(\) => typesReloadHold\(loadTree, \(\) => treeSeqRef\.current, setTypesNeed\), \[loadTree\]\);/);
    expect(src.match(/if \(r\) await reloadAfterTypes\(\);/g) || []).toHaveLength(2);   // 추가 · 지우기 둘 다
    expect(src).not.toMatch(/if \(r\) await loadTree\(\);/);
    expect(src).toMatch(/<TypesModal types=\{types\}[\s\S]{0,200}?stale=\{treeErr\} staleLocked=\{typesListStale\(typesNeed, treeSeq\)\} onRetry=\{\(\) => \{ loadTree\(\); \}\}/);
    expect(src).toMatch(/const locked = typesLocked\(busy \|\| staleLocked, acting\);/);
    expect(src).toMatch(/\{stale \? <StaleBanner what="목록을" error=\{stale\} locked=\{staleLocked\} onRetry=\{onRetry\} \/> : null\}/);
  });
});
