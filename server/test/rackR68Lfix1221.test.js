// 랙 실장도 — 2026-12-21 68회차(67회차 수정분 반증) L 축 수정의 회귀.
//   R68L-1(L 재현 · 낮음 · 66회차 ⑤ 가 만든 것 — 67회차 R67L-1 은 이름(⑨)만 막았다): iDRAC 주소 판정 ⑤ 가 입력 **전체**(등록부 상한 2,048자)를 NFKC 로 정규화하고
//          URL 로 다시 읽어, 경로 · userinfo 에 결합 등급이 섞인 결합 문자 연속(NFC 정렬은 연속 길이의 제곱) · 전각 확장 글자(U+FDFA — NFKC 로 18배)가 든 값 하나에
//          1~2ms · xlsx 5천 행 온보딩 적용이 이벤트 루프를 5~7초 막았다(65 판 1초 안). 받아 저장되는 값이라 엑셀 한 장으로 되풀이된다.
//          고침: ⑩ 판정하는 글의 길이 상한(`HOST_JUDGE_MAX` 300 — 'https://' + 이름 253 + 포트) — 넘으면 비싼 판정 전에 거절 · 결합 문자 `MARK_RUN_MAX`(30) 자 넘는 연속은
//          NFKC 앞에서 거절 · URL 이름은 권한부 끝 글자까지만 잘라 읽는다(`urlNameHead` — 이름은 같다).
//   68회차 메인 정정(넓은 관련 시험 full155 F2 · full160 R2 가 찾음): ⑩ 첫 판은 넣은 글만 재서 스킴 없는 293~300자를 받고 'https://' 를 붙인 301~308자로 저장한 뒤
//          그 저장값의 갱신(이름 · 사용 여부 · 병합)을 모두 거절했다 — 이제 저장하는 꼴도 잰다(⑤ 받은 값 재판정 성질 · 등록 → 갱신 왕복).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr68l-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp;
const registry = await import(`${S}/idrac/registry.js`);
const HF = await import(`${S}/idrac/hostForm.js`);
const { MARK_RUN_MAX: RACK_MARK_RUN_MAX } = await import(`${S}/rack/layout.js`);

const HOST_LONG = HF.HOST_LONG_REASON;
const MARK_RUN = HF.MARK_RUN_REASON;
const MIX = '\u0301\u0316\u031B';   // 결합 등급 230 · 220 · 216 — NFC 가 정렬한다
const name253 = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`;

test('R68L-1 ① 사유 표 — 판정 글 300자 · 결합 문자 30자 연속이 경계 · 정당한 최장 꼴(이름 253 + 포트)은 받는다', () => {
  assert.equal(HF.HOST_JUDGE_MAX, 300);
  assert.equal(HF.MARK_RUN_MAX, RACK_MARK_RUN_MAX, '랙 문구 정리와 같은 상한');
  assert.equal(name253.length, 253);
  const longest = `https://${name253}:65535`;
  assert.equal(longest.length, 267);
  assert.deepEqual(HF.canonIdracHost(longest), { host: longest, issue: null, nested: 1 });
  // 300자 경계(꼴은 그대로 — 거절만)
  const at = (n) => `https://idrac-01.example/${'p'.repeat(n - 25)}`;
  assert.equal(at(300).length, 300);
  assert.equal(HF.canonIdracHost(at(300)).issue, null);
  assert.equal(HF.canonIdracHost(at(301)).issue, HOST_LONG);
  assert.equal(HF.canonIdracHost(at(301)).host, HF.canonIdracForm(at(301)).host, '꼴은 판정과 무관');
  // 스킴 없이 적은 값은 저장하는 꼴('https://' 가 붙는다)로도 잰다 — 68회차 메인 정정: 첫 판은 넣은 글만 재서 스킴 없는 293~300자를 받고
  //   301~308자로 저장한 뒤 그 저장값의 모든 갱신(이름 · 사용 여부)을 같은 사유로 거절했다(160회차 R2 와 같은 갈래 — 이 줄이 그 결함을 '받는다' 로 굳혔었다)
  const bare = (n) => `idrac-01.example/${'p'.repeat(n - 17)}`;
  assert.equal(bare(292).length, 292);
  assert.equal(HF.canonIdracHost(bare(292)).host.length, 300);
  assert.equal(HF.canonIdracHost(bare(292)).issue, null);
  assert.equal(HF.canonIdracHost(bare(293)).issue, HOST_LONG, '저장 꼴 301자');
  assert.equal(HF.canonIdracHost(bare(300)).issue, HOST_LONG, '저장 꼴 308자');
  // 저장 꼴이 짧아도 넣은 글이 300자를 넘으면 거절(판정 비용은 넣은 글에 비례 — 끝 빗금은 꼴에서 지워진다)
  assert.equal(HF.canonIdracHost(`https://10.0.0.5${'/'.repeat(285)}`).host, 'https://10.0.0.5');
  assert.equal(HF.canonIdracHost(`https://10.0.0.5${'/'.repeat(285)}`).issue, HOST_LONG);
  assert.equal(HF.canonIdracHost(`https://10.0.0.5${'/'.repeat(284)}`).issue, null);
  // 앞뒤 공백 · 탭 · 줄바꿈은 세지 않는다(URL 이 지운다)
  assert.equal(HF.canonIdracHost(`  ${at(300)}\t\n `).issue, null);
  // 이름이 너무 길면 ⑨ 가 먼저(더 구체적인 사유)
  assert.equal(HF.canonIdracHost(`https://${'a'.repeat(400)}`).issue, HF.NAME_LONG_REASON);
  // 결합 문자 연속 30 은 받고 31 은 거절 — 경로 · userinfo · 이름 어디서나
  for (const [k, f] of [['경로', (n) => `https://idrac-01.example/e${'\u0301'.repeat(n)}`], ['userinfo', (n) => `https://e${'\u0301'.repeat(n)}@idrac-01.example`],
    ['섞인 등급', (n) => `https://idrac-01.example/a${MIX.repeat(11).slice(0, n)}`]]) {
    assert.notEqual(HF.canonIdracHost(f(30)).issue, MARK_RUN, `${k} 30`);
    assert.equal(HF.canonIdracHost(f(31)).issue, MARK_RUN, `${k} 31`);
  }
  // 짧은 연속이 되풀이되는 것은 받는다(연속마다 30 이하)
  assert.equal(HF.canonIdracHost(`https://idrac-01.example/${`e${'\u0301'.repeat(30)}`.repeat(8)}`).issue, null);
  // 등록부 경로가 같은 사유를 낸다(추가 · 입력 검증)
  assert.equal(registry.idracInputIssue({ id: 'L1', name: 'l1', host: at(301), username: 'root', password: 'x' }).issue, HOST_LONG);
  assert.equal(registry.addServer({ id: 'L2', name: 'l2', host: `https://idrac-l2.example/e${'\u0301'.repeat(31)}`, username: 'root', password: 'x' }).reason, MARK_RUN);
  assert.equal(registry.HOST_LONG_REASON, HOST_LONG);
  assert.equal(registry.MARK_RUN_REASON, MARK_RUN);
  assert.ok(!/`/.test(HOST_LONG) && !/`/.test(MARK_RUN));
});

test('R68L-1 ② 권한부까지만 읽은 이름 = URL 을 통째로 읽은 이름(http · https · 끝 글자 · 공백 · userinfo · 포트 · 역빗금 · 비 ASCII · 다른 스킴)', () => {
  const head = HF._urlNameHeadForTest;
  const whole = (h) => { try { return new URL(h).hostname; } catch { return null; } };
  const tails = ['', '/', '/x', '\\x', '?q', '#f', '/\uFDFA\uFDFA', '/ x', '/\u00A8', ':443/x', ':99999/x', ':/x', '@b/x', '@b:8/x', ' /x', '\u00A0/x', '\u3000/x', '%41/x', '\uFF0F/x'];
  const heads = ['https://', 'http://', 'HTTPS://', 'https:///', 'https://\\\\', 'https://u:p@', 'https://u@v@', 'ssh://', 'ftp://', 'https:', ''];
  const names = ['idrac-01.example', '10.0.0.5', '010.0.0.5', '[fe80::1]', '[fe80::1', 'IDRAC.Example', '한국.example', 'xn--3e0b707e.example', 'a\u00ADb.example', 'ｈｔｔｐｓ', 'a b', 'a\u0301.example', '', '.', '..'];
  let n = 0;
  for (const h of heads) for (const nm of names) for (const t of tails) {
    const v = `${h}${nm}${t}`;
    assert.equal(head(v), whole(v), JSON.stringify(v));
    n += 1;
  }
  assert.ok(n > 3000);
});

// 한 번 부른 값(ns) — 묶음 평균
function perCall(fn, v, reps = 300) {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < reps; i++) fn(v);
  return Number(process.hrtime.bigint() - t0) / reps;
}
// 두 값을 번갈아 재고(같은 순간의 부하를 함께 받게) 판정 식이 가장 좋게 나온 바퀴를 돌려준다 — 부하가 한 바퀴를 늦춰도 다른 바퀴가 맞는다.
//   진짜 회귀(제곱 · 수 ms)는 모든 바퀴에서 나쁘다(68회차 메인 — 중앙값 판은 다른 시험과 함께 돌 때 한 번 53µs 로 넘쳤다 · 평소 11µs).
function bestRound(a, b, score, rounds = 9) {
  let best = Infinity; let at = null;
  for (let k = 0; k < rounds; k++) {
    const ta = perCall(HF.canonIdracHost, a); const tb = perCall(HF.canonIdracHost, b);
    const sc = score(ta, tb);
    if (sc < best) { best = sc; at = { ta, tb }; }
  }
  return { best, ...at };
}
const UNITS = {
  pathMix: (n) => `https://idrac-01.example/a${`e${MIX.repeat(10)}`.repeat(Math.ceil(n / 31)).slice(0, n)}`,
  userMix: (n) => `https://u${`e${MIX.repeat(10)}`.repeat(Math.ceil(n / 31)).slice(0, n)}@idrac-01.example`,
  pathFdfa: (n) => `https://idrac-01.example/${'\uFDFA'.repeat(n)}`,
  pathHan: (n) => `https://idrac-01.example/${'한'.repeat(n)}`,
  longRun: (n) => `https://idrac-01.example/a${MIX.repeat(Math.ceil(n / 3)).slice(0, n)}`,
};

test('R68L-1 ③ 비용 — 받는 꼴은 길이에 선형(2배 길이 < 3배) · 상한을 넘는 꼴은 ASCII 와 같은 값 · 2,000자 결합 문자 · 전각 확장도 싸게 거절', () => {
  for (const [k, f] of Object.entries(UNITS)) {
    if (k === 'longRun') continue;   // 아래(거절)
    assert.equal(HF.canonIdracHost(f(260)).issue === HOST_LONG, false, `${k} 260 은 상한 안`);
    const m = bestRound(f(130), f(260), (ta, tb) => tb / ta);
    assert.ok(m.best < 3, `${k}: 130 → 260 자 ${(m.ta / 1e3).toFixed(1)}µs → ${(m.tb / 1e3).toFixed(1)}µs(선형이면 약 2배)`);
  }
  const asciiV = `https://idrac-01.example/${'p'.repeat(1975)}`;
  for (const [k, f] of Object.entries(UNITS)) {
    const v = f(1975);
    const r = HF.canonIdracHost(v).issue;
    assert.ok(r === HOST_LONG || r === MARK_RUN, `${k} 2,000자는 거절(${r})`);
    const m = bestRound(asciiV, v, (ta, tb) => tb - ta * 4);
    assert.ok(m.best < 20_000, `${k} 2,000자 거절 ${(m.tb / 1e3).toFixed(1)}µs · 같은 길이 ASCII ${(m.ta / 1e3).toFixed(1)}µs`);
  }
  // 상한 안 결합 문자 긴 연속(섞인 등급)은 NFKC 앞에서 거절 — 길이를 두 배로 해도 선형
  assert.equal(HF.canonIdracHost(UNITS.longRun(260)).issue, MARK_RUN);
  const lr = bestRound(UNITS.longRun(130), UNITS.longRun(260), (ta, tb) => tb / ta);
  assert.ok(lr.best < 3, `결합 문자 연속 130 → 260 자 ${(lr.ta / 1e3).toFixed(1)} → ${(lr.tb / 1e3).toFixed(1)}µs`);
});

test('R68L-1 ④ 배선 — ⑩ 은 ⑨ 바로 뒤 · URL 읽기 전 · 결합 문자 연속은 NFKC 앞 · ⑤ 는 URL 을 다시 읽지 않는다(69회차)', () => {
  const hf = stripComments(fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8'));
  const body = hf.slice(hf.indexOf('export function judgeIdracHost('), hf.indexOf('function typedHostOf('));
  const at = (s) => { const i = body.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at('nameTooLong(c.host)') < at('plain.length > HOST_JUDGE_MAX') && at('plain.length > HOST_JUDGE_MAX') < at('urlNameHead(c.host)'));
  assert.ok(at('MARK_RUN_LONG.test(plain)') < at("normalize('NFKC')"));
  assert.match(body, /if \(plain\.length > HOST_JUDGE_MAX \|\| c\.host\.length > HOST_JUDGE_MAX\) return \{ \.\.\.c, issue: HOST_LONG_REASON \};/, '넣은 글 · 저장 꼴 둘 다 잰다(68회차 메인 정정)');
  assert.match(hf, /const AUTH_END = \/\[\/\\\\\?#\]\/;/);
  // 69회차 R69L-1: ⑤ 는 뼈대를 URL 로 다시 읽지 않고 접속처 글끼리 대조한다(URL 읽기는 위 한 번 — 횟수 · 옛 판과의 대조는 rackR69Lfix1221)
  assert.match(body, /if \(k\.issue \|\| LOOSE_JOINER\.test\(h\) \|\| hostTextOf\(k\.host\) !== h\.replace\(BONE_DROP, ''\)\) return \{ \.\.\.c, name, issue: READ_DIFF_REASON \};/);
  assert.equal((body.match(/urlNameHead\(/g) || []).length, 1, '판정 하나에 URL 읽기 한 번');
  assert.doesNotMatch(body, /urlNameOf\(/, '판정 안에서 URL 을 통째로 읽지 않는다');
  assert.match(hf, /const MARK_RUN_LONG = new RegExp\(`\(\?=\\\\p\{M\}\)\(\?<!\\\\p\{M\}\)\\\\p\{M\}\{\$\{MARK_RUN_MAX \+ 1\}\}`, 'u'\);/);
  assert.match(hf, /function urlNameHead\(h\) \{\s*const sp = authoritySpan\(h\);\s*return urlNameOf\(sp\.special && sp\.end < h\.length \? h\.slice\(0, sp\.end \+ 1\) : h\);\s*\}/);
});

// 씨앗 고정 난수(재현 가능)
function rng(seed) { let x = seed >>> 0; return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 2 ** 32; }; }

test('R68L-1 ⑤ 받은 값을 다시 판정하면 같은 꼴로 받는다 — 판정 글 300 · 저장 꼴 300 · 결합 문자 30 경계 근처(3 씨앗 × 6천) · 등록 → 갱신 왕복', () => {
  const heads = ['', 'https://', 'http://', 'HTTPS://', 'https://u:p@', 'idrac.'];
  const names = ['idrac-01.example', '10.0.0.5', '[fe80::1]', name253.slice(0, 200), name253, 'a\u0301.example', '한국.example'];
  // 대부분은 받는 글(글자 · 경로 · 한글 · 전각 확장 · 퍼센트) — 거절 글(공백 · 홀로 선 결합 문자)은 드물게. 결합 문자 연속은 29~32자로 경계를 지난다
  const bits = ['p', 'p', 'p', 'e', '/', '/', '한', '\uFDFA', ':443', '%41', '?q', '#f', '\\', `e${MIX}`, 'e\u0301', '\u200B', '\uFEFF', '\t',
    'e' + '\u0301'.repeat(29), 'e' + '\u0301'.repeat(30), 'e' + '\u0301'.repeat(31), 'e' + MIX.repeat(10).slice(0, 29)];
  const rare = [' ', '\u0301', '\u00A0'];
  let accepted = 0;
  let total = 0;
  for (const seed of [68, 6801, 680021]) {
    const r = rng(seed);
    const pick = (a) => a[Math.floor(r() * a.length)];
    for (let i = 0; i < 6000; i++) {
      // 목표 길이를 경계(292 · 300 · 308) 근처에 몰아 고른다
      const target = pick([260, 285, 290, 291, 292, 293, 294, 298, 299, 300, 301, 302, 307, 308, 309]);
      let v = `${pick(heads)}${pick(names)}${r() < 0.8 ? '/' : ''}`;
      while (v.length < target) {
        const b = r() < 0.01 ? pick(rare) : pick(bits);
        v += r() < 0.1 ? b.repeat(1 + Math.floor(r() * 8)) : b;
      }
      v = v.slice(0, target + Math.floor(r() * 3));
      total += 1;
      const a = HF.canonIdracHost(v);
      if (a.issue) continue;
      accepted += 1;
      assert.ok(a.host.length <= HF.HOST_JUDGE_MAX, `저장 꼴 ${a.host.length}자 ${JSON.stringify(v)}`);
      const b = HF.canonIdracHost(a.host);
      assert.equal(b.issue, null, `저장값 재판정 거절 ${JSON.stringify(a.host)} — ${b.issue}`);
      assert.equal(b.host, a.host, JSON.stringify(v));
    }
  }
  assert.ok(accepted > 1000 && accepted < total, `받은 ${accepted} / ${total}`);
  // 등록부 왕복 — 경계의 값을 등록하고 이름 · 사용 여부 · 병합 갱신이 된다(160회차 R2 의 불변식)
  const bare = (n) => `idrac-rt.example/${'p'.repeat(n - 17)}`;
  for (const [id, host] of [['rt-292', bare(292)], ['rt-s300', `https://${bare(292)}`], ['rt-mark', `https://idrac-rt.example/e${'\u0301'.repeat(30)}`]]) {
    const add = registry.addServer({ id, name: id, host, username: 'root', password: 'x' });
    assert.equal(add.ok, true, `${id}: ${add.reason || ''}`);
    assert.equal(registry.updateServer(id, { enabled: false }).ok, true, id);
    assert.equal(registry.updateServer(id, { name: `${id}-r` }).ok, true, id);
    assert.deepEqual(registry.importServers([{ id, name: `${id}-m` }], 'merge').skipped, [], id);
    assert.equal(registry.removeServer(id).ok, true, id);
  }
  for (const [id, host] of [['rt-293', bare(293)], ['rt-s301', `https://${bare(293)}`]]) {
    const add = registry.addServer({ id, name: id, host, username: 'root', password: 'x' });
    assert.equal(add.ok, false, id);
    assert.equal(add.reason, HOST_LONG, id);
  }
});
