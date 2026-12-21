/**
 * perf/cpuProfile.js — 메인 스레드 CPU 프로파일: 직접 실행 · 자동 채취 · 요약 보관(설계 `docs/design/cpu-stability` R1).
 *
 * 사용자 신고(2026-12-16): "node 프로세스 한 개의 CPU 사용률이 많이 높다". 운영 규모 목 측정으로는 재현되지 않았고
 *   (유휴 3.2% · 사용자 40명 9.8%), 포탈에는 '높았던 순간 무엇이 CPU 를 썼나' 를 남기는 수단이 없었다. 이 모듈이 그 수단이다.
 *
 *  - 직접 실행: 관리자가 '설정 › 서버 성능 측정 › CPU' 에서 5~60초. **동시 1건**(재진입 가드 — 진행 중이면 busy).
 *  - 자동 채취: 30초 창의 메인 스레드 사용률(없으면 ELU)이 임계 이상인 창이 N개 이어지면 1회.
 *    간격 하한(분) · 하루 상한(포탈 날짜) · 끔 — 상시 고부하에서도 하루 상한 이상 돌지 않는다.
 *  - 채취 · 요약은 워커(`cpuProfileWorker.js`)가 한다. 이 모듈은 요약만 받아 파일에 남긴다(최근 30건 · 원자 쓰기 · 손상 보존).
 *  - 실패는 기록하고 서비스에 영향을 주지 않는다(`lastError`).
 */
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { config } from '../config.js';
import { atomicWriteFileSync, safeLoadText } from '../util/atomicWrite.js';
import { readJsonFile } from '../util/jsonFileRead.js';   // 읽기 오류 ≠ 손상 ≠ 없음(97 · 134회차 규약 — existsSync 로 가르지 않는다)
import { dayKey } from '../util/dayKey.js';
import { loadPerfSettings } from './settings.js';

const FILE = path.join(config.configDir, 'perf-cpu-profiles.json');
export const KEEP = 30;
const HARD_EXTRA_MS = 30_000;   // 채취 길이 + 이만큼 지나도 워커가 답하지 않으면 끊는다

let running = null;      // { id, startedAt, seconds, reason, by }
let lastError = null;    // { at, error }
let cache = null;        // 보관 요약 배열(최신 먼저)
let readBlocked = null;  // 읽기 오류(EACCES 등)면 그 코드 — 이 동안은 파일을 덮지 않는다(원본이 멀쩡할 수 있다)
let streak = 0;          // 임계 이상 창 연속 수
let lastAutoAt = 0;
let autoDay = ''; let autoToday = 0;
let autoSkipped = { cooldown: 0, daily: 0, busy: 0 };
let workerFactory = () => new Worker(new URL('./cpuProfileWorker.js', import.meta.url));
/*
 * ⚠⚠ 상주 워커 하나(2026-12-16 실측 — cpuProfileWorker.js 머리말): 채취마다 워커를 만들고 끝내면, 인스펙터 세션을 가진 워커가 끝나는
 *   순간과 메인의 세션 삭제가 겹쳐 **프로세스 전체가 SIGABRT 로 죽었다**(Node 22 코어 경합 · 부하 시 10회 중 4회). 그래서 워커는
 *   한 번만 만들고 **terminate 하지 않는다**(unref — 종료를 막지 않는다). 시한 초과면 그 채취만 실패로 적고 늦게 온 답은 id 로 버린다.
 *   워커가 스스로 죽으면(error · exit) 다음 채취 때 새로 만든다.
 */
let worker = null;
let pending = null;      // { id, resolve } — 진행 중 채취 하나
function ensureWorker() {
  if (worker) return worker;
  const w = workerFactory();
  w.unref?.();
  w.on('message', (m) => { if (pending && m && m.id === pending.id) pending.resolve(m); });
  const down = (why) => { if (worker === w) worker = null; if (pending) pending.resolve({ id: pending.id, ok: false, error: why }); };
  w.on('error', (e) => down(`워커 오류: ${e?.message || e}`));
  w.on('exit', (code) => down(`워커가 끝났습니다(code ${code})`));
  worker = w;
  return w;
}

function load() {
  if (cache) return cache;
  const r = readJsonFile(FILE);
  if (r.kind === 'read-error') {
    // 못 읽음 — 빈 목록을 보이되 기억하지 않고(다음 호출이 다시 읽는다) 저장도 막는다(멀쩡한 원본을 덮지 않게).
    readBlocked = String(r.error?.code || 'read-error');
    return [];
  }
  readBlocked = null;
  cache = [];
  if (r.kind === 'ok' && Array.isArray(r.value?.items)) cache = r.value.items.filter((x) => x && typeof x === 'object' && x.id).slice(0, KEEP);
  else if (r.kind === 'corrupt') console.warn(`[perf-cpu] 프로파일 기록이 손상이라 .corrupt 로 보존하고 빈 목록으로 시작합니다: ${safeLoadText(r.error) || '사유 미상'}`);
  return cache;
}
function save() {
  if (!cache || readBlocked) { lastError = { at: Date.now(), error: `기록 파일을 읽지 못해(${readBlocked || '미상'}) 저장하지 않았습니다 — 원본을 덮지 않습니다` }; return; }
  try { atomicWriteFileSync(FILE, JSON.stringify({ items: cache }), { mode: 0o600 }); }
  catch (e) { lastError = { at: Date.now(), error: `기록 저장 실패: ${String(e?.message || e).slice(0, 200)}` }; }
}

/** 목록(머리만 — 표). 상세는 getCpuProfile. */
export function listCpuProfiles() {
  return load().map((x) => ({
    id: x.id, at: x.at, reason: x.reason, by: x.by || null, seconds: x.seconds, busyPct: x.busyPct ?? null, gcPct: x.gcPct ?? null,
    topOwner: x.owners?.[0] || null, topFunction: x.functions?.[0] || null, cpu: x.cpu || null, trigger: x.trigger || null,
  }));
}
export function getCpuProfile(id) { return load().find((x) => x.id === String(id)) || null; }
export function clearCpuProfiles() { const n = load().length; if (!cache) return 0; cache = []; save(); return n; }

/** 화면 · 서비스 점검용 상태. */
export function cpuProfileStatus() {
  const st = loadPerfSettings();
  return {
    running: running ? { ...running, untilMs: running.startedAt + running.seconds * 1000 } : null,
    lastError,
    auto: {
      enabled: !!st.cpuAutoProfile, pct: st.cpuAutoPct, windows: st.cpuAutoWindows, cooldownMin: st.cpuAutoCooldownMin,
      perDay: st.cpuAutoPerDay, seconds: st.cpuProfileSeconds, streak, lastAutoAt: lastAutoAt || null, today: autoToday, skipped: { ...autoSkipped },
    },
    count: load().length, fileError: readBlocked,
  };
}

/**
 * 채취 시작(비동기로 진행 — 끝나면 기록에 들어간다). 진행 중이면 { ok:false, busy:true }.
 * @param cpu  그 순간의 30초 창 CPU(표에 함께 남긴다 — 프로파일은 메인 스레드만 보므로 libuv · GC 보조 몫은 이 값으로 읽는다)
 */
export function startCpuProfile({ seconds = 20, reason = 'manual', by = '', trigger = null, cpu = null } = {}) {
  if (running) return { ok: false, busy: true, running: { ...running } };
  const sec = Math.max(5, Math.min(60, Math.round(Number(seconds) || 20)));
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  running = { id, startedAt: Date.now(), seconds: sec, reason, by: by || null };
  let w;
  try { w = ensureWorker(); } catch (e) {
    running = null; lastError = { at: Date.now(), error: `워커 시작 실패: ${String(e?.message || e).slice(0, 200)}` };
    return { ok: false, error: lastError.error };
  }
  let settled = false;
  const finish = (msg) => {
    if (settled) return; settled = true;
    clearTimeout(hard);
    pending = null;
    const r = running; running = null;
    if (!msg?.ok || !msg.summary) {
      lastError = { at: Date.now(), error: String(msg?.error || '알 수 없는 오류').slice(0, 300) };
      try { console.warn(`[perf-cpu] CPU 프로파일 채취 실패(${r?.reason}): ${lastError.error}`); } catch { /* */ }
      return;
    }
    const rec = { id: r.id, at: r.startedAt, reason: r.reason, by: r.by, trigger, cpu, ...msg.summary };
    load();
    if (!cache) { lastError = { at: Date.now(), error: `기록 파일을 읽지 못해(${readBlocked || '미상'}) 이번 결과를 남기지 못했습니다` }; return; }
    cache.unshift(rec);
    if (cache.length > KEEP) cache.length = KEEP;
    save();
    lastError = null;
    const o = rec.owners?.[0];
    try { console.log(`[perf-cpu] CPU 프로파일 ${r.reason === 'auto' ? '자동 ' : ''}채취 ${rec.seconds}초 — 메인 바쁨 ${rec.busyPct ?? '?'}% · GC ${rec.gcPct ?? '?'}%${o ? ` · 최다 ${o.name} ${o.pct}%` : ''}`); } catch { /* */ }
  };
  const hard = setTimeout(() => finish({ ok: false, error: `워커가 ${sec + HARD_EXTRA_MS / 1000}초 안에 끝나지 않았습니다(중단)` }), sec * 1000 + HARD_EXTRA_MS);
  hard.unref?.();
  pending = { id, resolve: finish };
  try { w.postMessage({ type: 'capture', id, seconds: sec, intervalUs: 1000 }); } catch (e) { finish({ ok: false, error: `워커에 보내지 못했습니다: ${e?.message || e}` }); return { ok: false, error: lastError?.error }; }
  return { ok: true, started: true, id, seconds: sec, untilMs: running.startedAt + sec * 1000 };
}

/**
 * 30초 창마다(util/loopLag.js) 부른다 — 자동 채취 판정. 바쁨 지표는 메인 스레드 사용률(리눅스), 없으면 ELU.
 * @returns 자동 채취를 시작했으면 그 결과, 아니면 null
 */
export function onCpuWindow(win, { now = Date.now() } = {}) {
  try {
    const st = loadPerfSettings();
    const busy = Number.isFinite(win?.mainPct) ? win.mainPct : Number.isFinite(win?.eluPct) ? win.eluPct : null;
    if (busy == null) return null;               // 못 읽은 창은 연속을 끊지도 잇지도 않는다
    if (busy >= st.cpuAutoPct) streak += 1; else { streak = 0; return null; }
    if (!st.cpuAutoProfile || streak < st.cpuAutoWindows) return null;
    const day = dayKey(now);
    if (day !== autoDay) { autoDay = day; autoToday = 0; }
    if (lastAutoAt && now - lastAutoAt < st.cpuAutoCooldownMin * 60_000) { autoSkipped.cooldown += 1; return null; }
    if (autoToday >= st.cpuAutoPerDay) { autoSkipped.daily += 1; return null; }
    if (running) { autoSkipped.busy += 1; return null; }
    const r = startCpuProfile({
      seconds: st.cpuProfileSeconds, reason: 'auto',
      trigger: { busyPct: busy, metric: Number.isFinite(win?.mainPct) ? 'main' : 'elu', windows: streak, thresholdPct: st.cpuAutoPct },
      cpu: pickCpu(win),
    });
    if (r.ok) { lastAutoAt = now; autoToday += 1; streak = 0; }
    return r;
  } catch { return null; }
}

/** 창 기록에서 CPU 필드만(표 · 기록용). */
export function pickCpu(win) {
  if (!win) return null;
  const o = {};
  for (const k of ['cpuPct', 'cpuUserPct', 'cpuSysPct', 'mainPct', 'libuvPct', 'otherPct', 'eluPct']) o[k] = Number.isFinite(win[k]) ? win[k] : null;
  return o;
}

/**
 * 상주 워커 정리 — 테스트 · 도구 전용(운영은 process.exit 로 끝난다). 세션을 끊게 하고 답을 받은 뒤 잠시 기다려 terminate 한다
 * (세션 삭제와 워커 해제가 겹치면 Node 가 프로세스를 abort 한다 — cpuProfileWorker.js 머리말).
 */
export async function closeCpuProfiler({ waitMs = 200 } = {}) {
  const w = worker;
  if (!w) return false;
  worker = null;
  if (typeof w.postMessage !== 'function') return false;
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 2_000);
    w.on('message', (m) => { if (m?.type === 'closed') { clearTimeout(t); resolve(); } });
    try { w.postMessage({ type: 'close' }); } catch { clearTimeout(t); resolve(); }
  });
  await new Promise((r) => setTimeout(r, waitMs));
  try { await w.terminate(); } catch { /* */ }
  return true;
}

/** 테스트용. */
export function _resetCpuProfileForTest({ factory = null } = {}) {
  worker = null; pending = null; readBlocked = null;
  running = null; lastError = null; cache = []; streak = 0; lastAutoAt = 0; autoDay = ''; autoToday = 0;
  autoSkipped = { cooldown: 0, daily: 0, busy: 0 };
  if (factory) workerFactory = factory;
}
