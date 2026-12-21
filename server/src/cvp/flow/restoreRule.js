/**
 * cvp/flow/restoreRule.js — ⑪ 흐름 설정(cvp-flow.json)의 복원 맞춤(v3.62 · 순수 leaf — config 를 싣지 않는다: 예약 복원은 config 보다 먼저 돈다).
 * backup/stagedRestore.js reconcileForApply 가 부른다.
 *
 * 허용 송신원 **더하기**는 소유자 등급 + 본인 OTP 인데 복원은 OTP 를 묻지 않는다(server/CLAUDE.md '백업 복원은 OTP 로만 … 되살리지 않는다').
 *   그래서 더한 송신원은 **지금 것과 백업 것의 교집합**으로 둔다(복원으로 넓히지 않는다 — 빼는 것은 관리자 저장이라 좁히는 쪽은 그대로 따른다).
 *   수신 켜기 · 포트 · 받을 주소도 넓히는 저장(소유자 등급 + OTP)이라 지금 값으로 둔다(켜기는 지금도 켜져 있을 때만 — 반증 W1).
 *   나머지 칸(보관 · 상한 · 비율)은 백업 판본. 백업을 읽지 못하면 그대로(적용 쪽이 판단).
 */
import { cleanSources, sourceKey } from './sources.js';

/**
 * @returns {{ text:string, droppedSources:string[], heldReceive:string[] }} droppedSources = 뺀 송신원 글자(노드가 있으면 'src@노드') ·
 *   heldReceive = 지금 값으로 둔 수신 칸(켜기 · 포트 · 받을 주소 — 넓히는 저장은 소유자 등급 + 본인 OTP 라 복원으로 켜거나 포트를 바꾸지 않는다 · 반증 W1).
 */
export function reconcileFlowSettingsText(backupText, currentText) {
  let b; let c;
  try { b = JSON.parse(String(backupText)); } catch { return { text: String(backupText), droppedSources: [], heldReceive: [] }; }
  try { c = JSON.parse(String(currentText || '')); } catch { c = null; }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { text: String(backupText), droppedSources: [], heldReceive: [] };
  const curObj = c && typeof c === 'object' && !Array.isArray(c) ? c : null;
  // 지금 파일을 못 읽으면(손상 · 없음) 더한 송신원은 비우고 수신은 꺼짐 — 넓히는 쪽으로 틀리지 않게(지금 값을 모르면 교집합은 빈 목록)
  // 항목 = (노드, 송신원) — 같은 송신원이라도 노드가 다르면 다른 항목이다(다른 노드로 옮기는 것도 넓히기)
  const cur = new Set((curObj ? cleanSources(curObj.extraSources) : []).map(sourceKey));
  const bak = cleanSources(b.extraSources);
  const droppedSources = bak.filter((x) => !cur.has(sourceKey(x))).map((x) => (x.node === '*' ? x.src : `${x.src}@${x.node || '중앙'}`));
  const out = { ...b, extraSources: bak.filter((x) => cur.has(sourceKey(x))) };
  // 수신 칸: 켜기는 지금도 켜져 있을 때만(복원은 끄기만 할 수 있다) · 포트 · 받을 주소는 지금 값(없으면 백업 키를 지워 기본값)
  const heldReceive = [];
  const curOn = curObj?.enabled === true;
  if (b.enabled === true && !curOn) { out.enabled = false; heldReceive.push('수신 켜기'); }
  // 좁히는 값은 백업을 따른다(포트 0 = 끔 · 와일드카드 → 특정 주소 — 반증 W1'), 넓히거나 옆으로 바꾸는 값만 지금 값으로
  const WILD = new Set(['0.0.0.0', '::']);
  const narrows = (k, bv, cv) => (k === 'bind'
    ? typeof bv === 'string' && (cv === '::' ? !WILD.has(bv) || bv === '0.0.0.0' : cv === '0.0.0.0' && !WILD.has(bv) && !bv.includes(':'))
    : bv === 0);
  for (const [k, label] of [['sflowPort', 'sFlow 포트'], ['ipfixPort', 'IPFIX 포트'], ['bind', '받을 주소']]) {
    const cv = curObj ? curObj[k] : undefined;
    if (JSON.stringify(b[k]) === JSON.stringify(cv)) continue;
    if (cv !== undefined && narrows(k, b[k], cv)) continue;
    if (cv === undefined) delete out[k]; else out[k] = cv;
    if (b[k] !== undefined) heldReceive.push(label);
  }
  if (!droppedSources.length && !heldReceive.length) return { text: String(backupText), droppedSources, heldReceive };
  return { text: JSON.stringify(out, null, 2), droppedSources, heldReceive };
}
