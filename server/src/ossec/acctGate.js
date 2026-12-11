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
 *     · 그 vCenter 가 통한 적 없이 연속 3                     → vcStop: 그 vCenter 만 멈춤(회차 안 + 디스크 계정 정지 기록 · 이 vCenter 식힘)
 *                                                               (계정이 어디선가 통한 뒤면 안에 다른 대상이 없을 때만 — 있으면 미룸)
 *     · 어디서도 통한 적 없음 + 서로 다른 vCenter 둘 이상에서 거부 합 4(= 3 + 1) → tripAll: 계정 키 전체 끊김(이 회차의 그 키 vCenter 전부에 기록 · 계정 식힘)
 *     · 통한 적 있음 + 연속 ≥ 3 + open                         → confirm: 통했던 VM 으로 확인(안에 다른 대상이 있으면 미룸)
 *   끝(end — 대상 하나가 어떻게든 끝남)                       → 안에 남은 대상이 없고 미룬 결정이 있으면: 그사이 통하지 않은 vCenter 는 vcStop · 확인이 남았으면 confirm
 *   확인 결과 통함                                            → open · 연속 0 · 문 엶(그 사이 거부된 VM 의 VM 정지 기록은 그대로)
 *   확인 결과 계정 거부                                       → tripAll(확인된 끊김)
 *   확인 판정 못 함(두 곳 다 거부 아닌 오류 · 살아 있는 세션 없음) → tripRun: 이 회차만 끊음 · 계정 식힘 · 통한 적 없는 vCenter 에만 기록
 *
 * 한 회차 · 한 계정이 받는 거부 로그온의 상한(게스트 작업 한 대상 = 거부 호출 1 — guestops.js R3-1):
 *   · 계정이 어디서도 통하지 않음: 문이 1이라 차례로 — vCenter 하나 3 · 둘 이상 4(동시 수 · vCenter 수 · 차례와 무관).
 *   · 통하다가 잠김: 그 순간 안에 있던 대상(≤ 동시 수) + 문턱까지(3) 중 큰 쪽 + 확인 1~2 — 대략 max(3, 동시 수) + 2.
 *   (정리 호출의 거부는 따로 — 끝난 대상마다 최대 1 · guestops cleanupGuest.)
 *
 * 5회차에 '확인으로 살아 있음이 증명된 키는 근거 없음 정지 문턱 5 · 그동안 계정 문 1 · 그런 정지는 수동이 식히지 않음' 을 넣었다가 6회차에 되돌렸다 —
 * 반증 5회차 R5-A(문턱 5에 닿지 못하는 작은 vCenter 하나로 계정 문이 회차 끝까지 1 — 운영 규모 환산 5,400대 중 2,264대만) · R5-B(같은 이름의 다른 계정을
 * 보는 vCenter 면 그 계정이 회차마다 5번 · 수동마다 5번). 남는 설계 한계('첫 셋 모두 거부' 로 멈춤 — 거부 20% 면 0.8% · 회복은 30분 뒤 수동 한 번)는 수용.
 */
import crypto from 'node:crypto';

export const ACCT_THRESHOLD = 3;
/** 확인(ValidateCredentialsInGuest)을 보내는 '통했던 VM' 수 상한 — 판정하지 못하는 오류(도구 꺼짐 · 시한)면 다른 VM 으로 한 번 더. */
export const CONFIRM_TRIES = 2;
/** vcStop 의 디스크 정지 기록 사유 머리 — 계정 전체 식힘(diskTripAt)은 이 기록을 계정 끊김으로 세지 않는다(그 vCenter 만의 일). */
export const VC_ONLY_REASON = '이 vCenter 에서 통한 적 없이 게스트 계정 거부 연속';
/**
 * 6회차 R5-L3: '판정 못 함'(tripRun)의 디스크 기록 사유 머리 — 계정 단위 기록이다(계정 전체 식힘에 센다 · 세대 규칙으로만 지움 · 잠금 쪽으로 보수적).
 * 다만 화면 사유는 '계정을 고친 뒤' 가 아니라 사실(확인하지 못해 멈춤)로 — runner 가 이 머리로 실패 코드 'acct-unconfirmed' 를 고른다.
 */
export const UNCONFIRMED_REASON = `게스트 계정 거부 연속 ${ACCT_THRESHOLD}회(통했던 VM 으로 확인하지 못함)`;
const GOOD_PER_VC = 3;

/** @param {{ concurrency: number }} o */
export function createAcctBook({ concurrency }) {
  const books = new Map();
  // 미룬 결정이 있으면 1 — 확인이 통해 문이 열려도 결정이 끝날 때까지 넓히지 않는다(위 '결정 미루기')
  const limitOf = (g) => (g.ok && !hasDue(g) ? Math.max(1, Number(concurrency) || 1) : 1);
  const hasDue = (g) => g.due.vcs.size > 0 || g.due.confirm;
  const pump = (g) => { while (g.waiters.length && g.active < limitOf(g)) { g.active += 1; g.waiters.shift()(); } };
  const setOk = (g, ok) => { g.ok = ok; if (ok) pump(g); };
  const vcOf = (g, vcId) => { let v = g.vcs.get(vcId); if (!v) { v = { ok: false, consec: 0, stopped: false, creds: null, msg: '' }; g.vcs.set(vcId, v); } return v; };
  const trip = (g, why) => { g.state = 'tripped'; g.trip = why; };
  const none = () => ({ vcStop: [], tripAll: null, confirm: false });
  /** 미룬 결정을 내린다 — 통한 적 없는 vCenter 는 멈추고(디스크 기록은 실행기), 확인은 상태를 confirming 으로. */
  const settle = (g) => {
    const out = none();
    // 미루는 동안 그 vCenter 에서 통했으면(ok — succeed) 멈추지 않는다 — 미룬 까닭이 이것
    for (const id of g.due.vcs) { const v = g.vcs.get(id); if (v && !v.ok && !v.stopped) { v.stopped = true; out.vcStop.push(id); } }
    g.due.vcs.clear();
    if (g.due.confirm && g.state === 'open' && g.consec >= ACCT_THRESHOLD) { g.state = 'confirming'; out.confirm = true; }
    g.due.confirm = false;
    if (g.state === 'tripped') return none();
    pump(g);
    return out;
  };
  return {
    /** 계정 키의 장부(없으면 만든다). disk — 실행기의 디스크 식힘 기억(표기마다). */
    of(k) {
      let g = books.get(k);
      if (!g) {
        g = { k, ok: false, active: 0, waiters: [], rejGen: 0, consec: 0, anyOk: false, state: 'open', trip: null, vcs: new Map(), good: new Map(), disk: new Map(), rejVcs: new Set(), inflight: 0, due: { vcs: new Set(), confirm: false } };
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
      if (!v.ok && !v.stopped && v.consec >= ACCT_THRESHOLD) g.due.vcs.add(vcId);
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
     * 확인 결과 — 'ok' | 'rejected' | 'unknown'. 돌려주는 할 일: { tripAll: vcId[]|null, tripRun: vcId[]|null }.
     * tripRun 의 목록은 통한 적 없는 vCenter(그곳에만 디스크 기록 — 통한 적 있는 vCenter 의 주기 회차를 확인 없이 막지 않는다).
     */
    confirmed(g, result) {
      const out = { tripAll: null, tripRun: null, vcStop: [] };   // vcStop — 늘 빈 목록(5회차의 '확인 뒤 정지' 를 되돌림 · 실행기 호환)
      if (g.state === 'tripped') return out;
      if (result === 'ok') { g.state = 'open'; g.consec = 0; setOk(g, true); return out; }
      if (result === 'rejected') { trip(g, 'confirmed'); out.tripAll = [...g.vcs.keys()]; return out; }
      trip(g, 'unconfirmed');
      out.tripRun = [...g.vcs].filter(([, x]) => !x.ok).map(([id]) => id);
      return out;
    },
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

/** 디스크 정지 기록이 '판정 못 함'(tripRun) 기록인가 — 못 읽음 정지는 아니다(6회차 R5-L3). */
export function isUnconfirmedStop(rec) {
  return !!rec && rec.unread !== true && rec.attempts !== 0 && String(rec.reason || '').startsWith(UNCONFIRMED_REASON);
}

/* ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
 * 10회차 D2(사용자 결정 '세 도구를 한 판정 코어로') — OS 보안 점검 · OS 판별(inventory/osScanner.js) · 게스트 조사(security/guestScanScheduler.js)가
 * **같은 계정 상태 기계 · 같은 디스크 기록 뜻**을 쓴다. 예전에는 두 도구가 확인 없는 '연속 3회' 차단기로 같은 기록(acct|<vCenter>|<계정>)을 써서,
 * 일부 VM 만 계정을 거부하는 환경에서 그 vCenter 의 OS 보안 주기 회차까지 무기한 멈췄다(반증 10회차 D2 — 4회차 R3-B 증상이 다른 도구 경유로).
 * 아래 createAcctRun 이 한 실행(회차 · 스캔 · 작업 한 번)의 계정 판단 전부다 — 상태 기계(createAcctBook) · 계정 문 · 확인 · 디스크 기록 · 식힘 · 주기의 건너뜀.
 * I/O(정지 기록 · 확인 호출 · 다시 로그인)는 넘겨받은 함수로만 한다(이 파일은 I/O 모듈을 import 하지 않는다 — 시험이 가짜로 바꾼다).
 *
 * 디스크 기록(계정 단위 · 그 vCenter 에서 쓴 원래 표기의 id — gpu/sshCollect.js guestAccountStopDev)의 갈래(acctStopKind):
 *   'vc-only'      VC_ONLY_REASON — 그 vCenter 에서 통한 적 없이 연속 3(다른 VM 은 맞을 수 있음)
 *   'unconfirmed'  UNCONFIRMED_REASON — 연속 거부 뒤 통했던 VM 으로 확인하지 못함 · 옛 판(10회차 전) 두 도구의 '게스트 계정 거부 연속 N회 — …'(확인한 적 없음)
 *   'account'      CONFIRMED_REASON(확인해도 거부) · NOBASIS_REASON(어디서도 통하지 않음 — vCenter 둘 이상) · 그 밖 모르는 글(보수적으로)
 * 주기 실행의 건너뜀(periodicVerdict — 사용자 결정 '다음 주기에 한 번 다시'):
 *   'account' → 건너뜀(지금처럼 수동 회복 · 계정을 고치면 자동 재개 — authGuard 규칙 2).
 *   'vc-only' · 'unconfirmed' → 멈춘 지 SOFT_RETRY_AFTER_MS(30분) 뒤 첫 주기 실행이 **한 번** 다시 시도(상태 기계 아래 — 그 vCenter 에서 통한 적 없이 다시 3이면
 *   그곳만 다시 멈춤). 그 기록은 '다시 시도함' 표지(RETRY_SPENT_MARK)를 달고 그 뒤로는 수동 회복이다. 같은 id 에 soft 기록이 이미 있는데 다시 soft 로 멈추면
 *   (주기의 다시 시도든 수동이든) 표지를 단다 — 한 실행 안에서 같은 id 를 두 번 쓰는 것(근거 없음 뒤 판정 못 함)은 다시 시도로 세지 않는다.
 *   확인된 끊김(account)을 soft 로 덮어 낮추지 않는다.
 * 계정 잠금 상한(자동 재시도 예외 1 — 사용자 결정): 다시 시도 한 번이 받는 추가 거부는 그 vCenter 에서 최대 ACCT_THRESHOLD(3)(그 vCenter 에서 통한 적 없을 때 —
 * 계정이 다른 곳에서 통하는 중이면 그 순간 안에 있던 대상 수까지 · 위 머리말 '한 회차 · 한 계정이 받는 거부 로그온의 상한'). 시험이 고정한다(ossecDbg10R).
 * 정지 기록 파일을 못 읽는 동안(가드의 unreadable)은 계정 기록을 보지 않는다 — VM 단위 기록의 탐침(authGuard 127회차 · 지문마다 한 대상)이 판정한다
 * (계정 기록 id 가 같은 지문의 탐침 자리를 차지하면 VM 이 하나도 돌지 못한다).
 * ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════ */

/**
 * 2회차 R2-M4: 계정 문 · 회로 차단기 · 식힘(메모리)의 **계정 키** — 같은 AD 계정을 vCenter 마다 다른 표기로 넣어도(`CORP\svc` · `corp\svc` · `svc@corp.local`)
 * 한 계정으로 센다. 소문자 · `도메인\이름` 과 `이름@도메인` 은 이름 부분만. **게스트에 보내는 계정 · 디스크의 정지 기록 id 는 원래 표기 그대로**다.
 * (10회차: ossec/runner.js 에서 옮김 — 세 도구가 같은 키)
 */
export function acctKeyUser(u) {
  let s = String(u ?? '').trim().toLowerCase();
  const bs = s.lastIndexOf('\\');
  if (bs >= 0) s = s.slice(bs + 1);
  const at = s.lastIndexOf('@');
  if (at > 0) s = s.slice(0, at);
  return s;
}
export const acctKeyOf = (creds) => crypto.createHash('sha256').update(`${acctKeyUser(creds?.username)}\u0000${creds?.password ?? ''}`).digest('hex');

/** 확인해도 거부(계정 전체 — 수동 회복). 사유 머리 — 옛 판이 쓴 글과 같다(디스크에 남은 기록을 같은 갈래로 읽는다). */
export const CONFIRMED_REASON = `게스트 계정 거부 연속 ${ACCT_THRESHOLD}회 · 이 회차에 통했던 VM 으로 확인해도 거부`;
/** 어디서도 통하지 않음(vCenter 둘 이상 · 계정 전체 — 수동 회복). 옛 판과 같은 글. */
export const NOBASIS_REASON = '게스트 계정 거부 — 이 회차에 어디서도 통하지 않음(vCenter 둘 이상)';
/** 옛 판(10회차 전) OS 판별 · 게스트 조사의 확인 없는 차단기 기록 — 'unconfirmed' 로 읽는다(확인한 적이 없다). */
const LEGACY_BREAKER_RE = /^게스트 계정 거부 연속 \d{1,3}회 — /;
/** soft 기록이 '다음 주기의 한 번 다시' 를 이미 썼다는 표지(사유 머리 바로 뒤 — 200자 자르기에 잘리지 않게). */
export const RETRY_SPENT_MARK = '(다시 시도해도 거부 — 수동 회복)';
/** soft 기록을 주기 실행이 다시 시도하기까지의 최소 시간 — 계정 식힘(CRED_COOLDOWN_MS)과 같다(주기가 짧은 도구가 곧바로 다시 두드리지 않게). */
export const CRED_COOLDOWN_MS = 30 * 60_000;
export const SOFT_RETRY_AFTER_MS = CRED_COOLDOWN_MS;
const liveRec = (rec) => !!rec && rec.unread !== true && rec.attempts !== 0;
/** @returns {null|'vc-only'|'unconfirmed'|'account'} 못 읽음 정지 · 없음이면 null */
export function acctStopKind(rec) {
  if (!liveRec(rec)) return null;
  const r = String(rec.reason || '');
  if (r.startsWith(VC_ONLY_REASON)) return 'vc-only';
  if (r.startsWith(UNCONFIRMED_REASON) || LEGACY_BREAKER_RE.test(r)) return 'unconfirmed';
  return 'account';
}
export const isRetrySpent = (rec) => String(rec?.reason || '').includes(RETRY_SPENT_MARK);
/** 갈래 · 거부 문구 · 표지 → 디스크 기록 사유(200자 — authGuard 가 자른다). */
export function acctReason(kind, msg, spent = false) {
  const m = String(msg || '게스트 계정 거부').replace(/\s+/g, ' ').slice(0, 160);
  const mark = spent ? RETRY_SPENT_MARK : '';
  if (kind === 'vc-only') return `${VC_ONLY_REASON} ${ACCT_THRESHOLD}회${mark} — ${m}`;
  if (kind === 'unconfirmed') return `${UNCONFIRMED_REASON}${mark} — ${m}`;
  if (kind === 'confirmed') return `${CONFIRMED_REASON} — ${m}`;
  return `${NOBASIS_REASON} — ${m}`;
}
/**
 * 주기 실행이 계정 단위 기록 하나를 보고 할 일 — { skip, kind, retry, unread }.
 *  · 기록 없음 → 돈다 · 못 읽음 정지(unread) → 건너뜀(호출처는 결과를 넣지 않는다 — 인증 실패가 아니다)
 *  · account → 건너뜀 · soft(vc-only · unconfirmed) → 표지 없고 멈춘 지 30분 지났으면 한 번 다시(retry) · 그 밖 건너뜀
 * @param {null|object} rec  authStopFor 의 반환 @param {{ now: number }} o
 */
export function periodicVerdict(rec, { now }) {
  if (!rec) return { skip: false, kind: null, retry: false, unread: false };
  if (!liveRec(rec)) return { skip: true, kind: null, retry: false, unread: true };
  const kind = acctStopKind(rec);
  if (kind !== 'account' && !isRetrySpent(rec) && Number.isFinite(rec.at) && now - rec.at >= SOFT_RETRY_AFTER_MS) return { skip: false, kind, retry: true, unread: false };
  return { skip: true, kind, retry: false, unread: false };
}

/* 메모리 식힘 — 세 도구 공용(이 프로세스). 계정 키 → 끊긴 시각 · `계정 키|vCenter` → 그 vCenter 만 멈춘 시각. */
const credTrips = new Map();
const vcTrips = new Map();
/** 시험 전용. */
export function _resetAcctMemoryForTest() { credTrips.clear(); vcTrips.clear(); }

/**
 * 한 실행의 계정 판단(위 머리말). 실행기는 대상마다:
 *   g = gateOf(creds) → release = await acquire(g) → (주기면) periodic(vcId, creds) → blockedWhy(g, vcId, creds, manual) → gen0 = begin(g, vcId, creds) →
 *   통함: succeed(g, vcId, gen0, creds, good) · 거부: await reject(g, vcId, msg) · 그 밖: 아무것도 → finally: await end(g, vcId) → release()
 * @param {object} o
 * @param {number} o.concurrency  같은 계정의 동시 수(첫 성공 전 · 거부 뒤 1)
 * @param {object} o.guard  authGuard — markAuthStopped · clearAuthStop · peekAuthStop · authStopFor · unreadable
 * @param {(vcId: string, creds: object) => {id: string, username?: string, password?: string}} o.stopDev  계정 단위 기록의 dev
 * @param {(session: object, moref: string, creds: object, opts?: object) => Promise<unknown>} o.validate  계정 확인(ValidateCredentialsInGuest) — 거부면 e.guestAuth
 * @param {(vcId: string) => object|null} [o.sessionOf]  살아 있는 vCenter 세션
 * @param {(vcId: string) => object|null} [o.managersOf]  그 vCenter 의 게스트 작업 관리자 참조(authManager — 확인 호출에 넘김 · L5)
 * @param {null|((vcId: string) => Promise<null|{session: object, managers?: object}>)} [o.relogin]  세션이 닫힌 vCenter 에 확인용으로 다시 로그인(호출처 규칙)
 * @param {number} [o.reloginMax]  확인 한 번의 다시 로그인 상한
 * @param {() => boolean} [o.canCall]  확인 호출을 보내도 되나(멈춘 회차 · 길 바뀜이면 false)
 * @param {Map<string, Map<string, object>>} [o.planned]  계정 키 → (vCenter → 그 vCenter 에서 쓸 계정) — 계정 전체 끊김을 남길 vCenter(D5)
 * @param {string[]} [o.regIds]  계정 식힘(디스크)을 볼 vCenter id(등록부 전체)
 * @param {() => number} [o.now]
 * @param {{ onCheck?: () => void, onCut?: (kind: string, vcId: string) => void, onVcStop?: (vcId: string) => void }} [o.hooks]  onCut 의 vcId — 끊김을 낸 대상의 vCenter
 */
export function createAcctRun({ concurrency, guard, stopDev, validate, sessionOf = () => null, managersOf = () => null, relogin = null, reloginMax = 2, canCall = () => true, planned = null, regIds = [], now = () => Date.now(), hooks = {} }) {
  const book = createAcctBook({ concurrency });
  const peek = (dev) => { try { return guard.peekAuthStop(dev); } catch { return null; } };
  const written = new Map();   // 이 실행에서 쓴 soft 기록 id → 표지를 달았나(같은 실행 안의 두 번째 쓰기는 다시 시도로 세지 않는다)
  const retried = new Set();   // 이 실행이 한 번 다시 시도한 vCenter(주기 · soft 기록)
  /*
   * 다시 시도하는 vCenter 의 '한 번에 하나'(probation — `계정 키|vCenter`): 계정이 다른 vCenter 에서 이미 통해 계정 문이 넓으면(동시 수) 다시 시도하는 vCenter 의 첫 대상들이
   * 함께 들어가 거부가 동시 수만큼 쌓였다(실측 동시 5 에서 4). 그 vCenter 에서 처음 통할 때까지 그 vCenter 의 대상은 하나씩 — 거부가 이어지면 셋째에서 다시 멈춘다
   * (시도마다 추가 거부 ≤ ACCT_THRESHOLD). 통하면 · 그 vCenter 가 멈추면 · 계정이 끊기면 연다(기다리던 대상은 들어와 멈춤 · 끊김을 보고 건너뛴다).
   * 거부 아닌 오류(도구 꺼짐 · 시한)는 열지 않는다 — 계정이 맞는지 모른다(그 vCenter 는 끝까지 하나씩 돌 수 있다 · 잠금 쪽으로 보수적).
   */
  const probes = new Map();
  const pk = (k, vcId) => `${k}|${vcId}`;
  const openProbe = (k, vcId) => { const p = probes.get(pk(k, vcId)); if (!p || p.open) return; p.open = true; const ws = p.waiters.splice(0); for (const w of ws) w(); };
  const openProbesOf = (k) => { for (const [key, p] of probes) if (key.startsWith(`${k}|`) && !p.open) openProbe(k, key.slice(k.length + 1)); };
  const takeProbe = (p) => new Promise((res) => {
    const go = () => {
      if (p.open) { res(() => {}); return; }
      p.busy = true;
      let done = false;
      res(() => { if (done) return; done = true; p.busy = false; const w = p.waiters.shift(); if (w) w(); });
    };
    if (p.open || !p.busy) go(); else p.waiters.push(go);
  });
  /** 계정 단위 기록 쓰기 — kind: 'vc-only' | 'unconfirmed' | 'confirmed' | 'nobasis'. */
  const record = (vcId, creds, kind, msg) => {
    if (!creds) return;
    const ad = stopDev(vcId, creds);
    const soft = kind === 'vc-only' || kind === 'unconfirmed';
    const prev = peek(ad);
    const pk = acctStopKind(prev);
    let text;
    if (soft && pk === 'account') text = String(prev.reason || acctReason(kind, msg));   // 확인된 끊김을 낮추지 않는다(시각만 새로)
    else if (soft) {
      const spent = written.has(ad.id) ? written.get(ad.id) : (pk === 'vc-only' || pk === 'unconfirmed');
      written.set(ad.id, spent);
      text = acctReason(kind, msg, spent);
    } else text = acctReason(kind, msg);
    guard.markAuthStopped(ad.id, ad, text.slice(0, 200));
  };
  /** 계정 전체 끊김 — 이 실행에서 그 키로 시작한 vCenter + 그 키로 돌 예정이던 vCenter 전부(D5). */
  const tripAll = (g, kind, touched, msg) => {
    credTrips.set(g.k, now());
    openProbesOf(g.k);
    const at = new Map();
    for (const id of touched || []) { const c = book.credsAt(g, id); if (c) at.set(id, c); }
    for (const [id, c] of planned?.get(g.k) || []) if (!at.has(id) && c) at.set(id, c);
    for (const [id, c] of at) record(id, c, kind, msg);
  };
  const stopVcs = (g, ids) => {
    for (const id of ids || []) {
      vcTrips.set(`${g.k}|${id}`, now());
      record(id, book.credsAt(g, id), 'vc-only', book.msgAt(g, id));
      hooks.onVcStop?.(id);
      openProbe(g.k, id);
    }
  };
  /**
   * 통했던 VM 으로 계정 확인(최대 CONFIRM_TRIES 곳 · 세션 뒷일로 맡김) — 5회차 R4-C(닫힌 세션이면 다시 로그인 · 확인 한 번에 reloginMax 번까지 · 끝나면 로그아웃) ·
   * R4-L3(멈춘 실행이면 보내지 않음 — 판정 못 함) · L5(관리자 참조를 넘겨 조회 없이 확인 호출 하나).
   */
  const confirmAccount = async (g, vcId) => {
    let result = 'unknown';
    const temp = new Map();
    let logins = 0;
    try {
      for (const x of book.candidates(g, vcId, (id) => !!sessionOf(id))) {
        if (!canCall()) break;
        let sc = sessionOf(x.vcId) || null; let mg = sc ? managersOf(x.vcId) : null;
        if (!sc) {
          if (!temp.has(x.vcId)) {
            let r = null;
            if (relogin && logins < reloginMax) { logins += 1; try { r = await relogin(x.vcId); } catch { r = null; } }
            temp.set(x.vcId, r);
          }
          const r = temp.get(x.vcId);
          if (!r?.session) continue;
          sc = r.session; mg = r.managers || managersOf(x.vcId);
        }
        if (!canCall()) break;
        hooks.onCheck?.();
        try {
          const p = validate(sc, x.moref, x.creds, mg?.authManager ? { authManager: mg.authManager } : undefined);
          if (typeof sc.holdLogout === 'function') sc.holdLogout(p);
          await p; result = 'ok'; break;
        } catch (e) { if (e?.guestAuth === true) { result = 'rejected'; break; } }   // 게스트 계정 거부만 · 그 밖은 판정 못 함 — 다른 VM 으로
      }
    } finally {
      for (const r of temp.values()) if (r?.session) await r.session.logout().catch(() => {});
    }
    const msg = book.msgAt(g, vcId) || '게스트 계정 거부';
    const act = book.confirmed(g, result);
    stopVcs(g, act.vcStop);
    if (act.tripAll) { hooks.onCut?.('confirmed', vcId); tripAll(g, 'confirmed', act.tripAll, msg); }
    // 6회차 R5-L3: 판정 못 함의 기록은 계정 단위 꼴(계정 식힘 · 세대 규칙) · 통한 적 없는 vCenter 에만 · 화면 사유는 사실대로(unconfirmed)
    if (act.tripRun) { hooks.onCut?.('unconfirmed', vcId); credTrips.set(g.k, now()); for (const id of act.tripRun) record(id, book.credsAt(g, id), 'unconfirmed', msg); }
    if (act.tripAll || act.tripRun) openProbesOf(g.k);
  };
  const doActs = async (g, vcId, act) => {
    stopVcs(g, act.vcStop);
    if (act.tripAll) { hooks.onCut?.('nobasis', vcId); tripAll(g, 'nobasis', act.tripAll, book.msgAt(g, vcId)); }
    if (act.confirm) await confirmAccount(g, vcId);
  };
  /** 디스크 계정 식힘 — 등록부의 vCenter 마다 계정 기록(그 vCenter 만의 vc-only 는 빼고)의 가장 늦은 시각. 못 읽음은 끊김으로 세지 않는다. */
  const diskTripAt = (creds) => {
    let at = null;
    for (const id of regIds) {
      const rec = peek(stopDev(id, creds));
      const k = acctStopKind(rec);
      if (!k || k === 'vc-only' || !Number.isFinite(rec.at)) continue;
      if (at == null || rec.at > at) at = rec.at;
    }
    return at;
  };
  return {
    book,
    /** 이 실행이 한 번 다시 시도한 vCenter id(노트). */
    retried,
    gateOf: (creds) => book.of(acctKeyOf(creds)),
    /** 자리 — 다시 시도 중인 vCenter 면 그 vCenter 의 한 번에 하나(probation)를 먼저, 그다음 계정 문. 놓는 함수 하나를 돌려준다(둘 다 놓음 · 한 번만). */
    async acquire(g, vcId = null) {
      const p = vcId != null ? probes.get(pk(g.k, vcId)) : null;
      const relProbe = p && !p.open ? await takeProbe(p) : () => {};
      const rel = await book.acquire(g);
      let done = false;
      return () => { if (done) return; done = true; rel(); relProbe(); };
    },
    /** 이 vCenter 가 이 키로 다시 시도 중이고 아직 통하지 않았나(시험 · 진단). */
    inProbation: (g, vcId) => { const p = probes.get(pk(g.k, vcId)); return !!p && !p.open; },
    /**
     * 주기 실행의 계정 기록 판단(periodicVerdict) — 다시 시도로 들어가면 retried 에 적는다. 기록 파일을 못 읽는 중이면 보지 않는다(위 머리말 — VM 단위 탐침이 판정).
     * authStopFor(계정이 바뀌었으면 기록을 지우고 재개 — 세 도구가 그 기록의 주인).
     */
    periodic(vcId, creds) {
      let unread = false; try { unread = !!guard.unreadable?.(); } catch { unread = true; }
      if (unread) return { skip: false, kind: null, retry: false, unread: false };
      let rec = null; try { rec = guard.authStopFor(stopDev(vcId, creds)); } catch { rec = null; }
      const v = periodicVerdict(rec, { now: now() });
      if (v.retry) {
        retried.add(vcId);
        const k = acctKeyOf(creds);
        if (!probes.has(pk(k, vcId))) {
          const g = book.of(k);
          probes.set(pk(k, vcId), { open: book.blocked(g, vcId) != null || g.state === 'tripped' || !!g.vcs.get(vcId)?.ok, busy: false, waiters: [] });
        }
      }
      return v;
    },
    /**
     * 시도해도 되나 — 아니면 { why, until }: 'tripped'(이 실행에서 계정이 끊김) · 'acct-cool'(계정 식힘 30분 — 메모리 · 디스크) ·
     * 'vc-stopped'(이 실행에서 그 vCenter 만 멈춤) · 'vc-cool'(그 vCenter 식힘 30분). until — 식힘이 끝나는 시각(노트).
     */
    blockedWhy(g, vcId, creds) {
      const bl = book.blocked(g, vcId);
      if (bl === 'tripped') return { why: 'tripped', until: 0 };
      let until = 0;
      const ct = credTrips.get(g.k);
      if (ct != null && now() - ct < CRED_COOLDOWN_MS) until = ct + CRED_COOLDOWN_MS;
      const u = String(creds?.username || '');
      if (!g.disk.has(u)) g.disk.set(u, diskTripAt(creds));
      for (const dat of g.disk.values()) if (dat != null && now() - dat < CRED_COOLDOWN_MS) until = Math.max(until, dat + CRED_COOLDOWN_MS);
      if (until) return { why: 'acct-cool', until };
      if (bl === 'vc-stopped') return { why: 'vc-stopped', until: 0 };
      let vu = 0;
      const vt = vcTrips.get(`${g.k}|${vcId}`);
      if (vt != null && now() - vt < CRED_COOLDOWN_MS) vu = vt + CRED_COOLDOWN_MS;
      const rec = peek(stopDev(vcId, creds));
      if (liveRec(rec) && Number.isFinite(rec.at) && now() - rec.at < CRED_COOLDOWN_MS) vu = Math.max(vu, rec.at + CRED_COOLDOWN_MS);
      return vu ? { why: 'vc-cool', until: vu } : null;
    },
    begin: (g, vcId, creds) => book.begin(g, vcId, creds),
    /** 통함 — 계정 단위 '통함'(식힘 · 계정 기록 지움)은 세대가 그대로일 때만(3회차 R3-1) · 그 vCenter 의 vc-only 기록은 세대와 무관하게 지움(5회차 R4-B). */
    succeed(g, vcId, gen0, creds, good = null) {
      const r = book.succeed(g, vcId, gen0, good);
      openProbe(g.k, vcId);
      vcTrips.delete(`${g.k}|${vcId}`);
      const ad = stopDev(vcId, creds);
      if (r.accountClear) { credTrips.delete(g.k); guard.clearAuthStop(ad.id); }
      else if (acctStopKind(peek(ad)) === 'vc-only') guard.clearAuthStop(ad.id);
      return r;
    },
    /** 거부 하나(그 대상은 아직 안에 있다 — end 는 finally). */
    reject: (g, vcId, msg) => doActs(g, vcId, book.reject(g, vcId, msg)),
    /** 대상 하나가 끝남 — 자리를 놓기 **전에**(다음 대상이 미룬 결정을 보게). */
    end: (g, vcId) => doActs(g, vcId, book.end(g, vcId)),
  };
}

/**
 * 계정 키 → (vCenter → 계정) — 실행이 돌 대상의 계정을 미리 모은다(D5 의 '그 키로 돌 예정이던 vCenter'). credsOf(t) 가 null 이면 뺀다.
 * @param {Iterable<{vcenterId: string}>} targets @param {(t: object) => object|null} credsOf
 */
export function planAccounts(targets, credsOf) {
  const out = new Map();
  for (const t of targets) {
    let c = null;
    try { c = credsOf(t); } catch { c = null; }   // 대상 하나의 계정 풀이 오류가 회차를 멈추지 않게(그 대상은 일꾼에서 'error' — 반증 3c-3)
    if (!c?.username) continue;
    const k = acctKeyOf(c);
    let m = out.get(k); if (!m) { m = new Map(); out.set(k, m); }
    if (!m.has(t.vcenterId)) m.set(t.vcenterId, c);
  }
  return out;
}

/**
 * 확인용 · 세션 끊김 뒤 vCenter 다시 로그인(세 도구 공용 규칙 — 5회차 R4-C · 10회차 D4): 등록부를 다시 읽고 · 위임 · 끔 · 점검중(skipReason)이면 · vCenter 인증 정지면
 * 로그인하지 않는다(수동이어도 — 덤으로 하는 일이라 정지를 넘지 않는다) · 로그인 거부는 vCenter 인증 정지에 남긴다. vCenter 계정 로그인이지 게스트 로그온이 아니다.
 * @param {{ loadVcenterConfig: () => any, newClient: (vc: object) => any, vcAuthGuard: object, isVcAuthError: (e: any) => boolean, skipReason: (vc: object) => any,
 *   managersOf?: (vcId: string) => object|null, onLogin?: () => void }} o
 * @returns {(vcId: string) => Promise<null|{session: object, managers: object|null}>}
 */
export function makeVcRelogin({ loadVcenterConfig, newClient, vcAuthGuard, isVcAuthError, skipReason, managersOf = () => null, onLogin = () => {} }) {
  return async (vcId) => {
    let vc = null;
    try {
      const reg = loadVcenterConfig();
      if (!reg?.readError) vc = (reg?.vcenters || []).find((v) => v?.id === vcId) || null;
    } catch { vc = null; }
    if (!vc || skipReason(vc) || vcAuthGuard.peekAuthStop(vc)) return null;
    const c = newClient(vc);
    try { await c.login(); onLogin(); return { session: c, managers: managersOf(vcId) || null }; }
    catch (e) {
      if (isVcAuthError(e)) vcAuthGuard.markAuthStopped(vc.id, vc, e.message);
      await c.logout().catch(() => {});
      return null;
    }
  };
}
