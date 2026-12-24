/**
 * sanswitch/authGuard.js — SAN 스위치 인증 정지 기록. 기본 수집 · 처리량 · 플로우 작업이 함께 쓰고(poller.js 가 다시 내보낸다), 등록부가 접속처를 고친 저장에서 푼다.
 * 폴러에 두면 등록부 ↔ 폴러 순환이 생겨 따로 둔다(storage/authGuard.js 와 같은 자리).
 */
import { authAddr, createAuthGuard } from '../util/authGuard.js';

/** 접속처 — 주소 + 그 수집 방식이 붙는 포트(등록부 sanAccessMoved 와 같은 칸). */
const restPlace = (d) => authAddr(d.host, `rest:${Number(d.httpsPort) || 443}`);
const sshPlace = (d) => authAddr(d.host, `ssh:${Number(d.sshPort) || 22}`);
const placeOf = (d) => (d.collectMethod === 'rest' ? restPlace(d) : sshPlace(d));
export const sanAuthGuard = createAuthGuard({ file: 'sanswitch-auth-stops.json', placeOf, kinOf: (d) => [restPlace(d), sshPlace(d)] });
