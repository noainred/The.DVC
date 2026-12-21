// 랙 실장도 — 2026-12-21 65회차(64회차 수정분 반증) 수정의 회귀.
//   R65S-1(S 관찰 · 메인 재현 · iDRAC 등록부가 생긴 때부터 — 범위 밖 등록부의 결함이 랙 가림에 닿은 것): 등록부가 스킴을 `/^https?:\/\//`(대소문자 · 역빗금 구분)로 보아
//          엑셀이 첫 글자를 대문자로 바꾼 CSV 'Https://idrac-01.example' · 'HTTPS://…' · 'https:\\…' 를 스킴 없는 값으로 읽고 'https://' 를 한 번 더 붙여 저장했다 —
//          URL 이 읽는 이름은 'https' 라 수집은 실패하고, 랙 가림 재료는 'https' 를 주소로 삼아 운영자 화면에 의도한 FQDN 을 원문으로 보이고 낱말 'https' 를 가렸다.
//          'ssh://…' 처럼 다른 스킴도 같은 꼴로 저장됐다. 이제 주소 꼴은 `idrac/registry.js canonIdracHost` 하나(등록 · 연결 시험 · 비밀 승계 비교)이고,
//          랙 재료는 옛 판이 겹쳐 저장한 값을 그 함수로 읽는다(`rack/material.js hostFormsOf` — 접속처는 바꾸지 않는다).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr65fix-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const RT = await import(`${S}/routes/api/rack.js`);

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}`, on() {}, socket: { on() {}, destroyed: false } };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = []) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] } });
const ADMIN = U('admin', 'admin'); const OP = U('op', 'operator');
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
const srv = (n, host) => ({ name: `s${n}`, username: 'root', password: 'x', serviceTag: `SVR${String(n).padStart(3, '0')}`, vcenterId: 'vc-a', id: `q${n}`, host });

test('R65S-1 ① 등록 꼴 하나 — 대소문자 · 역빗금 · 한 빗금 스킴은 바른 꼴 · 겹친 스킴은 안쪽 스킴 · 다른 스킴은 거절', () => {
  const C = registry.canonIdracHost;
  const cases = [
    ['HTTPS://idrac-01.example', 'https://idrac-01.example', null, 1],
    ['Https://idrac-02.example/', 'https://idrac-02.example', null, 1],
    ['HTTP://idrac-03.example', 'http://idrac-03.example', null, 1],
    ['https:\\\\idrac-04.example\\ui', 'https://idrac-04.example/ui', null, 1],
    ['https:/idrac-05.example', 'https://idrac-05.example', null, 1],
    ['HTTPS:/idrac-05a.example', 'https://idrac-05a.example', null, 1],             // 대문자 + 빗금 하나(다른 스킴 꼴은 빗금 둘이라 대소문자 무시가 따로 필요)
    ['Https:\\idrac-05b.example', 'https://idrac-05b.example', null, 1],
    ['HTTP:/idrac-05c.example', 'http://idrac-05c.example', null, 1],
    ['idrac-06.example:443', 'https://idrac-06.example:443', null, 0],
    ['10.1.2.3', 'https://10.1.2.3', null, 0],
    ['https://[2001:db8::1]:443/', 'https://[2001:db8::1]:443', null, 1],
    ['https://HTTPS://idrac-07.example', 'https://idrac-07.example', null, 2],     // 옛 판이 겹쳐 저장한 값
    ['https://HTTP://idrac-08.example', 'http://idrac-08.example', null, 2],       // 안쪽 스킴(사람이 적은 것)
    ['https://https:\\\\idrac-09.example\\ui', 'https://idrac-09.example/ui', null, 2],
  ];
  for (const [inp, host, issue, nested] of cases) assert.deepEqual(C(inp), { host, issue, nested }, inp);
  for (const inp of ['ssh://idrac-10.example', 'https://ssh://idrac-11.example', 'FTP://idrac-12.example', 'ssh:\\\\idrac-13.example']) {
    const c = C(inp); assert.match(c.issue || '', /http · https 주소만/, inp);
    assert.equal(new URL(c.host).hostname, inp.match(/idrac-\d+\.example/)[0], `${inp} — 랙 재료가 읽을 이름`);
  }
  assert.match(C('https://'.repeat(10) + 'x').issue || '', /여러 번 겹쳤/);
  // 등록(normalize) · 입력 판정이 같은 꼴 — 'https://HTTPS://…' 로 저장하지 않는다 · 다른 스킴은 저장 전에 거절
  const ok = registry.idracInputIssue({ id: 'z1', name: 'n', host: 'Https://idrac-01.example', username: 'u', password: 'p' });
  assert.deepEqual(ok, { issue: null, host: 'https://idrac-01.example' });
  assert.match(registry.idracInputIssue({ id: 'z2', name: 'n', host: 'ssh://idrac-10.example', username: 'u', password: 'p' }).issue, /http · https 주소만/);
});

test('R65S-1 ② 연결 시험 — 저장과 같은 꼴(다른 스킴 거절 · 저장 비밀 승계 비교도 같은 꼴)', async () => {
  const r = await registry.testServer({ host: 'ssh://idrac-10.example', username: 'u', password: 'p' });
  assert.equal(r.ok, false); assert.match(r.reason, /http · https 주소만/);
  // 같은 주소를 대문자 스킴으로 적어도 '접속처가 바뀌었다' 로 보지 않는다(저장 비밀 승계 비교가 저장 꼴과 같다)
  registry.importServers([srv(31, 'https://idrac-31.example')]);
  const src = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.match(src, /const testHostKey = \(h\) => canonIdracForm\(/, '비밀 승계 비교 꼴은 등록 꼴(67회차 R67L-1: 판정 없는 canonIdracForm — host 는 canonIdracHost 와 같다 · rackR67Lfix1221 ①)');
  assert.equal((src.match(/\/\^https\?:\\\/\\\/\/\.test/g) || []).length, 0, '대소문자를 가리는 스킴 판정이 남지 않는다');
  registry.removeServer('q31');
});

test('R65S-1 ③ 옛 판이 겹쳐 저장한 등록 — 운영자 화면에 사람이 적은 이름이 가려진다(수집이 붙는 이름도 그대로 가린다 — 40회차 불변식)', async () => {
  registry.importServers([srv(1, 'https://idrac-old1.mgmt.example'), srv(2, 'https://idrac-old2.mgmt.example'), srv(3, 'https://idrac-old3.mgmt.example')]);
  // 옛 판의 저장값을 그대로 만든다(지금 판 등록은 바른 꼴로 저장하므로 파일을 직접 고친다)
  const file = path.join(tmp, 'idrac.json');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const OLD = { q1: 'https://HTTPS://idrac-old1.mgmt.example', q2: 'https://https:\\\\idrac-old2.mgmt.example\\ui', q3: 'https://ssh://idrac-old3.mgmt.example' };
  for (const s of j.servers) if (OLD[s.id]) s.host = OLD[s.id];
  fs.writeFileSync(file, JSON.stringify(j)); const t = new Date(Date.now() + 5000); fs.utimesSync(file, t, t);
  assert.deepEqual(registry.loadRegistry().filter((s) => OLD[s.id]).map((s) => s.host).sort(), Object.values(OLD).sort(), '옛 저장값 그대로(접속처는 바꾸지 않는다)');
  const op = async (body) => { const r = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); return r.body; };
  const site = (await op({ op: 'site.add', corpId: 'kr', name: 'KS' })).id; const room = (await op({ op: 'room.add', siteId: site, name: 'KR-R' })).id;
  let rev = 0; const rk = await op({ op: 'rack.add', roomId: room, rev, rack: { name: 'K1', heightU: 42 } }); rev = rk.rev;
  const labels = ['bmc idrac-old1.mgmt.example x', 'bmc idrac-old2.mgmt.example x', 'bmc idrac-old3.mgmt.example x', 'see https://www.example.com', 'ssh to jump', 'plain label'];
  for (const [i, label] of labels.entries()) rev = (await op({ op: 'place.add', rackId: rk.id, rev, place: { face: 'full', uStart: i * 2 + 1, uSize: 1, kind: 'other', label } })).rev;
  const got = ((await call('GET /tools/rack/room/:id', { user: OP, params: { id: room } })).body?.places || []).map((p) => p.label).sort();
  const joined = got.join(' | ');
  for (const n of [1, 2, 3]) assert.ok(!joined.includes(`idrac-old${n}`), `운영자에게 의도한 이름 원문이 보이지 않는다 — ${joined}`);
  // 수집이 실제로 붙는 이름('https' · 'ssh' — 옛 저장값의 URL 이름)은 예전처럼 가린다(40회차 불변식 · 관리자가 다시 저장하면 사라진다 — 65회차 타협)
  assert.ok(got.includes('see (주소 가림)//www.example.com') && got.includes('(주소 가림) to jump'), `수집 이름도 가린다 — ${joined}`);
  assert.ok(got.includes('plain label'), joined);
  // 관리자가 다시 저장하면 바른 꼴로 저장된다 — 옛 이름('https' · 'ssh')은 가림 기록에 남아(재료는 줄지 않는다 — 설계) 기록 지우기(`mask.forget`)로 푼다
  registry.importServers([srv(1, 'HTTPS://idrac-old1.mgmt.example'), srv(2, 'https:\\\\idrac-old2.mgmt.example\\ui'), srv(3, 'https://idrac-old3.mgmt.example')]);
  assert.deepEqual(registry.loadRegistry().filter((s) => OLD[s.id]).map((s) => s.host).sort(), ['https://idrac-old1.mgmt.example', 'https://idrac-old2.mgmt.example/ui', 'https://idrac-old3.mgmt.example']);
  const got2 = ((await call('GET /tools/rack/room/:id', { user: OP, params: { id: room } })).body?.places || []).map((p) => p.label).sort();
  const joined2 = got2.join(' | ');
  for (const n of [1, 2, 3]) assert.ok(!joined2.includes(`idrac-old${n}`), joined2);
  assert.ok(got2.includes('see (주소 가림)//www.example.com'), `기록에 남은 옛 이름은 지우기 전까지 가린다(설계) — ${joined2}`);
  const seen = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  const stale = (seen.body?.stale || []).filter((x) => /idrac-old/.test(String(x.key || '')));   // 옛 저장값 셋 + 등록부 꼴로 더한 'ssh://…' 하나
  assert.deepEqual(stale.map((x) => x.key).sort(), [...Object.values(OLD), 'ssh://idrac-old3.mgmt.example'].sort(), JSON.stringify(seen.body?.stale));
  await op({ op: 'mask.forget', items: stale.map((x) => ({ kind: x.kind, key: x.key })) });
  const got3 = ((await call('GET /tools/rack/room/:id', { user: OP, params: { id: room } })).body?.places || []).map((p) => p.label);
  const joined3 = got3.join(' | ');
  assert.ok(got3.includes('see https://www.example.com') && got3.includes('ssh to jump'), `기록을 지운 뒤에는 낱말을 가리지 않는다 — ${joined3}`);
  for (const n of [1, 2, 3]) assert.ok(!joined3.includes(`idrac-old${n}`), joined3);
  // 관리자 판본은 원문(가림 없음)
  const adm = ((await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: room } })).body?.places || []).map((p) => p.label);
  assert.ok(adm.includes('bmc idrac-old1.mgmt.example x'));
});

test('R65S-1 ④ 배선 — 랙 재료는 겹친 스킴(nested > 1)일 때만 등록부 꼴의 이름을 더한다 · 상한을 넘는 값은 정규식 앞에서 그대로', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.match(src, /canonIdracForm, idracHostStages \} from '\.\.\/idrac\/registry\.js'/);   // 67회차 R67L-1: 꼴만(판정 없이)
  // 67회차 R67S-1: 마지막 꼴 하나가 아니라 떼는 단계마다 나온 꼴(`idracHostStages` — 마지막은 늘 · 중간은 새 이름일 때만)을 더한다
  assert.match(src, /function hostFormsOf\(host\) \{\s*const base = hostFormsOne\(host\);\s*const c = host\.length <= HOST_MAX_LEN \? canonIdracForm\(host\) : null;\s*if \(!c \|\| c\.nested < 2\) return base;[\s\S]{0,80}for \(const st of idracHostStages\(host\)\) \{\s*const more = hostFormsOne\(st\);/);
});

test('R65W-1 서버 — 되돌리기 성공 응답에 없앤 · 되살린 데이터센터 · 전산실 id(그 법인 것만 · 랙 · 장비는 싣지 않음)', async () => {
  const op = async (body) => { const r = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(r.statusCode, 200, JSON.stringify(r.body)); return r.body; };
  const sA = (await op({ op: 'site.add', corpId: 'kr', name: 'RA' })).id;
  const rA = (await op({ op: 'room.add', siteId: sA, name: 'RA-1' })).id;
  const rB = (await op({ op: 'room.add', siteId: sA, name: 'RA-2' })).id;
  const vers = async () => (await call('GET /tools/rack/versions', { user: ADMIN, query: { corp: 'kr' } })).body;
  const base = (await vers()).latestId;   // rA · rB 가 있는 판
  await op({ op: 'room.remove', id: rB });                                       // 되살릴 전산실
  const sN = (await op({ op: 'site.add', corpId: 'kr', name: 'RN' })).id;          // 없앨 데이터센터 + 그 전산실
  const rN = (await op({ op: 'room.add', siteId: sN, name: 'RN-1' })).id;
  const latest = (await vers()).latestId;
  const r = await op({ op: 'version.restore', corpId: 'kr', versionId: base, expectLatestId: latest });
  assert.deepEqual(r.removedIds.slice().sort(), [sN, rN].sort());
  assert.deepEqual(r.revivedIds, [rB]);
  // 되돌리기를 되돌리면 반대
  const r2 = await op({ op: 'version.restore', corpId: 'kr', versionId: latest, expectLatestId: (await vers()).latestId });
  assert.deepEqual(r2.removedIds, [rB]);
  assert.deepEqual(r2.revivedIds.slice().sort(), [sN, rN].sort());
  assert.ok(rA);
});
