// v3.106.0(결정 D11 · D12): 엣지 작업 기록 화면의 글자 · 선택 규칙(EdgeAuditPanel.jsx).

/** 엣지 선택 상자의 한 줄 — 이름(모르면 키) · 마지막 수신 시각(없으면 말하지 않는다 — 0 을 지어내지 않음). */
export function edgeOptionText(e, now = Date.now()) {
  const name = e?.name || `(이름 모름 ${e?.key || ''})`;
  const t = Number(e?.lastAt);
  if (!Number.isFinite(t) || t <= 0) return name;
  const min = Math.max(0, Math.round((now - t) / 60_000));
  const ago = min < 1 ? '방금' : min < 60 ? `${min}분 전` : min < 1440 ? `${Math.round(min / 60)}시간 전` : `${Math.round(min / 1440)}일 전`;
  return `${name} · 마지막 수신 ${ago}`;
}

/** 엣지를 바꿀 때 달 — 지금 고른 달이 그 엣지에도 있으면 유지, 없으면 그 엣지의 가장 최근 달. */
export function pickEdgeMonth(edges, key, month) {
  const e = (edges || []).find((x) => x.key === key);
  const ms = e?.months || [];
  return ms.includes(month) ? month : (ms[0] || '');
}

const local = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleString() : ''; };
/**
 * 시각 칸 아래 한 줄 — 엣지 시각을 쓸 수 없어 수신 시각을 적은 줄(edgeAt)은 그 원문을, 작업 시각과 중앙 수신 시각이 10분 넘게 다른 줄은
 *   수신 시각을 보인다(밀려 온 기록 · 끼워 넣은 기록을 구분 — 반증 M5). 해당 없으면 ''.
 */
export function edgeTimeNote(e) {
  if (!e) return '';
  if (e.edgeAt) return `엣지 시각을 쓸 수 없어 수신 시각으로 적음(엣지 값 ${local(e.edgeAt) || e.edgeAt})`;
  const a = Date.parse(e.at); const r = Date.parse(e.recvAt);
  if (Number.isFinite(a) && Number.isFinite(r) && Math.abs(r - a) > 10 * 60_000) return `중앙 수신 ${local(e.recvAt)}`;
  return '';
}

/** 상한에 닿아 받지 않고 있는 엣지 알림(반증 M3). */
export function edgeFullText(full) {
  const when = Number(full?.at) > 0 ? new Date(Number(full.at)).toLocaleString() : '';
  return `${full?.month || ''} 작업 기록 파일이 중앙 상한에 닿아 이 엣지의 기록을 받지 않고 있습니다${when ? `(${when})` : ''}. 엣지는 기록을 지우지 않고 다음 달 또는 상한(EDGE_AUDIT_MONTH_MAX_BYTES)을 늘린 뒤 이어 보냅니다.`;
}
