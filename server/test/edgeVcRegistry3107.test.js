import './_isolateConfig.js';
// v3.107.0(vCenter 법인 전환 1단계 — 시안 docs/design/corp-federation-vcenter · 사용자 컨펌 2026-12-19 '추천대로 Opus 로 1단계 구현'):
//   엣지 요약 만들기(agent/vcRegistryPush.js) · 중앙 보관(central/edgeVcRegistry.js) · 수신 라우트(/api/central/vc-registry-report) ·
//   대조(compareVcRegistries) · 관리자 조회(/api/admin/vcenter-edge-registry) 를 실제로 부른다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const TOKEN = 'shared-central-token-3107';
process.env.CENTRAL_TOKEN = TOKEN;

let R; let P; let config; let srv; let base; let AGENT_TOKEN; let auth;

before(async () => {
  ({ config } = await import('../src/config.js'));
  R = await import('../src/central/edgeVcRegistry.js');
  P = await import('../src/agent/vcRegistryPush.js');
  auth = await import('../src/auth/auth.js');
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js');
  const { adminRouter } = await import('../src/routes/admin.js');
  auth.createUser({ username: 'sadm3107', role: 'admin', name: 'S', scope: { vcenters: ['vc-a'] } }, { trusted: true });
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/central', centralRouter);
  app.use((req, _r, n) => {
    const name = req.headers['x-u'];
    if (!name) return n();
    if (name === 'full') { req.user = { username: 'full', role: 'admin', scope: null }; return n(); }
    if (name === 'demo') { req.user = { username: 'demo', role: 'admin', scope: null, demoGuest: true }; return n(); }
    const u = auth.listUsers().find((x) => x.username === name);
    req.user = u ? { username: u.username, role: u.role, scope: u.scope } : null; n();
  });
  app.use('/api/admin', adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
  const { issueAgentToken } = await import('../src/central/agentTokens.js');
  AGENT_TOKEN = issueAgentToken('edge-pl').token;
});
after(() => { srv?.close(); });

const post = (body, token, name = 'edge-pl') => fetch(`${base}/api/central/vc-registry-report?agent=${encodeURIComponent(name)}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': token }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

test('엣지 요약 — 비밀 · 계정 · 지역을 싣지 않고 주소는 스킴+호스트만 · 등록부를 못 읽으면 목록 없이 unreadable', () => {
  P._resetVcRegistryPushForTest();
  const reg = [{ id: 'vc-pl', name: 'PL', host: 'https://admin:pw@vc.pl.example:8443/sdk?x=1', username: 'administrator@vsphere.local', password: 'S3cret!',
    enabled: true, maintenance: false, collectMode: 'direct', location: { city: 'Warsaw', country: 'PL', region: 'EMEA', lat: 52.2, lon: 21 } }];
  const b = P.buildVcRegistryReport(1_000, { loadError: () => null, load: () => reg });
  assert.equal(b.items.length, 1);
  const it = b.items[0];
  assert.deepEqual(it, { id: 'vc-pl', name: 'PL', host: 'https://vc.pl.example:8443', enabled: true, maintenance: false, location: { city: 'Warsaw', country: 'PL', lat: 52.2, lon: 21 } });
  const text = JSON.stringify(b);
  for (const bad of ['S3cret', 'administrator', 'admin:pw', 'EMEA', 'sdk']) assert.ok(!text.includes(bad), `요약에 ${bad} 가 실리면 안 된다`);
  const u = P.buildVcRegistryReport(900, { loadError: () => ({ readError: true, code: 'EACCES' }), load: () => reg });
  assert.deepEqual(u.unreadable, { code: 'EACCES' }); assert.equal(u.items, undefined, '못 읽으면 마지막 목록을 지금 등록으로 올리지 않는다');
  assert.ok(u.gen > b.gen, '판 번호는 시계가 뒤로 가도 늘 커진다');
  const c = P.buildVcRegistryReport(2_000, { loadError: () => ({ reason: '손상' }), load: () => reg });
  assert.deepEqual(c.unreadable, { code: 'corrupt' }, '손상도 못 읽음');
});

test('중앙 정제 — 아는 칸만 · 주소는 스킴+호스트 · 지역 · 비밀번호 버림 · 중복 id · 상한', () => {
  R._resetEdgeVcRegistryForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true });
  const s = R.sanitizeEdgeVcItem({ id: 'vc-1', name: 'A', host: 'https://u:p@VC1.example/x?y', password: 'pw', username: 'u', location: { region: 'APAC', city: 'Seoul', lat: '37.5', lon: 999 }, evil: 1 });
  assert.deepEqual(s, { id: 'vc-1', name: 'A', host: 'https://vc1.example', enabled: true, maintenance: false, pollIntervalSec: null, timeoutMs: null, location: { city: 'Seoul', country: '', lat: 37.5, lon: null } });
  // v3.111(V8): 수집 주기 · 시한 — 범위 안 정수만(글자 수치는 수로) · 밖이면 null(0 이 아니다)
  assert.deepEqual([R.sanitizeEdgeVcItem({ id: 'p', pollIntervalSec: '300', timeoutMs: 60000 }).pollIntervalSec, R.sanitizeEdgeVcItem({ id: 'p', pollIntervalSec: '300', timeoutMs: 60000 }).timeoutMs], [300, 60000]);
  assert.deepEqual([R.sanitizeEdgeVcItem({ id: 'p', pollIntervalSec: -1, timeoutMs: 1e12 }).pollIntervalSec, R.sanitizeEdgeVcItem({ id: 'p', pollIntervalSec: 1.5, timeoutMs: 'x' }).timeoutMs], [null, null]);
  assert.equal(R.sanitizeEdgeVcItem({ id: 'a\nb' }), null, '제어 문자 id 는 버린다');
  assert.equal(R.sanitizeEdgeVcItem({ id: 'x', host: 'ftp://h' }).host, '', 'http(s) 만');
  const items = [{ id: 'a' }, { id: 'a' }, 'junk', ...Array.from({ length: R.EDGE_VC_MAX_ITEMS + 2 }, (_, i) => ({ id: `v${i}` }))];
  const r = R.ingestEdgeVcRegistry('edge-x', { v: 1, gen: 10, items }, 1_000_000);
  assert.equal(r.ok, true); assert.equal(r.accepted, R.EDGE_VC_MAX_ITEMS); assert.equal(r.dropped, 2); assert.equal(r.truncated, 3);
  const saved = JSON.parse(fs.readFileSync(path.join(config.configDir, 'edge-vc-registry.json'), 'utf8'));
  assert.ok(!JSON.stringify(saved).includes('APAC') && !JSON.stringify(saved).includes('"pw"'));
});

test('판 번호 — 직전 수신 15분 안의 옛 판은 버리고, 그 뒤의 작은 판(엣지 시계가 뒤로)은 받는다 · 못 읽음은 지난 목록을 지우지 않는다', () => {
  R._resetEdgeVcRegistryForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true });
  const t0 = 10_000_000;
  assert.equal(R.ingestEdgeVcRegistry('e1', { gen: 500, items: [{ id: 'a' }] }, t0).ok, true);
  const old = R.ingestEdgeVcRegistry('e1', { gen: 400, items: [] }, t0 + 60_000);
  assert.equal(old.stale, true);
  assert.equal(R.listEdgeVcRegistry()[0].items.length, 1, '옛 판은 목록을 바꾸지 않는다');
  const late = R.ingestEdgeVcRegistry('e1', { gen: 300, items: [{ id: 'b' }] }, t0 + R.EDGE_VC_OLD_GEN_WINDOW_MS + 1);
  assert.equal(late.stale, undefined); assert.deepEqual(R.listEdgeVcRegistry()[0].items.map((x) => x.id), ['b']);
  const un = R.ingestEdgeVcRegistry('e1', { gen: 9_999, unreadable: { code: 'EIO' } }, t0 + R.EDGE_VC_OLD_GEN_WINDOW_MS + 2);
  assert.equal(un.ok, true);
  const rec = R.listEdgeVcRegistry()[0];
  assert.deepEqual(rec.items.map((x) => x.id), ['b'], '못 읽음은 지난 목록을 둔다');
  assert.equal(rec.unreadable.code, 'EIO');
  assert.equal(R.ingestEdgeVcRegistry('e1', { gen: 10_000, items: [] }, t0 + R.EDGE_VC_OLD_GEN_WINDOW_MS + 3).ok, true);
  assert.equal(R.listEdgeVcRegistry()[0].unreadable, null, '다시 읽히면 표지를 내린다');
  assert.equal(R.ingestEdgeVcRegistry('e1', { gen: 0, items: [] }).ok, false);
  assert.equal(R.ingestEdgeVcRegistry('e1', { gen: 1 }).ok, false, 'items 도 unreadable 도 없으면 거절');
});

test('보관 파일을 읽지 못하면 덮어쓰지 않고 거절 · 다시 읽히면 이어 받는다', () => {
  R._resetEdgeVcRegistryForTest();
  const f = path.join(config.configDir, 'edge-vc-registry.json');
  fs.rmSync(f, { force: true });
  fs.mkdirSync(f);   // 디렉터리 = 읽기 오류(EISDIR) — root 로 돌아도 재현된다
  try {
    const r = R.ingestEdgeVcRegistry('e1', { gen: 1, items: [] });
    assert.deepEqual([r.ok, r.code], [false, 'unreadable']);
    assert.ok(R.edgeVcRegistryLoadError());
    assert.ok(fs.statSync(f).isDirectory(), '덮어쓰지 않았다');
  } finally { fs.rmSync(f, { recursive: true, force: true }); }
  assert.equal(R.ingestEdgeVcRegistry('e1', { gen: 2, items: [{ id: 'z' }] }).ok, true);
  assert.equal(R.edgeVcRegistryLoadError(), null);
});

test('대조 — 일치 · 주소 다름 · 양쪽 등록 · 법인에만 · 중앙에만 · 충돌 · 중앙 관리 + 표지(중앙 비밀번호 · 주인 다름 · 담당 엣지 못 읽음)', () => {
  const now = 50_000_000;
  const central = [
    { id: 'm', collectMode: 'site', host: 'https://M.example/sdk', hasPassword: true, location: { region: 'EMEA' } },
    { id: 'h', collectMode: 'site', host: 'https://h-old.example', hasPassword: false },
    { id: 'b', collectMode: 'direct', host: 'https://b.example', hasPassword: true },
    { id: 'c', collectMode: 'site', host: 'https://c.example' },
    { id: 'd', collectMode: 'direct', host: 'https://d.example' },
    { id: 'x', collectMode: 'site', host: 'https://x.example' },
  ];
  const edges = [
    { agent: 'E1', recvAt: now - 1000, unreadable: null, items: [{ id: 'm', host: 'https://m.example' }, { id: 'h', host: 'https://h-new.example' }, { id: 'b', host: 'https://b2.example' }, { id: 'n', host: 'https://n.example' }, { id: 'x', host: 'https://x.example' }].map((i) => ({ name: '', enabled: true, maintenance: false, location: {}, ...i })) },
    { agent: 'E2', recvAt: now - R.EDGE_VC_STALE_MS - 1, unreadable: { code: 'EIO', since: now - 5 }, items: [{ id: 'x', host: 'https://x.example', name: '', enabled: true, maintenance: false, location: {} }] },
    { agent: 'E3', recvAt: now - 2000, unreadable: null, items: [{ id: 'z', host: 'https://z.example', name: '', enabled: true, maintenance: false, location: {} }] },
    { agent: 'E4', recvAt: now - 3000, unreadable: null, items: [{ id: 'z', host: 'https://z.example', name: '', enabled: true, maintenance: false, location: {} }] },
    { agent: 'E5', recvAt: now - R.EDGE_VC_STALE_MS - 9, unreadable: null, items: [{ id: 'o', host: 'https://o.example', name: '', enabled: true, maintenance: false, location: {} }] },
    { agent: 'E6', recvAt: now - 10, unreadable: { code: 'EACCES', since: now - 10 }, listed: false, items: [] },
  ];
  const owners = new Map([['m', 'other-edge'], ['c', 'E2']]);
  const r = R.compareVcRegistries({ central, edges, owners, now });
  const st = Object.fromEntries(r.rows.map((x) => [x.id, x.state]));
  assert.deepEqual(st, { b: 'host-diff', c: 'central-only', d: 'central', h: 'host-diff', m: 'match', n: 'edge-only', o: 'edge-only', x: 'match', z: 'conflict' },
    '낡은 엣지(E2)의 같은 id 는 충돌로 세지 않는다(반증 1) · 살아 있는 두 엣지(E3 · E4)가 같은 id 면 충돌 · v3.111(V14): 중앙 직접 + 다른 주소도 주소 다름');
  const fl = Object.fromEntries(r.rows.map((x) => [x.id, x.flags]));
  assert.deepEqual(fl.m.sort(), ['central-password', 'owner-diff'], '주소는 대소문자 · 경로를 무시하고 비교');
  assert.deepEqual(fl.b, [], '직접 수집 항목은 중앙 비밀번호가 있어도 정상(대상 아님) · 주소 다름은 상태로');
  assert.match(r.rows.find((x) => x.id === 'b').blockReason, /주소가 다릅니다.*b\.example.*b2\.example/, '양쪽 주소를 나란히 · 전환 대상에서 뺐다는 사유');
  assert.equal(r.rows.find((x) => x.id === 'b').switchable, false);
  assert.deepEqual(fl.c, ['owner-unreadable', 'owner-stale'], '담당 엣지가 못 읽는 중 · 낡음이면 빠졌다고 단정하지 않는다(v3.111 V12 — 표지 둘)');
  assert.equal(r.rows.find((x) => x.id === 'c').lastRecvAt, now - R.EDGE_VC_STALE_MS - 1, '마지막 수신 시각');
  assert.deepEqual(fl.x, ['stale-dup'], '낡은 다른 엣지에 남은 같은 id 는 표지로만');
  assert.deepEqual(fl.o, ['owner-stale'], '근거가 낡은 요약뿐인 행은 표지(등록 요약 낡음)');
  assert.equal(r.summary.centralPassword, 1); assert.equal(r.summary.total, 9);
  assert.equal(r.summary.counts.match, 2); assert.equal(r.summary.counts.conflict, 1);
  assert.equal(r.labels.conflict, R.VC_COMPARE_STATES.conflict, '라벨 한 벌을 응답에 싣는다');
  assert.equal(r.edges.find((e) => e.agent === 'E6').count, null, '목록을 한 번도 못 받은 엣지는 0 이 아니라 null(반증 2)');
  assert.equal(r.edges.find((e) => e.agent === 'E3').count, 1);
  const num = R.compareVcRegistries({ central: [{ id: 42, collectMode: 'direct', host: 'https://n42.example' }], edges: [], now });
  assert.equal(num.rows[0].id, '42', '숫자 id 도 문자열로 대조(반증 5)');
  const e2 = r.edges.find((e) => e.agent === 'E2');
  assert.deepEqual([e2.stale, e2.unreadable.code], [true, 'EIO']);
  assert.equal(r.edges.find((e) => e.agent === 'E1').stale, false);
  assert.equal(r.rows.find((x) => x.id === 'm').central.region, 'EMEA', '지역은 중앙 등록부 값');
  assert.ok(!JSON.stringify(r).includes('hasPassword'), '비밀 여부 원본 칸을 싣지 않는다(표지로만)');
});

test('라우트 — 개별 토큰만 · 이름은 인증된 엣지 · 형식 오류 400 · 조회는 전체 범위 관리자만 · 등록부를 못 읽으면 503', async () => {
  R._resetEdgeVcRegistryForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true });
  // v3.111(V4): 공유 토큰 요약은 403 이 아니라 따로 받아 두고 '승인 대기 — 개별 토큰 필요' 로만 보인다(개별 토큰 기록 · 대조 근거에 섞지 않는다)
  const shared = await post({ gen: 1, items: [{ id: 'vc-shared', host: 'https://s.example' }] }, TOKEN);
  assert.equal(shared.status, 200, JSON.stringify(shared.body)); assert.equal(shared.body.needAgentToken, true);
  assert.equal(shared.body.corpAuto, undefined, '공유 토큰은 자동 등록 · 반영 · 중앙 보기 회신을 하지 않는다'); assert.equal(shared.body.centralView, undefined);
  assert.equal(R.listEdgeVcRegistry().length, 0, '개별 토큰 기록에 섞지 않는다');
  assert.deepEqual(R.listSharedEdgeVcRegistry().map((x) => [x.agent, x.shared]), [['edge-pl', true]]);
  assert.equal((await fetch(`${base}/api/central/vc-registry-report`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Central-Token': TOKEN }, body: JSON.stringify({ gen: 1, items: [] }) })).status, 400, '공유 토큰은 이름이 필요'); 
  const bad = await post({ gen: 'x', items: [] }, AGENT_TOKEN);
  assert.equal(bad.status, 400);
  const ok = await post({ gen: 5, items: [{ id: 'vc-a', host: 'https://a.example', password: 'nope' }] }, AGENT_TOKEN);
  assert.equal(ok.status, 200, JSON.stringify(ok.body)); assert.equal(ok.body.accepted, 1);
  assert.equal(R.listEdgeVcRegistry()[0].agent, 'edge-pl', '저장 이름 = 인증된 엣지');
  const get = (u) => fetch(`${base}/api/admin/vcenter-edge-registry`, { headers: { 'x-u': u } }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  const full = await get('full');
  assert.equal(full.status, 200, JSON.stringify(full.body));
  assert.equal(full.body.rows.find((x) => x.id === 'vc-a').state, 'edge-only');
  const sh = full.body.rows.find((x) => x.id === 'vc-shared');
  assert.deepEqual([sh.state, sh.label, sh.approvable], ['need-token', '승인 대기 — 개별 토큰 필요', false]);
  assert.ok(full.body.edges.some((e) => e.agent === 'edge-pl' && e.shared === true));
  assert.equal(full.body.isEdge, !!config.agent.centralUrl, '엣지 포탈에서 열면 화면이 안내로 바꿀 수 있게(반증 4)');
  assert.equal(typeof full.body.isEdge, 'boolean');
  assert.equal((await get('sadm3107')).status, 403, '범위 관리자는 전 법인 대조를 볼 수 없다');
  assert.equal((await get('demo')).status, 403, '데모 계정은 엣지 이름 · 주소가 실린 대조를 볼 수 없다');
  const vf = path.join(config.configDir, 'vcenters.json');
  const before = fs.existsSync(vf) ? fs.readFileSync(vf) : null;
  fs.writeFileSync(vf, '{broken');
  try {
    const r = await get('full');
    assert.equal(r.status, 503); assert.equal(r.body.code, 'registryUnreadable');
  } finally {
    for (const n of fs.readdirSync(config.configDir)) if (n.startsWith('vcenters.json.corrupt')) fs.rmSync(path.join(config.configDir, n), { force: true });
    // 손상 표지는 '저장으로 풀린다'(v2.612 규약) — 파일을 되돌려도 이 프로세스의 조회는 503 이다.
    if (before) fs.writeFileSync(vf, before); else fs.rmSync(vf, { force: true });
    // v3.111(V17): 손상 표지가 남으면 요약 수신도 503 이다 — 뒤 시험을 위해 저장 한 번으로 푼다(규약대로).
    const V = await import('../src/vcenter/registry.js');
    assert.equal(V.addVcenter({ id: 'tmp-clear-3107', name: 't', host: 'https://t.example', username: 'u', password: 'p' }).ok, true);
    assert.equal(V.removeVcenter('tmp-clear-3107').ok, true);
  }
});

test('엣지 보내기 — 실제 호출: 중앙에 저장되고 상태(_last)가 남는다 · 공유 토큰이면 실패를 상태로', async () => {
  P._resetVcRegistryPushForTest(); R._resetEdgeVcRegistryForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true });
  const saved = { ...config.agent };
  Object.assign(config.agent, { centralUrl: base, centralToken: TOKEN, name: 'edge-pl' });
  try {
    const denied = await P.pushVcRegistryNow();
    assert.equal(denied.ok, true, JSON.stringify(denied)); assert.equal(denied.needAgentToken, true, 'v3.111(V4): 받아 두지만 개별 토큰이 필요하다는 사실을 상태로');
    assert.equal(P.vcRegistryPushStatus().last.needAgentToken, true, '무음 금지');
    assert.ok(!R.listEdgeVcRegistry().some((x) => x.agent === 'edge-pl'), '공유 토큰 요약은 근거 기록이 아니다');
    config.agent.centralToken = AGENT_TOKEN;
    const r = await P.pushVcRegistryNow();
    assert.equal(r.ok, true, JSON.stringify(r));
    const rec = R.listEdgeVcRegistry().find((x) => x.agent === 'edge-pl');
    assert.ok(rec, '중앙에 저장');
    assert.equal(rec.items.length, r.sent);
  } finally { Object.assign(config.agent, saved); }
});

test('엣지 이름 64자 초과 거절 · 저장 실패면 메모리도 되돌림 · 기록 지우기', () => {
  R._resetEdgeVcRegistryForTest();
  const f = path.join(config.configDir, 'edge-vc-registry.json');
  fs.rmSync(f, { force: true, recursive: true });
  const long = 'e'.repeat(65);
  assert.equal(R.ingestEdgeVcRegistry(long, { gen: 1, items: [] }, 1000).code, 'bad-agent', '자르면 앞 64자가 같은 두 엣지가 한 기록을 덮는다(반증 6)');
  assert.equal(R.ingestEdgeVcRegistry('e'.repeat(64), { gen: 1, items: [] }, 1000).ok, true);
  assert.equal(R.ingestEdgeVcRegistry('keep', { gen: 1, items: [{ id: 'k', host: 'https://k.example' }] }, 1000).ok, true);
  // 저장 실패를 만든다: 파일 자리에 폴더(이름 바꾸기가 실패) — 메모리는 이미 읽어 둔 상태
  fs.rmSync(f, { force: true }); fs.mkdirSync(f);
  try {
    const w = R.ingestEdgeVcRegistry('keep', { gen: 2, items: [{ id: 'k2', host: 'https://k2.example' }] }, 2000);
    assert.equal(w.ok, false); assert.equal(w.code, 'write-failed');
    assert.deepEqual(R.listEdgeVcRegistry().find((x) => x.agent === 'keep').items.map((i) => i.id), ['k'], '실패하면 조회에도 옛 값(반증 7)');
    const n = R.ingestEdgeVcRegistry('new-one', { gen: 1, items: [] }, 2000);
    assert.equal(n.ok, false); assert.ok(!R.listEdgeVcRegistry().some((x) => x.agent === 'new-one'), '새 엣지도 남지 않는다');
    assert.equal(R.removeEdgeVcRecord('keep').code, 'write-failed');
    assert.ok(R.listEdgeVcRegistry().some((x) => x.agent === 'keep'), '지우기 실패면 그대로');
  } finally { fs.rmSync(f, { force: true, recursive: true }); }
  const d = R.removeEdgeVcRecord('KEEP');
  assert.equal(d.ok, true); assert.equal(d.removed.agent, 'keep', '대소문자 무시');
  assert.equal(R.removeEdgeVcRecord('keep').code, 'not-found');
  R._resetEdgeVcRegistryForTest();
  assert.ok(!R.listEdgeVcRegistry().some((x) => x.agent === 'keep'), '지운 것이 파일에도 반영');
});

test('관리자 라우트 — 기록 지우기(전체 범위 관리자만 · 없으면 404)', async () => {
  R._resetEdgeVcRegistryForTest();
  fs.rmSync(path.join(config.configDir, 'edge-vc-registry.json'), { force: true, recursive: true });
  assert.equal((await post({ gen: 7, items: [{ id: 'vc-a', host: 'https://a.example' }] }, AGENT_TOKEN)).status, 200);
  const del = (u, a) => fetch(`${base}/api/admin/vcenter-edge-registry/${encodeURIComponent(a)}`, { method: 'DELETE', headers: { 'x-u': u } })
    .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  assert.equal((await del('sadm3107', 'edge-pl')).status, 403, '범위 관리자는 지울 수 없다');
  assert.equal((await del('demo', 'edge-pl')).status, 403, '데모 계정(관리자 판본 아님)은 지울 수 없다');
  assert.ok(R.listEdgeVcRegistry().some((x) => x.agent === 'edge-pl'));
  assert.equal((await del('full', 'nope')).status, 404);
  const ok = await del('full', 'edge-pl');
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.ok(!R.listEdgeVcRegistry().some((x) => x.agent === 'edge-pl'));
});
