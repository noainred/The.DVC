/**
 * 서버 관리자 비밀번호 일괄 변경 API(v3.92 — pwrotate/). 침해 대응용: 서버 수천 대의 관리자 계정 비밀번호를 법인별 · 단계별로 바꾼다.
 *
 * 권한(전 라우트): admin + **전체 범위**(전 법인 동작) + **설정 소유자 등급**. 상태를 바꾸는 동작과 값 열람은 여기에 **본인 OTP**(1회용 · 잠금)를 더한다 —
 *   세션 탈취만으로는 비밀번호를 바꾸거나 볼 수 없게. OTP 없이 받는 쓰기는 셋뿐이다 — '멈춤' · '승인 요청 취소'(둘 다 멈추는 방향 — 급할 때 막히지 않게) · '사본 복원 시험'(값을 돌려주지 않는 확인).
 * 응답 규약: **비밀번호를 싣는 응답은 `/ledger/reveal`(한 대 · 한 칸)  · `/ledger/offsite`(사람이 넣은 문구로 봉인된 사본) · `/ledger/rederive`(씨앗 재계산 — v3.94) 셋뿐**이고 모두 no-store · 감사 기록.
 *   목록 · 상태 · 내보내기(CSV)에는 값도 지문도 없다. 감사 로그에 값을 적지 않는다.
 * 요청 본문에는 비밀(기존 후보 · 회차 문구 · 단일 비밀번호 · 사본 문구)이 온다 — 이 파일은 본문을 로그 · 오류 문구에 싣지 않는다.
 */
import { config } from '../../config.js';
import { logAudit } from '../../audit.js';
import { verifyUserOtp, getUser, requirePerm as requireCsvPerm } from '../../auth/auth.js';
import { todayStamp } from '../../util/dayKey.js';
import { adminOnly, requireSettingsOwner, fullScopeOnlyWith, settingsOwnerGradeDenial } from './shared.js';
import { loadSessionSecurity } from '../../security/securitySettings.js';
import { isFullReadWriteScope } from '../../auth/scope.js';
import { store } from '../../store.js';
import { isMockMode } from '../../mock/demo/flags.js';

// CSV 내보내기는 관리자 이상 + 'data.csv' 권한(v2.643 규약).
const csvPerm = requireCsvPerm('data.csv');

const fleetOnly = fullScopeOnlyWith('서버 관리자 비밀번호 일괄 변경은 전 법인 동작이라 전체 범위(vCenter 제한 없는) 계정만 쓸 수 있습니다.');
const gate = [adminOnly, fleetOnly, requireSettingsOwner];

function requireOwnOtp(req, res, next) {
  // v3.93 점검 ④-2(재현): 인증을 끈 포탈(AUTH_ENABLED=false)에서는 누구인지 모르는 요청이 원장 값을 열고 사본을 받고 변경을 시작했다(2인 승인도 요청자 = 승인자 = 이름 없음이라 성립하지 않는다).
  //   본인 OTP 가 필요한 동작은 인증이 켜진 포탈에서만 한다. 데모(mock)는 실제 서버 · 실제 값이 없어 그대로 둔다.
  if (!config.auth.enabled) {
    if (isMockMode()) return next();
    return res.status(409).json({ ok: false, code: 'auth-required', reason: '로그인 인증이 꺼진 포탈에서는 서버 비밀번호를 바꾸거나 열람할 수 없습니다 — 인증을 켜고(AUTH_ENABLED) OTP 를 등록한 계정으로 하세요.' });
  }
  const name = req.user?.username || '';
  const u = getUser(name);
  if (!u?.totpEnabled) return res.status(403).json({ ok: false, reason: '이 작업은 OTP 가 등록된 계정만 할 수 있습니다(서버 비밀번호 변경 · 열람). 사용자 관리에서 OTP 를 등록하세요.', needEnroll: true });
  const v = verifyUserOtp(name, req.body?.otp);
  if (!v.ok) return res.status(403).json({ ok: false, reason: `OTP 인증 실패 — ${v.reason}`, otpFailed: true });
  return next();
}
const gateOtp = [...gate, requireOwnOtp];

const who = (req) => req.user?.username || '';
const audit = (req, action, target = '', detail = '') => logAudit({ user: who(req), action, target: String(target).slice(0, 120), detail: String(detail).slice(0, 300), ip: req.ip || '' });

/** 지속 503 의 응답 code — `util/persistent503.js persistent503Body`(웹 `serviceDownText.js` 와 같은 규칙)가 '다시 보내지 않는다 · 서버 사유를 보인다' 로 읽는 꼴. */
export const DB_503 = 'pwrotate-db-unreadable';
export const VAULT_503 = 'vault-unreadable';

/** 오류 → 응답. 내부 오류의 원문은 싣지 않는다(원격 출력 · 파일 조각이 섞일 수 있다). */
export function fail(res, e) {
  const status = Number(e?.status) || 500;
  // v3.116 점검 D4(재현): 저장소를 못 여는 503 · 키 문제 503 은 **다시 보내도 같은 상태**다 — 응답 code 를 지속 503 규칙(`util/persistent503.js` — `-unreadable` 로 끝남)에 맞춘다.
  //   예전 code(PWROTATE_DB_UNAVAILABLE · vault)는 규칙 밖이라 웹이 GET 을 세 번 보내고 '일시적으로 연결할 수 없습니다 · 5분 후' 카드로 실제 사유를 가렸다.
  if (e?.code === 'PWROTATE_DB_UNAVAILABLE') return res.status(503).json({ ok: false, reason: e.message, code: DB_503 });
  if (e?.expose) {
    const { needAck, attention, errors, code } = e;
    return res.status(status).json({ ok: false, reason: e.message, ...(needAck ? { needAck, attention } : {}), ...(errors ? { errors } : {}), ...(code ? { code: status === 503 && code === 'PW_VAULT' ? VAULT_503 : code } : {}) });
  }
  if (e?.code === 'PW_VAULT') { const needEnc = e.vaultCode === 'passwords-need-encryption'; return res.status(needEnc ? 409 : 503).json({ ok: false, reason: e.message, code: needEnc ? 'passwords-need-encryption' : VAULT_503 }); }   // 저장 방식 · 키 판정(ledger.vaultOk) — 고정 문구라 그대로 싣는다
  if (e?.code === 'PW_PLAN_BLOCKED') return res.status(409).json({ ok: false, reason: e.message });
  if (e?.name === 'VaultError' || String(e?.code || '').startsWith('PW_')) return res.status(503).json({ ok: false, reason: '비밀 저장소(암호화 키)를 쓸 수 없어 중단했습니다 — 설정 › 비밀 저장 상태를 확인하세요.', code: VAULT_503 });
  if (e?.code === 'registryUnreadable') return res.status(503).json({ ok: false, reason: e.message, registryUnreadable: true, code: 'registryUnreadable' });
  console.warn(`[pwrotate] 요청 실패: ${String(e?.code || e?.name || 'error').slice(0, 60)}`);
  return res.status(status >= 400 && status < 600 ? status : 500).json({ ok: false, reason: '처리하지 못했습니다(서버 로그 확인).' });
}
/**
 * 요청자 말고 설정의 약화를 **승인할 수 있는** 소유자 수(v3.94) — 소유자 목록에 있고 · 계정이 있고 · 관리자이며 · OTP 를 등록했고 · 소유자 등급(조회 ∧ 쓰기 전체 범위)을 지나는 계정.
 * 0 이면 단독 소유자 설치다(승인할 사람이 없다 — 잠기지 않게 승인 없이 적용하고 그 사실을 남긴다). 목록을 못 읽으면 '있다' 로 본다(승인 없이 적용하는 쪽으로 넘겨짚지 않는다).
 * 인증이 꺼진 포탈(데모)에는 다른 사람이 없다.
 */
export function otherApprovers(me) {
  if (!config.auth.enabled) return 0;
  let owners;
  try { owners = loadSessionSecurity().settingsOwners || []; } catch { return 1; }
  let n = 0;
  for (const name of new Set(owners)) {
    if (!name || name === me) continue;
    let u = null;
    try { u = getUser(name); } catch { return 1; }
    if (!u || !u.totpEnabled || !['admin', 'super_admin'].includes(u.role)) continue;
    let ok = false;
    try { ok = !settingsOwnerGradeDenial({ user: u }) && isFullReadWriteScope(u, store.get()); } catch { ok = false; }
    if (ok) n += 1;
  }
  return n;
}

// 이 기능의 응답은 전부 no-store(v3.116 — 대상 · 계정 이름 · AD 계정 DN 이 실리는 목록 응답에 머리가 없었다. 값을 싣는 응답은 원래부터).
const pwSafe = (fn) => async (req, res) => { try { res.set('Cache-Control', 'no-store'); await fn(req, res); } catch (e) { fail(res, e); } };
const idOf = (req) => String(req.params.id || '').slice(0, 64);
const bad = (reason) => Object.assign(new Error(reason), { status: 400, expose: true });
/**
 * 본문의 목록 칸(keys · corps). **칸이 없으면 null(= 지정 안 함)** · 왔는데 배열이 아니거나 글자가 아닌 것이 섞였으면 400.
 * v3.116 점검 D2(재현): 예전에는 배열이 아닌 값을 null 로 바꿔 러너가 '전부' 로 읽었다 — `precheck {keys:{a:1}}` 가 회차의 전 대상(4,541대)에 후보 로그인 시도를 보냈다.
 *   글자가 아닌 항목을 말없이 거르지도 않는다(고른 것보다 적게 도는 것도 '고른 대로' 가 아니다).
 */
export function strs(v, max = 20_000, name = '서버 목록(keys)') {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) throw bad(`${name}은 목록(배열)이어야 합니다 — 실행하지 않았습니다`);
  if (v.length > max) throw bad(`${name}이 너무 깁니다(최대 ${max.toLocaleString()}개)`);
  if (v.some((x) => typeof x !== 'string' || !x)) throw bad(`${name}에 글자가 아닌 항목이 있습니다 — 실행하지 않았습니다`);
  return v;
}
const CORPS = '법인 목록(corps)';

/** 값을 기록해도 되는가 — 판정은 `ledger.vaultOk` 하나(러너도 같은 함수). */
async function vaultState(write) { const { vaultOk } = await import('../../pwrotate/ledger.js'); return vaultOk(write); }

export function registerPwRotate(adminRouter) {
  /* ── 상태 · 설정 ── */
  adminRouter.get('/pwrotate/status', ...gate, pwSafe(async (req, res) => {
    const [S, O, C, T, P, R] = await Promise.all([import('../../pwrotate/settings.js'), import('../../pwrotate/ops.js'), import('../../pwrotate/classify.js'), import('../../pwrotate/targets.js'), import('../../pwrotate/policy.js'), import('../../pwrotate/runner.js')]);
    await R.recover();
    const ops = await O.listOps();
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true, demo: isMockMode(), authEnabled: !!config.auth.enabled, me: who(req), key: await vaultState(false), settings: S.loadSettings(), settingsError: S.settingsLoadError(), limits: S.LIMITS,
      // v3.94: 약화하는 설정 변경은 다른 소유자의 승인 — 대기 중인 요청(설정 값뿐 · 비밀 없음)과, 승인할 수 있는 다른 소유자 수(0 = 단독 소유자 — 승인 없이 적용된다)
      settingsPending: S.pendingSettings(), settingsApprovers: otherApprovers(who(req)), weakenText: S.WEAKEN_TEXT,
      edgeCredSync: (await import('../../pwrotate/edgeOps.js')).edgeCredSyncView(),
      ops: ops.map((o) => ({ ...o, running: R.isRunning(o.id) })),
      labels: { state: C.STATE_LABEL, reason: C.REASONS, kind: T.KIND_LABEL, survey: C.SURVEY_LABEL, escalation: C.ESCALATION_LABEL, issue: P.ISSUE_TEXT },
      attention: C.ATTENTION, methods: P.METHODS, singleScopes: P.SINGLE_SCOPES, maxCandidates: O.MAX_CANDS, deviceRules: P.DEVICE_RULES,
    });
  }));
  adminRouter.put('/pwrotate/settings', ...gateOtp, pwSafe(async (req, res) => {
    const S = await import('../../pwrotate/settings.js');
    const before = S.loadSettings();
    { const st = req.body?.settings; if (!st || typeof st !== 'object' || Array.isArray(st)) throw bad('설정 값(settings)이 없거나 형식이 아닙니다 — 저장하지 않았습니다'); }   // v3.116 D12: 글자 · 배열 · 없음에도 200 '저장' + 감사가 남았다
    // v3.94(사용자 결정 '권장안'): 안전장치를 약화하는 변경(2인 승인 끔 · 단계 줄임/비율 올림 · 시도 상한 올림 · 차단기 완화 · 허용 시간 창 끔)은 **다른 설정 소유자의 승인** 뒤에만 적용한다.
    //   강화 · 무관한 변경은 지금처럼 즉시. 승인할 다른 소유자가 없는 설치(단독 소유자)는 잠기지 않게 적용하되 감사 · 응답에 남긴다.
    const r = S.proposeSettings(req.body.settings, { by: who(req), approvers: otherApprovers(who(req)) });
    if (!r.applied) {
      audit(req, '비밀번호 일괄 변경 설정 약화 — 승인 요청', 'pwrotate', `${r.pending.weak.map((w) => w.text).join(' · ')} · 아무것도 적용하지 않음`);
      return res.json({ ok: true, applied: false, needApproval: true, pending: r.pending, settings: before, reason: '안전장치를 약화하는 변경이라 다른 설정 소유자의 승인이 필요합니다 — 승인 전에는 아무것도 적용되지 않습니다(시한은 화면의 유효 시각).' });
    }
    const next = r.settings;
    const sole = r.soleOwner ? ` · 단독 소유자 — 승인 없이 적용(${r.weak.map((c) => S.WEAKEN_TEXT[c] || c).join(' · ')})` : '';
    audit(req, r.soleOwner ? '비밀번호 일괄 변경 설정 저장(약화 · 단독 소유자 — 승인 없이 적용)' : '비밀번호 일괄 변경 설정 저장', 'pwrotate', `2인 승인 ${before.twoPerson ? '켬' : '끔'}→${next.twoPerson ? '켬' : '끔'} · 시도 상한 계정 ${next.perAccountTries}/서버 ${next.perTargetTries} · 단계 ${next.waves.join('/')}${sole}`);
    res.json({ ok: true, applied: true, settings: next, ...(r.soleOwner ? { soleOwner: true, note: '단독 소유자 — 승인 없이 적용', weak: r.weak.map((code) => ({ code, text: S.WEAKEN_TEXT[code] || code })) } : {}) });
  }));
  adminRouter.post('/pwrotate/settings/approve', ...gateOtp, pwSafe(async (req, res) => {
    const S = await import('../../pwrotate/settings.js');
    const before = S.loadSettings();
    const r = S.approveSettings({ by: who(req), digest: typeof req.body?.digest === 'string' ? req.body.digest.slice(0, 64) : '' });
    audit(req, '비밀번호 일괄 변경 설정 약화 — 승인 · 적용', 'pwrotate', `요청 ${String(r.requestedBy).slice(0, 64)} · ${r.weak.map((c) => S.WEAKEN_TEXT[c] || c).join(' · ')} · 2인 승인 ${before.twoPerson ? '켬' : '끔'}→${r.settings.twoPerson ? '켬' : '끔'}`);
    res.json({ ok: true, applied: true, settings: r.settings });
  }));
  // 취소도 본인 OTP(멈추는 방향이지만 라우트 규약 — OTP 없는 쓰기를 늘리지 않는다). 승인할 사람이 다른 사람의 요청을 거절하는 길이기도 하다.
  adminRouter.post('/pwrotate/settings/approval-cancel', ...gateOtp, pwSafe(async (req, res) => {
    const S = await import('../../pwrotate/settings.js');
    const r = S.cancelSettingsRequest();
    audit(req, '비밀번호 일괄 변경 설정 약화 — 승인 요청 취소', 'pwrotate', r.cancelled ? '' : '대기 중인 요청 없음');
    res.json({ ok: true, ...r });
  }));

  /* ── 대상 ── */
  adminRouter.get('/pwrotate/targets', ...gate, pwSafe(async (req, res) => {
    const kind = ['os', 'esxi', 'idrac'].includes(req.query.kind) ? req.query.kind : 'os';
    const { targetsWithStatus } = await import('../../pwrotate/views.js');
    res.json({ ok: true, kind, ...(await targetsWithStatus(kind)) });
  }));
  adminRouter.get('/pwrotate/extra-targets', ...gate, pwSafe(async (req, res) => { const V = await import('../../pwrotate/views.js'); res.json({ ok: true, rows: await V.listExtra() }); }));
  adminRouter.post('/pwrotate/extra-targets', ...gateOtp, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    const r = await V.addExtra(req.body?.servers);
    audit(req, '비밀번호 변경 대상(물리 서버) 추가', 'pwrotate', `${r.added}대`);
    res.json({ ok: true, ...r });
  }));
  adminRouter.delete('/pwrotate/extra-targets/:id', ...gateOtp, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    const r = await V.removeExtra(idOf(req));
    if (!r.removed) return res.status(404).json({ ok: false, reason: '없는 추가 대상입니다 — 지운 것이 없습니다' });   // v3.116 D11: 없는 id 에도 200 + '삭제' 감사가 남았다
    audit(req, '비밀번호 변경 대상(물리 서버) 삭제', idOf(req));
    res.json({ ok: true, ...r });
  }));
  adminRouter.post('/pwrotate/marks', ...gateOtp, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    const r = await V.setMark(req.body?.key, { kind: req.body?.kind, laps: req.body?.laps, by: who(req) });
    audit(req, '비밀번호 변경 대상 종류 지정', String(req.body?.key || '').slice(0, 120), `종류 ${String(req.body?.kind || '-').slice(0, 10)}`);
    res.json(r);
  }));

  /* ── 회차 ── */
  adminRouter.post('/pwrotate/ops', ...gateOtp, pwSafe(async (req, res) => {
    const O = await import('../../pwrotate/ops.js');
    // OTP 는 이미 썼다(gateOtp) — 화면은 status 의 key 로 이 상태를 미리 알고 만들기 버튼을 잠근다
    const k = await vaultState(true);
    if (!k.ok) return res.status(k.code === 'passwords-need-encryption' ? 409 : 503).json({ ok: false, reason: k.reason || '암호화 키가 준비되지 않아 회차를 만들 수 없습니다(새 값을 안전하게 기록할 수 없습니다).', code: k.code === 'passwords-need-encryption' ? k.code : VAULT_503 });
    const b = req.body || {};
    const r = await O.createOp({ campaign: b.campaign, kind: b.kind, title: b.title, scope: b.scope, method: b.method, rule: b.rule, singleScope: b.singleScope, accounts: b.accounts, candidates: b.candidates, pilotCount: b.pilotCount }, { by: who(req) });
    audit(req, '비밀번호 일괄 변경 회차 만들기', r.id, `대상 ${r.targets}대 · 후보 ${r.candidates}개 · 방식 ${String(b.method).slice(0, 10)} · 작전 ${String(b.campaign || '').slice(0, 60)}`);
    res.json({ ok: true, ...r });
  }));
  adminRouter.get('/pwrotate/ops/:id', ...gate, pwSafe(async (req, res) => {
    const [O, R] = await Promise.all([import('../../pwrotate/ops.js'), import('../../pwrotate/runner.js')]);
    await R.recover();
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, op: { ...(await O.opView(idOf(req))), running: R.isRunning(idOf(req)) } });
  }));
  adminRouter.get('/pwrotate/ops/:id/targets', ...gate, pwSafe(async (req, res) => {
    const O = await import('../../pwrotate/ops.js');
    await O.opRow(idOf(req));
    res.json({ ok: true, rows: await O.listOpTargets(idOf(req)) });
  }));
  adminRouter.post('/pwrotate/ops/:id/precheck', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.startPrecheck(idOf(req), { keys: strs(req.body?.keys), all: req.body?.all === true });
    audit(req, '비밀번호 변경 사전 점검 시작', idOf(req), `${r.started}대(읽기 전용)`);
    res.json({ ok: true, started: r.started });
  }));
  adminRouter.post('/pwrotate/ops/:id/plan', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const b = req.body || {};
    const r = await R.makePlan(idOf(req), { secret: b.secret, seed: b.seed, single: b.single }, { by: who(req) });
    audit(req, r.ok ? '비밀번호 변경 새 값 만들기(원장 선기록)' : '비밀번호 변경 새 값 만들기 실패(기준 미달)', idOf(req), r.ok ? `서버 ${r.servers}대 · 값 ${r.values}개 · 길이 ${r.lengths.min}~${r.lengths.max}` : `기준 미달 ${r.failureCount || 0}건`);
    res.status(r.ok ? 200 : 400).json(r.ok ? r : { ...r, reason: r.errors?.[0] || `새 값이 기준에 못 미치는 서버가 ${r.failureCount}대 있어 하나도 기록하지 않았습니다` });
  }));
  adminRouter.get('/pwrotate/ops/:id/wave-preview', ...gate, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const pv = await R.previewWave(idOf(req), { corps: strs(req.query.corps ? String(req.query.corps).split(',').filter(Boolean) : null, 200, CORPS) });
    const byCorp = {};
    for (const t of pv.rows) byCorp[t.corp] = (byCorp[t.corp] || 0) + 1;
    res.json({ ok: true, wave: pv.wave, resume: pv.resume, isLast: pv.isLast, lastWave: pv.lastWave, count: pv.rows.length, behind: pv.behind || 0, byCorp, keys: pv.rows.slice(0, 500).map((t) => t.key), needApproval: pv.isLast && !pv.resume && pv.op.cfg.settings.twoPerson !== false });
  }));
  adminRouter.post('/pwrotate/ops/:id/wave', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.startWave(idOf(req), { by: who(req), corps: strs(req.body?.corps, 200, CORPS), keys: strs(req.body?.keys), ackAttention: req.body?.ackAttention === true });
    audit(req, r.needApproval ? '비밀번호 변경 전체 단계 승인 요청' : '비밀번호 변경 단계 시작', idOf(req), `단계 ${r.wave} · ${r.needApproval ? r.count : r.started}대`);
    res.json({ ok: true, needApproval: !!r.needApproval, wave: r.wave, count: r.needApproval ? r.count : r.started });
  }));
  adminRouter.post('/pwrotate/ops/:id/approve', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.approveWave(idOf(req), { by: who(req) });
    audit(req, '비밀번호 변경 전체 단계 승인 · 시작', idOf(req), `단계 ${r.wave} · ${r.started}대`);
    res.json({ ok: true, wave: r.wave, count: r.started });
  }));
  adminRouter.post('/pwrotate/ops/:id/approval-cancel', ...gate, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    await R.cancelApproval(idOf(req));
    audit(req, '비밀번호 변경 승인 요청 취소', idOf(req));
    res.json({ ok: true });
  }));
  adminRouter.post('/pwrotate/ops/:id/stop', ...gate, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const stopped = R.stopOp(idOf(req));
    audit(req, '비밀번호 변경 멈춤', idOf(req), stopped ? '새 묶음을 보내지 않음' : '돌고 있지 않음');
    res.json({ ok: true, stopped });
  }));
  adminRouter.post('/pwrotate/ops/:id/verify', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.startVerify(idOf(req), { re: req.body?.re === true, keys: strs(req.body?.keys) });
    audit(req, req.body?.re === true ? '비밀번호 변경 재검증 시작' : '비밀번호 변경 검증 시작(다시 보내지 않음)', idOf(req), `${r.started}대${r.moved ? ` · 주소가 바뀌어 뺀 서버 ${r.moved}대` : ''}`);
    res.json({ ok: true, started: r.started, moved: r.moved || 0 });
  }));
  adminRouter.post('/pwrotate/ops/:id/retry', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.retryTargets(idOf(req), strs(req.body?.keys) || []);
    audit(req, '비밀번호 변경 미변경 서버 다시 대기로', idOf(req), `${r.reset}대`);
    res.json({ ok: true, ...r });
  }));
  adminRouter.post('/pwrotate/ops/:id/resolve', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    await R.resolveUnchanged(idOf(req), String(req.body?.key || '').slice(0, 300));
    audit(req, '비밀번호 변경 서버를 미변경으로 정리(사람 확인)', idOf(req), String(req.body?.key || '').slice(0, 120));
    res.json({ ok: true });
  }));
  adminRouter.post('/pwrotate/ops/:id/close', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.closeOp(idOf(req), { cancel: req.body?.cancel === true });
    // v3.94: 닫을 때(취소 제외) 공통 계정 · iDRAC 스캔 대역 계정을 본다 — 단일 비밀번호 회차이고 그 계정을 쓰는 서버가 전부 같은 새 값으로 검증됐을 때만 갱신,
    //   아니면 건드리지 않고 낡게 된 수만 남긴다(값 · 지문 · 계정 이름 없음). 던지지 않는다(회차는 이미 닫혔다).
    let shared = null;
    if (req.body?.cancel !== true && r?.ok !== false && r?.attentionLeft != null) {   // 이미 닫힌 회차를 다시 닫는 요청(attentionLeft 없음)에는 다시 돌리지 않는다
      const C = await import('../../pwrotate/credsync.js');
      shared = await C.syncSharedForOp(idOf(req), { by: who(req) });
      shared = { ...shared, note: C.sharedSyncNote(shared) };
    }
    audit(req, req.body?.cancel === true ? '비밀번호 변경 회차 취소' : '비밀번호 변경 회차 닫기', idOf(req), `확인 필요로 남은 서버 ${r.attentionLeft ?? 0}대${shared?.note ? ` · ${shared.note}` : ''}`);
    res.json({ ...r, ...(shared ? { sharedSync: shared } : {}) });
  }));

  /* ── 원장 ── */
  adminRouter.get('/pwrotate/ledger', ...gate, pwSafe(async (req, res) => {
    const L = await import('../../pwrotate/ledger.js');
    res.set('Cache-Control', 'no-store');
    const names = await (await import('../../pwrotate/views.js')).corpNames();
    res.json({ ok: true, rows: (await L.listLedger()).map((r) => ({ ...r, type: r.kind, corpName: names.get(r.corp) || r.corp || '법인 미지정' })) });
  }));
  adminRouter.get('/pwrotate/ledger/history', ...gate, pwSafe(async (req, res) => {
    const L = await import('../../pwrotate/ledger.js');
    res.json({ ok: true, rows: await L.ledgerHistory(String(req.query.key || '').slice(0, 300), String(req.query.account || '').slice(0, 64)) });
  }));
  adminRouter.post('/pwrotate/ledger/reveal', ...gateOtp, pwSafe(async (req, res) => {
    const [L, S] = await Promise.all([import('../../pwrotate/ledger.js'), import('../../pwrotate/settings.js')]);
    const key = String(req.body?.key || '').slice(0, 300); const account = String(req.body?.account || '').slice(0, 64);
    const which = ['cur', 'prev', 'plan', 'dropped'].includes(req.body?.which) ? req.body.which : 'cur';
    // 'dropped' = 사람이 '미변경' 으로 정리했거나 회차를 닫으며 버린 예정 값(가장 최근 한 건) — 실제로는 서버에 들어가 있었던 경우의 복구 길. 같은 게이트 · 같은 감사.
    const r = which === 'dropped' ? await L.revealDropped(key, account, { by: who(req) }) : await L.revealValue(key, account, which, { by: who(req) });
    audit(req, r.ok ? '서버 비밀번호 열람(한 대)' : '서버 비밀번호 열람 실패', key, `계정 ${account} · ${which === 'cur' ? '현재 값' : which === 'prev' ? '이전 값' : which === 'dropped' ? '버린 예정 값' : '변경 예정 값'}`);
    res.set('Cache-Control', 'no-store');
    if (!r.ok) return res.status(r.reason === 'not-found' ? 404 : 409).json({ ok: false, reason: r.reason === 'empty' ? '그 칸에 값이 없습니다' : r.reason === 'not-found' ? '원장에 없는 서버 · 계정입니다' : '값을 열지 못했습니다(암호화 키를 확인하세요)' });
    res.json({ ok: true, value: r.value, hideAfterSec: S.loadSettings().revealSeconds });
  }));
  /**
   * 씨앗 파생 값 재계산(v3.94) — 한 대 · 한 계정 · 본인 OTP · no-store · 감사. 사람이 씨앗을 **본문으로** 다시 넣는다(저장 · 로그 · 감사에 싣지 않는다).
   *   재료(비밀 아님 — 작전 이름 · 회차 번호 · 서버 번호 · 계정 · 종류 · 복잡도 기준)는 회차 · 대상에서 읽는다. 씨앗이 그 회차에 처음 넣은 것과 다르면(풀 수 없는 지문 대조) 값을 내지 않는다.
   *   원장을 못 열게 됐을 때(키 분실)의 복구 길이다 — 원장의 값을 읽지 않는다. `/ledger/reveal` 과 같은 게이트이고, 값을 싣는 세 번째 응답이다.
   */
  adminRouter.post('/pwrotate/ledger/rederive', ...gateOtp, pwSafe(async (req, res) => {
    const [P, O, L, D] = await Promise.all([import('../../pwrotate/policy.js'), import('../../pwrotate/ops.js'), import('../../pwrotate/ledger.js'), import('../../pwrotate/db.js')]);
    const key = String(req.body?.key || '').slice(0, 300); const account = String(req.body?.account || '').slice(0, 64);
    const seed = typeof req.body?.seed === 'string' ? req.body.seed : '';   // 자르지 않는다 — 회차는 씨앗을 자르지 않고 썼다(자르면 긴 씨앗은 늘 '불일치' · 본문 크기는 전역 파서가 막는다)
    res.set('Cache-Control', 'no-store');
    const db = await D.pwDb();
    // 회차: 본문이 주면 그것, 아니면 이 서버 · 계정의 예정 값을 만든 회차 → 마지막으로 검증한 회차
    let opId = typeof req.body?.opId === 'string' ? req.body.opId.slice(0, 64) : '';
    if (!opId) opId = db.get('SELECT plan_op FROM ledger WHERE key = ? AND account = ? AND plan IS NOT NULL', key, account)?.plan_op
      || db.get("SELECT op_id FROM ledger_hist WHERE key = ? AND account = ? AND event = 'verified' AND op_id IS NOT NULL ORDER BY ts DESC, id DESC LIMIT 1", key, account)?.op_id || '';
    const deny = (status, reason, why) => { audit(req, '서버 비밀번호 재계산 실패(씨앗 파생)', key, `계정 ${account} · ${why}`); return res.status(status).json({ ok: false, reason }); };
    if (!key || !account || !opId) return deny(404, '이 서버 · 계정의 값을 만든 회차를 찾지 못했습니다', '회차 없음');
    const op = await O.opRow(opId);
    if (op.cfg?.method !== 'derive') return deny(409, '씨앗 파생 방식으로 만든 회차가 아닙니다', '방식 다름');
    const t = db.get('SELECT kind FROM op_targets WHERE op_id = ? AND key = ?', op.id, key);
    if (!t) return deny(404, '그 회차의 대상이 아닌 서버입니다', '대상 아님');
    if (seed.length < 16) return deny(400, P.ISSUE_TEXT['no-seed'], '씨앗 없음');
    // 씨앗 대조 — 회차가 처음 받은 씨앗의 지문(풀 수 없다). 지문이 없는 회차(새 값을 만들기 전)는 대조할 것이 없어 거절한다
    //   지문 열쇠(meta.fpKey)는 볼트 키로 봉인돼 있다 — **키를 잃으면 대조할 수 없다**(반증 v3.94-5 재현: 이 기능이 약속한 바로 그 상황에서 던졌다).
    //   그때는 대조 없이 계산하고 `seedChecked:false` 로 알린다: 답은 본문의 씨앗과 비밀이 아닌 재료만으로 나오므로 틀린 씨앗은 틀린 값을 낼 뿐 원장의 무엇도 새지 않는다.
    if (!op.cfg.secretFp) return deny(400, '이 회차는 아직 새 값을 만들지 않았습니다 — 대조할 씨앗 기록이 없습니다', '씨앗 기록 없음');
    let fpOk = true;
    try { if ((await L.fingerprint(`${op.id}\n${seed}`)) !== op.cfg.secretFp) return deny(400, '이 회차에 넣었던 씨앗과 다릅니다 — 값을 계산하지 않았습니다', '씨앗 불일치'); }
    catch (e) { if (e?.code !== 'PW_FPKEY_UNREADABLE') throw e; fpOk = false; }
    const material = P.deriveMaterial({ campaign: op.campaign, opId: op.id, key, account, kind: t.kind, complexity: op.cfg.settings?.complexity });
    const d = P.rederivePassword(seed, material);
    if (d.issue) return deny(400, P.ISSUE_TEXT[d.issue] || '계산하지 못했습니다', '계산 실패');
    audit(req, '서버 비밀번호 재계산(씨앗 파생 · 한 대)', key, `계정 ${account} · 회차 ${op.id}${fpOk ? '' : ' · 대조 못 함(지문 열쇠를 열 수 없음)'}`);
    const S = await import('../../pwrotate/settings.js');
    res.json({ ok: true, value: d.value, material, seedChecked: fpOk, hideAfterSec: S.loadSettings().revealSeconds });
  }));
  adminRouter.post('/pwrotate/ledger/offsite', ...gateOtp, pwSafe(async (req, res) => {
    const F = await import('../../pwrotate/offsite.js');
    const r = await F.exportLedger(req.body?.passphrase, { by: who(req) });
    audit(req, '비밀번호 원장 포탈 밖 사본 만들기(문구 봉인)', 'pwrotate', `${r.count}줄 · 못 연 값 ${r.unreadable}개`);
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, count: r.count, unreadable: r.unreadable, fileName: `pwrotate-ledger-${todayStamp()}.sealed.json`, text: r.text });
  }));
  adminRouter.post('/pwrotate/ledger/offsite-test', ...gate, pwSafe(async (req, res) => {
    const F = await import('../../pwrotate/offsite.js');
    const text = typeof req.body?.text === 'string' ? req.body.text.slice(0, 16_000_000) : '';
    const r = await F.inspectBundle(text, req.body?.passphrase);
    audit(req, r.ok ? '비밀번호 원장 사본 복원 시험 통과' : '비밀번호 원장 사본 복원 시험 실패', 'pwrotate', r.ok ? `${r.count}줄` : '');
    res.set('Cache-Control', 'no-store');
    res.status(r.ok ? 200 : 400).json(r);
  }));

  /* ── 로그인 정보 종합 ── */
  adminRouter.get('/pwrotate/survey', ...gate, pwSafe(async (req, res) => { const V = await import('../../pwrotate/views.js'); res.json({ ok: true, rows: await V.surveyRows() }); }));
  adminRouter.get('/pwrotate/survey/export', ...gate, csvPerm, pwSafe(async (req, res) => {
    const V = await import('../../pwrotate/views.js');
    const rows = await V.surveyRows();
    audit(req, '로그인 정보 종합 내보내기(CSV · 비밀 없음)', 'pwrotate', `${rows.length}대`);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="login-survey-${todayStamp()}.csv"`);
    res.set('Cache-Control', 'no-store');
    res.send(V.surveyCsv(rows));
  }));

  /* ── AD 컴퓨터 목록 연결 ── */
  adminRouter.get('/pwrotate/ad', ...gate, pwSafe(async (req, res) => { const A = await import('../../pwrotate/ad.js'); res.json({ ok: true, links: await A.listLinks() }); }));
  adminRouter.put('/pwrotate/ad/:id', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    const b = req.body || {};
    // v3.116 D11: 법인은 등록부에 있는 vCenter id 만 — 없는 법인의 연결(읽기 계정 비밀번호 포함)이 저장됐다. 이미 있는 연결의 수정은 막지 않는다(등록부에서 빠진 법인의 연결을 고쳐 쓸 수 있게).
    if (!(await A.listLinks()).some((l) => l.corp === idOf(req))) await (await import('../../pwrotate/views.js')).assertCorp(idOf(req));
    const r = await A.saveLink(idOf(req), { url: b.url, baseDn: b.baseDn, bindDn: b.bindDn, domain: b.domain, password: b.password, ...('caPem' in b ? { caPem: b.caPem } : {}) });
    audit(req, 'AD 컴퓨터 목록 연결 저장', idOf(req), `${String(b.url || '').slice(0, 120)}${r.droppedPassword ? ' · 주소 · 계정 · 인증서(CA)가 바뀌어 저장 비밀번호를 버림' : ''}`);
    res.json(r);
  }));
  adminRouter.delete('/pwrotate/ad/:id', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    if (!(await A.listLinks()).some((l) => l.corp === idOf(req))) return res.status(404).json({ ok: false, reason: '이 법인의 AD 연결이 없습니다 — 지운 것이 없습니다' });   // v3.116 D11
    await A.removeLink(idOf(req));
    audit(req, 'AD 컴퓨터 목록 연결 삭제', idOf(req));
    res.json({ ok: true });
  }));
  adminRouter.post('/pwrotate/ad/:id/sync', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    const r = await A.syncCorp(idOf(req));
    audit(req, r.ok ? 'AD 컴퓨터 목록 읽기' : 'AD 컴퓨터 목록 읽기 실패', idOf(req), r.ok ? `${r.count}대${r.complete ? '' : r.unreadable ? ` · 이름을 못 읽은 항목 ${r.unreadable}개(가입 여부 모름)` : ' · 끝까지 못 읽음'}` : String(r.reason || '').slice(0, 200));
    res.status(r.ok ? 200 : 502).json(r);
  }));
  adminRouter.get('/pwrotate/ad/:id/computers', ...gate, pwSafe(async (req, res) => { const A = await import('../../pwrotate/ad.js'); res.json({ ok: true, rows: await A.listComputers(idOf(req)) }); }));
}
