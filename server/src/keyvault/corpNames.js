/**
 * keyvault/corpNames.js — 가져오기 파일의 **법인 칸** 읽기와 쓰기(설계 docs/design/key-vault/README.md §12). 양식 · 내보내기가 적은 글을 판정이 같은 법인으로 읽는지를 한 곳에서 정한다.
 *
 *  · 글자 그대로 맞는 키가 먼저다. 대소문자만 다른 키와 이름은 **같은 무게**로 본다 — 서로 다른 법인을 가리키면 여럿이다(법인 A 의 이름이 법인 B 의 키와 같을 때 A 의 비밀번호가 B 의 같은 이름 서버에 들어갔다 — 재현).
 *  · 글자 그대로의 키가 다른 법인의 이름이기도 하면 {id, also} — 부르는 쪽이 사람에게 묻는다.
 */
import { listDatacenters } from '../datacenter/store.js';
import { guardCell, unguardCell } from '../util/csv.js';

const lc = (v) => String(v ?? '').trim().toLowerCase(); const add = (m, k, v) => { const xs = m.get(k); if (xs) xs.push(v); else m.set(k, [v]); };
/** 칸에 그대로 적을 수 없는 이름 — # 로 시작하면 가져오기가 설명 줄로 읽는다. */
const unwritable = (s) => /^\s*#/.test(s) || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(s);

/** 양식의 칸에 적은 글을 가져오기가 읽은 모양 — 내보낼 때 붙이고 읽을 때 떼는 작은따옴표를 지난다. 이름이 처음부터 작은따옴표와 = 로 시작하면 다른 글자가 된다(다른 법인 · 서버로 읽혔다 — 재현). */
export const readBack = (text) => unguardCell(guardCell(text)).trim();

/** @returns {{nameOf:(id:string)=>string|undefined, names:Map<string,string>, corpOf:(text:string)=>null|string|{many:string[]}|{id:string, also:string[]}, textOf:(id:string)=>string}} */
export function corpNames() {
  const names = new Map(); const keys = new Map(); const byName = new Map();
  for (const d of listDatacenters()) { const id = String(d.id); names.set(id, String(d.name || d.id)); add(keys, lc(id), id); if (lc(d.name)) add(byName, lc(d.name), id); }
  const corpOf = (text) => {
    const s = String(text ?? '').trim(); const named = byName.get(lc(s)) || []; if (names.has(s)) { const also = named.filter((x) => x !== s); return also.length ? { id: s, also } : s; }
    const xs = [...new Set([...(keys.get(lc(s)) || []), ...named])]; return !xs.length ? null : xs.length === 1 ? xs[0] : { many: xs };
  };
  /** 파일에 적을 글 — 이름이 바로 그 법인 하나로 읽힐 때만 이름, 아니면 키. */
  const textOf = (id) => { const n = names.get(id); return n && !unwritable(n) && corpOf(readBack(n)) === id ? n : id; };
  return { names, nameOf: (id) => names.get(id), corpOf, textOf };
}
