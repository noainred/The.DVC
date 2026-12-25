/**
 * keyvault/KeysTab.jsx — 키볼트 › SSH 키(시안 ② ‘나머지 탭’: 저장된 키 목록 · 종류 · 지문 · 쓰는 계정과 대상 수 · 키 폴더의 승인 대기. 지금 화면 그대로 옮겨 옵니다).
 *
 *  · 키 폴더(등록 · 폴더 · 허용 기능 · 받은 키 승인)는 서버 접속 화면의 FoldersTab 그대로다 — 같은 화면을 두 벌 만들지 않는다. 자료도 그 화면과 같은 GET /settings/ssh-access.
 *  · 그 화면에 없는 것은 ‘어느 계정이 이 키를 쓰나’ 와 ‘승인 대기가 어느 폴더에 있나’ 라서 그 둘만 위에 표로 둔다(kindsView.keyRows · inboxRows).
 *  · 개인 키 · 키 암호는 보내기만 한다(FoldersTab 이 보낸 뒤 비운다). 응답에는 지문 · 공개키만 있다.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson } from '../../api.js';
import { ErrorBox } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { FoldersTab } from '../SshAccessSettings.jsx';
import { dateTime, shortFp } from '../sshAccessText.js';
import { Chip, Warn, errInline } from './kvParts.jsx';
import { num, unit } from './kvText.js';
import { inboxRows, keyAccountsText, keyRows } from './kindsView.js';
import './kv-kinds.css';

export default function KeysTab({ kv }) {
  const [st, setSt] = useState({ loading: true, resp: null, err: null }); const gen = useRef(0);
  const load = useCallback(async () => {
    const g = ++gen.current; setSt((p) => ({ ...p, loading: true, err: null }));
    try { const r = await fetchJson('/settings/ssh-access', {}, undefined, { timeoutMs: 60_000 }); if (g === gen.current) setSt({ loading: false, resp: r, err: null }); }
    catch (e) { if (g === gen.current) setSt((p) => ({ loading: false, resp: p.resp, err: e })); }
  }, []);
  // 저장 뒤에는 키볼트 화면 전체를 다시 읽고(탭의 키 수) 그 rev 로 이 탭도 다시 읽는다 — 실패하면 맨 위 띠가 ‘이전에 읽은 화면’ 이라고 말한다
  useEffect(() => { load(); return () => { gen.current += 1; }; }, [load, kv.rev]);
  const v = st.resp; const corpName = useMemo(() => { const m = new Map((v?.corps || []).map((c) => [c.id, c.name || c.id])); return (id) => (id ? m.get(id) || id : '미귀속'); }, [v]);
  const rows = useMemo(() => keyRows(v), [v]); const inbox = useMemo(() => inboxRows(v, corpName), [v, corpName]);
  if (st.err && !v) return <ErrorBox error={st.err} />;
  if (!v) return <p className="ssa-note">읽는 중…</p>;
  const wait = inbox.reduce((a, x) => a + x.wait, 0); const edge = rows.reduce((a, x) => a + x.edge, 0);
  return (
    <div className="kv-k">
      {st.err && <Warn>키 목록을 다시 읽지 못했습니다 — 아래는 이전에 읽은 것입니다({errInline(st.err)}).</Warn>}
      {v.registryUnreadable && <Warn>OS 계정 등록부(bm-storage.json)를 읽지 못했습니다 — 키를 쓰는 대상 수는 ‘모름’ 입니다.</Warn>}
      {v.policyMode !== 'encrypted' && <Warn>자격증명 저장 방식이 {v.policyMode === 'plain' ? '평문' : '확인되지 않는 상태'}라 새 키를 받지 않습니다 — <a href="#/settings/secrets">자격증명 저장 방식 열기</a></Warn>}
      {v.stateUnreadable && <Warn>상태 파일(ssh-access-state.json)을 읽지 못해 모든 키 접속을 멈췄습니다 — <a href="#/settings/ssh-access">서버 접속 › 키 보안</a>에서 확인하세요.</Warn>}
      <section className="kv-k-sec">
        <h4>저장된 키 {v.storeUnreadable ? '— 모름' : unit(rows.length, '개')}</h4>
        {v.storeUnreadable ? <Warn><b>SSH 키 저장소(ssh-keys.json)를 읽지 못했습니다</b> — 저장된 키를 보이지 못합니다(‘키 없음’ 이 아닙니다). 손상 보존본(*.corrupt.*)을 확인하세요.</Warn> : (
          <div className="kv-k-tw">
            <STable minWidth={820} className="kv-k-table">
              <thead><tr><th>이름</th><th>종류</th><th>지문</th><th>쓰는 계정</th><th>대상 수</th><th>마지막 사용</th></tr></thead>
              <tbody>
                {rows.map((k) => (
                  <tr key={k.id}>
                    <td data-sort={k.name}><b>{k.name}</b>{(k.retired || k.tampered || k.rotateDue) && <span className="kv-k-under">{k.retired && <Chip>퇴역</Chip>}{k.tampered && <Chip tone="bad">포탈 밖에서 바뀜</Chip>}{k.rotateDue && <Chip tone="warn">회전 예정일 지남</Chip>}</span>}</td>
                    <td data-sort={k.algo}>{k.algo}{k.passphrase && <span className="ssa-sub kv-k-under">키 암호 있음</span>}</td>
                    <td data-sort={k.fingerprint}><code title={k.fingerprint}>{shortFp(k.fingerprint)}</code></td>
                    <td data-sort={k.accounts.length + (k.vaultAccounts || 0)}>{keyAccountsText(k)}</td>
                    <td data-sort={k.servers ?? ''}>{k.serversText}{k.edge > 0 && <span className="ssa-sub kv-k-under">엣지가 수집하는 {unit(k.edge)}는 세지 않음</span>}</td>
                    <td data-sort={k.lastUse?.lastAt || ''}>{v.usageLoadFailed ? '모름(기록을 읽지 못함)' : k.lastUse ? <>{dateTime(k.lastUse.lastAt)}<span className="ssa-sub kv-k-under">{k.lastUse.server}</span></> : '쓴 기록 없음'}</td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={6} className="ssa-sub">저장된 키가 없습니다.</td></tr>}
              </tbody>
            </STable>
          </div>
        )}
        {!v.storeUnreadable && <p className="ssa-note">대상 수는 지금 이 키로 붙는 서버입니다 — 서버에 바로 고정한 것과 계정에서 물려받은 것을 함께 셉니다.{edge > 0 ? ' 엣지가 수집하는 서버는 그 엣지의 키로 붙습니다.' : ''}</p>}
      </section>
      {(inbox.length > 0 || v.inbox?.truncated > 0) && (
        <section className="kv-k-sec">
          <h4>키 폴더의 승인 대기 {unit(wait, '개')}</h4>
          <ul className="kv-dot">{inbox.map((x) => <li key={x.where}><span>{x.where} — {[x.wait ? `승인 대기 ${unit(x.wait, '개')}` : '', x.other].filter(Boolean).join(' · ')}</span></li>)}</ul>
          {v.inbox?.truncated > 0 && <p className="ssa-note">파일이 너무 많아 {num(v.inbox.truncated)}개는 읽지 않았습니다.</p>}
          <p className="ssa-note">아래에서 그 폴더를 고르면 ‘받은 키’ 에서 승인하거나 지웁니다. 승인하기 전에는 쓰지 않습니다.</p>
        </section>
      )}
      {!v.storeUnreadable && <section className="kv-k-sec"><h4>키 폴더 — 등록 · 폴더 · 쓸 수 있는 기능 · 승인</h4><FoldersTab v={v} corpName={corpName} reload={kv.reload} say={kv.say} /></section>}
      <p className="ssa-note">키 점검 · 법인 키 긴급 중지 · 키 변경 기록은 <a href="#/settings/ssh-access">설정 › 보안 › 서버 접속</a>의 ‘키 보안’ 에 그대로 있습니다.</p>
    </div>
  );
}
