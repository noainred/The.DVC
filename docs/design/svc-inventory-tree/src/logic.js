class Component extends DCLogic {
  state = __INIT__;

  cfg() { return __CFG__; }
  raw() { return __DATA__; }

  ic() {
    return this._ic || (this._ic = {
      r: 'M9 6l6 6-6 6', d: 'M6 9l6 6 6-6', none: '',
      layers: 'M12 3 3 7.5l9 4.5 9-4.5L12 3z M3 12l9 4.5 9-4.5 M3 16.5 12 21l9-4.5',
      hex: 'M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5L12 2.5z',
      corp: 'M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16 M15 10h3a2 2 0 0 1 2 2v9 M2.5 21h19 M8 7.5h3 M8 11.5h3 M8 15.5h3',
      folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.2h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z',
      warn: 'M12 3.5 2.5 20h19L12 3.5z M12 10v4.5 M12 17.3v.2',
      inbox: 'M22 12h-6l-2 3h-4l-2-3H2 M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z',
      globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9s1.3-6.3 3.8-9z',
      ask: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M9.6 9.3a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.9 M12 16.8v.2',
      region: 'M12 21s-6.5-5.6-6.5-10.5a6.500 6.500 0 0 1 13 0C18.500 15.400 12 21 12 21z M12 8.2a2.300 2.300 0 1 0 0 4.600 2.300 2.300 0 0 0 0-4.600z',
    });
  }

  /* ── 데이터 — 목(mock) 서버 v3.115.0 이 준 값 그대로(법인 20 · 서비스 233 · 전역 15 · 큐). 상태를 보이려고 cfg.flags 의 법인에만 가상 상태를 입힌다 ── */
  db() {
    if (this._db) return this._db;
    const X = this.raw(); const F = this.cfg().flags || {};
    const corps = X.corps.map(([id, name, region, folders, un]) => {
      const f = F[id] || ''; const short = name.replace(/^vcenter-/, '');
      const u = un ? { vm: un[0], bm: un[1], n: un[0] + un[1], hosts: un[2], on: un[3], cpu: un[4], mem: un[5] } : null;
      return { id, name, short, col: short.replace(/-\d+$/, ''), region: region || '지역 미지정', folders: folders || [], un: u, unN: u ? u.n : 0,
        writable: f !== 'ro' && f !== 'orphan', orphan: f === 'orphan', unread: f === 'unread', q: X.qc[id] || {}, ss: [] };
    });
    const globals = X.globals.map(([name, tier, owner, note], i) => ({ id: String(i), name, tier, owner, note, ss: [] }));
    const services = X.services.map((a, i) => {
      const s = { id: String(i), corp: corps[a[0]], name: a[1], path: a[2], tier: a[3], owner: a[4], g: a[5] >= 0 ? globals[a[5]] : null, vm: a[6], bm: a[7], n: a[6] + a[7], hosts: a[8], on: a[9], cpu: a[10], mem: a[11], unread: a[12],
        fm: a[13], fh: a[14], bkNone: a[15], bkOk: a[16], bkFail: a[17], pin: a[18], folder: a[19], tag: a[20], rule: a[21], scan: a[22], drift: a[23], vcpu: a[24], memGB: a[25], stoGB: a[26], bmCores: a[27], vmMemGB: a[28] };
      s.corp.ss.push(s); if (s.g) s.g.ss.push(s);
      return s;
    });
    const sorted = corps.slice().sort((a, b) => a.short.localeCompare(b.short, 'en', { numeric: true }));
    const regions = []; for (const c of sorted) if (!regions.includes(c.region)) regions.push(c.region);
    regions.sort((a, b) => a.localeCompare(b, 'ko'));
    const cById = {}; for (const c of corps) cById[c.id] = c;
    const un = X.un.map(([ci, kind, value, n, names]) => ({ corp: ci >= 0 ? corps[ci] : null, kind, value, n, names }));
    const drift = X.drift.map(([ci, name, key, pin, by, at, auto, src, via]) => ({ corp: corps[ci], name, key, pin: services[pin], by, at, auto: services[auto], src, via }));
    const redundant = X.redundant.map(([ci, name, si]) => ({ corp: corps[ci], name, svc: services[si] }));
    this._db = { corps: sorted, services, globals, regions, cById, q: X.q, qNoCorp: X.qc[''] || {}, noCorp: X.noCorp ? X.noCorp.total : 0, un, drift, redundant };
    return this._db;
  }

  num(n) { return Number(n).toLocaleString('en-US'); }
  sum(list, f) { return list.reduce((a, x) => a + (f ? f(x) : x.n), 0); }
  qSum(list) { const o = {}; for (const q of list) for (const k of Object.keys(q)) o[k] = (o[k] || 0) + q[k]; return o; }

  /** 지금 화면의 todoSummary(svcInventoryText.js)와 같은 셈 — 수 = 미지정(대) + 매핑 안 된 값 + 검토. 불필요한 고정 등은 수에 넣지 않고 부제에만. */
  todo(q) {
    q = q || {}; const n = (k) => q[k] || 0;
    const rp = [['드리프트', 'drift'], ['법인 불일치', 'mismatch'], ['유령', 'ghosts'], ['태그 모호', 'tagAmbiguous'], ['규칙 겹침', 'ruleOverlap'], ['없는 서비스 고정', 'dangling']].map(([l, k]) => [l, n(k)]).filter((p) => p[1]);
    const rv = rp.reduce((a, p) => a + p[1], 0);
    const parts = [n('unassigned') ? '미지정 ' + n('unassigned') + '대' : '', n('unmapped') ? '매핑 안 된 값 ' + n('unmapped') : '', rv ? '검토 ' + rv : ''].filter(Boolean);
    const info = [n('ghostsHeld') ? '판정 보류 ' + n('ghostsHeld') : '', n('redundant') ? '불필요한 고정 ' + n('redundant') : '', n('aliasPins') ? '옛 키 고정 ' + n('aliasPins') : '', n('orphaned') ? '등록 해제 법인 고정 ' + n('orphaned') : ''].filter(Boolean);
    return { n: n('unassigned') + n('unmapped') + rv, review: rv, meta: (parts.length ? parts.join(' · ') : '정리할 것 없음') + (info.length ? ' (' + info.join(' · ') + ' — 수에 넣지 않음)' : '') };
  }

  icKey(path) { if (!this._rev) { this._rev = {}; const I = this.ic(); for (const k of Object.keys(I)) this._rev[I[k]] = k; } return this._rev[path] || 'none'; }

  /* ── 트리 행 ── */
  rowMaker(o, rows) {
    const open = o.open || {};
    return (id, depth, icon, name, x) => {
      x = x || {};
      rows.push({ id, cls: [x.grp && 'grp', x.todo && !x.ok && 'todo', x.warn && 'warn', x.ok && 'ok', x.dim && 'dim', o.sel === id && !x.noSel && 'on', x.gap && 'gap'].filter(Boolean).join(' '),
        gw: depth * 16, cr: !!x.fold && !open[id], cd: !!x.fold && !!open[id], i: { [this.icKey(icon)]: true }, name, sub: x.sub || '', tier: x.tier ? String(x.tier) : '', tierCls: x.tier ? 't' + x.tier : '',
        tag: x.tag || '', hasCnt: x.cnt != null, cnt: x.cnt != null ? this.num(x.cnt) : '', ctxt: x.ctxt || '', title: x.title || name, pick: () => o.pick(id, !!x.fold) });
    };
  }

  folderTree(c, cs) {
    const nodes = { '': { path: '', kids: [], ss: [] } };
    const ensure = (p) => { if (nodes[p]) return nodes[p]; const i = p.lastIndexOf('\\'); const par = ensure(i < 0 ? '' : p.slice(0, i)); const n = { path: p, name: i < 0 ? p : p.slice(i + 1), kids: [], ss: [] }; par.kids.push(n); nodes[p] = n; return n; };
    for (const f of c.folders) ensure(f);
    for (const s of cs) ensure(s.path || '').ss.push(s);
    const total = (n) => (n.n != null ? n.n : (n.n = this.sum(n.ss) + n.kids.reduce((a, k) => a + total(k), 0)));
    const sort = (n) => { n.kids.sort((a, b) => a.name.localeCompare(b.name, 'ko')); n.ss.sort((a, b) => a.name.localeCompare(b.name, 'ko')); n.kids.forEach(sort); };
    total(nodes['']); sort(nodes['']);
    return nodes[''];
  }

  /** 법인 하나의 아래 — 폴더 › 서비스, 그리고 A안은 ‘정리할 것 n’(늘 보임) · B안은 지금처럼 ‘(미지정)’(있을 때만). */
  corpRows(R, c, cs, depth, o, A) {
    const I = this.ic(); const open = o.open || {};
    const empty = (o.empty || []).includes(c.id);
    const root = this.folderTree(empty ? Object.assign({}, c, { folders: [] }) : c, cs);
    const walk = (n, d) => {
      for (const k of n.kids) { const fid = 'f:' + c.id + ':' + k.path; R(fid, d, I.folder, k.name, { fold: 1, cnt: k.n, title: c.short + ' › ' + k.path.split('\\').join(' › ') }); if (open[fid]) walk(k, d + 1); }
      for (const s of n.ss) R('s:' + s.id, d, I.hex, s.name, { tier: s.tier, cnt: s.n, title: s.name + ' — 등급 ' + s.tier + ' · 구성원 ' + s.n });
    };
    walk(root, depth);
    if (!root.kids.length && !root.ss.length) R('c:' + c.id, depth, I.none, '서비스 없음', { dim: 1, noSel: 1, title: '이 법인에는 아직 서비스가 없습니다' });
    if (A) { const T = this.todo(o.zeroQ ? {} : c.q); R('t:' + c.id, depth, I.inbox, '정리할 것', { todo: 1, ok: !T.n, cnt: T.n, title: c.short + ' 정리할 것 — ' + T.meta }); }
    else if (c.unN) R('u:' + c.id, depth, I.warn, '(미지정)', { warn: 1, cnt: c.unN, title: '(미지정) — 어느 규칙에도 안 걸린 구성원' });
  }

  corpTag(c) { return c.orphan ? '해제' : (!c.writable ? '조회 전용' : (c.unread ? '못 읽음' : '')); }
  corpsOf(o) { return this.db().corps.filter((c) => (!o.only || o.only.includes(c.id)) && (!o.mine || c.writable)); }
  ssOf(c, o) { return (o.empty || []).includes(c.id) ? [] : c.ss; }

  findRows(R, corps, o, q) {
    const I = this.ic();
    for (const c of corps) {
      const hs = this.ssOf(c, o).filter((s) => (s.name + ' ' + s.path).toLowerCase().includes(q));
      if (!c.short.toLowerCase().includes(q) && !hs.length) continue;
      R('c:' + c.id, 0, I.corp, c.short, { cnt: this.sum(this.ssOf(c, o)) + c.unN, tag: this.corpTag(c), title: c.name });
      for (const s of hs) R('s:' + s.id, 1, I.hex, s.name, { sub: s.path ? s.path.replace(/\\/g, ' › ') : '', tier: s.tier, cnt: s.n });
    }
  }

  /** A안 — 탐색 전체를 한 트리로: 서비스(전 법인) · 정리할 것 · 법인별 인프라. */
  treeA(o) {
    const D = this.db(); const I = this.ic(); const rows = []; const R = this.rowMaker(o, rows); const open = o.open || {};
    const corps = this.corpsOf(o); const cset = new Set(corps); const part = !!(o.only || o.mine);
    const gl = D.globals.map((g) => ({ g, ss: g.ss.filter((s) => cset.has(s.corp)) })).filter((x) => x.ss.length);
    const q = (o.q || '').trim().toLowerCase();
    if (q) {
      for (const x of gl) if (x.g.name.toLowerCase().includes(q)) R('g:' + x.g.id, 0, I.layers, x.g.name, { sub: '전 법인', tier: x.g.tier, cnt: this.sum(x.ss) });
      this.findRows(R, corps, o, q);
      return rows;
    }
    R('g', 0, I.layers, '서비스(전 법인)', { grp: 1, fold: 1, ctxt: gl.length + '개', title: '서비스(전 법인) — 전역 서비스 ' + gl.length + '개 · 커버리지 매트릭스' });
    if (open.g) for (const x of gl) R('g:' + x.g.id, 1, I.hex, x.g.name, { tier: x.g.tier, cnt: this.sum(x.ss), title: x.g.name + ' — ' + new Set(x.ss.map((s) => s.corp)).size + '법인 · 구성원 ' + this.num(this.sum(x.ss)) });
    const T = this.todo(o.zeroQ ? {} : (part ? this.qSum(corps.map((c) => c.q)) : D.q));
    R('t', 0, I.inbox, '정리할 것', { grp: 1, gap: 1, todo: 1, ok: !T.n, cnt: T.n, title: '정리할 것(전체) — ' + T.meta });
    R('c', 0, I.corp, '법인별 인프라', { grp: 1, fold: 1, gap: 1, ctxt: corps.length + '곳', title: '법인별 인프라 — 법인 ' + corps.length + '곳' });
    if (open.c) {
      const one = (c, d) => { const id = 'c:' + c.id; R(id, d, I.corp, c.short, { fold: 1, cnt: this.sum(this.ssOf(c, o)) + c.unN, tag: this.corpTag(c), title: c.name }); if (open[id]) this.corpRows(R, c, this.ssOf(c, o), d + 1, o, true); };
      if (o.region) {
        for (const region of D.regions) { const cs = corps.filter((c) => c.region === region); if (!cs.length) continue; const rid = 'rg:' + region; R(rid, 1, I.region, region, { fold: 1, ctxt: cs.length + '곳' }); if (open[rid]) for (const c of cs) one(c, 2); }
      } else for (const c of corps) one(c, 1);
      if (!part && D.noCorp) R('u:-', 1, I.ask, '(법인 미지정)', { warn: 1, cnt: D.noCorp, title: '(법인 미지정) — 법인 귀속이 없는 서버' });
    }
    return rows;
  }

  /** B안 — 지금 트리 그대로(전체 법인 · 법인 › 폴더 › 서비스 · (미지정) · (법인 미지정)), 모양만. */
  treeB(o) {
    const D = this.db(); const I = this.ic(); const rows = []; const R = this.rowMaker(o, rows); const open = o.open || {};
    const q = (o.q || '').trim().toLowerCase();
    if (q) { this.findRows(R, D.corps, o, q); return rows; }
    R('c', 0, I.globe, '전체 법인', { cnt: D.corps.reduce((a, c) => a + this.sum(c.ss) + c.unN, 0) + D.noCorp });
    for (const c of D.corps) { const id = 'c:' + c.id; R(id, 0, I.corp, c.short, { fold: 1, cnt: this.sum(c.ss) + c.unN, tag: this.corpTag(c), title: c.name }); if (open[id]) this.corpRows(R, c, c.ss, 1, o, false); }
    if (D.noCorp) R('u:-', 0, I.ask, '(법인 미지정)', { warn: 1, cnt: D.noCorp });
    return rows;
  }

  anc(id) {
    const D = this.db(); const k = id.split(':')[0]; const rest = id.slice(k.length + 1);
    const folders = (corp, path) => { const out = []; if (!path) return out; const ps = path.split('\\'); for (let i = 1; i <= ps.length; i++) out.push('f:' + corp + ':' + ps.slice(0, i).join('\\')); return out; };
    if (k === 'g' && rest) return ['g'];
    if (k === 'c' && rest) return ['c'];
    if (k === 't' || k === 'u') return rest && rest !== '-' ? ['c', 'c:' + rest] : (rest ? ['c'] : []);
    if (k === 'f') { const i = rest.indexOf(':'); const corp = rest.slice(0, i); return ['c', 'c:' + corp].concat(folders(corp, rest.slice(i + 1)).slice(0, -1)); }
    if (k === 's') { const s = D.services[+rest]; return s ? ['c', 'c:' + s.corp.id].concat(folders(s.corp.id, s.path)) : []; }
    return [];
  }

  pick(id, fold) {
    const S = this.state; const cf = this.cfg(); const open = Object.assign({}, S.open);
    if (fold && (S.sel === id || !open[id])) open[id] = !open[id];
    const patch = { sel: id.startsWith('rg:') ? S.sel : id, open };
    if (cf.variant === 'B') patch.view = id.startsWith('u:') ? 'todo' : (id.startsWith('s:') ? 'svc' : S.view);
    this.setState(patch);
  }

  go(id, view) {
    const open = Object.assign({}, this.state.open); for (const a of this.anc(id)) open[a] = true;
    const patch = { sel: id, open, nav: false };
    if (view) patch.view = view;
    this.setState(patch);
  }

  /** 선택 → 범위. A안은 노드가 보기까지 정한다(t · t:<법인> · u:- = 정리할 것). B안은 지금처럼 탭(state.view)이 보기를 정한다. */
  scope(S) {
    const D = this.db(); const A = this.cfg().variant === 'A'; const id = S.sel || 'c'; const k = id.split(':')[0]; const rest = id.slice(k.length + 1);
    const sc = { id, kind: 'corp', corp: null, path: '', svc: null, g: null, nocorp: false, un: false };
    if (k === 'g') { sc.kind = 'global'; sc.g = rest ? D.globals[+rest] : null; }
    else if (k === 't') { sc.kind = 'todo'; sc.corp = rest ? D.cById[rest] : null; }
    else if (k === 'u') { sc.kind = A ? 'todo' : 'corp'; sc.un = true; sc.nocorp = rest === '-'; sc.corp = sc.nocorp ? null : D.cById[rest]; }
    else if (k === 'f') { const i = rest.indexOf(':'); sc.corp = D.cById[rest.slice(0, i)]; sc.path = rest.slice(i + 1); }
    else if (k === 's') { sc.svc = D.services[+rest]; sc.corp = sc.svc.corp; }
    else sc.corp = rest ? D.cById[rest] : null;
    return sc;
  }

  /* ── 오른쪽 본문 — 지금 화면(v3.115.0)의 카드를 간추려 옮긴 것. 탐색만 바꾸고 본문은 손대지 않는다 ── */
  C(o) { return Object.assign({ tier: '', tierCls: '', lnk: '', pick: null, b: '', t: '', cls: '', nw: '', badges: [], bars: [], foot: [], sub: '', btn: '', btn2: '', sel: '' }, o); }
  sec(o) {
    const s = Object.assign({ filter: false, title: '', sub: '', btn: '', ctrlSel: '', ctrlBtn: '', ctrlPick: () => {}, legend: '', groups: [], cols: [], rows: [], items: [], steps: [], btns: [], note: '', tcls: '' }, o);
    s.hasHead = !!s.title; s.hasCtrl = !!s.ctrlSel; s.hasGroups = s.groups.length > 0; s.hasTable = s.cols.length > 0 && s.rows.length > 0; s.hasSteps = s.steps.length > 0; s.hasBtns = s.btns.length > 0;
    if (s.cols.length && !s.rows.length) s.note = (s.empty || '해당하는 항목이 없습니다.') + (s.note ? ' ' + s.note : '');
    return s;
  }
  usage(s) {
    const bar = (l, v) => (v == null ? { l, w: '0%', v: '—', cls: 'nb' } : { l, w: v + '%', v: v + '%', cls: '' });
    return this.C({ bars: [bar('CPU', s.cpu), bar('MEM', s.mem)], foot: s.unread ? [{ t: '못 읽음 ' + s.unread, tone: 'amber' }] : [] });
  }
  faults(s) { return this.C({ nw: 'nw', badges: s.fm ? [{ t: String(s.fm), tone: 'red' }] : [], t: (s.fm ? '' : '0') + (s.fh ? ' +' + s.fh + 'h' : ''), cls: 'muted' }); }
  backup(s) {
    if (!s.vm) return this.C({ t: '—', cls: 'muted' });
    return this.C({ badges: [].concat(s.bkOk ? [{ t: String(s.bkOk), tone: 'green' }] : [], s.bkFail ? [{ t: String(s.bkFail), tone: 'red' }] : [], s.bkNone ? [{ t: '잡 없음 ' + s.bkNone, tone: 'gray' }] : []) });
  }

  svcRow(s, showCorp) {
    const C = (o) => this.C(o); const cells = [];
    cells.push(C({ lnk: s.name, pick: () => this.go('s:' + s.id, 'svc'), sub: (s.path ? s.path.replace(/\\/g, ' › ') : '(루트)') + ' · ' + (s.owner || '담당자 미지정') }));
    cells.push(C({ tier: String(s.tier), tierCls: 't' + s.tier }));
    if (showCorp) cells.push(C({ t: s.corp.short }));
    cells.push(C({ b: 'VM ' + s.vm + ' · BM ' + s.bm, sub: '호스트 ' + s.hosts + ' · 켜짐 ' + s.on + '/' + s.n }));
    cells.push(this.usage(s)); cells.push(this.faults(s)); cells.push(this.backup(s));
    const src = [['고정', s.pin], ['폴더', s.folder], ['스캔', s.scan], ['태그', s.tag], ['규칙', s.rule]].filter((p) => p[1]).map((p) => p[0] + ' ' + p[1]).join(' · ');
    cells.push(C({ t: src || '—', foot: s.drift ? [{ t: '드리프트 ' + s.drift, tone: 'red' }] : [] }));
    cells.push(C({ btn: s.corp.writable ? '편집' : '상세' }));
    return { cls: '', cells };
  }

  viewGlobal(S, sc, V, cb, kpi) {
    const D = this.db(); const A = this.cfg().variant === 'A'; const C = (o) => this.C(o); const num = (n) => this.num(n);
    const root = A ? '서비스(전 법인)' : '서비스별(전 법인)';
    const tierC = (g) => C({ tier: String(g.tier), tierCls: 't' + g.tier });
    const corpN = (ss) => new Set(ss.map((s) => s.corp)).size;
    if (!sc.g) {
      cb(root, 'b');
      const ul = D.services.filter((s) => !s.g).length;
      V.headSub = '전역 서비스 ' + D.globals.length + '개' + (ul ? ' · 법인 전용 ' + ul + '개(전역 연결 없음 — 설정 › 전역 서비스에서 연결)' : '');
      V.headSearch = true;
      const tab = S.gtab === 'list' ? 'list' : 'matrix';
      V.headTabs = [['matrix', '커버리지 매트릭스'], ['list', '목록']].map(([k, l]) => ({ l, cls: tab === k ? 'on' : '', pick: () => this.setState({ gtab: k }) }));
      const name = (g) => C({ lnk: g.name, pick: () => this.go('g:' + g.id) });
      if (tab === 'matrix') {
        const fold = !!S.mfold; const regs = D.regions.map((r) => ({ r, cs: D.corps.filter((c) => c.region === r) }));
        const cell = (ss) => (ss.length ? C({ b: num(this.sum(ss)) }) : C({ t: '–', cls: 'muted' }));
        const rows = D.globals.map((g) => ({ cls: '', cells: [name(g), tierC(g), C({ t: String(corpN(g.ss)) }), C({ b: num(this.sum(g.ss)) })]
          .concat(fold ? regs.map((x) => cell(g.ss.filter((s) => s.corp.region === x.r))) : regs.flatMap((x) => x.cs.map((c) => cell(g.ss.filter((s) => s.corp === c))))) }));
        V.sections.push(this.sec({ ctrlSel: '구성원 수', ctrlBtn: fold ? '지역 모두 펼치기' : '지역 모두 접기', ctrlPick: () => this.setState({ mfold: !this.state.mfold }),
          legend: '행 = 전역 서비스 · 열 = 법인(지역별 — 지역 이름을 누르면 접어 합계 한 칸) · 칸 = 구성원 수(붉은 배지 = 열린 부품 장애) · ? = 지금 읽지 못한 법인 · – = 없음 · 칸을 누르면 그 법인의 구성원',
          groups: [{ t: '', span: 4 }].concat(regs.map((x) => ({ t: (fold ? '▸ ' : '▾ ') + x.r, span: fold ? 1 : x.cs.length }))),
          cols: ['서비스', '등급', '법인', '합계'].concat(fold ? regs.map((x) => x.cs.length + '법인 합계') : regs.flatMap((x) => x.cs.map((c) => c.col))), rows, tcls: 'mx' }));
      } else {
        const rows = D.globals.map((g) => { const f = this.sum(g.ss, (s) => s.fm); const ur = this.sum(g.ss, (s) => s.unread);
          return { cls: '', cells: [name(g), tierC(g), C({ t: String(corpN(g.ss)) }), C({ b: num(this.sum(g.ss)), sub: 'VM ' + num(this.sum(g.ss, (s) => s.vm)) + ' · BM ' + num(this.sum(g.ss, (s) => s.bm)) }), C({ t: num(this.sum(g.ss, (s) => s.vcpu)) }), C({ t: num(this.sum(g.ss, (s) => s.vmMemGB)) + ' GB' }),
            C({ t: num(this.sum(g.ss, (s) => s.stoGB)) + ' GB' }), C({ t: num(this.sum(g.ss, (s) => s.bmCores)) }), f ? C({ badges: [{ t: String(f), tone: 'red' }] }) : C({ t: '0', cls: 'muted' }), ur ? C({ badges: [{ t: String(ur), tone: 'amber' }] }) : C({ t: '0', cls: 'muted' })] }; });
        V.sections.push(this.sec({ cols: ['서비스', '등급', '법인', '구성원', 'vCPU', 'VM 메모리', '스토리지', 'BM 코어', '부품 장애', '못 읽음'], rows }));
      }
      return V;
    }
    const g = sc.g; const ss = g.ss; const T = (f) => this.sum(ss, f); const gb = (v) => num(v) + ' GB';
    cb(root); cb(g.name, 'b');
    V.back = { l: '← 전체', pick: () => this.go('g') };
    V.info = '전역 서비스 ' + g.name + ' · 등급 ' + g.tier + ' · 담당 ' + (g.owner || '미지정') + (g.note ? ' · ' + g.note : '');
    V.infoLink = '설정 › 전역 서비스에서 수정 · 삭제';
    const cs = [...new Set(ss.map((s) => s.corp))]; const fm = T((s) => s.fm); const fh = T((s) => s.fh); const bf = T((s) => s.bkFail); const ur = T((s) => s.unread); const vmMem = T((s) => s.vmMemGB); const mem = T((s) => s.memGB);
    kpi(V.kpisIn, '법인', cs.length, cs.slice(0, 4).map((c) => c.short).join(' · ') + (cs.length > 4 ? ' 외 ' + (cs.length - 4) : ''));
    kpi(V.kpisIn, '구성원', num(T()), 'VM ' + num(T((s) => s.vm)) + ' · 베어메탈 ' + num(T((s) => s.bm)) + ' · 영향 호스트 ' + num(T((s) => s.hosts)));
    kpi(V.kpisIn, 'vCPU 합', num(T((s) => s.vcpu)), '베어메탈 코어 ' + num(T((s) => s.bmCores)) + ' 별도');
    kpi(V.kpisIn, '메모리', gb(mem), 'VM 할당 ' + gb(vmMem) + ' · 베어메탈 ' + gb(mem - vmMem));
    kpi(V.kpisIn, '스토리지', gb(T((s) => s.stoGB)), 'VM 할당(스냅샷)');
    kpi(V.kpisIn, '장애·백업 실패', fm + fh + bf, '부품 장애 ' + fm + '+호스트 ' + fh + ' · 백업 실패·지연 ' + bf, fm + fh + bf ? 'red' : '');
    kpi(V.kpisIn, '제외', ur, '사용률 못 읽음·오래됨 ' + ur + '대', ur ? 'amber' : '');
    V.sections.push(this.sec({ title: g.name + ' — 법인별 투입 자원', sub: '전역 담당자 ' + (g.owner || '미지정') + ' · 행을 누르면 그 법인의 구성원·영향 호스트', btn: '전 법인 구성원 모두 보기 · ' + num(T()) + '대',
      cols: ['법인', '구성원', 'vCPU', '메모리 GB', '스토리지 GB', '사용률', '부품 장애', '백업 24h'],
      rows: ss.map((s) => ({ cls: '', cells: [C({ b: s.corp.short, sub: s.name + ' · ' + (s.owner || '담당자 미지정') }), C({ b: 'VM ' + s.vm + ' · BM ' + s.bm, sub: '호스트 ' + s.hosts }), C({ t: num(s.vcpu) }), C({ t: num(s.memGB) }), C({ t: num(s.stoGB) }), this.usage({ cpu: s.cpu, mem: s.mem }),
        s.fm + s.fh ? C({ badges: [{ t: String(s.fm + s.fh), tone: 'red' }] }) : C({ t: '0', cls: 'muted' }), this.backup(s)] })),
      note: 'vCPU·메모리·스토리지 = 할당 합계 · 사용률은 가중 평균(못 읽은 서버 제외) · 지금 읽지 못한 법인은 사용률·장애가 ‘—’.' }));
    return V;
  }

  todoSections(V, c, nocorp, zero) {
    const D = this.db(); const C = (o) => this.C(o); const num = (n) => this.num(n);
    const inC = (x) => (nocorp ? !x.corp : (!c || x.corp === c));
    const un = zero ? [] : D.un.filter(inC); const dr = zero || nocorp ? [] : D.drift.filter(inC); const rd = zero || nocorp ? [] : D.redundant.filter(inC);
    const item = (g) => {
      if (!g.corp) return { title: '법인 귀속 없음 — 어느 귀속 규칙에도 맞지 않음(통합 서버 인벤토리에서 법인을 정합니다)', corp: '법인 미지정', n: g.n + '대', sel: '', btn: '', mk: '', sub: '통합 서버 인벤토리에서 법인을 먼저 정합니다', names: g.names, mcls: 'bm' };
      const w = g.corp.writable;
      return { title: 'vCenter 폴더 ' + g.value, corp: g.corp.name, n: g.n + '대', sel: w ? '서비스 선택…' : '', btn: w ? '이 폴더를 연결' : '', mk: w ? '‘' + g.value.split('/').pop() + '’ 서비스로 만들기' : '', sub: w ? '' : '이 법인은 조회 전용입니다.', names: g.names, mcls: '' };
    };
    const MAX = 5;
    if (un.length) V.sections.push(this.sec({ title: '(미지정) — 출처별 묶음', sub: num(this.sum(un)) + '대 · ' + un.length + '묶음 · 묶음 단위로 연결하면 같은 출처의 서버가 앞으로도 자동으로 들어옵니다', items: un.slice(0, MAX).map(item),
      note: (un.length > MAX ? '시안에서는 앞 ' + MAX + '묶음만 그렸습니다(전체 ' + un.length + '묶음). ' : '') + '법인 귀속이 없는 베어메탈은 통합 서버 인벤토리에서 법인을 먼저 정합니다(범위 계정에는 보이지 않습니다). 묶을 출처가 없는 서버는 한 대씩 고정합니다.' }));
    const SRC = { folder: 'vCenter 폴더 규칙', bmfolder: '물리서버 폴더 규칙', scan: '스캔 엔트리 라벨', tag: '태그', rule: '이름 규칙' };
    if (dr.length) V.sections.push(this.sec({ title: '드리프트(고정 ≠ 자동 판정)', sub: dr.length + '건 · 어느 쪽도 조용히 이기지 않습니다 — 고릅니다', cols: ['구성원 · 법인', '고정된 서비스', '자동 판정', '조치'],
      rows: dr.map((x) => ({ cls: '', cells: [C({ b: x.name, sub: x.corp.name + ' · ' + x.key + '…' }), C({ t: x.pin.name, sub: x.by + ' · ' + new Date(x.at).toISOString().slice(0, 10) }), C({ t: x.auto.name, badges: [{ t: SRC[x.src] || x.src, tone: 'blue' }], sub: x.via }),
        C(x.corp.writable ? { btn: '자동으로 되돌리기', btn2: '고정 유지' } : { t: '조회 전용', cls: 'muted' })] })) }));
    if (rd.length) { const by = []; for (const x of rd) { let e = by.find((y) => y.c === x.corp); if (!e) by.push(e = { c: x.corp, n: 0 }); e.n++; }
      V.sections.push(this.sec({ title: '불필요한 고정(고정 = 자동 판정)', sub: rd.length + '건 · 지워도 소속이 바뀌지 않습니다 — 고정이 남아 있으면 나중에 규칙을 바꿨을 때 드리프트가 됩니다',
        steps: rd.map((x) => ({ h: x.name + ' → ' + x.svc.name, p: x.corp.name })), btns: by.filter((e) => e.c.writable).map((e) => ({ l: e.c.name + ' 불필요한 고정 ' + e.n + '건 지우기', cls: '' })) })); }
    const zeroList = [].concat(un.length ? [] : ['(미지정)'], ['매핑 안 된 값'], dr.length ? [] : ['드리프트'], ['고정한 뒤 법인이 바뀐 구성원', '없는 서비스를 가리키는 고정', '유령 키', '옛 키 고정', '태그 모호', '규칙 겹침'], rd.length ? [] : ['불필요한 고정']);
    V.tail = '0건(확인함): ' + zeroList.join(' · ');
    if (!V.sections.length) V.sections.push(this.sec({ title: '정리할 것 없음', sub: '0건', note: '이 범위에는 사람이 정해 줄 것이 없습니다.' }));
  }

  view(S) {
    const D = this.db(); const cf = this.cfg(); const A = cf.variant === 'A'; const C = (o) => this.C(o); const num = (n) => this.num(n);
    const sc = this.scope(S);
    const V = { crumb: [], headSub: '', headSearch: false, headTabs: [], back: null, kpisTop: [], kpisIn: [], tools: [], toolLink: '', toolNote: '', info: '', infoLink: '', sections: [], tail: '' };
    const cb = (t, cls) => V.crumb.push({ t, cls: cls || '' });
    const kpi = (list, l, v, m, tone, pick, act) => list.push({ l, v: String(v), m, cls: [tone, String(v).length > 7 && 'sm', act && 'act'].filter(Boolean).join(' '), pick: pick || (() => {}) });
    if (sc.kind === 'global') return this.viewGlobal(S, sc, V, cb, kpi);

    const c = sc.corp; const todoMode = sc.kind === 'todo' || (!A && S.view === 'todo');
    const shown = sc.nocorp ? [] : D.services.filter((s) => (!c || s.corp === c) && (!sc.path || s.path === sc.path || s.path.startsWith(sc.path + '\\')) && (!sc.svc || s === sc.svc));
    const T = this.todo(sc.nocorp ? D.qNoCorp : (c ? c.q : D.q));

    if (A && sc.id === 't') { cb('정리할 것', 'b'); cb('전체 법인', 'chip'); }
    else {
      cb(A ? '법인별 인프라' : '전체 법인', c || sc.nocorp ? '' : 'b');
      const leaf = !sc.path && !sc.svc && !sc.un && !(A && todoMode);
      if (c) cb(c.name, leaf ? 'b' : '');
      const ps = sc.svc ? (sc.svc.path ? sc.svc.path.split('\\') : []) : (sc.path ? sc.path.split('\\') : []);
      ps.forEach((p, i) => cb(p, !sc.svc && i === ps.length - 1 ? 'b' : ''));
      if (sc.svc) cb(sc.svc.name, 'b');
      if (sc.nocorp) cb('(법인 미지정)', 'amber');
      else if (A && todoMode) cb('정리할 것', 'amber');
      else if (sc.un) cb('(미지정)', 'amber');
    }
    const toSvc = () => (A ? this.go(c ? 'c:' + c.id : 'c') : this.setState({ view: 'svc' }));
    const toTodo = () => (A ? this.go(c ? 't:' + c.id : (sc.nocorp ? 'u:-' : 't')) : this.setState({ view: 'todo' }));
    if (!A) V.headTabs = [['svc', '서비스', toSvc], ['todo', '정리할 것 ' + T.n, toTodo]].map(([v, l, pick]) => ({ l, cls: (v === 'todo') === todoMode ? 'on' : '', pick }));

    if (!c) V.toolNote = (cf.narrow ? '위에서' : '왼쪽 트리에서') + ' 법인을 고르면 서비스를 만들고 한 대씩 고정할 수 있습니다.';
    else if (c.orphan) { V.toolNote = '이 vCenter 는 등록이 해제됐습니다 — 서비스 · 규칙 · 고정만 남아 있어 바꿀 수 없습니다.'; V.toolLink = '설정 › 유지 관리에서 정리'; }
    else if (!c.writable) V.toolNote = '이 법인은 조회 전용입니다.';
    else { V.tools = [{ l: '＋ 서비스', cls: '' }, { l: '⊕ 한 대씩 고정', cls: '' }]; V.toolLink = '폴더 관리'; }
    if (sc.svc) V.tools.push({ l: c.writable ? '편집' : '상세', cls: '' });

    const basis = (sc.svc || sc.path) && c ? c.short + ' 법인 기준 · ' : '';
    kpi(V.kpisTop, '서비스', shown.length, '등급1 ' + shown.filter((s) => s.tier === 1).length + ' · 법인 ' + new Set(shown.map((s) => s.corp)).size, '', toSvc, !todoMode);
    kpi(V.kpisTop, '구성원(소속)', num(this.sum(shown)), 'VM ' + num(this.sum(shown, (s) => s.vm)) + ' · 베어메탈 ' + num(this.sum(shown, (s) => s.bm)), '', toSvc);
    kpi(V.kpisTop, '정리할 것', T.n, basis + T.meta, T.review ? 'red' : (T.n ? 'amber' : 'green'), toTodo, todoMode);

    if (todoMode) { this.todoSections(V, c, sc.nocorp); return V; }

    const all = shown.slice().sort((a, b) => a.tier - b.tier); const MAX = 14;
    const rows = all.slice(0, MAX).map((s) => this.svcRow(s, !c));
    if (c && c.un && !sc.svc && !sc.path) { const u = c.un; rows.push({ cls: 'unrow', cells: [C({ lnk: '(미지정)', pick: toTodo, badges: [{ t: '규칙 없음', tone: 'amber' }], sub: '어느 규칙에도 안 걸린 구성원' }), C({ t: '—', cls: 'muted' }), C({ b: 'VM ' + u.vm + ' · BM ' + u.bm, sub: '호스트 ' + u.hosts + ' · 켜짐 ' + u.on + '/' + u.n }), this.usage({ cpu: u.cpu, mem: u.mem }), C({ t: '0', cls: 'muted' }),
      C({ badges: [{ t: '잡 없음 ' + u.vm, tone: 'gray' }] }), C({ t: '—', cls: 'muted' }), C({})] }); }
    V.sections.push(this.sec({ filter: true, title: '서비스별 현황', sub: shown.length + '개 · 행을 누르면 아래 구성원 · 영향 호스트 · 끝 칸 단추로 오른쪽에 상세(쓸 수 있으면 편집)',
      cols: ['서비스', '등급'].concat(!c ? ['법인'] : [], ['구성원', '사용률', '부품 장애', '백업 24h', '소속 근거', '']), rows,
      note: (all.length > MAX ? '시안에서는 앞 ' + MAX + '행만 그렸습니다(전체 ' + all.length + '행). ' : '') + 'CPU·메모리 = Σ(사용률×용량)÷Σ용량 · 꺼진 VM·못 읽은 서버는 합산에서 빠집니다 · 부품 장애 = 구성원 장애(+영향 호스트 장애, 다른 서비스와 공유) · 백업 = 그 법인 Bareos 최근 24시간' }));
    if (sc.svc) V.sections.push(this.sec({ title: sc.svc.name + ' — 구성원 · 영향 호스트', sub: sc.svc.n + '대', note: '서비스를 고르면 지금처럼 이 자리에 구성원 표와 영향 호스트 표가 이어집니다. 시안에서는 생략했습니다 — 본문은 바꾸지 않습니다.' }));
    return V;
  }

  /** 좁은 화면(400px) — 지금처럼 트리 대신 고르기 상자. A안은 지금 항목 앞에 ‘서비스(전 법인)’ · ‘정리할 것’ 이 붙고 법인마다 ‘(미지정)’ 자리에 ‘정리할 것’ 이 온다. */
  navOpts(S) {
    const D = this.db(); const out = []; const add = (id, label) => out.push({ id, label, cls: S.sel === id ? 'on' : '', pick: () => this.go(id) });
    add('g', '서비스(전 법인)'); add('t', '정리할 것 (' + this.todo(D.q).n + ')');
    add('c', '전체 법인 (' + this.num(D.corps.reduce((a, c) => a + this.sum(c.ss) + c.unN, 0) + D.noCorp) + ')');
    for (const c of D.corps) {
      add('c:' + c.id, c.short + ' (' + this.num(this.sum(c.ss) + c.unN) + ')');
      const walk = (n) => { for (const k of n.kids) { add('f:' + c.id + ':' + k.path, c.short + ' › ' + k.path.split('\\').join(' › ') + ' (' + this.num(k.n) + ')'); walk(k); } };
      walk(this.folderTree(c, c.ss));
      add('t:' + c.id, c.short + ' › 정리할 것 (' + this.todo(c.q).n + ')');
    }
    if (D.noCorp) add('u:-', '(법인 미지정) (' + D.noCorp + ')');
    return out;
  }
  navLabel(S, opts) {
    const hit = (id) => opts.find((o) => o.id === id); let o = hit(S.sel);
    if (!o && S.sel.startsWith('g:')) o = hit('g');
    if (!o && S.sel.startsWith('s:')) { const s = this.db().services[+S.sel.slice(2)]; o = hit('f:' + s.corp.id + ':' + s.path) || hit('c:' + s.corp.id); }
    return o ? o.label : '— 법인 · 폴더를 고르십시오 —';
  }

  panelOf(rows, x) {
    const S = this.state;
    return Object.assign({ cap: '', note: '', title: '', rows, search: false, toggle: false, foot: '', q: S.q || '', onQ: (e) => this.setState({ q: e.target.value }),
      mineCls: S.mine ? 'on' : '', mineStr: S.mine ? 'true' : 'false', onMine: () => this.setState({ mine: !this.state.mine }), empty: rows.length === 0 }, x);
  }

  statesVals() {
    const noop = () => {}; const base = { pick: noop, open: { g: false, c: true } };
    const P = (cap, note, o, x) => this.panelOf(this.treeA(Object.assign({}, base, o)), Object.assign({ cap, note, title: '탐색', search: true, toggle: true, onQ: noop, onMine: noop, q: o.q || '', mineCls: o.mine ? 'on' : '', mineStr: o.mine ? 'true' : 'false' }, x || {}));
    const panels = [
      P('① 찾는 중', '‘erp’ — 맞는 전역 서비스 · 법인 · 서비스만 평평하게 보입니다(폴더 열림 상태와 무관 — 지금 동작과 같음). 서비스 행에는 폴더 경로를 덧붙입니다. 그림은 법인 여섯 곳만 추린 모습입니다.', { q: 'erp', only: ['vc-ap-northeast', 'vc-ap-south', 'vc-ap-southeast', 'vc-au-east', 'vc-br-sao', 'vc-cn-east'] }),
      P('② 법인 상태 배지', '조회 전용(au-east-01 · br-sao-01) · 등록 해제(cn-south-01) · 지금 못 읽음(me-uae-01) · 서비스가 아직 없는 법인(mx-north-01). ‘해제’ 는 지금도 있는 배지이고 ‘조회 전용’ · ‘못 읽음’ 은 새로 붙이자는 제안입니다. 이 다섯 곳의 상태는 가상입니다.', { only: ['vc-au-east', 'vc-br-sao', 'vc-cn-south', 'vc-me-uae', 'vc-mx-north'], empty: ['vc-mx-north'], open: { c: true, 'c:vc-br-sao': true, 'c:vc-mx-north': true }, sel: 'c:vc-mx-north' }),
      P('③ 정리할 것이 없을 때', '0 은 초록 알약입니다 — ‘정리할 것’ 줄은 숨기지 않습니다(0건임을 확인할 수 있어야 합니다).', { zeroQ: true, only: ['vc-kr-south', 'vc-vn-north'], open: { c: true, 'c:vc-kr-south': true }, sel: 't:vc-kr-south' }),
      P('④ 범위가 지정된 계정', '자기 법인(kr-south-01 · vn-north-01)만 보입니다 — 묶음 줄의 개수 · ‘정리할 것’ 건수도 그 범위 기준이고 ‘(법인 미지정)’ 은 나오지 않습니다(지금 서버 규칙 그대로).', { only: ['vc-kr-south', 'vc-vn-north'], open: { g: true, c: true }, sel: 'c' }, { toggle: false }),
      P('⑤ 내 쓰기 범위만(선택 제안)', '첨부하신 화면의 ‘My Teams’ 자리 — 켜면 쓰기 범위가 있는 법인만 남깁니다(법인 행의 writable 값 — 새 API 없음). 조회 전용 · 해제 법인이 빠진 모습입니다. 넣을지는 결정이 필요합니다.', { mine: true, only: ['vc-ap-northeast', 'vc-ap-south', 'vc-au-east', 'vc-br-sao', 'vc-cn-east', 'vc-cn-north', 'vc-cn-south'], open: { c: true } }),
      P('⑥ 지역으로 묶기(선택 제안)', '법인을 지역 아래로 — 커버리지 매트릭스의 열 묶음과 같은 지역 값입니다. 한 단계 깊어지는 대신 목록이 짧아집니다. 넣을지는 결정이 필요합니다.', { region: true, open: { c: true, 'rg:유럽': true, 'c:vc-pl-central': true }, sel: 'c:vc-pl-central' }),
    ];
    return Object.assign(this.blank(), { isStates: true, rootCls: 'st', layCls: 'st', vtag: '상태 · 선택 제안', panels });
  }

  blank() {
    const noop = () => {};
    return { isApp: false, isStates: false, showSide: false, rootCls: '', layCls: '', vtag: '', metaLine: '', showAxis: false, hideAxis: false, axisTabs: [], kpisTop: [], hasKpisTop: false, kpisIn: [], hasKpisIn: false, panels: [],
      navShow: false, navLabel: '', navOpen: false, navPick: noop, navOpts: [], crumb: [], showCrumb: false, headSub: '', headSearch: false, headTabs: [], hasHeadTabs: false, hasBack: false, backLabel: '', backPick: noop,
      tools: [], toolLink: '', toolNote: '', hasToolRow: false, info: '', infoLink: '', sections: [], tail: '' };
  }

  renderVals() {
    const cf = this.cfg();
    if (cf.mode === 'states') return this.statesVals();
    const S = this.state; const A = cf.variant === 'A';
    const V = this.view(S); const global = S.sel === 'g' || S.sel.startsWith('g:');
    const base = { sel: S.sel, open: S.open, q: S.q, mine: S.mine, region: !!this.props.region, pick: (id, fold) => this.pick(id, fold) };
    let panels = [];
    if (cf.narrow) panels = [];
    else if (A) panels = [this.panelOf(this.treeA(base), { title: '탐색', search: true, toggle: true, foot: '알약 = 구성원 수 · 주황 알약 = 정리할 건수 · 같은 노드를 다시 누르면 접습니다' })];
    else if (S.axis === 'corp') panels = [this.panelOf(this.treeB(base), { title: '법인 › 폴더 › 서비스', search: true, foot: '폴더 경로 구분자 \\ · 최대 10단계 · 같은 노드를 다시 누르면 접습니다' })];
    const navOn = !!cf.narrow && A;
    const opts = navOn ? this.navOpts(S) : [];
    const axis = (a) => () => this.setState({ axis: a, sel: a === 'svc' ? 'g' : 'c', view: 'svc', q: '' });
    return Object.assign(this.blank(), { isApp: true, showSide: !cf.narrow, rootCls: cf.narrow ? 'nar' : '', vtag: cf.tag, metaLine: '입력 읽은 시각 오후 5:03:25 · 인벤토리 스냅샷 오후 5:03:22.',
      showAxis: !A, hideAxis: A, axisTabs: [{ l: '서비스별(전 법인)', cls: S.axis === 'svc' ? 'on' : '', pick: axis('svc') }, { l: '법인별 인프라', cls: S.axis === 'corp' ? 'on' : '', pick: axis('corp') }],
      kpisTop: global ? [] : V.kpisTop, hasKpisTop: !global && V.kpisTop.length > 0, kpisIn: V.kpisIn, hasKpisIn: V.kpisIn.length > 0, panels,
      navShow: navOn, navLabel: navOn ? this.navLabel(S, opts) : '', navOpen: navOn && !!S.nav, navPick: () => this.setState({ nav: !this.state.nav }), navOpts: navOn && S.nav ? opts : [],
      crumb: V.crumb, showCrumb: !navOn, headSub: V.headSub, headSearch: V.headSearch, headTabs: V.headTabs, hasHeadTabs: V.headTabs.length > 0, hasBack: !!V.back, backLabel: V.back ? V.back.l : '', backPick: V.back ? V.back.pick : () => {},
      tools: V.tools, toolLink: V.toolLink, toolNote: V.toolNote, hasToolRow: V.tools.length > 0 || !!V.toolNote || !!V.toolLink, info: V.info, infoLink: V.infoLink, sections: V.sections, tail: V.tail });
  }
}
