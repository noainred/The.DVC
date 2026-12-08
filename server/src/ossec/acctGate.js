/**
 * ossec/acctGate.js — OS 보안 점검 실행기의 **게스트 계정 상태 기계**(한 회차 안 · 계정 키마다). 4회차 R3-B 에서 runner.js 에 흩어져 있던
 * 계정 문(세는 문) · 연속 거부 · 거부 세대 · '끊김' 을 한 자리로 모았다. I/O(게스트 호출 · 디스크 정지 기록 · 식힘)는 하지 않는다 — 실행기가
 * 여기서 돌려준 **할 일(action)** 을 수행한다. 계정 키는 runner.js acctKeyOf(표기와 무관한 이름 + 암호).
 *
 * 왜(반증 3회차 R3-B): 계정을 **일부 VM 만** 거부하는 환경(어플라이언스 · 계정을 넣지 않은 VM)에서 연속 거부 3번이 계정 전체를 끊고, 그 vCenter 에
 * 시한 없는 계정 정지 기록이 남아 그 뒤 주기 회차가 정상 VM 까지 건너뛰었다(다른 계정 · 20% 거부 — 정상 473대 중 123대만). 이제 '연속 거부' 만으로
 * 계정 전체를 끊지 않고 **이 회차에서 통했던 VM 으로 확인한 뒤** 끊는다. 계정 잠금 규칙(자동 재시도 금지 · 확인된 거부 뒤에는 주기가 다시 두드리지
 * 않는다 · 수동은 막지 않는다 · 막는 것은 주기뿐)은 util/authGuard.js 머리말 그대로다 — 주기 회차의 반열림 탐침은 넣지 않는다.
 *
 * 상태(계정 키 하나 · 한 회차):
 *   open        시도함. 문(동시 수)은 첫 성공 전 · 거부 뒤 1, 성공(거부 뒤에 '시작한' 것) 뒤 cfg.concurrency.
 *   confirming  연속 거부가 문턱(3)에 닿았고 통했던 VM 이 있다 — 그 VM 에 ValidateCredentialsInGuest 를 한 번(최대 2곳) 보내는 중.
 *               그동안 새 대상은 문(1 — 확인하는 일꾼이 쥠)에서 기다린다.
 *   tripped     이 회차에서 그 계정 키로 더 시도하지 않는다(남은 대상은 'breaker').
 * vCenter 마다(계정 키 × vCenter): ok(이 회차에 통한 적 있나) · consec(통한 적 없이 연속 거부) · stopped(그 vCenter 만 멈춤).
 * 계정 키마다 inflight(시작해 아직 끝나지 않은 대상 — begin … end) · due(미룬 결정: 멈출 vCenter · 확인).
 *
 * 결정 미루기(4회차 보완 F1): vCenter 정지 · 확인은 **그 계정 키로 시작해 아직 안 끝난 다른 대상이 없을 때만** 내린다. 있으면 due 에 적어 두고
 * 마지막 대상이 끝날 때(end) 다시 본다 — 그사이 통한 대상이 있으면 그 vCenter 는 멈추지 않는다(ok). 왜: 거부는 첫 호출에서 바로 돌아오고 성공은
 * 스크립트가 끝나야 돌아온다 — 문이 이미 열린(다른 vCenter 에서 통한) 계정으로 새 vCenter 의 첫 대상 4개가 함께 들어가 3개가 거부 VM 이면,
 * 넷째(정상)가 통하기 전에 그 vCenter 가 '근거 없음' 으로 멈추고 디스크 기록이 남아 이후 주기가 그 vCenter 를 통째로 건너뛰었다(R3-B 재발 길).
 * 미루는 동안 새 대상은 들어오지 않는다: 거부 뒤 문은 1이고(setOk false) 안에 대상이 남아 있어 active ≥ 1 — 그리고 미룬 결정이 있는 동안은
 * 확인이 통해도 문을 넓히지 않는다(limitOf). 미루기의 끝: 안에 있는 대상은 모두 대상 시한(runGuestScript timeoutMs · 정리는 holdLogout 상한)으로
 * 반드시 끝나고, 실행기는 대상마다 finally 에서 end 를 부른 **뒤에** 자리를 놓는다(다음 대상이 결정을 보게). 그래서 거부 수는 늘지 않는다 —
 * 미루는 동안 거부되는 것은 이미 안에 있던 대상뿐(≤ 동시 수).
 *
 * 전이(사건 → 할 일):
 *   성공(대상 시작 뒤 그 키에 거부 없음 — 세대 그대로)        → 연속 0 · 문 엶 · 실행기는 식힘 · 계정 정지 기록을 지움(accountClear)
 *   성공(대상 시작 뒤 거부 있었음)                            → 그 vCenter 는 ok(통한 VM 으로 기록) · 계정 단위 기록은 지우지 않음(3회차 R3-1)
 *   거부                                                     → 세대 +1 · 문 1 · 연속 +1 · (그 vCenter 가 통한 적 없으면) vCenter 연속 +1
 *     · 어디서도 통한 적 없음 + 그 vCenter 연속 3              → vcStop: 그 vCenter 만 멈춤(회차 안 + 디스크 계정 정지 기록 · 이 vCenter 식힘)
 *     · 어디서도 통한 적 없음 + 서로 다른 vCenter 둘 이상에서 거부 합 4(= 3 + 1) → tripAll: 계정 키 전체 끊김(이 회차의 그 키 vCenter 전부에 기록 · 계정 식힘)
 *     · 어딘가 통함 · 아직 확인 전 + 그 vCenter 가 통한 적 없이 연속 3 → confirm 먼저(정지는 확인 결과에서 — R4-A)
 *     · 확인으로 살아 있음 증명(verified) + 그 vCenter 가 통한 적 없이 연속 5 → vcStop(문턱 5 — R4-A)
 *     · 통한 적 있음 + 연속 ≥ 3 + open                         → confirm: 통했던 VM 으로 확인
 *     (어딘가 통한 뒤의 정지 · 확인은 안에 다른 대상이 없을 때만 — 있으면 미룸)
 *   끝(end — 대상 하나가 어떻게든 끝남)                       → 안에 남은 대상이 없고 미룬 결정이 있으면: 확인이 남았으면 confirm · 아니면 그사이 통하지 않은 vCenter 는 vcStop
 *   확인 결과 통함                                            → open · 연속 0 · verified · 문 엶 · 확인을 기다리던 vCenter 는 문턱 5로 다시 봄(그 사이 거부된 VM 의 VM 정지 기록은 그대로)
 *   확인 결과 계정 거부                                       → tripAll(확인된 끊김)
 *   확인 판정 못 함(두 곳 다 거부 아닌 오류 · 살아 있는 세션 없음) → tripRun: 이 회차만 끊음 · 계정 식힘 · 통한 적 없는 vCenter 에만 기록
 *
 * 한 회차 · 한 계정이 받는 거부 로그온의 상한(게스트 작업 한 대상 = 거부 호출 1 — guestops.js R3-1):
 *   · 계정이 어디서도 통하지 않음: 문이 1이라 차례로 — vCenter 하나 3 · 둘 이상 4(동시 수 · vCenter 수 · 차례와 무관).
 *   · 통하다가 잠김: 그 순간 안에 있던 대상(≤ 동시 수) + 문턱까지(3) 중 큰 쪽 + 확인 1~2 — 대략 max(3, 동시 수) + 2.
 *   · 계정은 살아 있는데 한 vCenter 만 그 계정을 받지 않음(5회차 R4-A): 그 vCenter 에서 max(5, 동시 수) — 아직 확인 전이면 셋째 거부에서
 *     확인 1번(통하는 로그온 · 거부 아님)을 보내 살아 있음을 먼저 증명한다. 넷째 · 다섯째는 하나씩(의심 vCenter 가 있는 동안 문 1 — limitOf).
 *     확인 전 · 어디서도 안 통함이면 3(위 두 줄 그대로).
 *   · 확인이 통한 뒤의 거부 VM(그 VM 만 계정을 모름)은 상한이 없다 — 거부 VM 수만큼(반증 4회차 관찰 · 사용자 결정 사항).
 *   (정리 호출의 거부는 따로 — 끝난 대상마다 최대 1 · guestops cleanupGuest.)
 */
export const ACCT_THRESHOLD = 3;
/**
 * 5회차 R4-A: '근거 없음' vCenter 정지의 문턱 — 그 계정 키가 **이 회차에 확인으로 살아 있음이 증명된 뒤**(verified — 다른 VM 에서 통했고
 * ValidateCredentialsInGuest 도 통함)에는 3 → 5. 거부 VM 이 20% 인 vCenter 에서 첫 시도들이 모두 거부일 확률이 0.8%(p³) → 0.03%(p⁵).
 * 같은 회차 안의 일이라 '주기의 자동 재시도 금지'(authGuard 머리말)를 건드리지 않는다. 계정이 어디서도 통한 적 없으면 3 그대로(잠금 상한 우선).
 * 대가: 그 vCenter 가 정말 그 계정을 받지 않는 곳이면 그 vCenter 의 거부 2번 더(계정 자체는 살아 있음이 확인된 상태) — 아래 상한 표.
 */
export const VC_THRESHOLD_VERIFIED = 5;
/** 확인(ValidateCredentialsInGuest)을 보내는 '통했던 VM' 수 상한 — 판정하지 못하는 오류(도구 꺼짐 · 시한)면 다른 VM 으로 한 번 더. */
export const CONFIRM_TRIES = 2;
/** vcStop 의 디스크 정지 기록 사유 머리 — 계정 전체 식힘(diskTripAt)은 이 기록을 계정 끊김으로 세지 않는다(그 vCenter 만의 일). */
export const VC_ONLY_REASON = '이 vCenter 에서 통한 적 없이 게스트 계정 거부 연속';
/** 5회차: 근거 없음 정지 기록 사유에 붙는 표지 — 멈출 때 그 키가 이 회차 다른 VM 에서 통했다(계정은 살아 있음 · 수동은 식히지 않는다 — runner vcCooling). */
export const VC_ALIVE_MARK = '계정은 이 회차 다른 VM 에서 통함';
const GOOD_PER_VC = 3;

/** @param {{ concurrency: number }} o */
export function createAcctBook({ concurrency }) {
  const books = new Map();
  // 미룬 결정이 있으면 1 — 확인이 통해 문이 열려도 결정이 끝날 때까지 넓히지 않는다(위 '결정 미루기').
  // 5회차 R4-A: 문턱 3을 넘겨 5까지 보는 vCenter(의심 — 통한 적 없이 연속 3 이상 · 아직 멈추지 않음)가 있는 동안도 1 — 넷째 · 다섯째를 하나씩 보게
  // (넓히면 한 번에 동시 수만큼 더 거부돼 그 vCenter 의 거부가 4 + 동시 수까지 갔다). 의심은 그 vCenter 가 통하거나 멈추면 풀린다.
  const limitOf = (g) => (g.ok && !hasDue(g) && !hasSuspect(g) ? Math.max(1, Number(concurrency) || 1) : 1);
  const hasSuspect = (g) => { for (const v of g.vcs.values()) if (!v.ok && !v.stopped && v.consec >= ACCT_THRESHOLD) return true; return false; };
  const hasDue = (g) => g.due.vcs.size > 0 || g.due.confirm;
  /** 그 키의 '근거 없음' vCenter 정지 문턱 — 확인으로 살아 있음이 증명됐으면 5(R4-A). */
  const vcLimit = (g) => (g.verified ? VC_THRESHOLD_VERIFIED : ACCT_THRESHOLD);
  const pump = (g) => { while (g.waiters.length && g.active < limitOf(g)) { g.active += 1; g.waiters.shift()(); } };
  const setOk = (g, ok) => { g.ok = ok; if (ok) pump(g); };
  const vcOf = (g, vcId) => { let v = g.vcs.get(vcId); if (!v) { v = { ok: false, consec: 0, stopped: false, creds: null, msg: '' }; g.vcs.set(vcId, v); } return v; };
  const trip = (g, why) => { g.state = 'tripped'; g.trip = why; };
  const none = () => ({ vcStop: [], tripAll: null, confirm: false });
  /** 멈출 vCenter 를 고른다 — 그사이 통했으면(ok) 멈추지 않고, 지금 문턱(vcLimit)에 닿은 곳만. */
  const stopDue = (g, out) => {
    for (const id of g.due.vcs) { const v = g.vcs.get(id); if (v && !v.ok && !v.stopped && v.consec >= vcLimit(g)) { v.stopped = true; out.vcStop.push(id); } }
    g.due.vcs.clear();
  };
  /**
   * 미룬 결정을 내린다. 확인이 걸려 있으면 확인을 먼저 보내고 vCenter 정지는 **확인 결과(confirmed)에서** 정한다 — 확인이 통하면 문턱이 5가 되므로(R4-A).
   * 확인이 없으면 통한 적 없는 vCenter 를 지금 멈춘다(디스크 기록은 실행기).
   */
  const settle = (g) => {
    const out = none();
    if (g.state === 'tripped') { g.due.vcs.clear(); g.due.confirm = false; return out; }
    if (g.state === 'confirming') return out;   // 확인이 도는 중 — 정지는 그 결과(confirmed)에서
    if (g.due.confirm) { g.state = 'confirming'; g.due.confirm = false; out.confirm = true; return out; }   // due.vcs 는 confirmed 까지 남긴다
    g.due.confirm = false;
    stopDue(g, out);
    pump(g);
    return out;
  };
  return {
    /** 계정 키의 장부(없으면 만든다). disk — 실행기의 디스크 식힘 기억(표기마다). */
    of(k) {
      let g = books.get(k);
      if (!g) {
        g = { k, ok: false, active: 0, waiters: [], rejGen: 0, consec: 0, anyOk: false, state: 'open', trip: null, vcs: new Map(), good: new Map(), disk: new Map(), rejVcs: new Set(), inflight: 0, due: { vcs: new Set(), confirm: false }, verified: false };
        books.set(k, g);
      }
      return g;
    },
    /** 자리(세는 문 · FIFO) — 놓는 함수를 돌려준다(한 번만 놓인다). */
    acquire(g) {
      return new Promise((resolve) => { g.waiters.push(resolve); pump(g); })
        .then(() => { let done = false; return () => { if (done) return; done = true; g.active -= 1; pump(g); }; });
    },
    /** 이 vCenter 에서 이 키로 시도해도 되나 — 아니면 사유('tripped' · 'vc-stopped'). */
    blocked(g, vcId) {
      if (g.state === 'tripped') return 'tripped';
      if (g.vcs.get(vcId)?.stopped) return 'vc-stopped';
      return null;
    },
    /** 시도를 시작한다 — 거부 세대(돌아왔을 때 견준다). creds 는 그 vCenter 에서 쓴 원래 표기(디스크 기록 id). */
    begin(g, vcId, creds) { vcOf(g, vcId).creds = creds; g.inflight += 1; return g.rejGen; },
    /**
     * 통함. good — 확인에 쓸 '통했던 VM'({ vcId, moref, creds, client }). 세대가 그대로일 때만 계정 단위 '통함'.
     * @returns {{ accountClear: boolean }}
     */
    succeed(g, vcId, gen0, good = null) {
      const v = vcOf(g, vcId);
      v.ok = true; v.consec = 0; g.anyOk = true;
      if (good) { const list = g.good.get(vcId) || []; list.unshift(good); g.good.set(vcId, list.slice(0, GOOD_PER_VC)); }
      if (gen0 !== g.rejGen) return { accountClear: false };
      g.consec = 0;
      if (g.state === 'open') setOk(g, true);
      return { accountClear: true };
    },
    /**
     * 거부(이 대상은 아직 inflight 에 들어 있다 — end 전). msg 는 미룬 정지의 기록 사유용.
     * 돌려주는 할 일: { vcStop: vcId[], tripAll: vcId[]|null, confirm: boolean } — 결정을 미뤘으면 빈 할 일(end 가 돌려준다).
     */
    reject(g, vcId, msg = '') {
      g.rejGen += 1; setOk(g, false); g.consec += 1;
      const v = vcOf(g, vcId);
      v.msg = String(msg || '');
      if (!v.ok) v.consec += 1;
      if (g.state === 'tripped') return none();
      if (!g.anyOk) {
        // 어디서도 통한 적 없음 — 문은 처음부터 1이라 안에 있는 대상은 이것 하나(미룰 것이 없다) · 확인할 길도 없다.
        // 서로 다른 vCenter 둘 이상에서 거부가 합쳐 문턱 + 1(4)에 닿으면 계정 전체를 끊는다.
        // (메인 설계는 '한 vCenter 가 근거 없음으로 멈춘 뒤 다른 vCenter 의 첫 시도도 거부' — vCenter 끼리 차례가 섞이면(문은 계정 하나에 FIFO 하나)
        //  vCenter 마다 2번씩 쌓여 vCenter 수 × 2 + 2 까지 갔다(실측 3곳 → 8). 합으로 세면 차례와 무관하게 4 — 차례대로면 설계와 같은 3 + 1)
        const out = none();
        if (!v.stopped && v.consec >= ACCT_THRESHOLD) { v.stopped = true; out.vcStop.push(vcId); }
        g.rejVcs.add(vcId);
        if (g.consec >= ACCT_THRESHOLD + 1 && g.rejVcs.size >= 2) { trip(g, 'nobasis'); out.tripAll = [...g.vcs.keys()]; }
        return out;
      }
      if (!v.ok && !v.stopped && v.consec >= ACCT_THRESHOLD) {
        // R4-A: 확인으로 살아 있음이 증명된 키면 문턱 5 — 아직 증명 전이면 확인을 먼저(통하면 5까지 · 거부면 계정 끊김 · 판정 못 하면 그 회차만 끊음)
        if (g.verified) { if (v.consec >= VC_THRESHOLD_VERIFIED) g.due.vcs.add(vcId); }
        else { g.due.vcs.add(vcId); if (g.state === 'open') g.due.confirm = true; }
      }
      if (g.consec >= ACCT_THRESHOLD && g.state === 'open') g.due.confirm = true;
      // 이 대상 말고 안에 있는 대상이 있으면 미룬다(마지막 end 가 결정)
      return g.inflight > 1 ? none() : settle(g);
    },
    /**
     * 대상 하나가 끝났다(통함 · 거부 · 다른 오류 모두 — 실행기 finally, 자리를 놓기 전). 안에 남은 대상이 없으면 미룬 결정을 내린다.
     * @returns {{ vcStop: string[], tripAll: string[]|null, confirm: boolean }}
     */
    end(g, vcId) {
      if (g.inflight > 0) g.inflight -= 1;
      if (g.inflight > 0 || !hasDue(g)) return none();
      return settle(g);
    },
    /**
     * 확인에 쓸 '통했던 VM'(vCenter 마다 최근 것부터 GOOD_PER_VC 대) — 세션이 살아 있는 vCenter 먼저(같은 vCenter → 다른 vCenter), 그다음 세션이 닫힌
     * vCenter(같은 → 다른 — 실행기가 다시 로그인해 확인 · 5회차 R4-C). alive(vcId) — 그 vCenter 세션이 살아 있나. CONFIRM_TRIES 대까지.
     */
    candidates(g, vcId, alive = () => true) {
      const order = [vcId, ...[...g.good.keys()].filter((id) => id !== vcId)];
      const out = [];
      for (const live of [true, false]) for (const id of order) if (!!alive(id) === live) for (const x of g.good.get(id) || []) out.push(x);
      return out.slice(0, CONFIRM_TRIES);
    },
    /**
     * 확인 결과 — 'ok' | 'rejected' | 'unknown'. 돌려주는 할 일: { tripAll: vcId[]|null, tripRun: vcId[]|null, vcStop: vcId[] }.
     * ok — 살아 있음이 증명됨(verified · 연속 0 · 문 엶) · 확인을 기다리던 vCenter 는 문턱 5로 다시 본다(닿은 곳만 멈춤).
     * tripRun 의 목록은 통한 적 없는 vCenter(그곳에만 디스크 기록 — 통한 적 있는 vCenter 의 주기 회차를 확인 없이 막지 않는다).
     */
    confirmed(g, result) {
      const out = { tripAll: null, tripRun: null, vcStop: [] };
      if (g.state === 'tripped') { g.due.vcs.clear(); return out; }
      if (result === 'ok') {
        g.state = 'open'; g.consec = 0; g.verified = true;
        stopDue(g, out);
        setOk(g, true); pump(g);
        return out;
      }
      g.due.vcs.clear();
      if (result === 'rejected') { trip(g, 'confirmed'); out.tripAll = [...g.vcs.keys()]; return out; }
      trip(g, 'unconfirmed');
      out.tripRun = [...g.vcs].filter(([, x]) => !x.ok).map(([id]) => id);
      return out;
    },
    /** 이 키가 이 회차에 어딘가에서 통했나. */
    anyOk(g) { return !!g.anyOk; },
    /** 이 키가 이 회차에 확인으로 살아 있음이 증명됐나(시험 · 진단). */
    verified(g) { return !!g.verified; },
    /** 그 vCenter 의 마지막 거부 문구(미룬 정지의 기록 사유). */
    msgAt(g, vcId) { return g.vcs.get(vcId)?.msg || ''; },
    /** 그 vCenter 에서 마지막으로 쓴 계정(원래 표기) — 디스크 기록 id 용. */
    credsAt(g, vcId) { return g.vcs.get(vcId)?.creds || null; },
  };
}

/**
 * 디스크 정지 기록이 '근거 없음' vCenter 정지(그 vCenter 만 · VC_ONLY_REASON)인가 — 못 읽음 정지(isUnreadStop)는 아니다.
 * 소비처: 주기 회차의 건너뜀 사유(R4-L8 'vc-nobasis') · 통하면 지우기(R4-B) · 계정 전체 식힘에서 빼기(runner diskTripAt).
 * @param {null|{reason?:string, attempts?:number, unread?:boolean}} rec
 */
export function isVcOnlyStop(rec) {
  return !!rec && rec.unread !== true && rec.attempts !== 0 && String(rec.reason || '').startsWith(VC_ONLY_REASON);
}
