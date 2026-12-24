/**
 * keyvault/importTest.js — 가져온 계정의 **접속 시험**(시안 Import ⑤ · 설계 docs/design/key-vault/README.md §12). 한 번에 하나 · 메모리에만(재시작하면 멈춘다 — 대기 계정은 저장소에 남아 다시 할 수 있다).
 *
 *  · 대상당 로그인 한 번 · 동시에 4대. 거부된 계정은 다시 보내지 않는다(목록에서 뺀다) — 닿지 않은 대상만 사람이 다시 눌러 볼 수 있다.
 *  · **같은 계정은 하나씩** 보낸다(attemptKey.js — 도메인 계정은 이름이 같으면, 그 밖은 이름과 비밀번호가 같으면 같은 계정이다). 여럿을 함께 보내면 멈추기로 하기 전에 이미 나간 것까지 거부로 쌓여 계정이 잠긴다.
 *     한 번 통한 뒤에는 도메인 계정이 아니면 함께 보낸다. 잇따라 3번 거부되면 남은 대상에 보내지 않고, 그 기억은 이 작업 밖에 남는다(다시 눌러도 이어 센다).
 *     도메인 계정이 아닌 이름은 비밀번호가 달라도 이름으로도 센다 — 다만 그 작업에만(서버마다 비밀번호가 다른 root 가운데 세 대가 틀렸다고 나머지를 영영 못 해 보면 안 된다).
 *     도메인 계정은 한 작업 안에서도 따로 센다 — 이름으로 3번(비밀번호 · 언제 가져왔는지와 무관)이면 끝이고, 이 작업에서 거부된 바로 그 값을 가진 다른 대기는 보내지 않고 남긴다(법인마다 나눠 올린 같은 틀린 파일이 한 번 누를 때 세 번 나갔다 — 재현). 최근에 가져온 대기부터 보낸다(고친 파일이 먼저).
 *  · **대상마다의 대기(many)를 모두 끝낸 뒤에** 묶음 · 구분 전체를 시작한다 — 함께 돌리면 같은 VM 에 두 계정이 겹치고, 예외로 둔 대상에 묶음 계정이 나간다(재현).
 *  · 누른 때의 상태를 먼저 본다: 그 사이 주기 수집이 이미 확인한 대상 · 이미 거부된 대상에는 보내지 않는다. 거부된 수는 이어 센다.
 *  · 여러 대상에 걸리는 계정(대기)은 먼저 한다: 한 대에 붙어 보고 성공했을 때만 저장한다(importApply.releaseHold). **실제로 로그인한 것만** 확인됨이다.
 *    같은 계정을 여러 대상에 넣는 대기(scope many)는 통하면 나머지 대상을 **같은 작업에** 이어 시험한다. 건수는 처음부터 대상 수로 센다 — 거부되면 나머지는 ‘보내지 않음’ 이다.
 *  · 결과에는 대상 이름 · 계정 이름 · 까닭만 있다(비밀 없음). 확인된 것은 수만, 거부된 것은 모두, 나머지는 KEEP 건까지 싣는다.
 */
import * as A from './accounts.js';
import { createYielder } from '../util/timeSlice.js';
import { invalidate, importRows, storedKeyOf } from './view.js';
import { testRef } from './targets.js';
import { SIG, SLIPPED } from './adapters/common.js';
import { isVague, TRIP, blockOf, isDead, isProven, missAtOf, nameOf, noteMiss, notePass, packKey } from './attemptKey.js';
import { lastImport, releaseHold, replayHolds, holdTry, holdUse, isRefused, REJECTED } from './importApply.js';

export { TRIP }; export const PARALLEL = 4; const KEEP = 500; const RECENT = 100;
const ELSEWHERE = new Set(['edge-delegated', 'cannot-verify']); const GONE = new Set(['not-found', 'no-account', 'bad-ref']);
const COUNTS = ['ok', 'rejected', 'failed', 'held', 'skipped', 'unverified', 'edge'];
let _job = null; let _starting = null; let _shown = null;
/** 대상이 모두 바뀌어 저장할 수 없게 된 대기 — 한 번 눌러 알게 된 뒤에는 단추의 수에서 뺀다(누를 때마다 같은 결과였다). 접속하지 않고 가린 것이라 다시 시작해 잊어도 해가 없다. */
const _gone = new Set(); let _deps = { testRef, releaseHold };
export function _setImportTestForTest(d) { _deps = { testRef, releaseHold, ...(d || {}) }; _job = null; _starting = null; _shown = null; _gone.clear(); }
const running = () => !!_starting || (!!_job && !_job.endedAt); const code = (e) => String(e?.code || e?.name || 'Error').slice(0, 60);

/** 거부된 뒤에 로그인이 통했다 — 계정은 맞고 주기 수집만 멈춰 있다. */
const works = (r) => r.state === 'stopped' && Number(r.stoppedAt) > 0 && Number(r.lastOkAt) > Number(r.stoppedAt);
const PROOFS = 200;
/**
 * 막힌 계정을 푸는 증거 — **어디서든** 같은 이름 · 같은 도메인 · 같은 비밀번호의 로그인이 마지막 거부보다 뒤에 통했는가(가져온 대상이 아니어도). 없으면 계정이 맞게 고쳐진 뒤에도 포탈을 다시 시작할 때까지 풀리지 않았다(재현).
 *   값은 어댑터가 저장된 자격으로 만든 열쇠(mac)로만 견준다. 이름이 같은 최근 것부터 PROOFS 줄까지.
 *   공통 계정의 이름에 이 서버만의 비밀번호를 쓰는 줄(split)은 뺀다 — 그 성공은 그 서버만의 값이 통한 것이지 공통 비밀번호의 증거가 아니다.
 */
async function unlock(keys, rows) {
  const stuck = new Map(); for (const k of keys) if (k && blockOf(k)) stuck.set(packKey(k), k); if (!stuck.size) return; const names = new Set([...stuck.values()].map((k) => k.name)); const pause = createYielder(); const seen = new Set();
  const xs = rows.filter((r) => r.who && !r.split && Number(r.lastOkAt) > 0 && (r.state === 'ok' || works(r)) && names.has(nameOf(r.who))).sort((a, b) => b.lastOkAt - a.lastOkAt).filter((r) => { const own = !r.acct || r.acct.includes(':'); if (own) return true; if (seen.has(r.acct)) return false; seen.add(r.acct); return true; });   // 함께 쓰는 계정은 가장 최근 줄 하나면 된다
  for (const r of xs.slice(0, PROOFS)) { const v = storedKeyOf(r); const k = v ? stuck.get(packKey(v)) : null; if (k && Number(r.lastOkAt) > missAtOf(k)) { notePass(k, { now: Number(r.lastOkAt) }); stuck.delete(packKey(k)); if (!stuck.size) return; } await pause(); }
}
/**
 * 가져온 것 가운데 지금 보낼 것과 보내지 않을 것. 이미 거부된 것은 그 계정의 거부로 센다(한 번씩만).
 * @returns {Promise<{holds:object[], targets:object[], blocked:{who:string, n:number}[], already:{ok:number, rejected:number, later:number}, list:object[]|null, rows:object}>} later — 저장했지만 지금 vCenter 에 닿지 않아 보내지 않는 것(목록에는 남는다)
 */
async function pick({ now = Date.now() } = {}) {
  const list = A.listHolds({ now }); if (list === null) throw Object.assign(new Error('holds'), { code: 'holds-unreadable' }); const last = lastImport(); const out = { holds: [], targets: [], blocked: [], already: { ok: 0, rejected: 0, later: 0, gone: 0 }, list, rows: { rows: [], errors: {} } };
  if (!list.length && !last?.targets.length) return out; out.rows = await importRows(); const at = new Map();
  for (const r of out.rows.rows) if (r.level === 'target' || r.ref.startsWith('idrac:') || r.ref.startsWith('network:')) at.set(r.ref, r);   // 뒤의 둘은 대상마다 한 줄이다(지금 저장된 값의 상태)
  replayHolds(); const holds = list.map((h) => ({ h, key: holdTry(h.id) })); const open = []; const okd = []; const later = [];
  for (const x of [...(last?.targets || [])]) {
    const r = at.get(x.ref); if (r && x.sig && r[SIG] && r[SIG] !== x.sig) { drop(x.ref, x.importId); continue; }   // 그 뒤에 누가 계정을 바꿨다 — 가져온 계정이 아니다
    const ok = !!r && works(r);   // iDRAC 은 다시 시험하면 수집이 풀리므로 보낸다
    if (r?.state === 'rejected' || (r?.state === 'stopped' && !ok && Number(r.stoppedAt) > 0)) { out.already.rejected += 1; if (r.state === 'rejected' && !x.counted) { x.counted = true; noteMiss(x.key, { since: x.at, now: Number(r.stoppedAt) || now }); } }
    else if (r?.state === 'ok' || (ok && !x.ref.startsWith('idrac:'))) { out.already.ok += 1; okd.push([x.key, Number(r.lastOkAt) || 0]); }
    else if (r?.reach === 'later') later.push(x.ref);   // 지금만 못 붙는다 — 목록에 두고, 닿으면 보낸다
    else if (r && r.canTest === false) continue;   // 엣지가 수집하거나 꺼 둔 대상 — 여기서 붙을 수 없다(적용할 때 말했다)
    else open.push(x);
  }
  for (const [key, okAt] of okd) if (okAt) notePass(key, { now: okAt });   // 거부 뒤에 통한 것이 있으면(계정 화면의 접속 시험 · 주기 수집) 다시 보낼 수 있다
  const live = holds.filter(({ h }) => !isRefused(h)); await unlock([...live.map((x) => x.key), ...open.map((x) => x.key)], out.rows.rows);
  for (const { h, key } of live) if (_gone.has(h.id)) out.already.gone += sizeOf(h); else if (blockOf(key)) out.blocked.push({ who: h.who || '', n: sizeOf(h) }); else out.holds.push(h);
  out.holds.sort((a, b) => b.createdAt - a.createdAt || (a.line || 0) - (b.line || 0)); const taken = new Set(); for (const { h, key } of live) if (h.scope === 'many' && !_gone.has(h.id) && !isDead(key)) for (const ref of A.holdRefs(h.id)) taken.add(ref); for (const ref of later) if (!taken.has(ref)) out.already.later += 1;
  for (const x of open) if (taken.has(x.ref)) continue; else if (blockOf(x.key)) out.blocked.push({ who: x.who || '', n: 1 }); else out.targets.push(x);   // 새 값이 기다리는 대상에는 이번에 옛 값을 보내지 않는다(같은 대상이 두 번 세이고 두 번 나갔다). 같은 계정이 막혀 이번에 보내지 않는 대기도 새 값이다 — 빼고 세던 판은 그 대상에 옛 값을 보냈다(재현). 거부돼 굳은 대기와, 다른 대기에서 이미 거부된 비밀번호(dead)를 든 대기는 아니다 — 다시 나가지 않을 값이라 저장된 값을 시험하지 못하게만 했다(재현)
  return out;
}
/** 대기 하나가 몇 건인가 — 같은 계정을 여러 대상에 넣는 것은 대상 수. */
const sizeOf = (h) => (h.scope === 'many' ? Math.max(1, h.n || 0) : 1); const sizes = (xs) => xs.reduce((a, h) => a + sizeOf(h), 0); const blockedN = (p) => p.blocked.reduce((a, x) => a + x.n, 0);
const shape = (p) => ({ holds: sizes(p.holds), targets: p.targets.length, blocked: blockedN(p), blockedNames: [...new Set(p.blocked.map((x) => x.who))].filter(Boolean).slice(0, 5), already: { ok: p.already.ok, rejected: p.already.rejected, ...(p.already.later ? { later: p.already.later } : {}), ...(p.already.gone ? { gone: p.already.gone } : {}) } });
/**
 * 화면이 보일 것 — holds + targets = 지금 단추가 실제로 시험할 수. 도는 동안에는 직전 값을 그대로 준다.
 * @returns {Promise<{testable:{holds:number, targets:number, blocked:number, blockedNames:string[], already:{ok:number, rejected:number, later?:number}}|null, error:string, uses:Map<string,{using:number|null,left:number|null}>}>} uses — 승인만 남은 대기의 형편
 */
export async function testable({ now = Date.now() } = {}) {
  if (running() && _shown) return _shown;
  try { const p = await pick({ now }); const r = { testable: shape(p), error: '', uses: new Map(p.list.map((h) => [h.id, holdUse(h.id, p.rows)])) }; if (!running()) _shown = r; return r; } catch (e) {
    console.warn(`[키볼트] 접속 시험할 계정을 세지 못했습니다: ${code(e)}`); return { testable: null, error: e?.code === 'holds-unreadable' ? '키볼트 저장소를 읽지 못해 접속 시험할 계정을 셀 수 없습니다.' : '대상 목록을 읽지 못해 접속 시험할 계정을 셀 수 없습니다(서버 기록 확인).', uses: new Map() };
  }
}
export const jobView = () => (_job ? { id: _job.id, by: _job.by, startedAt: _job.startedAt, endedAt: _job.endedAt, running: !_job.endedAt, stopping: _job.stop && !_job.endedAt, total: _job.total, done: _job.done, ...Object.fromEntries(COUNTS.map((k) => [k, _job[k]])), tripped: [..._job.tripped], cut: _job.cut, results: _job.endedAt ? [..._job.results] : [..._job.recent] } : null);
export const stopTest = () => { if (!_job || _job.endedAt) return { ok: false, code: 'not-running', reason: '도는 접속 시험이 없습니다.', status: 409 }; _job.stop = true; return { ok: true }; };

/**
 * @param {{by?:string, onRelease?:Function, onEnd?:Function, now?:number}} o onEnd — 끝났을 때(멈춤 포함) 한 번: {total, done, 건수, rejects:{ref, who}[]}. 감사가 쓴다
 * @returns {Promise<{ok:true, total:number, job:object, finished:Promise<object>}|{ok:false,code,reason,status}>} finished — 끝나면 풀린다(라우트는 기다리지 않는다)
 */
export async function startTest({ by = '', onRelease = () => {}, onEnd = () => {}, now = Date.now() } = {}) {
  // 자리를 먼저 잡는다 — 아래에서 목록을 읽는 사이 다른 사람이 누르면 둘이 돌았다
  if (running()) return { ok: false, code: 'running', reason: `접속 시험이 이미 돌고 있습니다(${(_starting || _job).by || '다른 사람'}${_starting ? '' : ` · ${_job.done} / ${_job.total}`}).`, status: 409 }; _starting = { by };
  try {
    let p; try { p = await pick({ now }); } catch (e) { console.warn(`[키볼트] 접속 시험을 시작하지 못했습니다: ${code(e)}`); const store = e?.code === 'holds-unreadable'; return { ok: false, code: store ? 'keyvault-unreadable' : 'targets-unreadable', reason: `${store ? '키볼트 저장소를' : '대상 목록을'} 읽지 못해 접속 시험을 시작하지 않았습니다(서버 기록 확인).`, status: 503 }; }
    const total = sizes(p.holds) + p.targets.length;
    if (!total) {
      const stuck = blockedN(p); const seen = [stuck ? `같은 계정이 거부돼 보내지 않는 것 ${stuck}건` : '', p.already.later ? `지금 vCenter 에 닿지 않는 것 ${p.already.later}건` : '', p.already.gone ? `대상이 모두 바뀐 것 ${p.already.gone}건` : '', p.already.rejected ? `이미 거부된 것 ${p.already.rejected}건` : '', p.already.ok ? `이미 확인된 것 ${p.already.ok}건` : ''].filter(Boolean).join(' · ');
      return { ok: false, code: 'nothing', reason: seen ? `지금 시험할 계정이 없습니다(${seen}).${stuck ? ' 막힌 계정은 그 계정을 받는 서버 한 대에 계정 화면에서 넣어 로그인이 확인되면 다시 보냅니다.' : ''}` : '시험할 계정이 없습니다 — 방금 가져온 계정만 여기서 한꺼번에 시험합니다. 다른 계정은 계정 화면에서 하나씩 시험하세요.', status: 409 };
    }
    const job = { id: now, by, startedAt: now, known: new Set(p.list.map((h) => h.id)), endedAt: null, stop: false, total, done: 0, ...Object.fromEntries(COUNTS.map((k) => [k, 0])), tripped: new Set(), names: new Map(), miss: new Map(), bad: new Set(), busy: new Map(), results: [], recent: [], rejects: [], kept: 0, cut: 0, opening: 0,
      queue: [...p.holds.map((h) => ({ hold: h, key: holdTry(h.id), who: h.who || '', name: A.holdName(h), place: `${h.corpName} · ${h.kindName}` })), ...p.targets.map((x) => ({ target: x }))] };
    _shown = { testable: shape(p), error: '', uses: new Map(p.list.map((h) => [h.id, holdUse(h.id, p.rows)])) }; _job = job;
    const finished = Promise.all(Array.from({ length: PARALLEL }, () => worker(job, { by, onRelease }))).then(() => {
      job.endedAt = Date.now(); invalidate(); try { onEnd({ id: job.id, total: job.total, done: job.done, stopped: job.stop, ...Object.fromEntries(COUNTS.map((k) => [k, job[k]])), rejects: job.rejects }); } catch { /* 감사 실패가 끝난 시험을 바꾸지 않는다 */ } return jobView();
    });
    return { ok: true, total, job: jobView(), finished };
  } finally { _starting = null; }
}

/** 이 줄의 계정 열쇠 · 이름 — 대상은 **지금 목록에 있는 것**(도는 사이 새로 가져왔으면 새 값이 나간다). */
const keyOf = (it) => (it.target ? it.target.key : it.key); const whoOf = (it) => (it.target ? it.target.who : it.who) || '';
/** 다음에 할 것 — 같은 계정이 지금 나가 있으면 뒤의 것을 먼저 한다(한 번 통했고 도메인 계정이 아니면 함께). 대기는 앞에 있고, 묶음 · 구분 전체는 대상마다의 대기가 모두 끝난 뒤다. @returns {object|null|undefined} undefined = 할 것이 없다 · null = 지금은 기다린다 */
function next(job) {
  if (!job.queue.length) return undefined; const first = job.opening > 0 || job.queue.some((x) => x.hold?.scope === 'many');
  const i = job.queue.findIndex((x) => { if (first && x.hold && x.hold.scope !== 'many') return false; const k = keyOf(x); return !k || !job.busy.has(k.key) || isProven(k); });
  return i < 0 ? null : job.queue.splice(i, 1)[0];
}
/** 이 작업 안에서 그 도메인 이름이 거부된 수 — 도메인마다 적고 합으로 본다(통하면 그 도메인의 것만 지운다). */
const missIn = (job, k) => { let n = 0; for (const x of job.miss.get(k.name)?.values() || []) n += x; return n; };
/** sure:false — 비밀번호를 보냈는데 답을 받지 못했다: 거부였을 수 있어 수에는 넣고, 틀린 비밀번호로 적지는 않는다. */
function refuse(job, k, since, sure = true) {
  noteMiss(k, { since, sure }); if (!k?.domain) return; if (sure) job.bad.add(packKey(k)); const m = job.miss.get(k.name) || new Map(); m.set(k.realm, (m.get(k.realm) || 0) + 1); job.miss.set(k.name, m);
}
/** 보내지 않을 까닭 — 없으면 null. again 은 멈춘 것이 아니다: 이 작업에서 거부된 값이라 다음에 한 대에만 보낸다. */
function stopOf(job, it, k) {
  if (!k) return null; const local = k.domain ? '' : k.name; const block = blockOf(k); const many = `같은 계정 이름이 ${TRIP}번 잇따라 ${isVague(k) ? '거부되거나 답을 받지 못해' : '거부돼'} 보내지 않았습니다`;
  if (block) return { kind: 'tripped', reason: block === 'dead' ? '앞서 거부된 비밀번호라 보내지 않았습니다' : many }; if (local ? (job.names.get(local) || 0) >= TRIP : missIn(job, k) >= TRIP) return { kind: 'tripped', reason: many };
  return it.hold && k.domain && job.bad.has(packKey(k)) ? { kind: 'again', reason: '앞서 거부된 비밀번호라 보내지 않았습니다 — 다시 누르면 다른 한 대에 보냅니다' } : null;
}
function put(job, it, result, r = {}) {
  job.done += 1; job[result] += 1; if (result === 'ok' && !r.note) return;   // 확인된 것은 수만 — 다만 덜 된 것(만료일 · 메모)이 있으면 말한다
  const row = { name: it.name ?? it.target.name, place: it.place ?? `${it.target.corpName} · ${it.target.kindName}`, who: whoOf(it), result, kind: String(r.kind || r.code || '').slice(0, 40), reason: String((result === 'ok' ? r.note : [r.reason, r.note].filter(Boolean).join(' ')) || '').slice(0, 300), ...(r.server ? { server: String(r.server).slice(0, 80) } : {}), ...(it.n > 1 ? { n: it.n } : {}) };   // n = 이 줄이 대신하는 대상 수(없으면 1)
  job.recent.push(row); if (job.recent.length > RECENT) job.recent.shift();
  if (result === 'rejected') job.results.push(row); else if (job.kept < KEEP) { job.kept += 1; job.results.push(row); } else job.cut += it.n || 1;
}
/** 대기 한 줄이 여러 대상을 대신할 때의 나머지 — 줄은 하나, 수는 대상 수대로 센다. */
function rest(job, it, result, n, reason) { if (n <= 0) return; put(job, { name: `나머지 대상 ${n}대`, place: it.place, who: it.who, n }, result, { kind: 'rest', reason }); job.done += n - 1; job[result] += n - 1; }
/**
 * 같은 계정을 여러 대상에 넣는 대기의 결과 — 대기 줄(먼저 붙어 본 한 대)은 이미 셌고, 여기는 나머지다: 통했으면 이어 시험하고, 아니면 저장하지 않은 까닭을 말한다. 합은 언제나 처음에 센 대상 수다.
 *   저장한 행 = 확인한 한 대 + 이어 시험할 것(next) + 지금만 못 붙는 것(far.later) + 이 포탈이 붙지 못하는 것 · 그 밖 = 바뀐 것(moved) + 못 읽어 대기에 남은 것(kept) + 그 사이 새로 가져온 것
 */
function spread(job, it, r) {
  const n = sizeOf(it.hold); const saved = r.ok && r.saved ? r.rows || 0 : 0;
  if (!saved) {
    if (REJECTED.has(r.kind || r.code || '')) return rest(job, it, 'skipped', n - 1, '먼저 붙어 본 한 대가 거부해 보내지도 저장하지도 않았습니다'); if (r.kind === 'hold-gone' || r.code === 'not-found') return rest(job, it, 'skipped', n - 1, '이 대기를 지웠거나 새로 가져왔습니다 — 보내지 않았습니다');
    if (r.code === 'moved') return rest(job, it, 'held', n - 1, '대상이 모두 바뀌어 저장하지 않습니다 — 이 대기를 지우세요');
    return rest(job, it, 'held', n - 1, '아직 저장하지 않았습니다 — 한 대에서 확인된 뒤에 저장합니다');
  }
  const one = r.verified && !r.proved ? 0 : 1; const later = r.far?.later || 0; const xs = r.next || []; const moved = r.moved || 0; const kept = r.kept || 0; const lost = r.proofKept ? 0 : 1 - one;   // 확인한 대상이 저장한 행에 없으면 대기 줄이 그 한 건을 센 것이다(대기에 남은 것이면 그쪽에서 뺀다)
  if (r.verified) for (const x of xs) job.queue.push({ target: x });
  rest(job, it, 'unverified', later, '저장했습니다 — 지금 vCenter 에 닿지 않아 확인하지 못했습니다. 닿으면 다시 시험할 수 있습니다');
  if (r.verified) rest(job, it, 'edge', saved - one - later - xs.length, '저장했습니다 — 엣지가 수집하거나 꺼 둔 대상이라 여기서 시험하지 않습니다');
  else rest(job, it, 'unverified', saved - one - later, '저장했습니다 — 이 포탈이 직접 붙을 수 있는 대상이 없어 확인하지 못했습니다');
  rest(job, it, 'held', kept - (r.proofKept ? 1 : 0), `저장하지 않았습니다 — ${r.keptWhy || '대상을 읽지 못했습니다'}. 대기에 남아 있어, 읽힌 뒤 다시 시험하면 이어서 저장합니다`);
  const took = n - saved - moved - kept; rest(job, it, 'skipped', moved - (moved ? lost : 0), '기다리는 동안 주소나 계정(허용 기능 포함)이 바뀌어 넣지 않았습니다'); return rest(job, it, 'skipped', took - (moved ? 0 : lost), '그 사이 새로 가져온 대상이라 이 값은 보내지 않았습니다');
}
/** 이 작업을 시작한 뒤 그 대상의 새 값이 대기로 들어왔는가. pick 은 시작할 때 한 번만 보므로, 줄에서 기다리거나 연결하는 사이에 들어온 것은 저장된 옛 값이 그대로 나갔다(재현 — 장비가 거부를 한 번 더 셌다). 시작할 때 있던 대기는 pick 이 이미 갈랐다(거부돼 굳은 대기의 대상은 저장된 값을 시험한다). */
const newer = (job, ref) => (A.listHolds() || []).some((h) => h.scope === 'many' && !job.known.has(h.id) && A.holdRefs(h.id).has(ref));
const NEWER = '접속 시험을 하는 사이 이 대상의 새 계정을 가져와 앞의 비밀번호는 보내지 않았습니다 — 다시 시험하면 새 계정으로 확인합니다';
async function worker(job, ctx) {
  for (;;) {
    if (job.stop) return; const it = next(job); if (it === undefined && !job.opening) return; if (!it) { await new Promise((r) => { setTimeout(r, 50); }); continue; }
    const k = keyOf(it); const who = whoOf(it).toLowerCase(); const local = k && !k.domain ? k.name : ''; const stop = stopOf(job, it, k);
    if (stop) { if (stop.kind === 'tripped') job.tripped.add(who); put(job, it, 'skipped', stop); if (it.hold) rest(job, it, 'skipped', sizeOf(it.hold) - 1, '같은 까닭으로 보내지도 저장하지도 않았습니다'); continue; }
    if (k) job.busy.set(k.key, (job.busy.get(k.key) || 0) + 1); const many = it.hold?.scope === 'many'; if (many) job.opening += 1; const sent = it.target ? { ref: it.target.ref, importId: it.target.importId, since: it.target.at } : { since: it.hold.createdAt };
    try {
      const r = it.hold ? await _deps.releaseHold(it.hold.id, { by: ctx.by }) : await _deps.testRef({ ref: sent.ref, by: ctx.by, live: () => !newer(job, sent.ref) }); const kind = r.kind || r.code || '';
      if (it.hold && r.saved) { try { ctx.onRelease({ hold: it.hold, approved: r.approved || 0, rows: r.rows || 0, server: r.server || '', ok: r.ok, code: r.ok ? '' : kind, verified: !!r.verified, inheritLost: r.inheritLost || 0, note: String(r.note || '').slice(0, 100) }); } catch { /* 감사 실패가 시험을 멈추지 않는다 */ } }
      if (it.hold ? r.verified : r.ok) { notePass(k); if (local) job.names.delete(local); else if (k) job.miss.get(k.name)?.delete(k.realm); }
      if (r.ok && many && r.proofKept) put(job, it, 'held', { kind: 'unread', server: r.server, note: r.note, reason: `로그인은 통했지만 그 사이 대상을 읽지 못해 저장하지 않았습니다 — ${r.keptWhy || '대상을 읽지 못했습니다'}. 대기에 남아 있습니다` });
      else if (r.ok && many && r.verified && !r.proved) put(job, it, 'skipped', { kind: 'changed', server: r.server, note: r.note, reason: '로그인하는 사이 그 대상의 주소나 계정(허용 기능 포함)이 바뀌어 그 대상에는 넣지 않았습니다(확인된 계정은 나머지 대상에 저장했습니다)' });
      else if (r.ok) { put(job, it, it.hold && !r.verified ? 'unverified' : 'ok', r); drop(sent.ref, sent.importId); }
      else if (REJECTED.has(kind)) {
        refuse(job, k, sent.since); if (local) job.names.set(local, (job.names.get(local) || 0) + 1); if (stopOf(job, it, k)?.kind === 'tripped') job.tripped.add(who);
        put(job, it, 'rejected', r); job.rejects.push({ ref: sent.ref || `${it.place} · ${it.name}`, who: whoOf(it) }); drop(sent.ref, sent.importId);
      } else if (it.hold) { if (r.refused) refuse(job, k, sent.since); else if (r.passwordSent) refuse(job, k, sent.since, false); if (many && r.code === 'moved') _gone.add(it.hold.id); put(job, it, kind === 'hold-gone' || r.code === 'not-found' ? 'skipped' : 'held', r.code === 'not-found' ? { kind: 'hold-gone', reason: '이 대기를 지웠거나 새로 가져왔습니다 — 보내지 않았습니다' } : r); }
      else if (kind === SLIPPED.code) put(job, it, 'skipped', newer(job, sent.ref) ? { ...r, reason: NEWER } : r);   // 그 사이 그 대상이 바뀌어 보내지 않았다 — 새 값은 목록이나 대기에 따로 있다
      else if (r.later) put(job, it, 'unverified', { kind: 'later', reason: '지금 vCenter 에 닿지 않아 확인하지 못했습니다 — 닿으면 다시 시험할 수 있습니다' });   // 목록에 남긴다
      else { if (r.passwordSent) refuse(job, k, sent.since, false); put(job, it, ELSEWHERE.has(kind) ? 'edge' : 'failed', { ...r, reason: r.reason || kind }); if (ELSEWHERE.has(kind) || GONE.has(kind)) drop(sent.ref, sent.importId); }
      if (many) spread(job, it, r);
    } catch (e) { console.warn(`[키볼트] 가져온 계정의 접속 시험 실패: ${code(e)}`); put(job, it, 'failed', { kind: 'error', reason: '시험하지 못했습니다(서버 기록 확인)' }); if (many) rest(job, it, 'failed', sizeOf(it.hold) - 1, '먼저 붙어 볼 대상을 시험하지 못했습니다'); } finally { if (many) job.opening -= 1; if (k) { const n = job.busy.get(k.key) - 1; if (n > 0) job.busy.set(k.key, n); else job.busy.delete(k.key); } }
  }
}
/** 해 본 대상은 목록에서 뺀다 — 확인된 것도 거부된 것도 다시 보내지 않는다. 닿지 않은 것은 남는다. **보낼 때의 가져오기 번호**가 같을 때만(시험하는 사이 새로 가져온 값은 아직 해 보지 않은 것이다). */
function drop(ref, importId) { const l = lastImport(); if (!ref || !l) return; const i = l.targets.findIndex((x) => x.ref === ref && x.importId === importId); if (i >= 0) l.targets.splice(i, 1); }
