import React, { useEffect, useState } from 'react';
import { openRemoteSession } from '../remote/sessions.js';
import { fetchJson, postJson, delJson, usePolling, downloadFile } from '../api.js';
import { requireChanged } from './changeResult.js';   // 112회차: delJson 은 409 · 400 을 던지지 않고 본문을 준다 — 거절(등록부 읽기 오류 · 사용 중)을 삭제 성공으로 읽지 않는다
import { downloadFailText } from './downloadFailText.js';
import { Loading, ErrorBox } from '../components/ui.jsx';
import { ProxyEditor, HealthDot } from './ProxySettings.jsx';
import { MAPPING_STATUS_LABEL, MAPPING_TEARDOWN_TITLE } from './proxyDeployCmdText.js';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';

const PROTOCOLS = [['ssh', 'SSH'], ['rdp', 'RDP']];
const STATUS_BADGE = { active: 'green', manual: 'amber', pending: 'gray', error: 'red', 'teardown-pending': 'amber' };

/** 특수기능 → 원격 접속: 매핑 생성 + SSH/RDP 브라우저 접속. (중계서버 구성은 설정 → 중계 서버) */
export default function RemoteAccess() {
  const [data, setData] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);
  const [form, setForm] = useState({ name: '', vcenterId: '', protocol: 'ssh', targetHost: '', targetPort: '', publicPort: '' });
  const [vmQuery, setVmQuery] = useState('');
  const [vmList, setVmList] = useState([]);
  const [vmSel, setVmSel] = useState(null);
  const [proxies, setProxies] = useState([]);
  const [editProxy, setEditProxy] = useState(null);
  const [health, setHealth] = useState({});
  const [proxiesErr, setProxiesErr] = useState(null); // v2.628 WEB2628-07: 목록 조회 실패를 '중계 서버 없음' 으로 보이지 않는다
  const { data: vcList } = usePolling('/vcenters', {}, 60_000);

  const testOne = async (id) => {
    setHealth((h) => ({ ...h, [id]: { state: 'testing' } }));
    const r = await postJson(`/remote/proxies/${id}/health`, {}).catch((e) => ({ ok: false, reason: e.message, method: 'error' }));
    setHealth((h) => ({ ...h, [id]: { state: r.method === 'manual' ? 'manual' : (r.ok ? 'ok' : 'fail'), reason: r.reason, ms: r.ms, method: r.method } }));
  };

  const load = async () => {
    try { setData(await fetchJson('/remote/mappings')); setError(null); }
    catch (e) { setError(e.message); }
    fetchJson('/remote/config').then(() => setIsAdmin(true)).catch(() => setIsAdmin(false)); // 403 for non-admin
    fetchJson('/remote/proxies/full')
      .then((p) => { setProxies(p.proxies || []); setProxiesErr(null); (p.proxies || []).forEach((x) => testOne(x.id)); })
      .catch((e) => { setProxiesErr(e?.message || String(e)); }); // 직전 목록은 그대로 둔다(0 개로 비우지 않는다)
  };
  useEffect(() => { load(); }, []);

  const saveProxy = async (p) => {
    const r = await postJson('/remote/proxies', p).catch((e) => ({ ok: false, reason: e.message }));
    if (r.ok) { setEditProxy(null); await load(); flash(true, '중계 서버를 저장했습니다.'); }
    return r;   // 보안 잔여 11-27 M1 후속: 실패 사유는 편집 창(ProxyEditor)이 창 안에 보인다 — 화면 위 배너는 모달에 가렸다
  };
  const removeProxy = async (p) => {
    if (!window.confirm(`중계 서버 '${p.name}'을(를) 삭제할까요?`)) return;
    // v2.611 WEB2611-08: 삭제 실패를 삼키지 않는다(목록이 그대로 남은 이유를 말한다).
    try { requireChanged(await delJson(`/remote/proxies/${p.id}`)); } catch (e) { flash(false, `중계 서버 삭제 실패: ${e?.message || e}`); }
    await load();
  };

  // v2.628 WEB2628-07: 데이터를 이미 갖고 있으면 일시 조회 실패로 화면 전체를 오류로 갈아치우지 않는다(배너로 말한다).
  if (error && !data) return <ErrorBox message={error} />;
  if (!data) return <Loading />;
  const flash = (ok, text) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 4500); };

  const addMapping = async () => {
    const r = await postJson('/remote/mappings', form).catch((e) => ({ ok: false, reason: e.message }));
    if (r.ok) { setForm({ name: '', vcenterId: '', protocol: 'ssh', targetHost: '', targetPort: '', publicPort: '' }); await load(); flash(true, `매핑 생성 — 상태: ${r.mapping.status}`); }
    else flash(false, r.reason);
  };
  const remove = async (m) => {
    if (!window.confirm(`'${m.name}' 매핑을 삭제할까요? (HAProxy 설정에서도 제거)`)) return;
    // 보안 잔여 11-27 M1: delJson 은 409(철거 보류)를 던지지 않고 본문을 준다 — 삭제 성공으로 읽지 않는다
    try { requireChanged(await delJson(`/remote/mappings/${m.id}`)); } catch (e) { flash(false, `매핑 삭제 실패: ${e?.message || e}`); }
    await load();
  };
  const reapply = async (m) => {
    const r = await postJson(`/remote/mappings/${m.id}/apply`, {}).catch((e) => ({ ok: false, reason: e.message }));
    await load(); flash(r.ok, r.ok ? 'HAProxy에 적용했습니다.' : r.reason);
  };
  const searchVms = async () => {
    const r = await fetchJson(`/remote/targets${vmQuery ? `?q=${encodeURIComponent(vmQuery)}` : ''}`).catch(() => ({ targets: [] }));
    setVmList(r.targets); setVmSel(null);
  };
  const pickVm = (id) => {
    const vm = vmList.find((v) => v.id === id) || null;
    setVmSel(vm);
    setForm((f) => ({
      ...f,
      targetHost: vm && vm.ips.length === 1 ? vm.ips[0] : '',
      vcenterId: f.vcenterId || (vm ? vm.vcenterId : ''),
      name: f.name || (vm ? `${f.protocol.toUpperCase()} ${vm.name}` : ''),
    }));
  };
  // v2.602(감사 WEB2602-01): downloadFile 이 res.ok 를 본다 — 실패(409·403·5xx)의 오류 JSON 을 파일로 저장하지 않고 사유를 화면에 말한다.
  const downloadRdp = async (m) => {
    try { await downloadFile(`/remote/rdp/${m.id}`, `${m.name}.rdp`); } catch (e) { flash(false, downloadFailText(e)); }
  };

  return (
    <>
      {msg && (
        <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 8, fontSize: 13,
          background: msg.ok ? 'rgba(34,197,94,.12)' : 'rgba(239,68,68,.12)', color: msg.ok ? '#4ade80' : '#f87171' }}>{msg.text}</div>
      )}

      {error && <div className="banner warn" style={{ marginBottom: 12 }}>매핑 목록 갱신 실패(직전 목록 표시 중): {String(error)}</div>}
      {isAdmin && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="flex between wrap" style={{ alignItems: 'center' }}>
            <b style={{ fontSize: 14 }}>대상 추가 (SSH/RDP)</b>
            <span className="muted" style={{ fontSize: 12 }}>중계 서버(HAProxy) 구성은 설정 → 중계 서버</span>
          </div>
          <div className="card" style={{ margin: '8px 0', padding: '10px 12px', background: 'rgba(255,255,255,.02)' }}>
            <div className="flex gap wrap" style={{ alignItems: 'flex-end' }}>
              <label style={{ flex: 1, minWidth: 200 }}>vCenter VM에서 선택 (이름/IP 검색)
                <input className="input" value={vmQuery} onChange={(e) => setVmQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && searchVms()} placeholder="vm 이름 또는 IP" />
              </label>
              <button className="logout-btn" style={{ padding: '9px 14px' }} onClick={searchVms}>검색</button>
            </div>
            {vmList.length > 0 && (
              <div className="flex gap wrap" style={{ marginTop: 8 }}>
                <label style={{ flex: 1, minWidth: 220 }}>VM ({vmList.length})
                  <Select className="select" value={vmSel?.id || ''} onChange={(e) => pickVm(e.target.value)}>
                    <option value="">— VM 선택 —</option>
                    {vmList.map((v) => <option key={v.id} value={v.id}>{v.name} · {v.ips.length} IP · {v.powerState === 'POWERED_ON' ? 'On' : 'Off'}</option>)}
                  </Select>
                </label>
                {vmSel && (
                  <label style={{ flex: 1, minWidth: 200 }}>IP 선택 ({vmSel.ips.length})
                    <Select className="select" value={form.targetHost} onChange={(e) => setForm({ ...form, targetHost: e.target.value })}>
                      <option value="">— IP 선택 —</option>
                      {vmSel.ips.map((ip) => <option key={ip} value={ip}>{ip}</option>)}
                    </Select>
                  </label>
                )}
              </div>
            )}
          </div>
          <div className="spec-grid" style={{ marginTop: 8 }}>
            <label>이름<input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="esxi-jump" /></label>
            <label>프로토콜
              <Select sort={false} className="select" value={form.protocol} onChange={(e) => setForm({ ...form, protocol: e.target.value })}>
                {PROTOCOLS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </label>
            <label>대상 호스트(IP)<input className="input" value={form.targetHost} onChange={(e) => setForm({ ...form, targetHost: e.target.value })} placeholder="VM 선택 또는 직접 입력" /></label>
            <label>대상 포트(보안상 22/3389 아닐 수 있음)<input className="input" type="number" value={form.targetPort} onChange={(e) => setForm({ ...form, targetPort: e.target.value })} placeholder={form.protocol === 'rdp' ? '3389' : '22'} /></label>
            <label>법인(vCenter, 선택)
              <Select className="select" value={form.vcenterId} onChange={(e) => setForm({ ...form, vcenterId: e.target.value })}>
                <option value="">— 선택 —</option>
                {(vcList || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </Select>
            </label>
            <label>공개 포트(비우면 자동)<input className="input" type="number" value={form.publicPort} onChange={(e) => setForm({ ...form, publicPort: e.target.value })} placeholder="자동" /></label>
          </div>
          <button className="login-btn" style={{ flex: 'none', padding: '8px 16px', marginTop: 10 }} disabled={!form.targetHost} onClick={addMapping}>추가 + HAProxy 적용</button>
        </div>
      )}

      {isAdmin && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="flex between wrap" style={{ alignItems: 'center', marginBottom: 6 }}>
            <b style={{ fontSize: 14 }}>중계 서버(프록시) 목록</b>
            <button className="login-btn" style={{ flex: 'none', padding: '7px 14px' }}
              onClick={() => setEditProxy({ name: '', proxyHost: '', publicPortBase: 20000, vcenterIds: [], dataplane: { enabled: false, url: '', basePath: '/v3', username: '', password: '' }, deploy: { enabled: false, host: '', port: 22, username: '', password: '', haproxyConfigPath: '/etc/haproxy/haproxy.cfg' }, guacd: { host: '', port: 4822 } })}>+ 중계 서버 추가</button>
          </div>
          <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>현재 설정된 중계 서버(HAProxy)입니다. 자세한 구성은 설정 → 중계 서버에서도 가능합니다.</div>
          <div className="table-wrap">
            <STable minWidth={820} wrap={false}>
              <thead><tr><th>상태</th><th>이름</th><th>프록시 주소</th><th>공개포트 시작</th><th>할당 vCenter</th><th>프로비저닝</th><th style={{ textAlign: 'right' }}>관리</th></tr></thead>
              <tbody>
                {proxiesErr && <tr data-pin><td colSpan={7} className="center" style={{ padding: 18, color: 'var(--red)' }}>중계 서버 목록을 불러오지 못했습니다: {proxiesErr}{proxies.length ? ' (직전 목록 표시 중)' : ''}</td></tr>}
                {!proxiesErr && proxies.length === 0 && <tr><td colSpan={7} className="center muted" style={{ padding: 18 }}>추가 중계 서버가 없습니다. (모두 기본 프록시 사용)</td></tr>}
                {proxies.map((p) => (
                  <tr key={p.id}>
                    <td><HealthDot h={health[p.id]} /></td>
                    <td><b>{p.name}</b></td>
                    <td>{p.proxyHost || '—'}</td>
                    <td>{p.publicPortBase}</td>
                    <td className="muted" style={{ fontSize: 12 }}>{(p.vcenterIds || []).join(', ') || '—'}</td>
                    <td>{p.dataplane?.enabled ? <span className="badge green">Data Plane</span> : p.deploy?.enabled ? <span className="badge green">SSH</span> : <span className="badge gray">수동</span>}{p.guacd?.host ? <span className="badge blue" style={{ marginLeft: 4 }}>guacd</span> : null}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => testOne(p.id)}>테스트</button>{' '}
                      <button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => setEditProxy(p)}>편집</button>{' '}
                      <button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => removeProxy(p)}>삭제</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </STable>
          </div>
        </div>
      )}

      <div className="section-title" style={{ marginTop: 0 }}>접속 대상</div>
      {data.registryReadError && <div className="error-box" style={{ marginBottom: 10 }}>{data.registryReadError}</div>}
      <div className="table-wrap">
        <STable minWidth={820} wrap={false}>
          <thead><tr><th>이름</th><th>프로토콜</th><th>대상</th><th>프록시</th><th>공개 포트</th><th>상태</th><th style={{ textAlign: 'right' }}>접속</th></tr></thead>
          <tbody>
            {data.mappings.length === 0 && <tr><td colSpan={7} className="center muted" style={{ padding: 26 }}>{data.registryReadError ? '설정 파일을 읽지 못해 목록을 알 수 없습니다.' : '등록된 대상이 없습니다.'}</td></tr>}
            {data.mappings.map((m) => (
              <tr key={m.id}>
                <td><b>{m.name}</b>{m.vcenterId && <span className="muted" style={{ fontSize: 11 }}> · {m.vcenterId}</span>}
                  {m.ephemeral && <span className="badge amber" style={{ marginLeft: 6, fontSize: 10 }} title="마지막 사용 후 1일 뒤 자동 삭제">임시</span>}
                  {m.owner && <span className="muted" style={{ fontSize: 10, marginLeft: 4 }}>{m.owner}</span>}
                </td>
                <td><span className="badge blue">{m.protocol.toUpperCase()}</span></td>
                <td>{m.targetHost}:{m.targetPort}</td>
                <td className="muted" style={{ fontSize: 12 }}>{m.proxyGone ? '중계 서버 삭제됨' : (m.proxyName || '기본')}</td>
                <td>{m.proxyGone ? '—' : (m.proxyHost ? `${m.proxyHost}:${m.publicPort}` : m.publicPort)}</td>
                <td><span className={`badge ${STATUS_BADGE[m.status] || 'gray'}`} title={m.status === 'teardown-pending' ? MAPPING_TEARDOWN_TITLE : undefined}>{MAPPING_STATUS_LABEL[m.status] || m.status}</span></td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {m.status === 'teardown-pending' ? <span className="muted" style={{ fontSize: 12 }} title={MAPPING_TEARDOWN_TITLE}>접속 불가(철거 대기)</span> : m.protocol === 'ssh'
                    ? <button className="login-btn" style={{ flex: 'none', padding: '6px 12px' }} onClick={() => openRemoteSession({ kind: 'ssh', mapping: m })}>SSH 터미널</button>
                    : (m.guacdConfigured
                        ? <><button className="login-btn" style={{ flex: 'none', padding: '6px 12px' }} onClick={() => openRemoteSession({ kind: 'rdp', mapping: m })}>웹 RDP</button>{' '}<button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => downloadRdp(m)}>.rdp</button></>
                        : <button className="login-btn" style={{ flex: 'none', padding: '6px 12px' }} onClick={() => downloadRdp(m)}>.rdp 다운로드</button>)}
                  {isAdmin && m.status === 'error' && <> {' '}<button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => reapply(m)}>재적용</button></>}
                  {' '}<button className="logout-btn" style={{ padding: '6px 10px' }} onClick={() => remove(m)}>삭제</button>
                </td>
              </tr>
            ))}
          </tbody>
        </STable>
      </div>

      <div className="muted" style={{ fontSize: 12, marginTop: 12, lineHeight: 1.7 }}>
        포탈이 프록시(HAProxy)에 <b>공개 포트 → 대상:포트</b> TCP 매핑을 만들고, 사용자는 <b>프록시주소:공개포트</b>로 접속합니다.
        SSH는 브라우저 내장 터미널, RDP는 .rdp 파일(또는 guacd 구성 시 웹 콘솔)로 연결됩니다.
      </div>

      {editProxy && <ProxyEditor initial={editProxy} onSave={saveProxy} onClose={() => setEditProxy(null)} />}
    </>
  );
}
