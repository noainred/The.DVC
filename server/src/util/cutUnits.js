/**
 * util/cutUnits.js — 앞에서 `n` 단위(UTF-16)까지 자르되, 서로게이트 쌍의 앞 반쪽에서 잘렸으면 그 반쪽도 뺀다
 * (깨진 글자 U+FFFD 로 저장 · 출력되지 않게).
 *
 * 랙 이름 정리(`rack/layout.js cleanText`)와 엑셀 시트 이름(`rack/roomXlsx.js` — 48회차 R48L-1: 31자로 자른 시트 이름 끝이
 * 깨진 반쪽이었다)이 같이 쓴다. 의존이 없는 모듈로 둔 까닭: 엑셀 워커가 싣는 모듈은 원장 · 설정 · 라우터를 열지 않는 목록으로
 * 고정돼 있다(`test/rackXlsxWorker1208.test.js` ⑤) — `layout.js` 를 불러오면 그 목록을 벗어난다.
 */
export function cutUnits(s, n) {
  const t = String(s ?? '').slice(0, Math.max(0, n));
  const last = t.charCodeAt(t.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? t.slice(0, -1) : t;
}
