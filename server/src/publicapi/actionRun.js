/**
 * publicapi/actionRun.js — 공개 API 쓰기 동작의 대상 찾기 · 범위 · 사전 점검 · 실행 · 승인 뒤 결과 따라가기.
 *   설계(사용자 컨펌 시안): docs/design/public-api-write/. 문의 순서와 응답 모양은 routes/publicApiActions.js 가 갖는다.
 *
 * ⚠ 실행은 **화면과 같은 함수**를 부른다(사본 금지) — 이슈 issues/store.createIssue · 백업 bareos/runNow · 복제 vmclone/runNow · Ping ping/monitor.pingNow.
 * ⚠ 키의 쓰기 범위가 비어 있으면 **쓰기 불가**다. auth/scope.js 의 writeScopedVcenterIds 에 넘기지 말 것 — 거기서는 빈 writeVcenters 가
 *   '조회 범위와 같다' 는 뜻이라(사람 계정의 하위호환) 범위를 고르지 않은 키가 조회 범위 전부에 쓸 수 있게 된다. 판정은 아래 keyScope 하나.
 */
import crypto, { createHash } from 'node:crypto';
import { store } from '../store.js';
import { addKeyMute, listMutes, removeMute } from '../alarm-mutes.js';
import { createIssue, issueStats, issuesSeq, waitIssuesPersist } from '../issues/store.js';
import { loadIssueSettings, suggestAssignee } from '../issues/settings.js';
import { issueViewers } from '../issues/visibility.js';
import { pingNow } from '../ping/monitor.js';
import { getJob as getBackupJob, registryLoadError } from '../bareos/registry.js';
import { runBlock, runLocked, startBackupNow } from '../bareos/runNow.js';
import { backupRunning } from '../bareos/poller.js';
import { getJob as getCloneJob, jobsLoadError } from '../vmclone/store.js';
import { cloneRunBlock, cloneRunning, startCloneNow } from '../vmclone/runNow.js';
import { jobDirectorId } from '../bareos/settings.js';
import { runIdActive } from '../vmclone/runner.js';
import { edgeStateOf, opOutcomeOf } from '../vmclone/dispatch.js';
import { targetsNow } from '../vmclone/opDispatch.js';
import { inRetryWindow } from '../util/jsonFileRead.js';
import { getApiKey, keyUsable, knownVcenterIds } from './keys.js';
import { actionAllowed, ACTION_BY_KEY } from './allowlist.js';
import {
  actionDb, expireDue, flushRateDenied, getRequest, insertRequest, listRunning, pendingFor, savePrecheck, decide, setRef, finishRequest, markUnknown, pruneActionDb, PENDING_TTL_MS, DAY,
} from './actionDb.js';

/** 문에서 막힌 것 — 라우트가 이 모양을 응답으로 바꾼다. extra 는 응답에 얹는 칸. */
export class ActionDenied extends Error {
  constructor(status, code, reason, extra = {}) { super(reason); this.status = status; this.code = code; this.extra = extra; }
}
const unknownTarget = () => new ActionDenied(404, 'unknown-target', '대상을 찾을 수 없습니다 — 없는 대상과 이 키의 조회 범위 밖을 구분하지 않습니다.');
const bad = (field, reason) => new ActionDenied(400, 'bad-body', reason, { field });

/* ── 범위 ─────────────────────────────────────────────────────────────────── */

/** 키의 범위 — read: Set 또는 null(전체) · write: 언제나 Set(비었으면 쓰기 불가). */
export const keyScope = (key) => ({ read: (key?.vcenters || []).length ? new Set(key.vcenters) : null, write: new Set(key?.writeVcenters || []) });

/** 이 vCenter 에 쓸 수 없는 까닭 — 'unknown'(없음 · 조회 밖 · 등록 해제) · 'write'(쓰기 밖) · null(됨). 요청 때와 승인 순간이 이 함수 하나를 쓴다. */
function scopeProblem(key, id) {
  const { read, write } = keyScope(key);
  const known = knownVcenterIds();
  if (!id || (known && !known.has(id)) || (read && !read.has(id))) return 'unknown';
  return write.has(id) ? null : 'write';
}
/** 조회 밖(없는 것 포함) 404 → 쓰기 밖 403. 통과하면 돌아온다. */
export function assertScope(key, vcenterId) {
  const id = String(vcenterId || '');
  const no = scopeProblem(key, id);
  if (no === 'unknown') throw unknownTarget();
  if (no) throw new ActionDenied(403, 'write-scope-denied', '이 키의 쓰기 범위 밖입니다 — 조회만 할 수 있습니다.', { vcenterId: id });
}
/** 전 법인 규칙(scope: all) — 조회 범위가 전체이고, 지금 등록된 vCenter 가 **전부** 쓰기 범위에 있는 키만. */
function assertFleetWrite(key) {
  const { read, write } = keyScope(key);
  const known = knownVcenterIds();
  if (read || !known || !known.size || [...known].some((id) => !write.has(id))) {
    throw new ActionDenied(403, 'write-scope-denied', '전 법인 규칙은 조회 범위가 전체이고 쓰기 범위가 등록된 vCenter 전부인 키만 걸 수 있습니다 — vcenterId 를 지정하세요.');
  }
}

/* ── 본문 ─────────────────────────────────────────────────────────────────── */

const text = (b, field, max) => {
  const v = b[field];
  if (typeof v !== 'string' || !v.trim()) throw bad(field, `‘${field}’ 는 글자여야 하고 비울 수 없습니다.`);
  if (v.length > max) throw bad(field, `‘${field}’ 는 ${max}자까지입니다.`);
  return v.trim();
};
/** 선언하지 않은 칸은 거절한다 — 오타 난 칸(day · scop)을 조용히 버리면 요청한 것과 다른 일이 일어난다. */
export function readBody(action, body) {
  const b = body == null ? {} : body;
  if (typeof b !== 'object' || Array.isArray(b)) throw bad('', '본문은 JSON 객체여야 합니다.');
  const allowed = Object.keys(action.body);
  const extra = Object.keys(b).filter((k) => !allowed.includes(k));
  if (extra.length) throw bad(extra[0].slice(0, 60), `모르는 칸이 있습니다: ${extra.slice(0, 5).map((k) => k.slice(0, 40)).join(', ')}${allowed.length ? ` — 받는 칸은 ${allowed.join(' · ')} 입니다.` : ' — 이 동작은 본문을 받지 않습니다.'}`);
  if (action.key === 'alarm-mutes') {
    const scope = b.scope == null ? 'vcenter' : b.scope;
    if (scope !== 'vcenter' && scope !== 'all') throw bad('scope', "‘scope’ 는 vcenter 또는 all 입니다.");
    if (scope === 'all' && b.vcenterId != null) throw bad('vcenterId', '‘scope’ 가 all 이면 vcenterId 를 넣지 않습니다 — 어느 쪽인지 알 수 없습니다.');
    if (!Number.isInteger(b.days) || b.days < 1 || b.days > 7) throw bad('days', '‘days’ 는 1~7 정수이고 필수입니다 — API 로 건 음소거는 기한이 지나면 스스로 풀립니다.');
    return { scope, vcenterId: scope === 'all' ? '' : text(b, 'vcenterId', 128), entityType: text(b, 'entityType', 80), message: text(b, 'message', 500), days: b.days };
  }
  if (action.key === 'issues') {
    return { vcenterId: text(b, 'vcenterId', 128), title: text(b, 'title', 200), ...Object.fromEntries(['body', 'priority', 'dueAt', 'labels', 'component'].filter((k) => b[k] != null).map((k) => [k, b[k]])) };
  }
  return {};
}

/* ── 대상 ─────────────────────────────────────────────────────────────────── */

/** def — 실행 정의(바뀌면 승인자가 본 것과 다른 실행이다) · what — 그 정의를 한 줄로. */
const jobView = {
  'backup-run': (id) => { const j = getBackupJob(id); return j ? { id: j.id, vcenterId: String(j.vcenterId || ''), vmName: String(j.vmName || ''), jobName: String(j.bareosJob || j.id), def: [j.vcenterId, j.vmId, j.bareosJob, j.client, j.storage, j.pool, j.level, jobDirectorId(j)], what: `레벨 ${j.level || '—'} · 저장소 ${j.storage || '—'}`, raw: j } : null; },
  'clone-run': (id) => { const j = getCloneJob(id); return j ? { id: j.id, vcenterId: String(j.vcenterId || ''), vmName: String(j.vmName || ''), jobName: String(j.name || j.id),
    def: [j.vcenterId, j.vmId, j.dest, j.keep, j.keepDays, j.quiesce, j.quiesceFallback, j.verifyAfter], what: `${j.dest?.type === 'nfs' ? `NFS ${j.dest.mountId || '—'}` : `데이터스토어 ${j.dest?.datastoreName || '—'}`} · 보존 ${j.keep ?? '—'}개`, raw: j } : null; },
};

/**
 * 대상 찾기 + 범위(문 ③). 돌려주는 target 은 응답 · 기록에 쓰는 모양이다.
 * 막히면 던지는 ActionDenied 에 about({vcenterId, label})을 붙인다 — **기록에만** 쓴다(어느 대상을 노렸는지). 응답에는 싣지 말 것: 404 는 있는지 없는지를 말하지 않는다.
 * @returns {{vcenterId:string, id:string, label:string, view:object, job?:object}}
 */
export function resolveTarget(key, action, params, body) {
  const about = { vcenterId: String(body?.vcenterId || ''), label: String(params?.id || '').slice(0, 80) };
  try { return locate(key, action, params, body, about); }
  catch (e) { if (e instanceof ActionDenied) e.about = about; throw e; }
}
/** 끝난 요청의 재전송 — 대상을 다시 찾지 않는다(푼 음소거 · 지운 잡은 더는 없다). 그 vCenter 가 지금도 이 키의 쓰기 범위인지는 다시 본다. */
export function assertReplay(key, target) {
  if (target.fleet) { assertFleetWrite(key); return; }
  if (target.vcenterId) assertScope(key, target.vcenterId);
  else if (!keyScope(key).write.size) throw noWriteScope();
}
const noWriteScope = () => new ActionDenied(403, 'write-scope-denied', '이 키에 쓰기 범위가 없습니다 — 설정 › 연동 키에서 쓰기 범위를 골라야 합니다.');
function locate(key, action, params, body, about) {
  const { write } = keyScope(key);
  if (action.key === 'alarm-mutes') {
    about.label = `${body.entityType} · ${body.message}`;
    if (body.scope === 'all') assertFleetWrite(key); else assertScope(key, body.vcenterId);
    return { fleet: body.scope === 'all', vcenterId: body.vcenterId, id: '', label: `${about.label} · ${body.days}일`, view: { vcenterId: body.vcenterId || null, entityType: body.entityType } };
  }
  if (action.key === 'issues') { about.label = body.title; assertScope(key, body.vcenterId); return { vcenterId: body.vcenterId, id: '', label: body.title, view: { vcenterId: body.vcenterId } }; }
  if (action.key === 'ping-check') {
    if (!write.size) throw noWriteScope();
    return { vcenterId: '', id: '', label: '', view: {} };
  }
  const id = String(params.id || '');
  if (action.key === 'alarm-unmute') {
    const m = listMutes().find((x) => x.id === id && x.keyId === key.id);   // 이 키가 건 것만 — 남의 것은 있다는 사실도 말하지 않는다
    if (!m) throw unknownTarget();
    Object.assign(about, { vcenterId: m.vcenterId, label: `${m.entityType} · ${m.sample}` });
    assertReplay(key, about);
    return { vcenterId: m.vcenterId, id, label: about.label, view: { vcenterId: m.vcenterId || null, id } };
  }
  if (action.key === 'backup-run') { const le = registryLoadError(); if (le) throw new ActionDenied(503, 'unavailable', '백업 대상 원장을 읽지 못한 상태입니다 — 잠시 뒤 다시 시도하세요.'); }
  if (action.key === 'clone-run' && jobsLoadError()) throw new ActionDenied(503, 'unavailable', 'VM 복제 잡 원장을 읽지 못한 상태입니다 — 잠시 뒤 다시 시도하세요.');   // 404 로 답하면 '잡이 지워짐' 으로 읽힌다
  const j = jobView[action.key](id);
  if (!j) throw unknownTarget();
  Object.assign(about, { vcenterId: j.vcenterId, label: j.vmName });
  assertScope(key, j.vcenterId);
  return { vcenterId: j.vcenterId, id: j.id, label: j.vmName, view: { vcenterId: j.vcenterId, job: j.id }, job: j };
}

/* ── 사전 점검 ─────────────────────────────────────────────────────────────── */

const BLOCK_TEXT = { running: '같은 잡이 돌고 있음', held: '직전 실행의 결과를 모름 — 두 번 돌지 않게 잠시 막음', disabled: '잡이 꺼져 있음', mode: '데모 · 실제가 섞임 — 실행할 수 없음', locked: '이 대상의 다른 요청을 처리하는 중', settings: 'Bareos 설정 파일을 읽지 못함 — 어느 Director 인지 모름' };
const gb = (n) => (n >= 1e12 ? `${(n / 1e12).toFixed(1)} TB` : `${Math.round(n / 1e9)} GB`);

/**
 * 실행 전 확인(승인함에 보이는 줄). 접수 때 한 번 · 승인 순간 한 번 더 돈다.
 * @returns {{block:string|null, reason:string, sig:string, def:string, what:string, items:{state:'ok'|'info'|'warn'|'block', text:string}[]}} sig — '접수 때와 달라졌는가' 비교용(문구 · 여유 수치가 아니라 판정 + 실행 정의 지문)
 */
export function precheckJob(actionKey, jobId, key) {
  const items = []; let block = null; let reason = '';
  const stop = (k, t, why) => { block = block || k; reason = reason || why || t; items.push({ state: 'block', text: t }); };
  const j = jobView[actionKey](jobId);
  const allowed = actionAllowed(key, actionKey);
  if (!j) stop('gone', '대상이 없음(지워졌음)');
  else if (!keyUsable(key)) stop('key', '키가 폐기 · 만료 · 삭제됨');
  else if (!allowed.ok) stop('key', '키에서 이 동작이 꺼졌음', allowed.reason);
  else if (scopeProblem(key, j.vcenterId)) stop('scope', '키의 쓰기 범위에서 빠졌음');
  else items.push({ state: 'ok', text: '대상 있음 · 쓰기 범위 안' });
  if (j) {
    const no = actionKey === 'backup-run' ? (runBlock(j.raw) || (runLocked(j.raw) ? { key: 'locked', body: { reason: BLOCK_TEXT.locked } } : null)) : cloneRunBlock(j.raw);
    if (no) stop(no.key, BLOCK_TEXT[no.key] || '실행할 수 없음', no.body.reason);
    else {
      const run = actionKey === 'backup-run' ? backupRunning(j.raw) : cloneRunning(j.raw);   // 막지는 않는다 — Bareos 스케줄이 돌리는 중이면 Director 가 뒤에 세운다
      items.push(run === false ? { state: 'info', text: '같은 잡이 돌고 있지 않음' } : { state: 'warn', text: run ? '같은 잡이 지금 돌고 있음(예약 실행) — 뒤이어 실행' : '같은 잡이 도는지 확인 못 함' });
    }
    if (actionKey === 'clone-run' && j.raw.dest?.type === 'nfs') {
      const tg = targetsNow().targets.get(j.vcenterId);
      const mounts = tg?.where === 'edge' ? edgeStateOf(tg.agent)?.mounts : null;
      const free = (Array.isArray(mounts) ? mounts : []).find((m) => String(m.id) === String(j.raw.dest.mountId))?.freeBytes;
      items.push(Number.isFinite(free) ? { state: 'info', text: `NFS 여유 ${gb(free)}` } : { state: 'warn', text: 'NFS 여유는 확인 못 함' });
    }
  }
  // 실행 정의의 지문 — 대기하는 사이 저장소 · 보존 개수 · 레벨이 바뀌면 승인자가 본 것과 다른 실행이 된다
  const def = j ? createHash('sha256').update(JSON.stringify(j.def.map((x) => x ?? null))).digest('hex').slice(0, 16) : '';
  return { block, reason, sig: `${block || 'ok'}|${def}`, def, what: j?.what || '', items };
}

/* ── 바로 실행 ─────────────────────────────────────────────────────────────── */

const PING_GAP_MS = 60_000;
let _pingAt = 0;
export function _resetPingGapForTest() { _pingAt = 0; }

const actorOf = (key) => `연동 키: ${key.name}`;

/** 전 법인에 걸리는 점검이라 키와 상관없이 1분에 한 번. */
function pingBlock(now = Date.now()) {
  if (inRetryWindow(now, _pingAt + PING_GAP_MS, PING_GAP_MS)) {   // 시계가 뒤로 가도 그 차만큼 막히지 않는다
    const sec = Math.max(1, Math.ceil((_pingAt + PING_GAP_MS - now) / 1000));
    return new ActionDenied(429, 'too-soon', `Ping 점검은 전 법인에 걸리는 동작이라 1분에 한 번만 받습니다 — ${sec}초 뒤 다시 시도하세요.`, { retryAfterSec: sec });
  }
  return null;
}

/** 바로 하는 넷. dryRun 이면 거절될 것만 가리고 아무것도 바꾸지 않는다(null). 실행하지 않고 거절하면 ActionDenied 를 던진다(그 밖의 예외는 '했는지 모름'). @returns {Promise<object>} result 칸 */
export async function runNow(action, key, target, body, { dryRun = false } = {}) {
  if (action.key === 'alarm-mutes') {
    const r = addKeyMute({ entityType: body.entityType, message: body.message, vcenterId: body.vcenterId, days: body.days, keyId: key.id, by: actorOf(key), dryRun });
    if (!r.ok) throw new ActionDenied(r.status || 409, r.code || 'conflict', r.reason);
    if (dryRun) return null;
    store.refresh().catch(() => {});   // 화면의 음소거와 같다 — 바로 다시 거른다
    return { id: r.mute.id, until: r.mute.until, ...(r.renewed ? { renewed: true } : {}) };
  }
  if (action.key === 'alarm-unmute') {
    if (dryRun) return null;   // 대상은 문 ③ 이 이미 찾았다
    const r = removeMute(target.id);
    if (!r.ok) throw r.status ? new ActionDenied(r.status, r.code || 'conflict', r.reason) : unknownTarget();
    store.refresh().catch(() => {});
    return { id: target.id, removed: true };
  }
  if (action.key === 'issues') {
    let x;
    try {
      const settings = loadIssueSettings();
      const auto = settings.autoAssign.enabled ? suggestAssignee({ component: String(body.component || '').trim(), vcenterId: body.vcenterId }, settings, issueStats().byAssignee, issueViewers().canSee) : null;
      x = createIssue(body, actorOf(key), { access: keyScope(key), known: knownVcenterIds(), auto, requestOnly: true, dryRun });   // 요청 등록과 같은 길 — 열린 요청 상한 · 운영자 몫이 그대로 걸린다
    } catch (e) {
      if (Number.isInteger(e?.status)) throw new ActionDenied(e.status, e.status === 400 ? 'bad-body' : e.code || 'conflict', e.message, e.field ? { field: e.field } : {});
      throw e;
    }
    if (dryRun) return null;
    const p = await waitIssuesPersist(issuesSeq());
    return { key: x.key, title: x.title, ...(p.state === 'saved' ? {} : { persist: p.state }) };
  }
  // ping-check
  const no = pingBlock();
  if (no) throw no;
  if (dryRun) return null;
  const before = _pingAt; _pingAt = Date.now();
  const r = await pingNow();
  if (!r) { _pingAt = before; throw new ActionDenied(409, 'busy', '지금 다른 Ping 점검이 돌고 있습니다 — 끝난 뒤 다시 시도하세요.'); }
  return { measured: r.measured, up: r.up ?? null };
}

/* ── 접수 · 승인 ───────────────────────────────────────────────────────────── */

export const newRequestId = () => `req_${crypto.randomBytes(9).toString('base64url')}`;
const alreadyPending = (r) => new ActionDenied(409, 'already-pending', '같은 대상의 승인 대기 요청이 이미 있습니다 — 그 요청이 정해진 뒤 다시 보내세요.', { expiresAt: r.expires_at });

/** 접수할 수 있는가(사전 점검 · 접수가 같이 쓴다). @returns 사전 점검 결과 */
export function acceptCheck(db, action, key, target) {
  expireDue(db);
  const dup = pendingFor(db, action.key, target.id);
  if (dup) throw alreadyPending(dup);
  const pre = precheckJob(action.key, target.id, key);
  if (pre.block === 'settings') throw new ActionDenied(503, 'unavailable', '포탈이 백업 설정을 읽지 못해 지금은 접수할 수 없습니다 — 잠시 뒤 다시 시도하세요.');   // 원문(파일 이름 · 오류)은 밖으로 주지 않는다
  if (pre.block) throw new ActionDenied(409, pre.block === 'running' ? 'already-running' : 'not-runnable', pre.reason);
  return pre;
}
export function accept(db, action, key, target, ip, now = Date.now()) {
  const pre = acceptCheck(db, action, key, target);
  const r = { id: newRequestId(), keyId: key.id, keyName: key.name, fp: key.fp, ip, action: action.key, targetId: target.id, vcenterId: target.vcenterId, vmName: target.job.vmName, jobName: target.job.jobName, createdAt: now, expiresAt: now + PENDING_TTL_MS, precheck: pre };
  insertRequest(db, r);
  return { id: r.id, state: 'pending', expiresAt: r.expiresAt };
}

/** 외부에 주는 요청 상태 — 승인한 사람 · Director 오류 원문(주소가 실릴 수 있다)은 주지 않는다. */
export function publicRequest(r) {
  const outcome = { rejected: '포탈 관리자가 거절했습니다 — 실행하지 않았습니다.', expired: '24시간 안에 승인되지 않아 만료됐습니다 — 실행하지 않았습니다.', done: '끝났습니다(성공).', failed: '실행하지 못했거나 실패로 끝났습니다 — 자세한 사유는 포탈 관리자가 볼 수 있습니다.', pending: '포탈 관리자의 승인을 기다립니다.' };
  return {
    id: r.id, action: ACTION_BY_KEY[r.action]?.name || r.action, state: r.state, target: { vcenterId: r.vcenter_id, job: r.target_id },
    createdAt: r.created_at, expiresAt: r.expires_at, decidedAt: r.decided_at ?? null, finishedAt: r.finished_at ?? null,
    ...(r.state === 'approved' && r.unknown ? { resultUnknown: true } : {}),
    note: r.state === 'approved' ? (r.unknown ? '승인돼 실행을 보냈지만 결과를 확인하지 못했습니다 — 실패라는 뜻은 아닙니다.' : '승인돼 실행을 보냈습니다 — 끝나면 done 또는 failed 가 됩니다.') : outcome[r.state] || '',
  };
}

/**
 * 승인 — 범위 판정(조회 밖 404 → 쓰기 밖 403)은 라우트가 먼저 한다. 사전 점검을 다시 돌고, 화면이 본 것과 달라졌으면 실행하지 않고 그 사실을 돌려준다.
 * @param {{by:string, seenAt:number, ip?:string}} o  seenAt — 화면이 보던 사전 점검의 시각(precheck_at)
 */
export async function approve(id, { by, seenAt, ip = '' }, now = Date.now()) {
  const db = await actionDb();
  expireDue(db, now);
  const r = getRequest(db, id);
  if (!r) return { status: 404, body: { ok: false, reason: '요청을 찾을 수 없습니다.' } };
  if (r.state !== 'pending') return { status: 409, body: { ok: false, code: 'already-decided', state: r.state, reason: r.state === 'expired' ? '접수 24시간이 지나 만료됐습니다 — 실행하지 않습니다.' : '이미 처리된 요청입니다.' } };
  const pre = precheckJob(r.action, r.target_id, getApiKey(r.key_id));
  pre.def0 = r.precheck?.def0 || r.precheck?.def || '';   // 접수 때의 정의 — 직전 점검과 견주면 그 뒤 다른 이유로 한 번 더 바뀔 때 '설정이 바뀜' 줄이 사라진다
  if (pre.def0 && pre.def && pre.def !== pre.def0) pre.items.push({ state: 'warn', text: `잡 설정이 접수 뒤 바뀜 — 지금은 ${pre.what}` });
  if (pre.sig !== r.precheck?.sig || Number(seenAt) !== r.precheck_at) {
    if (pre.sig !== r.precheck?.sig) savePrecheck(db, id, pre, now);
    return { status: 409, body: { ok: false, code: 'precheck-changed', precheck: pre, reason: '사전 점검 결과가 화면에서 보던 것과 달라져 실행하지 않았습니다 — 바뀐 내용을 확인한 뒤 다시 누르세요.' } };
  }
  if (pre.block) return { status: 409, body: { ok: false, code: 'precheck-blocked', precheck: pre, reason: `지금은 실행할 수 없습니다 — ${pre.reason}` } };
  if (!decide(db, id, 'approved', by, now)) return { status: 409, body: { ok: false, code: 'already-decided', reason: '다른 관리자가 먼저 처리했습니다.' } };
  const job = jobView[r.action](r.target_id).raw;
  const via = `연동 키 ‘${r.key_name}’(${r.fp}) 요청 ${r.id} 승인`;
  const sentAt = Date.now();
  let out;
  try {
    out = r.action === 'backup-run' ? await startBackupNow(job, { by, via, ip, onLateJobid: (jobid) => setRef(db, id, { sentAt, jobid }) }) : startCloneNow(job, { by, via, runId: id });
  } catch (e) {
    markUnknown(db, id, `실행을 보내다 오류 — ${String(e?.message || e).slice(0, 200)}`);
    return { status: 200, body: { ok: true, state: 'approved', unknown: true, reason: '실행을 보내다 오류가 나 결과를 모릅니다 — 백업 · 복제 화면에서 확인하세요.' } };
  }
  if (out.unknown) { setRef(db, id, { sentAt }); markUnknown(db, id, out.body.reason); return { status: 200, body: { ok: true, state: 'approved', unknown: true, reason: `실행을 보냈지만 결과를 모릅니다 — ${out.body.reason}` } }; }
  if (out.status !== 202) { finishRequest(db, id, 'failed', `실행하지 못함 — ${out.body.reason || ''}`); return { status: 200, body: { ok: true, state: 'failed', reason: `승인했지만 실행하지 못했습니다 — ${out.body.reason || ''}` } }; }
  setRef(db, id, r.action === 'backup-run' ? { jobid: out.jobid, sentAt } : { sentAt, runId: out.body.opId || id, opId: out.body.opId || null, agent: out.body.agent || '' });
  return { status: 200, body: { ok: true, state: 'approved', ...(out.body.agent ? { agent: out.body.agent } : {}) } };
}
export async function reject(id, { by }, now = Date.now()) {
  const db = await actionDb();
  expireDue(db, now);
  const r = getRequest(db, id);
  if (!r) return { status: 404, body: { ok: false, reason: '요청을 찾을 수 없습니다.' } };
  if (!decide(db, id, 'rejected', by, now)) return { status: 409, body: { ok: false, code: 'already-decided', state: getRequest(db, id).state, reason: '이미 처리됐거나 만료된 요청입니다.' } };
  return { status: 200, body: { ok: true, state: 'rejected' }, request: r };
}

/* ── 결과 따라가기 ─────────────────────────────────────────────────────────── */

const cloneHistory = (job, agent) => ((agent ? edgeStateOf(agent)?.jobs?.get?.(job.id)?.history : job.history) || []).filter((h) => h?.kind === 'backup');
/** 결과를 이만큼 기다려도 모르면 '모름' 으로 둔다(실패라고 하지 않는다). */
export const RESULT_WAIT_MS = 7 * DAY;

/**
 * 승인된 실행의 결과를 원장에서 읽어 반영한다(읽기 · 1분 틱). **그 실행의 번호로만** 찾는다 — 백업은 jobid, 복제는 runId(엣지면 작업 id).
 *   '승인 뒤 처음 끝난 수동 실행' 처럼 시각으로 고르지 말 것: 남이 누른 실행 · 며칠 전 이력 · 스케줄의 건너뜀이 이 요청의 결과가 된다(반증에서 네 가지 모두 재현).
 *   '모름' 은 끝이 아니다 — 늦은 보고가 오면 결과로 바뀐다(RESULT_WAIT_MS 까지).
 */
export async function settleRequests(now = Date.now()) {
  const db = await actionDb();
  expireDue(db, now);
  flushRateDenied(db, now);
  for (const r of listRunning(db, now - RESULT_WAIT_MS)) {
    const unknown = (why) => { if (!r.unknown) markUnknown(db, r.id, why); };
    const finish = (ok, detail, at) => finishRequest(db, r.id, ok ? 'done' : 'failed', detail, at);
    if (!r.ref) { if (now - (r.decided_at || 0) > 10 * 60_000) unknown('실행을 보내던 중 포탈이 다시 시작돼 결과를 모릅니다'); continue; }
    if (now - r.ref.sentAt > RESULT_WAIT_MS) { unknown('7일이 지나도록 결과를 확인하지 못했습니다'); continue; }
    if (r.action === 'backup-run') settleBackup(r, { unknown, finish, now });
    else settleClone(r, { unknown, finish, now });
  }
}

function settleBackup(r, { unknown, finish, now }) {
  if (!r.ref.jobid) return;   // 보낸 결과를 모른다(이미 '모름') — 늦은 회신이 오면 번호가 채워진다(approve 의 onLateJobid)
  const j = getBackupJob(r.target_id);
  if (!j) { if (!registryLoadError()) unknown('백업 대상이 지워져 결과를 확인할 수 없습니다'); return; }
  if (Number(j.runsEpoch) > r.ref.sentAt) { unknown('실행을 보낸 뒤 대상이 다시 묶여(재설치 · Director 변경) 그 번호의 결과를 찾을 수 없습니다'); return; }   // 새 카탈로그의 같은 번호는 남의 실행이다
  const run = [j.lastRun, ...(Array.isArray(j.finishedRuns) ? j.finishedRuns : [])].find((x) => x && Number(x.jobid) === Number(r.ref.jobid));
  const text = { ok: '성공', warning: '성공(경고 있음)', error: '오류로 끝남', canceled: '취소됨' }[run?.state];
  if (text) finish(run.state === 'ok' || run.state === 'warning', text, run.endedAt || now);
}

function settleClone(r, { unknown, finish, now }) {
  const j = getCloneJob(r.target_id);
  if (!j) { if (!jobsLoadError()) unknown('복제 잡이 지워져 결과를 확인할 수 없습니다'); return; }
  const h = cloneHistory(j, r.ref.agent).find((x) => x.runId && x.runId === r.ref.runId);
  if (h) { finish(h.ok === true, h.ok === true ? '성공' : h.skipped ? `실행하지 못함 — ${h.detail}` : String(h.detail || '실패'), Math.min(Number(h.at) || now, now)); return; }
  if (!r.ref.opId) {   // 이 포탈이 직접 실행 — 큐에도 실행 기록에도 없으면 재시작으로 잃은 것이다
    if (!runIdActive(r.ref.runId) && j.running?.runId !== r.ref.runId && now - r.ref.sentAt > 60_000) unknown('포탈이 다시 시작돼 실행이 끝났는지 확인할 수 없습니다 — VM 복제 화면에서 확인하세요');
    return;
  }
  const op = opOutcomeOf(r.ref.opId, now);
  if (!op) { unknown('포탈이 다시 시작돼 담당 엣지로 보낸 실행을 따라가지 못합니다 — 엣지가 결과를 보고하면 바뀝니다'); return; }
  if (op.state !== 'done') return;
  if (op.ok) { if (now - r.ref.sentAt > DAY) unknown('담당 엣지가 하루가 지나도록 이 실행의 결과를 보고하지 않았습니다(이전 버전 엣지는 실행 번호를 싣지 않습니다)'); return; }
  if (op.expired && op.taken) unknown(op.detail); else finish(false, `실행하지 못함 — ${op.detail}`, now);
}

let _timer = null; let _tick = 0; let _busy = false;
/** 결과 따라가기 1분 틱 + 1시간마다 정리. index.js 가 한 번 부른다. DB 를 못 열면 다음 틱에 다시(쓰기 경로는 그동안 503). */
export function startActionWatch() {
  if (_timer) return;
  _timer = setInterval(async () => {
    if (_busy) return;
    _busy = true;
    try { await settleRequests(); if ((++_tick % 60) === 0) await pruneActionDb(); }
    catch (e) { console.warn(`[public-api] 승인 요청 결과 확인 실패: ${String(e?.message || e).slice(0, 200)}`); }
    finally { _busy = false; }
  }, 60_000);
  _timer.unref?.();
}
