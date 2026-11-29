/**
 * cvp/cfgbak/restoreRule.js — CVP 설정 백업 설정의 복원 맞춤(v3.60 · 순수 leaf — config 를 싣지 않는다: 예약 복원은 config 보다 먼저 돈다).
 * backup/stagedRestore.js reconcileForApply 가 부른다. 판정은 core.cleanExtraWords 하나.
 */
import { cleanExtraWords } from './core.js';

/**
 * 복원 맞춤(순수 — backup/stagedRestore.js reconcileForApply): 가림 낱말은 **지금 것과 백업 것의 합**으로 둔다 — 낱말 빼기는 소유자 등급 + 본인 OTP 인데
 *   복원은 OTP 를 묻지 않는다(복원으로 가림이 약해지지 않게). 나머지 칸은 백업 판본. 백업을 읽지 못하면 그대로(적용 쪽이 판단).
 * @returns {{ text:string, keptWords:string[] }}
 */
export function reconcileCfgSettingsText(backupText, currentText) {
  let b; let c;
  try { b = JSON.parse(String(backupText)); } catch { return { text: String(backupText), keptWords: [] }; }
  try { c = JSON.parse(String(currentText || '')); } catch { c = null; }
  if (!b || typeof b !== 'object' || Array.isArray(b) || !c || typeof c !== 'object' || Array.isArray(c)) return { text: String(backupText), keptWords: [] };
  const bw = cleanExtraWords(b.extraWords); const cw = cleanExtraWords(c.extraWords);
  const keptWords = cw.filter((w) => !bw.includes(w));
  if (!keptWords.length) return { text: String(backupText), keptWords };
  return { text: JSON.stringify({ ...b, extraWords: cleanExtraWords([...bw, ...cw]) }, null, 2), keptWords };
}

