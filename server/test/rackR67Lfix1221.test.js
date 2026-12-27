// 랙 실장도 — 2026-12-21 67회차(66회차 수정분 반증) L 축 수정의 회귀.
//   R67L-1(L 재현 · 66회차가 만든 것 · 낮음): 66 판은 iDRAC 주소 키(온보딩 분석 색인 `idracKeyOf` · 랙 가림 재료 · 연결 시험의 새 값 키)와 저장값 쪽 비교
//          (`savedHostMoves` · `savedCarryKey`)가 판정까지 하는 `canonIdracHost`(URL 읽기 · 정규화 두 읽기)와 URL 읽기 서너 번을 등록부 **전 항목** 마다 돌렸다 —
//          URL 읽기는 긴 비 ASCII 이름에서 길이 제곱(IDNA 퓨니코드 — 2KB 한자 3.6ms)이라 그런 주소 5천 개가 있으면 분석 요청 하나가 이벤트 루프를 약 20초 막았고
//          (65 판 1~1.5초) 병합 가져오기는 함수만으로 88초였다.
//          고침: ① 키 · 재료는 판정 없는 꼴(`canonIdracForm` — host · nested 는 canonIdracHost 와 같다) ② 저장값 비교는 같은 글 · 같은 접속처 글(스킴 + 권한부)이면 URL 을
//          읽지 않는다(그 둘은 URL 도 같게 읽는다 — 제어 글자 · 빈 권한부는 지름길에서 뺀다) ③ ⑨ 이름 부분이 DNS 최대(253자)보다 길면 URL 을 읽기 전에 거절
//          ④ 스킴 낱말 판정은 숨은 글자를 뺀 앞부분이 264(근거를 전 글자로 다시 잰다)보다 길면 정규화하지 않는다.
//   R67L-2(L 재현) = R67S-1 과 같은 것(경로 꼴 옛 값의 과다 가림) — rackR67Sfix1221 ③ 이 덮는다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr67l-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live';

// 비용은 시간이 아니라 **호출 수** 로 잰다(결정적) — 모듈은 전역 URL · String.prototype.normalize 를 부를 때마다 찾는다
const RealURL = globalThis.URL;
let urlN = 0;
globalThis.URL = class extends RealURL { constructor(...a) { urlN += 1; super(...a); } };
const realNormalize = String.prototype.normalize;
let normN = 0;
// eslint-disable-next-line no-extend-native
String.prototype.normalize = function normalizeCounted(...a) { normN += 1; return realNormalize.apply(this, a); };
after(() => { globalThis.URL = RealURL; String.prototype.normalize = realNormalize; });   // eslint-disable-line no-extend-native
const counted = (f) => { urlN = 0; normN = 0; const v = f(); return { v, url: urlN, norm: normN }; };

const HF = await import(`${S}/idrac/hostForm.js`);
const registry = await import(`${S}/idrac/registry.js`);
const IA = await import(`${S}/bmusage/onboard/importAnalyze.js`);
const M = await import(`${S}/rack/material.js`);

const LONG = HF.NAME_LONG_REASON;
const originOf = (h) => { try { const u = new RealURL(h); return `${u.protocol}//${u.host}`; } catch { return null; } };
const cjk = (n, seed = 0) => Array.from({ length: n }, (_, k) => String.fromCodePoint(0x4E00 + ((k * 7 + seed) % 20000))).join('');

// 결정적 의사 난수 꼴 모음(조각을 1~7개 잇는다) — 스킴 · 흉내 · 빗금 · 포트 · userinfo · 질의 · 숨은 글자 · 전각 · 결합 문자 · 제어 글자 · IP 꼴
const PIECES = ['https://', 'HTTPS://', 'http://', 'ssh://', 'https:\\\\', 'https:/', 'https:///', 'Https:', '//', ':/', '\\', '/', ':', ':443', '@', 'root@', '?', '#', '.', '..',
  'idrac-1', 'idrac-1.example', 'IDRAC-2.Example', '10.0.0.5', '010.0.0.5', '0x0a.0.0.5', '[2001:db8::1]', 'ｈｔｔｐｓ', 'h\u200Bttps', '\u200B', '\u200C', '\u200D', '\u00AD', '\uFEFF',
  '\u0915\u094D', '\u064A', '서버', 'é', 'e\u0301', '\u0301', ' ', '\t', '\n', '\x01', '\x7f', 'redfish', 'v1', 'Ⅻ', 'ﬀ', '\uFF0E', '\u3002', '%2e', 'xn--', '-', '_', '\uFF1A', '\uFF0F'];
function corpus(n) {
  let x = 0x2545F491;
  const rnd = (k) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x % k; };
  const out = [];
  for (let i = 0; i < n; i++) { let s = ''; const k = 1 + rnd(7); for (let j = 0; j < k; j++) s += PIECES[rnd(PIECES.length)]; out.push(s); }
  return out;
}
const FIXED = ['https://idrac-1.example', 'https://idrac-1.example/', 'HTTPS://IDRAC-1.example:443/', 'https://a.example\x01/', 'https://a.example\x01', 'https:///a.example',
  'https://x.example?b@c.example/', 'ssh://010.0.0.5https:\\\\', 'ssh://a\\b/', 'https://u:p@idrac-3.example:8443//redfish', 'https://HTTPS://idrac-5.example//console', 'https://ssh://admin-6:/console', 'idrac-7.example',
  '10.0.0.5', 'https://[2001:db8::1]:443/', 'https://h\u200Bttps://idrac-8.example', 'https://ｈｔｔｐｓ://idrac-9.example', ' https://idrac-10.example ', 'https://idrac-11.example\\redfish',
  // 67회차 메인 변이 L3 · L10: 같은 글은 이름이 길어도 '그대로'(지름길이 못 타는 스킴 · 제어 글자) · 권한부는 '?' 에서 끊는다(그 뒤 긴 글은 이름 길이에 넣지 않는다)
  `ssh://h1.${cjk(2000)}`, `https://h1.${cjk(2000)}\x01`, `https:\\\\Idrac-q.example?${'x'.repeat(300)}`, `https:\\\\Idrac-q.example#${'x'.repeat(300)}`];

test('R67L-1 ① 꼴만(canonIdracForm) = 판정 함수의 꼴 — host · nested 가 늘 같다(키 · 재료가 판정 없이 같은 꼴을 쓴다) · 꼴 판정(issue)도 그대로', () => {
  const all = [...FIXED, ...corpus(6000)];
  for (const x of all) {
    const f = HF.canonIdracForm(x); const h = HF.canonIdracHost(x);
    assert.equal(f.host, h.host, JSON.stringify(x)); assert.equal(f.nested, h.nested, JSON.stringify(x));
    if (f.issue) assert.equal(h.issue, f.issue, JSON.stringify(x));
  }
  assert.equal(registry.canonIdracForm, HF.canonIdracForm, '등록부는 같은 함수를 다시 내보낸다(사본 없음)');
  assert.equal(registry.NAME_LONG_REASON, LONG);
});

test('R67L-1 ② 저장값 비교 지름길 — URL 로 접속처를 비교하던 판정과 늘 같다(같은 글 · 같은 접속처 글 · 제어 글자 · 빈 권한부 · 질의 뒤 \'@\')', () => {
  const all = [...FIXED, ...corpus(6000)];
  let fast = 0;
  for (const x of all) {
    const raw = String(x).trim().slice(0, 2048);
    const form = HF.canonIdracForm(raw).host;
    const ref = originOf(raw) !== originOf(form);
    const c = counted(() => HF.savedHostMoves(x));
    assert.equal(c.v, ref, `savedHostMoves ${JSON.stringify(x)} → ${JSON.stringify(form)}`);
    if (c.url === 0) fast += 1;
    assert.equal(HF.savedCarryKey(x), ref ? String(x) : form, `savedCarryKey ${JSON.stringify(x)}`);
  }
  assert.ok(fast > 100, `지름길 갈래도 대조된다(${fast}/${all.length} — 실제 저장값 꼴은 ⑤ 가 0회로 고정)`);
  // 지름길이 URL 과 달라지는 꼴(제어 글자가 권한부 끝에 — URL 은 입력 끝의 제어 글자를 떼고 읽는다)은 URL 로 판정한다
  assert.equal(HF.savedHostMoves('https://a.example\x01/'), true);
  assert.equal(counted(() => HF.savedHostMoves('https://a.example\x01/')).url, 2);
});

test('R67L-1 ③ ⑨ 이름 부분 253자 상한 — URL 을 읽기 전에 거절(등록 · 가져오기 · 수정 · 연결 시험) · 포트 · userinfo · 경로는 세지 않는다', async () => {
  const name253 = ['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(61)].join('.');
  assert.equal(name253.length, 253);
  const C = HF.canonIdracHost;
  for (const h of [`https://${name253}`, `https://root@${name253}:443/redfish/v1`, name253]) assert.notEqual(C(h).issue, LONG, h.slice(0, 30));
  // 이름만 센다 — 포트 칸이 엉망인 값 · IPv6 괄호는 '이름이 깁니다' 가 아니다(그 값은 형식 검사가 따로 거절 — 사유가 사실이게)
  for (const h of [`https://a:${'b'.repeat(300)}:443`, `https://u:${'p'.repeat(300)}@idrac-u.example`, 'https://[2001:db8::1]:443']) assert.notEqual(C(h).issue, LONG, h.slice(0, 30));
  assert.ok(registry.idracInputIssue({ id: 'z', name: 'n', host: `https://a:${'b'.repeat(300)}:443`, username: 'u', password: 'p' }).issue, '엉망인 포트는 거절(형식)');
  assert.equal(registry.idracInputIssue({ id: 'z', name: 'n', host: name253, username: 'u', password: 'p' }).issue, null);
  for (const h of [`https://${name253}e`, `${name253}e:443`, `https://u@${'서'.repeat(254)}/x`, `https://h1.${cjk(2000)}`]) {
    const c = counted(() => C(h));
    assert.equal(c.v.issue, LONG, h.slice(0, 30));
    assert.deepEqual([c.url, c.norm], [0, 0], `URL · 정규화 없이 거절 ${h.slice(0, 20)}`);
  }
  const body = (id, host) => ({ id, name: `n-${id}`, host, username: 'root', password: 'pw' });
  assert.equal(registry.addServer(body('L1', `https://h.${cjk(300)}`)).reason ?? registry.addServer(body('L1', `https://h.${cjk(300)}`)).error, LONG);
  const r = registry.importServers([body('L2', `https://h.${cjk(300)}`), body('L3', 'https://idrac-l3.example')]);
  assert.equal(r.added, 1, JSON.stringify(r));
  assert.equal((await registry.testServer({ host: `https://h.${cjk(300)}`, username: 'root', password: 'x' })).reason, LONG);
  assert.equal(registry.updateServer('L3', { host: `https://h.${cjk(300)}` }).reason, LONG);
  // ⑨ 전에 저장된 긴 이름(파일에 직접 — 역빗금 꼴은 URL 이 같은 이름으로 읽는다): 연결 시험은 '옛 판이 겹쳐 저장' 이 아니라 사실(⑨) · 무관한 갱신도 ⑨(65 ① 원칙)
  const file = path.join(tmp, 'idrac.json'); const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const oldLong = `https:\\\\h3.${cjk(300)}`;
  for (const e of j.servers) if (e.id === 'L3') e.host = oldLong;
  fs.writeFileSync(file, JSON.stringify(j)); const t = Date.now() / 1000 + 30; fs.utimesSync(file, t, t);
  assert.equal(registry.loadRegistry().find((e) => e.id === 'L3')?.host, oldLong);
  assert.equal(HF.savedHostMoves(oldLong), true, '긴 이름 저장값은 URL 없이 \'이동\'(비밀을 따라 보내지 않는 쪽)');
  assert.equal((await registry.testServer({ id: 'L3' })).reason, LONG);
  assert.equal(registry.updateServer('L3', { enabled: false }).reason, LONG);
});

test('R67L-1 ④ 스킴 낱말 판정 앞부분 상한(264)의 근거 — 전 글자로 다시 잰다 · 숨은 글자 많은 흉내는 예전처럼 떼고 결합 문자 긴 앞부분은 정규화하지 않는다', () => {
  const DI = /\p{Default_Ignorable_Code_Point}/u; const DIg = /\p{Default_Ignorable_Code_Point}/gu;
  let maxK = 0; let vanish = 0;
  for (let c = 0; c <= 0x10FFFF; c++) {
    if (c >= 0xD800 && c <= 0xDFFF) continue;
    const s = String.fromCodePoint(c);
    if (!DI.test(s) && realNormalize.call(s, 'NFKC').replace(DIg, '') === '') vanish += 1;
    if (realNormalize.call(s, 'NFC') === s) { const d = [...realNormalize.call(s, 'NFD')].length; if (d > maxK) maxK = d; }
  }
  assert.equal(vanish, 0, 'NFKC 가 숨은 글자 아닌 글자를 없애지 않는다');
  const src = stripComments(fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8'));
  assert.match(src, /const SCHEME_WORD = \/\^\(\?:\\p\{L\}\[\\p\{L\}\\p\{M\}\+\]\{0,31\}\)\?:\?\$\/u;/, '스킴 낱말은 최대 1 + 31 + 1 = 33 코드 포인트');
  const vis = Number(/const WORD_VIS_MAX = (\d+);/.exec(src)?.[1]);
  assert.ok(vis >= 33 * maxK * 2, `상한 ${vis} ≥ 33 × 합성 최대 ${maxK} × 서로게이트 2`);
  // 숨은 글자는 세지 않는다 — 300개 섞은 흉내도 예전처럼 뗀다(가림 재료에 안쪽 이름)
  const z = HF.canonIdracForm(`https://h${'\u200B'.repeat(300)}ttps://idrac-w.example`);
  assert.deepEqual([z.host, z.nested, z.issue], ['https://idrac-w.example', 2, HF.SCHEME_LIKE_REASON]);
  // 결합 문자가 긴 앞부분은 정규화 없이 '빈 마디' 로
  const m = counted(() => HF.canonIdracForm(`https://a${'\u0301\u0316'.repeat(200)}//idrac.example`));
  assert.deepEqual([m.v.issue, m.norm], [HF.EMPTY_PART_REASON, 0]);
});

test('R67L-1 ⑤ 비용 — 저장값 비교 · 키 · 재료는 URL 을 등록부 크기만큼 읽지 않는다(호출 수)', () => {
  const heavy = `https://h1.${cjk(2000)}`;
  for (const h of [heavy, `${heavy}/`, `HTTPS://h1.${cjk(2000)}`, `https://HTTPS://h1.${cjk(2000)}`, 'https://idrac-1.example', 'https://idrac-1.example/']) {
    const a = counted(() => HF.savedCarryKey(h)); const b = counted(() => HF.savedHostMoves(h));
    assert.deepEqual([a.url, a.norm, b.url, b.norm], [0, 0, 0, 0], h.slice(0, 24));
  }
  // 온보딩 분석 — 등록부 40 개와 400 개(253자 안의 한자 이름 — 판정 함수면 항목마다 URL · 정규화)에서 URL · 정규화 호출 수가 같다
  const rows = [{ line: 2, cells: { name: 'new-1', corp: 'KRA', idrac_host: '10.77.1.5', service_tag: 'NEWTAG1', collect_via: 'central' }, flags: {} }];
  const run = (n) => counted(() => IA.analyzeOnboardRows(rows, { corps: [{ id: 'vc-a', name: 'KRA' }], fullScope: true, osRegistry: [],
    idracRegistry: Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `srv-${i}`, host: `https://h${i}.${cjk(200, i)}`, username: 'root', serviceTag: `TG${i}`, vcenterId: 'vc-a' })) }));
  run(1);   // 행이 적은 접속처 하나는 처음 볼 때 URL 로 읽어 기억한다(77회차 spotOf) — 등록부 것은 그 주소를 볼 때만
  const s40 = run(40); const s400 = run(400);
  assert.equal(s40.v.rows.length, 1);
  assert.deepEqual([s400.url, s400.norm], [s40.url, s40.norm], `등록부 크기와 무관(40: ${s40.url}/${s40.norm} · 400: ${s400.url}/${s400.norm})`);
  // 랙 재료 — 겹치지 않은 주소는 꼴만(판정의 URL · 정규화 없이) — 재료 자체의 이름 읽기 한 번
  const mat = counted(() => M._hostsOfServerForTest({ id: 'mx', name: 'n', host: `https://h.${cjk(200)}` }));
  assert.ok(mat.url <= 1, `재료 URL ${mat.url}`);
  // 겹친 옛 값(이름이 DNS 최대보다 긴) — 단계 이름 비교는 URL 을 읽지 않는다(남는 4회는 원문 · 단계 꼴의 재료 이름 읽기 — 호스트별 메모 · 16대마다 양보)
  const nest = counted(() => M._hostsOfServerForTest({ id: 'my', name: 'n', host: `https://HTTPS://h1.${cjk(2000)}` }));
  assert.ok(nest.url <= 4, `겹친 무거운 값 재료 URL ${nest.url}`);
});

test('R67L-1 ⑥ 배선 — 지름길은 저장값 비교 둘이 같이 쓴다 · ⑨ 는 URL 읽기 전 · 키 · 재료 · 연결 시험 새 값 키는 꼴만', () => {
  const hf = stripComments(fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8'));
  assert.match(hf, /export function savedHostMoves\(saved\) \{\s*const raw = String\(saved \?\? ''\)\.trim\(\)\.slice\(0, 2048\);\s*return hostMovesOf\(raw, canonIdracCore\(raw\)\.host\);\s*\}/);
  assert.match(hf, /export function savedCarryKey\(saved\) \{\s*const raw = String\(saved \?\? ''\)\.trim\(\)\.slice\(0, 2048\);\s*const form = canonIdracCore\(raw\)\.host;\s*return hostMovesOf\(raw, form\) \? String\(saved \?\? ''\) : form;\s*\}/);
  // 68회차 R68L-1: ⑨ 뒤에 판정 글 길이(⑩) — 그다음 URL 읽기(권한부까지만)
  assert.match(hf, /if \(c\.issue\) return c;\s*if \(nameTooLong\(c\.host\)\) return \{ \.\.\.c, issue: NAME_LONG_REASON \};\s*const plain = [^\n]*\n\s*if \(plain\.length > HOST_JUDGE_MAX \|\| c\.host\.length > HOST_JUDGE_MAX\) return \{ \.\.\.c, issue: HOST_LONG_REASON \};\s*const name = urlNameHead\(c\.host\);/);
  assert.match(hf, /export function canonIdracForm\(raw\) \{ return canonIdracCore\(raw\); \}/);
  const reg = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.match(reg, /const testHostKey = \(h\) => canonIdracForm\(String\(h \?\? ''\)\.trim\(\)\.slice\(0, 2048\)\)\.host;/);
  const an = stripComments(fs.readFileSync(new URL('../src/bmusage/onboard/importAnalyze.js', import.meta.url), 'utf8'));
  assert.equal((an.match(/canonIdracHost/g) || []).length, 0, '분석은 판정 함수를 부르지 않는다(입력 판정은 idracIssue)');
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.equal((mat.match(/canonIdracHost/g) || []).length, 0, '재료는 판정 함수를 부르지 않는다');
});
