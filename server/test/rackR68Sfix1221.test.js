// 랙 실장도 — 2026-12-21 68회차(67회차 수정분 반증) S 축 수정 · 메인 재현의 회귀.
//   R68S-1(S 재현 · 낮음 · 등록부가 생긴 때부터 — 65 · 66 · 67회차가 덜 고친 갈래 · ⑨ 우회와 ⑧ 거짓 사유는 67회차가 만든 것): 스킴 없는 주소가 빗금 하나로 시작하면
//          ('/ssh://x' · '\ssh:/x' · '/x//redfish' · '/' + 긴 이름 · '/10.0.0.5') 규칙 고리가 아무것도 보지 못하고 'https:///…' 로 저장했다 — 수집(URL)은 '//' 뒤 빗금을
//          건너뛰어 'ssh' 에 붙고, 저장값을 다시 판정하면 다른 꼴 · 온보딩은 같은 주소를 새 서버로 · CSV 병합은 같은 접속처인데 저장 비밀을 버렸다.
//          고침: 빗금 하나로 시작하면 `EMPTY_NAME_REASON` 으로 거절 · 꼴은 URL 이 읽는 대로(빗금을 뗀 꼴) · 접속처 글(`hostTextOf`)은 http(s) '//' 뒤 빗금을 건너뛴다.
//   R68M-1(메인 재현 · 낮음 · 등록부가 생긴 때부터): 이름이 빈 주소('https://' · '/' · '//' · 'http://' · 'https://HTTPS://')를 받아 끝 빗금을 지운 'https:' 로 저장했다
//          (수집은 그 값을 URL 로 못 읽는다 · SSRF 가드는 'http://https:' 로 읽어 통과) — 같은 사유로 거절. 꼴 끝에 드러난 숨은 글자(BOM)도 지워 꼴이 다시 읽어도 같다.
//   R68S-2(S 재현 · 낮음 · 67회차 R67S-1 이 만든 것): `idracHostStages` 가 다음 단계가 '<낱말>://' 스킴 떼기인 중간 꼴('https://ssh://x' — URL 이름이 스킴 낱말 'ssh')도
//          더해 랙 재료가 공개 낱말('ssh jump')을 가렸다 — 다음 단계가 글자뿐 낱말의 스킴 떼기면 더하지 않는다(스킴 흉내 · 이름 꼴 낱말 다음 꼴은 예전처럼 더한다).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr68s-'));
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
function putHosts(map) {
  const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  for (const e of j.servers) if (map[e.id] !== undefined) e.host = map[e.id];
  fs.writeFileSync(FILE, JSON.stringify(j)); const t = Date.now() / 1000 + 10 + (++bump); fs.utimesSync(FILE, t, t);
  for (const [id, h] of Object.entries(map)) assert.equal(registry.loadRegistry().find((e) => e.id === id)?.host, h, id);
}
const srv = (id, i, host) => ({ id, name: `s${i}`, username: 'root', password: `pw-${id}`, serviceTag: `SVRQ${String(i).padStart(3, '0')}`, vcenterId: 'vc-a', host });
const C = HF.canonIdracHost;
const EMPTY_NAME = HF.EMPTY_NAME_REASON;
const inputIssue = (host) => registry.idracInputIssue({ id: 'z', name: 'n', host, username: 'u', password: 'p' }).issue;
const nameOf = (h) => { try { return new URL(h).hostname; } catch { return null; } };
const originOf = (h) => { try { const u = new URL(h); return `${u.protocol}//${u.host}`; } catch { return null; } };

test('R68S-1 ① 빗금 하나로 시작하는 스킴 없는 주소 — 꼴 규칙을 비켜 가지 않고 거절 · 꼴은 URL 이 읽는 대로(옛 저장값 \'https:///…\' 의 꼴과 같다)', () => {
  const T = [   // [입력, 같은 접속처의 옛 저장값]
    ['/ssh://idrac-k68a.example', 'https:///ssh://idrac-k68a.example'], ['\\ssh:/idrac-k68a.example', 'https:///ssh:/idrac-k68a.example'],
    ['/ftp://idrac-x.example', 'https:///ftp://idrac-x.example'], ['/idrac:/console', 'https:///idrac:/console'], ['/x//redfish', 'https:///x//redfish'],
    ['/x:/console', 'https:///x:/console'], ['\uFEFF/ssh://idrac.example', 'https:///ssh://idrac.example'], ['\u3000/ssh://idrac.example', 'https:///ssh://idrac.example'],
    [`/${'a'.repeat(300)}`, `https:///${'a'.repeat(300)}`], [`\\${'b'.repeat(270)}.example`, `https:///${'b'.repeat(270)}.example`], [`/${'가'.repeat(1000)}`, `https:///${'가'.repeat(1000)}`],
    ['/10.0.0.5', 'https:///10.0.0.5'], ['/127.0.0.1/x', 'https:///127.0.0.1/x'], ['/169.254.169.254/latest', 'https:///169.254.169.254/latest'], ['/idrac-op1.example', 'https:///idrac-op1.example'],
  ];
  for (const [inp, old] of T) {
    const c = C(inp);
    assert.equal(c.issue, EMPTY_NAME, `거절 ${JSON.stringify(inp.slice(0, 40))}`);
    assert.equal(inputIssue(inp), EMPTY_NAME, `등록 입력 판정 ${JSON.stringify(inp.slice(0, 40))}`);
    assert.equal(HF.canonIdracForm(inp).host, HF.canonIdracForm(old).host, `꼴 = 옛 저장값의 꼴 ${JSON.stringify(inp.slice(0, 40))}`);
    assert.ok(!c.host.startsWith('https:///'), `꼴에 빈 이름이 남지 않는다 ${JSON.stringify(c.host.slice(0, 40))}`);
  }
  // 예전 그대로: 빗금 둘 이상은 스킴 흉내 · 스킴 뒤 빗금 묶음은 받는다
  assert.equal(C('//idrac-1.example').issue, HF.SCHEME_LIKE_REASON);
  assert.deepEqual([C('https:///idrac-1.example').host, C('https:///idrac-1.example').issue], ['https://idrac-1.example', null]);
  assert.deepEqual([C('idrac-1.example').host, C('idrac-1.example').issue], ['https://idrac-1.example', null]);
});

test('R68M-1 이름이 빈 주소 — \'https:\' 로 저장하지 않고 거절(등록 입력 판정 · 등록)', () => {
  for (const h of ['/', '//', '///', '\\', 'https://', 'https:///', 'http://', 'HTTPS:\\\\', 'https://HTTPS://', 'https://\uFEFF/', 'https:/\uFEFF/']) {
    assert.equal(C(h).issue, EMPTY_NAME, JSON.stringify(h));
    assert.equal(inputIssue(h), EMPTY_NAME, `등록 입력 ${JSON.stringify(h)}`);
  }
  const r = registry.addServer({ id: 'E1', name: 'e1', host: 'https://', username: 'root', password: 'p' });
  assert.equal(r.ok, false); assert.equal(r.reason, EMPTY_NAME);
  assert.equal(registry.loadRegistry().some((e) => /^https?:$/.test(e.host)), false, "'https:' 로 저장된 항목이 없다");
  // 예전 그대로: 질의 · 형식 오류는 예전 사유
  assert.equal(C('https://?').issue, HF.QUERY_REASON);
});

// 결정적 의사 난수 꼴 모음 — 67회차 L 시험의 조각 + 빗금 · 역빗금 하나로 시작하는 꼴(4분의 1)
const PIECES = ['https://', 'HTTPS://', 'http://', 'ssh://', 'https:\\\\', 'https:/', 'https:///', 'Https:', '//', ':/', '\\', '/', ':', ':443', '@', 'root@', '?', '#', '.', '..',
  'idrac-1', 'idrac-1.example', 'IDRAC-2.Example', '10.0.0.5', '010.0.0.5', '0x0a.0.0.5', '[2001:db8::1]', 'ｈｔｔｐｓ', 'h\u200Bttps', '\u200B', '\u200C', '\u200D', '\u00AD', '\uFEFF',
  '\u0915\u094D', '\u064A', '서버', 'é', 'e\u0301', '\u0301', ' ', '\t', '\n', '\x01', '\x7f', 'redfish', 'v1', 'Ⅻ', 'ﬀ', '\uFF0E', '\u3002', '%2e', 'xn--', '-', '_', '\uFF1A', '\uFF0F', 'ftp://', 'idrac:/'];
function corpus(n, seed) {
  let x = seed >>> 0;
  const rnd = (k) => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x % k; };
  const out = [];
  for (let i = 0; i < n; i++) {
    let s = rnd(4) === 0 ? (rnd(2) ? '/' : '\\') : '';
    const k = 1 + rnd(7); for (let j = 0; j < k; j++) s += PIECES[rnd(PIECES.length)];
    out.push(s);
  }
  return out;
}

test('R68S-1 ② 성질 — 받은 값을 다시 판정하면 같은 꼴 · 사유 없음(저장값이 다음 판정에서 다른 꼴 · 거절이 되지 않는다) · 수집이 붙는 이름은 받은 꼴의 이름', () => {
  let accepted = 0; let lead = 0;
  for (const seed of [0x2545F491, 7, 2026]) {
    for (const x of corpus(8000, seed)) {
      const c = C(x);
      if (c.issue) continue;
      accepted += 1; if (/^\s*[/\\]/.test(x)) lead += 1;
      const again = C(c.host);
      assert.equal(again.issue, null, `다시 판정 사유 ${JSON.stringify(x)} → ${JSON.stringify(c.host)}: ${again.issue}`);
      assert.equal(again.host, c.host, `다시 판정 꼴 ${JSON.stringify(x)}`);
      assert.equal(originOf(again.host), originOf(c.host), `접속처 ${JSON.stringify(x)}`);
    }
  }
  assert.ok(accepted > 5000, `받은 꼴 ${accepted}`);
  assert.equal(lead, 0, '빗금 · 역빗금 하나로 시작하는 입력은 하나도 받지 않는다');
});

test('R68S-1 ③ 등록 경로 — 추가 · 병합 가져오기 · 수정 · 연결 시험(새 값)이 같은 사유로 거절 · 병합은 저장 비밀을 버리지 않는다', async () => {
  const r0 = registry.importServers([srv('OP1', 1, 'https://idrac-op1.mgmt.example')]);
  assert.equal(r0.added, 1, JSON.stringify(r0));
  assert.equal(registry.addServer({ ...srv('OP2', 2, '/ssh://idrac-op2.mgmt.example') }).reason, EMPTY_NAME);
  const m = registry.importServers([{ id: 'OP1', name: 's1', host: '/idrac-op1.mgmt.example', username: 'root', vcenterId: 'vc-a' }]);
  const e = registry.loadRegistry().find((x) => x.id === 'OP1');
  assert.equal(e.host, 'https://idrac-op1.mgmt.example', `병합이 저장값을 바꾸지 않는다 ${JSON.stringify(m)}`);
  assert.ok(e.password, '같은 접속처 — 저장 비밀이 남는다');
  assert.ok(!(m.droppedSecrets || []).length, `버린 비밀 없음 ${JSON.stringify(m)}`);
  assert.equal(registry.updateServer('OP1', { host: '\\idrac-op1.mgmt.example' }).reason, EMPTY_NAME);
  assert.equal((await registry.testServer({ host: '/idrac-op1.mgmt.example', username: 'root', password: 'x' })).reason, EMPTY_NAME);
});

test('R68S-1 ④ 옛 저장값 \'https:///x\' — 접속처가 같아 비밀이 남고 무관한 갱신이 된다 · 저장값 비교 지름길이 URL 과 같은 답(긴 이름 포함)', () => {
  const r = registry.importServers([srv('OL1', 11, 'https://idrac-ol1.mgmt.example'), srv('OL2', 12, 'https://idrac-ol2.mgmt.example')]);
  assert.equal(r.added, 2, JSON.stringify(r));
  const long = `https:///${'a'.repeat(300)}`;
  putHosts({ OL1: 'https:///idrac-ol1.mgmt.example', OL2: long });
  assert.equal(HF.savedHostMoves('https:///idrac-ol1.mgmt.example'), false);
  assert.equal(HF.savedCarryKey('https:///idrac-ol1.mgmt.example'), 'https://idrac-ol1.mgmt.example');
  assert.equal(HF.savedHostMoves(long), originOf(long) !== originOf(HF.canonIdracForm(long).host), '긴 이름 옛 값 — URL 과 같은 답(같은 접속처)');
  assert.equal(HF.savedHostMoves(long), false);
  const u = registry.updateServer('OL1', { enabled: false });
  assert.equal(u.ok, true, JSON.stringify(u));
  const e = registry.loadRegistry().find((x) => x.id === 'OL1');
  assert.equal(e.host, 'https://idrac-ol1.mgmt.example'); assert.equal(e.password, 'pw-OL1');
  assert.equal(registry.updateServer('OL2', { enabled: false }).reason, HF.NAME_LONG_REASON, '긴 이름 옛 값은 ⑨ 사유(사실 — 67회차 남긴 것 그대로)');
});

test('R68S-2 ⑤ 떼는 단계 — 다음 단계가 \'<글자뿐 낱말>://\' 스킴 떼기인 중간 꼴(이름이 스킴 낱말)은 더하지 않는다 · 스킴 흉내 · 이름 꼴 낱말 다음 꼴은 더한다', () => {
  const T = [
    ['https://HTTPS://ssh://idrac-kr89.example:/console', ['ssh://idrac-kr89.example:/console']],
    ['https://HTTPS://http://idrac-kr90.example', ['http://idrac-kr90.example']],
    ['https://HTTPS://ftp://idrac-kr91.example', ['ftp://idrac-kr91.example']],
    ['https://HTTPS://idrac//redfish', ['https://idrac//redfish', 'https://redfish']],             // 한 마디 이름 — 스킴 흉내 다음 꼴(67 그대로)
    ['https://ssh://kvmhost:/zzpath', ['ssh://kvmhost:/zzpath', 'ssh://zzpath']],
    ['https://HTTPS://idrac-01.example://redfish', ['https://idrac-01.example://redfish', 'idrac-01.example://redfish']],   // '://' 앞이 이름 꼴(점 · 숫자 · 하이픈)
  ];
  for (const [inp, st] of T) assert.deepEqual(HF.idracHostStages(inp), st, JSON.stringify(inp));
  for (const [inp] of T) { const st = HF.idracHostStages(inp); assert.equal(st[st.length - 1], C(inp).host, `마지막 꼴 = canon host ${inp}`); }
  for (const [inp] of T.slice(0, 3)) for (const st of HF.idracHostStages(inp)) assert.ok(!['ssh', 'http', 'ftp', 'https'].includes(nameOf(st)), `스킴 낱말이 이름인 꼴 없음 ${st}`);
});

test('R68S-2 ⑥ 실제 라우트 — 세 겹 스킴 옛 값: 운영자 · 범위 운영자 · 손님 화면에서 \'ssh jump\' 를 가리지 않고 사람이 적은 이름은 가린다', async () => {
  const OLD = { q1: 'https://HTTPS://ssh://idrac-kr89.mgmt.example:/console', q2: 'https://HTTPS://ftp://idrac-kr91.mgmt.example' };
  const r = registry.importServers(Object.keys(OLD).map((id, i) => srv(id, 30 + i, `https://idrac-${id}.mgmt.example`)));
  assert.equal(r.added, 2, JSON.stringify(r));
  putHosts(OLD);
  const op = async (body) => { const x = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(x.statusCode, 200, JSON.stringify(x.body)); return x.body; };
  const site = (await op({ op: 'site.add', corpId: 'kr', name: 'KQ' })).id; const room = (await op({ op: 'room.add', siteId: site, name: 'KR-Q' })).id;
  let rev = 0; const rk = await op({ op: 'rack.add', roomId: room, rev, rack: { name: 'Q1', heightU: 42 } }); rev = rk.rev;
  const PUBLIC = ['ssh jump box', 'ftp mirror shelf'];
  const SECRET = ['bmc idrac-kr89.mgmt.example x', 'bmc idrac-kr91.mgmt.example y'];
  for (const [i, label] of [...PUBLIC, ...SECRET].entries()) rev = (await op({ op: 'place.add', rackId: rk.id, rev, place: { face: 'full', uStart: i * 2 + 1, uSize: 1, kind: 'other', label, model: label } })).rev;
  for (const user of VIEWERS) {
    const res = await call('GET /tools/rack/room/:id', { user, params: { id: room } });
    assert.equal(res.statusCode, 200, user.username);
    const labels = (res.body?.places || []).map((p) => p.label);
    for (const w of PUBLIC) assert.ok(labels.includes(w), `${user.username}: 공개 낱말을 가리지 않는다 '${w}' — ${JSON.stringify(labels)}`);
    const flat = JSON.stringify(res.body);
    for (const name of ['idrac-kr89.mgmt.example', 'idrac-kr91.mgmt.example']) assert.ok(!flat.includes(name), `${user.username}: 원문 '${name}' 이 나가지 않는다`);
  }
});

test('R68 ⑦ 배선 — 빗금 하나 거절은 규칙 고리 앞 · 빈 이름은 최종 꼴로 · 단계는 다음 단계 종류로 거른다 · 접속처 글은 빗금을 건너뛴다 · 등록부가 새 사유를 내보낸다', () => {
  const src = stripComments(fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8'));
  const core = src.slice(src.indexOf('function canonIdracCore('));
  assert.ok(core.indexOf('LEAD_ONE_SLASH.test(s)') >= 0 && core.indexOf('LEAD_ONE_SLASH.test(s)') < core.indexOf('for (let i = 0; i < 8; i++)'), '빗금 하나 판정은 고리 앞');
  assert.match(core, /if \(host === `\$\{scheme\}:`\) issue = issue \|\| EMPTY_NAME_REASON;/);
  assert.match(src, /if \(stages\[i \+ 1\]\.scheme\) continue;/);
  assert.match(src, /stages\.push\(\{ host: stageOf\(scheme, s\), scheme: SCHEME_LETTERS\.test\(m\[1\]\) \}\)/);
  // 68회차 R68L-1: 권한부 자리는 authoritySpan 하나(접속처 글 · 이름 읽기가 같이 쓴다)
  assert.match(src, /special = sc === 'https' \|\| sc === 'http';\s*if \(special\) while \(k < h\.length && \(h\[k\] === '\/' \|\| h\[k\] === '\\\\'\)\) k\+\+;/);
  assert.equal(registry.EMPTY_NAME_REASON, EMPTY_NAME);
  assert.equal(registry.idracHostStages, HF.idracHostStages);
});
