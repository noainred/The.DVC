// 랙 실장도 — 2026-12-20 54회차(53회차 수정분 반증) 수정의 화면 몫. 서버 몫은 rackR54fix1220.
//   R54W-1(W 재현 — 53회차 `v4Flat` 이 만듦): 미리 채우기가 영문 · 숫자 밖 무더기를 모두 점으로 접어 한글 · 가나 · 키릴 낱말이 든 이름('랙 10.20.30.71' ·
//     '수원 2센터 3층 15열 4번' · '버전 1.2.3.4')을 비웠다 → 서버 집계와 **같은 토큰 판정**의 사본 `quadWholeW`(= 서버 `altIp.js quadWhole` — 여기서 대조).
//   R54W-2(W 변이 — 시험 틈): `latestLoader` 실패 갈래의 남겨 둔 번호 · `typesReloadHold` 의 기다림 · 낡은 화면 띠의 잠금 문구가 시험에 닿지 않았다.
//   R54W-3(W — 시험 틈): 미리 채우기 첫 판정(마디 안 빈칸)을 가르는 입력이 없었다. R54L-1 웹 눈의 결합 문자 상한도 뒤 보기(서버와 같은 식).
import { describe, it, expect } from 'vitest';
import * as V from './rackView.js';
import * as S from '../../../../server/src/rack/layout.js';
import * as A from '../../../../server/src/rack/altIp.js';

const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const hex = (c) => `U+${c.toString(16)}`;
const eyeFold = (x) => S.matchFold(S.seenText(x));

describe('R54W-1 미리 채우기 = 서버 토큰 판정(quadWhole)', () => {
  it('웹 사본 quadWholeW = 서버 quadWhole — 전 BMP 를 마디 사이(한 글자 · 두 글자 · 공백 섞기)에 · 무작위 글', () => {
    const diff = [];
    for (let c = 0; c < 0x10000; c += 1) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const x = String.fromCharCode(c);
      for (const name of [`10${x}20${x}30${x}71`, `10${x}${x}20.30.71`, `${x}10.20 30.71`, `10.20.30.71${x}`, `1 0${x}20${x}30${x}40`]) {
        const e = eyeFold(name);
        if (V.quadWholeW(e) !== A.quadWhole(e)) diff.push(`${hex(c)} ${JSON.stringify(name)}`);
      }
    }
    expect(diff).toEqual([]);
    let seed = 0x54b1;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const POOL = ['1', '0', '2', '5', '9', '.', '.', ' ', ' ', '-', ':', '/', '(', ')', '\u318d', '\ub799', '\uce35', 'a', 'U', '\u3002', '\u30b5', '\u0441', '\u0663', '\u00b7', '\u2024'];
    let whole = 0;
    for (let i = 0; i < 40000; i += 1) {
      let x = ''; const n = 1 + rnd(20);
      for (let j = 0; j < n; j += 1) x += POOL[rnd(POOL.length)];
      const w = A.quadWhole(x);
      expect(V.quadWholeW(x), JSON.stringify(x)).toBe(w);
      if (w) whole += 1;
    }
    expect(whole).toBeGreaterThan(100);
  });
  it('W 재현 이름(한글 · 가나 · 키릴 낱말 · 괄호 꼬리 · 층 · 판 번호)은 채운다 · 앞뒤가 구분자 · 포트뿐인 주소 꼴은 비운다', () => {
    for (const name of ['\ub799 10.20.30.71', '\u30b5\u30fc\u30d0 10.20.30.71', '\u0441\u0435\u0440\u0432\u0435\u0440 10.20.30.71', '10.20.30.71(\uad6c)',
      '\uc218\uc6d0 2\uc13c\ud130 3\uce35 15\uc5f4 4\ubc88', '\uc11c\uc6b81\uc13c\ud1302\uce353\uc5f44\ubc88', '\ubc84\uc804 1.2.3.4', 'rack 10.20.30.71', 'node3 10.20.30.71'])
      expect(V.defaultLabelOf({ name }), name).toBe(name);
    // 마디 값 0~255(53회차까지의 미리 채우기는 값을 보지 않았다 — 54회차부터 256 이상이면 주소 꼴이 아니라 이름)
    for (const name of ['10.20.30.256', '256.1.1.1', '1 0.20.30.256']) expect(V.defaultLabelOf({ name }), name).toBe(name);
    expect(V.defaultLabelOf({ name: '255.1.1.1' })).toBe('');
    // R54W-3: 첫 판정(마디 안 빈칸 — 공백을 지운 눈)을 가르는 입력
    for (const name of ['1 0-20-30-40', '1 0\u300220\u300230\u300240', '10-2 0-30-40', '1 0/20/30/40:443', '1 0.20.30.40', '10.2 0.30.71', '[10.20.30.71]', '10\u318d20\u318d30\u318d71'])
      expect(V.defaultLabelOf({ name }), JSON.stringify(name)).toBe('');
  });
  it('미리 채우기가 비우는 주소 꼴(quadWholeW) ⇒ 집계가 센다 · 또는 그냥 IPv4(지금 가림이 잡는다)', () => {
    let seed = 0x54c1;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const POOL = ['1', '0', '2', '5', '.', '.', ' ', '-', ':', '\u318d', '\ub799', 'a', '3', '\u3002', '/', '(', '\t'];
    let n0 = 0;
    for (let i = 0; i < 30000; i += 1) {
      let name = ''; const n = 1 + rnd(18);
      for (let j = 0; j < n; j += 1) name += POOL[rnd(POOL.length)];
      if (!A.quadWhole(eyeFold(name))) continue;
      n0 += 1;
      const plain = /^[^\p{L}\p{N}]*\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d{1,5})?[^\p{L}\p{N}]*$/u.test(eyeFold(name));
      expect(A.altIpLike(name) || plain, JSON.stringify(name)).toBe(true);
      expect(V.defaultLabelOf({ name }), JSON.stringify(name)).toBe('');
    }
    expect(n0).toBeGreaterThan(200);
  });
});

describe('R54W-2 랙 종류 창 잠금 · 낡은 화면 띠', () => {
  it('latestLoader: 가장 새 읽기가 실패하면 밀려 남겨 둔 목록을 그 읽기의 번호로 그린다(잠금은 쓰기 뒤 읽기 번호와 견준다)', async () => {
    const got = []; const fails = []; const gs = [gate(), gate(), gate()];
    let i = 0;
    const load = V.latestLoader(() => gs[i++].p, { ok: (v, my) => got.push([v, my]), fail: (e) => fails.push(e.message) });
    const p1 = load(); gs[0].open('L1'); await p1;
    const p2 = load(); const p3 = load();   // 2 · 3 가는 중(3 이 쓰기 뒤 읽기라고 하자)
    gs[1].open('L2');                       // 2 성공 — 밀렸으니 남겨 둔다(밀린 읽기는 가장 새 읽기를 기다린다 — p2 는 p3 뒤에 풀린다)
    for (let k = 0; k < 5; k += 1) await Promise.resolve();
    expect(got).toEqual([['L1', 1]]);
    gs[2].fail(new Error('down3')); await Promise.all([p2, p3]);
    expect(got).toEqual([['L1', 1], ['L2', 2]]);
    expect(fails).toEqual(['down3']);
    expect(V.typesListStale(3, got.at(-1)[1])).toBe(true);   // 쓰기 뒤 읽기(3)를 그리지 못했다 — 창은 잠긴 채
  });
  it('typesReloadHold: 읽기가 끝날 때까지 기다린다 · 그 읽기를 그렸으면 잠그지 않는다(hold 를 부르지 않는다)', async () => {
    const shown = { n: 0 }; const holds = []; const g = gate();
    const load = V.latestLoader(() => g.p, { ok: (v, my) => { shown.n = my; }, fail: () => {} });
    const reload = V.typesReloadHold(load, () => shown.n, (f) => holds.push(f(0)));
    let done = false;
    const r = reload().then(() => { done = true; });
    for (let k = 0; k < 5; k += 1) await Promise.resolve();
    expect(done).toBe(false);
    expect(holds).toEqual([]);
    g.open('L1'); await r;
    expect(done).toBe(true);
    expect(holds).toEqual([]);
    expect(shown.n).toBe(1);
  });
  it('staleBannerText: 사유 괄호 · 잠금 문구', () => {
    expect(V.staleBannerText('목록을', '', true)).toBe('목록을 다시 불러오지 못했습니다 — 아래는 직전에 불러온 내용입니다(다시 불러올 때까지 편집은 잠깁니다).');
    expect(V.staleBannerText('전산실을', '시간 초과', false)).toBe('전산실을 다시 불러오지 못했습니다(시간 초과) — 아래는 직전에 불러온 내용입니다.');
  });
});

describe('R54L-1 웹 눈의 결합 문자 상한(뒤 보기)', () => {
  it('30자 안팎 연속이 되풀이돼도 같은 길이의 폭 없는 공백 글보다 몇 배 안쪽 · 서버 눈과 같은 글', () => {
    const n = 16384; const MK = '\u0301';
    const mk = (k) => { let s = ''; while (s.length < n) s += `a${MK.repeat(k)}`; return s.slice(0, n); };
    const base = `a${'\u200b'.repeat(n - 1)}`;
    // 70회차: 두 글을 번갈아 재고 가장 빠른 값끼리 견준다 — 따로 다섯 번씩 재면 한쪽 묶음에만 부하가 겹쳐 ×4.03 이 나왔다(서버 전량과 동시 · 부하 없이 ×1.7~2.7 · 결함 식은 ×7 안팎)
    const once = (fn) => { const t = performance.now(); fn(); return performance.now() - t; };
    const ratioOf = (x, y) => { let bx = Infinity; let by = Infinity; for (let i = 0; i < 15; i += 1) { bx = Math.min(bx, once(x)); by = Math.min(by, once(y)); } return bx / Math.max(0.05, by); };
    for (const k of [29, 30, 31]) {
      const hard = mk(k);
      V.serialFold(hard); V.serialFold(base);
      const r = ratioOf(() => V.serialFold(hard), () => V.serialFold(base));
      expect(r, `연속 ${k}자 ×${r.toFixed(2)}`).toBeLessThan(4);
      expect(V.serialFold(hard)).toBe(S.seenText(hard).toLowerCase());
    }
  });
});
