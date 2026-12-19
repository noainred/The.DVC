/**
 * proxy/remoteAudit.js — 원격 콘솔(SSH · RDP WebSocket) 연결의 작업 기록(v3.111 작업 기록 설계 정렬 A9 · 결정 D11 '원격 접속').
 *
 * 왜: WS 게이트웨이(sshGateway.js · guacdTunnel.js)는 express 감사 미들웨어를 타지 않아 연결 기록이 **0건**이었다. 티켓 발급(POST /remote/ws-ticket)
 *   줄에는 대상도 없었다. 이제 연결 수립 · 거부 · 실패를 **대상(매핑 id · 대상 호스트:포트)** 과 함께 남긴다.
 * 규칙:
 *   · 비밀번호 · 티켓 · 토큰은 싣지 않는다. 원격 계정 이름(대상 서버 로그인 이름)은 싣는다(누가 어떤 계정으로 들어갔나 — 감사의 핵심).
 *   · 거부 · 실패는 감사 합치기 창(audit.js logAuditGated)을 지난다 — 열쇠는 사용자 · 종류 · 단계 · 상태(대상 값은 넣지 않는다: 반증 F1 — 대상을 바꿔 가며 줄을 늘리지 못하게).
 *   · 성공(연결 수립)은 바로 쓴다(세션 상한 · 티켓 1회 소비가 수를 묶는다).
 */
import { logAuditGated } from '../audit.js';

const KIND_WORD = { ssh: '원격 SSH 연결', rdp: '원격 RDP 연결' };

/** 업그레이드 요청의 IP(익스프레스 밖 — 소켓 주소. 프록시 뒤라면 프록시 주소다). */
export function upgradeIp(req) {
  return String(req?.socket?.remoteAddress || '').slice(0, 64);
}

/**
 * 매핑 → 대상 글자(매핑 id · 대상 호스트:포트).
 * @param {object|null|undefined} m 찾은 매핑 — null 이면 찾았는데 없음('(없음)'), undefined 면 아직 찾지 않음(업그레이드 단계 — id 만)
 */
export function remoteTargetText(m, mappingId = '') {
  if (m && typeof m === 'object') return `매핑 ${String(m.id || mappingId).slice(0, 64)} → ${String(m.targetHost || '').slice(0, 200)}:${String(m.targetPort ?? '').slice(0, 8)}`;
  const id = String(mappingId ?? '').slice(0, 64);
  if (!id) return '';
  return m === null ? `매핑 ${id}(없음)` : `매핑 ${id}`;
}

/**
 * @param {{ kind:'ssh'|'rdp', phase:string, user?:object|null, mapping?:object|null, mappingId?:string, result:'ok'|'denied'|'fail'|'error', status?:number|string, reason?:string, account?:string, ip?:string }} p
 */
export function auditRemote(p) {
  try {
    const user = String(p?.user?.username || 'anonymous');
    const kind = p?.kind === 'rdp' ? 'rdp' : 'ssh';
    const result = ['ok', 'denied', 'fail', 'error'].includes(p?.result) ? p.result : 'fail';
    const status = p?.status != null ? String(p.status).slice(0, 3) : '';
    const word = result === 'ok' ? '' : result === 'denied' ? ' (거부)' : result === 'error' ? ' (오류)' : ' (실패)';
    const account = typeof p?.account === 'string' && p.account ? `원격 계정 ${p.account.slice(0, 64)}` : '';
    const reason = typeof p?.reason === 'string' && p.reason ? p.reason.slice(0, 300) : '';
    logAuditGated(`${user}\u0000WS-${kind}\u0000${String(p?.phase || '').slice(0, 32)}\u0000${status}`, {
      user,
      action: `${KIND_WORD[kind]}${result === 'ok' ? ' 수립' : ''}${word}`,
      target: remoteTargetText(p?.mapping, p?.mappingId),
      detail: [account, reason].filter(Boolean).join(' · '),
      ...(result === 'ok' ? {} : { result, status }),
      ip: typeof p?.ip === 'string' ? p.ip : '',
    });
  } catch { /* 기록 실패가 연결 판정을 바꾸지 않는다 */ }
}
