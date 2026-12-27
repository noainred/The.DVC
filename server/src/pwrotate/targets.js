/**
 * pwrotate/targets.js — 대상 목록(순수 조립 + 얇은 수집).
 *
 *  · VM 은 vCenter 인벤토리(store)에서, 물리 Linux 는 베어메탈 스토리지 등록부(bmstor) + 사람이 넣은 추가 대상에서, iDRAC 은 iDRAC 등록부에서, ESXi 는 호스트 인벤토리에서.
 *  · **모르는 것은 모른다고 둔다**: 게스트 OS 를 못 읽은 VM 은 '종류 모름'(통로 없음) — Linux 로 넘겨짚지 않는다. 사람이 종류를 지정(marks)하면 그 값을 쓴다.
 *  · 물리 Windows 는 WinRM 통로다(v3.93 — HTTPS · NTLM. 포트는 설정값). 주소가 없으면 '통로 없음'.
 *  · AD 가입 여부는 그 법인의 AD 목록을 **끝까지 읽었을 때만** 가입 · 미가입을 말한다. 못 읽었거나 덜 읽었으면 '모름'.
 *  · 실행 위치(local | edge:<이름>)는 그 법인 vCenter 의 담당(vmclone/dispatch.js execTargets)과 같다 — 법인 서버는 법인 엣지가 바꾼다.
 */
import path from 'node:path';
import { osFamilyOf } from './classify.js';
import { loadSettings } from './settings.js';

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
/** 주소 정규화(같은 서버 판정용) — 소문자 · 이름 끝의 점 하나 · IPv6 대괄호 · IPv4 칸의 앞자리 0 을 걷는다. 이름과 IP 가 같은 서버인지는 풀지 않는다(DNS 조회 없음 — 모르면 다른 서버로 둔다). */
export function normHost(v) {
  let h = lc(v).slice(0, 255);
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  if (h.endsWith('.')) h = h.slice(0, -1);
  if (IPV4.test(h)) h = h.split('.').map((p) => String(Number(p))).join('.');
  return h;
}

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

export const execOf = (tg) => (!tg ? 'none' : tg.where === 'local' ? 'local' : tg.where === 'edge' ? `edge:${tg.agent}` : tg.where === 'conflict' ? 'conflict' : 'none');
/**
 * 이 서버의 비밀번호를 **어디에서** 다루는가 — 규칙은 여기 하나다. 대상 목록(composeTargets)과 보내기 직전의 물음(nowAt.js)이 함께 쓴다(75회차 R75L-1 — 재현: 74회차가 nowAt.js 에 따로 적은 규칙이
 *   서버 등록의 엣지 위임(agent)을 몰라, 엣지에 맡긴 물리 서버로 갈 비밀번호가 중앙에서 나갔다 — 중앙 망의 같은 사설 주소 장비가 바뀌고 '변경됨' 이 됐다).
 *  · 물리 서버(bm · x)는 등록에 적힌 엣지 · iDRAC 은 그 법인을 맡은 곳(법인이 없거나 vCenter 목록에 없는 법인이면 이 포탈) · VM · ESXi 는 그 vCenter 를 맡은 곳.
 * @returns {string} 'local' | 'edge:<이름>' | 'none' | 'conflict'
 */
export function execAt(kind, { agent = '', vcenterId = '' } = {}, execMap) {
  if (kind === 'bm' || kind === 'x') return s(agent, 64) ? `edge:${s(agent, 64)}` : 'local';
  const tg = s(vcenterId, 128) ? execMap.get(s(vcenterId, 128)) : null;
  return kind === 'idrac' && !tg ? 'local' : execOf(tg);
}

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

/**
 * iDRAC 등록값(`https://10.0.0.5` · `10.0.0.5:8443` · `http://…`) → { addr, port, plain }(순수 · 길이를 먼저 자른다). 못 읽으면 null.
 * 같은 장비 판정은 **주소 + 포트**로 한다(v3.116 점검 C8: 스킴 · 기본 포트가 붙은 등록값을 글자 그대로 견줘 `https://h` 와 `https://h:443` 이 별도 대상이었다).
 * plain = http:// 로 등록됨(C2 — 이 통로로는 보내지 않는다).
 */
export function idracAddr(host) {
  const h = s(host, 2048);
  if (!h) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(h) ? h : `https://${h}`);
    const plain = u.protocol === 'http:';
    return { addr: normHost(u.hostname), port: Number(u.port) || (plain ? 80 : 443), plain };
  } catch { return null; }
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
 * @param {object} p
 * @param {'os'|'esxi'|'idrac'} p.kind
 * @param {object[]} p.vms · p.hosts 인벤토리 · @param {object[]} p.vcenters 등록부(id · name)
 * @param {Map<string, object>} p.execMap vcenterId → 실행 위치 · @param {object[]} p.bm bmstor 서버 · p.extra 추가 대상 · p.idrac iDRAC 등록부
 * @param {Map<string, object>} p.marks key → {kind, laps} · @param {Map<string, object>} p.ad corp → adCorp
 * @param {number} [p.winrmPort] 물리 Windows 서버의 WinRM 포트(설정값)
 * @param {(vcId:string)=>string} [p.dcOf] vCenter → 데이터센터 id(법인 선택 막대용)
 * @param {object[]|null} [p.idracAlt] iDRAC 등록부(다른 접근 경로 판정용 — 못 읽었으면 null = 확인 못 함) · @param {Map<string, {status?:string, stale?:boolean}>|null} [p.vcState] vCenter 수집 상태
 */
export function composeTargets({ kind = 'os', vms = [], hosts = [], vcenters = [], execMap = new Map(), bm = [], extra = [], idrac = [], marks = new Map(), ad = new Map(), winrmPort = 5986, dcOf = () => '', demo = false, idracAlt = null, vcState = null }) {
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
      const exec = execAt('vm', vm, execMap);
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
        moref: /^vm-[0-9]{1,12}$/.test(moref) ? moref : '', uuid: s(vm.instanceUuid, 64), esxHost: s(vm.host), folderPath: typeof vm.folderPath === 'string' ? vm.folderPath : null, vmFolder: s(vm.folder), power: s(vm.powerState, 20), tools: s(vm.toolsStatus, 20), ad: a.ad, adDc: a.dc, laps: a.laps, alt: altVm(String(vm.vcenterId), !!vm.template) }));
    }
    const phys = (key, o, src) => {
      const mark = marks.get(key);
      const fam = (mark?.kind === 'linux' || mark?.kind === 'windows') ? mark.kind : (o.kind === 'bm-linux' ? 'linux' : o.kind === 'bm-windows' ? 'windows' : null);
      const agent = s(o.agent, 64);
      const vcenterId = s(o.corp, 128) || (agent ? (agentVc.get(lc(agent)) || '') : '');
      const exec = execAt('bm', o, execMap);
      let channel = 'ssh'; let noChannel = '';
      if (!fam) { channel = 'none'; noChannel = 'kind-unknown'; }
      else if (!s(o.host)) { channel = 'none'; noChannel = 'no-channel'; }
      else if (fam === 'windows') channel = 'winrm';   // v3.93 물리 Windows — WinRM(HTTPS · NTLM). 포트는 설정값(등록부의 port 는 SSH 포트라 쓰지 않는다)
      const a = fam ? adStateOf(o.name, ad.get(vcenterId)) : { ad: 'unknown', dc: null, laps: null };
      const port = channel === 'winrm' ? winrmPort : Number(o.port) || 22;
      const dup = channel === 'none' ? null : claim(channel, exec, o.host, port, key, s(o.name || o.host));
      if (dup) { channel = 'none'; noChannel = 'duplicate-address'; }
      rows.push(base({ key, kind: fam ? `bm-${fam}` : 'bm-unknown', family: fam, channel, noChannel, name: s(o.name || o.host), hostName: s(o.name || o.host), ip: s(o.host, 255), port, vcenterId, exec, source: src, ad: a.ad, adDc: a.dc, laps: a.laps, alt: altIdrac(vcenterId, [o.name], '', exec), ...(dup ? { dupOf: dup.key, dupName: dup.name } : {}) }));
    };
    // 서버 등록부(bm-storage.json) — v3.24 부터 Windows 서버도 들어 있다(os 칸). 법인은 그 서버의 vcenterId(병합 반증 A7: 전부 Linux · 법인 없음으로 넣어 Windows 에 Linux 스크립트가 나갈 뻔했다)
    for (const b of bm) if (b?.id) phys(`bm:${b.id}`, { ...b, kind: lc(b.os) === 'windows' ? 'bm-windows' : 'bm-linux', corp: s(b.vcenterId, 128) }, 'bmstor');
    for (const x of extra) if (x?.id) phys(`x:${x.id}`, x, 'extra');
  } else if (kind === 'esxi') {
    for (const h of hosts) {
      if (!h?.id || h.vcenterId == null) continue;
      const exec = execAt('esxi', h, execMap);
      const moref = String(h.id).startsWith(`${h.vcenterId}:`) ? String(h.id).slice(String(h.vcenterId).length + 1) : '';
      const ok = (demo ? !!moref : /^host-[0-9]{1,12}$/.test(moref)) && exec !== 'none' && exec !== 'conflict';
      rows.push(base({ key: `esxi:${h.id}`, kind: 'esxi', family: 'device', channel: ok ? 'esxi' : 'none', noChannel: ok ? '' : 'no-channel', name: s(h.name), hostName: s(h.name), ip: s(h.mgmtIp || h.name, 255), vcenterId: String(h.vcenterId), exec, moref, uuid: s(h.serviceTag, 64), ad: 'unknown', adDc: null, alt: altIdrac(String(h.vcenterId), [h.name], h.serviceTag, exec) }));
    }
  } else if (kind === 'idrac') {
    for (const d of idrac) {
      if (!d?.id) continue;
      const vcenterId = s(d.vcenterId, 128);
      const exec = execAt('idrac', d, execMap);
      const at = idracAddr(d.host);
      // 평문(http://)으로 등록된 iDRAC 은 통로 없음(v3.116 점검 C2) — 후보 값(Basic) · 새 값(PATCH)을 평문으로 보내지 않는다. 사유는 따로(등록값을 https 로 고치면 된다).
      const plain = at?.plain === true;
      const ok = !!s(d.host) && !!at && !plain && exec !== 'none' && exec !== 'conflict';
      const key = `idrac:${d.id}`;
      const dup = ok ? claim('idrac', exec, at.addr, at.port, key, s(d.name || d.host)) : null;   // iDRAC 등록부에 같은 주소(+포트)가 두 번 있어도 한 번만 바꾼다
      rows.push(base({ key, kind: 'idrac', family: 'device', channel: ok && !dup ? 'idrac' : 'none', noChannel: dup ? 'duplicate-address' : ok ? '' : plain ? 'idrac-plain-http' : 'no-channel', name: s(d.name || d.host), hostName: s(d.name || d.host), ip: s(d.host, 255), vcenterId, exec, uuid: s(d.device ? d.device.tag : d.serviceTag, 64), ...(d.device?.split ? { split: d.device.tags } : {}), account: s(d.username, 32), ad: 'unknown', adDc: null, ...(dup ? { dupOf: dup.key, dupName: dup.name } : {}) }));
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

/** 수집 — 지금의 인벤토리 · 등록부 · DB 에서 대상 목록을 만든다. 등록부를 못 읽었으면 던진다(빈 목록으로 답하지 않는다). */
export async function loadTargets(kind = 'os') {
  const [{ store }, { config, loadVcenterConfig }, { listInventory }, { execTargets }, { isMockMode }, { pwDb }, dc] = await Promise.all([
    import('../store.js'), import('../config.js'), import('../central/inventory.js'), import('../vmclone/dispatch.js'), import('../mock/demo/flags.js'), import('./db.js'),
    import('../datacenter/store.js').catch(() => null),
  ]);
  const { fileMissing } = await import('../util/fileMissing.js');   // 134회차: '정말 없는가' 는 ENOENT 만 — 확인 못 함은 '있다' 로 보고 던진다
  const cfg = loadVcenterConfig();
  if (!cfg.file && !fileMissing(path.join(config.configDir, 'vcenters.json'))) throw Object.assign(new Error('vCenter 등록부를 읽지 못했습니다 — 대상 목록을 만들지 않습니다'), { status: 503, code: 'registryUnreadable' });
  // 데모(mock)는 등록부 파일이 비어 있다 — 복제 작업과 같은 조립(targetsNow)으로 수집 스냅샷의 vCenter 를 채운다.
  const { targetsNow } = await import('../vmclone/opDispatch.js');
  const now = targetsNow();
  const vcenters = isMockMode() ? now.vcenters : (cfg.vcenters || []);
  const execMap = isMockMode() ? now.targets : execTargets(vcenters, listInventory(), { mock: false });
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
  let bm = []; let idrac = []; let extra = [];
  if (kind === 'os') {
    const B = await import('../bmstor/registry.js');
    bm = B.listBmServersRaw().map(({ password: _p, ...r }) => r);
    if (B.registryLoadError()) throw Object.assign(new Error('OS 계정 등록부를 읽지 못했습니다 — 대상 목록을 만들지 않습니다'), { status: 503, code: 'registryUnreadable' });   // 74회차 R74S-4: 물리 서버가 말없이 빠진 목록으로 회차를 만들었다
    extra = db.all('SELECT id, corp, kind, name, host, port, agent FROM extra_targets');
    // 데모(mock) 표시용 — '같은 서버' 짝 한 쌍이 보이게 켜진 Linux VM 하나와 같은 주소의 등록 서버 줄을 더한다(v3.118 · 메모리만 · 실제 설치에서는 타지 않는다)
    if (isMockMode()) { const M = await import('../mock/demo/pwrotate.js'); extra = extra.concat(M.demoTwinExtras(snap.vms || [], execMap)); }
  } else if (kind === 'idrac') {
    const R = await import('../idrac/registry.js');
    if (R.registryLoadError?.()) throw Object.assign(new Error('iDRAC 등록부를 읽지 못했습니다 — 대상 목록을 만들지 않습니다'), { status: 503, code: 'registryUnreadable' });
    const [{ deviceReader, saidOf }, H] = await Promise.all([import('./deviceNow.js'), import('../bmusage/onboard/moveHold.js')]);
    const list = R.loadRegistryShared(); const held = H.heldEntries('idrac'); const deviceOf = deviceReader({ list: () => list, held: () => held, heldClaim: H.heldClaim, place: (e) => execAt('idrac', e, execMap), said: saidOf(db) });
    idrac = list.map(({ password: _p, ...r }) => ({ ...r, device: deviceOf(r) }));   // 지금 어느 장비인가(74회차 R74S-3 · 77회차 — 등록부의 태그는 비었거나 앞 장비의 것일 수 있고, 말이 갈리면 모른다)
  }
  // 다른 접근 경로(v3.95) — OS · ESXi 회차는 iDRAC 등록부를 읽어 '등록된 iDRAC 이 있는가' 를 본다. 못 읽어도 대상 목록은 만든다(그 칸만 '확인 못 함').
  let idracAlt = null;
  if (kind === 'os' || kind === 'esxi') {
    try { const R = await import('../idrac/registry.js'); if (!R.registryLoadError?.()) idracAlt = R.loadRegistry().map((d) => ({ type: d.type, name: d.name, hostNames: d.hostNames, serviceTag: d.serviceTag, vcenterId: d.vcenterId }));
      // 엣지가 보고한 iDRAC(원격 서버 목록)도 색인에 넣는다 — 못 읽으면 로컬만으로(엣지 대상은 위에서 확인 못 함으로 남는다)
      try { const { allRemoteServers } = await import('../collector/remoteInventory.js'); for (const d of allRemoteServers().slice(0, 20000)) if (d) idracAlt.push({ type: d.type, name: d.name, hostNames: d.hostNames, serviceTag: d.serviceTag, vcenterId: d.vcenterId }); } catch { /* 로컬만 */ } } catch { idracAlt = null; }
  }
  const vcState = new Map((snap.vcenters || []).filter((v) => v && v.id != null).map((v) => [String(v.id), { status: v.status, stale: v.stale === true }]));
  const rows = composeTargets({ kind, idracAlt, vcState, vms: snap.vms || [], hosts: snap.hosts || [], vcenters, execMap, bm, extra, idrac, marks, ad, winrmPort: winrmPortOf(), demo: isMockMode(), dcOf: (id) => { try { return dc?.datacenterOfVcenter?.(id) || ''; } catch { return ''; } } });
  // 등록은 있는데 지금 수집하지 못한 vCenter — 그 VM · 호스트가 목록에 없다고 '지워진 것' 이 아니다(재검증이 본다 — 랙 73회차)
  const unreadVc = new Set(vcenters.map((v) => String(v.id)).filter((id) => { const st = vcState.get(id); return !st || st.stale || st.status !== 'connected'; }));
  return { rows, vcenters: vcenters.map((v) => ({ id: String(v.id), name: s(v.name || v.id, 120) })), execMap, unreadVc };
}
