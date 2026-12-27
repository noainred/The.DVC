/**
 * bareos/runNow.js — 백업 대상 '지금 실행' 의 판정과 실행 하나. 두 호출부가 같은 함수를 쓴다(사본 금지):
 *   · 화면의 '지금 실행'(routes/api/bareosBackup.js)
 *   · 연동 키(공개 API)가 접수한 실행을 관리자가 승인했을 때(publicapi/actionRun.js)
 * 범위 판정(조회 밖 404 → 쓰기 밖 403)은 여기 없다 — 호출부가 먼저 한다(사람과 키의 범위 원천이 다르다).
 */
import { logAudit } from '../audit.js';
import { getJob, patchJob, markPending, runUnknownHeld, RUN_UNKNOWN_HOLD_MS } from './registry.js';
import { onDirector, isDemoActive, effectiveSettings, settingsUnreadableError } from './service.js';
import { jobDirectorId } from './settings.js';
import { lateRunJob } from './lateReplies.js';
import { tryLockJob, unlockJob, isJobLocked } from './jobLocks.js';
import { normLevel } from './names.js';

/** 오류 → HTTP 상태와 응답 본문(사람이 읽는 사유는 그대로). 백업 라우트 전체가 이 표를 쓴다. */
export function bareosErrReply(e) {
  const code = e?.code || '';
  if (code === 'demo-only') return { status: 403, body: { ok: false, code, demoGuest: true, reason: String(e?.message || e) } };
  const status = code === 'invalid' ? 400 : code === 'not-found' ? 404 : code === 'not-configured' || code === 'busy' || code === 'conflict' || code === 'edge-relay' ? 409 : code === 'unavailable' || code === 'not-sent' || code === 'settings-unreadable' ? 503 : code === 'unknown' ? 504
    : ['auth', 'pam', 'tls', 'connect', 'blocked', 'timeout', 'protocol', 'closed', 'too-large', 'jsonrpc', 'auth-stopped'].includes(code) ? 502 : 500;
  return { status, body: { ok: false, code: code || 'error', reason: String(e?.message || e).slice(0, 600) } };
}

/**
 * v2.822(검토 I8 — 확인): 데모 대상(demo:true)은 데모 Director 에만, 실제 대상은 실제 Director 에만 있다 — 섞어 보내지 않는다.
 */
export function modeMismatch(job) {
  const demo = isDemoActive();
  if (job.demo && !demo) return '데모 대상입니다 — 실제 Director 에는 이 잡이 없습니다(지우기만 할 수 있습니다).';
  if (!job.demo && demo) return '실제 Director 의 대상입니다 — 지금은 데모 Director 를 쓰는 중이라 실행할 수 없습니다.';
  return '';
}

/** 지금 실행할 수 없는 사유(없으면 null). key 는 사전 점검의 '달라졌는가' 비교용이다. */
export function runBlock(job) {
  // 설정을 못 읽는 동안은 Director 를 모른다 — 화면은 관문(bareosGate.js)이 먼저 503 이지만 연동 키 승인은 그 관문을 지나지 않는다
  const ue = settingsUnreadableError();
  if (ue) return { key: 'settings', status: 503, body: { ok: false, code: ue.code, reason: ue.message } };
  const mm = modeMismatch(job);
  if (mm) return { key: 'mode', status: 409, body: { ok: false, reason: mm } };
  if (job.pending?.jobid) return { key: 'running', status: 409, body: { ok: false, reason: `이미 실행 중입니다(jobid ${job.pending.jobid}).` } };
  if (runUnknownHeld(job)) return { key: 'held', status: 409, body: { ok: false, code: 'held', reason: `직전 실행 요청의 결과를 모릅니다(Director 가 받았을 수 있습니다) — 같은 백업이 두 번 돌지 않게 ${Math.round(RUN_UNKNOWN_HOLD_MS / 60_000)}분 동안 다시 보내지 않습니다. Director 에서 실행 여부를 확인하세요(실행이 원장에 보이면 먼저 풀립니다).` } };
  if (!job.enabled) return { key: 'disabled', status: 409, body: { ok: false, reason: '비활성 대상입니다 — 먼저 활성화하세요.' } };
  return null;
}
/** 다른 요청(취소 · 삭제 · 활성 전환 …)이 이 대상을 잡고 있는가 — 읽기만 한다. */
export const runLocked = (job) => isJobLocked(job.id);

/**
 * 실행을 보낸다. 대상마다 한 번에 하나(공용 잠금 bareos/jobLocks.js).
 * @param {object} found  호출부가 찾고 범위를 판정한 대상(원장 사본)
 * @param {{level?:string, by?:string, via?:string, onLateJobid?:(jobid:number)=>void}} opt  via — 감사 줄에 붙일 출처(연동 키 승인 등) · onLateJobid — '결과 모름' 뒤 늦은 회신이 그 실행의 번호를 알렸을 때(원장 조회가 먼저 반영해 원장이 바뀌지 않아도 부른다)
 * @returns {Promise<{status:number, body:object, jobid?:number, unknown?:boolean}>}
 */
export async function startBackupNow(found, { level, by = '', via = '', ip = '', onLateJobid = null } = {}) {
  if (!tryLockJob(found.id)) return { status: 409, body: { ok: false, reason: '이 대상의 다른 요청을 처리하는 중입니다 — 잠시 뒤 다시 시도하세요.' } };
  try {
    const job = getJob(found.id) || found;
    const no = runBlock(job);
    if (no) return { status: no.status, body: no.body };
    const lv = normLevel(level || job.level);
    const target = `${job.vcenterId}/${job.vmName}`;
    const audit = (detail) => logAudit({ user: by || undefined, action: 'Bareos 백업 실행', target, detail: via ? `${detail} · ${via}` : detail, ip });
    try {
      // v2.938(제안 6번): 엣지 대행이 시한으로 '결과 모름' 이 된 뒤 회신이 늦게 오면 그 jobid 를 원장에 넣는다(lateReplies.js)
      const late = lateRunJob(job.id, { level: lv, by, trigger: 'manual' });
      const jobid = await onDirector(jobDirectorId(job, effectiveSettings()), 'runJob', { job: job.bareosJob, level: lv }, { onLate: (lr) => { late(lr); if (lr?.ok && Number.isInteger(lr.value) && lr.value > 0) onLateJobid?.(lr.value); } });
      markPending(job.id, { jobid, level: lv, by, trigger: 'manual' });
      audit(`jobid ${jobid} · ${lv}`);
      return { status: 202, body: { ok: true, jobid }, jobid };
    } catch (e) {
      // 전체 점검 3회차(B-3): 보낸 뒤 끊김 · 엣지 대행 결과 모름은 '실패' 가 아니다 — 원장에 결과 모름 표지(시한부 재요청 막기)를 남기고 504
      const unknown = !!e?.unknown || e?.code === 'unknown';
      patchJob(job.id, { lastError: { at: Date.now(), message: String(e?.message || e).slice(0, 300), ...(unknown ? { unknown: true } : {}) } });
      audit(`${unknown ? '결과 모름' : '실패'} — ${String(e?.message || e).slice(0, 160)}`);
      return { ...bareosErrReply(unknown ? Object.assign(new Error(String(e?.message || e)), { code: 'unknown' }) : e), unknown };
    }
  } finally { unlockJob(found.id); }
}
