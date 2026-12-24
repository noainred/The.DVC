/** keyvault/orphansView.js — 등록부에 없는 서버의 비밀번호를 보이는 글(순수). 접속처 표지의 모양은 서버 bmusage/onboard/bindRule.js addrKey(‘주소:포트|계정’). */
import { num } from './kvText.js';

/** ‘주소:포트|계정’ → 표의 칸. 표지가 없으면(예전 판이 적은 줄) ‘모름’. */
export function orphanRows(items) {
  return (Array.isArray(items) ? items : []).map((x) => {
    const s = String(x?.addr || ''); const i = s.indexOf('|');
    return { id: String(x?.id || ''), host: (i < 0 ? s : s.slice(0, i)) || '모름', user: i < 0 ? '모름' : s.slice(i + 1) || '모름', at: Number.isFinite(x?.at) && x.at > 0 ? x.at : null, lost: !!x?.lost };
  });
}
/** ‘모두 고르기’ — 표에 **그린 줄만** 넣고 뺀다. 보지 않은 것까지 고르면 되돌릴 수 없는 지우기가 보지 않은 줄에 간다. 앞서 하나씩 고른 것은 그대로 둔다. */
export function toggleDrawn(picked, drawn) {
  const next = new Set(picked); const all = drawn.length > 0 && drawn.every((id) => next.has(id));
  for (const id of drawn) { if (all) next.delete(id); else next.add(id); }
  return next;
}
/** 머리 칸의 모양 — 그린 줄 가운데 몇이 골라졌나. hidden = 골랐는데 지금 표에 그리지 않은 것. */
export function drawnState(picked, drawn, rows = []) {
  const on = drawn.filter((id) => picked.has(id)).length; const at = new Set(drawn);
  return { all: drawn.length > 0 && on === drawn.length, some: on > 0 && on < drawn.length, hidden: rows.filter((r) => picked.has(r.id) && !at.has(r.id)).length };
}
export const ORPHAN_LIMIT = 200;
/** 지운 뒤의 한 줄 — 그 사이 서버가 돌아왔거나 이미 없어진 것은 지우지 않았다고 말한다. */
export function orphansGoneText(r) {
  const out = [`서버 목록에 없는 비밀번호 ${num(r?.removed)}건을 지웠습니다.`];
  if (r?.kept > 0) out.push(`${num(r.kept)}건은 그 사이 서버가 목록에 돌아왔거나 이미 없어 건드리지 않았습니다.`);
  if (r?.left?.n > 0) out.push(`${num(r.left.n)}건이 남아 있습니다.`);
  return out.join(' ');
}
