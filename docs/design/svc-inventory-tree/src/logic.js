class Component extends DCLogic {
  state = __INIT__;

  cfg() { return __CFG__; }
  raw() { return __DATA__; }

  /* ── 예시 자료 — 컨펌된 시안(docs/design/svc-inventory-vcenter-tree 의 Split*.dc.html)의 왼쪽 칸에서 뽑은 이름 · 수 · 색 그대로.
        KR-Central 법인 밖의 하위 줄(vCenter · 폴더)은 그 시안에 없어 같은 비율로 지어낸 예시다(build.mjs 가 만든다). ── */
  db() {
    if (this._db) return this._db;
    const X = this.raw(); const C = this.cfg(); const nodes = new Map(); const kids = new Map(); const add = (n, p) => { nodes.set(n.id, { ...n, p }); if (!kids.has(p)) kids.set(p, []); kids.get(p).push(n.id); };
    const one = C.corp || '';   // 법인 고르기로 한 법인만 볼 때(그 법인 줄은 그리지 않는다 — 지금 화면과 같다)
    // 줄의 종류는 자료에 적혀 있다(corp · vc · 없으면 폴더). vCenter 가 하나뿐인 법인은 자료에서 이미 한 줄로 합쳐 두었다(법인 줄 아래가 바로 폴더 — 지금 화면의 규칙).
    const walk = (list, p) => { for (const n of list) { const id = p + '/' + n.n; add({ id, n: n.n, vm: n.vm, bm: n.bm, color: n.color, warn: n.warn || '', off: !!n.off, kind: n.kind || 'fo', part: !!n.part, vcn: n.vcn || '' }, p); if (n.ch) walk(n.ch, id); } };
    if (one) { const c = X.corps.find((x) => x.n === one); walk(c.ch || [], 'C'); } else walk(X.corps, 'C');
    const svcs = one ? X.corpSvcs[one] || [] : X.svcs;
    for (const s of svcs) add({ id: 'S/' + s.n, n: s.n, vm: s.vm, bm: s.bm, color: s.color, places: one ? 0 : s.places, kind: 'svc', part: !!s.part, warn: '', off: false }, 'S');
    return (this._db = { nodes, kids, nSvc: svcs.length, nCorp: one ? 0 : X.nCorp || X.corps.filter((c) => !c.none).length, one, vcs: one ? (kids.get('C') || []).length : 0 });
  }

  int(v) { return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  count(n) { return this.cfg().view === 'bm' ? n.bm : n.vm; }

  /* 줄을 고른다 — 묶음 머리는 접혀 있었으면 편다(▾ 는 접기 · 펴기만 한다). */
  pick(id) { this.setState((s) => ({ sel: id, open: id === 'S' || id === 'C' ? { ...s.open, [id]: true } : s.open })); }
  toggle(id) { this.setState((s) => ({ open: { ...s.open, [id]: !s.open[id] } })); }

  rows() {
    const D = this.db(); const S = this.state; const out = [];
    const head = (id, name, ctx, icon) => out.push({ id, lcls: id === 'S' ? 'gh g1' : 'gh g2', gs: [], cls: 'gh' + (S.sel === id ? ' sel' : ''), title: id === 'S' ? '이름이 같은 폴더를 모은 서비스' : D.one ? D.one + '의 vCenter · 폴더' : this.cfg().flat ? 'vCenter › 폴더' : '법인 › vCenter › 폴더',
      hasTw: true, noTw: false, open: !!S.open[id], shut: !S.open[id], twl: name + (S.open[id] ? ' 접기' : ' 펴기'), sq: false, color: '', iFolder: false, iNet: false, iLayers: icon === 'layers', iCorp: icon === 'corp', iNetH: icon === 'net',
      name, warn: '', co: '', ctx, pill: '', part: false, dash: false, pick: () => this.pick(id), toggle: () => this.toggle(id) });
    head('S', '서비스별', D.nSvc + '개', 'layers');
    if (S.open.S) for (const id of D.kids.get('S') || []) { const n = D.nodes.get(id); out.push(this.row(n, 1, false)); }
    if (this.cfg().flat) head('C', 'vCenter별', D.nCorp + '곳', 'net'); else head('C', '법인별', D.one ? D.one : D.nCorp + '곳', 'corp');
    if (S.open.C) { const walk = (p, d) => { for (const id of D.kids.get(p) || []) { const n = D.nodes.get(id); const k = (D.kids.get(id) || []).length; out.push(this.row(n, d, k > 0)); if (k && S.open[id]) walk(id, d + 1); } }; walk('C', 1); }
    return out;
  }

  row(n, d, hasKids) {
    const S = this.state; const sel = S.sel === n.id; const corp = n.kind === 'corp'; const svc = n.kind === 'svc'; const c = this.count(n);
    const gs = []; for (let i = 0; i < d; i++) gs.push({ c: i === 0 ? 'g0' : 'g' });
    return { id: n.id, lcls: '', gs, cls: (corp ? 'cpr' : svc ? 'sv' : '') + (sel ? ' sel' : ''), title: n.vcn ? n.n + ' · ' + n.vcn : n.n,
      hasTw: hasKids, noTw: !hasKids && !svc, open: hasKids && !!S.open[n.id], shut: hasKids && !S.open[n.id], twl: n.n + (S.open[n.id] ? ' 접기' : ' 펴기'),
      sq: corp || svc, color: n.color || '#64748b', iFolder: n.kind === 'fo', iNet: n.kind === 'vc', iLayers: false, iCorp: false, iNetH: false,
      name: n.n, warn: n.warn, co: svc && n.places ? (this.cfg().flat ? 'vCenter ' : '법인 ') + n.places : '', ctx: '', pill: n.off || n.part ? '' : this.int(c), part: !n.off && n.part ? this.int(c) : '', dash: n.off,
      pick: () => this.pick(n.id), toggle: () => this.toggle(n.id) };
  }

  /* 오른쪽 칸 — 이번 시안에서 바꾸지 않는다. 그림은 컨펌된 시안의 것 그대로이고, 고른 줄의 종류에 맞는 그림을 보인다. */
  right() {
    const D = this.db(); const sel = this.state.sel; const n = D.nodes.get(sel); const R = this.cfg().refs;
    let k = 'all'; if (sel === 'S') k = 'svcAll'; else if (sel === 'C' || !n) k = D.one ? 'corp' : 'all'; else if (n.kind === 'svc') k = 'svc'; else if (n.off) k = 'unread'; else if (n.kind === 'corp') k = 'corp'; else k = 'folder';
    const want = R[k]; let note = '';
    if (want && sel !== want && n) note = '오른쪽 칸은 이번에 바꾸지 않습니다 — 이 그림은 ‘' + want.split('/').pop() + '’ 줄을 고른 예시 그대로입니다(지금 고른 줄: ‘' + n.n + '’).';
    return { k, note };
  }

  renderVals() {
    const r = this.right(); const C = this.cfg();
    return { rows: this.rows(), unit: C.view === 'bm' ? '물리 서버' : 'VM',
      rAll: r.k === 'all', rFolder: r.k === 'folder', rCorp: r.k === 'corp', rSvcAll: r.k === 'svcAll', rSvc: r.k === 'svc', rUnread: r.k === 'unread', note: r.note, hasNote: !!r.note };
  }
}
