/**
 * KeyVaultSettings.jsx — 설정 › 보안 › 키볼트(설계 docs/design/key-vault — 컨펌한 시안 2판).
 *
 * 단계 1: 옮긴 결과와 상태만 보인다(계정 추가 · 가져오기 · 구분 관리는 다음 단계). 조회는 설정 소유자 등급 — 서버가 막는다(GET /settings/key-vault · 값 없음).
 * 무거운 조회가 아니지만 상시로 묻지 않는다(마운트 1회 + 버튼). 다시 읽기가 실패하면 앞서 읽은 화면을 두고 띠로 말한다.
 */
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import BoldText from '../components/boldText.jsx';
import { toneVar } from './tools/toneVar.js';
import { dateTime } from './sshAccessText.js';
import { Chip, errText } from './sshAccessParts.jsx';
import { vaultHeadline, vaultKpis, vaultScopeText, lostTodo, firstMoveText, orphanText, kindRow } from './keyVaultText.js';
import './sshAccess.css';

export default function KeyVaultSettings() {
  const [st, setSt] = useState({ loading: true, resp: null, err: null });
  const gen = useRef(0);
  const load = async () => {
    const g = ++gen.current;
    setSt((p) => ({ ...p, loading: true, err: null }));
    try { const r = await fetchJson('/settings/key-vault'); if (g === gen.current) setSt({ loading: false, resp: r, err: null }); }
    catch (e) { if (g === gen.current) setSt((p) => ({ loading: false, resp: p.resp, err: e })); }
  };
  useEffect(() => { load(); return () => { gen.current += 1; }; }, []); 
  const v = st.resp;
  if (st.err && !v) return <div className="ssa"><ErrorBox error={st.err} /></div>;
  if (!v) return <div className="ssa"><p className="ssa-note">읽는 중…</p></div>;
  const head = vaultHeadline(v);
  const bm = v.bm || {};
  const moved = firstMoveText(bm, dateTime);
  const orphans = orphanText(bm);
  return (
    <div className="ssa">
      <div className="ssa-head">
        <div className="ssa-title">
          <p className="ssa-note"><BoldText text={`서버 · 장비의 접속 계정을 한 곳에 암호화해 두고, 각 기능이 여기서 계정을 받아 접속하게 합니다. ${vaultScopeText(v)} 비밀번호는 이 화면에 보이지 않습니다.`} /></p>
        </div>
        <div className="ssa-acts"><button className="btn btn-sm" type="button" onClick={load} disabled={st.loading}>{st.loading ? '읽는 중…' : '다시 읽기'}</button></div>
      </div>
      {st.err && <p className="ssa-banner" style={{ color: toneVar('bad') }}>다시 읽지 못했습니다 — 아래는 이전에 읽은 화면입니다({errText(st.err).replace(/\.$/, '')}).</p>}
      <div className="ssa-kpis kv-kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 130px), 1fr))' }}>
        <div className="ssa-kpi" style={{ gridColumn: 'span 2' }}>
          <span className="ssa-sub">저장 방식</span>
          <span><Chip tone={head.tone}>{head.title}</Chip></span>
          <span className="ssa-note"><BoldText text={head.text} />{head.link && <> <a href={head.link.href}>{head.link.label}</a></>}</span>
        </div>
        {vaultKpis(v).map((x) => (
          <div className="ssa-kpi" key={x.k}><span className="ssa-sub">{x.k}</span><b style={x.tone ? { color: toneVar(x.tone) } : undefined}>{x.n}</b>{x.sub && <span className="ssa-sub">{x.sub}</span>}</div>
        ))}
      </div>
      {moved && <p className="ssa-note">{moved} 등록부 파일(bm-storage.json)에도 같은 값이 암호화된 채 남아 있습니다 — 접속에는 키볼트의 값만 씁니다.</p>}
      {orphans && <p className="ssa-note">{orphans}</p>}

      <div className="ssa-sec">
        <h4>구분별 상태</h4>
        <STable minWidth={780} className="kv-kinds">
          <thead><tr><th>구분</th><th>비밀번호를 읽는 곳</th><th style={{ textAlign: 'right' }}>대상</th><th style={{ textAlign: 'right' }}>전용 계정</th><th style={{ textAlign: 'right' }}>공통 계정 · 키</th><th style={{ textAlign: 'right' }}>승인 대기</th><th style={{ textAlign: 'right' }}>엣지가 정함</th><th style={{ textAlign: 'right' }}>계정 없음</th><th style={{ textAlign: 'right' }}>읽지 못함</th></tr></thead>
          <tbody>
            {(v.kinds || []).map((k) => kindRow(k, bm.mode, bm.writeIssue)).map((k) => (
              <tr key={k.key}>
                <td><b>{k.name}</b>{k.note && <div className="ssa-sub">{k.note}</div>}</td>
                <td><Chip tone={k.tone}>{k.store}</Chip></td>
                {['targets', 'own', 'shared', 'waiting', 'edge', 'none', 'unread'].map((c) => <td key={c} style={{ textAlign: 'right' }}>{k[c]}</td>)}
              </tr>
            ))}
          </tbody>
        </STable>
        <p className="ssa-note">‘—’ 는 아직 옮기지 않았거나 세지 못한 구분입니다. 옮기지 않은 구분의 계정은 지금까지처럼 각 기능의 화면에서 정합니다. 서버의 공통 계정 · SSH 키는 <a href="#/settings/ssh-access">서버 접속</a>에서 정합니다.</p>
      </div>

      {bm.lost?.length > 0 && bm.mode === 'on' && (
        <div className="ssa-sec">
          <h4>비밀번호를 풀지 못한 서버 {bm.lostTotal.toLocaleString('ko-KR')}대</h4>
          <STable minWidth={300} className="sah-t kv-lost">
            <thead><tr><th>서버</th><th>주소</th><th>할 일</th></tr></thead>
            <tbody>{bm.lost.map((s) => (
              <tr key={s.id}><td><b>{s.name || s.id}</b></td><td><code style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{s.host || '—'}</code></td><td>{lostTodo(v) || <><a href="#/tools/bm-storage">베어메탈 스토리지</a>에서 비밀번호를 다시 넣으세요</>}</td></tr>
            ))}</tbody>
          </STable>
          {bm.lostTotal > bm.lost.length && <p className="ssa-note">앞의 {bm.lost.length}대만 보입니다 — 모두 {bm.lostTotal.toLocaleString('ko-KR')}대입니다.</p>}
        </div>
      )}
    </div>
  );
}
