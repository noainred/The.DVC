/**
 * cvp/authGuard.js — CVP 인증 정지 기록. 폴러 · 구성 백업 · 단말 찾기가 함께 쓰고(poller.js 가 다시 내보낸다), 등록부가 접속처를 고친 저장에서 푼다
 * (폴러에 두면 등록부 ↔ 폴러 순환이 생긴다 — storage/authGuard.js 와 같은 자리).
 */
import { authAddr, createAuthGuard } from '../util/authGuard.js';

export const cvpAuthGuard = createAuthGuard({ file: 'cvp-auth-stops.json', placeOf: (s) => authAddr(s.host) });
