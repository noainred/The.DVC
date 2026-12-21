// 랙 실장도 — 2026-12-21 59회차(58회차 수정분 반증) 수정의 서버 몫.
//   R59S-1(S 재현 · 58회차 고침 ②가 만듦): 58회차는 눈이 사람 꼴의 가장자리를 지우면 눈 꼴을 통째로 뺐다 — 가장자리와 **안쪽이 함께** 바뀐 꼴
//     ('ไทย.idrac-ab.ไทย.example' → '.idrac-ab.   .example' · 'ไทยidrac-01.ไทย.example' → 'idrac-01.   .example')까지 빠져 식별 마디가 조회 계정 3종에 원문 ·
//     시리얼 칸 200 · 집계가 세지 않음(57회차 판은 가렸다) → 다듬은 꼴에 안쪽 공백 묶음이 남으면 바늘로 둔다(가장자리만 잃은 조각은 58회차대로 뺀다).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr59fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const L = await import(`${S}/rack/layout.js`);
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
const ADMIN = U('admin', 'admin'); const ADM_A = U('adm-a', 'admin', ['vc-a']);
const ACC = [U('op', 'operator'), U('op-a', 'operator', ['vc-a']), U('guest', 'admin', [], { demoGuest: true })];
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');

const TH = '\u0e44\u0e17\u0e22';   // 태국 문자(허용 목록 밖 — 눈이 공백으로)
const puny = (human) => new URL(`https://${human}`).hostname;
// 가장자리 + 안쪽이 함께 바뀐 등록 꼴(S 등록 꼴 표 — 58회차 판은 앞 다섯이 원문 · 유니코드 그대로는 55회차 길로 가렸다)
const EDGE_INNER = [
  `https://${puny(`${TH}.idrac-ab.${TH}.example`)}`,                     // 퓨니코드
  puny(`${TH}.idrac-ab.${TH}.example`).toUpperCase(),                   // 'XN--' 대문자 · 스킴 없음
  `https://root@${puny(`${TH}.idrac-ab.${TH}.example`)}:443/`,          // 사용자 정보 · 포트 · 경로
  `https://${TH}\u3002idrac-ab\u3002${TH}\u3002example`,                // 이체 마침표 유니코드
  `https://root@${TH}.idrac-ab.${TH}.example`,                          // 사용자 정보 유니코드
  `https://${TH}.idrac-ab.${TH}.example`,                               // 유니코드 그대로(55회차 정리 꼴 갈래)
];
const sv = (o, i) => ({ name: `srv-${i}`, username: 'root', password: 'x', serviceTag: `SVRR${i}59`, vcenterId: 'vc-a', ...o });
registry.importServers([
  sv({ id: 'q1', host: `https://${puny(`${TH}.idrac-ab.${TH}.example`)}` }, 1),
  sv({ id: 'q2', host: `https://${puny(`${TH}idrac-01.${TH}.example`)}` }, 2),
  sv({ id: 'q3', host: 'https://xn--o3cw4h.corp.example' }, 3),           // 58회차 R58S-2 — 가장자리만 잃은 조각은 그대로 뺀다
]);

test('R59S-1: 가장자리와 안쪽이 함께 바뀐 사람 꼴은 다듬은 눈 꼴을 바늘로 · 가장자리만 잃은 조각은 58회차대로 뺀다', () => {
  assert.ok(M.rackVariants(`https://${puny(`${TH}.idrac-ab.${TH}.example`)}`).includes('.idrac-ab.   .example'));
  assert.ok(M.rackVariants(`https://${puny(`${TH}idrac-01.${TH}.example`)}`).includes('idrac-01.   .example'));
  const text = L.cleanText(`bmc ${TH}.idrac-ab.${TH}.example x`, 2000);
  for (const h of EDGE_INNER) {
    const idx = T.needleIndexOf(M.rackVariants(h), M.HOST_NEEDLE);
    const got = T.replaceNeedles(text, idx, '(주소 가림)');
    assert.doesNotMatch(got, /idrac-ab/, `${h}: ${JSON.stringify(M.rackVariants(h))} → ${got}`);
  }
  // 가장자리만 잃은 조각(58회차 R58S-2)은 여전히 바늘이 아니다 — 안쪽 공백이 없어 허용 문자 공개 이름과 겹친다
  const frag = /^(\.|.*\.$)/;
  for (const h of ['https://xn--o3cw4h.corp.example', 'https://idrac-01.xn--o3cw4h', 'bmc.xn--4dbrk0ce', `https://${puny(`${TH}idrac-01.corp.example`)}`]) {
    const v = M.rackVariants(h);
    assert.ok(!v.some((x) => frag.test(x.trim()) || x.trim() === 'idrac-01.corp.example'), `${h}: ${JSON.stringify(v)}`);
  }
  // 가장자리를 잃지 않은 눈 꼴은 안쪽 공백이 없어도 그대로 바늘(57 · 58회차 — 결합 문자 IDN 'sw01'+U+0303 은 눈에서 'sw01.corp.example' · 그 IDN 으로 적은 글도 같은 눈 꼴이라 이 바늘이 가린다)
  assert.ok(M.rackVariants(`https://${puny('sw01\u0303.corp.example')}`).includes('sw01.corp.example'));
  // 영숫자가 하나도 남지 않는 꼴('ค-กข.กข' → '-  .')은 관문이 거른다(보이는 식별 글자가 없다)
  const v = M.rackVariants(`https://${puny('\u0e04-\u0e01\u0e02.\u0e01\u0e02')}`);
  assert.ok(!v.some((x) => !/[a-z0-9]/i.test(x)), JSON.stringify(v));
});

test('R59S-1: 무작위 2만(씨앗 5959) — 가장자리 + 안쪽 꼴은 영숫자가 남으면 모두 가린다 · 안쪽만은 그대로 · 가장자리만은 눈 꼴을 넣지 않는다', () => {
  let seed = 5959; const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed / 4294967296; };
  const THS = [TH, '\u0e01\u0e02', '\u0e04'];
  const AS = ['idrac', 'ab', 'corp', 'example', 'mgmt', 'bmc-7', 'x1', 'db'];
  const piece = () => (rnd() < 0.45 ? THS[Math.floor(rnd() * THS.length)] : AS[Math.floor(rnd() * AS.length)]);
  const label = () => { const n = 1 + Math.floor(rnd() * 2); let s = ''; for (let i = 0; i < n; i += 1) s += (i ? (rnd() < 0.5 ? '-' : '') : '') + piece(); return s; };
  const seen = { edgeInner: 0, inner: 0, edge: 0 };
  for (let k = 0; k < 20000; k += 1) {
    const nl = 1 + Math.floor(rnd() * 4); const labels = []; for (let i = 0; i < nl; i += 1) labels.push(label());
    const human = labels.join('.');
    let p; try { p = new URL(`https://${human}`).hostname; } catch { continue; }
    if (!p.includes('xn--')) continue;
    const reg = rnd() < 0.5 ? `https://${p}` : p;
    const vars = M.rackVariants(reg);
    const text = L.cleanText(`bmc ${human} x`, 2000);
    const masked = T.replaceNeedles(text, T.needleIndexOf(vars, M.HOST_NEEDLE), '(주소 가림)');
    const v = L.seenText(human); const c = v.trim();
    if (c === v) { if (c !== human) { seen.inner += 1; assert.notEqual(masked, text, `안쪽만: ${human}`); } continue; }
    if (/\S\s+\S/.test(c)) {
      seen.edgeInner += 1;
      if (/[a-z0-9]/i.test(c)) assert.notEqual(masked, text, `가장자리 + 안쪽: ${JSON.stringify(human)} → ${JSON.stringify(vars)}`);
    } else {
      seen.edge += 1;
      assert.ok(!vars.includes(c), `가장자리만 잃은 조각은 바늘이 아니다(58회차): ${JSON.stringify(human)} → ${JSON.stringify(vars)}`);
    }
  }
  assert.ok(seen.edgeInner > 5000 && seen.inner > 2000 && seen.edge > 5000, JSON.stringify(seen));
});

test('R59S-1: 라우트 — 조회 계정 3종 · 이력 · 판 · 집계 · 시리얼 칸(전체 · 범위 관리자)', async () => {
  const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  let rev = 0; let u = 1;
  const k = await op({ op: 'rack.add', roomId: rid, rev, rack: { name: 'K1', heightU: 40 } }); const rackId = k.body.id; rev = k.body.rev;
  const place = async (label, extra = {}, user = ADMIN) => {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label, ...extra } }, user);
    if (p.statusCode === 200) { rev = p.body.rev; u += 1; }
    return p;
  };
  const hidden = [`bmc ${TH}.idrac-ab.${TH}.example`, `${TH}idrac-01.${TH}.example`];
  const shown = ['sw01.corp.example', 'web idrac-ab.example', 'idrac-01.corp.example'];
  const LEAK = /\.idrac-ab\.   |idrac-01\.   /;   // 가린 글이 새면 보이는 꼴(공개 이름 'web idrac-ab.example' 과 구별)
  const at = {};
  for (const l of [...hidden, ...shown]) { at[l] = u; assert.equal((await place(l, { model: l })).statusCode, 200, l); }
  for (const user of ACC) {
    const r = (await call('GET /tools/rack/room/:id', { user, params: { id: rid } })).body;
    const pl = (l) => r.places.find((p) => p.uStart === at[l]);
    for (const l of hidden) {
      assert.doesNotMatch(pl(l).label, /idrac-ab|idrac-01/, `${user.username}: ${l} → ${pl(l).label}`);
      assert.doesNotMatch(pl(l).model, /idrac-ab|idrac-01/, `${user.username} model: ${l} → ${pl(l).model}`);
    }
    for (const l of shown) assert.equal(pl(l).label, l, `${user.username}: 공개 이름이 그대로여야 한다 — ${l} → ${pl(l).label}`);
    const vs = (await call('GET /tools/rack/versions', { user, query: { corp: 'kr' } })).body;
    const flat = JSON.stringify(vs.versions || []);
    assert.doesNotMatch(flat, LEAK, `${user.username} 판 목록`);
    const first = (vs.versions || []).find((x) => /K1 U1/.test(JSON.stringify(x.detail || '')));
    if (first) {
      const d = await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(first.id) }, query: { corp: 'kr' } });
      assert.equal(d.statusCode, 200);
      assert.doesNotMatch(JSON.stringify(d.body), LEAK, `${user.username} 판 상세`);
    }
    assert.doesNotMatch(JSON.stringify(r.logs || []), LEAK, `${user.username} 이력`);
  }
  const by = new Map();
  for (const x of (await call('GET /tools/rack/mask-census', { user: ADMIN })).body.samples) by.set(x.text, [...(by.get(x.text) || []), ...x.hits]);
  for (const l of hidden.map((t) => t.replaceAll(TH, '   ').trim())) assert.ok((by.get(l) || []).includes('addr'), `집계가 세지 않음: ${l} ${JSON.stringify([...by.keys()])}`);
  for (const l of shown) assert.ok(!(by.get(l) || []).includes('addr'), `공개 이름을 셈: ${l}`);
  for (const user of [ADMIN, ADM_A]) {
    for (const l of hidden) assert.equal((await place('s1', { serial: `SN ${l}` }, user)).statusCode, 400, `${user.username} 등록 주소는 시리얼 칸에 못 넣는다 — ${l}`);
    const x = await place('s2', { serial: `SN sw01.corp.example ${user.username}` }, user);
    assert.equal(x.statusCode, 200, `${user.username}: ${x.statusCode} ${JSON.stringify(x.body)}`);
  }
});

// R59L-1(L 재현 · 58회차 고침 ④가 만듦): 기억 한 세대의 글자 상한(1<<24)이 긴 host 함대 한 바퀴를 담지 못했다 — 6만 대 중 2만 3천 칸만 담겨
//   같은 세대 요청 1.9~2.3초 · 시리얼 검사 3.1~3.5초 · 다시 만들기 4.1초(57회차 0.2~0.45초 · 1.3~1.6초). 상한은 정당한 한 바퀴를 다 담아야 한다.
const TH_SHAPES = [   // DNS 이름 길이(253자) 안의 무거운 꼴 — 태국 마디 · 사용자 · 포트 · 퓨니코드(L 측정 꼴)
  (i) => `https://idrac-${i}-${TH.repeat(70)}.example`,
  (i) => `https://${TH.repeat(20)}-${i}.${TH.repeat(21)}.${TH.repeat(21)}.${TH.repeat(10)}.example`,
  (i) => `https://root@idrac-${i}.${TH.repeat(60)}.example:443/`,
  (i) => `https://idrac-${i}.${puny(TH.repeat(55))}.example`,
];
// 60회차 정정(R60L-2 · L 재현): 이 시험의 59회차 판 이름 '… 기록 한 바퀴(25만 값)를 담는다' 는 칸 수만 본 거짓이었다(무거운 기록 값은 16만 9천 칸에서 멈췄다) —
//   글자 수 산수는 바이트 산수(rackR60fix1221 — 무게가 실제 힙 이상인지 · 담지 않는 것까지)로 바꿨다. 여기는 59회차 L 측정 꼴 넷의 함대 몫만 남긴다.
test('R59L-1: 상한 산수(바이트 — 60회차) — 한 세대가 6만 대 함대의 L 측정 꼴 넷 한 바퀴를 담는다', () => {
  const { max, defaults } = M._formsMemoForTest();
  assert.deepEqual(max, defaults);
  let wForms = 0; let wRack = 0;
  for (const [k, f] of TH_SHAPES.entries()) {
    for (let i = 0; i < 4; i += 1) {
      const h = f(900_000 + k * 10 + i);
      assert.ok(h.length <= 'https://root@'.length + 253 + ':443/'.length, h.length);
      const a = M._formsMemoForTest().forms.bytes; const fv = M._hostsOfServerForTest({ id: `w${k}-${i}`, host: h }); wForms = Math.max(wForms, M._formsMemoForTest().forms.bytes - a);
      for (const x of fv) { const b = M._formsMemoForTest().rack.bytes; M.rackVariants(x); wRack = Math.max(wRack, M._formsMemoForTest().rack.bytes - b); }   // 랙 열쇠는 host 갈래 값
    }
  }
  assert.ok(wForms > 1000 && wRack > 500, JSON.stringify({ wForms, wRack }));   // 시험 꼴이 실제로 무겁다(58회차 상한으로는 2만 3천 칸 남짓)
  const FLEET = 60_000;
  assert.ok(max.forms.bytes >= FLEET * wForms, JSON.stringify({ max, wForms, need: FLEET * wForms }));
  assert.ok(max.rack.bytes >= FLEET * wRack, JSON.stringify({ max, wRack, need: FLEET * wRack }));
  assert.ok(max.forms.n >= 2 * FLEET && max.rack.n >= 2 * FLEET, JSON.stringify(max));   // 함대 + 등록부 이름
});
test('R59L-1: 긴 host 3만 대 한 바퀴를 다 담고 · 다음 바퀴는 하나도 다시 계산하지 않는다(58회차 상한은 약 2만 3천 칸에서 멈췄다)', () => {
  M._setFormsMemoMaxForTest();   // 기본값 · 기억 비우기
  const list = Array.from({ length: 30_000 }, (_, i) => ({ id: `L${i}`, host: TH_SHAPES[0](i) }));
  const miss = () => { const n0 = M._typedBodyCallsForTest(); for (const s of list) M._hostsOfServerForTest(s); return M._typedBodyCallsForTest() - n0; };
  assert.ok(miss() >= 30_000);   // 처음은 host 마다 관문(꼴마다 한 번씩)
  assert.equal(M._formsMemoForTest().forms.cur, 30_000, JSON.stringify(M._formsMemoForTest().forms));
  M._memoTurnForTest();
  assert.equal(miss(), 0);
  assert.deepEqual([M._formsMemoForTest().forms.cur, M._formsMemoForTest().forms.prev], [30_000, 0]);
  M._setFormsMemoMaxForTest();
});
