/**
 * isidu/authGuard.js — 아이실론 디렉터리 조사의 인증 정지 기록. 수집기가 쓰고(collect.js 가 다시 내보낸다), 대상 설정이 접속처를 고친 저장에서 푼다(settings.js)
 * · 장비 계정으로 붙는 대상은 스토리지 등록부가 그 장비의 접속처를 고친 저장에서 푼다(collect.js).
 */
import { authAddr, createAuthGuard } from '../util/authGuard.js';

export const authGuard = createAuthGuard({ file: 'isidu-auth-stops.json', placeOf: (d) => authAddr(d.host, Number(d.port) || 22) });
