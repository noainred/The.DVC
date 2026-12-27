// 랙 실장도 — 2026-12-23 76회차 S 축: 비밀번호를 보낼 자리와 장비를 가르는 규칙의 남은 구멍.
//   R76S-1(74회차 전부터): 점검중 · 수집 끔인 vCenter 는 호스트 목록이 없어 늘 '못 읽음' 이라, 담당 엣지를 빼거나 바꾼 뒤에도 앞 엣지가 새 비밀번호를 받았다.
//   R76S-2 · S-4(75회차가 만듦): 주소가 바뀐 서버가 한 대만 섞이면 못 본 서버의 재검증이 말없이 끝났고, 답이 없는 서버에는 하루 25번 값을 되풀이해 넣었다.
//   R76S-3 · S-5: 엣지가 밀어 올린 목록 · 엣지로 옮기는 중인 항목은 장비 교체를 몰라 앞 장비의 비밀번호가 새 장비로 갔다. R76S-6(75회차가 만듦): 엣지가 올린 태그 하나로 다른 법인의 저장 비밀번호를 덮었다.
//   L 축 — R76L-2(74회차가 만든 관문의 구멍): 호스트 목록을 못 읽는 동안 변경을 막지 않아 새 비밀번호가 옛 관리 주소로 갔다. 나머지 L 축은 rackR76Lfix1223.
//   R76S-7: 담당을 정할 수 없는 법인의 AD 읽기 계정을 이 포탈이 보냈다. S-8 · S-9 는 시험이 없던 규칙이다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr76s', { edge: 'Edge-A' }); const { S, R, DB, St, IDR, store, fleet, sent, hook, targets, note, run, close, reverify, addI, addB } = G;
const Q = await import(`${S}/pwrotate/edgeOps.js`); const W = await import(`${S}/agent/pwrotateWorker.js`); const N = await import(`${S}/pwrotate/nowAt.js`); const INV = await import(`${S}/central/inventory.js`);
const RI = await import(`${S}/collector/remoteInventory.js`); const FL = await import(`${S}/central/fleet.js`); const A = await import(`${S}/pwrotate/ad.js`); const IINV = await import(`${S}/idrac/invCache.js`);
const F = path.join(G.tmp, 'vcenters.json'); const VC0 = fs.readFileSync(F, 'utf8'); const db = await DB.pwDb();
/* 엣지 — 받은 묶음을 got 에 적는다. mode: 'lost' = 실행했는데 오류로 회신 · 'omit' = 실행했는데 결과를 빼고 회신. edgeSnap = 그 엣지가 보는 호스트 목록 */
const got = []; let mode = ''; let edgeSnap = null; let busy = false; let hold = false; let refuse = ''; let after1 = null;   // refuse = 묶음을 시작하지 않는 엣지 · after1 = 묶음 하나를 돌린 뒤
const pump = setInterval(async () => {
  if (busy || hold) return; busy = true;
  try {
    for (const agent of ['Edge-A', 'Edge-B', 'Edge-Z']) for (const j of Q.takeEdgeJobs(agent, { startAck: true })) {
      if (agent === refuse) { Q.completeEdgeJob(j.id, agent, { ok: false, notStarted: true, reason: '흉내' }); continue; }
      if (!Q.startEdgeJob(j.id, agent).go) continue; if (j.kind === 'ad') { got.push([agent, 'ad', j.secretArgs?.password]); Q.completeEdgeJob(j.id, agent, { ok: true, complete: true, computers: [] }); continue; }
      got.push([agent, j.kind, JSON.stringify(j.secretArgs || {})]); const cur = store.snapshot; if (edgeSnap) store.snapshot = edgeSnap; let r; try { r = await W.runPwRotateJob(j, { receivedAt: Date.now(), _syncEdge: async () => null }); } finally { store.snapshot = cur; }
      Q.completeEdgeJob(j.id, agent, mode === 'lost' ? { ok: false, reason: '회신 실패 흉내' } : mode === 'omit' ? { ...r, results: [] } : r); after1?.();
    }
  } finally { busy = false; }
}, 5);
after(() => { clearInterval(pump); G.done(); });
const row = async (op, k) => (await targets(op)).get(k); const first = async (op, k) => ((await row(op, k)).detail || '').split(' · ')[0]; const to = (h) => sent.filter(([x]) => x === h);
const cfg = (id) => JSON.parse(db.get('SELECT cfg FROM ops WHERE id = ?', id).cfg); const over = (id) => !!cfg(id).reverifiedAt; const due = (id) => { db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", Date.now() - 1000, id); };
const real = Date.now; const warn = console.warn; const told = [];
/** 재검증 때가 된 지 h 시간 뒤의 주기 한 번 — 그동안 나간 로그인 수. */
const at = async (id, h, { restart = false } = {}) => { if (restart) R._resetRunnerForTest(); Date.now = () => real() + h * 3_600_000; console.warn = (...x) => { told.push(x.join(' ')); }; const n = sent.length; try { await R.tick(); for (let i = 0; i < 400 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 5); }); } finally { Date.now = real; console.warn = warn; } assert.equal(R.isRunning(id), false); return sent.length - n; };
const vcEdit = (id, o) => fs.writeFileSync(F, JSON.stringify({ vcenters: JSON.parse(fs.readFileSync(F, 'utf8')).vcenters.map((v) => (v.id === id ? { ...v, ...o } : v)) }));
const conflict = () => INV.setInventory('vcE', { hosts: [], vms: [] }, 'Edge-Z', Date.now());

test('R76S-1 · L-2 호스트 목록을 지금 읽지 못하는 vCenter(점검중 · 수집 끔 · 끊김)의 호스트 — 담당이 바뀌었든 그대로든 비밀번호를 보내지 않고 대기로 둔다 · vCenter 가 돌아오면 지금 맡은 곳에서 한다', { timeout: 60_000 }, async () => {
  const base = store.snapshot; const host = (n) => ({ id: `vcE:host-${n}`, name: `esx${n}`, vcenterId: 'vcE', mgmtIp: `10.90.1.${n}`, serviceTag: `ESX${n}` }); const away = (st) => { store.snapshot = { ...base, hosts: [], vcenters: base.vcenters.map((v) => (v.id === 'vcE' ? { ...v, status: st } : v)) }; };
  const agents = () => got.filter(([, kind]) => kind === 'change').map(([a]) => a).join(); let n = 0;
  const go = async (st, own, queued) => {
    n += 1; const h = host(n); const k = `esxi:${h.id}`; fleet.set(h.mgmtIp, { root: 'OLD-1' }); edgeSnap = { ...base, hosts: [h] }; store.snapshot = edgeSnap; const move = () => { away(st); own(); };
    const op = await run(`s1-${n}`, [k], { kind: 'esxi', between: () => { got.length = 0; if (!queued) { move(); return; } hold = true; setTimeout(() => { move(); hold = false; }, 60); } });
    const t = await row(op, k); const out = [t.state, agents(), await first(op, k), await note(op)];
    store.snapshot = edgeSnap; got.length = 0; db.run('UPDATE op_targets SET rev_n = 2 WHERE op_id = ?', op); const w = await R.startWave(op, {}); await w.done; assert.equal(db.get('SELECT rev_n FROM op_targets WHERE op_id = ?', op).rev_n, null, '바꾼 뒤의 재검증은 새 차례인데 앞 차례의 횟수가 남았다'); out.push([(await row(op, k)).state, agents()].join()); fs.writeFileSync(F, VC0); INV.dropInventory('vcE'); store.snapshot = base; await close(op); return out;
  };
  try {
    for (const st of ['maintenance', 'disabled', 'unreachable']) { const r = await go(st, conflict); assert.deepEqual(r.slice(0, 2), ['pending', ''], st); assert.match(r[2], /^변경 안 함 — 이 호스트의 vCenter 를 지금 읽지 못해/); assert.match(r[3], /vCenter 를 지금 읽지 못하는 호스트에는 보내지 않았습니다/); assert.equal(r[4], 'pending,', '맡은 곳을 정할 수 없는데 보냈다'); }
    const q = await go('maintenance', () => vcEdit('vcE', { remoteAgent: 'Edge-B' }), true); assert.deepEqual(q.slice(0, 2), ['pending', ''], '줄 서 있는 사이 다른 엣지로 바꿨는데 앞 엣지가 받았다'); assert.match(q[3], /맡은 곳이 바뀌었거나/); assert.equal(q[4], 'changed,Edge-B');
    const b = await go('maintenance', () => vcEdit('vcE', { remoteAgent: 'Edge-B' })); assert.deepEqual([b[0], b[1], b[4]], ['pending', '', 'changed,Edge-B'], '새로 맡은 엣지로 가지 않았다');
    const same = await go('maintenance', () => {}); assert.deepEqual([same[0], same[1], same[4]], ['pending', '', 'changed,Edge-A'], '변경 뒤의 직접 로그인이 옛 관리 주소로 갈 수 있다');
  } finally { edgeSnap = null; store.snapshot = base; }
});

test('R76S-2 주소가 바뀐 서버가 섞여 있어도, 지금 못 읽는 vCenter 의 호스트는 돌아올 때까지 기다렸다가 재검증한다(하루까지)', { timeout: 60_000 }, async () => {
  const base = store.snapshot; St.saveSettings({ ...St.loadSettings(), concurrency: 1 }); const mk = async (tag, x) => {
    const H = [['vcC', 1], ['vcC', 2], ['vcD', 3]].map(([vc, i]) => ({ id: `${vc}:host-${x}${i}`, name: `e${x}${i}`, vcenterId: vc, mgmtIp: `10.90.${x}.${i}`, serviceTag: `T${x}${i}` })); const ks = H.map((h) => `esxi:${h.id}`); store.snapshot = { ...base, hosts: H }; for (const h of H) fleet.set(h.mgmtIp, { root: 'OLD-1' });
    const op = await run(tag, ks, { kind: 'esxi' }); await close(op); due(op); const moved = { ...H[1], mgmtIp: `10.90.${x}.99` }; return { H, ks, op, off: { ...base, hosts: [H[0], moved], vcenters: base.vcenters.map((v) => (v.id === 'vcD' ? { ...v, status: 'unreachable' } : v)) }, on: { ...base, hosts: [H[0], moved, H[2]] } };
  };
  try {
    const a = await mk('s2-1', 2); store.snapshot = a.off; assert.deepEqual([await at(a.op, 0), over(a.op)], [1, false]); assert.deepEqual([await at(a.op, 2), over(a.op)], [0, false], '못 본 호스트가 남았는데 끝난 것으로 적었다');
    assert.match(await first(a.op, a.ks[1]), /^재검증 안 함 — 회차를 만든 뒤 서버의 접속 주소가/); store.snapshot = a.on; assert.deepEqual([await at(a.op, 6), over(a.op)], [1, true]); assert.match(await first(a.op, a.ks[2]), /^재검증 통과/); assert.match(await first(a.op, a.ks[1]), /^재검증 안 함 — 회차를/);
    const b = await mk('s2-2', 3); store.snapshot = b.off; await at(b.op, 0); assert.deepEqual([await at(b.op, 25), over(b.op)], [0, true], '하루가 지났는데 영영 기다린다'); assert.match(await first(b.op, b.ks[2]), /^재검증 안 함 — 이 호스트의 vCenter 를 지금 읽지 못해/);
  } finally { store.snapshot = base; }
  // 맡은 곳을 정할 수 없는 iDRAC + 주소가 바뀐 iDRAC — 볼 서버가 처음부터 한 대도 없다
  const [m, w] = [addI('S2M', '10.90.4.1'), addI('S2W', '10.90.4.2', { vcenterId: 'vcE' })]; const op = await run('s2-3', [m, w]); await close(op); due(op); IDR.updateServer('S2M', { host: 'https://10.90.4.99', password: 'OLD-1' }); conflict();
  assert.deepEqual([await at(op, 0), over(op)], [0, false]); assert.match(await first(op, m), /^재검증 안 함 — 회차를 만든 뒤/); assert.doesNotMatch(await first(op, w), /재검증/, '미룬 서버에 다시 누르라고 적지 않는다'); INV.dropInventory('vcE'); assert.deepEqual([await at(op, 2), over(op)], [1, true]); assert.match(await first(op, w), /^재검증 통과/);
});

test('R76S-4 값이 갔을 수 있는데 답이 없는 서버는 세 번까지만 자동으로 다시 본다(포탈을 다시 켜도) · 닿지 못한 서버는 하루까지 계속 본다', { timeout: 60_000 }, async () => {
  const mk = async (id, ip, o) => { const k = addI(id, ip, o); const op = await run(`s4-${id}`, [k]); await close(op); due(op); return { op, k, ip }; }; const loop = async (x, hs, o) => { let n = 0; for (const h of hs) n += await at(x.op, h, o); return n; }; const hours = [...Array(27).keys()].map((h) => h + h / 60);
  const slow = await mk('S4a', '10.90.5.1'); hook.login = (h) => (h === slow.ip ? 'timeout' : null); assert.equal(await loop(slow, hours.slice(0, 2)), 2); assert.equal(over(slow.op), false); assert.equal(await first(slow.op, slow.k), '재검증 못 함 — 서버가 답하지 않았습니다 — 값이 전달됐을 수 있습니다');
  assert.equal(await loop(slow, hours.slice(2)), 1); assert.equal(over(slow.op), true); assert.equal(await first(slow.op, slow.k), '재검증 못 함 — 서버가 답하지 않았습니다 — 값이 전달됐을 수 있습니다(3번 해 봤습니다 — 자동으로는 더 넣지 않습니다)'); assert.equal((await row(slow.op, slow.k)).state, 'changed');
  const again = await mk('S4b', '10.90.5.2'); hook.login = (h) => (h === again.ip ? 'timeout' : null); assert.equal(await loop(again, [0, 1, 2, 3, 4, 5].map((i) => i / 6), { restart: true }), 3, '포탈을 다시 켤 때마다 처음부터 센다');
  const off = await mk('S4c', '10.90.5.3'); hook.login = (h) => (h === off.ip ? 'unreachable' : null); assert.equal(await loop(off, hours.slice(0, 6)), 6); assert.equal(over(off.op), false); assert.equal(await first(off.op, off.k), '재검증 못 함 — 서버에 닿지 못했거나 비밀번호를 보내기 전에 멈췄습니다(닿는데도 그러면 로그인 방식/vCenter 계정/인증서 승인을 확인하세요)'); assert.equal(await at(off.op, 25), 1); assert.equal(over(off.op), true, '하루가 지났는데 영영 본다');
  // 두 대가 섞여 있으면 — 세 번째에 끝난 서버는 다시 보지 않고(본 시각을 적는다), 콘솔은 더 볼 대수만 말한다 · 혼자면 세 번째에 회차가 끝난다
  const solo = await mk('S4i', '10.90.5.9'); hook.login = (h) => (h === solo.ip ? 'timeout' : null); await loop(solo, [0, 1.1, 2.2]); assert.equal(over(solo.op), true, '더 볼 서버가 없는데 끝나지 않았다');
  const [k1, k2] = [addI('S4j', '10.90.5.10'), addI('S4k', '10.90.5.11')]; const op2 = await run('s4-two', [k1, k2]); await close(op2); due(op2); hook.login = (h) => (h === '10.90.5.10' ? 'timeout' : h === '10.90.5.11' ? 'unreachable' : null); await loop({ op: op2 }, [0, 1.1]); told.length = 0; await at(op2, 2.2, { restart: true });
  assert.equal(told.filter((x) => x.includes('재검증하지 못한 서버')).join(), '[pwrotate] 재검증하지 못한 서버 1대 — 자동으로 다시 봅니다: 까닭은 대상의 메모'); sent.length = 0; await loop({ op: op2 }, [3.3, 4.4, 5.5]); assert.deepEqual([to('10.90.5.10').length, to('10.90.5.11').length, over(op2)], [0, 3, false]); hook.login = null; await at(op2, 6.6); assert.equal(over(op2), true);
  // 사이에 닿으면 센 것을 비운다 — 다음 차례(다시 정한 재검증)는 처음부터 센다
  const mid = await mk('S4d', '10.90.5.4'); hook.login = (h) => (h === mid.ip ? 'timeout' : null); await loop(mid, [0, 1.1]); hook.login = null; assert.equal(await at(mid.op, 2.2), 1); assert.equal(over(mid.op), true); assert.equal(db.get('SELECT rev_n FROM op_targets WHERE op_id = ?', mid.op).rev_n, null);
  db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", real() + 3 * 3_600_000, mid.op); hook.login = (h) => (h === mid.ip ? 'timeout' : null); assert.equal(await loop(mid, [4, 5.1, 6.2, 7.3, 8.4]), 3); hook.login = null; assert.equal(over(mid.op), true);
});

test('R76S-4 엣지가 실행한 뒤 오류로 회신했거나 결과를 빠뜨려도 세 번까지다 · 가져가지 않은 것은 세지 않는다 · 사람이 누른 것도 세지 않는다', { timeout: 60_000 }, async () => {
  const mk = async (id, ip) => { const k = addI(id, ip, { vcenterId: 'vcE' }); const op = await run(`s4-${id}`, [k]); await close(op); due(op); return { op, k, ip }; }; const loop = async (x, m, hs) => { mode = m; let n = 0; try { for (const h of hs) n += await at(x.op, h); } finally { mode = ''; } return n; }; const H = [0, 1.1, 2.2, 3.3, 4.4, 5.5];
  const lost = await mk('S4e', '10.90.6.1'); assert.equal(await loop(lost, 'lost', H), 3); assert.equal(await first(lost.op, lost.k), '재검증 못 함 — 엣지가 실행 오류로 회신했습니다(3번 해 봤습니다 — 자동으로는 더 넣지 않습니다)'); assert.equal(over(lost.op), true);
  const omit = await mk('S4f', '10.90.6.2'); assert.equal(await loop(omit, 'omit', H), 3); assert.equal(await first(omit.op, omit.k), '재검증 못 함 — 결과를 받지 못했습니다(3번 해 봤습니다 — 자동으로는 더 넣지 않습니다)');
  const idle = await mk('S4g', '10.90.6.3'); hold = true; const cut = setInterval(() => Q.cancelQueuedEdgeJobs(idle.op, '꺼진 엣지'), 5); try { for (const h of H) assert.equal(await at(idle.op, h), 0); } finally { clearInterval(cut); hold = false; } assert.equal(over(idle.op), false); assert.match(await first(idle.op, idle.k), /^재검증 못 함 — 꺼진 엣지.*\(자동으로 다시 봅니다\)$/); assert.equal(await at(idle.op, 7), 1); assert.equal(over(idle.op), true);
  const hand = await mk('S4h', '10.90.6.4'); hook.login = (h) => (h === hand.ip ? 'timeout' : null); for (let i = 0; i < 4; i += 1) await reverify(hand.op); assert.equal(over(hand.op), false); assert.equal(await first(hand.op, hand.k), '재검증 못 함 — 서버가 답하지 않았습니다 — 값이 전달됐을 수 있습니다'); hook.login = null; assert.equal(await at(hand.op, 0), 1); assert.match(await first(hand.op, hand.k), /^재검증 통과/);
});

const later = (ms, fn) => { Date.now = () => real() + ms; try { return fn(); } finally { Date.now = real; } };
const PULL = (tag, ip, o = {}) => RI.setCollectorServers('Edge-A', 'KR-EDGE', tag ? [{ id: ip, name: 'e', host: `https://${ip}`, vcenterId: 'vcE', serviceTag: tag, type: 'idrac', inv: { system: { serviceTag: tag }, collectedAt: Date.now() }, ...o }] : []);
/** 지금 엣지는 '장비가 답한 태그 · 몇 초 전' 을 함께 싣는다(77회차 — dev). dev: null = 옛 엣지. */
const PUSH = (tag, ip, { agent = 'Edge-A', verified = true, dev = { tag, read: true, age: 0 } } = {}) => FL.setEdgeFleet(agent, tag ? [{ fleetId: tag, name: 'e', serviceTag: tag, model: 'R750', vcenterId: 'vcE', source: 'idrac', mgmtHost: ip, ...(dev ? { dev } : {}) }] : [], new Date().toISOString(), { verified });

test('R76S-3 · 77회차 엣지가 목록을 밀어 올리기만 해도 장비 교체를 안다 — 당겨 온 것과 다르면 장비가 나중에 답한 것 · 다른 엣지의 것 · 확인되지 않은 이름의 것은 보지 않는다', { timeout: 60_000 }, async () => {
  const ip = '10.90.7.1'; const M = 60_000; const key = addI('S3', ip, { vcenterId: 'vcE', serviceTag: 'TAGAAA1' }); const see = async () => { const d = (await N.nowIndex(db)).device(G.idracOf(key)); return d.split ? `갈림:${[...d.tags].sort()}` : d.tag; }; PUSH('TAGAAA1', ip); const op = await run('s3-1', [key]); await close(op); const old = fleet.get(ip).root;
  try {
    // 비밀번호를 보낼 때도 그 시각이다(엣지가 답한 때가 등록보다 앞설 수 없게 몇 분 뒤로 옮겨 본다)
    fleet.set(ip, { root: 'FACT-9' }); Date.now = () => real() + 5 * M; PUSH('TAGBBB2', ip, { dev: null }); assert.equal(await see(), '갈림:tagaaa1,tagbbb2', '옛 엣지 — 언제 읽은 태그인지 모른다'); sent.length = 0; assert.match((await reverify(op)).err, /지금 재검증할 수 없는 1대/); assert.match(await first(op, key), /^재검증 안 함 — .*서비스 태그가 엇갈/); assert.equal(to(ip).length, 0);
    PUSH('TAGBBB2', ip); IINV.setInventory('S3', { system: { serviceTag: 'TAGBBB2' }, collectedAt: Date.now() });   // 이 시험의 엣지는 같은 프로세스라 등록부도 같다 — 엣지가 자기 장비에서 읽은 것
    assert.equal(await see(), 'tagbbb2'); sent.length = 0; await reverify(op); assert.equal(to(ip).length, 0); assert.match(await first(op, key), /^재검증 안 함 — 회차를 만들 때와 장비 번호/);
    const op2 = await run('s3-2', [key], { candidates: ['FACT-9'] }); assert.equal((await row(op2, key)).state, 'changed'); assert.equal(to(ip).some(([, , p]) => p === old), false, '앞 장비의 지금 비밀번호가 새 장비로 갔다'); await close(op2);
  } finally { Date.now = real; }
  const T = async (ms, fn) => { Date.now = () => real() + ms; try { fn?.(); return await see(); } finally { Date.now = real; } };
  await T(10 * M, () => PULL('TAGCCC3', ip)); assert.equal(await T(15 * M, () => PUSH('TAGDDD4', ip)), 'tagddd4'); assert.equal(await T(20 * M, () => PULL('TAGCCC3', ip)), 'tagccc3'); assert.equal(await T(20 * M, () => PULL('', ip)), 'tagddd4');
  assert.equal(await T(20 * M, () => PUSH('', ip)), 'tagaaa1'); assert.equal(await T(20 * M, () => PUSH('TAGEEE5', ip, { agent: 'Edge-Z' })), 'tagaaa1'); assert.equal(await T(20 * M, () => PUSH('TAGFFF6', ip, { verified: false })), 'tagaaa1'); assert.equal(await T(20 * M, () => PUSH('TAGGGG7', '10.90.7.2')), 'tagaaa1');
  assert.equal(await T(20 * M, () => PUSH('TAGHHH8', `${ip}:8443`)), 'tagaaa1', '포트가 다른 접속처다'); assert.equal(await T(20 * M, () => PUSH('TAGJJJ1', ip)), 'tagjjj1');
  later(20 * M, () => { PUSH('TAGKKK1', '10.90.7.3', { agent: 'Edge-Q', verified: false }); assert.equal(FL.edgeFleetShared('Edge-Q'), null, '확인되지 않은 이름의 목록'); assert.equal(FL.edgeFleetShared('Edge-A').list.length, 1); });
  assert.equal(await T(51 * M), 'tagaaa1', '반 시간 넘게 올리지 않은 엣지의 옛 목록'); assert.equal(await T(51 * M, () => PUSH('TAGIII9', ip, { agent: 'edge-a' })), 'tagiii9', '이름의 대소문자만 다른 같은 엣지'); await T(51 * M, () => PUSH('', ip, { agent: 'edge-a' }));
});

test('R76S-5 엣지로 옮기는 중이라 보관한 iDRAC 도 맡을 엣지가 올린 태그를 본다 · 올린 것이 없으면 보관할 때 장비가 답한 태그', { timeout: 60_000 }, async () => {
  const ip = '10.90.8.1'; const key = addI('S5', ip, { vcenterId: 'vcE', serviceTag: 'TAGAAA1' }); PULL('TAGAAA1', ip); const op = await run('s5-1', [key]); await close(op); fleet.set(ip, { root: 'FACT-9' }); later(1000, () => PULL('TAGBBB2', ip)); G.hold('s5', { idrac: key });
  const held = () => G.HOLD.heldEntries('idrac')[0]; assert.equal((await N.nowIndex(db)).device(held()).tag, 'tagbbb2'); sent.length = 0; await reverify(op); assert.equal(to(ip).length, 0, '새 장비가 앞 장비의 비밀번호를 받았다'); assert.equal((await row(op, key)).state, 'changed'); assert.match(await first(op, key), /^재검증 안 함 — 회차를 만들 때와 장비 번호/);
  PULL('', ip); assert.equal((await N.nowIndex(db)).device(held()).tag, 'tagaaa1');
});

test('R76S-6 엣지가 올린 태그로 다른 법인의 등록을 같은 장비로 보지 않는다 — 저장 비밀번호는 그대로 · 이 포탈이 아는 태그가 같으면 함께 갱신', { timeout: 60_000 }, async () => {
  const ip = '10.90.9.1'; const a = addI('S6a', ip, { serviceTag: 'TAGAAA1' }); const b = addI('S6b', ip, { vcenterId: 'vcE', serviceTag: 'TAGBBB2', password: 'EDGE-PW' }); later(1000, () => PULL('TAGAAA1', ip)); assert.equal((await N.nowIndex(db)).device(G.idracOf(b)).tag, 'tagaaa1', '엣지가 올린 태그가 거짓이다');
  const op = await run('s6-1', [a]); assert.equal((await row(op, a)).state, 'changed'); assert.equal(G.idracOf(b).password, 'EDGE-PW', '엣지 법인의 저장 비밀번호를 덮었다'); await close(op); PULL('', ip);
  const c2 = addI('S6c', ip, { vcenterId: 'vcE', serviceTag: 'TAGAAA1' }); let op3 = await run('s6-3', [a], { candidates: [fleet.get(ip).root] }); assert.equal(G.idracOf(c2).password, 'OLD-1', '같은 엣지 · 같은 주소에 다른 태그의 등록(S6b)이 있다'); assert.match((await row(op3, a)).detail, /같은 주소의 다른 등록\(‘S6c’\)은 서비스 태그가 엇갈려/); await close(op3); assert.equal(G.IDR.removeServer('S6b').ok, true);
  const c = c2; fleet.set(ip, { root: 'OLD-1' }); const op2 = await run('s6-2', [a]); assert.equal(G.idracOf(c).password, fleet.get(ip).root, '등록된 태그까지 같은 둘째 등록'); await close(op2);
});

test('R76S-7 AD 읽기 계정 — 담당 엣지가 어긋났거나 없는 법인에서는 어디로도 비밀번호를 보내지 않고 까닭을 말한다', { timeout: 60_000 }, async () => {
  const link = { baseDn: 'DC=corp,DC=invalid', bindDn: 'CN=reader,DC=corp,DC=invalid', domain: 'corp.invalid', password: 'AD-READER-1' }; for (const c of ['vcC', 'vcE']) assert.notEqual((await A.saveLink(c, { url: `ldaps://ad.${c.toLowerCase()}.invalid`, ...link })).ok, false);
  const here = []; const ask = async (c) => { got.length = 0; here.length = 0; const r = await A.syncCorp(c, { _fetch: async (_x, pw) => { here.push(pw); return { ok: true, complete: true, computers: [] }; } }); return [r.ok, here.length, got.filter(([, k]) => k === 'ad').map(([e]) => e).join(), r.reason || '']; };
  assert.deepEqual(await ask('vcC'), [true, 1, '', '']); assert.deepEqual(await ask('vcE'), [true, 0, 'Edge-A', '']);
  try { conflict(); const r = await ask('vcE'); assert.deepEqual(r.slice(0, 3), [false, 0, '']); assert.match(r[3], /맡은 곳\(이 포탈이나 법인 엣지\)을 정할 수 없어 읽지 않았습니다/); INV.dropInventory('vcE'); vcEdit('vcE', { remoteAgent: '' }); const none = await ask('vcE'); assert.deepEqual([...none.slice(0, 3), none[3]], [false, 0, '', r[3]], '담당 엣지를 비운 법인도 까닭은 같다'); } finally { fs.writeFileSync(F, VC0); INV.dropInventory('vcE'); }
  assert.equal(db.get("SELECT last_ok FROM ad_links WHERE corp = 'vcE'").last_ok, 0); assert.equal((await ask('vcE'))[0], true);
});

test('R76S-8 물리 서버의 둘째 등록은 같은 엣지가 맡은 것만 같은 자리다 — 같은 법인 · 같은 사설 주소라도 다른 엣지의 서버는 그대로 둔다', { timeout: 60_000 }, async () => {
  const ip = '10.90.10.1'; const c = addB('s8-c', ip); const e = addB('s8-e', ip, { agent: 'Edge-A', password: 'EDGE-PW' }); const twin = addB('s8-c2', ip); fleet.set(ip, { root: 'OLD-1' });
  const op = await run('s8-1', [c]); assert.equal((await row(op, c)).state, 'changed'); assert.equal(G.osOf(e).password, 'EDGE-PW'); assert.equal(G.osOf(twin).password, fleet.get(ip).root); await close(op);
});

test('R76S-9 회차 도중 vCenter 등록부가 깨져도 물리 서버의 회차는 돈다(그 서버의 맡은 곳은 vCenter 가 정하지 않는다) · iDRAC 은 멈춘다', { timeout: 60_000 }, async () => {
  const broken = () => fs.writeFileSync(F, '{깨진 파일'); const err = console.error; console.warn = () => {}; console.error = () => {};
  try { const b = addB('s9', '10.90.11.1'); const op = await run('s9-1', [b], { between: broken }); assert.equal((await row(op, b)).state, 'changed'); assert.notEqual(fleet.get('10.90.11.1').root, 'OLD-1'); fs.writeFileSync(F, VC0);
    const i = addI('S9I', '10.90.11.2'); const op2 = await run('s9-2', [i], { between: broken }).catch((e) => e); assert.equal(fleet.get('10.90.11.2').root, 'OLD-1', op2?.message); } finally { fs.writeFileSync(F, VC0); console.warn = warn; console.error = err; }
});

test('R76 재검증이 도는 사이 맡은 엣지가 바뀌었는데 새 엣지가 시작하지 않으면 — 아직 보내지 않은 서버에도 그 까닭을 적는다', { timeout: 60_000 }, async () => {
  St.saveSettings({ ...St.loadSettings(), concurrency: 1, batchSize: 1 }); const ks = ['a', 'b', 'c'].map((x, i) => addI(`MV${x}`, `10.90.19.${i + 1}`, { vcenterId: 'vcE' })); const op = await run('mv', ks); await close(op); due(op); got.length = 0;
  try { after1 = () => { after1 = null; vcEdit('vcE', { remoteAgent: 'Edge-B' }); }; refuse = 'Edge-B'; await at(op, 0); } finally { refuse = ''; after1 = null; }
  assert.deepEqual([got.map(([a]) => a), over(op)], [['Edge-A'], false]); assert.match(await first(op, ks[0]), /^재검증 통과/); for (const k of ks.slice(1)) assert.match(await first(op, k), /^재검증 못 함 — 법인 엣지\(‘Edge-B’\)가 .*\(자동으로 다시 봅니다\)$/, k);
  got.length = 0; await at(op, 2); assert.deepEqual([got.map(([a]) => a), over(op)], [['Edge-B', 'Edge-B'], true]); fs.writeFileSync(F, VC0);
});
