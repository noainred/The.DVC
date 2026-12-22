// 랙 실장도 — 2026-12-22 73회차 R73S-3 의 뒷이야기: '지금 목록에 없는 서버' 는 재검증하지 않는다 — 그런데 **못 읽은 것**은 없는 것이 아니다(내 첫 수정의 구멍).
//   vCenter 를 지금 읽지 못한 ESXi 호스트(포탈을 다시 켠 직후 · 끊긴 채 켜짐)와 서버 등록부 읽기 오류를 '없는 서버' 로 보고 자동 재검증을 **끝난 것으로** 적었다 — 다시 돌지 않는다.
import './_isolateConfig.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwRig } from './_pwRig.js';

const G = await pwRig('rackr73rev'); const { _setJsonFileLoadClockForTest } = await import('../src/util/jsonFileRead.js');
const { R, DB, IDR, addI, store, fleet, sent, targets, run, close, reverify, tmp } = G;
after(G.done);
const got = (host) => [...new Set(sent.filter(([h]) => h === host).map((x) => x[2]))]; const DAY = 86_400_000;
/** 그 회차의 재검증 시각을 ago 밀리초 전으로 · 재검증을 마쳤다고 적힌 시각 · 주기 확인 한 번(그 회차가 끝날 때까지) */
const due = async (id, ago) => { const db = await DB.pwDb(); db.run('UPDATE op_targets SET rev_at = NULL WHERE op_id = ?', id); db.run("UPDATE ops SET cfg = json_set(cfg, '$.reverifyAt', ?, '$.reverifiedAt', NULL) WHERE id = ?", Date.now() - ago, id); };   // 새 차례 — 앞 차례에 본 시각도 지운다(75회차)
const doneAt = async (id) => JSON.parse((await DB.pwDb()).get('SELECT cfg FROM ops WHERE id = ?', id).cfg).reverifiedAt;
const tick = async (id) => { await R.tick(); for (let i = 0; i < 300 && R.isRunning(id); i += 1) await new Promise((r) => { setTimeout(r, 10); }); };

test('ESXi 는 vCenter 를 지금 읽지 못했으면 “없는 서버” 가 아니다(자동은 다음 주기에 다시 · 하루가 지나면 까닭을 적는다)', async () => {
  const k = 'esxi:vcC:host-1'; const H = [{ id: 'vcC:host-1', name: 'esx1', vcenterId: 'vcC', mgmtIp: '10.41.0.1', serviceTag: 'ESXTAG1' }]; const base = store.snapshot;
  const snap = (status, hosts, more = {}) => { store.snapshot = { ...base, hosts, vcenters: base.vcenters.map((v) => (v.id === 'vcC' ? { ...v, status, ...more } : v)) }; };
  snap('connected', H); fleet.set('10.41.0.1', { root: 'OLD-1' }); const op = await run('esx', [k], { kind: 'esxi' }); assert.equal((await targets(op)).get(k)?.state, 'changed', JSON.stringify((await targets(op)).get(k))); await close(op); sent.length = 0;
  // 포탈을 다시 켠 직후 · 연결이 끊긴 채 켜진 vCenter — 호스트 목록이 비어 있다
  const said = []; const warn = console.warn; console.warn = (...a) => { said.push(a.join(' ')); };
  try {
    for (const go of [() => snap('pending', []), () => snap('unreachable', []), () => snap('connected', [], { stale: true }), () => { store.snapshot = { ...base, hosts: [], vcenters: base.vcenters.filter((v) => v.id !== 'vcC') }; }]) {
      go(); await due(op, 1000); await tick(op); assert.deepEqual([await doneAt(op), got('10.41.0.1')], [null, []], '못 읽은 것을 재검증한 것으로 적었다'); assert.doesNotMatch((await targets(op)).get(k).detail, /재검증/);
    }
  } finally { console.warn = warn; }
  assert.equal(said.filter((x) => x.includes('reverify-waits')).length, 1, '미루는 동안 10분마다 같은 줄을 남긴다');
  // 사람이 누른 것은 미루지 않고 까닭을 적는다
  assert.match((await reverify(op)).err, /재검증할 서버가 없습니다/); assert.match((await targets(op)).get(k).detail, /재검증 안 함 — 이 호스트의 vCenter 를 지금 읽지 못해/);
  snap('connected', H); await tick(op); assert.ok(await doneAt(op)); assert.equal(got('10.41.0.1').length, 1); assert.match((await targets(op)).get(k).detail, /재검증 통과/); sent.length = 0;
  // 하루가 지나도 못 읽으면 까닭을 적고 끝낸다
  snap('unreachable', []); await due(op, DAY + 60_000); await tick(op); assert.ok(await doneAt(op)); assert.match((await targets(op)).get(k).detail, /재검증 안 함 — 이 호스트의 vCenter 를 지금 읽지 못해/);
  assert.deepEqual(got('10.41.0.1'), []);
  // vCenter 를 읽었는데 없으면 정말 없는 것이다
  snap('connected', []); await due(op, 1000); await tick(op); assert.ok(await doneAt(op)); assert.match((await targets(op)).get(k).detail, /재검증 안 함 — 지금 대상 목록에 없는 서버입니다/); assert.deepEqual(got('10.41.0.1'), []);
  // 등록부에서 오는 서버(iDRAC)는 vCenter 수집과 상관없다 — 지운 등록 때문에 미루지 않는다
  snap('unreachable', []); const op2 = await run('esx', [addI('GONE1', '10.41.0.2')]); await close(op2); IDR.removeServer('GONE1'); sent.length = 0; await due(op2, 1000); await tick(op2); assert.ok(await doneAt(op2)); assert.deepEqual(got('10.41.0.2'), []);
  store.snapshot = base;
});

test('서버 등록부를 못 읽었으면 “없는 서버” 가 아니다 — 보내지도, 끝난 것으로 적지도 않는다', async () => {
  const file = path.join(tmp, 'bm-storage.json'); fs.mkdirSync(file);   // 읽기 오류(EISDIR)
  const host = '10.41.0.9'; fleet.set(host, { root: 'OLD-1' });
  const row = { key: 'bm:b9', kind: 'bm-linux', family: 'linux', channel: 'ssh', noChannel: '', name: 'b9', hostName: 'b9', ip: host, port: 22, corp: 'vcC', corpName: 'x', vcenterId: 'vcC', exec: 'local', account: 'root', ad: 'none' };
  R._setTargetsForTest(async () => ({ rows: [row] })); const op = await run('rderr', ['bm:b9'], { _targets: { rows: [row] } }); R._setTargetsForTest(null); /* 회차가 도는 동안은 읽혔다 */ assert.equal((await targets(op)).get('bm:b9')?.state, 'changed', JSON.stringify((await targets(op)).get('bm:b9'))); await close(op); sent.length = 0;
  const r = await reverify(op); assert.match(String(r.err), /등록부\(bm-storage\.json\)를 읽지 못해/, JSON.stringify(r)); assert.deepEqual(got(host), []); assert.doesNotMatch((await targets(op)).get('bm:b9').detail, /재검증 안 함/);
  await due(op, 1000); await tick(op); assert.equal(await doneAt(op), null, '못 읽은 것을 재검증한 것으로 적었다');
  fs.rmdirSync(file); fs.writeFileSync(file, JSON.stringify({ servers: [{ id: 'b9', name: 'b9', host, port: 22, username: 'root', password: 'OLD-1', os: 'linux', vcenterId: 'vcC', mounts: ['/'] }] }));
  _setJsonFileLoadClockForTest(() => Date.now() + 31_000);   // 읽기 오류는 30초마다 다시 읽는다
  try { assert.equal((await reverify(op)).started, 1); } finally { _setJsonFileLoadClockForTest(null); } assert.equal(got(host).length, 1);
});
