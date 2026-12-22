// 랙 실장도 — 2026-12-21 67회차(66회차 수정분 반증) S 축 수정의 회귀.
//   R67S-1(S 재현 · 66회차 ② 가 만든 것): 66 판 `SCHEME_LIKE` 는 권한부 뒤 '//' · ':/' 를 앞부분이 무엇이든 스킴 흉내로 떼어 겹침으로 셌다 —
//          옛 · 엣지 저장값 'https://idrac-p1.example//redfish' · 'https://10.77.2.2:/console' 의 경로 첫 마디를 안쪽 이름으로 읽어 랙 재료가 공개 낱말을 가리고
//          ('Redfish API gw' → '(주소 가림) API gw'), 'https://HTTPS://idrac-p5…//console' 은 사람이 적은 이름을 잃어 운영자 화면에 원문으로 나갔다 ·
//          연결 시험은 수집과 같은 이름인데 '옛 판이 겹쳐 저장한 꼴' 이라는 거짓 문구를 냈다.
//          고침: 떼는 것은 앞부분이 스킴 낱말 꼴(뼈대가 글자뿐)일 때만 — 이름 · IP · 포트 · userinfo 는 떼지 않고 거절만(`EMPTY_PART_REASON`) ·
//          랙 재료는 떼는 단계마다 나온 꼴을 모두 더한다(`idracHostStages` — 글자뿐인 한 마디 이름은 스킴과 꼴이 같아 뗀다).
//   R67S-2(S 재현 · 66회차 ⑤ 가 만든 것): 뼈대가 ZWNJ · ZWJ 까지 지워 URL 이 이름에 남기는 정당한 국제화 이름(페르시아 ZWNJ · 데바나가리 · 말라얄람 ZWJ)을 거절했다.
//          고침: 글자 · 결합 문자 뒤 + 글자 앞의 ZWNJ · ZWJ 는 뼈대에 남긴다(`BONE_DROP`).
//   R67S-3(S 재현 · 범위 경계 · v2.611 이 일괄 추가만 고친 것): 선행 0 · 16진 · 짧은 표기 IPv4 를 등록 · CSV · 온보딩 · 수정 · 연결 시험이 받아
//          URL(수집)이 다른 주소로 접속했다('010.010.010.010' → 8.8.8.8). 고침: ⑧ URL 이 IPv4 로 읽는 이름은 적은 글자가 그 정규형일 때만.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr67s-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const HF = await import(`${S}/idrac/hostForm.js`);
const RT = await import(`${S}/routes/api/rack.js`);

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {}, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}`, on() {}, socket: { on() {}, destroyed: false } };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const U = (name, role, vcenters = [], extra = {}) => ({ username: name, role, scope: { vcenters, regions: [], writeVcenters: [] }, ...extra });
const ADMIN = U('admin', 'admin');
const VIEWERS = [U('op', 'operator'), U('op-a', 'operator', ['vc-a']), U('guest', 'admin', [], { demoGuest: true })];
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');

const FILE = path.join(tmp, 'idrac.json');
let bump = 0;
// 옛 판 · 엣지가 저장한 값은 지금 등록이 만들지 않는다 — 파일에 직접 쓴다(mtime 을 밀어 캐시가 다시 읽게)
function putHosts(map) {
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const e of j.servers) if (map[e.id] !== undefined) e.host = map[e.id];
  fs.writeFileSync(FILE, JSON.stringify(j)); const t = Date.now() / 1000 + 10 + (++bump); fs.utimesSync(FILE, t, t);
  for (const [id, h] of Object.entries(map)) assert.equal(registry.loadRegistry().find((e) => e.id === id)?.host, h, id);
}
const srv = (id, i, host) => ({ id, name: `s${i}`, username: 'root', password: `pw-${id}`, serviceTag: `SVRP${String(i).padStart(3, '0')}`, vcenterId: 'vc-a', host });
const C = HF.canonIdracHost;
const EMPTY = HF.EMPTY_PART_REASON; const R = HF.SCHEME_LIKE_REASON; const IP = HF.NONCANON_IP_REASON;
const inputIssue = (host) => registry.idracInputIssue({ id: 'z', name: 'n', host, username: 'u', password: 'p' });

test('R67S-1 ① 꼴 표 — 권한부(이름 · IP · 포트 · userinfo · 숫자 · 하이픈 든 이름) 뒤의 빈 마디 · 빈 포트는 떼지 않고 거절만 · 스킴 낱말 꼴은 예전처럼 뗀다', () => {
  const keep = [   // [입력, 돌려줄 host, nested, 사유] — 접속처(권한부)는 그대로
    ['https://idrac-p1.example//redfish', 'https://idrac-p1.example//redfish', 1, EMPTY],
    ['https://10.77.2.2:/console', 'https://10.77.2.2:/console', 1, EMPTY],
    ['https://idrac-p3.example:443//login', 'https://idrac-p3.example:443//login', 1, EMPTY],
    ['https://root@idrac-p4.example//dashboard', 'https://root@idrac-p4.example//dashboard', 1, EMPTY],
    ['https://[fd00::5]//ui', 'https://[fd00::5]//ui', 1, EMPTY],
    ['idrac01//redfish', 'https://idrac01//redfish', 0, EMPTY],
    ['admin-kr72:/console', 'https://admin-kr72:/console', 0, EMPTY],
    ['idrac-p1.example\\\\redfish', 'https://idrac-p1.example//redfish', 0, EMPTY],
    ['https://HTTPS://idrac-kr71.example//console', 'https://idrac-kr71.example//console', 2, EMPTY],   // 겹친 스킴은 떼고 경로는 그대로 — 사람이 적은 이름이 남는다
  ];
  for (const [inp, host, nested, issue] of keep) assert.deepEqual(C(inp), { host, issue, nested }, JSON.stringify(inp));
  assert.deepEqual(C('https://ssh://admin-kr72:/console'), { host: 'ssh://admin-kr72:/console', issue: C('ssh://x').issue, nested: 2 });
  // 스킴 낱말 꼴(뼈대가 글자뿐 — 숨은 글자 · 전각 · 끝 콜론 포함)은 66회차처럼 떼어 안쪽 이름을 본다
  const peel = [
    ['https://https//idrac-l4.example', 'https://idrac-l4.example', 2],
    ['https://\u200Bhttps://idrac-l1.example', 'https://idrac-l1.example', 2],
    ['https\u200B://idrac-t9.example', 'https://idrac-t9.example', 1],
    ['ｈｔｔｐｓ://idrac-t7.example', 'https://idrac-t7.example', 1],
    ['ssh:/idrac-s.example', 'https://idrac-s.example', 1],
    ['https://idrac//redfish', 'https://redfish', 2],                          // 글자뿐인 한 마디 이름 — 스킴과 꼴이 같아 뗀다(랙 재료는 단계마다 더한다 — ③)
  ];
  for (const [inp, host, nested] of peel) assert.deepEqual(C(inp), { host, issue: R, nested }, JSON.stringify(inp));
  // 새 입력은 여전히 받지 않는다(수집이 저장값 뒤에 Redfish 경로를 붙여 읽는다)
  for (const h of ['idrac-p1.example//redfish', 'https://10.77.2.2:/console', 'https://idrac-p3.example:443//login']) assert.equal(inputIssue(h).issue, EMPTY, h);
  // 정당한 경로 · 포트는 그대로 받는다
  for (const h of ['https://proxy.example/idrac01', 'https://idrac-p1.example:8443/x/y', 'https://idrac.example//']) assert.equal(inputIssue(h).issue, null, h);
  // 저장값 비교 — 경로가 붙은 옛 값은 접속처가 그대로(66 판: 경로 첫 마디로 '이동')
  for (const h of ['https://idrac-p1.example//redfish', 'https://10.77.2.2:/console', 'https://idrac-p3.example:443//login', 'https://root@idrac-p4.example//dashboard']) {
    assert.equal(HF.savedHostMoves(h), false, h);
    assert.equal(HF.savedCarryKey(h), h, h);
  }
  assert.equal(HF.savedHostMoves('https://HTTPS://idrac-kr71.example//console'), true, '수집 이름 https — 접속처가 바뀐다');
});

test('R67S-1 ② 떼는 단계 — 마지막 꼴은 늘 · 중간 꼴은 URL 이 읽는 이름이 원문 · 마지막과 다를 때만', () => {
  const T = [
    ['https://HTTPS://idrac-kr71.example//console', ['https://idrac-kr71.example//console']],
    ['https://ssh://admin-kr72:/console', ['ssh://admin-kr72:/console']],
    ['https://ssh://kvmhost:/zzpath', ['ssh://kvmhost:/zzpath', 'ssh://zzpath']],      // 사람이 적은 이름(kvmhost)이 중간 단계에 있다
    ['https://https:\\\\idrac-old2.example\\ui', ['https://idrac-old2.example/ui']],   // 중간 꼴의 이름이 원문과 같으면(https) 싣지 않는다
    ['https://idrac-a.example', ['https://idrac-a.example']],
    ['idrac-a.example', []],
  ];
  for (const [inp, st] of T) assert.deepEqual(HF.idracHostStages(inp), st, JSON.stringify(inp));
  for (const [inp] of T) { const st = HF.idracHostStages(inp); if (st.length) assert.equal(st[st.length - 1], C(inp).host, `마지막 꼴 = canon host ${inp}`); }
});

test('R67S-1 ③ 실제 라우트 — 옛 · 엣지 경로 꼴 저장값: 운영자 · 범위 운영자 · 손님 화면에 사람이 적은 이름은 가려지고 공개 낱말은 가리지 않는다', async () => {
  const OLD = {
    p1: 'https://idrac-p1.mgmt.example//redfish', p2: 'https://10.77.2.2:/console', p3: 'https://idrac-p3.mgmt.example:443//login',
    p4: 'https://root@idrac-p4.mgmt.example//dashboard', p5: 'https://HTTPS://idrac-p5.mgmt.example//console', p6: 'https://ssh://admin-p6:/console',
    p7: 'https://ssh://kvmhost:/zzpath',
  };
  const r = registry.importServers(Object.keys(OLD).map((id, i) => srv(id, i, `https://idrac-${id}.mgmt.example`)));
  assert.equal(r.added, 7, JSON.stringify(r));
  putHosts(OLD);
  const op = async (body) => { const x = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(x.statusCode, 200, JSON.stringify(x.body)); return x.body; };
  const site = (await op({ op: 'site.add', corpId: 'kr', name: 'KS' })).id; const room = (await op({ op: 'room.add', siteId: site, name: 'KR-R' })).id;
  let rev = 0; const rk = await op({ op: 'rack.add', roomId: room, rev, rack: { name: 'K1', heightU: 42 } }); rev = rk.rev;
  const PUBLIC = ['KVM console port', 'Redfish API gw', 'login server', 'Grafana dashboard'];
  const SECRET = ['bmc idrac-p1.mgmt.example x', 'bmc idrac-p5.mgmt.example x', 'jump admin-p6 x', 'jump kvmhost y'];
  for (const [i, label] of [...PUBLIC, ...SECRET].entries()) rev = (await op({ op: 'place.add', rackId: rk.id, rev, place: { face: 'full', uStart: i * 2 + 1, uSize: 1, kind: 'other', label, model: label } })).rev;
  for (const user of VIEWERS) {
    const res = await call('GET /tools/rack/room/:id', { user, params: { id: room } });
    assert.equal(res.statusCode, 200, user.username);
    const labels = (res.body?.places || []).map((p) => p.label);
    for (const w of PUBLIC) assert.ok(labels.includes(w), `${user.username}: 공개 낱말을 가리지 않는다 '${w}' — ${JSON.stringify(labels)}`);
    const flat = JSON.stringify(res.body);
    for (const name of ['idrac-p1.mgmt.example', 'idrac-p5.mgmt.example', 'admin-p6', 'kvmhost']) assert.ok(!flat.includes(name), `${user.username}: 원문 '${name}' 이 나가지 않는다`);
  }
  // 관리자는 원문
  const adm = await call('GET /tools/rack/room/:id', { user: ADMIN, params: { id: room } });
  assert.ok(JSON.stringify(adm.body).includes('idrac-p5.mgmt.example'));
});

test('R67S-1 ④ 연결 시험 · 무관한 갱신 — 경로가 붙은 옛 값은 거짓 \'옛 판\' 문구 대신 꼴 사유(사실) · 접속하지 않는다', async () => {
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  j.servers.push({ ...srv('PT1', 21, 'https://127.0.0.7//redfish'), password: 'pw-PT1' });
  fs.writeFileSync(FILE, JSON.stringify(j)); const t = Date.now() / 1000 + 10 + (++bump); fs.utimesSync(FILE, t, t);
  assert.equal(registry.loadRegistry().find((e) => e.id === 'PT1')?.host, 'https://127.0.0.7//redfish');
  assert.equal((await registry.testServer({ id: 'PT1' })).reason, EMPTY);
  assert.equal((await registry.testServer({ id: 'PT1', host: 'https://127.0.0.7//redfish', username: 'root' })).reason, EMPTY);
  assert.equal(registry.updateServer('PT1', { enabled: false }).reason, EMPTY, '옛 깨진 값의 무관한 갱신 — 주소를 다시 저장할 때까지 거절(65회차 원칙 · 사유는 사실)');
});

test('R67S-2 정당한 국제화 이름의 ZWNJ · ZWJ(글자 사이) — 받는다 · 빗금 · 점 옆의 것은 예전처럼 거절', () => {
  const LEGIT = ['idrac.می\u200Cخواهم.example', 'https://می\u200Cخواهم.ir', 'idrac.ക്\u200Dക.example', 'idrac.क्\u200Dष.example',
    'idrac.क्\u200D.example', 'idrac.क्\u200C.example'];   // 마디 끝 비라마 뒤 — URL 이 문맥 규칙으로 받는다(메인 변이 S11: 뒤 글자까지 보면 이것을 거절했다)
  for (const h of LEGIT) {
    const r = inputIssue(h);
    assert.equal(r.issue, null, JSON.stringify(h));
    assert.match(new URL(r.host).hostname, /xn--/, '수집 이름 — URL 이 문맥 규칙으로 남긴 이름');
    assert.equal(HF.savedHostMoves(r.host), false);
  }
  assert.equal(C('ssh/\u200C/idrac.example').issue, HF.READ_DIFF_REASON);   // 빗금 사이 — 사람에게 'ssh//…' 로 보인다(66회차 ⑤)
  assert.equal(C('ssh/\u200D/idrac.example').issue, HF.READ_DIFF_REASON);
  assert.equal(C('ht\u200Ctps://idrac.example').issue, R);                  // 스킴 낱말 안 — 스킴 흉내(떼는 판정은 무시 글자를 다 지운 뼈대로)
  assert.equal(inputIssue('https://ssh/a\u200C/idrac.example').issue, null, '경로의 글자 뒤 — 지워도 구조가 같다(URL 이름 ssh 를 사람도 본다)');
  assert.notEqual(inputIssue('https://idrac\u200Cx.example').issue, null, '라틴 글자 사이 — URL 이 읽지 못한다(형식 검사)');
  assert.notEqual(inputIssue('idrac.\u200Cمی.example').issue, null, '점 옆(낱말 처음) — URL 이 읽지 못한다');
  // 65 판이 저장한 그런 항목의 무관한 갱신 — 받는다(66 판: 다른 주소로 읽힌다며 거절)
  const r = registry.importServers([srv('ZW1', 31, 'https://idrac.می\u200Cخواهم.example')]);
  assert.equal(r.added, 1, JSON.stringify(r));
  const u = registry.updateServer('ZW1', { enabled: false });
  assert.equal(u.ok, true, u.reason); assert.deepEqual(u.droppedSecrets, []);
  assert.equal(registry.loadRegistry().find((e) => e.id === 'ZW1').password, 'pw-ZW1');
});

test('R67S-3 ⑧ 비정규 IPv4 — 등록 · CSV · 수정 · 온보딩 · 연결 시험(새 값 · 저장값) 모두 거절 · 정규형은 포트 · userinfo · 경로 · 끝 점과 함께 받는다', async () => {
  const BAD = ['172.016.001.100', '010.010.010.010', 'https://192.168.001.010:443/x', '10.1', '0x0a.0.0.1', '167772161', 'https://root@010.0.0.1', '１０.０.０.５', '10.0.0.05'];
  for (const h of BAD) assert.equal(inputIssue(h).issue, IP, h);
  const GOOD = ['10.0.0.5', 'https://10.0.0.5:443', 'https://root@10.0.0.5:8443/x', '10.0.0.5.', 'http://192.168.1.10/redfish', 'idrac-01.example', '[2001:db8::1]'];
  for (const h of GOOD) assert.equal(inputIssue(h).issue, null, h);
  const imp = registry.importServers([srv('IP1', 41, '172.016.001.100'), srv('IP2', 42, '10.0.0.41')]);
  assert.equal(imp.added, 1); assert.deepEqual(imp.skipped.map((x) => [x.id, x.reason]), [['IP1', IP]]);
  assert.equal(registry.updateServer('IP2', { host: '010.000.000.041' }).reason, IP);
  // 새 값으로 시험 — 접속 전에 거절(예전: 8진 해석 주소로 fetch)
  assert.equal((await registry.testServer({ host: '010.010.010.010', username: 'root', password: 'typed' })).reason, IP);
  // 옛 판이 저장한 비정규 값 — 저장 비밀로 접속하지 않는다
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  j.servers.push({ ...srv('IP3', 43, 'https://0127.0.0.1'), password: 'pw-IP3' });
  fs.writeFileSync(FILE, JSON.stringify(j)); const t = Date.now() / 1000 + 10 + (++bump); fs.utimesSync(FILE, t, t);
  assert.equal(registry.loadRegistry().find((e) => e.id === 'IP3')?.host, 'https://0127.0.0.1');
  assert.equal((await registry.testServer({ id: 'IP3' })).reason, IP);
});

test('R67S ⑤ 배선 — 등록부가 새 사유 · 단계 함수를 그대로 내보낸다 · 랙 재료는 단계마다 더한다 · 뼈대는 BONE_DROP · ⑧ 은 canonIdracHost 안(모든 경로가 지난다)', () => {
  for (const k of ['EMPTY_PART_REASON', 'NONCANON_IP_REASON', 'idracHostStages']) assert.equal(registry[k], HF[k], k);
  const hf = stripComments(fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8'));
  assert.match(hf, /const bone = plain\.normalize\('NFKC'\)\.replace\(BONE_DROP, ''\);/);
  assert.match(hf, /if \(d\[1\]\.replace\(DEFAULT_IGNORABLE, ''\)\.length > WORD_VIS_MAX \|\| !SCHEME_WORD\.test\(d\[1\]\.normalize\('NFKC'\)\.replace\(DEFAULT_IGNORABLE, ''\)\)\) \{ issue = issue \|\| EMPTY_PART_REASON; break; \}/);   // 67회차 R67L-1: 정규화 전 길이 상한(근거 — rackR67Lfix1221 ④)
  assert.match(hf, /IPV4_NAME\.test\(name\) && typedHostOf\(c\.host\) !== name\) return \{ \.\.\.c, name, issue: NONCANON_IP_REASON \}/);
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.match(mat, /for \(const st of idracHostStages\(host\)\) \{\s*const more = hostFormsOne\(st\);/);
  // 최악 입력 비용은 길이에 비례(외부 입력 정규식 — 콜론 · 빗금 · 무시 글자 반복)
  const once = (s) => { const t0 = process.hrtime.bigint(); for (let i = 0; i < 20; i++) { C(s); HF.idracHostStages(s); } return Number(process.hrtime.bigint() - t0); };
  const cost = (s) => Math.min(...Array.from({ length: 5 }, () => once(s)));   // 74회차: 한 번만 재면 그 사이 다른 프로세스에 밀린 시간이 그대로 들어갔다(전량 병렬 실행에서 87배)
  for (const unit of [':', 'a:', '\u200C', 'a\u200C', '/x', '0.']) {
    const a = cost(unit.repeat(250).slice(0, 1000)); const b = cost(unit.repeat(500).slice(0, 2000));
    assert.ok(b < a * 6 + 5e6, `${JSON.stringify(unit)} 2배 길이 비용 ${(b / a).toFixed(1)}배`);
  }
});
