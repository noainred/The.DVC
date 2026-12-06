// 법인별 Bareos 설정 · 중앙 계정 통합 라우트(v2.845 · 사용자 요청 '설정에 bareos web login 계정 설정/추가/비밀번호 변경 · 백업 스토리지 추가/관리 ·
//   법인별로 bareos 설정관리 · 중앙에서 bareos 백업 계정 통합관리').
// 경로는 설정 탭 아래(/tools/bareos-backup/settings/corp · /settings/accounts — 데모 계정 READ_DENY 접두가 덮는다).
// 문지기: admin + 전체 조회 범위(fullScopeOnly) + (쓰기) 쓰기 범위 무제한(fullWriteOnly) + 데모 계정 403 + Director · 서버 잠금(setupLocks — 자동 설정 · 완전 설치와 공유) +
//   **SSH root 쓰기**는 본인 OTP(세션 보안 bareosSetupOtp — 기본 켬 · 꺼도 OTP 를 등록한 계정만 · 입력 판정 **뒤에** 검증 — 입력 실수가 1회용 OTP 를 태우지 않게).
//   디스크 읽기(SSH 읽기)는 OTP 없음 · 대상 다시 등록(Director 콘솔 configure — 대상 등록과 같은 등급)은 OTP 없음.
// 비밀: SSH 비밀번호(입력 — 저장하지 않음) · 계정 비밀번호(입력 또는 생성)는 응답 · 감사 · 로그에 싣지 않는다. **생성한** 계정 비밀번호만 그 응답에 한 번 싣는다(화면이 한 번 보여 준다).
import { requireRole, verifyUserOtp, getUser } from '../../auth/auth.js';
import { config } from '../../config.js';
import { store } from '../../store.js';
import { logAudit } from '../../audit.js';
import { writeScopedVcenterIds } from '../../auth/scope.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { isDemoGuest, isAdminDetailUser } from '../../auth/demoGuest.js';
import { bareosSetupOtpRequired } from '../../security/securitySettings.js';
import { isSshAuthError, isSshHostKeyError } from '../../proxy/sshExec.js';
import { directorById } from '../../bareos/settings.js';
import { isDemoActive, effectiveSettings, settingsUnreadableError } from '../../bareos/service.js';
import { claimSetup, releaseSetupLock, setupBusyReason } from '../../bareos/setupLocks.js';
import { poolSettled } from '../../util/pool.js';
import { noteSetupStart, noteSetupEnd } from '../../bareos/inflight.js';
import { requestReconcile } from '../../bareos/poller.js';
import { relayLimits } from '../../bareos/edgeOps.js';
import { planManage, newAccountPassword, passwordIssue } from '../../bareos/manage/apply.js';
import {
  sshSource, publicSsh, resolveSsh, readConfig, knownFor, planFor, runManage, forgetConfig, accountsMatrix, missingTargets, reregisterTargets,
} from '../../bareos/manage/service.js';

const adminOnly = requireRole('admin');
const fullScopeOnly = fullScopeOnlyWith('법인별 Bareos 설정은 전 법인 공용이라 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
function fullWriteOnly(req, res, next) {
  let w = null;
  try { w = writeScopedVcenterIds(req.user, store.get()); } catch { w = new Set(); }   // 판정이 던지면 거부 기본값
  if (w) return res.status(403).json({ ok: false, error: 'forbidden', reason: '법인별 Bareos 설정 · 계정은 전 법인 공용 쓰기라 쓰기 범위(수정 가능 vCenter)가 지정되지 않은 계정만 바꿀 수 있습니다.' });
  next();
}
const P = '/tools/bareos-backup/settings/corp';
const PA = '/tools/bareos-backup/settings/accounts';
/**
 * v2.846 C-4(반증 확정): 화면은 600초(서버 요청 시한)까지만 기다린다 — 엣지 대행의 최악(인출 120 + 회신 480초)이 그보다 길어 브라우저가 먼저 끊기면
 * 서버는 끝까지 적용하고 **생성 비밀번호를 아무도 모르게** 됐다. 서버가 그보다 짧은 예산 안에서 끝낸다: 예산이 지나면 아직 엣지가 가져가지 않은 작업은 거두고(보내지 않음)
 * 가져간 작업은 '결과 모름' 으로 닫는다. 결과 모름 법인에는 생성 비밀번호를 함께 돌려준다(적용됐을 수 있다 — 버리면 계정만 생기고 비밀번호를 잃는다).
 */
export const MANAGE_BUDGET_MS = 560_000;
export const BULK_BUDGET_MS = 540_000;
export const BULK_START_CUTOFF_MS = 420_000;   // 이 뒤로는 새 법인을 시작하지 않는다(보내지 않음)
/**
 * v2.847 C2-1(2회차 점검 — 산수): 예산은 **라우트에 들어온 시각부터** 센다 — 예전에는 설정 조회(planFor · 엣지 대행이면 최대 270초)가 예산 밖이라
 *   응답이 화면 시한(600초)을 넘길 수 있었다(단건 최악 약 830초). 설정 조회는 '남은 예산 − 적용 최소 시간' 만 기다리고, 그 뒤 남은 시간이 이보다 짧으면 보내지 않는다.
 */
export const MANAGE_MIN_RUN_MS = 90_000;
export const MANAGE_ACTIONS = Object.freeze(['storage.add', 'storage.edit', 'storage.delete', 'console.add', 'console.password', 'console.delete', 'pools.edit']);
export const ACCOUNT_ACTIONS = Object.freeze(['console.add', 'console.password', 'console.delete']);
const LABEL = Object.freeze({
  scan: '디스크 읽기', 'storage.add': '스토리지 추가', 'storage.edit': '스토리지 편집', 'storage.delete': '스토리지 삭제',
  'console.add': 'WebUI 계정 추가', 'console.password': 'WebUI 계정 비밀번호 변경', 'console.delete': 'WebUI 계정 삭제', 'pools.edit': '포탈 풀 · 스케줄 편집',
});
const audit = (req, action, target, detail) => logAudit({ user: req.user?.username, action, target, detail: req.bareosOtpOff ? `[본인 OTP 재확인 꺼짐] ${detail}` : detail, ip: req.ip || '' });
const auditReason = (e) => {
  const code = e?.code || '';
  const msg = String(e?.message || e);
  // 원격 출력이 실린 코드는 첫 마디만(감사에 원격 출력을 싣지 않는다 — v2.822.3 I2-10 과 같다)
  if (['config-test', 'remote', 'console-login'].includes(code)) return `${code} ${msg.split(/[:(]/)[0].slice(0, 80).trim()}(원격 출력은 감사에 싣지 않습니다)`;
  return `${code} ${msg.split('\n')[0].slice(0, 200)}`.trim();
};

/** 비밀 없는 요약(감사용) — 이름 · 권한 · 경로 · 개수만. */
export function planSummary(plan) {
  switch (plan.action) {
    case 'storage.add': return `스토리지 ${plan.name}(장치 ${plan.device} · ${plan.archiveDevice} · 동시 ${plan.count})`;
    case 'storage.edit': return `스토리지 ${plan.name}(동시 ${plan.count})`;
    case 'storage.delete': return `스토리지 ${plan.name}`;
    case 'console.add': return `계정 ${plan.name}(${plan.profile})`;
    case 'console.password': case 'console.delete': return `계정 ${plan.name}`;
    case 'pools.edit': return [plan.pools ? `풀 보존 Full ${plan.pools.fullDays}일 · Incr ${plan.pools.incrDays}일 · 볼륨 ${plan.pools.maxVolumeGB}GB` : '', plan.schedule ? `스케줄 ${plan.schedule.fullDay} ${plan.schedule.time}` : ''].filter(Boolean).join(' · ');
    default: return plan.action;
  }
}

function sendErr(res, e) {
  const code = e?.code || '';
  if (isSshHostKeyError(e)) return res.status(502).json({ ok: false, code: 'ssh-hostkey', reason: String(e.message).slice(0, 600) });
  if (isSshAuthError(e)) return res.status(502).json({ ok: false, code: 'ssh-auth', reason: 'SSH 인증 실패 — 계정 · 비밀번호를 확인하세요(자동으로 다시 시도하지 않습니다). 비밀번호가 맞다면 그 서버의 sshd 가 root 비밀번호 로그인을 막고 있을 수 있습니다(Rocky · RHEL 9 기본값 PermitRootLogin prohibit-password).' });
  const status = code === 'invalid' ? 400 : code === 'conflict' ? 409 : code === 'config-test' ? 422 : code === 'not-sent' ? 503 : code === 'unknown' ? 504 : code === 'not-found' ? 404 : 502;
  res.status(status).json({ ok: false, code: code || 'error', reason: String(e?.message || e).slice(0, 1800), ...(e?.needSsh ? { needSsh: true } : {}), ...(e?.paths ? { paths: e.paths } : {}), ...(e?.generatedPassword ? { generatedPassword: e.generatedPassword, maybeApplied: true } : {}) });
}

function directorFor(req, res) {
  const d = directorById(String(req.params.directorId || ''), effectiveSettings());
  if (!d) {   // 화면 반증 4회차 N4-1 — 설정을 못 읽었으면 '찾을 수 없음'(404)이 아니라 모름(503 · 판정은 service.settingsUnreadableError 하나)
    const ue = settingsUnreadableError();
    if (ue) res.status(503).json({ ok: false, code: ue.code, reason: ue.message }); else res.status(404).json({ ok: false, reason: 'Director 를 찾을 수 없습니다.' });
    return null;
  }
  return d;
}

/** OTP 단계 공통 — 등록 확인(코드 입력 전) · 꺼짐 표시. @returns {{ needOtp: boolean } | null} null 이면 응답을 이미 보냈다 */
function otpPrecheck(req, res, write) {
  const writeStep = write && config.auth.enabled;
  const needOtp = writeStep && bareosSetupOtpRequired();
  if (writeStep && !needOtp) req.bareosOtpOff = true;
  if (writeStep && !getUser(req.user?.username || '')?.totpEnabled) {
    res.status(403).json({ ok: false, needEnroll: true, ...(needOtp ? { otpRequired: true } : {}), reason: 'Bareos 서버 설정 변경은 OTP 가 등록된 계정만 실행할 수 있습니다(본인 OTP 재확인을 꺼 두어도 같습니다). 사용자 관리에서 OTP 를 등록하세요.' });
    return null;
  }
  return { needOtp };
}
function otpVerify(req, res, needOtp) {
  if (!needOtp) return true;
  const v = verifyUserOtp(req.user?.username || '', req.body?.otp);
  if (!v.ok) { res.status(403).json({ ok: false, otpRequired: true, reason: `OTP 인증 실패 — ${v.reason}` }); return false; }
  return true;
}
const demoGuestDeny = (req, res) => { if (!isDemoGuest(req.user)) return false; res.status(403).json({ ok: false, demoGuest: true, reason: '데모 계정은 실제 서버에 접속할 수 없습니다.' }); return true; };

/** 계정 비밀번호 — 생성(generate) 또는 입력. 생성이면 응답에 한 번 싣는다. */
function accountPasswordOf(action, body) {
  if (action !== 'console.add' && action !== 'console.password') return { pw: '', generated: false };
  if (body?.generate === true) return { pw: newAccountPassword(), generated: true };
  const pw = typeof body?.accountPassword === 'string' ? body.accountPassword : '';
  const pi = passwordIssue(pw);
  if (pi) throw Object.assign(new Error(pi), { code: 'invalid' });
  return { pw, generated: false };
}

export function registerBareosManage(api) {

/** 법인 목록 — Director 마다 묶인 vCenter · 담당 엣지 · SSH 출처(비밀 없음) · 잠금. */
api.get(P, adminOnly, fullScopeOnly, (req, res) => {
  try {
    const s = effectiveSettings();
    const showAddr = isAdminDetailUser(req.user);
    const vcName = new Map((store.get()?.vcenters || []).map((v) => [v.id, v.name || v.id]));
    const directors = (s.directors || []).map((d) => {
      const ssh = publicSsh(sshSource(d));
      return {
        id: d.id, name: d.name, agent: d.agent || '', consoleName: d.consoleName || '', ...(showAddr ? { host: d.host } : {}),
        vcenters: (s.sites || []).filter((x) => x.directorId === d.id).map((x) => ({ id: x.vcenterId, name: vcName.get(x.vcenterId) || x.vcserver || x.vcenterId, storage: x.storage || '' })),
        ssh: showAddr ? ssh : { ...ssh, host: '' }, busy: !!setupBusyReason(d.id),
      };
    });
    // v2.847 C2-5 ①: 화면 시한은 서버 대기 시간(relayLimits)으로 — 화면이 숫자(200초)를 박아 서버 최악(인출 + 회신 270초)보다 먼저 끊고, 그동안 잠금이 남아 다음 쓰기가 409 였다
    res.json({ ok: true, demo: isDemoActive(), otpRequired: config.auth.enabled && bareosSetupOtpRequired(), directors, actions: MANAGE_ACTIONS, relayLimits: relayLimits() });
  } catch (e) { sendErr(res, e); }
});

/** 그 Director 의 설정(콘솔 조회 — SSH 없음 · 비밀번호 칸 없음). refresh=1 이면 기억을 건너뛴다. */
api.get(`${P}/:directorId/config`, adminOnly, fullScopeOnly, async (req, res) => {
  const d = directorFor(req, res); if (!d) return;
  try {
    const cfg = await readConfig(d, { refresh: req.query.refresh === '1' });
    const k = knownFor(d, cfg);
    res.json({ ok: true, directorId: d.id, ...cfg, portalConsole: k.portalConsole, mappedStorages: k.mappedStorages, sdAddress: isAdminDetailUser(req.user) ? k.address : '' });
  } catch (e) { sendErr(res, e); }
});

/** 디스크 · 볼륨 · 표지 읽기(SSH 읽기 — 쓰기 없음 · OTP 없음). */
api.post(`${P}/:directorId/scan`, adminOnly, fullScopeOnly, fullWriteOnly, async (req, res) => {
  const d = directorFor(req, res); if (!d) return;
  if (demoGuestDeny(req, res)) return;
  let ssh; let plan;
  const input = req.body?.input && typeof req.body.input === 'object' ? { path: req.body.input.path } : {};
  try {
    plan = planManage('scan', input);
    ssh = isDemoActive() ? { host: '', password: '' } : resolveSsh(d, req.body?.ssh);
  } catch (e) { return sendErr(res, e); }
  if (!claimSetup(d.id, ssh.host)) return res.status(409).json({ ok: false, reason: setupBusyReason(d.id, ssh.host) || '진행 중인 작업이 있습니다.' });
  try {
    const r = await runManage(d, { plan, known: {}, input }, ssh);
    res.json({ ok: true, directorId: d.id, ...r });
  } catch (e) { sendErr(res, e); } finally { releaseSetupLock(d.id, ssh.host); }
});

/** 쓰기 — 스토리지 · WebUI 계정 · 포탈 풀(SSH root · 포탈 표지 파일만). */
api.post(`${P}/:directorId/manage`, adminOnly, fullScopeOnly, fullWriteOnly, async (req, res) => {
  const d = directorFor(req, res); if (!d) return;
  if (demoGuestDeny(req, res)) return;
  const action = String(req.body?.action || '');
  if (!MANAGE_ACTIONS.includes(action)) return res.status(400).json({ ok: false, code: 'invalid', reason: '알 수 없는 작업입니다.' });
  const t0 = Date.now();   // C2-1: 예산 시작
  const pre = otpPrecheck(req, res, true); if (!pre) return;
  const input = req.body?.input && typeof req.body.input === 'object' ? req.body.input : {};
  let ssh; let planned; let acct;
  try {
    ssh = isDemoActive() ? { host: '', password: '' } : resolveSsh(d, req.body?.ssh);
    acct = accountPasswordOf(action, req.body);
    planned = await planFor(d, action, input, { waitMs: MANAGE_BUDGET_MS - MANAGE_MIN_RUN_MS });
  } catch (e) { return sendErr(res, e); }
  if (setupBusyReason(d.id, ssh.host)) return res.status(409).json({ ok: false, reason: setupBusyReason(d.id, ssh.host) });
  const left = MANAGE_BUDGET_MS - (Date.now() - t0);
  if (left < MANAGE_MIN_RUN_MS) return res.status(503).json({ ok: false, code: 'not-sent', reason: 'Director 설정을 읽는 데 오래 걸려 이번 요청의 시간 예산이 부족합니다 — 아무것도 바꾸지 않았고 OTP 도 쓰지 않았습니다. 다시 시도하세요.' });
  if (!otpVerify(req, res, pre.needOtp)) return;
  if (!claimSetup(d.id, ssh.host)) return res.status(409).json({ ok: false, reason: setupBusyReason(d.id, ssh.host) || '진행 중인 작업이 있습니다.' });
  noteSetupStart(d.id, d.name);
  const label = LABEL[action];
  const sum = planSummary(planned.plan);
  try {
    const r = await runManage(d, { ...planned, input }, ssh, { accountPassword: acct.pw, signal: AbortSignal.timeout(Math.max(1, MANAGE_BUDGET_MS - (Date.now() - t0))) });
    forgetConfig(d.id);
    audit(req, `Bareos 법인 설정(${label})`, d.name, `성공 — ${sum} · ${(r.files || []).map((f) => `${f.path}(${f.action})`).join(', ')}${r.restarted ? ' · SD 재시작' : ''}${ssh.registry ? ' · SSH 배포 등록부' : ''}${acct.generated ? ' · 비밀번호 생성(응답에 한 번 표시)' : ''}`);
    res.json({ ok: true, directorId: d.id, action, ...r, ...(acct.generated ? { generatedPassword: acct.pw } : {}) });
  } catch (e) {
    audit(req, `Bareos 법인 설정(${label})`, d.name, `실패 — ${sum} · ${auditReason(e)}`);
    // 결과 모름이면 생성 비밀번호를 함께(적용됐을 수 있다 — C-4)
    if (e?.code === 'unknown' && acct.generated) e.generatedPassword = acct.pw;
    sendErr(res, e);
  } finally {
    releaseSetupLock(d.id, ssh.host); noteSetupEnd(d.id);
    // reload(성공 · 되돌리기 모두)는 포탈이 꺼 둔 잡을 다시 켠다 — 다음 정기 대조를 기다리지 않고 지금 대조해 다시 끈다(자동 설정과 같다)
    requestReconcile(d.id);
  }
});

/** 재설치 뒤 Director 에 없어진 원장 대상(.jobs 대조). */
api.get(`${P}/:directorId/missing`, adminOnly, fullScopeOnly, async (req, res) => {
  const d = directorFor(req, res); if (!d) return;
  try { res.json({ ok: true, directorId: d.id, items: await missingTargets(d) }); } catch (e) { sendErr(res, e); }
});

/** 다시 등록(Director 콘솔 configure — 대상 등록과 같은 등급 · OTP 없음). 고른 id 중 지금 다시 읽은 빠진 목록에 있는 것만. */
api.post(`${P}/:directorId/reregister`, adminOnly, fullScopeOnly, fullWriteOnly, async (req, res) => {
  const d = directorFor(req, res); if (!d) return;
  if (demoGuestDeny(req, res)) return;
  const startedAt = Date.now();   // v2.847 C2-5: 서버 예산은 라우트 진입부터
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 3000).map(String) : [];
  if (!ids.length) return res.status(400).json({ ok: false, code: 'invalid', reason: '다시 등록할 대상을 고르세요.' });
  if (setupBusyReason(d.id)) return res.status(409).json({ ok: false, reason: setupBusyReason(d.id) });
  try {
    const r = await reregisterTargets(d, ids, { startedAt });
    const ok = r.results.filter((x) => x.ok).length;
    const unknown = r.results.filter((x) => !x.ok && x.unknown).length;   // v2.847 E2-6: 결과 모름 · 보내지 않음은 실패로 세지 않는다
    const notSent = r.results.filter((x) => !x.ok && !x.unknown && x.notSent).length;
    audit(req, 'Bareos 대상 다시 등록', d.name, `요청 ${ids.length} · 대상 ${r.results.length} · 성공 ${ok} · 실패 ${r.results.length - ok - unknown - notSent} · 결과 모름 ${unknown} · 보내지 않음 ${notSent} · 실행 기록 ${r.generation === 'same' ? '이어 감' : r.generation === 'none' ? '없음' : '새로 시작'}`);
    if (ok) requestReconcile(d.id);
    res.json({ ok: true, directorId: d.id, ...r });
  } catch (e) {
    audit(req, 'Bareos 대상 다시 등록', d.name, `실패 — ${auditReason(e)}`);
    sendErr(res, e);
  }
});

/** 중앙 계정 통합 — 법인마다 WebUI 계정(콘솔 조회 · 동시 4 · 실패 법인은 사유). */
api.get(PA, adminOnly, fullScopeOnly, async (req, res) => {
  try {
    const m = await accountsMatrix({ refresh: req.query.refresh === '1', showAddr: isAdminDetailUser(req.user) });
    res.json({ ok: true, demo: isDemoActive(), otpRequired: config.auth.enabled && bareosSetupOtpRequired(), ...m });
  } catch (e) { sendErr(res, e); }
});

/**
 * 일괄 — 같은 계정을 고른 법인마다(추가 · 비밀번호 · 삭제). OTP 는 한 번(입력 판정 뒤). 법인마다 잠금 · SSH(등록부 또는 그 법인 입력 — 없으면 '보내지 않음') ·
 * 판정(그 법인 설정으로) · 실행. 한 법인의 실패가 다른 법인을 막지 않는다. 비밀번호: 입력이면 모든 법인 같은 값 · 생성이면 **법인마다 다른 값**(결과 행에 한 번).
 */
api.post(`${PA}/bulk`, adminOnly, fullScopeOnly, fullWriteOnly, async (req, res) => {
  if (demoGuestDeny(req, res)) return;
  const action = String(req.body?.action || '');
  if (!ACCOUNT_ACTIONS.includes(action)) return res.status(400).json({ ok: false, code: 'invalid', reason: '알 수 없는 계정 작업입니다.' });
  const pre = otpPrecheck(req, res, true); if (!pre) return;
  const input = { name: String(req.body?.name ?? '').trim(), profile: String(req.body?.profile ?? '').trim() };
  const s = effectiveSettings();
  const ids = [...new Set((Array.isArray(req.body?.directorIds) ? req.body.directorIds : []).map(String))];
  const dirs = ids.map((id) => directorById(id, s)).filter(Boolean);
  if (!dirs.length) return res.status(400).json({ ok: false, code: 'invalid', reason: '법인(Director)을 하나 이상 고르세요.' });
  let acct;
  try {
    planManage(action, input, {});   // 이름 · 권한 모양(법인별 판정은 아래에서 그 법인 설정으로 다시)
    acct = accountPasswordOf(action, req.body);
  } catch (e) { return sendErr(res, e); }
  const sshIn = req.body?.ssh && typeof req.body.ssh === 'object' ? req.body.ssh : {};
  // 반증 F7: 법인마다 SSH 를 **OTP 전에** 판정 — 보낼 법인이 하나도 없으면 1회용 OTP 를 쓰지 않고 400
  const sshOf = new Map();
  for (const d of dirs) { try { sshOf.set(d.id, { ssh: isDemoActive() ? { host: '', password: '' } : resolveSsh(d, sshIn[d.id]) }); } catch (e) { sshOf.set(d.id, { err: e }); } }
  if (![...sshOf.values()].some((x) => x.ssh)) return res.status(400).json({ ok: false, code: 'invalid', needSsh: true, reason: '보낼 수 있는 법인이 없습니다 — 고른 법인 모두 SSH 비밀번호가 필요합니다(배포 등록부 계정 없음). OTP 는 쓰지 않았습니다.' });
  if (!otpVerify(req, res, pre.needOtp)) return;
  const label = LABEL[action];
  const t0 = Date.now();
  const deadline = AbortSignal.timeout(BULK_BUDGET_MS);
  const one = async (d) => {
    const row = { directorId: d.id, name: d.name, ok: false, status: 'failed' };
    if (Date.now() - t0 > BULK_START_CUTOFF_MS || deadline.aborted) return { ...row, status: 'skipped', reason: '보내지 않음 — 이번 일괄의 시간 예산이 지나 시작하지 않았습니다(다시 시도하세요).' };
    const so = sshOf.get(d.id);
    if (!so?.ssh) return { ...row, status: 'skipped', needSsh: !!so?.err?.needSsh, reason: `보내지 않음 — ${String(so?.err?.message || so?.err || '').slice(0, 300)}` };
    const { ssh } = so;
    if (!claimSetup(d.id, ssh.host)) return { ...row, status: 'skipped', reason: `보내지 않음 — ${setupBusyReason(d.id, ssh.host) || '진행 중인 작업이 있습니다.'}` };
    noteSetupStart(d.id, d.name);
    let sum = `계정 ${input.name}`;
    let pw = '';
    try {
      // C2-1: 설정 조회도 일괄 예산 안에서만 기다리고, 적용에 쓸 시간이 모자라면 보내지 않는다(생성 비밀번호도 만들지 않는다)
      const planned = await planFor(d, action, input, { waitMs: Math.max(0, BULK_BUDGET_MS - (Date.now() - t0) - MANAGE_MIN_RUN_MS) });
      sum = planSummary(planned.plan);
      if (deadline.aborted || BULK_BUDGET_MS - (Date.now() - t0) < MANAGE_MIN_RUN_MS) return { ...row, status: 'skipped', reason: '보내지 않음 — Director 설정을 읽는 사이 이번 일괄의 시간 예산이 부족해졌습니다(다시 시도하세요).' };
      // 생성이면 **법인마다 다른** 비밀번호(사용자 시안 — 한 법인의 비밀번호가 새도 다른 법인은 그대로) · 결과 행에 한 번만
      pw = acct.generated ? newAccountPassword() : acct.pw;
      const r = await runManage(d, { ...planned, input }, ssh, { accountPassword: pw, signal: deadline });
      forgetConfig(d.id);
      audit(req, `Bareos 계정 통합(${label})`, d.name, `성공 — ${sum} · ${(r.files || []).map((f) => `${f.path}(${f.action})`).join(', ')}${acct.generated ? ' · 법인별 비밀번호 생성(응답에 한 번 표시)' : ''}`);
      return { ...row, ok: true, status: 'done', files: r.files || [], relay: r.relay || '', ...(acct.generated && pw ? { generatedPassword: pw } : {}) };
    } catch (e) {
      audit(req, `Bareos 계정 통합(${label})`, d.name, `실패 — ${sum} · ${auditReason(e)}`);
      const code = isSshAuthError(e) ? 'ssh-auth' : isSshHostKeyError(e) ? 'ssh-hostkey' : (e?.code || 'error');
      const status = code === 'unknown' ? 'unknown' : code === 'not-sent' ? 'skipped' : 'failed';
      return { ...row, code, status, reason: code === 'ssh-auth' ? 'SSH 인증 실패 — 계정 · 비밀번호를 확인하세요(자동으로 다시 시도하지 않습니다).' : String(e?.message || e).slice(0, 600),
        // 결과 모름: 적용됐을 수 있다 — 생성 비밀번호를 버리지 않는다(C-4)
        ...(status === 'unknown' && acct.generated && pw ? { generatedPassword: pw, maybeApplied: true } : {}) };
    } finally {
      releaseSetupLock(d.id, ssh.host); noteSetupEnd(d.id);
      requestReconcile(d.id);
    }
  };
  // 법인마다 동시 4(util/pool — 한 법인의 예외가 다른 법인 결과를 버리지 않는다)
  const results = (await poolSettled(dirs, 4, one)).map((r, i) => (r.status === 'fulfilled' ? r.value
    : { directorId: dirs[i].id, name: dirs[i].name, ok: false, status: 'failed', reason: String(r.reason?.message || r.reason).slice(0, 600) }));
  res.json({ ok: true, action, account: input.name, results, passwordMode: acct.generated ? 'per-corp-generated' : (acct.pw ? 'same-input' : 'none') });
});

}
