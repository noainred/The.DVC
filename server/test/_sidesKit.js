/**
 * 시험 도구 — 한 서버에 계정 둘(전용은 일부 기능에만 · 나머지는 물려받은 계정). 실제 등록부 · 키 저장소 · 키볼트 · 상태 파일 · 문(accountGate) · 해석을 쓰고 **접속만 가짜**다
 *   (확인 로그인 `ask` 를 늘 준다 — 빼면 진짜로 로그인한다). 설정 폴더는 이 도구를 들인 파일마다 하나.
 */
import './_isolateConfig.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { breakDcList, breakState as breakStateFile, breakVault } from './_unreadStores.js';

export const DIR = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'sides-'));
Object.assign(process.env, { CONFIG_DIR: DIR, AUTH_ENABLED: 'true', DATA_SOURCE: 'live', SETTINGS_OWNERS: 'own', SSRF_ALLOW_LOOPBACK: 'true', SSH_HOSTKEY_POLICY: 'observe' });
for (const k of ['CENTRAL_URL', 'WINRM_TLS_VERIFY', 'TLS_PEER_POLICY']) delete process.env[k];
process.on('exit', () => { try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
const imp = (m) => import(`../src/${m}.js`);
export const SV = await imp('security/secretVault'); SV.saveSecretsPolicy({ mode: 'encrypted', level: 1 });
export const [KS, REFS, BM, ST, CT, SVC, G, T, OC, DC, L1, A, OPS, IX] = await Promise.all(['bmusage/onboard/keyStore', 'bmusage/onboard/refs', 'bmstor/registry', 'sshaccess/state', 'bmusage/onboard/connTest',
  'sshaccess/service', 'sshaccess/accountGate', 'sshaccess/accountTrust', 'sshaccess/outcome', 'datacenter/store', 'sshaccess/loginOnce', 'keyvault/accounts', 'keyvault/ops', 'keyvault/index'].map(imp));
const { addrKey } = await imp('bmusage/onboard/bindRule'); const { store } = await imp('store');
store.snapshot = { ...store.get(), vcenters: [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }, { id: 'vcC', name: 'KR-PUS' }] };
DC.addDatacenter({ id: 'dca', name: 'DCA' }); DC.addDatacenter({ id: 'dcb', name: 'DCB' });
const HOME_DC = { vcA: 'dca', vcB: 'dcb', vcC: 'dca' }; for (const [v, d] of Object.entries(HOME_DC)) DC.setVcenterDatacenter(v, d);

export const must = (r, w = '') => { if (!r || r.ok === false) throw new Error(`${w} ${JSON.stringify(r)}`); return r; };
export const quiet = async (fn) => { const k = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = k; } };
export const PW = 'Shared#Common-1'; export const MIN = 60_000;
export const raw = (id) => BM.bmServerRawOf(id); export const at = (id) => { const s = raw(id); return addrKey(s.host, s.port, s.username); };
let n = 0; export const clock = { now: Math.floor(Date.now() / 3_600_000) * 3_600_000 };
/** pw — 서버 id → 그 서버가 받는 비밀번호(이름별이면 { 이름: 값 }) · sent — 문을 지나 나간 로그인 · asked — 확인하러 간 서버 */
export const pw = new Map(); export const sent = []; export const asked = [];
const takes = (id, user) => { const v = pw.get(id); return v && typeof v === 'object' ? v[user] : v; };
/** 서버 · 계정 · 정지를 모두 치운다. */
export function clean() {
  for (const s of BM.listBmServers()) BM.removeBmServer(s.id);
  for (const l of ['linux', 'windows', 'common']) ST.setAssign('vcA', l, null, { by: 'own' });
  for (const a of A.listAccts()) A.dropAcct(a.id, { by: 'own' });
  for (const [v, d] of Object.entries(HOME_DC)) DC.setVcenterDatacenter(v, d);
  sent.length = 0; asked.length = 0; pw.clear();
  G._resetAccountGateForTest({ now: () => clock.now, maint: async () => () => false,
    ask: async (id, acct) => { asked.push(id); const a = KS.accountById(acct); return takes(id, KS.loginNameOf(a)) === a.password ? { ok: true } : { ok: false, kind: 'auth-rejected' }; } });
}
export function mk(over = {}) {
  n += 1; const r = must(BM.saveBmServer({ name: `s${n}`, host: `10.9.0.${n}`, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', os: 'linux', addrOnly: true, ...over }), 'mk');
  pw.set(r.server.id, PW); return r.server.id;
}
/** 물려받기를 승인한다. */
export const approve = (id, dc = 'dca') => { const r = BM.setBmServersInherit([{ id, expectAddr: at(id), expectKey: BM.inheritKeyOf(raw(id)), dc }], { by: 'own' }); if (r.done.length !== 1) throw new Error(JSON.stringify(r)); return id; };
/** 명령 실행에만 쓰는 전용 계정을 붙인다(= 나눠 쓰는 서버). */
export const own = (id, o = {}) => { must(BM.setBmServerOwn(id, { username: 'cmd', password: 'Own#1', features: ['server-cmd'], ...o }, { expectAddr: at(id) }), 'own'); return id; };
/** 구분 전체 계정(kv_…) · 묶음 공통 계정(a_…) — 둘 다 물려받을 수 있다. */
export const kvAcc = (o = {}) => must(A.putAcct({ corp: 'dca', kind: 'bm-linux', auth: 'password', username: 'monitor', domain: '', keyRef: '', via: '', port: null, features: null, expires: null, note: '', password: PW, ...o }, { by: 'own', pwChanged: true }), 'kv').account.id;
export const osAcc = (o = {}) => { n += 1; return must(KS.saveAccount({ name: `acc-${n}`, kind: 'os', corp: '', os: 'linux', username: 'monitor', password: PW, ...o }, { by: 'own' }), 'acc').account.id; };
export const assign = (account, level = 'linux', o = {}) => { const r = ST.setAssign('vcA', level, account ? { account, auth: '', via: '', port: null, ...o } : null, { by: 'own' }); if (r.ok === false && r.code !== 'not-set') throw new Error(JSON.stringify(r)); };
/** 계정 하나를 만들어 물려받게 한다 — 'a' 묶음 공통 계정 · 'kv' 구분 전체 계정. */
export const shared = (type, o = {}) => { if (type === 'kv') return kvAcc(o); const a = osAcc(o); assign(a); return a; };
export const line = (id, acct, password = `Rn#${id}`) => { must(BM.putBmServerSplits([{ sid: id, acct, login: 'monitor', password, expectAddr: at(id) }], { by: 'rotate' }), 'line'); return password; };
export const resolved = (id, feature = 'bm-storage') => REFS.withResolvedAuth([raw(id)], { feature })[0];
export const why = (id, feature) => resolved(id, feature).authErrorCode || '';
/** 폴러처럼 한 번 — 해석하고 문을 지난다. until 을 주면 보낸 뒤 그것을 기다린다. @returns {Promise<string>} '통과' · '거부' · '해석:<코드>' · '문:<코드>' */
export async function go(id, { feature = 'bm-storage', srv = null, until = null } = {}) {
  const s = srv || resolved(id, feature); if (s.authErrorCode) return `해석:${s.authErrorCode}`;
  const r = await quiet(() => G.gateAccountLogin(s, async () => { sent.push({ id, user: s.username, pw: s.password }); if (until) await until; return takes(id, s.username) === s.password ? { ok: true } : { ok: false, authFailed: true }; },
    { feature, rejected: (x) => x?.authFailed === true, stopped: (code) => ({ ok: false, gated: code }) }));
  return r.gated ? `문:${r.gated}` : r.ok ? '통과' : '거부';
}
/** 루프백의 가짜 sshd — 키는 받고 비밀번호는 onPassword 를 부른 뒤 거부한다(takes 를 바꾸면 반대로도: { key, pw }). got: 서명까지 온 로그인(`이름 방식`). */
export async function fakeSshd(t, { onPassword = () => {} } = {}) {
  const ssh2 = (await import('ssh2')).default; const got = []; const takes = { key: true, pw: false }; const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const sshd = new ssh2.Server({ hostKeys: [privateKey] }, (c) => {
    c.on('error', () => {}); c.on('ready', () => c.on('session', (o) => o().on('exec', (g) => { const q = g(); q.write('ok\n'); q.exit(0); q.end(); })));
    c.on('authentication', (x) => { if (x.method === 'none') return x.reject(['publickey', 'password']); if (x.method === 'publickey') { if (!takes.key) return x.reject(['publickey', 'password']); if (x.signature) got.push(`${x.username} 키`); return x.accept(); } got.push(`${x.username} ${x.method}`); onPassword(); return takes.pw && x.password === PW ? x.accept() : x.reject(['publickey']); });
  });
  await new Promise((ok) => { sshd.listen(0, '127.0.0.1', ok); }); t.after(() => sshd.close()); return { port: sshd.address().port, got, takes };
}
export const ver = (a) => String(KS.accountSecretVersion(KS.accountById(a)));
export const isStopped = (a) => { const s = ST.accountStopFor(a, ver(a)); return !!s && !s.unreadable; };
export const refused = (a) => ST.listAccountRefused(a, ver(a)).map((x) => x.sid);

export const breakDc = () => breakDcList(DIR); export const breakKv = () => breakVault(DIR); export const breakState = () => breakStateFile(DIR);
clean();
