/**
 * 모달 · 팝업 안에 두면 ESC 로 닫힌다 — 중첩 모달에서는 **가장 위(마지막에 열린) 모달 하나만** 닫는다.
 *
 * Renders nothing; while mounted, pressing ESC calls onClose. Drop this inside
 * any modal/popup so the Escape key closes it. Mounts/unmounts with the modal,
 * so the listener is active only while the popup is open. 중첩 시 최상단만 반응.
 */
import { useEffect, useRef } from 'react';

// 열려 있는 모달 스택. ESC는 '가장 위(마지막에 열린)' 모달 하나만 닫는다 —
// 중첩 모달(예: 호스트 상세 → 호스트 VM 목록)에서 ESC 한 번에 둘 다 닫히던 버그 방지.
const stack = [];
// 이미 창 하나를 닫은 키 입력 — 위층 창이 먼저 열려 있으면 그 창이 닫힌 직후 같은 입력이 아래 창에 이어 도착한다(그때는 아래 창이 최상단이라 함께 닫힌다).
const used = new WeakSet();

/** @param level 층 — 공용 창 0 · ⌘K 팔레트 1 · 접속 공지 2. 먼저 열렸더라도 위층이 ESC 를 받는다(보이는 순서와 닫히는 순서를 맞춘다). */
export default function EscClose({ onClose, level = 0 }) {
  // onClose를 ref로 최신값 유지 — effect는 '마운트당 1회'만 돌아 stack 순서가 안정적이다.
  // (deps에 onClose를 넣으면 인라인 onClose를 쓴 배경 모달이 리렌더될 때 token이 stack
  //  끝으로 재삽입돼 ESC 대상이 실제 최상단에서 배경 모달로 잘못 넘어간다.)
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const token = { level };
    stack.push(token);
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      // v3.17.3: 한글 조합 중의 ESC 는 조합 취소다 — 모달을 닫아 입력하던 글을 잃게 하지 않는다(keyCode 229 = IME 처리 중).
      if (e.isComposing || e.keyCode === 229) return;
      if (used.has(e)) return;
      if (stack.reduce((top, t) => (!top || t.level >= top.level ? t : top), null) !== token) return; // 최상단 모달이 아니면 무시
      used.add(e);
      e.stopPropagation();
      onCloseRef.current?.();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const i = stack.indexOf(token);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [level]);
  return null;
}
