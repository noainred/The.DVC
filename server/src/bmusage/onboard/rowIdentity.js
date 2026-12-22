/**
 * bmusage/onboard/rowIdentity.js — 등록 행이 **어느 서버인가**(순수 · 72회차 재설계). 분석(importAnalyze.js)만 쓴다.
 *
 * 까닭: 69~71회차가 이 판정을 자리마다 덧대는 동안(이름은 마지막 항목 하나 · 주소는 법인까지 · 파일 안 순서는 이름 우선) 고칠 때마다 새 어긋남이 생겼다 —
 *   다른 법인의 같은 이름을 덮어썼고(R72L-1 · 2), 이름을 물려주는 파일에서 태그가 가리키는 서버를 남에게 넘겼고(R72L-3), 다시 올리면 될 것을 '앞 서버를 지우라' 고 했다(R72L-4).
 *
 * 규칙(한 곳):
 *  1. **근거의 세기** — 서비스 태그(3) › 같은 법인의 같은 이름(2) › 같은 법인의 같은 주소(1) › 이름만 같고 태그 · 주소는 다름(0.5 — 새 장비가 이름을 이어받은 꼴). iDRAC · OS 등록은 이름(과 법인)으로 짝이다.
 *  2. **이름 · 주소는 법인 안에서만 뜻이 있다**(한쪽이 미귀속이면 같은 법인으로 · 엣지는 한 네트워크). 다른 법인의 같은 이름은 태그나 주소가 함께 맞을 때만 그 서버(= 법인을 옮기는 행)다.
 *     태그가 서로 다르거나, 그 법인의 그 이름이 이 파일에도 따로 적혀 있으면(두 서버다) 이름과 주소가 같아도 다른 법인의 다른 서버다.
 *  3. **등록 하나는 파일의 한 행만 고친다** — 근거가 가장 센 행(같으면 앞 행). 진 행은 '이긴 행을 반영한 뒤 다시' 다 — 이긴 행이 그 이름 · 주소를 비우기 때문이다(비우지 않으면 겹침으로 거부).
 *  4. 가려낼 수 없으면(같은 법인에 같은 이름이 둘 · 짝이 다른 서버) 고르지 않는다.
 *  5. 서비스 태그는 **장비를 가리키는 값일 때만** 근거다 — 화이트박스 기본값(‘To Be Filled By O.E.M.’ · 0000000 — bmusage/commonTag.js)은 여러 서버에 같아 없는 것으로 본다(73회차: 그런 서버가 하나만
 *     등록되어 있으면 다른 화이트박스의 행이 그 서버를 자기 것으로 덮어썼다).
 *  6. **배포 행 · 보관은 이름으로 구분하므로, 이 행의 서버와 이름만 같은 다른 서버의 것일 수 있다**(74회차 R74L-1 · `apart`) — 이 행이 가리키는 중앙 등록이 따로 있고 그것과 태그(모르면 주소)가 다르면 두 서버다.
 *     예전에는 법인이 같다는 것만으로 이 행의 것으로 봐, 엣지에 있던 앞 서버가 배포 목록과 보관에서 말없이 사라졌다(재현 — 따로 바꾼 비밀번호까지). 따로 등록된 것이 없으면 그 이름을 이어받은 새 장비다(규칙 1).
 *  7. **짝을 이름으로 잇는 것도 규칙 4 를 따른다**(75회차 R75L-4) — 그 OS 등록의 이름을 쓰는 iDRAC 이 같은 법인에 둘이면 누구의 OS 인지 모른다: 주소가 맞지 않으면 이 서버의 것으로 치지 않는다(이름을
 *     바꾸는 행은 새 OS 등록 · 이름이 그대로면 가려내지 못한 것 — 71회차부터 다른 서버의 OS 등록을 말없이 가져갔다). **한 장비의 두 등록은 한 대로 센다**(76회차 R76L-1 — 스캔과 파일로 두 번 등록된
 *     서버의 맞는 행을 거부했고, 이름을 바꾸면 OS 등록이 둘이 됐다).
 * 볼 수 없는 등록(범위 계정)은 없는 것과 같은 꼴로 다루고 `hidden` 만 세운다(적용이 막는다).
 */
import { deviceTagOf } from '../commonTag.js';

const t = (v) => String(v ?? '').trim();
const lc = (v) => t(v).toLowerCase();
const push = (m, k, v) => { if (!k) return; const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const corpOf = (e) => t(e?.vcenterId);
const tagOf = (e) => deviceTagOf(e?.serviceTag);
const portOf = (e) => Number(e?.port) || 22;
const NONE = Object.freeze({ e: null, many: false, tier: [] });
export const TAG = 3; export const NAME = 2; export const ADDR = 1; export const MOVE = 1.5; export const WEAK = 0.5;   // MOVE = 다른 법인의 같은 이름 · 같은 주소(법인을 옮기는 행)
const strongest = (list) => list.filter(([e]) => e).sort((a, b) => b[1] - a[1]);   // 안정 정렬 — 같은 세기면 적은 순서

/**
 * @param {object} o
 * @param {object[]} o.idr @param {object[]} o.osr  등록부 항목  @param {boolean} o.isEdge
 * @param {object[]} [o.elsewhere]  등록부 밖에 있는 iDRAC 쪽(엣지 배포 행 · 옮기는 중인 보관 — 등록부 꼴) — OS 등록의 짝을 볼 때만 쓴다
 * @param {(h:string)=>string} o.idracKeyOf @param {(h:string)=>string} o.hostKeyOf
 * @param {(e:object)=>boolean} o.hiddenEntry  이 계정이 볼 수 없는 항목인가
 * @param {(name:string, vc:string)=>boolean} [o.inFile]  그 법인의 그 이름을 쓰는 행이 이 파일에 있는가(이름은 소문자)
 * @param {(e:object, part:'os'|'idrac', who:{name:string,tag:string})=>boolean} [o.canUse]  엣지: 이 배포가 고쳐도 되는 항목인가
 */
export function makeRowIdentity({ idr = [], osr = [], elsewhere = [], isEdge = false, idracKeyOf, hostKeyOf, hiddenEntry = () => false, inFile = () => false, canUse = null }) {
  const near = (a, b) => isEdge || !a || !b || a === b;
  const tagI = new Map(); const hostI = new Map(); const nameI = new Map(); const idI = new Map(); const hostO = new Map(); const portsO = new Map(); const nameO = new Map(); const nameX = new Map();
  for (const e of idr) { idI.set(t(e.id), e); push(tagI, tagOf(e), e); if (t(e.host)) push(hostI, idracKeyOf(e.host), e); push(nameI, lc(e.name), e); }
  for (const e of osr) { if (t(e.host)) { push(hostO, `${hostKeyOf(e.host)}:${portOf(e)}`, e); push(portsO, hostKeyOf(e.host), e); } push(nameO, lc(e.name), e); }
  for (const e of elsewhere) push(nameX, lc(e.name), e);

  /** 같은 이름의 항목들에서 그 법인 것 하나 — 그 법인 › 미귀속 › (엣지 · 미귀속 행) 나머지. 다른 근거가 가리키는 것이 있으면 그것, 여럿인데 가려내지 못하면 many. */
  const inCorp = (list, vc, strong = []) => {
    if (!list) return NONE;
    for (const tier of [list.filter((e) => corpOf(e) === vc), list.filter((e) => !corpOf(e)), isEdge || !vc ? list : []]) {
      if (!tier.length) continue;
      const e = tier.find((x) => strong.includes(x)) || (tier.length === 1 ? tier[0] : null);
      return { e, many: !e, tier };
    }
    return NONE;
  };
  /** 다른 법인의 **볼 수 없는** 항목인가 — 이름 · 주소는 그 법인 안에서만 뜻이 있어, 이것이 이 행의 답을 바꾸면 안 된다(73회차 R73S-4 — 재현: 숨은 법인에 이름 · 주소가 같은 서버가 있으면 자기 서버의
   *   이름을 바꾸지 못하고 자기 서버를 '다른 법인의 서버' 라고 들었다). 태그가 가리키는 것(장비 하나) · 미귀속 항목은 예전처럼 막는다. */
  const unseen = (e, vc) => !near(corpOf(e), vc) && hiddenEntry(e);
  /** 같은 주소의 항목들에서 하나 — 이름이 같은 것(같은 법인 먼저 · 다른 법인 것은 하나뿐이고 다른 장비라는 근거가 없을 때만) › 같은 법인의 마지막. */
  const movable = (e, sameBox) => !inFile(lc(e.name), corpOf(e)) && sameBox(e);
  const atAddr = (list, vc, names, sameBox) => {
    if (!list) return null;
    const named = list.filter((e) => names.includes(lc(e.name)) && !unseen(e, vc));
    return named.find((e) => near(corpOf(e), vc)) || (named.length === 1 && movable(named[0], sameBox) ? named[0] : null) || list.findLast((e) => near(corpOf(e), vc)) || null;
  };
  /** iDRAC 등록 둘이 한 장비인가 — 태그가 같거나, (태그가 어긋나지 않고) 같은 네트워크에서 주소가 같다. */
  const sameIdrac = (a, b) => (tagOf(a) && tagOf(b) ? tagOf(a) === tagOf(b) : (isEdge || corpOf(a) === corpOf(b)) && !!t(a.host) && idracKeyOf(a.host) === idracKeyOf(b.host));
  /** 이 등록들이 모두 한 장비의 것인가(첫 항목에서 이어지는 것을 모은다 · 서로 다른 태그가 섞여 있으면 아니다). */
  const oneBox = (list) => { if (new Set(list.map(tagOf).filter(Boolean)).size > 1) return false; const got = [list[0]]; let rest = list.slice(1); for (let i = 0; i < got.length && rest.length; i += 1) { const left = []; for (const x of rest) (sameIdrac(got[i], x) ? got : left).push(x); rest = left; } return !rest.length; };
  const mateI = (o, strong) => inCorp(nameI.get(lc(o.name)), corpOf(o), strong);
  /** 짝(iDRAC)이 엣지에 있는 OS 등록 — 이 행의 태그(없으면 iDRAC 주소)와 같으면 이 서버라 짝이 아니다(반증: iDRAC 만 엣지로 옮긴 서버의 OS 주소를 적은 다른 서버가 그 등록을 가져갔다). */
  const mateX = (o, tg, ik) => { const e = inCorp(nameX.get(lc(o.name)), corpOf(o)).e; return e && !(tg && tagOf(e) ? tagOf(e) === tg : ik && idracKeyOf(e.host) === ik) ? e : null; };
  const mateO = (i, strong) => inCorp(nameO.get(lc(i.name)), corpOf(i), strong);
  /** 이름만으로는 어느 iDRAC 의 것인지 모르는 OS 등록인가(규칙 7). own = 주소로 확인한 이 서버의 OS 등록. */
  const loose = (o, own) => { if (!o || o === own) return false; const m = mateI(o); return m.many && !oneBox(m.tier); };

  /**
   * 행 하나의 답.
   * @param {{name:string, vc:string, tag:string, ik:string, oh:string, port:(number|null)}} q  ik = iDRAC 주소 키 · oh = OS 주소 키('' = 그 쪽을 쓰지 않는 행) · port = 적은 포트(null = 빈칸 · 읽을 수 없는 값은 NaN 그대로 — 저장 규칙이 거부한다)
   * @returns {object} exIdr · exOs = 이 행이 고칠 등록(없으면 null) · sIdr · sOs = 근거의 세기 · others = 함께 맞았는데 다른 등록([{part, e, mate}]) · box = 그 주소에 이미 있는 다른 서버([{part, e}]) ·
   *   mate = OS 주소로 찾은 항목의 짝(iDRAC) · osPrev = 이 서버의 앞 OS 등록 · unsure = 이름이 같지만 어느 iDRAC 의 것인지 몰라 건드리지 않는 OS 등록(규칙 7) · osPort · osNow · osHere · many = 가려내지 못한 쪽('' 이면 없음 · 'pair' = OS 등록은 하나인데 그 이름의 iDRAC 이 여럿 — 규칙 7) · viaMate = 짝으로만 이은 OS · hidden
   */
  const of = ({ name, vc, tag, ik = '', oh = '', port = null }) => {
    const nm = lc(name); const tg = deviceTagOf(tag);
    let hidden = false;
    const vis = (e) => { if (!e) return null; if (hiddenEntry(e)) { hidden = true; return null; } return e; };
    const otherTag = (e) => !!tg && !!tagOf(e) && tagOf(e) !== tg;
    // ── iDRAC
    const byTag = (tg && tagI.get(tg)) || [];
    const bare = !byTag.length && tg && ik ? idI.get(t(tag)) : null;   // id 가 이 태그인데 항목에 태그가 적혀 있지 않은 옛 등록(R70M-2)
    const tagE = vis(byTag.length > 1 ? byTag.find((e) => lc(e.name) === nm && near(corpOf(e), vc)) || null : byTag[0] || (bare && !t(bare.serviceTag) ? bare : null));   // 여럿이 같은 태그면 태그만으로는 고르지 않는다
    const hostE0 = ik ? vis(atAddr(hostI.get(ik), vc, [nm], (e) => !otherTag(e))) : null;
    const byAddr = (e) => (!near(corpOf(e), vc) ? MOVE : lc(e.name) === nm ? NAME : ADDR);
    const box = [];
    if (hostE0 && otherTag(hostE0) && lc(hostE0.name) !== nm) box.push({ part: 'idrac', e: hostE0 });   // 주소는 같은데 이름과 태그가 둘 다 다르다 = 그 주소에 앞서 있던 다른 장비
    const hostE = box.length ? null : hostE0;
    const nI = inCorp(nameI.get(nm), vc, [tagE, hostE].filter(Boolean));
    const nameE = vis(nI.e);
    const nameOnly = !!nameE && nameE !== hostE && otherTag(nameE);
    let candI = strongest([[tagE, TAG], [nameE, nameOnly ? WEAK : NAME], [hostE, hostE && byAddr(hostE)]]);
    // ── OS(포트를 적지 않았으면 이 서버의 지금 포트)
    let exIdr = candI[0]?.[0] || null;
    const names = [nm, lc(exIdr?.name)].filter(Boolean);
    const osHere = oh && port === null ? (portsO.get(oh) || []).filter((e) => !hiddenEntry(e) && (names.includes(lc(e.name)) || near(corpOf(e), vc))) : [];
    const osNow = names.map((n) => osHere.find((e) => lc(e.name) === n && near(corpOf(e), vc)) || osHere.find((e) => lc(e.name) === n)).find(Boolean) || null;
    const osPort = port !== null ? port : (osNow ? portOf(osNow) : 22);
    const osAt = oh ? vis(atAddr(hostO.get(`${oh}:${osPort}`), vc, names, (e) => !otherTag(mateI(e, [exIdr]).e))) : null;
    // 법인을 옮기는 행: 다른 법인의 같은 이름 · 같은 OS 주소(포트는 이 행이 바꿀 수 있다) 하나 — 그 짝(iDRAC)도 이 서버다
    const far = oh ? (portsO.get(oh) || []).filter((e) => lc(e.name) === nm && !near(corpOf(e), vc) && !hiddenEntry(e)) : [];
    const osMoved = far.length === 1 && movable(far[0], (e) => !otherTag(mateI(e).e)) ? vis(far[0]) : null;
    if (!exIdr && !nI.many && osMoved) { exIdr = vis(mateI(osMoved).e); if (exIdr) candI = [[exIdr, MOVE]]; }
    // 71회차 R71L-3: OS 주소로 찾은 항목의 짝이 이 행의 서버가 아니면 다른 서버다 — iDRAC 도 태그도 적지 않은 행은 모르므로 이름을 바꾸는 것으로 보고 말한다(renames · pair-left).
    //   72회차 R72S-3: 볼 수 없는 짝은 **겹칠 때만** 막는다
    let mate = null; let osOwn = osAt;
    if (osAt && !names.includes(lc(osAt.name))) {
      const m = mateI(osAt); const m0 = m.e || (m.many ? nameI.get(lc(osAt.name))[0] : mateX(osAt, tg, ik));
      const clash = m0 && (ik || exIdr || (tg && tagOf(m0)));
      mate = m0 && (clash ? vis(m0) : hiddenEntry(m0) ? null : m0);
      if (mate && clash) { box.push({ part: 'os', e: osAt }); osOwn = null; }
    }
    const pv0 = exIdr ? mateO(exIdr, [osOwn]) : NONE; const pv = loose(pv0.e, osOwn) ? NONE : pv0;
    const prev0 = pv.e && !(canUse && !canUse(pv.e, 'os', { name, tag })) ? pv.e : null;   // 엣지: 손으로 둔 항목은 건드리지 않는다(F8)
    const osPrev = prev0 && (oh ? vis(prev0) : hiddenEntry(prev0) ? null : prev0);
    const nO = inCorp(nameO.get(nm), vc, [osOwn, osPrev].filter(Boolean));
    const nameEo0 = vis(nO.e); const lost = exIdr && loose(nameEo0, osOwn) ? nameEo0 : null; const nameEo = lost ? null : nameEo0;
    const sMate = exIdr ? candI.find(([e]) => e === exIdr)[1] : 0;
    const candO = strongest([[oh ? osPrev : null, sMate], [nameEo, nameOnly && nameEo !== osOwn ? WEAK : NAME], [osOwn, osOwn && byAddr(osOwn)], [nameEo || osOwn ? null : osMoved, MOVE]]);
    const exOs = candO[0]?.[0] || null;
    const others = [...new Set(candI.map(([e]) => e))].filter((e) => e !== exIdr).map((e) => ({ part: 'idrac', e }));
    for (const e of new Set(candO.map(([x]) => x))) if (e !== exOs) others.push({ part: 'os', e, mate: e === osPrev && e !== osOwn && e !== nameEo });
    if (lost && exOs) others.push({ part: 'os', e: lost, mate: false });
    return { exIdr, exOs, sIdr: candI[0]?.[1] || 0, sOs: candO[0]?.[1] || 0, others, box, mate, osPrev, unsure: pv0.e && pv === NONE && pv0.e !== exOs && !hiddenEntry(pv0.e) ? pv0.e : null, osPort, osNow, osHere, hidden,
      many: ik && nI.many && !exIdr ? 'idrac' : oh && !exOs && lost ? 'pair' : oh && !exOs && (nO.many || pv.many) ? 'os' : '', viaMate: !!exOs && exOs === osPrev && exOs !== osOwn && exOs !== nameEo };
  };

  const claims = { idrac: new Map(), os: new Map() };
  /** 이 행이 고칠 등록을 적는다(전 행을 먼저 — 순서대로). who = of(…) 의 답. */
  const claim = (line, who, { ik, oh }) => {
    for (const [part, e, s, on] of [['idrac', who.exIdr, who.sIdr, ik], ['os', who.exOs, who.sOs, oh]]) {
      if (!e || !on) continue;
      const now = claims[part].get(e);
      if (!now || s > now.s) claims[part].set(e, { line, s });
    }
  };
  /** 법인을 읽지 못한 행 — 어느 서버인지 모르지만, 그 이름의 등록을 다른 행이 가져가게 두지 않는다. */
  const claimName = (line, name, { ik, oh }) => {
    for (const [part, m, on] of [['idrac', nameI, ik], ['os', nameO, oh]]) for (const e of (on && m.get(lc(name))) || []) { const now = claims[part].get(e); if (!now || now.s < NAME) claims[part].set(e, { line, s: NAME }); }
  };
  /** 그 등록을 고치는 다른 행의 번호(없으면 0). */
  const takenBy = (part, e, line) => { const c = claims[part].get(e); return c && c.line !== line ? c.line : 0; };

  /**
   * 이름이 같은 배포 행 · 보관 x 와 이 행이 가리키는 중앙 등록(who = of(…) 의 답)이 **따로 있는 두 서버**인가(규칙 6). x = { corp, serviceTag, idracHost, osHost }
   *  한쪽이라도 태그(양쪽 다 알 때)나 주소가 맞으면 같은 서버다. 맞는 것이 없으면 — 법인이 다르거나, 태그가 다르거나, 같은 종류의 등록을 둘 다 가질 때(주소가 다른 iDRAC 둘) 두 서버다.
   *  같은 법인에서 종류가 다르면(중앙에 OS · 엣지에 iDRAC) 한 서버의 두 쪽이다.
   */
  const apart = (x, { exIdr, exOs }, tag) => {
    const xt = tagOf(x); let two = false;
    for (const [e, at, k, mine] of [[exIdr, t(x.idracHost), idracKeyOf, 'idrac'], [exOs, t(x.osHost), hostKeyOf, 'os']]) {
      if (!e) continue;
      const et = (mine === 'idrac' && tagOf(e)) || deviceTagOf(tag);   // OS 등록에는 태그가 없다 — 이 행이 적은 것
      if (xt && et ? xt === et : at && k(at) === k(e.host)) return false;
      if ((xt && et) || at || !near(corpOf(e), t(x.corp))) two = true;
    }
    return two;
  };

  return { of, claim, claimName, takenBy, near, apart,
    idracAt: (k) => hostI.get(k) || [], osAt: (k) => hostO.get(k) || [], named: (n) => [...(nameI.get(lc(n)) || []), ...(nameO.get(lc(n)) || [])] };
}

/**
 * 서로 기다리는 행들(이름 · 주소를 맞바꾸는 파일)을 찾는다 — 순서대로 다시 올려도 끝나지 않는다.
 * @param {Map<number, number>} waits  행 → 기다리는 행  @returns {Set<number>} 고리 안의 행
 */
export function waitCycles(waits) {
  const ring = new Set(); const seen = new Set();
  for (const start of waits.keys()) {
    const path = []; const at = new Map();
    for (let x = start; waits.has(x) && !seen.has(x); x = waits.get(x)) { if (at.has(x)) { for (const y of path.slice(at.get(x))) ring.add(y); break; } at.set(x, path.length); path.push(x); }
    for (const x of path) seen.add(x);
  }
  return ring;
}
