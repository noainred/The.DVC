/**
 * bmusage/snapshot/run.js — 진단 스냅샷 **실행(이 노드)** · 보관 · 조회(v2.923 예정 · 리눅스 성능 4단계 · 설계 README §4.1).
 *
 * 사람이 누를 때만 돈다(주기 수집이 아니다). 이 노드가 수집하는 서버만 — 엣지 위임 서버는 그 엣지가 이 함수를 돌린다(routes/collector.js POST /bm-usage/snapshot).
 *
 * ⚠⚠ 원격 명령 실행 경로의 규약(security-api.md v2.923 · 테스트 `server/test/bmPerf2923Snapshot.test.js`):
 *   · 명령은 `command.js SNAPSHOT_COMMAND` 상수 하나 — 서버 이름 · 사유 · 사용자 이름 · 설정값을 명령에 넣지 않는다.
 *   · 읽기 전용 · sudo 자동 시도 없음 · 프로세스 인자 없음 · 출력 상한(명령 head -c + sshExec 상한 + 파서 줄 상한).
 *   · **서버당 동시 1건**(이 노드의 실행 중 집합 — 검사와 등록 사이에 await 가 없다) · **법인당 24시간 상한**(보관 표의 실행 수 — 보관 DB 를 못 열면 셀 수 없으므로 실행하지 않는다).
 *   · SSH 는 공용 `withSsh`(호스트키 확인 S-01 · 출력 상한)와 `withDeadline`(시한이 세션을 실제로 끊는다) · 인증 실패는 주기 수집과 같은 가드에 기록(poller.recordOsAuthOutcome).
 *   · 결과는 이 노드에 **7일** 보관(SNAPSHOT_KEEP_DAYS — 실행 때마다 보관 밖을 지운다). 중앙은 결과만 당긴다(복제 적재하지 않는다).
 *   · 사유 · 실행자는 보관 행과 감사 로그(라우트)에 남는다 — 명령에는 들어가지 않는다.
 *   · iDRAC 쪽은 **이미 가진 데이터만**(인벤토리의 최근 SEL/LC · 센서 순간값 · 전력 최신값) — Redfish 호출 0(hwFacts 와 같은 규약).
 */
import crypto from 'node:crypto';
import { withSsh, withDeadline } from '../../proxy/sshExec.js';
import { loginStart } from '../../sshaccess/accountTrust.js';
import { loginTimeoutMs } from '../../sshaccess/loginOnce.js';
import { outcomeText, unsureNow, stoodAt } from '../../sshaccess/outcome.js';
import { pwUnprovenLogin, noPwLoginText, pwUnsentWhy } from '../../sshaccess/loginMark.js';   // 비밀번호를 받기 전에 받아 준 로그인 — 비밀번호의 판정이 아니다
import { leftAccount } from '../onboard/refs.js';
import { SNAPSHOT_COMMAND, parseSnapshot, fitSnapshotResult, SNAPSHOT_RESULT_MAX, SNAPSHOT_CODE_STATUS, SNAPSHOT_CODES } from './command.js';
import { config } from '../../config.js';
import { SNAPSHOT_KEEP_DAYS } from '../settings.js';
import { isAuthFailureText, isPeerRejectText } from '../../util/authGuard.js';
import { cleanReason } from './reason.js';

/** 세션 시한(연결 + 명령 — 명령 안 sleep 2초 포함). 장비 시한보다 짧은 명령 시한(산수는 테스트가 고정). */
/**
 * 이 서버에 스냅샷을 실행할 수 없는 이유(없으면 null) — 실행(아래 runSnapshotLocal)과 GET 표지(routes/api/bmUsage.js actions.run — 10회차 L2)가 같은 판정.
 *   · 'demo-target'(다음 작업 ④ 2026-11-19): 데모(mock) 대상의 OS 표시는 응답 단계 합성이다(demoOs — 실제 SSH 등록이 없다). 스냅샷은 데모에서 합성하지 않는다
 *     — 예전에는 화면이 ‘OS + iDRAC’ 이라 말하는데 실행하면 ‘OS 계정이 없습니다’(no-os-path)였다. 데모 대상에는 절대 SSH 하지 않는다(osHost 를 만들지 않는다).
 *   · 'no-os-path': OS 등록(osHost)이 없다.
 *   · 'auth-unresolved'(다음 작업 ⑥ · 10회차 재확인 의심 2): 키 · 공통 계정 참조를 해석하지 못했다(onboard/refs.js — 주기 수집과 같은 판정) — 예전에는 표지가 열리고 누르면 거절됐다.
 */
export const snapshotOsPathIssue = (target) => (target?.demoOs === true ? 'demo-target'
  : !target?.osHost || !String(target.osHost.host || '').trim() ? 'no-os-path'
    : target.osHost.authError ? 'auth-unresolved' : null);
/**
 * 엣지 대행 대상(중앙이 가진 것은 봉투의 공개 대상 — osHost 가 없다)의 같은 판정: demoOs · paths('os' = 엣지가 OS 등록을 해석함) · osAuthUnresolved(publicTarget 이
 *   osHost.authError 로 만든 표지). 시험(bmUsageNextGb)이 snapshotOsPathIssue(x) === snapshotPublicPathIssue(publicTarget(x)) 를 대조한다.
 *   paths 를 모르면(배열이 아님) 판정하지 않는다(null — 엣지가 다시 거절한다). 판정 재료는 **마지막으로 가져온 봉투**다(화면이 그 시각을 밝힌다 — ⑥ b).
 */
export const snapshotPublicPathIssue = (pt) => (pt?.demoOs === true ? 'demo-target'
  : !Array.isArray(pt?.paths) ? null
    : !pt.paths.includes('os') ? 'no-os-path'
      : pt.osAuthUnresolved === true ? 'auth-unresolved' : null);
const PATH_ISSUE_REASON = Object.freeze({
  'demo-target': '데모 대상입니다 — 화면의 OS 값은 데모 합성이라 실제 SSH 경로가 없어 스냅샷을 실행하지 않습니다(데모에서 합성하지 않음).',
  'no-os-path': '이 서버에는 OS 계정(베어메탈 스토리지 등록부)이 없습니다 — 스냅샷은 SSH 경로가 있어야 합니다.',
});

export const SNAPSHOT_READY_MS = 15_000;
export const SNAPSHOT_CMD_MS = 30_000;
export const SNAPSHOT_DEADLINE_MS = 50_000;
/** 로그인 시한 — 수집 시한을 늘려 둔 느린 서버에서 여기만 짧으면, 누를 때마다 답 없음이 되어 그 서버의 수집이 쉰다. 전체 시한 안으로 자른다. */
export const snapshotReadyMs = (env = process.env) => Math.min(SNAPSHOT_DEADLINE_MS - 5_000, Math.max(SNAPSHOT_READY_MS, loginTimeoutMs(env)));
export const SNAPSHOT_KEEP_MS = SNAPSHOT_KEEP_DAYS * 86_400_000;   // settings.js 단일 원천(폴러 주기 정리와 같은 값)
export const SNAPSHOT_WINDOW_MS = 86_400_000;
// 사유 정제는 snapshot/reason.js(v2.929 — 집중 모니터링도 같은 함수를 쓰는데 이 파일을 import 하면 poller 순환이 생겨 나눴다). 재수출은 그대로.
export { cleanReason };

export { SNAPSHOT_CODE_STATUS, SNAPSHOT_CODES };

const _running = new Set();
/*
 * 반증 R2 — 법인당 24시간 상한이 동시 요청에 뚫렸다(서로 다른 서버 6대를 한꺼번에 → 상한 2 인데 6건 실행 · 재현). 상한은 ‘보관 행 + 실행 중’ 으로 센다:
 *   · 법인별 실행 중 수(_corpRunning)를 **동기적으로 예약**한다(검사와 증가 사이에 await 없음).
 *   · 보관 행 수(await)와 실행 중 수가 한 시점의 값이 되도록 [세기 → 검사 → 예약] 과 [보관 행 쓰기 → 예약 해제] 를 법인별 잠금(_corpLock) 안에서 한다
 *     — 잠금이 없으면 세기(DB) 직후 다른 실행이 ‘행 쓰기 + 해제’ 를 끝내 그 1건이 양쪽에서 빠질 수 있다. SSH 는 잠금 밖이다(법인 안 다른 서버를 막지 않는다).
 */
const _corpRunning = new Map();
const _corpLock = new Map();
async function withCorpLock(vc, fn) {
  const prev = _corpLock.get(vc) || Promise.resolve();
  let release; const gate = new Promise((r) => { release = r; });
  const tail = prev.then(() => gate);
  _corpLock.set(vc, tail);
  try { await prev; return await fn(); } finally { release(); if (_corpLock.get(vc) === tail) _corpLock.delete(vc); }
}
export function snapshotRunningKeys() { return [..._running]; }
export function snapshotCorpRunning(vc) { return _corpRunning.get(String(vc ?? '')) || 0; }
export function _resetSnapshotForTest() { _running.clear(); _corpRunning.clear(); _corpLock.clear(); }

/** iDRAC 순간값 · 최근 이벤트(이미 가진 데이터 — 장비 왕복 0). 등록이 없으면 null(경로 없음). */
export async function idracSnapshotFacts(target, deps = {}) {
  const id = String(target?.idrac?.regId || '').trim();
  if (!id) return null;
  const D = {
    getInventory: async (x) => (await import('../../idrac/invCache.js')).getInventory(x),
    getSensorSeries: async (x) => (await import('../../idrac/sensorStore.js')).getSensorSeries(x, { minutes: 0 }),
    powerLatest: async (x) => { try { const db = await (await import('../../idrac/db.js')).getDb(); return db?.latest ? db.latest(x) : null; } catch { return null; } },
    ...deps,
  };
  let inv = null; let sensor = null; let power = null;
  try { inv = await D.getInventory(id); } catch { inv = null; }
  try { sensor = (await D.getSensorSeries(id))?.latest || null; } catch { sensor = null; }
  try { power = await D.powerLatest(id); } catch { power = null; }
  // 93회차 F1: 매니저 로그(SEL · LC)를 못 읽은 인벤토리는 '이벤트 없음' 이 아니다 — null(못 읽음 · hwFacts selCritical 과 같은 판정).
  const events = Array.isArray(inv?.events) && inv?.collections?.events !== 'failed' ? inv.events.slice(0, 5).map((e) => ({ severity: String(e?.severity || '').slice(0, 16), at: String(e?.created || '').slice(0, 40), message: String(e?.message || '').slice(0, 200) })) : null;
  const temps = sensor?.temps && typeof sensor.temps === 'object' ? Object.entries(sensor.temps).slice(0, 12).map(([name, c]) => ({ name: String(name).slice(0, 48), c: typeof c === 'number' ? c : null })) : null;
  return {
    events, eventsAt: typeof inv?.collectedAt === 'number' ? inv.collectedAt : null,
    temps, sensorAt: typeof sensor?.t === 'number' ? sensor.t : null, cpuPct: typeof sensor?.cpu === 'number' ? sensor.cpu : null,
    powerW: typeof power?.watts === 'number' ? power.watts : null, powerAt: typeof power?.ts === 'number' ? power.ts : null,
  };
}

/**
 * 한 서버의 스냅샷을 이 노드에서 실행한다.
 * @param {object} p
 * @param {object} p.target   이 노드의 대상(osHost 자격증명 포함 — 반환값에는 싣지 않는다)
 * @param {string} p.reason   사유(cleanReason 통과분)
 * @param {string} p.by       실행자(사람 계정 또는 'central-portal:<계정>')
 * @param {object} p.settings bmusage 설정(snapshot.dailyCorpMax · topN · dmesgLines)
 * @param {object} [deps]     테스트 주입(ssh · db · 인증 가드 · iDRAC)
 */
export async function runSnapshotLocal({ target, reason, by = '', settings = {}, now = Date.now() } = {}, deps = {}) {
  const D = {
    withSsh, withDeadline,
    db: async () => import('../db.js'),
    authOutcome: async (tg, o) => (await import('../poller.js')).recordOsAuthOutcome(tg, o),
    authStop: async (tg) => (await import('../poller.js')).osAuthStopFor(tg),
    idrac: (tg) => idracSnapshotFacts(tg),
    ...deps,
  };
  const r = cleanReason(reason);
  if (!r) return { ok: false, code: 'bad-reason', reason: '사유를 2자 이상 적어야 합니다(감사 기록에 남습니다).' };
  if (!target || !target.key) return { ok: false, code: 'not-found', reason: '대상 서버를 찾지 못했습니다.' };
  // 경로 판정은 표지와 같은 함수 하나(위) — 7b: 키 · 공통 계정 참조를 해석하지 못한 서버는 접속하지 않는다(주기 수집과 같은 판정 — onboard/refs.js).
  const pathIssue = snapshotOsPathIssue(target);
  if (pathIssue) return { ok: false, code: pathIssue, reason: pathIssue === 'auth-unresolved' ? String(target.osHost.authError).slice(0, 300) : PATH_ISSUE_REASON[pathIssue] };
  // ⚠ 동시 1건: 검사와 등록 사이에 await 를 두지 않는다(같은 틱의 두 요청이 둘 다 통과하지 않게).
  if (_running.has(target.key)) return { ok: false, code: 'busy', reason: '이 서버의 스냅샷이 이미 실행 중입니다 — 끝난 뒤 다시 누르세요.' };
  _running.add(target.key);
  const vc = String(target.vcenterId || '');
  let reserved = false;
  try {
    const DB = await D.db();
    if (!(await DB.snapshotStoreAvailable())) return { ok: false, code: 'store-unavailable', reason: '스냅샷 보관 DB 를 열 수 없어 실행하지 않았습니다(하루 상한을 셀 수 없습니다).' };
    const snapCfg = settings?.snapshot || {};
    const max = Math.max(1, Number(snapCfg.dailyCorpMax) || 20);
    // 반증 R2: [보관 행 수 + 실행 중 수] 검사와 예약을 법인 잠금 안에서 — 검사와 예약 사이에 await 가 없다.
    const gate = await withCorpLock(vc, async () => {
      const rows = await DB.snapshotCountSince({ vcenterId: vc, since: now - SNAPSHOT_WINDOW_MS });
      if (rows == null) return { stop: { ok: false, code: 'store-unavailable', reason: '스냅샷 보관 DB 를 열 수 없어 실행하지 않았습니다(하루 상한을 셀 수 없습니다).' } };
      const inflight = _corpRunning.get(vc) || 0;
      const used0 = rows + inflight;
      if (used0 >= max) return { stop: { ok: false, code: 'daily-cap', reason: `이 법인의 24시간 스냅샷 상한(${max}회)에 닿았습니다(지금 ${used0}회${inflight ? ` — 실행 중 ${inflight}건 포함` : ''}).`, used: used0, max } };
      _corpRunning.set(vc, inflight + 1); reserved = true;
      return { used0 };
    });
    if (gate.stop) return gate.stop;
    const used = gate.used0;
    try { await DB.snapshotPrune({ before: now - SNAPSHOT_KEEP_MS }); } catch { /* 지우기 실패는 실행을 막지 않는다 — 주기 정리(poller pruneTick)가 다시 지운다 */ }
    const stopBefore = await D.authStop(target).catch(() => null);
    const t0 = Date.now(); const started = loginStart(); const oh = target.osHost; const shared = !!oh?.credAccountId && !oh.keyFingerprint && oh.credVersion != null;
    let code = 'ok'; let errText = ''; let result = null; let sent = false; let logged = false; let says = ''; let keySent = false; let unsent = '';   // keySent — 키를 실제로 냈다(19회차 PN-L8)
    try {
      const out = await D.withDeadline(SNAPSHOT_DEADLINE_MS, (signal) => D.withSsh({
        host: String(target.osHost.host).trim(), port: Number(target.osHost.port) || 22,
        username: String(target.osHost.username || 'root'), password: target.osHost.password || '', privateKey: target.osHost.privateKey || undefined, passphrase: target.osHost.passphrase || undefined,
        // 점검 1회차 S3: 비밀번호는 한 번만(k-i 로 같은 비밀번호를 다시 보내지 않는다 — 계층 공통 계정 비밀번호가 닿는 길이라 계정 잠금 횟수를 두 배로 셌다)
        readyTimeout: snapshotReadyMs(), signal, singlePasswordAttempt: true, onPasswordSent: () => { sent = true; }, onKeySent: () => { keySent = true; },
      }, async ({ exec }) => { logged = true; return exec(SNAPSHOT_COMMAND, SNAPSHOT_CMD_MS); }), '진단 스냅샷 시한 초과');
      const parsed = parseSnapshot(out?.stdout || '', { topN: snapCfg.topN, dmesgLines: snapCfg.dmesgLines });
      // 구획 표지가 하나도 없으면(Windows · 제한 셸) 리눅스 스냅샷이 아니다.
      if (!['cpu', 'mem', 'io', 'ss', 'dmesg'].some((k) => parsed.states[k] !== 'missing')) { code = 'not-linux'; errText = '구획 표지가 없습니다 — 리눅스 셸이 아니거나 명령이 제한된 계정입니다.'; }
      else result = parsed;
    } catch (e) {
      errText = String(e?.message || e).slice(0, 300); const denied = !logged && isAuthFailureText(errText);
      const how = { denied, privateKey: target.osHost.privateKey, sent }; unsent = pwUnsentWhy(e, how); if (unsent) errText = unsent;   // v3.141: 비밀번호를 보내지 않은 채 끝났다 — 비밀번호 로그인을 받지 않는 서버면 거부가 아니고, 나머지는 그 값의 거부가 아니다
      code = isPeerRejectText(errText) ? 'host-key' : denied && !noPwLoginText(e, how) ? 'auth' : /시한 초과|timeout|타임아웃/i.test(errText) ? 'timeout' : 'ssh-error';
    }
    const ms = Date.now() - t0; const stood = shared && stoodAt(oh.credAccountId, oh.credVersion);
    // 서버가 비밀번호를 받기 전에 로그인을 받아 줬다(sshaccess/loginMark.js) — 스냅샷은 그대로 싣되 정지 풀기 · 공통 계정의 통함에 넣지 않는다(비밀번호의 판정이 아니다)
    const unproven = logged && pwUnprovenLogin({ privateKey: target.osHost.privateKey, sent, keySent });
    try { await D.authOutcome(target, { ok: code === 'ok' && !unproven, errorText: code === 'auth' ? errText : '', started, passwordSent: sent && !logged && code !== 'auth', loggedIn: logged && !unproven, unsent: !!unsent }); } catch { /* 가드 기록 실패는 결과를 바꾸지 않는다 */ }
    // 누른 탓에 그 서버의 수집이 쉬거나, 셋째라 계정이 멈췄다(가장 큰 결과를 말하지 않던 판 — 반증 p1-3). 찍는 사이 이 계정에서 떨어져 나간 서버는 세지 않았으므로 말하지 않는다.
    //   보관하는 글(error)에는 시점이 지나도 맞는 것만, 지금의 형편(쉬는 시간 · 몇 번째)은 이 응답의 reason 에만.
    if (sent && !logged && code !== 'auth' && shared && !leftAccount(oh)) { const u = unsureNow(oh, stood); const head = `${errText.slice(0, 200)} —`; says = `${head}${outcomeText(u)}`; errText = `${head}${outcomeText(u, { keep: true })}`; }
    const idrac = await Promise.resolve(D.idrac(target)).catch(() => null);
    const id = crypto.randomUUID();
    const at = Date.now();
    // 반증 R4: 보관 상한 안에 맞춘다(큰 칸부터 · 덜어 낸 사실은 trimmed) — 즉시 응답과 보관본이 같은 내용이 되게 둘 다 이 결과를 쓴다.
    const full = fitSnapshotResult({ ...(result || {}), idrac, ...(errText ? { error: errText } : {}), ...(stopBefore ? { authStoppedBefore: { since: stopBefore.since, attempts: stopBefore.attempts } } : {}) }, SNAPSHOT_RESULT_MAX - 512);
    // 보관 행 쓰기와 예약 해제는 같은 법인 잠금 안에서(세는 쪽이 그 1건을 행으로도 실행 중으로도 못 보는 틈이 없게).
    const ins = await withCorpLock(vc, async () => {
      try { return await DB.snapshotInsert({ id, agent: config.agent?.name || '', key: target.key, vcenterId: vc, at, by, reason: r, ok: code === 'ok', code, ms, result: full }); }
      catch { return { ok: false }; }
      finally { if (reserved) { reserved = false; const n = (_corpRunning.get(vc) || 1) - 1; if (n > 0) _corpRunning.set(vc, n); else _corpRunning.delete(vc); } }
    });
    return { ok: code === 'ok', code, id, at, ms, key: target.key, result: full, stored: !!ins?.ok, ...(errText ? { reason: says || errText } : {}), used: used + 1, max };
  } finally {
    _running.delete(target.key);
    if (reserved) { const n = (_corpRunning.get(vc) || 1) - 1; if (n > 0) _corpRunning.set(vc, n); else _corpRunning.delete(vc); }
  }
}

/** 이 노드에 보관된 스냅샷 목록(결과 본문 없이). */
export async function listSnapshotsLocal({ key, limit = 20 } = {}, deps = {}) {
  const DB = deps.db ? await deps.db() : await import('../db.js');
  // 반증 R3: 보관 기간(7일) 밖 행은 정리 전이어도 보이지 않는다(정리는 실행 때 + 폴러 주기 정리).
  const list = await DB.snapshotList({ key, agent: config.agent?.name || '', limit, since: Date.now() - SNAPSHOT_KEEP_MS });
  if (list == null) return { ok: false, code: 'store-unavailable', reason: '스냅샷 보관 DB 를 열 수 없습니다.' };
  return { ok: true, snapshots: list, keepDays: SNAPSHOT_KEEP_MS / 86_400_000, running: _running.has(String(key)) };
}
/** 이 노드에 보관된 스냅샷 하나 — 키가 다르면 없는 것으로(다른 서버의 id 로 읽지 못하게). */
export async function getSnapshotLocal({ key, id } = {}, deps = {}) {
  const DB = deps.db ? await deps.db() : await import('../db.js');
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ''))) return { ok: false, code: 'not-found', reason: '스냅샷을 찾지 못했습니다.' };
  const s = await DB.snapshotGet(String(id), { since: Date.now() - SNAPSHOT_KEEP_MS });
  if (!s || s.key !== String(key) || s.agent !== (config.agent?.name || '')) return { ok: false, code: 'not-found', reason: '스냅샷을 찾지 못했습니다.' };
  return { ok: true, snapshot: s };
}
