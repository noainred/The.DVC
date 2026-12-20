// 랙 실장도 — 2026-12-20 51회차(50회차 수정분 반증) 수정의 회귀.
//   R51S-1 손으로 고른 빈 글리프 목록 밖 글자(U+FFFC · U+16910 · U+13441/13442)가 미리 채우기 · 태그 가림 · 집계를 비켜 갔다(11-26 부터 — 49 · 50회차에 이어 셋째) ·
//   R51S-2 = R51W-1(50회차 회귀) 정리는 빈 글리프를 공백으로 저장하는데 시리얼 키는 그 글자를 남겨 등록부 태그와 갈렸다(잇지 않음 · 미배치 · 다시 놓으면 409) →
//     **글자 허용 목록 하나로 재설계**(`layout.js SHOWN_SRC` — 정리 · 눈 · 시리얼 키 · 가림 사영 · 집계 · 재료 정리가 같은 판정 · 웹 사본은 rackViewR51fix1220 이 대조) ·
//   R51L-1 = R51W-3(11-24 부터) 미리 보기 뒤 랙 종류가 지워지면 되돌리기가 대조를 지나 미리 보기와 다른 결과를 만들었다 → 판 상세 `restoreTypes` · 되돌리기 `expectTypes` ·
//   R51L-2(1차부터) 추가 시리얼을 정리 앞에서 나눠 전각 쉼표 · 전각 빗금 · 빈 글리프로 이은 두 시리얼이 키 하나가 됐다 → 정리한 뒤 나눈다.
//   화면 몫(R51W-2 목록 읽기 · 미리 채우기 · 검색 키 · 되돌리기 배선)은 웹 시험(rackViewR51fix1220).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr51fix-'));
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
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OP_A = U('op-a', 'operator', ['vc-a']); const OP_ALL = U('op', 'operator');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
// 등록부 태그에 허용 목록 밖 글자가 든 꼴(사람이 붙여 넣은 값 · 장비가 답한 값) — 50회차 목록의 글자와 그 목록 밖 글자
const GLYPH_TAGS = [['s-z1', 'SVZ\u28000001'], ['s-y2', 'SVY\uFFFC0002'], ['s-u3', 'SVU\u{16910}0003'], ['s-t4', 'SVT\u{13441}0004'], ['s-e5', 'SVE\u{1F600}0005']];
registry.importServers([
  ...GLYPH_TAGS.map(([id, serviceTag]) => ({ id, name: `srv-${id}`, host: `https://idrac-${id}.mgmt.example`, username: 'root', password: 'x', serviceTag, vcenterId: 'vc-a' })),
  { id: 's-p6', name: 'srv-p6', host: 'https://idrac-p6.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVP0006', vcenterId: 'vc-a' },
]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const room = async (id, user = ADMIN) => (await call('GET /tools/rack/room/:id', { user, params: { id } })).body;
function restart() { R._dropMaskMemoryForTest(); R._closeForTest(); M._dropIndexForTest(); M._resetAbsorbForTest(); }

// ── 허용 목록의 독립 표(코드의 정규식 글자열을 옮기지 않고 수로 다시 적는다) ──
//   52회차에 고쳤다(rackR52fix1220): 가나 · 주음 · 한자 획 · 부수 · 강희 부수 · 한자 구성 기술 · CJK 호환 한자는 블록 통째(NFC 가 아스트랄로 보내는 7자 제외) ·
//   양방향 R · AL · AN 낱개(U+0660 · U+0701 · U+0702)는 뺐다 · 결합 문자(M)는 글자가 아니다(NFC 로 합친 뒤 남으면 지운다).
const RANGES = [[0x20, 0x7e], [0xa0, 0x52f], [0x1100, 0x11ff], [0x1e00, 0x1fff], [0x2010, 0x2027], [0x2030, 0x205e], [0x2070, 0x209f], [0x20a0, 0x20c0], [0x2100, 0x218b],
  [0x2190, 0x23ff], [0x2460, 0x27bf], [0x2e80, 0x2fff], [0x3000, 0x31ff], [0x3200, 0x4dbf], [0x4e00, 0x9fff], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xff01, 0xffee]];
const SINGLES = [0x6f0, 0x2e31, 0x2e33, 0xa4f8, 0xfe52];
const NFC_OUT = [0xfa6c, 0xfacf, 0xfad0, 0xfad1, 0xfad5, 0xfad6, 0xfad7];   // NFC 가 아스트랄 한자로 보낸다(허용 목록 밖)
const ZS_CN = /[\p{Zs}\p{Cn}\p{M}]/u;
const shownOracle = (cp) => (RANGES.some(([a, b]) => cp >= a && cp <= b) || SINGLES.includes(cp)) && !NFC_OUT.includes(cp) && !ZS_CN.test(String.fromCodePoint(cp));
const CTRL = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const CTRL_SPACE = /[\t\n\v\f\r\u0085\u2028\u2029]/u;
const hex = (cp) => `U+${cp.toString(16)}`;
// 'SVZ' + ch + '0001' 의 정리 결과(52회차 독립 판정): 결합 문자는 'Z' 와 NFC 로 합쳐지면 합친 글자 · 아니면 지움 · 그 밖은 NFC 한 글자마다 결합 문자 지움 · 허용 목록 밖은 공백.
const MARK = /\p{M}/u;
const eyeOracle = (ch) => {
  if (MARK.test(ch)) { const z = `Z${ch}`.normalize('NFC'); return z.length === 1 ? `SV${z}0001` : 'SVZ0001'; }
  const w = L.foldWidth(ch).normalize('NFC');
  return `SVZ${[...w].map((c) => (MARK.test(c) ? '' : shownOracle(c.codePointAt(0)) ? c : ' ')).join('')}0001`;
};

test('재설계 ①: 허용 목록 판정(`unshownCp` · `UNSHOWN`) = 독립 표 — 전 코드 포인트 · 측정한 빈 글리프는 밖 · 점 닮은 글자와 흔한 글자는 안', () => {
  const one = new RegExp(L.UNSHOWN.source, 'u');
  let shown = 0;
  for (let cp = 0; cp <= 0x10ffff; cp += 1) {
    const want = !shownOracle(cp);
    assert.equal(L.unshownCp(cp), want, hex(cp));
    if (cp < 0xd800 || cp > 0xdfff) assert.equal(one.test(String.fromCodePoint(cp)), want, `정규식 ${hex(cp)}`);
    if (!want) shown += 1;
  }
  assert.ok(shown > 40000 && shown < 50000, `허용 글자 수 ${shown}`);
  // 50 · 51회차 S 축이 잰 빈 글리프(점자 빈칸 · 악보 빈 머리 · 키탄 채움 · 개체 대체 · 바뭄 · 이집트 빈칸 · 사용자 영역 · 이모지) · 결합 탁점 U+3099(M) · NFC 가 아스트랄로 보내는 U+FAD7
  //   (52회차 정정: 가나 U+3095 · U+309B · U+30A0 · 호환 한자 U+F9EA 는 컨테이너 대체 글꼴이 비워 그린 것 — 허용 목록 안이다)
  for (const cp of [0x2800, 0x1d159, 0x16fe4, 0xfffc, 0x16910, 0x13441, 0x13442, 0x3099, 0xfad7, 0x2f800, 0x1d9ff, 0xe000, 0x1f600, 0xfe0f, 0x3ad00, 0x301, 0x660, 0x701, 0x702])
    assert.ok(L.unshownCp(cp), hex(cp));
  // 53회차: 손 목록 `DOT_LIKE` 는 규칙(`altSep`)으로 바뀌었다 — 옛 목록의 글자는 허용 목록 안이고 여전히 구분자다
  for (const d of ['\u00B7', '\u2024', '\u2027', '\u2219', '\u22C5', '\u3002', '\u30FB', '\uFE52', '\uFF61', '\uFF65', '\u2E31', '\u2E33', '\uA4F8', '\u06F0']) assert.ok(!L.unshownCp(d.codePointAt(0)) && A.altSep(d), `점 닮은 글자 ${hex(d.codePointAt(0))} 는 허용 목록 안(집계 · 미리 채우기가 구분자로 본다)`);
  for (const ch of ['A', 'z', '0', '가', '힣', 'ㄱ', '中', 'ア', 'あ', 'é', 'Ж', 'Ω', 'ἀ', '—', '·', '…', '①', '℃', '㎾', '→', '★', '✓', '㈜', '¥', '€', 'ｱ', 'ゞ', '龍', '⽇', 'ㄅ'])
    assert.ok(!L.unshownCp(ch.codePointAt(0)), `${ch} ${hex(ch.codePointAt(0))}`);
  // 가림 사영은 그 전에 기록된 재료(허용 목록 밖 글자가 낀 태그 — 51회차 전 `cleanTag` 가 남긴 꼴 · 시리얼 기록)도 그 글자를 구분자로 본다
  for (const g of ['\u2800', '\u{16910}', '\uFFFC', '\u{1F600}', '\u{13441}']) {
    const ix = T.tagIndexOf([`SVW${g}0007`]);
    for (const t of ['bmc SVW 0007', 'bmc SVW0007', `bmc SVW${g}0007`]) assert.match(T.stripTags(t, ix), /•••/, `${hex(g.codePointAt(0))} ${JSON.stringify(t)}`);
    assert.equal(T.tagKeyLength(`SVW${g}0007`), 7, hex(g.codePointAt(0)));
  }
});

test('재설계 ②: 정리 · 눈 · 시리얼 키 · 가림 사영 불변식 — 전 코드 포인트(시리얼 사이에 끼워) + 무작위 글', () => {
  const check = (x, tag) => {
    const c = L.cleanText(x, 64);
    assert.equal(L.seenText(c), c, `눈(정리한 글) ${tag}`);
    assert.equal(L.cleanText(c, 64), c, `정리 두 번 ${tag}`);
    assert.equal(L.serialKeyOf(c), L.serialKeyOf(x), `키 ${tag} ${JSON.stringify(c)}`);   // R51S-2 — 저장한 시리얼과 원문(등록부 태그)이 같은 키
    assert.equal(T.tagKeyLength(M.cleanTag(x)), T.tagKeyLength(c), `가림 사영 길이 ${tag}`);
    return c;
  };
  for (let cp = 0; cp <= 0x10ffff; cp += 1) {
    const ch = String.fromCodePoint(cp);
    const c = check(`SVZ${ch}0001`, hex(cp));
    const want = CTRL_SPACE.test(ch) ? 'SVZ 0001' : CTRL.test(ch) ? 'SVZ0001' : eyeOracle(ch);
    assert.equal(c, want, hex(cp));
    if (c === 'SVZ 0001' || c === 'SVZ0001') assert.equal(L.serialKeyOf(`SVZ${ch}0001`), 'svz0001', hex(cp));
  }
  const POOL = ['A', 'z', '0', '9', ' ', '-', '.', ':', '_', ',', '/', '\u0301', '\u302a', '\u3099', '\u200b', '\u200d', '\t', '\n', '\u00a0', '\u2800', '\u{1F600}', '\uFE0F', '\uFFFC',
    '\u{16910}', '\u{13441}', '가', '\u1100', '\u1161', 'ｓ', '\u3000', '·', '\uD800', '\uDC00', 'é', '\u{1D159}', '\uE000', '\uFFFF', '\u0660', 'Ｓ', '\u3164',
    'テ', '\u309a', '\uF9C4', '\u0701', '\u11a8', 'e', '\u0307'];
  let seed = 51;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  for (let i = 0; i < 20000; i += 1) {
    let x = ''; const n = 1 + rnd(20);
    for (let j = 0; j < n; j += 1) x += POOL[rnd(POOL.length)];
    check(x, JSON.stringify(x));
  }
});

let rid; let rackId; let rev;
test('R51S-2 = R51W-1: 등록부 태그에 허용 목록 밖 글자가 들어도 화면이 채운 그대로 놓으면 잇는다 · 미배치에서 빠진다 · 같은 태그를 또 놓으면 409', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'A1', heightU: 48 } }); rackId = k.body.id; rev = k.body.rev;
  let v = await room(rid);
  const mine = v.unplaced.filter((u) => GLYPH_TAGS.some(([id]) => u.name === `srv-${id}`));
  assert.equal(mine.length, GLYPH_TAGS.length, JSON.stringify(v.unplaced.map((u) => u.name)));
  for (const u of mine) assert.ok(!/[^\x20-\x7e]/.test(u.serviceTag), `미배치 태그는 같은 눈으로(허용 목록 밖은 공백): ${JSON.stringify(u.serviceTag)}`);
  let u0 = 1;
  for (const u of mine) {
    // 화면(RackTool.jsx '놓기')이 채우는 값 그대로: serial = u.serviceTag
    const r = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: u0, uSize: 1, kind: 'server', label: u.name, model: '', serial: u.serviceTag, extraSerials: '', note: '' } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body)); rev = r.body.rev; u0 += 1;
  }
  v = await room(rid);
  for (const [id] of GLYPH_TAGS) {
    const p = v.places.find((x) => x.label === `srv-${id}`);
    assert.equal(p.linkState, 'linked', `${id}: ${JSON.stringify(p.serial)} → ${p.linkState}`);
  }
  assert.ok(!v.unplaced.some((u) => GLYPH_TAGS.some(([id]) => u.name === `srv-${id}`)), '미배치에서 빠진다');
  for (const [i, raw] of GLYPH_TAGS.map(([, t]) => t).entries()) {
    for (const again of [raw, L.cleanText(raw, 64), raw.replace(/[^\x20-\x7e]+/gu, '')]) {
      const r = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 40 + i, uSize: 1, kind: 'server', label: 'again', serial: again } });
      assert.equal(r.statusCode, 409, `${JSON.stringify(again)}: ${JSON.stringify(r.body)}`); assert.equal(r.body.code, 'serialDup');
    }
  }
});

test('R51S-2: 그 전에 저장된 시리얼(허용 목록 밖 글자가 낀 꼴 · 옛 키)도 판 번호를 올려 열 때 다시 만든다 — 잇는다 · 시리얼 기록에 새 키', async () => {
  assert.ok(R.RACK_META_VERSIONS.placeKeys >= 4 && R.RACK_META_VERSIONS.seenKeys >= 4, JSON.stringify(R.RACK_META_VERSIONS));
  registry.importServers([{ id: 's-o7', name: 'srv-o7', host: 'https://idrac-o7.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVO0007', vcenterId: 'vc-a' }], 'merge');
  const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 20, uSize: 1, kind: 'server', label: 'old-o7', serial: 'TMPO0007' } });
  assert.equal(p.statusCode, 200); rev = p.body.rev;
  const d = await R.openRackDb();
  d.prepare('UPDATE rack_place SET serial = ?, serial_key = ? WHERE id = ?').run('SVO\uFFFC0007', 'svo\uFFFC0007', p.body.id);   // 51회차 전 판이 저장한 값 · 옛 키
  d.prepare("UPDATE rack_meta SET v = 3 WHERE k = 'placeKeys'").run();
  d.prepare("UPDATE rack_meta SET v = 3 WHERE k = 'seenKeys'").run();
  restart();
  const d2 = await R.openRackDb();
  assert.equal(d2.prepare("SELECT v FROM rack_meta WHERE k = 'placeKeys'").get().v, R.RACK_META_VERSIONS.placeKeys);
  assert.equal(d2.prepare("SELECT v FROM rack_meta WHERE k = 'seenKeys'").get().v, R.RACK_META_VERSIONS.seenKeys);
  assert.equal(d2.prepare('SELECT serial_key FROM rack_place WHERE id = ?').get(p.body.id).serial_key, 'svo0007');
  assert.ok(d2.prepare("SELECT 1 FROM rack_serial_seen WHERE corp_id = 'kr' AND key = 'svo0007'").get(), '시리얼 기록에 새 키');
  const v = await room(rid);
  assert.equal(v.places.find((x) => x.id === p.body.id).linkState, 'linked');
  rev = v.rev ?? v.room.rev;
});

test('R51S-1: 허용 목록 밖 글자로 띄운 태그 · IP(새 글은 공백으로 저장 · 그 전 글은 같은 눈) — 조회 계정 가림 · 집계 · 이름 쌍둥이', async () => {
  const OLD = ['bmc SVP\uFFFC0006', 'bmc SVP\u{16910}0006', 'bmc SVP\u{13441}0006', 'bmc SVP\u{1F600}0006', 'old 10.20\uFFFC.30.71', 'old 10\u{13442}.20.30.72'];
  const ids = [];
  for (const [i] of OLD.entries()) {
    const r = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 32 + i, uSize: 1, kind: 'other', label: `t${i}` } });
    assert.equal(r.statusCode, 200, JSON.stringify(r.body)); rev = r.body.rev; ids.push(r.body.id);
  }
  const db = await R.openRackDb();
  OLD.forEach((t, i) => db.prepare('UPDATE rack_place SET label = ?, model = ? WHERE id = ?').run(t, t, ids[i]));   // 그 전에 저장된 꼴 — 정리를 거치지 않은 글
  await R._resyncForTest();
  const a = (await room(rid, OP_A)).places;
  for (const [i, id] of ids.slice(0, 4).entries()) {
    const p = a.find((x) => x.id === id);
    for (const t of [p.label, p.model]) { assert.ok(!/SVP|0006/.test(t), `op-a: ${JSON.stringify(OLD[i])} → ${JSON.stringify(t)}`); assert.match(t, /•••/); }
  }
  const all = (await room(rid, OP_ALL)).places;
  assert.deepEqual(ids.map((id) => all.find((x) => x.id === id).label), ['bmc SVP 0006', 'bmc SVP 0006', 'bmc SVP 0006', 'bmc SVP 0006', 'old 10.20 .30.71', 'old 10 .20.30.72'], '조회 계정에는 같은 눈으로 본 글');
  // 새로 적는 글은 공백으로 저장(R51S-1 — 손으로 고른 목록 밖 글자도)
  const n = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 38, uSize: 1, kind: 'other', label: 'new SVP\uFFFC0006 \u{16910}x' } });
  assert.equal(n.statusCode, 200); rev = n.body.rev;
  assert.equal((await room(rid)).places.find((x) => x.id === n.body.id).label, 'new SVP 0006  x');
  const c = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  // 집계는 같은 눈으로 본 글을 한 번만 센다(같은 법인 · 같은 칸 — 태그 꼴 넷은 'bmc SVP 0006' 하나로)
  for (const t of OLD.slice(0, 4)) assert.ok(c.samples.some((x) => L.seenText(x.text) === L.seenText(t) && x.hits.includes('tag')), `집계 태그: ${JSON.stringify(t)}`);
  for (const t of OLD.slice(4)) assert.ok(c.samples.some((x) => x.text === t && x.hits.includes('altIp')), `집계 띄운 IP: ${JSON.stringify(t)}`);
  // 이름 쌍둥이 — 그 전에 저장된 'Q<U+FFFC>01' 과 새로 적는 'Q 01' 은 같은 이름
  const k2 = await op({ op: 'rack.add', roomId: rid, rev, rack: { name: 'tmpQ', heightU: 42 } }); assert.equal(k2.statusCode, 200); rev = k2.body.rev;
  db.prepare('UPDATE rack_rack SET name = ? WHERE id = ?').run('Q\uFFFC01', k2.body.id);
  await R._resyncForTest();
  assert.equal((await op({ op: 'rack.add', roomId: rid, rev, rack: { name: 'Q 01', heightU: 42 } })).statusCode, 409);
});

test('R51L-2: 추가 시리얼은 정리한 뒤 나눈다 — 전각 쉼표 · 전각 빗금 · 허용 목록 밖 글자로 이은 두 시리얼은 둘 · 다른 장비가 그중 하나를 쓰면 409', async () => {
  // 순수 판정 — 정리가 나누는 글자(공백 · ',' · '/')로 바꾸는 글자는 모두 둘로 나눈다(전 코드 포인트)
  let splitters = 0;
  for (let cp = 0; cp <= 0x10ffff; cp += 1) {
    const ch = String.fromCodePoint(cp);
    const c = L.cleanText(`AA1${ch}BB2`, 64);
    const out = L.cleanPlaceInput({ extraSerials: `AA1${ch}BB2` }, { partial: true }).value;
    if (/^AA1[ ,/]BB2$/.test(c)) { splitters += 1; assert.deepEqual(out.extraSerials, ['AA1', 'BB2'], hex(cp)); }
    else assert.deepEqual(out.extraSerials, [c], hex(cp));
    for (const x of out.extraSerials) assert.ok(!/[\s,/]/.test(x), `저장된 추가 시리얼에 나누는 글자가 없다 ${hex(cp)}`);
  }
  assert.ok(splitters > 1000, `${splitters}`);
  assert.deepEqual(L.cleanPlaceInput({ extraSerials: ['EXB0001／EXB0002', 'EXB0003，EXB0004'] }, { partial: true }).value.extraSerials, ['EXB0001', 'EXB0002', 'EXB0003', 'EXB0004'], '배열 입력도');
  // 라우트 — 둘로 저장되고 겹침 검사가 그중 하나를 본다
  const a = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 25, uSize: 1, kind: 'storage', label: 'chassis', serial: 'CHS0001', extraSerials: 'EXA0001，EXA0002／EXA0003\u2800EXA0004' } });
  assert.equal(a.statusCode, 200, JSON.stringify(a.body)); rev = a.body.rev;
  assert.deepEqual((await room(rid)).places.find((x) => x.id === a.body.id).extraSerials, ['EXA0001', 'EXA0002', 'EXA0003', 'EXA0004']);
  for (const [i, s] of ['EXA0002', 'EXA0003', 'EXA0004', 'exa-0004'].entries()) {
    const r = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 26 + i, uSize: 1, kind: 'server', label: `dup${i}`, serial: s } });
    assert.equal(r.statusCode, 409, `${s}: ${JSON.stringify(r.body)}`); assert.equal(r.body.code, 'serialDup');
  }
  // 주소 판정은 나누기 전 낱말로(6회차 D4 — 'https://…' 가 '/' 로 쪼개져 비켜 가지 않게) — 전각 빗금으로 이은 주소도
  assert.equal(L.cleanPlaceInput({ extraSerials: 'https:／／bmc.example／ui' }, { partial: true }).error !== undefined, true);
  assert.equal(L.cleanPlaceInput({ extraSerials: 'X1，10.20.30.71' }, { partial: true }).error !== undefined, true);
});

test('R51L-1 순수: 없어진 랙 종류 표지는 정렬 · 겹침 없음 · 종류 없는 랙(직접 높이)은 넣지 않는다 — 판 안 랙 순서와 무관한 값', async () => {
  const V = await import(`${S}/rack/versions.js`);
  const snap = { racks: [{ typeId: 'tb' }, { typeId: '' }, { typeId: 'ta' }, { typeId: 'tb' }, { typeId: 'tc' }] };
  assert.equal(V.missingTypesSig(snap, (id) => id === 'tc'), 'ta,tb');
  assert.equal(V.missingTypesSig({ racks: [...snap.racks].reverse() }, (id) => id === 'tc'), 'ta,tb');
  assert.equal(V.missingTypesSig(snap, () => true), '');
  assert.equal(V.missingTypesSig(null, () => false), '');
});

test('R51L-1 = R51W-3: 미리 보기 뒤 랙 종류가 지워지면 되돌리기는 409(why types) · 다시 읽은 미리 보기의 restoreTypes 로는 되돌린다 · 관리자 판본에만', async () => {
  const t = await op({ op: 'type.add', name: 'T-51', heightU: 42 }); assert.equal(t.statusCode, 200, JSON.stringify(t.body));
  let v = await room(rid);
  const rk = await op({ op: 'rack.add', roomId: rid, rev: v.room.rev, rack: { name: 'K51', typeId: t.body.id } });
  assert.equal(rk.statusCode, 200, JSON.stringify(rk.body));
  const list = async () => (await call('GET /tools/rack/versions', { user: ADMIN, query: { corp: 'kr' } })).body;
  const detail = async (vid, user = ADMIN) => (await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(vid) }, query: { corp: 'kr' } })).body;
  const target = (await list()).latestId;   // K51 이 종류 T-51 을 쓰는 판
  v = await room(rid);
  assert.equal((await op({ op: 'rack.update', id: rk.body.id, rev: v.room.rev, rack: { typeId: '', heightU: 42 } })).statusCode, 200);
  const d1 = await detail(target);
  assert.equal(d1.restoreTypes, '', '그때 판이 쓰는 종류가 모두 있다');
  assert.ok(d1.restore.items.some((it) => it.type === 'rack' && it.name === 'K51' && (it.fields || []).includes('typeId')), JSON.stringify(d1.restore));
  for (const user of [OP_ALL, OP_A]) assert.ok(!('restoreTypes' in await detail(target, user)), `${user.username}: 관리자 판본에만`);
  assert.equal((await op({ op: 'type.remove', id: t.body.id })).statusCode, 200);
  const stale = await op({ op: 'version.restore', corpId: 'kr', versionId: target, expectLatestId: d1.restoreBase, expectTypes: d1.restoreTypes });
  assert.equal(stale.statusCode, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.code, 'versionConflict'); assert.equal(stale.body.why, 'types');
  const d2 = await detail(target);
  assert.equal(d2.restoreBase, d1.restoreBase, '판은 그대로(종류 지우기는 판을 만들지 않는다)');
  assert.equal(d2.restoreTypes, t.body.id, '지금 없는 종류');
  assert.ok(!d2.restore.items.some((it) => it.type === 'rack' && it.name === 'K51'), '다시 읽은 미리 보기 — 랙 종류는 바뀌지 않는다(직접 높이로 되돌린다)');
  const ok = await op({ op: 'version.restore', corpId: 'kr', versionId: target, expectLatestId: d2.restoreBase, expectTypes: d2.restoreTypes });
  assert.equal(ok.statusCode, 200, JSON.stringify(ok.body));
  v = await room(rid);
  assert.deepEqual((({ typeId, heightU }) => ({ typeId, heightU }))(v.racks.find((x) => x.id === rk.body.id)), { typeId: '', heightU: 42 }, '미리 보기와 같은 결과');
  // 글자가 아닌 expectTypes(옛 화면 · 직접 호출)는 최신 판 번호 대조만(타협 — rack.md 51회차) · 너무 긴 글은 잘라 대조한다(어긋나면 409)
  const d3 = await detail(target);
  const long = await op({ op: 'version.restore', corpId: 'kr', versionId: target, expectLatestId: d3.restoreBase, expectTypes: 'x'.repeat(70000) });
  assert.equal(long.statusCode, 409); assert.equal(long.body.why, 'types');
});
