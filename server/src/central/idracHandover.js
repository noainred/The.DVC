/**
 * central/idracHandover.js — iDRAC 스캔 대역 '법인 관리' 전환(5-2 · 전환 절차 가)의 순수 판정(v3.125.0 · docs/design/corp-federation-idrac).
 *
 * 흐름: 전환 실행(queued) → 엣지가 대역 요약을 올릴 때 그 응답으로 **한 번** 넘겨줌(sent) → 엣지 저장 회신(saved) → 엣지 자기 스캔이 성공으로 올라오면 전환 완료(managedBy 'corp').
 *   완료 전까지는 중앙 주기 스캔 · 비밀번호가 그대로다. 실패 · 시한 초과면 아무것도 바꾸지 않는다(다시 시작하려면 전환을 다시 누른다 — 자동으로 다시 보내지 않는다).
 */
import { sameCoverage } from '../idrac/iprange.js';

/** 엣지가 가져가기를 기다리는 시한 — 요약 주기(5분)의 6배. */
export const HANDOVER_QUEUE_MS = 30 * 60_000;
/** 넘겨준 뒤 저장 회신을 기다리는 시한. */
export const HANDOVER_REPLY_MS = 15 * 60_000;
const HOUR = 3_600_000;
/** 첫 스캔을 기다리는 시한 — 엣지 스캔 주기의 2배(최소 1시간 · 주기 상한이 30일이라 길면 60일 — 그동안 중앙 스캔은 그대로 돈다). 주기를 모르거나 꺼져 있으면 24시간(법인이 직접 스캔을 누를 시간). */
export function firstScanDeadlineMs(intervalMs) {
  return typeof intervalMs === 'number' && intervalMs > 0 ? Math.max(HOUR, 2 * intervalMs) : 24 * HOUR;
}

/**
 * 지금 단계(순수). 저장된 상태에 시한을 적용한다 — 타이머를 두지 않아 재시작해도 같은 답이다.
 * @returns {null|{phase:'queued'|'sent'|'saved'|'failed', active:boolean, reason:string}}
 */
export function handoverPhase(h, now) {
  if (!h || typeof h !== 'object') return null;
  const fail = (reason) => ({ phase: 'failed', active: false, reason });
  if (h.state === 'queued') return now - h.at > HANDOVER_QUEUE_MS ? fail('엣지가 정해진 시간(30분) 안에 가져가지 않았습니다') : { phase: 'queued', active: true, reason: '엣지가 가져가기를 기다리는 중' };
  if (h.state === 'sent') return now - h.sentAt > HANDOVER_REPLY_MS ? fail('넘겨주었지만 엣지의 저장 회신이 오지 않았습니다(15분)') : { phase: 'sent', active: true, reason: '엣지의 저장 회신을 기다리는 중' };
  if (h.state === 'saved') return now > h.deadline ? fail('정해진 시간 안에 엣지 스캔 성공이 확인되지 않았습니다') : { phase: 'saved', active: true, reason: '엣지의 첫 스캔을 기다리는 중' };
  return fail(String(h.reason || '사유 모름'));
}

/**
 * 저장 회신 뒤 그 엣지 요약의 대역 항목으로 '자기 스캔 성공' 을 판정한다(순수). 모름은 통과가 아니다.
 * @param {object} entry 중앙 항목(handover · ranges · lastRun) @param {object|null} item 엣지 요약의 그 대역 @param {number|null} recvAt 그 요약을 받은 때(중앙 시계)
 * @returns {{ok:true}|{ok:false, hold?:true, why:string}}
 */
export function judgeFirstScan(entry, item, recvAt = null) {
  const h = entry?.handover || {};
  if (!item) return { ok: false, why: '엣지 요약에 그 대역이 아직 올라오지 않았습니다' };
  // 넘겨준 계정이 엣지에서 지워졌거나 비밀번호가 비었으면 마치지 않는다 — 중앙이 지우면 그 계정이 어디에도 남지 않는다.
  // 저장 회신 바로 뒤에는 저장하기 전의 요약이 남아 있다 — 그것으로 '없다' 고 말하지 않는다.
  if (recvAt != null && h.savedAt && recvAt <= h.savedAt) return { ok: false, why: '엣지의 첫 스캔을 기다리는 중' };
  if (item.holds !== 1) return { ok: false, hold: true, why: '전환 보류 — 넘겨준 계정 가운데 엣지에 지금 없는 것이 있습니다(법인 포탈에서 계정을 확인하세요)' };
  if (item.rangesTruncated) return { ok: false, hold: true, why: '전환 보류 — 엣지 요약이 상한 때문에 잘려 대역을 견줄 수 없습니다' };
  if (!sameCoverage(entry.ranges, item.ranges)) return { ok: false, hold: true, why: '전환 보류 — 엣지의 대역이 넘겨준 대역과 다릅니다(사람이 확인해야 합니다)' };
  if (item.enabled === false) return { ok: false, hold: true, why: '전환 보류 — 엣지에서 이 대역이 꺼져 있습니다' };
  const l = item.last;
  // 시각이 아니라 **번호**로 견준다 — 엣지는 대역을 스캔하기 직전에 읽은 항목의 넘겨주기 번호를 결과에 남긴다. 시계 어긋남 · 저장 전에 시작한 주기 · 옛 계정으로 돈 스캔은 번호가 다르다.
  if (!l || !h.reqId || l.req !== h.reqId) return { ok: false, why: '엣지의 첫 스캔을 기다리는 중' };
  // 자기 비밀번호로 등록된 장비(일괄 변경이 난수로 바꾼 iDRAC 등)가 대역 비밀번호를 거부한 것은 넘겨준 계정의 잘못이 아니다. 빼지 않으면 난수 비밀번호를 쓰는 대역은 전환되지 않는다.
  const fails = Math.max(0, (l.authFailed || 0) - (l.ownFailed || 0)) + (l.authSkipped || 0);
  if (l.state === 'auth' || fails > 0) return { ok: false, hold: true, why: `전환 보류 — 엣지 스캔 인증 실패 ${fails}대` };
  if (l.state === 'stopped') return { ok: false, hold: true, why: '전환 보류 — 엣지에서 스캔을 중지했습니다' };
  if (l.state !== 'ok') return { ok: false, hold: true, why: '전환 보류 — 엣지 스캔 실패' };
  if (l.found == null || l.authFailed == null) return { ok: false, hold: true, why: '전환 보류 — 엣지 스캔 결과 수를 모릅니다' };
  // 엣지가 그 망에 닿지 못하면 '0대' 로 끝난다 — 전환을 시작할 때 중앙이 0대로 알고 있던 대역(wasEmpty)이 아니면 성공으로 보지 않는다.
  // 자기 비밀번호로 등록된 장비(주기 스캔이 일부러 로그인하지 않은 own · 대역 비밀번호를 거부한 ownFailed)가 있으면 빈 대역이 아니다 — 엣지가 자기 등록부로 수집하는 장비라 ‘찾지 못했다’ 고 말하면 거짓이고, 그 대역은 영영 전환되지 않는다.
  if (l.found === 0 && !l.own && !l.ownFailed && !h.wasEmpty) return { ok: false, hold: true, why: '전환 보류 — 엣지 스캔이 서버를 하나도 찾지 못했습니다(빈 대역이 맞으면 중앙 스캔도 0대로 끝난 뒤 전환을 취소하고 다시 시작하세요)' };
  return { ok: true };
}

/** 중앙의 마지막 스캔이 '서버 없음' 을 온전히 확인했는가 — 인증 실패 · 계정 없음 · 중지 · 오류 · 대기로 0대인 것은 확인이 아니다. 전환을 시작할 때 한 번 본다(전환 중의 중앙 결과도 같은 엣지가 돌린 것이라 그 뒤의 값은 근거가 되지 않는다). */
export function knownEmpty(r) {
  return !!r && r.found === 0 && !r.error && !r.pending && !r.held && !r.stopped && !r.authFailed && !r.authSkipped && !r.noCreds && !r.ownPassword;
}

/** 화면에 실을 넘겨주기 상태(비밀 · 내부 번호 없음) 또는 null. */
export function handoverView(entry, item, now, recvAt = null) {
  const p = handoverPhase(entry?.handover, now);
  if (!p) return null;
  let { reason } = p; let hold = false;
  if (p.phase === 'saved') { const j = judgeFirstScan(entry, item, recvAt); if (!j.ok) { reason = j.why; hold = !!j.hold; } else reason = '엣지 스캔 성공 — 다음 요약에서 전환을 마칩니다'; }
  // 시한을 넘겼으면 마지막으로 막고 있던 까닭을 함께 말한다.
  if (p.phase === 'failed' && entry.handover.state === 'saved') { const j = judgeFirstScan(entry, item, recvAt); if (j.hold) reason += `(${j.why.replace(/^전환 보류 — /, '')})`; }
  return { phase: p.phase, active: p.active, hold, reason, agent: String(entry.handover.agent || ''), at: entry.handover.at || null,
    ...(item?.copy ? { edgeCopy: true } : {}), ...(entry.handover.edited ? { edited: true } : {}) };   // edgeCopy = 중앙이 넣어 준 사본이 엣지에 지금 있다(스스로 스캔한다)
}
