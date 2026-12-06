/**
 * bmusage/logs/run.js — 7a단계 로그 분석의 **주기 배선**(폴러 pollBmUsageOnce 가 부른다).
 *
 *   beginLogCycle()  — 주기 시작: 설정(perfRules logs) · 이 노드의 읽기 위치 전부를 한 번 읽는다(서버 수만큼 점 조회 없음).
 *   logExtraFor()    — 서버 하나의 로그 읽기 명령(같은 SSH 세션의 별도 exec — osSsh extraCommands). 위치 값은 화이트리스트를 지난 것만 명령에 들어간다(command.js).
 *   finishLogCycle() — 주기 끝: 파싱 → 분류(시간 기준 양보) → 한 트랜잭션 쓰기(위치 비교 후 쓰기) → 함대 요약 갱신(메모리 — 봉투 · 함대 표는 요청마다 SQL 을 돌리지 않는다).
 *
 * ⚠⚠ 읽지 못한 주기를 0 으로 만들지 않는다: SSH 실패 · 예산 부족(skipped) · 출력 잘림 · 권한 없음 · Windows 는 그 서버의 이번 주기 결과가 없거나 출처 상태로 남는다
 *   (위치는 넘어가지 않는다 — 다음 주기에 같은 줄을 읽는다). 알림 규칙 입력(logAlertInputs)도 못 읽은 서버는 없다(= 판정 보류).
 * ⚠ 데모(mock) 대상은 SSH 를 열지 않고 합성 출력(mock/demo/bmLogs.js — 명령 출력과 같은 꼴)을 같은 파서 · 분류 · 쓰기에 넣는다(화면 판독용 · 값은 가상).
 */
import { config } from '../../config.js';
import { numOrNull } from '../../util/numOrNull.js';
import { createYielder } from '../../util/timeSlice.js';
import { logCommand, OUTPUT_MAX, LINE_CAP_DEFAULT, LOG_INNER_MARGIN_MS } from './command.js';
import { parseLogOutput } from './parse.js';
import { classifyItems, HOUR, BURST_DEFAULTS } from './classify.js';
import { logCursorsAll, logWriteBatch, logPrune } from './store.js';
import { refreshLogSummary } from './view.js';
import { classCover } from './rules.js';

export const LOG_DEFAULTS = Object.freeze({ on: true, lineCap: LINE_CAP_DEFAULT, keepDays: 30, burstCount: BURST_DEFAULTS.count, burstWindowMin: BURST_DEFAULTS.windowMin });
/** 로그 exec 시한(같은 세션 남은 예산과 작은 쪽 — osSsh 가 자른다). ⚠ 안 timeout 최악 합 22초(journalctl 6 ×2 · dmesg 3 · systemctl 3 · find 1 × rdf 4) + 여유 8초 ≤ 이 값(command.js 머리말 · bmTop8bBudget 시험 — 예전 46초 > 30초). */
export const LOG_EXEC_TIMEOUT_MS = 30_000;

let _last = null;
let _alertIn = new Map();
let _alertGen = 0;   // 반증 R3 L-1: 알림 입력을 실을 권리 — 마지막에 시작한 주기만(상한으로 버려진 옛 주기가 늦게 끝나도 덮거나 지우지 않는다)
export function logCycleStatus() { return _last; }
/** 알림 규칙(perfAlerts 'logs') 입력 — 이번 주기에 로그를 읽은 서버만. */
export function logAlertInputs() { return _alertIn; }
export function _resetLogRunForTest() { _last = null; _alertIn = new Map(); }

async function settingsOf() {
  try { const r = (await import('../perfRules.js')).loadPerfRules(); return { ...LOG_DEFAULTS, ...(r.logs || {}) }; } catch { return { ...LOG_DEFAULTS }; }
}

/** 주기 시작 — 설정 · 읽기 위치. 못 읽으면 ctx.cursors 가 null(그 주기는 로그를 읽지 않는다 — 위치를 모르면 처음 읽기로 겹쳐 세게 된다). */
export async function beginLogCycle({ agent = config.agent?.name || '' } = {}) {
  const cfg = await settingsOf();
  if (!cfg.on) return { on: false, cfg, cursors: null, agent };
  let cursors = null; let error = null;
  try { cursors = await logCursorsAll({ agent }); } catch (e) { error = String(e?.message || e).slice(0, 200); }
  return { on: true, cfg, cursors, agent, ...(cursors ? {} : { error: error || 'db-unavailable' }) };
}

/** 서버 하나의 로그 exec(이름 ‘logs’ — osSsh extraCommands 규약). OS 경로가 없거나 위치를 모르면 null. */
export function logExtraFor(target, ctx) {
  if (!ctx?.on || !ctx.cursors || !target?.key) return null;
  const prev = ctx.cursors.get(target.key);
  const pos = prev && !prev.corrupt ? prev.state?.pos || {} : {};
  // 37회차 R1(반증 — 재현): 시작 최소 시간 = 안 timeout 최악 합(시한 − 여유) — 그보다 적게 남았으면 osSsh 가 시작하지 않고 '예산' 사유로 건너뛴다
  //   (시작하면 시한에 잘려 출력 0바이트 · 커서 제자리 · 주기 집계가 '실패' 로 세었다).
  return { name: 'logs', cmd: logCommand(pos, { lineCap: ctx.cfg.lineCap }), timeoutMs: LOG_EXEC_TIMEOUT_MS, minMs: LOG_EXEC_TIMEOUT_MS - LOG_INNER_MARGIN_MS, maxBytes: OUTPUT_MAX + 64 * 1024 };
}

/** 한 서버의 출력 → 쓰기 항목(순수에 가깝다 — 분류만 비동기). */
export async function buildLogWrite({ key, stdout, prev = null, now = Date.now(), cfg = LOG_DEFAULTS, yielder = null }) {
  const prevPos = prev && !prev.corrupt ? prev.state?.pos || {} : {};
  const carry = prev && !prev.corrupt ? prev.state?.carry || null : null;
  const parsed = parseLogOutput(stdout, { prev: prevPos, now });
  const cls = await classifyItems(parsed.items, { now, burst: { count: cfg.burstCount, windowMin: cfg.burstWindowMin }, carry, authSrc: parsed.authSrc, yielder });
  const hourNow = Math.floor(now / HOUR) * HOUR;
  const hours = [...cls.hours.values()];
  const readNow = new Set(Object.entries(parsed.sources).filter(([, x]) => x?.status === 'ok').map(([k]) => k));
  for (const [src, s] of Object.entries(parsed.sources)) {
    if (s.status !== 'ok') continue;
    if (numOrNull(s.n) != null) hours.push({ hour: hourNow, sig: `#read:${src}`, cls: 'read', count: s.n });
    if (numOrNull(s.truncated) > 0) hours.push({ hour: hourNow, sig: `#trunc:${src}`, cls: 'trunc', count: s.truncated });
  }
  const status = {
    at: now, ended: parsed.ended, cut: parsed.cut || null, sources: parsed.sources, lineCap: cfg.lineCap, authSrc: parsed.authSrc,
    counts: cls.counts, bursts: cls.bursts.slice(0, 16), ...(prev?.corrupt ? { cursorReset: 'corrupt' } : {}),
  };
  return {
    write: { key, readRev: prev ? prev.rev : null, at: now, state: { pos: parsed.next, carry: cls.carry }, status, ...(prev?.corrupt ? { bad: prev.rawBad || '(손상)' } : {}),
      patterns: [...cls.patterns.values()], hours, sec: [...cls.sec.values()] },
    // 알림 입력은 최근 FRESH_MS 안의 줄만(첫 읽기의 지난 줄 · 시각 모름 줄은 알림이 아니다 — 반증 F6)
    //   분류별 읽기 범위(이번 주기 — classCover): 장애 · 보안을 담는 출처를 하나도 못 읽은 주기는 ‘없음(해소)’ 이 아니라 보류(perfAlerts — 추가 수정)
    alert: { read: Object.values(parsed.sources).some((s) => s.status === 'ok'), faultLines: cls.counts.faultLines, secHigh: cls.counts.secHigh, bursts: cls.counts.freshBursts,
      cover: Object.fromEntries(['fault', 'sec'].map((c) => [c, classCover(c, readNow, parsed.sources).cover])) },
  };
}

/**
 * 주기 끝 — 결과 전부(실제 수집 + 데모)를 한 번에.
 * @param {Array} results  collectOne 결과({target, os:{extra:{logs}}})
 */
export async function finishLogCycle(results = [], ctx = null, { now = Date.now(), demoStdout = null } = {}) {
  const t0 = Date.now();
  _alertIn = new Map();
  const gen = ++_alertGen;
  const alertIn = new Map();   // 지역 — 끝에 한 번 싣는다(양보 사이에 반쯤 채운 것이 보이지 않게)
  if (!ctx?.on) { _last = { at: now, on: false }; return _last; }
  if (!ctx.cursors) { _last = { at: now, on: true, error: ctx.error || 'db-unavailable', written: 0 }; return _last; }
  const items = []; const counts = { servers: 0, read: 0, skipped: 0, failed: 0, notLinux: 0, cut: 0 };
  // v3.80(2026-12-04 멈춤 프로파일 기동 95초 187ms 확정): 서버마다 분류기가 양보기를 새로 만들어 서버 하나가 15ms 를 넘지 않으면 한 번도 양보하지 않았다 —
  //   550대의 (데모 합성 ·) 파싱 · 분류가 await 사슬 하나(마이크로태스크)로 이어져 한 덩어리였다. 이제 주기 전체가 양보기 하나를 나눠 쓴다(서버 사이 · 분류 안).
  const maybeYield = createYielder(15);
  for (const r of results) {
    const key = r?.target?.key;
    if (!key) continue;
    await maybeYield();
    const demo = typeof demoStdout === 'function' ? demoStdout(r.target, now) : null;
    const ex = demo != null ? { stdout: demo } : r?.os?.extra?.logs;
    if (!ex) { if (r?.os?.ok && r.os.osKind === 'windows') counts.notLinux += 1; continue; }
    counts.servers += 1;
    if (ex.skipped) { counts.skipped += 1; continue; }
    if (typeof ex.stdout !== 'string') { counts.failed += 1; continue; }
    try {
      const b = await buildLogWrite({ key, stdout: ex.stdout, prev: ctx.cursors.get(key) || null, now, cfg: ctx.cfg, yielder: maybeYield });
      if (!b.write.status.ended) counts.cut += 1;
      items.push(b.write);
      if (b.alert.read) { alertIn.set(key, b.alert); counts.read += 1; }
    } catch { counts.failed += 1; }
  }
  let w = { ok: true, written: 0, conflicts: 0, overflow: 0 };
  if (items.length) w = await logWriteBatch({ agent: ctx.agent, items });
  {
    // 비교 후 쓰기에서 진 서버(conflicts — 다른 주기가 먼저 썼다)는 이번 결과를 버렸다 → 알림 입력에서도 뺀다(반증 의심 — 쓰지 않은 줄로 알리지 않게)
    // 못 쓴 서버도 알림 입력을 버린다(다음 주기에 같은 줄을 다시 읽어 그때 센다 — 두 번 알리지 않게).
    //   v2.954(점검 C-1): 쓰기가 묶음 트랜잭션이라 ok:false 여도 앞 묶음은 커밋됐다 — 그 서버(writtenKeys)의 줄은 다시 읽지 않으므로 알림 입력을 남긴다.
    const wrote = new Set(Array.isArray(w.writtenKeys) ? w.writtenKeys : []);
    for (const k of [...alertIn.keys()]) if (!wrote.has(k)) alertIn.delete(k);
    if (gen === _alertGen) _alertIn = alertIn;
  }
  try { await refreshLogSummary({ agent: ctx.agent, now }); } catch { /* 요약 실패는 다음 주기에 */ }
  _last = { at: now, on: true, ms: Date.now() - t0, ...counts, written: w.written ?? 0, conflicts: w.conflicts ?? 0, overflow: w.overflow ?? 0, ...(w.ok ? {} : { error: w.reason || 'write-failed' }) };
  return _last;
}

/** 보존 정리(폴러 pruneTick 이 스로틀해서 부른다) — 설정 보관 일수 밖 + 사라진 서버의 읽기 위치. */
export async function logPruneTick({ agent = config.agent?.name || '', keys = null, now = Date.now() } = {}) {
  const cfg = await settingsOf();
  const before = now - Math.max(1, Number(cfg.keepDays) || LOG_DEFAULTS.keepDays) * 86_400_000;
  return logPrune({ before, agent, keys });
}
