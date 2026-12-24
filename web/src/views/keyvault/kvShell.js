/**
 * keyvault/kvShell.js — 키볼트 껍데기(KeyVaultSettings.jsx)의 판정(순수): 열어 둔 폼과 고른 칸 · 주소에 적는 대상.
 *
 *  · 계정 추가 폼은 고른 칸(법인 · 구분)으로 시작한다. 칸을 옮기면 닫는다 — 남겨 두면 보고 있는 법인과 저장되는 법인이 다르다.
 *    고치기와 대상 하나의 전용 계정은 자리가 폼에 정해져 있어 그대로 둔다.
 *  · 주소의 대상은 지금 연 대상이다. 닫으면 주소에서도 뺀다(새로 고칠 때 닫은 것이 다시 열리지 않게).
 */
import { kvHref } from './kvText.js';

/** 칸을 옮길 때 닫아야 할 폼인가. */
export function closesForm(form, prev, next) {
  if (!form || form.account || form.ref || !prev || !next) return false;
  return prev.corp !== next.corp || prev.kind !== next.kind;
}
/** 지금 고른 칸이 이 대상을 담고 있는가 — ‘전체’ 이거나 그 구분, 또는 그 바탕. */
export const coversTarget = (sel, t) => !!sel && !!t && sel.corp === t.corp && (sel.kind === '' || sel.kind === t.kind || sel.kind === t.base);
/** 연 대상에 맞춰 옮겨 갈 칸(이미 담고 있거나 대상을 못 읽었으면 null — 옮기지 않는다). */
export const cellForTarget = (sel, t) => (!t || typeof t.corp !== 'string' || !t.kind || coversTarget(sel, t) ? null : { corp: t.corp, kind: t.kind });

/** 계정 탭의 주소 — 연 대상이 있으면 그 대상까지. */
export const accountsHash = (ref) => (ref ? kvHref(ref) : '#/settings/key-vault/accounts');
