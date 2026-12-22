/**
 * 69회차 R69L-1(L 재현 · 66회차 ④ ⑤ 가 만든 것 · 67 · 68회차가 덜 고친 갈래 · 사용자 결정 '구조 재설계'): iDRAC 주소 판정 하나가 URL 을 세 번 읽었다(④ 이름 · ⑤ 뼈대 이름 · 등록부 SSRF).
 *   받는 꼴(300자 안)에서도 이름 한자 · userinfo 전각 확장이면 IDNA · 퍼센트 부호가 읽을 때마다 들어 5천 행 온보딩 적용이 이벤트 루프를 5~6초 막았다.
 *   이제 URL 은 판정마다 **한 번**(권한부까지)이고 ⑤ 는 접속처 글끼리 대조한다 · 등록부는 그 이름으로 SSRF 를 본다. 여기서는 시간이 아니라 **횟수 · 길이**를 잰다(부하에 흔들리지 않는다).
 */
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { stripComments } from './_stripComments.js';

const reads = [];
const RealURL = globalThis.URL;
globalThis.URL = class extends RealURL { constructor(u, b) { reads.push(String(u).length); super(u, b); } };
const REG = await import('../src/idrac/registry.js');
const HF = await import('../src/idrac/hostForm.js');
const SB = await import('../src/util/ssrfBlock.js');

const cp = (base, span, len) => Array.from({ length: len }, (_, k) => String.fromCodePoint(base + ((k * 7) % span))).join('');
const FORMS = {
  '보통 이름': 'https://idrac-1.mgmt.example',
  '스킴 없는 IP': '10.0.0.5',
  '이름 호환 한자 245자(NFKC 가 바꿈)': `https://${cp(0xF900, 0x16E, 245)}-1.ex`,
  '이름 한자 245자': `https://${cp(0x4E00, 20000, 245)}-1.ex`,
  '이름 전각': 'https://ｉｄｒａｃ－１．example',
  'userinfo 전각 확장 275자': `https://${'\uFDFA'.repeat(275)}@h1.example`,
  '경로 전각 확장 270자': `https://h1.example/${'\uFDFA'.repeat(270)}`,
};

test('R69L-1 ① 받는 꼴 — 등록 입력 판정 하나에 URL 읽기는 한 번 · 넣은 글(+스킴)보다 긴 글을 읽지 않는다(온보딩 행마다 도는 함수)', () => {
  for (const [k, host] of Object.entries(FORMS)) {
    reads.length = 0;
    const r = REG.idracInputIssue({ id: 'r1', name: 'srv-1', host, username: 'root', password: 'x' });
    const got = [...reads];
    assert.equal(r.issue, null, `${k}: ${r.issue}`);
    assert.equal(got.length, 1, `${k}: URL 읽기 ${got.length}회(길이 ${got.join(',')})`);
    assert.ok(got[0] <= host.length + 8, `${k}: 읽은 글 ${got[0]}자 > 넣은 글 ${host.length}자`);
  }
});

// 옛 ⑤ 의 정의(66회차): 뼈대(NFKC + 숨은 글자 제거)로 읽은 URL 이름이 원래 이름과 같다. 새 판이 받는 값은 모두 이 성질을 지켜야 한다(옛 판과 무작위 150만 개 대조 — 새 판이 더 막은 것 2건뿐).
const DROP = /(?<![\p{L}\p{M}])[\u200C\u200D]|(?![\u200C\u200D])\p{Default_Ignorable_Code_Point}/gu;
const nameOf = (h) => { try { return new RealURL(h).hostname; } catch { return null; } };
const twoReadsAgree = (raw, host) => {
  const plain = String(raw).trim().replace(/[\t\n\r]/g, '');
  const bone = plain.normalize('NFKC').replace(DROP, '');
  if (bone === plain) return true;
  const k = HF.canonIdracForm(bone);
  return !k.issue && nameOf(k.host) === nameOf(host);
};

test('R69L-1 ② ⑤ 글자 대조 — 구조를 바꾸는 전각 글자 · 이름에 남는 결합자(ZWNJ · ZWJ)는 거절 · 같은 구조는 받는다', () => {
  const V = 'क्';   // 글자 + 비라마
  for (const h of [
    'https://u／x@idrac-a.example',            // userinfo 의 전각 빗금 — 눈에는 이름이 'u'
    'https://idrac-a.example/a？b',             // 경로의 전각 물음표
    `https://${V}\u200D\u200C.example`,         // 첫 판이 놓친 꼴 — 둘째 결합자를 URL 이 이름에 남긴다
    `https://idrac${V}\u200D\u200D169.example`,
    `https://${V}\u00AD\u200D.example`,          // 무른 하이픈 뒤 결합자(URL 은 하이픈만 지운다)
  ]) assert.equal(HF.canonIdracHost(h).issue, HF.READ_DIFF_REASON, JSON.stringify(h));
  for (const h of ['https://ｉｄｒａｃ．example', `https://${V}\u200D.example`, 'https://idrac\u00AD-a.example', 'https://ｕ@idrac-a.example', 'https://ａ＠b@idrac-a.example']) {
    const r = HF.canonIdracHost(h);
    assert.equal(r.issue, null, `${JSON.stringify(h)}: ${r.issue}`);
    assert.ok(twoReadsAgree(h, r.host), JSON.stringify(h));
  }
});

test('R69L-1 ③ 무작위 4만 개 — 받은 값은 두 읽기의 이름이 같다 · 판정이 준 이름 = URL 이 저장 꼴을 읽은 이름 · 이름 SSRF 판정 = 주소 SSRF 판정', () => {
  let seed = 69; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const PRE = ['', 'https://', 'http://', 'HTTPS://', 'https:\\\\', 'https:///', 'https://https://', '@'];
  const ATOM = ['a', 'idrac', 'com', '10', '0', '010', '127', '169', '254', '1', '.', '.', '.', '-', ':443', '/', '\\', '@', '%41', '[::1]', 'localhost', '／', '＠', '：', '．', '？', '﹫', '。',
    '\u200B', '\u200C', '\u200D', '\u200C\u200D', '\u00AD', '\uFEFF', 'क्', 'क्\u200D', 'ب', 'ب\u200C', 'Ａ', '１０', '\u2488', '\uF900', '\uFDFA', 'é', 'e\u0301', '한', '\u212A', 'ß'];
  let ok = 0, blocked = 0, bone = 0;
  for (let i = 0; i < 40000; i++) {
    let raw = pick(PRE); for (let n = 1 + Math.floor(rnd() * 8); n > 0; n--) raw += pick(ATOM);
    const j = HF.judgeIdracHost(raw);
    assert.deepEqual(HF.canonIdracHost(raw), { host: j.host, issue: j.issue, nested: j.nested }, JSON.stringify(raw));
    if (j.issue) continue;
    assert.equal(j.name, nameOf(j.host), JSON.stringify(raw));
    const s = SB.ssrfBlockReason(j.host);
    assert.equal(SB.hostnameBlockReason(j.name), s, JSON.stringify(raw));
    if (s) { blocked++; continue; }
    ok++;
    if (raw.normalize('NFKC') !== raw) bone++;
    assert.ok(twoReadsAgree(raw, j.host), JSON.stringify(raw));
  }
  assert.ok(ok > 1500 && blocked > 1500 && bone > 300, `표본이 양쪽을 지났다(받음 ${ok} · 막음 ${blocked} · 뼈대 다름 ${bone})`);
});

test('R69L-1 ④ 이름으로 하는 SSRF 판정 — 못 읽음 · 빈 이름 · 루프백 · 링크로컬 · 사내 대역 · IPv6 괄호', () => {
  assert.match(SB.hostnameBlockReason(null), /형식/); assert.match(SB.hostnameBlockReason(undefined), /형식/); assert.match(SB.hostnameBlockReason(''), /호스트/);
  for (const n of ['127.0.0.1', '169.254.169.254', '[::1]', 'LOCALHOST', 'x.localhost.']) assert.ok(SB.hostnameBlockReason(n), n);
  for (const n of ['10.0.0.5', '192.168.1.8', 'idrac-a.example']) assert.equal(SB.hostnameBlockReason(n), null, n);
  for (const n of ['[fd00::1]', '[fe80::1]', '[2001:db8::1]', '10.0.0.5', '127.0.0.1', 'localhost']) assert.equal(SB.hostnameBlockReason(n), SB.ssrfBlockReason(`https://${n}`), n);
  // 등록 경로로도(문구 그대로)
  assert.match(REG.idracInputIssue({ id: 'r1', name: 's', host: 'https://169.254.169.254', username: 'root' }).issue, /^host 거부: /);
  assert.match(REG.idracInputIssue({ id: 'r1', name: 's', host: 'https://a b.example:99999', username: 'root' }).issue, /공백|형식/);
  assert.match(REG.idracInputIssue({ id: 'r1', name: 's', host: 'https://idrac-a.example:99999', username: 'root' }).issue, /^host 거부: URL 형식/);
});

test('R69L-1 ⑤ 배선 — 등록 저장 · 연결 시험이 판정이 준 이름으로 SSRF 를 본다(주소를 다시 읽는 호출 없음)', () => {
  const reg = stripComments(fs.readFileSync(new RealURL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.equal((reg.match(/hostnameBlockReason\(judged\.name\)/g) || []).length, 2);
  assert.equal((reg.match(/= judgeIdracHost\(host\);/g) || []).length, 2);
  assert.doesNotMatch(reg, /ssrfBlockReason/);
  const hf = stripComments(fs.readFileSync(new RealURL('../src/idrac/hostForm.js', import.meta.url), 'utf8'));
  const body = hf.slice(hf.indexOf('export function judgeIdracHost('), hf.indexOf('function typedHostOf('));
  assert.equal((body.match(/urlNameHead\(|urlNameOf\(|new URL\(/g) || []).length, 1, '판정 하나에 URL 읽기 한 번');
});

test('R69W-5 ⑥ 떼는 단계 — ‘://’ 앞 낱말에 점 · 하이픈이 있으면 이름 꼴이라 그 단계를 가림 재료에 더한다(글자뿐이면 스킴)', () => {
  const names = (h) => HF.idracHostStages(h).map(nameOf);
  assert.ok(names('https://https://idrac-a.mgmt.example://10.0.0.1').includes('idrac-a.mgmt.example'));
  assert.ok(names('https://https://idrac-a://10.0.0.1').includes('idrac-a'), '하이픈만');
  assert.ok(names('https://https://idrac.a://10.0.0.1').includes('idrac.a'), '점만');
  assert.ok(!names('https://https://ssh://10.0.0.1').includes('ssh'), '글자뿐 = 스킴');
});
