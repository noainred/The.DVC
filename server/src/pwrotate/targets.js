/**
 * pwrotate/targets.js — 대상 목록(순수 조립 + 얇은 수집).
 *
 *  · VM 은 vCenter 인벤토리(store)에서, 물리 Linux 는 베어메탈 스토리지 등록부(bmstor) + 사람이 넣은 추가 대상에서, iDRAC 은 iDRAC 등록부에서, ESXi 는 호스트 인벤토리에서.
 *  · **모르는 것은 모른다고 둔다**: 게스트 OS 를 못 읽은 VM 은 '종류 모름'(통로 없음) — Linux 로 넘겨짚지 않는다. 사람이 종류를 지정(marks)하면 그 값을 쓴다.
 *  · 물리 Windows 는 WinRM 통로다(v3.93 — HTTPS · NTLM. 포트는 설정값). 주소가 없으면 '통로 없음'.
 *  · AD 가입 여부: 목록에서 **찾은 서버**는 가입이다(덜 읽은 목록이어도 — v3.141 H11). **못 찾은 서버**를 '미가입' 이라고 하는 것은 그 법인의 목록을 끝까지 읽었을 때만(`adListWhole`)이고, 아니면 '모름'.
 *  · 실행 위치(local | edge:<이름>)는 그 법인 vCenter 의 담당(vmclone/dispatch.js execTargets)과 같다 — 법인 서버는 법인 엣지가 바꾼다(사람이 넣은 추가 대상도 — v3.141 H13).
 *  · 줄마다 `key` = **기록 번호** · `reg` = 등록 번호(records.js — 등록 줄이 다른 서버를 가리키게 되면 새 기록 번호를 받는다: 앞 서버의 원장이 새 서버에 붙지 않는다).
 *  · 목록에서 **말없이 빠지는 서버**(자료가 없는 법인 · 등록되지 않은 물리 서버 · 엣지만 아는 iDRAC)는 `gaps` 로 알린다(v3.141 H7~H9 — 목록에 없으면 이 기능은 그 서버를 바꾸지 않는다).
 */
import { osFamilyOf } from './classify.js';
import { loadSettings } from './settings.js';
import { createYielder } from '../util/timeSlice.js';
import { vmPathOf } from '../svctree/build.js';
import { isSystemVm } from '../veeam/backupStatus.js';
import { unreadVcenterReasons } from '../metrics/unreadVcenters.js';
import { recordIds, loadRecs, samePlace, sameServer, execKey, spotOfRow } from './records.js';
import { oldVmsLeft, fillOldVms } from './oldRecs.js';
import { normHost, ambiguousHost, idracAddr, seatOfReg, vcAddrOf } from './seats.js';
import { bmcFinder, bmcRel } from './storeEntry.js';
export { normHost, ambiguousHost, idracAddr, seatOfReg };   // 주소의 표기 · 접속처는 seats.js 가 만든다(저장소를 여는 쪽 · 저장 갱신 · 정책 준수 현황도 같은 글자를 쓴다)

/** 물리 Windows 서버의 WinRM 포트(설정값 — 못 읽으면 기본 5986). */
const winrmPortOf = () => { try { return Number(loadSettings().winrmPort) || 5986; } catch { return 5986; } };

export const OS_KINDS = Object.freeze(['vm-linux', 'vm-windows', 'bm-linux', 'bm-windows']);
export const KIND_LABEL = Object.freeze({
  'vm-linux': 'VM · Linux', 'vm-windows': 'VM · Windows', 'vm-unknown': 'VM · 종류 모름',
  'bm-linux': '물리 · Linux', 'bm-windows': '물리 · Windows', 'bm-unknown': '물리 · 종류 모름', esxi: 'ESXi 호스트', idrac: 'iDRAC',
});
const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const lc = (v) => s(v).toLowerCase();
const shortName = (v) => lc(v).split('.')[0];
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** 스냅샷이 말하는 vCenter 들(번호 → 수집 상태 · 고유 번호 · 그 목록을 **받아 온 주소**). 받아 온 주소를 모르면(엣지가 올린 것 등) from 은 빈 글자다. */
const vcStateOf = (snap) => new Map((snap.vcenters || []).filter((v) => v && v.id != null).map((v) => [String(v.id), { status: v.status, stale: v.stale === true, uuid: s(v.instanceUuid, 64), from: s(snap.collectedFrom?.get(String(v.id))) }]));
/**
 * VM · ESXi 의 접속처를 만드는 함수 — 그 vCenter 의 신원(고유 번호 · 주소)과 VM 의 고유 번호. 주소는 **목록을 받아 온 곳**이다: 등록 주소를 다른 vCenter 로 고친 직후의 목록은 아직 앞 vCenter 의 것이라,
 *  등록 주소를 적으면 '앞 vCenter 의 고유 번호 + 새 vCenter 의 주소' 인 기록이 생긴다(v3.141 재현 — 그 뒤 한쪽의 비밀번호가 다른 쪽의 같은 번호 VM 으로 갔다).
 * @param {(id:string) => ({uuid?:string, from?:string}|undefined)} stateOf `vcStateOf` 의 한 칸
 */
function vcSeatsOf(vcenters, stateOf) {
  const at = new Map(vcenters.map((v) => { const st = stateOf(String(v.id)); return [String(v.id), { vcUuid: lc(st?.uuid), vcAddr: vcAddrOf(st?.from || v.host) }]; }));
  return (id, iu = '') => { const vmUuid = lc(iu); return { host: '', vcUuid: '', vcAddr: '', ...at.get(String(id)), vmUuid, spot: vmUuid ? `v\n${vmUuid}` : '' }; };
}
/** 지금의 vCenter 접속처 두 가지 — list = 목록에 있는 VM 의 것(위) · go = **지금 접속하면 닿는 곳**의 것(등록 주소. 그 주소에서 받아 온 목록이 아직 없으면 고유 번호는 모른다). */
function vcSeatsNow(D, { vcenters, demo }) {
  const st = vcStateOf(snapNow(D, demo)); const host = new Map(vcenters.map((v) => [String(v.id), v.host]));
  return { list: vcSeatsOf(vcenters, (id) => st.get(id)), go: vcSeatsOf(vcenters, (id) => { const x = st.get(id); return x?.from && vcAddrOf(x.from) !== vcAddrOf(host.get(id)) ? {} : { uuid: x?.uuid }; }) };
}
/**
 * 등록 항목의 **기록 번호**를 대상 목록 없이 정하는 함수 — 저장 계정 갱신이 '이 항목의 서버가 검증됐는가' 를 원장에 물을 때 쓴다(credsync.js). 규칙은 대상 목록과 같다(`records.recordIds`).
 *  맞는 기록이 없으면 원장에 없는 번호가 나온다(검증된 적 없음). 등록부를 못 읽으면 던진다.
 * @returns {Promise<(reg:string, item:object) => string>} item = 등록부 · 인벤토리의 그 항목
 */
export async function recordFinder(db, kind) {
  const D = await regDeps(); const recs = await loadRecs(db, kind); const corps = corpsNow(D); const find = recordIds(recs, () => new Set()); const vmSeat = kind === 'os' ? vcSeatsNow(D, corps).list : () => ({}); const place = regPlaces(corps.execMap);
  return (reg, item) => { const pre = preOf(reg); return find(reg, pre === 'vm:' ? vmSeat(item?.vcenterId, item?.instanceUuid) : place(pre, { host: item?.host, agent: item?.agent, corp: item?.vcenterId ?? item?.corp }).seat).key; };
}
/** 등록부(서버 · iDRAC)의 한 줄이 **지금** 어느 법인의 · 어디서 실행하는 줄인가 — 저장 계정의 자리를 회차가 다룬 서버의 것과 견줄 때 쓴다(credsync.js). 법인 등록부를 못 읽으면 던진다. @returns {Promise<(pre:'bm:'|'idrac:', item:object) => {corp:string, place:string}>} */
export async function placeFinder() {
  const place = regPlaces(corpsNow(await regDeps()).execMap);
  return (pre, item) => spotOfRow(place(pre, { host: item?.host, agent: item?.agent, corp: item?.vcenterId }));
}

/* ── 같은 서버의 두 줄(v3.118 — 사용자 결정 "둘다 변경시도를 하고, 변경되었으면 이미 변경 되었다고 메모" · 4차: 짝 값은 쓰지 않고 메모만) ─────────────
 * VM 게스트 통로의 대상과 서버 등록부(SSH · WinRM) 대상이 **같은 서버**일 수 있다. 판정은 여기 둘뿐이고 묻는 것이 다르다(v3.141 반증 D-1 · D-12 에서 갈랐다).
 *  · 잠금(`serverLockKeys` — 실행기) = **같은 서버일 수 있는가.** 틀려도 순서만 지키는 것이라 넓게 본다: 주소가 같고 [법인이 같음 · 한쪽이라도 법인을 모름 · 실행 위치가 같음] 가운데 하나.
 *    예전에는 실행 위치를 글자 그대로 견줘, 'VM(법인 엣지)' 줄과 '등록부(엣지 이름 빈칸 → 중앙 SSH)' 줄이 같은 순간에 한 서버를 두 번 바꾸고 둘 다 '검증됨' 으로 남았다(재현).
 *  · 짝(`twinIndex` — 메모 '다른 통로에서 이미 변경됨') = **같은 서버라고 말할 수 있는가.** 서로가 유일한 상대일 때만이고, 법인을 모르면 실행 위치가 같을 때만이다. 셋 이상이 얽히면 말하지 않는다.
 *  **이름만 같은 것은 같은 서버로 보지 않는다**(DNS 조회 없음 — 주소가 글자 그대로 같을 때만).
 */
const TWIN_CHANNELS = new Set(['guest', 'ssh', 'winrm']);
/** 두 실행 위치가 같은가(순수) — 회차에 적힌 위치와 `execNow` 의 답을 견줄 때. */
export const sameExec = (a, b) => lc(a) === lc(b);
/** 서버로 로그인하는 통로의 주소(정규화). 다른 통로이거나 주소를 모르면 ''. VM 은 Tools 가 알려 준 IP 만 — 이름 꼴은 주소가 아니다. */
function placeOf(r) {
  if (!TWIN_CHANNELS.has(r?.channel)) return '';
  const h = normHost(r.ip);
  return r.channel === 'guest' && !IPV4.test(h) ? '' : h;
}
/** 법인을 나누는 칸의 수(아래). 여섯 법인이 나란히 돈다(`runner.js GROUP_PARALLEL`) — 우연히 같은 칸이면 그 주소에서만 잠깐 기다린다. */
const LOCK_SLOTS = 8;
const slotOf = (corp) => { let n = 0; for (const c of corp) n = (n * 31 + c.codePointAt(0)) % 9973; return n % LOCK_SLOTS; };
/**
 * 같은 서버일 수 있는 대상끼리 겹치는 잠금 열쇠(순수) — **하나라도 겹치는 두 대상은 동시에 돌리지 않는다.** 해당 없으면 빈 목록.
 *  iDRAC 은 주소 + 포트 하나다(법인 · 실행 위치를 보지 않는다): 같은 장비인지 모르는 두 줄은 저마다 대상이라(`idracRepeats`) 두 엣지가 한 장비를 함께 바꿀 수 있다 — 법인 번호가 서로 다르게 적힌 줄은 아래의 칸이 갈려 겹치지 않았다.
 *  법인을 모르는 줄은 어느 법인의 서버인지 모르므로 같은 주소의 **모든 법인**과 겹쳐야 한다: 법인을 여덟 칸으로 나눠, 아는 줄은 자기 칸 하나를 · 모르는 줄은 여덟 칸을 다 잡는다.
 *  (주소 하나로 잠그면 더 간단하지만, 여러 법인의 VM 이 같은 주소를 보고하면 — 컨테이너 다리 172.17.0.1 — 전 법인이 한 대씩 줄을 선다.)
 * @param {{channel?:string, exec?:string, ip?:string, corp?:string}} r @returns {string[]}
 */
export function serverLockKeys(r) {
  const dev = r?.channel === 'idrac' ? idracAddr(r.ip) : null; if (dev) return [`idrac\n${dev.addr}\n${dev.port}`];
  const at = placeOf(r);
  if (!at) return [];
  const e = execKey(r.exec); const c = s(r.corp, 128);
  const slots = c ? [slotOf(c)] : Array.from({ length: LOCK_SLOTS }, (_, i) => i);
  return [...(e ? [`e:${e}\n${at}`] : []), ...slots.map((i) => `c:${i}\n${at}`)];
}
/**
 * 대상 목록의 짝 찾기(순수 · O(n)) — 종류 · 주소가 같은 대상 가운데 **서로가 유일한 상대**인 VM 하나 + 등록부 하나.
 *  상대 = 법인이 양쪽에 다 있으면 법인이 같은 줄 · 한쪽이라도 모르면 실행 위치가 같은 줄. 다른 법인의 같은 사설 주소는 상대가 아니다(이 짝을 흐리지도 않는다).
 * @param {Array<{key:string, channel:string, exec:string, family:string|null, ip:string, corp?:string, name?:string}>} rows
 * @returns {Map<string, {key:string, name:string, hostName:string}>} key → 짝(짝이 있는 대상만)
 */
export function twinIndex(rows) {
  const at = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r.key !== 'string' || (r.family !== 'linux' && r.family !== 'windows')) continue;
    const h = placeOf(r); if (!h) continue;
    const k = `${r.family}\n${h}`; if (!at.has(k)) at.set(k, []);
    at.get(k).push({ r, e: execKey(r.exec), c: s(r.corp, 128) });
  }
  const out = new Map();
  for (const g of at.values()) {
    if (g.length < 2) continue;
    // 줄마다 나머지를 다 견주지 않는다(같은 주소가 수천 줄이면 제곱이 된다) — 묶음마다 [수, 자리 합]을 세어 두면, 상대가 하나뿐일 때 자리 합이 곧 그 상대의 자리다
    const n = new Map(); const add = (k, i) => { const x = n.get(k); if (x) { x[0] += 1; x[1] += i; } else n.set(k, [1, i]); };
    g.forEach(({ e, c }, i) => { if (c) add(`c:${c}`, i); if (e) add(`e:${e}`, i); if (e && !c) add(`b:${e}`, i); });   // b = 법인을 모르는 줄만
    const peerOf = (i) => {
      const { e, c } = g[i]; let cnt = -1; let sum = -i;   // 자기 자신은 뺀다(첫 묶음에 한 번 들어 있다)
      for (const k of c ? [`c:${c}`, `b:${e}`] : [`e:${e}`]) { const x = n.get(k); if (x) { cnt += x[0]; sum += x[1]; } }
      return cnt === 1 ? sum : -1;
    };
    g.forEach(({ r }, i) => {
      const j = peerOf(i); if (j < 0 || peerOf(j) !== i) return;
      const b = g[j].r; if ((r.channel === 'guest') !== (b.channel === 'guest')) out.set(r.key, { key: b.key, name: s(b.name, 80), hostName: s(b.hostName, 80) });
    });
  }
  return out;
}

/**
 * 통로 · 주소 · 포트가 같은 두 등록부 줄이 **실행 위치가 갈려도** 같은 서버인가(순수 · 규칙 하나 — 목록의 중복 제외와 `views.js` 의 추가 대상 넣기가 같이 쓴다). 줄 = { corp(모르면 '') · agent(적은 엣지 이름 — 없으면 거짓) }.
 *  · 법인이 양쪽에 다 있으면 법인이 같을 때 — 엣지 이름을 한쪽에만 적었어도(v3.141 반증 D-1: 둘 다 대상이면 뒤의 줄은 틀린 로그인을 한다). 법인마다 사설 대역이 겹쳐, 법인이 다르면 다른 서버다.
 *  · 법인을 모르는 줄은 둘 다 엣지 이름을 적지 않았을 때(v3.141 H13). 엣지에서 본 주소와 중앙에서 본 같은 주소는 다른 서버일 수 있다.
 *  · 엣지 이름을 둘 다 적었으면 여기서는 아니다(같은 이름이면 실행 위치가 같다 — 부르는 쪽이 먼저 본다).
 * 빼는 데만 쓴다 — 한 서버를 두 번 바꾸지 않게 넓게 본다. 앞 기록의 값을 잇거나 사람의 지정을 옮기는 일은 틀리면 다른 서버에 값이 가므로 더 좁은 `records.samePlace` 가 정한다.
 */
export const sameUnit = (a, b) => !(a.agent && b.agent) && (a.corp && b.corp ? a.corp === b.corp : !a.agent && !b.agent);

const VC_WAIT_S = 30 * 60;   // 재시작 뒤 vCenter 의 첫 수집을 기다리는 시간(`loadTargets` 의 waiting)
const execOf = (tg) => (!tg ? 'none' : tg.where === 'local' ? 'local' : tg.where === 'edge' ? `edge:${tg.agent}` : tg.where === 'conflict' || tg.where === 'unverified' ? tg.where : 'none');
/** 실행할 곳을 못 정한 사유(정했으면 '') — '통로 없음(전원 · Tools · 주소)' 과 할 일이 다르다(v3.141 H24: 예전에는 한 사유로 뭉뚱그려, 담당 엣지 설정을 고칠 일인지 서버 쪽 일인지 알 수 없었다). */
const execReason = (exec) => (exec === 'conflict' ? 'exec-conflict' : exec === 'unverified' ? 'exec-unverified' : exec === 'none' ? 'exec-none' : '');
/* 대상 하나의 실행 위치 — 식은 이 셋뿐이다. 대상 목록(`composeTargets`)과 지금의 담당(`execNow`)이 같이 쓴다: 두 벌이면 식의 차이가 '담당이 바뀌었다' 로 읽힌다(v3.141 반증 D-4). */
/** VM · ESXi — 그 vCenter 의 담당. */
const execOfVc = (execMap, corp) => execOf(execMap.get(String(corp ?? '')));
/**
 * 물리 서버 — 적어 둔 엣지 이름이 먼저다. 엣지 이름을 적지 않은 **추가 대상**은 그 법인의 담당이 맡는다(v3.141 H13 — 재현: 엣지가 맡은 법인의 서버인데 중앙이 직접 붙었다. 법인마다 사설 대역이 겹쳐,
 *  중앙에서 그 주소로 가면 다른 서버일 수 있다). 담당이 없거나(none) 어긋나면(conflict) 중앙이 대신하지 않는다. 법인도 없으면 중앙. 서버 등록부(bmstor)는 엣지 이름이 비면 중앙이 실제로 수집하는 서버라 중앙이다.
 */
const execOfPhys = (execMap, o, src) => { const agent = s(o.agent, 64); const corp = s(o.corp, 128); return agent ? `edge:${agent}` : src === 'extra' && corp ? execOfVc(execMap, corp) : 'local'; };
/** iDRAC — 그 법인의 담당. 법인을 적지 않았거나 등록부에 없는 법인이면 중앙(중앙 iDRAC 등록부의 장비는 중앙이 수집한다). */
const execOfIdrac = (execMap, d) => { const tg = execMap.get(s(d.vcenterId, 128)); return tg ? execOf(tg) : 'local'; };
/** 번호의 머리말('bm:' · 'vm:' …) · 등록부에서 온 줄의 머리말 셋. */
const preOf = (key) => key.slice(0, key.indexOf(':') + 1); const PHYS = new Set(['bm:', 'x:', 'idrac:']);
/**
 * 등록부 한 줄(물리 서버 · iDRAC)의 실행 위치 · 법인 · 접속처 — 대상 목록 · 기록 번호 찾기 · 지금의 담당이 **같은 것**을 쓴다(한 곳만 다르게 만들면 같은 서버가 다른 서버로 읽힌다).
 *  법인 = 적은 것이 먼저, 물리 서버는 없으면 적은 엣지가 맡은 법인(1:1:1). 한 엣지가 vCenter 여럿이면 넘겨짚지 않는다('').
 * @returns {(pre:string, o:{host?:string, port?:number, family?:string|null, agent?:string, corp?:string}) => {exec:string, corp:string, seat:object}}
 */
function regPlaces(execMap) {
  const agentVc = new Map(); for (const [id, tg] of execMap) if (tg?.where === 'edge' && tg.agent) { const k = lc(tg.agent); agentVc.set(k, agentVc.has(k) ? '' : id); }
  return (pre, o) => {
    const agent = s(o.agent, 64); const corp = s(o.corp, 128) || (pre !== 'idrac:' && agent ? agentVc.get(lc(agent)) || '' : '');
    const exec = pre === 'idrac:' ? execOfIdrac(execMap, { vcenterId: o.corp }) : execOfPhys(execMap, o, pre === 'x:' ? 'extra' : 'bmstor');
    return { exec, corp, seat: { ...seatOfReg(pre, o), ...spotOfRow({ corp, exec }) } };
  };
}

/* ── VM 폴더 길 ───────────────────────────────────────────────────────────── */
/** VM 의 폴더 길('/A/B' · 뿌리 '/' · 모르면 null). `folderPath` 칸이 **없는** 구버전 엣지만 화면용 이름(folder)으로 같은 규칙에 따라 만든다 — 새 수집기의 null 은 '따라가지 못함' 이라 길을 지어내지 않는다(v3.141 H14). */
function folderPathOf(vm) {
  if (typeof vm.folderPath === 'string') return vm.folderPath;
  if (vm.folderPath !== undefined) return null;
  const p = vmPathOf(vm);
  return p ? p.slice(p.indexOf('|/') + 1) : null;
}
/** 데이터센터의 길('DC1' · 폴더 속이면 'KR/DC1' · 모르면 '') — 마디의 글자는 `svctree/build.js vmPathOf` 와 같은 규칙(이름 속 빗금은 %2f 그대로). */
const dcPathOf = (v) => (typeof v === 'string' ? v : '').split('/').map((x) => vmPathOf({ vcDcPath: x, folderPath: '/' }).slice(0, -2)).filter(Boolean).join('/');
/**
 * 대상 행에 실을 폴더 길(순수) — 데이터센터가 둘 이상인 vCenter 는 앞에 데이터센터를 붙인다('/<데이터센터>/Prod' — 같은 `/Prod` 가 데이터센터마다 있을 수 있다 · v3.141 H14). 데이터센터를 모르는 VM 은 어느 쪽인지 모른다(null).
 *  붙이는 글자는 데이터센터의 이름이고, **이름이 겹치면**(KR/DC1 · US/DC1 — 재현: 하나로 세어 고른 폴더에 다른 데이터센터의 VM 이 섞였다 · v3.141 반증 D-7) 그 vCenter 는 모두 전체 길이다.
 *  겹친 것만 전체 길로 두지 않는 까닭: 이름이 KR 인 데이터센터의 DC1 폴더가 KR/DC1 의 뿌리와 같은 글자가 된다.
 * @param {object[]} vms @returns {(vm:object) => string|null}
 */
function folderPathsOf(vms) {
  const paths = new Map(); const of = (vm) => { const v = vm.vcDcPath; if (!paths.has(v)) paths.set(v, dcPathOf(v)); return paths.get(v); };   // 같은 글자는 한 번만 푼다
  const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
  const at = new Map(); for (const vm of vms) { const p = vm?.id && vm.vcenterId != null ? of(vm) : ''; if (!p) continue; const vc = String(vm.vcenterId); if (!at.has(vc)) at.set(vc, new Set()); at.get(vc).add(p); }
  const whole = new Set(); for (const [vc, l] of at) if (new Set([...l].map(nameOf)).size < l.size) whole.add(vc);
  return (vm) => {
    const p = folderPathOf(vm); const vc = String(vm.vcenterId);
    if (p == null || !(at.get(vc)?.size > 1)) return p;
    const dc = of(vm); return dc ? `/${whole.has(vc) ? dc : nameOf(dc)}${p === '/' ? '' : p}` : null;
  };
}

/** 호스트 이름 꼴(마디마다 글자 · 숫자 · - · _) — 표시 이름('DB 서버 1호(db01)')이나 빈 값은 아니다. 길이를 먼저 자른다. */
const HOSTNAME_RE = /^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63}){0,10}$/;
/** 검색 기준 DN 이 **도메인 루트**(DC= 마디만)인가(순수) — OU · CN 으로 좁힌 기준은 그 아래만 읽는다. 해석하지 못하면 아님(모르면 '끝까지 읽음' 이라고 하지 않는다). */
export function isDomainRootDn(dn) {
  if (typeof dn !== 'string') return false;
  return dn.slice(0, 400).split(',').every((p) => { const i = p.indexOf('='); return i > 0 && p.slice(0, i).trim().toLowerCase() === 'dc' && /^[^=+"\\<>;]+$/.test(p.slice(i + 1).trim()); });
}
/**
 * 이 AD 목록에 **없는** 서버를 '미가입' 이라고 해도 되는가(순수 · 판정 하나 — 저장할 때 `ad.js syncCorp` · 대상 목록을 만들 때 `loadAdLists` · 연결 목록 `listLinks` 가 같이 쓴다).
 *  읽은 쪽이 끝까지 읽었다고 했고 · 기준 DN 이 도메인 루트이고 · 한 대라도 나왔을 때만이다(v3.141 E15 — 재현: 0대 · OU 로 좁힌 기준도 '끝까지 읽음' 으로 저장돼 그 법인 서버가 전부 '미가입 · DC 아님 · LAPS 아님' 이 됐다).
 *  읽을 때도 보는 이유: 목록 읽기는 사람이 누를 때만 돈다 — 저장할 때만 고치면 예전 판이 저장한 표지가 다음 읽기까지 남는다.
 */
export const adListWhole = ({ complete, baseDn, count } = {}) => (complete === true || complete === 1) && Number(count) > 0 && isDomainRootDn(baseDn);
/** 전체 이름의 도메인 부분('web01.corp.example' → 'corp.example' · 도메인이 없으면 ''). */
const domainPart = (h) => { const i = h.indexOf('.'); return i > 0 ? h.slice(i + 1) : ''; };
/**
 * AD 가입 판정(순수). adCorp: { complete:boolean, names:Map<짧은이름, {dns, dc, laps}>, dns?:Map<dNSHostName 전체|첫 마디, 같은 행> } | undefined
 *  · **찾은 증거는 덜 읽은 목록이어도 쓴다**(v3.141 H11 — 재현: 하위 도메인 참조 하나로 법인 전체가 '모름' 이 돼 목록에 있는 도메인 컨트롤러 · LAPS 표지까지 버렸다). 목록을 끝까지 읽지 못했으면 **못 찾은 서버**가 모름이다.
 *  · **이름은 같아도 도메인이 다르면 그 컴퓨터가 아니다**(v3.141 H12): 서버가 답한 이름과 그 행의 dNSHostName 에 도메인이 둘 다 있고 다르면 그 행을 쓰지 않는다 — 가입도 미가입도 단정하지 않는다.
 *    한쪽이라도 도메인이 없으면 짧은 이름으로 잇는다. 표시 이름(`guess`)은 서버가 답한 이름이 아니라 도메인을 보지 않는다.
 *  · **대조할 이름을 모르면 '미가입' 이라고 하지 않는다**(v3.116 점검 C4): 이름 없음 · 주소 꼴 이름 · 호스트 이름 꼴이 아닌 표시 이름, 그리고 부른 쪽이
 *    '이 이름은 그 서버가 스스로 답한 이름이 아니다'(`guess` — VM 표시 이름으로 내려간 경우)라고 알린 이름은 목록에서 찾았을 때만 '가입' 이고, 못 찾으면 모름이다.
 *    예전에는 그런 서버가 전부 unjoined(dc · laps 아님)로 나와, '미가입만' 회차에 가입 서버가 들어가고 DC · LAPS 제외가 걸리지 않았다.
 *  · 대조 열쇠: 컴퓨터 이름(name) → dNSHostName(전체 · 첫 마디) → 15자에서 잘린 이름(가입 도구가 긴 이름을 15자로 자르는 경우).
 * @param {string} name @param {object} [adCorp] @param {{guess?:boolean}} [o]
 */
export function adStateOf(name, adCorp, { guess = false } = {}) {
  const unknown = { ad: 'unknown', dc: null, laps: null };
  if (!adCorp) return unknown;
  const full = lc(name).slice(0, 255).replace(/\.$/, '');
  const usable = !!full && !IPV4.test(full) && !full.includes(':') && HOSTNAME_RE.test(full);
  const b = (v) => (v == null ? null : !!v);   // 못 읽은 표지는 '아님' 이 아니라 모름
  if (!usable) return unknown;
  const short = full.split('.')[0];
  const dom = guess ? '' : domainPart(full);
  const elsewhere = (row) => { const d = dom && domainPart(lc(row.dns).replace(/\.$/, '')); return !!d && d !== dom; };
  let hit = null; let clash = false;   // clash = 이름은 같은데 다른 도메인의 컴퓨터가 있었다
  for (const row of [adCorp.names.get(short), adCorp.dns?.get(full), adCorp.dns?.get(short)]) {
    if (!row) continue;
    if (elsewhere(row)) { clash = true; continue; }
    hit = row; break;
  }
  if (!hit && short.length > 15) {
    // 15자 앞머리가 같은 행: 그 행의 dNSHostName 이 **다른 서버**를 가리키면 이 서버의 가입 기록이 아니다(반증 F3 — 앞 15자가 같은 미가입 서버가 '가입 · DC' 가 됐다). 가입도 미가입도 단정하지 않는다.
    const cut = adCorp.names.get(short.slice(0, 15));
    if (cut) { const d = lc(cut.dns).replace(/\.$/, ''); if ((d && d !== full && d.split('.')[0] !== short) || elsewhere(cut)) return unknown; hit = cut; }
  }
  if (hit) return { ad: 'joined', dc: b(hit.dc), laps: b(hit.laps) };
  if (clash || !adCorp.complete) return unknown;
  return guess ? unknown : { ad: 'unjoined', dc: false, laps: false };
}

/* ── 한 서버가 두 vCenter 등록에 보일 때(v3.141 반증 D-2) ─────────────────────
 * 같은 vCenter 를 다시 등록하면(주소를 바꿈 · 이름과 IP 로 따로 적음) 그 호스트 · VM 이 전부 두 줄이 된다. ESXi 는 옛 값 없이 재설정하므로 **순간이 겹치지 않아도** 두 번 바뀌고,
 * 먼저 바뀐 줄의 원장은 틀린 값을 '검증됨' 이라 했다(재현). 법인마다 이름 · 사설 대역 · moref 가 우연히 같을 수 있어 확실한 것만 같다고 한다.
 */
/**
 * 같은 vCenter 를 여러 번호로 등록한 것 묶기(순수) — 고유 번호(instanceUuid)를 둘 다 알면 그것으로만, 아니면 주소(스킴 · 기본 포트 · 끝 점 · 대소문자를 걷은 것 — 목록을 받아 온 곳)로. 먼저 등록된 번호가 대표다.
 *  `loose` = **보는 곳이 다른데 주소 글자만 같아서** 묶었다(엣지 둘이 저마다 10.0.0.10 이라고 부르는 vCenter 는 다른 것일 수 있다) — 두 번 바꾸지 않게 뺄 근거는 되지만, 사람이 한쪽에 한 지정을 다른 쪽에도 쓸 근거는 아니다.
 * @returns {(id:string) => {id:string, uuid:string, loose?:boolean}}
 */
function vcGroups(vcenters, vcState, execMap) {
  const reps = []; const of = new Map();
  for (const v of vcenters) {
    const id = String(v?.id ?? ''); if (!id || of.has(id)) continue;
    const st = vcState instanceof Map ? vcState.get(id) : null; const uuid = lc(st?.uuid); const addr = vcAddrOf(st?.from || v.host);
    let rep = reps.find((r) => (r.uuid && uuid ? r.uuid === uuid : !!addr && r.addrs.has(addr)));
    const from = execKey(execOfVc(execMap, id)); const seat = from && addr ? `${from}\n${addr}` : '';   // 어디서 본 어느 주소인가(모르면 '')
    if (!rep) { rep = { id, uuid, addrs: new Set(), seats: new Set() }; reps.push(rep); } else if (!(rep.uuid && uuid) && !rep.seats.has(seat)) rep.loose = true;
    rep.uuid ||= uuid; if (addr) rep.addrs.add(addr); if (seat) rep.seats.add(seat);
    of.set(id, rep);
  }
  return (id) => of.get(String(id)) || { id: String(id), uuid: '' };
}
/** 두 번호가 같은 vCenter 의 등록인가 — 'same' · 'maybe'(보는 곳이 다른데 주소 글자만 같다) · ''. 같은 서버 · 같은 장비인지 가릴 때 법인을 견주는 자리(storeEntry.js corpRel)가 쓴다. */
const vcSameOf = (vcOf) => (a, b) => { const x = vcOf(a); return x.id !== vcOf(b).id ? '' : x.loose ? 'maybe' : 'same'; };
/** 장비 표지로 믿을 수 있는 서비스 태그(아니면 '') — 글자와 숫자가 섞인 7~32자(자리표시 문구 · '0123456789' 는 아니다). 블레이드는 섀시 번호가 올 수 있어, 같다고 하려면 이름이나 주소도 같아야 한다. */
const unitTag = (v) => { const x = lc(v); return /^[a-z0-9]{7,32}$/.test(x) && /[a-z]/.test(x) && /\d/.test(x) ? x : ''; };
/**
 * 같은 서버인 줄 찾기(순수 · O(줄 수)) — 앞의 줄이 남는다(순서는 부르는 쪽이 정한다).
 *  · 같은 vCenter 의 같은 moref 이고 **이름 · 주소 · 표지 가운데 하나가 같다**(주소만으로 같은 vCenter 라고 본 것은 틀릴 수 있다 — 법인마다 'vcsa.local' 을 쓴다).
 *  · `more` 의 열쇠가 같다 — 't' 는 표지로 이은 것 · 'o' 는 moref 까지 같은 것(두 vCenter 의 고유 번호가 다르면 쓰지 않는다: 그때 moref 가 같은 것은 우연이다).
 *  표지(호스트 = 서비스 태그 · VM = 고유 번호)가 둘 다 있고 다르면 다른 서버다. 남는 줄은 뺀 줄이 아는 표지를 물려받는다.
 * @param {Array<{row:object, vc:{id:string, uuid:string, loose?:boolean}, moref:string, name:string, ip:string, mark:string, more:string[]}>} list
 * @returns {Array<[object, object, boolean]>} [뺄 줄, 남는 줄, **확실한가**] — 표지가 같거나, 주소 글자만으로 묶은 것이 아닌 같은 vCenter 의 같은 moref 다. 확실하지 않으면 빼기만 하고 지정은 옮기지 않는다.
 */
function repeatsOf(list) {
  const seen = new Map(); const out = []; const off = (a, b) => !!a && !!b && a !== b;
  for (const x of list) {
    const me = { row: x.row, mark: x.mark, uuid: x.vc.uuid };
    const keys = [...[x.name, x.ip, x.mark].map((e, i) => (e ? `v\n${x.vc.id}\n${x.moref}\n${i}\n${e}` : '')), ...x.more].filter(Boolean);
    let first; let how = '';
    for (const k of keys) { first = (seen.get(k) || []).find((y) => !off(y.mark, me.mark) && (k[0] !== 'o' || !off(y.uuid, me.uuid))); if (first) { how = k[0]; break; } }
    if (first) { out.push([x.row, first.row, (!!me.mark && me.mark === first.mark) || (how === 'v' && !x.vc.loose)]); first.mark ||= me.mark; if (how !== 't') first.uuid ||= me.uuid; }
    const to = first || me;
    for (const k of keys) { const l = seen.get(k); if (!l) seen.set(k, [to]); else if (!l.includes(to)) l.push(to); }
  }
  return out;
}

/* ── 다른 접근 경로(안정성 5번 · v3.95) ────────────────────────────────────
 * 비밀번호를 바꾸다 잠겼을 때 들어갈 **다른 길**이 포탈에 보이는가 — VM 은 vCenter 콘솔, 물리 서버 · ESXi 는 등록된 iDRAC(가상 콘솔).
 *  값: 'vc-console' · 'idrac' · 'none'(포탈 등록부에서 찾지 못함 — '없다' 가 아니다) · 'unknown'(확인하지 못함) · ''(해당 없음 — 템플릿 · iDRAC 자신).
 *  표시일 뿐 실행을 막지 않는다. iDRAC 은 **등록 여부만** 안다(가상 콘솔 라이선스 · 지금 붙는지는 모른다).
 *  행마다 등록부를 돌지 않는다 — 이름 열쇠 Map 을 한 번 만들고 행은 조회만 한다(2만 행).
 */
const DELL_TAG = /^[a-z0-9]{7}$/;   // 서비스 태그 꼴만(공통 문구 'To Be Filled By O.E.M.' 같은 값으로 잇지 않는다)
/** 이름 → { full, short, ip } — short 는 FQDN 의 첫 마디(글자가 하나는 있어야 한다 · 반증 C4-b: '10.20.30.40 (R740)' 과 '10.99.1.1-db' 가 '10' 으로 이어졌다 ·
 *  2회차 N4: '3par-n1' 처럼 숫자로 시작하는 호스트 이름은 된다). ip = 이름이 주소 꼴(N3: 이름 없이 등록한 서버의 이름은 OS 주소다). */
function altName(v) {
  const full = lc(v);
  if (!full) return null;
  const dot = full.indexOf('.');
  const head = dot > 0 ? full.slice(0, dot) : '';
  const ip = IPV4.test(full);
  return { full, ip, short: head && /[a-z]/.test(head) && !ip ? head : '' };
}
const hostNamesOf = (d) => [d.name, ...(Array.isArray(d.hostNames) ? d.hostNames.slice(0, 64) : [])];
/**
 * 두 등록부의 같은 장비를 이름 · 서비스 태그로 잇는 색인(순수 · 규칙 하나 — 다른 접근 경로와 빠진 물리 서버 대조가 같이 쓴다).
 * @param {Array<{vcenterId?:string, names:string[], serviceTag?:string}>} items @returns {(vcenterId:string, names:string[], serviceTag?:string) => boolean}
 */
function nameIndex(items) {
  const byFull = new Map(); const byShort = new Map(); const byTag = new Map();   // byShort: 짧은 이름 → [{ vc, fqdn }] (fqdn '' = 등록 이름이 원래 짧은 이름)
  const put = (m, k, v) => { if (!k) return; if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const d of items) {
    const vc = s(d.vcenterId, 128);
    for (const raw of d.names) {
      const n = altName(raw); if (!n) continue;
      put(byFull, n.full, vc);
      put(byShort, n.short || n.full, { vc, fqdn: n.short ? n.full : '' });
    }
    const tag = lc(d.serviceTag); if (DELL_TAG.test(tag)) put(byTag, tag, vc);
  }
  // 법인(vCenter)이 양쪽에 다 있고 다르면 잇지 않는다(법인마다 이름 · 사설 대역이 겹친다). 한쪽이 비어 있으면 이름만으로 잇는다.
  const corpOk = (a, b) => !a || !b || a === b;
  return (vcenterId, names, serviceTag) => {
    const vc = s(vcenterId, 128);
    for (const raw of names) {
      const n = altName(raw); if (!n) continue;
      // 주소 꼴 이름은 법인이 **양쪽에 다 있고 같을 때만** 잇는다(N3: 서버 OS 주소와 iDRAC 주소는 다른 주소다 · 법인마다 사설 대역이 겹친다)
      if ((byFull.get(n.full) || []).some((x) => (n.ip ? !!x && x === vc : corpOk(x, vc)))) return true;
      // 짧은 이름으로는 **한쪽이 도메인 없는 이름일 때만** 잇는다(반증 C4-c: db01.corp-a 와 db01.corp-b 는 다른 서버다)
      if (!n.ip && (byShort.get(n.short || n.full) || []).some((x) => corpOk(x.vc, vc) && (!x.fqdn || !n.short))) return true;
    }
    const tag = lc(serviceTag);
    return DELL_TAG.test(tag) && (byTag.get(tag) || []).some((x) => corpOk(x, vc));
  };
}
function altIdracIndex(list) {
  if (!Array.isArray(list)) return () => 'unknown';
  const find = nameIndex(list.filter((d) => d && d.type !== 'ome').map((d) => ({ vcenterId: d.vcenterId, names: hostNamesOf(d), serviceTag: d.serviceTag })));   // OME 는 관리 서버다 — 그 장비의 콘솔이 아니다
  return (vcenterId, names, serviceTag) => (find(vcenterId, names, serviceTag) ? 'idrac' : 'none');
}
/** VM 의 다른 길 = vCenter 콘솔 — 그 vCenter 가 지금 수집되고 있을 때만 말한다(닿지 않음 · 점검 중 · 오래된 스냅샷이면 확인 못 함). */
function altOfVcenter(vcState, vcId) {
  const st = vcState instanceof Map ? vcState.get(String(vcId)) : null;
  if (!st) return 'unknown';
  return st.status === 'unreachable' || st.status === 'maintenance' || st.stale === true ? 'unknown' : 'vc-console';
}

/**
 * 같은 주소를 쓰는 **다른** 켜진 VM 이 있는가(순수) — 고정 IP 를 그대로 가진 복제본 · 복원 점검이다. 목록과 옛 회차의 표지 채우기(oldRefs.js)가 함께 쓴다.
 *   'vc' 같은 vCenter 안에도 있다 · 'dc' 모두 다른 vCenter 이고 그 법인을 모두 알며 모두 이 VM 의 법인과 다르다(항목의 법인 묶음으로 가릴 수 있다 — 'any' 로 뭉치던 판은 한국이라고 적은 항목도 새 값을 적지 못했다 · 재현) ·
 *   'any' 그 밖의 다른 vCenter · '' 겹치지 않는다 · '?' 모른다(같은 곳에서 도는 다른 vCenter 의 목록이 아직 없다 — waiting). 두 vCenter 등록에 걸친 같은 VM(`dupOf`)은 두 대로 세지 않는다.
 * @param {object[]} rows composeTargets 의 VM 행 @param {{dcOf?:Function, dcKnown?:Function, waiting?:Set<string>}} [o] waiting = 목록이 아직 없는 vCenter 가 있는 실행 위치 @returns {(t:{key:string, exec:string, family:string, host:string, vcenterId:string})=>''|'vc'|'dc'|'any'|'?'}
 */
export function sameIpIndex(rows, { dcOf = () => '', dcKnown = null, waiting = new Set() } = {}) {
  const at = new Map(); const keyOf = (exec, family, ip) => `${exec}\n${family}\n${ip}`;
  for (const r of rows) if (r.ip && r.power === 'POWERED_ON' && r.noChannel !== 'template' && !r.dupOf && r.family && String(r.key).startsWith('vm:')) { const k = keyOf(r.exec, r.family, r.ip); let g = at.get(k); if (!g) at.set(k, g = { n: new Map(), keys: new Set() }); g.keys.add(r.key); g.n.set(r.corp, (g.n.get(r.corp) || 0) + 1); }
  const memo = new Map(); const corpOf = (vc) => { if (!memo.has(vc)) { const d = lc(dcOf(vc)); memo.set(vc, d && (!dcKnown || dcKnown(d)) ? d : ''); } return memo.get(vc); };
  return ({ key, exec, family, host, vcenterId }) => {
    const none = waiting.has(exec) ? '?' : ''; const g = at.get(keyOf(exec, family, String(host || ''))); if (!g) return none; const vc = String(vcenterId || '');
    if ((g.n.get(vc) || 0) > (g.keys.has(key) ? 1 : 0)) return 'vc';
    const far = [...g.n.keys()].filter((v) => v !== vc); if (!far.length) return none;
    const mine = corpOf(vc); return mine && far.every((v) => corpOf(v) && corpOf(v) !== mine) ? none || 'dc' : 'any';
  };
}

/**
 * 같은 iDRAC 의 두 줄 찾기(순수) — 같은 장비가 두 줄로 등록돼 있어도 한 번만 바꾼다. 판정은 저장 갱신과 같은 함수(storeEntry.js bmcFinder)다. 이어진 줄을 모아 **같다고 나온 줄끼리** 묶고, 묶음마다 바꿀 줄(대표)을 하나 정한다:
 *   ① 실행 위치를 실제로 아는 줄(vCenter 가 실행 위치 표에 있다)이 있으면 그 가운데 먼저 등록된 줄의 **실행 위치**로 바꾼다 — 먼저 등록된 줄을 그대로 쓰던 판은 지운 vCenter 가 적힌 옛 줄이 대표가 돼, 엣지 망의 장비를 중앙에서 바꾸려다 닿지 못했다(재현).
 *      대표는 그 실행 위치의 줄 가운데 먼저 등록된 줄이되, **바꾸면 그 아는 줄도 새 값을 받는 줄**이어야 한다: 같은 곳에서 도는데 대표만 바꾸면, 앞서 바꾼 비밀번호가 다른 줄의 원장에 있어 다음 회차가 로그인하지 못한다.
 *   ② 없는데 담당 엣지를 정하지 못한(없음 · 어긋남 · 확인 안 됨) 줄이 있으면 그 줄이 대표다 — **다른 줄로 대신 바꾸지 않는다**: 바꾸면 그 엣지의 등록부가 옛 비밀번호로 남는다. 그 묶음은 모두 빠지고 까닭을 말한다(dupStuck). ③ 그 밖은 먼저 등록된 줄.
 *   ④ **한 실행 위치에서 한 번만** 바꾼다(한 망의 한 주소는 한 장비다) — 이미 다른 묶음이 바꾸는 실행 위치의 줄은 대표가 되지 못한다. ⑤ clash 로 이어진 줄은 따로 묶고, 묶음 안에서도 대표와 **다른 장비**로 나온 줄은 따로 바꾼다 — 가운데 줄(법인 묶음만 적힌 예전 스캔 줄)로 이어진 줄을 모두 한 묶음으로 보던 판은
 *      본사와 폴란드가 같은 사설 주소를 쓸 때 한쪽 iDRAC 을 ‘중복 등록’ 으로 빼, 옛 공통 비밀번호로 남겼다(재현). ⑥ 새 값을 적지 않을 줄은 ‘그 서버 쪽에서 바꾼다’ 고 하지 않는다(dupClash).
 *   **실행 위치가 다르고 같은 장비인지 가릴 재료도 없는 줄은 저마다 대상이다**(bmcRel 'unsure') — 빼면 다른 장비일 때 옛 비밀번호가 말없이 남는다. 정말 같은 장비면 뒤의 줄이 로그인에 실패해 드러나고, 두 줄은 동시에 돌지 않는다(`serverLockKeys`).
 * @param {object[]} all 등록부 줄 @param {Map<object, {exec:string, at:object|null}>} info 줄마다의 실행 위치 · 주소 @param {object} site storeEntry.js bmcFinder 의 재료 @param {(d:object)=>string[]|null} namedIps @param {Map<string, object>} execMap
 * @returns {Map<object, {main:object, clash?:true, stuck?:true}>} 뺄 줄 → 대표 줄
 */
function idracRepeats(all, info, site, namedIps, execMap) {
  const find = bmcFinder(all, 'key', { ...site, namedIps }); const dups = new Map(); const seen = new Set(); const order = new Map(all.map((d, i) => [d, i]));
  const whereOf = (d) => info.get(d).exec; const stuck = (d) => !!d.vcenterId && !!execReason(whereOf(d)); const known = (d) => !!d.vcenterId && execMap.has(s(d.vcenterId, 128)) && !stuck(d);
  for (const d of all) {
    const { at } = info.get(d); if (seen.has(d) || d.type === 'ome' || !at || at.plain || at.bad) continue;
    seen.add(d); let left = [d]; const near = new Map(); const mains = [];
    for (let i = 0; i < left.length; i += 1) { const x = left[i]; const f = find({ key: `idrac:${x.id}`, host: x.host, vcenterId: x.vcenterId, exec: whereOf(x) }); near.set(x, f); for (const y of [...f.rest, ...f.clash]) if (!seen.has(y)) { seen.add(y); left.push(y); } }
    if (left.length < 2) continue;
    left.sort((a, b) => order.get(a) - order.get(b)); const tied = (x, y) => near.get(x).rest.includes(y) || near.get(y).rest.includes(x);
    const held = new Map(); const taken = (x) => held.get(x) || mains.find((m) => near.get(m).clash.includes(x));   // 대표가 되지 못하는 줄 — 이미 정한 대표의 묶음에 있지만 같은 장비인지 모르거나, 그 대표와 실행 위치가 같거나, 두 장비와 저마다 같다고 나왔다
    const mark = (x, main, clash) => dups.set(x, { main, ...(stuck(main) ? { stuck: true } : {}), ...(clash ? { clash: true } : {}) });
    for (;;) {
      let best = null; const open = new Set(left);
      for (const first of left) {
        if (!open.delete(first)) continue;
        const group = [first]; for (let i = 0; i < group.length; i += 1) for (const y of open) if (tied(group[i], y)) { open.delete(y); group.push(y); }
        const free = group.filter((x) => !taken(x)).sort((a, b) => order.get(a) - order.get(b)); if (!free.length) continue;
        const lead = free.find(known); const main = lead ? free.find((x) => x === lead || (whereOf(x) === whereOf(lead) && near.get(x).rest.includes(lead))) : free.find(stuck) || free[0];
        const late = !lead && !stuck(main) && near.get(main).clash.some((y) => whereOf(y) !== whereOf(main));   // 실행 위치를 모르는 줄이 그 위치를 아는 줄을 밀어내지 않는다
        if (!best || (best.late && !late) || (best.late === late && order.get(main) < order.get(best.main))) best = { main, group, late };
      }
      if (!best) break;
      const { main, group } = best; mains.push(main);
      for (const x of group) if (x !== main) { if (near.get(main).rest.includes(x)) mark(x, main, false); else if (bmcRel(main, x, site) !== 'other') held.set(x, main); }   // 모르는 줄은 남겨 둔다 — 뒤에 정한 대표의 줄일 수 있다
      left = left.filter((x) => x !== main && !dups.has(x));
    }
    for (const x of left) mark(x, taken(x), true);
  }
  return dups;
}

/**
 * @param {object} p
 * @param {'os'|'esxi'|'idrac'} p.kind
 * @param {object[]} p.vms · p.hosts 인벤토리 · @param {object[]} p.vcenters 등록부(id · name · host)
 * @param {Map<string, object>} p.execMap vcenterId → 실행 위치 · @param {object[]} p.bm bmstor 서버 · p.extra 추가 대상 · p.idrac iDRAC 등록부
 * @param {{byReg:Map<string, object[]>, keys:Set<string>}} [p.recs] 기록 번호의 표(`records.loadRecs`) — 없으면 모두 등록 번호 그대로
 * @param {Map<string, object>} p.marks 등록 번호 → {kind, laps} · @param {Map<string, object>} p.ad corp → adCorp
 * @param {number} [p.winrmPort] 물리 Windows 서버의 WinRM 포트(설정값)
 * @param {(vcId:string)=>string} [p.dcOf] vCenter → 데이터센터 id(법인 선택 막대용 · 같은 iDRAC 인지 가리는 데) · @param {(dcId:string)=>boolean} [p.dcKnown] 지금 있는 법인인가 · @param {(vcId:string)=>boolean|null} [p.vcKnown] 지금 등록부에 있는 vCenter 인가(siteOf) · @param {(d:object)=>string[]|null} [p.namedIps] 이름으로 등록한 iDRAC 의 이름 칸에 적힌 주소(idrac/registry.js namedHostIps)
 * @param {Set<string>} [p.waiting] VM 목록이 아직 없는 vCenter 가 있는 실행 위치(sameIpIndex)
 * @param {object[]|null} [p.idracAlt] iDRAC 등록부(다른 접근 경로 판정용 — 못 읽었으면 null = 확인 못 함) · @param {Map<string, {status?:string, stale?:boolean, uuid?:string}>|null} [p.vcState] vCenter 수집 상태와 고유 번호(instanceUuid)
 * @returns {object[]} 대상 행. `key` 기록 번호 · `reg` 등록 번호 · `was` 이 등록 번호가 전에 가리키던 다른 서버의 기록들 · `seat` 접속처(회차를 만들 때 `recs` 에 적는다). 겹쳐서 뺀 줄에 사람이 한 LAPS 지정은 남은 줄의 `laps` 에도 쓴다
 */
export function composeTargets({ kind = 'os', vms = [], hosts = [], vcenters = [], execMap = new Map(), bm = [], extra = [], recs = { byReg: new Map(), keys: new Set() }, idrac = [], marks = new Map(), ad = new Map(), winrmPort = 5986, dcOf = () => '', dcKnown = null, vcKnown = null, demo = false, idracAlt = null, vcState = null, waiting = undefined, namedIps = () => null }) {
  const altIdx = altIdracIndex(idracAlt);
  // 반증 C5: 엣지가 맡은 대상의 iDRAC 은 엣지 등록부에 있을 수 있다 — 중앙이 아는 목록에서 못 찾았으면 '찾지 못함' 이 아니라 확인 못 함
  const altIdrac = (vcenterId, names, tag, exec) => { const r = altIdx(vcenterId, names, tag); return r === 'none' && String(exec || '').startsWith('edge:') ? 'unknown' : r; };
  const altVm = (vcId, template) => (template ? '' : altOfVcenter(vcState, vcId));
  const vcName = new Map(vcenters.map((v) => [String(v.id), s(v.name || v.id, 120)]));
  const place = regPlaces(execMap);
  const rows = [];
  const vcOf = vcGroups(vcenters, vcState, execMap); const vcAt = new Map(vcenters.map((v, i) => [String(v.id), i]));
  const record = recordIds(recs, () => new Set([...vms.map((x) => `vm:${x?.id}`), ...hosts.map((x) => `esxi:${x?.id}`), ...bm.map((x) => `bm:${x?.id}`), ...extra.map((x) => `x:${x?.id}`), ...idrac.map((x) => `idrac:${x?.id}`)]));
  const vcSeat = vcSeatsOf(vcenters, (id) => (vcState instanceof Map ? vcState.get(id) : undefined));
  /** 두 vCenter 등록에 걸친 같은 서버 — 등록부에서 먼저인 줄만 두고 뺀다(끊긴 호스트는 뒤로: 그쪽으로는 바꿀 수 없다). 목록 순서 · vCenter 의 지금 연결 상태로는 고르지 않는다 — 조회마다 남는 줄이 바뀌면 원장이 두 줄로 갈린다. */
  const dropRepeats = (list) => {
    const at = (x) => vcAt.get(x.row.corp) ?? vcenters.length;
    for (const [r, first, sure] of repeatsOf(list.sort((a, b) => (a.lost ? 1 : 0) - (b.lost ? 1 : 0) || at(a) - at(b)))) { Object.assign(r, { channel: 'none', noChannel: 'duplicate-address', dupOf: first.key, dupName: s(`${first.name} · ${first.corpName}`) }); if (sure) others.push([first.key, r.reg]); }
  };
  // 같은 서버가 다른 key 로 두 번 등록된 경우(v3.94 — 예: 서버 등록부의 물리 서버와 사람이 넣은 추가 대상이 같은 주소): 따로 세면 한 서버에 변경이 두 번 나가고
  //   시도 예산 · 원장이 key 마다 갈린다. **같은 통로 · 같은 실행 위치 · 같은 주소 · 같은 포트**면 먼저 나온 것만 두고 뒤의 것은 통로 없음과 같은 방식으로 제외한다.
  //   실행 위치를 함께 보는 이유: 법인마다 사설 대역이 겹친다 — 다른 엣지가 보는 같은 IP 는 다른 서버다. 통로가 다르면(VM 게스트 통로 ↔ 물리 SSH) 같은 주소여도 제외하지 않는다.
  //   실행 위치가 갈려도 같은 서버인 줄이 있다(`sameUnit` — 법인 담당(엣지)을 따라간 추가 대상과 중앙이 수집하는 등록부 줄 · v3.141 H13. 예전에는 둘 다 중앙이라 걸렸다). 제외한 줄은 사유와 먼저 등록된 서버가 보인다 — 한 서버를 두 번 바꾸는 것보다 낫다.
  //   법인을 모르던 줄이 한 법인의 줄을 이기면 그 법인의 서버로 본다(한 서버는 한 법인에만 있다 — 다른 법인의 같은 주소까지 빼지 않는다).
  const claimed = new Map(); const near = new Map();   // 자리 → 먼저 잡은 줄 · 실행 위치를 뺀 자리 → 줄들. 줄 = { key, reg, name, corp(대표 번호 · 모르면 '' — 뒤의 줄에서 알게 되면 채운다), agent(엣지 이름을 적었는가), own(`samePlace` 의 재료 — 채우지 않는다) }
  const seatKeys = (channel, exec, host, port) => { const at = `${normHost(host)}\n${Number(port) || 0}`; return [`${channel}\n${lc(exec)}\n${at}`, `${channel}\n${at}`]; };   // 엣지 이름은 대소문자를 가리지 않는다(v3.141 반증 D-12)
  const others = [];   // [남은 줄의 key, 겹쳐서 뺀 같은 서버의 등록 번호]
  /** 이 줄과 같은 서버를 먼저 잡은 줄들(없으면 빈 목록) — 실행 위치까지 같은 줄이 있으면(exact) 그것 하나다. 둘 이상이면 **어느 것인지 모른다**(법인을 모르는 줄이 두 법인의 같은 사설 주소에 걸림). */
  const holdersOf = (channel, exec, host, port, me) => {
    const [k, at] = seatKeys(channel, exec, host, port); const first = claimed.get(k);
    return first ? { found: [first], exact: true } : { found: (near.get(at) || []).filter((x) => sameUnit(x, me)), exact: false };
  };
  /** 줄 하나가 `claim` 에 내는 것. 지정을 옮길 때의 법인은 주소 글자만으로 같다고 본 묶음(`vcGroups` 의 loose)이면 적힌 번호 그대로다. */
  const seatOwner = ({ key, reg }, name, vc, exec, agent) => { const g = vcOf(vc); return { key, reg, name, corp: g.id, agent: !!agent, own: { corp: g.loose ? vc : g.id, place: execKey(exec) } }; };
  const claim = (channel, exec, host, port, me) => {
    const { found, exact } = holdersOf(channel, exec, host, port, me); const [first] = found;
    if (found.length === 1 && (exact || samePlace(first.own, me.own))) others.push([first.key, me.reg]);   // 같은 서버가 **확실할 때만** — 한 목록 안에서 같은 엣지 이름이면 같은 곳이다(두 기록은 서로 다른 때의 것일 수 있어 `samePlace` 가 법인도 본다)
    if (found.length === 1 && !first.corp) first.corp = me.corp;
    if (first) return first;
    const [k, at] = seatKeys(channel, exec, host, port); const l = near.get(at);
    claimed.set(k, me); if (l) l.push(me); else near.set(at, [me]);
    return null;
  };
  const dcIds = new Map();   // 법인마다 한 번만 묻는다 — 등록부 모듈은 물을 때마다 파일을 확인한다(실측 v3.141: 대상 12,000대의 조립 171ms 가운데 105ms 가 여기였다)
  const dcIdOf = (corp) => { if (!dcIds.has(corp)) dcIds.set(corp, dcOf(corp)); return dcIds.get(corp); };
  /** 사람이 이 등록에 한 LAPS 지정(맞음 · 아님) — 없으면 null. */
  const lapsMark = (reg) => { const v = marks.get(reg)?.laps; return v === 1 ? true : v === 0 ? false : null; };
  const base = (o) => {
    const corp = String(o.vcenterId || '');
    return { port: 0, moref: '', folderPath: null, vmFolder: '', power: '', tools: '', alt: '', ...o, corp, corpName: vcName.get(corp) || (corp ? corp : '법인 미지정'), datacenterId: corp ? dcIdOf(corp) : '', type: o.kind, laps: lapsMark(o.reg) ?? o.laps ?? null };   // 사람의 지정(맞음 · 아님)이 AD 값보다 먼저다(v3.141 H12 — '아님' 을 듣지 않았다)
  };

  /** AD 판정 → 행에 실을 값. Linux 는 LAPS 가 아니다(Windows LAPS 는 Windows 에만 있다 — 같은 이름의 옛 Windows 컴퓨터 계정이 남아 있으면 Linux 서버가 LAPS 로 제외됐다 · v3.141 H12). 도메인 컨트롤러 표지 · 모름은 그대로. */
  const adOf = (fam, name, corp, o) => { if (!fam) return { ad: 'unknown', dc: null, laps: null }; const a = adStateOf(name, ad.get(corp), o); return fam === 'linux' && a.laps === true ? { ...a, laps: false } : a; };

  if (kind === 'os') {
    const vcSeen = new Set(); for (const vm of vms) if (vm?.id && vm.vcenterId != null) vcSeen.add(String(vm.vcenterId));
    const rival = new Set([...vcSeen].filter((a) => [...vcSeen].some((b) => a !== b && !(vcOf(a).uuid && vcOf(b).uuid && vcOf(a).uuid !== vcOf(b).uuid)))); const alike = new Map();   // 같은 vCenter 일 수 있는 다른 등록이 있는 것만(보통은 비어 있다) moref + 이름으로 모아 견준다
    const folderOf = folderPathsOf(vms);
    for (const vm of vms) {
      if (!vm?.id || vm.vcenterId == null) continue;
      const seat = vcSeat(vm.vcenterId, vm.instanceUuid); const id = record(`vm:${vm.id}`, seat);
      const mark = marks.get(id.reg);
      const fam = (mark?.kind === 'linux' || mark?.kind === 'windows') ? mark.kind : osFamilyOf(vm.guestOS);
      const k = fam ? `vm-${fam}` : 'vm-unknown';
      const exec = execOfVc(execMap, vm.vcenterId);
      let channel = 'guest'; let noChannel = '';
      if (vm.template) { channel = 'none'; noChannel = 'template'; }
      else if (isSystemVm(vm)) { channel = 'none'; noChannel = 'system-vm'; }   // vCLS — vCenter 가 만들고 다시 만든다(v3.141 H16)
      else if (!fam) { channel = 'none'; noChannel = 'kind-unknown'; }
      else if (vm.powerState !== 'POWERED_ON') { channel = 'none'; noChannel = 'powered-off'; }
      else if (vm.toolsStatus !== 'RUNNING') { channel = 'none'; noChannel = 'tools-off'; }
      else if (execReason(exec)) { channel = 'none'; noChannel = execReason(exec); }
      const moref = String(vm.id).startsWith(`${vm.vcenterId}:`) ? String(vm.id).slice(String(vm.vcenterId).length + 1) : '';
      const own = s(vm.guestHostName || vm.dns?.stack?.hostName);   // 게스트가 스스로 답한 이름 — 없으면 표시 이름으로 내려간다(그 이름으로는 '미가입' 을 단정하지 않는다)
      const name = own || s(vm.name);
      // Windows 는 이름(hostName)과 도메인을 따로 답한다 — 합쳐서 대조한다(같은 짧은 이름의 다른 도메인 컴퓨터와 잇지 않게 · H12). Linux 의 도메인 칸은 이름 풀이(resolv.conf)의 기본 도메인이라 그 서버의 도메인이 아니다 — 이름에 점이 있을 때만 전체 이름으로 본다.
      const dom = fam === 'windows' && own && !own.includes('.') ? lc(vm.dns?.stack?.domain).replace(/\.$/, '') : '';
      const a = adOf(fam, dom && HOSTNAME_RE.test(lc(`${own}.${dom}`)) ? `${own}.${dom}` : name, String(vm.vcenterId), { guess: !own });
      rows.push(base({ ...id, kind: k, family: fam, channel, noChannel, name: s(vm.name), hostName: name, ip: IPV4.test(s(vm.ipAddress)) ? s(vm.ipAddress) : '', vcenterId: String(vm.vcenterId), exec,
        moref: /^vm-[0-9]{1,12}$/.test(moref) ? moref : '', esxHost: s(vm.host), folderPath: folderOf(vm), vmFolder: s(vm.folder), power: s(vm.powerState, 20), tools: s(vm.toolsStatus, 20), ad: a.ad, adDc: a.dc, laps: a.laps, alt: altVm(String(vm.vcenterId), !!vm.template) }));
      if (channel === 'guest' && rival.has(String(vm.vcenterId))) { const k = `${moref}\n${s(vm.name)}`; const x = [rows.at(-1), moref, vm.instanceUuid]; const l = alike.get(k); if (l) l.push(x); else alike.set(k, [x]); }
    }
    dropRepeats([...alike].flatMap(([k, l]) => (l.length < 2 ? [] : l.map(([row, moref, iu]) => { const mark = lc(iu); return { row, vc: vcOf(row.corp), moref, name: k, ip: '', mark, more: mark ? [`o\n${k}\n${mark}`] : [] }; }))));
    // 같은 주소를 쓰는 켜진 VM 이 둘 이상이면 그 주소의 등록 항목이 어느 VM 의 것인지 모른다(storeEntry.js unsureOf 'copy')
    const overlap = sameIpIndex(rows, { dcOf: dcIdOf, dcKnown, waiting }); for (const r of rows) if (r.ip && r.power === 'POWERED_ON' && r.noChannel !== 'template') { const why = overlap({ key: r.key, exec: r.exec, family: r.family, host: r.ip, vcenterId: r.corp }); if (why) r.sameIp = why; }
    const phys = (reg, o, src) => {
      const mark = marks.get(reg);
      const fam = (mark?.kind === 'linux' || mark?.kind === 'windows') ? mark.kind : (o.kind === 'bm-linux' ? 'linux' : o.kind === 'bm-windows' ? 'windows' : null);
      const agent = s(o.agent, 64); const way = fam === 'windows' ? 'winrm' : 'ssh'; const port = fam === 'windows' ? winrmPort : Number(o.port) || 22;   // v3.93 물리 Windows — WinRM(HTTPS · NTLM). 포트는 설정값(등록부의 port 는 SSH 포트라 쓰지 않는다)
      const { exec, corp: vcenterId, seat } = place(src === 'extra' ? 'x:' : 'bm:', { host: o.host, port, family: fam, agent, corp: o.corp });
      const noChannel = !fam ? 'kind-unknown' : !s(o.host) ? 'no-channel' : ambiguousHost(o.host) ? 'bad-address' : execReason(exec);
      const id = record(reg, seat); const name = s(o.name || o.host);
      const a = adOf(fam, o.name, vcenterId);
      const dup = noChannel ? null : claim(way, exec, o.host, port, seatOwner(id, name, vcenterId, exec, agent));
      rows.push(base({ ...id, kind: fam ? `bm-${fam}` : 'bm-unknown', family: fam, channel: noChannel || dup ? 'none' : way, noChannel: dup ? 'duplicate-address' : noChannel, name, hostName: name, ip: s(o.host, 255), port, agent, vcenterId, exec, source: src, ad: a.ad, adDc: a.dc, laps: a.laps, alt: altIdrac(vcenterId, [o.name], '', exec), ...(way === 'winrm' && src === 'bmstor' ? { sshPort: Number(o.port) || 22 } : {}), ...(dup ? { dupOf: dup.key, dupName: dup.name } : {}) }));
    };
    // 서버 등록부(bm-storage.json) — v3.24 부터 Windows 서버도 들어 있다(os 칸). 법인은 그 서버의 vcenterId(병합 반증 A7: 전부 Linux · 법인 없음으로 넣어 Windows 에 Linux 스크립트가 나갈 뻔했다)
    for (const b of bm) if (b?.id) phys(`bm:${b.id}`, { ...b, kind: lc(b.os) === 'windows' ? 'bm-windows' : 'bm-linux', corp: s(b.vcenterId, 128) }, 'bmstor');
    for (const x of extra) if (x?.id) phys(`x:${x.id}`, x, 'extra');
  } else if (kind === 'esxi') {
    const twice = [];
    for (const h of hosts) {
      if (!h?.id || h.vcenterId == null) continue;
      const exec = execOfVc(execMap, h.vcenterId);
      const moref = String(h.id).startsWith(`${h.vcenterId}:`) ? String(h.id).slice(String(h.vcenterId).length + 1) : '';
      const stuck = execReason(exec);
      const ok = (demo ? !!moref : /^host-[0-9]{1,12}$/.test(moref)) && !stuck;
      const seat = vcSeat(h.vcenterId);
      rows.push(base({ ...record(`esxi:${h.id}`, seat), kind: 'esxi', family: 'device', channel: ok ? 'esxi' : 'none', noChannel: ok ? '' : stuck || 'no-channel', name: s(h.name), hostName: s(h.name), ip: s(h.mgmtIp || h.name, 255), vcenterId: String(h.vcenterId), exec, moref, ad: 'unknown', adDc: null, alt: altIdrac(String(h.vcenterId), [h.name], h.serviceTag, exec) }));
      const name = normHost(h.name); const at = normHost(h.mgmtIp); const mark = unitTag(h.serviceTag);
      if (ok) twice.push({ row: rows.at(-1), vc: vcOf(h.vcenterId), moref, name, ip: at, mark, lost: h.connectionState === 'DISCONNECTED' || h.connectionState === 'NOT_RESPONDING',
        more: [...(mark ? [name, at].map((e, i) => (e ? `t\n${mark}\n${i}\n${e}` : '')) : []), name && at ? `o\n${moref}\n${name}\n${at}` : ''] });
    }
    dropRepeats(twice);
  } else if (kind === 'idrac') {
    const all = idrac.filter((d) => d?.id);
    const info = new Map(all.map((d) => { const p = place('idrac:', { host: d.host, corp: d.vcenterId }); return [d, { ...p, id: record(`idrac:${d.id}`, p.seat), at: idracAddr(d.host) }]; }));
    const dups = idracRepeats(all, info, { dcOf: dcIdOf, dcKnown, vcKnown, vcSame: vcSameOf(vcOf), execOf: (vcenterId) => execOfIdrac(execMap, { vcenterId }) }, namedIps, execMap);
    for (const d of all) {
      const { exec, corp: vcenterId, id, at } = info.get(d);
      // 평문(http://)으로 등록된 iDRAC 은 통로 없음(v3.116 점검 C2) — 후보 값(Basic) · 새 값(PATCH)을 평문으로 보내지 않는다. 사유는 따로(등록값을 https 로 고치면 된다).
      const plain = at?.plain === true;
      const ome = d.type === 'ome';   // 같은 등록부의 OME 관리 서버 — iDRAC 통로(Redfish 계정 변경)의 대상이 아니다(v3.141 H16)
      const stuck = execReason(exec);
      const vague = at?.bad === true;   // 0 을 채운 칸 · 빠진 칸 — 다른 주소로 접속할 수 있다(v3.141 반증 E-2)
      const ok = !ome && !!at && !plain && !vague && !stuck;
      const dup = ok ? dups.get(d) || null : null; const main = dup && info.get(dup.main);
      const why = dup ? (dup.stuck ? execReason(main.exec) : dup.clash ? 'duplicate-unsure' : 'duplicate-address') : ok ? '' : ome ? 'not-idrac' : plain ? 'idrac-plain-http' : !at ? 'no-channel' : vague ? 'bad-address' : stuck;
      if (dup && !dup.clash && !dup.stuck) others.push([main.id.key, id.reg]);
      rows.push(base({ ...id, kind: 'idrac', family: 'device', channel: ok && !dup ? 'idrac' : 'none', noChannel: why, name: s(d.name || d.host), hostName: s(d.name || d.host), ip: s(d.host, 255), vcenterId, exec, account: s(d.username, 32), ad: 'unknown', adDc: null, ...(dup ? { dupOf: main.id.key, dupName: s(dup.main.name || dup.main.host), ...(dup.clash ? { dupClash: true } : {}), ...(dup.stuck ? { dupStuck: true } : {}) } : {}) }));
    }
  }
  // 같은 서버의 두 통로(v3.118) — 대상 행에 짝을 싣는다(`twin: { key, name, hostName } | null` · 표시와 회차의 ref 가 쓴다). 통로 없는 대상(중복 등록 포함)은 짝이 아니다.
  const twins = kind === 'os' ? twinIndex(rows) : new Map();
  for (const r of rows) r.twin = twins.get(r.key) || null;
  // 겹쳐서 뺀 줄에 사람이 한 LAPS 지정은 남은 줄에도 쓴다 — 두 줄 가운데 어느 쪽에 지정했든 LAPS 가 관리하는 계정은 바꾸지 않는다. 남은 줄에 한 지정이 먼저 · 여럿이 어긋나면 LAPS 쪽 · 종류 지정은 옮기지 않는다(그 줄의 판정이 바뀐다).
  const said = new Map(); for (const [to, reg] of others) { const v = lapsMark(reg); if (v != null) said.set(to, said.get(to) || v); }
  if (said.size) for (const r of rows) if (said.has(r.key) && lapsMark(r.reg) == null) r.laps = said.get(r.key);
  return rows;
}

/** 범위 고르기(순수) — 법인 · 종류 · 내가 고른 서버 · AD 가입 여부 · VM 폴더. */
export function filterTargets(rows, scope = {}) {
  const vc = Array.isArray(scope.vcenterIds) && scope.vcenterIds.length ? new Set(scope.vcenterIds.map(String)) : null;
  const kinds = Array.isArray(scope.kinds) && scope.kinds.length ? new Set(scope.kinds) : null;
  const keys = Array.isArray(scope.keys) && scope.keys.length ? new Set(scope.keys.map(String)) : null;
  const adWant = scope.ad === 'joined' || scope.ad === 'unjoined' ? scope.ad : null;
  const folder = scope.folder && typeof scope.folder.path === 'string' ? { vc: String(scope.folder.vcenterId || ''), path: scope.folder.path } : null;
  return rows.filter((r) => {
    if (keys) return keys.has(r.key);
    if (vc && !vc.has(r.corp)) return false;
    if (kinds && !kinds.has(r.kind)) return false;
    if (adWant && r.ad !== adWant) return false;                     // '모름' 은 어느 쪽에도 넣지 않는다
    if (folder) {
      if (r.corp !== folder.vc) return false;
      // 최상위('')는 그 vCenter 의 VM 전부다 — 폴더를 모르는 VM 도(v3.141 H14: 화면은 최상위 수에 세는데 회차에는 말없이 빠졌다). 하위 폴더에는 넣지 않는다(그 폴더인지 모른다).
      if (folder.path === '') return String(r.kind || '').startsWith('vm-');
      if (typeof r.folderPath !== 'string' || !(r.folderPath === folder.path || r.folderPath.startsWith(`${folder.path}/`))) return false;
    }
    return true;
  });
}

/* ── 말없이 빠지는 서버(v3.141 H7 · H8 · H9) ─────────────────────────────────
 * 이 기능은 목록에 있는 서버만 바꾼다. 목록에 **없는** 서버는 화면 어디에도 나오지 않아 '전부 바꿨다' 로 읽힌다 — 아는 만큼 `gaps` 로 따로 알린다(목록 · 기존 칸은 그대로).
 *  · corps     등록돼 있는데 지금 자료가 없거나 믿을 수 없는 vCenter. why 는 고정 코드:
 *              disabled(수집 끔) · pending(첫 수집 전 · 엣지 자료 없음) · unreachable · maintenance(점검 중) · initial(포탈을 막 켬 — 아직 초기값) ·
 *              stale(자료가 목록에 들어 있으나 지금 것이 아니다 — 연결 실패 뒤 · 점검 중에 이어 쓰는 직전 자료 포함). 정상인데 VM 이 0대인 vCenter 는 빈틈이 아니다.
 *  · physical  { known, missing, sample } — 서버 분석이 아는 물리 서버(known) 가운데 서버 등록부 · 추가 대상과 이름 · 주소로 **이어지지 않은** 수(missing)와 그 이름(sample — 스무 대까지).
 *              '등록돼 있지 않다' 는 단정이 아니다(다른 이름 · 다른 주소로 등록돼 있을 수 있다).
 *  · edgeIdrac { count } — 엣지가 보고한 iDRAC 가운데 중앙 등록부에 없는 수(iDRAC 회차는 중앙 등록부만 바꾼다).
 *  못 읽은 것은 null 이다(0 이 아니다). 일부 출처(엣지 · OME)만 아직 못 읽었으면 센 만큼에 `partial: true` 를 붙인다 — 실제는 더 많을 수 있어, 그때의 0 은 '빠진 것 없음' 이 아니다.
 *  어느 것도 목록 만들기를 막지 않는다.
 */
const GAP_SAMPLE = 20;
/** @param {{kind:string, vcenters:object[], snap:object, initial?:boolean}} p @returns {Array<{id:string, name:string, why:string}>}(순수) */
export function corpGapsOf({ kind, vcenters = [], snap = {}, initial = false }) {
  if (kind !== 'os' && kind !== 'esxi') return [];
  const have = new Set(); for (const x of (kind === 'os' ? snap.vms : snap.hosts) || []) if (x?.vcenterId != null) have.add(String(x.vcenterId));
  const state = new Map((snap.vcenters || []).filter((v) => v && v.id != null).map((v) => [String(v.id), v]));
  const unread = unreadVcenterReasons(snap);
  const out = [];
  for (const v of vcenters) {
    const id = String(v.id); const st = state.get(id); const bad = unread.get(id);
    const why = v.enabled === false || st?.status === 'disabled' ? 'disabled' : have.has(id) ? (bad ? 'stale' : '') : bad || (initial ? 'initial' : !st || st.status === 'pending' ? 'pending' : '');
    if (why) out.push({ id, name: s(v.name || v.id, 120), why });
  }
  return out;
}
/** 서버 분석의 물리 서버 행 → 그 서버의 다른 이름들(운영체제 이름 · 주소). 행에는 이름 하나뿐이라 등록부 · 엣지 목록에서 id 로, 없으면(엣지 · OME 가 준 행) 서비스 태그로 찾는다(순수). OME 는 관리 서버라 쓰지 않는다. */
export function fleetNamesOf({ registry = [], remote = [] }) {
  const byId = new Map(); const byTag = new Map();
  const put = (id, d) => { if (!d || d.type === 'ome') return; byId.set(id, d); const tag = lc(d.serviceTag); if (DELL_TAG.test(tag) && !byTag.has(tag)) byTag.set(tag, d); };
  for (const d of registry) put(String(d.id), d);
  for (const d of remote) put(`remote:${d.collectorId}:${d.id}`, d);
  return (b) => { const d = byId.get(String(b.serverId)) || byTag.get(lc(b.serviceTag)); return d ? hostNamesOf(d) : []; };
}
/**
 * 물리 서버 대조(순수). fleet = 서버 분석의 물리 서버 행 · registered = 서버 등록부 + 추가 대상({ vcenterId, name, host }) · namesOf = `fleetNamesOf` · partial = 못 읽은 출처가 있다.
 *  hostsKnown(호스트 목록을 아는 법인) 밖의 행은 세지 않는다 — ESXi 를 받치는 서버인지 물리 서버인지 가를 수 없다(그 법인은 corps 에 나온다). 엣지가 물리 서버로 확정해 올린 행 · 법인이 없는 행은 센다.
 */
export function physicalGapsOf({ fleet, registered, namesOf, hostsKnown, partial = false }) {
  const find = nameIndex(registered.map((b) => ({ vcenterId: b.vcenterId, names: [b.name, b.host] })));
  const rows = fleet.filter((b) => b.source === 'edge' || !b.vcenterId || hostsKnown.has(String(b.vcenterId)));
  const left = rows.filter((b) => !find(b.vcenterId, [b.name, ...namesOf(b)]));
  return { known: rows.length, missing: left.length, sample: left.map((b) => s(b.name, 80)).sort().slice(0, GAP_SAMPLE), ...(partial ? { partial: true } : {}) };
}
/** 엣지만 아는 iDRAC 의 수(순수) — 같은 장비 = 서비스 태그가 같거나, 주소 · 포트가 같고 법인이 어긋나지 않는다(법인마다 사설 대역이 겹친다). OME 는 iDRAC 이 아니다. */
export function edgeIdracGapsOf({ remote, central }) {
  const tags = new Set(); const at = new Map();
  const addrOf = (d) => { const a = idracAddr(d.host); return a ? `${a.addr}\n${a.port}` : ''; };
  for (const d of central) {
    if (!d || d.type === 'ome') continue;
    const tag = lc(d.serviceTag); if (DELL_TAG.test(tag)) tags.add(tag);
    const k = addrOf(d); if (k) at.set(k, [...(at.get(k) || []), s(d.vcenterId, 128)]);
  }
  const known = (d) => { const vc = s(d.vcenterId, 128); return tags.has(lc(d.serviceTag)) || (at.get(addrOf(d)) || []).some((x) => !x || !vc || x === vc); };
  return { count: remote.filter((d) => d && d.type !== 'ome' && !known(d)).length };
}
async function loadPhysicalGaps({ snap, initial, registered }) {
  try {
    const [R, { allRemoteServers }, { getFleetInventory }, { snapMemo }, { fleetRev }] = await Promise.all([
      import('../idrac/registry.js'), import('../collector/remoteInventory.js'), import('../insights/fleetInventory.js'), import('../util/snapCache.js'), import('../insights/fleetRev.js')]);
    if (initial || R.registryLoadError?.()) return null;   // ESXi 목록이 아직 없으면 그 서버들의 iDRAC 이 전부 물리 서버로 보이고, 등록부를 못 읽었으면 아는 수가 줄어든다 — 둘 다 모름
    // 서버 분석 화면(routes/insights.js)과 **같은 캐시**(같은 이름 · 같은 열쇠)를 쓴다 — 첫 계산이 물리 2,500대에서 60ms 남짓 막는다(부를 때마다 만들지 않는다)
    const inv = await snapMemo('fleet', `${snap.generatedAt}|${fleetRev()}`, 60_000, async () => getFleetInventory(snap));
    if (!Array.isArray(inv?.bareMetal)) return null;
    const hostsKnown = new Set((snap.vcenters || []).filter((v) => v?.status === 'connected').map((v) => String(v.id))); for (const h of snap.hosts || []) if (h?.vcenterId != null) hostsKnown.add(String(h.vcenterId));
    // ghostBlocked = 함대 목록이 이번에 못 읽은 출처 종류(판정은 fleetInventory.fleetKeySources 하나). 'vcenter'(호스트 목록을 모르는 법인)는 위에서 뺐고 corps 가 알린다
    return physicalGapsOf({ fleet: inv.bareMetal, registered, namesOf: fleetNamesOf({ registry: R.loadRegistryShared(), remote: allRemoteServers() }), hostsKnown, partial: (inv.summary?.ghostBlocked || []).some((x) => x !== 'vcenter') });
  } catch { return null; }
}
async function loadEdgeIdracGaps(central) {
  try {
    const [RI, C, { isPullTarget }] = await Promise.all([import('../collector/remoteInventory.js'), import('../collector/registry.js'), import('../collector/pullTarget.js')]);
    const cols = C.loadCollectors(); const sent = (c) => RI.hasCollectorServers(c.id); const pulls = cols.filter(isPullTarget);
    if (C.registryLoadError() || (pulls.length && !pulls.some(sent))) return null;   // 등록부를 못 읽었거나 아직 한 곳도 보내지 않았다 — 모름
    const partial = cols.some((c) => isPullTarget({ ...c, enabled: true }) && !sent(c));   // 아직 보내지 않은 곳 · 꺼 둔 곳이 있다 — 그곳의 iDRAC 은 모른다
    return { ...edgeIdracGapsOf({ remote: RI.dedupRemoteServers(RI.allRemoteServers()), central }), ...(partial ? { partial: true } : {}) };
  } catch { return null; }
}

/**
 * AD 목록(법인 → adCorp) — 법인 하나씩 읽고 사이에 양보한다(v3.141 — 재현: 5.6만 행을 한 번에 읽어 그동안 포탈 전체가 멈췄다).
 * 표지('끝까지 읽음')와 컴퓨터 목록은 **같은 동기 구간**에서 읽는다 — 양보하는 사이에 '목록 읽기' 가 끼면 옛 표지와 새 목록이 섞여 '미가입' 을 잘못 말한다.
 */
async function loadAdLists(db, jparse) {
  const out = new Map(); const turn = createYielder(15);
  for (const { corp } of db.all('SELECT corp FROM ad_links ORDER BY corp')) {
    await turn();
    const link = db.get('SELECT cfg, complete FROM ad_links WHERE corp = ?', corp); if (!link) continue;
    const a = { complete: false, names: new Map(), dns: new Map() };
    for (const c of db.all('SELECT name, dns, dc, laps FROM ad_computers WHERE corp = ?', corp)) {
      a.names.set(c.name, c);
      // dNSHostName 도 대조 열쇠로(전체 · 첫 마디) — 컴퓨터 이름이 15자로 잘린 서버를 긴 이름으로 찾는다. 먼저 넣은 것을 덮지 않는다.
      const d = lc(c.dns); if (d) { if (!a.dns.has(d)) a.dns.set(d, c); const h = d.split('.')[0]; if (h && !a.dns.has(h)) a.dns.set(h, c); }
    }
    a.complete = adListWhole({ complete: link.complete, baseDn: jparse(link.cfg, {}).baseDn, count: a.names.size });
    out.set(corp, a);
  }
  await turn();
  return out;
}

/* ── 등록부 읽기 — 대상 목록(`loadTargets`)과 지금의 담당(`execNow`)이 같이 쓴다. 못 읽으면 던진다(빈 목록으로 답하지 않는다). ── */
const NO_LIST = '대상 목록을 만들지 않습니다'; const NO_START = '어디서 실행할지 확인할 수 없어 시작하지 않습니다';
const unreadable = (what, then) => Object.assign(new Error(`${what} 등록부를 읽지 못했습니다 — ${then}`), { status: 503, code: 'registryUnreadable' });
/**
 * 등록부를 읽는 모듈들 — 늦게 부른다(순환 import 를 만들지 않게). 부른 뒤로는 **양보 없이** 읽는다: 등록부 · 담당 · 인벤토리가 한 시점의 것이고, 도는 회차가 엣지의 인출 요청 안에서
 *  담당을 다시 볼 수 있다(`execNow().again` — 그 자리에서는 기다릴 수 없다).
 */
async function regDeps() {
  const [{ config, loadVcenterConfig }, { listInventory }, { execTargets }, { demoNow }, { targetsNow }, path, { fileMissing }, { isDemoId }, BM, IR, { store }] = await Promise.all([
    import('../config.js'), import('../central/inventory.js'), import('../vmclone/dispatch.js'), import('./demoMode.js'), import('../vmclone/opDispatch.js'), import('node:path'), import('../util/fileMissing.js'),
    import('../mock/demo/storage.js'), import('../bmstor/registry.js'), import('../idrac/registry.js'), import('../store.js')]);
  return { config, loadVcenterConfig, listInventory, execTargets, demoNow, targetsNow, path, fileMissing, isDemoId, BM, IR, store, Demo: demoNow() ? await import('../mock/demo/pwrotate.js') : null };
}
/** 법인(vCenter) 등록부와 그 담당. 비밀번호를 보낼 곳이라 담당은 **확인된** 엣지만이다(`trusted` — v3.141 반증 D-3). 데모(mock)는 등록부 파일이 비어 있어, 복제 작업과 같은 조립(`targetsNow`)으로 수집 스냅샷의 vCenter 를 채운다. */
function corpsNow(D, then = NO_LIST) {
  const { demoNow } = D; const cfg = D.loadVcenterConfig();
  if (!cfg.file && !D.fileMissing(D.path.join(D.config.configDir, 'vcenters.json'))) throw unreadable('vCenter', then);   // 134회차: '정말 없는가' 는 ENOENT 만 — 확인 못 함은 '있다' 로 보고 던진다
  if (demoNow()) { const now = D.targetsNow(); return { vcenters: now.vcenters, execMap: now.targets, owners: new Map(), demo: true, demoExtras: (vms) => D.Demo?.demoTwinExtras(vms, now.targets) || [] }; }
  const vcenters = cfg.vcenters || []; const inv = D.listInventory();
  return { vcenters, execMap: D.execTargets(vcenters, inv, { mock: false, trusted: true }), owners: new Map(inv.map((x) => [String(x.vcenterId), x.verifiedAgent || x.agent])), demo: false };
}
/**
 * 엣지마다 지금 맡은 것으로 **보이는** 법인 — 이름(소문자) → Map(법인 번호 → 그 vCenter 의 고유 번호 · 모르면 ''). 확인된 담당만이 아니라 등록부가 그 엣지라고 한 법인(어긋났거나 확인되지 않은 것도)과, 어긋난 법인의 자료를 실제로 올린 엣지까지다.
 *  회차를 만들 때 적어 두고(`cfg.edges` — [이름, 법인, 고유 번호] 의 목록), 물리 서버로 보내기 직전에 견준다(`sameEdgeOf`). seat = 그 법인의 vCenter 가 어느 것인가(`vcSeatsNow().go`)
 */
function edgeCorps(corps, seat) {
  const out = new Map();
  const add = (name, id) => { const k = lc(name); if (!k) return; if (!out.has(k)) out.set(k, new Map()); out.get(k).set(id, seat(id)?.vcUuid || ''); };
  for (const [id, tg] of corps.execMap) { add(tg?.agent, String(id)); if (tg?.where === 'conflict') add(corps.owners.get(String(id)), String(id)); }
  return out;
}
const edgeList = (D, corps) => [...edgeCorps(corps, vcSeatsNow(D, corps).go)].flatMap(([name, m]) => [...m].map(([id, uuid]) => [name, id, uuid]));
/** 지금의 엣지 목록 — 앞 판이 만든 회차에 적을 때(runner.js `noteOldEdges`). */
export async function edgesNow() { const D = await regDeps(); return edgeList(D, corpsNow(D)); }
/**
 * 적힌 이름이 회차를 만들 때의 **그 엣지**인가(순수) — 물리 서버의 등록 줄은 엣지를 이름으로만 적는다. 엣지를 바꾸거나 이름을 고치며 그 이름을 다른 법인의 엣지가 이어받으면, 같은 사설 주소의 남의 서버를 바꾸고
 *  이 법인의 비밀번호가 다른 법인으로 간다(3차 Z-D1 · 4차 재현: 등록값으로 담당을 정한 법인에서는 주기 재검증만으로도 갔다). 이름이 넘어갔다는 표지는 하나다 — **그때 맡지 않던 법인을 맡고 있다**(이 서버의 법인은 빼고).
 *   · 새로 맡은 법인이 없으면 같은 엣지다. 이 서버의 법인을 다른 엣지에 넘긴 것만으로는 막지 않는다(재현: 한 회사의 두 엣지가 법인을 나눠 맡으면 앞 엣지로만 닿는 ‘결과 모름’ 서버를 확인할 길이 없었다)
 *   · 새로 맡은 법인이 있어도 지금도 이 서버의 법인을 맡는 것이 **확인되면** 같은 엣지다(법인을 하나 더 맡았다). 처음부터 다른 법인의 엣지를 적은 줄이면 그 엣지가 그때 맡던 법인으로 본다
 *   · 그 밖은 모른다 — 어긋난 채 두었거나 법인의 등록을 지운 것도 확인된 것이 아니다
 *  앞 판이 만든 회차에는 올린 뒤의 목록을 적는다(runner.js `noteOldEdges`) — 그 전에 넘어간 이름은 알 수 없다. 두 법인이 모두 그 엣지로 보일 때도 가릴 수 없다. 목록이 아직 없으면 견줄 것이 없어 적힌 대로다.
 * @param {Array<[string,string,string]>|undefined} edges 회차에 적힌 목록 @param {Map<string, Map<string,string>>} mine 지금(`edgeCorps`) @param {(name:string, corp:string) => boolean} holds 그 엣지가 그 법인의 확인된 담당인가
 * @returns {{same:(name:string, corp:string) => boolean, gone:(name:string, corp:string) => boolean}} gone = 그때 이 법인을 맡던 엣지인데 지금은 어느 법인에서도 보이지 않는다
 */
export function sameEdgeOf(edges, mine, holds) {
  if (!Array.isArray(edges)) return { same: () => true, gone: () => false };
  const then = new Map(); for (const [name, corp, uuid] of edges) { if (!then.has(name)) then.set(name, new Map()); then.get(name).set(corp, uuid); }
  const none = new Map(); const memo = new Map();
  const judge = (name, corp) => {
    const had = then.get(name) || none; const known = new Set(had.values());   // 번호를 바꿔 다시 등록한 같은 vCenter 는 새 법인이 아니다
    if (![...(mine.get(name) || none)].some(([id, uuid]) => id !== corp && !had.has(id) && !(uuid && known.has(uuid)))) return true;
    return holds(name, corp) || (!had.has(corp) && [...had.keys()].some((id) => holds(name, id)));
  };
  return {
    same: (name, corp) => { const k = `${name}\n${corp}`; if (!memo.has(k)) memo.set(k, judge(name, corp)); return memo.get(k); },
    gone: (name, corp) => then.get(name)?.has(corp) === true && !mine.has(name),
  };
}
/**
 * 실제 모드에서 등록부에 **남아 있는 데모 등록**(번호 `mock-`)인가 — 데모로 쓰던 포탈을 실제로 바꿔도 두 등록부의 데모 줄은 남는다. 주소가 지어낸 것이라(공인 주소도 있다) 대상에 넣으면 남의 서버로
 *  후보 비밀번호가 나간다(v3.141 2차 반증 재현 — iDRAC 1,200대 · 서버 24대). 두 폴러도 이 번호를 건너뛴다(`idrac/registry.js` · `bmstor/poller.js`).
 */
const demoLeft = (D) => (D.demoNow() ? () => false : D.isDemoId);
/** 서버 등록부의 줄(비밀번호 없이 — 여기서는 어디에 있는 서버인지만 본다. 키볼트의 값을 대수만큼 풀지 않는다). */
function loadBm(D, then = NO_LIST) {
  const fake = demoLeft(D);
  if (D.BM.registryLoadError?.()) throw unreadable('서버', then);   // v3.141: 예전에는 빈 목록이 와서 물리 서버가 말없이 빠졌다(재현)
  return D.BM.listBmServers().filter((b) => !fake(b?.id));
}
/** 추가 대상. 데모(mock)는 '같은 서버' 짝 한 쌍이 보이게 켜진 Linux VM 하나와 같은 주소의 등록 서버 줄을 더한다(v3.118 · 메모리만 · 실제 설치에서는 타지 않는다). */
function loadExtra(db, { demoExtras }, snap) {
  const live = db.all('SELECT id, corp, kind, name, host, port, agent FROM extra_targets');
  if (demoExtras) for (const x of demoExtras(snap.vms || [])) live.push(x);   // 데모 줄은 데모 모드에서만(corpsNow 의 한 갈래)
  return live;
}
function loadIdracs(D, then = NO_LIST) {
  const fake = demoLeft(D);
  if (D.IR.registryLoadError?.()) throw unreadable('iDRAC', then);
  return D.IR.loadRegistryShared().filter((d) => !fake(d?.id)).map(({ password: _p, ...r }) => r);
}

/**
 * 앞 판의 회차가 다룬 VM · ESXi 가 **지금 어느 vCenter 의 것인지** 적는다(`oldRecs.fillOldVms` — 앞 판의 줄에는 신원이 없다). 목록이 준비된 뒤 한 번이다: 첫 수집 전이면 하지 않는다(고유 번호를 모른다).
 *  부르는 곳 = 대상 목록 · 담당 맞추기 · 주기 틱. 그 전에 vCenter 를 다시 세웠거나 등록을 지웠으면 알 수 없다 — 모르는 채로 둔다.
 */
export async function settleOldVms(db, corps = null) {
  if (!oldVmsLeft(db)) return;
  const D = await regDeps(); const { store } = D; const at = corps || corpsNow(D); const snap = snapNow(D, at.demo);
  if (snap.initial === true || store.beforeFirstCollection?.() === true) return;
  const seat = vcSeatsNow(D, at).list; const known = new Set(at.vcenters.map((v) => String(v.id))); const uuid = new Map((snap.vms || []).map((vm) => [`vm:${vm?.id}`, vm?.instanceUuid]));
  await fillOldVms(db, (key, corp) => (known.has(String(corp)) ? seat(corp, uuid.get(key)) : null));
}

/**
 * 지금 등록부로 다시 정한 실행 위치(v3.141 반증 D-4 — 재현: 회차를 만든 뒤 담당 엣지가 바뀌어도 회차에 적힌 옛 엣지로 후보 · 새 비밀번호가 갔다).
 *  실행기가 점검 · 단계 · 검증을 시작할 때 회차에 적힌 위치와 견준다(`sameExec`). 대상 목록은 조립하지 않는다 — 등록부 · 담당만 읽는다(2만 대 회차의 시작에서 불린다).
 * @param {'os'|'esxi'|'idrac'|''} [kind] 회차 종류 — 그 종류가 쓰는 등록부만 읽고, 못 읽으면 여기서 던진다(`loadTargets` 와 같은 503).
 *   주지 않으면 다 읽는다: vCenter 등록부는 여기서 던지고, 물리 서버 · iDRAC 등록부의 오류는 **그 줄을 물을 때** 던진다(서버 OS 회차를 iDRAC 등록부 때문에 막지 않는다)
 *  회차를 만든 뒤 지웠거나 **다른 서버의 주소로 고친** 등록이면 등록부의 줄은 이 서버의 것이 아니다 — 회차에 적힌 엣지 이름 · 법인으로 지금의 담당을 정한다(적힌 옛 엣지로 가지 않게).
 *  VM · ESXi 는 vCenter 를 거쳐 가므로, 그 번호가 **다른 vCenter** 를 가리키게 됐으면 갈 길이 없다(`other-server`). 접속한 자리에서도 고유 번호를 견주지만(chEsxi.js · chGuest.js) 고유 번호를 모르는 vCenter 와 견주지 않는 옛 판본 엣지는 여기서만 걸린다.
 *    앞 판이 만든 회차의 줄에는 vCenter 의 신원이 없다 — 원장의 기록이 아는 것으로 견준다(`settleOldVms`).
 *  돌려준 함수의 `again()` = 지금 등록부로 다시 만든 같은 함수(**동기** — 회차가 도는 동안 담당이 바뀌었는지 실행기가 본다. 못 읽으면 던진다).
 * @param {Array<[string,string,string]>} [edges] 회차를 만들 때 엣지마다 맡던 법인(`cfg.edges`) — 적힌 엣지 이름이 그 뒤 다른 법인으로 넘어갔는지 견준다(`sameEdgeOf`)
 * @returns {Promise<((t:{key:string, corp?:string, ref?:string|object}) => ({exec:string, reason:string}|null)) & {again:Function}>} t = 회차의 대상 줄 · reason = 실행할 곳을 못 정한 사유 코드(정했으면 '') · null = 알 수 없는 줄(v3.122 까지의 회차 — 지운 등록)
 */
export async function execNow(kind = '', edges = undefined) {
  const D = await regDeps(); const { pwDb, jparse } = await import('./db.js'); const db = await pwDb(); await settleOldVms(db, corpsNow(D, NO_START));
  let recs = null; const known = (key) => (recs ??= new Map(db.all("SELECT key, vc_uuid AS vcUuid, vc_addr AS vcAddr FROM recs WHERE vc_uuid != '' OR vc_addr != ''").map((r) => [r.key, r]))).get(key) || {};   // 앞 판의 회차에서만 읽는다(한 번에 — 대상 수만큼 조회하지 않는다)
  const again = () => Object.assign(placesNow(D, { db, jparse, kind, known, edges }), { again });
  return again();
}
function placesNow(D, { db, jparse, kind, known, edges }) {
  const corps = corpsNow(D, NO_START); const { execMap } = corps; const fake = demoLeft(D); const place = regPlaces(execMap); const vcNow = vcSeatsNow(D, corps).go;
  const rows = new Map(); const bad = new Map();   // rows = 등록 번호 → 등록 줄(실행 위치 · 접속처는 물을 때 정한다 — 도는 회차는 한 번에 몇 대만 묻는다) · bad = 머리말 → 그 등록부를 못 읽은 오류
  const fill = (k, pre, read) => { if (kind && k !== kind) return; try { for (const o of read()) rows.set(`${pre}${o.id}`, o); } catch (e) { if (kind) throw e; bad.set(pre, e); } };
  fill('os', 'bm:', () => loadBm(D, NO_START));
  fill('os', 'x:', () => loadExtra(db, corps, D.store.get() || {}));
  fill('idrac', 'idrac:', () => loadIdracs(D, NO_START));
  const holds = (name, corp) => { const tg = execMap.get(corp); return tg?.where === 'edge' && lc(tg.agent) === name; }; const edge = sameEdgeOf(edges, edgeCorps(corps, vcNow), holds);
  const say = (exec) => ({ exec, reason: execReason(exec) }); const MOVED = { exec: 'conflict', reason: 'exec-moved' };
  return (t) => {
    const key = String(t?.key ?? ''); const pre = preOf(key); const ref = (typeof t?.ref === 'string' ? jparse(t.ref, {}) : t?.ref) || {};
    if (pre === 'vm:' || pre === 'esxi:') { const was = ref.vcUuid || ref.vcAddr ? ref : known(key); return sameServer({ vcUuid: was.vcUuid, vcAddr: was.vcAddr }, vcNow(t.corp)) ? say(execOfVc(execMap, t.corp)) : { exec: 'none', reason: 'other-server' }; }
    if (bad.has(pre)) throw bad.get(pre);
    const reg = ref.reg || key; const o = rows.get(reg);
    if (fake(reg.slice(pre.length))) return { exec: 'none', reason: 'demo-server' };   // 앞 판이 실제 모드에서 데모 등록으로 만든 회차
    const now = o && place(pre, { host: o.host, agent: o.agent, corp: pre === 'x:' ? o.corp : o.vcenterId });
    const corp = String(t?.corp ?? '');
    // 등록 줄이 있으면 그 줄대로(사람이 그 뒤에 고친 것도) — 적힌 엣지가 이 서버를 보는 그 엣지일 때만이다. 아니면 사람이 고칠 일이다(엣지를 적지 않은 줄은 견줄 이름이 없어 늘 줄대로다)
    if (now && sameServer(now.seat, { host: seatOfReg(pre, { host: ref.host }).host, ...spotOfRow(t) })) { return edge.same(pre === 'idrac:' ? '' : lc(s(o.agent, 64)), corp) ? say(now.exec) : MOVED; }
    if (typeof ref.agent !== 'string' || !PHYS.has(pre)) return null;
    // 등록 줄이 없다 — 회차에 적힌 엣지. 그 이름이 넘어갔거나 이 법인을 맡던 그 엣지가 사라졌으면 이 법인의 지금 담당(확인된 것만)
    const name = lc(ref.agent); const asWas = say(place(pre, { agent: ref.agent, corp: ref.vcenterId }).exec); const lost = !edge.same(name, corp);
    if (!lost && !edge.gone(name, corp)) return asWas;
    const own = execOfVc(execMap, corp); return execKey(own) ? say(own) : lost ? MOVED : asWas;
  };
}
/** vCenter 가 속한 법인 · 지금 있는 법인인가. 법인 목록을 못 읽으면 빈 목록이 와서 모두 ‘모름’ 이다(지운 법인과 같다 — storeEntry.js corpRel). */
const dcSite = async () => {
  const dc = await import('../datacenter/store.js').catch(() => null); let ids = null;
  const known = () => { if (!ids) { try { ids = new Set((dc?.listDatacenters() || []).map((d) => lc(d.id))); } catch { ids = new Set(); } } return ids; };
  return { dcOf: (id) => { try { return dc?.datacenterOfVcenter?.(String(id)) || ''; } catch { return ''; } }, dcKnown: (id) => known().has(lc(id)) };
};
/** 지금 등록부에 있는 vCenter 인가 — true · false(지웠다) · null(등록부를 못 읽었다 — 어느 쪽으로도 단정하지 않는다). vCenter 가 하나도 없는 등록부에서는 가릴 것이 없다(VM 대상이 없다) — 적힌 글자를 그대로 둔다. */
const vcSite = (vcenters) => { const ids = vcenters?.length ? new Set(vcenters.map((v) => String(v.id))) : null; return { vcKnown: (id) => (!vcenters ? null : ids ? ids.has(String(id)) : true) }; };
/** 지금 수집 스냅샷(실제 모드에서는 데모로 채운 것을 걷어 낸다). */
const snapNow = (D, demo) => (demo ? D.store.get() || {} : realSnap(D.store.get() || {}));
/**
 * 등록 항목의 법인 · 실행 위치를 푸는 함수 — **같은 서버 · 같은 장비인가**를 가리는 데만 쓴다(storeEntry.js). 법인 엣지는 한 망이라 실행 위치가 모두 같고, vCenter 의 법인을 모른다. 못 읽으면 ‘모름’ 이다(확실하지 않은 줄에는 적지 않는다).
 *  `vcSame` = 두 번호가 같은 vCenter 의 등록인가(다시 등록한 vCenter — 대상 목록이 두 줄을 한 서버로 볼 때와 같은 판정).
 * @param {{host?:boolean, exec?:boolean}} [o] host = 법인 엣지에서 · exec = 실행 위치까지(iDRAC 만 쓴다)
 */
export async function siteOf({ host = false, exec = false } = {}) {
  const now = await regDeps().then((D) => { const c = corpsNow(D); return { ...c, vcState: host ? null : vcStateOf(snapNow(D, c.demo)) }; }).catch(() => null);
  if (host) return { execOf: () => 'edge', ...vcSite(now?.vcenters) };
  return { ...await dcSite(), ...vcSite(now?.vcenters), ...(now ? { vcSame: vcSameOf(vcGroups(now.vcenters, now.vcState, now.execMap)) } : {}), ...(exec ? { execOf: now ? (vcenterId) => execOfIdrac(now.execMap, { vcenterId }) : (id) => (id ? '' : 'local') } : {}) };
}

const _vmAddrs = new WeakMap();   // 스냅샷 하나에 한 번만 만든다(VM 8,000대)
/**
 * VM 의 **지금 주소** — (등록 번호, 회차에 적힌 주소) → 회차를 만든 뒤 주소를 옮겼으면 { host: 지금 주소, sameIp: 그 주소를 쓰는 다른 켜진 VM(sameIpIndex 의 글자) }, 옮기지 않았거나 모르면 null.
 *   왜: VM 은 주소가 아니라 번호로 로그인하고, 저장 갱신은 같은 주소의 등록 줄을 그 VM 의 것으로 본다. 회차에 적힌 주소로 찾던 판은 그 사이 주소를 내준 VM 의 새 비밀번호로, 그 주소를 물려받은 **다른 서버**의 하나뿐인 저장 비밀번호를 덮었다(재현).
 *   모름 = 목록이 아직 없다 · 그 vCenter 가 끊겼거나 목록이 오래됐다 · 꺼져 있다 · 게스트가 주소를 알려 오지 않는다. 주소가 여럿인 VM 은 그 가운데 하나라도 적힌 주소면 옮긴 것이 아니다. 던지지 않는다.
 */
export async function movedVms() {
  let D; let snap; try { D = await regDeps(); snap = D.store.get(); } catch { return () => null; } if (!snap || typeof snap !== 'object') return () => null;
  let at = _vmAddrs.get(snap);
  if (!at) {
    const now = snapNow(D, D.demoNow()); const state = vcStateOf(now); at = { of: new Map(), by: new Map() }; _vmAddrs.set(snap, at);
    for (const v of now.vms || []) {
      if (!v?.id || v.powerState !== 'POWERED_ON' || v.template) continue; const vc = String(v.vcenterId); const st = state.get(vc);
      const ips = [...new Set([v.ipAddress, ...(Array.isArray(v.ipAddresses) ? v.ipAddresses : [])].map((x) => s(x)).filter((x) => IPV4.test(x)))]; if (!ips.length) continue;
      const me = { reg: `vm:${v.id}`, vc, iu: lc(v.instanceUuid), ips }; if (st?.status === 'connected' && !st.stale) at.of.set(me.reg, me);
      for (const ip of ips) { const l = at.by.get(ip); if (l) l.push(me); else at.by.set(ip, [me]); }
    }
  }
  return (reg, host) => {
    const me = host ? at.of.get(reg) : null; if (!me || me.ips.includes(host)) return null; const ip = me.ips[0];   // 대표 주소가 앞이다
    const others = at.by.get(ip).filter((x) => x !== me && !(me.iu && x.iu === me.iu)); return { host: ip, sameIp: others.some((x) => x.vc === me.vc) ? 'vc' : others.length ? 'any' : '' };
  };
}

/**
 * 데이터 소스가 `auto` 면 수집하지 못한 vCenter 를 데모 데이터로 채운다(store.js — `mock: true`). 그 VM · 호스트는 **가짜**다(번호 · 주소가 실제 다른 서버의 것과 겹칠 수 있다) — 대상에 넣지 않고
 * 그 vCenter 는 '연결 안 됨' 으로 본다(순수 · v3.141). 없으면 받은 그대로 돌려준다.
 * 데모에서 실제로 **막 바꾼** 포탈의 스냅샷은 첫 실제 수집이 끝날 때까지 통째로 데모다(2차 반증 재현 — 그 사이 실제 목록에 데모 VM 5,991대가 나왔다. 번호가 실제 VM 의 것과 겹치면 다른 서버를 바꾼다) — '아직 수집 전' 으로 본다.
 */
export function realSnap(snap) {
  if (snap.source === 'mock') return { ...snap, initial: true, vcenters: [], hosts: [], vms: [] };
  const fake = new Set((snap.vcenters || []).filter((v) => v?.mock === true).map((v) => String(v.id)));
  if (!fake.size) return snap;
  const real = (list) => (list || []).filter((x) => !fake.has(String(x?.vcenterId)));
  return { ...snap, vms: real(snap.vms), hosts: real(snap.hosts), vcenters: snap.vcenters.map((v) => (fake.has(String(v?.id)) ? { id: v.id, name: v.name, status: 'unreachable' } : v)) };
}
/**
 * 수집 — 지금의 인벤토리 · 등록부 · DB 에서 대상 목록을 만든다. 등록부를 못 읽었으면 던진다(빈 목록으로 답하지 않는다).
 *  partial = 세기만 하는 화면(정책 현황)의 읽기 — 서버 등록부를 못 읽었으면 물리 서버를 빼고 답하고 `noRegistry: true` 로 알린다(뺐다는 것은 부른 쪽이 말한다). 회차를 만드는 길에서는 쓰지 않는다.
 *  edges = 엣지마다 지금 맡은 것으로 보이는 법인(서버 OS 회차만 · 그 밖은 null) — 회차가 적어 두고 나중에 그 이름이 넘어갔는지 견준다(`sameEdgeOf`).
 *  vcState = 수집 상태 · waiting = VM 목록이 아직 없는 vCenter 가 있는 실행 위치 · dc = 같은 서버인지 가릴 재료(`siteOf` 와 같은 꼴) — 앞 판의 회차에 없는 칸을 채울 때 쓴다(oldRefs.js).
 * @returns {Promise<{rows:object[], vcenters:Array<{id:string,name:string}>, execMap:Map<string,object>, vcState:Map<string,object>, waiting:Set<string>, dc:object, noRegistry:boolean, gaps:{corps:Array<{id:string,name:string,why:string}>, physical:{known:number,missing:number,sample:string[],partial?:true}|null, edgeIdrac:{count:number,partial?:true}|null}, edges:Array<[string,string,string]>|null}>}
 */
export async function loadTargets(kind = 'os', { partial = false } = {}) {
  const [D, { pwDb, jparse }, dcs] = await Promise.all([regDeps(), import('./db.js'), dcSite()]);
  const db = await pwDb(); const { store } = D;
  // AD 목록은 OS 회차만 쓴다(ESXi · iDRAC 회차와 법인 이름만 필요한 조회는 읽지 않는다 — v3.141). 이것과 기록 번호 표는 나눠 읽으며 양보하므로 **먼저** 읽고, 그 뒤의 등록부 · 인벤토리 · 지정은 한 시점의 것으로 모은다.
  const ad = kind === 'os' ? await loadAdLists(db, jparse) : new Map(); const turn = createYielder(15);
  await settleOldVms(db); const recs = await loadRecs(db, kind);
  const corps = corpsNow(D); const { vcenters, execMap, demo } = corps; const dc = { ...dcs, ...vcSite(vcenters) };
  const snap = snapNow(D, demo); const initial = snap.initial === true || store.beforeFirstCollection?.() === true;
  const marks = new Map(db.all('SELECT key, kind, laps FROM marks').map((m) => [m.key, m]));
  const noRegistry = partial && kind === 'os' && !!D.BM.registryLoadError?.();
  const bm = kind === 'os' && !noRegistry ? loadBm(D) : []; const idrac = kind === 'idrac' ? loadIdracs(D) : [];
  const extra = kind === 'os' ? loadExtra(db, corps, snap) : [];
  // 다른 접근 경로(v3.95) — OS · ESXi 회차는 iDRAC 등록부를 읽어 '등록된 iDRAC 이 있는가' 를 본다. 못 읽어도 대상 목록은 만든다(그 칸만 '확인 못 함').
  let idracAlt = null;
  if (kind === 'os' || kind === 'esxi') {
    try { const R = D.IR; const fake = demoLeft(D); if (!R.registryLoadError?.()) idracAlt = R.loadRegistryShared().filter((d) => !fake(d?.id)).map((d) => ({ type: d.type, name: d.name, hostNames: d.hostNames, serviceTag: d.serviceTag, vcenterId: d.vcenterId }));
      // 엣지가 보고한 iDRAC(원격 서버 목록)도 색인에 넣는다 — 못 읽으면 로컬만으로(엣지 대상은 위에서 확인 못 함으로 남는다)
      try { const { allRemoteServers } = await import('../collector/remoteInventory.js'); for (const d of allRemoteServers().slice(0, 20000)) if (d) idracAlt.push({ type: d.type, name: d.name, hostNames: d.hostNames, serviceTag: d.serviceTag, vcenterId: d.vcenterId }); } catch { /* 로컬만 */ } } catch { idracAlt = null; }
  }
  const vcState = vcStateOf(snap);
  // 재시작 직후에는 아직 한 번도 수집하지 않은 vCenter 의 VM 이 목록에 없다 — 그동안은 ‘겹치지 않는다’ 고 하지 않는다. 해 봤는데 닿지 않는 vCenter 는 기다리지 않고, 기다림에도 끝을 둔다(vCenter 하나가 다른 VM 의 저장을 막지 않게).
  const unread = process.uptime() >= VC_WAIT_S ? [] : initial ? vcenters.map((v) => String(v.id)) : [...vcState].filter(([, v]) => v.status === 'pending' && !v.stale).map(([id]) => id);
  const waiting = new Set(unread.map((id) => execOfVc(execMap, id)));
  await turn();   // 여기까지 모은 것으로만 조립한다(양보하는 사이에 바뀐 것은 다음 조회에 나온다)
  const rows = composeTargets({ kind, idracAlt, vcState, waiting, vms: snap.vms || [], hosts: snap.hosts || [], vcenters, execMap, bm, extra, recs, idrac, marks, ad, winrmPort: winrmPortOf(), demo, ...dc, namedIps: D.IR.namedHostIps });
  await turn();
  const gaps = {
    corps: corpGapsOf({ kind, vcenters, snap, initial }),
    physical: kind === 'os' && !noRegistry ? await loadPhysicalGaps({ snap, initial, registered: [...bm, ...extra.map((x) => ({ vcenterId: x.corp, name: x.name, host: x.host }))] }) : null,
    edgeIdrac: kind === 'idrac' ? await loadEdgeIdracGaps(idrac) : null,
  };
  return { rows, vcenters: vcenters.map((v) => ({ id: String(v.id), name: s(v.name || v.id, 120) })), execMap, vcState, waiting, dc, noRegistry, gaps, edges: kind === 'os' ? edgeList(D, corps) : null };
}
