/**
 * keyvault/adapters/network.js — 네트워크 장비(CVP 서버 cvp-servers.json · SAN 스위치 sanswitch-devices.json)의 계정(비밀 없음). 모양은 common.js.
 *
 *  · 저장소는 두 도구의 등록부 그대로다 — 저장은 saveServer · saveDevice 로만 하고 **계정 칸 밖은 지금 값을 그대로 다시 싣는다**(두 함수 모두 전 칸을 입력에서 다시 써서,
 *    계정 칸만 보내면 담당 엣지 · 포트 · 인증서 검증 · 수집 켜짐이 기본값으로 돌아간다).
 *  · SAN 등록부의 함정 둘: ‘********’ 를 비밀번호로 저장한다 → 유지할 때는 칸을 아예 빼고, 받은 값은 secretGiven 으로 거른다 · 모르는 id 면 새 장비를 만든다 → 저장과 같은 틱에서 실재를 본다.
 *  · CVP 는 인증 방식 하나만 저장한다 — 방식을 바꾸면 반대쪽 비밀이 지워진다(effect.note 로 먼저 말한다).
 *  · 묶음 · 구분 전체 계정은 이 바탕에 없다(장비마다 자기 계정). 두 등록부 모두 빈 계정을 받지 않아 지우기는 언제나 거절이다.
 *  · 엣지가 수집하는 장비도 계정은 중앙에 있다 — 상태는 보통 상태이고 edge 칸에 엣지 이름만 싣는다. 이 포탈은 붙지 않으므로 확인(canTest)은 못 한다.
 *  · ‘확인됨’ 은 **지금 자격으로 로그인에 성공한 때를 아는 경우만**이다 — 자격이 지금 값이 된 때(sinceOf)보다 늦게 시작한 수집의 성공 또는 이 화면의 확인.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../../config.js';
import * as CVP from '../../cvp/registry.js';
import { cvpAuthGuard, credOf as cvpCredOf, cvpResultDev, testServerConnection } from '../../cvp/poller.js';
import { getStatus } from '../../cvp/store.js';
import { loadSettings as cvpSettings } from '../../cvp/settings.js';
import { edgeCvpStatuses } from '../../central/cvpEdge.js';
import { configPullMs as cvpPullMs } from '../../agent/cvpConfigPull.js';
import { isDemoId } from '../../mock/demo/cvp.js';
import * as SAN from '../../sanswitch/registry.js';
import { sanAuthGuard, sanResultDev, testDeviceConnection } from '../../sanswitch/poller.js';
import { getSnapshot } from '../../sanswitch/store.js';
import { edgeSanSwitchSnapshotFor } from '../../central/sanSwitchEdge.js';
import { configPullMs as sanPullMs } from '../../agent/sanSwitchConfigPull.js';
import { isSanDemoId } from '../../mock/demo/sanswitch.js';
import { listDatacenters, datacentersLoadError } from '../../datacenter/store.js';
import { credKeyOf, isUnreadStop, isAuthFailureText, isPeerRejectText } from '../../util/authGuard.js';
import { credFingerprintParts } from '../../util/credFingerprint.js';
import { createYielder } from '../../util/timeSlice.js';
import { numOrNull } from '../../util/numOrNull.js';
import { passwordInput, nameInput, secretGiven, sameUser, failedLogin } from '../ops.js';
import { fileSealRefusal } from '../own.js';
import { refOf, NO_CORP, SIG, IDENT, identOf, reachOf, HELD_BACK } from './common.js';
import { attemptKey } from '../attemptKey.js';
import { credSig } from '../accounts.js';
import { SEEN, markOf } from '../seen.js';

export const family = 'network';
export const kinds = Object.freeze(['network']);

const t = (v, max = 256) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max).trim();
const lc = (v) => t(v).toLowerCase();
const no = (code, reason, status = 409, extra = {}) => ({ ok: false, code, reason, status, ...extra });
const ms = (v) => numOrNull(v) ?? 0;
const isEdgeNode = () => !!config.agent?.centralUrl;
/** 수집 한 번의 길이를 모를 때 쓰는 값 — 시작 시각을 실제보다 이르게 잡아 ‘확인됨’ 을 덜 말한다(장비 시한보다 짧지 않게). */
const SPAN_UNKNOWN_MS = 180_000;
const cvpSpan = () => Math.max(SPAN_UNKNOWN_MS, ms(cvpSettings().deviceTimeoutMs));
const TOKEN_MAX = 8_192;

/* ── 두 등록부의 다른 점 ─────────────────────────────────────── */

const STORES = Object.freeze({
  cvp: Object.freeze({
    key: 'cvp', sub: 'CVP', what: 'CVP 서버', tool: 'CVP 네트워크 스위치', file: 'cvp-servers.json', auths: Object.freeze(['password', 'token']), guard: cvpAuthGuard,
    loadError: () => CVP.registryLoadError(), undoPoint: () => CVP.registryUndoPoint(), ids: () => CVP.listServers().map((s) => s.id), raw: (id) => CVP.getServerWithSecret(id), isDemo: isDemoId, pullMs: cvpPullMs,
    authOf: (d) => (d.authMode === 'password' ? 'password' : 'token'), secretOf: (d) => (d.authMode === 'password' ? d.password : d.token), userOf: (d) => (d.authMode === 'password' ? t(d.username) : ''),
    credOf: cvpCredOf, resultOf: cvpResultDev, addrOf: (d) => t(d.host),
    issue: (body, d) => CVP.serverInputIssue(body, d), save: (body) => CVP.saveServer(body),
    /** 저장 입력 — 가려진 비밀(‘********’)은 이 등록부의 ‘주지 않음’ 신호다. */
    bodyOf: (d, p) => ({ ...CVP.getServer(d.id), authMode: p.auth, username: p.username, ...(p.given ? { [p.auth]: p.secret } : {}) }),
    lastOf: (d) => cvpLast(getStatus(d.id)),
    edgeLastOf: (d, ctx) => { const x = ctx.cvpEdge().get(`${d.id}\n${lc(d.agent)}`); return x ? { ...cvpLast(x), stop: x.authStopped || null, pushedAt: ms(x.pushedAt) } : null; },
    /** 엣지의 거부가 지금 자격의 것인가 — 거부한 때, 또는 엣지가 새 값을 받고도 남을 만큼 지난 보고인가. */
    edgeStopMine: (d, last, settled) => settled > 0 && (Math.max(ms(last.stop.at), ms(last.stop.since)) >= settled || last.pushedAt >= settled + ms(cvpSettings().intervalMs) + cvpSpan()),
    login: async (d, p, { stored, maySend }) => cvpResult(await testServerConnection({ ...d, id: stored ? d.id : undefined, authMode: p.auth, username: p.username, password: undefined, token: undefined, [p.auth]: p.secret }, { maySend }), p.secret),
  }),
  san: Object.freeze({
    key: 'san', sub: 'SAN 스위치', what: 'SAN 스위치', tool: 'SAN 스위치', file: 'sanswitch-devices.json', auths: Object.freeze(['password']), guard: sanAuthGuard,
    loadError: () => SAN.registryLoadError(), undoPoint: () => SAN.registryUndoPoint(), ids: () => SAN.listDevices().map((d) => d.id), raw: (id) => SAN.getDeviceWithSecret(id), isDemo: isSanDemoId, pullMs: sanPullMs,
    authOf: () => 'password', secretOf: (d) => d.password, userOf: (d) => t(d.username),
    credOf: (d) => ({ id: d.id, username: d.username, password: d.password }), resultOf: sanResultDev, addrOf: (d) => `${t(d.host)}:${d.collectMethod === 'rest' ? Number(d.httpsPort) || 443 : Number(d.sshPort) || 22}`,
    issue: (body) => SAN.deviceInputIssue(body), save: (body) => SAN.saveDevice(body),
    /** 저장 입력 — 비밀번호를 유지하려면 칸이 없어야 한다(가린 값도 비밀번호로 저장된다). */
    bodyOf: (d, p) => { const { hasPassword, password, ...cur } = SAN.listDevices().find((x) => x.id === d.id) || {}; void hasPassword; void password; return { ...cur, username: p.username, ...(p.given ? { password: p.secret } : {}) }; },
    lastOf: (d) => sanLast(getSnapshot(d.id)),
    edgeLastOf: (d) => { const x = edgeSanSwitchSnapshotFor(d.id); return x ? { ...sanLast(x), stop: x.extra?.authStopped || null, fp: x.extra?.credFp || null, pushedAt: ms(x.pushedAt) } : null; },
    /** SAN 은 엣지가 거부된 자격의 지문을 함께 올린다 — 그것과 지금 값을 견준다. */
    edgeStopMine: (d, last) => { const f = credFingerprintParts(d.username, d.password); return !!last.fp && last.fp.user === f.user && last.fp.len === f.len && last.fp.hash === f.hash; },
    login: async (d, p, { maySend }) => sanResult(await testDeviceConnection({ ...SAN.normalizeDeviceInput(d), username: p.username, password: p.secret, singlePasswordAttempt: true }, { maySend }), p.secret),
  }),
});
const ALL = Object.freeze(Object.values(STORES));

/**
 * 최근 수집 → {okAt(마지막 성공), began(그 수집이 시작한 때), failed}.
 * 엣지 시계가 앞서면 수집 시각이 ‘받은 시각’ 으로 잘려 온다 — 실패한 주기에도 계속 늦어지므로 성공한 보고만 쓰고, 시작 시각은 한 시간 더 이르게 본다.
 */
const CLOCK_SLACK_MS = 3_600_000;
const slackOf = (x) => (x.edgeClockAheadMs ? CLOCK_SLACK_MS : 0);
function cvpLast(x) {
  if (!x) return null;
  const okAt = x.edgeClockAheadMs && x.ok !== true ? 0 : ms(x.collectedAt);   // 실패한 주기는 직전 성공 시각을 이어 갖는다(그때의 길이는 없다)
  return { okAt, began: okAt ? okAt - ((x.ok === true ? numOrNull(x.durationMs) : null) ?? cvpSpan()) - slackOf(x) : 0, failed: x.ok !== true && x.pending !== true };
}
function sanLast(x) {
  if (!x) return null;
  const okAt = x.ok === true ? ms(x.collectedAt) : 0;   // 실패한 스냅샷의 시각은 ‘시도한 때’ 다
  return { okAt, began: okAt ? okAt - (numOrNull(x.durationMs) ?? SPAN_UNKNOWN_MS) - slackOf(x) : 0, failed: x.ok !== true };
}

/* ── 연결 시험 결과 → 짧은 말(값 없음) ────────────────────────── */

const scrub = (v, secret) => { const s = String(v || '').replace(/\s+/g, ' '); return (typeof secret === 'string' && secret.length >= 4 ? s.split(secret).join('***') : s).slice(0, 160); };
const REJECTED = Object.freeze({ ok: false, kind: 'auth-rejected', reason: '로그인이 거부됐습니다(다시 시도하지 않습니다 — 계정 잠금 방지).' });
const sentOf = (r) => (r?.passwordSent ? { passwordSent: true } : {});
const WITHHELD = Object.freeze({ ok: false, kind: 'withheld', withheld: true, reason: '' });
function cvpResult(r, secret) {
  if (r?.ok) return { ok: true, kind: 'ok', reason: '' }; if (r?.withheld) return { ...WITHHELD };
  const why = String(r?.reason || '');
  if (isPeerRejectText(why)) return { ok: false, kind: 'tls', reason: 'CVP 의 인증서를 신뢰하지 않아 끊었습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.' };
  if (r?.authFailed) return { ...REJECTED };
  if (why.startsWith('로그인은 됐지만')) return { ok: false, kind: 'read-failed', reason: scrub(why, secret) };
  return { ok: false, kind: 'connect', reason: `접속하지 못했습니다(${scrub(why, secret)})`, ...sentOf(r) };
}
function sanResult(r, secret) {
  if (r?.ok) return { ok: true, kind: 'ok', reason: '' }; if (r?.withheld) return { ...WITHHELD };
  const why = String(r?.reason || '');
  if (isPeerRejectText(why)) return { ok: false, kind: 'hostkey', reason: '스위치의 호스트키 · 인증서를 신뢰하지 않아 끊었습니다 — 설정 › 보안 › 장비 신뢰에서 지문을 확인 · 승인하세요.' };
  const inside = /^switchshow: /.test(why);   // 로그인한 뒤 필수 명령이 실패했다 — 그 안의 ‘permission denied’ 는 계정 거부가 아니다
  if (!inside && isAuthFailureText(why)) return { ...REJECTED };   // phase ‘ssh-auth’ 만으로 가르지 않는다 — 인증 단계의 시한 초과도 같은 값이다
  if (inside || r?.phase === 'exec' || r?.phase === 'parse') return { ok: false, kind: 'read-failed', reason: `로그인은 됐지만 스위치 정보를 읽지 못했습니다(${scrub(why, secret)})` };
  return { ok: false, kind: 'connect', reason: `접속하지 못했습니다(${scrub(why, secret)})`, ...sentOf(r) };
}

/* ── 못 읽음 · 찾기 ──────────────────────────────────────────── */

const unreadOf = (st) => (st.loadError() ? { code: 'registry-unreadable', reason: `${st.what} 등록부(${st.file})를 읽지 못했습니다.` } : null);
/** 둘 다 못 읽었을 때만 바탕 전체의 오류다 — 하나만이면 읽은 쪽은 그대로 보이고, 못 읽은 쪽은 ‘모름’ 한 줄로 드러난다(대수를 모른다). */
export const loadError = () => { const bad = ALL.map(unreadOf).filter(Boolean); return bad.length === ALL.length ? { code: bad[0].code, reason: bad.map((x) => x.reason).join(' ') } : null; };
/** 한쪽 등록부만 못 읽었는가 — 법인별 대수에 그쪽이 빠져 있다는 뜻이다(화면이 줄은 보이고 수는 ‘모름’ 으로 할 근거). */
export const partialError = () => (loadError() ? null : ALL.map(unreadOf).find(Boolean) || null);

const UNREAD_TAIL = ':unreadable';
const SAFE_ID = /^[A-Za-z0-9_.-][A-Za-z0-9_.:-]{0,195}$/;
/** ref 에 쓰는 id — 등록부가 만드는 id 는 그대로 들어간다. 손으로 고친 파일의 다른 글자는 지문으로 바꾼다(열 수 없는 줄을 만들지 않게). */
const tailOf = (id) => (SAFE_ID.test(String(id)) ? String(id) : `:${crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 24)}`);
const refIn = (st, id) => refOf(family, `${st.key}.${tailOf(id)}`);
/** 대상의 주소 · 계정이 화면과 같은가를 견주는 글자(이 함수 하나). 라우트가 400자로 자르므로 같은 길이로 맞춘다. */
const expectOf = (st, d) => [lc(st.addrOf(d)), st.authOf(d), st.userOf(d)].join('|').slice(0, 400).trim();

/** 이 장비의 접속처와 계정(비밀 포함) — 화면이 본 그 값인가를 메모리에서만 견준다. 메모 · 담당 엣지 · 수집 켬은 넣지 않는다(그것만 바뀐 저장은 막지 않는다). */
const credText = (st, d) => JSON.stringify([expectOf(st, d), st.secretOf(d) ?? null]);
/** 대상 전용 자리의 서명(seen.js) — 없는 장비는 null. */
export function seen(id) { const g = pick(id); return g.ok ? { ref: refIn(g.st, g.d.id), mark: markOf(credText(g.st, g.d)) } : null; }

/** @returns {{ok:true, st:object, d:object}|object} d 는 등록부 원본(비밀 포함) — 응답에 펼치지 않는다. */
function pick(id, expectAddr) {
  const m = /^(cvp|san)\.(.+)$/.exec(t(id, 220)); const gone = () => no('not-found', '장비를 찾을 수 없습니다.', 404);
  if (!m) return gone();
  const st = STORES[m[1]]; const bad = unreadOf(st); if (bad) return no(bad.code, bad.reason, 503);
  const d = SAFE_ID.test(m[2]) ? st.raw(m[2]) : st.raw(st.ids().find((x) => tailOf(x) === m[2]) ?? '');
  if (!d) return gone();
  if (expectAddr !== undefined && (typeof expectAddr !== 'string' || expectAddr !== expectOf(st, d))) return no('moved', '대상의 주소나 계정이 화면과 다릅니다 — 화면을 다시 읽으세요.');
  return { ok: true, st, d };
}

/** 이 포탈이 그 장비에 직접 붙는가 — 중앙은 담당이 비었을 때, 엣지 포탈은 자기 몫일 때(각 등록부의 ‘이 노드가 수집할 장비’ 와 같은 규칙). */
const isDirect = (d) => (isEdgeNode() ? !!t(d.agent) && CVP.agentKeyEq(d.agent, config.agent?.name) : !t(d.agent));
/** 확인 접속을 할 수 없는 까닭(없으면 ''). */
function blockWhy(st, d) {
  if (st.isDemo(d.id)) return '데모 장비라 실제로 접속하지 않습니다.';
  if (isDirect(d)) return '';
  return t(d.agent) ? `엣지(${t(d.agent, 64)})가 수집하는 장비라 이 포탈에서 붙지 않습니다.` : '중앙 포탈이 수집하는 장비라 이 포탈에서 붙지 않습니다.';
}
const pullMinutes = (st) => Math.max(1, Math.ceil(st.pullMs() / 60_000));
const edgeNote = (st, d) => (isDirect(d) || !t(d.agent) ? '' : `엣지(${t(d.agent, 64)})가 수집합니다 — 저장한 값이 엣지에 반영되기까지 최대 약 ${pullMinutes(st)}분 걸립니다.`);

/* ── 상태 ────────────────────────────────────────────────────── */

/** 그 자격으로 성공한 때(이 프로세스가 아는 것 — 파일에 쓰지 않는다) — 열쇠는 접속처 + 자격의 넓은 지문이라 값이 바뀌면 버려진다. 짧은 지문(credHashOf)이면 길이가 같은 다른 비밀번호가 드물게 겹쳐, 확인한 적 없는 값을 ‘확인됨’ 이라 했다(재현). */
const _okBy = new Map();
const okKey = (st, d) => `${st.key}.${d.id}`;
const okHash = (st, d) => `${lc(st.addrOf(d))}\n${credKeyOf(st.credOf(d))}`;
function noteOk(st, d, at) { const h = okHash(st, d); const cur = _okBy.get(okKey(st, d)); if (cur?.hash === h && cur.at >= at) return; _okBy.set(okKey(st, d), { hash: h, at }); }
const okAtOf = (st, d) => { const x = _okBy.get(okKey(st, d)); return x && x.hash === okHash(st, d) ? x.at : 0; };

const fileTime = (st) => { try { return fs.statSync(path.join(config.configDir, st.file)).mtimeMs; } catch { return null; } };
function ctxOf() {
  const files = new Map(); let edge = null;
  return {
    corps: datacentersLoadError() ? null : new Map(listDatacenters().map((d) => [lc(d.id), String(d.id)])),
    fileAt: (st) => { if (!files.has(st.key)) files.set(st.key, fileTime(st)); return files.get(st.key); },
    /** 엣지가 보고한 CVP 상태 — 같은 서버 · 같은 담당이 여럿이면 가장 늦게 받은 것. */
    cvpEdge: () => { if (edge) return edge; edge = new Map(); for (const x of edgeCvpStatuses()) { const k = `${x.cvpId}\n${lc(x.agent)}`; const cur = edge.get(k); if (!cur || ms(x.pushedAt) > ms(cur.pushedAt)) edge.set(k, x); } return edge; },
  };
}
/**
 * 자격이 **늦어도 언제부터** 지금 값인가. CVP 는 저장 시각, SAN 은 시각 칸이 없어 등록부 파일이 마지막으로 쓰인 때를 쓴다(다른 장비를 고쳐도 늦춰질 뿐 앞당겨지지 않는다).
 * 엣지 포탈의 사본은 중앙 시계의 저장 시각을 갖고 있으므로 파일 시각으로 본다. 모르면 null — ‘확인됨’ 을 말하지 않는다.
 */
const sinceOf = (st, d, ctx) => (st.key === 'cvp' && !isEdgeNode() ? numOrNull(d.updatedAt) : null) ?? ctx.fileAt(st);

/** 저장된 비밀을 풀지 못했는가 — 복호 실패는 빈 글자로 열린다(secretVault openSecret). 두 등록부는 빈 비밀번호를 저장하지 않으므로 ‘저장한 적 없음’ 은 칸이 아예 없는 것이다. */
const lostSecret = (st, d) => st.secretOf(d) === '';

function stateOf(st, d, ctx) {
  if (!st.secretOf(d)) {
    if (lostSecret(st, d)) return { state: 'unknown', why: st.authOf(d) === 'token' ? '저장된 토큰을 풀지 못했습니다' : '저장된 비밀번호를 풀지 못했습니다', lastOkAt: 0 };
    return { state: 'none', why: st.authOf(d) === 'token' ? '토큰이 저장돼 있지 않습니다' : '비밀번호가 저장돼 있지 않습니다', lastOkAt: 0 };
  }
  const direct = isDirect(d); const last = direct ? st.lastOf(d) : st.edgeLastOf(d, ctx); const since = sinceOf(st, d, ctx);
  const settled = since == null ? 0 : since + (direct ? 0 : st.pullMs());   // 엣지는 늦어도 이때 지금 값을 받았다
  if (last?.okAt && settled && last.began >= settled) noteOk(st, d, last.okAt);
  const lastOkAt = okAtOf(st, d);
  const stop = direct ? st.guard.peekAuthStop(st.credOf(d)) : last?.stop || null;
  if (stop && isUnreadStop(stop)) return { state: 'unknown', why: '로그인 거부 기록을 읽지 못했습니다', lastOkAt };
  if (stop && (direct || st.edgeStopMine(d, last, settled))) {
    const stoppedAt = ms(stop.at) || ms(stop.since) || null;
    // 거부 뒤에 이 화면의 확인이 성공했다 — 그런데도 정지가 남아 있다(보통은 그 도구의 연결 시험이 저장된 값 그대로 통하면 정지를 푼다 — authGuard clearByTest)
    if (lastOkAt && stoppedAt && lastOkAt > stoppedAt) return { state: 'stopped', why: `로그인은 되지만 주기 수집이 멈춰 있습니다 — ${st.tool} 화면에서 지금 수집하세요`, stoppedAt, lastOkAt };
    return { state: 'rejected', why: '이 장비가 로그인을 거부해 주기 수집을 멈췄습니다', stoppedAt, lastOkAt };
  }
  if (lastOkAt) return { state: 'ok', why: '', lastOkAt };
  return { state: 'unverified', why: stop ? '엣지가 알린 거부는 지금 계정의 것인지 확인되지 않았습니다' : last?.failed ? '최근 수집이 접속하지 못했습니다(계정 거부는 아님)' : '', lastOkAt: 0 };
}

/* ── 읽기 ────────────────────────────────────────────────────── */

const corpOf = (d, ctx) => { const id = t(d.datacenterId, 64); if (!id) return { corp: NO_CORP }; if (!ctx.corps) return { corp: id }; const hit = ctx.corps.get(id.toLowerCase()); return hit ? { corp: hit } : { corp: NO_CORP, corpMissing: id }; };
/** 한 대 = 한 줄(장비마다 자기 계정 하나). 원본을 펼치지 않는다 — 비밀 칸이 실리지 않게 아는 칸만 고른다. */
function rowOf(st, d, ctx) {
  const s = stateOf(st, d, ctx); const has = s.state !== 'none';
  return {
    ref: refIn(st, d.id), name: t(d.name, 64) || t(d.host) || String(d.id), addr: st.addrOf(d), sub: st.sub, ...corpOf(d, ctx), group: '', groupId: '', kind: 'network', base: 'network',
    edge: isDirect(d) ? '' : t(d.agent, 64), enabled: d.enabled !== false, expectAddr: expectOf(st, d), ...reachOf(!blockWhy(st, d)), [IDENT]: identOf(okKey(st, d), t(d.name, 64), lc(st.addrOf(d)), lc(d.agent)),
    level: has ? 'target' : '', who: has ? st.userOf(d) : '', acct: has ? `net:${st.key}.${tailOf(d.id)}` : '', auth: has ? st.authOf(d) : '', keyName: '', features: null, setAt: null, ...s, [SIG]: st.secretOf(d) ? credSig(JSON.stringify([st.authOf(d), st.userOf(d), st.secretOf(d)])) : '',
  };
}
const unreadRow = (st) => ({
  ref: refOf(family, `${st.key}.${UNREAD_TAIL}`), name: `${st.what} 등록부`, addr: '', sub: st.sub, corp: NO_CORP, group: '', groupId: '', kind: 'network', base: 'network', edge: '', enabled: true, expectAddr: '', ...reachOf(false),
  level: '', who: '', acct: '', auth: '', keyName: '', features: null, setAt: null, state: 'unknown', why: '등록부를 읽지 못해 몇 대인지 모릅니다', lastOkAt: 0,
});

/** only — 이 id 들만(가져오기의 대기 하나를 다시 볼 때). 못 읽은 등록부의 줄은 그때도 싣는다. */
export async function rows({ only = null } = {}) {
  const ctx = ctxOf(); const pause = createYielder(); const out = []; const live = new Set(); let whole = !only;
  for (const st of ALL) {
    if (unreadOf(st)) { whole = false; out.push(unreadRow(st)); continue; }
    for (const id of st.ids()) { if (only && !only.has(`${st.key}.${tailOf(id)}`)) continue; const d = st.raw(id); if (!d) continue; live.add(okKey(st, d)); out.push(rowOf(st, d, ctx)); await pause(); }
  }
  if (whole) for (const k of [..._okBy.keys()]) if (!live.has(k)) _okBy.delete(k);   // 지운 장비의 기억을 남기지 않는다
  return out;
}

/** 목록에 없는 장비 가운데 그 등록부를 읽지 못한 것 — id → 까닭(없어진 것이 아니다). */
export function missing(ids) { const out = new Map(); for (const id of ids) { const st = STORES[String(id).slice(0, 3)]; const bad = st ? unreadOf(st) : null; if (bad) out.set(String(id), bad.reason); } return out; }
/** 그 장비에 지금 저장된 자격의 열쇠 — attemptKey 라 비밀이 없다(토큰은 세지 않는다 — null). */
export function storedKey(id) { const g = pick(id); return g.ok && g.st.secretOf(g.d) ? attemptKey({ auth: g.st.authOf(g.d), username: g.st.userOf(g.d), password: g.st.secretOf(g.d) }) : null; }

const NO_GROUP = '네트워크 장비는 묶음 계정을 쓰지 않습니다 — 장비마다 자기 계정을 씁니다.';
export const groups = () => [];
export const groupChoices = () => [];

export async function target(id) {
  const g = pick(id); if (!g.ok) return g.code === 'registry-unreadable' ? { ref: refOf(family, t(id, 220)), error: { code: g.code, reason: g.reason } } : null;
  const { st, d } = g; const row = rowOf(st, d, ctxOf()); const has = row.level === 'target';
  const { state, why } = row; const token = row.auth === 'token';
  const note = [edgeNote(st, d), token ? '토큰의 만료일은 CVP 가 알려 주지 않습니다 — CVP 의 서비스 계정 화면에서 보고 여기에 적어 두면 만료 전에 표시합니다.' : '', isCentralOwned(d) ? CENTRAL_OWNED : ''].filter(Boolean).join(' ');
  return {
    ref: row.ref, name: row.name, addr: row.addr, sub: row.sub, corp: row.corp, ...(row.corpMissing ? { corpMissing: row.corpMissing } : {}), group: '', groupId: '', kind: row.kind, base: row.base, edge: row.edge, enabled: row.enabled, expectAddr: row.expectAddr, reach: row.reach, canTest: row.canTest,
    approved: true, split: false, lines: [row], auths: [...st.auths], [SEEN]: markOf(credText(st, d)), ...(note ? { note } : {}),
    steps: [
      { n: 1, level: 'target', label: '', who: row.who, acct: row.acct, auth: row.auth, keyName: '', features: null, use: has ? 'used' : 'none', state: has ? state : '', why },
      { n: 3, level: 'group', label: '', who: '', acct: '', auth: '', keyName: '', features: null, use: 'none', state: '', why: NO_GROUP },
    ],
  };
}

/* ── 바꾸기 ──────────────────────────────────────────────────── */

/** 엣지 포탈의 사본 — 다음 받기가 덮으므로 여기서 바꾸지 않는다. */
const isCentralOwned = (d) => isEdgeNode() && d.pulled === true;
const CENTRAL_OWNED = '중앙 포탈이 내려준 장비입니다 — 계정은 중앙 포탈의 키볼트에서 바꾸세요(여기서 바꾸면 다음 받기 때 덮입니다).';

/** 등록부가 던진 것 → 거절. 디스크 오류의 원문(경로가 들어 있다)은 싣지 않는다. */
function refused(e) {
  const code = typeof e?.code === 'string' ? e.code : ''; const text = String(e?.message || '');
  if (/^E[A-Z0-9]+$/.test(code) || !/[가-힣]/.test(text)) return no('save-failed', `등록부에 쓰지 못해 저장하지 않았습니다(${code || e?.name || '오류'}) — 설정 폴더의 여유 · 권한을 확인하세요.`, 503);
  const status = /-unreadable$/.test(code) || /^SECRETS_/.test(code) ? 503 : Number(e?.status) || 409;
  return no(code || 'registry-refused', text.slice(0, 400), status);
}

/** 넣은 값 → 저장할 계정. @returns {{ok:true, auth, username, secret, given, changed}|object} secret 은 확인 접속에만 쓴다(응답에 싣지 않는다). */
function plan(st, d, input) {
  const cur = { auth: st.authOf(d), username: st.userOf(d), secret: st.secretOf(d) };
  const auth = t(input.auth, 16) || cur.auth;
  if (!st.auths.includes(auth)) return no('bad-auth', `${st.sub === 'CVP' ? 'CVP' : 'SAN 스위치'} 등록부가 받는 인증 방식이 아닙니다.`, 400);
  let username = ''; let secret; let given;
  if (auth === 'token') {
    given = secretGiven(input.token); secret = given ? input.token.trim() : cur.auth === auth ? cur.secret : '';
    if (given && (!secret || secret.length > TOKEN_MAX || !/^[\x21-\x7e]+$/.test(secret))) return no('bad-token', '토큰에 쓸 수 없는 글자(공백 · 줄바꿈 · 한글)가 있거나 너무 깁니다 — 붙여 넣은 내용을 확인하세요.', 400);
  } else {
    const typed = input.username === undefined ? cur.username : t(input.username);
    // 이미 저장된 이름은 그대로 받는다 — 새 이름의 글자 규칙이 예전에 등록한 계정(예: 도메인 표기)의 비밀번호 교체까지 막지 않게
    if (typed && typed === cur.username && !t(input.domain)) username = typed;
    else { const n = nameInput({ auth, os: '', username: typed, domain: input.domain }); if (!n.ok) return n; username = n.username; }
    given = secretGiven(input.password); secret = given ? input.password : cur.auth === auth && sameUser(username, cur.username) ? cur.secret : '';
    if (given) { const p = passwordInput(input.password, { username, family, ack: input.ackPassword }); if (!p.ok) return p; }
  }
  if (!secret) {
    const what = auth === 'token' ? '토큰을' : '비밀번호를';
    const lost = cur.auth === auth && sameUser(username, cur.username) && lostSecret(st, d);
    return no('need-secret', lost ? `저장된 값을 풀지 못했습니다 — 새 ${what} 넣으세요.` : `${what} 넣으세요(계정 이름이나 인증 방식이 바뀌면 다시 넣어야 합니다).`, 400);
  }
  if (given) { const s = fileSealRefusal(st.file, `${st.what} 등록부`); if (s) return no(s.code, s.reason, s.status); }   // 다른 키로 적은 새 값은 원래 키를 되돌리면 열 수 없다(own.js 한 판정)
  const next = { ok: true, auth, username, secret, given, changed: given || auth !== cur.auth || username !== cur.username, stored: auth === cur.auth && username === cur.username && secret === cur.secret };
  const issue = st.issue(st.bodyOf(d, next), d); if (issue) return no('registry-refused', String(issue).slice(0, 300), 400);
  return next;
}
function effectOf(st, d, p) {
  const drops = st.key === 'cvp' && p.auth !== st.authOf(d) ? (p.auth === 'token' ? '저장돼 있던 계정 이름과 비밀번호는 지워집니다(CVP 등록부는 인증 방식 하나만 저장합니다).' : '저장돼 있던 API 토큰은 지워집니다(CVP 등록부는 인증 방식 하나만 저장합니다).') : '';
  const note = [drops, edgeNote(st, d)].filter(Boolean).join(' '); return { uses: 1, ...(note ? { note } : {}) };
}

/** 같은 장비에 확인 접속을 겹치지 않는다 — 두 번 누른 저장이 틀린 비밀번호를 두 번 보내지 않게. */
const _busy = new Set();
async function loginOnce(st, d, p, maySend = null) {
  const k = okKey(st, d); if (_busy.has(k)) return { ok: false, busy: true };
  _busy.add(k);
  try { return await st.login(d, p, { stored: !!p.stored, maySend }); } catch (e) { return { ok: false, kind: 'connect', reason: `접속하지 못했습니다(${scrub(e?.message || e, p.secret)})` }; } finally { _busy.delete(k); }
}
const BUSY = () => no('busy', '이 장비에 이미 접속하고 있습니다 — 끝난 뒤 다시 하세요.');

/**
 * 장비의 계정 저장. verify !== false 면 저장 전에 새 자격으로 한 번 로그인한다 — 이 포탈이 붙지 않는 장비(엣지 수집 · 데모)는 확인을 끄지 않으면 거절한다.
 * 넣은 것이 지금과 같으면(비밀을 넣지 않고 이름도 같음) 쓰지 않는다.
 */
export async function saveOwn({ id, expectAddr = null, input = {}, verify = true, by = '', dryRun = false, probe = false, still = () => null, maySend = null } = {}) {
  void by;   // 감사는 라우트가 남긴다 — 두 등록부에는 ‘누가’ 칸이 없다
  const g = pick(id, expectAddr); if (!g.ok) return g; const { st, d } = g; const label = t(d.name, 64) || t(d.host);
  if (isCentralOwned(d)) return no('central-managed', CENTRAL_OWNED);
  const p = plan(st, d, input && typeof input === 'object' ? input : {}); if (!p.ok) return p;
  const effect = effectOf(st, d, p); const check = verify !== false && p.changed; const block = check ? blockWhy(st, d) : '';
  if (block) return no('cannot-verify', `${block} 확인하지 않고 저장하려면 ‘먼저 확인’ 을 끄세요.`, 409, { effect });
  if (dryRun) return { ok: true, dry: true, effect };
  if (!p.changed) return { ok: true, unchanged: true, effect };
  let verifiedAt = 0; const was = credText(st, d);
  if (check) {
    const r = await loginOnce(st, d, p, maySend); if (r.busy) return BUSY(); if (r.withheld) return { ...HELD_BACK };
    if (!r.ok) return no('verify-failed', `${label} 에 이 ${p.auth === 'token' ? '토큰' : '계정'}으로 ${r.kind === 'read-failed' ? '확인하지' : '로그인하지'} 못해 저장하지 않았습니다 — ${r.reason}`, 409, { verified: failedLogin(label, r) });
    verifiedAt = Date.now();
    if (probe) { const at = verifiedAt; return { ok: true, probed: true, verified: { server: label, ok: true }, seen: () => { const x = st.raw(d.id); if (x && st.secretOf(x) === p.secret) noteOk(st, x, at); } }; }
  }
  // 로그인하는 동안 지워지거나 옮겨졌을 수 있다 — 저장과 같은 틱에서 다시 보고, 그 사이 바뀐 다른 칸(메모 · 담당)은 지금 값을 싣는다
  const g2 = pick(id, expectAddr); if (!g2.ok) return g2; const verified = verifiedAt ? { verified: { server: label, ok: true } } : {};
  if (credText(g2.st, g2.d) !== was) return no('moved', '확인하는 사이 이 장비의 계정이 바뀌었습니다 — 저장하지 않았습니다. 화면을 다시 읽으세요.', 409, verified); const mv = still(); if (mv) return { ...mv, ...verified };
  try { st.save(st.bodyOf(g2.d, p)); } catch (e) { return refused(e); }
  const after = st.raw(g2.d.id); if (verifiedAt && after && st.secretOf(after) === p.secret) noteOk(st, after, verifiedAt);
  return { ok: true, effect: effectOf(st, g2.d, p), ...(verifiedAt ? verified : { unverified: true }) };
}

/** 여러 장비를 한 번에(키볼트 가져오기) — 판정은 saveOwn 과 같다. 등록부의 저장 함수가 한 대씩이라 차례로 쓰고, 하나라도 못 쓰면 앞서 쓴 것을 되돌린다(장비가 수십 대라 한 번에 묶지 않는다). */
export function bulk() {
  const at = ({ id, expectAddr, input }) => { const g = pick(id, expectAddr); if (!g.ok) return g; if (isCentralOwned(g.d)) return no('central-managed', CENTRAL_OWNED); const p = plan(g.st, g.d, input && typeof input === 'object' ? input : {}); return p.ok ? { ok: true, ...g, p } : p; };
  return {
    ok: true, judge: (it) => { const j = at(it); return j.ok ? { ok: true, note: effectOf(j.st, j.d, j.p).note || '' } : j; },
    commit: (items) => {
      const js = []; for (const it of items) { const j = at(it); if (!j.ok) return { ...j, id: it.id }; if (j.p.changed) js.push(j); } const undos = [];
      /** 되돌리지 못한 등록부의 이름을 돌려준다(left) — 파일 바이트가 예전과 같으면 되돌린 것이다(util/fileUndo.js). */
      const undo = () => { const left = []; let bad = null; for (const [st, f] of [...undos].reverse()) { const r = put1(f); if (!r.ok) { bad = r; left.push(`${st.what} 등록부`); } } return bad ? { ...bad, code: 'undo-failed', left, reason: bad.reason } : { ok: true }; };
      for (const st of new Set(js.map((j) => j.st))) { const r = put1(() => { undos.push([st, st.undoPoint()]); }); if (!r.ok) return r; }
      for (const j of js) { const r = put1(() => j.st.save(j.st.bodyOf(j.d, j.p))); if (!r.ok) { const u = undo(); return { ...r, id: j.d.id, ...(u.ok ? {} : { left: u.left }) }; } }
      return { ok: true, undo };
    },
  };
}
const put1 = (fn) => { try { fn(); return { ok: true }; } catch (e) { return refused(e); } };

/** 두 등록부 모두 계정 없는 장비를 받지 않는다 — 지우는 대신 바꾸거나, 그 도구에서 장비의 수집을 끈다. */
export async function removeOwn({ id, expectAddr = null, by = '', dryRun = false } = {}) {
  void by; void dryRun;
  const g = pick(id, expectAddr); if (!g.ok) return g; const { st, d } = g;
  if (!st.secretOf(d) && !lostSecret(st, d)) return no('no-own', '이 장비에는 저장된 계정이 없습니다.', 404);
  return no('not-removable', `${st.what} 등록부는 계정 없는 장비를 받지 않아 지우지 않았습니다 — 다른 계정으로 바꾸거나, 수집을 멈추려면 ${st.tool} 화면에서 그 장비의 수집을 끄세요.`, 409,
    { effect: { uses: 1, note: '계정을 지우면 이 장비를 수집하지 못합니다.' } });
}

export async function saveGroup() { return no('no-group', NO_GROUP); }
export async function removeGroup() { return no('no-group', NO_GROUP); }

/** 저장된 자격으로 한 번 — 저장된 주소에만 붙고, 거부돼도 다시 시도하지 않는다. */
export async function test(id, { by = '', maySend = null } = {}) {
  void by;
  const g = pick(id); if (!g.ok) return g; const { st, d } = g;
  const block = blockWhy(st, d) || (st.secretOf(d) ? '' : lostSecret(st, d) ? '저장된 값을 풀지 못해 접속하지 않았습니다.' : '저장된 계정이 없습니다.'); if (block) return no('cannot-verify', block);
  const p = { auth: st.authOf(d), username: st.userOf(d), secret: st.secretOf(d), given: false, stored: true };
  const issue = st.issue(st.bodyOf(d, p), d); if (issue) return no('cannot-verify', String(issue).slice(0, 300));   // 저장된 주소가 지금 규칙(SSRF)에 걸린다
  const r = await loginOnce(st, d, p, maySend); if (r.busy) return BUSY(); if (r.withheld) return r;
  if (r.ok) noteOk(st, d, Date.now());   // 이 장비가 거부해서 선 정지는 두 도구의 연결 시험이 푼다(저장된 접속처 · 자격 그대로 통했을 때 — authGuard clearByTest)
  else if (r.kind === 'auth-rejected') st.guard.markAuthStopped(d.id, st.resultOf(d), r.reason);   // 저장된 값이 거부됐다 — 다음 주기가 같은 값을 또 보내지 않게
  return { ok: r.ok, kind: r.kind, reason: r.reason, who: p.username, ...sentOf(r) };
}

/** 시험 전용. */
export function _resetForTest() { _okBy.clear(); _busy.clear(); }
