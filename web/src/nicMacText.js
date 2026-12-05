/**
 * nicMacText.js — 호스트 · VM NIC 표의 MAC 칸 글자(v3.65 · 사용자 2026-12-02 "그 세 곳도 MAC 가려줘").
 * 서버가 비관리자 판본에서 MAC 을 지우고 그 NIC 에 macHidden:true 를 단다(server/src/inventory/nicMacMask.js). '가림' 과 '못 읽음(—)' 을 섞지 않는다.
 */
export const MAC_HIDDEN_TEXT = '(가림)';
export const MAC_HIDDEN_TITLE = 'MAC 은 관리자에게만 보입니다';
/** n = { mac, macHidden } → { text, hidden } — 값이 있으면 그대로, 가렸으면 '(가림)', 없으면 '—'. */
export function nicMacCell(n) {
  const mac = typeof n?.mac === 'string' ? n.mac.trim() : '';
  if (mac) return { text: mac, hidden: false };
  if (n?.macHidden === true) return { text: MAC_HIDDEN_TEXT, hidden: true };
  return { text: '—', hidden: false };
}
