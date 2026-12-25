/**
 * 서비스 인벤토리 설정(시안 화면 3 · 5) — #/tools/svc-inventory/settings. 쓰기 계정만 연다(서버가 막는다).
 *   왼쪽 폴더 구조에서 고르면 오른쪽에 그 폴더에 할 수 있는 일이 모두 나온다. 바꾸는 즉시 저장하고, 바로 앞의 것은 아래 알림의 '되돌리기' 로 무른다.
 *   고친 것은 포탈에만 남는다 — vCenter 로는 아무것도 보내지 않는다.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import './svcSet.css';
import { fetchJson, sendJsonStatus } from '../../../api.js';
import { useLatest } from '../../../hooks/useLatest.js';
import { Loading, ErrorBox } from '../../../components/ui.jsx';
import { Ic, FolderIc2 } from './icons.jsx';
import { API, MAIN_HASH, idOf, int, ancestorsOf, pathOf, failText } from './svcTreeText.js';
import { navTo } from './svcTreeSplit.js';
import { focusTo, nameBox, nameMoved, nameStart, indexSettings, filterSettings, settingRows, tagsOf, countHidden, hiddenAbove, upName, whereLabel, hideText, removeText, changeLine, doneText, undoAgain, failToast, closedText, olderRev, nextRev, lagging, apart, shutToast, vcStateText, q, josa } from './svcSetText.js';
import { AskDlg, MoveDlg, PickVmDlg } from './SetDialogs.jsx';
import { AddDlg } from './AddDlg.jsx';
import { GearDlg, GearEditDlg, GearList } from './GearDlg.jsx';
import { GEAR, GEARS, gearCount, gearRows, placeGearBody } from './svcSetGear.js';

const NOT_FRESH = 'not-fresh';   // 화면을 다시 받지 못해 보내지 않았다 — 다시 받으면 지운다
const NO_REV = new Set(['undo', 'store.reset']);   // 되돌리기는 제 표(token)로 · 초기화는 읽지 못하는 파일이라 판이 없다
const NARROW = 560; const ONE = 1042 + 48;   /* 두 칸이 들어가는 폭 = 왼쪽 최소 434 + 틈 14 + 오른쪽 최소 594 + 본문의 옆 여백 48(재는 칸이 여백까지 잰다) */ const WINDOW = 500; const ROW = 28; const ROOT = 30; const TOAST_MS = 12_000;

export const TreeRow = React.memo(function TreeRow({ n, kids, open, sel, onSelect, onToggle }) {
  const s = n.s; const label = n.root ? `${n.n} / vm` : n.n; const state = n.root ? vcStateText(n.root.state) : '';
  return (
    <div className="svs-ln">
      {Array.from({ length: n.d }, (_, i) => <i key={i} aria-hidden="true" />)}
      <div className={`svs-r${n.root ? ' rt' : ''}${sel ? ' sel' : ''}${!n.root && (s.hidden || s.under) ? ' dim' : ''}`} onClick={() => onSelect(n.id)}>
        {kids > 0 ? <button type="button" className="svs-ca" aria-label={`${label} ${open ? '접기' : '펴기'}`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); onToggle(n.id); }}><Ic n={open ? 'chev' : 'chevR'} s={14} w={2.4} /></button> : <span className="svs-ca" />}
        {n.root ? <span className="svs-sq" aria-hidden="true" style={{ background: n.color }} /> : <FolderIc2 />}
        <button type="button" className="svs-nm" aria-current={sel ? 'true' : undefined} title={label}>{label}{n.d ? <span className="svt-vh"> · {n.d}단계</span> : null}</button>
        {n.dc ? <span className="svs-dc">{n.dc}</span> : null}
        {state ? <span className="svt-un">{state}</span> : null}
        {n.root ? null : tagsOf(s).map((t) => <span key={t} className="svs-tag">{t}</span>)}
        <span className="svs-n">{n.off ? '—' : int(s.v)}</span>
      </div>
    </div>
  );
});

/** 폴더 구조 — 찾기 · '바꾼 곳' · '뺀 폴더' 로 추린다. 줄이 아주 많으면(펼친 줄 WINDOW 넘음) 보이는 곳만 그린다. */
function TreeCard({ tree, sel, opened, onSelect, onToggle, changes, narrow }) {
  const [word, setWord] = useState(''); const [mode, setMode] = useState(''); const [closed, setClosed] = useState(() => new Set()); const [top, setTop] = useState(0); const ref = useRef(null);
  const found = useMemo(() => filterSettings(tree, word, mode), [tree, word, mode]); const rows = useMemo(() => settingRows(tree, { opened, found, closed }), [tree, opened, found, closed]);
  const hidden = useMemo(() => countHidden(tree), [tree]); const deep = useMemo(() => rows.reduce((m, r) => Math.max(m, r.n.d), 0), [rows]);
  const toggle = useCallback((id) => { if (found) setClosed((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); else onToggle(id); }, [found, onToggle]);
  const pill = (k) => () => { setMode((m) => (m === k ? '' : k)); setClosed(new Set()); if (ref.current) ref.current.scrollTop = 0; };
  // 추리기를 켜고 끄면 스크롤 이벤트 없이 자리가 바뀐다 — 줄이 바뀔 때마다 실제 자리를 다시 읽는다(옛 자리로 그리면 빈 칸이 된다)
  useLayoutEffect(() => { if (ref.current && rows.length > WINDOW) setTop(ref.current.scrollTop); }, [rows]);
  let list = rows; let before = 0; let after = 0;
  if (rows.length > WINDOW) {
    const tall = (r) => (r.n.root ? ROOT : ROW); let y = 0; let from = 0; let to = rows.length;
    for (let i = 0; i < rows.length; i += 1) { if (y < top - 600) { from = i; before = y; } y += tall(rows[i]); if (y > top + 1600 && to === rows.length) { to = i + 1; after = -y; } }
    after = to === rows.length ? 0 : after + y; list = rows.slice(from, to);
  }
  return (
    <section className="svs-cd svs-left" aria-label="폴더 구조">
      <h2>폴더 구조</h2>
      <div className="svs-row">
        <label className="g"><span className="svt-vh">폴더 찾기</span><input type="search" className="svs-in" placeholder="폴더 찾기" value={word} onChange={(e) => { setWord(e.target.value.slice(0, 200)); setClosed(new Set()); }} /></label>
        <button type="button" className="svs-b pill" aria-pressed={mode === 'changed'} title="vCenter 와 다르게 해 둔 폴더만 추립니다" onClick={pill('changed')}>바꾼 곳 {int(changes)}</button>
        <button type="button" className="svs-b pill" aria-pressed={mode === 'hidden'} title="화면에서 뺀 폴더만 추립니다" onClick={pill('hidden')}>뺀 폴더 {int(hidden)}</button>
      </div>
      <div ref={ref} className="svt-sc svs-tree" tabIndex={0} role="region" aria-label="폴더 목록" onScroll={(e) => { if (rows.length > WINDOW && Math.abs(e.currentTarget.scrollTop - top) > ROW * 8) setTop(e.currentTarget.scrollTop); }}>
        <div style={{ minWidth: narrow ? 176 + deep * 23 : Math.max(320, 200 + deep * 23), paddingTop: before || undefined, paddingBottom: after || undefined }}>
          {list.map((r) => <TreeRow key={r.n.id} n={r.n} kids={r.kids} open={r.open} sel={sel === r.n.id} onSelect={onSelect} onToggle={toggle} />)}
          {!rows.length ? <div className="svs-s" style={{ padding: '8px' }}>{word.trim() ? `${q(word.trim(), '이', '가')} 든 폴더가 없습니다.` : mode === 'hidden' ? '뺀 폴더가 없습니다.' : mode === 'changed' ? 'vCenter 와 다르게 해 둔 폴더가 없습니다.' : '아직 가져온 폴더가 없습니다'}</div> : null}
        </div>
      </div>
      <div className="svs-s">오른쪽 수는 그 폴더의 VM 수입니다.</div>
    </section>
  );
}

const Field = ({ label, children }) => <div className="svs-fr"><div className="lb">{label}</div><div className="ct">{children}</div></div>;
/** 이름 적는 칸 + 단추 — Enter 로도 보낸다(한글 조합 중의 Enter 는 넘긴다). 적는 사이 남이 그 이름을 바꿨으면 적은 글을 남기고 그렇다고 알린다. */
function NameForm({ label, init, seen, go, max, busy, bad, errId, onGo, placeholder }) {
  const [s, tell] = useReducer(nameBox, init, nameStart);   // 칸이 하는 일은 모두 svcSetText.js nameBox 가 정한다 · seen = 받은 모양(받을 때마다 알린다)
  useEffect(() => { tell(['recv', init]); }, [init, seen]);
  const send = async () => { const x = s.v; if (!busy && await onGo(x)) tell(['sent', x]); };
  return (<>
    <div className="svs-row"><label className="in"><span className="svt-vh">{label}</span><input type="text" className="svs-in" value={s.v} maxLength={max || undefined} placeholder={placeholder} aria-invalid={bad || undefined} aria-describedby={bad ? errId : undefined} onChange={(e) => tell(['type', e.target.value])} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} /></label><button type="button" className="svs-b" disabled={busy} onClick={send}>{go}</button></div>
    {nameMoved(s) ? <div className="svs-er" role="status">그 사이 이름이 {q(init, '으로', '로')} 바뀌었습니다 — {q(go, '을', '를')} 누르면 적은 이름으로 바뀝니다.</div> : null}
  </>);
}

function FolderCard({ tree, node, own, ownErr, onRetry, limits, narrow, busy, bad, send, open, cardRef }) {
  const s = node.s; const root = !!node.root; const kids = (tree.kids.get(node.id) || []).length; const path = pathOf(tree, node.id).join(' › '); const er = (k) => (bad?.k === k ? <div className="svs-er" id={`svs-er-${k}`} role="alert">{bad.text}</div> : null);
  const kind = root ? 'vCenter' : s.portal ? '포탈에서 만든 폴더' : 'vCenter 에서 온 폴더';
  const add = (
    <Field label="하위 폴더">
      <NameForm key={`add${node.id}`} label="새 하위 폴더 이름" init="" seen={tree} placeholder="새 하위 폴더 이름" go="추가" max={limits?.name} busy={!!busy} bad={bad?.k === 'add'} errId="svs-er-add" onGo={(name) => send({ op: 'folder.add', vc: node.vc, parent: node.k, name }, 'add')} />
      {er('add')}{narrow && !er('add') ? null : bad?.k === 'add' ? null : <div className="svs-s">지금 하위 폴더 {kids ? `${int(kids)}개` : '없음'} · 몇 단계든 만들 수 있습니다.</div>}
    </Field>
  );
  const head = (
    <div className="svs-hd">
      <span className="nm">{root ? <span className="svs-sq" aria-hidden="true" style={{ background: node.color }} /> : <FolderIc2 s={18} />}<h2>{root ? `${node.n} / vm` : node.n}</h2></span>
      <span className="svs-tag">{kind}</span>{root ? null : <span className="svs-s svs-2" title={path}>{path}</span>}
    </div>
  );
  if (root) return <section ref={cardRef} tabIndex={-1} className="svs-cd svs-right" aria-label="고른 폴더">{head}{add}</section>;
  const above = hiddenAbove(tree, node.id); const [hide1, hide2] = hideText(node, narrow); const rm = removeText(tree, node); const bms = own?.bms || [];
  return (
    <section ref={cardRef} tabIndex={-1} className="svs-cd svs-right" aria-label="고른 폴더">
      {head}
      <Field label="이름">
        <NameForm key={`nm${node.id}`} label="폴더 이름" init={node.n} seen={tree} go="이름 저장" max={limits?.name} busy={!!busy} bad={bad?.k === 'name'} errId="svs-er-name" onGo={(name) => send({ op: 'folder.rename', vc: node.vc, k: node.k, name }, 'name')} />
        {er('name') || (s.portal || (narrow && s.was === undefined) ? null : <div className="svs-s">vCenter 에서의 이름: {s.was ?? node.n}</div>)}
      </Field>
      <Field label="위치"><div className="svs-row" style={{ gap: '8px 12px' }}><span className="t" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{whereLabel(upName(tree, node))}</span><button type="button" className="svs-b" disabled={!!busy} onClick={() => open('move')}>옮기기…</button></div></Field>
      {add}
      <Field label={`물리 서버 ${int(own ? own.bmN : s.ob)}`}>
        {ownErr ? <div className="svs-row"><span className="svs-er">목록을 받지 못했습니다 — {failText(ownErr)}</span><button type="button" className="svs-b s" onClick={onRetry}>다시 받기</button></div> : !own && s.ob > 0 ? <Loading /> : null}
        {bms.length ? <div className={`svs-lis${bms.length > 7 ? ' svt-sc svs-scr' : ''}`} style={{ gap: 6 }}>{bms.map((b) => (
          <div key={b.key} className="svs-li">{narrow ? <span className="a">{b.n} <span className="svs-s">{b.model || ''}</span></span> : <><span className="a">{b.n}</span><span className="svs-s b">{b.model || '—'}</span></>}<button type="button" className="svs-b s" disabled={!!busy} onClick={() => send({ op: 'bms.remove', vc: node.vc, keys: [b.key] }, 'bm', { name: b.n, rev: own.rev })}>폴더에서 빼기</button></div>))}</div> : null}
        {own && own.bmN > bms.length ? <div className="svs-s">앞의 {int(bms.length)}대만 보입니다.</div> : null}
        {er('bm')}
        <div className="svs-row"><button type="button" className="svs-b p" disabled={!!busy} onClick={() => open('addbm')}>물리 서버 넣기…</button></div>
      </Field>
      <Field label={`VM ${node.off ? '—' : int(s.ov)}`}>
        <div className="svs-row" style={{ gap: '8px 10px' }}><span className="t">{narrow ? '' : '이 폴더 '}바로 아래 VM {node.off ? '—' : `${int(s.ov)}대`}</span><button type="button" className="svs-b p" disabled={!!busy} onClick={() => open('addvm')}>VM 찾아 넣기…</button><button type="button" className="svs-b" disabled={!!busy || !(s.ov > 0)} onClick={() => open('pick')}>VM 골라 옮기기…</button></div>
      </Field>
      {GEARS.map((g) => (
        <Field key={g} label={`${GEAR[g].label} ${int(gearCount(own, s, g))}`}>
          <GearList g={g} own={own} ownErr={ownErr} waiting={gearCount(null, s, g) > 0} narrow={narrow} busy={!!busy} error={er(`gear-${g}`)}
            onRemove={(r) => send({ op: 'gear.remove', vc: node.vc, k: node.k, keys: [r.key] }, `gear-${g}`, { name: r.n, rev: own.rev })} onEdit={(r) => open('edit', { g, key: r.key, n: r.n })} onAdd={() => open(`add${g}`)} />
        </Field>
      ))}
      <Field label="화면에서 빼기">
        <div className="svs-row" style={{ gap: 10, flexWrap: 'nowrap' }}><button type="button" role="switch" aria-checked={!!s.hidden} aria-label="화면에서 빼기" className="svs-sw" disabled={!!busy} onClick={() => send({ op: 'folder.hide', vc: node.vc, k: node.k, hidden: !s.hidden }, 'hide', { name: node.n })}><i /></button><span className="t">{s.hidden ? '켜짐 — 본 화면에서 빠져 있습니다' : above ? `꺼짐 — 위 폴더 ${q(above, '이', '가')} 빠져 있어 본 화면에 보이지 않습니다` : '꺼짐 — 본 화면에 보입니다'}</span></div>
        <div className="svs-s">{hide1}</div>{hide2 ? <div className="svs-s">{hide2}</div> : null}{er('hide')}
      </Field>
      <Field label="폴더만 없애기">
        <div><button type="button" className="svs-b d" disabled={!!busy} onClick={() => open('remove')}>폴더만 없애기…</button></div>
        <div className="svs-s">{narrow && rm.inside ? `안의 것은 한 단계 위(${rm.up || '맨 위'})로 올라갑니다.` : rm.note}</div>
      </Field>
    </section>
  );
}

export function ChangesCard({ vc, limit, gearWhy = [], busy, onUndo, onReset }) {
  const n = vc.changesN || 0; const rows = vc.changes || [];
  return (
    <section className="svs-cd svs-chg" aria-label="바꾼 곳">
      <div className="svs-row" style={{ gap: '8px 12px' }}><h2>바꾼 곳 {int(n)}</h2><span className="svs-s" style={{ flex: '1 1 200px' }}>vCenter 와 다르게 해 둔 것입니다 · {vc.name}</span><button type="button" className="svs-b d m" disabled={busy || !n} onClick={onReset}>모두 vCenter 모양으로…</button></div>
      {!n ? <div className="svs-s" style={{ padding: '6px 0' }}>vCenter 와 다르게 해 둔 것이 없습니다.</div> : null}
      <div className={`svs-lis${rows.length > 10 ? ' svt-sc svs-scr' : ''}`} style={rows.length > 10 ? { maxHeight: 460 } : undefined}>
        {rows.map((c) => { const l = changeLine(vc.vc, c); return <div key={`${c.t}|${c.k ?? ''}|${c.key ?? ''}`} className="svs-li"><span className={`svs-tag${l.teal ? ' t' : ''}`}>{l.tag}</span><span className="a" title={l.sub ? `${l.text} · ${l.sub}` : l.text}>{l.text}{l.sub ? <> <span className="svs-s">{l.sub}</span></> : null}</span><button type="button" className="svs-b m" disabled={busy} aria-label={`${l.text} 되돌리기`} onClick={() => onUndo(l.op)}>되돌리기</button></div>; })}
      </div>
      {gearWhy.length ? <div className="svs-er">스토리지 · 네트워크 장비는 이 목록과 폴더의 수에서 빠져 있을 수 있습니다 — {gearWhy.join(' · ')}</div> : null}
      {n > rows.length ? <div className="svs-s">앞의 {int(limit || rows.length)}건만 보입니다.</div> : null}
    </section>
  );
}

export function Toast({ t, busy, onUndo, onClose }) {
  const [hold, setHold] = useState(false);
  const stay = hold || !!t.again || !!t.warn;   // 다시 눌러야 하는 알림(표가 여기에만 있다)과 읽고 손을 써야 하는 알림은 스스로 사라지지 않는다
  useEffect(() => { if (stay) return undefined; const x = setTimeout(onClose, TOAST_MS); return () => clearTimeout(x); }, [t, stay, onClose]);
  return (
    <div className={`svs-toast${t.bad ? ' bad' : ''}`} role={t.bad ? 'alert' : 'status'} onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={(e) => { if (e.target.matches(':focus-visible')) setHold(true); }} onBlur={() => setHold(false)}>
      <span>{t.text}</span>{t.undo ? <button type="button" className="svs-b s" disabled={busy} onClick={() => onUndo(t.undo)}>{t.again ? '다시 되돌리기' : '되돌리기'}</button> : null}{t.bad || t.warn ? <button type="button" className="svs-b s" onClick={onClose}>닫기</button> : null}
    </div>
  );
}

export function Settings({ onBack, title, nav, setNav }) {
  const [data, setData] = useState(null); const [err, setErr] = useState(null); const [nonce, setNonce] = useState(0); const [w, setW] = useState(0);
  const [own, setOwn] = useState(null); const [busy, setBusy] = useState(''); const [bad, setBad] = useState(null); const [dlg, setDlg] = useState(''); const [edit, setEdit] = useState(null); const [toast, setToast] = useState(null); const [behind, setBehind] = useState(false); const [stale, setStale] = useState(0);   // stale = 창에서 보낸 것이 ‘그 사이 바뀜’ 으로 거절된 횟수 — 창의 고른 것을 비우고 지금 모양에서 다시 고르게 한다. behind = 화면이 옛 판인 줄 안다(거절됨 · 내가 쓰는 사이 남도 썼음) — 다시 받을 때까지 보내지 않는다: 보내면 또 거절되고 고른 것만 비워진다
  const rootRef = useRef(null); const cardRef = useRef(null); const run = useLatest(); const runOwn = useLatest(); const busyRef = useRef(false); const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useLayoutEffect(() => {
    const el = rootRef.current; if (!el) return undefined; const box = el.parentElement; const read = () => setW(Math.round(box.getBoundingClientRect().width)); read();   // 뿌리가 아니라 담는 칸 — 좁을 때 뿌리는 옆 여백만큼 넓어진다
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => window.removeEventListener('resize', read); } const ro = new ResizeObserver(read); ro.observe(box); return () => ro.disconnect();
  }, []);
  // 저장소가 계산하는 사이에 바뀌면 서버가 409(changed)로 답한다 — 잠깐 뒤에 다시 받는다(세 번까지)
  const revRef = useRef(''); const again = useRef(0);   // rev = 이 화면이 보고 있는 판 — 바꾸는 요청마다 함께 보낸다(그 사이 다른 사람이 바꿨으면 서버가 거절한다)
  useEffect(() => {
    let timer = 0;
    run(fetchJson(`${API}/settings`), (d) => { again.current = 0; revRef.current = d.rev; setData(d); setErr(null); setBehind(false); }, (e) => {
      if (e?.status === 409 && again.current < 3) { again.current += 1; timer = setTimeout(() => setNonce((n) => n + 1), 300); return; }
      again.current = 0; setErr(e); setBad((c) => (c?.code === NOT_FRESH ? { ...c, text: `화면을 다시 받지 못해 보내지 않았습니다 — ${failText(e)} · 다시 누르면 한 번 더 받습니다.` } : c));   // ‘받고 있습니다’ 로 두면 오지 않을 것을 기다린다
    });
    return () => clearTimeout(timer);
  }, [nonce, run]);
  const narrow = w > 0 && w < NARROW; const one = w > 0 && w < ONE;
  const tree = useMemo(() => (data ? indexSettings(data) : null), [data]); const node = tree?.nodes.get(nav.sel) || null; const nodeId = node?.id || ''; const nodeK = node?.k || ''; const nodeVc = node?.vc || '';
  const met = useRef('');   // 화면과 목록의 시작 표가 다르면(그 사이 포탈이 다시 시작됨) 화면도 다시 받는다 — 두면 바꾸는 단추가 까닭 없이 잠긴 채 남는다. 같은 짝에는 한 번만
  const gotOwn = (d) => { setOwn({ id: nodeId, d }); const pair = `${revRef.current}|${d.rev}`; if (apart(revRef.current, d.rev) && met.current !== pair) { met.current = pair; setNonce((n) => n + 1); } }; const gotRef = useRef(null); gotRef.current = gotOwn;
  useEffect(() => { if (!nodeK) return; runOwn(fetchJson(`${API}/own`, { vc: nodeVc, k: nodeK }), (d) => gotRef.current(d), (e) => setOwn((c) => ({ id: nodeId, err: e, old: c?.id === nodeId ? c.d || c.old : null }))); }, [nodeId, nodeK, nodeVc, data, runOwn]);
  const mine = own?.id === nodeId ? own : null; const last = mine?.d || mine?.old || null;   // last = 열어 둔 창이 보는 목록 — 다시 받기만 실패했으면 앞의 것으로 이어 간다(적던 것이 말없이 사라지지 않게)
  const late = behind || lagging(data?.rev, mine?.d?.rev);   // 화면과 폴더 안 장비 목록을 둘 다 새로 받아야 끝난다
  useEffect(() => { if (!late && !err) setBad((c) => (c?.code === NOT_FRESH ? null : c)); }, [late, err]);
  const askRev = useRef('');   // 확인 창(없애기 · 모두 vCenter 모양으로)을 연 때의 판 — 연 뒤에 새 모양을 받아 글(건수)이 바뀌었으면 서버가 거절한다. 거절되면 그때의 판(응답의 rev)으로 바꾼다 — 비워 두면 그 뒤에 남이 또 바꾼 것까지 본 셈이 된다
  const nodeRef = useRef(''); nodeRef.current = nodeId;

  const oneRef = useRef(false); oneRef.current = one;
  // 고르기는 본 화면과 같은 규칙(navTo) — 여기서 고른 줄이 본 화면으로 돌아갔을 때의 고른 줄이다(서비스를 보다 왔어도 · 접혀 있으면 그 줄까지 편다)
  const onSelect = useCallback((id) => { setBad(null); setNav((c) => navTo.row(c, id)); if (oneRef.current) requestAnimationFrame(() => cardRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })); }, [setNav]);
  const onToggle = useCallback((id) => setNav((c) => { const n = new Set(c.opened); if (n.has(id)) n.delete(id); else n.add(id); return { ...c, opened: n }; }), [setNav]);
  const openUp = (ids) => setNav((c) => ({ ...c, opened: new Set([...c.opened, ...ids]) }));
  const closeToast = useCallback(() => setToast(null), []);
  // 보내는 동안 단추가 잠겨 초점이 사라진다 — 끝나면 누른 단추로, 그 단추가 없어졌으면(없앤 폴더 · 뺀 줄) 고른 폴더 칸으로 돌려준다
  const back = useRef(null); const retryRef = useRef(null);
  useEffect(() => {
    const el = back.current; if (busy || !el) return; const at = document.activeElement; if (at && at !== document.body && !(at === el && el.disabled)) { if (at !== el) back.current = null; return; }   // 잠긴 단추는 아직 초점을 쥐고 있어도 곧 잃는다
    const to = focusTo({ here: el.isConnected, off: el.disabled, err: !!err, late, dlg: !!dlg }); if (to === 'card') back.current = null; ({ el, card: cardRef.current, retry: retryRef.current })[to]?.focus({ preventScroll: true });
  }, [busy, data, own, dlg, err, late]);

  /**
   * 바꾸는 요청 하나 — 되면 알림을 띄우고 다시 받는다. where = 실패한 까닭을 적을 자리('' = 아래 알림). 돌려주는 값: 됐는가.
   *   함께 보내는 판 번호 = 이 화면의 것과 x.rev(폴더 안 장비 · 창에서 고른 줄은 따로 받은 것이다) 가운데 오래된 것.
   */
  const send = async (body, where = '', x = {}) => {
    if (busyRef.current) return false; const from = node;
    // 까닭을 적을 자리가 화면에 없으면(창이 닫힘 · 기다리는 사이 다른 폴더를 고름) 아래 알림으로 — 어느 폴더의 일인지 함께
    // undo = 다시 눌러 볼 수 있는 되돌리기의 표 — 잠깐 못 읽어 거절된 것까지 버리면 되돌릴 길이 없어진다(표는 알림에만 있다)
    const say = (text, code, shut = false, undo = null) => { const moved = where && where !== 'dlg' && from && nodeRef.current !== from.id; if (!where || shut || moved) setToast((c) => failToast(c, moved ? `${q(from.n)} — ${text}` : text, undo, body.op === 'undo')); else setBad({ k: where, text, code }); };
    if ((err || late) && !NO_REV.has(body.op)) { if (err) setNonce((n) => n + 1); say(`${err ? '화면을 다시 받지 못해 보내지 않았습니다. 지금' : '그 사이 바뀐 모양을'} 다시 받고 있습니다 — 이 글이 사라지면 다시 눌러 주세요.`, NOT_FRESH); return false; }
    back.current = document.activeElement === document.body ? null : document.activeElement; busyRef.current = true; setBusy(body.op); setBad(null); let ok = false;
    try {
      const { status, data: r, redirected } = await sendJsonStatus(`${API}/op`, 'POST', NO_REV.has(body.op) ? body : { ...body, rev: olderRev(revRef.current, x.rev) }); if (!alive.current) return false;
      ok = status >= 200 && status < 300 && r?.ok === true && !redirected;
      // 그 사이 다른 사람이 바꾼 것이 없으면(prev = 이 쓰기 바로 앞의 판이 들고 있던 것과 같다) 새 판을 바로 쓴다 — 다시 받는 동안 이어서 바꿀 수 있게
      const nx = nextRev(revRef.current, ok, r); revRef.current = nx.rev; if (nx.behind) setBehind(true); if (ok && r.prev) setOwn((c) => (c?.d?.rev === r.prev ? { ...c, d: { ...c.d, rev: r.rev } } : c));
      if (ok) { setToast((c) => (!r.changed && c?.undo && body.op !== 'undo' ? c : { text: doneText(body, r.result, x), undo: r.changed ? r.undo : null, warn: !!r.result?.warn })); after(body, r.result); } else {
        const text = redirected || !r ? `요청이 처리되었는지 알 수 없습니다(HTTP ${status}). 화면을 다시 받아 확인해 주세요.` : failText(r.reason || r.error || `HTTP ${status}`);
        say(text, r?.error, where === 'dlg' && !!r?.applied, undoAgain(body, status, r));
        if (r?.applied) setDlg(''); else if (where === 'dlg' && r?.error === 'changed') { askRev.current = r.rev || ''; setStale((n) => n + 1); }
      }
      if (ok || r?.applied || status === 409 || status === 404 || redirected || !r) setNonce((n) => n + 1);
    } catch (e) { if (alive.current) { const text = `요청이 처리되었는지 알 수 없습니다 — ${failText(e)}`; say(text, undefined, false, undoAgain(body)); setNonce((n) => n + 1); } } finally { busyRef.current = false; if (alive.current) setBusy(''); }
    return ok;
  };
  /** 바뀐 자리가 보이게 — 새 폴더는 위 폴더를 펴고, 없앤 폴더는 그 위를 고른다. */
  const after = (body, r) => {
    if (body.op === 'folder.add') openUp([idOf(body.vc, body.parent)]);
    if (body.op === 'folder.move') openUp([idOf(body.vc, body.to), ...(tree ? ancestorsOf(tree, idOf(body.vc, body.to)) : [])]);
    if (body.op === 'folder.remove' && node) setNav((c) => ({ ...c, sel: node.p }));
    if (r) setDlg('');
  };
  const shut = () => { setDlg(''); setBad(null); }; const about = useRef(''); const opener = useRef(null); const open = (k, what = null) => { opener.current = document.activeElement; about.current = what?.n || node?.n || ''; askRev.current = revRef.current; setBad(null); setEdit(what); setDlg(k); }; const reload = (e) => { back.current = e.currentTarget; setNonce((n) => n + 1); };   // reload = ‘다시 받기’ — 받으면 단추가 사라지므로 초점을 고른 폴더 칸으로 돌려준다   // what = 고칠 장비 { g, key, n } · 되돌릴 vCenter { vc, n } · about = 창이 다루는 것의 이름(없어지면 그 이름으로 알린다)
  const vcNow = data?.vcs.find((v) => v.vc === nodeVc) || data?.vcs.find((v) => v.changesN > 0) || data?.vcs[0] || null;
  const asked = dlg === 'reset' ? data?.vcs.find((v) => v.vc === edit?.vc) || null : null;   // 확인을 묻는 vCenter — 고른 것이 없으면 vcNow 는 바꾼 것이 있는 다른 곳으로 옮겨 간다
  const dErr = bad?.k === 'dlg' ? bad.text : ''; const act = !!busy; const lock = act || !!err || late; const reset = err?.body?.corrupt === true;   // 다시 받지 못했으면 화면의 것은 옛 모양이다 — 받을 때까지 고치는 단추를 잠근다
  const gear = dlg === 'addst' ? 'st' : dlg === 'addnet' ? 'net' : ''; const editRow = dlg === 'edit' && edit ? gearRows(last, edit.g).find((r) => r.key === edit.key) : null;
  const dialog = !data ? null : dlg === 'reset' ? (!asked ? null :
    <AskDlg title="모두 vCenter 모양으로 — 확인" go="모두 vCenter 모양으로" busy={act} off={!asked.changesN} error={dErr} onClose={shut} onGo={() => send({ op: 'vc.reset', vc: asked.vc }, 'dlg', { name: asked.name, rev: askRev.current })}
      text={!asked.changesN ? `${asked.name} 에는 이제 vCenter 와 다르게 해 둔 것이 없습니다 — 그 사이 이미 되돌려졌습니다.` : `${asked.name} 에서 바꾼 것 ${int(asked.changesN)}건을 모두 지우고 vCenter 의 폴더 모양으로 되돌립니다. 포탈에서 만든 폴더 · 옮긴 VM · 넣은 물리 서버 · 스토리지 · 네트워크 장비도 함께 지웁니다. vCenter 의 폴더는 그대로입니다.`} />
  ) : !node || node.root ? null : dlg === 'move' ? <MoveDlg stale={stale} wait={late && !err} tree={tree} node={node} busy={act} error={dErr} revNow={() => revRef.current} onClose={shut} onGo={(to, rev) => send({ op: 'folder.move', vc: node.vc, k: node.k, to: to.k }, 'dlg', { name: node.n, rev })} />
    : dlg === 'pick' ? <PickVmDlg stale={stale} wait={late && !err} tree={tree} node={node} own={last} batch={data.limits?.batch} busy={act} error={dErr} onClose={shut} onGo={(to, keys, rev) => send({ op: 'vms.place', vc: node.vc, to: to.k, keys }, 'dlg', { n: keys.length, moved: true, rev })} />
      : dlg === 'remove' ? <AskDlg title="폴더만 없애기 — 확인" text={removeText(tree, node).ask} go="폴더만 없애기" busy={act} error={dErr} onClose={shut} onGo={() => send({ op: 'folder.remove', vc: node.vc, k: node.k }, 'dlg', { name: node.n, rev: askRev.current })} />
        : gear ? <GearDlg g={gear} node={node} path={pathOf(tree, node.id)} limits={data.limits} kinds={data.kinds} busy={act} error={dErr} errorCode={bad?.code} stale={stale} onClose={shut} onGo={(keys, hand, rev) => send(placeGearBody(node, gear, keys, hand), 'dlg', { n: keys.length + (hand ? 1 : 0), rev })} />
        : editRow ? <GearEditDlg key={editRow.key} g={edit.g} row={editRow} rev={last.rev} limits={data.limits} kinds={data.kinds} busy={act} error={dErr} errorCode={bad?.code} onClose={shut} onGo={(hand, rev, same) => send({ op: 'gear.edit', vc: node.vc, key: editRow.key, hand }, 'dlg', { name: hand.name, same, rev })} />
        : dlg === 'addbm' || dlg === 'addvm' ? <AddDlg kind={dlg === 'addvm' ? 'vm' : 'bm'} node={node} path={pathOf(tree, node.id)} busy={act} error={dErr} stale={stale} onClose={shut} onGo={(keys, rev) => send({ op: dlg === 'addvm' ? 'vms.place' : 'bms.place', vc: node.vc, to: node.k, keys }, 'dlg', { n: keys.length, rev })} /> : null;
  // 창을 연 사이 그 폴더가 없어졌으면(다른 사람이 지웠다) 창을 닫고 까닭을 아래 알림으로 옮긴다 — 아무 말 없이 사라지지 않게
  const gone = !!dlg && !!data && !dialog;
  useEffect(() => { if (!gone) return; setDlg(''); setToast((c) => shutToast(c, dErr && bad?.code !== 'changed' && bad?.code !== NOT_FRESH ? dErr : closedText(about.current, dlg === 'edit'))); if (dErr) setBad(null); }, [gone, dErr, bad, dlg]);   // 거절된 까닭(changed) · ‘받고 있습니다’ 는 다시 누를 창이 없으니 옮기지 않는다
  // 창을 닫았는데 초점이 쪽 맨 앞으로 떨어졌으면(열었던 단추가 없어졌거나 다시 받는 동안 잠겨 있다) 그 단추로, 안 되면 고른 폴더 칸으로 돌려준다
  useEffect(() => { const el = opener.current; if (dlg || !el) return; opener.current = null; const at = document.activeElement; if (at && at !== document.body && at !== el) return; const ok = el !== document.body && el.isConnected && !el.disabled; (ok ? el : cardRef.current)?.focus({ preventScroll: true }); back.current = ok ? el : null; }, [dlg]);   // back = 새 모양을 받으면 그 단추가 잠길 수 있다(할 것이 없어졌다) — 위 효과가 이어서 본다
  return (
    <div ref={rootRef} className={`svt svs${one ? ' svs-one' : ''}${narrow ? ' svs-nar' : ''}`}>
      <div className="svt-crumb">{onBack ? <button type="button" onClick={onBack}>특수 기능</button> : '특수 기능'} › <a href={MAIN_HASH}>{title}</a> › 설정</div>
      <div className="svs-top"><h1>{title} 설정</h1><a className="svs-a" href={MAIN_HASH}>← {title}{josa(title, '으로', '로')}</a></div>
      <div className="svs-ban">여기서 바꾼 것은 포탈에만 저장됩니다. vCenter 의 폴더는 바뀌지 않습니다.{narrow ? '' : ' 바꾸는 즉시 저장되고, 바로 앞의 것은 ‘되돌리기’ 로 무를 수 있습니다.'}</div>
      {data?.unsaved ? <div className="svs-ban warn" role="alert">마지막 변경을 파일에 저장하지 못했습니다. 자동으로 다시 저장을 시도합니다 — 그 전에 포탈이 다시 시작되면 그 변경은 사라집니다(디스크 공간 · 권한을 확인해 주세요).</div> : null}
      {err && (!data || reset || err.status === 403) ? <ErrorBox error={err} /> : null}
      {err && data && !reset ? <div className="svs-row" role="alert"><button ref={retryRef} type="button" className="svs-b" onClick={reload}>다시 받기</button><span className="svs-er" style={{ flex: '1 1 240px' }}>화면을 다시 받지 못했습니다 — {failText(err)} · 아래는 마지막으로 받은 모양입니다. 다시 받을 때까지 바꿀 수 없습니다.</span></div> : null}
      {reset ? <div className="svs-row"><button type="button" className="svs-b d" disabled={act} onClick={() => send({ op: 'store.reset' })}>손상된 파일을 보관하고 초기화</button><span className="svs-s">폴더를 바꾼 기록이 비워집니다. 손상된 파일은 옆에 남습니다. 전체 범위 관리자만 할 수 있습니다.</span></div> : null}
      {!data ? (err ? null : <Loading />) : <>
        <div className="svs-cols">
          <TreeCard tree={tree} sel={nav.sel} opened={nav.opened} onSelect={onSelect} onToggle={onToggle} changes={data.changesN} narrow={narrow} />
          {node ? <FolderCard tree={tree} node={node} own={mine?.d} ownErr={mine?.err} onRetry={reload} limits={data.limits} narrow={narrow} busy={lock} bad={bad} send={send} open={open} cardRef={cardRef} />
            : <section ref={cardRef} tabIndex={-1} className="svs-cd svs-right" aria-label="고른 폴더"><div className="svs-s" style={{ fontSize: 13, padding: '8px 0' }}>폴더를 고르면 여기에 그 폴더에 할 수 있는 일이 나옵니다.</div></section>}
        </div>
        {vcNow ? <ChangesCard vc={vcNow} limit={data.limits?.changes} gearWhy={data.gearWhy} busy={lock} onUndo={(op) => send(op, '', { revert: true })} onReset={() => open('reset', { vc: vcNow.vc, n: vcNow.name })} /> : null}
      </>}
      {dialog}
      {toast ? <Toast t={toast} busy={act} onUndo={(token) => send({ op: 'undo', token })} onClose={closeToast} /> : null}
    </div>
  );
}
