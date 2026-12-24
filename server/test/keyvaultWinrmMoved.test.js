// 키볼트 — WinRM 으로 붙는 서버를 ‘이 서버만의 비밀번호’ 로 시험하는 사이 그 줄이 바뀌면, 옛 값의 결과를 새 값의 ‘확인됨’ · ‘거부됨’ 으로 적지 않는다(SSH 는 keyvaultImportHold5 · connTest.ownPasswordChanged). 설계 docs/design/key-vault/README.md §12.5.
import './_isolateConfig.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

Object.assign(process.env, { DATA_SOURCE: 'live', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' }); for (const k of ['CENTRAL_URL', 'WINRM_TLS_VERIFY', 'TLS_PEER_POLICY']) delete process.env[k];
(await import('../src/security/secretVault.js')).saveSecretsPolicy({ mode: 'encrypted', level: 1 });
fs.writeFileSync(path.join(process.env.CONFIG_DIR, 'tls-ca-bundle.pem'), fs.readFileSync(new URL('./fixtures/rvI-tls/ca.crt', import.meta.url))); (await import('../src/security/tlsTrust.js')).loadCaBundle({ force: true });
const { fakeWinrm } = await import('./_fakeWinrm.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const BM = await import('../src/bmstor/registry.js'); const ST = await import('../src/sshaccess/state.js'); const OPS = await import('../src/keyvault/ops.js'); const V = await import('../src/keyvault/view.js'); const DC = await import('../src/datacenter/store.js');
const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { store } = await import('../src/store.js'); DC.addDatacenter({ id: 'dca', name: '폴란드' }); DC.setVcenterDatacenter('vcA', 'dca');
store.snapshot = { ...store.get(), initial: undefined, source: 'live', vcenters: [{ id: 'vcA', name: 'KR-SEL', status: 'connected' }], vms: [], hosts: [] };
let pw = 'none'; let hook = null; const accounts = {}; Object.defineProperty(accounts, 'corp\\svc', { enumerable: true, get() { const f = hook; hook = null; const now = pw; f?.(); return now; } }); const W = await fakeWinrm({ accounts, stdout: 'ok' }); test.after(() => W.close());

let n = 0;
/** 묶음의 AD 계정을 WinRM 으로 물려받는 서버 한 대. line — 이 서버만의 비밀번호를 둔다. */
const setup = () => {
  n += 1; for (const s of BM.listBmServers()) BM.removeBmServer(s.id); const a = KS.saveAccount({ name: `win-${n}`, kind: 'os', corp: 'vcA', os: 'windows', logon: 'ad', domain: 'CORP', username: 'svc', password: `Sh#${n}` }, { by: 'own' }); assert.equal(a.ok, true, a.reason);
  const g = ST.setAssign('vcA', 'windows', { account: a.account.id, auth: '', via: 'winrm', port: W.port }, { by: 'own' }); assert.equal(g.ok, true, g.reason); const id = BM.saveBmServer({ name: `w${n}`, host: '127.0.0.1', port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'windows', addrOnly: true }).server.id;
  const at = () => { const s = BM.bmServerRawOf(id); return addrKey(s.host, s.port, s.username); }; assert.equal(BM.setBmServerInherit(id, { on: true, expectAddr: at(), by: 'own' }).ok, true);
  return { id, line: (password) => { const w = BM.putBmServerSplits([{ sid: id, acct: a.account.id, login: 'CORP\\svc', password, expectAddr: at() }], { by: 'rotate' }); assert.equal(w.ok, true, w.reason); } };
};
const stateOf = async (id) => { V.invalidate(); return (await V.importRows()).rows.find((x) => x.ref === `bm:${id}`).state; };

test('WinRM — 시험하는 사이 이 서버만의 비밀번호가 바뀌었으면 결과를 적지 않는다. 안 바뀌었으면 적는다', async () => {
  const quiet = [console.warn, console.log]; console.warn = console.log = () => {};
  try {
    for (const change of [false, true]) for (const pass of [true, false]) {
      const s = setup(); s.line('Line#1'); pw = pass ? 'Line#1' : 'nope'; await new Promise((r) => { setTimeout(r, 5); }); hook = change ? () => s.line('Line#2') : null; const sent = W.st.auths.length;
      const t = await OPS.testTarget({ serverId: s.id, which: 'shared', by: 'own' }); assert.equal(t.ok, pass, JSON.stringify(t)); assert.equal(W.st.auths.length, sent + 1, '한 번만 보낸다'); assert.equal(BM.bmServerRawOf(s.id).split.password, change ? 'Line#2' : 'Line#1');
      assert.equal(await stateOf(s.id), change ? 'unverified' : pass ? 'ok' : 'rejected', JSON.stringify([change, pass]));
    }
  } finally { [console.warn, console.log] = quiet; }
});
