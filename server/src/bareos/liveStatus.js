/**
 * bareos/liveStatus.js — 진행 현황판(v2.833 · 사용자 요청 '진행 중인 백업 현황판 — 전체 법인 · 단일 법인 · 백업 속도 상태' · 결정 'Director 상태 조회').
 *
 * 실행 중 잡의 진행량·속도는 FD 가 들고 있어(카탈로그는 끝나야 바이트를 채운다) Director 의 `status client=` 로 묻는다(ops.liveStatus · liveParse).
 * 되돌리면 안 되는 규칙(시험 bareosLive2833):
 *  ① **화면이 열려 있을 때만** 묻는다 — 라우트가 touchLive() 를 부르고, LIVE_IDLE_MS 동안 아무도 보지 않으면 멈춘다(평소 Director 부하 0).
 *  ② 실행 중인 잡이 있는 Director 만 · Director 들은 병렬(LIVE_CONCURRENCY) + **Director 마다 시한**(signal — 세션을 끊는다) · 틱 재진입 가드.
 *     느린(RTT 800ms) 법인 하나가 나머지를 막지 않는다. 엣지 대행 Director 는 앞 요청이 아직 대기열에 있으면 새로 넣지 않는다(쌓지 않는다).
 *  ③ 주기 조회(trigger 'timer') — 인증 정지된 Director 에는 보내지 않는다(service.withDirector). 데모 잡은 데모 Director 일 때만.
 *  ④ 못 읽은 값은 null(0 이 아니다): 조회 실패·아직 묻지 않음·FD 가 그 잡을 모름 → 속도 '모름'. 합계는 아는 값만 더하고 모르는 법인 수를 따로 센다.
 *  ⑤ 메모리만(파일에 쓰지 않는다 — 폴링마다 쓰기 금지) · 흐름은 법인(vCenter)마다 HIST_KEEP 점(Director 하나가 법인 여럿이어도 겹쳐 세지 않게).
 */
import { jobDigests } from './registry.js';
import { onDirector, isDemoActive, effectiveSettings } from './service.js';
import { jobDirectorId, directorById } from './settings.js';
import { hasPending } from './edgeOps.js';
import { runningRunOf } from './cancelState.js';
import { rateNowOf, fdAnswerIssue } from './liveParse.js';
import { LIVE_CLIENTS_MAX } from './ops.js';
import { poolSettled } from '../util/pool.js';

export const LIVE_MS = 30_000;
export const LIVE_IDLE_MS = 120_000;
export const LIVE_DEADLINE_MS = 25_000;
export const LIVE_CONCURRENCY = 8;
export const HIST_KEEP = 60;

let _touchedAt = 0;   // 반증 11h N1: 단조 시계(performance.now) — 화면을 마지막으로 본 뒤의 프로세스 안 경과
let _timer = null;
let _busy = false;
let _rev = 0;   // v2.870 감사 A5-02: 조회 한 번마다 오른다 — 진행 현황 응답 캐시 키(ETag)에 넣는다(스냅샷 세대만으로는 304 로 옛 값이 보였다)
export const liveRev = () => _rev;
/** Director id → { at, ok, code, clients: { client → { ok, code } }, jobs: Map<jobid, row> } */
const _live = new Map();
/** 법인(vCenter id) → [{ at, rate|null, jobs }] — Director 하나가 법인 여럿을 맡아도 법인마다 따로(합계가 겹쳐 세지지 않게 · Chromium 확인) */
const _hist = new Map();

/** 이 잡이 지금 도는가 — v2.867 판정은 cancelState.js 하나(취소 · 그룹 중단이 같은 판정을 쓴다). 예전 import 경로를 위해 다시 내보낸다. */
export { runningRunOf };

/** Director 마다 실행 중 잡과 물을 FD 목록(설정의 법인 FD + 잡의 FD). 데모 잡은 데모 Director 일 때만(③). */
export function liveTargets(jobs, settings, demo) {
  const by = new Map();
  for (const j of jobs) {
    if (!!j.demo !== demo) continue;
    const run = runningRunOf(j);
    if (!run) continue;
    const dir = jobDirectorId(j, settings);
    if (!by.has(dir)) by.set(dir, { directorId: dir, clients: new Set(), jobs: [] });
    const t = by.get(dir);
    t.jobs.push({ job: j, run });
    const site = (settings.sites || []).find((s) => s.vcenterId === j.vcenterId);
    for (const c of [j.client, site?.client]) if (c) t.clients.add(String(c));
  }
  return [...by.values()].map((t) => ({ ...t, clients: [...t.clients].slice(0, LIVE_CLIENTS_MAX) }));
}

const byVc = (jobs) => { const m = new Map(); for (const x of jobs) { const k = x.job.vcenterId; if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };
function pushHist(key, point) {
  const h = _hist.get(key) || [];
  h.push(point);
  while (h.length > HIST_KEEP) h.shift();
  _hist.set(key, h);
}

/**
 * 한 번 묻기(틱). 던지지 않는다. @returns {Promise<{ asked: string[], skipped: string[] }>}
 * @param {{ now?: number, deadlineMs?: number }} [o]
 */
export async function liveTick({ now = Date.now(), deadlineMs = LIVE_DEADLINE_MS } = {}) {
  if (_busy) return { asked: [], skipped: [], busy: true };
  _busy = true;
  const asked = []; const skipped = [];
  try {
    const settings = effectiveSettings();
    const demo = isDemoActive();
    const targets = liveTargets(jobDigests(), settings, demo);
    // 실행 중 잡이 없어진 Director 는 진행 표시를 지우고, 실행이 끝난 법인은 흐름에 '0 개' 점을 남긴다(멈춘 값을 계속 보이지 않게)
    for (const dir of [..._live.keys()]) if (!targets.some((t) => t.directorId === dir)) _live.delete(dir);
    const activeVc = new Set(targets.flatMap((t) => t.jobs.map((x) => x.job.vcenterId)));
    for (const [vc, h] of _hist) if (!activeVc.has(vc) && h.length && h[h.length - 1].jobs > 0) pushHist(vc, { at: now, rate: 0, jobs: 0 });
    await poolSettled(targets, LIVE_CONCURRENCY, async (t) => {
      const d = directorById(t.directorId, settings);
      if (!demo && d?.agent && hasPending(t.directorId, 'liveStatus')) { skipped.push(t.directorId); return; }   // ② 엣지 대기열에 쌓지 않는다
      asked.push(t.directorId);
      let res;
      try {
        // v2.833.1: FD 가 없어도 Director 상태(잡마다 상태 문구)는 묻는다
        res = await onDirector(t.directorId, 'liveStatus', { clients: t.clients, director: true }, { trigger: 'timer', signal: AbortSignal.timeout(deadlineMs) });
      } catch (e) {
        // v2.871 감사 A4-01: 이번 틱에 FD 를 하나도 읽지 못했다 — 직전 틱의 clients(ok:true)를 그대로 이월하면 jobFdState 가 '답했다' 로 읽고
        //   jobs 는 비어 있어 모든 실행 중 행이 'FD 진행 보고 없음' · 멈춤 의심(no-report)이 됐다(고RTT 법인 Director 시한에서 재현).
        //   이번에 물으려던 FD(+ 직전 틱의 FD)를 모두 이번 실패 코드로 덮는다 — 첫 틱부터 실패해도 'not-asked' 가 아니라 실제 사유(timeout 등)가 남는다.
        const prev = _live.get(t.directorId);
        const code = e?.code || 'error';
        const clients = {};
        for (const c of [...Object.keys(prev?.clients || {}), ...t.clients]) clients[c] = { ok: false, code };
        _live.set(t.directorId, { at: now, ok: false, code, clients, jobs: new Map(), dir: { ok: false, code, jobs: new Map(), raw: '' } });
        for (const [vc, list] of byVc(t.jobs)) pushHist(vc, { at: now, rate: null, jobs: list.length });
        return;
      }
      const jobs = new Map();
      const clients = {};
      for (const c of res?.clients || []) {
        // v2.870: Director 가 FD 에 닿지 못한 답('Failed to connect to Client')은 실패로(옛 엣지 회신도 여기서 — 판정은 중앙 한 곳)
        const issue = c.ok ? fdAnswerIssue(c.raw) : '';
        clients[c.client] = c.ok && !issue ? { ok: true, raw: c.raw || '', n: (c.jobs || []).length } : { ok: false, code: issue || c.code || 'error', ...(issue ? { raw: c.raw || '' } : {}) };
        if (c.ok && !issue) for (const x of c.jobs || []) if (x?.jobid) jobs.set(x.jobid, x);
      }
      const anyOk = Object.values(clients).some((c) => c.ok);
      const d0 = res?.director;
      const dir = d0?.ok ? { ok: true, code: '', jobs: new Map((d0.jobs || []).filter((x) => x?.jobid).map((x) => [x.jobid, x])), raw: d0.raw || '' }
        : { ok: false, code: d0?.code || (d0 ? 'error' : 'unknown'), jobs: new Map(), raw: '' };
      const code = anyOk ? '' : (!t.clients.length ? 'no-client' : (Object.values(clients)[0]?.code || 'error'));
      _live.set(t.directorId, { at: Date.now(), ok: anyOk, code, clients, jobs, dir });
      // 흐름 점(법인마다): 그 법인의 실행 중 잡 중 FD 가 아는 잡의 지금 속도 합(모르는 잡만 있으면 null — 0 이 아니다)
      for (const [vc, list] of byVc(t.jobs)) {
        let rate = 0; let known = 0;
        for (const { run } of list) { const r = rateNowOf(jobs.get(run.jobid)); if (r !== null) { rate += r; known += 1; } }
        pushHist(vc, { at: now, rate: anyOk && known ? rate : null, jobs: list.length });
      }
    });
  } catch (e) {
    console.warn(`[bareos] 진행 현황 조회 오류: ${String(e?.message || e).slice(0, 200)}`);
  } finally { _busy = false; _rev += 1; }
  return { asked, skipped };
}

/** 화면이 열렸다(라우트) — 멈춰 있으면 바로 한 번 묻고 주기 타이머를 켠다(①). 중앙 포탈에서만(엣지는 원장이 없다). */
export function touchLive() {
  _touchedAt = performance.now();
  if (_timer) return;
  liveTick().catch(() => {});
  _timer = setInterval(() => {
    // 반증 11g N-d · 11h N1: 벽시계면 역행 폭만큼 Director 조회가 돌았다 — 단조 시계
    if (performance.now() - _touchedAt > LIVE_IDLE_MS) { clearInterval(_timer); _timer = null; return; }
    liveTick().catch(() => {});
  }, LIVE_MS);
  _timer.unref?.();
}
export const liveActive = () => !!_timer;

/** 화면용 사본 — Director 의 마지막 조회(FD 행 jobs: Map · Director 상태 dir.jobs: Map · 진단 원문) · 그 법인(vCenter)의 흐름. */
export function liveSnapshot(dir, vcenterId = '') {
  const l = _live.get(dir);
  return {
    live: l ? { at: l.at, ok: l.ok, code: l.code, jobs: l.jobs, dir: l.dir || null, clients: l.clients || {} } : null,
    hist: (_hist.get(vcenterId) || []).map((p) => ({ ...p })),
  };
}

export const _liveBusyForTest = () => _busy;
export function _resetLiveForTest() { if (_timer) { clearInterval(_timer); _timer = null; } _touchedAt = 0; _busy = false; _live.clear(); _hist.clear(); _rev += 1; }
