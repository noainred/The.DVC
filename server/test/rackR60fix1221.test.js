// 랙 실장도 — 2026-12-21 60회차(59회차 수정분 반증) 수정의 서버 몫.
//   R60L-1(L 재현 · 59회차 고침 ④가 드러냄 — 57회차부터): 기억 무게가 글자 수라 ① 값 문자열이 다듬기 조각으로 눈 꼴 원문(두 바이트 · 256자)을 붙잡고(칸 570B 를 50 으로 셈)
//     ② 두 바이트 글자 · 칸 머리를 세지 않아 상한 2^27 '글자' 가 실제로 약 2.7배 바이트였다(돌림 홍수 상주 916MB · 58회차 187 · 57회차 184 — L 실측)
//     → 값은 열쇠 · 조각(랙 판 변형 — 열쇠나 앞 값의 부분 문자열) · 평탄한 새 문자열 · 무게는 힙 바이트 · 상한은 기억마다 바이트.
//   R60L-2(L 재현): 59회차 '한 세대가 기록 한 바퀴(25만 값)를 담는다' 는 칸 수만 본 거짓이었다(무거운 기록 값 16만 9천 칸에서 멈춤) — 산수를 바이트로 다시 세우고
//     담지 않는 것(무거운 IDN 25만 값 · 대문자 · 사용자 · 포트가 한꺼번에 붙은 255자 IDN)을 시험이 밝힌다(rack.md §60 타협).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr60fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db');
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
after(() => R._closeForTest());

const TH = '\u0e44\u0e17\u0e22';   // 태국 문자(허용 목록 밖 — 눈이 공백으로)
const KO = '\uad00\ub9ac';         // 한글(허용 목록 안 — 눈이 그대로 둔다)
const EDGE_HOST_MAX = 256;         // 엣지 정제 host 상한(`collector/remoteInventory.js STR_MAX`)
// 꼴 도우미 — 자식 프로세스(힙 측정)에도 같은 글로 넣는다(함수 글 그대로)
function puny(human) { return new URL(`https://${human}`).hostname; }
function fill(mk) { let best = null; for (let n = 1; n < 300; n += 1) { const s = mk(n); if (s.length <= EDGE_HOST_MAX) best = s; else break; } return best; }
function rnd(i, j) { let x = (i * 2654435761 + j * 40503 + 12345) >>> 0; x ^= x >>> 15; x = Math.imul(x, 2246822519) >>> 0; x ^= x >>> 13; return (x >>> 0) / 4294967296; }   // 정해진 의사 난수(시드 = host 번호 · 글자 자리)
function koR(i, n) { let s = ''; for (let j = 0; j < n; j += 1) s += String.fromCharCode(0xac00 + Math.floor(rnd(i, j) * 11172)); return s; }   // 무작위 한글 음절
function thR(i, n) { let s = ''; for (let j = 0; j < n; j += 1) s += String.fromCharCode(0x0e01 + Math.floor(rnd(i, j + 999) * 46)); return s; }   // 무작위 태국 글자
function lbl(gen, i, n) { const parts = []; for (let left = n, k = 0; left > 0; left -= 20, k += 1) parts.push(gen(i * 31 + k, Math.min(left, 20))); return parts.join('.'); }   // 20자 마디로
const HELPERS = [puny, fill, rnd, koR, thR, lbl].map((f) => f.toString()).join('\n');
// 기준 꼴 — 엣지 상한 안 소문자 등록 IDN(같은 글자를 이어 붙인 이름): 59회차 L 측정 꼴 넷 · 돌림 홍수 꼴 · 255자 태국/한글 이름 · 사용자 · 포트.
//   한 세대가 이 꼴 6만 대를 다 담는다(material.js MEMO_GEN_DEFAULT).
const YARD = {
  th0: (i) => `https://idrac-${i}-${TH.repeat(70)}.example`,
  th1: (i) => `https://${TH.repeat(20)}-${i}.${TH.repeat(21)}.${TH.repeat(21)}.${TH.repeat(10)}.example`,
  th2: (i) => `https://root@idrac-${i}.${TH.repeat(60)}.example:443/`,
  th3: (i) => `https://idrac-${i}.${puny(TH.repeat(55))}.example`,
  flood: (i) => `https://r0e0i${i}-${TH.repeat(85)}`.slice(0, EDGE_HOST_MAX),
  thFull: (i) => fill((n) => `https://idrac-${i}-${TH.repeat(n)}.example`),
  koFull: (i) => fill((n) => `https://idrac-${i}.${KO.repeat(n)}.example`),
  koUserPort: (i) => fill((n) => `https://root@idrac-${i}.${KO.repeat(n)}.example:443/`),
};
// 기준 밖(앞쪽 상한만큼만 담는다 — 60회차 타협): 무작위 글자 · 섞인 문자 체계(퓨니코드가 길어진다) · 대문자 · 사용자 · 포트 · 끝 점이 한꺼번에(소문자 꼴이 한 벌 더)
const HEAVIER = {
  koThRand: (i) => fill((n) => `https://idrac-${i}.${lbl(koR, i, Math.ceil(n / 2))}.${lbl(thR, i, Math.max(1, Math.floor(n / 2)))}.example`),
  koRandUserPort: (i) => fill((n) => `https://root@idrac-${i}.${lbl(koR, i, n)}.example:443/`),
  koThUpperAll: (i) => fill((n) => `HTTPS://ROOT@IDRAC-${i}.${lbl(koR, i, n)}.${puny(thR(i, 12)).toUpperCase()}.EXAMPLE.:443/X`),
};
/** 꼴 하나의 가장 무거운 칸(host 갈래 · 랙 판 변형 — 실제 함수가 기억에 넣은 바이트). 랙 판 변형의 열쇠는 host 갈래 값이다(기록 · 시리얼 칸 검사가 그 값을 쓴다). */
function heaviest(mk) {
  let forms = 0; let rack = 0;
  for (let i = 0; i < 6; i += 1) {
    const host = mk(900_000 + i * 7);
    assert.ok(host.length <= EDGE_HOST_MAX, host.length);
    const a = M._formsMemoForTest().forms.bytes;
    const f = M._hostsOfServerForTest({ id: `w${i}`, host });
    forms = Math.max(forms, M._formsMemoForTest().forms.bytes - a);
    for (const h of f) { const b = M._formsMemoForTest().rack.bytes; M.rackVariants(h); rack = Math.max(rack, M._formsMemoForTest().rack.bytes - b); }
  }
  return { forms, rack };
}
const FLEET = 60_000;

test('R60L-1: 무게는 힙 바이트 — 두 바이트 글자는 두 배 · 칸 머리 · 값 칸을 센다 · 열쇠와 같은 값 · 조각은 머리만', () => {
  assert.ok(M.strBytes(TH.repeat(40)) > M.strBytes('a'.repeat(120)) * 0.9);   // 120자 두 바이트 ≈ 240B
  assert.equal(M.strBytes('a'.repeat(100)), 24 + 104);
  assert.equal(M.strBytes(TH.repeat(33) + 'a'), 24 + 200);
  assert.equal(M.strBytes('abc'), 24 + 8);   // 13자 미만은 두 바이트로 센다(평탄화하지 않는다)
  const k = 'https://idrac-1.mgmt.example';
  const w1 = M._memoWeighForTest(k, [k]);
  const w2 = M._memoWeighForTest(k, [k, 'idrac-1.mgmt.example']);
  assert.ok(w1 >= M.strBytes(k) + 200, w1);              // 칸 머리(Map 칸 · 값 객체 · 배열)
  assert.equal(w2 - w1, 8 + M.strBytes('idrac-1.mgmt.example'));
  // 랙 판 변형 — 열쇠의 몸('https://' 를 뗀 꼴)은 열쇠를 가리키는 조각이라 머리만 센다(전부 평탄화하면 몸을 한 벌 더 복사한다)
  M._setFormsMemoMaxForTest();
  const h = `https://idrac-77.${KO.repeat(110)}.example`;
  const before = M._formsMemoForTest().rack.bytes;
  const out = M.rackVariants(h);
  const w = M._formsMemoForTest().rack.bytes - before;
  const body = h.slice('https://'.length);
  assert.ok(out.includes(body), JSON.stringify(out));
  const flatAll = out.reduce((a, x) => a + (x === h ? 0 : M.strBytes(x)), M.strBytes(h));
  assert.ok(w < flatAll, JSON.stringify({ w, flatAll }));   // 몸(237자 · 두 바이트)을 복사했다면 칸 머리만큼 flatAll 보다 무겁다
});

test('R60L-1: 기억이 실제로 쥔 힙 ≤ 무게(자식 프로세스 · gc) — 다듬기 조각이 눈 꼴 원문을 붙잡지 않는다', () => {
  const src = new URL('../src/rack/material.js', import.meta.url).href;
  const shapes = { ...YARD, ...HEAVIER };
  const code = `
    const M = await import(${JSON.stringify(src)});
    const TH = ${JSON.stringify(TH)}; const KO = ${JSON.stringify(KO)}; const EDGE_HOST_MAX = ${EDGE_HOST_MAX};
    ${HELPERS}
    const shapes = { ${Object.entries(shapes).map(([k, f]) => `${k}: ${f.toString()}`).join(',\n')} };
    const g = () => { globalThis.gc(); globalThis.gc(); return process.memoryUsage().heapUsed; };
    const N = 12000; const out = {};
    for (const [name, mk] of Object.entries(shapes)) {
      M._setFormsMemoMaxForTest();
      let hosts = JSON.parse(JSON.stringify(Array.from({ length: N }, (_, i) => mk(i))));
      for (const h of hosts) for (const x of M._hostsOfServerForTest({ id: 'w', host: h })) M.rackVariants(x);
      hosts = null;
      const st = M._formsMemoForTest();
      const h1 = g(); M._setFormsMemoMaxForTest(); const h2 = g();
      out[name] = { freed: h1 - h2, weight: st.forms.bytes + st.rack.bytes, n: [st.forms.cur, st.rack.cur] };
    }
    console.log(JSON.stringify(out));`;
  const dir = fs.mkdtempSync(path.join(tmp, 'heap-'));
  const r = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', code], { cwd: path.dirname(fileURLToPath(import.meta.url)), env: { ...process.env, CONFIG_DIR: dir, RACK_DB: path.join(dir, 'rack.db') }, encoding: 'utf8', timeout: 240_000 });
  assert.equal(r.status, 0, r.stderr);
  const res = JSON.parse(r.stdout.trim().split('\n').pop());
  for (const [name, x] of Object.entries(res)) {
    assert.ok(x.n[0] === 12000, `${name} ${JSON.stringify(x)}`);
    assert.ok(x.freed <= x.weight, `${name}: 기억이 무게보다 많은 힙을 쥔다 ${JSON.stringify(x)}`);
    // 61회차(W 관찰): 아래 끝은 거짓 상한을 잡는 거친 그물 — 돌림 홍수 꼴이 0.21 이라 0.2 는 여유가 5% 뿐이었다(Node 판 · gc 시점에 흔들린다) → 0.15
    assert.ok(x.freed >= x.weight * 0.15, `${name}: 무게가 실제보다 지나치게 크다(상한이 거짓으로 넓다) ${JSON.stringify(x)}`);
  }
});

test('R60L-1: 값만 — 열쇠를 밖에서 붙잡고 한 기억만 비울 때 돌아오는 힙 ≤ (무게 − 열쇠) — 눈 꼴 원문을 붙잡는 다듬기 조각을 잡는다(자식 프로세스)', () => {
  // 기억 전체 무게는 열쇠(공용 URL 이름 기억도 쥔다)까지 넉넉히 세어 조각 하나쯤은 가려진다 — 값만 따로 잰다(59회차 판 · 평탄화를 뺀 변이는 1.2~1.3배)
  const src = new URL('../src/rack/material.js', import.meta.url).href;
  const code = (which) => `
    const M = await import(${JSON.stringify(src)});
    const TH = ${JSON.stringify(TH)};
    const g = () => { for (let i = 0; i < 4; i += 1) globalThis.gc(); return process.memoryUsage().heapUsed; };
    const p5 = (i) => String(i).padStart(5, '0');
    const shapes = {
      tail: (i) => 'https://idrac-' + p5(i) + '-' + TH.repeat(78),   // 눈 꼴 끝이 공백 — host 갈래 값이 다듬기 조각
      lead: (i) => 'https://' + new URL('https://' + TH.repeat(70) + 'idrac-' + p5(i) + '.' + TH + '.example').hostname,   // 사람 꼴 앞이 태국 글자 — 랙 눈 꼴이 다듬기 조각
    };
    const N = 8000; const out = {};
    for (const [name, mk] of Object.entries(shapes)) {
      const hosts = JSON.parse(JSON.stringify(Array.from({ length: N }, (_, i) => mk(i))));
      const keys = ${JSON.stringify(which)} === 'rack' ? JSON.parse(JSON.stringify(hosts.flatMap((h) => M._hostsOfServerForTest({ id: 'w', host: h })))) : hosts;
      M._setFormsMemoMaxForTest();
      const h0 = g();
      let kb = 0;
      for (const k of keys) {
        const m = M._formsMemoForTest()[${JSON.stringify(which)}].cur;
        if (${JSON.stringify(which)} === 'forms') M._hostsOfServerForTest({ id: 'w', host: k }); else M.rackVariants(k);
        if (M._formsMemoForTest()[${JSON.stringify(which)}].cur > m) kb += M.strBytes(k);
      }
      const st = M._formsMemoForTest()[${JSON.stringify(which)}];
      const h1 = g(); M._setFormsMemoMaxForTest(); const h2 = g();
      out[name] = { cur: st.cur, valW: st.bytes - kb, freed: h1 - h2 };
      void hosts; void keys; void h0;
    }
    console.log(JSON.stringify(out));`;
  for (const which of ['forms', 'rack']) {
    const dir = fs.mkdtempSync(path.join(tmp, `val-${which}-`));
    const r = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', code(which)], { cwd: path.dirname(fileURLToPath(import.meta.url)), env: { ...process.env, CONFIG_DIR: dir, RACK_DB: path.join(dir, 'rack.db') }, encoding: 'utf8', timeout: 240_000 });
    assert.equal(r.status, 0, r.stderr);
    const res = JSON.parse(r.stdout.trim().split('\n').pop());
    for (const [name, x] of Object.entries(res)) {
      if (which === 'forms' || name === 'lead') assert.equal(x.cur, 8000, `${which} ${name} ${JSON.stringify(x)}`);
      if (!x.cur) continue;
      assert.ok(x.freed <= x.valW, `${which} ${name}: 값이 무게보다 많은 힙을 쥔다(조각이 원문을 붙잡는다?) ${JSON.stringify(x)}`);
      assert.ok(x.freed >= x.valW * 0.2, `${which} ${name}: 재는 값이 지나치게 작다(측정이 아무것도 놓지 않았다?) ${JSON.stringify(x)}`);
    }
  }
});

test('R60L-2: 상한 산수(바이트) — 한 세대가 6만 대 × 기준 꼴의 가장 무거운 칸을 담고 · 상한은 그 1.25배 이하 · 담지 않는 것을 밝힌다', () => {
  M._setFormsMemoMaxForTest();
  const { max, defaults } = M._formsMemoForTest();
  assert.deepEqual(max, defaults);
  let wForms = 0; let wRack = 0;
  for (const mk of Object.values(YARD)) { const w = heaviest(mk); wForms = Math.max(wForms, w.forms); wRack = Math.max(wRack, w.rack); }
  assert.ok(wForms > 1000 && wRack > 1000, JSON.stringify({ wForms, wRack }));   // 기준 꼴이 실제로 무겁다
  assert.ok(wForms < 1.5 * 1024 && wRack < 1.3 * 1024, JSON.stringify({ wForms, wRack }));   // material.js 주석의 '약 1.4KB · 1.2KB'
  const need = { forms: FLEET * wForms, rack: FLEET * wRack };
  for (const m of ['forms', 'rack']) {
    assert.ok(max[m].bytes >= need[m], `${m}: ${JSON.stringify({ max: max[m], need: need[m] })}`);
    assert.ok(max[m].bytes <= need[m] * 1.25, `${m}: 상한이 필요보다 지나치게 크다(상주 상한이 그만큼 커진다) ${JSON.stringify({ max: max[m], need: need[m] })}`);
    assert.ok(max[m].n >= 2 * FLEET, JSON.stringify(max[m]));   // 함대 + 등록부 이름
  }
  // 상주 상한 = 두 세대 × 두 기억(rack.md §60 · material.js 주석과 같은 수)
  const resident = 2 * (max.forms.bytes + max.rack.bytes);
  assert.equal(resident, 336 * 1024 * 1024);   // material.js 주석 · rack.md §60 의 상주 상한
  // 담지 않는 것(60회차 타협 — 앞쪽 상한만큼만 담고 나머지는 매번 계산 · 바이트는 상한 안): ① 기준 밖 꼴 6만 대(두 기억 모두) ② 무거운 IDN 기록 한 바퀴 25만 값
  const hv = { forms: 0, rack: 0 };
  for (const mk of Object.values(HEAVIER)) { const w = heaviest(mk); hv.forms = Math.max(hv.forms, w.forms); hv.rack = Math.max(hv.rack, w.rack); }
  assert.ok(FLEET * hv.forms > max.forms.bytes && FLEET * hv.rack > max.rack.bytes, JSON.stringify({ hv, max }));
  assert.ok(hv.forms < 2.5 * 1024 && hv.rack < 3.5 * 1024, JSON.stringify(hv));   // rack.md §60 · material.js 주석의 '최대 약 1.9KB · 2.7KB'
  const dbSrc = fs.readFileSync(new URL('../src/rack/db.js', import.meta.url), 'utf8');
  const num = (name) => Number(dbSrc.match(new RegExp(`const ${name} = ([\\d_]+);`))[1].replaceAll('_', ''));
  const recPass = num('MASK_SEEN_MAX') + num('MASK_OVER_MAX');
  const recHeavy = heaviest((i) => `idrac-${i}.${puny(TH.repeat(55))}.example`).rack;   // 기록 값 꼴(스킴 없는 퓨니코드 — L 측정 꼴)
  assert.ok(recPass * recHeavy > max.rack.bytes, JSON.stringify({ recPass, recHeavy, max: max.rack }));
  assert.ok(max.rack.n >= recPass, JSON.stringify(max.rack));   // 칸 수는 한 바퀴를 막지 않는다(바이트가 먼저 막는다)
  M._setFormsMemoMaxForTest();
});

test('R60L-2: 바이트 상한까지 담고 넘친 나머지는 담지 않는다 — 다음 바퀴는 담은 앞쪽을 맞히고 나머지만 다시 계산', () => {
  const host = (i) => `https://idrac-${String(i).padStart(5, '0')}.${TH.repeat(30)}.example`;   // 칸 무게가 모두 같은 꼴
  M._setFormsMemoMaxForTest();
  const one = heaviest((i) => host(i % 100_000));
  const K = 40;
  try {
    M._setFormsMemoMaxForTest(1 << 18, K * Math.max(one.forms, one.rack));
    // host 갈래
    const list = Array.from({ length: 100 }, (_, i) => ({ id: `b${i}`, host: host(i) }));
    const miss = () => { const n0 = M._typedBodyCallsForTest(); for (const s of list) M._hostsOfServerForTest(s); return M._typedBodyCallsForTest() - n0; };
    const m0 = miss();
    assert.ok(m0 >= 100, m0);
    const f = M._formsMemoForTest().forms;
    assert.equal(f.cur, Math.floor(K * Math.max(one.forms, one.rack) / one.forms), JSON.stringify({ f, one }));
    assert.equal(f.bytes, f.cur * one.forms);
    M._memoTurnForTest();
    const m1 = miss();
    assert.ok(m1 > 0 && m1 < m0, JSON.stringify({ m0, m1 }));   // 앞쪽은 맞힌다(넘칠 때 그 자리에서 돌리지 않는다 — 58회차)
    const f1 = M._formsMemoForTest().forms;   // 앞 세대에서 옮겨 온 칸도 제 무게를 센다 — 0 으로 옮기면 뒤쪽이 그만큼 더 들어와 상한을 넘는다(60회차 변이가 찾음)
    assert.equal(f1.cur, f.cur, JSON.stringify({ f, f1 }));
    assert.equal(f1.bytes, f.bytes, JSON.stringify({ f, f1 }));
    // 랙 판 변형
    const forms = list.map((s) => M._hostsOfServerForTest(s)[1] || M._hostsOfServerForTest(s)[0]);
    M._setFormsMemoMaxForTest(1 << 18, K * one.rack);
    for (const h of forms) M.rackVariants(h);
    const r = M._formsMemoForTest().rack;
    assert.equal(r.cur, K, JSON.stringify({ r, one }));
    assert.ok(r.bytes <= K * one.rack, JSON.stringify(r));
  } finally { M._setFormsMemoMaxForTest(); }
});

test('R60L-1: 지금 눈 꼴(currentEyeHost)은 평탄한 새 글 — 랙 판 변형 기억의 열쇠가 되므로 눈이 만든 원문(다듬기 전 글)을 붙잡지 않는다(자식 프로세스 · 60회차 변이가 찾음)', () => {
  const src = new URL('../src/rack/material.js', import.meta.url).href;
  const code = `
    const M = await import(${JSON.stringify(src)});
    const TH = ${JSON.stringify(TH)};
    const g = () => { for (let i = 0; i < 4; i += 1) globalThis.gc(); return process.memoryUsage().heapUsed; };
    const N = 8000;
    // 옛 눈 기록 꼴 — 지금 눈은 태국 글자를 공백으로 바꾸고 다듬는다(눈 꼴은 앞쪽 27자 · 눈이 만든 글은 260자)
    const vs = JSON.parse(JSON.stringify(Array.from({ length: N }, (_, i) => 'https://idrac-' + String(i).padStart(5, '0') + '.example' + TH.repeat(78))));
    // 맨 위 코드가 배열을 직접 만지면 그 틀의 임시 칸(반복자 · 호출 대상)이 끝까지 붙잡아 아무것도 돌아오지 않는다(60회차 실측 — 재는 값이 0 이 되어 단언이 늘 참) — 함수 안에서만
    const box = {};
    const prep = () => { const es = vs.map((v) => M.currentEyeHost(v)); box.es = es; return { bad: es.filter((e, i) => typeof e !== 'string' || e === vs[i]).length, own: es.reduce((a, e) => a + M.strBytes(e), 0) }; };
    const { bad, own } = prep();
    const h1 = g(); box.es = null; const h2 = g();
    console.log(JSON.stringify({ bad, own, freed: h1 - h2, n: vs.length }));`;
  const dir = fs.mkdtempSync(path.join(tmp, 'eye-'));
  const r = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', code], { cwd: path.dirname(fileURLToPath(import.meta.url)), env: { ...process.env, CONFIG_DIR: dir, RACK_DB: path.join(dir, 'rack.db') }, encoding: 'utf8', timeout: 120_000 });
  assert.equal(r.status, 0, r.stderr);
  const x = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.equal(x.bad, 0, JSON.stringify(x));
  // 61회차(W 관찰): '제 글 이상' 은 여유가 0.15% 뿐이었다(448,680 대 448,000) — 이 아래 끝은 '측정이 아무것도 놓지 않음'(맨 위 틀이 붙잡으면 약 40B)만 잡으면 된다 → 절반
  assert.ok(x.freed >= x.own * 0.5, `재는 값이 제 글보다 지나치게 작다(측정이 아무것도 놓지 않았다?) ${JSON.stringify(x)}`);
  // 배열 칸(8B) 몫까지 — 다듬기 조각이면 눈이 만든 글(약 300B)을 함께 놓아 그 몇 배가 돌아온다
  assert.ok(x.freed <= x.own + 8 * 8000 + 64 * 1024, `눈 꼴이 제 글보다 많은 힙을 쥔다(조각이 원문을 붙잡는다?) ${JSON.stringify(x)}`);
});
