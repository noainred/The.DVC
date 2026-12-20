// 랙 실장도 — 2026-12-20 52회차(51회차 수정분 반증) 수정의 화면 몫.
//   허용 목록 재설계(글꼴과 무관한 규칙 — 서버 rackR52fix1220): 웹 눈(serialSearchKey · serialFold · 미리 채우기)이 서버 눈(NFC · 결합 문자 지움 · 탭은 공백)과 같다 ·
//   R52S-1 · R52S-2 미리 채우기가 시리아 점 · 결합 문자를 낀 IP · 태그를 채우지 않는다(52회차에 뺀 점 닮은 글자 U+0660 · U+0701 · U+0702 로 나눈 IP 도) ·
//   R52W-2(51회차 회귀) 허용 목록 밖 글자 하나만 친 검색어가 공백이 든 시리얼 전부와 부분 일치했다 ·
//   R52W-3(W 관찰 → 메인 확정 · 51회차 전부터) 밀린 목록 읽기가 성공하고 가장 새 읽기가 실패하면 받은 목록을 버려 지운 줄이 남았다.
import { describe, it, expect } from 'vitest';
import * as V from './rackView.js';
import * as S from '../../../../server/src/rack/layout.js';
import * as A from '../../../../server/src/rack/altIp.js';

const gate = () => { let open; let fail; const p = new Promise((r, j) => { open = r; fail = j; }); return { p, open, fail }; };
const cell = (v0) => { const c = { v: v0, set: (f) => { c.v = typeof f === 'function' ? f(c.v) : f; } }; return c; };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('웹 눈 = 서버 눈(52회차 — NFC · 결합 문자 · 탭)', () => {
  it('검색 키 = 서버 시리얼 키 · 부분 일치 글 = 서버 눈(소문자) — NFC 가 끼는 글자 무작위', () => {
    const POOL = ['A', 'Z', 'e', 'i', '0', '.', ' ', '\t', '\n', '\u0301', '\u0307', '\u3099', '\u309A', '\u302A', '\u200B', '\uFE0F', 'テ', 'ゝ', '\u1100', '\u1161', '\u11A8',
      '\uF9C4', '\uFA6C', '\u{2F800}', '\u{2F8A6}', '\u212B', '\u0958', '\u0F73', '\u0701', '\u0660', '\u06F0', 'ｓ', '\u3000', '\u{1F600}', '\uD800', '가'];
    let seed = 52;
    const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    for (let i = 0; i < 20000; i += 1) {
      let x = ''; const n = 1 + rnd(14);
      for (let j = 0; j < n; j += 1) x += POOL[rnd(POOL.length)];
      expect(V.serialSearchKey(x), JSON.stringify(x)).toBe(S.serialKeyOf(x));
      expect(V.serialFold(x), JSON.stringify(x)).toBe(S.seenText(x).toLowerCase());
    }
    // 53회차: 손 목록(`LABEL_DOTS` · `DOT_LIKE`) 대신 규칙 — 옛 목록 글자는 둘 다 구분자로 본다(전 BMP 대조는 rackViewR53fix1220)
    for (const d of ['\u00B7', '\u2024', '\u2027', '\u2219', '\u22C5', '\u3002', '\u30FB', '\uFE52', '\uFF61', '\uFF65', '\u2E31', '\u2E33', '\uA4F8', '\u06F0']) { expect(A.altSep(d), d).toBe(true); expect(V.v4Flat(`10${d}20${d}30${d}71`), d).toBe('10.20.30.71'); }
  });
});

describe('R52S-1 · R52S-2 · R52W-1 미리 채우기', () => {
  it('시리아 점 · 결합 문자 · 뺀 점 닮은 글자로 적은 IP · 태그는 채우지 않는다 · 가나 · 한자 이름은 그대로 채운다', () => {
    for (const name of ['10.\u070120.30.71', '10.\u070220.30.71', '10.20.3\u03070.71', '1\u03010.20.30.71:443', '10\u066020\u066030\u066040', '10\u070120\u070130\u070140', '10 20 30 40',
      '10 20.30 .71', '10  20  30  71', '\u0701 10 20 30 40', '10.20 .30.71:443', '10 20 30 40.'])
      expect(V.defaultLabelOf({ name }), JSON.stringify(name)).toBe('');
    expect(V.defaultLabelOf({ name: 'bmc SVC0\u03010003'.slice(4), serviceTag: 'SVC00003' })).toBe('');
    expect(V.defaultLabelOf({ name: 'SVZ00\u0307001', serviceTag: 'SVZ00001' })).toBe('');   // 숫자에 붙은 부호는 합쳐지지 않아 지운다(글자에 붙으면 'Ṡ' 처럼 합친 글자 — 닮은 글자 타협)
    for (const name of ['いすゞ-db01', 'こゝろ-01', '\uF9C4仁 센터', 'web 01', 'rack 10 20', 'rack 10 20 30', 'v1.2.3', '1.2.3 12U', '10 20 30 40 50', '한국 서버 01'])
      expect(V.defaultLabelOf({ name }), JSON.stringify(name)).toBe(name);
  });
});

describe('R52W-2 검색 — 허용 목록 밖 글자뿐인 검색어', () => {
  it('접으면 공백뿐인 검색어는 시리얼 부분 일치를 하지 않는다 · 옛 쌍둥이 찾기는 그대로', () => {
    const p = { label: 'TOK-CORE-01', serial: 'CN 0K4T 2215' };
    for (const q of ['⭐', '🔥', 'ก', 'م', '\u0701', '\u{1F600}\u{1F600}']) {
      expect(V.serialsMatch([p.serial], q.toLowerCase()), q).toBe(false);
      expect(V.matchPlace(p, q), q).toBe(false);
      expect(V.matchUnplaced({ name: 'x', serviceTag: p.serial }, q), q).toBe(false);
    }
    expect(V.serialsMatch(['SVZ 0001'], 'svz\u{1F600}0001')).toBe(true);
    expect(V.matchPlace(p, '0k4t')).toBe(true);
    expect(V.matchPlace({ serial: 'いすゞ01' }, 'ゞ0')).toBe(true);   // 52회차에 허용 목록에 든 글자는 글자 그대로 찾는다
  });
});

describe('R52W-3 목록 읽기 — 가장 새 읽기가 실패하면 받은 것 가운데 화면보다 새 목록을 그린다', () => {
  it('밀린 성공이 먼저 오고 가장 새 읽기가 실패: 그 목록을 그리고 실패를 알린다(동작 잠금이 풀린 뒤 지운 줄이 남지 않는다)', async () => {
    const pending = cell(0); const run = V.pendingRun(pending.set);
    const gs = [gate(), gate()]; let i = 0; const shown = []; const fails = [];
    const load = V.latestLoader(() => gs[i++].p, { ok: (t) => shown.push(t), fail: (e) => fails.push(e.message) });
    const post = gate();
    const act = run(async () => { const r = await post.p; if (r) await load(); return !!r; });
    post.open({ ok: true }); await tick(); await tick();
    load();   // 화면의 '새로 고침'
    gs[0].open('mine'); await tick(); await tick();
    expect(shown).toEqual([]);   // 가장 새 읽기를 기다린다(51회차 R51W-2)
    gs[1].fail(new Error('net'));
    expect(await act).toBe(true); await tick();
    expect(shown).toEqual(['mine']); expect(fails).toEqual(['net']); expect(pending.v).toBe(0);
  });
  it('가장 새 읽기가 먼저 실패하고 밀린 성공이 뒤에 와도 그린다 · 실패 표시는 다시 세운다', async () => {
    const gs = [gate(), gate()]; let i = 0; const log = [];
    const load = V.latestLoader(() => gs[i++].p, { ok: (t) => log.push(`ok:${t}`), fail: (e) => log.push(`fail:${e.message}`) });
    const p1 = load(); const p2 = load();
    gs[1].fail(new Error('net')); expect(await p2).toBe(null);
    gs[0].open('T1'); expect(await p1).toBe(null);
    expect(log).toEqual(['fail:net', 'ok:T1', 'fail:net']);
  });
  it('화면보다 낡은 응답은 그리지 않는다 · 밀린 성공 가운데 가장 새 것 · 새 읽기가 시작되면 앞 실패는 쓰이지 않는다', async () => {
    let gs = [gate(), gate()]; let i = 0; let log = [];
    let load = V.latestLoader(() => gs[i++].p, { ok: (t) => log.push(`ok:${t}`), fail: (e) => log.push(`fail:${e.message}`) });
    let p1 = load(); const p2 = load();
    gs[1].open('T2'); expect(await p2).toBe('T2');
    gs[0].open('T1'); expect(await p1).toBe('T2');
    expect(log).toEqual(['ok:T2']);
    gs = [gate(), gate(), gate()]; i = 0; log = [];
    load = V.latestLoader(() => gs[i++].p, { ok: (t) => log.push(`ok:${t}`), fail: (e) => log.push(`fail:${e.message}`) });
    p1 = load(); load(); const p3 = load();
    gs[0].open('T1'); gs[1].open('T2'); await tick(); await tick();
    gs[2].fail(new Error('net')); expect(await p3).toBe(null); expect(await p1).toBe(null);
    expect(log).toEqual(['ok:T2', 'fail:net']);
    gs = [gate(), gate(), gate()]; i = 0; log = [];
    load = V.latestLoader(() => gs[i++].p, { ok: (t) => log.push(`ok:${t}`), fail: (e) => log.push(`fail:${e.message}`) });
    p1 = load(); const q2 = load();
    gs[1].fail(new Error('net')); await q2;
    const q3 = load();   // 다시 읽기 — 앞 읽기의 실패 기억은 번호가 달라 쓰이지 않는다
    gs[0].open('T1'); await tick(); await tick();
    expect(log).toEqual(['fail:net']);   // 가장 새 읽기(3)가 가는 중이면 밀린 성공은 남겨 둔다
    gs[2].open('T3'); expect(await q3).toBe('T3');
    expect(log).toEqual(['fail:net', 'ok:T3']);
  });
  it('밀린 성공이 거꾸로 와도 가장 새 것을 남긴다 · 이미 그린 것보다 낡은 응답은 가장 새 읽기가 실패한 뒤에 와도 그리지 않는다', async () => {
    let gs = [gate(), gate(), gate(), gate()]; let i = 0; let log = [];
    let load = V.latestLoader(() => gs[i++].p, { ok: (t) => log.push(`ok:${t}`), fail: (e) => log.push(`fail:${e.message}`) });
    load(); load(); load(); const p4 = load();
    gs[2].open('T3'); await tick(); await tick();
    gs[1].open('T2'); await tick(); await tick();   // 더 낡은 성공이 뒤에 온다 — 남긴 'T3' 을 덮지 않는다
    gs[3].fail(new Error('net')); expect(await p4).toBe(null);
    expect(log).toEqual(['ok:T3', 'fail:net']);
    gs = [gate(), gate(), gate()]; i = 0; log = [];
    load = V.latestLoader(() => gs[i++].p, { ok: (t) => log.push(`ok:${t}`), fail: (e) => log.push(`fail:${e.message}`) });
    const p1 = load(); const p2 = load();
    gs[1].open('T2'); expect(await p2).toBe('T2');   // 그린 것 = 읽기 2
    const p3 = load();
    gs[2].fail(new Error('net')); expect(await p3).toBe(null);
    gs[0].open('T1'); await p1; await tick();   // 읽기 1 은 그린 것(2)보다 낡았다 — 가장 새 읽기가 실패한 뒤라도 그리지 않는다
    expect(log).toEqual(['ok:T2', 'fail:net']);
  });
});
