// 대상 메모(op_targets.detail) — 조각을 ‘ · ’ 로 잇는 곳은 여기 하나다(말단 모듈).
//   상한을 넘으면 글자가 아니라 **조각을 통째로** 뺀다: 예전에는 300자에서 잘라, 반쪽 난 조각이 다른 뜻으로 읽히고 다음 결과가 그 조각을 거두지도 되살리지도 못했다.
//   재현(77회차 커밋 전 점검): 한 주소에 등록이 셋인 iDRAC 을 재검증하자, 닫을 때 적어 둔 ‘다른 등록에는 저장하지 않았습니다’ 의 서버 이름이 잘려 사라지고 어디에도 남지 않았다.
export const NOTE_MAX = 1000;
/** 다시 만들 수 없는 조각 — 저장하지 못한 다른 등록의 이름은 이 메모에만 있다. */
const ONLY_HERE = /저장 계정 갱신 안 함\(/;

/**
 * 조각들을 한 메모로. 같은 조각은 한 번만 적는다. 넘치면 첫 조각(방금 일어난 일) › 여기에만 있는 것 › 나머지(적은 순서)로 남긴다.
 * @param {Array<string|null|undefined|false>} parts  이미 이어 붙인 메모를 넣어도 된다(‘ · ’ 로 가른다)
 */
export function joinNote(parts) {
  const all = [...new Set(parts.flatMap((p) => (p ? String(p).split(' · ') : [])).filter(Boolean))];
  if (all.join(' · ').length <= NOTE_MAX) return all.join(' · ');
  const keep = new Set(); let room = NOTE_MAX;
  for (const p of new Set([all[0], ...all.filter((x) => ONLY_HERE.test(x)), ...all])) {
    if (p.length + (keep.size ? 3 : 0) <= room) { room -= p.length + (keep.size ? 3 : 0); keep.add(p); }
  }
  return keep.size ? all.filter((p) => keep.has(p)).join(' · ') : `${all[0].slice(0, NOTE_MAX - 1)}…`;
}
