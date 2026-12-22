// 랙 실장도 — 2026-12-22 71회차 W 축(화면 · 시험) R71W-1~4 · 8~10 의 서버 쪽 회귀. R71W-5 · 6 은 web rackR71Wfix1222 · R71W-7 은 rackR71fix1222(R71S-4 와 같은 결함).
//   R71W-1(7b r3 부터 · 낮음~보통): os_cred 를 비우고 os_key=password 만 적은 행이 '비밀번호는 서버 설정에서 입력 · 저장된 참조를 잇지 않습니다' 라고 하면서 앞 공통 계정(과 그 비밀번호)을 새 주소에 묶었다.
//   R71M-3(메인이 고치다 찾음 · 7b 부터): 법인만 바꾸고 os_cred 를 비운 행이 앞 법인 전용 공통 계정을 그대로 썼다 — 이름을 적으면 거부하고 서버 설정 저장도 거부하는 일이다.
//   R71W-2(70회차 R70M-3 이 만든 것): 법인을 옮기는 행이 그 법인의 같은 주소 서버와 겹쳐도 말없이 한 법인에 같은 주소 둘을 만들었다.
//   R71W-3: 이 서버만 따로 바꾼 iDRAC 비밀번호를 엣지로 옮길 때 말하지 않았다(엣지는 자기 공통 계정 값으로 등록하고, 중앙의 맞는 값은 반영 뒤 지워진다).
//   R71W-4 · R71M-4(7b): 엣지 포탈에서 iDRAC 만 있는 서버는 '변화 없음' 이면서 'central → edge' · OS 서버는 collect_via 를 비우면 올릴 때마다 '갱신' 이었다.
//   R71W-8(R70L-3 의 덜 고침): 엣지에서 손으로 지운 서버를 다시 만든 적용이 끝 기록 앞에서 끊기면, 뒤에 배포에서 빼도 남는데 '반영됨' 이라고 보고했다.
//   R71W-10(7b): 분류 · 용도를 적은 행은 값이 같아도, 태그가 없어 쓰지 않아도 늘 '갱신 · tags' 였다.
//   R71W-9(시험 공백): '적용 중' 기록에 이미 있던 항목을 넣지 않는다 · 잃은 시각을 새로 적지 않는다 · 보관 중인 iDRAC 사본도 사용처다 · 엣지 화면의 '남은 등록' 은 지금 있는 것만.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackr71w-'));
process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; process.env.AUTH_ENABLED = 'false'; delete process.env.CENTRAL_URL;
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const VAULT = await import(`${S}/security/secretVault.js`); VAULT.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`); const EA = await import(`${S}/bmusage/onboard/edgeApply.js`); const ED = await import(`${S}/bmusage/onboard/edgeDeploy.js`);
const KS = await import(`${S}/bmusage/onboard/keyStore.js`); const REFS = await import(`${S}/bmusage/onboard/refs.js`); const HOLD = await import(`${S}/bmusage/onboard/moveHold.js`);
const BM = await import(`${S}/bmstor/registry.js`); const IDR = await import(`${S}/idrac/registry.js`); const FT = await import(`${S}/insights/fleetTags.js`);
const D = await RUN.defaultOnboardDeps();
const acct = (name, kind, password, corp = '') => { const r = KS.saveAccount({ name, kind, corp, username: `u-${name}`, password }, { by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; };
const CORPS = [{ id: 'vcC', name: 'KR-CENTRAL' }, { id: 'vcF', name: 'KR-FAB' }, { id: 'vcE', name: 'KR-EDGE' }];
const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note,class,purposes,role,switch_port'.split(',');
/** CSV 한 판 분석 → (거부가 아니면) 적용. 돌려주는 것은 행들. */
async function csv(rows, { owner = true, isEdge = false, dry = false, tweak = () => {}, ...o } = {}) {
  const { ctx, unread } = RUN.buildOnboardCtx({ D, corps: CORPS, isEdge, myCorps: isEdge ? ['vcC', 'vcE'] : [], canView: () => true, canWrite: () => true, fullScope: true, ownerTier: owner, rttOf: () => ({ rttMs: 10, fresh: true }),
    edgeOf: (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : null), tagTarget: (t) => ({ vcenterId: 'vcC', common: false, purposeKey: String(t), clearPair: `vcC|${t}` }), ...o });
  assert.deepEqual(unread, []); tweak(ctx);
  const a = await RUN.analyzeUpload(Buffer.from([HDR.join(','), ...rows.map((r) => HDR.map((k) => r[k] ?? '').join(','))].join('\r\n')), { ctx }); assert.equal(a.ok, true, a.reason);
  if (!dry) { const r = RUN.applyOnboard(a.rows, { D, by: 't', isEdge }); assert.equal(r.ok, true, JSON.stringify(r)); }
  return a.rows;
}
const codes = (r) => r.warnings.map((w) => w.code); const textOf = (r, code) => r.warnings.find((w) => w.code === code)?.text || '';
const C = { corp: 'KR-CENTRAL', collect_via: 'central' }; const F = { ...C, corp: 'KR-FAB' };
const osAt = (name) => BM.listBmServersRaw().find((x) => x.name === name); const idrAt = (name) => IDR.loadRegistry().find((x) => x.name === name);
const APPLIED = path.join(tmp, 'bm-onboard-applied.json');
const wipe = () => { for (const x of BM.listBmServersRaw()) BM.removeBmServer(x.id); IDR.removeServersBatch(IDR.loadRegistry().map((x) => x.id)); for (const f of [APPLIED, path.join(tmp, 'bm-onboard-edge.json'), path.join(tmp, HOLD.HOLD_FILE_NAME)]) fs.rmSync(f, { force: true }); HOLD._resetMoveHoldForTest(); ED._resetEdgeDeployForTest(); };
acct('osA', 'os', 'PW-A'); acct('idA', 'idrac', 'PW-I');

test('R71W-1 os_cred 를 비우고 os_key 만 적은 행 — 이어지는 공통 계정이 새 접속처로 간다고 말한다(적용 결과와 같다)', async () => {
  await csv([{ ...C, name: 's1', os_host: '10.1.1.1', os_cred: 'osA' }]); const sent = () => { const a = REFS.resolveOsAuth(osAt('s1')); return [osAt('s1').host, osAt('s1').port, a.accountName, a.password]; };
  const [same] = await csv([{ ...C, name: 's1', os_host: '10.1.1.1', os_key: 'password' }]);
  assert.deepEqual(codes(same).sort(), ['needs-owner', 'os-acc-kept']); assert.match(textOf(same, 'os-acc-kept'), /지금 쓰는 공통 계정을 그대로 씁니다.*\(‘osA’\)$/); assert.deepEqual(sent(), ['10.1.1.1', 22, 'osA', 'PW-A']);
  for (const [cell, want] of [[{ os_host: '10.1.1.9' }, ['10.1.1.9', 22]], [{ os_host: '10.1.1.9', os_port: '2222' }, ['10.1.1.9', 2222]]]) {   // 포트만 바뀌어도 새 접속처다
    const [r] = await csv([{ ...C, name: 's1', os_key: 'password', ...cell }]);
    assert.deepEqual(codes(r).sort(), ['needs-owner', 'os-acc-moved'], JSON.stringify(cell)); assert.match(textOf(r, 'os-acc-moved'), /그 계정의 비밀번호가 새 접속처로 갑니다.*‘개별:계정명’.*\(‘osA’\)$/); assert.deepEqual(sent(), [...want, 'osA', 'PW-A']);
  }
  // 둘 다 비우면 '그대로 둡니다' 만 · 계정을 적으면 이어진 것이 아니다
  assert.deepEqual(codes((await csv([{ ...C, name: 's1', os_host: '10.1.1.9', os_port: '2222' }], { dry: true }))[0]), ['os-cred-kept']);
  assert.deepEqual(codes((await csv([{ ...C, name: 's1', os_host: '10.1.1.1', os_cred: 'osA', os_key: 'password' }], { dry: true }))[0]).filter((c) => /^os-acc/.test(c)), []);
  // 소유자가 아니면 이름을 말하지 않는다(지금 묶음을 바꾸지 않는 행만 여기까지 온다) · 주소를 옮기는 행은 예전처럼 거부
  const [scoped] = await csv([{ ...C, name: 's1', os_host: '10.1.1.9', os_port: '2222', os_key: 'password', enabled: 'false' }], { owner: false });
  assert.equal(scoped.action, 'update'); assert.ok(textOf(scoped, 'os-acc-kept')); assert.doesNotMatch(JSON.stringify(scoped.warnings), /osA/);
  assert.equal((await csv([{ ...C, name: 's1', os_host: '10.1.1.7', os_key: 'password' }], { owner: false }))[0].code, 'bind-owner-only');
  // 이을 공통 계정이 없거나(개별 비밀번호) 그 계정에 비밀번호가 없으면 예전 문구가 맞다
  assert.equal(BM.saveBmServer({ name: 's2', host: '10.1.2.1', username: 'root', password: 'OWN', mounts: ['/'], vcenterId: 'vcC' }).ok, true);
  assert.deepEqual(codes((await csv([{ ...C, name: 's2', os_host: '10.1.2.1', os_key: 'password' }], { dry: true }))[0]), []);
  assert.deepEqual(codes((await csv([{ ...C, name: 's2', os_host: '10.1.2.9', os_key: 'password' }], { dry: true }))[0]).sort(), ['address-moved', 'os-password-later']);
  const [noPw] = await csv([{ ...C, name: 's1', os_host: '10.1.1.1', os_key: 'password' }], { dry: true, tweak: (ctx) => { const o = ctx.accountById; ctx.accountById = (id) => ({ ...o(id), hasPassword: false }); } });
  assert.deepEqual(codes(noPw).sort(), ['needs-owner', 'os-acc-moved', 'os-password-later']);
  wipe();
});

test('R71M-3 법인만 바꾸고 os_cred 를 비운 행 — 앞 법인 전용 공통 계정을 새 법인 서버에 남기지 않는다(전 법인 공용은 그대로)', async () => {
  acct('osC', 'os', 'PW-C', 'vcC'); await csv([{ ...C, name: 'c1', os_host: '10.2.1.1', os_cred: 'osC' }, { ...C, name: 'c2', os_host: '10.2.1.2', os_cred: 'osA' }]);
  for (const o of [{}, { os_key: 'password' }, { os_cred: 'osC' }]) { const [r] = await csv([{ ...F, name: 'c1', os_host: '10.2.1.1', ...o }]); assert.deepEqual([r.action, r.code], ['reject', 'cred-other-corp'], JSON.stringify(o)); }
  assert.match((await csv([{ ...F, name: 'c1', os_host: '10.2.1.1' }]))[0].reason, /os_cred 가 비어 지금 쓰는 공통 계정을 잇는데, 그 계정은 앞 법인 것입니다/); assert.equal(osAt('c1').vcenterId, 'vcC');
  const [ok] = await csv([{ ...F, name: 'c2', os_host: '10.2.1.2' }]); assert.deepEqual([ok.action, ok.changes], ['update', ['corp']]); assert.equal(osAt('c2').vcenterId, 'vcF');
  assert.equal((await csv([{ ...F, name: 'c1', os_host: '10.2.1.1', os_cred: 'osA' }]))[0].action, 'update');   // 쓸 수 있는 계정을 적으면 옮긴다
  // 이미 어긋나 있던 것(법인이 그대로인 갱신)은 이 행이 만든 문제가 아니다 — 서버 설정 저장과 같은 규칙
  assert.equal(KS.saveAccount({ id: KS.accountByName('os', 'osA').id, name: 'osA', kind: 'os', corp: 'vcC', username: 'u-osA', password: 'PW-A' }, { by: 't' }).ok, true);
  assert.equal((await csv([{ ...F, name: 'c2', os_host: '10.2.1.2', enabled: 'false' }]))[0].action, 'update');
  assert.equal(KS.saveAccount({ id: KS.accountByName('os', 'osA').id, name: 'osA', kind: 'os', corp: '', username: 'u-osA', password: 'PW-A' }, { by: 't' }).ok, true); wipe();
});

test('R71W-2 법인을 옮기는 행 — 옮겨 갈 법인에 같은 주소의 서버가 있으면 거부한다(iDRAC · OS 각각) · 겹치지 않으면 옮긴다', async () => {
  await csv([{ ...C, name: 'm1', idrac_host: '10.9.0.1', idrac_cred: 'idA' }, { ...C, name: 'm2', os_host: '10.9.0.2', os_cred: 'osA' }, { ...C, name: 'm3', idrac_host: '10.9.0.3', idrac_cred: 'idA', os_host: '10.9.0.4', os_cred: 'osA' }]);
  await csv([{ ...F, name: 'f1', idrac_host: '10.9.0.1', idrac_cred: 'idA' }, { ...F, name: 'f2', os_host: '10.9.0.2', os_cred: 'osA' }]);
  for (const [row, what, who] of [[{ ...F, name: 'm1', idrac_host: '10.9.0.1' }, 'iDRAC', 'f1'], [{ ...F, name: 'm2', os_host: '10.9.0.2' }, 'OS', 'f2']]) {
    const [r] = await csv([row]); assert.deepEqual([r.action, r.code], ['reject', 'existing-conflict']); assert.match(r.reason, new RegExp(`옮겨 갈 법인에 같은 ${what} 주소의 서버 ‘${who}’`));
  }
  assert.deepEqual([idrAt('m1').vcenterId, osAt('m2').vcenterId], ['vcC', 'vcC']);
  assert.equal(IDR.addServer({ id: 'e3', name: 'e3', host: 'https://10.9.0.3', username: 'root', password: 'x', vcenterId: 'vcE' }).ok, true);   // 셋째 법인의 같은 주소는 다른 서버다(사설 주소)
  assert.deepEqual((await csv([{ ...F, name: 'm3', idrac_host: '10.9.0.3', os_host: '10.9.0.4' }]))[0].changes, ['corp']); assert.equal(idrAt('m3').vcenterId, 'vcF');
  // 다른 포트는 다른 서비스다 · 이미 한 법인에 둘이던 것(손으로 만든 것)의 갱신은 막지 않는다 · 귀속 없던 서버에 법인을 정할 때도 본다
  assert.equal((await csv([{ ...F, name: 'm2', os_host: '10.9.0.2', os_port: '2222', os_cred: 'osA' }]))[0].action, 'update');
  assert.equal(IDR.addServer({ id: 'twin', name: 'twin', host: 'https://10.9.0.1', username: 'root', password: 'x', vcenterId: 'vcF' }).ok, true); assert.notEqual((await csv([{ ...F, name: 'f1', idrac_host: '10.9.0.1', enabled: 'false' }]))[0].action, 'reject');
  assert.equal(IDR.addServer({ id: 'nocorp', name: 'nocorp', host: 'https://10.9.0.1', username: 'root', password: 'x' }).ok, true); assert.equal((await csv([{ ...F, name: 'nocorp', idrac_host: '10.9.0.1' }]))[0].code, 'existing-conflict');
  wipe();
});

test('R71W-3 이 서버만 따로 바꾼 iDRAC 비밀번호를 엣지로 옮기면 말한다 — 사본 그대로거나 소유자가 아니면 말하지 않는다', async () => {
  const E = { corp: 'KR-EDGE', idrac_cred: 'idA' }; const at = (n) => ({ name: n, idrac_host: `10.3.0.${n.slice(1)}` });
  await csv([1, 2].map((i) => ({ ...E, ...at(`x${i}`), collect_via: 'central' }))); assert.equal(IDR.updateServer(idrAt('x1').id, { password: 'ROTATED' }).ok, true);
  const rows = [1, 2].map((i) => ({ ...E, ...at(`x${i}`), collect_via: 'edge' }));
  const r = await csv(rows, { dry: true }); assert.deepEqual(r.map((x) => [x.action, codes(x).includes('edge-cred-own')]), [['update', true], ['update', false]]); assert.match(textOf(r[0], 'edge-cred-own'), /공통 계정과 다릅니다.*장비와 맞지 않을 수 있습니다/);
  assert.doesNotMatch(JSON.stringify(await csv(rows, { dry: true, owner: false })), /edge-cred-own|따로 바꾼/);
  assert.deepEqual(codes((await csv([{ ...E, name: 'x9', idrac_host: '10.3.0.9', collect_via: 'edge' }], { dry: true }))[0]).filter((c) => c === 'edge-cred-own'), []);
  // 이미 승인된 배포 행은 소유자가 아니어도 다시 올릴 수 있다 — 그 서버를 중앙에 손으로 다시 등록해 비밀번호가 달라도, 다르다는 것은 소유자 등급에만 말한다
  await csv([rows[0]]); assert.equal(IDR.addServer({ id: 'x1', name: 'x1', host: 'https://10.3.0.1', username: 'u-idA', password: 'HAND', vcenterId: 'vcE' }).ok, true);
  assert.deepEqual((await Promise.all([true, false].map((owner) => csv([rows[0]], { dry: true, owner })))).map(([x]) => [x.action, codes(x).includes('edge-cred-own')]), [['update', true], ['update', false]]);
  // 관찰: 배포 행에 OS 가 없으면 메모는 엣지도 쓰지 않는다 — 말한다(OS 가 있으면 쓴다)
  assert.match(textOf((await csv([{ ...rows[1], note: '메모' }], { dry: true }))[0], 'cells-unused'), /: note$/);
  assert.equal(textOf((await csv([{ ...rows[1], os_host: '10.3.1.2', os_cred: 'osA', note: '메모' }], { dry: true }))[0], 'cells-unused'), '');
  await csv([{ ...rows[1], os_host: '10.3.1.2', os_cred: 'osA' }]); assert.equal(textOf((await csv([{ ...rows[1], note: '메모' }], { dry: true }))[0], 'cells-unused'), '', 'OS 는 지금 배포 행에서 잇는다');
  wipe();
});

test('R71W-4 · R71M-4 엣지 포탈에 같은 CSV 를 다시 올리면 변화 없음 — collect_via 가 비었든 auto · edge 든', async () => {
  const rows = (via) => [{ corp: 'KR-CENTRAL', collect_via: via, name: 'e1', idrac_host: '10.4.0.1', idrac_cred: 'idA' }, { corp: 'KR-CENTRAL', collect_via: via, name: 'e2', os_host: '10.4.0.2', os_cred: 'osA', mounts: '/' }];
  await csv(rows(''), { isEdge: true }); assert.equal(osAt('e2').collectVia, 'edge');
  for (const via of ['', 'auto', 'edge']) for (const r of await csv(rows(via), { isEdge: true })) assert.deepEqual([r.name, r.action, r.changes, codes(r).filter((c) => c !== 'via-default')], [r.name, 'unchanged', [], []], via);
  // 중앙에서는 예전대로 — 경로가 바뀌면 말하고, 적은 값(auto)이 저장값과 다르면 갱신이다
  const [c] = await csv([{ ...C, name: 'e2', os_host: '10.4.0.2' }], { dry: true }); assert.ok(codes(c).includes('via-moved')); assert.ok(c.changes.includes('collect_via'));
  assert.deepEqual((await csv([{ corp: 'KR-CENTRAL', collect_via: 'auto', name: 'e2', os_host: '10.4.0.2' }], { dry: true }))[0].changes, ['collect_via']); wipe();
});

test('R71W-10 분류 · 용도 · 역할은 지금 값과 다를 때만 바뀌는 칸이다', async () => {
  const [app, app2] = [...D.PROF.APP_IDS]; const [role, role2] = [...D.CAT.ROLES]; const T = { ...C, name: 't1', idrac_host: '10.5.0.1', idrac_cred: 'idA' };
  await csv([{ ...T, class: 'exclude' }]); assert.deepEqual([(await csv([{ ...T, class: 'exclude' }]))[0]].map((r) => [r.action, r.changes, codes(r)]), [['unchanged', [], ['purpose-no-tag']]], '태그가 없으면 쓰지 않는다');
  const G = { ...T, service_tag: 'TAG1' }; const go = async (o) => { const [r] = await csv([{ ...G, ...o }]); return [r.action, r.changes]; }; const none = ['unchanged', []]; const tags = ['update', ['tags']];
  assert.deepEqual(await go({}), ['update', ['service_tag']]);
  assert.deepEqual([await go({ class: 'baremetal' }), await go({ class: 'baremetal' }), await go({ class: 'virtualization' }), await go({})], [tags, none, tags, none]);
  assert.deepEqual([await go({ purposes: `${app};${app2}` }), await go({ purposes: `${app2};${app}` }), await go({ purposes: app }), await go({ purposes: `${app};${app}` }), await go({ purposes: app2 })], [tags, none, tags, none, tags]);
  assert.deepEqual([await go({ role }), await go({ role }), await go({ role: role2 }), await go({ role: role2, purposes: app2, class: 'virtualization' })], [tags, none, tags, none]);
  // 읽기는 쌍 행이 먼저다 — 쌍 행의 값과 견준다
  assert.equal(FT.setFleetPurpose('vcC|TAG1', { apps: [app], role }, { by: 't', knownApps: [app], knownRoles: [role] }).ok, true); assert.deepEqual(await go({ purposes: app2, role: role2 }), tags); assert.deepEqual(await go({ purposes: app2, role: role2 }), none);
  // 용도를 적용하지 않는 행(대상을 못 찾음)은 바뀌는 칸도 아니다
  for (const o of [{}, { class: 'virtualization' }]) assert.deepEqual((await csv([{ ...G, ...o, purposes: app }], { tagTarget: () => null }))[0].changes, []);
  // 엣지 배포 행은 지금 배포 행과 견준다
  const E = { corp: 'KR-EDGE', collect_via: 'edge', name: 'g1', service_tag: 'TAG2', idrac_host: '10.5.0.2', idrac_cred: 'idA', class: 'exclude' }; await csv([E]);
  assert.deepEqual((await csv([E]))[0].changes, []); assert.deepEqual((await csv([{ ...E, class: 'baremetal' }]))[0].changes.sort(), ['edge-row', 'tags']);
  // 분류 파일을 못 읽었으면 '바뀌지 않는다' 고 하지 않는다
  const f = path.join(tmp, 'fleet-tags.json'); const keep = fs.readFileSync(f); fs.rmSync(f); fs.mkdirSync(f);
  try { assert.deepEqual((await csv([{ ...G, class: 'virtualization' }], { dry: true }))[0].changes, ['tags']); } finally { fs.rmdirSync(f); fs.writeFileSync(f, keep); }
  wipe();
});

/* ── 엣지 적용 ── */
const row = (name, i, o = {}) => ({ name, corp: 'vcE', serviceTag: `T-${name}`, idracHost: `https://10.90.1.${i}`, idracCred: 'idA', osHost: `10.90.2.${i}`, osPort: 22, osCred: 'osA', osKey: 'password', mounts: ['/'], enabled: true, bindOk: true, ...o });
const deploy = (rows, pending = []) => EA.applyEdgeDeployment(rows, { sig: ED.sigOf(rows), D, corps: CORPS, myCorps: ['vcE'], pending, now: Date.now() });
const names = () => [BM.listBmServersRaw().map((x) => x.name).sort(), IDR.loadRegistry().map((x) => x.name).sort()];
/** 상태 파일의 from 번째 쓰기부터 실패(1 = '적용 중' · 2 = 끝 기록). */
const failFrom = async (from, fn) => { const o = fs.renameSync; let n = 0; fs.renameSync = (a, b) => { if (String(b) === APPLIED && (n += 1) >= from) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return o(a, b); }; try { return await fn(); } finally { fs.renameSync = o; } };
const handRemove = (n) => { BM.removeBmServer(osAt(n).id); IDR.removeServersBatch([idrAt(n).id]); };

test('R71W-8 엣지에서 손으로 지운 서버를 다시 만든 적용이 끝 기록 앞에서 끊겨도 — 배포에서 빼면 지운다(반영됨이 사실이다)', async () => {
  await deploy([row('n1', 1), row('n2', 2)]); handRemove('n1');
  const cut = await failFrom(2, () => deploy([row('n1', 1, { note: 'v2' }), row('n2', 2)])); assert.equal(cut.ok, false); assert.deepEqual(names(), [['n1', 'n2'], ['n1', 'n2']]);
  const last = [row('n2', 2)]; const r = await deploy(last); assert.deepEqual([r.ok, r.removed], [true, 2]); assert.deepEqual(names(), [['n2'], ['n2']]); assert.equal(EA.readAppliedState().state.sig, ED.sigOf(last)); wipe();
});

test('R71W-8 엣지에서 이름 · 주소를 바꾼 옛 항목은 사람 것으로 두고, 같은 이름으로 다시 만든 항목을 지운다(끝까지 간 적용과 같다)', async () => {
  for (const cut of [false, true]) {
    await deploy([row('n1', 1), row('n2', 2)]); const old = osAt('n1').id;
    assert.equal(BM.saveBmServer({ ...osAt('n1'), name: 'kept', host: '10.90.9.1' }).ok, true); assert.equal(IDR.updateServer(idrAt('n1').id, { name: 'kept', host: 'https://10.90.9.2', serviceTag: 'T-kept' }).ok, true);
    await failFrom(cut ? 2 : 99, () => deploy([row('n1', 1, { note: 'v2' }), row('n2', 2)])); assert.deepEqual(names()[0], ['kept', 'n1', 'n2']); assert.notEqual(osAt('n1').id, old);
    await deploy([row('n2', 2)]); assert.deepEqual(names(), [['kept', 'n2'], ['kept', 'n2']], `끊김 ${cut}`); wipe();
  }
});

test("R71W-9 '적용 중' 기록에는 새로 만들 이름만 — 이미 있던(사람이 만든) 등록은 끝 기록이 실패한 뒤 배포에서 빼도 남는다", async () => {
  assert.equal(BM.saveBmServer({ name: 'm1', host: '10.90.2.1', port: 22, username: 'hand', password: 'H', vcenterId: 'vcE', mounts: ['/'] }).ok, true); assert.equal(IDR.addServer({ id: 'm1', name: 'm1', host: 'https://10.90.1.1', username: 'hand', password: 'H', vcenterId: 'vcE', serviceTag: 'T-m1' }).ok, true);
  assert.equal((await failFrom(2, () => deploy([row('m1', 1), row('n2', 2)]))).ok, false); assert.deepEqual(JSON.parse(fs.readFileSync(APPLIED, 'utf8')).busy, { os: ['n2'], idrac: ['n2'] });
  const r = await deploy([row('n2', 2)]); assert.deepEqual([r.ok, r.removed], [true, 0]); assert.deepEqual(names(), [['m1', 'n2'], ['m1', 'n2']]);
  // 새로 만든 쪽은 같은 끊김 뒤에도 지운다(반대쪽 확인)
  assert.equal((await deploy([])).removed, 2); assert.deepEqual(names(), [['m1'], ['m1']]); wipe();
});

test('R71W-9 만든 목록을 잃은 시각은 처음 것 그대로 — 새 배포 판이 와도 보류 시한(7일)이 늘지 않는다', async () => {
  await deploy([row('h1', 1), row('h2', 2)]); const since = Date.now() - EA.LOST_HOLD_MS + 60_000;
  fs.writeFileSync(APPLIED, JSON.stringify({ sig: '', lost: true, lostSince: since, at: since, created: {} }));
  const r = await deploy([row('h2', 2)], ['h1']); assert.equal(r.lost, true); const st = JSON.parse(fs.readFileSync(APPLIED, 'utf8')); assert.deepEqual([st.lost, st.lostSince], [true, since]); wipe();
});

test("R71W-9 엣지 화면의 '남은 등록' 은 지금 등록부에 있는 것만 · 보관 중인 iDRAC 사본이 있으면 공통 계정을 지우지 않는다", async () => {
  assert.equal(IDR.addServer({ id: 'g1', name: 'g1', host: 'https://10.90.1.7', username: 'root', password: 'x', vcenterId: 'vcE' }).ok, true); const since = Date.now() - 1000;
  fs.writeFileSync(APPLIED, JSON.stringify({ sig: 'x', at: since, created: {}, stuck: [{ part: 'idrac', id: 'g1', since }, { part: 'idrac', id: 'gone', since }, { part: 'os', id: 'gone', since }], result: { applied: 0, rejected: 0, removed: 0, at: since } }));
  assert.deepEqual(EA.edgeAppliedSummary().left, [{ name: 'g1', corp: 'vcE', part: 'idrac' }]); wipe();
  const id = acct('idH', 'idrac', 'PW-H'); const X = { corp: 'KR-EDGE', name: 'x1', idrac_host: '10.6.0.1', idrac_cred: 'idH' };
  await csv([{ ...X, collect_via: 'central' }]); await csv([{ ...X, collect_via: 'edge' }]); assert.deepEqual([names()[1], HOLD.holdSummary().map((h) => h.name)], [[], ['x1']]);
  const r = REFS.deleteAccountIfUnused(id); assert.equal(r.ok, false, JSON.stringify(r)); assert.ok(KS.accountById(id)); wipe(); assert.equal(REFS.deleteAccountIfUnused(id).ok, true);
});
