/**
 * keyvault/CredNotice.jsx — 기능 화면에 계정 입력 칸 대신 놓는 줄: 상태 칩 + 이유 + 키볼트로 가는 링크(시안 2판 ②). 판정은 credNotice.js.
 *   키볼트 화면은 설정 소유자만 본다(재컨펌 ④) — 다른 관리자에게는 열리지 않는 링크 대신 누가 하는지를 말한다.
 */
import React from 'react';
import { getCurrentUser, hasRole } from '../../api.js';
import { Chip } from '../sshAccessParts.jsx';
import '../sshAccess.css';
import './kv.css';

export function canOpenVault() {
  const u = getCurrentUser();
  return hasRole('admin') && (u?.settingsOwnerTier === true || u?.name === 'Anonymous');
}

const DOES = Object.freeze({ '키볼트에서 넣기': '넣습니다', '키볼트에서 승인': '승인합니다' });
/** @param {{notice:{chip:string,tone:string,why:string,link:string}|null, href:string, compact?:boolean}} p compact = 표의 칸(이유는 마우스를 올리면) */
export default function CredNotice({ notice, href, compact = false }) {
  if (!notice) return null;
  const go = !notice.link ? null : canOpenVault()
    ? <a className="kv-cred-go" href={href}>{notice.link}</a>
    : <span className="ssa-sub">설정 소유자가 키볼트에서 {DOES[notice.link] || '봅니다'}</span>;
  return (
    <span className={`kv-cred${compact ? ' c' : ''}`}>
      <Chip tone={notice.tone} title={compact ? notice.why : undefined}>{notice.chip}</Chip>
      {!compact && <span className="kv-cred-why">{notice.why}</span>}
      {go}
    </span>
  );
}
