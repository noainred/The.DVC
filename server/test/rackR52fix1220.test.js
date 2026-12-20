// 랙 실장도 — 2026-12-20 52회차(51회차 수정분 반증) 수정의 회귀.
//   R52S-1(51회차 전부터) 허용 목록에 낱개로 넣은 점 닮은 글자 U+0701 · U+0702(시리아 — 양방향 AL)가 뒤 숫자를 화면에서 옮겨('10.<U+0701>20.30.71' → 보이기 '10.20.30.71܁')
//     가림 · 미리 채우기 · 집계를 비켜 갔다 · R52S-2(그 전부터) 결합 문자가 랙 칸에서 잘리거나 묻혀 '10.20.3<U+0307>0.71' · 'i<U+0307>drac-…' 이 눈에는 IP · 등록 주소인데 비켜 갔다 ·
//   R52W-1 = R52L-1(51회차 회귀) 51회차가 '빈 글리프' 로 뺀 가나 U+3095~30A0 · CJK 호환 한자(U+F900~)는 사용자 글꼴이 그린다 — 'いすゞ' · '龍仁' 이 말없이 공백으로 저장됐다.
//   → 허용 목록 근거를 글꼴 측정에서 **글꼴과 무관한 규칙**으로(`layout.js` 머리말 ① 블록 통째 ② 양방향 R · AL · AN 0 ③ 결합 문자는 NFC 뒤 남으면 지움 ④ NFC 가 밖으로 보내는 글자는 밖).
//   화면 몫(R52W-2 검색 · R52W-3 목록 읽기 · 미리 채우기)은 웹 시험(rackViewR52fix1220).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr52fix-'));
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
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OP_A = U('op-a', 'operator', ['vc-a']); const OP_ALL = U('op', 'operator');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const room = async (id, user = ADMIN) => (await call('GET /tools/rack/room/:id', { user, params: { id } })).body;
const hex = (cp) => `U+${cp.toString(16)}`;
const MARK = /\p{M}/u;

test('규칙 ②: 허용 목록에 양방향 R · AL · AN 글자가 없다 — 남은 글자는 모두 그 자리에 왼쪽→오른쪽으로 그려진다(글꼴과 무관) · 점 닮은 글자도', () => {
  // BMP 의 R · AL · AN 글자(유니코드 15.1 Bidi_Class — Python unicodedata 로 뽑은 52구간)는 모두 이 블록 안이거나 U+200F(서식 — 허용 목록 밖)다.
  //   그 블록 안의 허용 글자는 U+06F0(페르시아 숫자 0 — Bidi EN: 숫자는 앞의 강한 글자를 따라 L 로 그려진다 · R · AL 이 없으니 늘 L) 하나다.
  const RTL0 = [[0x590, 0x8ff], [0xfb1d, 0xfdff], [0xfe70, 0xfeff]];
  const inRtl = (cp) => cp !== 0x6f0 && RTL0.some(([a, b]) => cp >= a && cp <= b);
  const SCRIPT_RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}]/u;
  let n = 0;
  for (let cp = 0; cp < 0x10000; cp += 1) {
    if (L.unshownCp(cp)) continue;
    n += 1;
    const ch = String.fromCharCode(cp);
    assert.ok(!inRtl(cp), `양방향 블록 ${hex(cp)}`);
    assert.ok(!SCRIPT_RTL.test(ch) || cp === 0x6f0, `오른쪽→왼쪽 문자 체계 ${hex(cp)}`);   // U+06F0 페르시아 숫자 0 은 EN(숫자 — 앞 글자를 따라 L)
    assert.ok(!/[\p{M}\p{Zs}\p{Cn}]/u.test(ch), `결합 · 공백 · 미할당 ${hex(cp)}`);
    if (/\p{Cf}/u.test(ch)) assert.equal(L.seenText(`a${ch}b`), 'ab', `서식 글자는 눈이 지운다 ${hex(cp)}`);   // U+00AD 등 — 보이지 않는 글자(CTRL)가 먼저 지운다
  }
  assert.ok(n > 44000 && n < 46000, `허용 글자 수 ${n}`);
  for (const cp of [0x660, 0x701, 0x702]) assert.ok(L.unshownCp(cp), `R52S-1 ${hex(cp)} 는 밖`);
  for (const d of ['\u00B7', '\u2024', '\u2027', '\u2219', '\u22C5', '\u3002', '\u30FB', '\uFE52', '\uFF61', '\uFF65', '\u2E31', '\u2E33', '\uA4F8', '\u06F0']) assert.ok(!L.unshownCp(d.codePointAt(0)) && !inRtl(d.codePointAt(0)) && A.altSep(d), `점 닮은 글자 ${hex(d.codePointAt(0))}(53회차 — 옛 손 목록 · 이제 규칙 altSep)`);
});

test('규칙 ① ③ ④: 블록 통째 · NFC 결과가 허용 목록 안 · 결합 문자는 합쳐지면 합친 글자 · 남으면 지움', () => {
  for (let cp = 0; cp < 0x10000; cp += 1) {
    if (L.unshownCp(cp)) continue;
    for (const c of String.fromCharCode(cp).normalize('NFC')) assert.ok(!L.unshownCp(c.codePointAt(0)), `NFC(${hex(cp)}) 가 허용 목록 밖 ${hex(c.codePointAt(0))}`);
  }
  // R52W-1 = R52L-1: 가나 반복 부호 · 작은 가나 · 탁점(띄운 꼴) · 호환 한자 · 강희 부수 · 부수 보충 · 한자 구성 기술 · 주음 · 한자 획 · 가타카나 확장
  for (const ch of ['ゝ', 'ゞ', 'ゕ', 'ゖ', '゛', '゜', 'ゟ', '゠', '\uF9C4', '\uF9E1', '\uF90A', '\uF914', '\uF9EA', '\uFA0E', '\u2F47', '\u2E80', '\u2FF0', 'ㄅ', '\u31A0', '\u31C0', '\u31F0', '\u3190'])
    assert.ok(!L.unshownCp(ch.codePointAt(0)), hex(ch.codePointAt(0)));
  const cases = [
    ['いすゞ-db01', 'いすゞ-db01'], ['こゝろ-01', 'こゝろ-01'], ['\uF9C4仁 센터', '\u9F8D仁 센터'], ['\uF9E1 A-01', '\u674E A-01'], ['\uF90A浦 IDC', '\u91D1浦 IDC'], ['\u{2F800}\u{2F8A6} 01', '\u4E3D\u6148 01'], ['\uFA6C 01', '01'],
    ['\u2F47本 3F', '\u2F47本 3F'], ['\u30C6\u3099\u30FC\u30BF用 \u30CF\u309B', '\u30C7\u30FC\u30BF用 \u30CF\u309B'], ['Cafe\u0301', 'Caf\u00E9'], ['\u212B', '\u00C5'],
    ['10.\u070120.30.71', '10. 20.30.71'], ['10.20.3\u03070.71', '10.20.30.71'], ['i\u0307drac-c2.mgmt.example', 'idrac-c2.mgmt.example'], ['bmc SVC0\u03010003', 'bmc SVC00003'],
    ['10\u066020\u066030\u066040', '10 20 30 40'], ['R0\u03011', 'R01'], ['\u302A\u302B', ''], ['A\t\u0301', 'A'], ['A\u200B\u0301', 'A'], ['e\u200D\u0301x', 'ex'], ['\u1100\u0301\u1161', '\uAC00'], ['\u1100\u200B\u1161', '\uAC00'],
  ];
  for (const [x, want] of cases) {
    assert.equal(L.cleanText(x, 64), want, JSON.stringify(x));
    assert.equal(L.seenText(L.cleanText(x, 64)), want, `눈 ${JSON.stringify(x)}`);
  }
  // 그 전에 저장된 글(정리를 거치지 않은 옛 행)의 눈도 같은 글로 본다 — 조회 계정 판본 · 가림 · 키가 이 눈이다
  for (const [x, want] of cases) assert.equal(L.seenText(x).trim(), want.trim(), `옛 행 눈 ${JSON.stringify(x)}`);
  // 둘째 NFC 는 결합 문자를 만들지 않는다 — 분해하면 결합 문자가 없는 결합 문자는 0 자(합성이 결합 문자를 낳지 않는다) · 한 글자의 '첫 NFC → 결합 문자 지움 → 둘째 NFC' 도 0 자.
  //   그래서 눈의 마지막 표(`UNSHOWN` · 웹 `KEY_UNSHOWN`)의 \p{M} 은 눈에서는 쓰이지 않는다(표 · 사영 `unshownCp` 와 웹 대칭용 — 52회차 변이 W2 동치의 근거)
  const MK = /\p{M}/u; let made = 0; let bare = 0;
  for (let c = 0; c <= 0x10ffff; c += 1) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const ch = String.fromCodePoint(c);
    if (MK.test(ch)) { const d = ch.normalize('NFD'); if (d !== ch && ![...d].some((u) => MK.test(u))) bare += 1; }
    if (MK.test(ch.normalize('NFC').replace(/\p{M}/gu, '').normalize('NFC'))) made += 1;
  }
  assert.equal(bare, 0); assert.equal(made, 0);
  assert.equal(L.serialKeyOf('SVC0\u03010003'), L.serialKeyOf('SVC00003'));
  assert.equal(L.serialKeyOf('\uF9C4'), L.serialKeyOf('\u9F8D'));
});

test('눈 불변식 — 두 번 보아도 같다 · 정리한 글 = 눈 · 시리얼 키 · 가림 사영(NFC 가 끼는 글자 무작위)', () => {
  const POOL = ['A', 'Z', 'e', 'i', '0', '1', '.', ' ', '\t', '\n', '\u0301', '\u0307', '\u0338', '\u3099', '\u309A', '\u302A', '\u200B', '\u200D', '\uFE0F', 'テ', 'か', 'ゝ',
    '\u1100', '\u1161', '\u11A8', '\uAC00', '\uF9C4', '\uFA6C', '\u{2F800}', '\u{2F8A6}', '\u212B', '\u2126', '\u037E', '\u0958', '\u0F73', '\u0344', '\u0701', '\u0660', '\u06F0', 'ｓ', '\u3000', '\u{1F600}', '\uD800', '가'];
  let seed = 52;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  for (let i = 0; i < 30000; i += 1) {
    let x = ''; const n = 1 + rnd(14);
    for (let j = 0; j < n; j += 1) x += POOL[rnd(POOL.length)];
    const tag = JSON.stringify(x);
    const s = L.seenText(x);
    assert.equal(L.seenText(s), s, `눈 두 번 ${tag}`);
    assert.ok(!MARK.test(s) && s === s.normalize('NFC'), `눈에 결합 문자 · NFC 아님 ${tag}`);
    const c = L.cleanText(x, 64);
    assert.equal(L.seenText(c), c, `정리한 글의 눈 ${tag}`);
    assert.equal(L.cleanText(c, 64), c, `정리 두 번 ${tag}`);
    assert.equal(L.serialKeyOf(c), L.serialKeyOf(x), `키 ${tag}`);
    assert.equal(T.tagKeyLength(M.cleanTag(x)), T.tagKeyLength(c), `가림 사영 길이 ${tag}`);
  }
});

test('R52S-1 · R52S-2 · R52W-1: 실제 라우트 — 새 입력은 눈과 같은 글로 저장 · 옛 행도 조회 계정에 같은 눈 · 가림 · 집계 · 이름 쌍둥이', async () => {
  registry.importServers([
    { id: 'c2', name: 'i\u0307drac-c2.mgmt.example', host: 'https://idrac-c2.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVQ0002', vcenterId: 'vc-a' },
    { id: 'c3', name: 'srv-c3', host: 'https://bmc-c3.oob.example', username: 'root', password: 'x', serviceTag: 'SVC00003', vcenterId: 'vc-a' },
    { id: 'k1', name: 'いすゞ-db01', host: 'https://bmc-k1.oob.example', username: 'root', password: 'x', serviceTag: 'JPA0001', vcenterId: 'vc-a' },
  ]);
  const s = (await op({ op: 'site.add', corpId: 'kr', name: '\uF9C4仁 센터' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: s, name: 'いすゞ 전산실' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: '\uF9E1 A-01', heightU: 42 } });
  assert.equal(k.statusCode, 200, JSON.stringify(k.body));
  let rev = k.body.rev;
  // 이름 쌍둥이: 저장된 '李 A-01' 옆에 결합 문자 · 정준 동치로만 다른 이름은 같은 이름(409)
  for (const twin of ['\u674E A-01', '\u674E\u0301 A-01']) {
    const t = await op({ op: 'rack.add', roomId: rid, rev, rack: { name: twin, heightU: 42 } });
    assert.equal(t.statusCode, 409, `${JSON.stringify(twin)} ${JSON.stringify(t.body)}`);
  }
  let v = await room(rid);
  assert.equal(v.site.name, '\u9F8D仁 센터'); assert.equal(v.room.name, 'いすゞ 전산실'); assert.equal(v.racks[0].name, '\u674E A-01');
  const u = v.unplaced.find((x) => x.serviceTag === 'JPA0001');
  assert.equal(u.name, 'いすゞ-db01');
  const LABELS = [['b1', '10.\u070120.30.71'], ['c1', '10.20.3\u03070.71'], ['c2', 'i\u0307drac-c2.mgmt.example'], ['c3', 'bmc SVC0\u03010003'], ['k1', u.name],
    ['n1', '\u30C6\u3099\u30FC\u30BF用 \u30CF\u309B'], ['a0', '10\u066020\u066030\u066040']];
  const ids = {};
  for (const [i, [id, label]] of LABELS.entries()) {
    const p = await op({ op: 'place.add', rackId: k.body.id, rev, place: { face: 'full', uStart: i + 1, uSize: 1, kind: 'other', label } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev; ids[id] = p.body.id;
  }
  v = await room(rid);
  const lab = (view, id) => view.places.find((p) => p.id === ids[id]).label;
  assert.deepEqual(LABELS.map(([id]) => lab(v, id)), ['10. 20.30.71', '10.20.30.71', 'idrac-c2.mgmt.example', 'bmc SVC00003', 'いすゞ-db01', '\u30C7\u30FC\u30BF用 \u30CF\u309B', '10 20 30 40']);
  const expectMasked = (view, who) => {
    assert.ok(!/10\.20\.30\.71/.test(lab(view, 'c1')), `${who} c1 ${lab(view, 'c1')}`);
    assert.ok(!/idrac-c2/i.test(lab(view, 'c2')), `${who} c2 ${lab(view, 'c2')}`);
    if (who.endsWith('op-a')) assert.ok(!/SVC0+3/i.test(lab(view, 'c3')), `${who} c3 ${lab(view, 'c3')}`);   // 태그는 시리얼을 가리는 판본(범위 계정)에서만
    else assert.equal(lab(view, 'c3'), 'bmc SVC00003', `${who} c3 — 전체 범위 계정은 시리얼을 본다`);
    assert.equal(lab(view, 'k1'), 'いすゞ-db01', `${who} k1`);
    assert.equal(lab(view, 'b1'), '10. 20.30.71', `${who} b1 — 띄운 IP(집계가 센다)`);
  };
  for (const user of [OP_ALL, OP_A]) expectMasked(await room(rid, user), user.username);
  // 옛 행(52회차 전 정리를 거쳐 그대로 남은 결합 문자 · 시리아 점 · 호환 한자) — 조회 계정은 같은 눈으로 보고 가린다 · 관리자 원문과 눈에 같은 글
  const d = await R.openRackDb();
  const raw = { b1: '10.\u070120.30.71', c1: '10.20.3\u03070.71', c2: 'i\u0307drac-c2.mgmt.example', c3: 'bmc SVC0\u03010003', k1: 'いすゞ-db01' };
  for (const [id, label] of Object.entries(raw)) d.prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(label, ids[id]);
  d.prepare('UPDATE rack_rack SET name = ? WHERE id = ?').run('\uF9E1 A-01', k.body.id);
  await R._resyncForTest();
  for (const user of [OP_ALL, OP_A]) {
    const w = await room(rid, user);
    expectMasked(w, `옛 행 ${user.username}`);
    assert.equal(w.racks[0].name, '\u674E A-01', `옛 행 ${user.username} 랙 이름(정준 동치)`);
  }
  const census = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  const f = census.fields.label;
  assert.ok(f.addr >= 2 && f.tag >= 1 && f.altIp >= 2, `집계 ${JSON.stringify(f)} — c1 · c2 주소 · c3 태그 · b1 · a0 띄운 IP`);
  const hit = (t) => census.samples.find((x) => x.text === t)?.hits || [];
  assert.deepEqual(hit(raw.b1), ['altIp']); assert.deepEqual(hit(raw.c1), ['addr']); assert.deepEqual(hit(raw.c2), ['addr']); assert.deepEqual(hit(raw.c3), ['tag']);
  assert.deepEqual(hit('10 20 30 40'), ['altIp']);
});

test('판 번호: 52회차 눈으로 키 · 색인을 다시 만든다(seenKeys · placeKeys 5 — 53회차에 6)', async () => {
  assert.ok(R.RACK_META_VERSIONS.seenKeys >= 5 && R.RACK_META_VERSIONS.placeKeys >= 5, JSON.stringify(R.RACK_META_VERSIONS));   // 53회차 결합 문자 연속 상한으로 6(정확한 값은 rackR53fix1220)
  const d = await R.openRackDb();
  assert.equal(d.prepare("SELECT v FROM rack_meta WHERE k = 'seenKeys'").get().v, R.RACK_META_VERSIONS.seenKeys);
  assert.equal(d.prepare("SELECT v FROM rack_meta WHERE k = 'placeKeys'").get().v, R.RACK_META_VERSIONS.placeKeys);
});
