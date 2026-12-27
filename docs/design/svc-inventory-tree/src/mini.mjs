// 작은 틀 엔진 — tree.html 의 sc-for · sc-if · {{ 빈칸 }} 을 값으로 풀어 정적 HTML 로 만든다(정적 보드 · 로컬 미리 보기용. 캔버스의 실제 런타임이 아니다).
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export function parse(src) {
  const re = /<(\/?)(sc-for|sc-if)\b([^>]*)>/g; const root = { kids: [] }; const st = [root]; let last = 0; let m;
  while ((m = re.exec(src))) {
    const top = st[st.length - 1]; if (m.index > last) top.kids.push(src.slice(last, m.index)); last = re.lastIndex;
    if (m[1]) st.pop(); else { const a = {}; for (const x of m[3].matchAll(/([\w-]+)="([^"]*)"/g)) a[x[1]] = x[2]; const n = { tag: m[2], a, kids: [] }; top.kids.push(n); st.push(n); }
  }
  if (last < src.length) root.kids.push(src.slice(last)); if (st.length !== 1) throw new Error('sc-* 짝이 맞지 않는다'); return root;
}
const look = (path, sc) => { path = path.trim(); if (path === 'true') return true; if (path === 'false') return false; const [h, ...r] = path.split('.'); let v; for (let i = sc.length - 1; i >= 0; i--) if (h in sc[i]) { v = sc[i][h]; break; } for (const k of r) v = v == null ? undefined : v[k]; return v; };
function text(s, sc) {
  s = s.replace(/\s(on[A-Z]\w+)="\{\{[^}]+\}\}"/g, '');   // 이벤트 속성은 뺀다
  return s.replace(/\{\{([^}]+)\}\}/g, (_, p) => { const v = look(p, sc); return v == null || v === false ? '' : esc(v); });
}
export function run(n, sc) {
  let o = '';
  for (const k of n.kids) {
    if (typeof k === 'string') o += text(k, sc);
    else if (k.tag === 'sc-if') { const v = look(k.a.value.replace(/[{}]/g, ''), sc); if (v && !(Array.isArray(v) && !v.length)) o += run(k, sc); } else { const l = look(k.a.list.replace(/[{}]/g, ''), sc) || []; l.forEach((it, i) => { o += run(k, [...sc, { [k.a.as]: it, $index: i }]); }); }
  }
  return o;
}
export const render = (tpl, vals) => run(parse(tpl), [vals]);
/** 틀이 쓰는 빈칸 이름 — 맨 위 이름과 반복 항목의 필드. */
export function holes(tpl) {
  const all = [...tpl.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g)].map((x) => x[1]); const loops = new Set([...tpl.matchAll(/as="(\w+)"/g)].map((x) => x[1]));
  const top = new Set(); const fields = {};
  for (const h of all) { const [a, f] = h.split('.'); if (a === 'true' || a === 'false') continue; if (loops.has(a)) { if (f) (fields[a] ||= new Set()).add(f); } else top.add(a); }
  return { top: [...top], fields };
}
