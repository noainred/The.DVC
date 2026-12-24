/**
 * keyvault/ImportsTab.jsx — 키볼트 › 가져오기 이력. 가져오기(시안 ④ Import.dc.html)는 단계 3 이라 자리와 무엇이 남는지만 말한다 — 눌러도 되지 않는 단추는 두지 않는다.
 */
import React from 'react';
import './kv-kinds.css';

const KEEPS = ['언제 · 누가', '파일 이름', '구분별 넣은 건수 · 건너뛴 건수'];

export default function ImportsTab() {
  return (
    <div className="kv-card">
      <h4>가져오기 이력</h4>
      <p className="kv-k-soft"><b>가져오기(CSV · Excel)는 다음 릴리스에서 켜집니다.</b> 그때부터 가져올 때마다 여기에 한 줄씩 남습니다 — 지금은 남은 이력이 없습니다.</p>
      <ul className="kv-dot">{KEEPS.map((x) => <li key={x}><span>{x}</span></li>)}</ul>
      <p className="ssa-note">값(비밀번호 · 키 · 토큰)은 이력에 남기지 않습니다.</p>
    </div>
  );
}
