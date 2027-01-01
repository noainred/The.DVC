/**
 * pwrotate/oldRecs.js — **앞 판이 적은 자료는 어느 서버의 것인가**(records.js 의 `recs` 를 채운다 · v3.141).
 *
 *  앞 판은 원장 · 회차 대상의 열쇠로 등록 번호만 썼다. 그 줄의 주소를 다른 서버로 고친 적이 있으면 한 번호 아래에 두 서버의 값이 섞여 있다. 원장의 주소 칸으로는 가릴 수 없다 —
 *  새 값을 **만들기만 해도** 지금 주소로 덮였고(값은 앞 서버의 것 그대로다), 64자에서 잘렸다(재현: 앞 서버의 비밀번호를 뒤 서버의 것이라 했다). 믿는 것은 **그 값을 만든 회차의 대상 줄**이다: 줄의 주소는 바뀌지 않는다.
 *
 *  · 때 = 저장소를 열 때(`db.js openInner`) — 누가 원장을 읽거나 회차를 이어 하기 전에. 목록을 열 때 채우던 판은 그 전에 돈 틱과 재검증이 앞 서버의 값을 뒤 서버로 보냈다(재현).
 *  · '평생 한 번' 이 아니라 **회차마다 한 번**(`ops.filled`)이다 — 앞 판으로 되돌렸다가 다시 올리면, 그동안 앞 판이 같은 번호로 다른 서버를 바꿨을 수 있다(재현).
 *  · 자료는 옮기지 않는다. 번호마다 서버를 하나로 정하고(`settle`), 나머지 서버의 것인 현재 값에는 표지(`ledger_stale.why = 'other-server'`)만 단다 — 포탈은 그 값을 스스로 꺼내 쓰지 않고(`ledger.currentValue`), 사람은 볼 수 있다.
 *  · VM · ESXi 는 앞 판의 줄에 vCenter 의 신원이 없다. 목록이 준비된 뒤 지금의 신원을 적는다(`fillOldVms`) — 그 전에 vCenter 를 다시 세웠으면 알 수 없다.
 *  · 같은 서버의 **다른 기록**에 남은 옛 값은 그다음에 가린다(`outdateOld`): 앞 판은 다른 통로 · 다른 번호의 기록을 모르므로, 그것이 바꾼 뒤에도 그쪽 값은 '검증됨' 이었다(4차 반증 4B-2 재현 — 배포판에도 있던 거짓말이다).
 *  한 줄이 이상해도 던지지 않는다(여기서 던지면 저장소가 열리지 않아 원장을 볼 길이 없다) — 그 번호만 모르는 채로 둔다.
 */
import { createYielder } from '../util/timeSlice.js';
import { sameServer, recordOf, putRecord, spotOfRow, hintOf, relatedIn } from './records.js';
import { normHost, seatOfReg } from './seats.js';
import { SEEN_MARK, outdate } from './stale.js';

const PAGE = 5000; const ROWS_PER_TX = 1000; const PAIRS_PER_TX = 200; const KEYS_PER_STMT = 400;
const UNUSED = new Set(['excluded', 'skipped']); const OPEN = new Set(['idle', 'running', 'paused']);
/** 현재 값 자리를 채우거나 바꾼 이력(‘검증됨’ 말고) — `ledger.putCurrent` 를 부르는 곳들이 남긴다. */
const TOUCHED_CUR = new Set(['check', 'verify-pending', 'cur-replaced']);
const parse = (text) => { try { const o = JSON.parse(text || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };

/** 그 머리말의 번호마다 회차 줄 전부(회차를 만든 차례)를 넘긴다 — 나눠 읽으며 양보한다. */
async function eachKey(db, pre, pause, fn) {
  const end = `${pre.slice(0, -1)};`; let from = pre; let limit = PAGE;   // ';' = ':' 의 다음 글자
  for (;;) {
    const page = db.all('SELECT key, op_id, corp, exec, name, state, ref FROM op_targets WHERE key >= ? AND key < ? ORDER BY key, rowid LIMIT ?', from, end, limit);
    const cut = page.length === limit ? page[page.length - 1].key : null;   // 잘렸을 수 있는 번호는 다음 조각이 처음부터 본다
    if (cut !== null && page[0].key === cut) { limit *= 2; continue; }
    for (let i = 0; i < page.length && page[i].key !== cut;) { let j = i; while (j < page.length && page[j].key === page[i].key) j += 1; fn(page[i].key, page.slice(i, j)); i = j; }
    await pause();
    if (cut === null) return;
    from = cut;
  }
}
/** 계정마다 원장의 현재 값을 적은 회차들(이력) — [검증된 값, 그 밖]. 검증 시각이 있는 줄은 앞의 것, 없는 줄은 뒤의 것이 지금 값이다. */
function writersOf(db, key) {
  const verified = new Map(); const other = new Map(); let i = 0;
  for (const h of db.all('SELECT account, op_id, event FROM ledger_hist WHERE key = ? AND op_id IS NOT NULL ORDER BY id', key)) {
    i += 1;
    if (h.event === 'verified') { verified.set(h.account, { i, ops: [h.op_id] }); other.delete(h.account); }
    else if (TOUCHED_CUR.has(h.event)) other.set(h.account, { i, ops: [...(other.get(h.account)?.ops || []), h.op_id] });
  }
  return (l) => (l.verified_at != null ? verified : other).get(l.account) || { i: 0, ops: [] };
}
const latest = (list) => { let best = null; for (const x of list) if (x.sv && (!best || x.at > best.at)) best = x; return best?.sv; };
const lines = (db, key) => db.all('SELECT account, kind, cur IS NOT NULL AS has, plan IS NOT NULL AS planned, plan_op, phase, verified_at FROM ledger WHERE key = ?', key);
/** 그 현재 값은 다른 서버의 것이다(표지와 이력 한 줄 — 값은 그대로 둔다). */
function markOther(db, key, account, at) {
  const had = db.get('SELECT why FROM ledger_stale WHERE key = ? AND account = ?', key, account)?.why;
  db.run("INSERT INTO ledger_stale (key, account, ts, op_id, why) VALUES (?,?,?,NULL,'other-server') ON CONFLICT(key, account) DO UPDATE SET ts = excluded.ts, op_id = NULL, why = excluded.why", key, account, at);
  if (had !== 'other-server') db.run('INSERT INTO ledger_hist (ts, key, account, op_id, event, by) VALUES (?,?,?,NULL,?,?)', at, key, account, 'cur-other-server', '');
}

/**
 * 한 번호의 자료를 정한다. 줄들의 주소가 한 서버뿐이면(거의 전부) 그 서버다. 둘 이상이면 이 차례로 하나를 고른다:
 *  ① 보낸 새 값의 결과를 아직 모르는 회차의 서버(그 값의 유일한 사본일 수 있다) ② 열린 회차가 잡은 서버(그 회차를 이어 할 수 있게) ③ 지금 값을 마지막으로 만든 회차의 서버 ④ 마지막으로 다룬 줄의 서버
 * @returns {(() => void)|null} 적는 함수(적을 것이 없으면 null)
 */
function settle(db, key, rows, ops) {
  const had = recordOf(db, key); const opOf = (id) => ops.get(id) || { at: -1, open: false, old: false };
  const servers = []; const by = new Map();   // servers = 줄들이 가리키던 서버(seat 접속처 · last 그 서버로 적힌 마지막 줄) · by = 회차 → 그 가운데 하나
  for (const r of rows) {
    const ref = parse(r.ref); const seat = { ...seatOfReg(key, { host: ref.host, port: ref.port, family: ref.family }), ...spotOfRow(r) }; if (!seat.host) continue;
    let sv = servers.findLast((x) => sameServer(x.seat, seat)); if (!sv) servers.push(sv = {});
    sv.seat = { ...seat, corp: seat.corp || sv.seat?.corp || '', place: seat.place || sv.seat?.place || '' };   // 한 번 안 법인 · 실행 위치는 모르는 줄이 지우지 않는다
    sv.last = { ...r, host: ref.host, port: ref.port }; sv.win = ref.family === 'windows'; by.set(r.op_id, sv);
  }
  if (!servers.length) return null;
  const at = Date.now(); const save = (sv) => {
    if (had && sameServer(had, sv.seat)) return;
    if (had) db.run('DELETE FROM twins WHERE key = ? OR other = ?', key, key);   // 짝은 앞 서버의 것이다 — 남기면 뒤 서버를 바꿀 때 앞 서버의 VM 에 옛 값이라고 적는다(4B-4 재현)
    putRecord(db, key, had?.reg || key, { seat: { ...sv.seat, corp: sv.last.corp }, corp: sv.last.corp, exec: sv.last.exec, name: sv.last.name, port: sv.last.port }, at);
  };
  if (servers.length === 1) return () => save(servers[0]);

  const led = lines(db, key); const writer = writersOf(db, key); const used = rows.filter((r) => !UNUSED.has(r.state));
  const mine = (r) => ({ at: opOf(r.op_id).at, sv: by.get(r.op_id) });
  /** 이력에 흔적이 없는 현재 값은 새 판이 적은 것이다(`ledger.noteKnownCurrent` — 빈 자리를 채울 때는 이력을 남기지 않는다). 앞 판은 언제나 남긴다. */
  const quiet = [...new Set(rows.filter((r) => !opOf(r.op_id).old).map((r) => by.get(r.op_id)))];
  const from = new Map(led.filter((l) => l.has).map((l) => { const w = writer(l); const sv = [...new Set(w.ops.length ? w.ops.map((id) => by.get(id)) : quiet)]; return [l.account, { at: w.i, sv: sv.length === 1 ? sv[0] : undefined, ops: w.ops }]; }));
  const owner = latest(led.filter((l) => l.planned && (l.phase === 'sent' || l.phase === 'check')).map((l) => ({ at: opOf(l.plan_op).at, sv: by.get(l.plan_op) })))
    || latest(used.filter((r) => opOf(r.op_id).open).map(mine)) || latest([...from.values()]) || latest((used.length ? used : rows).map(mine));
  return () => {
    save(owner);
    for (const l of led) if (l.has) {
      const w = from.get(l.account);
      if (w.sv !== owner) markOther(db, key, l.account, at);   // 어느 서버의 것인지 모르는 값도(두 서버가 섞인 번호다)
      else {   // 이 서버의 값이다 — 다른 서버의 것이라던 표지와, 그 값을 **다른 서버에 넣어 보고** 난 거부 표지를 거둔다
        const st = db.get('SELECT op_id, why FROM ledger_stale WHERE key = ? AND account = ?', key, l.account); const where = st && !st.why ? by.get(st.op_id) : null;
        if (st?.why === 'other-server' || (where && where !== owner)) db.run('DELETE FROM ledger_stale WHERE key = ? AND account = ?', key, l.account);
      }
      if (w.sv && !l.planned) db.run('UPDATE ledger SET name = ?, ip = ?, corp = ? WHERE key = ? AND account = ?', w.sv.last.name, String(w.sv.last.host).slice(0, 64), w.sv.last.corp, key, l.account);   // 화면이 그 값의 서버를 보이게
    }
  };
}

/* ── 같은 서버의 다른 기록 ──────────────────────────────────────────────── */

/** 회차 줄의 접속처 — VM · ESXi 는 앞 판의 줄이면 전부 빈 글자다(모름). */
const seatOfRow = (key, r, ref) => (/^(?:vm|esxi):/.test(key) ? { host: '', vcUuid: String(ref.vcUuid || ''), vcAddr: String(ref.vcAddr || ''), vmUuid: String(ref.vmUuid || '') }
  : { ...seatOfReg(key, { host: ref.host, port: ref.port, family: ref.family }), ...spotOfRow(r) });
/** 그 번호의 기록 가운데 이 접속처의 것들(번호). 기록이 아직 없으면 번호 그대로다. 접속처를 몰라 여럿이 걸리면 빈 목록 — 어느 것인지 모른다. */
function recordsAt(db, id, seat) {
  const reg = recordOf(db, id)?.reg || id; const all = db.all('SELECT key FROM recs WHERE reg = ?', reg).map((x) => recordOf(db, x.key)); if (!all.length) return [id];
  const same = all.filter((r) => sameServer(r, seat)).map((r) => r.key); return same.length > 1 && !(seat.host || seat.vcUuid || seat.vcAddr || seat.vmUuid) ? [] : same;
}
/** 회차 줄에 적힌 그때의 짝 → 그 기록(모르면 빈 글자). 짝은 주소로 정해졌다 — 물리 서버 쪽은 VM 줄의 주소로 찾는다(그 번호는 그 뒤 다른 서버의 것이 됐을 수 있다). */
function mateOf(db, key, hint, ref) { const l = hint ? recordsAt(db, hint.key, key.startsWith('vm:') ? { host: normHost(ref.host) } : { host: '' }) : []; return l.length === 1 ? l[0] : ''; }
/**
 * 앞 판의 회차 줄에 적힌 짝(`ref.twin` — v3.118 부터)을 짝 표로 옮긴다. 이미 아는 쌍은 그대로 둔다(새 판이 본 것이다). 지금 짝(cur)이라고 하는 것은 두 줄의 **마지막 회차 줄**까지 그 짝이었을 때만이다 —
 *  그 뒤의 회차에 짝 없이 또는 다른 짝과 들어 있으면 앞의 짝이다. 다음 회차를 만들 때 지금 목록으로 다시 정해진다(`records.saveTwins`).
 */
async function movePairs(db, ids, pause) {
  const seen = new Map(); const lastRow = (key) => db.get('SELECT MAX(o.rowid) AS n FROM op_targets t JOIN ops o ON o.id = t.op_id WHERE t.key = ?', key)?.n || 0;
  for (const { id, n } of ids) {
    for (let from = 0; ;) {
      const page = db.all(`SELECT rowid AS n, key, corp, exec, name, ref FROM op_targets WHERE op_id = ? AND rowid > ? AND instr(ref, '"twin":{') > 0 ORDER BY rowid LIMIT ${ROWS_PER_TX}`, id, from);
      for (const r of page) {
        const ref = parse(r.ref); const hint = hintOf(r.key, r.name, ref); const mine = hint ? recordsAt(db, r.key, seatOfRow(r.key, r, ref)) : []; const mate = mine.length === 1 ? mateOf(db, r.key, hint, ref) : '';
        if (mate && mate !== mine[0]) { const [a, b] = mine[0] < mate ? [mine[0], mate] : [mate, mine[0]]; seen.set(`${a}\n${b}`, { a, b, named: hint.named ? 1 : 0, n, regs: [r.key, hint.key] }); }
      }
      await pause();
      if (page.length < ROWS_PER_TX) break;
      from = page[page.length - 1].n;
    }
  }
  const at = Date.now(); const list = [...seen.values()].sort((x, y) => x.n - y.n);
  for (let i = 0; i < list.length; i += PAIRS_PER_TX) {
    db.tx(() => {
      for (const p of list.slice(i, i + PAIRS_PER_TX)) {
        if (db.get('SELECT 1 AS x FROM twins WHERE key = ? AND other = ?', p.a, p.b)) continue;
        const cur = p.regs.every((k) => lastRow(k) <= p.n) ? 1 : 0;
        if (cur) for (const k of [p.a, p.b]) db.run('UPDATE twins SET cur = 0, at = ? WHERE cur = 1 AND (key = ? OR other = ?)', at, k, k);
        db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,?,?,?),(?,?,?,?,?)', p.a, p.b, p.named, cur, at, p.b, p.a, p.named, cur, at);
      }
    });
    await pause();
  }
}
/**
 * 앞 판이 확정한 것('검증됨' 이력 가운데 이 판이 아직 보지 않은 것 — `stale.SEEN_MARK`)마다, 같은 서버의 **다른 기록**이 그 전부터 들고 있던 값을 옛 값으로 적는다. 저장소를 열 때마다 본다(보통은 새것이 없어 곧바로 끝난다).
 *  회차가 아니라 이력으로 보는 까닭: 되돌린 앞 판은 새 판이 만든 회차도 이어 바꾼다(재현 4B-2) · 지금 값만 봐서는 그 뒤에 같은 번호로 다른 서버를 바꾼 것을 모른다(재현).
 *  · 옛 값이 분명한 것 = 그 회차 줄이 가리킨 서버의 다른 번호(같은 등록 번호의 기록 · `records.isPeer`)와, **그 줄에 적힌** 그때의 짝(과 그 짝의 다른 번호)
 *  · 짝 표로만 이어지는 것 = '바뀌었을 수 있음' — 그때도 짝이었는지 모른다(그 뒤에 주소를 옮겨 왔을 수 있다)
 */
export async function outdateOld(db) {
  const from = Number(db.get('SELECT v FROM meta WHERE k = ?', SEEN_MARK)?.v) || 0;
  const last = db.get("SELECT MAX(id) AS id FROM ledger_hist WHERE id > ? AND event = 'verified'", from)?.id; if (!last) return;
  const pause = createYielder(); const todo = lastEvents(db);
  const linked = new Set(db.all(`SELECT key FROM twins UNION SELECT key FROM recs WHERE reg IN (SELECT reg FROM recs GROUP BY reg HAVING COUNT(*) > 1)
    UNION SELECT key FROM recs WHERE spot != '' AND spot IN (SELECT spot FROM recs WHERE spot != '' GROUP BY spot HAVING COUNT(*) > 1)`).map((r) => r.key));
  for (let at = from; ;) {   // 다른 기록이 있는 번호와, 회차 줄에 그때의 짝이 적힌 것만(그 번호가 뒤에 다른 서버의 것이 됐으면 짝 표에는 없다)
    const page = db.all(`SELECT id, key, account, op_id, EXISTS (SELECT 1 FROM op_targets t WHERE t.op_id = h.op_id AND t.key = h.key AND instr(t.ref, '"twin":{') > 0) AS told FROM ledger_hist h WHERE id > ? AND id <= ? AND event = 'verified' ORDER BY id LIMIT ${PAGE}`, at, last);
    for (const h of page) if (h.told || linked.has(h.key)) todo.add(h);
    await pause();
    if (page.length < PAGE) break;
    at = page[page.length - 1].id;
  }
  await outdateBy(db, todo.ids(), pause);
  db.run('INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', SEEN_MARK, String(last));
}
/** 같은 말을 하는 이력은 마지막 하나만 — 번호 · 계정과 **그때의 접속처 · 짝**이 같으면, 그보다 먼저 검증된 값은 모두 옛 값이라 앞의 확정이 더 말해 줄 것은 없다. 접속처가 다르면 따로다(같은 번호로 두 서버를 차례로 바꿨다). */
function lastEvents(db) {
  const seen = new Map();
  return {
    add: (h) => { const t = db.get('SELECT corp, exec, ref FROM op_targets WHERE op_id = ? AND key = ?', h.op_id, h.key); const ref = parse(t?.ref); seen.set([h.key, h.account, t?.corp, t?.exec, ref.host, ref.twin?.key].join('\n'), h.id); },
    ids: () => [...seen.values()],
  };
}
/** 고른 '검증됨' 이력마다 그 서버의 다른 기록들을 본다(위의 규칙). @param {number[]} ids @param {Map<string, object>} [seats] 기록 번호 → 접속처(회차 줄이 모르는 VM · ESXi — `fillOldVms` · 짝은 저장소를 열 때 이미 봤다) */
async function outdateBy(db, ids, pause, seats = new Map()) {
  const list = [...ids].sort((a, b) => a - b);
  for (let i = 0; i < list.length; i += KEYS_PER_STMT) {
    const part = list.slice(i, i + KEYS_PER_STMT).map((id) => {
      const h = db.get('SELECT h.ts, h.key, h.account, h.value, t.corp, t.exec, t.name, t.ref FROM ledger_hist h LEFT JOIN op_targets t ON t.op_id = h.op_id AND t.key = h.key WHERE h.id = ?', id); const ref = parse(h.ref);
      const mine = recordsAt(db, h.key, seats.get(h.key) || seatOfRow(h.key, h, ref)); const mate = seats.has(h.key) ? '' : mateOf(db, h.key, hintOf(h.key, h.name, ref), ref); return { ...h, keys: mate ? [...mine, mate] : mine };
    });
    const near = relatedIn(db, part.flatMap((h) => h.keys));
    db.tx(() => {
      for (const h of part) {
        const sure = new Set(h.keys); const maybe = new Set();
        for (const k of h.keys) for (const x of near.get(k)) if (!x.path) sure.add(x.key); else if (x.now || x.named) maybe.add(x.key);
        for (const k of new Set([...sure, ...maybe])) if (k !== h.key) outdate(db, k, h.account, h.value, { sure: sure.has(k), at: h.ts, past: true });
      }
    });
    await pause();
  }
}

/** 앞 판의 회차(`filled` 가 빈 것)가 다룬 물리 서버 · iDRAC 의 번호를 정한다 — 저장소를 열 때 한 번. */
export async function fillOldRecs(db) {
  if (!db.get('SELECT 1 AS x FROM ops WHERE filled IS NULL LIMIT 1')) return;
  const ops = new Map(db.all('SELECT id, status, filled FROM ops ORDER BY rowid').map((o, i) => [o.id, { at: i, open: OPEN.has(o.status), old: o.filled == null }]));
  const pause = createYielder(); let todo = [];
  const flush = () => { const list = todo; todo = []; if (list.length) db.tx(() => { for (const f of list) f(); }); };
  for (const pre of ['bm:', 'x:', 'idrac:']) {
    await eachKey(db, pre, pause, (key, rows) => {
      if (!rows.some((r) => ops.get(r.op_id)?.old)) return;
      const f = settle(db, key, rows, ops); if (f) todo.push(f);
      if (todo.length >= ROWS_PER_TX) flush();
    });
    flush();
  }
  await movePairs(db, db.all('SELECT id, rowid AS n FROM ops WHERE filled IS NULL ORDER BY rowid'), pause);
  db.tx(() => {
    db.run('UPDATE ops SET filled = 1 WHERE filled IS NULL');
    db.run("UPDATE ops SET filled = 2 WHERE filled = 1 AND NOT EXISTS (SELECT 1 FROM op_targets t WHERE t.op_id = ops.id AND ((t.key >= 'vm:' AND t.key < 'vm;') OR (t.key >= 'esxi:' AND t.key < 'esxi;')))");
  });
}
/** VM · ESXi 의 신원을 아직 적지 않은 앞 판의 회차가 있는가(목록이 준비되면 부를 것). */
export const oldVmsLeft = (db) => !!db.get('SELECT 1 AS x FROM ops WHERE filled = 1 LIMIT 1');
/**
 * 앞 판의 회차가 다룬 VM · ESXi 에 지금의 신원을 적는다. 기록이 이미 있는데 지금 목록이 **다른 서버**라고 하면(되돌린 동안 그 번호의 vCenter 를 다시 세웠다), 그동안 앞 판이 적은 값은 어느 쪽의 것인지 모른다 — 표지를 단다.
 * @param {(key:string, corp:string) => object|null} seatOf 지금의 접속처(그 vCenter 가 등록부에 없으면 null — 모르는 채로 둔다)
 */
export async function fillOldVms(db, seatOf) {
  const old = new Set(db.all('SELECT id FROM ops WHERE filled = 1').map((r) => r.id)); if (!old.size) return;
  const pause = createYielder(); let todo = []; const at = Date.now(); const seats = new Map(); const changed = lastEvents(db);
  const flush = () => { const list = todo; todo = []; if (list.length) db.tx(() => { for (const f of list) f(); }); };
  for (const pre of ['vm:', 'esxi:']) {
    await eachKey(db, pre, pause, (key, rows) => {
      const row = rows.findLast((r) => old.has(r.op_id)); const seat = row && seatOf(key, row.corp); if (!seat) return;
      todo.push(() => {
        const had = recordOf(db, key); if (!had) { putRecord(db, key, key, { seat, corp: row.corp, exec: row.exec, name: row.name }, at); return; }
        if (sameServer(had, seat)) return;
        const writer = writersOf(db, key); for (const l of lines(db, key)) if (l.has && writer(l).ops.some((id) => old.has(id))) markOther(db, key, l.account, at);
        // 그 회차들이 바꾼 것은 지금 목록의 서버다 — 저장소를 열 때는 어느 서버인지 몰라 지나갔으므로, 그 서버의 다른 기록을 이제 본다
        seats.set(key, seat); for (const h of db.all("SELECT id, key, account, op_id FROM ledger_hist WHERE key = ? AND event = 'verified' ORDER BY id", key)) if (old.has(h.op_id)) changed.add(h);
      });
      if (todo.length >= ROWS_PER_TX) flush();
    });
    flush();
  }
  await outdateBy(db, changed.ids(), pause, seats);
  db.tx(() => { for (const id of old) db.run('UPDATE ops SET filled = 2 WHERE id = ? AND filled = 1', id); });
}
