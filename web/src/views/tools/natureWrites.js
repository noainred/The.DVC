/**
 * views/tools/natureWrites.js — VM 성격 지정 쓰기의 상태 한 벌: 판(version) · 진행 중(pending) · 결과 알림(notice)(디버깅 2회차 구조 · 3회차에 진행 중 · 계정별로 넓힘).
 *   VM 목록 지정 칸(NaturePanel) · 수동 지정 목록(NatureList)의 쓰기는 모두 beginNatureWrite → finishNatureWrite 로만 지난다.
 *   예전에는 각 컴포넌트의 상태(notice · msg · busy)에만 있어
 *     · 저장이 끝나기 전에 '수동 지정' 칩 · 범위(vCenter)를 바꾸면 컴포넌트가 내려가며 거절 사유가 사라졌고(무음 거절),
 *     · 지정 목록에서 바꾼 뒤 VM 목록이 · VM 목록에서 바꾼 뒤 지정 목록이 다시 받지 않아 수가 어긋났고,
 *     · 목록을 다시 받는 동안 옛 판으로 다시 보내 본인 첫 요청 때문에 '다른 사람이 바꿨습니다' 가 났고,
 *     · 저장하는 동안 보기를 오가면 '저장하는 중' 이 풀려(컴포넌트의 busy) 같은 저장을 또 보낼 수 있었다(3회차).
 *   version — 쓰기(성공 · 결과 모름 · 목록을 다시 받아야 하는 거절)마다 1 오른다. 두 목록의 조회 열쇠에 넣어 함께 다시 받고,
 *     그 판의 새 목록이 오기 전에는 저장 · 고르기를 잠근다(옛 판으로 보내지 않게). 계정과 무관하다(목록이 바뀐 것은 누구에게나 같다).
 *   pending — { kind: 'set'|'revert'|'review', id } 하나. 있는 동안 두 화면의 쓰기 단추를 함께 잠근다. 요청에는 시한이 있어(api.sendJsonStatus) 언젠가 끝난다.
 *   notice — { ok, text, refused?, next?, refetch, id } — 쓰기의 결과(사실)만. '목록을 다시 받았습니다' 는 여기 적지 않는다: 목록이 정말 다시 왔는지는 그 화면만 안다(guestOsActualText.noticeTail ·
 *     refetch — 이 쓰기 뒤 목록을 다시 받는가 · next — 목록이 오면 보일 다음 할 일). 새 쓰기를 시작하면 비우고, 사용자가 칸을 스스로 닫으면(취소 · 선택 풀기) 거절 알림을 비우고, Guest OS 도구를 떠나면 비운다.
 *   pending · notice 는 **보낸 사람**(로그인 이름)의 것이다 — 저장 중에 로그아웃하고 다른 사람이 로그인하면 앞사람의 결과가 보이지 않는다(3회차).
 */
import { useState, useEffect } from 'react';
import { getCurrentUser } from '../../api.js';

let version = 0;
let seq = 0;
const notices = new Map(); const pendings = new Map();   // 로그인 이름 → 그 사람의 알림 · 진행 중인 쓰기
const subs = new Set();
const emit = () => { for (const f of [...subs]) { try { f(); } catch { /* 구독자 오류는 다른 구독자를 막지 않는다 */ } } };
const ownerNow = () => String(getCurrentUser()?.username || '');   // 인증을 끈 단일 사용자 모드는 ''

/** 지금 상태({ version, notice, pending }) — 알림 · 진행 중은 지금 로그인한 사람의 것만. */
export function natureWritesNow() { const o = ownerNow(); return { version, notice: notices.get(o) || null, pending: pendings.get(o) || null }; }

/**
 * 쓰기를 시작한다 — 지난 알림을 비우고 진행 중으로 적는다. 앞의 쓰기가 끝나지 않았으면 null(보내지 않는다 — 부르는 쪽은 아무것도 하지 않는다).
 * @param {'set'|'revert'|'review'} kind
 */
export function beginNatureWrite(kind) {
  const owner = ownerNow();
  if (pendings.has(owner)) return null;
  seq += 1;
  const tk = Object.freeze({ kind, owner, id: seq });
  pendings.set(owner, tk); notices.delete(owner);
  emit();
  return tk;
}
/**
 * 쓰기 결과를 싣고 진행 중을 푼다. bump — 목록을 다시 받아야 하는가(성공 · 결과 모름 · 판이 바뀜 · 목록 표지가 옛것일 수 있는 거절).
 * @param {{ kind:string, owner:string, id:number }} tk  beginNatureWrite 가 준 것
 * @param {{ ok:boolean, text:string, refused?:boolean, next?:string }} notice
 */
export function finishNatureWrite(tk, notice, { bump = true } = {}) {
  if (pendings.get(tk.owner) === tk) pendings.delete(tk.owner);
  if (bump) version += 1;
  seq += 1;
  if (notice) notices.set(tk.owner, Object.freeze({ ...notice, refetch: !!bump, id: seq }));
  emit();
}
/** 목록만 다시 받는다('목록 다시 받기' — 이 화면들은 스스로 다시 받지 않는다). 알림은 그대로 둔다. */
export function refetchNatureLists() { version += 1; emit(); }
/** 지금 로그인한 사람의 알림을 비운다(pred 가 있으면 맞는 알림만 — 예: 거절 알림만). */
export function clearNatureNotice(pred) {
  const o = ownerNow(); const x = notices.get(o);
  if (!x || (pred && !pred(x))) return;
  notices.delete(o); emit();
}
export function subscribeNatureWrites(fn) { subs.add(fn); return () => { subs.delete(fn); }; }

/** 화면 훅 — 상태가 바뀌면 다시 그린다(값은 늘 지금 상태를 읽는다). */
export function useNatureWrites() {
  const [, setTick] = useState(0);
  useEffect(() => subscribeNatureWrites(() => setTick((x) => x + 1)), []);
  return natureWritesNow();
}
/** 화면 훅 — 도구를 떠날 때 그 사람의 알림을 비운다. 이름은 그릴 때 잡아 둔다(로그아웃으로 내려갈 때는 로그인 이름이 이미 없다). */
export function useClearNatureNoticeOnLeave() {
  const owner = ownerNow();
  useEffect(() => () => { if (notices.delete(owner)) emit(); }, [owner]);
}

/** 시험 — 처음 상태로. */
export function _resetNatureWritesForTest() { version = 0; seq = 0; notices.clear(); pendings.clear(); subs.clear(); }
