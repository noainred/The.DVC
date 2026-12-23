/**
 * 디버깅 4회차 — vCenter 등록부(vcenters.json)를 **읽지 못한 것**(읽기 오류 · 손상)을 '등록된 vCenter 0개' 로 읽던 곳.
 *
 *  loadVcenterConfig 는 읽기 오류만 readError 로 알린다. 손상은 표지 없이 빈 목록이고, 몇 초 안에 vcenter/registry.js 가 파일을 `.corrupt.<ms>` 로 옮기면 '파일 없음' 과도 같아진다.
 *  같은 식이 곳곳에 따로 적혀 갈라져 있었다(재현): 손상된 채 재시작하면 vCenter 포트 응답속도 대상(사용자가 고친 기준값 · 끔)이 전부 지워지고, 엣지에 맡긴 VM 백업이 '담당 vCenter 없음' 으로
 *  멈추고, ESXi 를 받치는 iDRAC 이 베어메탈 사용률 수집 대상에 들어갔다. → config.js `vcenterRegistryUnknown(cfg)` 하나.
 *
 *  시험 방식: 같은 설정 폴더(정상 등록부로 준비)를 상태마다 복사해 vcenters.json 만 바꾸고 **새 프로세스**(재시작)로 소비처를 모두 부른다 —
 *    ok(정상) · empty(관리자가 0개로 저장 — '아는 0') · bad(형식 오류 — 등록부 로더가 곧 옮긴다) · obj(`{}` — 옮겨지지 않는다) · moved(보존본만 남음) · eisdir(읽기 오류).
 *  대조군(ok · empty)은 과하게 붙잡지 않는지 본다.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { stripComments } from './_stripComments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
/** 망을 타지 않는 등록부 — 하나는 꺼짐 · 하나는 엣지(edge-a) 위임. */
const VCS = [
  { id: 'vc-a', name: 'A', host: 'https://vc-a.invalid', username: 'u', password: 'pw-a', enabled: false },
  { id: 'vc-b', name: 'B', host: 'https://vc-b.invalid', username: 'u', password: 'pw-b', collectMode: 'site', remoteAgent: 'edge-a' },
];
const REG_FILE = 'vcenters.json';
const BAD_TEXT = '{"vcenters":[{"id":"vc-a","password":"hunter2';
const putRegistry = (dir, state) => {
  const f = path.join(dir, REG_FILE);
  fs.rmSync(f, { recursive: true, force: true });
  for (const n of fs.readdirSync(dir)) if (n.startsWith(`${REG_FILE}.corrupt.`)) fs.rmSync(path.join(dir, n), { force: true });
  if (state === 'ok') fs.writeFileSync(f, JSON.stringify({ vcenters: VCS }));
  if (state === 'empty') fs.writeFileSync(f, JSON.stringify({ vcenters: [] }));
  if (state === 'bad') fs.writeFileSync(f, BAD_TEXT);
  if (state === 'obj') fs.writeFileSync(f, '{}');
  if (state === 'moved') fs.writeFileSync(`${f}.corrupt.1790000000000`, BAD_TEXT);
  if (state === 'eisdir') fs.mkdirSync(f);
};

/* ═════════ 자식 프로세스(재시작 하나) ═════════ */
if (process.env.VRU_CHILD) {
  const kind = process.env.VRU_CHILD;
  const dir = process.env.CONFIG_DIR;
  const out = {};
  const con = { warn: console.warn, error: console.error, log: console.log };
  const logs = [];
  for (const k of Object.keys(con)) console[k] = (...a) => { logs.push(a.map(String).join(' ')); };
  const at = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = { threw: String(e?.message || e).slice(0, 300), status: e?.status ?? null, code: e?.code ?? null }; } };
  // 가짜 중앙 — 엣지 워커가 무엇을 보내는지 센다(실제 망 없음)
  const hits = [];
  const center = http.createServer((q, s) => { hits.push(q.url.split('?')[0]); q.resume(); s.writeHead(200, { 'content-type': 'application/json' }); s.end('{"ok":true,"jobs":{},"queries":[]}'); });
  await new Promise((r) => center.listen(0, '127.0.0.1', r));
  Object.assign(process.env, { CENTRAL_URL: `http://127.0.0.1:${center.address().port}`, CENTRAL_TOKEN: 'tok-vru', AGENT_NAME: 'edge-a' });

  const CFG = await import('../src/config.js');
  await CFG.secretsReady;
  const why = () => CFG.vcenterRegistryUnknown(CFG.loadVcenterConfig())?.code ?? null;
  const PS = await import('../src/ping/store.js');
  const vcports = () => PS.listTargets().filter((t) => t.source === 'vcport').map((t) => `${t.id}|${t.baselineMs ?? '-'}|${t.enabled}`);
  const VC = await import('../src/vmclone/store.js');
  const GS = await import('../src/security/guestScanScheduler.js');
  const OS = await import('../src/inventory/osScanner.js');
  const HD = await import('../src/vmhygiene/holds.js');
  const JOB = { id: 'job-1', vcenterId: 'vc-a', vmId: 'vm-1', vmName: 'db-01', dest: { type: 'datastore', datastoreName: 'ds-1' }, keep: 3, enabled: true };
  const RAN = 1_700_000_000_000;   // 지난 실행 시각(오래전 — 지금은 다시 돌 때다)

  /* ── 베어메탈 사용률 대상(데모 자식도 부른다) ── */
  const bmPart = async () => {
    const P = await import('../src/bmusage/poller.js');
    const { scopeHostsUnread } = await import('../src/routes/api/bmUsage.js');
    const { WITHHOLD_MAX_MS } = await import('../src/agent/inventoryPush.js');
    const list = [{ name: 'esx-01', vcenterId: 'vc-a' }, { name: 'db-02', vcenterId: 'vc-c' }, { name: 'orphan', vcenterId: '' }];
    const snap = { vcenters: [], hosts: [{ vcenterId: 'vc-c' }] };
    const since = new Map(); const T0 = 1_790_000_000_000;
    const a = await P.withholdUnreadBareMetal(snap, list, null, { now: T0, sinceMap: since });
    const only = await P.withholdUnreadBareMetal(snap, [{ name: 'orphan', vcenterId: '' }], null, { now: T0, sinceMap: new Map() });   // 귀속된 것이 하나도 없어도 같은 규칙
    const b = await P.withholdUnreadBareMetal(snap, list, null, { now: T0 + WITHHOLD_MAX_MS + 1, sinceMap: since });
    const c = await P.withholdUnreadBareMetal({ vcenters: [{ id: 'vc-c', status: 'ok' }], hosts: snap.hosts }, list, [{ id: 'vc-c' }], { now: T0 + WITHHOLD_MAX_MS + 2, sinceMap: since });   // 다시 읽혔다(목록을 받음)
    const cur = await P.currentTargets();
    return { kept: a.bareMetal.map((x) => x.name), reg: a.hostsUnread?.registry ?? null, dropped: a.hostsUnread?.dropped ?? null, byVc: a.hostsUnread?.droppedByVc ?? null,
      onlyKept: only.bareMetal.length, onlyReg: only.hostsUnread?.registry?.held ?? null,
      later: b.bareMetal.length, laterReg: b.hostsUnread?.registry ?? null, clockLeft: since.size, recovered: c.hostsUnread,
      scoped: scopeHostsUnread(a.hostsUnread, new Set(['vc-a'])), hidden: scopeHostsUnread(a.hostsUnread, new Set(['vc-z'])), live: cur.hostsUnread?.registry ?? null };
  };
  if (kind === 'prep') {
    await at('ping', () => {
      const r = PS.setVcPorts([443, 902], CFG.loadVcenterConfig().vcenters.map((v) => ({ id: v.id, name: v.name, host: v.host })));
      const first = PS.listTargets().find((t) => t.source === 'vcport');
      return { ok: r?.ok, edited: PS.updateTarget(first.id, { baselineMs: 250, enabled: false })?.ok, n: vcports().length };
    });
    await at('clone', () => VC.applyDelegatedJobs([JOB], ['vc-a']));
    await at('gscan', () => ({ id: GS.saveGuestScan({ id: 'gscan_1', name: '조사', type: 'login-fails', vcenterId: 'vc-a', os: 'linux', enabled: true }).id }));
    await at('oscan', () => { OS.saveOsScanSettings({ enabled: true }); return { enabled: OS.loadOsScanSettings().enabled }; });
    await at('hold', () => HD.setHold({ vcenterId: 'vc-a', vmId: 'vm-1', vmName: 'db-01', days: 30, reason: 'r' }, { username: 'adm' }));
    await at('ranges', async () => (await import('../src/ipam/rangeStore.js')).saveVcRanges('vc-a', { ranges: ['10.1.1.0/24'] }));
    out.vcports = vcports();
    // 지난 실행 기록을 심는다 — 못 읽은 회차가 그것을 지우거나 옮기지 않는지 본다
    const patch = (name, fn) => { const f = path.join(dir, name); const j = JSON.parse(fs.readFileSync(f, 'utf8')); fn(j); fs.writeFileSync(f, JSON.stringify(j)); };
    patch('os-scan.json', (j) => Object.assign(j, { lastRun: RAN, lastFound: 7, lastToolsCovered: 5, lastSkipped: [{ id: 'vc-b', why: 'site' }] }));
    patch('guest-scans.json', (j) => Object.assign(j[0], { lastRun: RAN, lastFound: 3 }));
  } else if (kind === 'demo') {   // 데모(mock)의 스냅샷은 등록부로 만들지 않는다 — 등록부가 깨져 있어도 붙잡지 않는다
    out.first = why();
    await at('bm', bmPart);
  } else {
    out.first = why();
    const REG = await import('../src/vcenter/registry.js');
    if (kind === 'bad') { REG.loadRegistry(); out.afterMove = { why: why(), kept: fs.readdirSync(dir).filter((n) => n.startsWith(`${REG_FILE}.corrupt.`)).length }; }

    /* ── 값을 지우거나 멈추는 곳 ── */
    out.pingBefore = vcports();
    const MON = await import('../src/ping/monitor.js');
    await at('pingBoot', async () => { await MON.startPingMonitor(); MON.stopPingMonitor(); return vcports(); });
    const express = (await import('express')).default;
    const { pingRouter } = await import('../src/routes/ping.js');
    const { centralRouter } = await import('../src/routes/central.js');
    const { api } = await import('../src/routes/api.js');
    const CW = await import('../src/routes/admin/collectWorkers.js');
    CW._setCollectWorkersKickForTest(() => {});
    const { issueAgentToken } = await import('../src/central/agentTokens.js');
    const tok = issueAgentToken('edge-a').token;
    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.use('/api/central', centralRouter);
    app.use((q, _s, next) => { q.user = { username: 'noainred', role: 'admin', scope: null }; next(); });
    app.use('/api/ping', pingRouter);
    const adm = express.Router(); CW.registerCollectWorkers(adm); app.use('/api/admin', adm);
    app.use('/api', api);
    const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const call = async (method, p, body) => {
      const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method, headers: { 'content-type': 'application/json', 'x-central-token': tok, 'x-agent-name': 'edge-a' }, body: body ? JSON.stringify(body) : undefined });
      let j = null; try { j = await r.json(); } catch { j = null; }
      return { s: r.status, j, retry: r.headers.get('retry-after') };
    };
    await at('pingSync', async () => { const r = await call('POST', '/api/ping/vcport/sync'); return { s: r.s, code: r.j?.code ?? null, mark: r.j?.registryUnreadable ?? null, reason: r.j?.reason ?? '' }; });
    await at('pingPorts', async () => { const r = await call('PUT', '/api/ping/vcport/ports', { ports: [443] }); return { s: r.s, code: r.j?.code ?? null }; });
    out.pingAfter = vcports();
    await at('cloneSync', async () => { const r = await call('GET', '/api/central/vm-clone-sync?agent=edge-a&have=vc-b'); return { s: r.s, reason: r.j?.reason ?? null, vcenters: r.j?.vcenters ?? null, released: r.j?.released ?? null, retry: r.retry }; });
    await at('cloneReport', async () => { const r = await call('POST', '/api/central/vm-clone-report?agent=edge-a', { proto: 1, jobs: [], acks: [] }); return { s: r.s, reason: r.j?.reason ?? null }; });
    await at('gpuGuest', async () => { const r = await call('POST', '/api/central/gpu-guest-data?agent=edge-a', { agent: 'edge-a', hosts: [{ hostId: 'vc-b:host-1', utilPct: 10 }], vms: [] }); return { s: r.s, reason: r.j?.reason ?? null }; });
    await at('holds', async () => { const r = await call('GET', '/api/tools/snapshots/holds'); const h = (r.j?.holds || [])[0]; return { s: r.s, state: h?.state ?? null, why: h?.why ?? null }; });
    await at('workers', async () => { const r = await call('GET', '/api/admin/collect-workers'); const v = r.j?.vcenter; return { s: r.s, unread: v?.registryUnread ?? null, targets: v?.summary?.targets === undefined ? 'undefined' : v.summary.targets }; });
    await at('workerPin', async () => { const r = await call('POST', '/api/admin/collect-workers/vcenter/pin', { id: 'vc-a', worker: null }); return { s: r.s, code: r.j?.code ?? null }; });
    await at('pwTargets', async () => { const r = await (await import('../src/pwrotate/targets.js')).loadTargets('os'); return { ok: !!r }; });
    await at('guestdisk', async () => { const s = (await import('../src/guestdisk/service.js')).knownVcenterIds({ vcenters: [{ id: 'vc-a' }] }); return s ? [...s].sort() : null; });
    await at('osStore', async () => (await import('../src/inventory/osStore.js')).registryVcIds());
    await at('ranges', async () => { const r = (await import('../src/ipam/vcRangeMigrate.js')).runVcRangeMigration(); return { ran: r.ran, done: r.state?.done ?? null, reason: r.reason || '', saved: fs.existsSync(path.join(dir, 'ipam-vcrange-migration.json')) }; });
    await at('ossec', async () => { if (kind === 'ok' || kind === 'empty') return 'skip'; const r = await (await import('../src/ossec/runner.js')).startRun({ trigger: 'schedule' }); return { ok: r.ok, reason: r.reason }; });
    await at('inbox', async () => { const r = (await import('../src/sshaccess/inboxImportCli.js')).knownCorps(); return r.error ? { error: r.error } : { n: r.list.length }; });
    await at('events', async () => (await import('../src/logs/coverage.js')).eventCollectedIds());

    await at('bm', bmPart);   // 베어메탈 사용률 대상

    /* ── 한 주기를 쓴 것으로 적지 않는 곳(OS 조회 · 게스트 조사) ── */
    const osFile = path.join(dir, 'os-scan.json'); const gsFile = path.join(dir, 'guest-scans.json');
    const idOf = (f) => { const s = fs.statSync(f); return `${s.ino}|${s.mtimeMs}`; };
    await at('osScan', async () => {
      const r1 = await OS.runOsScanNow('', { trigger: 'schedule' }); const i1 = idOf(osFile);
      const r2 = await OS.runOsScanNow('', { trigger: 'schedule' }); const i2 = idOf(osFile);
      const s = OS.loadOsScanSettings();
      return { ok: r1.ok, reason: r1.reason, again: r2.reason === r1.reason, rewrote: i1 !== i2, lastRun: s.lastRun, lastErr: s.lastErr, rest: [s.enabled, s.lastFound, s.lastToolsCovered, s.lastSkipped] };
    });
    await at('gscan', async () => {
      await GS.runGuestScanNow('gscan_1', { trigger: 'schedule' }); const i1 = idOf(gsFile);
      await GS.runGuestScanNow('gscan_1', { trigger: 'schedule' }); const i2 = idOf(gsFile);
      const j = GS.listGuestScans().find((x) => x.id === 'gscan_1');
      return { rewrote: i1 !== i2, lastRun: j.lastRun, lastErr: j.lastErr, lastFound: j.lastFound };
    });

    /* ── 엣지 워커가 알리는 사유 ── */
    await at('clonePush', async () => (await import('../src/agent/vmCloneWorker.js')).buildReport().jobs.map((j) => j.problem ?? null));
    await at('pingWorker', async () => { const W = await import('../src/agent/pingWorker.js'); await W.runPingWorkerOnce(); const s = W.pingWorkerStatus(); return { ok: s.last?.ok ?? s.ok ?? null, text: JSON.stringify(s) }; });
    await at('logWorker', async () => { const W = await import('../src/agent/logQueryWorker.js'); await W.runLogQueryWorkerOnce(); const s = W.logQueryWorkerStatus(); return { ok: s.last?.ok ?? s.ok ?? null, text: JSON.stringify(s) }; });
    out.polled = hits.filter((u) => /ping-jobs|log-queries/.test(u));
    await at('fleet', async () => { const n0 = hits.length; const F = await import('../src/agent/fleetPush.js'); const r = await F.pushFleetNow(); return { ok: r.ok, skipped: !!r.skipped, mark: r.vcRegistryUnreadable ?? null, reason: r.reason ?? '', sent: hits.length - n0, last: F.fleetPushStatus().vcRegistryUnreadable ?? F.fleetPushStatus().last?.vcRegistryUnreadable ?? null }; });

    /* ── 주 수집기(빈 목록으로 돌되 사유를 남긴다) · 되돌린 뒤 ── */
    const { store, storeStatus } = await import('../src/store.js');
    await at('store', async () => { await store.refresh({ scheduled: true }); const s = storeStatus(); return { registered: s.registered, lastError: s.lastError }; });
    const NSX = await import('../src/nsx/registry.js');
    await at('marks', () => {
      fs.writeFileSync(path.join(dir, 'nsx.json'), '{"managers":[{"id":"n1"');
      NSX.loadRegistry();
      const before = { vc: REG.registryLoadError()?.reason ? true : false, nsx: !!NSX.registryLoadError() };
      fs.writeFileSync(path.join(dir, 'nsx.json'), JSON.stringify({ managers: [{ id: 'n1', name: 'N', host: 'https://n1.invalid' }] }));
      putRegistryKeepCopies(dir);
      return { before, n: REG.loadRegistry().length, vc: REG.registryLoadError(), nsxN: NSX.loadRegistry().length, nsx: NSX.registryLoadError(), why: why() };
    });
    await at('storeAfter', async () => { await store.refresh({ scheduled: true }); const s = storeStatus(); return { registered: s.registered, lastError: s.lastError }; });
    srv.close(); srv.closeAllConnections?.();
  }
  center.close(); center.closeAllConnections?.();
  for (const k of Object.keys(con)) console[k] = con[k];
  out.leak = logs.concat(JSON.stringify(out)).some((l) => /hunter2/.test(l));
  process.stdout.write(`\nVRU=${JSON.stringify(out)}\n`);
  process.exit(0);
}
/** 사람이 보존본을 남겨 둔 채 등록부를 되돌린다(고친 내용으로). */
function putRegistryKeepCopies(dir) {
  const f = path.join(dir, REG_FILE);
  fs.rmSync(f, { recursive: true, force: true });
  fs.writeFileSync(f, JSON.stringify({ vcenters: VCS }));
}

/* ═════════ 부모 — 상태마다 재시작 하나 ═════════ */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'vru-'));
Object.assign(process.env, { CONFIG_DIR: path.join(TMP, 'unit'), DATA_SOURCE: 'live', AUTH_ENABLED: 'false' });
fs.mkdirSync(process.env.CONFIG_DIR);
const child = (kind, dir) => new Promise((resolve, reject) => {
  const env = { ...process.env, VRU_CHILD: kind, CONFIG_DIR: dir, DATA_DIR: dir, DB_DIR: dir, ...(kind === 'demo' ? { DATA_SOURCE: 'mock' } : {}) };
  for (const k of ['NODE_TEST_CONTEXT', 'CENTRAL_URL', 'CENTRAL_TOKEN', 'VCENTERS_EXAMPLE_FALLBACK', 'SECRETS_KEY']) delete env[k];
  const p = spawn(process.execPath, ['--no-warnings', '--experimental-sqlite', fileURLToPath(import.meta.url)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let so = ''; let se = '';
  p.stdout.on('data', (d) => { so += d; }); p.stderr.on('data', (d) => { se += d; });
  p.on('close', (code) => { const m = /VRU=(\{.*\})/.exec(so); if (m) resolve(JSON.parse(m[1])); else reject(new Error(`${kind}: 자식이 결과를 내지 못했다(코드 ${code}) ${se.slice(-600)}`)); });
});
const base = path.join(TMP, 'base'); fs.mkdirSync(base); putRegistry(base, 'ok');
const PREP = await child('prep', base);
const STATES = ['ok', 'empty', 'bad', 'obj', 'moved', 'eisdir'];
const UNREAD = ['bad', 'obj', 'moved', 'eisdir'];
const R = {};
{
  const queue = [...STATES, 'demo'].map((s) => { const d = path.join(TMP, s); fs.cpSync(base, d, { recursive: true }); putRegistry(d, s === 'demo' ? 'bad' : s); return [s, d]; });
  const lane = async () => { for (let x = queue.shift(); x; x = queue.shift()) R[x[0]] = await child(x[0], x[1]); };
  await Promise.all([lane(), lane(), lane()]);
}
const each = (states, fn) => { for (const s of states) fn(R[s], s); };
const CFG = await import('../src/config.js');

test('준비 — 정상 등록부로 만든 자료가 있다(시험이 빈 자료를 보고 통과하지 않게) · 시험 하나도 던지지 않는다', () => {
  assert.deepEqual([PREP.ping, PREP.gscan, PREP.oscan, PREP.hold?.ok, PREP.ranges?.ok, PREP.clone?.added], [{ ok: true, edited: true, n: 4 }, { id: 'gscan_1' }, { enabled: true }, true, true, 1], JSON.stringify(PREP));
  assert.equal(PREP.vcports.filter((x) => x.endsWith('|250|false')).length, 1);
  each(STATES, (r, s) => {
    assert.deepEqual(r.pingBefore, PREP.vcports, `${s}: 준비한 대상이 그대로 있다`);
    const threw = Object.entries(r).filter(([k, v]) => v && typeof v === 'object' && v.threw && !(k === 'pwTargets' && UNREAD.includes(s)));
    assert.deepEqual(threw, [], `${s}: 던진 항목`);
    assert.equal(r.leak, false, `${s}: 등록부의 조각(비밀번호)이 응답 · 콘솔에 나왔다`);
  });
});

/* ── 공용 판정 ─────────────────────────────────────────────────────────────────────────── */
test('공용 판정 — 등록부 상태 표', () => {
  const dir = process.env.CONFIG_DIR; const f = path.join(dir, REG_FILE);
  const judge = () => { const w = console.error; console.error = () => {}; try { return CFG.vcenterRegistryUnknown(CFG.loadVcenterConfig()); } finally { console.error = w; } };
  const fresh = () => CFG.noteVcenterConfigText(f, null);   // 재시작 흉내 — 마지막으로 읽은 원문을 버린다
  const codeIn = (state) => { putRegistry(dir, state); fresh(); return judge()?.code ?? null; };
  assert.equal(codeIn('none'), null, '처음 설치(파일도 보존본도 없음)는 아는 0개');
  assert.equal(codeIn('ok'), null);
  assert.equal(codeIn('empty'), null, '관리자가 0개로 저장한 것은 아는 0개');
  assert.equal(codeIn('bad'), 'parse-error');
  assert.equal(codeIn('obj'), 'parse-error', 'vcenters 배열이 없다');
  assert.equal(codeIn('moved'), 'corrupt-only');
  assert.equal(codeIn('eisdir'), 'read-error');
  assert.deepEqual(judge(), { code: 'read-error', sysCode: 'EISDIR', text: '읽기 오류 EISDIR', fix: '파일 권한 · 소유자 · 디스크를 확인하세요' });
  // 읽기 오류여도 마지막으로 읽은 목록이 있으면 그 목록을 쓴다(모름이 아니다)
  putRegistry(dir, 'ok'); assert.equal(CFG.loadVcenterConfig().vcenters.length, 2);
  fs.rmSync(f); fs.mkdirSync(f);
  { const w = console.error; console.error = () => {}; const c = CFG.loadVcenterConfig(); console.error = w; assert.deepEqual([c.vcenters.length, c.readError, CFG.vcenterRegistryUnknown(c)], [2, 'EISDIR', null]); }
  // 보존본이 남아 있어도 관리자가 새로 저장했으면 그 목록이 등록부다(v2.612 규약)
  putRegistry(dir, 'moved'); fs.writeFileSync(f, JSON.stringify({ vcenters: VCS.slice(0, 1) }));
  assert.equal(judge(), null);
  // 옛 자리(앱 폴더)의 목록이 대신 답함: 지금 등록부가 정말 없으면 그 목록이 등록부고, 손상 · 보존본만 남음이면 모른다
  const legacy = { file: '/opt/app/config/vcenters.json', vcenters: VCS };
  putRegistry(dir, 'none'); assert.equal(CFG.vcenterRegistryUnknown(legacy), null);
  putRegistry(dir, 'bad'); assert.equal(CFG.vcenterRegistryUnknown(legacy)?.code, 'parse-error');
  putRegistry(dir, 'moved'); assert.equal(CFG.vcenterRegistryUnknown(legacy)?.code, 'corrupt-only');
  // file 칸이 없는 목록(다른 곳에서 만든 것)은 지금 파일의 상태로 판정하지 않는다 · 결과 자체가 없으면 파일로 판정
  assert.equal(CFG.vcenterRegistryUnknown({ vcenters: VCS }), null);
  assert.equal(CFG.vcenterRegistryUnknown({ vcenters: [], readError: 'EIO' })?.code, 'read-error');
  assert.equal(CFG.vcenterRegistryUnknown(null)?.code, 'corrupt-only');
  // 글은 콘솔 · 화면에 그대로 실린다 — 까닭과 할 일이 있고 'undefined' · 파일 조각 · 절대 경로가 없다
  for (const s of ['bad', 'obj', 'moved', 'eisdir']) {
    putRegistry(dir, s); fresh();
    const w = judge();
    assert.ok(w.text && w.fix, s);
    assert.doesNotMatch(`${w.text}${w.fix}`, /undefined|hunter2|\/tmp|`/, s);
  }
  putRegistry(dir, 'none'); fresh();
});

test('재시작 — 상태마다 판정이 맞고, 등록부 로더가 손상 파일을 옮긴 뒤에도 "읽지 못함" 그대로다', () => {
  assert.deepEqual(STATES.map((s) => R[s].first), [null, null, 'parse-error', 'parse-error', 'corrupt-only', 'read-error']);
  assert.deepEqual(R.bad.afterMove, { why: 'corrupt-only', kept: 1 });
});

/* ── 지우거나 멈추던 곳 ─────────────────────────────────────────────────────────────────── */
test('응답속도 점검 — 등록부를 못 읽은 채 재시작해도 vCenter 포트 대상(고친 기준값 · 끔)을 지우지 않는다 · 사람이 누른 맞춤은 503', () => {
  each(UNREAD, (r, s) => {
    assert.deepEqual(r.pingBoot, PREP.vcports, `${s}: 기동이 대상을 지웠다`);
    assert.deepEqual(r.pingAfter, PREP.vcports, `${s}: 거절된 요청이 대상을 바꿨다`);
    assert.equal(r.pingSync.s, 503, `${s} ${JSON.stringify(r.pingSync)}`);
    assert.equal(r.pingPorts.s, 503, s);
    assert.equal(r.pingSync.code, 'registry-unreadable');
    assert.equal(r.pingSync.mark, true);
    assert.match(r.pingSync.reason, /vCenter 등록부/);
    assert.doesNotMatch(r.pingSync.reason, /undefined|null/);
  });
  assert.deepEqual(R.empty.pingBoot, [], '정말 0개면 대상도 없다');
  assert.equal(R.ok.pingBoot.length, 4);
  each(['ok', 'empty'], (r, s) => assert.deepEqual([r.pingSync.s, r.pingPorts.s], [200, 200], s));
});

test('VM 백업 위임 — 중앙이 등록부를 못 읽으면 "담당 0곳" 이 아니라 503(엣지는 위임 잡을 그대로 둔다)', () => {
  each(UNREAD, (r, s) => {
    assert.deepEqual([r.cloneSync.s, r.cloneSync.reason, r.cloneSync.retry], [503, 'registryUnreadable', '60'], s);
    assert.deepEqual([r.cloneReport.s, r.cloneReport.reason], [503, 'registryUnreadable'], s);
  });
  assert.equal(R.ok.cloneSync.s, 200);
  assert.deepEqual(R.ok.cloneSync.vcenters, ['vc-b'], '정상이면 담당 vCenter 를 알려 준다');
  assert.equal(R.empty.cloneSync.s, 200, '정말 0개면 담당도 0곳');
  assert.equal(R.ok.cloneReport.s, 200);
});

test('GPU 게스트 수신 · 비밀번호 교체 대상 — 503(빈 목록 · 조용한 버림이 아니다)', () => {
  each(UNREAD, (r, s) => {
    assert.deepEqual([r.gpuGuest.s, r.gpuGuest.reason], [503, 'registryUnreadable'], s);
    assert.deepEqual([r.pwTargets.status, r.pwTargets.code], [503, 'registryUnreadable'], `${s} ${JSON.stringify(r.pwTargets)}`);
  });
  each(['ok', 'empty'], (r, s) => { assert.equal(r.gpuGuest.s, 200, s); assert.deepEqual(r.pwTargets, { ok: true }, s); });
});

test('정리 판정 · 상태 화면 — 모르면 null(지우지 않는다 · "등록에서 빠짐" 이라 말하지 않는다)', () => {
  each(UNREAD, (r, s) => {
    assert.equal(r.guestdisk, null, s);
    assert.equal(r.osStore, null, s);
    assert.equal(r.events, null, s);
    assert.equal(r.holds.s, 200);
    assert.notEqual(r.holds.why, 'vc-removed', `${s}: 스냅샷 보류를 "vCenter 등록 삭제" 로 단정했다`);
    assert.equal(r.workers.unread, true, s);
    assert.equal(r.workers.targets, null, `${s}: 수집 작업자 화면이 vCenter 0 이라 말한다`);
    assert.deepEqual([r.workerPin.s, r.workerPin.code], [503, 'registryUnreadable'], s);
    assert.match(r.inbox.error, /^vCenter 등록부를 읽지 못했습니다\((읽기 오류 EISDIR|EISDIR|형식 오류|손상되어 보존본만 남음)\)/, s);
  });
  assert.deepEqual(R.empty.osStore, []);
  assert.deepEqual(R.empty.events, []);
  assert.deepEqual(R.ok.osStore, ['vc-a', 'vc-b']);
  assert.deepEqual(R.ok.guestdisk, ['vc-a', 'vc-b']);
  assert.deepEqual([R.empty.holds.state, R.empty.holds.why], ['gone', 'vc-removed'], '정말 빠졌으면 말한다');
  assert.deepEqual([R.empty.workers.unread, R.empty.workers.targets, R.ok.workers.targets], [false, 0, 2]);
  assert.deepEqual([R.empty.inbox, R.ok.inbox], [{ n: 0 }, { n: 2 }]);
});

test('vCenter 별 스캔 대역 옮기기 — 못 읽은 회차는 끝난 것으로 적지 않는다(되돌리면 다음 실행에서 다시)', () => {
  each(UNREAD, (r, s) => {
    assert.deepEqual([r.ranges.ran, r.ranges.done, r.ranges.saved], [false, null, false], `${s} ${JSON.stringify(r.ranges)}`);
    assert.match(r.ranges.reason, /vCenter 등록부를 읽지 못해/);
  });
  each(['ok', 'empty'], (r, s) => assert.deepEqual([r.ranges.ran, r.ranges.done, r.ranges.saved], [true, true, true], s));
});

test('서버 보안 점검 회차 — 등록부를 못 읽으면 시작하지 않는다(대상 0 인 주기 회차가 그 주 슬롯을 쓰지 않게)', () => {
  each(UNREAD, (r, s) => assert.deepEqual(r.ossec, { ok: false, reason: 'registry-unreadable' }, s));
});

/* ── 베어메탈 사용률 ─────────────────────────────────────────────────────────────────────── */
test('베어메탈 사용률 — 등록부를 못 읽으면 스냅샷에 호스트가 있는 vCenter 로 귀속된 것만 남긴다 · 시한 뒤에는 다시 수집 · 사유를 싣는다', () => {
  const TEXT = { bad: '손상되어 보존본만 남음', obj: '형식 오류', moved: '손상되어 보존본만 남음', eisdir: '읽기 오류 EISDIR' };
  each(UNREAD, (r, s) => {
    assert.deepEqual(r.bm.kept, ['db-02'], `${s}: ESXi 를 받치는 iDRAC 이 대상에 들었다`);
    assert.deepEqual(r.bm.reg, { text: TEXT[s], held: true }, s);
    assert.equal(r.bm.dropped, 2);
    assert.deepEqual(r.bm.byVc, { 'vc-a': 1, '': 1 });
    assert.deepEqual([r.bm.onlyKept, r.bm.onlyReg], [0, true], `${s}: 귀속된 것이 하나도 없어도 붙잡는다`);
    assert.deepEqual([r.bm.later, r.bm.laterReg], [3, { text: TEXT[s], held: false }], `${s}: 보류에는 시한이 있다`);
    assert.deepEqual([r.bm.recovered, r.bm.clockLeft], [null, 0], `${s}: 다시 읽히면 시계를 지운다`);
    assert.deepEqual([r.bm.scoped.dropped, r.bm.scoped.registry?.text, r.bm.scoped.vcenters], [1, TEXT[s], ['vc-a']], s);
    assert.equal(r.bm.hidden, null, '범위에 뺀 것이 없는 계정에는 말하지 않는다');
    assert.equal(r.bm.live?.text, TEXT[s], `${s}: 실제 대상 계산(currentTargets)도 이 판정을 거친다`);
  });
  assert.deepEqual([R.empty.bm.kept.length, R.empty.bm.reg, R.empty.bm.live], [3, null, null], '정말 0개면 붙잡지 않는다');
  assert.deepEqual([R.demo.first, R.demo.bm.threw, R.demo.bm.reg, R.demo.bm.onlyKept, R.demo.bm.live], ['parse-error', undefined, null, 1, null], '데모는 등록부가 깨져 있어도 붙잡지 않는다');
});

/* ── 한 주기를 쓴 것으로 적지 않는 곳 ─────────────────────────────────────────────────────── */
test('실제 OS 조회 · 게스트 조사 — 못 읽은 회차는 실행한 것으로 적지 않는다(되돌리면 다음 틱에 돈다) · 같은 사유를 틱마다 다시 쓰지 않는다', () => {
  each(UNREAD, (r, s) => {
    assert.equal(r.osScan.ok, false);
    assert.equal(r.osScan.lastRun, 1_700_000_000_000, `${s}: 마지막 실행 시각을 옮겼다(한 주기를 쉰다) · 지웠다`);
    assert.deepEqual(r.osScan.rest, [true, 7, 5, [{ id: 'vc-b', why: 'site' }]], `${s}: 지난 실행 기록 · 설정을 지웠다`);
    assert.match(r.osScan.lastErr, /^vCenter 등록부\(vcenters\.json\)를 읽지 못해\(/);
    assert.equal(r.osScan.reason, r.osScan.lastErr);
    assert.deepEqual([r.osScan.again, r.osScan.rewrote], [true, false], `${s}: 같은 사유를 틱(1분)마다 다시 쓴다`);
    assert.deepEqual([r.gscan.lastRun, r.gscan.lastFound], [1_700_000_000_000, 3], `${s}: 마지막 실행 기록을 옮겼다`);
    assert.match(r.gscan.lastErr, /^vCenter 등록부\(vcenters\.json\)를 읽지 못해\(/);
    assert.equal(r.gscan.rewrote, false, s);
    assert.doesNotMatch(`${r.osScan.lastErr}${r.gscan.lastErr}`, /undefined|설정 없음/);
  });
  assert.ok(R.empty.osScan.lastRun > 1_700_000_000_000, '정말 0개면 예전처럼 한 번 돈 것이다');
  assert.equal(R.empty.osScan.lastErr, 'live vCenter 설정 없음');
  assert.equal(R.empty.gscan.lastErr, 'vCenter 설정 없음(live 필요)');
});

/* ── 엣지가 중앙 · 사람에게 알리는 사유 ───────────────────────────────────────────────────── */
test('엣지 워커 — "등록 없음" · "직접 수집하는 vCenter 가 아님" 이라는 틀린 사유를 알리지 않는다', () => {
  each(UNREAD, (r, s) => {
    assert.match(r.clonePush[0], /^이 엣지의 vCenter 등록부\(vcenters\.json\)를 읽지 못했습니다\(/, s);
    assert.ok(r.clonePush[0].length <= 200, '중앙은 사유를 200자에서 자른다');
    for (const w of [r.pingWorker, r.logWorker]) {
      assert.equal(w.ok, false, `${s}: 정상(0건)으로 알렸다 ${w.text}`);
      assert.match(w.text, /등록부\(vcenters\.json\)를 읽지 못했습니다/);
      assert.doesNotMatch(w.text, /등록된 vCenter 가 없습니다/);
    }
    assert.deepEqual(r.polled, [], `${s}: 물어볼 vCenter 를 모르는데 중앙에 물었다`);
    assert.deepEqual([r.fleet.ok, r.fleet.skipped, r.fleet.mark, r.fleet.sent], [false, true, true, 0], `${s}: ${JSON.stringify(r.fleet)}`);
    assert.match(r.fleet.reason, /등록부\(vcenters\.json\)를 읽지 못해/);
    assert.doesNotMatch(r.fleet.reason, /undefined/);
  });
  assert.match(R.empty.clonePush[0], /직접 수집하는 vCenter 가 아닙니다/, '정말 등록이 없으면 예전 안내');
  each(['empty'], (r) => { assert.equal(r.pingWorker.ok, true); assert.match(r.pingWorker.text, /등록된 vCenter 가 없습니다/); assert.equal(r.logWorker.ok, true); });
  assert.equal(R.empty.fleet.mark, null);
});

/* ── 주 수집기 · 되돌린 뒤 ─────────────────────────────────────────────────────────────── */
test('주 수집기 — 못 읽은 사유를 상태에 남긴다("등록된 vCenter 가 없다" 로만 보이지 않게) · 되돌리면 지운다', () => {
  each(UNREAD, (r, s) => {
    assert.equal(r.store.registered, 0);
    assert.match(String(r.store.lastError), /^vCenter 등록부\(vcenters\.json\)를 읽지 못해\(.+등록된 vCenter 가 없는 것이 아닙니다/, `${s}: ${r.store.lastError}`);
    assert.deepEqual(r.storeAfter, { registered: 2, lastError: null }, `${s}: 되돌린 뒤`);
  });
  assert.deepEqual([R.empty.store, R.ok.store], [{ registered: 0, lastError: null }, { registered: 2, lastError: null }]);
});

test('등록부 손상 표지 — 사람이 파일을 되돌리면(보존본이 남아 있어도) 내린다 · vCenter · NSX', () => {
  each(UNREAD.filter((s) => s !== 'obj' && s !== 'eisdir'), (r, s) => {
    assert.deepEqual(r.marks.before, { vc: true, nsx: true }, `${s}: 되돌리기 전에는 표지가 있다`);
    assert.deepEqual([r.marks.n, r.marks.vc, r.marks.nsxN, r.marks.nsx, r.marks.why], [2, null, 1, null, null], `${s}: ${JSON.stringify(r.marks)}`);
  });
});

/* ── 사용처 표 ─────────────────────────────────────────────────────────────────────────── */
/**
 * loadVcenterConfig() 를 쓰면서 공용 판정을 쓰지 않는 파일 — 왜 안 써도 되는지. 새 사용처는 여기 넣기 전에 묻는다:
 *   등록부를 못 읽어 빈 목록이 왔을 때 **저장된 것을 지우거나 · 도는 것을 멈추거나 · 한 주기를 썼다고 적거나 · '등록이 없다' 고 알리는가?** 하나라도 그렇다면 공용 판정을 쓴다.
 */
const LOOKUP = 'vCenter 하나를 찾는다 — 못 찾으면 그 요청만 거절 · 안내(지우거나 멈추지 않는다)';
const PICK = '이번 회차의 수집 대상을 고른다 — 0개면 그 회차에 할 일이 없을 뿐이다(저장된 것은 그대로)';
const SHOW = '화면에 붙일 이름 · 방식 · 담당을 읽는다 — 없으면 붙이지 않는다';
const OWN = '이미 스스로 "모름" 을 가른다';
const NO_JUDGE = {
  'bareos/rehearsal.js': LOOKUP, 'bmusage/edgeCorps.js': SHOW, 'curuser/poller.js': PICK, 'gpu/poller.js': PICK,
  'guest/accountService.js': LOOKUP, 'guest/acctManual.js': LOOKUP, 'guestdisk/poller.js': LOOKUP, 'health/network.js': PICK,
  'ipam/scanDatacenterSource.js': `${OWN}(등록부 로더의 표지 — 저장 배정 읽기 전용)`,
  'logs/poller.js': `${PICK} · 커서 정리는 아는 vCenter 가 하나라도 있을 때만`,
  'ossec/acctGate.js': LOOKUP, 'periodic/backupService.js': `${OWN}(비면 이력을 싣지 않는다)`,
  'provision/jobs.js': LOOKUP, 'provision/placement.js': LOOKUP, 'pwrotate/exec.js': LOOKUP,
  'routes/admin/centralIpam.js': LOOKUP, 'routes/admin/collectorsDc.js': LOOKUP, 'routes/admin/gpuGuest.js': LOOKUP,
  'routes/admin/opsSettings.js': `${OWN}(osStore.registryVcIds 가 null)`, 'routes/admin/statusTools.js': LOOKUP, 'routes/admin/vcenters.js': SHOW,
  'routes/api/checksLogs.js': SHOW, 'routes/api/hardwareGpu.js': SHOW, 'routes/api/ipamExport.js': LOOKUP, 'routes/api/svcInventory.js': `${OWN}(비면 null)`,
  'routes/api/toolsCapacity.js': LOOKUP, 'routes/api/toolsInfo.js': LOOKUP, 'routes/api/vcInfo.js': SHOW, 'routes/api/vmMetrics.js': LOOKUP,
  'search/deepSearch.js': PICK, 'vcenter/dsBrowse.js': LOOKUP, 'vcenter/orphanScan.js': LOOKUP, 'vcenter/vmExport.js': LOOKUP,
  'veeam/snapCollector.js': PICK, 'vmclone/jobState.js': LOOKUP, 'vmclone/opDispatch.js': LOOKUP, 'vmclone/runner.js': LOOKUP,
  'vmclone/scheduler.js': `${LOOKUP} · 엣지 위임 목록이 비면 실행기가 로그인 전에 다시 본다`, 'vmclone/vsOps.js': LOOKUP, 'vmseries/poller.js': PICK,
};
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const FILES = walk(SRC).map((f) => [path.relative(SRC, f).split(path.sep).join('/'), stripComments(fs.readFileSync(f, 'utf8'))]);

test('사용처 표 — 등록부 목록을 읽는 파일은 공용 판정을 쓰거나 이 표에 사유가 있다(표에 남은 낡은 줄도 잡는다)', () => {
  const users = FILES.filter(([rel, body]) => rel !== 'config.js' && /\bloadVcenterConfig\(\)/.test(body));
  assert.ok(users.length >= 50, `사용처 ${users.length}곳 — 찾는 식이 낡았다`);
  const judged = users.filter(([, b]) => /\bvcenterRegistryUnknown\(/.test(b)).map(([r]) => r);
  const rest = users.map(([r]) => r).filter((r) => !judged.includes(r));
  assert.deepEqual(rest.filter((r) => !NO_JUDGE[r]), [], '공용 판정도 사유도 없는 새 사용처');
  assert.deepEqual(Object.keys(NO_JUDGE).filter((r) => !rest.includes(r)), [], '표의 낡은 줄(파일이 없어졌거나 공용 판정을 쓴다)');
  for (const must of ['ping/monitor.js', 'routes/ping.js', 'routes/central.js', 'routes/central/opsRoutes.js', 'pwrotate/targets.js', 'guestdisk/service.js', 'inventory/osStore.js', 'inventory/osScanner.js',
    'security/guestScanScheduler.js', 'agent/fleetPush.js', 'agent/vmCloneWorker.js', 'agent/pingWorker.js', 'agent/logQueryWorker.js', 'logs/coverage.js', 'bmusage/poller.js', 'ipam/vcRangeMigrate.js',
    'ossec/runner.js', 'routes/api/vcTools.js', 'routes/admin/collectWorkers.js', 'sshaccess/inboxImportCli.js', 'store.js']) assert.ok(judged.includes(must), `${must}: 공용 판정을 쓰지 않는다`);
});

test('판정 사본 금지 — vcenters.json 의 유무 · 보존본으로 "못 읽음" 을 가르는 식은 config.js 와 등록부 로더에만 있다', () => {
  const bad = FILES.filter(([rel]) => !['config.js', 'vcenter/registry.js'].includes(rel)).filter(([, b]) => (
    /fileMissing\([^)]*vcenters\.json/.test(b) || /corruptOnlyReason\([^)]*vcenters\.json/.test(b) || /existsSync\([^)]*vcenters\.json/.test(b)
  )).map(([r]) => r);
  assert.deepEqual(bad, []);
  // 읽기 오류만 보는 식(readError && !file)은 주 수집기 하나 — 손상이면 일부러 빈 목록으로 돈다(건너뛰면 엣지가 옛 스냅샷을 계속 밀고 중앙은 그것을 방금 받은 값으로 센다)
  const half = FILES.filter(([rel]) => rel !== 'config.js').filter(([, b]) => /readError\s*&&\s*!\w+\??\.file\b/.test(b)).map(([r]) => r);
  assert.deepEqual(half, ['store.js']);
});

after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* 정리 실패는 시험 결과가 아니다 */ } });
