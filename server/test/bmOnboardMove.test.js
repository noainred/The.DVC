// 서버 등록(CSV) · 엣지 배포에서 **주소 · 이름을 옮기는 iDRAC 행** — 저장된 비밀번호를 지우는 행을 그렇게 말한다 · 같은 접속처를 다르게 적은 행은 그대로 둔다 · 엣지가 받지 못할 행은 중앙 항목을 지우기 전에 막는다 ·
//   한 파일의 두 행이 한 항목을 가리키면 근거가 약한 행은 신규다(그렇다고 말한다) · 후보가 갈려 거부될 행은 항목을 차지하지 않는다 · 엣지가 만든 항목은 이름이 달라도 같은 항목이다 · 난수를 덮은 수를 엣지가 알린다(3차 점검 EDIT-1 · EDIT-2 · EDITV-1 · EDITV-2 · E1b · E3 · 반증 EV-1 ~ EV-4).
//   실제 분석 · 적용 · 등록부 · 키볼트 · 원장 · 엣지 적용(장비 접속 없음).
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'bmobmove-'));
process.env.CONFIG_DIR = DIR; process.env.AUTH_ENABLED = 'true'; process.env.DATA_SOURCE = 'live'; process.env.SETTINGS_OWNERS = 'own'; process.env.SSRF_ALLOW_LOOPBACK = 'true'; delete process.env.CENTRAL_URL;
let _srv = null; after(() => { _srv?.close(); try { fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const VAULT = await import('../src/security/secretVault.js'); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const BM = await import('../src/bmstor/registry.js'); const IDR = await import('../src/idrac/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const ED = await import('../src/bmusage/onboard/edgeDeploy.js'); const EA = await import('../src/bmusage/onboard/edgeApply.js');
const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const P = await import('../src/bmusage/onboard/importParse.js'); const A = await import('../src/bmusage/onboard/importAnalyze.js'); const ER = await import('../src/bmusage/onboard/edgeRotated.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const { store } = await import('../src/store.js'); store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }] }; const CORPS = store.snapshot.vcenters;

const SHARED = 'Shared#Idrac-1'; const OWN = 'Own#Idrac-1'; const ROT = 'Rotated#Idrac-1'; const LINE = 'Own#Line-1'; const SECRETS = [SHARED, OWN, ROT, LINE, 'Shared#Common-1', 'Shared#Ops-1'];
KS.saveAccount({ name: 'ic', kind: 'idrac', corp: '', username: 'root', password: SHARED }, { by: 'own' }); KS.saveAccount({ name: 'ic-ops', kind: 'idrac', corp: '', username: 'ops', password: 'Shared#Ops-1' }, { by: 'own' });
const osAcc = KS.saveAccount({ name: 'linux-common', kind: 'os', corp: '', os: 'linux', username: 'monitor', password: 'Shared#Common-1' }, { by: 'own' }).account; assert.ok(osAcc);
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
const csv = (...rows) => `${[HDR, ...rows.map((o) => HDR.split(',').map((k) => o[k] ?? ({ corp: 'KR-SEL', collect_via: 'central', mounts: '/' })[k] ?? '').join(','))].join('\r\n')}\r\n`;
const D = await RUN.defaultOnboardDeps(); const edgeOf = (vc) => ({ agent: vc === 'vcB' ? 'edge-b' : 'edge-a', online: true });
const ctx = (over = {}) => RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], edgeOf, rttOf: null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...over }).ctx;
const analyze = async (rows, over) => { const c = ctx(over); const r = A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(...rows)))).rows, c).rows; const s = JSON.stringify([r, c.idracRegistry]); for (const v of SECRETS) assert.ok(!s.includes(v), '분석 결과 · 문맥에 비밀 값이 없다'); return r; };
const one = async (o, over) => (await analyze([o], over))[0];
const codes = (r) => r.warnings.map((w) => w.code); const textOf = (r, code) => r.warnings.find((w) => w.code === code)?.text || ''; const idracCodes = (r) => codes(r).filter((c) => c.startsWith('idrac-'));
const apply = (rows, over = {}) => { const r = RUN.applyOnboard(rows, { D, by: 'own', ...over }); const s = JSON.stringify(r); for (const v of SECRETS) assert.ok(!s.includes(v), '적용 응답에 비밀 값이 없다'); return r; };
const reg = () => IDR.loadRegistry().map((x) => ({ ...x, password: x.password || '' })); const byId = (id) => reg().find((x) => x.id === id); const byName = (nm) => reg().find((x) => x.name === nm); const wipe = () => { IDR.removeServersBatch(reg().map((x) => x.id)); };
const addIdrac = (o) => { const r = IDR.addServer({ username: 'root', password: OWN, vcenterId: 'vcA', name: o.id, ...o }); assert.equal(r.ok, true, JSON.stringify(r)); return byId(o.id); };
const rotate = (id) => { const r = IDR.updateServer(id, { password: ROT }, { pwBy: IDR.PW_BY_ROTATE }); assert.equal(r.ok, true, JSON.stringify(r)); };
const row = (name, host, over = {}) => ({ name, idrac_host: host, ...over });
const plain = (t) => { assert.ok(t && !/[`*]/.test(t), t); return t; };

/* ── E1 ─────────────────────────────────────────────────────────────── */
test('E1 등록부 — 비밀번호를 주지 않고 고칠 때 버려지는가를 묻는 함수가 저장의 실제 결과와 같다 · 같은 접속처를 다르게 적은 것인가도 답한다', () => {
  const at = { https: 'https://10.1.0.1', http: 'http://10.1.0.1', port: 'https://10.1.0.1:8443', path: 'https://10.1.0.1/bmc-a' };
  for (const [k, host] of Object.entries(at)) for (const want of ['10.1.0.1', 'https://10.1.0.1/', '10.1.0.1:443', 'HTTPS://10.1.0.1', 'http://10.1.0.1', '10.1.0.1:8443', '10.1.0.1:80', '10.1.0.9', '10.1.0.1/bmc-a', '10.1.0.1/bmc-b']) {
    wipe(); const ex = addIdrac({ id: 'p1', host }); const r = IDR.updateServer('p1', { host: want }); if (!r.ok) continue;
    const norm = IDR.idracInputIssue({ ...ex, host: want }, ex).host; assert.equal(IDR.dropsSavedPassword(ex, { host: norm }), byId('p1').password === '', `${k} ← ${want}`);
  }
  wipe(); assert.equal(IDR.dropsSavedPassword(null, { host: 'https://10.1.0.1' }), false); const ex = addIdrac({ id: 'p1', host: at.https }); assert.equal(IDR.dropsSavedPassword(ex, { username: 'other' }), true, '계정도 접속처다'); assert.equal(IDR.dropsSavedPassword(ex, {}), false);
  const same = (host, want) => IDR.sameHostAs({ host }, want);
  for (const w of ['10.1.0.1', '10.1.0.1:443', 'https://10.1.0.1/', 'https://10.1.0.1:443', 'HTTPS://10.1.0.1//']) assert.equal(same(at.https, w), true, w);
  for (const w of ['10.1.0.1', '10.1.0.1:80', 'http://10.1.0.1/']) assert.equal(same(at.http, w), true, `http ${w}`);
  for (const [h, w] of [[at.https, 'http://10.1.0.1'], [at.http, 'https://10.1.0.1'], [at.http, '10.1.0.1:443'], [at.https, '10.1.0.1:8443'], [at.https, '10.1.0.2'], [at.path, '10.1.0.1/bmc-b'], [at.path, '10.1.0.1'], ['', ''], [at.https, ''], [at.https, 'https://'], ['https://', 'https://[']]) assert.equal(same(h, w), false, `${h} ← ${w}`);
  wipe();
});

test('E1 — 주소를 옮기고 계정 칸을 비운 행은 저장된 비밀번호를 지운다고 말하고 몇 대인지 답한다 · 난수면 그 사실도 · ‘개별’ 도 같다 · 비밀번호가 없던 항목에는 말하지 않는다', async () => {
  wipe(); addIdrac({ id: 'm1', host: '10.1.1.1' }); addIdrac({ id: 'm2', host: '10.1.1.2' }); rotate('m2'); addIdrac({ id: 'm3', host: '10.1.1.3' }); addIdrac({ id: 'm4', host: '10.1.1.4', password: '' }); addIdrac({ id: 'm5', host: '10.1.1.5' });
  const rows = await analyze([row('m1', '10.1.1.101'), row('m2', '10.1.1.102'), row('m3', '10.1.1.103', { idrac_cred: '개별' }), row('m4', '10.1.1.104'), row('m5', '10.1.1.5', { enabled: 'false' })]);
  assert.deepEqual(rows.map(idracCodes), [['idrac-cred-dropped'], ['idrac-cred-dropped'], ['idrac-cred-dropped'], ['idrac-cred-kept'], ['idrac-cred-kept']]);
  const t1 = plain(textOf(rows[0], 'idrac-cred-dropped')); assert.match(t1, /저장된 비밀번호를 지웁니다/); assert.match(t1, /수집하지 못합니다/); assert.ok(!/일괄 변경/.test(t1)); assert.match(plain(textOf(rows[1], 'idrac-cred-dropped')), /일괄 변경으로 바꾼/);
  const r = apply(rows); assert.equal(r.ok, true); assert.equal(r.applied.idrac, 5); assert.equal(r.applied.idracDropped, 3, '비밀번호가 없던 항목은 세지 않는다'); assert.equal(r.applied.idracReplaced, undefined, '공통 계정 값으로 덮은 것이 아니다');
  assert.deepEqual(['m1', 'm2', 'm3', 'm4', 'm5'].map((id) => byId(id).password), ['', '', '', '', OWN], '말한 대로 된다'); assert.equal(byId('m2').pwBy, undefined);
  // 공통 계정을 적은 행은 그 계정의 값을 쓴다 — 지운다고 말하지 않는다
  assert.deepEqual(idracCodes(await one(row('m5', '10.1.1.105', { idrac_cred: 'ic' }))), []);
});

test('E1 — 같은 접속처를 다르게 적은 행(기본 포트 · 스킴 없음)은 저장된 표기 · 비밀번호를 그대로 두고 변경으로 세지 않는다 · 스킴이나 포트가 다르면 지운다고 말한다', async () => {
  for (const [host, wants] of [['https://10.1.2.1', ['10.1.2.1:443', 'https://10.1.2.1/', '10.1.2.1']], ['http://10.1.2.1', ['10.1.2.1', '10.1.2.1:80']]]) for (const rot of [false, true]) for (const w of wants) {
    wipe(); addIdrac({ id: 's1', host }); if (rot) rotate('s1'); const r = await one(row('s1', w)); assert.deepEqual([r.action, r.changes, idracCodes(r)], ['unchanged', [], ['idrac-cred-kept']], `${host} ← ${w}`);
    const up = await analyze([row('s1', w, { enabled: 'false' })]); const a = apply(up); assert.equal(a.applied.idrac, 1); assert.equal(a.applied.idracDropped, undefined); const x = byId('s1'); assert.deepEqual([x.host, x.password, x.enabled, x.pwBy ?? ''], [host, rot ? ROT : OWN, false, rot ? 'rotate' : ''], `${host} ← ${w}`);
  }
  for (const w of ['http://10.1.2.1', '10.1.2.1:8443', '10.1.2.1/other']) { wipe(); addIdrac({ id: 's1', host: 'https://10.1.2.1' }); const rows = await analyze([row('s1', w)]); assert.deepEqual([rows[0].changes, idracCodes(rows[0])], [['idrac_host'], ['idrac-cred-dropped']], w); assert.equal(apply(rows).applied.idracDropped, 1, w); assert.equal(byId('s1').password, '', w); }
  // 못 연 암호문은 있던 값이다 — 난수 표지가 남아 있으면 지운다고 말한다
  wipe(); addIdrac({ id: 's1', host: '10.1.2.1' }); rotate('s1'); const f = path.join(DIR, 'idrac.json'); const j = JSON.parse(fs.readFileSync(f, 'utf8')); j.servers[0].password = ''; fs.writeFileSync(f, JSON.stringify(j, null, 1)); assert.deepEqual([byId('s1').password, byId('s1').pwBy], ['', 'rotate']);
  const lost = await analyze([row('s1', '10.1.2.9')]); assert.deepEqual(idracCodes(lost[0]), ['idrac-cred-dropped']); const stay = apply(await analyze([row('s1', '10.1.2.1', { enabled: 'false' })])); assert.deepEqual([stay.applied.idrac, stay.applied.idracDropped, byId('s1').pwBy], [1, undefined, 'rotate'], '그대로 둔 것은 지운 것이 아니다'); assert.equal(apply(lost).applied.idracDropped, 1);
  // 공통 계정을 적은 행은 접속 정보를 새로 정한 것이라 적은 표기로 저장한다(지금까지와 같다)
  wipe(); addIdrac({ id: 's2', host: '10.1.2.2' }); assert.deepEqual((await one(row('s2', '10.1.2.2:443', { idrac_cred: 'ic' }))).changes, ['idrac_host']);
});

test('E1 · E5 — 엣지로 옮기는 행은 엣지 글만 낸다(지운다는 말을 겹쳐 하지 않는다) · 같은 주소에 계정 이름이 다른 공통 계정을 고른 난수 행은 바뀐다고 말하고 센다', async () => {
  wipe(); addIdrac({ id: 'd1', host: '10.1.3.1' }); rotate('d1');
  assert.deepEqual(idracCodes(await one(row('d1', '10.1.3.1', { idrac_cred: 'ic', collect_via: 'edge' }))), ['idrac-rotated-edge']); assert.deepEqual(idracCodes(await one(row('d1', '10.1.3.9', { idrac_cred: 'ic', collect_via: 'edge' }))), ['idrac-rotated-moved-edge']);
  const rows = await analyze([row('d1', '10.1.3.1', { idrac_cred: 'ic-ops' })]); assert.deepEqual(idracCodes(rows[0]), ['idrac-rotated-user']); const t = plain(textOf(rows[0], 'idrac-rotated-user')); assert.match(t, /일괄 변경/); assert.match(t, /계정 이름/);
  const r = apply(rows); assert.equal(r.applied.idracReplaced, 1); assert.equal(r.applied.idracDropped, undefined); assert.deepEqual([byId('d1').username, byId('d1').password, byId('d1').pwBy ?? ''], ['ops', 'Shared#Ops-1', '']); assert.deepEqual(idracCodes(await one(row('d1', '10.1.3.1', { idrac_cred: 'ic' }))), [], '난수가 아니면 말하지 않는다');
  // 주소를 옮기며 공통 계정을 고른 난수 행도 덮은 수에 든다 · 그대로 둔 행 · 난수가 아닌 행은 아니다
  wipe(); addIdrac({ id: 'd2', host: '10.1.3.2' }); rotate('d2'); addIdrac({ id: 'd3', host: '10.1.3.3' }); rotate('d3'); addIdrac({ id: 'd4', host: '10.1.3.4' });
  const a = apply(await analyze([row('d2', '10.1.3.12', { idrac_cred: 'ic' }), row('d3', '10.1.3.3', { idrac_cred: 'ic', enabled: 'false' }), row('d4', '10.1.3.14', { idrac_cred: 'ic' })])); assert.deepEqual([a.applied.idracReplaced, a.applied.idracKept, a.applied.idracDropped], [1, 1, undefined]);
});

/* ── E1b ────────────────────────────────────────────────────────────── */
const deployed = () => ED.allEdgeRows().filter((r) => r.agent === 'edge-a').map(({ agent: _a, ...r }) => r); let sig = 0;
const edge = async (rows) => { sig += 1; return EA.applyEdgeDeployment(rows, { sig: `mv-${sig}`, corps: CORPS, myCorps: ['vcA'], pending: [], currentTargets: async () => ({ targets: [], skipped: [] }) }); };
const dep = (name, host, over = {}) => A.edgeRowFromPlan({ name, corp: 'vcA', vc: 'vcA', idracHost: host, idracCred: host ? 'ic' : '', mounts: ['/'], enabled: true, bindOk: true, ...over }, 'edge-a');
const clearDeploy = () => ED.applyEdgeChanges({ removes: ED.allEdgeRows().map((r) => ({ agent: r.agent, name: r.name })) }, { by: 'own' });

test('E1b — 중앙 항목을 엣지로 옮기는데 계정 칸이 빈 행은 엣지가 거부한다: 중앙 항목을 지우기 전에 막고 까닭을 말한다 · 그 엣지에 이미 등록된 장비면 그대로 옮긴다', async () => {
  wipe(); addIdrac({ id: 'b1', host: '10.1.4.1' }); addIdrac({ id: 'b2', host: '10.1.4.2', serviceTag: 'BTAG002' }); const s = BM.saveBmServer({ name: 'bos', host: '10.1.4.50', port: 22, username: 'monitor', password: 'x#1', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central' }).server;
  const list = [row('b1', '10.1.4.1', { collect_via: 'edge' }), row('b2', '10.1.4.2', { collect_via: 'edge', idrac_cred: '개별', service_tag: 'BTAG002' }), { name: 'bos', os_host: '10.1.4.50', collect_via: 'edge' }, { name: 'bos2', os_host: '10.1.4.50', os_cred: '개별', collect_via: 'edge', os_port: '22' }];
  const rows = await analyze(list.slice(0, 3)); assert.deepEqual(rows.map((r) => [r.action, r.code]), [['reject', 'edge-idrac-cred'], ['reject', 'edge-idrac-cred'], ['reject', 'edge-os-cred']]); assert.equal((await one(list[3])).code, 'edge-os-cred', '‘개별’ 만 적은 칸도 엣지에는 빈 칸이다');
  assert.match(plain(rows[0].reason), /엣지가 .*거부/); assert.match(rows[0].reason, /idrac_cred.*collect_via 에 central/); assert.match(plain(rows[2].reason), /os_cred/); assert.equal(apply(rows).nothing, true); assert.ok(byId('b1') && byId('b2') && BM.bmServerRawOf(s.id), '중앙 항목이 그대로다'); assert.deepEqual(deployed(), []);
  // 계정을 적으면 옮긴다 · 적은 이름이 있는 OS 행도
  assert.equal((await one(row('b1', '10.1.4.1', { collect_via: 'edge', idrac_cred: 'ic' }))).action, 'update'); assert.equal((await one({ name: 'bos', os_host: '10.1.4.50', os_cred: 'linux-common', collect_via: 'edge' })).action, 'update'); assert.equal((await one({ name: 'bos', os_host: '10.1.4.50', os_cred: '개별:monitor', collect_via: 'edge' })).action, 'update');
  //   배포 행의 주소는 적은 그대로 간다 — 같은 파일을 다시 올리면 변화가 없다
  const mv = row('b1', '10.1.4.1', { collect_via: 'edge', idrac_cred: 'ic' }); assert.equal(apply(await analyze([mv])).applied.edge, 1); assert.equal(byId('b1'), undefined); assert.equal((await one(mv)).action, 'unchanged'); clearDeploy(); addIdrac({ id: 'b1', host: '10.1.4.1' });
  // 그 엣지의 등록부에 이미 있는 장비 — 계정 칸이 비어도 엣지가 자기 값을 그대로 쓴다
  const asked = []; const has = (q) => { asked.push(q); return q.host === '10.1.4.1'; }; const ok = await analyze(list.slice(0, 2), { edgeHasIdrac: has }); assert.deepEqual(ok.map((r) => r.action), ['update', 'reject']); assert.deepEqual(asked[0], { vc: 'vcA', agent: 'edge-a', host: '10.1.4.1' }); assert.deepEqual(idracCodes(ok[0]), ['idrac-cred-kept']);
  assert.equal((await analyze([row('b1', '10.1.4.1', { collect_via: 'edge' })], { edgeHasIdrac: () => true }))[0].plan.idrac.host, '10.1.4.1', '배포 행은 적은 표기 그대로'); assert.deepEqual(idracCodes(await one(row('b1', '10.1.4.7', { collect_via: 'edge' }), { edgeHasIdrac: () => true })), ['idrac-cred-kept'], '엣지가 가진 값은 지우지 않는다 — 지운다고 말하지 않는다');
});

test('E1b — ‘그 엣지에 이미 등록된 장비인가’ 는 그 엣지가 올린 등록부 목록으로 본다(같은 법인 · 같은 접속처) · 목록을 모르면 아니다', async () => {
  const { edgeHasIdracFactory } = await import('../src/routes/api/bmOnboard.js'); const CR = await import('../src/collector/registry.js'); const RI = await import('../src/collector/remoteInventory.js');
  const q = (o = {}) => ({ vc: 'vcA', agent: 'edge-a', host: '10.1.4.1', ...o }); assert.equal((await edgeHasIdracFactory())(q()), false, '받은 목록이 없다');
  const add = (id, name) => { const r = CR.addCollector({ id, name, url: `https://10.9.9.${id.length}:4000`, token: `${id}-token-0123456789` }); assert.equal(r.ok, true, JSON.stringify(r)); }; add('edge-a', 'edge-a'); add('edge-bb', 'edge-bb');
  RI.setCollectorServers('edge-a', '', [{ id: '1', host: 'https://10.1.4.1', name: 'b1', vcenterId: 'vcA', serviceTag: 'BTAG001' }, { id: '2', host: 'https://10.1.4.5', name: 'x', vcenterId: 'vcB', serviceTag: 'BTAG005' }, { id: '3', host: 'https://10.1.4.6', name: 'o', type: 'ome', vcenterId: 'vcA' }]);
  RI.setCollectorServers('edge-bb', '', [{ id: '9', host: 'https://10.1.4.8', name: 'far', vcenterId: 'vcA', serviceTag: 'BTAG008' }]);
  const has = await edgeHasIdracFactory(); assert.equal(has(q()), true); assert.equal(has(q({ host: '10.1.4.1:443' })), true);
  for (const [o, why] of [[{ host: '10.1.4.99' }, '없는 주소'], [{ host: '10.1.4.1:8443' }, '다른 포트'], [{ host: '10.1.4.5' }, '다른 법인'], [{ host: '10.1.4.6' }, 'OME'], [{ host: '10.1.4.8' }, '다른 엣지'], [{ host: 'http://10.1.4.1' }, '다른 스킴'], [{ agent: 'edge-none' }, '모르는 엣지'], [{ vc: '' }, '법인 모름']]) assert.equal(has(q(o)), false, why);
});

/* ── E2 ─────────────────────────────────────────────────────────────── */
test('E2 엣지 — 이 배포가 만든 iDRAC 은 엣지에서 이름을 고친 뒤 주소를 옮겨 배포해도 같은 항목이다 · 번호가 이름과 다른 항목도 · 배포에서 빼면 지운다', async () => {
  wipe(); assert.equal((await edge([dep('e1', '10.1.5.1')])).applied, 1); assert.equal(byName('e1').id, 'e1'); assert.equal(IDR.updateServer('e1', { name: 'web-01' }).ok, true);
  let r = await edge([dep('e1', '10.1.5.3')]); assert.deepEqual([r.ok, r.rejected, r.removed], [true, 0, 0]); assert.deepEqual(reg().map((x) => [x.id, x.name, x.host]), [['e1', 'e1', 'https://10.1.5.3']], '항목이 하나 더 생기지 않는다'); assert.equal(EA.readAppliedState().state.created.e1.idrac, 'e1');
  // 옛 이름을 새 서버가 써서 번호가 겹치지 않게 만들어진 항목(onb_…)도 만든 항목이다
  r = await edge([dep('e1-old', '10.1.5.3'), dep('e1', '10.1.5.4')]); assert.deepEqual([r.rejected, r.removed], [0, 0]); const nid = byName('e1').id; assert.match(nid, /^onb_/); assert.equal(byName('e1-old').id, 'e1');
  assert.equal(IDR.updateServer(nid, { name: 'db-01' }).ok, true); r = await edge([dep('e1-old', '10.1.5.3'), dep('e1', '10.1.5.5')]); assert.equal(r.rejected, 0); assert.deepEqual(reg().map((x) => [x.id, x.name, x.host]).sort(), [[nid, 'e1', 'https://10.1.5.5'], ['e1', 'e1-old', 'https://10.1.5.3']].sort());
  r = await edge([dep('zz', '10.1.5.9')]); assert.equal(r.removed, 2); assert.deepEqual(reg().map((x) => x.name), ['zz']); r = await edge([]); assert.equal(r.removed, 1); assert.deepEqual(reg(), []);
  // 이름을 바꾼 행을 엣지가 거부하면 옛 이름을 쓴 새 행도 넣지 않는다 — 옛 항목(과 비밀번호)이 그대로 남고, 고친 판에서 바로 이어진다
  await edge([dep('p1', '10.1.5.31')]); rotate(byName('p1').id); r = await edge([dep('p1', '10.1.5.33'), dep('p1-old', '10.1.5.31', { idracCred: 'no-such' })]); assert.deepEqual(r.rejects.map((x) => x.code), ['existing-taken', 'idrac-cred-missing']); assert.deepEqual([r.removed, reg().map((x) => [x.name, x.host, x.password])], [0, [['p1', 'https://10.1.5.31', ROT]]]);
  r = await edge([dep('p1', '10.1.5.33'), dep('p1-old', '10.1.5.31')]); assert.deepEqual([r.rejected, r.removed, r.idracKept], [0, 0, 1]); assert.deepEqual(reg().map((x) => [x.name, x.host, x.password]).sort(), [['p1', 'https://10.1.5.33', SHARED], ['p1-old', 'https://10.1.5.31', ROT]]); assert.equal((await edge([])).removed, 2); assert.deepEqual(reg(), []);
  // 엣지에서 고친 표시 이름을 같은 판의 새 서버가 쓴다 — 만든 항목은 그 이름으로 만든 행의 것이고(이름보다 센 근거) 새 서버는 따로 생긴다. 예전에는 뒤의 행이 덮어, 적용 2 로 세면서 옮긴 서버가 등록부에 없었다(EV-3)
  for (const flip of [false, true]) {
    await edge([dep('g1', '10.1.5.41')]); const g = byName('g1').id; rotate(g); assert.equal(IDR.updateServer(g, { name: 'web-41' }).ok, true); const two = [dep('g1', '10.1.5.43'), dep('web-41', '10.1.5.49')]; r = await edge(flip ? two.reverse() : two); assert.deepEqual([r.applied, r.rejected, r.removed], [2, 0, 0]);
    assert.deepEqual(reg().map((x) => [x.id === g, x.name, x.host]).sort(), [[false, 'web-41', 'https://10.1.5.49'], [true, 'g1', 'https://10.1.5.43']]); assert.deepEqual(['g1', 'web-41'].map((k) => EA.readAppliedState().state.created[k].idrac === byName(k).id), [true, true]);
    //   주소는 만든 기록보다 세다 — 그 자리에 있던 서버의 새 이름이 그 항목(과 난수)을 갖는다
    rotate(g); r = await edge([dep('g1-old', '10.1.5.43'), dep('g1', '10.1.5.44')]); assert.equal(r.rejected, 0); assert.deepEqual([byId(g).name, byId(g).password, byName('g1').host], ['g1-old', ROT, 'https://10.1.5.44']); await edge([]); assert.deepEqual(reg(), []);
  }
  // 엣지 관리자가 손으로 등록한 항목은 번호가 이름과 같아도 이 배포의 것이 아니다
  addIdrac({ id: 'hand', name: 'by-hand', host: '10.1.5.20' }); r = await edge([dep('hand', '10.1.5.21')]); assert.equal(r.applied, 1); assert.deepEqual([byId('hand').name, byId('hand').host, byId('hand').password], ['by-hand', 'https://10.1.5.20', OWN]); assert.match(byName('hand').id, /^onb_/); await edge([]); wipe();
});

/* ── E3 ─────────────────────────────────────────────────────────────── */
test('E3 — 한 파일의 두 행이 같은 항목을 가리키면 근거가 센 행의 것이다: 이름을 바꾸며 옛 이름을 새 서버가 쓴 판(행 차례와 무관)에서 옛 항목의 비밀번호가 남는다 · iDRAC 과 OS 계정 모두', async () => {
  for (const flip of [false, true]) for (const where of ['central', 'edge']) {
    wipe(); clearDeploy(); await edge([]); const n = `${flip ? 'f' : 'g'}${where[0]}`; const osH = `10.1.6.${flip ? 1 : 2}${where === 'edge' ? 1 : 2}`; const osN = `10.1.7.${flip ? 1 : 2}${where === 'edge' ? 1 : 2}`; const order = (...r) => (flip ? r.reverse() : r);
    const run = async (...rows) => { if (where === 'edge') { const r = await edge(rows.map(([nm, h, o]) => dep(nm, h, { osHost: o, osPort: 22, osCred: 'linux-common' }))); assert.deepEqual([r.ok, r.rejects], [true, []]); return r; } const a = await analyze(rows.map(([nm, h, o]) => row(nm, h, { idrac_cred: 'ic', os_host: o, os_cred: 'linux-common' }))); assert.deepEqual(a.map((x) => x.code), a.map(() => '')); const r = apply(a); assert.equal(r.ok, true); return { r, a }; };
    await run([n, '10.1.6.1', osH]); const iid = byName(n).id; rotate(iid); const os0 = BM.listBmServersRaw().find((s) => s.name === n); assert.equal(BM.putBmServerSplits([{ sid: os0.id, acct: osAcc.id, login: 'monitor', password: LINE, expectAddr: addrKey(os0.host, 22, 'monitor') }]).ok, true);
    const out = await run(...order([`${n}-old`, '10.1.6.1', osH], [n, '10.1.6.3', osN]));
    if (where === 'central') { const fresh = out.a.find((x) => x.name === n); assert.deepEqual([fresh.action, fresh.idrac, fresh.os, fresh.changes], ['new', 'new', 'new', []]); assert.deepEqual(idracCodes(fresh), [], '그 항목은 다른 행의 것이다 — 옛 항목이 있다고 말할 것이 없다'); assert.deepEqual(out.a.find((x) => x.name !== n).changes, ['name']); }
    const o = byName(`${n}-old`); assert.deepEqual([o?.id, o?.host, o?.password, o?.pwBy], [iid, 'https://10.1.6.1', ROT, 'rotate'], `${where} · ${flip}`); assert.deepEqual([byName(n).host, byName(n).password], ['https://10.1.6.3', SHARED]);
    const keep = BM.bmServerRawOf(os0.id); assert.deepEqual([keep?.name, keep?.host, keep?.split?.password], [`${n}-old`, osH, LINE]); const neu = BM.listBmServersRaw().filter((s) => s.name === n); assert.deepEqual(neu.map((s) => s.host), [osN]); assert.notEqual(neu[0].id, os0.id);
    for (const s of [os0.id, neu[0].id]) BM.applyBmServerBatch([], { removeIds: [s] });
  }
  wipe(); await edge([]);
});

test('E3 — 서비스 태그가 주소를 이긴다 · 근거가 같으면 지금 그대로 · 후보가 서로 다른 항목을 가리키는 행은 지금처럼 거부한다(이름 열이 어긋난 CSV) · 받지 못할 행은 항목을 차지하지 않는다 · iDRAC 칸이 없는 행은 iDRAC 항목을 다투지 않는다', async () => {
  wipe(); addIdrac({ id: 't1', host: '10.1.8.1', serviceTag: 'TTAG001' }); addIdrac({ id: 't2', host: '10.1.8.2' }); addIdrac({ id: 't3', host: '10.1.8.3' });
  // 장비(태그)가 새 주소로 옮겨 가고, 옛 주소에는 새 장비가 왔다
  let r = await analyze([row('t1-new', '10.1.8.11', { service_tag: 'TTAG001', idrac_cred: 'ic' }), row('n9', '10.1.8.1', { idrac_cred: 'ic' })]); assert.deepEqual(r.map((x) => [x.action, x.plan?.idrac.existing]), [['update', true], ['new', false]]);
  r = await analyze([row('n9', '10.1.8.1', { idrac_cred: 'ic' }), row('t1-new', '10.1.8.11', { service_tag: 'TTAG001', idrac_cred: 'ic' })]); assert.deepEqual(r.map((x) => x.action), ['new', 'update'], '행 차례와 무관');
  // 신규로 보는 행은 계정이 있어야 한다 — 남의 항목의 계정을 이어받지 않는다
  assert.equal((await analyze([row('t2-new', '10.1.8.2'), row('t2', '10.1.8.12')]))[1].code, 'idrac-cred-required');
  // 이름 열만 한 칸 어긋난 파일 — 통째로 이름 바꿈이 되지 않는다
  r = await analyze([row('t2', '10.1.8.1'), row('t3', '10.1.8.2'), row('t1', '10.1.8.3')]); assert.deepEqual(r.map((x) => x.code), ['existing-conflict', 'existing-conflict', 'existing-conflict']);
  r = await analyze([row('t1-new', '10.1.8.11', { service_tag: 'TTAG001', idrac_cred: 'ic' }), row('t2', '10.1.8.1', { idrac_cred: 'ic' })]); assert.deepEqual(r.map((x) => [x.action, x.code]), [['update', ''], ['reject', 'existing-conflict']], '다른 행이 더 센 근거로 쓰는 항목이라도, 후보가 둘이면 어느 것인지 정하지 않는다');
  // 근거가 같은 두 행(이름과 번호) — 지금 그대로 둘 다 갱신
  assert.equal(IDR.updateServer('t3', { serviceTag: '' }).ok, true); addIdrac({ id: 'u1', name: 'U-one', host: '10.1.8.20', serviceTag: 'UTAG999' }); r = await analyze([row('U-one', '10.1.8.21', { idrac_cred: 'ic' }), row('zz', '10.1.8.22', { service_tag: 'u1', idrac_cred: 'ic' })]); assert.deepEqual(r.map((x) => [x.action, x.plan.idrac.id]), [['update', 'u1'], ['update', 'u1']]);
  // 거부될 행(같은 이름이 앞에 있음 · 없는 법인)은 항목을 차지하지 않는다 — 앞 행의 주소 변경이 신규가 되지 않게
  r = await analyze([row('t2', '10.1.8.12', { idrac_cred: 'ic' }), row('t2', '10.1.8.2', { idrac_cred: 'ic' }), row('q', '10.1.8.2', { corp: 'NOPE', idrac_cred: 'ic' })]); assert.deepEqual(r.map((x) => [x.action, x.code]), [['update', ''], ['reject', 'dup-name'], ['reject', 'corp-not-found']]);
  // iDRAC 칸이 없는 행 — 이름이 같아도 iDRAC 항목을 쓰지 않으므로 다투지 않는다
  r = await analyze([{ name: 't2', os_host: '10.1.8.60', os_cred: 'linux-common' }, row('t2-new', '10.1.8.2')]); assert.deepEqual(r.map((x) => [x.action, x.idrac]), [['new', 'none'], ['update', 'update']]);
  // 그 항목을 쓸 행이 거부되면(없는 공통 계정) 신규로 본 행도 거부한다 — 옛 항목이 남아 같은 이름이나 주소의 항목이 둘이 된다. 합계도 맞는다
  const total = async (rows) => { const x = A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(...rows)))).rows, ctx()); assert.deepEqual(x.summary, { total: rows.length, new: 0, update: 0, unchanged: 0, reject: rows.length, warn: 0, edge: 0, central: 0, needOwner: 0 }); assert.ok(x.rows.every((y) => !y.plan)); return x.rows; };
  const bad = [row('t2-new', '10.1.8.2', { idrac_cred: 'no-such' }), row('t2', '10.1.8.12', { idrac_cred: 'ic' })]; r = await total(bad); assert.deepEqual(r.map((x) => x.code), ['idrac-cred-missing', 'existing-taken']); assert.match(plain(r[1].reason), /\(2행\)$/); assert.deepEqual((await total([...bad].reverse())).map((x) => x.code), ['existing-taken', 'idrac-cred-missing']);
  assert.deepEqual((await total([{ name: 't2', idrac_host: '10.1.8.12', idrac_cred: 'ic' }, { name: 'q3', idrac_host: '10.1.8.2', idrac_cred: 'ic', os_host: '10.1.8.61', os_cred: 'no-such' }])).map((x) => x.code), ['existing-taken', 'os-cred-missing']);
  assert.deepEqual((await total([bad[0], row('t2', '10.1.8.12', { idrac_cred: 'ic', enabled: 'zz' })])).map((x) => x.code), ['idrac-cred-missing', 'bad-enabled'], '스스로 거부된 행은 제 까닭을 말하고 한 번만 센다');
  //   거부가 이어지면 끝까지 — p 는 q 에게 iDRAC 을, q 는 r 에게 OS 를 내줬다. iDRAC 을 적지 않은 행은 iDRAC 항목을 내준 것이 아니라 상관없다
  const qos = BM.saveBmServer({ name: 'q', host: '10.1.8.70', port: 22, username: 'monitor', password: 'x#1', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central' }).server; const o = (h, cred = 'linux-common') => ({ os_host: h, os_cred: cred, idrac_cred: 'ic' });
  assert.deepEqual((await total([row('t2', '10.1.8.12', { idrac_cred: 'ic' }), row('q', '10.1.8.2', o('10.1.8.71')), { name: 'r', ...o('10.1.8.70', 'no-such') }])).map((x) => x.code), ['existing-taken', 'existing-taken', 'os-cred-missing']); BM.applyBmServerBatch([], { removeIds: [qos.id] });
  r = await analyze([{ name: 't2', os_host: '10.1.8.60', os_cred: 'linux-common' }, row('t2-new', '10.1.8.2', { idrac_cred: 'no-such' })]); assert.deepEqual(r.map((x) => [x.action, x.code]), [['new', ''], ['reject', 'idrac-cred-missing']]);
  // 말한 대로 적용된다 — 옮겨 간 장비는 같은 항목이고, 옛 주소의 새 장비는 새 항목이다
  addIdrac({ id: 't7', host: '10.1.8.31', serviceTag: 'TTAG007' }); r = apply(await analyze([row('n7', '10.1.8.31', { idrac_cred: 'ic-ops' }), row('t7', '10.1.8.32', { service_tag: 'TTAG007', idrac_cred: 'ic' })])); assert.equal(r.applied.idrac, 2); assert.deepEqual([byId('t7').host, byId('t7').serviceTag, byId('t7').username], ['https://10.1.8.32', 'TTAG007', 'root']); assert.deepEqual([byName('n7').host, byName('n7').username, byName('n7').id === 't7'], ['https://10.1.8.31', 'ops', false]);
});

test('E3 — 조회 범위 밖 항목은 다툼에도 드러나지 않는다: 두 행 모두 신규처럼 보이고 적용에서 막는다', async () => {
  wipe(); addIdrac({ id: 'h1', host: '10.1.9.1', vcenterId: 'vcB' }); const view = { fullScope: false, canView: (v) => v === 'vcA', canWrite: (v) => v === 'vcA' };
  const r = await analyze([row('h1-old', '10.1.9.1', { idrac_cred: 'ic' }), row('h1', '10.1.9.3', { idrac_cred: 'ic' })], view); assert.deepEqual(r.map((x) => [x.action, x.plan.hidden, idracCodes(x)]), [['new', true, []], ['new', true, []]]); assert.equal(apply(r).applied.blocked, 2); assert.equal(byId('h1').password, OWN);
});

/* ── EV-1 · EV-2 · EV-4(반증) ───────────────────────────────────────── */
const addOs = (name, host, over = {}) => { const r = BM.saveBmServer({ name, host, port: 22, credRef: osAcc.id, username: 'monitor', mounts: ['/'], enabled: true, vcenterId: 'vcA', collectVia: 'central', bindApproved: true, ...over }); assert.ok(r.server, JSON.stringify(r)); return r.server; };
const wipeAll = () => { wipe(); BM.applyBmServerBatch([], { removeIds: BM.listBmServersRaw().map((x) => x.id) }); }; const osAt = () => Object.fromEntries(BM.listBmServersRaw().map((x) => [x.name, x.host])); const irAt = () => Object.fromEntries(reg().map((x) => [x.name, x.host.replace('https://', '')]));
const both = (name, h, o) => row(name, h, { idrac_cred: 'ic', ...(o ? { os_host: o, os_cred: 'linux-common' } : {}) });

test('EV-1 — 후보가 갈려 거부될 행은 항목을 차지하지 않는다: 주소를 이어서 옮기는 파일은 먼저 옮길 행이 들어가고, 같은 파일을 한 번 더 올리면 끝난다(iDRAC · OS · 한쪽 등록부만 갈린 행 · 행 차례와 무관) · 엣지는 다음 판에서 풀린다', async () => {
  for (const flip of [false, true]) for (const [what, web, db] of [['iDRAC', ['10.1.20.1'], ['10.1.20.2']], ['둘 다', ['10.1.20.1', '10.1.21.1'], ['10.1.20.2', '10.1.21.2']], ['OS 만 갈림', ['10.1.20.1', '10.1.21.1'], ['', '10.1.21.2']], ['iDRAC 만 갈림', ['10.1.20.1', '10.1.21.1'], ['10.1.20.2']]]) {
    wipeAll(); for (const [n, [h, o]] of [['web-01', web], ['db-01', db]]) { if (h) addIdrac({ id: n, host: h }); if (o) addOs(n, o); }
    const os = web.length > 1; const file = [both('web-01', '10.1.20.3', os && '10.1.21.3'), both('db-01', '10.1.20.1', os && '10.1.21.1')]; if (flip) file.reverse(); const at = (rows, n) => rows.find((x) => x.name === n); const why = `${what} · ${flip}`;
    let r = await analyze(file); assert.deepEqual([at(r, 'web-01').action, at(r, 'db-01').code], ['update', 'existing-conflict'], why); assert.equal(apply(r).ok, true); assert.equal(irAt()['web-01'], '10.1.20.3', why); if (os) assert.equal(osAt()['web-01'], '10.1.21.3', why);
    r = await analyze(file); assert.deepEqual([at(r, 'web-01').action, at(r, 'db-01').code], ['unchanged', ''], why); assert.equal(apply(r).ok, true); assert.deepEqual(irAt(), { 'web-01': '10.1.20.3', 'db-01': '10.1.20.1' }, why); assert.deepEqual(osAt(), os ? { 'web-01': '10.1.21.3', 'db-01': '10.1.21.1' } : {}, why);
    assert.deepEqual((await analyze(file)).map((x) => x.action), ['unchanged', 'unchanged'], why);
  }
  // 서비스 태그가 있어도 OS 주소에는 태그 근거가 없다 — 같다
  wipeAll(); for (const [n, k] of [['web-01', 1], ['db-01', 2]]) { addIdrac({ id: `VTAG00${k}`, name: n, host: `10.1.20.${k}`, serviceTag: `VTAG00${k}` }); addOs(n, `10.1.21.${k}`); }
  let r = await analyze([{ ...both('web-01', '10.1.20.1', '10.1.21.3'), service_tag: 'VTAG001' }, { ...both('db-01', '10.1.20.2', '10.1.21.1'), service_tag: 'VTAG002' }]); assert.deepEqual(r.map((x) => [x.action, x.code]), [['update', ''], ['reject', 'existing-conflict']]);
  // 남의 태그를 잘못 적은 행 — 그 태그의 진짜 서버 행은 이미 있는 등록의 갱신이다(계정 칸이 비어도 ‘새 등록’ 이라 하지 않는다)
  wipeAll(); addIdrac({ id: 'web-01', host: '10.1.20.1', serviceTag: 'VTAG001' }); addIdrac({ id: 'db-01', host: '10.1.20.2' }); rotate('web-01');
  r = await analyze([row('db-01', '10.1.20.2', { idrac_cred: 'ic', service_tag: 'VTAG001' }), row('web-01', '10.1.20.1', { enabled: 'false' })]); assert.deepEqual(r.map((x) => [x.action, x.code]), [['reject', 'existing-conflict'], ['update', '']]); assert.deepEqual([r[1].changes, idracCodes(r[1])], [['enabled'], ['idrac-cred-kept']]);
  // 볼 수 없는 항목은 갈림에 세지 않는다 — 조회 밖 항목이 있고 없고가 다른 행의 답을 바꾸지 않는다
  const view = { fullScope: false, canView: (v) => v === 'vcA', canWrite: (v) => v === 'vcA' }; const ask = async () => (await analyze([row('web-01', '10.1.20.3', { idrac_cred: 'ic' }), row('db-01', '10.1.20.1', { idrac_cred: 'ic' })], view)).map((x) => [x.action, x.code, x.idrac, codes(x), x.changes]);
  wipeAll(); addIdrac({ id: 'web-01', host: '10.1.20.1' }); const without = await ask(); addIdrac({ id: 'db-01', host: '10.1.20.2', vcenterId: 'vcB' }); assert.deepEqual(await ask(), without);
  //   그 행은 적용에서 막힌다 — 항목을 내준 행만 들어가면 같은 이름의 등록이 둘이 된다. 함께 막고 센다(예전 — 내준 행만 새로 생겼다)
  const a = apply(await analyze([row('web-01', '10.1.20.3', { idrac_cred: 'ic' }), row('db-01', '10.1.20.1', { idrac_cred: 'ic' }), row('zz', '10.1.20.9', { idrac_cred: 'ic' })], view)); assert.deepEqual([a.applied.blocked, a.applied.idrac], [2, 1]); assert.deepEqual(reg().map((x) => [x.name, x.host]).sort(), [['db-01', 'https://10.1.20.2'], ['web-01', 'https://10.1.20.1'], ['zz', 'https://10.1.20.9']]);
  // 항목을 쓸 행이 따로 확인할 행(이 서버만의 비밀번호 · 엣지로)인데 확인하지 않았으면 내준 행도 기다린다 — 확인하면 둘 다 들어간다. 이어서 내준 행도 · 상관없는 행은 들어간다
  wipeAll(); clearDeploy(); const s = addOs('web-01', '10.1.21.1'); assert.equal(BM.putBmServerSplits([{ sid: s.id, acct: osAcc.id, login: 'monitor', password: LINE, expectAddr: addrKey('10.1.21.1', 22, 'monitor') }]).ok, true); addIdrac({ id: 'web-01', host: '10.1.20.1' });
  const move = async () => analyze([row('zz', '10.1.20.9', { idrac_cred: 'ic' }), both('n8', '10.1.20.1'), both('web-01', '10.1.20.3', '10.1.21.3'), { name: 'web-01-old', os_host: '10.1.21.1', os_cred: 'linux-common', collect_via: 'edge' }]); let w = await move(); assert.deepEqual(w.map((x) => [x.action, x.plan.gaveTo, !!x.needConfirm]), [['new', undefined, false], ['update', undefined, false], ['new', [3, 5], false], ['update', undefined, true]]);
  const p = RUN.pickRows(w); assert.deepEqual([p.go.map((x) => x.line), p.held.map((x) => x.line), p.blocked], [[2, 3], [4, 5], 0]); let q = apply(w); assert.deepEqual([q.applied.unconfirmed, q.applied.idrac, q.applied.os, q.applied.edge], [2, 2, 0, 0]); assert.deepEqual(q.unconfirmedRows.map((x) => [x.line, x.name, x.gave]), [[4, 'web-01', true], [5, 'web-01-old', undefined]]); assert.match(plain(q.unconfirmedRows[0].reason), /확인하지 않아 함께 넣지 않았습니다/); assert.notEqual(q.unconfirmedRows[1].reason, q.unconfirmedRows[0].reason); assert.deepEqual(osAt(), { 'web-01': '10.1.21.1' }); assert.deepEqual(Object.keys(irAt()).sort(), ['n8', 'zz']);
  w = await move(); q = apply(w, { confirmed: new Set([5]) }); assert.deepEqual([q.applied.unconfirmed, q.applied.edge, q.applied.os], [undefined, 1, 1]); assert.deepEqual([osAt(), irAt()], [{ 'web-01': '10.1.21.3' }, { zz: '10.1.20.9', n8: '10.1.20.1', 'web-01': '10.1.20.3' }]); assert.deepEqual(deployed().map((x) => x.name), ['web-01-old']); clearDeploy();
  const chain = [{ line: 1, action: 'new', plan: { gaveTo: [2] } }, { line: 2, action: 'new', plan: { gaveTo: [3] } }, { line: 3, action: 'update', plan: { hidden: true } }, { line: 4, action: 'update', plan: {} }, { line: 5, action: 'unchanged', plan: {} }, { line: 6, action: 'reject' }]; const c = RUN.pickRows(chain); assert.deepEqual([c.go.map((x) => x.line), c.held, c.blocked], [[4], [], 3]); delete chain[2].plan.hidden; chain[2].needConfirm = true; assert.deepEqual([RUN.pickRows(chain).held.map((x) => x.line), RUN.pickRows(chain, new Set([3])).go.map((x) => x.line)], [[1, 2, 3], [1, 2, 3, 4]]);
  // 엣지 — 옮길 수 있는 행부터 들어가고, 다음 판이 나머지를 받는다(예전에는 두 서버가 옛 주소에 남아 되풀이됐다)
  wipeAll(); await edge([]); await edge([dep('web-01', '10.1.20.1'), dep('db-01', '10.1.20.2')]); const mv = [dep('web-01', '10.1.20.3'), dep('db-01', '10.1.20.1')];
  let e = await edge(mv); assert.deepEqual([e.applied, e.rejects], [1, [{ name: 'db-01', code: 'existing-conflict' }]]); e = await edge([...mv, dep('n9', '10.1.20.9')]); assert.deepEqual([e.rejected, e.removed, irAt()], [0, 0, { 'web-01': '10.1.20.3', 'db-01': '10.1.20.1', n9: '10.1.20.9' }]); await edge([]); assert.deepEqual(reg(), []);
});

test('EV-2 — 기존 등록을 다른 행에 내주고 새 등록이 된 행은 그렇게 말한다(누가 가져가는지 · 비밀번호가 오지 않는다 · 어떻게 올릴지) · 말한 대로 하면 된다 · 거부된 행 · 다투지 않은 행은 말하지 않는다', async () => {
  const setup = () => { wipeAll(); addIdrac({ id: 'web-01', host: '10.1.22.1' }); rotate('web-01'); const s = addOs('web-01', '10.1.23.1'); assert.equal(BM.putBmServerSplits([{ sid: s.id, acct: osAcc.id, login: 'monitor', password: LINE, expectAddr: addrKey('10.1.23.1', 22, 'monitor') }]).ok, true); return s.id; };
  const web = both('web-01', '10.1.22.3', '10.1.23.3'); const db = both('db-01', '10.1.22.1', '10.1.23.1'); const Y = 'existing-yielded'; const yes = (r) => r.map((x) => codes(x).filter((c) => c === Y).length);
  let sid = setup(); let full = A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(web, db)))).rows, ctx()); let r = full.rows; assert.deepEqual(yes(r), [1, 0]); assert.equal(full.summary.warn, r.filter((x) => x.warnings.length).length);
  const t = plain(textOf(r[0], Y)); assert.match(t, /이 파일의 다른 행이 이어받습니다/); assert.match(t, /저장된 계정과 비밀번호는 이 행으로 오지 않습니다/); assert.match(t, /이 행만 먼저 올려 적용한 뒤/); assert.match(t, /\(iDRAC 3행 · OS 계정 3행\)$/); assert.ok(!/service_tag/.test(t)); assert.deepEqual(yes(await analyze([db, web])), [0, 1], '행 차례와 무관');
  //   그대로 적용하면 말한 대로 — db-01 이 그 항목과 비밀번호를 갖고 web-01 은 새 항목이다
  assert.equal(apply(r).ok, true); assert.deepEqual([byId('web-01').name, byId('web-01').password, byName('web-01').password, BM.bmServerRawOf(sid).name, BM.bmServerRawOf(sid).split.password], ['db-01', ROT, SHARED, 'db-01', LINE]);
  //   시키는 대로 — 이 행만 먼저 올리면 잃는 비밀번호를 말하고 같은 항목을 옮긴다. 그 다음 새 서버는 새 항목이다
  sid = setup(); r = await analyze([web]); assert.deepEqual([r[0].action, yes(r), idracCodes(r[0]), codes(r[0]).includes('os-split-moved')], ['update', [0], ['idrac-rotated-moved'], true]); apply(r); r = await analyze([db]); assert.deepEqual([r[0].action, r[0].idrac, r[0].os, yes(r)], ['new', 'new', 'new', [0]]); apply(r); assert.deepEqual([byId('web-01').name, byId('web-01').host, BM.bmServerRawOf(sid).name, BM.bmServerRawOf(sid).host], ['web-01', 'https://10.1.22.3', 'web-01', '10.1.23.3']);
  // 한 등록부에서만 내줬으면 그것만 · 다른 경고가 없던 행도 경고 행으로 센다
  setup(); full = A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(web, row('db-01', '10.1.22.1', { idrac_cred: 'ic' }))))).rows, { ...ctx(), rttOf: () => ({ rttMs: 1, fresh: true }) }); assert.match(textOf(full.rows[0], Y), /\(iDRAC 3행\)$/); assert.deepEqual([full.rows[0].idrac, full.rows[0].os], ['new', 'update']);
  setup(); const bare = (await P.parseOnboardFile(Buffer.from(csv(row('web-01', '10.1.22.3', { idrac_cred: 'ic' }), row('db-01', '10.1.22.1', { idrac_cred: 'ic', enabled: 'false' }))))).rows; const lone = A.analyzeOnboardRows(bare, { ...ctx(), rttOf: () => ({ rttMs: 1, fresh: true }) }); assert.ok(codes(lone.rows[0]).includes(Y)); assert.equal(lone.summary.warn, 2);
  // 서비스 태그로 찾은 행에 내줬으면 태그를 확인하라고 말한다 — 이 행만 먼저 올려도 소용이 없다
  wipeAll(); addIdrac({ id: 'web-01', host: '10.1.22.1', serviceTag: 'YTAG001' }); r = await analyze([row('web-01', '10.1.22.1', { idrac_cred: 'ic' }), row('n7', '10.1.22.7', { idrac_cred: 'ic', service_tag: 'YTAG001' })]); assert.deepEqual(yes(r), [1, 0]); const g = plain(textOf(r[0], Y)); assert.match(g, /서비스 태그로 찾았습니다/); assert.match(g, /그 행의 service_tag 를 확인하세요/); assert.match(g, /\(iDRAC 3행\)$/); assert.ok(!/먼저 올려/.test(g));
  //   계정 칸이 비었으면 새 등록이라 거부한다 — 이미 있는 서버인데 왜 새 등록인지 함께 말한다. 거부된 행에는 경고를 붙이지 않는다
  r = await analyze([row('web-01', '10.1.22.1'), row('n7', '10.1.22.7', { idrac_cred: 'ic', service_tag: 'YTAG001' })]); assert.equal(r[0].code, 'idrac-cred-required'); assert.match(plain(r[0].reason), /기존 등록은 이 파일의 3행이 씁니다\)$/); assert.deepEqual(yes(r), [0, 0]);
  setup(); r = await analyze([{ name: 'web-01', os_host: '10.1.23.3' }, { name: 'db-01', os_host: '10.1.23.1', os_cred: 'linux-common' }]); assert.equal(r[0].code, 'os-cred-empty'); assert.match(r[0].reason, /이 파일의 3행이 씁니다\)$/); assert.ok(!/이 파일의/.test((await one({ name: 'q9', os_host: '10.1.23.9' })).reason)); assert.ok(!/이 파일의/.test((await one(row('q9', '10.1.22.9'))).reason));
  r = await analyze([row('web-01', '10.1.22.3', { idrac_cred: 'ic' }), row('db-01', '10.1.22.1', { idrac_cred: 'no-such' })]); assert.deepEqual([r[0].code, yes(r)], ['existing-taken', [0, 0]]);
  r = await analyze([row('web-01', '10.1.22.3', { idrac_cred: 'ic', os_host: '10.1.23.7' }), row('db-01', '10.1.22.1', { idrac_cred: 'ic' })]); assert.deepEqual([r[0].idrac, r[0].os], ['new', 'update'], 'OS 는 이 행의 것이라 계정 칸이 비어도 된다'); setup(); BM.applyBmServerBatch([], { removeIds: BM.listBmServersRaw().map((x) => x.id) }); r = await analyze([row('web-01', '10.1.22.3', { idrac_cred: 'ic', os_host: '10.1.23.7' }), row('db-01', '10.1.22.1', { idrac_cred: 'ic' })]); assert.equal(r[0].code, 'os-cred-empty'); assert.ok(!/이 파일의/.test(r[0].reason), 'OS 를 내준 것이 아니다');
  //   두 등록부의 것을 다른 행들에 내줬으면 하나만 거부돼도 함께 거부한다(그 행 번호)
  setup(); r = await analyze([web, row('db-01', '10.1.22.1', { idrac_cred: 'ic' }), { name: 'db-02', os_host: '10.1.23.1', os_cred: 'no-such' }]); assert.deepEqual(r.map((x) => x.code), ['existing-taken', '', 'os-cred-missing']); assert.match(r[0].reason, /\(4행\)$/);
  //   볼 수 없는 항목은 다툼도 말도 없다
  assert.equal(IDR.updateServer('web-01', { vcenterId: 'vcB' }).ok, true); r = await analyze([row('web-01', '10.1.22.3', { idrac_cred: 'ic' }), row('db-01', '10.1.22.1', { idrac_cred: 'ic' })], { fullScope: false, canView: (v) => v === 'vcA', canWrite: (v) => v === 'vcA' }); assert.deepEqual(yes(r), [0, 0]); wipeAll();
});

test('EV-4 — service_tag 칸을 비운 행은 저장된 서비스 태그를 지우지 않는다(바뀐다고 말한 칸만 바뀐다 · 등록부 CSV 의 규칙과 같다) · 적은 태그는 저장한다 · 엣지도', async () => {
  wipeAll(); addIdrac({ id: 'v1', host: '10.1.24.1', serviceTag: 'WTAG001' }); addIdrac({ id: 'v2', host: '10.1.24.2', serviceTag: 'WTAG002' }); addIdrac({ id: 'v3', host: '10.1.24.3', serviceTag: 'WTAG003' }); addIdrac({ id: 'v4', host: '10.1.24.4' });
  const r = await analyze([row('v1', '10.1.24.1', { enabled: 'false' }), row('v2', '10.1.24.12', { idrac_cred: 'ic' }), row('v3', '10.1.24.3', { service_tag: 'WTAG033' }), row('v4', '10.1.24.4', { service_tag: 'WTAG004' }), row('v5', '10.1.24.5', { idrac_cred: 'ic' })]); assert.deepEqual(r.map((x) => x.changes), [['enabled'], ['idrac_host'], ['service_tag'], ['service_tag'], []]);
  assert.equal(apply(r).applied.idrac, 5); assert.deepEqual(['v1', 'v2', 'v3', 'v4', 'v5'].map((k) => byName(k).serviceTag), ['WTAG001', 'WTAG002', 'WTAG033', 'WTAG004', '']);
  // 예전 판이 이미 지운 항목 — 번호가 그 태그다(등록할 때의 태그). 태그를 적은 행이 태그로 찾은 것과 같이 본다: 근거가 이름과 같아 두 행이 한 항목을 고치고, 적용 2 로 세면서 한 서버가 등록부에 없었다. 저장된 태그가 따로 있으면 번호는 옛 값일 뿐이다
  for (const flip of [false, true]) { wipeAll(); addIdrac({ id: 'WTAG010', name: 'web-10', host: '10.1.24.10' }); const two = [row('web-10-old', '10.1.24.17', { idrac_cred: 'ic', service_tag: 'WTAG010' }), row(flip ? 'n10' : 'web-10', flip ? '10.1.24.10' : '10.1.24.13', { idrac_cred: 'ic' })]; const w = await analyze(flip ? two.reverse() : two); assert.deepEqual(w.map((x) => [x.name, x.action, codes(x).includes('existing-yielded')]).sort(), [['web-10-old', 'update', false], [two.find((x) => x.name !== 'web-10-old').name, 'new', true]].sort()); assert.equal(apply(w).ok, true); assert.deepEqual([byId('WTAG010').name, byId('WTAG010').serviceTag, reg().length], ['web-10-old', 'WTAG010', 2]); }
  wipeAll(); await edge([dep('v1', '10.1.24.1', { tag: 'WTAG001' })]); await edge([dep('v1', '10.1.24.1', { note: 'x' })]); assert.equal(byName('v1').serviceTag, 'WTAG001'); await edge([]); assert.deepEqual(reg(), []);
});

/* ── E4 ─────────────────────────────────────────────────────────────── */
test('E4 — 이름을 고친 iDRAC 을 옛 이름으로 적어 주소를 옮긴 행은 신규이되 옛 항목이 있다고 말한다(엣지로 옮기는 행도) · 다른 행이 그 항목을 쓰거나 · 태그가 있거나 · 볼 수 없는 항목이면 말하지 않는다', async () => {
  wipe(); addIdrac({ id: 'r1', name: 'web-01', host: '10.1.10.1' }); const mv = row('r1', '10.1.10.3', { idrac_cred: 'ic' });
  for (const via of ['central', 'edge']) { const r = await one({ ...mv, collect_via: via }); assert.equal(r.action, 'new'); const t = plain(textOf(r, 'idrac-id-renamed')); assert.match(t, /web-01/); assert.match(t, /10\.1\.10\.1/); assert.ok(!/https:/.test(t)); assert.match(t, /그 항목의 이름으로 올리세요/); assert.match(t, /옛 주소로 계속 수집합니다/); }
  const none = async (rows, over, why) => { const r = (await analyze(rows, over)).at(-1); assert.ok(!codes(r).includes('idrac-id-renamed'), why); return r; };
  await none([row('web-01', '10.1.10.1'), mv], {}, '다른 행이 그 항목을 쓴다'); await none([row('web-01', '10.1.10.2', { idrac_cred: 'ic' }), mv], {}, '이름으로 차지해도'); assert.equal((await none([row('r1', '10.1.10.1')], {}, '같은 주소')).action, 'update'); await none([row('r1', '10.1.10.3', { idrac_cred: 'ic', service_tag: 'RTAG001' })], {}, '태그가 있으면 번호는 태그로 찾는다'); await none([{ name: 'r1', os_host: '10.1.10.3', os_cred: 'linux-common' }], {}, 'iDRAC 을 적지 않은 행'); await none([row('r2', '10.1.10.3', { idrac_cred: 'ic' })], {}, '번호가 다르다');
  addIdrac({ id: 'om1', name: 'ome-seoul', host: '10.1.10.40', type: 'ome' }); await none([row('om1', '10.1.10.41', { idrac_cred: 'ic' })], {}, 'OME 콘솔은 서버의 iDRAC 이 아니다');
  const two = await analyze([mv, { name: 'web-01', os_host: '10.1.10.60', os_cred: 'linux-common' }]); assert.ok(codes(two[0]).includes('idrac-id-renamed'), 'OS 만 적은 행은 그 iDRAC 항목을 쓰지 않는다');
  assert.equal(IDR.updateServer('r1', { vcenterId: 'vcB' }).ok, true); const view = { fullScope: false, canView: (v) => v === 'vcA', canWrite: (v) => v === 'vcA' }; const h = await none([mv], view, '볼 권한이 없는 항목'); assert.equal(h.plan.hidden, true); assert.ok(!JSON.stringify(h.warnings).includes('web-01'));
  // 말한 대로 된다 — 새 항목이 생기고 옛 항목은 그대로다
  assert.equal(IDR.updateServer('r1', { vcenterId: 'vcA' }).ok, true); assert.equal(apply(await analyze([mv])).ok, true); assert.deepEqual([byId('r1').host, byId('r1').password], ['https://10.1.10.1', OWN]); assert.equal(byName('r1').host, 'https://10.1.10.3');
});

/* ── E5 ─────────────────────────────────────────────────────────────── */
test('E5 엣지 — 난수를 공통 계정 값으로 덮은 수와 지운 수를 적용 결과 · 상태 파일 · 인출 상태에 싣는다(값 없음) · 다음 인출이 중앙에 알린다 · 옛 판이 남긴 결과면 싣지 않는다', async () => {
  wipe(); await edge([]); await edge([dep('k1', '10.1.11.1'), dep('k2', '10.1.11.2'), dep('k3', '10.1.11.3')]); for (const k of ['k1', 'k2', 'k3']) rotate(k);
  const r = await edge([dep('k1', '10.1.11.11'), dep('k2', '10.1.11.2', { note: 'x', enabled: false }), dep('k3', '10.1.11.13', { idracCred: '' })]); assert.equal(r.ok, true); assert.deepEqual([r.idracReplaced, r.idracDropped, r.idracKept], [1, 1, 1]); assert.deepEqual(['k1', 'k2', 'k3'].map((k) => byId(k).password), [SHARED, ROT, '']);
  const file = path.join(DIR, 'bm-onboard-applied.json'); const st = JSON.parse(fs.readFileSync(file, 'utf8')); assert.deepEqual([st.result.idracReplaced, st.result.idracDropped], [1, 1]); for (const v of SECRETS) assert.ok(!fs.readFileSync(file, 'utf8').includes(v) && !JSON.stringify(r).includes(v));
  const W = await import('../src/agent/bmOnboardPull.js'); const { config } = await import('../src/config.js'); config.agent.centralUrl = 'http://127.0.0.1:1'; config.agent.centralToken = 'tok'; config.agent.name = 'edge-a'; const lines = []; const log0 = console.log; console.log = (...a) => lines.push(a.join(' '));
  try {
    const sent = async (body = null, app = null) => { let u = ''; const last = await W.pullBmOnboardNow({ fetchImpl: async (x) => { u = String(x); return body ? new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }) : { status: 503, ok: false }; }, apply: app }); return { q: new URL(u).searchParams, last }; };
    let x = await sent(); assert.deepEqual([x.q.get('irep'), x.q.get('idrop')], ['1', '1']);
    x = await sent({ ok: true, distribute: true, sig: 'a'.repeat(32), rows: [] }, async () => ({ ok: true, applied: 1, rejected: 0, removed: 0, idracReplaced: 2, idracDropped: 3 })); assert.deepEqual([x.last.idracReplaced, x.last.idracDropped], [2, 3]); assert.equal(W.bmOnboardPullStatus().last.idracReplaced, 2); assert.match(lines.join('\n'), /공통 계정 값으로 바꿈 2/); assert.match(lines.join('\n'), /비밀번호를 지움 3/);
    fs.writeFileSync(file, JSON.stringify({ ...st, result: { applied: 1, rejected: 0, removed: 0, at: 1 } })); x = await sent(); assert.deepEqual([x.q.has('irep'), x.q.has('idrop'), x.q.get('ok')], [false, false, '1'], '세지 않던 판의 결과는 0 이 아니라 모름이다');
    fs.rmSync(file); fs.mkdirSync(file); x = await sent(); assert.deepEqual([x.q.get('unread'), x.q.has('irep'), x.q.has('idrop')], ['1', false, false]); fs.rmdirSync(file);
  } finally { console.log = log0; config.agent.centralUrl = ''; config.agent.centralToken = ''; }
  wipe();
});

test('E5 중앙 기록 — 정수 · 상한만 받고, 칸이 없으면 모름(옛 엣지) · 화면 API 가 싣는다 · 결과 수는 예전 그대로', async () => {
  const rec = (idrac) => { ED.recordOnboardPull('edge-a', { applied: { ok: 1, rejected: 0, removed: 0 }, ...(idrac === undefined ? {} : { idrac }) }); return ED.onboardPullOf('edge-a'); };
  assert.deepEqual(rec({ replaced: 2, dropped: 0 }).idrac, { replaced: 2, dropped: 0 }); assert.deepEqual(rec({ replaced: 2 }).applied, { ok: 1, rejected: 0, removed: 0 }); assert.equal(rec(undefined).idrac, null);
  for (const v of [null, 'x', [], {}, { replaced: '2', dropped: 1.5 }, { replaced: -1, dropped: 100001 }]) assert.equal(rec(v).idrac, null, JSON.stringify(v)); assert.deepEqual(rec({ replaced: 3, dropped: 'x' }).idrac, { replaced: 3, dropped: null });
  const express = (await import('express')).default; const { registerBmOnboard } = await import('../src/routes/api/bmOnboard.js');
  const r = express.Router(); registerBmOnboard(r, { edgeOfFactory: async () => edgeOf, currentTargets: async () => ({ targets: [], skipped: [] }), listEdgeBmUsage: async () => [] }); const app = express(); app.use(express.json()); app.use((req, _s, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', r); _srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  assert.equal(ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: { name: 'api1', corp: 'vcA', idracHost: '10.1.12.1', idracCred: 'ic', mounts: ['/'], enabled: true } }] }, { by: 'own' }).ok, true);
  const get = async () => (await (await fetch(`http://127.0.0.1:${_srv.address().port}/api/tools/bm-usage/onboard/edge-rows`)).json()).agents.find((a) => a.agent === 'edge-a').appliedIdrac; rec({ replaced: 2, dropped: 1 }); assert.deepEqual(await get(), { replaced: 2, dropped: 1 }); rec(undefined); assert.equal(await get(), null);
});

test('E5 중앙 분석 — 엣지 배포 행의 iDRAC 주소를 옮기면, 같은 법인 · 옛 주소에 일괄 변경한 기록이 있을 때 엣지의 그 비밀번호가 바뀐다고 말한다 · 원장을 못 읽으면 모른다고 말한다 · 주소가 그대로거나 기록이 없으면 말하지 않는다', async () => {
  wipe(); clearDeploy(); const put = (name, host, corp = 'vcA', agent = 'edge-a') => assert.equal(ED.applyEdgeChanges({ upserts: [{ agent, row: { name, corp, idracHost: host, idracCred: 'ic', mounts: ['/'], enabled: true } }] }, { by: 'own' }).ok, true); put('w1', '10.1.13.1'); put('w2', '10.1.13.2'); put('w3', '10.1.13.3', 'vcB', 'edge-b'); put('w4', '10.1.13.4:8443'); put('w5', '10.1.13.5');
  const { pwDb, pwDbFile } = await import('../src/pwrotate/db.js'); assert.ok(!fs.existsSync(pwDbFile())); const q0 = await ER.rotatedIdracOf(); assert.equal(q0({ corp: 'vcA', idracHost: '10.1.13.1' }), false); assert.ok(!fs.existsSync(pwDbFile()), '묻기만 했는데 원장 DB 를 만들지 않는다');
  const db = await pwDb(); const ts = Date.now() - 86_400_000; const led = (key, ip, corp, changed, addr = null, kind = 'idrac') => db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, phase, changed_at, updated_at, addr) VALUES (?,?,?,?,?,?,?,?,?,?)', key, 'root', key, ip, corp, kind, changed ? 'verified' : 'planned', changed, ts, addr);
  led('idrac:a', 'https://10.1.13.1', 'vcA', ts); led('idrac:b', 'https://10.1.13.2', 'vcA', null); led('idrac:c', 'https://10.1.13.3', 'vcA', ts); led('idrac:d', 'https://10.1.13.4', 'vcA', ts); led('idrac:e', 'https://10.1.13.99', 'vcA', ts, `${ts}|https://10.1.13.5`); led('bm:f', '10.1.13.2', 'vcA', ts, null, 'bm-linux');
  const q = await ER.rotatedIdracOf(); const ask = (corp, idracHost) => q({ corp, idracHost }); assert.deepEqual([ask('vcA', '10.1.13.1'), ask('vcA', '10.1.13.1:443'), ask('vcB', '10.1.13.1'), ask('vcA', '10.1.13.2'), ask('vcA', '10.1.13.4:8443'), ask('vcA', '10.1.13.5'), ask('vcA', ''), ask('', '10.1.13.1')], [true, true, false, false, false, true, false, false], '다른 법인 · 아직 바꾸지 않은 예정 · OS 의 기록 · 다른 포트는 근거가 아니다 · 새 예정이 주소를 덮었어도 바꾼 곳을 안다');
  const over = { edgeIdracRotated: q }; const mv = (name, host, o = {}) => row(name, host, { idrac_cred: 'ic', collect_via: 'edge', ...o });
  const r = await one(mv('w1', '10.1.13.21'), over); assert.deepEqual(idracCodes(r), ['idrac-edge-rotated-moved']); const t = plain(textOf(r, 'idrac-edge-rotated-moved')); assert.match(t, /엣지에 저장된/); assert.match(t, /공통 계정의 값으로 바꿉니다/); assert.notEqual(A.WARN['idrac-edge-rotated-moved'], A.WARN['idrac-rotated-moved-edge']);
  for (const [o, why] of [[mv('w1', '10.1.13.1:443', { enabled: 'false' }), '같은 접속처'], [mv('w2', '10.1.13.22'), '기록 없음'], [mv('w9', '10.1.13.29'), '배포 목록에 없던 행'], [mv('w3', '10.1.13.23', { corp: 'PL-WAW' }), '다른 법인의 같은 주소'], [{ name: 'w1', os_host: '10.1.13.61', os_cred: 'linux-common', collect_via: 'edge' }, 'iDRAC 을 적지 않은 행']]) assert.deepEqual(idracCodes(await one(o, over)), [], why);
  assert.deepEqual(idracCodes(await one(mv('w1', '10.1.13.21'), { ...over, edgeOf: () => ({ agent: 'edge-b', online: true }) })), [], '다른 엣지로 가는 행 — 그 엣지에는 그 값이 없다');
  // 중앙 등록부의 난수가 이미 말한 행에는 겹쳐 말하지 않는다
  addIdrac({ id: 'w1', host: '10.1.13.1' }); rotate('w1'); assert.deepEqual(idracCodes(await one(mv('w1', '10.1.13.21'), over)), ['idrac-rotated-moved-edge']); wipe();
  const warn0 = console.warn; console.warn = () => {}; let bad; try { bad = await ER.rotatedIdracOf({ list: async () => { throw new Error('locked'); } }); } finally { console.warn = warn0; } assert.equal(bad({ corp: 'vcA', idracHost: '10.1.13.1' }), null); assert.equal(bad({ corp: 'vcA', idracHost: '' }), false);
  const u = await one(mv('w1', '10.1.13.21'), { edgeIdracRotated: bad }); assert.deepEqual(idracCodes(u), ['idrac-edge-rotated-unknown']); assert.match(plain(textOf(u, 'idrac-edge-rotated-unknown')), /모릅니다/); assert.deepEqual(idracCodes(await one(mv('w1', '10.1.13.1', { enabled: 'false' }), { edgeIdracRotated: bad })), []);
  // 라우트가 이 판정을 실제로 싣는다
  const call = async (rows) => (await (await fetch(`http://127.0.0.1:${_srv.address().port}/api/tools/bm-usage/onboard/analyze`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fileName: 'o.csv', data: Buffer.from(csv(...rows)).toString('base64') }) })).json()).rows; assert.deepEqual(idracCodes((await call([mv('w1', '10.1.13.21')]))[0]), ['idrac-edge-rotated-moved']);
  addIdrac({ id: 'b9', host: '10.1.4.1' }); assert.equal((await call([row('b9', '10.1.4.1', { collect_via: 'edge' })]))[0].action, 'update', '그 엣지가 올린 등록부에 있는 장비(위 E1b 시험의 목록)'); assert.equal((await call([row('b9', '10.1.4.77', { collect_via: 'edge' })]))[0].code, 'edge-idrac-cred');
});
