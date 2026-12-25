/**
 * 층(z-index)과 자리가 있는 아주 작은 문서 — 초점 규칙(components/focusTrap.js)을 브라우저 없이 본다. 실제 배치 · 실제 글쇠는 Chromium 으로 본다.
 *   const d = makeLayerDom(); const page = d.box(0, [0, 0, 100, 100]); const save = d.btn(page, [10, 10, 20, 10]);
 * 상자는 [x, y, 폭, 높이]. elementFromPoint 는 층이 높은 것 → 나중에 놓은 것 순으로 집는다.
 */
export function makeLayerDom({ w = 100, h = 100 } = {}) {
  const nodes = [], doc = { activeElement: null };
  const layer = (n) => { let z = 0; for (let x = n; x; x = x.parentElement) if (x.z != null && x.position !== 'static') z = x.z; return z; };
  const inside = (n, x, y) => { const r = n.getBoundingClientRect(); return n.shown() && x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height; };
  const order = () => { const out = [], walk = (n) => { out.push(n); nodes.filter((x) => x.parentElement === n).forEach(walk); }; walk(doc.body); return out; }; // 문서 순서
  /** 태그 이름과 [속성] · [속성="값"] 만 안다 — 모르는 선택자는 조용히 지나치지 않고 던진다. */
  const matches = (x, s) => {
    if (/^\w+$/.test(s)) return x.tag === s;
    const m = /^\[(\w+)(?:="(\w*)")?\]$/.exec(s); if (!m) throw new Error(`_layerDom: 모르는 선택자 ${s}`);
    const v = x.attrs?.[m[1]]; return v != null && (m[2] == null || v === m[2]);
  };
  const make = (parent, rect, o) => {
    const n = {
      nodeType: 1, parentElement: parent, z: null, position: 'relative', tabIndex: -1, disabled: false, hidden: false, invisible: false, isConnected: true, focused: 0, ...o,
      shown: () => { for (let x = n; x; x = x.parentElement) if (x.hidden || !x.isConnected) return false; return true; }, // 떨어진 것은 그려지지 않는다
      contains: (x) => { for (let y = x; y; y = y.parentElement) if (y === n) return true; return false; },
      getBoundingClientRect: () => ({ left: rect[0], top: rect[1], width: rect[2], height: rect[3] }), getClientRects: () => (n.shown() ? [1] : []),
      compareDocumentPosition: (x) => { const all = order(); return x === n ? 0 : (all.indexOf(x) > all.indexOf(n) ? 4 : 2) | (n.contains(x) ? 16 : 0) | (x.contains?.(n) ? 8 : 0); },
      focus: () => { n.focused += 1; doc.activeElement = n; },
      querySelector: (sel) => nodes.find((x) => x !== n && x.isConnected && n.contains(x) && sel.split(',').some((s) => matches(x, s.trim()))) || null,
    };
    nodes.push(n); return n;
  };
  const body = doc.body = make(null, [0, 0, w, h], { style: { overflow: '' } });
  doc.activeElement = body;
  Object.assign(doc, {
    querySelectorAll: () => order().filter((n) => n.focusable && n.isConnected),
    elementFromPoint: (x, y) => nodes.filter((n) => n.isConnected && inside(n, x, y)).reduce((top, n) => (!top || layer(n) >= layer(top) ? n : top), null),
  });
  return {
    doc, body,
    /** 층 하나(창) — z 를 준다. */
    box: (z, rect = [0, 0, w, h], o = {}) => make(body, rect, { z, position: 'fixed', ...o }),
    btn: (parent, rect = [0, 0, 10, 10], o = {}) => make(parent, rect, { tag: 'button', tabIndex: 0, focusable: true, ...o }),
    style: (n) => ({ zIndex: n.z == null ? 'auto' : String(n.z), position: n.position, visibility: n.invisible ? 'hidden' : 'visible' }),
    remove: (n) => { n.isConnected = false; for (const x of nodes) if (n.contains(x)) x.isConnected = false; if (!doc.activeElement?.isConnected) doc.activeElement = body; },
  };
}
