/**
 * 규칙(이름 · 자동 규칙)이 보는 베어메탈 이름 — **가린 뒤 이름**(판정 코어 하나).
 *   · 이름 속 서비스 태그(TAG_MASK_MIN 자 이상)는 NUL 로 걷어 낸다(규칙 값에는 제어 문자가 들어갈 수 없다 — 걷어 낸 자리를 건너 맞지 않는다)
 *   · 관리 주소처럼 보이는 이름(nameIsAddr)은 '' — 어떤 규칙에도 걸리지 않는다
 * 쓰는 곳: 물리서버 폴더 자동 규칙(`bmfolders/build.js ruleFor` — v2.987) · 서비스 인벤토리 이름 규칙(`servicemap/resolve.js` 베어메탈 — v2.989).
 * 이유: 원문 이름으로 맞추면 쓰기 계정이 규칙 값을 바꿔 가며 소속 변화로 가린 태그 · 주소를 맞혀 볼 수 있다(물리서버 폴더 1차 반증 5 · servicemap 4차 반증 4 — 재현 204회).
 * 판정은 판본(관리자 · 범위 계정)마다 바꾸지 않는다 — 모든 계정에 같은 '가린 뒤 이름'. 정규식 없이 선형(외부 입력).
 * ⚠ 화면 가림(`svcInventory.js stripTag` · `maskName`)과 **같은 소문자화(lowSameLen) · 같은 임계(TAG_MASK_MIN)** 를 쓴다(v2.989 반증 B 5 — 'Σ' 같은 글자에서
 *   화면은 가리는데 규칙은 원문으로 맞았고, 2~3자 태그는 화면이 가리지 않는데 규칙만 걷어 내 막는 것 없이 기능만 잃었다).
 */
export const TAG_MASK_MIN = 4;
/** 글자마다 소문자로 — 길이가 바뀌는 글자('İ' → 'i̇')는 그대로 둔다(색인 보존 · 문맥 소문자화 'Σ' → 'ς' 없음). */
// ASCII 만이면 글자마다 소문자와 같다(ASCII 글자의 소문자는 길이가 바뀌지 않는다) — 글자마다 이어 붙이는 문자열 사슬을 만들지 않는다
//   (2026-12-01 랙 10회차 P10-1: 바늘 하나가 1~1.4KB 사슬로 남아 색인 · 집합의 메모리를 키웠다).
const ASCII_ONLY = /^[\x00-\x7f]*$/;
export function lowSameLen(s) {
  const str = String(s ?? '');
  if (ASCII_ONLY.test(str)) return str.toLowerCase();
  // 비 ASCII 도 이어 붙이지 않고 조각을 모아 한 번에 잇는다(join 은 평평한 글 — 55회차 R55L-1 · L 재현: `o += …` 의 사슬이 가림 세대 색인(바늘 · 주소 집합)에 그대로 남아
  //   255자 한글 등록 주소 6만 대에서 힙 3.2GB · 정지 1.5~1.9초 — 10회차 P10-1 은 ASCII 갈래만 고쳤다). 바뀌지 않는 구간은 잘라 붙인다(글자마다 조각을 만들지 않게).
  const parts = []; let from = 0; let i = 0;
  for (const ch of str) {
    const l = ch.toLowerCase();
    if (l !== ch && l.length === ch.length) { if (from < i) parts.push(str.slice(from, i)); parts.push(l); from = i + ch.length; }
    i += ch.length;
  }
  if (!parts.length) return str;
  if (from < str.length) parts.push(str.slice(from));
  return parts.join('');
}
export function ruleNameOf(m) {
  if (!m || m.nameIsAddr) return '';
  const n = lowSameLen(String(m.name ?? '').trim().slice(0, 256));
  const tg = lowSameLen(String(m.serviceTag ?? '').trim());
  if (tg.length < TAG_MASK_MIN) return n;
  let out = ''; let i = 0;
  for (let j = n.indexOf(tg); j >= 0; j = n.indexOf(tg, i)) { out += `${n.slice(i, j)}\u0000`; i = j + tg.length; }
  return out + n.slice(i);
}
