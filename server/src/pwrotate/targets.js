/**
 * pwrotate/targets.js — 대상 목록(순수 조립 + 얇은 수집).
 *
 *  · VM 은 vCenter 인벤토리(store)에서, 물리 Linux 는 베어메탈 스토리지 등록부(bmstor) + 사람이 넣은 추가 대상에서, iDRAC 은 iDRAC 등록부에서, ESXi 는 호스트 인벤토리에서.
 *  · **모르는 것은 모른다고 둔다**: 게스트 OS 를 못 읽은 VM 은 '종류 모름'(통로 없음) — Linux 로 넘겨짚지 않는다. 사람이 종류를 지정(marks)하면 그 값을 쓴다.
 *  · 물리 Windows 는 WinRM 통로다(v3.93 — HTTPS · NTLM. 포트는 설정값). 주소가 없으면 '통로 없음'.
 *  · AD 가입 여부는 그 법인의 AD 목록을 **끝까지 읽었을 때만** 가입 · 미가입을 말한다. 못 읽었거나 덜 읽었으면 '모름'.
 *  · 실행 위치(local | edge:<이름>)는 그 법인 vCenter 의 담당(vmclone/dispatch.js execTargets)과 같다 — 법인 서버는 법인 엣지가 바꾼다.
 */
import { osFamilyOf } from './classify.js';
import { loadSettings } from './settings.js';
import { bmcFinder, bmcRel, idracAddr, normHost } from './storeEntry.js';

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
export { normHost };   // 같은 주소인가의 정규화는 storeEntry.js 하나다(저장 갱신과 같은 답 — 정책 준수 현황도 여기서 가져다 쓴다)

/* ── 같은 서버의 두 통로(v3.118 — 사용자 결정 "둘다 변경시도를 하고, 변경되었으면 이미 변경 되었다고 메모" · 4차: 짝 값은 쓰지 않고 메모만) ─────────────
 * VM 게스트 통로의 대상과 서버 등록부(SSH · WinRM) 대상이 **같은 서버**일 수 있다. 판정은 이 두 함수 하나씩(대상 목록 · 실행기가 같이 쓴다).
 *  · 열쇠 = 실행 위치 + 종류(linux · windows) + 정규화한 주소. 실행 위치를 함께 보는 이유는 중복 등록 판정과 같다(법인마다 사설 대역이 겹친다).
 *    **이름만 같은 것은 같은 서버로 보지 않는다**(DNS 조회 없음 — 주소가 글자 그대로 같을 때만).
 *  · 같은 열쇠의 대상은 **동시에 돌리지 않는다**(실행기의 서버 잠금 — 셋 이상이어도 · 다른 회차끼리도).
 *  · 짝(`twin`)은 그 열쇠에 **VM 대상 하나 + 등록부 대상 하나**뿐이고 법인이 어긋나지 않을 때만 말한다. 셋 이상(같은 주소의 VM 둘 · 포트만 다른 등록 둘)이나
 *    법인이 양쪽에 다 있는데 다르면 어느 것이 그 서버인지 모른다 — 짝으로 단정하지 않는다(메모를 붙이지 않는다 · 순서만 지킨다).
 */
const TWIN_CHANNELS = new Set(['guest', 'ssh', 'winrm']);
/** 같은 서버 판정 열쇠(순수) — 해당 없으면 ''. @param {{channel?:string, exec?:string, family?:string|null, ip?:string}} r */
export function sameServerKey(r) {
  if (!r || !TWIN_CHANNELS.has(r.channel) || (r.family !== 'linux' && r.family !== 'windows')) return '';
  const exec = s(r.exec, 80);
  if (!exec || exec === 'none' || exec === 'conflict') return '';
  const h = normHost(r.ip);
  if (!h || (r.channel === 'guest' && !IPV4.test(h))) return '';
  return `${exec}\n${r.family}\n${h}`;
}
/**
 * 대상 목록의 짝 찾기(순수 · O(n)). @param {Array<{key:string, channel:string, exec:string, family:string|null, ip:string, corp?:string, name?:string}>} rows
 * @returns {Map<string, {key:string, name:string}>} key → 짝(짝이 있는 대상만)
 */
export function twinIndex(rows) {
  const by = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r.key !== 'string') continue;
    const k = sameServerKey(r); if (!k) continue;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  const out = new Map();
  for (const g of by.values()) {
    if (g.length !== 2) continue;                                    // 혼자이거나 셋 이상 — 짝으로 단정하지 않는다
    const [a, b] = g;
    if ((a.channel === 'guest') === (b.channel === 'guest')) continue;   // VM 하나 + 등록부 하나일 때만
    const ca = s(a.corp, 128); const cb = s(b.corp, 128);
    if (ca && cb && ca !== cb) continue;                             // 법인이 양쪽에 다 있고 다르다 — 다른 서버로 둔다
    out.set(a.key, { key: b.key, name: s(b.name, 80) });
    out.set(b.key, { key: a.key, name: s(a.name, 80) });
  }
  return out;
}

const VC_WAIT_S = 30 * 60;   // 재시작 뒤 vCenter 의 첫 수집을 기다리는 시간
const execOf = (tg) => (!tg ? 'none' : tg.where === 'local' ? 'local' : tg.where === 'edge' ? `edge:${tg.agent}` : tg.where === 'conflict' ? 'conflict' : 'none');

/** 호스트 이름 꼴(마디마다 글자 · 숫자 · - · _) — 표시 이름('DB 서버 1호(db01)')이나 빈 값은 아니다. 길이를 먼저 자른다. */
const HOSTNAME_RE = /^[a-z0-9_-]{1,63}(\.[a-z0-9_-]{1,63}){0,10}$/;
/**
 * AD 가입 판정(순수). adCorp: { complete:boolean, names:Map<짧은이름, {dc, laps, disabled}>, dns?:Map<dNSHostName 전체|첫 마디, 같은 행> } | undefined
 *  · 목록을 끝까지 읽지 못했으면 모름.
 *  · **대조할 이름을 모르면 '미가입' 이라고 하지 않는다**(v3.116 점검 C4): 이름 없음 · 주소 꼴 이름 · 호스트 이름 꼴이 아닌 표시 이름, 그리고 부른 쪽이
 *    '이 이름은 그 서버가 스스로 답한 이름이 아니다'(`guess` — VM 표시 이름으로 내려간 경우)라고 알린 이름은 목록에서 찾았을 때만 '가입' 이고, 못 찾으면 모름이다.
 *    예전에는 그런 서버가 전부 unjoined(dc · laps 아님)로 나와, '미가입만' 회차에 가입 서버가 들어가고 DC · LAPS 제외가 걸리지 않았다.
 *  · 대조 열쇠: 컴퓨터 이름(name) → dNSHostName(전체 · 첫 마디) → 15자에서 잘린 이름(가입 도구가 긴 이름을 15자로 자르는 경우).
 * @param {string} name @param {object} [adCorp] @param {{guess?:boolean}} [o]
 */
export function adStateOf(name, adCorp, { guess = false } = {}) {
  const unknown = { ad: 'unknown', dc: null, laps: null };
  if (!adCorp || !adCorp.complete) return unknown;
  const full = lc(name).slice(0, 255).replace(/\.$/, '');
  const usable = !!full && !IPV4.test(full) && !full.includes(':') && HOSTNAME_RE.test(full);
  const b = (v) => (v == null ? null : !!v);   // 못 읽은 표지는 '아님' 이 아니라 모름
  if (!usable) return unknown;
  const short = full.split('.')[0];
  let hit = adCorp.names.get(short) || adCorp.dns?.get(full) || adCorp.dns?.get(short);
  if (!hit && short.length > 15) {
    // 15자 앞머리가 같은 행: 그 행의 dNSHostName 이 **다른 서버**를 가리키면 이 서버의 가입 기록이 아니다(반증 F3 — 앞 15자가 같은 미가입 서버가 '가입 · DC' 가 됐다). 가입도 미가입도 단정하지 않는다.
    const cut = adCorp.names.get(short.slice(0, 15));
    if (cut) { const d = lc(cut.dns).replace(/\.$/, ''); if (d && d !== full && d.split('.')[0] !== short) return unknown; hit = cut; }
  }
  if (hit) return { ad: 'joined', dc: b(hit.dc), laps: b(hit.laps) };
  return guess ? unknown : { ad: 'unjoined', dc: false, laps: false };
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
function altIdracIndex(list) {
  if (!Array.isArray(list)) return () => 'unknown';
  const byFull = new Map(); const byShort = new Map(); const byTag = new Map();   // byShort: 짧은 이름 → [{ vc, fqdn }] (fqdn '' = 등록 이름이 원래 짧은 이름)
  const put = (m, k, v) => { if (!k) return; if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const d of list) {
    if (!d || d.type === 'ome') continue;   // OME 는 관리 서버다 — 그 장비의 콘솔이 아니다
    const vc = s(d.vcenterId, 128);
    for (const raw of [d.name, ...(Array.isArray(d.hostNames) ? d.hostNames.slice(0, 64) : [])]) {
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
      if ((byFull.get(n.full) || []).some((x) => (n.ip ? !!x && x === vc : corpOk(x, vc)))) return 'idrac';
      // 짧은 이름으로는 **한쪽이 도메인 없는 이름일 때만** 잇는다(반증 C4-c: db01.corp-a 와 db01.corp-b 는 다른 서버다)
      if (!n.ip && (byShort.get(n.short || n.full) || []).some((x) => corpOk(x.vc, vc) && (!x.fqdn || !n.short))) return 'idrac';
    }
    const tag = lc(serviceTag);
    return DELL_TAG.test(tag) && (byTag.get(tag) || []).some((x) => corpOk(x, vc)) ? 'idrac' : 'none';
  };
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
 *   'any' 그 밖의 다른 vCenter · '' 겹치지 않는다 · '?' 모른다(같은 곳에서 도는 다른 vCenter 의 목록이 아직 없다 — waiting).
 * @param {object[]} rows composeTargets 의 VM 행 @param {{dcOf?:Function, dcKnown?:Function, waiting?:Set<string>}} [o] waiting = 목록이 아직 없는 vCenter 가 있는 실행 위치 @returns {(t:{key:string, exec:string, family:string, host:string, vcenterId:string})=>''|'vc'|'dc'|'any'|'?'}
 */
export function sameIpIndex(rows, { dcOf = () => '', dcKnown = null, waiting = new Set() } = {}) {
  const at = new Map(); const keyOf = (exec, family, ip) => `${exec}\n${family}\n${ip}`;
  for (const r of rows) if (r.ip && r.power === 'POWERED_ON' && r.noChannel !== 'template' && r.family && String(r.key).startsWith('vm:')) { const k = keyOf(r.exec, r.family, r.ip); let g = at.get(k); if (!g) at.set(k, g = { n: new Map(), keys: new Set() }); g.keys.add(r.key); g.n.set(r.corp, (g.n.get(r.corp) || 0) + 1); }
  const memo = new Map(); const corpOf = (vc) => { if (!memo.has(vc)) { const d = lc(dcOf(vc)); memo.set(vc, d && (!dcKnown || dcKnown(d)) ? d : ''); } return memo.get(vc); };
  return ({ key, exec, family, host, vcenterId }) => {
    const none = waiting.has(exec) ? '?' : ''; const g = at.get(keyOf(exec, family, String(host || ''))); if (!g) return none; const vc = String(vcenterId || '');
    if ((g.n.get(vc) || 0) > (g.keys.has(key) ? 1 : 0)) return 'vc';
    const far = [...g.n.keys()].filter((v) => v !== vc); if (!far.length) return none;
    const mine = corpOf(vc); return mine && far.every((v) => corpOf(v) && corpOf(v) !== mine) ? none || 'dc' : 'any';
  };
}

/**
 * @param {object} p
 * @param {'os'|'esxi'|'idrac'} p.kind
 * @param {object[]} p.vms · p.hosts 인벤토리 · @param {object[]} p.vcenters 등록부(id · name)
 * @param {Map<string, object>} p.execMap vcenterId → 실행 위치 · @param {object[]} p.bm bmstor 서버 · p.extra 추가 대상 · p.idrac iDRAC 등록부
 * @param {Map<string, object>} p.marks key → {kind, laps} · @param {Map<string, object>} p.ad corp → adCorp
 * @param {number} [p.winrmPort] 물리 Windows 서버의 WinRM 포트(설정값)
 * @param {(vcId:string)=>string} [p.dcOf] vCenter → 데이터센터 id(법인 선택 막대용 · 같은 iDRAC 인지 가리는 데) · @param {(dcId:string)=>boolean} [p.dcKnown] 지금 있는 법인인가 · @param {(vcId:string)=>boolean|null} [p.vcKnown] 지금 등록부에 있는 vCenter 인가(siteOf) · @param {(d:object)=>string[]|null} [p.namedIps] 이름으로 등록한 iDRAC 의 이름 칸에 적힌 주소(idrac/registry.js namedHostIps)
 * @param {Set<string>} [p.waiting] VM 목록이 아직 없는 vCenter 가 있는 실행 위치(sameIpIndex)
 * @param {object[]|null} [p.idracAlt] iDRAC 등록부(다른 접근 경로 판정용 — 못 읽었으면 null = 확인 못 함) · @param {Map<string, {status?:string, stale?:boolean}>|null} [p.vcState] vCenter 수집 상태
 */
export function composeTargets({ kind = 'os', vms = [], hosts = [], vcenters = [], execMap = new Map(), bm = [], extra = [], idrac = [], marks = new Map(), ad = new Map(), winrmPort = 5986, dcOf = () => '', dcKnown = null, vcKnown = null, demo = false, idracAlt = null, vcState = null, waiting = undefined, namedIps = () => null }) {
  const altIdx = altIdracIndex(idracAlt);
  // 반증 C5: 엣지가 맡은 대상의 iDRAC 은 엣지 등록부에 있을 수 있다 — 중앙이 아는 목록에서 못 찾았으면 '찾지 못함' 이 아니라 확인 못 함
  const altIdrac = (vcenterId, names, tag, exec) => { const r = altIdx(vcenterId, names, tag); return r === 'none' && String(exec || '').startsWith('edge:') ? 'unknown' : r; };
  const altVm = (vcId, template) => (template ? '' : altOfVcenter(vcState, vcId));
  const vcName = new Map(vcenters.map((v) => [String(v.id), s(v.name || v.id, 120)]));
  const agentVc = new Map();   // 엣지 이름 → 그 엣지가 맡은 vCenter(법인) — 1:1:1
  for (const [id, tg] of execMap) if (tg?.where === 'edge' && tg.agent) { const k = lc(tg.agent); agentVc.set(k, agentVc.has(k) ? '' : id); }   // 한 엣지가 vCenter 여럿이면 넘겨짚지 않는다('')
  const rows = [];
  // 같은 서버가 다른 key 로 두 번 등록된 경우(v3.94 — 예: 서버 등록부의 물리 서버와 사람이 넣은 추가 대상이 같은 주소): 따로 세면 한 서버에 변경이 두 번 나가고
  //   시도 예산 · 원장이 key 마다 갈린다. **같은 통로 · 같은 실행 위치 · 같은 주소 · 같은 포트**면 먼저 나온 것만 두고 뒤의 것은 통로 없음과 같은 방식으로 제외한다.
  //   실행 위치를 함께 보는 이유: 법인마다 사설 대역이 겹친다 — 다른 엣지가 보는 같은 IP 는 다른 서버다. 통로가 다르면(VM 게스트 통로 ↔ 물리 SSH) 같은 주소여도 제외하지 않는다.
  const claimed = new Map();
  const claim = (channel, exec, host, port, key, name) => {
    const h = normHost(host); if (!h) return null;
    const k = `${channel}\n${exec}\n${h}\n${Number(port) || 0}`;
    const first = claimed.get(k);
    if (first) return first;
    claimed.set(k, { key, name });
    return null;
  };
  const base = (o) => {
    const corp = String(o.vcenterId || '');
    const mark = marks.get(o.key);
    return { port: 0, moref: '', folderPath: null, vmFolder: '', power: '', tools: '', alt: '', ...o, corp, corpName: vcName.get(corp) || (corp ? corp : '법인 미지정'), datacenterId: corp ? dcOf(corp) : '', type: o.kind, laps: mark?.laps === 1 ? true : (o.laps ?? null) };
  };

  if (kind === 'os') {
    for (const vm of vms) {
      if (!vm?.id || vm.vcenterId == null) continue;
      const key = `vm:${vm.id}`;
      const mark = marks.get(key);
      const fam = (mark?.kind === 'linux' || mark?.kind === 'windows') ? mark.kind : osFamilyOf(vm.guestOS);
      const k = fam ? `vm-${fam}` : 'vm-unknown';
      const tg = execMap.get(String(vm.vcenterId));
      const exec = execOf(tg);
      let channel = 'guest'; let noChannel = '';
      if (vm.template) { channel = 'none'; noChannel = 'template'; }
      else if (!fam) { channel = 'none'; noChannel = 'kind-unknown'; }
      else if (vm.powerState !== 'POWERED_ON') { channel = 'none'; noChannel = 'powered-off'; }
      else if (vm.toolsStatus !== 'RUNNING') { channel = 'none'; noChannel = 'tools-off'; }
      else if (exec === 'none' || exec === 'conflict') { channel = 'none'; noChannel = 'no-channel'; }
      const moref = String(vm.id).startsWith(`${vm.vcenterId}:`) ? String(vm.id).slice(String(vm.vcenterId).length + 1) : '';
      const own = s(vm.guestHostName || vm.dns?.stack?.hostName);   // 게스트가 스스로 답한 이름 — 없으면 표시 이름으로 내려간다(그 이름으로는 '미가입' 을 단정하지 않는다)
      const name = own || s(vm.name);
      const a = fam === 'windows' || fam === 'linux' ? adStateOf(name, ad.get(String(vm.vcenterId)), { guess: !own }) : { ad: 'unknown', dc: null, laps: null };
      rows.push(base({ key, kind: k, family: fam, channel, noChannel, name: s(vm.name), hostName: name, ip: IPV4.test(s(vm.ipAddress)) ? s(vm.ipAddress) : '', vcenterId: String(vm.vcenterId), exec,
        moref: /^vm-[0-9]{1,12}$/.test(moref) ? moref : '', esxHost: s(vm.host), folderPath: typeof vm.folderPath === 'string' ? vm.folderPath : null, vmFolder: s(vm.folder), power: s(vm.powerState, 20), tools: s(vm.toolsStatus, 20), ad: a.ad, adDc: a.dc, laps: a.laps, alt: altVm(String(vm.vcenterId), !!vm.template) }));
    }
    // 같은 주소를 쓰는 켜진 VM 이 둘 이상이면 그 주소의 등록 항목이 어느 VM 의 것인지 모른다(storeEntry.js unsureOf 'copy')
    const overlap = sameIpIndex(rows, { dcOf, dcKnown, waiting }); for (const r of rows) if (r.ip && r.power === 'POWERED_ON' && r.noChannel !== 'template') { const why = overlap({ key: r.key, exec: r.exec, family: r.family, host: r.ip, vcenterId: r.corp }); if (why) r.sameIp = why; }
    const phys = (key, o, src) => {
      const mark = marks.get(key);
      const fam = (mark?.kind === 'linux' || mark?.kind === 'windows') ? mark.kind : (o.kind === 'bm-linux' ? 'linux' : o.kind === 'bm-windows' ? 'windows' : null);
      const agent = s(o.agent, 64);
      const vcenterId = s(o.corp, 128) || (agent ? (agentVc.get(lc(agent)) || '') : '');
      const exec = agent ? `edge:${agent}` : 'local';
      let channel = 'ssh'; let noChannel = '';
      if (!fam) { channel = 'none'; noChannel = 'kind-unknown'; }
      else if (!s(o.host)) { channel = 'none'; noChannel = 'no-channel'; }
      else if (fam === 'windows') channel = 'winrm';   // v3.93 물리 Windows — WinRM(HTTPS · NTLM). 포트는 설정값(등록부의 port 는 SSH 포트라 쓰지 않는다)
      const a = fam ? adStateOf(o.name, ad.get(vcenterId)) : { ad: 'unknown', dc: null, laps: null };
      const port = channel === 'winrm' ? winrmPort : Number(o.port) || 22;
      const dup = channel === 'none' ? null : claim(channel, exec, o.host, port, key, s(o.name || o.host));
      if (dup) { channel = 'none'; noChannel = 'duplicate-address'; }
      rows.push(base({ key, kind: fam ? `bm-${fam}` : 'bm-unknown', family: fam, channel, noChannel, name: s(o.name || o.host), hostName: s(o.name || o.host), ip: s(o.host, 255), port, vcenterId, exec, source: src, ad: a.ad, adDc: a.dc, laps: a.laps, alt: altIdrac(vcenterId, [o.name], '', exec), ...(channel === 'winrm' && src === 'bmstor' ? { sshPort: Number(o.port) || 22 } : {}), ...(dup ? { dupOf: dup.key, dupName: dup.name } : {}) }));
    };
    // 서버 등록부(bm-storage.json) — v3.24 부터 Windows 서버도 들어 있다(os 칸). 법인은 그 서버의 vcenterId(병합 반증 A7: 전부 Linux · 법인 없음으로 넣어 Windows 에 Linux 스크립트가 나갈 뻔했다)
    for (const b of bm) if (b?.id) phys(`bm:${b.id}`, { ...b, kind: lc(b.os) === 'windows' ? 'bm-windows' : 'bm-linux', corp: s(b.vcenterId, 128) }, 'bmstor');
    for (const x of extra) if (x?.id) phys(`x:${x.id}`, x, 'extra');
  } else if (kind === 'esxi') {
    for (const h of hosts) {
      if (!h?.id || h.vcenterId == null) continue;
      const tg = execMap.get(String(h.vcenterId)); const exec = execOf(tg);
      const moref = String(h.id).startsWith(`${h.vcenterId}:`) ? String(h.id).slice(String(h.vcenterId).length + 1) : '';
      const ok = (demo ? !!moref : /^host-[0-9]{1,12}$/.test(moref)) && exec !== 'none' && exec !== 'conflict';
      rows.push(base({ key: `esxi:${h.id}`, kind: 'esxi', family: 'device', channel: ok ? 'esxi' : 'none', noChannel: ok ? '' : 'no-channel', name: s(h.name), hostName: s(h.name), ip: s(h.mgmtIp || h.name, 255), vcenterId: String(h.vcenterId), exec, moref, ad: 'unknown', adDc: null, alt: altIdrac(String(h.vcenterId), [h.name], h.serviceTag, exec) }));
    }
  } else if (kind === 'idrac') {
    // 같은 장비가 두 줄로 등록돼 있어도 한 번만 바꾼다 — 판정은 저장 갱신과 같은 함수(storeEntry.js bmcFinder)다. 이어진 줄을 모아 **같다고 나온 줄끼리** 묶고, 묶음마다 바꿀 줄(대표)을 하나 정한다:
    //   ① 실행 위치를 실제로 아는 줄(vCenter 가 실행 위치 표에 있다)이 있으면 그 가운데 먼저 등록된 줄의 **실행 위치**로 바꾼다 — 먼저 등록된 줄을 그대로 쓰던 판은 지운 vCenter 가 적힌 옛 줄이 대표가 돼, 엣지 망의 장비를 중앙에서 바꾸려다 닿지 못했다(재현).
    //      대표는 그 실행 위치의 줄 가운데 먼저 등록된 줄이되, **바꾸면 그 아는 줄도 새 값을 받는 줄**이어야 한다: 같은 곳에서 도는데 대표만 바꾸면, 앞서 바꾼 비밀번호가 다른 줄의 원장에 있어 다음 회차가 로그인하지 못한다.
    //   ② 없는데 담당 엣지를 정하지 못한(none · conflict) 줄이 있으면 그 줄이 대표다 — **다른 줄로 대신 바꾸지 않는다**: 바꾸면 그 엣지의 등록부가 옛 비밀번호로 남는다. 그 묶음은 모두 빠지고 까닭을 말한다(dupStuck). ③ 그 밖은 먼저 등록된 줄.
    //   ④ **한 실행 위치에서 한 번만** 바꾼다(한 망의 한 주소는 한 장비다) — 이미 다른 묶음이 바꾸는 실행 위치의 줄은 대표가 되지 못한다. ⑤ clash 로 이어진 줄은 따로 묶고, 묶음 안에서도 대표와 **다른 장비**로 나온 줄은 따로 바꾼다 — 가운데 줄(법인 묶음만 적힌 예전 스캔 줄)로 이어진 줄을 모두 한 묶음으로 보던 판은
    //      본사와 폴란드가 같은 사설 주소를 쓸 때 한쪽 iDRAC 을 ‘중복 등록’ 으로 빼, 옛 공통 비밀번호로 남겼다(재현). ⑥ 새 값을 적지 않을 줄은 ‘그 서버 쪽에서 바꾼다’ 고 하지 않는다(dupClash).
    const execFor = idracExec(execMap); const site = { execOf: execFor, dcOf, dcKnown, vcKnown }; const all = idrac.filter((d) => d?.id); const find = bmcFinder(all, 'key', { ...site, namedIps }); const dups = new Map(); const seen = new Set(); const order = new Map(all.map((d, i) => [d, i]));
    const spotOf = (d) => { const tg = d.vcenterId ? execMap.get(s(d.vcenterId, 128)) : null; return !tg ? '' : ['none', 'conflict'].includes(execOf(tg)) ? 'stuck' : 'known'; }; const whereOf = (d) => execFor(s(d.vcenterId, 128)); const stuck = (d) => spotOf(d) === 'stuck';
    for (const d of all) {
      const at = idracAddr(d.host); if (seen.has(d) || !at || at.plain) continue;
      seen.add(d); let left = [d]; const near = new Map(); const mains = [];
      for (let i = 0; i < left.length; i += 1) { const x = left[i]; const f = find({ key: `idrac:${x.id}`, host: x.host, vcenterId: x.vcenterId, exec: whereOf(x) }); near.set(x, f); for (const y of [...f.rest, ...f.clash]) if (!seen.has(y)) { seen.add(y); left.push(y); } }
      if (left.length < 2) continue;
      left.sort((a, b) => order.get(a) - order.get(b)); const tied = (x, y) => near.get(x).rest.includes(y) || near.get(y).rest.includes(x);
      const held = new Map(); const taken = (x) => held.get(x) || mains.find((m) => near.get(m).clash.includes(x));   // 대표가 되지 못하는 줄 — 이미 정한 대표의 묶음에 있지만 같은 장비인지 모르거나, 그 대표와 실행 위치가 같거나, 두 장비와 저마다 같다고 나왔다
      const mark = (x, main, clash) => dups.set(x, { key: `idrac:${main.id}`, name: s(main.name || main.host), ...(stuck(main) ? { stuck: true } : {}), ...(clash ? { clash: true } : {}) });
      for (;;) {
        let best = null; const open = new Set(left);
        for (const first of left) {
          if (!open.delete(first)) continue;
          const group = [first]; for (let i = 0; i < group.length; i += 1) for (const y of open) if (tied(group[i], y)) { open.delete(y); group.push(y); }
          const free = group.filter((x) => !taken(x)).sort((a, b) => order.get(a) - order.get(b)); if (!free.length) continue;
          const lead = free.find((x) => spotOf(x) === 'known'); const main = lead ? free.find((x) => x === lead || (whereOf(x) === whereOf(lead) && near.get(x).rest.includes(lead))) : free.find(stuck) || free[0];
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
    for (const d of idrac) {
      if (!d?.id) continue;
      const vcenterId = s(d.vcenterId, 128);
      const exec = execFor(vcenterId);
      const at = idracAddr(d.host);
      // 평문(http://)으로 등록된 iDRAC 은 통로 없음(v3.116 점검 C2) — 후보 값(Basic) · 새 값(PATCH)을 평문으로 보내지 않는다. 사유는 따로(등록값을 https 로 고치면 된다).
      const plain = at?.plain === true;
      const ok = !!s(d.host) && !!at && !plain && exec !== 'none' && exec !== 'conflict';
      const key = `idrac:${d.id}`;
      const dup = ok ? dups.get(d) || null : null;
      rows.push(base({ key, kind: 'idrac', family: 'device', channel: ok && !dup ? 'idrac' : 'none', noChannel: dup && !dup.stuck ? (dup.clash ? 'duplicate-unsure' : 'duplicate-address') : ok && !dup ? '' : plain ? 'idrac-plain-http' : 'no-channel', name: s(d.name || d.host), hostName: s(d.name || d.host), ip: s(d.host, 255), vcenterId, exec, account: s(d.username, 32), ad: 'unknown', adDc: null, ...(dup ? { dupOf: dup.key, dupName: dup.name, ...(dup.clash ? { dupClash: true } : {}), ...(dup.stuck ? { dupStuck: true } : {}) } : {}) }));
    }
  }
  // 같은 서버의 두 통로(v3.118) — 대상 행에 짝을 싣는다(`twin: { key, name } | null` · 표시와 회차의 ref 가 쓴다). 통로 없는 대상(중복 등록 포함)은 짝이 아니다.
  const twins = kind === 'os' ? twinIndex(rows) : new Map();
  for (const r of rows) r.twin = twins.get(r.key) || null;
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
    if (folder) { if (r.corp !== folder.vc || typeof r.folderPath !== 'string') return false; if (!(r.folderPath === folder.path || r.folderPath.startsWith(`${folder.path}/`))) return false; }
    return true;
  });
}

/** iDRAC 줄의 실행 위치 — vCenter 가 적혀 있지 않거나 실행 위치를 모르는 vCenter 면 중앙이다. */
const idracExec = (execMap) => (vcenterId) => { const tg = vcenterId ? execMap.get(String(vcenterId)) : null; return tg ? execOf(tg) : 'local'; };
/** vCenter 가 속한 법인 · 지금 있는 법인인가. 법인 목록을 못 읽으면 빈 목록이 와서 모두 ‘모름’ 이다(지운 법인과 같다 — storeEntry.js corpRel). */
const dcSite = async () => {
  const dc = await import('../datacenter/store.js').catch(() => null); let ids = null;
  const known = () => { if (!ids) { try { ids = new Set((dc?.listDatacenters() || []).map((d) => lc(d.id))); } catch { ids = new Set(); } } return ids; };
  return { dcOf: (id) => { try { return dc?.datacenterOfVcenter?.(String(id)) || ''; } catch { return ''; } }, dcKnown: (id) => known().has(lc(id)) };
};
/** 지금 등록부에 있는 vCenter 인가 — true · false(지웠다) · null(등록부를 못 읽었다 — 어느 쪽으로도 단정하지 않는다). vCenter 가 하나도 없는 등록부에서는 가릴 것이 없다(VM 대상이 없다) — 적힌 글자를 그대로 둔다. */
const vcSite = (vcenters) => { const ids = vcenters?.length ? new Set(vcenters.map((v) => String(v.id))) : null; return { vcKnown: (id) => (!vcenters ? null : ids ? ids.has(String(id)) : true) }; };
/**
 * 등록 항목의 법인 · 실행 위치를 푸는 함수 — **같은 서버 · 같은 장비인가**를 가리는 데만 쓴다(storeEntry.js). 법인 엣지는 한 망이라 실행 위치가 모두 같고, vCenter 의 법인을 모른다. 못 읽으면 ‘모름’ 이다(확실하지 않은 줄에는 적지 않는다).
 * @param {{host?:boolean, exec?:boolean}} [o] exec = 실행 위치까지(iDRAC 만 쓴다)
 */
export async function siteOf({ host = false, exec = false } = {}) {
  if (host) return { execOf: () => 'edge', ...vcSite(await vcNow().catch(() => null)) };
  const dc = await dcSite(); if (!exec) return { ...dc, ...vcSite(await vcNow().catch(() => null)) };
  const now = await execNow().catch(() => null); return { ...dc, ...vcSite(now?.vcenters), execOf: now ? idracExec(now.execMap) : (id) => (id ? '' : 'local') };
}
/** 지금의 vCenter 목록과 실행 위치. 등록부를 못 읽었으면 던진다(빈 목록으로 답하지 않는다). */
async function execNow() {
  const [{ listInventory }, { execTargets }, vcenters, demo] = await Promise.all([import('../central/inventory.js'), import('../vmclone/dispatch.js'), vcNow(), demoNow()]);
  return demo ? { vcenters: demo.vcenters, execMap: demo.targets } : { vcenters, execMap: execTargets(vcenters, listInventory(), { mock: false }) };
}
/** 데모(mock)는 등록부 파일이 비어 있다 — 복제 작업과 같은 조립(targetsNow)으로 수집 스냅샷의 vCenter 를 채운다. 데모가 아니면 null. */
const demoNow = async () => ((await import('../mock/demo/flags.js')).isMockMode() ? (await import('../vmclone/opDispatch.js')).targetsNow() : null);
/** 지금의 vCenter 목록(등록부) — 못 읽었으면 던진다. */
async function vcNow() {
  const { config, loadVcenterConfig } = await import('../config.js');
  const path = await import('node:path'); const { fileMissing } = await import('../util/fileMissing.js');   // 134회차: '정말 없는가' 는 ENOENT 만 — 확인 못 함은 '있다' 로 보고 던진다
  const cfg = loadVcenterConfig();
  if (!cfg.file && !fileMissing(path.join(config.configDir, 'vcenters.json'))) throw Object.assign(new Error('vCenter 등록부를 읽지 못했습니다 — 대상 목록을 만들지 않습니다'), { status: 503, code: 'registryUnreadable' });
  return (await demoNow())?.vcenters || cfg.vcenters || [];
}

/** 수집 — 지금의 인벤토리 · 등록부 · DB 에서 대상 목록을 만든다. 등록부를 못 읽었으면 던진다(빈 목록으로 답하지 않는다). */
export async function loadTargets(kind = 'os') {
  const [{ store }, { isMockMode }, { pwDb }, dcs, { vcenters, execMap }] = await Promise.all([import('../store.js'), import('../mock/demo/flags.js'), import('./db.js'), dcSite(), execNow()]); const dc = { ...dcs, ...vcSite(vcenters) };
  const snap = store.get() || {};
  const db = await pwDb();
  const marks = new Map(db.all('SELECT key, kind, laps FROM marks').map((m) => [m.key, m]));
  const ad = new Map();
  for (const l of db.all('SELECT corp, complete FROM ad_links')) ad.set(l.corp, { complete: l.complete === 1, names: new Map(), dns: new Map() });
  for (const c of db.all('SELECT corp, name, dns, dc, laps, disabled FROM ad_computers')) {
    const a = ad.get(c.corp); if (!a) continue;
    a.names.set(c.name, c);
    // dNSHostName 도 대조 열쇠로(전체 · 첫 마디) — 컴퓨터 이름이 15자로 잘린 서버를 긴 이름으로 찾는다. 먼저 넣은 것을 덮지 않는다.
    const d = lc(c.dns); if (d) { if (!a.dns.has(d)) a.dns.set(d, c); const h = d.split('.')[0]; if (h && !a.dns.has(h)) a.dns.set(h, c); }
  }
  let bm = []; let idrac = []; let extra = []; let namedIps;
  if (kind === 'os') {
    const B = await import('../bmstor/registry.js');
    bm = B.listBmServersRaw().map(({ password: _p, split: _s, ...r }) => r);
    extra = db.all('SELECT id, corp, kind, name, host, port, agent FROM extra_targets');
    // 데모(mock) 표시용 — '같은 서버' 짝 한 쌍이 보이게 켜진 Linux VM 하나와 같은 주소의 등록 서버 줄을 더한다(v3.118 · 메모리만 · 실제 설치에서는 타지 않는다)
    if (isMockMode()) { const M = await import('../mock/demo/pwrotate.js'); extra = extra.concat(M.demoTwinExtras(snap.vms || [], execMap)); }
  } else if (kind === 'idrac') {
    const R = await import('../idrac/registry.js');
    if (R.registryLoadError?.()) throw Object.assign(new Error('iDRAC 등록부를 읽지 못했습니다 — 대상 목록을 만들지 않습니다'), { status: 503, code: 'registryUnreadable' });
    idrac = R.loadRegistry().map(({ password: _p, ...r }) => r); namedIps = R.namedHostIps;
  }
  // 다른 접근 경로(v3.95) — OS · ESXi 회차는 iDRAC 등록부를 읽어 '등록된 iDRAC 이 있는가' 를 본다. 못 읽어도 대상 목록은 만든다(그 칸만 '확인 못 함').
  let idracAlt = null;
  if (kind === 'os' || kind === 'esxi') {
    try { const R = await import('../idrac/registry.js'); if (!R.registryLoadError?.()) idracAlt = R.loadRegistry().map((d) => ({ type: d.type, name: d.name, hostNames: d.hostNames, serviceTag: d.serviceTag, vcenterId: d.vcenterId }));
      // 엣지가 보고한 iDRAC(원격 서버 목록)도 색인에 넣는다 — 못 읽으면 로컬만으로(엣지 대상은 위에서 확인 못 함으로 남는다)
      try { const { allRemoteServers } = await import('../collector/remoteInventory.js'); for (const d of allRemoteServers().slice(0, 20000)) if (d) idracAlt.push({ type: d.type, name: d.name, hostNames: d.hostNames, serviceTag: d.serviceTag, vcenterId: d.vcenterId }); } catch { /* 로컬만 */ } } catch { idracAlt = null; }
  }
  const vcState = new Map((snap.vcenters || []).filter((v) => v && v.id != null).map((v) => [String(v.id), { status: v.status, stale: v.stale === true }]));
  // 재시작 직후에는 아직 한 번도 수집하지 않은 vCenter 의 VM 이 목록에 없다 — 그동안은 ‘겹치지 않는다’ 고 하지 않는다. 해 봤는데 닿지 않는 vCenter 는 기다리지 않고, 기다림에도 끝을 둔다(vCenter 하나가 다른 VM 의 저장을 막지 않게).
  const waiting = new Set(process.uptime() < VC_WAIT_S ? [...vcState].filter(([, v]) => v.status === 'pending' && !v.stale).map(([id]) => execOf(execMap.get(id))) : []);
  const rows = composeTargets({ kind, idracAlt, vcState, waiting, vms: snap.vms || [], hosts: snap.hosts || [], vcenters, execMap, bm, extra, idrac, marks, ad, winrmPort: winrmPortOf(), demo: isMockMode(), ...dc, namedIps });
  return { rows, vcenters: vcenters.map((v) => ({ id: String(v.id), name: s(v.name || v.id, 120) })), execMap, vcState, waiting, dc };
}
