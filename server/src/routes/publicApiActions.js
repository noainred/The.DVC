/**
 * 외부 공개 API 의 **쓰기** — `/api/v1/actions/…`. 설계(사용자 컨펌 시안): docs/design/public-api-write/.
 *
 * ⚠⚠ 모든 쓰기 경로는 **문 하나**(`door`)를 지난다. 핸들러마다 손으로 검사하지 말 것 — 한 곳을 빠뜨리면 그 동작만 문이 없다.
 *   경로는 카탈로그(publicapi/allowlist.js ACTIONS)에서 등록한다: 거기 없는 동작은 경로 자체가 없다(404 unknown-endpoint).
 *
 * 문의 순서(시안 ① — 바꾸지 말 것. 소비자가 코드로 조치를 가른다):
 *   키(401 — publicapi/auth.js) → 분당 상한(429) → 출처 IP(403 source-ip-denied) → ② 동작 허용(403 action-denied) → 본문 모양(400 bad-body)
 *   → ③ 범위(404 unknown-target → 403 write-scope-denied) → ④ 중복 방지(400 idempotency-required · 409 idempotency-conflict · 첫 결과 재응답)
 *   → ⑤ ?dryRun=1 이면 판정만 → ⑥ 실행(200) 또는 접수(202) → ⑦ 어디서 끝나든 기록 한 줄.
 *   출처 IP 는 **쓰기 요청에만** 건다(시안 ② '조회 — 지금 화면 그대로 · 바뀌는 것 없음').
 */
import { createHash } from 'node:crypto';
import { ACTIONS, ACTION_BY_KEY, actionAllowed, writeOn } from '../publicapi/allowlist.js';
import { sourceAllowed, writeRateAllow, WRITE_LIMITS } from '../publicapi/keys.js';
import { actionDb, addLog, logRateDenied, _resetRateDeniedForTest, getRequest, idemBegin, idemClear, idemFinish, idemPeek } from '../publicapi/actionDb.js';
import { ActionDenied, assertReplay, readBody, resolveTarget, runNow, accept, acceptCheck, publicRequest, settleRequests } from '../publicapi/actionRun.js';
import { logAudit } from '../audit.js';
import { auditChangeFields } from '../auditChange.js';
import { clientIp } from '../util/rateLimit.js';
import { createDenyAuditGate, foldedNote } from '../util/denyAuditGate.js';
import { newRid } from '../perf/requestId.js';

const API_VERSION = 'v1';
const IDEM_RE = /^[\x21-\x7e]{8,64}$/;
/** 감사 로그(상한 2만 줄)를 한 키의 거절 · 상한 초과가 밀어내지 못하게 — 키 · 사유마다 1분에 한 줄, 나머지는 세어 합친다. 쓰기 기록 표에는 건마다 남는다. */
const _auditGate = createDenyAuditGate({ windowMs: 60_000 });
export function _resetActionGatesForTest() { _auditGate.reset(); _resetRateDeniedForTest(); _inflight.clear(); }

/** 요청자 주소 — IPv4 로 들어온 IPv6 소켓 표기(::ffff:a.b.c.d)를 푼다. 프록시 뒤면 TRUST_PROXY 규칙(util/rateLimit.clientIp)을 그대로 탄다. */
export const callerIp = (req) => clientIp(req).replace(/^::ffff:(?=\d{1,3}(\.\d{1,3}){3}$)/i, '');

/** 기록 한 줄 — 쓰기 기록 표 + 감사 로그. 기록 실패가 응답을 바꾸지 않는다(콘솔에는 남긴다). */
function record(db, { key, ip, action, target, status, outcome, code = '', reqId = '', note = '', change = null }) {
  const line = { at: Date.now(), keyId: key.id, keyName: key.name, fp: key.fp, ip, action: action?.key || '', vcenterId: target?.vcenterId || '', target: target?.label || '', status, outcome, code, reqId, note };
  if (db) { try { if (code === 'rate-limited') logRateDenied(db, line); else addLog(db, line); } catch (e) { console.warn(`[public-api] 쓰기 기록 저장 실패: ${String(e?.message || e).slice(0, 160)}`); } }
  const bad = outcome === 'denied' || outcome === 'failed';
  const sum = bad ? _auditGate(`${key.id}|${code}`) : { write: true, folded: 0 };
  if (!sum.write) return;
  const what = { run: '실행', accepted: '접수(승인 대기)', dry: '사전 점검만', replayed: '첫 결과 재응답', denied: '거절', failed: '오류' }[outcome];
  logAudit({
    user: `apikey:${key.name}`, action: bad ? 'publicapi.write.deny' : 'publicapi.write', target: [target?.vcenterId, target?.label].filter(Boolean).join(' · ') || '—',
    detail: `${action?.label || '쓰기'} · ${status} ${what}${code ? ` ${code}` : ''} · ${key.fp}${reqId ? ` · ${reqId}` : ''}${note ? ` · ${note}` : ''}${foldedNote(sum.folded)}`, ip, ...(bad ? { result: outcome === 'denied' ? 'denied' : 'fail', status: String(status) } : change ? auditChangeFields(change.before, change.after) : {}),
  });
}

/** 감사 줄의 전 · 후 값 — 푸는 동작은 사라진 것이 '전', 나머지는 새로 생긴 것이 '후'. */
const changeOf = (action, target, body) => (action.key === 'alarm-unmute' ? { before: { ...target.view, name: target.label }, after: null } : { before: null, after: { ...target.view, ...(body.result || { state: body.request?.state }) } });

const isWrite = (req) => !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

/** 쓰기 요청의 분당 상한(조회와 다른 통) — /api/v1 아래의 **모든** 비조회 요청에 건다(선언되지 않은 경로로 두드려도 센다). */
export function writeRate() {
  return async function writeRateMw(req, res, next) {
    if (!isWrite(req)) return next();
    const g = writeRateAllow(req.apiKey);
    res.set('X-RateLimit-Limit', String(g.limit));
    if (g.ok) { res.set('X-RateLimit-Remaining', String(g.remaining)); return next(); }
    let db = null; try { db = await actionDb(); } catch { /* 표가 없어도 거절은 한다 */ }
    record(db, { key: req.apiKey, ip: callerIp(req), status: 429, outcome: 'denied', code: 'rate-limited' });
    res.set('Retry-After', String(g.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'rate-limited', code: 'rate-limited', reason: `쓰기 분당 상한(${g.limit}회)을 넘었습니다. ${g.retryAfterSec}초 뒤 다시 시도하세요.`, limit: g.limit, retryAfterSec: g.retryAfterSec });
  };
}

/** 선언되지 않은 쓰기 경로(최종 404 가 부른다) — 키를 가진 쪽이 무엇을 두드렸는지 남긴다. 조회 경로의 404 는 남기지 않는다. */
export async function recordUnknownWrite(req) {
  if (!isWrite(req)) return;
  let db = null; try { db = await actionDb(); } catch { /* 표가 없어도 감사 줄은 남는다 */ }
  record(db, { key: req.apiKey, ip: callerIp(req), target: { label: `${req.method} ${req.path}`.slice(0, 120) }, status: 404, outcome: 'denied', code: 'unknown-endpoint' });
}

/** ?dryRun — 1 만 받는다. 모르는 값 · 모르는 인자를 무시하면 '판정만' 을 부탁한 요청이 실제로 실행된다.
 *   ⚠ req.query 를 보지 말 것 — 전역 정규화(util/queryNormalize)가 ?dryRun[a]=1 같은 값을 **키째 버려** 여기에는 '인자 없음' 으로 온다. 받은 글자를 그대로 읽는다. */
function readDryRun(req) {
  const i = req.originalUrl.indexOf('?');
  const q = new URLSearchParams(i < 0 ? '' : req.originalUrl.slice(i + 1));
  const extra = [...new Set(q.keys())].filter((k) => k !== 'dryRun');
  if (extra.length) throw new ActionDenied(400, 'bad-query', `모르는 쿼리 인자가 있습니다: ${extra.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')} — 받는 것은 dryRun 뿐입니다.`, { field: extra[0].slice(0, 60) });
  const v = q.getAll('dryRun');
  if (!v.length) return false;
  if (v.length === 1 && v[0] === '1') return true;
  throw new ActionDenied(400, 'bad-query', '‘dryRun’ 은 1 만 받습니다(판정만 받으려면 ?dryRun=1, 실행하려면 빼고 보내세요).', { field: 'dryRun' });
}

/** 아직 아무도 읽지 않은 본문에 한 바이트라도 있는가 — 첫 조각에서 멈춘다. */
const hasBytes = (req) => (req.readableEnded ? true : new Promise((resolve) => { req.once('data', () => resolve(true)); req.once('end', () => resolve(false)); req.once('close', () => resolve(true)); }));
/** 본문을 보냈는데 JSON 으로 읽히지 않았으면 거절 — 파서는 다른 형식을 조용히 지나치고, 그러면 '본문 없음' 으로 보여 보낸 것과 다른 일을 한다. */
async function assertJsonBody(req) {
  if (req.get('Content-Length') === '0' || req.is('application/json') !== false) return;   // null = 본문 없음
  if (req.get('Transfer-Encoding') && !(await hasBytes(req))) return;   // 길이를 모르는 전송 — 프록시가 빈 본문을 chunked 로 넘기기도 한다
  throw new ActionDenied(400, 'bad-body', '본문은 JSON 이어야 합니다 — Content-Type: application/json 으로 보내세요.', { field: '' });
}

const _inflight = new Map();   // 키|Idempotency-Key → 처리 중인 첫 요청의 약속(동시에 온 같은 요청은 그 결과를 받는다)

function door(action) {
  async function actionDoor(req, res) {
    const key = req.apiKey;
    const ip = callerIp(req);
    const endpoint = action.path;
    let target = null; let db = null; let dbErr = null;
    try { db = await actionDb(); } catch (e) { dbErr = e; }
    const head = () => ({ ok: true, apiVersion: API_VERSION, endpoint, generatedAt: Date.now() });
    try {
      if (!sourceAllowed(key, ip)) throw new ActionDenied(403, 'source-ip-denied', `이 키의 출처 IP 밖에서 온 쓰기 요청입니다(${ip.slice(0, 64)}) — 설정 › 연동 키의 출처 IP 를 확인하세요.`);
      const gate = actionAllowed(key, action.key);
      if (!gate.ok) throw new ActionDenied(403, gate.code, gate.reason);
      await assertJsonBody(req);
      const body = readBody(action, req.body);
      const dry = readDryRun(req);
      const idem = req.get('Idempotency-Key') || ''; const idemOk = IDEM_RE.test(idem);
      const hash = createHash('sha256').update(JSON.stringify([action.key, String(req.params.id || ''), body])).digest('hex');
      const now = Date.now();
      // 같은 요청의 재전송이면 대상을 다시 찾지 않는다 — 첫 실행이 대상을 없앴을 수 있다(음소거 풀기 · 그 사이 지운 잡). 범위는 지금 키로 다시 본다.
      const prior = db && idemOk ? idemPeek(db, key.id, idem, now) : null;
      if (prior?.target && prior.hash === hash) { assertReplay(key, prior.target); target = prior.target; }
      else target = resolveTarget(key, action, req.params, body);
      if (!idemOk) throw new ActionDenied(400, 'idempotency-required', 'Idempotency-Key 헤더가 필요합니다(8~64자 · 공백 없는 ASCII) — 같은 요청을 다시 보낼 때는 같은 값을 쓰세요.');
      if (dbErr) throw new ActionDenied(503, 'unavailable', '쓰기 요청 저장소를 열 수 없어 실행하지 않았습니다(중복 방지를 보장할 수 없습니다) — 잠시 뒤 다시 시도하세요.');

      if (dry) {
        const out = await judge({ db, action, key, target, body, idem, hash });
        record(db, { key, ip, action, target, status: 200, outcome: 'dry', code: out.code || '' });
        return res.json({ ...head(), dryRun: true, action: action.name, ...out });
      }

      const r = await once({ db, key, idem, hash, target, now }, () => perform({ db, action, key, target, body, ip }));
      const replayed = r.replayed;
      record(db, { key, ip, action, target, status: r.status, outcome: replayed ? 'replayed' : r.status === 202 ? 'accepted' : 'run', reqId: replayed ? '' : r.body.request?.id || '', change: replayed ? null : changeOf(action, target, r.body), note: r.body.result?.persist ? `저장이 아직 확인되지 않음(${r.body.result.persist})` : '' });
      return res.status(r.status).json({ ...head(), ...r.body, meta: { ...r.body.meta, replayed } });
    } catch (e) {
      if (e instanceof ActionDenied) {
        record(db, { key, ip, action, target: target || e.about || { label: String(req.params.id || '').slice(0, 80) }, status: e.status, outcome: 'denied', code: e.code });
        if (e.extra.retryAfterSec) res.set('Retry-After', String(e.extra.retryAfterSec));
        return res.status(e.status).json({ ok: false, error: e.code, code: e.code, reason: e.message, endpoint, ...e.extra });
      }
      // 했는지 모르는 오류 — 원문은 서버 로그에만(조회 경로의 500 과 같은 규칙). 중복 방지 기록은 '시작함' 으로 남아 같은 키의 재시도를 막는다.
      const rid = String(req.reqId || '') || newRid();
      console.error(`[public-api] 500 ${req.method} ${endpoint} 요청 id ${rid} 키 ${key.fp}: ${e?.stack || e}`);
      record(db, { key, ip, action, target, status: 500, outcome: 'failed', code: 'internal', note: `요청 id ${rid}` });
      return res.status(500).json({ ok: false, error: 'internal', code: 'internal', requestId: rid, endpoint, reason: `내부 오류 — 요청 id ${rid}. 실행됐는지 알 수 없습니다 — 같은 Idempotency-Key 로는 다시 실행되지 않습니다. 포탈 관리자에게 이 id 와 시각을 알려 주세요.` });
    }
  }
  actionDoor.gate = Object.freeze({ kind: 'publicAction', action: action.key });   // 경로 ↔ 동작 대조용 꼬리표(판정에는 영향 없음)
  return actionDoor;
}

const unknownIdem = () => new ActionDenied(409, 'idempotency-unknown', '같은 Idempotency-Key 의 앞선 요청이 끝났는지 알 수 없습니다(처리 중 오류 · 포탈 재시작) — 실행됐을 수 있으니 결과를 확인한 뒤 새 값으로 보내세요.');
const conflictIdem = () => new ActionDenied(409, 'idempotency-conflict', '같은 Idempotency-Key 를 다른 요청에 썼습니다 — 요청마다 새 값을 쓰세요.');

/** 같은 키 + 같은 Idempotency-Key 는 24시간 동안 한 번만 실행한다. */
async function once({ db, key, idem, hash, target, now }, fn) {
  const k = `${key.id}|${idem}`;
  const b = idemBegin(db, key.id, idem, hash, { fleet: target.fleet === true, vcenterId: target.vcenterId, id: target.id, label: target.label, view: target.view }, now);   // 여기서 _inflight 등록까지 양보 없이 이어진다
  if (!b.fresh) {
    if (b.row.hash !== hash) throw conflictIdem();
    if (b.row.status != null) return { status: b.row.status, body: JSON.parse(b.row.body), replayed: true };
    const first = _inflight.get(k);
    if (!first) throw unknownIdem();
    return { ...(await first), replayed: true };
  }
  const p = (async () => {
    try {
      const r = await fn();
      idemFinish(db, key.id, idem, r.status, r.body);
      return r;
    } catch (e) {
      if (e instanceof ActionDenied) idemClear(db, key.id, idem);   // 실행하지 않은 거절 — 고쳐서 다시 보낼 수 있게
      throw e;
    }
  })();
  _inflight.set(k, p);
  try { return { ...(await p), replayed: false }; } finally { _inflight.delete(k); }
}

/** 실행(바로) 또는 접수(승인 뒤). */
async function perform({ db, action, key, target, body, ip }) {
  if (action.mode === 'approval') {
    return { status: 202, body: { action: action.name, request: accept(db, action, key, target, ip), meta: { note: '포탈 관리자의 승인을 기다립니다' } } };
  }
  return { status: 200, body: { action: action.name, result: await runNow(action, key, target, body), meta: {} } };
}

/** 사전 점검 — 아무것도 바꾸지 않는다(중복 방지 기록도 남기지 않는다). wouldDo: execute | approval | replay | refuse */
async function judge({ db, action, key, target, body, idem, hash }) {
  const checks = { action: 'ok', scope: 'ok', target: 'ok', rate: 'ok' };
  const refuse = (e, t = 'blocked') => ({ wouldDo: 'refuse', target: target.view, checks: { ...checks, target: t }, code: e.code, reason: e.message });
  const row = idemPeek(db, key.id, idem);
  if (row && row.hash !== hash) throw conflictIdem();
  if (row) return row.status != null ? { wouldDo: 'replay', target: target.view, checks } : refuse(unknownIdem(), 'ok');
  try {
    if (action.mode === 'approval') acceptCheck(db, action, key, target);
    else await runNow(action, key, target, body, { dryRun: true });
  } catch (e) {
    if (e instanceof ActionDenied) return refuse(e);
    throw e;
  }
  return { wouldDo: action.mode === 'approval' ? 'approval' : 'execute', target: target.view, checks };
}

/** 이 키가 할 수 있는 동작(자기점검) — GET /actions 와 GET / 가 같은 판정을 쓴다. */
export function actionsView(key) {
  return ACTIONS.map((a) => {
    const g = actionAllowed(key, a.key);
    return { name: a.name, method: a.method, path: a.path, mode: a.mode, summary: a.label, note: a.desc, body: a.body, required: a.required, allowed: g.ok, ...(g.ok ? {} : { deniedBy: g.code, reason: g.reason }) };
  });
}

/**
 * 라우터에 동작 경로를 건다 — 반드시 최종 404(unknown-endpoint) **앞**에서 부른다.
 * @param {import('express').Router} v1
 * @param {(res:object, apiPath:string, data:any, meta?:object) => any} envelope  조회와 같은 봉투
 */
export function registerActions(v1, envelope) {
  v1.get('/actions', (req, res) => {
    const key = req.apiKey; const ip = callerIp(req);
    return envelope(res, '/actions', {
      write: { on: writeOn(key), vcenters: key.writeVcenters, rpm: key.writeRpm, expiresAt: key.expiresAt },
      caller: { ip, allowed: writeOn(key) ? sourceAllowed(key, ip) : false },
      actions: actionsView(key),
    }, { note: `쓰기 요청에는 Idempotency-Key 헤더가 필요합니다(24시간 동안 한 번만 실행). ?dryRun=1 은 판정만 하고 실행하지 않습니다. mode 가 approval 인 동작은 202 로 접수만 되고 포탈 관리자가 승인해야 실행됩니다(24시간 뒤 만료). 쓰기 분당 상한은 조회와 따로 셉니다(기본 ${WRITE_LIMITS.rpmDefault} · 최대 ${WRITE_LIMITS.rpmMax}).` });
  });
  v1.get('/actions/requests/:id', async (req, res) => {
    let r;
    try { await settleRequests(); r = getRequest(await actionDb(), req.params.id); }
    catch { return res.status(503).json({ ok: false, error: 'unavailable', code: 'unavailable', reason: '쓰기 요청 저장소를 읽을 수 없습니다 — 잠시 뒤 다시 시도하세요.' }); }
    if (!r || r.key_id !== req.apiKey.id) return res.status(404).json({ ok: false, error: 'unknown-target', code: 'unknown-target', reason: '요청을 찾을 수 없습니다 — 이 키가 보낸 요청만 볼 수 있습니다.' });
    return envelope(res, '/actions/requests/{id}', publicRequest(r), {});
  });
  // 카탈로그(ACTIONS)와 1:1 — 전부 door() 로 감싼다(시험이 고정). 반복문으로 등록하지 않는 까닭: docs/API.md 생성기가 경로를 글자로 읽는다.
  v1.post('/actions/alarm-mutes', door(ACTION_BY_KEY['alarm-mutes']));
  v1.delete('/actions/alarm-mutes/:id', door(ACTION_BY_KEY['alarm-unmute']));
  v1.post('/actions/issues', door(ACTION_BY_KEY.issues));
  v1.post('/actions/ping-check', door(ACTION_BY_KEY['ping-check']));
  v1.post('/actions/backup-jobs/:id/run', door(ACTION_BY_KEY['backup-run']));
  v1.post('/actions/vm-clone-jobs/:id/run', door(ACTION_BY_KEY['clone-run']));
}
