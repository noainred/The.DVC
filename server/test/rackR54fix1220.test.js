// 랙 실장도 — 2026-12-20 54회차(53회차 수정분 반증) 수정의 회귀.
//   R54S-1(집계를 넣을 때부터): 가림 집계(altIp)가 두 칸 띄운 · 점과 공백이 섞인 · 구분자를 겹친 IPv4('10  20  30  72' · '10.20 30.73' · '10..20.30.76' · 옛 행의 탭 두 개)를
//     세지 않았다(미리 채우기는 같은 글을 비웠다) → 집계 · 미리 채우기를 **토큰 판정 하나**로(`rack/altIp.js` 머리말 '54회차 구조 재설계' · 웹 사본 `quadWholeW`).
//   R54S-2(52회차부터): 51회차 눈으로 남은 가림 기록(분해형 악센트 주소 `…example`+U+0301)이 52회차 눈(NFC)을 거친 글과 맞지 않았다 →
//     색인 · 집계 첫 마디를 만들 때 기록 값을 지금 눈으로도 본다(`material.js withCurrentEye` · 라우트 `maskCensus`).
//   R54L-1(53회차 수정이 만듦): 결합 문자 연속 상한 식이 연속 한가운데서도 다시 맞춰 30자 이하 연속이 되풀이되면 연속마다 길이 제곱 → 뒤 보기로 연속의 시작에서만.
//   화면 몫(R54W-1 미리 채우기 · R54W-2 · R54W-3 시험 틈)은 웹 시험(rackViewR54fix1220).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr54fix-'));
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
/** 가장 짧은 시간(ms) — 기계가 바쁠 때 튀는 값을 덜 본다. */
const fastest = (fn, k = 5) => { let best = Infinity; for (let i = 0; i < k; i += 1) { const t = performance.now(); fn(); best = Math.min(best, performance.now() - t); } return best; };

let rid; let rackId; let rev; let u = 0;
const add = async (label) => {
  const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: `t${u}` } });
  assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev;
  (await R.openRackDb()).prepare('UPDATE rack_place SET label = ? WHERE id = ?').run(label, p.body.id);   // 정리를 거치지 않은 옛 행 꼴 그대로(탭 두 개 등)
  return p.body.id;
};
const censusHits = async () => {
  const c = (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
  const by = new Map();
  for (const x of c.samples) by.set(x.text, [...(by.get(x.text) || []), ...x.hits]);
  return by;
};

test('R54S-1: 집계(라우트)가 두 칸 · 점과 공백 섞기 · 겹친 구분자 · 탭 두 개로 적은 IPv4 를 센다 · 지금 가림이 바꾼 글은 주소(addr)로만', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  const k = await op({ op: 'rack.add', roomId: rid, rev: 0, rack: { name: 'K', heightU: 60 } }); rackId = k.body.id; rev = k.body.rev;
  // S 재현의 꼴 그대로(대조군 '10 20 30 71' 은 53회차도 셌다)
  const COUNT = ['10 20 30 71', '10  20  30  72', '10.20 30.73', '10 20.30.74', '10.20.30 75', '10..20.30.76', '10\u3002\u300220\u3002\u300230\u3002\u300277', '10.20\u300030.78', 'web 10.20 30.79',
    '10\t\t20\t\t30\t\t80', 'x 10--20--30--81', '10\u00b7\u00b720\u00b7\u00b730\u00b7\u00b783', '10. .20. .30. .84'];
  // 지금 가림이 잡는 글(점만 쓴 IPv4 낱말이 있다) — 함수만 보면 '5 10.20.30' 같은 창이 있어도 라우트는 addr 로만 센다(altIp 판정을 부르지 않는다)
  //   ('10::20::30::82' 은 '10::20' 이 IPv6 리터럴이라 지금 가림이 잡는다)
  const ADDR = ['U5 10.20.30.91', 'node 3 10.20.30.92', '10.20.30.93, 10.20.30.94', '10.20.30.95 4', '10::20::30::82'];
  const NOT = ['rack 10 20 30', '10.20.30.256 .1', 'web-01 2U'];
  for (const t of [...COUNT, ...ADDR, ...NOT]) await add(t);
  await R._resyncForTest();
  const by = await censusHits();
  const adm = await room(rid);
  const stored = (raw) => adm.places.find((p) => p.label === L.seenText(raw) || p.label === raw)?.label ?? raw;
  for (const t of COUNT) assert.ok((by.get(stored(t)) || []).includes('altIp'), `${JSON.stringify(t)} → ${JSON.stringify(by.get(stored(t)))}`);
  for (const t of ADDR) assert.deepEqual(by.get(t), ['addr'], JSON.stringify(t));
  for (const t of NOT) assert.ok(!(by.get(t) || []).includes('altIp'), JSON.stringify(t));
  // 조회 계정 3종에는 원문(가림은 바뀌지 않았다 — 집계만 넓어졌다) · 점만 쓴 IPv4 는 가린다
  for (const user of [OP_ALL, OP_A, GUEST]) {
    const v = await room(rid, user);
    assert.ok(v.places.some((p) => p.label === '10  20  30  72'), user.username);
    assert.ok(!JSON.stringify(v).includes('10.20.30.93'), user.username);
  }
});

test('R54S-1: 함수 — S 가 적은 구분자 무더기(.. -- .- :: 。。 ·· || ．． ・・ ". .")는 집계가 센다 · 이름 통째면 미리 채우기도 비운다(quadWhole)', () => {
  for (const g of ['..', '--', '.-', '::', '\u3002\u3002', '\u00b7\u00b7', '||', '\uff0e\uff0e', '\u30fb\u30fb', '. .']) {
    const t = `10${g}20${g}30${g}71`;
    assert.ok(A.altIpLike(t), JSON.stringify(t));
    assert.ok(A.quadWhole(L.matchFold(L.seenText(t))), JSON.stringify(t));
  }
});

test('R54W-1: 이름 통째 판정(quadWhole) — 앞뒤에 낱말(한글 · 가나 · 키릴 · 영문)이 있으면 이름 · 구분자 · 포트만 붙은 IPv4 꼴은 주소', () => {
  const W = (x) => A.quadWhole(L.matchFold(L.seenText(x)));
  for (const x of ['\ub799 10.20.30.71', '\u30b5\u30fc\u30d0 10.20.30.71', '\u0441\u0435\u0440\u0432\u0435\u0440 10.20.30.71', '10.20.30.71(\uad6c)', '\uc218\uc6d0 2\uc13c\ud130 3\uce35 15\uc5f4 4\ubc88',
    '\uc11c\uc6b81\uc13c\ud1302\uce353\uc5f44\ubc88', '\ubc84\uc804 1.2.3.4', 'rack 10.20.30.71', 'web-01', '1.2.3 12U', 'v1.2.3', '10.20.30.71x', '10.20.30.256', '10.20.30.71:123456',
    '10\u318d\u318d20\u318d\u318d30\u318d\u318d40', '1.2.3.4.5']) assert.equal(W(x), false, JSON.stringify(x));
  for (const x of ['10.20.30.71', '1 0-20-30-40', '1 0\u300220\u300230\u300240', '10-2 0-30-40', '1 0/20/30/40:443', '[10.20.30.71]', '10.20.30.71:443', '..10..20...30.71.', ' 10 20 30 40 ',
    '10\u318d20\u318d30\u318d71', '(10.20.30.71)', '10.20.30.71:8443']) assert.equal(W(x), true, JSON.stringify(x));
  // 집계 ⊇ 미리 채우기(그냥 IPv4 는 집계가 세지 않고 지금 가림이 잡는다): 이름 통째가 주소 꼴이면 집계가 세거나 그냥 IPv4 다
  let seed = 0x54a1;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  const POOL = ['1', '0', '2', '5', '.', '.', ' ', '-', ':', '\u318d', '\ub799', 'a', '3', '9', '\u3002', '/', '('];
  let whole = 0;
  for (let i = 0; i < 30000; i += 1) {
    let x = ''; const n = 1 + rnd(18);
    for (let j = 0; j < n; j += 1) x += POOL[rnd(POOL.length)];
    const e = L.matchFold(L.seenText(x));
    if (!A.quadWhole(e)) continue;
    whole += 1;
    const plain = /^[^\p{L}\p{N}]*\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?::\d{1,5})?[^\p{L}\p{N}]*$/u.test(e);
    assert.ok(A.altIpLike(x) || plain, JSON.stringify(x));
  }
  assert.ok(whole > 300, `이름 통째 주소 꼴 ${whole}`);
});

test('R54S-2: 51회차 눈으로 남은 가림 기록(분해형 악센트 주소 · 합쳐지지 않는 결합 문자 태그)도 지금 글을 가린다 — 계정 3종 · 집계 첫 마디', async () => {
  const d = await R.openRackDb();
  const ins = d.prepare('INSERT OR IGNORE INTO rack_mask_seen (kind, key, first_seen) VALUES (?, ?, ?)');
  // 지운 서버들의 기록 — 51회차 눈은 결합 문자를 따로 두었다(분해형 그대로)
  ins.run('h', 'https://idrac-n1.mgmt.example\u0301', 1);
  ins.run('h', 'https://i\u0301drac-k1.oob.example', 1);
  ins.run('t', 'SVQ00Q\u0301', 1);
  ins.run('t', 'SVJ\u1100\u11610001', 1);   // 51회차 눈은 NFC 를 하지 않았다 — 한글 자모가 따로(지금 눈은 '가' 하나 · 태그 키도 달라진다)
  R._dropMaskMemoryForTest({ flush: false }); M._dropIndexForTest();   // 다시 띄운 것처럼 — 파일의 기록만 남는다
  const LABELS = ['bmc idrac-n1.mgmt.example\u0301', 'bmc idrac-n1.mgmt.exampl\u00e9', 'bmc idrac-n1.mgmt.example', 'bmc SVQ00Q', 'bmc SVQ00Q\u0301', 'bmc SVJ\uac000001'];
  const TAGW = ['SVQ00Q', 'SVQ00Q', 'SVJ\uac000001'];
  const ids = [];
  for (const l of LABELS) {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: 1 + (u++), uSize: 1, kind: 'other', label: l } });
    assert.equal(p.statusCode, 200, JSON.stringify(p.body)); rev = p.body.rev; ids.push(p.body.id);
  }
  const k1 = await add('console \u00eddrac-k1 rack');   // 첫 마디만 든 글(집계 firstLabel)
  await R._resyncForTest();
  for (const user of [OP_ALL, OP_A, GUEST]) {
    const v = await room(rid, user);
    for (const [i, l] of LABELS.entries()) {
      const shown = L.matchFold(String(v.places.find((p) => p.id === ids[i]).label));
      if (i >= 3) { if (user === OP_A) assert.ok(!shown.includes(TAGW[i - 3]), `${user.username} ${JSON.stringify(l)} → ${JSON.stringify(shown)}`); continue; }   // 태그는 시리얼을 가리는 판본(범위 계정)만
      assert.ok(!shown.includes('idrac-n1') && !shown.includes('mgmt.exampl'), `${user.username} ${JSON.stringify(l)} → ${JSON.stringify(shown)}`);
    }
  }
  const by = await censusHits();
  const lbl = (await room(rid)).places.find((p) => p.id === k1).label;
  assert.ok((by.get(lbl) || []).includes('firstLabel'), `${JSON.stringify(lbl)} → ${JSON.stringify(by.get(lbl))}`);
  // 기록 파일은 바꾸지 않는다(옛 꼴 그대로 — 지금 눈 꼴은 색인에만)
  assert.equal(d.prepare("SELECT count(*) AS n FROM rack_mask_seen WHERE kind = 'h' AND key = ?").get('https://idrac-n1.mgmt.example\u0301').n, 1);
});

test('R54L-1: 눈 · 정리 · 자리표시 판정 — 30자 안팎 결합 문자 연속이 되풀이돼도 같은 길이의 폭 없는 공백 글보다 몇 배 안쪽(뒤 보기 — 연속의 시작에서만)', () => {
  // 비율로 본다(루트 CLAUDE.md 'ReDoS 회귀는 비율로'). 메인 재현(16,384자 · 연속 29자 반복): 고친 뒤 1.65ms · 고치기 전 7.02ms(기준 U+200B 0.9ms 안팎).
  const n = 16384; const MK = '\u0301';
  const mk = (k) => { let s = ''; while (s.length < n) s += `a${MK.repeat(k)}`; return s.slice(0, n); };
  const base = `a${'\u200b'.repeat(n - 1)}`;
  // 55회차: 상한 식이 결합 문자 없는 글을 2배 빠르게 해(앞 보기) U+200B 기준만으로는 선형인 식도 ×3~4 — 기준은 '결합 문자가 하나씩 섞인 같은 길이 글(mk(1))' 과 큰 쪽으로
  //   (53회차 제곱 식은 이 기준으로도 ×16 · 55회차 식 ×1.9 — 메인 실측).
  const one = mk(1);
  for (const k of [29, 30, 31]) {
    const hard = mk(k);
    for (const [name, fn] of [['seenText', L.seenText], ['cleanText', (x) => L.cleanText(x, n)], ['cleanTag', M.cleanTag], ['usableTag', (x) => M.usableTag(`T${x}`)], ['capMarkRuns', L.capMarkRuns]]) {
      fn(hard); fn(base); fn(one);   // 데우기
      const r = fastest(() => fn(hard)) / Math.max(0.05, fastest(() => fn(base)), fastest(() => fn(one)));
      assert.ok(r < 4, `${name} 연속 ${k}자: ×${r.toFixed(2)}`);
    }
  }
  // 자르기 결과는 그대로(뒤 보기는 맞추는 자리만 바꾼다): 30자 넘는 연속만 30자로
  assert.equal(L.capMarkRuns(`a${MK.repeat(31)}b${MK.repeat(30)}c${MK.repeat(29)}`), `a${MK.repeat(30)}b${MK.repeat(30)}c${MK.repeat(29)}`);
  assert.equal(L.capMarkRuns(MK.repeat(70)), MK.repeat(30));
});
