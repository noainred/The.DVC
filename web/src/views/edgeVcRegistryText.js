// 설정 › vCenter 등록·관리 › '법인 등록분 대조'(v3.107 — vCenter 법인 전환 1단계)의 순수 판정 · 문구(시험 edgeVcRegistryText.test.js).

/** 대조 상태 → 배지 색 · 설명. 키는 서버 central/edgeVcRegistry.js VC_COMPARE_STATES 와 같다(라벨은 서버 값을 쓴다). */
export const STATE_TONE = Object.freeze({
  match: { color: 'green', hint: '중앙 등록부와 엣지 등록이 같은 주소입니다 — 2단계에서 법인 관리로 전환할 대상입니다.' },
  'host-diff': { color: 'amber', hint: '엣지 수집 항목인데 중앙 · 엣지 주소가 다릅니다 — 어느 쪽이 맞는지 사람이 정해야 합니다.' },
  both: { color: 'blue', hint: '중앙이 직접 수집하는데 엣지에도 등록돼 있습니다 — 골라서 법인 전환을 시작할 수 있습니다(중앙 수집은 마칠 때까지 계속).' },
  'edge-only': { color: 'amber', hint: '엣지에만 등록돼 있습니다 — 승인 대기입니다. 지역 · 법인을 골라 승인하면 비밀번호 없는 법인 관리 항목으로 중앙에 들어옵니다(엣지에 자동 기본값이 있으면 저절로).' },
  'central-only': { color: 'amber', hint: '엣지 수집 항목인데 엣지 요약에 없습니다 — 엣지에서 지웠거나 id 가 다르거나, 엣지가 아직 요약을 보내지 않았습니다.' },
  conflict: { color: 'red', hint: '여러 엣지가 같은 id 를 등록했습니다 — 한 곳만 남겨야 합니다.' },
  central: { color: 'gray', hint: '중앙이 직접 수집하고 엣지 등록이 없습니다 — 지금처럼 중앙 관리입니다.' },
  corp: { color: 'green', hint: '법인 관리로 전환한 항목입니다 — 접속 정보는 법인(엣지)이 주인이고 중앙에는 계정 · 비밀번호가 없습니다. 중앙은 지역 · 점검중만 고칩니다.' },
  switching: { color: 'blue', hint: '중앙 직접 수집을 유지한 채 엣지 수집분과 VM · 호스트 수를 맞춰 보는 중입니다. 한 주기 뒤 수가 맞으면 법인 관리로 바뀌고 중앙 비밀번호를 지웁니다.' },
  'corp-deleted': { color: 'red', hint: '담당 엣지가 보낸 최신 목록에 없습니다 — 법인에서 지운 것으로 보입니다. 저절로 지우지 않습니다: 확인하고 지우거나 중앙 관리로 되돌리세요.' },
});

export const FLAG_TEXT = Object.freeze({
  'central-password': '중앙에 비밀번호 남음',
  'host-diff': '주소 다름',
  'owner-diff': '자료 주인 엣지 다름',
  'owner-unreadable': '담당 엣지 상태 불확실(못 읽음 · 낡음)',
  'edge-stale': '엣지 요약 낡음',
  'stale-dup': '낡은 다른 엣지에도 남음',
  'corp-not-listed': '담당 엣지 요약에 없음',
  'corp-agent-diff': '담당이 아닌 엣지가 올림',
  dismissed: '거절함 — 자동 등록 안 함',
  'switch-expired': '전환 시한 지남 — 다음 확인 때 표지를 뗌',
  'switch-edge-missing': '전환 담당 엣지 요약에 없음',
  'multi-edge': '여러 엣지가 같은 id',
});

/** 상태 순서(사람이 볼 것 먼저) — 상태 열 정렬 값(data-sort)과 요약 칩 순서. 표 자체는 서버가 준 순서로 그린다. */
export const STATE_ORDER = ['conflict', 'corp-deleted', 'host-diff', 'central-only', 'edge-only', 'switching', 'both', 'match', 'corp', 'central'];

/** 받은 시각 → '3분 전' · 모르면 '받은 적 없음'(0분이 아니다). */
export function recvAgo(at, now = Date.now()) {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) return '받은 적 없음';
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}시간 전` : `${Math.floor(h / 24)}일 전`;
}

/** 엣지 한 줄의 상태 문구 — 못 읽음 > 낡음 > 정상. */
export function edgeStatusText(e) {
  if (!e) return '';
  if (e.unreadable) return `등록부 못 읽음(${e.unreadable.code || '오류'}) — 마지막으로 받은 목록을 보여 줍니다`;
  if (e.stale) return '요약 낡음 — 엣지가 한동안 보내지 않았습니다';
  return '정상';
}

/** 칩 · 배지 라벨 — 서버가 준 labels 가 기준(한 벌), 없으면 키를 그대로. */
export function stateLabel(labels, k) {
  return (labels && typeof labels[k] === 'string' && labels[k]) || k;
}

/** 엣지 한 줄의 vCenter 수 — 목록을 한 번도 못 받았으면(count null) '—'(0 이 아니다). */
export function edgeCountText(e) {
  if (!e || typeof e.count !== 'number') return '—';
  return e.truncated ? `${e.count} (+${e.truncated} 상한 초과)` : String(e.count);
}

/** 표 행 거르기 — 상태 키(all = 전체) + 검색(id · 이름 · 주소 · 엣지). */
export function filterRows(rows, state, q) {
  const needle = String(q || '').trim().toLowerCase();
  return (Array.isArray(rows) ? rows : []).filter((r) => (state === 'all' || r.state === state)
    && (!needle || [r.id, r.central?.name, r.central?.host, ...(r.edge || []).flatMap((e) => [e.agent, e.name, e.host])].some((v) => String(v || '').toLowerCase().includes(needle))));
}

/** 전환 미리 보기 한 줄 요약 — 몇 개를 바꾸고 비밀번호 몇 개를 지우는지(v3.108 전환 절차 가). */
export function convertPreviewText(r) {
  if (!r) return '';
  const n = Array.isArray(r.plan) ? r.plan.length : 0;
  const pw = Number.isFinite(r.passwords) ? r.passwords : 0;
  const sk = Array.isArray(r.skipped) ? r.skipped.length : 0;
  if (!n) return `전환할 수 있는 항목이 없습니다${sk ? ` — 제외 ${sk}개(사유는 아래)` : ''}.`;
  return `${n}개를 법인 관리로 전환합니다 — 중앙에 저장된 비밀번호 ${pw}개와 계정 이름을 지웁니다${sk ? ` · 제외 ${sk}개` : ''}. 수집은 멈추지 않습니다(엣지가 계속 수집).`;
}

/** 승인 미리 보기 · 결과 한 줄(v3.109 승인 대기). */
export function approveResultText(r) {
  if (!r) return '';
  const n = Array.isArray(r.added) ? r.added.length : 0;
  const sk = Array.isArray(r.skipped) ? r.skipped.length : 0;
  const dc = Array.isArray(r.dcFailed) ? r.dcFailed.length : 0;
  if (!n) return `승인된 항목이 없습니다${sk ? ` — 제외 ${sk}개(사유는 아래)` : ''}.`;
  return `${n}개를 법인 관리 항목으로 등록했습니다(비밀번호 없음)${sk ? ` · 제외 ${sk}개` : ''}${dc ? ` · 법인 배정 실패 ${dc}개` : ''}.`;
}

/** 엣지 한 줄의 자동 등록 기본값 문구 — 없으면 '승인 대기로 둠'. */
export function defaultText(d, datacenters) {
  if (!d) return '없음 — 새 vCenter 는 승인 대기';
  const dc = d.datacenterId ? ((Array.isArray(datacenters) ? datacenters : []).find((x) => String(x.id).toLowerCase() === d.datacenterId)?.name || d.datacenterId) : '';
  return `${d.auto ? '자동' : '승인 대기'} · 지역 ${d.region || '—'}${dc ? ` · 법인 ${dc}` : ''}`;
}

/** 전환 중 한 줄 — 담당 엣지 · 시작 시각 · 마지막 확인 사유(v3.110 전환 절차 나). 수를 모르면 '—'. */
export function switchingText(sw, now = Date.now()) {
  if (!sw) return '';
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : '—');
  const base = `${sw.agent || '—'} · ${recvAgo(sw.since, now)} 시작 · 시작 때 중앙 VM ${n(sw.central?.vms)} · 호스트 ${n(sw.central?.hosts)}`;
  const head = sw.expired ? `${base} · 시한 지남` : base;
  return sw.lastCheck?.reason ? `${head} — 마지막 확인: ${sw.lastCheck.reason}` : head;
}
