import './_isolateConfig.js';
/**
 * pwrotateEsxiAddr3141.test.js — v3.141(5차 반증): ESXi 의 새 비밀번호를 확인하는 로그인은 그 호스트의 **지금 관리 주소**로 간다.
 *   ① 바꾼 직후의 확인 — 방금 vCenter 가 답한 주소로  ② 검증 · 재검증 — vCenter 에 주소를 물어서, 묻지 못하면 목록이 마지막으로 안 주소로  ③ 주소를 읽는 규칙과 묻지 않는 때(통로 단위)
 *   ④ (6차 반증) vCenter 와 끊겨 관리 랜카드를 답하지 않는 호스트 — 회차에 적힌 IP 로 간다. 이름으로 바꾸던 판은 맞는 IP 를 버렸고, 이름이 다른 장비로 풀리면 그 장비에 새 비밀번호를 넣고 ‘거부됨’ 으로 적었다(재현).
 * 왜: 변경은 호스트 번호로 vCenter 를 거쳐 하는데 확인은 회차를 만들 때의 주소로 갔다. 그 사이 관리 주소가 바뀌면 바뀐 비밀번호를 그 주소를 이어받은 **다른 호스트**에 넣고 ‘확인 필요(새 값이 거부됨)’ 로 적었고, 검증을 아무리 눌러도 풀리지 않았다(재현 — 배포판도 같다).
 * vCenter 와 호스트는 가짜다(접속하지 않는다). 절대 시간 단언 없음.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

const B = await pwBox('pwesxi3141', { source: 'live' }); const { O, R, X, db, reset, st, val, age, HOUR, precheck, plan, wave, verify } = B;
const { createEsxiChannel } = await import('../src/pwrotate/chEsxi.js'); const T = await import('../src/pwrotate/targets.js'); const { store } = await import('../src/store.js'); const empty = store.snapshot;
after(() => { X._setChannelsForTest(null); store.snapshot = empty; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const [OLD_IP, NEW_IP] = ['10.9.8.1', '10.9.8.2']; const key = 'esxi:vc1:host-10'; const vnic = (ip) => `<HostVirtualNic xsi:type="HostVirtualNic"><device>vmk0</device><spec><ip><dhcp>false</dhcp><ipAddress>${ip}</ipAddress><subnetMask>255.255.255.0</subnetMask></ip></spec></HostVirtualNic><HostVirtualNic><spec><ip><ipAddress>192.168.77.5</ipAddress></ip></spec></HostVirtualNic>`;
const dec = (s) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&');
/** 가짜 vCenter 하나와 호스트 둘 — w.at: 관리 주소 → 호스트 · w.mine 이 host-10 이다. say = vCenter 가 답하는 host-10 의 칸 · dead = vCenter 에 닿지 않는다. */
function world() {
  const w = { mine: { root: 'Old#1-aaaa', log: [] }, other: { root: 'Other#1-bbbb', log: [] }, at: new Map(), say: { name: 'esx10', 'config.network.vnic': vnic(OLD_IP) }, dead: false, asked: [], uuid: 'U-vc1' };
  const c = { sc: { get instanceUuid() { return w.uuid; } }, async retrieveObjectProps(type, moref, props) { w.asked.push(props.join()); return [{ props: { 'configManager.accountManager': 'ha-localacctmgr', 'runtime.connectionState': 'connected', effectiveRole: '<int>-1</int>', ...w.say } }]; }, async callRaw(x) { w.mine.root = dec(/<password>(.*?)<\/password>/.exec(x)[1]); return ''; } };
  w.ch = createEsxiChannel({ clientFor: async () => { if (w.dead) throw new Error('connect ECONNREFUSED'); return { c }; }, directLogin: async (t, account, password, _s, onAsk) => { const h = w.at.get(t.host); if (!h) throw new Error('connect EHOSTUNREACH'); onAsk?.(); h.log.push(password === h.root ? '맞음' : '틀림'); if (h.root !== password) throw new Error('InvalidLogin'); } });
  w.at.set(OLD_IP, w.mine); w.move = () => { w.at.set(NEW_IP, w.mine); w.at.set(OLD_IP, w.other); w.say = { name: 'esx10', 'config.network.vnic': vnic(NEW_IP) }; }; return w;
}
const snap = (ip, status = 'connected') => { store.snapshot = { ...empty, source: 'live', initial: false, generatedAt: new Date().toISOString(), vms: [], vcenters: [{ id: 'vc1', status, instanceUuid: 'U-vc1' }], hosts: [{ id: 'vc1:host-10', moref: 'host-10', vcenterId: 'vc1', name: 'esx10', mgmtIp: ip, connectionState: 'CONNECTED' }] }; };
async function ready() {
  for (const t of ['ledger', 'ledger_hist', 'op_targets', 'ops', 'attempts', 'attempt_holds', 'reverify_sent']) db.run(`DELETE FROM ${t}`); await reset({ reverifyHours: 24 }); R._setExecNowForTest(); fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: [{ id: 'vc1', name: 'vc1', host: 'https://10.1.0.1', collectMode: 'direct' }] }));
  const w = world(); X._setChannelsForTest(() => ({ esxi: w.ch })); snap(OLD_IP); const id = (await O.createOp({ campaign: 'ESXi 주소', kind: 'esxi', method: 'random', candidates: [], pilotCount: 5, accounts: {}, scope: { keys: [key] } }, { by: 'alice' })).id; await precheck(id); await plan(id); return { w, id };
}
const ok = async (w, id, what) => { assert.deepEqual(st(id, key), ['changed', ''], what); assert.equal(await val(key, 'root'), w.mine.root, what); assert.notEqual(w.mine.root, 'Old#1-aaaa'); };

test('① 회차를 만든 뒤 관리 주소가 바뀌었다 — 바꾼 직후의 확인은 vCenter 가 지금 답하는 주소로 간다(포탈의 목록이 아직 옛 주소여도). 옛 주소를 이어받은 다른 호스트에는 넣지 않는다', async () => {
  for (const [what, ip, status] of [['목록도 새 주소를 안다', NEW_IP, 'connected'], ['목록은 아직 옛 주소다', OLD_IP, 'connected'], ['목록이 오래됐다(폴링 실패)', OLD_IP, 'unreachable']]) {
    const { w, id } = await ready(); w.move(); snap(ip, status); await wave(id, { ackAttention: true }); await ok(w, id, what); assert.deepEqual([w.mine.log, w.other.log], [['맞음'], []], what);
  }
});

test('② 검증 · 재검증도 지금 주소로 간다 — vCenter 에 물어서, 묻지 못하면(닿지 않는다 · 등록이 다른 vCenter 로 바뀌었다) 목록이 마지막으로 안 주소로', async () => {
  for (const [what, fix] of [['vCenter 가 답한다 · 목록은 옛 주소', () => snap(OLD_IP)], ['vCenter 에 닿지 않는다 · 목록은 새 주소', (w) => { w.dead = true; snap(NEW_IP); }], ['등록이 다른 vCenter 를 가리킨다 · 목록은 새 주소', (w) => { w.uuid = 'U-other'; w.say = { name: 'else', 'config.network.vnic': vnic(OLD_IP) }; snap(NEW_IP); }]]) {
    const { w, id } = await ready(); await wave(id, { ackAttention: true }); await ok(w, id, `${what}: 전제`); w.mine.log.length = 0; w.move(); fix(w); age(HOUR); await verify(id, { re: true }); await ok(w, id, what); assert.deepEqual([w.mine.log, w.other.log], [['맞음'], []], what);
    // 첫 검증(결과를 모르는 서버)도 같다
    db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ?", id); db.run("UPDATE ledger SET plan = cur, plan_op = ?, phase = 'sent'", id); w.mine.log.length = 0; age(HOUR); await verify(id); await ok(w, id, `${what}: 첫 검증`); assert.deepEqual([w.mine.log, w.other.log], [['맞음'], []], what);
  }
});

test('② 목록이 마지막으로 안 주소 — 관리 IP 를 알고 바뀌었을 때만 말한다. 목록에 없는 호스트 · 바뀌지 않은 호스트 · 주소를 모르는 호스트는 회차에 적힌 주소 그대로다', async () => {
  snap(NEW_IP); let now = await T.movedHosts(); assert.deepEqual([now(key, OLD_IP), now(key, NEW_IP), now(key, ''), now('esxi:vc1:host-99', OLD_IP)], [{ host: NEW_IP, sameIp: '' }, null, { host: NEW_IP, sameIp: '' }, null]);
  const list = async (...hosts) => { store.snapshot = { ...store.snapshot, hosts: hosts.map(([n, name, mgmtIp, vc = 'vc1']) => ({ id: `${vc}:host-${n}`, vcenterId: vc, name, mgmtIp })) }; now = await T.movedHosts(); };
  await list([10, 'esx10.corp.example', '']); assert.equal(now(key, OLD_IP), null, '주소를 모르면 이름으로 대신하지 않는다'); assert.deepEqual(now(key, 'old10.corp.example'), { host: 'esx10.corp.example', sameIp: '' }, '회차에도 이름으로 적었으면 지금 이름'); assert.equal(now(key, 'esx10.corp.example'), null); assert.equal(now(key, 'fe80::1'), null);
  await list([10, NEW_IP, '']); assert.deepEqual(now(key, OLD_IP), { host: NEW_IP, sameIp: '' }, '이름이 곧 IP 인 호스트');
  // 이 호스트의 주소는 모르는데(또는 목록에 없는데) 적힌 IP 를 지금 같은 vCenter 의 다른 호스트가 쓴다 — 보내지 않는다. 다른 vCenter 의 같은 IP 는 다른 망의 것이다
  await list([10, 'esx10', ''], [11, 'esx11', OLD_IP]); assert.deepEqual([now(key, OLD_IP), now('esxi:vc1:host-99', OLD_IP), now('esxi:vc1:host-11', OLD_IP)], [{ host: '', sameIp: '' }, { host: '', sameIp: '' }, null]);
  await list([10, 'esx10', ''], [11, OLD_IP, '']); assert.deepEqual(now(key, OLD_IP), { host: '', sameIp: '' }); await list([10, 'esx10', ''], [11, 'esx11', OLD_IP, 'vc2']); assert.equal(now(key, OLD_IP), null);
  store.snapshot = empty; assert.equal((await T.movedHosts())(key, OLD_IP), null, '목록이 비었다');
});

test('③ 주소를 읽는 규칙 — 첫 관리 랜카드의 주소. 답하지 않으면 받은 주소 그대로(이름은 받은 것도 이름일 때만). 주소 꼴이 아니면 쓰지 않는다 · 호스트 번호가 없거나 이미 시한이 지났으면 vCenter 에 묻지 않는다', async () => {
  const at = async (say, o = {}, sig) => { const w = world(); w.say = say; const seen = []; const ch = createEsxiChannel({ clientFor: async () => ({ c: { sc: {}, async retrieveObjectProps(_t, _m, p) { w.asked.push(p.join()); return [{ props: say }]; } } }), directLogin: async (t) => { seen.push(t.host); } }); const r = await ch.validate({ moref: 'host-10', vcenterId: 'vc1', host: '10.9.8.99', ...o }, 'root', 'v', { signal: sig }); return [seen[0] || r.login, w.asked.length]; };
  assert.deepEqual(await at({ name: 'esx10', 'config.network.vnic': vnic(NEW_IP) }), [NEW_IP, 1]); assert.deepEqual(await at({ name: 'esx10.corp.example', 'config.network.vnic': '' }), ['10.9.8.99', 1]); assert.deepEqual(await at({}), ['10.9.8.99', 1], '답에 칸이 없다');
  const N = { host: 'old10.corp.example' }; assert.deepEqual(await at({ name: 'esx10.corp.example' }, N), ['esx10.corp.example', 1], '받은 것도 이름이다'); assert.deepEqual(await at({ name: NEW_IP }), [NEW_IP, 1], '이름이 곧 IP 다'); assert.deepEqual(await at({ name: 'esx10', 'config.network.vnic': vnic('fe80::1') }), ['10.9.8.99', 1]);
  assert.deepEqual([await at({ name: 'esx10' }, { host: '' }), await at({ name: 'esx10', 'config.network.vnic': vnic(NEW_IP) }, { host: '' })], [['unknown', 1], [NEW_IP, 1]], '어디로 갈지 모르면 보내지 않는다');
  for (const name of ['a/b', 'x@y', '<b>', 'esx 10', '']) for (const o of [{}, N]) assert.deepEqual(await at({ name }, o), [o.host || '10.9.8.99', 1], JSON.stringify(name)); assert.deepEqual(await at({ name: 'esx10' }, { moref: '' }), ['10.9.8.99', 0]); assert.deepEqual(await at({ name: 'esx10' }, {}, AbortSignal.abort()), ['timeout', 0]);
});

test('④ vCenter 와 끊긴 호스트(관리 랜카드를 답하지 않고 목록도 주소를 모른다) — 재검증 · 첫 검증은 회차에 적힌 IP 로 간다. 그 IP 를 다른 호스트가 쓰고 있으면 보내지 않고 상태도 두며, 까닭을 메모로 말한다', async () => {
  for (const taken of [false, true]) {
    const { w, id } = await ready(); await wave(id, { ackAttention: true }); await ok(w, id, '전제'); w.mine.log.length = 0; const name = 'esx10.corp.example'; const stray = { root: 'Else#1-cccc', log: [] }; w.at.set(name, stray);   // 그 이름은 다른 장비로 풀린다
    w.say = { name, 'config.network.vnic': '' }; if (taken) w.at.set(OLD_IP, w.other); store.snapshot = { ...store.snapshot, hosts: [{ ...store.snapshot.hosts[0], name, mgmtIp: '', connectionState: 'DISCONNECTED' }, ...(taken ? [{ id: 'vc1:host-11', moref: 'host-11', vcenterId: 'vc1', name: 'esx11', mgmtIp: OLD_IP, connectionState: 'CONNECTED' }] : [])] };
    const memo = () => db.get('SELECT detail FROM op_targets WHERE op_id = ?', id).detail; age(HOUR); await verify(id, { re: true }); await ok(w, id, `재검증 ${taken}`); assert.deepEqual([w.mine.log, w.other.log, stray.log], [taken ? [] : ['맞음'], [], []]); assert.match(memo(), taken ? /재검증 확인 안 됨\(root\)/ : /재검증 통과/);
    db.run("UPDATE op_targets SET state = 'sent' WHERE op_id = ?", id); db.run("UPDATE ledger SET plan = cur, plan_op = ?, phase = 'sent'", id); w.mine.log.length = 0; age(HOUR); await verify(id); assert.deepEqual([w.mine.log, w.other.log, stray.log], [taken ? [] : ['맞음'], [], []]); if (!taken) await ok(w, id, '첫 검증'); else assert.equal(st(id, key)[0], 'sent');
  }
});
