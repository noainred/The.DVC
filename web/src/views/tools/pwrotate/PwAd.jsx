/** AD 연결 — 법인(vCenter)마다 도메인 하나. 읽기 전용 계정으로 컴퓨터 목록을 읽어 'AD 가입 여부' 를 채운다(v3.92). */
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, postJson, putJson, sendJson } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import { Modal } from '../../../components/Modal.jsx';
import { fmtTs } from './pwText.js';
import { AD_WAIT_MS, SEEN, WARN_LINE } from './pwTabsText.js';
import { ActMsg, Badge, Note, OTP_NEED, OtpField, ReadFail, SecretInput, StaleNote, boxStyle, fieldStyle, otpReady, rowStyle, useAct } from './pwCommon.jsx';

function EditModal({ vc, link, status, onClose, onSaved }) {
  const [url, setUrl] = useState(link?.url || 'ldaps://');
  const [baseDn, setBaseDn] = useState(link?.baseDn || '');
  const [bindDn, setBindDn] = useState(link?.bindDn || '');
  const [domain, setDomain] = useState(link?.domain || '');
  const [password, setPassword] = useState('');
  const [caPem, setCaPem] = useState('');
  const [dropCa, setDropCa] = useState(false);   // 저장된 사설 CA 지우기(v3.116 — 서버는 빈 caPem 을 '지움' 으로 받는데 화면에 길이 없었다)
  const [otp, setOtp] = useState('');
  const act = useAct();
  const ready = otpReady(otp, status.authEnabled);
  const alive = useRef(true);   // 저장의 답이 온 때 이 창이 아직 열려 있는가 — 닫고 새로 연 창을 늦은 답이 닫지 않게
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const save = async () => {
    const said = (x) => (x.droppedPassword ? '저장했습니다 — 주소 · 계정 · 인증서(CA)가 바뀌어 저장돼 있던 비밀번호는 버렸습니다. 다시 넣어 저장하세요.' : '저장했습니다.');
    const r = await act.run('save', () => putJson(`/admin/pwrotate/ad/${encodeURIComponent(vc.id)}`, { otp, url: url.trim(), baseDn: baseDn.trim(), bindDn: bindDn.trim(), domain: domain.trim(), ...(password ? { password } : {}), ...(caPem.trim() ? { caPem } : dropCa ? { caPem: '' } : {}) }), said);
    setOtp('');
    if (r?.ok) { setPassword(''); onSaved(); if (r.droppedPassword) act.setMsg({ ok: true, warn: true, text: said(r) }); else if (alive.current) onClose(); }
  };
  return (
    <Modal title={`AD 연결 — ${vc.name}`} onClose={onClose} width={560}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label className="muted" style={fieldStyle}>AD 주소(암호화 연결만)<input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="ldaps://dc01.corp.example.com:636" style={{ minWidth: 0 }} /></label>
        <label className="muted" style={fieldStyle}>검색 기준 DN<input className="input" value={baseDn} onChange={(e) => setBaseDn(e.target.value)} placeholder="DC=corp,DC=example,DC=com" style={{ minWidth: 0 }} /></label>
        <label className="muted" style={fieldStyle}>읽기 전용 계정(DN 또는 계정@도메인)<input className="input" value={bindDn} onChange={(e) => setBindDn(e.target.value)} placeholder="svc-portal-read@corp.example.com" style={{ minWidth: 0 }} /></label>
        <label className="muted" style={fieldStyle}>도메인 이름(표시용 · 선택)<input className="input" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="corp.example.com" style={{ minWidth: 0 }} /></label>
        <label className="muted" style={fieldStyle}>비밀번호{link?.hasPassword ? '(저장돼 있음 — 바꿀 때만 넣으세요)' : ''}<SecretInput value={password} onChange={setPassword} ariaLabel="AD 읽기 전용 계정 비밀번호" /></label>
        <label className="muted" style={fieldStyle}>사설 CA 인증서(PEM · 선택{link?.hasCa ? ' · 저장돼 있음' : ''})<textarea className="input" rows={3} value={caPem} onChange={(e) => setCaPem(e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" style={{ minWidth: 0, fontFamily: 'monospace', fontSize: 11 }} /></label>
        {link?.hasCa && !caPem.trim() ? <label style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'flex-start' }}><input type="checkbox" checked={dropCa} onChange={(e) => setDropCa(e.target.checked)} /><span>저장된 사설 CA 를 지운다(공인 인증서로 확인합니다 — 신뢰 재료가 바뀌므로 저장된 비밀번호는 물려받지 않습니다)</span></label> : null}
        <Note>이 계정은 컴퓨터 목록을 읽는 데만 씁니다 — 도메인 계정의 비밀번호는 이 도구가 바꾸지 않습니다. 주소나 계정을 바꾸면 저장된 비밀번호를 물려받지 않습니다(다른 서버로 값이 나가지 않게).</Note>
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} />
          <button type="button" className="login-btn" disabled={!!act.busy || !ready} title={ready ? undefined : OTP_NEED} onClick={save} style={{ minHeight: 36, width: 'auto', padding: '0 16px' }}>저장</button>
        </div>
        {act.msg ? <div {...SEEN}>{act.msg.warn ? <div role="status" style={WARN_LINE}>{act.msg.text}</div> : <ActMsg msg={act.msg} />}</div> : null}
      </div>
    </Modal>
  );
}

function ComputersModal({ vc, onClose }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    fetchJson(`/admin/pwrotate/ad/${encodeURIComponent(vc.id)}/computers`).then((r) => { if (live) setRows(r.rows || []); }).catch((e) => { if (live) setErr(e.message || '목록을 읽지 못했습니다'); });
    return () => { live = false; };
  }, [vc.id]);
  const yn = (v) => (v == null ? '모름' : v ? '예' : '아니오');
  return (
    <Modal title={`AD 컴퓨터 목록 — ${vc.name}`} onClose={onClose} width={820}>
      {err ? <ErrorBox message={err} /> : !rows ? <div className="muted">읽는 중…</div> : (
        <>
          <STable minWidth={640} limit={500}>
            <thead><tr><th>이름</th><th>DNS 이름</th><th>운영체제</th><th>도메인 컨트롤러</th><th>LAPS</th><th>사용 안 함</th><th>마지막 로그온</th></tr></thead>
            <tbody>{rows.map((c) => <tr key={c.name}><td>{c.name}</td><td style={{ overflowWrap: 'anywhere' }}>{c.dns || '—'}</td><td>{c.os || '—'}</td><td>{yn(c.dc)}</td><td>{yn(c.laps)}</td><td>{yn(c.disabled)}</td><td data-sort={c.lastLogon ?? ''}>{fmtTs(c.lastLogon)}</td></tr>)}</tbody>
          </STable>
          {rows.length > 500 ? <Note>{rows.length.toLocaleString()}대 가운데 앞 500대만 보입니다.</Note> : null}
          {!rows.length ? <Note>읽은 컴퓨터가 없습니다.</Note> : null}
        </>
      )}
    </Modal>
  );
}

export default function PwAd({ status }) {
  const [links, setLinks] = useState(null);
  const [vcs, setVcs] = useState([]);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    Promise.all([fetchJson('/admin/pwrotate/ad'), fetchJson('/admin/pwrotate/targets', { kind: 'esxi' })])
      .then(([a, t]) => { if (my === seq.current) { setLinks(a.links || []); setVcs(t.vcenters || []); setErr(''); } }).catch((e) => { if (my === seq.current) setErr(e.message || 'AD 연결을 읽지 못했습니다'); });
  }, [tick]);
  const [edit, setEdit] = useState(null);
  const [list, setList] = useState(null);
  const [otp, setOtp] = useState('');
  const act = useAct();
  const ready = otpReady(otp, status.authEnabled);

  if (err && !links) return <ReadFail message={err} onRetry={() => { setErr(''); setTick((n) => n + 1); }} />;
  if (!links) return <div className="card muted">AD 연결을 읽는 중…</div>;
  const byCorp = new Map(links.map((l) => [l.corp, l]));
  const all = [...vcs, ...links.filter((l) => !vcs.some((v) => v.id === l.corp)).map((l) => ({ id: l.corp, name: `${l.corp}(등록부에 없음)` }))];
  const reload = () => setTick((x) => x + 1);
  const sync = async (vc) => {
    const said = (x) => `${vc.name}: 컴퓨터 ${x.count}대를 읽었습니다${x.complete ? '' : ' — 끝까지 읽지 못해 가입 여부를 단정하지 않습니다'}.`;
    const r = await act.run(`sync:${vc.id}`, () => postJson(`/admin/pwrotate/ad/${encodeURIComponent(vc.id)}/sync`, { otp }, { timeoutMs: AD_WAIT_MS }), said);
    if (r?.ok && !r.complete) act.setMsg({ ok: true, warn: true, text: said(r) });
    setOtp(''); reload();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={err} />
      <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Note>법인마다 도메인이 다릅니다(vCenter 하나에 도메인 하나). 법인의 AD 에서 컴퓨터 목록을 읽어 서버 이름과 맞춰 ‘AD 가입 / 미가입’ 을 정합니다. 목록을 끝까지 읽지 못한 법인은 미가입이라고 단정하지 않고 ‘모름’ 으로 둡니다. 엣지가 맡은 법인은 그 법인 엣지가 로컬 AD 에 붙어 읽습니다.</Note>
        <div style={{ ...rowStyle, alignItems: 'flex-end' }}>
          <OtpField value={otp} onChange={setOtp} authEnabled={status.authEnabled} label="OTP 코드(목록 읽기 · 연결 삭제 · 동작마다 새 코드)" />
          <button type="button" className="btn" onClick={reload}>새로고침</button>
        </div>
        {/* 표 아래쪽 법인에서 눌러도 거절 · 일부만 읽음이 보이게 옮긴다 — 된 것은 그 줄(결과 · 마지막 읽기)이 바뀌어 보이므로 옮기지 않는다 */}
        {act.msg && (act.msg.warn || !act.msg.ok) ? <div {...SEEN}>{act.msg.warn ? <div role="status" style={WARN_LINE}>{act.msg.text}</div> : <ActMsg msg={act.msg} />}</div> : <ActMsg msg={act.msg} />}
        <STable minWidth={920}>
          <thead><tr><th>법인(vCenter)</th><th>도메인</th><th>AD 주소</th><th>읽기 계정</th><th>비밀번호</th><th>마지막 읽기</th><th>결과</th><th>컴퓨터</th><th data-nosort="">동작</th></tr></thead>
          <tbody>
            {all.map((vc) => {
              const l = byCorp.get(vc.id);
              return (
                <tr key={vc.id}>
                  <td style={{ overflowWrap: 'anywhere' }}>{vc.name}</td>
                  <td>{l?.domain || '—'}</td><td style={{ overflowWrap: 'anywhere' }}>{l?.url || '—'}</td><td style={{ overflowWrap: 'anywhere' }}>{l?.bindDn || '—'}</td>
                  <td>{l ? (l.hasPassword ? '저장됨' : <span style={{ color: 'var(--amber)' }}>없음</span>) : '—'}</td>
                  <td data-sort={l?.lastAt ?? ''}>{fmtTs(l?.lastAt)}</td>
                  <td style={{ minWidth: 200, maxWidth: 280, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{!l ? <Badge>연결 없음</Badge> : l.lastOk == null ? <Badge>아직 안 읽음</Badge> : l.lastOk ? <><Badge tone={l.complete ? 'green' : 'amber'}>{l.complete ? '읽음' : '일부만 읽음'}</Badge>{l.complete || !l.lastReason ? null : <div className="muted" style={{ fontSize: 11 }}>{l.lastReason}</div>}</> : <span style={{ color: 'var(--red)' }}>{l.lastReason || '실패'}</span>}</td>
                  <td data-sort={l?.count ?? ''}>{l?.count != null ? l.count.toLocaleString() : '—'}</td>
                  <td>
                    <span style={rowStyle}>
                      <button type="button" className="btn" style={{ fontSize: 11 }} onClick={() => setEdit(vc)}>{l ? '수정' : '연결'}</button>
                      {l ? <button type="button" className="btn" style={{ fontSize: 11 }} disabled={!!act.busy || !l.hasPassword || !ready} title={!l.hasPassword ? '저장된 비밀번호가 없습니다 — ‘수정’ 에서 넣으세요' : ready ? undefined : OTP_NEED} onClick={() => sync(vc)}>{act.busy === `sync:${vc.id}` ? '읽는 중…' : '목록 읽기'}</button> : null}
                      {l?.count ? <button type="button" className="btn" style={{ fontSize: 11 }} onClick={() => setList(vc)}>목록 보기</button> : null}
                      {l ? <button type="button" className="btn" style={{ fontSize: 11 }} disabled={!!act.busy || !ready} title={ready ? undefined : OTP_NEED} onClick={() => act.run('del', () => sendJson(`/admin/pwrotate/ad/${encodeURIComponent(vc.id)}`, 'DELETE', { otp }), '연결을 지웠습니다(읽어 둔 목록도 함께).').then(() => { setOtp(''); reload(); })}>삭제</button> : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </STable>
        {!all.length ? <Note>등록된 vCenter 가 없습니다.</Note> : null}
      </div>
      {/* 법인마다 새 창이다(v3.141 2차 재현: 창을 연 채 키보드로 다른 법인을 열면 앞 법인에 적던 주소 · 비밀번호가 뒤 법인의 칸에 남았다 — 그대로 저장하면 엉뚱한 법인에 들어간다) */}
      {edit ? <EditModal key={edit.id} vc={edit} link={byCorp.get(edit.id)} status={status} onClose={() => setEdit(null)} onSaved={reload} /> : null}
      {list ? <ComputersModal key={list.id} vc={list} onClose={() => setList(null)} /> : null}
    </div>
  );
}
