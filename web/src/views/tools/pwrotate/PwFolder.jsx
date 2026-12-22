/** VM 폴더 — vCenter 처럼 폴더 나무로 VM 을 보고, VM 별 비밀번호 상태를 확인하고, 폴더 단위로 회차(사전 점검 · 시험 포함)를 만든다(v3.92). */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import Select from '../../../components/Select.jsx';
import { fetchJson } from '../../../api.js';
import { ErrorBox } from '../../../components/ui.jsx';
import { STable } from '../../../components/STable.jsx';
import { findFolder, fmtTs, folderCounts, folderRows, folderTree, reasonLabel, rowStatus } from './pwText.js';
import { Badge, Note, StaleNote, boxStyle, rowStyle } from './pwCommon.jsx';

const SHOW_LIMIT = 100;

function Node({ node, depth, open, onToggle, sel, onSel }) {
  const kids = [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
  const isOpen = open.has(node.path);
  return (
    <>
      <div onClick={() => onSel(node.path)} role="treeitem" aria-selected={sel === node.path} aria-expanded={kids.length ? isOpen : undefined}
        style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, padding: '5px 6px', paddingLeft: 6 + depth * 16, cursor: 'pointer', borderRadius: 6, background: sel === node.path ? 'var(--panel-2)' : undefined, minWidth: 0 }}>
        <button type="button" aria-label={isOpen ? '접기' : '펼치기'} onClick={(e) => { e.stopPropagation(); onToggle(node.path); }} disabled={!kids.length}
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
  const tree = useMemo(() => folderTree((data?.rows || []).filter((r) => r.key.startsWith('vm:') && r.corp === curVc)), [data, curVc]);
  const node = findFolder(tree, sel) || tree;
  const rows = useMemo(() => folderRows(node), [node]);

  if (err && !data) return <ErrorBox message={err} />;
  if (!data) return <div className="card muted">VM 목록을 읽는 중…</div>;
  if (!vcs.length) return <div className="card muted">vCenter 에서 받은 VM 이 없습니다.</div>;
  const usable = rows.filter((r) => r.channel !== 'none').length;
  const toggle = (p) => setOpen((s) => { const n = new Set(s); if (n.has(p)) n.delete(p); else n.add(p); return n; });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <StaleNote error={err} />
      <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
        <label className="muted" style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>법인(vCenter)
          <Select className="input" value={curVc} onChange={(e) => { setVc(e.target.value); setSel(''); setOpen(new Set([''])); }} style={{ maxWidth: '100%', minWidth: 0 }}>
            {vcs.map((v) => <option key={v.id} value={v.id}>{v.name} — VM {v.n}대</option>)}
          </Select>
        </label>
        <button type="button" className="btn" onClick={() => setTick((n) => n + 1)}>새로고침</button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-start', minWidth: 0 }}>
        <div role="tree" aria-label="VM 폴더" style={{ ...boxStyle, padding: 8, maxHeight: 560, overflow: 'auto', flex: '1 1 280px' }}>
          <Node node={tree} depth={0} open={open} onToggle={toggle} sel={sel} onSel={setSel} />
        </div>
        <div style={{ ...boxStyle, display: 'flex', flexDirection: 'column', gap: 10, flex: '3 1 420px', minWidth: 0 }} data-pw-folder-detail="">
          <div style={{ ...rowStyle, justifyContent: 'space-between' }}>
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}><b>{sel || '(최상위)'}</b> <span className="muted" style={{ fontSize: 12 }}>하위 포함 VM {rows.length}대 · 통로 있는 VM {usable}대</span></div>
            <button type="button" className="login-btn" disabled={!usable} onClick={() => onNew({ kind: 'os', folder: { vcenterId: curVc, path: sel }, label: '' })} style={{ minHeight: 36, width: 'auto', padding: '0 14px' }}
              title="이 폴더(하위 포함)만 대상으로 새 회차를 만듭니다 — 사전 점검 · 시험 변경 · 단계 확대는 전체 회차와 같습니다">이 폴더로 회차 만들기</button>
          </div>
          <div style={rowStyle}>{folderCounts(node.by).map((c) => <Badge key={c.k} tone={c.tone}>{c.label} {c.n}</Badge>)}</div>
          <STable minWidth={760} limit={SHOW_LIMIT}>
            <thead><tr><th>VM</th><th>주소</th><th>종류</th><th>전원 · Tools</th><th>비밀번호 상태</th><th>회차</th><th>마지막 변경</th><th>폴더</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const st = rowStatus(r, labels.state);
                return (
                  <tr key={r.key}>
                    <td style={{ overflowWrap: 'anywhere' }}>{r.name}</td><td>{r.ip || '—'}</td><td>{labels.kind[r.kind] || r.kind}</td>
                    <td>{r.channel === 'none' ? <span title={r.noChannelText} style={{ color: 'var(--amber)' }}>{r.noChannelText || '통로 없음'}</span> : '켜짐 · 동작'}</td>
                    <td data-sort={st.k}><Badge tone={st.tone} title={reasonLabel(labels.reason, r.op?.reason)}>{st.label}</Badge></td>
                    <td style={{ overflowWrap: 'anywhere' }}>{r.op?.campaign || r.ledger?.campaign || '—'}</td>
                    <td data-sort={r.ledger?.changedAt ?? ''}>{fmtTs(r.ledger?.changedAt)}</td>
                    <td style={{ overflowWrap: 'anywhere' }}>{r.vmFolder || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </STable>
          {rows.length > SHOW_LIMIT ? <Note>{rows.length.toLocaleString()}대 가운데 앞 {SHOW_LIMIT}대만 보입니다 — 하위 폴더를 골라 좁히세요.</Note> : null}
          <Note>상태는 돌고 있는 회차가 있으면 그 회차의 상태, 없으면 원장의 마지막 기록입니다. 이 화면은 자동으로 바뀌지 않습니다 — ‘새로고침’ 을 누르세요.</Note>
        </div>
      </div>
    </div>
  );
}
