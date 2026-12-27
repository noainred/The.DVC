/**
 * pwrotate/adMark.js — AD 목록의 '하위 도메인 참조를 세며 읽었다' 표지(v3.123 반증 D-9). **import 없음** — 저장소를 여는 곳(db.js)과 AD 연결(ad.js)이 같이 쓴다.
 *
 * 왜: 하위 도메인 참조를 세는 일은 **읽는 쪽**(중앙 또는 법인 엣지)의 코드에만 있다. v3.122 까지의 판은 그 참조를 세지 못해, 하위 도메인이 있어도 '끝까지 읽음' 이라고 회신하고 저장했다
 *  (재현: v3.92 · v3.95 · v3.116 · v3.121 의 읽기 코드 — 하위 도메인에 가입한 서버를 새 중앙이 '미가입' 이라고 했다).
 *  · 회신 — 읽는 함수(`ad.js fetchComputers`)가 `refsCounted: true` 를 싣는다. 이 칸이 없는 회신은 '끝까지 읽음' 이 아니다.
 *  · 저장 — 참조를 센 읽기는 연결 설정(`ad_links.cfg`)에 그 시각(`refsAt`)을 적는다. 그 시각이 마지막 읽기(`last_at`)와 다르면 이전 판이 저장한 목록이다.
 *    표지를 예 · 아니오로 두지 않는 까닭: 이전 판으로 되돌려 다시 읽으면 목록 · `last_at` 만 바뀌고 설정의 표지는 그대로 남는다.
 */
export const refsCounted = (cfg, lastAt) => cfg?.refsAt != null && cfg.refsAt === lastAt;

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
/**
 * 이전 판이 저장해 둔 '끝까지 읽음' 을 내린다 — 대상 목록(`targets.js loadAdLists`)이 `complete` 칸을 그대로 읽는다. 몇 번 불러도 같고, 고칠 줄이 없으면 쓰지 않는다.
 * 까닭은 적지 않는다(화면이 표지를 보고 말한다 — `ad.js listLinks`). @param {{all:Function, run:Function}} db @returns {number} 내린 줄 수
 */
export function distrustOldLists(db) {
  const old = db.all('SELECT corp, cfg, last_at FROM ad_links WHERE complete = 1').filter((r) => !refsCounted(parse(r.cfg), r.last_at));
  for (const r of old) db.run('UPDATE ad_links SET complete = 0 WHERE corp = ?', r.corp);
  return old.length;
}
