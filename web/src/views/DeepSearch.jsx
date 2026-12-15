import React, { useState } from 'react';
import { postJson, usePolling } from '../api.js';
import { VmLink, Loading } from '../components/ui.jsx';
import { STable } from '../components/STable.jsx';
import Select from '../components/Select.jsx';
import { probeErrorView } from './deepSearchProbeText.js'; // 13회차: 계정 판정 사유 줄을 VM 오류 뒤에 가리지 않는다

const GPU_MODE = [['', '전체'], ['any', 'GPU 있음'], ['passthrough', '패스쓰루'], ['vgpu', 'vGPU'], ['none', 'GPU 없음']];

// 모듈 스코프에 둔다 — 컴포넌트 내부에서 정의하면 매 렌더마다 새 타입이 되어 input이
// 언마운트/재마운트되고 한 글자마다 포커스를 잃는다.
function Field({ f, setF, k, ph, w = 130 }) {
  return <input className="input" placeholder={ph} style={{ width: w }} value={f[k]} onChange={(e) => setF((prev) => ({ ...prev, [k]: e.target.value }))} />;
}

// 결과 테이블도 모듈 스코프(렌더 내부 정의 시 상위 리렌더마다 subtree가 remount되어 열린 모달·스크롤 소실).
function VmTable({ list, evidence }) {
  return (
    <div className="table-wrap" style={{ maxHeight: '46vh' }}>
      <STable><thead><tr><th>VM</th><th>vCenter</th><th>호스트</th><th>Guest OS</th><th>IP</th><th>게이트웨이</th><th>GPU</th><th>전원</th>{evidence && <th>증거</th>}</tr></thead>
        <tbody>{(list || []).map((v) => (
          <tr key={v.id}>
            <td><VmLink name={v.name} vcenterId={v.vcenterId} ip={v.ipAddress} /></td>
            <td className="muted" style={{ fontSize: 12 }}>{v.vcenterId}</td>
            <td className="muted" style={{ fontSize: 12 }}>{v.host}</td>
            <td className="muted" style={{ fontSize: 12 }}>{v.guestOS}</td>
            <td style={{ fontSize: 12 }}>{(v.ipAddresses || []).slice(0, 2).join(', ')}</td>
            <td style={{ fontSize: 12 }}>{(v.gateways || []).join(', ') || '—'}</td>
            <td>{v.gpu ? <span className="badge amber">{v.gpu.type}</span> : <span className="muted">—</span>}</td>
            <td>{v.powerState === 'POWERED_ON' ? <span className="badge green">On</span> : <span className="badge gray">Off</span>}</td>
            {evidence && <td style={{ fontSize: 11, maxWidth: 280 }}><span className="muted">{v.evidence}</span></td>}
          </tr>
        ))}</tbody></STable>
    </div>
  );
}

export default function DeepSearch() {
  const { data: vcs } = usePolling('/vcenters', {}, 60_000);
  const [scope, setScope] = useState(new Set()); // 빈 set = 전체
  const [f, setF] = useState({ q: '', gateway: '', ip: '', subnet: '', guestOS: '', powerState: '', toolsStatus: '', gpuMode: '', cluster: '', host: '', vcpuMin: '', ramMinGB: '', diskMinGB: '', cpuUsageMin: '', hasSnapshot: false, notes: '', includeScan: false });
  const [items, setItems] = useState(null);
  const [scanItems, setScanItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  // 게스트 탐침
  const [probeType, setProbeType] = useState('gpuDriver');
  const [pattern, setPattern] = useState('');
  const [guest, setGuest] = useState({ user: '', pass: '', maxVms: 100 });
  const [probe, setProbe] = useState(null);
  const [probeBusy, setProbeBusy] = useState(false);

  const toggleVc = (id) => setScope((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const body = () => ({ vcenterIds: [...scope], filters: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== false)) });

  const [searchErr, setSearchErr] = useState(null);
  const search = async () => {
    setBusy(true); setProbe(null); setSearchErr(null);
    try { const r = await postJson('/tools/deep-search', body()); setItems(r.items || []); setTotal(r.total || 0); setScanItems(r.scanItems || []); }
    catch (e) { setItems([]); setTotal(0); setScanItems([]); setSearchErr(e.message); } // 실패를 무음 처리하면 이전 total이 남아 '결과 0건'으로 오인
    finally { setBusy(false); }
  };
  const runProbe = async () => {
    setProbeBusy(true); setProbe(null);
    try { const r = await postJson('/admin/deep-search/probe', { ...body(), probe: { type: probeType, pattern }, guestUser: guest.user, guestPass: guest.pass, maxVms: Number(guest.maxVms) || 100 }); setProbe(r); } catch (e) { setProbe({ error: e.message }); } finally { setProbeBusy(false); }
  };

  const rows = probe?.matched || items;

  return (
    <div>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>다조건으로 VM을 검색합니다. 범위는 전체/특정/복수 vCenter. 게이트웨이·서브넷·OS·전원·GPU 등은 즉시 검색, GPU 드라이버·프로세스는 게스트 탐침(관리자). ‘IP 스캔 결과 포함’을 켜면 vCenter가 모르는 IP(물리서버·네트워크장비 등)도 함께 찾습니다.</p>

      {/* 범위 */}
      <div className="card" style={{ padding: 12, marginBottom: 10 }}>
        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>범위 ({scope.size === 0 ? '전체 vCenter' : `${scope.size}개 선택`})</div>
        <div className="flex gap wrap">
          <button className={scope.size === 0 ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '5px 12px' }} onClick={() => setScope(new Set())}>전체</button>
          {(vcs || []).map((v) => <button key={v.id} className={scope.has(v.id) ? 'login-btn' : 'tab'} style={{ flex: 'none', padding: '5px 12px' }} onClick={() => toggleVc(v.id)}>{v.name}</button>)}
        </div>
      </div>

      {/* 조건 */}
      <div className="card" style={{ padding: 14, marginBottom: 10 }}>
        <div className="flex gap wrap" style={{ alignItems: 'center', gap: 10 }}>
          <Field f={f} setF={setF} k="q" ph="이름/IP/OS/호스트" w={170} />
          <Field f={f} setF={setF} k="gateway" ph="게이트웨이 (예 192.168.10.1)" w={190} />
          <Field f={f} setF={setF} k="ip" ph="IP 시작" w={120} />
          <Field f={f} setF={setF} k="subnet" ph="서브넷 CIDR (10.0.0.0/8)" w={170} />
          <Field f={f} setF={setF} k="guestOS" ph="Guest OS 포함" w={130} />
          <Select sort={false} className="select" value={f.powerState} onChange={(e) => setF({ ...f, powerState: e.target.value })}><option value="">전원 전체</option><option value="POWERED_ON">On</option><option value="POWERED_OFF">Off</option></Select>
          <Select sort={false} className="select" value={f.toolsStatus} onChange={(e) => setF({ ...f, toolsStatus: e.target.value })}><option value="">Tools 전체</option><option value="RUNNING">가동</option><option value="NOT_RUNNING">미실행</option></Select>
          <Select sort={false} className="select" value={f.gpuMode} onChange={(e) => setF({ ...f, gpuMode: e.target.value })}>{GPU_MODE.map(([v, l]) => <option key={v} value={v}>{`GPU: ${l}`}</option>)}</Select>
        </div>
        <div className="flex gap wrap" style={{ alignItems: 'center', gap: 10, marginTop: 10 }}>
          <Field f={f} setF={setF} k="cluster" ph="클러스터" w={120} />
          <Field f={f} setF={setF} k="host" ph="호스트" w={120} />
          <span className="muted">vCPU≥</span><Field f={f} setF={setF} k="vcpuMin" ph="" w={56} />
          <span className="muted">RAM≥GB</span><Field f={f} setF={setF} k="ramMinGB" ph="" w={56} />
          <span className="muted">디스크≥GB</span><Field f={f} setF={setF} k="diskMinGB" ph="" w={64} />
          <span className="muted">CPU사용%≥</span><Field f={f} setF={setF} k="cpuUsageMin" ph="" w={56} />
          <label className="flex gap" style={{ alignItems: 'center', fontSize: 13, cursor: 'pointer' }}><input type="checkbox" checked={f.hasSnapshot} onChange={(e) => setF({ ...f, hasSnapshot: e.target.checked })} /> 스냅샷 있음</label>
          <label className="flex gap" style={{ alignItems: 'center', fontSize: 13, cursor: 'pointer' }} title="vCenter가 모르는 IP도 IP 스캔 결과에서 함께 검색(IP/서브넷/검색어 조건 필요)"><input type="checkbox" checked={f.includeScan} onChange={(e) => setF({ ...f, includeScan: e.target.checked })} /> IP 스캔 결과 포함</label>
          <button className="login-btn" style={{ padding: '8px 18px' }} disabled={busy} onClick={search}>{busy ? '검색 중…' : '🔍 검색'}</button>
        </div>
      </div>

      {/* 게스트 탐침 */}
      <div className="card" style={{ padding: 14, marginBottom: 10 }}>
        <div className="flex gap wrap" style={{ alignItems: 'center', gap: 10 }}>
          <span className="muted"><b>게스트 탐침</b></span>
          <Select sort={false} className="select" value={probeType} onChange={(e) => setProbeType(e.target.value)}><option value="gpuDriver">GPU 드라이버 설치</option><option value="process">프로세스 실행</option></Select>
          {probeType === 'process' && <input className="input" placeholder="프로세스명/패턴 (예 nginx)" style={{ width: 200 }} value={pattern} onChange={(e) => setPattern(e.target.value)} />}
          <input className="input" placeholder="게스트 계정(선택)" style={{ width: 130 }} value={guest.user} onChange={(e) => setGuest({ ...guest, user: e.target.value })} />
          <input className="input" type="password" placeholder="비번(선택)" style={{ width: 120 }} value={guest.pass} onChange={(e) => setGuest({ ...guest, pass: e.target.value })} />
          <span className="muted">최대</span><input className="input" type="number" style={{ width: 64 }} value={guest.maxVms} onChange={(e) => setGuest({ ...guest, maxVms: e.target.value })} /><span className="muted">대</span>
          <button className="logout-btn" style={{ padding: '8px 16px' }} disabled={probeBusy} onClick={runProbe}>{probeBusy ? '탐침 중…' : '게스트 탐침 실행'}</button>
        </div>
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>※ 위 조건으로 1차 필터된 VM(가동+Tools) 중에서 게스트 OS에 명령을 실행해 확인합니다. 게스트 계정 비우면 GPU 게스트 설정의 계정 사용.</div>
      </div>

      {probe && (probe.error ? <div className="badge red">{probe.error}</div> : (
        <div className="card" style={{ padding: 14, marginBottom: 10 }}>
          <div className="section-title" style={{ marginTop: 0, fontSize: 15 }}>게스트 탐침 결과 — 일치 {probe.matched.length} / 검사 {probe.checked} (후보 {probe.candidates})</div>
          {probe.matched.length > 0 && <VmTable list={probe.matched} evidence />}
          {/* 13회차: 계정 판정 · 로그인 실패 · vCLS 제외 같은 사유 줄(서버가 맨 뒤에 붙임)을 VM 오류 뒤에 가리지 않는다 — 건너뛴 대상을 조용히 빼지 않게 */}
          {(() => {
            const ev = probeErrorView(probe.errors);
            return (
              <>
                {ev.reasons.map((t, i) => <div key={i} style={{ fontSize: 12, marginTop: 6, color: 'var(--amber)', lineHeight: 1.6 }}>{t}</div>)}
                {ev.reasonsMore > 0 && <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>사유 {ev.reasonsMore}줄 더 있음</div>}
                {ev.vmCount > 0 && <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>VM 오류 {ev.vmCount}건: {ev.vmSample.join(' · ')}{ev.vmCount > ev.vmSample.length ? ' …' : ''}</div>}
              </>
            );
          })()}
        </div>
      ))}

      {!probe && items != null && (
        <div className="card" style={{ padding: 14 }}>
          <div className="section-title" style={{ marginTop: 0, fontSize: 15 }}>검색 결과 — {total.toLocaleString()}대{total > 2000 ? ' (상위 2000 표시)' : ''}</div>
          {searchErr && <div className="badge red" style={{ marginBottom: 8 }}>검색 실패: {searchErr}</div>}
          {busy ? <Loading /> : items.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>{searchErr ? '오류로 결과를 가져오지 못했습니다. 다시 시도하세요.' : '조건에 맞는 VM이 없습니다.'}</div> : <VmTable list={items} />}
        </div>
      )}

      {/* IP 스캔으로 발견된(=vCenter가 모르는) 항목 — '포함' 옵션 켜고 IP/서브넷/검색어로 검색 시 */}
      {!probe && f.includeScan && items != null && !busy && (
        <div className="card" style={{ padding: 14, marginTop: 10 }}>
          <div className="section-title" style={{ marginTop: 0, fontSize: 15 }}>IP 스캔 발견 항목 — {scanItems.length.toLocaleString()}건 <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>(vCenter가 모르는 IP · 물리서버/네트워크장비 등)</span></div>
          {scanItems.length === 0 ? (
            <div className="muted" style={{ fontSize: 12 }}>스캔 결과에서 일치하는 IP가 없습니다. (IP/서브넷/검색어 조건이 있어야 하며, IP 스캔이 실행돼 결과가 있어야 합니다)</div>
          ) : (
            <STable minWidth={720} className="data-table" style={{ width: '100%', fontSize: 12.5 }} limit={500}>
              <thead><tr>
                <th style={{ textAlign: 'left' }}>IP</th><th style={{ textAlign: 'left' }}>호스트명</th>
                <th style={{ textAlign: 'left' }}>열린 포트</th><th style={{ textAlign: 'left' }}>서비스</th>
                <th style={{ textAlign: 'left' }}>최초 발견</th><th style={{ textAlign: 'left' }}>최근</th>
              </tr></thead>
              <tbody>{scanItems.map((s) => (
                <tr key={s.ip}>
                  <td><b>{s.ip}</b></td>
                  <td className="muted">{s.hostname || '—'}</td>
                  <td className="muted">{(s.openPorts || []).join(', ') || '—'}</td>
                  <td className="muted">{(s.services || []).join(', ') || '—'}</td>
                  <td className="muted">{s.firstSeen ? new Date(s.firstSeen).toLocaleString() : '—'}</td>
                  <td className="muted">{s.lastSeen ? new Date(s.lastSeen).toLocaleString() : '—'}</td>
                </tr>
              ))}</tbody>
            </STable>
          )}
          {/* v2.575: 조용한 상한 금지 — 뺀 개수를 밝힌다. */}
          {scanItems.length > 500 && (
            <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>전체 {scanItems.length.toLocaleString()}건 중 <b>500건만</b> 표시합니다(열을 눌러 정렬하면 전체를 정렬한 상위 500건입니다).</div>
          )}
        </div>
      )}
    </div>
  );
}
