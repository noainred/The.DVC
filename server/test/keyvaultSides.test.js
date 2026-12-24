/**
 * 한 서버에 계정 둘(전용 계정을 일부 기능에만 쓰는 서버) — ‘이 계정을 쓰는가 · 몇 대인가 · 막혔는가’ 를 묻는 자리는 **두 쪽을 모두** 본다(refs.accountSides 하나).
 *   전용 쪽만 보던 자리가 여섯 곳이었다: 막혔는데 초록 · 쓰는데 0대 · 회전이 말없이 끊음 · 되맞췄는데 멈춘 채. 그리고 **못 읽음은 없음이 아니다**.
 *   끝의 소스 스윕이 새 자리를 막는다.
 */
import * as K from './_sidesKit.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ed25519Key } from './_sshKeyFixtures.js';
import { stripComments } from './_stripComments.js';
import * as TXT from '../../web/src/views/serverAccessText.js';
import * as SAT from '../../web/src/views/sshAccessText.js';
import * as KVT from '../../web/src/views/keyVaultText.js';
import { sourceText } from '../../web/src/views/tools/serverCmdText.js';

const { REFS, BM, DC, SVC, ST, KS, A } = K; const HERE = path.dirname(fileURLToPath(import.meta.url));
const BOTH = [['a', false], ['a', true], ['kv', false], ['kv', true]];   // 묶음 공통 계정 · 구분 전체 계정 × 물려받기만 · 나눠 씀
const mkKey = (name, folderCorp = '') => { const id = K.must(SVC.addKeyInFolder({ name, privateKey: ed25519Key().pem, folderCorp }, { by: 'own' }), 'key').key.id; K.must(SVC.setKeyPlacement({ keyId: id, features: null })); return id; };

test('두 쪽 — accountSides 는 전용 · 물려받은 쪽의 계정을 주고, 못 읽은 것은 없음이 아니다(승인한 서버만)', async () => {
  K.clean(); const acc = K.kvAcc(); const x = K.own(K.approve(K.mk())); const plain = K.approve(K.mk()); const not = K.mk();
  assert.deepEqual(REFS.accountSides(K.raw(x)).map((s) => [s.shared, s.ef.source, s.ef.accountId || '', s.unread]), [[false, 'own', '', false], [true, 'base', acc, false]]);
  assert.deepEqual(REFS.accountSides(K.raw(plain)).map((s) => [s.shared, s.ef.accountId]), [[false, acc]]);
  for (const [what, brk] of [['법인 목록', K.breakDc], ['키볼트', K.breakKv]]) {
    const back = await brk(); try {
      assert.deepEqual(REFS.accountSides(K.raw(x)).map((s) => s.unread), [false, true], what); assert.deepEqual(REFS.accountSides(K.raw(plain)).map((s) => s.unread), [true], what);
      assert.deepEqual(REFS.accountSides(K.raw(not)).map((s) => s.unread), [false], `${what} — 승인하지 않은 서버는 어차피 물려받지 않는다`);
      const c = K.IX.buildKeyVaultView().kinds.find((k) => k.key === 'bm-linux').counts; assert.deepEqual([c.unread, c.none, c.own], [1, 1, 1], `${what} — ‘계정 없음’ 으로 세지 않는다`);
    } finally { back(); }
  }
});

for (const [type, split] of BOTH) {
  test(`해석해 둔 자격 — 계정 · 지정을 지우면 나머지 서버에 보내지 않는다(${type} · ${split ? '나눠 씀' : '물려받기만'})`, async () => {
    K.clean(); const acc = K.shared(type); const ids = Array.from({ length: 5 }, () => { const id = K.approve(K.mk()); return split ? K.own(id) : id; });
    const srvs = ids.map((id) => K.resolved(id)); assert.equal(await K.go(ids[0], { srv: srvs[0] }), '통과');
    if (type === 'kv') K.must(await K.quiet(() => K.OPS.removeKindAccount({ id: acc, by: 'own', confirmLosing: true }))); else K.assign(null);
    for (let i = 1; i < ids.length; i += 1) assert.equal(await K.go(ids[i], { srv: srvs[i] }), '문:account-moved');
    assert.equal(K.sent.length, 1);
  });
}
test('해석해 둔 자격 — 구분 · 법인을 옮겨 쓸 계정이 없어져도 보내지 않는다. 못 읽는 동안은 모르므로 예전대로 보낸다', async () => {
  for (const [what, act] of [['구분', (id) => BM.setBmServersKind([{ id, expectKey: BM.inheritKeyOf(K.raw(id)) }], 'bm-windows')], ['법인', () => DC.setVcenterDatacenter('vcA', 'dcb')]]) {
    K.clean(); K.kvAcc(); const id = K.approve(K.mk()); const srv = K.resolved(id); act(id); assert.equal(await K.go(id, { srv }), '문:account-moved', what);
  }
  K.clean(); K.kvAcc(); const id = K.approve(K.mk()); const srv = K.resolved(id); const back = await K.breakDc(); try { assert.equal(REFS.leftAccount(srv), false); } finally { back(); }
});
for (const type of ['a', 'kv']) {
  test(`물려받은 계정으로 접속해 있는 사이 ‘일부 기능에만’ 전용 계정을 붙였다 — 그 거부를 세고, 다음 주기에 다시 보내지 않는다(${type})`, async () => {
    for (const when of ['접속 중', '해석 뒤']) {
      K.clean(); const acc = K.shared(type); const ids = [0, 1, 2].map(() => K.approve(K.mk())); const x = ids[1];
      for (const id of ids) assert.equal(await K.go(id), '통과'); K.clock.now += 5 * K.MIN; K.sent.length = 0; K.pw.set(x, { monitor: 'changed', cmd: 'Own#1' });
      const srv = K.resolved(x); let r;
      if (when === '접속 중') { let open; const until = new Promise((ok) => { open = ok; }); const p = K.go(x, { srv, until }); while (!K.sent.length) await new Promise((ok) => { setImmediate(ok); }); K.own(x); open(); r = await p; } else { K.own(x); r = await K.go(x, { srv }); }
      assert.equal(r, '거부', when); assert.deepEqual(K.refused(acc), [x], `${when} — 이 서버의 거부로 적는다`);
      for (let i = 0; i < 3; i += 1) { K.clock.now += 5 * K.MIN; assert.match(await K.go(x), /^해석:account-refused-here$/, when); }
      assert.equal(K.sent.filter((s) => s.id === x).length, 1, `${when} — 틀린 비밀번호는 한 번만`);
    }
  });
}
for (const [what, run] of [['연결 시험', (id) => SVC.testSavedServer({ serverId: id, by: 'own' })], ['설치된 키 읽기', (id) => SVC.readInstalledKeys({ serverId: id, by: 'own' })]]) {
  test(`${what} 이 로그인하는 사이 ‘일부 기능에만’ 전용 계정을 붙였다 — 그 거부도 이 서버의 거부로 적는다(가짜 sshd)`, async (t) => {
    let x = ''; const sshd = await K.fakeSshd(t, { onPassword: () => K.own(x) }); K.clean(); const acc = K.shared('a'); const ok = K.approve(K.mk()); assert.equal(await K.go(ok), '통과');
    x = K.approve(K.mk({ host: '127.0.0.1', port: sshd.port })); await K.quiet(() => run(x)); assert.deepEqual(sshd.got, ['monitor password']); assert.ok(K.raw(x).ownFeatures); assert.deepEqual(K.refused(acc), [x]); assert.equal(K.isStopped(acc), false);
  });
}
test('전용 계정을 **모든 기능에** 붙이면 그 접속은 떠난 것이다 — 직접 고른 공통 계정에서 전용으로 옮긴 서버도', async () => {
  K.clean(); const acc = K.shared('a'); const x = K.approve(K.mk()); const srv = K.resolved(x); K.own(x, { features: null }); assert.equal(await K.go(x, { srv }), '문:account-moved');
  const y = K.mk(); K.must(BM.setBmServerCredRef(y, acc, { expectAddr: K.at(y) })); const s2 = K.resolved(y); K.own(y); assert.equal(REFS.leftAccount(s2), true, '직접 고른 것(own)은 물려받은 쪽이 아니다');
});
test('확인하러 간 로그인의 답은 그 사이 계정이 없어져도 버리지 않는다(anySide) — 버리면 다른 서버에 한 번 더 묻는다', () => {
  K.clean(); const acc = K.shared('a'); const x = K.approve(K.mk()); K.assign(null);
  assert.equal(REFS.leftAccount({ id: x, credAccountId: acc, anySide: true }), false); assert.equal(REFS.leftAccount({ id: x, credAccountId: acc }), true);
  const b = K.osAcc(); K.assign(b); assert.equal(REFS.leftAccount({ id: x, credAccountId: acc, anySide: true }), true, '다른 계정으로 옮겼으면 떠난 것이다');
});

test('키를 쓰는 서버 — 폴더 옮기기 · 회전 · 대수가 물려받은 계정(구분 전체 계정)의 키까지 두 쪽을 본다. 못 읽으면 모른다', async () => {
  for (const split of [false, true]) {
    K.clean(); const k1 = mkKey(`use-${split}-1`); const k2 = mkKey(`use-${split}-2`, 'vcA'); const acc = K.kvAcc({ auth: 'ssh-key', keyRef: k1, password: '' });
    const x = K.approve(K.mk({ vcenterId: 'vcC' })); if (split) K.own(x); const w = split ? '나눠 씀' : '물려받기만'; assert.equal(K.resolved(x).keyName, `use-${split}-1`);
    assert.equal(SVC.setKeyPlacement({ keyId: k1, features: null }).affectedServers, 1, w);
    const mv = SVC.setKeyPlacement({ keyId: k1, folderCorp: 'vcA' }); assert.deepEqual([mv.ok, mv.code, mv.conflicts?.length], [false, 'folder-conflict', 1], `${w} — 폴더 옮기기`);
    const ro = REFS.rotateKey(k1, k2, { by: 'own' }); assert.deepEqual([ro.ok, ro.code, ro.conflicts?.[0]?.name], [false, 'folder-conflict', K.raw(x).name], `${w} — 회전`);
    const back = await K.breakDc(); try {
      const m = SVC.setKeyPlacement({ keyId: k1, folderCorp: 'vcA' }); assert.deepEqual([m.code, m.status], ['usage-unknown', 503], w); assert.equal(K.must(SVC.setKeyPlacement({ keyId: k1, features: null })).affectedServers, undefined, `${w} — 모르는 서버가 있으면 수를 말하지 않는다`); assert.match(m.reason, /서버가 물려받는 계정을 읽지 못해/);
      const r = REFS.rotateKey(k1, k2, { by: 'own' }); assert.deepEqual([r.code, r.status], ['usage-unknown', 503], w); assert.match(r.reason, /물려받는 계정을 읽지 못해/);
    } finally { back(); }
    K.must(SVC.setKeyPlacement({ keyId: k2, folderCorp: '' })); K.must(REFS.rotateKey(k1, k2, { by: 'own' })); assert.equal(K.resolved(x).keyName, `use-${split}-2`, `${w} — 폴더가 맞으면 회전한다`); assert.equal(KS.accountById(acc).keyRef, k2);
  }
});
test('서버 등록 화면의 ‘쓰는 서버’ — 물려받아 쓰는 서버도 세고, 읽지 못한 서버가 있으면 전부라고 하지 않는다. 지울 수 있는가의 판정은 그대로다', async () => {
  const key = mkKey('live-1'); const row = (xs, id) => { const r = xs.find((x) => x.id === id); return [r.servers, r.serversMore === true]; };
  for (const split of [false, true]) {
    K.clean(); const acc = K.shared('a', { keyRef: key, password: '' }); const w = split ? '나눠 씀' : '물려받기만'; for (let i = 0; i < 2; i += 1) { const id = K.approve(K.mk()); if (split) K.own(id); } K.mk();
    const [d, e] = [0, 1].map(() => { const id = K.mk(); K.must(BM.setBmServerCredRef(id, acc, { expectAddr: K.at(id) })); return id; }); K.must(BM.saveBmServer({ ...BM.listBmServers().find((x) => x.id === e), password: '', agent: 'edge-1' })); assert.deepEqual([K.raw(d).credRef, K.raw(e).credRef, K.raw(e).agent], [acc, acc, 'edge-1']);   // 직접 고른 서버 — 엣지가 수집해도 그 계정은 지울 수 없으므로 센다
    assert.deepEqual([row(REFS.listAccountsView().accounts, acc), row(REFS.listKeysView().keys, key)], [[4, false], [3, false]], w); assert.equal(REFS.refUsage().account(acc).servers, 2, `${w} — 직접 고른 수`); assert.equal(REFS.listAccountsView({ scoped: true, visible: () => true }).accounts.some((a) => a.servers != null || a.serversMore), false);
    K.assign(null); K.kvAcc({ auth: 'ssh-key', keyRef: key, password: '' }); assert.deepEqual(row(REFS.listKeysView().keys, key), [3, false], `${w} — 구분 전체 계정의 키(물려받은 둘 + 직접 고른 하나)`);
    const b2 = await K.breakKv(); try { assert.deepEqual(row(REFS.listKeysView().keys, key), [1, true], `${w} — 센 수가 전부가 아니다`); assert.deepEqual(row(REFS.listAccountsView().accounts, acc), [2, true], w); } finally { b2(); }
  }
});
test('기능 목록의 계정(명령 실행 · 서버 정보) — 그 기능이 실제로 쓰는 쪽의 접속 방식을 말한다', async () => {
  K.clean(); K.kvAcc({ kind: 'bm-windows', auth: 'domain', username: 'svc', domain: 'CORP', via: 'winrm' }); const SC = await import('../src/servercmd/service.js'); const SI = await import('../src/serverinfo/service.js');
  for (const split of [false, true]) {
    const x = K.approve(K.mk({ os: 'windows' })); if (split) K.own(x, { features: ['bm-usage'] });
    const v = SC.buildView().servers.find((s) => s.id === x); assert.deepEqual([v.account.via, v.account.source], ['winrm', 'base'], `명령 ${split}`); assert.match(sourceText(v), /WinRM/); assert.equal(SI.buildView().servers.find((s) => s.id === x).account.source, 'base', `정보 ${split}`);
  }
  const y = K.own(K.approve(K.mk({ os: 'windows' }))); assert.equal(SC.buildView().servers.find((s) => s.id === y).account.via || '', '', '명령 실행에 전용 계정을 쓰면 전용 쪽(SSH)');
});

for (const [type, split] of BOTH) {
  test(`서버 접속 화면 — 쓰는 서버 · 거부 · 정지 · 다시 확인 후보가 두 쪽을 본다(${type} · ${split ? '나눠 씀' : '물려받기만'})`, async () => {
    K.clean(); const acc = K.shared(type); const ids = [0, 1, 2].map(() => { const id = K.approve(K.mk()); return split ? K.own(id) : id; }); const x = ids[1];
    for (const id of ids) await K.go(id); K.clock.now += 5 * K.MIN; K.pw.set(x, 'changed'); assert.equal(await K.go(x), '거부');
    const v = await SVC.buildView(); const s = v.servers.find((q) => q.id === x);
    assert.deepEqual(TXT.accountUsers(v.servers, acc).map((q) => q.id), ids, '화면의 쓰는 서버 = 서버 함수'); assert.deepEqual(SVC.serversUsing(acc).map((q) => q.s.id), ids);
    assert.equal(TXT.serverSides(s).length, split ? 2 : 1); const side = TXT.serverSides(s).at(-1);
    assert.equal(side.accountId, acc); assert.ok(side.refused, '거부 기록이 그 쪽에 붙는다'); assert.match(SAT.serverStatus(side, {}).label, /멈춤|거부/);
    if (split) { assert.equal(s.refused || null, null, '전용 쪽 칸의 뜻은 그대로'); assert.notEqual(SAT.serverStatus(s, {}).label, SAT.serverStatus(side, {}).label); assert.match(SAT.serverStatus(side, {}).title || '', /전용 계정을 쓰지 않는 기능/); }
  });
}
test('‘쓰는 서버 N대’ — 물려받은 쪽(나눠 쓰는 서버)과 물려받은 키도 센다. 어느 계정으로 붙는지 읽지 못한 서버가 있으면 전부라고 하지 않고, 물려받을 계정이 없는 것 · 승인하지 않은 것은 못 읽은 것이 아니다', async () => {
  for (const [type, split] of BOTH) {
    K.clean(); const key = mkKey(`cnt-${type}-${split}`); const acc = K.shared(type, { keyRef: key, password: '', ...(type === 'kv' ? { auth: 'ssh-key' } : {}) }); const ids = [0, 1].map(() => { const id = K.approve(K.mk()); return split ? K.own(id) : id; }); K.mk(); const w = `${type} · ${split}`;
    const say = async () => { const v = await SVC.buildView(); return [TXT.usersText(TXT.accountUsers(v.servers, acc).length, v), TXT.usersText(TXT.keyUsers(v.servers, key).length, v), TXT.keyUsers(v.servers, key).map((x) => x.id)]; };
    assert.deepEqual(await say(), ['2대', '2대', ids], w);
    for (const [what, brk] of [['법인 목록', K.breakDc], ['키볼트', K.breakKv]]) { const back = await brk(); try { assert.deepEqual(await say(), type === 'kv' ? ['모름', '모름', []] : ['2대', '2대', ids], `${w} — ${what}`); } finally { back(); } }
    assert.deepEqual(await say(), ['2대', '2대', ids], `${w} — 되돌린 뒤`);
  }
  K.clean(); K.osAcc(); K.approve(K.mk()); K.own(K.approve(K.mk())); const v = await SVC.buildView(); assert.equal(TXT.usersText(0, v), '0대', '물려받을 계정이 없는 것은 0대다'); assert.equal(TXT.usersText(0, { ...v, registryUnreadable: true }), '—');
});
test('서버 접속 머리 — 일부 기능만 붙지 못하는 서버를 한 대로 세고(두 번 세지 않는다) 통째로 막힌 것과 나눠 말한다. 물려받을 계정이 없는 것은 그렇게 정한 것이다', async () => {
  const cnt = async () => TXT.sourceCounts((await SVC.buildView()).servers); K.clean(); const acc = K.kvAcc(); const part = K.own(K.approve(K.mk())); const all = K.approve(K.mk()); K.own(K.mk());
  assert.deepEqual((await cnt()).stuck, { inherit: 0, own: 0, part: 0 }); assert.equal(await K.go(K.approve(K.mk())), '통과'); K.clock.now += 5 * K.MIN;
  for (const id of [part, all]) { K.pw.set(id, { monitor: 'changed', cmd: 'Own#1' }); assert.equal(await K.go(id), '거부'); } assert.equal(K.isStopped(acc), false);
  const c = await cnt(); assert.deepEqual(c.stuck, { inherit: 1, own: 0, part: 1 }); assert.deepEqual([c.inherit, c.own, c.none], [2, 2, 0]); assert.equal(K.why(part, 'server-cmd'), '', '전용 계정을 쓰는 기능은 접속한다');
});

test('키볼트 화면의 ‘접속하지 못하는 서버’ — 물려받은 쪽만 막힌 서버도 세고, 그 가운데 몇 대가 일부 기능만인지 말한다. 꺼 둔 서버 · 승인 안 한 서버는 세지 않는다', async () => {
  const view = () => { const v = K.IX.buildKeyVaultView(); return { n: v.bm.blockedVault, auth: v.bm.blockedAuth, part: v.bm.blockedPart, head: KVT.vaultHeadline(v) }; };
  for (const split of [false, true]) {
    const w = split ? '나눠 씀' : '물려받기만'; const two = () => [0, 1].map(() => { const id = K.approve(K.mk()); return split ? K.own(id) : id; });
    K.clean(); const kv = K.kvAcc(); const ids = two(); if (split) K.own(K.mk()); const off = K.approve(K.mk()); if (split) K.own(off); BM.saveBmServer({ ...BM.listBmServers().find((s) => s.id === off), password: '', enabled: false });
    assert.deepEqual([view().n.n, view().part.vault, view().head.tone], [0, 0, 'ok'], w);
    K.must(A.dropAcct(kv, { by: 'own' })); let v = view(); assert.deepEqual([v.n, v.part, v.head.tone], [{ n: 2, kindMissing: 0, noAccount: 2 }, { auth: 0, vault: split ? 2 : 0 }, 'warn'], `${w} — 계정을 지움`);
    if (split) { assert.match(JSON.stringify(v.head), /전용 계정을 쓰지 않는 기능만 접속하지 못합니다/); assert.equal(K.why(ids[0], 'server-cmd'), '', '전용 계정을 쓰는 기능은 접속한다'); }
    K.clean(); const k = mkKey(`blk-${split}`); K.assign(K.osAcc({ keyRef: k, password: '' })); two(); assert.equal(view().auth, 0); KS._removeKey(k); v = view(); assert.deepEqual([v.auth, v.part, v.n.n, v.head.tone], [2, { auth: split ? 2 : 0, vault: 0 }, 0, 'warn'], `${w} — 묶음 계정의 키가 없음`);
    K.clean(); K.kvAcc(); const k2 = two(); K.must(A.putKind({ key: 'mine', name: '우리', base: 'bm-linux', auths: ['password'], features: null, note: '', ord: 90 }, { by: 'own' }));
    BM.setBmServersKind(k2.map((id) => ({ id, expectAddr: K.at(id) })), 'mine'); A.dropKind('mine', { by: 'own' }); v = view(); assert.deepEqual([v.n.kindMissing, v.head.tone], [2, 'warn'], `${w} — 구분을 지움`);
  }
});
test('저장 방식을 평문으로 바꾸면 멈출 서버 수 — 바꾸기 전에 말한 수가 바꾼 뒤 멈춘 수와 같다. 저장한 계정은 지워지지 않는다', async () => {
  K.clean(); K.kvAcc(); K.approve(K.mk()); K.own(K.approve(K.mk())); K.own(K.mk()); const off = K.approve(K.mk()); BM.saveBmServer({ ...BM.listBmServers().find((s) => s.id === off), password: '', enabled: false });
  const st = () => K.IX.buildKeyVaultView(); const before = st(); assert.equal(before.bm.kvUsers, 2); assert.match(KVT.plainSwitchText(before), /\*\*2대의 접속이 멈춥니다\*\*/); assert.match(KVT.plainSwitchText(before), /지우지 않으며/);
  const back = await K.breakDc(); try { assert.equal(st().bm.kvUsers, null); assert.match(KVT.plainSwitchText(st()), /몇 대인지는 읽지 못했습니다/); } finally { back(); }
  try {
    K.SV.saveSecretsPolicy({ mode: 'plain', level: 1 }); const v = st(); assert.equal(v.bm.mode, 'off'); assert.equal(v.bm.blockedVault.n, before.bm.kvUsers); const h = JSON.stringify(KVT.vaultHeadline(v)); assert.match(h, /저장한 계정은 지우지 않았고/); assert.doesNotMatch(h, /다시 넣|걸린 계정이 없/);
  } finally { K.SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 }); }
  assert.equal(st().bm.blockedVault.n, 0, '암호화로 되돌리면 다시 쓴다'); assert.equal(A.listAccts().length, 1);
});

test('‘한 대로 다시 확인’ — 비밀번호 고정은 서버 자기 계정의 것이라, 물려받은 쪽이 키로 붙으면 키로 확인한다(공통 비밀번호를 보내 계정을 멈추지 않게)', () => {
  K.clean(); const k = mkKey('fix-1'); const acc = K.shared('a', { keyRef: k }); const x = K.own(K.approve(K.mk())); const s = { ...K.raw(x), osAuth: 'password' };
  const [, inh] = REFS.accountSides(s); assert.equal(inh.ef.accountId, acc); assert.equal(REFS.authOf(s, inh.ef), ''); assert.equal(REFS.resolveOsAuth(s, { feature: 'bm-storage', peek: true }).authKind, 'key', '수집도 키로 붙는다 — 확인과 같다');
  const only = { ...K.raw(K.approve(K.mk())), osAuth: 'password' }; const [ef] = REFS.accountSides(only); assert.equal(REFS.authOf(only, ef.ef), REFS.resolveOsAuth(only, { feature: 'bm-storage', peek: true }).authKind === 'password' ? 'password' : '', '자기 계정 없이 표지만 남은 서버도 접속과 같다');
  const c = K.mk(); K.must(BM.setBmServerCredRef(c, acc, { expectAddr: K.at(c) })); const cs = { ...K.raw(c), osAuth: 'password' }; assert.equal(REFS.authOf(cs, REFS.accountSides(cs)[0].ef), 'password', '직접 고른 계정에는 듣는다');
});
test('키 점검의 ‘키로 접속하지 못하는 서버’ — 물려받은 쪽의 키도 보고, 전용 키가 맡지 않은 수집은 막힌 것으로 세지 않는다', async () => {
  const blocked = async () => (await SVC.buildView()).check.items.find((i) => i.code === 'placement-blocked')?.title || ''; K.clean(); const k = mkKey('chk-shared'); K.assign(K.osAcc({ keyRef: k, password: '' })); const cmd = mkKey('chk-own');
  K.own(K.approve(K.mk()), { keyRef: cmd, password: '' }); K.must(SVC.setKeyPlacement({ keyId: cmd, features: ['server-cmd'] })); assert.equal(await blocked(), '', '전용 키는 명령에만 쓴다 — 수집이 막힌 것이 아니다');
  K.must(SVC.setKeyPlacement({ keyId: k, features: ['server-cmd'] })); assert.match(await blocked(), /1대/, '물려받은 키가 수집에 허용되지 않는다');
});
test('‘한 대로 다시 확인’ 이 실제로 보내는 것 — 비밀번호 고정이 붙은 나눠 쓰는 서버에서도 키로만 붙고 계정은 멈추지 않는다(가짜 sshd)', async (t) => {
  const sshd = await K.fakeSshd(t); const got = sshd.got;
  K.clean(); const acc = K.shared('a', { keyRef: mkKey('fix-live') }); const x = K.own(K.approve(K.mk({ host: '127.0.0.1', port: sshd.port }))); const s = K.raw(x);
  K.must(BM.saveBmServer({ id: x, name: s.name, host: s.host, port: s.port, username: s.username, password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', osAuth: 'password' })); assert.equal(K.raw(x).osAuth, 'password', '전제 — 고정 표지가 있다'); assert.ok(K.raw(x).ownFeatures); if (!BM.inheritActive(K.raw(x))) K.approve(x);
  const r = await K.quiet(() => SVC.verifyAccount({ accountId: acc, serverId: x, expectAddr: K.at(x), by: 'own' })); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(got, ['monitor 키']); assert.equal(K.isStopped(acc), false); assert.deepEqual(K.refused(acc), []);
});
test('물려받은 계정의 확인 로그인 — 키와 비밀번호가 다 있는 계정이면, 접속이 실제로 보내는 것을 보낸다. 자기 계정의 비밀번호 고정은 물려받은 쪽에 듣지 않는다(가짜 sshd)', async (t) => {
  const sshd = await K.fakeSshd(t); const pin = (id) => { const s = K.raw(id); K.must(BM.saveBmServer({ id, name: s.name, host: s.host, port: s.port, username: s.username, password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', osAuth: 'password' })); if (!BM.inheritActive(K.raw(id))) K.approve(id); return id; };
  for (const [w, mk, want] of [['물려받기만 · 표지가 남음', (id) => pin(id), 'monitor password'], ['전용 계정은 일부 기능에만', (id) => pin(K.own(id)), 'monitor 키']]) {
    K.clean(); const acc = K.shared('a', { keyRef: mkKey(`pin-${want.length}`) }); const x = mk(K.approve(K.mk({ host: '127.0.0.1', port: sshd.port }))); const s = K.raw(x); assert.equal(s.osAuth, 'password', w); const { ef } = REFS.accountSides(s).at(-1); assert.equal(ef.accountId, acc);
    const real = REFS.resolveOsAuth(s, { feature: 'bm-storage' }); sshd.got.length = 0; await K.quiet(() => SVC.probeOne([{ s, ef }], { accById: { get: (id) => KS.accountById(id) }, by: 'own' })); assert.deepEqual(sshd.got, [want], w); assert.equal(real.authKind === 'password' ? 'monitor password' : 'monitor 키', want, `${w} — 수집이 보내는 것과 같다`);
    K.line(x, acc); assert.equal(SVC.probeable([{ s: K.raw(x), ef }]).length, want === 'monitor 키' ? 1 : 0, `${w} — 이 서버만의 비밀번호로 붙는 서버로는 확인하지 않는다`);
  }
});
test('‘물려받기로 되돌리기’ · ‘승인’ 의 확인 로그인 — 승인 뒤 수집이 보낼 그 방식으로 확인한다. 되돌리기는 비밀번호 고정도 떼므로 키가 있는 계정이면 키로(가짜 sshd)', async (t) => {
  const sshd = await K.fakeSshd(t); const ask = (ids, clearOwn) => K.quiet(() => SVC.approveInherit({ ids, clearOwn, by: 'own', expectAddrs: Object.fromEntries(ids.map((i) => [i, K.at(i)])), expectKeys: Object.fromEntries(ids.map((i) => [i, BM.inheritKeyOf(K.raw(i))])) }));
  const bare = () => K.mk({ host: '127.0.0.1', port: sshd.port }); const pinned = () => { const id = K.mk({ host: '127.0.0.1', port: sshd.port, osAuth: 'password' }); assert.deepEqual([K.raw(id).osAuth, K.raw(id).password || ''], ['password', ''], '전제 — 고정 표지만 있고 비밀번호는 없다(CSV os_key=password 로 등록하면 이렇게 된다)'); return id; };
  let n = 0; for (const type of ['key', 'both', 'pw']) for (const clearOwn of [true, false]) for (const key of [true, false]) {
    const w = `${type} · ${clearOwn ? '되돌리기' : '승인'} · 서버가 받는 것 ${key ? '키' : '비밀번호'}`; K.clean(); Object.assign(sshd.takes, { key, pw: !key }); sshd.got.length = 0; n += 1;
    const acc = K.osAcc({ keyRef: type === 'pw' ? '' : mkKey(`ap-${n}`), password: type === 'key' ? '' : K.PW }); K.assign(acc); const id = pinned(); const r = await ask([id], clearOwn);
    // 승인됐다면 붙게 될 방식 — 실제로 승인해 놓고 접속 판정에 묻는다
    const way = () => { const a = REFS.resolveOsAuth(K.raw(id), { feature: 'bm-storage' }); return a.ok ? a.authKind : a.code; }; const sent = sshd.got.slice();
    if (r.ok) assert.deepEqual(sent, [way() === 'key' ? 'monitor 키' : 'monitor password'], `${w} — 확인한 방식과 붙는 방식이 다르다`);
    const want = clearOwn ? (type === 'pw' ? !key : key) : type !== 'key' && !key; assert.equal(r.ok, want, `${w} ${JSON.stringify(r)}`); if (!r.ok) assert.ok(!sent.includes(clearOwn && type !== 'pw' ? 'monitor password' : 'monitor 키'), `${w} 보냄 ${sent}`);
    if (clearOwn && type !== 'pw') assert.deepEqual([K.isStopped(acc), K.refused(acc)], [false, []], `${w} — 보내지 말았어야 할 비밀번호의 거부가 남았다`);
    if (!clearOwn && type === 'key') { assert.deepEqual(sent, []); assert.match(r.reason, /비밀번호로만 붙도록 정해져 있는데 이 공통 계정에는 비밀번호가 없습니다\(키만 있음\)/); }
  }
  // 여러 대를 함께 되돌릴 때 표지만 남은 한 대 때문에 나머지가 막히지 않는다
  K.clean(); Object.assign(sshd.takes, { key: true, pw: false }); sshd.got.length = 0; const acc = K.osAcc({ keyRef: mkKey('ap-many') }); K.assign(acc); const ids = [bare(), pinned(), bare()]; const r = await ask(ids, true); assert.deepEqual([r.ok, r.approved, sshd.got], [true, 3, ['monitor 키']], JSON.stringify(r));
});
test('전용 계정을 지우면 — 물려받을 계정을 정하는 저장소를 못 읽으면 ‘없음’ 이 아니라 모른다(나눠 쓰는 서버 · 모든 기능의 전용 계정)', async () => {
  for (const [w, brk] of [['키볼트', K.breakKv], ['법인 목록', K.breakDc], ['상태 파일', K.breakState]]) for (const split of [true, false]) {
    K.clean(); K.shared('kv'); const id = K.mk(); K.own(split ? K.approve(id) : id, split ? {} : { features: null }); const was = K.OPS.ownGone(K.raw(id)).after; assert.equal(was, split ? 'inherited' : 'pending', w);
    const fix = await K.quiet(brk); try { assert.deepEqual(K.OPS.ownGone(K.raw(id)), { after: 'unknown' }, `${w} 를 못 읽는 동안 · ${split ? '나눠 씀' : '모든 기능'}`); } finally { await K.quiet(fix); } assert.equal(K.OPS.ownGone(K.raw(id)).after, was, `${w} 가 돌아왔다`);
  }
  K.clean(); const id = K.own(K.mk(), { features: null }); assert.deepEqual(K.OPS.ownGone(K.raw(id)), { after: 'none' });
});
test('사용자 구분의 서버 — 구분이 없어졌는데 승인하지 않은 서버는 ‘접속하지 못하는 서버’ 가 아니다 · 구분에 계정이 없어 묶음 계정으로 붙는 서버도 평문이면 멈춘다', () => {
  const kind = () => K.must(A.putKind({ key: 'mine', name: '우리', base: 'bm-linux', auths: ['password'], features: null, note: '', ord: 90 }, { by: 'own' })); const put = (id) => { BM.setBmServersKind([{ id, expectAddr: K.at(id) }], 'mine'); return id; }; const bm = () => K.IX.buildKeyVaultView().bm;
  K.clean(); kind(); put(K.mk()); A.dropKind('mine', { by: 'own' }); assert.deepEqual(bm().blockedVault, { n: 0, kindMissing: 1, noAccount: 0 });
  K.clean(); kind(); K.shared('a'); const x = put(K.mk()); K.approve(x); assert.equal(K.why(x), ''); assert.equal(bm().kvUsers, 1); A.dropKind('mine', { by: 'own' });
});
test('이 서버가 쓰는 키 — 전용 쪽의 키와 물려받은 계정의 키는 다르다. 비밀번호만 있는 계정은 키를 쓰지 않는다', () => {
  K.clean(); const [mine, theirs, other] = ['two-1', 'two-2', 'two-3'].map((n) => mkKey(n)); K.shared('a', { keyRef: theirs }); const x = K.own(K.approve(K.mk()), { keyRef: mine, password: '' }); assert.deepEqual([mine, theirs, other].map((k) => REFS.usesKey(K.raw(x), k)), [true, true, false]);
  K.clean(); K.shared('a'); const y = K.own(K.approve(K.mk()), { keyRef: mine, password: '' }); const [, side] = REFS.accountSides(K.raw(y)); assert.equal(REFS.keyOfSide(K.raw(y), side), ''); assert.equal(REFS.usesKey(K.raw(y), theirs), false);
});
test('새 비밀번호를 먼저 확인할 후보 — 물려받은 쪽으로 이 계정을 쓰는 서버는 전용 키가 있어도 뒤로 가지 않는다', async () => {
  K.clean(); const acc = K.shared('a'); const x = K.own(K.approve(K.mk()), { keyRef: mkKey('own-key'), password: '' }); const y = K.approve(K.mk());
  const r = await SVC.saveAccountChecked({ input: { ...KS.accountById(acc), password: 'New#2' }, by: 'own' }); assert.equal(r.code, 'need-verify'); assert.deepEqual(r.candidates.map((c) => c.id), [x, y]);
});

/* 소스 스윕 — 기능도 shared 도 없이 effectiveAccountOf 를 부르면 전용 쪽만 보인다. 새 자리는 accountSides 를 쓰거나, 왜 한 쪽이면 되는지를 여기에 적는다. */
const ONE_SIDE = {
  'bmusage/onboard/refs.js': [
    ['const ea = effectiveAccountOf(server);', 3, 'resolveOsAuth(serverForFeature 를 지난 한 쪽) · onceLoginOf(한 번만 쓸 비밀번호는 전용 쪽 · 되맞춤은 물려받은 쪽의 사본으로 부른다) · sharedAuthBlocked(부르는 곳이 쪽마다 그 쪽의 사본을 준다)'],
    ['effectiveAccountOf(s).pending', 1, 'withResolvedOne — serverForFeature 를 지난 한 쪽'],
  ],
  'sshaccess/service.js': [
    ['const ea = REFS.effectiveAccountOf(s);', 1, 'effAccount — accountFields 가 쪽마다 그 쪽의 사본으로 부른다'],
    ['ef: REFS.effectiveAccountOf(s) }, accById.get)', 1, 'effectiveKeyId — accountFields 가 쪽마다 그 쪽의 사본으로 부른다'],
    ['const accId = REFS.effectiveAccountOf(s).accountId;', 1, 'chooseServerKey — 서버가 직접 고른 계정에서만 키를 고른다(전용 쪽)'],
  ],
  'keyvault/adapters/bm.js': [['const ef = REFS.effectiveAccountOf(bare);', 1, '전용 계정을 뗀 사본']],
  'pwrotate/credsync.js': [
    ['REFS.effectiveAccountOf(sv).accountId', 1, 'placeOf — sidesOf 가 쪽마다 그 쪽의 사본으로 부른다'],
    ['const ef = REFS.effectiveAccountOf(rest);', 1, 'sidesOf — 물려받은 쪽의 사본'],
    ['const ef = REFS.effectiveAccountOf(sv);', 1, 'sharedLogin — 쪽의 사본'],
  ],
};
test('소스 스윕 — 쪽을 밝히지 않는 effectiveAccountOf 는 까닭을 적은 자리뿐이다', () => {
  const SRC = path.join(HERE, '../src'); const files = fs.readdirSync(SRC, { recursive: true }).map(String).filter((f) => f.endsWith('.js')); const seen = {}; const bad = [];
  for (const f of files) {
    const src = stripComments(fs.readFileSync(path.join(SRC, f), 'utf8')); if (!src.includes('effectiveAccountOf')) continue; const rel = f.split(path.sep).join('/');
    for (const m of src.matchAll(/effectiveAccountOf\(/g)) {
      let d = 1; let i = m.index + m[0].length; for (; i < src.length && d; i += 1) d += { '(': 1, ')': -1 }[src[i]] || 0;
      if (/function $/.test(src.slice(m.index - 9, m.index)) || /\bshared\b|\bfeature\b/.test(src.slice(m.index, i))) continue;
      const ls = src.lastIndexOf('\n', m.index) + 1; const row = src.slice(ls, src.indexOf('\n', m.index)); const hit = (ONE_SIDE[rel] || []).find(([w]) => row.includes(w));
      if (hit) seen[`${rel} ${hit[0]}`] = (seen[`${rel} ${hit[0]}`] || 0) + 1; else bad.push(`${rel}: ${row.trim().slice(0, 140)}`);
    }
  }
  assert.deepEqual(bad, [], '기능도 shared 도 없이 부른다 — accountSides 를 쓰거나 이 시험의 목록에 까닭을 적는다');
  for (const [rel, list] of Object.entries(ONE_SIDE)) for (const [w, n] of list) assert.equal(seen[`${rel} ${w}`] || 0, n, `목록이 낡았다: ${rel} ${w}`);
});
