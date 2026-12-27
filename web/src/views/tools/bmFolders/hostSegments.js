/**
 * 호스트 이름을 구분 글자(. - _) 뒤에서 나눈 마디 — 본 표 이름 칸은 이 자리에서만 줄을 바꾼다(<wbr> · v3.136 반증 M3).
 * 'bm-ap-northeast-hanadb01' → ['bm-', 'ap-', 'northeast-', 'hanadb01'] · 빈 이름 → [''] · 이어 붙이면 원래 이름 그대로.
 * ⚠ 정규식 뒤보기((?<=…))로 나누지 않는다 — 옛 Safari(16.4 미만)는 그 정규식을 만드는 순간 오류가 나 물리서버 폴더 화면 전체가 오류 상자로
 *   바뀐다(반증 2회차 N1 — 빌드가 new RegExp 로 바꿔 그리는 순간 터진다). 웹 소스 전체에서 뒤보기는 noLookbehind3133.test.js 가 막는다.
 */
export function hostSegments(name) {
  const out = [];
  let cur = '';
  for (const ch of String(name ?? '')) {
    cur += ch;
    if (ch === '.' || ch === '-' || ch === '_') { out.push(cur); cur = ''; }
  }
  if (cur || !out.length) out.push(cur);
  return out;
}
