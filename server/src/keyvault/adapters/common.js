/**
 * keyvault/adapters/common.js — 구분마다 다른 저장소를 **한 모양**으로 보이는 어댑터의 공통 규칙(순수 · 비밀 없음). 설계 docs/design/key-vault/README.md §11.
 *
 * 어댑터(bm · vm · idrac · network) 하나 = 바탕 하나. 모두 같은 함수를 낸다:
 *   family · kinds(다루는 기본 구분 키) · loadError() → {code, reason}|null(못 읽음 — 수를 0 으로 말하지 않는다)
 *   rows() → Promise<Row[]>  — 대상 × 쓰이는 계정(한 대상에 계정이 둘이면 두 줄). 아래 Row 모양.
 *   groups({corp, base}) → 그 법인의 묶음에 걸린 계정[](쓰는 대상이 0이어도 · 못 읽으면 null)
 *   gaps() → {corp, kinds, why}[] — 읽기는 했는데 아직 세지 못한 곳(없으면 함수가 없다)
 *   target(ref) → Promise<{…}|null> — 대상 하나: 단계마다 어떤 계정이 있고 왜 쓰이거나 가려지는가
 *   test(ref, {which, by}) → 저장된 자격으로 한 번(로그인) · 결과만
 *
 * Row { ref, name, addr, corp(법인 id · '' = 법인에 넣지 않음), group(묶음 이름 — vCenter · 스캔 대역), groupId, kind(지금 구분 — 사용자 구분이면 그 키), base(바탕인 기본 구분), kindMissing?,
 *       level('target'|'kind'|'group'|'base'|''), who(계정 이름), acct(계정을 가리키는 열쇠 — 비밀 아님), auth('password'|'ssh-key'|'domain'|'token'|''), keyName,
 *       features(null = 모든 기능 | id[]), state, why(짧은 까닭), edge(엣지가 수집), lastOkAt, setAt(값을 넣은 때), setSince(그 전은 모름 — 옮긴 때), canTest }
 * ‘못 읽음’ 은 ‘없음’ 이 아니다: state 'unknown' 은 계정이 걸린 대상에도, 계정 없는 대상에도 세지 않는다.
 */
export const STATES = Object.freeze(['ok', 'unverified', 'rejected', 'stopped', 'pending', 'none', 'unknown', 'edge']);
export const STATE_TEXT = Object.freeze({ ok: '확인됨', unverified: '미확인', rejected: '거부 — 이 대상만', stopped: '정지', pending: '승인 대기', none: '계정 없음', unknown: '모름', edge: '엣지에서 정함' });
/** 한 대상에 줄이 여럿이면 그 대상을 무엇으로 세는가 — 사람이 봐야 할 것이 먼저. */
const WORST = ['unknown', 'stopped', 'rejected', 'pending', 'unverified', 'ok', 'edge', 'none'];

export const DAY_MS = 86_400_000;
export const IDLE_DAYS = 90;
/** 줄이 갖는 자격의 지문(accounts.js credSig) — 열쇠가 기호라 JSON 응답에 실리지 않는다. 만료일이 지금 값의 것인지 견줄 때만 쓴다(view.js withMeta). */
export const SIG = Symbol('credSig');
/** 대상 항목에 든 값의 지문 — **단계와 상관없이**. iDRAC 만 있다: 항목이 대역 계정의 사본을 가져서, 대역의 비밀번호만 바뀌어도 항목은 그대로인데 줄이 ‘묶음’ 에서 ‘대상 전용’ 으로 바뀐다. 기다리던 가져오기가 그것을 대상의 변화로 읽지 않게. */
export const RAW = Symbol('rawCredSig');
/** 그 대상이 그대로 그 대상인가 — 이름 · 주소 · OS · 누가 수집하는가(계정은 넣지 않는다: 물려받는 계정이 바뀐 것은 대상의 변화가 아니다). 기다리던 가져오기가 저장하기 앞에서 견준다. 기호라 응답에 실리지 않는다. */
export const IDENT = Symbol('ident');
export const identOf = (...xs) => JSON.stringify(xs.map((x) => (x == null ? '' : String(x))));
/**
 * 줄의 닿음(reach) — 이 포탈이 그 대상에 붙어 볼 수 있는가. now = 지금 · later = 지금만 못 붙는다(vCenter 불통 · vCenter 로그인 정지) · never = 이 포탈은 붙지 못한다(엣지 수집 · 데모 · 꺼 둔 것 · 꺼진 VM · Tools 멈춤).
 *   canTest 는 언제나 reach === 'now' 다. 셋을 가르지 않으면 vCenter 가 잠깐 끊긴 동안 확인하지 않은 계정을 저장해, 돌아온 뒤 주기 수집이 틀린 비밀번호를 대상마다 보낸다(재현).
 */
export const reachOf = (can, later = false) => { const reach = can ? 'now' : later ? 'later' : 'never'; return { reach, canTest: reach === 'now' }; };
export const refOf = (family, id) => `${family}:${id}`;
export const NO_CORP = '';
/** 묶음 · 구분 전체 계정이 걸릴 대상이 모두 다른 대기(대상마다의 전용 계정)를 기다릴 때 — 그 대상에 묶음 계정을 보내면 예외로 둔 대상이 거부해 묶음 계정이 거부로 굳는다(재현). */
export const OTHERS_WAIT = '이 계정을 쓸 대상이 모두 전용 계정을 기다리는 중이라 확인할 대상이 없습니다 — 그 대기를 끝내거나 지운 뒤 다시 시험하세요. 그때까지 이 계정은 쓰이지 않습니다.';
/** 접속 시험이 로그인하는 사이 그 대기가 없어졌다 — 저장 함수에 넘기는 still() 의 답. */
export const HOLD_GONE = Object.freeze({ ok: false, code: 'moved', status: 409, reason: '확인하는 사이 이 대기를 지웠거나 새로 가져왔습니다 — 저장하지 않았습니다.' });
/** 연결하는 사이 그 대기가 없어져 비밀을 보내지 않고 끊었다 — 저장 함수에 넘기는 maySend() 가 아니라고 답했을 때(util/sendGuard.js). 보내지 않았으니 시도로 세지 않는다. */
export const HELD_BACK = Object.freeze({ ...HOLD_GONE, withheld: true });
/** 연결하는 사이 바뀐 것이 대기가 아니라 **붙어 보는 대상**이다 — 대기는 그대로라 다음 대상으로 가거나 다시 시험한다. */
export const SLIPPED = Object.freeze({ ok: false, code: 'slipped', status: 409, withheld: true, reason: '붙어 보는 사이 그 대상의 주소 · 계정 · 허용 기능이 바뀌었거나 대상을 읽지 못하게 돼 비밀번호를 보내지 않았습니다 — 다시 시험하세요.' });

const zero = () => ({ total: 0, covered: 0, none: 0, pending: 0, unknown: 0, edge: 0, stopped: 0, unverified: 0 });
/**
 * 법인 × 구분의 수. covered = 쓰이는 계정이 있는 대상(정지 · 미확인도 계정은 있다) · none = 없음 · pending(승인 대기 — 걸렸지만 아직 쓰지 않음)은 covered 에 넣지 않는다.
 *   total = covered + none + pending + unknown + edge. 사용자 구분의 대상은 바탕인 기본 구분에도 함께 센다(시안 ② — 전체 합은 기본 구분만 더한다).
 * @param {object[]} rows @returns {Map<string, object>} 열쇠 `${corp}\n${kind}`
 */
export function census(rows) {
  const byTarget = new Map();
  for (const r of rows) { const x = byTarget.get(r.ref); if (x) x.states.push(r.state); else byTarget.set(r.ref, { r, states: [r.state] }); }
  const out = new Map();
  for (const { r, states } of byTarget.values()) {
    const has = states.some((s) => s === 'ok' || s === 'unverified' || s === 'rejected' || s === 'stopped');
    const top = WORST.find((s) => states.includes(s)); const side = has ? 'covered' : top === 'unknown' || top === 'pending' || top === 'edge' ? top : 'none';
    const flag = states.includes('stopped') || states.includes('rejected') ? 'stopped' : states.includes('unverified') ? 'unverified' : '';
    for (const kind of r.kind === r.base ? [r.base] : [r.base, r.kind]) {
      const id = `${r.corp}\n${kind}`; let c = out.get(id); if (!c) { c = { corp: r.corp, kind, ...zero() }; out.set(id, c); }
      c.total += 1; c[side] += 1; if (flag) c[flag] += 1;
    }
  }
  return out;
}

/**
 * 사용 기록(sshaccess/usage)을 대상별로 — 마지막 성공은 (지문 · 서버 이름 · 법인)마다, 마지막 사용은 지문마다.
 * rejAt — 로그인 거부가 마지막으로 적힌 때(그 뒤에 성공했거나 값을 새로 넣었으면 지난 일이다 — 부르는 쪽이 견준다).
 * since — 이 종류의 기록이 시작된 때(가장 오래된 줄). ‘90일 동안 안 쓰임’ 은 기록이 90일보다 오래됐을 때만 말한다(그 전은 모름).
 */
export function usageIndex(rows) {
  const ok = new Map(); const rej = new Map(); const last = new Map(); const since = { own: 0, shared: 0 };
  for (const r of rows) {
    const k = `${r.fingerprint}\n${String(r.server).toLowerCase()}\n${String(r.corp || '').toLowerCase()}`;
    if (r.lastOkAt && r.lastOkAt > (ok.get(k) || 0)) ok.set(k, r.lastOkAt);
    if (!r.lastOk && (r.lastCode === 'auth-rejected' || r.lastCode === 'auth-stopped') && r.lastAt > (rej.get(k) || 0)) rej.set(k, r.lastAt);
    if (r.lastAt > (last.get(r.fingerprint) || 0)) last.set(r.fingerprint, r.lastAt);
    const c = r.fingerprint.startsWith('OWN:') ? 'own' : 'shared'; if (r.firstAt && (!since[c] || r.firstAt < since[c])) since[c] = r.firstAt;
  }
  const kOf = (fp, server, corp) => `${fp}\n${String(server).toLowerCase()}\n${String(corp || '').toLowerCase()}`;
  return { okAt: (fp, server, corp) => ok.get(kOf(fp, server, corp)) || 0, rejAt: (fp, server, corp) => rej.get(kOf(fp, server, corp)) || 0, lastAt: (fp) => last.get(fp) || 0, since };
}
/** 오래 안 쓰인 계정인가 — true · false · null(기록이 그만큼 오래되지 않아 모름). setAt — 만든 지 90일이 안 됐으면 아직 말하지 않는다. */
export function idleOf({ lastAt = 0, since = 0, setAt = 0, now }) {
  const cut = now - IDLE_DAYS * DAY_MS;
  if (lastAt) return lastAt < cut;
  if (setAt && setAt > cut) return false;
  return since && since <= cut ? true : null;
}
