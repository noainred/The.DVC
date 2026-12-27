/**
 * pdu/authGuard.js — PDU 인증 정지 기록. 폴러가 쓰고, 등록부가 접속처를 고친 저장에서 푼다(폴러에 두면 등록부 ↔ 폴러 순환이 생긴다 — storage/authGuard.js 와 같은 자리).
 */
import { authAddr, createAuthGuard } from '../util/authGuard.js';

export const pduAuthGuard = createAuthGuard({ file: 'pdu-auth-stops.json', placeOf: (d) => authAddr(d.host, Number(d.sshPort) || 22) });
