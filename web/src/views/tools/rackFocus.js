// 랙 화면 초점 복구 — 32회차 R32W-1~4(30 · 31 · 32회차에 거듭 나온 같은 갈래의 구조 수정).
//
//   갈래: 누른 단추가 그 결과로 사라지면(판 상세 · 목록 '다시 시도' · 장비 빼기 · 데모 받아들이기 · 고른 기록 지우기 실패 · 창을 연 단추가 그 저장으로 지워짐 …)
//   키보드 초점이 문서(body)로 빠져 다음 Tab 이 창 뒤 · 페이지 처음으로 갔다. 30회차(확인 단계) · 31회차(잠금 단추 · 랙 종류 지우기)는 자리마다 고쳤고,
//   그 땜질 하나(31회차 — 지운 뒤 조건 없이 이름 칸으로)는 그 사이 사용자가 옮긴 초점을 빼앗아 다음 글자가 엉뚱한 칸에 들어갔다(R32W-3).
//   그래서 자리마다 붙이지 않고 **규칙 하나**로 둔다: 랙 화면 뿌리에서 **초점을 가진 요소가 지워져 초점이 body 로 빠졌을 때만** 가장 가까운 복구 자리
//   (`data-focus-rescue` 를 단 조상)로 옮긴다.
//   · 사용자 · 다른 코드가 이미 초점을 옮겼으면(초점이 body 가 아님) 아무것도 하지 않는다 — 빼앗지 않는다.
//   · 사용자가 배경을 눌러 스스로 초점을 뺐으면(요소는 남아 있음) 잊는다 — 나중에 그 요소가 지워져도 옮기지 않는다.
//   · 창(role=dialog) 안에서 잃었으면 그 창 안의 자리만 본다. 창이 닫혀 사라졌으면 창을 연 자리로 되돌리는 쪽(`restoreFocusAfterClose`)이 맡는다 —
//     연 요소가 그 저장으로 지워졌으면(R32W-2) 연 때 적어 둔 그 요소의 복구 자리로.
//   · 복구 자리는 평소 초점을 받지 않는 칸(div)이다 — 옮길 때만 tabindex=-1 을 붙이고 초점이 떠나거나 그 칸 안을 누르면 뗀다(평소 누름 · 끌기에는 영향 없음 — 34회차 정정: 누를 때 떼기 전에는 복구한 칸이 누름을 붙들었다). 화면은 굴리지 않는다.
//     자리 값에 요소 id 를 주면 그 칸으로 옮긴다(랙 종류 창 — 이름 칸).
//   Chromium 은 초점을 가진 요소를 지울 때 focusout 을 낸다(153 실측) — 내지 않는 브라우저는 MutationObserver 로 같은 판정을 한다.
//   33회차(32회차 수정이 만든 것 셋 — R33W-1~3):
//   · 본문에서 잃은 초점은 **뿌리로 옮기지 않는다**(R33W-1): 뿌리로 옮기면 다음 Tab 이 화면 처음('법인' 고르기)으로 가고 화면이 맨 위로 굴렀다 —
//     옮기지 않으면 Chromium 이 지운 자리를 Tab 시작점으로 기억해 바로 아래로 이어 간다(32회차 전 동작). 그래서 배너 · 알림 · 본문을 감싼 자리를 따로 둔다(`RackTool.jsx`).
//     창을 닫은 뒤 되돌리기(`restoreFocusAfterClose`)는 뿌리를 쓴다 — 창은 문서 끝에 그려져 body 에 두면 다음 Tab 이 페이지 처음(사이드바)으로 간다.
//   · 붙인 tabindex 는 **초점이 정말 떠날 때만** 뗀다(R33W-2): 브라우저 탭 · 창을 잠깐 떠날 때도 blur 가 나는데 그때 떼면 Chromium 이 초점을 body 로 내려
//     돌아왔을 때 초점이 없었다 — blur 안에서 activeElement 가 그 칸이면(창을 떠남) 남긴다.
//   · 훅의 콜백 ref 는 **한 번만 만든다**(R33W-3 — `useState`): 렌더마다 바뀌면 React 가 앞 ref(null) → 새 ref(el) 를 불러 기억(마지막 초점 요소)을 잃고
//     지워진 단추를 잊어 복구가 통째로 꺼졌다(시험 101건이 통과한 채).
//   34회차(R34W-3 — 32회차가 만든 것): 붙인 tabindex 는 그 칸 안을 **마우스로 누르는 순간**에도 뗀다 — 남기면 칸이 누른 글자 대신 초점을 붙들어
//     다음 Tab 이 누른 자리 다음이 아니라 칸의 처음으로 갔다.
//   판정 함수는 DOM 최소 면(parentElement · getAttribute · isConnected · contains · activeElement)만 써 가짜 요소로 시험한다(`rackFocus1208.test.js`) — 실제 동작은 Chromium 확인.
import { useState } from 'react';

export const RESCUE_ATTR = 'data-focus-rescue';

/** el 이 든 창(role=dialog) — 없으면 null. */
export function dialogOf(el) {
  for (let n = el; n; n = n.parentElement) if (n.getAttribute?.('role') === 'dialog') return n;
  return null;
}

/**
 * el 에서 위로 root 까지의 복구 자리(안쪽부터). el 이 창 안이면 그 창 안의 자리만(창 밖 자리로 옮기면 열린 창 뒤로 초점이 나간다 —
 * 창이 닫혀 사라졌으면 그 자리들도 함께 사라져 아무 데로도 옮기지 않는다: 연 자리로 되돌리는 쪽(`restoreFocusAfterClose`)이 맡는다).
 * @returns {Element[]}
 */
export function rescueChain(el, root) {
  const dialog = dialogOf(el);
  const chain = [];
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    if (n.hasAttribute?.(RESCUE_ATTR)) chain.push(n);
    if (n === dialog || n === root) break;
  }
  return chain;
}

/** 초점을 잃었는가 — 문서 몸(body) · 뿌리 · 없음. */
export function focusLost(doc) {
  const a = doc?.activeElement;
  return !a || a === doc.body || a === doc.documentElement;
}

/** chain 에서 아직 붙어 있는 첫 자리 → 옮길 요소(자리 값이 id 면 그 칸 — 자리 안에 있고 잠기지 않았을 때 · 아니면 자리 자체). */
export function rescueTargetOf(chain, doc) {
  for (const a of chain || []) {
    if (!a?.isConnected) continue;
    const id = a.getAttribute?.(RESCUE_ATTR);
    if (id) {
      const t = doc?.getElementById?.(id);   // 문서에 붙은 요소만 돌려준다
      if (t && !t.disabled && a.contains?.(t)) return t;
    }
    return a;
  }
  return null;
}

/** el 로 초점을 옮긴다 — 평소 초점을 받지 않는 칸이면 tabindex=-1 을 잠깐 붙이고 초점이 떠나면 뗀다. 화면은 굴리지 않는다. */
export function moveFocus(el) {
  if (typeof el?.focus !== 'function') return false;
  if (!el.hasAttribute?.('tabindex') && !(el.tabIndex >= 0)) {
    el.setAttribute('tabindex', '-1');
    const release = () => {
      el.removeEventListener?.('blur', off);
      el.removeEventListener?.('pointerdown', release, true);
      el.removeAttribute('tabindex');
    };
    // 33회차 R33W-2: 창 · 탭을 떠난 blur(activeElement 가 그대로 이 칸)에는 떼지 않는다 — 떼면 Chromium 이 초점을 body 로 내린다
    const off = () => { if (el.ownerDocument?.activeElement !== el) release(); };
    el.addEventListener?.('blur', off);
    // 34회차 R34W-3(32회차가 만든 것 — 재현): 이 칸 안을 마우스로 누르면 **누르는 순간** 뗀다 — 남겨 두면 칸이 '가장 가까운 초점 받는 조상' 이 되어
    //   글자를 눌러도 칸이 초점을 붙들고(테두리가 본문 전체에 남음) 다음 Tab 이 누른 자리 다음이 아니라 칸의 처음으로 갔다(복구 없는 화면은 누른 자리 다음으로).
    //   누르기 기본 동작(초점 옮김 · Tab 시작점)보다 먼저 떼야 해서 pointerdown(캡처)이다.
    el.addEventListener?.('pointerdown', release, true);
  }
  el.focus({ preventScroll: true });
  return true;
}

/**
 * root 안에서 초점을 가진 요소가 지워져 초점이 body 로 빠지면 가까운 복구 자리로 옮긴다. 떼는 함수를 돌려준다.
 * @param {Element} root
 * @param {{ MutationObserver?: Function, later?: (fn: Function) => void }} [env]  시험용
 */
export function attachFocusRescue(root, env = {}) {
  const doc = root?.ownerDocument;
  if (!root || !doc) return () => {};
  const MO = env.MutationObserver ?? globalThis.MutationObserver;
  const later = env.later ?? ((fn) => { setTimeout(fn, 0); });
  let last = null;    // 마지막으로 초점을 가졌던 요소
  let chain = null;   // 그 요소의 복구 자리 사슬(초점을 받을 때 적어 둔다 — 지워진 뒤에는 조상을 알 수 없다)
  const forget = () => { last = null; chain = null; };
  const check = () => {
    if (!last) return;
    if (last.isConnected) {   // 남아 있다 — 사용자가 배경을 눌러 초점을 뺐으면 잊는다(브라우저 창을 떠난 것은 activeElement 가 그대로라 남긴다)
      if (focusLost(doc)) forget();
      return;
    }
    if (!focusLost(doc)) { forget(); return; }   // 이미 다른 곳에 있다(뿌리 밖 포함) — 빼앗지 않는다
    const t = rescueTargetOf(chain, doc);
    forget();
    if (t) moveFocus(t);
  };
  // 33회차 R33W-1: 본문에서는 뿌리를 빼고 본다 — 가까운 자리가 없으면 옮기지 않는다(브라우저의 Tab 시작점이 지운 자리 근처로 이어 간다)
  const onIn = (e) => { last = e.target; chain = rescueChain(e.target, root).filter((n) => n !== root); };
  const onOut = () => { later(check); };
  const mo = typeof MO === 'function' ? new MO(() => { if (last && !last.isConnected) check(); }) : null;
  root.addEventListener('focusin', onIn);
  root.addEventListener('focusout', onOut);
  mo?.observe(root, { childList: true, subtree: true });
  return () => {
    root.removeEventListener('focusin', onIn);
    root.removeEventListener('focusout', onOut);
    mo?.disconnect();
    forget();
  };
}

/** 창을 열 때 — 연 요소와 그 복구 자리 사슬을 적어 둔다(닫은 뒤 그 요소가 사라졌을 때 쓸 곳). */
export function openerOf(doc, root) {
  const el = doc?.activeElement ?? null;
  return { el, chain: el ? rescueChain(el, root) : [] };
}

/**
 * 창을 닫은 뒤 — 연 요소로 되돌린다(2회차 점검 화면 6). 그 요소가 사라졌으면(그 저장으로 지워짐 — 32회차 R32W-2) 연 때 적어 둔 복구 자리로 —
 * 초점을 잃었을 때만(그 사이 사용자가 옮긴 초점은 빼앗지 않는다).
 * @returns {'opener'|'rescue'|null}
 */
export function restoreFocusAfterClose(saved, doc) {
  const el = saved?.el;
  if (el && el !== doc?.body && el.isConnected && typeof el.focus === 'function') { el.focus(); return 'opener'; }
  if (!focusLost(doc)) return null;
  const t = rescueTargetOf(saved?.chain, doc);
  return t && moveFocus(t) ? 'rescue' : null;
}

/**
 * 뿌리에 거는 콜백 ref 한 벌(순수 — 시험은 `attach` 를 바꿔 센다). 같은 요소를 다시 받으면 그대로 둔다(떼었다 붙이면 마지막 초점 요소 기억을 잃는다).
 * @returns {{ ref: (el: Element | null) => void, rootRef: { current: Element | null } }}
 */
export function rescueRefOf(attach = attachFocusRescue) {
  const rootRef = { current: null };
  let detach = null;
  const ref = (el) => {
    if ((el ?? null) === rootRef.current) return;
    detach?.();
    detach = null;
    rootRef.current = el ?? null;
    if (el) detach = attach(el);
  };
  return { ref, rootRef };
}

/**
 * 랙 화면 뿌리에 거는 훅 — 콜백 ref 와 뿌리 요소 ref 를 돌려준다(뿌리가 조기 return 뒤에만 그려져도 붙었다 떨어진다).
 * ref 는 처음 한 번만 만든다(`useState` 초깃값 — 33회차 R33W-3: 렌더마다 새 함수면 React 가 ref 를 떼었다 붙여 복구가 꺼진다).
 * @returns {[(el: Element | null) => void, { current: Element | null }]}
 */
export function useFocusRescue() {
  const [r] = useState(rescueRefOf);
  return [r.ref, r.rootRef];
}
