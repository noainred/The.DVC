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
 *     **법인을 옮기는 행은 서버를 통째로 옮긴다**(77회차 · `boxO` · `farI`) — 그 법인에 iDRAC · OS 가 다 등록된 서버인데 이 행의 iDRAC 이 다른 등록이면, 이름과 사설 주소가 같은 다른 서버다. 태그를 적은 행의 iDRAC 이 이 법인의
 *     등록일 때도 같다. 예전에는 한쪽(OS 등록 · 비밀번호)만 떼어 와 그 서버가 갈라졌다.
 *  3. **등록 하나는 파일의 한 행만 고친다** — 근거가 가장 센 행(같으면 앞 행). 진 행은 '이긴 행을 반영한 뒤 다시' 다 — 이긴 행이 그 이름 · 주소를 비우기 때문이다(비우지 않으면 겹침으로 거부).
 *  4. 가려낼 수 없으면(같은 법인에 같은 이름이 둘 · 짝이 다른 서버) 고르지 않는다.
 *  5. 서비스 태그는 **장비를 가리키는 값일 때만** 근거다 — 화이트박스 기본값(‘To Be Filled By O.E.M.’ · 0000000 — bmusage/commonTag.js)은 여러 서버에 같아 없는 것으로 본다(73회차: 그런 서버가 하나만
 *     등록되어 있으면 다른 화이트박스의 행이 그 서버를 자기 것으로 덮어썼다).
 *  6. **배포 행 · 보관은 이름으로 구분하므로, 이 행의 서버와 이름만 같은 다른 서버의 것일 수 있다**(74회차 R74L-1) — 이름만 맞고 이 행의 태그 · 주소는 다른 등록을 가리키면 두 서버다(답의 `own: 'taken'`).
 *     예전에는 법인이 같다는 것만으로 이 행의 것으로 봐, 엣지에 있던 앞 서버가 배포 목록과 보관에서 말없이 사라졌다(재현 — 따로 바꾼 비밀번호까지). 따로 등록된 것이 없으면 그 이름을 이어받은 새 장비다(규칙 1).
 *  7. **짝을 이름으로 잇는 것도 규칙 4 를 따른다**(75회차 R75L-4) — 그 OS 등록의 이름을 쓰는 iDRAC 이 같은 법인에 둘이면 누구의 OS 인지 모른다: 주소가 맞지 않으면 이 서버의 것으로 치지 않는다(이름을
 *     바꾸는 행은 새 OS 등록 · 이름이 그대로면 가려내지 못한 것 — 71회차부터 다른 서버의 OS 등록을 말없이 가져갔다). **한 장비의 두 등록은 한 대로 센다**(76회차 R76L-1 — 스캔과 파일로 두 번 등록된
 *     서버의 맞는 행을 거부했고, 이름을 바꾸면 OS 등록이 둘이 됐다).
 *  8. **iDRAC 의 주소 근거는 접속처(주소 + 포트)다**(77회차) — 포트로만 갈리는 iDRAC(NAT)은 다른 장비다. 예전에는 새 포트를 적은 행이 다른 포트의 서버를 제 앞 이름으로 보고 그 등록 · 비밀번호를 덮었다.
 *     포트만 옮긴 이 서버는 이름이나 태그로 안다.
 *  9. **한 접속처의 여러 등록은 한 장비를 두 번 적은 것이다**(77회차 R77L-4 — 파일로 등록한 서버를 뒤에 스캔이 호스트명으로 다시 등록하면, 이름을 바꾸는 맞는 행이 등록 순서에 따라 거부되거나 OS 등록이
 *     둘이 됐다). 태그가 어긋나지 않는 것들 가운데 **이 행과 가장 많이 맞는 하나** 를 고친다(`atSpot`): 이름 › OS 등록이 이 행의 OS 주소에 있는 것 › 태그. 맞는 것이 없으면 한 번 등록했을 때와
 *     같은 것(이 법인의 것 › OS 등록과 짝인 것)이다. 나머지 등록은 건드리지 않는다 — 그 주소를 앞서 쓰던 다른 서버의 것일 수 있다(한 장비로 묶어 고치던 판이 앞 서버의 OS 등록 · 비밀번호를 덮었다).
 *  10. **미귀속(주기 스캔) 등록의 짝은 이 행의 법인에서만 찾는다**(77회차) — 이름은 법인 안에서만 뜻이 있다. 예전에는 다른 법인에 이름이 같은 OS 등록이 하나뿐이면 그 서버의 OS 등록 · 비밀번호를 가져왔다.
 *     **스캔이 읽은 호스트명만으로는 OS 등록을 잇지 않는다** — OS 등록은 이 행의 이름이나 OS 주소로 찾는다. 예전에는 이름과 OS 주소를 함께 바꾼 행이, 호스트명만 같은 다른 서버의 OS 등록을 제 것으로 고쳤다. 스캔은 OS 등록과
 *     법인 등록의 짝을 가리지도 않는다(`owned`).
 *  11. **스캔이 다시 등록해 두었어도 없을 때와 같은 답이다**(77회차 · `again`) — 이 서버의 등록(이름이나 OS 주소가 이 행과 맞는 이 법인의 것)이나 이 이름의 배포 행과 같은 장비 — 태그가 같거나, 접속처가 같고 태그가
 *     어긋나지 않는다 — 를 스캔이 다시 등록한 미귀속 항목은 보지 않는다(주소를 옮기는 행이면 남는다고 말만 한다). 예전에는 그것을 고치거나 그것과 어긋난다고 거부했다: IP 를 옮기거나 이름을 바꾼 서버의 행이 거부되고, 태그가 맞는 등록 대신 앞 장비의 등록을 고쳤다.
 *     같은 장비라는 근거가 없으면 묻는다. 태그도 접속처도 이 행과 다른 미귀속 항목은 호스트명이 같아도 이 이름의 등록이 아니다(그 장비의 등록을 이 서버로 바꿔, 다른 서버가 등록부에서 사라졌다).
 *  12. **배포 행(배포에서 뺐으면 되돌아갈 보관)은 이 이름의 등록 하나다**(77회차 재설계 · `dep`) — 중앙 등록과 함께 놓고 위 규칙 그대로 고른다. 배포 행이 답이면 중앙에는 고칠 것이 없다 — 이름 · 법인까지 같은
 *     같은 장비를 사람이 중앙에 다시 등록한 것(`ri` · `ro`)만 함께 옮긴다. 예전에는 중앙 등록만 보고 골라, 그대로 다시 올린 행이 이름이나 사설 주소만 같은 남의 등록을 엣지로 옮기고 보관해 둔 비밀번호를 덮었다.
 *     배포 행의 두 쪽(iDRAC · OS)은 서로 짝이다. 한쪽만 배포했으면 중앙에 남은 같은 이름의 등록이 그 짝이다 — 그 등록의 짝이 중앙에 따로 있으면 이름만 같은 다른 서버의 것이다.
 *     **적은 칸이 모두 배포 행과 같으면 배포 행 그대로다** — 중앙에 무엇이 있든 고르지 않는다(그대로 다시 올린 행이, 중앙에 남은 이름이 같은 등록 때문에 거부되거나 그 등록을 고쳤다).
 *     이 이름의 서버가 배포한 것 말고도 있으면(같은 법인의 다른 등록 · 다른 법인의 행이면 그 법인의 등록) 이름만 맞는 행은 어느 서버의 것인지 모른다 — 배포 행의 것으로 보지 않는다. 미귀속 스캔은 여럿이어도 세지 않는다.
 *     다른 법인의 행이 배포한 서버의 등록(그 서버를 중앙에 다시 등록한 것 · 남은 쪽)을 가져가면 그 서버를 옮기는 행일 수 있다(`mixed`).
 *     태그를 적지 않은 행이 배포한 자리(iDRAC 접속처 · OS 주소)를 적었으면 배포 행의 태그를 적은 것으로 본다(`depSure`). 배포 행의 서버인 것을 알면 OS 쪽은 배포한 그것이다 — 중앙의 같은 이름 OS 등록은 고치지 않는다. 적은 칸이 서로 다른 장비를 가리키면 고르지 않는다(엇갈리는 등록을 `others` 로 함께 답한다) — 적은 태그가 배포한 장비와 다른데 그
 *     태그 · 주소에 다른 등록이 있거나(`swap`), OS 만 배포한 서버인데 적은 iDRAC 자리에 다른 태그의 장비가 등록돼 있다(`read`). 부르는 쪽은 그런 행의 빈칸을 배포 행의 값으로 채우지 않는다 — 채우면 엇갈림이 가려져 받아들여진다.
 * 볼 수 없는 등록(범위 계정)은 없는 것과 같은 꼴로 다루고 `hidden` 만 세운다(적용이 막는다).
 */
import { deviceTagOf } from '../commonTag.js';
import { spotOf } from '../../idrac/hostForm.js';

const t = (v) => String(v ?? '').trim();
const lc = (v) => t(v).toLowerCase();
const push = (m, k, v) => { if (!k) return; const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const corpOf = (e) => t(e?.vcenterId);
const tagOf = (e) => deviceTagOf(e?.serviceTag);
const portOf = (e) => Number(e?.port) || 22;
/** 접속처(hostForm.spotOf)의 포트 — 기본 포트(http 80 · https 443)는 ''. 같은 주소의 등록끼리만 견준다. */
export const portOfSpot = (spot) => /:(\d+)$/.exec(spot)?.[1] || '';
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
  // 접속처마다의 등록 — 그 주소를 볼 때 그 주소의 것만 읽는다(등록부 전부의 URL 을 읽지 않는다 · 67회차 R67L-1 ⑤)
  const spots = new Map();
  const spotList = (ik, port) => { let m = spots.get(ik); if (!m) { m = new Map(); spots.set(ik, m); for (const e of hostI.get(ik) || []) push(m, portOfSpot(spotOf(e.host)) || '-', e); } return m.get(port || '-') || []; };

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
  /** 같은 주소의 항목들에서 하나 — 이름이 같은 것(같은 법인 먼저 · 다른 법인 것은 하나뿐이고 다른 장비라는 근거가 없을 때만) › 같은 법인의 것 가운데 하나(among — 없으면 마지막). */
  const movable = (e, sameBox) => !inFile(lc(e.name), corpOf(e)) && sameBox(e);
  const atAddr = (list, vc, names, sameBox, among = (at) => at.at(-1)) => {
    if (!list) return null;
    const named = list.filter((e) => names.includes(lc(e.name)) && !unseen(e, vc));
    return named.find((e) => corpOf(e) === vc) || named.find((e) => near(corpOf(e), vc)) || (named.length === 1 && movable(named[0], sameBox) ? named[0] : null) || among(list.filter((e) => near(corpOf(e), vc))) || null;
  };
  const sameSpot = (a, b) => !!t(a.host) && idracKeyOf(a.host) === idracKeyOf(b.host) && portOfSpot(spotOf(a.host)) === portOfSpot(spotOf(b.host));
  const tagsOf = (list) => new Set(list.map(tagOf).filter(Boolean)).size;
  /** 이 등록들이 모두 한 접속처에 있고 태그가 어긋나지 않는가 = 한 장비를 여러 번 등록했다(규칙 9). */
  const oneSpot = (list) => list.length > 0 && tagsOf(list) < 2 && list.every((e) => sameSpot(e, list[0]));
  const bare = (e) => !!t(e.host) && idracKeyOf(e.name) === idracKeyOf(e.host);   // 이름 없이(주소로) 등록된 스캔 — 아직 누구의 것도 아니다
  /** iDRAC 등록 둘이 한 장비인가 — 태그가 같거나, (태그가 어긋나지 않고) 같은 네트워크에서 접속처가 같다. */
  const sameIdrac = (a, b) => (tagOf(a) && tagOf(b) ? tagOf(a) === tagOf(b) : (isEdge || corpOf(a) === corpOf(b)) && sameSpot(a, b));
  /** 이 등록들이 모두 한 장비의 것인가(첫 항목에서 이어지는 것을 모은다 · 서로 다른 태그가 섞여 있으면 아니다). */
  const oneBox = (list) => { if (tagsOf(list) > 1) return false; const got = [list[0]]; let rest = list.slice(1); for (let i = 0; i < got.length && rest.length; i += 1) { const left = []; for (const x of rest) (sameIdrac(got[i], x) ? got : left).push(x); rest = left; } return !rest.length; };
  const NO_DEP = Object.freeze({ nm: '', tag: '', held: false, i: null, o: null, ri: [], ro: [], ci: false, co: false });
  /** 지금 보는 행의 이름으로 배포한 서버(규칙 12)를 등록부 항목 꼴로 — of 가 세우고 그 안에서만 쓴다(동기라 한 번에 한 행).
   *   i · o = iDRAC · OS 쪽(그 쪽을 배포하지 않았으면 null) · ri · ro = 중앙에 다시 등록한 같은 장비(고를 때는 배포 행 하나로 본다) · ci · co = 같은 법인 · 같은 이름의 다른 중앙 등록이 있는가 */
  let dep = NO_DEP;
  const depOf = (name, x) => {
    if (!x) return NO_DEP;
    const nm = lc(name); const corp = t(x.corp); const mk = (o) => ({ id: '', name: t(x.name) || t(name), vcenterId: corp, dep: true, ...o });
    const i = t(x.idracHost) ? mk({ serviceTag: t(x.serviceTag), host: t(x.idracHost) }) : null; const o = t(x.osHost) ? mk({ host: t(x.osHost), port: Number(x.osPort) || 22 }) : null;
    const li = (nameI.get(nm) || []).filter((e) => corpOf(e) === corp); const lo = (nameO.get(nm) || []).filter((e) => corpOf(e) === corp);
    const ri = i ? li.filter((e) => sameIdrac(i, e)) : []; const ro = o ? lo.filter((e) => hostKeyOf(e.host) === hostKeyOf(o.host) && portOf(e) === portOf(o)) : [];
    if (i && !tagOf(i) && tagsOf(ri) === 1) i.serviceTag = ri.find(tagOf).serviceTag;   // 배포 행에 태그를 적지 않았어도 중앙에 다시 등록한 같은 장비가 안다
    return { nm, tag: deviceTagOf(x.serviceTag) || tagOf(i), held: x.held === true, i, o, ri, ro, ci: !!corp && li.length > ri.length, co: lo.length > ro.length };
  };
  /** 등록 목록 l 에서 배포 행 뒤에 세운 것(redo)을 빼고, 배포 행(d)이 그 자리의 것(on)이면 맨 앞에 놓는다. */
  const lay = (l, d, redo, on) => { const rest = redo.length ? l.filter((e) => !redo.includes(e)) : l; return d && on ? [d, ...rest] : rest; };
  const namedI = (n) => { const l = nameI.get(n) || []; return n === dep.nm ? lay(l, dep.i, dep.ri, true) : l; };
  const namedO = (n) => { const l = nameO.get(n) || []; return n === dep.nm ? lay(l, dep.o, dep.ro, true) : l; };
  const sole = (e) => ({ e, many: false, tier: [e] });
  /** 미귀속 OS 등록(o)의 짝 후보 l — 법인의 등록이 있으면 그것만(호스트명만 같은 스캔이 가리지 않게). */
  const owned = (l, o) => { const own = corpOf(o) ? [] : l.filter(corpOf); return own.length ? own : l; };
  /** 이름과 법인으로 잇는 짝 — OS 등록의 iDRAC(mateI) · iDRAC 등록의 OS(mateO). 중앙 등록끼리 먼저 짝이고, 중앙에 짝이 없을 때만 한쪽을 배포한 서버의 남은 쪽이다(규칙 12). */
  const mateI = (o, strong) => {
    if (o.dep) {   // 배포한 OS 쪽 — 태그가 같은 등록 › (중앙에 이 이름의 OS 등록이 따로 없으면) 태그가 어긋나지 않는 것
      if (dep.i) return sole(dep.i); const l = nameI.get(dep.nm) || []; const box = l.filter((e) => dep.tag && tagOf(e) === dep.tag);
      return inCorp(owned(box.length ? box : dep.co ? [] : l.filter((e) => !(dep.tag && tagOf(e))), o), corpOf(o), strong);
    }
    if (dep.i && !dep.o && !dep.ci && lc(o.name) === dep.nm && corpOf(o) === corpOf(dep.i)) return sole(dep.i);
    const l = lc(o.name) === dep.nm ? lay(nameI.get(dep.nm) || [], null, dep.ri, false) : nameI.get(lc(o.name)) || [];
    return inCorp(owned(l, o), corpOf(o), strong);
  };
  /** 짝(iDRAC)이 엣지에 있는 OS 등록 — 이 행의 태그(없으면 iDRAC 주소)와 같으면 이 서버라 짝이 아니다(반증: iDRAC 만 엣지로 옮긴 서버의 OS 주소를 적은 다른 서버가 그 등록을 가져갔다). */
  const mateX = (o, tg, ik, port) => { const e = inCorp(nameX.get(lc(o.name)), corpOf(o)).e; return e && !(tg && tagOf(e) ? tagOf(e) === tg : ik && idracKeyOf(e.host) === ik && portOfSpot(spotOf(e.host)) === port) ? e : null; };
  const mateO = (i, vc, strong) => {
    const corp = corpOf(i) || vc;   // 미귀속 iDRAC 은 이 행의 법인에서(규칙 10)
    if (i.dep) return dep.o ? sole(dep.o) : dep.ci ? NONE : inCorp(nameO.get(dep.nm), corp, strong);
    if (dep.o && !dep.i && lc(i.name) === dep.nm && corp === corpOf(dep.o) && (dep.tag && tagOf(i) ? tagOf(i) === dep.tag : !dep.co)) return sole(dep.o);
    return inCorp(lc(i.name) === dep.nm ? lay(nameO.get(dep.nm) || [], null, dep.ro, false) : nameO.get(lc(i.name)), corp, strong);
  };
  /** 이름만으로는 어느 iDRAC 의 것인지 모르는 OS 등록인가(규칙 7). own = 주소로 확인한 이 서버의 OS 등록. */
  const loose = (o, own) => { if (!o || o === own) return false; const m = mateI(o); return m.many && !oneBox(m.tier); };
  /** 그 등록의 접속처에 있는 등록들(접속처마다 배열 하나 — 같은 배열이면 같은 접속처다). */
  const listAt = (e) => (t(e.host) ? spotList(idracKeyOf(e.host), portOfSpot(spotOf(e.host))) : []);

  /**
   * 행 하나의 답.
   * @param {{name:string, vc:string, tag:string, ik:string, spot?:string, oh:string, port:(number|null), own?:object|null}} q  own = 이 이름의 배포 행(배포에서 뺐으면 보관 — held) { name, corp, serviceTag, idracHost(저장되는 꼴), osHost, osPort, held } · not = 보지 않을 스캔 등록(이름만 같은 배포 행의 장비를 스캔이 다시 등록한 것) · ik = iDRAC 주소 키 · spot = 그 접속처(hostForm.spotOf) · oh = OS 주소 키('' = 그 쪽을 쓰지 않는 행) · port = 적은 포트(null = 빈칸 · 읽을 수 없는 값은 NaN 그대로 — 저장 규칙이 거부한다)
   * @returns {object} exIdr · exOs = 이 행이 고칠 등록(없으면 null) · sIdr · sOs = 근거의 세기 · others = 함께 맞았는데 다른 등록([{part, e, mate}]) · box = 그 주소에 이미 있는 다른 서버([{part, e}]) ·
   *   mate = OS 주소로 찾은 항목의 짝(iDRAC) · osPrev = 이 서버의 앞 OS 등록 · unsure = 이름이 같지만 어느 iDRAC 의 것인지 몰라 건드리지 않는 OS 등록(규칙 7) · osPort · osNow · osHere · many = 가려내지 못한 쪽('' 이면 없음 · 'pair' = OS 등록은 하나인데 그 이름의 iDRAC 이 여럿 — 규칙 7) · viaMate = 짝으로만 이은 OS · spare = 고치지 않고 두는 이 서버의 스캔 등록(옮겨 갈 자리나 앞 자리) · hidden ·
   *   own = 이 이름의 배포 행이 이 행의 서버인가('' 배포 행 없음 · 'mine' 이 서버(엇갈리는 등록이 있으면 others 에) · 'taken' 이름만 같은 다른 서버 — 나머지 답은 배포 행이 없을 때의 것이다 · 그런데 그 서버의 등록을 고치면 mixed) · hit = { idrac, os } 고른 것(배포 행이면 dep: true — exIdr · exOs 에는 중앙 등록만 싣는다)
   */
  const of = ({ name, vc, tag, ik = '', spot = '', oh = '', port = null, own = null, not = null }) => {
    const nm = lc(name); const typed = deviceTagOf(tag);
    let hidden = false;
    const vis = (e) => { if (!e) return null; if (hiddenEntry(e)) { hidden = true; return null; } return e; };
    // ── 배포 행(규칙 12): depSure = 적은 태그 · OS 주소 · iDRAC 자리가 배포 행의 것이다(이 법인의 그 서버다 — 태그를 적지 않았으면 배포 행의 태그로 본다) · depSwap = 적은 태그가 배포 행의 것과 다르다(장비가 다르다)
    dep = depOf(name, own); const depL = dep.i ? listAt(dep.i) : null; const depSwap = !!typed && !!dep.tag && dep.tag !== typed;
    const iport = portOfSpot(spot); const spotL = ik ? spotList(ik, iport) : []; const onDep = !!ik && !!dep.i && idracKeyOf(dep.i.host) === ik && portOfSpot(spotOf(dep.i.host)) === iport; const at0 = lay(spotL, dep.i, dep.ri, onDep);
    const readDep = () => { const l = spotL.filter((e) => tagOf(e) && near(corpOf(e), vc)); return !!dep.tag && l.length > 0 && l.every((e) => tagOf(e) === dep.tag); };   // 이 행의 자리에 등록된 장비가 배포한 그 장비다
    const onOs = !!dep.o && !!oh && hostKeyOf(dep.o.host) === oh && (port === null || port === portOf(dep.o));
    const depSure = !!own && t(own.corp) === vc && ((!!typed && dep.tag === typed) || onOs || (!typed && (onDep || readDep())));
    const reg = (e, redo) => (e?.dep ? (corpOf(e) && redo.length ? redo.at(-1) : null) : e);   // 배포 행이 답이면 고칠 중앙 등록은 다시 등록한 같은 장비뿐이다(미귀속이었던 서버의 보관이면 없다 — 그것은 스캔이 만든 등록이다)
    if (depSure && (ik || oh) && (!ik || onDep) && (!oh || onOs) && (!typed || typed === dep.tag)) {   // 적은 칸이 모두 배포 행과 같다 — 배포 행 그대로다(중앙에 무엇이 있든 고르지 않는다)
      const s = dep.tag ? TAG : NAME;
      return { exIdr: reg(dep.i, dep.ri), exOs: reg(dep.o, dep.ro), hit: { idrac: dep.i, os: dep.o }, own: 'mine', spare: null, sIdr: s, sOs: s, others: [], box: [], mate: null, osPrev: null, unsure: null, osPort: dep.o ? portOf(dep.o) : 22, osNow: oh ? dep.o : null, osHere: [], hidden, many: '', viaMate: false };
    }
    const tg = typed || (depSure ? dep.tag : ''); const otherTag = (e) => !!tg && !!tagOf(e) && tagOf(e) !== tg;
    // ── iDRAC
    /** 배포한 서버를 스캔이 다시 등록한 미귀속 항목인가(l = 그 접속처의 목록) — 태그가 배포 행의 것이거나, 접속처가 같고 태그가 어긋나지 않는다. 이 행의 접속처에서 읽었는데 이 행이 다른 태그를 적었으면 남겨 둔다(그 자리에 다른 장비가 있다는 근거다). */
    const ofDep = (e, l) => !!dep.i && !e.dep && (dep.tag && tagOf(e) ? dep.tag === tagOf(e) && !(depSwap && l === spotL) : l === depL);
    /** 그 iDRAC 등록이 태그 want(모르면 '')의 장비일 수 있는가 — 그 접속처의 등록들이 아는 태그가 어긋나지 않는다. */
    const fits = (e, want) => !want || ![e, ...listAt(e)].some((x) => tagOf(x) && tagOf(x) !== want && near(corpOf(x), vc));
    const tag0 = lay((tg && tagI.get(tg)) || [], dep.i, dep.ri, !!tg && dep.tag === tg);
    // 배포 행의 서버인 것을 알면 그 법인의 같은 이름은 배포 행 하나다(OS 만 배포했으면 그 짝일 수 있는 중앙 등록)
    const name0 = !depSure ? namedI(nm) : dep.i ? [dep.i] : dep.co ? [] : (nameI.get(nm) || []).filter((e) => fits(e, dep.tag || tg));
    const boxes = new Set(vc ? [tag0.some(corpOf) ? tg : '', ...name0.filter((e) => corpOf(e) === vc && !otherTag(e)).map(tagOf)].filter(Boolean) : []);   // 이 서버의 등록이 이미 있는 장비(태그)
    /** 이 iDRAC 등록과 짝인 OS 등록이 있는가(has) · 그것이 이 행의 OS 주소에 있는가(mine). 같은 이름끼리는 한 번만 센다. */
    const pairs = new Map();
    const pairOf = (e) => { const k = e.dep ? '' : `${corpOf(e) || vc}|${lc(e.name)}`; let p = pairs.get(k); if (!p) { const m = mateO(e, vc); p = { has: m.tier.length > 0, mine: !!oh && (m.e ? [m.e] : m.tier).some((o) => hostKeyOf(o.host) === oh) }; pairs.set(k, p); } return p; };
    /** 그 접속처(l)에 있는 이 서버의 등록(이 법인의 것 · 태그가 어긋나지 않고 이름이나 OS 주소가 이 행과 맞는다)들의 태그(모르면 ''). */
    const kept = new Map(); const keptAt = (l) => { let k = kept.get(l); if (!k) { k = new Set(l.filter((x) => corpOf(x) === vc && !otherTag(x) && (lc(x.name) === nm || pairOf(x).mine)).map(tagOf)); kept.set(l, k); } return k; };
    /** 이 접속처에 이름이 같은 이 법인의 등록이 있다(태그가 어긋나지 않는다) — 적은 태그는 그 서버의 것이다(태그를 채우는 행). */
    const fills = !!tg && at0.some((e) => corpOf(e) === vc && lc(e.name) === nm && !otherTag(e));
    const again = (e, l0 = null) => {   // 규칙 11
      if (corpOf(e) || !vc) return false; if (boxes.has(tagOf(e)) || not?.has(e) || (fills && tagOf(e) === tg && (lc(e.name) === nm || bare(e)))) return true;
      const l = l0 || listAt(e); if (ofDep(e, l)) return true; if (otherTag(e)) return false;
      const k = keptAt(l); return k.size > 0 && (!tagOf(e) || k.has('') || k.has(tagOf(e)));
    };
    const here = at0.filter((e) => !again(e, spotL)); const byTag = tag0.filter((e) => !again(e));
    /** 근거가 같은 등록들 가운데 하나 — 이 법인의 것 › 배포 행 › OS 등록과 짝인 것 › 이름을 붙인 것 › 나중 것. 한 장비를 두 번 등록했어도 한 번 등록했을 때와 같은 것을 고친다. */
    const top = (list) => { let best = null; let r = -1; for (const e of list) { const k = (corpOf(e) === vc ? 8 : 0) + (e.dep ? 4 : 0) + (pairOf(e).has ? 2 : 0) + (bare(e) ? 0 : 1); if (k >= r) { best = e; r = k; } } return best; };
    const idle = (e) => !e.dep && bare(e) && !pairOf(e).has;
    /** 이 접속처의 (같은 법인) 등록들 가운데 이 행의 것 하나(규칙 9 — 이름이 같은 것은 부르는 쪽이 먼저 본다). 태그가 서로 다른 장비의 등록이 섞여 있고 이 행의 것이라는 근거가 없으면 아직 누구의 것도 아닌 스캔만 고친다. 그것도 없으면 어느 서버인지 모른다(split). */
    let split = null;
    const atSpot = (at) => {
      const mine = at.filter((e) => !otherTag(e)); const known = top(mine.filter((e) => pairOf(e).mine)) || top(mine.filter((e) => tg && tagOf(e) === tg)); if (known) return known;
      if (mine.length === at.length && (tg || tagsOf(at) < 2)) return top(mine);
      const free = mine.filter(idle); if (free.length && tagsOf(free) < 2) return free.at(-1);
      split = at.filter((e) => (tg ? otherTag(e) : tagOf(e))); return split.at(-1);
    };
    /** 이 행의 태그를 가진 등록이 여럿일 때 — 이름 › OS 주소 › 접속처까지 맞는 것 · 모두 한 접속처의 것이면(한 장비를 두 번 등록했다) 그중 하나. 그 밖에는 태그만으로 고르지 않는다. */
    const ofTag = (list) => { const at = list.filter((e) => near(corpOf(e), vc)); const named = at.filter((e) => lc(e.name) === nm); return top(named.filter((e) => here.includes(e))) || top(named) || top(at.filter((e) => pairOf(e).mine)) || top(at.filter((e) => here.includes(e))) || (oneSpot(at) ? top(at) : null); };
    const old = !tag0.length && tg && ik ? idI.get(t(tag)) : null;   // id 가 이 태그인데 항목에 태그가 적혀 있지 않은 옛 등록(R70M-2)
    let tagE = vis(byTag.length > 1 ? ofTag(byTag) : byTag[0] || (old && !t(old.serviceTag) ? old : null));
    if (tagE && !ik && !depSwap && depL?.includes(tagE) && near(corpOf(tagE), vc) && near(corpOf(tagE), corpOf(dep.i))) tagE = dep.i;   // iDRAC 주소를 적지 않은 행 — 적은 태그의 등록이 배포 행의 자리에 있으면(다른 이름으로 다시 등록했다) 배포한 그 장비다
    const osThere = oh ? lay(portsO.get(oh) || [], dep.o, dep.ro, !!dep.o && hostKeyOf(dep.o.host) === oh) : [];
    const ownOs = osThere.some((e) => lc(e.name) === nm && corpOf(e) === vc);   // 이 법인의 이 이름이 이 행의 OS 주소에 있다
    /** 다른 법인의 iDRAC 등록 e 가 이 행의 서버일 수 있는가 — 태그가 어긋나지 않는다. 이 법인의 서버가 이름과 OS 주소로 확인됐는데 그 등록에 OS 짝이 따로 있으면, 이름과 사설 주소가 같은 다른 서버다 */
    const farI = (e) => !otherTag(e) && !(ownOs && mateO(e, vc).tier.length);
    const hostE1 = ik ? vis(atAddr(here, vc, [nm], farI, atSpot)) : null;
    const sure = !!vc && ((!!tagE && corpOf(tagE) === vc) || (!!tg && dep.tag === tg && t(own.corp) === vc));   // 태그로 이 법인의 서버임을 안다 — 이름과 사설 주소가 같은 다른 법인의 등록은 다른 서버다(규칙 2)
    const hostE0 = hostE1 && sure && !near(corpOf(hostE1), vc) && tagOf(hostE1) !== tg ? null : hostE1;
    const byAddr = (e) => (!near(corpOf(e), vc) ? MOVE : lc(e.name) === nm ? NAME : ADDR);
    const box = [];
    if (hostE0 && split?.includes(hostE0)) { for (const e of split) if (!hiddenEntry(e)) box.push({ part: 'idrac', e }); }   // 주소는 같은데 이름과 태그가 둘 다 다르다 = 그 주소에 앞서 있던 다른 장비(태그를 적지 않은 행이면 태그가 서로 다른 장비들)
    else if (hostE0 && otherTag(hostE0) && lc(hostE0.name) !== nm) box.push({ part: 'idrac', e: hostE0 });   // 다른 법인에서 옮기는 것
    let hostE = box.length ? null : hostE0;
    if (tagE && hostE && tagE !== hostE && here.includes(tagE) && near(corpOf(tagE), vc) && near(corpOf(hostE), vc)) { if (lc(tagE.name) === nm && !(lc(hostE.name) === nm && corpOf(hostE) === vc && corpOf(tagE) !== vc)) hostE = tagE; else tagE = hostE; }   // 한 접속처에 두 번 등록된 이 장비(규칙 9) — 이름이 이 행의 것인 쪽(둘 다면 이 법인의 것 — 스캔이 같은 이름으로 다시 등록해 두었다)
    let nI = inCorp(name0.filter((e) => !again(e) && !(vc && !corpOf(e) && !fits(e, tg) && !at0.includes(e))), vc, [tagE, hostE].filter(Boolean));   // 태그도 접속처도 다른 미귀속 등록은 호스트명만 같은 다른 장비다(규칙 11)
    if (nI.many && oneSpot(nI.tier) && !nI.tier.some(otherTag)) nI = { ...nI, e: top(nI.tier), many: false };   // 이름까지 같은 두 번 등록(규칙 9)
    const nameE = vis(nI.e);
    if (nI.many && !tagE && hostE && !idle(hostE)) hostE = null;   // 이 이름의 등록이 여럿인데 이 접속처에는 다른 이름의 서버가 있다 — 이름을 바꾸는 행인지 모른다(하나였으면 겹침으로 거부한다 · 규칙 4). 태그가 이 행의 서버를 가리키면 안다 — 그 주소의 서버는 다른 서버다(겹침)
    const nameOnly = !!nameE && nameE !== hostE && otherTag(nameE);
    // 이름과 IP 가 맞는 등록이 다른 포트에 있고 이 포트에는 아직 누구의 것도 아닌 스캔만(호스트명이 이 행의 이름이어도) 있다 = 포트를 옮긴 자리를 스캔이 먼저 등록했다(NAT). 태그가 어긋나지 않으면 이름이 맞는 등록을 고치고, 스캔 등록은 그대로 두고 말한다(spare).
    //   IP 까지 다르면 이름만으로는 모른다 — 이름을 맞바꾼 다른 서버의 등록일 수 있어 묻는다(무작위 비교: 넓게 받으면 남의 등록을 고치는 행이 는다)
    let spare = null;
    if (nameE && !nameOnly && hostE && hostE !== nameE && idracKeyOf(nameE.host) === ik && (idle(hostE) || (!hostE.dep && !corpOf(hostE) && lc(hostE.name) === nm)) && !(tagOf(nameE) && tagOf(hostE) && tagOf(nameE) !== tagOf(hostE))) { spare = hostE; if (tagE === hostE) tagE = null; const rest = here.filter((e) => e !== spare && !idle(e)); hostE = rest.length ? vis(atAddr(rest, vc, [nm], farI)) : null; }
    let candI = strongest([[tagE, TAG], [nameE, nameOnly ? WEAK : NAME], [hostE, hostE && byAddr(hostE)]]);
    // ── OS(포트를 적지 않았으면 이 서버의 지금 포트)
    let exIdr = candI[0]?.[0] || null;
    const names = [nm, lc(exIdr?.name)].filter(Boolean);
    /** x 가 등록 e 와 같은 자리를 스캔이 다시 등록한 미귀속 항목인가(태그가 어긋나지 않는다) — 같은 장비다. */
    const redone = (e, x) => !corpOf(x) && !x.dep && sameSpot(e, x) && !(tagOf(e) && tagOf(x) && tagOf(e) !== tagOf(x));
    const said = !!exIdr && (!!corpOf(exIdr) || !!ik || !!tagE);   // 이 행의 iDRAC 등록을 안다 — 주소도 태그도 적지 않은 행이 호스트명만 같은 스캔을 만난 것은 아니다
    const ours = !!tg && (sure || (!!exIdr && corpOf(exIdr) === vc && !otherTag(exIdr)));   // 태그를 적은 행의 iDRAC 이 이 법인의 등록이다 — 이름과 사설 주소가 같은 다른 법인의 등록은 다른 서버다(규칙 2)
    /** 다른 법인의 OS 등록 e 가 이 행의 서버일 수 있는가(법인을 옮기는 행) — 태그가 어긋나지 않고, 그 법인에 iDRAC 까지 등록된 서버면 그 iDRAC 이 이 행의 것이다(한쪽만 떼어 오면 그 서버가 갈라진다) */
    const boxO = (e, strong) => {
      if (ours) return false; if (e.dep) return !depSwap;
      if (lc(e.name) !== nm && !(exIdr && corpOf(exIdr) === corpOf(e))) return false;   // 이름까지 바꾸는 행 — iDRAC 이 그 법인의 것일 때만(스캔의 호스트명 · 이 법인의 앞 이름은 그 법인의 이름이 아니다)
      const m = mateI(e, strong); if (otherTag(m.e)) return false; if (!m.tier.length || !corpOf(m.tier[0])) return true;   // iDRAC 을 등록하지 않은 서버(호스트명만 같은 스캔은 세지 않는다)
      return said ? !!m.e && (m.e === exIdr || redone(m.e, exIdr)) : !ik || (!!m.e && !nI.many);   // 이 행의 iDRAC 등록을 모르면(새 주소) 그 짝이 주소를 옮기는 것이다
    };
    const osHere = oh && port === null ? osThere.filter((e) => !hiddenEntry(e) && (near(corpOf(e), vc) || movable(e, boxO))) : [];
    const osNow = names.map((n) => osHere.find((e) => lc(e.name) === n && near(corpOf(e), vc)) || osHere.find((e) => lc(e.name) === n)).find(Boolean) || null;
    const osPort = port !== null ? port : (osNow ? portOf(osNow) : 22);
    const osAt = oh ? vis(atAddr(lay(hostO.get(`${oh}:${osPort}`) || [], dep.o, dep.ro, osThere[0] === dep.o && portOf(dep.o) === osPort), vc, names, (e) => boxO(e, [exIdr]))) : null;
    // 법인을 옮기는 행: 다른 법인의 같은 이름 · 같은 OS 주소(포트는 이 행이 바꿀 수 있다) 하나 — 그 짝(iDRAC)도 이 서버다
    const far = oh && !(osAt && near(corpOf(osAt), vc)) && !ownOs ? osThere.filter((e) => lc(e.name) === nm && !near(corpOf(e), vc) && !hiddenEntry(e)) : [];   // 이 법인의 OS 등록이 그 주소에 있으면 옮기는 행이 아니다(77회차 — 자기 서버의 맞는 행이 이름 · 사설 주소가 같은 다른 법인의 등록과 엇갈린다고 거부됐다)
    const osMoved = osAt && !near(corpOf(osAt), vc) ? osAt : far.length === 1 && movable(far[0], (e) => boxO(e, [exIdr])) ? vis(far[0]) : null;
    if (osMoved && (exIdr || !nI.many)) {   // 그 짝도 이 서버다 — 스캔이 그 자리를 다시 등록해 두었으면 스캔 등록은 그대로 두고 말한다(규칙 11)
      const m = mateI(osMoved).e;
      if (m && (!exIdr || (m !== exIdr && corpOf(m) && (!said || redone(m, exIdr)))) && vis(m)) { if (exIdr && said) spare = exIdr; candI = [[m, MOVE], ...candI.filter(([e]) => e !== exIdr && e !== m)]; exIdr = m; }
    }
    // 71회차 R71L-3: OS 주소로 찾은 항목의 짝이 이 행의 서버가 아니면 다른 서버다 — iDRAC 도 태그도 적지 않은 행은 모르므로 이름을 바꾸는 것으로 보고 말한다(renames · pair-left).
    //   72회차 R72S-3: 볼 수 없는 짝은 **겹칠 때만** 막는다
    let mate = null; let osOwn = osAt;
    if (osAt && !names.includes(lc(osAt.name))) {
      const m = mateI(osAt); const x = corpOf(m.tier[0]) ? null : mateX(osAt, tg, ik, iport); const m0 = x || m.e || m.tier[0];   // 짝 — 법인의 중앙 등록 › 엣지에 있는 것 › 미귀속 스캔
      const known = tg || tagOf(exIdr); const twice = !x && m.tier.some((e) => at0.includes(e) && near(corpOf(e), vc) && !(known && tagOf(e) && tagOf(e) !== known));   // 짝이 이 행의 접속처에 있다 — 두 번 등록된 이 장비의 다른 이름이다(규칙 9)
      const clash = m0 && !twice && (ik || exIdr || !fits(m0, tg));
      mate = m0 && (clash ? vis(m0) : hiddenEntry(m0) ? null : m0);
      if (mate && clash) { box.push({ part: 'os', e: osAt }); osOwn = null; }
    }
    const sureO = depSure ? dep.o : null;   // 이 행의 서버가 배포 행인 것을 안다 — 배포한 OS 쪽은 그것이다
    const pv0 = sureO ? sole(sureO) : exIdr ? mateO(exIdr, vc, [osOwn]) : NONE;
    const pv = !sureO && (loose(pv0.e, osOwn) || (vc && exIdr && !corpOf(exIdr))) ? NONE : pv0;   // 어느 iDRAC 의 것인지 모른다(규칙 7) · 스캔의 호스트명으로만 이었다(규칙 10)
    const prev0 = pv.e && !(canUse && !canUse(pv.e, 'os', { name, tag })) ? pv.e : null;   // 엣지: 손으로 둔 항목은 건드리지 않는다(F8)
    const osPrev = prev0 && (oh ? vis(prev0) : hiddenEntry(prev0) ? null : prev0);
    const nO = inCorp(sureO ? [sureO] : exIdr && exIdr === dep.i && !dep.o && dep.ci ? [] : namedO(nm), vc, [osOwn, osPrev].filter(Boolean));   // 배포 행이 답이고 중앙에 이름이 같은 다른 iDRAC 이 있으면, 그 이름의 OS 등록은 그 서버의 것이다(규칙 12)
    const nameEo0 = vis(nO.e); const lost = !sureO && exIdr && (ik || tagE) && loose(nameEo0, osOwn) ? nameEo0 : null; const nameEo = lost ? null : nameEo0;   // 이름은 맞지만 어느 iDRAC 의 것인지 모른다(규칙 7 — iDRAC 을 말한 행만)
    const sMate = exIdr ? candI.find(([e]) => e === exIdr)[1] : 0;
    const candO = strongest([[oh ? osPrev : null, sMate], [nameEo, (nameOnly || (depSwap && nameEo === dep.o)) && nameEo !== osOwn ? WEAK : NAME], [osOwn, osOwn && byAddr(osOwn)], [nameEo || osOwn ? null : osMoved, MOVE]]);
    const exOs = candO[0]?.[0] || null;
    const others = sureO && !ik ? [] : [...new Set(candI.map(([e]) => e))].filter((e) => e !== exIdr).map((e) => ({ part: 'idrac', e }));
    for (const e of new Set(candO.map(([x]) => x))) if (e !== exOs) others.push({ part: 'os', e, mate: e === osPrev && e !== osOwn && e !== nameEo });
    if (lost && exOs) others.push({ part: 'os', e: lost, mate: false });
    if (!spare && exIdr && !at0.includes(exIdr)) spare = [...tag0, ...listAt(exIdr), ...at0].filter((e) => again(e)).at(-1) || null;   // 주소를 옮기는 행 — 스캔이 이 서버를 따로 등록한 것이 옮겨 갈 자리(없으면 앞 자리)에 남는다
    // ── 배포 행이 이 행의 서버인가(규칙 6 · 12)
    let whose = '';
    if (own) {
      const isDep = (e) => !!e && e.dep === true; const found = [tagE, hostE, osOwn, osMoved]; const all = [exIdr, exOs, ...others.map((o) => o.e)]; const lose = others.some((o) => isDep(o.e));
      const rest = [dep.i && !dep.o ? mateO(dep.i, vc) : NONE, dep.o && !dep.i ? mateI(dep.o) : NONE]; const twins = (m) => m.many && !oneBox(m.tier);   // 배포하지 않은 쪽 — 중앙에 남은 이 서버의 등록(한 장비를 두 번 등록했으면 둘 다)
      const left = rest.flatMap((m) => (twins(m) ? [] : m.many ? m.tier : [m.e]));
      // 이 이름의 서버가 배포한 것 말고도 있는가 — 배포 행의 법인에서는 그 등록(다시 등록한 같은 장비 · 남은 쪽은 빼고), 다른 법인의 행이면 그 법인의 등록
      const dc = t(own.corp); const two = !!vc && !!dc && (vc === dc ? (dep.i && dep.ci) || (dep.o && dep.co) || rest.some((m) => twins(m) && corpOf(m.tier[0])) || (!dep.i && (nameI.get(nm) || []).some((e) => corpOf(e) === dc && !fits(e, dep.tag))) : [nameI, nameO].some((m) => (m.get(nm) || []).some((e) => corpOf(e) === vc)));
      // 이름 말고도 태그나 주소가 배포 행과 맞는다(그 자리의 등록이 배포 행의 태그를 가졌어도 그 장비다 — 이 행이 태그를 적었으면 사람이 등록한 것만). 다른 법인에 이 이름의 서버가 따로 있으면 사설 주소가 같은 것은 근거가 아니다
      const proof = (!!tg && dep.tag === tg) || (!(two && vc !== dc) && (found.some((e) => isDep(e) || (!!e && !!dep.tag && tagOf(e) === dep.tag && (!tg || !!corpOf(e)))) || (!!dep.i && again(dep.i))));
      const rival = all.filter((e) => e && !isDep(e) && corpOf(e) && found.includes(e) && !left.includes(e));   // 태그나 주소가 가리키는 다른 등록
      // swap = 적은 태그가 배포한 장비와 다르고 그 태그 · 주소가 가리키는 등록이 있다(새 장비가 이름을 이어받은 것은 가리키는 등록이 없을 때뿐) · read = OS 만 배포한 서버인데 이 행의 iDRAC 자리에 등록된 장비의 태그가 다르다(어느 쪽이 옛것인지 모른다)
      const swap = depSwap && found.some((e) => e && corpOf(e)); const read = !proof && !tg && !dep.i && !!dep.tag && !!tagOf(hostE) && tagOf(hostE) !== dep.tag;
      // 되돌아갈 보관은 새 장비가 이어받는 이름이 아니다(태그가 다르다) — 이어받게 두면 엣지가 반영할 때 앞 서버의 등록 · 비밀번호가 지워진다
      if (!proof && (two || swap || rival.some((e) => lc(e.name) === nm) || (lose && rival.length > 0) || (dep.held && depSwap) || !all.some(isDep))) {
        const mineI = [...(dep.tag ? tagI.get(dep.tag) || [] : []), ...(depL || [])].filter((e) => ofDep(e, listAt(e)));
        const d = dep; const r = of({ name, vc, tag, ik, spot, oh, port, not: new Set(mineI) });   // 다시 부르면 dep 이 비워진다 — 배포 행은 d 로 본다
        // 다른 법인의 행이 고칠 등록이 배포한 그 서버의 것인가(mixed — 그 서버를 옮기는 행일 수 있다: 중앙 행은 엣지가 놓은 뒤에) — 그 법인의 것(다시 등록한 것 · 남은 쪽 · 태그를 적지 않은 행이면 그 자리의 같은 이름)이거나,
        //   미귀속인데 태그(OS 는 자리)가 배포 행의 것이다(이 행이 다른 태그를 적었으면 아니다). 이 행이 고치는 쪽만 본다
        const atD = (e) => !!d.o && lc(e.name) === nm && hostKeyOf(e.host) === hostKeyOf(d.o.host) && portOf(e) === portOf(d.o);
        const kin = (e, os) => !!e && (corpOf(e) === dc ? (os ? d.ro : d.ri).includes(e) || rest.some((m) => m.tier.includes(e)) || (!os && !tg && lc(e.name) === nm && !!depL?.includes(e))
          : !corpOf(e) && !depSwap && (os ? atD(e) : !!d.tag && tagOf(e) === d.tag));
        return { ...r, own: 'taken', mixed: !!vc && !!dc && vc !== dc && ((!!ik && kin(r.exIdr, false)) || (!!oh && kin(r.exOs, true))) };
      }
      whose = 'mine';
      if (!lose && (read || (depSwap && rival.length > 0))) { const part = read || rival[0] === tagE || rival[0] === hostE ? 'idrac' : 'os'; if (!isDep(part === 'idrac' ? exIdr : exOs)) others.push({ part, e: part === 'idrac' ? dep.i || dep.o : dep.o || dep.i }); }   // 엇갈리는 두 등록을 함께 말한다
    }
    return { exIdr: reg(exIdr, dep.ri), exOs: reg(exOs, dep.ro), hit: { idrac: exIdr, os: exOs }, own: whose, spare, sIdr: candI[0]?.[1] || 0, sOs: candO[0]?.[1] || 0, others, box, mate, osPrev: reg(osPrev, []), unsure: pv0.e && !pv0.e.dep && pv === NONE && pv0.e !== exOs && !hiddenEntry(pv0.e) ? pv0.e : null, osPort, osNow, osHere, hidden,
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

  return { of, claim, claimName, takenBy, near,
    idracAt: (k, spot) => spotList(k, portOfSpot(spot)), osAt: (k) => hostO.get(k) || [], named: (n) => [...(nameI.get(lc(n)) || []), ...(nameO.get(lc(n)) || [])] };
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
