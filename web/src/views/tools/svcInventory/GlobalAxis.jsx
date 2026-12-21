/**
 * 서비스별(전 법인) 축 — 사용자 선택 '시안 2: 정체성 A 카탈로그(globalId) × 첫 화면 A 커버리지 매트릭스'(v2.887).
 * v3.101 메뉴 단순화(시안 docs/design/svc-inventory-simplify A안): 왼쪽 열(전역 목록 · ＋ 전역 서비스 · 법인 전용 연결)을 없앴다 —
 *   만들기 · 연결 · 수정 · 삭제는 설정 › 전역 서비스로 옮겼다. 칸 값 고르기는 탭 4개 대신 고르기 상자 하나.
 * v3.114 시안 충실(A_Global): 보는 방식 줄 하나에 [보는 방식][전역 서비스 찾기][칸 값][지역 펼치기] … '전역 N · 법인 N · 법인 전용 서비스 연결은 설정에서'.
 *   지역은 처음에 접힌다(열 = 지역 · 머리를 누르면 그 지역 법인으로 펼침) · '목록' 보기는 없앴다(제안 16) · 칸을 누르는 것 = 행을 누르는 것(제안 17 — 서비스 상세) ·
 *   숫자는 천 단위 구분 · ‘—’ = 그 지역(법인)에 없음 · ? = 지금 읽지 못한 법인 포함(첫 수집 전 · 꺼진 법인도 '모름' 이라 같은 표지 — 칸 풍선이 까닭을 말한다).
 * 매트릭스(행 = 전역 서비스, 열 = 지역 · 펼치면 법인, 칸 = 고른 값) — 행을 누르면 그 서비스의 법인별 투입 자원 → 그 법인의 구성원.
 */
import React, { useState } from 'react';
import { pressable } from '../../../components/pressable.js';
import { STable } from '../../../components/STable.jsx';
import Select from '../../../components/Select.jsx';
import { Card } from '../shared.jsx';
import { UsagePair, BackupCell, MembersPanel } from './parts.jsx';
import { matrixColumns, numText, gbText, faultsView, MATRIX_MODES, matrixCellValue, regionCell, cellUnknown, heldText, backupFailOf, partialText, allocUnknownText, svcInvHashOf } from '../svcInventoryText.js';

const btn = { padding: '5px 10px', fontSize: 12, flex: 'none' };
const shortCorp = (n) => String(n || '').replace(/^vcenter-/, '');
const locale = (v) => { const n = Number(v); return Number.isFinite(n) ? n.toLocaleString() : '—'; };

/**
 * 펼친 지역의 법인 한 칸. 없으면 '—'(그 법인에 없음) · 모르면 '?' 하나 · 값 뒤 '?' = 지금 읽지 못함 · 보류(VM 빠짐). 누름은 행이 받는다(제안 17).
 * ⚠ 컴포넌트(<MatrixCell/>)가 아니라 td 를 돌려주는 함수다 — STable 정렬은 행의 td/th 만 셀로 센다(td 와 컴포넌트가 섞이면 컴포넌트 칸이 빠져
 *   펼친 법인 열 머리를 눌러도 순서가 그대로였다 — v3.114 반증 4). 본 화면 serviceRowOf 와 같은 이유.
 */
function matrixCellOf(key, { c, faultsOn, mode = 'n' }) {
  if (!c) return <td key={key} className="r svi-dim" data-sort="">—</td>;
  const x = matrixCellValue(c, mode, faultsOn);
  const heldWhy = c.held ? `이 법인은 ${heldText(c.held)}이라 ` : '';
  if (cellUnknown(c) || (x.v == null && (c.stale || c.held))) {   // 8차 보강 D2: 구성원이 없는데 그 법인을 못 읽음 · 보류 — 0 이 아니다
    return <td key={key} className="r svi-dim" data-sort="" title={c.held ? `${heldWhy}구성원을 모릅니다` : '이 법인을 지금 읽지 못해 값을 모릅니다'}>?</td>;
  }
  const f = faultsOn && !c.stale ? (c.faults || 0) : null;
  return (
    <td key={key} className="r" data-sort={x.v ?? ''}
      title={`VM ${locale(c.vm)} · 베어메탈 ${locale(c.bm)}${c.stale ? ' · 이 법인을 지금 읽지 못해 사용률·장애가 지금 값이 아닙니다' : ''}${c.held ? ` · ${heldWhy}VM 이 빠져 있습니다(베어메탈만 셈)` : ''}${f ? ` · 부품 장애 ${f}` : ''}${faultsOn && c.faultsUnknown ? ` · 장애를 못 읽은 서버 ${c.faultsUnknown}` : ''}`}>
      {mode === 'faults' && x.v ? <span className="svi-red">{x.text}</span> : x.text}
      {c.stale || c.held ? <span className="svi-dim">?</span> : null}
    </td>
  );
}
/** 접은 지역 한 칸 — 법인 칸들을 모은 값(구성원·장애·vCPU 합 · CPU 는 Σ사용÷Σ용량). 그 지역에 없으면 '—'. td 를 돌려주는 함수(위 matrixCellOf 와 같은 이유). */
function regionCellOf(key, { list, mode, faultsOn }) {
  const x = regionCell(list, mode, faultsOn);
  if (!x) return <td key={key} className="r svi-dim" data-sort="">—</td>;
  const title = `지역 합계 · 법인 ${x.corps}곳${x.stale ? ` · 지금 읽지 못한 법인 ${x.stale}곳은 CPU·장애에서 뺐습니다` : ''}${x.held ? ` · 첫 수집 전 · 꺼진 법인 ${x.held}곳은 구성원을 모릅니다` : ''}${x.unknown ? ` · 장애를 못 읽은 서버 ${x.unknown}` : ''}`;
  if (x.v == null && (x.stale || x.held)) return <td key={key} className="r svi-dim" data-sort="" title={title}>?</td>;
  return (
    <td key={key} className="r" data-sort={x.v ?? ''} title={title}>
      {mode === 'faults' && x.v ? <span className="svi-red">{x.text}</span> : x.text}{x.stale || x.held ? <span className="svi-dim">?</span> : null}
    </td>
  );
}

/** 전역 서비스 상세에서 '전 법인 구성원 모두 보기' 를 고른 상태(법인 id 와 겹치지 않는 표지 — 법인 행 선택은 그대로 둔다). */
const ALL_CORPS = '*';
/** 찾기 — 전역 서비스 이름 · 전역 담당자 · 연결된 법인 서비스 이름(대소문자 무시). */
const matchGlobal = (g, needle) => !needle || [g.name, g.owner, ...(g.services || []).map((x) => x.name)].some((t) => String(t || '').toLowerCase().includes(needle));

export default function GlobalAxis({ d, seg = null, regionOf, corpName, gsel, setGsel, gcorp, setGcorp, reloadKey }) {
  const [mode, setMode] = useState('n');                      // 매트릭스 칸 모드(5차 M9)
  const [expanded, setExpanded] = useState(() => new Set());  // 펼친 지역 — 처음에는 모두 접힘(시안 '지역은 처음에 접힌 채로 열어 표가 1440px 안에')
  const [gq, setGq] = useState('');
  const toggle = (r) => setExpanded((s0) => { const n = new Set(s0); if (n.has(r)) n.delete(r); else n.add(r); return n; });
  const allGlobals = d.global?.globals || [];
  const needle = gq.trim().toLowerCase();
  const globals = needle ? allGlobals.filter((g) => matchGlobal(g, needle)) : allGlobals;
  const cells = d.global?.cells || {};
  const faultsOn = !!d.meta?.faults?.available;
  const cols = matrixColumns(d.corps, regionOf);
  const anyOpen = cols.some((g) => expanded.has(g.region));
  const allOpen = cols.length > 0 && cols.every((g) => expanded.has(g.region));
  const sel = allGlobals.find((g) => g.id === gsel) || null;
  const pick = (gid, corp = '') => { setGsel(gid); setGcorp(corp); };
  const modeLabel = (MATRIX_MODES.find(([k]) => k === mode) || MATRIX_MODES[0])[1];

  const axisRow = sel ? (
    <div className="svi-axis">
      {seg}
      <span className="svi-sec-crumb">
        <button type="button" className="svi-crumb-a" style={{ fontSize: 13 }} onClick={() => pick('')}>전역 서비스</button>
        {' › '}{gcorp ? <><button type="button" className="svi-crumb-a" style={{ fontSize: 13 }} onClick={() => setGcorp('')}>{sel.name}</button>{' › '}<b>{gcorp === ALL_CORPS ? '전 법인 구성원' : corpName(gcorp)}</b></> : <b>{sel.name}</b>}
      </span>
    </div>
  ) : (
    <div className="svi-axis">
      {seg}
      <label className="svi-search svi-gsearch"><span className="svi-sr">전역 서비스 찾기</span><input className="svi-input" type="search" value={gq} onChange={(e) => setGq(e.target.value)} placeholder="전역 서비스 찾기" /></label>
      <label className="svi-gmode">칸 값
        <Select className="svi-gsel" sort={false} value={mode} onChange={(e) => setMode(e.target.value)}>
          {MATRIX_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </label>
      {cols.length ? <button type="button" className="svi-gbtn" aria-pressed={allOpen} onClick={() => setExpanded(allOpen ? new Set() : new Set(cols.map((g) => g.region)))}>{allOpen ? '지역 접기' : '지역 펼치기'}</button> : null}
      <span style={{ flex: 1 }} />
      <span className="svi-gcount">전역 {locale(allGlobals.length)} · 법인 {locale((d.corps || []).length)} · <a href={svcInvHashOf('settings', 'globals')}>법인 전용 서비스 연결은 설정에서</a></span>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
      {axisRow}
      {!sel && !allGlobals.length ? (
        <section className="svi-q"><div className="svi-empty">전역 서비스가 아직 없습니다 — {d.canFleet ? <><a href={svcInvHashOf('settings', 'globals')}>설정 › 전역 서비스</a>에서 만들고 법인 서비스를 연결하면 여기에 행이 생깁니다.</> : '전체 범위 관리자가 만듭니다.'}</div></section>
      ) : null}
      {!sel && allGlobals.length && !globals.length ? <section className="svi-q"><div className="svi-empty">‘{gq.trim()}’ 에 맞는 전역 서비스가 없습니다.</div></section> : null}

      {!sel && globals.length ? (
        <section className="svi-q" aria-label="커버리지 매트릭스">
          <div className="svi-glegend">행 = 전역 서비스 · 열 = 지역(누르면 그 지역 법인으로 펼침) · 칸 = {modeLabel} · ‘—’ = 그 지역에 없음 · ? = 지금 읽지 못한 법인 포함 · 행을 누르면 서비스 상세</div>
          {/* 머리 줄의 마지막 줄에 모든 열을 둔다(STable 은 마지막 머리 줄로 열을 센다) — 펼친 지역이 있어도 정렬이 살아 있다(제안 8 '모든 열 정렬').
              펼친 지역의 이름 · 접기 단추는 그 위 줄(colSpan)에, 접힌 지역 단추는 마지막 줄에 — 단추가 든 머리는 정렬하지 않는다(누르면 펼침 · 시안 '누르면 그 지역 법인으로 펼침'). */}
          {/* key = 열 구성: STable 은 정렬을 열 번호로 기억한다 — 지역을 접고 펴면 열이 밀려 정렬이 다른 열(접힌 지역 단추 머리)로 옮겨 갔다(반증 2 결함 4).
              열 구성이 바뀌면 정렬을 처음으로 되돌린다. */}
          <STable key={cols.map((g) => `${g.region}${expanded.has(g.region) ? '+' : ''}`).join('|')} className="svi-t svi-gt" minWidth={Math.max(820, 420 + cols.reduce((a, g) => a + (expanded.has(g.region) ? g.corps.length : 1), 0) * 72)}>
            <thead>
              {anyOpen ? (
                <tr>
                  {/* 첫 칸만 붙박이(첫 열 폭) — 4열 폭 빈 칸을 붙박이로 두면 가로로 밀 때 펼친 지역 이름 · 접기 단추를 덮었다(v3.114 5축 4-8 · 반증 5) */}
                  <th className="svi-stick" aria-hidden="true" />
                  <th colSpan={3} aria-hidden="true" />
                  {cols.map((g) => (expanded.has(g.region) ? (
                    <th key={g.region} colSpan={g.corps.length} className="r">
                      <button type="button" className="svi-greg" aria-expanded onClick={() => toggle(g.region)} title="접어 지역 합계 한 칸으로 봅니다">{g.region} ▾</button>
                    </th>
                  ) : <th key={g.region} aria-hidden="true" />))}
                </tr>
              ) : null}
              <tr>
                <th className="svi-stick">전역 서비스</th>
                <th>등급</th>
                <th className="r" title="이 전역 서비스가 연결된 법인 수">법인</th>
                <th className="r svi-gsum">합계</th>
                {cols.flatMap((g) => (expanded.has(g.region)
                  ? g.corps.map((c) => <th key={c.vcenterId} className="r" title={`${g.region} › ${c.name}`}>{shortCorp(c.name).replace(/-0?1$/, '')}</th>)
                  : [(
                    <th key={g.region} className="r">
                      <button type="button" className="svi-greg" aria-expanded={false} onClick={() => toggle(g.region)} title={`펼쳐 법인별로 봅니다(법인 ${g.corps.length}곳)`}>{g.region} ▸</button>
                    </th>
                  )]))}
              </tr>
            </thead>
            <tbody>{globals.map((g) => {
              const partial = partialText(g.partial);
              return (
                <tr key={g.id} className="svi-row" {...pressable(() => pick(g.id))} aria-label={`${g.name} 상세`}>
                  <td className="svi-stick" data-sort={g.name}><b>{g.name}</b></td>
                  <td data-sort={g.tier ?? 9}>{g.tier ? <span className={`svi-tier t${g.tier}`} title={`등급 ${g.tier}`}>{g.tier}</span> : <span className="svi-dim">—</span>}</td>
                  <td className="r" data-sort={g.corps.length}>{locale(g.corps.length)}</td>
                  <td className="r svi-gsum" data-sort={g.stat.n.total} title={partial ? `${partial} — 합계가 지금 값이 아니거나 빠진 법인이 있습니다` : undefined}><b>{locale(g.stat.n.total)}</b>{partial ? <span className="svi-dim">?</span> : null}</td>
                  {cols.flatMap((col) => (expanded.has(col.region)
                    ? col.corps.map((c) => matrixCellOf(c.vcenterId, { c: cells[g.id]?.[c.vcenterId], faultsOn, mode }))
                    : [regionCellOf(`r:${col.region}`, { list: col.corps.map((c) => cells[g.id]?.[c.vcenterId]), mode, faultsOn })]))}
                </tr>
              );
            })}</tbody>
          </STable>
        </section>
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
