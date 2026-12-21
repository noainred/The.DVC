class Component extends DCLogic {
  state = __INIT__;

  cfg() { return __CFG__; }

  ic() {
    return this._ic || (this._ic = {
      r: 'M9 6l6 6-6 6', d: 'M6 9l6 6 6-6', none: '',
      layers: 'M12 3 3 7.5l9 4.5 9-4.5L12 3z M3 12l9 4.5 9-4.5 M3 16.5 12 21l9-4.5',
      hex: 'M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5L12 2.5z',
      corp: 'M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16 M15 10h3a2 2 0 0 1 2 2v9 M2.5 21h19 M8 7.5h3 M8 11.5h3 M8 15.5h3',
      folder: 'M3 7a2 2 0 0 1 2-2h4l2 2.2h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z',
      warn: 'M12 3.5 2.5 20h19L12 3.5z M12 10v4.5 M12 17.3v.2',
      tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z M7.5 7.6v.1',
      check: 'M9 11.5l3 3L21 5 M20 12.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10',
      rules: 'M4 21v-7 M4 10V3 M12 21v-9 M12 8V3 M20 21v-5 M20 12V3 M1.5 14h5 M9.5 8h5 M17.5 16h5',
      unlink: 'M9 17H7a5 5 0 0 1 0-10h2 M15 7h2a5 5 0 0 1 0 10h-2',
      inbox: 'M22 12h-6l-2 3h-4l-2-3H2 M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z',
      globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9s1.300-6.3 3.8-9z',
      ask: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M9.6 9.3a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.9 M12 16.8v.2',
      region: 'M12 21s-6.5-5.6-6.5-10.5a6.500 6.500 0 0 1 13 0C18.500 15.400 12 21 12 21z M12 8.2a2.300 2.300 0 1 0 0 4.600 2.300 2.300 0 0 0 0-4.600z',
    });
  }

  /* ── 가상 데이터(결정적) — 법인 28곳 · 전역 서비스 12개. 이름·수치는 전부 가상이다 ── */
  db() {
    if (this._db) return this._db;
    let seed = 20261221;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const REG = [['아시아', ['KR1', 'KR2', 'CN1', 'CN2', 'VN1', 'IN1', 'ID1', 'TH1', 'MY1', 'JP1']], ['유럽', ['PL1', 'HU1', 'DE1', 'CZ1', 'SK1', 'TR1']],
      ['미주', ['US-E1', 'US-W1', 'MX1', 'BR1', 'CA1', 'AR1']], ['중동·아프리카', ['AE1', 'SA1', 'EG1', 'ZA1', 'MA1', 'IL1']]];
    const GL = [['ERP', 1, '업무시스템', 0.95], ['MES', 1, '업무시스템', 0.8], ['DB', 1, '인프라', 0.9], ['메일', 1, '공통', 0.5], ['그룹웨어', 2, '공통', 0.7], ['파일서버', 2, '공통', 0.75],
      ['VDI', 2, '', 0.45], ['백업', 2, '인프라', 0.85], ['웹', 2, '업무시스템', 0.5], ['보안', 2, '인프라', 0.6], ['모니터링', 3, '인프라', 0.7], ['개발·검증', 3, '업무시스템\\검증계', 0.4]];
    const LOCAL = { KR1: ['사내 포탈', '공통'], KR2: ['설비 수집', '업무시스템'], PL1: ['SCADA', '업무시스템'], 'US-E1': ['BI 리포트', ''], VN1: ['근태', '공통'], DE1: ['CAD 라이선스', ''], MX1: ['출입 관제', ''] };
    const OWN = { ERP: 'erp-ops@corp.example', MES: 'mes-ops@corp.example', DB: 'dba@corp.example', 메일: 'mail-ops@corp.example' };
    const mk = (c, name, tier, path, gid) => {
      const vm = int(3, 44); const bm = rnd() < 0.28 ? int(1, 6) : 0; const off = rnd() < 0.3 ? int(1, 3) : 0; const fail = rnd() < 0.12 ? int(1, 3) : 0;
      return { id: c.id + '/' + name, corp: c.id, name, tier, path, gid, vm, bm, n: vm + bm, hosts: Math.min(vm, int(2, 14)), on: vm + bm - off,
        cpu: int(9, 78), mem: int(24, 88), faults: rnd() < 0.09 ? int(1, 2) : 0, bkOk: vm - fail, bkFail: fail, pin: rnd() < 0.25 ? int(1, 3) : 0,
        vcpu: vm * int(2, 8), memGB: vm * int(4, 24), stoGB: vm * int(40, 400), owner: OWN[name] || (rnd() < 0.35 ? 'infra@corp.example' : '') };
    };
    const corps = []; const services = [];
    for (const [region, ids] of REG) for (const id of ids) {
      const c = { id, region, writable: !['CN2', 'BR1', 'AR1'].includes(id), orphan: id === 'AR1', unread: id === 'TR1', un: 0 };
      corps.push(c);
      c.un = id === 'MA1' ? 37 : (rnd() < 0.6 ? int(3, 26) : 0);
      if (id === 'MA1') continue;
      for (const [name, tier, path, p] of GL) if (rnd() <= p) services.push(mk(c, name, tier, path, name));
      if (LOCAL[id]) services.push(mk(c, LOCAL[id][0], 3, LOCAL[id][1], ''));
    }
    corps.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
    const globals = GL.map(([name, tier]) => { const ss = services.filter((s) => s.gid === name); return { id: name, name, tier, ss, corps: ss.map((s) => s.corp), owner: OWN[name] || '' }; });
    const unmapped = [{ corp: 'KR1', kind: '태그 값', value: 'svc=MES-OLD', n: 6 }, { corp: 'KR1', kind: '스캔 엔트리 라벨', value: 'WMS', n: 4 }, { corp: 'PL1', kind: '태그 값', value: 'app=qa', n: 3 },
      { corp: 'PL1', kind: '스캔 엔트리 라벨', value: 'SCADA-2', n: 2 }, { corp: 'US-E1', kind: '태그 값', value: 'svc=tableau', n: 5 }, { corp: 'AE1', kind: '스캔 엔트리 라벨', value: 'HR', n: 1 }];
    const review = {
      drift: [{ corp: 'KR1', name: 'kr1-erp-db-03', pin: 'DB', auto: 'ERP' }, { corp: 'KR1', name: 'kr1-mes-ap-11', pin: 'MES', auto: '웹' }, { corp: 'AE1', name: 'ae1-file-02', pin: '파일서버', auto: '백업' }, { corp: 'US-E1', name: 'use1-web-07', pin: '웹', auto: 'ERP' }],
      mismatch: [{ corp: 'HU1', name: 'hu1-r740-02' }], ghosts: [{ corp: 'KR2', name: 'iu:KR2:4f1c…a9' }, { corp: 'AE1', name: 'st:7XK…2' }], tagAmb: [{ corp: 'DE1', name: 'de1-app-05' }], overlap: [{ corp: 'MX1', name: 'mx1-mon-01' }],
    };
    const sById = {}; for (const s of services) sById[s.id] = s;
    const cById = {}; for (const c of corps) cById[c.id] = c;
    this._db = { REG, corps, services, globals, unmapped, review, sById, cById, noCorp: 3 };
    return this._db;
  }

  num(n) { return Number(n).toLocaleString('en-US'); }
  sum(list, f) { return list.reduce((a, x) => a + (f ? f(x) : x.n), 0); }

  qOf(corp, cset, zero) {
    const D = this.db();
    if (zero) return { un: 0, unmapped: 0, review: 0, meta: '드리프트·불일치·유령·모호 없음', parts: [] };
    const inC = (x) => (corp ? x.corp === corp : (!cset || cset.has(x.corp)));
    const un = corp === '-' ? D.noCorp : D.corps.filter((c) => (corp ? c.id === corp : (!cset || cset.has(c.id)))).reduce((a, c) => a + c.un, 0) + (!corp && !cset ? D.noCorp : 0);
    const R = D.review;
    const parts = [['드리프트', R.drift], ['법인 불일치', R.mismatch], ['유령', R.ghosts], ['태그 모호', R.tagAmb], ['규칙 겹침', R.overlap]].map(([l, a]) => [l, a.filter(inC).length]).filter((p) => p[1]);
    return { un, unmapped: D.unmapped.filter(inC).length, review: parts.reduce((a, p) => a + p[1], 0), parts, meta: parts.length ? parts.map((p) => p[0] + ' ' + p[1]).join(' · ') : '드리프트·불일치·유령·모호 없음' };
  }

  icKey(path) { if (!this._rev) { this._rev = {}; const I = this.ic(); for (const k of Object.keys(I)) this._rev[I[k]] = k; } return this._rev[path] || 'none'; }

  /* ── 트리 행 ── */
  rowMaker(o, rows) {
    const I = this.ic(); const open = o.open || {};
    return (id, depth, icon, name, x) => {
      x = x || {};
      rows.push({ id, cls: (x.grp ? 'grp ' : '') + (x.warn ? 'warn ' : '') + (x.ok ? 'ok ' : '') + (x.dim ? 'dim ' : '') + (o.sel === id && !x.noSel ? 'on ' : '') + (x.gap ? 'gap' : ''),
        gw: depth * 18, cr: !!x.fold && !open[id], cd: !!x.fold && !!open[id], i: { [this.icKey(icon)]: true }, name, sub: x.sub || '', tier: x.tier ? String(x.tier) : '', tierCls: x.tier ? 't' + x.tier : '',
        tag: x.tag || '', hasCnt: x.cnt != null, cnt: x.cnt != null ? this.num(x.cnt) : '', title: x.title || name, pick: () => o.pick(id, !!x.fold) });
    };
  }

  /** 법인 하나의 아래(폴더 › 서비스 · 미지정 · 큐 · 규칙). queues = A안에서만 큐·규칙 노드를 단다. */
  corpRows(R, c, cs, depth, o, queues) {
    const I = this.ic(); const open = o.open || {};
    const nodes = { '': { path: '', kids: [], ss: [] } };
    const ensure = (p) => { if (nodes[p]) return nodes[p]; const i = p.lastIndexOf('\\'); const par = ensure(i < 0 ? '' : p.slice(0, i)); const n = { path: p, name: i < 0 ? p : p.slice(i + 1), kids: [], ss: [] }; par.kids.push(n); nodes[p] = n; return n; };
    for (const s of cs) ensure(s.path || '').ss.push(s);
    const total = (n) => this.sum(n.ss) + n.kids.reduce((a, k) => a + total(k), 0);
    const walk = (n, d) => {
      n.kids.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
      for (const k of n.kids) { const fid = 'f:' + c.id + ':' + k.path; R(fid, d, I.folder, k.name, { fold: 1, cnt: total(k) }); if (open[fid]) walk(k, d + 1); }
      for (const s of n.ss.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'))) R('s:' + s.id, d, I.hex, s.name, { tier: s.tier, cnt: s.n });
    };
    walk(nodes[''], depth);
    if (!cs.length) R('c:' + c.id, depth, I.none, '서비스 없음', { dim: 1, noSel: 1, title: '이 법인에는 아직 서비스가 없습니다' });
    const q = this.qOf(c.id, null, o.zeroQ);
    if (queues) {
      if (q.un) R('u:' + c.id, depth, I.warn, '미지정', { warn: 1, cnt: q.un });
      if (q.unmapped) R('m:' + c.id, depth, I.tag, '매핑 안 된 값', { warn: 1, cnt: q.unmapped });
      if (q.review) R('r:' + c.id, depth, I.check, '검토 필요', { warn: 1, cnt: q.review });
      R('rl:' + c.id, depth, I.rules, '소속 규칙', { dim: 1 });
    } else if (q.un) R('u:' + c.id, depth, I.warn, '(미지정)', { warn: 1, cnt: q.un });
  }

  corpTag(c) { return c.orphan ? '해제' : (!c.writable ? '조회 전용' : (c.unread ? '못 읽음' : '')); }

  /** A안 — 탐색 전체를 한 트리로. */
  treeA(o) {
    const D = this.db(); const I = this.ic(); const rows = []; const R = this.rowMaker(o, rows); const open = o.open || {};
    const corps = D.corps.filter((c) => (!o.only || o.only.includes(c.id)) && (!o.mine || c.writable));
    const cset = new Set(corps.map((c) => c.id));
    const svcs = D.services.filter((s) => cset.has(s.corp));
    const of = (id) => svcs.filter((s) => s.corp === id);
    const corpN = (c) => this.sum(of(c.id)) + c.un;
    const gl = D.globals.map((g) => ({ g, ss: g.ss.filter((s) => cset.has(s.corp)) })).filter((x) => x.ss.length);
    const q = (o.q || '').trim().toLowerCase();
    if (q) {
      for (const x of gl) if (x.g.name.toLowerCase().includes(q)) R('g:' + x.g.id, 0, I.layers, x.g.name, { sub: '전 법인', tier: x.g.tier, cnt: this.sum(x.ss) });
      for (const c of corps) {
        const hs = of(c.id).filter((s) => (s.name + ' ' + s.path).toLowerCase().includes(q));
        if (!c.id.toLowerCase().includes(q) && !hs.length) continue;
        R('c:' + c.id, 0, I.corp, c.id, { cnt: corpN(c), tag: this.corpTag(c) });
        for (const s of hs) R('s:' + s.id, 1, I.hex, s.name, { sub: s.path ? s.path.replace(/\\/g, ' › ') : '', tier: s.tier, cnt: s.n });
      }
      return rows;
    }
    R('g', 0, I.layers, '서비스(전 법인)', { grp: 1, fold: 1, cnt: gl.length });
    if (open.g) {
      for (const x of gl) R('g:' + x.g.id, 1, I.hex, x.g.name, { tier: x.g.tier, cnt: this.sum(x.ss), title: x.g.name + ' — ' + x.ss.length + '법인' });
      const ul = svcs.filter((s) => !s.gid);
      if (ul.length) R('unlinked', 1, I.unlink, '법인 전용 · 연결 없음', { cnt: ul.length, title: '법인 전용(전역 연결 없음)' });
    }
    const Q = this.qOf('', o.only || o.mine ? cset : null, o.zeroQ); const qt = Q.un + Q.unmapped + Q.review;
    R('q', 0, I.inbox, '정리할 것', { grp: 1, fold: 1, gap: 1, cnt: qt, warn: qt > 0, ok: !qt });
    if (open.q) {
      R('q:un', 1, I.warn, '미지정', { warn: Q.un > 0, ok: !Q.un, cnt: Q.un });
      R('q:unmapped', 1, I.tag, '매핑 안 된 값', { warn: Q.unmapped > 0, ok: !Q.unmapped, cnt: Q.unmapped });
      R('q:review', 1, I.check, '검토 필요', { warn: Q.review > 0, ok: !Q.review, cnt: Q.review, title: '검토 필요 — ' + Q.meta });
    }
    R('rules', 0, I.rules, '소속 규칙 · 판정 순서', { grp: 1, gap: 1 });
    R('c', 0, I.corp, '법인별 인프라', { grp: 1, fold: 1, gap: 1, cnt: corps.length });
    if (open.c) {
      const one = (c, d) => { const id = 'c:' + c.id; R(id, d, I.corp, c.id, { fold: 1, cnt: corpN(c), tag: this.corpTag(c) }); if (open[id]) this.corpRows(R, c, of(c.id), d + 1, o, true); };
      if (o.region) {
        for (const [region] of D.REG) { const cs = corps.filter((c) => c.region === region); if (!cs.length) continue; const rid = 'rg:' + region; R(rid, 1, I.region, region, { fold: 1, cnt: cs.length }); if (open[rid]) for (const c of cs) one(c, 2); }
      } else for (const c of corps) one(c, 1);
      if (!o.only && !o.mine) R('u:-', 1, I.ask, '(법인 미지정)', { warn: 1, cnt: D.noCorp });
    }
    return rows;
  }

  /** B안 · 법인별 인프라 축 — 지금 트리 그대로(전체 법인 · 법인 › 폴더 › 서비스 · (미지정)), 모양만. */
  treeB(o) {
    const D = this.db(); const I = this.ic(); const rows = []; const R = this.rowMaker(o, rows); const open = o.open || {};
    const of = (id) => D.services.filter((s) => s.corp === id);
    const corpN = (c) => this.sum(of(c.id)) + c.un;
    const q = (o.q || '').trim().toLowerCase();
    if (q) {
      for (const c of D.corps) {
        const hs = of(c.id).filter((s) => (s.name + ' ' + s.path).toLowerCase().includes(q));
        if (!c.id.toLowerCase().includes(q) && !hs.length) continue;
        R('c:' + c.id, 0, I.corp, c.id, { cnt: corpN(c), tag: this.corpTag(c) });
        for (const s of hs) R('s:' + s.id, 1, I.hex, s.name, { sub: s.path ? s.path.replace(/\\/g, ' › ') : '', tier: s.tier, cnt: s.n });
      }
      return rows;
    }
    R('c', 0, I.globe, '전체 법인', { grp: 1, cnt: D.corps.reduce((a, c) => a + corpN(c), 0) + D.noCorp });
    for (const c of D.corps) { const id = 'c:' + c.id; R(id, 0, I.corp, c.id, { fold: 1, cnt: corpN(c), tag: this.corpTag(c) }); if (open[id]) this.corpRows(R, c, of(c.id), 1, o, false); }
    R('u:-', 0, I.ask, '(법인 미지정)', { warn: 1, cnt: D.noCorp });
    return rows;
  }

  /** B안 · 서비스별(전 법인) 축 — 지금 왼쪽 목록(전역 서비스 · 법인 전용)을 같은 트리 모양으로. */
  treeBsvc(o) {
    const D = this.db(); const I = this.ic(); const rows = []; const R = this.rowMaker(o, rows);
    R('g', 0, I.layers, '전역 서비스', { grp: 1, cnt: D.globals.length });
    for (const g of D.globals) R('g:' + g.id, 1, I.hex, g.name, { tier: g.tier, cnt: this.sum(g.ss), sub: g.corps.length + '법인' });
    const ul = D.services.filter((s) => !s.gid);
    R('unlinked', 0, I.unlink, '법인 전용(전역 연결 없음)', { grp: 1, gap: 1, cnt: ul.length });
    for (const s of ul) R('ul:' + s.id, 1, I.hex, s.name, { sub: s.corp, cnt: s.n });
    return rows;
  }

  anc(id) {
    const D = this.db(); const k = id.split(':')[0]; const rest = id.slice(k.length + 1);
    const folders = (corp, path) => { const out = []; if (!path) return out; const ps = path.split('\\'); for (let i = 1; i <= ps.length; i++) out.push('f:' + corp + ':' + ps.slice(0, i).join('\\')); return out; };
    if (id === 'unlinked' || (k === 'g' && rest)) return ['g'];
    if (k === 'q' && rest) return ['q'];
    if (k === 'c' && rest) return ['c'];
    if (['u', 'm', 'r', 'rl'].includes(k)) return rest && rest !== '-' ? ['c', 'c:' + rest] : ['c'];
    if (k === 'f') { const corp = rest.split(':')[0]; return ['c', 'c:' + corp].concat(folders(corp, rest.slice(corp.length + 1)).slice(0, -1)); }
    if (k === 's') { const s = D.sById[rest]; return s ? ['c', 'c:' + s.corp].concat(folders(s.corp, s.path)) : []; }
    return [];
  }

  pick(id, fold) {
    const S = this.state; const cf = this.cfg(); const open = Object.assign({}, S.open);
    if (fold && (S.sel === id || !open[id])) open[id] = !open[id];
    const patch = { sel: id.startsWith('ul:') ? 'unlinked' : (id.startsWith('rg:') ? S.sel : id), open };
    if (cf.variant === 'B') patch.view = id.startsWith('u:') ? 'un' : (id.startsWith('s:') ? 'svc' : S.view);
    if (cf.narrow && !fold) patch.nav = false;
    this.setState(patch);
  }

  go(id, view) {
    const open = Object.assign({}, this.state.open); for (const a of this.anc(id)) open[a] = true;
    const patch = { sel: id, open, nav: false };
    if (view) patch.view = view;
    this.setState(patch);
  }

  /* ── 오른쪽 본문(지금 화면의 카드들 — 탐색만 바꾸고 본문은 그대로 쓴다) ── */
  C(o) { return Object.assign({ tier: '', tierCls: '', lnk: '', pick: null, b: '', t: '', cls: '', badges: [], bars: [], sub: '', btn: '', btn2: '', sel: '' }, o); }
  sec(o) {
    const s = Object.assign({ filter: false, title: '', sub: '', chips: [], cols: [], rows: [], steps: [], form: [], formBtns: [], note: '', tcls: '' }, o);
    s.hasChips = s.chips.length > 0; s.hasTable = s.cols.length > 0 && s.rows.length > 0;
    if (s.cols.length && !s.rows.length) s.note = (s.empty || '해당하는 항목이 없습니다.') + (s.note ? ' ' + s.note : ''); s.hasSteps = s.steps.length > 0; s.hasForm = s.form.length > 0;
    return s;
  }
  usage(s) { return this.C({ bars: [{ l: 'CPU', w: s.cpu + '%', v: s.cpu + '%' }, { l: 'MEM', w: s.mem + '%', v: s.mem + '%' }] }); }

  svcRow(s, showCorp, nav) {
    const C = (o) => this.C(o); const cells = [];
    cells.push(C({ lnk: s.name, pick: () => nav(s), sub: (s.path ? s.path.replace(/\\/g, ' › ') : '(루트)') + ' · ' + (s.owner || '담당자 미지정') }));
    cells.push(C({ tier: String(s.tier), tierCls: 't' + s.tier }));
    if (showCorp) cells.push(C({ t: s.corp }));
    cells.push(C({ b: 'VM ' + s.vm + ' · BM ' + s.bm, sub: '호스트 ' + s.hosts + ' · 켜짐 ' + s.on + '/' + s.n }));
    cells.push(this.usage(s));
    cells.push(s.faults ? C({ badges: [{ t: String(s.faults), tone: 'red' }] }) : C({ t: '0', cls: 'muted' }));
    cells.push(C({ badges: [{ t: String(s.bkOk), tone: 'green' }].concat(s.bkFail ? [{ t: String(s.bkFail), tone: 'red' }] : []) }));
    cells.push(C({ t: '폴더 ' + (s.n - s.pin) + (s.pin ? ' · 고정 ' + s.pin : '') }));
    return { cls: '', cells };
  }

  view(S) {
    const D = this.db(); const cf = this.cfg(); const A = cf.variant === 'A'; const C = (o) => this.C(o); const num = (n) => this.num(n);
    const id = S.sel; const k = id.split(':')[0]; const rest = id.slice(k.length + 1);
    const V = { crumb: [], headTabs: [], kpis: [], tools: [], toolNote: '', sections: [] };
    const cb = (t, cls) => V.crumb.push({ t, cls: cls || '' });
    const kpi = (l, v, m, tone, pick) => V.kpis.push({ l, v: String(v), m, cls: (tone || '') + (String(v).length > 7 ? ' sm' : ''), pick: pick || (() => {}) });

    /* 서비스별(전 법인) */
    if (id === 'g') {
      cb('서비스(전 법인)', 'b');
      V.headTabs = [{ l: '커버리지 매트릭스', cls: 'on', pick: () => {} }, { l: '목록', cls: '', pick: () => {} }];
      const rows = D.globals.map((g) => ({ cls: '', cells: [C({ lnk: g.name, pick: () => this.go('g:' + g.id) }), C({ tier: String(g.tier), tierCls: 't' + g.tier }), C({ t: String(g.corps.length) }), C({ b: num(this.sum(g.ss)) })]
        .concat(D.REG.map(([region]) => { const ss = g.ss.filter((s) => D.cById[s.corp].region === region); const f = this.sum(ss, (s) => s.faults); return ss.length ? C({ b: num(this.sum(ss)), badges: f ? [{ t: String(f), tone: 'red' }] : [] }) : C({ t: '–', cls: 'muted' }); })) }));
      V.sections.push(this.sec({ title: '커버리지 매트릭스', sub: '행 = 전역 서비스 · 열 = 법인(지역별 — 접어 합계 한 칸) · 칸 = 구성원 수(붉은 배지 = 열린 부품 장애)',
        chips: [{ l: '구성원 수', cls: 'on' }, { l: '부품 장애', cls: '' }, { l: 'CPU(가중)', cls: '' }, { l: 'vCPU 할당', cls: '' }],
        cols: ['서비스', '등급', '법인', '합계'].concat(D.REG.map(([r, ids]) => '▸ ' + r + ' (' + ids.length + ')')), rows, note: '지금 화면 그대로입니다(칸 모드 · 지역 접기/펼치기 · 칸을 누르면 그 법인의 구성원). 시안에서는 지역을 모두 접은 모습만 그렸습니다.' }));
      return V;
    }
    if (k === 'g') {
      const g = D.globals.find((x) => x.id === rest); cb('서비스(전 법인)'); cb(g.name, 'b');
      const f = this.sum(g.ss, (s) => s.faults); const bf = this.sum(g.ss, (s) => s.bkFail);
      kpi('법인', g.corps.length, g.corps.slice(0, 4).join(' · ') + (g.corps.length > 4 ? ' 외 ' + (g.corps.length - 4) : ''));
      kpi('구성원', num(this.sum(g.ss)), 'VM ' + num(this.sum(g.ss, (s) => s.vm)) + ' · 베어메탈 ' + this.sum(g.ss, (s) => s.bm));
      const gb = (v) => num(v) + ' GB';
      kpi('vCPU 합', num(this.sum(g.ss, (s) => s.vcpu)), '베어메탈 코어 별도');
      kpi('메모리', gb(this.sum(g.ss, (s) => s.memGB)), 'VM 할당');
      kpi('스토리지', gb(this.sum(g.ss, (s) => s.stoGB)), 'VM 할당(스냅샷)');
      kpi('장애·백업 실패', f + bf, '부품 장애 ' + f + ' · 백업 실패·지연 ' + bf, f + bf ? 'red' : '');
      V.sections.push(this.sec({ title: g.name + ' — 법인별 투입 자원', sub: '전역 담당자 ' + (g.owner || '미지정') + ' · 행을 누르면 그 법인의 구성원·영향 호스트',
        cols: ['법인', '구성원', 'vCPU', '메모리 GB', '스토리지 GB', '사용률', '부품 장애', '백업 24h'],
        rows: g.ss.map((s) => ({ cls: '', cells: [C({ b: s.corp, sub: s.name + ' · ' + (s.owner || '담당자 미지정') }), C({ b: 'VM ' + s.vm + ' · BM ' + s.bm, sub: '호스트 ' + s.hosts }), C({ t: num(s.vcpu) }), C({ t: num(s.memGB) }), C({ t: num(s.stoGB) }), this.usage(s),
          s.faults ? C({ badges: [{ t: String(s.faults), tone: 'red' }] }) : C({ t: '0', cls: 'muted' }), C({ badges: [{ t: String(s.bkOk), tone: 'green' }].concat(s.bkFail ? [{ t: String(s.bkFail), tone: 'red' }] : []) })] })),
        note: 'vCPU·메모리·스토리지 = 할당 합계 · 사용률은 가중 평균(못 읽은 서버 제외) · 지금 읽지 못한 법인은 사용률·장애가 ‘—’.' }));
      return V;
    }
    if (id === 'unlinked') {
      cb('서비스(전 법인)'); cb('법인 전용(전역 연결 없음)', 'b');
      const ul = D.services.filter((s) => !s.gid);
      V.sections.push(this.sec({ title: '그 법인에만 있는 서비스', sub: ul.length + '개 · 이름이 같은 전역이 있으면 제안합니다',
        cols: ['서비스', '법인', '구성원', '전역 서비스에 연결'], tcls: 'sm',
        rows: ul.map((s) => ({ cls: '', cells: [C({ lnk: s.name, pick: () => this.go('s:' + s.id, 'svc'), sub: s.path || '(루트)' }), C({ t: s.corp }), C({ b: s.n + '대' }), C(D.cById[s.corp].writable ? { sel: '전역에 연결…', btn: '연결' } : { t: '조회 전용', cls: 'muted' })] })),
        note: A ? '' : '지금은 이 연결 칸이 왼쪽 목록 안에 세로로 쌓여 있습니다 — B안도 이 표로 옮기는 것을 제안합니다(달라지는 점).' }));
      return V;
    }
    if (id === 'q') {
      const Q = this.qOf('', null); cb('정리할 것', 'b'); cb('전체 법인', 'chip');
      kpi('(미지정)', num(Q.un), '출처별로 묶어 연결합니다', Q.un ? 'amber' : 'green', () => this.go('q:un'));
      kpi('매핑 안 된 값', Q.unmapped, '규칙 값에 맞는 서비스 없음', Q.unmapped ? 'amber' : 'green', () => this.go('q:unmapped'));
      kpi('검토 필요', Q.review, Q.meta, Q.review ? 'red' : 'green', () => this.go('q:review'));
      V.sections.push(this.sec({ title: '정리할 것', sub: '사람이 정해 줘야 하는 것만 모았습니다',
        steps: [{ h: '미지정', p: '어느 규칙에도 안 걸린 구성원 — 출처(vCenter 폴더 · 스캔 엔트리)별 묶음으로 한 번에 연결합니다.' }, { h: '매핑 안 된 값', p: '규칙 값(태그 값 · 스캔 라벨)에 맞는 서비스가 없는 것 — 서비스로 만들거나 기존 서비스에 연결합니다.' }, { h: '검토 필요', p: '드리프트(고정 ≠ 자동 판정) · 법인 불일치 · 유령 키 · 태그 모호 · 규칙 겹침.' }],
        note: '법인 하나만 보려면 왼쪽 ‘법인별 인프라’ 에서 그 법인을 펼쳐 같은 이름의 노드를 고릅니다.' }));
      return V;
    }

    /* 법인별 인프라 — 범위(전체 · 법인 · 폴더 · 서비스) × 보기(서비스별 · 미지정 · 매핑 안 된 값 · 검토 · 소속 규칙) */
    let corp = ''; let path = ''; let svc = null; let view = A ? 'svc' : S.view; let nocorp = false;
    if (k === 'c') corp = rest;
    else if (k === 'f') { corp = rest.split(':')[0]; path = rest.slice(corp.length + 1); }
    else if (k === 's') { svc = D.sById[rest]; corp = svc.corp; path = ''; }
    else if (k === 'u') { nocorp = rest === '-'; corp = nocorp ? '' : rest; if (A) view = 'un'; }
    else if (k === 'm') { corp = rest; view = 'unmapped'; }
    else if (k === 'r') { corp = rest; view = 'review'; }
    else if (k === 'rl') { corp = rest; view = 'rules'; }
    else if (k === 'q') view = rest;
    else if (id === 'rules') view = 'rules';
    const c = corp ? D.cById[corp] : null;
    const inScope = (s) => (!corp || s.corp === corp) && (!path || s.path === path || s.path.startsWith(path + '\\')) && (!svc || s.id === svc.id);
    const shown = nocorp ? [] : D.services.filter(inScope);
    const Q = this.qOf(nocorp ? '-' : corp, null);
    const VIEW = { svc: '서비스별', un: '미지정', unmapped: '매핑 안 된 값', review: '검토 필요', rules: '소속 규칙' };
    const toView = (v) => { if (!A) return this.setState({ view: v }); this.go(v === 'svc' ? (corp ? 'c:' + corp : 'c') : (corp ? { un: 'u:', unmapped: 'm:', review: 'r:', rules: 'rl:' }[v] + corp : (v === 'rules' ? 'rules' : 'q:' + v))); };

    if (A && view !== 'svc' && !corp && !nocorp) { cb(view === 'rules' ? '소속 규칙 · 판정 순서' : '정리할 것', view === 'rules' ? 'b' : ''); if (view !== 'rules') { cb(VIEW[view], 'b'); cb('전체 법인', 'chip'); } }
    else {
      cb(A ? '법인별 인프라' : '전체 법인', corp || nocorp ? '' : 'b');
      if (corp) cb(corp, !path && !svc && view === 'svc' ? 'b' : '');
      const ps = svc ? (svc.path ? svc.path.split('\\') : []) : (path ? path.split('\\') : []);
      ps.forEach((p, i) => cb(p, !svc && i === ps.length - 1 ? 'b' : ''));
      if (svc) cb(svc.name, 'b');
      if (nocorp) cb('(법인 미지정)', 'amber');
      else if (A && view !== 'svc') cb(VIEW[view], view === 'rules' ? 'b' : 'amber');
      else if (!A && k === 'u') cb('(미지정)', 'amber');
    }
    if (!A) V.headTabs = [['svc', '서비스별'], ['un', '미지정 ' + num(Q.un)], ['unmapped', '매핑 안 된 값 ' + Q.unmapped], ['review', '검토 ' + Q.review], ['rules', '소속 규칙']].map(([v, l]) => ({ l, cls: view === v ? 'on' : '', pick: () => toView(v) }));

    if (!corp) V.toolNote = nocorp ? '법인 귀속이 없는 서버입니다 — 통합 서버 인벤토리에서 법인을 먼저 정합니다.' : '왼쪽 트리에서 법인을 고르면 폴더·서비스를 만들고 바꿀 수 있습니다.';
    else if (c.orphan) { V.toolNote = '이 vCenter 는 등록이 해제됐습니다 — 서비스·규칙·고정만 남아 있어 바꿀 수 없습니다.'; V.tools = [{ l: '법인 항목 정리…', cls: '' }]; }
    else if (!c.writable) V.toolNote = '이 법인은 조회 전용입니다.';
    else {
      V.tools = [{ l: '＋ 폴더', cls: '' }, { l: '＋ 서비스', cls: '' }, { l: '⊕ 한 대씩 고정', cls: '' }];
      if (path) { V.toolNote = '· 폴더 ‘' + path + '’'; V.tools.push({ l: '이름 바꾸기', cls: '' }, { l: '폴더 삭제…', cls: '' }); }
    }

    const showKpi = A ? view === 'svc' : true;
    if (showKpi) {
      const basis = svc || path ? corp + ' 법인 기준 · ' : '';
      kpi('서비스', shown.length, '등급1 ' + shown.filter((s) => s.tier === 1).length + ' · 법인 ' + new Set(shown.map((s) => s.corp)).size, '', () => toView('svc'));
      kpi('구성원(소속)', num(this.sum(shown)), 'VM ' + num(this.sum(shown, (s) => s.vm)) + ' · 베어메탈 ' + this.sum(shown, (s) => s.bm), '', () => toView('svc'));
      kpi('(미지정)', num(Q.un), basis + '출처별로 묶어 연결합니다', Q.un ? 'amber' : 'green', () => toView('un'));
      kpi('매핑 안 된 값', Q.unmapped, basis + '규칙 값에 맞는 서비스 없음', Q.unmapped ? 'amber' : 'green', () => toView('unmapped'));
      kpi('검토 필요', Q.review, basis + Q.meta, Q.review ? 'red' : 'green', () => toView('review'));
    }

    const svcNav = (s) => this.go('s:' + s.id, 'svc');
    if (view === 'svc') {
      if (svc) V.sections.push(this.sec({ title: '서비스 속성 — ' + svc.name, sub: c.writable ? '법인 관리자가 바꿉니다 · 감사 로그' : '조회 전용',
        form: [{ l: '이름', v: svc.name }, { l: '등급', v: '등급 ' + svc.tier + (svc.tier === 1 ? ' — 장애·백업 실패를 가장 먼저 본다' : '') }, { l: '담당자', v: svc.owner || '메일 또는 채널' }, { l: '메모', v: '예: 2026-12 DB 서버 교체 예정' }, { l: '폴더', v: svc.path || '(루트)' }, { l: '전역 서비스', v: svc.gid || '(연결 없음 — 이 법인 전용)' }],
        formBtns: c.writable ? [{ l: '저장', cls: 'pri' }, { l: '서비스 삭제', cls: 'danger' }] : [] }));
      const all = shown.slice().sort((a, b) => (a.corp + a.path + a.name).localeCompare(b.corp + b.path + b.name, 'ko'));
      const rows = all.slice(0, 12).map((s) => this.svcRow(s, !corp, svcNav));
      if (c && c.un && !svc && !path) rows.push({ cls: 'unrow', cells: [C({ lnk: '(미지정)', pick: () => toView('un'), badges: [{ t: '규칙 없음', tone: 'amber' }], sub: '어느 규칙에도 안 걸린 구성원' }), C({ t: '—', cls: 'muted' }), C({ b: c.un + '대' }), C({ t: '—', cls: 'muted' }), C({ t: '—', cls: 'muted' }), C({ t: '—', cls: 'muted' }), C({ t: '—', cls: 'muted' })] });
      V.sections.push(this.sec({ filter: true, title: '서비스별 현황', sub: shown.length + '개 · 행을 누르면 아래 구성원·영향 호스트',
        cols: ['서비스', '등급'].concat(!corp ? ['법인'] : [], ['구성원', '사용률', '부품 장애', '백업 24h', '소속 근거']), rows,
        note: (all.length > 12 ? '시안에서는 앞 12행만 그렸습니다(전체 ' + all.length + '행). ' : '') + 'CPU·메모리 = Σ(사용률×용량)÷Σ용량 · 꺼진 VM·못 읽은 서버는 합산에서 빠집니다 · 부품 장애 = 구성원 장애(+영향 호스트 장애) · 백업 = 그 법인 Bareos 최근 24시간' }));
      if (svc) {
        const slug = { ERP: 'erp', MES: 'mes', DB: 'db', VDI: 'vdi' }[svc.name] || 'svc';
        const ms = [0, 1, 2, 3, 4].map((i) => ({ cls: '', cells: [C({ badges: [{ t: i === 4 && svc.bm ? 'BM' : 'VM', tone: i === 4 && svc.bm ? 'amber' : 'blue' }], b: corp.toLowerCase() + '-' + slug + '-0' + (i + 1), sub: i === 4 && svc.bm ? '서비스태그 (가상)' : '/Production/' + svc.name }), C({ badges: [{ t: i === 1 && svc.pin ? '고정' : '폴더', tone: i === 1 && svc.pin ? 'purple' : 'blue' }] }),
          this.usage({ cpu: (svc.cpu + i * 7) % 90, mem: (svc.mem + i * 5) % 95 }), C({ t: (2 + i * 2) + ' · ' + (8 + i * 8) + 'GB' }), C({ t: '0', cls: 'muted' }), C({ badges: [{ t: '성공', tone: 'green' }] }), C({ t: 'esx-' + corp.toLowerCase() + '-0' + (i + 1), cls: 'mono', sub: '10.20.' + (i + 3) + '.' + (11 + i) })] }));
        V.sections.push(this.sec({ title: svc.name, sub: '구성원 · ' + svc.n + '대', cols: ['이름', '소속 근거', '사용률', 'vCPU·메모리', '부품 장애', '백업', '호스트 · IP'], rows: ms, note: '시안에서는 5대만 그렸습니다. 그 아래 ‘영향 호스트(파생)’ 표도 지금 화면 그대로 이어집니다.' }));
      }
    }
    if (view === 'un') {
      const list = nocorp ? [{ corp: '—', n: D.noCorp, b: '법인 귀속 없음 — 어느 귀속 규칙에도 맞지 않음', sub: '통합 서버 인벤토리에서 법인을 정합니다', act: {} }]
        : D.corps.filter((x) => (!corp || x.id === corp) && x.un).flatMap((x) => { const a = Math.ceil(x.un * 0.6); return [{ corp: x.id, n: a, b: 'vCenter 폴더 /Discovered virtual machine', sub: 'VM · 폴더 규칙 없음', act: x.writable ? { sel: '서비스 고르기', btn: '이 폴더를 연결', btn2: '서비스로 만들기' } : { t: '조회 전용', cls: 'muted' } }]
          .concat(x.un - a ? [{ corp: x.id, n: x.un - a, b: '스캔 엔트리 10.' + (x.un + 10) + '.0.0/24 — 라벨 없음', sub: '베어메탈 · iDRAC 스캔', act: x.writable ? { sel: '서비스 고르기', btn: '이 엔트리에 서비스 라벨 붙이기' } : { t: '조회 전용', cls: 'muted' } }] : []); });
      V.sections.push(this.sec({ title: '(미지정) — 출처별 묶음', sub: num(this.sum(list)) + '대 · ' + list.length + '묶음 · 묶음 단위로 연결하면 같은 출처의 서버가 한 번에 들어갑니다',
        cols: ['출처 묶음', '법인', '대수', '연결'], rows: list.slice(0, 10).map((g) => ({ cls: '', cells: [C({ b: g.b, sub: g.sub }), C({ t: g.corp }), C({ b: g.n + '대' }), C(g.act)] })), note: list.length > 10 ? '시안에서는 앞 10묶음만 그렸습니다(전체 ' + list.length + '묶음).' : '' }));
    }
    if (view === 'unmapped') {
      const list = D.unmapped.filter((x) => !corp || x.corp === corp);
      V.sections.push(this.sec({ title: '매핑 안 된 값', sub: list.length + '건 · 서비스는 자동으로 만들지 않습니다 — 만들거나 기존 서비스에 연결합니다', cols: ['종류', '값', '법인', '대수', '조치'],
        rows: list.map((x) => ({ cls: '', cells: [C({ t: x.kind }), C({ b: x.value, cls: 'mono' }), C({ t: x.corp }), C({ t: x.n + '대' }), C({ sel: '기존 서비스에 연결', btn: '연결', btn2: '서비스로 만들기' })] })), note: list.length ? '' : '이 범위에는 매핑 안 된 값이 없습니다.' }));
    }
    if (view === 'review') {
      const R = D.review; const inC = (x) => !corp || x.corp === corp;
      const dr = R.drift.filter(inC); const gh = R.ghosts.filter(inC);
      const etc = [['법인 불일치', R.mismatch, '고정한 뒤 법인이 바뀜 — 그 고정은 무시합니다'], ['태그 모호', R.tagAmb, '태그가 둘 이상의 서비스에 걸림'], ['규칙 겹침', R.overlap, '다른 서비스로 가는 이름 규칙도 걸림']].flatMap(([l, a, why]) => a.filter(inC).map((x) => ({ l, why, x })));
      if (dr.length) V.sections.push(this.sec({ title: '드리프트(고정 ≠ 자동 판정)', sub: dr.length + '건 · 어느 쪽도 조용히 이기지 않습니다 — 고릅니다', cols: ['구성원', '법인', '고정', '자동 판정', '조치'],
        rows: dr.map((x) => ({ cls: '', cells: [C({ b: x.name }), C({ t: x.corp }), C({ badges: [{ t: x.pin, tone: 'purple' }] }), C({ badges: [{ t: x.auto, tone: 'blue' }] }), C({ btn: '고정 유지', btn2: '자동 판정으로' })] })) }));
      if (gh.length) V.sections.push(this.sec({ title: '유령 키(고정이 가리키는 서버가 없음)', sub: gh.length + '건', cols: ['키', '법인', '조치'], tcls: 'sm', rows: gh.map((x) => ({ cls: '', cells: [C({ t: x.name, cls: 'mono' }), C({ t: x.corp }), C({ btn: '유령 고정 정리…' })] })) }));
      if (etc.length) V.sections.push(this.sec({ title: '그 밖의 검토', sub: etc.length + '건', cols: ['종류', '구성원', '법인', '이유'], tcls: 'sm', rows: etc.map((e) => ({ cls: '', cells: [C({ badges: [{ t: e.l, tone: 'amber' }] }), C({ b: e.x.name }), C({ t: e.x.corp }), C({ t: e.why, cls: 'muted' })] })) }));
      if (!dr.length && !gh.length && !etc.length) V.sections.push(this.sec({ title: '검토 필요', sub: '0건', note: '이 범위에는 검토할 것이 없습니다.' }));
    }
    if (view === 'rules') {
      V.sections.push(this.sec({ title: '소속 판정 순서', sub: '위가 이깁니다 · 서비스는 자동으로 만들지 않습니다',
        steps: [{ h: '1. 고정(pin)', p: '사람이 한 대씩 정한 소속 — 자동 판정과 다르면 검토(드리프트)에 올립니다.' }, { h: '2. vCenter 폴더 규칙', p: 'VM 의 vCenter 폴더 경로 접두(가장 긴 접두가 이깁니다).' }, { h: '3. 스캔 엔트리 라벨', p: '베어메탈 — iDRAC 스캔 엔트리의 서비스 라벨(서비스명 또는 별칭).' }, { h: '4. vSphere 태그(선택)', p: '전역 태그 카테고리 + 법인이 켰을 때만.' }, { h: '5. 이름 규칙(선택)', p: '접두·접미 > 포함 · 긴 값 먼저.' }] }));
      if (corp) {
        const ss = D.services.filter((s) => s.corp === corp).slice(0, 5);
        V.sections.push(this.sec({ title: corp + ' 규칙', sub: '폴더 규칙 · 별칭 · 이름 규칙', cols: ['종류', '값', '서비스', '조치'], tcls: 'sm',
          rows: ss.map((s, i) => ({ cls: '', cells: [C({ badges: [{ t: i === 3 ? '이름 규칙' : (i === 4 ? '별칭' : '폴더 규칙'), tone: i === 3 ? 'gray' : (i === 4 ? 'teal' : 'blue') }] }), C({ t: i === 3 ? '접두 ' + corp.toLowerCase() + '-' : (i === 4 ? '스캔 라벨 ‘' + s.name + '-old’' : '/Production/' + s.name), cls: 'mono' }), C({ b: s.name }), C(c.writable ? { btn: '수정', btn2: '삭제' } : { t: '조회 전용', cls: 'muted' })] })), note: '규칙 추가(vCenter 폴더 가져오기 · 별칭 · 이름 규칙) 입력 줄은 지금 화면 그대로입니다 — 시안에서는 생략했습니다.' }));
      } else V.sections.push(this.sec({ title: '법인 규칙', sub: '', note: '왼쪽에서 법인을 펼쳐 ‘소속 규칙’ 을 고르면 그 법인의 폴더 규칙·별칭·이름 규칙을 봅니다. 전역 태그 카테고리는 전체 범위 관리자가 여기서 정합니다.' }));
    }
    return V;
  }

  panelOf(rows, x) {
    const S = this.state;
    return Object.assign({ cap: '', note: '', title: '', rows, search: false, toggle: false, add: false, foot: '', q: S.q || '', onQ: (e) => this.setState({ q: e.target.value }),
      mineCls: S.mine ? 'on' : '', mineStr: S.mine ? 'true' : 'false', onMine: () => this.setState({ mine: !this.state.mine }), empty: rows.length === 0 }, x);
  }

  statesVals() {
    const noop = () => {}; const base = { pick: noop, open: { g: false, q: true, c: true } };
    const P = (cap, note, o, x) => { const p = this.panelOf(this.treeA(Object.assign({}, base, o)), Object.assign({ cap, note, title: '탐색', search: true, toggle: true, onQ: noop, onMine: noop, q: o.q || '', mineCls: o.mine ? 'on' : '', mineStr: o.mine ? 'true' : 'false' }, x || {})); return p; };
    const panels = [
      P('① 찾는 중', '‘erp’ — 맞는 전역 서비스 · 법인 · 서비스만 평평하게(폴더 열림 상태와 무관 — 지금 동작과 같음). 서비스 행에는 폴더 경로를 덧붙입니다.', { q: 'erp', only: ['AE1', 'AR1', 'BR1', 'CA1', 'CN1', 'CN2'] }),
      P('② 법인 상태 배지', '조회 전용(BR1) · 등록 해제(AR1) · 서비스가 아직 없는 법인(MA1 — 미지정만 37). 배지는 지금 트리의 ‘해제’ 배지와 같은 자리입니다.', { only: ['AR1', 'BR1', 'MA1', 'TR1'], open: { c: true, q: false, 'c:BR1': true, 'c:MA1': true }, sel: 'c:MA1' }),
      P('③ 정리할 것이 없을 때', '0 은 초록 알약 — 큐 노드는 숨기지 않습니다(0건임을 확인할 수 있어야 합니다). 법인 아래 큐 노드는 0건이면 나오지 않습니다.', { zeroQ: true, only: ['KR1', 'KR2'], open: { q: true, c: true, 'c:KR1': true }, sel: 'q:review' }),
      P('④ 범위가 지정된 계정', '자기 법인(KR1 · KR2)만 — 그룹 숫자도 그 범위 기준이고 ‘(법인 미지정)’ 은 나오지 않습니다(지금 서버 규칙 그대로).', { only: ['KR1', 'KR2'], open: { g: true, q: true, c: true }, sel: 'c' }, { toggle: false }),
      P('⑤ 내 쓰기 범위만(선택 제안)', '스크린샷의 ‘My Teams’ 자리 — 켜면 쓰기 범위가 있는 법인만 남깁니다(법인 행의 writable 값 — 새 API 없음). 넣을지는 결정이 필요합니다.', { mine: true, only: ['AE1', 'AR1', 'BR1', 'CA1', 'CN1', 'CN2', 'CZ1'], open: { q: false, c: true } }),
      P('⑥ 지역으로 묶기(선택 제안)', '법인 28곳을 지역 4곳 아래로 — 커버리지 매트릭스의 열 묶음과 같은 지역 값입니다. 한 단계 깊어지는 대신 목록이 짧아집니다. 넣을지는 결정이 필요합니다.', { region: true, open: { q: false, c: true, 'rg:유럽': true, 'c:PL1': true }, sel: 'c:PL1' }),
    ];
    return { isApp: false, isStates: true, showSide: false, rootCls: 'st', layCls: 'st', vtag: '상태 · 선택 제안', showAxis: false, hideAxis: false, axisTabs: [], kpisTop: [], hasKpisTop: false, kpisIn: [], hasKpisIn: false,
      panels, crumb: [], headTabs: [], hasHeadTabs: false, tools: [], toolNote: '', sections: [], navShow: false, navLabel: '', navOpen: false, navClosed: false, navPick: noop, hasToolRow: false };
  }

  renderVals() {
    const cf = this.cfg();
    if (cf.mode === 'states') return this.statesVals();
    const S = this.state; const A = cf.variant === 'A'; const I = this.ic();
    const V = this.view(S);
    const base = { sel: S.sel, open: S.open, q: S.q, mine: S.mine, region: !!this.props.region, pick: (id, fold) => this.pick(id, fold) };
    let panel;
    if (A) panel = this.panelOf(this.treeA(base), { title: '탐색', search: true, toggle: true, foot: '숫자 = 구성원 수(그룹은 개수) · 같은 노드를 다시 누르면 접습니다' });
    else if (S.axis === 'svc') panel = this.panelOf(this.treeBsvc(base), { title: '전역 서비스', add: true });
    else panel = this.panelOf(this.treeB(base), { title: '법인 › 폴더 › 서비스', search: true, foot: '폴더 경로 구분자 \\ · 최대 10단계 · 같은 노드를 다시 누르면 접습니다' });
    const navOn = cf.narrow && A;
    const axis = (a) => () => this.setState({ axis: a, sel: a === 'svc' ? 'g' : 'c', view: 'svc', q: '' });
    const topK = !A && S.axis === 'corp' ? V.kpis : []; const inK = A || S.axis === 'svc' ? V.kpis : [];
    return { isApp: true, isStates: false, showSide: !cf.narrow, rootCls: cf.narrow ? 'nar' : '', layCls: '', vtag: cf.tag,
      showAxis: !A, hideAxis: A, axisTabs: [{ l: '서비스별(전 법인)', cls: S.axis === 'svc' ? 'on' : '', pick: axis('svc') }, { l: '법인별 인프라', cls: S.axis === 'corp' ? 'on' : '', pick: axis('corp') }],
      kpisTop: topK, hasKpisTop: topK.length > 0, kpisIn: inK, hasKpisIn: inK.length > 0,
      panels: navOn && !S.nav ? [] : [panel],
      navShow: navOn, navLabel: V.crumb.filter((x) => x.cls !== 'chip').map((x) => x.t).join(' › '), navOpen: navOn && !!S.nav, navClosed: navOn && !S.nav, navPick: () => this.setState({ nav: !this.state.nav }),
      crumb: V.crumb, headTabs: V.headTabs, hasHeadTabs: V.headTabs.length > 0, tools: V.tools, toolNote: V.toolNote, hasToolRow: V.tools.length > 0 || !!V.toolNote, sections: V.sections };
  }
}
