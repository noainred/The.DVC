/**
 * 성능점검 배정 — 중앙이 관리하는 '어느 엣지가 어느 대상을 점검하는가'.
 *
 * 중앙(`SVCMON_ROLE=central`)은 점검을 직접 실행하지 않는다. 대신 자기 대상 트리에서 범위를
 * 잘라 엣지에 배포하고, 엣지가 그것을 자기 저장소에 적용해 실행한 뒤 결과를 밀어 올린다.
 *
 * ## 배포 태그가 24자여야 하는 이유 (실측)
 * 엣지에서 정의를 교체할 때 `deleteTargetsByBatch('central:<sig>')` 로 이전 배포분을 지운다.
 * 그런데 store 는 `batch` 를 **40자로 자른다.** 48자 태그(`central:` + sha1 40자)를 쓰면
 * 저장된 값과 조회 값이 달라져 삭제가 **0건**이 되고, 이어지는 등록은 중복 이름으로
 * `skip` 되므로(dedup) **정의가 영구히 갱신되지 않는다.** 그래서 sig 를 16자로 자른다
 * (`central:` 8 + 16 = 24자).
 *
 * ## handoff — 중앙이 '배포했다'고 믿는 조건
 * 배포만으로 성공을 단정하지 않는다. `bulkAddTargets` 는 상한·검증 실패에 예외를 던지지 않고
 * `{committed:false, added:0}` 을 돌려주고, 중복 이름은 조용히 skip 된다. 그래서 엣지가
 * **ack 로 적용 결과를 회신**해야 `active` 로 전이한다(그전엔 `pending`).
 */

import path from 'node:path';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { atomicWriteFileSync, preserveCorrupt } from '../util/atomicWrite.js';
import { logAudit } from '../audit.js';
import { capStr } from '../util/capStr.js';
import { makeSettingsLoadError } from '../util/settingsLoadError.js';
import { makeJsonFileReader, READ_RETRY_MS } from '../util/jsonFileRead.js';   // 103회차 F2: 읽기 오류 ≠ 손상

const FILE = () => path.join(config.configDir, 'central-svcmon-assign.json');

export const MAX_AGENTS = 128;
export const MAX_TARGETS_PER_AGENT = 20000;
/** 배포 태그 접두사 + sig 길이 — store 의 batch 40자 상한 안에 반드시 들어가야 한다. */
export const TAG_PREFIX = 'central:';
export const SIG_LEN = 16;
export const batchTag = (sig) => `${TAG_PREFIX}${capStr(sig || '', SIG_LEN)}`; // v2.607(TIM2607-01)

/**
 * 엣지에서 실행 의미가 달라지거나 불가능한 유형의 기본 제외 목록.
 * - `trace`: traceroute/tracert 가 없거나 막힌 컨테이너·Windows 에서 전면 실패한다.
 * - `domain`: whois(TCP 43) 로 **외부 인터넷**에 나가야 한다. 폐쇄망 엣지에서 전면 실패하고,
 *   측정값이 '남은 일수'라 관측 위치가 판정에 영향을 주지 않으므로 굳이 옮길 이득이 없다.
 * 관리자가 배정별로 해제할 수 있다.
 */
export const DEFAULT_EXCEPT_TYPES = ['trace', 'domain'];

let cache = null;

/*
 * v2.632(감사 EDGE2632-01): 로드 오류 상태. 손상 → 보존 → 빈 배정이면 /api/central/svcmon-config 가 `200 assigned:false` 를 내려
 *   엣지가 그것을 '중앙이 배정을 지웠다'(v2.596 EF-2)로 읽고 central:* 배치를 **전부 삭제**했다 — v2.631 settingsLoadError 가
 *   이 배포 경로를 빠뜨렸다. 오류면 라우트가 503 settingsUnreadable 로 답하고 엣지는 직전 배포분을 유지한다.
 *   재시작 뒤(원본이 .corrupt 로 옮겨져 ENOENT)도 보존본만 있으면 여전히 못 읽은 것이다(settingsLoadError.missing).
 *   오류는 **관리자 저장**(setAssignment·deleteAssignment)만 해제한다 — pull·ack·주기 기록이 빈 배정을 파일로 굳히지 않게.
 */
const _loadErr = makeSettingsLoadError(() => FILE(), { label: '성능점검 엣지 배정', confirm: () => { load(); save({ admin: true }); } });
/** 배정 파일을 못 읽었으면 { at, reason }, 읽었으면 null. */
export function svcmonAssignLoadError() { load(); return _loadErr.get(); }

/*
 * 103회차 F2(재현 — EISDIR): 예전 catch 하나는 **읽기 오류**도 손상으로 보고 온전한 원본(전 엣지 배정)을 `.corrupt.*` 로 옮긴 뒤 빈 배정을 캐시했다 —
 *   관리자가 엣지 하나를 배정하면 그 한 건만 든 파일이 되어(관리자 저장이 로드 오류를 해제) 다른 엣지는 assigned:false 를 받아 중앙 배포 점검을 전부 지웠다.
 *   이제 읽기 오류는 원본을 두고 · 캐시하지 않고(30초 간격 재읽기 — util/jsonFileRead.js) · 표지(readError)를 세운다(설정 pull 503 은 그대로) ·
 *   관리자 저장도 409 로 거절한다(원본이 그 자리에 있어 rename 이 보존본도 없이 덮는다). parse · 형식 실패는 예전과 같다.
 */
const _reader = makeJsonFileReader(FILE, { parse: (t) => t, preserve: false, tag: 'svcmon-assign' });
function load() {
  if (cache) return cache;
  const rr = _reader.read();
  if (rr.kind === 'read-error') {
    if (!rr.deferred || !_loadErr.get()?.readError) _loadErr.readError(rr.error, { retryMs: READ_RETRY_MS });
    return { v: 1, agents: Object.create(null) };   // 캐시하지 않는다 — save() 가 거절한다
  }
  try {
    if (rr.kind === 'missing') { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
    const parsed = JSON.parse(rr.value);
    const agents = parsed && typeof parsed.agents === 'object' && !Array.isArray(parsed.agents)
      ? parsed.agents : null;
    if (!agents) throw new Error('agents 가 객체가 아닙니다(형식 불일치)');
    cache = { v: 1, agents: Object.assign(Object.create(null), agents) };
    _loadErr.ok();
  } catch (e) {
    // 파싱 실패든 형식 불일치든 **똑같이 보존한다.** 한쪽만 보존하면 온전했던 배정이
    // 다음 저장에 조용히 덮여 사라진다(CLAUDE.md 의 로드 손상 보존 비대칭 규칙).
    if (e.code !== 'ENOENT') { _loadErr.corrupt(e); preserveCorrupt(FILE(), e?.message); } else _loadErr.missing();
    cache = { v: 1, agents: Object.create(null) };
  }
  return cache;
}

/** @param {{admin?:boolean}} [o] 관리자 저장이면 로드 오류를 해제한다. 로드 오류 중 비관리 저장은 쓰지 않는다. */
function save({ admin = false } = {}) {
  // 103회차 F2: 읽기 오류 중에는 관리자 저장도 받지 않는다(라우트 409) — 지금 메모리는 캐시하지 않은 빈 배정이다.
  if (_loadErr.get()?.readError) {
    if (!admin) return false;
    throw Object.assign(new Error(`엣지 배정 파일(${path.basename(FILE())})을 읽지 못한 상태라 저장하지 않았습니다 — 읽기 오류이고 원본은 그대로 있습니다. 파일 권한 · 소유자 · 디스크를 확인하세요(30초마다 다시 읽고, 읽히면 저장이 다시 열립니다).`), { status: 409, code: 'settings-unreadable', readError: true });
  }
  if (!admin && _loadErr.get()) return false;
  atomicWriteFileSync(FILE(), JSON.stringify(cache));
  if (admin) _loadErr.ok();
  return true;
}

const sigOf = (obj) => crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, SIG_LEN);

/** 배포 대상으로 실을 수 있는 모양만 남긴다(엣지 store 가 받는 입력 형태). */
function slimTarget(t, exceptTypes) {
  const skip = new Set(exceptTypes || []);
  const tests = (t.tests || [])
    .filter((x) => !skip.has(x.type))
    .map((x) => {
      const { id, ...rest } = x;      // 엣지가 자기 id 를 새로 발급한다(중앙 id 를 강요하지 않는다)
      return rest;
    });
  return {
    kind: t.kind, path: t.path, name: t.name, host: t.host,
    enabled: t.enabled !== false,
    tests,
  };
}

/**
 * 배정 저장 — 중앙 대상 목록에서 범위를 잘라 스냅샷으로 굳힌다.
 * 스냅샷을 굳히는 이유: 중앙 트리를 편집하는 중간 상태가 엣지로 새는 것을 막고, sig 로
 * '무엇을 배포했는지'를 명확히 고정하기 위해서다.
 *
 * @param {string} agent
 * @param {{kind?:string, path?:string, includeSub?:boolean, exceptTypes?:string[], note?:string}} scope
 * @param {object[]} targets  중앙 store 의 대상 목록(호출부가 이미 범위 필터를 적용해 넘긴다)
 */
export function setAssignment(agent, scope = {}, targets = [], { user = '' } = {}) {
  const name = String(agent || '').trim();
  if (!name) throw new Error('엣지 이름이 필요합니다.');
  const db = load();
  if (!db.agents[name] && Object.keys(db.agents).length >= MAX_AGENTS) {
    throw new Error(`배정 가능한 엣지는 최대 ${MAX_AGENTS}개입니다.`);
  }
  if (targets.length > MAX_TARGETS_PER_AGENT) {
    throw new Error(`엣지 1개에 배정할 대상은 최대 ${MAX_TARGETS_PER_AGENT}개입니다(요청 ${targets.length}개).`);
  }
  const exceptTypes = Array.isArray(scope.exceptTypes) ? scope.exceptTypes.filter((x) => typeof x === 'string') : DEFAULT_EXCEPT_TYPES;
  const list = targets.map((t) => slimTarget(t, exceptTypes));
  let tests = 0;
  for (const t of list) tests += t.tests.length;

  const body = { exceptTypes, targets: list };
  const sig = sigOf(body);
  const prev = db.agents[name] || null;
  db.agents[name] = {
    sig,
    prevSig: prev && prev.sig !== sig ? prev.sig : (prev?.prevSig || ''),
    scope: {
      kind: scope.kind || '', path: scope.path || '',
      includeSub: scope.includeSub !== false, byAgent: scope.byAgent === true,
      note: capStr(scope.note || '', 200),
    },
    exceptTypes,
    targets: list,
    counts: { targets: list.length, tests },
    updatedAt: Date.now(),
    updatedBy: user,
    // handoff — 엣지가 ack 하기 전에는 pending 이다(배포만으로 성공을 단정하지 않는다).
    state: prev && prev.sig === sig ? (prev.state || 'pending') : 'pending',
    pulledAt: prev && prev.sig === sig ? (prev.pulledAt || 0) : 0,
    ack: prev && prev.sig === sig ? (prev.ack || null) : null,
    // v2.988(반증 R1): 오류 없이 적용된 sig 이력(sig → 시각, 최근 OK_SIGS_MAX 개) — 배정이 엣지가 이미 적용한 sig 로 되돌아오면(A→B→A)
    //   엣지는 unchanged 를 받고 다시 ack 하지 않는다. 그때 '변경 없음' pull 을 적용 확인으로 쓰려면 그 sig 가 오류 없이 적용된 적이 있어야 한다.
    ...(prev?.okSigs ? { okSigs: prev.okSigs } : {}),
    // v2.630(감사 R2630-06): 엣지 push 주기는 배정 내용과 무관하다 — 재배정해도 유지한다.
    ...(prev?.lastExpectMs ? { lastExpectMs: prev.lastExpectMs } : {}),
  };
  save({ admin: true });
  logAudit({
    user, action: 'svcmon.assign.set', target: name,
    detail: `대상 ${list.length} · 점검 ${tests} · sig ${sig}${exceptTypes.length ? ` · 제외 ${exceptTypes.join(',')}` : ''}`,
  });
  return db.agents[name];
}

export function deleteAssignment(agent, { user = '' } = {}) {
  const db = load();
  const name = String(agent || '').trim();
  if (!db.agents[name]) return false;
  const c = db.agents[name].counts || {};
  delete db.agents[name];
  save({ admin: true });
  logAudit({ user, action: 'svcmon.assign.delete', target: name, detail: `대상 ${c.targets || 0} · 점검 ${c.tests || 0}` });
  return true;
}

/** 목록 — 대상 배열은 크므로 요약만 돌려준다(화면·목록용). */
export function listAssignments() {
  const db = load();
  return Object.keys(db.agents).sort().map((name) => {
    const a = db.agents[name];
    return {
      agent: name, sig: a.sig, prevSig: a.prevSig || '', scope: a.scope, exceptTypes: a.exceptTypes,
      counts: a.counts, updatedAt: a.updatedAt, updatedBy: a.updatedBy,
      state: a.state, pulledAt: a.pulledAt || 0, ack: a.ack || null,
      lastExpectMs: a.lastExpectMs || null,
      tag: batchTag(a.sig),
    };
  });
}

/** 엣지가 pull 할 때 쓰는 전문(全文). sig 가 같으면 본문을 보내지 않는다(WAN 절약). */
export function getAssignmentForAgent(agent, knownSig = '') {
  const db = load();
  const a = db.agents[String(agent || '').trim()];
  if (!a) return { assigned: false, sig: '', unchanged: false, exceptTypes: [], targets: [] };
  if (knownSig && knownSig === a.sig) {
    return { assigned: true, sig: a.sig, unchanged: true, exceptTypes: a.exceptTypes, targets: [], counts: a.counts };
  }
  return {
    assigned: true, sig: a.sig, prevSig: a.prevSig || '', unchanged: false,
    exceptTypes: a.exceptTypes, targets: a.targets, counts: a.counts,
    tag: batchTag(a.sig), prevTag: a.prevSig ? batchTag(a.prevSig) : '',
  };
}

/**
 * v2.630(감사 R2630-06): 엣지가 보고 봉투에 실은 자기 push 주기(expectMs)를 배정 기록에 남긴다 — 수신 상태(svcmonEdge)는
 *   인메모리라 중앙 재시작 직후에는 주기를 모르고, '기동 후 보고 없음' 유예가 기본 주기(60초) 기준 300초로 고정돼
 *   주기를 늘린 엣지가 재시작마다 거짓 무보고 알림 + '보고 재개' 를 냈다. 값이 **바뀔 때만** 쓴다(매 push 마다 쓰지 않는다).
 *   필드 이름은 last* 라 백업 지문에서 빠진다(설정이 아니라 관측값). 배정이 없는 엣지는 기록하지 않는다(유예가 필요 없다).
 *   이름은 대소문자 무시로 맞춘다(v2.604 util/agentKey 규약과 같은 판단). 반환: 기록했으면 true.
 */
export function noteExpectMs(agent, ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return false;
  const v = Math.round(n);
  const db = load();
  const want = String(agent || '').trim();
  if (!want) return false;
  let a = db.agents[want];
  if (!a) {
    const lc = want.toLowerCase();
    for (const k of Object.keys(db.agents)) if (k.toLowerCase() === lc) { a = db.agents[k]; break; }
  }
  if (!a || a.lastExpectMs === v) return false;
  a.lastExpectMs = v;
  save();
  return true;
}

export function markPulled(agent, sig) {
  const db = load();
  const a = db.agents[String(agent || '').trim()];
  if (!a || a.sig !== sig) return false;
  a.pulledAt = Date.now();
  save();
  return true;
}

/**
 * 엣지 적용 결과 회신. **이것이 handoff 활성 조건이다.**
 * 적용 수가 배포 수와 다르면 `state` 를 `mismatch` 로 두고 그대로 노출한다 — 조용히
 * 성공으로 넘기면 감시 공백이 정상으로 보인다.
 */
const OK_SIGS_MAX = 8;
/** sig → 시각 객체에 하나를 더하고 최근 OK_SIGS_MAX 개만 남긴다(파일에서 읽은 값은 모양을 믿지 않는다). */
function okSigsWith(cur, sig, at) {
  const ent = (cur && typeof cur === 'object' && !Array.isArray(cur) ? Object.entries(cur) : [])
    .filter(([k, v]) => typeof k === 'string' && k !== sig && Number.isFinite(Number(v)));
  ent.push([sig, at]);
  ent.sort((x, y) => Number(y[1]) - Number(x[1]));
  return Object.fromEntries(ent.slice(0, OK_SIGS_MAX).map(([k, v]) => [k, Number(v)]));
}

// v2.988(반증 R1): '변경 없음' pull 로 확인한 시각 — 엣지가 지금 sig 를 적용해 두고 있다는 확인(메모리 · 파일에 쓰지 않는다 — pull 마다 저장하면 EDGE2629-01).
//   재시작하면 비고 다음 pull(기본 5분)에 다시 생긴다. sig 가 바뀌면 그 값은 맞지 않아 쓰이지 않는다.
const _confirmed = new Map();   // agent -> { sig, at }

/**
 * 엣지가 지금 배정 sig 로 물어 unchanged 를 받았을 때(routes/central.js /svcmon-config) — 그 sig 가 **오류 없이 적용된 적이 있을 때만** 확인으로 남긴다
 *   (엣지는 검증에서 거부된 sig 로도 백오프 동안 묻는다 — agent/svcmonConfigPull.js failedSig).
 */
export function noteUnchangedPull(agent, sig, now = Date.now()) {
  const name = String(agent || '').trim();
  const a = load().agents[name];
  if (!a || !sig || a.sig !== sig) return false;
  const ok = a.okSigs && typeof a.okSigs === 'object' ? Number(a.okSigs[sig]) : NaN;
  if (!Number.isFinite(ok)) return false;
  _confirmed.set(name, { sig, at: now });
  return true;
}

/**
 * 시험 판정용 — 지금 배정 sig · ack 시각 · '변경 없음' 확인 시각(지금 sig 일 때만). 배정이 없으면 null.
 * @returns {{sig:string, ackAt:number, confirmAt:number}|null}
 */
export function assignReadiness(agent) {
  const name = String(agent || '').trim();
  const a = load().agents[name];
  if (!a) return null;
  const c = _confirmed.get(name);
  // ackOk: 지금 ack 가 오류 없이 적용된 것인가(1회차 E3 — 시험 판정의 '이미 이 정의로 재는 중' 은 오류 ack 로 단정하지 않는다).
  const ackOk = !!a.ack && !(Array.isArray(a.ack.errors) && a.ack.errors.length) && !a.ack.errorsInvalid;
  return { sig: String(a.sig || ''), ackAt: Number(a.ack?.at) || 0, ackOk, confirmAt: c && c.sig === a.sig ? c.at : 0 };
}

export function ackAssignment(agent, { sig, applied = {}, removed = 0, errors = [] } = {}) {
  const db = load();
  const name = String(agent || '').trim();
  const a = db.agents[name];
  if (!a) return { ok: false, reason: '배정이 없습니다.' };
  if (a.sig !== sig) return { ok: false, reason: `sig 불일치(현재 ${a.sig}) — 다시 pull 하세요.`, sig: a.sig };
  // ⚠ v2.602(감사 CEN2602-06): 회신 본문을 그대로 믿지 않는다 — errors 가 글자면 `.length` 가 **글자 수**라 화면이
  //   '오류 37' 이라 말했고, slice 가 없는 객체면 동기 throw(500)였다. 배열일 때만 받고 원소는 글자 300자로 좁힌다.
  //   배열이 아니면 빈 배열 + errorsInvalid 표식(오류가 없었다는 뜻이 아니다 — 형식을 못 읽었다).
  const ap = applied && typeof applied === 'object' && !Array.isArray(applied) ? applied : {};
  const cnt = (v) => { const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN; return Number.isFinite(n) ? n : 0; };
  const added = cnt(ap.added);
  const tests = cnt(ap.newTests);
  const errorsInvalid = errors != null && !Array.isArray(errors);
  const errs = Array.isArray(errors)
    ? errors.slice(0, 20).map((e) => (typeof e === 'string' || typeof e === 'number' || typeof e === 'boolean' ? capStr(e, 300) : '(형식 오류)')) // v2.607(TIM2607-01)
    : [];
  const want = a.counts || { targets: 0, tests: 0 };
  const exact = added === want.targets && tests === want.tests;
  a.ack = { at: Date.now(), added, tests, removed: cnt(removed), errors: errs, ...(errorsInvalid ? { errorsInvalid: true } : {}), exact };
  if (!errs.length && !errorsInvalid) a.okSigs = okSigsWith(a.okSigs, sig, a.ack.at);
  else {
    // 설정 연동 1회차 E3(재현): 예전에 오류 없이 적용됐던 sig 가 이번에는 거부되면(엣지 검증 규칙이 바뀐 뒤 같은 정의로 되돌아옴) 그 이력을 지운다 —
    //   엣지는 거부된 sig 로도 백오프 동안 묻는데(agent/svcmonConfigPull failedSig) 남은 이력 때문에 그 '변경 없음' 을 적용 확인으로 셌다.
    if (a.okSigs && typeof a.okSigs === 'object' && Object.prototype.hasOwnProperty.call(a.okSigs, sig)) { const n = { ...a.okSigs }; delete n[sig]; a.okSigs = n; }
    const c = _confirmed.get(name);
    if (c && c.sig === sig) _confirmed.delete(name);
  }
  a.state = errs.length ? 'error' : (errorsInvalid ? 'mismatch' : (exact ? 'active' : 'mismatch'));
  save();
  logAudit({
    user: `agent:${name}`, action: 'svcmon.assign.ack', target: name,
    detail: `sig ${sig} · 적용 ${added}/${want.targets} 대상 · ${tests}/${want.tests} 점검 · 삭제 ${removed} · ${a.state}`,
  });
  return { ok: true, state: a.state, exact };
}

export function _resetAssignCache() { cache = null; _loadErr.ok(); _confirmed.clear(); _reader.reset(); }
