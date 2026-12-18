import React, { useEffect, useRef, useState } from 'react';
import BoldText from '../../components/boldText.jsx';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import HostNicCounters from '../HostNicCounters.jsx';
import { fetchHeavy } from './cvpHeavy.js';
import { NOTE, MONO, ROW, GRID1, Pill, Seg, LINKBTN } from './CvpNetParts.jsx';
import { TONE, roleText, pathStatusText, GAP_LABEL, bytesText, svcText, countText, endText, ecmpText, stepText } from './cvpFlowText.js';
import { EndCard, PathChain } from './CvpPath.jsx';
import { timeText } from './cvpCfgText.js';
import { agoText } from './relTime.js';
import {
  NP_RANGES, NP_DAYS, NP_NOTE, PORT_COUNTER_NOTE, FLEET_NOTE, PATH_NOW_NOTE, typeText, portStateText, pairText, verdictText, altVerdictText, altRoleText, flowNotes, guestText, codeText, bmReasonText, kindText, serversTail, pathNotes, corpSumText,
  macStateText, otherCorpNotes, endNotes, serversSortValue,
} from './netPathText.js';

/**
 * 특수 기능 › 통신 경로 점검(net-path · v3.88 · 설계 docs/design/net-path).
 *  ① 서버로 찾기 — 서버(VM · ESXi 호스트 · 베어메탈) → 앞 구간(게스트 NIC · ESXi vmnic · 베어메탈 NIC) + 통신 상대(흐름 기록) → 상대를 누르면 경로 홉 포트마다 드롭 · 오류.
 *  ② 법인 현황 — 드롭 · 오류가 늘어난 스위치 포트 → 그 포트를 쓰는 서버.
 * 판정은 서버(netpath/core.js) 하나 — 이 화면은 그리기만. 버튼을 누를 때만 부른다(폴링 없음 · 무거운 조회라 자동 재시도 끔 · 버린 요청은 취소).
 */
const TABS = [['server', '서버로 찾기'], ['fleet', '법인 현황']];

export default function NetPathTool() {
  const [tab, setTab] = useState('server');
  const [fleetSeen, setFleetSeen] = useState(false);   // 법인 현황은 처음 열 때 읽는다(서버 탭만 쓰면 무거운 조회를 하지 않는다)
  const [pick, setPick] = useState(null);              // 법인 현황에서 고른 서버 → 서버 탭(at 으로 같은 서버를 다시 골라도 반영)
  const go = (t) => { setTab(t); if (t === 'fleet') setFleetSeen(true); };
  // 두 탭은 숨기기만 한다 — 탭을 오가도 고른 서버 · 읽은 결과가 남는다
  return (
    <div style={GRID1}>
      <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ ...ROW, justifyContent: 'space-between' }}>
          <b style={{ fontSize: 15 }}>통신 경로 점검</b>
          <Seg label="보기" items={TABS} value={tab} onChange={go} />
        </div>
        <div style={NOTE}><BoldText text={NP_NOTE} /></div>
      </div>
      <div style={{ ...GRID1, display: tab === 'server' ? 'grid' : 'none' }}><ServerPane pick={pick} /></div>
      {fleetSeen && <div style={{ ...GRID1, display: tab === 'fleet' ? 'grid' : 'none' }}><FleetPane onPickServer={(s) => { setPick({ ...s, at: Date.now() }); setTab('server'); }} /></div>}
    </div>
  );
}

/* ── ① 서버로 찾기 ───────────────────────────────────────────────────────────────────────────────────────── */

function ServerPane({ pick }) {
  const [q, setQ] = useState('');
  const [find, setFind] = useState({ busy: false, data: null, err: null });
  const [sel, setSel] = useState(null);
  const [range, setRange] = useState('24h');
  const [srv, setSrv] = useState({ busy: false, data: null, err: null });
  const [peer, setPeer] = useState(null);
  const [path, setPath] = useState({ busy: false, data: null, err: null });
  const seqF = useRef(0); const seqS = useRef(0); const seqP = useRef(0);
  const acS = useRef(null); const acP = useRef(null);

  const runFind = async (v = q) => {
    const t = String(v).trim(); if (!t) return;
    const my = ++seqF.current;
    setFind({ busy: true, data: null, err: null });
    try { const d = await fetchHeavy('/tools/net-path/find', { q: t }); if (my === seqF.current) setFind({ busy: false, data: d, err: null }); }
    catch (e) { if (my === seqF.current) setFind({ busy: false, data: null, err: e }); }
  };
  // 서버 · 범위가 바뀌면 다시 읽는다(늦게 온 이전 응답은 버리고 요청은 취소)
  useEffect(() => {
    if (!sel) return undefined;
    const my = ++seqS.current;
    acS.current?.abort(); const ac = new AbortController(); acS.current = ac;
    // 앞 서버 · 기간의 경로 요청도 버린다(늦게 온 응답은 seq 로 버리고, 서버에서 도는 무거운 조회는 취소 — 점검 A10 · B U4)
    ++seqP.current; acP.current?.abort(); acP.current = null;
    setSrv({ busy: true, data: null, err: null }); setPeer(null); setPath({ busy: false, data: null, err: null });
    fetchHeavy('/tools/net-path/server', { ref: sel.ref, range }, ac.signal)
      .then((d) => { if (my === seqS.current) setSrv({ busy: false, data: d, err: null }); })
      .catch((e) => { if (my === seqS.current && e?.name !== 'AbortError') setSrv({ busy: false, data: null, err: e }); });
    return () => ac.abort();
  }, [sel, range]);
  // 화면을 떠나면 진행 중인 경로 요청을 취소한다(서버 요청은 위 effect 정리가 취소)
  useEffect(() => () => { ++seqP.current; acP.current?.abort(); }, []);
  // 법인 현황에서 고른 서버
  useEffect(() => { if (pick?.ref) { setSel({ ref: pick.ref, name: pick.name, type: pick.type }); setQ(pick.name || ''); setFind({ busy: false, data: null, err: null }); } }, [pick]);

  const openPath = (p) => {
    if (!sel) return;
    setPeer(p);
    const my = ++seqP.current;
    acP.current?.abort(); const ac = new AbortController(); acP.current = ac;
    setPath({ busy: true, data: null, err: null });
    fetchHeavy('/tools/net-path/path', { ref: sel.ref, peer: p.ref, range }, ac.signal)
      .then((d) => { if (my === seqP.current) setPath({ busy: false, data: d, err: null }); })
      .catch((e) => { if (my === seqP.current && e?.name !== 'AbortError') setPath({ busy: false, data: null, err: e }); });
  };

  const d = srv.data;
  return (<>
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <form style={ROW} onSubmit={(e) => { e.preventDefault(); runFind(); }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="서버 이름 · IP · MAC" aria-label="서버 찾기" style={{ flex: '1 1 220px', minWidth: 0, maxWidth: 360 }} />
        <button type="submit" className="btn" disabled={find.busy || !q.trim()}>{find.busy ? '찾는 중…' : '서버 찾기'}</button>
      </form>
      {find.err && <ErrorBox error={find.err} />}
      {find.data && <FindTable data={find.data} sel={sel} onSel={(r) => setSel({ ref: r.ref, name: r.name, type: r.type })} />}
    </div>
    {sel && (<>
      <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ ...ROW, justifyContent: 'space-between' }}>
          <div style={{ ...ROW, minWidth: 0 }}>
            <Pill color={TONE.blue}>{typeText(d?.subject?.type || sel.type)}</Pill>
            <b style={{ ...MONO, fontSize: 14, overflowWrap: 'anywhere' }}>{d?.subject?.name || sel.name}</b>
            {d?.subject && <span style={NOTE}>{[d.subject.corpName, d.subject.vcenterName, d.subject.host ? `호스트 ${d.subject.host}` : ''].filter(Boolean).join(' · ')}</span>}
            {d?.subject?.ips?.length ? <span style={{ ...NOTE, ...MONO }}>{d.subject.ips.join(', ')}</span> : null}
            {d?.addressHidden && <Pill color={TONE.dim} title="관리자가 아니면 IP · MAC 을 가립니다(이름으로 이은 상대는 이름만)">주소 가림</Pill>}
            {d?.demo && <Pill color={TONE.dim} title="데모(합성) 자료 — 실제 장비가 아닙니다">데모</Pill>}
          </div>
          <Seg label="기간" items={NP_RANGES} value={range} onChange={setRange} />
        </div>
      </div>
      {srv.err && <ErrorBox error={srv.err} />}
      {srv.busy && <Loading />}
      {d && <FrontCard d={d} />}
      {d && <PartnersCard d={d} peer={peer} onPath={openPath} />}
      {peer && (
        <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <b style={{ fontSize: 13.5, overflowWrap: 'anywhere' }}>{d?.subject?.name || sel.name} ↔ {endText(peer)} 경로</b>
          {path.err && <ErrorBox error={path.err} />}
          {path.busy && <Loading />}
          {path.data && <PathView r={path.data} />}
        </div>
      )}
    </>)}
  </>);
}

function FindTable({ data, sel, onSel }) {
  const rows = data.rows || [];
  if (!rows.length) return <div style={NOTE}>찾은 서버가 없습니다{data.bmUnread ? ' — 베어메탈 목록을 읽지 못해 베어메탈은 찾지 않았습니다' : data.bmDenied ? ' — 베어메탈 사용률 권한이 없어 베어메탈은 찾지 않았습니다' : ''}.</div>;
  return (<>
    <STable className="v3-table" minWidth={640}>
      <thead><tr><th>종류</th><th>이름</th><th>법인</th><th>vCenter</th><th>호스트</th><th>IP</th><th data-nosort /></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.ref} style={sel?.ref === r.ref ? { background: 'var(--bg-2, rgba(96,165,250,.08))' } : undefined}>
            <td>{typeText(r.type)}</td>
            <td style={{ ...MONO, overflowWrap: 'anywhere' }}>{r.name}</td>
            <td>{r.corpName || '—'}</td>
            <td>{r.vcenterName || '—'}</td>
            <td style={MONO}>{r.host || '—'}</td>
            <td style={MONO} data-sort={r.ipCount}>{Array.isArray(r.ips) ? (r.ips.join(', ') || '없음') : (r.ipCount ? `${r.ipCount}개` : '없음')}</td>
            <td><button type="button" className="btn" onClick={() => onSel(r)}>{sel?.ref === r.ref ? '고름' : '고르기'}</button></td>
          </tr>
        ))}
      </tbody>
    </STable>
    {(data.truncated || data.bmUnread || data.bmDenied) && <div style={NOTE}>{[data.truncated ? '후보가 많아 앞부분만 보입니다 — 이름을 더 길게 넣어 주세요.' : '', data.bmUnread ? '베어메탈 목록 일부를 읽지 못했습니다.' : '', data.bmDenied ? '베어메탈 사용률 권한이 없어 베어메탈 서버는 후보에 넣지 않았습니다.' : ''].filter(Boolean).join(' ')}</div>}
  </>);
}

/* 앞 구간 — 서버 쪽(게스트 NIC · ESXi vmnic · 베어메탈 NIC) */
function FrontCard({ d }) {
  const f = d.front || {};
  const g = f.guest ? guestText(f.guest) : null;
  return (
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <b style={{ fontSize: 13.5 }}>앞 구간 — 서버 쪽 NIC</b>
      {g && (<div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={ROW}><b style={{ fontSize: 12.5 }}>게스트 NIC</b><span style={{ fontSize: 12.5, color: g.tone }}>{g.text}</span>
          {f.guest.lastScanTs ? <span style={NOTE}>마지막 스캔 {timeText(f.guest.lastScanTs)}({agoText(f.guest.lastScanTs)})</span> : null}</div>
        {(f.guest.ifaces || []).length > 0 && (
          <STable className="v3-table" minWidth={480}>
            <thead><tr><th>인터페이스</th><th style={{ textAlign: 'right' }}>드롭 패킷</th><th style={{ textAlign: 'right' }}>오류 패킷</th><th style={{ textAlign: 'right' }}>기록 수</th><th>마지막</th></tr></thead>
            <tbody>{f.guest.ifaces.map((x) => (
              <tr key={x.iface}><td style={MONO}>{x.iface}</td><td style={{ textAlign: 'right' }}>{countText(x.drop)}</td><td style={{ textAlign: 'right' }}>{countText(x.err)}</td>
                <td style={{ textAlign: 'right' }}>{countText(x.events)}</td><td data-sort={x.lastTs}>{x.lastTs ? timeText(x.lastTs) : '—'}</td></tr>
            ))}</tbody>
          </STable>
        )}
      </div>)}
      {f.host && <HostNicCounters hostId={f.host.id} />}
      {f.host && d.subject?.type === 'vm' && <div style={NOTE}>VM 이 올라간 호스트 {f.host.name} 의 vmnic 전체입니다 — 이 VM 이 어느 vmnic 으로 나가는지(팀 구성)는 가르지 않습니다.</div>}
      {f.bm && <BmFront b={f.bm} />}
      {!g && !f.host && !f.bm && <div style={NOTE}>이 서버의 앞 구간 자료가 없습니다.</div>}
    </div>
  );
}

function BmFront({ b }) {
  if (!b.read) return <div style={NOTE}><b>베어메탈 NIC</b> — {bmReasonText(b)}</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={ROW}><b style={{ fontSize: 12.5 }}>베어메탈 NIC</b>
        <span style={NOTE}>베어메탈 사용률의 판정 — 최근 수집 간격 동안 늘어난 값{b.ts ? ` · ${timeText(b.ts)}(${agoText(b.ts)})` : ''}{b.rowStale ? ' · 오래된 표본' : ''}</span></div>
      <div style={ROW}>
        {(b.cells || []).map((c) => { const t = codeText(c.code); return (
          <span key={c.key} style={{ fontSize: 12.5 }}>{c.label} <Pill color={t.tone}>{t.label}</Pill> {c.value == null ? '—' : `${countText(c.value)}${c.unit ? ` ${c.unit}` : ''}`}{c.device ? <span style={{ ...NOTE, ...MONO }}> ({c.device})</span> : null}</span>
        ); })}
      </div>
      {Array.isArray(b.nics) && b.nics.length > 0 && (
        <STable className="v3-table" minWidth={520}>
          <thead><tr><th>NIC</th><th>상태</th><th style={{ textAlign: 'right' }}>드롭 받음 / 보냄</th><th style={{ textAlign: 'right' }}>오류 받음 / 보냄</th></tr></thead>
          <tbody>{b.nics.map((x) => (
            <tr key={x.iface}><td style={MONO}>{x.iface}</td><td>{x.state || '—'}</td><td style={{ textAlign: 'right' }}>{pairText(x.rxDrop, x.txDrop)}</td><td style={{ textAlign: 'right' }}>{pairText(x.rxErr, x.txErr)}</td></tr>
          ))}</tbody>
        </STable>
      )}
      {b.nicsTotal ? <div style={NOTE}>NIC 가 {countText(b.nicsTotal)}개라 앞 {countText(b.nics?.length)}개만 보입니다(위 판정 칸은 전체 기준).</div> : null}
      {b.detailOmitted && <div style={NOTE}>엣지가 보낸 자료에 NIC 별 상세가 빠져 있습니다(봉투 크기 상한).</div>}
    </div>
  );
}

/* 통신 상대 */
function PartnersCard({ d, peer, onPath }) {
  const f = d.flow || {};
  const rows = f.partners || [];
  const multi = rows.some((x) => x.node);
  return (
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={ROW}><b style={{ fontSize: 13.5 }}>통신 상대</b>
        {f.res ? <span style={NOTE}>{timeText(f.from)} ~ {timeText(f.to)} · {f.res === 300 ? '5분' : '1시간'} 구간 · 상대 {countText(f.partnersTotal)}곳</span> : null}</div>
      {rows.length > 0 ? (
        <STable className="v3-table" minWidth={multi ? 860 : 760}>
          <thead><tr><th>상대</th><th style={{ textAlign: 'right' }}>보냄</th><th style={{ textAlign: 'right' }}>받음</th><th style={{ textAlign: 'right' }}>합</th><th>서비스</th>{multi && <th>노드</th>}<th data-nosort /></tr></thead>
          <tbody>{rows.map((p) => (
            <tr key={p.ref} style={peer?.ref === p.ref ? { background: 'var(--bg-2, rgba(96,165,250,.08))' } : undefined}>
              <td style={{ ...MONO, overflowWrap: 'anywhere' }}>{endText(p)}{p.name && p.ip ? <div style={NOTE}>{p.ip}</div> : null}{p.ambiguous ? <div style={NOTE}>같은 주소의 이름이 여럿이라 잇지 않았습니다</div> : null}</td>
              <td style={{ textAlign: 'right' }} data-sort={p.outBytes}>{bytesText(p.outBytes)}</td>
              <td style={{ textAlign: 'right' }} data-sort={p.inBytes}>{bytesText(p.inBytes)}</td>
              <td style={{ textAlign: 'right' }} data-sort={p.bytes}>{bytesText(p.bytes)}</td>
              <td>{(p.svcs || []).map((s) => svcText(s.proto, s.svc)).join(' · ') || '—'}</td>
              {multi && <td>{p.node || '—'}</td>}
              <td>{p.v4 ? <button type="button" className="btn" onClick={() => onPath(p)}>경로 보기</button> : <span style={NOTE} title="경로 추적은 IPv4 만 다룹니다">IPv6</span>}</td>
            </tr>
          ))}</tbody>
        </STable>
      ) : <div style={NOTE}>{f.noIp || f.cvpDenied ? '' : '이 기간 흐름 기록에 이 서버의 대화가 없습니다(상위 대화에 들지 않았거나 흐름을 보내는 스위치를 지나지 않음).'}</div>}
      {flowNotes(f).map((t) => <div key={t} style={NOTE}><BoldText text={t} /></div>)}
      {f.firstTs && f.from && f.firstTs > f.from ? <div style={NOTE}>흐름 기록은 {timeText(f.firstTs)}부터 있습니다 — 그 앞 구간은 기록이 없어 비어 있습니다(대화가 없었다는 뜻이 아닙니다).</div> : null}
      {d.subject?.ipsTruncated ? <div style={NOTE}>이 서버의 주소가 많아 앞 {countText(d.subject.ipCount)}개로만 찾았습니다.</div> : null}
    </div>
  );
}

/* 경로 + 홉 포트 판정 — 경로 그림은 ⑭ 경로 추적의 부품 그대로(같은 계산 · 같은 그림) */
export function PathView({ r }) {
  if (r.noPath === 'ipv6') return <div style={NOTE}>IPv6 상대는 경로 추적이 다루지 않습니다.</div>;
  const p = r.path || {};
  const st = pathStatusText(p.status);
  const rangeLabel = NP_RANGES.find(([k]) => k === r.range)?.[1] || r.range;
  return (<>
    <div style={ROW}>
      <Pill color={st.tone}>{st.label}</Pill>
      {ecmpText(p.ecmp) && <Pill color={TONE.purple}>{ecmpText(p.ecmp)}</Pill>}
      <span style={NOTE}>{p.mode === 'l3' ? '대역이 달라 게이트웨이 · 경로 표를 따라갔습니다' : p.mode === 'l2' ? '같은 대역(또는 주소를 몰라) LLDP 토폴로지로만 이었습니다' : ''}</span>
      <span style={NOTE}>포트 값 = 최근 {rangeLabel} 합</span>
      {r.portsTruncated && <Pill color={TONE.amber} title={`경로 위 포트가 많아 앞 ${countText(r.ports)}개만 읽었습니다`}>포트 상한 — 일부만 읽음</Pill>}
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
      <EndCard label="A" e={p.a} mode={p.mode} />
      <EndCard label="B" e={p.b} mode={p.mode} />
    </div>
    {(p.paths || []).map((x, i) => (
      <HopTable key={`p${i}`} title={(p.paths.length > 1 ? `갈래 ${i + 1} / ${p.paths.length}` : '경로') + (x.complete ? ' · B 까지 이어짐' : ' · 중간에 끊김')}
        chain={<PathChain hops={x.hops || []} a={p.a} b={p.b} complete={x.complete} />} hops={x.hops || []} v={r.verdicts?.[i]} gaps={x.gaps || []} />
    ))}
    {p.bSide && <HopTable title="B 쪽 구간(끊긴 뒤 B 의 게이트웨이에서 B 까지)" chain={<PathChain hops={p.bSide} b={p.b} complete />} hops={p.bSide} v={r.bSideVerdict} gaps={[]} />}
    {(r.endHops || []).length > 0 && <HopTable title="경로 그림에 들지 않은 끝 포트(서버가 붙은 스위치 포트)" hops={r.endHops} v={r.endVerdict} gaps={[]} />}
    {/* v3.88 재설계(반증 6회차 F1 · 7회차 재구성): 같은 MAC 이 보이는 다른 위치 — 끝마다 한 표 · 한 판정(어느 쪽이 지금 위치인지 판정하지 않는다).
        경로 판정은 그 끝을 지날 때 꼬리 한 문장 · 주황 표지만 단다 */}
    {['a', 'b'].map((w) => {
      const rows = (r.altHops || []).filter((h) => h.role === `alt-${w}`);
      if (!rows.length) return null;
      const E = w === 'b' ? 'B' : 'A';
      return <HopTable key={`alt-${w}`} title={`${E} 끝 위치 후보 — 같은 MAC 이 보이는 다른 위치(이중화 짝 · 옮기기 전 옛 위치 · 같은 MAC 을 쓰는 다른 서버)`} hops={rows} vt={altVerdictText(r.altEnds?.[w])} gaps={[]} />;
    })}
    {(p.gaps || []).map((g, k) => <div key={`g${k}`} style={{ fontSize: 12.5, color: 'var(--text-dim)', overflowWrap: 'anywhere' }}><Pill color={g.kind === 'outside' ? TONE.purple : TONE.amber}>{GAP_LABEL[g.kind] || g.kind}</Pill> {g.reason || ''}</div>)}
    <div style={NOTE}><BoldText text={PORT_COUNTER_NOTE} /></div>
    <div style={NOTE}><BoldText text={PATH_NOW_NOTE} /></div>
    {[...pathNotes(r), ...otherCorpNotes(p), ...endNotes(p)].map((t) => <div key={t} style={{ fontSize: 12.5, color: TONE.amber }}>{t}</div>)}
    {(p.notes || []).map((t, k) => <div key={`n${k}`} style={{ ...NOTE, overflowWrap: 'anywhere' }}>{t}</div>)}
    {(p.steps || []).length > 0 && (
      <details>
        <summary style={{ cursor: 'pointer', fontSize: 12.5 }}>라우팅 판단 {p.steps.length}단계</summary>
        <ol style={{ margin: '6px 0 0', paddingLeft: 20, fontSize: 12.5, lineHeight: 1.7 }}>{p.steps.map((s, i) => <li key={`s${i}`} style={{ overflowWrap: 'anywhere' }}>{stepText(s)}</li>)}</ol>
      </details>
    )}
  </>);
}

export function HopTable({ title, chain, hops, v, vt: vtIn = null, gaps }) {
  const vt = vtIn || verdictText(v);
  const rows = [];
  hops.forEach((h, i) => {
    const role = altRoleText(h) || roleText(h.role);
    // member = 홉 포트와 같은 묶음(채널이면 그 멤버 · 멤버면 그 채널과 형제) · channel = 묶음 채널 자신(장비가 채널 카운터를 따로 주기도 한다)
    const add = (side, port, stv, member = false, channel = false) => { if (port) rows.push({ k: `${i}-${side}-${port}`, i, h, role, side, port, st: stv, member, channel }); };
    add('in', h.inPort, h.inSt, false, !!h.inChannel);
    for (const m of h.inMembers || []) add('in', m.port, m.st, true, !!m.channel);
    add('out', h.outPort, h.outSt, false, !!h.outChannel);
    for (const m of h.outMembers || []) add('out', m.port, m.st, true, !!m.channel);
  });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
      <div style={ROW}><b style={{ fontSize: 13 }}>{title}</b><Pill color={vt.tone}>{vt.label}</Pill><span style={{ ...NOTE, overflowWrap: 'anywhere' }}>{vt.text}</span></div>
      {chain}
      {rows.length > 0 ? (
        // 정렬 끔(사용자 규칙 '모든 표는 제목 클릭 정렬' 의 예외 — 점검 B U3): 줄 순서가 곧 경로(홉 1 → B)이고 묶음 멤버 줄(└)이 바로 위 포트에 딸려 있어,
        //   정렬하면 어느 멤버가 어느 홉의 것인지 읽을 수 없다. 드롭이 큰 포트는 위 판정 줄의 '먼저 볼 곳' 이 가리킨다.
        <STable className="v3-table" minWidth={820} sortable={false}>
          <thead><tr><th>홉</th><th>스위치</th><th>역할</th><th>방향</th><th>포트</th><th>상태</th><th style={{ textAlign: 'right' }}>드롭 받음 / 보냄</th><th style={{ textAlign: 'right' }}>오류 받음 / 보냄</th><th style={{ textAlign: 'right' }}>표본</th></tr></thead>
          <tbody>{rows.map((x) => { const s = portStateText(x.st); return (
            <tr key={x.k}>
              <td>{x.i + 1}</td>
              <td style={{ ...MONO, overflowWrap: 'anywhere' }}>{x.h.hostname}</td>
              <td><span style={{ color: x.role.tone, fontSize: 12 }}>{x.role.label}</span></td>
              <td>{x.side === 'in' ? '들어옴' : '나감'}</td>
              <td style={MONO}>{x.member ? `└ ${x.port}` : x.port}{x.channel ? <span style={NOTE}> 묶음</span> : null}</td>
              <td>{s ? <span title={s.title}><Pill color={s.tone}>{s.label}</Pill></span> : '—'}</td>
              <td style={{ textAlign: 'right' }}>{pairText(x.st?.inDrop, x.st?.outDrop)}</td>
              <td style={{ textAlign: 'right' }}>{pairText(x.st?.inErr, x.st?.outErr)}</td>
              <td style={{ textAlign: 'right' }}>{x.st?.samples ? countText(x.st.samples) : '—'}</td>
            </tr>
          ); })}</tbody>
        </STable>
      ) : <div style={NOTE}>이 갈래에 포트가 없습니다.</div>}
      {gaps.map((g, k) => <div key={`hg${k}`} style={{ fontSize: 12.5, color: 'var(--text-dim)', overflowWrap: 'anywhere' }}><Pill color={g.kind === 'outside' ? TONE.purple : TONE.amber}>{GAP_LABEL[g.kind] || g.kind}</Pill> {g.reason || ''}</div>)}
    </div>
  );
}

/* ── ② 법인 현황 ─────────────────────────────────────────────────────────────────────────────────────────── */

function FleetPane({ onPickServer }) {
  const [days, setDays] = useState('1');
  const [st, setSt] = useState({ busy: false, data: null, err: null });
  const seq = useRef(0); const acR = useRef(null);
  const load = (dd = days) => {
    const my = ++seq.current;
    acR.current?.abort(); const ac = new AbortController(); acR.current = ac;
    setSt({ busy: true, data: null, err: null });
    fetchHeavy('/tools/net-path/fleet', { days: dd }, ac.signal)
      .then((d) => { if (my === seq.current) setSt({ busy: false, data: d, err: null }); })
      .catch((e) => { if (my === seq.current && e?.name !== 'AbortError') setSt({ busy: false, data: null, err: e }); });
  };
  useEffect(() => { load(days); return () => acR.current?.abort(); }, [days]); // eslint-disable-line react-hooks/exhaustive-deps
  const d = st.data;
  return (<>
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ ...ROW, justifyContent: 'space-between' }}>
        <b style={{ fontSize: 13.5 }}>드롭 · 오류가 늘어난 스위치 포트 → 그 포트를 쓰는 서버</b>
        <div style={ROW}>
          <Seg label="기간" items={NP_DAYS} value={days} onChange={setDays} />
          <button type="button" className="btn" disabled={st.busy} onClick={() => load(days)}>{st.busy ? '읽는 중…' : '다시 읽기'}</button>
        </div>
      </div>
      <div style={NOTE}><BoldText text={FLEET_NOTE} /></div>
      {d && <div style={NOTE}>기간 {timeText(d.from)} ~ 오늘 · 담당 스위치 {countText(d.devices)}대 · 드롭 · 오류 포트 {countText(d.total)}개{d.truncated ? `(많은 순 앞 ${countText(d.max)}개만)` : ''}{d.lldpUnread ? ` · LLDP 를 못 읽은 스위치 ${countText(d.lldpUnread)}대(포트 종류 모름)` : ''}{d.fdbSkipped ? ` · MAC 표 조회 상한으로 ${countText(d.fdbSkipped)}개 포트는 서버를 붙이지 못함` : ''}{d.addressHidden ? ' · 주소 가림' : ''}{d.demo ? ' · 데모 자료' : ''}</div>}
    </div>
    {st.err && <ErrorBox error={st.err} />}
    {st.busy && <Loading />}
    {d && !(d.corps || []).length && <div className="card" style={NOTE}>이 기간에 드롭 · 오류가 늘어난 포트가 없습니다(포트 표본을 읽은 담당 스위치 기준).</div>}
    {(d?.corps || []).map((c) => <CorpCard key={c.corpName || '-'} c={c} onPickServer={onPickServer} />)}
  </>);
}

/** 법인 하나 — 포트가 많으면 많은 순 CORP_ROWS 개만 먼저(법인마다 200행을 다 펼치면 탭이 수만 px 로 길어진다 — v3.88 화면 검증). */
const CORP_ROWS = 15;
export function CorpCard({ c, onPickServer }) {
  const [all, setAll] = useState(false);
  const n = (c.rows || []).length; const more = n > CORP_ROWS;
  return (
    <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ ...ROW, justifyContent: 'space-between' }}>
        <div style={ROW}><b style={{ fontSize: 13.5 }}>{c.corpName || '법인 미지정'}</b><span style={NOTE}>{corpSumText(c)}</span></div>
        {more ? <button type="button" className="btn" onClick={() => setAll((x) => !x)}>{all ? `앞 ${CORP_ROWS}개만` : `전체 ${countText(n)}개 보기`}</button> : null}
      </div>
      <STable className="v3-table" minWidth={900} limit={all ? 0 : CORP_ROWS}>
        <thead><tr><th>스위치</th><th>포트</th><th>종류</th><th style={{ textAlign: 'right' }}>드롭 받음 / 보냄</th><th style={{ textAlign: 'right' }}>오류 받음 / 보냄</th><th>그 포트를 쓰는 서버</th></tr></thead>
        <tbody>{c.rows.map((r) => {
          const k = kindText(r.kind);
          // 서버 이름을 늘어놓는 줄 = MAC 표를 읽었고(ok) 스위치 사이 · 지나는 곳이 아닌 포트. MAC 표 상태 · '배운 MAC 없음' 글자는 macStateText 하나가 정한다
          //   (점검 A N2 · B N1 · A N4 — 이 화면이 따로 '배운 MAC 없음' 을 붙이면 채널 상한 넘음 · 장비 표 잘림과 어긋났다)
          const list = r.kind !== 'uplink' && r.kind !== 'transit' && r.macState === 'ok';
          const tail = list ? serversTail(r) : ''; const ms = macStateText(r);
          return (
          <tr key={r.rid ?? `${r.hostname}|${r.port}`}>
            <td style={{ ...MONO, overflowWrap: 'anywhere' }}>{r.hostname}{r.cvpName ? <div style={{ ...NOTE, fontFamily: 'inherit' }}>{r.cvpName}</div> : null}</td>
            <td style={MONO}>{r.port}{r.lag ? <div style={NOTE}>{r.lag}</div> : null}</td>
            {/* 반증 3회차 N4: LLDP 이웃이 없는데 MAC 이 모두 한 ESXi 호스트의 VM + 그 호스트 NIC 이면 가상화 호스트 포트 — 판정 근거를 밝힌다 */}
            <td><Pill color={k.tone}>{k.label}</Pill>{r.hostByInventory ? <div style={NOTE}>{r.hostByInventory === 'lldpUnread' ? 'LLDP 못 읽음' : 'LLDP 이웃 없음'} · 인벤토리로 판정</div> : null}</td>
            <td style={{ textAlign: 'right' }} data-sort={r.drop ?? ''}>{pairText(r.inDrop, r.outDrop)}</td>
            <td style={{ textAlign: 'right' }} data-sort={r.err ?? ''}>{pairText(r.inErr, r.outErr)}</td>
            {/* 정렬 값: 서버 수를 다 아는 줄만 — 스위치 사이 · 지나는 곳 · MAC 표 못 읽음 · 일부만 · 오래된 표는 '' (방향과 상관없이 뒤로 — 점검 B U2 · web.md) */}
            {/* 줄바꿈 허용: 공용 CSS 'tbody td { white-space: nowrap }' 때문에 안내 문장이 1440px 에서도 잘렸다(Chromium 3회차 — 표 안 147px 가로 스크롤) · 한글 문장 칸은 keep-all(web.md ⑤) */}
            <td data-sort={serversSortValue(r)} data-servers="" style={{ minWidth: 280, whiteSpace: 'normal', wordBreak: 'keep-all', overflowWrap: 'anywhere' }}>
              {r.kind === 'uplink' ? <span style={NOTE}>스위치 사이 링크 — 지나는 서버가 많아 늘어놓지 않습니다</span> : null}
              {list && (r.servers || []).length > 0 ? (
                <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 6 }}>
                  {r.servers.map((s) => (
                    <button key={s.ref} type="button" style={{ ...LINKBTN, fontWeight: 500 }}
                      title={`${typeText(s.type)} · ${s.vcenterName}${s.host ? ` · 호스트 ${s.host}` : ''}${s.corpUnknown ? ' · 법인이 지정되지 않은 vCenter 의 서버 — 이 스위치와 같은 법인인지 모릅니다' : ''} — 눌러서 서버로 찾기`}
                      onClick={() => onPickServer({ ref: s.ref, name: s.name, type: s.type })}>{s.name}{s.corpUnknown ? <span style={{ ...NOTE, fontWeight: 400 }}> (법인 미지정)</span> : null}</button>
                  ))}
                </span>
              ) : null}
              {tail ? <div style={NOTE}>{tail}</div> : null}
              {ms ? <div style={{ fontSize: 12, color: ms.tone }}>{ms.text}</div> : null}
            </td>
          </tr>
        ); })}</tbody>
      </STable>
      {more && !all ? <div style={NOTE}>드롭이 많은 순(같으면 오류 순) {CORP_ROWS}개만 보입니다 — 제목을 눌러 정렬하면 그 순서로 {CORP_ROWS}개를 고릅니다(전체 {countText(n)}개).</div> : null}
    </div>
  );
}
