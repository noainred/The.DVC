/**
 * sshaccess/accountTrust.js — 공통 계정의 **거부 하나를 어떻게 볼 것인가**(2026-12-23 사용자 결정 — ‘다른 서버 한 대로 한 번 더 확인한 뒤에 전체를 멈춤’).
 *
 * 왜: 서버마다 비밀번호를 난수로 바꾸는 정책에서는 한 서버만 공통 비밀번호를 받지 않는 일이 보통이다. 예전 규칙(거부 한 번이면 그 계정을 쓰는 서버 전부 정지)은 포탈 밖에서 비밀번호를 바꾼 서버 한 대로 법인 전체의 수집을 세웠다.
 * 규칙 — 거부를 보면 **그 자리에서** 확인한다(judgeRefusal):
 *  · 같은 비밀번호로 최근 24시간 안에 로그인된 다른 서버 한 대에 한 번 로그인해 본다. 통하면 거부한 서버만 멈추고(state.accountRefused) 나머지는 계속 수집한다. 또 거부되거나 비밀번호를 보낸 뒤 답이 없으면 계정 전체를 멈춘다.
 *    그래서 정말 틀린 비밀번호는 1번이 아니라 2번까지 나간다(중앙과 엣지는 따로 센다 · 이미 나가 있던 동시 접속은 그만큼 더).
 *  · 비밀번호를 보냈는데 답을 받지 못한 로그인(sent)은 거부였을 수 있다 — 거부 · 확인과 **합쳐서** 센다. 성공 없이 셋(SENT_STOP_TOTAL — 답 모름만 쌓일 때와 같은 끝)에 이르면 멈춘다: 답 모름 하나 뒤의 거부는 한 번 확인하고, 둘 뒤의 거부는 바로 멈춘다.
 *    답 모름이 하나라도 있으면 바로 멈추던 판은 아픈 서버를 사람이 눌러 본 뒤 서버 하나의 거부로 전체를 세웠다(반증 KR1-1 · 2). **확인이 비밀번호를 보내는 것은 한 대뿐이다** — 물어본 서버가 답이 없으면 다른 서버로 넘어가지 않고 멈춘다(로그인이 오래 걸리던 서버는 뒤로 민다 · KR1-3).
 *  · 확인할 서버가 없거나(새 비밀번호 · 재시작 직후 — 통한 기록은 메모리에만 있다) 세 대까지 물어도 닿지 않으면 예전 그대로 계정을 멈춘다. 닿지 않은 서버에는 비밀번호가 나가지 않는다.
 *    주소가 바뀐 서버 · 거부한 장비와 주소가 같은 등록 · 정비 창(수집 중단) 안의 서버로는 가지 않고, 통한 뒤에 닿지 않은 적이 있는 서버는 뒤로 민다. 셋째는 차례의 가운데에서 고른다(이웃한 서버들이 함께 꺼졌을 때 · KR1-7).
 *  · 확인하는 동안 그 계정으로 가는 접속은 문(accountGate)에서 기다린다(confirmOf). 거부한 서버로 가는 접속은 그 거부의 판정이 끝날 때까지 기다린다(judgingOf).
 *  · 답을 주지 않은 서버는 30분 쉰다(hungAt — 폴러가 본 것도 사람이 누른 것도 · 여럿이 함께 나가는 동안에는 두 번 이어 그럴 때 — noteSent). 쉬지 않으면 그 서버가 다음 주기의 첫 접속이 되어, 다른 서버의 성공이 셈을 지우기 전에 셋이 찬다(K-R2-1).
 *  · 거부한 서버는 그 비밀번호 판 동안 다시 시도하지 않는다. 푸는 것은 사람뿐이다(그 서버로 로그인이 통함 · ‘다시 시도’).
 *  처음 판은 ‘다음에 수집되는 서버가 확인해 주기를’ 기다렸다(확인 대기). 대기가 주기 사이로 길게 열려 있어 늦게 온 결과 · 사람이 다시 누른 것 · 긴 주기와 뒤섞였다(반증 G1-1 · 4 · 5 · 6 · R2-1 · R3-1 …) — **기다리는 상태를 다시 만들지 말 것.**
 * 늦게 온 결과: 로그인을 보내기 직전에 번호(loginStart)를 받고, 거부에도 번호를 매긴다. **거부보다 먼저 시작한 성공은 그 뒤의 형편을 말해 주지 않는다** — 거부 기록을 지우지도, 정지를 풀 근거가 되지도 않는다(noteOk). 번호가 없는 성공도 같다.
 * 옛 판: 포탈에서 비밀번호를 바꾼 뒤에 돌아온 옛 비밀번호의 거부 · ‘답 모름’ 은 기록하지 않는다 — 기록 칸은 계정마다 하나라 새 판의 정지 · 거부를 덮었다(G1-3 · 10 · H1-3). 문은 옛 판을 보내지도 않는다(isCurrent).
 * 부르는 곳: accountGate(폴러 · 읽기 코어 · 집중 모니터링) · outcome.noteCredOutcome(문을 지나지 않는, 사람이 누른 로그인).
 */
import { accountStopFor, setAccountStop, accountResumeEpoch, accountRefusedAt, setAccountRefused, clearAccountRefused, serverIdOf, addrOf } from './state.js';
import { splitOfAccount, resolveOsAuth, leftAccount, authSides, accountSides } from '../bmusage/onboard/refs.js';
import { noteKeyUse, accountUseFingerprint } from './usage.js';
import { accountById, accountSecretVersion, loginNameOf } from '../bmusage/onboard/keyStore.js';
import { bmServerRawOf, registryLoadError } from '../bmstor/registry.js';
import { nextLoopTurn } from '../util/timeSlice.js';
import { askable, confirmLogin, maintNow } from './loginOnce.js';
import { SERVER_SENT_HOLD_MS } from './credGate.js';   // 쉬는 시간의 정의는 하나(이 서버만의 비밀번호도 같다)

export const CONFIRM_KEEP_MS = 24 * 3_600_000;
/** 확인하러 가 보는 서버 수의 끝 — 닿지 않으면(비밀번호가 나가지 않았다) 다음 서버로 간다. 닿기까지는 대마다 HELLO_MS(loginOnce)까지만 기다린다(평소 오래 걸리던 서버는 그만큼 더) — 그동안 그 계정의 접속이 수집 자리를 쥐고 기다린다(K-R2-3). */
export const CONFIRM_TRIES = 3;
const LOOK_SLICE_MS = 10;   // 확인할 서버를 찾는 한 토막 — 등록부 조회는 서버 수에 비례한다(1,000대면 한 대에 약 0.07ms). 대수로 끊지 않는다: 일괄 변경 직후에는 최근에 통한 서버가 거의 다 나뉘어 있다(H1-1)
/** 그 비밀번호 판으로 **성공을 보지 못한 채** 나간 수의 끝 — 답을 못 받은 로그인 · 거부 · 확인 로그인을 합친다(서버 · 주기 · 기능 무관). 이르면 계정을 멈춘다. */
export const SENT_STOP_TOTAL = 3;
const SENT_KEEP_MS = 6 * 3_600_000;
export { SERVER_SENT_HOLD_MS };
const VERSIONS_KEPT = 3;   // 비밀번호를 바꾼 직후에는 옛 판으로 나갔던 접속의 결과가 섞여 돌아온다
// 정지 기록을 쓰지 못했을 때(디스크 오류 · 상한)만 쓰는 메모리 정지 — 1시간. 쓰기가 성공하면 상태 파일이 진실이다(정지 풀기는 그쪽에서).
//   2회차 반증 H1: 만료된 항목이 남아 있으면 다음 거부 때 다시 걸지 않아 1시간 뒤 N대 모두에 틀린 비밀번호가 갔다 — 만료를 함께 본다(memStopped).
//   2회차 Q4: 사람이 ‘정지 풀기’ · ‘한 대로 다시 확인’ 을 하면(state.accountResumeEpoch 가 바뀜) 메모리 정지도 풀린다.
const MEM_STOP_MS = 3_600_000;
let clock = () => Date.now();
let seq = 0;
/** 계정 → Map(판 → { ok: Map(서버 → { at: 마지막으로 통한 시각, via: 그때의 통로, addr: 그때의 접속처, n: 그 로그인의 번호, miss: 그 뒤에 닿지 않았다, took: 로그인까지 걸린 시간(ms) }), refused: Map(서버 → 거부를 본 번호), late: Map(서버 → 거부된 로그인을 **보낸** 번호 가운데 가장 큰 것 · 모르면 거부를 본 번호 — refused 와 함께 생기고 함께 없어진다), last: 마지막 거부 · 정지의 번호, shut: 지난 일로 버린 거부를 본 번호(동시 수집의 빠른 길만 닫는다), okLast: 가장 늦게 시작해 통한 로그인의 번호, sent: { starts: 답을 못 받은 로그인의 번호들, at, epoch }, hung: Map(서버 → { n, at, seen: 그 답 없음을 본 번호, epoch, rest: 쉬는가 } — 답을 주지 않은 서버 · 통하거나 거부하면 지운다), mem, confirm, judging: Map(서버 → 판정이 끝나면 풀리는 약속), valued: Map(서버 → 일괄 변경이 이 비밀번호로 맞추고 확인한 로그인의 번호) }) — 최근에 본 판이 뒤 */
const book = new Map();

const SLOW_MS = 7_500;     // 이보다 오래 걸려 통한 서버는 확인할 서버의 뒤로 — 로그인 시한(15초)에 가까운 서버로 물으면 답을 못 받아 전체가 멈춘다. 그런 서버로 물을 때는 닿기까지도 더 기다린다(loginOnce.helloFor). 로그인된 순간을 알리지 않는 곳에서는 수집이 오래 걸린 서버도 든다
const began = new Map();   // 번호 → 시작한 시각(걸린 시간을 재는 데만 · 최근 것만)
const loggedAt = new WeakMap();   // 접속에 쓴 서버 객체 → 로그인된 시각
/** 로그인된 순간을 적는다(수집기의 onLoggedIn) — 걸린 시간은 로그인까지로 잰다. bm-usage 는 로그인한 뒤 10초쯤 더 재므로, 끝난 때로 재면 모든 서버가 느린 서버가 되어 가르지 못한다. */
export const noteLogin = (srv) => { if (srv && typeof srv === 'object') loggedAt.set(srv, clock()); };
/** 로그인까지 걸린 시간(ms). 로그인된 순간을 모르면 끝난 때까지다. */
const tookMs = (srv, started) => { const t0 = began.get(started); if (t0 == null) return 0; const at = loggedAt.get(srv); return (at >= t0 ? at : clock()) - t0; };
/** 로그인을 **보내기 직전에** 받는다 — 결과를 알릴 때 돌려준다. */
export const loginStart = () => { seq += 1; began.set(seq, clock()); if (began.size > 4_000) began.delete(began.keys().next().value); return seq; };
function rec(id, v) {
  let vs = book.get(id); if (!vs) book.set(id, vs = new Map());
  const r = vs.get(v) || { ok: new Map(), refused: new Map(), late: new Map(), last: 0, shut: 0, okLast: 0, sent: null, hung: new Map(), mem: null, confirm: null, judging: new Map(), valued: new Map() };
  vs.delete(v); vs.set(v, r);
  // 지금 판과 판정이 도는 판은 버리지 않는다 — 버리면 문이 확인 중인 것을 못 보고 헛돈다(H1-11)
  if (vs.size > VERSIONS_KEPT) for (const [k, x] of vs) { if (vs.size <= VERSIONS_KEPT) break; if (k !== v && !x.confirm && !x.judging.size && !isCurrent(id, k)) vs.delete(k); }
  return r;
}
const nameOf = (s) => String(s?.name || s?.host || '').slice(0, 128);
const fresh = (at) => { const age = clock() - at; return age >= 0 && age < CONFIRM_KEEP_MS; };   // 시계가 뒤로 갔으면 모름 — 확인할 서버로 치지 않는다

/** 지금 저장된 비밀번호의 판인가. 계정을 모르면(지움 · 저장소를 못 읽음) 지금 판으로 본다 — 기록하고 멈추는 쪽이다. */
export function isCurrent(id, v) { const now = accountSecretVersion(accountById(id)); return !now || String(now) === String(v); }

/** 이 서버만의 비밀번호 줄이 있고, 그 값이 아직 공통 비밀번호와 같은가(일괄 변경이 바꾸기 전에 둔 줄 · 바꾸지 못하고 끝난 줄). 비교는 여기서만 한다. 결과를 말하는 곳은 설정 소유자의 서버 표 하나다(service.js heldByAccount) — 그 밖의 응답에는 싣지 않는다. */
export function lineIsShared(s, id) { const p = splitOfAccount(s, id); return !!p?.password && !p.issue && p.password === accountById(id)?.password; }
/** 수집이 지금 이 공통 비밀번호를 이 서버에 보내는가(어느 통로로든 — ways 로 좁힌다: [false] = SSH 만 · 거부 기록과 정지는 보지 않는다) — 이 서버만의 비밀번호가 있어도 그 값이 아직 공통 비밀번호와 같으면 그렇다(refs.splitAuth 가 같은 규칙으로 멈춘다). */
export function sendsShared(s, id, ways = [false, true]) {
  if (!s || s.enabled === false || String(s.agent || '').trim()) return false;
  return authSides(s).some((shared) => ways.some((winrm) => { const a = resolveOsAuth(s, { feature: 'conn-test', peek: true, winrm, shared, ignoreAccountStop: true, ignoreRefused: true });
    return a.authKind === 'password' && (a.accountId === id ? a.secretVersion != null : a.splitOf === id && lineIsShared(s, id)); }));
}
/** 차례에서 하나를 꺼낸다 — 맨 뒤, far 면 닿을 만한 서버들의 가운데(모두 닿지 않던 서버면 전체의 가운데). */
const take = (r, list, far) => { if (!far) return list.pop(); const from = Math.max(0, list.findIndex((z) => !r.ok.get(z)?.miss)); return list.splice(from + ((list.length - from) >> 1), 1)[0]; };
/**
 * 확인해 줄 서버 — 같은 판으로 24시간 안에 통했고(가장 늦게 **시작한** 것부터 — 끝난 순서로 고르면 늘 가장 느린 서버로 간다 · 오래 걸린 서버 · 그 뒤에 닿지 않은 서버는 뒤로) 지금도 같은 주소 · 같은 통로로 이 비밀번호를 보낸다. 등록부를 못 읽으면 모름 — 없는 것으로 본다(바로 멈춘다).
 * @param {{seen:Set<string>, addrs:Set<string>, rest:null|((sid:string)=>boolean), list:string[], late:Set<string>}} look  확인 하나의 고르기 — seen = 이미 본 서버(여기서 채운다) · addrs = 거부한 · 물어본 장비의 접속처(같은 장비가 두 번 등록돼 있으면 거기에 다시 묻는 셈이다) ·
 *   late = 닿지 않는 것으로 드러나 한 번 뒤로 미룬 서버 · rest = 정비 창 안인가 · list = 아직 안 본 서버의 차례(뒤에서부터 · 확인 하나에 한 번만 줄 세운다 — 볼 때마다 다시 세우던 판은 정비 창이 1,000대를 덮으면 0.47초를 막았다 · KR1-4)
 * @param {boolean} [far]  차례의 가운데에서 고른다 — 닿을 만한 서버들(miss 가 아닌 것) 안에서. 차례의 앞쪽은 전부터 닿지 않는 서버라, 그것이 절반을 넘으면 통하는 서버를 두고 꺼진 서버로 간다
 * @returns {[string, string]|'more'|null} [서버, 통로] · 'more' = 오래 봤다(한 박자 쉬고 이어서 다시 부른다)
 */
function confirmerOf(id, v, r, look, far = false) {
  if (registryLoadError()) return null;
  const t0 = performance.now(); let n = 0;
  for (;;) {
    if (!look.list.length) {
      const left = []; for (const [sid, x] of r.ok) if (!fresh(x.at)) r.ok.delete(sid); else if (!look.seen.has(sid)) left.push([sid, x.miss ? 0 : x.took > SLOW_MS ? 1 : 2, x.n]);
      if (!left.length) return null;
      look.list = left.sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([sid]) => sid);
    }
    if (n > 0 && performance.now() - t0 > LOOK_SLICE_MS) return 'more';
    n += 1; const sid = take(r, look.list, far); const x = r.ok.get(sid); if (!x || look.seen.has(sid)) continue;   // 차례를 세운 뒤에 이 서버도 거부했다
    if (x.miss && !look.late.has(sid)) { look.late.add(sid); look.list.unshift(sid); continue; }   // 차례를 세운 뒤에 닿지 않는 것으로 드러났다(나가 있던 다른 접속이 알렸다) — 다시 세우지 않고 맨 뒤로 한 번만 미룬다
    look.seen.add(sid); if (look.rest?.(sid)) continue; const s = bmServerRawOf(sid);
    if (!s || addrOf(s) !== x.addr || leftAccount({ id: sid, credAccountId: id, anySide: true })) { r.ok.delete(sid); continue; }   // 옛 근거다 — 다음 거부 때 다시 보지 않게 버린다
    if (!look.addrs.has(x.addr) && askable(sid, id, v, x.via)) return [sid, x.via];
  }
}

/** 이 판이 멈춰 있는가 — 상태 파일 · 파일에 쓰지 못한 정지(메모리). 못 읽으면 { unreadable }. */
export function stopOf(id, v) {
  const st = accountStopFor(id, v); if (st) return st;
  const r = book.get(id)?.get(v); if (!r?.mem) return null;
  if (clock() - r.mem.at >= MEM_STOP_MS || r.mem.epoch !== accountResumeEpoch(id)) { r.mem = null; return null; }
  return { at: r.mem.at, memory: true };   // 시계가 뒤로 가면 정지를 유지한다(안전한 쪽)
}
/** 확인하는 로그인이 도는 중이면 그 약속(끝나면 풀린다 — 결과는 정지 · 거부 기록에 있다). */
export const confirmOf = (id, v) => book.get(id)?.get(v)?.confirm?.promise || null;
/** 이 서버의 거부를 판정하는 중이면 그 약속 — 확인이 하나 끝나고 다음 확인이 시작되기 전의 틈에, 방금 거부한 서버로 같은 비밀번호가 다시 나가지 않게(H1-8). */
export const judgingOf = (id, v, sid) => book.get(id)?.get(v)?.judging.get(sid) || null;

/**
 * 로그인이 통했다. via — 붙은 통로('ssh'|'winrm'): 확인하러 갈 때 같은 통로로 간다(WinRM 은 비밀번호가 맞아도 권한이 없으면 같은 거부를 준다).
 * @returns {{counted:boolean, latest:boolean, open:boolean}} counted = 이 서버가 지금 이 비밀번호를 받는다는 근거다(그 서버의 거부보다 늦게 시작했다 — 거부 기록을 지웠다) ·
 *   latest = 어느 서버의 거부 · 정지보다도 늦게 시작했다: 정지를 풀 근거가 된다 · open = 그리고 확인하는 중도 아니다: 동시 수집을 열어도 된다
 */
export function noteOk(srv, id, v, started = 0, via = 'ssh') {
  const r = rec(id, v); const sid = serverIdOf(srv);
  if (!(started > (r.refused.get(sid) || 0))) return { counted: false, latest: false, open: false };
  unrefuse(r, sid); r.ok.delete(sid); if (!((r.hung.get(sid)?.n || 0) > started)) r.ok.set(sid, { at: clock(), via: via === 'winrm' ? 'winrm' : 'ssh', addr: addrOf(srv), n: started, miss: false, took: tookMs(srv, started) });   // 더 늦게 시작한 로그인이 답을 받지 못했으면 근거로 두지 않는다(그 서버로는 확인하러 가지 않는다)
  r.okLast = Math.max(r.okLast, started);
  if (r.sent) { r.sent.starts = r.sent.starts.filter((x) => x > started); if (!r.sent.starts.length) r.sent = null; }
  if (started > (r.hung.get(sid)?.n || 0)) r.hung.delete(sid);
  const was = accountRefusedAt(id, v, srv); if (was && !was.unreadable) clearAccountRefused(id, { sids: [sid], version: v, accountName: String(srv?.credAccountName || accountById(id)?.name || ''), why: `${nameOf(srv).slice(0, 80)} 에서 로그인됨` });
  const latest = started > r.last; return { counted: true, latest, open: latest && started > r.shut && !r.confirm };
}
/** 이 서버가 이 비밀번호로 마지막에 통한 시각(모르면 0). */
export const okAt = (id, v, sid) => book.get(id)?.get(v)?.ok.get(sid)?.at || 0;
/** 이 서버가 이 비밀번호를 받는다고 본 가장 늦은 로그인의 번호(같은 접속처 · 같은 통로의 성공 · 일괄 변경의 확인) — 그보다 먼저 나간 로그인의 거부는 지난 일이다. */
const passedNo = (r, srv, via) => { const sid = serverIdOf(srv); const ok = r.ok.get(sid); return Math.max(r.valued.get(sid) || 0, ok && ok.addr === addrOf(srv) && ok.via === (via === 'winrm' ? 'winrm' : 'ssh') ? ok.n : 0); };
/** 이 서버가 거부했다(아직 판정 전). */
function putRefused(r, sid, started) { r.ok.delete(sid); r.last = loginStart(); r.refused.set(sid, r.last); r.late.set(sid, Math.max(started > 0 ? started : r.last, r.late.get(sid) || 0)); r.hung.delete(sid); }
/** 이 서버의 거부를 거둔다 — 판정하는 중이던 거부도 적히지 않는다(runConfirm 이 r.refused 를 다시 본다). */
function unrefuse(r, sid) { r.refused.delete(sid); r.late.delete(sid); }
/** 이 서버만의 비밀번호로 통했는데 그 값이 공통 비밀번호와 같다 — 공통 비밀번호를 거부했던 기록도 지운다(남겨 두면 방금 통한 서버의 수집이 계속 막힌다). */
export function noteLineOk(srv, id, started = 0) {
  const s = bmServerRawOf(serverIdOf(srv)); const v = accountSecretVersion(accountById(id));
  if (!s || !v || !lineIsShared(s, id) || !(started > (rec(id, String(v)).refused.get(serverIdOf(s)) || 0))) return false;
  return (clearAccountRefused(id, { sids: [serverIdOf(s)], version: v, accountName: accountById(id).name, why: `${nameOf(s).slice(0, 80)} 에서 로그인됨` }).cleared || 0) > 0;
}

/**
 * 일괄 비밀번호 변경이 이 서버의 비밀번호를 바꾸고 그 값으로 로그인되는 것을 확인했다 — 그 값이 이 서버가 쓰는 공통 비밀번호면 그보다 **앞선** 로그인의 거부는 바꾸기 전의 일이다: 기록을 지우고, 아직 판정하는 중이거나 뒤늦게 돌아올 거부도 적히지 않게 한다(judgeRefusal — 남겨 두면 방금 맞춘 서버의 수집이 사람이 다시 누를 때까지 막힌다 — 재현).
 *   통한 근거(noteOk)로는 세지 않는다: VM 통로로 확인한 서버일 수 있어, 그 서버로 SSH 확인을 보내면 거부돼 계정이 멈출 수 있다. 계정 정지도 답 모름의 셈도 건드리지 않는다. 지운 뒤에는 그 서버에 한 번 나가고, 또 거부하면 같은 규칙으로 간다.
 *   수집을 껐거나 법인을 멈춘 서버도 지운다 — 다시 켰을 때 옛 거부로 막히지 않게(지우는 것만으로는 아무것도 나가지 않는다).
 *   전용 계정을 일부 기능에만 쓰는 서버는 물려받은 쪽이 그 공통 계정이다 — 전용 쪽만 보던 판은 되맞춘 서버의 거부 기록을 남겨 그 서버의 수집이 계속 멈췄다(재현).
 * @param {string} account 확인한 계정 이름(같은 값을 쓰는 다른 계정의 확인이 아니어야 한다) @param {number} started 확인하는 로그인을 보내기 직전에 받은 번호(loginStart) — 그 뒤의 거부는 남긴다
 */
export function noteValueOk(srv, account, value, started) {
  const s = srv ? bmServerRawOf(serverIdOf(srv)) : null; if (!s || !(started > 0)) return false;
  const id = accountSides(s).map((x) => x.ef.accountId).find(Boolean); return !!id && valueOkOf(s, id, account, value, started);   // 공통 계정은 한 쪽에만 있다(전용 계정은 이 서버의 비밀번호 · 키 — 공통 계정을 직접 고르면 ownFeatures 가 없다)
}
function valueOkOf(s, id, account, value, started) {
  const acc = accountById(id); const low = (x) => String(x || '').trim().toLowerCase();
  if (!acc?.password || acc.password !== value || low(lineIsShared(s, id) ? s.split.login : loginNameOf(acc)) !== low(account)) return false;
  const v = String(accountSecretVersion(acc)); const sid = serverIdOf(s); const r = rec(id, v); const n = r.refused.has(sid);
  r.valued.set(sid, Math.max(started, r.valued.get(sid) || 0)); if (started < (r.late.get(sid) || 0)) return false;   // **보낸** 번호로 견준다 — 거부를 본 때로 견주던 판은 맞추기 전에 나간 로그인의 거부가 확인과 이 호출 사이에 돌아오면 남겼다(묶음은 열 대가 끝나야 부른다 — 재현)
  unrefuse(r, sid); if (!(accountRefusedAt(id, v, s)?.at > 0)) return n;
  return (clearAccountRefused(id, { sids: [sid], version: v, accountName: acc.name, why: `${nameOf(s).slice(0, 80)} 에서 일괄 변경이 이 비밀번호를 확인함` }).cleared || 0) > 0;
}

/** 그 로그인이 마지막 거부(지난 일로 버린 것도) · 정지보다 늦게 시작했는가 — 문의 빠른 길(탐침 없이 동시에)은 이 성공으로만 열려 있다. 거부를 문이 아니라 사람이 누른 로그인이 봤어도 닫힌다. */
export const isLatest = (id, v, started) => { const r = book.get(id)?.get(v); return started > Math.max(r?.last || 0, r?.shut || 0); };
/** 이 서버에 이번에는 닿지 않았다(비밀번호는 나가지 않았다) — 확인하러 갈 차례를 뒤로 민다. 통했던 통로로 닿지 않은 것만 본다. */
export function noteMiss(srv, id, v, via = 'ssh') { const x = book.get(id)?.get(v)?.ok.get(serverIdOf(srv)); if (x && x.via === (via === 'winrm' ? 'winrm' : 'ssh')) x.miss = true; }
/** 이 서버가 지금 이 비밀번호를 받는지 모르게 됐다(보냈는데 답이 없었다) — 이 서버로는 확인하러 가지 않는다. */
export function dropOk(srv, id, v) { book.get(id)?.get(v)?.ok.delete(serverIdOf(srv)); }
/**
 * 비밀번호를 보냈는데 답을 받지 못했다(그 서버로는 확인하러 가지 않는다). 옛 비밀번호의 것 · 그보다 늦게 시작한 로그인이 이미 통한 것은 세지 않는다 — 시한이 끝나야 돌아오므로, 돌아온 때로 세면 그 주기의 성공이 모두 앞선 것이 된다.
 * @param {{rest?:boolean, count?:boolean}} o  rest — 이 서버를 30분 쉬게 한다(hungAt). 동시 수집의 빠른 길(false)에서는 한 번으로 쉬지 않는다(한 번의 멈춤에 여럿이 함께 답을 못 받는다) —
 *   그 서버가 통하지 않은 채 **또** 답이 없으면 쉰다(8E-1 재현: 정상 서버가 먼저 통하면 답 없는 서버에는 주기마다 같은 비밀번호가 갔다). 앞의 답 없음을 알기 전에 나간 것(다른 폴러와 함께)은 한 번으로 본다 ·
 *   count — 계정 합에 센다(빠른 길은 창마다 한 번 — accountGate)
 * @returns {number} 성공 없이 이어진 수(서버 · 주기 무관)
 */
export function noteSent(srv, id, v, started = 0, { rest = true, count = true } = {}) {
  if (!isCurrent(id, v)) { dropOk(srv, id, v); return 0; }
  const r = rec(id, v); const n = started || loginStart(); if ((r.ok.get(serverIdOf(srv))?.n || 0) > n) return sentCount(id, r);   // 그 뒤에 시작한 로그인이 이 서버에 이미 통했다 — 늦게 돌아온 옛 답이다(쉬게 하지도, 근거를 버리지도 않는다)
  const sid = serverIdOf(srv); const was = r.hung.get(sid);
  dropOk(srv, id, v); r.hung.set(sid, { n, at: clock(), seen: loginStart(), epoch: accountResumeEpoch(id), rest: rest || (!!was && (was.rest || n > was.seen)) }); if (!count || r.okLast > n) return sentCount(id, r);
  r.sent = { starts: [...(sentCount(id, r) ? r.sent.starts : []), n], at: clock(), epoch: accountResumeEpoch(id) }; return r.sent.starts.length;
}
/** 이 서버가 답을 주지 않아 쉬는 중인가 — 비밀번호 판과 정지 풀기 세대에 묶인다(새 비밀번호를 넣거나 사람이 풀면 다시 붙는다). */
export function hungAt(id, v, sid) {
  const m = book.get(id)?.get(v)?.hung.get(sid); if (!m?.rest) return false; const age = clock() - m.at;
  return age >= 0 && age < SERVER_SENT_HOLD_MS && m.epoch === accountResumeEpoch(id);   // 쉰 뒤에도 적어 둔다 — 통하지 않은 채 또 답이 없으면 바로 다시 쉰다
}
/** 사람이 다시 시도하게 했다 — 그 서버들의 쉼을 푼다(다음 수집이 바로 붙는다). */
export const wake = (id, v, sids) => { const r = book.get(id)?.get(v); for (const sid of sids) r?.hung.delete(sid); };
/** 사람이 누른 로그인이 답을 받지 못해 이 서버의 수집이 쉬는가 — 그 말을 붙이는 곳들이 쓴다(계정이 멈춰 있으면 정지가 먼저다). */
export const restingAt = (srv) => { const id = srv?.credAccountId; if (!id || srv.keyFingerprint || srv.credVersion == null) return false; const v = String(srv.credVersion); return hungAt(id, v, serverIdOf(srv)) && !stopOf(id, v); };
/** 이 계정에 성공 없이 이어진 답 모름의 수(말할 때 — ‘지금 몇 번째’). */
export const sentSoFar = (id, v) => { const r = book.get(id)?.get(String(v)); return r ? sentCount(id, r) : 0; };
function sentCount(id, r) {
  const m = r.sent; if (!m) return 0; const age = clock() - m.at;
  return m.epoch === accountResumeEpoch(id) && age >= 0 && age < SENT_KEEP_MS ? m.starts.length : 0;
}

/**
 * 계정을 멈춘다(이 비밀번호 판 동안 — 새 비밀번호를 넣거나 사람이 풀 때까지). 통한 기록은 남긴다: 사람이 푼 뒤 한 서버가 거부하면 다시 확인할 수 있어야 한다(도메인 컨트롤러 장애 뒤).
 * @param {{server:string, first?:string, feature?:string, cause?:''|'timeout', none?:''|'none'|'unreached'|'sent', accountName?:string}} o  first = 먼저 거부한 서버(server 는 확인하러 간 서버) · none = 확인하지 못한 까닭
 *   옛 비밀번호의 일이면 적지 않는다 — 정지 칸은 계정마다 하나라, 적으면 새 비밀번호의 정지를 지운다(H1-3).
 */
export function stopAccount(id, v, o) {
  if (!isCurrent(id, v)) return { verdict: 'old' };
  const r = rec(id, v); r.sent = null; r.last = loginStart(); const st = stopOf(id, v);
  // 3회차 L2(재현): 상태 파일을 못 읽는 순간({ unreadable })은 ‘이미 정지’ 가 아니다 — 쓰기도 실패하니 메모리 정지를 건다(다시 읽히면 같은 틀린 비밀번호가 한 번 더 갔다)
  if (st && !st.unreadable) return { verdict: 'stop', stopped: true };   // 동시에 나간 접속의 거부가 겹쳐도 정지는 한 번
  const w = setAccountStop(id, { accountName: accountById(id)?.name || '', ...o, version: v }); if (!w?.ok) r.mem = { at: clock(), epoch: accountResumeEpoch(id) };
  return { verdict: 'stop', stopped: !!w?.ok };
}

/**
 * 로그인이 거부됐다 — 이 서버만의 일로 둘 것인가, 계정을 멈출 것인가. **정하고 기록까지 한다.** 확인할 서버가 없으면 첫 await 전에 끝난다(기다리지 않는 호출부에도 정지가 바로 선다).
 * @returns {Promise<{verdict:'here'|'stop'|'old', stopped?:boolean, by?:string}>} here = 이 서버만 멈췄다(by = 같은 비밀번호로 통한 서버 — 이미 멈춰 있던 서버를 사람이 다시 눌러 봤으면 없다) ·
 *   old = 지난 일이다(옛 비밀번호의 거부 · 일괄 변경이 이 비밀번호로 맞추기 전에 나간 로그인 · 더 늦게 나간 로그인이 그 서버에 이미 통했다) — 기록하지 않는다
 * @param {{started?:number, via?:''|'ssh'|'winrm', feature?:string, accountName?:string, unsent?:boolean}} o unsent — 비밀번호를 보내지 않은 거부다(loginMark.wasPwUnsent): 그 비밀번호의 판정이 아니므로 다른 서버로 확인하지도 계정을 멈추지도 않고 이 서버만 멈춘다(7E-2) · via — 거부된 통로: 다른 통로로 통한 것은 이 거부를 지난 일로 만들지 않는다(WinRM 은 비밀번호가 맞아도 권한이 없으면 같은 거부를 준다)
 */
export function judgeRefusal(srv, id, v, o = {}) {
  if (!isCurrent(id, v)) return Promise.resolve({ verdict: 'old' });
  const r = rec(id, v); const sid = serverIdOf(srv);
  // sshd 는 거부를 늦게 답한다 — 일괄 변경이 이 비밀번호로 맞추기 전에 나간 로그인(noteValueOk)이거나, 더 늦게 나간 로그인이 같은 접속처 · 같은 통로로 이미 통했으면 지난 일이다(noteSent 도 같은 규칙이다)
  //   적지는 않되 빠른 길은 닫는다: 번호의 앞뒤가 판정의 앞뒤와 늘 같지는 않다(느린 접속 · 자리를 기다린 접속) — 비밀번호가 막 바뀐 뒤의 첫 거부였으면 다음 수집이 동시 수만큼 한꺼번에 나갔다(재현 2번 → 10번). 다음 접속 하나가 먼저 나가 알아낸다.
  if (o.started > 0 && o.started < passedNo(r, srv, o.via)) { r.shut = loginStart(); return Promise.resolve({ verdict: 'old' }); }
  putRefused(r, sid, o.started);
  const p = judge(srv, id, v, r, o); const clear = () => { if (r.judging.get(sid) === done) r.judging.delete(sid); };
  const done = p.then(clear, clear); r.judging.set(sid, done); return p;
}
/** 거부 하나에 확인 하나를 더 보내면 끝을 넘는가 — 그러면 확인하지 않고 멈춘다. */
const spent = (id, r) => sentCount(id, r) + 2 > SENT_STOP_TOTAL;
async function judge(srv, id, v, r, { started = 0, feature = '', unsent = false }) {
  const base = { server: nameOf(srv), feature, ...(srv?.credAccountName ? { accountName: String(srv.credAccountName) } : {}) };
  const known = () => { const st = stopOf(id, v); return st ? stopAccount(id, v, base) : accountRefusedAt(id, v, srv)?.at > 0 ? { verdict: 'here' } : null; };   // 상태 파일을 못 읽으면 묻지도 않고 멈춘다(메모리)
  let k = known(); if (k) return k;
  if (unsent) return setAccountRefused(id, [srv], { version: v, feature, accountName: base.accountName || accountById(id)?.name || '' }).ok ? { verdict: 'here' } : stopAccount(id, v, base);   // 적지 못하면 아래와 같다(그 서버를 주기마다 다시 두드리게 된다)
  // 확인하는 로그인보다 먼저 나갔던 접속의 거부 — 그 확인이 이것에도 답한다. 그 뒤에 나간 것(문을 지나지 않는, 사람이 누른 로그인)은 확인이 끝난 다음 새로 묻는다.
  const mine = async (c) => { const x = await c.promise; return x.verdict === 'here' && !accountRefusedAt(id, v, srv)?.at ? { verdict: 'old' } : x; };   // 확인하는 사이 이 서버로 다시 로그인됐으면 적히지 않았다 — ‘이 서버만 멈췄다’ 고 말하지 않는다
  while (r.confirm) { const c = r.confirm; if (started > 0 && started < c.started) { c.servers.push(srv); return mine(c); } await c.promise; k = known(); if (k) return k; }
  if (!isCurrent(id, v)) return { verdict: 'old' };
  const c = { started: loginStart(), servers: [srv], promise: null }; r.confirm = c;
  c.promise = runConfirm(id, v, r, c, base).catch((e) => { console.warn(`[ssh-access] 거부를 다른 서버로 확인하지 못했습니다 — 계정을 멈춥니다: ${String(e?.message || e).slice(0, 160)}`); return stopAccount(id, v, base); });
  return mine(c);
}
async function runConfirm(id, v, r, c, base) {
  let tried = 0; let missed = false; const asked = new Set(); let look = { seen: new Set(c.servers.map(serverIdOf)), addrs: null, rest: null, list: [], late: new Set() };
  try {
    for (;;) {
      if (!isCurrent(id, v) || !c.servers.some((b) => r.refused.has(serverIdOf(b)))) return { verdict: 'old' };   // 묻는 사이 비밀번호를 새로 넣었다(이 판은 끝났다) · 거부한 서버가 모두 다시 통했다(noteOk · noteValueOk) — 더 물을 것도 멈출 까닭도 없다. 아래에서 빠져나가 멈출 때까지 await 가 없다
      look.addrs = new Set([...c.servers.map(addrOf), ...asked]); const q = tried < CONFIRM_TRIES && !spent(id, r) ? confirmerOf(id, v, r, look, tried === CONFIRM_TRIES - 1) : null; if (!q) break;
      if (q === 'more') { await nextLoopTurn(); continue; }
      const [sid, via] = q; if (!look.rest) { look.rest = await _maint(); look.list = []; look.seen.delete(sid); continue; }   // 정비 창은 물을 서버가 있을 때만 읽는다(없으면 여기까지 await 없이 멈춘다). 읽는 사이 그 서버도 거부했을 수 있어 다시 고른다(KR1-5) — 고른 뒤 보낼 때까지 await 가 없어야 한다
      const s = bmServerRawOf(sid); const started = loginStart(); let x;
      try { x = await _ask(sid, id, v, via, { took: r.ok.get(sid)?.took || 0 }); } catch { x = { ok: false }; }
      if (!isCurrent(id, v)) return { verdict: 'old' };
      if (x.kind === 'not-askable') continue;   // 고른 뒤 바뀌었다 — 붙지 않았다
      asked.add(addrOf(s)); tried += 1; noteCheck(s, id, x);
      if (x.ok || x.loggedIn || started < passedNo(r, s, via)) {   // 묻는 사이 더 늦게 나간 로그인이 그 서버에 통했거나 일괄 변경이 이 비밀번호로 맞췄으면, 이 거부는 지난 일이고 비밀번호는 맞다(judgeRefusal 과 같은 규칙)
        if (x.ok || x.loggedIn) noteOk({ ...s, credAccountName: base.accountName }, id, v, started, via);
        else { const o = r.ok.get(sid); if (o && o.n < started) o.miss = true; }   // 맞춘 것만으로는 이 통로로 통한다는 근거가 아니다(VM 통로로 확인한 서버면 SSH 는 계속 거부한다) — 다시 통할 때까지 확인하러 갈 차례를 맨 뒤로 민다(지우면 다른 후보가 없을 때 계정이 멈춘다)
        // 여기서 아래 finally 까지 await 가 없다 — 이 확인에 묻어 온 거부를 빠뜨리지 않게. 방금 통한 서버의 앞선 거부 · 확인하는 사이 다시 통한 서버(noteOk 가 r.refused 에서 뺐다)는 적지 않는다(지금은 받는다).
        const bad = c.servers.filter((b) => serverIdOf(b) !== sid && r.refused.has(serverIdOf(b)));
        const w = !bad.length ? { ok: true } : setAccountRefused(id, bad, { version: v, feature: base.feature, accountName: base.accountName || accountById(id)?.name || '', by: nameOf(s) });
        if (!w.ok) return stopAccount(id, v, base);   // 적지 못하면 다음 주기에 같은 비밀번호가 다시 나간다
        return stopOf(id, v) ? { verdict: 'stop', stopped: true } : { verdict: 'here', by: nameOf(s) };   // 확인하는 사이 다른 까닭으로 멈췄다(답을 못 받은 로그인이 쌓임) — 멈추지 않았다고 말하지 않는다
      }
      if ((x.kind !== 'auth-rejected' || x.pwState === 'unsent') && !x.passwordSent) { noteMiss(s, id, v, via); missed = true; continue; }   // 비밀번호를 보내지 않은 거부도 답이 아니다(그 서버의 수집이 다음에 스스로 본다)
      if (leftAccount({ id: sid, credAccountId: id, anySide: true })) continue;   // 묻는 사이 그 서버의 비밀번호만 바뀌었으면(일괄 변경) 답이 아니다. 그 밖의 바뀜(수집을 끔 · 정지)은 받은 답을 바꾸지 않는다
      // 묻는 사이 처음 거부한 서버가 모두 다시 통했다 — 그 거부는 지난 일이고 남은 것은 물어본 서버의 일이다. 답이 없으면 그 서버만 쉬고, 거부면 **같은 확인 안에서** 그 서버의 거부를 다른 서버로 확인한다(방금 통한 서버가 답해 준다).
      //   확인을 끝내고 새로 판정하게 하던 판은 그 사이에 문에서 기다리던 접속이 같은 비밀번호로 먼저 나갔다(재현). 한 번 더 갈 때마다 거부했던 서버가 새로 통해야 하므로 끝이 있다.
      if (!c.servers.some((b) => serverIdOf(b) !== sid && r.refused.has(serverIdOf(b)))) {
        if (x.kind !== 'auth-rejected') {
          if (noteSent(s, id, v, started) >= SENT_STOP_TOTAL) return stopAccount(id, v, { ...base, server: nameOf(s), cause: 'timeout' });
          if (!r.refused.has(sid)) return { verdict: 'old' };   // 이 서버의 다른 로그인이 이미 거부로 돌아와 이 확인을 기다리면 거부로 친다
        }
        putRefused(r, sid, started); c.servers = [s]; c.started = r.last; base = { ...base, server: nameOf(s) }; tried = 0; look = { ...look, seen: new Set([sid]), list: [], late: new Set() }; continue;
      }
      r.ok.delete(sid); return stopAccount(id, v, { ...base, server: nameOf(s), first: base.server, ...(x.kind !== 'auth-rejected' ? { cause: 'timeout' } : {}) });   // 답이 없으면 거부였을 수 있다 — 비밀번호를 또 보내지 않는다
    }
    return stopAccount(id, v, { ...base, none: spent(id, r) ? 'sent' : missed ? 'unreached' : 'none' });
  } finally { r.confirm = null; }
}
/** 확인하는 로그인도 계정의 사용 기록에 남긴다(사람이 누르지 않은 연결 시험). 비밀번호를 보내지 못했으면 적지 않는다. */
function noteCheck(s, id, x) {
  if (!s) return; const ok = !!(x.ok || x.loggedIn);
  noteKeyUse({ fingerprint: accountUseFingerprint(id), keyName: accountById(id)?.name || '', server: nameOf(s), corp: String(s.vcenterId || ''), feature: 'conn-test', ok, code: ok ? 'ok' : x.kind || 'fail', trigger: 'confirm' });
}
let _ask = confirmLogin; let _maint = maintNow;
/** @param {{now?:Function, ask?:(sid:string, id:string, v:string, via:string)=>Promise<{ok:boolean, kind?:string, passwordSent?:boolean, loggedIn?:boolean}>}} o  ask 가 없으면 진짜로 로그인한다 */
export function _resetAccountTrustForTest({ now = null, ask = null, maint = null } = {}) { book.clear(); seq = 0; clock = typeof now === 'function' ? now : () => Date.now(); _ask = ask || confirmLogin; _maint = maint || maintNow; }
