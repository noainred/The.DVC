/**
 * routes/api/focusMonBench.js — 서버 집중 모니터링 ‘디스크 속도 측정’ API(설계 docs/design/focus-mon/disk-bench/README.md). 경로 첫 세그먼트 `focus-mon` = 도구 키(toolAccess 집행).
 *
 *  · 조회 = admin + 전체 범위 · 실행 · 확인 · 중단 · 지우기 = 조회 · 쓰기 모두 전체 범위 + 데모 차단 + 그룹별 쓰기 권한 + 감사 · 자동 설치 = 디스크 점검 설치와 같은 문(설정 소유자 등급 + 본인 OTP).
 *  · 요청 본문으로 주소 · 디스크 · 경로를 받지 않는다 — 대상은 등록부에서, 쓰기 자리는 대상 서버의 root 소유 설정 파일에서만.
 *  · 쓰기 포함 측정은 사람이 적은 글자를 서버도 확인한다(화면만 막지 않는다).
 */
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { requireRole, requirePerm } from '../../auth/auth.js';
import { logAudit } from '../../audit.js';
import { fullScopeOnlyWith, fullReadWriteScopeOnlyWith, requireSettingsOwner } from '../admin/shared.js';
import { isDemoGuest, demoAccountView } from '../../auth/demoGuest.js';
import { summarizeRegistryError, unreadableNote } from '../../util/registryCore.js';
import { csvLine, CSV_BOM } from '../../util/csv.js';
import * as registry from '../../focusmon/registry.js';
import { allTargets, isMockMode, focusKeys } from '../../focusmon/service.js';
import { wakeEdge } from '../../central/focusMonEdge.js';
import { getDatacenterAssign } from '../../datacenter/store.js';
import * as db from '../../focusmon/db.js';
import * as B from '../../focusmon/bench/service.js';
import { installScript, programSha, wrapperSha, WRAPPER_PATH, PROGRAM_PATH, CONF_PATH, SUDOERS_PATH, sudoersLines, CONF_DEFAULT } from '../../focusmon/bench/bundle.js';
import { isFinal } from '../../focusmon/bench/parse.js';
import { corpResolver } from '../../focusmon/audit/corp.js';
import { credOfTarget } from '../../focusmon/audit/service.js';
import { credSnapshot } from '../../focusmon/audit/installCred.js';
import { aclGate, machineFor } from './focusMonAcl.js';
import { reauth } from './reauth.js';

const gunzipAsync = promisify(zlib.gunzip);
const adminOnly = requireRole('admin');
const fullScopeOnly = fullScopeOnlyWith('서버 집중 모니터링은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다 — 전 법인 서버의 주소 · 디스크 구성이 들어갑니다.');
const fullRwOnly = fullReadWriteScopeOnlyWith('디스크 속도 측정 실행은 조회 · 쓰기 모두 전체 범위인 계정만 할 수 있습니다.');
const demoBlockWrite = (req, res, next) => (isDemoGuest(req.user) ? res.status(403).json({ ok: false, error: 'forbidden', reason: '데모 계정은 디스크 속도 측정을 실행할 수 없습니다.' }) : next());
const installGate = [adminOnly, requireSettingsOwner, fullRwOnly, demoBlockWrite, reauth];
/** 어림 시간(초) — 디스크마다 빠르게 · 표준 · 쓰기 자리마다 더(화면의 '예상 시간' · 디스크가 느리면 더 걸린다). */
const EST = Object.freeze({ quick: 16, read: 50, write: 90 });

function registryUnreadable(res) {
  const e = registry.registryLoadError();
  if (!e) return false;
  res.status(503).json({ ok: false, reason: 'registryUnreadable', detail: `서버 집중 모니터링 등록부(focusmon-targets.json)를 읽지 못했습니다(${summarizeRegistryError(e)?.text || '손상'}) — ${unreadableNote(e, { file: 'focusmon-targets.json' })}` });
  return true;
}
const visibleTargets = (req) => { const all = allTargets(); return isDemoGuest(req.user) ? all.filter((t) => t.demo) : all; };
const targetOf = (req) => visibleTargets(req).find((t) => t.id === String(req.params.id)) || null;
const bodyOf = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
const idsOf = (b, max) => [...new Set((Array.isArray(b.ids) ? b.ids.slice(0, 500) : []).map(String).filter((x) => /^fm-[a-z0-9-]{4,40}$/.test(x)))].slice(0, max + 1);
const corpVcsOf = (t, cr, assign) => { const id = cr.of(t)?.id; return id ? Object.entries(assign || {}).filter(([, dc]) => String(dc) === String(id)).map(([vc]) => vc) : []; };

/** 회차 → 화면용. peer = 같은 모델 대비(끝까지 잰 회차만). */
function runView(r, peer) {
  if (!r) return null;
  const s = r.summary || {}; const final = isFinal(r.outcome);
  return { id: r.id, at: r.at, ended: r.ended, node: r.node, by: r.by, profile: r.profile, outcome: r.outcome, final, tool: r.tool || null, toolVer: s.toolVer || null, busy: s.busy ?? null, wsize: s.wsize ?? null, best: s.best || null, failed: s.failed || 0, clean: s.clean ?? null, alive: s.alive === true, cutDisks: s.cutDisks || 0, after: s.after || null, badDirs: (s.wdirs || []).filter((w) => !w.disk && w.state !== 'ok').map((w) => ({ dir: w.dir, state: w.state })), stopArg: s.stopArg || '',
    disks: (s.disks || []).map((d) => ({ ...d, peer: final && peer ? peer(d, r.tool) : null })) };
}
function rowOf(t, cr, c, peer) {
  const r = B.readinessOf(t.id); const slow = (c?.final ? runView(c.final, peer).disks : []).filter((d) => d.peer?.low).map((d) => ({ dev: d.dev, pct: d.peer.pct, seq: d.seq }));
  const slim = (v) => { const x = runView(v, null); return x ? { ...x, disks: undefined } : null; };
  return { id: t.id, name: t.name, host: t.host, username: t.username || '', agent: t.agent || '', group: t.group || '', demo: !!t.demo, corp: cr.of(t),
    ready: r?.at ? { at: r.at, state: r.state, reason: r.reason || '', info: r.info || null } : null, lastTry: r?.lastTry || null, lastError: r?.lastError || null, lastClean: r?.lastClean || null, lastInstall: r?.lastInstall || null,
    nextAt: r?.lastExecAt && r.lastExecAt + B.RUN_GAP_MS > Date.now() ? r.lastExecAt + B.RUN_GAP_MS : null, job: B.jobOf(t.id), final: slim(c?.final), last: slim(c?.last), slow };
}

export function registerFocusMonBench(api) {
/** 탭 전체 — 서버 행 · 한도 · 놓이는 파일. */
api.get('/tools/focus-mon/bench', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;
  B.sweep();
  const targets = visibleTargets(req); const cr = corpResolver();
  const map = await B.latestFor(targets); const peer = B.peersFrom(map);
  const accts = new Set(targets.map((t) => t.username).filter(Boolean)); const acct = accts.size === 1 ? [...accts][0] : '<수집 계정>';   // 서버마다 계정이 다르면 자리표시로
  res.json(demoAccountView(req.user, { ok: true, now: Date.now(), mock: isMockMode(), dbAvailable: await db.available(), stateError: B.benchStateError() || null, limits: { ...B.LIMITS, est: EST },
    version: { program: programSha()?.slice(0, 12) || null, wrapper: wrapperSha()?.slice(0, 12) || null },
    paths: { wrapper: WRAPPER_PATH, program: PROGRAM_PATH, conf: CONF_PATH, sudoers: SUDOERS_PATH, sudoersLines: sudoersLines(acct), confDefault: CONF_DEFAULT },
    rows: targets.map((t) => rowOf(t, cr, map.get(t.id), peer)) }, ['by']));
});

/** 진행 중 작업만(가볍다 — 메모리). */
api.get('/tools/focus-mon/bench/jobs', adminOnly, fullScopeOnly, (req, res) => {
  if (registryUnreadable(res)) return;
  const vis = new Set(visibleTargets(req).map((t) => t.id));
  res.json(demoAccountView(req.user, { ok: true, now: Date.now(), jobs: B.activeTids().filter((id) => vis.has(id)).map((id) => ({ id, ...B.jobOf(id) })) }, ['by']));
});

/** 자동 설치에 쓸 계정 상태(설치 카드를 열 때만 — 등록부 전량을 읽는다). */
api.get('/tools/focus-mon/bench/install-accounts', adminOnly, fullScopeOnly, (req, res) => {
  if (registryUnreadable(res)) return;
  const cr = corpResolver(); let assign = {}; try { assign = getDatacenterAssign(); } catch { assign = {}; }
  const snap = credSnapshot(); const cred = {};
  for (const t of visibleTargets(req)) cred[t.id] = credOfTarget(t, { corpVcs: t.agent ? [] : corpVcsOf(t, cr, assign), snap });
  res.json({ ok: true, cred });
});

/** 한 서버의 회차(최근부터 · 디스크별 값까지). */
api.get('/tools/focus-mon/bench/:id/runs', adminOnly, fullScopeOnly, async (req, res) => {
  if (registryUnreadable(res)) return;
  const t = targetOf(req); if (!t) return res.status(404).json({ ok: false, reason: '없는 대상입니다.' });
  const rows = await B.runsOf(t);
  if (!rows) return res.status(503).json({ ok: false, code: 'focusmon-db-unreadable', reason: 'focusmonDbUnreadable', detail: '기록 DB 를 읽지 못했습니다.' });
  const peer = B.peersFrom(await B.latestFor(visibleTargets(req))); const ep = B.epOf(t);
  res.json(demoAccountView(req.user, { ok: true, id: t.id, runs: rows.map((r) => ({ ...runView(r, r.ep === ep ? peer : null), sameHost: r.ep === ep })) }, ['by']));
});

const CSV_HEAD = ['server', 'address', 'measured_at', 'profile', 'outcome', 'tool', 'disk', 'model', 'config', 'size_bytes', 'skipped', 'seq_read_MBps', 'rand_read_qd1_iops', 'latency_avg_ms', 'latency_p99_ms', 'rand_read_qd32_iops', 'seq_write_MBps', 'rand_write_qd1_iops', 'same_model_pct', 'same_model_count'];
const cell = (v, div = 1, dp = 0) => (Number.isFinite(v) ? Number((v / div).toFixed(dp)) : '');   // 못 잰 값은 빈칸(0 이 아니다)
api.get('/tools/focus-mon/bench/:id/export.csv', adminOnly, fullScopeOnly, requirePerm('data.csv'), async (req, res) => {
  if (registryUnreadable(res)) return;
  const t = targetOf(req); if (!t) return res.status(404).json({ ok: false, reason: '없는 대상입니다.' });
  const rows = await B.runsOf(t);
  if (!rows) return res.status(503).json({ ok: false, code: 'focusmon-db-unreadable', reason: 'focusmonDbUnreadable', detail: '기록 DB 를 읽지 못했습니다.' });
  const ep = B.epOf(t); const peer = B.peersFrom(await B.latestFor(visibleTargets(req))); const out = [csvLine(CSV_HEAD)];
  for (const r of rows) for (const d of runView(r, r.ep === ep ? peer : null).disks) {
    out.push(csvLine([t.name, r.ep === ep ? t.host : '', new Date(r.at).toISOString(), r.profile, r.outcome, `${r.tool} ${r.summary?.toolVer || ''}`.trim(), d.dev, d.model, d.skip ? '' : d.conf, d.size ?? '', d.skip || '', cell(d.seq, 1e6), cell(d.q1), cell(d.lat, 1e6, 3), cell(d.p99, 1e6, 3), cell(d.q32), cell(d.wseq, 1e6), cell(d.wr1), d.peer?.pct ?? '', d.peer?.n || '']));
  }
  logAudit({ user: req.user?.username, action: 'focus-mon.bench.csv', target: t.name, detail: `${rows.length}회차`, ip: req.ip });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="disk-speed.csv"');
  res.send(`${CSV_BOM}${out.join('\n')}\n`);
});

/** 회차 원문(프로그램이 낸 글자 그대로). */
api.get('/tools/focus-mon/bench/run/:runId/report.txt', adminOnly, fullScopeOnly, requirePerm('data.csv'), async (req, res) => {
  if (registryUnreadable(res)) return;
  const r = /^db-[0-9a-f]{12}$/.test(String(req.params.runId)) ? await db.readBench(req.params.runId) : null;
  const t = r ? visibleTargets(req).find((x) => x.id === r.target) : null;
  if (!t) return res.status(404).json({ ok: false, reason: '없는 회차입니다.' });
  if (!r.report) return res.status(410).json({ ok: false, reason: '이 회차의 원문은 남아 있지 않습니다(용량 상한 · 디스크 여유 부족).' });
  const text = await gunzipAsync(r.report, { maxOutputLength: 32 * 1024 * 1024 });
  logAudit({ user: req.user?.username, action: 'focus-mon.bench.report-download', target: t.name, detail: `${r.id} · ${text.length}B`, ip: req.ip });
  res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${r.id}.txt"`);
  res.send(text);
});

api.get('/tools/focus-mon/bench/install.sh', adminOnly, fullScopeOnly, (req, res) => {
  let text = '';
  try { text = installScript(); } catch (e) { return res.status(500).json({ ok: false, code: 'bundle', reason: `설치 묶음을 만들지 못했습니다: ${String(e?.message || e).slice(0, 160)}` }); }
  logAudit({ user: req.user?.username, action: 'focus-mon.bench.install-download', target: 'dvc-disk-bench-install.sh', detail: `프로그램 ${programSha()?.slice(0, 12)} · 실행 파일 ${wrapperSha()?.slice(0, 12)}`, ip: req.ip });
  res.setHeader('Content-Type', 'text/x-shellscript; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="dvc-disk-bench-install.sh"');
  res.send(text);
});

/** 여러 서버에 작업 하나씩 — 서버마다 시작 · 거절 까닭. */
function startMany(req, res, ids, mode, optsOf = () => ({})) {
  const vis = new Map(visibleTargets(req).map((t) => [t.id, t])); const gate = aclGate(req);
  const everyone = allTargets(); const cr = corpResolver(); const machine = machineFor(everyone, cr);
  const results = []; const started = []; const wake = new Set();
  B.inBatch(() => { for (const id of ids) {
    const t = vis.get(id);
    if (!t) { results.push({ id, ok: false, code: 'not-found', reason: '없는 대상입니다.' }); continue; }
    const deny = gate({ targets: [t] });
    if (deny) { results.push({ id, name: t.name, ok: false, code: deny.code, reason: deny.reason }); continue; }
    const r = B.requestBench(t, { mode, by: req.user?.username || '', keys: focusKeys, peers: everyone, machine, ...optsOf(t, cr) });
    results.push({ id, name: t.name, ...r });
    if (r.ok) { started.push(t.name); if (r.via === 'edge') wake.add(t.agent); }
  } });
  for (const a of wake) wakeEdge(a).catch(() => {});
  if (started.length) logAudit({ user: req.user?.username, action: `focus-mon.bench.${mode}`, target: started.slice(0, 20).join(', '), detail: `${started.length}대${started.length > 20 ? '(앞 20대만 적음)' : ''}`, ip: req.ip });
  res.json({ ok: true, mode, results, started: started.length });
}

/** 준비 확인 · 측정 · 남은 임시 파일 지우기 — 본문 {ids, mode, confirm?}. */
api.post('/tools/focus-mon/bench/run', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  const b = bodyOf(req); const mode = String(b.mode || '');
  if (!['check', 'clean', ...B.RUN_MODES].includes(mode)) return res.status(400).json({ ok: false, code: 'bad-mode', reason: '모르는 작업입니다.' });
  const max = mode === 'check' ? B.CHECK_MAX : B.BATCH_MAX; const ids = idsOf(b, max);
  if (!ids.length) return res.status(400).json({ ok: false, code: 'no-ids', reason: '고른 서버가 없습니다.' });
  if (ids.length > max) return res.status(400).json({ ok: false, code: 'too-many', reason: `한 번에 ${max}대까지 고를 수 있습니다.` });
  if (mode === 'write' && b.confirm !== B.WRITE_WORD) return res.status(400).json({ ok: false, code: 'confirm', reason: `쓰기 포함 측정은 확인 칸에 ‘${B.WRITE_WORD}’ 을 입력해야 시작합니다.` });
  startMany(req, res, ids, mode);
});

api.post('/tools/focus-mon/bench/stop', adminOnly, fullRwOnly, demoBlockWrite, (req, res) => {
  if (registryUnreadable(res)) return;
  const t = visibleTargets(req).find((x) => x.id === String(bodyOf(req).id || '')); if (!t) return res.status(404).json({ ok: false, reason: '없는 대상입니다.' });
  const deny = aclGate(req)({ targets: [t] }); if (deny) return res.status(403).json({ ok: false, code: deny.code, reason: deny.reason });
  const r = B.stopBench(t.id, { by: req.user?.username || '' });
  if (!r.ok) return res.status(409).json(r);
  if (t.agent && r.how === 'asked') wakeEdge(t.agent).catch(() => {});
  logAudit({ user: req.user?.username, action: 'focus-mon.bench.stop', target: t.name, detail: r.how === 'dropped' ? '시작 전에 뺌' : '실행을 끊음', ip: req.ip });
  res.json(r);
});

/** 자동 설치 — 본문 {ids, accounts, otp}. */
api.post('/tools/focus-mon/bench/install', ...installGate, (req, res) => {
  if (registryUnreadable(res)) return;
  const b = bodyOf(req); const ids = idsOf(b, 100).slice(0, 100);
  if (!ids.length) return res.status(400).json({ ok: false, code: 'no-ids', reason: '고른 서버가 없습니다.' });
  const picks = b.accounts && typeof b.accounts === 'object' && !Array.isArray(b.accounts) ? b.accounts : {};
  let assign = {}; try { assign = getDatacenterAssign(); } catch { assign = {}; }
  startMany(req, res, ids, 'install', (t, cr) => ({ corpVcs: t.agent ? [] : corpVcsOf(t, cr, assign), pick: Object.hasOwn(picks, t.id) && typeof picks[t.id] === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(picks[t.id]) ? picks[t.id] : null }));
});
}
