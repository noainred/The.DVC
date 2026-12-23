/**
 * idrac/authDev.js — iDRAC 정지 기록(util/authGuard.js)에 넘길 자격 + 접속처. 주 폴러 · 베어메탈 사용률 · 디스크 점검이 같은 꼴을 쓴다(순수 · 의존 없음):
 *   한 곳만 접속처를 빼면 주소를 고친 뒤 그 수집기만 계속 멈춰 있다(재현 — 전력 수집은 재개됐는데 디스크 점검의 주기 실행은 멈춘 채였다).
 */
/** 접속처(스킴 · 끝 슬래시 · 대소문자 차이는 같은 곳) — 정지 기록이 다른 주소의 거부를 지금 주소의 거부로 읽지 않게(util/authGuard.js addrHash). */
export const idracAddrKey = (host) => String(host ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0];
/** 등록부 항목 → 정지 기록에 넘길 대상(주소가 없으면 그대로 — 자격만 본다). */
export const idracAuthDev = (s) => (s && s.host ? { ...s, addr: idracAddrKey(s.host) } : s);
