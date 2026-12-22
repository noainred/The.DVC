// 랙 실장도 — 2026-12-20 53회차(52회차 수정분 반증) 수정의 회귀.
//   R53L-1 · R53L-2(52회차 수정이 만든 것 + U+0300 계열은 4회차부터): 눈(`layout.js seenText`)의 NFC · 자리표시 판정(`material.js usableTag`)의 NFKC 가
//     결합 등급이 섞인 결합 문자 연속에서 길이 제곱(ICU 정렬) — 쓰기 본문의 추가 시리얼 하나로 10~13초 · 등록부 태그 하나로 랙 요청마다 수백 ms 정지.
//     → 정규화 **앞**에서 결합 문자 연속을 30자로 자른다(`capMarkRuns` · UAX #15 Stream-Safe 와 같은 생각 · 웹 `eyeOf` 도 같은 자리) — 키 판 6.
//   R53S-1(52회차 수정이 만든 것): 눈의 NFC 가 주소 · 태그 끝(IPv6 는 안쪽도)의 결합 문자를 앞 라틴 글자에 합쳐('e'+U+0301 → 'é') 51회차가 가리던 글이 풀렸다.
//     → 판정은 **같은 길이의 접은 글**(`layout.js matchFold` — BMP 글자 하나를 NFD 첫 글자로 · 나머지가 결합 문자일 때만)로 보고 그 자리를 눈 글에서 가린다 — 저장 · 표시는 그대로.
//   R53S-2(52회차 블록 통째 + 50회차부터): 집계 · 미리 채우기의 점 닮은 글자 손 목록(`DOT_LIKE` · `LABEL_DOTS`)이 ⼂ · ㇔ · ゜ · ㆍ 를 놓쳤다 → 규칙 `altSep`.
//   화면 몫(R53W-1 랙 종류 창 · R53W-2 미리 채우기 변이)은 웹 시험(rackViewR53fix1220).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr53fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const L = await import(`${S}/rack/layout.js`);
const A = await import(`${S}/rack/altIp.js`);
const M = await import(`${S}/rack/material.js`);
const T = await import(`${S}/rack/textMask.js`);
after(() => R._closeForTest());

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}`, on() {}, socket: { on() {}, destroyed: false } };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = [], extra = {}) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] }, ...extra });
const ADMIN = U('admin', 'admin'); const OP_A = U('op-a', 'operator', ['vc-a']); const OP_ALL = U('op', 'operator'); const GUEST = U('guest', 'admin', [], { demoGuest: true });
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const room = async (id, user = ADMIN) => (await call('GET /tools/rack/room/:id', { user, params: { id } })).body;
const hex = (cp) => `U+${cp.toString(16)}`;
const MARK1 = /^\p{M}$/u;

// 결합 등급이 섞인 결합 문자(220 · 230 · 1 · 202 · 216 · 240 · 10 · 103 · 218 · 222 · 214 · 129) — ICU 정렬이 자리를 바꿔야 하게 섞는다(메인 재현 · L 축 r53Lroute 와 같은 갈래).
const MIX = ['\u0301', '\u0316', '\u0334', '\u0327', '\u031B', '\u0345', '\u05B0', '\u0E38', '\u302A', '\u302E', '\u1DCE', '\u0F71'];
const marks = (n, base = 'A') => { let s = base; for (let i = 0; i < n; i += 1) s += MIX[(i * 7) % MIX.length]; return s; };
/** 가장 짧은 시간(ms) — 기계가 바쁠 때 튀는 값을 덜 본다. */
const fastest = (fn, k = 3) => { let best = Infinity; for (let i = 0; i < k; i += 1) { const t = performance.now(); fn(); best = Math.min(best, performance.now() - t); } return best; };

test('R53L-1 · R53L-2: 눈 · 정리 · 자리표시 판정은 결합 문자 연속에 선형 — 같은 길이의 폭 없는 공백 글(선형으로 지우는 갈래)보다 몇 배 안쪽(정규화 앞 30자 상한)', () => {
  // 비율로 본다(절대 시간은 기계마다 다르다 · 루트 CLAUDE.md 'ReDoS 회귀는 비율로'). 기준 글은 같은 길이 · 같은 비 ASCII 갈래인 U+200B 연속(보이지 않는 글자 지움 — 선형).
  //   메인 실측(16,384자 · 가장 짧은 값): 수정 후 결합 문자 0.47ms / 기준 1.37ms(×0.3) · 수정 전 136ms / 0.47ms(×290 — 32,768자는 698ms 로 두 배마다 ×5).
  //   길이를 두 배로 한 비율(수정 후 ×2.0)은 다른 시험과 함께 돌면 ×3.3 까지 튀어 쓰지 않는다(첫 판 실측).
  const n = 16384;
  const hard = marks(n); const base = `A${'\u200B'.repeat(n)}`;
  L.seenText(marks(64)); M.usableTag(`T${marks(80)}`); L.seenText(base);   // 데우기
  const ratio = (fn) => fastest(() => fn(hard), 5) / Math.max(0.05, fastest(() => fn(base), 5));
  const r1 = ratio((x) => L.seenText(x));
  assert.ok(r1 < 10, `seenText 결합 문자 / 기준 ×${r1.toFixed(2)}`);
  const r2 = ratio((x) => L.cleanText(x, 4096 * 4));
  assert.ok(r2 < 10, `cleanText ×${r2.toFixed(2)}`);
  const r3 = ratio((x) => M.usableTag(`T${x}`));
  assert.ok(r3 < 10, `usableTag(64자 넘는 값 — 기억하지 않아 매번 판정) ×${r3.toFixed(2)}`);
  const r4 = ratio((x) => M.cleanTag(x));
  assert.ok(r4 < 10, `cleanTag(재료 모으기) ×${r4.toFixed(2)}`);
});

test('R53L-1: 상한은 정규화 앞 한 자리 — 30자 넘는 연속만 자르고 눈 불변식(두 번 보아도 같다 · 정리 = 눈)은 그대로', () => {
  assert.equal(L.MARK_RUN_MAX, 30);
  assert.equal(L.capMarkRuns(marks(30)), marks(30));
  assert.equal(L.capMarkRuns(marks(31)), marks(30));
  assert.equal(L.capMarkRuns(`x${marks(100, 'a')}y${marks(5, 'b')}`), `x${marks(30, 'a')}y${marks(5, 'b')}`);
  assert.equal(L.capMarkRuns(42), 42);
  // 긴 연속은 처음 30자로 본 것과 같은 눈 — 30자 안에서 합쳐질 부호는 합쳐지고 나머지는 지운다
  for (const base of ['A', 'e', 'S', '가', '1', ' ', '\u3099']) {
    for (const k of [31, 60, 500, 5000]) assert.equal(L.seenText(marks(k, base)), L.seenText(marks(30, base)), `${JSON.stringify(base)} ${k}`);
  }
  // 무작위: 결합 문자 긴 연속이 낀 글 — 눈 두 번 = 한 번 · 정리 = 눈(길이 안) · 결과에 결합 문자 없음 · 시리얼 키 = 눈의 키
  let seed = 53;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const POOL = ['A', 'e', 'i', 'S', '0', '.', ' ', '가', 'テ', '\u1100', '\u1161', 'ｓ', '\u200B', '\t', ...MIX];
  for (let i = 0; i < 3000; i += 1) {
    let x = '';
    const parts = 1 + rnd(5);
    for (let j = 0; j < parts; j += 1) {
      x += POOL[rnd(POOL.length)];
      if (rnd(3) === 0) { const run = 25 + rnd(60); for (let q = 0; q < run; q += 1) x += MIX[rnd(MIX.length)]; }
    }
    const e = L.seenText(x);
    assert.equal(L.seenText(e), e, JSON.stringify(x));
    assert.ok(!/\p{M}/u.test(e), `결합 문자가 남았다 ${JSON.stringify(e)}`);
    assert.equal(L.seenText(L.cleanText(x, 4096)), L.cleanText(x, 4096), `정리한 글은 눈 글 ${JSON.stringify(x)}`);
    assert.equal(L.cleanText(L.cleanText(x, 4096), 4096), L.cleanText(x, 4096), `정리 두 번 ${JSON.stringify(x)}`);
    assert.equal(L.serialKeyOf(x), L.serialKeyOf(e), `키 ${JSON.stringify(x)}`);
  }
});

test('R53S-1: 접은 글(matchFold) — 같은 길이 · 두 번 접어도 같다 · ASCII 는 그대로 · 접으면 NFD 첫 글자(나머지가 결합 문자일 때만)', () => {
  let folded = 0;
  for (let c = 0; c < 0x10000; c += 1) {
    const ch = String.fromCharCode(c);
    const f = L.foldCode(c);
    assert.equal(L.foldCode(f), f, `두 번 ${hex(c)}`);
    if (c < 0x80) { assert.equal(f, c, `ASCII ${hex(c)}`); continue; }
    if (c >= 0xd800 && c <= 0xdfff) { assert.equal(f, c, `서로게이트 ${hex(c)}`); continue; }
    const d = ch.normalize('NFD');
    const want = d.length > 1 && [...d.slice(1)].every((m) => MARK1.test(m)) && !(d.charCodeAt(0) >= 0xd800 && d.charCodeAt(0) <= 0xdfff) ? d.charCodeAt(0)
      : (d.length === 1 && d.charCodeAt(0) !== c ? d.charCodeAt(0) : c);
    assert.equal(f, want, `${hex(c)} → ${hex(f)} (기대 ${hex(want)})`);
    if (f !== c) {
      folded += 1;
      // 접어도 '글자 · 숫자 / 그 밖' 갈래는 그대로다 — ASCII 영숫자로 접히면 원래도 글자 · 숫자, ASCII 기호로 접히면('≠' → '=' · '≮' → '<') 원래도 글자 · 숫자가 아니다
      //   (주소 경계 · 마디 · 구분자 판정이 접기 전과 같은 자리에서 갈린다). 한 글자 분해(U+037E → ';')는 눈의 NFC 가 이미 바꿔 둔 글자다.
      if (f < 0x80) assert.equal(/[\p{L}\p{N}]/u.test(ch), /[0-9A-Za-z]/.test(String.fromCharCode(f)), `${hex(c)} → '${String.fromCharCode(f)}'`);
    }
  }
  assert.ok(folded > 1200 && folded < 2000, `접는 글자 ${folded}`);   // Node 22 · 유니코드 17 실측 1,486
  for (const [a, b] of [['é', 'e'], ['Ṡ', 'S'], ['É', 'E'], ['デ', 'テ'], ['가', '가'], ['ǅ', 'ǅ'], ['abc-1.2', 'abc-1.2'], ['idrac-c2.mgmt.exampl\u00e9', 'idrac-c2.mgmt.example']])
    assert.equal(L.matchFold(a), b, a);
  const s = '노드SVQ000\u1EB8뒤 \u{1F600} fe80::\u00e1b:1';
  assert.equal(L.matchFold(s).length, s.length);
  assert.equal(L.matchFold(s), '노드SVQ000E뒤 \u{1F600} fe80::ab:1');
  assert.equal(L.matchFold('plain ascii'), 'plain ascii');
});

test('R53S-1 · R53S-2: 실제 라우트 — 결합 문자가 합쳐진 주소 · 태그 · MAC · IPv6 를 계정 3종 모두 가린다 · 시리얼 칸은 거절 · 집계는 점 닮은 글자로 띄운 IP 를 센다', async () => {
  registry.importServers([
    { id: 'c2', name: 'srv-c2', host: 'https://idrac-c2.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVQ000E', vcenterId: 'vc-a' },
    { id: 'c4', name: 'srv-c4', host: 'https://bmc-c4.oob.example', username: 'root', password: 'x', serviceTag: 'ABCD123', vcenterId: 'vc-a' },
  ]);
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S1' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: s, name: 'R1' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'K1', heightU: 60 } });
  let rev = k.body.rev;
  const add = async (label, extra = {}) => { const p = await op({ op: 'place.add', rackId: k.body.id, rev, place: { face: 'full', uStart: 1 + (add.u++), uSize: 1, kind: 'other', label, ...extra } }); if (p.statusCode === 200) rev = p.body.rev; return p; };
  add.u = 0;
  const nfdKo = '노드'.normalize('NFD');
  // [새 입력(정리를 거친다), 계정별로 보이면 안 되는 낱말, 태그 가림만 볼 것인가(시리얼을 가리는 판본 — 범위 계정 op-a. 전체 범위 op · guest 는 시리얼을 본다)]
  const NEW = [
    ['idrac-c2.mgmt.example\u0301', ['idrac-c2', 'mgmt.exampl'], false],
    ['bmc SVQ000E\u0301', ['SVQ000'], true],
    ['bmc S\u0301VQ000E', ['VQ000E'], true],   // 52회차 '남긴 것' Ṡ 갈래(태그 안 — 51 도 못 가림)도 접은 글로 닫힌다
    [`${nfdKo}SVQ000E\u0323뒤`, ['SVQ000'], true],
    ['console idrac-c2\u0301.mgmt.example', ['idrac-c2', 'mgmt.example'], false],
  ];
  // [옛 행(SQL — 51회차 판이 원문대로 저장한 꼴), 보이면 안 되는 낱말]
  const OLD = [
    ['nic 0a:1b:2c:3d:4e:5e\u0301', ['0a:1b:2c', '3d:4e']],
    ['v6 2001:db8::abce\u0301', ['2001:db8', 'abc']],
    ['v6 fe80::a\u0301b:1', ['fe80']],
    ['idrac-c2.mgmt.example\u0301', ['idrac-c2', 'mgmt.exampl']],
  ];
  const ids = [];
  for (const [l] of NEW) { const p = await add(l); assert.equal(p.statusCode, 200, `${JSON.stringify(l)} ${JSON.stringify(p.body)}`); ids.push(p.body.id); }
  const oldIds = [];
  for (let i = 0; i < OLD.length; i += 1) { const p = await add(`L${i}`); oldIds.push(p.body.id); }
  const d = await R.openRackDb();
  for (const [i, [l]] of OLD.entries()) d.prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(l, oldIds[i]);
  await R._resyncForTest();
  const views = { op: await room(rid, OP_ALL), 'op-a': await room(rid, OP_A), guest: await room(rid, GUEST) };
  // 가린 표지(masked-<16진 12자리>)는 무작위라 'abc' 같은 짧은 16진 낱말이 우연히 들 수 있다(71회차 — 한 번 실패: 'masked-66527abc7bad') → 표지의 16진은 빼고 본다
  const lab = (v, id) => String(v.places.find((p) => p.id === id)?.label).replace(/masked-[0-9a-f]{12}/g, 'masked-#');
  for (const [who, v] of Object.entries(views)) {
    for (const [i, [l, words, tagOnly]] of NEW.entries()) {
      if (tagOnly && who !== 'op-a') continue;   // 전체 범위 계정(op · guest)은 시리얼을 본다(태그 가림 대상 아님)
      const shown = lab(v, ids[i]);
      for (const w of words) assert.ok(!L.matchFold(String(shown)).includes(w), `${who} ${JSON.stringify(l)} → ${JSON.stringify(shown)} 에 '${w}'`);
    }
    for (const [i, [l, words]] of OLD.entries()) {
      const shown = lab(v, oldIds[i]);
      for (const w of words) assert.ok(!L.matchFold(String(shown)).includes(w), `${who} 옛 행 ${JSON.stringify(l)} → ${JSON.stringify(shown)} 에 '${w}'`);
    }
  }
  // 관리자 판본은 원문(눈) 그대로 — 가림은 조회 판본만
  assert.equal(lab(await room(rid, ADMIN), ids[0]), L.seenText('idrac-c2.mgmt.example\u0301'));
  // 시리얼 칸: 등록 주소에 결합 문자를 붙여도 거절(51회차와 같다 — 52회차는 200 으로 받아 시리얼을 보는 판본에 원문)
  for (const v of ['idrac-c2.mgmt.example\u0301', 'IDRAC-C2.MGMT.EXAMPL\u00c9', 'idrac-c2\u0301.mgmt.example'])
    assert.equal((await add('sx', { serial: v })).statusCode, 400, JSON.stringify(v));
  assert.ok(L.serialAddressLike('2001:db8::abc\u00e9'), '접은 글로 IPv6 꼴');
  assert.ok(!L.serialAddressLike('SVQ000\u00c9'), '보통 시리얼');
  // R53S-2: 점 닮은 글자로 띄운 IPv4 — 52회차 새 블록의 ⼂ · ㇔ · ゜ 와 그 전부터 빠진 ㆍ · 한자 丶 · 하이픈도 집계가 센다(51회차는 앞 셋을 공백으로 저장해 셌다)
  const SEPS = ['\u2F02', '\u31D4', '\u309C', '\u318D', '\u4E36', '\u30FB', '\u3002', '-'];
  const sepIds = [];
  for (const x of SEPS) { const p = await add(`10${x}20${x}30${x}71`); assert.equal(p.statusCode, 200); sepIds.push(p.body.id); }
  const census = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  const adm = await room(rid, ADMIN);
  for (const [i, x] of SEPS.entries()) {
    const stored = lab(adm, sepIds[i]);
    const hits = census.samples.filter((y) => y.text === stored).flatMap((y) => y.hits);
    assert.ok(hits.includes('altIp'), `${hex(x.codePointAt(0))} ${JSON.stringify(stored)} 집계 ${JSON.stringify(hits)}`);
  }
  // 등록 주소 + 결합 문자(새 입력)는 집계도 '주소' 로 센다(52회차는 첫 마디만)
  const h0 = census.samples.filter((y) => y.text === lab(adm, ids[0])).flatMap((y) => y.hits);
  assert.ok(h0.includes('addr'), JSON.stringify(h0));
});

test('R53S-2: 구분자 규칙 altSep = ASCII 숫자 · 영문자 · 공백이 아닌 한 글자(전 BMP) · 집계는 그 규칙으로 띄운 IP 를 센다', () => {
  for (let c = 0; c < 0x10000; c += 1) {
    const ch = String.fromCharCode(c);
    assert.equal(A.altSep(ch), !/^[0-9A-Za-z ]$/.test(ch), hex(c));
  }
  assert.equal(A.altSep(''), false); assert.equal(A.altSep(undefined), false);
  for (const x of ['\u2F02', '\u31D4', '\u309C', '\u318D', '\u4E36', '\u00B7', '\u3002', '\u2024', '-', '_', '/', '가'])
    assert.ok(A.altIpLike(`U5 10${x}20${x}30${x}71 4`), hex(x.codePointAt(0)));
  for (const t of ['10.20.30.71', 'ip 10.20.30.71', '10a20b30c71', '10x20x30x71', '1.2.3', '300⼂20⼂30⼂71', '10⼂20⼂30']) assert.ok(!A.altIpLike(t), t);
});

test('R53L-1: 실제 라우트 — 결합 문자 추가 시리얼 30개(본문 약 1MB)도 같은 길이 보통 글보다 수십 배 느리지 않다', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S9' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: s, name: 'R9' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'K9', heightU: 42 } });
  const p = await op({ op: 'place.add', rackId: k.body.id, rev: k.body.rev, place: { face: 'full', uStart: 1, uSize: 1, kind: 'other', label: 'n1' } });
  let rev = p.body.rev;
  const run = async (one) => {
    const t = performance.now();
    const r = await op({ op: 'place.update', id: p.body.id, rev, place: { extraSerials: Array.from({ length: 30 }, () => one) } });
    if (r.statusCode === 200) rev = r.body.rev ?? rev;
    return { ms: performance.now() - t, code: r.statusCode };
  };
  // 비교 글: 같은 길이 · 같은 갈래(정리가 다 지워 글자 하나가 남는다) — 폭 없는 공백(U+200B)은 보이지 않는 글자 지움에서 선형
  const base = `A${'\u200B'.repeat(16383)}`;
  const hard = marks(16383);
  await run(base); await run(hard);   // 데우기
  let best = Infinity; let bestBase = Infinity;
  for (let i = 0; i < 2; i += 1) { bestBase = Math.min(bestBase, (await run(base)).ms); best = Math.min(best, (await run(hard)).ms); }
  // 수정 전: 결합 문자 10,597~12,850ms(L 축 실측) · 보통 글 수십 ms — 비율 수백 배
  assert.ok(best / Math.max(5, bestBase) < 20, `결합 문자 ${best.toFixed(1)}ms / 비교 ${bestBase.toFixed(1)}ms`);
});

test('판 번호: 53회차 눈(결합 문자 연속 상한)으로 키 · 색인을 다시 만든다(seenKeys · placeKeys 6)', async () => {
  assert.equal(R.RACK_META_VERSIONS.seenKeys, 6); assert.equal(R.RACK_META_VERSIONS.placeKeys, 6);
  const d = await R.openRackDb();
  assert.equal(d.prepare("SELECT v FROM rack_meta WHERE k = 'seenKeys'").get().v, 6);
  assert.equal(d.prepare("SELECT v FROM rack_meta WHERE k = 'placeKeys'").get().v, 6);
});

test('가림 사영(projOf · needle)도 접은 글로 — 태그 색인 · 바늘이 합쳐진 끝 글자를 같은 글자로 본다', () => {
  const ix = T.tagIndexOf(['SVQ000E']);
  for (const t of ['bmc SVQ000\u00c9', 'bmc SVQ000\u1EB8 x', 'bmc \u015AVQ000E']) assert.match(T.stripTags(t, ix), /•••/, JSON.stringify(t));
  assert.equal(T.matchLow('ÉA'), 'ea');
  assert.equal(T.matchLow('Ǆ').length, 1);
});

test('R53S-1: 시리얼 칸 판정도 접은 글 — 16진 글자에 붙은 악센트 · 짧은 비 ASCII 등록 주소 · 글 속 등록 주소(통째 일치 · 부분 문자열 표 두 길 모두)', async () => {
  assert.equal(L.serialAddressLike('1:2:3:4:5:6:\u00e1:8'), true);   // 접지 않으면 'á' 에서 갈려 두 조각('1:2:3:4:5:6:' · ':8') 모두 IPv6 가 아니다
  assert.equal(L.serialAddressLike('1:2:3:4:5:6:a:8'), true);
  assert.equal(L.serialAddressLike('SVQ000\u00c9'), false);
  // 통째 일치(`eq` — 3자 미만은 이 길뿐) · 부분 문자열 표(`lows`) 둘 다 접은 글로 본다
  for (const [probe, host] of [['b\u00e9', 'https://b\u00e9'], ['bE\u0301', 'https://b\u00e9'], ['be', 'https://b\u00e9'], ['b\u00e9', 'https://be'],
    ['x\u00e9z', 'https://xez'], ['sn idrac-\u00e9.mgmt.example x', 'https://idrac-e.mgmt.example'], ['sn IDRAC-C2.MGMT.EXAMPL\u00c9 x', 'https://idrac-c2.mgmt.example']])
    assert.equal(await M.scopedSerialHostHit([probe], [{ id: 'q', host }]), true, `${JSON.stringify(probe)} ${host}`);
  for (const [probe, host] of [['bf', 'https://b\u00e9'], ['sn idrac-c2.mgmt.examplf x', 'https://idrac-c2.mgmt.example']])
    assert.equal(await M.scopedSerialHostHit([probe], [{ id: 'q', host }]), false, `${JSON.stringify(probe)} ${host}`);
});
