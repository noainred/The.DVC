/**
 * focusmon/bench/service.js — 디스크 속도 측정의 **중앙 쪽**: 접수 · 중앙 실행기 · 엣지 배달 · 원문 해석 · 준비 상태 · 최근 결과 · 알림 보류 창구.
 *
 *  · 디스크 점검(audit/service.js)과 같은 틀이지만 상태 파일 · 동기화 칸을 따로 둔다: 도는 측정을 멈출 수 있어야 하고(점검은 멈추지 않는다),
 *    옛 엣지에 모르는 작업이 가면 안 된다 — 동기화 본문에 `bench.caps` 를 실은 엣지에만 배달한다.
 *  · 결과는 원문으로 받아 중앙이 다시 해석한다(엣지의 해석값 · 진행값은 표시용일 뿐 저장하지 않는다).
 *  · 같은 서버 부하 측정은 `RUN_GAP_MS` 에 한 번 — **실제로 디스크를 읽기 시작한 때** 기준(시작하지 않은 측정은 세지 않는다).
 *  · 끝까지 못 잰 실행(중단 · 시한 · 끊김)은 기록은 남기되 요약 · 같은 모델 대비에 쓰지 않는다(parse.FINAL).
 */
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../../util/atomicWrite.js';
import { makeJsonFileReader } from '../../util/jsonFileRead.js';
import { registerStateFile } from '../../util/stateFiles.js';
import * as db from '../db.js';
import { queueEvent } from '../store.js';
import { logAudit } from '../../audit.js';
import { endpointKey, credOfTarget, jobOf as auditJobOf } from '../audit/service.js';
import { cleanLine } from '../audit/parse.js';
import { INSTALL_CODES, INSTALL_TIMEOUT_MS } from '../audit/install.js';
import { INSTALL_FAILS } from '../audit/bundle.js';
import { CRED_STATES } from '../audit/installCred.js';
import { sameMachinePeers } from '../audit/sameMachine.js';
import { createBenchRunner, MODES, wireTimes, OUT_MAX_LINES, OUT_MAX_BYTES, MAX_LINE, BENCH_CONCURRENCY, LIGHT_CONCURRENCY } from './runner.js';
import { shas, BENCH_DEADLINE_MS, busyMax, wrapperLimitS, keepFree } from './bundle.js';
import { parseReady, readyState, readyInfo, parseRun, runOutcome, isFinal, bestOf, peerIndex, ITEMS, PEER_MIN, PEER_LOW_PCT } from './parse.js';
import { setBenchProbe } from './live.js';
import { demoRun, demoReady, demoHasPast, demoPastMode } from './mock.js';

const gzipAsync = promisify(zlib.gzip);
export const RUN_GAP_MS = 30 * 60_000;
export const CHECK_GAP_MS = 60_000;
export const BATCH_MAX = 10;
export const CHECK_MAX = 100;
export const DELIVER_TTL_MS = 30 * 60_000;
export const SEEN_TTL_MS = 10 * 60_000;
export const RUN_LOST_MS = BENCH_DEADLINE_MS + 10 * 60_000;
export const JOB_MAX_MS = 12 * 3600_000;
export const LOST_KEEP_MS = 2 * 3600_000;
export const REDELIVER_MS = 2 * 60_000;
export const MAX_DELIVER = 3;
export const MAX_JOBS = 200;
export const EDGE_INFLIGHT_MAX = 40;
const LOST_MAX = 200; const ACTIVE_MAX = 300;
export const RUN_MODES = Object.freeze(['quick', 'read', 'write']);
/** 쓰기 포함 측정에 사람이 적는 글자(화면 · 서버가 같은 값 — 응답 limits 로 내려보낸다). */
export const WRITE_WORD = '쓰기 측정';
export const LIMITS = Object.freeze({ runGapMin: RUN_GAP_MS / 60_000, checkGapSec: CHECK_GAP_MS / 1000, nodeConcurrency: BENCH_CONCURRENCY, installConcurrency: LIGHT_CONCURRENCY, runLimitSec: wrapperLimitS(), keepFreeGb: keepFree().gb, keepFreePct: keepFree().pct, deadlineMin: BENCH_DEADLINE_MS / 60_000, batchMax: BATCH_MAX, checkMax: CHECK_MAX, busyPct: busyMax(),
  keepRuns: db.BENCH_KEEP, keepDays: db.BENCH_KEEP_DAYS, peerMin: PEER_MIN, peerLowPct: PEER_LOW_PCT, installTimeoutSec: INSTALL_TIMEOUT_MS / 1000, writeWord: WRITE_WORD });
/** 노드가 말하는 접속 결과. */
export const KINDS = Object.freeze(['done', 'not-ready', 'stopped', 'timeout', 'no-key', 'auth-stopped', 'auth', 'hostkey', 'unreachable', 'too-big', 'queue-full', 'dup-job']);
const RID_RE = /^db-[0-9a-f]{12}$/;
const TID_RE = /^fm-[a-z0-9-]{4,40}$/;
const isRunMode = (m) => RUN_MODES.includes(m);
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/* ── 상태 파일 ──────────────────────────────────────────────────────────── */
const FILE_NAME = registerStateFile('focusmon-bench.json');
const file = () => path.join(config.configDir, FILE_NAME);
const _reader = makeJsonFileReader(() => file(), { parse: (t) => t, preserve: false, tag: 'focusmon-bench' });
let S = null; let loadErr = ''; let _readErr = ''; let batch = null;
const blank = () => ({ ready: Object.create(null), jobs: [], lost: Object.create(null) });
function load() {
  if (S && !_readErr) return S;
  const rr = _reader.read();
  if (rr.kind === 'read-error') { // 읽기 오류는 손상이 아니다 — 원본을 두고 저장도 하지 않는다
    _readErr = String(rr.error?.code || 'read-error').slice(0, 32); loadErr = `읽기 오류(${_readErr}) — 원본은 그대로 두었습니다 · 측정 상태를 저장하지 않습니다`;
    if (!S) S = blank(); return S;
  }
  if (_readErr) { _readErr = ''; loadErr = ''; }
  S = blank();
  if (rr.kind === 'missing') return S;
  try {
    const j = JSON.parse(rr.value);
    for (const [k, v] of Object.entries(isObj(j?.ready) ? j.ready : {}).slice(0, 2000)) if (TID_RE.test(k) && isObj(v)) { S.ready[k] = v; if (isObj(v.lastSpan)) noteHost(v.lastSpan); }
    S.jobs = (Array.isArray(j?.jobs) ? j.jobs : []).filter((x) => isObj(x) && RID_RE.test(x.runId) && TID_RE.test(x.tid) && MODES.includes(x.mode)).slice(0, MAX_JOBS);
    for (const [k, v] of Object.entries(isObj(j?.lost) ? j.lost : {}).slice(0, LOST_MAX)) if (RID_RE.test(k) && isObj(v) && TID_RE.test(v.tid) && v.node) S.lost[k] = v;
    // '반영 중' 은 이 프로세스 안에서만 참이다 — 다시 받게 되돌리되 다시 배달하지는 않는다(부하 측정이 한 번 더 돌지 않게)
    for (const x of S.jobs) if (x.state === 'ingesting') { x.state = 'running'; x.deliveries = MAX_DELIVER; }
    for (const x of Object.values(S.lost)) if (x.state === 'ingesting') x.state = 'running';   // 늦은 결과를 저장하다 죽은 것도 — 그대로 두면 그 엣지의 뒤 결과까지 막힌다
    const stale = S.jobs.filter((x) => !x.node);
    for (const x of stale) markLost(S, x, Date.now(), 'restart');
    if (stale.length) { S.jobs = S.jobs.filter((x) => x.node); persist(); }
  } catch (e) {
    try { preserveCorrupt(file()); } catch { /* */ }
    loadErr = String(e?.name || 'parse').slice(0, 40); S = blank();
  }
  return S;
}
function writeState() {
  if (_readErr) return;   // 읽지 못한 동안은 접수 · 동기화도 받지 않으므로 잃을 것이 없다 — 읽히면 원본에서 다시 시작
  try { atomicWriteFileSync(file(), JSON.stringify({ v: 1, ready: S.ready, jobs: S.jobs, lost: S.lost }), { mode: 0o600 }); } catch (e) { console.warn(`[focusmon-bench] 상태 저장 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
}
function persist() { if (batch) { batch.dirty = true; return; } writeState(); }
/** 여러 대를 한꺼번에 접수할 때 상태 파일은 한 번만 쓴다. */
export function inBatch(fn) { if (batch) return fn(); batch = { dirty: false }; try { return fn(); } finally { const d = batch.dirty; batch = null; if (d) writeState(); } }
export function benchStateError() { load(); return loadErr; }

/* ── 결과 반영 ─────────────────────────────────────────────────────────── */
const newRunId = () => `db-${crypto.randomBytes(6).toString('hex')}`;
const recOf = (tid) => { const st = load(); if (!st.ready[tid]) st.ready[tid] = {}; return st.ready[tid]; };
const live = (runId) => load().jobs.find((x) => x.runId === runId) || load().lost[runId] || null;
function setReady(rec, lines, now) {
  const r = parseReady(lines); const s = readyState(r, shas());
  rec.at = now; rec.state = s.state; rec.reason = s.reason; rec.info = readyInfo(r); rec.lastError = null;
  return r;
}
let spaceLow = () => false;

/** 노드가 돌려준 결과 하나를 반영한다. */
export async function ingestBench(job, r, { now = Date.now() } = {}) {
  if (!live(job.runId)) return;
  const by = job.by || '';
  let row = null; let event = null;
  { const rec = recOf(job.tid);
    if (r.ready.length) setReady(rec, r.ready, now);
    if (!['done', 'not-ready', 'stopped'].includes(r.kind)) rec.lastError = { at: now, kind: r.kind, error: cleanLine(r.error || '', 240) };
    if (job.mode === 'install') {
      const i = r.install || { code: 'unreachable' };
      let code = i.code; if (code === 'ok' && rec.state !== 'ready') code = r.ready.length ? 'ok-notready' : 'check';   // 노드의 'ok' 를 믿지 않고 준비 판정으로 다시
      rec.lastInstall = { at: now, by, ok: code === 'ok' || code === 'check' || code === 'ok-notready', code, fail: i.fail || null, step: i.step || 0, rc: i.rc ?? null, acct: i.acct || '', key: i.key || '', src: i.src || null, cred: i.cred || null, priv: i.priv || null, node: String(job.node || '') };
    } else if (job.mode !== 'check') {
      // 부하를 건 시간 — 노드가 '얼마 전' 으로 알려 준 값(늦게 온 결과도 실제 시간으로). 없으면 중앙이 본 시각
      const to = r.runMs != null ? now - (r.runAgo || 0) : now;
      const from = r.runMs != null ? to - r.runMs : job.runAt || job.startedAt || now;
      const x = parseRun(r.out);
      let after = null;
      if (r.after) { const a = setReady(rec, r.after, now); const inf = readyInfo(a); after = { running: a.running, left: inf.left, dirty: inf.dirty }; }
      const outcome = !r.ran || r.kind === 'too-big' ? r.kind : runOutcome(x, { kind: r.kind, stderr: r.stderr });
      if (job.mode === 'clean') {
        const ok = r.ran && x.begun && x.ended && x.rc === 0 && !x.stop;
        const rest = x.left.reduce((a, l) => (a == null || l.after == null ? null : a + l.after), 0);   // 확인하지 못했으면 0 이 아니다
        rec.lastClean = { at: now, by, ok: ok && rest === 0, outcome: ok ? (rest === 0 ? 'done' : 'left') : outcome };
        if (ok && rec.info) { rec.info.left = rest; rec.info.dirty = rest == null; for (const w of rec.info.wdirs || []) w.left = null; }
      } else {
        const got = x.plan.length > 0 && x.steps > 0; const loaded = got || (r.kind === 'too-big' && r.ran);   // 디스크를 읽기 시작했나 — 아니면 '시작하지 않음'(간격도 세지 않는다)
        rec.lastTry = { at: now, by, mode: job.mode, outcome, loaded, arg: x.stopArg || '', busy: x.busy, runId: job.runId, error: cleanLine(r.error || '', 200), ...(after ? { after } : {}), ...(x.clean != null ? { clean: x.clean } : {}), ...(x.alive ? { alive: true } : {}) };
        if (r.ran && !after && x.ended && rec.info) { rec.info.running = x.alive; if (x.clean === true) { rec.info.left = 0; rec.info.dirty = false; for (const w of rec.info.wdirs || []) w.left = null; } }
        if (x.clean === false && !after && rec.info) rec.info.dirty = true;   // 지우지 못했다고 서버가 말했다 — 크기는 모른다
        if (loaded) noteSpan(rec, from, to, job);
        if (got) {
          row = { id: job.runId, target: job.tid, at: from, ended: to, node: String(job.node || ''), by, profile: job.mode, outcome, tool: x.tool || '', ep: job.ep || '',
            summary: { toolVer: x.toolVer, busy: x.busy, wsize: x.wsize, disks: x.disks, best: bestOf(x.disks, x.tool), failed: x.failed, clean: x.clean, left: x.left, stop: x.stop, stopArg: x.stopArg, alive: x.alive, cutDisks: x.cut, after, cut: r.cut === true, wdirs: x.wdirs }, ready: r.ready };
          event = `디스크 속도 측정 — ${EVENT_PROFILE[job.mode]}${isFinal(outcome) ? '' : ' · 끝까지 재지 못함'}`;
        }
      }
    }
    if (isRunMode(job.mode)) logAudit({ user: by, action: 'focus-mon.bench.result', target: job.tid, detail: `${EVENT_PROFILE[job.mode]} · ${rec.lastTry?.outcome || r.kind}${rec.lastTry?.loaded ? '' : ' · 디스크를 읽기 전에 끝남'}` });
    persist(); }
  if (row) {
    let saved = false;
    if (spaceLow()) console.warn('[focusmon-bench] 디스크 여유가 부족해 원문 없이 요약만 적습니다.');
    else row.report = await gzipAsync(Buffer.from(r.out.join('\n')));
    saved = await db.writeBench(row, now);
    if (!saved) { const rec = recOf(job.tid); if (rec.lastTry?.runId === job.runId) rec.lastTry.unsaved = true; rec.lastError = { at: now, kind: 'db', error: '측정은 끝났지만 결과를 데이터베이스에 쓰지 못했습니다.' }; } else {
      latest.delete(job.tid);
      queueEvent(job.tid, 'bench', event, row.at, { id: `bench:${job.runId}`, by });
    }
  }
  const st = load(); st.jobs = st.jobs.filter((x) => x.runId !== job.runId); delete st.lost[job.runId];
  persist();
}
const EVENT_PROFILE = { quick: '빠르게', read: '표준(읽기)', write: '쓰기 포함' };
/** 부하를 건 시간을 간격 · 알림 보류의 근거로 적는다(늦게 온 옛 결과가 새 기록을 되돌리지 않게). */
function noteSpan(rec, from, to, j) { if (to >= (rec.lastExecAt || 0)) { rec.lastExecAt = to; rec.lastSpan = { from, to, host: j.host || '', node: String(j.node || '') }; noteHost(rec.lastSpan); } }
/** 기계(노드 + 주소)마다 마지막으로 잰 시간 — 같은 서버를 가리키는 다른 항목의 알림 보류용. */
const hostSpans = new Map(); const hostKey = (node, host) => `${node}|${host}`;
function noteHost(s) { if (!s?.host) return; const k = hostKey(s.node, s.host); if (!(hostSpans.get(k)?.to > s.to)) { hostSpans.delete(k); hostSpans.set(k, s); if (hostSpans.size > 3000) hostSpans.delete(hostSpans.keys().next().value); } }
const noteRunning = (rec, j, now) => { if (isRunMode(j.mode) && j.runAt) noteSpan(rec, j.runAt, Math.min(now, j.runAt + BENCH_DEADLINE_MS), j); };
function markLost(st, j, now, why) {
  const rec = st.ready[j.tid] || (st.ready[j.tid] = {});
  const text = why === 'undelivered' && j.oldEdge ? `엣지 ${j.node} 가 디스크 속도 측정이 없는 옛 판입니다 — 엣지를 올린 뒤 다시 누르세요.` : why === 'undelivered' ? `엣지 ${j.node} 가 ${DELIVER_TTL_MS / 60_000}분 안에 작업을 받아 가지 않았습니다.` : why === 'restart' ? '포탈이 다시 시작돼 결과를 받지 못했습니다.' : '시한 안에 결과를 받지 못했습니다(늦게 오면 그때 반영합니다).';
  if (j.mode === 'install') rec.lastInstall = { at: now, by: j.by || '', ok: false, code: 'lost', why, fail: null, step: 0, rc: null, acct: '', key: '', src: null, cred: null, priv: null, node: String(j.node || '') };
  else {
    rec.lastError = { at: now, kind: 'lost', why, error: text, runId: j.runId };
    // 돌기 시작했을 수 있는 측정은 간격 · 알림 보류의 근거로 친다(안 돌았다고 단정하지 않는다)
    noteRunning(rec, j, now);
  }
}

/* ── 중앙 실행기 ───────────────────────────────────────────────────────── */
let keysRef = null; let runner = null;
function local() {
  if (!runner) runner = createBenchRunner({ keys: keysRef,
    onChange: (j) => { const x = load().jobs.find((y) => y.runId === j.runId); if (x) { x.state = 'running'; x.startedAt = j.startedAt; if (j.runAt && !x.runAt) { x.runAt = j.runAt; persist(); } } },   // 다시 시작해도 간격 · 보류가 남게 파일에
    onResult: (j, r) => { const x = live(j.runId); if (x) x.state = 'ingesting'; if (x) ingestBench(x, cleanBenchResult(wireTimes(r)) || cleanBenchResult({ kind: 'unreachable' })).catch((e) => failIngest(x, e)); } });
  return runner;
}
function failIngest(j, e) {
  const st = load(); recOf(j.tid).lastError = { at: Date.now(), kind: 'db', error: `결과를 반영하지 못했습니다: ${cleanLine(String(e?.message || e), 160)}` };
  st.jobs = st.jobs.filter((x) => x.runId !== j.runId); delete st.lost[j.runId]; persist();
}
export function startBenchService({ keys, spaceLow: probe } = {}) {
  if (keys) keysRef = keys;
  if (typeof probe === 'function') spaceLow = probe;
  load();
}
const sameHost = (j, t) => !!t && !!j.host && j.host === t.host && String(j.node || '') === String(t.demo ? '' : t.agent || '');
setBenchProbe((tid, t) => {
  const now = Date.now(); const st = load(); const jobs = st.jobs.filter((x) => !jobExpired(x, now)); const j = jobs.find((x) => x.tid === tid) || jobs.find((x) => sameHost(x, t)); const rec = st.ready[tid];
  if (j && isRunMode(j.mode) && j.runAt) return { mode: j.mode, from: j.runAt, to: null, busy: true };
  const a = rec?.lastSpan; const b = t && !t.demo ? hostSpans.get(hostKey(String(t.agent || ''), t.host)) : null; const s = b && !(a?.to >= b.to) ? b : a;
  return j || s ? { mode: j?.mode || '', from: s?.from ?? null, to: s?.to ?? null, busy: !!j } : null;
});

/** 작업에 실을 기대 판본(엣지 작업은 중앙이 아는 값으로 맞춘다). */
const expectFor = (j) => ({ ...shas(), ...(j.mode === 'install' ? { dir: '', pick: j.pick || null, corpVcs: j.corpVcs || [] } : {}) });
/** 같은 기계로 보이는 항목들 가운데 가장 늦게 잰 것 기준으로 남은 간격(ms · 0 이하 = 잴 수 있음). */
const gapLeft = (st, ids, now) => RUN_GAP_MS - (now - Math.max(0, ...ids.map((id) => st.ready[id]?.lastExecAt || 0)));
const tooSoon = (waitMs, text) => ({ ok: false, code: 'too-soon', waitSec: Math.ceil(waitMs / 1000), reason: text });

/**
 * 작업 접수(서버 하나). mode = check | quick | read | write | clean | install.
 * @returns {{ok:true, runId, via} | {ok:false, code, reason}}
 */
export function requestBench(t, { mode = 'check', by = '', now = Date.now(), keys = null, pick = null, corpVcs = [], peers = [], machine = null } = {}) {
  if (!keysRef && keys) keysRef = keys;
  if (!MODES.includes(mode)) return { ok: false, code: 'bad-mode', reason: '모르는 작업입니다.' };
  const st = load(); if (_readErr) return { ok: false, code: 'state-unreadable', reason: '측정 상태 파일을 읽지 못해 지금은 받지 않습니다(이미 도는 측정 · 간격을 확인할 수 없습니다) — 잠시 뒤 다시 누르세요.' };
  sweep(now);
  if (st.jobs.some((x) => x.tid === t.id)) return { ok: false, code: 'busy', reason: '이 서버는 이미 측정 · 확인 작업이 진행 중이거나 차례를 기다리고 있습니다.' };
  const strong = sameMachinePeers(t, peers, machine); const same = strong.filter((p) => ['addr', 'vm'].includes(p.basis)).map((p) => p.id);
  if (mode !== 'check' && [t.id, ...same].some((id) => auditJobOf(id))) return { ok: false, code: 'audit-busy', reason: '이 서버는 디스크 점검 작업이 진행 중입니다 — 끝난 뒤 다시 누르세요.' };
  if (st.jobs.length >= MAX_JOBS) return { ok: false, code: 'queue-full', reason: '대기 중인 작업이 너무 많습니다 — 잠시 뒤 다시 누르세요.' };
  const rec = st.ready[t.id] || {};
  if (isRunMode(mode) && gapLeft(st, [t.id, ...same], now) > 0) { const w = gapLeft(st, [t.id, ...same], now); return tooSoon(w, `같은 서버는 ${RUN_GAP_MS / 60_000}분에 한 번만 측정합니다(${Math.ceil(w / 60_000)}분 뒤).`); }
  if (mode === 'check' && rec.at && now - rec.at < CHECK_GAP_MS) { const w = CHECK_GAP_MS - (now - rec.at); return tooSoon(w, `준비 확인은 ${CHECK_GAP_MS / 1000}초에 한 번입니다(${Math.ceil(w / 1000)}초 뒤).`); }
  if (st.jobs.some((x) => same.includes(x.tid))) return { ok: false, code: 'host-busy', reason: '같은 서버로 보이는 다른 항목의 작업이 진행 중입니다 — 끝난 뒤 다시 누르세요.' };
  let pickOk = false;
  if (mode === 'install') {
    const other = strong.filter((p) => String(p.username || '') !== String(t.username || ''));
    if (other.length) return { ok: false, code: 'host-shared', reason: `같은 서버로 보이는 항목이 다른 수집 계정으로 등록돼 있습니다(${other.slice(0, 3).map((p) => String(p.name || p.id).slice(0, 64)).join(' · ')}) — sudoers 파일 하나에 계정 하나만 적으므로 손으로 설치하세요.` };
    const c = credOfTarget(t, { corpVcs, pick, now });
    pickOk = c.state === 'ambig' && !!pick && Array.isArray(c.choices) && c.choices.some((x) => x.id === pick);
    if (c.state !== 'ok' && !pickOk) return { ok: false, code: `cred-${c.state}`, reason: '이 서버는 자동 설치에 쓸 계정이 정해지지 않았습니다.' };
  }
  const job = { runId: newRunId(), tid: t.id, mode, node: t.demo ? '' : String(t.agent || ''), by: String(by || '').slice(0, 64), requestedAt: now, state: 'queued', phase: null, prog: null, deliveredAt: null, deliveries: 0, startedAt: null, runAt: null, seenAt: null, stopAsk: null, ep: endpointKey(t), host: t.host, same,
    ...(mode === 'install' ? { pick: pickOk ? pick : null, corpVcs: t.agent ? [] : corpVcs.slice(0, 20) } : {}) };
  if (!job.node && !keysRef) return { ok: false, code: 'not-started', reason: '측정 실행기가 아직 준비되지 않았습니다 — 잠시 뒤 다시 누르세요.' };
  st.jobs.push(job);
  if (!job.node) {
    const s = local().submit({ runId: job.runId, mode, target: { id: t.id, name: t.name, host: t.host, port: t.port, username: t.username, demo: !!t.demo }, expect: expectFor(job) });
    if (!s.ok) { st.jobs = st.jobs.filter((x) => x !== job); return { ok: false, code: s.code, reason: s.code === 'busy' ? '이 서버의 작업이 이미 줄에 있습니다.' : '실행기 줄이 가득 찼습니다.' }; }
  }
  persist();
  return { ok: true, runId: job.runId, via: job.node ? 'edge' : 'central' };
}

/** 중단 요청 — 'dropped'(시작 전이라 바로 뺌) | 'asked'(노드에 끊으라고 알림) */
export function stopBench(tid, { by = '', now = Date.now() } = {}) {
  const st = load(); const j = st.jobs.find((x) => x.tid === tid);
  if (!j || j.mode === 'install') return { ok: false, code: 'no-job', reason: j ? '설치는 도중에 끊지 않습니다.' : '진행 중인 측정이 없습니다.' };
  if (j.state === 'ingesting') return { ok: false, code: 'no-job', reason: '이미 끝나 결과를 적고 있습니다.' };
  const drop = () => { st.jobs = st.jobs.filter((x) => x !== j); if (isRunMode(j.mode)) recOf(tid).lastTry = { at: now, by, mode: j.mode, outcome: 'stopped', loaded: false, arg: '', busy: null, runId: j.runId, error: '' }; persist(); return { ok: true, how: 'dropped' }; };
  if (!j.node) { const r = runner?.stop(j.runId); if (r === 'queued' || !r) return drop(); j.stopAsk = now; persist(); return { ok: true, how: 'asked' }; }
  if (!j.deliveredAt) return drop();
  j.stopAsk = now; persist();
  return { ok: true, how: 'asked' };
}

/* ── 시한 ──────────────────────────────────────────────────────────────── */
export function jobExpired(j, now) {
  if (now - j.requestedAt > JOB_MAX_MS) return true;
  if (!j.node || j.state === 'ingesting') return false;   // 중앙 작업의 끝은 실행기의 시한이 보장한다
  if (!j.deliveredAt) return now - j.requestedAt > DELIVER_TTL_MS;
  const seen = Math.max(j.deliveredAt, j.seenAt || 0);
  if (now - seen > SEEN_TTL_MS) return true;
  return j.state === 'running' && !!j.startedAt && now - j.startedAt > RUN_LOST_MS;
}
export function sweep(now = Date.now()) {
  const st = load(); let changed = false;
  st.jobs = st.jobs.filter((j) => {
    if (!jobExpired(j, now)) return true;
    if (!j.node) runner?.stop(j.runId);
    markLost(st, j, now, j.node && !j.deliveredAt ? 'undelivered' : 'no-result');
    st.lost[j.runId] = { ...j, prog: null, node: j.node || '-', lostAt: now }; changed = true; return false;
  });
  const ids = Object.keys(st.lost).sort((a, b) => (st.lost[a].lostAt || 0) - (st.lost[b].lostAt || 0));
  ids.forEach((k, i) => { if (now - (st.lost[k].lostAt || 0) > LOST_KEEP_MS || ids.length - i > LOST_MAX) { delete st.lost[k]; changed = true; } });
  if (changed) persist();
}

/* ── 엣지 ──────────────────────────────────────────────────────────────── */
const DEV_RE = /^[a-z0-9]{1,31}$/;
const numOk = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e15 ? v : null);
/** 진행값 정제(표시용 — 아는 칸 · 상한). */
export function cleanProg(p) {
  if (!isObj(p)) return null;
  const items = (v) => (Array.isArray(v) ? v.slice(0, 8).filter((x) => ITEMS.includes(x)) : []);
  const plan = (Array.isArray(p.plan) ? p.plan.slice(0, 128) : []).filter((x) => isObj(x) && DEV_RE.test(x.dev)).map((x) => ({ dev: x.dev, items: items(x.items) }));
  const keys = new Set(plan.flatMap((x) => x.items.map((i) => `${x.dev} ${i}`)));
  return { tool: ['fio', 'self'].includes(p.tool) ? p.tool : null, toolVer: typeof p.toolVer === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(p.toolVer) ? p.toolVer : null, busy: numOk(p.busy), plan,
    cur: isObj(p.cur) && keys.has(`${p.cur.dev} ${p.cur.item}`) ? { dev: p.cur.dev, item: p.cur.item } : null,
    done: [...new Set((Array.isArray(p.done) ? p.done.slice(0, 1024) : []).filter((x) => typeof x === 'string' && keys.has(x)))],
    vals: (Array.isArray(p.vals) ? p.vals.slice(0, 128) : []).filter((x) => isObj(x) && DEV_RE.test(x.dev)).map((x) => ({ dev: x.dev, seq: numOk(x.seq), q1: numOk(x.q1), q32: numOk(x.q32), wseq: numOk(x.wseq), wr1: numOk(x.wr1) })) };
}
/** 노드가 올린 결과 정제(중앙 노드의 결과도 같은 길) — 아는 칸 · 글자 배열 · 상한. */
export function cleanBenchResult(x) {
  if (!isObj(x)) return null;
  const lines = (v, maxN, maxLen, maxBytes) => { const out = []; let b = 0; for (const l of Array.isArray(v) ? v.slice(0, maxN) : []) { if (typeof l !== 'string') continue; const s = l.slice(0, maxLen); b += Buffer.byteLength(s) + 1; if (b > maxBytes) break; out.push(s); } return out; };
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const nm = (v) => (typeof v === 'string' && /^[A-Za-z0-9가-힣_.@ -]{0,64}$/.test(v) ? v : '');
  const int = (v, hi) => (Number.isInteger(v) && v >= 0 && v <= hi ? v : null);
  const i = isObj(x.install) ? x.install : null;
  return { kind: KINDS.includes(x.kind) ? x.kind : 'unreachable', error: str(x.error, 400), ran: x.ran === true, ready: lines(x.ready, 1200, 600, 512 * 1024), out: lines(x.out, OUT_MAX_LINES, MAX_LINE, OUT_MAX_BYTES + 1024),
    after: Array.isArray(x.after) && x.after.length ? lines(x.after, 1200, 600, 512 * 1024) : null, cut: x.cut === true, stderr: str(x.stderr, 4096),
    runMs: numOk(x.runMs) == null ? null : Math.min(x.runMs, BENCH_DEADLINE_MS + 60_000), runAgo: Math.min(numOk(x.runAgo) ?? 0, LOST_KEEP_MS),
    install: i ? { code: INSTALL_CODES.includes(i.code) && i.code !== 'lost' ? i.code : 'unreachable', fail: INSTALL_FAILS.includes(i.fail) ? i.fail : i.fail == null ? null : 'other', step: int(i.step, 7) ?? 0, rc: int(i.rc, 255), acct: nm(i.acct), key: nm(i.key),
      src: ['server', 'corp'].includes(i.src) ? i.src : null, cred: CRED_STATES.includes(i.cred) ? i.cred : null, priv: ['root', 'sudo', 'tty', 'no'].includes(i.priv) ? i.priv : null } : null };
}

/**
 * 엣지 동기화 한 번의 측정 부분. b = 본문 bench(정제 전) — 없으면(옛 판) 아무것도 배달하지 않는다.
 * @returns {{jobs, ack, cancel, stop}|null}
 */
export function handleEdgeBench(agent, mine, b, now = Date.now()) { return inBatch(() => edgeOnce(String(agent || '').toLowerCase(), mine, b, now)); }
function edgeOnce(key, mine, b, now) {
  const st = load(); const isMine = (j) => String(j?.node || '').toLowerCase() === key;
  const act = (isObj(b) && Array.isArray(b.active) ? b.active.slice(0, ACTIVE_MAX) : []).filter((x) => isObj(x) && typeof x.runId === 'string' && RID_RE.test(x.runId));
  const ids = new Set(act.map((x) => x.runId));
  for (const j of st.jobs) if (isMine(j) && ids.has(j.runId)) j.seenAt = now;   // 시한 정리보다 먼저(중앙이 멈췄다 돌아온 첫 동기화)
  if (_readErr) return isObj(b) ? { jobs: [], ack: [], cancel: [], stop: [] } : null;   // 상태를 모르는 동안은 끊지도 · 받았다고도 하지 않는다(엣지가 결과를 쥐고 있다)
  for (const j of st.jobs) if (isMine(j)) j.oldEdge = !isObj(b);
  sweep(now);
  if (!isObj(b)) return null;
  const boot = typeof b.boot === 'string' && /^[0-9a-f]{12}$/.test(b.boot) ? b.boot : '';
  const heldTids = new Set();   // 이 엣지가 아직 쥐고 있는(도는 · 결과를 못 보낸) 옛 작업의 서버 — 새 작업을 겹쳐 보내지 않는다
  const caps = Array.isArray(b.caps) ? b.caps.slice(0, 10) : [];
  const ack = []; const cancel = []; const stop = []; let changed = false;
  for (const x of act) {
    let j = st.jobs.find((y) => y.runId === x.runId && isMine(y));
    if (!j) {
      const l = st.lost[x.runId];
      if (isMine(l) && mine.has(l.tid)) {
        heldTids.add(l.tid);
        if (x.held === true) continue;   // 끝난 결과를 쥐고 차례를 기다린다 — 끊으라고 하면 엣지가 결과를 버린다
        const back = { ...l, seenAt: now }; delete back.lostAt;
        if (!jobExpired(back, now) && !st.jobs.some((y) => y.tid === l.tid) && !auditJobOf(l.tid)) {   // 끊겼다 돌아온 엣지에서 아직 도는 측정 — 되살린다
          j = back; st.jobs.push(j); delete st.lost[x.runId]; changed = true; const rc = st.ready[l.tid]; if (rc?.lastError?.runId === l.runId) rc.lastError = null;
        }
      }
    }
    if (!j) { if (cancel.length < 50) cancel.push(x.runId); continue; }   // 중앙이 모르거나 시한이 지난 작업 — 디스크에 부하를 계속 걸게 두지 않는다
    if (j.state === 'ingesting') continue;
    const s2 = x.state === 'running' ? 'running' : j.state;
    if (s2 !== j.state) { j.state = s2; changed = true; }
    if (s2 === 'running' && !j.startedAt) { j.startedAt = now; changed = true; }
    if (x.run === true && !j.runAt) { const ago = numOk(x.runAgo); j.runAt = Math.max(j.deliveredAt || 0, now - (ago ?? 0)); changed = true; }
    j.phase = typeof x.phase === 'string' ? cleanLine(x.phase, 40) : j.phase; j.prog = cleanProg(x.prog) || j.prog;   // 진행값은 메모리에만(다음 저장에 묻어가는 것은 해가 없다)
    if (j.stopAsk) stop.push(j.runId);
  }
  for (const x of Array.isArray(b.results) ? b.results.slice(0, 8) : []) {
    if (!isObj(x) || typeof x.runId !== 'string' || !RID_RE.test(x.runId)) continue;
    const l = st.lost[x.runId]; const j = st.jobs.find((y) => y.runId === x.runId && isMine(y)) || (isMine(l) ? l : null);
    // 받았다는 답은 저장까지 끝난 뒤(작업이 사라진 뒤)의 동기화에서 — 저장하는 사이 포탈이 죽어도 엣지가 다시 보낸다. 같은 회차를 두 번 받아도 한 줄이다(runId)
    if (j?.state === 'ingesting') continue;
    if (!j || !mine.has(j.tid)) { ack.push(x.runId); continue; }
    const r = cleanBenchResult(x.result); if (!r) { ack.push(x.runId); continue; }
    j.state = 'ingesting'; changed = true;
    ingestBench(j, r, { now }).catch((e) => failIngest(j, e));
  }
  // 차례를 기다리는 동안 앞 측정의 늦은 결과가 왔을 수 있다 — 보내기 직전에 간격을 다시 본다
  for (const j of st.jobs.filter((y) => isMine(y) && isRunMode(y.mode) && !y.deliveredAt && gapLeft(st, [y.tid, ...(y.same || [])], now) > 0)) {
    recOf(j.tid).lastTry = { at: now, by: j.by || '', mode: j.mode, outcome: 'too-soon', loaded: false, arg: '', busy: null, runId: j.runId, error: '' };
    st.jobs = st.jobs.filter((y) => y !== j); changed = true;
  }
  const jobs = [];
  if (caps.includes('bench')) {
    const room = Math.min(20, Math.max(0, EDGE_INFLIGHT_MAX - act.length));
    for (const j of st.jobs) {
      if (jobs.length >= room) break;
      if (!isMine(j) || !mine.has(j.tid) || ids.has(j.runId) || j.state === 'ingesting' || j.stopAsk) continue;
      if (j.deliveredAt && (now - Math.max(j.deliveredAt, j.seenAt || 0) < REDELIVER_MS || j.deliveries >= MAX_DELIVER)) continue;
      if (isRunMode(j.mode) && j.deliveredAt && j.boot !== boot) continue;   // 작업을 받은 뒤 재시작한 엣지 — 받자마자 쟀을 수 있다
      if (heldTids.has(j.tid)) continue;
      if (j.runAt) continue;   // 이미 디스크를 읽기 시작했던 작업은 다시 보내지 않는다(엣지 재시작 뒤 부하가 한 번 더 걸리지 않게)
      const t = mine.get(j.tid);
      if (j.mode === 'install' && (!caps.includes('install') || credOfTarget(t, { now }).state === 'edge-unknown')) continue;
      j.deliveredAt = now; j.deliveries += 1; j.boot = boot; changed = true;
      jobs.push({ runId: j.runId, mode: j.mode, id: t.id, name: t.name, host: t.host, port: t.port, username: t.username, expect: expectFor(j) });
    }
  }
  if (changed) persist();
  return { jobs, ack, cancel, stop };
}

/* ── 조회 ──────────────────────────────────────────────────────────────── */
const latest = new Map(); // tid → { ep, final, last }
/** 서버마다 지금 접속처의 최근 회차 둘: final(끝까지 잰 것) · last(끝까지 못 잰 것도). 예전 접속처의 회차는 쓰지 않는다. */
export async function latestFor(targets) {
  const out = new Map();
  for (const t of targets) {
    const ep = endpointKey(t); let c = latest.get(t.id);
    if (!c || c.ep !== ep) {
      if (t.demo) seedDemo(t);
      const rows = t.demo ? await runsOf(t) : await db.listBenches(t.id, db.BENCH_KEEP);
      if (!rows) continue;
      const own = rows.filter((r) => r.ep === ep);
      c = { ep, final: own.find((r) => isFinal(r.outcome)) || null, last: own[0] || null };
      latest.set(t.id, c); if (latest.size > 3000) latest.delete(latest.keys().next().value);
    }
    out.set(t.id, c);
  }
  return out;
}
/* 데모 지난 회차 — DB 에 쓰지 않고 메모리에서 만든다(실제 기록과 섞이지 않게). */
const demoPast = new Map();
function seedDemo(t) {
  if (demoPast.has(t.id)) return;
  const base = Date.now(); const D = 86_400_000;
  const mk = (k, days, mode) => { const x = parseRun(demoRun(t.id, mode, { force: true, variant: k })); const at = base - days * D; return { id: `db-${crypto.createHash('sha1').update(`${t.id}${k}`).digest('hex').slice(0, 12)}`, target: t.id, at, ended: at + (mode === 'write' ? 268_000 : 112_000), node: '', by: 'demo', profile: mode, outcome: runOutcome(x), tool: x.tool, ep: endpointKey(t),
    summary: { toolVer: x.toolVer, busy: x.busy, wsize: x.wsize, disks: x.disks, best: bestOf(x.disks, x.tool), failed: x.failed, clean: true, left: [], stop: null, stopArg: '', after: null, cut: false, wdirs: x.wdirs } }; };
  demoPast.set(t.id, demoHasPast(t.id) ? [mk(0, 1, demoPastMode(t.id)), mk(1, 31, demoPastMode(t.id)), mk(2, 62, 'read')] : []);
  if (!load().ready[t.id]) setReady(recOf(t.id), demoReady(t.id), base);
}
/** 한 서버의 회차(최근부터 · 원문 없이). */
export async function runsOf(t) {
  const rows = await db.listBenches(t.id, db.BENCH_KEEP);
  if (!t.demo) return rows;
  seedDemo(t); return [...(rows || []), ...demoPast.get(t.id)].slice(0, db.BENCH_KEEP);
}
export const peersFrom = (map) => peerIndex([...map.values()].filter((c) => c.final).map((c) => ({ tool: c.final.tool, disks: c.final.summary?.disks || [] })));
export const epOf = endpointKey;
export function readinessOf(tid) { const r = load().ready[tid]; return r ? { ...r } : null; }
export function jobOf(tid) {
  const j = load().jobs.find((x) => x.tid === tid); if (!j) return null;
  const l = !j.node && runner ? runner.list().find((x) => x.runId === j.runId) : null;
  return { runId: j.runId, mode: j.mode, node: j.node, by: j.by, state: l?.state || (j.state === 'ingesting' ? 'running' : j.state), phase: l?.phase || j.phase || null, prog: l?.prog || j.prog || null, position: l?.position || null, requestedAt: j.requestedAt, startedAt: l?.startedAt || j.startedAt || null, runAt: l?.runAt || j.runAt || null, delivered: !j.node || !!j.deliveredAt, stopping: !!j.stopAsk };
}
export function activeTids() { sweep(); return load().jobs.map((j) => j.tid); }
function dropJobs(st, tid) {
  for (const j of st.jobs) if (j.tid === tid) { if (st.ready[tid]) noteRunning(st.ready[tid], j, Date.now()); if (!j.node) runner?.stop(j.runId); }   // 엣지 작업은 다음 동기화의 cancel 이 끊는다
  st.jobs = st.jobs.filter((x) => x.tid !== tid);
  for (const [k, v] of Object.entries(st.lost)) if (v.tid === tid) delete st.lost[k];
}
export function forgetTarget(tid) { const st = load(); delete st.ready[tid]; dropJobs(st, tid); latest.delete(tid); persist(); }
/** 접속처가 바뀌면 준비 상태 · 진행 중 작업을 지운다. 실행 간격은 남긴다. */
export function forgetReadiness(tid) { const st = load(); const r = st.ready[tid]; dropJobs(st, tid); if (r) st.ready[tid] = { lastExecAt: r.lastExecAt || null, lastSpan: r.lastSpan || null }; latest.delete(tid); persist(); }
/** 차트 띠 — 그 구간에 걸친 측정(끝난 것은 DB · 도는 것은 지금까지). */
export async function benchSpans(tids, from, to, now = Date.now()) {
  const out = [];
  for (const tid of tids) {
    for (const r of (await db.benchSpans(tid, from, to)) || []) out.push({ id: tid, from: r.at, to: r.ended, profile: r.profile, run: r.id });
    const j = load().jobs.find((x) => x.tid === tid);
    if (j?.runAt && isRunMode(j.mode) && j.runAt <= to) out.push({ id: tid, from: j.runAt, to: now, profile: j.mode, run: j.runId });
  }
  return out;
}
export function _resetForTest() { S = null; loadErr = ''; _readErr = ''; _reader.reset(); batch = null; latest.clear(); demoPast.clear(); hostSpans.clear(); runner = null; keysRef = null; spaceLow = () => false; }
export function _setRunnerForTest(r) { runner = r; }
