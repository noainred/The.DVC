/**
 * horizon/authGuard.js — Horizon 세션 수집의 인증 정지 기록. 폴러가 쓰고, 등록부가 접속처를 고친 저장에서 푼다(폴러에 두면 등록부 ↔ 폴러 순환이 생긴다 — storage/authGuard.js 와 같은 자리).
 * ⚠ 파일을 스토리지와 **나눈다**(`horizon-auth-stops.json`) — 한 파일에 섞으면 두 도구의 id 가 충돌해 엉뚱한 대상이 멈춘다.
 */
import { authAddr, createAuthGuard } from '../util/authGuard.js';

/** 접속처 — 주소 + 도메인(등록부가 '접속처가 바뀌었다' 고 보는 칸). 도메인이 틀려 거부된 뒤 도메인만 고쳐도 다시 붙는다. */
export const horizonAuthGuard = createAuthGuard({ file: 'horizon-auth-stops.json', placeOf: (s) => authAddr(s.host, s.domain) });
