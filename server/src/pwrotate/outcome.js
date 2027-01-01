/**
 * pwrotate/outcome.js — 통로가 돌려준 결과의 **확정**(순수 · v3.141). 정제(sanitize.js) 다음 · 원장과 대상 행에 적기 전의 한 곳이다.
 * 로컬 실행 · 새 엣지 · 옛 판본 엣지의 결과가 모두 여기를 지난다(러너 `runChunk`).
 *
 * 왜 한 곳인가: 판정이 엔진 · 러너 · 원장 반영에 흩어져 있어
 *  ① 앞뒤가 맞지 않는 회신(‘변경됨’ 인데 계정 목록이 비었거나 그 계정은 실패 · ‘닿지 못함’ 인데 보낸 계정이 있음)을 그대로 적었고(재현 `pwrotateHunt3123d`),
 *  ② ‘아직 다 넣어 보지 못함’ · ‘답을 받지 못함’ 이 ‘바꿀 수 없음(제외)’ 으로 굳었다(재현 `pwrotateHunt3123c`).
 *
 * 되돌리면 안 되는 규칙
 *  · **주장이 계정 목록으로 뒷받침되지 않으면 ‘결과 모름’**(`sent` · 사유 `result-conflict`)이다 — ‘변경됨’ 으로도 ‘미변경’ 으로도 적지 않는다. 원장의 ‘보냄’ 표시를 하나도 거두지 않고
 *    (`keepSent`) 검증이 확정하게 한다. 고쳐서 믿지 않는다(어느 쪽이 맞는지 여기서는 알 수 없다).
 *  · 이 회차가 새 값을 만들지 않은 계정의 결과는 버린다(엣지가 시키지 않은 계정을 ‘검증됨’ 으로 올리지 못한다). 사전 점검의 로그인 계정도 **우리가 넣으라고 보낸 계정**일 때만 바꿀 계정이다.
 *  · 검증의 대상 상태는 **물어본 계정의 로그인 결과에서 다시 계산**한다 — 회신의 상태 글자를 믿지 않는다. 답이 없는 계정이 있으면 ‘검증 대기’ 다.
 *  · 승격 여부를 확인하지 못한 것(`unknown-escalation`)과 root 후보를 상한까지만 넣은 것(`su-budget`)은 ‘제외’ 가 아니다 — 둘 다 다시 점검할 수 있어야 한다.
 *    점검 결과를 읽지 못한 서버(`NOT_READ`)도 같다 — 사전 점검이든 변경 단계든 ‘닿지 못함’ 쪽(미변경 · 다시 점검하거나 다시 대기로 돌릴 수 있다)이다.
 */
import { verifyState, accountKey, SETTLED_SKIP } from './classify.js';

const NOTHING_SENT = new Set(['unreachable', 'mismatch', 'excluded']);
/** '바꿀 수 없음(제외)' 이 아니라 **읽지 못한 것**의 사유 — 제외로 굳히면 ‘점검 안 한 서버 점검’ 에도 ‘다시 대기로’ 에도 들지 않는다. */
const NOT_READ = new Set(['internal', 'unknown-dc', 'unknown-admin', 'unknown-local']);
const list = (v) => (Array.isArray(v) ? v : []);

/** 결과를 믿을 수 없다 — 보냄 표시를 그대로 두고 검증에 맡긴다. */
const conflict = (res) => ({ ...res, state: 'sent', reason: 'result-conflict', survey: null, accounts: [], sentAccounts: [], keepSent: true });

/**
 * ‘로그인되나 root 가 될 수 없음’(`excluded/no-escalation`)을 실제로 넣어 본 것과 견준다. 옛 판본 엣지의 엔진은 아래 둘도 그렇게 답한다.
 *  · su 의 답을 판정하지 못해 남은 root 후보를 넣지 못했다 → ‘확인하지 못함’(닿지 못함 쪽 — 미변경 · 다시 점검)
 *  · 넣은 root 후보는 전부 거부됐는데 시도 상한에 걸려 **넣지 못한 후보가 남았다** → ‘후보 불일치 · 상한’(시도 창이 지나면 이어서 넣는다)
 *  · 변경 단계라 **점검 때 맞던 root 값만** 넣었는데 거부됐다 → ‘후보 불일치 · 점검 뒤 바뀜’(다시 점검하면 남은 후보를 넣는다)
 * 엔진이 스스로 확실하다고 밝힌 답(`survey.escSure` — sudo · su 를 쓸 수 없는 서버)은 첫째에 해당하지 않는다.
 * 'sudo 가 입력을 기록하는 서버'(`sudo-log-input`)도 su 로는 바꿀 수 있다 — 준비한 root 후보를 다 넣었는데 상한 때문에 남은 것이 있으면 둘째와 같다. su 를 막아 둔 서버(`su-blocked`)는 후보와 무관하다.
 * @param {{rootTries?:Array, _rootBudgetHit?:boolean, _rootLeft?:boolean}} input 보낸 입력 @param {object} res 정제된 결과
 */
export function refineEscalation(input, res) {
  const logged = res?.reason === 'sudo-log-input';
  if (res?.state !== 'excluded' || (res.reason !== 'no-escalation' && !logged)) return res;
  const left = list(res.attempts).filter((a) => a.account === 'su:root').length < list(input?.rootTries).length;   // 준비한 후보를 다 넣지 않았다
  const unsure = left && res.survey?.escSure !== true;
  const more = input?._rootBudgetHit === true ? 'su-budget' : input?._rootLeft === true ? 'su-changed' : '';
  if (!unsure && (!more || (logged && left))) return res;
  const survey = res.survey ? { ...res.survey, escalation: null, cls: 'unknown' } : res.survey;
  return { ...res, state: unsure ? 'unreachable' : 'mismatch', reason: unsure ? 'unknown-escalation' : more, survey };
}

/**
 * ‘이 계정으로 로그인됐다’ 는 답은 **보낸 조합에 있던 계정**일 때만 믿는다(v3.141 반증 D-6 재현 u07: 회신이 지어낸 이름으로 새 값이 만들어지고, 그 이름이 로그인 계정으로 적혔다). 하나라도 지어낸 점검은 통째로 읽지 못한 것이다.
 *   보낸 조합이 없는 통로는 견줄 것이 없다(ESXi 는 vCenter 의 역할만 본다).
 */
function askedLogin(input, login) {
  const k = (a) => accountKey(input?.family, a); const asked = list(input?.tries).map((t) => k(t?.account));
  return !asked.length || asked.includes(k(login));
}
/** 이 회차가 이 서버에서 바꾸기로 한 계정인가 — 사전 점검의 ‘바꿀 계정’ 을 회차의 선택으로 거른다(엣지가 넣은 다른 계정에 새 값을 만들지 않는다). */
function wantedAccounts(input, accounts, login) {
  const fam = input?.family; const k = (a) => accountKey(fam, a);
  const want = input?.want || {};
  const ok = new Set(list(want.extra).map(k));
  if (fam === 'linux' && want.root) ok.add('root');
  if (fam === 'device' || want.login !== false) ok.add(k(login));
  return accounts.filter((a) => ok.has(k(a)));
}

/**
 * 사전 점검 결과의 확정(순수).
 *  · 바꿀 계정은 회차가 고른 계정만. 하나도 남지 않은 ‘통과’ 는 통과가 아니다 — 이유를 아는 만큼만 적는다(끈 선택이면 ‘바꿀 계정 없음’ · 아니면 ‘내부 오류 — 닿지 못함’ 쪽: 다시 점검하면 된다).
 * @param {object} input 보낸 입력(want · family · rootTries) @param {object} res 정제된 결과
 */
export function settlePrecheck(input, res) {
  const r = refineEscalation(input, res);
  if (r.state !== 'pending') return r.state === 'excluded' && NOT_READ.has(r.reason) ? { ...r, state: 'unreachable' } : r;   // 옛 판본 엣지는 읽지 못한 것도 '제외' 로 답한다
  if (!askedLogin(input, r.survey?.account)) return { ...r, state: 'unreachable', reason: 'precheck-conflict', survey: null };
  const listed = list(r.survey?.accounts);
  const accounts = wantedAccounts(input, listed, r.survey?.account);
  if (accounts.length) return accounts.length === listed.length ? r : { ...r, survey: { ...r.survey, accounts } };
  const dropped = listed.length > 0;   // 점검은 됐는데 회차가 고르지 않은 계정뿐이다(예: ‘로그인에 쓴 계정도 바꾼다’ 를 끔 — 옛 판본 엣지는 그 선택을 모른다)
  return { ...r, state: dropped ? 'excluded' : 'unreachable', reason: dropped ? 'nothing-to-change' : 'internal', survey: r.survey ? { ...r.survey, accounts: [] } : r.survey };
}

/**
 * 변경 결과의 확정(순수). 상태마다 계정 목록이 그 주장을 받치는지 본다 — 엔진(engine.js runTarget)이 낼 수 있는 꼴만 통과한다.
 *  · 결과에 아예 나오지 않은 예정 계정은 **남은 계정**이다(엔진은 보낸 계정을 빠뜨리지 않는다 — 점검 뒤 로그인 계정이 달라져 바꿀 계정에서 빠진 경우). 그 계정이 있으면 ‘변경됨’ 이 아니라 ‘일부만 바뀜’ 이다.
 *    나머지 계정이 주장을 받치지 못하면 위의 ‘결과 모름’ 이 먼저다.
 * @param {{plan?:Record<string,string>, rootTries?:Array}} input 보낸 입력 — plan 의 이름이 이 회차가 새 값을 만든 계정이다
 * @param {object} res 정제된 결과
 */
export function settleChange(input, res) {
  const plan = new Set(Object.keys(input?.plan || {}));
  const r = refineEscalation(input, res);
  const by = new Map(); let twice = false;
  for (const a of list(r.accounts)) {
    if (!plan.has(a.account)) continue;                       // 시키지 않은 계정 — 버린다
    if (by.has(a.account)) { if (by.get(a.account).state !== a.state) twice = true; } else by.set(a.account, a);
  }
  const accounts = [...by.values()];
  const sentAccounts = [...new Set(list(r.sentAccounts).filter((a) => plan.has(a)))];
  const touched = accounts.filter((a) => a.state !== 'pending');
  const has = (s) => touched.some((a) => a.state === s);
  const only = (...ok) => touched.every((a) => ok.includes(a.state));
  const out = { ...r, accounts, sentAccounts };
  if (twice) return conflict(r);

  if (r.state === 'sent') return only('changed') ? { ...out, keepSent: sentAccounts.length === 0 } : conflict(r);   // 보낸 계정을 밝히지 않은 ‘결과 모름’ 은 표시를 거두지 않는다
  if (sentAccounts.length) return conflict(r);                                                                     // 결과가 정해졌다면서 ‘보냈는데 모르는 계정’ 이 있다
  if (NOTHING_SENT.has(r.state)) return touched.length ? conflict(r) : { ...out, state: r.state === 'excluded' && NOT_READ.has(r.reason) ? 'unreachable' : r.state, accounts: [] };
  if (r.state === 'failed' && !touched.length) return { ...out, accounts: [] };                                    // 예정 값을 읽지 못함 등 — 보내기 전에 끝났다

  // 답이 없는 예정 계정 — ‘건너뜀’(survey.skippedAccounts)으로 설명됐고 그 사유가 확정이면 끝난 것이고, 나머지는 남은 계정이다
  const skipped = new Map(list(r.survey?.skippedAccounts).map((x) => [x.account, x.why]));
  const left = accounts.some((a) => a.state === 'pending') || [...plan].some((a) => !by.has(a) && !SETTLED_SKIP.has(skipped.get(a)));
  const partial = { ...out, state: 'failed', reason: 'partial-left' };
  if (r.state === 'changed') {
    if (!touched.length || !only('changed') || accounts.some((a) => a.state === 'pending')) return conflict(r);
    return left ? partial : out;
  }
  if (r.state === 'check' && !has('check')) return only('changed') && touched.length && left ? partial : conflict(r);   // v3.93 이전 엣지: 시한에 걸려 일부만 바뀐 서버를 ‘확인 필요’ 로 답했다
  if (r.state === 'failed') return has('failed') ? (only('changed', 'failed') ? out : conflict(r)) : (only('changed') && left ? out : conflict(r));
  if (!has(r.state)) return conflict(r);                                                                          // check · reverted · verify-pending — 그 상태의 계정이 있어야 한다
  if (r.state !== 'reverted' && has('reverted')) return conflict(r);
  if (r.state === 'verify-pending' && has('check')) return conflict(r);
  return out;
}

/**
 * 검증 결과의 확정(순수) — 물어본 계정의 로그인 결과만 본다.
 * @param {{verify?:Array<{account:string}>}} input 보낸 입력(경유가 막혀 보내지 않은 계정은 부르는 쪽이 뒤에 붙인다)
 * @param {object} res 정제된 결과
 */
export function settleVerify(input, res) {
  const asked = [...new Set(list(input?.verify).map((v) => v.account))];
  const got = new Map(list(res.accounts).map((a) => [a.account, a]));
  // 판정에 쓰지 않는 칸도 잃지 않는다: noAuth(인증에 넣지 않은 답) · hashDiffer(해시 대조가 다르다고 답함 — 기다리는 까닭의 갈래) · loginNo(이 프로세스가 확인한 로그인의 번호 — 앞선 거부 기록이 지난 일인지 가른다)
  const keep = (g) => ({ ...(g.noAuth === true ? { noAuth: true } : {}), ...(g.hashDiffer === true ? { hashDiffer: true } : {}), ...(g.loginNo > 0 ? { loginNo: g.loginNo } : {}) });
  const accounts = asked.filter((a) => got.has(a)).map((a) => { const g = got.get(a); return { account: a, login: g.login, state: verifyState(g.login), ...keep(g) }; });
  const state = accounts.some((a) => a.state === 'check') ? 'check' : accounts.length === asked.length && accounts.every((a) => a.state === 'changed') && asked.length ? 'changed' : 'verify-pending';
  return { ...res, state, accounts };
}
