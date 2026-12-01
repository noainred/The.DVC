/**
 * cvp/flow/restoreRule.js — ⑪ 흐름 설정(cvp-flow.json)의 복원 맞춤(v3.62 · 순수 leaf — config 를 싣지 않는다: 예약 복원은 config 보다 먼저 돈다).
 * backup/stagedRestore.js reconcileForApply 가 부른다.
 *
 * 허용 송신원 **더하기**는 소유자 등급 + 본인 OTP 인데 복원은 OTP 를 묻지 않는다(server/CLAUDE.md '백업 복원은 OTP 로만 … 되살리지 않는다').
 *   그래서 더한 송신원은 **지금 것과 백업 것의 교집합**으로 둔다(복원으로 넓히지 않는다 — 빼는 것은 관리자 저장이라 좁히는 쪽은 그대로 따른다).
 *   나머지 칸은 백업 판본. 백업을 읽지 못하면 그대로(적용 쪽이 판단).
 */
import { cleanSources, sourceKey } from './sources.js';

/** @returns {{ text:string, droppedSources:string[] }} droppedSources = 뺀 항목의 글자(노드가 있으면 'src@노드'). */
export function reconcileFlowSettingsText(backupText, currentText) {
  let b; let c;
  try { b = JSON.parse(String(backupText)); } catch { return { text: String(backupText), droppedSources: [] }; }
  try { c = JSON.parse(String(currentText || '')); } catch { c = null; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { text: String(backupText), droppedSources: [] };
  // 지금 파일을 못 읽으면(손상) 더한 송신원은 비운다 — 넓히는 쪽으로 틀리지 않게(지금 값을 모르면 교집합은 빈 목록)
  // 항목 = (노드, 송신원) — 같은 송신원이라도 노드가 다르면 다른 항목이다(다른 노드로 옮기는 것도 넓히기)
  const cur = new Set((c && typeof c === 'object' && !Array.isArray(c) ? cleanSources(c.extraSources) : []).map(sourceKey));
  const bak = cleanSources(b.extraSources);
  const droppedSources = bak.filter((x) => !cur.has(sourceKey(x))).map((x) => (x.node === '*' ? x.src : `${x.src}@${x.node || '중앙'}`));
  if (!droppedSources.length) return { text: String(backupText), droppedSources };
  return { text: JSON.stringify({ ...b, extraSources: bak.filter((x) => cur.has(sourceKey(x))) }, null, 2), droppedSources };
}
