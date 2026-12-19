/**
 * edgemove/index.js — 담당 엣지 이관(결정 D7 · 2026-12-19 사용자 '법인별 엣지 수는 유동적' · 카드 답 '엣지 이관 화면 하나').
 *
 * v3.111: 법인 관리 vCenter(담당 엣지 = corpAgent)도 같은 목록에 넣었다(설계 정렬 V10 — 비밀 없음 · 중앙 직접으로는 안 옮김 · 개별 토큰 엣지만).
 * 왜: 엣지 수는 서비스 · 데이터센터가 늘고 줄면서 바뀐다. 장비마다 담당 엣지(agent)는 이미 등록부에 있지만(스토리지 · SAN · PDU · Veeam · CVP)
 *   엣지를 새로 두거나 걷어낼 때 장비를 옮기는 길은 등록 화면에서 한 대씩 고치는 것뿐이었다. 이 모듈은 다섯 등록부를 한 목록으로 보여 주고
 *   고른 장비의 담당만 한꺼번에 바꾼다. 판정(누가 수집하나)은 각 등록부의 devicesForThisNode 그대로다 — 여기서 새 판정을 만들지 않는다.
 *
 * 규칙:
 *  - 담당만 바꾼다. 접속처가 같으니 저장 비밀은 승계한다(각 등록부 setAgentMany).
 *  - 새 담당은 '' (중앙 직접) 이거나 중앙이 아는 엣지 이름(knownAgentNames)만이다 — 판정은 cvp/formChoices.js pickAgent 하나.
 *    '등록부에만 남은 이름'(걷어낸 엣지일 수 있다)으로는 옮기지 않는다(아무도 수집하지 않는 장비를 만들지 않는다). 표기는 목록의 표기로 맞춘다.
 *  - 받을 수 없는 엣지로는 그 종류를 옮기지 않는다(반증 M1): Veeam 은 개별 토큰을 받은 엣지만(routes/central/opsRoutes.js /veeam-config 가
 *    공유 토큰을 403) · CVP 는 판을 아는데 MIN_CVP_EDGE_VERSION 미만이면 거절(판을 모르면 옮기되 결과에 주의를 싣는다 — 모름은 낡음이 아니다).
 *  - 등록부를 못 읽으면 그 종류는 목록에서 '못 읽음' 으로 따로 세고(빈 목록과 다르다), 옮기기도 그 종류만 거절한다.
 *  - 비밀번호 · 토큰은 싣지 않는다(목록은 이름 · 주소 · 종류 · 담당 · 켜짐만).
 */
import * as storage from '../storage/registry.js';
import * as san from '../sanswitch/registry.js';
import * as pdu from '../pdu/registry.js';
import * as veeam from '../veeam/registry.js';
import * as cvp from '../cvp/registry.js';
import { knownAgentNames } from '../central/knownAgents.js';
import { agentLastContact } from '../central/agentContact.js';
import { listAgentTokens, agentTokensLoadError } from '../central/agentTokens.js';
import { edgeVersionOf, classifyCvpEdge } from '../central/cvpEdge.js';
import { allCollectorStatus } from '../collector/state.js';
import { pickAgent } from '../cvp/formChoices.js';   // 담당 엣지 고르기 판정은 하나(docs/rules/edge.md '담당 엣지는 목록에서')
import { registryLoadError as vcRegistryLoadError } from '../vcenter/registry.js';
import { listCorpVcentersForMove, setCorpAgentMany } from '../central/vcCorp.js';   // v3.111(설계 정렬 V10) 법인 관리 vCenter 의 담당 엣지

/** 종류 표 — 키는 API · 화면 · 기록이 함께 쓴다(바꾸지 않는다). 순서 = 결정 D5 전환 순서(스토리지 → SAN) 뒤에 나머지. */
export const KINDS = Object.freeze([
  { key: 'storage', label: '스토리지', list: () => storage.listDevices(), loadError: () => storage.registryLoadError(), setAgentMany: storage.setAgentMany },
  { key: 'sanswitch', label: 'SAN 스위치', list: () => san.listDevices(), loadError: () => san.registryLoadError(), setAgentMany: san.setAgentMany },
  { key: 'pdu', label: 'PDU', list: () => pdu.listDevices(), loadError: () => pdu.registryLoadError(), setAgentMany: pdu.setAgentMany },
  { key: 'veeam', label: 'Veeam 백업 서버', list: () => veeam.listServers(), loadError: () => veeam.registryLoadError(), setAgentMany: veeam.setAgentMany },
  { key: 'cvp', label: 'Arista CVP', list: () => cvp.listServers(), loadError: () => cvp.registryLoadError(), setAgentMany: cvp.setAgentMany },
  // v3.111(설계 정렬 V10 — 시안 '항목별 주인': 담당 엣지는 중앙이 해제 · 지정, 엣지 이관 화면에 잇는다): 법인 관리 vCenter 만(중앙 관리 vCenter 는 담당 엣지가 없다).
  //   비밀은 옮기지 않는다(중앙에 없다 — 결정 V7 새 엣지에서 다시 입력). 중앙 직접('')으로는 옮기지 않는다(되돌림은 vCenter 설정의 '중앙 관리로 되돌림').
  { key: 'vcenter', label: 'vCenter(법인 관리)', list: () => listCorpVcentersForMove(), loadError: () => vcRegistryLoadError(), setAgentMany: setCorpAgentMany },
]);
const KIND_BY_KEY = new Map(KINDS.map((k) => [k.key, k]));

export const MAX_ITEMS = 2000;
const s = (v, n = 200) => String(v ?? '').trim().slice(0, n);
const lc = (v) => s(v, 64).toLowerCase();

/** 화면 한 줄 — 비밀 없는 필드만(화이트리스트). */
function rowOf(kind, d) {
  return {
    kind, id: s(d.id, 120), name: s(d.name || d.id, 120), host: s(d.host, 200), type: s(d.type, 40),
    agent: s(d.agent, 64), enabled: d.enabled !== false, datacenterId: s(d.datacenterId, 64),
  };
}

/**
 * 다섯 등록부를 한 번에 읽는다. 못 읽은 종류는 unreadable 에(목록은 빈 채 — 0대와 다르다는 표시).
 * @returns {{ devices:object[], unreadable:Array<{kind:string,label:string}>, kinds:Array<{key:string,label:string}> }}
 */
export function listAll() {
  const devices = []; const unreadable = [];
  for (const k of KINDS) {
    let list = null;
    try { list = k.loadError() ? null : k.list(); } catch { list = null; }
    if (!Array.isArray(list)) { unreadable.push({ kind: k.key, label: k.label }); continue; }
    for (const d of list) if (d && typeof d === 'object' && typeof d.id === 'string' && d.id) devices.push(rowOf(k.key, d));
  }
  return { devices, unreadable, kinds: KINDS.map(({ key, label }) => ({ key, label })) };
}

function safeKnown() { try { return knownAgentNames(); } catch { return []; } }
/** 개별 토큰을 받은 엣지 이름(소문자) — 토큰 파일을 못 읽었으면 null(모름 — '발급 없음' 이 아니다). */
function safeTokenAgents() {
  try { return agentTokensLoadError() ? null : new Set(listAgentTokens().map((t) => lc(t.agent)).filter(Boolean)); } catch { return null; }
}
function safeVersionOf(name) { try { return edgeVersionOf(name, allCollectorStatus()); } catch { return ''; } }

/**
 * 그 엣지가 종류별로 장비를 받을 수 있나.
 *   veeam.state: 'ok' · 'no'(개별 토큰 없음) · 'unknown'(토큰 목록을 못 읽음 — 옮기기는 막는다)
 *   cvp.state:   'ok' · 'no'(판이 낮음) · 'unknown-version'(판을 모름 — 옮기되 주의)
 */
export function acceptsOf(name, { tokenAgents = safeTokenAgents(), versionOf = safeVersionOf } = {}) {
  const veeamState = tokenAgents == null
    ? { state: 'unknown', reason: '엣지 토큰 목록을 읽지 못해 개별 토큰 발급 여부를 확인할 수 없어 Veeam 은 옮기지 않았습니다.' }
    : (tokenAgents.has(lc(name)) ? { state: 'ok' } : { state: 'no', reason: 'Veeam 은 개별 토큰을 받은 엣지만 읽을 수 있습니다(공유 토큰 엣지는 배정을 받지 못합니다).' });
  let ver = ''; try { ver = s(versionOf(name), 40); } catch { ver = ''; }
  const k = classifyCvpEdge({ edgeVersion: ver });
  const cvpState = k === 'old-version' ? { state: 'no', version: ver, reason: `이 엣지 판(${ver})은 CVP 수집을 지원하지 않습니다 — 엣지를 먼저 업그레이드하세요.` }
    : k === 'unknown-version' ? { state: 'unknown-version', reason: '엣지 판을 아직 모릅니다(수집 서버 연결 전) — 옮겼지만 그 엣지의 CVP 보고가 오는지 확인하세요.' }
      : { state: 'ok', version: ver };
  // v3.111(V10): 법인 관리 vCenter 의 새 담당은 개별 토큰 엣지만 — 등록 요약 · 반영이 개별 토큰만 받는다(공유 토큰 요약은 '승인 대기 — 개별 토큰 필요').
  const vcState = tokenAgents == null
    ? { state: 'unknown', reason: '엣지 토큰 목록을 읽지 못해 개별 토큰 발급 여부를 확인할 수 없어 vCenter 는 옮기지 않았습니다.' }
    : (tokenAgents.has(lc(name)) ? { state: 'ok' } : { state: 'no', reason: '법인 관리 vCenter 는 개별 토큰을 받은 엣지만 맡을 수 있습니다(등록 요약은 개별 토큰으로만 반영됩니다).' });
  return { veeam: veeamState, cvp: cvpState, vcenter: vcState };
}

/** 종류 하나를 그 엣지로 옮겨도 되나 — 막을 사유(글) 또는 null. 중앙('')은 언제나 받는다. */
export function refuseKindFor(kind, to, accepts) {
  if (kind === 'vcenter' && !to) return '법인 관리 vCenter 는 중앙 직접으로 옮기지 않습니다 — vCenter 설정의 \'중앙 관리로 되돌림\' 을 쓰세요(비밀번호를 다시 넣어야 합니다).';
  if (!to) return null;
  if (kind === 'vcenter' && accepts?.vcenter?.state !== 'ok') return accepts?.vcenter?.reason || '법인 관리 vCenter 를 받을 수 없는 엣지입니다.';
  if (kind === 'veeam' && accepts?.veeam?.state !== 'ok') return accepts?.veeam?.reason || 'Veeam 을 받을 수 없는 엣지입니다.';
  if (kind === 'cvp' && accepts?.cvp?.state === 'no') return accepts.cvp.reason;
  return null;
}

/**
 * 담당 목록 — 중앙이 아는 엣지 ∪ 등록부에 적힌 담당. 엣지마다 맡은 장비 수 · 마지막 연락 시각 · 받을 수 있는 종류.
 *   known=false 는 '등록부에만 남은 이름'(걷어낸 엣지일 수 있다 — 단정하지 않는다: 연락 기록은 재시작하면 비므로). 새 담당으로는 고를 수 없다.
 * @param {object[]} devices listAll().devices
 */
export function edgeSummary(devices, { known = safeKnown(), lastContact = agentLastContact, tokenAgents = safeTokenAgents(), versionOf = safeVersionOf } = {}) {
  const map = new Map();   // 소문자 → 행
  const touch = (name, isKnown) => {
    const n = s(name, 64); if (!n) return null;
    const key = n.toLowerCase();
    if (!map.has(key)) map.set(key, { name: n, known: false, total: 0, byKind: Object.create(null), lastContact: null });
    const r = map.get(key); if (isKnown) r.known = true;
    return r;
  };
  for (const n of known) touch(n, true);
  let central = 0;
  const centralByKind = Object.create(null);
  for (const d of devices) {
    if (!d.agent) { central += 1; centralByKind[d.kind] = (centralByKind[d.kind] || 0) + 1; continue; }
    const r = touch(d.agent, false); r.total += 1; r.byKind[d.kind] = (r.byKind[d.kind] || 0) + 1;
  }
  const edges = [...map.values()].map((r) => {
    let at = null; try { at = lastContact(r.name); } catch { at = null; }
    return { ...r, lastContact: Number.isFinite(at) ? at : null, ...(r.known ? { accepts: acceptsOf(r.name, { tokenAgents, versionOf }) } : {}) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { edges, central: { total: central, byKind: centralByKind } };
}

/**
 * 새 담당 이름을 고른다 — '' 는 중앙 직접. 중앙이 아는 엣지가 아니면 null(거절 — 등록부에만 남은 이름도 거절).
 *   판정은 cvp/formChoices.js pickAgent 하나(이관에는 '그 장비의 이전 값' 이 없다 — 같은 담당은 등록부가 same 으로 센다).
 * @param {unknown} raw 요청 값
 * @param {string[]} known 중앙이 아는 엣지 이름
 */
export function pickTarget(raw, known) {
  if (typeof raw !== 'string' || raw.length > 64) return null;
  const r = pickAgent(raw, known, '');
  return r.error ? null : s(r.value, 64);
}

/**
 * 요청 본문의 항목을 종류별 id 묶음으로. 모양이 틀린 항목은 센다(조용히 버리지 않는다).
 * @returns {{ byKind:Map<string,string[]>, malformed:number, tooMany:boolean }}
 */
export function groupItems(items) {
  const byKind = new Map(); let malformed = 0;
  const list = Array.isArray(items) ? items : [];
  if (list.length > MAX_ITEMS) return { byKind, malformed: 0, tooMany: true };
  const seen = new Set();
  for (const it of list) {
    const kind = it && typeof it === 'object' ? it.kind : null;
    const id = it && typeof it === 'object' ? it.id : null;
    if (typeof kind !== 'string' || !KIND_BY_KEY.has(kind) || typeof id !== 'string' || !id || id.length > 120) { malformed += 1; continue; }
    const k = `${kind}\u0000${id}`; if (seen.has(k)) continue; seen.add(k);
    if (!byKind.has(kind)) byKind.set(kind, []);
    byKind.get(kind).push(id);
  }
  return { byKind, malformed, tooMany: false };
}

/**
 * 옮기기 — 종류마다 등록부 쓰기 한 번. 한 종류의 실패(받을 수 없는 엣지 · 등록부 못 읽음 · 쓰기 실패)는 그 종류만 실패로 싣고 나머지는 계속한다
 *   (파일이 달라 한 번에 묶을 수 없다 — 결과에 종류별로 밝힌다).
 * @returns {{ results:Array<{kind:string,label:string,changed:object[],same:number,missing:number,conflict?:object[],note?:string,error?:string,code?:string}> }}
 */
export function moveDevices(byKind, to, { accepts = to ? acceptsOf(to) : null } = {}) {
  const results = [];
  const fail = (k, error, code) => results.push({ kind: k.key, label: k.label, changed: [], same: 0, missing: 0, error, code });
  for (const k of KINDS) {
    const ids = byKind.get(k.key);
    if (!ids || !ids.length) continue;
    const refused = refuseKindFor(k.key, to, accepts);
    if (refused) { fail(k, refused, 'target-cannot-accept'); continue; }
    const note = k.key === 'cvp' && to && accepts?.cvp?.state === 'unknown-version' ? accepts.cvp.reason : '';
    try {
      // 못 읽은(손상 보존 · 읽기 오류) 등록부는 빈 목록이다 — 그 위에서 '없음' 으로 답하지 않고 그 종류를 거절한다(목록의 unreadable 과 같은 판정).
      if (k.loadError()) { fail(k, `${k.label} 등록부를 읽지 못해 옮기지 않았습니다.`, 'registryUnreadable'); continue; }
      const r = k.setAgentMany(ids, to);
      results.push({ kind: k.key, label: k.label, changed: r.changed, same: r.same.length, missing: r.missing.length,
        ...(r.conflict?.length ? { conflict: r.conflict } : {}), ...(note && r.changed.length ? { note } : {}),
        // 반증 v3.111-V3: 새 담당 엣지의 신선한 요약에 같은 id · 주소가 없어 옮기지 않은 법인 관리 vCenter(새 엣지에 먼저 등록 · 비밀번호 입력 뒤 다시).
        ...(r.notListed?.length ? { notListed: r.notListed, note: `${r.notListed.length}개는 새 담당 엣지의 등록 요약에 같은 id · 주소가 없어 옮기지 않았습니다 — 새 엣지에 먼저 등록(비밀번호 입력)한 뒤 다시 옮기세요.` } : {}) });
    } catch (e) {
      fail(k, s(e?.message || '저장 실패', 200), e?.code ? s(e.code, 40) : undefined);
    }
  }
  return { results };
}
