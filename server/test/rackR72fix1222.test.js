// 랙 실장도 72회차(2026-12-22) — 원장의 비밀번호는 그 값을 확인한 접속처의 것이다 · 이름이 법인끼리 겹칠 때의 온보딩 대조.
//   R72S-1(main v3.92 부터): 원장 · 회차의 열쇠는 등록부 id 라, 주소만 바뀐 항목(또는 지우고 같은 id 로 등록한 다른 서버)의 다음 회차 사전 점검이 앞 장비의 비밀번호를 새 주소로 보냈다.
//      재검증은 거꾸로 뒤 회차가 새 주소에서 바꾼 값을 옛 주소로 보내고 거짓 '확인 필요' 를 남겼다 → 값을 확인한 접속처(ledger.cur_ep)를 함께 적고, 다르거나 모르면 저절로 보내지 않는다.
//   R72S-2(같다): 앞 장비의 '이 작전에서 끝남' · '거부된 조합' 이 바뀐 장비에 붙어, 바꿔야 할 서버를 건너뛰거나 맞는 후보를 넣어 보지 않았다.
//   R72S-3(71회차가 만든 것): 이름 색인이 이름마다 마지막 항목 하나뿐이라, 다른 법인에 같은 이름이 있으면 짝 판정이 풀리거나(R71L-3 · 4) 볼 수 없는 법인의 항목이 이름만 바꾸는 행을 막았다.
//   R72S-4(71회차가 만든 것): 엣지가 실행한 대상의 메모가 '엣지의 저장 값은 그대로' 라고 했다(엣지는 자기 등록부를 스스로 고친다).
//   R72M-1(main v3.92 부터): 대상 메모(저장 계정 갱신 결과 · 주소가 바뀐 까닭)가 회차 화면 어디에도 보이지 않았다(웹 시험은 web 쪽 rackR72fix1222).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const { stripComments } = await import('./_stripComments.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr72-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
const VCS = [{ id: 'vcC', name: 'KR', host: 'c.invalid' }, { id: 'vcE', name: 'EDGE', host: 'e.invalid', collectMode: 'site', remoteAgent: 'Edge-A' }, { id: 'vcF', name: 'OTHER', host: 'f.invalid' }];
fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: VCS }));
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const IDR = await import(`${S}/idrac/registry.js`); const BM = await import(`${S}/bmstor/registry.js`);
const O = await import(`${S}/pwrotate/ops.js`); const R = await import(`${S}/pwrotate/runner.js`); const X = await import(`${S}/pwrotate/exec.js`);
const CI = await import(`${S}/pwrotate/chIdrac.js`); const St = await import(`${S}/pwrotate/settings.js`); const L = await import(`${S}/pwrotate/ledger.js`);
const E = await import(`${S}/pwrotate/endpoint.js`); const T = await import(`${S}/pwrotate/targets.js`); const V = await import(`${S}/pwrotate/views.js`);
const EDGE = await import(`${S}/pwrotate/edgeOps.js`); const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const { REASONS } = await import(`${S}/pwrotate/classify.js`); const DB = await import(`${S}/pwrotate/db.js`); const { pwDb } = DB;
const { store } = await import(`${S}/store.js`); store.snapshot = { ...store.get(), vcenters: VCS.map((v) => ({ id: v.id, name: v.name })) };
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 24 });
after(() => { DB._closePwDbForTest(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

/* ── 가짜 iDRAC — 주소마다 비밀번호 하나. 무엇이 어디로 갔는지(asked) 적는다 ── */
const devices = new Map(); const asked = [];
const J = (status, body) => ({ status, headers: { get: () => '' }, json: async () => body });
const fakeFetch = async (url, o) => {
  const u = new URL(url);
  if (devices.has(u.host) && u.pathname === '/redfish/v1/' && !o.headers.Authorization) return J(404, {});   // 어느 장비인지 묻는다(77회차) — 이 가짜는 태그를 말하지 않는다
  const [, pw] = Buffer.from(o.headers.Authorization.slice(6), 'base64').toString().split(':');
  asked.push([u.host, pw]); if (!devices.has(u.host)) throw new Error('connect ECONNREFUSED');
  if (pw !== devices.get(u.host)) return J(401, {});
  if (o.method === 'PATCH') { devices.set(u.host, JSON.parse(o.body).Password); return J(200, {}); }
  if (/Accounts$/.test(u.pathname)) return J(200, { Members: [{ '@odata.id': `${u.pathname}/2` }] });
  if (/Accounts\/2$/.test(u.pathname)) return J(200, { '@odata.id': u.pathname, Id: '2', UserName: 'root', RoleId: 'Administrator', Enabled: true });
  return J(200, { AccountService: { '@odata.id': '/redfish/v1/AccountService' }, Accounts: { '@odata.id': '/redfish/v1/AccountService/Accounts' }, Members: [] });
};
X._setChannelsForTest(() => ({ idrac: CI.createIdracChannel({ _fetch: fakeFetch }) }));
const sentTo = (host) => [...new Set(asked.filter((a) => a[0] === host).map((a) => a[1]))];
const addI = (id, host, o = {}) => { const r = IDR.addServer({ id, name: id, host: `https://${host}`, username: 'root', password: 'OLD-1', vcenterId: 'vcC', ...o }); assert.equal(r.ok, true, r.reason); return id; };
const moveTo = (id, host, o = {}) => assert.equal(IDR.updateServer(id, { host: `https://${host}`, ...o }).ok, true);
const target = async (op, id) => { const t = (await pwDb()).get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op, `idrac:${id}`); return { state: t.state, reason: t.reason || '', pre: t.pre_state || '', why: t.pre_reason || '', detail: t.detail || '', ref: JSON.parse(t.ref), exec: t.exec }; };
/** 회차 하나를 끝까지(대상 → 사전 점검 → 새 값 → 실행 → 검증). 넣을 서버가 없으면 사전 점검까지. */
async function round(campaign, id, candidates, { between = () => {}, close = true } = {}) {
  const op = await O.createOp({ campaign, kind: 'idrac', method: 'random', candidates, accounts: { device: 'root' }, pilotCount: 1, scope: { keys: [`idrac:${id}`] } }, { by: 'alice' });
  if ((await target(op.id, id)).state !== 'skipped') {
    const r = await R.startPrecheck(op.id); await r.done;
    if ((await target(op.id, id)).pre === 'pending') { await R.makePlan(op.id, {}, { by: 'alice' }); await between(op); const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done; }
  }
  if (close) await R.closeOp(op.id, {}).catch(() => {});
  return { op: op.id, ...(await target(op.id, id)) };
}
const curOf = async (id) => { const v = await L.currentValue(`idrac:${id}`, 'root'); return v.ok ? v.value : null; };
const epOf = async (key, a = 'root') => (await pwDb()).get('SELECT cur_ep FROM ledger WHERE key = ? AND account = ?', key, a)?.cur_ep;
const hist = async (key) => (await pwDb()).all('SELECT event, value IS NOT NULL AS v FROM ledger_hist WHERE key = ? ORDER BY id', key).map((h) => `${h.event}${h.v ? '+' : ''}`);

const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`); const D = await RUN.defaultOnboardDeps(); const KS = await import(`${S}/bmusage/onboard/keyStore.js`);
const look = async (line, o = {}) => { const ctx = RUN.buildOnboardCtx({ D, corps: VCS.map((v) => ({ id: v.id, name: v.name })), isEdge: false, myCorps: [], edgeOf: () => null, rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...o }).ctx; return (await RUN.analyzeUpload(Buffer.from(`${HDR}\r\n${line}\r\n`), { ctx })).rows[0]; };

test('접속처 판정(순수) — 무엇이 다른 곳인가 · 모르면 같음도 다름도 아니다', () => {
  const ep = (key, ch, o) => E.endpointOf(key, ch, o); const d = (a, b) => E.endpointDiffers(a, b);
  const i = (host) => ep('idrac:a', 'idrac', { host }); const b = (host, port, ch = 'ssh') => ep('bm:a', ch, { host, port });
  assert.equal(d(i('https://10.0.0.1'), i('https://10.0.0.1')), false); assert.equal(d(i('https://10.0.0.1'), i('https://10.0.0.2')), true); assert.equal(d(i('https://10.0.0.1'), i('https://10.0.0.1:8443')), true); assert.equal(d(i('https://10.0.0.1'), i('http://10.0.0.1')), true);
  assert.equal(d(i('https://10.0.0.1'), i('10.0.0.1')), false, '겉모양만 다른 주소'); assert.equal(d(i('https://10.0.0.1:443/'), i('https://10.0.0.1')), false);
  assert.equal(d(b('h1', 22), b('H1', 0)), false, '포트 0 = 22 · 대소문자'); assert.equal(d(b('h1', 22), b('h1', 2222)), true); assert.equal(d(b('h1', 22), b('h2', 22)), true); assert.equal(d(b('h1', 0, 'winrm'), b('h1', 5986, 'winrm')), false, 'WinRM 포트는 설정값'); assert.equal(d(b('h1', 0, 'winrm'), b('h2', 0, 'winrm')), true);
  assert.equal(d(ep('x:a', 'ssh', { host: 'h1', port: 22 }), ep('x:a', 'ssh', { host: 'h1', port: 23 })), true, '추가 대상도');
  const vm = (host, uuid) => ep('vm:a', 'guest', { host, uuid }); assert.equal(d(vm('10.0.0.1', 'U-1'), vm('10.0.0.9', 'u-1')), false, 'VM 은 주소가 아니라 고유 번호'); assert.equal(d(vm('10.0.0.1', 'u-1'), vm('10.0.0.1', 'u-2')), true); assert.equal(d(vm('10.0.0.1', ''), vm('10.0.0.2', 'u-2')), false, '고유 번호를 모르던 기록은 예전대로');
  const x = (host, uuid) => ep('esxi:a', 'esxi', { host, uuid }); assert.equal(d(x('10.0.0.1', 'S1'), x('10.0.0.1', 's1')), false); assert.equal(d(x('10.0.0.1', 'S1'), x('10.0.0.1', 'S2')), true, '같은 주소의 다른 장비'); assert.equal(d(x('esx1', 'S1'), x('10.0.0.1', 'S1')), true); assert.equal(E.sameServer(x('esx1', 'S1'), x('10.0.0.1', 'S1')), true, '끝난 계정은 서비스 태그로'); assert.equal(E.sameServer(x('esx1', ''), x('10.0.0.1', 'S1')), false);
  for (const [a, c] of [[null, i('https://10.0.0.1')], [i('https://10.0.0.1'), null], [i(''), i('https://10.0.0.1')]]) { assert.equal(d(a, c), null); assert.equal(E.sameEndpoint(a, c), false); assert.equal(E.sameServer(a, c), false); }
  assert.deepEqual(E.endpointOfRow({ key: 'idrac:a', channel: 'idrac', ip: 'https://10.0.0.1', port: 0 }), i('https://10.0.0.1'));
});

test('R72S-1 다음 회차 — 주소가 바뀐 서버에는 원장의 비밀번호를 보내지 않고 까닭을 말한다 · 사람이 후보로 넣으면 보내고, 맞으면 그 뒤로는 저절로 쓴다 · 그대로인 서버는 예전대로', async () => {
  addI('n1', '10.1.0.1'); devices.set('10.1.0.1', 'OLD-1');
  assert.deepEqual([(await round('a1', 'n1', ['OLD-1'])).state], ['changed']); const p1 = devices.get('10.1.0.1'); assert.equal(await curOf('n1'), p1); assert.equal(JSON.parse(await epOf('idrac:n1')).h, 'https://10.1.0.1');
  // 그대로인 서버 — 후보 없이 원장의 값으로
  let t = await round('a2', 'n1', []); assert.deepEqual([t.state, t.detail.includes('보내지 않음')], ['changed', false]); const p2 = devices.get('10.1.0.1'); assert.notEqual(p2, p1);
  // 주소만 바꾼다 — 새 주소의 장비는 아무것도 받지 않는다
  moveTo('n1', '10.1.0.2'); devices.set('10.1.0.2', 'NEW-DEV');
  t = await round('a3', 'n1', []); assert.deepEqual(sentTo('10.1.0.2'), []); assert.deepEqual([t.pre, t.why], ['mismatch', 'endpoint-moved']); assert.ok(REASONS['endpoint-moved']);
  assert.match(t.detail, /^원장의 비밀번호\(root\)는 보내지 않음 — https:\/\/10\.1\.0\.1 에서 확인한 값인데 지금 주소가 다릅니다/); assert.equal(t.detail.includes(p2), false); assert.equal(await curOf('n1'), p2, '원장의 값은 그대로 있다');
  // 후보가 있으면 그 후보만 간다 — 바뀌면 앞 장비의 값은 이전 값이 아니라 이력으로 내려간다
  t = await round('a4', 'n1', ['NEW-DEV']); assert.deepEqual([t.state, t.detail.includes('보내지 않음')], ['changed', false]); assert.equal(sentTo('10.1.0.2').includes(p2), false); const p4 = devices.get('10.1.0.2'); assert.equal(await curOf('n1'), p4); assert.equal(JSON.parse(await epOf('idrac:n1')).h, 'https://10.1.0.2');
  assert.deepEqual((await hist('idrac:n1')).slice(-2), ['cur-moved+', 'verified+']); assert.equal((await L.revealValue('idrac:n1', 'root', 'prev', { by: 't' })).value, 'NEW-DEV');
  // 같은 장비의 주소만 바뀐 것이었으면 — 사람이 그 값을 후보로 넣고, 맞으면 그 접속처의 값이 된다(새 값을 만들지 않고 그만둬도)
  moveTo('n1', '10.1.0.3'); devices.set('10.1.0.3', p4); devices.delete('10.1.0.2');
  const op = await O.createOp({ campaign: 'a5', kind: 'idrac', method: 'random', candidates: [p4], accounts: { device: 'root' }, pilotCount: 1, scope: { keys: ['idrac:n1'] } }, { by: 'alice' }); await (await R.startPrecheck(op.id)).done; t = await target(op.id, 'n1'); assert.deepEqual([t.pre, t.detail], ['pending', '']); await R.closeOp(op.id, { cancel: true });
  assert.equal(JSON.parse(await epOf('idrac:n1')).h, 'https://10.1.0.3'); assert.equal((await round('a6', 'n1', [])).state, 'changed');
});

test('R72S-1 지우고 같은 id 로 등록한 다른 서버 · 다른 후보가 거부되면 메모에 까닭 · 다시 점검해 맞으면 메모를 지운다(다른 메모는 그대로)', async () => {
  addI('u1', '10.2.0.1'); devices.set('10.2.0.1', 'OLD-1'); await round('b1', 'u1', ['OLD-1']); const p = await curOf('u1');
  assert.equal(IDR.removeServer('u1').ok, true); addI('u1', '10.2.0.2', { password: 'ZZ' }); devices.set('10.2.0.2', 'NEW-DEV');
  const mk = async (campaign, candidates) => (await O.createOp({ campaign, kind: 'idrac', method: 'random', candidates, accounts: { device: 'root' }, pilotCount: 1, scope: { keys: ['idrac:u1'] } }, { by: 'alice' })).id;
  const op1 = await mk('b2', ['WRONG']); await (await R.startPrecheck(op1)).done; let t = await target(op1, 'u1'); assert.deepEqual([t.pre, t.why === 'endpoint-moved', t.detail.startsWith('원장의 비밀번호(root)')], ['mismatch', false, true], JSON.stringify(t)); assert.deepEqual(sentTo('10.2.0.2'), ['WRONG']); assert.equal(sentTo('10.2.0.2').includes(p), false); await R.closeOp(op1, { cancel: true });
  // 닿지 못해 메모가 남은 서버를 다시 점검 — 맞으면 지운다
  devices.delete('10.2.0.2'); const op2 = await mk('b3', ['NEW-DEV']); await (await R.startPrecheck(op2)).done; t = await target(op2, 'u1'); assert.deepEqual([t.pre, t.detail.startsWith('원장의 비밀번호(root)')], ['unreachable', true]);
  devices.set('10.2.0.2', 'NEW-DEV'); await R.retryTargets(op2, ['idrac:u1']); await (await R.startPrecheck(op2)).done; t = await target(op2, 'u1'); assert.deepEqual([t.pre, t.detail], ['pending', '']);
  (await pwDb()).run("UPDATE op_targets SET detail = '다른 메모' WHERE op_id = ?", op2); await (await R.startPrecheck(op2, { all: true })).done; assert.equal((await target(op2, 'u1')).detail, '다른 메모'); await R.closeOp(op2, { cancel: true });
});

test('R72S-1 재검증 — 회차 뒤 주소가 바뀐 서버의 옛 주소에는 접속하지 않는다 · 거짓 확인 필요를 만들지 않는다 · 그대로인 서버는 재검증한다 · 지금 담당하는 곳에 맡긴다', async () => {
  addI('v1', '10.3.0.1'); addI('v2', '10.3.0.2'); addI('v3', '10.3.0.3'); for (const h of ['10.3.0.1', '10.3.0.2', '10.3.0.3']) devices.set(h, 'OLD-1');
  const a = await round('c1', 'v1', ['OLD-1']); const b = await round('c1', 'v2', ['OLD-1']); const c = await round('c1', 'v3', ['OLD-1']); assert.deepEqual([a.state, b.state, c.state], ['changed', 'changed', 'changed']);
  // v1: 장비를 새 주소로 옮기고 다음 회차까지 — 옛 주소에는 다른 장비가 있다
  devices.set('10.3.0.9', devices.get('10.3.0.1')); moveTo('v1', '10.3.0.9'); assert.equal((await round('c2', 'v1', [devices.get('10.3.0.9')])).state, 'changed'); devices.set('10.3.0.1', 'SOMEONE'); asked.length = 0;
  await assert.rejects(R.startVerify(a.op, { re: true }), (e) => e.status === 400 && /지금 재검증할 수 없는 1대는 비밀번호를 보내지 않으려고/.test(e.message)); let t = await target(a.op, 'v1'); assert.deepEqual([t.state, /^재검증 안 함 — 회차를 만든 뒤 서버의 접속 주소가 바뀌었습니다/.test(t.detail)], ['changed', true]); assert.deepEqual(asked, []); assert.equal((await pwDb()).get('SELECT COUNT(*) AS n FROM ledger_stale').n, 0);
  // v2: 그대로 — 원장의 값으로 한 번 확인한다
  const rb = await R.startVerify(b.op, { re: true }); assert.deepEqual([rb.started, rb.moved], [1, 0]); await rb.done; assert.deepEqual(sentTo('10.3.0.2'), [devices.get('10.3.0.2')]); assert.equal((await target(b.op, 'v2')).state, 'changed');
  // v3: 등록은 그대로인데 원장의 값이 다른 곳에서 확인된 것이면 보내지 않는다(목록에서 사라진 서버는 73회차부터 접속하지 않는다 — rackR73fix1222)
  (await pwDb()).run("UPDATE ledger SET cur_ep = ? WHERE key = 'idrac:v3'", JSON.stringify(E.endpointOf('idrac:v3', 'idrac', { host: 'https://10.3.0.77' }))); asked.length = 0; await (await R.startVerify(c.op, { re: true })).done; assert.deepEqual(asked, []); t = await target(c.op, 'v3'); assert.deepEqual([t.state, /^재검증 안 함/.test(t.detail)], ['changed', true]);
  // 그 사이 엣지가 맡게 된 서버 — 중앙이 직접 접속하지 않고 그 엣지에 시킨다
  addI('v4', '10.3.0.4'); devices.set('10.3.0.4', 'OLD-1'); const d = await round('c1', 'v4', ['OLD-1']); assert.equal(d.exec, 'local'); assert.equal(IDR.updateServer('v4', { vcenterId: 'vcE' }).ok, true); asked.length = 0; EDGE._resetForTest();
  const run = await R.startVerify(d.op, { re: true }); let got = []; for (let i = 0; i < 100 && !got.length; i += 1) { await new Promise((r) => { setTimeout(r, 10); }); got = EDGE.takeEdgeJobs('Edge-A'); }
  assert.deepEqual([got.length, got[0]?.kind, asked.length], [1, 'verify', 0]); EDGE.completeEdgeJob(got[0].id, 'Edge-A', { ok: true, results: [] }); await run.done; EDGE._resetForTest();
});

test('R72S-2 끝난 계정 · 거부된 조합은 그 접속처의 것만 — 장비가 바뀌면 같은 작전에서 다시 바꾼다 · 맞는 후보를 넣어 본다 · 창 안의 거부 수는 함께 센다', async () => {
  addI('d1', '10.4.0.1'); devices.set('10.4.0.1', 'OLD-1'); assert.equal((await round('dd', 'd1', ['BAD-9', 'OLD-1'])).state, 'changed');
  assert.equal((await round('dd', 'd1', [])).state, 'skipped', '그대로인 서버는 같은 작전에서 건너뛴다');
  assert.equal((await V.targetsWithStatus('idrac')).rows.find((r) => r.key === 'idrac:d1').ledger.moved, undefined);
  moveTo('d1', '10.4.0.2'); devices.set('10.4.0.2', 'BAD-9');
  const row = (await V.targetsWithStatus('idrac')).rows.find((r) => r.key === 'idrac:d1'); assert.deepEqual([row.ledger.phase, row.ledger.moved], ['verified', 'addr']); assert.equal(JSON.stringify(row).includes('10.4.0.1'), false, '접속처 자체는 싣지 않는다');
  const st = await L.attemptState('idrac:d1', { ep: E.endpointOf('idrac:d1', 'idrac', { host: 'https://10.4.0.2' }) }); assert.deepEqual([st.rejected.size, st.rejectsTotal], [0, 1]);
  const old = await L.attemptState('idrac:d1', { ep: E.endpointOf('idrac:d1', 'idrac', { host: 'https://10.4.0.1' }) }); assert.deepEqual([old.rejected.size, old.rejectsTotal], [1, 1]); assert.equal((await L.attemptState('idrac:d1')).rejected.size, 1);
  const t = await round('dd', 'd1', ['BAD-9']); assert.equal(t.state, 'changed', JSON.stringify(t)); assert.notEqual(devices.get('10.4.0.2'), 'BAD-9');
  assert.equal((await V.targetsWithStatus('idrac')).rows.find((r) => r.key === 'idrac:d1').ledger.moved, undefined);
  // 앞 장비의 값을 새 장비가 거부해도 앞 장비의 값에 '거부됨' 표지가 붙지 않는다
  addI('d2', '10.4.0.5'); devices.set('10.4.0.5', 'OLD-1'); await round('d3', 'd2', ['OLD-1']); const cur = await curOf('d2'); const stale = async () => (await pwDb()).get("SELECT COUNT(*) AS n FROM ledger_stale WHERE key = 'idrac:d2'").n;
  moveTo('d2', '10.4.0.6'); devices.set('10.4.0.6', 'ELSE'); await round('d4', 'd2', [cur]); assert.deepEqual([sentTo('10.4.0.6'), await stale(), JSON.parse(await epOf('idrac:d2')).h], [[cur], 0, 'https://10.4.0.5']);
  moveTo('d2', '10.4.0.5'); devices.set('10.4.0.5', 'ELSE'); asked.length = 0; await round('d5', 'd2', []); assert.deepEqual([sentTo('10.4.0.5'), await stale()], [[cur], 1], '그 장비가 거부하면 예전대로 표지');
});

test('R72S-1 이전 값 칸 — 로그인에 쓴 값을 모를 때, 다른 접속처에서 확인한 앞 값은 이전 값이 아니다(이력으로) · 같은 접속처면 이전 값이다', async () => {
  const commit = async (n, host, value) => {
    const row = { key: 'idrac:pv', kind: 'idrac', family: 'device', channel: 'idrac', noChannel: '', name: 'pv', hostName: 'pv', ip: `https://${host}`, port: 0, corp: 'vcC', corpName: 'x', vcenterId: 'vcC', exec: 'local', account: 'root' };
    const op = await O.createOp({ campaign: `pv${n}`, kind: 'idrac', method: 'random', candidates: ['x-1'], accounts: { device: 'root' }, pilotCount: 1 }, { by: 'a', _targets: { rows: [row] } });
    await L.planValues(op.id, `pv${n}`, [{ key: 'idrac:pv', account: 'root', value, name: 'pv', ip: '', corp: 'vcC', kind: 'x' }], { by: 'a' }); await L.markSent(op.id, 'idrac:pv', 'root'); assert.equal((await L.commitVerified(op.id, `pv${n}`, 'idrac:pv', 'root', {})).ok, true); await R.closeOp(op.id, { cancel: true }).catch(() => {});
    const p = await L.revealValue('idrac:pv', 'root', 'prev', { by: 't' }); return [await curOf('pv'), p.ok ? p.value : null];
  };
  assert.deepEqual([await commit(1, '10.8.0.1', 'V-one-1'), await commit(2, '10.8.0.1', 'V-two-2'), await commit(3, '10.8.0.9', 'V-three-3')], [['V-one-1', null], ['V-two-2', 'V-one-1'], ['V-three-3', null]]); assert.deepEqual((await hist('idrac:pv')).filter((x) => /moved|verified/.test(x)), ['verified+', 'verified+', 'cur-moved+', 'verified+']);
});

test('R72S-1 옛 저장소 — cur_ep 칸이 없던 원장을 여는 중에 채운다(이력의 회차 → 대상 기록) · 못 찾으면 모름이고 보내지 않는다 · 두 번째부터는 일이 없다', async () => {
  addI('o1', '10.5.0.1'); addI('o2', '10.5.0.2'); for (const h of ['10.5.0.1', '10.5.0.2']) devices.set(h, 'OLD-1'); await round('e1', 'o1', ['OLD-1']); await round('e1', 'o2', ['OLD-1']); const p1 = await curOf('o1');
  let db = await pwDb(); const cols = () => db.all('PRAGMA table_info(ledger)').map((c) => c.name); const before = db.all("SELECT key, cur_ep FROM ledger WHERE key != 'idrac:v3' ORDER BY key");   // v3 은 위에서 일부러 바꿔 적었다
  // 어느 회차인지 모르는 옛 행 하나 + 이력에 첫 확인(check)만 있는 행 하나
  db.run("INSERT INTO ledger (key, account, cur, phase, updated_at) SELECT 'idrac:lost', account, cur, phase, updated_at FROM ledger WHERE key = 'idrac:o1'");
  db.run("INSERT INTO ledger (key, account, cur, phase, updated_at) SELECT 'idrac:seen', account, cur, 'check', updated_at FROM ledger WHERE key = 'idrac:o1'"); const opId = db.get('SELECT id FROM ops ORDER BY created_at DESC LIMIT 1').id;
  db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ip, ref, ad, state) SELECT op_id, 'idrac:seen', 99, corp, exec, kind, channel, 'seen', ip, ref, ad, state FROM op_targets WHERE op_id = ? LIMIT 1", opId); db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (1, 'idrac:seen', 'root', ?, 'check', '')", opId);
  // 두 회차가 다른 주소에서 — 처음 확인한 곳이 아니라 현재 값을 마지막으로 바꾼 곳
  const [at1, at2] = ['idrac:o1', 'idrac:o2'].map((k) => db.get('SELECT op_id FROM op_targets WHERE key = ? ORDER BY rowid DESC LIMIT 1', k).op_id); db.run("INSERT INTO ledger (key, account, cur, phase, updated_at) SELECT 'idrac:two', account, cur, phase, updated_at FROM ledger WHERE key = 'idrac:o1'");
  for (const [n, id, ev, from] of [[1, at2, 'check', 'idrac:o2'], [2, at1, 'verified', 'idrac:o1']]) { db.run("INSERT INTO op_targets (op_id, key, seq, corp, exec, kind, channel, name, ip, ref, ad, state) SELECT op_id, 'idrac:two', 98, corp, exec, kind, channel, 'two', ip, ref, ad, state FROM op_targets WHERE op_id = ? AND key = ?", id, from); db.run("INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?, 'idrac:two', 'root', ?, ?, '')", n, id, ev); }
  db.conn.exec('ALTER TABLE ledger DROP COLUMN cur_ep'); assert.equal(cols().includes('cur_ep'), false); DB._closePwDbForTest(); db = await pwDb(); assert.equal(cols().includes('cur_ep'), true);
  const after_ = Object.fromEntries(db.all('SELECT key, cur_ep FROM ledger').map((r) => [r.key, r.cur_ep])); for (const r of before) assert.deepEqual([r.key, after_[r.key] && E.endpointDiffers(JSON.parse(after_[r.key]), JSON.parse(r.cur_ep))], [r.key, false]);
  assert.equal(after_['idrac:lost'], ''); assert.equal(JSON.parse(after_['idrac:two']).h, 'https://10.5.0.1'); assert.equal(JSON.parse(after_['idrac:seen']).h, 'https://10.5.0.2');
  assert.deepEqual(await L.currentValueAt('idrac:lost', 'root', E.endpointOf('idrac:lost', 'idrac', { host: 'https://10.5.0.1' })), { ok: false, reason: 'endpoint-moved', was: '', by: '' });
  assert.equal((await L.currentValueAt('idrac:o1', 'root', E.endpointOf('idrac:o1', 'idrac', { host: 'https://10.5.0.1' }))).value, p1); assert.deepEqual(await L.currentValueAt('idrac:none', 'root', null), { ok: false, reason: 'empty' });
  DB._closePwDbForTest(); db = await pwDb(); assert.equal(db.get("SELECT cur_ep FROM ledger WHERE key = 'idrac:lost'").cur_ep, '', '모름은 다시 찾지 않는다'); assert.equal((await round('e2', 'o1', [])).state, 'changed');
});

test('R72S-1 대상 기록 — VM 은 고유 번호 · ESXi 는 서비스 태그를 회차에 굳힌다(접속처 판정의 재료) · 원장의 값을 서버로 보내는 곳은 currentValueAt 만 쓴다(소스 스윕)', async () => {
  const inv = { vcenters: VCS, vms: [{ id: 'vcC:vm-7', name: 'w1', vcenterId: 'vcC', guestOS: 'Ubuntu Linux (64-bit)', ipAddress: '10.6.0.1', powerState: 'POWERED_ON', instanceUuid: '5012-AB' }], hosts: [{ id: 'vcC:host-3', name: 'esx1', vcenterId: 'vcC', mgmtIp: '10.6.0.2', serviceTag: 'TAG9' }] };
  const rowOf = (kind, key) => T.composeTargets({ kind, ...inv }).find((r) => r.key === key); assert.equal(rowOf('os', 'vm:vcC:vm-7').uuid, '5012-AB'); assert.equal(rowOf('esxi', 'esxi:vcC:host-3').uuid, 'TAG9');
  const op = await O.createOp({ campaign: 'f1', kind: 'os', method: 'random', candidates: ['OLD-1'], accounts: { linux: ['root'], linuxLogin: ['root'] }, pilotCount: 1 }, { by: 'alice', _targets: { rows: [{ ...rowOf('os', 'vm:vcC:vm-7'), channel: 'guest', noChannel: '', exec: 'local' }] } });
  assert.equal(JSON.parse((await pwDb()).get('SELECT ref FROM op_targets WHERE op_id = ?', op.id).ref).uuid, '5012-AB'); await R.closeOp(op.id, { cancel: true });
  // currentValue(접속처를 보지 않는다)를 부르는 곳 — 방금 검증한 값을 저장 계정에 쓰는 두 곳(runner)과 견주는 두 곳(credsync · unsaved — 등록부의 저장 값과)뿐이다. 늘리려면 서버로 보내는 값이 아닌지 먼저 본다.
  const calls = {}; const dir = new URL(`${S}/pwrotate/`, import.meta.url); for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) { const n = (stripComments(fs.readFileSync(new URL(f, dir), 'utf8')).match(/\bcurrentValue\(/g) || []).length; if (n) calls[f] = n; }
  assert.deepEqual(calls, { 'credsync.js': 1, 'ledger.js': 1, 'runner.js': 2, 'unsaved.js': 1 });
});

test('R72S-4 엣지가 실행한 대상의 메모 — 보관한 항목은 갱신하고, 엣지 등록부는 회차 메모를 보라고 한다(그대로라고 하지 않는다)', async () => {
  const W = await import(`${S}/agent/pwrotateWorker.js`); EDGE._resetForTest(); addI('g1', '10.7.0.1', { vcenterId: 'vcE' }); devices.set('10.7.0.1', 'OLD-1');
  const pump = setInterval(() => { for (const j of EDGE.takeEdgeJobs('Edge-A')) W.runPwRotateJob(j, { _syncEdge: async () => ({ updated: 1, skipped: 0, failed: 0, reasons: {} }) }).then((r) => EDGE.completeEdgeJob(j.id, 'Edge-A', r)); }, 10);
  try {
    const r = await round('g1', 'g1', ['OLD-1'], { between: () => {
      const e = IDR.loadRegistry().find((x) => x.id === 'g1'); assert.equal(HOLD.addHold([{ name: 'g1', corp: 'vcE', agent: 'edge-a', os: null, idrac: e }], { by: 't' }).ok, true); assert.equal(IDR.removeServersBatch(['g1']).ok, true);
    } });
    assert.deepEqual([r.state, r.exec], ['changed', 'edge:Edge-A'], JSON.stringify(r)); assert.match(r.detail, /엣지로 옮기는 중 — 보관한 중앙 항목 갱신, 엣지 등록부는 회차 메모의 갱신 수를 보세요\(iDRAC 계정\)/); assert.equal(r.detail.includes('그대로'), false);
    assert.match((await pwDb()).get('SELECT note FROM ops WHERE id = ?', r.op).note, /엣지 등록부 저장 계정 — 갱신 1/); assert.equal(HOLD.heldEntries('idrac')[0].password, devices.get('10.7.0.1'));
  } finally { clearInterval(pump); EDGE._resetForTest(); }
});

/* ── 온보딩 대조 — 이름이 법인끼리 겹칠 때 ── */
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,collect_via';
const addB = (name, host, vc) => { const r = BM.applyBmServerBatch([{ name, host, port: 22, username: 'u', password: 'P#1', mounts: ['/'], vcenterId: vc, enabled: true }], {}); assert.equal(r.ok, true, JSON.stringify(r)); };
const osOf = (vc) => BM.listBmServersRaw().filter((x) => x.vcenterId === vc && /^10\.8\./.test(x.host)).map((x) => [x.name, x.host]);
const kr = { fullScope: false, canView: (v) => v === 'vcC', canWrite: (v) => v === 'vcC' };

test('R72S-3 다른 법인에 같은 이름이 있어도 이 서버의 짝을 찾는다 — OS 주소만 이어받은 다른 서버는 거부 · 이름과 OS 주소를 함께 바꾸면 앞 항목을 고친다', async () => {
  KS.saveAccount({ name: 'c-idr', kind: 'idrac', username: 'root', password: 'I1' }, { by: 't' });
  addI('TA', '10.8.1.1', { name: 'db01', serviceTag: 'TA' }); addB('db01', '10.8.2.1', 'vcC'); addI('TF', '10.8.9.1', { name: 'db01', serviceTag: 'TF', vcenterId: 'vcF' }); addB('db01', '10.8.9.2', 'vcF');
  let r = await look('web09,vcC,https://10.8.1.50,c-idr,TNEW,10.8.2.1,22,개별:u,central'); assert.deepEqual([r.action, r.code], ['reject', 'existing-conflict']); assert.match(r.reason, /그 OS 주소에 이름이 다른 서버가 iDRAC 과 함께 등록되어 있습니다/);
  r = await look('db01-new,vcC,https://10.8.1.1,,TA,10.8.2.99,22,개별:u,central'); assert.deepEqual([r.action, r.changes.includes('name')], ['update', true]); assert.equal(RUN.applyOnboard([r], { D, by: 'x' }).ok, true);
  assert.deepEqual([osOf('vcC'), osOf('vcF')], [[['db01-new', '10.8.2.99']], [['db01', '10.8.9.2']]], '앞 항목을 고치고 하나 더 만들지 않는다 · 다른 법인은 그대로');
  // 같은 이름 그대로인 행은 자기 법인의 항목을 고친다(다른 법인의 항목을 옮기지 않는다)
  r = await look('db01,vcF,https://10.8.9.1,,TF,10.8.9.3,22,개별:u,central'); assert.equal(r.action, 'update'); assert.equal(RUN.applyOnboard([r], { D, by: 'x' }).ok, true); assert.deepEqual(osOf('vcF'), [['db01', '10.8.9.3']]);
  // 자기 법인에 그 이름이 없고 다른 법인에만 있으면 예전대로 그 항목(법인을 옮기는 행)
  r = await look('db01,vcC,,,TF,10.8.9.3,22,개별:u,central'); assert.deepEqual([r.action, r.changes.includes('corp')], ['update', true], JSON.stringify(r.changes));
});

test('R72S-3 볼 수 없는 법인 · 미귀속의 같은 이름 항목이 이름만 바꾸는 행을 막지 않는다 · 겹치면 예전대로 막는다', async () => {
  for (const [i, vc] of [[1, 'vcF'], [2, ''], [3, null]]) {
    addI(`H${i}`, `10.9.1.${i}`, { name: `h${i}`, serviceTag: `TH${i}` }); if (vc !== null) addB(`h${i}`, `10.9.2.${i}`, vc);
    const r = await look(`h${i}-new,vcC,https://10.9.1.${i},,TH${i},,,,central`, kr); assert.deepEqual([r.action, r.changes, r.plan.hidden], ['update', ['name'], false], `${vc}`); assert.equal(JSON.stringify(r.warnings).includes('OTHER'), false);
    const a = RUN.applyOnboard([r], { D, by: 'x' }); assert.deepEqual([a.ok, a.applied.idrac, a.applied.blocked], [true, 1, 0]);
  }
  // OS 주소까지 적은 행: 앞 이름의 미귀속 항목은 이 서버의 짝일 수 있다 — 하나 더 만들지 않고 막는다 · 다른 법인의 것은 짝이 아니다
  for (const [i, vc, hidden] of [[4, '', true], [5, 'vcF', false]]) { addI(`H${i}`, `10.9.1.${i}`, { name: `h${i}`, serviceTag: `TH${i}` }); addB(`h${i}`, `10.9.2.${i}`, vc); const x = await look(`h${i}-new,vcC,https://10.9.1.${i},,TH${i},10.9.4.${i},22,개별:u,central`, kr); assert.equal(x.plan.hidden, hidden, `${vc}`); }
  // 볼 수 없는 **다른 법인**의 같은 이름은 다른 서버다(R72L-1 — 막지도 말하지도 않는다) · 귀속 없는 같은 이름은 이 서버일 수 있어 막는다
  addB('k1', '10.9.3.1', 'vcF'); const r = await look('k1,vcC,,,,10.9.3.2,22,개별:u,central', kr); assert.deepEqual([r.action, r.plan.hidden, r.warnings.some((w) => w.code === 'name-other-corp')], ['new', false, false]);
  addB('k2', '10.9.3.3', ''); assert.equal((await look('k2,vcC,,,,10.9.3.4,22,개별:u,central', kr)).plan.hidden, true);
});
