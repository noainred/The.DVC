/**
 * keyvault/kvNotices.js — 키볼트의 알림 줄. 목록을 화면 밖(모듈)에 둔다: 저장은 확인 로그인 때문에 수십 초 걸릴 수 있고, 그 사이 키볼트를 떠나면 답을 받을 자리가 없어져 거절된 저장을 된 줄 안다.
 *
 *  · 실패 · 주의는 사람이 닫을 때까지 남는다(키볼트를 떠났다 와도). 성공 · 안내만 다음 것으로 바뀐다 — 성공 한 줄이 앞의 실패를 지우면 저장되지 않은 것을 모른다.
 *  · 떠나 있는 동안 온 것은 아직 보지 못한 것이라 서로 지우지 않는다 — 다음에 키볼트를 열 때 함께 보인다.
 *  · 로그아웃 · 계정 전환 때 비운다(accountReset.js). 그 전에 떠난 화면의 답이 늦게 와도 버린다 — 다음 사람에게 앞사람의 계정 이름을 보이지 않게.
 *  · 첫 화면 묶음이 accountReset.js 를 거쳐 이 파일을 읽는다 — 다른 것을 import 하지 않는다.
 */
const STAYS = new Set(['bad', 'warn']); const sameAs = (m) => (x) => x.tone === m.tone && x.text === m.text;
/** 알림 하나를 더한 목록 — 같은 말이 다시 오면 맨 뒤로 옮긴다(두 줄로 늘리지 않는다). */
export function pushNotice(list, { id, text, tone = 'muted', tag } = {}) {
  const cur = Array.isArray(list) ? list : []; if (!text) return cur;
  const m = { id, text: String(text), tone, ...(tag ? { tag } : {}) }; return [...cur.filter((x) => STAYS.has(x.tone) && !sameAs(m)(x)), m];
}
export const dropNotice = (list, id) => (list || []).filter((x) => x.id !== id);
/** 읽어 주는 방식 — 실패 · 주의는 바로 읽고(alert), 나머지는 하던 말이 끝난 뒤(status). */
export const noticeRole = (tone) => (STAYS.has(tone) ? 'alert' : 'status');

let list = []; let seq = 0; let login = 0; let load = null; const subs = new Set();
function put(next) { if (next.length === list.length && next.every((x, i) => x === list[i])) return; list = next; for (const f of [...subs]) f(); }
export const notices = () => list;
/** 열린 화면이 지켜본다(useSyncExternalStore). 화면이 닫히면 이미 본 성공 · 안내만 치운다. */
export function watchNotices(fn) { subs.add(fn); return () => { subs.delete(fn); if (!subs.size) put(list.filter((x) => STAYS.has(x.tone))); }; }
/** 이 로그인의 say(글, 색, 표지) — 화면을 떠난 뒤에 불러도 남고, 로그아웃 · 계정 전환 뒤에 부르면 버린다. 표지 — 그 글이 시킨 일을 했을 때 치우려고(dropSaid). */
export function noticeSayer() {
  const mine = login;
  return (text, tone = 'muted', tag = '') => { if (mine !== login || !text) return; seq += 1; const m = { id: seq, text: String(text), tone, ...(tag ? { tag } : {}) }; put(subs.size ? pushNotice(list, m) : [...list.filter((x) => !sameAs(m)(x)), m]); };
}
/** 할 일을 말한 알림을 그 일을 한 뒤에 치운다(‘접속 시험을 돌리세요’ 가 시험이 끝난 뒤에도 남아 있었다). 실패 · 주의는 사람이 닫을 때까지 둔다. */
export const dropSaid = (tag) => put(list.filter((x) => x.tag !== tag || STAYS.has(x.tone)));
export const closeNotice = (id) => put(dropNotice(list, id));
export function clearNotices() { login += 1; put([]); }

/** 지금 열린 키볼트 화면의 다시 읽기 — 앞 화면에서 보낸 저장이 돌아온 뒤에 끝나도 지금 화면이 새 값을 읽게. */
export function openVault(fn) { load = fn; return () => { if (load === fn) load = null; }; }
export const reloadVault = () => load?.();
