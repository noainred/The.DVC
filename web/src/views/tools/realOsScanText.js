// views/tools/realOsScanText.js — 실제 OS 스캔 화면(GuestOsTools.jsx RealOs)의 '엣지 조회' 줄(v3.73 · 실제 OS 5단계 — 엣지가 자기 vCenter 를 로컬에서 조회해 올린 상태).
// 서버 /admin/os-scan 의 edges(central/osScanEdge.js osScanEdgeList — 범위 계정에는 null). 값이 없으면 단위를 붙이지 않는다('—').
import { numOrNull } from '../../numOrNull.js';

const n = (v) => { const x = numOrNull(v); return x == null ? '—' : x.toLocaleString('en-US'); };
const when = (ms) => (Number.isFinite(ms) && ms > 0 ? new Date(ms).toLocaleString('ko-KR') : '—');

/** 엣지 결과를 받지 않은 사유(서버 central/osScanEdge.js rejectedWhy). */
export const REJECT_TEXT = Object.freeze({
  site: '중앙 등록부에 사이트 위임(site) vCenter 로 등록돼 있지 않습니다',
  owner: '그 vCenter 의 인벤토리는 다른 엣지가 올립니다 — 담당 엣지를 바꿨다면 중앙 관리자가 인벤토리 소유를 해제 · 지정해야 합니다(POST /api/admin/central/inventory/owner — 화면 메뉴는 없음)',
  mock: '데모(가짜) 데이터로 채운 vCenter 입니다',
});

/**
 * 엣지 한 곳 = 한 줄(+ 주의 줄). 수신이 오래됐으면(stale) 주의 — 엣지는 바뀐 것이 없어도 한 시간에 한 번은 보낸다.
 * @returns {{ agent:string, text:string, warn:string[] }[]}
 */
export function osScanEdgeLines(edges, now = Date.now(), staleMs = 3 * 3_600_000) {
  if (!Array.isArray(edges)) return [];
  return edges.filter((e) => e && typeof e === 'object').map((e) => {
    const st = e.status && typeof e.status === 'object' ? e.status : null;
    const parts = [`마지막 수신 ${when(e.at)}`];
    if (st) {
      parts.push(st.enabled ? (numOrNull(st.intervalMin) != null ? `주기 조회 켜짐(${n(st.intervalMin)}분)` : '주기 조회 켜짐') : '주기 조회 꺼짐');
      parts.push(`마지막 실행 ${when(st.lastRun)}`);
      if (numOrNull(st.lastFound) != null) parts.push(`탐지 ${n(st.lastFound)}대`);
      if (numOrNull(st.lastToolsCovered) != null) parts.push(`Tools 로 확인돼 건너뜀 ${n(st.lastToolsCovered)}대`);
      if (st.version) parts.push(`엣지 v${st.version}`);
    }
    parts.push(`이번 주기 받음 ${n(e.records)} · 새로 반영 ${n(e.kept)}`);
    const warn = [];
    // '수신 없음' 기준 — 엣지가 알려 준 전체 전송 주기의 3배(엣지가 주기를 늘려도 거짓 경고가 되지 않게 · 5축 D L7), 모르면 기본(3시간)
    const lim = numOrNull(st?.fullMs) > 0 ? Math.max(staleMs, 3 * st.fullMs) : staleMs;
    if (Number.isFinite(e.at) && now - e.at > lim) warn.push(`${Math.floor((now - e.at) / 3_600_000)}시간째 수신 없음 — 엣지가 멈췄거나 중앙에 닿지 못합니다(엣지 로그의 '실제 OS 게스트 조회' push 상태를 확인하세요)`);
    // 거부 사유별로(반증 D 2회차 C1 — 사유가 하나로 뭉쳐 '사이트 위임 아님' 이라고만 말했다)
    if (Array.isArray(e.rejected) && e.rejected.length) {
      const why = e.rejectedWhy && typeof e.rejectedWhy === 'object' ? e.rejectedWhy : {};
      const by = {};
      for (const id of e.rejected) { const k = REJECT_TEXT[why[id]] ? why[id] : 'site'; (by[k] = by[k] || []).push(id); }
      for (const [k, ids] of Object.entries(by)) warn.push(`받지 않은 vCenter ${ids.length}곳(${ids.slice(0, 5).join(', ')}${ids.length > 5 ? ' …' : ''}) — ${REJECT_TEXT[k]}`);
    }
    if (numOrNull(e.invalid) > 0) warn.push(`형식이 맞지 않아 버린 결과 ${n(e.invalid)}건(id 길이 · 시도 시각 없음 등)`);
    if (numOrNull(e.unknownVm) > 0) warn.push(`중앙 인벤토리에 없는 VM ${n(e.unknownVm)}대는 반영하지 않았습니다(인벤토리 push 전이거나 지워진 VM)`);
    if (numOrNull(e.overLimit) > 0) warn.push(`요청 상한을 넘어 반영하지 못한 결과 ${n(e.overLimit)}건`);
    if (numOrNull(e.clamped) > 0) warn.push(`엣지 시계가 앞서 시각을 수신 시각으로 자른 결과 ${n(e.clamped)}건`);
    if (st?.lastErr) warn.push(`엣지의 최근 오류: ${String(st.lastErr).slice(0, 120)}`);
    const a = st?.auth || {};
    const stops = (numOrNull(a.vcStopped) || 0) + (numOrNull(a.vmStopped) || 0) + (numOrNull(a.vmSkipped) || 0);
    if (stops > 0) warn.push(`게스트 계정 인증 실패로 멈춘 대상 — vCenter ${n(a.vcStopped)} · VM ${n(a.vmStopped)} · 건너뜀 ${n(a.vmSkipped)}(계정 잠금을 막으려 자동 재시도하지 않습니다)`);
    return { agent: String(e.agent || '—'), text: parts.join(' · '), warn };
  });
}

/**
 * 보고 없는 엣지(서버 osScanEdgeMissing — 위임 vCenter 를 맡았는데 게스트 조회 결과를 보낸 적이 없는 엣지). 원인은 단정하지 않는다. null(범위 계정 · 등록부를 못 읽음)은 빈 목록.
 * @returns {string[]}
 */
export function osScanMissingLines(missing) {
  if (!Array.isArray(missing)) return [];
  return missing.filter((m) => m && typeof m === 'object' && typeof m.agent === 'string').map((m) => {
    const vcs = Array.isArray(m.vcenters) ? m.vcenters : [];
    const list = `${vcs.length}곳(${vcs.slice(0, 4).join(', ')}${vcs.length > 4 ? ' …' : ''})`;
    if (!m.agent) return `인벤토리를 올린 엣지가 아직 없는 위임 vCenter ${list} — 그 법인 엣지의 인벤토리 push 부터 확인하세요(게스트 조회 결과도 그 엣지가 올립니다).`;
    return `${m.agent} — 위임 vCenter ${list}의 게스트 조회 결과를 받은 적이 없습니다. 엣지 판이 실제 OS 5단계 이전이거나, 엣지의 실제 OS push 가 꺼져 있거나(AGENT_PUSH_OSSCAN), 중앙이 다시 시작한 뒤 아직 받지 못했을 수 있습니다.`;
  });
}

