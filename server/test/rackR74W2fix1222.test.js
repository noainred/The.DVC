// 랙 실장도 — 2026-12-22 74회차 W 축 둘째 묶음: 엣지 이동을 취소해 저절로 되살린 서버의 결과 · 되살리기 판정의 시험 공백.
//   R74W-5(73회차가 '화면이 말한다' 고 한 것은 손으로 되살릴 때만이었다): 배포에서 빼면 엣지가 반영한 뒤 저절로 되살리는데, '이미 등록되어 넣지 않음 · 같은 이름의 다른 서버가 있음 ·
//      다시 승인해야 접속' 이 콘솔에만 있었다 → 감사 로그(이름과 함께)와 엣지 배포 목록 응답(`restored` — 조회 범위 안)에 남긴다.
//   R74M-4: 같은 주소라도 다른 엣지가 맡는 등록은 다른 장비다(사설 주소는 법인끼리 겹친다).   R74W-7: restorePlan · moveHold · missing 의 시험 공백.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr74w2', { edge: 'Edge-A' });
const { S, ED, BM, IDR, HOLD, fleet, run, close, targets, addI, addB, osOf, idracOf, acct, hold, up, giveBack } = G;
const { planRestore } = await import(`${S}/bmusage/onboard/restorePlan.js`);
const plan = (list, e) => planRestore(list, [e].flat(), { addrOf: (s) => String(s.host).replace(/^https?:\/\//, '') });

process.env.CENTRAL_TOKEN = 'shared-central-token-1234567890abcdef';
const { issueAgentToken } = await import(`${S}/central/agentTokens.js`); const { centralRouter } = await import(`${S}/routes/central.js`); const { registerBmOnboard } = await import(`${S}/routes/api/bmOnboard.js`);
const { listAudit } = await import(`${S}/audit.js`); const express = (await import('express')).default;
const USERS = { full: { username: 'full', role: 'admin', scope: null }, cadm: { username: 'cadm', role: 'admin', scope: { vcenters: ['vcC'] } }, dadm: { username: 'dadm', role: 'admin', scope: { vcenters: ['vcD'] } } };
const app = express(); app.use(express.json()); app.use('/api/central', centralRouter); const api = express.Router(); registerBmOnboard(api, {});
app.use((req, _r, next) => { req.user = USERS[req.headers['x-u']] || null; next(); }); app.use('/api', api); const srv = http.createServer(app);
const port = await new Promise((r) => { srv.listen(0, '127.0.0.1', () => r(srv.address().port)); }); after(() => { srv.close(); G.done(); });
const token = issueAgentToken('Edge-A').token;
/** 엣지 인출(실제 중앙 라우트 · 개별 토큰) — 지금 판을 남김없이 받았다고 알린다. */
const pull = async () => { const q = new URLSearchParams({ agent: 'edge-a', applied: ED.sigOf(ED.edgeRowsFor('edge-a')), ok: '1', rm: '0', rej: '0' }); const r = await fetch(`http://127.0.0.1:${port}/api/central/bm-onboard?${q}`, { headers: { 'x-central-token': token, 'x-agent-name': 'Edge-A' } }); assert.equal(r.status, 200); };
const rows = async (u) => (await (await fetch(`http://127.0.0.1:${port}/api/tools/bm-usage/onboard/edge-rows`, { headers: { 'x-u': u } })).json());
const audits = () => { const l = listAudit({ limit: 100, q: 'held-settle' }); return (l.items || l.entries || l.rows || l).filter((x) => x.action === 'bm-usage.onboard.held-settle'); };
acct('ci', 'idrac', 'root', 'P1-common'); acct('co', 'os', 'mon', 'O1-common');
/** 중앙에 등록 → 엣지로 옮김 → 배포에서 뺌. after = 그 사이 하는 일. */
const back = async (n, k, between = async () => {}) => {
  await up(`${n},vcC,https://10.95.${k}.1,ci,TAGA${k}A,10.95.${k}.2,,co,central`); await up(`${n},vcE,https://10.95.${k}.1,ci,TAGA${k}A,10.95.${k}.2,,co,edge`); await between();
  ED.applyEdgeChanges({ removes: [{ agent: 'edge-a', name: n }] }, { by: 't' });
};
const twin = (n, k) => () => up(`${n},vcC,https://10.95.${k}.8,ci,TAGB${k}B,10.95.${k}.9,,co,central`);

test('R74W-5 이동을 취소해 저절로 되살린 서버 — 이름 · 겹침 · 넣지 않음을 감사 로그와 배포 목록 응답이 말한다(조회 범위 안에서만)', async () => {
  await pull(); assert.deepEqual((await rows('full')).restored, []); assert.equal(audits().length, 0, '한 일이 없으면 남기지 않는다');
  await back('au1', 1, twin('au1', 1)); await pull();
  const one = (await rows('full')).restored; assert.deepEqual(one.map((x) => [x.name, x.agent, x.os, x.idrac, x.skipped, x.twins]), [['au1', 'edge-a', 1, 1, 0, 1]]); assert.ok(Date.now() - one[0].at < 60_000); assert.equal('corps' in one[0], false); assert.doesNotMatch(JSON.stringify(one), /10\.95|common/);
  // 이미 다시 등록해 둔 서버 — 넣지 않고 보관만 지운다. 그것도 말한다
  await back('au2', 2, async () => { addI('TAGA2A', '10.95.2.1', { name: 'au2', serviceTag: 'TAGA2A' }); addB('au2', '10.95.2.2'); }); await pull();
  assert.deepEqual((await rows('full')).restored.map((x) => [x.name, x.os + x.idrac, x.skipped]), [['au2', 0, 2], ['au1', 2, 0]], '새것부터');
  assert.deepEqual((await rows('cadm')).restored.length, 2); assert.deepEqual((await rows('dadm')).restored, [], '다른 법인 관리자에게는 없다');
  const a = audits(); assert.equal(a.length, 2); const by = Object.fromEntries(a.map((x) => [x.target, x])); assert.match(by.au1.detail, /1대 되살림.*이름이 같은 다른 서버/); assert.match(by.au2.detail, /넣지 않은 등록 2건/); assert.match(by.au1.user, /^edge:Edge-A$/i);
  assert.deepEqual([JSON.parse(by.au1.before), JSON.parse(by.au1.after)], [{ held: ['au1'] }, { held: [], registered: { au1: { os: true, idrac: true, sameName: true } } }]); assert.deepEqual(JSON.parse(by.au2.after).registered, { au2: { os: false, idrac: false } }); assert.doesNotMatch(JSON.stringify(a), /10\.95|common/, '주소 · 비밀 없음');
  await pull(); assert.equal(audits().length, 2, '같은 인출이 되풀이되어도 한 번만');
});

test('R74W-5 계층 지정으로 접속하던 서버는 다시 승인해야 한다고 서버마다 말한다 — 등록 번호가 바뀌어 되살아나도', () => {
  const approve = (k) => { const r = BM.setBmServerInherit(k.slice(3), { on: true, clearOwn: true, by: 't' }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(BM.inheritActive(osOf(k)), true); };
  const a = addB('as1', '10.96.5.1'); const b = addB('as2', '10.96.5.2'); approve(a); approve(b); const e = osOf(b); hold('as1', { os: a }); hold('as2', { os: b });
  assert.equal(BM.restoreServersRaw([{ ...e, name: 'as-taker', host: '10.96.5.3', vcenterId: 'vcD', inherit: undefined }]).ok, true);   // 그 사이 다른 서버가 as2 의 번호를 쓴다
  const r = HOLD.settleHold('Edge-A', { appliedSig: ED.sigOf(ED.edgeRowsFor('edge-a')), rejected: 0 }, { ED, IDR, BM });
  assert.equal(r.restored, 2); assert.match(HOLD.settleText(r), /다시 승인해야 접속하는 서버 2대/); const now = BM.listBmServersRaw().find((x) => x.name === 'as2'); assert.notEqual(now.id, e.id); assert.equal(BM.inheritActive(now), false);
  assert.deepEqual(HOLD.recentRestored().slice(0, 2).map((x) => [x.name, x.os, x.inheritAsleep, x.corps[0]]).sort(), [['as1', 1, 1, 'vcC'], ['as2', 1, 1, 'vcC']]);
});

test('R74M-4 같은 주소라도 다른 엣지가 맡는 등록은 다른 장비다 — 중앙이 바꾼 비밀번호를 거기에 적지 않는다', async () => {
  const h = '10.62.9.1'; const a = addI('NEAR9', h, { serviceTag: '' }); const same = addI('NEAR9B', h, { serviceTag: '' }); const far = addI('FAR9', h, { vcenterId: 'vcE', serviceTag: '' }); fleet.set(h, { root: 'OLD-1' });
  const op = await run('far-9', [a]); assert.equal((await targets(op)).get(a).state, 'changed'); const now = fleet.get(h).root; assert.deepEqual([a, same, far].map((k) => idracOf(k).password === now), [true, true, false]); await close(op);
});

/* ── R74W-7 시험 공백: 되살리기 판정 ── */
test('되살리기 — 스캔 등록(이름 = 주소)은 포트 · 경로가 붙어도 이름이 아니다 · 다른 법인의 같은 이름은 겹침이 아니다 · 함께 되살리는 항목도 서로의 태그를 본다', () => {
  const e = (vc, h) => ({ id: '10.0.0.5', name: '10.0.0.5', host: h, vcenterId: vc }); for (const h of ['https://10.0.0.5', 'https://10.0.0.5:8443', 'https://10.0.0.5/redfish']) assert.equal(plan([e('b', h)], e('a', h)).add.length, 1, h);
  const r = plan([{ id: 'T1', name: 'db', host: 'h1', serviceTag: 'TAGX1', vcenterId: 'b' }], { id: 'T2', name: 'db', host: 'h2', serviceTag: 'TAGX2', vcenterId: 'a' }); assert.equal(r.add.length, 1); assert.deepEqual(r.twins, []);
  const a = { id: '1', name: 'n1', host: 'h1', vcenterId: 'a' }; const b = { id: '2', name: 'n1', host: 'h2', vcenterId: 'a' }; const tg = new Map([[a, 'TAGY1'], [b, 'TAGY2']]);
  const two = planRestore([], [a, b], { addrOf: (s) => s.host, tagOf: (x) => tg.get(x) || '' }); assert.deepEqual([two.add.length, two.same.length], [2, 0]);
});

test('되살리기 — 서버 하나(OS + iDRAC)의 겹침은 한 대로 센다 · 자동 되살리기의 콘솔 글도 겹침을 말한다', async () => {
  await back('tw1', 11, twin('tw1', 11)); ED.settlePending('Edge-A', ED.sigOf(ED.edgeRowsFor('edge-a'))); const r = giveBack('tw1'); assert.deepEqual([r.ok, r.os, r.idrac, r.twins, 'each' in r], [true, 1, 1, 1, false], JSON.stringify(r));
  await back('tw2', 12, twin('tw2', 12)); const sig = ED.sigOf(ED.edgeRowsFor('edge-a')); ED.settlePending('Edge-A', sig); const s = HOLD.settleHold('Edge-A', { appliedSig: sig, rejected: 0 }, { ED, BM, IDR }); assert.deepEqual([s.restored, s.twins], [1, 1], JSON.stringify(s)); assert.match(HOLD.settleText(s), /이름이 같은 다른 서버/);
});

test('되살리기 — OS 등록의 짝: 같은 법인 같은 이름의 iDRAC 전부의 태그를 알 때만 다른 서버라고 한다', () => {
  const one = (n, k, regs) => { const a = addB(n, `10.97.${k}.1`); const i = addI(`${n}A`, `10.97.${k}.101`, { name: n, serviceTag: `HTAG${k}A` }); hold(n, { os: a, idrac: i }); addB(n, `10.97.${k}.2`); regs.forEach((o, x) => { addI(`${n}R${x}`, `10.97.${k}.20${x}`, { ...o, name: `${n}-t${x}` }); IDR.updateServer(`${n}R${x}`, { name: n }); }); return giveBack(n); };
  assert.equal(one('hh1', 1, [{ serviceTag: 'HTAGZZ1' }, {}]).os, 0, '짝 하나의 태그를 모르면 다른 서버라고 말하지 못한다'); assert.equal(one('hh2', 2, [{ serviceTag: 'HTAG2A2' }, { serviceTag: 'HTAG2B' }]).os, 1);
  assert.equal(one('hh3', 3, [{ serviceTag: 'HTAG3Z', vcenterId: 'vcD' }]).os, 0, '다른 법인의 같은 이름 iDRAC 은 짝이 아니다');
});

test('누락 점검 — 이름은 대소문자를 가리지 않는다 · 대상에서 빠진 서버의 OS 등록을 따로 떠 있는 등록이라고 하지 않는다', async () => {
  const M = await import(`${S}/bmusage/onboard/missing.js`); assert.equal(M.fleetNames([{ name: 'DB9', vcenterId: 'vcC' }])('db9', 'vcC'), true); assert.equal(M.fleetNames([{ name: 'db9', vcenterId: 'vcC' }])('DB9', 'vcC'), true);
  const m = M.missingCheck({ targets: [], skipped: [{ name: 'sk1', vcenterId: 'vcC', reason: 'corp-off' }], osRegistry: [{ name: 'sk1', vcenterId: 'vcC', id: 'o1', enabled: true, host: '10.0.0.9' }] }).rows; assert.deepEqual(m.filter((x) => x.name === 'sk1').map((x) => x.bucket), ['none']);
});

test('R75W-1 되살린 서버가 많아도 감사 로그에 이름이 모두 있다 — 20대씩 나눠 남긴다', async () => {
  const names = Array.from({ length: 25 }, (_, i) => `many-${i + 1}`); names.forEach((n, i) => { const k = addB(n, `10.97.1.${i + 1}`); if (i === 3) assert.equal(BM.setBmServerInherit(k.slice(3), { on: true, clearOwn: true, by: 't' }).ok, true); hold(n, { os: k }); }); addB('many-25', '10.97.2.1'); const before = audits().length; await pull();
  const a = audits().slice(0, audits().length - before); assert.equal(a.length, 2); assert.deepEqual(a.flatMap((x) => x.target.split(', ')).sort(), [...names].sort()); assert.deepEqual(a.map((x) => / · (\d+~\d+번째\(모두 25대\))$/.exec(x.detail)?.[1]).sort(), ['1~20번째(모두 25대)', '21~25번째(모두 25대)']);
  const reg = Object.assign({}, ...a.map((x) => JSON.parse(x.after).registered)); assert.deepEqual([reg['many-25'], reg['many-4'], reg['many-5']], [{ os: false, idrac: false }, { os: true, idrac: false, reapprove: true }, { os: true, idrac: false }], '이미 등록되어 넣지 않은 서버 · 다시 승인해야 접속하는 서버');
});
