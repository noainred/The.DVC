import './_isolateConfig.js';
/**
 * bmOnboardRotated3141.test.js — v3.141(5차 반증 5C-8): 비밀번호 일괄 변경으로 바꾼 서버(이 서버만의 비밀번호 = 전용 계정)를 서버 등록 파일(CSV)이 공통 계정으로 다시 묶는 행.
 * 왜: 처음 등록할 때 쓴 파일을 그대로 다시 올리면 분석은 ‘갱신’ 이라고만 했고, 적용하면 난수를 가진 서버에 공통 계정의 비밀번호가 나가 거부됐다(그 거부가 쌓이면 같은 공통 계정을 쓰는 다른 서버의 수집도 멈춘다).
 *   이미 나눈 줄(splits)이 있는 서버에는 경고가 있었는데, 자기 비밀번호로 붙던 서버에는 아무 말이 없었다. iDRAC 의 idrac-rotated-* 와 같은 자리다.
 * 근거는 키볼트가 적는 출처(rotate) 하나다 — 이 포탈이 바꾸지 않은 서버(사람이 넣은 비밀번호)에는 말하지 않는다. 원장은 열지 않는다.
 * 회차 · 저장 계정 갱신 · 등록부 · 키볼트 · 분석 · 적용 · 라우트 · 엣지 적용은 실제 코드이고, 회차가 붙는 서버만 가짜다.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pwBox } from './_pwBox.js';

process.env.AUTH_ENABLED = 'true'; process.env.SETTINGS_OWNERS = 'own';
const B = await pwBox('bmrot3141', { source: 'live' }); const { generateSecret, generateToken } = await import('../src/auth/totp.js'); const SECRET = generateSecret();
fs.writeFileSync(path.join(B.tmp, 'users.json'), JSON.stringify({ users: [{ username: 'own', role: 'admin', totpEnabled: true, totpSecret: SECRET }] }));
const BM = await import('../src/bmstor/registry.js'); const KS = await import('../src/bmusage/onboard/keyStore.js'); const REFS = await import('../src/bmusage/onboard/refs.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js'); const { ed25519Key } = await import('./_sshKeyFixtures.js');
const RUN = await import('../src/bmusage/onboard/onboardRun.js'); const P = await import('../src/bmusage/onboard/importParse.js'); const A = await import('../src/bmusage/onboard/importAnalyze.js'); const ED = await import('../src/bmusage/onboard/edgeDeploy.js'); const EA = await import('../src/bmusage/onboard/edgeApply.js');
const { store } = await import('../src/store.js'); const snap0 = store.snapshot; store.snapshot = { ...store.get(), vcenters: [{ id: 'vc1', name: 'KR-SEL', status: 'connected' }] }; const CORPS = store.snapshot.vcenters;
let _srv = null; after(() => { _srv?.close(); store.snapshot = snap0; try { fs.rmSync(B.tmp, { recursive: true, force: true }); } catch { /* 임시 폴더 — 남아도 된다 */ } });

const OLD = B.C[0]; const ROT = 'Rotated#Value-2026x'; const SHARED = 'Shared#Common-1'; const OWN = 'os-rotated-shared'; const EDGE = 'os-split-edge'; const UNREAD = 'os-rotated-unknown'; const DROP = 'os-rotated-dropped';
const key = KS.addKey({ name: 'k-ops', privateKey: ed25519Key().pem }, { by: 'own' }).key; assert.ok(key);
const mkAcc = (name, username, more = {}) => { const r = KS.saveAccount({ name, kind: 'os', corp: '', os: 'linux', username, password: SHARED, ...more }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account.id; };
const COMMON = mkAcc('linux-common', 'root'); const KEYED = mkAcc('linux-keyed', 'root', { keyRef: key.id }); mkAcc('linux-monitor', 'monitor');
const byId = (id) => BM.bmServerRawOf(id); const at = (id) => { const s = byId(id); return addrKey(s.host, s.port, s.username); }; let n = 0;
/** 자기 비밀번호로 붙는 물리 서버 한 대. */
const add = (o = {}) => { n += 1; const r = BM.saveBmServer({ name: `srv${n}`, host: `10.7.0.${n}`, port: 22, os: 'linux', username: 'root', password: OLD, mounts: ['/'], enabled: true, vcenterId: 'vc1', collectVia: 'central', ...o }); assert.equal(r.ok, true, JSON.stringify(r)); return r.server.id; };
/** 일괄 변경이 저장 계정을 갱신할 때와 같은 저장(credsync writeServers) — 첫 시험이 실제 회차로 같은 표지가 남는 것을 확인한다. */
const rotate = (id, password = ROT) => { const { split: _s, ...own } = byId(id); assert.equal(BM.applyBmServerBatch([{ ...own, password }], { src: 'rotate' }).ok, true); return id; };
const bind = (id, acc) => assert.equal(BM.setBmServerCredRef(id, acc, { expectAddr: at(id) }).ok, true);
/** 접속할 때 나가는 것 — 비밀번호 · ‘키’ · 붙지 못하는 까닭. */
const sends = (id) => { const a = REFS.resolveOsAuth(byId(id), { peek: true }); return a.ok ? a.password || a.authKind : a.code; };

const D = await RUN.defaultOnboardDeps(); const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,os_key,collect_via,mounts,enabled,note';
const csv = (...rows) => `${[HDR, ...rows.map((o) => HDR.split(',').map((k) => o[k] ?? ({ corp: 'KR-SEL', collect_via: 'central', mounts: '/' })[k] ?? '').join(','))].join('\r\n')}\r\n`;
const ctx = (over = {}) => RUN.buildOnboardCtx({ D, corps: CORPS, isEdge: false, myCorps: [], edgeOf: () => ({ agent: 'edge-a', online: true }), rttOf: null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...over }).ctx;
const analyze = async (rows, over) => A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(...rows)))).rows, ctx(over)).rows;
const rowFor = (id, over = {}) => { const s = byId(id); return { name: s.name, os_host: s.host, os_port: s.port, os_cred: 'linux-common', ...over }; };
const codes = (r) => r.warnings.map((w) => w.code); const said = (r) => codes(r).filter((c) => /^os-(rotated|split)/.test(c)); const text = (r, code = OWN) => r.warnings.find((w) => w.code === code)?.text || '';
const one = async (o, over) => { const [r] = await analyze([o], over); assert.notEqual(r.action, 'reject', r.reason); return r; };
const apply = (rows, ...lines) => RUN.applyOnboard(rows, { D, by: 'own', confirmed: new Set(lines) });
/** 이 행이 무엇을 말하는가 — [경고, 확인이 필요한가]. */
const tells = async (o, over) => { const r = await one(o, over); return [said(r), !!r.needConfirm]; };
/* 6E-2 — 공통 계정을 고르지 않은 행의 말 */
const DROPPED = 'os-cred-dropped'; const OTHER = 'os-cred-dropped-other'; const REF = 'os-ref-dropped'; const KEPT = 'os-cred-kept'; const NOAUTH = 'os-no-auth'; const PORT = 'os-port-default';
/** 계정에 대해 하는 말 전부 — [경고, 확인이 필요한가]. */
const about = (r) => [codes(r).filter((c) => /^os-(cred|ref|no-auth|port|password|rotated|split|edge)/.test(c)).sort(), !!r.needConfirm]; const says = async (o, over) => about(await one(o, over));
const NONE = [[], false]; const ASK = [[OWN], true]; const ASK_DROP = [[OWN, DROP], true]; const ASK_EDGE = [[EDGE], true];

test('5C-8 — 실제 회차로 바꾼 서버를 처음 등록할 때의 파일로 다시 올린다: 분석이 말하고 확인을 받는다 · 확인하지 않으면 그대로 · 확인하면 말한 대로', async () => {
  await B.reset({ credSync: true }); const id = add(); const k = `bm:${id}`; B.servers.set(byId(id).host, { acc: { root: OLD }, log: [], probe: { uid: 0, escalation: 'root' } });
  assert.deepEqual(await tells(rowFor(id)), NONE, '바꾸기 전에는 말하지 않는다 — 사람이 넣은 비밀번호다');
  const { id: op } = await B.O.createOp({ campaign: '다시 올리기', kind: 'os', method: 'random', candidates: B.C, pilotCount: 5, accounts: { root: true, linuxLogin: ['root'], loginSelf: true, extra: [] }, scope: { keys: [k] } }, { by: 'own' });
  await B.precheck(op); await B.plan(op); await B.wave(op, { ackAttention: true }); assert.deepEqual(B.st(op, k), ['changed', ''], '전제 — 바꿨다'); const rnd = B.servers.get(byId(id).host).acc.root; assert.notEqual(rnd, OLD); assert.equal(sends(id), rnd, '전제 — 저장 계정도 새 값이다');

  const rows = await analyze([rowFor(id)]); const [r] = rows; assert.equal(r.action, 'update'); assert.deepEqual([said(r), r.needConfirm], [[OWN], true]);
  const w = text(r); for (const re of [/비밀번호 일괄 변경으로 바꾼/, /공통 계정의 계정과 비밀번호로 접속합니다/, /거부됩니다/, /따로 확인해야 적용합니다/, /os_cred 를 비우세요/]) assert.match(w, re); assert.ok(!w.includes('`') && !w.includes(rnd) && !JSON.stringify(rows).includes(SHARED)); assert.doesNotMatch(w, /지웁니다|엣지/, '비밀번호는 서버 칸에 남는다 — 지운다고 하지 않는다');
  // 확인하지 않으면 그 행만 건너뛴다
  const no = apply(rows); assert.deepEqual([no.ok, no.nothing, no.applied.unconfirmed, no.unconfirmedRows.map((x) => [x.line, x.name])], [true, true, 1, [[r.line, r.name]]]); const why = no.unconfirmedRows[0]; assert.match(why.reason, /이 서버만의 비밀번호 대신 공통 계정의 비밀번호로 접속하게 바꾸는 행/); assert.match(why.reason, /확인한 뒤 다시 적용하세요/); assert.doesNotMatch(why.reason, /엣지/); assert.equal(why.toShared, true); assert.equal(sends(id), rnd);
  // 확인하면 말한 대로 — 공통 계정의 비밀번호가 나가고 난수는 서버 칸에 남는다. 이미 묶은 뒤에는 같은 파일이 더 말하지 않는다
  const yes = apply(rows, r.line); assert.deepEqual([yes.ok, yes.applied.os, yes.applied.unconfirmed], [true, 1, undefined]); assert.equal(byId(id).credRef, COMMON); assert.equal(sends(id), SHARED); assert.equal(byId(id).password, rnd); assert.deepEqual(await tells(rowFor(id)), NONE);
});

test('5C-8 — 말하지 않는 행: 사람이 넣은 비밀번호 · 바꾼 뒤 사람이 다시 넣음 · 계정 칸을 비움 · 키로 붙게 됨 · 개별 계정 · 새 서버 · 이미 공통 계정으로 붙는 서버', async () => {
  const plain = add(); const typed = rotate(add()); assert.equal(BM.saveBmServer({ ...byId(typed), password: 'Human#Typed-1' }).ok, true); const rot = rotate(add()); const on = rotate(add()); bind(on, COMMON); assert.equal(sends(on), SHARED, '전제 — 사람이 이미 공통 계정으로 돌렸다');
  for (const [o, why] of [[rowFor(plain), '사람이 넣은 비밀번호'], [rowFor(typed), '바꾼 뒤 사람이 다시 넣었다'], [rowFor(rot, { os_cred: '' }), '계정 칸을 비운 행'], [rowFor(rot, { os_cred: '', os_key: 'password' }), '비밀번호 고정 — 자기 비밀번호로 붙는다'], [rowFor(rot, { os_key: 'k-ops' }), '고른 키로 붙는다'],
    [rowFor(rot, { os_cred: 'linux-keyed' }), '계정의 기본 키로 붙는다'], [rowFor(rot, { os_cred: '개별:root' }), '개별 계정'], [{ name: 'brand-new', os_host: '10.7.9.1', os_cred: 'linux-common' }, '새 서버'], [rowFor(on), '이미 그 계정이다'], [rowFor(on, { os_cred: 'linux-monitor' }), '공통 계정에서 다른 공통 계정으로']]) assert.deepEqual(await tells(o), NONE, why);
  assert.deepEqual(await tells(rowFor(rot, { os_cred: 'linux-keyed', os_key: 'password' })), ASK, '기본 키가 있어도 비밀번호로 고정하면 비밀번호가 나간다');
  // 계정을 건드리지 않는 저장(이 파일의 다른 칸)은 바꾼 표지를 지우지 않는다 — 다음 파일도 말한다
  const rows = await analyze([rowFor(rot, { os_cred: '', mounts: '/data' })]); assert.equal(apply(rows).applied.os, 1); assert.deepEqual([byId(rot).mounts, sends(rot)], [['/data'], ROT]); assert.deepEqual(await tells(rowFor(rot)), ASK);
});

test('5C-8 — 주소 · 포트나 계정 이름이 바뀌는 행은 저장된 비밀번호를 지운다고 말하고, 말한 대로 된다', async () => {
  const a = rotate(add()); const b = rotate(add()); const c = rotate(add());
  const user = await one(rowFor(a, { os_cred: 'linux-monitor' })); assert.deepEqual([said(user), user.needConfirm], ASK_DROP); assert.match(text(user, DROP), /저장된 이 서버만의 비밀번호를 지웁니다\(주소 · 포트나 계정 이름이 바뀝니다\)/); assert.match(text(user), /os_cred 를 비우세요/);
  const host = await one(rowFor(b, { os_host: '10.7.9.2' })); assert.deepEqual([said(host), host.needConfirm], ASK_DROP); const port = await one(rowFor(c, { name: byId(c).name, os_port: 2222 })); assert.deepEqual([said(port), port.needConfirm], ASK_DROP);
  for (const r of [host, port]) assert.match(text(r, DROP), /같은 서버의 주소만 옮긴 것이면 os_cred 를 비워 적용한 뒤 설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로 그 비밀번호를 넣으세요/);
  // 글이 가리키는 자리가 화면에 있다 — 이 경고는 키볼트가 켜진 포탈에서만 나오고, 그 포탈의 서버 고치기 폼에는 비밀번호 칸이 없다
  { const web = (f) => fs.readFileSync(new URL(`../../web/src/views/${f}`, import.meta.url), 'utf8'); assert.match(web('keyvault/TargetPanel.jsx'), />전용 계정 넣기<\/button>/); assert.match(web('Settings.jsx'), /k: 'key-vault', label: '키볼트',[^\n]*group: 'security'/); assert.match(web('tools/BmStorageTool.jsx'), /\{!keyvault && <label>비밀번호<input/); }
  for (const [id, r, want] of [[a, user, ['root', 'monitor']], [b, host, ['root', 'root']], [c, port, ['root', 'root']]]) { assert.equal(byId(id).username, want[0]); assert.equal(apply([r], r.line).applied.os, 1); assert.deepEqual([byId(id).username, byId(id).password, sends(id)], [want[1], '', SHARED]); }
  // 시키는 대로 하면 — 계정 칸을 비워 적용한 뒤 키볼트에서 전용 계정을 넣는다 — 그 서버는 새 주소에서 바꾼 값으로 붙는다
  const d = rotate(add()); const only = await one(rowFor(d, { os_cred: '', os_host: '10.7.9.77' })); assert.deepEqual([said(only), !!only.needConfirm], [[], true], '바꾼 값을 지우는 행이라 확인을 받는다(6E-2)'); assert.equal(apply([only]).applied.unconfirmed, 1); assert.equal(apply([only], only.line).applied.os, 1); assert.equal(byId(d).password, ''); const KV = await import('../src/keyvault/ops.js');
  const put = await KV.saveServerOwn({ serverId: d, expectAddr: at(d), input: { auth: 'password', username: 'root', password: ROT }, verify: false, by: 'own' }); assert.equal(put.ok, true, JSON.stringify(put)); assert.deepEqual([byId(d).host, sends(d)], ['10.7.9.77', ROT]);
});

test('5C-8 — 바꾼 값이 공통 계정의 비밀번호와 같으면(한 값으로 맞춘 회차) 묶어도 거부되지 않는다 — 말하지도 확인을 받지도 않는다 · 계정 이름이 다르면 말한다 · 값을 못 읽으면 말한다', async () => {
  const a = rotate(add(), SHARED); assert.deepEqual(await tells(rowFor(a)), NONE); assert.deepEqual(await tells(rowFor(a, { os_host: '10.7.9.3' })), NONE, '주소를 함께 옮겨도 같은 값이다'); assert.deepEqual(await tells(rowFor(a, { os_cred: 'linux-monitor' })), ASK_DROP, '다른 계정의 비밀번호는 바꾼 값인지 모른다'); assert.deepEqual(await tells(rowFor(a, { collect_via: 'edge' })), ASK_EDGE, '엣지의 공통 계정이 같은 값인지는 중앙이 모른다');
  const over = { D: { ...D, BM: { ...D.BM, bmServerRawOf: (id) => ({ ...byId(id), password: '', vaultIssue: 'vault-value-lost' }) } } }; const c = RUN.buildOnboardCtx({ ...over, corps: CORPS, isEdge: false, myCorps: [], edgeOf: () => null, rttOf: null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }).ctx; assert.deepEqual(said(A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(rowFor(a))))).rows, c).rows[0]), [OWN]);
});

test('5C-8 — 키로 붙던 서버를 공통 계정의 비밀번호로 바꾸는 행도 말한다(그 서버의 비밀번호는 바꾼 값이다) · 명령에만 전용 계정을 쓰는 서버도 같다', async () => {
  const k = rotate(add()); assert.equal(BM.setBmServerKeyRef(k, key.id, { expectAddr: at(k) }).ok, true); assert.equal(sends(k), 'key', '전제 — 지금은 키로 붙는다'); assert.deepEqual(await tells(rowFor(k)), ASK); assert.deepEqual(await tells(rowFor(k, { os_key: 'k-ops' })), NONE, '키 그대로');
  const part = add({ password: '' }); assert.equal(BM.setBmServerOwn(part, { username: 'root', password: OLD, features: ['server-cmd'] }, { expectAddr: at(part) }).ok, true); rotate(part); assert.deepEqual(byId(part).ownFeatures, ['server-cmd'], '전제 — 일부 기능에만 쓰는 전용 계정');
  const r = await one(rowFor(part)); assert.deepEqual([said(r), r.needConfirm], ASK); assert.equal(apply([r], r.line).applied.os, 1); assert.deepEqual([byId(part).ownFeatures, sends(part)], [undefined, SHARED], '모든 기능이 공통 계정으로 붙는다');
});

test('5C-8 — 이미 나눈 줄의 경고와 겹치지 않는다: 줄로 붙는 서버는 예전 경고 하나 · 줄이 잠든 서버는 지금 쓰는 비밀번호로 말한다', async () => {
  const two = mkAcc('linux-two', 'root', { password: 'Shared#Two' }); const split = add({ password: '' }); bind(split, COMMON); assert.equal(BM.putBmServerSplits([{ sid: split, acct: COMMON, login: 'root', password: ROT, expectAddr: at(split) }]).ok, true);
  assert.deepEqual(await tells(rowFor(split)), NONE); assert.deepEqual(await tells(rowFor(split, { os_cred: 'linux-two' })), [['os-split-other'], false], '예전 그대로 — 경고만'); assert.deepEqual(await tells(rowFor(split, { collect_via: 'edge' })), ASK_EDGE);
  // 전용 계정을 바꾼 표지가 남은 채 나눈 서버 — 키로 붙는 동안에도 지금의 값은 줄의 것이다
  const both = rotate(add()); bind(both, COMMON); assert.equal(BM.putBmServerSplits([{ sid: both, acct: COMMON, login: 'root', password: 'Rotated#Line', expectAddr: at(both) }]).ok, true); assert.deepEqual(await tells(rowFor(both, { os_cred: 'linux-two' })), [['os-split-other'], false]);
  assert.equal(BM.setBmServerKeyRef(both, key.id, { expectAddr: at(both) }).ok, true); assert.deepEqual(await tells(rowFor(both, { os_cred: 'linux-two', os_key: 'password' })), [['os-split-other'], false]);
  // 줄은 잠들고 자기 비밀번호(바꾼 값)로 붙는 서버 — 새 경고 하나만
  const asleep = () => { const id = rotate(add()); bind(id, two); assert.equal(BM.putBmServerSplits([{ sid: id, acct: two, login: 'root', password: 'Rotated#Line', expectAddr: at(id) }]).ok, true); assert.equal(BM.saveBmServer({ ...byId(id), password: undefined, credRef: '' }).ok, true); assert.equal(sends(id), ROT, '전제'); return id; };
  const own = asleep(); assert.deepEqual(await tells(rowFor(own)), ASK);
  // 그 줄의 계정을 고르면 줄이 깨어난다(회차는 잠든 줄도 함께 고친다) — 공통 계정의 비밀번호가 나가지 않으므로 말하지 않는다
  const r = await one(rowFor(own, { os_cred: 'linux-two' })); assert.deepEqual([said(r), !!r.needConfirm], NONE); assert.equal(apply([r]).applied.os, 1); assert.equal(sends(own), 'Rotated#Line');
  // 주소를 함께 옮겨도 깨어난 그 줄로 붙는데 값이 지워진다 — 공통 계정의 비밀번호로 접속한다고 하지 않고, 붙지 못한다고 말한다. 지우는 자기 비밀번호가 바꾼 값이라 확인을 받는다
  const m = asleep(); const was = [byId(m).host, ROT, 'Rotated#Line']; const mr = await one(rowFor(m, { os_cred: 'linux-two', os_host: '10.7.9.4' })); assert.deepEqual([said(mr), mr.needConfirm], [['os-split-moved'], true]); assert.match(text(mr, 'os-split-moved'), /^이 서버만의 비밀번호를 지웁니다\(주소 · 포트가 바뀝니다\) — .*수집하지 않습니다\. 지우는 값은 비밀번호 일괄 변경으로 바꾼 값입니다.*이 행은 따로 확인해야 적용합니다\.$/);
  const held = apply([mr]); assert.deepEqual([held.applied.unconfirmed, byId(m).host, byId(m).password, byId(m).split.password], [1, ...was]); assert.match(held.unconfirmedRows[0].reason, /^이 서버에 저장된 비밀번호를 지우는 행입니다/); assert.equal(apply([mr], mr.line).applied.osDropped, 1); assert.deepEqual([byId(m).password, byId(m).split.password, sends(m)], ['', '', 'split-missing'], '공통 계정의 비밀번호는 나가지 않는다');
});

test('5C-8 — 엣지로 옮기는 행: 중앙의 값은 지워지고 엣지는 모르므로 나눈 줄과 같은 말을 하고 확인을 받는다 · 사람이 넣은 비밀번호는 예전처럼 옮긴다', async () => {
  const a = rotate(add()); const b = rotate(add()); const plain = add(); const rows = await analyze([a, b, plain].map((id) => rowFor(id, { collect_via: 'edge' }))); assert.deepEqual(rows.map((r) => [said(r), !!r.needConfirm]), [ASK_EDGE, ASK_EDGE, NONE]);
  assert.match(text(rows[0], EDGE), /엣지로 옮기면 중앙에서는 그 값을 지우고 엣지에는 그 값이 없습니다/); const r = apply(rows, rows[1].line); assert.deepEqual([r.ok, r.applied.edge, r.applied.removed, r.applied.unconfirmed], [true, 2, 2, 1]); assert.match(r.unconfirmedRows[0].reason, /엣지로 옮기는 행/); assert.equal(r.unconfirmedRows[0].toShared, undefined);
  assert.equal(sends(a), ROT, '확인하지 않은 서버는 중앙에 그대로'); assert.deepEqual([byId(b), byId(plain)], [null, null], '확인한 행은 중앙에서 뺐다'); assert.ok(!fs.readFileSync(path.join(B.tmp, 'bm-onboard-edge.json'), 'utf8').includes(ROT)); assert.deepEqual(ED.edgeRowsFor('edge-a').length, 2);
});

test('5C-8 — 키볼트를 못 읽는 동안: 바꾼 값인지 모른다고 말하고 확인을 받는다(말없이 묶이지 않는다) · 엣지로 옮기는 행도 같다 · 자기 비밀번호를 쓰지 않는 서버에는 말하지 않는다', async () => {
  const KDB = await import('../src/keyvault/db.js'); const VAULT = await import('../src/security/secretVault.js'); const policy = VAULT.loadSecretsPolicy(); const again = () => { KDB._resetVaultDbForTest(); VAULT.saveSecretsPolicy({ ...policy, mode: 'plain' }); BM.listBmServersRaw(); VAULT.saveSecretsPolicy({ ...policy }); BM.listBmServersRaw(); };
  /** 저장소 파일을 못 읽는 상태로 다시 연 것처럼 — 되돌리는 함수를 준다. */
  const breakVault = () => { KDB._resetVaultDbForTest(); const F = KDB.FILE(); const good = fs.readFileSync(F); for (const x of ['-wal', '-shm']) fs.rmSync(F + x, { force: true }); fs.writeFileSync(F, 'not a database file '.repeat(400)); again(); return () => { KDB._resetVaultDbForTest(); fs.writeFileSync(F, good); again(); }; };
  const a = rotate(add()); const plain = add(); const on = rotate(add()); bind(on, COMMON); const none = add({ password: '' }); const byKey = rotate(add()); assert.equal(BM.setBmServerKeyRef(byKey, key.id, { expectAddr: at(byKey) }).ok, true);
  const ln = add({ password: '' }); bind(ln, COMMON); assert.equal(BM.putBmServerSplits([{ sid: ln, acct: COMMON, login: 'root', password: 'Rotated#Line', expectAddr: at(ln) }]).ok, true);
  const restore = breakVault(); try {
    assert.equal(sends(a), 'vault-unreadable', '전제'); const r = await one(rowFor(a)); assert.deepEqual([said(r), r.needConfirm], [[UNREAD], true]); assert.match(text(r, UNREAD), /키볼트를 읽지 못해.*모릅니다/); assert.match(text(r, UNREAD), /os_cred 를 비우세요/); assert.doesNotMatch(text(r, UNREAD), /일괄 변경으로 바꾼 이 서버만의 값입니다/);
    const no = apply([r]); assert.deepEqual([no.nothing, no.applied.unconfirmed, no.unconfirmedRows[0].toShared], [true, 1, true]); assert.equal(byId(a).credRef || '', '');
    assert.deepEqual(await tells(rowFor(plain)), [[UNREAD], true], '사람이 넣은 비밀번호인지도 지금은 모른다'); assert.deepEqual(await tells(rowFor(a, { collect_via: 'edge' })), ASK_EDGE); for (const o of [rowFor(on), rowFor(none), rowFor(a, { os_cred: '' }), rowFor(a, { os_key: 'k-ops' })]) assert.deepEqual(await tells(o), NONE);
    // 6E-2 — 접속처를 바꾸면 그 값을 지운다: 바꾼 값인지 모르므로 모른다고 말하고 확인을 받는다. 그 비밀번호로 붙고 있지 않아도(지금은 공통 계정) 지우는 것은 같다. 비밀번호가 없는 서버에는 말하지 않는다
    for (const id of [a, plain, on]) { const m = await one(rowFor(id, { os_cred: '', os_port: 2222 })); assert.deepEqual(about(m), [[DROPPED], true]); assert.match(text(m, DROPPED), /키볼트를 읽지 못해, 지우는 값이 비밀번호 일괄 변경으로 바꾼 값인지 모릅니다\. 이 행은 따로 확인해야 적용합니다\.$/); assert.doesNotMatch(text(m, DROPPED), /바꾼 값입니다/); }
    assert.deepEqual(await says(rowFor(none, { os_cred: '', os_port: 2222 })), [[NOAUTH], false]);
    //   키로 붙던 서버도 같다 — 공통 계정의 비밀번호로 바꾸는 행 · 엣지로 옮기는 행. 사람이 공통 계정으로 돌린 서버(on)는 엣지로 옮겨도 말하지 않는다
    assert.deepEqual(await tells(rowFor(byKey)), [[UNREAD], true]); const e = await one(rowFor(byKey, { collect_via: 'edge' })); assert.deepEqual(about(e), [['os-cred-dropped-edge'], true]); assert.match(text(e, 'os-cred-dropped-edge'), /키볼트를 읽지 못해.*모릅니다/); assert.deepEqual(await says(rowFor(on, { collect_via: 'edge' })), NONE);
    //   R5 — 이 서버만의 비밀번호(줄)를 못 읽어도 있는 값이다: 지우는 행은 지운다고 말한다(빈 줄로 보지 않는다)
    assert.deepEqual([byId(ln).split.password, byId(ln).split.issue, BM.listBmServers().find((s) => s.id === ln).split.state], ['', 'vault-unreadable', 'missing'], '전제 — 줄은 있는데 값을 못 읽는다(화면에는 빈 줄과 같게 보인다)'); const l = await one(rowFor(ln, { os_cred: 'linux-monitor', os_port: 2222 })); assert.deepEqual(about(l), [[OTHER], false]); assert.match(text(l, OTHER), /지우는 값에 이 서버만의 비밀번호가 들어 있습니다/); assert.deepEqual(await says(rowFor(ln, { os_port: 2222 })), [['os-split-moved'], false]); assert.deepEqual(await says(rowFor(ln, { os_cred: 'linux-monitor' })), NONE);
  } finally { restore(); } assert.deepEqual(await tells(rowFor(a)), ASK, '다시 읽히면 아는 대로');
});

test('5C-8 — 엣지: 중앙이 보낸 배포는 확인할 사람이 없으므로 예전처럼 적용한다(그 행이 영영 보류되지 않는다) · 엣지 포탈에서 올린 파일은 분석이 말한다', async () => {
  const row = (name, host, over = {}) => A.edgeRowFromPlan({ name, vc: 'vc1', osHost: host, osPort: 22, osUser: 'root', osKey: 'password', mounts: ['/'], enabled: true, bindOk: true, ...over }, 'edge-a'); let sig = 0; const edge = (...rows) => { sig += 1; return EA.applyEdgeDeployment(rows, { sig: `sig-${sig}`, corps: CORPS, myCorps: ['vc1'] }); };
  assert.equal((await edge(row('e1', '10.7.5.1'))).ok, true); const id = BM.listBmServers().find((s) => s.name === 'e1').id; assert.equal(BM.saveBmServer({ ...byId(id), password: OLD }).ok, true); rotate(id); assert.equal(sends(id), ROT, '전제 — 엣지 회차가 바꾼 서버');
  assert.deepEqual(await tells({ name: 'e1', os_host: '10.7.5.1', os_cred: 'linux-common', collect_via: 'edge' }, { isEdge: true, myCorps: ['vc1'], edgeOf: null }), ASK, '엣지 포탈');
  const r = await edge(row('e1', '10.7.5.1', { osUser: '', osKey: '', osCred: 'linux-common' })); assert.deepEqual([r.ok, r.applied, r.rejected], [true, 1, 0], JSON.stringify(r)); assert.equal(byId(id).credRef, COMMON, '중앙이 정한 대로');
});

/* ── 6E-2 — 공통 계정을 고르지 않은 행: 무엇을 지우고 무엇으로 붙는지 사실대로 ── */
test('6E-2 — os_cred 를 비운 행이 접속처를 바꾸면 저장된 비밀번호를 지운다고 말한다(‘그대로 둡니다’ 는 내지 않는다): 일괄 변경으로 바꾼 값이면 확인을 받고, 사람이 넣은 값이면 말만 한다 · os_port 가 빈 행(= 22)도 같다', async () => {
  let h = 100; for (const [what, port, over, want] of [['포트만', 22, () => ({ os_port: 2222 }), [DROPPED]], ['등록은 2222 인데 os_port 가 빔', 2222, () => ({ os_port: '' }), [DROPPED, PORT]], ['주소만', 22, () => ({ os_host: `10.7.9.${h += 1}` }), [DROPPED]]]) for (const rot of [true, false]) {
    const id = add({ port }); if (rot) rotate(id); const was = byId(id).password; const r = await one(rowFor(id, { os_cred: '', ...over() })); assert.deepEqual(about(r), [want, rot], `${what} · 바꾼 값 ${rot}`);
    const w = text(r, DROPPED); assert.match(w, /^접속처\(주소 · 포트 · 계정\)가 바뀌어 저장된 비밀번호를 지웁니다 — 공통 계정이나 키를 적거나, 적용한 뒤 설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로 다시 넣을 때까지 이 서버에 접속하지 못합니다\./, what);
    assert.equal(/지우는 값은 비밀번호 일괄 변경으로 바꾼 값입니다 — 같은 서버의 주소만 옮긴 것이면 그 비밀번호를 넣으세요\. 이 행은 따로 확인해야 적용합니다\.$/.test(w), rot, w); assert.ok(!w.includes('`') && !w.includes(was)); if (want.includes(PORT)) assert.match(text(r, PORT), /os_port 가 비어 22 로 봅니다.*지금 등록된 포트.*2222/);
    if (rot) { const no = apply([r]); assert.deepEqual([no.nothing, no.applied.unconfirmed, byId(id).password, byId(id).port, byId(id).host === r.plan.os.host], [true, 1, was, port, what !== '주소만'], '확인하지 않으면 그대로'); const [u] = no.unconfirmedRows; assert.match(u.reason, /저장된 비밀번호를 지우는 행입니다 — 분석 표에서 그 행을 확인한 뒤 다시 적용하세요\.$/); assert.doesNotMatch(u.reason, /엣지|공통 계정의 비밀번호로/); assert.equal(u.toShared, undefined); }
    const yes = apply([r], ...(rot ? [r.line] : [])); assert.deepEqual([yes.applied.os, yes.applied.unconfirmed, yes.applied.osDropped, byId(id).password, sends(id)], [1, undefined, 1, '', 'none'], '말한 대로 지워지고, 다시 넣을 때까지 붙지 않는다');
  }
  // 같은 접속처면 그대로다 — 그렇게만 말하고 그대로 붙는다(22 를 비운 행 · 대소문자만 다른 주소도 같은 접속처)
  const a = rotate(add()); for (const o of [{}, { os_port: '' }, { mounts: '/data' }]) assert.deepEqual(await says(rowFor(a, { os_cred: '', ...o })), [[KEPT], false]); const named = rotate(add({ host: 'db-6e2.corp.local' })); assert.deepEqual(await says(rowFor(named, { os_cred: '', os_host: 'DB-6E2.corp.local' })), [[KEPT], false]);
  const kept = apply([await one(rowFor(a, { os_cred: '', mounts: '/data' }))]); assert.deepEqual([kept.applied.os, kept.applied.osDropped, sends(a)], [1, undefined, ROT]);
  // 포트가 22 로 바뀐다는 말은 어느 행에서나 한다 — 공통 계정을 고른 행의 새 접속처도 파일에는 보이지 않는다
  const two = add({ port: 2222 }); assert.deepEqual(await says(rowFor(two, { os_port: '' })), [[PORT], false]); assert.deepEqual(await says(rowFor(two)), NONE); assert.deepEqual(await says({ name: 'new-22', os_host: '10.7.8.1', os_cred: 'linux-common' }), NONE);
});

test('6E-2 — ‘개별:계정’ 행도 사실대로: 접속처가 그대로면 저장된 비밀번호로 계속 붙으므로 인증 수단이 없다고 하지 않는다 · 포트나 계정 이름이 바뀌면 지운다고 말한다 · 정말 붙을 수단이 없을 때만 없다고 한다', async () => {
  const a = rotate(add()); const plain = add(); for (const cred of ['개별:root', '개별', 'individual']) for (const id of [a, plain]) assert.deepEqual(await says(rowFor(id, { os_cred: cred })), NONE, cred);
  const r0 = await one(rowFor(a, { os_cred: '개별:root', mounts: '/data' })); assert.deepEqual(about(r0), NONE); assert.equal(apply([r0]).applied.os, 1); assert.equal(sends(a), ROT, '그대로 붙는다');
  for (const over of [{ os_cred: '개별:root', os_port: 2222 }, { os_cred: '개별:admin' }, { os_cred: '개별', os_host: '10.7.9.180' }]) for (const rot of [true, false]) { const id = add(); if (rot) rotate(id); const r = await one(rowFor(id, over)); assert.deepEqual(about(r), [[DROPPED], rot], JSON.stringify(over)); assert.deepEqual([apply([r], r.line).applied.osDropped, sends(id)], [1, 'none']); BM.removeBmServer(id); }
  // 붙을 수단이 없다 — 새 서버 · 계정이 없는 서버 · 공통 계정을 떼는 행(그 행이 적용될 때)
  const off = add({ password: '' }); const on = add({ password: '' }); bind(on, COMMON); assert.deepEqual(await says({ name: 'brand-6e2', os_host: '10.7.8.2', os_cred: '개별:root' }), [[NOAUTH], false]); assert.deepEqual(await says(rowFor(off, { os_cred: '개별:root' })), [[NOAUTH], false]);
  const same = await one(rowFor(on, { os_cred: '개별:root' })); assert.deepEqual([same.action, about(same)], ['unchanged', NONE], '바뀌는 것이 없어 적용되지 않는다 — 지금처럼 공통 계정으로 붙는다'); const r = await one(rowFor(on, { os_cred: '개별:root', mounts: '/data' })); assert.deepEqual([r.action, about(r)], ['update', [[NOAUTH], false]]); assert.equal(sends(on), SHARED); assert.equal(apply([r]).applied.os, 1); assert.equal(sends(on), 'none', '떼어졌다');
  // 사람이 공통 계정으로 돌린 서버 — 떼면 잠들어 있던 자기 비밀번호로 붙는다
  const back = rotate(add()); bind(back, COMMON); const b = await one(rowFor(back, { os_cred: '개별:root', mounts: '/data' })); assert.deepEqual(about(b), NONE); assert.equal(apply([b]).applied.os, 1); assert.equal(sends(back), ROT);
  assert.deepEqual(await says({ name: 'brand-6e3', os_host: '10.7.8.3', os_cred: '개별:root', os_key: 'password' }), [['os-password-later'], false], '비밀번호는 서버 설정에서 넣는다고 이미 말한다');
});

test('6E-2 — 저장된 비밀번호 없이 공통 계정 · 키 · 물려받은 계정으로 붙던 서버: 계정 칸을 비우고 접속처를 바꾸면 그 계정을 잇지 않는다고 말하고, 말한 대로 된다 · 법인만 바꿔도 물려받던 계정은 잇지 않는다', async () => {
  const ST = await import('../src/sshaccess/state.js'); assert.equal(ST.setAssign('vc1', 'linux', { account: COMMON, auth: '' }, { by: 'own' }).ok, true); const TWO = { corps: [...CORPS, { id: 'vc2', name: 'PL-WAW' }] };
  const cred = () => { const id = add({ password: '' }); bind(id, COMMON); return id; }; const keyed = () => { const id = add({ password: '' }); assert.equal(BM.setBmServerKeyRef(id, key.id, { expectAddr: at(id) }).ok, true); return id; }; const inh = () => { const id = add({ password: '' }); const r = BM.setBmServerInherit(id, { on: true, expectAddr: at(id), by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return id; };
  try {
    for (const [mk, now] of [[cred, SHARED], [keyed, 'key'], [inh, SHARED]]) {
      const id = mk(); assert.equal(sends(id), now, '전제'); assert.deepEqual(await says(rowFor(id, { os_cred: '' })), [[KEPT], false]);
      const r = await one(rowFor(id, { os_cred: '', os_port: 2222 })); assert.deepEqual(about(r), [[REF], false]); assert.match(text(r, REF), /지금 쓰는 계정\(공통 계정 · SSH 키 · 물려받은 계정\)을 잇지 않습니다.*os_cred\(공통 계정\)나 os_key\(SSH 키\)에 적거나.*설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로 계정을 넣을 때까지 이 서버에 접속하지 못합니다/); assert.doesNotMatch(text(r, REF), /비밀번호를 지웁니다|`/);
      const done = apply([r]); assert.deepEqual([done.applied.os, done.applied.osDropped, sends(id)], [1, undefined, 'none']);
    }
    const c = cred(); const i = inh(); assert.deepEqual(await says(rowFor(c, { os_cred: '', corp: 'PL-WAW' }), TWO), [[KEPT], false], '공통 계정은 법인이 바뀌어도 남는다'); const r = await one(rowFor(i, { os_cred: '', corp: 'PL-WAW' }), TWO); assert.deepEqual(about(r), [[REF], false]); assert.match(text(r, REF), /법인/); assert.equal(apply([r]).applied.os, 1); assert.equal(sends(i), 'none');
    // ‘개별:계정’ 은 물려받기를 떼지 않는다 — 붙을 수단이 있다
    const j = inh(); const m = await one(rowFor(j, { os_cred: '개별:root', mounts: '/data' })); assert.deepEqual(about(m), NONE); assert.equal(apply([m]).applied.os, 1); assert.equal(sends(j), SHARED);
  } finally { ST.setAssign('vc1', 'linux', null, { by: 'own' }); }
  // 계정이 하나도 없는 서버(주소만 등록) — 그대로면 그대로, 옮기면 붙을 수단이 없다고
  const bare = add({ password: '' }); assert.deepEqual(await says(rowFor(bare, { os_cred: '' })), [[KEPT], false]); assert.deepEqual(await says(rowFor(bare, { os_cred: '', os_port: 2222 })), [[NOAUTH], false]);
});

test('6E-2 — 키나 공통 계정을 고른 행도 접속처를 바꾸며 바꾼 값을 지우면 말하고 확인을 받는다(적용한 뒤에도 붙으므로 접속하지 못한다고 하지 않는다) · 잃는 값이 없으면 말하지 않는다', async () => {
  for (const [what, over] of [['고른 키', { os_cred: '', os_key: 'k-ops' }], ['공통 계정의 기본 키', { os_cred: 'linux-keyed' }]]) {
    const id = rotate(add()); const r = await one(rowFor(id, { ...over, os_port: 2222 })); assert.deepEqual(about(r), [[OTHER], true], what); assert.match(text(r, OTHER), /저장된 비밀번호를 지웁니다 — 적용한 뒤에는 이 서버에 정한 키나 공통 계정으로 접속합니다\. 지우는 값은 비밀번호 일괄 변경으로 바꾼 값입니다\. 이 행은 따로 확인해야 적용합니다\.$/); assert.doesNotMatch(text(r, OTHER), /접속하지 못합니다/);
    assert.deepEqual([apply([r]).applied.unconfirmed, byId(id).password], [1, ROT]); assert.deepEqual([apply([r], r.line).applied.osDropped, sends(id)], [1, 'key']); assert.deepEqual(await says(rowFor(rotate(add()), over)), NONE, '같은 접속처면 값이 남는다');
  }
  // 사람이 넣은 비밀번호 — 키만 고른 행은 말하고, 공통 계정을 고른 행은 예전처럼 말하지 않는다(그 계정으로 바꾸는 것이 그 행의 뜻이다)
  const p = add(); assert.deepEqual(await says(rowFor(p, { os_cred: '', os_key: 'k-ops', os_port: 2222 })), [[OTHER], false]); assert.deepEqual(await says(rowFor(p, { os_cred: 'linux-keyed', os_port: 2222 })), NONE); assert.deepEqual(await says(rowFor(p, { os_port: 2222 })), NONE);
  // 바꾼 뒤 사람이 공통 계정으로 돌린 서버 — 계속 공통 계정으로 붙는 행에는 말하지 않는다(5C-8 과 같다 · 잠든 값은 지금의 값이 아니다). 그 계정마저 잇지 않는 행은 저장된 값을 모두 잃으므로 말하고 확인을 받는다
  const on = rotate(add()); bind(on, COMMON); assert.deepEqual(await says(rowFor(on, { os_port: 2222 })), NONE); const blank = await one(rowFor(on, { os_cred: '', os_port: 2222 })); assert.deepEqual(about(blank), [[DROPPED], true]); assert.match(text(blank, DROPPED), /바꾼 값입니다\(지금은 키나 공통 계정으로 접속합니다\)\. 이 행은/);
  // 키로 붙는 동안 잠든 값은 그 서버의 지금 비밀번호다 — 키가 있는 공통 계정으로 옮기며 지우면 말한다. 고른 계정의 비밀번호와 같은 값이면 잃는 것이 없다
  const k = rotate(add()); assert.equal(BM.setBmServerKeyRef(k, key.id, { expectAddr: at(k) }).ok, true); const m = await one(rowFor(k, { os_cred: 'linux-keyed', os_port: 2222 })); assert.deepEqual(about(m), [[OTHER], true]); assert.deepEqual(await says(rowFor(k, { os_cred: 'linux-keyed' })), NONE);
  const same = rotate(add(), 'Same#Keyed-1'); mkAcc('linux-same', 'root', { password: 'Same#Keyed-1', keyRef: key.id }); assert.deepEqual(await says(rowFor(same, { os_cred: 'linux-same', os_port: 2222 })), NONE); mkAcc('monitor-same', 'monitor', { password: 'Same#Keyed-1', keyRef: key.id }); assert.deepEqual(await says(rowFor(same, { os_cred: 'monitor-same' })), [[OTHER], true], '다른 계정의 비밀번호다');
  // 공통 계정으로 다시 묶는 행 · 엣지로 옮기는 행은 예전 경고가 이미 말한다 — 겹쳐 말하지 않는다
  const used = rotate(add()); assert.deepEqual(await says(rowFor(used, { os_port: 2222 })), [[DROP, OWN], true]); assert.deepEqual(await says(rowFor(used, { collect_via: 'edge' })), [[EDGE], true]);
});

test('6E-2 — 엣지로 옮기는 행: 키로 붙는 동안 잠든 바꾼 값도 중앙 항목과 함께 지워지므로 말하고 확인을 받는다 · 키를 고른 행이 지우는 그 밖의 값(사람이 넣은 것 · 사람이 공통 계정으로 돌린 서버의 잠든 값)은 말만 한다 · 비밀번호가 없는 서버에는 말하지 않는다', async () => {
  const EDGED = 'os-cred-dropped-edge'; const keyed = (id) => { assert.equal(BM.setBmServerKeyRef(id, key.id, { expectAddr: at(id) }).ok, true); return id; }; const move = (id, over = {}) => rowFor(id, { collect_via: 'edge', os_cred: '개별:root', os_key: 'edge-key', ...over });
  const k = keyed(rotate(add())); assert.equal(sends(k), 'key'); for (const o of [move(k), move(k, { os_cred: 'linux-common', os_key: '' })]) { const r = await one(o); assert.deepEqual([r.agent, about(r)], ['edge-a', [[EDGED], true]]); assert.match(text(r, EDGED), /^엣지로 옮기면 중앙에 저장된 이 서버의 비밀번호를 지우고, 엣지에는 그 값이 없습니다\. 지우는 값은 비밀번호 일괄 변경으로 바꾼 값입니다\(지금은 키나 공통 계정으로 접속합니다\)\. 이 행은 따로 확인해야 적용합니다\.$/); }
  const on = rotate(add()); bind(on, COMMON); for (const id of [keyed(add()), add(), on]) { const r = await one(move(id)); assert.deepEqual(about(r), [[EDGED], false]); assert.match(text(r, EDGED), /^엣지로 옮기면 중앙에 저장된 이 서버의 비밀번호를 지우고, 엣지에는 그 값이 없습니다\.$/); } assert.deepEqual(await says(move(add({ password: '' }))), NONE);
  const r = await one(move(k)); const no = apply([r]); assert.deepEqual([no.applied.unconfirmed, byId(k).password], [1, ROT]); assert.match(no.unconfirmedRows[0].reason, /^이 서버에 저장된 비밀번호를 지우는 행입니다/); const yes = apply([r], r.line); assert.deepEqual([yes.applied.edge, yes.applied.removed, yes.applied.osDropped, byId(k)], [1, 1, undefined, null]);
});

test('8D-3 — 사람이 넣은 비밀번호로 붙던 서버를 공통 계정도 키도 고르지 않고 엣지로 옮기는 행: 중앙의 하나뿐인 값이 지워지고 엣지에는 붙을 값이 없다 — 말하고 확인을 받는다(말없이 지워지던 것을 재현) · 공통 계정을 고른 행은 그것이 그 행의 뜻이라 말하지 않는다', async () => {
  const EDGED = 'os-cred-dropped-edge'; const p = add(); const HAND = byId(p).password; assert.ok(HAND && !byId(p).pwBy, '전제 — 사람이 넣은 값'); const only = (c) => c.filter((x) => x !== NOAUTH);
  for (const over of [{ os_cred: '개별:root' }, { os_cred: '개별:root', os_key: 'password' }, { os_cred: '개별:root', os_port: 2222 }]) {
    const r = await one(rowFor(p, { collect_via: 'edge', ...over })); const why = JSON.stringify(over); assert.ok(codes(r).includes(EDGED), `${why} ${codes(r)}`); assert.equal(r.needConfirm, true, why); assert.match(text(r, EDGED), /^엣지로 옮기면 중앙에 저장된 이 서버의 비밀번호를 지우고, 엣지에는 그 값이 없습니다\. 이 행은 따로 확인해야 적용합니다\.$/, why); assert.doesNotMatch(text(r, EDGED), /일괄 변경/, why);
    const no = apply([r]); assert.deepEqual([no.applied.unconfirmed, byId(p).password], [1, HAND], `${why} — 확인하지 않으면 남는다`);
  }
  assert.deepEqual(only((await says(rowFor(p, { collect_via: 'edge' })))[0]), [], '공통 계정을 고른 행'); assert.deepEqual(await says(rowFor(add({ password: '' }), { collect_via: 'edge' })), NONE);
  const r = await one(rowFor(p, { collect_via: 'edge', os_cred: '개별:root' })); const yes = apply([r], r.line); assert.deepEqual([yes.applied.edge, yes.applied.removed, byId(p)], [1, 1, null], '확인하면 옮긴다');
});

test('6E-2 — 이 서버만의 비밀번호(나눈 줄)를 쓰는 서버: 예전 경고 하나로 말하고 겹쳐 말하지 않는다 · 줄을 지우면서 예전 경고가 말하지 않는 행(개별 계정 · 키로 붙는 동안)은 지운다고 말한다', async () => {
  const mk = () => { const id = add({ password: '' }); bind(id, COMMON); assert.equal(BM.putBmServerSplits([{ sid: id, acct: COMMON, login: 'root', password: 'Rotated#Line', expectAddr: at(id) }]).ok, true); return id; };
  const a = mk(); assert.deepEqual(await says(rowFor(a, { os_cred: '' })), [[KEPT], false]); assert.deepEqual(await says(rowFor(a, { os_cred: '', os_port: 2222 })), [['os-split-moved'], false], '확인을 받지 않는 것은 배포판의 규칙(bmOnboardSplit store-4)');
  const r = await one(rowFor(a, { os_cred: '개별:root', os_port: 2222 })); assert.deepEqual(about(r), [[DROPPED], false]); const done = apply([r]); assert.deepEqual([done.applied.osDropped, byId(a).split.password, sends(a)], [1, '', 'none']);
  //   계정 이름만 바뀌면 줄은 남는다 — 지운다고 하지 않고, 붙을 수단이 없다고 한다. 앞서 값이 지워진 줄도 지울 것이 없다
  const u = mk(); const ru = await one(rowFor(u, { os_cred: '개별:admin' })); assert.deepEqual(about(ru), [[NOAUTH], false]); assert.equal(apply([ru]).applied.osDropped, undefined); assert.deepEqual([byId(u).split.password, sends(u)], ['Rotated#Line', 'none']);
  const g = mk(); assert.equal(apply([await one(rowFor(g, { os_port: 2222 }))]).applied.osDropped, 1); assert.equal(BM.listBmServers().find((s) => s.id === g).split.state, 'missing', '전제'); assert.deepEqual(await says(rowFor(g, { os_cred: '개별:root', os_port: 22 })), [[NOAUTH], false]);
  const k = mk(); assert.equal(BM.setBmServerKeyRef(k, key.id, { expectAddr: at(k) }).ok, true); assert.equal(sends(k), 'key', '전제 — 줄은 키로 붙는 동안 잠들어 있다'); assert.deepEqual(await says(rowFor(k, { os_cred: '' })), [[KEPT], false]); assert.deepEqual(await says(rowFor(k, { os_cred: '', os_port: 2222 })), [[DROPPED], false]);
  //   그 줄을 깨우면서 옮기는 행 — 고른 공통 계정의 비밀번호가 아니라 그 줄이 쓰이는데, 옮기면서 값이 지워져 붙지 못한다
  assert.deepEqual(await says(rowFor(k, { os_port: 2222 })), [['os-split-moved'], false]); assert.deepEqual(await says(rowFor(k, { os_cred: '', os_key: 'password', os_port: 2222 })), [['os-password-later', 'os-split-moved'], false]); assert.deepEqual(await says(rowFor(k)), NONE, '옮기지 않으면 그 줄로 붙는다'); apply([await one(rowFor(k, { os_port: 2222 }))]); assert.equal(sends(k), 'split-missing');
  // 앞서 바꾼 표지가 남은 자기 비밀번호는 지금의 값이 아니다(지금의 값은 줄의 것) — 그것 때문에 확인을 받지 않는다
  const both = rotate(add()); bind(both, COMMON); assert.equal(BM.putBmServerSplits([{ sid: both, acct: COMMON, login: 'root', password: 'Rotated#Line', expectAddr: at(both) }]).ok, true); assert.deepEqual(await says(rowFor(both, { os_cred: '', os_port: 2222 })), [['os-split-moved'], false]); assert.deepEqual(await says(rowFor(both, { os_cred: '개별:root', os_port: 2222 })), [[DROPPED], false]);
});

/* ── 6E 반증 R5 — 공통 계정에 묶인 서버의 ‘이 서버만의 비밀번호’(등록부의 줄)도 저장된 비밀번호다 ── */
const LINE = 'Rotated#Line'; const LINED = /지우는 값에 이 서버만의 비밀번호가 들어 있습니다/; const IDLE = /이 서버만의 비밀번호가 들어 있습니다\(지금은 쓰지 않습니다\)/; const MOVED_LINE = 'os-split-moved'; const OTHER_ACC = 'os-split-other';
/** 공통 계정에 묶인 채 이 서버만의 비밀번호를 가진 서버. */
const lined = (o = {}) => { const id = add({ password: '', ...o }); bind(id, COMMON); assert.equal(BM.putBmServerSplits([{ sid: id, acct: COMMON, login: 'root', password: LINE, expectAddr: at(id) }]).ok, true); return id; };
const viaKey = (id) => { assert.equal(BM.setBmServerKeyRef(id, key.id, { expectAddr: at(id) }).ok, true); assert.equal(sends(id), 'key', '전제 — 줄은 키로 붙는 동안 잠들어 있다'); return id; };
let far = 0; const elsewhere = () => { far += 1; return `10.7.12.${far}`; };
/** 줄은 남아 있는데 값은 앞서 지워진 서버(주소를 옮긴 뒤 다시 넣지 않음). */
const emptied = async () => { const id = lined({ port: 2222 }); assert.equal(apply([await one(rowFor(id, { os_port: 22 }))]).applied.osDropped, 1); assert.deepEqual([byId(id).split.password, sends(id)], ['', 'split-missing'], '전제'); return id; };

test('R5 — 이 서버만의 비밀번호를 지우는 행은 어느 계정을 골랐든 지운다고 말하고, 말한 대로 된다: 다른 공통 계정 · 키 · 개별 계정 · 엣지 × 지금 쓰는 줄 · 잠든 줄 × 포트 · 주소', async () => {
  assert.equal(KS.accountByName('os', 'linux-two')?.username, 'root', '전제 — 로그인 이름이 같은 다른 공통 계정'); const [PORTS, HOSTS] = [() => ({ os_port: 2222 }), () => ({ os_host: elsewhere() })];
  const T = [   // [행, 경고(정렬), 적용한 뒤 붙는 것]
    [{ os_cred: 'linux-monitor' }, [OTHER], SHARED], [{ os_key: 'k-ops' }, [OTHER], 'key'], [{ os_cred: '', os_key: 'k-ops' }, [OTHER], 'key'], [{ os_cred: 'linux-keyed' }, [OTHER], 'key'], [{ os_cred: 'linux-two' }, [OTHER, OTHER_ACC], 'Shared#Two'], [{ os_cred: '개별:root' }, [DROPPED], 'none'], [{ os_cred: '개별:admin' }, [DROPPED], 'none'],
  ];
  for (const asleep of [false, true]) for (const mv of [PORTS, HOSTS]) for (const [o, want, then] of T) {
    const why = `${asleep ? '잠든 줄' : '쓰는 줄'} · ${JSON.stringify({ ...o, ...mv() })}`; const id = asleep ? viaKey(lined()) : lined(); const r = await one(rowFor(id, { ...o, ...mv() })); assert.deepEqual(about(r), [want, false], why);   // 중앙에 남는 행은 말만 한다 — 배포판의 규칙(bmOnboardSplit store-4 · stq-4)
    const code = want.includes(OTHER) ? OTHER : DROPPED; assert.match(text(r, code), LINED, why); assert.equal(IDLE.test(text(r, code)), asleep, why); assert.doesNotMatch(text(r, code), /일괄 변경으로 바꾼 값입니다|따로 확인해야/, why); assert.ok(!text(r, code).includes(LINE));
    const done = apply([r]); assert.deepEqual([done.applied.os, done.applied.unconfirmed, done.applied.osDropped, byId(id).split.password, sends(id)], [1, undefined, 1, '', then], why); BM.removeBmServer(id);
  }
  //   그 줄로 계속 붙는 행은 예전 경고(os-split-moved) 하나 — 잠든 줄을 깨우면서 옮겨도 같다
  for (const id of [lined(), viaKey(lined())]) { const r = await one(rowFor(id, { os_port: 2222 })); assert.deepEqual(about(r), [[MOVED_LINE], false]); assert.equal(apply([r]).applied.osDropped, 1); assert.equal(sends(id), 'split-missing'); }
  //   접속처가 그대로면 지우지 않는다 — 말하지 않는다(대소문자만 다른 주소 · 22 를 비운 칸도 같은 접속처)
  const n1 = lined({ host: 'db-r5.corp.local' }); for (const [o, want] of [[{ os_cred: 'linux-monitor' }, []], [{ os_key: 'k-ops' }, []], [{ os_cred: 'linux-two' }, [OTHER_ACC]], [{ os_cred: 'linux-monitor', os_host: 'DB-R5.corp.local', os_port: '' }, []]]) assert.deepEqual(await says(rowFor(n1, o)), [want, false], JSON.stringify(o));
  const r1 = await one(rowFor(n1, { os_cred: 'linux-monitor', os_host: 'DB-R5.corp.local', mounts: '/data' })); assert.equal(apply([r1]).applied.osDropped, undefined); assert.equal(byId(n1).split.password, LINE, '표기만 다른 주소로는 지우지 않는다');
});

test('R5 — 되돌리라는 안내(os-split-other)는 주소 · 포트도 옮기는 행에서 홀로 서지 않는다: 그렇게 두어도 지워진다고 덧붙이고, 덧붙인 대로 하면 다시 붙는다', async () => {
  const stay = lined(); const s1 = await one(rowFor(stay, { os_cred: 'linux-two' })); assert.match(text(s1, OTHER_ACC), /os_cred 를 원래 공통 계정으로 두세요/); assert.doesNotMatch(text(s1, OTHER_ACC), /지워집니다/); assert.equal(apply([s1]).applied.osDropped, undefined); assert.equal(sends(stay), 'Shared#Two'); assert.equal(apply([await one(rowFor(stay))]).applied.os, 1); assert.equal(sends(stay), LINE, '옮기지 않은 행이면 안내대로 되돌아온다');
  const id = lined(); const r = await one(rowFor(id, { os_cred: 'linux-two', os_port: 2222 })); assert.match(text(r, OTHER_ACC), /주소나 포트도 바뀌는 행이라 그렇게 두어도 그 비밀번호는 지워집니다 — 적용한 뒤 설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로 그 비밀번호를 넣으세요\.$/);
  //   안내대로 — 원래 공통 계정으로 두고 옮긴 뒤, 그 비밀번호를 넣는다
  const back = await one(rowFor(id, { os_port: 2222 })); assert.deepEqual(about(back), [[MOVED_LINE], false]); assert.equal(apply([back]).applied.os, 1); assert.equal(sends(id), 'split-missing', '되돌려도 값은 지워졌다'); const KV = await import('../src/keyvault/ops.js'); const put = await KV.saveServerOwn({ serverId: id, expectAddr: at(id), input: { auth: 'password', username: 'root', password: LINE }, verify: false, by: 'own' }); assert.equal(put.ok, true, JSON.stringify(put)); assert.deepEqual([byId(id).port, sends(id)], [2222, LINE]);
  //   평문으로 저장하는 포탈은 그 포탈에 있는 자리를 가리킨다
  const p = lined(); const { ctx: c } = RUN.buildOnboardCtx({ D: { ...D, BM: { ...D.BM, bmVaultOn: () => false } }, corps: CORPS, isEdge: false, myCorps: [], edgeOf: () => null, rttOf: null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true }); const [pr] = A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(rowFor(p, { os_cred: 'linux-two', os_port: 2222 }))))).rows, c).rows; assert.match(text(pr, OTHER_ACC), /그렇게 두어도 그 비밀번호는 지워집니다 — 적용한 뒤 베어메탈 스토리지 화면에서 이 서버를 ‘수정’ 해 그 비밀번호를 넣으세요\.$/); assert.match(text(pr, OTHER), LINED);
});

test('R5 — 엣지로 옮기는 행: 잠든 줄도 중앙 항목과 함께 지워지므로 말하고 확인을 받는다 · 지금 쓰는 줄은 예전 경고 하나 · 줄이 비었거나 없으면 예전처럼 옮긴다', async () => {
  const EDGED = 'os-cred-dropped-edge'; const move = (id, over = {}) => rowFor(id, { collect_via: 'edge', os_cred: '개별:root', os_key: 'edge-key', ...over }); const a = lined(); assert.deepEqual(await says(move(a)), ASK_EDGE);
  for (const mk of [() => viaKey(lined()), () => { const id = lined(); assert.equal(BM.setBmServerCredRef(id, KS.accountByName('os', 'linux-monitor').id, { expectAddr: at(id) }).ok, true); assert.equal(sends(id), SHARED, '전제 — 다른 공통 계정으로 붙는 동안 잠들어 있다'); return id; }]) for (const o of [{}, { os_cred: 'linux-common', os_key: '' }]) {
    const id = mk(); const r = await one(move(id, o)); assert.deepEqual(about(r), [[EDGED], true], JSON.stringify(o)); assert.match(text(r, EDGED), /^엣지로 옮기면 중앙에 저장된 이 서버의 비밀번호를 지우고, 엣지에는 그 값이 없습니다\. 지우는 값에 이 서버만의 비밀번호가 들어 있습니다\(지금은 쓰지 않습니다\)\. 이 행은 따로 확인해야 적용합니다\.$/);
    const no = apply([r]); assert.deepEqual([no.applied.unconfirmed, byId(id).split.password], [1, LINE], '확인하지 않으면 그대로'); assert.match(no.unconfirmedRows[0].reason, /^이 서버에 저장된 비밀번호를 지우는 행입니다/); assert.equal(apply([r], r.line).applied.removed, 1); assert.equal(byId(id), null);
  }
  const empty = await emptied(); viaKey(empty); assert.deepEqual(await says(move(empty)), NONE, '줄은 있지만 값은 앞서 지워졌다 — 잃는 것이 없다');
});

test('R5 — 앞서 값이 지워진 줄: 지운다고 하지 않는다 · 잠들어 있던 그 줄의 계정을 다시 고르면 그 줄로 붙으려다 붙지 못하므로, 공통 계정의 비밀번호로 접속한다고 하지 않고 붙을 수단이 없다고 말한다', async () => {
  for (const o of [{ os_cred: 'linux-monitor' }, { os_cred: 'linux-keyed' }]) { const id = await emptied(); const r = await one(rowFor(id, { ...o, os_port: 22 })); assert.deepEqual(about(r), NONE, JSON.stringify(o)); assert.equal(apply([r]).applied.osDropped, undefined); }
  const kept = await emptied(); const k = await one(rowFor(kept, { os_cred: '', os_port: 22, mounts: '/data' })); assert.deepEqual(about(k), [[KEPT], false], '계정 칸을 비우고 다른 칸만 바꾸는 행 — 계정은 그대로 남는다(잇지 않는다고 하지 않는다)'); assert.equal(apply([k]).applied.os, 1); assert.deepEqual([byId(kept).credRef, sends(kept)], [COMMON, 'split-missing']);
  //   바꾼 자기 비밀번호로 붙는 서버 — 빈 줄의 계정을 고르면 공통 계정의 비밀번호는 나가지 않는다(난수를 가진 서버에 공통 비밀번호를 보내지 않게 빈 줄도 남는다)
  const id = await emptied(); const { split: _s, ...own } = byId(id); assert.equal(BM.applyBmServerBatch([{ ...own, credRef: '', password: OLD }], {}).ok, true); rotate(id); assert.equal(sends(id), ROT, '전제'); assert.equal(byId(id).split.password, '', '전제 — 빈 줄은 남아 있다');
  const fixed = await one(rowFor(id, { os_key: 'password' })); assert.deepEqual(about(fixed), [[NOAUTH], false], '비밀번호로 붙기로 정한 행도 같다'); const r = await one(rowFor(id)); assert.deepEqual(about(r), [[NOAUTH], false]); for (const x of [r, fixed]) assert.match(text(x, NOAUTH), /고른 공통 계정으로 붙을 때 쓰는 이 서버만의 비밀번호가 지워져 있습니다\.$/); assert.doesNotMatch(text(r, NOAUTH), /접속합니다/); assert.equal(apply([r]).applied.osDropped, undefined); assert.deepEqual([sends(id), byId(id).password], ['split-missing', ROT], '자기 비밀번호는 서버 칸에 남는다');
  assert.equal(apply([await one(rowFor(id, { os_cred: 'linux-monitor' }))]).applied.os, 1); assert.equal(sends(id), SHARED, '다른 계정으로는 붙는다');
});

test('R5 — 줄이 지워지는가를 정하는 곳은 등록부 하나다(bmSplitDrops): 저장이 실제로 지우는 것과 같은 답 · 없는 서버 · 줄이 없음 · 빈 줄(못 푼 값은 bmstorSplits 가 본다)', async () => {
  const id = lined({ host: 'line-r5.corp.local' }); const s = byId(id); const T = [[{ host: s.host, port: 22 }, false, '그대로'], [{ host: 'LINE-R5.corp.local', port: '22' }, false, '대소문자 · 글자 포트'], [{ host: s.host, port: 2222 }, true, '포트'], [{ host: '10.7.12.250', port: 22 }, true, '주소'], [null, true, '뺀다']];
  for (const [at0, want, why] of T) assert.equal(BM.bmSplitDrops(id, at0), want, why);
  for (const [x, why] of [['없는-서버', '없는 서버'], [add(), '줄이 없는 서버'], [await emptied(), '빈 줄']]) for (const at0 of [null, { host: '10.7.12.251', port: 22 }]) assert.equal(BM.bmSplitDrops(x, at0), false, why);
  //   저장이 지운 것과 같은가 — 같은 접속처로 실제로 저장해 본다
  for (const [at0, want, why] of T.slice(0, 4)) { const x = lined({ host: s.host }); const r = await one(rowFor(x, { os_cred: 'linux-monitor', os_host: at0.host, os_port: at0.port })); assert.equal(apply([r]).applied.osDropped, want ? 1 : undefined, why); assert.equal(byId(x).split.password, want ? '' : LINE, why); BM.removeBmServer(x); }
});

test('6E-2 — 평문으로 저장하는 포탈: 그 포탈에 있는 자리(베어메탈 스토리지의 서버 ‘수정’)를 가리킨다 — 키볼트의 전용 계정은 그 포탈에서 저장되지 않는다', async () => {
  const id = add(); const cred = add({ password: '' }); bind(cred, COMMON); const { ctx: c } = RUN.buildOnboardCtx({ D: { ...D, BM: { ...D.BM, bmVaultOn: () => false } }, corps: CORPS, isEdge: false, myCorps: [], edgeOf: () => null, rttOf: null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true });
  const [r, r2] = A.analyzeOnboardRows((await P.parseOnboardFile(Buffer.from(csv(...[id, cred].map((x) => rowFor(x, { os_cred: '', os_port: 2222 })))))).rows, c).rows; assert.match(text(r, DROPPED), /적용한 뒤 베어메탈 스토리지 화면에서 이 서버를 ‘수정’ 해 다시 넣을 때까지/); assert.match(text(r2, REF), /적용한 뒤 베어메탈 스토리지 화면에서 이 서버를 ‘수정’ 해 계정을 넣을 때까지/); for (const w of [text(r, DROPPED), text(r2, REF)]) assert.doesNotMatch(w, /키볼트/); assert.equal(BM.bmVaultOn(), true, '이 시험의 포탈은 키볼트가 켜져 있다');
  const web = (f) => fs.readFileSync(new URL(`../../web/src/views/${f}`, import.meta.url), 'utf8'); assert.match(web('specialToolsList.js'), /k: 'bm-storage',[^\n]*label: '베어메탈 스토리지'/); assert.match(web('tools/BmStorageTool.jsx'), />수정<\/button>/); assert.match(web('tools/BmStorageTool.jsx'), /\{!keyvault && <label>비밀번호<input/);
});

test('6E-2 — 엣지에만 있는 서버: 접속처나 담당 엣지가 바뀌는 행은 그 서버의 비밀번호를 일괄 변경으로 바꾼 기록이 있으면 말하고 확인을 받는다(원장을 못 읽으면 모른다고) · 바뀌지 않는 행에는 인증 수단이 없다고 하지 않는다', async () => {
  const MOVED = 'os-edge-rotated-moved'; const UNK = 'os-edge-rotated-unknown'; const put = (name, host, o = {}) => { const r = ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: A.edgeRowFromPlan({ name, vc: 'vc1', osHost: host, osPort: 22, osUser: 'root', mounts: ['/'], ...o }, 'edge-a') }] }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); };
  put('x1', '10.7.6.1'); put('x2', '10.7.6.2', { osUser: '', osCred: 'linux-common', bindOk: true }); put('x3', '10.7.6.3', { osPort: 2222 }); const row = (name, host, over = {}) => ({ name, os_host: host, os_port: 22, os_cred: '개별:root', collect_via: 'edge', ...over }); const by = (v) => ({ edgeOsRotated: (r) => (r.osHost ? v : false) });
  for (const v of [true, null, false]) {
    const code = v === null ? UNK : MOVED; const yes = (x, more = []) => [v === false ? more : [...more, code].sort(), v !== false];
    assert.deepEqual(await says(row('x1', '10.7.6.1'), by(v)), NONE, '그대로'); assert.deepEqual(await says(row('x1', '10.7.6.1', { mounts: '/data' }), by(v)), NONE, '다른 칸만 — 엣지에 비밀번호가 있는지 중앙은 모른다');
    assert.deepEqual(await says(row('x1', '10.7.6.1', { os_port: 2222 }), by(v)), yes(1, [NOAUTH]), '포트'); assert.deepEqual(await says(row('x1', '10.7.6.91'), by(v)), yes(1, [NOAUTH]), '주소'); assert.deepEqual(await says(row('x1', '10.7.6.1', { os_cred: '개별:admin' }), by(v)), yes(1, [NOAUTH]), '계정 이름'); assert.deepEqual(await says(row('x1', '10.7.6.1', { os_cred: 'linux-common' }), by(v)), yes(1), '공통 계정으로');
    assert.deepEqual(await says(row('x2', '10.7.6.2', { os_cred: 'linux-common' }), by(v)), NONE); assert.deepEqual(await says(row('x2', '10.7.6.92', { os_cred: 'linux-common' }), by(v)), yes(1), '나눈 줄일 수 있다'); assert.deepEqual(await says(row('x3', '10.7.6.3', { os_port: '' }), by(v)), yes(1, [NOAUTH, PORT]), '빈 포트');
    assert.deepEqual(await says(row('x1', '10.7.6.1'), { ...by(v), edgeOf: () => ({ agent: 'edge-b', online: true }) }), yes(1, [NOAUTH]), '담당 엣지'); assert.deepEqual(await says(row('fresh', '10.7.6.70'), by(v)), [[NOAUTH], false], '새 서버');
  }
  const r = await one(row('x1', '10.7.6.91'), by(true)); assert.match(text(r, MOVED), /^배포 목록에 있는 이 서버의 주소에서 비밀번호를 비밀번호 일괄 변경으로 바꾼 기록이 있습니다\(주소로 찾은 기록이라 그 주소를 전에 쓰던 다른 서버의 것일 수도 있습니다\) — .*잇지 않을 수 있습니다\(주소 · 포트 · 로그인 이름이나 담당 엣지가 바뀌면 지웁니다\)\..*그 엣지 포탈의 설정 › 보안 › 키볼트에서 이 서버의 ‘전용 계정 넣기’ 로.*따로 확인해야 적용합니다\.$/); assert.match(text(await one(row('x1', '10.7.6.91'), by(null)), UNK), /원장을 읽지 못해.*모릅니다.*잇지 않을 수 있습니다.*따로 확인해야 적용합니다\.$/);
  const no = apply([r]); assert.deepEqual([no.nothing, no.applied.unconfirmed], [true, 1]); assert.match(no.unconfirmedRows[0].reason, /엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있는 행입니다/); assert.equal(ED.edgeRowsFor('edge-a').find((x) => x.name === 'x1').osHost, '10.7.6.1'); assert.equal(apply([r], r.line).applied.edge, 1); assert.equal(ED.edgeRowsFor('edge-a').find((x) => x.name === 'x1').osHost, '10.7.6.91');
});

/* ── 6E 반증 R6 — 원장의 기록은 주소의 것이다 ── */
const EMOVED = 'os-edge-rotated-moved'; const EUNK = 'os-edge-rotated-unknown'; const putEdge = (name, host, o = {}) => { const r = ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: A.edgeRowFromPlan({ name, vc: 'vc1', osHost: host, osPort: 22, osUser: 'root', mounts: ['/'], ...o }, 'edge-a') }] }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); }; const edgeRow = (name, host, over = {}) => ({ name, os_host: host, os_port: 22, os_cred: '개별:root', collect_via: 'edge', ...over });
const YEAR = 365 * 86_400_000; const ledger = (k, name, ip, { corp = 'vc1', kind = 'bm-linux', ago = 86_400_000, changed = true } = {}) => { const ts = Date.now() - ago; B.db.run('INSERT INTO ledger (key, account, name, ip, corp, kind, phase, changed_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', k, 'root', name, ip, corp, kind, 'verified', changed ? ts : null, ts); };

test('R6 — 원장의 기록은 그 주소의 것이다: 이 서버의 비밀번호를 바꿨다고 단정하지 않고, 어느 서버의 기록인지 그 행의 줄에 이름을 보인다(그 서버 · 그 주소를 전에 쓰던 다른 서버 · VM · 여럿) · 다른 법인 · 바꾸지 않은 줄 · iDRAC · ESXi 의 기록은 세지 않는다', async () => {
  const W = await import('../../web/src/views/tools/bmOnboardText.js'); const ROTD = await import('../src/bmusage/onboard/edgeRotated.js'); const ip = (i) => `10.7.13.${i}`; for (let i = 1; i <= 8; i += 1) putEdge(`r6-${i}`, ip(i));
  ledger('bm:r6-1', 'r6-1', ip(1)); ledger('bm:gone', 'old-erp', ip(2), { ago: YEAR }); ledger('vm:vc1:vm-9', 'web-vm', ip(3), { kind: 'vm-linux' }); for (const [i, nm] of ['web-01', 'web-02', 'web-03', 'web-04'].entries()) ledger(`x:${ip(4)}#${i}`, nm, ip(4)); ledger('bm:r6-5', 'r6-5', ip(5), { corp: 'vc-other' }); ledger('bm:r6-6', 'r6-6', ip(6), { changed: false }); ledger('idrac:r6-7', 'r6-7', ip(7), { kind: 'idrac' }); ledger('esxi:r6-7', 'r6-7', ip(7), { kind: 'esxi' });
  const edgeOsRotated = await ROTD.rotatedOf(); const texts = new Set(); const want = [['r6-1'], ['old-erp'], ['web-vm'], ['web-01', 'web-02', 'web-03', '…'], null, null, null, null];
  for (const [i, names] of want.entries()) {
    const r = await one(edgeRow(`r6-${i + 1}`, ip(i + 1), { os_port: 2222 }), { edgeOsRotated }); const w = r.warnings.find((x) => x.code === EMOVED); assert.deepEqual([w?.names ? (names?.length > 3 ? [[...w.names.slice(0, 3)].every((x) => /^web-0[1-4]$/.test(x)), w.names.length, w.names[3]] : w.names) : null, !!r.needConfirm], [names?.length > 3 ? [true, 4, '…'] : names, !!names], `r6-${i + 1}`);
    if (!names) { assert.deepEqual(about(r), [[NOAUTH], false]); continue; }
    texts.add(w.text); for (const x of names) if (x !== '…') assert.ok(!w.text.includes(x), '이름은 글에 섞지 않는다 — 확인 상자는 같은 글을 한 번만 보인다'); assert.doesNotMatch(w.text, /이 서버의 비밀번호를 비밀번호 일괄 변경으로 바꾼/); assert.equal(W.askLineOf(r), `${r.line}행 · r6-${i + 1} · 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다(그 주소의 기록에 적힌 서버 이름: ${w.names.join(', ')})`);
  }
  assert.equal(texts.size, 1); assert.equal(W.askNotesOf((await analyze([edgeRow('r6-1', ip(1), { os_port: 2222 }), edgeRow('r6-2', ip(2), { os_port: 2222 })], { edgeOsRotated }))).length, 1, '행이 많아도 설명은 하나');
  //   원장을 못 읽으면 이름도 없다 · 이름이 비어 있는 기록은 이름 없이 말한다 · 이름 칸이 없던 답(함수뿐)도 그대로
  const bad = await ROTD.rotatedOf({ list: async () => { throw new Error('x'); } }); const u = await one(edgeRow('r6-1', ip(1), { os_port: 2222 }), { edgeOsRotated: bad }); assert.deepEqual([codes(u).filter((c) => c === EUNK), u.needConfirm, u.warnings.find((x) => x.code === EUNK).names], [[EUNK], true, undefined]); assert.equal(W.askLineOf(u), `${u.line}행 · r6-1 · 엣지에 저장된 이 서버만의 비밀번호를 잇지 않을 수 있습니다`);
  const blank = await ROTD.rotatedOf({ list: async () => [{ corp: 'vc1', ip: ip(1), name: null }, { corp: 'vc1', ip: ip(2), name: 'N'.repeat(400) }] }); assert.deepEqual([blank({ corp: 'vc1', osHost: ip(1) }), blank.names({ corp: 'vc1', osHost: ip(1) }), blank.names({ corp: 'vc1', osHost: ip(2) })[0].length, blank({ corp: 'vc1', osHost: ip(3) }), blank.names({ corp: 'vc1', osHost: ip(3) }), blank({})], [true, [], 128, false, [], false]);
  const nameless = await one(edgeRow('r6-1', ip(1), { os_port: 2222 }), { edgeOsRotated: () => true }); assert.equal(nameless.warnings.find((x) => x.code === EMOVED).names, undefined);
});

test('R6 — 공통 계정으로 붙던 엣지 행을 ‘개별:이름’ 으로 바꾸는 행: 그 이름이 공통 계정의 로그인 이름과 같으면 엣지는 그대로 붙으므로, 인증 수단이 없다고 단정하지 않는다 · 접속처가 함께 바뀌거나 이름끼리 바뀌는 행에는 덧붙이지 않는다', async () => {
  const MAY = /엣지가 지금 쓰는 공통 계정의 로그인 이름이 이 이름과 같으면 그대로 접속할 수도 있습니다\.$/; putEdge('m1', '10.7.13.31', { osUser: '', osCred: 'linux-common', bindOk: true }); putEdge('m2', '10.7.13.32'); const by = { edgeOsRotated: () => false };
  const r = await one(edgeRow('m1', '10.7.13.31'), by); assert.deepEqual(about(r), [[NOAUTH], false]); assert.match(text(r, NOAUTH), MAY);
  for (const o of [edgeRow('m1', '10.7.13.31', { os_port: 2222 }), edgeRow('m1', '10.7.13.91'), edgeRow('m2', '10.7.13.32', { os_cred: '개별:admin' }), edgeRow('m-new', '10.7.13.33')]) { const x = await one(o, by); assert.deepEqual(about(x), [[NOAUTH], false], JSON.stringify(o)); assert.doesNotMatch(text(x, NOAUTH), /그대로 접속할 수도/, JSON.stringify(o)); }
  const away = await one(edgeRow('m1', '10.7.13.31'), { ...by, edgeOf: () => ({ agent: 'edge-b', online: true }) }); assert.doesNotMatch(text(away, NOAUTH), /그대로 접속할 수도/, '다른 엣지에는 그 계정이 없다');
  //   엣지에서 실제로 벌어지는 일 — 이름이 같으면 바뀌는 것이 없어 지금 계정으로 계속 붙고, 이름이 다르면 계정이 떨어진다
  let sig = 0; const edge = (row) => { sig += 1; return EA.applyEdgeDeployment([row], { sig: `sig-r6-${sig}`, corps: CORPS, myCorps: ['vc1'] }); }; const plan = (o) => A.edgeRowFromPlan({ name: 'em', vc: 'vc1', osHost: '10.7.13.41', osPort: 22, mounts: ['/'], enabled: true, bindOk: true, ...o }, 'edge-a'); assert.equal((await edge(plan({ osCred: 'linux-common' }))).ok, true); const id = BM.listBmServers().find((x) => x.name === 'em').id; assert.equal(sends(id), SHARED, '전제');
  assert.equal((await edge(plan({ osUser: 'root' }))).ok, true); assert.equal(sends(id), SHARED, '같은 이름 — 그대로 붙는다'); assert.equal((await edge(plan({ osUser: 'admin' }))).ok, true); assert.equal(sends(id), 'none', '다른 이름 — 떨어졌다');
});

test('6E-2 — 엣지가 중앙의 배포를 적용할 때: 접속처가 바뀐 행은 바꾼 값을 지우고 그대로 적용한다(확인할 사람이 없다 — 확인은 파일을 올린 포탈에서 받는다)', async () => {
  const row = (host, over = {}) => A.edgeRowFromPlan({ name: 'e62', vc: 'vc1', osHost: host, osPort: 22, osUser: 'root', osKey: 'password', mounts: ['/'], enabled: true, bindOk: true, ...over }, 'edge-a'); let sig = 0; const edge = (...rows) => { sig += 1; return EA.applyEdgeDeployment(rows, { sig: `sig62-${sig}`, corps: CORPS, myCorps: ['vc1'] }); };
  assert.equal((await edge(row('10.7.5.62'))).ok, true); const id = BM.listBmServers().find((s) => s.name === 'e62').id; assert.equal(BM.saveBmServer({ ...byId(id), password: OLD }).ok, true); rotate(id);
  const same = await edge(row('10.7.5.62', { mounts: ['/data'] })); assert.deepEqual([same.ok, same.applied, sends(id)], [true, 1, ROT], '접속처가 그대로면 값도 그대로'); const r = await edge(row('10.7.5.63')); assert.deepEqual([r.ok, r.applied, r.rejected, byId(id).host, byId(id).password], [true, 1, 0, '10.7.5.63', '']);
});

test('6E-2 — 확인하지 않은 까닭은 그 행이 실제로 하는 일을 말한다: 중앙에 있는 행을 엣지로 옮기는 행이라고 하지 않는다 · 까닭이 둘이면 둘 다', async () => {
  const s = rotate(add()); const only = await one(rowFor(s, { os_cred: '', os_port: 2222 })); assert.deepEqual(about(only), [[DROPPED], true]); const a = apply([only]).unconfirmedRows[0]; assert.match(a.reason, /^이 서버에 저장된 비밀번호를 지우는 행입니다 — 분석 표에서 그 행을 확인한 뒤 다시 적용하세요\.$/); assert.doesNotMatch(a.reason, /엣지/);
  const two = await one(rowFor(s)); assert.deepEqual(about(two), [[OWN], true]); assert.match(apply([two]).unconfirmedRows[0].reason, /^이 서버만의 비밀번호 대신 공통 계정의 비밀번호로 접속하게 바꾸는 행입니다 — /);
  const both = { ...two, warnings: [...two.warnings, ...only.warnings] }; const b = apply([both]).unconfirmedRows[0]; assert.match(b.reason, /^이 서버만의 비밀번호 대신 공통 계정의 비밀번호로 접속하게 바꾸는 행이고 이 서버에 저장된 비밀번호를 지우는 행입니다 — /); assert.equal(b.what.length, 2); assert.equal(sends(s), ROT);
});

test('6E-2 — 확인을 받는 경고는 모두, 확인 상자의 설명과 그 행이 하는 일(화면) · 확인하지 않은 까닭(서버)이 있다 — 분석이 확인을 받는 경고를 더하면 이 표에도 더한다', async () => {
  const W = await import('../../web/src/views/tools/bmOnboardText.js'); const src = fs.readFileSync(new URL('../src/bmusage/onboard/importAnalyze.js', import.meta.url), 'utf8').split('\n'); const codes0 = new Set();
  src.forEach((l, i) => { if (/needConfirm = true/.test(l) || /\blost\((left|')/.test(l)) for (const m of `${/warn\(|lost\(/.test(l) ? '' : src[i - 1]}\n${l.split('needConfirm = true')[0]}`.matchAll(/'((?:os|idrac)-[a-z-]+)'/g)) codes0.add(m[1]); });
  assert.deepEqual([...codes0].sort(), ['os-cred-dropped', 'os-cred-dropped-edge', 'os-cred-dropped-other', 'os-edge-rotated-moved', 'os-edge-rotated-unknown', 'os-rotated-dropped', 'os-rotated-shared', 'os-rotated-unknown', 'os-split-edge', 'os-split-moved']);
  for (const code of codes0) {
    const r = { line: 7, name: 'x', agent: 'edge-a', action: 'update', needConfirm: true, plan: {}, warnings: [{ code: 'address-moved', text: '다른 말' }, { code, text: `글 ${code}` }] }; assert.ok(A.WARN[code], code); assert.deepEqual(W.askNotesOf([r]), [`글 ${code}`], code); const line = W.askLineOf(r); assert.match(line, /^7행 · x · /); assert.doesNotMatch(line, /따로 확인해야/, code); assert.equal(/엣지로 옮깁니다/.test(line), /-edge$/.test(code) && !/^os-cred/.test(code), code);
    const [u] = apply([r]).unconfirmedRows; assert.doesNotMatch(u.reason, /^따로 확인해야/, code); assert.equal(u.what.length, 1); assert.ok(W.unconfirmedText({ applied: { unconfirmed: 1 }, unconfirmedRows: [u] }).includes(`— ${u.what[0]}입니다. `), code);
  }
});

test('5C-8 라우트 — 분석이 확인할 행을 알려 주고, 확인하지 않은 행 때문에 1회용 OTP 를 쓰지 않는다 · 확인한 행은 OTP 로 묶는다', async () => {
  const express = (await import('express')).default; const { registerBmOnboard } = await import('../src/routes/api/bmOnboard.js'); const r = express.Router(); registerBmOnboard(r, { edgeOfFactory: async () => () => null, currentTargets: async () => ({ targets: [], skipped: [] }), listEdgeBmUsage: async () => [] });
  const app = express(); app.use(express.json({ limit: '4mb' })); app.use((req, _s, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', r); _srv = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const call = async (p, body) => { const x = await fetch(`http://127.0.0.1:${_srv.address().port}/api/tools/bm-usage/onboard/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const txt = await x.text(); return { s: x.status, j: JSON.parse(txt), txt }; };
  const a = rotate(add()); const b = add(); const data = Buffer.from(csv(rowFor(a), rowFor(b, { os_cred: '', mounts: '/data' }))).toString('base64'); const an = await call('analyze', { fileName: 'o.csv', data }); assert.equal(an.s, 200, an.txt); const [r1, r2] = an.j.rows; assert.deepEqual([r1.needConfirm, r2.needConfirm], [true, undefined]); assert.ok(codes(r1).includes('needs-owner'), '전제 — 묶는 행이라 OTP 를 묻는다'); assert.ok(!an.txt.includes(ROT));
  const no = await call('apply', { fileName: 'o.csv', data, sig: an.j.sig }); assert.deepEqual([no.s, no.j.applied.os, no.j.applied.unconfirmed], [200, 1, 1], no.txt); assert.deepEqual([byId(b).mounts, sends(a)], [['/data'], ROT], '확인하지 않은 행만 건너뛴다'); assert.match(an.j.resultCsv, /비밀번호 일괄 변경으로 바꾼/, '내려받는 결과 파일에도 같은 말이 있다');
  const an2 = await call('analyze', { fileName: 'o.csv', data }); const ask = { fileName: 'o.csv', data, sig: an2.j.sig, confirm: [r1.line] }; assert.equal((await call('apply', ask)).s, 403, '확인한 행이 묶음이면 OTP');
  const ok = await call('apply', { ...ask, otp: generateToken(SECRET) }); assert.deepEqual([ok.s, ok.j.applied.unconfirmed], [200, undefined], ok.txt); assert.equal(sends(a), SHARED);
});

test('6E-2 라우트 — 저장된 비밀번호를 지우는 행은 확인한 행만 적용하고 지운 수를 알린다 · 엣지에만 있는 서버는 중앙 원장의 기록으로 확인을 받는다(기록이 없으면 받지 않는다)', async () => {
  const express = (await import('express')).default; const { registerBmOnboard } = await import('../src/routes/api/bmOnboard.js'); const r = express.Router(); registerBmOnboard(r, { edgeOfFactory: async () => () => ({ agent: 'edge-a', online: true }), currentTargets: async () => ({ targets: [], skipped: [] }), listEdgeBmUsage: async () => [] });
  const app = express(); app.use(express.json({ limit: '4mb' })); app.use((req, _s, next) => { req.user = { username: 'own', role: 'admin', scope: null }; next(); }); app.use('/api', r); const srv = await new Promise((ok) => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  const call = async (p, body) => { const x = await fetch(`http://127.0.0.1:${srv.address().port}/api/tools/bm-usage/onboard/${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); const txt = await x.text(); return { s: x.status, j: JSON.parse(txt), txt }; };
  try {
    const a = rotate(add()); const b = add(); const put = (name, host) => assert.equal(ED.applyEdgeChanges({ upserts: [{ agent: 'edge-a', row: A.edgeRowFromPlan({ name, vc: 'vc1', osHost: host, osPort: 22, osUser: 'root', mounts: ['/'] }, 'edge-a') }] }, { by: 'own' }).ok, true); put('eo1', '10.7.6.201'); put('eo2', '10.7.6.202');
    const ts = Date.now() - 86_400_000; B.db.run("INSERT INTO ledger (key, account, name, ip, corp, kind, phase, changed_at, updated_at) VALUES ('bm:eo1', 'root', 'eo1', '10.7.6.201', 'vc1', 'bm-linux', 'verified', ?, ?)", ts, ts); const edge = (name, host) => ({ name, os_host: host, os_port: 22, os_cred: '개별:root', collect_via: 'edge' });
    const data = Buffer.from(csv(rowFor(a, { os_cred: '', os_port: 2222 }), rowFor(b, { os_cred: '', os_port: 2222 }), edge('eo1', '10.7.6.211'), edge('eo2', '10.7.6.212'))).toString('base64'); const file = { fileName: 'o.csv', data }; const an = await call('analyze', file); assert.equal(an.s, 200, an.txt); assert.ok(!an.txt.includes(ROT) && !an.txt.includes(OLD));
    assert.deepEqual(an.j.rows.map(about), [[[DROPPED], true], [[DROPPED], false], [['os-edge-rotated-moved', NOAUTH], true], [[NOAUTH], false]]); assert.deepEqual(an.j.rows[2].warnings.find((x) => x.code === 'os-edge-rotated-moved').names, ['eo1'], '화면이 그 행의 줄에 보일 이름');
    const no = await call('apply', { ...file, sig: an.j.sig }); assert.deepEqual([no.s, no.j.applied.os, no.j.applied.edge, no.j.applied.unconfirmed, no.j.applied.osDropped, sends(a), sends(b)], [200, 1, 1, 2, 1, ROT, 'none'], no.txt); assert.deepEqual(no.j.unconfirmedRows.map((x) => [x.name, x.what.length]), [[byId(a).name, 1], ['eo1', 1]]);
    const an2 = await call('analyze', file); const yes = await call('apply', { ...file, sig: an2.j.sig, confirm: an2.j.rows.filter((x) => x.needConfirm).map((x) => x.line) }); assert.deepEqual([yes.s, yes.j.applied.unconfirmed, yes.j.applied.osDropped, sends(a), ED.edgeRowsFor('edge-a').find((x) => x.name === 'eo1').osHost], [200, undefined, 1, 'none', '10.7.6.211'], yes.txt);
  } finally { srv.close(); }
});
