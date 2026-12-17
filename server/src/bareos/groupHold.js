/**
 * 백업 그룹 예약 보류 구간 · 놓침 사유 — 판정 코어 하나(보안 잔여 11-27 화면 반증 9회차 N9-3).
 *
 *  틱(groupRunner.groupTick)은 그룹 · 원장 · 설정 파일을 못 읽으면 회차를 잡지 않고 보류한다. 보류 동안 따라잡기 범위를 넘긴 회차의 놓침 사유는
 *  'held'(포탈은 켜져 있었다 — 예약 보류 중)이고, 보류가 없던 구간은 'down'(포탈이 꺼져 있었음)이다(7회차 N7-3 · 8회차 N8-1).
 *  9회차 N9-3(재현): 보류 상태가 groupRunner 메모리에만 있어 스케줄 수정(groups.updateGroup — 옛 스케줄의 놓친 회차를 직접 적는다)이 보류를 몰라
 *  보류 중 놓친 회차를 'down' 으로 적었다 → 상태와 사유 판정을 이 모듈 하나로 옮겨 두 쓰기 경로가 같은 판정을 쓴다.
 *  보류 사유(어느 파일을 못 읽었나 — 틱 · Summary '다음 회차')의 판정도 여기(holdReasonOf — 확인 함수는 groupRunner 가 넘긴다).
 *  이 모듈은 아무것도 import 하지 않는다(groups.js ↔ groupRunner.js 순환을 만들지 않게).
 *
 *  남긴 것: 상태는 메모리라 보류 중 재시작하면 앞 프로세스의 보류 구간을 모른다(재시작 시각보다 범위 넘게 앞의 회차는 'down').
 */
let _heldSince = 0;   // 이번 보류가 처음 보인 틱 시각(0 = 보류 아님)
let _lastScanAt = 0;  // 마지막 실제 훑기 시각(보류 앞 — 0 = 이 프로세스에서 아직 없음)

/** 보류 틱 — 처음 본 시각만 남긴다. */
export function noteHeld(now) { if (!_heldSince) _heldSince = now; }

/** 지금 보류 중이면 그 보류의 시작(앞 훑기 시각 — 없으면 처음 본 보류 시각), 아니면 0. 기록을 바꾸지 않는다(스케줄 수정이 읽는다). */
export function heldFromNow() { return _heldSince ? (_lastScanAt || _heldSince) : 0; }

/** 실제 훑기 한 번 — 앞 보류 구간의 시작(heldFromNow 와 같은 값)을 돌려주고 보류 기록을 지운다. */
export function noteScan(now) { const from = heldFromNow(); _heldSince = 0; _lastScanAt = now; return from; }

/**
 * 놓침 사유 — reason(건너뛰기 'skipped' 등 회차가 가진 사유)이 먼저, 보류가 시작될 때(heldFrom) 아직 따라잡을 수 있던 회차면 'held', 아니면 'down'.
 *   경계는 decideFire 와 같다(now - at > catchupMs 면 놓침 ⇔ heldFrom 시각에 따라잡을 수 있었다 = at + catchupMs >= heldFrom).
 */
export function missReasonOf(reason, slotAt, heldFrom, catchupMs) {
  return reason || (heldFrom && slotAt + catchupMs >= heldFrom ? 'held' : 'down');
}

/**
 * 예약 보류 사유 — checks 는 [사유, 오류 판정 함수] 를 틱 순서(그룹 → 원장 → 설정)로. 처음 걸린 사유 · 없으면 null.
 *   판정 함수가 던지면 그 파일을 못 읽은 것으로 본다(돌리지 않는 쪽 · 사유는 그 파일 — 9회차 변이 R03: 예전 판은 던짐을 시험할 수 없는 모양이었다).
 */
export function holdReasonOf(checks) {
  for (const [reason, check] of checks) {
    let bad;
    try { bad = check(); } catch { bad = true; }
    if (bad) return reason;
  }
  return null;
}

export function _resetGroupHoldForTest() { _heldSince = 0; _lastScanAt = 0; }
