/**
 * pwrotate/storeEntry.js — 바꾸는 대상이 등록부의 **어느 항목**인가(순수 — 파일도 비밀도 다루지 않는다).
 *   저장 갱신(credsync.js)과 공통 계정 서버의 줄(splitShared.js)이 함께 쓴다. credsync 안에 두던 판은 두 파일이 서로를 import 했다.
 */
import { otherUnit, tagKey } from '../bmusage/commonTag.js';
import { idracAddr, normHost } from './seats.js';
export { idracAddr, normHost };   // 주소의 정규화와 iDRAC 등록값의 풀이는 seats.js 하나다 — 대상 목록 · 저장 갱신 · 정책 준수 현황이 같은 답을 낸다

const lc = (v) => String(v ?? '').trim().toLowerCase();

/** 이 대상의 **등록 번호**(`bm:<id>` · `idrac:<id>` · `vm:<id>`) — 대상 번호(key)는 원장의 기록 번호라 등록 번호와 다를 수 있다(등록 줄이 다른 서버를 가리키게 되면 새 기록을 받는다 · records.js). 등록부에서 찾을 때는 언제나 이것으로. 머리말은 둘이 같다. */
export const regOf = (row) => String(row?.reg || row?.key || '');
/** 어디서 실행하는지 **아는** 실행 위치(모르면 '') — 'none'(할 곳 없음) · 'conflict'(담당이 엇갈림) · 'unverified'(확인되지 않은 엣지)는 글자가 같아도 같은 곳이라는 뜻이 아니다. */
const NOWHERE = new Set(['none', 'conflict', 'unverified']); export const knownExec = (e) => (e && !NOWHERE.has(e) ? e : '');
/** 주소 비교용 — 스킴 · 경로 · 포트를 떼고 normHost. 대괄호 없는 IPv6 은 포트를 가르지 않는다. */
export function hostKey(v) {
  let h = lc(v).slice(0, 300);
  if (h.startsWith('https://')) h = h.slice(8); else if (h.startsWith('http://')) h = h.slice(7);
  const sl = h.indexOf('/'); if (sl >= 0) h = h.slice(0, sl);
  const c = h.lastIndexOf(':'); const br = h.startsWith('[') ? h.indexOf(']') : -1;
  return normHost(c < 0 || (br > 0 ? c !== br + 1 : c !== h.indexOf(':')) ? h : h.slice(0, c));
}

/** 등록 번호로 찾은 항목이 이 대상이 로그인한 곳인가 — 회차를 만든 뒤 주소를 다른 장비로 고쳤으면 그 항목의 비밀번호는 다른 장비의 것이다(재현 — 옛 장비의 값으로 덮었다). 주소를 모르는 옛 호출은 그대로. */
export function sameAddr(prefix, row, sv) {
  if (!row?.host || !sv) return true;
  if (prefix === 'idrac') { const a = idracAddr(sv.host); const b = idracAddr(row.host); return !!a && !!b && a.addr === b.addr && a.port === b.port; }
  if (hostKey(sv.host) !== hostKey(row.host)) return false;
  return row.channel !== 'ssh' || (Number(sv.port) || 22) === (Number(row.port) || 22);
}

/**
 * 대상 → **같은 서버**의 등록 항목 전부. main = 대상 번호가 가리키는 항목(중앙의 bm: — 주소가 바뀌었을 수 있다) · rest = 로그인한 주소에 등록된 나머지(법인 엣지는 번호가 달라 모두 여기다) ·
 *   unsure(항목) = 같은 서버인지 확실하지 않은 까닭(없으면 '' — unsureOf) · far(항목) = 법인 묶음이 다르게 적혀 있다. 까닭이 'copy' 여도 따로 답한다: 까닭 하나로만 물으면 주소까지 겹친 다른 법인의 서버를 ‘나눌 서버’ 로 셌다(6차 재현 — 옛 공통 비밀번호가 그 서버에 묶였다).
 *  · SSH 는 포트까지 같아야 같은 서버다(NAT · 포트 포워딩 — 재현) · WinRM 은 등록부의 port 가 SSH 포트라 주소와 Windows 만 · VM 은 주소와 OS 만(포트를 모른다), vCenter 가 양쪽에 적혀 있고 다르면 다른 서버다(법인마다 사설 대역이 겹친다).
 *  · 중앙은 이 포탈이 직접 붙는 항목만(agent 없음 · 실행 위치 local). · 통로를 모르는 대상(칸이 없는 옛 묶음)은 항목이 여럿이면 고르지 않는다(ambiguous — 포트가 다른 서버일 수 있다).
 * @param {{dcOf?:(vcenterId:string)=>string, dcKnown?:(datacenterId:string)=>boolean, vcKnown?:(vcenterId:string)=>boolean|null, vcSame?:(a:string, b:string)=>''|'same'|'maybe'}} [site] vCenter 가 속한 법인 · 지금 있는 법인인가(중앙만 안다) · 지금 있는 vCenter 인가(null = 못 읽음) · 두 번호가 같은 vCenter 인가 — targets.js siteOf
 */
export function bmFinder(list, match = 'key', site = {}) {
  const byId = new Map(); const byHost = new Map();
  for (const x of list) { if (match === 'key') byId.set(`bm:${x.id}`, x); const h = hostKey(x.host); if (h) { if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push(x); } }
  return (row) => {
    const main = byId.get(regOf(row)) || null; const here = match === 'host' || String(row?.exec || 'local') === 'local';
    const near = byHost.get(hostKey(row?.host)) || []; const rest = here ? near.filter((x) => x !== main && !(match === 'key' && String(x.agent || '').trim()) && sameServer(row, x, site)) : [];
    const unsure = (x) => unsureOf(row, x, main, near, site); const far = (x) => String(row?.key || '').startsWith('vm:') && corpRel(row, x, site) === 'maybe';
    return rest.length > 1 && row.channel !== 'ssh' && row.channel !== 'winrm' && !String(row.key).startsWith('vm:') ? { main, rest: [], unsure, far, code: 'ambiguous' } : { main, rest, unsure, far };
  };
}
const osOf = (v) => (lc(v) === 'windows' ? 'windows' : 'linux'); const portOf = (x) => Number(x?.port) || 22;
/**
 * 두 줄의 법인 — 'same' · 'other'(사설 대역이 겹친 다른 서버다) · 'maybe'(다르게 적혀 있지만 확실하지 않다) · ''(한쪽이라도 모른다).
 *  · **‘다르다’ 고 단정하는 것은 vCenter 가 양쪽에 적혀 있을 때뿐이다.** 법인 묶음(datacenterId)은 사람이 적은 글자라 vCenter 를 다른 법인으로 옮기면 낡는다 — 그것으로 단정하던 판은 같은 서버의 항목에 줄도 두지 않고 말도 하지 않아,
 *    옛 공통 비밀번호가 나가 공통 계정 전체가 멈췄다(재현). 그렇다고 보지 않으면 폴란드라고 적은 항목을 본사 VM 이 덮는다(재현 — 스토리지 화면의 등록은 vCenter 없이 datacenterId 만 적는다). 그래서 답이 하나 더 있다.
 *  · 지금 법인 목록에 없는 datacenterId(지운 법인)는 모름이다. 목록을 못 읽었을 때도 같다(dcKnown 이 모두 아니라고 한다).
 *  · **지운 vCenter 번호도 모름이다**(vcKnown) — vCenter 를 지워도 항목의 글자는 정리되지 않는다. 그 글자로 ‘다른 서버’ 라고 단정하던 판은 vCenter 를 다른 번호로 다시 등록한 뒤 같은 서버의 항목에 적지도 말하지도 않아 공통 계정 전체가 멈췄다(재현).
 *    지운 vCenter 에 남은 법인 배정은 ‘다르게 적혀 있다’ 의 근거로만 쓴다 — ‘같다’ 로 치면 철수한 곳의 서버에 적힌 하나뿐인 비밀번호를 덮는다. vCenter 등록부를 못 읽었으면(null) 글자가 달라도 단정하지 않는다('maybe' — 덮지 않고 말한다).
 *  · **같은 vCenter 를 두 번호로 등록했으면 같은 법인이다**(vcSame — 대상 목록이 두 줄을 한 서버로 볼 때와 같은 판정, targets.js vcGroups). 보는 곳이 다른데 주소 글자만 같으면 확실하지 않다('maybe').
 */
export function corpRel(a, b, { dcOf = null, dcKnown = null, vcKnown = null, vcSame = null } = {}) {
  const va = String(a?.vcenterId || ''); const vb = String(b?.vcenterId || ''); if (va && va === vb) return 'same';
  const twice = va && vb && vcSame ? vcSame(va, vb) : ''; if (twice) return twice;
  const has = (v) => (v ? (vcKnown ? vcKnown(v) : true) : false); const ha = has(va); const hb = has(vb); if (va && vb && ha !== false && hb !== false) return ha && hb ? 'other' : 'maybe';
  const dcs = (x, v) => [lc(x?.datacenterId), v && dcOf ? lc(dcOf(v)) : ''].filter((d) => d && (!dcKnown || dcKnown(d))); const met = (l, r) => (l.length && r.length ? l.some((d) => r.includes(d)) : null);
  const now = met(dcs(a, ha === false ? '' : va), dcs(b, hb === false ? '' : vb)); return now !== null ? (now ? 'same' : 'maybe') : met(dcs(a, va), dcs(b, vb)) === false ? 'maybe' : '';
}
export const otherCorp = (a, b, site) => corpRel(a, b, site) === 'other';
/** 같은 주소의 등록 항목이 이 대상과 같은 서버일 수 있는가(실행 위치는 보지 않는다 — bmFinder 와 splitShared.elsewhereUse 가 저마다 가른다). */
export function sameServer(row, x, site = {}) {
  if (String(row.key || '').startsWith('vm:')) return osOf(x.os) === osOf(row.family) && !otherCorp(row, x, site);
  if (row.channel === 'winrm') return osOf(x.os) === 'windows';
  // 포트를 모르는 SSH 대상은 고르지 않는다(반증 v3.94-4)
  return row.channel !== 'ssh' || (Number(row.port) > 0 && portOf(x) === Number(row.port));
}
/**
 * 주소는 같은데 **같은 서버인지 확실하지 않은** 까닭 — '' 확실하다 · 'copy' 같은 주소를 쓰는 켜진 VM 이 둘 이상이다 · 'dc' 법인 묶음이 다르게 적혀 있다 · 'port' SSH 포트로 갈라진 다른 서버일 수 있다 · 'corp' 법인을 모른다. 저장(credsync) · 다시 저장과 판정(unsaved) · 시작 전 안내(splitShared)가 모두 이 답 하나를 쓴다.
 *  · 'copy' — 고정 IP 를 그대로 가진 복제본(복원 점검 · 격리망)이다. 옛 비밀번호까지 같아 ‘바꾸기 전 값과 같다’ 가 증거가 되지 못한다 — 이 항목의 값은 자기 비밀번호도 바꾸지 않는다(복제본의 새 비밀번호가 운영 서버의 저장 값을 덮었다 · 재현).
 *    어느 VM 과 겹쳤는가(`sameIp` — targets.js sameIpIndex)에 따라 항목에 적힌 것으로 가릴 수 있다: 다른 vCenter 의 VM 과만 겹치면('any') 항목의 vCenter 로, 그 상대가 모두 **다른 법인**이면('dc') 항목의 법인 묶음으로도. '?' = 겹쳤는지 모른다(oldRefs.js — 언제나 막는다).
 *    법인 묶음으로만 가렸으면 까닭은 'corp' 다(값이 바꾸기 전의 값일 때만 적는다) — 그 글자는 vCenter 를 옮기면 낡는다: 확실하다고 보던 판은 **다른 VM** 의 하나뿐인 저장 비밀번호를 덮었고, 사람이 되돌려도 재검증이 도로 덮었다(재현).
 *    법인 엣지는 vCenter 의 법인을 모르므로 'dc' 도 항목의 vCenter 로만 가린다.
 *  · 'dc' — 같은 서버의 낡은 글자일 수도, 정말 다른 법인의 서버일 수도 있다(corpRel). 줄은 두고(두지 않으면 같은 서버일 때 공통 계정 전체가 멈춘다) 값은 언제나 그대로 둔다. **포트보다 먼저 본다** — 'port' 는 바꾸기 전 값과 같은 자기 비밀번호를 덮으므로,
 *    뒤에 두면 22 가 아닌 포트로 등록한 다른 법인 서버의 비밀번호를 덮는다.
 *  · 'port' — 통로가 포트를 모른다(VM 게스트 · WinRM). 그 주소의 등록 항목이 포트로 갈라져 있거나 항목의 포트가 22 가 아니면 이 서버가 다른 서버로 넘기는 포트일 수 있다. 법인이 같으면 확실하다고 보던 판은
 *    다른 서버의 하나뿐인 저장 비밀번호를 새 값으로 덮었고, 사람이 되돌려도 주기 재검증이 도로 덮었다(재현). 그 항목의 **자기 비밀번호**는 바꾸기 전에 통한 값과 같을 때만 덮고, **공통 비밀번호**는 줄만 두고 값은 바꾸지 않는다
 *    (여러 서버가 쓰는 값이라 같다는 것이 증거가 아니다 · 줄도 두지 않으면 정말 같은 서버일 때 공통 계정 전체가 멈춘다).
 *    WinRM 대상은 등록부에 적힌 SSH 포트(`sshPort`)를 함께 싣는다 — 법인 엣지는 대상 번호로 자기 항목을 찾지 못해, SSH 포트가 22 가 아닌 Windows 서버의 하나뿐인 항목에 새 값을 적지 않았다(재현).
 *  · 같은 포트로 두 번 등록한 것은 같은 서버다(같은 sshd — 마운트를 나눠 등록하는 경우). 다른 vCenter 의 항목은 포트가 갈라졌다는 증거로 세지 않는다.
 */
function unsureOf(row, x, main, near, site) {
  const isVm = String(row?.key || '').startsWith('vm:'); if (x === main || !(isVm || row?.channel === 'winrm')) return '';
  const corp = isVm ? corpRel(row, x, site) : 'same'; const over = isVm ? row.sameIp : '';
  if (over && (over === 'vc' || over === '?' || (over === 'dc' ? corp !== 'same' : String(x.vcenterId || '') !== String(row.vcenterId || '')))) return 'copy';
  if (corp === 'maybe') return 'dc';
  const p = portOf(x); const known = !isVm && (p === Number(row.port) || p === Number(row.sshPort) || (near.includes(main) && portOf(main) === p));   // 로그인한 바로 그 포트거나, 번호가 가리키는(대상이 실어 온) 항목과 포트까지 같다
  if (!known && (p !== 22 || near.some((y) => portOf(y) !== p && !otherCorp(row, y, site)))) return 'port';
  return corp !== 'same' || (over === 'dc' && String(x.vcenterId || '') !== String(row.vcenterId || '')) ? 'corp' : '';
}
/** 새 비밀번호를 일부러 적지 않는 까닭인가 — 'copy' · 'dc' 는 언제나, 'port' 는 그 항목의 값이 공통 비밀번호일 때(common). */
export const holdsBack = (why, common) => why === 'copy' || why === 'dc' || (why === 'port' && common === true);
/** 회차 대상에 굳힌 재료(`op_targets.ref`)의 겹침 표지 — 칸이 **없으면** 이 칸을 모르던 판(3.129 까지)이 만든 회차다: 겹치지 않는다는 답('')이 아니라 모름('?')이다. 실행과 저장 판정이 모두 이 함수로 읽는다(채우는 곳은 oldRefs.js). */
export const sameIpOf = (key, ref) => ref?.sameIp ?? (String(key || '').startsWith('vm:') ? '?' : undefined);
/** 겹침 글자의 세기 — 뒤의 것일수록 적을 수 있는 항목이 적다(unsureOf). */
const IP_RANK = Object.freeze(['', 'dc', 'any', '?', 'vc']);
/**
 * 회차를 만들 때 굳힌 겹침 표지(`ref`)와 **지금 목록**의 답(`now` — targets.movedVms)을 합친다(순수) — 저장 · 저장 판정 · 시작 전 안내 · 엣지 묶음이 모두 이 답 하나를 쓴다.
 *  · 주소를 옮겼거나 지금 주소를 모르면 지금의 답이다 · 옮기지 않았으면(`now.still`) 둘 가운데 **많이 막는 쪽**이다: 만든 뒤에 켠 복제본을 보지 않던 판은 복제본의 새 비밀번호로 운영 서버의 저장 값을 덮었고(6차 재현 — 배포판에도),
 *    지금의 답으로만 정하면 그 사이 꺼진 복제본의 겹침이 사라진다.
 * @returns {{sameIp:string|undefined, late:boolean}} late = 지금 목록으로 낸 답이라 **뒤에 바뀔 수 있다** — 적지 않고 둔 자리를 ‘끝난 일’ 로 굳히지 않는다(unsaved.js seenBefore · judge)
 */
export function sameIpNow(key, ref, now = null) {
  const then = sameIpOf(key, ref); if (!now) return { sameIp: then, late: then === '?' };
  if (!now.still) return { sameIp: now.sameIp, late: !!now.sameIp };
  return IP_RANK.indexOf(now.sameIp) > IP_RANK.indexOf(then) ? { sameIp: now.sameIp, late: true } : { sameIp: then, late: then === '?' };
}
const tagOf = (x) => tagKey(x?.serviceTag);
/**
 * 주소와 포트가 같은 두 iDRAC 줄이 **같은 장비인가**(순수) — 대상 목록(중복으로 뺄지) · 저장 갱신 · 재검증이 모두 이 답 하나를 쓴다. 두 벌이던 판은 목록에서 ‘그 줄 쪽에서 바꾼다’ 고 뺀 줄에 저장하지 않았고(옛 비밀번호로 거부),
 *   법인이 양쪽에 적혀 있을 때만 가르던 저장은 같은 사설 주소를 쓰는 **다른 법인** iDRAC 의 저장 비밀번호를 덮었다(둘 다 재현). 바꾸기 전 값과 같다는 것은 증거가 아니다 — iDRAC 은 공통 비밀번호가 흔하다.
 *   'same'  서비스 태그가 같다(법인 칸이 달라도) · 태그로 못 가리면 실행 위치가 같다(한 망에서 한 주소는 한 장비다) 또는 법인이 같다
 *   'clash' 실행 위치까지 같은데 태그나 법인이 서로 다르게 적혀 있다 — 두 번 바꾸지는 않지만(목록에서는 하나) 새 값도 적지 않는다
 *   'other' 실행 위치가 다르고 태그나 vCenter 가 다르다 — 사설 대역이 겹친 다른 장비다 · 'unsure' 가릴 재료가 없다 · 법인 묶음만 다르다(corpRel 'maybe' — 옮긴 vCenter 의 옛 글자일 수 있다. ‘다른 장비’ 로 보던 판은 말이 없었다). 새 값을 적지 않고 말한다
 *   ‘실행 위치가 같을 때만’ 으로 줄이지 말 것 — 온보딩이 만든 줄(vCenter 적힘 → 엣지)과 스캔이 만든 줄(법인 묶음만 적힘 → 중앙)은 같은 장비인데 실행 위치가 다르게 나온다(재현).
 *   **법인 엣지는 법인 칸을 보지 않는다**(site.host) — 엣지는 한 망이라 한 주소가 한 장비이고, 그 칸은 사람이 적은 글자다. 보던 판은 줄마다 vCenter 가 다르게 적힌 한 장비의 줄을 모두 옛 값으로 남겼다(재현). 태그가 서로 다를 때만 clash 다.
 * @param {{exec?:string, serviceTag?:string, vcenterId?:string, datacenterId?:string}} a @param {object} b @param {{host?:boolean, execOf?:(vcenterId:string)=>string, dcOf?:(vcenterId:string)=>string, dcKnown?:(datacenterId:string)=>boolean, vcKnown?:(vcenterId:string)=>boolean|null}} [site] targets.js siteOf
 */
export function bmcRel(a, b, site = {}) {
  const execOf = site.execOf || (() => 'local'); const ta = tagOf(a); const tb = tagOf(b); if (ta && ta === tb) return 'same';
  const ea = knownExec(a.exec ?? execOf(String(a.vcenterId || ''))); const eb = knownExec(b.exec ?? execOf(String(b.vcenterId || '')));
  const corp = site.host ? '' : corpRel(a, b, site); const apart = !!(ta && tb) || corp === 'other';
  if (ea && ea === eb) return apart || corp === 'maybe' ? 'clash' : 'same';
  return apart ? 'other' : corp === 'same' ? 'same' : 'unsure';
}
/**
 * 대상 → iDRAC 등록부에서 **같은 장비**의 항목(순수) — bmFinder 와 같은 꼴. 이름을 붙여 등록한 줄과 예전 스캔이 만든 줄(번호 = 주소)이 함께 있으면 한 줄만 새 값이 되고, 나머지는 옛 공통 비밀번호로 수집하다 거부됐다(재현).
 *   rest = 같은 장비(새 값을 적는다) · clash · unsure = 주소는 같지만 새 값을 적지 않는 줄(위 bmcRel — 부르는 쪽이 말한다). 서로 다른 태그 · 법인이 적힌 줄이 둘 이상이고 대상으로 가릴 수 없으면 모두 clash 다. **다른 장비**의 줄과도 같다고 나오는 줄도 clash 다 — 두 장비를 함께 바꾸면 나중에 끝난 쪽의 값이 남는다(재현). 태그가 이 장비와 같은 줄은 그대로 rest 다.
 *   이름(DNS)으로 등록한 줄은 이름 칸에 적힌 주소의 줄과 **서비스 태그까지 같을 때만** 잇는다(namedIps — idrac/registry.js namedHostIps). 주소로 등록한 줄끼리는 태그가 같아도 잇지 않는다(주소가 바뀐 옛 줄일 수 있다).
 *   대상 줄에 적힌 서비스 태그(row.unit — 회차를 만들 때 그 장비가 스스로 말한 것)와 지금 장비가 말하는 태그(unitOf — idrac/registry.js provenTag)가 다른 main 은 그 자리에 들어온 다른 장비의 줄이다 — 그 줄로 다른 줄을 찾지 않는다(찾으면 앞 장비의 값을 새 장비의 줄에 적는다).
 *   평문(http://)으로 적힌 줄과 다른 주소로 읽힐 수 있는 IP 표기(seats.js ambiguousHost)의 줄에는 새 비밀번호를 적지 않는다(대상에서도 뺀다 — 다음 수집이 평문으로 보내거나 다른 장비로 간다). 대상 번호의 항목이 그 사이 없어졌거나 다른 주소로 고쳐졌으면 대상 행의 법인 · 실행 위치로 견준다.
 */
export function bmcFinder(list, match = 'key', { namedIps = () => null, unitOf = () => '', ...where } = {}) {
  const site = { execOf: () => 'local', ...where, host: match === 'host' }; const { execOf } = site; const byId = new Map(); const byAddr = new Map(); const at = new Map(); const spot = (v) => { const a = idracAddr(v); return a && !a.plain && !a.bad ? `${a.addr}\n${a.port}` : ''; };
  const put = (k, x) => { const l = byAddr.get(k); if (l) l.push(x); else byAddr.set(k, [x]); };
  for (const x of list) {
    if (match === 'key') byId.set(`idrac:${x.id}`, x);
    const k = x.type === 'ome' ? '' : spot(x.host); if (!k) continue;
    const ks = new Set([k, ...(namedIps(x) || []).map((ip) => `${normHost(ip)}\n443`)]); at.set(x, { k, ks }); for (const y of ks) put(y, x);
  }
  return (row) => {
    const main = byId.get(regOf(row)) || null; const here = row?.host ? spot(row.host) : ''; const exec = match === 'host' ? execOf('') : row?.exec || (main ? execOf(String(main.vcenterId || '')) : 'local');
    const own = main && at.get(main)?.k === here && !otherUnit(row?.unit, unitOf(main)) ? main : null; const me = own ? { serviceTag: main.serviceTag || row?.unit, vcenterId: main.vcenterId, datacenterId: main.datacenterId, exec } : { serviceTag: row?.unit, vcenterId: row?.vcenterId, exec };
    const rest = []; const clash = []; const unsure = []; const other = []; const mine = tagOf(me);
    for (const x of byAddr.get(here) || []) if (x !== main && at.get(x).k === here) { const r = bmcRel(me, x, site); (r === 'same' ? rest : r === 'clash' ? clash : r === 'unsure' ? unsure : other).push(x); }
    const split = rest.filter((x) => !(mine && tagOf(x) === mine) && (rest.some((y) => y !== x && ['clash', 'other'].includes(bmcRel(x, y, site))) || other.some((y) => bmcRel(x, y, site) === 'same'))); if (split.length) { for (const x of split) { rest.splice(rest.indexOf(x), 1); clash.push(x); } }
    const seen = new Set([main, ...rest, ...clash, ...unsure]);
    for (const from of [own, ...rest]) { const t = tagOf(from); if (t) for (const k of at.get(from).ks) for (const y of byAddr.get(k) || []) if (!seen.has(y) && tagOf(y) === t) { seen.add(y); rest.push(y); } }
    return { main, rest, clash, unsure };
  };
}
export const bmKey = (key) => key.startsWith('bm:') || key.startsWith('x:') || key.startsWith('vm:');
