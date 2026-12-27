/**
 * 비밀번호 변경 시험의 공용 틀 — **실제** 등록부 · 대상 목록 · 회차 · 원장 · 저장 계정 갱신 · 온보딩에, 장비만 가짜다(`fleet`: 주소 → {계정: 비밀번호}). 무엇이 어디로 갔는지는 `sent` 가 적는다.
 * 부르는 시험은 첫 import 로 `./_isolateConfig.js` 를 두고, 등록부 모듈을 먼저 import 하지 않는다(CONFIG_DIR 을 여기서 정한다).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const S = '../src';
export const VCS = Object.freeze([{ id: 'vcC', name: 'KR-CENTRAL', host: 'c.invalid' }, { id: 'vcD', name: 'DE', host: 'd.invalid' }, { id: 'vcE', name: 'KR-EDGE', host: 'e.invalid' }]);

/** @param {{ edge?: string }} o edge = vcE 를 맡는 엣지 이름(비우면 중앙이 모든 법인을 맡는다) */
export async function pwRig(prefix, { edge = '' } = {}) {
  const vcs = VCS.map((v) => (edge && v.id === 'vcE' ? { ...v, collectMode: 'site', remoteAgent: edge } : v));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
  process.env.CONFIG_DIR = tmp; process.env.DATA_SOURCE = 'live'; delete process.env.CENTRAL_URL;
  fs.writeFileSync(path.join(tmp, 'vcenters.json'), JSON.stringify({ vcenters: vcs }));
  for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(tmp, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const RUN = await import(`${S}/bmusage/onboard/onboardRun.js`); const D = await RUN.defaultOnboardDeps(); const { KS, BM, IDR, ED, HOLD } = D;
  const O = await import(`${S}/pwrotate/ops.js`); const R = await import(`${S}/pwrotate/runner.js`); const X = await import(`${S}/pwrotate/exec.js`); const L = await import(`${S}/pwrotate/ledger.js`);
  const C = await import(`${S}/pwrotate/credsync.js`); const E = await import(`${S}/pwrotate/endpoint.js`); const U = await import(`${S}/pwrotate/unsaved.js`); const V = await import(`${S}/pwrotate/views.js`);
  const St = await import(`${S}/pwrotate/settings.js`); const DB = await import(`${S}/pwrotate/db.js`); const { store } = await import(`${S}/store.js`);
  St.saveSettings({ ...St.loadSettings(), twoPerson: false, waves: [100], reverifyHours: 24 });
  store.snapshot = { ...store.get(), vcenters: vcs.map((v) => ({ id: v.id, name: v.name, status: 'connected' })), hosts: [], vms: [] };

  /* ── 가짜 장비 ── */
  const fleet = new Map(); const sent = []; const bare = (h) => String(h || '').replace(/^https?:\/\//, '');
  const at = (t) => fleet.get(bare(t.host) || t.vmId) || null;
  const login = async (t, a, p) => { sent.push([bare(t.host) || t.vmId, a, p]); const h = hook.login && await hook.login(bare(t.host), a, p); if (h) return h; const d = at(t); return !d ? 'unreachable' : d[a] === p ? 'ok' : 'reject'; };
  const hook = { change: null, login: null, domain: '', hash: null };   // hash(주소, { escalation, loginPw, account, value }, 장비) → 'ok' | 'reject' | 'unknown' — 적으면 세션이 shadow 해시와 대조할 수 있다(비우면 그런 길이 없다) · domain = 도메인 계정으로 답할 계정 · change(주소, 계정, 새 값) → false 면 장비가 거절한 것으로 · login(주소, 계정, 값) → 'unreachable' 처럼 글자를 주면 그 결과로
  const askedAt = [];   // 장비에게 태그를 물은 주소(77회차 — 비밀번호는 싣지 않는다)
  const channel = (family) => ({
    // 장비가 스스로 말하는 태그 — `fleet` 의 그 장비에 tag 를 적어 두면 말하고, 없으면 말하지 않는다. miss = 물었는데 답을 못 받은 결과
    ...(family === 'device' ? { async ask(t) { askedAt.push(bare(t.host)); const d = at(t); return d?.miss ? { miss: d.miss } : { tag: String(d?.tag || '').toLowerCase() }; } } : {}),
    async open(t, a, p) {
      const r = await login(t, a, p); if (r !== 'ok') return { login: r }; const d = at(t);
      return { login: 'ok', session: { persistent: family !== 'device', family,
        async probe(as) { return { uid: a === 'root' ? 0 : 1000, escalation: a === 'root' ? 'root' : 'sudo-nopasswd', accounts: Object.fromEntries(as.map((x) => [x, d[x] ? (hook.domain === x ? 'domain' : 'local') : 'missing'])), uses: {} }; },
        async trySudo() { return 'not-allowed'; }, async trySu(x, v) { return login(t, x, v); }, async trySuDropped(x, v) { return login(t, x, v); },
        ...(hook.hash ? { async verifyHash(q) { return hook.hash(bare(t.host), q, d); } } : {}),
        async change(q) { if (hook.change && (await hook.change(bare(t.host), q.account, q.newValue)) === false) return { ok: false }; d[q.account] = q.newValue; return { ok: true }; }, rekey() {}, async close() {} } };
    },
    async validate(t, a, p) { const r = await login(t, a, p); return r === 'reject' && family !== 'device' ? 'unknown' : r; },   // 진짜 SSH · 게스트 통로처럼 — 로그인 계정이 아닌 계정의 거부는 '값이 틀림' 이라고 단정하지 않는다
  });
  // ESXi 는 진짜 통로(vCenter 의 계정 관리자로 바꾸고 호스트에 직접 로그인해 확인)에 가짜 vCenter 만 끼운다
  const { createEsxiChannel } = await import(`${S}/pwrotate/chEsxi.js`); const esxAt = (moref) => fleet.get((store.snapshot.hosts || []).find((h) => String(h.id).endsWith(`:${moref}`))?.mgmtIp); let asked = '';
  const esxi = createEsxiChannel({
    clientFor: async () => ({ c: { retrieveObjectProps: async (_t, moref) => { asked = moref; return [{ props: { 'configManager.accountManager': 'ha-localacctmgr', 'runtime.connectionState': 'connected' } }]; }, callRaw: async (x) => { esxAt(asked)[/<id>([^<]*)</.exec(x)[1]] = /<password>([^<]*)</.exec(x)[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&'); } } }),
    directLogin: async (t, a, p) => { const l = await login(t, a, p); if (l !== 'ok') throw Object.assign(new Error(l === 'reject' ? 'InvalidLogin' : 'EHOSTUNREACH'), l === 'reject' ? { authFailed: true } : {}); },
  });
  X._setChannelsForTest(() => ({ idrac: channel('device'), esxi, ssh: channel('linux'), guest: channel('linux') }));

  const db = await DB.pwDb();
  const targets = async (id) => new Map((await DB.pwDb()).all('SELECT * FROM op_targets WHERE op_id = ?', id).map((t) => [t.key, O.publicTarget(t)]));
  const note = async (id) => (await DB.pwDb()).get('SELECT note FROM ops WHERE id = ?', id).note || '';
  const mk = (campaign, keys, { _targets = null, ...o } = {}) => O.createOp({ campaign, kind: String(keys[0]).startsWith('idrac:') ? 'idrac' : 'os', method: 'random', candidates: ['OLD-1'], accounts: { device: 'root', linuxLogin: ['root'] }, pilotCount: 9, scope: { keys }, ...o }, { by: 'alice', _targets });
  const wait = async (x) => { const r = await x; if (r?.done) await r.done; return r; };
  /** 회차 하나를 닫기 전까지(사전 점검 → 새 값 → 실행 · 검증). between = 새 값을 만든 뒤 실행 전에 · during = 실행 도중(첫 장비가 새 값을 받기 직전) 한 번. 넣을 서버가 없으면 사전 점검까지. */
  async function run(campaign, keys, { between = null, during = null, value = null, ...o } = {}) {
    const op = await mk(campaign, keys, value ? { method: 'single', singleScope: 'all', ...o } : o);
    if ([...(await targets(op.id)).values()].every((t) => t.state === 'skipped')) return op.id;
    await wait(R.startPrecheck(op.id)); const p = await R.makePlan(op.id, value ? { single: { values: { '*': value } } } : {}, { by: 'alice' }).catch((e) => ({ err: e.message }));
    if (p.ok === false) throw new Error(`새 값을 만들지 못했습니다: ${JSON.stringify(p).slice(0, 300)}`);
    if (between) await between(op.id); const old = hook.change; let once = during;
    if (during) hook.change = async (...x) => { const f = once; once = null; if (f) await f(op.id); return old ? old(...x) : true; };
    try { if (p.ok && p.servers) await wait(R.startWave(op.id, { by: 'alice', ackAttention: true })); } finally { if (during) hook.change = old; }
    if (during && once) throw new Error('실행 도중에 부를 자리가 오지 않았습니다');
    return op.id;
  }
  const close = async (id) => { await R.closeOp(id, {}); return C.syncSharedForOp(id, { by: 'alice' }); };
  const reverify = async (id) => { const r = await R.startVerify(id, { re: true }).catch((e) => ({ err: e.message })); if (r.done) await r.done; return r; };

  /* ── 등록부 ── */
  const addI = (id, host, o = {}) => { const r = IDR.addServer({ id, name: id, host: `https://${host}`, username: 'root', password: 'OLD-1', vcenterId: 'vcC', ...o }); if (!r.ok) throw new Error(r.reason); fleet.set(host, { root: 'OLD-1' }); return `idrac:${id}`; };
  const addB = (name, host, o = {}) => { const r = BM.saveBmServer({ name, host, username: 'root', password: 'OLD-1', mounts: ['/'], vcenterId: 'vcC', bindApproved: true, ...o }); if (!r.ok) throw new Error(r.reason); fleet.set(host, { root: 'OLD-1' }); return `bm:${r.server.id}`; };
  const scan = (ip, tag, vc, pw = 'OLD-1', hostName = '') => { const r = IDR.registerScanned([{ ip, serviceTag: tag, hostName }], 'root', pw, 'merge', vc); if (!r.ok) throw new Error(r.reason); return `idrac:${ip}`; };
  const osOf = (key) => BM.listBmServersRaw().find((x) => `bm:${x.id}` === key); const idracOf = (key) => IDR.loadRegistry().find((x) => `idrac:${x.id}` === key);
  const acct = (name, kind, username, password) => { const r = KS.saveAccount({ name, kind, username, password }, { by: 't' }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.account.id; };

  /* ── 온보딩(CSV 올리기 · 적용) ── */
  const HDR = 'name,corp,idrac_host,idrac_cred,service_tag,os_host,os_port,os_cred,collect_via,enabled';
  const look = async (lines, o = {}) => { const ctx = RUN.buildOnboardCtx({ D, corps: VCS.map((v) => ({ id: v.id, name: v.name })), isEdge: false, myCorps: [], edgeOf: (vc) => (vc === 'vcE' ? { agent: 'edge-a', online: true } : null), rttOf: () => null, canView: () => true, canWrite: () => true, fullScope: true, ownerTier: true, ...o }).ctx; return RUN.analyzeUpload(Buffer.from(`${HDR}\r\n${[].concat(lines).join('\r\n')}\r\n`), { ctx }); };
  const up = async (lines, o = {}) => { const a = await look(lines, o); return { rows: a.rows, ap: RUN.applyOnboard(a.rows, { D, by: 't' }) }; };
  /** 엣지로 옮기는 중으로 만들기 — 온보딩 적용이 하는 두 걸음 그대로(보관에 더하고 등록부에서 뺀다). */
  const hold = (name, { idrac = null, os: b = null }) => { const r = HOLD.addHold([{ name, corp: 'vcE', agent: 'edge-a', os: b ? osOf(b) : null, idrac: idrac ? idracOf(idrac) : null }], { by: 't' }); if (!r.ok) throw new Error(JSON.stringify(r)); if (idrac) IDR.removeServersBatch([idrac.slice(6)]); if (b) BM.applyBmServerBatch([], { removeIds: [b.slice(3)] }); };
  const giveBack = (name) => HOLD.restoreHeld(name, { ED, BM, IDR });

  const done = () => { DB._closePwDbForTest(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } };
  return { S, tmp, RUN, D, KS, BM, IDR, ED, HOLD, O, R, X, L, C, E, U, V, St, DB, db, store, fleet, sent, asked: askedAt, hook, targets, note, mk, wait, run, close, reverify, addI, addB, scan, osOf, idracOf, acct, look, up, hold, giveBack, done };
}
