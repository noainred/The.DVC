/**
 * 서비스별(전 법인) 축 — 사용자 선택 '시안 2: 정체성 A 카탈로그(globalId) × 첫 화면 A 커버리지 매트릭스'(v2.887).
 * v3.101 메뉴 단순화(시안 docs/design/svc-inventory-simplify A안): 왼쪽 열(전역 목록 · ＋ 전역 서비스 · 법인 전용 연결)을 없앴다 —
 *   목록은 매트릭스 행 · '목록' 보기와 같은 것이라 찾기 칸으로 대신하고, 만들기 · 연결 · 수정 · 삭제는 설정 › 전역 서비스로 옮겼다.
 *   칸 값 고르기는 탭 4개 대신 고르기 상자 하나.
 * 매트릭스(행 = 전역 서비스, 열 = 지역별 법인, 칸 = 구성원 수) — 칸·행을 누르면 그 서비스의 법인별 투입 자원 → 그 법인의 구성원.
 */
import React, { useState } from 'react';
import { pressable } from '../../../components/pressable.js';
import { STable } from '../../../components/STable.jsx';
import Select from '../../../components/Select.jsx';
import { Card } from '../shared.jsx';
import { TierBadge, UsagePair, BackupCell, MembersPanel } from './parts.jsx';
import { matrixColumns, numText, gbText, faultsView, MATRIX_MODES, matrixCellValue, regionCell, cellUnknown, heldText, backupFailOf, partialText, allocUnknownText, svcInvHashOf } from '../svcInventoryText.js';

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
/** 찾기 — 전역 서비스 이름 · 전역 담당자 · 연결된 법인 서비스 이름(대소문자 무시). */
const matchGlobal = (g, needle) => !needle || [g.name, g.owner, ...(g.services || []).map((x) => x.name)].some((t) => String(t || '').toLowerCase().includes(needle));

export default function GlobalAxis({ d, regionOf, corpName, gsel, setGsel, gcorp, setGcorp, reloadKey }) {
  const [first, setFirst] = useState('matrix');
  const [mode, setMode] = useState('n');                      // 매트릭스 칸 모드(5차 M9)
  const [folded, setFolded] = useState(() => new Set());     // 접은 지역 — 28열이면 1440px 에 다 안 보인다
  const [gq, setGq] = useState('');
  const fold = (r) => setFolded((s0) => { const n = new Set(s0); if (n.has(r)) n.delete(r); else n.add(r); return n; });
  const allGlobals = d.global?.globals || [];
  const needle = gq.trim().toLowerCase();
  const globals = needle ? allGlobals.filter((g) => matchGlobal(g, needle)) : allGlobals;
  const cells = d.global?.cells || {};
  const unlinked = d.global?.unlinked || [];
  const faultsOn = !!d.meta?.faults?.available;
  const cols = matrixColumns(d.corps, regionOf);
  const sel = allGlobals.find((g) => g.id === gsel) || null;
  const pick = (gid, corp = '') => { setGsel(gid); setGcorp(corp); };
  const setLink = <a className="svcinv-a" href={svcInvHashOf('settings', 'globals')}>설정 › 전역 서비스</a>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      <div className="card flex wrap gap" style={{ padding: '10px 14px', alignItems: 'center' }}>
        <b>서비스별(전 법인)</b>{sel ? <><span className="muted">›</span><b style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{sel.name}</b>{gcorp ? <><span className="muted">›</span><span>{gcorp === ALL_CORPS ? '전 법인 구성원' : corpName(gcorp)}</span></> : null}</> : (
          <span className="muted" style={{ fontSize: 12 }}>전역 서비스 {allGlobals.length}개{unlinked.length ? <> · 법인 전용 {unlinked.length}개(전역 연결 없음 — {setLink}에서 연결)</> : null}</span>
        )}
        <span style={{ flex: 1 }} />
        {!sel ? (
          <>
            {allGlobals.length > 1 ? <input className="input" type="search" value={gq} onChange={(e) => setGq(e.target.value)} placeholder="서비스 · 담당자 찾기" aria-label="전역 서비스 찾기" style={{ minWidth: 0, flex: '1 1 180px', maxWidth: 260 }} /> : null}
            <div className="tabs" style={{ marginLeft: 0 }}>
              <button type="button" className={`tab${first === 'matrix' ? ' active' : ''}`} onClick={() => setFirst('matrix')}>커버리지 매트릭스</button>
              <button type="button" className={`tab${first === 'list' ? ' active' : ''}`} onClick={() => setFirst('list')}>목록</button>
            </div>
          </>
        ) : <button type="button" className="logout-btn" style={btn} onClick={() => pick('')}>← 전체</button>}
      </div>

      {!sel && !allGlobals.length ? (
        <div className="card muted" style={{ padding: 16, fontSize: 13 }}>전역 서비스가 아직 없습니다 — {d.canFleet ? <>{setLink}에서 만들고 법인 서비스를 연결하면 여기에 행이 생깁니다.</> : '전체 범위 관리자가 만듭니다.'}</div>
      ) : null}
      {!sel && allGlobals.length && !globals.length ? <div className="card muted" style={{ padding: 16, fontSize: 13 }}>‘{gq.trim()}’ 에 맞는 전역 서비스가 없습니다.</div> : null}

      {!sel && first === 'matrix' && globals.length ? (
        <div className="card" style={{ minWidth: 0 }}>
          <div className="flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', borderBottom: '1px solid var(--border)' }}>
            <span className="muted" style={{ fontSize: 12 }}>칸 값</span>
            <Select className="select" sort={false} value={mode} onChange={(e) => setMode(e.target.value)} style={{ maxWidth: 160 }} aria-label="칸에 보일 값">
              {MATRIX_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
            {cols.length > 1 ? <button type="button" className="logout-btn" style={btn} onClick={() => setFolded(folded.size === cols.length ? new Set() : new Set(cols.map((g) => g.region)))}>{folded.size === cols.length ? '지역 모두 펼치기' : '지역 모두 접기'}</button> : null}
          </div>
          <div className="muted" style={{ padding: '6px 14px', fontSize: 12, borderBottom: '1px solid var(--border)' }}>행 = 전역 서비스 · 열 = 법인(지역별 — 지역 이름을 누르면 접어 합계 한 칸) · {MODE_LEGEND[mode]} · ? = 지금 읽지 못한 법인 · – = 없음 · 칸을 누르면 그 법인의 구성원</div>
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
        </div>
      ) : null}

      {!sel && first === 'list' && globals.length ? (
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

      {sel ? <GlobalDetail key={sel.id} g={sel} d={d} corpName={corpName} gcorp={gcorp} setGcorp={setGcorp} faultsOn={faultsOn} reloadKey={reloadKey} /> : null}
    </div>
  );
}

function GlobalDetail({ g, d, corpName, gcorp, setGcorp, faultsOn, reloadKey }) {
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
      <div className="card flex wrap gap" style={{ padding: '8px 14px', alignItems: 'center', minWidth: 0 }}>
        <span className="muted" style={{ fontSize: 12, flex: '1 1 240px', minWidth: 0, overflowWrap: 'anywhere' }}>전역 서비스 <b>{g.name}</b> · 등급 {g.tier} · 담당 {g.owner || '미지정'}{g.note ? ` · ${g.note}` : ''}</span>
        {d.canFleet ? <a className="svcinv-a" href={svcInvHashOf('settings', 'globals')} style={{ fontSize: 12 }}>설정 › 전역 서비스에서 수정 · 삭제</a> : null}
      </div>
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
