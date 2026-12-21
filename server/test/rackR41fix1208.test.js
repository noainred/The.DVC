// 랙 실장도 41회차 R41L-1(낮음 · 40회차 수정이 만든 것 — L 재현 · 메인 재현) 회귀.
//   40회차 `rack/material.js HOST_BODY_HAS_ADDR` 가 평문 host 마다 입력한 몸(`typedBody`)을 두 번 잘랐고(앞 판정 한 번 · `hostBody` 의 `urlHostStem || typedBody` 한 번),
//   `auth/addressMask.js urlHostStem` 은 평문 판정 앞에서 매번 trim · replace 로 글을 두 벌 만들었다 — 기록 관리(GET mask-seen)가 흡수 뒤에 6만 대 재료를 **한 덩어리로 다시 모으는**
//   `currentMaterialSets` 가 39회차 판 76~86ms → 108~137ms(L · 메인 다시 잼 78~88 → 107~135ms · 최소값이 겹치지 않음). 기록 지우기 차례도 같은 한 덩어리였다.
//   고침: ① 입력한 몸은 한 번만 자른다 ② 평문 판정은 등록한 글 그대로 정규식 하나로(앞뒤 공백 · 스킴까지) ③ 기록 관리는 **그 흡수가 모은 재료를 그대로**(`out.material`) —
//   다시 모으지 않는다 ④ 기록 지우기 차례는 지금 값을 조각으로(`currentMaterialSetsAsync` — 1,024대마다 양보).
//   ③ ④ 로 39회차 정정이 적은 '기억이 빈 뒤 약 1초' 동기 덩어리도 기록 관리 · 기록 지우기에서 없어진다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr41-'));
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ } });
process.env.CONFIG_DIR = tmp; process.env.RACK_DB = path.join(tmp, 'rack.db'); process.env.RACK_SELF_CHECK = '1';
delete process.env.DATA_SOURCE;

const dc = await import(`${S}/datacenter/store.js`);
const { store } = await import(`${S}/store.js`);
const registry = await import(`${S}/idrac/registry.js`);
const invCache = await import(`${S}/idrac/invCache.js`);
const RT = await import(`${S}/routes/api/rack.js`);
const R = await import(`${S}/rack/db.js`);
const M = await import(`${S}/rack/material.js`);
const AM = await import(`${S}/auth/addressMask.js`);
const { setDataSource } = await import(`${S}/runtime-settings.js`);
after(() => R._closeForTest());

const routes = new Map();
RT.registerRack({ get: (p, ...h) => routes.set(`GET ${p}`, h), post: (p, ...h) => routes.set(`POST ${p}`, h) });
async function call(key, { user, params = {}, query = {}, body = {} }) {
  const res = { statusCode: 200, headers: {}, body: undefined, status(c) { this.statusCode = c; return this; }, json(o) { this.body = o; return this; }, setHeader(k, v) { this.headers[k] = v; }, set() { return this; }, end(b) { this.raw = b; return this; } };
  const req = { user, params, query, body, ip: '127.0.0.1', headers: {}, method: key.split(' ')[0], originalUrl: `/api${key.replace(/^\w+ /, '')}` };
  for (const h of routes.get(key)) { let n = false; await h(req, res, () => { n = true; }); if (!n) break; }
  return res;
}
const ADMIN = { username: 'admin', role: 'admin', scope: { vcenters: [], regions: [], writeVcenters: [] } };
store.snapshot = { ...store.snapshot, initial: false, generatedAt: Date.now(), vcenters: [{ id: 'vc-a', name: 'a', status: 'ok' }], hosts: [], vms: [] };
setDataSource('live');
dc.addDatacenter({ id: 'kr', name: 'KR' }); dc.setVcenterDatacenter('vc-a', 'kr');
registry.importServers([
  { id: 's-a', name: 'srv-a', host: 'https://idrac-r41a.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVR41A1', vcenterId: 'vc-a' },
  { id: 's-b', name: 'srv-b', host: 'https://idrac-r41b.mgmt.example', username: 'root', password: 'x', serviceTag: '', vcenterId: 'vc-a' },
]);
// 66회차 R66S-1: 등록부가 '?' · '#' 든 주소를 거절한다 — 옛 판이 저장한 'URL 꼴 host' 는 남아 있으므로 파일에 직접 넣는다(재료 · 기록 관리는 그 값을 그대로 다룬다)
const putLegacyHosts = (map) => {
  const file = path.join(tmp, 'idrac.json'); const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const s of j.servers) if (map[s.id]) s.host = map[s.id];
  fs.writeFileSync(file, JSON.stringify(j)); const t = new Date(Date.now() + 5000); fs.utimesSync(file, t, t);
  for (const [id, h] of Object.entries(map)) assert.equal(registry.loadRegistry().find((s) => s.id === id)?.host, h, `옛 저장값 ${id}`);
};
putLegacyHosts({ 's-b': 'https://idrac-r41b.mgmt.example?x' });
invCache.setInventory('s-b', { system: { serviceTag: 'INVR41B', model: 'R650', hostName: 'h-b' }, collectedAt: Date.now() });
const passes = () => { const p = M._materialPassesForTest(); return p; };
const delta = (a, b) => ({ sync: b.sync - a.sync, async: b.async - a.async });

// 40회차 판의 urlHostStem(떼고 판정) — 새 판과 답이 같아야 한다(빠르게 만든 것이 뜻을 바꾸지 않았는가)
const REF_PLAIN = /^[A-Za-z0-9._~!$&'()*+,;=-]+(?::\d+)?(?:\/|$)/;
const REF_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
function refStem(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  const rest = raw.trim().replace(REF_SCHEME, '');
  if (REF_PLAIN.test(rest)) return '';
  let out = '';
  try { let h = new URL(`https://${rest}`).hostname; if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1); out = AM.trimTrailingDots(h); } catch { out = ''; }
  return out;
}

test('R41L-1 ② urlHostStem — 정규식 하나로 판정해도 40회차 판(떼고 판정)과 같은 답(앞뒤 공백 · 스킴 · 포트 · 끝 글자 무작위 4만 건)', () => {
  const fixed = [
    'idrac-1.mgmt.example', '  idrac-1.mgmt.example  ', '\u00a0https://idrac-1.mgmt.example\u3000', '\ufeffhttps://idrac-1.mgmt.example', 'https://idrac-1.mgmt.example:443 ',
    'https://idrac-1.mgmt.example :443', 'HTTPS://Idrac-1.Mgmt.Example/redfish', 'https://https://x.example', 'https://', ' https:// ', 'idrac-1.mgmt.example:', 'idrac-1.mgmt.example?x',
    'idrac-1.mgmt.example#x', 'https:///idrac-1.mgmt.example', 'https:\\\\idrac-1.mgmt.example', 'root@idrac-1.mgmt.example', '[2001:db8::1]:443', 'idrac-1。mgmt。example',
    'idrac-1.mgmt.example\n', '\tidrac-1.mgmt.example\t/x', 'a+b.c-d://idrac-1.mgmt.example', '1a://idrac-1.mgmt.example', 'x:1//y', 'host \n', ' \u2028host\u2029 ', 'host\u200b',
  ];
  const parts = ['https://', 'http://', 'HTTPS://', 'a+b://', '//', '/', '\\', ':', ':443', ':', '?', '#', '@', '%41', '[', ']', '.', '。', '-', '_', '~', '!', '$', '&', "'", '(', ')', '*', '+', ',', ';', '=',
    ' ', '\t', '\n', '\r', '\u00a0', '\ufeff', '\u2028', '\u3000', '\u200b', 'idrac', 'IDRAC', 'mgmt', 'example', '10', '0', 'é', '—', 'x'];
  let seed = 0x41a7c3d1;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
  const cases = [...fixed];
  for (let i = 0; i < 40000; i += 1) { let s = ''; const k = 1 + rnd(8); for (let j = 0; j < k; j += 1) s += parts[rnd(parts.length)]; cases.push(s); }
  let bad = 0; const first = [];
  for (const c of cases) { const a = AM.urlHostStem(c); const b = refStem(c); if (a !== b) { bad += 1; if (first.length < 5) first.push({ c, a, b }); } }
  assert.equal(bad, 0, JSON.stringify(first));
});

test('R41L-1 ① 입력한 몸은 값 하나에 한 번만 자른다(평문 · URL 꼴 · 기호뿐 모두)', () => {
  for (const host of ['https://idrac-r41a.mgmt.example', 'https://idrac-j2。mgmt。example', 'https://—', 'https://idrac-r41b.mgmt.example?x', 'bmc7']) {
    const n0 = M._typedBodyCallsForTest();
    M._hostOfServerForTest({ id: 'x1', host });
    assert.equal(M._typedBodyCallsForTest() - n0, 1, `${host} — 예전 판: 2`);
  }
  // 뜻은 그대로(40회차 시험이 넓게 본다 — 여기서는 대표 꼴만)
  assert.equal(M._hostOfServerForTest({ id: 'c-dash.mgmt.example', host: 'https://—' }), 'c-dash.mgmt.example');
  assert.equal(M._hostOfServerForTest({ id: 'x', host: 'https://idrac-r41a.mgmt.example' }), 'https://idrac-r41a.mgmt.example');
  assert.equal(M._hostOfServerForTest({ id: 'x', host: 'https://idrac-j2。mgmt。example' }), 'https://idrac-j2。mgmt。example');
});

test('R41L-1 ③ 기록 관리는 흡수가 모은 재료를 그대로 — 재료를 한 번만(조각으로) 모은다 · 지금 값(인벤토리 태그 · URL 꼴 host)은 지울 후보가 아니다', async () => {
  // 인벤토리에서만 읽힌 태그 · '?x' 꼴 host 를 기록에 넣는다(쓰기의 흡수가 아니라 기록 관리 자신의 흡수 — forceInv)
  const p0 = passes();
  const r = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  const d = delta(p0, passes());
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.deepEqual(d, { sync: 0, async: 1 }, `흡수의 조각 모으기 한 번뿐 — 예전 판: 흡수(조각) + 다시 모으기(한 덩어리) ${JSON.stringify(d)}`);
  const st = await R.maskState();
  assert.ok(st.tags.has('INVR41B') && st.hosts.has('https://idrac-r41b.mgmt.example?x'), '기록 관리의 흡수가 인벤토리 태그 · URL 꼴 host 를 기록했다');
  const keys = new Set((r.body.stale || []).map((x) => `${x.kind}:${x.key}`));
  for (const k of ['t:INVR41B', 'h:https://idrac-r41b.mgmt.example?x', 'h:https://idrac-r41a.mgmt.example', 't:SVR41A1']) assert.ok(!keys.has(k), `${k} 는 지금 값 — 지울 후보가 아니다`);
  // 등록부에서 빼면 다음 기록 관리에서 지울 후보(지금 값 판정이 그 흡수의 재료와 같은 때)
  registry.importServers([{ id: 's-a', name: 'srv-a', host: 'https://idrac-r41a.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVR41A1', vcenterId: 'vc-a' }], 'replace');
  const r2 = await call('GET /tools/rack/mask-seen', { user: ADMIN });
  const k2 = new Set((r2.body.stale || []).map((x) => `${x.kind}:${x.key}`));
  assert.ok(k2.has('h:https://idrac-r41b.mgmt.example?x') && k2.has('t:INVR41B'), [...k2].join(' '));
  assert.ok(!k2.has('h:https://idrac-r41a.mgmt.example') && !k2.has('t:SVR41A1'));
  // 인벤토리 태그까지 모으지 않은 흡수의 재료는 '지금 값' 으로 쓰지 않는다(태그가 빠져 지금 값이 지울 후보로 보이지 않게)
  assert.equal(M.materialSetsOf({ hosts: ['a'], tags: [], invTags: false }), null);
  assert.equal(M.materialSetsOf(null), null);
  assert.deepEqual([...M.materialSetsOf({ hosts: ['a'], tags: ['T'], invTags: true }).t], ['T']);
});

test('R41L-1 ④ 기록 지우기 차례는 지금 값을 조각으로 모은다(한 덩어리 0) · 지금 값은 여전히 건너뛴다', async () => {
  registry.importServers([
    { id: 's-a', name: 'srv-a', host: 'https://idrac-r41a.mgmt.example', username: 'root', password: 'x', serviceTag: 'SVR41A1', vcenterId: 'vc-a' },
    { id: 's-b', name: 'srv-b', host: 'https://idrac-r41b.mgmt.example', username: 'root', password: 'x', serviceTag: '', vcenterId: 'vc-a' },
  ], 'replace');
  putLegacyHosts({ 's-b': 'https://idrac-r41b.mgmt.example?x' });
  invCache.setInventory('s-b', { system: { serviceTag: 'INVR41B', model: 'R650', hostName: 'h-b' }, collectedAt: Date.now() });   // 앞 시험이 등록부에서 뺄 때 인벤토리도 비었다
  await call('GET /tools/rack/mask-seen', { user: ADMIN });
  const p0 = passes();
  const f = await call('POST /tools/rack/op', { user: ADMIN, body: { op: 'mask.forget', items: [{ kind: 'h', key: 'https://idrac-r41b.mgmt.example?x' }, { kind: 't', key: 'INVR41B' }, { kind: 'h', key: 'r41-gone.example' }] } });
  const d = delta(p0, passes());
  assert.equal(f.statusCode, 200, JSON.stringify(f.body));
  assert.deepEqual(d, { sync: 0, async: 1 }, `예전 판: 한 덩어리 1 — ${JSON.stringify(d)}`);
  assert.equal(f.body.skippedCurrent, 2, `지금 값 둘(URL 꼴 host · 인벤토리 태그)은 건너뜀 — ${JSON.stringify(f.body)}`);
  const st = await R.maskState();
  assert.ok(st.tags.has('INVR41B') && st.hosts.has('https://idrac-r41b.mgmt.example?x'));
});
