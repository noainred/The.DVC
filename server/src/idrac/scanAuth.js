/**
 * iDRAC 대역 스캔의 **인증 실패 정지**(v2.591 — 감사 F3).
 *
 * 왜 필요한가: 스캔은 대역의 **모든 IP** 에 스캔 계정으로 인증한다(IP 하나에 Basic 2 + 세션 1 = 3회, Digest 를
 * 광고하면 4회 — 실측). 비밀번호를 회전하면 전력 폴러는 서버당 1회로 멈추지만(v2.590), 스캔은 **주기마다** 대역의
 * 모든 iDRAC 에 3~4회를 다시 시도했다 — 엣지 기본(1시간)이면 시간당 IP 당 3~4회다. iDRAC IP Blocking 이 켜진 현장은
 * **한 번의 탐침이 포탈 IP 를 차단**해 전력·온도 수집까지 막힌다. 그래서:
 *  ① 주기 스캔은 **직전 스캔에서 인증 실패였던 (대역, IP, 계정)** 을 건너뛴다(`scan|<rangeId>|<ip>`).
 *  ② 등록부에 같은 호스트가 있고 **주 전력 폴러가 같은 계정으로 이미 멈췄으면** 건너뛴다(읽기 전용 조회).
 *  ③ 건너뛴 개수·IP 를 결과·로그·화면에 싣는다(조용한 제외 금지 — scan.js 가 `authSkipped*` 로 돌려준다).
 *  ④ 수동 '지금 스캔' 은 **전부 시도**한다(authGuard 규칙 3). 실패·성공은 수동에서도 기록한다(다음 주기가 안다).
 *  ⑤ 대역 계정을 바꾸면 credHash 가 달라져 **자동 재개**한다(peek 가 null — 성공하면 기록을 지운다).
 *  ⑥ **자기 비밀번호를 쓰는 등록 장비**에는 주기 스캔이 로그인하지 않는다('own-password'). 서버마다 다른 비밀번호를 쓰는 iDRAC 이 대역 안에 있으면 대역 비밀번호는 그 장비에서 반드시 거부된다 —
 *     ①②는 ‘한 번 거부된 뒤’ 를 막을 뿐이라 그 한 번(3~4회 시도)이 대역 계정을 고칠 때마다 · 정지 기록을 잃을 때마다 다시 나갔다(계정 잠금 · 포탈 IP 차단). 등록부의 저장값과 견줘 **보내기 전에** 안다.
 *     인증 실패도 정지도 아니라서 따로 센다(결과 ownPassword*). 등록 정보는 그대로 두고, ‘법인 교체’ 도 그 등록을 지우지 않는다(keepAddrs).
 *     예외 하나: 일괄 변경이 쓴 표지가 없고(손으로 넣은 값 · 예전 판) 주 폴러가 **그 저장값으로 거부당해 멈춘** 장비는 저장값이 틀린 것이 확인됐다 — 예전처럼 대역 값으로 한 번 시도한다
 *     (장비 비밀번호를 함께 바꾸고 대역 계정을 고치면 등록부가 스스로 맞춰지던 ⑤의 흐름. 그것도 거부되면 ①이 막는다).
 *     이름(DNS)으로 등록한 장비는 접속처로 찾을 수 없어 이름 칸(hostNames)의 주소로 알아본다(registry.js namedHostIps). 그 주소가 iDRAC 이 아니라 서버 OS 의 것이면 iDRAC 이 아닌 곳에 로그인하지 않는 것뿐이다.
 *     그 주소로 직접 등록된 줄(예전 스캔이 만든 둘째 줄)이 있어도, 난수로 바뀐 이름 등록 장비와 **다른 장비라고 아는 때**(서비스 태그가 둘 다 있고 다름)만 그 줄대로 한다. 태그를 모르면 주기 스캔은 로그인하지 않는다 —
 *     로그인하지 않는 데까지만이다: 저장 갱신 · 등록 줄 잇기는 태그가 같을 때만 한다(이름 칸의 옛 주소를 쓰는 다른 iDRAC 의 비밀번호를 덮지 않게).
 *  ⑦ **스캔하는 사이 바뀐 장비**: 로그인은 스캔 앞쪽에서, 등록은 맨 끝에서 한다(대역이 크면 몇 분 차이). 그 사이 일괄 변경 · 사람이 바꾼 저장값을 스캔이 옛 값으로 되돌려 쓰지 않게,
 *     시작할 때의 저장값 지문(`start`)을 등록까지 들고 간다. 지문은 이 프로세스의 메모리에만 있고 값은 두지 않는다.
 *  ⑧ **이름만으로 등록한 난수 장비**: 이름 칸에 서버 이름만 있으면 ⑥ 이 알아볼 주소가 없어 대역 비밀번호가 나갔다(재현 — 두 번 거부). 주기 스캔은 시작할 때(`prepare` — scan.js 가 부른다) 접속처의 이름을 풀어 그 주소를 ⑥ 과 같이 본다.
 *     이름 칸에 주소가 있어도 푼다 — 서버 OS 의 주소일 수 있다. 못 풀면 예전과 같다. 대가: 그 주소를 물려받은 새 장비는 주기 스캔에 잡히지 않는다 — ‘자기 비밀번호로 등록된 장비’ 수에 들어 화면이 말한다.
 *
 * ⚠ 정지 파일은 주 폴러(`idrac-auth-stops.json`)와 **나눈다**(`idrac-scan-auth-stops.json`). 판단 근거:
 *   ⓐ 대역은 IP 가 수천 개라(대역당 최대 2,048) 기록이 많고, 주 폴러는 매 60초 그 파일을 읽고 등록 서버마다 조회한다 —
 *      섞으면 그 파일이 스캔 기록으로 불어난다 ⓑ id 체계가 다르다(등록부 id vs 대역·IP) ⓒ 한 실행에 수천 건이
 *      바뀌므로 **지연 기록 + 실행 끝 1회 flush** 를 쓴다(건마다 쓰면 파일 전체를 수천 번 다시 쓴다).
 * ⚠ 비-Dell Redfish(HPE iLO 등 — scan.js 의 '미지원 서버')는 기록하지 않는다. 그 목록은 매 스캔 교체되므로
 *   건너뛰면 화면의 미지원 목록이 조용히 줄어든다(정직 기록: 그 장비에는 스캔마다 Dell 계정 시도가 계속된다).
 */
import { createHmac, randomBytes } from 'node:crypto';
import dns from 'node:dns';
import { createAuthGuard, isUnreadStop } from '../util/authGuard.js';
import { createChangeLogger } from '../util/logThrottle.js';
import { poolRun } from '../util/pool.js';
import { idracAuthStopFor } from './poller.js';
import { tagKey } from '../bmusage/commonTag.js';
import { loadRegistryShared, endpointKey, namedHostIps, PW_BY_ROTATE } from './registry.js';

export const scanAuthGuard = createAuthGuard({ file: 'idrac-scan-auth-stops.json' });

/** 정지 id — 대역마다 따로(같은 IP 를 다른 계정의 두 대역이 가지면 서로의 기록을 지우지 않게). */
export const scanStopId = (rangeId, ip) => `scan|${String(rangeId || '-')}|${ip}`;

/** 주 폴러가 **이 등록 항목의 저장된 계정 · 비밀번호로 거부당해** 멈췄는가 — 저장값이 틀린 것이 장비에서 확인됐다(정지 기록 파일을 못 읽어 건너뛰는 것은 확인이 아니다). 읽기 전용. */
export function storedRefused(entry) { const r = idracAuthStopFor(entry); return !!r && !isUnreadStop(r); }

/** 등록부 host(`https://10.0.0.1:443/`)를 IP 비교용 주소로 — 스킴·포트·끝 슬래시·IPv6 대괄호를 뗀다. */
export function registryHostKey(v) {
  let s = String(v || '').trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/.*$/, '');
  if (s.startsWith('[')) { const m = /^\[([^\]]+)\]/.exec(s); return m ? m[1] : s; }
  const colon = s.lastIndexOf(':');
  if (colon > 0 && s.indexOf(':') === colon && /^\d+$/.test(s.slice(colon + 1))) s = s.slice(0, colon);
  return s;
}

// v2.612 RECENT2612-03: v2.611 까지 임시 스캔이 남긴 scan|adhoc|<ip> 기록 — 어느 주기 스캔도 읽지 않고 쌓이기만 했다.
//   정책을 처음 만들 때 1회 지운다(임시 스캔은 이제 record:false 라 새로 생기지 않는다).
let _adhocPurged = false;
export function purgeAdhocScanStops() {
  if (_adhocPurged) return 0;
  _adhocPurged = true;
  try {
    const n = scanAuthGuard.purgeWhere((id) => id.startsWith('scan|adhoc|'));
    if (n) console.warn(`[idrac-scan] 읽는 곳이 없는 임시 스캔 인증 실패 기록 ${n}건을 정리했습니다(scan|adhoc|*).`);
    return n;
  } catch (e) { console.warn(`[idrac-scan] 임시 스캔 인증 실패 기록 정리 실패: ${e?.message || e}`); return 0; }
}
export function _resetAdhocPurgeForTest() { _adhocPurged = false; }

/* ── ⑦ 스캔이 시작될 때의 저장값 ── */
const START_KEY = randomBytes(32);   // 재시작마다 새로 — 지문을 밖에서 견주거나 되돌릴 수 없다
const markOf = (s) => createHmac('sha256', START_KEY).update(JSON.stringify([endpointKey(s?.host), String(s?.username ?? '').trim().toLowerCase(), String(s?.password ?? '')])).digest('base64');
/**
 * 지금 등록부의 접속 정보 지문(번호 → 주소 · 계정 · 비밀번호의 HMAC).
 * @returns {{ at:number, marks:Map<string,string>, changed(entry:object, ip?:string):boolean }} at = 스캔 시작 시각 · changed = 그 항목의 접속 정보가 그때와 다른가(그때 없던 항목도 다르다).
 *   표지(pwBy) · 이름 · 법인만 바뀐 것은 다르지 않다.
 */
export function scanStartOf(list, at = Date.now()) {
  const marks = new Map(); for (const s of list) if (s?.id) marks.set(String(s.id), markOf(s));
  return { at, marks, changed: (entry) => marks.get(String(entry?.id)) !== markOf(entry) };
}
/*
 * 스캔과 등록을 나눠 하는 길(임시 스캔 · 등록 보류로 맡긴 스캔 → 결과를 본 뒤 등록)은 두 호출 사이에 사람이 끼어 있어 시작 모습을 여기 잠깐 둔다(찾은 주소마다 · 1시간 · 4,096개 — 메모리만).
 *   기억이 없으면(재시작 · 시한 지남 · 스캔 없이 부른 등록) 예전처럼 등록한다. 등록에 성공하면 지운다 — 다시 등록하는 것은 사람이 새로 고른 일이다.
 */
const HELD_MAX = 4096; const HELD_MS = 60 * 60_000; const held = new Map();
const foundIps = (found) => (Array.isArray(found) ? found : []).map((f) => String(f?.ip ?? '').trim().toLowerCase()).filter(Boolean);
export function holdScanStart(found, start, now = Date.now()) {
  if (!start) return;
  for (const ip of foundIps(found)) { held.delete(ip); held.set(ip, { start, until: now + HELD_MS }); }
  while (held.size > HELD_MAX) held.delete(held.keys().next().value);
}
/** 등록하려는 목록을 찾은 스캔의 시작 모습. @returns {{ changed(entry:object, ip:string):boolean, at(ip:string):number, done():void }} at = 그 주소를 찾은 스캔의 시작 시각(모르면 0) */
export function heldScanStart(found, now = Date.now()) {
  const mine = new Map(); for (const ip of foundIps(found)) { const h = held.get(ip); if (h && h.until > now) mine.set(ip, h.start); }
  return { changed: (entry, ip) => mine.get(ip)?.changed(entry) === true, at: (ip) => mine.get(String(ip).toLowerCase())?.at || 0, done() { for (const ip of mine.keys()) held.delete(ip); } };
}

/* ── ⑧ 이름으로 등록한 난수 장비의 주소 ── */
const NAME_MAX = 512; const NAME_AT_ONCE = 2; const NAME_WAIT_MS = 3_000; const NAME_KEEP_MS = 10 * 60_000;
const nameIps = new Map(); let nameBusy = 0; let shouldLogNames = createChangeLogger();   // 이름 → { ips, at } — 마지막으로 푼 주소와 물은 때(메모리만)
export function _resetNameLookupForTest() { nameIps.clear(); nameBusy = 0; shouldLogNames = createChangeLogger(); }
const osLookup = (name) => new Promise((ok, no) => { dns.lookup(name, { all: true }, (e, list) => (e ? no(e) : ok(list))); });
/**
 * 이름들의 주소를 묻는다. OS 의 이름 풀이는 파일 · 암호화와 같은 작업 스레드(기본 4개)를 쓰고 끊을 수 없다 — 답하지 않는 DNS 가 그것을 다 잡지 않게 **둘까지만**(앞 스캔에서 답이 없는 것까지 세어) 띄우고, 스캔을 늦추지 않게 모두 합해 3초만 기다린다.
 *   (IP 스캔의 이름 묻기(ipam/scan.js lookupMany)를 쓰지 않는 까닭: 그것은 시한이 지난 물음을 버리고 다음을 띄운다 — 따로 뜬 프로세스에서만 도는 전제다.)
 *   늦게 온 답은 다음 대역이 쓴다. 10분 안에 물은 이름은 다시 묻지 않고(대역마다 되풀이하지 않게), 못 물은 이름 · 오래된 이름부터 묻는다. 잠깐의 실패는 앞서 푼 주소를 잊지 않는다(없는 이름이라고 답하면 잊는다).
 * @param {string[]} names 먼저 물을 것부터 @returns {Promise<Map<string, {ips:string[], at:number}>>}
 */
export async function lookupNames(names, { lookup = osLookup, now = Date.now, waitMs = NAME_WAIT_MS } = {}) {
  const want = new Set(names); for (const k of nameIps.keys()) if (!want.has(k)) nameIps.delete(k);
  const t = now(); const age = (n) => nameIps.get(n)?.at ?? -Infinity; const todo = [...want].filter((n) => t - age(n) >= NAME_KEEP_MS).sort((a, b) => (age(a) === age(b) ? 0 : age(a) - age(b))).slice(0, NAME_MAX);
  const free = NAME_AT_ONCE - nameBusy; if (!todo.length || free <= 0) return nameIps;
  let over = false; let timer; const ask = async (n) => {
    if (over) return; const was = nameIps.get(n)?.ips || []; let ips = was; nameBusy += 1; nameIps.set(n, { ips: was, at: t });
    try { const list = await lookup(n); ips = (Array.isArray(list) ? list : []).map((x) => String(x?.address || '').toLowerCase()).filter(Boolean); } catch (e) { if (e?.code === 'ENOTFOUND') ips = []; }
    finally { nameBusy -= 1; } nameIps.set(n, { ips, at: t });
  };
  try { await Promise.race([poolRun(todo, free, ask), new Promise((ok) => { timer = setTimeout(ok, waitMs); })]); } finally { over = true; clearTimeout(timer); }
  return nameIps;
}

/**
 * 한 번의 스캔에 쓰는 정책.
 * @param {{rangeId?:string, username:string, password:string, periodic?:boolean, record?:boolean}} p
 *   record — false 면 성공·실패를 기록하지 않는다(v2.612 RECENT2612-03 — 임시 스캔. 대역 id 가 없어 읽는 곳이 없다).
 *   names — 이름 풀이의 주입(시험용 — lookupNames 의 둘째 인자).
 * @returns {{skip(ip:string): (null|'scan'|'registered'|'own-password'), own(ip:string): boolean, ownSkipped: Set<string>, noteAuthFailed(ip:string, reason?:string): void,
 *            noteOk(ip:string): void, flush(): void, prepare(): Promise<void>, periodic: boolean, start: ReturnType<typeof scanStartOf>}}
 *   prepare — 첫 주소를 보기 전에 한 번(⑧). 부르지 않아도 스캔은 돈다(이름만으로 등록한 장비를 알아보지 못할 뿐이다).
 *   start — 이 스캔이 시작될 때의 저장값 지문(⑦). 등록(registerScanned)에 넘긴다.
 *   own — 등록부의 저장 계정 · 비밀번호가 대역 값과 다른 장비인가(수동 스캔도 묻는다 — 결과에 몇 대인지 말한다) · ownSkipped — 그래서 로그인하지 않은 주소.
 */
export function makeScanAuthPolicy({ rangeId = '', username = '', password = '', periodic = false, ilo = null, record = true, names = {} } = {}) {
  purgeAdhocScanStops();
  // v2.610: iLO 계정이 있으면 스캔 정지 기록의 자격증명 지문에 두 계정을 **함께** 넣는다 — 어느 쪽을 고쳐도
  //   자동 재개된다. 등록 서버 정지 대조는 그 서버의 벤더 계정으로 한다(HPE 는 iLO 계정).
  const iloU = String(ilo?.username || '').trim();
  const iloP = typeof ilo?.password === 'string' ? ilo.password : '';
  const hasIlo = Boolean(iloU && iloP);
  const cred = hasIlo ? { username: `${username}|ilo:${iloU}`, password: `${password}\u0001${iloP}` } : { username, password };
  const credForEntry = (s) => (hasIlo && String(s?.vendor || '').toLowerCase() === 'hpe') ? { username: iloU, password: iloP } : { username, password };
  const byHost = new Map(); const byAddr = new Map();   // byAddr = 스캔이 보는 접속처(기본 포트)의 등록 항목 전부 — 같은 주소에 줄이 둘일 수 있다
  const byNameIp = new Map(); const named = [];   // 이름(DNS)으로 등록한 항목 — 이름 칸의 주소 · 풀어낸 주소(⑧)로. named = 그 가운데 난수로 바뀐 것
  const addName = (ip, s) => { const l = byNameIp.get(ip); if (!l) byNameIp.set(ip, [s]); else if (!l.includes(s)) l.push(s); };
  let start = scanStartOf([]);   // 등록부를 읽지 못했으면 모든 항목이 ‘바뀐 것’ 이다 — 모르는 채로 덮지 않는다
  try {
    const list = loadRegistryShared(); start = scanStartOf(list);
    for (const s of list) {
      const h = registryHostKey(s?.host);
      if (h && s?.id) { const l = byHost.get(h); if (l) l.push(s); else byHost.set(h, [s]); }
      const a = s?.type === 'ome' ? '' : endpointKey(s?.host); if (a) { const l = byAddr.get(a); if (l) l.push(s); else byAddr.set(a, [s]); }
      const ips = namedHostIps(s); if (!ips) continue;
      for (const ip of ips) addName(ip, s);
      if (s.pwBy === PW_BY_ROTATE) named.push({ name: endpointKey(s.host), s, bare: !ips.length });
    }
  } catch { /* 등록부를 못 읽으면 ② ⑥ 판정만 빠진다 — ① 은 그대로 */ }
  const ownSkipped = new Set();
  const isOwn = (ip) => {
    const key = String(ip).toLowerCase(); const here = byAddr.get(key); const l = here || byNameIp.get(key); if (!l) return false;
    const range = (s) => { const c = credForEntry(s); return String(s.username || '').trim().toLowerCase() === String(c.username || '').trim().toLowerCase() && s.password === c.password; };
    if (l.some((s) => s.pwBy === PW_BY_ROTATE && !range(s))) return true;   // 저장값을 지금 열지 못해 비어 보여도 — 표지가 ‘대역 값이 아니다’ 를 말한다
    // 이름으로 등록한 줄이 난수로 바뀐 같은 장비다 — 예전 스캔이 만든 둘째 줄의 옛 공통 비밀번호를 다시 보내지 않는다. 태그를 몰라 가리지 못하면 주기 스캔만 보내지 않는다(수동 스캔이 세는 대수는 아는 것만이다)
    const tags = here ? here.map((s) => tagKey(s.serviceTag)).filter(Boolean) : []; const same = (n) => { const t = tagKey(n.serviceTag); return t && tags.length ? tags.includes(t) : !!periodic; };
    if (here && byNameIp.get(key)?.some((n) => n.pwBy === PW_BY_ROTATE && !range(n) && same(n))) return true;
    return !l.some(range) && l.some((s) => s.username && s.password && !storedRefused(s));
  };
  return {
    periodic: !!periodic,
    start,
    ownSkipped,
    own: isOwn,
    async prepare() {
      if (!periodic || !named.length) return;
      const known = await lookupNames(named.sort((a, b) => b.bare - a.bare).map((x) => x.name), names); let blind = 0;   // 주소가 어디에도 없는 장비부터
      for (const { name, s, bare } of named) { const ips = known.get(name)?.ips || []; for (const ip of ips) addName(ip, s); if (bare && !ips.length) blind += 1; }
      if (blind && shouldLogNames('blind', blind)) console.warn(`[idrac-scan] 일괄 변경으로 비밀번호를 바꾼, 이름으로 등록한 iDRAC ${blind}대의 주소를 알아내지 못했습니다 — 그 장비가 스캔 대역 안에 있으면 대역 비밀번호로 로그인을 시도합니다. 이 서버의 DNS 설정을 확인해 주십시오.`);
    },
    skip(ip) {
      if (!periodic) return null;
      if (isOwn(ip)) {
        const key = String(ip).toLowerCase(); ownSkipped.add(key); for (const s of byNameIp.get(key) || []) ownSkipped.add(endpointKey(s.host));   // 이름으로 등록한 줄은 접속처가 이름이다 — 법인 교체가 지우지 않게
        return 'own-password';
      }
      if (scanAuthGuard.peekAuthStop({ id: scanStopId(rangeId, ip), ...cred })) return 'scan';
      // 같은 계정으로 주 폴러가 이미 멈췄다 — 넘긴 자격증명이 기록과 다르면 peek 가 null(스캔 계정이 고쳐졌을 수 있다). 같은 주소의 줄이 둘이면 어느 줄에서 멈췄어도 같은 장비다.
      if (byHost.get(String(ip).toLowerCase())?.some((s) => idracAuthStopFor({ id: s.id, host: s.host, ...credForEntry(s) }))) return 'registered';
      return null;
    },
    noteAuthFailed(ip, reason) {
      if (!record) return;
      const id = scanStopId(rangeId, ip);
      scanAuthGuard.markAuthStopped(id, { id, ...cred }, reason || '스캔 인증 실패', { defer: true });
    },
    noteOk(ip) { if (!record) return; scanAuthGuard.clearAuthStop(scanStopId(rangeId, ip), { defer: true, dev: { id: scanStopId(rangeId, ip), ...cred } }); },
    flush() { scanAuthGuard.flush(); },
  };
}
