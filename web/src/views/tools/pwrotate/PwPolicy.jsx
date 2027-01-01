/** 정책 준수 현황 — 서버마다 이 포탈이 무작위(난수) 비밀번호로 바꾼 기록이 있는지 · 얼마나 지났는지(읽기 전용 · 값 없음). 고른 서버로 ‘새 회차’ 를 연다. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CSV_DENIED_NOTE, canCsv, downloadFile, fetchJson } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import DeviceFacetBar from '../DeviceFacetBar.jsx';
import { facetState, toggleIn } from '../deviceFacets.js';
import { OP_KINDS, POLICY_KPI, POLICY_STATUS, fmtTs, policyAccountText, policyAge, policyCanPick, policyCorpRows, policyHead, policyNotes, policyPct } from './pwText.js';
import { ActMsg, Badge, Kpi, NAME_CELL, Note, StaleNote, boxStyle, rowStyle, useAct } from './pwCommon.jsx';

const SHOW_LIMIT = 100;

export default function PwPolicy({ status, go, onNew }) {
  const labels = status.labels;
  const [kind, setKind] = useState('os');
  // 답과 오류에 **그 종류**를 함께 적는다 — 종류를 바꾸면 앞 종류의 표도 오류도 지금 종류의 것처럼 보이지 않는다. 종류 단추 · 새로고침 줄은 오류 · 읽는 중에도 그대로 둔다(예전에는 한 번 실패하면 줄째 사라져 다른 종류로 갈 수도 다시 읽을 수도 없었다 — 반증 secweb-7).
  const [got, setGot] = useState(null);         // { kind, r }
  const [failed, setFailed] = useState(null);   // { kind, text }
  const data = got?.kind === kind ? got.r : null;
  const err = failed?.kind === kind ? failed.text : '';
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    fetchJson('/admin/pwrotate/policy', { kind }).then((r) => { if (my === seq.current) { setGot({ kind, r }); setFailed(null); } }).catch((e) => { if (my === seq.current) setFailed({ kind, text: e.message || '정책 준수 현황을 읽지 못했습니다' }); });
  }, [kind, tick]);
  const [only, setOnly] = useState('');
  const [dcSel, setDcSel] = useState(() => new Set());
  const [typeSel, setTypeSel] = useState(() => new Set());
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const act = useAct();

  const facets = useMemo(() => facetState({
    rows: (data?.rows || []).filter((r) => (only === 'fresh' ? r.firstSeen && r.status !== 'ok' : only ? r.status === only : true)).map((r) => ({ ...r, type: r.kind, datacenterId: r.corpName })),
    dcSel, typeSel, query: q, dcName: (x) => (x ? String(x) : '(법인 미지정)'), typeLabel: (t) => labels.kind[t] || t,
    hay: (r) => [r.name, r.ip, r.corpName, labels.kind[r.kind], POLICY_STATUS[r.status]?.label, r.vmFolder, r.twin?.name, ...r.accounts.map((a) => a.account)],
  }), [data, only, dcSel, typeSel, q, labels]);

  const t = data?.total;
  const reload = () => { if (!data) setFailed(null); setTick((x) => x + 1); };
  const canPick = facets.shown.filter(policyCanPick);

  return (
    <div data-pw-policy="" style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div data-pw-kinds="" style={{ ...rowStyle, justifyContent: 'space-between' }}>
        <div style={rowStyle}>{OP_KINDS.map(([k, label]) => <button key={k} type="button" className={`tab${kind === k ? ' active' : ''}`} onClick={() => { if (k === kind) return; setKind(k); setTypeSel(new Set()); setPicked(new Set()); setOnly(''); }}>{label}</button>)}</div>
        <div style={rowStyle}>
          <button type="button" className="btn" onClick={reload}>새로고침</button>
          <button type="button" className="btn" disabled={!!act.busy || !data || !canCsv()} title={!canCsv() ? CSV_DENIED_NOTE : data ? undefined : '아직 현황을 읽지 못했습니다'} onClick={() => act.run('csv', () => downloadFile(`/admin/pwrotate/policy/export?kind=${kind}`, `password-policy-${kind}.csv`), '내려받았습니다.')}>CSV 내보내기(전체)</button>
          <button type="button" className="login-btn" disabled={!picked.size} title={picked.size ? undefined : '표에서 서버를 먼저 고르세요'} onClick={() => onNew({ kind, keys: [...picked], method: 'random', label: '새 비밀번호 방식은 무작위로 골라 두었습니다.' })} style={{ minHeight: 34, width: 'auto', padding: '0 14px' }}>고른 {picked.size.toLocaleString()}대를 난수로 바꾸는 회차 만들기</button>
        </div>
      </div>
      <ActMsg msg={act.msg} />
      {data ? <StaleNote error={err} /> : err ? <ErrorBox message={err} /> : <div className="card muted">정책 준수 현황을 읽는 중…</div>}

      {data ? <>
      <div style={boxStyle}>
        <div data-pw-policy-head="" style={{ fontSize: 15, fontWeight: 700, overflowWrap: 'anywhere' }}>{policyHead(t, data)}</div>
        <Note>이 포탈이 바꾸고 새 값으로 로그인까지 확인한 기록만 셉니다. 서버에 접속해 확인한 값이 아니고, 원장에 없는 계정은 여기 나오지 않습니다.
          {data.maxAgeDays > 0 ? ` 바꾼 지 ${data.maxAgeDays}일이 넘으면 ‘난수지만 오래됨’ 입니다.` : ' 바꾼 지 오래됐는지는 보지 않습니다(기준 날수 0).'} <button type="button" className="cell-link" style={{ color: 'var(--accent-2)', fontSize: 12, fontWeight: 600 }} onClick={() => go('settings')}>기준 날수 바꾸기</button></Note>
        {policyNotes(data).map((x) => <Note key={x} tone="amber">{x}</Note>)}
      </div>

      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(116px, 1fr))', gap: 8 }}>
        <Kpi label="전체" value={t.total.toLocaleString()} onClick={() => setOnly('')} on={!only} />
        {POLICY_KPI.map((k) => <Kpi key={k} label={POLICY_STATUS[k].label} value={t[k].toLocaleString()} tone={t[k] ? POLICY_STATUS[k].tone : undefined} meta={POLICY_STATUS[k].help} onClick={() => setOnly(only === k ? '' : k)} on={only === k} />)}
        <Kpi label="새로 보인 서버" value={t.fresh == null ? '—' : t.fresh.toLocaleString()} tone={t.fresh ? 'amber' : undefined} meta={t.fresh == null ? '처음 본 때를 적지 못해 몇 대인지 모릅니다(포탈의 저장소에 쓰지 못했습니다)' : '목록에 새로 나타났고 아직 난수가 아닌 서버'} onClick={() => setOnly(only === 'fresh' ? '' : 'fresh')} on={only === 'fresh'} />
      </div>

      <div style={boxStyle}>
        <b>법인별</b>
        <STable minWidth={900} limit={60}>
          <thead><tr><th>법인</th><th>전체</th><th>난수 적용됨</th><th>적용 비율</th><th>난수지만 오래됨</th><th>다른 방식</th><th>기록 없음</th><th>확인 필요 · 거부됨</th><th>통로 없음</th><th>새로 보임</th>{data.edgeOnly ? <th title="법인 엣지의 등록부에만 있어 이 포탈이 세지도 바꾸지도 못하는 iDRAC">엣지에만 등록</th> : null}</tr></thead>
          <tbody>{policyCorpRows(data).map((c) => (
            <tr key={`${c.corp}|${c.corpName}`}>
              <td data-sort={c.corpName}><button type="button" className="cell-link" title="이 법인만 보기" onClick={() => setDcSel((p) => (p.size === 1 && p.has(c.corpName) ? new Set() : new Set([c.corpName])))}>{c.corpName}</button></td>
              <td data-sort={c.total}>{c.total.toLocaleString()}</td><td data-sort={c.ok}>{c.ok.toLocaleString()}</td><td data-sort={c.total ? c.ok / c.total : ''}>{c.partial && c.total > 0 && c.ok === c.total ? <span className="muted" title="세지 못한 서버가 있어 비율을 적지 않습니다">—</span> : policyPct(c.ok, c.total)}</td>
              {[c.old, c.other, c.none, c.unknown + c.rejected, c.blocked, c.fresh].map((v, i) => <td key={i} data-sort={v ?? ''} className={v ? undefined : 'muted'}>{v == null ? '—' : v.toLocaleString()}</td>)}
              {data.edgeOnly ? <td data-sort={c.edgeN} className={c.edgeN ? undefined : 'muted'}>{c.edgeN.toLocaleString()}</td> : null}
            </tr>
          ))}</tbody>
        </STable>
      </div>

      <div style={boxStyle}>
        <DeviceFacetBar dcChips={facets.dcChips} typeChips={facets.typeChips} dcSel={dcSel} typeSel={typeSel}
          onToggleDc={(v) => setDcSel((p) => toggleIn(p, v))} onToggleType={(v) => setTypeSel((p) => toggleIn(p, v))}
          onClear={() => { setDcSel(new Set()); setTypeSel(new Set()); setQ(''); }} query={q} onQuery={setQ} typeLabel={(x) => labels.kind[x] || x} typeTitle="서버 종류" placeholder="서버 이름 · 주소 · 계정 · 폴더" />
        <div style={{ ...rowStyle, margin: '8px 0' }}>
          <button type="button" className="btn" disabled={!canPick.length} title={canPick.length ? undefined : '보이는 서버 가운데 바꿔야 할 서버가 없습니다'} onClick={() => setPicked((p) => new Set([...p, ...canPick.map((r) => r.key)]))}>보이는 서버 중 바꿔야 할 {canPick.length.toLocaleString()}대 고르기</button>
          <button type="button" className="btn" disabled={!picked.size} title={picked.size ? undefined : '고른 서버가 없습니다'} onClick={() => setPicked(new Set())}>고르기 비우기</button>
        </div>
        <STable minWidth={1120} limit={SHOW_LIMIT}>
          <thead><tr><th data-nosort="">선택</th><th>서버</th><th>주소</th><th>법인</th><th>종류</th><th>상태</th><th>계정별</th><th>마지막 변경</th><th>지난 날수</th></tr></thead>
          <tbody>{facets.shown.map((r) => {
            const st = POLICY_STATUS[r.status] || POLICY_STATUS.none; const age = policyAge(r.changedAt, data.asOf);
            return (
              <tr key={r.key}>
                <td><input type="checkbox" aria-label={`${r.name} 선택`} checked={picked.has(r.key)} disabled={r.channel === 'none'} onChange={() => setPicked((p) => toggleIn(p, r.key))} /></td>
                <td data-sort={r.name || ''} style={NAME_CELL}>{r.name}{r.firstSeen && r.status !== 'ok' ? <> <Badge tone="blue" title={`목록에 처음 나타난 때: ${fmtTs(r.firstSeen)}`}>새로 보임</Badge></> : null}{r.laps ? <> <Badge tone="gray" title="AD 컴퓨터 목록이나 사람이 LAPS 로 표시한 서버입니다 — LAPS 가 바꾼 비밀번호는 이 포탈의 기록에 없습니다">LAPS</Badge></> : null}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{r.ip || '—'}</td><td>{r.corpName}</td><td>{labels.kind[r.kind] || r.kind}</td>
                <td data-sort={r.status} style={{ minWidth: 150, whiteSpace: 'normal' }}><Badge tone={st.tone}>{st.label}</Badge>
                  {r.channel === 'none' ? <div className="muted" style={{ fontSize: 12 }}>{r.noChannelText || '통로 없음'}</div> : null}
                  {r.note ? <div className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{r.note}</div> : null}
                  {r.twin ? <div className="muted" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>같은 서버로 보이는 {r.twin.name || r.twin.key} 의 기록</div> : null}</td>
                <td style={{ minWidth: 220, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{r.accounts.length ? r.accounts.map((a) => <div key={a.account} className={a.gone ? 'muted' : undefined}>{policyAccountText(a)}</div>) : <span className="muted">—</span>}</td>
                <td data-sort={r.changedAt ?? ''}>{fmtTs(r.changedAt)}</td><td data-sort={age ?? ''}>{age == null ? '—' : `${age}일`}</td>
              </tr>
            );
          })}</tbody>
        </STable>
        {facets.shown.length > SHOW_LIMIT ? <Note>{facets.shown.length.toLocaleString()}대 가운데 앞 {SHOW_LIMIT}대만 보입니다 — 법인 · 종류 · 검색으로 좁히세요. 고르기와 CSV 는 전부를 다룹니다.</Note> : null}
        {!facets.shown.length ? <Note>조건에 맞는 서버가 없습니다.</Note> : null}
        <Note>계정이 여럿이면 가장 나쁜 계정이 그 서버의 상태이고, ‘마지막 변경’ 은 그 가운데 가장 오래된 것입니다. 회차를 만들어도 서버에는 아무것도 보내지 않습니다 — 사전 점검과 시험 변경을 거쳐 단계마다 직접 시작합니다. 비밀번호를 저절로 바꾸는 일은 없습니다. SAN 스위치와 CVP 는 비밀번호를 바꾸는 기능이 없어 여기 나오지 않습니다.</Note>
      </div>
      </> : null}
    </div>
  );
}
