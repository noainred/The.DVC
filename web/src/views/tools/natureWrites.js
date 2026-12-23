/**
 * views/tools/natureWrites.js — VM 성격 지정 쓰기 결과 알림 · 판(version) 한 벌(디버깅 2회차 · 구조 재설계).
 *   VM 목록 지정 칸(NaturePanel) · 수동 지정 목록(NatureList)이 같은 곳에 결과를 싣고, 화면(GuestOsActual)이 어느 보기에서든 그 알림을 그린다.
 *   예전에는 결과 글이 각 컴포넌트의 상태(notice · msg · 칸 안 err)에만 있어
 *     · 저장이 끝나기 전에 '수동 지정' 칩 · 범위(vCenter)를 바꾸면 컴포넌트가 내려가며 거절 사유가 사라졌고(무음 거절),
 *     · 지정 목록에서 바꾼 뒤 VM 목록이 · VM 목록에서 바꾼 뒤 지정 목록이 다시 받지 않아 수가 어긋났고,
 *     · 목록을 다시 받는 동안 옛 판으로 다시 보내 본인 첫 요청 때문에 '다른 사람이 바꿨습니다' 가 났다.
 *   version — 쓰기(성공 · 결과 모름 · 목록을 다시 받아야 하는 거절)마다 1 오른다. 두 목록의 조회 열쇠에 넣어 함께 다시 받고,
 *     그 판의 새 목록이 오기 전에는 저장 · 고르기를 잠근다(옛 판으로 보내지 않게).
 *   notice — { ok, text, refused?, id }. 새 쓰기를 시작하면 비우고, 사용자가 칸을 스스로 닫으면(취소 · 선택 풀기) 거절 알림을 비우고,
 *     Guest OS 도구를 떠나면 비운다(GuestOs 가 내려갈 때).
 */
import { useState, useEffect } from 'react';

let state = Object.freeze({ version: 0, notice: null });
const subs = new Set();
let seq = 0;
const emit = () => { for (const f of [...subs]) { try { f(); } catch { /* 구독자 오류는 다른 구독자를 막지 않는다 */ } } };

/** 지금 상태({ version, notice }). */
export const natureWritesNow = () => state;

/**
 * 쓰기 결과 하나를 싣는다. bump — 목록을 다시 받아야 하는가(성공 · 결과 모름 · 판이 바뀜 · 목록 표지가 옛것일 수 있는 거절).
 * @param {{ ok:boolean, text:string, refused?:boolean }} notice
 */
export function publishNatureResult(notice, { bump = true } = {}) {
  seq += 1;
  state = Object.freeze({ version: state.version + (bump ? 1 : 0), notice: notice ? Object.freeze({ ...notice, id: seq }) : null });
  emit();
}
/** 알림을 비운다(pred 가 있으면 맞는 알림만 — 예: 거절 알림만). */
export function clearNatureNotice(pred) {
  if (!state.notice || (pred && !pred(state.notice))) return;
  state = Object.freeze({ version: state.version, notice: null });
  emit();
}
export function subscribeNatureWrites(fn) { subs.add(fn); return () => { subs.delete(fn); }; }

/** 화면 훅 — 상태가 바뀌면 다시 그린다(값은 늘 지금 상태를 읽는다). */
export function useNatureWrites() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeNatureWrites(() => setTick((x) => x + 1)), []);
  return state;
}

/** 시험 — 처음 상태로. */
export function _resetNatureWritesForTest() { state = Object.freeze({ version: 0, notice: null }); subs.clear(); seq = 0; }
