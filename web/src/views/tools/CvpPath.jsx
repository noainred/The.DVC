import React, { useRef, useState } from 'react';
import BoldText from '../../components/boldText.jsx';
import { fetchJson } from '../../api.js';
import { ErrorBox, Loading } from '../../components/ui.jsx';
import { STable } from '../../components/STable.jsx';
import { NOTE, MONO, ROW, GRID1, Pill } from './CvpNetParts.jsx';
import { PATH_NOTE, PATH_EXAMPLES, TONE, roleText, pathStatusText, GAP_LABEL, stepText, viaText, countText, ecmpText } from './cvpFlowText.js';
import { timeText } from './cvpCfgText.js';
import { agoText } from './relTime.js';

/**
 * CVP › 경로 추적(⑭ v3.62) — A → B 가 지나는 스위치 · 포트. 찾기 버튼을 누를 때만 부른다(폴링 없음). 계산은 서버(cvp/pathTrace.js) 하나.
 * 갈래(ECMP · MLAG)는 줄마다 하나씩 — 실제 패킷은 그중 하나를 지난다. 끊긴 곳은 이유와 함께(지어 잇지 않는다).
 */
export default function CvpPathView() {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [r, setR] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [l3, setL3] = useState(null);
  const seq = useRef(0);
  const run = async (x = a, y = b) => {
    const va = String(x).trim(); const vb = String(y).trim();
    if (!va || !vb) return;
    const my = ++seq.current;
    setBusy(true); setErr(null);
    try { const res = await fetchJson('/tools/cvp/path', { a: va, b: vb }, undefined, { retries: 0 }); if (my === seq.current) setR(res); }
    catch (e) { if (my === seq.current) { setErr(e); setR(null); } }
    finally { if (my === seq.current) setBusy(false); }
  };
  const loadL3 = () => { setL3({ loading: true }); fetchJson('/tools/cvp/path/l3').then(setL3).catch((e) => setL3({ err: e })); };
  const st = r ? pathStatusText(r.status) : null;
  return (
    <div style={GRID1}>
      <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <b style={{ fontSize: 15 }}>경로 추적</b>
        <form style={ROW} onSubmit={(e) => { e.preventDefault(); run(); }}>
          <input className="input" value={a} onChange={(e) => setA(e.target.value)} placeholder="A — IP · MAC · VM/호스트 이름" aria-label="출발(A)" style={{ flex: '1 1 200px', minWidth: 0, maxWidth: 320 }} />
          <span aria-hidden style={NOTE}>→</span>
          <input className="input" value={b} onChange={(e) => setB(e.target.value)} placeholder="B — IP · MAC · 이름(인터넷 주소도 됨)" aria-label="도착(B)" style={{ flex: '1 1 200px', minWidth: 0, maxWidth: 320 }} />
          <button type="submit" className="btn" disabled={busy || !a.trim() || !b.trim()}>{busy ? '찾는 중…' : '경로 찾기'}</button>
        </form>
        <div style={ROW}>
          <span style={NOTE}>예</span>
          {PATH_EXAMPLES.map(([l, x, y]) => <button key={l} type="button" className="tab" onClick={() => { setA(x); setB(y); run(x, y); }}>{l}</button>)}
        </div>
        <div style={NOTE}><BoldText text={PATH_NOTE} /></div>
      </div>
      {err && <ErrorBox error={err} />}
      {busy && !r && <Loading />}
      {r && (<>
        <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={ROW}>
            <Pill color={st.tone}>{st.label}</Pill>
            <span style={NOTE}>{r.mode === 'l3' ? '대역이 달라 게이트웨이 · 경로 표를 따라갔습니다' : r.mode === 'l2' ? '같은 대역(또는 주소를 몰라) LLDP 토폴로지로만 이었습니다' : ''}</span>
            {ecmpText(r.ecmp) && <Pill color={TONE.purple}>{ecmpText(r.ecmp)}</Pill>}
            {r.addressHidden && <Pill color={TONE.dim} title="관리자가 아니면 경로 표 접두 · 다음 홉 주소 · MAC 을 가립니다">주소 가림</Pill>}
            {r.demo && <Pill color={TONE.dim} title="데모(합성) 자료 — 실제 장비가 아닙니다">데모</Pill>}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10 }}>
            <EndCard label="A" e={r.a} mode={r.mode} />
            <EndCard label="B" e={r.b} mode={r.mode} />
          </div>
        </div>
        {(r.paths || []).map((p, i) => (
          <div key={`p${i}`} className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8, ...(p.complete ? {} : { borderColor: 'var(--amber)' }) }}>
            <div style={ROW}>
              <b style={{ fontSize: 13.5 }}>{r.paths.length > 1 ? `갈래 ${i + 1} / ${r.paths.length}` : '경로'} · 스위치 {p.hops?.length ?? 0}대</b>
              <Pill color={p.complete ? TONE.green : TONE.amber}>{p.complete ? 'B 까지 이어짐' : '중간에 끊김'}</Pill>
            </div>
            <PathChain hops={p.hops || []} a={r.a} b={r.b} complete={p.complete} />
            {(p.gaps || []).map((g, k) => <div key={`pg${k}`} style={{ fontSize: 12.5, color: 'var(--text-dim)' }}><Pill color={g.kind === 'outside' ? TONE.purple : TONE.amber}>{GAP_LABEL[g.kind] || g.kind}</Pill> <span style={{ overflowWrap: 'anywhere' }}>{g.reason}</span></div>)}
          </div>
        ))}
        {r.bSide && (
          <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <b style={{ fontSize: 13.5 }}>B 쪽 구간(끊긴 뒤 B 의 게이트웨이에서 B 까지)</b>
            <PathChain hops={r.bSide} b={r.b} complete />
          </div>
        )}
        {(r.gaps || []).length > 0 && (
          <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6, borderColor: 'var(--amber)' }}>
            <b>끊긴 곳</b>
            {r.gaps.map((g, i) => (
              <div key={`g${i}`} style={{ fontSize: 13 }}>
                <Pill color={g.kind === 'outside' ? TONE.purple : TONE.amber}>{GAP_LABEL[g.kind] || g.kind}</Pill>
                <span style={{ marginLeft: 8 }}>{g.reason}</span>
                {g.kind === 'outside' && (g.mac || g.intf) ? <span style={{ ...NOTE, marginLeft: 6 }}>{[g.intf, g.mac ? `MAC ${g.mac}` : null].filter(Boolean).join(' · ')}</span> : null}
              </div>
            ))}
          </div>
        )}
        {(r.steps || []).length > 0 && (
          <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <b>라우팅 판단</b>
            <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.7 }}>
              {r.steps.map((s, i) => <li key={`s${i}`} style={{ overflowWrap: 'anywhere' }}>{stepText(s)}</li>)}
            </ol>
          </div>
        )}
        <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <b>근거 자료 시각(경로 위 장비)</b>
          {(r.ages || []).length ? (
            <STable className="v3-table" minWidth={560}>
              <thead><tr><th>스위치</th><th>LLDP</th><th>경로 표</th></tr></thead>
              <tbody>
                {r.ages.map((x, i) => (
                  <tr key={`age${i}`}>
                    <td style={MONO}>{x.hostname}</td>
                    <td data-sort={x.lldpAt ?? ''}>{x.lldpAt ? `${timeText(x.lldpAt)}(${agoText(x.lldpAt)})` : '못 읽음'}</td>
                    <td data-sort={x.routesAt ?? ''}>{routesAge(x, r.routesStaleMs)}</td>
                  </tr>
                ))}
              </tbody>
            </STable>
          ) : <div style={NOTE}>—</div>}
          <div style={NOTE}>{(r.notes || []).join(' ')}</div>
          <div style={NOTE}>경로 표를 읽은 장비 {countText(r.routeTables)} / L3 자료가 있는 장비 {countText(r.l3Devices)}대 — 경로 표 · ARP 조회 경로는 실장비로 확인하지 못한 추정 경로라 아직 못 읽는 장비가 있을 수 있습니다.</div>
        </div>
      </>)}
      <div className="card" style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={ROW}><b>경로 표 수집 상태</b><span style={{ flex: 1 }} /><button type="button" className="btn" onClick={loadL3} disabled={l3?.loading}>{l3 && !l3.loading ? '다시 읽기' : '보기'}</button></div>
        {l3?.err && <ErrorBox error={l3.err} />}
        {l3?.loading && <Loading />}
        {l3 && !l3.loading && !l3.err && (<>
          <div style={NOTE}>{`장비 ${countText(l3.devices)}대 · 인터페이스 IP ${countText(l3.ips)} · 경로 표 ${countText(l3.routes)} · ARP ${countText(l3.arp)}대를 읽었습니다.`}</div>
          <STable className="v3-table" minWidth={720} limit={200}>
            <thead><tr><th>스위치</th><th>인터페이스 IP</th><th>경로 표</th><th>ARP</th><th>마지막</th></tr></thead>
            <tbody>
              {(l3.rows || []).map((x, i) => (
                // 줄 번호를 key 에 — 비관리자 판본은 주소 이름 · MAC 키 장비가 같은 이름(가림 글자)으로 겹친다(점검 A5-4 · 반증 5회차 E7)
                <tr key={`${x.cvpId}|${x.hostname}|${i}`}>
                  <td style={MONO}>{x.hostname}</td>
                  <td data-sort={x.n?.ips ?? ''}>{cellN(x, 'ips')}</td>
                  <td data-sort={x.n?.routes ?? ''}>{cellN(x, 'routes')}</td>
                  <td data-sort={x.n?.arp ?? ''}>{cellN(x, 'arp')}</td>
                  <td data-sort={x.seenAt ?? ''}>{timeText(x.seenAt)}</td>
                </tr>
              ))}
            </tbody>
          </STable>
        </>)}
      </div>
    </div>
  );
}
/** 경로 표 시각 — 오래됨(서버 기준값) · 마지막 읽기 실패(직전 값으로 그림)를 밝힌다. */
function routesAge(x, staleMs) {
  if (!x.routesAt) return x.routesFailAt ? <span style={{ color: TONE.amber }}>못 읽음</span> : '—';
  const old = staleMs && Date.now() - x.routesAt > staleMs;
  const failed = x.routesFailAt && x.routesFailAt > x.routesAt;
  return (
    <span style={{ color: old || failed ? TONE.amber : undefined }}>
      {`${timeText(x.routesAt)}(${agoText(x.routesAt)})`}{failed ? ' · 마지막 읽기 실패(직전 값)' : old ? ' · 오래된 값' : ''}
    </span>
  );
}
function cellN(x, k) {
  if (x.at?.[k] == null) return x.failAt?.[k] ? <span style={{ color: TONE.amber }}>못 읽음</span> : '—';
  const t = x.truncated?.[k];
  return `${countText(x.n?.[k])}${t ? ` (+${countText(t)} 잘림)` : ''}`;
}

export function EndCard({ label, e, mode }) {
  if (!e) return null;
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={ROW}><Pill color={TONE.blue}>{label}</Pill><b style={{ ...MONO, overflowWrap: 'anywhere' }}>{e.label}</b>{e.subject ? <span style={NOTE}>{e.subject.type === 'vm' ? 'VM' : '호스트'} {e.subject.name}</span> : null}</div>
      {e.edge ? (
        <div style={{ fontSize: 13 }}><span style={MONO}>{e.edge.hostname}</span> <span style={MONO}>{e.edge.port}</span>{e.edge.vlan != null ? <span style={NOTE}> · VLAN {e.edge.vlan}</span> : null}
          {e.candidates > 1 && !e.ambiguous ? <span style={NOTE}> · 같은 MAC 이 보인 포트 {e.candidates}곳 중 하나(MLAG 등)</span> : null}</div>
      ) : <div style={{ fontSize: 13, color: TONE.amber }}>붙은 스위치 포트를 찾지 못했습니다{label === 'B' && e.ip && mode === 'l3' ? ' — 주소로 경로 표를 따라 나가는 곳까지만 그렸습니다' : ''}</div>}
      {e.ambiguous ? <div style={{ fontSize: 12.5, color: TONE.amber }}>포트 후보가 여러 NIC · 여러 주소로 갈립니다({e.ambiguous}곳) — 그중 하나로 그렸습니다(경로는 일부만 확인)</div> : null}
      {e.arp ? <div style={NOTE}>vCenter 에 없는 주소 — {e.arp.hostname || '스위치'} ARP 표로 MAC 을 찾았습니다{e.arp.macs > 1 ? `(이 주소의 MAC 이 ${e.arp.macs}개 — 법인 간 주소 겹침일 수 있습니다)` : ''}</div> : null}
      {(e.front || []).length > 0 && <div style={NOTE}>{e.front.map((f) => `${f.kind === 'vm' ? 'VM' : '호스트'} ${f.name}`).join(' → ')} → 스위치</div>}
    </div>
  );
}

/** 홉 사슬(줄 바꿈 — 좁은 화면에서도 가로로 넘치지 않는다). */
export function PathChain({ hops, a, b, complete = false }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 6, minWidth: 0 }}>
      {a?.front?.length ? <Chip text={a.front.map((f) => f.name).join(' › ')} sub="A" /> : a?.label ? <Chip text={a.label} sub="A" /> : null}
      {hops.map((h, i) => {
        const rt = roleText(h.role);
        return (
          <React.Fragment key={`h${i}`}>
            <span aria-hidden style={{ alignSelf: 'center', color: 'var(--text-dim)' }}>→</span>
            <div style={{ border: `1px solid ${rt.tone}`, borderRadius: 10, padding: '6px 10px', minWidth: 0, maxWidth: 260, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <b style={{ ...MONO, fontSize: 13, overflowWrap: 'anywhere' }}>{h.hostname}</b>
              <span style={{ fontSize: 11.5, color: rt.tone }}>{rt.label}{viaText(h) ? ` · ${viaText(h)}` : ''}{h.linkKind === 'one' ? ' · 한쪽만 본 링크' : ''}</span>
              <span style={{ ...MONO, fontSize: 11.5, color: 'var(--text-dim)' }}>{[h.inPort ? `들어옴 ${h.inPort}` : null, h.outPort ? `나감 ${h.outPort}` : null].filter(Boolean).join(' · ') || '—'}</span>
            </div>
          </React.Fragment>
        );
      })}
      {complete && b?.edge && hops.length ? (<><span aria-hidden style={{ alignSelf: 'center', color: 'var(--text-dim)' }}>→</span>{b.front?.length ? <Chip text={[...b.front].reverse().map((f) => f.name).join(' › ')} sub="B" /> : <Chip text={b.label} sub="B" />}</>) : null}
    </div>
  );
}
function Chip({ text, sub }) {
  return (
    <div style={{ border: '1px dashed var(--border)', borderRadius: 10, padding: '6px 10px', minWidth: 0, maxWidth: 220, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ fontSize: 11.5, color: 'var(--text-dim)' }}>{sub}</span>
      <b style={{ ...MONO, fontSize: 13, overflowWrap: 'anywhere' }}>{text}</b>
    </div>
  );
}
