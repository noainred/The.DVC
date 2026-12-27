/**
 * test/_pwEdgeProc.js — **따로 도는 법인 엣지 한 대**(자기 설정 폴더 · 자기 등록부 · 실제 작업자 · 엔진 · 저장 코드). 서버만 가짜다(그 엣지의 망 — 접속하지 않는다).
 *   한 프로세스에서 흉내 내면 중앙과 엣지가 같은 등록부 파일을 읽어, ‘엣지는 자기 등록부에 적었는가’ 를 볼 수 없다.
 *
 * 부모(시험): `const e = await edgeProc('edge-1')` → `e.call('acc')` … · `await driveEdges(실행, [e])` · 끝에 `await e.stop()`(설정 폴더도 지운다 — 같은 폴더로 다시 띄우려면 `e.stop({ keep: true })`).
 * 자식: 이 파일을 그대로 실행한다(`process.argv[2] === 'edge'`).
 */
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** @param {{dir?:string, plain?:boolean}} [o] dir = 앞서 쓰던 설정 폴더(엣지를 다시 띄운다) · plain = 자격증명을 평문으로 저장하는 엣지(정책 파일이 없는 설치) */
export async function edgeProc(name, { dir = '', plain = false } = {}) {
  const cfg = dir || fs.mkdtempSync(path.join(os.tmpdir(), `pwedge-${name}-`));
  if (!dir && !plain) for (const f of ['secrets-policy.json', 'secrets-policy.trusted.json']) fs.writeFileSync(path.join(cfg, f), JSON.stringify({ mode: 'encrypted', level: 1 }));
  const env = { ...process.env, CONFIG_DIR: cfg, DATA_SOURCE: 'live' }; delete env.NODE_TEST_CONTEXT;
  const p = fork(fileURLToPath(import.meta.url), ['edge'], { env, silent: true, execArgv: ['--no-warnings'] });
  const wait = new Map(); let seq = 0; let err = ''; let gone = null; p.stderr.on('data', (d) => { err = (err + d).slice(-2000); }); p.stdout.on('data', () => {});
  p.on('exit', (code) => { gone = new Error(`엣지 ${name} 가 끝났습니다(${code}) ${err}`); for (const w of wait.values()) w.no(gone); wait.clear(); });
  p.on('message', (m) => { const w = wait.get(m.id); wait.delete(m.id); if (m.ok) w?.ok(m); else w?.no(new Error(m.error)); });
  const ask = (id, msg) => new Promise((ok, no) => { if (gone) { no(gone); return; } wait.set(id, { ok, no }); if (msg) p.send(msg); });
  await ask(0);
  return {
    name, dir: cfg, plain,
    call: (what, o = {}) => { seq += 1; return ask(seq, { ...o, id: seq, do: what }); },
    stop: ({ keep = false } = {}) => new Promise((ok) => { const end = () => { if (!keep) try { fs.rmSync(cfg, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 임시 폴더 */ } ok(); }; if (gone) end(); else { p.on('exit', end); p.kill('SIGKILL'); } }),
  };
}

/**
 * 실행 하나를 끝까지 — 줄 선 묶음을 그 엣지 프로세스가 가져가 실제 작업자의 순서로 돈다(저장할 수 있는가 → 시작 승인 → 실행 → 회신).
 * @param {object} E 중앙의 edgeOps @param {{old?:boolean}} [o] old = 기록 번호를 모르는 판의 엣지처럼 인출한다(표지 없음)
 * @returns {Promise<object[]>} 묶음마다 { kind, keys, credSync, over, refused, credsync }
 */
export async function driveEdges(E, started, edges, { old = false } = {}) {
  const r = await started; let over = false; r.done.then(() => { over = true; }, () => { over = true; }); const trace = [];
  while (!over) {
    const j = E._peekForTest().find((x) => x.status === 'queued'); if (!j) { await new Promise((ok) => { setTimeout(ok, 1); }); continue; }
    const e = edges.find((x) => x.name === j.agent); if (!e) throw new Error(`엣지 없음 ${j.agent}(시험)`);
    const [job] = E.takeEdgeJobs(j.agent, { startAck: true, ...(old ? {} : { tls: true, enc: !e.plain, demo: false }) }); if (!job) continue;
    const wire = JSON.parse(JSON.stringify(job)); const t = { kind: job.kind, keys: job.args.targets.map((x) => x.key), credSync: job.args.credSync, over: Object.fromEntries(Object.entries(job.secretArgs?.targets || {}).filter(([, v]) => v.over).map(([k, v]) => [k, v.over])) }; trace.push(t);
    const { no } = await e.call('blocked', { job: wire });
    if (no) { t.refused = no.why; E.completeEdgeJob(job.id, j.agent, { ok: false, notStarted: true, code: 'store-refused', where: no.where, why: no.why, reason: '바꾼 비밀번호를 저장할 수 없어 실행하지 않았습니다' }); continue; }
    if (!E.startEdgeJob(job.id, j.agent).go) { t.refused = 'no-go'; continue; }
    const { result } = await e.call('run', { job: wire }); t.credsync = result?.credsync || null; E.completeEdgeJob(job.id, j.agent, result);
  }
  await r.done; return trace;
}

/* ── 자식 프로세스 ─────────────────────────────────────────────────────── */
if (process.argv[2] === 'edge' && process.send) {
  const X = await import('../src/pwrotate/exec.js'); const W = await import('../src/agent/pwrotateWorker.js'); const Reg = await import('../src/bmstor/registry.js'); const I = await import('../src/idrac/registry.js'); const G = await import('../src/gpu/settings.js');
  const net = new Map();   // 이 엣지의 망 — 주소 → { acc, dir, noDirect, sudo, log }
  const chan = (kind) => ({ kind, errorKinds: {}, tellsSecret: true,
    async open(t, account, password, o) {
      const sv = net.get(t.host); if (!sv) return { login: 'unreachable', sent: false };
      o?.onSecret?.(); sv.log.push(`${kind}:${account}`);
      if (sv.acc[account] !== password || sv.noDirect?.includes(account)) return { login: 'reject' };
      return { login: 'ok', session: { persistent: true, family: t.family,
        async probe(accts) { const a = Object.fromEntries(accts.map((x) => [x, sv.dir?.includes(x) ? 'directory' : sv.acc[x] != null ? 'local' : 'missing'])); return t.family === 'device' ? { accounts: a, deviceAccounts: 2 } : { uid: account === 'root' ? 0 : 1000, escalation: account === 'root' ? 'root' : 'none', accounts: a, uses: {}, askCost: false }; },
        async trySudo() { return sv.sudo || 'not-allowed'; }, async trySu(a, pw) { sv.log.push(`${kind}:su ${a}`); return sv.acc[a] === pw ? 'ok' : 'reject'; }, async trySuDropped(a, pw) { sv.log.push(`${kind}:su ${a}`); return sv.acc[a] === pw ? 'ok' : 'reject'; },
        async change(p) { sv.log.push(`${kind}:change ${p.account}`); sv.acc[p.account] = p.newValue; return { ok: true }; }, rekey() {}, async close() {} } };
    },
    async validate(t, a, pw, o) { const sv = net.get(t.host); if (!sv) return { login: 'unreachable', sent: false }; o?.onSecret?.(); sv.log.push(`${kind}:validate ${a}`); return sv.acc[a] === pw && !sv.noDirect?.includes(a) ? 'ok' : 'unknown'; },
  });
  X._setChannelsForTest(() => ({ ssh: chan('ssh'), guest: chan('guest'), winrm: chan('winrm'), idrac: chan('idrac') }));
  const act = {
    net({ set }) { for (const [h, sv] of Object.entries(set)) net.set(h, { ...sv, log: [] }); return {}; },
    acc() { return { acc: Object.fromEntries([...net].map(([h, s]) => [h, s.acc])), log: Object.fromEntries([...net].map(([h, s]) => [h, s.log])) }; },
    bm({ rows }) { for (const r of rows) { const x = Reg.saveBmServer({ mounts: ['/'], enabled: true, port: 22, username: 'root', ...r }); if (!x.ok) throw new Error(x.reason); } return {}; },
    /** 이 엣지의 공통 계정을 만들거나 그 비밀번호를 고치고, 그 주소의 줄들이 그 계정으로 접속하게 한다. */
    async share({ password, hosts = [], username = 'root' }) { const KS = await import('../src/bmusage/onboard/keyStore.js'); const id = KS.listAccountsRaw()[0]?.id; const a = KS.saveAccount({ ...(id ? { id } : {}), name: '공통', kind: 'os', corp: '', username, password }, { by: 'a' }); if (!a.ok) throw new Error(a.reason); for (const s of Reg.listBmServersRaw().filter((x) => hosts.includes(x.host))) { const r = Reg.setBmServerCredRef(s.id, KS.listAccountsRaw()[0].id); if (!r.ok) throw new Error(r.reason); } return {}; },
    /** 사람이 이 엣지의 등록부를 고친다 — 그 주소의 줄 전부. */
    fix({ host, set }) { for (const s of Reg.listBmServersRaw().filter((x) => x.host === host)) { const r = Reg.saveBmServer({ ...s, ...set }); if (!r.ok) throw new Error(r.reason); } return {}; },
    idrac({ rows }) { for (const r of rows) I.addServer(r); return {}; },
    guest({ set }) { G.saveGpuGuestSettings(set); return {}; },
    /** 이 엣지에 저장된 값 — { 주소 또는 VM 번호: 비밀번호 }. */
    stored() { const vms = {}; for (const [vc, c] of Object.entries(G.loadGpuGuestSettings().vcenters || {})) for (const id of Object.keys(c.vms || {})) vms[id] = G.resolveVmCreds(G.loadGpuGuestSettings(), vc, id, false)?.password; return { bm: Object.fromEntries(Reg.listBmServersRaw().map((s) => [s.host, s.password])), idrac: Object.fromEntries(I.loadRegistry().map((s) => [s.host, s.password])), vm: vms }; },
    async blocked({ job }) { return { no: await W.storeBlocksJob(job) }; },
    async run({ job }) { return { result: JSON.parse(JSON.stringify(await W.runPwRotateJob(job, {}))) }; },
  };
  process.on('message', async (m) => { try { process.send({ id: m.id, ok: true, ...(await act[m.do](m)) }); } catch (e) { process.send({ id: m.id, ok: false, error: String(e?.stack || e).slice(0, 1000) }); } });
  process.on('disconnect', () => { process.exit(0); });
  process.send({ id: 0, ok: true });
}
