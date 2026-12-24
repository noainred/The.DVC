/**
 * idrac/authResult.js — 정지 기록(util/authGuard.js)에 로그인 **결과**를 적거나 멈췄는지를 **물을** 때 넘기는 대상. 주 폴러 · 디스크 점검 · 키볼트의 접속 시험이 같은 것을 쓴다.
 *   isCurrent 가 없으면 가드는 늦게 온 옛 값의 결과를 가르지 못한다: 옛 비밀번호로 시작한 주기가 도는 동안 새 비밀번호를 넣고 그 값이 거부돼 멈췄는데, 뒤늦게 끝난 옛 값의 성공이
 *   그 정지를 풀거나 옛 값의 거부가 덮어, 거부된 새 값이 다음 주기에 한 번 더 나갔다(재현 — 계정 잠금 경로).
 *   **묻는 것도 쓰기다**: authStopFor 는 자격이 다른 기록을 ‘고쳐졌다’ 고 보고 지운다 — 차례를 기다리던 장비에서 옛 값이 새 값의 정지를 지웠다(재현). 보기만 하는 곳(peekAuthStop)은 authDev.js 로 충분하다.
 */
import { loadRegistryShared, registryLoadError } from './registry.js';
import { idracAddrKey, idracAuthDev } from './authDev.js';

const t = (v) => String(v ?? '').trim();
/** 등록부의 지금 접속처 · 계정 · 비밀번호가 이 결과를 낸 것과 같은가 — 등록부를 못 읽으면 모르므로 아니다. */
function isCurrent(s) { if (registryLoadError()) return false; const r = loadRegistryShared().find((x) => String(x.id) === String(s.id)); return !!r && t(r.username) === t(s.username) && r.password === s.password && idracAddrKey(r.host) === idracAddrKey(s.host); }
export const idracResultDev = (s) => ({ ...idracAuthDev(s), isCurrent: () => isCurrent(s) });
