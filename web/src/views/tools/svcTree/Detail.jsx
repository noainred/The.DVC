/**
 * 오른쪽 칸(시안 Split*.dc.html — 결정 67 ~ 98) — 왼쪽에서 고른 것 하나(svcTreeSplit.js targetOf)의 경로 · 요약 · 비중 막대 · 탭 · 표. 아무것도 고르지 않았으면 전체(또는 고른 법인).
 *   장비와 이어진 스토리지 · 네트워크는 고를 때 받아 온다 — 장비는 그 표를 보는 탭에서만, 이음은 탭의 수가 있어야 하므로 고를 때마다. 늦게 온 앞 대상의 응답은 버린다.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fetchJson } from '../../../api.js';
import { useLatest } from '../../../hooks/useLatest.js';
import { numOrNull } from '../../../numOrNull.js';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import { VmLink } from '../../../components/EntityDetail.jsx';
import { STable } from '../../../components/STable.jsx';
import { BACKUP_MEMBER, BACKUP_UNKNOWN_TITLE, FAULT_REASON } from '../svcInventoryText.js';
import { Ic } from './icons.jsx';
import { useSorted, Th, Meter, Head, GearTab, GearSection } from './Links.jsx';
import { API, int, gbParts, memParts, ioParts, netParts, partsText, partTitle, statOf, clock, failText, rowKeys } from './svcTreeText.js';
import { tilesOf, backupOf, backupWhen, BM_BACKUP_NOTE, segsOf, barLabel, tabsOf, tabOf, noteOf, badBox, badEmpty, placeOf, placeKey, deviceColumns, deviceMinWidth, runState, cellSort, subColumns, subMinWidth, fitWidth, fitMin, subRows, subSort, gearCount, gearNotes, issuesOf, ofText } from './svcTreeSplit.js';

const NONE = Object.freeze([]);
/** 수집 시각 a 가 b 보다 뒤인가 — 하나라도 모르면 아니다. */
export const isLater = (a, b) => Date.parse(a) > Date.parse(b);
/** 가진 답(h)이 지금 것인가 — 같은 대상 · 같은 판이고 트리의 수집 시각이 그보다 뒤가 아니다. */
export const isFresh = (h, { key, rev, at }) => !!h && h.key === key && !h.err && h.data?.rev === rev && !isLater(at, h.data?.at);

// ───────── 받아 오기 ─────────
/**
 * 대상 하나의 자료 — key(요청이 같은가) · base(같은 대상인가 — 같으면 새 값이 올 때까지 앞의 값을 남긴다) · rev · stamp(트리의 판 번호와 몇 번째 트리인가).
 *   at = 그 트리의 수집 시각: 판 번호는 새 수집만으로는 바뀌지 않는다 — 트리보다 앞선 때의 자료는 다시 받고, 트리보다 새것이면 트리를 다시 받는다(왼쪽의 수와 오른쪽의 표가 서로 다른 때의 것이 되지 않게).
 *   트리를 다시 받을 때마다 판 번호를 견줘 다를 때만 다시 받는다 — 같은 번호가 되돌아와도 견주는 것은 '지금 가진 것' 이라 놓치지 않는다. 받은 판이 트리와 다르면 onRev 가 트리를 다시 받는다(횟수는 부르는 쪽이 센다).
 */
export function useLinked({ skip, key, base, load, rev, at, stamp, onRev }) {
  const [res, setRes] = useState(null); const have = useRef(null); const run = useLatest(); const fn = useRef(load); fn.current = load;
  const put = useCallback((next) => { have.current = next; setRes(next); }, []);
  useEffect(() => {
    const h = have.current; if (skip || isFresh(h, { key, rev, at })) { run(null); if (!skip && isLater(h.data?.at, at)) onRev(rev, h.data.at); return; }   // run(null) — 떠 있는 다른 대상의 요청을 버린다
    run(fn.current(), (data) => { put({ key, base, data }); onRev(data?.rev ?? '', data?.at); }, (err) => { const same = h && h.base === base; put({ key, base, data: same ? h.data : null, got: same ? (h.err ? h.got : h.key) : '', err }); if (err?.status === 404) onRev(null); });
  }, [skip, key, base, rev, at, stamp, run, put, onRev]);
  return !skip && res && res.base === base ? res : null;
}

// ───────── 요약 ─────────
const Part = ({ on, children }) => (on ? <span className="svp-pt" style={{ font: 'inherit', color: 'inherit', margin: 0 }}>{children}</span> : children);
export function Tiles({ t, view, off, narrow, where }) {
  const list = tilesOf({ s: t.s, view, off, bad: !!t.off, narrow, where }); const st = statOf(t.s, { view, off }); const b = t.off ? { ok: null } : backupOf(t.s, off, st.vm);
  return (
    <div className={`svp-sms${view === 'bm' ? ' one' : ''}`}>
      {list.map((x) => <div key={x.k} className="svp-sm" title={x.title}><div className="l">{x.label}</div><div className="v"><Part on={x.part}>{x.v}</Part>{x.unit ? <span>{x.unit}</span> : null}{x.note ? <i>{x.note}</i> : null}</div></div>)}
      {view === 'bm' ? null : b.ok == null
        ? <div className="svp-sm bk" title={b.why || BM_BACKUP_NOTE}><div className="l">VM 백업</div><div className="v">—</div></div>
        : <div className="svp-sm bk" title={b.title}><div className="l">VM 백업 · <b>Veeam {int(b.veeam)}</b> · <b>Bareos {int(b.bareos)}</b></div><div className="v">{int(b.ok)}<span>/ {int(b.vm)} VM</span><i className={b.no > 0 ? 'y' : undefined}>안 됨 {int(b.no)}</i></div></div>}
    </div>
  );
}

// ───────── 비중 막대 ─────────
export function ShareBar({ t, view, off, onGo }) {
  const b = useMemo(() => segsOf(t, { view, off }), [t, view, off]); if (!b) return null; const label = barLabel(t, view); const what = view === 'bm' ? '물리' : 'VM';
  return (
    <div style={{ flex: 'none', minWidth: 0 }}>
      <div className="svp-bl">{label}</div>
      <div className="svp-bar" role="group" aria-label={label}>{b.segs.map((s) => {
        const p = { title: s.title, className: s.text ? undefined : 'nt', style: { flex: `${s.n} 1 0`, background: s.color } };
        return s.go ? <button key={s.id} type="button" {...p} aria-label={s.title} onClick={() => onGo(s.go)}>{s.text}</button> : <span key={s.id} {...p}>{s.text}</span>;
      })}</div>
      <div className="svp-lg">{b.legend.map((s) => <span key={s.id} title={s.name}><span className="svp-sq" aria-hidden="true" style={{ background: s.color }} />{s.name} <i>{what} {int(s.n)}</i></span>)}{b.more > 0 ? <span><i>외 {int(b.more)}곳</i></span> : null}</div>
    </div>
  );
}

// ───────── 바로 아래 줄들의 표 ─────────
const No = ({ n, title }) => <td className={n ? 'n dim' : 'dim'} title={title}>—</td>;
const Unit = ({ p, part, title, cls = 'n' }) => <td className={cls} title={title}><Part on={part}>{p[0]}</Part>{p[1] ? <span className="u"> {p[1]}</span> : null}</td>;
function SumExtra({ d, r, busy, why }) {
  if (d.k === 'backup') { const b = r.bk; return b.ok == null ? <No n title={b.why} /> : <td className={`n${b.no > 0 ? ' y' : ''}`} title={`${b.no > 0 ? `안 됨 ${int(b.no)}\n` : ''}${b.title}`}>{int(b.ok)} <span className="u">/ {int(b.vm)}</span></td>; }
  const x = r.stat.x[d.k]; if (!x) return <td className="n dim" title={busy ? '값을 받아 오는 중입니다' : '값을 받지 못했습니다'}>{busy ? '…' : '—'}</td>;
  if (d.k === 'faults') return x.v === 0 && x.u > 0 ? <No n title={why || `장애를 읽지 못한 장비 ${int(x.u)}대`} /> : <td className="n" title={`물리 서버 ${int(x.bm)} · VM 이 올라간 호스트 ${int(x.host)}${x.u ? ` · 읽지 못한 장비 ${int(x.u)}대` : ''}`}>{x.v > 0 ? <b className="rd">{int(x.v)}</b> : '0'}</td>;
  const miss = (x.uVm || 0) + (x.uBm || 0); if (x.v == null) return <No n title={miss ? '값을 읽지 못했습니다' : d.k === 'gpu' ? 'GPU 가 달린 장비가 없습니다' : '값 없음'} />;
  if (d.kind === 'max') return <td className="n" title={miss ? `값을 읽지 못한 장비 ${int(miss)}대는 뺐습니다` : undefined}><Meter p={x.v} /></td>;
  return <Unit p={d.k === 'io' ? ioParts(x.v) : netParts(x.v)} part={miss > 0} title={partTitle(miss, '장비')} />;
}
/** 법인 · vCenter · 폴더 · 서비스 줄 — 누르면 그리로 간다. counts = 이어진 장비 수({ st, net, stIssue?, netIssue? } · 아직이면 null) · countsWhy = 못 받은 까닭. */
export function SubTable({ t, view, off, extras, narrow, tight, busy, data, tree, counts, countsWhy, faultWhy, onGo }) {
  const cols = useMemo(() => subColumns(t, { view, extras, narrow }), [t, view, extras, narrow]); const rows = useMemo(() => subRows(t, { view, off, counts }).map((r) => (r.k.at ? { ...r, at: placeOf(r.k.at, data, tree), place: placeOf(r.k.at, data, tree).text } : r)), [t, view, off, counts, data, tree]);
  const [list, sort, onSort] = useSorted(rows, subSort, cols.map((c) => c[0])); const mw = subMinWidth(t, { extras, narrow }); const [over, body] = useSnug(!tight && !mw, list, cols); const fit = (tight || over) && !mw;
  if (!rows.length) return <div className="svp-em">{t.kind === 'svcAll' ? '이름이 같은 폴더를 모을 서비스가 없습니다' : `${t.word}${t.word === 'vCenter' ? ' 가' : '이'} 없습니다`}</div>;
  const gear = (r, g) => {
    const v = r[g]; const u = r[`${g}U`] || 0; const who = u > 0 ? `어느 ${g === 'st' ? '스토리지' : '네트워크 장비'}에 이어졌는지 알 수 없는 장비 ${int(u)}대` : '';
    if (v == null) return <No key={g} n title={r.k.off ? '읽지 못한 곳입니다' : issuesOf({ issue: counts?.[`${g}Issue`] }).join(' · ') || countsWhy || (counts ? who && `${who} — 이어진 것이 없다고 할 수 없습니다` : '세는 중입니다') || '알 수 없습니다'} />;
    return <td key={g} className={`n${v === 0 ? ' dim' : ''}`} title={who ? `${who}의 몫은 이 수에 들어 있지 않습니다` : undefined}><Part on={u > 0}>{int(v)}</Part><span className="u"> 대</span></td>;
  };
  const cell = (r, k) => {
    const { k: kid, stat: s } = r;
    if (k === 'n') return <td key={k} className="nm b"><span className="svp-nc"><span className="svp-sq" aria-hidden="true" style={{ background: kid.color }} /><button type="button" title={[narrow && kid.sub ? `${kid.n} · ${kid.sub}` : kid.n, kid.tip].filter(Boolean).join('\n')} onClick={(e) => { e.stopPropagation(); onGo(kid.go); }}>{kid.n}</button>{kid.sub && !narrow ? <span className="u" title={kid.sub}>{kid.sub}</span> : null}{kid.lost ? <span className="y" title={kid.lost}>{kid.short || kid.lost}</span> : null}</span></td>;
    if (k === 'at') return <td key={k} className="pl" title={r.at?.title}>{r.at?.text || '—'}</td>;
    if (k === 'corps') return <td key={k} className="n" title={kid.where}>{kid.corps ? <>{int(kid.corps)}<span className="u"> 곳</span></> : '미지정'}</td>;
    if (kid.off) return k === 'share' && !narrow ? <td key={k} className="dim">—</td> : <No key={k} n title="지금 값을 알 수 없습니다" />;
    if (k === 'share') { const x = r.share; if (!x) return narrow ? <No key={k} n /> : <td key={k} className="dim">—</td>; return narrow ? <td key={k} className="n">{x.text}</td> : <td key={k}><span className="svp-shb"><span className="tr" aria-hidden="true"><span style={{ width: `${Math.min(100, x.p)}%`, background: kid.color }} /></span><span className="pc">{x.text}</span></span></td>; }
    if (k === 'st' || k === 'net') return gear(r, k);
    if (k === 'vm' || k === 'bm') { const v = s[k]; const main = k === (view === 'bm' ? 'bm' : 'vm'); return <td key={k} className={`n${main ? ' b' : v === 0 ? ' dim' : ''}`}>{int(v)}</td>; }
    if (k.startsWith('x.')) return <SumExtra key={k} d={extras.find((d) => `x.${d.k}` === k)} r={r} busy={busy} why={faultWhy} />;
    const v = s[k]; const u = s[`${k}U`]; if (v == null) return <No key={k} n title="값을 읽지 못했습니다" />;
    return <Unit key={k} p={k === 'vcpu' ? [int(v)] : k === 'mem' ? memParts(v) : gbParts(v)} part={u > 0} title={partTitle(u)} cls={`n${v === 0 ? ' dim' : ''}`} />;
  };
  return (
    <STable sortable={false} className={`svp-t${mw || fit ? ' pin' : ''}${fit ? ' fit' : ''}`} style={mw || fit ? { minWidth: mw || fitMin(cols) } : undefined}>
      <thead><tr>{cols.map(([k, label, n, w], i) => <Th key={k} k={k} label={label} n={n} w={fit ? fitWidth(k, w, true) : w} cls={k === 'n' ? 'nb' : k === 'share' ? 'wr' : ''} sort={sort} onSort={onSort} icon={!narrow || i === 0} />)}</tr></thead>
      <tbody ref={body}>{list.map((r) => <tr key={r.k.id} className="go" onClick={() => onGo(r.k.go)}>{cols.map((c) => cell(r, c[0]))}</tr>)}</tbody>
    </STable>
  );
}

// ───────── 장비 표 ─────────
function XTd({ d, r, wait, fail, first, why }) {
  const v = r.x?.[d.k]; const bl = first ? ' bl' : '';
  if (wait) return <td className={`dim${bl}`} title={fail ? '값을 받지 못했습니다' : '값을 받아 오는 중입니다'}>{fail ? '—' : '…'}</td>;
  const no = (title, n) => <td className={`${n ? 'n ' : ''}dim${bl}`} title={title}>—</td>;
  if (d.k === 'backup') {
    if (r.t === 'bm') return no('백업은 VM 단위입니다'); const w = backupWhen(r.bkAt); if (w) return <td className={`${w.old ? 'y' : ''}${bl}`} title={w.title}>{w.text}</td>;
    if (v === undefined) return no(r.hv ? '해당 없음 — Hyper-V VM 의 백업은 대조하지 않습니다' : '해당 없음 — Bareos 를 쓰지 않는 법인'); return <td className={bl || undefined} title={BACKUP_MEMBER[v]?.title || BACKUP_UNKNOWN_TITLE}>{BACKUP_MEMBER[v]?.text || '모름'}</td>;
  }
  if (d.k === 'faults') {
    const n = v == null ? null : numOrNull(typeof v === 'object' ? v.host : v); if (n == null) return no(why || (v == null ? '장애를 읽지 못했습니다' : '호스트의 장애를 읽지 못했습니다'), true);
    return <td className={`n${bl}`} title={r.t === 'vm' ? '이 VM 이 올라간 호스트의 장애' : undefined}>{n > 0 ? <b className="rd">{int(n)}</b> : '0'}</td>;
  }
  const n = numOrNull(v); if (n == null) return no(d.k === 'gpu' && v === undefined ? 'GPU 없음' : '값 없음'); if (d.kind === 'max') return <td className={bl || undefined}><Meter p={n} /></td>;
  const p = d.k === 'io' ? ioParts(n) : netParts(n); return <td className={bl || undefined}>{p[0]}<span className="u"> {p[1]}</span></td>;
}
const DeviceRow = React.memo(function DeviceRow({ r, vc, cols, extras, got, fail, hit, faultWhy, narrow, faultsOn }) {
  const bm = r.t === 'bm'; const s = runState(r, { faultsOn }); const parts = { mem: memParts(r.mem), disk: gbParts(r.disk) };
  const cell = ([k]) => {
    if (k === 'n') return <td key={k} className="nm" title={r.n}>{bm || !r.id ? r.n : <VmLink name={r.n} vcenterId={r.vc || vc} vmId={r.id} className="svp-a" />}</td>;
    if (k === 't') return <td key={k}><span className="svp-kd"><Ic n={bm ? 'server2' : 'vm2'} w={1.8} />{bm ? (narrow ? '물리' : '물리 서버') : r.hv && !narrow ? 'Hyper-V VM' : 'VM'}</span></td>;   // r.hv = Hyper-V VM(vCenter 의 VM 이 아니다 — 이름에 VM 상세 링크가 없다: r.id 가 빈 값)
    if (k === 'st') return <td key={k}><span className={`svp-dot${s.color ? '' : ' no'}`} style={s.color ? { background: s.color } : undefined} />{s.text}{s.bad ? <span className="rd"> {s.bad}</span> : null}</td>;
    if (k === 'cn') return <td key={k} className="cut" title={[r.cn, r.vn].filter(Boolean).join(' · ') || undefined}>{r.cn || r.vn || '—'}</td>;
    if (k === 'vcpu') return r.vcpu == null ? <No key={k} n /> : <td key={k} className="n" title={bm ? '물리 서버의 코어 수' : undefined}>{int(r.vcpu)}</td>;
    if (k === 'mem' || k === 'disk') return parts[k] ? <Unit key={k} p={parts[k]} /> : <No key={k} n />;
    if (k.startsWith('x.')) { const i = extras.findIndex((d) => `x.${d.k}` === k); return <XTd key={k} d={extras[i]} r={r} wait={!got.includes(extras[i].k)} fail={fail} first={i === 0} why={faultWhy} />; }
    const v = r[k]; return v ? <td key={k} className="cut" title={k === 'os' && r.md ? `${v}\n모델 ${r.md}` : v}>{v}</td> : <td key={k} className="dim" title={k === 'os' && r.md ? `운영체제를 알 수 없습니다 · 모델 ${r.md}` : undefined}>—</td>;
  };
  return <tr className={hit ? 'hit' : undefined}>{cols.map(cell)}</tr>;
});
/**
 * 표가 옆으로 넘치면 그 표만 폭을 맞춘다(호스트 칸이 가려지지 않게) — 창의 폭만으로는 정할 수 없다: 물리 서버의 줄은 ‘물리 서버’ · ‘장애 1’ · 긴 운영체제 이름 때문에 VM 만 있는 표보다 넓다.
 *   need = 맞추지 않은 표의 폭. 칸이 그만큼 넓어지면 되돌린다. 줄 · 칸이 바뀌면 처음부터 다시 잰다(그리기 앞이라 깜박이지 않는다).
 *   잴 표는 자기 tbody 로 찾는다 — 바깥 칸의 ref 는 이 효과보다 늦게 채워져, 칸과 표가 함께 처음 그려지면 재지 못한다. 돌려주는 것 = [맞출까, tbody 에 달 ref].
 */
function useSnug(on, rows, cols) {
  const body = useRef(null);
  const [c, setC] = useState(null); const need = on && c && c.rows === rows && c.cols === cols ? c.w : 0;
  useLayoutEffect(() => {
    const el = on ? body.current?.closest('table') : null; if (!el) return undefined; const pane = el.parentElement;
    const read = () => { const w = pane.clientWidth; if (!w) return; if (!need && el.offsetWidth > w) setC({ rows, cols, w: el.offsetWidth }); else if (need && w >= need) setC(null); }; read();
    if (typeof ResizeObserver === 'undefined') return undefined; const ro = new ResizeObserver(read); ro.observe(pane); return () => ro.disconnect();
  }, [on, rows, cols, need]);
  return [need > 0, body];
}
/** top = 앞의 몇 줄만(통합 탭) · hit = 찾아서 고른 장비의 키 — 그 줄을 표시하고 보이게 맞춘다. box = 스크롤하는 칸. */
export function DeviceTable({ data, t, svcs, view, extras, got, fail, hit, narrow, tight, faultWhy, top = 0, box }) {
  const at = placeKey(t, svcs); const cols = useMemo(() => deviceColumns({ view, extras, at, narrow }), [view, extras, at, narrow]); const [sorted, sort, onSort] = useSorted(data.rows, cellSort, cols.map((c) => c[0])); const list = useMemo(() => (top ? sorted.slice(0, top) : sorted), [sorted, top]);   // 폭은 보이는 줄로 잰다(통합 탭은 정렬하면 다른 세 줄이 된다)
  const keys = useMemo(() => rowKeys(data.rows), [data.rows]); const mw = deviceMinWidth({ extras, at, narrow }); const [over, body] = useSnug(!tight && !mw, list, cols); const fit = (tight || over) && !mw; const ready = !!hit && data.rows.some((r) => r.key === hit); const x0 = cols.findIndex((c) => c[0].startsWith('x.'));
  // 찾은 장비가 표 아래쪽에 있으면 그 줄까지 내린다(표 안에서만) — 고를 때마다 한 번
  useLayoutEffect(() => {
    const el = box?.current; const row = ready && el ? el.querySelector('tr.hit') : null; if (!row) return; const head = (el.querySelector('thead')?.offsetHeight || 0) + 4; const a = el.getBoundingClientRect(); const b = row.getBoundingClientRect();
    if (b.bottom > a.bottom - 4 || b.top < a.top + head) el.scrollTop += b.top - a.top - Math.max(head, el.clientHeight / 2 - 20);
  }, [ready, hit, box]);
  if (!data.rows.length) return <div className="svp-em">{ofText(t)}에 든 장비가 없습니다</div>;
  return (
    <STable sortable={false} className={`svp-t${mw || fit ? ' pin' : ''}${fit ? ' fit' : ''}${top ? ' st' : ''}`} style={mw || fit ? { minWidth: mw || fitMin(cols) } : undefined}>
      <thead><tr>{cols.map(([k, label, n], i) => <Th key={k} k={k} label={label} n={n} w={fit ? fitWidth(k) : undefined} cls={i === x0 ? 'bl' : ''} sort={sort} onSort={onSort} icon={!narrow || i === 0} />)}</tr></thead>
      <tbody ref={body}>{list.map((r) => <DeviceRow key={keys.get(r)} r={r} vc={t.range?.vc} cols={cols} extras={extras} got={got} fail={fail} hit={!!hit && r.key === hit} faultWhy={faultWhy} narrow={narrow} faultsOn={extras.some((d) => d.k === 'faults')} />)}</tbody>
    </STable>
  );
}

// ───────── 칸 전체 ─────────
export function Crumbs({ t, onGo }) {
  if (!t.crumbs.length) return null;
  return <nav className="svp-cr" aria-label="경로"><Ic n={t.crumbIcon} s={13} w={1.8} />{t.crumbs.map((c, i) => <React.Fragment key={i}>{i ? <Ic n="chevR" s={11} w={2.4} /> : null}{c.go ? <button type="button" title={c.t} onClick={() => onGo(c.go)}>{c.t}</button> : <span title={c.t} aria-current="page">{c.t}</span>}</React.Fragment>)}</nav>;
}
export function Title({ t }) {
  return (
    <div className="svp-hd">
      {t.icon ? <span className="ic"><Ic n={t.icon} s={20} w={1.8} /></span> : null}<h2 title={t.name} tabIndex={-1}>{t.name}</h2>
      <span className="s" title={[t.side, t.sideTitle, t.warn, ...(t.notes || []).map((x) => x.title)].filter(Boolean).join('\n') || undefined}>{t.side}{(t.notes || []).map((x, i) => <React.Fragment key={x.t}>{i || t.side ? ' · ' : ''}{x.t}</React.Fragment>)}{t.warn && t.kind !== 'all' ? <>{t.side || t.notes?.length ? ' · ' : ''}<span className="y">{t.warn}</span></> : null}</span>
      {t.warn && t.kind === 'all' ? <span className="s y" title={t.warn}>{t.warn}</span> : null}
    </div>
  );
}
export function Bad({ t }) { const b = badBox(t); return b ? <div className="svp-bad" role="status"><b>{b.head}</b> {b.text}{b.lines.slice(0, 5).map((x) => <div key={x}>{x}</div>)}{b.lines.length > 5 ? <div title={b.lines.slice(5).join('\n')}>외 {int(b.lines.length - 5)}곳</div> : null}</div> : null; }

export function Detail({ t, data, tree, svcs, view, off, extras, extraKey, narrow, tight = false, busy, stamp, onRev, onGo, picked, onTab, hit }) {
  const box = useRef(null); const r = t.range; const { rev, at } = data; const live = !!r && !t.off; const query = useMemo(() => ({ ...(r || {}), off: off ? 1 : 0 }), [r, off]); const base = `${t.key}|${view}|${off ? 1 : 0}`; const linkKey = `${t.key}|${off ? 1 : 0}`;
  const links = useLinked({ skip: !live, key: linkKey, base: linkKey, load: () => fetchJson(`${API}/links`, query), rev, at, stamp, onRev });
  const [devN, setDevN] = useState(null);   // 앞서 받은 장비 수 { at, n } — 탭을 옮겨도 남는다
  const faultWhy = data.meta?.faults?.available === false ? FAULT_REASON[data.meta.faults.reason] || FAULT_REASON.unreadable : '';
  const st = links?.data; const s = statOf(t.s, { view, off }); const sumN = live ? (view === 'bm' ? 0 : s.vm) + (view === 'vm' ? 0 : s.bm) : null; const tabs = tabsOf(t, { dev: devN?.at === base ? devN.n : sumN, st: gearCount(st?.st), net: gearCount(st?.net) }); const tab = tabOf(t, tabs, picked);
  const [pin, setPin] = useState(''); const want = pin && pin === hit ? pin : '';   // 찾은 장비가 표의 상한 밖에 있으면 그 줄을 함께 달라고 한다
  const devs = useLinked({ skip: !live || (tab !== 'dev' && tab !== 'all'), key: `${base}|${want}|${extraKey}`, base, load: () => fetchJson(`${API}/devices`, { ...query, view, extra: extraKey || undefined, pin: want || undefined }), rev, at, stamp, onRev });
  useEffect(() => { if (devs?.data) setDevN((c) => (c?.at === base && c.n === devs.data.total ? c : { at: base, n: devs.data.total })); }, [devs, base]);
  const cq = t.kind === 'svcAll' ? { by: 'svc', corp: svcs?.cur?.id } : t.kind === 'svc' ? { by: 'corp', svc: r?.svc } : null; const cKey = cq ? `${cq.by}|${cq.svc || ''}|${cq.corp || ''}|${off ? 1 : 0}` : '';
  const counts = useLinked({ skip: !cq || tab !== 'sub', key: cKey, base: cKey, load: () => fetchJson(`${API}/links/counts`, { ...cq, off: off ? 1 : 0 }), rev, at, stamp, onRev });
  const aim = useRef(''); aim.current = tab === 'dev' ? hit : '';   // 찾아서 고른 장비가 있으면 그 줄이 먼저다(DeviceTable 이 맞춘다)
  useLayoutEffect(() => { if (box.current && !aim.current) { box.current.scrollTop = 0; box.current.scrollLeft = 0; } }, [t.key, tab]);   // 다른 대상 · 다른 탭은 맨 위부터
  const got = devs ? (devs.err ? devs.got : devs.key).split('|').pop().split(',') : []; const dd = devs?.data; const cut = dd && dd.total > dd.rows.length ? dd.limit || dd.rows.length : 0; const out = !!hit && !!cut && !dd.rows.some((x) => x.key === hit);
  useEffect(() => { if (out) setPin(hit); }, [out, hit]); const wide = tab === 'dev' || (tab === 'sub' && extras.length > 0);
  const whyOf = (g) => (links?.err ? failText(links.err) : st ? issuesOf(st[g]).join(' · ') || gearNotes(g, st[g]).join('\n') : live ? '이어진 장비를 찾는 중입니다' : ''); const why = { st: whyOf('st'), net: whyOf('net') };
  const tabBox = useRef(null);   // 좁은 화면에서는 탭 줄이 옆으로 밀린다 — 고른 탭이 가려져 있으면 보이는 데까지만 민다
  useLayoutEffect(() => { const el = tabBox.current; const on = el?.querySelector('[aria-selected="true"]'); if (!on || el.scrollWidth <= el.clientWidth) return; const a = on.getBoundingClientRect(); const b = el.getBoundingClientRect(); if (a.right > b.right) el.scrollLeft += a.right - b.right + 8; else if (a.left < b.left) el.scrollLeft -= b.left - a.left + 8; }, [tab, t.key, narrow]);
  const key = (e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; const i = tabs.findIndex((x) => x.k === tab) + (e.key === 'ArrowRight' ? 1 : -1); if (i < 0 || i >= tabs.length) return; e.preventDefault(); onTab({ tab: tabs[i].k, kind: t.word }); e.currentTarget.querySelectorAll('[role="tab"]')[i]?.focus(); };
  const went = useRef(false); const goTab = (k) => { went.current = true; onTab({ tab: k, kind: t.word }); };   // '모두 보기' — 누른 단추가 탭과 함께 사라지므로 초점을 새로 고른 탭으로 옮긴다
  useEffect(() => { if (!went.current) return; went.current = false; tabBox.current?.querySelector('[aria-selected="true"]')?.focus({ preventScroll: true }); }, [tab]);
  const note = noteOf(t, tab, { extraN: wide ? extras.length : 0, cut: tab === 'dev' ? cut : 0, view });
  const devErr = devs?.err && !(busy && devs.err.status === 404) ? <div className="pad"><ErrorBox error={devs.err} /></div> : null; const linkErr = links?.err && !(busy && links.err.status === 404) ? <div className="pad"><ErrorBox error={links.err} /></div> : null;
  const table = (top) => (dd ? <DeviceTable key={`${t.key}|${top}`} data={dd} t={t} svcs={svcs} view={view} extras={top ? NONE : extras} got={got} fail={!!devs.err} hit={top ? '' : hit} narrow={narrow} tight={tight} faultWhy={faultWhy} top={top} box={box} /> : devs?.err ? null : <Loading />);
  const body = t.off && tab !== 'sub' ? <div className="svp-em">{badEmpty(t)}</div> : tab === 'sub'
    ? <SubTable key={t.key} t={t} view={view} off={off} extras={extras} narrow={narrow} tight={tight} busy={busy} data={data} tree={tree} counts={counts?.data || null} countsWhy={counts?.err ? failText(counts.err) : ''} faultWhy={faultWhy} onGo={onGo} />
    : tab === 'dev' ? <>{devErr}{table(0)}</>
      : tab === 'all' ? <>
        <section className="svp-se">
          <Head icon="server2" title="서버" n={int(dd ? dd.total : sumN)} text={[view === 'bm' ? '' : `VM ${int(s.vm)}`, view === 'vm' ? '' : `물리 서버 ${int(s.bm)}`, view === 'bm' || s.vcpu == null ? '' : `vCPU ${int(s.vcpu)}`, view === 'bm' || s.mem == null ? '' : `메모리 ${partsText(memParts(s.mem))}`].filter(Boolean).join(' · ')}><button type="button" className="more" onClick={() => goTab('dev')}>서버 {int(dd ? dd.total : sumN)}대 모두 보기 ›</button></Head>
          {devErr}<div className="svp-xs">{table(3)}</div>
        </section>
        {linkErr}{st ? <><GearSection side="st" links={st} t={t} narrow={narrow} onAll={() => goTab('st')} /><GearSection side="net" links={st} t={t} narrow={narrow} onAll={() => goTab('net')} /></> : links?.err ? null : <Loading />}
      </> : <>{linkErr}{st ? <GearTab side={tab} links={st} t={t} canSet={!!data.canSet} narrow={narrow} /> : links?.err ? null : <Loading />}</>;
  const tabRow = (
    <div className="svp-tabs" ref={tabBox}><div role="tablist" aria-label="고른 자원에 든 것" style={{ display: 'flex', flex: 'none' }} onKeyDown={key}>{tabs.map((x) => <button key={x.k} type="button" role="tab" aria-selected={x.k === tab} tabIndex={x.k === tab ? 0 : -1} className={`svp-tab${x.k === tab ? ' on' : ''}`} title={x.n === '—' ? (t.off ? '읽지 못한 곳입니다' : why[x.k] || undefined) : undefined} onClick={() => onTab({ tab: x.k, kind: t.word })}>{x.label}{x.n || !narrow ? <i>{x.n}</i> : null}</button>)}</div>
      {narrow || !note ? null : <span className="nt" title={dd?.at && tab === 'dev' ? `${note}\n${clock(dd.at)} 에 수집한 값` : note}>{note}</span>}</div>
  );
  const scroll = <div ref={box} className="svp-sc svp-bd" tabIndex={0} role="tabpanel" aria-label={tabs.find((x) => x.k === tab)?.label}>{body}</div>;
  if (narrow) return <section className="svp-det" aria-label="고른 자원"><Tiles t={t} view={view} off={off} narrow where={dd?.where} /><Bad t={t} />{tabRow}{cut && tab === 'dev' ? <div className="svp-cut">앞의 {int(cut)}대만 보입니다</div> : null}<div className="svp-pane svp-tp">{scroll}</div></section>;
  return <section className="svp-pane svp-det" aria-label="고른 자원"><Crumbs t={t} onGo={onGo} /><Title t={t} /><Tiles t={t} view={view} off={off} where={dd?.where} />{t.off ? <Bad t={t} /> : <ShareBar t={t} view={view} off={off} onGo={onGo} />}{tabRow}{scroll}</section>;
}
