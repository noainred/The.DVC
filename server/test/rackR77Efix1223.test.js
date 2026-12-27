/**
 * 랙 실장도 77회차 S 축 ③ — 장비 교체를 회차가 알아보는가(중앙 · 법인 엣지 양쪽). 규칙 자체의 시험은 rackR77Dfix1223.
 *  R77S-2 · 6: 중앙이 받은 엣지 목록은 몇 분에서 하루까지 늦다 — 비밀번호를 보내는 엣지가 접속 직전에 자기가 아는 것으로 한 번 더 본다.
 *  말이 갈리는 동안(split)은 어느 단계에서도 보내지 않고 기다린다 — 끝난 것으로 적지 않고, 갈림이 풀리면 이어서 한다.
 */
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr77e', { edge: 'Edge-A' }); const { S, R, DB, IDR, fleet, sent, targets, note, run, close, reverify, addI, scan, mk, wait } = G;
const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const N = await import(`${S}/pwrotate/nowAt.js`); const RI = await import(`${S}/collector/remoteInventory.js`); const V = await import(`${S}/idrac/invCache.js`);
const { RESULT_SKIPS, sanitizeResults } = await import(`${S}/pwrotate/sanitize.js`); const RT = await import(`${S}/routes/admin/pwrotate.js`); const db = await DB.pwDb(); void RT;
let guard = null; let busy = false; const jobs = [];   // guard = 엣지가 자기 장비를 답하는 함수(없으면 진짜 — 이 시험의 엣지는 같은 프로세스라 등록부도 같다)
const pump = setInterval(async () => {
  if (busy) return; busy = true;
  try { for (const j of Q.takeEdgeJobs('Edge-A', { startAck: true, asks: true })) { if (!Q.startEdgeJob(j.id, 'Edge-A').go) continue; jobs.push([j.kind, (j.args?.targets || []).map((t) => t.dev)]); Q.completeEdgeJob(j.id, 'Edge-A', await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null, ...(guard ? { _deviceGuard: async () => guard } : {}) })); } } finally { busy = false; }
}, 5);
const real = Date.now; after(() => { Date.now = real; clearInterval(pump); G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const first = async (op, k) => ((await row(op, k)).detail || '').split(' · ')[0]; const to = (h) => sent.filter(([x]) => x === h); const plan = (k) => db.get('SELECT phase, plan FROM ledger WHERE key = ?', k);
const later = (ms, fn) => { Date.now = () => real() + ms; try { return fn(); } finally { Date.now = real; } }; const M = 60_000; const inv = (id, tag) => V.setInventory(id, { system: { serviceTag: tag }, collectedAt: Date.now() });
const PULL = (tag, ip) => RI.setCollectorServers('Edge-A', 'KR-EDGE', tag ? [{ id: ip, name: 'e', host: `https://${ip}`, vcenterId: 'vcE', serviceTag: tag, type: 'idrac', dev: { tag, read: true, age: 0 } }] : []);
const cfg = (id) => JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); const due = (id) => { db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", real() - 1000, id); };
const at = async (id, h) => { const { warn } = console; Date.now = () => real() + h * 3_600_000; console.warn = () => {}; const n = sent.length; try { await R.tick(); for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); } finally { Date.now = real; console.warn = warn; } return sent.length - n; };
const SPLIT = /서비스 태그가 엇갈립니다/;

test('엣지의 확인 — 접속 직전에 자기가 아는 장비와 견준다: 같으면 그대로 · 다르거나 스스로 갈리면 의심으로 남긴다(장비가 태그를 말하지 않으면 그 까닭으로 멈춘다) · 모르는 것은 의심하지 않는다', { timeout: 60_000 }, async () => {
  addI('J1', '10.94.1.1', { vcenterId: 'vcE', serviceTag: 'TAGJAA1' }); inv('J1', 'TAGJBB2'); addI('J2', '10.94.1.2', { vcenterId: 'vcE', serviceTag: 'TAGJCC3' }); addI('J2b', '10.94.1.2', { vcenterId: 'vcE', serviceTag: 'TAGJDD4' });
  const go = async (host, dev) => { const did = []; const out = await W.runPwRotateJob({ kind: 'verify', ttlMs: 60_000, args: { targets: [{ key: 'idrac:x', host, ...(dev === undefined ? {} : { dev }) }] } }, { _runBatch: async ({ targets: ts }, { still }) => Promise.all(ts.map(async (t) => { assert.equal(await still(t.key), true); if (t.hold) return { key: t.key, skip: t.hold }; did.push(t.key); return { key: t.key, state: 'changed', accounts: [] }; })) }); return [did.length, out.results.map((r) => r.skip || r.state).join()]; };
  assert.deepEqual(await go('https://10.94.1.1', 'TAGJBB2'), [1, 'changed']); assert.deepEqual(await go('https://10.94.1.1', 'TAGJAA1'), [0, 'split'], '중앙이 앞 장비로 알고 보냈다'); assert.deepEqual(await go('https://10.94.1.1', ''), [1, 'changed'], '중앙이 번호를 모른다');
  assert.deepEqual(await go('https://10.94.1.2', 'TAGJCC3'), [0, 'split'], '이 엣지의 두 등록이 갈린다'); assert.deepEqual(await go('https://10.94.1.2', ''), [0, 'split']); assert.deepEqual(await go('https://10.94.9.9', 'TAGJAA1'), [1, 'changed'], '자기 등록에 없는 주소'); assert.deepEqual(await go('https://10.94.1.1', undefined), [1, 'changed'], '옛 중앙(dev 칸 없음)');
  const F = path.join(G.tmp, 'idrac.json'); const was = fs.readFileSync(F); fs.writeFileSync(F, '{깨짐'); try { assert.deepEqual(await go('https://10.94.1.1', 'TAGJBB2'), [0, 'edge-unread']); } finally { fs.writeFileSync(F, was); IDR.loadRegistry(); }
  assert.deepEqual([...sanitizeResults('verify', [{ key: 'a', skip: 'split', state: 'changed' }, { key: 'b', skip: '<b>', state: 'changed', accounts: [] }], ['a', 'b']).values()].map((x) => x.skip), ['split', undefined], '모르는 까닭은 버린다'); IDR.removeServersBatch(['J1', 'J2', 'J2b']);
});

test('엣지가 접속하지 않은 서버 — 점검 · 변경 · 검증 · 재검증 어디서든 대기로 두고 까닭을 적는다 · 보낸 것으로 적지 않는다 · 엣지의 등록을 고치면 이어서 한다', { timeout: 60_000 }, async () => {
  const ip = '10.94.2.1'; const k = addI('EG1', ip, { vcenterId: 'vcE', serviceTag: 'TAGEAA1' }); jobs.length = 0; const no = () => ({ why: 'split', tag: '' });
  guard = no; const op = (await mk('eg', [k])).id; await wait(R.startPrecheck(op)); let t = await row(op, k); assert.deepEqual([t.state, t.preState || '', sent.length], ['pending', '', 0]); assert.match(t.detail, SPLIT); assert.match(await note(op), /서비스 태그가 엇갈려/); assert.deepEqual(jobs.at(-1), ['precheck', ['tageaa1']]);
  guard = null; await wait(R.startPrecheck(op)); assert.equal((await row(op, k)).preState, 'pending'); assert.doesNotMatch((await row(op, k)).detail || '', SPLIT); await R.makePlan(op, {}, { by: 'a' });
  guard = no; sent.length = 0; await wait(R.startWave(op, { by: 'a' })); t = await row(op, k); assert.deepEqual([t.state, t.wave, sent.length, plan(k).phase], ['pending', -1, 0, 'planned'], '보내지 않은 새 값을 보낸 것으로 적었다'); assert.match(t.detail, /^변경 안 함 — .*엇갈/); assert.equal(db.get('SELECT sent_at FROM op_targets WHERE op_id = ?', op).sent_at, null);
  guard = null; await wait(R.startWave(op, { by: 'a' })); assert.equal((await row(op, k)).state, 'changed'); await close(op); const pw = fleet.get(ip).root;
  guard = no; sent.length = 0; assert.equal((await reverify(op)).started, 1); assert.deepEqual([sent.length, (await row(op, k)).state], [0, 'changed']); assert.match(await first(op, k), /^재검증 안 함 — .*엇갈/); due(op); assert.equal(await at(op, 0), 0); assert.equal(cfg(op).reverifiedAt, null, '보지 못했는데 끝났다고 적었다');
  guard = () => ({ why: 'edge-unread', tag: '' }); assert.equal(await at(op, 1.1), 0); assert.match(await first(op, k), /자기 iDRAC 등록부를 읽지 못해/); guard = null; assert.equal(await at(op, 2.2), 1); assert.match(await first(op, k), /^재검증 통과/); assert.ok(cfg(op).reverifiedAt); assert.equal(fleet.get(ip).root, pw);
});

test('말이 갈리는 서버는 단계를 다 거쳐도 메모에 undefined 가 없고 끝난 것으로 적히지 않으며, 갈림이 풀리면 이어서 한다(이 포탈이 맡은 두 등록)', { timeout: 60_000 }, async () => {
  const ip = '10.94.3.1'; const k = addI('SP1', ip, { serviceTag: 'TAGSAA1' }); inv('SP1', 'TAGSAA1'); const op = (await mk('sp', [k])).id; const texts = []; const see = async () => { const t = await row(op, k); texts.push(t.detail || '', await note(op)); return t; };
  const other = () => addI('SP1b', ip, { serviceTag: 'TAGSBB2', vcenterId: 'vcD' }); const clear = () => IDR.removeServersBatch(['SP1b']); const pwOf = () => fleet.get(ip).root;
  other(); sent.length = 0; await wait(R.startPrecheck(op)); assert.deepEqual([(await see()).state, sent.length], ['pending', 0]); assert.match(texts[0], SPLIT);
  clear(); await wait(R.startPrecheck(op)); await see(); await R.makePlan(op, {}, { by: 'a' }); const keep = pwOf(); other(); fleet.set(ip, { root: keep }); sent.length = 0; await wait(R.startWave(op, { by: 'a' })); let t = await see(); assert.deepEqual([t.state, t.reason, sent.length], ['pending', '', 0], '점검까지 마친 맞는 서버를 빼 버렸다');
  clear(); await wait(R.startWave(op, { by: 'a' })); t = await see(); assert.equal(t.state, 'changed'); await close(op); const now = pwOf(); due(op);
  other(); fleet.set(ip, { root: now }); sent.length = 0; assert.equal(await at(op, 0), 0); assert.equal(await at(op, 2), 0); await see(); assert.equal(cfg(op).reverifiedAt, null); assert.match((await reverify(op)).err, /지금 재검증할 수 없는 1대/); await see();
  clear(); assert.equal(await at(op, 4), 1); await see(); assert.ok(cfg(op).reverifiedAt); for (const x of texts) assert.doesNotMatch(x, /undefined|null/);
});

test('장비를 바꾼 뒤 — 새 장비를 읽은 것이 스캔이든 · 다시 적은 등록이든 · 판을 올린 직후라 앞뒤를 모르든, 앞 장비의 비밀번호가 새 장비로 가지 않는다(R77S-1 · 6)', { timeout: 60_000 }, async () => {
  const T = await import(`${S}/idrac/deviceTag.js`); let n = 0;
  const go = async (name, swap) => { n += 1; const ip = `10.94.4.${n}`; const id = `NV${n}`; const k = addI(id, ip, { serviceTag: `TAGN${n}A` }); inv(id, `TAGN${n}A`); const op = await run(`nv${n}`, [k]); await close(op); const old = fleet.get(ip).root; fleet.set(ip, { root: 'FACT-9' }); later(5 * M, () => swap({ ip, id, b: `TAGN${n}B`, k })); sent.length = 0; Date.now = () => real() + 6 * M; let r; try { r = await reverify(op); } finally { Date.now = real; } assert.equal(to(ip).length, 0, `${name}: ${JSON.stringify(r)}`); assert.equal((await row(op, k)).state, 'changed', name);
    let op2; Date.now = () => real() + 8 * M; try { op2 = await run(`nv${n}-2`, [k], { candidates: ['FACT-9'] }); } finally { Date.now = real; } assert.equal(to(ip).some(([, , p]) => p === old), false, `${name}: 다음 회차`); return (await row(op2, k)).state; };
  assert.equal(await go('같은 주소를 스캔이 새로 등록', ({ ip, b }) => { scan(ip, b, 'vcC', 'FACT-9'); fleet.set(ip, { root: 'FACT-9' }); }), 'changed');
  assert.equal(await go('등록의 태그를 고침', ({ id, b }) => { IDR.updateServer(id, { serviceTag: b, password: 'FACT-9' }); }), 'changed');
  assert.equal(await go('수집이 새 태그를 읽음', ({ id, b }) => { inv(id, b); }), 'changed');
  assert.equal(await go('새 태그를 읽은 뒤 옛 태그의 둘째 등록이 생김', ({ id, b, ip }) => { inv(id, b); Date.now = () => real() + 7 * M; addI(`${id}x`, ip, { serviceTag: b.replace(/B$/, 'A'), vcenterId: 'vcD' }); fleet.set(ip, { root: 'FACT-9' }); }), 'pending');
  assert.equal(await go('판을 올린 직후 — 앞뒤를 모르는 두 등록', ({ id, b, ip }) => { V.removeInventory(id); addI(`${id}x`, ip, { serviceTag: b, vcenterId: 'vcD' }); T.forgetTagNotes(id); T.forgetTagNotes(`${id}x`); fleet.set(ip, { root: 'FACT-9' }); }), 'pending');
});

test('담당을 엣지에서 이 포탈로(또는 거꾸로) 바꾼 직후 — 새로 맡은 쪽이 읽은 것이 있으면 앞 장비의 비밀번호를 보내지 않는다', { timeout: 60_000 }, async () => {
  const F = path.join(G.tmp, 'vcenters.json'); const VC0 = fs.readFileSync(F, 'utf8'); const local = VC0.replaceAll('"collectMode":"site"', '"collectMode":"central"').replaceAll('"remoteAgent":"Edge-A"', '"remoteAgent":""'); assert.notEqual(local, VC0);
  const swap = async (from, to_, newRead, ip, id) => { fs.writeFileSync(F, from); const k = addI(id, ip, { vcenterId: 'vcE', serviceTag: 'TAGHAA1' }); inv(id, 'TAGHAA1'); PULL('TAGHAA1', ip); const op = await run(`h-${id}`, [k]); assert.equal((await row(op, k)).state, 'changed', JSON.stringify(await row(op, k))); await close(op); fleet.set(ip, { root: 'FACT-9' }); later(5 * M, newRead); fs.writeFileSync(F, to_); sent.length = 0; Date.now = () => real() + 6 * M; try { await reverify(op); } finally { Date.now = real; } assert.equal(to(ip).length, 0, id); };
  try { await swap(VC0, local, () => inv('HA1', 'TAGHBB2'), '10.94.5.1', 'HA1'); await swap(local, VC0, () => PULL('TAGHBB2', '10.94.5.2'), '10.94.5.2', 'HA2'); } finally { fs.writeFileSync(F, VC0); PULL(''); }
});

test('갈리는 동안의 저장 — 방금 바꾼 등록에는 새 비밀번호를 적고, 같은 주소의 태그가 엇갈리는 다른 등록에는 적지 않고 말한다', { timeout: 60_000 }, async () => {
  const ip = '10.94.6.1'; const k = addI('CS1', ip, { serviceTag: 'TAGCAA1' }); inv('CS1', 'TAGCAA1'); let d;
  const op = await run('cs', [k], { during: async () => { const box = fleet.get(ip); d = addI('CS1d', ip, { serviceTag: 'TAGCBB2', vcenterId: 'vcC' }); fleet.set(ip, box); } }); const now = fleet.get(ip).root; assert.equal((await row(op, k)).state, 'changed');
  assert.deepEqual([G.idracOf(k).password === now, G.idracOf(d).password], [true, 'OLD-1']); assert.match((await row(op, k)).detail, /같은 주소의 다른 등록\(‘CS1d’\)은 서비스 태그가 엇갈려 저장하지 않았습니다/);
});

test('R77L-5 ① 엣지가 맡은 등록을 바꿀 때 — 같은 사설 주소의 다른 법인 등록은 두 등록부의 태그가 다르면 덮지 않는다(엣지가 읽은 태그가 그 등록의 것과 같다고 해도)', { timeout: 60_000 }, async () => {
  const ip = '10.94.7.1'; const [a, b] = later(-10 * M, () => [addI('SBa', ip, { serviceTag: 'TAGSBA1', password: 'CENTRAL-PW' }), addI('SBb', ip, { vcenterId: 'vcE', serviceTag: 'TAGSBB2' })]); fleet.set(ip, { root: 'OLD-1' }); PULL('TAGSBA1', ip); guard = () => '';
  const op = await run('sb', [b]); guard = null; PULL(''); assert.equal((await row(op, b)).state, 'changed', JSON.stringify(await row(op, b))); assert.notEqual(fleet.get(ip).root, 'OLD-1'); assert.equal(G.idracOf(a).password, 'CENTRAL-PW', '다른 법인의 저장 비밀번호를 덮었다');
});

test('R77L-5 ② 관리 주소를 못 읽어 이름으로 적힌 ESXi — 뒤에 주소가 읽혀도 주소가 바뀐 것이 아니다 · 이름까지 다르면 바뀐 것이다', async () => {
  const base = G.store.snapshot; const host = (mgmtIp, name = 'gesx9.kr') => { G.store.snapshot = { ...base, hosts: [{ id: 'vcC:host-9', name, vcenterId: 'vcC', mgmtIp }] }; }; host(''); fleet.set('gesx9.kr', { root: 'OLD-1' });
  try { const op = await mk('es', ['esxi:vcC:host-9'], { kind: 'esxi' }); const t = db.get('SELECT * FROM op_targets WHERE op_id = ?', op.id); const why = async () => N.whyNot(await N.nowIndex(db), t); assert.equal(await why(), ''); host('10.94.8.1'); assert.equal(await why(), ''); host('10.94.8.1', 'gesx10.kr'); assert.equal(await why(), 'addr'); } finally { G.store.snapshot = base; }
});

test('까닭의 짝 — 관문이 답할 수 있는 까닭에는 모두 글이 있고, 기다리는 까닭에는 회차 메모의 글도 있다', () => {
  const src = fs.readFileSync(new URL(`${S}/pwrotate/runner.js`, import.meta.url), 'utf8'); const keysOf = (n) => { const a = src.indexOf(`const ${n} = `); const b = src.indexOf('});', a); return [...src.slice(a, b).matchAll(/(?:^|[{,]\s*|\n\s*)'?([a-z][a-z-]*)'?: ['`]/g)].map((m) => m[1]); };
  const WHY = keysOf('SKIP_WHY'); const WAIT = keysOf('WAIT_NOTE'); assert.deepEqual([...WHY].sort(), ['addr', 'device', 'edge-unread', 'gone', 'moving', 'sealed', 'silent', 'split', 'unread', 'where']); assert.deepEqual([...WAIT].sort(), ['edge-unread', 'moving', 'sealed', 'silent', 'split', 'unread', 'where']);
  assert.deepEqual(RESULT_SKIPS.filter((x) => !WHY.includes(x)), []); assert.deepEqual(RESULT_SKIPS.filter((x) => !WAIT.includes(x)), ['device'], '장비가 다른 태그를 답한 것만 바뀐 서버다 — 나머지는 기다리는 것이다'); const now = fs.readFileSync(new URL(`${S}/pwrotate/nowAt.js`, import.meta.url), 'utf8'); for (const [, w] of now.matchAll(/why: '([a-z-]+)'/g)) assert.ok(WHY.includes(w), w); void N;
});

test('말이 갈려도 분명한 것은 분명하다 — 주소를 바꿨거나 기록의 장비가 그 말들에 없으면 바뀐 서버로 뺀다(진짜 등록부 · 대상 목록 둘 다)', { timeout: 60_000 }, async () => {
  const TG = await import(`${S}/pwrotate/targets.js`); const k = addI('CL1', '10.94.9.1', { serviceTag: 'TAGLAA1' }); const t = db.get('SELECT * FROM op_targets WHERE op_id = ?', (await mk('cl', [k])).id);
  const why = async () => [N.whyNot(await N.nowIndex(db), t), N.whyNot(N.indexOfRows(await TG.loadTargets('idrac')), t)]; assert.deepEqual(await why(), ['', '']); const VW = await import(`${S}/pwrotate/views.js`); db.run("INSERT INTO ledger (key, account, phase, cur, cur_ep, updated_at) VALUES (?, 'root', 'verified', 'x', ?, 1)", k, JSON.stringify((await import(`${S}/pwrotate/endpoint.js`)).endpointOf(k, 'idrac', { host: 'https://10.94.9.1', uuid: 'TAGLAA1' }))); const moved = async () => (await VW.targetsWithStatus('idrac')).rows.find((r) => r.key === k).ledger.moved || ''; assert.equal(await moved(), '');
  addI('CL2', '10.94.9.1', { serviceTag: 'TAGLBB2', vcenterId: 'vcD' }); assert.deepEqual(await why(), ['split', 'split']); assert.equal(await moved(), '', '확인한 장비가 그 말들 가운데 있다'); IDR.updateServer('CL1', { serviceTag: 'TAGLCC3' }); assert.deepEqual(await why(), ['device', 'device'], '둘 다 회차가 아는 장비가 아니다'); assert.equal(await moved(), 'device');
  IDR.updateServer('CL1', { serviceTag: 'TAGLAA1' }); addI('CL3', '10.94.9.3', { serviceTag: 'TAGLBB2', vcenterId: 'vcD' }); IDR.updateServer('CL1', { host: 'https://10.94.9.3' }); assert.deepEqual(await why(), ['addr', 'addr'], '주소를 바꾼 것은 갈림과 상관없다'); IDR.removeServersBatch(['CL1', 'CL2', 'CL3']);
});

test('같은 작전에서 끝난 서버 — 지금 어느 장비인지 말이 갈리면 끝났다고 건너뛰지 않는다 · 갈림이 없으면 건너뛴다', { timeout: 60_000 }, async () => {
  const ip = '10.94.10.1'; const k = addI('DN1', ip, { serviceTag: 'TAGDAA1' }); await close(await run('dn', [k])); const st = async () => (await row((await mk('dn', [k])).id, k)).state; addI('DN1b', ip, { serviceTag: 'TAGDBB2', vcenterId: 'vcD' }); const a = await mk('dn', [k]); assert.equal((await row(a.id, k)).state, 'pending'); await R.closeOp(a.id, { cancel: true }); IDR.removeServersBatch(['DN1b']); assert.equal(await st(), 'skipped');
});

test('R77L-2 목록에 남아 있는 ESXi — 그 vCenter 가 끊겼거나 낡았으면 마지막으로 본 관리 주소로 보내지 않고 기다린다', { timeout: 60_000 }, async () => {
  const base = G.store.snapshot; const ip = '10.94.11.1'; const k = 'esxi:vcC:host-11'; const vc = (o) => { G.store.snapshot = { ...base, hosts: [{ id: 'vcC:host-11', name: 'esx11.kr', vcenterId: 'vcC', mgmtIp: ip, serviceTag: 'ESX11A' }], vcenters: base.vcenters.map((v) => (v.id === 'vcC' ? { ...v, ...o } : v)) }; }; vc({}); fleet.set(ip, { root: 'OLD-1' });
  try {
    const op = (await mk('esx-un', [k], { kind: 'esxi' })).id; for (const o of [{ stale: true }, { status: 'error' }, { status: 'maintenance' }]) { vc(o); sent.length = 0; await wait(R.startPrecheck(op)); assert.deepEqual([sent.length, (await row(op, k)).state, (await row(op, k)).preState || ''], [0, 'pending', ''], JSON.stringify(o)); }
    vc({}); await wait(R.startPrecheck(op)); assert.equal((await row(op, k)).preState, 'pending'); await R.makePlan(op, {}, { by: 'a' }); vc({ stale: true }); sent.length = 0; await wait(R.startWave(op, { by: 'a' })); assert.deepEqual([sent.length, (await row(op, k)).state], [0, 'pending']); vc({}); await wait(R.startWave(op, { by: 'a' })); assert.equal((await row(op, k)).state, 'changed');
  } finally { G.store.snapshot = base; }
});

test('바꾸는 도중 그 등록이 다른 장비의 것이 되면(말이 갈려도 회차가 아는 번호가 없으면) 새 비밀번호를 적지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.94.12.1'; const k = addI('SW1', ip, { serviceTag: 'TAGWAA1' }); const op = await run('sw', [k], { during: async () => { const box = fleet.get(ip); IDR.updateServer('SW1', { serviceTag: 'TAGWBB2' }); addI('SW1b', ip, { serviceTag: 'TAGWCC3', vcenterId: 'vcD' }); fleet.set(ip, box); } });
  assert.notEqual(fleet.get(ip).root, 'OLD-1'); assert.equal(G.idracOf(k).password, 'OLD-1', JSON.stringify(await row(op, k)));
});

test('공통 iDRAC 계정 — 그 계정을 쓰는 서버의 장비가 갈리면 확인된 것으로 치지 않고 건너뜀으로 센다 · 갈림이 풀리면 갱신한다', { timeout: 60_000 }, async () => {
  const { KS, C, acct } = G; const NEW = 'New#Shared-Value-77'; const ip = '10.94.13.1'; const id = acct('ci77', 'idrac', 'root', 'OLD-1'); const k = addI('SH1', ip, { serviceTag: 'TAGHAA7' }); KS.noteAccountCopies(id, ['SH1']); const op = await run('sh', [k], { value: NEW }); addI('SH1b', ip, { serviceTag: 'TAGHBB8', vcenterId: 'vcD' });
  let s = await close(op); assert.deepEqual([s.idracAccounts.updated, s.idracAccounts.stale, KS.accountById(id).password], [0, 1, 'OLD-1']); IDR.removeServersBatch(['SH1b']); s = await C.syncSharedForOp(op, { by: 't' }); assert.deepEqual([s.idracAccounts.updated, KS.accountById(id).password], [1, NEW]);
});
