/**
 * 서버 관리자 비밀번호 일괄 변경 API(v3.92 — pwrotate/). 침해 대응용: 서버 수천 대의 관리자 계정 비밀번호를 법인별 · 단계별로 바꾼다.
 *
 * 권한(전 라우트): admin + **전체 범위**(전 법인 동작) + **설정 소유자 등급**. 상태를 바꾸는 동작과 값 열람은 여기에 **본인 OTP**(1회용 · 잠금)를 더한다 —
 *   세션 탈취만으로는 비밀번호를 바꾸거나 볼 수 없게. OTP 없이 받는 쓰기는 셋뿐이다 — '멈춤' · '승인 요청 취소'(둘 다 멈추는 방향 — 급할 때 막히지 않게) · '사본 복원 시험'(값을 돌려주지 않는 확인).
 * 응답 규약: **비밀번호를 싣는 응답은 `/ledger/reveal`(한 대 · 한 칸) 과 `/ledger/offsite`(사람이 넣은 문구로 봉인된 사본) 둘뿐**이고 둘 다 no-store · 감사 기록.
 *   목록 · 상태 · 내보내기(CSV)에는 값도 지문도 없다. 감사 로그에 값을 적지 않는다.
 * 요청 본문에는 비밀(기존 후보 · 회차 문구 · 단일 비밀번호 · 사본 문구)이 온다 — 이 파일은 본문을 로그 · 오류 문구에 싣지 않는다.
 */
import { config } from '../../config.js';
import { logAudit } from '../../audit.js';
import { verifyUserOtp, getUser, requirePerm as requireCsvPerm } from '../../auth/auth.js';
import { todayStamp } from '../../util/dayKey.js';
import { adminOnly, requireSettingsOwner, fullScopeOnlyWith } from './shared.js';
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

/** 오류 → 응답. 내부 오류의 원문은 싣지 않는다(원격 출력 · 파일 조각이 섞일 수 있다). */
function fail(res, e) {
  const status = Number(e?.status) || 500;
  if (e?.expose || e?.code === 'PWROTATE_DB_UNAVAILABLE') {
    const { needAck, attention, errors, code } = e;
    return res.status(status).json({ ok: false, reason: e.message, ...(needAck ? { needAck, attention } : {}), ...(errors ? { errors } : {}), ...(code ? { code } : {}) });
  }
  if (e?.code === 'PW_VAULT') { const needEnc = e.vaultCode === 'passwords-need-encryption'; return res.status(needEnc ? 409 : 503).json({ ok: false, reason: e.message, code: needEnc ? 'passwords-need-encryption' : 'vault' }); }   // 저장 방식 · 키 판정(ledger.vaultOk) — 고정 문구라 그대로 싣는다
  if (e?.code === 'PW_PLAN_BLOCKED') return res.status(409).json({ ok: false, reason: e.message });
  if (e?.name === 'VaultError' || String(e?.code || '').startsWith('PW_')) return res.status(503).json({ ok: false, reason: '비밀 저장소(암호화 키)를 쓸 수 없어 중단했습니다 — 설정 › 비밀 저장 상태를 확인하세요.', code: 'vault' });
  if (e?.code === 'registryUnreadable') return res.status(503).json({ ok: false, reason: e.message, registryUnreadable: true, code: 'registryUnreadable' });
  console.warn(`[pwrotate] 요청 실패: ${String(e?.code || e?.name || 'error').slice(0, 60)}`);
  return res.status(status >= 400 && status < 600 ? status : 500).json({ ok: false, reason: '처리하지 못했습니다(서버 로그 확인).' });
}
const pwSafe = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { fail(res, e); } };
const idOf = (req) => String(req.params.id || '').slice(0, 64);
const strs = (v, max = 20_000) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max) : null);

/** 값을 기록해도 되는가 — 판정은 `ledger.vaultOk` 하나(러너도 같은 함수). */
async function vaultState(write) { const { vaultOk } = await import('../../pwrotate/ledger.js'); return vaultOk(write); }

export function registerPwRotate(adminRouter) {
  /* ── 상태 · 설정 ── */
  adminRouter.get('/pwrotate/status', ...gate, pwSafe(async (req, res) => {
    const [S, O, C, T, P, { isMockMode }, R] = await Promise.all([import('../../pwrotate/settings.js'), import('../../pwrotate/ops.js'), import('../../pwrotate/classify.js'), import('../../pwrotate/targets.js'), import('../../pwrotate/policy.js'), import('../../mock/demo/flags.js'), import('../../pwrotate/runner.js')]);
    await R.recover();
    const ops = await O.listOps();
    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true, demo: isMockMode(), authEnabled: !!config.auth.enabled, me: who(req), key: await vaultState(false), settings: S.loadSettings(), settingsError: S.settingsLoadError(), limits: S.LIMITS,
      ops: ops.map((o) => ({ ...o, running: R.isRunning(o.id) })),
      labels: { state: C.STATE_LABEL, reason: C.REASONS, kind: T.KIND_LABEL, survey: C.SURVEY_LABEL, escalation: C.ESCALATION_LABEL, issue: P.ISSUE_TEXT },
      attention: C.ATTENTION, methods: P.METHODS, singleScopes: P.SINGLE_SCOPES, maxCandidates: O.MAX_CANDS, deviceRules: P.DEVICE_RULES,
    });
  }));
  adminRouter.put('/pwrotate/settings', ...gateOtp, pwSafe(async (req, res) => {
    const S = await import('../../pwrotate/settings.js');
    const before = S.loadSettings();
    const next = S.saveSettings(req.body?.settings || {});
    audit(req, '비밀번호 일괄 변경 설정 저장', 'pwrotate', `2인 승인 ${before.twoPerson ? '켬' : '끔'}→${next.twoPerson ? '켬' : '끔'} · 시도 상한 계정 ${next.perAccountTries}/서버 ${next.perTargetTries} · 단계 ${next.waves.join('/')}`);
    res.json({ ok: true, settings: next });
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
    if (!k.ok) return res.status(k.code === 'passwords-need-encryption' ? 409 : 503).json({ ok: false, reason: k.reason || '암호화 키가 준비되지 않아 회차를 만들 수 없습니다(새 값을 안전하게 기록할 수 없습니다).', code: k.code || 'vault' });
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
    const pv = await R.previewWave(idOf(req), { corps: strs(req.query.corps ? String(req.query.corps).split(',') : null, 200) });
    const byCorp = {};
    for (const t of pv.rows) byCorp[t.corp] = (byCorp[t.corp] || 0) + 1;
    res.json({ ok: true, wave: pv.wave, resume: pv.resume, isLast: pv.isLast, lastWave: pv.lastWave, count: pv.rows.length, byCorp, keys: pv.rows.slice(0, 500).map((t) => t.key), needApproval: pv.isLast && !pv.resume && pv.op.cfg.settings.twoPerson !== false });
  }));
  adminRouter.post('/pwrotate/ops/:id/wave', ...gateOtp, pwSafe(async (req, res) => {
    const R = await import('../../pwrotate/runner.js');
    const r = await R.startWave(idOf(req), { by: who(req), corps: strs(req.body?.corps, 200), keys: strs(req.body?.keys), ackAttention: req.body?.ackAttention === true });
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
    audit(req, req.body?.re === true ? '비밀번호 변경 재검증 시작' : '비밀번호 변경 검증 시작(다시 보내지 않음)', idOf(req), `${r.started}대`);
    res.json({ ok: true, started: r.started });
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
    audit(req, req.body?.cancel === true ? '비밀번호 변경 회차 취소' : '비밀번호 변경 회차 닫기', idOf(req), `확인 필요로 남은 서버 ${r.attentionLeft ?? 0}대`);
    res.json(r);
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
    const which = ['cur', 'prev', 'plan'].includes(req.body?.which) ? req.body.which : 'cur';
    const r = await L.revealValue(key, account, which, { by: who(req) });
    audit(req, r.ok ? '서버 비밀번호 열람(한 대)' : '서버 비밀번호 열람 실패', key, `계정 ${account} · ${which === 'cur' ? '현재 값' : which === 'prev' ? '이전 값' : '변경 예정 값'}`);
    res.set('Cache-Control', 'no-store');
    if (!r.ok) return res.status(r.reason === 'not-found' ? 404 : 409).json({ ok: false, reason: r.reason === 'empty' ? '그 칸에 값이 없습니다' : r.reason === 'not-found' ? '원장에 없는 서버 · 계정입니다' : '값을 열지 못했습니다(암호화 키를 확인하세요)' });
    res.json({ ok: true, value: r.value, hideAfterSec: S.loadSettings().revealSeconds });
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
    const r = await A.saveLink(idOf(req), { url: b.url, baseDn: b.baseDn, bindDn: b.bindDn, domain: b.domain, password: b.password, ...('caPem' in b ? { caPem: b.caPem } : {}) });
    audit(req, 'AD 컴퓨터 목록 연결 저장', idOf(req), `${String(b.url || '').slice(0, 120)}${r.droppedPassword ? ' · 주소 · 계정이 바뀌어 저장 비밀번호를 버림' : ''}`);
    res.json(r);
  }));
  adminRouter.delete('/pwrotate/ad/:id', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    await A.removeLink(idOf(req));
    audit(req, 'AD 컴퓨터 목록 연결 삭제', idOf(req));
    res.json({ ok: true });
  }));
  adminRouter.post('/pwrotate/ad/:id/sync', ...gateOtp, pwSafe(async (req, res) => {
    const A = await import('../../pwrotate/ad.js');
    const r = await A.syncCorp(idOf(req));
    audit(req, r.ok ? 'AD 컴퓨터 목록 읽기' : 'AD 컴퓨터 목록 읽기 실패', idOf(req), r.ok ? `${r.count}대${r.complete ? '' : ' · 끝까지 못 읽음'}` : String(r.reason || '').slice(0, 200));
    res.status(r.ok ? 200 : 502).json(r);
  }));
  adminRouter.get('/pwrotate/ad/:id/computers', ...gate, pwSafe(async (req, res) => { const A = await import('../../pwrotate/ad.js'); res.json({ ok: true, rows: await A.listComputers(idOf(req)) }); }));
}
