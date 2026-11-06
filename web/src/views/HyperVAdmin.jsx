/**
 * views/HyperVAdmin.jsx — 설정 › 인프라 등록 › Hyper-V 등록·관리(v2.915).
 *
 * 등록 하나 = 법인(vCenter) 하나에 속한 '장애 조치 클러스터(노드 주소 여러 개)' 또는 '독립 호스트(주소 1개)'.
 * 포탈은 등록된 호스트 주소마다 SSH 로 들어가 PowerShell 로 읽기만 한다(전원 · 체크포인트 · 이동 없음).
 *
 * 서버 계약(routes/admin/hyperv.js — 관리자 + 전체 범위 계정만):
 *  - 비밀번호는 응답에 없다(hasPassword). 수정 때 비우면 유지 — 단 주소를 더하거나 계정 · 포트를 바꾸면 서버가 저장 비밀번호를 버린다
 *    (droppedSecrets). 그때는 **창을 닫지 않고** 그 사실을 보여 준다(다음 수집이 빈 비밀번호로 실패한다 — droppedSecretText.js).
 *  - 접속 시험은 실제 호스트에 SSH 로 붙는다 — 버튼을 누를 때만 1회(자동 재시도 없음 · 계정 잠금 방지).
 *    엣지에 맡긴 등록은 중앙이 시험하지 않는다(409 delegated — 그 엣지의 다음 수집 결과로 확인).
 *  - 수집 주기 · 호스트 상한은 서버 값으로 말한다(화면에 숫자를 박지 않는다).
 * ⚠ 무거운 호출(접속 시험 · 지금 수집)은 폴링하지 않는다 — 마운트 1회 + 버튼. 진행 중 잠금은 그 대상만.
 */
import React, { useEffect, useState } from 'react';
import { fetchJson, postJson, delJson } from '../api.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import EscClose from '../components/EscClose.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import BoldText from '../components/boldText.jsx';
import { droppedSecretNote } from './droppedSecretText.js';
import { hvState, kindLabel, agoShort, numText, testSummary } from './hypervText.js';

const EMPTY = { id: '', name: '', vcenterId: '', kind: 'cluster', hostsText: '', username: '', password: '', sshPort: 22, agent: '', enabled: true, note: '' };
const failBody = (e) => (e?.body && typeof e.body === 'object' ? e.body : { ok: false, reason: e?.serverReason || e?.message || String(e) });

export default function HyperVAdmin() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);       // 모달 안 { ok, text }
  const [test, setTest] = useState(null);     // 접속 시험 결과
  const [busy, setBusy] = useState('');       // 'save' | 'test' | 'collect:<id>' | 'all' | 'del:<id>'
  const [note, setNote] = useState(null);     // 목록 위 { ok, text }

  const load = () => fetchJson('/admin/hyperv').then((r) => { setData(r); setError(null); }).catch((e) => setError(e));
  useEffect(() => { load(); }, []);

  if (error && !data) return <ErrorBox error={error} message={error?.message || String(error)} />;
  if (!data) return <Loading />;

  const devices = data.devices || [];
  const vcName = (id) => (data.vcenters || []).find((v) => v.id === id)?.name || id;
  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));
  const open = (d) => { setMsg(null); setTest(null); setForm(d ? { ...EMPTY, ...d, hostsText: (d.hosts || []).join('\n'), password: '' } : { ...EMPTY, vcenterId: data.vcenters?.[0]?.id || '' }); };
  const close = () => { setForm(null); setMsg(null); setTest(null); };
  const body = () => ({
    ...(form.id ? { id: form.id } : {}), name: form.name, vcenterId: form.vcenterId, kind: form.kind,
    hosts: form.hostsText, username: form.username, sshPort: Number(form.sshPort) || 22, agent: form.agent, enabled: form.enabled !== false, note: form.note,
    ...(form.password ? { password: form.password } : {}),
  });

  const save = async () => {
    setBusy('save'); setMsg(null);
    try {
      const r = await postJson('/admin/hyperv', body());
      if (!r.ok) { setMsg({ ok: false, text: r.reason || '저장하지 못했습니다.' }); return; }
      await load();
      const dropped = droppedSecretNote(r);
      // 저장 비밀번호가 폐기됐으면 창을 닫지 않는다 — 비밀번호를 다시 넣게
      if (dropped) { setForm((f) => ({ ...f, id: r.device.id, password: '' })); setMsg({ ok: false, text: dropped }); return; }
      close(); setNote({ ok: true, text: `‘${r.device.name}’ 저장했습니다 — 다음 수집 주기에 반영됩니다.` });
    } catch (e) { setMsg({ ok: false, text: failBody(e).reason }); } finally { setBusy(''); }
  };
  const runTest = async () => {
    setBusy('test'); setTest(null); setMsg(null);
    try { setTest(await postJson('/admin/hyperv/test', body(), { timeoutMs: 600_000 })); }
    catch (e) { setTest(failBody(e)); } finally { setBusy(''); }
  };
  const collect = async (d) => {
    setBusy(`collect:${d.id}`); setNote(null);
    try {
      const r = await postJson(`/admin/hyperv/${encodeURIComponent(d.id)}/collect`, {}, { timeoutMs: 600_000 });
      setNote({ ok: !!r.ok, text: r.ok ? `‘${d.name}’ 수집했습니다.` : (r.reason || '수집하지 못했습니다.') });
    } catch (e) { setNote({ ok: false, text: `‘${d.name}’ 수집 실패 — ${failBody(e).reason}` }); }
    finally { setBusy(''); load(); }
  };
  const collectAll = async () => {
    setBusy('all'); setNote(null);
    try { const r = await postJson('/admin/hyperv/collect-all', {}, { timeoutMs: 600_000 }); setNote({ ok: r.ok !== false, text: r.ok === false ? (r.reason || '수집하지 못했습니다.') : `수집을 마쳤습니다 — 성공 ${numText(r.collected)} · 실패 ${numText(r.failed)}${r.authStopped ? ` · 인증 실패로 건너뜀 ${r.authStopped}` : ''}` }); }
    catch (e) { setNote({ ok: false, text: `전체 수집 실패 — ${failBody(e).reason}` }); }
    finally { setBusy(''); load(); }
  };
  const remove = async (d) => {
    if (!window.confirm(`‘${d.name}’ 등록을 삭제합니다. 저장된 비밀번호도 함께 지워집니다. 계속할까요?`)) return;
    setBusy(`del:${d.id}`);
    try { await delJson(`/admin/hyperv/${encodeURIComponent(d.id)}`); setNote({ ok: true, text: `‘${d.name}’ 삭제했습니다.` }); }
    catch (e) { setNote({ ok: false, text: failBody(e).reason }); }
    finally { setBusy(''); load(); }
  };

  const intervalMin = data.poller?.intervalMs ? Math.round(data.poller.intervalMs / 60_000) : null;

  return (
    <div data-hv-admin="">
      <div className="flex between" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <div className="muted" style={{ fontSize: 12, lineHeight: 1.6, minWidth: 0, flex: '1 1 320px' }}>
          Windows Hyper-V 호스트를 법인(vCenter)별로 등록합니다. 포탈은 등록된 주소마다 SSH 로 들어가 PowerShell 로 <b>읽기만</b> 합니다
          {intervalMin ? ` — 수집 주기 ${intervalMin}분` : ''}. 호스트에는 OpenSSH 서버와 Hyper-V 관리 권한이 있는 계정이 필요합니다.
        </div>
        <div className="flex gap" style={{ flexWrap: 'wrap' }}>
          <button className="logout-btn" style={{ padding: '9px 14px' }} disabled={!!busy || devices.length === 0} onClick={collectAll}>{busy === 'all' ? '수집 중…' : '전체 지금 수집'}</button>
          <button className="login-btn" style={{ flex: 'none', padding: '9px 16px' }} onClick={() => open(null)}>+ Hyper-V 추가</button>
        </div>
      </div>

      {data.registryError && <div className="card" style={{ marginBottom: 12, padding: '10px 14px', borderColor: 'var(--red)', fontSize: 13 }}>등록부를 읽지 못했습니다 — {data.registryError}. 복구하기 전에는 저장할 수 없습니다.</div>}
      {note && <div className="card" style={{ marginBottom: 12, padding: '9px 14px', fontSize: 13, borderColor: note.ok ? 'var(--green)' : 'var(--red)' }}>{note.text}</div>}

      {/* 열은 8개로 — 종류 · 호스트 수는 이름 아래, 비밀번호 유무는 계정 아래 줄에 적는다.
          11열로 두면 1440px 에서 표가 100px 넘쳐 ‘작업’ 열이 가로 스크롤 뒤로 숨었다(Chromium 판독). */}
      <STable className="v3-table" minWidth={880}>
        <thead><tr><th>이름</th><th>법인</th><th>계정</th><th>수집</th><th>상태</th><th>VM</th><th>마지막 수집</th><th className="right" data-nosort="">작업</th></tr></thead>
        <tbody>
          {devices.length === 0 && <tr><td colSpan={8} className="center muted" style={{ padding: 28 }}>등록된 Hyper-V 가 없습니다. ‘+ Hyper-V 추가’ 로 등록하세요.</td></tr>}
          {devices.map((d) => {
            const st = hvState(d.status || { state: d.enabled === false ? 'disabled' : 'pending', agent: d.agent });
            const s = d.status?.summary || {};
            return (
              <tr key={d.id}>
                <td data-sort={d.name || ''} title={(d.hosts || []).join('\n')}>
                  <b>{d.name}</b>{d.status?.demo && <span className="badge gray" style={{ marginLeft: 6, fontSize: 10 }}>데모</span>}
                  <div className="muted" style={{ fontSize: 11 }}>{kindLabel(d.kind)} · 호스트 {(d.hosts || []).length}대</div>
                </td>
                <td>{vcName(d.vcenterId)}</td>
                <td data-sort={d.username || ''} className="muted">
                  {d.username || '—'}
                  {!d.hasPassword && <div><span className="badge amber" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>비밀번호 없음</span></div>}
                </td>
                <td className="muted">{d.agent ? `엣지 ${d.agent}` : '중앙 직접'}</td>
                <td data-sort={st.state} title={st.error || undefined}><span className={`badge ${st.tone}`} style={{ whiteSpace: 'nowrap' }}>{st.label}</span>{d.status?.authStopped && <span className="badge red" style={{ marginLeft: 4, fontSize: 10, whiteSpace: 'nowrap' }}>인증 실패 정지</span>}</td>
                <td data-sort={st.showMetrics ? (s.vms ?? '') : ''}>{st.showMetrics ? numText(s.vms) : '—'}</td>
                <td data-sort={d.status?.collectedAt ?? ''} className="muted">{agoShort(d.status?.collectedAt) || '—'}</td>
                <td className="right nowrap">
                  <button className="tab" disabled={!!busy || !!d.agent || d.enabled === false} title={d.agent ? '엣지가 수집하는 등록입니다 — 그 엣지의 다음 주기에 갱신됩니다' : '지금 한 번 수집'} onClick={() => collect(d)}>{busy === `collect:${d.id}` ? '수집 중…' : '지금 수집'}</button>
                  <button className="tab" disabled={busy === `del:${d.id}`} onClick={() => open(d)}>수정</button>
                  <button className="tab" style={{ color: 'var(--red)' }} disabled={!!busy} onClick={() => remove(d)}>삭제</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </STable>

      {form && (
        <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
          <EscClose onClose={close} />
          <div className="modal card">
            <div className="flex between" style={{ marginBottom: 12 }}>
              <b style={{ fontSize: 15 }}>{form.id ? `Hyper-V 수정 — ${form.name}` : '새 Hyper-V 등록'}</b>
              <button className="logout-btn" onClick={close}>닫기</button>
            </div>
            <div className="spec-grid">
              <label>표시 이름 *<input className="input" value={form.name} onChange={setF('name')} placeholder="HV-Seoul-Cluster" /></label>
              <label>소속 법인(vCenter) *
                <Select className="select" value={form.vcenterId} onChange={setF('vcenterId')}>
                  {(data.vcenters || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </Select>
              </label>
              <label>종류
                <Select sort={false} className="select" value={form.kind} onChange={setF('kind')}>
                  <option value="cluster">클러스터(노드 여러 대)</option>
                  <option value="standalone">독립 호스트(1대)</option>
                </Select>
              </label>
              <label>수집 주체
                <Select sort={false} className="select" value={form.agent || ''} onChange={setF('agent')}>
                  <option value="">중앙 직접</option>
                  {(data.agents || []).map((a) => <option key={a} value={a}>엣지 {a}</option>)}
                </Select>
              </label>
              <label style={{ gridColumn: '1 / -1' }}>호스트 주소 * <span className="muted">(한 줄에 하나 — IP 또는 호스트 이름{data.hostsMax ? ` · 최대 ${data.hostsMax}대` : ''}{form.kind === 'cluster' ? ' · 클러스터의 모든 노드를 적으세요' : ''})</span>
                <textarea className="input" rows={form.kind === 'cluster' ? 4 : 1} style={{ resize: 'vertical', fontFamily: 'inherit' }} value={form.hostsText} onChange={setF('hostsText')} placeholder={'10.20.30.11\n10.20.30.12'} />
              </label>
              <label>SSH 계정 *<input className="input" value={form.username} onChange={setF('username')} placeholder={'CORP\\svc-monitor'} autoComplete="off" /></label>
              <label>비밀번호 {form.id && <span className="muted">(비우면 유지)</span>}<input className="input" type="password" value={form.password} onChange={setF('password')} placeholder={form.id && form.hasPassword ? '••••••••' : ''} autoComplete="new-password" /></label>
              <label>SSH 포트<input className="input" type="number" value={form.sshPort} onChange={setF('sshPort')} /></label>
              <label>메모<input className="input" value={form.note || ''} onChange={setF('note')} /></label>
              <label className="flex gap" style={{ alignItems: 'center', fontSize: 13, flexDirection: 'row' }}>
                <input type="checkbox" checked={form.enabled !== false} onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))} /> 수집 사용
              </label>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 8, lineHeight: 1.6 }}>
              주소를 더하거나 계정 · 포트를 바꾸면 저장된 비밀번호를 이어 쓰지 않습니다(다시 입력). 호스트 키는 처음 접속할 때 기록하고, 바뀌면 설정 › 장비 신뢰에서 승인할 때까지 접속하지 않습니다.
            </div>

            {msg && <div style={{ marginTop: 12, padding: '9px 12px', borderRadius: 8, fontSize: 13, background: msg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)' }}><BoldText text={String(msg.text || '')} /></div>}
            {test && (
              <div data-hv-test="" style={{ marginTop: 12, padding: '9px 12px', borderRadius: 8, fontSize: 13, background: test.ok && !test.partial ? 'rgba(34,197,94,.12)' : test.ok ? 'rgba(245,158,11,.12)' : 'rgba(239,68,68,.12)' }}>
                <b>접속 시험 — {test.ok ? (test.partial ? '일부 성공' : '성공') : '실패'}</b> <span className="muted">{testSummary(test)}</span>
                {!(test.hosts || []).length && test.reason && <div style={{ marginTop: 4, overflowWrap: 'anywhere' }}>{test.reason}</div>}
                {(test.hosts || []).map((h) => (
                  <div key={h.address} style={{ marginTop: 4, overflowWrap: 'anywhere' }}>
                    {h.ok ? '✓' : '✕'} {h.address}{h.name ? ` (${h.name})` : ''} — {h.ok ? `VM ${numText(h.vmCount)}대` : h.error}
                    {h.hostKey && <span className="muted"> · 설정 › 장비 신뢰에서 호스트 키를 확인하세요</span>}
                  </div>
                ))}
                {(test.unlistedNodes || []).length > 0 && <div style={{ marginTop: 4, overflowWrap: 'anywhere' }}>클러스터에 이 목록에 없는 노드가 있습니다: {test.unlistedNodes.join(', ')}</div>}
              </div>
            )}

            <div className="flex gap" style={{ marginTop: 14, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
              <button className="logout-btn" style={{ padding: '9px 14px' }} disabled={!!busy} onClick={runTest} title="입력한 값으로 호스트마다 SSH 접속을 1회 시도합니다(저장하지 않습니다)">{busy === 'test' ? '시험 중…' : '접속 시험'}</button>
              <button className="login-btn" style={{ flex: 'none', padding: '9px 18px' }} disabled={!!busy} onClick={save}>{busy === 'save' ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
