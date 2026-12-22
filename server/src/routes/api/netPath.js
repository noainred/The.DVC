/**
 * 통신 경로 점검(net-path) 라우트(v3.88 — 사용자 2026-11-26 "VM, 베어메탈 서버가 어디와 통신하고 패킷드랍이나 로스가 어느 구간에서 발생하는지 확인하는 기능" ·
 *   2026-12-08 "구현해줘" — 범위 '1차 + 법인 현황' · 설계 docs/design/net-path).
 *
 *  GET /tools/net-path/find?q=<이름 · IP · MAC>            서버 후보(VM · ESXi 호스트 · 베어메탈)
 *  GET /tools/net-path/server?ref=<후보>&range=1h|6h|24h|7d  앞 구간(게스트 NIC · 호스트 vmnic 버튼 · 베어메탈 NIC) + 통신 상대(흐름 기록)
 *  GET /tools/net-path/path?ref=&peer=&range=               상대까지 경로(⑭ 계산 하나) + 홉 포트마다 드롭 · 오류 기간 합
 *  GET /tools/net-path/fleet?days=1|7|30                    법인별 '드롭 · 오류가 늘어난 스위치 포트 → 그 포트를 쓰는 서버'
 *
 * 새 수집은 없다 — 판정은 이미 있는 코어를 잇는다(netpath/core.js 머리말). 접근: tools + 전체 범위(fullScopeOnly — CVP 기능과 같다) + 도구 키 net-path(toolAccess).
 * **비관리자 판본**: 주소(IP · MAC)를 가린다 — 이름으로 이은 끝은 이름만, 잇지 못한 주소는 '(주소 가림)'(CVP 흐름 · 경로 추적과 같은 등급).
 *   상대 · 베어메탈 고르기 값은 불투명 토큰(maskedIdToken)이라 주소가 글자로 오가지 않는다(관리자도 같은 토큰 — 판본마다 길을 둘로 만들지 않는다).
 *   베어메탈 고르기 값은 **토큰만** 받는다(원문 'bm:<agent>␁<IP>␁<vc>' 를 받으면 200/404 로 그 주소의 서버가 있는지 알 수 있었다 — v3.88 점검 B S2 · 반증 R3-3).
 *   베어메탈 이름 · 키가 주소면(iDRAC 을 IP 로 등록) 원천(베어메탈 사용률 maskBmIdentity)과 같은 판정으로 가리고, 이름이 비면 키로 대신하지 않는다(S1 · R3-1 · R3-2).
 *   응답 전체의 MAC 모양 글자는 CVP 공통 가림과 같은 판정(cvp/keyMask.js maskDeviceKeysAsync)으로 가린다 — 이 라우트는 /tools/cvp 밖이라 공통 처리를 비켜 갔다(S3).
 *   고르기 값(ref) 칸만 가림에서 뺀다: 토큰('masked-' + 16진 12자리)이 MAC 모양이라 그대로 걸면 '(MAC 가림)' 이 되어 고르기가 깨진다(실제로 돌려 확인).
 * 무거운 조회는 heavyGate(동시 상한 · 같은 조회 합류).
 * **원천 기능의 권한을 그대로 따른다**(가림 · 권한은 그 값이 실리는 응답 경로 전부에): 흐름 · 경로 · 포트 · 법인 현황 = CVP 도구('cvp') ·
 *   베어메탈 NIC · 후보 = 베어메탈 사용률('bm-usage') · 게스트 NIC 이슈 = 관리자 전용(원천 /admin/security/net-issues 가 adminOnly).
 *   응답이 이 판정으로 갈리므로 같은 조회 합류 열쇠(heavyKey)에 판정 비트를 넣는다(권한이 다른 두 사용자가 한 결과를 나눠 받지 않게 — v2.932 A1-01 과 같은 함정).
 */
import { randomBytes } from 'node:crypto';
import { requirePerm } from '../../auth/auth.js';
import { issueFor } from '../../auth/toolAccess.js';
import { isAdminReq, maskedIdToken, MASK_TOKEN_PREFIX, addressMatcher, extendMatcher, maskedAddressName, isWholeAddress } from '../../auth/addressMask.js';
import { maskDeviceKeysAsync } from '../../cvp/keyMask.js';
import { corpResolver } from '../../cvp/overview.js';
import { fullScopeOnlyWith } from '../admin/shared.js';
import { config } from '../../config.js';
import { store } from '../../store.js';
import { listServers } from '../../cvp/registry.js';
import { heavyJson, heavyKey } from '../../cvp/heavyGate.js';
import * as cdb from '../../cvp/db.js';
import { switchIndex, uplinkPortsOf, hostPortsOf, normPort, liftChannels } from '../../cvp/topology.js';
import { parseQuery, subjectsOf, MANY_MACS } from '../../cvp/locate.js';
import { PARTS_EVERY_MS, EDGE_FULL_REFRESH_MS } from '../../cvp/faults.js';
import * as fstore from '../../cvp/flow/store.js';
import { TOP_NODE, TOP_FINE_CENTRAL } from '../../cvp/flow/agg.js';
import { loadFlowSettings } from '../../cvp/flow/settings.js';
import { listDatacenters, datacenterOfVcenter } from '../../datacenter/store.js';
import { getNetIssues, netScanSeen } from '../../security/netIssueStore.js';
import { isMockMode } from '../../mock/demo/flags.js';
import { createYielder } from '../../util/timeSlice.js';
import { loadSettings as loadCvpSettings, LIMITS as CVP_LIMITS } from '../../cvp/settings.js';
import { numOrNull } from '../../util/numOrNull.js';
import { kickDemo } from './cvp.js';
import { baseOf, hostNamesOf, nameFromMacKey, NAMELESS } from './cvpNet.js';
import { planRange, nameIndex, nameFor, agentCorps, nodeLabels, agentsWithUnassigned } from './cvpFlow.js';
import { pathCompute } from './cvpPath.js';
import {
  NETPATH_RANGES, partnersOf, hopPorts, portState, pathVerdict, altSummary, altEndsFor, withAltEnds, macIndexOf, dropPortsOf, serversOnPort, portKind, groupByCorp, FLEET_PORTS_MAX, corpRel, gapLimit,
  singleHostOf, LATE_START_SHARE, operFreshMs,
} from '../../netpath/core.js';

const toolsPerm = requirePerm('tools');
const fullScopeOnly = fullScopeOnlyWith('통신 경로 점검은 전체 범위(vCenter 제한 없는) 계정만 볼 수 있습니다.');
const view = [toolsPerm, fullScopeOnly];
const MASKED = '(주소 가림)';
const DB_DOWN = { ok: false, reason: '중앙 CVP DB 를 열지 못했습니다.' };
const FLOW_DOWN = { ok: false, reason: '흐름 DB 를 열지 못했습니다.' };
const BM_DOWN = { ok: false, reason: '베어메탈 목록을 다 읽지 못했습니다(이 노드 또는 엣지 보관분) — 잠시 뒤 다시 시도해 주세요.' };
const devKey = (a, c, k) => `${a}\u0000${c}\u0000${k}`;
const qstr = (v, n = 128) => (typeof v === 'string' ? v.slice(0, n) : '');
const isEdge = () => !!config.agent?.centralUrl;
const V4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
// 흐름 주소 모양 + IPv4 이거나 ':' 가 든 IPv6 — 16진 글자만으로 된 이름('dc01' · 'cafe')을 주소로 받지 않는다(점검 A6 — 흐름 칸이 'IP 모름' 대신 '대화 없음' 을 말했다)
const ipOk = (s) => { if (typeof s !== 'string') return false; const l = s.toLowerCase(); return fstore.FLOW_IP_RE.test(l) && (V4.test(l) || l.includes(':')); };
/** 한 서버의 주소 상한(VM 이 주소를 많이 가져도 흐름 조회는 이만큼만 — 넘으면 밝힌다). */
export const SUBJECT_IPS_MAX = 8;
export const FIND_MAX = 30;
/** 베어메탈 NIC 줄 상한(넘으면 nicsTotal 로 밝힌다 — 점검 B L3). */
export const BM_NICS_MAX = 32;
/**
 * MAC 표가 이보다 오래되면 '오래된 표'(macStale) — MAC 표는 부품 주기에 읽고 읽을 때마다 시각이 갱신된다(cvp/db.js saveL2). 기억 시간은 VLAN · 채널 기억과 같은
 *   부품 주기 × 3(cvp/client.js L2CFG_TTL_MS). ⚠ 엣지가 보낸 표는 그 엣지의 부품 주기로 읽는다 — 엣지가 주기를 늘렸으면 이 문턱이 이르다(추정 · 남는 한계).
 */
export const MAC_STALE_MS = 3 * PARTS_EVERY_MS;
/** MAC 표가 오래됐다고 보는 나이 — 엣지가 보낸 표는 바뀌지 않으면 전량 갱신 주기마다만 다시 오므로 그만큼 넓힌다(partsFresh 와 같은 여유 · 반증 3회차 N5 · 점검 B3-1).
 *   ⚠ 엣지만 부품 주기(CVP_PARTS_EVERY_MS)를 늘렸으면 중앙은 그 값을 몰라 여전히 일찍 '오래됨' 이라 말할 수 있다(partsFresh 와 같은 정직 기록). */
export const macStaleAfterMs = (viaEdge) => MAC_STALE_MS + (viaEdge ? EDGE_FULL_REFRESH_MS : 0);
/** 링크 상태 신선도는 netpath/core.js operFreshMs 하나(경로 끝 고르기와 같이 쓴다 — 다시 내보낸다). */
export { operFreshMs };
/** 엣지가 보낸 포트 표본의 전송 지연 여유 — 중앙은 엣지 push 주기(기본 5분)만큼 늦게 받는다. 꼬리 유예 · 끝 공백 문턱에 더한다(엣지 push 주기를 바꿨으면 중앙은 모른다 — 넉넉히 10분). */
export const EDGE_PUSH_SLACK_MS = 10 * 60_000;
const rangeOf = (req) => (Object.hasOwn(NETPATH_RANGES, req.query.range) ? req.query.range : '24h');
const dcName = () => { try { return new Map(listDatacenters().map((d) => [String(d.id), String(d.name || d.id)])); } catch { return new Map(); } };
const corpIdOfVc = (vc) => { try { return String(datacenterOfVcenter(vc) || ''); } catch { return ''; } };
/** 원천 기능 권한(사용자 재정의 포함 — issueFor 하나). 판정이 던지면 거부로 본다. */
export function sourceAccess(req) {
  const ok = (k) => { try { return !issueFor(req.user, k); } catch { return false; } };
  return { cvp: ok('cvp'), bm: ok('bm-usage'), guest: isAdminReq(req), cvpReason: (() => { try { return issueFor(req.user, 'cvp')?.reason || ''; } catch { return '권한을 확인하지 못했습니다.'; } })() };
}
// 거부 사유 글자도 응답에 실리므로 열쇠에 넣는다(사유가 다른 두 사용자가 한 결과를 나눠 받지 않게 — 점검 B L9)
const accessBits = (a) => `${a.cvp ? 'c1' : `c0:${String(a.cvpReason || '').slice(0, 200)}`}${a.bm ? 'b1' : 'b0'}${a.guest ? 'g1' : 'g0'}`;

/**
 * 비관리자 응답 마무리 — ① **주소(IPv4 · IPv6) 글자 전체**를 '(주소 가림)' 으로(이름이 곧 주소인 ESXi 호스트 · 상대 · vCenter — 반증 2회차 R3:
 *   상대 ip 칸은 가렸는데 name 칸이 그 주소였다 · 베어메탈만 '이름 = 주소' 판정을 했다) ② MAC 모양 글자를 CVP 공통 가림과 같은 판정으로
 *   (장비 이름 · 키 · 메모 · 이름에 든 MAC — cvp/keyMask.js maskDeviceKeysAsync).
 *   서버가 만든 값은 자리표로 비켜 두었다가 되돌린다: 고르기 값(ref — 토큰 · 인벤토리 id) · 가림 토큰 · 가린 이름('masked-<16진 12>' · '… (이름 가림)').
 *   토큰의 16진 12자리가 MAC 모양이라 그대로 가리면 고르기가 깨지고 가린 이름끼리 구분이 사라진다(실제로 돌려 확인 — '(MAC 가림) (이름 가림)').
 *   자리표는 **부를 때마다 새 표식**(16진이 아닌 글자 — MAC 판정에 걸리지 않는다)이라 자료 글자가 자리표로 바뀌지 않는다
 *   (반증 2회차 R3b: 고정 표식 '\u0002' + 번호여서 자료 글자 '\u00020' 이 다른 줄 값으로 바뀌었다).
 *   ⚠ 남는 것(정직 기록): 장비가 스스로 이름을 정확히 'masked-<16진 12>' 로 붙이면 그 글자는 가리지 않는다(그 16진이 MAC 이어도) — 모양으로 가리는 판정의 한계.
 *   주소는 글자 **전체**가 주소일 때만 가린다(이름 안에 든 주소 조각 'web-10.0.0.5' 은 원천 화면들과 같이 그대로).
 */
const TOKEN_SHAPE = /^masked-[0-9a-f]{12}(?: \(이름 가림\))?$/;
const keepRaw = (k, x) => typeof x === 'string' && (k === 'ref' || TOKEN_SHAPE.test(x));
// 글자 전체가 주소인가 — 흐름 설명(cvpFlow explain)과 같은 판정 하나(auth/addressMask.js isWholeAddress — 복제하지 않는다)
const isAddr = isWholeAddress;
const NONCE_ABC = 'ghijklmnopqrstuvwxyz';
function slotMark() { return `\u0002${Array.from(randomBytes(12), (b) => NONCE_ABC[b % NONCE_ABC.length]).join('')}:`; }
function stashRefs(v, refs, mark, depth = 0) {
  if (depth > 40 || !v || typeof v !== 'object') return v;
  const one = (k, x) => (keepRaw(k, x) ? `${mark}${refs.push(x) - 1}` : isAddr(x) ? MASKED : stashRefs(x, refs, mark, depth + 1));
  if (Array.isArray(v)) return v.map((x) => one('', x));
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = one(k, x);
  return o;
}
function unstashRefs(v, refs, mark, depth = 0) {
  if (depth > 40 || !v || typeof v !== 'object') return v;
  const back = (x) => {
    if (typeof x !== 'string' || !x.startsWith(mark)) return typeof x === 'string' ? x : unstashRefs(x, refs, mark, depth + 1);
    const n = Number(x.slice(mark.length));
    return Number.isInteger(n) && n >= 0 && n < refs.length ? refs[n] : x;
  };
  if (Array.isArray(v)) return v.map(back);
  const o = {};
  for (const [k, x] of Object.entries(v)) o[k] = back(x);
  return o;
}
export async function maskNetPathBody(body) {
  const refs = []; const mark = slotMark();
  return unstashRefs(await maskDeviceKeysAsync(stashRefs(body, refs, mark)), refs, mark);
}
/** heavyJson 계산을 감싸 비관리자 판본이면 본문을 가린다(오류 본문 포함 — 사유 글자에 장비 이름이 실릴 수 있다). */
const finishing = (admin, fn) => async (hx) => {
  const r = await fn(hx);
  return admin || !r || !r.body ? r : { ...r, body: await maskNetPathBody(r.body) };
};
const CVP_DENIED = (a) => ({ status: 403, body: { ok: false, reason: `통신 상대 · 경로 · 포트 값은 CVP 자료입니다 — ${a.cvpReason || 'CVP 기능 권한이 없습니다.'}` } });

/* ── 서버 후보(VM · ESXi 호스트 · 베어메탈) ─────────────────────────────────────────────────────────────────── */

/**
 * 베어메탈 대상(이 노드 + 엣지 보관분). 실패하면 빈 목록 + 사유(후보에서 빠졌음을 밝힌다 — 무음 실패 금지).
 *   match = 원천(베어메탈 사용률 perfAddressMatcher)과 **같은 주소 판정기** — 등록부 전체 · iDRAC 등록부 · 엣지 보관분 주소. 그 대상 자신의 주소만 보면
 *   다른 대상의 FQDN 과 같은 이름이 원천에서는 가려지고 여기서는 보였다(점검 B N2 · 반증 2회차 R3c). 못 만들면 null(호출자가 자기 주소만으로 — 그 사실은 남는 한계).
 */
async function bmTargets() {
  const out = []; const errors = []; let tg = null; let edgeList = null;
  try {
    const { currentTargets } = await import('../../bmusage/poller.js');
    tg = await currentTargets();
    const agent = config.agent?.name || '';
    for (const x of Array.isArray(tg?.targets) ? tg.targets : []) out.push({ via: 'local', agent, t: x, os: typeof x?.osHost === 'object' && x.osHost ? String(x.osHost.host || '') : String(x?.osHost || '') });
  } catch { errors.push('local'); }
  try {
    const { listEdgeBmUsage } = await import('../../central/bmUsageEdgePull.js');
    edgeList = listEdgeBmUsage() || [];
    for (const rec of edgeList) {
      for (const x of Array.isArray(rec?.snap?.targets) ? rec.snap.targets : []) out.push({ via: 'edge', agent: String(rec.agent || ''), t: x, os: String(x?.osHostName || '') });
    }
  } catch { errors.push('edge'); }
  let match = null;
  try {
    const { perfAddressMatcher, bmAddressHosts } = await import('./bmUsage.js');
    match = (await perfAddressMatcher({ bmAddressHosts, listEdgeBmUsage: async () => edgeList || [] }, tg || { targets: [] })).match;
  } catch { match = null; }
  return { list: out, errors, match };
}
const bmRawRef = (b) => `bm:${b.agent}\u0001${String(b.t?.key ?? '')}\u0001${String(b.t?.vcenterId ?? '')}`;
/** 베어메탈 고르기 값 — 토큰만(원문을 받지 않는다 · 점검 B S2). */
const bmToken = (b) => maskedIdToken(bmRawRef(b));
const strs = (...xs) => xs.filter((x) => typeof x === 'string' && x);
/** 그 대상의 주소 판정기 — 원천 판정기(base · 등록부 전체 주소) + 자기 주소(iDRAC · OS) 표기 변형. base 가 없으면 IP · IPv6 리터럴 + 자기 주소. */
const bmMatch = (b, base = null) => extendMatcher(base || addressMatcher([]), strs(b.os, b.t?.idracHost, b.t?.idrac?.host, b.t?.osHostName));
/**
 * 베어메탈 이름(화면 글자). 관리자 = 이름(없으면 키). 비관리자 = 이름이 주소면 '<토큰> (이름 가림)'(원천 maskBmIdentity 와 같은 글자) · 이름이 없으면
 *   (이름 없는 장비) — 키로 대신하지 않는다(키가 곧 주소일 수 있다 · 반증 R3-2).
 */
function bmLabel(b, admin, base = null) {
  const nm = String(b.t?.name || '');
  if (admin) return nm || String(b.t?.key || '') || NAMELESS;
  if (!nm) return NAMELESS;
  return bmMatch(b, base)(nm) ? maskedAddressName(nm) : nm;
}

/**
 * 고르기 값 → 서버. vm:<id> · host:<id> 는 그대로(인벤토리 id), 베어메탈은 토큰(키가 주소일 수 있다).
 * @returns {Promise<{type:'vm'|'host'|'bm', name:string, vcenterId:string, ips:string[], ipsTruncated?:boolean, host?:{id:string,name:string}|null, vm?:object, bm?:object}|null>}
 */
async function subjectOf(ref, snap, acc = { bm: false }, admin = false) {
  const r = String(ref || '');
  const v4first = (ips) => [...new Set(ips.filter(Boolean).map((x) => String(x).toLowerCase()).filter(ipOk))];
  if (r.startsWith('vm:')) {
    const v = (snap.vms || []).find((x) => x && String(x.id) === r.slice(3));
    if (!v) return null;
    const all = v4first([...(Array.isArray(v.ipAddresses) ? v.ipAddresses : []), v.ipAddress]);
    const h = (snap.hosts || []).find((x) => x && x.vcenterId === v.vcenterId && x.name === v.host) || null;
    return { type: 'vm', name: String(v.name || ''), vcenterId: String(v.vcenterId || ''), ips: all.slice(0, SUBJECT_IPS_MAX), ...(all.length > SUBJECT_IPS_MAX ? { ipsTruncated: true } : {}),
      host: h ? { id: String(h.id), name: String(h.name || '') } : null, vm: v };
  }
  if (r.startsWith('host:')) {
    const h = (snap.hosts || []).find((x) => x && String(x.id) === r.slice(5));
    if (!h) return null;
    return { type: 'host', name: String(h.name || ''), vcenterId: String(h.vcenterId || ''), ips: v4first([h.mgmtIp, h.ip]).slice(0, SUBJECT_IPS_MAX), host: { id: String(h.id), name: String(h.name || '') } };
  }
  if (r.startsWith(MASK_TOKEN_PREFIX)) {
    if (!acc.bm) return null;   // 베어메탈 사용률 권한이 없으면 베어메탈 서버를 고를 수 없다(후보에도 없다)
    const { list, errors, match } = await bmTargets();
    const b = list.find((x) => bmToken(x) === r) || null;
    // 목록을 다 읽지 못했으면 '없다' 고 하지 않는다(못 읽은 쪽에 있을 수 있다 — 점검 B L4)
    if (!b) return errors.length ? { unreadable: true } : null;
    return { type: 'bm', name: bmLabel(b, admin, match), vcenterId: String(b.t?.vcenterId || ''), ips: v4first([b.os]).slice(0, SUBJECT_IPS_MAX), host: null, bm: b };
  }
  return null;
}

/* ── 통신 상대(흐름 기록) ──────────────────────────────────────────────────────────────────────────────────── */

/**
 * 이 서버 주소들의 대화 → 상대. 법인끼리 같은 사설 주소를 쓰면 다른 법인의 대화가 섞이므로 **그 서버 법인을 맡은 노드의 흐름만** 본다
 *   (agentCorps — 등록부 CVP 의 법인). 법인을 모르거나 맡은 노드가 없으면 전 노드에서 찾고 corpUnmatched 로 밝힌다.
 *   노드 하나가 법인 여럿을 맡으면(중앙 직접 수집 법인들 · 법인 둘을 맡은 엣지) 그 노드 기록 안에서는 법인을 가를 수 없다 — corpShared 로 밝힌다.
 *   법인 미지정 CVP 도 맡는 노드면 corpSharedUnassigned(그 CVP 쪽 대화는 어느 법인 것인지 모른다 — 반증 2회차 R1: agentCorps 가 그 CVP 를 세지 않아
 *   '법인 하나만 맡은 노드' 로 보였다). 이 서버 주소가 **다른 법인 또는 법인 미지정 vCenter** 인벤토리에도 있으면 ipCollision(법인 이름 · '' = 미지정)으로
 *   '섞였을 수 있다' 를 밝힌다(반증 R1 · 2회차 R1b — 미지정 vCenter 는 어느 노드 아래 있는지 몰라 노드 판정과 별개로 본다).
 *   corpsFor(agent) = 상대 이름을 찾을 법인들(법인 미지정 CVP 도 맡은 노드면 미지정 vCenter 도 — 법인을 하나도 모르는 노드는 전 법인).
 * @param {{withFirst?:boolean, max?:number, names?:Map}} o  withFirst = 첫 기록 시각(경로 계산은 쓰지 않는다 — 점검 P2) · max = 상대 상한(경로는 전부 — 상위 50 밖 상대도 찾는다 · 점검 B L2)
 */
async function partnersFor(subject, range, hx, { withFirst = true, max = undefined, names = null } = {}) {
  const s = loadFlowSettings();
  const now = Math.floor(Date.now() / 60_000) * 60_000;
  const plan = planRange(NETPATH_RANGES[range], { now, edge: isEdge(), edgeHourlyDays: s.edgeHourlyDays, dailyDays: s.centralDailyDays });
  const part = plan.parts[0];
  const servers = listServers();
  const corpsOf = agentCorps(servers);
  const unassigned = agentsWithUnassigned(servers);
  const corp = corpIdOfVc(subject.vcenterId);
  const mine = corp ? new Set([...corpsOf].filter(([, set]) => set.has(corp)).map(([a]) => a)) : new Set();
  const agents = mine.size ? mine : null;
  const corpShared = !!agents && [...agents].some((a) => (corpsOf.get(a)?.size || 0) > 1);
  const corpSharedUnassigned = !!agents && [...agents].some((a) => unassigned.has(a));
  const ipCollision = [];
  if (names) {
    const others = agents ? new Set([...agents].flatMap((a) => [...(corpsOf.get(a) || [])])) : new Set(names.keys());
    others.add('');
    for (const c of others) if (c !== corp && subject.ips.some((ip) => names.get(c)?.has(ip))) ipCollision.push(c);
  }
  const corpsFor = (a) => { const c = corpsOf.get(a); return c && c.size && unassigned.has(a) ? new Set([...c, '']) : c; };
  const rows = []; let truncated = false; let unavailable = false;
  for (const ip of subject.ips) {
    const r = await fstore.rangeConvFor({ res: part.res, from: part.from, to: part.to, ip, agents, stop: hx.check });
    if (r.unavailable) { unavailable = true; break; }
    for (const x of r.rows) rows.push(x);
    if (r.truncated) truncated = true;
    hx.check();
  }
  if (unavailable) return { unavailable: true };
  const p = partnersOf(subject.ips, rows, max == null ? {} : { max });
  // 첫 기록 시각 — 노드마다 읽어 **가장 늦게 시작한 노드** 기준(모든 노드가 기록을 가진 때부터 '대화 없음' 이 뜻을 갖는다). 기록이 아예 없는 노드가 있으면
  //   null + firstUnknownNodes(그 노드에서는 '대화 없음' 과 '수집 전' 을 가를 수 없다 — 점검 B L5: 예전 최솟값은 늦게 시작한 노드를 가렸다)
  let firstTs = null; let firstUnknownNodes = 0;
  if (withFirst) {
    for (const a of agents ? [...agents] : [null]) {
      const e = await fstore.earliest(part.res, a == null ? {} : { agents: new Set([a]) });
      const t = numOrNull(e?.ts);
      if (t == null) firstUnknownNodes++;
      else if (firstTs == null || t > firstTs) firstTs = t;
    }
    if (firstUnknownNodes) firstTs = null;
  }
  return { plan, part, p, rows: rows.length, truncated, corpUnmatched: !agents, corpShared, corpSharedUnassigned, ipCollision, agents, enabled: !!s.enabled, firstTs, firstUnknownNodes,
    labels: nodeLabels(servers), corpsOf, corpsFor, unassigned, corp };
}

/** 상대 행 → 응답(이름 잇기 · 가림 · 토큰). */
function partnerView(x, { names, corpsFor, labels, admin, multiNode }) {
  const nm = nameFor(names, corpsFor(x.agent), x.ip);
  const named = nm && !nm.ambiguous ? nm : null;
  return {
    ref: maskedIdToken(`${x.agent}\u0001${x.ip}`),
    ip: admin ? x.ip : (named ? null : MASKED), name: named?.name || null, kind: named?.kind || null, ...(nm?.ambiguous ? { ambiguous: true } : {}),
    via: admin ? x.via : null, v4: V4.test(x.ip) && V4.test(String(x.via || '')),
    outBytes: x.outBytes, inBytes: x.inBytes, bytes: x.bytes, pkts: x.pkts, svcs: x.svcs,
    ...(multiNode ? { node: labels.get(x.agent)?.label || x.agent } : {}),
  };
}

/* ── 앞 구간 ──────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * 게스트 NIC(게스트 스캔이 남긴 드롭 · 오류 이슈) — 이슈 없음과 스캔 안 함을 가른다.
 *   이슈는 직전 스캔 값과의 차이로만 생긴다: 이 기간에 스캔이 없었거나(noScanInWindow) 첫 스캔뿐이면(compared:false) '이슈 없음' 이 아니라 '모름' 이다(v3.88 반증 R2-3 · 점검 B H3).
 *   NIC 일부만 비교됐으면 comparedIfaces(비교된 수 — 나머지는 첫 스캔뿐 · 반증 2회차 R2-3). 마지막 스캔 뒤가 길면 scanTailGap(그 뒤는 비교하지 못했다 —
 *   문턱은 포트 앞 공백과 같은 gapLimit(창, 스캔 간격) · 점검 B N3).
 *   상태 파일을 못 읽었는데 이슈 기록은 있으면 스캔한 것으로 본다(점검 A8 — '스캔 기록 없음' 과 이슈 표가 함께 나왔다).
 */
function guestFront(subject, sinceMs) {
  const vc = subject.vcenterId; const vm = subject.name;
  const now = Date.now(); const since = now - sinceMs;
  const rows = getNetIssues(since).filter((r) => r.vcenterId === vc && r.vm === vm);
  const seen = netScanSeen(vc, vm);
  const lastTs = seen?.lastTs ?? null; const prevTs = seen?.prevTs ?? null;
  const by = new Map();
  for (const r of rows) {
    const a = by.get(r.iface) || { iface: String(r.iface || '').slice(0, 64), drop: 0, err: 0, events: 0, lastTs: 0, maxRate: null };
    a.drop += numOrNull(r.newDrop) ?? 0; a.err += numOrNull(r.newErr) ?? 0; a.events++; a.lastTs = Math.max(a.lastTs, Number(r.ts) || 0);
    const rate = numOrNull(r.dropRate); if (rate != null) a.maxRate = Math.max(a.maxRate ?? 0, rate);
    by.set(r.iface, a);
  }
  const lim = gapLimit(sinceMs, prevTs != null && lastTs != null && lastTs > prevTs ? lastTs - prevTs : null);
  const tailGap = lastTs != null && lastTs >= since && lim != null && now - lastTs > lim;
  // 점검 B3-3: 문턱은 스캔 주기를 따라 커져 하루 주기 스캔 · 24시간 창이면 꼬리 공백이 영영 잡히지 않았다 — 주기와 상관없이 마지막 스캔 뒤 구간이 창의 10% 를 넘으면
  //   그 길이를 싣는다(화면이 '마지막 스캔까지는 — 그 뒤 n시간은 모릅니다' 로 말한다 · 색은 주기 밖인가(scanTailGap)로)
  const tailMs = lastTs != null && lastTs >= since ? now - lastTs : null;
  const partialCmp = seen && seen.compared === false && (seen.comparedIfaces ?? 0) > 0;
  return {
    scanned: !!seen || rows.length > 0, scanIfaces: seen?.ifaces ?? 0, lastScanTs: lastTs,
    ...(seen && lastTs != null && lastTs < since && !rows.length ? { noScanInWindow: true } : {}),
    compared: seen ? seen.compared : rows.length ? true : null, ...(partialCmp ? { comparedIfaces: seen.comparedIfaces } : {}),
    ...(tailGap ? { scanTailGap: true } : {}), ...(tailMs != null && tailMs > sinceMs * LATE_START_SHARE ? { scanTailMs: tailMs } : {}), ...(!seen && rows.length ? { stateUnread: true } : {}),
    ifaces: [...by.values()].sort((a, b) => (b.drop + b.err) - (a.drop + a.err)),
  };
}

/** 베어메탈 NIC — 베어메탈 사용률 상세와 같은 판정(bmPerfView · useJudge '드롭 증가' · '오류 증가' — 최근 수집 간격의 증가분 + 연속 판정). */
async function bmFront(req, subject, snap) {
  const b = subject.bm;
  try {
    const { bmPerfView } = await import('./bmUsage.js');
    const fake = { user: req.user, params: { key: String(b.t?.key ?? '') }, query: { vcenterId: String(b.t?.vcenterId ?? '') }, body: {} };
    const v = await bmPerfView(fake, snap);
    if (!v || v.__status || v.ok === false) return { read: false, reason: 'no-target' };
    const e = v.entry;
    if (!e) return { read: false, reason: v.reason || (v.via === 'edge-none' ? 'edge-none' : 'no-sample'), via: v.via || null };
    const net = e.cells?.net || null;
    const basis = [...(net?.S?.basis || []), ...(net?.E?.basis || [])].filter((x) => x && (x.key === 'net_drop_delta' || x.key === 'net_err_delta'));
    const nicsAll = Array.isArray(e.detail?.nics) ? e.detail.nics : null;
    const nics = nicsAll ? nicsAll.slice(0, BM_NICS_MAX).map((x) => ({
      iface: String(x.iface || '').slice(0, 64), rxDrop: numOrNull(x.rxDropDelta), txDrop: numOrNull(x.txDropDelta), rxErr: numOrNull(x.rxErrDelta), txErr: numOrNull(x.txErrDelta), state: String(x.state || '').slice(0, 16),
    })) : null;
    return {
      read: true, via: v.via || null, ts: e.ts ?? null, rowStale: !!e.rowStale, intervalMs: v.intervalMs ?? null, freshMs: v.freshMs ?? null,
      cells: basis.map((x) => ({ key: x.key, label: x.label, value: x.value ?? null, unit: x.unit || '', code: x.code || null, ...(x.device ? { device: String(x.device).slice(0, 64) } : {}) })),
      ...(nics ? { nics } : {}), ...(nicsAll && nicsAll.length > BM_NICS_MAX ? { nicsTotal: nicsAll.length } : {}), ...(e.cells ? {} : { detailOmitted: true }),
    };
  } catch { return { read: false, reason: 'error' }; }
}

/* ── 라우트 ──────────────────────────────────────────────────────────────────────────────────────────────── */

export function registerNetPath(api) {
  // 서버 후보
  api.get('/tools/net-path/find', ...view, async (req, res) => {
    const q = parseQuery(qstr(req.query.q));
    if (q.kind === 'empty') return res.status(400).json({ ok: false, reason: '서버 이름 · IP · MAC 중 하나를 넣어 주세요.' });
    if (q.kind === 'bad') return res.status(400).json({ ok: false, reason: q.reason });
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    const v = q.kind === 'mac' ? q.mac : q.kind === 'ip' ? q.ip : q.name;
    return heavyJson(req, res, heavyKey('netpath-find', admin, accessBits(acc), q.kind, v), finishing(admin, async (hx) => {
      const snap = store.get() || {};
      const vcName = new Map((snap.vcenters || []).map((x) => [x.id, x.name || x.id]));
      const dcs = dcName();
      const corpOf = (vc) => dcs.get(corpIdOfVc(vc)) || '';
      const subj = subjectsOf(q, snap);
      const hostIdOf = new Map((snap.hosts || []).filter(Boolean).map((h) => [`${h.vcenterId}\u0000${h.name}`, String(h.id)]));
      const out = subj.subjects.map((x) => ({
        ref: `${x.type}:${x.id}`, type: x.type, name: x.name, vcenterName: vcName.get(x.vcenterId) || x.vcenterId || '', corpName: corpOf(x.vcenterId),
        ...(x.type === 'vm' ? { host: x.host || '', hostKnown: hostIdOf.has(`${x.vcenterId}\u0000${x.host}`) } : {}),
        ips: admin ? x.ips : null, ipCount: x.ips.length,
      }));
      hx.check();
      // 베어메탈 — 이름 일부 또는 OS 주소(가상화 인벤토리에 없는 서버). MAC 은 베어메탈 등록부가 모른다.
      //   비관리자: 원천이 가리는 값으로는 찾지 않는다 — 주소 모양 이름은 일치에서 빼고 OS 주소 일치는 관리자만(점검 B S1 · security-api v2.909 ③ M-1).
      const bm = q.kind === 'mac' || !acc.bm ? { list: [], errors: [], match: null } : await bmTargets();
      hx.check();
      let bmMore = false;
      for (const b of bm.list) {
        const nm = String(b.t?.name || '');
        const hit = q.kind === 'ip' ? admin && b.os === q.ip
          : q.kind === 'name' ? !!nm && (admin || !bmMatch(b, bm.match)(nm)) && nm.toLowerCase().includes(q.name) : false;
        if (!hit) continue;
        const tok = bmToken(b);
        if (out.some((x) => x.ref === tok)) continue;
        if (out.length >= FIND_MAX) { bmMore = true; break; }   // 상한 밖 일치가 남았다(점검 A7 — 표지 없이 빠졌다)
        out.push({ ref: tok, type: 'bm', name: bmLabel(b, admin, bm.match), vcenterName: vcName.get(b.t?.vcenterId) || '', corpName: corpOf(b.t?.vcenterId), via: b.via,
          ips: admin ? (b.os ? [b.os] : []) : null, ipCount: b.os && ipOk(b.os) ? 1 : 0 });
      }
      return { body: {
        ok: true, query: { kind: q.kind, value: q.kind === 'mac' && !admin ? MASKED : v }, rows: out.slice(0, FIND_MAX),
        truncated: !!subj.truncated || bmMore || out.length > FIND_MAX, ...(bm.errors.length ? { bmUnread: bm.errors } : {}), ...(acc.bm ? {} : { bmDenied: true }),
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    }), { lane: 'light' });
  });

  // 서버 한 대 — 앞 구간 + 통신 상대
  api.get('/tools/net-path/server', ...view, async (req, res) => {
    kickDemo();
    const ref = qstr(req.query.ref, 300);
    if (!ref) return res.status(400).json({ ok: false, reason: '서버를 골라 주세요.' });
    const range = rangeOf(req);
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    const now = Math.floor(Date.now() / 60_000) * 60_000;
    return heavyJson(req, res, heavyKey('netpath-server', admin, accessBits(acc), ref, range, now), finishing(admin, async (hx) => {
      const snap = store.get() || {};
      const subject = await subjectOf(ref, snap, acc, admin);
      if (subject?.unreadable) return { status: 503, body: BM_DOWN };
      if (!subject) return { status: 404, body: { ok: false, reason: '서버를 찾을 수 없습니다(인벤토리 · 베어메탈 목록에서 빠졌거나 다시 시작해 고르기 값이 바뀌었습니다 — 다시 찾아 주세요).' } };
      hx.check();
      const sinceMs = NETPATH_RANGES[range];
      const front = {
        ...(subject.type === 'vm' ? { guest: acc.guest ? guestFront(subject, sinceMs) : { adminOnly: true } } : {}),
        ...(subject.host ? { host: subject.host } : {}),
        ...(subject.type === 'bm' ? { bm: await bmFront(req, subject, snap) } : {}),
      };
      hx.check();
      const names = nameIndex(snap);
      const f = subject.ips.length && acc.cvp ? await partnersFor(subject, range, hx, { names }) : null;
      if (f?.unavailable) return { status: 503, body: FLOW_DOWN };
      const multiNode = !!f && new Set(f.p.rows.map((x) => x.agent)).size > 1;
      const dcs = dcName();
      return { body: {
        ok: true, range, sinceMs,
        subject: { type: subject.type, name: subject.name, vcenterName: (snap.vcenters || []).find((x) => x.id === subject.vcenterId)?.name || subject.vcenterId || '',
          corpName: dcs.get(corpIdOfVc(subject.vcenterId)) || '', ...(subject.type === 'vm' ? { host: subject.vm?.host || '' } : {}),
          ips: admin ? subject.ips : null, ipCount: subject.ips.length, ...(subject.ipsTruncated ? { ipsTruncated: true } : {}) },
        front,
        flow: f ? {
          enabled: f.enabled, res: f.part.res, from: f.part.from, to: f.part.to, rowsRead: f.rows, ...(f.truncated ? { rowsTruncated: true } : {}),
          partners: f.p.rows.map((x) => partnerView(x, { names, corpsFor: f.corpsFor, labels: f.labels, admin, multiNode })),
          partnersTotal: f.p.total, partnersTruncated: f.p.truncated, corpUnmatched: f.corpUnmatched, nodes: f.agents ? f.agents.size : null,
          ...(f.corpShared ? { corpShared: true } : {}), ...(f.corpSharedUnassigned ? { corpSharedUnassigned: true } : {}),
          // '' = 법인 미지정 vCenter(화면이 '법인 미지정 vCenter' 로)
          ...(f.ipCollision.length ? { ipCollision: f.ipCollision.map((c) => (c === '' ? '' : dcs.get(c) || c)) } : {}),
          firstTs: f.firstTs, ...(f.firstUnknownNodes ? { firstUnknownNodes: f.firstUnknownNodes } : {}),
          topPerBucket: { node: TOP_NODE.conv, centralFine: TOP_FINE_CENTRAL.conv }, edge: isEdge(),
        } : !acc.cvp ? { cvpDenied: true, reason: acc.cvpReason } : { noIp: true },
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    }));
  });

  // 상대까지 경로 + 홉 포트 드롭 · 오류
  api.get('/tools/net-path/path', ...view, async (req, res) => {
    kickDemo();
    const ref = qstr(req.query.ref, 300); const peer = qstr(req.query.peer, 64);
    if (!ref || !peer) return res.status(400).json({ ok: false, reason: '서버와 통신 상대를 골라 주세요.' });
    const range = rangeOf(req);
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    if (!acc.cvp) { const d = CVP_DENIED(acc); return res.status(d.status).json(d.body); }
    const now = Math.floor(Date.now() / 60_000) * 60_000;
    return heavyJson(req, res, heavyKey('netpath-path', admin, accessBits(acc), ref, peer, range, now), finishing(admin, async (hx) => {
      const snap = store.get() || {};
      const subject = await subjectOf(ref, snap, acc, admin);
      if (subject?.unreadable) return { status: 503, body: BM_DOWN };
      if (!subject) return { status: 404, body: { ok: false, reason: '서버를 찾을 수 없습니다 — 다시 찾아 주세요.' } };
      // 상대는 상위 50 밖이어도 찾는다(목록 · 경로가 서로 다른 순위를 보지 않게) · 첫 기록 시각은 읽지 않는다(점검 P2 · 점검 B L2)
      const f = subject.ips.length ? await partnersFor(subject, range, hx, { withFirst: false, max: Infinity }) : null;
      if (f?.unavailable) return { status: 503, body: FLOW_DOWN };
      const x = f ? f.p.rows.find((r) => maskedIdToken(`${r.agent}\u0001${r.ip}`) === peer) : null;
      if (!x) return { status: 404, body: { ok: false, reason: '이 상대가 지금 범위의 흐름 기록에 없습니다(시간이 지나 범위 밖으로 나갔을 수 있습니다) — 통신 상대를 다시 읽어 주세요.' } };
      const names = nameIndex(snap);
      const pv = partnerView(x, { names, corpsFor: f.corpsFor, labels: f.labels, admin, multiNode: false });
      if (!pv.v4) return { body: { ok: true, range, peer: pv, noPath: 'ipv6', ...(admin ? {} : { addressHidden: true }) } };
      // 끝마다 법인(판정 corpRel — 법인 미지정은 모름이라 남긴다):
      //   A = 이 서버 vCenter 법인 · strict(이 서버는 다른 법인 스위치에 있을 수 없다 — 뺀 후보는 화면이 '같은 주소의 다른 서버 또는 법인 지정 어긋남' 으로 밝힌다)
      //   B = 상대를 인벤토리 이름으로 이었으면 **그 이름의 법인**, 아니면 그 대화를 본 노드가 법인 하나만(미지정 CVP 없이) 맡을 때 그 법인 · strict 아님
      //       (같음 · 모름 후보가 없으면 다른 법인 후보를 남긴다 — 법인 사이 통신이 정상 경우다 · 반증 2회차 R2-2a)
      const nmB = nameFor(names, f.corpsFor(x.agent), x.ip, { withCorp: true });
      const bCorps = f.corpsOf.get(x.agent);
      const bCorp = nmB && !nmB.ambiguous && nmB.corp ? nmB.corp
        : bCorps && bCorps.size === 1 && !f.unassigned.has(x.agent) ? [...bCorps][0] : null;
      const r = await pathCompute(parseQuery(x.via), parseQuery(x.ip), hx, { admin,
        endCorps: [f.corp ? { corp: f.corp, strict: true } : null, bCorp ? { corp: bCorp, strict: false } : null] });
      if (r.status) return r;
      hx.check();
      // 경로 위 장비의 포트 이름(포트 표의 이름 — LLDP · MAC 표가 쓴 표기와 다를 수 있어 정규화 이름으로 잇는다) · 채널 소속
      const devs = new Map();
      const noteDev = (d) => { if (d && !devs.has(d)) { const [a, c, k] = d.split('\u0000'); devs.set(d, { agent: a, cvpId: c, key: k }); } };
      for (const p of r.internal.paths) for (const h of p) noteDev(h.dev);
      for (const h of r.internal.bSide || []) noteDev(h.dev);
      for (const e of r.internal.ends) if (e) { noteDev(e.dev); for (const a of e.alts || []) noteDev(a.dev); }
      const pr = devs.size ? await cdb.portRowsOf([...devs.values()], { limit: 50_000 }) : { rows: [] };
      if (pr.unavailable) return { status: 503, body: DB_DOWN };
      hx.check();
      const stored = new Map(); const members = new Map(); const chanOf = new Map(); const operOf = new Map();
      for (const row of pr.rows || []) {
        const dk = devKey(row.agent, row.cvpId, row.key);
        stored.set(`${dk}\u0000${normPort(row.port)}`, row.port);
        operOf.set(`${dk}\u0000${normPort(row.port)}`, { oper: row.oper, ts: numOrNull(row.ts), edge: String(row.agent ?? '') !== '' });
        if (row.lag) {
          const lk = `${dk}\u0000${normPort(row.lag)}`; if (!members.has(lk)) members.set(lk, []); members.get(lk).push(row.port);
          chanOf.set(`${dk}\u0000${normPort(row.port)}`, row.lag);
        }
      }
      const realName = (dev, port) => stored.get(`${dev}\u0000${normPort(port)}`) || port;
      const isChannel = (dev, port) => members.has(`${dev}\u0000${normPort(port)}`);
      // 같이 볼 포트 — 채널 → 멤버 · 멤버 → [채널, 형제 멤버](⑭ 는 LLDP 링크 하나만 홉으로 남긴다 — 멤버 홉이면 형제 · 채널 드롭을 놓쳤다 · 점검 A1)
      const groupOf = (dev, port) => {
        const np = normPort(port);
        const mem = members.get(`${dev}\u0000${np}`);
        if (mem) return mem;
        const ch = chanOf.get(`${dev}\u0000${np}`);
        if (!ch) return [];
        return [realName(dev, ch), ...(members.get(`${dev}\u0000${normPort(ch)}`) || []).filter((m) => normPort(m) !== np)];
      };
      const hp = hopPorts({
        paths: r.internal.paths.map((p) => p.map((h) => ({ dev: h.dev, inPort: h.inPort && realName(h.dev, h.inPort), outPort: h.outPort && realName(h.dev, h.outPort) }))),
        bSide: r.internal.bSide ? r.internal.bSide.map((h) => ({ dev: h.dev, inPort: h.inPort && realName(h.dev, h.inPort), outPort: h.outPort && realName(h.dev, h.outPort) })) : null,
        ends: r.internal.ends.map((e) => (e ? { dev: e.dev, port: realName(e.dev, e.port), ...(e.alts ? { alts: e.alts.map((a) => ({ dev: a.dev, port: realName(a.dev, a.port) })) } : {}) } : null)),
      }, groupOf);
      const sinceMs = NETPATH_RANGES[range];
      // 포트당 표본 상한 = 창 ÷ 최소 수집 주기(1분) + 여유 — 7일이면 1만여 행. 덩어리마다 양보한다(한 번에 여러 포트 × 1만 행을 동기로 읽지 않는다 —
      //   상한이 크면 포트 하나씩 · 점검 P1 실측 2포트 × 10,080행 26~57ms)
      const limit = Math.ceil(sinceMs / CVP_LIMITS.intervalMs.min) + 60;
      const step = limit > 2000 ? 1 : 2;
      const winNow = Date.now(); const winFrom = winNow - sinceMs;
      // 원시 표본 보관일보다 긴 창이면 보관된 만큼만 더했다(밝힌다)
      let keepDays = null; let intervalMs = null;
      try { const cs = loadCvpSettings(); keepDays = numOrNull(cs?.rawRetentionDays); intervalMs = numOrNull(cs?.intervalMs); } catch { keepDays = null; }
      const sums = new Map();
      const yy = createYielder(15);
      for (let i = 0; i < hp.ports.length; i += step) {
        // 옛 행 추정 상한은 이웃 간격으로(portWindowSums — 지금 설정 주기를 바닥으로 쓰면 주기를 늘린 뒤 옛 공백을 덮었다 · 반증 5회차 E5 · 상한으로 쓰면 주기를 줄인 뒤
        //   정상 옛 행이 '기간 일부' 가 됐다 · 반증 8회차 H1)
        const part = hp.ports.slice(i, i + step).map((p) => { const [a, c, k] = p.dev.split('\u0000'); return { agent: a, cvpId: c, key: k, port: p.port }; });
        const m = await cdb.portWindowSums(part, { sinceMs, limit, span: true, now: winNow });
        for (const [k, v] of m) sums.set(k, v);
        await yy(); hx.check();
      }
      const clipped = keepDays != null && keepDays * 86_400_000 < sinceMs ? { keepDays } : null;
      // 판정 창 — 간격은 이 노드가 모은 포트(agent '')만 설정 주기, 엣지가 보낸 포트는 그 엣지 주기를 몰라 표본 간격 중앙값(portState) ·
      //   포트 표의 링크 상태(oper)를 함께 넘긴다(표본이 없고 링크가 내려갔으면 'down' — 점검 A N3)
      //   링크 상태는 **지금** 기준으로 신선한 포트 행일 때만 믿는다(operFreshMs — 반증 4회차 · 점검 A4-3 · B4-3: 창 시작 기준이면 7일 창에서 6일 묵은 oper 를 '지금' 이라 했다).
      //   member = 살아 있는 묶음의 멤버(묶음 자체가 아닌 · 같은 묶음에 지금 올라온 물리 포트가 있다) — down 제외(대역폭만 줄었다)는 그때만.
      //   묶음이 통째로 내려갔으면 멤버도 linkDown(반증 4회차 D3 · 점검 A4-1 · B4-1: LACP 로 붙은 서버의 묶음 전체가 내려가도 초록이었다).
      const operAt = (dev, port) => {
        const o = operOf.get(`${dev}\u0000${normPort(port)}`);
        return o && o.ts != null && o.ts >= winNow - operFreshMs(intervalMs, o.edge) ? o.oper : null;
      };
      const hasSamples = (dev, port) => (numOrNull(sums.get(`${dev}\u0000${port}`)?.samples) ?? 0) > 0;
      const memberAlive = (dev, port) => {
        const np = normPort(port);
        const ch = chanOf.get(`${dev}\u0000${np}`);
        if (!ch || isChannel(dev, port)) return false;
        const phys = members.get(`${dev}\u0000${normPort(ch)}`) || [];
        // 살아 있음 = 지금 올라온(신선한 oper up) 물리 멤버가 있다 · 링크 상태를 모르면(오래된 행) 창 안 표본이 있는 멤버를 산 것으로 본다
        return phys.some((m) => { const o = operAt(dev, m); return o === 'up' || (o == null && hasSamples(dev, m)); });
      };
      const winOf = (dev, port, member) => ({ since: winFrom, span: sinceMs, intervalMs: dev.split('\u0000')[0] === cdb.LOCAL_AGENT ? intervalMs : null,
        oper: operAt(dev, port), member, tailSlackMs: dev.split('\u0000')[0] === cdb.LOCAL_AGENT ? 0 : EDGE_PUSH_SLACK_MS });
      const one = (dev, port) => portState(sums.get(`${dev}\u0000${port}`), winOf(dev, port, memberAlive(dev, port)));
      const stOf = (dev, port) => (port ? one(dev, realName(dev, port)) : null);
      const groupSt = (dev, port) => (port ? groupOf(dev, realName(dev, port)).map((mb) => ({ port: mb, st: one(dev, mb), ...(isChannel(dev, mb) ? { channel: true } : {}) })) : []);
      const annot = (hDev, hBody) => {
        const inM = groupSt(hDev.dev, hDev.inPort); const outM = groupSt(hDev.dev, hDev.outPort);
        return { ...hBody, inSt: stOf(hDev.dev, hDev.inPort), outSt: stOf(hDev.dev, hDev.outPort),
          ...(hDev.inPort && isChannel(hDev.dev, hDev.inPort) ? { inChannel: true } : {}), ...(hDev.outPort && isChannel(hDev.dev, hDev.outPort) ? { outChannel: true } : {}),
          ...(inM.length ? { inMembers: inM } : {}), ...(outM.length ? { outMembers: outM } : {}) };
      };
      // 끝 이름 — ⑭ 는 사용자가 넣은 글자를 되돌려 주지만 여기 주소는 서버가 흐름에서 꺼낸 것이다: 이름으로 바꾸고 비관리자 판본에는 주소를 싣지 않는다
      //   (주소가 있었다는 사실은 남긴다 — 끝 카드가 'B 는 주소로 경로 표를 따라 나갔다' 설명을 그것으로 가른다 · 점검 B U5)
      const endIp = (v) => (admin ? v : (v ? MASKED : null));
      const body = { ...r.body,
        a: { ...r.body.a, label: subject.name || (admin ? x.via : MASKED), ip: endIp(r.body.a.ip) },
        b: { ...r.body.b, label: pv.name || (admin ? x.ip : MASKED), ip: endIp(r.body.b.ip) } };
      const paths = body.paths.map((p, i) => ({ ...p, hops: p.hops.map((h, j) => annot(r.internal.paths[i][j], h)) }));
      const bSide = body.bSide && r.internal.bSide ? body.bSide.map((h, j) => annot(r.internal.bSide[j], h)) : body.bSide;
      // 홉에 들지 않은 끝 포트(경로가 끊겨 B 쪽 구간으로 그렸을 때 B 가 붙은 포트 등) — 따로 한 줄로 보이고 판정한다(점검 A4 — 읽고도 버렸다)
      const pk = (dev, port) => `${dev}\u0000${normPort(port)}`;
      const covered = new Set();
      for (const p of [...r.internal.paths, r.internal.bSide || []]) for (const h of p) for (const pt of [h.inPort, h.outPort]) if (pt) covered.add(pk(h.dev, pt));
      const endHops = []; const endDevs = [];
      r.internal.ends.forEach((e, i) => {
        if (!e || !e.port || covered.has(pk(e.dev, e.port))) return;
        const port = realName(e.dev, e.port);
        const hDev = i === 0 ? { dev: e.dev, inPort: port, outPort: null } : { dev: e.dev, inPort: null, outPort: port };
        endDevs.push(hDev);
        endHops.push(annot(hDev, { hostname: (i === 0 ? body.a : body.b).edge?.hostname || NAMELESS, role: i === 0 ? 'edge-a' : 'edge-b', inPort: hDev.inPort, outPort: hDev.outPort, via: null, linkKind: null }));
      });
      // 판정마다 그 판정이 센 포트(본 포트 + 같은 묶음) — 후보가 그 안에 있으면 이미 판정한 포트(반증 7회차 G5) · 끝 기점이 그 안에 있으면 그 끝의 후보 요약을 단다(G3)
      const keysOf = (hDevs) => {
        const s = new Set();
        for (const h of hDevs || []) for (const pt of [h.inPort, h.outPort]) {
          if (!pt) continue;
          s.add(pk(h.dev, pt));
          for (const mb of groupOf(h.dev, realName(h.dev, pt))) s.add(pk(h.dev, mb));
        }
        return s;
      };
      const pathKeys = r.internal.paths.map((p) => keysOf(p));
      const bSideKeys = bSide ? keysOf(r.internal.bSide) : null;
      const endKeys = keysOf(endDevs);
      const onPathKeys = new Set([...pathKeys.flatMap((s) => [...s]), ...(bSideKeys || []), ...endKeys]);
      // 판정 — 갈래마다(채널이면 채널 값과 멤버 값을 함께 센다). 채널 자체 표본이 없고(장비가 채널 카운터를 주지 않는다) 같은 묶음의 물리 포트를 읽었으면
      //   그 채널의 '못 읽음' 은 세지 않는다(멤버가 모두 0 인데 '일부만 확인' 이 되지 않게 — 점검 A 관찰)
      //   physRead = 표본이 실제로 있는 물리 포트(멤버 down 은 읽은 것이 아니다 — 반증 4회차 D3 · 점검 A4-1 · B4-1) · 지금 링크가 내려간 채널 줄(linkDown)은 거르지 않는다
      const sidePorts = (port, st, isCh, list) => {
        const all = [...(st ? [{ port, st, channel: !!isCh }] : []), ...(list || []).map((m) => ({ port: m.port, st: m.st, channel: !!m.channel }))];
        const physRead = all.some((x) => !x.channel && (numOrNull(x.st?.samples) ?? 0) > 0);
        // 묶음이 통째로 내려갔으면(채널 줄이 linkDown) 표본 없는 멤버의 linkDown 은 같은 사실이라 한 번만 센다(반증 5회차 E8 — '포트 3개' 로 셌다).
        //   창 안에서 최근에 내려가 멤버에 표본이 있으면 그 멤버는 남기되(드롭 · 오류 합은 센다) 링크 내려감 수에서는 뺀다(sameLink — 반증 9회차 I1)
        const chDown = all.some((x) => x.channel && x.st?.linkDown);
        // 채널 행을 주지 않는 장비(채널 줄은 표본 · 상태 없음)에서 물리 멤버가 모두 지금 내려갔으면 채널의 '못 읽음' 은 같은 사실이다 — 세지 않는다(반증 8회차 H2 장면 화면 측정:
        //   '링크 내려간 포트 2개 · 값을 못 읽은 포트 1개' 로 없는 채널 줄을 못 읽음으로 셌다)
        const phys = all.filter((x) => !x.channel);
        const physAllDown = phys.length > 0 && phys.every((x) => x.st?.linkDown);
        return all.filter((x) => !(x.channel && x.st?.state === 'unread' && !x.st?.linkDown && (physRead || physAllDown))
          && !(chDown && !x.channel && x.st?.linkDown && (numOrNull(x.st?.samples) ?? 0) === 0))
          // 채널 행이 없는 장비(physAllDown)는 내려간 멤버 하나만 링크로 세고 나머지는 같은 링크(반증 10회차 J1 — 링크 하나를 멤버 수로 셌다)
          .map((x, k, arr) => (!x.channel && x.st?.linkDown && (chDown || (physAllDown && arr.findIndex((y) => !y.channel && y.st?.linkDown) !== k)) ? { ...x, sameLink: true } : x));
      };
      const hopPortsOf = (h) => [
        ...sidePorts(h.inPort, h.inSt, h.inChannel, h.inMembers).map((p) => ({ ...p, side: 'in' })),
        ...sidePorts(h.outPort, h.outSt, h.outChannel, h.outMembers).map((p) => ({ ...p, side: 'out' })),
      ];
      // 끝 위치 후보(같은 MAC 이 보이는 다른 위치 — v3.88 재설계 · 반증 6회차 F1 · 7회차 재구성): 끝마다 한 줄씩 판정해 따로 보이고 **끝마다 한 번** 요약한다(altSummary).
      //   경로 판정의 state 는 바꾸지 않고 그 판정이 지나는 끝의 요약만 단다(withAltEnds — 화면이 초록을 주황으로 올린다 · 어느 쪽이 지금 위치인지 판정하지 않는다).
      //   경로 · 끝 줄에 이미 든 포트와 같은 후보는 onPath(그 판정이 이미 센다 — 두 번 말하지 않는다 · G5)
      const altHops = []; const altEnds = {};
      r.internal.ends.forEach((e, i) => {
        const which = i === 0 ? 'a' : 'b';
        const bodyAlts = (i === 0 ? body.a : body.b)?.alts || [];
        const list = [];
        (e?.alts || []).forEach((a, k) => {
          const port = realName(a.dev, a.port);
          const hDev = i === 0 ? { dev: a.dev, inPort: port, outPort: null } : { dev: a.dev, inPort: null, outPort: port };
          const onPath = onPathKeys.has(pk(a.dev, a.port));
          const row = annot(hDev, { hostname: bodyAlts[k]?.hostname || NAMELESS, role: `alt-${which}`, inPort: hDev.inPort, outPort: hDev.outPort, via: null, linkKind: null, ...(onPath ? { onPath: true } : {}) });
          altHops.push(row);
          list.push({ ports: hopPortsOf(row), onPath });
        });
        // 기점 내려감도 후보와 같은 포트 묶음(채널 · 멤버)으로 판정한다(반증 8회차 H2 — 채널 행을 주지 않는 장비에서 기점 줄 하나만 봐 '살아 있는 짝' 을 놓쳤다)
        const pickRow = e?.port ? (() => { const port = realName(e.dev, e.port);
          return annot(i === 0 ? { dev: e.dev, inPort: port, outPort: null } : { dev: e.dev, inPort: null, outPort: port }, { inPort: i === 0 ? port : null, outPort: i === 0 ? null : port }); })() : null;
        const sum = altSummary(which, list, pickRow ? hopPortsOf(pickRow) : null);
        if (sum) altEnds[which] = sum;
      });
      const endPick = r.internal.ends.map((e) => (e?.port ? pk(e.dev, e.port) : null));
      const verdictOf = (hops, keys) => withAltEnds(pathVerdict(hops.map((h) => ({ hostname: h.hostname, ports: hopPortsOf(h) }))), altEndsFor(keys, endPick, altEnds));
      return { body: {
        ok: true, range, sinceMs, peer: pv,
        path: { ...body, paths, ...(bSide ? { bSide } : {}) },
        verdicts: paths.map((p, i) => verdictOf(p.hops, pathKeys[i])), ...(bSide ? { bSideVerdict: verdictOf(bSide, bSideKeys) } : {}),
        ...(endHops.length ? { endHops, endVerdict: verdictOf(endHops, endKeys) } : {}),
        ...(altHops.length ? { altHops, altEnds } : {}),
        ports: hp.ports.length, ...(hp.truncated ? { portsTruncated: true } : {}), ...(clipped ? { retentionClipped: clipped } : {}),
        samplesTruncated: [...sums.values()].filter((v) => v?.truncated).length,
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    }));
  });

  // 법인 현황 — 드롭 · 오류가 늘어난 포트 → 그 포트를 쓰는 서버
  api.get('/tools/net-path/fleet', ...view, async (req, res) => {
    kickDemo();
    const days = [1, 7, 30].includes(Number(req.query.days)) ? Number(req.query.days) : 1;
    const admin = isAdminReq(req);
    const acc = sourceAccess(req);
    if (!acc.cvp) { const d = CVP_DENIED(acc); return res.status(d.status).json(d.body); }
    return heavyJson(req, res, heavyKey('netpath-fleet', admin, accessBits(acc), days), finishing(admin, async (hx) => {
      const b = await baseOf({ withPorts: false });
      hx.check();
      if (!b) return { status: 503, body: DB_DOWN };
      let dcs = []; try { dcs = listDatacenters(); } catch { dcs = []; }
      const corpOfCvp = corpResolver(b.servers, dcs);
      const devInfo = new Map(b.devices.map((d) => [devKey(d.agent, d.cvpId, d.key), {
        corpName: d.corpName || '', corpId: corpOfCvp(d.cvpId).corpId, cvpName: String(d.cvpName || ''),
        hostname: !admin && nameFromMacKey(d.hostname, d.key) ? NAMELESS : (d.hostname || d.key), d }]));
      const ew = await cdb.errWindow({ days, stop: hx.stop });
      hx.check();
      if (ew.unavailable) return { status: 503, body: DB_DOWN };
      const picked = dropPortsOf(ew.map, devInfo);
      const pickedDevs = [...new Set(picked.rows.map((r) => r.dev))];
      // 포트 종류 — 드롭 포트가 있는 장비만 LLDP 를 읽는다(스위치 사이 · 가상화 호스트 · 가장자리)
      const snap = store.get() || {};
      const idx = switchIndex(b.devices);
      const hostNames = hostNamesOf(snap);
      const ups = new Map(); const hostPorts = new Map(); const lldpUnread = new Set(); const lldpSeen = new Map();   // lldpSeen = LLDP 이웃이 있는 포트(장비별)
      const y = createYielder(15);
      for (const dk of pickedDevs) {
        const { d } = devInfo.get(dk);
        const l = await cdb.lldpForDevice(d.agent, d.cvpId, d.key);
        if (l.unavailable) return { status: 503, body: DB_DOWN };
        if (!l.read) { lldpUnread.add(dk); continue; }
        const rows = l.rows.map((r) => ({ ...r, agent: d.agent, cvpId: d.cvpId, key: d.key }));
        lldpSeen.set(dk, new Set(rows.map((r) => normPort(r.port))));
        ups.set(dk, uplinkPortsOf(rows, idx).get(dk) || new Set());
        const hp = hostPortsOf(rows, hostNames).get(dk);
        if (hp) hostPorts.set(dk, hp);
        await y(); hx.check();
      }
      // 채널 소속 — 고른 포트가 있는 장비의 포트 행만(전 port_latest 를 한 문장으로 읽지 않는다 · 점검 P4).
      //   업링크 · 호스트 멤버의 채널은 업링크 · 호스트로 올린다(위치 찾기와 같은 판정 liftChannels — 업링크 채널이 '가장자리' 로 잡혀 서버를 늘어놓았다 · 반증 R5-1)
      const pr = pickedDevs.length ? await cdb.portRowsOf(pickedDevs.map((dk) => devInfo.get(dk).d), { limit: 200_000 }) : { rows: [] };
      if (pr.unavailable) return { status: 503, body: DB_DOWN };
      hx.check();
      liftChannels(pr.rows || [], [hostPorts, ups]);
      const lagMap = new Map((pr.rows || []).filter((r) => r.lag).map((r) => [`${devKey(r.agent, r.cvpId, r.key)}\u0000${normPort(r.port)}`, r.lag]));
      const lagOf = (dev, port) => lagMap.get(`${dev}\u0000${normPort(port)}`) || null;
      // 가장자리 · 호스트 포트만 그 포트에서 배운 MAC 을 읽는다(채널 멤버면 채널 이름으로도) — 스위치 사이 포트는 지나는 서버가 너무 많아 이름을 늘어놓지 않는다
      const kinds = picked.rows.map((r) => (lldpUnread.has(r.dev) ? 'unknown' : portKind(r.dev, r.port, { uplinks: ups, hostPorts, lagOf, norm: normPort })));
      const ask = [];
      picked.rows.forEach((r, i) => {
        if (kinds[i] === 'uplink') return;
        const { d } = devInfo.get(r.dev);
        ask.push({ agent: d.agent, cvpId: d.cvpId, key: d.key, port: r.port });
        const lag = lagOf(r.dev, r.port);
        if (lag) ask.push({ agent: d.agent, cvpId: d.cvpId, key: d.key, port: lag });
      });
      const fdb = ask.length ? await cdb.fdbByPorts(ask, { stop: hx.check }) : { map: new Map() };
      if (fdb.unavailable) return { status: 503, body: DB_DOWN };
      const macIdx = macIndexOf(snap);
      const vcName = new Map((snap.vcenters || []).map((x) => [x.id, x.name || x.id]));
      const vcCorp = new Map();
      const corpOfVc = (vc) => { if (!vcCorp.has(vc)) vcCorp.set(vc, corpIdOfVc(vc)); return vcCorp.get(vc); };
      const nowMs = Date.now();
      // 줄마다 MAC 수백 개를 인벤토리와 맞춘다(singleHostOf · serversOnPort) — 줄 루프에 시간 기준 양보(점검 A4 P2: 300줄 × 512 MAC 에서 양보 없이 150ms 안팎)
      const yr = createYielder(15);
      const rowOf = (r, i) => {
        const info = devInfo.get(r.dev);
        const base = { rid: String(i), corpName: info.corpName, cvpName: info.cvpName, hostname: info.hostname, port: r.port, kind: kinds[i],
          inDrop: r.inDrop, outDrop: r.outDrop, inErr: r.inErr, outErr: r.outErr, drop: r.drop, err: r.err, days: r.days };
        const lag = lagOf(r.dev, r.port);
        if (lag) base.lag = lag;
        if (kinds[i] === 'uplink') return base;
        // MAC 표 상태 — 못 읽은 것을 '배운 MAC 없음' 으로 말하지 않는다(반증 R5-2 · R5-3 · 점검 A3 · B H2). 포트 자신과 채널(멤버면 MAC 은 채널 이름으로 배운다)을
        //   **함께** 본다(점검 A N2 · B N1: 채널이 '상한 넘음' 인데 멤버 줄이 '배운 MAC 없음' 이었다):
        //   over 가 하나라도 있으면 over(많음) · 읽은 것이 없으면 never(장비 표를 못 읽음) / skipped(조회 상한 밖) · 일부만 읽었으면 ok + macPartial(못 읽은 항목).
        //   macStale = 쓴 표 중 가장 오래된 표 시각이 MAC 표 기억 시간(부품 주기 × 3)보다 오래됐다(VM 이 옮겨 갔으면 다른 서버를 지목한다 · 반증 2회차 R5a).
        const ents = [r.port, ...(lag ? [lag] : [])].map((port) => ({ port, e: fdb.map.get(`${r.dev}\u0000${port}`) || null }));
        const got = ents.filter((x) => x.e);
        const okE = got.filter((x) => x.e.state === 'ok'); const overE = got.find((x) => x.e.state === 'over');
        const notRead = ents.filter((x) => !x.e || x.e.state === 'never').map((x) => ({ port: x.port, state: x.e ? 'never' : 'skipped' }));
        const flags = { ...(got.some((x) => x.e.failing) ? { macsFailing: true } : {}), ...(got.some((x) => x.e.devTruncated) ? { macsDevTruncated: true } : {}) };
        const used = [...okE, ...(overE ? [overE] : [])];
        const ats = used.map((x) => numOrNull(x.e.fdbAt)).filter((v) => v != null);
        const macAt = ats.length ? Math.min(...ats) : null;
        // 엣지가 보낸 표는 바뀌지 않으면 전량 갱신 주기(EDGE_FULL_REFRESH_MS)마다만 다시 온다 — 그만큼 문턱을 넓힌다(부품 신선도 partsFresh 와 같은 여유 · 반증 3회차 N5 · 점검 B3-1).
        //   엣지 행이면 macViaEdge — 화면이 '읽지 못했다' 가 아니라 '중앙이 받은 표' 로 말한다(엣지가 읽었는데 중앙이 다시 받지 못한 것일 수 있다)
        const viaEdge = String(info.d?.agent ?? '') !== '';
        const fresh = { ...(macAt != null ? { macAt } : {}), ...(macAt != null && nowMs - macAt > macStaleAfterMs(viaEdge) ? { macStale: true, ...(viaEdge ? { macViaEdge: true } : {}) } : {}),
          ...(used.length && notRead.length ? { macPartial: notRead } : {}) };
        // overPort = 상한을 넘은 항목(채널이면 묶음 이름 — 멤버 줄에 '이 포트에서 배운 MAC' 이라 말하지 않게 · 점검 B3-4)
        if (overE) return { ...base, macState: 'over', overMacs: overE.e.overMacs ?? null, overPort: overE.port, ...flags, ...fresh };
        if (!okE.length) return { ...base, macState: got.length ? 'never' : 'skipped', ...flags };
        const macs = [...new Set(okE.flatMap((x) => x.e.macs))];
        const truncatedMacs = okE.some((x) => x.e.truncated) ? { macsTruncated: true } : {};
        // MAC 이 많은 포트 = 지나는 곳 — 위치 찾기(placeRows)와 같은 기준(MANY_MACS · 가상화 호스트 포트는 VM 이 많아도 가장자리). LLDP 이웃이 등록부 밖
        //   스위치면 '가장자리' 로 잡혀 서버 수십 대를 늘어놓았다(반증 2회차 R5c — 판정이 두 벌이었다)
        //   반증 3회차 N4: 지나는 곳이라 부르기 전에 그 MAC 들이 한 ESXi 호스트의 VM + 그 호스트 NIC 인지 본다(LLDP 를 안 보내는 호스트 포트) — 그러면 가상화 호스트 포트
        //   LLDP 이웃이 **있는** 가장자리(등록부 밖 스위치)는 그대로 지나는 곳 — 이웃이 없거나 LLDP 를 못 읽은 포트만 인벤토리로 가른다
        const seenN = lldpSeen.get(r.dev);
        const noNbr = kinds[i] === 'unknown' || !(seenN && (seenN.has(normPort(r.port)) || (lag && seenN.has(normPort(lag)))));
        const oneHost = (kinds[i] === 'edge' || kinds[i] === 'unknown') && macs.length >= MANY_MACS && noNbr ? singleHostOf(macs, macIdx) : null;
        if ((kinds[i] === 'edge' || kinds[i] === 'unknown') && macs.length >= MANY_MACS && !oneHost) {
          return { ...base, kind: 'transit', macState: 'ok', macs: macs.length, ...flags, ...fresh, ...truncatedMacs };
        }
        // hostByInventory = 판정 근거(이웃 없음 · LLDP 못 읽음 — 화면이 근거를 말한다 · 점검 B4-8)
        if (oneHost) { base.hostByInventory = kinds[i] === 'unknown' ? 'lldpUnread' : 'noNeighbor'; base.kind = 'host'; }
        // 법인 관계(corpRel): 같음 → 붙임 · 모름(법인 미지정 vCenter) → 붙이고 표시 · 다름 → otherMacs(반증 R5-4 · 2회차 R5b). 스위치 법인을 모르면 전부 모름
        const rel = (sv) => corpRel(info.corpId, corpOfVc(sv.vcenterId));
        const so = serversOnPort(macs, macIdx, { rel });
        return { ...base, macState: 'ok', ...flags, ...fresh,
          servers: so.servers.map((sv) => ({ type: sv.type, name: sv.name, vcenterName: vcName.get(sv.vcenterId) || sv.vcenterId, ...(sv.host ? { host: sv.host } : {}), ref: `${sv.type}:${sv.id}`,
            ...(sv.corpUnknown && info.corpId ? { corpUnknown: true } : {}) })),
          serversTotal: so.serversTotal, unknownMacs: so.unknownMacs, ...(so.otherMacs ? { otherMacs: so.otherMacs } : {}), macs: so.macs,
          ...(info.corpId && so.corpUnknown ? { corpUnknownServers: so.corpUnknown } : {}), ...truncatedMacs, ...(info.corpId ? {} : { corpUnfiltered: true }) };
      };
      const rows = [];
      for (let i = 0; i < picked.rows.length; i++) { rows.push(rowOf(picked.rows[i], i)); await yr(); hx.check(); }
      // 법인 합은 **상한 안 줄만**의 합이다 — 잘렸으면 법인마다 밝힌다(점검 B L1)
      const corps = groupByCorp(rows).map((g) => (picked.truncated ? { ...g, clipped: true } : g));
      return { body: {
        ok: true, days, from: ew.from, corps, total: picked.total, truncated: picked.truncated, max: FLEET_PORTS_MAX,
        devices: b.devices.length, lldpUnread: lldpUnread.size, ...(fdb.skipped ? { fdbSkipped: fdb.skipped } : {}),
        ...(isMockMode() ? { demo: true } : {}), ...(admin ? {} : { addressHidden: true }),
      } };
    }));
  });
}
