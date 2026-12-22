/**
 * views/tlsApproveText.js — 연결 테스트가 '장비 인증서를 신뢰할 수 없어 연결을 끊었습니다' 로 실패했을 때 묻는
 * '이 인증서 지문을 등록하시겠습니까?' 패널의 문구(v3.112). 컴포넌트는 views/TlsApprovePrompt.jsx.
 *
 * 입력은 서버 응답의 `tlsPeer`(server/src/security/tlsTrust.js tlsApprovalOffer — 대상·지문·사유·approvable·why)다.
 * 오류 문구를 파싱하지 않는다(문구는 바뀔 수 있고, 화면 폭에서 잘린 지문을 승인하면 안 된다).
 * 등록 = 설정 › 장비 신뢰의 승인과 같은 API(POST /admin/security/peer-trust/approve, confirmVerified:true) — 추가 승인이다.
 * ⚠ BoldText 는 '**강조**' 만 해석한다 — 문구에 백틱을 쓰지 않는다(값 인용은 ‘ ’).
 */
import { tlsReasonText } from './peerTrustText.js';

/** 등록 요청 본문 — 승인 API 가 요구하는 필드만(note 는 보내지 않는다: 관리자가 장비 신뢰 화면에 적어 둔 메모를 덮지 않게). */
export function tlsApproveBody(offer = {}) {
  return { kind: 'tls', host: String(offer.host || ''), port: Number(offer.port), fp: String(offer.fingerprint || ''), confirmVerified: true };
}

/**
 * 패널 표시 모델 — null 이면 그리지 않는다(TLS 상대 거부가 아님).
 * { approvable, why, question, target, reason, fp, guide, warn, needsCheck, checkLabel, siteNote }
 * needsCheck(반증 6): 지문이 **바뀐** 경우(changed — 중간자 가능성)는 '예, 등록' 한 번으로 끝내지 않는다 — 설정 › 장비 신뢰의 확인 대화상자
 *   ('이 포탈이 아닌 경로로 직접 확인했습니까?')와 같은 확인을 체크 상자로 받아야 버튼이 열린다. 처음 보는 장비(unknown · not-approved)는 사용자 요청대로 한 번 묻는다.
 */
export function tlsOfferView(offer, { device = '장비' } = {}) {
  if (!offer || typeof offer !== 'object' || offer.kind !== 'tls') return null;
  const target = offer.host && offer.port ? `${offer.host}:${offer.port}` : (offer.host || '—');
  const view = {
    approvable: offer.approvable === true,
    why: String(offer.why || ''),
    question: `이 ${device} 인증서 지문을 장비 신뢰에 등록하시겠습니까?`,
    target,
    reason: tlsReasonText(offer),
    fp: String(offer.fingerprint || ''),
    guide: `등록하면 이 포탈은 이 지문을 내는 ‘${target}’ 를 신뢰하고 로그인 정보를 보냅니다. ${device} 관리 화면(인증서 관리)·장비 콘솔 등 **이 포탈이 아닌 경로**에서 지문이 같은지 먼저 확인하세요.`,
    warn: '',
    needsCheck: false,
    checkLabel: '',
    // 반증 7: 사이트 위임 vCenter — 주기 수집은 법인 포탈(엣지)이 하고 승인 저장소는 포탈마다 따로다.
    siteNote: offer.siteCollect === true
      ? '이 vCenter 는 사이트 위임 수집입니다 — 여기서 등록한 지문은 **이 포탈의 접속에만** 쓰입니다. 수집하는 법인 포탈(엣지)도 같은 거부로 막혀 있으면 그 포탈의 설정 › 장비 신뢰에서도 등록해야 수집됩니다.'
      : '',
  };
  if (offer.reason === 'changed') {
    view.warn = '⚠ 이전에 기록된 인증서와 지문이 다릅니다 — 인증서 교체가 실제로 있었는지 확인하세요(중간자 가능성). 등록하면 기존 지문과 **함께** 신뢰합니다(옛 지문 회수는 설정 › 장비 신뢰).';
    view.needsCheck = true;
    view.checkLabel = '새 지문을 이 포탈이 아닌 경로(장비 콘솔 · 인증서 관리 화면)에서 직접 확인했습니다';
  }
  return view;
}

/**
 * '예, 등록' 의 실제 동작(순수 — send 를 주입받는다. 컴포넌트와 시험이 같은 함수를 쓴다 · 반증 1).
 * send(path, method, body) → 승인 API 응답(웹 api.js sendJson: 400·409 는 본문을 돌려주고 그 밖의 실패는 던진다).
 * 반환 { ok:true, okText, r } | { ok:false, err } — ok:false 면 onApproved(재시험)를 부르지 않는다.
 */
export async function runTlsApprove(offer, send) {
  try {
    const r = await send('/admin/security/peer-trust/approve', 'POST', tlsApproveBody(offer));
    if (!r || r.ok !== true) return { ok: false, err: String(r?.reason || '등록하지 못했습니다.') };
    return { ok: true, okText: tlsApproveOkText(offer, r), r };
  } catch (e) {
    return { ok: false, err: String(e?.message || '등록하지 못했습니다.') };
  }
}

/** 등록 결과 문구 — 서버 응답(already·trustedCount)으로 말한다(추측하지 않는다). */
export function tlsApproveOkText(offer = {}, r = {}) {
  const where = offer.host && offer.port ? `${offer.host}:${offer.port}` : '장비';
  if (r.already) return `${where} — 이미 등록된 지문입니다.`;
  const n = Number(r.trustedCount);
  if (Number.isFinite(n) && n > 1) return `${where} 지문을 등록했습니다(이 장비의 신뢰 지문 ${n}개).`;
  return `${where} 지문을 등록했습니다.`;
}
