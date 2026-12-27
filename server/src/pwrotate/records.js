/**
 * pwrotate/records.js — **이 줄은 어느 서버의 기록인가**(v3.141).
 *
 *  원장 · 시도 · 점검 · 회차 대상의 열쇠는 예전에 등록 번호였다(`bm:` 서버 등록부 · `x:` 추가 대상 · `idrac:` · `vm:` · `esxi:`). 등록 번호는 서버가 아니다: 그 줄의 주소를 다른 서버로
 *  고치거나 vCenter 를 다시 세우면 같은 번호가 다른 서버를 가리켜, **앞 서버의 지금 비밀번호가 새 서버로 갔다**(재현). 기록을 번호에서 번호로 옮겨 봤더니 틀린 서버로 옮기는 길이 계속 나왔다
 *  (2차 반증 — 다른 법인 서버의 비밀번호가 '검증됨' 으로 적혔다). 그래서 옮기지 않고, 열쇠를 **기록 번호**로 둔다.
 *
 *  · 기록 번호 = 등록 번호. 그 번호가 이미 **다른 서버**의 기록이면 `등록번호~2` · `~3` … 이다. 정하는 자리는 `recordIds` 하나(대상 목록 · 저장 계정 갱신 `targets.recordFinder`)이고, 만들어진 뒤에는 바뀌지 않는다
 *    (`recs` 줄은 지우지 않는다). 주소를 되돌리면 앞 기록으로 저절로 이어진다. 글자를 떼어 등록 번호를 알아내지 않는다 — 대상 줄의 `reg` 와 `recs.reg` 가 안다.
 *  · `recs` 에 줄이 없는 번호는 등록 번호 그대로다(같은 서버로 본다). 앞 판이 적은 자료의 줄은 저장소를 열 때 `oldRecs.js` 가 채운다.
 *  · 번호가 다른 **같은 서버**(지웠다 다시 등록 · 추가 대상을 서버 등록부로 옮김)는 합치지 않는다. `peersOf` 로 찾아 읽기만 한다: 값의 후보 · 시도 횟수 · 두 회차가 함께 잡지 않기.
 *  · 다른 통로의 줄(짝 — VM 게스트 ↔ 서버 등록부)도 같은 서버다. 짝은 목록의 주소로 정해지는데(`targets.twinIndex`) 그 줄의 번호가 바뀌면 앞 번호의 기록을 잃었다(재현 — 거부 횟수를 두 배로 쓰고, 같은
 *    작전에서 두 번 바꾸고, 앞 번호의 옛 값이 '검증됨' 으로 남았다). 그래서 회차를 만들 때 본 짝을 `twins` 에 적고, '같은 서버의 다른 기록' 은 **`relatedIn` 하나로만** 찾는다.
 *  · 사람의 종류 · LAPS 지정(`marks`)은 서버가 아니라 등록 줄에 한 말이라 등록 번호에 붙는다.
 */
import { createYielder } from '../util/timeSlice.js';

const s = (v, n) => String(v ?? '').slice(0, n);
/** 실행 위치를 견줄 글자(소문자 — 작업을 인출하는 엣지도 이름의 대소문자를 가리지 않는다). 못 정한 것(none · conflict · unverified)은 '' 다: 둘 다 못 정했다고 같은 곳은 아니다. */
export const execKey = (exec) => { const e = s(exec, 200).trim().toLowerCase(); return e === 'local' || e.startsWith('edge:') ? e : ''; };
/**
 * 주소가 같은 두 **기록**이 같은 서버라고 **말할 수 있는가**(순수 · { corp, place }). 법인마다 사설 대역이 겹치므로 주소만으로는 모른다. 두 줄은 서로 다른 때에 적힌 것일 수 있다. 차례대로:
 *  ① 둘 다 중앙이 붙는다 → 같다(한 자리에서 본 같은 주소다 — 법인 칸은 사람이 적은 글자일 뿐이다) ② 법인을 둘 다 알고 다르다 → 아니다(엣지 이름을 다른 법인으로 옮겨 쓰면 이름은 같아도 다른 망이다 — 재현)
 *  ③ 둘 다 엣지이고 서로 다르다 → 아니다(한 법인의 두 센터가 같은 대역을 쓴다 — 재현: 한쪽 센터 서버의 비밀번호가 다른 센터로 갔다) ④ 법인이나 실행하는 곳이 같다 → 같다. 그 밖(법인을 모른다)은 아니다.
 */
export function samePlace(a, b) {
  if (a.place === 'local' && b.place === 'local') return true;
  if (a.corp && b.corp && a.corp !== b.corp) return false;
  const edge = (x) => /^edge:/.test(x.place || ''); if (edge(a) && edge(b) && a.place !== b.place) return false;
  return (!!a.corp && a.corp === b.corp) || (!!a.place && a.place === b.place);
}
/** 회차 줄에 적힌 법인 · 실행 위치 — 물리 서버 · iDRAC 의 접속처(`seats.seatOfReg`)와 함께 견준다(`sameServer`). */
export const spotOfRow = (t) => ({ corp: s(t?.corp, 128), place: execKey(t?.exec) });
const COLS = 'key, reg, host, vc_uuid AS vcUuid, vc_addr AS vcAddr, vm_uuid AS vmUuid, spot, corp, place, name, port, at';
/** 견주는 칸(`seat`) — 물리 · iDRAC 은 host(와 그 줄의 corp · place), VM · ESXi 는 나머지. 모르면 빈 글자. `spot` 은 번호가 다른 같은 서버를 찾는 자리(없으면 빈 글자). */
const SEAT = ['host', 'vcUuid', 'vcAddr', 'vmUuid', 'spot'];
const PREFIX = { os: ['bm:', 'vm:', 'x:'], esxi: ['esxi:'], idrac: ['idrac:'] };
const PAGE = 5000; const KEYS_PER_STMT = 400; const ROWS_PER_TX = 1000;

/**
 * **등록 번호가 같은** 두 접속처가 같은 서버인가(순수). 모르는 칸으로는 다르다고 하지 않는다.
 *  · 물리 서버 · iDRAC = 주소. 포트와 이름은 보지 않는다 — 해킹 뒤 SSH 포트를 한꺼번에 바꾸는 일이 흔하고, 번호와 주소가 같으면 같은 서버다. 법인만 고쳤거나 엣지만 바꾼 것도 같은 서버다(엣지 교체 · 잘못 적은 법인).
 *    **법인과 실행하는 곳이 둘 다** 달라졌으면 다른 서버다: 다른 망에서 본 같은 사설 주소다(재현 — 등록 줄을 다른 법인 · 다른 엣지로 고치면 앞 서버의 지금 비밀번호가 뒤 서버로 갔다).
 *  · VM · ESXi = vCenter 의 고유 번호(둘 다 알 때) — 모르면 vCenter 의 주소. 그리고 VM 의 고유 번호가 둘 다 있으면 같아야 한다(vCenter 를 다시 세우면 같은 번호가 다른 VM 에 붙는다).
 */
export function sameServer(a, b) {
  const off = (x, y) => !!x && !!y && x !== y;
  if (off(a.host, b.host) || off(a.vmUuid, b.vmUuid)) return false;
  if (a.host && b.host) return !(off(a.corp, b.corp) && off(a.place, b.place));
  return a.vcUuid && b.vcUuid ? a.vcUuid === b.vcUuid : !off(a.vcAddr, b.vcAddr);
}
/** 이름을 견줄 글자(첫 점 앞 · 소문자) — IP 꼴은 이름이 아니다(''). */
export const nameKey = (v) => { const n = s(v, 200).trim().toLowerCase(); return !n || /^[\d.]+$/.test(n) || n.includes(':') ? '' : n.split('.')[0]; };
/**
 * 번호가 **다른** 두 기록이 같은 서버인가(순수). 틀리면 한 서버의 비밀번호를 다른 서버에 후보로 넣게 되므로, 말할 수 있을 때만이다.
 *  · 물리 서버 · iDRAC = 통로 · 주소 · 포트와 이름이 같고 `samePlace` 다. 이름이 다르면 그 주소를 물려받은 새 서버일 수 있다.
 *  · VM = 고유 번호가 같고 같은 vCenter 다(다른 vCenter 로 복제 · 이관한 VM 은 고유 번호가 같을 수 있다). ESXi 는 찾지 않는다(변경에 옛 값이 필요 없다).
 */
export function isPeer(a, b) {
  if (!a.spot || a.spot !== b.spot) return false;
  if (a.spot.startsWith('v\n')) return a.vcUuid && b.vcUuid ? a.vcUuid === b.vcUuid : !!a.vcAddr && a.vcAddr === b.vcAddr && !!a.place && a.place === b.place;
  return nameKey(a.name) === nameKey(b.name) && samePlace(a, b);
}
/** 그 등록 번호의 기록들 가운데 이 접속처의 것(순수) — 여럿이면 가장 최근에 쓴 것. 없으면 undefined. */
function pick(list, seat) {
  let hit; for (const r of list || []) if (sameServer(r, seat) && (!hit || r.at > hit.at)) hit = r;
  return hit;
}

/**
 * 등록 번호 → 기록 번호(대상 목록 한 벌에 하나 — 순수).
 * @param {{byReg:Map<string, object[]>, keys:Set<string>}} recs `loadRecs` 의 답 @param {() => Set<string>} regs 지금 목록의 등록 번호 전부 — 새 번호를 매길 때만 부른다(이름에 `~2` 가 든 등록과 겹치지 않게)
 * @returns {(reg:string, seat:object) => {key:string, reg:string, was:string[], seat:object}} was = 같은 등록 번호의 다른 기록(그 번호가 전에 가리키던 서버) ·
 *  seat = 그 접속처. 고유 번호를 목록이 모르면(REST 로만 받은 목록 · 옛 엣지) 그 기록이 아는 것으로 채운다 — 접속한 자리에서 견줄 수 있게(`chEsxi.otherVcenter` · `chGuest`)
 */
export function recordIds(recs, regs) {
  let real = null;
  return (reg, seat) => {
    const mine = recs.byReg.get(reg) || []; const hit = pick(mine, seat); let key = hit?.key;
    if (!key && !mine.length && !recs.keys.has(reg)) key = reg;
    for (let n = 2; !key; n += 1) { const k = `${reg}~${n}`; if (!recs.keys.has(k) && !(real ??= regs()).has(k)) key = k; }
    const known = hit && ((hit.vcUuid && !seat.vcUuid) || (hit.vmUuid && !seat.vmUuid));
    return { key, reg, was: mine.length ? mine.filter((r) => r.key !== key).map((r) => r.key) : [], seat: known ? { ...seat, vcUuid: seat.vcUuid || hit.vcUuid, vmUuid: seat.vmUuid || hit.vmUuid } : seat };
  };
}

/** 그 종류의 기록 전부 — 나눠 읽으며 양보한다. @returns {Promise<{byReg:Map<string, object[]>, keys:Set<string>}>} */
export async function loadRecs(db, kind) {
  const byReg = new Map(); const keys = new Set(); const pause = createYielder();
  for (const pre of PREFIX[kind] || []) {
    for (let from = pre; ;) {
      const page = db.all(`SELECT ${COLS} FROM recs WHERE key > ? AND key < ? ORDER BY key LIMIT ${PAGE}`, from, `${pre.slice(0, -1)};`);   // ';' = ':' 의 다음 글자
      for (const r of page) { keys.add(r.key); const l = byReg.get(r.reg); if (l) l.push(r); else byReg.set(r.reg, [r]); }
      await pause();
      if (page.length < PAGE) break;
      from = page[page.length - 1].key;
    }
  }
  return { byReg, keys };
}
function byKeys(db, keys) {
  const out = [];
  for (let i = 0; i < keys.length; i += KEYS_PER_STMT) { const part = keys.slice(i, i + KEYS_PER_STMT); for (const r of db.all(`SELECT ${COLS} FROM recs WHERE key IN (${part.map(() => '?').join(',')})`, ...part)) out.push(r); }
  return out;
}
/** 대상 줄 → 기록 한 줄. 고유 번호는 빈칸만 채운다(한 번 읽은 것을 못 읽은 것으로 덮지 않는다) · 나머지 칸은 지금 것. */
function recordRow(r, had) {
  const seat = r.seat; const old = had || {};
  return { host: s(seat.host || old.host, 255), vcUuid: old.vcUuid || s(seat.vcUuid, 64), vcAddr: s(seat.vcAddr || old.vcAddr, 255), vmUuid: old.vmUuid || s(seat.vmUuid, 64), spot: s(seat.spot || old.spot, 400),
    corp: s(r.corp, 128), place: execKey(r.exec), name: s(r.name, 200), port: Number(r.port) || 0 };
}
const FIELDS = ['host', 'vcUuid', 'vcAddr', 'vmUuid', 'spot', 'corp', 'place', 'name', 'port'];
const put = (db, key, reg, f, at) => db.run(`INSERT INTO recs (key, reg, host, vc_uuid, vc_addr, vm_uuid, spot, corp, place, name, port, at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(key) DO UPDATE SET host = excluded.host, vc_uuid = excluded.vc_uuid, vc_addr = excluded.vc_addr, vm_uuid = excluded.vm_uuid, spot = excluded.spot, corp = excluded.corp, place = excluded.place, name = excluded.name, port = excluded.port, at = excluded.at`,
  key, reg, ...FIELDS.map((k) => f[k]), at);
/**
 * 회차에 넣을 줄의 접속처를 적는다(쓰는 곳은 `ops.createOp` 하나 — 회차 대상으로 적히기 **전에**). 바뀐 줄만 쓰고, 조각마다 제 트랜잭션으로 묶으며 양보한다(회차를 만들지 못해도 적힌 것은 맞는 말이다).
 *  대상 목록을 읽은 뒤에 등록부가 바뀌어 그 번호가 다른 서버의 것이 됐으면 던진다 — 목록을 다시 읽으면 새 번호를 받는다.
 * @returns {Promise<Array<[string, string]>>} 이번에 처음 알았거나 되돌아온 짝(`ledger.doubtPairs` 의 재료)
 */
export async function saveRecs(db, rows, all = rows) {
  const byKey = new Map(all.map((r) => [r.key, r])); const pause = createYielder(); const at = Date.now();
  const list = [...new Set([...rows, ...rows.map((r) => r.twin && byKey.get(r.twin.key))])].filter((r) => r?.seat && SEAT.some((k) => r.seat[k]));   // 짝의 줄도 — 그 줄의 다른 번호를 찾으려면 접속처를 알아야 한다
  for (let i = 0; i < list.length; i += ROWS_PER_TX) {
    const part = list.slice(i, i + ROWS_PER_TX);
    db.tx(() => {
      const had = new Map(byKeys(db, part.map((r) => r.key)).map((x) => [x.key, x]));
      for (const r of part) {
        const old = had.get(r.key);
        if (old && (old.reg !== r.reg || !sameServer(old, r.seat))) throw Object.assign(new Error('대상 목록을 읽는 사이에 등록부가 바뀌었습니다 — 회차를 만들지 않았습니다. 대상 목록을 다시 읽은 뒤 만드세요'), { status: 409, code: 'targets-changed', expose: true });
        const next = recordRow(r, old);
        if (!old || r.was?.length || FIELDS.some((k) => (old[k] ?? '') !== next[k])) put(db, r.key, r.reg, next, at);   // 같은 번호의 기록이 여럿이면 쓸 때마다 시각을 새로 적는다(`pick` 이 그것을 본다)
      }
    });
    await pause();
  }
  const fresh = [];
  for (let i = 0; i < rows.length; i += ROWS_PER_TX) { const part = rows.slice(i, i + ROWS_PER_TX); db.tx(() => saveTwins(db, part, byKey, at, fresh)); await pause(); }
  return fresh;
}
/** 지금 목록에 **함께 있는** 두 VM 이 서로 다른 VM 임이 분명한가 — 같은 vCenter 등록의 다른 번호이거나, 두 고유 번호를 다 알고 다르다. 모르면 아니다(한 VM 을 두 vCenter 로 등록한 것일 수 있다). */
const otherVm = (a, b) => {
  const id = (r) => String(r?.reg || r?.key || ''); const [x, y] = [id(a), id(b)]; if (!x.startsWith('vm:') || !y.startsWith('vm:') || x === y) return false;
  return x.slice(0, x.lastIndexOf(':')) === y.slice(0, y.lastIndexOf(':')) || (!!a.seat?.vmUuid && !!b.seat?.vmUuid && a.seat.vmUuid !== b.seat.vmUuid);
};
/**
 * 이번에 본 짝을 적는다(양쪽에서 찾게 두 줄 · 달라진 것만 쓴다). named = 두 줄이 아는 이름(목록 · 게스트가 답한 것) 가운데 하나라도 같다 · cur = 지금도 짝이다.
 *  앞의 짝은 지우지 않고 cur 만 내린다: ① 그 줄에 새 짝이 생겼다 ② 두 줄이 다 목록에 있는데 짝이 아니다(주소가 달라졌거나 셋이 얽혔다 · 꺼진 VM 은 주소가 비어 잠깐 이렇게 됐다가 다시 켜진 뒤 돌아온다).
 *  상대가 **목록에서 사라진 것**은 그대로 둔다 — 등록 줄을 지웠다고 그 서버에서 난 거부가 없던 일이 되지는 않는다(재현).
 *  앞의 짝이 목록에 남아 있으면 이름의 근거(named)도 **지금 것으로** 다시 본다: 그 자리를 물려받은 것이 다른 VM 임이 분명하거나(`otherVm`), 이제 두 줄의 이름이 하나도 같지 않으면 거둔다 — 새 VM 이 이름과 주소를
 *  물려받는 교체에서, 이름까지 바꿔 남겨 둔 앞 VM 이 '전에 같은 서버였던 기록' 으로 남아 있었다(4차 반증 4B-1). 주소를 모르는 VM 은 이름도 덜 아는 것이라(Tools 가 답하지 않음) 이름으로는 판단하지 않는다.
 * @param {Array<[string, string]>} fresh 처음 알았거나 되돌아온 짝을 담는다
 */
function saveTwins(db, part, byKey, at, fresh) {
  const pairs = part.map((r) => ({ r, tw: r.twin && typeof r.twin.key === 'string' && r.twin.key && r.twin.key !== r.key ? r.twin : null }));
  const had = twinsAmong(db, [...new Set(pairs.flatMap(({ r, tw }) => (tw ? [r.key, tw.key] : [r.key])))]);
  const drop = (a, b, apart) => db.run(`UPDATE twins SET cur = 0${apart ? ', named = 0' : ''}, at = ? WHERE (cur = 1${apart ? ' OR named = 1' : ''}) AND ((key = ? AND other = ?) OR (key = ? AND other = ?))`, at, a, b, b, a);
  const names = (r) => [r.name, r.hostName]; const unalike = (a, b) => !!a && !!b && !!a.ip && !!b.ip && !sharesName(names(a), names(b));
  const wrote = new Set();
  for (const { r, tw } of pairs) {
    for (const [me, mate] of tw ? [[r.key, tw.key], [tw.key, r.key]] : [[r.key, '']]) for (const h of had.get(me) || []) {
      if (h.other === mate) continue;
      const was = byKey.get(h.other); const apart = h.named === 1 && (otherVm(was, byKey.get(mate)) || unalike(byKey.get(me), was));
      if (h.cur ? mate || was : apart) drop(me, h.other, apart);
    }
    if (!tw || wrote.has(r.key)) continue;
    wrote.add(tw.key);   // 두 줄이 함께 들어 있으면 한 번만
    const mate = byKey.get(tw.key); const named = sharesName([r.name, r.hostName], [tw.name, tw.hostName, mate?.name, mate?.hostName]) ? 1 : 0; const old = (had.get(r.key) || []).find((x) => x.other === tw.key);
    if (!old?.cur) fresh.push([r.key, tw.key]);
    if (!old || !old.cur || old.named !== named) db.run('INSERT INTO twins (key, other, named, cur, at) VALUES (?,?,?,1,?),(?,?,?,1,?) ON CONFLICT(key, other) DO UPDATE SET named = excluded.named, cur = 1, at = excluded.at', r.key, tw.key, named, at, tw.key, r.key, named, at);
  }
}

/** 기록 한 줄(없으면 undefined) · 새 줄을 적는다(`oldRecs.js`). @param {{seat:object, corp?:string, exec?:string, name?:string, port?:number}} r */
export const recordOf = (db, key) => db.get(`SELECT ${COLS} FROM recs WHERE key = ?`, key);
export const putRecord = (db, key, reg, r, at) => put(db, key, reg, recordRow(r), at);

/** 고른 기록들(`keysSql` = 기록 번호 한 칸을 고르는 SELECT)과 `by` 칸이 같은 다른 기록 — 번호 → [번호]. 두 문장이다(대상 수만큼 조회하지 않는다). */
function others(db, by, same, keysSql, args) {
  const pairs = db.all(`SELECT a.key AS a, b.key AS b FROM recs a JOIN recs b ON b.${by} = a.${by} AND b.${by} != '' AND b.key != a.key WHERE a.key IN (${keysSql})`, ...args);
  const out = new Map(); if (!pairs.length) return out;
  const rec = new Map(byKeys(db, [...new Set(pairs.flatMap((p) => [p.a, p.b]))]).map((r) => [r.key, r]));
  for (const p of pairs) if (same(rec.get(p.a), rec.get(p.b))) { const l = out.get(p.a); if (l) l.push(p.b); else out.set(p.a, [p.b]); }
  return out;
}
/** 고른 기록마다 같은 서버인 **다른 번호의 기록**들(`isPeer`). @returns {Map<string, string[]>} */
export const peersIn = (db, keysSql, ...args) => others(db, 'spot', isPeer, keysSql, args);
export const peersOf = (db, key) => peersIn(db, 'SELECT ?', key).get(key) || [];
/** 통로의 종류 · 주소 · 이름이 같고 `samePlace` 인데 **포트만 다를 수 있는** 기록인가 — 지우고 새 포트로 다시 등록한 같은 서버일 수 있다(해킹 뒤 SSH 포트를 바꾸는 일이 흔하다). 이름을 모르면 아니다(주소 하나를 포트로 나눠 쓰는 서버들). */
const isNear = (a, b) => a.spot.slice(0, 1) === b.spot.slice(0, 1) && !!nameKey(a.name) && nameKey(a.name) === nameKey(b.name) && samePlace(a, b);
/**
 * 고른 기록마다 같은 서버**일 수 있는** 다른 기록들 — 위의 것 + 같은 등록 번호의 다른 기록(주소를 옮긴 같은 서버일 수 있다) + 포트만 다른 기록(`isNear`).
 *  조심하는 쪽으로만 쓴다: 시도 횟수를 더해 세고, 두 회차가 함께 잡지 않게 한다. 값은 주고받지 않는다. 관계는 양쪽에서 같다(a 의 것에 b 가 있으면 b 의 것에도 a 가 있다).
 */
export function kinIn(db, keysSql, ...args) {
  const out = peersIn(db, keysSql, ...args);
  for (const [by, same] of [['reg', () => true], ['host', isNear]]) for (const [k, list] of others(db, by, same, keysSql, args)) out.set(k, [...new Set([...(out.get(k) || []), ...list])]);
  return out;
}
export const kinOf = (db, key) => kinIn(db, 'SELECT ?', key).get(key) || [];

/* ── 같은 서버의 다른 기록(다른 번호 + 다른 통로) ───────────────────────────────── */
const holes = (n) => Array(n).fill('?').join(',');
/** 고른 번호마다 — 많으면 나눠 묻는다(한 문장의 자리 수에는 상한이 있다). @param {(db:object, keysSql:string, ...args:string[]) => Map<string, any[]>} find */
function among(db, keys, find) {
  const out = new Map();
  for (let i = 0; i < keys.length; i += KEYS_PER_STMT) { const part = keys.slice(i, i + KEYS_PER_STMT); for (const [k, v] of find(db, holes(part.length), ...part)) out.set(k, v); }
  return out;
}
/** 고른 번호마다 `kinIn` — 많을 때는 나눠 읽으며 양보하는 쪽(트랜잭션 밖에서). */
export const kinAmong = (db, keys) => among(db, keys, kinIn);
export async function kinOfAll(db, keys) { const out = new Map(); const pause = createYielder(); for (let i = 0; i < keys.length; i += KEYS_PER_STMT) { for (const [k, v] of kinAmong(db, keys.slice(i, i + KEYS_PER_STMT))) out.set(k, v); await pause(); } return out; }
const twinsAmong = (db, keys) => among(db, keys, (d, sql, ...args) => { const out = new Map(); for (const r of d.all(`SELECT key, other, named, cur FROM twins WHERE key IN (${sql})`, ...args)) { const l = out.get(r.key); if (l) l.push(r); else out.set(r.key, [r]); } return out; });
/** 두 줄이 아는 이름 가운데 하나라도 같은가(첫 점 앞 · 대소문자 무시). */
export const sharesName = (a, b) => { const mine = a.map(nameKey); return b.map(nameKey).some((n) => n && mine.includes(n)); };
/** 회차 줄에 적힌 짝(`ref.twin`) — 짝 표가 없던 판이 만든 회차에서만 뜻이 있다(표가 그 쌍을 알면 표를 따른다). @returns {{key:string, named:boolean}|null} */
export function hintOf(key, name, ref) { const tw = ref?.twin; return tw && typeof tw === 'object' && typeof tw.key === 'string' && tw.key && tw.key !== key ? { key: tw.key, named: sharesName([name, ref.hostName], [tw.name, tw.hostName]) } : null; }
const MAX_STEPS = 4;   // 다시 등록한 줄 → 그 짝 → 짝의 앞 번호. 그보다 먼 것은 따라가지 않는다
/**
 * 고른 기록마다 **같은 서버의 다른 기록** 전부 — 번호가 다른 같은 서버(`isPeer`)와 짝(`twins`)을 번갈아 따라간다. 값은 읽지 않는다. 묻는 곳마다 필요한 만큼만 쓴다:
 *  · path = 다른 통로를 거쳐 찾았다 · named = 짝의 이름까지 같다(번호만 다른 것은 늘 참) · now = 지금도 같은 서버다(앞의 짝은 거짓이고, 그 너머는 따라가지 않는다)
 *  · 두 회차가 함께 바꾸지 않게 = now · 이미 바뀐 계정을 다시 바꾸지 않는 것 = path · named · now 가 모두(틀리면 바꿔야 할 서버를 남긴다) · 옛 값 표지 = now · '바뀌었을 수 있음' = named 이지만 now 가 아님(`stale.js`) · 시도 횟수 = 전부(`nearOf`).
 * @param {string[]} keys @param {Map<string, {key:string, named:boolean}|null>} [hints] 번호 → `hintOf`(옛 회차의 줄)
 * @returns {Map<string, Array<{key:string, path:boolean, named:boolean, now:boolean}>>} 고른 번호마다 하나(없으면 빈 목록) — 자기 자신은 뺀다
 */
export function relatedIn(db, keys, hints = new Map()) {
  const found = new Map(); let front = []; const rank = (x) => (x.now ? 2 : 0) + (x.named ? 1 : 0);
  for (const from of new Set(keys)) { const me = { key: from, path: false, named: true, now: true }; found.set(from, new Map([[from, me]])); front.push({ from, ...me }); }
  for (let step = 0; front.length && step < MAX_STEPS; step += 1) {
    const at = [...new Set(front.map((f) => f.key))]; const twins = twinsAmong(db, at); const peers = among(db, at, peersIn); const next = [];
    for (const f of front) {
      const mine = found.get(f.from);
      const add = (x) => { const had = mine.get(x.key); if (had && rank(had) >= rank(x)) return; mine.set(x.key, x); if (x.now) next.push({ from: f.from, ...x }); };   // 길이 여럿이면 가장 확실한 길 하나 — 두 길의 근거를 섞지 않는다
      for (const key of peers.get(f.key) || []) add({ key, path: f.path, named: f.named, now: f.now });
      const pairs = twins.get(f.key) || []; for (const t of pairs) add({ key: t.other, path: true, named: f.named && t.named === 1, now: f.now && t.cur === 1 });
      const h = step === 0 ? hints.get(f.from) : null; if (h && !pairs.some((t) => t.other === h.key)) add({ key: h.key, path: true, named: h.named, now: true });
    }
    front = next;
  }
  return new Map([...found].map(([from, m]) => [from, [...m.values()].filter((x) => x.key !== from)]));
}
export const relatedOf = (db, key, hint = null) => relatedIn(db, [key], new Map([[key, hint]])).get(key);
/** 시도 **횟수**를 함께 셀 기록들 — 같은 서버일 수 있으면 모두(앞의 짝 · 같은 등록 번호의 다른 기록까지). 값은 주고받지 않는다. */
export function nearOf(db, key, hint = null) {
  const near = [key, ...relatedOf(db, key, hint).map((x) => x.key)]; const out = new Set(near);
  for (const list of among(db, near, kinIn).values()) for (const k of list) out.add(k);
  out.delete(key); return [...out];
}
/**
 * 회차에 적힌 접속처가 그 기록의 서버인가. 앞 판의 회차는 주소를 고친 등록도 같은 번호로 적었다 — 닫힌 회차의 재검증이 **뒤 서버의 지금 비밀번호**를 앞 주소로 보내지 않게, 원장의 값을 꺼내기 전에 본다. 모르면 참.
 */
export const isServerOf = (db, key, seat) => { const r = recordOf(db, key); return !r || sameServer(r, seat); };
