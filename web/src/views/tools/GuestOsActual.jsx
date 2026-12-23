// views/tools/GuestOsActual.jsx — Guest OS 도구 '실제 설치 OS' VM 목록(실제 OS 4단계 · 시안 docs/design/real-os/VmList.dc.html · 컨펌 2026-12-01).
// 서버 /tools/guest-os/actual-vms(inventory/osActual.js buildOsActualVms) — 판정은 Summary 합계와 같은 함수(칩 수 = Summary 카드 수).
import React, { useState, useEffect } from 'react';
import { STable } from '../../components/STable.jsx';
import { useTool } from './shared.jsx';
import { Loading, ErrorBox } from '../../components/ui.jsx';
import Select from '../../components/Select.jsx';
import { WRAP_CELL, WRAP_NUM, versionSortKey } from './realOsProbeText.js';
import { BreakText, NameText } from './realOsCells.jsx';
import {
  actualChips, statusBadge, natureText, osCellText, kernelText, observedText, rowKey, pickBlock, pickLabel, unusedManualText, natureFileBanners, natureSaveBlock,
  NATURE_EDGE_TEXT, NATURE_PENDING_TEXT, ACTUAL_STORE_DOWN_TEXT,
} from './guestOsActualText.js';
import { useNarrowScreen } from '../../components/useNarrowScreen.js';
import { CHIP, NaturePanel, NatureList, NatureNotice, NatureAlerts, NatureReload, reloadErrorText, NATURE_NARROW } from './GuestOsNature.jsx';   // v3.80 VM 성격 수동 지정
import { useNatureWrites, clearNatureNotice } from './natureWrites.js';   // 진행 중 · 결과 알림 · 판 한 벌(보기 전환 · 다시 마운트에도 남는다)

/** 표 최소 폭 — 칸 최소 폭 합(VM 150 · vCenter 90 · OS 130 · 커널 190 · 상태 130 · 설정값 170 · 성격 110). 넘으면 표 안 가로 스크롤. */
export const ACTUAL_VM_TABLE_MIN = 970;
const VIEW_LIMIT = 300;
const PICK_BOX = Object.freeze({ width: 18, height: 18 });
/** 고른 줄(시안 real-os-nature ① tr.pick) — 지정 칸을 여는 동안 어느 줄을 골랐는지 보이게. */
const PICKED_ROW = Object.freeze({ background: 'rgba(59,130,246,.09)' });
/** 성격 칸 둘째 줄 조각 — 배지가 있으면(어플라이언스 · 시스템 VM) 제품 · 지정한 성격이 먼저. */
const natureLine = (nt) => [...(nt.badge && nt.text ? [nt.text] : []), ...(nt.subParts || [])];

export function GuestOsActual({ scope, chip0 = 'all', onChip }) {
  const [chip, setChip0] = useState(chip0);
  // 칩을 주소와 맞춘다(지정 목록은 #/tools/guestos/manual — 보기 단추 · 뒤로가기 · Summary 링크)
  const setChip = (c) => { setChip0(c); if (onChip) onChip(c); };
  useEffect(() => { setChip0((cur) => (chip0 === 'manual' ? 'manual' : cur === 'manual' ? 'all' : cur)); }, [chip0]);
  const [kind, setKind] = useState('');
  const [nature, setNature] = useState('all');
  const [qIn, setQIn] = useState('');   // 입력칸 값(글자마다) — 요청은 멈춘 뒤 300ms(v3.71 반증 E: 글자마다 요청 · 화면 전체가 로딩으로 내려가 입력칸이 사라졌다)
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [last, setLast] = useState(null);   // 마지막으로 받은 응답 — 조건을 바꿔 다시 부르는 동안에도 입력칸 · 표를 내리지 않는다
  const [lastChips, setLastChips] = useState(null);   // 가장 나중에 받은 응답(두 보기 가운데) — 칩 수는 이것으로(디버깅 3회차: 지정 목록에서 바꾼 뒤 VM 목록으로 오면 다시 받을 때까지 옛 수로 돌아갔다)
  // v3.80 성격 지정 — 고른 줄(rowKey) · 지정 칸. 진행 중 · 결과 글 · 쓰기 판은 natureWrites 한 벌(지정 목록과 함께 — 디버깅 2 · 3회차)
  const [sel, setSel] = useState(() => new Set());
  const [panel, setPanel] = useState(false);
  const [focusTick, setFocusTick] = useState(0);   // 지정 칸을 연 채 '성격 지정' 을 다시 누름 — 칸의 고른 성격으로 초점을 옮긴다(시안 ① · ④ 는 칸을 연 동안에도 단추가 살아 있다)
  const [visible, setVisible] = useState(null);   // 표가 지금 그린 VM id(정렬 · 상한 뒤 — STable onOrder) — '보이는 VM 모두 선택'(시안)
  const nw = useNatureWrites();
  const narrow = useNarrowScreen(NATURE_NARROW);   // 시안 ④ Narrow — 단추 글 '성격 지정'
  const [kindNames, setKindNames] = useState(() => ({}));   // 본 적 있는 종류 이름 — 고른 종류가 다른 조건 때문에 선택지에서 빠져도 드롭다운이 그 종류를 보이게(디버깅 1회차 — '종류 전체' 로 보이는데 그 종류로 걸러졌다)
  useEffect(() => { const t = setTimeout(() => setQ(qIn), 300); return () => clearTimeout(t); }, [qIn]);
  const params = { ...(scope ? { vcenterId: scope } : {}), ...(chip !== 'all' && chip !== 'manual' ? { chip } : {}), ...(kind ? { kind } : {}), ...(nature !== 'all' ? { nature } : {}), ...(q.trim() ? { q: q.trim() } : {}) };
  const filterKey = JSON.stringify(params);
  // 수동 지정 목록 보기에서도 칩 수는 새로 받는다(limit 1 — 수는 상한 전에 센다 · 표는 그리지 않는다). 저장 직후 칩을 누르면 목록 요청이 취소돼 칩이 옛 수였다(1440 화면 확인)
  const listMode = chip !== 'manual';
  // 조건이 바뀌거나 '수동 지정' 보기를 오가면 고른 줄 · 지정 칸을 비운다(보이지 않는 줄이 고른 채 남지 않게 · 돌아왔을 때 옛 목록으로 칸이 다시 열리지 않게 — 디버깅 2회차)
  useEffect(() => { setSel(new Set()); setPanel(false); }, [filterKey, listMode]);
  // 지정 목록 보기에서는 이름 · 종류 · 성격 필터를 빼고 센다(그 입력이 보이지 않는다 — 5축 L5 ①). 쓰기 판(nw.version)이 열쇠에 — 어디서 쓰든 함께 다시 받는다
  const v = nw.version;
  const { loading, data: fresh, error } = useTool('/tools/guest-os/actual-vms', listMode ? { ...params, ...(v ? { v } : {}) } : { ...(scope ? { vcenterId: scope } : {}), ...(v ? { v } : {}), limit: 1 });
  useEffect(() => { if (fresh) { setLastChips(fresh); if (listMode) setLast(fresh); } }, [fresh, listMode]);
  useEffect(() => {
    const ks = fresh && Array.isArray(fresh.kinds) ? fresh.kinds.filter((k) => k?.kind) : [];
    if (ks.length) setKindNames((m) => (ks.every((k) => m[k.kind] === (k.name || k.kind)) ? m : { ...m, ...Object.fromEntries(ks.map((k) => [k.kind, k.name || k.kind])) }));
  }, [fresh]);
  const data = listMode ? (fresh || last) : last;
  // 이 조건 · 이 판의 목록을 아직 받지 못함(쓰기 뒤 · 조건을 바꾼 뒤) — 지정 칸 열기 · 저장을 잠근다(옛 판으로 보내지 않게).
  //   다시 받기가 실패하면 풀린다(옛 판으로 보내면 서버가 409 로 막는다 — 5축 L4 · 보류 r3770o 와 같은 규칙)
  const resync = listMode && !fresh && !error;
  const chipSrc = fresh || lastChips || last;
  const items = data && Array.isArray(data.items) ? data.items : [];
  const canPick = !!data?.canDesignate;
  const picked = items.filter((r) => sel.has(rowKey(r)) && !pickBlock(r));
  // 지정 칸이 **보이는가**. 칸을 연 동안에도 줄을 고르고 뺄 수 있다(시안 ① · ④ — 칸은 고른 줄을 따라간다 · 잠금은 진행 중인 쓰기뿐).
  //   v3.80 은 칸을 여는 동안 고르기를 잠가, 다시 받은 목록에서 고른 줄이 없어지면 칸은 안 보이는데 모든 체크박스 · 단추가 잠긴 채였다(디버깅 3회차)
  const panelShown = canPick && panel && picked.length > 0;
  const lostPick = panel && !panelShown;
  useEffect(() => { if (lostPick) { setPanel(false); setSel(new Set()); } }, [lostPick]);   // 고른 VM 이 새 목록에 없다 — 칸을 닫고 고른 것을 비운다(표가 옛 줄을 고른 채 남지 않게)
  if (listMode && loading && !data) return <Loading />;
  if (listMode && error && !data) return <><ErrorBox message={error} /><NatureReload busy={loading} /></>;
  if (!data && listMode) return null;
  const chips = chipSrc ? actualChips({ ...chipSrc, chip }) : [];
  const kindOpts = data && Array.isArray(data.kinds) ? data.kinds : [];
  const kindMissing = !!kind && !kindOpts.some((k) => k.kind === kind);
  // '보이는 VM 모두 선택'(시안 Main) — 표가 그린 줄만(300줄 상한 밖의 VM 을 고르지 않는다 · 디버깅 2회차: 한 번도 보이지 않은 VM 까지 지정됐다)
  const shown = visible ? new Set(visible) : null;
  const pickAll = items.filter((r) => !pickBlock(r) && (!shown || shown.has(String(r.id))));
  const pending = nw.pending;   // 끝나지 않은 쓰기(두 화면 가운데 어디서 눌렀든) — 고르기 · 단추를 잠그고 이유를 말한다
  const lockPick = !!pending;
  const alerts = data ? [...natureFileBanners(data), ...(data.storeUnavailable ? [ACTUAL_STORE_DOWN_TEXT] : []), ...(error ? [reloadErrorText(error)] : [])] : [];
  const view = `vms|${scope || ''}`;
  // 스스로 칸을 닫으면(취소 · 선택 풀기 · 마지막 줄까지 뺌) 지난 거절 알림도 비운다(디버깅 2회차 — 방금 생긴 거절처럼 다시 보였다)
  const closePanel = () => { setPanel(false); clearNatureNotice((x) => x.refused); };
  const pickRows = (next) => { setSel(next); if (panelShown && !items.some((r) => next.has(rowKey(r)) && !pickBlock(r))) closePanel(); };
  const toggle = (r) => { const y = new Set(sel); if (!y.delete(rowKey(r))) y.add(rowKey(r)); pickRows(y); };
  const openPanel = () => { if (panelShown) { setFocusTick((x) => x + 1); return; } setFocusTick(0); setPanel(true); clearNatureNotice(); };
  return (
    <div>
      <div className="flex gap wrap" style={{ marginBottom: 8, alignItems: 'center' }}>
        {chips.map((c) => (
          <button key={c.key} type="button" aria-pressed={chip === c.key} className={chip === c.key ? 'login-btn' : 'tab'} style={CHIP} onClick={() => setChip(c.key)}>
            {c.label} {Number.isFinite(c.count) ? c.count.toLocaleString('en-US') : '—'}
          </button>
        ))}
      </div>
      {chip === 'manual' ? <NatureList scope={scope} /> : (<>
      <div className="flex gap wrap" style={{ marginBottom: 10, alignItems: 'center' }}>
        <Select sort={false} className="select" value={kind} onChange={(e) => setKind(e.target.value)} style={{ fontSize: 12 }} aria-label="실제 OS 종류">
          <option value="">종류 전체</option>
          {kindOpts.map((k) => <option key={k.kind} value={k.kind}>{k.name} ({k.count.toLocaleString('en-US')})</option>)}
          {kindMissing && <option value={kind}>{kindNames[kind] || kind} (0)</option>}
        </Select>
        <Select sort={false} className="select" value={nature} onChange={(e) => setNature(e.target.value)} style={{ fontSize: 12 }} aria-label="성격">
          <option value="all">성격 전체</option>
          <option value="general">일반 VM 만</option>
          <option value="special">어플라이언스 · 시스템 VM 만</option>
          <option value="manual">수동 지정만</option>
        </Select>
        <input className="input" style={{ maxWidth: 220 }} placeholder="VM 이름" value={qIn} onChange={(e) => setQIn(e.target.value)} aria-label="VM 이름" />
        <span className="muted" style={{ fontSize: 12 }}>{data.total.toLocaleString('en-US')} VM{data.omitted > 0 ? ` · 상한으로 ${data.omitted.toLocaleString('en-US')}대 생략` : ''} · 지원 기준 표 {data.asOf || '—'}{loading || qIn !== q ? ' · 불러오는 중…' : ''}</span>
        {canPick && (
          // 시안 ④ — 400px 에서는 한 줄을 다 쓴다: 왼쪽 'N대 선택' · 오른쪽 단추 둘
          <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, ...(narrow ? { flex: '1 1 100%' } : { marginLeft: 'auto' }) }}>
            <b style={{ fontSize: 12.5 }}>{picked.length.toLocaleString('en-US')}대 선택</b>
            {pending && !panelShown ? <span className="muted" style={{ fontSize: 12 }}>{NATURE_PENDING_TEXT[pending.kind]}</span> : null}
            <button type="button" className="btn" style={{ minHeight: 44, ...(narrow ? { marginLeft: 'auto' } : {}) }} disabled={!picked.length || lockPick} onClick={() => { setSel(new Set()); closePanel(); }}>선택 풀기</button>
            <button type="button" className="login-btn" style={{ flex: 'none', padding: '7px 14px', minHeight: 44, marginTop: 0 }} disabled={!picked.length || lockPick || (resync && !panelShown)} onClick={openPanel}>{narrow ? '성격 지정' : '선택한 VM 성격 지정'}</button>
          </span>
        )}
      </div>
      {/* 쓰기 결과 — 지정 칸이 닫혀 있으면 단추 줄 바로 아래, 열려 있으면 칸 안의 단추 아래(누른 자리 가까이 · 디버깅 3회차) */}
      {!panelShown && <NatureNotice notice={nw.notice} view={view} />}
      {data.natureEdge && <div className="banner" role="note" style={{ marginBottom: 8, whiteSpace: 'normal' }}>{NATURE_EDGE_TEXT}</div>}
      <NatureAlerts texts={alerts} busy={loading} />
      {panelShown && (
        <NaturePanel rows={picked} limits={data.natureLimits || null} blocked={natureSaveBlock(data)} resync={resync} view={view}
          focusTick={focusTick} onCancel={closePanel}
          onDone={() => { setPanel(false); setSel(new Set()); }} />
      )}
      <STable className="v3-table" minWidth={ACTUAL_VM_TABLE_MIN} limit={all ? 0 : VIEW_LIMIT} onOrder={setVisible}>
        <thead><tr>
          {canPick && <th data-nosort style={{ width: 34 }}><input type="checkbox" style={PICK_BOX} aria-label="보이는 VM 모두 선택" checked={!!pickAll.length && pickAll.every((r) => sel.has(rowKey(r)))}
            disabled={!pickAll.length || lockPick} onChange={(e) => pickRows(e.target.checked ? new Set(pickAll.map(rowKey)) : new Set())} /></th>}
          <th>VM</th><th>vCenter</th><th>실제 OS ·<br />버전</th><th>커널 /<br />빌드</th><th>지원 상태</th><th>vCenter<br />설정값</th><th>성격 ·<br />제품</th>
        </tr></thead>
        <tbody>
          {items.map((r) => {
            const b = statusBadge(r);
            const nt = natureText(r);
            const block = canPick ? pickBlock(r) : '';
            const on = canPick && !block && sel.has(rowKey(r));
            return (
              <tr key={r.id} data-rowid={r.id} style={on ? PICKED_ROW : undefined}>
                {canPick && <td><input type="checkbox" style={PICK_BOX} checked={on} disabled={!!block || lockPick} onChange={() => toggle(r)} aria-label={pickLabel(r)} title={block || undefined} /></td>}
                <td style={{ ...WRAP_CELL, minWidth: 150 }}>
                  <span className={`dot ${r.powerState === 'POWERED_ON' ? 'green' : 'gray'}`} style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 8, marginRight: 6, background: r.powerState === 'POWERED_ON' ? 'var(--green)' : 'var(--muted)' }} />
                  <b><NameText text={r.name} /></b>{r.template && <span className="badge gray" style={{ marginLeft: 4 }}>템플릿</span>}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 90 }}><NameText text={r.vcenterName || r.vcenterId || '—'} />{canPick && r.ro ? (narrow ? <div className="muted" style={{ fontSize: 11 }}>쓰기 범위 밖</div> : <span className="muted" style={{ fontSize: 11, whiteSpace: 'nowrap' }}> · 쓰기 범위 밖</span>) : null}</td>
                <td style={{ ...WRAP_NUM, minWidth: 130 }} data-sort={r.os ? `${r.os} ${versionSortKey(r.version ?? '')}` : ''}>
                  {osCellText(r) ? <BreakText text={osCellText(r)} /> : <span className="muted">—</span>}
                  {observedText(r) && <div className="muted" style={{ fontSize: 11 }}>{observedText(r)}</div>}
                </td>
                <td className="mono" style={{ ...WRAP_NUM, minWidth: 190, fontSize: 12 }}>{kernelText(r) ? <BreakText text={kernelText(r)} mono /> : <span className="muted">—</span>}</td>
                <td style={{ ...WRAP_CELL, minWidth: 130 }} data-sort={b.sort}>
                  {b.badge ? <span className={`badge ${b.tone}`}>{b.text}</span> : <span className="muted">{b.text}</span>}
                  {b.sub && <div className="muted" style={{ fontSize: 11 }}>{b.sub}</div>}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 170, ...(r.configDiffers === true ? { color: 'var(--amber)', fontWeight: 600 } : {}) }}>
                  {r.configOs || <span className="muted">—</span>}{!r.os && r.configOs && <span className="muted" style={{ fontWeight: 400, marginLeft: 4, fontSize: 11 }}>참고</span>}
                </td>
                <td style={{ ...WRAP_CELL, minWidth: 120 }} data-sort={`${nt.badge || '일반'}${nt.manual ? ' 수동' : ''}`}>
                  {/* 시안 ① — 첫 줄: 성격(배지 또는 '일반 VM') + 파란 '수동 지정' · 둘째 줄: 제품 · 지정자 · 날짜.
                      조각은 하나씩 가둔다 — vCenter 제품 정보의 방향 제어 문자가 지정자 · 날짜를 뒤집었다(디버깅 2회차) */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
                    {nt.badge ? <span className={`badge ${nt.badge === '어플라이언스' ? 'purple' : 'gray'}`} style={{ whiteSpace: 'nowrap' }}>{nt.badge}</span> : <span className={nt.manual ? '' : 'muted'} style={{ fontSize: 12, whiteSpace: 'nowrap' }}>{nt.text}</span>}
                    {nt.manual ? <span className="badge blue" style={{ whiteSpace: 'nowrap' }}>수동 지정</span> : null}
                  </div>
                  {natureLine(nt).length ? <div className="muted" style={{ fontSize: 11.5, marginTop: 2 }}>{natureLine(nt).map((x, i) => <React.Fragment key={i}>{i ? ' · ' : ''}<bdi style={/^\d{4}-\d{2}-\d{2}$/.test(x) ? { whiteSpace: 'nowrap' } : undefined}>{x}</bdi></React.Fragment>)}</div> : null}
                  {canPick && (r.noKey || r.dupKey) ? <div className="muted" style={{ fontSize: 11 }}>{pickBlock(r)}</div> : null}
                  {unusedManualText(r) ? <div className="muted" style={{ fontSize: 11 }}>{unusedManualText(r)}</div> : null}
                </td>
              </tr>
            );
          })}
          {!items.length && <tr><td colSpan={canPick ? 8 : 7} className="center muted" style={{ padding: 16 }}>조건에 맞는 VM 이 없습니다.</td></tr>}
        </tbody>
      </STable>
      {!all && items.length > VIEW_LIMIT && <button type="button" className="btn" style={{ marginTop: 6, minHeight: 44 }} onClick={() => setAll(true)}>모두 보기({items.length.toLocaleString('en-US')})</button>}
      <p className="muted" style={{ fontSize: 12, margin: '8px 0 0', lineHeight: 1.6, whiteSpace: 'normal' }}>
        설정값이 실제 OS 와 다른 종류면 노란색으로 표시합니다. 꺼진 VM 은 꺼지기 전에 Tools 가 남긴 마지막 보고와 그 시각을 보여 줍니다.
        Tools 보고로 확인되지 않은 VM 은 게스트 조회(실제 OS 스캔) 결과와 그 시각을 보여 줍니다.{' '}
        {/* 시안 real-os-nature ① Main 의 안내 글 그대로 — 지정은 중앙 포탈에서만 하므로 법인 엣지에서는 지정 글을 뺀다(위의 엣지 안내와 어긋나지 않게 · 디버깅 3회차) */}
        어플라이언스는 vCenter 의 제품 정보로 자동 판정합니다.{data.natureEdge ? '' : ' 제품 정보가 없는 어플라이언스, 또는 제품 정보는 있지만 운영자가 OS 를 직접 올리는 VM 은 관리자가 성격을 지정합니다 — 수동 지정은 파란 ‘수동 지정’ 으로 따로 표시하고 누가 · 언제 · 왜 지정했는지 남깁니다. 쓰기 범위 밖 vCenter 의 VM 과 VM 고유 ID 를 읽지 못한 VM 은 고를 수 없습니다. 지정은 저장하는 즉시 이 목록 · Summary · 점검 카드에 반영됩니다.'}{' '}
        확인 안 된 VM 의 설정값은 참고로만 보여 주고 종류로 세지 않습니다. 지원 상태는 Summary 합계와 같은 판정입니다(칩의 수가 Summary 카드의 수와 같습니다).
      </p>
      </>)}
    </div>
  );
}

