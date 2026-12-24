/**
 * cvp/cfgbak/worker.js — CVP 설정 백업 수집 · 엣지 전송(v3.60 — docs/design/cvp-config-backup).
 *
 * 흐름(법인 로컬 · 중앙 통합 — 루트 CLAUDE.md '백업은 법인 로컬'):
 *  ① 이 노드 몫 CVP(registry.serversForThisNode — 엣지 = 위임받은 것 · 중앙 = 직접 등록)를 하루 한 번(설정 runAt · 이 노드 현지 시각) 읽는다.
 *     CVP 마다 세션 하나 · 장비는 하나씩(사이에 쉼) · CVP 당 시한이 세션을 실제로 끊는다(withDeadline + signal) · CVP 끼리 동시 1~2.
 *  ② 원문은 이 함수 안에서만 다루고 곧바로 가린다(core.maskConfig) — 디스크 · 로그 · 상태 어디에도 원문을 쓰지 않는다.
 *  ③ 바뀐 판만 저장(store.addVersion — 같으면 확인 시각만). 실패는 장비 · CVP 상태로 남긴다(받지 못함 ≠ 같음).
 *  ④ 엣지는 끝나면 중앙으로 보낸다(pushCfgNow — 바뀐 판 + 상태 · gzip · 중앙이 받았다고 답한 판만 '보냄'). 0건이어도 상태를 보낸다.
 * 인증 실패는 CVP 수집과 같은 정지 기록(cvpAuthGuard)을 쓴다 — 정지 중이면 시도하지 않고, 로그인 401/403 이면 정지시킨다(자동 재시도 금지).
 * 재진입 가드(수동 요청과 공유) · 주기 타이머는 2분(받을 때인지만 본다).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { config } from '../../config.js';
import { envNonNegative } from '../../util/envNumber.js';
import { atomicWriteFileSync } from '../../util/atomicWrite.js';
import { registerStateFile } from '../../util/stateFiles.js';
import { startAdaptiveTimer } from '../../util/adaptiveTimer.js';
import { withDeadline } from '../../util/deadline.js';
import { poolSettled } from '../../util/pool.js';
import { createChangeLogger } from '../../util/logThrottle.js';
import { authStopView } from '../../util/authGuard.js';
import { readJsonCapped } from '../../util/readCapped.js';
import { agentNameHeader } from '../../util/agentNameHeader.js';
import { postNo503Retry } from '../../util/postNo503Retry.js';
import { readCentralReply } from '../../agent/centralReply.js';
import { classifyCentral404Body } from '../../agent/central404.js';
import { serversForThisNode, getServerWithSecret } from '../registry.js';
import { openSession } from '../client.js';
import { cvpAuthGuard, credOf, cvpResultDev } from '../poller.js';
import * as cvpdb from '../db.js';
import { isMockMode } from '../../mock/demo/flags.js';
import { isDemoId, demoSwitchSpecs } from '../../mock/demo/cvp.js';
import { demoConfigText, demoCfgAt, DEMO_CFG_DAYS } from '../../mock/demo/cvpCfg.js';
import { loadCfgSettings, onCfgSettingsChange } from './settings.js';
import { nodeKey } from './key.js';
import { maskConfig } from './core.js';
import { fetchRunningConfig, statusSummary, failKindOf, FAIL_TEXT } from './fetch.js';
import * as store from './store.js';

const gzipAsync = promisify(zlib.gzip);
const STATE_NAME = registerStateFile('cvp-cfgbak-state.json');
const STATE_FILE = () => path.join(config.configDir, STATE_NAME);
const warnLog = createChangeLogger({ windowMs: 30 * 60_000, maxKeys: 256 });
export const TICK_MS = 2 * 60_000;
/** 엣지가 지문 키를 기다리는 최대 시간(분 — 받을 시각 뒤). */
export const KEY_WAIT_MIN = 6 * 60;
/** 장비 사이 쉼(CVP 를 한꺼번에 두드리지 않게). */
export const DEVICE_GAP_MS = envNonNegative(process.env.CVP_CFG_GAP_MS, 300, { max: 60_000 });   // 0 = 쉬지 않음(시험)
/** CVP 당 시한 = 기본 + 장비당(상한 60분). */
export const CVP_BASE_MS = 60_000;
export const PER_DEVICE_MS = 20_000;
export const CVP_MAX_MS = 60 * 60_000;
export const cvpBudgetMs = (n) => Math.min(CVP_MAX_MS, CVP_BASE_MS + Math.max(0, n) * PER_DEVICE_MS);

let _busy = false;
let _timer = null;
let _last = null;          // 마지막 실행 요약(상태 화면)
let _state = null;         // { lastRunDay, lastRunAt, lastMailDay }
const _prefer = new Map(); // cvpId → 지난번에 된 후보 id

function loadState() {
  if (_state) return _state;
  try { const j = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')); _state = j && typeof j === 'object' && !Array.isArray(j) ? j : {}; }
  catch { _state = {}; }
  return _state;
}
export function saveCfgState(patch) {
  const next = { ...loadState(), ...patch };
  try { atomicWriteFileSync(STATE_FILE(), JSON.stringify(next), { mode: 0o600 }); _state = next; }
  catch (e) { _state = next; console.warn(`[cvp-cfgbak] 상태 파일 저장 실패: ${e.message}`); }
  return next;
}
export function cfgState() { return { ...loadState() }; }

/** 현지 날짜 · 분(순수 — 테스트가 시계를 준다). */
export function localDayOf(now) { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export function localMinuteOf(now) { const d = new Date(now); return d.getHours() * 60 + d.getMinutes(); }
const minuteOfHm = (hm) => { const [h, m] = String(hm || '00:00').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
/** 받을 때인가(순수) — 오늘 받은 적이 없고 지금 현지 시각이 runAt 을 지났다. */
export function cfgDue({ now, runAt, lastRunDay }) {
  return lastRunDay !== localDayOf(now) && localMinuteOf(now) >= minuteOfHm(runAt);
}

/** 이 노드에서 이번에 다룰 CVP(데모 규칙 — 실제 모드는 데모 CVP 에 접속하지 않는다). */
function targetServers(only) {
  const all = isMockMode() ? serversForThisNode() : serversForThisNode().filter((s) => !isDemoId(s.id));
  const ids = only?.length ? new Set(only.map((o) => String(o.cvpId))) : null;
  return ids ? all.filter((s) => ids.has(String(s.id))) : all;
}
const demoActive = () => isMockMode() && serversForThisNode().some((s) => isDemoId(s.id));

/**
 * 한 번 실행(주기 · 수동 공용). only = [{cvpId, key?}] (key 없으면 그 CVP 전부).
 * @returns {Promise<{ok:boolean, busy?:boolean, skipped?:boolean, reason?:string, cvps?:number, read?:number, changed?:number, failed?:number}>}
 */
export async function runCfgBackupOnce({ manual = false, only = null, trigger = manual ? 'manual' : 'timer', now = Date.now() } = {}) {
  const settings = loadCfgSettings();
  if (!settings.enabled && !manual && !demoActive()) return { ok: false, skipped: true, reason: '설정 백업이 꺼져 있습니다' };
  if (_busy) return { ok: false, busy: true, reason: '설정 백업이 이미 진행 중입니다' };
  _busy = true;
  const t0 = Date.now();
  try {
    // 저장 설정은 꺼져 있는데 데모 CVP 때문에 도는 주기는 **데모 CVP 만**(사람이 등록한 CVP 에 로그인하지 않게 — poller.js v2.719 R1-06 과 같은 규칙)
    const demoScope = isMockMode() && !settings.enabled && !manual;
    const servers = targetServers(only).filter((s) => !demoScope || isDemoId(s.id));
    const byCvp = new Map();
    for (const o of only || []) { if (!byCvp.has(String(o.cvpId))) byCvp.set(String(o.cvpId), new Set()); if (o.key) byCvp.get(String(o.cvpId)).add(String(o.key)); }
    const k = nodeKey();
    const res = await poolSettled(servers, 2, (s) => runOne(s, { settings, key: k, keys: byCvp.get(String(s.id)) || null, manual, now }));
    const sum = { cvps: servers.length, read: 0, changed: 0, same: 0, failed: 0, skipped: 0 };
    for (const r of res) {
      if (r.status !== 'fulfilled') { sum.failed += 1; console.warn(`[cvp-cfgbak] 실행 중 예외: ${r.reason?.message || r.reason}`); continue; }
      for (const f of ['read', 'changed', 'same', 'failed', 'skipped']) sum[f] += r.value[f] || 0;
    }
    _last = { at: Date.now(), trigger, durationMs: Date.now() - t0, keyGen: k?.gen || null, ...sum };
    if (!only) saveCfgState({ lastRunDay: localDayOf(now), lastRunAt: Date.now() });
    if (!only || !only.length) console.log(`[cvp-cfgbak] 설정 백업: CVP ${sum.cvps} · 읽음 ${sum.read} · 바뀜 ${sum.changed} · 실패 ${sum.failed}${k ? '' : ' · 지문 키 없음(비밀 줄 비교 불가)'}`);
    try { await store.pruneVersions({ retentionDays: settings.retentionDays, maxVersions: settings.maxVersions, keepUnpushed: !!config.agent.centralUrl }); } catch (e) { console.warn(`[cvp-cfgbak] 보존 정리 실패: ${e.message}`); }
    if (config.agent.centralUrl) pushCfgNow().catch((e) => console.warn(`[cvp-cfgbak] 수집 뒤 push 실패: ${e.message}`));
    return { ok: true, ..._last };
  } finally { _busy = false; }
}

async function runOne(srv, { settings, key, keys, manual, now }) {
  const full = getServerWithSecret(srv.id) || srv;
  const out = { read: 0, changed: 0, same: 0, failed: 0, skipped: 0 };
  const rows = (await cvpdb.listDeviceRows({ agent: cvpdb.LOCAL_AGENT, cvpId: full.id })).rows || [];
  const devs = rows.filter((d) => !keys || !keys.size || keys.has(String(d.key)))
    .map((d) => ({ key: d.key, serial: d.serial || '', mac: d.info?.mac || '', hostname: d.hostname || '' }));
  const at = Date.now();
  if (!devs.length) {
    await store.noteState('', full.id, '', { lastTryAt: at, errKind: 'no-devices', err: 'CVP 수집이 아직 장비 목록을 만들지 않았습니다(장비 목록이 있어야 설정을 받습니다)' });
    return out;
  }
  // 데모 CVP — 접속하지 않고 합성 글을 같은 가림 · 저장 경로로
  if (isMockMode() && isDemoId(full.id)) return runDemo(full, devs, { settings, key, now, out });
  if (!manual) {
    const stop = cvpAuthGuard.authStopFor(credOf(full));
    if (stop) {
      const why = `인증 실패로 멈춤 — ${authStopView(stop)?.reason || '자격증명을 확인하세요'}`;
      await store.noteState('', full.id, '', { lastTryAt: at, errKind: 'auth-stopped', err: why });
      await markDevices(full.id, devs, 'auth-stopped', why);   // 반증 C8: 장비 줄에도 — CVP 단위로만 적으면 장비가 '같음' 으로 보였다
      out.skipped = devs.length;
      return out;
    }
  }
  let anyOk = false; let usedPath = _prefer.get(full.id) || null;
  const statusAll = {};
  const done = new Set();   // 이번에 시도를 마친 장비(시한 · 연결 실패로 끊기면 나머지는 '받지 못함' 으로 적는다 — 반증 C8)
  try {
    await withDeadline(cvpBudgetMs(devs.length), async (signal) => {
      const sess = await openSession(full, { signal });
      try {
        for (const d of devs) {
          if (signal.aborted) break;
          done.add(String(d.key));
          let r;
          try { r = await fetchRunningConfig(sess, d, _prefer.get(full.id) || null); }
          catch (e) { if (signal.aborted) throw e; r = { ok: false, kind: 'conn', statuses: {} }; }
          if (r.ok) {
            _prefer.set(full.id, r.path); usedPath = r.path; anyOk = true;
            const m = maskConfig(r.text, { words: settings.extraWords, key: key?.key || null });
            r = null;   // 원문은 여기서 놓는다
            if (!m.ok) { out.failed += 1; await store.noteState('', full.id, d.key, { hostname: d.hostname, lastTryAt: Date.now(), errKind: m.reason, err: FAIL_TEXT[m.reason] || m.reason }); continue; }
            const s = await store.addVersion({ agent: '', cvpId: full.id, key: d.key, hostname: d.hostname, masked: m, at: Date.now() });
            if (s.ok) { out.read += 1; if (s.same) out.same += 1; else out.changed += 1; }
            else { out.failed += 1; }
          } else {
            out.failed += 1;
            Object.assign(statusAll, r.statuses);
            await store.noteState('', full.id, d.key, { hostname: d.hostname, lastTryAt: Date.now(), errKind: r.kind, err: `${FAIL_TEXT[r.kind] || r.kind}${Object.keys(r.statuses).length ? ` — ${statusSummary(r.statuses)}` : ''}` });
          }
          if (DEVICE_GAP_MS) await new Promise((res) => { setTimeout(res, DEVICE_GAP_MS); });
        }
      } finally { try { await sess.logout(); } catch { /* */ } }
    }, '설정 백업 시한 초과');
  } catch (e) {
    const auth = !!e?.authFailed;
    if (auth) cvpAuthGuard.markAuthStopped(full.id, cvpResultDev(full), e.message);
    const kind = auth ? 'auth' : /시한/.test(String(e?.message)) ? 'timeout' : 'conn';
    if (warnLog(`${full.id}|${kind}`, e?.message)) console.warn(`[cvp-cfgbak] ${full.name || full.id}: ${FAIL_TEXT[kind]} — ${String(e?.message || e).slice(0, 200)}`);
    await store.noteState('', full.id, '', { lastTryAt: Date.now(), ...(anyOk ? { lastOkAt: Date.now(), path: usedPath } : {}), errKind: kind, err: `${FAIL_TEXT[kind]} — ${String(e?.message || e).slice(0, 300)}` });
    const left = devs.filter((d) => !done.has(String(d.key)));
    await markDevices(full.id, left, kind, `${FAIL_TEXT[kind]}(CVP 단위) — ${String(e?.message || e).slice(0, 200)}`);
    out.failed += left.length;
    return out;
  }
  // CVP 단위 줄: 읽은 경로 · 모두 실패면 후보별 상태(값 없음)
  if (anyOk) await store.noteState('', full.id, '', { lastTryAt: Date.now(), lastOkAt: Date.now(), path: usedPath, errKind: null, err: null, failCount: 0 });
  else {
    const kind = failKindOf(statusAll);
    await store.noteState('', full.id, '', { lastTryAt: Date.now(), errKind: kind, err: `${FAIL_TEXT[kind] || kind}${Object.keys(statusAll).length ? ` — ${statusSummary(statusAll)}` : ''}` });
    if (warnLog(`${full.id}|none`, kind)) console.warn(`[cvp-cfgbak] ${full.name || full.id}: 장비 설정을 하나도 받지 못했습니다 — ${statusSummary(statusAll) || kind}`);
  }
  return out;
}

/** 장비 줄에 실패를 적는다(시도하지 못한 장비 — CVP 단위 실패). */
async function markDevices(cvpId, devs, kind, err) {
  for (const d of devs) await store.noteState('', cvpId, d.key, { hostname: d.hostname, lastTryAt: Date.now(), errKind: kind, err });
}

async function runDemo(full, devs, { settings, key, now, out }) {
  const specs = new Map(demoSwitchSpecs(full).map((s) => [String(s.key), s]));
  const idx = Number(String(full.id).replace(/\D+/g, '')) || 1;
  const last = Math.max(0, ...[...specs.values()].map((x) => x.i));
  for (const d of devs) {
    const sw = specs.get(String(d.key));
    if (!sw) continue;
    // 데모의 '받지 못한 장비'(CVP 마다 마지막 한 대)는 주기 실행에서도 받지 못한 채로 둔다(시드와 같은 규칙 — 화면이 그 상태를 보여 줄 수 있게)
    if (sw.i === last) { out.failed += 1; await store.noteState('', full.id, d.key, { hostname: d.hostname, lastTryAt: Date.now(), errKind: 'timeout', err: '시간 초과 — CVP 응답이 3번 이어서 늦었습니다(데모)' }); continue; }
    const m = maskConfig(demoConfigText(sw, idx, 0), { words: settings.extraWords, key: key?.key || null });
    if (!m.ok) continue;
    const s = await store.addVersion({ agent: '', cvpId: full.id, key: d.key, hostname: d.hostname, masked: m, at: Math.min(now, Date.now()), demo: true });
    if (s.ok) { out.read += 1; if (s.same) out.same += 1; else out.changed += 1; }
  }
  await store.noteState('', full.id, '', { lastTryAt: Date.now(), lastOkAt: Date.now(), path: 'cvpservice', errKind: null, err: null, failCount: 0 });
  return out;
}

/**
 * 데모 시드(mock 전용 · 한 번) — 지난 30일의 판을 만든다(기준 판 · 받지 못한 장비 · 기준 없는 장비 포함). 판이 이미 있으면 하지 않는다.
 */
let _demoSeeded = false;
export async function seedDemoCfg({ now = Date.now() } = {}) {
  if (!isMockMode() || _demoSeeded) return { seeded: false };
  const servers = serversForThisNode().filter((s) => isDemoId(s.id));
  if (!servers.length) return { seeded: false, reason: 'no-demo-cvp' };
  const have = await store.listStates();
  if ((have.rows || []).some((r) => isDemoId(r.cvpId))) { _demoSeeded = true; return { seeded: false, reason: 'exists' }; }
  const settings = loadCfgSettings();
  const k = nodeKey();
  let n = 0;
  for (const srv of servers) {
    const idx = Number(String(srv.id).replace(/\D+/g, '')) || 1;
    const specs = demoSwitchSpecs(srv);
    for (const sw of specs) {
      // 받지 못한 장비(CVP 마다 마지막 한 대 — 사흘 전까지만 받음) · 기준 없는 장비(CVP 3 의 스파인)
      const failing = sw.i === specs.length;
      for (const day of DEMO_CFG_DAYS) {
        if (failing && day > -3) continue;
        const at = Math.min(demoCfgAt(now, day, sw), now - 60_000);
        const m = maskConfig(demoConfigText(sw, idx, day), { words: settings.extraWords, key: k?.key || null });
        if (!m.ok) continue;
        const r = await store.addVersion({ agent: '', cvpId: srv.id, key: sw.key, hostname: sw.hostname, masked: m, at, demo: true });
        if (r.ok && !r.same) n += 1;
        if (day === -30 && r.ok && !(idx === 3 && sw.role === 'spine')) await store.setBase('', srv.id, sw.key, r.id, { by: 'demo', note: '월간 점검', at });
      }
      if (failing) await store.noteState('', srv.id, sw.key, { hostname: sw.hostname, lastTryAt: now - 30 * 60_000, errKind: 'timeout', err: '시간 초과 — CVP 응답이 3번 이어서 늦었습니다(데모)', failCount: 3 });
    }
    await store.noteState('', srv.id, '', { lastTryAt: now - 30 * 60_000, lastOkAt: now - 30 * 60_000, path: 'cvpservice', errKind: null, err: null, failCount: 0 });
  }
  _demoSeeded = true;
  console.log(`[mock] CVP 설정 백업 데모 시드: 판 ${n}개`);
  return { seeded: true, versions: n };
}

/* ── '지금 받기' 요청(중앙 → 엣지) ─────────────────────────────────────────── */

const _requests = new Map(); // agent → [{cvpId, key, at}]
export const REQUEST_TTL_MS = 30 * 60_000;
/** 중앙: 엣지 위임 CVP 의 '지금 받기' 를 담아 둔다(cvp-config pull 이 가져간다). */
const agentQ = (a) => String(a || '').trim().toLowerCase();   // 반증 C10: 엣지 이름은 대소문자를 가리지 않는다(소유 판정 agentKeyEq 와 같게)
export function queueCfgRequest(agent, cvpId, key = '') {
  const a = agentQ(agent);
  const list = (_requests.get(a) || []).filter((r) => Date.now() - r.at < REQUEST_TTL_MS && !(r.cvpId === cvpId && r.key === key));
  list.push({ cvpId: String(cvpId), key: String(key || ''), at: Date.now() });
  _requests.set(a, list.slice(-50));
}
export function takeCfgRequests(agent) {
  const a = agentQ(agent);
  const list = (_requests.get(a) || []).filter((r) => Date.now() - r.at < REQUEST_TTL_MS);
  _requests.delete(a);
  return list.map((r) => ({ cvpId: r.cvpId, ...(r.key ? { key: r.key } : {}) }));
}
export function hasCfgRequest(cvpId) {
  for (const list of _requests.values()) if (list.some((r) => r.cvpId === String(cvpId) && Date.now() - r.at < REQUEST_TTL_MS)) return true;
  return false;
}
/** 엣지: 중앙이 내려보낸 요청을 실행(이 엣지 몫만 — 등록부가 원천). 바쁘면 다음 pull 에 다시 오지 않으므로 한 번 기다렸다 한다. */
export function runCfgRequests(reqs) {
  const mine = new Set(serversForThisNode().map((s) => String(s.id)));
  const only = (Array.isArray(reqs) ? reqs : []).filter((r) => r && typeof r.cvpId === 'string' && mine.has(r.cvpId))
    .slice(0, 20).map((r) => ({ cvpId: r.cvpId, ...(typeof r.key === 'string' && r.key ? { key: r.key.slice(0, 200) } : {}) }));
  if (!only.length) return Promise.resolve({ ok: false, reason: 'none' });
  const go = (tries) => runCfgBackupOnce({ manual: true, only, trigger: 'central-request' }).then((r) => {
    if (r.busy && tries > 0) return new Promise((res) => { setTimeout(() => res(go(tries - 1)), 60_000); });
    return r;
  });
  return go(5);
}

/* ── 엣지 → 중앙 push ─────────────────────────────────────────────────────── */

export const PUSH_MAX_ROUNDS = 20;
export const UNSUPPORTED_HOLD_MS = 6 * 3600_000;
let _pushing = null;
let _unsupportedAt = 0;
let _refusedUntil = 0;   // 반증 C6: 중앙이 보낸 판을 하나도 받지 않았으면 한 시간 쉰다(같은 본문을 2분마다 다시 보내지 않게)
export const REFUSED_HOLD_MS = 60 * 60_000;
let _lastPush = null;
/** 중앙 답 → 받은 판(엣지 판 번호) 목록 · 구버전 중앙 판정(순수). */
export function cfgAckOf(reply) {
  const sv = reply && typeof reply === 'object' ? reply.saved : null;
  if (!sv || typeof sv !== 'object') return { kind: 'unknown', ids: [] };
  if (!sv.cfg || typeof sv.cfg !== 'object' || !Array.isArray(sv.cfg.ids)) return { kind: 'old-central', ids: [] };
  return { kind: 'acked', ids: sv.cfg.ids.filter((x) => Number.isInteger(x) && x > 0) };
}
export function pushCfgNow() {
  if (!config.agent.centralUrl || !config.agent.centralToken) return Promise.resolve({ ok: false, reason: 'push 비활성화' });
  if (_pushing) return _pushing;
  _pushing = pushInner().finally(() => { _pushing = null; });
  return _pushing;
}
async function pushInner() {
  if (_unsupportedAt && Date.now() - _unsupportedAt < UNSUPPORTED_HOLD_MS) return { ok: false, held: true, reason: '구버전 중앙(설정 백업 수신 없음) — 보류 중' };
  const k = nodeKey();
  let sent = 0; let rounds = 0;
  try {
    for (;;) {
      rounds += 1;
      const states = rounds === 1 ? ((await store.localStates()).rows || []).slice(0, 20_000) : [];
      const mine = serversForThisNode().map((x) => String(x.id));
      const up = await store.unpushed({ cvpIds: mine });
      if (up.unavailable) throw new Error('로컬 설정 백업 DB 를 열지 못했습니다');
      const body = { agent: config.agent.name, keyGen: k?.gen || null, states, versions: up.rows };
      const json = Buffer.from(JSON.stringify(body));
      const payload = await gzipAsync(json);
      const h = { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', ...agentNameHeader(config.agent.name), 'X-Central-Token': config.agent.centralToken };
      const res = await postNo503Retry(`${config.agent.centralUrl}/api/central/cvp-cfg?agent=${encodeURIComponent(config.agent.name || '')}`, { method: 'POST', headers: h, body: payload, timeoutMs: 120_000 }, { retries: 2 });
      if (res.status === 404) {
        let b = null; try { b = await readJsonCapped(res, 64 * 1024, '중앙 404'); } catch { /* */ }
        _unsupportedAt = Date.now();
        throw new Error(`cvp-cfg ← ${classifyCentral404Body(b).reason} — ${Math.round(UNSUPPORTED_HOLD_MS / 3600_000)}시간 동안 보내지 않습니다`);
      }
      if (!res.ok) {
        let b = null; try { b = await readJsonCapped(res, 64 * 1024, '중앙 오류 응답'); } catch { try { await res.body?.cancel?.(); } catch { /* */ } }
        throw new Error(`cvp-cfg ← HTTP ${res.status}${b?.reason ? ` — ${String(b.reason).slice(0, 300)}` : ''}`);
      }
      const reply = await readCentralReply(res);
      const ack = cfgAckOf(reply);
      if (ack.kind === 'old-central') { _unsupportedAt = Date.now(); throw new Error('중앙이 설정 백업을 받았다고 답하지 않았습니다(구버전 중앙으로 보입니다)'); }
      if (ack.ids.length) { await store.markPushed(ack.ids); sent += ack.ids.length; }
      _unsupportedAt = 0;
      const sentIds = new Set(up.rows.map((r) => r.srcId));
      const refused = [...sentIds].filter((id) => !ack.ids.includes(id)).length;
      if (refused && warnLog('refused', String(refused))) console.warn(`[cvp-cfgbak] 중앙이 판 ${refused}개를 받지 않았습니다(위임 · 모양 확인 — 다음 push 에 다시 보냅니다)`);
      if (up.rows.length && refused === up.rows.length) _refusedUntil = Date.now() + REFUSED_HOLD_MS; else if (ack.ids.length) _refusedUntil = 0;
      if (!up.rows.length || !up.left || refused === up.rows.length || rounds >= PUSH_MAX_ROUNDS) break;
    }
    await store.pruneEdgePushed(3).catch(() => {});
    _lastPush = { at: Date.now(), ok: true, sent, rounds };
    return { ok: true, sent };
  } catch (e) {
    _lastPush = { at: Date.now(), ok: false, error: String(e?.message || e).slice(0, 300), sent };
    if (warnLog('push', _lastPush.error)) console.warn(`[cvp-cfgbak] 중앙 push 실패: ${_lastPush.error}`);
    return { ok: false, reason: _lastPush.error, sent };
  }
}

/* ── 타이머 · 상태 ───────────────────────────────────────────────────────── */

async function tick() {
  const settings = loadCfgSettings();
  if (isMockMode()) await seedDemoCfg().catch((e) => console.warn(`[cvp-cfgbak] 데모 시드 실패: ${e.message}`));
  const st = loadState();
  if ((settings.enabled || demoActive()) && cfgDue({ now: Date.now(), runAt: settings.runAt, lastRunDay: st.lastRunDay })) {
    // 반증 C12: 엣지가 아직 지문 키를 못 받았으면(기동 직후 pull 실패) 받을 때를 늦춘다 — 키 없이 받으면 그날 비밀 줄 비교가 끊긴다. 6시간 지나도 없으면 키 없이 받는다.
    if (config.agent.centralUrl && !nodeKey() && localMinuteOf(Date.now()) - minuteOfHm(settings.runAt) < KEY_WAIT_MIN) return;
    await runCfgBackupOnce({ trigger: 'timer' });
  } else if (config.agent.centralUrl) {
    // 받을 때가 아니어도 못 보낸 판 · 상태는 보낸다(중앙 재시작 · 일시 실패 뒤)
    const up = await store.unpushed({ maxRows: 1, cvpIds: serversForThisNode().map((x) => String(x.id)) }).catch(() => ({ rows: [] }));
    const due = ((up.rows || []).length > 0 && Date.now() >= _refusedUntil) || !_lastPush || Date.now() - _lastPush.at > 60 * 60_000;
    if (due) await pushCfgNow();
  }
}
export function startCfgBackupWorker() {
  if (_timer) return;
  _timer = startAdaptiveTimer(() => TICK_MS, () => tick(), { firstDelayMs: 90_000, name: 'CVP 설정 백업', subscribe: onCfgSettingsChange });
}
/** 상태(서비스 점검 · edgelog — 하루 한 번이라 주기는 24시간: 정체 경계 = 주기 × 2). */
export function cfgWorkerStatus() {
  const s = loadCfgSettings();
  const st = loadState();
  return { enabled: s.enabled || demoActive(), ...(demoActive() ? { demo: true } : {}), runAt: s.runAt, intervalMs: 86_400_000, running: _busy, busy: _busy,
    lastRun: _last?.at ?? st.lastRunAt ?? null, last: _last, lastRunDay: st.lastRunDay || null, ...(config.agent.centralUrl ? { push: _lastPush } : {}) };
}
export function isCfgBusy() { return _busy; }
/** 엣지 push 상태(edgelog 등재 — 마지막 시도 · 성공 · 보낸 판 수 · 구버전 중앙 보류). */
export function cfgPushStatus() { return { ...(_lastPush || {}), ...(_unsupportedAt ? { heldSince: _unsupportedAt } : {}), ...(_refusedUntil > Date.now() ? { refusedHoldUntil: _refusedUntil } : {}) }; }
export function _resetCfgWorkerForTest() { _busy = false; _last = null; _state = null; _prefer.clear(); _requests.clear(); _demoSeeded = false; _unsupportedAt = 0; _refusedUntil = 0; _lastPush = null; _pushing = null; }
