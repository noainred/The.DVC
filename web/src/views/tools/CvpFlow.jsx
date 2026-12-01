import React, { useEffect, useRef, useState } from 'react';
import BoldText from '../../components/boldText.jsx';
import { fetchJson } from '../../api.js';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import Select from '../../components/Select.jsx';
import { copyText } from '../../util/copyText.js';
import { NOTE, MONO, ROW, GRID1, Pill, Seg, Tiles } from './CvpNetParts.jsx';
import {
  FLOW_RANGES, FLOW_DIMS, FLOW_NOTE, TONE, bytesText, shareText, countText, svcText, endText, endSub, rangeNote, flowTiles,
  sockText, PROTO_LABEL, exporterBadges,
} from './cvpFlowText.js';
import { timeText } from './cvpCfgText.js';
import { agoText } from './relTime.js';

/**
 * CVP › 흐름 분석(⑪ v3.62) — 누가 대역폭을 쓰나(sFlow · IPFIX 표본 추정). 판정 · 합산은 서버(cvp/flow) 하나.
 * 무거운 조회 — 마운트 1회 + 범위 · 차원 · 노드를 바꿀 때 · 새로고침(폴링 없음). 늦게 온 이전 응답은 버린다.
 * 아래 '수신 점검' 은 보낸 장비 · 수신기 상태 · 장비 한 대에 넣을 EOS 설정 문구(네트워크 담당자가 CVP 에서 넣는다 — 포탈은 넣지 않는다).
 */
export default function CvpFlowView({ devices = [], isAdmin = false }) {
  const [range, setRange] = useState('24h');
  const [dim, setDim] = useState('conv');
  const [agent, setAgent] = useState('*');
  const [r, setR] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setBusy(true); setErr(null);
    fetchJson('/tools/cvp/flow', { range, dim, ...(agent === '*' ? {} : { agent }) }, undefined, { retries: 0 })
      .then((x) => { if (my === seq.current) setR(x); })
      .catch((e) => { if (my === seq.current) { setErr(e); setR(null); } })
      .finally(() => { if (my === seq.current) setBusy(false); });
  }, [range, dim, agent, tick]);
  const nodes = Array.isArray(r?.nodes) ? r.nodes : [];
  const note = rangeNote(r);
  return (
    <div style={GRID1}>
      <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={ROW}>
          <b style={{ fontSize: 15 }}>흐름 분석</b>
          {r && <Pill color={r.enabled ? TONE.green : TONE.dim}>{r.enabled ? '수신 켜짐' : '이 노드 수신 꺼짐'}</Pill>}
          {r?.addressHidden && <Pill color={TONE.dim} title="관리자가 아니면 이름으로 잇지 못한 주소를 가립니다">주소 가림</Pill>}
          <span style={{ flex: 1 }} />
          {nodes.length > 1 && (
            <Select className="input" value={agent} onChange={(e) => setAgent(e.target.value)} aria-label="법인(받은 노드)" style={{ maxWidth: 260 }}>
              <option value="*">모든 법인</option>
              {nodes.map((n) => <option key={`n|${n.agent}`} value={n.agent}>{n.label || n.agent || '중앙 직접'}</option>)}
            </Select>
          )}
          <button type="button" className="btn" onClick={() => setTick((x) => x + 1)} disabled={busy}>{busy ? '읽는 중…' : '새로고침'}</button>
        </div>
        <div style={ROW}>
          <Seg items={FLOW_RANGES} value={range} onChange={setRange} label="범위" />
          <Seg items={FLOW_DIMS} value={dim} onChange={setDim} label="무엇으로 묶을까" />
        </div>
        <div style={NOTE}><BoldText text={FLOW_NOTE} /></div>
      </div>
      {err && <ErrorBox error={err} />}
      {busy && !r && <Loading />}
      {r && (<>
        <Tiles tiles={flowTiles(r)} />
        <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={ROW}><b>추이</b><span style={NOTE}>구간마다 합계(추정) · 노란 막대 = 일부만 받은 구간</span></div>
          <FlowBars series={r.series || []} />
          {note && <div style={NOTE}>{note}</div>}
        </div>
        <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={ROW}><b>{(FLOW_DIMS.find((d) => d[0] === r.dim) || [])[1] || ''} 상위 {r.rows?.length ?? 0}</b><span style={NOTE}>몫 = 이 범위 합계(표본 비율로 보정한 값) 대비</span></div>
          {!(r.rows || []).length ? (
            <div className="banner">{r.total?.buckets ? '이 범위에 순위에 넣을 흐름이 없습니다(표본 비율을 모르는 값 · 해석하지 못한 표본만 있을 수 있습니다).' : '이 범위에 받은 흐름 요약이 없습니다 — 수신이 꺼져 있거나, 스위치가 아직 보내지 않았거나, 기록 시작 전입니다(아래 수신 점검).'}</div>
          ) : <FlowTable dim={r.dim} rows={r.rows} />}
        </div>
      </>)}
      <FlowStatus devices={devices} isAdmin={isAdmin} />
    </div>
  );
}

/** 구간 합계 막대(가로 넘치지 않게 viewBox 로 늘린다). */
function FlowBars({ series }) {
  const pts = Array.isArray(series) ? series : [];
  if (pts.length < 2) return <div style={NOTE}>— (구간이 둘 이상 있어야 그립니다)</div>;
  const w = 720; const h = 90;
  const max = Math.max(1, ...pts.map((p) => p.bytes || 0));
  const bw = w / pts.length;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label="구간 합계 추이" style={{ width: '100%', height: 90, display: 'block' }}>
      {pts.map((p, i) => {
        const bh = Math.max(1, ((p.bytes || 0) / max) * (h - 4));
        return <rect key={p.ts} x={i * bw + 0.5} y={h - bh} width={Math.max(0.5, bw - 1)} height={bh} fill={p.partial ? '#f59e0b' : '#60a5fa'}><title>{`${timeText(p.ts)} · ${bytesText(p.bytes)}${p.partial ? ' · 일부만' : ''}`}</title></rect>;
      })}
    </svg>
  );
}

function FlowTable({ dim, rows }) {
  if (dim === 'conv') {
    return (
      <STable className="v3-table" minWidth={880}>
        <thead><tr><th>보내는 쪽</th><th>받는 쪽</th><th>응용</th><th>양(추정)</th><th>몫</th><th>패킷(추정)</th></tr></thead>
        <tbody>
          {rows.map((x, i) => (
            <tr key={`c${i}`}>
              <td style={{ whiteSpace: 'normal' }}><End e={x.src} /></td>
              <td style={{ whiteSpace: 'normal' }}><End e={x.dst} /></td>
              <td data-sort={`${x.proto}|${x.svc}`}>{svcText(x.proto, x.svc)}</td>
              <td data-sort={x.bytes} style={MONO}>{bytesText(x.bytes)}</td>
              <td data-sort={x.share ?? ''} style={MONO}>{shareText(x.share)}</td>
              <td data-sort={x.pkts} style={MONO}>{countText(x.pkts)}</td>
            </tr>
          ))}
        </tbody>
      </STable>
    );
  }
  if (dim === 'src' || dim === 'dst') {
    return (
      <STable className="v3-table" minWidth={560}>
        <thead><tr><th>{dim === 'src' ? '보내는 쪽' : '받는 쪽'}</th><th>양(추정)</th><th>몫</th><th>패킷(추정)</th></tr></thead>
        <tbody>
          {rows.map((x, i) => (
            <tr key={`e${i}`}>
              <td style={{ whiteSpace: 'normal' }}><End e={x.end} /></td>
              <td data-sort={x.bytes} style={MONO}>{bytesText(x.bytes)}</td>
              <td data-sort={x.share ?? ''} style={MONO}>{shareText(x.share)}</td>
              <td data-sort={x.pkts} style={MONO}>{countText(x.pkts)}</td>
            </tr>
          ))}
        </tbody>
      </STable>
    );
  }
  if (dim === 'app') {
    return (
      <STable className="v3-table" minWidth={520}>
        <thead><tr><th>응용</th><th>양(추정)</th><th>몫</th><th>패킷(추정)</th></tr></thead>
        <tbody>
          {rows.map((x, i) => (
            <tr key={`a${i}`}>
              <td data-sort={`${x.proto}|${x.svc}`}>{svcText(x.proto, x.svc)}</td>
              <td data-sort={x.bytes} style={MONO}>{bytesText(x.bytes)}</td>
              <td data-sort={x.share ?? ''} style={MONO}>{shareText(x.share)}</td>
              <td data-sort={x.pkts} style={MONO}>{countText(x.pkts)}</td>
            </tr>
          ))}
        </tbody>
      </STable>
    );
  }
  return (
    <STable className="v3-table" minWidth={640}>
      <thead><tr><th>스위치</th><th>들어온 포트</th><th>양(추정)</th><th>몫</th></tr></thead>
      <tbody>
        {rows.map((x, i) => (
          <tr key={`i${i}`}>
            <td style={MONO}>{x.device || x.exporter || '—'}</td>
            <td style={MONO} title={x.portBasis === 'arista-guess' ? 'ifIndex 를 Arista 번호 관례로 푼 이름(그 장비 포트 목록과 맞음)' : '포트 이름을 모름 — 흐름 자료의 인터페이스 번호'}>{x.port}</td>
            <td data-sort={x.bytes} style={MONO}>{bytesText(x.bytes)}</td>
            <td data-sort={x.share ?? ''} style={MONO}>{shareText(x.share)}</td>
          </tr>
        ))}
      </tbody>
    </STable>
  );
}
function End({ e }) {
  const sub = endSub(e);
  return <span><span style={MONO}>{endText(e)}</span>{sub ? <span style={{ ...NOTE, marginLeft: 6 }}>{sub}</span> : null}</span>;
}

/** 수신 점검 · 설정 문구. */
function FlowStatus({ devices, isAdmin }) {
  const [s, setS] = useState(null);
  const [err, setErr] = useState(null);
  const [tick, setTick] = useState(0);
  const [snipFor, setSnipFor] = useState('');
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    setErr(null);
    fetchJson('/tools/cvp/flow/status').then((x) => { if (my === seq.current) setS(x); }).catch((e) => { if (my === seq.current) setErr(e); });
  }, [tick]);
  const local = s?.local;
  const exporters = Array.isArray(s?.exporters) ? s.exporters : [];
  const nodes = Array.isArray(s?.nodes) ? s.nodes : [];
  const devOpts = (Array.isArray(devices) ? devices : []).filter((d) => d && d.cvpId && d.key);
  return (
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={ROW}><b>수신 점검</b><span style={{ flex: 1 }} /><button type="button" className="btn" onClick={() => setTick((x) => x + 1)}>다시 읽기</button></div>
      {err && <ErrorBox error={err} />}
      {!s && !err && <Loading />}
      {s && (<>
        {s.loadError && <div className="banner" style={{ borderColor: 'var(--amber)' }}>흐름 설정 파일을 읽지 못해 수신을 꺼진 것으로 둡니다 — {s.loadError.reason}</div>}
        <div style={ROW}>
          <span style={NOTE}>{s.node === 'edge' ? '이 엣지' : '중앙(직접 받는 법인)'}</span>
          <SockPill name="sFlow" s={local?.sockets?.sflow} />
          <SockPill name="IPFIX · NetFlow v9" s={local?.sockets?.ipfix} />
          <span style={NOTE}>허용 송신원 장비 {countText(local?.allowDevices)}대 + 더한 {countText(local?.extraSources)}개 · 버린 송신원 {countText(local?.rejectedSources)}곳{local?.throttledTotal ? ` · 상한으로 버린 데이터그램 ${countText(local.throttledTotal)}` : ''}</span>
        </div>
        {nodes.length > 0 && (
          <STable className="v3-table" minWidth={720}>
            <thead><tr><th>법인 엣지</th><th>sFlow</th><th>IPFIX · NetFlow v9</th><th>허용 장비</th><th>버린 송신원</th><th>받은 때</th></tr></thead>
            <tbody>
              {nodes.map((n) => (
                <tr key={`node|${n.agent}`}>
                  <td>{n.label}</td>
                  <td>{n.status?.enabled ? <SockPill s={n.status?.sockets?.sflow} /> : <Pill color={TONE.dim}>꺼짐</Pill>}</td>
                  <td>{n.status?.enabled ? <SockPill s={n.status?.sockets?.ipfix} /> : <Pill color={TONE.dim}>꺼짐</Pill>}</td>
                  <td data-sort={n.status?.allowDevices ?? ''} style={MONO}>{countText(n.status?.allowDevices)}</td>
                  <td data-sort={n.status?.rejectedSources ?? ''} style={MONO}>{countText(n.status?.rejectedSources)}</td>
                  <td data-sort={n.at ?? ''}>{n.at ? `${timeText(n.at)}(${agoText(n.at)})` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        )}
        <b style={{ fontSize: 13.5 }}>보낸 장비 {exporters.length}대</b>
        {!exporters.length ? <div className="banner">아직 흐름을 보낸 장비가 없습니다 — 아래에서 장비를 골라 설정 문구를 만든 뒤 네트워크 담당자가 CVP 에서 넣습니다.</div> : (
          <STable className="v3-table" minWidth={980}>
            <thead><tr><th>장비</th><th>법인</th><th>방식</th><th>마지막 받은 때</th><th>데이터그램</th><th>표본 비율</th><th data-nosort>상태</th><th data-nosort>설정 문구</th></tr></thead>
            <tbody>
              {exporters.map((e, i) => (
                <tr key={`x${i}`}>
                  <td style={MONO}>{e.hostname || e.exporter || '—'}{e.hostname && e.exporter ? <span style={{ ...NOTE, marginLeft: 6 }}>{e.exporter}</span> : null}</td>
                  <td>{e.nodeLabel || '—'}</td>
                  <td>{PROTO_LABEL[e.proto] || e.proto}</td>
                  <td data-sort={e.lastAt ?? ''}>{e.lastAt ? `${timeText(e.lastAt)}(${agoText(e.lastAt)})` : '—'}</td>
                  <td data-sort={e.datagrams} style={MONO}>{countText(e.datagrams)}</td>
                  <td data-sort={e.rateLast ?? ''} style={MONO}>{e.rateLast ? `1/${countText(e.rateLast)}` : '—'}</td>
                  <td style={{ whiteSpace: 'normal' }}><div style={ROW}>{exporterBadges(e).map(([t, c]) => <Pill key={t} color={c}>{t}</Pill>)}</div></td>
                  <td>{e.cvpId && e.key ? <button type="button" className="btn" onClick={() => setSnipFor(`${e.cvpId}\u0000${e.key}`)}>보기</button> : '—'}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        )}
        {isAdmin && (local?.rejected || []).length > 0 && (<>
          <b style={{ fontSize: 13.5 }}>버린 송신원(허용 목록 밖 — 내용은 읽지 않았습니다)</b>
          <STable className="v3-table" minWidth={520}>
            <thead><tr><th>주소</th><th>방식</th><th>데이터그램</th><th>마지막</th></tr></thead>
            <tbody>{local.rejected.map((x) => <tr key={x.addr}><td style={MONO}>{x.addr}</td><td>{PROTO_LABEL[x.proto] || '—'}</td><td style={MONO}>{countText(x.n)}</td><td data-sort={x.lastAt ?? ''}>{timeText(x.lastAt)}</td></tr>)}</tbody>
          </STable>
          <div style={NOTE}>정상 장비라면 CVP 관리 IP 와 다른 주소로 보내는 것입니다 — 스위치의 source-interface 를 관리 포트로 두거나, CVP 설정 탭의 흐름 구획에서 소유자 등급 + OTP 로 송신원을 더하세요.</div>
        </>)}
        <Snippet devices={devOpts} value={snipFor} onChange={setSnipFor} />
      </>)}
    </div>
  );
}
function SockPill({ name, s }) {
  const t = sockText(s);
  return <Pill color={t.tone} title={t.err || undefined}>{name ? `${name} ${t.label}` : t.label}</Pill>;
}

/** 장비 한 대에 넣을 EOS 설정 문구 — 서버가 만든다(스위치 사이 포트는 표본에서 뺀다). 포탈은 넣지 않는다. */
function Snippet({ devices, value, onChange }) {
  const [kind, setKind] = useState('sflow');
  const [addr, setAddr] = useState('');
  const [rate, setRate] = useState('16384');
  const [x, setX] = useState(null);
  const [err, setErr] = useState(null);
  const [copied, setCopied] = useState('');
  const seq = useRef(0);
  const [cvpId, key] = String(value || '').split('\u0000');
  useEffect(() => {
    if (!cvpId || !key) { setX(null); return; }
    const my = ++seq.current;
    setErr(null);
    fetchJson('/tools/cvp/flow/snippet', { cvpId, key, kind, rate, ...(addr.trim() ? { addr: addr.trim() } : {}) })
      .then((y) => { if (my === seq.current) setX(y); }).catch((e) => { if (my === seq.current) { setErr(e); setX(null); } });
  }, [cvpId, key, kind, rate, addr]);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0, borderTop: '1px solid var(--border)', paddingTop: 10 }}>
      <b style={{ fontSize: 13.5 }}>설정 문구(네트워크 담당자가 CVP 에서 넣습니다)</b>
      <div style={ROW}>
        <Select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label="장비" style={{ maxWidth: 320 }}>
          <option value="">장비 고르기</option>
          {devices.map((d) => <option key={`${d.cvpId}|${d.key}`} value={`${d.cvpId}\u0000${d.key}`}>{d.hostname || d.key}</option>)}
        </Select>
        <Seg items={[['sflow', 'sFlow'], ['ipfix', 'IPFIX']]} value={kind} onChange={setKind} label="방식" />
        <input className="input" value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="수집기 주소(엣지 IP)" aria-label="수집기 주소" style={{ flex: '1 1 160px', minWidth: 0, maxWidth: 220 }} />
        <Select className="input" value={rate} onChange={(e) => setRate(e.target.value)} aria-label="표본 비율" style={{ maxWidth: 150 }}>
          {['1024', '4096', '8192', '16384', '32768', '65536'].map((v) => <option key={v} value={v}>{`1/${Number(v).toLocaleString('ko-KR')}`}</option>)}
        </Select>
      </div>
      {err && <ErrorBox error={err} />}
      {x && (<>
        <div style={NOTE}>
          {x.portOff ? '⚠ 이 방식의 수신 포트가 꺼져 있습니다(CVP 설정 탭의 흐름 구획). ' : ''}
          {x.lldpRead ? `스위치 사이 포트 ${x.uplinks?.length ?? 0}개(LLDP)를 ${x.kind === 'sflow' ? '표본에서 뺍니다' : '빼고 가장자리 포트 ' + countText(x.edgePorts) + '개에 겁니다'}.` : '⚠ 이 장비의 LLDP 를 아직 못 읽어 스위치 사이 포트를 가르지 못했습니다 — 같은 흐름을 두 번 셀 수 있습니다.'}
          {x.addrGiven ? '' : ' 수집기 주소를 넣으면 문구에 채웁니다.'}
        </div>
        <pre style={{ ...MONO, fontSize: 12, margin: 0, padding: 10, background: 'var(--bg-2, rgba(127,127,127,.08))', borderRadius: 8, overflowX: 'auto', whiteSpace: 'pre', maxHeight: 320 }}>{x.text}</pre>
        <div style={ROW}>
          <button type="button" className="btn" onClick={async () => setCopied((await copyText(x.text)) ? '복사했습니다' : '복사하지 못했습니다(브라우저가 막음) — 직접 골라 복사하세요')}>복사</button>
          {copied && <span style={NOTE}>{copied}</span>}
        </div>
      </>)}
    </div>
  );
}
