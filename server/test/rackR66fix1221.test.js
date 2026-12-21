// 랙 실장도 — 2026-12-21 66회차(65회차 수정분 반증) 수정의 회귀.
//   R66S-1(S 재현 · 65회차 R65S-1 이 덜 고친 것 — iDRAC 등록부가 생긴 때부터): 65회차 `canonIdracHost` 는 스킴 글자 꼴(대소문자 · 빗금 · 역빗금)만 알아,
//          URL 이 지우는 글자(탭 · 줄바꿈 — 'HT<탭>TPS://x')와 IDNA 가 지우거나 접는 글자(ZWSP · SHY · 전각 'ｈｔｔｐｓ://x')가 낀 스킴 · 빠진 콜론('https//x') · 다른 스킴 + 빗금 하나('ssh:/x')를
//          스킴 없는 값으로 읽고 'https://' 를 붙여 새 등록에서도 저장했다 — URL 이 읽는 이름 'https' 라 수집은 실패하고, 랙 가림 재료는 'https' 를 주소로 삼아
//          운영자 화면에 사람이 적은 FQDN 을 원문으로 보이고 'see https://www.example.com' 을 '(주소 가림)//www.example.com' 으로 가렸다(S 무작위 대조 1,085꼴 중 579).
//          고침(꼴로 — 글자 목록을 늘리지 않는다): ① URL 처럼 탭 · 줄바꿈을 먼저 지운다 ② 권한부 바로 뒤 ':' + 빗금 · 빗금 둘(그 뒤에 글)이면 스킴 흉내(`SCHEME_LIKE`) — 거절하고
//          떼어 안쪽 이름을 본다(옛 저장값이면 랙 재료가 그 이름을 더한다) ③ 결과 대조 — URL 이 읽는 이름이 스킴 낱말(http · https)이면 거절.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripComments } from './_stripComments.js';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr66fix-'));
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
const R = registry.SCHEME_LIKE_REASON;
const urlName = (h) => { try { return new URL(`${h}/redfish/v1`).hostname; } catch { return null; } };

test('R66S-1 ① 꼴 표 — 탭 · 줄바꿈은 URL 처럼 지우고 · 숨은 글자 · 전각 · 빠진 콜론 · 빗금 하나 다른 스킴은 스킴 흉내로 거절 · 정당한 꼴은 그대로', () => {
  const C = registry.canonIdracHost;
  const ok = [
    ['HT\tTPS://idrac-t1.mgmt.example', 'https://idrac-t1.mgmt.example', 1],
    ['https:\t//idrac-t2.mgmt.example', 'https://idrac-t2.mgmt.example', 1],
    ['htt\nps://idrac-t3.mgmt.example', 'https://idrac-t3.mgmt.example', 1],
    ['https:\r//idrac-t4.mgmt.example', 'https://idrac-t4.mgmt.example', 1],
    ['idrac-a.example\t.local', 'https://idrac-a.example.local', 0],
    ['idrac.example//', 'https://idrac.example', 0],                          // 끝 빗금은 예전처럼 지운다(뒤에 글이 없으면 흉내 아님)
    ['https://idrac.example//', 'https://idrac.example', 1],
    ['idrac.example:443/redfish', 'https://idrac.example:443/redfish', 0],
    ['https://[2001:db8::1]:443/', 'https://[2001:db8::1]:443', 1],
    ['https://idrac.example/a/b', 'https://idrac.example/a/b', 1],
    ['https://user@idrac.example', 'https://user@idrac.example', 1],
    ['10.1.2.3', 'https://10.1.2.3', 0],
    ['https://HTTPS:\t//idrac-l2.example', 'https://idrac-l2.example', 2],    // 옛 저장값(탭 낀 겹침) — 이제 겹침으로 보인다
  ];
  for (const [inp, host, nested] of ok) assert.deepEqual(C(inp), { host, issue: null, nested }, JSON.stringify(inp));
  // 정당한 국제화 이름 · 이름 안 무시 글자 · 전각 점은 받는다(두 읽기가 같다 — ⑤ 가 과하게 거절하지 않는다)
  for (const inp of ['https://idrac-ab.ไทย.example', 'idrac.예시.kr', 'idrac。example', 'idrac-e\u0301.example', 'https://root@idrac-zz.ไทย.example', 'b_c。ＡＢ\t｡example',
    'idrac\u200B.example', 'https://idrac-pn.xn--o3cw4h.example', 'idrac.ｅｘａｍｐｌｅ', 'ㄱㄴ.example', 'idrac-01.mgmt.example:8443']) assert.equal(C(inp).issue, null, JSON.stringify(inp));
  // 공백 · 고립 결합 문자 · 두 읽기가 다른 꼴은 각 사유로
  assert.equal(C('ssh/ /idrac.example').issue, registry.SPACE_REASON);
  assert.equal(C('idrac.example/a\u3000b').issue, registry.SPACE_REASON);
  assert.equal(C('ssh/\u0301/idrac.example').issue, registry.ORPHAN_MARK_REASON);
  assert.equal(C('ssh/\u200B/idrac.example').issue, registry.READ_DIFF_REASON);
  assert.equal(C('ssh/／/idrac.example').issue, registry.READ_DIFF_REASON);
  const bad = [
    ['\u200Bhttps://idrac-t5.mgmt.example', 'https://idrac-t5.mgmt.example', 1],
    ['\u00ADhttps://idrac-t6.mgmt.example', 'https://idrac-t6.mgmt.example', 1],
    ['ｈｔｔｐｓ://idrac-t7.mgmt.example', 'https://idrac-t7.mgmt.example', 1],
    ['ht\u2060tps://idrac-t8.example', 'https://idrac-t8.example', 1],
    ['https\u200B://idrac-t9.example', 'https://idrac-t9.example', 1],
    ['https//idrac-m.example', 'https://idrac-m.example', 1],                  // 빠진 콜론
    ['ssh:/idrac-s.example', 'https://idrac-s.example', 1],                    // 다른 스킴 + 빗금 하나(65회차 S 추정)
    ['SSH:\\idrac-s2.example', 'https://idrac-s2.example', 1],
    ['https://\u200Bhttps://idrac-l1.example', 'https://idrac-l1.example', 2], // 옛 판이 저장한 꼴 — 안쪽 이름
    ['https://https//idrac-l4.example', 'https://idrac-l4.example', 2],
  ];
  for (const [inp, host, nested] of bad) assert.deepEqual(C(inp), { host, issue: R, nested }, JSON.stringify(inp));
  // 결과 대조 — 권한부 꼴로는 못 잡아도 URL 이 읽는 이름이 스킴 낱말이면 거절(안쪽 이름은 모른다)
  for (const inp of ['https', 'http://HTTPS', 'ｈｔｔｐｓ', 'https://ｈｔｔｐ']) assert.equal(C(inp).issue, R, JSON.stringify(inp));
  // '?' · '#' 는 거절 — 수집이 저장값 뒤에 Redfish 경로를 그대로 잇는다('ssh:?//x' 는 URL 이 'ssh' 를 이름으로 읽는다 — 메인 무작위 대조가 찾음)
  for (const inp of ['https:?//idrac-q.example', 'ssh:#//idrac-f.example', 'https://idrac.example/?x=1', 'idrac.example#a']) assert.equal(C(inp).issue, registry.QUERY_REASON, JSON.stringify(inp));
  // 65회차 꼴은 그대로(다른 스킴 · 겹침 상한)
  assert.match(C('ssh://idrac-10.example').issue || '', /http · https 주소만/);
  assert.match(C('https://'.repeat(10) + 'x').issue || '', /여러 번 겹쳤/);
  // 겹침 상한 뒤에 남은 스킴 흉내도 거절(8겹 + 빠진 콜론 — 받으면 URL 이 'ssh' 를 이름으로 읽는다 · 메인 변이 S16)
  assert.match(C('https://'.repeat(8) + 'ssh//idrac-11.example').issue || '', /여러 번 겹쳤/);
  // 첫 사유를 유지 — 다른 스킴 뒤에 스킴 흉내가 와도 다른 스킴 사유(메인 변이 S20)
  assert.match(C('ssh://\u200Bhttps://idrac-12.example').issue || '', /http · https 주소만/);
  // 뼈대(NFKC + 무시 글자 지움)가 거절되는 꼴이면 URL 이름이 같아도 거절 — 사람이 읽는 꼴이 질의 · 스킴 흉내다(메인 변이 S12)
  assert.equal(C('idrac.example/path？x').issue, registry.READ_DIFF_REASON);
  assert.equal(C('idrac-13.example/\u200B/idrac-13.example').issue, registry.READ_DIFF_REASON);
  // 등록 입력 판정(normalize)이 같은 꼴 — 거절 사유가 그대로 나간다
  assert.deepEqual(registry.idracInputIssue({ id: 'z1', name: 'n', host: 'HT\tTPS://idrac-z1.example', username: 'u', password: 'p' }), { issue: null, host: 'https://idrac-z1.example' });
  assert.equal(registry.idracInputIssue({ id: 'z2', name: 'n', host: '\u200Bhttps://idrac-z2.example', username: 'u', password: 'p' }).issue, R);
});

test('R66S-1 ② 결과 대조(무작위) — 등록이 받는 값은 URL 이 사람이 적은 이름을 읽거나, 거절이다(스킴 × 끼운 글자 × 자리 × 구분자 + 무작위 글자)', () => {
  const T = 'idrac-z.example';
  const schemes = ['https', 'HTTPS', 'Https', 'http', 'ｈｔｔｐｓ', 'ssh', 'SSH', 'hTtP'];
  const ins = ['', '\t', '\n', '\r', '\u200b', '\u00ad', '\u200d', '\u2060', '\ufeff', '\u00a0', '\u034f', '\u3000', '\u200c', ' ', '\u180e', '\ufe0f'];
  const seps = ['://', ':/', ':\\\\', ':\\', ':///', '//', ':', ':?//', ':#//', '/\\'];
  let n = 0; let accepted = 0; const bad = [];
  const check = (s) => {
    n += 1;
    const r = registry.idracInputIssue({ id: 'z', name: 'n', host: s, username: 'u', password: 'p' });
    if (r.issue) return;
    accepted += 1;
    const h = urlName(r.host);
    if (h !== T) bad.push({ s, host: r.host, h });
  };
  for (const sc of schemes) for (const ic of ins) for (const sep of seps) {
    check(ic + sc + sep + T);
    check(sc.slice(0, 2) + ic + sc.slice(2) + sep + T);
    check(sc + sep.slice(0, 1) + ic + sep.slice(1) + T);
    check(sc + sep + ic + T);
  }
  // 무작위: (스킴 낱말 + 구분자) 겹을 1~3개 — 낱말 · 구분자 안 아무 자리에 보이지 않는 · 호환(전각) · 공백 글자 하나씩(Math.imul — 쏠리지 않는 난수).
  //   사람이 보는 꼴은 늘 '스킴 + 구분자 + 이름' 이다 — 보이는 글자('.' · '@' · 'x')나 구분자 없이 붙인 낱말('httpidrac')은 사람이 보는 이름 자체가 달라 이 대조의 대상이 아니다.
  const pool = [...ins, '\u0301', '\u3164', '\u115f', '\u2028', '\u0085', '：', '／', '＼'];
  const put = (w) => { const at = rnd(w.length + 1); return w.slice(0, at) + pool[rnd(pool.length)] + w.slice(at); };
  let seed = 66;
  const rnd = (k) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % k; };
  for (let i = 0; i < 4000; i++) {
    let s = '';
    const parts = 1 + rnd(3);
    for (let p = 0; p < parts; p++) s += put(schemes[rnd(schemes.length)]) + put(seps[rnd(seps.length)]);
    check(s + T);
  }
  assert.ok(n > 6000 && accepted > 300, `대조 수 ${n} · 받음 ${accepted}`);
  assert.deepEqual(bad.slice(0, 5), [], `받았는데 URL 이 다른 이름을 읽는 꼴 ${bad.length}개`);
});

test('R66S-1 ③ 실제 등록 — 탭 · 줄바꿈 꼴은 바른 꼴로 저장 · 숨은 글자 · 전각 꼴은 거절 · 운영자 화면에 사람이 적은 이름이 가려지고 공개 글은 과하게 가리지 않는다', async () => {
  const INP = ['HT\tTPS://idrac-t1.mgmt.example', 'https:\t//idrac-t2.mgmt.example', 'htt\nps://idrac-t3.mgmt.example', 'https:\r//idrac-t4.mgmt.example',
    '\u200Bhttps://idrac-t5.mgmt.example', '\u00ADhttps://idrac-t6.mgmt.example', 'ｈｔｔｐｓ://idrac-t7.mgmt.example'];
  const r = registry.importServers(INP.map((h, i) => srv(40 + i, h)));
  assert.equal(r.added, 4, JSON.stringify(r));
  assert.deepEqual(r.skipped.map((x) => [x.id, x.reason]), [['q44', R], ['q45', R], ['q46', R]]);
  const hosts = registry.loadRegistry().filter((s) => /^q4\d$/.test(s.id)).map((s) => s.host).sort();
  assert.deepEqual(hosts, [1, 2, 3, 4].map((n) => `https://idrac-t${n}.mgmt.example`));
  for (const h of hosts) assert.match(urlName(h), /^idrac-t\d\.mgmt\.example$/, '수집이 사람이 적은 이름으로 붙는다');
  const op = async (body) => { const x = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(x.statusCode, 200, JSON.stringify(x.body)); return x.body; };
  const site = (await op({ op: 'site.add', corpId: 'kr', name: 'KS66' })).id; const room = (await op({ op: 'room.add', siteId: site, name: 'KR66' })).id;
  let rev = 0; const rk = await op({ op: 'rack.add', roomId: room, rev, rack: { name: 'K66', heightU: 42 } }); rev = rk.rev;
  const labels = [1, 2, 3, 4].map((n) => `bmc idrac-t${n}.mgmt.example x`).concat(['see https://www.example.com', 'plain label']);
  for (const [i, label] of labels.entries()) rev = (await op({ op: 'place.add', rackId: rk.id, rev, place: { face: 'full', uStart: i * 2 + 1, uSize: 1, kind: 'other', label } })).rev;
  const got = ((await call('GET /tools/rack/room/:id', { user: OP, params: { id: room } })).body?.places || []).map((p) => p.label);
  const joined = got.join(' | ');
  for (const n of [1, 2, 3, 4]) assert.ok(!joined.includes(`idrac-t${n}`), `운영자에게 등록 이름 원문이 보이지 않는다 — ${joined}`);
  assert.ok(got.includes('see https://www.example.com'), `'https' 가 재료가 아니다(과한 가림 없음) — ${joined}`);
  assert.ok(got.includes('plain label'), joined);
  for (const n of [40, 41, 42, 43]) registry.removeServer(`q${n}`);
});

test('R66S-1 ④ 옛 판이 저장한 흉내 꼴(파일 그대로) — 운영자 화면에 사람이 적은 이름이 가려진다 · 수집이 붙는 이름도 그대로 가린다(40회차 불변식)', async () => {
  registry.importServers([1, 2, 3, 4].map((n) => srv(50 + n, `https://idrac-l${n}.mgmt.example`)));
  const file = path.join(tmp, 'idrac.json');
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const OLD = { q51: 'https://\u200Bhttps://idrac-l1.mgmt.example', q52: 'https://HTTPS:\t//idrac-l2.mgmt.example', q53: 'https://ｈｔｔｐｓ://idrac-l3.mgmt.example', q54: 'https://https//idrac-l4.mgmt.example' };
  for (const s of j.servers) if (OLD[s.id]) s.host = OLD[s.id];
  fs.writeFileSync(file, JSON.stringify(j)); const t = new Date(Date.now() + 5000); fs.utimesSync(file, t, t);
  assert.deepEqual(registry.loadRegistry().filter((s) => OLD[s.id]).map((s) => s.host).sort(), Object.values(OLD).sort(), '옛 저장값 그대로(접속처는 바꾸지 않는다)');
  for (const h of Object.values(OLD)) assert.equal(urlName(h), 'https', `옛 값의 수집 이름 — ${JSON.stringify(h)}`);
  const op = async (body) => { const x = await call('POST /tools/rack/op', { user: ADMIN, body }); assert.equal(x.statusCode, 200, JSON.stringify(x.body)); return x.body; };
  const site = (await op({ op: 'site.add', corpId: 'kr', name: 'KL66' })).id; const room = (await op({ op: 'room.add', siteId: site, name: 'KL66R' })).id;
  let rev = 0; const rk = await op({ op: 'rack.add', roomId: room, rev, rack: { name: 'L66', heightU: 42 } }); rev = rk.rev;
  const labels = [1, 2, 3, 4].map((n) => `bmc idrac-l${n}.mgmt.example x`).concat(['see https://www.example.com']);
  for (const [i, label] of labels.entries()) rev = (await op({ op: 'place.add', rackId: rk.id, rev, place: { face: 'full', uStart: i * 2 + 1, uSize: 1, kind: 'other', label } })).rev;
  const got = ((await call('GET /tools/rack/room/:id', { user: OP, params: { id: room } })).body?.places || []).map((p) => p.label);
  const joined = got.join(' | ');
  for (const n of [1, 2, 3, 4]) assert.ok(!joined.includes(`idrac-l${n}`), `운영자에게 사람이 적은 이름 원문이 보이지 않는다 — ${joined}`);
  assert.ok(got.includes('see (주소 가림)//www.example.com'), `수집 이름('https')은 그대로 가린다(40회차 · 관리자가 다시 저장 + 기록 지우기로 풀린다 — 65회차 타협) — ${joined}`);
  // 다시 저장하면 — 흉내 꼴은 거절(사유) · 바른 꼴로 고치면 저장된다
  const again = registry.importServers([srv(51, '\u200Bhttps://idrac-l1.mgmt.example'), srv(52, 'HTTPS:\t//idrac-l2.mgmt.example')]);
  assert.deepEqual(again.skipped.map((x) => [x.id, x.reason]), [['q51', R]]);
  assert.equal(registry.loadRegistry().find((s) => s.id === 'q52').host, 'https://idrac-l2.mgmt.example');
});

test('R66S-1 ⑤ 연결 시험 · 비밀 승계 비교 · 랙 재료가 같은 꼴(배선) · 최악 입력 비용은 길이에 비례', async () => {
  const r = await registry.testServer({ host: '\u200Bhttps://idrac-x.example', username: 'u', password: 'p' });
  assert.equal(r.ok, false); assert.equal(r.reason, R);
  const src = stripComments(fs.readFileSync(new URL('../src/idrac/registry.js', import.meta.url), 'utf8'));
  assert.match(src, /const testHostKey = \(h\) => canonIdracForm\(/);   // 67회차 R67L-1: 꼴만(host 는 canonIdracHost 와 같다)
  const hf = stripComments(fs.readFileSync(new URL('../src/idrac/hostForm.js', import.meta.url), 'utf8')); // R66W-2 — 판정 코어는 hostForm.js 로 옮겼다
  assert.match(hf, /let s = String\(raw \?\? ''\)\.trim\(\)\.replace\(URL_TAB_NL, ''\);/, '탭 · 줄바꿈을 스킴 판정 전에 지운다');
  const mat = stripComments(fs.readFileSync(new URL('../src/rack/material.js', import.meta.url), 'utf8'));
  assert.match(mat, /const c = host\.length <= HOST_MAX_LEN \? canonIdracForm\(host\) : null;\s*if \(!c \|\| c\.nested < 2\) return base;/);
  // ReDoS — 권한부 · 빗금 · 콜론 연속의 최악 꼴(2,048자 상한 안)에서 길이를 두 배로 해도 비용이 제곱으로 늘지 않는다(비율)
  const C = registry.canonIdracHost;
  const shapes = [(k) => 'a:'.repeat(k), (k) => ':'.repeat(k), (k) => 'a' + '/'.repeat(k) + ':', (k) => 'x'.repeat(k) + ':' + '/'.repeat(k), (k) => ('ｈ' + '\u200b').repeat(k) + '//'];
  const time = (f, k) => { const s = f(k); const t0 = process.hrtime.bigint(); for (let i = 0; i < 200; i++) C(s); return Number(process.hrtime.bigint() - t0); };
  for (const f of shapes) {
    time(f, 256);
    const a = Math.min(time(f, 512), time(f, 512)); const b = Math.min(time(f, 1024), time(f, 1024));
    assert.ok(b / a < 3.5, `두 배 길이 비용 비 ${(b / a).toFixed(2)} — ${f(4)}`);
  }
});
