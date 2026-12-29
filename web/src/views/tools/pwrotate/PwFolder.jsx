/** VM 폴더 — vCenter 처럼 폴더 나무로 VM 을 보고, VM 별 비밀번호 상태를 확인하고, 폴더 단위로 회차(사전 점검 · 시험 포함)를 만든다(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import { fetchJson } from '../../../api.js';
import { STable } from '../../../components/STable.jsx';
import { findFolder, fmtTs, folderCounts, folderRows, folderTree, rowStatus, rowWhy } from './pwText.js';
import { gapsNote, statusTitle } from './pwTabsText.js';
import { Badge, MovedNote, Note, ReadFail, StaleNote, boxStyle, rowStyle } from './pwCommon.jsx';

const SHOW_LIMIT = 100;

function Node({ node, depth, open, onToggle, sel, onSel }) {
  const kids = [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
  const isOpen = open.has(node.path);
  return (
    <>
      <div onClick={() => onSel(node.path)} role="treeitem" aria-selected={sel === node.path} aria-expanded={kids.length ? isOpen : undefined}
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '5px 6px', paddingLeft: 6 + depth * 16, cursor: 'pointer', borderRadius: 6, background: sel === node.path ? 'var(--panel-2)' : undefined, minWidth: 0 }}>
        <button type="button" aria-label={isOpen ? '접기' : '펼치기'} onClick={(e) => { e.stopPropagation(); onToggle(node.path); }} disabled={!kids.length} title={kids.length ? undefined : '하위 폴더가 없습니다'}
          style={{ width: 20, height: 20, border: 'none', background: 'transparent', color: 'var(--text-dim)', cursor: kids.length ? 'pointer' : 'default', padding: 0 }}>{kids.length ? (isOpen ? '▾' : '▸') : '·'}</button>
        <span style={{ fontWeight: 600, overflowWrap: 'anywhere', minWidth: 0 }}>{node.name || '(최상위)'}</span>
        <span className="muted" style={{ fontSize: 12 }}>{node.total}대</span>
        {folderCounts(node.by).filter((c) => ['changed', 'running', 'queued', 'check', 'rest'].includes(c.k)).map((c) => <Badge key={c.k} tone={c.tone}>{c.label} {c.n}</Badge>)}
      </div>
      {isOpen ? kids.map((k) => <Node key={k.path} node={k} depth={depth + 1} open={open} onToggle={onToggle} sel={sel} onSel={onSel} />) : null}
    </>
  );
}

export default function PwFolder({ status, onNew }) {
  const labels = status.labels;
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    fetchJson('/admin/pwrotate/targets', { kind: 'os' }).then((r) => { if (my === seq.current) { setData(r); setErr(''); } }).catch((e) => { if (my === seq.current) setErr(e.message || '대상 목록을 읽지 못했습니다'); });
  }, [tick]);
  const [vc, setVc] = useState('');
  const [sel, setSel] = useState('');
  const [open, setOpen] = useState(() => new Set(['']));

  const vcs = useMemo(() => {
    const m = new Map();
    for (const r of data?.rows || []) if (r.key.startsWith('vm:')) m.set(r.corp, { id: r.corp, name: r.corpName, n: (m.get(r.corp)?.n || 0) + 1 });
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [data]);
  const curVc = vc || vcs[0]?.id || '';
  // 처음 보인 법인으로 굳힌다(v3.141 2차 재현: 새로고침에서 그 법인이 빠지면 말없이 다른 법인의 같은 이름 폴더로 넘어갔다 — 거기서 회차를 만들 수 있었다)
  useEffect(() => { if (!vc && curVc) setVc(curVc); }, [vc, curVc]);
  const lost = !!data && !!vc && !vcs.some((v) => v.id === vc);   // 고른 법인의 VM 이 지금 목록에 없다 — 선택지로 남겨 그렇게 적는다(없으면 브라우저가 첫 법인을 고른 것처럼 보인다)
  const tree = useMemo(() => folderTree((data?.rows || []).filter((r) => r.key.startsWith('vm:') && r.corp === curVc)), [data, curVc]);
  const node = lost ? null : findFolder(tree, sel);   // 고른 법인 · 폴더가 지금 목록에 없으면 null — 0대라고 하지 않고, 최상위로 바꿔 보이지 않는다(그 vCenter 전체의 수가 그 폴더의 것으로 읽혔다 · 누르면 범위가 넓어진다)
  const rows = useMemo(() => folderRows(node), [node]);

  if (err && !data) return <ReadFail message={err} onRetry={() => { setErr(''); setTick((n) => n + 1); }} />;
  if (!data) return <div className="card muted">VM 목록을 읽는 중…</div>;
  const again = <button type="button" className="btn" onClick={() => setTick((n) => n + 1)}>새로고침</button>;
  if (!vcs.length) return <div className="card" style={{ ...rowStyle, justifyContent: 'space-between' }}><StaleNote error={err} /><span className="muted">vCenter 에서 받은 VM 이 없습니다.</span>{again}</div>;
  const usable = rows.filter((r) => r.channel !== 'none').length;
  const toggle = (p) => setOpen((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={err} />
      <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
        <label className="muted" style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>법인(vCenter)
          <Select className="input" value={curVc} onChange={(e) => { setVc(e.target.value); setSel(''); setOpen(new Set([''])); }} style={{ maxWidth: '100%', minWidth: 0 }}>
            {lost ? <option value={vc}>{`${(data.vcenters || []).find((v) => v.id === vc)?.name || vc} — 지금 목록에 없음`}</option> : null}
            {vcs.map((v) => <option key={v.id} value={v.id}>{v.name} — VM {v.n}대</option>)}
          </Select>
        </label>
        {again}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start', minWidth: 0 }}>
        <div role="tree" aria-label="VM 폴더" style={{ ...boxStyle, padding: 8, maxHeight: 560, overflow: 'auto', flex: '1 1 280px' }}>
          {lost ? <Note>지금 목록에 없는 법인입니다.</Note> : <Node node={tree} depth={0} open={open} onToggle={toggle} sel={sel} onSel={setSel} />}
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10, flex: '3 1 420px', minWidth: 0 }} data-pw-folder-detail="">
          <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{sel || '(최상위)'}</b> <span className="muted" style={{ fontSize: 12 }}>{node ? `하위 포함 VM ${rows.length}대 · 통로 있는 VM ${usable}대` : lost ? '지금 목록에 없는 법인' : '지금 목록에 없는 폴더'}</span></div>
            <button type="button" className="login-btn" disabled={!usable} onClick={() => onNew({ kind: 'os', folder: { vcenterId: curVc, path: sel }, label: '' })} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}
              title={usable ? '이 폴더(하위 포함)만 대상으로 새 회차를 만듭니다 — 사전 점검 · 시험 변경 · 단계 확대는 전체 회차와 같습니다' : node ? '이 폴더에는 바꿀 통로가 있는 VM 이 없습니다' : lost ? '지금 목록에 없는 법인입니다' : '지금 목록에 없는 폴더입니다 — 폴더 나무에서 다시 고르세요'}>이 폴더로 회차 만들기</button>
          </div>
          {node ? <div style={rowStyle}>{folderCounts(node.by).map((c) => <Badge key={c.k} tone={c.tone}>{c.label} {c.n}</Badge>)}</div> : <Note tone="amber">{lost ? `고른 법인의 VM 이 지금 목록에 없습니다 — ‘새로고침’ 으로 다시 읽거나 다른 법인을 고르세요. ${gapsNote(data.gaps, 'os', vc)?.text || ''}` : '고른 폴더가 지금 목록에 없습니다 — 이름이 바뀌었거나 옮겨졌을 수 있습니다. 폴더 나무에서 다시 고르세요.'}</Note>}
          <STable minWidth={760} limit={SHOW_LIMIT}>
            <thead><tr><th>VM</th><th>주소</th><th>종류</th><th>전원 · Tools</th><th>비밀번호 상태</th><th>회차</th><th>마지막 변경</th><th>폴더</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const st = rowStatus(r, labels.state);
                return (
                  <tr key={r.key}>
                    <td style={{ overflowWrap: 'anywhere' }}>{r.name}</td><td>{r.ip || '—'}</td><td>{labels.kind[r.kind] || r.kind}</td>
                    <td>{r.channel === 'none' ? <span title={r.noChannelText} style={{ color: 'var(--amber)' }}>{r.noChannelText || '통로 없음'}</span> : '켜짐 · 동작'}</td>
                    {/* 회차 칸은 그 상태를 남긴 회차다 — 닫은 회차의 결과(`last`)도 그 회차의 이름으로 보인다 */}
                    <td data-sort={st.k} style={{ minWidth: 130, maxWidth: 240, whiteSpace: 'normal', overflowWrap: 'anywhere' }}><Badge tone={st.tone} title={statusTitle(st, labels.reason)}>{st.label}</Badge>{st.reason && st.k !== 'nochannel' ? <div className="muted" style={{ fontSize: 11 }}>{rowWhy(labels.reason, st.reason, st.k === 'queued')}</div> : null}<MovedNote moved={r.moved} /></td>
                    <td style={{ overflowWrap: 'anywhere' }}>{st.campaign || '—'}</td>
                    <td data-sort={r.ledger?.changedAt ?? ''}>{fmtTs(r.ledger?.changedAt)}</td>
                    <td style={{ overflowWrap: 'anywhere' }}>{r.vmFolder || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
          {rows.length > SHOW_LIMIT ? <Note>{rows.length.toLocaleString()}대 가운데 앞 {SHOW_LIMIT}대만 보입니다 — 하위 폴더를 골라 좁히세요.</Note> : null}
          <Note>상태는 열린 회차가 있으면 그 회차의 상태, 없으면 마지막으로 닫은 회차의 결과입니다(회차에 든 적이 없으면 원장의 기록). 원장에 ‘확인 필요’ 로 남았거나 원장 값이 거부된 서버는 그것을 먼저 보입니다. 폴더의 ‘확인 필요’ 에는 일부만 변경 · 되돌림 · 변경 거절이 들어갑니다. 이 화면은 자동으로 바뀌지 않습니다 — ‘새로고침’ 을 누르세요.</Note>
        </div>
      </div>
    </div>
  );
}
