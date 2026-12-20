// 랙 실장도 — 2026-12-20 55회차(54회차 수정분 반증) 수정의 회귀.
//   R55S-1(집계를 넣을 때부터 · 11-27): 지금 가림이 **일부만** 바꾼 글('10.20.30.93 / 10 20 30 94')을 집계가 주소(addr)로만 세어, 가린 뒤 남아 원문으로 나가는
//     띄운 IP · 등록 주소 첫 마디를 '넓히면' 칸에 세지 않았다 → 가린 뒤 글(가림 표지로 자른 나머지)에 첫 마디 · 구분자를 바꾼 IPv4 를 다시 본다.
//   R55S-2 = R55L-2(54회차 수정이 만듦): 옛 눈 기록의 지금 눈 꼴(`withCurrentEye`)이 주소 재료 관문(`HOST_BODY_HAS_ADDR`)을 건너뛰어
//     'https://ไทย' → 'https://' 같은 자리표시 바늘이 됐다(조회 계정의 URL 머리 · '랙 1-2' 가림 · 전체 범위 관리자의 시리얼 '1-2' 400) → 지금 재료와 같은 관문(`currentEyeHost`).
//   R55L-1(그 전부터 · 53회차가 두 배로): `lowSameLen` 비 ASCII 갈래 · `matchFold` 가 글자마다 `+=` 로 이어 사슬 문자열이 세대 색인(주소 집합)에 상주 —
//     255자 한글 등록 주소 하나에 약 13KB(평평한 글의 25배) → 조각을 모아 한 번에 잇는다(돌려주는 글은 같다 — 무작위 대조).
//   55회차 관찰: 결합 문자 연속 자르기 식의 뒤 보기를 첫 결합 문자에서만(결과 같음 — 무작위 대조) · 이름 통째 판정의 포트 5자리 · 앞 공백 + 마디 안 빈칸.
//   화면 몫(R55W-1 · R55W-2 · R55W-3)은 웹 시험(rackViewR55fix1220).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import v8 from 'node:v8';
import vm from 'node:vm';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr55fix-'));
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
const RN = await import(`${S}/util/ruleName.js`);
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
registry.importServers([{ id: 'n2', name: 'srv-n2', host: 'https://idrac-n2.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVN0002', vcenterId: 'vc-a' }]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });
const room = async (id, user = ADMIN) => (await call('GET /tools/rack/room/:id', { user, params: { id } })).body;

let rid; let rackId; let rev; let u = 0;
const add = async (label) => {
  const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: `t${u}` } });
  assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev;
  (await R.openRackDb()).prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(label, p.body.id);   // 정리를 거치지 않은 옛 행 꼴 그대로
  return p.body.id;
};
const census = async () => (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
const hitsOf = (c) => { const by = new Map(); for (const x of c.samples) by.set(x.text, [...(by.get(x.text) || []), ...x.hits]); return by; };

test('R55S-1: 지금 가림이 일부만 바꾼 글 — 가린 뒤 남은 띄운 IP · 첫 마디를 넓히면 칸에도 센다 · 남은 것이 없으면 주소로만', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'K', heightU: 60 } }); rackId = k.body.id; rev = k.body.rev;
  // S 재현의 다섯 글(가린 뒤 남은 원문이 계정 3종에 그대로 나간다) — 앞의 셋은 띄우거나 구분자를 바꾼 IPv4 · 마지막은 등록 주소 첫 마디
  const MORE = [['10.20.30.93 / 10 20 30 94', 'altIp'], ['bmc 10.20.30.95 old 10\u318d20\u318d30\u318d96', 'altIp'], ['idrac-n2.mgmt.example 10 20 30 97', 'altIp'],
    ['10.20.30.98 (10-20-30-99)', 'altIp'], ['idrac-n2.mgmt.example alias idrac-n2', 'firstLabel']];
  // 54회차가 주소로만 세기로 한 꼴(가린 IP 자체 · 가림 표지의 16진 글자가 창을 만들지 않게) — 가린 뒤 남은 것이 없으면 그대로 ['addr']
  const ONLY = ['U5 10.20.30.91', 'node 3 10.20.30.92', '10.20.30.93, 10.20.30.94', '10.20.30.95 4', '10::20::30::82', 'idrac-n2.mgmt.example', 'bmc 10.20.30.111 rack 7 u 12'];
  for (const [t] of MORE) await add(t);
  for (const t of ONLY) await add(t);
  await R._resyncForTest();
  const c = await census();
  const by = hitsOf(c);
  for (const [t, w] of MORE) assert.deepEqual(by.get(t), ['addr', w], JSON.stringify(t));
  for (const t of ONLY) assert.deepEqual(by.get(t), ['addr'], JSON.stringify(t));
  // 합계: 숨김(addr + tag)은 그대로 · 넓히면(firstLabel + altIp)은 두 칸에 든 글도 센다
  assert.equal(c.sum.addr, MORE.length + ONLY.length);
  assert.equal(c.sum.altIp, 4); assert.equal(c.sum.firstLabel, 1);
  // 가림은 그대로다(집계만 넓어졌다) — 남은 원문이 계정 3종에 그대로 · 가린 IP 는 안 보인다
  for (const user of [OP_ALL, OP_A, GUEST]) {
    const v = JSON.stringify(await room(rid, user));
    assert.ok(v.includes(' / 10 20 30 94') && v.includes('alias idrac-n2'), user.username);
    assert.ok(!v.includes('10.20.30.93') && !v.includes('idrac-n2.mgmt'), user.username);
  }
});

test('R55S-1: 함수 — 집계 조각은 가림 표지(토큰 · 괄호 표지)에서 끊는다 · 토큰 끝 숫자가 이웃 숫자와 창을 만들지 않는다', () => {
  // 토큰(16진 12자)이 숫자로 끝나면 이웃 숫자 셋과 IPv4 창이 된다 — 표지째 보면 가린 IP 자체를 '구분자를 바꾼 IP' 로 센다(54회차가 막은 넘침)
  const masked = 'bmc masked-abcdefabc012 5 6 7';
  assert.equal(A.altIpLike(masked), true, '표지째면 창이 생긴다(끊는 까닭)');
  assert.deepEqual(RT.censusParts('bmc 10.20.30.71 5 6 7', masked), ['bmc ', ' 5 6 7']);
  assert.equal(RT.censusParts('bmc 10.20.30.71 5 6 7', masked).some((p) => A.altIpLike(p)), false);
  assert.deepEqual(RT.censusParts('a 10.20.30.71 b 10.20.30.72', 'a masked-0123456789ab b masked-ba9876543210'), ['a ', ' b ', '']);
  assert.deepEqual(RT.censusParts('docs https://x', 'docs (주소 가림)x'), ['docs ', 'x']);
  assert.deepEqual(RT.censusParts('srv', '(이름 가림)'), ['', '']);
  // 가림이 바꾸지 않았으면 통째(표지를 닮은 원문도 자르지 않는다 — 관리자가 적은 글)
  assert.deepEqual(RT.censusParts('masked-abcdefabc012 5 6 7', 'masked-abcdefabc012 5 6 7'), ['masked-abcdefabc012 5 6 7']);
  // 대문자 · 11자 · 'masked_' 는 표지가 아니다
  for (const t of ['MASKED-ABCDEFABC012', 'masked-abcdefabc01', 'masked_abcdefabc012']) assert.deepEqual(RT.censusParts('x', `a ${t} b`), [`a ${t} b`], t);
});

test('R55S-2: 옛 눈 기록의 지금 눈 꼴은 지금 재료와 같은 관문(몸이 빈 자리표시는 바늘이 아니다) — 계정 3종 원문 · 집계 없음 · 시리얼 1-2 저장', async () => {
  // 함수: 몸이 빈 꼴은 null · 주소가 남는 꼴은 지금 눈 꼴 · 같으면 null(따로 넣을 것이 없다)
  for (const v of ['https://\u0e44\u0e17\u0e22', 'http://\u0645\u062b\u0627\u0644', 'https://1-2\u0e01', 'https://\u0660', 'https://', '\u0e44\u0e17\u0e22']) assert.equal(M.currentEyeHost(v), null, JSON.stringify(v));
  assert.equal(M.currentEyeHost('https://idrac-q1.mgmt.example'), null);
  assert.equal(M.currentEyeHost('https://idrac-t1.mgmt.exam\tple'), 'https://idrac-t1.mgmt.example');
  assert.equal(M.currentEyeHost('https://idrac-q1.mgmt.example\u0301'), 'https://idrac-q1.mgmt.exampl\u00e9');
  const d = await R.openRackDb();
  const ins = d.prepare('INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES (?, ?, ?)');
  for (const v of ['https://\u0e44\u0e17\u0e22', 'http://\u0645\u062b\u0627\u0644', 'https://1-2\u0e01', 'https://\u0660']) ins.run('h', v, 1);
  ins.run('h', 'https://idrac-q1.mgmt.example\u0301', 1);   // 대조: 지금 눈에서도 주소인 옛 기록은 여전히 가린다(R54S-2)
  ins.run('h', 'https://idrac-t1.mgmt.exam\tple', 1);   // 52회차 전 기록 — 지금 흡수 관문은 탭 · 줄바꿈을 지운다(WHATWG URL) · 지금 눈 꼴도 같게
  ins.run('h', 'https://idr\tac-t2.mgmt.example', 1);   // 첫 마디 안의 탭 — 집계 첫 마디 재료도 같은 관문(정리만 하면 'idr ac-t2' 로 갈린다)
  R._dropMaskMemoryForTest({ flush: false }); M._dropIndexForTest();   // 다시 띄운 것처럼 — 파일의 기록만 남는다
  const OPEN = ['docs https://wiki.corp', 'see http://a.example', '\ub799 1-2', 'RACK 1-2', 'row 1-2 spare'];
  const ids = [];
  for (const l of OPEN) ids.push(await add(l));
  const q1 = await add('bmc idrac-q1.mgmt.exampl\u00e9');
  const t1 = await add('bmc idrac-t1.mgmt.example');
  const t2 = await add('console idrac-t2 rack');
  await R._resyncForTest();
  for (const user of [OP_ALL, OP_A, GUEST]) {
    const v = await room(rid, user);
    for (const [i, l] of OPEN.entries()) assert.equal(v.places.find((p) => p.id === ids[i]).label, l, `${user.username} ${JSON.stringify(l)}`);
    assert.ok(!L.matchFold(String(v.places.find((p) => p.id === q1).label)).includes('idrac-q1'), user.username);
    assert.ok(!String(v.places.find((p) => p.id === t1).label).includes('idrac-t1'), user.username);
  }
  const by = hitsOf(await census());
  const t2l = (await room(rid)).places.find((p) => p.id === t2).label;
  assert.deepEqual(by.get(t2l), ['firstLabel'], `${JSON.stringify(t2l)} → ${JSON.stringify(by.get(t2l))}`);
  for (const l of OPEN) assert.equal(by.get(l), undefined, `${JSON.stringify(l)} → ${JSON.stringify(by.get(l))}`);   // 주소도 첫 마디('1-2')도 아니다
  // 전체 범위 관리자의 시리얼 칸 '1-2' · 'ABC 1-2' 는 등록 주소가 아니다(54회차 판은 400)
  for (const serial of ['1-2', 'ABC 1-2']) {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: `s${u}`, serial } });
    assert.equal(p.statusCode, 200, `${serial} ${JSON.stringify(p.body)}`); rev = p.body.rev;
  }
});

// 힙 재기 — gc 를 켜고 앞뒤를 두 번씩 거둔다. 입력은 재기 밖에서 만들고 끝까지 쥔다(돌려준 글이 쥔 몫만).
v8.setFlagsFromString('--expose_gc');
const gc = vm.runInNewContext('gc');
const perItem = (inputs, build) => {
  gc(); gc();
  const h0 = process.memoryUsage().heapUsed;
  const out = build(inputs);
  gc(); gc();
  const r = (process.memoryUsage().heapUsed - h0) / inputs.length;
  assert.ok(out && inputs.length);
  return r;
};
const flat = (s) => s.split('').join('');

test('R55L-1: 비 ASCII 255자 글의 소문자 · 접기 결과가 평평하다 — 주소 집합에 든 몫이 글 하나에 2KB 안쪽(고치기 전 약 13KB)', () => {
  const N = 2000;
  const ko = Array.from({ length: N }, (_, i) => flat(`${'\uac00\ub098\ub2e4\ub77c\ub9c8'.repeat(50)}${String(i).padStart(5, '0')}`));
  const koE = Array.from({ length: N }, (_, i) => flat(`${'\uac00\ub098\ub2e4\ub77c\ub9c8\u00c9'.repeat(41)}${String(i).padStart(5, '0')}`));
  const caseKo = Array.from({ length: N }, (_, i) => flat(`${'\uac00\ub098\u00c9\u0394\u0416'.repeat(50)}${String(i).padStart(5, '0')}`));
  const rows = [
    ['lowSameLen 한글', ko, (xs) => xs.map(RN.lowSameLen)],
    ['lowSameLen 대소문자 섞인 비 ASCII', caseKo, (xs) => xs.map(RN.lowSameLen)],
    ['matchFold 악센트', koE, (xs) => xs.map(L.matchFold)],
    ['Set(matchLow) 한글 + 악센트(material addrSet 꼴)', koE, (xs) => new Set(xs.map(T.matchLow))],
    ['Set(matchLow) 대소문자', caseKo, (xs) => new Set(xs.map(T.matchLow))],
  ];
  for (const [name, xs, build] of rows) {
    build(xs);   // 데우기(접기 표 · 최적화)
    const r = perItem(xs, build);
    assert.ok(r < 2000, `${name}: 글 하나에 ${Math.round(r)}B`);
  }
});

// 고치기 전 구현(글자마다 잇기) — 돌려주는 글이 같은지 대조할 기준
const lowOld = (s) => { const str = String(s ?? ''); if (/^[\x00-\x7f]*$/.test(str)) return str.toLowerCase(); let o = ''; for (const ch of str) { const l = ch.toLowerCase(); o += l.length === ch.length ? l : ch; } return o; };
const foldOld = (s) => {
  if (typeof s !== 'string') return s;
  let i = 0;
  for (; i < s.length; i += 1) { const c = s.charCodeAt(i); if (c >= 0xc0 && L.foldCode(c) !== c) break; }
  if (i === s.length) return s;
  let out = s.slice(0, i);
  for (; i < s.length; i += 1) { const c = s.charCodeAt(i); out += c < 0xc0 ? s[i] : String.fromCharCode(L.foldCode(c)); }
  return out;
};

test('R55L-1: 돌려주는 글은 고치기 전과 같다 — 무작위(길이가 바뀌는 글자 İ · ẞ · ŉ · 시그마 · 서로게이트 쌍 · 외톨이 서로게이트 · 결합 문자)', () => {
  let seed = 0x55a1;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const POOL = ['a', 'Z', '1', '.', ' ', '\u00c9', '\u00e9', '\u0130', '\u1e9e', '\u0149', '\u03a3', '\u03c3', '\u0394', '\u0416', '\uac00', '\uff21', '\u0301', '\u{1d400}', '\u{10400}', '\u{1d165}', '\ud800', '\udc00', '\u00df', '\u1f88', '\u2126', '\u212a'];
  for (let k = 0; k < 20000; k += 1) {
    let s = ''; const n = rnd(40);
    for (let j = 0; j < n; j += 1) s += POOL[rnd(POOL.length)];
    assert.equal(RN.lowSameLen(s), lowOld(s), JSON.stringify(s));
    assert.equal(L.matchFold(s), foldOld(s), JSON.stringify(s));
    assert.equal(RN.lowSameLen(s).length, s.length, JSON.stringify(s));   // 같은 길이(위치 1:1) — 바늘 찾기가 기대는 성질
  }
  for (const x of [null, undefined, '', 'ABC', '\u0130', 'a\u0130b']) assert.equal(RN.lowSameLen(x), lowOld(x), String(x));
  assert.equal(L.matchFold(5), 5);
});

test('55 관찰: 결합 문자 연속 자르기(앞 보기로 결합 문자 자리에서만 뒤 보기) — 54회차 식과 무작위로 같다(아스트랄 결합 문자 포함)', () => {
  const ref = (s) => s.replace(new RegExp(`(?<!\\p{M})(\\p{M}{${L.MARK_RUN_MAX}})\\p{M}+`, 'gu'), '$1');
  let seed = 0x55b2;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const MARKS = ['\u0301', '\u0302', '\u0e31', '\u{1d165}', '\u{11000}', '\u20dd'];
  for (let k = 0; k < 3000; k += 1) {
    let s = '';
    const parts = 1 + rnd(6);
    for (let p = 0; p < parts; p += 1) {
      s += ['a', '\uac00', '\u{1d400}', ' ', ''][rnd(5)];
      const run = [0, 1, 28, 29, 30, 31, 32, 59, 60, 61, 90][rnd(11)] + rnd(2);
      for (let j = 0; j < run; j += 1) s += MARKS[rnd(MARKS.length)];
    }
    assert.equal(L.capMarkRuns(s), ref(s), `k=${k} len=${s.length}`);
  }
});

test('55 관찰: 이름 통째 판정 — 포트는 5자리까지 · 앞 공백과 마디 안 빈칸이 함께 있어도 통째', () => {
  const W = (x) => A.quadWhole(L.matchFold(L.seenText(x)));
  for (const x of ['10.20.30.71:10443', '10 20 30 71:65535', ' 1 0.20.30.40', '\u{1f5a5}1 0.20.30.40', '  10.2 0.30.40 ', '1 0.20.30.40:10443', '10.20.30.71:']) assert.equal(W(x), true, JSON.stringify(x));   // 끝 구분자는 통째(54 — '..10..20...30.71.')
  for (const x of ['10.20.30.71:123456', '10.20.30.71:1234567', 'a 1 0.20.30.40']) assert.equal(W(x), false, JSON.stringify(x));
});

test('55 관찰(L): 지금 눈 목록은 16개마다 양보한다(값 하나의 눈 비용이 길이에 비례 — 1,024개마다면 긴 한글 주소 4천 개가 한 덩어리)', async () => {
  let n = 0;
  const pause = async () => { n += 1; };
  const out = await M.withCurrentEye(Array.from({ length: 64 }, (_, i) => `v${i}`), pause, () => null);
  assert.equal(out.length, 64);
  assert.ok(n >= 4, `양보 ${n}번`);
  // 지금 눈 꼴은 관문을 지난 것만 뒤에 붙는다(옛 꼴은 그대로 둔다)
  const both = await M.withCurrentEye(['https://idrac-q1.mgmt.example\u0301', 'https://\u0e44\u0e17\u0e22'], pause, M.currentEyeHost);
  assert.deepEqual(both, ['https://idrac-q1.mgmt.example\u0301', 'https://idrac-q1.mgmt.exampl\u00e9', 'https://\u0e44\u0e17\u0e22']);
});
