import './_isolateConfig.js';
// v3.125.0(iDRAC 법인 전환 5-2 — 전환 절차 가 · docs/design/corp-federation-idrac): 넘겨주기 한 번 → 엣지 저장 회신 → 엣지 첫 스캔 성공 → 중앙 비밀번호 삭제 · 법인 관리 표지 · 되돌림.
//   엣지 쪽은 다른 프로세스(다른 CONFIG_DIR)로 실제 보내기 함수를 돌려 진짜 라우트와 맞물린다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.env.CENTRAL_TOKEN = 'shared-central-token-3125';
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
let H; let C; let S; let R; let config; let srv; let base; let TOKEN; let TOKEN2; let audit;
const edgeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge3125-'));
const PW = 'S3cret-dell-3125'; const ILO = 'S3cret-ilo-3125';

before(async () => {
  ({ config } = await import('../src/config.js'));
  H = await import('../src/central/idracHandover.js'); C = await import('../src/central/idracCorp.js'); S = await import('../src/idrac/scanRanges.js'); R = await import('../src/central/edgeIdracRanges.js');
  audit = await import('../src/audit.js');
  const auth = await import('../src/auth/auth.js');
  auth.createUser({ username: 'sadm3125', role: 'admin', name: 'S', scope: { vcenters: ['vc-a'] } }, { trusted: true });
  const express = (await import('express')).default;
  const { centralRouter } = await import('../src/routes/central.js'); const { adminRouter } = await import('../src/routes/admin.js');
  const app = express(); app.use(express.json({ limit: '1mb' })); app.use('/api/central', centralRouter);
  app.use((req, _r, n) => { const u = req.headers['x-u']; req.user = u === 'demo' ? { username: 'demo', role: 'admin', scope: null, demoGuest: true } : u === 'scoped' ? { username: 'sadm3125', role: 'admin', scope: { vcenters: ['vc-a'] } } : { username: 'full', role: 'admin', scope: null }; n(); });
  app.use('/api/admin', adminRouter);
  srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${srv.address().port}`;
  const T = await import('../src/central/agentTokens.js'); TOKEN = T.issueAgentToken('edge-pl').token; TOKEN2 = T.issueAgentToken('edge-us').token;
});
after(() => { srv?.close(); try { fs.rmSync(edgeDir, { recursive: true, force: true }); } catch { /* 정리 실패가 시험을 실패시키지 않는다 */ } });

const req = async (url, method, body, headers = {}) => { const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const central = (p, body, token = TOKEN) => req(`/api/central/${p}`, 'POST', body, { 'X-Central-Token': token });
const admin = (p, method, body, u = 'full') => req(`/api/admin${p}`, method, body, { 'x-u': u });
let gen = Date.now();
const report = (items, token = TOKEN, o = {}) => central('idrac-range-report', { v: 1, gen: gen = Math.max(Date.now(), gen + 1), handover: 1, ver: '3.125.0', intervalMs: 3_600_000, items, ...o }, token);
const wipe = () => { fs.rmSync(path.join(config.configDir, 'idrac-scan-ranges.json'), { force: true }); fs.rmSync(path.join(config.configDir, 'edge-idrac-ranges.json'), { force: true }); R._resetEdgeIdracRangesForTest(); S.listScanRanges(); };
const add = (o = {}) => S.saveScanRanges({ datacenterId: 'dc-pl', service: 'ERP', ranges: ['10.94.20.0/24'], username: 'root', password: PW, iloUsername: 'Administrator', iloPassword: ILO, agent: 'edge-pl', ...o }).id;
const start = async (id) => { const p = await admin('/idrac-edge-ranges/convert', 'POST', { ids: [id], dryRun: true }); assert.equal(p.body.plan.length, 1, JSON.stringify(p.body)); return admin('/idrac-edge-ranges/convert', 'POST', { ids: [id], expect: { [id]: p.body.plan[0].agent } }); };
const row = async (id) => (await admin('/idrac-edge-ranges', 'GET')).body.rows.find((r) => r.central?.id === id);
/** 엣지 프로세스 — 실제 pushIdracRangesNow 를 부른다. after = 보내기 전에 돌릴 코드. */
const edge = (code = '', token = TOKEN) => new Promise((ok, no) => {
  execFile(process.execPath, ['--input-type=module', '-e', `const P=await import(${JSON.stringify(`${SRC}/agent/idracRangePush.js`)});const S=await import(${JSON.stringify(`${SRC}/idrac/scanRanges.js`)});${code};const r=await P.pushIdracRangesNow();console.log('@@'+JSON.stringify({r,list:S.listScanRanges(),raw:S.listScanRanges().map((e)=>S.getScanRangeRaw(e.id))}));process.exit(0)`],
    { env: { ...process.env, CONFIG_DIR: edgeDir, CENTRAL_URL: base, CENTRAL_TOKEN: token, AGENT_NAME: 'edge-pl', NODE_TEST_CONTEXT: '' }, timeout: 60_000 },
    (e, so, se) => { const l = so.split('\n').find((x) => x.startsWith('@@')); if (!l) return no(new Error(`${e?.message || ''}\n${so}\n${se}`)); return ok({ ...JSON.parse(l.slice(2)), log: so.split('\n').filter((x) => !x.startsWith('@@')).join('\n') + se }); });
});

test('전 과정 — 실제 엣지 프로세스가 한 번 넘겨받아 저장 · 회신하고, 첫 스캔 성공이 올라오면 중앙 비밀번호를 지운다', async () => {
  wipe(); const id = add();
  assert.equal((await edge()).r.ok, true);
  assert.deepEqual([(await row(id)).state, (await row(id)).convertible], ['target', true]);
  const p = await admin('/idrac-edge-ranges/convert', 'POST', { ids: [id], dryRun: true });
  assert.deepEqual([p.body.plan[0].agent, p.body.totals, p.body.started.length], ['edge-pl', { accounts: 2, passwords: 2 }, 0]);
  assert.equal(S.getScanRangeRaw(id).handover, undefined, '미리 보기는 아무것도 바꾸지 않는다');
  assert.equal((await admin('/idrac-edge-ranges/convert', 'POST', { ids: [id] })).body.code, 'need-preview');
  assert.equal((await start(id)).body.started.length, 1);
  assert.deepEqual([(await row(id)).state, (await row(id)).handover.phase], ['switching', 'queued']);
  assert.equal(S.enabledScanRanges().length, 1, '넘겨주는 동안 중앙 스캔은 그대로');
  const e1 = await edge();
  assert.deepEqual([e1.r.handover.saved, e1.r.handover.replied, e1.list.length, e1.list[0].id, e1.raw[0].password, e1.raw[0].ilo.password, e1.list[0].agent], [1, true, 1, id, PW, ILO, '']);
  assert.ok(!e1.log.includes(PW) && !e1.log.includes(ILO) && !JSON.stringify(e1.r).includes(PW), '계정 값은 로그 · 상태에 없다');
  assert.ok(!fs.readFileSync(path.join(edgeDir, 'audit.ndjson'), 'utf8').includes(PW));
  assert.equal((await row(id)).handover.phase, 'saved');
  assert.equal(S.getScanRangeRaw(id).password, PW, '첫 스캔 전에는 지우지 않는다');
  const e2 = await edge();   // 스캔 전 — 요약에는 올라오지만 아직 완료가 아니다 · 다시 넘겨주지 않는다
  assert.equal(e2.r.handover, undefined); assert.equal(S.getScanRangeRaw(id).managedBy, undefined);
  const run = (o) => edge(`S.recordScanRangeRun(${JSON.stringify(id)},${JSON.stringify({ scanned: 254, error: null, ...o })})`); const { reqId } = S.getScanRangeRaw(id).handover;
  await run({ found: 12, authFailed: 0 }); assert.equal(S.getScanRangeRaw(id).managedBy, undefined, '넘겨받기 전에 시작한 스캔');
  await run({ found: 0, authFailed: 3, handedReq: reqId });
  assert.match((await row(id)).handover.reason, /엣지 스캔 인증 실패 3대/); assert.equal(S.getScanRangeRaw(id).password, PW);
  await run({ found: 12, authFailed: 0, handedReq: reqId });
  const raw = S.getScanRangeRaw(id);
  assert.deepEqual([raw.managedBy, raw.corpAgent, raw.corpRangeId, raw.username, raw.password, raw.ilo, raw.handover], ['corp', 'edge-pl', id, '', '', { username: '', password: '' }, undefined]);
  for (const f of fs.readdirSync(config.configDir)) if (fs.statSync(path.join(config.configDir, f)).isFile()) { const t = fs.readFileSync(path.join(config.configDir, f), 'utf8'); assert.ok(!t.includes(PW) && !t.includes(ILO), `${f} 에 비밀번호가 남음`); }
  assert.equal(S.enabledScanRanges().length, 0); assert.equal(S.scanEntryReady(raw), false);
  const r = await row(id); assert.deepEqual([r.state, r.edge.length, r.central.managedBy, r.central.passwords], ['corp', 1, 'corp', 0]);
  const acts = audit.listAudit({ limit: 200 }); const text = JSON.stringify(acts);
  for (const a of ['전환 시작', '엣지 저장함', '전환 완료']) assert.ok(text.includes(a), a);
  assert.ok(!text.includes(PW));
});

test('법인 관리 뒤 — 중앙 수정 · 삭제 · 라벨 · 스캔을 막고, 엣지 요약을 따라가며, 되돌리면 계정을 다시 넣어야 스캔한다', async () => {
  const id = S.listScanRanges()[0].id;
  for (const r of [S.saveScanRanges({ id, datacenterId: 'dc-pl', password: 'x' }), S.removeScanRanges(id), S.setScanRangeLabel(id, 'L', { datacenterId: 'dc-pl' })]) assert.deepEqual([r.ok, r.status, r.code], [false, 409, 'corp-locked']);
  assert.equal((await admin('/idrac/scan-ranges', 'PUT', { id, datacenterId: 'dc-pl', ranges: ['1.1.1.1'] })).status, 409);
  await edge(`S.saveScanRanges({id:${JSON.stringify(id)},datacenterId:'x',service:'ERP2',ranges:['10.94.20.0/24','10.94.21.0/24'],password:'n'})`);
  let e = S.listScanRanges()[0];
  assert.deepEqual([e.service, e.ranges, e.datacenterId, e.lastRun.found, e.lastRun.fromEdge], ['ERP2', ['10.94.20.0/24', '10.94.21.0/24'], 'dc-pl', 12, true], '법인(귀속)은 중앙 값 그대로');
  const mt = fs.statSync(path.join(config.configDir, 'idrac-scan-ranges.json')).mtimeMs; await edge(); assert.equal(fs.statSync(path.join(config.configDir, 'idrac-scan-ranges.json')).mtimeMs, mt, '같으면 쓰지 않는다');
  await report([], TOKEN); assert.deepEqual([(await row(id)).flags, S.listScanRanges()[0].ranges.length], [['corp-not-listed'], 2], '요약에서 빠져도 지우지 않는다');
  assert.equal((await admin('/idrac-edge-ranges/revert', 'POST', { id }, 'demo')).status, 403); assert.equal((await admin('/idrac-edge-ranges/revert', 'POST', { id }, 'scoped')).status, 403);
  assert.equal((await admin('/idrac-edge-ranges/revert', 'POST', { id })).status, 200);
  assert.equal((await admin('/idrac-edge-ranges/revert', 'POST', { id })).body.code, 'not-corp');
  e = S.getScanRangeRaw(id); assert.deepEqual([e.managedBy, e.corpAgent, e.password, S.scanEntryReady(e)], [undefined, undefined, '', false]);
  assert.equal(S.saveScanRanges({ id, datacenterId: 'dc-pl', username: 'root', password: 'new' }).ok, true); assert.equal(S.enabledScanRanges().length, 1);
});

test('넘겨주기는 한 번 · 그 엣지에게만 — 응답을 잃어도 다시 보내지 않고, 시한이 지나면 실패로 보이며 비밀번호는 그대로', async () => {
  wipe(); const id = add(); await report([]); await start(id);
  assert.equal((await report([], TOKEN2)).body.handover, undefined, '다른 엣지');
  assert.equal((await central('idrac-range-report?agent=edge-pl', { gen: gen = Math.max(Date.now(), gen + 1), handover: 1, items: [] }, process.env.CENTRAL_TOKEN)).body.handover, undefined, '공유 토큰');
  assert.equal((await report([], TOKEN, { handover: 0 })).body.handover, undefined, '넘겨받기를 모르는 판');
  await report([]);   // handover:0 뒤 다시 아는 판
  const h = S.getScanRangeRaw(id).handover; assert.equal(h.state, 'sent');
  assert.equal((await report([])).body.handover, undefined, '두 번째는 없다');
  const now = Date.now();
  assert.equal(H.handoverPhase(h, now).phase, 'sent'); assert.equal(H.handoverPhase(h, h.sentAt + H.HANDOVER_REPLY_MS + 1).phase, 'failed');
  assert.equal(H.handoverPhase({ state: 'queued', at: 0 }, H.HANDOVER_QUEUE_MS + 1).phase, 'failed');
  assert.deepEqual(C.takeHandovers('edge-pl', now + H.HANDOVER_QUEUE_MS * 2), []);
  assert.equal(S.getScanRangeRaw(id).password, PW);
  const again = C.currentRangeCompare(h.sentAt + H.HANDOVER_REPLY_MS + 1).rows.find((r) => r.central.id === id);
  assert.deepEqual([again.state, again.handover.active, again.convertible], ['target', false, true], '실패 뒤에는 다시 시작할 수 있다');
});

test('회신 — 다른 엣지 · 공유 토큰 · 모르는 번호는 무시 · 거절은 사유와 함께 실패 · 저장 회신 뒤 중앙에서 고치면 취소', async () => {
  wipe(); const id = add(); await report([]); await start(id); await report([]);
  const { reqId } = S.getScanRangeRaw(id).handover; const ok1 = { reqId, ok: true, edgeId: id };
  assert.equal((await central('idrac-range-handover-result?agent=edge-pl', { results: [ok1] }, process.env.CENTRAL_TOKEN)).status, 403);
  assert.deepEqual((await central('idrac-range-handover-result', { results: [ok1] }, TOKEN2)).body, { ok: true, accepted: 0, ignored: 1 });
  assert.equal((await central('idrac-range-handover-result', { results: [{ ...ok1, reqId: 'x' }, null, 5] })).body.ignored, 3);
  assert.equal((await central('idrac-range-handover-result', { results: [ok1] })).body.accepted, 1);
  assert.equal((await central('idrac-range-handover-result', { results: [{ reqId, ok: false, reason: 'x' }] })).body.ignored, 1, '이미 받은 회신은 뒤집지 않는다');
  assert.equal(S.saveScanRanges({ id, datacenterId: 'dc-pl', service: 'x' }).ok, true);
  assert.match(S.getScanRangeRaw(id).handover.reason, /중앙에서 이 대역을 고쳐/); assert.equal(S.getScanRangeRaw(id).password, PW);
  await report([{ id, service: 'x', ranges: ['10.94.20.0/24'], enabled: true, holds: 1, last: { at: Date.now() + 5, req: reqId, state: 'ok', found: 3, authFailed: 0 } }]);
  assert.equal(S.getScanRangeRaw(id).managedBy, undefined, '취소된 전환은 스캔이 성공해도 마치지 않는다');
  await start(id); await report([]); const h2 = S.getScanRangeRaw(id).handover;
  await central('idrac-range-handover-result', { results: [{ reqId: h2.reqId, ok: false, reason: '디스크 가득' }] });
  assert.match((await row(id)).handover.reason, /엣지가 저장하지 못했습니다 — 디스크 가득/);
});

test('첫 스캔 판정 — 모름은 통과가 아니다', () => {
  const entry = { ranges: ['10.0.0.0/24'], handover: { state: 'saved', reqId: 'R' } }; const L = (l, o = {}) => H.judgeFirstScan(entry, { ranges: ['10.0.0.1-254'], enabled: true, holds: 1, last: { at: 200, req: 'R', state: 'ok', found: 5, authFailed: 0, ...l }, ...o });
  assert.equal(L().ok, true);
  for (const [n, r] of Object.entries({ 없음: H.judgeFirstScan(entry, null), 이전스캔: L({ req: 'old' }), 번호없음: L({ req: undefined }), 기록없음: H.judgeFirstScan(entry, { ranges: ['10.0.0.0/24'], enabled: true, holds: 1, last: null }), 대역다름: L({}, { ranges: ['10.0.0.0/25'] }), 잘림: L({}, { rangesTruncated: true }), 꺼짐: L({}, { enabled: false }), 계정없음: L({}, { holds: undefined }),
    인증: L({ authFailed: 1 }), 건너뜀: L({ authSkipped: 2 }), 로그인만: L({ state: 'auth', found: 0 }), 중지: L({ state: 'stopped' }), 실패: L({ state: 'fail' }), 수모름: L({ found: null }), 인증수모름: L({ authFailed: null }), 영대: L({ found: 0 }) })) assert.equal(r.ok, false, n);
  assert.equal(H.judgeFirstScan({ ...entry, handover: { ...entry.handover, wasEmpty: true } }, { ranges: ['10.0.0.0/24'], enabled: true, holds: 1, last: { at: 200, req: 'R', state: 'ok', found: 0, authFailed: 0 } }).ok, true, '전환 전부터 중앙이 0대로 알던 대역');
  assert.equal(H.judgeFirstScan({ ranges: ['10.0.0.0/24'], handover: { state: 'saved' } }, { ranges: ['10.0.0.0/24'], enabled: true, holds: 1, last: { at: 1, state: 'ok', found: 1, authFailed: 0 } }).ok, false, '번호가 양쪽 다 없는 것은 같은 것이 아니다');
  assert.equal(H.knownEmpty({ found: 0 }), true); for (const x of [null, { found: 3 }, { found: null }, ...['authFailed', 'authSkipped', 'noCreds', 'error', 'pending', 'stopped', 'held'].map((k) => ({ found: 0, [k]: 1 }))]) assert.equal(H.knownEmpty(x), false, JSON.stringify(x));
  assert.match(L({}, { rangesTruncated: true }).why, /잘려/);
  assert.match(H.handoverView({ ...entry, handover: { ...entry.handover, deadline: 1 } }, { ranges: ['10.0.0.0/24'], enabled: true, holds: 1, last: { at: 200, req: 'R', state: 'ok', found: 1, authFailed: 3 } }, 500).reason, /확인되지 않았습니다\(엣지 스캔 인증 실패 3대\)/);
  assert.deepEqual([H.firstScanDeadlineMs(null), H.firstScanDeadlineMs(0), H.firstScanDeadlineMs(600_000), H.firstScanDeadlineMs(6 * 3_600_000)], [86_400_000, 86_400_000, 3_600_000, 12 * 3_600_000]);
});

test('전환 막힘 — 판이 낮음 · 요약 없음 · 다른 법인 · 일부 겹침 · 꺼짐 · 계정 없음 · 중앙 직접 · 엣지 바뀜', async () => {
  wipe(); const id = add(); const conv = async (x = id) => (await admin('/idrac-edge-ranges/convert', 'POST', { ids: [x], dryRun: true })).body.skipped[0]?.reason;
  assert.match(await conv(), /엣지 업그레이드 필요/);
  await report([], TOKEN, { handover: 0, ver: '3.124.0' }); assert.match(await conv(), /넘겨받기를 모르는 판입니다\(3\.124\.0\)/);
  await report([{ id: 'e', ranges: ['10.94.20.0/25'] }]); assert.match(await conv(), /일부만 겹치는/);
  await report([]); assert.equal(await conv(), undefined);
  const off = add({ service: 'off', ranges: ['10.95.0.1'], enabled: false }); assert.match(await conv(off), /꺼진 대역/);
  const no = add({ service: 'nocred', ranges: ['10.95.0.2'], password: '', iloPassword: '' }); assert.match(await conv(no), /넘겨줄 계정/);
  const direct = add({ service: 'direct', ranges: ['10.95.0.3'], agent: '' }); assert.ok(await conv(direct));
  assert.match((await admin('/idrac-edge-ranges/convert', 'POST', { ids: [id], expect: { [id]: 'other' } })).body.skipped[0].reason, /담당 엣지가 바뀌었습니다/);
  assert.equal((await admin('/idrac-edge-ranges/convert', 'POST', { ids: [id], dryRun: true }, 'demo')).status, 403);
  const D = await import('../src/central/edgeVcDefaults.js'); assert.ok(D);
  const r = R.compareIdracRanges({ central: S.listScanRanges(), edges: R.listEdgeIdracRanges(), now: Date.now(), edgeCorp: new Map([['edge-pl', new Set(['dc-us'])]]) });
  assert.match(r.rows.find((x) => x.central.id === id).convertBlock, /법인이 대역의 법인과 다릅니다/);
});

test('엣지 저장 — 법인 것은 덮지 않고 빈 종류만 채운다 · 중앙이 넣은 사본은 새 값으로 바꾸되 이번에 안 온 계정은 지우지 않는다', () => {
  wipe(); const h = { reqId: 'q1', id: 'c1', datacenterId: 'dc', service: 's', ranges: ['10.1.0.0/24'], mode: 'merge', username: 'root', password: 'central', iloUsername: 'Administrator', iloPassword: 'ilo-c' }; const G = S.getScanRangeRaw;
  const own = add({ ranges: ['10.1.0.1-254'], agent: '', password: 'corp-own', iloUsername: '', iloPassword: '' });
  const a = S.saveHandedRange(h); assert.deepEqual([a.ok, a.edgeId, a.existing, a.filled, S.listScanRanges().length], [true, own, true, 1, 1]);
  assert.deepEqual([G(own).password, G(own).ilo, G(own).handed], ['corp-own', { username: 'Administrator', password: 'ilo-c' }, { req: 'q1', from: 'c1', kinds: ['dell', 'ilo'] }], '중앙이 지울 iLO 계정이 엣지에 남는다');
  const w = { ...h, id: 'c2', ranges: ['10.2.0.0/24'], password: 'WRONG' };
  assert.deepEqual([S.saveHandedRange(w).existing, G('c2').password, G('c2').handed.copy], [false, 'WRONG', true]); S.recordScanRangeRun('c2', { scanned: 1, found: 0, authFailed: 1 });
  assert.equal(S.saveHandedRange({ ...w, reqId: 'q2', password: 'FIXED', iloUsername: '', iloPassword: '', service: '' }).ok, true); let e = G('c2');
  assert.deepEqual([e.password, e.ilo.password, e.service, e.lastRun, e.handed.req], ['FIXED', 'ilo-c', 's', null, 'q2'], '되돌린 뒤 Dell 만 다시 넣어 전환해도 엣지에만 남은 iLO 계정은 산다');
  S.saveHandedRange({ ...w, reqId: 'q3', password: 'FIXED', iloUsername: '', iloPassword: '', ranges: ['10.2.0.0/23'] }); e = G('c2'); assert.deepEqual([e.ranges, e.password, S.listScanRanges().find((x) => x.id === 'c2').iloHasPassword], [['10.2.0.0/23'], 'FIXED', false], '대역이 달라지면 옛 iLO 비밀번호를 새 주소로 보내지 않는다');
  const b = { ...w, id: 'c3', ranges: ['10.2.0.0/23'], username: 'other', password: 'B' };
  S.saveHandedRange({ ...b, ids: ['c1', 'c2', 'c3'] }); assert.deepEqual([G('c3').password, G('c2').password], ['B', 'FIXED'], '중앙이 같은 주소를 두 항목으로 두었으면 두 항목 그대로');
  assert.equal(S.saveHandedRange({ ...b, id: 'c4', ids: ['c1', 'c2', 'c4'] }).edgeId, 'c4'); assert.deepEqual([G('c3'), !!G('c2')], [null, true], '중앙에서 없어진 번호의 사본은 치운다 · 살아 있는 번호의 것은 둔다'); S.removeScanRanges('c4');
  S.saveHandedRange({ ...b, id: 'c4' }); assert.equal(!!G('c2'), true, '번호 목록을 모르면 아무것도 치우지 않는다'); S.removeScanRanges('c4');
  assert.equal(S.saveScanRanges({ id: 'c2', datacenterId: 'dc', password: 'corp-edit' }).ok, true); assert.deepEqual([G('c2').handed.req, !!G('c2').handed.copy], ['q3', false], '사람이 고쳐도 번호는 남아 그 뒤 스캔으로 전환을 마칠 수 있다');
  assert.match(S.saveHandedRange(w).reason, /엣지에서 이미 고쳐/); S.saveHandedRange({ ...w, password: 'x', ranges: ['10.2.0.0/23'] }); assert.equal(G('c2').password, 'corp-edit', '사람이 고친 뒤에는 덮지 않는다');
  S.saveScanRanges({ id: own, datacenterId: 'dc-pl', enabled: false }); assert.match(S.saveHandedRange(h).reason, /꺼진 채로/);
  S.saveHandedRange({ ...h, id: 'c5', ranges: ['10.5.0.1'], service: '' }); S.setScanRangeLabel('c5', '법인이름', { datacenterId: 'dc' }); assert.equal(G('c5').handed.copy, undefined, '이름을 붙인 것도 사람 손이다');
});

test('엣지 스캔 — 도는 주기도 차례가 온 대역은 다시 읽는다(넘겨받은 계정 · 번호로 스캔하고, 저장 전 번호를 남기지 않는다)', async () => {
  const code = `const PO=await import(${JSON.stringify(`${SRC}/idrac/scanPoller.js`)});for(const e of S.listScanRanges())S.removeScanRanges(e.id);
    const mk=(s,r)=>S.saveScanRanges({datacenterId:'dc',service:s,ranges:[r],username:'root',password:'old'}).id;mk('first','127.0.0.1');const b=mk('second','127.0.0.2');
    const p=PO.runIdracScanOnce({manual:true});S.saveHandedRange({reqId:'RQ',id:'zz',datacenterId:'dc',service:'second',ranges:['127.0.0.2'],username:'root',password:'n',iloUsername:'A',iloPassword:'i'});await p;
    console.log('##'+JSON.stringify(S.listScanRanges().map((e)=>[e.service,e.lastRun?.handedReq||'',!!e.lastRun?.iloEnabled])))`;
  const r = await edge(code); const l = r.log.split('\n').find((x) => x.startsWith('##')); assert.deepEqual(JSON.parse(l.slice(2)), [['first', '', false], ['second', 'RQ', true]], r.log.slice(0, 600));
});

test('넘겨준 계정이 엣지에 다 있을 때만 holds — 법인이 iLO 를 지우거나 계정명을 바꾸면(비밀번호 폐기) 마치지 않는다 · 어느 종류인지는 올리지 않는다', async () => {
  const P = await import('../src/agent/idracRangePush.js'); wipe(); const it = (id) => P.summarizeRange(S.listScanRanges().find((x) => x.id === id));
  const h = { reqId: 'q', id: 'c1', datacenterId: 'dc', service: 's', ranges: ['10.1.0.0/24'], mode: 'merge', username: 'root', password: 'p', iloUsername: 'A', iloPassword: 'i' };
  S.saveHandedRange(h); assert.deepEqual([it('c1').holds, it('c1').copy], [1, 1]); assert.ok(!/ilo|dell|root/.test(JSON.stringify(it('c1'))));
  S.saveScanRanges({ id: 'c1', datacenterId: 'dc', service: 's2' }); assert.deepEqual([it('c1').holds, it('c1').copy], [1, undefined]);
  S.saveScanRanges({ id: 'c1', datacenterId: 'dc', iloClear: true }); assert.equal(it('c1').holds, undefined);
  S.saveHandedRange({ ...h, id: 'c2', ranges: ['10.2.0.0/24'] }); S.saveScanRanges({ id: 'c2', datacenterId: 'dc', username: 'other' }); assert.equal(it('c2').holds, undefined);
});

test('중앙의 같은 대역 두 항목은 엣지에서도 두 자리 — 법인이 등록한 자리는 한 항목만 쓰고, 이름을 고친 사본도 다른 항목이 가져가지 않는다', () => {
  wipe(); const h = { reqId: 'qa', id: 'A', datacenterId: 'dc', service: 'a', ranges: ['10.1.0.0/24'], mode: 'merge', username: 'root', password: 'pa', iloUsername: '', iloPassword: '', ids: ['A', 'B'] }; const hb = { ...h, reqId: 'qb', id: 'B', service: 'b', username: 'svc', password: 'pb' };
  const x = add({ ranges: ['10.1.0.0/24'], agent: '' }); assert.equal(S.saveHandedRange(h).edgeId, x); assert.equal(S.saveHandedRange(hb).edgeId, 'B');
  assert.deepEqual([S.getScanRangeRaw(x).handed.req, S.getScanRangeRaw('B').password], ['qa', 'pb']);
  wipe(); S.saveHandedRange(h); S.saveScanRanges({ id: 'A', datacenterId: 'dc', service: '새이름' }); assert.equal(S.saveHandedRange(hb).edgeId, 'B'); assert.equal(S.getScanRangeRaw('B').password, 'pb');
});

test('살아 있는 다른 항목의 자리는 대역이 바뀌었어도 쓰지 않는다 — 나중 넘겨주기가 앞 항목의 계정을 덮지 않는다', () => {
  wipe(); const k = { reqId: '1', id: 'K', datacenterId: 'dc', service: 'k', ranges: ['10.1.0.0/24'], mode: 'merge', username: 'root', password: 'pK', iloUsername: '', iloPassword: '', ids: ['K', 'B'] }; const b = { ...k, reqId: '2', id: 'B', password: 'pB' }; const k2 = { ...k, reqId: '3', ranges: ['10.2.0.0/24'], password: 'pK2' };
  for (const edit of [false, true]) {
    wipe(); S.saveHandedRange(k); if (edit) S.saveScanRanges({ id: 'K', datacenterId: 'dc', service: 'n' });
    assert.equal(S.saveHandedRange(b).edgeId, 'B'); S.saveHandedRange(k2);
    assert.deepEqual([S.getScanRangeRaw('B').password, S.getScanRangeRaw('B').ranges, S.getScanRangeRaw('K').password], ['pB', ['10.1.0.0/24'], edit ? 'pK' : 'pK2']);
  }
});

test('치우는 옛 사본에만 남은 iLO 는 옮긴다 · 엣지의 우연히 같은 번호는 남의 항목 · 계정 이름만 고친 법인 항목은 덮지 않는다', () => {
  const G = S.getScanRangeRaw; const h = { reqId: '1', id: 'A', datacenterId: 'dc', service: 'a', ranges: ['10.1.0.0/24'], mode: 'merge', username: 'root', password: 'D1', iloUsername: 'Adm', iloPassword: 'I1', ids: ['A'] };
  wipe(); S.saveHandedRange(h); const c = S.saveHandedRange({ ...h, reqId: '2', id: 'C', password: 'D2', iloUsername: '', iloPassword: '', ids: ['C'] });
  assert.deepEqual([c.replaced, G('A'), G('C').password, G('C').ilo.password], [1, null, 'D2', 'I1']);
  wipe(); S.updateScanRangeEntries((m) => { m['dc-pl'] = { datacenterId: 'dc-pl', ranges: ['10.1.0.0/24'], enabled: true }; });
  const ids = ['dc-pl', 'B']; assert.equal(S.saveHandedRange({ ...h, id: 'B', ids }).edgeId, 'dc-pl'); const x = S.saveHandedRange({ ...h, reqId: '9', id: 'dc-pl', username: 'svc', password: 'PL', ids });
  assert.ok(x.ok && x.edgeId !== 'dc-pl'); assert.deepEqual([G('dc-pl').handed.from, G(x.edgeId).password], ['B', 'PL']); assert.equal(S.saveHandedRange({ ...h, reqId: '10', id: 'dc-pl', username: 'svc', password: 'PL2', ids }).edgeId, x.edgeId, '다시 넘겨도 같은 자리');
  wipe(); const o = add({ ranges: ['10.1.0.0/24'], agent: '' }); S.saveScanRanges({ id: o, datacenterId: 'dc-pl', username: 'newsvc' }); assert.match(S.saveHandedRange(h).reason, /다른 계정 이름/); assert.equal(G(o).username, 'newsvc');
});

test('취소 뒤 중앙 대역을 넓혀도 엣지에 남은 자기 사본 때문에 막히지 않는다', async () => {
  wipe(); const id = add({ ranges: ['10.94.20.0/23'] }); await report([{ id, ranges: ['10.94.20.0/24'], copy: 1 }]); assert.deepEqual([(await row(id)).state, (await row(id)).convertible, (await row(id)).handEdge], ['diff', true, 'copy']);
  await report([{ id, ranges: ['10.94.20.0/24'] }]); assert.equal((await row(id)).convertible, false);
});

test('저장 뒤 엣지에서 계정이 없어지면 스캔이 돌지 않아도 까닭을 말한다 — 저장 전 요약으로는 말하지 않는다', () => {
  const e = { ranges: ['10.0.0.0/24'], handover: { state: 'saved', reqId: 'R', savedAt: 100 } }; const it = { ranges: ['10.0.0.0/24'], enabled: true, last: null };
  assert.match(H.judgeFirstScan(e, it, 200).why, /지금 없는 것이/); assert.equal(H.judgeFirstScan(e, it, 100).hold, undefined);
});

test('전환 취소 — 중앙은 그대로 · 다시 시작할 수 있다 · 전환 중이 아니면 409 · 권한', async () => {
  wipe(); const id = add(); await report([]); assert.equal((await admin('/idrac-edge-ranges/cancel', 'POST', { id })).body.code, 'not-switching'); await start(id);
  assert.equal((await admin('/idrac-edge-ranges/cancel', 'POST', { id }, 'demo')).status, 403); assert.equal((await admin('/idrac-edge-ranges/cancel', 'POST', { id }, 'scoped')).status, 403);
  assert.equal((await admin('/idrac-edge-ranges/cancel', 'POST', { id })).status, 200); assert.equal((await report([])).body.handover, undefined);
  assert.deepEqual([(await row(id)).convertible, S.getScanRangeRaw(id).password], [true, PW]);
});

test('도는 주기 — 차례가 오기 전에 법인 관리로 바뀐 위임 대역에는 계정을 내려보내지 않는다', async () => {
  const code = `const PO=await import(${JSON.stringify(`${SRC}/idrac/scanPoller.js`)});const J=await import(${JSON.stringify(`${SRC}/central/idracScanJobs.js`)});for(const e of S.listScanRanges())S.removeScanRanges(e.id);
    const mk=(s,r,agent)=>S.saveScanRanges({datacenterId:'dc',service:s,ranges:[r],username:'root',password:'old',agent}).id;mk('first','127.0.0.1','');const b=mk('second','127.0.0.2','e2');mk('third','127.0.0.3','e2');const d=mk('fourth','127.0.0.4','e2');
    const p=PO.runIdracScanOnce({manual:true});S.updateScanRangeEntries((m)=>{m[b]={...m[b],managedBy:'corp',username:'',password:''}});S.removeScanRanges(d);await p;
    console.log('##'+JSON.stringify([1,2,3].flatMap(()=>J.takeIdracScanJobs('e2')).map((j)=>j.ips)));S.updateScanRangeEntries((m)=>{delete m[b]})`;
  const r = await edge(code); assert.deepEqual(JSON.parse(r.log.split('\n').find((x) => x.startsWith('##')).slice(2)), ['127.0.0.3'], r.log.slice(0, 600));
});

test('0대로 알던 대역인지는 전환을 시작할 때 적어 둔다', async () => {
  wipe(); await report([]); const a = add(); const b = add({ service: 'e', ranges: ['10.94.30.0/24'] }); S.recordScanRangeRun(b, { scanned: 254, found: 0 }); await start(a); await start(b);
  assert.deepEqual([S.getScanRangeRaw(a).handover.wasEmpty, S.getScanRangeRaw(b).handover.wasEmpty], [undefined, true]);
});

test('엣지 시계가 앞서도 넘겨주기 전의 스캔으로 마치지 않는다 · 요약이 같으면 파일을 다시 쓰지 않는다', async () => {
  wipe(); const id = add(); const at = Date.now() + 3_600_000;
  const item = (req, t = at) => ({ id: 'e1', ranges: ['10.94.20.0/24'], service: 'ERP', enabled: true, holds: 1, last: { at: t, ...(req ? { req } : {}), state: 'ok', found: 9, authFailed: 0 } });
  await report([item('')]); await start(id); const rep = await report([item('')]); const { reqId, ids } = rep.body.handover[0]; assert.deepEqual(ids, [id]);
  await central('idrac-range-handover-result', { results: [{ reqId, ok: true, existing: true, filled: 1, edgeId: 'e1' }] });
  await report([item('')]); await report([item('other')]); assert.equal(S.getScanRangeRaw(id).password, PW);
  await report([item(reqId, at + 9)]); assert.equal(S.getScanRangeRaw(id).managedBy, 'corp');
  const f = path.join(config.configDir, 'idrac-scan-ranges.json'); const t = fs.readFileSync(f, 'utf8'); const ino = fs.statSync(f).ino;
  await report([item(reqId, at + 9)]); await report([item(reqId, at + 9)]); assert.equal(fs.readFileSync(f, 'utf8'), t); assert.equal(fs.statSync(f).ino, ino, '쓰지 않았다');
  assert.equal(S.lastScanCycleAt(), 0, '엣지 스캔 시각은 중앙 주기가 아니다'); assert.ok(!JSON.stringify((await admin('/idrac-edge-ranges', 'GET')).body).includes(reqId), '넘겨주기 번호는 화면에 없다');
});

test('전환이 끝나면 중앙 작업을 거두고(인출 뒤 확인 없는 것 포함) 최근 결과는 엣지 것 · 도는 주기도 계정을 다시 내려보내지 않는다', async () => {
  wipe(); const J = await import('../src/central/idracScanJobs.js'); const id = add(); const other = add({ service: 'O', ranges: ['10.99.0.0/30'] });
  const enq = (rangeId, ips = '10.94.20.0/24') => J.enqueueIdracScan('edge-pl', { ips, username: 'root', password: PW, datacenterId: 'dc-pl', rangeId });
  const r1 = enq(id); assert.equal(J.takeIdracScanJobs('edge-pl').length, 1); const r2 = enq(id); const r3 = enq(other, '10.99.0.0/30');
  S.recordScanRangeRun(id, { delegated: true, reqId: r2, pending: true, found: null });
  await report([]); await start(id); const rep = await report([]); const { reqId } = rep.body.handover[0]; const at = Date.now();
  await central('idrac-range-handover-result', { results: [{ reqId, ok: true, edgeId: id }] });
  await report([{ id, ranges: ['10.94.20.0/24'], service: 'ERP', enabled: true, holds: 1, last: { at: at + 9, req: reqId, state: 'ok', found: 9, authFailed: 0 } }]);
  assert.deepEqual([S.getScanRangeRaw(id).managedBy, S.getScanRangeRaw(id).lastRun.found, S.getScanRangeRaw(id).lastRun.error], ['corp', 9, null]);
  J.reapClaims(Date.now() + 86_400_000);
  const got = []; for (let i = 0; i < 4; i += 1) got.push(...J.takeIdracScanJobs('edge-pl').map((x) => x.reqId));
  assert.deepEqual(got, [r3], `${r1} · ${r2} 는 다시 내려가지 않는다`);
  assert.notEqual(enq('x1', '10.98.0.1'), enq('x2', '10.98.0.1'), '같은 주소를 둔 다른 항목의 작업은 합치지 않는다'); assert.equal(enq('x1', '10.98.0.1'), enq('x1', '10.98.0.1'));
  S.updateScanRangeEntries((m) => { m[id] = { ...m[id], username: 'u', password: 'p' }; }); assert.ok(!S.enabledScanRanges().some((e) => e.id === id), '계정이 남아 있어도 스캔하지 않는다');
  S.recordScanRangeRun(id, { delegated: true, pending: true }); assert.equal(S.getScanRangeRaw(id).lastRun.found, 9);
  const { startIdracScanNow } = await import('../src/idrac/scanPoller.js'); S.removeScanRanges(other);
  for (const o of [{ id }, { datacenterId: 'dc-pl' }]) assert.match(startIdracScanNow(o).reason, /법인 관리 대역/);
});

test('법인 관리 대역과 겹치는 새 중앙 대역 — 표지 · 전환 막음 · CSV 덮어쓰기는 미리 오류 · 백업 복원이 되살리지 않는다', async () => {
  const c = S.listScanRanges().find((e) => e.managedBy === 'corp'); const dup = add({ service: 'dup', ranges: ['10.94.20.0/25'] });
  await report([], TOKEN2); const us = add({ service: 'us', datacenterId: 'dc-us', agent: 'edge-us' }); assert.deepEqual([(await row(us)).flags, (await row(us)).convertible], [[], true], '다른 엣지 · 다른 법인의 같은 사설 대역은 막지 않는다');
  const direct = add({ service: 'd', datacenterId: 'dc-us', agent: '' }); assert.ok(!(await row(direct)).flags.includes('overlaps-corp')); const d2 = add({ service: 'd2', agent: '' }); assert.ok((await row(d2)).flags.includes('overlaps-corp'));
  const r = await row(dup); assert.deepEqual([r.flags.includes('overlaps-corp'), r.convertible], [true, false]); assert.match(r.convertBlock, /이미 법인 관리/);
  const { analyzeScanRangesImport } = await import('../src/idrac/scanRangesCsv.js');
  assert.match(analyzeScanRangesImport([{ _line: 2, datacenter: 'x', service: 'ERP', ranges: ['10.0.0.1'] }], { resolveDc: () => 'dc-pl', existingIds: () => [c.id], isCorp: () => true }).report[0].reason, /법인 관리 대역/);
  const { reconcileIdracRangesText } = await import('../src/backup/stagedRestore.js'); const { MIXED_EXTRA_RUN_FIELDS } = await import('../src/backup/service.js');
  const old = { v: 1, entries: { [c.id]: { service: 'ERP', password: 'OLD' }, q: { service: 'q', password: 'Q', handover: { state: 'queued' } }, z: { service: 'z' } } };
  const x = reconcileIdracRangesText(JSON.stringify(old), JSON.stringify({ entries: { [c.id]: { managedBy: 'corp', password: '' } } })); const o = JSON.parse(x.text).entries;
  assert.deepEqual([x.keptCorp, o[c.id], o.q, o.z], [1, { managedBy: 'corp', password: '' }, { service: 'q', password: 'Q' }, { service: 'z' }]);
  assert.equal(JSON.parse(reconcileIdracRangesText(JSON.stringify(old), 'broken').text).entries.q.handover, undefined);
  assert.equal(MIXED_EXTRA_RUN_FIELDS.get('idrac-scan-ranges.json')(old).entries.q.handover, undefined);
  const eh = { handed: { req: 'n' }, password: 'H' }; const y = reconcileIdracRangesText(JSON.stringify({ entries: { a: { password: 'old' } } }), JSON.stringify({ entries: { a: eh, b: eh, c: { password: 'c' } } }));
  assert.deepEqual([y.keptHanded, JSON.parse(y.text).entries], [2, { a: eh, b: eh }], '넘겨받은 항목은 백업이 지우지 않는다');
  const g = await admin('/idrac/scan-ranges', 'GET'); assert.ok(!/reqId/.test(JSON.stringify(g.body.ranges)));
});

test('전환 중 이름 붙이기는 막는다 · 저장 뒤 실패면 엣지 사본이 남았음을 알린다', async () => {
  wipe(); const id = add({ service: '' }); await report([]); await start(id);
  assert.equal(S.setScanRangeLabel(id, 'L', { datacenterId: 'dc-pl' }).code, 'switching');
  const rep = await report([]); await central('idrac-range-handover-result', { results: [{ reqId: rep.body.handover[0].reqId, ok: true, edgeId: id }] });
  S.saveScanRanges({ id, datacenterId: 'dc-pl', service: 'n' }); assert.deepEqual([(await row(id)).handover.edgeCopy, (await row(id)).handover.edited], [undefined, true], '요약에 없으면 남았다고 말하지 않는다');
  await report([{ id, ranges: ['10.94.20.0/24'], copy: 1 }]); assert.deepEqual([(await row(id)).handover.edgeCopy, (await row(id)).handEdge], [true, 'copy']);
});

test('엣지 저장 — 형식이 틀린 것은 거절', () => {
  wipe(); const h = { reqId: 'q', id: 'c1', datacenterId: 'dc', service: 's', ranges: ['10.1.0.0/24'], mode: 'merge', username: 'root', password: 'central', iloUsername: '', iloPassword: '' };
  for (const x of [null, {}, { ...h, reqId: '' }, { ...h, id: '__proto__' }, { ...h, ranges: [] }, { ...h, password: 5 }, { ...h, password: '' }, { ...h, username: 'a\nb' }]) assert.equal(S.saveHandedRange(x).ok, false);
  assert.equal(S.listScanRanges().length, 0);
});
