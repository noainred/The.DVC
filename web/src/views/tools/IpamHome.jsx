// IpamHome.jsx — IP 관리 '현황' 탭(v3.4.0 재설계 묶음 가 · 시안 docs/design/ipam-redesign ① Main.dc.html).
// 예전에는 모든 페이지 위에 KPI 카드 9장이 붙어 있었다 — 이제 그 값은 이 화면에서만, 숫자를 누르면 IP 주소 탭이 그 필터로 열린다.
// 계산은 ipamHomeText.js · ipamHomeCorp.js(순수), 판정은 대장 응답 · IpamCore 의 recon 집계를 그대로 읽는다(새 판정 없음).
// v3.135(시안 충실도 점검 2026-12-19 §3 #1 — 현황 복원): v3.4.0 이 기록 없이 뺀 시안 ① 요소를 채웠다 — 사용 중 나눔(VM · 물리 · 스캔만) · 대역/법인/스캔 에이전트 줄 ·
//   '지금 확인할 것' 6칸 한 줄(여섯째 '스캔 보고 늦음') · 점검 항목 9개 · 상위 대역의 용도 · vCenter · 조치 필요 목록 · 법인별 표.
//   추가 조회(법인 묶음 · 스캔 일정 · 추천 기능 · 호스트명 대조 요약)는 **열 때 한 번**이다(무거운 집계 — 15초 폴링 금지). 범위가 바뀌면 범위에 걸린 것만 다시.
import React, { useEffect, useMemo, useState } from 'react';
import { fetchJson } from '../../api.js';
import { STable } from '../../components/STable.jsx';
import { Modal } from '../../components/Modal.jsx';
import { fmtDt } from './ipamShared.jsx';
import { CHANGE_TYPE, changeDetail } from './ipamChangeText.js';
import { HEAT_LABELS, SUBNET_HOSTS, checkBadge, checkCards, heatBin, meterTone, occOf, pctText, topSubnets, utilSummary } from './ipamHomeText.js';
import { ACTION_KIND, CORP_SCAN, actionItems, agentsText, corpRows, homeChips, schedSummary, usageKinds } from './ipamHomeCorp.js';

/** 막대 하나(사용률) — 80% 주황 · 90% 빨강. */
export function Meter({ pct }) {
  const tone = meterTone(pct);
  return (
    <span className={`ipam-meter ${tone}`} aria-hidden="true">
      <i style={{ width: `${Math.max(0, Math.min(100, Number(pct) || 0))}%` }} />
    </span>
  );
}

/** 열 때 한 번 읽기(실패는 err · 403 은 denied). deps 가 바뀌면 다시 — 늦게 온 이전 응답은 버린다. */
function useOnce(path, params, enabled = true) {
  const key = JSON.stringify(params || {});
  const [st, setSt] = useState({ data: null, err: '', denied: false });
  useEffect(() => {
    if (!enabled) { setSt({ data: null, err: '', denied: true }); return undefined; }
    let alive = true;
    setSt((s) => ({ ...s, err: '' }));
    fetchJson(path, params || {})
      .then((r) => { if (alive) setSt({ data: r, err: '', denied: false }); })
      .catch((e) => { if (alive) setSt({ data: null, err: e?.status === 403 ? '' : (e?.message || '조회 실패'), denied: e?.status === 403 }); });
    return () => { alive = false; };
  }, [path, key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}

const sameDay = (ts) => { const d = new Date(ts); const n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate(); };
const hhmm = (ts) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
/** 시각 글자 — 오늘이면 시:분, 아니면 날짜까지(오늘 것이 아닌데 '오늘' 처럼 보이지 않게). */
const whenText = (ts) => (Number(ts) > 0 ? (sameDay(ts) ? hhmm(ts) : fmtDt(ts)) : '—');

/** 최근 IP 변화 몇 건 — 관리자 API(403 이면 이 묶음을 그리지 않는다 · 15초 폴링 없이 열 때 한 번). */
function RecentChanges({ access, onGo }) {
  const st = useOnce('/admin/ipam/changes', { limit: 6 }, access !== 'no');
  if (access === 'no' || st.denied) return null;
  const rows = st.data ? (st.data.entries || []) : null;
  return (
    <section className="card ipam-home-card" aria-label="IP 변화">
      <div className="ipam-home-head"><h2>IP 변화</h2><span className="muted">스캔이 본 변화 · 최근 6건</span>
        <button type="button" className="ipam-link" onClick={() => onGo('changes')}>전부 보기</button></div>
      {st.err ? <div className="muted" style={{ fontSize: 12 }}>IP 변화를 읽지 못했습니다(없다는 뜻이 아닙니다): {st.err}</div>
        : rows == null ? <div className="muted" style={{ fontSize: 12 }}>읽는 중…</div>
          : rows.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>아직 기록된 변화가 없습니다 — 스캔이 끝나면 쌓입니다.</div>
            : (
              <div className="ipam-ev-list">
                {rows.map((e, i) => {
                  const t = CHANGE_TYPE[e.type] || { label: e.type, tone: 'gray' };
                  return (
                    <div key={`${e.ts}-${e.ip}-${i}`} className="ipam-ev">
                      <span className="muted mono">{whenText(e.ts)}</span>
                      <span><span className={`badge ${t.tone}`} style={{ fontSize: 10 }}>{t.label}</span></span>
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}><span className="mono">{e.ip || '—'}</span> {changeDetail(e)}</span>
                    </div>
                  );
                })}
              </div>
            )}
    </section>
  );
}

/** 조치 필요(시안 ①) — 충돌 · 중복 · 예약 만료 · 임박, 심각한 것부터. 6줄 + '전부 보기'(그 자리에서 펼침 · 200줄까지). */
function ActionPanel({ items, ready, onFilter }) {
  const [all, setAll] = useState(false);
  const shown = all ? items.slice(0, 200) : items.slice(0, 6);
  return (
    <section className="card ipam-home-card" aria-label="조치 필요">
      <div className="ipam-home-head"><h2>조치 필요</h2>
        <span className="muted">{ready ? `${items.length.toLocaleString()}건 · 심각한 것부터` : '—'}</span>
        {ready && items.length > 6 && <button type="button" className="ipam-link" onClick={() => setAll((v) => !v)}>{all ? '접기' : '전부 보기'}</button>}
      </div>
      {!ready ? <div className="muted" style={{ fontSize: 12 }}>대장을 받으면 셉니다.</div>
        : items.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>충돌 · 중복 · 만료되거나 곧 만료될 예약이 없습니다.</div> : (
          <div className="ipam-act-list">
            {shown.map((x) => {
              const k = ACTION_KIND[x.kind];
              const go = x.kind === 'conflict' ? { recon: 'conflict' } : x.kind === 'dup' ? { recon: 'dupsame' } : { recon: 'reserved' };
              return (
                <button key={`${x.kind}-${x.ip}`} type="button" className="ipam-act" onClick={() => onFilter(go)} title="IP 주소 탭을 이 종류로 엽니다">
                  <span><span className={`badge ${k.tone}`} style={{ fontSize: 10 }}>{k.label}</span></span>
                  <span className="mono">{x.ip}</span>
                  <span className="ipam-act-t">{x.text}</span>
                  <span className="muted r">{x.when}</span>
                </button>
              );
            })}
            {all && items.length > 200 && <div className="muted" style={{ fontSize: 12, padding: '6px 0' }}>{items.length.toLocaleString()}건 중 200건만 보입니다 — 나머지는 IP 주소 탭에서.</div>}
          </div>
        )}
    </section>
  );
}

/** 법인별(시안 ①) — 법인 하나에 vCenter 가 여럿일 수 있다. 행을 누르면 그 법인의 대역으로. 스캔 칸은 관리자 · 전체 범위만(일정 API 와 같은 게이트). */
function CorpTable({ rows, err, showScan, onPickCorp }) {
  const [all, setAll] = useState(false);
  if (err) return <section className="card ipam-home-card" aria-label="법인별"><div className="ipam-home-head"><h2>법인별</h2></div><div className="muted" style={{ fontSize: 12 }}>법인 목록을 읽지 못했습니다(법인이 없다는 뜻이 아닙니다): {err}</div></section>;
  const list = rows || [];
  const shown = all ? list : list.slice(0, 6);
  return (
    <section className="card ipam-home-card" aria-label="법인별">
      <div className="ipam-home-head"><h2>법인별</h2><span className="muted">법인 하나에 vCenter 가 여럿일 수 있습니다 · 행을 누르면 그 법인의 대역으로</span>
        {list.length > 6 && <button type="button" className="ipam-link" onClick={() => setAll((v) => !v)}>{all ? '접기' : `${list.length.toLocaleString()}곳 전부 보기`}</button>}</div>
      {rows == null ? <div className="muted" style={{ fontSize: 12 }}>읽는 중…</div> : list.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>등록된 법인이 없습니다.</div> : (
        <div className="table-wrap">
          <STable minWidth={showScan ? 880 : 620} wrap={false}>
            <thead><tr>
              <th>법인</th><th style={{ textAlign: 'right' }}>사용 중 주소</th><th style={{ textAlign: 'right' }}>대역</th><th>사용률</th><th style={{ textAlign: 'center' }}>조치 필요</th>
              {showScan && <><th>스캔 에이전트</th><th>마지막 스캔 보고</th></>}
            </tr></thead>
            <tbody>
              {shown.map((c) => {
                const sc = c.scan ? CORP_SCAN[c.scan.state] : null;
                return (
                  <tr key={c.id || '_none'} className="ipam-corp-row" onClick={() => onPickCorp(c)} title="그 법인의 대역으로">
                    <td data-sort={c.name}><button type="button" className="cell-link" onClick={(e) => { e.stopPropagation(); onPickCorp(c); }}><b>{c.name}</b></button> <span className="muted">vCenter {c.vcN}</span></td>
                    <td className="mono" style={{ textAlign: 'right' }} data-sort={c.ips}>{c.ips.toLocaleString()}</td>
                    <td className="mono" style={{ textAlign: 'right' }} data-sort={c.nets ?? ''}>{c.nets == null ? '—' : c.nets.toLocaleString()}</td>
                    <td data-sort={c.pct ?? ''}>{c.pct == null ? <span className="muted">—</span> : <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><span style={{ flex: '1 1 120px' }}><Meter pct={c.pct} /></span><span className="mono" style={{ width: 46, textAlign: 'right' }}>{pctText(c.pct)}</span></span>}</td>
                    <td style={{ textAlign: 'center' }} data-sort={c.act}>{c.act > 0 ? <span className="ipam-act-n">{c.act.toLocaleString()}</span> : <span className="muted">—</span>}</td>
                    {showScan && <td data-sort={agentsText(c.agents) || ''}>{agentsText(c.agents) || '—'}</td>}
                    {showScan && <td data-sort={c.scan?.at ?? ''}>{sc ? <><span className={`badge ${sc.tone}`} style={{ fontSize: 10 }}>{sc.label}</span> <span className="mono muted">{c.scan.at ? whenText(c.scan.at) : '—'}</span></> : <span className="muted">—</span>}</td>}
                  </tr>
                );
              })}
            </tbody>
          </STable>
        </div>
      )}
    </section>
  );
}

/** '빈 IP 찾기'(시안 ① 머리줄) — 빈 주소가 많은 대역부터. 고르면 그 대역의 주소 맵 · '빈 주소' 줄(대역 탭)로. */
export function FreeFinder({ subnets, onPick, onClose }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (subnets || []).map((s) => ({ ...s, free: Math.max(0, SUBNET_HOSTS - occOf(s)) }))
      .filter((s) => s.free > 0 && (!t || String(s.subnet).includes(t) || String(s.purpose || '').toLowerCase().includes(t) || (s.vcNames || []).some((n) => String(n).toLowerCase().includes(t))))
      .sort((a, b) => (b.free - a.free) || String(a.base).localeCompare(String(b.base)));
  }, [subnets, q]);
  return (
    <Modal title="빈 IP 찾기" onClose={onClose} width={560}>
      <div className="muted" style={{ fontSize: 12, marginBottom: 8 }}>빈 주소가 많은 대역부터입니다. 대역을 고르면 그 대역의 주소 맵과 빈 주소 줄이 열립니다(예약은 거기서 합니다).</div>
      <input className="input" type="search" autoFocus aria-label="대역 · 용도 · vCenter 찾기" placeholder="대역 · 용도 · vCenter 찾기" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
      <div className="ipam-free-list">
        {list.length === 0 ? <div className="muted" style={{ fontSize: 12, padding: 8 }}>빈 주소가 있는 대역이 없습니다.</div> : list.slice(0, 200).map((s) => (
          <button key={s.base} type="button" className="ipam-free-row" onClick={() => onPick(s.base)}>
            <span className="mono" style={{ fontWeight: 600 }}>{s.subnet}</span>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.purpose ? <b>{s.purpose}</b> : <span className="muted">용도 없음</span>} <span className="muted">{(s.vcNames || []).slice(0, 2).join(' · ')}</span></span>
            <span className="mono r">빈 {s.free}</span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/**
 * @param {object} p
 * @param {object|null} p.data /tools/ipam 응답(없으면 읽는 중 · 실패)
 * @param {string} p.error
 * @param {object} p.recon IpamCore 집계
 * @param {Array|null} p.subnets 서브넷 목록(못 읽었으면 null)
 * @param {string} p.subnetsErr
 * @param {string} p.access 관리자 설정 접근 'yes' | 'no' | 'unknown'
 * @param {string} p.scope 범위 vCenter('' = 전체)
 * @param {(k:string)=>void} p.onGo 페이지로
 * @param {(f:{recon?:string,row?:string})=>void} p.onFilter IP 주소 탭을 그 필터로
 * @param {(base:string)=>void} p.onPickSubnet 대역 탭을 그 대역으로
 * @param {(chip:string)=>void} p.onSheetChip 대역 탭을 그 칩으로
 * @param {(corp:{name:string,vcenterIds:string[]})=>void} p.onPickCorp 대역 탭을 그 법인 vCenter 로
 */
export function IpamHome({ data, error, recon, subnets, subnetsErr, access, scope = '', onGo, onFilter, onPickSubnet, onSheetChip, onPickCorp }) {
  const u = utilSummary(subnetsErr ? null : subnets);
  const kinds = usageKinds(subnetsErr ? null : subnets);
  const top = topSubnets(subnets, 10);
  const corpsSt = useOnce('/tools/ipam/corps', {});
  const schedSt = useOnce('/admin/ipam/scan/schedule', {}, access !== 'no');
  const insSt = useOnce('/tools/ipam/insights', scope ? { vcenterId: scope } : {});
  const namesSt = useOnce('/tools/ipam/hostnames', { limit: 1 });
  const ss = schedSummary(schedSt.data);
  const cards = checkCards(data, data ? recon : null, ss, schedSt.denied ? 'denied' : schedSt.err ? 'err' : '');
  const items = useMemo(() => (data ? actionItems(data.rows || []) : []), [data]);
  const corps = useMemo(() => corpRows(corpsSt.data, data?.rows || [], subnetsErr ? null : subnets, items, schedSt.data, scope), [corpsSt.data, data, subnets, subnetsErr, items, schedSt.data, scope]);
  const showScan = !!(corpsSt.data && Array.isArray(corpsSt.data.agents) && schedSt.data);
  const chips = homeChips({ insights: insSt.data, recon: data ? recon : null, util: u, names: namesSt.data?.summary || null });
  const goChip = (go) => { if (go.chip) onSheetChip(go.chip); else if (go.page) onGo(go.page); else onFilter(go); };
  // 지도 칸 설명의 법인 이름(시안 ① '칸에 올리면 대역 · 법인 · 사용률') — 법인 묶음을 못 받았으면 vCenter 이름으로
  const corpOfVc = useMemo(() => { const m = new Map(); for (const c of corpsSt.data?.corps || []) for (const id of c.vcenterIds || []) m.set(String(id), c.name); return m; }, [corpsSt.data]);
  const whoOf = (s) => {
    const corpsN = [...new Set((s.vcIds || []).map((id) => corpOfVc.get(String(id))).filter(Boolean))];
    if (corpsN.length) return corpsN.join(' · ');
    const v = (s.vcNames || []).filter(Boolean);
    return v.length ? `${v.join(' · ')}${(s.vcCount || 0) > v.length ? ' 외' : ''}` : '';
  };
  const heatN = Array.isArray(subnets) ? subnets.filter((s) => heatBin((occOf(s) / SUBNET_HOSTS) * 100) === 4).length : null;
  const rsvDhcp = u ? u.rsv + u.dhcp : 0;
  return (
    <div className="ipam-home">
      {!data && (
        <div className="card muted" style={{ padding: 12, fontSize: 13 }}>
          {error ? `IP 관리대장을 읽지 못했습니다 — 현황 숫자를 계산할 수 없습니다: ${error}` : 'IP 관리대장을 불러오는 중… — 위 탭의 스캔 · 설정 화면은 기다리지 않고 바로 쓸 수 있습니다.'}
        </div>
      )}

      <div className="ipam-home-row r57">
        <section className="card ipam-home-card" aria-label="주소 공간 사용률">
          <div className="ipam-hero">
            <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><h2 style={{ margin: 0, fontSize: 14 }}>주소 공간 사용률</h2><span className="ipam-hero-v">{u ? pctText(u.pct) : '—'}</span></span>
            <span className="muted" style={{ fontSize: 12.5 }}>
              {u ? <>전체 {u.cap.toLocaleString()}개 주소 가운데<br />{u.occ.toLocaleString()}개가 쓰이거나 잡혀 있습니다</>
                : subnetsErr ? `대역 목록을 읽지 못했습니다: ${subnetsErr}` : '대역 목록을 읽는 중…'}
            </span>
          </div>
          {u && u.cap > 0 && (
            <>
              <div className="ipam-split" role="img" aria-label={`사용 중 ${u.used}개, 예약 · DHCP ${rsvDhcp}개, 빈 주소 ${u.free}개`}>
                {[['used', u.used], ['rd', rsvDhcp], ['free', u.free]].filter(([, n]) => n > 0).map(([k, n]) => {
                  const p = (n / u.cap) * 100;
                  return <span key={k} className={k} style={{ flexGrow: n }}>{p >= 8 ? pctText(p) : ''}</span>;
                })}
              </div>
              <div className="ipam-split-lg3">
                <div><span className="lb"><i className="used" />사용 중</span><b>{u.used.toLocaleString()}</b>
                  <span className="muted">{kinds ? ['VM ' + kinds.vm.toLocaleString(), '물리 ' + kinds.bm.toLocaleString(), '스캔만 ' + kinds.scan.toLocaleString(), kinds.man ? '수동 ' + kinds.man.toLocaleString() : ''].filter(Boolean).join(' · ') : '나눔을 받지 못했습니다'}</span></div>
                <div><span className="lb"><i className="rd" />예약 · DHCP</span><b>{rsvDhcp.toLocaleString()}</b>
                  <span className="muted">예약 {u.rsv.toLocaleString()} · DHCP {u.dhcp.toLocaleString()}</span></div>
                <div><span className="lb"><i className="free" />빈 주소</span><b>{u.free.toLocaleString()}</b>
                  <span className="muted">바로 쓸 수 있는 주소</span></div>
              </div>
            </>
          )}
          <div className="muted ipam-home-foot">
            <span>대역(/24) <b>{u ? u.nets.toLocaleString() : '—'}</b></span>
            <span>법인 <b>{corpsSt.data ? (corpsSt.data.corps || []).length.toLocaleString() : '—'}</b></span>
            {ss && <span>스캔 에이전트 <b>{ss.ok.toLocaleString()} / {ss.total.toLocaleString()}</b> 정상</span>}
          </div>
        </section>

        <section className="card ipam-home-card" aria-label="지금 확인할 것">
          <div className="ipam-home-head"><h2>지금 확인할 것</h2><span className="muted">숫자를 누르면 그 목록으로 갑니다</span></div>
          <div className="ipam-checks six">
            {cards.map((c) => {
              const b = checkBadge(c);
              return (
                <button key={c.k} type="button" className="ipam-check" disabled={c.n == null} onClick={() => goChip(c.go)}>
                  <span className="lb">{c.label}</span>
                  <span className="v">{c.n == null ? '—' : c.n.toLocaleString()}</span>
                  {b && <span><span className={`badge ${b.tone}`} style={{ fontSize: 10 }}>{b.label}</span></span>}
                  <span className="sub">{c.sub}</span>
                </button>
              );
            })}
          </div>
          <div className="ipam-chk-row">
            <span className="muted" style={{ fontSize: 12, fontWeight: 600, width: '100%' }}>점검 항목</span>
            {chips.map((c) => (
              <button key={c.k} type="button" className="ipam-chip" disabled={c.n == null && !c.go.page} onClick={() => goChip(c.go)}
                title={c.n == null ? '값을 아직 읽지 못했습니다(0 이라는 뜻이 아닙니다)' : undefined}>{c.label} <b>{c.n == null ? '—' : c.n.toLocaleString()}</b></button>
            ))}
          </div>
        </section>
      </div>

      <div className="ipam-home-row r57">
        <section className="card ipam-home-card" aria-label="사용률 높은 대역">
          <div className="ipam-home-head"><h2>사용률 높은 대역</h2><span className="muted">상위 {top.length}</span>
            <button type="button" className="ipam-link" onClick={() => onGo('sheet')}>전체 {Array.isArray(subnets) ? subnets.length.toLocaleString() : ''}</button></div>
          {top.length === 0 ? <div className="muted" style={{ fontSize: 12 }}>{subnetsErr ? '대역 목록을 읽지 못했습니다.' : '대역이 없습니다.'}</div> : (
            <div className="ipam-top">
              {top.map((t) => {
                const s = (subnets || []).find((x) => x.base === t.base) || {};
                const vcs = (s.vcNames || []).filter(Boolean);
                const vcTxt = vcs.length ? vcs.slice(0, 1).join('') + ((s.vcCount || vcs.length) > 1 ? ' 외' : '') : '';
                return (
                  <button key={t.base} type="button" className="ipam-top-row" title={`${t.subnet} · ${t.purpose || '용도 없음'}${vcs.length ? ` · ${vcs.join(' · ')}` : ''} · 점유 ${t.used}/254 · 빈 ${t.free}`} onClick={() => onPickSubnet(t.base)}>
                    <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <span className="mono" style={{ fontWeight: 600 }}>{t.subnet}</span>
                      {t.purpose ? <b style={{ marginLeft: 8 }}>{t.purpose}</b> : <span className="muted" style={{ marginLeft: 8 }}>용도 없음</span>}
                      {vcTxt && <span className="muted" style={{ marginLeft: 6 }}>{vcTxt}</span>}
                    </span>
                    <Meter pct={t.pct} />
                    <span className="mono r" style={{ fontWeight: 600 }}>{pctText(t.pct)}</span>
                    <span className="mono r muted">빈 {t.free}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="card ipam-home-card" aria-label="대역 사용률 지도">
          <div className="ipam-home-head"><h2>대역 사용률 지도</h2><span className="muted">칸 하나가 /24 대역 하나 · 밝을수록 많이 찼습니다</span></div>
          {Array.isArray(subnets) && subnets.length > 0 ? (
            <>
              <div className="ipam-heat">
                {subnets.map((s) => {
                  const pct = (occOf(s) / SUBNET_HOSTS) * 100;
                  const who = whoOf(s);
                  const tip = `${s.subnet}${s.purpose ? ` · ${s.purpose}` : ''}${who ? ` · ${who}` : ''} · ${pctText(pct)} · 대장 ${s.used}${s.rsv ? ` · 예약 ${s.rsv}` : ''}${s.dhcp ? ` · DHCP ${s.dhcp}` : ''}`;
                  return <button key={s.base} type="button" className={`ipam-heat-c h${heatBin(pct)}`} title={tip} aria-label={tip} onClick={() => onPickSubnet(s.base)} />;
                })}
              </div>
              <div className="ipam-heat-lg">
                <span className="muted">사용률</span>
                {HEAT_LABELS.map((l, i) => <span key={l}><i className={`h${i}`} />{l}{i === 4 && heatN != null ? <b style={{ marginLeft: 4 }}>{heatN.toLocaleString()}</b> : null}</span>)}
              </div>
              <div className="muted" style={{ fontSize: 11.5, textAlign: 'right' }}>칸에 올리면 대역 · 법인 · 사용률 · 누르면 그 대역으로</div>
            </>
          ) : <div className="muted" style={{ fontSize: 12 }}>{subnetsErr ? '대역 목록을 읽지 못했습니다.' : '대역이 없습니다.'}</div>}
        </section>
      </div>

      <div className="ipam-home-row r75">
        <ActionPanel items={items} ready={!!data} onFilter={onFilter} />
        <RecentChanges access={access} onGo={onGo} />
      </div>

      <CorpTable rows={corps} err={corpsSt.err} showScan={showScan} onPickCorp={onPickCorp} />
    </div>
  );
}
