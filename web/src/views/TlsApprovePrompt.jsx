import React, { useState } from 'react';
import { sendJson } from '../api.js';
import BoldText from '../components/boldText.jsx';
import { tlsOfferView, runTlsApprove } from './tlsApproveText.js';

/**
 * 연결 테스트가 장비 인증서 거부('장비 인증서를 신뢰할 수 없어 연결을 끊었습니다')로 실패했을 때
 * '이 인증서 지문을 등록하시겠습니까?' 를 묻고, 예를 누르면 장비 신뢰에 등록(승인)한다(v3.112 — 사용자 요청).
 *
 * - offer: 서버 응답의 tlsPeer(server/src/security/tlsTrust.js tlsApprovalOffer). approvable 이 아니면 등록 버튼 대신 이유만 보인다.
 * - onApproved(okText, r): 등록 성공 뒤 부모가 연결 테스트를 다시 돌린다(성공 여부는 그 테스트가 말한다 — 여기서 '연결됨' 이라 단정하지 않는다).
 *   부모는 재시험을 시작하며 이 패널을 내리므로(같은 렌더에 묶인다 — 반증 2) **등록 사실(okText)은 부모가 결과 옆에 남긴다**.
 * - 등록은 설정 › 장비 신뢰와 같은 승인 API(관리자·전체 범위·감사 로그)다. '예' 가 그 화면의 확인 대화상자와 같은 확인(confirmVerified)이고,
 *   지문이 바뀐 경우(changed)는 확인 체크 상자를 켜야 '예' 가 열린다(반증 6 — tlsApproveText.js needsCheck).
 * - 부모는 key={tlsOfferKey(offer)} 로 넘긴다(다른 거부면 새로 묻는다).
 */
export default function TlsApprovePrompt({ offer, onApproved, device = '장비', compact = false }) {
  const [phase, setPhase] = useState('ask'); // ask | busy | done | no
  const [err, setErr] = useState('');
  const [okText, setOkText] = useState('');
  const [checked, setChecked] = useState(false);
  const v = tlsOfferView(offer, { device });
  if (!v || phase === 'no') return null;

  const fs = compact ? 12 : 13;
  const box = {
    marginTop: 8, padding: compact ? '8px 10px' : '10px 12px', borderRadius: 8, fontSize: fs, lineHeight: 1.6,
    border: '1px solid rgba(245,158,11,.45)', background: 'rgba(245,158,11,.08)', textAlign: 'left',
    whiteSpace: 'normal', overflowWrap: 'anywhere', minWidth: 0,
    ...(compact ? { maxWidth: 560 } : {}), // 표 셀 안(연결 테스트 도구·연결 안 되는 vCenter) — 셀을 끝없이 늘리지 않게
  };

  if (!v.approvable) {
    return v.why ? <div className="muted" style={{ ...box, border: '1px solid var(--border)', background: 'transparent' }}>지문 등록 불가 — {v.why}</div> : null;
  }

  const register = async () => {
    if (v.needsCheck && !checked) return;
    setPhase('busy'); setErr('');
    const res = await runTlsApprove(offer, sendJson);
    if (!res.ok) { setErr(res.err); setPhase('ask'); return; }
    setOkText(res.okText);
    setPhase('done');
    onApproved?.(res.okText, res.r);
  };

  // 지금의 세 부모는 onApproved 에서 재시험을 시작하며 이 패널을 같은 렌더로 내린다 — 이 분기는 패널을 남겨 두는 부모를 위한 대비다(재반증 4).
  if (phase === 'done') {
    return <div style={{ ...box, border: '1px solid rgba(34,197,94,.45)', background: 'rgba(34,197,94,.08)', color: '#4ade80' }}>✓ {okText} 연결 테스트를 다시 실행합니다.</div>;
  }

  return (
    <div style={box} role="group" aria-label="인증서 지문 등록">
      <div style={{ fontWeight: 700, color: 'var(--amber)', marginBottom: 4 }}>🔐 {v.question}</div>
      <div className="muted">대상 <b style={{ color: 'var(--text)' }}>{v.target}</b> · 사유 {v.reason}</div>
      <div style={{ marginTop: 4 }}>
        <span className="muted">SHA-256 지문 </span>
        <code style={{ fontSize: compact ? 11 : 12, wordBreak: 'break-all', color: 'var(--text)' }}>{v.fp}</code>
      </div>
      <div className="muted" style={{ marginTop: 6 }}><BoldText text={v.guide} /></div>
      {v.warn && <div style={{ marginTop: 6, color: 'var(--amber)' }}><BoldText text={v.warn} /></div>}
      {v.siteNote && <div className="muted" style={{ marginTop: 6 }}><BoldText text={v.siteNote} /></div>}
      {v.needsCheck && (
        <label className="flex gap" style={{ marginTop: 6, alignItems: 'flex-start', gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={checked} disabled={phase === 'busy'} onChange={(e) => setChecked(e.target.checked)} style={{ marginTop: 3 }} />
          <span>{v.checkLabel}</span>
        </label>
      )}
      {err && <div style={{ marginTop: 6, color: '#f87171' }}>등록 실패: {err}</div>}
      <div className="flex gap" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <button type="button" className="login-btn" style={{ flex: 'none', padding: compact ? '6px 12px' : '8px 16px' }} disabled={phase === 'busy' || (v.needsCheck && !checked)} onClick={register}>
          {phase === 'busy' ? '등록 중…' : '예, 등록'}
        </button>
        <button type="button" className="logout-btn" style={{ padding: compact ? '6px 12px' : '8px 14px' }} disabled={phase === 'busy'} onClick={() => setPhase('no')}>아니요</button>
      </div>
    </div>
  );
}

/** 부모가 넘기는 key — 대상·지문·사유가 바뀌면 패널 상태('아니요'·등록 실패 문구)를 버리고 새로 묻는다. */
export const tlsOfferKey = (offer) => (offer ? `${offer.host}|${offer.port}|${offer.fingerprint}|${offer.reason}` : 'none');
