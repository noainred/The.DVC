/**
 * pwrotate/policyView.js — **정책 준수 현황**: 서버마다 이 포탈이 무작위(난수) 비밀번호로 바꾼 기록이 있는가 · 얼마나 지났는가(2026-12-23 사용자 ‘모든 서버에 난수화된 비밀번호를 사용하게 됐어’).
 *
 *  · 읽기 전용 — 서버에 접속하지 않고 비밀번호를 만들거나 바꾸지 않는다(자동 변경 없음). 응답에 값 · 지문이 없다.
 *  · 재료는 원장이다: **이 포탈이 바꾸고 새 값으로 로그인까지 확인한 기록**만 ‘난수 적용됨’ 이다. 기록이 없는 서버를 ‘난수가 아니다’ 로 단정하지 않는다 — 문구는 ‘변경 기록 없음’ 이다
 *    (다른 도구 · LAPS · 손으로 바꾼 서버일 수 있다).
 *  · 결과를 모르는 서버(보냄 · 확인 필요) · 바꾼 값이 뒤에 거부된 서버(ledger_stale)는 앞서 난수로 바꿨어도 ‘적용됨’ 에 넣지 않고 따로 센다. 같은 표의 다른 까닭은 거부가 아니다(v3.141):
 *    ‘다른 등록에서 바뀜’(elsewhere)은 그 나중 기록대로 보고(markElsewhere), ‘다른 서버의 값’(other-server)은 등록이 가리키는 곳이 바뀐 것이다(address). 까닭을 보지 않던 때는 난수로 두 번 바꾼 서버가 ‘바꾼 값이 거부됨’ 이었다(재현).
 *  · 한 서버에 계정이 여럿이면 **가장 나쁜 계정**이 그 서버의 상태다(계정별 상태도 함께 준다). 원장에 없는 계정은 이 포탈이 모른다 — 화면이 그렇게 말한다.
 *    예정만 세운 계정도 센다(있는 줄 아는 계정이 난수가 아니다 — 빼면 거짓 준수다). 빼는 것은 둘뿐이고 까닭과 함께 보인다: **그 뒤의 사전 점검이 ‘그런 계정이 없다’ 고 읽은** 계정 · 회차가 **로그인에만 쓰고 바꾸지 않은** 계정(ledger.LOGIN_ONLY).
 *  · 원장은 ‘이 번호의 항목에 넣었다’ 만 안다. 등록 주소가 그 뒤 다른 서버로 바뀌었거나(물리 서버 · 추가 대상 · iDRAC — VM 의 주소는 바뀔 수 있어 뺀다) 수집기가 그 값을 거부당해 멈췄으면(iDRAC) 적용됨이라 하지 않는다(까닭 = why · whyText).
 *  · 같은 서버의 두 줄(VM · 등록된 물리 서버 · 같은 주소로 두 번 등록된 줄 — 태그나 법인이 다르다고 적힌 iDRAC 줄(dupClash)은 같은 장비라고 하지 않는다)은 **계정마다 합쳐** 같은 답을 낸다(mergeTwin). 어느 줄이 같은 서버인지는 회차용 짝(`r.twin`)과 따로 본다(policyPairs) —
 *    회차용 짝은 두 통로가 다 열려 있을 때만 있어, Tools 가 멈추거나 VM 이 꺼지는 순간 난수로 바꾼 서버가 ‘변경 기록 없음’ 이 되고 다시 바꾼 서버의 옛 기록이 ‘적용됨’ 이 됐다(재현).
 *  · 세지 못한 것을 함께 말한다 — 수집하지 못한 법인 · 읽지 못한 서버 등록부(gaps) · 마지막으로 받은 목록으로 센 법인 · 엣지에만 등록된 iDRAC(edgeOnly). 빠진 채로 ‘100%’ 라고 하지 않는다.
 *  · 바꾼 방식은 `ledger.how`(`<변경 시각>|<방식>`)에 둔다. 변경 시각이 맞지 않으면(이 칸을 모르는 판이 바꿨거나 업그레이드 전 줄) 믿지 않고 이력의 회차에서 다시 찾아 적는다.
 *  · 이 화면이 적어 두는 것(처음 본 때 · 방식 · 주소)은 다음 조회를 위한 것이다 — 적지 못해도 화면은 만든다(모르는 것은 0 이 아니라 null).
 *  · 집계 함수를 한 문장에 둘 쓰거나 `GROUP BY + MAX(ts)` 로 ‘가장 최근’ 을 찾지 않는다(perf-db) — 최신 이력은 (key, account, ts) 색인으로 한 줄씩.
 */
import { pwDb, jparse } from './db.js';
import { loadTargets, KIND_LABEL, normHost } from './targets.js';
import { idracAddr } from './seats.js';
import { knownExec } from './storeEntry.js';
import { twinView } from './ops.js';
import { loadSettings } from './settings.js';
import { noChannelTextOf, csvRow } from './views.js';
import { CSV_BOM } from '../util/csv.js';
import { howMark, howOf, addrMark, addrOf, LOGIN_ONLY } from './ledger.js';
import { maybeIn, kinship } from './records.js';
import { DOUBTED } from './stale.js';
import { METHODS } from './policy.js';
import { createYielder } from '../util/timeSlice.js';
import { idracFacts, fillRotateMarks, IDRAC_WHY } from './idracLink.js';

const DAY = 86_400_000;
/** 나쁜 것부터 — 서버의 상태는 계정 가운데 가장 앞의 것. */
export const POLICY_ORDER = Object.freeze(['unknown', 'rejected', 'none', 'other', 'old', 'ok']);
export const POLICY_LABEL = Object.freeze({
  ok: '난수 적용됨', old: '난수지만 오래됨', other: '다른 방식으로 바꿈', none: '변경 기록 없음', unknown: '결과 확인 필요', rejected: '바꾼 값이 거부됨', blocked: '바꿀 통로 없음',
});
const METHOD_TEXT = Object.freeze({ random: '무작위', derive: '씨앗 파생', compose: '규칙 조합', single: '단일 비밀번호' });
export const methodText = (m) => METHOD_TEXT[m] || '방식 모름';

/** 계정 하나의 상태(순수). l = 원장 줄 { phase, changedAt, method, stale, why } · maxDays 0 = 나이를 보지 않는다. */
export function accountStatus(l, { maxDays = 0, at = Date.now() } = {}) {
  if (l.phase === 'sent' || l.phase === 'check') return 'unknown';
  if (l.changedAt == null) return 'none';                       // 예정 값만 있거나, 사람이 넣은 값으로 바뀐 계정(원장의 현재 값이 이 포탈이 바꾼 값이 아니다)
  if (l.stale || l.why === 'auth-stop') return 'rejected';
  if (l.why === 'address' || l.why === 'other-value') return 'unknown';
  if (l.method !== 'random') return 'other';
  return maxDays > 0 && at - l.changedAt > maxDays * DAY ? 'old' : 'ok';
}
const worst = (list) => POLICY_ORDER.find((k) => list.includes(k)) || 'none';
const WHY_TEXT = Object.freeze({
  // ‘재검증’ 을 권하지 않는다: 재검증은 회차가 적어 둔 **그때의 주소**로 접속하고 원장의 주소를 고치지 않는다 — 풀리는 길은 다시 바꾸는 것(또는 등록을 되돌리는 것)이다.
  // 표시는 **계정마다** 붙는다 — 그 계정을 바꾸면 지워진다. ‘이 서버의’ 라고 말하던 판은 root 만 바꾸는 회차를 안내대로 다시 돌려도 로그인 계정의 표시가 그대로였다(재현 F-4). 서버 줄의 까닭으로도 나가므로(note) ‘이 계정’ 이라 하지 않는다.
  address: '비밀번호를 바꾼 뒤 등록된 주소나 포트가 바뀌었습니다(iDRAC 은 서비스 태그가 바뀐 것도 같습니다) — 바꾼 서버와 지금 등록된 서버가 같은지 확인하세요. 표시된 계정의 비밀번호를 다시 바꾸면 이 표시가 사라집니다',
  'later-line': '난수로 바꾼 뒤 같은 주소의 다른 등록(지웠거나 주소를 고친 줄)으로 난수가 아닌 비밀번호를 넣었거나, 보내고 결과를 확인하지 못한 기록이 있습니다 — 지금 비밀번호가 난수인지 확인하세요. 표시된 계정의 비밀번호를 다시 바꾸면 이 표시가 사라집니다',
  'lost-line': '이 포탈이 적어 둔 것과 다른 비밀번호가 이 서버에서 확인됐지만 그 값을 넣은 기록을 찾지 못했습니다 — 지금 비밀번호가 난수인지 확인하세요. 표시된 계정의 비밀번호를 다시 바꾸면 이 표시가 사라집니다(로그인에만 쓰는 회차는 그 계정을 바꾸지 않습니다)',   // 까닭 코드는 later-line(적힌 값이 지금 값이 아니다)
  'maybe-changed': '이 서버와 같은 서버일 수 있는 다른 등록(전에 같은 서버였거나 지금 주소가 같은 등록)으로 난수가 아닌 비밀번호를 넣었거나, 보내고 결과를 확인하지 못한 기록이 있습니다 — 지금 비밀번호가 난수인지 확인하세요. 표시된 계정의 비밀번호를 다시 바꾸면 이 표시가 사라집니다',
  'account-missing': '가장 최근 사전 점검에서 이 서버에 없는 계정으로 읽혔습니다 — 서버의 상태를 정할 때 세지 않습니다',
  'login-only': '로그인에만 쓰고 이 포탈이 바꾸지 않은 계정입니다 — 서버의 상태를 정할 때 세지 않습니다',
  ...IDRAC_WHY,
});

/** 원장 줄 → 화면의 계정 줄(순수 · 값 없음). why = 까닭 코드(할 말이 있을 때만) · gone = 셈에서 뺀 계정(결과를 모르는 계정은 빼지 않는다). */
function accountRow(l, o) {
  const status = accountStatus(l, o); const gone = !!(l.gone || l.login) && status !== 'unknown'; const why = gone ? (l.gone ? 'account-missing' : 'login-only') : l.stale || l.phase === 'sent' || l.phase === 'check' ? '' : l.why || '';
  return { account: l.account, status, method: l.changedAt == null ? '' : l.method || '', changedAt: l.changedAt ?? null, ...(l.sentAt == null ? {} : { sentAt: l.sentAt }), ...(why ? { why, whyText: WHY_TEXT[why] || '' } : {}), ...(gone ? { gone: true } : {}) };
}

/**
 * 대상 한 대의 상태(순수). accounts 는 원장 줄 목록(없으면 빈 배열). 통로가 없고 바꾼 기록도 없으면 ‘바꿀 통로 없음’ — 기록이 있으면 그 기록대로(지금 꺼져 있을 뿐이다).
 */
export function judgeTarget(accounts, { channel = '', maxDays = 0, at = Date.now() } = {}) { return settle(accounts.map((l) => accountRow(l, { maxDays, at })), channel); }
function settle(list, channel) {
  const count = list.filter((x) => !x.gone); const status = count.length ? worst(count.map((x) => x.status)) : 'none';
  return { status: status === 'none' && channel === 'none' ? 'blocked' : status, accounts: list };
}

/* ── 같은 서버의 다른 줄 ─────────────────────────────────────────────────── */

/** 결과를 모르는 기록(보냄 · 확인 필요)인가 — 주소가 바뀐 기록(address)은 ‘다른 서버의 것일 수 있다’ 이지 보낸 결과를 모르는 것이 아니다. */
const pending = (x) => x.status === 'unknown' && !['address', 'later-line', 'maybe-changed'].includes(x.why);
/** 결과를 모르는 기록(p)이 보낸 **뒤에** 다른 줄이 바꾸고 로그인까지 확인했다(c) — 그 변경이 답이다. 때를 보지 않던 판은 등록 줄로 다시 바꿔 확인까지 끝난 서버를 옛 회차가 계속 ‘결과 확인 필요’ 로 붙들었다(재현). */
const settled = (p, c) => p.sentAt != null && !pending(c) && c.changedAt != null && c.changedAt > p.sentAt;
/** 로그인에만 쓴 줄인가 — 이 줄은 그 계정을 바꾸는 일에 대해 할 말이 없다. */
const idle = (x) => x.why === 'login-only';
/**
 * 같은 계정의 두 기록 가운데 b 가 지금 답인가 — 결과를 모르는 쪽이 먼저다(그 뒤에 확인된 변경이 있으면 그것). 아니면 **나중에 바꾼 쪽**이 지금 서버의 비밀번호다(같은 때면 a).
 *  그보다 앞서, 로그인에만 쓴 줄은 그렇지 않은 줄에 진다: 바꾸려다 못 바꾼 줄은 바꾼 때가 없어 이기지 못했고, 한 서버의 두 줄이 ‘난수 적용됨’ 과 ‘변경 기록 없음’ 으로 갈렸다(6B-3 재현).
 */
const beats = (b, a) => (idle(a) !== idle(b) ? idle(a) : pending(a) ? settled(a, b) : pending(b) ? !settled(b, a) : (b.changedAt ?? -1) > (a.changedAt ?? -1));
/** 계정 이름의 열쇠 — Windows 는 대소문자를 가리지 않는데 원장은 적은 글자 그대로라, 표기만 다르게 두 번 바꾸면 줄이 둘 생기고 옛 줄이 서버의 상태를 정했다(재현). Linux 는 글자 그대로. */
const nameKey = (family, account) => (family === 'windows' ? String(account).toLowerCase() : account);
/** 한 대상 안에서 같은 계정의 줄을 하나로(순수 · Windows 만). 원장의 열쇠는 바꾸지 않는다 — 시도 기록 · 같은 작전에서 끝난 계정 판정이 그 열쇠를 쓴다. */
export function foldNames(list, family) {
  if (family !== 'windows' || list.length < 2) return list;
  const out = new Map(); for (const x of list) { const k = nameKey(family, x.account); const o = out.get(k); if (!o || beats(x, o)) out.set(k, x); }
  return [...out.values()];
}

/**
 * 같은 서버의 두 줄을 계정마다 합친다(순수). 한 줄로만 다시 바꾸면 다른 줄에는 옛 기록이 남아 한 서버가 ‘적용됨’ 과 ‘거부됨’ 으로 갈렸다.
 *  같은 계정이 두 줄에 있으면 위 `beats` — 먼저 바꾼 값이 거부된 것은 나중 변경의 당연한 결과라 앞세우지 않는다(나중에 바꾼 값이 거부됐으면 그 줄이 뽑혀 ‘거부됨’ 이 된다).
 *  주소가 바뀐 기록(address)은 다른 서버의 것이다 — 상대 줄의 그런 기록은 쓰지 않고, 상대 줄에 기록이 있으면 자기 줄의 것도 버린다.
 * @returns {{accounts: object[], used: boolean}} used = 상대 줄의 기록이 하나라도 쓰였다
 */
export function mergeTwin(mine, theirs, family = '') {
  const other = (theirs || []).filter((x) => x.why !== 'address'); if (!other.length) return { accounts: mine, used: false };
  const out = new Map(); for (const x of mine) if (x.why !== 'address') out.set(nameKey(family, x.account), [x, false]);
  for (const x of other) { const k = nameKey(family, x.account); const o = out.get(k)?.[0]; if (!o || beats(x, o)) out.set(k, [x, true]); }
  const list = [...out.values()]; return { accounts: list.map(([x]) => x), used: list.some(([, t]) => t) };
}

const differ = (a, b) => !!a.corp && !!b.corp && a.corp !== b.corp;
/** 확실하지 않은 짝인가(순수) — 법인이 다르거나, Linux 등록 줄의 SSH 포트가 22 가 아니다(까닭은 `policyPairs`). 이런 짝에게서는 나쁜 답만 받는다 — 목록의 짝(`policyPairs`)도 원장의 짝(`markElsewhere`)도 이것 하나로 본다. */
const loose = (a, b) => differ(a, b) || [a, b].some((r) => srcOf(r.key) !== 'vm' && r.family === 'linux' && Number(r.port) > 0 && Number(r.port) !== 22);
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** ‘마지막으로 본 때’ 는 하루에 한 번만 적는다(10분 틱이라 조금 밀린다) — 이만큼은 그 뒤의 일도 켜져 있을 때의 것일 수 있다. */
const SEEN_LAG = DAY + 3_600_000;
/** 주소를 주지 않는 VM(꺼짐)이 마지막으로 있던 주소와 그때 — 원장(바꾼 때의 주소 · 보내 둔 회차의 주소)과 이 화면이 적어 둔 것(seen_targets) 가운데 가장 나중 것. 없으면 null. 등록 줄로만 바꾼 서버는 VM 의 원장이 비어 있어, 적어 둔 것이 없으면 VM 을 끄는 순간 ‘바꿀 통로 없음’ 이 됐다(재현). */
function lastAddr(list, seen) {
  let hit = null;
  for (const [at, ip] of [...(list || []).flatMap((l) => [[l.changedAt, l.addr], [l.sentAt, l.ip]]), [seen?.okAt, seen?.addr]]) { const h = at == null ? '' : normHost(ip); if (IPV4.test(h) && (!hit || at > hit.at)) hit = { at, h }; }
  return hit;
}
/**
 * 정책 현황의 ‘같은 서버’(순수 · O(n)) — VM 줄 하나 + 등록부 줄 하나. 회차용 짝(targets.js twinIndex)은 느슨하게 하지 않는다: 실행기의 서버 잠금 · 메모가 그것을 쓴다.
 *  · 회차용 짝이 있으면 그것이 먼저다. 없으면 **통로가 없어도** 실행 위치 · 종류 · 주소가 같은 줄을 잇는다. 셋 이상 · 등록부끼리(포트로 갈리는 NAT) · 법인이 양쪽에 다 있고 다름 · 템플릿은 잇지 않는다(targets.js 와 같은 규칙).
 *  · 꺼진 VM 은 vCenter 가 주소를 주지 않는다 — 그때는 원장이 적어 둔 주소로 찾는다. 지금 주소가 있는 줄끼리 먼저 잇고 나서다(옛 주소가 지금 짝을 깨지 않게).
 *    그 주소를 다른 서버가 새로 받았을 수 있다. **두 방향을 따로** 의심한다 — 확실하지 않은 쪽(unsure)은 부르는 쪽이 나쁜 쪽만 받는다. 때 하나로 두 방향을 함께 정하던 판은 어느 쪽에서든 거짓 적용이 났다(재현):
 *      등록 줄이 VM 의 기록을 받을 때 — 그 줄이 VM 을 **바꾼 때**보다 뒤에 나타났거나 주소를 고쳤으면(`doubt`) 의심한다. ‘마지막으로 본 때’ 로 견주면 교체 며칠 전에 미리 등록한 새 서버가 바꾼 적 없이 적용됨이 된다.
 *        켜진 채 Tools 만 멈춘 VM 은 ‘마지막으로 본 때’ 로 견준다 — 그 주소는 아직 그 VM 이 쓴다. 바꾼 때로 견주면 난수로 바꾼 뒤에 등록한 정상 서버가 재부팅할 때마다 ‘변경 기록 없음’ 이 됐다(재현). Tools 가 도는데 주소가 없는 VM(랜선을 뺌)은 꺼진 것과 같다.
 *      VM 이 등록 줄의 기록을 받을 때 — 그 줄이 VM 을 마지막으로 본 때보다 뒤에 나타났거나, 켜져 있지 않은 VM 을 마지막으로 본 뒤에 그 줄로 바꿨으면 의심한다(그때 거기서 로그인된 서버는 꺼져 있던 VM 이 아니다).
 *        하루 안의 변경은 적기가 늦은 것일 수 있어 봐주되, 그 회차가 ‘그때 이 VM 은 짝이 아니었다’ 고 적어 두었으면(`twinAt`) 봐주지 않는다 — 저녁에 VM 을 끄고 그날 밤 같은 등록 줄로 바꾼 새 서버의 기록이 꺼진 VM 의 것이 됐다(재현).
 *  · 그 주소에 **나중에 온** VM(주소가 바뀌었거나 새로 나타남)은 그 전에 바꾼 등록 줄의 기록을 받지 않는다 — 철거한 서버의 등록이 남은 채 그 IP 를 받은 새 VM 이 바꾼 적 없이 적용됨이 되고 고를 수도 없었다(재현). 반대로는 의심하지 않는다: 지금 그 주소는 그 VM 이다.
 *      그 회차가 이 VM 을 짝으로 적어 둔 기록은 이 VM 에 넣은 것이다 — ‘온 때’ 는 포탈이 **적은 때**라, 만든 날 바꾼 새 VM · 주소를 옮긴 날 바꾼 VM · 대표 IP 가 잠깐 튄 VM 이 다시 바꿀 때까지 ‘변경 기록 없음’ 이 됐다(재현).
 *  · 법인이 양쪽에 다 있고 다르면 다른 서버지만, 지금 목록에 없는 vCenter 번호(지웠거나 새 번호로 다시 등록했다)는 모름이다 — 확실하지 않은 짝으로 잇는다.
 *  · Linux 등록 줄의 SSH 포트가 22 가 아니면 포트를 넘겨받는 뒤의 서버일 수 있다 — 역시 확실하지 않은 짝이다(저장 갱신의 판정(storeEntry.js unsureOf)과 같은 답). 그 VM 이 정말 다른 포트로 sshd 를 쓰는 같은 서버면 등록 줄로 바꿔야 등록 줄도 ‘적용됨’ 이 된다(안전한 쪽).
 * @param {object[]} rows @param {Map<string, object[]>} led 대상별 원장 줄(why 까지 채운 것) @param {{doubt?:(key:string, at:number)=>boolean, seen?:(key:string)=>{addr:string, okAt:number, movedAt:number|null, late:boolean, first:number}|{unknown:true}|undefined, twinAt?:(key:string, l:object)=>string|undefined, known?:(corp:string)=>boolean}} [o]
 *   seen = 적어 둔 마지막 주소와 때 · twinAt = 그 기록을 만든 회차가 적어 둔 짝('' = 짝이 없었다 · undefined = 모른다) · known = 지금 목록에 있는 vCenter 인가
 * @returns {Map<string, {row:object, unsure:boolean}>} key → 짝(unsure = 이 줄이 상대의 기록을 받는 것이 확실하지 않다)
 */
export function policyPairs(rows, led, { doubt = () => false, seen = () => undefined, twinAt = () => undefined, known = () => true } = {}) {
  const out = new Map(); const byKey = new Map(rows.map((r) => [r.key, r])); const here = new Map(); const gone = new Map();
  const put = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); }; const isVm = (r) => srcOf(r.key) === 'vm'; const corpOk = (a, b) => !differ(a, b) || !known(a.corp) || !known(b.corp);
  const twice = new Map(); for (const r of rows) if (r.dupOf && !r.dupClash) put(twice, r.dupOf, r.key);   // 두 번 등록된 줄의 기록도 그 서버의 것이다
  /** 그 줄(과 두 번 등록된 줄)의 기록마다 때(바꾼 때 · 보낸 때 가운데 나중)와 그 회차가 적어 둔 짝(물을 때만 찾는다). 옛 주소의 기록(address)은 합치지 않으므로 견주지도 않는다. */
  const recs = (key) => [key, ...(twice.get(key) || [])].flatMap((k) => (led.get(k) || []).filter((l) => l.why !== 'address' && (l.changedAt != null || l.sentAt != null)).map((l) => ({ t: Math.max(l.changedAt ?? 0, l.sentAt ?? 0), twin: () => twinAt(k, l) })));
  /** 등록 줄의 기록 가운데 이 VM 이 그 주소에 오기 **전**의 것이 있는가. 처음부터 있던 VM 은 언제 왔는지 모르므로 의심하지 않는다 — 처음 본 때를 적지 못한 줄(unknown)은 새로 온 것일 수 있다. */
  const came = (v, b, h) => { const f = seen(v.key); const at = f?.unknown ? Infinity : f?.addr === h ? f.movedAt ?? (f.late ? f.first : null) : null; return at != null && recs(b.key).some((x) => x.t < at && x.twin() !== v.key); };
  const link = (v, b, h, off = false, gone = false) => { const u = loose(v, b); out.set(v.key, { row: b, unsure: u || off || came(v, b, h) }); out.set(b.key, { row: v, unsure: u || gone }); };
  for (const r of rows) {
    if (r.twin) { const t = byKey.get(r.twin.key); if (t) out.set(r.key, { row: t, unsure: loose(r, t) || (isVm(r) && came(r, t, normHost(r.ip))) }); continue; }   // 회차용 짝이 있으면 다른 짝을 찾지 않는다
    if (r.dupOf || r.noChannel === 'template' || (r.family !== 'linux' && r.family !== 'windows') || !knownExec(r.exec)) continue;
    const h = normHost(r.ip); if (h) { put(here, `${r.exec}\n${r.family}\n${h}`, r); continue; }
    const last = isVm(r) ? lastAddr(led.get(r.key), seen(r.key)) : null; if (last) put(gone, `${r.exec}\n${r.family}\n${last.h}`, { r, at: last.at });
  }
  for (const g of here.values()) if (g.length === 2 && isVm(g[0]) !== isVm(g[1]) && corpOk(g[0], g[1])) { const [v, b] = isVm(g[0]) ? g : [g[1], g[0]]; link(v, b, normHost(v.ip)); }
  for (const [k, g] of gone) {
    const b = here.get(k)?.length === 1 ? here.get(k)[0] : null; if (g.length !== 1 || !b || isVm(b) || !corpOk(g[0].r, b)) continue;
    const { r: v, at } = g[0]; const still = v.power === 'POWERED_ON' && v.tools !== 'RUNNING'; const notHim = (x) => { const w = x.twin(); return w !== undefined && w !== v.key; };
    const off = !!v.power && !still && recs(b.key).some((x) => x.t > at + SEEN_LAG || (x.t > at && notHim(x)));
    link(v, b, k.split('\n')[2], off || doubt(b.key, at), still ? doubt(b.key, at) : recs(v.key).some((x) => doubt(b.key, x.t)));
  }
  return out;
}

/**
 * 지금 등록 주소가 그 비밀번호를 넣은 주소와 다른가(순수). 못 견주면(빈 값 · VM · ESXi) 다르다고 하지 않는다. 원장의 주소는 64자까지다.
 *  물리 서버의 주소는 `주소|포트` 다(ledgerByKey 가 회차에서 찾아 붙인다 — 0 = 모름). 등록부는 포트만 바꿔도 다른 서버로 보고 비밀번호를 버린다(NAT 뒤의 서버). 포트를 모르면 주소만 견준다.
 *  Windows 는 포트를 견주지 않는다 — 접속 포트가 등록값이 아니라 설정의 WinRM 포트다.
 */
export function movedFrom(kind, was, now, port = 0) {
  const w = String(was || ''); const n = String(now || ''); if (!w || !n) return false;
  if (kind === 'idrac') { if (w.length >= 64 && n.slice(0, 64) === w) return false; const a = idracAddr(w); const b = idracAddr(n); return !!a && !!b && (a.addr !== b.addr || a.port !== b.port); }
  if (!kind.startsWith('bm-')) return false;
  const i = w.lastIndexOf('|'); const host = i < 0 ? w : w.slice(0, i); const p = i < 0 ? 0 : Number(w.slice(i + 1)) || 0;
  if (!(host.length >= (i < 0 ? 64 : HOST_MAX) && n.slice(0, host.length) === host) && normHost(host) !== normHost(n)) return true;
  return kind !== 'bm-windows' && p > 0 && port > 0 && p !== port;
}
/**
 * 등록 줄이 **다른 접속처를 가리키게 된** 대상(기록 번호가 새로 매겨졌다 — records.js)의 앞 기록(순수) — 새 번호의 원장이 비어 있을 때만 보인다. 바꾼 서버와 지금 등록된 서버가 같은지는 사람이 본다(까닭 'address').
 *  VM 의 앞 기록은 보이지 않는다: 번호를 새로 받은 VM 은 고유 번호가 다른 **다른 VM** 이다.
 */
export function pastOf(row, led) {
  if (!row.was?.length || !['reg', 'idrac'].includes(srcOf(row.key))) return null; const out = new Map();
  for (const k of row.was) for (const l of led.get(k) || []) if (l.changedAt != null && !(out.get(l.account)?.changedAt >= l.changedAt)) out.set(l.account, { ...l, phase: 'verified', sentAt: null });
  return out.size ? [...out.values()] : null;
}
/** 포트를 붙일 자리를 남긴 주소 길이(원장의 addr 는 64자 — `|65535` 까지). */
const HOST_MAX = 57;
/** 회차가 적어 둔 대상 줄 → 그때 접속한 SSH 포트(모르거나 SSH 가 아니면 0). */
function sshPortOf(t) { const p = t?.channel === 'ssh' ? Number(jparse(t.ref, {})?.port) : 0; return Number.isInteger(p) && p > 0 && p < 65536 ? p : 0; }

/** 조회가 적어 두려던 것을 적지 못했다(디스크 가득 · 읽기 전용) — 읽기 화면까지 실패시키지 않는다. 콘솔에만 남긴다(값 없음). */
const notSaved = (what, e) => console.warn(`[pwrotate] 정책 준수 현황 — 적지 못했습니다(${what} · 화면은 그대로 만듭니다): ${String(e?.code || e?.message || e).slice(0, 120)}`);
const LEDGER_PAGE = 2000;
/** 그 줄의 표지(까닭이 없는 표지 = 서버가 거부했다 — stale.js) — 줄과 **한 문장으로** 읽는다: 따로 먼저 읽으면, 나눠 읽는 사이에 새 값으로 검증된 서버가 그 응답에서 ‘거부됨’ 이 된다. */
const MARK = "(SELECT COALESCE(NULLIF(st.why, ''), 'rejected') FROM ledger_stale st WHERE st.key = ledger.key AND st.account = ledger.account)";
/** 원장을 나눠 읽는다(대상 탭의 `eachLedger` 와 같은 크기) — 한 문장으로 읽으면 그동안 다른 요청이 기다린다(로그인에만 쓴 줄마다 이력을 보므로 2만 대에서 0.13초였다). */
function* rowsOf(db, cols) { for (let from = 0; ;) { const page = db.all(`SELECT rowid AS rid, ${cols} FROM ledger WHERE rowid > ? ORDER BY rowid LIMIT ${LEDGER_PAGE}`, from); yield* page; if (page.length < LEDGER_PAGE) return; from = page[page.length - 1].rid; } }
/** 원장 전부 → 대상별 계정 목록. 방식 · 주소(물리 서버는 포트까지)를 모르는 줄은 이력의 회차에서 찾아 적어 둔다(다음 조회는 찾지 않는다). 적지 못해도 찾은 값은 이번 답에 쓴다. */
async function ledgerByKey(db) {
  const pause = createYielder(); const out = new Map(); const fill = [];
  const methods = new Map(db.all('SELECT id, cfg FROM ops').map((o) => [o.id, String(jparse(o.cfg, {})?.method || '')]));
  for (const r of rowsOf(db, `key, account, phase, changed_at, how, addr, ip, corp, plan_op, updated_at, ${DOUBTED()} AS maybe, ${LOGIN_ONLY()} AS login, ${MARK} AS mark`)) {
    let method = r.changed_at == null ? '' : howOf(r.how, r.changed_at); let addr = r.changed_at == null ? '' : addrOf(r.addr, r.changed_at);
    const noPort = srcOf(r.key) === 'reg' && r.changed_at != null && addr !== '' && !String(addr ?? '').includes('|');   // 확정은 주소만 적는다 — 그때의 포트는 회차의 대상 줄에 있다
    if (method == null || addr == null || noPort) {
      const h = db.get("SELECT op_id FROM ledger_hist WHERE key = ? AND account = ? AND event = 'verified' ORDER BY ts DESC, id DESC LIMIT 1", r.key, r.account);
      if (method == null) method = METHODS.includes(methods.get(h?.op_id)) ? methods.get(h.op_id) : '';
      const t = h && (addr == null || noPort) ? db.get('SELECT ip, channel, ref FROM op_targets WHERE op_id = ? AND key = ?', h.op_id, r.key) : null;
      if (addr == null) addr = t?.ip || '';
      if (noPort && addr) addr = `${addr.slice(0, HOST_MAX)}|${sshPortOf(t)}`;
      fill.push([howMark(r.changed_at, method), addrMark(r.changed_at, addr), r.key, r.account, r.changed_at]);
    }
    const mark = r.mark || '';
    const l = { account: r.account, phase: r.phase, changedAt: r.changed_at ?? null, method, addr, stale: mark === 'rejected', mark: mark || (r.maybe ? 'maybe' : ''), why: '', corp: r.corp || '', ip: r.ip || '', sentAt: r.phase === 'sent' || r.phase === 'check' ? r.updated_at : null, planOp: r.plan_op || '', sentMethod: methods.get(r.plan_op) || '', ...(r.login ? { login: true } : {}) };
    const a = out.get(r.key); if (a) a.push(l); else out.set(r.key, [l]);
    await pause();
  }
  try { for (let i = 0; i < fill.length; i += 1000) { const part = fill.slice(i, i + 1000); db.tx(() => { for (const f of part) db.run('UPDATE ledger SET how = ?, addr = ? WHERE key = ? AND account = ? AND changed_at = ?', ...f); }); await pause(); } }
  catch (e) { notSaved('바꾼 방식 · 주소', e); }
  return out;
}

/** 그 기록을 만든 회차의 대상 줄(그때의 실행 위치 · 통로 · 포트 · 짝) — sent = 보내고 결과를 모르는 것, 아니면 바꾼 것. 이력이 정리됐으면 없다. */
const madeBy = (db, key, l, sent) => (sent ? db.get('SELECT exec, channel, ref FROM op_targets WHERE op_id = ? AND key = ?', l.planOp, key)
  : db.get("SELECT t.exec AS exec, t.channel AS channel, t.ref AS ref FROM ledger_hist h JOIN op_targets t ON t.op_id = h.op_id AND t.key = h.key WHERE h.key = ? AND h.account = ? AND h.event = 'verified' ORDER BY h.ts DESC, h.id DESC LIMIT 1", key, l.account));

/** 대상마다 가장 최근 사전 점검이 ‘없음’ 으로 읽은 계정 — 원장의 변경보다 **뒤에** 로그인해 읽은 것만 안다. */
async function markGone(db, led) {
  const pause = createYielder();
  for (const r of db.all("SELECT key, ts, accounts FROM survey WHERE login = 'ok' AND accounts LIKE '%missing%'")) {
    const l = led.get(r.key); const is = l ? jparse(r.accounts, {})?.isLocal : null; if (!is || typeof is !== 'object') continue;
    for (const x of l) if (Object.hasOwn(is, x.account) && is[x.account] === 'missing' && r.ts > (x.changedAt ?? 0)) x.gone = true;
    await pause();
  }
}

/* ── 새로 보인 대상 ─────────────────────────────────────────────────────── */

const SEEN_KEEP_DAYS = 180;
/** 목록을 새로 받지 못하고 있는 vCenter 의 상태. */
const BAD_VC = Object.freeze(['pending', 'unreachable', 'maintenance', 'disabled']);
/** 대상이 어느 목록에서 왔는가 — VM 인벤토리 · 등록부(물리 서버 · 추가 대상) · ESXi · iDRAC. 목록마다 처음 받는 때가 다르다. */
const srcOf = (key) => { const p = String(key).split(':')[0]; return p === 'bm' || p === 'x' ? 'reg' : p; };
/**
 * 대상을 처음 본 시각을 적는다. (목록 · 법인)마다 **처음 적은 날은 기준일 뿐**이다 — 그때 있던 서버를 ‘새로 보임’ 이라 하지 않는다. 법인만으로 묶으면 등록해 둔 물리 서버 한 대가 기준을 먼저 만들어,
 *   재시작 직후 · 끊겼다 돌아온 vCenter 의 VM 이 통째로 새 서버가 됐다(재현 — 300대).
 * 기준은 서버 줄보다 **먼저, 같은 트랜잭션에서** 적고 적힌 값을 다시 읽는다 — 겹친 첫 조회 둘이 서로의 줄을 새 서버로 읽지 않게(재현 — 2,000대). ‘기준 뒤에 처음 보임’ 은 적는 순간 줄에 남긴다(late): 뒤에 법인이 바뀌어도 답이 변하지 않는다.
 * @param {object[]} rows @param {{at?:number, touch?:boolean, vcState?:Map<string, {status?:string, stale?:boolean}>|null}} [o] touch = 아직 있는 대상의 마지막 본 날을 적고 오래 안 보인 줄을 지운다(하루 한 번 — tick.js)
 * 주소도 적는다: 마지막 주소 · 그 주소로 바뀐 때 · 그 주소로 있는 것을 마지막으로 본 때(하루 한 번 — 조회는 하루 넘게 낡았을 때만 올린다: 하루 한 번 적기가 멎었던 포탈에서 정상 짝이 풀리지 않게). 주소를 주지 않는 VM(꺼짐)의 칸은 그대로 둔다.
 * 끊긴 vCenter 의 줄은 마지막으로 받은 목록이다 — 주소는 적되 ‘본 때’ 를 올리지 않는다(끊긴 사이 끈 VM 이 ‘어제도 거기 있었다’ 가 된다).
 * @returns {Promise<Map<string, number>>} 기준일 뒤에 처음 보인 대상 → 처음 본 시각
 */
export async function noteTargets(kind, rows, o = {}) { const m = await noteSeen(kind, rows, o); return new Map([...m].filter(([, v]) => v.late).map(([k, v]) => [k, v.first])); }
const readSeen = (db, kind) => new Map(db.all('SELECT key, first_at, late, addr, addr_at, addr_ok FROM seen_targets WHERE kind = ?', kind).map((r) => [r.key, r]));
/** 그 줄이 vCenter 의 **마지막으로 받은** 목록에서 왔는가(끊김 · 점검 · 끔) — 지금 거기 있다는 근거가 아니다. 등록부의 줄은 vCenter 와 상관없다. */
const lastList = (r, vcState) => { if (!vcState || !['vm', 'esxi'].includes(srcOf(r.key))) return false; const st = vcState.get(String(r.corp)); return !st || !!st.stale || BAD_VC.includes(st.status); };
/** 적힌 줄 → { first, late, addr, okAt, movedAt }. 지금 주소가 적힌 것과 다르면(아직 못 적었어도) 지금 바뀐 것이다. */
const seenRow = (f, r, at) => { const h = normHost(r.ip); const moved = !!h && !!f.addr && f.addr !== h; return { first: f.first_at, late: !!f.late, addr: h || f.addr || '', okAt: moved ? at : f.addr_ok ?? f.first_at, movedAt: moved ? at : f.addr_at ?? null }; };
/** @returns {Promise<Map<string, {first:number, late:boolean, addr:string, okAt:number, movedAt:number|null}>>} */
async function noteSeen(kind, rows, { at = Date.now(), touch = false, vcState = null } = {}) {
  const db = await pwDb(); const pause = createYielder();
  const seen = readSeen(db, kind); const groups = new Map();
  for (const r of rows) if (!seen.has(r.key)) { const g = JSON.stringify([srcOf(r.key), String(r.corp || '')]); const l = groups.get(g); if (l) l.push(r.key); else groups.set(g, [r.key]); }
  for (const [g, keys] of groups) {
    const [src, corp] = JSON.parse(g);
    db.tx(() => {
      db.run('INSERT INTO seen_base (kind, src, corp, at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING', kind, src, corp, at);
      const late = at > db.get('SELECT at FROM seen_base WHERE kind = ? AND src = ? AND corp = ?', kind, src, corp).at ? 1 : 0;
      for (const k of keys) db.run('INSERT INTO seen_targets (key, kind, first_at, last_at, late) VALUES (?,?,?,?,?) ON CONFLICT(key) DO NOTHING', k, kind, at, at, late);
    });
    await pause();
  }
  const now = groups.size ? readSeen(db, kind) : seen; const put = [];
  for (const r of rows) {
    const f = now.get(r.key); const h = normHost(r.ip); if (!f || !h) continue; const old = lastList(r, vcState);
    if (f.addr !== h || (!old && (touch || (f.addr_ok ?? 0) < at - DAY))) put.push([h, f.addr && f.addr !== h ? at : f.addr_at ?? null, old ? f.addr_ok ?? null : at, r.key]);
  }
  for (let i = 0; i < put.length; i += 1000) { const part = put.slice(i, i + 1000); db.tx(() => { for (const p of part) db.run('UPDATE seen_targets SET addr = ?, addr_at = ?, addr_ok = ? WHERE key = ?', ...p); }); await pause(); }
  if (touch) {
    for (let i = 0; i < rows.length; i += 1000) { const part = JSON.stringify(rows.slice(i, i + 1000).map((r) => r.key)); db.run('UPDATE seen_targets SET last_at = ? WHERE key IN (SELECT value FROM json_each(?))', at, part); await pause(); }
    db.run('DELETE FROM seen_targets WHERE kind = ? AND last_at < ?', kind, at - SEEN_KEEP_DAYS * DAY);
  }
  const out = new Map(); for (const r of rows) { const f = now.get(r.key); if (f) out.set(r.key, seenRow(f, r, at)); }
  return out;
}

/**
 * 조회 경로의 ‘새로 보임’ — 적지 못하면 이미 적혀 있는 것만 읽는다. 하루 한 번 적기(noteTargetsDaily)는 실패를 그대로 던진다.
 * @returns {Promise<{late:Map<string, number>, missing:Set<string>, seen:Map<string, object>, since:number}>} missing = 처음 본 때를 모르는 대상(적지 못했다) — ‘새 서버가 아니다’ 가 아니라 모름이다 · since = 이 종류를 처음 적은 때
 */
async function seenOf(kind, rows, at, vcState) {
  let seen = null; const db = await pwDb(); try { seen = await noteSeen(kind, rows, { at, vcState }); } catch (e) { notSaved('새로 보인 서버', e); }
  if (!seen) { const had = readSeen(db, kind); seen = new Map(); for (const r of rows) { const f = had.get(r.key); if (f) seen.set(r.key, seenRow(f, r, at)); } }
  const late = new Map(); const missing = new Set(); for (const r of rows) { const f = seen.get(r.key); if (!f) missing.add(r.key); else if (f.late) late.set(r.key, f.first); }
  return { late, missing, seen, since: db.get('SELECT MIN(at) AS at FROM seen_base WHERE kind = ?', kind)?.at ?? at };
}

const EARLY_MS = 2 * 3_600_000;
/**
 * 하루 한 번 — 화면을 열지 않아도 새 서버가 언제 나타났는지 남는다(tick.js 가 10분마다 부르고, 하루가 지났을 때만 읽는다). 대상 목록을 못 읽은 종류는 건너뛴다.
 * 기동 직후에는 아직 받지 못한 vCenter 가 있다 — 그날치를 끝낸 것으로 적으면 그 법인의 기준일이 하루 밀린다. 기동 뒤 두 시간까지는 끝난 것으로 적지 않고 다음 틱에 다시 본다.
 */
export async function noteTargetsDaily({ at = Date.now(), upMs = process.uptime() * 1000 } = {}) {
  const db = await pwDb(); const last = Number(db.get("SELECT v FROM meta WHERE k = 'seenAt'")?.v) || 0; if (at - last < DAY && last <= at) return false;
  let waiting = false;
  try { await fillRotateMarks(); } catch (e) { console.warn(`[pwrotate] iDRAC 표지 채우기 실패: ${String(e?.code || e?.message || e).slice(0, 120)}`); }
  for (const kind of ['os', 'esxi', 'idrac']) { let got; try { got = await loadTargets(kind, { partial: true }); } catch { continue; } if (kind === 'os') waiting = got.vcenters.some((v) => (got.vcState.get(v.id)?.status ?? 'pending') === 'pending'); await noteTargets(kind, got.rows, { at, touch: true, vcState: got.vcState }); }
  if (!(waiting && upMs < EARLY_MS)) db.run("INSERT INTO meta (k, v) VALUES ('seenAt', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", String(at));
  return true;
}

/* ── 화면 ───────────────────────────────────────────────────────────────── */

const zero = () => ({ total: 0, ok: 0, old: 0, other: 0, none: 0, unknown: 0, rejected: 0, blocked: 0, fresh: 0 });

const GAP_TEXT = Object.freeze({ pending: '아직 수집하지 못했습니다', unreachable: 'vCenter 에 연결되지 않습니다', maintenance: '점검 중이라 수집하지 않습니다', disabled: '수집을 꺼 둔 vCenter 입니다', stale: '마지막으로 받은 목록으로 셌습니다 — 지금 목록이 아닐 수 있습니다' });
/**
 * 세지 못한 법인(순수) — vCenter 의 수집 상태와 **그 목록에서 온 줄 수**로 정한다. 줄이 하나라도 있는가로 정하면 등록해 둔 물리 서버 한 대가 ‘VM 300대를 못 받았다’ 는 안내를 껐다.
 * @returns {Array<{corp:string, name:string, code:'pending'|'unreachable'|'maintenance'|'disabled'|'none'|'stale', text:string}>} stale 만 숫자에 들어 있다(마지막으로 받은 값)
 */
export function coverageGaps(kind, rows, vcenters, vcState = null) {
  if (kind === 'idrac') return [];
  const src = kind === 'esxi' ? 'esxi' : 'vm'; const n = new Map(); for (const r of rows) if (srcOf(r.key) === src) n.set(String(r.corp), (n.get(String(r.corp)) || 0) + 1);
  const out = [];
  for (const v of vcenters) {
    const st = vcState ? vcState.get(String(v.id)) || { status: 'pending' } : {}; const bad = BAD_VC.includes(st.status) ? st.status : '';
    const code = !n.get(String(v.id)) ? bad || 'none' : st.stale || bad ? 'stale' : ''; if (!code) continue;
    out.push({ corp: String(v.id), name: v.name, code, text: GAP_TEXT[code] || (kind === 'esxi' ? '받은 목록에 ESXi 호스트가 없습니다' : '받은 목록에 VM 이 없습니다') });
  }
  return out;
}

/**
 * 같은 서버를 **다른 줄로 더 나중에, 난수가 아닌 방식으로** 바꾼 기록이 짝으로 이어지지 않는다(그 줄을 지웠거나 · 주소를 고쳤거나 · 서버의 IP 를 옮겼다) — 앞의 난수 기록만 보고 ‘적용됨’ 이라 하지 않는다(재현). 그 계정을 ‘결과 확인 필요’ 로 둔다.
 *  보내고 결과를 모르는 기록도 본다 — 그 등록을 지우는 순간 결과를 모르던 서버가 옛 난수 기록만으로 ‘적용됨’ 이 됐다(재현).
 *  나중 기록이 난수면 건드리지 않는다(어느 쪽이든 난수다). 주소 · 실행 위치 · 계정이 모두 같을 때만 · SSH 포트가 22 가 아닌 기록은 다른 서버의 것일 수 있어 보지 않는다.
 *  법인(vCenter)이 양쪽에 적혀 있고 다르면 다른 서버다(사설 대역이 겹친다 — 그 등록을 지우는 순간 정상 VM 이 걸렸다). 단 **둘 다 지금 목록에 있을 때만** — 법인 칸은 사람이 적은 글자라 vCenter 를 새 번호로 다시 등록하면 낡는다(재현 — 규칙 조합으로 다시 바꾼 서버가 적용됨). 주소를 돌려쓴 같은 법인의 다른 서버는 가르지 못한다: ‘그 주소로 바뀐 때’ 는 마지막 하나뿐이라 그것으로 빼면
 *    주소가 잠깐 바뀌었다 돌아온 서버가 거짓으로 ‘적용됨’ 이 된다(재현). 확인을 부탁하는 쪽이 안전하고, 다시 바꾸면 풀린다.
 */
async function markLater(db, rows, led, judged, byKey, seen, known) {
  const pause = createYielder(); const stray = new Map(); const hostOf = (a) => normHost(String(a || '').split('|')[0]);
  for (const [key, list] of led) {
    const src = srcOf(key); if (src !== 'vm' && src !== 'reg') continue; const cur = byKey.get(key); const at = cur ? normHost(cur.ip) || seen.get(key)?.addr || '' : null;
    for (const l of list) for (const [t, method, addr, sent] of [[l.changedAt, l.method, l.addr, false], [l.sentAt, l.sentMethod, l.ip, true]]) { if (t == null || method === 'random') continue; const h = hostOf(addr); if (!h || (at != null && at === h)) continue; const k = `${src === 'vm' ? 'reg' : 'vm'}\n${h}`; const x = { key, l, t, sent }; const a = stray.get(k); if (a) a.push(x); else stray.set(k, [x]); }
    await pause();
  }
  if (!stray.size) return;
  for (const r of rows) {
    const list = judged.get(r.key); if (!list.some((a) => a.status === 'ok' || a.status === 'old')) continue; const src = srcOf(r.key);
    const here = (x) => { const o = madeBy(db, x.key, x.l, x.sent); return o?.exec === r.exec && [0, 22].includes(sshPortOf(o)); };
    judged.set(r.key, list.map((a) => {
      if (a.status !== 'ok' && a.status !== 'old') return a; const mine = (led.get(r.key) || []).find((l) => l.account === a.account);
      const hit = [...new Set([normHost(r.ip), hostOf(mine?.addr)])].filter(Boolean).flatMap((h) => stray.get(`${src}\n${h}`) || []).find((x) => x.t > a.changedAt && !(r.corp !== x.l.corp && known(r.corp) && known(x.l.corp)) && nameKey(r.family, x.l.account) === nameKey(r.family, a.account) && here(x));
      return hit ? { ...a, status: 'unknown', why: 'later-line', whyText: WHY_TEXT['later-line'] } : a;
    })); await pause();
  }
}

/**
 * 이 줄의 원장만으로는 답할 수 없는 계정 — 같은 서버의 **다른 기록**들의 가장 나중 변경으로 본다(주소로 찾지 않는다). 그 줄이 목록에 함께 있으면 짝 합치기가 같은 답을 고른다: 등록을 지워도 이 줄에 있는 계정의 답은 바뀌지 않는다(이 줄에 없는 계정은 그 등록과 함께 사라진다 — 배포판과 같다).
 *    하나만 다르다: 로그인에만 쓴 계정이 **이름이 다른** 짝에게서 받던 좋은 답은 그 등록을 지우면 ‘세지 않음’ 이 된다 — 지금 함께 있다는 근거가 사라지면 두 이름이 한 서버의 것인지 물을 곳이 없다(나쁜 답은 그대로다).
 *  · 표지가 있는 계정(stale.js — 거부된 것이 아니다): 지금 상태보다 나쁠 때만 바꾼다(난수면 어느 쪽이든 난수다 · 확실하지 않은 짝에게서 ‘적용됨’ 을 받지 않는 규칙은 policyPairs 그대로).
 *      지금도 같은 서버(elsewhere) → 그 기록이 이 서버의 답이다. 찾지 못하면 ‘결과 확인 필요’ · 같은 서버일 수 있다(maybe — 전에 같은 서버였거나 주소만 같다 · 포트나 담당 엣지만 다르다) → 바뀌었을 수 있을 뿐이다: 난수가 아닌 것을 넣었을 때만 ‘결과 확인 필요’.
 *  · 이 줄에서는 **로그인에만 쓴** 계정: 이 줄은 할 말이 없으므로 지금도 같은 서버의 기록이 하는 말을 따른다. 세지 않기만 하던 판은 규칙 조합으로 바꾼 등록을 지우는 순간 ‘난수 적용됨’ 이 됐다(6B-4 재현).
 *      **좋은 답은 확실한 기록에게서만** 받는다 — 번호만 다른 같은 서버이거나, 이름까지 같고 `loose` 가 아닌 짝이다. 가리지 않던 판은 주소만 같은 **다른 서버**의 난수를 제 것이라 해, 이 포탈이 바꾼 적 없는 계정이 감사용 CSV 에 ‘난수 적용됨’ 으로 나갔다(F-5 재현).
 *      그 밖의 기록에게서는 나쁜 답만 받는다(policyPairs 와 같은 쪽). 받을 답이 없으면 그대로 세지 않는다. 표지가 있는데 그 계정을 말하는 기록이 하나도 없으면 ‘결과 확인 필요’.
 *  · 그 기록의 값도 이미 옛 값이면(표지) 난수라고 하지 않는다 — 기록이 셋이면 옛 값끼리 서로 ‘적용됨’ 이라고 했다. 바꾸려다 못 바꾼 줄은 자기 답(변경 기록 없음)을 지킨다.
 */
async function markElsewhere(db, rows, led, judged, byKey, o) {
  const rank = (x) => POLICY_ORDER.indexOf(x.status); const good = (x) => x.status === 'ok' || x.status === 'old'; const lost = { status: 'unknown', why: 'later-line', whyText: WHY_TEXT['lost-line'] };
  const asks = (l) => l.login || l.mark === 'elsewhere' || l.mark === 'maybe'; const says = (l) => { const x = accountRow(l, o); return l.mark === 'elsewhere' && good(x) ? { ...x, ...lost } : x; };
  /** 그 기록(x)의 줄(l)에게서 좋은 답까지 받는가. 목록에서 지운 줄의 법인과 포트는 원장에 적힌 것으로 본다. */
  const firm = (r, x, l) => !x.path || (x.named && !loose(r, byKey.get(x.key) || { key: x.key, family: r.family, corp: l.corp, port: String(l.addr || '').split('|')[1] }));
  const hit = rows.filter((r) => (led.get(r.key) || []).some(asks)); const pause = createYielder();
  for (let i = 0; i < hit.length; i += 400) {
    const part = hit.slice(i, i + 400); const rel = maybeIn(db, part.map((r) => r.key));
    for (const r of part) {
      const marks = new Map(led.get(r.key).filter(asks).map((l) => [l.account, l.mark]));
      judged.set(r.key, judged.get(r.key).map((a) => {
        const mute = idle(a); if (!marks.has(a.account) || (a.changedAt == null && !mute)) return a; const sure = marks.get(a.account) === 'elsewhere'; const now = sure || mute;
        const told = rel.get(r.key).filter((x) => (mute ? x.now : kinship(x) === (sure ? 'sure' : 'maybe'))).flatMap((x) => (led.get(x.key) || []).filter((l) => nameKey(r.family, l.account) === nameKey(r.family, a.account)).map((l) => ({ x, l, y: now ? says(l) : accountRow(l, o) })))
          .filter(({ y }) => y.why !== 'address' && !idle(y));   // 주소가 바뀐 기록은 다른 서버의 것이다(mergeTwin 과 같다) · 로그인에만 쓴 줄은 할 말이 없다
        const last = told.filter(({ x, l, y }) => !mute || !good(y) || firm(r, x, l)).reduce((b, { y }) => (!b || beats(y, b) ? y : b), null);
        if (mute) { const { gone: _g, ...rest } = a; return last ? { ...last, account: a.account } : sure && !told.length ? { ...rest, ...lost } : a; }
        const known = !!last && beats(last, a); if (known && rank(last) >= rank(a)) return a;
        if (sure && known) return { ...last, account: a.account };
        return good(a) && (sure || known) ? { ...a, ...(sure ? lost : { status: 'unknown', why: 'maybe-changed', whyText: WHY_TEXT['maybe-changed'] }) } : a;
      }));
    }
    await pause();
  }
}

/** 서버 등록부를 읽지 못했다(손상 · 보존본만 남음) — 물리 서버가 목록에서 통째로 빠진다. 회차의 대상 목록은 그때 만들지 않는다(503). 이 화면은 세기만 하므로 VM 은 그대로 세고(`loadTargets` 의 partial) 빠진 것을 말한다. */
const REGISTRY_GAP = Object.freeze({ corp: '', name: '물리 서버 전체', code: 'registry', text: '서버 등록부를 읽지 못해 물리 서버를 세지 않았습니다' });

/**
 * 정책 준수 현황(값 없음).
 *  empty = 이 종류의 목록을 하나도 받지 못해 숫자에 없는 법인 이름 · stale = 마지막으로 받은 목록으로 센 법인 이름 · gaps = 그 까닭(위 coverageGaps · 서버 등록부를 못 읽었으면 code 'registry') ·
 *  edgeOnly = 엣지에만 등록돼 세지 않은 iDRAC(idrac 만 — 그 밖은 null) · total.fresh · corps[].fresh = 새로 보인 서버 수 — 처음 본 때를 적지 못한 서버가 있으면 **null(모름)**
 */
export async function policyRows(kind = 'os', { at = Date.now(), _loaded = null } = {}) {
  const db = await pwDb(); const { rows, vcenters, vcState = null } = _loaded || await loadTargets(kind, { partial: true }); const maxDays = loadSettings().policyMaxAgeDays; const led = await ledgerByKey(db); await markGone(db, led);
  const noRegistry = kind === 'os' && !!(await import('../bmstor/registry.js')).registryLoadError();
  const pause = createYielder(); const { late, missing, seen, since } = await seenOf(kind, rows, at, vcState); const facts = kind === 'idrac' ? await idracFacts({ vcenters }) : null;
  const judged = new Map(); const byKey = new Map(); const dups = new Map();
  for (const r of rows) {
    const before = led.has(r.key) ? null : pastOf(r, led); if (before) led.set(r.key, before);
    const list = led.get(r.key) || [];
    for (const l of list) if (l.changedAt != null) l.why = before || l.mark === 'other-server' || movedFrom(r.kind, l.addr, r.ip, r.port) ? 'address' : facts ? await facts.why(r.key, l, r.reg) : '';
    byKey.set(r.key, r); if (r.dupOf && !r.dupClash) { const d = dups.get(r.dupOf); if (d) d.push(r); else dups.set(r.dupOf, [r]); }
    judged.set(r.key, foldNames(list.map((l) => accountRow(l, { maxDays, at })), r.family)); await pause();
  }
  const vcs = new Set(vcenters.map((v) => String(v.id))); const known = (corp) => vcs.has(String(corp));
  await markElsewhere(db, rows, led, judged, byKey, { maxDays, at });
  if (kind === 'os') await markLater(db, rows, led, judged, byKey, seen, known);
  // 꺼진 VM 의 옛 주소로 찾은 짝이 의심스러운가 — 등록 줄이 VM 이 거기 있던 때보다 뒤에 나타났거나(처음 본 때를 못 적었으면 모른다) 그 뒤에 주소를 고쳤다. 이 화면을 **처음 연 때**(since) 이미 있던 줄은 언제부터 있었는지 모르므로 의심하지 않는다 —
  //   법인마다의 기준일로 보던 판은 그 법인의 첫 물리 서버를 ‘처음부터 있던 줄’ 로 읽어, 꺼진 VM 의 IP 를 물려받은 새 서버가 바꾼 적 없이 ‘난수 적용됨’ 이 됐다(재현)
  const pairs = policyPairs(rows, led, { known, doubt: (key, t) => { const f = seen.get(key); return !f || (f.first > t && f.first > since) || (f.movedAt ?? -1) > t || (led.get(key) || []).some((l) => l.why === 'address'); }, seen: (key) => seen.get(key) || { unknown: true },
    twinAt: (key, l) => { const ref = jparse(madeBy(db, key, l, l.sentAt != null)?.ref) || {}; return Object.hasOwn(ref, 'twin') ? ref.twin?.key || '' : undefined; } });
  /** 같은 서버의 줄들을 자기 줄부터 차례로 합친다. 두 번 등록된 줄(dupOf)은 먼저 등록된 줄과 한 묶음이고, 그 서버를 바꿀 통로도 그 줄의 것이다(‘바꿀 통로 없음’ 이 아니다). */
  const judge = (r) => {
    const main = (r.dupClash ? null : byKey.get(r.dupOf)) || r; const own = [main, ...(dups.get(main.key) || [])]; const p = pairs.get(main.key);
    const join = (from, list) => { let o = from; for (const x of list) if (x.key !== r.key) { const m = mergeTwin(o.accounts, judged.get(x.key), r.family); o = { accounts: m.accounts, by: m.used ? x : o.by }; } return { ...settle(o.accounts, main.channel), by: o.by }; };
    const a = join({ accounts: judged.get(r.key), by: null }, own); if (!p) return a;
    const b = join(a, [p.row, ...(dups.get(p.row.key) || [])]); const rank = (j) => POLICY_ORDER.indexOf(j.status === 'blocked' ? 'none' : j.status);
    return p.unsure && rank(b) >= rank(a) ? a : b;
  };
  const total = zero(); const corps = new Map(); const out = [];
  for (const r of rows) {
    const j = judge(r); const isNew = late.has(r.key) && j.status !== 'ok';
    const c = corps.get(r.corp) || corps.set(r.corp, { corp: r.corp, corpName: r.corpName, ...zero() }).get(r.corp);
    for (const x of [total, c]) { x.total += 1; x[j.status] += 1; if (missing.has(r.key)) x.fresh = null; else if (isNew && x.fresh != null) x.fresh += 1; }
    const changed = j.accounts.filter((a) => !a.gone).map((a) => a.changedAt).filter((t) => t != null);
    out.push({ key: r.key, kind: r.kind, name: r.name, ip: r.ip, corp: r.corp, corpName: r.corpName, channel: r.channel, noChannelText: noChannelTextOf(r.noChannel), exec: r.exec, laps: r.laps === true, vmFolder: r.vmFolder,
      status: j.status, note: j.accounts.find((a) => a.status === j.status && !a.gone && a.whyText)?.whyText || '', accounts: j.accounts.map(({ sentAt: _s, ...a }) => a), changedAt: changed.length ? changed.reduce((x, t) => Math.min(x, t), Infinity) : null, twin: j.by ? twinView(r.twin?.key === j.by.key ? r.twin : { key: j.by.key, name: j.by.name }) : null, firstSeen: late.get(r.key) ?? null });
    await pause();
  }
  const gaps = coverageGaps(kind, rows, vcenters, vcState); if (noRegistry) gaps.push({ ...REGISTRY_GAP });
  return { kind, asOf: at, maxAgeDays: maxDays, total, corps: [...corps.values()].sort((a, b) => String(a.corpName).localeCompare(String(b.corpName))), rows: out,
    empty: gaps.filter((g) => g.code !== 'stale' && g.code !== 'registry').map((g) => g.name), stale: gaps.filter((g) => g.code === 'stale').map((g) => g.name), gaps, edgeOnly: facts ? facts.edgeOnly : null };
}

const iso = (t) => (t == null ? '' : new Date(t).toISOString().slice(0, 16).replace('T', ' '));
const EDGE_ONLY = '법인 엣지에만 등록된 iDRAC';
/** 감사 제출용 CSV — 값 없음 · 수식 주입 방지. 시각은 UTC 라고 머리글에 적는다. 세지 못한 것도 줄로 적는다(파일만 받은 사람이 빠진 법인을 ‘없는 법인’ 으로 읽지 않게 — 상태 칸이 ‘세지 않음’). */
export function policyCsv(v) {
  const head = ['법인', '서버', '주소', '종류', '상태', '계정별 상태', '가장 오래된 변경(UTC)', '지난 날수', '같은 서버의 다른 줄', '처음 보인 때(UTC)', '통로 없음 사유', '확인할 것'];
  const lines = [csvRow(head)];
  for (const r of v.rows) lines.push(csvRow([r.corpName, r.name, r.ip, KIND_LABEL[r.kind] || r.kind, POLICY_LABEL[r.status], r.accounts.map((a) => `${a.account}: ${POLICY_LABEL[a.status]}${a.changedAt == null ? '' : `(${methodText(a.method)} · ${iso(a.changedAt)})`}${a.whyText ? ` — ${a.whyText}` : ''}`).join(' / '),
    iso(r.changedAt), r.changedAt == null ? '' : Math.max(0, Math.floor((v.asOf - r.changedAt) / DAY)), r.twin?.name || '', iso(r.firstSeen), r.channel === 'none' ? r.noChannelText : '', r.note || '']));
  const extra = (corp, name, kind, status, text) => lines.push(csvRow([corp, name, '', kind, status, '', '', '', '', '', '', text]));
  for (const g of v.gaps || []) {
    if (g.code === 'registry') extra('', `(${g.name})`, '물리 서버', '세지 않음', g.text);   // 어느 법인의 서버인지도 모른다 — 법인 칸을 비운다
    else extra(g.name, v.kind === 'esxi' ? '(ESXi 호스트 전체)' : '(VM 전체)', '', g.code === 'stale' ? '지금 목록이 아님' : '세지 않음', g.text);
  }
  for (const c of v.edgeOnly?.corps || []) extra(c.corpName, `(${EDGE_ONLY} ${c.n}대)`, KIND_LABEL.idrac, '세지 않음', '이 포탈의 등록부에 없어 비밀번호를 바꿀 수 없는 장비입니다');
  if (v.edgeOnly?.waiting) extra('', `(목록을 받지 못한 엣지 ${v.edgeOnly.waiting}곳)`, KIND_LABEL.idrac, '세지 않음', '엣지의 등록부를 아직 받지 못해 몇 대인지 모릅니다');
  return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}
