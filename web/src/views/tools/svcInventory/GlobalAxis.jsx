/**
 * 서비스별(전 법인) 축 — 사용자 선택 '시안 2: 정체성 A 카탈로그(globalId) × 첫 화면 A 커버리지 매트릭스'(v2.887).
 * 왼쪽: 전역 서비스 목록(+ 전체 범위 관리자의 전역 추가) · 법인 전용 서비스(전역 연결 제안 — 이름이 같으면 제안, 다르면 사람이 연결).
 * 오른쪽: 매트릭스(행 = 전역 서비스, 열 = 지역별 법인, 칸 = 구성원 수) — 칸·행을 누르면 그 서비스의 법인별 투입 자원 → 그 법인의 구성원.
 */
import React, { useState } from 'react';
import { pressable } from '../../../components/pressable.js';
import { STable } from '../../../components/STable.jsx';
import Select from '../../../components/Select.jsx';
import { Card } from '../shared.jsx';
import { TierBadge, UsagePair, BackupCell, MembersPanel } from './parts.jsx';
import { matrixColumns, numText, gbText, faultsView, MATRIX_MODES, matrixCellValue, regionCell, cellUnknown, heldText, backupFailOf, partialText, allocUnknownText } from '../svcInventoryText.js';

const btn = { padding: '5px 10px', fontSize: 12, flex: 'none' };
const shortCorp = (n) => String(n || '').replace(/^vcenter-/, '');

function MatrixCell({ c, onClick, faultsOn, mode = 'n' }) {
  if (!c) return <td className="muted" style={{ textAlign: 'center' }}>–</td>;
  if (cellUnknown(c)) {   // 8차 보강 D2: 구성원이 없는데 그 법인을 못 읽음 · 보류 — 0 이 아니다
    const why = c.held ? `이 법인은 ${heldText(c.held)}이라 구성원을 모릅니다` : '이 법인을 지금 읽지 못해 구성원을 모릅니다';
    return <td className="muted" style={{ textAlign: 'center', cursor: 'pointer', whiteSpace: 'nowrap' }} {...pressable(onClick)} data-sort="" title={why}>{c.held ? '…' : '?'}</td>;
  }
  const f = faultsOn && !c.stale ? (c.faults || 0) : null;
  const x = matrixCellValue(c, mode, faultsOn);
  return (
    <td style={{ textAlign: 'center', cursor: 'pointer', fontWeight: 700, whiteSpace: 'nowrap' }} {...pressable(onClick)} data-sort={x?.v ?? ''}
      title={`VM ${c.vm} · 베어메탈 ${c.bm}${c.stale ? ' · 이 법인을 지금 읽지 못해 사용률·장애가 지금 값이 아닙니다' : ''}${f ? ` · 부품 장애 ${f}` : ''}${faultsOn && c.faultsUnknown ? ` · 장애를 못 읽은 서버 ${c.faultsUnknown}` : ''}`}>
      {mode === 'faults' ? (x.v ? <span className="badge red">{x.text}</span> : <span className={x.v == null ? 'muted' : ''}>{x.text}</span>) : x.text}
      {c.stale ? <span className="muted" title="지금 읽지 못함">?</span> : c.held ? <span className="muted" title={`이 법인은 ${heldText(c.held)}이라 VM 이 빠져 있습니다(베어메탈만 셈)`}>?</span> : null}
      {mode === 'n' && f ? <span className="badge red" style={{ marginLeft: 4 }}>{f}</span> : null}
    </td>
  );
}
/** 접은 지역 한 칸 — 법인 칸들을 모은 값(구성원·장애·vCPU 합 · CPU 는 Σ사용÷Σ용량). */
function RegionCell({ list, mode, faultsOn }) {
  const x = regionCell(list, mode, faultsOn);
  if (!x) return <td className="muted" style={{ textAlign: 'center', borderLeft: '1px solid var(--border)' }}>–</td>;
  return (
    <td style={{ textAlign: 'center', fontWeight: 700, whiteSpace: 'nowrap', borderLeft: '1px solid var(--border)', background: 'var(--panel-2)' }} data-sort={x.v ?? ''}
      title={`지역 합계 · 법인 ${x.corps}곳${x.stale ? ` · 지금 읽지 못한 법인 ${x.stale}곳은 CPU·장애에서 뺐습니다` : ''}${x.held ? ` · 첫 수집 전 · 꺼진 법인 ${x.held}곳은 구성원을 모릅니다` : ''}${x.unknown ? ` · 장애를 못 읽은 서버 ${x.unknown}` : ''}`}>
      {mode === 'faults' && x.v ? <span className="badge red">{x.text}</span> : x.text}{x.stale || x.held ? <span className="muted">?</span> : null}
    </td>
  );
}
const MODE_LEGEND = { n: '칸 = 구성원 수(붉은 배지 = 열린 부품 장애)', faults: '칸 = 열린 부품 장애(구성원 + 영향 호스트 · ‘+?’ = 장애를 못 읽은 서버가 있음)', cpu: '칸 = CPU 가중 사용률(Σ사용÷Σ용량 · 꺼진 VM·못 읽은 서버 제외)', vcpu: '칸 = vCPU 할당 합(투입 자원)' };

/** 전역 서비스 상세에서 '전 법인 구성원 모두 보기' 를 고른 상태(법인 id 와 겹치지 않는 표지 — 법인 행 선택은 그대로 둔다). */
const ALL_CORPS = '*';

export default function GlobalAxis({ d, regionOf, corpName, writableOf, op, busy, gsel, setGsel, gcorp, setGcorp, reloadKey }) {
  const [first, setFirst] = useState('matrix');
  const [mode, setMode] = useState('n');                      // 매트릭스 칸 모드(5차 M9)
  const [folded, setFolded] = useState(() => new Set());     // 접은 지역 — 28열이면 1440px 에 다 안 보인다
  const fold = (r) => setFolded((s0) => { const n = new Set(s0); if (n.has(r)) n.delete(r); else n.add(r); return n; });
  const [ng, setNg] = useState({ name: '', tier: '2', owner: '' });
  const [adding, setAdding] = useState(false);   // '＋ 전역 서비스' 를 눌렀을 때만 입력칸을 연다(예약 2 — 법인 축의 '＋ 폴더'·'＋ 서비스' 와 같은 방식)
  const [linkPick, setLinkPick] = useState({});
  const globals = d.global?.globals || [];
  const cells = d.global?.cells || {};
  const unlinked = d.global?.unlinked || [];
  const faultsOn = !!d.meta?.faults?.available;
  const cols = matrixColumns(d.corps, regionOf);
  const sel = globals.find((g) => g.id === gsel) || null;
  const pick = (gid, corp = '') => { setGsel(gid); setGcorp(corp); };

  return (
    <div className="svcinv-layout">
        {/* 왼쪽: 전역 서비스 목록 */}
        <div className="card" style={{ alignSelf: 'start', minWidth: 0 }}>
          <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
            <b>전역 서비스</b><span className="muted" style={{ fontSize: 12 }}>{globals.length}개{unlinked.length ? ` · 법인 전용 ${unlinked.length}` : ''}</span>
          </div>
          {!globals.length ? <div className="muted" style={{ padding: 12, fontSize: 13 }}>전역 서비스가 아직 없습니다. {d.canFleet ? '아래에서 만들고, 법인 서비스를 연결하십시오.' : '전체 범위 관리자가 만듭니다.'}</div> : null}
          {globals.map((g) => (
            <div key={g.id} {...pressable(() => pick(gsel === g.id ? '' : g.id))} aria-current={gsel === g.id ? 'true' : undefined} title={g.name} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 12px', cursor: 'pointer', minWidth: 0, background: gsel === g.id ? 'rgba(59,130,246,.18)' : undefined }}>
              <TierBadge tier={g.tier} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <b style={{ display: 'block', overflowWrap: 'anywhere' }}>{g.name}</b>
                <span className="muted" style={{ fontSize: 11 }}>{g.corps.length}법인 · {g.stat.n.total}대{partialText(g.partial) ? <span title={`${partialText(g.partial)} — 합계가 지금 값이 아니거나 빠진 법인이 있습니다`}> · 일부 모름</span> : null}{faultsOn && (g.stat.faults.member + g.stat.faults.host) ? <span style={{ color: 'var(--red)' }}> · 장애 {g.stat.faults.member + g.stat.faults.host}</span> : null}</span>
              </span>
            </div>
          ))}
          {d.canFleet ? (
            <div className="flex wrap gap" style={{ padding: '10px 12px', borderTop: '1px solid var(--border)', alignItems: 'center' }}>
              {!adding ? <button type="button" className="logout-btn" style={btn} onClick={() => setAdding(true)}>＋ 전역 서비스</button> : (
                <>
                  <input className="input" autoFocus value={ng.name} onChange={(e) => setNg({ ...ng, name: e.target.value })} placeholder="새 전역 서비스(예: DB)" style={{ minWidth: 0, flex: '1 1 140px' }} />
                  <Select className="select" sort={false} value={ng.tier} onChange={(e) => setNg({ ...ng, tier: e.target.value })} style={{ maxWidth: 90 }} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
                  <input className="input" value={ng.owner} onChange={(e) => setNg({ ...ng, owner: e.target.value })} placeholder="전역 담당자" style={{ minWidth: 0, flex: '1 1 140px' }} />
                  <button type="button" className="login-btn" style={btn} disabled={busy || !ng.name.trim()} onClick={async () => { const r = await op({ op: 'global.add', name: ng.name, tier: Number(ng.tier), owner: ng.owner }, `전역 서비스 ‘${ng.name}’ 을 만들었습니다.`); if (r) { setNg({ name: '', tier: '2', owner: '' }); setAdding(false); } }}>추가</button>
                  <button type="button" className="logout-btn" style={btn} onClick={() => { setAdding(false); setNg({ name: '', tier: '2', owner: '' }); }}>취소</button>
                </>
              )}
            </div>
          ) : null}
          {unlinked.length ? (
            <div style={{ borderTop: '1px solid var(--border)' }}>
              <div className="muted" style={{ padding: '8px 12px 4px', fontSize: 12 }}>그 법인에만 있는 서비스(전역 연결 없음){unlinked.some((u) => u.suggest) ? ' · 이름이 같은 전역이 있으면 제안합니다' : ''}</div>
              {unlinked.slice(0, 200).map((u) => {
                const can = writableOf(u.corp);
                const k = u.id; const v = linkPick[k] ?? (u.suggest || '');
                return (
                  <div key={k} className="flex wrap gap" style={{ padding: '5px 12px', alignItems: 'center', fontSize: 12 }}>
                    <span style={{ flex: 1, minWidth: 120, overflowWrap: 'anywhere' }}><b>{u.name}</b> <span className="muted">· {corpName(u.corp)} · {u.n}대</span></span>
                    {can && globals.length ? (
                      <>
                        <Select className="select" value={v} onChange={(e) => setLinkPick((p) => ({ ...p, [k]: e.target.value }))} style={{ maxWidth: 150, padding: '3px 6px', fontSize: 12 }} aria-label="전역 서비스">
                          <option value="">전역에 연결…</option>{globals.map((g) => <option key={g.id} value={g.id}>{g.name}{u.suggest === g.id ? ' (제안)' : ''}</option>)}
                        </Select>
                        <button type="button" className="logout-btn" style={btn} disabled={busy || !v} onClick={() => op({ op: 'service.update', corp: u.corp, id: u.id, globalId: v }, `‘${u.name}’(${corpName(u.corp)}) 을 전역 ‘${globals.find((g) => g.id === v)?.name}’ 에 연결했습니다.`)}>연결</button>
                      </>
                    ) : null}
                  </div>
                );
              })}
              {unlinked.length > 200 ? <div className="muted" style={{ padding: '4px 12px 8px', fontSize: 12 }}>… 외 {unlinked.length - 200}개(법인별 인프라 축에서 서비스를 고르고 ‘⚙ 설정’ 을 눌러도 연결할 수 있습니다)</div> : null}
            </div>
          ) : null}
        </div>

        {/* 오른쪽: 매트릭스 / 목록 / 선택한 서비스 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          <div className="card flex wrap gap" style={{ padding: '10px 14px', alignItems: 'center' }}>
            <b>서비스별(전 법인)</b>{sel ? <><span className="muted">›</span><b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{sel.name}</b>{gcorp ? <><span className="muted">›</span><span>{gcorp === ALL_CORPS ? '전 법인 구성원' : corpName(gcorp)}</span></> : null}</> : null}
            <span style={{ flex: 1 }} />
            {!sel ? (
              <div className="tabs" style={{ marginLeft: 0 }}>
                <button type="button" className={`tab${first === 'matrix' ? ' active' : ''}`} onClick={() => setFirst('matrix')}>커버리지 매트릭스</button>
                <button type="button" className={`tab${first === 'list' ? ' active' : ''}`} onClick={() => setFirst('list')}>목록</button>
              </div>
            ) : <button type="button" className="logout-btn" style={btn} onClick={() => pick('')}>← 전체</button>}
          </div>

          {!sel && first === 'matrix' ? (
            <div className="card" style={{ minWidth: 0 }}>
              <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
                <div className="tabs" style={{ marginLeft: 0 }} role="group" aria-label="칸에 보일 값">
                  {MATRIX_MODES.map(([k, l]) => <button key={k} type="button" className={`tab${mode === k ? ' active' : ''}`} aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}
                </div>
                {cols.length > 1 ? <button type="button" className="logout-btn" style={btn} onClick={() => setFolded(folded.size === cols.length ? new Set() : new Set(cols.map((g) => g.region)))}>{folded.size === cols.length ? '지역 모두 펼치기' : '지역 모두 접기'}</button> : null}
              </div>
              <div className="muted" style={{ padding: '6px 14px', fontSize: 12, borderBottom: '1px solid var(--border)' }}>행 = 전역 서비스 · 열 = 법인(지역별 — 지역 이름을 누르면 접어 합계 한 칸) · {MODE_LEGEND[mode]} · ? = 지금 읽지 못한 법인 · – = 없음 · 칸을 누르면 그 법인의 구성원</div>
              {!globals.length ? <div className="muted" style={{ padding: 16 }}>전역 서비스를 만들고 법인 서비스를 연결하면 여기에 행이 생깁니다.</div> : (
                <STable className="table svcinv-t" minWidth={Math.max(560, 200 + cols.reduce((a, g) => a + (folded.has(g.region) ? 1 : g.corps.length), 0) * 56)} sortable={false}>
                  <thead>
                    {/* 법인 수·합계는 등급 바로 뒤 — 28열 매트릭스 끝에 두면 1440px 에서 가로 스크롤 뒤로 숨는다(실측). */}
                    <tr><th rowSpan={2} className="svcinv-stick">서비스</th><th rowSpan={2}>등급</th><th rowSpan={2} title="이 전역 서비스가 연결된 법인 수">법인</th><th rowSpan={2}>합계</th>{cols.map((g) => (
                      <th key={g.region} colSpan={folded.has(g.region) ? 1 : g.corps.length} style={{ textAlign: 'center', background: 'var(--panel-2)', padding: 0 }}>
                        <button type="button" onClick={() => fold(g.region)} aria-expanded={!folded.has(g.region)} title={folded.has(g.region) ? '펼쳐 법인별로 봅니다' : '접어 지역 합계 한 칸으로 봅니다'}
                          style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', fontWeight: 700, cursor: 'pointer', padding: '7px 6px', width: '100%' }}>{folded.has(g.region) ? '▸' : '▾'} {g.region}{folded.has(g.region) ? ` (${g.corps.length})` : ''}</button>
                      </th>))}</tr>
                    <tr>{cols.flatMap((g) => (folded.has(g.region) ? [<th key={`r:${g.region}`} style={{ textAlign: 'center', fontSize: 11 }}>합계</th>]
                      : g.corps.map((c) => <th key={c.vcenterId} title={c.name} style={{ textAlign: 'center', fontSize: 11 }}>{shortCorp(c.name).replace(/-0?1$/, '')}</th>)))}</tr>
                  </thead>
                  <tbody>{globals.map((g) => (
                    <tr key={g.id}>
                      <td className="svcinv-stick"><b style={{ cursor: 'pointer' }} {...pressable(() => pick(g.id))}>{g.name}</b></td><td><TierBadge tier={g.tier} /></td>
                      <td style={{ textAlign: 'center' }}>{g.corps.length}</td><td style={{ textAlign: 'center', borderRight: '1px solid var(--border)' }} title={partialText(g.partial) ? `${partialText(g.partial)} — 합계가 지금 값이 아니거나 빠진 법인이 있습니다` : undefined}><b>{g.stat.n.total}</b>{partialText(g.partial) ? <span className="muted">+?</span> : null}</td>
                      {cols.flatMap((col) => (folded.has(col.region)
                        ? [<RegionCell key={`r:${col.region}`} list={col.corps.map((c) => cells[g.id]?.[c.vcenterId])} mode={mode} faultsOn={faultsOn} />]
                        : col.corps.map((c) => <MatrixCell key={c.vcenterId} c={cells[g.id]?.[c.vcenterId]} faultsOn={faultsOn} mode={mode} onClick={() => pick(g.id, c.vcenterId)} />)))}
                    </tr>
                  ))}</tbody>
                </STable>
              )}
            </div>
          ) : null}

          {!sel && first === 'list' ? (
            <div className="card" style={{ minWidth: 0 }}>
              <STable className="table svcinv-t" minWidth={760}>
                <thead><tr><th>서비스</th><th>등급</th><th>법인</th><th>구성원</th><th>vCPU</th><th>VM 메모리</th><th>스토리지</th><th>BM 코어</th><th>부품 장애</th><th>못 읽음</th></tr></thead>
                <tbody>{globals.map((g) => { const s = g.stat; const fv = faultsView(s.faults, faultsOn); return (
                  <tr key={g.id} {...pressable(() => pick(g.id))} style={{ cursor: 'pointer' }}>
                    <td data-sort={g.name}><b>{g.name}</b><div className="svcinv-sub">{g.owner ? `담당 ${g.owner}` : '전역 담당자 미지정'}</div></td><td data-sort={g.tier}><TierBadge tier={g.tier} /></td>
                    <td data-sort={g.corps.length}>{g.corps.length}</td><td data-sort={s.n.total} style={{ whiteSpace: 'nowrap' }}><b>{s.n.total}</b><div className="svcinv-sub">VM {s.n.vm} · BM {s.n.bm}</div></td>
                    <td data-sort={s.alloc.vcpu}>{numText(s.alloc.vcpu)}</td><td data-sort={s.alloc.vmMemGB}>{gbText(s.alloc.vmMemGB)}</td><td data-sort={s.alloc.storageGB}>{gbText(s.alloc.storageGB)}</td><td data-sort={s.alloc.bmCores}>{numText(s.alloc.bmCores)}</td>
                    <td data-sort={fv ? fv.total : ''}>{fv ? (fv.total ? <span className="badge red">{fv.total}</span> : <span className="muted">0</span>) : <span className="muted">—</span>}</td>
                    <td data-sort={s.usage.unread + s.usage.stale}>{s.usage.unread + s.usage.stale ? <span className="badge amber">{s.usage.unread + s.usage.stale}</span> : <span className="muted">0</span>}</td>
                  </tr>); })}</tbody>
              </STable>
              <div className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>vCPU·메모리·스토리지 = 할당 합계(투입된 자원). 사용률을 못 읽은 서버도 할당에는 들어갑니다(할당은 스냅샷 값).</div>
            </div>
          ) : null}

          {sel ? <GlobalDetail key={sel.id} g={sel} d={d} corpName={corpName} gcorp={gcorp} setGcorp={setGcorp} faultsOn={faultsOn} reloadKey={reloadKey} op={op} busy={busy} onRemoved={() => pick('')} /> : null}
        </div>
    </div>
  );
}

/**
 * 전역 서비스 수정·삭제(예약 1-a) — 전체 범위 관리자만(서버 FLEET_OPS 와 같은 게이트 · 화면은 d.canFleet).
 * 삭제는 연결된 법인 서비스 수를 먼저 보이고 확인한다 — 법인 서비스·구성원·규칙은 그대로 남고 전역 연결만 풀린다(global.remove).
 */
function GlobalEdit({ g, op, busy, onRemoved }) {
  const [mode, setMode] = useState('');   // '' | 'edit' | 'remove'
  const [v, setV] = useState({ name: g.name, tier: String(g.tier), owner: g.owner || '', note: g.note || '' });
  if (mode === 'edit') {
    return (
      <div className="flex wrap gap" style={{ flex: '1 1 100%', alignItems: 'center', minWidth: 0 }}>
        <input className="input" autoFocus value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="전역 서비스명" aria-label="전역 서비스명" style={{ minWidth: 0, flex: '1 1 160px' }} />
        <Select className="select" sort={false} value={v.tier} onChange={(e) => setV({ ...v, tier: e.target.value })} style={{ maxWidth: 90 }} aria-label="등급"><option value="1">등급 1</option><option value="2">등급 2</option><option value="3">등급 3</option></Select>
        <input className="input" value={v.owner} onChange={(e) => setV({ ...v, owner: e.target.value })} placeholder="전역 담당자" aria-label="전역 담당자" style={{ minWidth: 0, flex: '1 1 140px' }} />
        <input className="input" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} placeholder="메모" aria-label="메모" style={{ minWidth: 0, flex: '2 1 200px' }} />
        <button type="button" className="login-btn" style={btn} disabled={busy || !v.name.trim()} onClick={async () => { const r = await op({ op: 'global.update', id: g.id, name: v.name, tier: Number(v.tier), owner: v.owner, note: v.note }, `전역 서비스 ‘${v.name}’ 을(를) 저장했습니다.`); if (r) setMode(''); }}>저장</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => { setMode(''); setV({ name: g.name, tier: String(g.tier), owner: g.owner || '', note: g.note || '' }); }}>취소</button>
      </div>
    );
  }
  if (mode === 'remove') {
    const n = g.services?.length || 0;
    return (
      <div className="flex wrap gap" style={{ flex: '1 1 100%', alignItems: 'center', minWidth: 0, padding: '6px 8px', border: '1px solid var(--amber)', borderRadius: 6 }}>
        <span style={{ fontSize: 13, flex: '1 1 260px', minWidth: 0, overflowWrap: 'anywhere' }}>전역 서비스 <b>{g.name}</b> 을(를) 지웁니다 — 연결된 법인 서비스 <b>{n}</b>개는 그대로 남고 전역 연결만 풀립니다(구성원·규칙·고정은 바뀌지 않습니다).</span>
        <button type="button" className="login-btn" style={btn} disabled={busy} onClick={async () => { const r = await op({ op: 'global.remove', id: g.id }, `전역 서비스 ‘${g.name}’ 을(를) 지웠습니다(법인 서비스 ${n}개는 연결만 풀림).`); if (r) onRemoved(); }}>지우기</button>
        <button type="button" className="logout-btn" style={btn} onClick={() => setMode('')}>취소</button>
      </div>
    );
  }
  return (
    <span className="flex wrap gap">
      <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setMode('edit')}>수정</button>
      <button type="button" className="logout-btn" style={btn} disabled={busy} onClick={() => setMode('remove')}>삭제…</button>
    </span>
  );
}

function GlobalDetail({ g, d, corpName, gcorp, setGcorp, faultsOn, reloadKey, op, busy, onRemoved }) {
  const s = g.stat;
  const cells = d.global.cells[g.id] || {};
  const unread = s.usage.unread + s.usage.stale;
  const staleCorps = g.corps.filter((c) => cells[c]?.stale).length;
  const heldCorps = g.corps.filter((c) => cells[c]?.held).length;   // 8차 보강 D2: 첫 수집 전 · 꺼진 법인
  const fv = faultsView(s.faults, faultsOn);
  const bf = backupFailOf(s.backup, d.meta?.backup);   // 8차 보강 W10: Bareos 미사용 · 못 읽음은 0 이 아니다
  const failSum = fv && bf.fail != null ? fv.total + bf.fail : fv && bf.na ? fv.total : null;
  return (
    <>
      {d.canFleet ? (
        <div className="card flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', minWidth: 0 }}>
          <span className="muted" style={{ fontSize: 12, flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}>전역 서비스 <b>{g.name}</b> · 등급 {g.tier} · 담당 {g.owner || '미지정'}{g.note ? ` · ${g.note}` : ''}</span>
          <GlobalEdit g={g} op={op} busy={busy} onRemoved={onRemoved} />
        </div>
      ) : null}
      <div className="kpis" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
        <Card label="법인" value={g.corps.length} meta={g.corps.length ? `${g.corps.slice(0, 4).map((c) => shortCorp(corpName(c))).join(' · ')}${g.corps.length > 4 ? ` 외 ${g.corps.length - 4}` : ''}` : '연결된 법인 없음'} />
        <Card label="구성원" value={s.n.total} meta={`VM ${s.n.vm} · 베어메탈 ${s.n.bm} · 영향 호스트 ${s.hosts}`} />
        <Card label="vCPU 합" value={numText(s.alloc.vcpu)} meta={`베어메탈 코어 ${numText(s.alloc.bmCores)} 별도${allocUnknownText([['vCPU', s.alloc.vcpuUnknown], ['코어', s.alloc.bmCapUnknown]])}`} />
        <Card label="메모리" value={gbText((s.alloc.vmMemGB || 0) + (s.alloc.bmMemGB || 0))} meta={`VM 할당 ${gbText(s.alloc.vmMemGB)} · 베어메탈 ${gbText(s.alloc.bmMemGB)}${allocUnknownText([['VM', s.alloc.vmMemUnknown], ['베어메탈', s.alloc.bmMemUnknown]])}`} />
        <Card label="스토리지" value={gbText(s.alloc.storageGB)} meta={s.alloc.storageUnknown ? `VM 할당 · 모름 ${s.alloc.storageUnknown}대` : 'VM 할당(스냅샷)'} />
        <Card label="장애·백업 실패" value={failSum == null ? '—' : failSum} accent={(fv?.total || bf.fail) ? 'var(--red)' : undefined}
          meta={`${fv ? `부품 장애 ${fv.member}+호스트 ${fv.host}` : '부품 장애 수를 모릅니다'} · ${bf.na ? '백업 해당 없음(Bareos 미사용)' : bf.fail == null ? '백업 결과 모름(Bareos 원장을 못 읽음)' : `백업 실패·지연 ${bf.fail}${bf.unknown ? ` · 모름 ${bf.unknown}대` : ''}`}`} />
        <Card label="제외" value={unread + staleCorps + heldCorps} accent={unread + staleCorps + heldCorps ? 'var(--amber)' : undefined} meta={`사용률 못 읽음·오래됨 ${unread}대${staleCorps ? ` · 지금 못 읽는 법인 ${staleCorps}` : ''}${heldCorps ? ` · 첫 수집 전 · 꺼진 법인 ${heldCorps}(구성원을 모름)` : ''}`} />
      </div>
      <div className="card" style={{ minWidth: 0 }}>
        <div className="flex wrap gap" style={{ padding: '10px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center' }}>
          <b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{g.name} — 법인별 투입 자원</b><span className="muted" style={{ fontSize: 12 }}>전역 담당자 {g.owner || '미지정'} · 행을 누르면 그 법인의 구성원·영향 호스트</span>
          <span style={{ flex: 1 }} />
          {g.corps.length ? (
            <button type="button" className="logout-btn" aria-pressed={gcorp === ALL_CORPS}
              style={gcorp === ALL_CORPS ? { ...btn, borderColor: 'var(--accent)', color: 'var(--accent)', background: 'rgba(59,130,246,.12)' } : btn}
              title="이 서비스에 속한 서버(VM·베어메탈)를 법인을 가리지 않고 한 표로 봅니다 — 보이는 범위의 법인만"
              onClick={() => setGcorp(gcorp === ALL_CORPS ? '' : ALL_CORPS)}>전 법인 구성원 모두 보기 · {s.n.total}대</button>
          ) : null}
        </div>
        <STable className="table svcinv-t" minWidth={720}>
          <thead><tr><th>법인</th><th title="VM·베어메탈 · 호스트 = 구성원 VM 이 올라간 ESXi 호스트 수(파생)">구성원</th><th>vCPU</th><th>메모리 GB</th><th>스토리지 GB</th><th title="Σ(사용률×용량)÷Σ용량">사용률</th><th>부품 장애</th><th>백업 24h</th></tr></thead>
          <tbody>{g.corps.map((c) => {
            const x = cells[c]; const ls = g.services.find((y) => y.corp === c);
            const unk = cellUnknown(x);   // 8차 보강 D2: 구성원을 모르는 법인 — 할당 · 장애도 0 이 아니라 '—'
            const fx = x && faultsOn && !x.stale && !unk ? x.faults : null;
            const memSum = unk ? null : (x?.alloc?.vmMemGB || 0) + (x?.alloc?.bmMemGB || 0);
            const a = x?.empty ? { vcpu: 0, storageGB: 0 } : x?.alloc;   // 빈 칸은 짧은 형태(집계 없음 — 구성원 0)
            return (
              <tr key={c} {...pressable(() => setGcorp(gcorp === c ? '' : c))} aria-current={gcorp === c ? 'true' : undefined} style={{ cursor: 'pointer', background: gcorp === c ? 'rgba(59,130,246,.10)' : undefined }}>
                <td data-sort={corpName(c)} title={corpName(c)}>
                  <b>{shortCorp(corpName(c))}</b>{ls && ls.name.toLowerCase() !== g.name.toLowerCase() ? <span className="badge purple" style={{ marginLeft: 4 }} title="전역 이름과 다름 — 사람이 연결">연결</span> : null}
                  <div className="svcinv-sub">{ls?.name || '—'} · {ls?.owner || '담당자 미지정'}</div>
                </td>
                <td data-sort={x && !cellUnknown(x) ? x.vm + x.bm : ''} style={{ whiteSpace: 'nowrap' }}>{cellUnknown(x) ? <span className="muted" title={x.held ? `이 법인은 ${heldText(x.held)}이라 구성원을 모릅니다` : '이 법인을 지금 읽지 못해 구성원을 모릅니다'}>{x.held ? heldText(x.held) : '지금 못 읽음'}</span>
                  : <><b>VM {x?.vm ?? 0}</b><span className="muted"> · </span><b>BM {x?.bm ?? 0}</b><div className="svcinv-sub">호스트 {x?.hosts ?? 0}{x?.held ? ` · ${heldText(x.held)}(VM 빠짐)` : ''}</div></>}</td>
                <td data-sort={unk ? '' : (a?.vcpu ?? 0)}>{unk ? <span className="muted">—</span> : numText(a?.vcpu)}</td><td data-sort={memSum ?? ''}>{memSum == null ? <span className="muted">—</span> : numText(memSum)}</td><td data-sort={unk ? '' : (a?.storageGB ?? 0)}>{unk ? <span className="muted">—</span> : numText(a?.storageGB)}</td>
                <td data-sort={x?.stale || unk ? '' : (x?.usage?.cpu ?? '')}>{x?.stale || unk ? <span className="muted" title={unk ? '구성원을 모름' : '지금 읽지 못함'}>—</span> : <UsagePair cpu={x?.usage?.cpu ?? null} mem={x?.usage?.mem ?? null} />}</td>
                <td data-sort={fx ?? ''}>{fx == null ? <span className="muted">—</span> : fx ? <span className="badge red">{fx}</span> : <span className="muted">0</span>}</td>
                <td><BackupCell b={x?.backup} meta={d.meta?.backup} /></td>
              </tr>
            );
          })}</tbody>
        </STable>
        <div className="muted" style={{ padding: '8px 14px', fontSize: 12 }}>vCPU·메모리·스토리지 = 할당 합계 · 사용률은 가중 평균(못 읽은 서버 제외) · 지금 읽지 못한 법인은 사용률·장애가 ‘—’.</div>
      </div>
      {gcorp === ALL_CORPS ? <MembersPanel title={`${g.name} · 전 법인`} sub={`구성원 · 법인 ${g.corps.length}곳`} query={{ global: g.id }} reloadKey={reloadKey} corpName={corpName} />
        : gcorp ? <MembersPanel title={`${g.name} · ${corpName(gcorp)}`} sub="구성원" query={{ global: g.id, corp: gcorp }} reloadKey={reloadKey}
            emptyText={cellUnknown(cells[gcorp]) ? (cells[gcorp].held ? `이 법인은 ${heldText(cells[gcorp].held)}이라 구성원을 아직 모릅니다(없는 것이 아닙니다).` : '이 법인을 지금 읽지 못해 구성원을 모릅니다(없는 것이 아닙니다).') : undefined} /> : null}
    </>
  );
}
