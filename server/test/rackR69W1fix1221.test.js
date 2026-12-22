// 랙 실장도 — 2026-12-22 69회차(68회차 수정분 반증) W 축 R69W-1 의 회귀(사용자 결정 '미리 거부 + 확인 뒤 삭제').
//   R69W-1(W 재현 · 메인 재현 · 높음 · 7b단계부터): 온보딩 CSV 로 중앙 서버를 엣지로 옮기면 적용이 배포 목록을 쓴 바로 뒤 중앙 항목(저장 비밀번호 포함)을 지웠다.
//          계정 칸이 빈 행은 분석이 '기존 계정을 그대로 둡니다' 라고 했지만 엣지는 새 항목이라 거부한다 — 서버가 양쪽에서 사라지고 중앙 화면은 '반영됨' 이었다.
//          고침: ① 계정 칸이 빈 이동 행을 분석이 거부한다(edge-move-cred) ② 중앙 항목은 등록부에서 보관(moveHold.js — bm-onboard-hold.json · 봉인)으로 옮기고
//          ③ 그 엣지가 지금 판을 거부 0건으로 반영했다고 알린 뒤에만 지운다 ④ 배포에서 빼면 되살린다.
//   곁가지(메인 확인): 다른 엣지로 옮기는 행은 앞 엣지 배포에 그대로 남아 두 엣지가 같은 서버를 열었다 — 앞 엣지 배포에서 뺀다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr69w1-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.AUTH_ENABLED = 'true';
delete process.env.CENTRAL_URL;
const SHARED = 'shared-central-token-1234567890abcdef';
process.env.CENTRAL_TOKEN = SHARED;
const REGISTRY = [{ id: 'vcE', name: 'KR-EDGE', host: 'e.invalid', collectMode: 'site', remoteAgent: 'Edge-A' }, { id: 'vcC', name: 'KR-CENTRAL', host: 'c.invalid' }];
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: REGISTRY }));
fs.writeFileSync(path.join(tmp, 'portal.env'), `CENTRAL_TOKEN=${SHARED}\n`);
const VAULT = await import(`${S}/security/secretVault.js`);
VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const { store } = await import(`${S}/store.js`);
store.snapshot = { ...store.get(), vcenters: REGISTRY.map((v) => ({ id: v.id, name: v.name })) };
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`);
const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const REFS = await import(`${S}/bmusage/onboard/refs.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`);
const BM = await import(`${S}/bmstor/registry.js`);
const IDR = await import(`${S}/idrac/registry.js`);
const { issueAgentToken } = await import(`${S}/central/agentTokens.js`);
const { centralRouter } = await import(`${S}/routes/central.js`);
const { registerBmOnboard } = await import(`${S}/routes/api/bmOnboard.js`);
const express = (await import('express')).default;

const TOK = { 'edge-a': issueAgentToken('Edge-A').token, 'edge-b': issueAgentToken('Edge-B').token };
const USERS = { full: { username: 'full', role: 'admin', scope: null }, cadm: { username: 'cadm', role: 'admin', scope: { vcenters: ['vcC'] } }, wadm: { username: 'wadm', role: 'admin', scope: { vcenters: [], writeVcenters: ['vcC'] } } };
const app = express(); app.use(express.json());
app.use('/api/central', centralRouter);
const api = express.Router(); registerBmOnboard(api, {});
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); });
app.use('/api', api);
const srv = http.createServer(app);
const port = await new Promise((r) => { srv.listen(0, '127.0.0.1', () => r(srv.address().port)); });
after(() => { srv.close(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const call = async (u, method, p, body) => {
  const r = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, headers: { 'x-u': u, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
/** 엣지 인출 흉내 — 실제 중앙 라우트에 적용 서명 · 수를 싣는다(엣지 쪽 실제 왕복은 bmOnboard7bEdge ①). */
const pull = async (agent, { sig = ED.sigOf(ED.edgeRowsFor(agent)), rej = 0, token = TOK[agent] } = {}) => {
  const q = new URLSearchParams({ agent, applied: sig, ok: '1', rm: '0' });
  if (rej !== null) q.set('rej', String(rej));
  const r = await fetch(`http://127.0.0.1:${port}/api/central/bm-onboard?${q}`, { headers: { authorization: `Bearer ${token}`, 'x-central-token': token, 'x-agent-name': agent } });
  const j = await r.json(); assert.equal(r.status, 200, JSON.stringify(j)); return j;
};

const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
let edgeName = 'edge-a';
async function analyze(lines) {
  const D = await RUN.defaultOnboardDeps();
  const ctx = RUN.buildOnboardCtx({ D, corps: REGISTRY.map((v) => ({ id: v.id, name: v.name })), isEdge: false, myCorps: [],
    edgeOf: (vc) => (vc === 'vcE' ? { agent: edgeName, online: true } : null), rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx;
  const a = await RUN.analyzeUpload(Buffer.from(`${[HDR, ...lines].join('\r\n')}\r\n`, 'utf8'), { ctx });
  return { D, a, by: Object.fromEntries(a.rows.map((r) => [r.name, r])) };
}
const codes = (r) => (r.warnings || []).map((w) => w.code);
const idr = (n) => IDR.loadRegistry().find((x) => x.name === n);
const osv = (n) => BM.listBmServersRaw().find((x) => x.name === n);
const HOLD_FILE = path.join(tmp, 'bm-onboard-hold.json');
let seq = 0;
function seed(name) {
  seq += 1;
  assert.equal(IDR.importServers([{ id: `T-${name}`, name, host: `https://10.70.1.${seq}`, username: 'root', password: `IDR-PW-${name}`, serviceTag: `T-${name}`, vcenterId: 'vcE' }]).ok, true);
  assert.equal(BM.saveBmServer({ name, host: `10.70.2.${seq}`, username: 'mon', password: `OS-PW-${name}`, mounts: ['/data'], vcenterId: 'vcE' }).ok, true);
  return { idrac: structuredClone(idr(name)), os: structuredClone(osv(name)), row: `${name},KR-EDGE,https://10.70.1.${seq},edge-idrac,T-${name},10.70.2.${seq},,edge-os,,edge,/data,,`, n: seq };
}
async function move(name) {
  const s = seed(name);
  const { D, a } = await analyze([s.row]);
  assert.equal(a.rows[0].action, 'update', `${a.rows[0].code} ${a.rows[0].reason}`);
  const ap = RUN.applyOnboard(a.rows, { D, by: 'adm' });
  assert.equal(ap.ok, true, JSON.stringify(ap));
  return { ...s, ap };
}
const held = (n) => HOLD.holdSummary().find((x) => x.name === n);

test('R69W-1 ① 분석 — 중앙 서버를 엣지로 옮기는 행은 계정 칸이 비면 거부(엣지와 같은 까닭) · 이름을 적으면 "중앙 항목은 확인 뒤 지운다" 고 말한다 · 새 행 · 중앙 행은 예전 그대로', async () => {
  const s = seed('a1');
  const h = `https://10.70.1.${s.n}`; const o = `10.70.2.${s.n}`;
  const one = async (cells) => (await analyze([cells])).a.rows[0];
  for (const [why, row] of [
    ['iDRAC 계정 빈칸', `a1,KR-EDGE,${h},,T-a1,,,,,edge,,,`],
    ['iDRAC 계정 개별', `a1,KR-EDGE,${h},개별,T-a1,,,,,edge,,,`],
    ['OS 계정 빈칸', `a1,KR-EDGE,,,,${o},,,,edge,/data,,`],
    ['OS 계정 빈칸 · 키만', `a1,KR-EDGE,,,,${o},,,edge-key,edge,/data,,`],
    ['OS 만 이름 있음', `a1,KR-EDGE,${h},,T-a1,${o},,edge-os,,edge,/data,,`],
  ]) {
    const r = await one(row);
    assert.equal(r.action, 'reject', why); assert.equal(r.code, 'edge-move-cred', why);
    assert.match(r.reason, /엣지로 보내지 않아/, why);
  }
  const ok = await one(s.row);
  assert.equal(ok.action, 'update', ok.reason); assert.equal(ok.plan.moveToEdge, true);
  assert.equal(codes(ok).includes('edge-move'), true);
  assert.match(ok.warnings.find((w) => w.code === 'edge-move').text, /거부 0건으로 반영하면 지우고/);
  assert.equal(codes(ok).some((c) => c.endsWith('cred-kept')), false, '엣지 행은 중앙 계정을 잇는다고 말하지 않는다');
  // 새 행(중앙에 없는 서버) — 예전 사유 그대로 · '확인 뒤 지운다' 는 말도 없다
  assert.equal((await one('zz,KR-EDGE,https://10.70.9.1,,T-zz,,,,,edge,,,')).code, 'idrac-cred-required');
  assert.equal((await one('zz,KR-EDGE,,,,10.70.9.2,,,,edge,/,,')).code, 'os-cred-empty');
  assert.equal(codes(await one('zz,KR-EDGE,https://10.70.9.1,edge-idrac,T-zz,,,,,edge,,,')).includes('edge-move'), false);
  // 중앙에 남는 행 — 빈칸은 예전처럼 그대로 둔다
  const c = await one(`a1,KR-EDGE,${h},,T-a1,${o},,,,central,/data,,`);
  assert.notEqual(c.action, 'reject', c.reason); assert.deepEqual(codes(c).filter((x) => x.endsWith('cred-kept')).sort(), ['idrac-cred-kept', 'os-cred-kept']);
});

test('R69W-1 ② 적용 — 중앙 항목은 등록부에서 빠져 보관된다(비밀은 봉인 · 요약에 없다) · 엣지가 지금 판을 거부 0건으로 반영했다고 알린 뒤에만 지운다', async () => {
  const m = await move('b1');
  assert.equal(m.ap.applied.held, 1); assert.equal(m.ap.applied.removed, 2); assert.equal(m.ap.applied.edge, 1);
  assert.equal(idr('b1'), undefined); assert.equal(osv('b1'), undefined, '같은 서버를 두 곳이 열지 않는다');
  const raw = fs.readFileSync(HOLD_FILE, 'utf8');
  for (const pw of ['IDR-PW-b1', 'OS-PW-b1']) assert.equal(raw.includes(pw), false, '디스크에 평문 없음');
  assert.equal(fs.statSync(HOLD_FILE).mode & 0o777, 0o600);
  assert.deepEqual({ ...held('b1'), at: 0 }, { name: 'b1', corp: 'vcE', corps: ['vcE'], agent: 'edge-a', at: 0, os: true, idrac: true }, '요약 — 비밀 · 주소 없음');
  assert.equal(VAULT.SECRET_FILES ? VAULT.SECRET_FILES.includes('bm-onboard-hold.json') : /'bm-onboard-hold\.json'/.test(fs.readFileSync(new URL('../src/security/secretVault.js', import.meta.url), 'utf8')), true);
  const stays = async (why, o) => { await pull('edge-a', o); assert.ok(held('b1'), why); assert.equal(idr('b1'), undefined, `${why} — 되살리지도 않는다`); };
  await stays('아직 옛 판', { sig: 'f'.repeat(32) });
  await stays('적용 기록 없음', { sig: '' });
  await stays('거부가 있다', { rej: 1 });
  await stays('거부 수를 못 읽었다(모름 ≠ 0)', { rej: null });
  await stays('거부 수가 글자', { rej: 'x' });
  await stays('공유 토큰(이름 주장)', { token: SHARED });
  // 다시 띄워도(캐시 없음) 디스크에서 비밀까지 읽힌다
  HOLD._resetMoveHoldForTest();
  assert.ok(held('b1'));
  await pull('edge-a', { rej: 0 });
  assert.equal(held('b1'), undefined, '거부 0건 확인 → 지운다');
  assert.equal(fs.existsSync(HOLD_FILE), false, '빈 보관은 비밀 파일을 남기지 않는다');
  assert.equal(idr('b1'), undefined); assert.equal(osv('b1'), undefined);
});

test('R69W-1 ③ 이동 취소 — 배포에서 빼면 그 엣지가 반영한 뒤 중앙 항목이 **그대로**(id · 주소 · 비밀) 되살아난다 · 거부 수와 무관 · 다시 불러도 한 번', async () => {
  const m = await move('c1');
  const before = ED.sigOf(ED.edgeRowsFor('edge-a'));
  await pull('edge-a', { rej: 2 });
  assert.equal(ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'c1' }] }, { by: 'adm' }).ok, true);
  await pull('edge-a', { sig: before, rej: 0 });
  assert.ok(held('c1'), '엣지가 아직 뺀 판을 반영하지 않았다 — 두 곳이 열지 않게 기다린다'); assert.equal(idr('c1'), undefined);
  HOLD._resetMoveHoldForTest();   // 그 사이 중앙이 다시 떴다 — 디스크의 봉인본에서 되살린다
  await pull('edge-a', { rej: 3 });
  assert.equal(held('c1'), undefined);
  assert.deepEqual(idr('c1'), m.idrac); assert.deepEqual(osv('c1'), m.os);
  assert.equal(idr('c1').password, 'IDR-PW-c1'); assert.equal(osv('c1').password, 'OS-PW-c1');
  const n = [IDR.loadRegistry().length, BM.listBmServersRaw().length];
  await pull('edge-a'); await pull('edge-a');
  assert.deepEqual([IDR.loadRegistry().length, BM.listBmServersRaw().length], n);
});

test('R69W-1 ④ 그 사이 사람이 중앙에 다시 등록했으면(같은 id · 같은 주소) 겹쳐 넣지 않는다 — 지금 등록부가 진실', async () => {
  const m = await move('d1');
  assert.equal(IDR.importServers([{ id: 'other-id', name: 'd1-new', host: m.idrac.host, username: 'admin2', password: 'NEW-PW', serviceTag: 'T-d1x', vcenterId: 'vcE' }]).ok, true);
  assert.equal(BM.saveBmServer({ name: 'd1-new', host: m.os.host, username: 'mon2', password: 'NEW-OS', mounts: ['/'], vcenterId: 'vcE' }).ok, true);
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: 'd1' }] }, { by: 'adm' });
  await pull('edge-a');
  assert.equal(held('d1'), undefined);
  assert.equal(IDR.loadRegistry().filter((x) => x.host === m.idrac.host).length, 1); assert.equal(idr('d1-new').password, 'NEW-PW');
  assert.equal(BM.listBmServersRaw().filter((x) => x.host === m.os.host).length, 1); assert.equal(osv('d1-new').password, 'NEW-OS');
  // 같은 id 로 다른 주소에 다시 등록한 것도 덮거나 겹치지 않는다
  for (const [reg, cur, moved] of [[IDR, idr('d1-new'), 'https://10.70.9.8'], [BM, osv('d1-new'), '10.70.9.9']]) {
    const r = reg.restoreServersRaw([{ ...m[reg === IDR ? 'idrac' : 'os'], id: cur.id, host: moved, ...(reg === IDR ? { serviceTag: cur.serviceTag } : {}) }]);
    assert.deepEqual([r.ok, r.restored, r.skipped], [true, [], [cur.id]]);
  }
  assert.equal(IDR.loadRegistry().some((x) => x.host === 'https://10.70.9.8'), false); assert.equal(BM.listBmServersRaw().some((x) => x.host === '10.70.9.9'), false);
});

test('R69W-1 ⑤ 엣지 → 다른 엣지 — 앞 엣지 배포에서 빠진다(두 엣지가 같은 서버를 열지 않는다) · 보관은 새 엣지의 보고를 기다린다', async () => {
  const m = await move('e1');
  edgeName = 'edge-b';
  try {
    const { D, a } = await analyze([m.row]);
    assert.equal(a.rows[0].action, 'update', a.rows[0].reason); assert.equal(a.rows[0].agent, 'edge-b');
    const ap = RUN.applyOnboard(a.rows, { D, by: 'adm' });
    assert.equal(ap.ok, true, JSON.stringify(ap)); assert.equal(ap.applied.held, undefined, '이번에 새로 보관한 것은 없다');
    assert.deepEqual([ED.edgeRowsFor('edge-a').some((r) => r.name === 'e1'), ED.edgeRowsFor('edge-b').some((r) => r.name === 'e1')], [false, true]);
    assert.equal(ED.allPendingRemovals().some((r) => r.name === 'e1'), true, '앞 엣지는 제거 대기');
    const shown = async () => (await call('full', 'GET', '/tools/bm-usage/onboard/edge-rows')).j.held.find((x) => x.name === 'e1');
    assert.deepEqual([(await shown()).agent, (await shown()).onRow, 'corps' in (await shown())], ['edge-b', true, false], '화면의 엣지 = 지금 배포 행의 엣지(70회차 — 보관이 따로 적지 않는다)');
    await pull('edge-a', { rej: 0 });
    assert.ok(held('e1'), '앞 엣지의 확인으로는 지우지도 되살리지도 않는다'); assert.equal(idr('e1'), undefined);
    // 새 엣지에서도 뺐다 — 새 엣지가 반영한 뒤에 되살린다
    ED.applyEdgeChanges({ removes: [{ agent: 'edge-b', name: 'e1' }] }, { by: 'adm' });
    await pull('edge-a', { rej: 0 });
    assert.equal(idr('e1'), undefined, '앞 엣지의 보고로 되살리지 않는다'); assert.deepEqual([(await shown()).agent, (await shown()).onRow], ['edge-b', false], '배포에서 뺐으면 제거 대기가 남은 엣지');
    await pull('edge-b', { rej: 0 });
    assert.equal(idr('e1').password, 'IDR-PW-e1'); assert.equal(held('e1'), undefined);
  } finally { edgeName = 'edge-a'; }
});

test('R69W-1 ⑥ 실패 — 보관 파일을 못 읽으면 옮기지 않는다(503) · 배포 목록 쓰기가 실패하면 보관도 되돌리고 중앙은 그대로 · 보관 쓰기가 실패하면 아무것도 바꾸지 않는다', async () => {
  const s = seed('f1');
  const { D, a } = await analyze([s.row]);
  const same = (why) => { assert.deepEqual(idr('f1'), s.idrac, why); assert.deepEqual(osv('f1'), s.os, why); };
  const r1 = RUN.applyOnboard(a.rows, { D: { ...D, ED: { ...D.ED, applyEdgeChanges: () => ({ ok: false, reason: '쓰기 실패(시험)' }) } }, by: 'adm' });
  assert.equal(r1.ok, false); assert.equal(r1.step, 'edge'); same('배포 목록 실패'); assert.equal(held('f1'), undefined);
  const r2 = RUN.applyOnboard(a.rows, { D: { ...D, HOLD: { ...D.HOLD, addHold: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); } } }, by: 'adm' });
  assert.equal(r2.ok, false); same('보관 실패'); assert.equal(ED.edgeRowsFor('edge-a').some((r) => r.name === 'f1'), false, '배포 목록도 그대로');
  const r2b = RUN.applyOnboard(a.rows, { D: { ...D, HOLD: { ...D.HOLD, addHold: () => ({ ok: false, code: 'too-many', reason: '넘침(시험)' }) } }, by: 'adm' });
  assert.deepEqual([r2b.ok, r2b.code, r2b.step], [false, 'too-many', 'hold']); same('보관 상한'); assert.equal(ED.edgeRowsFor('edge-a').some((r) => r.name === 'f1'), false);
  fs.writeFileSync(HOLD_FILE, '{"items":[{"name":"x"');
  HOLD._resetMoveHoldForTest();
  try {
    const r3 = RUN.applyOnboard(a.rows, { D, by: 'adm' });
    assert.equal(r3.ok, false); assert.equal(r3.status, 503); assert.match(r3.reason, /bm-onboard-hold\.json/); same('보관 못 읽음');
    assert.equal(HOLD.addHold([{ name: 'f1', agent: 'edge-a', os: s.os }]).code, 'registry-unreadable');
    // 옮기지 않는 행은 막지 않는다
    const c = await analyze(['f2,KR-CENTRAL,,,,10.70.8.1,,개별:mon,password,central,/,,']);
    assert.equal(RUN.applyOnboard(c.a.rows, { D: c.D, by: 'adm' }).ok, true);
    const g = await call('full', 'GET', '/tools/bm-usage/onboard/edge-rows');
    assert.equal(g.s, 200); assert.equal(g.j.heldUnreadable, true, '못 읽음을 0 으로 말하지 않는다');
    assert.equal((await call('full', 'POST', '/tools/bm-usage/onboard/held/restore', { name: 'x' })).s, 503, '없는 항목이 아니라 못 읽음(70회차 R70W-9)');
    const k = REFS.refUsage();
    assert.equal(k.known, false, '보관을 못 읽으면 사용처도 모름');
  } finally {
    for (const f of fs.readdirSync(tmp)) if (f.startsWith('bm-onboard-hold.json')) fs.rmSync(path.join(tmp, f));
    HOLD._resetMoveHoldForTest();
  }
});

test('R69W-1 ⑦ 보관 항목이 쓰는 SSH 키 · 공통 계정은 지울 수 없다(되살린 항목의 참조가 끊기지 않게)', async () => {
  const F = await import('./_sshKeyFixtures.js');
  assert.equal(KS.addKey({ name: 'c-key', privateKey: F.ed25519Key().pem }, { by: 'adm' }).ok, true);
  const key = KS.keyByName('c-key');
  assert.equal(BM.saveBmServer({ name: 'g1', host: '10.70.6.1', username: 'mon', keyRef: key.id, mounts: ['/'], vcenterId: 'vcE', bindApproved: true }).ok, true);
  assert.equal(osv('g1').keyRef, key.id);
  assert.equal(REFS.refUsage().key(key.id).servers, 1);
  const { D, a } = await analyze(['g1,KR-EDGE,,,,10.70.6.1,,edge-os,,edge,/,,']);
  assert.equal(RUN.applyOnboard(a.rows, { D, by: 'adm' }).ok, true);
  assert.equal(osv('g1'), undefined);
  assert.equal(REFS.refUsage().key(key.id).servers, 1);
  const d = REFS.deleteKeyIfUnused(key.id);
  assert.equal(d.code, 'in-use', JSON.stringify(d));
  await pull('edge-a', { rej: 0 });
  assert.equal(REFS.deleteKeyIfUnused(key.id).ok, true, '확인 뒤에는 지운다');
});

test('R69W-1 ⑧ 화면 라우트 — 보관 목록은 조회 범위로 · 되살리기는 조회 밖 404 → 쓰기 밖 403 → 배포에 남아 있으면 409 · 비밀 · 주소 없음', async () => {
  const m = await move('h1');
  const g = await call('full', 'GET', '/tools/bm-usage/onboard/edge-rows');
  assert.equal(g.s, 200);
  assert.deepEqual(g.j.held.map((x) => [x.name, x.agent, x.onRow, x.os, x.idrac]), [['h1', 'edge-a', true, true, true]]);
  assert.equal(JSON.stringify(g.j.held).includes('10.70.'), false); assert.equal(/PW|password/i.test(JSON.stringify(g.j.held)), false);
  assert.deepEqual((await call('cadm', 'GET', '/tools/bm-usage/onboard/edge-rows')).j.held, [], '다른 법인 관리자에게는 없다');
  const P = '/tools/bm-usage/onboard/held/restore';
  assert.equal((await call('cadm', 'POST', P, { name: 'h1' })).s, 404);
  assert.equal((await call('wadm', 'POST', P, { name: 'h1' })).s, 403);
  assert.equal((await call('full', 'POST', P, { name: { a: 1 } })).s, 400);
  const c = await call('full', 'POST', P, { name: 'h1' });
  assert.equal(c.s, 409, JSON.stringify(c.j)); assert.equal(idr('h1'), undefined);
  assert.equal((await call('full', 'DELETE', '/tools/bm-usage/onboard/edge-rows?agent=edge-a&name=h1')).s, 200);
  const r = await call('full', 'POST', P, { name: 'H1' });   // 엣지가 답하지 않아도 관리자가 되살린다
  assert.equal(r.s, 200, JSON.stringify(r.j)); assert.deepEqual([r.j.os, r.j.idrac, r.j.skipped], [1, 1, 0]);
  assert.equal(JSON.stringify(r.j).includes('PW'), false);
  assert.deepEqual(idr('h1'), m.idrac); assert.deepEqual(osv('h1'), m.os);
  assert.equal((await call('full', 'POST', P, { name: 'h1' })).s, 404);
});

test('R69W-1 ⑨ 엣지 쪽 — 분석은 지났는데 등록부가 받지 않은 행도 거부로 알린다(중앙이 그 수로 보관을 지운다)', async () => {
  const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
  const D = await RUN.defaultOnboardDeps();
  if (!KS.accountByName('idrac', 'edge-idrac')) assert.equal(KS.saveAccount({ name: 'edge-idrac', kind: 'idrac', corp: 'vcE', username: 'ro', password: 'E-1' }).ok, true);
  const row = { name: 'i1', corp: 'vcE', idracHost: 'https://10.70.7.1', idracCred: 'edge-idrac', serviceTag: 'T-i1', bindOk: true, enabled: true };
  const run = (IDRx, sig) => EA.applyEdgeDeployment([row], { sig, D: { ...D, IDR: { ...D.IDR, ...IDRx } }, corps: [{ id: 'vcE', name: 'KR-EDGE' }], myCorps: ['vcE'], pending: [] });
  const bad = await run({ importServers: () => ({ ok: true, added: 0, updated: 0, skipped: [{ index: 0 }] }) }, 'a'.repeat(32));
  assert.equal(bad.ok, true, JSON.stringify(bad)); assert.equal(bad.rejected, 1);
  const good = await run({}, 'b'.repeat(32));
  assert.equal(good.ok, true, JSON.stringify(good)); assert.equal(good.rejected, 0); assert.ok(idr('i1'));
});

// ── 거부된 행의 뒤 — 중앙은 거부 0건을 기다리며 보관하므로, 엣지가 까닭이 풀린 행을 다시 보지 않으면 보관이 끝나지 않는다(메인이 화면 확인에서 찾음) ──
const EDGE_CORPS = [{ id: 'vcE', name: 'KR-EDGE' }];
const appliedFile = path.join(tmp, 'bm-onboard-applied.json');
const stateOf = () => JSON.parse(fs.readFileSync(appliedFile, 'utf8'));
const erow = (name, ip, cred, o = {}) => ({ name, corp: 'vcE', osHost: ip, osPort: 22, osCred: cred, osKey: 'password', mounts: ['/'], enabled: true, bindOk: true, ...o });
async function edgeRun(rows, sig, { D = null, corps = EDGE_CORPS, myCorps = ['vcE'] } = {}) {
  const EA = await import(`${S}/bmusage/onboard/edgeApply.js`);
  return EA.applyEdgeDeployment(rows, { sig, D: D || await RUN.defaultOnboardDeps(), corps, myCorps, pending: [] });
}
const osAcc = (name) => assert.equal(KS.saveAccount({ name, kind: 'os', corp: 'vcE', username: 'ops', password: 'E-os' }).ok, true);

test('R69W-1 ⑩ 엣지는 거부한 행을 판정 재료가 바뀐 뒤에만 다시 본다 — 그 행만 적용하고(사람이 고친 다른 행은 그대로) 거부 수가 0 이 된다', async () => {
  osAcc('ops-a');
  const rows = [erow('q1', '10.70.9.1', 'ops-a'), erow('q2', '10.70.9.2', 'ops-late')];
  const sig = '1'.repeat(32);
  const a = await edgeRun(rows, sig);
  assert.deepEqual([a.ok, a.applied, a.rejected], [true, 1, 1], JSON.stringify([a, stateOf().rejects]));
  assert.deepEqual(stateOf().rejects.map((x) => [x.name, x.corp]), [['q2', 'vcE']]);
  // 바뀐 것이 없으면 분석조차 하지 않는다(등록부를 읽지 않는다)
  let reads = 0; const D = await RUN.defaultOnboardDeps();
  const spy = { ...D, BM: { ...D.BM, listBmServersRaw: () => { reads += 1; return D.BM.listBmServersRaw(); } } };
  const same = await edgeRun(rows, sig, { D: spy });
  assert.equal(same.skipped, true); assert.equal(reads, 0);
  // 사람이 엣지에서 q1 을 고쳐 두고, 없던 공통 계정을 만든다 → 다음 인출이 q2 만 등록한다
  const q1 = osv('q1'); assert.equal(BM.saveBmServer({ id: q1.id, name: 'q1', host: q1.host, port: 22, username: q1.username, mounts: ['/data'], vcenterId: 'vcE', enabled: false }).ok, true);
  const q1b = osv('q1'); osAcc('ops-late');
  const b = await edgeRun(rows, sig);
  assert.deepEqual([b.ok, b.skipped, b.applied, b.rejected], [true, undefined, 2, 0], JSON.stringify(b));
  assert.ok(osv('q2')); assert.deepEqual(osv('q1'), q1b, '받은 행을 사람이 고친 것은 되돌리지 않는다');
  const st = stateOf(); assert.equal(st.sig, sig); assert.equal(st.result.rejected, 0); assert.deepEqual(st.rejects, []); assert.ok(st.created.q2?.os, '배포가 만든 항목으로 적는다(빼면 지운다)');
  assert.equal((await edgeRun(rows, sig)).skipped, true);
});

test('R69W-1 ⑪ 다시 볼 때 — 그대로 거부면 재료 지문만 새로 적고 · 쓰기가 실패하면 목록을 잃지 않으며 · 이름을 모르는 옛 거부가 있으면 전 행을 다시 본다(세기만 하지 않는다)', async () => {
  const sig = '2'.repeat(32); const rows = [erow('q3', '10.70.9.3', 'ops-never'), erow('q4', '10.70.9.4', 'ops-soon')];
  assert.equal((await edgeRun(rows, sig)).rejected, 2);
  osAcc('ops-other');   // 무관한 계정 — 다시 보지만 결과는 같다
  const g0 = stateOf().retryGen; const r1 = await edgeRun(rows, sig);
  assert.deepEqual([r1.ok, r1.rejected, r1.skipped], [true, 2, undefined]); assert.notEqual(stateOf().retryGen, g0);
  assert.equal((await edgeRun(rows, sig)).skipped, true);
  osAcc('ops-soon');
  const D = await RUN.defaultOnboardDeps(); const bad = { ...D, BM: { ...D.BM, applyBmServerBatch: () => ({ ok: false, reason: '디스크' }) } };
  assert.equal((await edgeRun(rows, sig, { D: bad })).ok, false);
  assert.deepEqual(stateOf().rejects.map((x) => x.name), ['q3', 'q4'], '실패한 다시 보기는 거부 목록을 지우지 않는다'); assert.equal(stateOf().sig, sig); assert.equal(stateOf().result.rejected, 2);
  const r2 = await edgeRun(rows, sig); assert.deepEqual([r2.applied, r2.rejected], [1, 1], '다음 인출이 다시 본다');
  // 옛 상태 파일: 거부 7 인데 이름은 1건만 · 지문 없음 → 전 행을 다시 봐 수를 정확히 한다(70회차 R70L-4 — 예전에는 모르는 6 을 영원히 세기만 해 그 행은 등록되지 않았다)
  const q4 = osv('q4'); BM.removeBmServer(q4.id); osAcc('ops-never');
  const st = stateOf(); delete st.retryGen; st.result.rejected = 7; fs.writeFileSync(appliedFile, JSON.stringify(st));
  const r3 = await edgeRun(rows, sig); assert.ok(osv('q3')); assert.ok(osv('q4'), '이름이 적히지 않은 행도 본다'); assert.equal(r3.rejected, 0);
  // 수집 법인이 바뀌어도 다시 본다(그 엣지의 법인이 아니라 거부된 행)
  const s2 = '3'.repeat(32); const other = [erow('q5', '10.70.9.5', 'ops-soon')];
  assert.equal((await edgeRun(other, s2, { myCorps: ['vcC'] })).rejected, 1);
  assert.equal((await edgeRun(other, s2, { myCorps: ['vcC'] })).skipped, true);
  assert.deepEqual([(await edgeRun(other, s2)).rejected, !!osv('q5')], [0, true]);
});

test('R69W-1 ⑫ 등록부가 받지 않은 iDRAC 행도 이름을 적어 다시 본다 · 엣지 화면은 어느 행이 왜 거부됐는지 말한다(키 · 계정 이름 없음 · 범위 계정은 자기 법인만)', async () => {
  const EA = await import(`${S}/bmusage/onboard/edgeApply.js`); const { config } = await import(`${S}/config.js`);
  const D = await RUN.defaultOnboardDeps(); const sig = '4'.repeat(32);
  const rows = [{ name: 'q6', corp: 'vcE', idracHost: 'https://10.70.9.6', idracCred: 'edge-idrac', serviceTag: 'T-q6', bindOk: true, enabled: true }, erow('q7', '10.70.9.7', 'secret-cred-name'),
    { name: 'q8', corp: 'vcE', idracHost: 'https://10.70.9.8', idracCred: 'edge-idrac', serviceTag: 'T-q8', bindOk: true, enabled: true }];
  const skip = { ...D, IDR: { ...D.IDR, importServers: (list, mode) => ({ ...D.IDR.importServers(list.filter((x) => x.name !== 'q6'), mode), skipped: list.filter((x) => x.name === 'q6').map((x) => ({ id: x.id, reason: 'x' })) }) } };
  const a = await edgeRun(rows, sig, { D: skip }); assert.equal(a.rejected, 2, JSON.stringify(a)); assert.ok(idr('q8'));
  assert.deepEqual(stateOf().rejects.map((x) => [x.name, x.corp, x.code]).sort(), [['q6', 'vcE', 'idrac-skipped'], ['q7', 'vcE', stateOf().rejects.find((x) => x.name === 'q7').code]]);
  const sum = EA.edgeAppliedSummary();
  assert.equal(sum.rejected, 2); assert.match(sum.rejects.find((x) => x.name === 'q6').reason, /iDRAC 등록부가 받지 않았습니다/);
  const r7 = sum.rejects.find((x) => x.name === 'q7'); assert.ok(r7.reason.length > 5 && !/^[a-z-]+$/.test(r7.reason), r7.reason);
  const was = config.agent.centralUrl;
  try {
    config.agent.centralUrl = 'http://central.invalid';
    const full = await call('full', 'GET', '/tools/bm-usage/onboard/edge-rows');
    assert.equal(full.j.edge, true); assert.deepEqual(full.j.received.rejects.map((x) => x.name).sort(), ['q6', 'q7']); assert.equal(full.j.received.rejected, 2);
    assert.equal(JSON.stringify(full.j).includes('secret-cred-name'), false);
    assert.deepEqual((await call('cadm', 'GET', '/tools/bm-usage/onboard/edge-rows')).j.received.rejects, [], '조회 밖 법인의 행은 싣지 않는다');
  } finally { config.agent.centralUrl = was; }
  fs.utimesSync(path.join(tmp, 'idrac.json'), new Date(), new Date(Date.now() + 5000));   // 등록부가 바뀌었다
  const b = await edgeRun(rows, sig); assert.ok(idr('q6')); assert.equal(b.rejected, 1);
  // 못 읽으면 0 이 아니라 모름
  fs.renameSync(appliedFile, `${appliedFile}.x`); fs.mkdirSync(appliedFile);
  try { const u = EA.edgeAppliedSummary(); assert.equal(u.unread, true); assert.equal(u.rejected, null); } finally { fs.rmdirSync(appliedFile); fs.renameSync(`${appliedFile}.x`, appliedFile); }
});

test('R69W-1 ⑬ 거부 수를 모르는 보고는 0 이 아니다 — 엣지는 싣지 않고 · 중앙은 빈 글 · 다른 꼴을 모름으로 읽어 보관을 지우지 않는다', async () => {
  const W = await import(`${S}/agent/bmOnboardPull.js`);
  const sentOf = async () => { let u = ''; await W.pullBmOnboardNow({ fetchImpl: async (x) => { u = String(x); return { status: 503, ok: false }; } }); return new URL(u, 'http://x').searchParams; };
  const keep = fs.readFileSync(appliedFile);
  try {
    for (const [result, want] of [[{ applied: 1, removed: 0 }, null], [null, null], [{ applied: 1, rejected: 0, removed: 0 }, '0'], [{ applied: 1, rejected: 3, removed: 0 }, '3']]) {
      fs.writeFileSync(appliedFile, JSON.stringify({ sig: '5'.repeat(32), created: {}, at: 1, result }));
      assert.equal((await sentOf()).get('rej'), want, JSON.stringify(result));
    }
  } finally { fs.writeFileSync(appliedFile, keep); }
  const m = seed('u1'); assert.ok(m.os && m.idrac);
  assert.equal(HOLD.addHold([{ name: 'u1', corp: 'vcE', agent: 'edge-a', os: m.os, idrac: null }], {}).ok, true);
  assert.equal(ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: { name: 'u1', corp: 'vcE', osHost: m.os.host, osPort: 22, osCred: 'x', osKey: '', mounts: ['/'], enabled: true } }] }, {}).ok, true);
  for (const rej of ['', ' 0', '0x0', '-0', '0.0', 'null']) { await pull('edge-a', { rej }); assert.ok(HOLD.holdSummary().some((x) => x.name === 'u1'), JSON.stringify(rej)); }
  await pull('edge-a', { rej: 0 }); assert.equal(HOLD.holdSummary().some((x) => x.name === 'u1'), false);
});
