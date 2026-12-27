// 일괄 변경의 저장 갱신 · ‘이 서버만의 비밀번호’ 시험이 함께 쓰는 틀 — 대상 행은 제품의 목록 함수(composeTargets)로 만들고, 수집은 실제 해석 · 실제 계정 문 · 실제 기록으로 흉내 낸다(접속만 가짜).
//   장비의 비밀번호는 box 에 둔다: `주소` 또는 `주소:포트`(포트로 갈라 쓰는 주소는 포트마다 다른 서버다).
import './_isolateConfig.js';
import { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

export const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pwsplit-kit-'));
process.env.CONFIG_DIR = tmp; delete process.env.DATA_SOURCE; delete process.env.CENTRAL_URL;
for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
export const { config } = await import('../src/config.js');
export const [O, R, X, E, St, S, C, W, T, U, L, SE] = await Promise.all(['ops', 'runner', 'exec', 'edgeOps', 'settings', 'splitShared', 'credsync', '../agent/pwrotateWorker', 'targets', 'unsaved', 'ledger', 'storeEntry'].map((n) => import(`../src/pwrotate/${n}.js`)));
const { pwDb } = await import('../src/pwrotate/db.js');
export const BM = await import('../src/bmstor/registry.js'); export const KS = await import('../src/bmusage/onboard/keyStore.js'); export const REFS = await import('../src/bmusage/onboard/refs.js'); export const ST = await import('../src/sshaccess/state.js');
const G = await import('../src/sshaccess/accountGate.js'); const OC = await import('../src/sshaccess/outcome.js'); const { store } = await import('../src/store.js'); const { addrKey } = await import('../src/bmusage/onboard/bindRule.js');
const VCS = [{ id: 'vcA', name: 'KR-SEL' }, { id: 'vcB', name: 'PL-WAW' }]; store.snapshot = { ...store.get(), source: 'live', vcenters: VCS };   // 실제 모드로 바꾸는 시험도 이 표본을 본다(데모 표지가 붙은 스냅샷은 실제 모드에서 쓰지 않는다)
after(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });

/* 가짜 중앙 — 엣지 워커가 묶음을 받아 간다 */
export const wire = [];   // 엣지로 나간 묶음(칸 이름을 보는 데만 쓴다)
const srv = http.createServer((q, r) => { const chunks = []; q.on('data', (d) => chunks.push(d)); q.on('end', () => {
  const u = new URL(q.url, 'http://x'); const body = Buffer.concat(chunks); const json = body.length ? JSON.parse(q.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body) : null; r.setHeader('content-type', 'application/json');
  if (u.pathname.endsWith('/pwrotate-ops')) { const ops = E.takeEdgeJobs('edge-a', { startAck: true, split: true }); for (const o of ops) wire.push(JSON.parse(JSON.stringify(o))); r.end(JSON.stringify({ ok: true, ops })); return; }
  if (u.pathname.endsWith('/pwrotate-start')) { r.end(JSON.stringify(E.startEdgeJob(json.id, 'edge-a'))); return; }
  r.end(JSON.stringify(E.completeEdgeJob(json.id, 'edge-a', json.result))); }); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok)); after(() => srv.close());

export const SHARED = 'Shared#Common-1'; export const box = new Map(); export const ctl = { on: null, after: null, how: () => 'ok' };
export const at = (t) => (t.port && box.has(`${t.host}:${t.port}`) ? `${t.host}:${t.port}` : t.host);
const chan = () => ({
  async open(t, a, pw) { if (ctl.how(t) === 'down' || (ctl.how(t) === 'mute' && box.get(at(t)) !== SHARED)) return { login: 'unreachable' }; if (box.get(at(t)) !== pw) return { login: 'reject' };
    return { login: 'ok', session: { persistent: true, family: t.family,
      async probe(accts) { return { uid: 0, escalation: 'root', isDc: false, isAdmin: true, accounts: Object.fromEntries(accts.map((x) => [x, 'local'])), uses: {} }; }, async trySudo() { return 'not-allowed'; }, async trySu() { return 'reject'; }, async trySuDropped() { return 'reject'; },
      async change(p) { await ctl.on?.(t); if (ctl.how(t) === 'fail') return { ok: false, reason: 'policy' }; box.set(at(t), p.newValue); await ctl.after?.(t, p); return { ok: true }; }, rekey() {}, async close() {} } }; },
  async validate(t, a, pw) { return ctl.how(t) === 'mute' ? 'unknown' : box.get(at(t)) === pw ? 'ok' : 'reject'; } });
X._setChannelsForTest(() => ({ ssh: chan(), guest: chan(), winrm: chan() })); E._resetForTest();
R._setExecNowForTest(async () => () => null);   // 실행 위치는 시험이 대상 줄에 정해 둔 그대로(제품은 시작 · 묶음마다 등록부의 담당으로 다시 정한다 — 그 규칙의 시험은 따로 있다)
export const settings = (over = {}) => St.saveSettings({ ...St.loadSettings(), ...over });
settings({ twoPerson: false, waves: [100], reverifyHours: 0, batchSize: 5, concurrency: 1, breaker: { ...St.loadSettings().breaker, consecutive: 20, sameReason: 50, minSample: 50 } });
/* 회차 · 원장의 저장소는 데모와 실제가 따로다(pwrotate/demoMode.js) — 시험이 도중에 `config.dataSource` 를 바꿔도 지금 모드의 것을 본다. */
const { demoNow, inMode } = await import('../src/pwrotate/demoMode.js'); const DBS = new Map(await Promise.all([true, false].map(async (demo) => [demo, await inMode(demo, () => pwDb())])));
export const db = new Proxy({}, { get: (_t, k) => { const d = DBS.get(demoNow()); const v = d[k]; return typeof v === 'function' ? v.bind(d) : v; }, set: (_t, k, v) => { DBS.get(demoNow())[k] = v; return true; } });
export const quiet = async (fn) => { const k = [console.warn, console.error, console.log]; console.warn = console.error = console.log = () => {}; try { return await fn(); } finally { [console.warn, console.error, console.log] = k; } };
let seq = 0; export const acct = (over = {}) => { seq += 1; const r = KS.saveAccount({ name: `acc-${seq}`, kind: 'os', corp: 'vcA', os: 'linux', username: 'monitor', password: SHARED, features: ['bm-usage', 'bm-storage'], ...over }, { by: 'own' }); assert.equal(r.ok, true, JSON.stringify(r)); return r.account; };
export const raw = (id) => BM.bmServerRawOf(id); export const addrOf = (s) => addrKey(s.host, s.port, s.username);
export const add = (n, over = {}) => { const host = over.host || `10.8.0.${n}`; const r = BM.saveBmServer({ name: `s${n}`, host, port: 22, username: 'root', password: '', mounts: ['/'], enabled: true, vcenterId: 'vcA', ...over }); assert.equal(r.ok, true, JSON.stringify(r)); if (!box.has(host)) box.set(host, SHARED); return r.server.id; };
export const setRef = (id, acc) => assert.equal(BM.setBmServerCredRef(id, acc.id, { expectAddr: addrOf(raw(id)) }).ok, true);
export const byRef = (n, acc, over) => { const id = add(n, over); setRef(id, acc); return id; };
export const vm = (n, ip = `10.8.0.${n}`, over = {}) => { if (!box.has(ip)) box.set(ip, SHARED); const vc = over.vcenterId || 'vcA'; return { id: `${vc}:vm-${n}`, vcenterId: vc, name: `vm${n}`, guestHostName: `vm${n}`, guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', ipAddress: ip, host: 'esx1', ...over }; };
/** where = vcA 의 실행 위치(기본 중앙) */
export const compose = (vms = [], { where = { where: 'local' }, extra = [] } = {}) => T.composeTargets({ kind: 'os', vms, vcenters: VCS, execMap: new Map([['vcA', where], ['vcB', { where: 'local' }]]), bm: BM.listBmServersRaw(), extra });
export const rowsOf = (names, vms = [], opt = {}) => compose(vms, opt).filter((r) => names.includes(r.name));
export async function ready(name, rows, { single = null, ...over } = {}) {   // single = 새 값 만들기의 인자(회차 본문에는 없는 칸이다)
  const op = await O.createOp({ campaign: name, kind: 'os', method: 'random', candidates: [SHARED], accounts: { linuxLogin: ['monitor'], winLogin: ['monitor'], root: false }, pilotCount: 5, splitShared: true, ...over }, { by: 'alice', _targets: { rows } });
  const p = await R.startPrecheck(op.id); await p.done; const plan = await R.makePlan(op.id, single || {}, { by: 'alice' }); assert.equal(plan.ok, true, JSON.stringify(plan)); return op;
}
export const go = (op, over = {}) => quiet(async () => { const w = await R.startWave(op.id, { by: 'alice', ackAttention: true, ...over }); await w.done; return { ...w, op: await O.opRow(op.id) }; });
export const again = (op) => quiet(async () => { const v = await R.startVerify(op.id, { re: true, by: 'alice' }); await v.done; });
export const stateOf = (op, key) => db.get('SELECT state FROM op_targets WHERE op_id = ? AND key = ?', op.id, key)?.state;
export const detailOf = (op, key) => db.get('SELECT detail FROM op_targets WHERE op_id = ? AND key = ?', op.id, key)?.detail || '';
export const noteOf = async (op) => (await O.opRow(op.id)).note || '';
export const shared = async (op) => { const pv = await R.previewWave(op.id); return R.waveShared(pv.op, pv.rows); };
export const unsaved = async (op) => U.unsavedSummary(await U.unsavedOf(await O.opRow(op.id)));
export const stopped = (acc) => !!ST.accountStopFor(acc.id, KS.accountSecretVersion(KS.accountById(acc.id)));
/** 수집 한 번 — 서버마다 '전용'|'공통' + '통과'|'거부' 또는 막은 코드. 거부는 실제로 기록돼 계정을 멈춘다. */
export async function poll(...ids) {
  const out = []; for (const s of REFS.withResolvedAuth(ids.map(raw), { feature: 'bm-storage' })) {
    if (s.authErrorCode) { out.push(s.authErrorCode); continue; } let ok = null;
    const r = await quiet(() => G.gateAccountLogin(s, async () => { ok = box.get(at(s)) === s.password; return ok ? { ok: true } : { ok: false, authFailed: true }; }, { feature: 'bm-storage', rejected: (x) => x.authFailed === true, stopped: (code) => ({ ok: false, authErrorCode: code }) }));
    if (s.credAccountId && !r.authErrorCode) await quiet(() => OC.noteCredOutcome(s, { ok: !!r.ok, rejected: r.authFailed === true, feature: 'bm-storage', moved: REFS.leftAccount(s) }));
    out.push(ok === null ? r.authErrorCode : `${s.credAccountId ? '공통' : '전용'} ${ok ? '통과' : '거부'}`);
  } return out;
}
/** 공통 계정 저장소를 못 읽는 상태로 만든다(권한 오류) — 돌려주는 함수가 되살린다. */
export function breakKeyStore() {
  const rd = fs.readFileSync; const op = fs.openSync; const bad = (f) => typeof f === 'string' && path.basename(f) === 'ssh-keys.json'; const boom = () => { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); };
  fs.readFileSync = (f, ...a) => (bad(f) ? boom() : rd(f, ...a)); fs.openSync = (f, ...a) => (bad(f) ? boom() : op(f, ...a)); KS._resetKeyStoreForTest(); assert.ok(KS.keyStoreLoadError(), '저장소를 못 읽는 상태를 만들었다');
  return () => { fs.readFileSync = rd; fs.openSync = op; KS._resetKeyStoreForTest(); assert.equal(KS.keyStoreLoadError() || null, null); };
}
export const asEdge = async (fn) => { const was = { ...config.agent }; Object.assign(config.agent, { centralUrl: `http://127.0.0.1:${srv.address().port}`, name: 'edge-a', centralToken: 'x' }); try { return await quiet(fn); } finally { Object.assign(config.agent, was); } };
/** 실행이 끝날 때까지 엣지 워커를 돌린다(이 시험에서 중앙과 엣지는 같은 등록부를 쓴다) */
export const withEdge = async (fn) => { let end = false; const p = Promise.resolve(fn()).finally(() => { end = true; }); for (let i = 0; i < 200 && !end; i += 1) { await asEdge(() => W.runPwRotateWorkerOnce()); await new Promise((ok) => setTimeout(ok, 15)); } return p; };
/** 엣지 묶음 하나를 바로 넣어 돌린다(원장 없이) — over 는 대상 행에 더할 칸 · tries 는 사전 점검에서 통한 값 */
export const edgeJob = async (host, { key = `x:${host}`, value = `New#${host}-abcDEF9`, row = {}, split = true, mode = 'change', secrets = null } = {}) => { const p = E.enqueueEdgeJob('edge-a', mode, { credSync: true, split, targets: [{ key, channel: 'ssh', family: 'linux', host, port: 22, vcenterId: 'vcA', want: ['monitor'], opts: {}, ...row }] }, { targets: { [key]: secrets || { tries: [{ account: 'monitor', value: SHARED, fp: 'f1' }], rootTries: [], plan: { monitor: value }, verify: [], via: null } } }); await asEdge(() => W.runPwRotateWorkerOnce()); return p; };
/** 디스크 가득 — 장비를 바꾼 **뒤부터** 등록부에 쓰지 못한다 */
export const fullAfterChange = async (fn) => { const REG = path.join(tmp, 'bm-storage.json'); const mv = fs.renameSync; let full = false; ctl.after = () => { full = true; }; fs.renameSync = (x, y) => { if (full && y === REG) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return mv(x, y); }; try { return await fn(); } finally { fs.renameSync = mv; ctl.after = null; } };
