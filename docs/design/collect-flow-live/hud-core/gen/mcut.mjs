/** 페이지 안에서: 구역(root)을 표시하고, 쓰인 규칙만 모아 돌려준다. */
export const cut = async (p, pick, marks = []) => p.evaluate(({ pickSrc, marks }) => {
  const root = (0, eval)(`(${pickSrc})`)();
  if (!root) return null;
  const STATE = /:(hover|focus|focus-visible|focus-within|active|visited|disabled|checked|target)\b/;
  const base = (sel) => sel.replace(/::?(before|after|placeholder|selection|marker|first-line|first-letter|-webkit-[a-z-]+|-moz-[a-z-]+)/g, '');
  const hit = (sel) => { if (STATE.test(sel)) return false; try { const s = base(sel).trim(); if (!s) return false; return root.matches(s) || !!root.querySelector(s); } catch { return false; } };
  const out = [], vars = [];
  const walk = (rules) => { for (const r of rules) {
    if (r.type === CSSRule.MEDIA_RULE) { if (window.matchMedia(r.conditionText).matches) walk(r.cssRules); continue; }
    if (r.type !== CSSRule.STYLE_RULE) { if (r.cssRules && r.type !== CSSRule.KEYFRAMES_RULE) walk(r.cssRules); continue; }
    const sels = r.selectorText.split(',').map((s) => s.trim());
    if (sels.some((s) => /^(:root|html|body)$/.test(s))) { const v = [...r.style].filter((k) => k.startsWith('--')).map((k) => `${k}:${r.style.getPropertyValue(k)}`); if (v.length) vars.push(v.join(';')); }
    const keep = sels.filter(hit);
    if (keep.length) out.push(`${keep.join(',')}{${r.style.cssText}}`);
  } };
  for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { /* 다른 출처 */ } }
  const cs = getComputedStyle(root);
  let bg = 'rgb(10,14,23)'; for (let e = root; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') { bg = c; break; } }
  const rb = root.getBoundingClientRect();
  const boxes = [...root.querySelectorAll('*')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left - rb.left), Math.round(r.top - rb.top), Math.round(r.width), Math.round(r.height)]; });
  const pos = marks.map(([n, src, dx = 0, dy = 0, an = 'l']) => { const e = (0, eval)(`(${src})`)(root); if (!e) return [n, null]; const r = e.getBoundingClientRect(); return [n, Math.round((an === 'r' ? r.right : r.left) - rb.left + dx), Math.round(r.top - rb.top + dy)]; });
  const clone = root.cloneNode(true);
  clone.querySelectorAll('script,style,link').forEach((e) => e.remove());
  return { html: clone.outerHTML, css: out.join('\n'), vars: vars.join(';'), w: Math.ceil(rb.width), h: Math.ceil(rb.height), bg, color: cs.color, font: cs.fontFamily, size: cs.fontSize, lh: cs.lineHeight, boxes, pos };
}, { pickSrc: pick, marks });
