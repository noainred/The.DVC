// 랙 실장도 72회차 ↔ main v3.121.0 병합(2026-12-22) — 같은 날 따로 만든 두 규칙이 같은 함수를 고쳤다. 합치며 맞춘 자리를 고정한다.
//   72회차: 원장의 비밀번호는 그 값을 **확인한 접속처**의 것이다(endpoint.js) · main v3.118: 같은 값 거절 · 짝(같은 서버의 다른 통로) 메모 · 경유 값 순서 · 작전 단위 공통 값 갱신.
//   맞추지 않으면: 앞 장비의 값과 같다고 새 장비의 새 값을 거절한다 · 다른 주소에서 바꾼 짝 때문에 불일치가 차단기에서 빠진다 · 앞 장비에서 통한 값을 경유 근거로 쓴다 ·
//   주소가 바뀐 서버를 '이 작전에서 검증됨' 으로 세어 공통 계정을 바꾼다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rackm3121-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
const S = '../src/pwrotate';
const O = await import(`${S}/ops.js`); const R = await import(`${S}/runner.js`); const X = await import(`${S}/exec.js`); const L = await import(`${S}/ledger.js`);
const CS = await import(`${S}/credsync.js`); const St = await import(`${S}/settings.js`); const T = await import(`${S}/targets.js`); const E = await import(`${S}/endpoint.js`);
const BM = await import('../src/bmstor/registry.js'); const DB = await import(`${S}/db.js`); const db = await DB.pwDb();
St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 0 });
after(() => { DB._closePwDbForTest(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

/* ── 가짜 서버 — **주소**마다 하나(대상 번호가 아니라). 주소가 바뀌면 다른 서버다 ── */
const OLD = 'Old#Pass1-admin'; const hosts = new Map();
let onCheck = null;   // 확인 로그인 도중 한 번 부를 일
const chan = () => ({
  async open(t, account, password) {
    const f = onCheck; onCheck = null; f?.();
    const sv = hosts.get(t.host); if (!sv) return { login: 'unreachable' };
    if (sv[account] !== password) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: 'linux',
      async probe(accts) { const o = {}; for (const a of accts) o[a] = sv[a] != null ? 'local' : 'missing'; return { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'sudo-nopasswd', accounts: o, uses: {} }; },
      async trySudo() { return 'not-allowed'; }, async trySu(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; }, async trySuDropped(a, pw) { return sv[a] === pw ? 'ok' : 'reject'; },
      async change(p) { sv[p.account] = p.newValue; return { ok: true }; }, rekey() {}, async close() {} } };
  },
  async validate(t, a, pw) { return hosts.get(t.host)?.[a] === pw ? 'ok' : 'reject'; },
});
X._setChannelsForTest(() => ({ ssh: chan(), guest: chan() }));
const base = (o) => ({ family: 'linux', noChannel: '', vcenterId: 'vc1', corp: 'vc1', corpName: 'vc1', exec: 'local', ad: 'unknown', ...o });
const bm = (id, ip, o = {}) => base({ key: `bm:${id}`, kind: 'bm-linux', channel: 'ssh', name: `${id}-bm`, hostName: `${id}-bm`, ip, port: 22, ...o });
const vm = (id, ip, o = {}) => base({ key: `vm:vc1:${id}`, kind: 'vm-linux', channel: 'guest', name: `${id}-vm`, hostName: `${id}-vm`, ip, port: 0, moref: 'vm-1', ...o });
const linked = (rows) => { const tw = T.twinIndex(rows); return rows.map((r) => ({ ...r, twin: tw.get(r.key) || null })); };
const mk = async (campaign, rows, o = {}) => ({ ...(await O.createOp({ campaign, kind: 'os', method: 'random', candidates: [OLD], accounts: { linuxLogin: ['admin'] }, pilotCount: 5, ...o }, { by: 'alice', _targets: { rows } })), campaign });
const pre = async (op) => { const r = await R.startPrecheck(op.id); await r.done; };
const run = async (op, secrets = {}) => { await pre(op); const p = await R.makePlan(op.id, secrets, { by: 'alice' }); if (p.ok) { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true }); await w.done; } return p; };
const one = (v) => ({ single: { values: { '*': v } } });
const row = (op, key) => db.get('SELECT * FROM op_targets WHERE op_id = ? AND key = ?', op.id, key);

test('같은 값 거절 — 앞 장비에서 확인한 값과 같다고 새 장비의 새 값을 거절하지 않는다(견주지 못한 수) · 주소가 그대로면 예전처럼 거절한다', async () => {
  const SAME = 'Same#Single-Value-77';
  for (const [id, moved] of [['sv1', true], ['sv2', false]]) {
    const a = `10.71.1.${moved ? 1 : 2}`; const b = moved ? '10.71.1.9' : a;
    hosts.set(a, { admin: OLD, root: 'Old#Root-1' }); hosts.set(b, hosts.get(b) || { admin: OLD, root: 'Old#Root-1' });   // root 는 sudo 로 들어가 바꾼다 — 지금 값을 확인한 적이 없어 접속처만이 근거다
    const op1 = await mk(`같은 값 ${id} 1`, [bm(id, a)], { method: 'single', singleScope: 'all' });
    assert.equal((await run(op1, one(SAME))).ok, true); assert.equal(row(op1, `bm:${id}`).state, 'changed'); await R.closeOp(op1.id, {});
    const op2 = await mk(`같은 값 ${id} 2`, [bm(id, b)], { method: 'single', singleScope: 'all' });
    const p = await run(op2, one(SAME));
    if (moved) { assert.equal(p.ok, true, JSON.stringify(p)); assert.equal(row(op2, `bm:${id}`).state, 'changed'); assert.equal(hosts.get(b).admin, SAME); } else { assert.equal(p.ok, false); assert.equal(p.sameServers, 1); }
    await R.closeOp(op2.id, { cancel: !moved });
  }
});

test('짝 메모 — 짝이 그 값을 **다른 주소에서** 바꿨으면 이 서버를 바꾼 것이 아니다(메모 · 표지 없음 — 차단기에 센다) · 같은 주소에서 바꿨으면 붙는다', async () => {
  for (let [id, was, hint, now = '10.71.2.9'] of [['tw1', '10.71.2.1', null], ['tw2', '10.71.2.9', 'twin'], ['tw3', '', null], ['tw4', '10.71.2.07', 'twin', '10.71.2.7']]) {   // tw4: 표기만 다른 같은 주소(73회차 R73W-8)
    const unknown = !was; was ||= now; hosts.clear(); hosts.set(was, { admin: OLD }); hosts.set(now, was === now ? { admin: OLD } : { admin: 'Somebody#Else-1' });
    const camp = `짝 ${id}`; const op1 = await mk(camp, [bm(id, was)]); await run(op1); assert.equal(row(op1, `bm:${id}`).state, 'changed'); await R.closeOp(op1.id, {});
    if (unknown) db.run('UPDATE ledger SET cur_ep = ? WHERE key = ?', '', `bm:${id}`);   // 어디서 확인했는지 모르는 옛 값
    const rows = linked([vm(id, now), bm(id, now)]); assert.equal(rows[0].twin.key, `bm:${id}`, '대상 목록은 지금 주소로 짝을 짓는다');
    const op2 = await mk(camp, [rows[0]]); await pre(op2); const t = row(op2, `vm:vc1:${id}`);
    assert.deepEqual([t.state === 'excluded' || t.pre_state === 'mismatch', t.hint], [true, hint], `${id} ${t.pre_state}/${t.pre_reason}`); assert.equal(/이미 변경됨/.test(t.detail || ''), !!hint);
    await R.closeOp(op2.id, { cancel: true });
  }
  // VM 은 주소가 바뀌어도 같은 VM 이다 — 짝이 VM 이면 확인한 주소를 견주지 않는다
  assert.equal((await L.campaignVerifiedKeys('짝 tw2', ['bm:tw2'], () => true)).size, 1); assert.equal((await L.campaignVerifiedKeys('짝 tw2', ['bm:tw2'], () => false)).size, 0);
  db.run("INSERT INTO ledger (key, account, cur, cur_ep, phase, campaign, updated_at) SELECT 'vm:vc1:tw2', account, cur, cur_ep, phase, campaign, updated_at FROM ledger WHERE key = 'bm:tw2'");
  assert.equal((await L.campaignVerifiedKeys('짝 tw2', ['vm:vc1:tw2'], () => false)).size, 1);
});

test('경유 값의 근거 — 다른 접속처에서 맞은 값 · 거부된 값은 세지 않는다(창 안의 거부 수는 가리지 않는다)', async () => {
  const a = await mk('경유 1', [bm('via', '10.71.3.1')]); const b = await mk('경유 2', [bm('via', '10.71.3.2')]);
  const fp = async (v) => L.fingerprint(v); const [ok1, ok2, no1] = [await fp('A#good-1'), await fp('B#good-2'), await fp('C#bad-3')];
  await L.recordAttempts(a.id, [{ key: 'bm:via', account: 'admin', fp: ok1, result: 'ok' }, { key: 'bm:via', account: 'admin', fp: no1, result: 'reject' }]);
  const at = (ip) => L.attemptState('bm:via', { ep: E.endpointOf('bm:via', 'ssh', { host: ip, port: 22 }) });
  let s1 = await at('10.71.3.1'); let s2 = await at('10.71.3.2');
  assert.deepEqual([s1.lastOk.get('admin'), s1.rejected.size, s1.rejectedRecent.size, s1.rejectsTotal], [ok1, 1, 1, 1]);
  assert.deepEqual([s2.lastOk.get('admin'), s2.rejected.size, s2.rejectedRecent.size, s2.rejectsTotal], [undefined, 0, 0, 1], '앞 장비의 결과다 — 상한 계산에만 든다');
  await L.recordAttempts(b.id, [{ key: 'bm:via', account: 'admin', fp: ok2, result: 'ok' }, { key: 'bm:via', account: 'admin', fp: no1, result: 'ok' }]);
  s1 = await at('10.71.3.1'); s2 = await at('10.71.3.2');
  assert.equal(s1.lastOk.get('admin'), ok1); assert.equal(s1.rejected.size, 1, '다른 장비에서 맞았다고 이 장비의 거부가 풀리지 않는다'); assert.equal(s2.lastOk.get('admin'), no1);
  for (const o of [a, b]) await R.closeOp(o.id, { cancel: true });
  // 부르는 두 곳(사전 점검 · 검증의 경유)이 모두 접속처를 넘긴다
  for (const f of ['ops.js', 'runner.js']) { const src = fs.readFileSync(new URL(`${S}/${f}`, import.meta.url), 'utf8'); assert.deepEqual([src.match(/attemptState\(/g).length, src.match(/attemptState\(t\.key, \{[^\n]*, ep \}\)/g)?.length], [1, 1], f); }
});

/* 공통 계정 하나를 쓰는 서버 등록부 · 게스트 공용 계정 — 저장 호출만 적는다 */
const deps = ({ servers = [], vms = [], held = [], saved = [], guestSaved = [] }) => ({
  bmstor: { registryLoadError: () => null, listBmServersRaw: () => servers }, hold: { heldEntries: (k) => (k === 'os' ? held : []), holdLoadError: () => null },
  keyStore: { keyStoreLoadError: () => null, accountById: () => ({ id: 'acc', kind: 'os', username: 'admin', password: 'stored-old', logon: '' }), accountFamily: () => 'linux', listAccountsRaw: () => [] },
  refs: { effectiveAccountOf: () => ({ accountId: 'acc', source: 'corp' }) }, saveAccountChecked: async (p) => { saved.push(p); return { ok: true }; },
  guestScans: { guestScansReadError: () => null, guestScansUndecryptable: () => 0, guestScanCredJobs: () => [], setGuestScanPassword: () => ({ ok: true }) }, store: { get: () => ({ vms }) },
  gpu: { gpuGuestSettingsLoadError: () => null, loadGpuGuestSettings: () => (vms.length ? { vcenters: { vc1: { username: 'admin', password: 'stored-old' } } } : { vcenters: {} }), saveGpuGuestSettings: (p) => { guestSaved.push(p); } },
  agentGpu: { gpuGuestConfigLoadError: () => null, listAssignedGpuGuestAgents: () => [], getAssignedGpuGuest: () => null, setAssignedGpuGuest: () => {} },
});

test('작전 단위 공통 값 — 같은 작전의 **다른 회차**가 검증한 서버도 지금 주소가 그 값을 확인한 곳이 아니면 검증된 것이 아니다 · 옮기는 중인 보관 항목도 쓰는 서버다', async () => {
  const SHARED = 'Shared#New-Value-55'; const single = { method: 'single', singleScope: 'all' };
  hosts.clear(); for (const h of ['10.71.4.1', '10.71.4.2']) hosts.set(h, { admin: OLD });
  const op1 = await mk('공통', [bm('sh1', '10.71.4.1')], single); assert.equal((await run(op1, one(SHARED))).ok, true); await R.closeOp(op1.id, {});
  const op2 = await mk('공통', [bm('sh2', '10.71.4.2')], single); assert.equal((await run(op2, one(SHARED))).ok, true); await R.closeOp(op2.id, {});
  const s1 = { id: 'sh1', host: '10.71.4.1', port: 22, os: 'linux', agent: '' }; const s2 = { ...s1, id: 'sh2', host: '10.71.4.2' };
  const go = async (o) => { const saved = []; const r = await CS.syncSharedForOp(op2.id, { by: 'x', _deps: deps({ ...o, saved }) }); assert.deepEqual(r.errors, []); return [r.accounts.updated, r.accounts.stale, saved.length]; };
  assert.deepEqual(await go({ servers: [{ ...s1, host: '10.71.4.77' }, s2] }), [0, 1, 0], '앞 회차 뒤에 주소가 바뀐 서버 — 새 장비는 이 값이 아니다');
  assert.deepEqual(await go({ servers: [{ ...s1, port: 2222 }, s2] }), [0, 1, 0]);
  assert.deepEqual(await go({ servers: [s2], held: [{ ...s1, host: '10.71.4.77' }] }), [0, 1, 0]); assert.deepEqual(await go({ servers: [s2], held: [s1] }), [1, 0, 1]);
  const keep = db.get("SELECT cur_ep FROM ledger WHERE key = 'bm:sh1'").cur_ep; db.run("UPDATE ledger SET cur_ep = '' WHERE key = 'bm:sh1'"); assert.deepEqual(await go({ servers: [s1, s2] }), [0, 1, 0], '어디서 확인했는지 모르면 갱신하지 않는다'); db.run("UPDATE ledger SET cur_ep = ? WHERE key = 'bm:sh1'", keep);
  assert.deepEqual(await go({ servers: [s1, s2] }), [1, 0, 1]);
});

test('작전 단위 공통 값 — 게스트 공용 계정: 같은 번호가 다른 VM 을 가리키게 됐으면(instanceUuid) 갱신하지 않는다 · 주소만 바뀐 VM 은 그대로 센다', async () => {
  hosts.clear(); hosts.set('10.71.5.1', { admin: OLD });
  const op = await mk('게스트', [vm('g1', '10.71.5.1', { uuid: 'UUID-A' })], { method: 'single', singleScope: 'all' }); assert.equal((await run(op, one('Guest#New-Value-66'))).ok, true); await R.closeOp(op.id, {});
  const go = async (o) => { const guestSaved = []; const r = await CS.syncSharedForOp(op.id, { _deps: deps({ vms: [{ id: 'vc1:g1', vcenterId: 'vc1', name: 'g1', guestOS: 'Rocky Linux', ...o }], guestSaved }) }); return [r.guestShared.updated, r.guestShared.stale, guestSaved.length]; };
  assert.deepEqual(await go({ instanceUuid: 'uuid-b', ipAddress: '10.71.5.1' }), [0, 0, 0], '이 회차가 검증한 VM 이 아니다'); assert.deepEqual(await go({ instanceUuid: 'uuid-a', ipAddress: '10.71.5.99' }), [1, 0, 1]);
});

test('닫힌 회차의 뒤늦은 검증 — 저장하지 못한 서버의 수만 회차 메모에 맞추고 상태 · 다른 글은 그대로 둔다', async () => {
  hosts.clear(); hosts.set('10.71.6.1', { admin: OLD });
  const sv = BM.saveBmServer({ name: 'cl1', host: '10.71.6.1', port: 22, username: 'admin', password: OLD, os: 'linux', vcenterId: 'vc1', mounts: ['/'] }); assert.equal(sv.ok, true, sv.reason); const id = sv.server.id; const key = `bm:${id}`;
  const op = await mk('닫힘', [bm(id, '10.71.6.1')]); await run(op); assert.equal(row(op, key).state, 'changed'); await R.closeOp(op.id, {});
  db.run("UPDATE ops SET note = '사람이 적은 메모' WHERE id = ?", op.id);
  // 결과를 모른 채 닫은 서버로 되돌린다 — 새 값은 서버에 있고, 그 사이 등록부의 주소가 바뀌었다
  const cur = (await L.currentValue(key, 'admin')).value; await L.planValues(op.id, op.campaign, [{ key, account: 'admin', value: `${cur}x`, name: 'cl1' }], { by: 'alice' }); await L.markSent(op.id, key, 'admin'); hosts.get('10.71.6.1').admin = `${cur}x`;
  const back = () => db.run("UPDATE op_targets SET state = 'sent', detail = NULL, accounts = ? WHERE op_id = ? AND key = ?", JSON.stringify([{ account: 'admin', state: 'sent' }]), op.id, key);
  const note = () => { const o = db.get('SELECT status, note FROM ops WHERE id = ?', op.id); return [o.status, o.note]; };
  const move = (host) => assert.equal(BM.saveBmServer({ ...BM.listBmServersRaw().find((s) => s.id === id), host, password: 'typed-again' }).ok, true);
  // 확인하기 전에 이미 바뀌었으면 옛 주소로 확인하지 않는다(74회차 — 모르는 채 둔다) · 확인하는 도중에 바뀌면 확인한 결과는 적고 저장만 하지 않는다
  move('10.71.6.99'); back(); let v = await R.startVerify(op.id); await v.done; assert.equal(row(op, key).state, 'sent'); assert.match(row(op, key).detail, /^검증 안 함 — 회차를 만든 뒤 서버의 접속 주소가/);
  move('10.71.6.1'); back(); onCheck = () => move('10.71.6.99'); v = await R.startVerify(op.id); await v.done; assert.equal(onCheck, null);
  assert.equal(row(op, key).state, 'changed'); assert.deepEqual(note(), ['done', '사람이 적은 메모 · 새 비밀번호를 포탈에 저장하지 못한 서버 1대(‘사유’ 칸)']);
  // 주소를 되돌리고 다시 확인하면 저장되고, 그 말만 사라진다
  const c2 = (await L.currentValue(key, 'admin')).value; await L.planValues(op.id, op.campaign, [{ key, account: 'admin', value: `${c2}y`, name: 'cl1' }], { by: 'alice' }); await L.markSent(op.id, key, 'admin'); hosts.get('10.71.6.1').admin = `${c2}y`;
  move('10.71.6.1'); back(); v = await R.startVerify(op.id); await v.done;
  assert.deepEqual(note(), ['done', '사람이 적은 메모']); assert.equal(BM.listBmServersRaw().find((s) => s.id === id).password, `${c2}y`);
});
