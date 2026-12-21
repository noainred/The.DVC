// 랙 실장도 — 비관리자 판본 가림의 **표기 행렬 × 응답 4경로**(2026-11-26 3회차 점검 보안 축 · 개선 제안 1).
//   가림 판정을 고칠 때 앞 회차에 닫은 표기가 다시 열리는 것을 막는다(3회차 1번 — 2회차 수정이 '[BMC]10.20.31.11' 을 다시 열었다).
//   각 표기를 표시 이름으로 놓고, 전산실 조회(places · logs) · 판 목록 · 판 글 · 판 차이 전부에서 비밀 글자가 없는지 본다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackmatrix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const remoteInv = await import(`${S}/collector/remoteInventory.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const TM = await import(`${S}/rack/textMask.js`);
const { normKey, isKeySep } = await import(`${S}/insights/serialKey.js`);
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
registry.importServers([
  { id: '10.20.30.4', name: '10.20.30.4', host: '10.20.30.4', username: 'root', password: 'x', serviceTag: 'IPA0004', vcenterId: 'vc-a' },
  { id: '10.20.30.41', name: '10.20.30.41', host: '10.20.30.41', username: 'root', password: 'x', serviceTag: 'IPA0041', vcenterId: 'vc-a' },
  { id: 's-a', name: 'srv-a', host: 'https://idrac-a1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVA0001', vcenterId: 'vc-a' },
  // 38회차 R38S-1: 끝 점(DNS 절대 이름)으로 등록한 주소 — 점 없이 적은 글도 같은 이름이다
  { id: 's-dot', name: 'srv-dot', host: 'https://idrac-d1.mgmt.example.', username: 'root', password: 'x', serviceTag: 'SVD0001', vcenterId: 'vc-a' },
  // 39회차 R39S-1: 이체 마침표('。' · '｡')로 등록한 주소 — URL 이 'idrac-e1.mgmt.example' 로 읽어 같은 장비에 붙는다
  { id: 's-ideo', name: 'srv-ideo', host: 'https://idrac-e1。mgmt。example', username: 'root', password: 'x', serviceTag: 'SVE0001', vcenterId: 'vc-a' },
  { id: 's-half', name: 'srv-half', host: 'idrac-f1.mgmt.example｡', username: 'root', password: 'x', serviceTag: 'SVF0001', vcenterId: 'vc-a' },
  // 40회차 R40S-1: 빈 포트 · '?' · 스킴 뒤 '/' 가 더 붙은 등록 — URL 이 'idrac-g1.mgmt.example' 등으로 읽어 같은 장비에 붙는다
  { id: 's-colon', name: 'srv-colon', host: 'idrac-g1.mgmt.example:', username: 'root', password: 'x', serviceTag: 'SVG0001', vcenterId: 'vc-a' },
  { id: 's-query', name: 'srv-query', host: 'https://IDRAC-H1.Mgmt.Example', username: 'root', password: 'x', serviceTag: 'SVH0001', vcenterId: 'vc-a' },   // '?x' 는 아래에서 옛 판 저장값으로
  { id: 's-slash', name: 'srv-slash', host: 'https:///idrac-l1.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVL0001', vcenterId: 'vc-a' },
  // 40회차 R40L-1: 기호뿐인 host('—' — URL 은 'xn--8ug' 로 읽는다)는 주소가 아니다 — id 의 FQDN 이 재료(14회차 M14-2)
  { id: 'idrac-m1.mgmt.example', name: 'srv-dash', host: '—', username: 'root', password: 'x', serviceTag: 'SVM0001', vcenterId: 'vc-a' },
  // 2회차 반증 C2 · C3: 짧은 등록 주소 · 4자 태그 · 자리표시 태그(범위 밖 vCenter 의 서버 — 재료는 등록부 전체에서 모은다)
  { id: 's-kr1', name: 'srv-kr1', host: 'kr1', username: 'root', password: 'x', serviceTag: 'TEST', vcenterId: 'vc-b' },
  { id: 's-esx', name: 'srv-esx', host: 'esx-07', username: 'root', password: 'x', serviceTag: 'None', vcenterId: 'vc-b' },
  { id: 's-bm9', name: 'srv-bm9', host: 'bm9x', username: 'root', password: 'x', serviceTag: 'Default string', vcenterId: 'vc-b' },
]);
// 66회차 R66S-1: 등록부가 '?' · '#' 든 주소를 거절한다(수집이 뒤에 Redfish 경로를 잇는다) — 옛 판이 저장한 값은 남아 있으므로 파일에 직접 넣어 가림을 그대로 본다
{
  const file = path.join(tmp, 'idrac.json'); const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const s of j.servers) if (s.id === 's-query') s.host = 'https://IDRAC-H1.Mgmt.Example?x';
  fs.writeFileSync(file, JSON.stringify(j)); const t = new Date(Date.now() + 5000); fs.utimesSync(file, t, t);
  assert.equal(registry.loadRegistry().find((s) => s.id === 's-query')?.host, 'https://IDRAC-H1.Mgmt.Example?x', '옛 저장값 그대로');
}
// host 없이 올라온 원격 서버 — id 가 서비스 태그(주소 아님)
remoteInv.setCollectorServers('edge-kr', 'kr', [{ id: 'EDG2222', name: 'edge-two', serviceTag: 'EDG2222', datacenterId: 'kr', vcenterId: 'vc-a' }]);
const op = (body) => call('POST /tools/rack/op', { user: ADMIN, body });

// [표시 이름, 응답 어디에도 없어야 하는 글자(소문자) …]
const ADDR_ROWS = [
  ['[BMC]10.20.31.11', '10.20.31.11'], ['[예비]10.20.31.12', '10.20.31.12'], ['sw [MGMT]10.20.31.13 rear', '10.20.31.13'], ['[[x]]10.20.31.38', '10.20.31.38'],
  ['sw 10.20.30.45 rear', '30.45', '가림)5'], ['10.20.30.46', '30.46', '가림)6'], ['sw 110.20.30.41 rear', '20.30.41', '1(주소'],
  ['https://[2001:db8::a14]/ui', '2001:db8'], ['kvm https://[2001:db8::a15]:8443', '2001:db8'], ['net 2001:db8::a16/64', '2001:db8'],
  ['bmc fe80::a17%eth0', 'fe80::a17'], ['bmc ip=2001:db8::a18', '2001:db8'], ['bmc(2001:db8::a19)', '2001:db8'], ['[bmc]fe80::a06', 'fe80::a06'],
  ['node.10.20.30.97', '10.20.30.97'], ['10.20.30.99.', '10.20.30.99'], ['gw 10.20.30.98.nip.io', '10.20.30.98'], ['mgmt 10.20.30.50:443', '10.20.30.50'],
  ['bmc IDRAC-A1.MGMT.EXAMPLE rear', 'idrac-a1', 'mgmt.example'], ['see https://idrac-a1.mgmt.example/ui', 'idrac-a1'],
  // 엄격한 IPv6(2회차 반증 C3 가)에서도 가려야 하는 꼴: 줄이지 않은 표기 · 끝에 문장 부호 콜론 · MAC
  ['v6 2001:db8:0:0:0:0:0:a23 full', '2001:db8'], ['bmc fe80::a24: note', 'fe80::a24'], ['nic 0a:1b:2c:3d:4e:5f up', '0a:1b:2c'],
  // 점 없는 짧은 등록 주소는 호스트 이름 낱말 통째일 때 가린다(C3 나)
  ['ssh bm9x now', 'bm9x'], ['(bm9x)', 'bm9x'], ['down: bm9x.', 'bm9x'], ['see bm9x.mgmt.corp', 'bm9x'], ['root@bm9x:22', 'bm9x'],
  // 4회차 점검 보안 2 · 정확성 1: 이름표 · 포트가 콜론으로 붙은 IPv6 · MAC(구간의 마디 묶음으로 판정)
  ['ip:2001:db8::a31', '2001:db8::a31'], ['bmc mgmt:fe80::a32 rear', 'fe80::a32'], ['mac:0c:42:a1:dd:ee:01', '42:a1:dd'], ['nic MAC:0a:1b:2c:3d:4e:6f', '1b:2c:3d'],
  ['v6 2001:db8:0:0:0:0:0:a33:8443 port', '2001:db8:0'], ['fe80::a34:end', 'fe80::a34'], ['주소:2001:db8::a3b', '2001:db8::a3b'],
  // 4회차 점검 보안 3: 한글 조사 · 접미가 붙어도 낱말 경계다(글자 갈래가 바뀌는 자리)
  ['bmc fe80::a35에 연결', 'fe80::a35'], ['bm9x에 연결된 스위치', 'bm9x'], ['idrac-a1.mgmt.example의 예비', 'idrac-a1'], ['10.20.30.61번 장비', '10.20.30.61'],
  // 4회차 점검 보안 5: 'masked-' 로 시작하는 낱말도 원문이다
  ['masked-10.20.30.62 rear', '10.20.30.62'], ['masked-10.20.30.63', '10.20.30.63'],
  // 38회차 R38S-1: 끝 점으로 등록한 주소를 점 없이 · 대문자로 적은 글
  ['bmc idrac-d1.mgmt.example rear', 'idrac-d1'], ['see https://IDRAC-D1.Mgmt.Example/ui', 'idrac-d1'],
  // 39회차 R39S-1: 이체 마침표로 등록한 주소를 정상 표기 · 대문자로 적은 글
  ['bmc idrac-e1.mgmt.example rear', 'idrac-e1'], ['see https://IDRAC-E1.Mgmt.Example/ui', 'idrac-e1'], ['bmc idrac-f1.mgmt.example rear', 'idrac-f1'],
  // 40회차 R40S-1: 빈 포트 · '?' · 스킴 뒤 '/' 가 더 붙은 등록 주소를 정상 표기 · 대문자로 적은 글
  ['bmc idrac-g1.mgmt.example rear', 'idrac-g1'], ['see https://idrac-h1.mgmt.example/ui', 'idrac-h1'], ['kvm IDRAC-L1.mgmt.example', 'idrac-l1'],
  // 40회차 R40L-1: host 가 기호뿐인 서버의 id(FQDN)
  ['bmc idrac-m1.mgmt.example rear', 'idrac-m1'],
];
const KEEP_ROWS = ['가상화서버 #2 (12U)', '점검 12:30 예정', 'fw 1.2.3', 'Unity array (예비)', 'face cafe deadbeef',   // 그대로 보여야 하는 이름
  // 2회차 반증 C3 가: 시각 · 포트 · 콜론이 든 이름은 IPv6 가 아니다
  '백업 12:30:45 시작', 'port 1:2:3 uplink', 'AB:CD', 'std::string note',
  // C3 나: 등록 주소 ‘kr1’ · ‘esx-07’ 이 다른 이름의 일부일 때
  'KR1-A02 spare', 'esx-070 spare', 'KR-ESX-07 patch', 'submkr1x tape',
  // C2: 4~5자 시리얼(AB12 · 4210 · 1001 · A1U1)이 낱말들에 걸친 조각 · 자리표시 태그(None · Default string)
  'rack-a b1 2u', 'lab 12 switch', 'rack-42 10G switch', 'row 10 01 pdu', 'phone-01 none', 'use default string here'];
// 48회차 R48S-1: 보이지 않는 글자가 낀 주소(등록부 이름을 미리 채운 표시 이름 등) — [보낸 글, 저장된 글(관리자), 응답 어디에도 없어야 하는 글자]
//   48회차 전에는 정리가 그 글자를 공백으로 바꿔 '10.20 .31.71' 로 저장했고 가림이 주소로 읽지 못했다(비밀 글자는 띄운 꼴에도 남는 조각).
const INVIS_ROWS = [
  ['bmc 10.20\u200b.31.71 rear', 'bmc 10.20.31.71 rear', '31.71'], ['10.20\u00ad.31.72', '10.20.31.72', '31.72'],
  ['kvm 10.20\u2060.31.73\ufe0f', 'kvm 10.20.31.73', '31.73'], ['bmc idrac\u200b-a1.mgmt.example', 'bmc idrac-a1.mgmt.example', '-a1.mgmt'],
];
const SHORT_SERIALS = [['short-one', 'AB12'], ['short-two', '4210'], ['short-three', '1001'], ['short-four', 'A1U1']];
const SER_ROWS = [   // [표시 이름, 시리얼] — 시리얼을 가리는 판본에만 해당
  ['node QX7 13 K9Z', 'QX713K9Z'], ['node RT5 44　ZZ9', 'RT544ZZ9'], ['node AB-CD_EF.GH:12', 'ABCDEFGH12'], ['pair of abcdefgh12', 'ZZ-FILL-01'],
  // 4회차 점검 보안 3: 한글 조사 · 접미가 붙은 시리얼(구분자로 띄운 것 · 5자 짧은 키) · 보안 1: 비 ASCII 글자가 든 시리얼은 자리표시가 아니다
  ['QK7-13Z9번 서버', 'QK713Z9'], ['RR5ZK의 예비', 'RR5ZK'], ['spare 자산9234 box', '자산9234'], ['랙 자산가나다라', '자산가나다라'], ['본사-0000 예비', '본사-0000'],
];

let roomId; let rev;
const views = async (user) => {
  const room = (await call('GET /tools/rack/room/:id', { user, params: { id: roomId } })).body;
  const list = (await call('GET /tools/rack/versions', { user, query: { corp: 'kr' } })).body;
  const details = [];
  for (const v of list.versions) details.push((await call('GET /tools/rack/versions/:vid', { user, params: { vid: String(v.id) }, query: { corp: 'kr' } })).body);
  return { room, list, details };
};
// [r6 제안] 헛돌던 두 경로를 바꾼다 — '전산실 미배치'(비관리자에게 늘 빈 배열) · link?.name(늘 undefined) 대신 **전산실 응답 전체**를 보고,
//   '판 차이' 는 이름만이 아니라 항목 통째(위치 글 · 칸 이름 포함)를 본다. restore 는 아래 구조 시험이 null 임을 직접 고정한다.
const paths = (v) => ({
  '전산실 places': JSON.stringify(v.room.places.map((p) => p.label)), '전산실 응답 전체': JSON.stringify({ ...v.room, limits: undefined }),
  '전산실 이력': JSON.stringify(v.room.logs.map((l) => l.detail)), '판 목록': JSON.stringify(v.list.versions.map((x) => x.detail)),
  '판 글': JSON.stringify(v.details.map((d) => d.version.detail)), '판 차이': JSON.stringify(v.details.map((d) => [d.changes, d.restore])),
});

test('준비: 표기마다 장비 하나씩(관리자) — 랙 둘에 나눠 놓는다', async () => {
  const s = (await op({ op: 'site.add', corpId: 'kr', name: 'S' })).body.id;
  roomId = (await op({ op: 'room.add', siteId: s, name: 'R' })).body.id;
  // 랙 셋(한 랙에 40대) — 38회차에 표가 80대를 넘어 셋째 랙을 더했다
  const racks = []; rev = 0;
  for (const name of ['A1', 'A2', 'A3']) { const k = await op({ op: 'rack.add', roomId, rev, rack: { name, heightU: 42 } }); racks.push(k.body.id); rev = k.body.rev; }
  const all = [...ADDR_ROWS.map((r) => ({ label: r[0] })), ...KEEP_ROWS.map((label) => ({ label })), ...SER_ROWS.map(([label, serial]) => ({ label, serial, kind: 'storage' })),
    { label: 'EDG2222', serial: 'EDG2222', kind: 'server' }, { label: 'spare EDG2222', kind: 'other' },
    ...SHORT_SERIALS.map(([label, serial]) => ({ label, serial, kind: 'storage' })),
    { label: 'idrac-AB12 spare', kind: 'other' }, { label: 'latest test box', kind: 'other' }, { label: 'lab12 glued', kind: 'other' },
    ...INVIS_ROWS.map(([label]) => ({ label, kind: 'other' }))];
  for (const [i, x] of all.entries()) {
    const p = await op({ op: 'place.add', rackId: racks[Math.floor(i / 40)], rev, place: { face: 'full', uStart: (i % 40) + 1, uSize: 1, kind: 'other', ...x } });
    assert.equal(p.statusCode, 200, `${x.label}: ${JSON.stringify(p.body)}`); rev = p.body.rev;
  }
});

test('주소 표기 행렬: 비관리자 판본의 모든 경로에 원문 · 반쪽 가림이 없다(전체 범위 · 범위 계정)', async () => {
  for (const user of [OP_ALL, OP_A]) {
    const ps = paths(await views(user));
    for (const [label, ...secrets] of ADDR_ROWS) for (const sec of secrets) for (const [where, text] of Object.entries(ps)) {
      assert.ok(!text.toLowerCase().includes(sec), `${user.username} · ${where}: 표기 ‘${label}’ 의 ‘${sec}’ 가 남았다`);
    }
    for (const keep of KEEP_ROWS) {
      assert.ok(ps['전산실 places'].includes(JSON.stringify(keep).slice(1, -1)), `${user.username}: 주소가 아닌 이름 ‘${keep}’ 은 그대로`);
      assert.ok(ps['전산실 이력'].includes(JSON.stringify(keep).slice(1, -1)), `${user.username}: 이력의 ‘${keep}’ 도 그대로`);
    }
  }
  const adm = paths(await views(ADMIN));
  for (const [label] of ADDR_ROWS) assert.ok(adm['전산실 places'].includes(JSON.stringify(label).slice(1, -1)), `관리자는 원문: ${label}`);
});

test('48회차 R48S-1: 보이지 않는 글자가 낀 주소 — 저장한 글에는 그 글자가 없고(관리자) 비관리자 판본 모든 경로에 원문 · 띄운 꼴이 없다', async () => {
  for (const user of [OP_ALL, OP_A]) {
    const ps = paths(await views(user));
    for (const [label, , sec] of INVIS_ROWS) for (const [where, text] of Object.entries(ps)) {
      assert.ok(!text.toLowerCase().includes(sec), `${user.username} · ${where}: 표기 ‘${JSON.stringify(label)}’ 의 ‘${sec}’ 가 남았다`);
    }
  }
  const adm = paths(await views(ADMIN));
  for (const [label, stored] of INVIS_ROWS) {
    assert.ok(adm['전산실 places'].includes(JSON.stringify(stored).slice(1, -1)), `관리자는 정리한 글: ${JSON.stringify(label)} → ${stored}`);
  }
});

test('[r6 제안] 비관리자 판본의 구조 — 예전 경로(미배치 이름 · link.name · restore 이름)가 보던 칸은 키째 없다(대조: 관리자에게는 있다)', async () => {
  for (const user of [OP_ALL, OP_A]) {
    const v = await views(user);
    assert.deepEqual(v.room.unplaced, []); assert.equal(v.room.unplacedListed, false);
    const links = v.room.places.map((p) => p.link).filter(Boolean);
    assert.ok(links.length >= 1, `${user.username}: 이어진 서버(EDG2222)가 있어야 link 경로를 본 것이다`);
    for (const l of links) assert.ok(!('name' in l) && !('hostname' in l) && !('mgmtHost' in l), `${user.username}: ${JSON.stringify(l)}`);
    for (const d of v.details) assert.equal(d.restore, null, `${user.username}: 판 #${d.version.id}`);
    assert.ok(v.details.some((d) => d.changes?.items?.length), `${user.username}: 판 차이 항목이 실제로 있다`);
  }
  const adm = await views(ADMIN);
  assert.equal(adm.room.places.find((p) => p.link)?.link?.name, 'edge-two', '관리자에게는 연결된 서버 이름이 있다');
  assert.ok(adm.details.some((d) => d.restore?.items?.length), '관리자에게는 되돌리기 미리 보기가 있다');
});

test('시리얼 표기 행렬: 시리얼을 가리는 판본에는 구분자 · 공백 종류와 무관하게 없다 — 시리얼을 보는 계정은 그대로', async () => {
  const scoped = paths(await views(OP_A));
  for (const [label, serial] of SER_ROWS) for (const [where, text] of Object.entries(scoped)) {
    const flat = normKey(text);   // 응답에서도 구분자를 걷어 내고 본다
    assert.ok(!flat.includes(normKey(serial)), `범위 계정 · ${where}: ‘${label}’ 의 시리얼 ${serial}`);
  }
  assert.ok(!normKey(scoped['전산실 places']).includes('abcdefgh12'), '다른 장비 이름에 든 시리얼(pair of …)');
  const full = paths(await views(OP_ALL));
  assert.ok(full['전산실 places'].includes('pair of abcdefgh12'), '시리얼을 보는 계정은 이름 그대로');
  // host 없는 원격 서버의 id 가 서비스 태그면 주소 재료가 아니다 — 시리얼을 보는 계정에게 그 태그가 든 이름이 가려지지 않는다(3회차 점검 5)
  assert.ok(full['전산실 places'].includes('"EDG2222"') && full['전산실 places'].includes('spare EDG2222'), full['전산실 places']);
  assert.ok(!normKey(scoped['전산실 places']).includes('edg2222'), '범위 계정에게는 태그로 가려진다');
});

test('짧은 시리얼 · 자리표시 태그 · 이력의 ‘이름:’ — 낱말 통째로 맞을 때만 가린다(2회차 반증 C2 · C3 가)', async () => {
  const scoped = paths(await views(OP_A)); const full = paths(await views(OP_ALL));
  // 4자 시리얼 AB12: 낱말 통째(‘idrac-AB12’)는 가리고, 다른 글자에 붙은 것(‘lab12’)은 그대로. 등록부 태그 TEST 도 낱말 ‘test’ 만.
  assert.ok(scoped['전산실 places'].includes('idrac-••• spare') && scoped['전산실 이력'].includes('idrac-••• spare'), scoped['전산실 places']);
  assert.ok(scoped['전산실 places'].includes('lab12 glued'));
  assert.ok(scoped['전산실 places'].includes('latest ••• box'), '낱말 test 만 — latest 는 그대로');
  assert.ok(full['전산실 places'].includes('idrac-AB12 spare') && full['전산실 places'].includes('latest test box'), '시리얼을 보는 계정은 그대로');
  // 이름 ‘AB:CD’ 를 옮기면 이력 글이 ‘AB:CD: A2 U.. → …’ — 끝 콜론이 붙어도 주소가 아니다. IPv6 이름은 옮긴 이력에서도 가린다.
  const room = (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body;
  const free = (rackId) => { const used = new Set(room.places.filter((p) => p.rackId === rackId).map((p) => p.uStart)); for (let u = 42; u >= 1; u -= 1) if (!used.has(u)) return u; return 0; };
  let r = room.room.rev;
  for (const label of ['AB:CD', 'bmc fe80::a24: note']) {
    const p = room.places.find((x) => x.label === label);
    const u = free(p.rackId); room.places.push({ rackId: p.rackId, uStart: u });
    const m = await op({ op: 'place.update', id: p.id, rev: r, place: { uStart: u } }); assert.equal(m.statusCode, 200, JSON.stringify(m.body)); r = m.body.rev;
  }
  rev = r;
  for (const user of [OP_ALL, OP_A]) {
    const logs = paths(await views(user))['전산실 이력'];
    assert.match(logs, /AB:CD: A[12] U\d+ → A[12] U\d+/, `${user.username}: 옮긴 이력의 이름이 그대로`);
    // 주소 뒤의 문장 부호(콜론)는 남는다 — 같은 주소는 놓기 · 옮기기 이력에서 같은 토큰(4회차 점검 관찰)
    assert.ok(!logs.includes('fe80::a24') && /bmc (masked-[0-9a-f]{12}): note: A[12] U\d+ → /.test(logs), `${user.username}: IPv6 이름은 옮긴 이력에서도 토큰 — ${logs.slice(0, 300)}`);
    const tok = /bmc (masked-[0-9a-f]{12}): note: A[12] U\d+ → /.exec(logs)[1];
    assert.ok(logs.includes(`bmc ${tok}: note → `), `${user.username}: 놓기 이력도 같은 토큰`);
  }
});

test('범위 밖 서버의 태그가 인벤토리에서만 읽혀도 가림 재료에 든다(2회차 반증 B-1)', async () => {
  const invCache = await import(`${S}/idrac/invCache.js`);
  registry.importServers([{ id: 's-inv', name: 'srv-inv', host: 'inv-only.mgmt.example', username: 'root', password: 'x', vcenterId: 'vc-b' }]);
  const setInv = invCache.setInventory || invCache.putInventory || invCache.saveInventory;
  assert.equal(typeof setInv, 'function', `invCache 의 저장 함수 이름: ${Object.keys(invCache).join(', ')}`);
  setInv('s-inv', { collectedAt: Date.now(), system: { serviceTag: 'INVC111' } });
  const a = await op({ op: 'place.add', rackId: (await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: roomId } })).body.racks[1].id, rev, place: { face: 'full', uStart: 41, uSize: 1, kind: 'other', label: 'spare-for-INVC111' } });
  assert.equal(a.statusCode, 200, JSON.stringify(a.body)); rev = a.body.rev;
  const scoped = paths(await views(OP_A));
  for (const [where, text] of Object.entries(scoped)) assert.ok(!text.toLowerCase().includes('invc111'), `범위 계정 · ${where}`);
  assert.ok(scoped['전산실 places'].includes('spare-for-•••'));
  assert.ok(paths(await views(OP_ALL))['전산실 places'].includes('spare-for-INVC111'), '시리얼을 보는 계정은 그대로');
});

test('구분자 정의는 하나: 비교 키(normKey)가 지우는 글자 = 가림 사영이 건너뛰는 글자(공백류 전부 포함)', () => {
  const ix = TM.tagIndexOf(['QX713K9Z']);
  for (let cp = 0; cp <= 0xffff; cp += 1) {
    const ch = String.fromCharCode(cp);
    const sep = normKey(`a${ch}b`) === 'ab';
    assert.equal(isKeySep(ch), sep, `U+${cp.toString(16)}`);
    if (sep) assert.equal(TM.stripTags(`node QX7${ch}13${ch}K9Z`, ix), 'node •••', `구분자 U+${cp.toString(16)} 로 띄운 시리얼`);
  }
});

test.after(() => R._closeForTest());
