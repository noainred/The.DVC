/**
 * views/HyperVAdmin.jsx — 설정 › 인프라 등록 › Hyper-V 등록·관리(v3.133).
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
import React, { useEffect, useRef, useState } from 'react';
import { fetchJson, postJson, delJson } from '../api.js';
import { backdropClose } from '../components/backdropClose.js';   // 누름 · 뗌이 모두 배경일 때만 닫는다(창 안에서 끌다 밖에서 떼면 닫히던 것 — 95회차 규약)
import { Loading, ErrorBox } from '../components/ui.jsx';
import EscClose from '../components/EscClose.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import BoldText from '../components/boldText.jsx';
import { droppedSecretNote } from './droppedSecretText.js';
import { hvState, kindLabel, agoShort, numText, testSummary } from './hypervText.js';

const EMPTY = { id: '', name: '', vcenterId: '', kind: 'cluster', hostsText: '', username: '', password: '', sshPort: 22, agent: '', enabled: true, note: '' };
// 사유(reason) 없는 오류 본문(권한 403 의 { error } · 프록시 504 의 {})을 그대로 쓰면 화면에 빈 오류 · ‘undefined’ 가 나온다 — 사유를 항상 채운다.
const failBody = (e) => (e?.body && typeof e.body === 'object' && e.body.reason ? e.body : { ...(e?.body && typeof e.body === 'object' ? e.body : {}), ok: false, reason: e?.serverReason || e?.message || String(e) });

export default function HyperVAdmin() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);       // 모달 안 { ok, text }
  const [test, setTest] = useState(null);     // 접속 시험 결과
  // 진행 중인 일의 집합 — 'save' | 'test' | 'collect:<id>' | 'all' | 'del:<id>'. 잠금은 그 대상만(한 등록을 수집하는 동안 다른 등록 · 모달이 잠기지 않게).
  const [busySet, setBusySet] = useState(() => new Set());
  const busyOn = (k) => setBusySet((s) => new Set(s).add(k));
  const busyOff = (k) => setBusySet((s) => { const n = new Set(s); n.delete(k); return n; });
  const busy = (k) => busySet.has(k);
  // 모달 세대 — 열거나 닫을 때마다 오른다. 저장 · 접속 시험의 늦은 응답이 그 사이 연 **다른 등록의 모달**에 들어가지 않게 한다
  //   (폐기 안내 분기의 id 가 다른 폼에 들어가면 다음 저장이 엉뚱한 등록을 덮어쓴다 — 2026-12-25 점검).
  const gen = useRef(0);
  const [note, setNote] = useState(null);     // 목록 위 { ok, text }

  const load = () => fetchJson('/admin/hyperv').then((r) => { setData(r); setError(null); }).catch((e) => setError(e));
  useEffect(() => { load(); }, []);

  if (error && !data) return <ErrorBox error={error} message={error?.message || String(error)} />;
  if (!data) return <Loading />;

  const devices = data.devices || [];
  const vcName = (id) => (data.vcenters || []).find((v) => v.id === id)?.name || id;
  const setF = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));
  const open = (d) => { gen.current += 1; setMsg(null); setTest(null); setForm(d ? { ...EMPTY, ...d, hostsText: (d.hosts || []).join('\n'), password: '' } : { ...EMPTY, vcenterId: data.vcenters?.[0]?.id || '' }); };
  const close = () => { gen.current += 1; setForm(null); setMsg(null); setTest(null); };
  const body = () => ({
    ...(form.id ? { id: form.id } : {}), name: form.name, vcenterId: form.vcenterId, kind: form.kind,
    hosts: form.hostsText, username: form.username, sshPort: form.sshPort,   // 포트 검증은 서버가 한다(빈 값만 22 — 잘못된 값을 여기서 22 로 바꾸지 않는다)
    agent: form.agent, enabled: form.enabled !== false, note: form.note,
    ...(form.password ? { password: form.password } : {}),
  });

  const mkey = form?.id || 'new';   // 모달 잠금 키 — 접속 시험(최장 10분) 중에 닫고 다른 등록을 열어도 그 등록의 단추가 잠기지 않게
  const save = async () => {
    const my = gen.current; const mine = () => gen.current === my;
    const bk = `save:${mkey}`; busyOn(bk); setMsg(null);   // 잠금은 이 등록의 것(닫고 다른 등록을 열면 그 등록은 잠기지 않는다)
    try {
      const r = await postJson('/admin/hyperv', body());
      if (!r.ok) { if (mine()) setMsg({ ok: false, text: r.reason || '저장하지 못했습니다.' }); return; }
      await load();
      const dropped = droppedSecretNote(r);
      if (!mine()) { setNote({ ok: !dropped, text: dropped ? `‘${r.device.name}’ 저장했습니다 — 저장된 비밀번호는 이어 쓰지 않았습니다. 수정에서 비밀번호를 다시 넣으세요.` : `‘${r.device.name}’ 저장했습니다 — 다음 수집 주기에 반영됩니다.` }); return; }
      // 저장 비밀번호가 폐기됐으면 창을 닫지 않는다 — 비밀번호를 다시 넣게
      if (dropped) { setForm((f) => ({ ...f, id: r.device.id, password: '', hasPassword: false })); setMsg({ ok: false, text: dropped }); return; }
      close(); setNote({ ok: true, text: `‘${r.device.name}’ 저장했습니다 — 다음 수집 주기에 반영됩니다.` });
    } catch (e) { if (mine()) setMsg({ ok: false, text: failBody(e).reason }); else setNote({ ok: false, text: `저장 실패 — ${failBody(e).reason}` }); } finally { busyOff(bk); }
  };
  const runTest = async () => {
    const my = gen.current; const put = (r) => { if (gen.current === my) setTest(r); };   // 닫았거나 다른 등록을 연 뒤에 온 결과는 버린다
    const bk = `test:${mkey}`; busyOn(bk); setTest(null); setMsg(null);
    try { put(await postJson('/admin/hyperv/test', body(), { timeoutMs: 600_000 })); }
    catch (e) { put(failBody(e)); } finally { busyOff(bk); }
  };
  const collect = async (d) => {
    busyOn(`collect:${d.id}`); setNote(null);
    try {
      const r = await postJson(`/admin/hyperv/${encodeURIComponent(d.id)}/collect`, {}, { timeoutMs: 600_000 });
      setNote({ ok: !!r.ok && !r.partial, text: r.ok ? (r.partial ? `‘${d.name}’ — 호스트 일부만 읽었습니다(못 읽은 호스트의 VM 은 목록에 없습니다).` : `‘${d.name}’ 수집했습니다.`) : `‘${d.name}’ 수집 실패 — ${r.reason || '사유 없음'}` });
    } catch (e) { setNote({ ok: false, text: `‘${d.name}’ 수집 실패 — ${failBody(e).reason}` }); }
    finally { busyOff(`collect:${d.id}`); load(); }
  };
  const collectAll = async () => {
    busyOn('all'); setNote(null);
    try { const r = await postJson('/admin/hyperv/collect-all', {}, { timeoutMs: 600_000 }); setNote({ ok: r.ok !== false, text: r.ok === false ? (r.reason || '수집하지 못했습니다.') : `수집을 마쳤습니다 — 성공 ${numText(r.collected)} · 실패 ${numText(r.failed)}${r.authStopped ? ` · 인증 실패로 건너뜀 ${r.authStopped}` : ''}` }); }
    catch (e) { setNote({ ok: false, text: `전체 수집 실패 — ${failBody(e).reason}` }); }
    finally { busyOff('all'); load(); }
  };
  const remove = async (d) => {
    if (!window.confirm(`‘${d.name}’ 등록을 삭제합니다. 저장된 비밀번호도 함께 지워집니다. 계속할까요?`)) return;
    busyOn(`del:${d.id}`);
    // 응답을 버리지 않는다 — 200 인데 ok:false 로 거절한 삭제를 ‘삭제했습니다’ 로 말하지 않는다(audit2727e E-01 유형)
    try { const r = await delJson(`/admin/hyperv/${encodeURIComponent(d.id)}`); setNote(r?.ok === false ? { ok: false, text: r.reason || '삭제하지 못했습니다.' } : { ok: true, text: `‘${d.name}’ 삭제했습니다.` }); }
    catch (e) { setNote({ ok: false, text: `‘${d.name}’ 삭제 실패 — ${failBody(e).reason}` }); }
    finally { busyOff(`del:${d.id}`); load(); }
  };

  const collecting = [...busySet].some((k) => k.startsWith('collect:'));   // 한 등록이라도 수집 중이면 '전체 수집' 은 잠근다(서버도 같은 등록의 동시 수집을 거절한다)
  const rowBusy = (d) => busy('all') || busy(`collect:${d.id}`) || busy(`del:${d.id}`);
  const modalBusy = busy(`save:${mkey}`) || busy(`test:${mkey}`);
  // 저장된 법인 · 엣지가 지금 선택지에 없을 수 있다(vCenter 등록 해제 · 엣지 이름 변경) — 선택지에 없으면 화면은 첫 항목을 보이는데 저장 값은 그대로라 서로 달라진다. 그 값을 선택지로 더한다.
  const vcMissing = form && form.vcenterId && !(data.vcenters || []).some((v) => v.id === form.vcenterId);
  const agentMissing = form && form.agent && !(data.agents || []).includes(form.agent);
  const intervalMin = data.poller?.intervalMs ? Math.round(data.poller.intervalMs / 60_000) : null;

  return (
    <div data-hv-admin="">
      <div className="flex between" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}>
        <div className="muted" style={{ fontSize: 12, lineHeight: 1.6, minWidth: 0, flex: '1 1 320px' }}>
          포탈은 등록된 주소마다 SSH 로 들어가 PowerShell 로 <b>읽기만</b> 합니다
          {intervalMin ? ` — 수집 주기 ${intervalMin}분` : ''}. 호스트에는 OpenSSH 서버와 Hyper-V 관리 권한이 있는 계정이 필요합니다.
        </div>
        <div className="flex gap" style={{ flexWrap: 'wrap' }}>
          <button className="logout-btn" style={{ padding: '9px 14px' }} disabled={busy('all') || collecting || devices.length === 0} onClick={collectAll}>{busy('all') ? '수집 중…' : '전체 지금 수집'}</button>
          <button className="login-btn" style={{ flex: 'none', padding: '9px 16px' }} onClick={() => open(null)}>+ Hyper-V 추가</button>
        </div>
      </div>

      {data.registryError && <div className="card" style={{ marginBottom: 12, padding: '10px 14px', borderColor: 'var(--red)', fontSize: 13 }}>등록부를 읽지 못했습니다 — {data.registryError}. {data.registryLocked ? '파일을 읽을 수 있게 될 때까지 저장을 잠갔습니다(원본은 그대로 있습니다).' : '손상본은 따로 보존해 두었습니다 — 지금 저장하면 새 목록으로 시작합니다 — 새로 만든 등록은 id 가 달라 서비스 인벤토리에 넣어 둔 Hyper-V VM 의 자리가 이어지지 않습니다(이으려면 저장하기 전에 서버에서 보존본을 복구하세요).'}</div>}
      {note && <div className="card" style={{ marginBottom: 12, padding: '9px 14px', fontSize: 13, borderColor: note.ok ? 'var(--green)' : 'var(--red)' }}>{note.text}</div>}

      {/* 열은 6개로 — 종류 · 호스트 수는 이름 아래, 수집 주체는 법인 아래, 비밀번호 유무는 계정 아래, 마지막 수집은 상태 아래 줄에 적는다.
          설정 화면은 왼쪽 내비 때문에 본문이 약 900px 이다 — 8열(880px + 버튼)이면 995px 로 넘쳐 ‘수정 · 삭제’ 가 가로 스크롤 뒤로 숨었다(Chromium 1440 판독). */}
      <STable className="v3-table" minWidth={720}>
        <thead><tr><th>이름</th><th>법인</th><th>계정</th><th>상태</th><th>VM</th><th className="right" data-nosort="">작업</th></tr></thead>
        <tbody>
          {devices.length === 0 && !data.registryError && <tr><td colSpan={6} className="center muted" style={{ padding: 28 }}>등록된 Hyper-V 가 없습니다. ‘+ Hyper-V 추가’ 로 등록하세요.</td></tr>}
          {devices.map((d) => {
            const st = hvState(d.status || { state: d.enabled === false ? 'disabled' : 'pending', agent: d.agent });
            const s = d.status?.summary || {};
            return (
              <tr key={d.id}>
                <td data-sort={d.name || ''} title={(d.hosts || []).join('\n')}>
                  <b>{d.name}</b>{d.status?.demo && <span className="badge gray" style={{ marginLeft: 6, fontSize: 10 }}>데모</span>}
                  <div className="muted" style={{ fontSize: 11 }}>{kindLabel(d.kind)} · 호스트 {(d.hosts || []).length}대</div>
                </td>
                <td data-sort={vcName(d.vcenterId)}>{vcName(d.vcenterId)}<div className="muted" style={{ fontSize: 11 }}>{d.agent ? `엣지 ${d.agent}` : '중앙 직접'}</div></td>
                <td data-sort={d.username || ''} className="muted">
                  {d.username || '—'}
                  {!d.hasPassword && <div><span className="badge amber" style={{ fontSize: 10, whiteSpace: 'nowrap' }}>비밀번호 없음</span></div>}
                </td>
                <td data-sort={st.state} title={st.error || undefined}><span className={`badge ${st.tone}`} style={{ whiteSpace: 'nowrap' }}>{st.label}</span>{d.status?.authStopped && <span className="badge red" style={{ marginLeft: 4, fontSize: 10, whiteSpace: 'nowrap' }}>인증 실패 정지</span>}<div className="muted" style={{ fontSize: 11 }}>{agoShort(d.status?.collectedAt) || '—'}</div></td>
                <td data-sort={st.showMetrics ? (s.vms ?? '') : ''}>{st.showMetrics ? numText(s.vms) : '—'}</td>
                <td className="right nowrap">
                  <button className="tab" disabled={rowBusy(d) || !!d.agent || d.enabled === false} title={d.agent ? '엣지가 수집하는 등록입니다 — 그 엣지의 다음 주기에 갱신됩니다' : '지금 한 번 수집'} onClick={() => collect(d)}>{busy(`collect:${d.id}`) ? '수집 중…' : '지금 수집'}</button>
                  <button className="tab" disabled={busy(`del:${d.id}`)} onClick={() => open(d)}>수정</button>
                  <button className="tab" style={{ color: 'var(--red)' }} disabled={rowBusy(d)} onClick={() => remove(d)}>삭제</button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </STable>

      {form && (
        <div className="modal-overlay" {...backdropClose(close, { disabled: modalBusy })}>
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
                  {vcMissing && <option value={form.vcenterId}>{form.vcenterId} (목록에 없음)</option>}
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
                  {agentMissing && <option value={form.agent}>엣지 {form.agent} (목록에 없음)</option>}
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
                {/* ms 가 없는 응답 = 시험을 돌리지 않은 거절(엣지에 맡긴 등록 409 · 입력 오류 400 · 권한) — ‘실패’ 라고 하지 않는다 */}
                <b>접속 시험 — {test.ms == null && !test.ok ? '하지 못했습니다' : test.ok ? (test.partial ? '일부 성공' : '성공') : '실패'}</b> <span className="muted" style={{ overflowWrap: 'anywhere' }}>{testSummary(test)}</span>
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
              <button className="logout-btn" style={{ padding: '9px 14px' }} disabled={modalBusy} onClick={runTest} title="입력한 값으로 호스트마다 SSH 접속을 1회 시도합니다(저장하지 않습니다)">{busy(`test:${mkey}`) ? '시험 중…' : '접속 시험'}</button>
              <button className="login-btn" style={{ flex: 'none', padding: '9px 18px' }} disabled={modalBusy || !!data.registryLocked} onClick={save}>{busy(`save:${mkey}`) ? '저장 중…' : '저장'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
