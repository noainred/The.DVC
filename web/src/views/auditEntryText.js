// v3.111 작업 기록 설계 정렬: 작업 기록 줄의 새 칸(전 · 후 값 · 사유 · 묶음 번호 · 합친 기록)과 엣지 보내기 상태 경고의 글자 규칙.
//   감사 로그(Audit.jsx)와 엣지 작업 기록(EdgeAuditPanel.jsx)이 함께 쓴다(한 벌). 값이 없으면 지어내지 않는다('' · 빈 목록).
import { agoText } from './tools/relTime.js';

/** 전 · 후 값(JSON 글자) → 칸별 행 [{ key, before, after }]. 서버는 바뀐 칸만 싣는다. JSON 이 아니면 통째로 한 행. */
export function auditChangeRows(before, after) {
  const parse = (s) => {
    if (typeof s !== 'string' || !s) return null;
    try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : { '': v }; } catch { return { '': s }; }
  };
  const b = parse(before); const a = parse(after);
  if (!b && !a) return [];
  const keys = [...new Set([...Object.keys(b || {}), ...Object.keys(a || {})])];
  const show = (v) => (v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v));
  return keys.map((k) => ({ key: k, before: show(b ? b[k] : undefined), after: show(a ? a[k] : undefined) }));
}

const time = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleTimeString() : ''; };
/** 합친 줄 요약 — 건수 · 첫 · 마지막 시각 · 대상 가짓수. 합친 줄이 아니면 ''. */
export function mergedText(e) {
  if (!e || !Number.isInteger(e.merged) || e.merged <= 0) return '';
  const first = time(e.firstAt); const last = time(e.lastAt);
  const nT = (Array.isArray(e.targets) ? e.targets.length : 0) + (Number.isInteger(e.moreTargets) ? e.moreTargets : 0);
  return [`합친 ${e.merged}건`, first && last ? `${first} ~ ${last}` : '', nT ? `대상 ${nT}가지` : ''].filter(Boolean).join(' · ');
}

// 상대 시각은 공용 코어 하나(relTime.agoText — DEPS2613-11). 없으면 ''(말하지 않는다).
const since = (t, now) => agoText(t, now, { dash: '', subMinute: '방금' });
/**
 * 엣지 한 곳의 경고(중앙이 본 이음 끊김 · 이음 새로 시작 · 커서 잃음 · 엣지가 올린 보내기 실패 · 남은 줄 · 보관분 보내기).
 *   [{ level: 'red'|'amber'|'muted', text }] — 없으면 빈 목록. 못 읽은 값(null)은 경고로 만들지 않는다.
 */
export function edgeAuditWarnings(e, now = Date.now()) {
  const out = [];
  if (!e) return out;
  // 반증 v3.111-10: 엣지가 아예 연락을 끊으면(보내기를 막음 · 엣지 정지) 예전에는 경고가 없었다 — 보내기 주기(모르면 1분)의 여러 배를 넘기면 알린다.
  //   기준: 황색 = max(10분, 주기 × 10) · 적색 = max(1시간, 주기 × 60). 연락한 적이 없으면(seenAt 없음) 말하지 않는다.
  const seen = typeof e.seenAt === 'number' && Number.isFinite(e.seenAt) ? e.seenAt : null;
  if (seen != null) {
    const iv = typeof e.st?.intervalMs === 'number' && e.st.intervalMs > 0 ? e.st.intervalMs : 60_000;
    const gap = now - seen;
    if (gap > Math.max(3_600_000, iv * 60)) out.push({ level: 'red', text: `엣지가 ${since(seen, now)}부터 연락하지 않습니다 — 그 사이 엣지 작업 기록이 중앙에 오지 않습니다(엣지 정지 · 보내기 설정 · 토큰 · 통신을 확인하십시오)` });
    else if (gap > Math.max(600_000, iv * 10)) out.push({ level: 'amber', text: `엣지 연락이 ${since(seen, now)}에 마지막입니다 — 보내기 주기보다 오래 늦습니다` });
  }
  const c = e.chain || null;
  if (c && c.breaks > 0) out.push({ level: 'red', text: `줄 이음 끊김 ${c.breaks}곳${c.lastBreakAt ? `(마지막 ${since(c.lastBreakAt, now)})` : ''} — 엣지에서 기록이 지워지거나 고쳐진 뒤 보내졌을 수 있습니다` });
  if (c && c.starts > 1) out.push({ level: 'amber', text: `이음이 ${c.starts}번 새로 시작됨 — 처음 한 번 뒤에 또 시작했다면 엣지의 기록 파일이 지워지거나 비워졌을 수 있습니다` });
  if (e.lost && e.lost.n > 0) out.push({ level: 'amber', text: `보내기 커서 잃음 ${e.lost.n}번${e.lost.at ? `(마지막 ${since(e.lost.at, now)})` : ''} — 겹쳐 다시 보냈습니다. 그 사이 엣지 기록이 지워졌을 수 있습니다` });
  const st = e.st || null;
  if (st && st.failStreak > 0) out.push({ level: 'red', text: `엣지가 보내기에 ${st.failStreak}번 연속 실패한 뒤 붙었습니다${st.lastFailStatus ? ` · HTTP ${st.lastFailStatus}` : ''}${st.lastFailReason ? ` · ${st.lastFailReason}` : ''}` });
  if (st && typeof st.pending === 'number' && st.pending > 0) out.push({ level: 'amber', text: `엣지에 남은 줄 ${st.pending}${st.more ? '줄 이상' : '줄'}(마지막 보고 기준 — 다음 주기에 이어 보냅니다)` });
  if (st && st.backfill === 'running') out.push({ level: 'muted', text: '엣지가 예전 보관분을 보내는 중입니다' });
  return out;
}

/** 엣지 마지막 연락(빈 묶음 포함) 한 줄 — 없으면 ''. */
export function edgeSeenText(e, now = Date.now()) {
  const s = since(e?.seenAt, now);
  return s ? `마지막 연락 ${s}` : '';
}

/** 이음 검사 결과 요약. */
export function chainVerifyText(v) {
  if (!v || !v.ok) return '';
  const parts = [`${v.files}개 파일 · ${v.lines}줄 검사`, `이어짐 ${v.linked}`];
  if (v.legacy) parts.push(`예전 줄(이음 없음) ${v.legacy}`);
  if (v.unchecked) parts.push(`앞 줄을 몰라 못 본 줄 ${v.unchecked}`);
  parts.push(v.breaks?.length ? `끊김 ${v.breaks.length}곳` : '끊김 없음');
  if ((v.starts?.length || 0) > 1) parts.push(`새로 시작 ${v.starts.length}번`);
  if (v.unreadable?.length) parts.push(`못 읽은 파일 ${v.unreadable.length}`);
  if (v.partial) parts.push(`읽는 양 상한에 닿아 오래된 쪽${v.skipped?.length ? ` ${v.skipped.length}개 파일` : ''}은 검사하지 못함(최근 기록은 검사함)`);
  return parts.join(' · ');
}

/**
 * v3.111(반증 5): 날짜 칸(YYYY-MM-DD — 사용자 지역 날짜)을 **사용자 지역 시각의 하루 경계** ISO 로 바꾼다.
 *   서버는 날짜만 받으면 UTC 하루로 읽는다 — 한국 사용자에게 9시간 어긋난 결과가 나왔다. 날짜 모양이 아니면 null.
 */
export function localDayRangeIso(fromDay, toDay) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(String(fromDay || '')) || !re.test(String(toDay || ''))) return null;
  const f = new Date(`${fromDay}T00:00:00`); const t = new Date(`${toDay}T23:59:59.999`);
  if (!Number.isFinite(f.getTime()) || !Number.isFinite(t.getTime())) return null;
  return { from: f.toISOString(), to: t.toISOString() };
}
