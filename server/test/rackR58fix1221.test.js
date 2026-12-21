// 랙 실장도 — 2026-12-21 58회차(57회차 수정분 반증) 수정의 서버 몫.
//   R58S-1(S 재현 · 57회차 고침 ③이 만듦): 정리한 host 가 관문에서 떨어지고 URL 이름만 남으면(허용 목록 밖 문자뿐인 'https://ไทย') host 갈래가 URL 이름만 주어
//     주소 꼴 id('idrac-th.corp.example' — CSV 가져오기의 FQDN 이름)가 재료에서 빠졌다(조회 계정 3종 원문 · 시리얼 칸 200) → id 갈래 값을 먼저(56회차 판 `[id, URL 이름]`).
//   R58S-2(S 재현 · 57회차 고침 ①이 만듦): 퓨니코드로 등록한 주소의 사람 꼴('ไทย.corp.example')을 눈으로 보면 가장자리 마디가 지워져 다듬은 조각('.corp.example' ·
//     'idrac-77.' · 'bmc.')이 바늘이 되어 그 도메인의 공개 이름을 모두 가렸다 → 눈이 가장자리를 지운 사람 꼴은 눈 꼴을 더하지 않는다.
//   R58S-3(S 재현 · 57회차가 만듦): URL 이 그대로 읽는 비정규 'xn--sw01-.corp.example' 을 `domainToUnicode` 가 다른 이름 'sw01.corp.example' 로 풀어
//     랙 · 다른 화면(`addressMatcher` · `scrubHosts`)이 그 이름을 가렸다 → 사람 꼴은 다시 퓨니코드로 바꿔 같은 이름일 때만.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr58fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const AM = await import(`${S}/auth/addressMask.js`);
const RI = await import(`${S}/collector/remoteInventory.js`);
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
const sv = (o, i) => ({ name: `srv-${i}`, username: 'root', password: 'x', serviceTag: `SVRP${i}58`, vcenterId: 'vc-a', ...o });
registry.importServers([
  sv({ id: 'idrac-th.corp.example', host: `https://${TH}` }, 1),                    // R58S-1 — host 는 관문에서 떨어지고 id 가 주소
  sv({ id: 'p1', host: 'https://xn--o3cw4h.corp.example' }, 2),                     // R58S-2 — 첫 마디가 허용 목록 밖(퓨니코드로 등록)
  sv({ id: 'p2', host: 'https://idrac-77.xn--o3cw4h' }, 3),                         //           끝 마디
  sv({ id: 'p3', host: 'https://root@xn--mgbaam7a8h.mgmt.example' }, 4),            //           아랍 첫 마디 · 사용자 정보
  sv({ id: 'p4', host: 'https://xn---db-vml3c0l.lab.example' }, 5),                 //           첫 마디 앞쪽만
  sv({ id: 'p5', host: 'XN--O3CW4H.corp.example' }, 6),                             //           대문자 · 스킴 없음
  sv({ id: 'p6', host: `https://${TH}\u3002corp\u3002example` }, 7),                //           이체 마침표
  sv({ id: 'p7', host: 'https://xn--sw01-.corp.example' }, 8),                      // R58S-3 — 비정규 'xn--'(다른 이름으로 풀림)
  sv({ id: 'pin', host: 'https://idrac-pn.xn--o3cw4h.example' }, 9),                // 57회차 R57S-1 — 안쪽 마디만(눈 꼴 그대로 바늘)
]);
RI.setCollectorServers('ca', 'kr', [{ id: 'idrac-e2.corp.example', host: `${TH}-2`, name: 'edge-2', serviceTag: 'TAGE20058', vcenterId: 'vc-a' }]);

test('R58S-1: host 갈래가 URL 이름만 남아도 주소 꼴 id 를 먼저 넣는다(56회차 판과 같은 재료)', () => {
  assert.deepEqual(M._hostsOfServerForTest({ id: 'idrac-th.corp.example', host: `https://${TH}` }), ['idrac-th.corp.example', 'xn--o3cw4h']);
  assert.deepEqual(M._hostsOfServerForTest({ id: 'idrac-e2.corp.example', host: `${TH}-2` }), ['idrac-e2.corp.example', 'xn---2-hsi7b2k']);
  assert.deepEqual(M._hostsOfServerForTest({ host: TH }), ['xn--o3cw4h']);                          // id 가 없으면 URL 이름(57회차 그대로)
  assert.deepEqual(M._hostsOfServerForTest({ id: 'svc-tag-1', host: TH }), ['xn--o3cw4h']);         // 주소 꼴이 아닌 id 는 넣지 않는다
  assert.deepEqual(M._hostsOfServerForTest({ id: 'idrac-x.corp.example', host: 'https://idrac-y.corp.example' }), ['https://idrac-y.corp.example']);   // host 가 관문을 지나면 id 를 보지 않는다
  assert.deepEqual(M._hostsOfServerForTest({ id: 'idrac-x.corp.example', host: 'N/A' }), ['idrac-x.corp.example']);
  assert.deepEqual(M._hostsOfServerForTest({ id: 'idrac-x.corp.example', host: 'https://\u0e4f' }), ['idrac-x.corp.example']);   // 기호뿐인 host(URL 이름 'xn--…' 은 관문 밖)
  // URL 이름이 id 의 변형에 이미 있으면 한 번만(56회차 `!hostVariants(h).includes(c)`)
  assert.deepEqual(M._hostsOfServerForTest({ id: 'xn--o3cw4h', host: `https://${TH}` }), ['xn--o3cw4h']);
  assert.deepEqual(M._hostsOfServerForTest({ id: 'xn--o3cw4h:443', host: `https://${TH}` }), ['xn--o3cw4h:443']);   // id 의 변형('xn--o3cw4h')에 든 URL 이름은 다시 넣지 않는다
  assert.deepEqual(M._hostsOfServerForTest({ id: 'XN--O3CW4H.', host: `https://${TH}` }), ['XN--O3CW4H.']);
});

test('R58S-2 · R58S-3: 사람 꼴의 눈 꼴은 가장자리를 잃으면 넣지 않고 · 사람 꼴은 왕복할 때만', () => {
  const frag = /^(\.|.*\.$)/;   // '.corp.example' · 'idrac-01.' 같은 조각
  for (const h of ['https://xn--o3cw4h.corp.example', 'https://idrac-01.xn--o3cw4h', 'bmc.xn--4dbrk0ce', 'https://xn--mgbaam7a8h.mgmt.example',
    'XN--O3CW4H.corp.example', `https://root@${TH}.corp.example`, `https://${TH}\u3002corp\u3002example`, 'https://xn---db-vml3c0l.lab.example']) {
    const v = M.rackVariants(h);
    assert.ok(!v.some((x) => frag.test(x.trim()) || x.trim() === 'db.lab.example' || x.trim() === '-db.lab.example'), `${h}: ${JSON.stringify(v)}`);
  }
  // 사람 꼴 자체는 다른 화면의 변형에 그대로 · 랙 판에서는 눈이 바꾸는 사람 꼴을 뺀다(R58L-2 — 랙 글은 늘 눈을 거쳐 맞을 수 없다)
  assert.ok(AM.hostVariants('https://xn--o3cw4h.corp.example').includes(`${TH}.corp.example`));
  assert.ok(!M.rackVariants('https://xn--o3cw4h.corp.example').includes(`${TH}.corp.example`));
  assert.ok(M.rackVariants('https://idrac-ab.xn--o3cw4h.example').includes('idrac-ab.   .example'));      // 안쪽만 바뀐 눈 꼴은 그대로(57회차)
  // R58S-3
  assert.equal(AM.urlHumanName('xn--sw01-.corp.example'), '');
  assert.equal(AM.urlHumanName('xn--o3cw4h.corp.example'), `${TH}.corp.example`);
  assert.ok(!AM.hostVariants('https://xn--sw01-.corp.example').includes('sw01.corp.example'));
  assert.equal(AM.addressMatcher(['https://xn--sw01-.corp.example'])('sw01.corp.example'), false);
  assert.equal(AM.scrubHosts('connect ETIMEDOUT sw01.corp.example:443', ['https://xn--sw01-.corp.example']), 'connect ETIMEDOUT sw01.corp.example:443');
});

let ROOM = null;   // 라우트 시험이 만든 전산실(R58L-1 기억 시험이 이어 쓴다)
test('R58S-1 · 2 · 3: 라우트 — 조회 계정 3종 · 시리얼 칸 · 집계', async () => {
  const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  const rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  ROOM = rid;
  let rev = 0; let u = 1;
  const k = await op({ op: 'rack.add', roomId: rid, rev, rack: { name: 'K1', heightU: 40 } }); const rackId = k.body.id; rev = k.body.rev;
  const place = async (label, extra = {}, user = ADMIN) => {
    const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: u, uSize: 1, kind: 'other', label, ...extra } }, user);
    if (p.statusCode === 200) { rev = p.body.rev; u += 1; }
    return p;
  };
  const hidden = ['bmc idrac-th.corp.example', 'idrac-th.corp.example', 'bmc idrac-e2.corp.example', 'bmc idrac-pn.\u0e44\u0e17\u0e22.example x'];
  const shown = ['sw01.corp.example', 'uplink core01.corp.example port 4', 'pdu-a.mgmt.example', 'idrac-77.kr.example', 'web-db.lab.example', 'bmc sw01.corp.example 2'];
  const at = {};
  for (const l of [...hidden, ...shown]) { at[l] = u; assert.equal((await place(l, { model: l })).statusCode, 200, l); }
  for (const user of ACC) {
    const r = (await call('GET /tools/rack/room/:id', { user, params: { id: rid } })).body;
    const lab = (l) => r.places.find((p) => p.uStart === at[l])?.label;
    for (const l of hidden) assert.doesNotMatch(lab(l), /idrac-th|idrac-e2|idrac-pn/, `${user.username}: ${l} → ${lab(l)}`);
    for (const l of shown) assert.equal(lab(l), l, `${user.username}: 공개 이름이 그대로여야 한다 — ${l} → ${lab(l)}`);
  }
  // 집계: 가린 글은 'addr' 로 세고 · 공개 이름은 세지 않는다(57회차 판은 R58S-1 을 0 · R58S-2 를 넘치게 셌다)
  const by = new Map();
  for (const x of (await call('GET /tools/rack/mask-census', { user: ADMIN })).body.samples) by.set(x.text, [...(by.get(x.text) || []), ...x.hits]);
  for (const l of hidden.map((t) => t.replace(TH, '   '))) assert.ok((by.get(l) || []).includes('addr'), `집계가 세지 않음: ${l} ${JSON.stringify([...by.keys()])}`);
  for (const l of shown) assert.ok(!(by.get(l) || []).includes('addr'), `공개 이름을 셈: ${l}`);
  for (const user of [ADMIN, ADM_A]) {
    assert.equal((await place('s1', { serial: 'SN idrac-th.corp.example' }, user)).statusCode, 400, `${user.username} 등록 id 는 시리얼 칸에 못 넣는다`);
    for (const ok of ['SN sw01.corp.example', 'pdu-b.mgmt.example']) {
      const x = await place('s2', { serial: `${ok} ${user.username}` }, user);   // 시리얼은 겹치면 409 — 계정마다 다르게
      assert.equal(x.statusCode, 200, `${user.username} '${ok}' 는 등록 주소가 아니다 — ${x.statusCode} ${JSON.stringify(x.body)}`);
    }
  }
});

// R58L-1(L 재현 · 57회차 고침 ① ③이 만듦): 57회차 기억은 개수 상한만 두어 지금 함대에 없는 host 까지 상한만큼 쥐었다 → 두 세대(쓰는 한 바퀴마다 돌린다 · 두 바퀴 쓰지 않으면 버린다)
//   + 칸 수 · 글자 수 상한(넘치면 그 바퀴의 나머지는 담지 않는다 — 돌리면 상한보다 큰 집합에서 다음 바퀴가 앞쪽을 모두 놓쳤다).
//   랙 판 변형 기억은 세대 색인 빌드에서만 돈다(흡수마다 돌리면 색인을 다시 만들지 않는 요청 두 번에 비었다 — 메인 측정).
test('R58L-1: 랙 판 변형 기억은 색인 빌드에서만 돈다 — 색인을 다시 만들지 않는 조회가 이어져도 남는다', async () => {
  const rid = ROOM;
  assert.ok(rid, '앞 시험의 전산실');
  const get = () => call('GET /tools/rack/room/:id', { user: ACC[0], params: { id: rid } });
  assert.equal((await get()).statusCode, 200);
  const r1 = M._formsMemoForTest().rack;
  assert.ok(r1.cur >= 5, JSON.stringify(r1));   // 퓨니코드 · 태국 등록 host 의 랙 판 변형
  // host 갈래 기억은 흡수 한 바퀴마다 돈다 — 함대에 없는 host(죽은 값)는 한 바퀴 뒤 지난 세대에 홀로 남고 두 바퀴 뒤 버려진다(산 값은 옮겨 지난 세대에서 지운다)
  M._hostsOfServerForTest({ id: 'dead-f', host: 'https://dead-f.xn--o3cw4h.example' });
  assert.equal((await get()).statusCode, 200);
  assert.equal(M._formsMemoForTest().forms.prev, 1, JSON.stringify(M._formsMemoForTest().forms));
  assert.equal((await get()).statusCode, 200);
  assert.equal(M._formsMemoForTest().forms.prev, 0, JSON.stringify(M._formsMemoForTest().forms));
  for (let i = 0; i < 3; i += 1) assert.equal((await get()).statusCode, 200);
  const r2 = M._formsMemoForTest().rack;
  assert.equal(r2.cur + r2.prev, r1.cur + r1.prev, `흡수가 랙 판 변형 기억을 돌렸다 ${JSON.stringify([r1, r2])}`);
  assert.ok(r2.cur >= r1.cur, JSON.stringify([r1, r2]));
  // 색인 빌드(새 재료 → 새 세대)는 돈다 — 기록에 없는 값(죽은 값)은 한 번 빌드 뒤 지난 세대에 남고 두 번째 빌드 뒤 버려진다 · 산 값은 지금 세대로 옮겨 지난 세대에서 지운다
  const edge0 = { id: 'idrac-e2.corp.example', host: `${TH}-2`, name: 'edge-2', serviceTag: 'TAGE20058', vcenterId: 'vc-a' };
  const more = (n) => Array.from({ length: n }, (_, i) => ({ id: `en${i}`, host: `https://idrac-n${i}.xn--o3cw4h.example`, name: `en-${i}`, serviceTag: `TAGN${i}0058`, vcenterId: 'vc-a' }));
  M.rackVariants('https://dead-58.xn--o3cw4h.example');
  RI.setCollectorServers('ca', 'kr', [edge0, ...more(1)]);
  assert.equal((await get()).statusCode, 200);
  const r3 = M._formsMemoForTest().rack;
  assert.equal(r3.prev, 1, `첫 빌드 뒤 지난 세대에는 죽은 값 하나만 ${JSON.stringify(r3)}`);
  assert.ok(r3.cur > r2.cur, JSON.stringify([r2, r3]));
  RI.setCollectorServers('ca', 'kr', [edge0, ...more(2)]);
  assert.equal((await get()).statusCode, 200);
  const r4 = M._formsMemoForTest().rack;
  assert.equal(r4.prev, 0, `두 번째 빌드 뒤 죽은 값은 버려진다 ${JSON.stringify(r4)}`);
  assert.equal(r4.cur, r3.cur + 1, JSON.stringify([r3, r4]));
  M.rackVariants('https://dead-58.xn--o3cw4h.example');
  assert.equal(M._formsMemoForTest().rack.cur, r4.cur + 1);   // 다시 계산해 담는다
});

test('R58L-1: 두 세대 — 두 바퀴 쓰지 않은 host 는 버리고 · 옮긴 값은 지난 세대에서 지우고 · 상한을 넘친 나머지는 담지 않는다', () => {
  const old = M._formsMemoForTest().max;
  const hs = (p, n) => Array.from({ length: n }, (_, i) => ({ id: `${p}${i}`, host: `https://${p}-${i}.mgmt.example` }));
  const miss = (list) => { const n0 = M._typedBodyCallsForTest(); for (const s of list) M._hostsOfServerForTest(s); return M._typedBodyCallsForTest() - n0; };
  try {
    M._setFormsMemoMaxForTest(50);
    const A = hs('ga', 40); const B = hs('gb', 40);
    assert.equal(miss(A), 40);                       // 처음은 값마다 관문 한 번
    assert.equal(miss(A), 0);                        // 같은 바퀴 — 기억
    M._memoTurnForTest();
    assert.equal(miss(B), 40);
    assert.deepEqual(M._formsMemoForTest().forms, { cur: 40, prev: 40, bytes: M._formsMemoForTest().forms.bytes });
    assert.equal(miss(A.slice(0, 10)), 0);           // 지난 세대에서 찾으면 지금 세대로 옮기고 지난 세대에서 지운다
    assert.equal(M._formsMemoForTest().forms.prev, 30);
    assert.equal(M._formsMemoForTest().forms.cur, 50);
    M._memoTurnForTest();
    M._memoTurnForTest();
    assert.equal(miss(A), 40, '두 바퀴 동안 쓰지 않은 host 는 버려진다');
    assert.deepEqual([M._formsMemoForTest().forms.cur, M._formsMemoForTest().forms.prev], [40, 0]);
    // 칸 수 상한: 120대 한 바퀴 → 앞 50대만 담고(돌리지 않는다) · 다음 바퀴는 앞 50대를 맞히고 나머지 70대만 다시 계산
    M._setFormsMemoMaxForTest(50);
    const C = hs('gc', 120);
    assert.equal(miss(C), 120);
    assert.deepEqual([M._formsMemoForTest().forms.cur, M._formsMemoForTest().forms.prev], [50, 0]);
    M._memoTurnForTest();
    assert.equal(miss(C), 70, '상한을 넘친 바퀴에서 그 자리에서 돌리면 다음 바퀴가 앞쪽을 모두 놓친다');
    assert.equal(miss(C), 70);
    // 바이트 상한(열쇠 + 값 + 칸 머리 — 60회차 R60L-1 이 글자 수를 바이트로 바꿨다 · 산수는 rackR60fix1221)
    M._setFormsMemoMaxForTest(1000, 1200);
    miss(hs('gd', 20));
    const f = M._formsMemoForTest().forms;
    assert.ok(f.bytes <= 1200 && f.cur >= 1 && f.cur <= 4, JSON.stringify(f));
    // 랙 판 변형 기억도 같은 장치
    M._setFormsMemoMaxForTest(30);
    for (let i = 0; i < 80; i += 1) M.rackVariants(`https://idrac-${i}.xn--o3cw4h.example`);
    assert.deepEqual([M._formsMemoForTest().rack.cur, M._formsMemoForTest().rack.prev], [30, 0]);
    M._memoTurnForTest();
    for (let i = 0; i < 10; i += 1) M.rackVariants(`https://idrac-${i}.xn--o3cw4h.example`);
    assert.deepEqual([M._formsMemoForTest().rack.cur, M._formsMemoForTest().rack.prev], [10, 20]);
    assert.ok(M.rackVariants('https://idrac-3.xn--o3cw4h.example').includes('idrac-3.   .example'));
  } finally { M._setFormsMemoMaxForTest(); }
  assert.deepEqual(M._formsMemoForTest().max, old);   // 상한 값 자체는 rackR60fix1221 이 바이트 산수로 고정한다(60회차 R60L-2 · 59회차 R59L-1 — 58회차 1<<24 글자는 작았다)
});

// R58L-2(L 재현 · 57회차가 드러냄): 눈 꼴 'idrac-1.   .example' 을 관문이 이름마다 URL 로 읽어 예외 비용이 컸다 → 호스트 자리에 공백이 있으면 URL 을 부르지 않고 ''.
//   같은 답인지는 URL 파서와 무작위로 대조한다(URL 은 입력 끝의 C0 제어 글자 · 공백을 먼저 지운다 — 'ab \x01' 은 'ab' 로 읽힌다).
test('R58L-2: 호스트 자리 공백 — URL 을 부르지 않고 · URL 파서와 같은 답', () => {
  const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
  const ref = (raw) => {
    const rest = raw.trim().replace(SCHEME, '');
    try { let h = new URL(`https://${rest}`).hostname; if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1); return AM.trimTrailingDots(h); } catch { return ''; }
  };
  for (const s of ['https://ab \x01', 'ab \x1f', 'ab \x01 ', 'https://u v@ab.example/x y', 'https://ab.example\\ x', 'https://ab.example? x', 'https://a b.example', `https://idrac-1.   .example`, '\\\\ab \x01']) {
    assert.equal(AM.urlHostStem(s), ref(s), JSON.stringify(s));
  }
  const AL = ['a', 'b', '1', '.', '-', ' ', ' ', '@', '/', '\\', '?', '#', ':', '[', ']', '%', '2', '0', '\t', '\n', '\x01', '\x1f', TH, '\u3002', 'X', '_', '\u00a0', '\u3000', '\ufeff', ':8', 'https://', 'xn--'];
  let seed = 58; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
  let fast = 0;
  for (let k = 0; k < 60000; k += 1) {
    const len = 1 + rnd(14); let s = rnd(3) === 0 ? 'https://' : '';
    for (let j = 0; j < len; j += 1) s += AL[rnd(AL.length)];
    const rest = s.trim().replace(SCHEME, '');
    if (AM._hostSlotHasSpaceForTest(rest)) { fast += 1; assert.equal(ref(s), '', JSON.stringify(s)); }
    if ((k & 7) === 0) { const g = AM.urlHostStem(s); if (g !== '') assert.equal(g, ref(s), JSON.stringify(s)); }   // '' 는 평문 꼴(이름 = 몸)도 — 빠른 길의 '' 는 위 대조가 본다
  }
  assert.ok(fast > 3000, String(fast));
  // 공백 든 호스트 자리는 URL 을 만들지 않는다(기억하지 않은 새 값)
  const Real = globalThis.URL; let made = 0;
  globalThis.URL = class extends Real { constructor(...a) { made += 1; super(...a); } };
  try {
    for (let i = 0; i < 50; i += 1) assert.equal(AM.urlHostStem(`https://idrac-${i}-z.   .example`), '');
    for (const x of ['//idrac-q.   .example', 'https:///idrac-q.   .example', 'https://\\idrac-q.   .example', 'https://u@idrac-q.   .example:443/a', 'idrac-q.   .example?x#y']) assert.equal(AM.urlHostStem(x), '', x);   // 앞 '/' · '\' · 사용자 정보 · 포트 · 경로를 URL 과 같은 자리로
    assert.equal(made, 0);
    assert.equal(AM.urlHostStem(`https://idrac-z.${TH}.example:443/`), 'idrac-z.xn--o3cw4h.example');   // 공백 없는 값은 예전대로 URL 이 읽는다
    assert.equal(made, 1);
  } finally { globalThis.URL = Real; }
});
