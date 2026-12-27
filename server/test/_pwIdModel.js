/**
 * test/_pwIdModel.js — '원장의 값은 그 값이 확인된 서버에만 간다' 를 **무작위 순서**로 본다(v3.141 — src/pwrotate/records.js).
 *   등록부를 아무렇게나 고치면서 회차(점검 · 새 값 · 시작 · 검증 · 재검증 · 다시 대기 · 닫기)를 돌리고, 걸음마다 불변식을 본다. 서버만 가짜고 등록부 · 대상 목록 · 실행기 · 원장은 실제 코드다.
 *   'phys' = 서버 등록부와 추가 대상(넣기 · 지우기 · 다른 서버의 주소로 고치기 · 서버가 주소를 옮김) · 'vm' = vCenter 등록 셋이 진짜 vCenter 셋 사이를 오간다(moref 는 겹친다 · 둘은 같은 중계 주소에 포트만 다르다).
 * 불변식: ① 후보가 아닌 값은 **그 값이 만들어진 서버**에만 들어간다 ② 표지 없는 '검증된' 원장 값 = 그 서버의 지금 비밀번호 ③ 목록에 같은 번호가 두 번 없고, 줄의 기록은 그 서버의 것이다
 *   ④ 열린 회차 둘이 한 서버를 함께 잡지 않는다 ⑤ 한 시간 안의 거부는 (주소, 계정)마다 상한 + 1(보낸 새 값의 확인)까지 ⑥ 4xx 말고는 던지지 않는다.
 * 다루지 않는 것: 같은 등록 · 같은 주소에서 실물만 바뀐 경우 · 서버가 주소를 옮긴 뒤 새 번호로 등록된 것(포탈이 같은 서버인지 알 길이 없다 — 시도도 따로 센다).
 */
import fs from 'node:fs';
import path from 'node:path';

/**
 * @param {object} B `_pwBox.js` 의 상자(source:'live')
 * @param {'phys'|'vm'} kind
 * @param {{from?:number, seeds?:number, steps?:number, unread?:number, oldEdge?:boolean, print?:Function|null}} o unread = 목록이 n 번에 한 번 고유 번호를 못 읽는다(0 = 늘 읽는다 · vm 만) ·
 *   oldEdge = 접속한 자리에서 고유 번호를 견주지 않는 통로(앞 판의 엣지) · print = 걸음을 찍는 함수(손으로 돌릴 때)
 * @returns {Promise<{ops:number, changed:number, sent:number, blocked:number, refused:object, bad:string[]}>} changed = 검증까지 간 횟수(0 이면 모형이 돌지 않은 것이다) · bad = 어긋난 씨앗과 그 앞의 걸음들
 */
export async function idModel(B, kind, { from = 1, seeds = 20, steps = 60, unread = 0, oldEdge = false, print = null } = {}) {
  const { R, V, X, db, C, reset, mk } = B;
  const T = await import('../src/pwrotate/targets.js'); const Reg = await import('../src/bmstor/registry.js'); const { store } = await import('../src/store.js'); const { openStrict } = await import('../src/pwrotate/vault.js');
  const TABLES = db.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'meta'").map((r) => r.name);
  const vcs = (list) => fs.writeFileSync(path.join(B.tmp, 'vcenters.json'), JSON.stringify({ vcenters: list }));
  const total = { ops: 0, changed: 0, sent: 0, blocked: 0, refused: {}, bad: [] }; const first = store.snapshot; const HOUR = 3_600_000; let gen = 0;
  for (let sd = from; sd < from + seeds; sd += 1) {
    let x0 = sd * 7919 + 13; const rnd = (n) => { x0 = (x0 * 1103515245 + 12345) % 2147483648; return Math.floor((x0 / 2147483648) * n); }; const pick = (a) => a[rnd(a.length)];
    for (const t of TABLES) db.run(`DELETE FROM ${t}`); for (const b of Reg.listBmServers()) Reg.removeBmServer(b.id);
    await reset({ perAccountTries: 2, perTargetTries: 3 }); R._setExecNowForTest();   // 담당 맞추기는 실제 규칙으로
    let clock = 0; const tried = []; const trail = []; const say = (t) => { trail.push(t); print?.(t); };
    const fail = (what) => { total.bad.push(`씨앗 ${sd}: ${what}\n    ${trail.slice(-16).join('\n    ')}`); throw new Error('어긋남'); };
    const server = (id, name, ip, change) => ({ id, name, ip, made: new Set(), sv: { acc: { root: pick(C.slice(0, 3)) }, change: () => pick(change), log: [] } });
    /** 그 서버에 값을 실제로 넣는다 — 여기를 지나지 않는 시도는 없다. */
    const send = async (base, s, t, account, pw) => {
      if (!C.includes(pw) && !s.made.has(pw)) fail(`${s.id} 에 그 서버의 것이 아닌 값을 넣었다 — ${t.key} · ${account}`);
      B.servers.set(`box!${s.id}`, s.sv); const r = await base.open({ ...t, host: `box!${s.id}` }, account, pw); total.sent += 1;
      if (r.login !== 'unreachable') tried.push({ at: clock, ip: s.ip, account, ok: r.login === 'ok' }); if (r.login === 'ok') w.seen?.(t, s);
      if (r.session?.change) { const ch = r.session.change; r.session.change = async (p) => { s.made.add(p.newValue); return ch(p); }; }
      return r;
    };
    const w = kind === 'vm' ? vmWorld() : physWorld();
    const wrap = (name) => { const base = B.chan(name); return { ...base, open: async (t, a, pw) => { const s = w.at(t); if (!s || s.stop) { total.blocked += 1; return { login: 'unreachable', sent: false, ...(s?.stop ? { code: s.stop } : {}) }; } return send(base, s, t, a, pw); } }; };
    X._setChannelsForTest(() => ({ ssh: wrap('ssh'), guest: wrap('guest'), winrm: wrap('winrm'), idrac: wrap('idrac') }));

    /* 회차 */
    const quiet = async (what, fn) => { try { await fn(); say(`${what} ok`); } catch (e) { if (!e.status || e.status >= 500) throw e; const k = e.code || e.message.slice(0, 40); total.refused[k] = (total.refused[k] || 0) + 1; say(`${what} ✗ ${e.message.slice(0, 60)}`); } };
    const drive = async (id) => {
      const n = id.slice(-4); await quiet(`점검 ${n}`, () => B.precheck(id)); await quiet(`새 값 ${n}`, () => B.plan(id)); if (rnd(8)) await quiet(`시작 ${n}`, () => B.wave(id, { ackAttention: true }));
      say(`  → ${db.all('SELECT key, state, reason FROM op_targets WHERE op_id = ?', id).map((t) => `${t.key}:${t.state}/${t.reason || ''}`).join(' ')}`);
    };
    const close = (id) => quiet(`닫기 ${id.slice(-4)}`, () => R.closeOp(id, {})); const some = (sql) => { const l = db.all(sql); return l.length ? pick(l) : null; };
    const act = {
      ...w.act, age() { const ms = pick([20, 61, 61, 200]) * 60_000; B.age(ms); clock += ms; say(`시간 ${ms / 60_000}분`); },
      async op() {
        const rows = (await T.loadTargets('os')).rows.filter((r) => r.channel !== 'none').filter(() => rnd(4)); if (!rows.length) return;
        if (!rnd(6)) w.turn();   // 목록을 읽고 만들기까지 사이에 등록부가 바뀐다
        let id; try { ({ id } = await mk(`작전${rnd(3)}`, rows, { pilotCount: 50 })); } catch (e) { if (e.code !== 'targets-changed') throw e; total.refused[e.code] = (total.refused[e.code] || 0) + 1; say('만들기 거절'); return; }
        total.ops += 1; say(`회차 ${id.slice(-4)}: ${rows.map((r) => `${r.key}@${r.ip}`).join(' ')}`); if (!rnd(6)) w.turn();
        await drive(id); if (rnd(3)) await close(id);
      },
      async cont() { const o = some("SELECT id FROM ops WHERE status IN ('idle','paused')"); if (o) await (rnd(2) ? drive(o.id) : close(o.id)); },
      async verify() { const o = some("SELECT DISTINCT o.id FROM ops o JOIN op_targets t ON t.op_id = o.id WHERE t.state IN ('sent','verify-pending','check')"); if (o) await quiet(`검증 ${o.id.slice(-4)}`, () => B.verify(o.id)); },
      async reverify() { const o = some("SELECT DISTINCT o.id FROM ops o JOIN op_targets t ON t.op_id = o.id WHERE t.state = 'changed'"); if (o) await quiet(`재검증 ${o.id.slice(-4)}`, () => B.verify(o.id, { re: true, auto: !rnd(2) })); },
      async retry() { const o = some("SELECT op_id, key FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE o.status IN ('idle','paused') AND t.state NOT IN ('pending','running','changed')"); if (o) await quiet(`다시 대기 ${o.op_id.slice(-4)} ${o.key}`, () => R.retryTargets(o.op_id, [o.key])); },
    };

    /* 불변식 */
    const check = async () => {
      for (const l of db.all("SELECT key, account, cur FROM ledger l WHERE phase = 'verified' AND plan IS NULL AND cur IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ledger_stale s WHERE s.key = l.key AND s.account = l.account)")) {
        const s = w.owner(l.key); if (s && openStrict(l.cur).value !== s.sv.acc[l.account]) fail(`원장 ${l.key}(${s.id}) 의 '검증된' 값이 그 서버의 비밀번호가 아니다`);
      }
      const rows = (await T.loadTargets('os')).rows; if (new Set(rows.map((r) => r.key)).size !== rows.length) fail('목록에 같은 번호가 두 번 있다');
      for (const r of rows) { const why = w.wrong(r); if (why) fail(`줄 ${r.reg}@${r.ip} → ${r.key}: ${why}`); }
      const holds = new Map();
      for (const t of db.all("SELECT t.op_id AS op, t.key AS key, t.ip AS ip, t.ref AS ref FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE o.status IN ('idle','running','paused') AND t.state NOT IN ('excluded','skipped')")) {
        const s = w.spot(t); if (s && holds.has(s)) fail(`${s} 를 둘이 잡았다 — ${holds.get(s)} · ${t.op.slice(-4)} ${t.key}`); holds.set(s, `${t.op.slice(-4)} ${t.key}`);
      }
      if (unread) return;   // 고유 번호를 모르는 목록에서는 같은 VM 의 두 등록을 알아보지 못한다(알고 남긴 한계 — 시도 상한이 등록마다 따로다)
      const n = new Map(); for (const t of tried) if (!t.ok && t.at > clock - HOUR) { const k = `${t.ip} ${t.account}`; n.set(k, (n.get(k) || 0) + 1); if (n.get(k) > 3) fail(`${k} 에 한 시간 안에 거부 ${n.get(k)}번`); }
    };
    const bag = [...w.odds, ['age', 4], ['op', 8], ['cont', 4], ['verify', 3], ['reverify', 2], ['retry', 3]].flatMap(([k, n]) => Array(n).fill(k));
    try { for (let i = 0; i < steps; i += 1) { await act[pick(bag)](); await check(); } } catch (e) { if (e.message !== '어긋남') total.bad.push(`씨앗 ${sd}: 던졌다 ${e.stack?.split('\n').slice(0, 4).join(' | ')}\n    ${trail.slice(-10).join('\n    ')}`); }
    total.changed += db.get("SELECT COUNT(*) AS n FROM ledger_hist WHERE event = 'verified'").n;

    /** 물리 서버 넷 — 등록부와 추가 대상이 그 주소들을 가리킨다. */
    function physWorld() {
      vcs([{ id: 'vc1', name: '본사', host: 'https://10.1.0.1', collectMode: 'direct' }]); store.snapshot = { ...first, source: 'live', initial: false, vcenters: [{ id: 'vc1', status: 'connected' }], vms: [], hosts: [] };
      let ipn = 0; const ip = () => { ipn += 1; return `10.77.${sd % 250}.${ipn}`; }; const all = [0, 1, 2, 3].map((i) => server(`s${i}`, `s${i}`, ip(), ['ok', 'ok', 'ok', 'lost', 'lost-same', 'policy']));
      const save = (o) => Reg.saveBmServer({ os: 'linux', port: 22, username: 'root', password: 'pw', mounts: ['/'], ...o }); const find = (host) => all.find((s) => s.ip === host);
      const edit = () => { const l = Reg.listBmServers(); if (!l.length) return; const b = pick(l); const s = pick(all); save({ id: b.id, name: s.name, host: s.ip }); say(`등록 고침 ${b.id} ${b.host} → ${s.name} ${s.ip}`); };
      return {
        turn: edit, at: (t) => find(t.host), owner: (key) => find(db.get('SELECT host FROM recs WHERE key = ?', key)?.host), spot: (t) => t.ip,
        wrong(r) { const mine = db.all('SELECT key, host FROM recs WHERE reg = ?', r.reg); const hit = mine.filter((x) => x.host === r.ip); return hit.length > 1 ? '한 번호 · 한 주소에 기록이 둘이다' : hit.length ? (hit[0].key === r.key ? '' : `${hit[0].key} 여야 한다`) : mine.some((x) => x.key === r.key) ? '다른 주소의 기록이다' : ''; },
        odds: [['addBm', 3], ['addX', 3], ['rmBm', 2], ['rmX', 2], ['edit', 3], ['move', 1]],
        act: {
          addBm() { const s = pick(all); const r = save({ name: s.name, host: s.ip }); say(`등록 ${s.name} ${s.ip} ${r.ok ? '' : r.reason}`); }, edit,
          async addX() { const s = pick(all); try { await V.addExtra([{ host: s.ip, name: s.name, kind: 'bm-linux', port: 22 }]); say(`추가 대상 ${s.name} ${s.ip}`); } catch (e) { if (e.status !== 400) throw e; } },
          rmBm() { const l = Reg.listBmServers(); if (!l.length) return; const b = pick(l); Reg.removeBmServer(b.id); say(`등록 지움 ${b.id} ${b.host}`); },
          async rmX() { const l = await V.listExtra(); if (!l.length) return; const x = pick(l); await V.removeExtra(x.id); say(`추가 대상 지움 ${x.id} ${x.host}`); },
          move() { const s = pick(all); const old = s.ip; s.ip = ip(); say(`서버가 주소를 옮김 ${s.name} ${old} → ${s.ip}`); },
        },
      };
    }
    /** vCenter 셋(R1 · R2 는 같은 중계 주소에 포트만 다르다)과 저마다 VM 셋 — 등록 vcA · vcB · vcC 가 그 사이를 오간다. */
    function vmWorld() {
      let ipn = 0; const real = [0, 1, 2].map((i) => ({ i, uuid: `uuid-${sd}-${i}`, addr: i ? `https://10.2.0.9:${10440 + i}` : 'https://10.2.0.1', vms: [1, 2, 3].map((n) => { ipn += 1; return { ...server(`R${i}v${n}`, `v${i}${n}`, `10.78.${sd % 250}.${ipn}`, ['ok', 'ok', 'ok', 'ok', 'lost', 'lost-same']), moref: `vm-${n}`, iu: `iu-${sd}-${i}-${n}` }; }) }));
      let regs = []; const got = new Map(); const who = new Map();   // 등록 [{ id, r }] · 마지막으로 받아 온 목록 id → { r, uuid } · 기록 번호 → 로그인된 서버
      const pull = (v) => got.set(v.id, { r: v.r, uuid: unread ? rnd(unread) !== 0 : true });
      const publish = () => {
        gen += 1; vcs(regs.map((v) => ({ id: v.id, name: v.id, host: v.r.addr, collectMode: 'direct' }))); const on = regs.filter((v) => got.has(v.id));
        const snap = { ...first, source: 'live', initial: false, generatedAt: new Date(Date.UTC(2026, 11, 23) + gen * 1000).toISOString(), hosts: [], vcenters: on.map((v) => ({ id: v.id, status: 'connected', ...(got.get(v.id).uuid ? { instanceUuid: got.get(v.id).r.uuid } : {}) })),
          vms: on.flatMap((v) => got.get(v.id).r.vms.map((m) => ({ id: `${v.id}:${m.moref}`, vcenterId: v.id, name: m.name, guestOS: 'Rocky Linux 9 (64-bit)', powerState: 'POWERED_ON', toolsStatus: 'RUNNING', template: false, ipAddress: m.ip, ...(got.get(v.id).uuid ? { instanceUuid: m.iu } : {}) }))) };
        Object.defineProperty(snap, 'collectedFrom', { value: new Map(on.map((v) => [v.id, got.get(v.id).r.addr])) }); store.snapshot = snap;
      };
      const point = () => { if (!regs.length) return; const v = pick(regs); v.r = pick(real); const old = !rnd(2); if (!old) pull(v); publish(); say(`vCenter 고침 ${v.id} → R${v.r.i}${old ? '(목록은 아직 앞 것)' : ` 고유 번호 ${got.get(v.id).uuid}`}`); };
      const vmAt = (r, moref) => r.vms.find((m) => m.moref === moref); const byId = new Map(real.flatMap((r) => r.vms.map((m) => [m.id, m])));
      const act = {
        addVc() { const id = ['vcA', 'vcB', 'vcC'].find((n) => !regs.some((v) => v.id === n)); if (!id) return; const v = { id, r: pick(real) }; regs.push(v); pull(v); publish(); say(`vCenter 등록 ${id} → R${v.r.i} 고유 번호 ${got.get(id).uuid}`); }, point,
        rmVc() { if (regs.length < 2) return; const v = pick(regs); regs = regs.filter((o) => o !== v); got.delete(v.id); publish(); say(`vCenter 지움 ${v.id}`); },
        collect() { regs.forEach(pull); publish(); say(`수집 ${regs.map((v) => `${v.id}=R${v.r.i}/${got.get(v.id).uuid}`).join(' ')}`); },
      };
      act.addVc();
      return {
        act, turn: point, odds: [['addVc', 3], ['rmVc', 2], ['point', 3], ['collect', 3]],
        // 접속은 **지금 등록된 주소**의 vCenter 로 간다 — 진짜 통로는 접속한 vCenter 와 그 번호의 VM 의 고유 번호를 견준다(chEsxi.otherVcenter · chGuest.reach)
        at(t) { const v = regs.find((o) => o.id === t.vcenterId); const m = v && vmAt(v.r, t.moref); return !m ? null : !oldEdge && t.vcUuid && t.vcUuid !== v.r.uuid ? { stop: 'other-vcenter' } : !oldEdge && t.vmUuid && t.vmUuid !== m.iu ? { stop: 'target-gone' } : m; },
        seen(t, m) { if (who.has(t.key) && who.get(t.key) !== m.id) fail(`기록 ${t.key} 가 두 서버의 것이다 — ${who.get(t.key)} · ${m.id}`); who.set(t.key, m.id); },
        owner(key) { const m = byId.get(who.get(key)); if (!m) fail(`원장 ${key} 의 주인을 모른다`); return m; },
        wrong(r) { const g = got.get(r.vcenterId); const m = g?.uuid && who.has(r.key) ? vmAt(g.r, r.moref) : null; return m && m.id !== who.get(r.key) ? `${m.id} 인데 기록은 ${who.get(r.key)} 의 것이다` : ''; },
        spot: (t) => (unread ? '' : JSON.parse(t.ref).vmUuid),
      };
    }
  }
  X._setChannelsForTest(null); store.snapshot = first; return total;
}
