/**
 * hyperv/authGuard.js — Hyper-V 인증 정지 기록. 폴러가 쓰고, 등록부가 접속처를 고친 저장에서 푼다
 *   (폴러에 두면 등록부 ↔ 폴러 순환이 생긴다 — pdu/authGuard.js · storage/authGuard.js 와 같은 자리).
 *
 * 접속처 글자(placeOf): 등록의 호스트 주소 전부(소문자 · 정렬) + SSH 포트. 한 등록이 여러 호스트에 같은 계정으로 들어가므로
 *   '어느 접속처의 거부인가' 는 호스트 집합이다. 주소를 **빼기만** 한 저장은 registry.js hypervAccessMoved 가 거짓이라 풀리지 않는다
 *   (util/authGuard.js '접속처를 고치면' ⓐ — 판정이 참이고 글자도 다를 때만).
 * ⚠ 이 글자의 모양을 바꾸면 파일에 적힌 지문이 달라져 멈춰 있던 등록이 업그레이드 때 한 번씩 로그인한다.
 */
import { authAddr, createAuthGuard } from '../util/authGuard.js';

export const hypervAuthGuard = createAuthGuard({ file: 'hyperv-auth-stops.json', placeOf: (d) => (Array.isArray(d.hosts) ? d.hosts : []).map((h) => authAddr(String(h).toLowerCase(), Number(d.sshPort) || 22)).sort().join(',') });
