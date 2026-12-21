// 랙 실장도 — 2026-12-21 57회차(56회차 수정분 반증) 수정의 서버 몫.
//   R57S-1(S 재현 · 39회차 R39S-1 의 IDN 쪽 덜 고침 — 그 전부터): 등록 주소를 'root@' · 이체 마침표 '。' · '｡' · 퓨니코드로 적으면 사람이 적는 꼴(유니코드 — '관리-07.예시.example')이
//     변형에 없어 조회 계정 3종에 원문 · 시리얼 칸 검사 통과 · 집계가 세지 않음 → `auth/addressMask.js hostForms`(사람 꼴 이름) + `rack/material.js rackVariants`(그 눈 꼴).
//   R57S-2(S 재현 · 51회차 허용 목록부터 — 56회차 R56S-2 의 덜 고침): 공백 든 등록 주소(눈 꼴)가 IP 낱말에 붙으면 IP 낱말이 먼저 토큰이 되어 첫 마디 조각('idrac-ab.')이 남음
//     → 라우트 `textMaskOf` `addr` 가 걸친 낱말을 묶어 토큰 하나로(공백 든 바늘만의 작은 색인 `spIdx`).
//   R57L-1(L 재현 · 56회차 고침 ②가 만듦): 눈이 바꾼 host 가 많으면 흡수 1.7~2.7배 · 범위 관리자 시리얼 칸 검사 3~4배 → host 갈래를 host 글자별로 기억(`formsMemo`).
//   R57L-2(L 재현 · 56회차 고침 ①이 드러냄): 공백 든 숫자 바늘('1 2' · '10 20' · 'unknown 0')이 숫자 든 글에서 처음 맞아 공개 이름이 '(주소 가림)' → 관문이 공백을 마디 구분자로.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { domainToASCII } from 'node:url';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr57fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const AM = await import(`${S}/auth/addressMask.js`);
const TM = await import(`${S}/rack/textMask.js`);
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
const OP_A = U('op-a', 'operator', ['vc-a']); const OP_ALL = U('op', 'operator'); const GUEST = U('guest', 'admin', [], { demoGuest: true });
const ACC = [OP_ALL, OP_A, GUEST];
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');

const TH = '\u0e44\u0e17\u0e22';   // 태국 문자(허용 목록 밖 — 눈이 공백으로)
const KO = (n) => `\uad00\ub9ac-${n}`;   // '관리-NN'
const EX = '\uc608\uc2dc';            // '예시'
const PN_KO = new URL(`https://${KO('11')}.${EX}.example`).hostname;   // 퓨니코드로 적은 한글 주소
registry.importServers([
  { id: 'ko7', name: 'srv-ko7', host: `https://root@${KO('07')}.${EX}.example`, username: 'root', password: 'x', serviceTag: 'SVKO007', vcenterId: 'vc-a' },
  { id: 'ko8', name: 'srv-ko8', host: `https://${KO('08')}\u3002${EX}\u3002example`, username: 'root', password: 'x', serviceTag: 'SVKO008', vcenterId: 'vc-a' },
  { id: 'ko9', name: 'srv-ko9', host: `https://${KO('09')}\uff61${EX}\uff61example`, username: 'root', password: 'x', serviceTag: 'SVKO009', vcenterId: 'vc-a' },
  { id: 'cj5', name: 'srv-cj5', host: 'https://\u7ba1\u7406-05\u3002\u4f8b\u3002example', username: 'root', password: 'x', serviceTag: 'SVCJ005', vcenterId: 'vc-a' },
  { id: 'k11', name: 'srv-k11', host: `https://${PN_KO}`, username: 'root', password: 'x', serviceTag: 'SVKO011', vcenterId: 'vc-a' },
  { id: 'th', name: 'srv-th', host: `https://idrac-ab.${TH}.example`, username: 'root', password: 'x', serviceTag: 'SVTH001', vcenterId: 'vc-a' },
  { id: 'thr', name: 'srv-thr', host: `https://root@idrac-zz.${TH}.example`, username: 'root', password: 'x', serviceTag: 'SVTH003', vcenterId: 'vc-a' },
  { id: 'pn', name: 'srv-pn', host: 'https://idrac-pn.xn--o3cw4h.example', username: 'root', password: 'x', serviceTag: 'SVPN001', vcenterId: 'vc-a' },
  { id: 'n1020', name: 'srv-1020', host: 'https://10\u0e0120', username: 'root', password: 'x', serviceTag: 'SV10201', vcenterId: 'vc-a' },
  { id: 'n2', name: 'srv-n2', host: 'https://idrac-n2.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVN0002', vcenterId: 'vc-a' },
]);
const op = (body, user = ADMIN) => call('POST /tools/rack/op', { user, body });
const room = async (id, user = ADMIN) => (await call('GET /tools/rack/room/:id', { user, params: { id } })).body;
const census = async () => (await call('GET /tools/rack/mask-census', { user: ADMIN })).body;
const hitsOf = (c) => { const by = new Map(); for (const x of c.samples) by.set(x.text, [...(by.get(x.text) || []), ...x.hits]); return by; };
const tok = /^masked-[0-9a-f]{12}$/;

let rid; let rackId; let rev; let u = 1;
const newRack = async (name) => { const k = await op({ op: 'rack.add', roomId: rid, rev, rack: { name, heightU: 60 } }); assert.equal(k.statusCode, 200, JSON.stringify(k.body)); rackId = k.body.id; rev = k.body.rev; u = 1; };
const place = async (label, extra = {}, user = ADMIN) => {
  const p = await op({ op: 'place.add', rackId, rev, place: { face: 'full', uStart: u++, uSize: 1, kind: 'other', label, ...extra } }, user);
  if (p.statusCode === 200) rev = p.body.rev;
  return p;
};

test('R57S-1: 주소 변형에 사람 꼴 이름(유니코드) — root@ · 이체 마침표 · ｡ · 한자 · 퓨니코드로 등록 · 퓨니코드가 없으면 예전 목록 그대로', () => {
  const human = {
    [`https://root@${KO('07')}.${EX}.example`]: `${KO('07')}.${EX}.example`,
    [`https://${KO('08')}\u3002${EX}\u3002example`]: `${KO('08')}.${EX}.example`,
    [`https://${KO('09')}\uff61${EX}\uff61example`]: `${KO('09')}.${EX}.example`,
    'https://\u7ba1\u7406-05\u3002\u4f8b\u3002example': '\u7ba1\u7406-05.\u4f8b.example',
    [`https://${PN_KO}`]: `${KO('11')}.${EX}.example`,
    'https://idrac-pn.xn--o3cw4h.example': `idrac-pn.${TH}.example`,
    'IDRAC-PN.XN--O3CW4H.EXAMPLE.': `idrac-pn.${TH}.example`,   // 평문 꼴(대문자 · 끝 점)도 URL 이 읽는 이름(소문자)으로
  };
  for (const [h, want] of Object.entries(human)) {
    const f = AM.hostForms(h);
    assert.equal(f.human, want, h);
    assert.ok(AM.hostVariants(h).includes(want), h);
    assert.deepEqual(f.list, AM.hostVariants(h), h);
  }
  // 퓨니코드가 없거나 풀 수 없으면 예전 목록 그대로(56회차 판 목록을 그대로 적는다)
  assert.deepEqual(AM.hostVariants('https://idrac-n2.mgmt.example:443/ui'), ['https://idrac-n2.mgmt.example:443/ui', 'idrac-n2.mgmt.example']);
  assert.deepEqual(AM.hostVariants('https://IDRAC-j2\u3002mgmt\u3002example'), ['https://IDRAC-j2\u3002mgmt\u3002example', 'IDRAC-j2\u3002mgmt\u3002example', 'https://idrac-j2\u3002mgmt\u3002example', 'idrac-j2\u3002mgmt\u3002example', 'idrac-j2.mgmt.example']);
  assert.deepEqual(AM.hostVariants('https://xn--zz.example'), ['https://xn--zz.example', 'xn--zz.example']);   // 잘못된 퓨니코드 — URL 은 읽지만 사람 꼴이 없다
  assert.equal(AM.hostForms('10.0.0.5').human, '');
  assert.equal(AM.urlHumanName(''), ''); assert.equal(AM.urlHumanName('idrac-n2.mgmt.example'), ''); assert.equal(AM.urlHumanName('xn--'), '');
  // 랙 판 — 사람 꼴의 눈 꼴(허용 목록 밖 글자는 공백) · 관문(자리표시 · 빈 몸은 넣지 않는다)
  assert.ok(M.rackVariants('idrac-ab.xn--o3cw4h.example').includes('idrac-ab.   .example'));
  assert.ok(M.rackVariants('https://idrac-pn.xn--o3cw4h.example').includes('idrac-pn.   .example'));
  assert.ok(!M.rackVariants('xn--1020-6do').includes('10 20'));        // 눈 꼴 '10 20' 은 자리표시(R57L-2)
  // 눈 꼴이 빈 몸 — 더하지 않는다 · 58회차 R58L-2: 눈이 바꾸는 사람 꼴('ไทย')은 랙 글에서 맞을 수 없는 바늘이라 랙 판에서 뺀다(다른 화면의 `hostVariants` 에는 그대로)
  assert.deepEqual(M.rackVariants('xn--o3cw4h'), AM.hostVariants('xn--o3cw4h').filter((x) => x !== TH));
  assert.ok(AM.hostVariants('xn--o3cw4h').includes(TH));
  assert.deepEqual(M.rackVariants(`https://${KO('08')}\u3002${EX}\u3002example`), AM.hostVariants(`https://${KO('08')}\u3002${EX}\u3002example`));   // 눈이 바꾸지 않는 사람 꼴은 이미 목록에
});

test('R57S-1: 사람 꼴로 적은 등록 주소 — 조회 계정 3종 · 이력 · 판 · 판 상세에서 가리고 집계는 주소로 센다 · 시리얼 칸 입력(전체 · 범위 관리자)은 거절', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  rid = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  rev = 0; await newRack('K1');
  const labs = [
    `bmc ${KO('07')}.${EX}.example`, `bmc ${KO('08')}.${EX}.example`, `bmc ${KO('09')}.${EX}.example`, 'bmc \u7ba1\u7406-05.\u4f8b.example',
    `bmc ${KO('11')}.${EX}.example`, `bmc idrac-zz.${TH}.example`, `bmc idrac-pn.${TH}.example`, `${KO('07')}.${EX}.example`,
  ];
  const ids = [];
  for (const l of labs) { const p = await place(l, { model: `U3 ${l}` }); assert.equal(p.statusCode, 200, JSON.stringify(p.body)); ids.push(p.body.id); }
  const leak = new RegExp(`\uad00\ub9ac|\u7ba1\u7406|idrac-zz|idrac-pn|xn--`, 'i');
  for (const user of ACC) {
    const r = await room(rid, user);
    for (const [i, id] of ids.entries()) {
      const p = r.places.find((x) => x.id === id);
      assert.doesNotMatch(p.label, leak, `${user.username} ${labs[i]} → ${p.label}`); assert.doesNotMatch(p.model, leak, `${user.username} ${p.model}`);
    }
    assert.match(r.places.find((x) => x.id === ids[0]).label, /^bmc masked-[0-9a-f]{12}$/);   // 숫자 든 주소 낱말은 토큰(다른 주소와 같게)
    assert.equal(r.places.find((x) => x.id === ids[5]).label, 'bmc (주소 가림)');               // 눈 꼴(공백 든 바늘)
    assert.doesNotMatch(JSON.stringify(r.logs), leak, user.username);
    const v = (await call('GET /tools/rack/versions', { user, query: { corp: 'kr' } })).body;
    assert.equal(v.ok, true); assert.doesNotMatch(JSON.stringify(v.versions), leak, user.username);
    for (const x of v.versions.slice(0, 3)) {
      const d = (await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(x.id) }, query: { corp: 'kr' } })).body;
      assert.doesNotMatch(JSON.stringify(d), leak, `${user.username} ${x.id}`);
    }
  }
  const adm = await room(rid, ADMIN);
  assert.equal(adm.places.find((x) => x.id === ids[0]).label, labs[0]);   // 관리자는 원문
  const by = hitsOf(await census());
  for (const t of labs.map((l) => (/idrac-/.test(l) ? l.replace(TH, '   ') : l))) assert.ok((by.get(t) || []).includes('addr'), t);
  // 시리얼 칸 입력 — 전체 범위 관리자(함대 색인) · 범위 관리자(scopedSerialHostHit) 둘 다 거절
  for (const [user, ser] of [[ADMIN, `SN ${KO('07')}.${EX}.example`], [ADM_A, `SN ${KO('08')}.${EX}.example`], [ADMIN, `SN idrac-zz.${TH}.example`], [ADM_A, `SN idrac-pn.${TH}.example`], [ADM_A, `SN ${KO('11')}.${EX}.example`]]) {
    const x = await place('x', { serial: ser }, user);
    assert.equal(x.statusCode, 400, `${user.username} ${ser} ${JSON.stringify(x.body)}`); assert.match(x.body.reason, /등록된 관리 주소/);
  }
  const servers = registry.listRegistry();
  for (const ser of [`SN ${KO('09')}.${EX}.example`, `SN idrac-pn.${TH}.example`, 'SN \u7ba1\u7406-05.\u4f8b.example']) assert.equal(await M.scopedSerialHostHit([ser], servers), true, ser);
  assert.equal(await M.scopedSerialHostHit([`SN ${KO('99')}.${EX}.example`], servers), false);
});

test('R57S-1: 랙 판 변형(사람 꼴의 눈 꼴)은 동기 색인 · 조각 색인 · 집계 첫 마디가 같이 쓴다', async () => {
  const pn = `https://${domainToASCII(`idrac-${TH}-pn.example`)}`;
  const hs = [pn, `https://idrac-zz.${TH}.example`, `https://root@idrac-qq.${TH}.example`, `https://${KO('17')}\u3002${EX}\u3002example`, 'https://idrac-n2.mgmt.example'];
  const a = M.hostIndexOf(hs); const b = await M.hostIndexOfAsync(hs, async () => {});
  const sorted = (x) => [...x].sort();
  assert.deepEqual(sorted(a.addrSet), sorted(b.addrSet));
  assert.deepEqual(sorted(a.hostIdx.set), sorted(b.hostIdx.set));
  assert.deepEqual(sorted(a.spIdx.set), sorted(b.spIdx.set));
  const eye = M.rackVariants(pn).filter((v) => /\s/.test(v));
  assert.equal(eye.length, 1, JSON.stringify(M.rackVariants(pn)));   // 사람 꼴('idrac-ไทย-pn.example')의 눈 꼴
  assert.ok(a.addrSet.has(eye[0]) || [...a.addrSet].some((x) => x === eye[0].toLowerCase()), JSON.stringify(sorted(a.addrSet)));
  const labs = await M.firstLabelsOf([pn], async () => {});
  assert.ok([...labs].some((l) => /^idrac-\s+-pn$/.test(l)), JSON.stringify([...labs]));   // 눈 꼴의 첫 마디(글은 눈을 거쳐 비교한다)
});

test('R57S-2: 공백 든 등록 주소(눈 꼴)가 IP 낱말에 붙으면 걸친 낱말을 묶어 토큰 하나로 — 첫 마디 조각을 남기지 않는다', async () => {
  await newRack('K2');
  const labs = [
    `bmc idrac-ab.${TH}.example(10.20.30.40)`, `bmc idrac-ab.${TH}.example,10.20.30.41`, `bmc idrac-ab.${TH}.example/10.20.30.42`,
    `bmc idrac-ab.${TH}.example/fe80::1`, `[idrac-ab.${TH}.example 10.20.30.9]`, `U12 idrac-ab.${TH}.example`, `x 10.1.1.1 idrac-ab.${TH}.example(10.20.30.43) y`,
  ];
  const ids = [];
  for (const l of labs) { const p = await place(l); assert.equal(p.statusCode, 200); ids.push(p.body.id); }
  for (const user of ACC) {
    const r = await room(rid, user);
    const got = ids.map((id) => r.places.find((x) => x.id === id).label);
    for (const g of got) assert.doesNotMatch(g, /idrac|example|\.\s/i, `${user.username} ${g}`);
    assert.match(got[0], /^bmc masked-[0-9a-f]{12}$/);
    assert.match(got[4], /^\[\(주소 가림\) masked-[0-9a-f]{12}\]$/);   // 실제 공백으로 떨어진 IP 는 따로(56회차 판 그대로)
    assert.equal(got[5], 'U12 (주소 가림)');                            // IP 낱말이 없으면 56회차 판 그대로
    assert.match(got[6], /^x masked-[0-9a-f]{12} masked-[0-9a-f]{12} y$/);
    assert.doesNotMatch(JSON.stringify(r.logs), /idrac-ab/i, user.username);
  }
});

test('R57S-2: 묶기는 걸침이 있을 때만 — 무작위 글에서 걸침이 없으면 56회차 판(묶기 없음)과 같은 답 · 걸침이 있으면 바늘 조각이 남지 않는다', () => {
  const hosts = ['https://idrac-ab.   .example', 'idrac-ab.xn--o3cw4h.example', 'https://idrac-n2.mgmt.example', 'https://zz-q.   .   .corp', 'https://k9 x.mgmt'];
  const ix = M.hostIndexOf(hosts);
  assert.ok(ix.spIdx.set.size >= 3 && ix.spIdx.set.size < ix.hostIdx.set.size, String(ix.spIdx.set.size));
  for (const k of ix.spIdx.set) assert.match(k, /\S\s+\S/);
  const tmNew = RT._textMaskOfForTest({ admin: false, showSerial: true, ix });
  const tmOld = RT._textMaskOfForTest({ admin: false, showSerial: true, ix: { ...ix, spIdx: { set: new Set(), lens: [] } } });   // 걸침을 보지 않는 판 = 56회차 판
  const tmAll = RT._textMaskOfForTest({ admin: false, showSerial: true, ix: { addrSet: ix.addrSet, hostIdx: ix.hostIdx } });  // spIdx 없는 색인 — 전체 색인으로 같은 답
  const parts = ['idrac-ab.   .example', 'zz-q.   .   .corp', 'k9 x.mgmt', 'idrac-n2.mgmt.example', '10.20.30.4', '10.20.30.45', '(', ')', ',', '/', '[', ']', ' ', '  ', 'bmc', 'fe80::1', 'U3', 'x', ':443', '.'];
  let seed = 57; const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 16) % n; };
  const spans = (t) => TM.needleSpans(t, ix.spIdx);
  let same = 0; let glued = 0;
  for (let i = 0; i < 6000; i += 1) {
    let t = ''; const n = 1 + rnd(7); for (let j = 0; j < n; j += 1) t += parts[rnd(parts.length)];
    const a = tmNew.text(t); const b = tmOld.text(t);
    assert.equal(tmAll.text(t), a, JSON.stringify(t));
    // 걸침 판정(시험이 따로): 공백 든 바늘 구간이 닿는 낱말 중 하나라도 IP 낱말(숫자 · 콜론이 들고 56회차 판이 토큰으로 바꾼 낱말)인가
    const words = [...t.matchAll(/\S+/g)].map((m) => [m.index, m.index + m[0].length, m[0]]);
    const tokenWord = (w) => /[\d:]/.test(w[2]) && tmOld.text(w[2]) !== w[2] && /masked-/.test(tmOld.text(w[2]));
    const crosses = spans(t).some(([s0, e0]) => words.some((w) => w[0] < e0 && w[1] > s0 && tokenWord(w)));
    if (!crosses) { assert.equal(a, b, JSON.stringify(t)); same += 1; } else {
      glued += 1;
      assert.notEqual(a, b, JSON.stringify(t));
      assert.doesNotMatch(a, /idrac-ab|zz-q|k9 x/, JSON.stringify([t, a]));
    }
  }
  assert.ok(same > 3000 && glued > 300, JSON.stringify({ same, glued }));
  // 묶음 토큰은 걸친 낱말 구간 통째(접은 글)의 토큰 — 첫 낱말만의 토큰이 아니다(그러면 이름 칸 · 다른 글의 같은 주소와 토큰이 갈린다)
  assert.equal(tmNew.text('bmc idrac-ab.   .example(10.20.30.40) y'), `bmc ${AM.maskedIdToken('idrac-ab.   .example(10.20.30.40)')} y`);
  assert.equal(tmNew.text('x 10.1.1.1 IDRAC-AB.   .example,10.20.30.41'), `x ${tmOld.text('10.1.1.1')} ${AM.maskedIdToken('IDRAC-AB.   .example,10.20.30.41')}`);   // 토큰 재료는 접은 글(대소문자는 그대로 — 낱말 하나 토큰과 같은 규칙)
});

test('R57L-2: 공백도 마디 구분자 — 공백 든 숫자 · 자리표시 host 는 바늘이 아니다(공개 이름 그대로 · 시리얼 받음) · URL 이름은 그대로 재료 · 이름 마디가 있으면 주소', async () => {
  for (const host of ['1 2', '10 20', 'unknown 0', 'N/A 0', '1-2 3', 'x x']) assert.deepEqual(M._hostsOfServerForTest({ host }), [], host);
  assert.deepEqual(M._hostsOfServerForTest({ host: 'https://10\u0e0120' }), ['xn--1020-6do']);   // 눈 꼴 '10 20' 은 자리표시 · 수집이 붙는 이름은 주소
  assert.deepEqual(M._hostsOfServerForTest({ host: 'https://unknown\u0e010' }), ['xn--unknown0-foz']);
  assert.deepEqual(M._hostsOfServerForTest({ host: `https://idrac-ab.${TH}.example` }), ['https://idrac-ab.   .example', 'idrac-ab.xn--o3cw4h.example']);
  assert.deepEqual(M._hostsOfServerForTest({ host: 'web 01' }), ['web 01']);   // 이름 마디가 있으면 주소(그 전과 같음)
  assert.deepEqual(M._hostsOfServerForTest({ host: TH }), ['xn--o3cw4h']);   // 눈 꼴은 빈 몸 — URL 이름은 주소(55회차 'https://' 바늘은 여전히 없다)
  // 기호뿐인 등록은 URL 이 이름을 만들어도 주소가 아니다 — id 갈래로(40회차 R40L-1 그대로)
  //   눈이 공백으로 바꾸는 기호(태국 · 아랍 문장 부호 — 정리한 host 가 관문에서 떨어지고 URL 이 'xn--94c' 를 만든다)도 원문 관문이 막는다
  for (const host of ['\u2014', 'https://\u2014', '\u203b', 'https://\u0e4f', 'https://\u06de', '\u0e5b', 'https://\u0e4f\u0e4f']) assert.deepEqual(M._hostsOfServerForTest({ host, id: 'idrac-id.corp.example' }), ['idrac-id.corp.example'], host);
  // 알려진 여러 낱말 자리표시의 표기 변형(끝 점 · 마디 점)은 공백 규칙보다 먼저 영숫자 비교가 거른다 — 공백 규칙이 먼저면 'Not' · 'To' 가 이름 마디라 주소가 된다
  for (const host of ['Not Specified.', 'To Be Filled By O. E. M.', 'System Serial Number.', 'Default String.']) assert.deepEqual(M._hostsOfServerForTest({ host }), [], host);
  // 공백 든 숫자 host 가 관문에서 떨어지면 id 갈래로(전과 같음)
  assert.deepEqual(M._hostsOfServerForTest({ host: '1 2', id: 'srv-e1.mgmt.example' }), ['srv-e1.mgmt.example']);
  RI.setCollectorServers('ca', 'kr', ['1 2', 'unknown 0', '10 20'].map((host, i) => ({ id: `SVE${i}`, name: `edge-${i}`, host, serviceTag: `TAGE${i}0057`, vcenterId: 'vc-a' })));
  await newRack('K3');
  const labels = ['랙 1 2', 'A 1 2', '슬롯 1 2 예비', 'phone unknown 0 spare', 'PDU 10 20 A', 'web-01 slot 1 2', `PDU 10\u0e0120 A`];
  const ids = [];
  for (const l of labels) { const p = await place(l); assert.equal(p.statusCode, 200); ids.push(p.body.id); }
  const pk = await place('bmc xn--1020-6do'); assert.equal(pk.statusCode, 200);
  for (const user of ACC) {
    const r = await room(rid, user);
    assert.deepEqual(ids.map((id) => r.places.find((x) => x.id === id).label), [...labels.slice(0, 6), 'PDU 10 20 A'], user.username);
    assert.match(r.places.find((x) => x.id === pk.body.id).label, /^bmc masked-[0-9a-f]{12}$/, user.username);   // 수집이 붙는 이름은 가린다
  }
  for (const ser of ['SN 1 2', '10 20', 'unknown 0']) { const x = await place('s', { serial: ser }); assert.equal(x.statusCode, 200, `${ser} ${JSON.stringify(x.body)}`); }
  const x = await place('s', { serial: 'SN xn--1020-6do' }); assert.equal(x.statusCode, 400);
  RI.setCollectorServers('ca', 'kr', []);
});

test('R57L-1: host 갈래는 host 글자별로 기억 — 같은 host 를 다시 볼 때 관문 · URL 읽기를 다시 하지 않는다(흡수 · 범위 관리자 시리얼 칸 검사)', async () => {
  const fleet = Array.from({ length: 200 }, (_, i) => ({ id: `e${i}`, host: i % 2 ? `https://idrac-${i}.${TH}.example` : `https://idrac-${i}.mgmt.example` }));
  const n0 = M._typedBodyCallsForTest();
  const m1 = M.fleetMaterial(fleet);
  const n1 = M._typedBodyCallsForTest();
  assert.ok(n1 - n0 >= 200, String(n1 - n0));   // 처음에는 값마다 관문
  const m2 = M.fleetMaterial(fleet);
  assert.equal(M._typedBodyCallsForTest() - n1, 0, '두 번째 흡수는 관문을 다시 돌지 않는다(56회차 판: 서버마다 1~3번)');
  assert.deepEqual(m2, m1);
  assert.equal(m1.hosts.length, 300);   // 태국 100대는 눈 꼴 + URL 이름 둘
  assert.equal(M._hostsOfServerForTest(fleet[1]), M._hostsOfServerForTest({ id: 'other', host: fleet[1].host }));   // 같은 배열(기억)
  assert.ok(Object.isFrozen(M._hostsOfServerForTest(fleet[1])));
  assert.equal(await M.scopedSerialHostHit(['SN nothing-here.example'], fleet), false);   // 첫 검사는 사람 꼴의 눈 꼴 관문을 한 번씩(태국 URL 이름)
  const n2 = M._typedBodyCallsForTest();
  assert.equal(await M.scopedSerialHostHit(['SN nothing-here-2.example'], fleet), false);
  assert.equal(M._typedBodyCallsForTest() - n2, 0, '다음 쓰기부터는 관문을 다시 돌지 않는다');
  // 기억 상한 — 한 세대는 상한까지만 담는다(상주는 두 세대 — 58회차 R58L-1 이 개수 하나뿐인 상한을 두 세대 + 글자 수로 바꿨다 · rackR58fix1221)
  const old = M._formsMemoForTest().max;
  M._setFormsMemoMaxForTest(50);
  try {
    M.fleetMaterial(Array.from({ length: 120 }, (_, i) => ({ id: `c${i}`, host: `https://cap-${i}.mgmt.example` })));
    const f = M._formsMemoForTest().forms;
    assert.ok(f.cur <= 50 && f.prev <= 50, JSON.stringify(f));
    // 사람 꼴의 눈 꼴도 같은 상한(퓨니코드 이름이 많은 엣지 홍수)
    for (let i = 0; i < 120; i += 1) M.rackVariants(`https://idrac-${i}.${TH}.example`);
    const e = M._formsMemoForTest().rack;   // 58회차: 사람 꼴이 있는 host 의 랙 판 변형 기억(눈 꼴 기억을 대신한다)
    assert.ok(e.cur >= 1 && e.cur <= 50 && e.prev <= 50, JSON.stringify(e));
  } finally { M._setFormsMemoMaxForTest(); }
  assert.deepEqual(old, M._formsMemoForTest().defaults);   // 상한 값 자체는 rackR60fix1221 이 바이트 산수로 고정한다(60회차 R60L-2 — 59회차 글자 수 산수를 대체)
  // 사람 꼴 이름 기억(`urlHumanName` — 공용 · urlHostStem 과 같은 상한 10만)도 넘으면 비운다 — 풀 수 없는 'xn--' 이름('' 로 기억)도 센다
  for (let i = 0; i <= 100000; i += 1) AM.urlHumanName(`h${i}.xn--zz`);
  const hs = AM._humanMemoSizeForTest();
  assert.ok(hs >= 1 && hs <= 100000, String(hs));
});
