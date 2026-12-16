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

const execOf = (tg) => (!tg ? 'none' : tg.where === 'local' ? 'local' : tg.where === 'edge' ? `edge:${tg.agent}` : tg.where === 'conflict' ? 'conflict' : 'none');

/** AD 가입 판정(순수). adCorp: { complete:boolean, names:Map<짧은이름, {dc, laps, disabled}> } | undefined */
export function adStateOf(name, adCorp) {
  if (!adCorp || !adCorp.complete) return { ad: 'unknown', dc: null, laps: null };
  const hit = adCorp.names.get(shortName(name));
  const b = (v) => (v == null ? null : !!v);   // 못 읽은 표지는 '아님' 이 아니라 모름
  return hit ? { ad: 'joined', dc: b(hit.dc), laps: b(hit.laps) } : { ad: 'unjoined', dc: false, laps: false };
}

/**
 * @param {object} p
 * @param {'os'|'esxi'|'idrac'} p.kind
 * @param {object[]} p.vms · p.hosts 인벤토리 · @param {object[]} p.vcenters 등록부(id · name)
 * @param {Map<string, object>} p.execMap vcenterId → 실행 위치 · @param {object[]} p.bm bmstor 서버 · p.extra 추가 대상 · p.idrac iDRAC 등록부
 * @param {Map<string, object>} p.marks key → {kind, laps} · @param {Map<string, object>} p.ad corp → adCorp
 * @param {number} [p.winrmPort] 물리 Windows 서버의 WinRM 포트(설정값)
 * @param {(vcId:string)=>string} [p.dcOf] vCenter → 데이터센터 id(법인 선택 막대용)
 */
export function composeTargets({ kind = 'os', vms = [], hosts = [], vcenters = [], execMap = new Map(), bm = [], extra = [], idrac = [], marks = new Map(), ad = new Map(), winrmPort = 5986, dcOf = () => '', demo = false }) {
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
    return { port: 0, moref: '', folderPath: null, vmFolder: '', power: '', tools: '', ...o, corp, corpName: vcName.get(corp) || (corp ? corp : '법인 미지정'), datacenterId: corp ? dcOf(corp) : '', type: o.kind, laps: mark?.laps === 1 ? true : (o.laps ?? null) };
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
      const name = s(vm.guestHostName || vm.dns?.stack?.hostName || vm.name);
      const a = fam === 'windows' || fam === 'linux' ? adStateOf(name, ad.get(String(vm.vcenterId))) : { ad: 'unknown', dc: null, laps: null };
      rows.push(base({ key, kind: k, family: fam, channel, noChannel, name: s(vm.name), hostName: name, ip: IPV4.test(s(vm.ipAddress)) ? s(vm.ipAddress) : '', vcenterId: String(vm.vcenterId), exec,
        moref: /^vm-[0-9]{1,12}$/.test(moref) ? moref : '', esxHost: s(vm.host), folderPath: typeof vm.folderPath === 'string' ? vm.folderPath : null, vmFolder: s(vm.folder), power: s(vm.powerState, 20), tools: s(vm.toolsStatus, 20), ad: a.ad, adDc: a.dc, laps: a.laps }));
    }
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
      rows.push(base({ key, kind: fam ? `bm-${fam}` : 'bm-unknown', family: fam, channel, noChannel, name: s(o.name || o.host), hostName: s(o.name || o.host), ip: s(o.host, 255), port, vcenterId, exec, source: src, ad: a.ad, adDc: a.dc, laps: a.laps, ...(dup ? { dupOf: dup.key, dupName: dup.name } : {}) }));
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
      rows.push(base({ key: `esxi:${h.id}`, kind: 'esxi', family: 'device', channel: ok ? 'esxi' : 'none', noChannel: ok ? '' : 'no-channel', name: s(h.name), hostName: s(h.name), ip: s(h.mgmtIp || h.name, 255), vcenterId: String(h.vcenterId), exec, moref, ad: 'unknown', adDc: null }));
    }
  } else if (kind === 'idrac') {
    for (const d of idrac) {
      if (!d?.id) continue;
      const vcenterId = s(d.vcenterId, 128);
      const tg = vcenterId ? execMap.get(vcenterId) : null;
      const exec = tg ? execOf(tg) : 'local';
      const ok = !!s(d.host) && exec !== 'none' && exec !== 'conflict';
      const key = `idrac:${d.id}`;
      const dup = ok ? claim('idrac', exec, d.host, 0, key, s(d.name || d.host)) : null;   // iDRAC 등록부에 같은 주소가 두 번 있어도 한 번만 바꾼다
      rows.push(base({ key, kind: 'idrac', family: 'device', channel: ok && !dup ? 'idrac' : 'none', noChannel: dup ? 'duplicate-address' : ok ? '' : 'no-channel', name: s(d.name || d.host), hostName: s(d.name || d.host), ip: s(d.host, 255), vcenterId, exec, account: s(d.username, 32), ad: 'unknown', adDc: null, ...(dup ? { dupOf: dup.key, dupName: dup.name } : {}) }));
    }
  }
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
  const path = await import('node:path'); const { fileMissing } = await import('../util/fileMissing.js');   // 134회차: '정말 없는가' 는 ENOENT 만 — 확인 못 함은 '있다' 로 보고 던진다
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
  for (const l of db.all('SELECT corp, complete FROM ad_links')) ad.set(l.corp, { complete: l.complete === 1, names: new Map() });
  for (const c of db.all('SELECT corp, name, dc, laps, disabled FROM ad_computers')) ad.get(c.corp)?.names.set(c.name, c);
  let bm = []; let idrac = []; let extra = [];
  if (kind === 'os') {
    const B = await import('../bmstor/registry.js');
    bm = B.listBmServersRaw().map(({ password: _p, ...r }) => r);
    extra = db.all('SELECT id, corp, kind, name, host, port, agent FROM extra_targets');
  } else if (kind === 'idrac') {
    const R = await import('../idrac/registry.js');
    if (R.registryLoadError?.()) throw Object.assign(new Error('iDRAC 등록부를 읽지 못했습니다 — 대상 목록을 만들지 않습니다'), { status: 503, code: 'registryUnreadable' });
    idrac = R.loadRegistry().map(({ password: _p, ...r }) => r);
  }
  const rows = composeTargets({ kind, vms: snap.vms || [], hosts: snap.hosts || [], vcenters, execMap, bm, extra, idrac, marks, ad, winrmPort: winrmPortOf(), demo: isMockMode(), dcOf: (id) => { try { return dc?.datacenterOfVcenter?.(id) || ''; } catch { return ''; } } });
  return { rows, vcenters: vcenters.map((v) => ({ id: String(v.id), name: s(v.name || v.id, 120) })), execMap };
}
